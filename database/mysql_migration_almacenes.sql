-- =============================================================================
-- MIGRACIÓN MULTI-ALMACÉN Y TRASLADOS DE INVENTARIO — OPTIMUS360
-- =============================================================================
-- Crea de forma idempotente (sin afectar datos existentes) las 4 tablas:
--   1. Almacenes         (locales, sucursales, depósitos por cuenta_id)
--   2. InventarioAlmacen (stock y mínimo por producto + almacén)
--   3. Traslados         (cabecera de guías de traslado entre almacenes)
--   4. TrasladoDetalles  (ítems incluidos en cada traslado)
-- =============================================================================

CREATE TABLE IF NOT EXISTS `Almacenes` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `cuenta_id` INT NOT NULL DEFAULT 1,
  `uuid` VARCHAR(36) NOT NULL,
  `codigo` VARCHAR(30) DEFAULT NULL,
  `nombre` VARCHAR(150) NOT NULL,
  `tipo` VARCHAR(30) NOT NULL DEFAULT 'sucursal',
  `direccion` VARCHAR(255) DEFAULT '',
  `telefono` VARCHAR(50) DEFAULT '',
  `responsable` VARCHAR(150) DEFAULT '',
  `notas` TEXT DEFAULT NULL,
  `es_principal` TINYINT(1) NOT NULL DEFAULT 0,
  `activo` TINYINT(1) NOT NULL DEFAULT 1,
  `fecha_creacion` VARCHAR(50) DEFAULT NULL,
  `eliminado` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY `uq_almacenes_cuenta_uuid` (`cuenta_id`, `uuid`),
  INDEX `idx_almacenes_cuenta` (`cuenta_id`),
  INDEX `idx_almacenes_cuenta_updated` (`cuenta_id`, `updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `InventarioAlmacen` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `cuenta_id` INT NOT NULL DEFAULT 1,
  `uuid` VARCHAR(36) NOT NULL,
  `almacen_uuid` VARCHAR(36) NOT NULL,
  `producto_uuid` VARCHAR(36) NOT NULL,
  `cantidad` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `minimo` DECIMAL(12,2) NOT NULL DEFAULT 5.00,
  `maximo` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `eliminado` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY `uq_inventarioalmacen_cuenta_uuid` (`cuenta_id`, `uuid`),
  UNIQUE KEY `uq_inventarioalmacen_pair` (`cuenta_id`, `almacen_uuid`, `producto_uuid`),
  INDEX `idx_inventarioalmacen_cuenta` (`cuenta_id`),
  INDEX `idx_inventarioalmacen_producto` (`cuenta_id`, `producto_uuid`),
  INDEX `idx_inventarioalmacen_cuenta_updated` (`cuenta_id`, `updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `Traslados` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `cuenta_id` INT NOT NULL DEFAULT 1,
  `uuid` VARCHAR(36) NOT NULL,
  `codigo` VARCHAR(30) NOT NULL,
  `fecha` VARCHAR(50) DEFAULT NULL,
  `almacen_origen_uuid` VARCHAR(36) NOT NULL,
  `almacen_origen_nombre` VARCHAR(150) DEFAULT '',
  `almacen_destino_uuid` VARCHAR(36) NOT NULL,
  `almacen_destino_nombre` VARCHAR(150) DEFAULT '',
  `estado` VARCHAR(30) NOT NULL DEFAULT 'completado',
  `responsable` VARCHAR(150) DEFAULT '',
  `observacion` TEXT DEFAULT NULL,
  `total_unidades` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `valor_costo_usd` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `valor_venta_usd` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `fecha_recepcion` VARCHAR(50) DEFAULT NULL,
  `fecha_anulacion` VARCHAR(50) DEFAULT NULL,
  `eliminado` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY `uq_traslados_cuenta_uuid` (`cuenta_id`, `uuid`),
  INDEX `idx_traslados_cuenta` (`cuenta_id`),
  INDEX `idx_traslados_estado` (`cuenta_id`, `estado`),
  INDEX `idx_traslados_cuenta_updated` (`cuenta_id`, `updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `TrasladoDetalles` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `cuenta_id` INT NOT NULL DEFAULT 1,
  `uuid` VARCHAR(36) NOT NULL,
  `traslado_uuid` VARCHAR(36) NOT NULL,
  `producto_uuid` VARCHAR(36) DEFAULT NULL,
  `producto_nombre` VARCHAR(200) NOT NULL,
  `categoria` VARCHAR(100) DEFAULT 'General',
  `cantidad` DECIMAL(12,2) NOT NULL DEFAULT 1.00,
  `costo_unitario` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `precio_unitario` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `eliminado` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY `uq_trasladodetalles_cuenta_uuid` (`cuenta_id`, `uuid`),
  INDEX `idx_trasladodetalles_cuenta` (`cuenta_id`),
  INDEX `idx_trasladodetalles_traslado` (`cuenta_id`, `traslado_uuid`),
  INDEX `idx_trasladodetalles_cuenta_updated` (`cuenta_id`, `updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
