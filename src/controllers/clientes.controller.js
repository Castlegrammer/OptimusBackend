import { v4 as uuidv4 } from 'uuid';
import { pool } from '../config/db.js';

export async function getClientes(req, res, next) {
  try {
    const cuentaId = Number(req.user?.id);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
    const { search = '' } = req.query;

    let rows = [];
    try {
      // Filtrar estrictamente por cuenta_id en SQL
      const [all] = await pool.query(
        `SELECT * FROM Clientes WHERE cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL) ORDER BY 1 DESC LIMIT 500`,
        [cuentaId]
      );
      rows = all;
    } catch (err) {
      console.error('Error SELECT * FROM Clientes:', err.message);
      return res.json({ success: true, data: [] });
    }

    let filtered = rows.filter(r => (r.Eliminado != 1 && r.eliminado != 1));

    if (search) {
      const term = search.toLowerCase();
      filtered = filtered.filter(r => {
        const name = String(r.Nombre || r.nombre || '').toLowerCase();
        const resp = String(r.Responsable || r.responsable || '').toLowerCase();
        const tel = String(r.Telefono || r.telefono || '').toLowerCase();
        return name.includes(term) || resp.includes(term) || tel.includes(term);
      });
    }

    const data = filtered.map(r => ({
      id: r.IDCliente || r.ID || r.id || r.Id,
      uuid: r.uuid || r.UUID || `CLI-${r.IDCliente || r.id}`,
      nombre: r.Nombre || r.nombre || '',
      responsable: r.Responsable || r.responsable || '',
      direccion: r.Direccion || r.direccion || '',
      telefono: r.Telefono || r.telefono || '',
      zona: r.Zona || r.zona || 'Principal',
      fecha_creacion: r.fecha_creacion || r.FechaCreacion || r.Fecha || r.created_at || '',
      updated_at: r.updated_at || r.fecha_creacion || ''
    }));

    res.json({
      success: true,
      data,
      total: data.length
    });
  } catch (error) {
    next(error);
  }
}

export async function createCliente(req, res, next) {
  try {
    const cuentaId = Number(req.user?.id);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
    const cliUuid = uuidv4();
    const data = req.body;

    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const autoNow = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
    const fechaCreacion = data.fecha_creacion || autoNow;

    try {
      const [result] = await pool.query(
        `INSERT INTO Clientes (cuenta_id, uuid, Nombre, Responsable, Direccion, Telefono, Zona, fecha_creacion, Eliminado)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [cuentaId, cliUuid, data.nombre, data.responsable || '', data.direccion || '', data.telefono || '', data.zona || '', fechaCreacion]
      );

      return res.status(201).json({
        success: true,
        message: 'Cliente creado exitosamente',
        id: result.insertId,
        uuid: cliUuid,
        nombre: data.nombre,
        responsable: data.responsable || '',
        direccion: data.direccion || '',
        telefono: data.telefono || '',
        zona: data.zona || 'Principal',
        fecha_creacion: fechaCreacion
      });
    } catch (errQuery) {
      try {
        const [result2] = await pool.query(
          `INSERT INTO Clientes (cuenta_id, uuid, nombre, responsable, direccion, telefono, zona, fecha_creacion, eliminado)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          [cuentaId, cliUuid, data.nombre, data.responsable || '', data.direccion || '', data.telefono || '', data.zona || '', fechaCreacion]
        );
        return res.status(201).json({
          success: true,
          message: 'Cliente creado exitosamente',
          id: result2.insertId,
          uuid: cliUuid,
          nombre: data.nombre,
          responsable: data.responsable || '',
          direccion: data.direccion || '',
          telefono: data.telefono || '',
          zona: data.zona || 'Principal',
          fecha_creacion: fechaCreacion
        });
      } catch (e2) {
        throw errQuery;
      }
    }
  } catch (error) {
    next(error);
  }
}

export async function updateCliente(req, res, next) {
  try {
    const cuentaId = Number(req.user?.id);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
    const { uuid } = req.params;
    const data = req.body;
    const cleanId = String(uuid).replace(/^CLI-/i, '').trim();
    const numId = /^\d+$/.test(cleanId) ? parseInt(cleanId, 10) : -1;

    try {
      await pool.query(
        `UPDATE Clientes SET
           Nombre = COALESCE(?, Nombre),
           Responsable = COALESCE(?, Responsable),
           Direccion = COALESCE(?, Direccion),
           Telefono = COALESCE(?, Telefono),
           Zona = COALESCE(?, Zona)
         WHERE (uuid = ? OR IDCliente = ?) AND cuenta_id = ?`,
        [data.nombre, data.responsable, data.direccion, data.telefono, data.zona, uuid, numId, cuentaId]
      );
    } catch (e) {
      await pool.query(
        `UPDATE Clientes SET
           nombre = COALESCE(?, nombre),
           responsable = COALESCE(?, responsable),
           direccion = COALESCE(?, direccion),
           telefono = COALESCE(?, telefono),
           zona = COALESCE(?, zona)
         WHERE uuid = ? AND cuenta_id = ?`,
        [data.nombre, data.responsable, data.direccion, data.telefono, data.zona, uuid, cuentaId]
      );
    }

    res.json({ success: true, message: 'Cliente actualizado exitosamente' });
  } catch (error) {
    next(error);
  }
}

export async function deleteCliente(req, res, next) {
  try {
    const cuentaId = Number(req.user?.id);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
    const { uuid } = req.params;
    const cleanId = String(uuid).replace(/^CLI-/i, '').trim();
    const numId = /^\d+$/.test(cleanId) ? parseInt(cleanId, 10) : -1;

    try {
      await pool.query(
        'UPDATE Clientes SET eliminado = 1 WHERE (uuid = ? OR IDCliente = ?) AND cuenta_id = ?',
        [uuid, numId, cuentaId]
      );
    } catch (e) {
      await pool.query('DELETE FROM Clientes WHERE (uuid = ? OR IDCliente = ?) AND cuenta_id = ?', [uuid, numId, cuentaId]);
    }

    res.json({ success: true, message: 'Cliente eliminado exitosamente' });
  } catch (error) {
    next(error);
  }
}
