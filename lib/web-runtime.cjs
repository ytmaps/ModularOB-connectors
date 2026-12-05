// Local Web launch state shared by the connector distribution and CLI Commander.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const net = require('node:net');

function stateDir() {
  return path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'obsidian-web');
}
function parseUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' ||
        !url.port || Number(url.port) === 3080 || url.pathname !== '/' ||
        url.username || url.password || url.hash ||
        url.searchParams.getAll('token').length !== 1 || !url.searchParams.get('token')) return null;
    return url;
  } catch { return null; }
}
function readUrl() {
  try {
    const text = fs.readFileSync(path.join(stateDir(), 'url'), 'utf8').trim();
    return parseUrl(text)?.href || '';
  } catch { return ''; }
}
function isRunning(value = readUrl()) {
  const url = parseUrl(value);
  if (!url) return Promise.resolve(false);
  return new Promise(resolve => {
    // A listening port is insufficient: verify this process's launch token.
    // DSH authorizeIndex returns 303 + a dsh-auth cookie for a valid token.
    const request = http.get(url, response => {
      const cookies = response.headers['set-cookie'] || [];
      const valid = response.statusCode === 303 && response.headers.location === './' &&
        cookies.some(cookie => cookie.startsWith('dsh-auth-'));
      response.resume();
      resolve(valid);
    });
    request.setTimeout(1500, () => request.destroy());
    request.on('error', () => resolve(false));
  });
}
function checkPort() {
  return new Promise(resolve => {
    const server = net.createServer();
    server.once('error', error => resolve({ ok: false, detail: `无法分配本地端口：${error.code || error.message}` }));
    server.listen(0, '127.0.0.1', () => server.close(() => resolve({
      ok: true, detail: '系统将自动分配空闲端口，可与桌面端同时运行。',
    })));
  });
}
module.exports = { stateDir, parseUrl, readUrl, isRunning, checkPort };
