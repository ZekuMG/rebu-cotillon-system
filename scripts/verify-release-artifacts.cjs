const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { gunzipSync } = require('node:zlib');
const assert = require('node:assert/strict');
const asar = require('@electron/asar');
const yaml = require('js-yaml');
const root = path.resolve(__dirname, '..');
const { version } = require('../package.json');
const lock = require('../package-lock.json');
assert.equal(lock.version, version);
assert.equal(lock.packages[''].version, version);
const release = path.join(root, 'release');
const update = yaml.load(fs.readFileSync(path.join(release, 'latest.yml'), 'utf8'));
assert.equal(update.version, version);
const entry = update.files[0];
assert.equal(entry.url, `cotillon-rebu-system-setup-${version}.exe`);
assert.equal(update.path, entry.url);
const installer = path.join(release, entry.url);
const bytes = fs.readFileSync(installer);
const hash = crypto.createHash('sha512').update(bytes).digest('base64');
assert.equal(hash, entry.sha512);
assert.equal(hash, update.sha512);
assert.equal(bytes.length, entry.size);
const blockmap = fs.readFileSync(`${installer}.blockmap`);
const map = JSON.parse(gunzipSync(blockmap));
assert.equal(map.files.length, 1);
assert.equal(map.files[0].offset, 0);
assert.equal(map.files[0].sizes.length, map.files[0].checksums.length);
assert.equal(map.files[0].sizes.reduce((size, block) => size + block, 0), bytes.length);
const archive = path.join(release, 'win-unpacked/resources/app.asar');
const files = asar.listPackage(archive).map((file) => file.replace(/\\/g, '/'));
const privateFiles = files.filter((file) => !file.startsWith('/node_modules/') && (
  /(?:^|\/)(?:\.env(?:\..*)?|\.git|\.codex-tmp|backups|archivos-locales|purchases|mobile|output|tests|scripts)(?:\/|$)/i.test(file)
  || /\.(?:pem|pfx|dump|backup|bak|credential|sql|map)$/i.test(file)
));
assert.deepEqual(privateFiles, []);
const packaged = JSON.parse(asar.extractFile(archive, 'package.json'));
assert.equal(packaged.version, version);
assert.equal(packaged.main, 'electron-main.cjs');
const feed = yaml.load(fs.readFileSync(path.join(release, 'win-unpacked/resources/app-update.yml'), 'utf8'));
assert.equal(feed.provider, 'github');
assert.equal(feed.owner, 'ZekuMG');
assert.equal(feed.repo, 'rebu-cotillon-system');
// Casa Alberto conserva precios y fotos. El carrito móvil quedó discontinuado.
assert.ok(!files.includes('/electron-supplier-cart.cjs'), 'Unexpected mobile cart reader');
const electronFiles = ['electron-main.cjs', 'preload.cjs',
  'electron-supplier-price-report.cjs', 'electron-whatsapp-bridge.cjs', 'electron-export-pdf.cjs',
  'electron-update-manager.cjs'];
for (const file of electronFiles) {
  const bundled = asar.extractFile(archive, file);
  assert.ok(bundled.equals(fs.readFileSync(path.join(root, file))), `Outdated desktop module: ${file}`);
  if (file === 'electron-main.cjs' || file === 'preload.cjs') {
    assert.ok(!bundled.includes('supplier-cart-read'), `Unexpected mobile cart IPC: ${file}`);
  }
}
assert.ok(files.includes('/dist/index.html'));
const assets = files.filter((file) => /^\/dist\/assets\/.*\.js$/.test(file));
const source = assets.map((file) => asar.extractFile(archive, path.join(...file.split('/').filter(Boolean))).toString('utf8')).join('\n');
for (const file of files.filter((file) => file.startsWith('/dist/'))) {
  const current = path.join(root, ...file.split('/').filter(Boolean));
  if (fs.statSync(current).isFile()) {
    assert.ok(asar.extractFile(archive, path.relative(root, current)).equals(fs.readFileSync(current)), `Outdated asset: ${file}`);
  }
}
for (const retired of ['supplierCartRead', 'rebu_purchase_', 'rebu-compras-movil', 'Actualizar lista móvil']) {
  assert.ok(!source.includes(retired), `Unexpected Rebu Compras feature: ${retired}`);
}
for (const feature of [
  'rebu_offline_actions_v1', 'REBU_OFFLINE', 'Pendientes sin conexión', 'REBU-PENDIENTES-1',
  'supplierPriceSearch', 'supplierImageSearch',
  'save_order_for_shift', 'register_order_payments', 'close_register_verified',
  'register_pos_sale_for_shift', 'update_client_if_current', 'edit_revision',
  'get_sale_documentation', 'save_sale_documentation', 'download_sale_attachment',
  'Dejar el campo vacio no equivale a stock cero', 'REBU_IMPORT_CONFLICT',
  'Estas cantidades ya quedan aplicadas al crear', 'Completa cantidad y equivalencia',
]) {
  assert.ok(source.includes(feature), `Renderer feature missing: ${feature}`);
}
const publicKey = process.env.VITE_SUPABASE_ANON_KEY
  || require('dotenv').parse(fs.readFileSync(path.join(root, '.env'))).VITE_SUPABASE_ANON_KEY;
assert.ok(publicKey && source.includes(publicKey), 'Compiled public key does not match the selected build environment');
const publicKeyRole = publicKey.startsWith('sb_publishable_') ? 'publishable' : JSON.parse(Buffer.from(publicKey.split('.')[1], 'base64url')).role;
assert.ok(['anon', 'publishable'].includes(publicKeyRole));
const manifest = { version, installer: path.basename(installer), bytes: bytes.length, sha512: hash,
  blockmap: blockmap.length, bundledFiles: files.length, privateFiles: privateFiles.length, publicKeyRole,
  checks: ['installer size and hash', 'blockmap coverage', 'package and lockfile versions', 'update feed',
    'desktop modules', 'supplier prices and images without mobile cart', 'deposits', 'sale documentation', 'Excel safeguards',
    'offline actions', 'private files excluded', 'public key role and bundle match'] };
fs.mkdirSync(path.join(root, '.codex-tmp'), { recursive: true });
fs.writeFileSync(path.join(root, '.codex-tmp/release-verification.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify(manifest, null, 2));
