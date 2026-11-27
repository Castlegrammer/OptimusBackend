/**
 * Prueba E2E de Aislamiento Multi-Usuario (Multi-Tenant) para Optimus360 API.
 *
 * Uso:
 *   node scripts/test-multitenant-e2e.mjs
 *   API_BASE_URL=https://api.52.202.150.69.sslip.io/api/v1 node scripts/test-multitenant-e2e.mjs
 */

import crypto from 'crypto';

const BASE_URL = (process.env.API_BASE_URL || 'https://api.52.202.150.69.sslip.io/api/v1').replace(/\/$/, '');

async function apiFetch(path, { method = 'GET', token = null, body = null } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, ok: res.ok, json };
}

function assert(cond, msg) {
  if (!cond) {
    console.error(`❌ FALLÓ: ${msg}`);
    process.exit(1);
  }
  console.log(`✅ OK: ${msg}`);
}

async function run() {
  console.log(`\n🔍 Ejecutando prueba E2E multi-tenant contra: ${BASE_URL}\n`);

  const ts = Date.now();
  const userAEmail = `tenant_a_${ts}@test-optimus360.local`;
  const userBEmail = `tenant_b_${ts}@test-optimus360.local`;
  const sharedProdUuid = crypto.randomUUID();
  const sharedCliUuid = crypto.randomUUID();

  // 1. Registrar Usuario A
  const regA = await apiFetch('/auth/register', {
    method: 'POST',
    body: { nombre: 'Tenant A', email: userAEmail, password: 'Password123!' }
  });
  assert(regA.status === 201 && regA.json?.token, `Registro Usuario A (id=${regA.json?.user?.id})`);
  const tokenA = regA.json.token;

  // 2. Usuario A hace POST /sync/push con 1 producto y 1 cliente
  const pushA = await apiFetch('/sync/push', {
    method: 'POST',
    token: tokenA,
    body: {
      dispositivo_id: 'e2e-test-a',
      productos: [
        {
          uuid: sharedProdUuid,
          nombre: 'Producto Secreto A',
          precio: 25.5,
          costo: 12,
          cantidad: 10,
          eliminado: 0
        }
      ],
      clientes: [
        {
          uuid: sharedCliUuid,
          nombre: 'Cliente Secreto A',
          telefono: '0414-0000001',
          eliminado: 0
        }
      ]
    }
  });
  assert(pushA.ok && pushA.json?.success, `POST /sync/push Usuario A (procesados=${pushA.json?.total_procesados})`);

  // 3. Registrar Usuario B (cuenta nueva vacía)
  const regB = await apiFetch('/auth/register', {
    method: 'POST',
    body: { nombre: 'Tenant B', email: userBEmail, password: 'Password123!' }
  });
  assert(regB.status === 201 && regB.json?.token, `Registro Usuario B (id=${regB.json?.user?.id})`);
  const tokenB = regB.json.token;

  // 4. Usuario B hace GET /sync/pull -> debe recibir 0 registros en TODAS las tablas
  const pullB = await apiFetch('/sync/pull', { token: tokenB });
  assert(pullB.ok && pullB.json?.success, 'GET /sync/pull Usuario B respondió 200');
  const dataB = pullB.json.data || {};
  for (const key of [
    'categorias',
    'clientes',
    'proveedores',
    'productos',
    'ventas',
    'venta_detalles',
    'compras',
    'compra_detalles',
    'abonos_clientes',
    'pagos_proveedores'
  ]) {
    const len = Array.isArray(dataB[key]) ? dataB[key].length : -1;
    assert(len === 0, `Usuario B recibe 0 en ${key} (recibido: ${len})`);
  }

  // 5. Usuario B intenta sobrescribir el producto de Usuario A usando el mismo UUID
  const pushB = await apiFetch('/sync/push', {
    method: 'POST',
    token: tokenB,
    body: {
      dispositivo_id: 'e2e-test-b',
      productos: [
        {
          uuid: sharedProdUuid,
          nombre: 'Producto Propio B (mismo UUID)',
          precio: 99.99,
          costo: 50,
          cantidad: 5,
          eliminado: 0
        }
      ]
    }
  });
  assert(pushB.ok && pushB.json?.success, 'POST /sync/push Usuario B con mismo UUID no colisiona');

  // 6. Usuario A hace GET /sync/pull -> sigue recibiendo SOLO sus propios registros intactos
  const pullA = await apiFetch('/sync/pull', { token: tokenA });
  assert(pullA.ok && pullA.json?.success, 'GET /sync/pull Usuario A respondió 200');
  const dataA = pullA.json.data || {};
  assert(dataA.productos?.length === 1, `Usuario A tiene exactamente 1 producto (recibido: ${dataA.productos?.length})`);
  assert(dataA.productos[0]?.nombre === 'Producto Secreto A', `Producto de Usuario A intacto (${dataA.productos[0]?.nombre})`);
  assert(dataA.clientes?.length === 1, `Usuario A tiene exactamente 1 cliente (recibido: ${dataA.clientes?.length})`);
  assert(dataA.clientes[0]?.nombre === 'Cliente Secreto A', `Cliente de Usuario A intacto (${dataA.clientes[0]?.nombre})`);

  // 7. Verificar endpoints CRUD del panel Web para Usuario B
  for (const endpoint of ['/productos', '/clientes', '/proveedores', '/categorias', '/ventas', '/compras']) {
    const resCrud = await apiFetch(endpoint, { token: tokenB });
    assert(resCrud.ok, `GET ${endpoint} Usuario B respondió 200`);
    const list = resCrud.json?.data || [];
    if (endpoint === '/productos') {
      assert(list.length === 1 && list[0].nombre === 'Producto Propio B (mismo UUID)', `CRUD /productos Usuario B solo ve su propio producto`);
    } else {
      assert(list.length === 0, `CRUD ${endpoint} Usuario B recibe 0 registros (recibido: ${list.length})`);
    }
  }

  console.log('\n🎉 TODAS LAS PRUEBAS E2E DE AISLAMIENTO MULTI-TENANT PASARON CORRECTAMENTE.\n');
}

run().catch((err) => {
  console.error('Error ejecutando prueba E2E:', err);
  process.exit(1);
});
