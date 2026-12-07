import { v4 as uuidv4 } from 'uuid';
import { pool } from '../config/db.js';
import { reconcileInventoryForCuenta, upsertWarehouseStock } from './almacenes.controller.js';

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

function serializeTransfer(row, items = []) {
  return {
    id: row.id,
    uuid: row.uuid,
    cuenta_id: row.cuenta_id,
    codigo: row.codigo || '',
    fecha: row.fecha || '',
    almacen_origen_uuid: row.almacen_origen_uuid,
    almacen_origen_nombre: row.almacen_origen_nombre || '',
    almacen_destino_uuid: row.almacen_destino_uuid,
    almacen_destino_nombre: row.almacen_destino_nombre || '',
    estado: row.estado || 'completado',
    responsable: row.responsable || '',
    observacion: row.observacion || '',
    total_unidades: Number(row.total_unidades) || 0,
    valor_costo_usd: Number(row.valor_costo_usd) || 0,
    valor_venta_usd: Number(row.valor_venta_usd) || 0,
    fecha_recepcion: row.fecha_recepcion || null,
    fecha_anulacion: row.fecha_anulacion || null,
    updated_at: row.updated_at || '',
    items: items.map((it) => ({
      id: it.id,
      uuid: it.uuid,
      traslado_uuid: it.traslado_uuid,
      producto_key: it.producto_uuid || '',
      producto_uuid: it.producto_uuid || null,
      producto_nombre: it.producto_nombre || 'Producto',
      categoria: it.categoria || 'General',
      cantidad: Number(it.cantidad) || 0,
      costo_unitario: Number(it.costo_unitario) || 0,
      precio_unitario: Number(it.precio_unitario) || 0
    }))
  };
}

export async function getTraslados(req, res, next) {
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });

    const [rows] = await pool.query(
      `SELECT * FROM Traslados
       WHERE cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL)
       ORDER BY id DESC
       LIMIT 300`,
      [cuentaId]
    );

    if (rows.length === 0) {
      return res.json({ success: true, data: [] });
    }

    const uuids = rows.map((r) => r.uuid);
    const [detailRows] = await pool.query(
      `SELECT * FROM TrasladoDetalles
       WHERE cuenta_id = ? AND traslado_uuid IN (?) AND (eliminado = 0 OR eliminado IS NULL)
       ORDER BY id ASC`,
      [cuentaId, uuids]
    );

    const detailsByTransfer = new Map();
    for (const d of detailRows) {
      if (!detailsByTransfer.has(d.traslado_uuid)) detailsByTransfer.set(d.traslado_uuid, []);
      detailsByTransfer.get(d.traslado_uuid).push(d);
    }

    const data = rows.map((r) => serializeTransfer(r, detailsByTransfer.get(r.uuid) || []));
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function getTrasladoByUuid(req, res, next) {
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });

    const { uuid } = req.params;
    const [rows] = await pool.query(
      `SELECT * FROM Traslados
       WHERE uuid = ? AND cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL)
       LIMIT 1`,
      [uuid, cuentaId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Traslado no encontrado.' });
    }

    const [details] = await pool.query(
      `SELECT * FROM TrasladoDetalles
       WHERE traslado_uuid = ? AND cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL)
       ORDER BY id ASC`,
      [uuid, cuentaId]
    );

    res.json({ success: true, data: serializeTransfer(rows[0], details) });
  } catch (error) {
    next(error);
  }
}

export async function createTraslado(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });

    const {
      uuid,
      almacen_origen_uuid,
      almacen_destino_uuid,
      estado = 'completado',
      responsable = '',
      observacion = '',
      items = []
    } = req.body;

    if (!almacen_origen_uuid || !almacen_destino_uuid) {
      return res.status(400).json({ success: false, message: 'Almacén origen y destino son obligatorios.' });
    }
    if (almacen_origen_uuid === almacen_destino_uuid) {
      return res.status(400).json({ success: false, message: 'El almacén origen y destino deben ser distintos.' });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Debes incluir al menos un producto en el traslado.' });
    }

    const safeEstado = estado === 'en_transito' ? 'en_transito' : 'completado';

    await connection.beginTransaction();

    // Verificar ambos almacenes pertenecen a cuentaId
    const [whRows] = await connection.query(
      `SELECT uuid, nombre FROM Almacenes
       WHERE cuenta_id = ? AND uuid IN (?, ?) AND (eliminado = 0 OR eliminado IS NULL)`,
      [cuentaId, almacen_origen_uuid, almacen_destino_uuid]
    );

    const originWh = whRows.find((w) => w.uuid === almacen_origen_uuid);
    const destWh = whRows.find((w) => w.uuid === almacen_destino_uuid);

    if (!originWh || !destWh) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Almacén origen o destino no encontrado.' });
    }

    // Asegurar reconciliación previa para que InventarioAlmacen tenga el stock real
    await reconcileInventoryForCuenta(connection, cuentaId);

    let totalUnidades = 0;
    let valorCostoUsd = 0;
    let valorVentaUsd = 0;
    const normalizedItems = [];

    for (const rawItem of items) {
      const prodUuid = rawItem.producto_uuid || rawItem.producto_key;
      const qty = Number(rawItem.cantidad) || 0;
      if (!prodUuid || qty <= 0) {
        await connection.rollback();
        return res.status(400).json({ success: false, message: 'Cada producto debe tener UUID y cantidad mayor a cero.' });
      }

      const [stockOriginRows] = await connection.query(
        `SELECT id, cantidad FROM InventarioAlmacen
         WHERE cuenta_id = ? AND almacen_uuid = ? AND producto_uuid = ? AND (eliminado = 0 OR eliminado IS NULL)
         LIMIT 1 FOR UPDATE`,
        [cuentaId, almacen_origen_uuid, prodUuid]
      );

      const availOrigin = Number(stockOriginRows[0]?.cantidad || 0);
      if (availOrigin + 0.0001 < qty) {
        await connection.rollback();
        return res.status(400).json({
          success: false,
          message: `Stock insuficiente para "${rawItem.producto_nombre || prodUuid}" en "${originWh.nombre}" (disponible: ${availOrigin}, solicitado: ${qty}).`
        });
      }

      // Descontar del origen
      const nextOriginQty = Number(Math.max(0, availOrigin - qty).toFixed(2));
      await upsertWarehouseStock(connection, cuentaId, almacen_origen_uuid, prodUuid, nextOriginQty);

      // Si es inmediato ('completado'), acreditar al destino
      if (safeEstado === 'completado') {
        const [stockDestRows] = await connection.query(
          `SELECT id, cantidad FROM InventarioAlmacen
           WHERE cuenta_id = ? AND almacen_uuid = ? AND producto_uuid = ? AND (eliminado = 0 OR eliminado IS NULL)
           LIMIT 1 FOR UPDATE`,
          [cuentaId, almacen_destino_uuid, prodUuid]
        );
        const currentDest = Number(stockDestRows[0]?.cantidad || 0);
        const nextDestQty = Number((currentDest + qty).toFixed(2));
        await upsertWarehouseStock(connection, cuentaId, almacen_destino_uuid, prodUuid, nextDestQty);
      }

      const costoUnit = Number(rawItem.costo_unitario) || 0;
      const precioUnit = Number(rawItem.precio_unitario) || 0;
      totalUnidades += qty;
      valorCostoUsd += qty * costoUnit;
      valorVentaUsd += qty * precioUnit;

      normalizedItems.push({
        uuid: uuidv4(),
        producto_uuid: prodUuid,
        producto_nombre: String(rawItem.producto_nombre || 'Producto').trim(),
        categoria: String(rawItem.categoria || 'General').trim(),
        cantidad: qty,
        costo_unitario: costoUnit,
        precio_unitario: precioUnit
      });
    }

    // Generar código correlativo por cuenta
    const [[countRow]] = await connection.query(
      'SELECT COUNT(*) AS total FROM Traslados WHERE cuenta_id = ?',
      [cuentaId]
    );
    const nextNum = Number(countRow?.total || 0) + 1;
    const codigo = `TR-${String(nextNum).padStart(4, '0')}`;
    const trUuid = (uuid && String(uuid).trim()) || uuidv4();
    const now = formatNowMySQL();
    const fechaRecepcion = safeEstado === 'completado' ? now : null;

    await connection.query(
      `INSERT INTO Traslados
        (cuenta_id, uuid, codigo, fecha, almacen_origen_uuid, almacen_origen_nombre, almacen_destino_uuid, almacen_destino_nombre, estado, responsable, observacion, total_unidades, valor_costo_usd, valor_venta_usd, fecha_recepcion, eliminado)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        cuentaId,
        trUuid,
        codigo,
        now,
        originWh.uuid,
        originWh.nombre,
        destWh.uuid,
        destWh.nombre,
        safeEstado,
        String(responsable || req.user?.nombre || 'Administrador').trim(),
        String(observacion || '').trim(),
        Number(totalUnidades.toFixed(2)),
        Number(valorCostoUsd.toFixed(2)),
        Number(valorVentaUsd.toFixed(2)),
        fechaRecepcion
      ]
    );

    for (const it of normalizedItems) {
      await connection.query(
        `INSERT INTO TrasladoDetalles
          (cuenta_id, uuid, traslado_uuid, producto_uuid, producto_nombre, categoria, cantidad, costo_unitario, precio_unitario, eliminado)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [
          cuentaId,
          it.uuid,
          trUuid,
          it.producto_uuid,
          it.producto_nombre,
          it.categoria,
          it.cantidad,
          it.costo_unitario,
          it.precio_unitario
        ]
      );
    }

    await connection.commit();

    const [createdHeader] = await pool.query(
      'SELECT * FROM Traslados WHERE uuid = ? AND cuenta_id = ? LIMIT 1',
      [trUuid, cuentaId]
    );
    const [createdItems] = await pool.query(
      'SELECT * FROM TrasladoDetalles WHERE traslado_uuid = ? AND cuenta_id = ? ORDER BY id ASC',
      [trUuid, cuentaId]
    );

    res.status(201).json({
      success: true,
      message: safeEstado === 'en_transito' ? 'Traslado despachado en tránsito' : 'Traslado ejecutado exitosamente',
      data: serializeTransfer(createdHeader[0], createdItems)
    });
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
}

export async function updateTrasladoEstado(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });

    const { uuid } = req.params;
    const { estado } = req.body;

    if (!['completado', 'anulado'].includes(estado)) {
      return res.status(400).json({ success: false, message: 'Estado inválido. Usa "completado" o "anulado".' });
    }

    await connection.beginTransaction();

    const [rows] = await connection.query(
      `SELECT * FROM Traslados
       WHERE uuid = ? AND cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL)
       LIMIT 1 FOR UPDATE`,
      [uuid, cuentaId]
    );

    if (rows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Traslado no encontrado.' });
    }

    const transfer = rows[0];
    if (transfer.estado === 'anulado') {
      await connection.rollback();
      return res.status(400).json({ success: false, message: 'Este traslado ya está anulado.' });
    }
    if (transfer.estado === estado) {
      await connection.rollback();
      return res.status(400).json({ success: false, message: `El traslado ya se encuentra en estado "${estado}".` });
    }

    const [items] = await connection.query(
      `SELECT * FROM TrasladoDetalles
       WHERE traslado_uuid = ? AND cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL)`,
      [uuid, cuentaId]
    );

    const now = formatNowMySQL();

    if (transfer.estado === 'en_transito' && estado === 'completado') {
      // Acreditar mercancía en destino
      for (const it of items) {
        if (!it.producto_uuid) continue;
        const qty = Number(it.cantidad) || 0;
        const [destRows] = await connection.query(
          `SELECT cantidad FROM InventarioAlmacen
           WHERE cuenta_id = ? AND almacen_uuid = ? AND producto_uuid = ? AND (eliminado = 0 OR eliminado IS NULL)
           LIMIT 1 FOR UPDATE`,
          [cuentaId, transfer.almacen_destino_uuid, it.producto_uuid]
        );
        const nextDest = Number(((Number(destRows[0]?.cantidad || 0)) + qty).toFixed(2));
        await upsertWarehouseStock(connection, cuentaId, transfer.almacen_destino_uuid, it.producto_uuid, nextDest);
      }

      await connection.query(
        'UPDATE Traslados SET estado = ?, fecha_recepcion = ? WHERE uuid = ? AND cuenta_id = ?',
        ['completado', now, uuid, cuentaId]
      );
    } else if (estado === 'anulado') {
      // Si ya estaba completado, validar que el destino aún tenga el stock para revertir
      if (transfer.estado === 'completado') {
        for (const it of items) {
          if (!it.producto_uuid) continue;
          const qty = Number(it.cantidad) || 0;
          const [destRows] = await connection.query(
            `SELECT cantidad FROM InventarioAlmacen
             WHERE cuenta_id = ? AND almacen_uuid = ? AND producto_uuid = ? AND (eliminado = 0 OR eliminado IS NULL)
             LIMIT 1 FOR UPDATE`,
            [cuentaId, transfer.almacen_destino_uuid, it.producto_uuid]
          );
          const availDest = Number(destRows[0]?.cantidad || 0);
          if (availDest + 0.0001 < qty) {
            await connection.rollback();
            return res.status(400).json({
              success: false,
              message: `No se puede anular: "${it.producto_nombre}" solo tiene ${availDest} uds en destino (se requieren ${qty} uds).`
            });
          }
        }
      }

      // Revertir stock al origen (y descontar de destino si estaba completado)
      for (const it of items) {
        if (!it.producto_uuid) continue;
        const qty = Number(it.cantidad) || 0;

        if (transfer.estado === 'completado') {
          const [destRows] = await connection.query(
            `SELECT cantidad FROM InventarioAlmacen
             WHERE cuenta_id = ? AND almacen_uuid = ? AND producto_uuid = ? AND (eliminado = 0 OR eliminado IS NULL)
             LIMIT 1 FOR UPDATE`,
            [cuentaId, transfer.almacen_destino_uuid, it.producto_uuid]
          );
          const nextDest = Number(Math.max(0, (Number(destRows[0]?.cantidad || 0)) - qty).toFixed(2));
          await upsertWarehouseStock(connection, cuentaId, transfer.almacen_destino_uuid, it.producto_uuid, nextDest);
        }

        const [origRows] = await connection.query(
          `SELECT cantidad FROM InventarioAlmacen
           WHERE cuenta_id = ? AND almacen_uuid = ? AND producto_uuid = ? AND (eliminado = 0 OR eliminado IS NULL)
           LIMIT 1 FOR UPDATE`,
          [cuentaId, transfer.almacen_origen_uuid, it.producto_uuid]
        );
        const nextOrig = Number(((Number(origRows[0]?.cantidad || 0)) + qty).toFixed(2));
        await upsertWarehouseStock(connection, cuentaId, transfer.almacen_origen_uuid, it.producto_uuid, nextOrig);
      }

      await connection.query(
        'UPDATE Traslados SET estado = ?, fecha_anulacion = ? WHERE uuid = ? AND cuenta_id = ?',
        ['anulado', now, uuid, cuentaId]
      );
    }

    await connection.commit();

    const [updatedRows] = await pool.query(
      'SELECT * FROM Traslados WHERE uuid = ? AND cuenta_id = ? LIMIT 1',
      [uuid, cuentaId]
    );
    res.json({
      success: true,
      message: estado === 'completado' ? 'Recepción confirmada correctamente' : 'Traslado anulado y stock revertido',
      data: serializeTransfer(updatedRows[0], items)
    });
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
}
