import { z } from 'zod';

// Helper para aceptar strings tolerando null, undefined o números desde SQLite/B4A
const safeString = (defaultValue = '') =>
  z.preprocess((val) => {
    if (val === undefined || val === null) return defaultValue;
    return String(val);
  }, z.string());

const nullableString = () =>
  z.preprocess((val) => {
    if (val === undefined || val === null || val === '') return null;
    return String(val);
  }, z.string().nullable());

// Helper para aceptar números tanto en string como en formato numérico nativo
const numericField = (defaultValue = 0) =>
  z.preprocess((val) => {
    if (val === undefined || val === null || val === '') return defaultValue;
    const num = Number(val);
    return isNaN(num) ? defaultValue : num;
  }, z.number());

const booleanFlag = (defaultValue = 0) =>
  z.preprocess((val) => {
    if (val === undefined || val === null) return defaultValue;
    if (typeof val === 'string') {
      const v = val.trim().toUpperCase();
      if (v === 'SI' || v === '1' || v === 'TRUE') return 1;
      return 0;
    }
    return val ? 1 : 0;
  }, z.number().int());

// 1. Categoría
export const syncCategoriaSchema = z.object({
  uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID de la categoría es requerido'),
  nombre: safeString('').transform((v) => v.trim()),
  eliminado: booleanFlag(0).optional(),
  updated_at: nullableString().optional()
});

// 2. Cliente
export const syncClienteSchema = z.object({
  uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID del cliente es requerido'),
  nombre: safeString('').transform((v) => v.trim()),
  responsable: safeString('').transform((v) => v.trim()).optional(),
  direccion: safeString('').transform((v) => v.trim()).optional(),
  telefono: safeString('').transform((v) => v.trim()).optional(),
  zona: safeString('').transform((v) => v.trim()).optional(),
  fecha_creacion: safeString('').optional(),
  eliminado: booleanFlag(0).optional(),
  updated_at: nullableString().optional()
});

// 3. Proveedor
export const syncProveedorSchema = z.object({
  uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID del proveedor es requerido'),
  nombre: safeString('').transform((v) => v.trim()),
  responsable: safeString('').transform((v) => v.trim()).optional(),
  direccion: safeString('').transform((v) => v.trim()).optional(),
  telefono: safeString('').transform((v) => v.trim()).optional(),
  zona: safeString('').transform((v) => v.trim()).optional(),
  fecha_creacion: safeString('').optional(),
  eliminado: booleanFlag(0).optional(),
  updated_at: nullableString().optional()
});

// 4. Producto
export const syncProductoSchema = z.object({
  uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID del producto es requerido'),
  nombre: safeString('').transform((v) => v.trim()),
  descripcion: safeString('').optional(),
  categoria: safeString('').optional(),
  categoria_uuid: nullableString().optional(),
  proveedor: safeString('').optional(),
  proveedor_uuid: nullableString().optional(),
  marca: safeString('').optional(),
  tamano: safeString('').optional(),
  color: safeString('').optional(),
  cantidad: numericField(0).optional(),
  costo: numericField(0).optional(),
  precio: numericField(0).optional(),
  unidad: safeString('Unidad').optional(),
  maximo: numericField(0).optional(),
  minimo: numericField(0).optional(),
  fecha_vencimiento: safeString('').optional(),
  foto: nullableString().optional(),
  eliminado: booleanFlag(0).optional(),
  updated_at: nullableString().optional()
});

// 5. Venta
export const syncVentaSchema = z.object({
  uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID de la venta es requerido'),
  cliente: safeString('').optional(),
  cliente_uuid: nullableString().optional(),
  fecha: safeString(''),
  total: numericField(0),
  inicial: numericField(0).optional(),
  eliminado: booleanFlag(0).optional(),
  updated_at: nullableString().optional()
});

// 6. Venta Detalle
export const syncVentaDetalleSchema = z.object({
  uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID del detalle es requerido'),
  venta_uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID de la venta asociada es requerido'),
  producto_uuid: nullableString().optional(),
  producto: safeString('Producto'),
  cantidad: numericField(1),
  precio: numericField(0),
  total: numericField(0),
  fecha: safeString('').optional(),
  eliminado: booleanFlag(0).optional(),
  updated_at: nullableString().optional()
});

// 7. Compra
export const syncCompraSchema = z.object({
  uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID de la compra es requerido'),
  proveedor: safeString('').optional(),
  proveedor_uuid: nullableString().optional(),
  fecha: safeString(''),
  total: numericField(0),
  inicial: numericField(0).optional(),
  eliminado: booleanFlag(0).optional(),
  updated_at: nullableString().optional()
});

// 8. Compra Detalle
export const syncCompraDetalleSchema = z.object({
  uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID del detalle de compra es requerido'),
  compra_uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID de la compra asociada es requerido'),
  producto_uuid: nullableString().optional(),
  producto: safeString('Producto'),
  cantidad: numericField(1),
  precio: numericField(0),
  total: numericField(0),
  fecha: safeString('').optional(),
  eliminado: booleanFlag(0).optional(),
  updated_at: nullableString().optional()
});

// 9. Abonos Clientes
export const syncAbonoClienteSchema = z.object({
  uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID del abono es requerido'),
  cliente: safeString('').optional(),
  cliente_uuid: nullableString().optional(),
  fecha: safeString(''),
  monto: numericField(0),
  eliminado: booleanFlag(0).optional(),
  updated_at: nullableString().optional()
});

// 10. Pagos Proveedores
export const syncPagoProveedorSchema = z.object({
  uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID del pago es requerido'),
  proveedor: safeString('').optional(),
  proveedor_uuid: nullableString().optional(),
  fecha: safeString(''),
  monto: numericField(0),
  eliminado: booleanFlag(0).optional(),
  updated_at: nullableString().optional()
});

// Payload completo de Push Sync
export const pushSyncPayloadSchema = z.object({
  dispositivo_id: safeString('android-app').optional(),
  categorias: z.array(syncCategoriaSchema).default([]),
  clientes: z.array(syncClienteSchema).default([]),
  proveedores: z.array(syncProveedorSchema).default([]),
  productos: z.array(syncProductoSchema).default([]),
  ventas: z.array(syncVentaSchema).default([]),
  venta_detalles: z.array(syncVentaDetalleSchema).default([]),
  compras: z.array(syncCompraSchema).default([]),
  compra_detalles: z.array(syncCompraDetalleSchema).default([]),
  abonos_clientes: z.array(syncAbonoClienteSchema).default([]),
  pagos_proveedores: z.array(syncPagoProveedorSchema).default([])
});

// Query params de Pull Sync
export const pullSyncQuerySchema = z.object({
  since: z.string().default('1970-01-01T00:00:00.000Z').optional()
});
