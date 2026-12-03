const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const asar = require('@electron/asar');
const yaml = require('js-yaml');
const root = path.resolve(__dirname, '..');
const { version } = require('../package.json');
const release = path.join(root, 'release');
const update = yaml.load(fs.readFileSync(path.join(release, 'latest.yml'), 'utf8'));
assert.equal(update.version, version);
const entry = update.files[0];
const installer = path.join(release, entry.url);
const bytes = fs.readFileSync(installer);
const hash = crypto.createHash('sha512').update(bytes).digest('base64');
assert.equal(hash, entry.sha512);
assert.equal(hash, update.sha512);
assert.equal(bytes.length, entry.size);
assert.ok(fs.statSync(`${installer}.blockmap`).size > 0);
const archive = path.join(release, 'win-unpacked/resources/app.asar');
const files = asar.listPackage(archive).map((file) => file.replace(/\\/g, '/'));
const privateFiles = files.filter((file) => !file.startsWith('/node_modules/') && (
  /(?:^|\/)(?:\.env(?:\..*)?|\.git|\.codex-tmp|backups|archivos-locales|purchases|tests|scripts)(?:\/|$)/i.test(file)
  || /\.(?:pem|pfx|dump|backup|bak)$/i.test(file)
));
assert.deepEqual(privateFiles, []);
const packaged = JSON.parse(asar.extractFile(archive, 'package.json'));
assert.equal(packaged.version, version);
const feed = yaml.load(fs.readFileSync(path.join(release, 'win-unpacked/resources/app-update.yml'), 'utf8'));
assert.equal(feed.provider, 'github');
assert.equal(feed.owner, 'ZekuMG');
assert.equal(feed.repo, 'rebu-cotillon-system');
assert.equal(files.some((file) => file.endsWith('/electron-supplier-cart.cjs')), false);
const assets = files.filter((file) => /^\/dist\/assets\/.*\.js$/.test(file));
const source = assets.map((file) => asar.extractFile(archive, path.join(...file.split('/').filter(Boolean))).toString('utf8')).join('\n');
for (const file of files.filter((file) => file.startsWith('/dist/'))) {
  const current = path.join(root, ...file.split('/').filter(Boolean));
  if (fs.statSync(current).isFile()) {
    assert.deepEqual(asar.extractFile(archive, path.join(...file.split('/').filter(Boolean))), fs.readFileSync(current));
  }
}
for (const feature of ['rebu_offline_actions_v1', 'REBU_OFFLINE', 'Pendientes sin conexión']) {
  assert.ok(source.includes(feature), `Offline feature missing: ${feature}`);
}
for (const draft of ['save_product_deposit_once', 'supplier-cart-read', 'rebu_purchase_state']) {
  assert.equal(source.includes(draft), false, `Unrelated feature included: ${draft}`);
}
assert.ok(source.includes('Dejar el campo vacio no equivale a stock cero'));
assert.ok(source.includes('REBU_IMPORT_CONFLICT'));
assert.ok(source.includes('Estas cantidades ya quedan aplicadas al crear'));
assert.equal(source.includes('rebu_purchase_state'), false);
const publicKey = require('dotenv').parse(fs.readFileSync(path.join(root, '.env'))).VITE_SUPABASE_ANON_KEY;
const publicKeyRole = publicKey.startsWith('sb_publishable_') ? 'publishable' : JSON.parse(Buffer.from(publicKey.split('.')[1], 'base64url')).role;
assert.ok(['anon', 'publishable'].includes(publicKeyRole));
const manifest = { version, installer: path.basename(installer), bytes: bytes.length, sha512: hash,
  blockmap: fs.statSync(`${installer}.blockmap`).size, bundledFiles: files.length, privateFiles: privateFiles.length, publicKeyRole,
  checks: ['installer size and hash', 'blockmap', 'package version', 'patches bundled', 'unrelated drafts excluded'] };
fs.writeFileSync(path.join(root, '.codex-tmp/release-verification.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify(manifest, null, 2));
