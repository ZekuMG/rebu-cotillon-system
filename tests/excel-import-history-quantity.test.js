import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from '@babel/parser';
import { createClient } from '@supabase/supabase-js';
import { getExcelImportAppliedQuantity, recoverExcelImportQuantityFromLogs } from '../src/utils/excelImportCorrections.js';
import { recordExcelImportApplication } from '../src/utils/productLifecycle.js';

const source = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const ast = parse(source, { sourceType: 'module', plugins: ['jsx'] });
const app = ast.program.body.find((node) => node.type === 'ExportDefaultDeclaration').declaration;
const declaration = app.body.body.flatMap((node) => node.declarations || [])
  .find((node) => node.id.name === 'resolveExcelImportAppliedQuantity');
const callback = source.slice(declaration.init.start, declaration.init.end);
const signature = 'excel-v1:compra:2';
const now = new Date().toISOString();
const product = { id: 71, stock: 5, supplierLinks: recordExcelImportApplication({}, { signature }, now) };
const creationLog = { id: 10, action: 'Alta de Producto', created_at: now,
  details: { id: 71, source: 'excel_import', stock: 1 } };

const fixture = ({ cached = false, fail = false } = {}) => {
  const queries = [];
  const client = createClient('https://rebu-fixture.invalid', 'fixture-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, options) => {
      const url = new URL(typeof input === 'string' ? input : input.url);
      assert.equal(url.hostname, 'rebu-fixture.invalid');
      assert.equal(options.method, 'GET', 'La recuperacion del historial es solo lectura');
      queries.push(Object.fromEntries(url.searchParams));
      return new Response(JSON.stringify(fail ? { message: 'Sin conexion', code: 'FIXTURE' }
        : url.searchParams.get('action') === 'eq.Alta de Producto' ? [creationLog] : []), {
        status: fail ? 503 : 200, headers: { 'Content-Type': 'application/json' },
      });
    } },
  });
  const deps = {
    currentUserRef: { current: {} }, hasPermission: () => true, inventory: [product],
    dailyLogs: cached ? [creationLog] : [], historyLogs: [], isLocalDemoMode: () => false,
    getLocalDemoStore: () => ({ logs: [] }), supabase: client, CLOUD_SELECTS: { logs: 'id,created_at,action,details' },
    getExcelImportAppliedQuantity, recoverExcelImportQuantityFromLogs,
  };
  const resolve = new Function(...Object.keys(deps), `return (${callback});`)(...Object.values(deps));
  return { queries, resolve };
};

test('recupera la cantidad original en cache sin leer ni escribir la nube', async () => {
  const state = fixture({ cached: true });
  assert.equal(await state.resolve(71, signature), 1);
  assert.equal(state.queries.length, 0);
});

test('consulta el historial del producto con filtros JSON y recupera su alta antigua', async () => {
  const state = fixture();
  assert.equal(await state.resolve(71, signature), 1);
  assert.equal(state.queries.length, 2);
  assert.equal(state.queries[0].details, 'cs.{"id":71,"source":"excel_import"}');
  assert.equal(state.queries[1].details, 'cs.{"items":[{"id":71}]}');
  assert.equal(state.queries[0].limit, '20');
});

test('un fallo del historial no convierte el stock actual en cantidad de la compra', async () => {
  const state = fixture({ fail: true });
  await assert.rejects(state.resolve(71, signature));
  assert.equal(product.stock, 5);
});
