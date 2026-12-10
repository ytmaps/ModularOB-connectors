// CLI Commander bootstrap only: never send npm paths through cmd.exe.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
function cliEntry(shim) {
  const root = path.join(path.dirname(shim), 'node_modules', 'npm');
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const bin = manifest.bin?.npm;
    if (manifest.name !== 'npm' || typeof bin !== 'string' || path.isAbsolute(bin)) throw Error('invalid manifest');
    const entry = fs.realpathSync(path.resolve(root, bin)), base = fs.realpathSync(root);
    const relative = path.relative(base, entry);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) || !fs.statSync(entry).isFile()) throw Error('invalid entry');
    return entry;
  } catch (error) { throw Error('无法定位 npm 的 JavaScript 入口：' + shim + '。请修复 Node.js/npm 安装。'); }
}
function prefix(value, platform = process.platform) {
  if (typeof value !== 'string') throw Error('npm 全局目录返回值不是字符串。');
  const result = value.trim();
  if (!result || /[\r\n\0\uFFFD]/u.test(result)) throw Error('npm 全局目录返回为空、多行或包含无效字符：' + JSON.stringify(value));
  const absolute = platform === 'win32' ? /^(?:[a-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+(?:[\\/]|$))/i.test(result) : path.isAbsolute(result);
  if (!absolute) throw Error('npm 全局目录不是完整绝对路径：' + JSON.stringify(value));
  return result;
}
function writable(directory) {
  let parent = directory;
  while (!fs.existsSync(parent)) { const next = path.dirname(parent); if (next === parent) throw Error('npm 全局目录没有可访问的父目录。'); parent = next; }
  const probe = path.join(parent, '.dsh-write-check-' + crypto.randomUUID());
  let created = false;
  try { const fd = fs.openSync(probe, 'wx', 0o600); created = true; fs.closeSync(fd); }
  catch (error) { throw Error('npm 全局目录不可写：' + directory + '（' + error.code + '）'); }
  finally { if (created) fs.unlinkSync(probe); }
}
module.exports = {cliEntry, prefix, writable};
