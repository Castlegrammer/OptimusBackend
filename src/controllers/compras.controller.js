import { v4 as uuidv4 } from 'uuid';
import { pool } from '../config/db.js';

let comprasTableCache = null;
let compraDetallesTableCache = null;

async function getComprasTableInfo() {
  if (comprasTableCache) return comprasTableCache;
  for (const table of ['Compras', 'compras', 'COMPRAS']) {
    try {
      const [cols] = await pool.query(`SHOW COLUMNS FROM \`${table}\``);
      if (cols && cols.length > 0) {
        comprasTableCache = { tableName: table, columns: cols.map((c) => c.Field) };
        return comprasTableCache;
      }
    } catch (e) {}
  }
  return { tableName: 'Compras', columns: [] };
}

async function getCompraDetallesTableInfo() {
  if (compraDetallesTableCache) return compraDetallesTableCache;
  for (const table of ['CompraDetalles', 'compra_detalles', 'compradetalles', 'COMPRADETALLES']) {
    try {
      const [cols] = await pool.query(`SHOW COLUMNS FROM \`${table}\``);
      if (cols && cols.length > 0) {
        compraDetallesTableCache = { tableName: table, columns: cols.map((c) => c.Field) };
        return compraDetallesTableCache;
      }
    } catch (e) {}
  }
  return { tableName: 'CompraDetalles', columns: [] };
}

function mapCompraDetalleRow(d) {
  const cantidad = Number(d.cantidad ?? d.Cantidad ?? 1) || 1;
  const precio = Number(d.precio ?? d.Precio ?? d.costo ?? d.Costo ?? 0) || 0;
  const total = Number(d.total ?? d.Total ?? 0) || (cantidad * precio);
  return {
    id: d.id ?? d.IDCompraDetalle ?? d.ID,
    uuid: d.uuid ?? d.UUID ?? null,
    producto_uuid: d.producto_uuid ?? d.ProductoUUID ?? null,
    producto: String(d.producto ?? d.Producto ?? d.nombre ?? d.Nombre ?? 'Producto').trim() || 'Producto',
    cantidad,
    precio,
    total
  };
}

export async function getCompras(req, res, next) {
  try {
    const cuentaId = Number(req.user?.id);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
    const { search = '' } = req.query;

    const comprasInfo = await getComprasTableInfo();
    const detallesInfo = await getCompraDetallesTableInfo();

    let rows = [];
    try {
      const [all] = await pool.query(
        `SELECT * FROM \`${comprasInfo.tableName}\` WHERE cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL) ORDER BY 1 DESC LIMIT 500`,
        [cuentaId]
      );
      rows = all;
    } catch (err) {
      console.error('Error SELECT * FROM Compras:', err.message);
      return res.json({ success: true, data: [] });
    }

    const filtered = rows.filter((r) => (r.Eliminado != 1 && r.eliminado != 1));

    // Consultar detalles de compra SOLO del usuario autenticado
    let allDetalles = [];
    try {
      const [detRows] = await pool.query(
        `SELECT * FROM \`${detallesInfo.tableName}\` WHERE cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL) ORDER BY 1 DESC LIMIT 10000`,
        [cuentaId]
      );
      allDetalles = detRows;
    } catch (eDet) {}

    let data = filtered.map((r) => {
      const compraId = r.IDCompra ?? r.id ?? r.ID ?? r.Id;
      const compraUuid = String(r.uuid ?? r.UUID ?? '').trim();
      const compraUuidNorm = compraUuid.toLowerCase();

      // Si el detalle trae compra_uuid exigir coincidencia exacta; si no, empatar por IDCompra/compra_id
      const cDetails = allDetalles.filter((d) => {
        const dCompraUuid = String(d.compra_uuid ?? d.CompraUUID ?? '').trim().toLowerCase();
        if (dCompraUuid && compraUuidNorm) {
          return dCompraUuid === compraUuidNorm;
        }
        const dCompraId = d.compra_id ?? d.IDCompra ?? d.id_compra;
        return Boolean(compraId && dCompraId !== null && dCompraId !== undefined && String(dCompraId) === String(compraId));
      });

      const detalles = cDetails.map(mapCompraDetalleRow);
      const totalCantidad = detalles.reduce((sum, d) => sum + (Number(d.cantidad) || 0), 0);
      const productosResumen = detalles.length > 0
        ? detalles.map((d) => `${d.cantidad}x ${d.producto}`).join(', ')
        : (r.concepto || r.Concepto || r.descripcion || r.Descripcion || '');

      const totalNum = Number(r.Total ?? r.total ?? r.monto ?? r.Monto ?? 0);
      const inicialNum = Number(r.Inicial ?? r.inicial ?? totalNum);

      return {
        id: compraId,
        uuid: compraUuid || `COM-${compraId || Date.now()}`,
        proveedor: r.Proveedor || r.proveedor || 'Proveedor Directo',
        proveedor_uuid: r.proveedor_uuid || r.ProveedorUUID || null,
        fecha: r.Fecha || r.fecha || r.created_at || '',
        total: isNaN(totalNum) ? 0 : totalNum,
        inicial: isNaN(inicialNum) ? 0 : inicialNum,
        almacen_uuid: r.almacen_uuid ?? null,
        almacen_nombre: r.almacen_nombre ?? '',
        concepto: r.concepto || r.Concepto || '',
        productos_resumen: productosResumen,
        total_cantidad: totalCantidad,
        detalles,
        eliminado: (r.Eliminado == 1 || r.eliminado == 1) ? 1 : 0,
        created_at: r.created_at || r.Fecha || ''
      };
    });

    if (search) {
      const term = search.toLowerCase();
      data = data.filter((c) => {
        const prov = String(c.proveedor || '').toLowerCase();
        const id = String(c.id || c.uuid || '').toLowerCase();
        const resumen = String(c.productos_resumen || '').toLowerCase();
        return prov.includes(term) || id.includes(term) || resumen.includes(term);
      });
    }

    res.json({
      success: true,
      data,
      total: data.length
    });
  } catch (error) {
    next(error);
  }
}

export async function getCompraById(req, res, next) {
  try {
    const cuentaId = Number(req.user?.id);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
    const { uuid } = req.params;
    const cleanId = String(uuid).replace(/^COM-/i, '').trim();
    const numId = /^\d+$/.test(cleanId) ? parseInt(cleanId, 10) : -1;

    const comprasInfo = await getComprasTableInfo();
    const detallesInfo = await getCompraDetallesTableInfo();

    const idCol = comprasInfo.columns.find((c) => c.toLowerCase() === 'idcompra')
      || comprasInfo.columns.find((c) => c.toLowerCase() === 'id')
      || 'id';

    const [compras] = await pool.query(
      `SELECT * FROM \`${comprasInfo.tableName}\` WHERE (uuid = ? OR \`${idCol}\` = ?) AND cuenta_id = ? LIMIT 1`,
      [uuid, numId, cuentaId]
    );

    if (!compras || compras.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Compra no encontrada'
      });
    }

    const r = compras[0];
    const compraId = r.IDCompra ?? r.id ?? r.ID ?? r.Id;
    const compraUuid = String(r.uuid ?? r.UUID ?? '').trim();

    let detalles = [];
    try {
      const dColsLower = new Set(detallesInfo.columns.map((c) => c.toLowerCase()));
      const conds = [];
      const params = [];
      if (dColsLower.has('compra_uuid') && compraUuid) {
        conds.push('`compra_uuid` = ?');
        params.push(compraUuid);
      }
      if (compraId !== null && compraId !== undefined) {
        if (dColsLower.has('compra_id')) {
          conds.push('(`compra_id` = ? AND (`compra_uuid` IS NULL OR `compra_uuid` = ""))');
          params.push(compraId);
        }
        if (dColsLower.has('idcompra')) {
          conds.push('(`IDCompra` = ? AND (`compra_uuid` IS NULL OR `compra_uuid` = ""))');
          params.push(compraId);
        }
      }
      if (conds.length > 0) {
        params.push(cuentaId);
        const [det] = await pool.query(
          `SELECT * FROM \`${detallesInfo.tableName}\` WHERE (${conds.join(' OR ')}) AND cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL)`,
          params
        );
        detalles = det.map(mapCompraDetalleRow);
      }
    } catch (eDet) {}

    const totalNum = Number(r.Total ?? r.total ?? r.monto ?? r.Monto ?? 0);
    const inicialNum = Number(r.Inicial ?? r.inicial ?? totalNum);
    const totalCantidad = detalles.reduce((sum, d) => sum + (Number(d.cantidad) || 0), 0);
    const productosResumen = detalles.length > 0
      ? detalles.map((d) => `${d.cantidad}x ${d.producto}`).join(', ')
      : (r.concepto || r.Concepto || '');

    res.json({
      success: true,
      data: {
        id: compraId,
        uuid: compraUuid || `COM-${compraId}`,
        proveedor: r.Proveedor || r.proveedor || 'Proveedor Directo',
        proveedor_uuid: r.proveedor_uuid || r.ProveedorUUID || null,
        fecha: r.Fecha || r.fecha || r.created_at || '',
        total: isNaN(totalNum) ? 0 : totalNum,
        inicial: isNaN(inicialNum) ? 0 : inicialNum,
        almacen_uuid: r.almacen_uuid ?? null,
        almacen_nombre: r.almacen_nombre ?? '',
        productos_resumen: productosResumen,
        total_cantidad: totalCantidad,
        detalles
      }
    });
  } catch (error) {
    next(error);
  }
}

export async function createCompra(req, res, next) {
  const cuentaId = Number(req.user?.id);
  if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });

  const connection = await pool.getConnection();
  const compraUuid = uuidv4();

  try {
    await connection.beginTransaction();

    const comprasInfo = await getComprasTableInfo();
    const detallesInfo = await getCompraDetallesTableInfo();

    const data = req.body || {};
    const total = parseFloat(data.total) || 0;
    const inicial = parseFloat(data.inicial !== undefined ? data.inicial : data.total) || 0;
    const proveedor = String(data.proveedor || 'Proveedor Directo').trim();
    const proveedorUuid = data.proveedor_uuid || null;
    const fecha = data.fecha || new Date().toISOString().split('T')[0];
    const almacenUuid = data.almacen_uuid || null;
    const almacenNombre = data.almacen_nombre || '';
    const rawDetalles = Array.isArray(data.detalles) ? data.detalles : [];
    const productosTexto = rawDetalles
      .map((d) => `${Number(d.cantidad) || 1}x ${d.producto || d.nombre || 'Producto'}`)
      .join(', ');

    // 1. Inserción dinámica en Compras
    const candidateCompra = {
      cuenta_id: cuentaId,
      idcuenta: cuentaId,
      uuid: compraUuid,
      proveedor,
      proveedor_uuid: proveedorUuid,
      fecha,
      total,
      monto: total,
      inicial,
      almacen_uuid: almacenUuid,
      almacen_nombre: almacenNombre,
      concepto: productosTexto || undefined,
      descripcion: productosTexto || undefined,
      eliminado: 0
    };

    const cCols = [];
    const cVals = [];
    const cPlaceholders = [];

    if (comprasInfo.columns.length > 0) {
      for (const col of comprasInfo.columns) {
        const lowerCol = col.toLowerCase();
        if (lowerCol === 'id' || lowerCol === 'idcompra') continue;
        if (lowerCol in candidateCompra && candidateCompra[lowerCol] !== undefined) {
          cCols.push(`\`${col}\``);
          cVals.push(candidateCompra[lowerCol]);
          cPlaceholders.push('?');
        }
      }
    }

    if (cCols.length === 0) {
      cCols.push('`cuenta_id`', '`uuid`', '`proveedor`', '`fecha`', '`total`', '`inicial`', '`eliminado`');
      cVals.push(cuentaId, compraUuid, proveedor, fecha, total, inicial, 0);
      cPlaceholders.push('?', '?', '?', '?', '?', '?', '?');
    }

    const [result] = await connection.query(
      `INSERT INTO \`${comprasInfo.tableName}\` (${cCols.join(', ')}) VALUES (${cPlaceholders.join(', ')})`,
      cVals
    );
    const newCompraId = result.insertId;

    // 2. Inserción dinámica de cada detalle en CompraDetalles
    const insertedDetalles = [];
    for (const item of rawDetalles) {
      const detUuid = uuidv4();
      const itemQty = parseFloat(item.cantidad) || 1;
      const itemPrice = parseFloat(item.precio ?? item.costo) || 0;
      const itemTotal = parseFloat(item.total) || (itemQty * itemPrice);
      const prodUuid = item.producto_uuid || item.uuid || null;
      const prodId = item.producto_id || item.id || null;
      const prodName = String(item.producto || item.nombre || 'Producto').trim() || 'Producto';

      const candidateDet = {
        cuenta_id: cuentaId,
        idcuenta: cuentaId,
        uuid: detUuid,
        compra_uuid: compraUuid,
        compra_id: newCompraId,
        idcompra: newCompraId,
        producto_uuid: prodUuid,
        producto_id: prodId,
        idproducto: prodId,
        producto: prodName,
        nombre: prodName,
        cantidad: itemQty,
        precio: itemPrice,
        costo: itemPrice,
        total: itemTotal,
        fecha,
        eliminado: 0
      };

      const dCols = [];
      const dVals = [];
      const dPlaceholders = [];

      if (detallesInfo.columns.length > 0) {
        for (const col of detallesInfo.columns) {
          const lowerCol = col.toLowerCase();
          if (lowerCol === 'id' || lowerCol === 'idcompradetalle' || lowerCol === 'iddetalle') continue;
          if (lowerCol in candidateDet && candidateDet[lowerCol] !== undefined) {
            dCols.push(`\`${col}\``);
            dVals.push(candidateDet[lowerCol]);
            dPlaceholders.push('?');
          }
        }
      }

      if (dCols.length === 0) {
        dCols.push('`cuenta_id`', '`uuid`', '`compra_uuid`', '`producto_uuid`', '`producto`', '`cantidad`', '`precio`', '`total`', '`fecha`', '`eliminado`');
        dVals.push(cuentaId, detUuid, compraUuid, prodUuid, prodName, itemQty, itemPrice, itemTotal, fecha, 0);
        dPlaceholders.push('?', '?', '?', '?', '?', '?', '?', '?', '?', '?');
      }

      try {
        await connection.query(
          `INSERT INTO \`${detallesInfo.tableName}\` (${dCols.join(', ')}) VALUES (${dPlaceholders.join(', ')})`,
          dVals
        );
        insertedDetalles.push({
          uuid: detUuid,
          producto_uuid: prodUuid,
          producto: prodName,
          cantidad: itemQty,
          precio: itemPrice,
          total: itemTotal
        });
      } catch (errDet) {
        console.warn('Advertencia insertando detalle de compra:', errDet.message);
      }
    }

    await connection.commit();

    const totalCantidad = insertedDetalles.reduce((acc, d) => acc + d.cantidad, 0);
    return res.status(201).json({
      success: true,
      message: 'Compra registrada exitosamente',
      id: newCompraId,
      uuid: compraUuid,
      proveedor,
      fecha,
      total,
      inicial,
      almacen_uuid: almacenUuid,
      almacen_nombre: almacenNombre,
      total_cantidad: totalCantidad,
      productos_resumen: productosTexto,
      detalles: insertedDetalles
    });
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
}

export async function deleteCompra(req, res, next) {
  try {
    const cuentaId = Number(req.user?.id);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
    const { uuid } = req.params;
    const cleanId = String(uuid).replace(/^COM-/i, '').trim();
    const numId = /^\d+$/.test(cleanId) ? parseInt(cleanId, 10) : -1;

    try {
      await pool.query(
        'UPDATE Compras SET eliminado = 1 WHERE (uuid = ? OR IDCompra = ?) AND cuenta_id = ?',
        [uuid, numId, cuentaId]
      );
    } catch (e) {
      await pool.query('DELETE FROM Compras WHERE (uuid = ? OR IDCompra = ?) AND cuenta_id = ?', [uuid, numId, cuentaId]);
    }

    res.json({
      success: true,
      message: 'Compra eliminada exitosamente'
    });
  } catch (error) {
    next(error);
  }
}
