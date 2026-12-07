import { v4 as uuidv4 } from 'uuid';
import { pool } from '../config/db.js';

function getAuthCuentaId(req) {
  const id = Number(req.user?.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  return id;
}

function formatNowMySQL() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

/**
 * Asegura que el usuario tenga al menos un Almacén Principal en BD.
 * Devuelve el almacén principal activo de la cuenta.
 */
export async function ensurePrincipalWarehouseForCuenta(connection, cuentaId) {
  const [rows] = await connection.query(
    `SELECT * FROM Almacenes
     WHERE cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL)
     ORDER BY es_principal DESC, id ASC`,
    [cuentaId]
  );

  if (rows.length > 0) {
    const principal = rows.find((r) => Number(r.es_principal) === 1) || rows[0];
    if (Number(principal.es_principal) !== 1) {
      await connection.query(
        'UPDATE Almacenes SET es_principal = 1 WHERE uuid = ? AND cuenta_id = ?',
        [principal.uuid, cuentaId]
      );
      principal.es_principal = 1;
    }
    return { principal, all: rows };
  }

  const newUuid = uuidv4();
  const now = formatNowMySQL();
  await connection.query(
    `INSERT INTO Almacenes
      (cuenta_id, uuid, codigo, nombre, tipo, direccion, telefono, responsable, notas, es_principal, activo, fecha_creacion, eliminado)
     VALUES (?, ?, 'ALM-01', 'Almacén Principal', 'principal', 'Sede central', '', 'Administrador', 'Almacén principal creado automáticamente.', 1, 1, ?, 0)`,
    [cuentaId, newUuid, now]
  );

  const [createdRows] = await connection.query(
    'SELECT * FROM Almacenes WHERE uuid = ? AND cuenta_id = ? LIMIT 1',
    [newUuid, cuentaId]
  );
  return { principal: createdRows[0], all: createdRows };
}

/**
 * Reconcilia InventarioAlmacen contra Productos.cantidad y traslados en tránsito
 * para que cualquier producto heredado o venta/compra previa tenga su saldo reflejado.
 */
export async function reconcileInventoryForCuenta(connection, cuentaId) {
  const { principal, all: warehouses } = await ensurePrincipalWarehouseForCuenta(connection, cuentaId);
  const validWhUuids = new Set(warehouses.map((w) => w.uuid));

  const [rawProductos] = await connection.query(
    `SELECT * FROM Productos WHERE cuenta_id = ?`,
    [cuentaId]
  );

  const productos = (rawProductos || [])
    .filter((r) => Number(r.eliminado ?? r.Eliminado ?? 0) !== 1)
    .map((r) => {
      const idVal = r.id ?? r.IDProducto ?? r.ID ?? r.Id;
      return {
        id: idVal,
        uuid: r.uuid ?? r.UUID ?? `PROD-${idVal}`,
        cantidad: Number(r.cantidad ?? r.Cantidad ?? 0) || 0,
        minimo: Number(r.minimo ?? r.Minimo ?? 5) || 5,
        maximo: Number(r.maximo ?? r.Maximo ?? 0) || 0
      };
    });

  const [invRows] = await connection.query(
    `SELECT * FROM InventarioAlmacen
     WHERE cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL)`,
    [cuentaId]
  );

  // Calcular unidades en tránsito por producto_uuid
  const inTransitByProd = {};
  try {
    const [transitRows] = await connection.query(
      `SELECT td.producto_uuid, SUM(td.cantidad) AS total_transito
       FROM TrasladoDetalles td
       INNER JOIN Traslados t
         ON t.uuid = td.traslado_uuid AND t.cuenta_id = td.cuenta_id
       WHERE t.cuenta_id = ?
         AND t.estado = 'en_transito'
         AND (t.eliminado = 0 OR t.eliminado IS NULL)
         AND (td.eliminado = 0 OR td.eliminado IS NULL)
       GROUP BY td.producto_uuid`,
      [cuentaId]
    );
    for (const r of transitRows) {
      if (r.producto_uuid) {
        inTransitByProd[r.producto_uuid] = Number(r.total_transito) || 0;
      }
    }
  } catch (e) {}

  // Agrupar InventarioAlmacen actual por producto_uuid
  const invByProd = {};
  for (const r of invRows) {
    if (!validWhUuids.has(r.almacen_uuid)) continue;
    if (!invByProd[r.producto_uuid]) invByProd[r.producto_uuid] = {};
    invByProd[r.producto_uuid][r.almacen_uuid] = Number(r.cantidad) || 0;
  }

  const stockMap = {};

  for (const prod of productos) {
    const pUuid = prod.uuid;
    if (!pUuid) continue;
    const globalQty = Math.max(0, Number(prod.cantidad) || 0);
    const inTransitQty = Math.max(0, Number(inTransitByProd[pUuid]) || 0);
    const targetAllocated = Math.max(0, Number((globalQty - inTransitQty).toFixed(2)));
    const dist = { ...(invByProd[pUuid] || {}) };

    const allocatedSum = Object.values(dist).reduce((acc, q) => acc + Math.max(0, Number(q) || 0), 0);
    const diff = Number((targetAllocated - allocatedSum).toFixed(2));

    if (Math.abs(diff) > 0.005) {
      if (diff > 0) {
        const nextPrincipalQty = Number(((dist[principal.uuid] || 0) + diff).toFixed(2));
        dist[principal.uuid] = nextPrincipalQty;
        await upsertWarehouseStock(connection, cuentaId, principal.uuid, pUuid, nextPrincipalQty, Number(prod.minimo) || 5, Number(prod.maximo) || 0);
      } else {
        let remaining = Math.abs(diff);
        const order = [
          principal.uuid,
          ...warehouses.filter((w) => w.uuid !== principal.uuid).map((w) => w.uuid)
        ];
        for (const wUuid of order) {
          if (remaining <= 0.005) break;
          const avail = Number(dist[wUuid] || 0);
          if (avail <= 0) continue;
          const take = Math.min(avail, remaining);
          const nextQty = Number((avail - take).toFixed(2));
          dist[wUuid] = nextQty;
          remaining = Number((remaining - take).toFixed(2));
          await upsertWarehouseStock(connection, cuentaId, wUuid, pUuid, nextQty, Number(prod.minimo) || 5, Number(prod.maximo) || 0);
        }
      }
    }

    // Limpiar entradas en 0 para respuesta compacta
    const cleanDist = {};
    for (const [wId, q] of Object.entries(dist)) {
      if (Number(q) > 0) cleanDist[wId] = Number(q);
    }
    stockMap[pUuid] = cleanDist;
  }

  return { principal, warehouses, stockMap };
}

export async function upsertWarehouseStock(connection, cuentaId, almacenUuid, productoUuid, cantidad, minimo = 5, maximo = 0) {
  const safeQty = Math.max(0, Number(cantidad) || 0);
  const [existing] = await connection.query(
    `SELECT id FROM InventarioAlmacen
     WHERE cuenta_id = ? AND almacen_uuid = ? AND producto_uuid = ? LIMIT 1`,
    [cuentaId, almacenUuid, productoUuid]
  );

  if (existing.length > 0) {
    await connection.query(
      `UPDATE InventarioAlmacen
       SET cantidad = ?, eliminado = 0
       WHERE id = ? AND cuenta_id = ?`,
      [safeQty, existing[0].id, cuentaId]
    );
  } else {
    await connection.query(
      `INSERT INTO InventarioAlmacen
        (cuenta_id, uuid, almacen_uuid, producto_uuid, cantidad, minimo, maximo, eliminado)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
      [cuentaId, uuidv4(), almacenUuid, productoUuid, safeQty, minimo, maximo]
    );
  }
}

function serializeAlmacen(row) {
  return {
    id: row.id,
    uuid: row.uuid,
    cuenta_id: row.cuenta_id,
    codigo: row.codigo || '',
    nombre: row.nombre || '',
    tipo: row.tipo || 'sucursal',
    direccion: row.direccion || '',
    telefono: row.telefono || '',
    responsable: row.responsable || '',
    notas: row.notas || '',
    es_principal: Number(row.es_principal) === 1,
    activo: Number(row.activo ?? 1) === 1,
    fecha_creacion: row.fecha_creacion || '',
    updated_at: row.updated_at || ''
  };
}

export async function getAlmacenes(req, res, next) {
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });

    const { all } = await ensurePrincipalWarehouseForCuenta(pool, cuentaId);
    res.json({
      success: true,
      data: all.map(serializeAlmacen)
    });
  } catch (error) {
    next(error);
  }
}

export async function getAlmacenesStock(req, res, next) {
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });

    const { stockMap } = await reconcileInventoryForCuenta(pool, cuentaId);
    const [rows] = await pool.query(
      `SELECT id, uuid, almacen_uuid, producto_uuid, cantidad, minimo, maximo, updated_at
       FROM InventarioAlmacen
       WHERE cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL)`,
      [cuentaId]
    );

    res.json({
      success: true,
      stock_map: stockMap,
      data: rows.map((r) => ({
        id: r.id,
        uuid: r.uuid,
        almacen_uuid: r.almacen_uuid,
        producto_uuid: r.producto_uuid,
        cantidad: Number(r.cantidad) || 0,
        minimo: Number(r.minimo) || 5,
        maximo: Number(r.maximo) || 0,
        updated_at: r.updated_at || ''
      }))
    });
  } catch (error) {
    next(error);
  }
}

export async function createAlmacen(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });

    const {
      uuid,
      codigo,
      nombre,
      tipo = 'sucursal',
      direccion = '',
      telefono = '',
      responsable = '',
      notas = '',
      es_principal = false
    } = req.body;

    if (!nombre || !String(nombre).trim()) {
      return res.status(400).json({ success: false, message: 'El nombre del almacén es obligatorio.' });
    }

    await connection.beginTransaction();

    const [existingAll] = await connection.query(
      'SELECT COUNT(*) AS total FROM Almacenes WHERE cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL)',
      [cuentaId]
    );
    const count = Number(existingAll[0]?.total || 0);
    const isPrincipal = count === 0 ? 1 : (es_principal ? 1 : 0);

    if (isPrincipal === 1) {
      await connection.query(
        'UPDATE Almacenes SET es_principal = 0 WHERE cuenta_id = ?',
        [cuentaId]
      );
    }

    const almUuid = (uuid && String(uuid).trim()) || uuidv4();
    const cleanCode = (codigo && String(codigo).trim().toUpperCase()) || `LOC-${String(count + 1).padStart(2, '0')}`;
    const cleanTipo = isPrincipal === 1 ? 'principal' : String(tipo || 'sucursal').trim();
    const now = formatNowMySQL();

    const [result] = await connection.query(
      `INSERT INTO Almacenes
        (cuenta_id, uuid, codigo, nombre, tipo, direccion, telefono, responsable, notas, es_principal, activo, fecha_creacion, eliminado)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 0)`,
      [
        cuentaId,
        almUuid,
        cleanCode,
        String(nombre).trim(),
        cleanTipo,
        String(direccion || '').trim(),
        String(telefono || '').trim(),
        String(responsable || '').trim(),
        String(notas || '').trim(),
        isPrincipal,
        now
      ]
    );

    await connection.commit();

    const [created] = await pool.query(
      'SELECT * FROM Almacenes WHERE id = ? AND cuenta_id = ? LIMIT 1',
      [result.insertId, cuentaId]
    );

    res.status(201).json({
      success: true,
      message: 'Almacén creado exitosamente',
      data: serializeAlmacen(created[0])
    });
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
}

export async function updateAlmacen(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });

    const { uuid } = req.params;
    const [existing] = await connection.query(
      'SELECT * FROM Almacenes WHERE uuid = ? AND cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL) LIMIT 1',
      [uuid, cuentaId]
    );

    if (existing.length === 0) {
      return res.status(404).json({ success: false, message: 'Almacén no encontrado.' });
    }

    const current = existing[0];
    const {
      codigo = current.codigo,
      nombre = current.nombre,
      tipo = current.tipo,
      direccion = current.direccion,
      telefono = current.telefono,
      responsable = current.responsable,
      notas = current.notas,
      es_principal
    } = req.body;

    if (!nombre || !String(nombre).trim()) {
      return res.status(400).json({ success: false, message: 'El nombre del almacén es obligatorio.' });
    }

    await connection.beginTransaction();

    let nextPrincipal = Number(current.es_principal) === 1 ? 1 : 0;
    if (es_principal === true || es_principal === 1) {
      await connection.query('UPDATE Almacenes SET es_principal = 0 WHERE cuenta_id = ?', [cuentaId]);
      nextPrincipal = 1;
    }

    await connection.query(
      `UPDATE Almacenes
       SET codigo = ?, nombre = ?, tipo = ?, direccion = ?, telefono = ?, responsable = ?, notas = ?, es_principal = ?
       WHERE uuid = ? AND cuenta_id = ?`,
      [
        String(codigo || '').trim().toUpperCase(),
        String(nombre).trim(),
        nextPrincipal === 1 ? 'principal' : String(tipo || 'sucursal').trim(),
        String(direccion || '').trim(),
        String(telefono || '').trim(),
        String(responsable || '').trim(),
        String(notas || '').trim(),
        nextPrincipal,
        uuid,
        cuentaId
      ]
    );

    await connection.commit();

    const [updated] = await pool.query(
      'SELECT * FROM Almacenes WHERE uuid = ? AND cuenta_id = ? LIMIT 1',
      [uuid, cuentaId]
    );

    res.json({
      success: true,
      message: 'Almacén actualizado exitosamente',
      data: serializeAlmacen(updated[0])
    });
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
}

export async function deleteAlmacen(req, res, next) {
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });

    const { uuid } = req.params;
    const [existing] = await pool.query(
      'SELECT * FROM Almacenes WHERE uuid = ? AND cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL) LIMIT 1',
      [uuid, cuentaId]
    );

    if (existing.length === 0) {
      return res.status(404).json({ success: false, message: 'Almacén no encontrado.' });
    }

    if (Number(existing[0].es_principal) === 1) {
      return res.status(400).json({
        success: false,
        message: 'No puedes eliminar el Almacén Principal. Asigna otro almacén como principal primero.'
      });
    }

    const [[stockCheck]] = await pool.query(
      `SELECT COALESCE(SUM(cantidad), 0) AS total_stock
       FROM InventarioAlmacen
       WHERE cuenta_id = ? AND almacen_uuid = ? AND (eliminado = 0 OR eliminado IS NULL)`,
      [cuentaId, uuid]
    );

    if (Number(stockCheck?.total_stock || 0) > 0) {
      return res.status(400).json({
        success: false,
        message: `Este almacén aún tiene ${Number(stockCheck.total_stock)} unidades en inventario. Traslada su stock antes de eliminarlo.`
      });
    }

    const [[transitCheck]] = await pool.query(
      `SELECT COUNT(*) AS total_transito
       FROM Traslados
       WHERE cuenta_id = ?
         AND estado = 'en_transito'
         AND (almacen_origen_uuid = ? OR almacen_destino_uuid = ?)
         AND (eliminado = 0 OR eliminado IS NULL)`,
      [cuentaId, uuid, uuid]
    );

    if (Number(transitCheck?.total_transito || 0) > 0) {
      return res.status(400).json({
        success: false,
        message: 'Este almacén tiene traslados en tránsito pendientes. Confírmalos o anúlalos antes de eliminarlo.'
      });
    }

    await pool.query(
      'UPDATE Almacenes SET eliminado = 1, activo = 0 WHERE uuid = ? AND cuenta_id = ?',
      [uuid, cuentaId]
    );

    res.json({ success: true, message: 'Almacén eliminado correctamente.' });
  } catch (error) {
    next(error);
  }
}

/**
 * Helper dinámico para ajustar Productos.cantidad por un delta (positivo o negativo)
 * manteniendo compatibilidad con columnas heredadas (cantidad/Cantidad, id/IDProducto).
 */
async function applyDeltaToGlobalProduct(connection, cuentaId, productoUuid, delta) {
  if (!productoUuid || Math.abs(delta) < 0.0001) return;
  const [cols] = await connection.query('SHOW COLUMNS FROM `Productos`');
  const colNames = cols.map((c) => c.Field);
  const stockCols = colNames.filter((c) => ['cantidad', 'existencia', 'stock', 'stock_actual'].includes(c.toLowerCase()));
  const activeStockCols = stockCols.length > 0 ? stockCols : ['cantidad'];
  const idCol = colNames.find((c) => c.toLowerCase() === 'id') || colNames.find((c) => c.toLowerCase() === 'idproducto') || 'id';
  const uuidCol = colNames.find((c) => c.toLowerCase() === 'uuid');

  let row = null;
  if (uuidCol && !String(productoUuid).startsWith('PROD-')) {
    const [rows] = await connection.query(
      `SELECT * FROM Productos WHERE \`${uuidCol}\` = ? AND cuenta_id = ? LIMIT 1 FOR UPDATE`,
      [productoUuid, cuentaId]
    );
    if (rows.length > 0) row = rows[0];
  }
  if (!row && /^PROD-(\d+)$/i.test(String(productoUuid))) {
    const numId = parseInt(String(productoUuid).replace(/^PROD-/i, ''), 10);
    const [rows] = await connection.query(
      `SELECT * FROM Productos WHERE \`${idCol}\` = ? AND cuenta_id = ? LIMIT 1 FOR UPDATE`,
      [numId, cuentaId]
    );
    if (rows.length > 0) row = rows[0];
  }
  if (!row) return;

  const currentVal = Number(row.cantidad ?? row.Cantidad ?? row.existencia ?? row.stock ?? 0) || 0;
  const nextVal = Number(Math.max(0, currentVal + delta).toFixed(2));
  const setClauses = activeStockCols.map((c) => `\`${c}\` = ?`).join(', ');
  const vals = activeStockCols.map(() => nextVal);

  if (row[idCol] !== undefined && row[idCol] !== null) {
    await connection.query(
      `UPDATE Productos SET ${setClauses} WHERE \`${idCol}\` = ? AND cuenta_id = ?`,
      [...vals, row[idCol], cuentaId]
    );
  } else if (uuidCol && row[uuidCol]) {
    await connection.query(
      `UPDATE Productos SET ${setClauses} WHERE \`${uuidCol}\` = ? AND cuenta_id = ?`,
      [...vals, row[uuidCol], cuentaId]
    );
  }
}

function serializeAjuste(row) {
  return {
    id: row.id,
    uuid: row.uuid,
    codigo: row.codigo || '',
    fecha: row.fecha || '',
    almacen_uuid: row.almacen_uuid,
    almacen_nombre: row.almacen_nombre || '',
    producto_uuid: row.producto_uuid,
    producto_nombre: row.producto_nombre || '',
    tipo: row.tipo || 'merma',
    cantidad_anterior: Number(row.cantidad_anterior) || 0,
    cantidad_nueva: Number(row.cantidad_nueva) || 0,
    diferencia: Number(row.diferencia) || 0,
    motivo: row.motivo || '',
    responsable: row.responsable || '',
    costo_unitario: Number(row.costo_unitario) || 0,
    impacto_costo_usd: Number(row.impacto_costo_usd) || 0,
    updated_at: row.updated_at || ''
  };
}

export async function getAjustesInventario(req, res, next) {
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });

    const { almacen_uuid, tipo } = req.query;
    const conditions = ['cuenta_id = ?', '(eliminado = 0 OR eliminado IS NULL)'];
    const params = [cuentaId];

    if (almacen_uuid) {
      conditions.push('almacen_uuid = ?');
      params.push(almacen_uuid);
    }
    if (tipo && tipo !== 'todos') {
      conditions.push('tipo = ?');
      params.push(tipo);
    }

    const [rows] = await pool.query(
      `SELECT * FROM AjustesInventario WHERE ${conditions.join(' AND ')} ORDER BY id DESC LIMIT 300`,
      params
    );

    res.json({
      success: true,
      data: (rows || []).map(serializeAjuste)
    });
  } catch (error) {
    next(error);
  }
}

export async function createAjusteInventario(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });

    const {
      almacen_uuid,
      producto_uuid,
      producto_nombre = 'Producto',
      tipo = 'merma',
      cantidad,
      motivo,
      costo_unitario = 0
    } = req.body;

    const validTypes = ['merma', 'vencimiento', 'rotura', 'ajuste_positivo', 'ajuste_negativo', 'conteo_fisico'];
    if (!validTypes.includes(tipo)) {
      return res.status(400).json({ success: false, message: 'Tipo de ajuste inválido.' });
    }
    if (!almacen_uuid || !producto_uuid) {
      return res.status(400).json({ success: false, message: 'Debes seleccionar un almacén y un producto.' });
    }
    if (!motivo || !String(motivo).trim()) {
      return res.status(400).json({ success: false, message: 'El motivo del ajuste es obligatorio.' });
    }
    const qtyNum = Number(cantidad);
    if (Number.isNaN(qtyNum) || (tipo !== 'conteo_fisico' && qtyNum <= 0) || (tipo === 'conteo_fisico' && qtyNum < 0)) {
      return res.status(400).json({ success: false, message: 'Ingresa una cantidad válida.' });
    }

    await connection.beginTransaction();

    const [whRows] = await connection.query(
      'SELECT uuid, nombre FROM Almacenes WHERE uuid = ? AND cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL) LIMIT 1',
      [almacen_uuid, cuentaId]
    );
    if (whRows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Almacén no encontrado.' });
    }

    await reconcileInventoryForCuenta(connection, cuentaId);

    const [invRows] = await connection.query(
      `SELECT cantidad FROM InventarioAlmacen
       WHERE cuenta_id = ? AND almacen_uuid = ? AND producto_uuid = ? AND (eliminado = 0 OR eliminado IS NULL)
       LIMIT 1 FOR UPDATE`,
      [cuentaId, almacen_uuid, producto_uuid]
    );
    const cantidadAnterior = Number(invRows[0]?.cantidad || 0);

    let cantidadNueva = cantidadAnterior;
    if (tipo === 'conteo_fisico') {
      cantidadNueva = Number(qtyNum.toFixed(2));
    } else if (tipo === 'ajuste_positivo') {
      cantidadNueva = Number((cantidadAnterior + qtyNum).toFixed(2));
    } else {
      // merma, vencimiento, rotura, ajuste_negativo -> restan
      if (qtyNum > cantidadAnterior + 0.0001) {
        await connection.rollback();
        return res.status(400).json({
          success: false,
          message: `No puedes descontar ${qtyNum} uds porque "${whRows[0].nombre}" solo tiene ${cantidadAnterior} uds disponibles.`
        });
      }
      cantidadNueva = Number(Math.max(0, cantidadAnterior - qtyNum).toFixed(2));
    }

    const diferencia = Number((cantidadNueva - cantidadAnterior).toFixed(2));
    const costoUnit = Number(costo_unitario) || 0;
    const impactoCosto = Number((diferencia * costoUnit).toFixed(2));

    await upsertWarehouseStock(connection, cuentaId, almacen_uuid, producto_uuid, cantidadNueva);
    await applyDeltaToGlobalProduct(connection, cuentaId, producto_uuid, diferencia);

    const [[countRow]] = await connection.query(
      'SELECT COUNT(*) AS total FROM AjustesInventario WHERE cuenta_id = ?',
      [cuentaId]
    );
    const codigo = `AJ-${String(Number(countRow?.total || 0) + 1).padStart(4, '0')}`;
    const ajUuid = uuidv4();
    const now = formatNowMySQL();
    const responsable = req.user?.nombre || 'Administrador';

    await connection.query(
      `INSERT INTO AjustesInventario
        (cuenta_id, uuid, codigo, fecha, almacen_uuid, almacen_nombre, producto_uuid, producto_nombre, tipo, cantidad_anterior, cantidad_nueva, diferencia, motivo, responsable, costo_unitario, impacto_costo_usd, eliminado)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        cuentaId,
        ajUuid,
        codigo,
        now,
        whRows[0].uuid,
        whRows[0].nombre,
        producto_uuid,
        String(producto_nombre).trim(),
        tipo,
        cantidadAnterior,
        cantidadNueva,
        diferencia,
        String(motivo).trim(),
        responsable,
        costoUnit,
        impactoCosto
      ]
    );

    await connection.commit();

    const [created] = await pool.query(
      'SELECT * FROM AjustesInventario WHERE uuid = ? AND cuenta_id = ? LIMIT 1',
      [ajUuid, cuentaId]
    );

    res.status(201).json({
      success: true,
      message: `Ajuste ${codigo} registrado correctamente`,
      data: serializeAjuste(created[0])
    });
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
}

export async function createConteoFisico(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });

    const { almacen_uuid, motivo, items = [] } = req.body;
    if (!almacen_uuid) {
      return res.status(400).json({ success: false, message: 'Debes seleccionar el almacén a auditar.' });
    }
    if (!motivo || !String(motivo).trim()) {
      return res.status(400).json({ success: false, message: 'El motivo / observación del conteo físico es obligatorio.' });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Ingresa el conteo de al menos un producto.' });
    }

    await connection.beginTransaction();

    const [whRows] = await connection.query(
      'SELECT uuid, nombre FROM Almacenes WHERE uuid = ? AND cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL) LIMIT 1',
      [almacen_uuid, cuentaId]
    );
    if (whRows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Almacén no encontrado.' });
    }

    await reconcileInventoryForCuenta(connection, cuentaId);

    const [[countRow]] = await connection.query(
      'SELECT COUNT(*) AS total FROM AjustesInventario WHERE cuenta_id = ?',
      [cuentaId]
    );
    let seq = Number(countRow?.total || 0);
    const now = formatNowMySQL();
    const responsable = req.user?.nombre || 'Administrador';

    const resultados = [];
    for (const item of items) {
      const prodUuid = item.producto_uuid;
      const contado = Number(item.cantidad_contada);
      if (!prodUuid || Number.isNaN(contado) || contado < 0) continue;

      const [invRows] = await connection.query(
        `SELECT cantidad FROM InventarioAlmacen
         WHERE cuenta_id = ? AND almacen_uuid = ? AND producto_uuid = ? AND (eliminado = 0 OR eliminado IS NULL)
         LIMIT 1 FOR UPDATE`,
        [cuentaId, almacen_uuid, prodUuid]
      );
      const teorico = Number(invRows[0]?.cantidad || 0);
      const diferencia = Number((contado - teorico).toFixed(2));
      const costoUnit = Number(item.costo_unitario) || 0;
      const impactoCosto = Number((diferencia * costoUnit).toFixed(2));

      if (Math.abs(diferencia) > 0.0001) {
        seq += 1;
        const codigo = `AJ-${String(seq).padStart(4, '0')}`;
        const ajUuid = uuidv4();

        await upsertWarehouseStock(connection, cuentaId, almacen_uuid, prodUuid, contado);
        await applyDeltaToGlobalProduct(connection, cuentaId, prodUuid, diferencia);

        await connection.query(
          `INSERT INTO AjustesInventario
            (cuenta_id, uuid, codigo, fecha, almacen_uuid, almacen_nombre, producto_uuid, producto_nombre, tipo, cantidad_anterior, cantidad_nueva, diferencia, motivo, responsable, costo_unitario, impacto_costo_usd, eliminado)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'conteo_fisico', ?, ?, ?, ?, ?, ?, ?, 0)`,
          [
            cuentaId,
            ajUuid,
            codigo,
            now,
            whRows[0].uuid,
            whRows[0].nombre,
            prodUuid,
            String(item.producto_nombre || 'Producto').trim(),
            teorico,
            contado,
            diferencia,
            String(motivo).trim(),
            responsable,
            costoUnit,
            impactoCosto
          ]
        );
      }

      resultados.push({
        producto_uuid: prodUuid,
        producto_nombre: item.producto_nombre || 'Producto',
        teorico,
        contado,
        diferencia,
        impacto_costo_usd: impactoCosto
      });
    }

    await connection.commit();

    const conDiferencia = resultados.filter((r) => Math.abs(r.diferencia) > 0.0001).length;
    res.status(201).json({
      success: true,
      message: `Conteo físico completado (${resultados.length} productos revisados, ${conDiferencia} con diferencia ajustada).`,
      data: resultados
    });
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
}
