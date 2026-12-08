import bcrypt from 'bcryptjs';
import { v4 as uuidv4 } from 'uuid';
import { pool } from '../config/db.js';

function getAuthCuentaId(req) {
  const id = Number(req.user?.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  return id;
}

function serializeUsuarioLocal(row) {
  return {
    id: row.id,
    uuid: row.uuid,
    cuenta_id: row.cuenta_id,
    nombre: row.nombre || '',
    email: row.email || '',
    rol: row.rol || 'Cajero',
    almacen_uuid: row.almacen_uuid || null,
    almacen_nombre: row.almacen_nombre || '',
    gana_comision: Number(row.gana_comision || 0) === 1,
    porcentaje_comision: Number(row.porcentaje_comision || 0),
    activo: Number(row.activo ?? 1) === 1,
    created_at: row.created_at || '',
    updated_at: row.updated_at || ''
  };
}

export async function getUsuariosLocal(req, res, next) {
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });

    const [rows] = await pool.query(
      `SELECT u.*, a.nombre AS almacen_nombre_actual
       FROM UsuariosLocal u
       LEFT JOIN Almacenes a
         ON a.uuid = u.almacen_uuid AND a.cuenta_id = u.cuenta_id AND (a.eliminado = 0 OR a.eliminado IS NULL)
       WHERE u.cuenta_id = ? AND (u.eliminado = 0 OR u.eliminado IS NULL)
       ORDER BY u.id DESC`,
      [cuentaId]
    );

    const data = (rows || []).map((r) =>
      serializeUsuarioLocal({
        ...r,
        almacen_nombre: r.almacen_nombre_actual || r.almacen_nombre || ''
      })
    );

    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function createUsuarioLocal(req, res, next) {
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });

    if (req.user?.es_subusuario) {
      return res.status(403).json({
        success: false,
        message: 'Solo el Administrador principal puede crear o asignar usuarios.'
      });
    }

    const {
      nombre,
      email,
      password,
      rol = 'Cajero',
      almacen_uuid = null,
      gana_comision = false,
      porcentaje_comision = 0
    } = req.body;
    if (!nombre || !String(nombre).trim()) {
      return res.status(400).json({ success: false, message: 'El nombre del usuario es obligatorio.' });
    }
    if (!email || !String(email).trim()) {
      return res.status(400).json({ success: false, message: 'El correo electrónico es obligatorio.' });
    }
    if (!password || String(password).length < 4) {
      return res.status(400).json({ success: false, message: 'La contraseña debe tener al menos 4 caracteres.' });
    }
    if (!almacen_uuid) {
      return res.status(400).json({ success: false, message: 'Debes asignar un almacén o local a este usuario.' });
    }

    const cleanEmail = String(email).trim().toLowerCase();

    // Validar que el correo no exista ni en Cuenta ni en UsuariosLocal
    const [existsCuenta] = await pool.query(
      `SELECT 1 FROM Cuenta WHERE LOWER(COALESCE(email, '')) = ? LIMIT 1`,
      [cleanEmail]
    );
    if (existsCuenta.length > 0) {
      return res.status(409).json({ success: false, message: 'Ese correo ya está registrado como cuenta principal.' });
    }

    const [existsSub] = await pool.query(
      `SELECT 1 FROM UsuariosLocal WHERE LOWER(email) = ? AND (eliminado = 0 OR eliminado IS NULL) LIMIT 1`,
      [cleanEmail]
    );
    if (existsSub.length > 0) {
      return res.status(409).json({ success: false, message: 'Ya existe un usuario con ese correo electrónico.' });
    }

    // Verificar que el almacén pertenece a esta cuenta
    const [whRows] = await pool.query(
      `SELECT uuid, nombre FROM Almacenes
       WHERE uuid = ? AND cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL)
       LIMIT 1`,
      [almacen_uuid, cuentaId]
    );
    if (whRows.length === 0) {
      return res.status(404).json({ success: false, message: 'El almacén seleccionado no existe.' });
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(String(password), salt);
    const newUuid = uuidv4();
    const isComision = Boolean(gana_comision) ? 1 : 0;
    const pctComision = isComision
      ? Math.min(100, Math.max(0, Number(porcentaje_comision) || 0))
      : 0;

    const [result] = await pool.query(
      `INSERT INTO UsuariosLocal
        (cuenta_id, uuid, nombre, email, password_hash, rol, almacen_uuid, almacen_nombre, gana_comision, porcentaje_comision, activo, eliminado)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0)`,
      [
        cuentaId,
        newUuid,
        String(nombre).trim(),
        cleanEmail,
        passwordHash,
        String(rol || 'Cajero').trim(),
        whRows[0].uuid,
        whRows[0].nombre,
        isComision,
        Number(pctComision.toFixed(2))
      ]
    );

    const [created] = await pool.query(
      'SELECT * FROM UsuariosLocal WHERE id = ? AND cuenta_id = ? LIMIT 1',
      [result.insertId, cuentaId]
    );

    res.status(201).json({
      success: true,
      message: `Usuario "${String(nombre).trim()}" asignado a "${whRows[0].nombre}"`,
      data: serializeUsuarioLocal(created[0])
    });
  } catch (error) {
    next(error);
  }
}

export async function updateUsuarioLocal(req, res, next) {
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });

    if (req.user?.es_subusuario) {
      return res.status(403).json({
        success: false,
        message: 'Solo el Administrador principal puede modificar usuarios.'
      });
    }

    const { uuid } = req.params;
    const [existing] = await pool.query(
      'SELECT * FROM UsuariosLocal WHERE uuid = ? AND cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL) LIMIT 1',
      [uuid, cuentaId]
    );
    if (existing.length === 0) {
      return res.status(404).json({ success: false, message: 'Usuario no encontrado.' });
    }

    const current = existing[0];
    const nextNombre = req.body.nombre !== undefined ? String(req.body.nombre).trim() : current.nombre;
    const nextRol = req.body.rol !== undefined ? String(req.body.rol).trim() : current.rol;
    const nextActivo = req.body.activo !== undefined ? (req.body.activo ? 1 : 0) : current.activo;
    const nextGanaComision = req.body.gana_comision !== undefined ? (req.body.gana_comision ? 1 : 0) : Number(current.gana_comision || 0);
    const rawPct = req.body.porcentaje_comision !== undefined ? Number(req.body.porcentaje_comision) : Number(current.porcentaje_comision || 0);
    const nextPorcentaje = nextGanaComision === 1
      ? Number(Math.min(100, Math.max(0, Number.isNaN(rawPct) ? 0 : rawPct)).toFixed(2))
      : 0;
    let nextAlmacenUuid = req.body.almacen_uuid !== undefined ? req.body.almacen_uuid : current.almacen_uuid;
    let nextAlmacenNombre = current.almacen_nombre;

    if (nextAlmacenUuid) {
      const [whRows] = await pool.query(
        'SELECT uuid, nombre FROM Almacenes WHERE uuid = ? AND cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL) LIMIT 1',
        [nextAlmacenUuid, cuentaId]
      );
      if (whRows.length === 0) {
        return res.status(404).json({ success: false, message: 'El almacén seleccionado no existe.' });
      }
      nextAlmacenNombre = whRows[0].nombre;
    }

    if (req.body.password && String(req.body.password).length >= 4) {
      const salt = await bcrypt.genSalt(10);
      const passwordHash = await bcrypt.hash(String(req.body.password), salt);
      await pool.query(
        `UPDATE UsuariosLocal
         SET nombre = ?, rol = ?, almacen_uuid = ?, almacen_nombre = ?, gana_comision = ?, porcentaje_comision = ?, activo = ?, password_hash = ?
         WHERE uuid = ? AND cuenta_id = ?`,
        [nextNombre, nextRol, nextAlmacenUuid, nextAlmacenNombre, nextGanaComision, nextPorcentaje, nextActivo, passwordHash, uuid, cuentaId]
      );
    } else {
      await pool.query(
        `UPDATE UsuariosLocal
         SET nombre = ?, rol = ?, almacen_uuid = ?, almacen_nombre = ?, gana_comision = ?, porcentaje_comision = ?, activo = ?
         WHERE uuid = ? AND cuenta_id = ?`,
        [nextNombre, nextRol, nextAlmacenUuid, nextAlmacenNombre, nextGanaComision, nextPorcentaje, nextActivo, uuid, cuentaId]
      );
    }

    const [updated] = await pool.query(
      'SELECT * FROM UsuariosLocal WHERE uuid = ? AND cuenta_id = ? LIMIT 1',
      [uuid, cuentaId]
    );

    res.json({
      success: true,
      message: 'Usuario actualizado correctamente.',
      data: serializeUsuarioLocal(updated[0])
    });
  } catch (error) {
    next(error);
  }
}

export async function deleteUsuarioLocal(req, res, next) {
  try {
    const cuentaId = getAuthCuentaId(req);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });

    if (req.user?.es_subusuario) {
      return res.status(403).json({
        success: false,
        message: 'Solo el Administrador principal puede eliminar usuarios.'
      });
    }

    const { uuid } = req.params;
    await pool.query(
      'UPDATE UsuariosLocal SET eliminado = 1, activo = 0 WHERE uuid = ? AND cuenta_id = ?',
      [uuid, cuentaId]
    );
    res.json({ success: true, message: 'Usuario eliminado correctamente.' });
  } catch (error) {
    next(error);
  }
}
