// Keep this connector's npm release-age exemption in its own DSH profile.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const PACKAGE = 'modularob-connectors';

function ensureProfilePolicy(profileDir, { yamlFile = path.join(__dirname, 'vendor/yaml/dist/index.js') } = {}) {
  if (!profileDir || !path.isAbsolute(profileDir)) throw Error('A resolved DSH profile directory is required.');
  // A development link, tarball, unrelated directory or stale dependency is not an npm install.
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8'));
    const spec = manifest.dependencies?.[PACKAGE];
    const installed = JSON.parse(fs.readFileSync(path.join(profileDir, 'node_modules', PACKAGE, 'package.json'), 'utf8'));
    if (typeof spec !== 'string' || !/^(?:latest|\*|[~^]?\d[^\s]*)$/.test(spec) || installed.name !== PACKAGE) return { changed: false };
  } catch (error) {
    if (error.code === 'ENOENT') return { changed: false };
    throw error;
  }
  const YAML = require(yamlFile);
  const file = path.join(profileDir, 'pnpm-workspace.yaml');
  let original = '', present = false, mode = 0o600;
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile()) throw Error('pnpm-workspace.yaml must be a regular file.');
    original = fs.readFileSync(file, 'utf8'); present = true; mode = stat.mode & 0o777;
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const doc = YAML.parseDocument(original);
  if (doc.errors.length) throw Error(`Cannot update pnpm policy: ${doc.errors[0].message}`);
  if (doc.contents === null) doc.contents = doc.createNode({});
  if (!YAML.isMap(doc.contents)) throw Error('pnpm-workspace.yaml must contain a mapping.');
  let entries = doc.get('minimumReleaseAgeExclude', true);
  if (entries === undefined) {
    entries = doc.createNode([]);
    doc.set('minimumReleaseAgeExclude', entries);
  }
  if (!YAML.isSeq(entries) || entries.items.some(item => !YAML.isScalar(item) || typeof item.value !== 'string')) {
    throw Error('minimumReleaseAgeExclude must be a list of package specifications.');
  }
  if (entries.items.some(item => item.value === PACKAGE)) return { changed: false, file };
  entries.add(PACKAGE);
  let next = doc.toString();
  if (original.includes('\r\n')) next = next.replace(/\n/g, '\r\n');
  if (original.startsWith('\uFEFF')) next = '\uFEFF' + next;
  const temporary = file + '.modularob-' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temporary, next, { flag: 'wx', mode });
    // Refuse an intervening edit rather than overwrite another package manager's settings.
    let current;
    try { current = fs.readFileSync(file, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (present ? current !== original : current !== undefined) throw Error('pnpm policy changed concurrently; retry the operation.');
    fs.renameSync(temporary, file);
  } finally { fs.rmSync(temporary, { force: true }); }
  return { changed: true, file };
}
module.exports = { ensureProfilePolicy };
