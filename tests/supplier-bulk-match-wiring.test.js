import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const readSource = async (relativePath) =>
  readFile(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8');

test('el lector devuelve todos los resultados, no solo el primero de la pagina', async () => {
  const source = await readSource('../electron-main.cjs');
  assert.match(source, /var offeredCandidates = candidates\.slice\(0, 8\)\.map/);
  assert.match(source, /candidates: offeredCandidates,/);
});

test('el lector no manda el texto entero de la pagina en cada candidato', async () => {
  const source = await readSource('../electron-main.cjs');
  const start = source.indexOf('var offeredCandidates');
  const block = source.slice(start, source.indexOf('};', source.indexOf('candidates: offeredCandidates')));
  assert.doesNotMatch(block, /text: entry\.candidate\.text/, 'el campo text es la pagina completa');
});

test('la vista vuelve a elegir prefiriendo la unidad en los dos caminos', async () => {
  const source = await readSource('../src/views/BulkEditorView.jsx');
  assert.match(source, /import \{ pickBestSupplierCandidate \} from '\.\.\/utils\/supplierBulkMatch'/);
  assert.match(source, /const preferUnitOverBulk = \(result, \{/);

  const calls = source.match(/preferUnitOverBulk\(rawResult, \{/g) || [];
  assert.equal(calls.length, 2, 'se aplica tanto al detectar enlaces como al chequear un grupo');
});

test('al chequear un grupo ya enlazado se pasa el id, que manda sobre el nombre', async () => {
  const source = await readSource('../src/views/BulkEditorView.jsx');
  // \r?\n: en Windows git hace checkout con CRLF (core.autocrlf) y un '\n' literal no matchea.
  const start = source.search(/preferUnitOverBulk\(rawResult, \{\r?\n {8}expectedTitle/);
  assert.ok(start > 0, 'tiene que existir la llamada del chequeo por grupo');
  assert.match(source.slice(start, start + 300), /expectedId: group\.casaAlbertoId/);
});

test('no se marca como cargado si el inventario todavia no llego', async () => {
  const source = await readSource('../src/views/BulkEditorView.jsx');
  const start = source.indexOf('const supplierSuggestionsLoadedRef');
  const block = source.slice(start, start + 900);
  const guard = block.indexOf('if (sandboxInventory.length === 0) return;');
  const marca = block.indexOf('supplierSuggestionsLoadedRef.current = true;');
  assert.ok(guard > 0, 'tiene que cortar cuando no hay inventario');
  assert.ok(
    guard < marca,
    'el corte va ANTES de marcar como cargado, si no nunca reintenta y la lista queda vacia',
  );
});

test('las sugerencias que esperan OK no se cuentan como errores', async () => {
  const source = await readSource('../src/views/BulkEditorView.jsx');
  assert.match(source, /summary\.pendingReview \+= 1;/);
  assert.match(source, /esperando tu OK/);
});

test('el aviso de variacion del proveedor sale formateado, no crudo', async () => {
  // Se veia "Proveedor 6.470588235294119" en pantalla: el numero iba directo al
  // JSX sin pasar por formatDiffPercent, que es el que deja "+6,47%".
  const source = await readSource('../src/views/BulkEditorView.jsx');
  // El resumen muestra la variación junto al precio en el campo helper.
  const summary = source.slice(source.indexOf('const renderSupplierPriceSummary ='), source.indexOf('const renderSupplierPriceControls ='));
  assert.match(summary, /label: 'Proveedor',\s*value: [^\r\n]+,\s*helper: formatChange\(group\.previousSupplierPrice, math\.supplierPrice\)/);
  assert.match(summary, /const diff = calculateDiffPercent\(previous, current\);\s*return diff == null \? '' : formatDiffPercent\(diff\);/);
  assert.match(summary, />\{item\.helper\}<\/p>/);
  assert.doesNotMatch(source, /Proveedor \{priceDeltaLabel\}/);
});
