import mysql from 'mysql2/promise';
import dotenv from 'dotenv';

dotenv.config();

export const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'optimus360',
  waitForConnections: true,
  connectionLimit: 15,
  queueLimit: 0,
  enableKeepAlive: true,
  keepAliveInitialDelay: 10000,
  timezone: '+00:00'
});

export async function testDbConnection() {
  try {
    const connection = await pool.getConnection();
    await connection.ping();
    connection.release();
    console.log('✅ Conexión exitosa con la base de datos MySQL');
    
    // Auto-verificar tabla Cuenta
    await initDatabaseTables();
    return true;
  } catch (error) {
    console.error('❌ Error de conexión con MySQL:', error.message);
    return false;
  }
}

export async function initDatabaseTables() {
  const reports = [];

  // Helper para añadir columnas de forma segura
  async function ensureCol(table, col, colDef) {
    try {
      await pool.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${col}\` ${colDef}`);
      reports.push(`${table}: ${col} añadida`);
    } catch (e) {
      if (e.code === 'ER_DUP_FIELDNAME' || e.errno === 1060) {
        reports.push(`${table}: ${col} ya existe`);
      } else {
        reports.push(`${table} ${col} err: ${e.message}`);
      }
    }
  }

  // 1. Asegurar columnas de Categorías (aislado por cuenta_id de usuario)
  await ensureCol('Categorias', 'cuenta_id', 'INT DEFAULT 1');
  await ensureCol('Categorias', 'uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('Categorias', 'eliminado', 'TINYINT(1) DEFAULT 0');
  await ensureCol('Categorias', 'created_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP');
  await ensureCol('Categorias', 'updated_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');

  // 2. Asegurar columnas de Proveedores
  await ensureCol('Proveedores', 'cuenta_id', 'INT DEFAULT 1');
  await ensureCol('Proveedores', 'uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('Proveedores', 'responsable', 'VARCHAR(150) DEFAULT NULL');
  await ensureCol('Proveedores', 'direccion', 'VARCHAR(255) DEFAULT NULL');
  await ensureCol('Proveedores', 'telefono', 'VARCHAR(50) DEFAULT NULL');
  await ensureCol('Proveedores', 'zona', 'VARCHAR(100) DEFAULT "Principal"');
  await ensureCol('Proveedores', 'fecha_creacion', 'VARCHAR(50) DEFAULT NULL');
  await ensureCol('Proveedores', 'eliminado', 'TINYINT(1) DEFAULT 0');
  await ensureCol('Proveedores', 'updated_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');

  // 3. Asegurar columnas de Clientes
  await ensureCol('Clientes', 'cuenta_id', 'INT DEFAULT 1');
  await ensureCol('Clientes', 'uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('Clientes', 'responsable', 'VARCHAR(150) DEFAULT NULL');
  await ensureCol('Clientes', 'direccion', 'VARCHAR(255) DEFAULT NULL');
  await ensureCol('Clientes', 'telefono', 'VARCHAR(50) DEFAULT NULL');
  await ensureCol('Clientes', 'zona', 'VARCHAR(100) DEFAULT "Principal"');
  await ensureCol('Clientes', 'fecha_creacion', 'VARCHAR(50) DEFAULT NULL');
  await ensureCol('Clientes', 'eliminado', 'TINYINT(1) DEFAULT 0');
  await ensureCol('Clientes', 'updated_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');

  // 4. Asegurar columnas de Compras
  await ensureCol('Compras', 'cuenta_id', 'INT DEFAULT 1');
  await ensureCol('Compras', 'uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('Compras', 'proveedor', 'VARCHAR(150) DEFAULT NULL');
  await ensureCol('Compras', 'Proveedor', 'VARCHAR(150) DEFAULT NULL');
  await ensureCol('Compras', 'proveedor_uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('Compras', 'fecha', 'VARCHAR(50) DEFAULT NULL');
  await ensureCol('Compras', 'Fecha', 'VARCHAR(50) DEFAULT NULL');
  await ensureCol('Compras', 'total', 'DECIMAL(12,2) DEFAULT 0.00');
  await ensureCol('Compras', 'Total', 'DECIMAL(12,2) DEFAULT 0.00');
  await ensureCol('Compras', 'inicial', 'DECIMAL(12,2) DEFAULT 0.00');
  await ensureCol('Compras', 'Inicial', 'DECIMAL(12,2) DEFAULT 0.00');
  await ensureCol('Compras', 'eliminado', 'TINYINT(1) DEFAULT 0');
  await ensureCol('Compras', 'Eliminado', 'TINYINT(1) DEFAULT 0');
  await ensureCol('Compras', 'updated_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');

  // 5. Asegurar columnas de Productos (para sincronización PUSH/PULL y CRUD Web)
  await ensureCol('Productos', 'cuenta_id', 'INT DEFAULT 1');
  await ensureCol('Productos', 'uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('Productos', 'nombre', 'VARCHAR(200) DEFAULT NULL');
  await ensureCol('Productos', 'descripcion', 'TEXT DEFAULT NULL');
  await ensureCol('Productos', 'categoria', 'VARCHAR(100) DEFAULT NULL');
  await ensureCol('Productos', 'categoria_uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('Productos', 'proveedor', 'VARCHAR(150) DEFAULT NULL');
  await ensureCol('Productos', 'proveedor_uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('Productos', 'marca', 'VARCHAR(100) DEFAULT NULL');
  await ensureCol('Productos', 'tamano', 'VARCHAR(50) DEFAULT NULL');
  await ensureCol('Productos', 'color', 'VARCHAR(50) DEFAULT NULL');
  await ensureCol('Productos', 'cantidad', 'DECIMAL(12,2) DEFAULT 0.00');
  await ensureCol('Productos', 'costo', 'DECIMAL(12,2) DEFAULT 0.00');
  await ensureCol('Productos', 'precio', 'DECIMAL(12,2) DEFAULT 0.00');
  await ensureCol('Productos', 'unidad', 'VARCHAR(50) DEFAULT "Unidad"');
  await ensureCol('Productos', 'maximo', 'DECIMAL(12,2) DEFAULT 0.00');
  await ensureCol('Productos', 'minimo', 'DECIMAL(12,2) DEFAULT 0.00');
  await ensureCol('Productos', 'fecha_vencimiento', 'VARCHAR(50) DEFAULT NULL');
  await ensureCol('Productos', 'foto', 'LONGTEXT DEFAULT NULL');
  await ensureCol('Productos', 'eliminado', 'TINYINT(1) DEFAULT 0');
  await ensureCol('Productos', 'updated_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');

  // 6. Asegurar columnas de Ventas y VentaDetalles
  await ensureCol('Ventas', 'cuenta_id', 'INT DEFAULT 1');
  await ensureCol('Ventas', 'uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('Ventas', 'cliente', 'VARCHAR(150) DEFAULT NULL');
  await ensureCol('Ventas', 'cliente_uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('Ventas', 'fecha', 'VARCHAR(50) DEFAULT NULL');
  await ensureCol('Ventas', 'total', 'DECIMAL(12,2) DEFAULT 0.00');
  await ensureCol('Ventas', 'total_usd', 'DECIMAL(12,2) DEFAULT 0.00');
  await ensureCol('Ventas', 'total_bs', 'DECIMAL(14,2) DEFAULT 0.00');
  await ensureCol('Ventas', 'tasa_bcv', 'DECIMAL(12,2) DEFAULT 0.00');
  await ensureCol('Ventas', 'inicial', 'DECIMAL(12,2) DEFAULT 0.00');
  await ensureCol('Ventas', 'metodo_pago', 'VARCHAR(80) DEFAULT NULL');
  await ensureCol('Ventas', 'almacen_uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('Ventas', 'almacen_nombre', 'VARCHAR(150) DEFAULT NULL');
  await ensureCol('Ventas', 'vendedor_uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('Ventas', 'vendedor_nombre', 'VARCHAR(150) DEFAULT NULL');
  await ensureCol('Ventas', 'concepto', 'TEXT DEFAULT NULL');
  await ensureCol('Ventas', 'eliminado', 'TINYINT(1) DEFAULT 0');
  await ensureCol('Ventas', 'updated_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');

  await ensureCol('VentaDetalles', 'cuenta_id', 'INT DEFAULT 1');
  await ensureCol('VentaDetalles', 'uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('VentaDetalles', 'venta_uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('VentaDetalles', 'venta_id', 'INT DEFAULT NULL');
  await ensureCol('VentaDetalles', 'producto_uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('VentaDetalles', 'producto_id', 'INT DEFAULT NULL');
  await ensureCol('VentaDetalles', 'producto', 'VARCHAR(200) DEFAULT NULL');
  await ensureCol('VentaDetalles', 'cantidad', 'DECIMAL(12,2) DEFAULT 1.00');
  await ensureCol('VentaDetalles', 'precio', 'DECIMAL(12,2) DEFAULT 0.00');
  await ensureCol('VentaDetalles', 'total', 'DECIMAL(12,2) DEFAULT 0.00');
  await ensureCol('VentaDetalles', 'fecha', 'VARCHAR(50) DEFAULT NULL');
  await ensureCol('VentaDetalles', 'eliminado', 'TINYINT(1) DEFAULT 0');
  await ensureCol('VentaDetalles', 'updated_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');

  // 7. Asegurar columnas de CompraDetalles, AbonosClientes y PagosAProveedores
  await ensureCol('CompraDetalles', 'cuenta_id', 'INT DEFAULT 1');
  await ensureCol('CompraDetalles', 'uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('CompraDetalles', 'compra_uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('CompraDetalles', 'producto_uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('CompraDetalles', 'producto', 'VARCHAR(200) DEFAULT NULL');
  await ensureCol('CompraDetalles', 'cantidad', 'DECIMAL(12,2) DEFAULT 1.00');
  await ensureCol('CompraDetalles', 'precio', 'DECIMAL(12,2) DEFAULT 0.00');
  await ensureCol('CompraDetalles', 'total', 'DECIMAL(12,2) DEFAULT 0.00');
  await ensureCol('CompraDetalles', 'fecha', 'VARCHAR(50) DEFAULT NULL');
  await ensureCol('CompraDetalles', 'eliminado', 'TINYINT(1) DEFAULT 0');
  await ensureCol('CompraDetalles', 'updated_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');

  await ensureCol('AbonosClientes', 'cuenta_id', 'INT NOT NULL DEFAULT 1');
  await ensureCol('AbonosClientes', 'uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('AbonosClientes', 'cliente', 'VARCHAR(150) DEFAULT NULL');
  await ensureCol('AbonosClientes', 'cliente_uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('AbonosClientes', 'fecha', 'VARCHAR(50) DEFAULT NULL');
  await ensureCol('AbonosClientes', 'monto', 'DECIMAL(12,2) DEFAULT 0.00');
  await ensureCol('AbonosClientes', 'eliminado', 'TINYINT(1) DEFAULT 0');
  await ensureCol('AbonosClientes', 'updated_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');

  await ensureCol('PagosAProveedores', 'cuenta_id', 'INT NOT NULL DEFAULT 1');
  await ensureCol('PagosAProveedores', 'uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('PagosAProveedores', 'proveedor', 'VARCHAR(150) DEFAULT NULL');
  await ensureCol('PagosAProveedores', 'proveedor_uuid', 'VARCHAR(36) DEFAULT NULL');
  await ensureCol('PagosAProveedores', 'fecha', 'VARCHAR(50) DEFAULT NULL');
  await ensureCol('PagosAProveedores', 'monto', 'DECIMAL(12,2) DEFAULT 0.00');
  await ensureCol('PagosAProveedores', 'eliminado', 'TINYINT(1) DEFAULT 0');
  await ensureCol('PagosAProveedores', 'updated_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');

  // 8. Endurecimiento multi-tenant en todas las tablas de negocio:
  //    backfill de cuenta_id NULL/0 -> 1, NOT NULL, índices y UNIQUE(cuenta_id, uuid)
  const tenantTables = [
    'Categorias',
    'Clientes',
    'Proveedores',
    'Productos',
    'Ventas',
    'VentaDetalles',
    'Compras',
    'CompraDetalles',
    'AbonosClientes',
    'PagosAProveedores'
  ];

  for (const tbl of tenantTables) {
    try {
      // Asignar registros históricos sin cuenta_id al usuario principal (id = 1)
      await pool.query(`UPDATE \`${tbl}\` SET \`cuenta_id\` = 1 WHERE \`cuenta_id\` IS NULL OR \`cuenta_id\` = 0`);
      await pool.query(`ALTER TABLE \`${tbl}\` MODIFY COLUMN \`cuenta_id\` INT NOT NULL DEFAULT 1`);
      await pool.query(`UPDATE \`${tbl}\` SET \`uuid\` = UUID() WHERE \`uuid\` IS NULL OR \`uuid\` = ''`);
      await pool.query(`UPDATE \`${tbl}\` SET \`updated_at\` = CURRENT_TIMESTAMP WHERE \`updated_at\` IS NULL`);

      // Eliminar cualquier índice UNIQUE(uuid) global de una sola columna para evitar colisiones entre usuarios
      const [singleUuidIdxs] = await pool.query(
        `SELECT s1.INDEX_NAME
         FROM information_schema.STATISTICS s1
         WHERE s1.TABLE_SCHEMA = DATABASE()
           AND s1.TABLE_NAME = ?
           AND s1.NON_UNIQUE = 0
           AND s1.INDEX_NAME <> 'PRIMARY'
           AND s1.COLUMN_NAME = 'uuid'
           AND (
             SELECT COUNT(*)
             FROM information_schema.STATISTICS s2
             WHERE s2.TABLE_SCHEMA = DATABASE()
               AND s2.TABLE_NAME = ?
               AND s2.INDEX_NAME = s1.INDEX_NAME
           ) = 1`,
        [tbl, tbl]
      );
      for (const idx of singleUuidIdxs) {
        try {
          await pool.query(`ALTER TABLE \`${tbl}\` DROP INDEX \`${idx.INDEX_NAME}\``);
          reports.push(`${tbl}: dropped global unique index ${idx.INDEX_NAME}`);
        } catch (eDrop) {}
      }

      // Índice por cuenta_id
      const idxCuentaName = `idx_${tbl.toLowerCase()}_cuenta`;
      const [hasIdxCuenta] = await pool.query(
        `SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
        [tbl, idxCuentaName]
      );
      if (hasIdxCuenta.length === 0) {
        try {
          await pool.query(`ALTER TABLE \`${tbl}\` ADD INDEX \`${idxCuentaName}\` (\`cuenta_id\`)`);
        } catch (eIdx1) {}
      }

      // Índice compuesto (cuenta_id, updated_at)
      const idxUpdatedName = `idx_${tbl.toLowerCase()}_cuenta_updated`;
      const [hasIdxUpdated] = await pool.query(
        `SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
        [tbl, idxUpdatedName]
      );
      if (hasIdxUpdated.length === 0) {
        try {
          await pool.query(`ALTER TABLE \`${tbl}\` ADD INDEX \`${idxUpdatedName}\` (\`cuenta_id\`, \`updated_at\`)`);
        } catch (eIdx2) {}
      }

      // Índice único compuesto UNIQUE(cuenta_id, uuid)
      const uqName = `uq_${tbl.toLowerCase()}_cuenta_uuid`;
      const [hasUq] = await pool.query(
        `SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
        [tbl, uqName]
      );
      if (hasUq.length === 0) {
        try {
          await pool.query(`ALTER TABLE \`${tbl}\` ADD UNIQUE KEY \`${uqName}\` (\`cuenta_id\`, \`uuid\`)`);
        } catch (eUq) {
          reports.push(`${tbl}: uq_cuenta_uuid skipped (${eUq.message})`);
        }
      }

      reports.push(`${tbl}: aislamiento multi-tenant verificado`);
    } catch (eTbl) {
      reports.push(`${tbl} tenant err: ${eTbl.message}`);
    }
  }

  // 5. Asegurar tabla Cuenta
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS \`Cuenta\` (
        \`id\` INT AUTO_INCREMENT PRIMARY KEY,
        \`IDCuenta\` INT DEFAULT 1,
        \`uuid\` VARCHAR(36) NOT NULL UNIQUE,
        \`Nombre\` VARCHAR(150) NOT NULL,
        \`email\` VARCHAR(150) NOT NULL UNIQUE,
        \`Clave\` VARCHAR(255) DEFAULT '',
        \`password_hash\` VARCHAR(255) DEFAULT NULL,
        \`Moneda\` VARCHAR(10) DEFAULT 'USD',
        \`Tipo\` VARCHAR(50) DEFAULT 'Administrador',
        \`Fecha\` VARCHAR(50) DEFAULT '',
        \`activo\` TINYINT(1) DEFAULT 1,
        \`eliminado\` TINYINT(1) DEFAULT 0,
        \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        \`updated_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_cuenta_email (email)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    reports.push('Cuenta: tabla verificada');
  } catch (e) {
    reports.push(`Cuenta error: ${e.message}`);
  }

  // 9. Asegurar tablas de Almacenes, InventarioAlmacen, Traslados y TrasladoDetalles
  const warehouseTableDDLs = [
    {
      name: 'Almacenes',
      sql: `
        CREATE TABLE IF NOT EXISTS \`Almacenes\` (
          \`id\` INT AUTO_INCREMENT PRIMARY KEY,
          \`cuenta_id\` INT NOT NULL DEFAULT 1,
          \`uuid\` VARCHAR(36) NOT NULL,
          \`codigo\` VARCHAR(30) DEFAULT NULL,
          \`nombre\` VARCHAR(150) NOT NULL,
          \`tipo\` VARCHAR(30) NOT NULL DEFAULT 'sucursal',
          \`direccion\` VARCHAR(255) DEFAULT '',
          \`telefono\` VARCHAR(50) DEFAULT '',
          \`responsable\` VARCHAR(150) DEFAULT '',
          \`notas\` TEXT DEFAULT NULL,
          \`es_principal\` TINYINT(1) NOT NULL DEFAULT 0,
          \`activo\` TINYINT(1) NOT NULL DEFAULT 1,
          \`fecha_creacion\` VARCHAR(50) DEFAULT NULL,
          \`eliminado\` TINYINT(1) NOT NULL DEFAULT 0,
          \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          \`updated_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY \`uq_almacenes_cuenta_uuid\` (\`cuenta_id\`, \`uuid\`),
          INDEX \`idx_almacenes_cuenta\` (\`cuenta_id\`),
          INDEX \`idx_almacenes_cuenta_updated\` (\`cuenta_id\`, \`updated_at\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `
    },
    {
      name: 'InventarioAlmacen',
      sql: `
        CREATE TABLE IF NOT EXISTS \`InventarioAlmacen\` (
          \`id\` INT AUTO_INCREMENT PRIMARY KEY,
          \`cuenta_id\` INT NOT NULL DEFAULT 1,
          \`uuid\` VARCHAR(36) NOT NULL,
          \`almacen_uuid\` VARCHAR(36) NOT NULL,
          \`producto_uuid\` VARCHAR(36) NOT NULL,
          \`cantidad\` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
          \`minimo\` DECIMAL(12,2) NOT NULL DEFAULT 5.00,
          \`maximo\` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
          \`eliminado\` TINYINT(1) NOT NULL DEFAULT 0,
          \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          \`updated_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY \`uq_inventarioalmacen_cuenta_uuid\` (\`cuenta_id\`, \`uuid\`),
          UNIQUE KEY \`uq_inventarioalmacen_pair\` (\`cuenta_id\`, \`almacen_uuid\`, \`producto_uuid\`),
          INDEX \`idx_inventarioalmacen_cuenta\` (\`cuenta_id\`),
          INDEX \`idx_inventarioalmacen_producto\` (\`cuenta_id\`, \`producto_uuid\`),
          INDEX \`idx_inventarioalmacen_cuenta_updated\` (\`cuenta_id\`, \`updated_at\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `
    },
    {
      name: 'Traslados',
      sql: `
        CREATE TABLE IF NOT EXISTS \`Traslados\` (
          \`id\` INT AUTO_INCREMENT PRIMARY KEY,
          \`cuenta_id\` INT NOT NULL DEFAULT 1,
          \`uuid\` VARCHAR(36) NOT NULL,
          \`codigo\` VARCHAR(30) NOT NULL,
          \`fecha\` VARCHAR(50) DEFAULT NULL,
          \`almacen_origen_uuid\` VARCHAR(36) NOT NULL,
          \`almacen_origen_nombre\` VARCHAR(150) DEFAULT '',
          \`almacen_destino_uuid\` VARCHAR(36) NOT NULL,
          \`almacen_destino_nombre\` VARCHAR(150) DEFAULT '',
          \`estado\` VARCHAR(30) NOT NULL DEFAULT 'completado',
          \`responsable\` VARCHAR(150) DEFAULT '',
          \`observacion\` TEXT DEFAULT NULL,
          \`total_unidades\` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
          \`valor_costo_usd\` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
          \`valor_venta_usd\` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
          \`fecha_recepcion\` VARCHAR(50) DEFAULT NULL,
          \`fecha_anulacion\` VARCHAR(50) DEFAULT NULL,
          \`eliminado\` TINYINT(1) NOT NULL DEFAULT 0,
          \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          \`updated_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY \`uq_traslados_cuenta_uuid\` (\`cuenta_id\`, \`uuid\`),
          INDEX \`idx_traslados_cuenta\` (\`cuenta_id\`),
          INDEX \`idx_traslados_estado\` (\`cuenta_id\`, \`estado\`),
          INDEX \`idx_traslados_cuenta_updated\` (\`cuenta_id\`, \`updated_at\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `
    },
    {
      name: 'TrasladoDetalles',
      sql: `
        CREATE TABLE IF NOT EXISTS \`TrasladoDetalles\` (
          \`id\` INT AUTO_INCREMENT PRIMARY KEY,
          \`cuenta_id\` INT NOT NULL DEFAULT 1,
          \`uuid\` VARCHAR(36) NOT NULL,
          \`traslado_uuid\` VARCHAR(36) NOT NULL,
          \`producto_uuid\` VARCHAR(36) DEFAULT NULL,
          \`producto_nombre\` VARCHAR(200) NOT NULL,
          \`categoria\` VARCHAR(100) DEFAULT 'General',
          \`cantidad\` DECIMAL(12,2) NOT NULL DEFAULT 1.00,
          \`costo_unitario\` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
          \`precio_unitario\` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
          \`eliminado\` TINYINT(1) NOT NULL DEFAULT 0,
          \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          \`updated_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY \`uq_trasladodetalles_cuenta_uuid\` (\`cuenta_id\`, \`uuid\`),
          INDEX \`idx_trasladodetalles_cuenta\` (\`cuenta_id\`),
          INDEX \`idx_trasladodetalles_traslado\` (\`cuenta_id\`, \`traslado_uuid\`),
          INDEX \`idx_trasladodetalles_cuenta_updated\` (\`cuenta_id\`, \`updated_at\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `
    },
    {
      name: 'AjustesInventario',
      sql: `
        CREATE TABLE IF NOT EXISTS \`AjustesInventario\` (
          \`id\` INT AUTO_INCREMENT PRIMARY KEY,
          \`cuenta_id\` INT NOT NULL DEFAULT 1,
          \`uuid\` VARCHAR(36) NOT NULL,
          \`codigo\` VARCHAR(30) NOT NULL,
          \`fecha\` VARCHAR(50) DEFAULT NULL,
          \`almacen_uuid\` VARCHAR(36) NOT NULL,
          \`almacen_nombre\` VARCHAR(150) DEFAULT '',
          \`producto_uuid\` VARCHAR(36) NOT NULL,
          \`producto_nombre\` VARCHAR(200) NOT NULL,
          \`tipo\` VARCHAR(40) NOT NULL DEFAULT 'merma',
          \`cantidad_anterior\` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
          \`cantidad_nueva\` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
          \`diferencia\` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
          \`motivo\` TEXT NOT NULL,
          \`responsable\` VARCHAR(150) DEFAULT '',
          \`costo_unitario\` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
          \`impacto_costo_usd\` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
          \`eliminado\` TINYINT(1) NOT NULL DEFAULT 0,
          \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          \`updated_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY \`uq_ajustesinventario_cuenta_uuid\` (\`cuenta_id\`, \`uuid\`),
          INDEX \`idx_ajustesinventario_cuenta\` (\`cuenta_id\`),
          INDEX \`idx_ajustesinventario_almacen\` (\`cuenta_id\`, \`almacen_uuid\`),
          INDEX \`idx_ajustesinventario_cuenta_updated\` (\`cuenta_id\`, \`updated_at\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `
    },
    {
      name: 'UsuariosLocal',
      sql: `
        CREATE TABLE IF NOT EXISTS \`UsuariosLocal\` (
          \`id\` INT AUTO_INCREMENT PRIMARY KEY,
          \`cuenta_id\` INT NOT NULL DEFAULT 1,
          \`uuid\` VARCHAR(36) NOT NULL,
          \`nombre\` VARCHAR(150) NOT NULL,
          \`email\` VARCHAR(150) NOT NULL,
          \`password_hash\` VARCHAR(255) NOT NULL,
          \`rol\` VARCHAR(50) NOT NULL DEFAULT 'Cajero',
          \`almacen_uuid\` VARCHAR(36) DEFAULT NULL,
          \`almacen_nombre\` VARCHAR(150) DEFAULT '',
          \`gana_comision\` TINYINT(1) NOT NULL DEFAULT 0,
          \`porcentaje_comision\` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
          \`activo\` TINYINT(1) NOT NULL DEFAULT 1,
          \`eliminado\` TINYINT(1) NOT NULL DEFAULT 0,
          \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          \`updated_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY \`uq_usuarioslocal_cuenta_uuid\` (\`cuenta_id\`, \`uuid\`),
          UNIQUE KEY \`uq_usuarioslocal_email\` (\`email\`),
          INDEX \`idx_usuarioslocal_cuenta\` (\`cuenta_id\`),
          INDEX \`idx_usuarioslocal_almacen\` (\`cuenta_id\`, \`almacen_uuid\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `
    },
    {
      name: 'GastosOperativos',
      sql: `
        CREATE TABLE IF NOT EXISTS \`GastosOperativos\` (
          \`id\` INT AUTO_INCREMENT PRIMARY KEY,
          \`cuenta_id\` INT NOT NULL DEFAULT 1,
          \`uuid\` VARCHAR(36) NOT NULL,
          \`codigo\` VARCHAR(30) DEFAULT NULL,
          \`concepto\` VARCHAR(200) NOT NULL,
          \`categoria\` VARCHAR(60) NOT NULL DEFAULT 'Otros',
          \`monto_usd\` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
          \`metodo_pago\` VARCHAR(80) DEFAULT 'Efectivo Divisas',
          \`almacen_uuid\` VARCHAR(36) DEFAULT NULL,
          \`almacen_nombre\` VARCHAR(150) DEFAULT '',
          \`fecha\` VARCHAR(50) DEFAULT NULL,
          \`estado\` VARCHAR(30) NOT NULL DEFAULT 'pagado',
          \`es_recurrente\` TINYINT(1) NOT NULL DEFAULT 0,
          \`frecuencia\` VARCHAR(30) DEFAULT NULL,
          \`fecha_vencimiento\` VARCHAR(50) DEFAULT NULL,
          \`comprobante_nombre\` VARCHAR(200) DEFAULT NULL,
          \`comprobante_tipo\` VARCHAR(80) DEFAULT NULL,
          \`comprobante_data\` LONGTEXT DEFAULT NULL,
          \`notas\` TEXT DEFAULT NULL,
          \`eliminado\` TINYINT(1) NOT NULL DEFAULT 0,
          \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          \`updated_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY \`uq_gastosoperativos_cuenta_uuid\` (\`cuenta_id\`, \`uuid\`),
          INDEX \`idx_gastosoperativos_cuenta\` (\`cuenta_id\`),
          INDEX \`idx_gastosoperativos_estado\` (\`cuenta_id\`, \`estado\`),
          INDEX \`idx_gastosoperativos_vencimiento\` (\`cuenta_id\`, \`fecha_vencimiento\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `
    }
  ];

  for (const tbl of warehouseTableDDLs) {
    try {
      await pool.query(tbl.sql);
      reports.push(`${tbl.name}: tabla verificada`);
    } catch (e) {
      reports.push(`${tbl.name} error: ${e.message}`);
    }
  }

  // Asegurar columnas nuevas en UsuariosLocal ya existentes
  await ensureCol('UsuariosLocal', 'gana_comision', 'TINYINT(1) NOT NULL DEFAULT 0');
  await ensureCol('UsuariosLocal', 'porcentaje_comision', 'DECIMAL(5,2) NOT NULL DEFAULT 0.00');

  // 5. Si la tabla Cuenta está vacía, insertar cuenta Administrador inicial
  try {
    const [existing] = await pool.query('SELECT COUNT(*) as count FROM `Cuenta`');
    if (existing[0]?.count === 0) {
      const defaultHash = '$2b$10$oI49RGjSF5uTWm/U1vB0UOVnXMC.tIhs6I3HYAJRavov1iku1AbNm';
      await pool.query(`
        INSERT INTO \`Cuenta\` (id, IDCuenta, uuid, Nombre, email, Clave, password_hash, Moneda, Tipo, Fecha)
        VALUES (1, 1, 'a1b2c3d4-e5f6-7890-abcd-ef1234567890', 'Administrador', 'admin@optimus360.com', 'admin123', ?, 'USD', 'Administrador', CURDATE())
        ON DUPLICATE KEY UPDATE id=id
      `, [defaultHash]);
      reports.push('Cuenta admin inicial creada');
    }
  } catch (e) {
    reports.push(`Admin insert error: ${e.message}`);
  }

  return reports;
}
