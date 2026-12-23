// Builds the desktop connector from HEAD plus this feature's files. Existing
// uncommitted POS/theme work in the shared workspace is not shipped accidentally.
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse } from 'dotenv';

const root = resolve('.');
const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Build step failed (${result.status}): ${command}`);
};
const git = (...args) => {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr || 'Git failed');
  return result.stdout.trim();
};
const head = git('rev-parse', 'HEAD');
const outputBase = resolve(root, 'output');
mkdirSync(outputBase, { recursive: true });
const source = resolve(outputBase, `rebu-compras-desktop-source-${head.slice(0, 8)}`);
const artifacts = resolve(outputBase, 'rebu-compras-desktop');
if (!source.startsWith(`${outputBase}${sep}`) || !artifacts.startsWith(`${outputBase}${sep}`)) throw new Error('Unsafe build target');
if (lstatSync(artifacts, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('Build output must not be a link');
if (!existsSync(source)) run('git', ['worktree', 'add', '--detach', source, head]);
if (git('-C', source, 'rev-parse', 'HEAD') !== head || realpathSync(git('-C', source, 'rev-parse', '--show-toplevel')) !== realpathSync(source)) throw new Error('Unexpected build checkout');
const featureFiles = ['electron-main.cjs', 'electron-supplier-cart.cjs', 'preload.cjs', 'package.json', 'src/main.jsx',
  'src/supplierCartSync.js', 'src/utils/supplierCartPresentation.js', 'src/components/SupplierCartSyncPanel.jsx', 'src/views/BulkEditorView.jsx'];
for (const file of featureFiles) { const destination = resolve(source, file); mkdirSync(dirname(destination), { recursive: true }); writeFileSync(destination, readFileSync(resolve(root, file))); }
const modules = resolve(source, 'node_modules');
if (!existsSync(modules)) symlinkSync(resolve(root, 'node_modules'), modules, 'junction');
if (realpathSync(modules) !== realpathSync(resolve(root, 'node_modules'))) throw new Error('Unexpected dependency directory');
const env = parse(readFileSync('.env'));
const publicKey = env.VITE_SUPABASE_ANON_KEY;
const role = publicKey?.startsWith('sb_publishable_') ? 'publishable' : JSON.parse(Buffer.from(publicKey.split('.')[1], 'base64url')).role;
if (!['anon', 'publishable'].includes(role)) throw new Error('Refusing a privileged frontend key');
const buildEnv = { ...process.env, VITE_SUPABASE_URL: env.VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY: publicKey };
run(process.execPath, [resolve(root, 'node_modules/vite/bin/vite.js'), 'build'], { cwd: source, env: buildEnv });
// Verify the actual absolute output before the builder prepares/replaces it.
mkdirSync(artifacts, { recursive: true });
if (!realpathSync(artifacts).startsWith(`${realpathSync(outputBase)}${sep}`)) throw new Error('Resolved output escaped the build workspace');
run(process.execPath, [resolve(root, 'node_modules/electron-builder/cli.js'), '--win', 'nsis', '--x64', '--publish', 'never',
  `--config.directories.output=${artifacts}`, '--config.artifactName=Rebu-Escritorio-Compras-${version}-Setup.${ext}'], { cwd: source, env: buildEnv });
console.log(JSON.stringify({ source, artifacts, version: JSON.parse(readFileSync('package.json', 'utf8')).version, published: false }));
