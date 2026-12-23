import test from 'node:test';
import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import {
  MAX_SALE_BYTES, canDocumentSale, decodeSaleFile, saleDocumentationError, validateSaleFiles,
} from '../src/utils/saleDocumentation.js';

test('documentación disponible para ventas reales, incluidas las anuladas en modo lectura', () => {
  assert.ok(canDocumentSale({ id: 37 }));
  assert.ok(canDocumentSale({ id: '37', status: 'voided' }));
  for (const sale of [null, {}, { id: 'log-37' }, { id: 37, isHistoric: true }, { id: 37, status: 'deleted' }]) {
    assert.equal(canDocumentSale(sale), false);
  }
});

const invoice = new File(['%PDF-1.7\n%%EOF'], 'Factura número 1.PDF', { type: 'application/pdf' });

test('un conflicto de revisión conserva el aviso de otra caja con ambas versiones de la RPC', () => {
  for (const code of ['PT409', '40001']) {
    assert.match(saleDocumentationError({ code }, 'Error de conexión'), /Otra caja.*volvé a abrir/);
  }
});

test('los límites incluyen lo ya guardado y se puede completar el cupo exacto', async () => {
  const kept = [{ size: MAX_SALE_BYTES - invoice.size }];
  await validateSaleFiles(kept, [invoice]);
  await assert.rejects(validateSaleFiles(kept, [invoice, invoice]), /8 MB/);
  await assert.rejects(validateSaleFiles(Array(5).fill(invoice), [invoice]), /5 archivos/);
});

test('rechaza archivos vacíos, nombres inseguros, extensiones o tipos incorrectos', async () => {
  for (const file of [
    new File([], 'vacío.pdf'), new File([invoice], 'recibo.html'), new File([invoice], '../recibo.pdf'),
    new File([invoice], 'foto.jpg'), new File([invoice], 'factura.pdf', { type: 'image/png' }),
    new File(['RIFF1234FAKE'], 'foto.webp'), new File([invoice], 'foto\u202Eexe.pdf'),
  ]) {
    await assert.rejects(validateSaleFiles([], [invoice, file]));
  }
});

test('descarga PDF e imágenes con el tipo y los bytes originales y descarta contenido incompleto', async () => {
  for (const [ext, signature, mime] of [
    ['pdf', '255044462d', 'application/pdf'], ['jpg', 'ffd8ff', 'image/jpeg'],
    ['jpeg', 'ffd8ff', 'image/jpeg'], ['png', '89504e470d0a1a0a', 'image/png'],
    ['webp', '524946460000000057454250', 'image/webp'],
  ]) {
    const bytes = Buffer.from(signature, 'hex');
    const file = new File([bytes], `comprobante.${ext}`);
    await validateSaleFiles([], [file]);
    const result = decodeSaleFile(file, bytes.toString('base64'));
    assert.equal(result.type, mime);
    assert.deepEqual(Buffer.from(await result.arrayBuffer()), bytes);
    assert.throws(() => decodeSaleFile(file, 'YQ=='), /incompleta/);
  }
});
