-- =============================================================================
-- MIGRACIÓN URGENTE DE AISLAMIENTO MULTI-USUARIO (MULTI-TENANT) — OPTIMUS360
-- =============================================================================
-- Tablas reales en producción (PascalCase):
--   Categorias, Clientes, Proveedores, Productos, Ventas, VentaDetalles,
--   Compras, CompraDetalles, AbonosClientes, PagosAProveedores
--
-- Qué hace este script de forma segura e idempotente (sin pérdida de datos):
--   1. Asegura que todas las tablas tengan columna `cuenta_id`, `uuid`, `updated_at`.
--   2. Asigna registros históricos con cuenta_id NULL o 0 al dueño original (id = 1).
--   3. Asigna UUIDs a registros históricos que no tengan uuid.
--   4. Cambia `cuenta_id` a INT NOT NULL DEFAULT 1.
--   5. Elimina índices UNIQUE(uuid) globales si existen y crea UNIQUE(cuenta_id, uuid)
--      e índices de rendimiento en (cuenta_id) y (cuenta_id, updated_at).
-- =============================================================================

DELIMITER $$

DROP PROCEDURE IF EXISTS EnsureTenantTable $$
CREATE PROCEDURE EnsureTenantTable(IN tblName VARCHAR(64))
BEGIN
    DECLARE tblExists INT DEFAULT 0;
    DECLARE colCuenta INT DEFAULT 0;
    DECLARE colUuid INT DEFAULT 0;
    DECLARE colUpdated INT DEFAULT 0;
    DECLARE idxCuenta INT DEFAULT 0;
    DECLARE idxCuentaUpdated INT DEFAULT 0;
    DECLARE idxUniqueTenantUuid INT DEFAULT 0;
    DECLARE singleUuidIdx VARCHAR(64) DEFAULT NULL;

    -- Verificar si la tabla existe en la BD actual
    SELECT COUNT(*) INTO tblExists
    FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tblName;

    IF tblExists > 0 THEN
        -- 1. Asegurar columna cuenta_id
        SELECT COUNT(*) INTO colCuenta
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tblName AND COLUMN_NAME = 'cuenta_id';

        IF colCuenta = 0 THEN
            SET @sql = CONCAT('ALTER TABLE `', tblName, '` ADD COLUMN `cuenta_id` INT NOT NULL DEFAULT 1');
            PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
        END IF;

        -- Asignar registros históricos sin dueño al usuario principal (cuenta_id = 1)
        SET @sql = CONCAT('UPDATE `', tblName, '` SET `cuenta_id` = 1 WHERE `cuenta_id` IS NULL OR `cuenta_id` = 0');
        PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

        -- Reforzar NOT NULL en cuenta_id
        SET @sql = CONCAT('ALTER TABLE `', tblName, '` MODIFY COLUMN `cuenta_id` INT NOT NULL DEFAULT 1');
        PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

        -- 2. Asegurar columna uuid
        SELECT COUNT(*) INTO colUuid
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tblName AND COLUMN_NAME = 'uuid';

        IF colUuid = 0 THEN
            SET @sql = CONCAT('ALTER TABLE `', tblName, '` ADD COLUMN `uuid` VARCHAR(36) NULL');
            PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
        END IF;

        SET @sql = CONCAT('UPDATE `', tblName, '` SET `uuid` = UUID() WHERE `uuid` IS NULL OR `uuid` = ''''');
        PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

        -- 3. Asegurar columna updated_at
        SELECT COUNT(*) INTO colUpdated
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tblName AND COLUMN_NAME = 'updated_at';

        IF colUpdated = 0 THEN
            SET @sql = CONCAT('ALTER TABLE `', tblName, '` ADD COLUMN `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');
            PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
        END IF;

        SET @sql = CONCAT('UPDATE `', tblName, '` SET `updated_at` = CURRENT_TIMESTAMP WHERE `updated_at` IS NULL');
        PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

        -- 4. Eliminar índice UNIQUE(uuid) global si existe (para evitar colisiones entre usuarios)
        SELECT s1.INDEX_NAME INTO singleUuidIdx
        FROM information_schema.STATISTICS s1
        WHERE s1.TABLE_SCHEMA = DATABASE()
          AND s1.TABLE_NAME = tblName
          AND s1.NON_UNIQUE = 0
          AND s1.INDEX_NAME <> 'PRIMARY'
          AND s1.COLUMN_NAME = 'uuid'
          AND (
              SELECT COUNT(*)
              FROM information_schema.STATISTICS s2
              WHERE s2.TABLE_SCHEMA = DATABASE()
                AND s2.TABLE_NAME = tblName
                AND s2.INDEX_NAME = s1.INDEX_NAME
          ) = 1
        LIMIT 1;

        IF singleUuidIdx IS NOT NULL THEN
            SET @sql = CONCAT('ALTER TABLE `', tblName, '` DROP INDEX `', singleUuidIdx, '`');
            PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
        END IF;

        -- 5. Crear índice por cuenta_id
        SELECT COUNT(*) INTO idxCuenta
        FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tblName AND INDEX_NAME = CONCAT('idx_', LOWER(tblName), '_cuenta');

        IF idxCuenta = 0 THEN
            SET @sql = CONCAT('ALTER TABLE `', tblName, '` ADD INDEX `idx_', LOWER(tblName), '_cuenta` (`cuenta_id`)');
            PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
        END IF;

        -- 6. Crear índice compuesto (cuenta_id, updated_at) para /sync/pull
        SELECT COUNT(*) INTO idxCuentaUpdated
        FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tblName AND INDEX_NAME = CONCAT('idx_', LOWER(tblName), '_cuenta_updated');

        IF idxCuentaUpdated = 0 THEN
            SET @sql = CONCAT('ALTER TABLE `', tblName, '` ADD INDEX `idx_', LOWER(tblName), '_cuenta_updated` (`cuenta_id`, `updated_at`)');
            PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
        END IF;

        -- 7. Crear UNIQUE(cuenta_id, uuid)
        SELECT COUNT(*) INTO idxUniqueTenantUuid
        FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tblName AND INDEX_NAME = CONCAT('uq_', LOWER(tblName), '_cuenta_uuid');

        IF idxUniqueTenantUuid = 0 THEN
            SET @sql = CONCAT('ALTER TABLE `', tblName, '` ADD UNIQUE KEY `uq_', LOWER(tblName), '_cuenta_uuid` (`cuenta_id`, `uuid`)');
            PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
        END IF;
    END IF;
END $$

DELIMITER ;

-- Ejecutar en todas las tablas de negocio
CALL EnsureTenantTable('Categorias');
CALL EnsureTenantTable('Clientes');
CALL EnsureTenantTable('Proveedores');
CALL EnsureTenantTable('Productos');
CALL EnsureTenantTable('Ventas');
CALL EnsureTenantTable('VentaDetalles');
CALL EnsureTenantTable('Compras');
CALL EnsureTenantTable('CompraDetalles');
CALL EnsureTenantTable('AbonosClientes');
CALL EnsureTenantTable('PagosAProveedores');

-- Limpiar procedimiento temporal
DROP PROCEDURE IF EXISTS EnsureTenantTable;
