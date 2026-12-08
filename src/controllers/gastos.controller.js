import { v4 as uuidv4 } from 'uuid';
import { pool } from '../config/db.js';

function getAuthCuentaId(req) {
  const id = Number(req.user?.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  return id;
}

function requireAdminOnly(req, res) {
  if (req.user?.es_subusuario) {
    res.status(403).json({
      success: false,
      message: 'Acceso restringido: solo el Administrador puede gestionar gastos operativos.'
    });
    return false;
  }
  return true;
}

function formatTodayDate() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function computeNextDueDate(baseDateStr, frecuencia) {
  const base = baseDateStr && /^\d{4}-\d{2}-\d{2}/.test(baseDateStr)
    ? new Date(`${baseDateStr.slice(0, 10)}T12:00:00`)
    : new Date();
  if (Number.isNaN(base.getTime())) return formatTodayDate();

  switch (String(frecuencia || 'mensual').toLowerCase()) {
    case 'semanal':
      base.setDate(base.getDate() + 7);
      break;
    case 'quincenal':
      base.setDate(base.getDate() + 15);
      break;
    case 'trimestral':
      base.setMonth(base.getMonth() + 3);
      break;
    case 'anual':
      base.setFullYear(base.getFullYear() + 1);
      break;
    case 'mensual':
    default:
      base.setMonth(base.getMonth() + 1);
      break;
  }
  const pad = (n) => String(n).padStart(2, '0');
  return `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}`;
}

function serializeGasto(row, includeReceiptData = false) {
  return {
    id: row.id,
    uuid: row.uuid,
    codigo: row.codigo || `G-${String(row.id || 0).padStart(4, '0')}`,
    concepto: row.concepto || '',
    categoria: row.categoria || 'Otros',
    monto_usd: Number(row.monto_usd) || 0,
    metodo_pago: row.metodo_pago || 'Efectivo Divisas',
    almacen_uuid: row.almacen_uuid || null,
    almacen_nombre: row.almacen_nombre || '',
    fecha: row.fecha || '',
    estado: row.estado || 'pagado',
    es_recurrente: Number(row.es_recurrente) === 1,
    frecuencia: row.frecuencia || null,
    fecha_vencimiento: row.fecha_vencimiento || null,
    comprobante_nombre: row.comprobante_nombre || null,
    comprobante_tipo: row.comprobante_tipo || null,
    tiene_comprobante: Boolean(row.tiene_comprobante ?? row.comprobante_data ?? row.comprobante_nombre),
    ...(includeReceiptData ? { comprobante_data: row.comprobante_data || null } : {}),
    notas: row.notas || '',
    updated_at: row.updated_at || ''
  };
}

export async function getGastos(req, res, next) {
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
    if (!requireAdminOnly(req, res)) return;

    const [rows] = await pool.query(
      `SELECT id, uuid, codigo, concepto, categoria, monto_usd, metodo_pago,
              almacen_uuid, almacen_nombre, fecha, estado, es_recurrente,
              frecuencia, fecha_vencimiento, comprobante_nombre, comprobante_tipo,
              (comprobante_data IS NOT NULL AND comprobante_data <> '') AS tiene_comprobante,
              notas, updated_at
       FROM GastosOperativos
       WHERE cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL)
       ORDER BY id DESC
       LIMIT 500`,
      [cuentaId]
    );

    res.json({
      success: true,
      data: (rows || []).map((r) => serializeGasto(r, false))
    });
  } catch (error) {
    next(error);
  }
}

export async function getGastoComprobante(req, res, next) {
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
    if (!requireAdminOnly(req, res)) return;

    const { uuid } = req.params;
    const [rows] = await pool.query(
      `SELECT uuid, comprobante_nombre, comprobante_tipo, comprobante_data
       FROM GastosOperativos
       WHERE uuid = ? AND cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL)
       LIMIT 1`,
      [uuid, cuentaId]
    );

    if (rows.length === 0 || !rows[0].comprobante_data) {
      return res.status(404).json({ success: false, message: 'Comprobante no encontrado.' });
    }

    res.json({
      success: true,
      data: {
        uuid: rows[0].uuid,
        comprobante_nombre: rows[0].comprobante_nombre || 'comprobante',
        comprobante_tipo: rows[0].comprobante_tipo || 'application/octet-stream',
        comprobante_data: rows[0].comprobante_data
      }
    });
  } catch (error) {
    next(error);
  }
}

export async function createGasto(req, res, next) {
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
    if (!requireAdminOnly(req, res)) return;

    const {
      concepto,
      categoria = 'Otros',
      monto_usd,
      metodo_pago = 'Efectivo Divisas',
      almacen_uuid = null,
      almacen_nombre = '',
      fecha,
      estado = 'pagado',
      es_recurrente = false,
      frecuencia = null,
      fecha_vencimiento = null,
      comprobante_nombre = null,
      comprobante_tipo = null,
      comprobante_data = null,
      notas = ''
    } = req.body;

    if (!concepto || !String(concepto).trim()) {
      return res.status(400).json({ success: false, message: 'El concepto del gasto es obligatorio.' });
    }
    const montoNum = Number(monto_usd);
    if (Number.isNaN(montoNum) || montoNum <= 0) {
      return res.status(400).json({ success: false, message: 'Ingresa un monto válido mayor a cero.' });
    }

    // Límite razonable para adjunto base64 (~6MB en string)
    if (comprobante_data && String(comprobante_data).length > 8_000_000) {
      return res.status(400).json({ success: false, message: 'El comprobante adjunto es demasiado pesado (máximo 5 MB).' });
    }

    const [[countRow]] = await pool.query(
      'SELECT COUNT(*) AS total FROM GastosOperativos WHERE cuenta_id = ?',
      [cuentaId]
    );
    const codigo = `G-${String(Number(countRow?.total || 0) + 1).padStart(4, '0')}`;
    const newUuid = uuidv4();
    const safeEstado = estado === 'pendiente' ? 'pendiente' : 'pagado';
    const isRecurrent = Boolean(es_recurrente) ? 1 : 0;
    const safeFecha = fecha || formatTodayDate();
    const safeVencimiento = fecha_vencimiento || (safeEstado === 'pendiente' ? safeFecha : null);

    const [result] = await pool.query(
      `INSERT INTO GastosOperativos
        (cuenta_id, uuid, codigo, concepto, categoria, monto_usd, metodo_pago, almacen_uuid, almacen_nombre, fecha, estado, es_recurrente, frecuencia, fecha_vencimiento, comprobante_nombre, comprobante_tipo, comprobante_data, notas, eliminado)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        cuentaId,
        newUuid,
        codigo,
        String(concepto).trim(),
        String(categoria || 'Otros').trim(),
        Number(montoNum.toFixed(2)),
        String(metodo_pago || 'Efectivo Divisas').trim(),
        almacen_uuid || null,
        String(almacen_nombre || '').trim(),
        safeFecha,
        safeEstado,
        isRecurrent,
        isRecurrent ? (frecuencia || 'mensual') : null,
        safeVencimiento,
        comprobante_nombre || null,
        comprobante_tipo || null,
        comprobante_data || null,
        String(notas || '').trim()
      ]
    );

    const [created] = await pool.query(
      `SELECT id, uuid, codigo, concepto, categoria, monto_usd, metodo_pago,
              almacen_uuid, almacen_nombre, fecha, estado, es_recurrente,
              frecuencia, fecha_vencimiento, comprobante_nombre, comprobante_tipo,
              (comprobante_data IS NOT NULL AND comprobante_data <> '') AS tiene_comprobante,
              notas, updated_at
       FROM GastosOperativos WHERE id = ? AND cuenta_id = ? LIMIT 1`,
      [result.insertId, cuentaId]
    );

    res.status(201).json({
      success: true,
      message: `Gasto operativo ${codigo} registrado correctamente.`,
      data: serializeGasto(created[0], false)
    });
  } catch (error) {
    next(error);
  }
}

export async function updateGasto(req, res, next) {
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
    if (!requireAdminOnly(req, res)) return;

    const { uuid } = req.params;
    const [existing] = await pool.query(
      'SELECT * FROM GastosOperativos WHERE uuid = ? AND cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL) LIMIT 1',
      [uuid, cuentaId]
    );
    if (existing.length === 0) {
      return res.status(404).json({ success: false, message: 'Gasto no encontrado.' });
    }

    const cur = existing[0];
    const nextConcepto = req.body.concepto !== undefined ? String(req.body.concepto).trim() : cur.concepto;
    const nextCategoria = req.body.categoria !== undefined ? String(req.body.categoria).trim() : cur.categoria;
    const nextMonto = req.body.monto_usd !== undefined ? Number(req.body.monto_usd) : Number(cur.monto_usd);
    const nextMetodo = req.body.metodo_pago !== undefined ? String(req.body.metodo_pago).trim() : cur.metodo_pago;
    const nextAlmacenUuid = req.body.almacen_uuid !== undefined ? (req.body.almacen_uuid || null) : cur.almacen_uuid;
    const nextAlmacenNombre = req.body.almacen_nombre !== undefined ? String(req.body.almacen_nombre || '').trim() : cur.almacen_nombre;
    const nextFecha = req.body.fecha !== undefined ? req.body.fecha : cur.fecha;
    const nextEstado = req.body.estado !== undefined ? req.body.estado : cur.estado;
    const nextRecurrente = req.body.es_recurrente !== undefined ? (req.body.es_recurrente ? 1 : 0) : cur.es_recurrente;
    const nextFrecuencia = nextRecurrente ? (req.body.frecuencia || cur.frecuencia || 'mensual') : null;
    const nextVencimiento = req.body.fecha_vencimiento !== undefined ? (req.body.fecha_vencimiento || null) : cur.fecha_vencimiento;
    const nextNotas = req.body.notas !== undefined ? String(req.body.notas || '').trim() : cur.notas;

    let nextCompNombre = cur.comprobante_nombre;
    let nextCompTipo = cur.comprobante_tipo;
    let nextCompData = cur.comprobante_data;

    if (req.body.eliminar_comprobante === true) {
      nextCompNombre = null;
      nextCompTipo = null;
      nextCompData = null;
    } else if (req.body.comprobante_data) {
      if (String(req.body.comprobante_data).length > 8_000_000) {
        return res.status(400).json({ success: false, message: 'El comprobante adjunto supera el límite de 5 MB.' });
      }
      nextCompNombre = req.body.comprobante_nombre || 'comprobante';
      nextCompTipo = req.body.comprobante_tipo || 'application/octet-stream';
      nextCompData = req.body.comprobante_data;
    }

    await pool.query(
      `UPDATE GastosOperativos
       SET concepto = ?, categoria = ?, monto_usd = ?, metodo_pago = ?,
           almacen_uuid = ?, almacen_nombre = ?, fecha = ?, estado = ?,
           es_recurrente = ?, frecuencia = ?, fecha_vencimiento = ?,
           comprobante_nombre = ?, comprobante_tipo = ?, comprobante_data = ?, notas = ?
       WHERE uuid = ? AND cuenta_id = ?`,
      [
        nextConcepto,
        nextCategoria,
        Number(nextMonto.toFixed(2)),
        nextMetodo,
        nextAlmacenUuid,
        nextAlmacenNombre,
        nextFecha,
        nextEstado,
        nextRecurrente,
        nextFrecuencia,
        nextVencimiento,
        nextCompNombre,
        nextCompTipo,
        nextCompData,
        nextNotas,
        uuid,
        cuentaId
      ]
    );

    res.json({ success: true, message: 'Gasto operativo actualizado correctamente.' });
  } catch (error) {
    next(error);
  }
}

/**
 * Marca un gasto pendiente como pagado y, si es recurrente, programa automáticamente el próximo vencimiento.
 */
export async function marcarGastoPagado(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
    if (!requireAdminOnly(req, res)) return;

    const { uuid } = req.params;
    const {
      metodo_pago,
      comprobante_nombre = null,
      comprobante_tipo = null,
      comprobante_data = null
    } = req.body || {};

    await connection.beginTransaction();

    const [rows] = await connection.query(
      'SELECT * FROM GastosOperativos WHERE uuid = ? AND cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL) LIMIT 1 FOR UPDATE',
      [uuid, cuentaId]
    );
    if (rows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Gasto no encontrado.' });
    }

    const gasto = rows[0];
    const today = formatTodayDate();
    const finalMetodo = metodo_pago || gasto.metodo_pago || 'Efectivo Divisas';

    await connection.query(
      `UPDATE GastosOperativos
       SET estado = 'pagado', fecha = ?, metodo_pago = ?,
           comprobante_nombre = COALESCE(?, comprobante_nombre),
           comprobante_tipo = COALESCE(?, comprobante_tipo),
           comprobante_data = COALESCE(?, comprobante_data)
       WHERE uuid = ? AND cuenta_id = ?`,
      [today, finalMetodo, comprobante_nombre, comprobante_tipo, comprobante_data, uuid, cuentaId]
    );

    let nextScheduled = null;
    if (Number(gasto.es_recurrente) === 1 && gasto.frecuencia) {
      const nextDue = computeNextDueDate(gasto.fecha_vencimiento || today, gasto.frecuencia);
      const [[countRow]] = await connection.query(
        'SELECT COUNT(*) AS total FROM GastosOperativos WHERE cuenta_id = ?',
        [cuentaId]
      );
      const nextCode = `G-${String(Number(countRow?.total || 0) + 1).padStart(4, '0')}`;
      const nextUuid = uuidv4();

      await connection.query(
        `INSERT INTO GastosOperativos
          (cuenta_id, uuid, codigo, concepto, categoria, monto_usd, metodo_pago, almacen_uuid, almacen_nombre, fecha, estado, es_recurrente, frecuencia, fecha_vencimiento, notas, eliminado)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pendiente', 1, ?, ?, ?, 0)`,
        [
          cuentaId,
          nextUuid,
          nextCode,
          gasto.concepto,
          gasto.categoria,
          gasto.monto_usd,
          finalMetodo,
          gasto.almacen_uuid,
          gasto.almacen_nombre,
          nextDue,
          gasto.frecuencia,
          nextDue,
          gasto.notas || ''
        ]
      );
      nextScheduled = { uuid: nextUuid, codigo: nextCode, fecha_vencimiento: nextDue };
    }

    await connection.commit();

    res.json({
      success: true,
      message: nextScheduled
        ? `Gasto pagado y próximo vencimiento (${nextScheduled.fecha_vencimiento}) programado automáticamente.`
        : 'Gasto marcado como pagado.',
      next_scheduled: nextScheduled
    });
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
}

export async function deleteGasto(req, res, next) {
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
    if (!requireAdminOnly(req, res)) return;

    const { uuid } = req.params;
    await pool.query(
      'UPDATE GastosOperativos SET eliminado = 1 WHERE uuid = ? AND cuenta_id = ?',
      [uuid, cuentaId]
    );
    res.json({ success: true, message: 'Gasto operativo eliminado.' });
  } catch (error) {
    next(error);
  }
}
