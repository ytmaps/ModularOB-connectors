// Local Web launch state shared by the connector distribution and CLI Commander.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const net = require('node:net');
const PORT = 30890;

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
async function checkPort({ port = PORT, url = readUrl() } = {}) {
  if (Number(parseUrl(url)?.port) === port && await isRunning(url)) {
    return { ok: true, detail: `DSH Web 已运行于 ${port}，将复用现有服务。` };
  }
  return new Promise(resolve => {
    const server = net.createServer();
    server.once('error', error => resolve({ ok: false, detail: `${port} 端口不可用（${error.code || error.message}），请关闭占用该端口的程序后重试。` }));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve({
      ok: true, detail: `网页端固定使用 ${port}，可与桌面端同时运行。`,
    })));
  });
}
async function reuseViewer(app, value) {
  const target = parseUrl(value);
  if (!target || Number(target.port) !== PORT) return false;
  for (const leaf of app.workspace.getLeavesOfType('webviewer')) {
    const webview = leaf.view?.webview;
    try {
      const current = new URL(webview.getURL());
      if (current.origin !== target.origin || current.pathname !== '/') continue;
      // Preserve the current conversation/draft on a healthy page. Reload an
      // error/login page with the current launch URL to renew authentication.
      let ready = false;
      try { ready = await webview.executeJavaScript('!!globalThis.__DSH_BOOT__'); } catch {}
      if (!ready) await webview.loadURL(target.href);
      await app.workspace.revealLeaf(leaf);
      return true;
    } catch {}
  }
  return false;
}
module.exports = { PORT, stateDir, parseUrl, readUrl, isRunning, checkPort, reuseViewer };
