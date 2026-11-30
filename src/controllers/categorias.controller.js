import { v4 as uuidv4 } from 'uuid';
import { pool } from '../config/db.js';

let cachedCategoriaPk = null;

async function getCategoriaPkColumn() {
  if (cachedCategoriaPk) return cachedCategoriaPk;
  try {
    const [cols] = await pool.query('SHOW COLUMNS FROM `Categorias`');
    const names = cols.map((c) => c.Field);
    const pk =
      names.find((n) => n.toLowerCase() === 'idcategoria') ||
      names.find((n) => n.toLowerCase() === 'id') ||
      cols.find((c) => c.Key === 'PRI')?.Field ||
      null;
    cachedCategoriaPk = pk;
    return pk;
  } catch (e) {
    return null;
  }
}

export async function getCategorias(req, res, next) {
  try {
    const cuentaId = Number(req.user?.id);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });

    let rows = [];
    try {
      // Filtrar estrictamente por la cuenta del usuario autenticado
      const [userCats] = await pool.query(
        `SELECT * FROM Categorias 
         WHERE cuenta_id = ? 
           AND (eliminado = 0 OR eliminado IS NULL) 
         ORDER BY nombre ASC`,
        [cuentaId]
      );
      rows = userCats;
    } catch (errQuery) {
      if (errQuery.code === 'ER_BAD_FIELD_ERROR' || String(errQuery.message).includes('cuenta_id')) {
        await pool.query('ALTER TABLE `Categorias` ADD COLUMN `cuenta_id` INT NOT NULL DEFAULT 1');
        const [retryCats] = await pool.query(
          `SELECT * FROM Categorias WHERE cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL) ORDER BY nombre ASC`,
          [cuentaId]
        );
        rows = retryCats;
      } else {
        throw errQuery;
      }
    }

    // Contar productos de forma segura por usuario
    let productCounts = {};
    try {
      const [counts] = await pool.query(
        `SELECT categoria, COUNT(*) as total 
         FROM Productos 
         WHERE cuenta_id = ? AND (eliminado = 0 OR eliminado IS NULL) 
         GROUP BY categoria`,
        [cuentaId]
      );
      for (const item of counts) {
        if (item.categoria) productCounts[item.categoria] = item.total;
      }
    } catch (e) {}

    const data = (rows || []).map(c => {
      const rowId = c.IDCategoria || c.id || c.ID;
      return {
        id: rowId,
        uuid: c.uuid || c.UUID || `cat-${rowId}`,
        nombre: c.nombre || c.Nombre || '',
        cuenta_id: c.cuenta_id || cuentaId,
        total_productos: productCounts[c.nombre || c.Nombre] || 0,
        updated_at: c.updated_at || ''
      };
    });

    res.json({
      success: true,
      data
    });
  } catch (error) {
    next(error);
  }
}

export async function createCategoria(req, res, next) {
  try {
    const cuentaId = Number(req.user?.id);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
    const { nombre } = req.body;
    if (!nombre || !nombre.trim()) {
      return res.status(400).json({ success: false, message: 'El nombre de la categoría es obligatorio.' });
    }

    const catUuid = uuidv4();
    const cleanNombre = nombre.trim();

    try {
      const [result] = await pool.query(
        `INSERT INTO Categorias (cuenta_id, uuid, nombre, eliminado) VALUES (?, ?, ?, 0)`,
        [cuentaId, catUuid, cleanNombre]
      );

      return res.status(201).json({
        success: true,
        message: 'Categoría creada con éxito',
        id: result.insertId,
        uuid: catUuid,
        nombre: cleanNombre,
        cuenta_id: cuentaId,
        total_productos: 0
      });
    } catch (errQuery) {
      if (errQuery.code === 'ER_BAD_FIELD_ERROR') {
        try {
          await pool.query('ALTER TABLE `Categorias` ADD COLUMN `cuenta_id` INT DEFAULT 1');
          await pool.query('ALTER TABLE `Categorias` ADD COLUMN `uuid` VARCHAR(36) DEFAULT NULL');
          await pool.query('ALTER TABLE `Categorias` ADD COLUMN `eliminado` TINYINT(1) DEFAULT 0');
          const [res2] = await pool.query(
            `INSERT INTO Categorias (cuenta_id, uuid, nombre, eliminado) VALUES (?, ?, ?, 0)`,
            [cuentaId, catUuid, cleanNombre]
          );
          return res.status(201).json({
            success: true,
            message: 'Categoría creada con éxito',
            id: res2.insertId,
            uuid: catUuid,
            nombre: cleanNombre,
            cuenta_id: cuentaId,
            total_productos: 0
          });
        } catch (e2) {}
      }
      throw errQuery;
    }
  } catch (error) {
    next(error);
  }
}

export async function updateCategoria(req, res, next) {
  try {
    const cuentaId = Number(req.user?.id);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
    const { uuid } = req.params;
    const { nombre } = req.body;

    if (!nombre || !nombre.trim()) {
      return res.status(400).json({ success: false, message: 'El nombre de la categoría es requerido.' });
    }

    const cleanNombre = nombre.trim();

    const cleanId = String(uuid).replace(/^CAT-/i, '').trim();
    const numId = /^\d+$/.test(cleanId) ? parseInt(cleanId, 10) : -1;
    const pkCol = await getCategoriaPkColumn();
    const whereClause = pkCol ? `(uuid = ? OR \`${pkCol}\` = ?) AND cuenta_id = ?` : `uuid = ? AND cuenta_id = ?`;
    const whereParams = pkCol ? [uuid, numId, cuentaId] : [uuid, cuentaId];

    // 1. Obtener nombre anterior (solo del usuario autenticado)
    let oldName = null;
    try {
      const [old] = await pool.query(
        `SELECT nombre FROM Categorias WHERE ${whereClause} LIMIT 1`,
        whereParams
      );
      if (old.length > 0) {
        oldName = old[0].nombre || old[0].Nombre;
      }
    } catch (e) {}

    // 2. Actualizar Categoria (estrictamente por cuenta_id)
    await pool.query(
      `UPDATE Categorias SET nombre = ? WHERE ${whereClause}`,
      [cleanNombre, ...whereParams]
    );

    // 3. Propagar cambio a Productos del mismo usuario si cambió de nombre
    if (oldName && oldName !== cleanNombre) {
      try {
        await pool.query(
          'UPDATE Productos SET categoria = ? WHERE (categoria = ? OR categoria_uuid = ?) AND cuenta_id = ?',
          [cleanNombre, oldName, uuid, cuentaId]
        );
      } catch (eProd) {}
    }

    res.json({
      success: true,
      message: 'Categoría actualizada exitosamente',
      uuid,
      nombre: cleanNombre
    });
  } catch (error) {
    next(error);
  }
}

export async function deleteCategoria(req, res, next) {
  try {
    const cuentaId = Number(req.user?.id);
    if (!cuentaId) return res.status(401).json({ success: false, message: 'Usuario no autenticado.' });
    const { uuid } = req.params;
    const cleanId = String(uuid).replace(/^CAT-/i, '').trim();
    const numId = /^\d+$/.test(cleanId) ? parseInt(cleanId, 10) : -1;
    const pkCol = await getCategoriaPkColumn();
    const whereClause = pkCol ? `(uuid = ? OR \`${pkCol}\` = ?) AND cuenta_id = ?` : `uuid = ? AND cuenta_id = ?`;
    const whereParams = pkCol ? [uuid, numId, cuentaId] : [uuid, cuentaId];

    try {
      await pool.query(
        `UPDATE Categorias SET eliminado = 1 WHERE ${whereClause}`,
        whereParams
      );
    } catch (e) {
      await pool.query(`DELETE FROM Categorias WHERE ${whereClause}`, whereParams);
    }

    res.json({ success: true, message: 'Categoría eliminada' });
  } catch (error) {
    next(error);
  }
}
