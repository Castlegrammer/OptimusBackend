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

function parseSinceParam(rawSince) {
  if (!rawSince || typeof rawSince !== 'string') return null;
  const trimmed = rawSince.trim();
  if (!trimmed) return null;

  // Formato YYYY-MM-DD simple
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed} 00:00:00`;
  }
  // Formato YYYY-MM-DD HH:MM:SS
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 19).replace('T', ' ');
  }
  return null;
}

async function getTableColumns(connection, tableName) {
  try {
    const [cols] = await connection.query(`SHOW COLUMNS FROM \`${tableName}\``);
    return cols.map((c) => c.Field);
  } catch (e) {
    return [];
  }
}

/**
 * Upsert seguro y estrictamente aislado por (cuenta_id, uuid).
 * - Nunca confía en cuenta_id del cliente: siempre fuerza cuentaId del JWT.
 * - Nunca actualiza un registro de otro usuario (WHERE uuid = ? AND cuenta_id = ?).
 */
async function upsertTenantRow(connection, tableName, cols, cuentaId, uuid, candidateFields, skipPkLowerNames = []) {
  const skipSet = new Set(['id', 'uuid', 'cuenta_id', 'idcuenta', ...skipPkLowerNames]);
  const insertSkipSet = new Set(['id', ...skipPkLowerNames]);

  const [existing] = await connection.query(
    `SELECT 1 FROM \`${tableName}\` WHERE \`uuid\` = ? AND \`cuenta_id\` = ? LIMIT 1`,
    [uuid, cuentaId]
  );

  // Siempre forzar cuenta_id del JWT
  const safeFields = {
    ...candidateFields,
    cuenta_id: cuentaId,
    idcuenta: cuentaId,
    uuid
  };

  if (existing && existing.length > 0) {
    const setClauses = [];
    const setVals = [];
    for (const col of cols) {
      const lowerCol = col.toLowerCase();
      if (skipSet.has(lowerCol)) continue;
      if (lowerCol in safeFields && safeFields[lowerCol] !== undefined) {
        setClauses.push(`\`${col}\` = ?`);
        setVals.push(safeFields[lowerCol]);
      }
    }
    if (setClauses.length > 0) {
      setVals.push(uuid, cuentaId);
      await connection.query(
        `UPDATE \`${tableName}\` SET ${setClauses.join(', ')} WHERE \`uuid\` = ? AND \`cuenta_id\` = ?`,
        setVals
      );
    }
  } else {
    const insertCols = [];
    const insertVals = [];
    const placeholders = [];
    for (const col of cols) {
      const lowerCol = col.toLowerCase();
      if (insertSkipSet.has(lowerCol)) continue;
      if (lowerCol in safeFields && safeFields[lowerCol] !== undefined) {
        insertCols.push(`\`${col}\``);
        insertVals.push(safeFields[lowerCol]);
        placeholders.push('?');
      }
    }
    if (insertCols.length > 0) {
      await connection.query(
        `INSERT INTO \`${tableName}\` (${insertCols.join(', ')}) VALUES (${placeholders.join(', ')})`,
        insertVals
      );
    }
  }
}

/**
 * SELECT estrictamente filtrado por cuenta_id = ? (y opcionalmente updated_at >= ?).
 */
async function selectTenantRows(tableName, cuentaId, sinceSql, extraWhere = '', orderBy = '') {
  const conditions = ['`cuenta_id` = ?'];
  const params = [cuentaId];

  if (sinceSql) {
    conditions.push('`updated_at` >= ?');
    params.push(sinceSql);
  }
  if (extraWhere) {
    conditions.push(extraWhere);
  }

  const sql = `SELECT * FROM \`${tableName}\` WHERE ${conditions.join(' AND ')}${orderBy ? ` ${orderBy}` : ''}`;

  try {
    const [rows] = await pool.query(sql, params);
    return rows;
  } catch (err) {
    // Si la tabla todavía no tiene updated_at, reintentar manteniendo SIEMPRE cuenta_id = ?
    if (sinceSql && (err.code === 'ER_BAD_FIELD_ERROR' || String(err.message).includes('updated_at'))) {
      const fallbackConds = ['`cuenta_id` = ?'];
      if (extraWhere) fallbackConds.push(extraWhere);
      const fallbackSql = `SELECT * FROM \`${tableName}\` WHERE ${fallbackConds.join(' AND ')}${orderBy ? ` ${orderBy}` : ''}`;
      const [rows] = await pool.query(fallbackSql, [cuentaId]);
      return rows;
    }
    throw err;
  }
}

export async function pushSync(req, res, next) {
  const cuentaId = getAuthCuentaId(req);
  if (!cuentaId) {
    return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
  }

  const connection = await pool.getConnection();
  const serverTime = new Date().toISOString();

  try {
    await connection.beginTransaction();

    const {
      dispositivo_id = 'android-app',
      categorias = [],
      clientes = [],
      proveedores = [],
      productos = [],
      ventas = [],
      venta_detalles = [],
      compras = [],
      compra_detalles = [],
      abonos_clientes = [],
      pagos_proveedores = [],
      almacenes = [],
      inventario_almacen = [],
      traslados = [],
      traslado_detalles = [],
      ajustes_inventario = []
    } = req.body;

    let totalProcesados = 0;
    const syncErrors = [];
    const syncedUuids = {
      categorias: [],
      clientes: [],
      proveedores: [],
      productos: [],
      ventas: [],
      venta_detalles: [],
      compras: [],
      compra_detalles: [],
      abonos_clientes: [],
      pagos_proveedores: [],
      almacenes: [],
      inventario_almacen: [],
      traslados: [],
      traslado_detalles: [],
      ajustes_inventario: []
    };

    // 1. Categorías
    if (categorias.length > 0) {
      const catCols = await getTableColumns(connection, 'Categorias');
      for (const c of categorias) {
        if (!c.eliminado && (!c.nombre || !String(c.nombre).trim())) continue;
        try {
          await upsertTenantRow(
            connection,
            'Categorias',
            catCols,
            cuentaId,
            c.uuid,
            {
              nombre: c.nombre || '',
              eliminado: c.eliminado ? 1 : 0
            },
            ['idcategoria']
          );
          syncedUuids.categorias.push(c.uuid);
          totalProcesados++;
        } catch (eCat) {
          console.warn('Sync push categoria error:', eCat.message);
          syncErrors.push({ table: 'categorias', uuid: c.uuid, error: eCat.message });
        }
      }
    }

    // 2. Clientes
    if (clientes.length > 0) {
      const cliCols = await getTableColumns(connection, 'Clientes');
      for (const c of clientes) {
        if (!c.eliminado && (!c.nombre || !String(c.nombre).trim())) continue;
        const fechaCreacionC = c.fecha_creacion || formatNowMySQL();
        try {
          await upsertTenantRow(
            connection,
            'Clientes',
            cliCols,
            cuentaId,
            c.uuid,
            {
              nombre: c.nombre || '',
              responsable: c.responsable || '',
              direccion: c.direccion || '',
              telefono: c.telefono || '',
              zona: c.zona || '',
              fecha_creacion: fechaCreacionC,
              eliminado: c.eliminado ? 1 : 0
            },
            ['idcliente']
          );
          syncedUuids.clientes.push(c.uuid);
          totalProcesados++;
        } catch (errCli) {
          console.warn('Sync push cliente error:', errCli.message);
          syncErrors.push({ table: 'clientes', uuid: c.uuid, error: errCli.message });
        }
      }
    }

    // 3. Proveedores
    if (proveedores.length > 0) {
      const provCols = await getTableColumns(connection, 'Proveedores');
      for (const p of proveedores) {
        if (!p.eliminado && (!p.nombre || !String(p.nombre).trim())) continue;
        const fechaCreacionP = p.fecha_creacion || formatNowMySQL();
        try {
          await upsertTenantRow(
            connection,
            'Proveedores',
            provCols,
            cuentaId,
            p.uuid,
            {
              nombre: p.nombre || '',
              responsable: p.responsable || '',
              direccion: p.direccion || '',
              telefono: p.telefono || '',
              zona: p.zona || '',
              fecha_creacion: fechaCreacionP,
              eliminado: p.eliminado ? 1 : 0
            },
            ['idproveedor', 'idcliente']
          );
          syncedUuids.proveedores.push(p.uuid);
          totalProcesados++;
        } catch (errProv) {
          console.warn('Sync push proveedor error:', errProv.message);
          syncErrors.push({ table: 'proveedores', uuid: p.uuid, error: errProv.message });
        }
      }
    }

    // 4. Productos
    if (productos.length > 0) {
      const prodCols = await getTableColumns(connection, 'Productos');
      for (const prod of productos) {
        if (!prod.eliminado && (!prod.nombre || !String(prod.nombre).trim())) continue;
        try {
          await upsertTenantRow(
            connection,
            'Productos',
            prodCols,
            cuentaId,
            prod.uuid,
            {
              nombre: prod.nombre || '',
              descripcion: prod.descripcion || '',
              categoria: prod.categoria || '',
              categoria_uuid: prod.categoria_uuid || null,
              proveedor: prod.proveedor || '',
              proveedor_uuid: prod.proveedor_uuid || null,
              marca: prod.marca || '',
              tamano: prod.tamano || '',
              color: prod.color || '',
              cantidad: parseFloat(prod.cantidad) || 0,
              costo: parseFloat(prod.costo) || 0,
              precio: parseFloat(prod.precio) || 0,
              unidad: prod.unidad || 'Unidad',
              maximo: parseFloat(prod.maximo) || 0,
              minimo: parseFloat(prod.minimo) || 0,
              fecha_vencimiento: prod.fecha_vencimiento || '',
              foto: prod.foto || null,
              exento_iva: prod.exento_iva ? 1 : 0,
              eliminado: prod.eliminado ? 1 : 0
            },
            ['idproducto']
          );
          syncedUuids.productos.push(prod.uuid);
          totalProcesados++;
        } catch (eProd) {
          console.warn('Sync push producto error:', eProd.message);
          syncErrors.push({ table: 'productos', uuid: prod.uuid, error: eProd.message });
        }
      }
    }

    // 5. Ventas
    if (ventas.length > 0) {
      const ventaCols = await getTableColumns(connection, 'Ventas');
      for (const v of ventas) {
        try {
          const totalNumV = parseFloat(v.total) || 0;
          const tasaBcvV = parseFloat(v.tasa_bcv) || 0;
          const totalBsV = parseFloat(v.total_bs) || (tasaBcvV > 0 ? Number((totalNumV * tasaBcvV).toFixed(2)) : 0);
          await upsertTenantRow(
            connection,
            'Ventas',
            ventaCols,
            cuentaId,
            v.uuid,
            {
              cliente: v.cliente || 'Consumidor Final',
              cliente_uuid: v.cliente_uuid || null,
              fecha: v.fecha || '',
              total: totalNumV,
              total_usd: parseFloat(v.total_usd) || totalNumV,
              total_bs: totalBsV,
              tasa_bcv: tasaBcvV,
              inicial: parseFloat(v.inicial !== undefined ? v.inicial : v.total) || 0,
              metodo_pago: v.metodo_pago ? String(v.metodo_pago).trim() : undefined,
              almacen_uuid: v.almacen_uuid || (req.user?.es_subusuario ? (req.user.almacen_uuid || null) : null),
              almacen_nombre: v.almacen_nombre || (req.user?.es_subusuario ? (req.user.almacen_nombre || '') : ''),
              vendedor_uuid: v.vendedor_uuid || (req.user?.es_subusuario ? (req.user.uuid || null) : null),
              vendedor_nombre: v.vendedor_nombre || req.user?.nombre || '',
              concepto: v.concepto || undefined,
              subtotal: v.subtotal !== undefined ? (parseFloat(v.subtotal) || 0) : undefined,
              iva_monto: v.iva_monto !== undefined ? (parseFloat(v.iva_monto) || 0) : undefined,
              igtf_monto: v.igtf_monto !== undefined ? (parseFloat(v.igtf_monto) || 0) : undefined,
              iva_pct: v.iva_pct !== undefined ? (parseFloat(v.iva_pct) || 0) : undefined,
              igtf_pct: v.igtf_pct !== undefined ? (parseFloat(v.igtf_pct) || 0) : undefined,
              eliminado: v.eliminado ? 1 : 0
            },
            ['idventa']
          );
          syncedUuids.ventas.push(v.uuid);
          totalProcesados++;
        } catch (eV) {
          console.warn('Sync push venta error:', eV.message);
          syncErrors.push({ table: 'ventas', uuid: v.uuid, error: eV.message });
        }
      }
    }

    // 6. Venta Detalles
    if (venta_detalles.length > 0) {
      const vdetCols = await getTableColumns(connection, 'VentaDetalles');
      const ventaIdByUuid = new Map();
      const touchedVentaUuids = new Set();

      for (const vd of venta_detalles) {
        try {
          let resolvedVentaId = null;
          if (vd.venta_uuid) {
            if (ventaIdByUuid.has(vd.venta_uuid)) {
              resolvedVentaId = ventaIdByUuid.get(vd.venta_uuid);
            } else {
              try {
                const [vRows] = await connection.query(
                  'SELECT * FROM `Ventas` WHERE `uuid` = ? AND `cuenta_id` = ? LIMIT 1',
                  [vd.venta_uuid, cuentaId]
                );
                if (vRows && vRows.length > 0) {
                  resolvedVentaId = vRows[0].id ?? vRows[0].IDVenta ?? vRows[0].ID ?? null;
                }
              } catch (eLookup) {}
              ventaIdByUuid.set(vd.venta_uuid, resolvedVentaId);
            }
            touchedVentaUuids.add(vd.venta_uuid);
          }

          await upsertTenantRow(
            connection,
            'VentaDetalles',
            vdetCols,
            cuentaId,
            vd.uuid,
            {
              venta_uuid: vd.venta_uuid,
              venta_id: resolvedVentaId,
              idventa: resolvedVentaId,
              producto_uuid: vd.producto_uuid || null,
              producto: vd.producto || 'Producto',
              nombre: vd.producto || 'Producto',
              cantidad: parseFloat(vd.cantidad) || 1,
              precio: parseFloat(vd.precio) || 0,
              total: parseFloat(vd.total) || 0,
              fecha: vd.fecha || '',
              eliminado: vd.eliminado ? 1 : 0
            },
            ['idventadetalle', 'iddetalle']
          );
          syncedUuids.venta_detalles.push(vd.uuid);
          totalProcesados++;
        } catch (eVD) {
          console.warn('Sync push venta detalle error:', eVD.message);
          syncErrors.push({ table: 'venta_detalles', uuid: vd.uuid, error: eVD.message });
        }
      }

      // Actualizar concepto resumen en Ventas si quedó vacío o genérico ("Venta Mostrador")
      for (const vUuid of touchedVentaUuids) {
        try {
          const [detList] = await connection.query(
            'SELECT * FROM `VentaDetalles` WHERE `venta_uuid` = ? AND `cuenta_id` = ? AND (eliminado = 0 OR eliminado IS NULL)',
            [vUuid, cuentaId]
          );
          if (detList && detList.length > 0) {
            const resumen = detList
              .map((d) => `${Number(d.cantidad ?? d.Cantidad ?? 1)}x ${d.producto || d.Producto || d.nombre || 'Producto'}`)
              .join(', ');
            await connection.query(
              'UPDATE `Ventas` SET `concepto` = ? WHERE `uuid` = ? AND `cuenta_id` = ? AND (`concepto` IS NULL OR `concepto` = "" OR LOWER(`concepto`) IN ("venta mostrador", "venta en mostrador"))',
              [resumen, vUuid, cuentaId]
            );
          }
        } catch (eConc) {}
      }
    }

    // 7. Compras
    if (compras.length > 0) {
      const compraCols = await getTableColumns(connection, 'Compras');
      for (const c of compras) {
        const cTotal = Number(c.total) || 0;
        const cInicial = Number(c.inicial !== undefined ? c.inicial : c.total) || 0;
        const cFecha = c.fecha || new Date().toISOString().split('T')[0];
        const cProv = c.proveedor || 'Proveedor Directo';

        try {
          await upsertTenantRow(
            connection,
            'Compras',
            compraCols,
            cuentaId,
            c.uuid,
            {
              proveedor: cProv,
              proveedor_uuid: c.proveedor_uuid || null,
              fecha: cFecha,
              total: cTotal,
              inicial: cInicial,
              almacen_uuid: c.almacen_uuid || undefined,
              almacen_nombre: c.almacen_nombre || undefined,
              concepto: c.concepto || undefined,
              eliminado: c.eliminado ? 1 : 0
            },
            ['idcompra']
          );
          syncedUuids.compras.push(c.uuid);
          totalProcesados++;
        } catch (eC) {
          console.warn('Sync push compra error:', eC.message);
          syncErrors.push({ table: 'compras', uuid: c.uuid, error: eC.message });
        }
      }
    }

    // 8. Compra Detalles
    if (compra_detalles.length > 0) {
      let cdetTable = 'CompraDetalles';
      let cdetCols = await getTableColumns(connection, 'CompraDetalles');
      if (cdetCols.length === 0) {
        const altCols = await getTableColumns(connection, 'compra_detalles');
        if (altCols.length > 0) {
          cdetTable = 'compra_detalles';
          cdetCols = altCols;
        }
      }

      const compraIdByUuid = new Map();
      const compraUuidByIdPush = new Map();
      const touchedCompraUuids = new Set();

      for (const cd of compra_detalles) {
        try {
          let resolvedCompraUuid = (cd.compra_uuid || '').trim() || null;
          let resolvedCompraId = null;

          if (resolvedCompraUuid) {
            if (compraIdByUuid.has(resolvedCompraUuid)) {
              resolvedCompraId = compraIdByUuid.get(resolvedCompraUuid);
            } else {
              try {
                const [cRows] = await connection.query(
                  'SELECT * FROM `Compras` WHERE `uuid` = ? AND `cuenta_id` = ? LIMIT 1',
                  [resolvedCompraUuid, cuentaId]
                );
                if (cRows && cRows.length > 0) {
                  resolvedCompraId = cRows[0].id ?? cRows[0].IDCompra ?? cRows[0].ID ?? null;
                }
              } catch (eLookup) {}
              compraIdByUuid.set(resolvedCompraUuid, resolvedCompraId);
            }
          } else if (cd.compra_id || cd.id_compra) {
            const rawCid = String(cd.compra_id || cd.id_compra).trim();
            if (compraUuidByIdPush.has(rawCid)) {
              const cached = compraUuidByIdPush.get(rawCid);
              resolvedCompraUuid = cached.uuid;
              resolvedCompraId = cached.id;
            } else {
              try {
                const numCid = /^\d+$/.test(rawCid) ? parseInt(rawCid, 10) : -1;
                const [cRows] = await connection.query(
                  'SELECT * FROM `Compras` WHERE (`IDCompra` = ? OR `id` = ? OR `uuid` = ?) AND `cuenta_id` = ? LIMIT 1',
                  [numCid, numCid, rawCid, cuentaId]
                );
                if (cRows && cRows.length > 0) {
                  resolvedCompraUuid = cRows[0].uuid || cRows[0].UUID || null;
                  resolvedCompraId = cRows[0].id ?? cRows[0].IDCompra ?? cRows[0].ID ?? null;
                }
              } catch (eLookup2) {}
              compraUuidByIdPush.set(rawCid, { uuid: resolvedCompraUuid, id: resolvedCompraId });
            }
          }

          if (resolvedCompraUuid) {
            touchedCompraUuids.add(resolvedCompraUuid);
          }

          const prodName = String(cd.producto || cd.nombre || '').trim() || 'Producto';
          const qtyNum = parseFloat(cd.cantidad) || 1;
          const unitCost = parseFloat(cd.precio || cd.costo) || 0;
          const lineTotal = parseFloat(cd.total) || (qtyNum * unitCost);

          await upsertTenantRow(
            connection,
            cdetTable,
            cdetCols,
            cuentaId,
            cd.uuid,
            {
              compra_uuid: resolvedCompraUuid,
              compra_id: resolvedCompraId,
              idcompra: resolvedCompraId,
              producto_uuid: cd.producto_uuid || null,
              producto: prodName,
              nombre: prodName,
              cantidad: qtyNum,
              precio: unitCost,
              costo: unitCost,
              total: lineTotal,
              fecha: cd.fecha || '',
              eliminado: cd.eliminado ? 1 : 0
            },
            ['idcompradetalle', 'iddetalle']
          );
          syncedUuids.compra_detalles.push(cd.uuid);
          totalProcesados++;
        } catch (eCD) {
          console.warn('Sync push compra detalle error:', eCD.message);
          syncErrors.push({ table: 'compra_detalles', uuid: cd.uuid, error: eCD.message });
        }
      }

      // Actualizar concepto resumen en Compras si existe columna y quedó vacía
      for (const cUuid of touchedCompraUuids) {
        try {
          const [detList] = await connection.query(
            `SELECT * FROM \`${cdetTable}\` WHERE \`compra_uuid\` = ? AND \`cuenta_id\` = ? AND (eliminado = 0 OR eliminado IS NULL)`,
            [cUuid, cuentaId]
          );
          if (detList && detList.length > 0) {
            const resumen = detList
              .map((d) => `${Number(d.cantidad ?? d.Cantidad ?? 1)}x ${d.producto || d.Producto || d.nombre || d.Nombre || 'Producto'}`)
              .join(', ');
            await connection.query(
              'UPDATE `Compras` SET `concepto` = ? WHERE `uuid` = ? AND `cuenta_id` = ? AND (`concepto` IS NULL OR `concepto` = "")',
              [resumen, cUuid, cuentaId]
            );
          }
        } catch (eConc) {}
      }
    }

    // 9. Abonos Clientes
    if (abonos_clientes.length > 0) {
      const abonoCols = await getTableColumns(connection, 'AbonosClientes');
      for (const a of abonos_clientes) {
        try {
          await upsertTenantRow(
            connection,
            'AbonosClientes',
            abonoCols,
            cuentaId,
            a.uuid,
            {
              cliente: a.cliente || '',
              cliente_uuid: a.cliente_uuid || null,
              fecha: a.fecha || '',
              monto: parseFloat(a.monto) || 0,
              eliminado: a.eliminado ? 1 : 0
            },
            ['idabono']
          );
          syncedUuids.abonos_clientes.push(a.uuid);
          totalProcesados++;
        } catch (eA) {
          console.warn('Sync push abono error:', eA.message);
          syncErrors.push({ table: 'abonos_clientes', uuid: a.uuid, error: eA.message });
        }
      }
    }

    // 10. Pagos Proveedores
    if (pagos_proveedores.length > 0) {
      const pagoCols = await getTableColumns(connection, 'PagosAProveedores');
      for (const p of pagos_proveedores) {
        try {
          await upsertTenantRow(
            connection,
            'PagosAProveedores',
            pagoCols,
            cuentaId,
            p.uuid,
            {
              proveedor: p.proveedor || '',
              proveedor_uuid: p.proveedor_uuid || null,
              fecha: p.fecha || '',
              monto: parseFloat(p.monto) || 0,
              eliminado: p.eliminado ? 1 : 0
            },
            ['idabono', 'idpago']
          );
          syncedUuids.pagos_proveedores.push(p.uuid);
          totalProcesados++;
        } catch (eP) {
          console.warn('Sync push pago proveedor error:', eP.message);
          syncErrors.push({ table: 'pagos_proveedores', uuid: p.uuid, error: eP.message });
        }
      }
    }

    // 11. Almacenes
    if (almacenes.length > 0) {
      const almCols = await getTableColumns(connection, 'Almacenes');
      for (const a of almacenes) {
        if (!a.eliminado && (!a.nombre || !String(a.nombre).trim())) continue;
        try {
          await upsertTenantRow(connection, 'Almacenes', almCols, cuentaId, a.uuid, {
            codigo: a.codigo || '',
            nombre: a.nombre || '',
            tipo: a.tipo || 'sucursal',
            direccion: a.direccion || '',
            telefono: a.telefono || '',
            responsable: a.responsable || '',
            notas: a.notas || '',
            es_principal: a.es_principal ? 1 : 0,
            activo: a.activo === 0 ? 0 : 1,
            fecha_creacion: a.fecha_creacion || formatNowMySQL(),
            eliminado: a.eliminado ? 1 : 0
          });
          syncedUuids.almacenes.push(a.uuid);
          totalProcesados++;
        } catch (eA) {
          console.warn('Sync push almacen error:', eA.message);
          syncErrors.push({ table: 'almacenes', uuid: a.uuid, error: eA.message });
        }
      }
    }

    // 12. Inventario por Almacén
    if (inventario_almacen.length > 0) {
      const invCols = await getTableColumns(connection, 'InventarioAlmacen');
      for (const inv of inventario_almacen) {
        try {
          await upsertTenantRow(connection, 'InventarioAlmacen', invCols, cuentaId, inv.uuid, {
            almacen_uuid: inv.almacen_uuid,
            producto_uuid: inv.producto_uuid,
            cantidad: parseFloat(inv.cantidad) || 0,
            minimo: parseFloat(inv.minimo ?? 5) || 5,
            maximo: parseFloat(inv.maximo) || 0,
            eliminado: inv.eliminado ? 1 : 0
          });
          syncedUuids.inventario_almacen.push(inv.uuid);
          totalProcesados++;
        } catch (eInv) {
          console.warn('Sync push inventario_almacen error:', eInv.message);
          syncErrors.push({ table: 'inventario_almacen', uuid: inv.uuid, error: eInv.message });
        }
      }
    }

    // 13. Traslados
    if (traslados.length > 0) {
      const trCols = await getTableColumns(connection, 'Traslados');
      for (const tr of traslados) {
        try {
          await upsertTenantRow(connection, 'Traslados', trCols, cuentaId, tr.uuid, {
            codigo: tr.codigo || `TR-${Date.now().toString().slice(-4)}`,
            fecha: tr.fecha || formatNowMySQL(),
            almacen_origen_uuid: tr.almacen_origen_uuid,
            almacen_origen_nombre: tr.almacen_origen_nombre || '',
            almacen_destino_uuid: tr.almacen_destino_uuid,
            almacen_destino_nombre: tr.almacen_destino_nombre || '',
            estado: tr.estado || 'completado',
            responsable: tr.responsable || '',
            observacion: tr.observacion || '',
            total_unidades: parseFloat(tr.total_unidades) || 0,
            valor_costo_usd: parseFloat(tr.valor_costo_usd) || 0,
            valor_venta_usd: parseFloat(tr.valor_venta_usd) || 0,
            fecha_recepcion: tr.fecha_recepcion || null,
            fecha_anulacion: tr.fecha_anulacion || null,
            eliminado: tr.eliminado ? 1 : 0
          });
          syncedUuids.traslados.push(tr.uuid);
          totalProcesados++;
        } catch (eTr) {
          console.warn('Sync push traslado error:', eTr.message);
          syncErrors.push({ table: 'traslados', uuid: tr.uuid, error: eTr.message });
        }
      }
    }

    // 14. Traslado Detalles
    if (traslado_detalles.length > 0) {
      const tdCols = await getTableColumns(connection, 'TrasladoDetalles');
      for (const td of traslado_detalles) {
        try {
          await upsertTenantRow(connection, 'TrasladoDetalles', tdCols, cuentaId, td.uuid, {
            traslado_uuid: td.traslado_uuid,
            producto_uuid: td.producto_uuid || null,
            producto_nombre: td.producto_nombre || 'Producto',
            categoria: td.categoria || 'General',
            cantidad: parseFloat(td.cantidad) || 1,
            costo_unitario: parseFloat(td.costo_unitario) || 0,
            precio_unitario: parseFloat(td.precio_unitario) || 0,
            eliminado: td.eliminado ? 1 : 0
          });
          syncedUuids.traslado_detalles.push(td.uuid);
          totalProcesados++;
        } catch (eTd) {
          console.warn('Sync push traslado_detalle error:', eTd.message);
          syncErrors.push({ table: 'traslado_detalles', uuid: td.uuid, error: eTd.message });
        }
      }
    }

    // 15. Ajustes de Inventario (Kardex: stock inicial, ajustes manuales, mermas)
    if (ajustes_inventario.length > 0) {
      const ajCols = await getTableColumns(connection, 'AjustesInventario');
      for (const aj of ajustes_inventario) {
        try {
          await upsertTenantRow(connection, 'AjustesInventario', ajCols, cuentaId, aj.uuid, {
            codigo: aj.codigo || `AJ-${String(aj.uuid).slice(0, 6).toUpperCase()}`,
            fecha: aj.fecha || '',
            almacen_uuid: aj.almacen_uuid || null,
            almacen_nombre: aj.almacen_nombre || 'Principal',
            producto_uuid: aj.producto_uuid || null,
            producto_nombre: aj.producto_nombre || 'Producto',
            tipo: aj.tipo || 'ajuste_manual',
            cantidad_anterior: parseFloat(aj.cantidad_anterior) || 0,
            cantidad_nueva: parseFloat(aj.cantidad_nueva) || 0,
            diferencia: parseFloat(aj.diferencia) || 0,
            motivo: aj.motivo || '',
            responsable: aj.responsable || req.user?.nombre || '',
            costo_unitario: parseFloat(aj.costo_unitario) || 0,
            impacto_costo_usd: parseFloat(aj.impacto_costo_usd) || 0,
            eliminado: aj.eliminado ? 1 : 0
          });
          syncedUuids.ajustes_inventario.push(aj.uuid);
          totalProcesados++;
        } catch (eAj) {
          console.warn('Sync push ajuste_inventario error:', eAj.message);
          syncErrors.push({ table: 'ajustes_inventario', uuid: aj.uuid, error: eAj.message });
        }
      }
    }

    // Registro de log de sincronización
    try {
      await connection.query(
        `INSERT INTO SyncLogs (cuenta_id, dispositivo_id, tipo_operacion, registros_afectados, ip_origen)
         VALUES (?, ?, 'PUSH', ?, ?)`,
        [cuentaId, dispositivo_id, totalProcesados, req.ip || null]
      );
    } catch (eLog) {
      // Ignorar si SyncLogs no existe
    }

    await connection.commit();

    res.json({
      success: true,
      message: 'Sincronización PUSH completada con éxito',
      server_time: serverTime,
      total_procesados: totalProcesados,
      failed_count: syncErrors.length,
      ...(syncErrors.length > 0 && { errors: syncErrors }),
      synced_uuids: syncedUuids
    });
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
}

export async function pullSync(req, res, next) {
  const cuentaId = getAuthCuentaId(req);
  if (!cuentaId) {
    return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
  }

  const sinceSql = parseSinceParam(req.query.since);
  const serverTime = new Date().toISOString();

  try {
    // 1. Categorías (aislamiento estricto por cuenta_id = ?, incluye eliminados para propagar borrados al móvil)
    let categorias = [];
    try {
      const resCat = await selectTenantRows(
        'Categorias',
        cuentaId,
        sinceSql
      );
      categorias = resCat.map((c) => ({
        id: c.id || c.IDCategoria || c.ID,
        uuid: c.uuid || `CAT-${c.id || c.IDCategoria}`,
        nombre: c.nombre || c.Nombre || '',
        eliminado: (c.eliminado == 1 || c.Eliminado == 1) ? 1 : 0,
        updated_at: c.updated_at || serverTime
      }));
    } catch (eCat) {
      console.warn('Sync categorias pull warning:', eCat.message);
    }

    // 2. Clientes (aislamiento estricto por cuenta_id = ?)
    let clientes = [];
    try {
      const resCli = await selectTenantRows('Clientes', cuentaId, sinceSql, '', 'ORDER BY 1 DESC');
      clientes = resCli.map((c) => ({
        id: c.IDCliente || c.id || c.ID,
        uuid: c.uuid || `CLI-${c.IDCliente || c.id}`,
        nombre: c.Nombre || c.nombre || '',
        responsable: c.Responsable || c.responsable || '',
        direccion: c.Direccion || c.direccion || '',
        telefono: c.Telefono || c.telefono || '',
        zona: c.Zona || c.zona || 'Principal',
        fecha_creacion: c.fecha_creacion || c.FechaCreacion || c.Fecha || '',
        eliminado: (c.Eliminado == 1 || c.eliminado == 1) ? 1 : 0,
        updated_at: c.updated_at || c.fecha_creacion || serverTime
      }));
    } catch (eCli) {
      console.warn('Sync clientes pull warning:', eCli.message);
    }

    // 3. Proveedores (aislamiento estricto por cuenta_id = ?)
    let proveedores = [];
    try {
      const resProv = await selectTenantRows('Proveedores', cuentaId, sinceSql, '', 'ORDER BY 1 DESC');
      proveedores = resProv.map((p) => ({
        id: p.IDProveedor || p.IDCliente || p.id || p.ID,
        uuid: p.uuid || `PROV-${p.IDProveedor || p.IDCliente || p.id}`,
        nombre: p.Nombre || p.nombre || '',
        responsable: p.Responsable || p.responsable || '',
        direccion: p.Direccion || p.direccion || '',
        telefono: p.Telefono || p.telefono || '',
        zona: p.Zona || p.zona || 'Principal',
        fecha_creacion: p.fecha_creacion || p.FechaCreacion || p.Fecha_Creacion || p.Fecha || '',
        eliminado: (p.Eliminado == 1 || p.eliminado == 1) ? 1 : 0,
        updated_at: p.updated_at || p.fecha_creacion || serverTime
      }));
    } catch (eProv) {
      console.warn('Sync proveedores pull warning:', eProv.message);
    }

    // 4. Productos (aislamiento estricto por cuenta_id = ?, incluye eliminados para propagar borrados al móvil)
    let productos = [];
    try {
      const resProd = await selectTenantRows(
        'Productos',
        cuentaId,
        sinceSql
      );
      productos = resProd.map((p) => ({
        uuid: p.uuid || `PROD-${p.id || p.IDProducto || p.ID}`,
        nombre: p.nombre || p.Nombre || '',
        descripcion: p.descripcion || p.Descripcion || '',
        categoria: p.categoria || p.Categoria || '',
        categoria_uuid: p.categoria_uuid || null,
        proveedor: p.proveedor || p.Proveedor || '',
        proveedor_uuid: p.proveedor_uuid || null,
        marca: p.marca || p.Marca || '',
        tamano: p.tamano || p.Tamano || '',
        color: p.color || p.Color || '',
        cantidad: p.cantidad ?? p.Cantidad ?? 0,
        costo: p.costo ?? p.Costo ?? 0,
        precio: p.precio ?? p.Precio ?? 0,
        unidad: p.unidad || p.Unidad || 'Unidad',
        maximo: p.maximo ?? p.Maximo ?? 100,
        minimo: p.minimo ?? p.Minimo ?? 5,
        fecha_vencimiento: p.fecha_vencimiento || p.FechaVencimiento || null,
        foto: p.foto || p.Foto || null,
        exento_iva: (p.exento_iva == 1 || p.ExentoIva == 1) ? 1 : 0,
        eliminado: (p.eliminado == 1 || p.Eliminado == 1) ? 1 : 0,
        updated_at: p.updated_at || serverTime
      }));
    } catch (eProd) {
      console.warn('Sync productos pull warning:', eProd.message);
    }

    // 5. Ventas (aislamiento estricto por cuenta_id = ?)
    let ventas = [];
    const ventaUuidById = new Map();
    try {
      const resV = await selectTenantRows('Ventas', cuentaId, sinceSql);
      ventas = resV.map((v) => {
        const vId = v.id ?? v.IDVenta ?? v.ID ?? null;
        const vUuid = v.uuid || `VNT-${vId}`;
        if (vId !== null && vId !== undefined) {
          ventaUuidById.set(String(vId), vUuid);
        }
        return {
          id: vId,
          uuid: vUuid,
          cliente: v.cliente || v.Cliente || '',
          cliente_uuid: v.cliente_uuid || null,
          fecha: v.fecha || v.Fecha || '',
          total: v.total ?? v.Total ?? 0,
          total_usd: v.total_usd ?? v.total ?? v.Total ?? 0,
          total_bs: v.total_bs ?? v.TotalBs ?? 0,
          tasa_bcv: v.tasa_bcv ?? v.tasa ?? 0,
          inicial: v.inicial ?? v.Inicial ?? 0,
          metodo_pago: v.metodo_pago ?? null,
          almacen_uuid: v.almacen_uuid ?? null,
          almacen_nombre: v.almacen_nombre ?? '',
          vendedor_uuid: v.vendedor_uuid ?? null,
          vendedor_nombre: v.vendedor_nombre ?? '',
          concepto: v.concepto || v.Concepto || '',
          subtotal: v.subtotal ?? null,
          iva_monto: v.iva_monto ?? null,
          igtf_monto: v.igtf_monto ?? null,
          iva_pct: v.iva_pct ?? null,
          igtf_pct: v.igtf_pct ?? null,
          eliminado: (v.eliminado == 1 || v.Eliminado == 1) ? 1 : 0,
          updated_at: v.updated_at || serverTime
        };
      });
    } catch (eV) {
      console.warn('Sync ventas pull warning:', eV.message);
    }

    // 6. Venta Detalles (aislamiento estricto por cuenta_id = ?)
    let venta_detalles = [];
    try {
      const resVD = await selectTenantRows('VentaDetalles', cuentaId, sinceSql);
      venta_detalles = resVD.map((vd) => {
        const vdId = vd.IDVentaDetalle ?? vd.id ?? vd.ID ?? null;
        const vdVentaId = vd.venta_id ?? vd.IDVenta ?? vd.id_venta ?? null;
        const resolvedVentaUuid =
          vd.venta_uuid ||
          vd.VentaUUID ||
          (vdVentaId !== null && vdVentaId !== undefined ? (ventaUuidById.get(String(vdVentaId)) || `VNT-${vdVentaId}`) : null);
        return {
          id: vdId,
          uuid: vd.uuid || `VD-${vdId}`,
          venta_uuid: resolvedVentaUuid,
          producto_uuid: vd.producto_uuid || vd.ProductoUUID || null,
          producto: vd.Producto || vd.producto || vd.Nombre || vd.nombre || '',
          cantidad: Number(vd.Cantidad ?? vd.cantidad ?? 0),
          precio: Number(vd.Precio ?? vd.precio ?? 0),
          total: Number(vd.Total ?? vd.total ?? 0),
          fecha: vd.Fecha || vd.fecha || '',
          eliminado: (vd.eliminado == 1 || vd.Eliminado == 1) ? 1 : 0,
          updated_at: vd.updated_at || serverTime
        };
      });
    } catch (eVD) {
      console.warn('Sync venta_detalles pull warning:', eVD.message);
    }

    // 7. Compras (aislamiento estricto por cuenta_id = ?)
    let compras = [];
    const compraUuidById = new Map();
    try {
      const resC = await selectTenantRows('Compras', cuentaId, sinceSql, '', 'ORDER BY 1 DESC');
      compras = resC.map((c) => {
        const cId = c.IDCompra ?? c.id ?? c.ID ?? null;
        const cUuid = c.uuid || `COM-${cId || Date.now()}`;
        if (cId !== null && cId !== undefined) {
          compraUuidById.set(String(cId), cUuid);
        }
        const totalNum = Number(c.Total ?? c.total ?? c.monto ?? c.Monto ?? 0);
        const inicialNum = Number(c.Inicial ?? c.inicial ?? totalNum);
        return {
          id: cId,
          uuid: cUuid,
          proveedor: c.Proveedor || c.proveedor || 'Proveedor Directo',
          proveedor_uuid: c.proveedor_uuid || null,
          fecha: c.Fecha || c.fecha || '',
          total: isNaN(totalNum) ? 0 : totalNum,
          inicial: isNaN(inicialNum) ? 0 : inicialNum,
          almacen_uuid: c.almacen_uuid ?? null,
          almacen_nombre: c.almacen_nombre ?? '',
          concepto: c.concepto || c.Concepto || '',
          eliminado: (c.Eliminado == 1 || c.eliminado == 1) ? 1 : 0,
          updated_at: c.updated_at || c.Fecha || serverTime
        };
      });
    } catch (eC) {
      console.warn('Sync compras pull warning:', eC.message);
    }

    // 8. Compra Detalles (aislamiento estricto por cuenta_id = ?)
    let compra_detalles = [];
    try {
      let resCD = [];
      try {
        resCD = await selectTenantRows('CompraDetalles', cuentaId, sinceSql);
      } catch (eCDTable) {
        if (eCDTable.code === 'ER_NO_SUCH_TABLE' || String(eCDTable.message).includes("doesn't exist")) {
          resCD = await selectTenantRows('compra_detalles', cuentaId, sinceSql);
        } else {
          throw eCDTable;
        }
      }
      compra_detalles = resCD.map((cd) => {
        const cdId = cd.IDCompraDetalle ?? cd.id ?? cd.ID ?? null;
        const cdCompraId = cd.compra_id ?? cd.IDCompra ?? cd.id_compra ?? null;
        const resolvedCompraUuid =
          cd.compra_uuid ||
          cd.CompraUUID ||
          (cdCompraId !== null && cdCompraId !== undefined ? (compraUuidById.get(String(cdCompraId)) || `COM-${cdCompraId}`) : null);
        const qtyNum = Number(cd.Cantidad ?? cd.cantidad ?? 0);
        const unitPrice = Number(cd.Precio ?? cd.precio ?? cd.Costo ?? cd.costo ?? 0);
        const totalNum = Number(cd.Total ?? cd.total ?? 0) || (qtyNum * unitPrice);
        return {
          id: cdId,
          uuid: cd.uuid || `CD-${cdId}`,
          compra_uuid: resolvedCompraUuid,
          compra_id: cdCompraId,
          producto_uuid: cd.producto_uuid || cd.ProductoUUID || null,
          producto: cd.Producto || cd.producto || cd.Nombre || cd.nombre || '',
          cantidad: qtyNum,
          precio: unitPrice,
          total: totalNum,
          fecha: cd.Fecha || cd.fecha || '',
          eliminado: (cd.Eliminado == 1 || cd.eliminado == 1) ? 1 : 0,
          updated_at: cd.updated_at || serverTime
        };
      });
    } catch (eCD) {
      console.warn('Sync compra_detalles pull warning:', eCD.message);
    }

    // 9. Abonos Clientes (aislamiento estricto por cuenta_id = ?)
    let abonos_clientes = [];
    try {
      const resAC = await selectTenantRows('AbonosClientes', cuentaId, sinceSql);
      abonos_clientes = resAC.map((ac) => ({
        id: ac.IDAbono || ac.id || ac.ID,
        uuid: ac.uuid || `ABO-${ac.IDAbono || ac.id || ac.ID}`,
        cliente: ac.Cliente || ac.cliente || '',
        cliente_uuid: ac.cliente_uuid || null,
        fecha: ac.Fecha || ac.fecha || '',
        monto: Number(ac.Monto ?? ac.monto ?? 0),
        eliminado: (ac.Eliminado == 1 || ac.eliminado == 1) ? 1 : 0,
        updated_at: ac.updated_at || serverTime
      }));
    } catch (eAC) {
      console.warn('Sync abonos_clientes pull warning:', eAC.message);
    }

    // 10. Pagos Proveedores (aislamiento estricto por cuenta_id = ?)
    let pagos_proveedores = [];
    try {
      const resPP = await selectTenantRows('PagosAProveedores', cuentaId, sinceSql);
      pagos_proveedores = resPP.map((pp) => ({
        id: pp.IDAbono || pp.IDPago || pp.id || pp.ID,
        uuid: pp.uuid || `PAG-${pp.IDAbono || pp.IDPago || pp.id || pp.ID}`,
        proveedor: pp.Proveedor || pp.proveedor || '',
        proveedor_uuid: pp.proveedor_uuid || null,
        fecha: pp.Fecha || pp.fecha || '',
        monto: Number(pp.Monto ?? pp.monto ?? 0),
        eliminado: (pp.Eliminado == 1 || pp.eliminado == 1) ? 1 : 0,
        updated_at: pp.updated_at || serverTime
      }));
    } catch (ePP) {
      console.warn('Sync pagos_proveedores pull warning:', ePP.message);
    }

    // 11. Almacenes (aislamiento estricto por cuenta_id = ?)
    let almacenes = [];
    try {
      const resAlm = await selectTenantRows('Almacenes', cuentaId, sinceSql, '', 'ORDER BY es_principal DESC, id ASC');
      almacenes = resAlm.map((a) => ({
        id: a.id,
        uuid: a.uuid,
        codigo: a.codigo || '',
        nombre: a.nombre || '',
        tipo: a.tipo || 'sucursal',
        direccion: a.direccion || '',
        telefono: a.telefono || '',
        responsable: a.responsable || '',
        notas: a.notas || '',
        es_principal: Number(a.es_principal) === 1 ? 1 : 0,
        activo: Number(a.activo ?? 1) === 1 ? 1 : 0,
        fecha_creacion: a.fecha_creacion || '',
        eliminado: Number(a.eliminado) === 1 ? 1 : 0,
        updated_at: a.updated_at || serverTime
      }));
    } catch (eAlm) {
      console.warn('Sync almacenes pull warning:', eAlm.message);
    }

    // 12. Inventario por Almacén
    let inventario_almacen = [];
    try {
      const resInv = await selectTenantRows('InventarioAlmacen', cuentaId, sinceSql);
      inventario_almacen = resInv.map((inv) => ({
        id: inv.id,
        uuid: inv.uuid,
        almacen_uuid: inv.almacen_uuid,
        producto_uuid: inv.producto_uuid,
        cantidad: Number(inv.cantidad) || 0,
        minimo: Number(inv.minimo) || 5,
        maximo: Number(inv.maximo) || 0,
        eliminado: Number(inv.eliminado) === 1 ? 1 : 0,
        updated_at: inv.updated_at || serverTime
      }));
    } catch (eInv) {
      console.warn('Sync inventario_almacen pull warning:', eInv.message);
    }

    // 13. Traslados
    let traslados = [];
    try {
      const resTr = await selectTenantRows('Traslados', cuentaId, sinceSql, '', 'ORDER BY id DESC');
      traslados = resTr.map((tr) => ({
        id: tr.id,
        uuid: tr.uuid,
        codigo: tr.codigo || '',
        fecha: tr.fecha || '',
        almacen_origen_uuid: tr.almacen_origen_uuid,
        almacen_origen_nombre: tr.almacen_origen_nombre || '',
        almacen_destino_uuid: tr.almacen_destino_uuid,
        almacen_destino_nombre: tr.almacen_destino_nombre || '',
        estado: tr.estado || 'completado',
        responsable: tr.responsable || '',
        observacion: tr.observacion || '',
        total_unidades: Number(tr.total_unidades) || 0,
        valor_costo_usd: Number(tr.valor_costo_usd) || 0,
        valor_venta_usd: Number(tr.valor_venta_usd) || 0,
        fecha_recepcion: tr.fecha_recepcion || null,
        fecha_anulacion: tr.fecha_anulacion || null,
        eliminado: Number(tr.eliminado) === 1 ? 1 : 0,
        updated_at: tr.updated_at || serverTime
      }));
    } catch (eTr) {
      console.warn('Sync traslados pull warning:', eTr.message);
    }

    // 14. Traslado Detalles
    let traslado_detalles = [];
    try {
      const resTd = await selectTenantRows('TrasladoDetalles', cuentaId, sinceSql);
      traslado_detalles = resTd.map((td) => ({
        id: td.id,
        uuid: td.uuid,
        traslado_uuid: td.traslado_uuid,
        producto_uuid: td.producto_uuid || null,
        producto_nombre: td.producto_nombre || 'Producto',
        categoria: td.categoria || 'General',
        cantidad: Number(td.cantidad) || 0,
        costo_unitario: Number(td.costo_unitario) || 0,
        precio_unitario: Number(td.precio_unitario) || 0,
        eliminado: Number(td.eliminado) === 1 ? 1 : 0,
        updated_at: td.updated_at || serverTime
      }));
    } catch (eTd) {
      console.warn('Sync traslado_detalles pull warning:', eTd.message);
    }

    // 15. Ajustes de Inventario (Kardex)
    let ajustes_inventario = [];
    try {
      const resAj = await selectTenantRows('AjustesInventario', cuentaId, sinceSql, '', 'ORDER BY id DESC');
      ajustes_inventario = resAj.map((aj) => ({
        id: aj.id,
        uuid: aj.uuid,
        codigo: aj.codigo || '',
        fecha: aj.fecha || '',
        almacen_uuid: aj.almacen_uuid || null,
        almacen_nombre: aj.almacen_nombre || 'Principal',
        producto_uuid: aj.producto_uuid || null,
        producto_nombre: aj.producto_nombre || 'Producto',
        tipo: aj.tipo || 'ajuste_manual',
        cantidad_anterior: Number(aj.cantidad_anterior) || 0,
        cantidad_nueva: Number(aj.cantidad_nueva) || 0,
        diferencia: Number(aj.diferencia) || 0,
        motivo: aj.motivo || '',
        responsable: aj.responsable || '',
        costo_unitario: Number(aj.costo_unitario) || 0,
        impacto_costo_usd: Number(aj.impacto_costo_usd) || 0,
        eliminado: Number(aj.eliminado) === 1 ? 1 : 0,
        updated_at: aj.updated_at || serverTime
      }));
    } catch (eAj) {
      console.warn('Sync ajustes_inventario pull warning:', eAj.message);
    }

    const totalNovedades =
      categorias.length +
      clientes.length +
      proveedores.length +
      productos.length +
      ventas.length +
      venta_detalles.length +
      compras.length +
      compra_detalles.length +
      abonos_clientes.length +
      pagos_proveedores.length +
      almacenes.length +
      inventario_almacen.length +
      traslados.length +
      traslado_detalles.length +
      ajustes_inventario.length;

    res.json({
      success: true,
      message: 'Sincronización PULL ejecutada con éxito',
      server_time: serverTime,
      total_novedades: totalNovedades,
      data: {
        categorias,
        clientes,
        proveedores,
        productos,
        ventas,
        venta_detalles,
        compras,
        compra_detalles,
        abonos_clientes,
        pagos_proveedores,
        almacenes,
        inventario_almacen,
        traslados,
        traslado_detalles,
        ajustes_inventario
      }
    });
  } catch (error) {
    next(error);
  }
}

export async function getSyncStatus(req, res, next) {
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) {
      return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
    }

    let total_productos = 0;
    try {
      const [[resProd]] = await pool.query(
        'SELECT COUNT(*) as total FROM Productos WHERE cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL)',
        [cuentaId]
      );
      total_productos = resProd?.total || 0;
    } catch (e) {}

    let total_clientes = 0;
    try {
      const [[resCli]] = await pool.query(
        'SELECT COUNT(*) as total FROM Clientes WHERE cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL)',
        [cuentaId]
      );
      total_clientes = resCli?.total || 0;
    } catch (e) {}

    let total_ventas = 0;
    try {
      const [[resV]] = await pool.query(
        'SELECT COUNT(*) as total FROM Ventas WHERE cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL)',
        [cuentaId]
      );
      total_ventas = resV?.total || 0;
    } catch (e) {}

    let lastSync = null;
    try {
      const [rows] = await pool.query(
        'SELECT created_at, tipo_operacion, registros_afectados FROM SyncLogs WHERE cuenta_id = ? ORDER BY id DESC LIMIT 1',
        [cuentaId]
      );
      if (rows && rows.length > 0) lastSync = rows[0];
    } catch (e) {}

    res.json({
      success: true,
      status: 'online',
      cuenta: {
        id: req.user?.id,
        nombre: req.user?.nombre,
        email: req.user?.email
      },
      counts: {
        productos: total_productos,
        clientes: total_clientes,
        ventas: total_ventas
      },
      last_sync: lastSync,
      server_time: new Date().toISOString()
    });
  } catch (error) {
    next(error);
  }
}
