import { v4 as uuidv4 } from 'uuid';
import { pool } from '../config/db.js';

// Cache de columnas de tablas de Ventas, VentaDetalles y Productos
let ventasTableCache = null;
let ventaDetallesTableCache = null;
let productosTableCache = null;

async function getVentasTableInfo() {
  if (ventasTableCache) return ventasTableCache;
  for (const table of ['Ventas', 'ventas', 'VENTAS']) {
    try {
      const [cols] = await pool.query(`SHOW COLUMNS FROM \`${table}\``);
      if (cols && cols.length > 0) {
        const colNames = cols.map(c => c.Field);
        const lowerSet = new Set(colNames.map(c => c.toLowerCase()));
        const taxCols = [
          ['subtotal', 'DECIMAL(12, 2) DEFAULT NULL'],
          ['iva_monto', 'DECIMAL(12, 2) DEFAULT NULL'],
          ['igtf_monto', 'DECIMAL(12, 2) DEFAULT NULL'],
          ['iva_pct', 'DECIMAL(6, 2) DEFAULT NULL'],
          ['igtf_pct', 'DECIMAL(6, 2) DEFAULT NULL'],
        ];
        for (const [colName, colDef] of taxCols) {
          if (!lowerSet.has(colName)) {
            try {
              await pool.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${colName}\` ${colDef}`);
              colNames.push(colName);
            } catch (eAlt) {}
          }
        }
        ventasTableCache = { tableName: table, columns: colNames };
        return ventasTableCache;
      }
    } catch (e) {}
  }
  return { tableName: 'Ventas', columns: [] };
}

async function getVentaDetallesTableInfo() {
  if (ventaDetallesTableCache) return ventaDetallesTableCache;
  for (const table of ['VentaDetalles', 'venta_detalles', 'ventadetalles', 'VENTADETALLES']) {
    try {
      const [cols] = await pool.query(`SHOW COLUMNS FROM \`${table}\``);
      if (cols && cols.length > 0) {
        ventaDetallesTableCache = { tableName: table, columns: cols.map(c => c.Field) };
        return ventaDetallesTableCache;
      }
    } catch (e) {}
  }
  return { tableName: 'VentaDetalles', columns: [] };
}

async function getProductosTableInfo() {
  if (productosTableCache) return productosTableCache;
  for (const table of ['Productos', 'productos', 'PRODUCTOS']) {
    try {
      const [cols] = await pool.query(`SHOW COLUMNS FROM \`${table}\``);
      if (cols && cols.length > 0) {
        productosTableCache = { tableName: table, columns: cols.map(c => c.Field) };
        return productosTableCache;
      }
    } catch (e) {}
  }
  return { tableName: 'Productos', columns: [] };
}

export async function getVentas(req, res, next) {
  try {
    const cuentaId = Number(req.user?.id);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
    const { page = 1, limit = 100 } = req.query;
    const offset = (Number(page) - 1) * Number(limit);

    const ventasInfo = await getVentasTableInfo();
    const detallesInfo = await getVentaDetallesTableInfo();

    let rows = [];
    try {
      const [res1] = await pool.query(
        `SELECT * FROM \`${ventasInfo.tableName}\` WHERE cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL) ORDER BY 1 DESC LIMIT ? OFFSET ?`,
        [cuentaId, Number(limit), offset]
      );
      rows = res1;
    } catch (e1) {
      console.error('Error SELECT Ventas:', e1.message);
      return res.json({ success: true, data: [], page: Number(page), limit: Number(limit) });
    }

    let filtered = rows.filter(r => (r.eliminado != 1 && r.Eliminado != 1));

    // Consultar detalles de venta SOLO del usuario autenticado (activos, sin recorte prematuro)
    let allDetalles = [];
    try {
      const [detRows] = await pool.query(
        `SELECT * FROM \`${detallesInfo.tableName}\` WHERE cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL) ORDER BY 1 DESC LIMIT 10000`,
        [cuentaId]
      );
      allDetalles = detRows;
    } catch (eDet) {}

    // Mapear cada venta con sus valores numéricos exactos y sus productos
    const mappedSales = filtered.map(v => {
      const saleId = v.id ?? v.IDVenta ?? v.ID ?? v.Id;
      const saleUuid = String(v.uuid ?? v.UUID ?? '').trim();
      const saleUuidNorm = saleUuid.toLowerCase();

      // Buscar detalles de esta venta: si el detalle tiene venta_uuid, exigir coincidencia exacta por UUID (nunca cruzar con otra venta por ID numérico)
      const vDetails = allDetalles.filter(d => {
        const dVentaUuid = String(d.venta_uuid ?? d.VentaUUID ?? '').trim().toLowerCase();
        if (dVentaUuid && saleUuidNorm) {
          return dVentaUuid === saleUuidNorm;
        }
        const dVentaId = d.venta_id ?? d.IDVenta ?? d.id_venta;
        return Boolean(saleId && dVentaId !== null && dVentaId !== undefined && String(dVentaId) === String(saleId));
      });

      const detalles = vDetails.map(d => ({
        id: d.id ?? d.IDVentaDetalle ?? d.ID,
        producto: d.producto ?? d.Producto ?? d.nombre ?? d.Nombre ?? 'Producto',
        cantidad: Number(d.cantidad ?? d.Cantidad ?? 1),
        precio: Number(d.precio ?? d.Precio ?? 0),
        total: Number(d.total ?? d.Total ?? 0)
      }));

      // Extraer totales en USD y Bolívares
      const totalUsd = Number(v.total ?? v.Total ?? v.monto ?? v.Monto ?? v.total_usd ?? v.TotalUSD ?? v.dolares ?? 0);
      const tasaBcvVal = Number(v.tasa ?? v.Tasa ?? v.tasa_bcv ?? 0);
      const rawTotalBs = Number(v.total_bs ?? v.TotalBs ?? v.bolivares ?? v.Bolivares ?? v.monto_bs ?? 0);
      const totalBs = rawTotalBs > 0 ? rawTotalBs : (tasaBcvVal > 0 ? Number((totalUsd * tasaBcvVal).toFixed(2)) : 0);

      const productosSummary = detalles.length > 0 
        ? detalles.map(d => `${d.cantidad}x ${d.producto}`).join(', ')
        : (v.concepto || v.Concepto || v.descripcion || v.Descripcion || v.productos || 'Venta Mostrador');

      const totalCantidad = detalles.length > 0
        ? detalles.reduce((sum, d) => sum + d.cantidad, 0)
        : 1;

      return {
        id: saleId,
        uuid: saleUuid || `VNT-${saleId}`,
        cliente: v.cliente ?? v.Cliente ?? 'Consumidor Final',
        cliente_uuid: v.cliente_uuid ?? v.ClienteUUID ?? null,
        fecha: v.fecha ?? v.Fecha ?? '',
        total: totalUsd,
        total_usd: totalUsd,
        total_bs: totalBs,
        tasa_bcv: Number(v.tasa ?? v.Tasa ?? v.tasa_bcv ?? 0),
        inicial: Number(v.inicial ?? v.Inicial ?? totalUsd),
        metodo_pago: v.metodo_pago ?? v.MetodoPago ?? v.metodo ?? null,
        almacen_uuid: v.almacen_uuid ?? null,
        almacen_nombre: v.almacen_nombre ?? '',
        vendedor_uuid: v.vendedor_uuid ?? null,
        vendedor_nombre: v.vendedor_nombre ?? '',
        productos_resumen: productosSummary,
        total_cantidad: totalCantidad,
        detalles: detalles,
        subtotal: v.subtotal !== undefined && v.subtotal !== null ? Number(v.subtotal) : null,
        iva_monto: v.iva_monto !== undefined && v.iva_monto !== null ? Number(v.iva_monto) : null,
        igtf_monto: v.igtf_monto !== undefined && v.igtf_monto !== null ? Number(v.igtf_monto) : null,
        iva_pct: v.iva_pct !== undefined && v.iva_pct !== null ? Number(v.iva_pct) : null,
        igtf_pct: v.igtf_pct !== undefined && v.igtf_pct !== null ? Number(v.igtf_pct) : null,
        updated_at: v.updated_at ?? v.created_at ?? ''
      };
    });

    res.json({
      success: true,
      data: mappedSales,
      page: Number(page),
      limit: Number(limit)
    });
  } catch (error) {
    next(error);
  }
}

export async function getVentaById(req, res, next) {
  try {
    const cuentaId = Number(req.user?.id);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
    const { uuid } = req.params;
    const cleanId = String(uuid).replace(/^VNT-/i, '').trim();
    const numId = /^\d+$/.test(cleanId) ? parseInt(cleanId, 10) : -1;
    const ventasInfo = await getVentasTableInfo();
    const detallesInfo = await getVentaDetallesTableInfo();

    const [ventas] = await pool.query(
      `SELECT * FROM \`${ventasInfo.tableName}\` WHERE (uuid = ? OR IDVenta = ?) AND cuenta_id = ? LIMIT 1`,
      [uuid, numId, cuentaId]
    );

    if (ventas.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Venta no encontrada'
      });
    }

    const v = ventas[0];
    const saleId = v.id ?? v.IDVenta ?? v.ID;
    const saleUuid = v.uuid ?? v.UUID;

    let detalles = [];
    try {
      const [det] = await pool.query(
        `SELECT * FROM \`${detallesInfo.tableName}\` WHERE (venta_uuid = ? OR venta_id = ? OR IDVenta = ?) AND cuenta_id = ?`,
        [saleUuid, saleId, saleId, cuentaId]
      );
      detalles = det.map(d => ({
        id: d.id ?? d.IDVentaDetalle ?? d.ID,
        producto: d.producto ?? d.Producto ?? d.nombre ?? d.Nombre ?? 'Producto',
        cantidad: Number(d.cantidad ?? d.Cantidad ?? 1),
        precio: Number(d.precio ?? d.Precio ?? 0),
        total: Number(d.total ?? d.Total ?? 0)
      }));
    } catch (e) {}

    const totalUsd = Number(v.total ?? v.Total ?? v.monto ?? v.Monto ?? 0);
    const totalBs = Number(v.total_bs ?? v.TotalBs ?? v.bolivares ?? v.Bolivares ?? 0);

    res.json({
      success: true,
      data: {
        id: saleId,
        uuid: saleUuid || `VNT-${saleId}`,
        cliente: v.cliente ?? v.Cliente ?? 'Consumidor Final',
        fecha: v.fecha ?? v.Fecha ?? '',
        total: totalUsd,
        total_usd: totalUsd,
        total_bs: totalBs,
        metodo_pago: v.metodo_pago ?? v.MetodoPago ?? v.metodo ?? null,
        subtotal: v.subtotal !== undefined && v.subtotal !== null ? Number(v.subtotal) : null,
        iva_monto: v.iva_monto !== undefined && v.iva_monto !== null ? Number(v.iva_monto) : null,
        igtf_monto: v.igtf_monto !== undefined && v.igtf_monto !== null ? Number(v.igtf_monto) : null,
        iva_pct: v.iva_pct !== undefined && v.iva_pct !== null ? Number(v.iva_pct) : null,
        igtf_pct: v.igtf_pct !== undefined && v.igtf_pct !== null ? Number(v.igtf_pct) : null,
        detalles
      }
    });
  } catch (error) {
    next(error);
  }
}

export async function createVenta(req, res, next) {
  const cuentaId = Number(req.user?.id);
  if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
  const connection = await pool.getConnection();
  const ventaUuid = uuidv4();

  try {
    await connection.beginTransaction();

    const ventasInfo = await getVentasTableInfo();
    const detallesInfo = await getVentaDetallesTableInfo();

    const { 
      cliente = '', 
      cliente_uuid = null, 
      fecha, 
      total, 
      total_usd,
      total_bs,
      tasa_bcv,
      inicial = 0,
      metodo_pago = null,
      subtotal = null,
      iva_monto = null,
      igtf_monto = null,
      iva_pct = null,
      igtf_pct = null,
      detalles = [] 
    } = req.body;

    const ventaFecha = fecha || new Date().toISOString().replace('T', ' ').substring(0, 19);
    const totalAmount = parseFloat(total || total_usd) || 0;
    const totalBsAmount = parseFloat(total_bs) || 0;
    const initialAmount = parseFloat(inicial) || totalAmount;
    const bcvRateVal = parseFloat(tasa_bcv) || 0;
    const metodoPagoVal = metodo_pago ? String(metodo_pago).trim().slice(0, 80) : null;

    // Resumen en texto de los productos para guardar directamente en cabecera si existe columna
    const productosTexto = detalles.map(d => `${d.cantidad || 1}x ${d.producto || 'Producto'}`).join(', ');

    // 1. Inserción dinámica en Ventas
    const candidateVenta = {
      cuenta_id: cuentaId,
      idcuenta: cuentaId,
      uuid: ventaUuid,
      cliente: cliente.trim() || 'Consumidor Final',
      cliente_uuid: cliente_uuid,
      fecha: ventaFecha,
      total: totalAmount,
      monto: totalAmount,
      total_usd: totalAmount,
      totalusd: totalAmount,
      total_dolares: totalAmount,
      total_bs: totalBsAmount,
      totalbs: totalBsAmount,
      bolivares: totalBsAmount,
      monto_bs: totalBsAmount,
      tasa: bcvRateVal,
      tasa_bcv: bcvRateVal,
      inicial: initialAmount,
      metodo_pago: metodoPagoVal,
      metodopago: metodoPagoVal,
      almacen_uuid: (req.user?.es_subusuario && req.user?.almacen_uuid) ? req.user.almacen_uuid : (req.body.almacen_uuid || null),
      almacen_nombre: (req.user?.es_subusuario && req.user?.almacen_nombre) ? req.user.almacen_nombre : (req.body.almacen_nombre || ''),
      vendedor_uuid: req.user?.es_subusuario ? (req.user.uuid || null) : (req.body.vendedor_uuid || null),
      vendedor_nombre: req.user?.nombre || 'Administrador',
      concepto: productosTexto,
      descripcion: productosTexto,
      productos: productosTexto,
      subtotal: subtotal !== null && subtotal !== undefined ? (parseFloat(subtotal) || 0) : null,
      iva_monto: iva_monto !== null && iva_monto !== undefined ? (parseFloat(iva_monto) || 0) : null,
      igtf_monto: igtf_monto !== null && igtf_monto !== undefined ? (parseFloat(igtf_monto) || 0) : null,
      iva_pct: iva_pct !== null && iva_pct !== undefined ? (parseFloat(iva_pct) || 0) : null,
      igtf_pct: igtf_pct !== null && igtf_pct !== undefined ? (parseFloat(igtf_pct) || 0) : null,
      eliminado: 0
    };

    const vCols = [];
    const vVals = [];
    const vPlaceholders = [];

    if (ventasInfo.columns.length > 0) {
      for (const col of ventasInfo.columns) {
        const lowerCol = col.toLowerCase();
        if (lowerCol === 'id' || lowerCol === 'idventa') continue;
        if (lowerCol in candidateVenta) {
          vCols.push(`\`${col}\``);
          vVals.push(candidateVenta[lowerCol]);
          vPlaceholders.push('?');
        }
      }
    }

    if (vCols.length === 0) {
      vCols.push('`cuenta_id`', '`uuid`', '`cliente`', '`fecha`', '`total`', '`inicial`', '`eliminado`');
      vVals.push(cuentaId, ventaUuid, cliente || 'Consumidor Final', ventaFecha, totalAmount, initialAmount, 0);
      vPlaceholders.push('?', '?', '?', '?', '?', '?', '?');
    }

    const sqlVenta = `INSERT INTO \`${ventasInfo.tableName}\` (${vCols.join(', ')}) VALUES (${vPlaceholders.join(', ')})`;
    const [result] = await connection.query(sqlVenta, vVals);
    const newVentaId = result.insertId;

    // 2. Inserción dinámica de cada detalle en VentaDetalles y descuento de stock
    for (const item of detalles) {
      const detalleUuid = uuidv4();
      const itemQty = parseFloat(item.cantidad) || 1;
      const itemPrice = parseFloat(item.precio) || 0;
      const itemTotal = parseFloat(item.total) || (itemQty * itemPrice);
      const prodUuid = item.producto_uuid || item.uuid || null;
      const prodId = item.producto_id || item.id || null;
      const prodName = item.producto || item.nombre || 'Producto';

      const candidateDetalle = {
        cuenta_id: cuentaId,
        idcuenta: cuentaId,
        uuid: detalleUuid,
        venta_uuid: ventaUuid,
        venta_id: newVentaId,
        idventa: newVentaId,
        producto_uuid: prodUuid,
        producto_id: prodId,
        idproducto: prodId,
        producto: prodName,
        nombre: prodName,
        cantidad: itemQty,
        precio: itemPrice,
        total: itemTotal,
        fecha: ventaFecha,
        eliminado: 0
      };

      const dCols = [];
      const dVals = [];
      const dPlaceholders = [];

      if (detallesInfo.columns.length > 0) {
        for (const col of detallesInfo.columns) {
          const lowerCol = col.toLowerCase();
          if (lowerCol === 'id' || lowerCol === 'idventadetalle' || lowerCol === 'iddetalle') continue;
          if (lowerCol in candidateDetalle) {
            dCols.push(`\`${col}\``);
            dVals.push(candidateDetalle[lowerCol]);
            dPlaceholders.push('?');
          }
        }
      }

      if (dCols.length === 0) {
        dCols.push('`cuenta_id`', '`uuid`', '`venta_uuid`', '`producto_uuid`', '`producto`', '`cantidad`', '`precio`', '`total`', '`fecha`', '`eliminado`');
        dVals.push(cuentaId, detalleUuid, ventaUuid, prodUuid, prodName, itemQty, itemPrice, itemTotal, ventaFecha, 0);
        dPlaceholders.push('?', '?', '?', '?', '?', '?', '?', '?', '?', '?');
      }

      try {
        const sqlDetalle = `INSERT INTO \`${detallesInfo.tableName}\` (${dCols.join(', ')}) VALUES (${dPlaceholders.join(', ')})`;
        await connection.query(sqlDetalle, dVals);
      } catch (errDet) {
        console.warn('Advertencia insertando detalle de venta:', errDet.message);
      }

      // 3. Descontar stock del producto en la tabla de Productos de forma robusta y dinámica
      if (itemQty > 0 && (prodUuid || prodId || prodName)) {
        try {
          const prodInfo = await getProductosTableInfo();
          const pCols = prodInfo.columns || [];
          const pTable = prodInfo.tableName || 'Productos';

          // Detectar columnas de stock (cantidad, Cantidad, existencia, stock, etc.)
          const stockCols = pCols.filter(c => 
            ['cantidad', 'existencia', 'stock', 'stock_actual'].includes(c.toLowerCase())
          );
          const activeStockCols = stockCols.length > 0 ? stockCols : ['cantidad'];

          const idCol = pCols.find(c => c.toLowerCase() === 'id') || 
                        pCols.find(c => c.toLowerCase() === 'idproducto') || 'id';
          const uuidCol = pCols.find(c => c.toLowerCase() === 'uuid');
          const nameCol = pCols.find(c => c.toLowerCase() === 'nombre' || c.toLowerCase() === 'name');

          // Extraer posible ID numérico limpio
          let numericId = null;
          if (prodId && /^\d+$/.test(String(prodId))) {
            numericId = parseInt(prodId, 10);
          } else if (prodUuid && /^PROD-(\d+)$/i.test(String(prodUuid))) {
            numericId = parseInt(String(prodUuid).replace(/^PROD-/i, ''), 10);
          } else if (prodUuid && /^\d+$/.test(String(prodUuid))) {
            numericId = parseInt(prodUuid, 10);
          }

          // 3.1 Buscar primero la fila exacta del producto en MySQL (estrictamente del usuario autenticado)
          let foundRow = null;

          if (uuidCol && prodUuid && !String(prodUuid).startsWith('PROD-')) {
            try {
              const [rows] = await connection.query(
                `SELECT * FROM \`${pTable}\` WHERE \`${uuidCol}\` = ? AND \`cuenta_id\` = ? LIMIT 1`,
                [prodUuid, cuentaId]
              );
              if (rows.length > 0) foundRow = rows[0];
            } catch (eFind1) {}
          }

          if (!foundRow && numericId && idCol) {
            try {
              const [rows] = await connection.query(
                `SELECT * FROM \`${pTable}\` WHERE \`${idCol}\` = ? AND \`cuenta_id\` = ? LIMIT 1`,
                [numericId, cuentaId]
              );
              if (rows.length > 0) foundRow = rows[0];
            } catch (eFind2) {}
          }

          if (!foundRow && nameCol && prodName) {
            try {
              const [rows] = await connection.query(
                `SELECT * FROM \`${pTable}\` WHERE LOWER(\`${nameCol}\`) = LOWER(?) AND \`cuenta_id\` = ? LIMIT 1`,
                [prodName.trim(), cuentaId]
              );
              if (rows.length > 0) foundRow = rows[0];
            } catch (eFind3) {}
          }

          // 3.2 Si encontramos la fila exacta por clave primaria, descontar directamente (con guarda cuenta_id)
          if (foundRow) {
            const rowPkVal = foundRow[idCol];
            const setStatements = activeStockCols.map(c => `\`${c}\` = GREATEST(0, COALESCE(\`${c}\`, 0) - ?)`).join(', ');
            const setParams = activeStockCols.map(() => itemQty);
            await connection.query(
              `UPDATE \`${pTable}\` SET ${setStatements} WHERE \`${idCol}\` = ? AND \`cuenta_id\` = ?`,
              [...setParams, rowPkVal, cuentaId]
            );
            console.log(`[Ventas] Stock descontado (-${itemQty}) para producto ID ${rowPkVal} (${prodName})`);
          } else {
            // 3.3 Fallback con UPDATE condicional seguro (siempre aislado por cuenta_id)
            const setStatements = activeStockCols.map(c => `\`${c}\` = GREATEST(0, COALESCE(\`${c}\`, 0) - ?)`).join(', ');
            const setParams = activeStockCols.map(() => itemQty);
            const whereOr = [];
            const whereParams = [];

            if (numericId && idCol) {
              whereOr.push(`\`${idCol}\` = ?`);
              whereParams.push(numericId);
            }
            if (nameCol && prodName) {
              whereOr.push(`LOWER(\`${nameCol}\`) = LOWER(?)`);
              whereParams.push(prodName.trim());
            }
            if (uuidCol && prodUuid) {
              whereOr.push(`\`${uuidCol}\` = ?`);
              whereParams.push(prodUuid);
            }

            if (whereOr.length > 0) {
              await connection.query(
                `UPDATE \`${pTable}\` SET ${setStatements} WHERE (${whereOr.join(' OR ')}) AND \`cuenta_id\` = ?`,
                [...setParams, ...whereParams, cuentaId]
              );
              console.log(`[Ventas] Stock descontado por fallback para producto: ${prodName}`);
            }
          }
        } catch (stockErr) {
          console.error('[Ventas] Error descontando stock:', stockErr.message);
        }

        // 3.4 Descontar también del stock específico del almacén / sucursal si aplica
        if (candidateVenta.almacen_uuid && prodUuid) {
          try {
            await connection.query(
              `UPDATE InventarioAlmacen
               SET cantidad = GREATEST(0, COALESCE(cantidad, 0) - ?)
               WHERE cuenta_id = ? AND almacen_uuid = ? AND producto_uuid = ?`,
              [itemQty, cuentaId, candidateVenta.almacen_uuid, prodUuid]
            );
          } catch (eInvWh) {}
        }
      }
    }

    await connection.commit();

    res.status(201).json({
      success: true,
      message: 'Venta registrada exitosamente con productos y stock descontado',
      id: newVentaId,
      uuid: ventaUuid,
      total_usd: totalAmount,
      total_bs: totalBsAmount,
      metodo_pago: metodoPagoVal,
      productos_resumen: productosTexto
    });
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
}
