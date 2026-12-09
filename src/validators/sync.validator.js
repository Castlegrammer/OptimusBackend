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
  exento_iva: booleanFlag(0).optional(),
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
  total_usd: numericField(0).optional(),
  total_bs: numericField(0).optional(),
  tasa_bcv: numericField(0).optional(),
  inicial: numericField(0).optional(),
  metodo_pago: nullableString().optional(),
  almacen_uuid: nullableString().optional(),
  almacen_nombre: safeString('').optional(),
  vendedor_uuid: nullableString().optional(),
  vendedor_nombre: safeString('').optional(),
  concepto: safeString('').optional(),
  subtotal: numericField(0).optional(),
  iva_monto: numericField(0).optional(),
  igtf_monto: numericField(0).optional(),
  iva_pct: numericField(0).optional(),
  igtf_pct: numericField(0).optional(),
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
  total_usd: numericField(0).optional(),
  total_bs: numericField(0).optional(),
  tasa_bcv: numericField(0).optional(),
  inicial: numericField(0).optional(),
  almacen_uuid: nullableString().optional(),
  almacen_nombre: safeString('').optional(),
  concepto: safeString('').optional(),
  eliminado: booleanFlag(0).optional(),
  updated_at: nullableString().optional()
});

// 8. Compra Detalle
export const syncCompraDetalleSchema = z.object({
  uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID del detalle de compra es requerido'),
  compra_uuid: safeString('').optional(),
  compra_id: nullableString().optional(),
  id_compra: nullableString().optional(),
  producto_uuid: nullableString().optional(),
  producto: safeString('').optional(),
  nombre: safeString('').optional(),
  cantidad: numericField(1),
  precio: numericField(0).optional(),
  costo: numericField(0).optional(),
  total: numericField(0).optional(),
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

// 11. Almacenes
export const syncAlmacenSchema = z.object({
  uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID del almacén es requerido'),
  codigo: safeString('').optional(),
  nombre: safeString('').transform((v) => v.trim()),
  tipo: safeString('sucursal').optional(),
  direccion: safeString('').optional(),
  telefono: safeString('').optional(),
  responsable: safeString('').optional(),
  notas: safeString('').optional(),
  es_principal: booleanFlag(0).optional(),
  activo: booleanFlag(1).optional(),
  fecha_creacion: safeString('').optional(),
  eliminado: booleanFlag(0).optional(),
  updated_at: nullableString().optional()
});

// 12. Inventario por Almacén
export const syncInventarioAlmacenSchema = z.object({
  uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID del registro de inventario es requerido'),
  almacen_uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID del almacén es requerido'),
  producto_uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID del producto es requerido'),
  cantidad: numericField(0),
  minimo: numericField(5).optional(),
  maximo: numericField(0).optional(),
  eliminado: booleanFlag(0).optional(),
  updated_at: nullableString().optional()
});

// 13. Traslados
export const syncTrasladoSchema = z.object({
  uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID del traslado es requerido'),
  codigo: safeString('').optional(),
  fecha: safeString('').optional(),
  almacen_origen_uuid: safeString('').refine((v) => v.trim().length > 0, 'El almacén origen es requerido'),
  almacen_origen_nombre: safeString('').optional(),
  almacen_destino_uuid: safeString('').refine((v) => v.trim().length > 0, 'El almacén destino es requerido'),
  almacen_destino_nombre: safeString('').optional(),
  estado: safeString('completado').optional(),
  responsable: safeString('').optional(),
  observacion: safeString('').optional(),
  total_unidades: numericField(0).optional(),
  valor_costo_usd: numericField(0).optional(),
  valor_venta_usd: numericField(0).optional(),
  fecha_recepcion: nullableString().optional(),
  fecha_anulacion: nullableString().optional(),
  eliminado: booleanFlag(0).optional(),
  updated_at: nullableString().optional()
});

// 14. Traslado Detalles
export const syncTrasladoDetalleSchema = z.object({
  uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID del detalle de traslado es requerido'),
  traslado_uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID del traslado es requerido'),
  producto_uuid: nullableString().optional(),
  producto_nombre: safeString('Producto'),
  categoria: safeString('General').optional(),
  cantidad: numericField(1),
  costo_unitario: numericField(0).optional(),
  precio_unitario: numericField(0).optional(),
  eliminado: booleanFlag(0).optional(),
  updated_at: nullableString().optional()
});

// 15. Ajustes de Inventario (Kardex: stock inicial, ajustes manuales, mermas)
export const syncAjusteInventarioSchema = z.object({
  uuid: safeString('').refine((v) => v.trim().length > 0, 'El UUID del ajuste es requerido'),
  codigo: safeString('').optional(),
  fecha: safeString('').optional(),
  almacen_uuid: nullableString().optional(),
  almacen_nombre: safeString('Principal').optional(),
  producto_uuid: nullableString().optional(),
  producto_nombre: safeString('Producto').optional(),
  tipo: safeString('ajuste_manual').optional(),
  cantidad_anterior: numericField(0).optional(),
  cantidad_nueva: numericField(0).optional(),
  diferencia: numericField(0).optional(),
  motivo: safeString('').optional(),
  responsable: safeString('').optional(),
  costo_unitario: numericField(0).optional(),
  impacto_costo_usd: numericField(0).optional(),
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
  pagos_proveedores: z.array(syncPagoProveedorSchema).default([]),
  almacenes: z.array(syncAlmacenSchema).default([]),
  inventario_almacen: z.array(syncInventarioAlmacenSchema).default([]),
  traslados: z.array(syncTrasladoSchema).default([]),
  traslado_detalles: z.array(syncTrasladoDetalleSchema).default([]),
  ajustes_inventario: z.array(syncAjusteInventarioSchema).default([])
});

// Query params de Pull Sync
export const pullSyncQuerySchema = z.object({
  since: z.string().default('1970-01-01T00:00:00.000Z').optional()
});
