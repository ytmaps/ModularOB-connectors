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
async function reuseViewer(app, value, {forceReload=false} = {}) {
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
      if (!ready || forceReload) await webview.loadURL(target.href);
      await app.workspace.revealLeaf(leaf);
      return true;
    } catch {}
  }
  return false;
}
// A saved URL proves liveness only; verify the on-disk installation independently.
function versionOutput(executable, env, platform) {
  const { execFile } = require('node:child_process');
  const windowsScript = platform === 'win32' && /\.cmd$/i.test(executable);
  return new Promise((resolve, reject) => execFile(
    windowsScript ? (env.ComSpec || 'cmd.exe') : executable,
    windowsScript ? ['/d', '/s', '/c', `""${executable}" --version"`] : ['--version'],
    { env, timeout: 8000, maxBuffer: 8192, windowsHide: true,windowsVerbatimArguments:windowsScript },
    (error, stdout, stderr) => error ? reject(error) : resolve(`${stdout}\n${stderr}`),
  ));
}
async function inspectInstallation({ home = os.homedir(), env = process.env, platform = process.platform,
  candidatePaths, probe = versionOutput, verifyExecutable = true } = {}) {
  const windows = platform === 'win32';
  const paths = (env.PATH || '').split(windows ? ';' : ':').filter(Boolean);
  if (windows) {
    paths.push(path.join(home, '.npm-global'), path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm'));
  } else {
    paths.push(path.join(home, '.npm-global', 'bin'), path.join(home, '.local', 'bin'));
    try {
      for (const version of fs.readdirSync(path.join(home, '.nvm', 'versions', 'node')).sort((a,b) => b.localeCompare(a, undefined, { numeric: true }))) {
        paths.push(path.join(home, '.nvm', 'versions', 'node', version, 'bin'));
      }
    } catch {}
    paths.push('/opt/homebrew/bin', '/usr/local/bin');
  }
  const candidates = candidatePaths ?? paths.flatMap(dir => (windows ? ['dsh.cmd', 'dsh.exe'] : ['dsh']).map(name => path.join(dir, name)));
  const probeEnv = { ...env, PATH: [...new Set(paths)].join(windows ? ';' : ':') };
  let cli = { installed: false };
  for (const executable of new Set(candidates)) {
    try {
      fs.accessSync(executable, windows ? fs.constants.F_OK : fs.constants.X_OK);
      if (!verifyExecutable) { cli = { installed: true, executable, verified: false }; break; }
      // Finder and a login shell can expose different Node versions. Keep the
      // caller's PATH first, then retry available nvm runtimes before declaring failure.
      const environments = [probeEnv, ...paths.filter(dir => dir.includes(path.join('.nvm', 'versions', 'node'))).map(dir => ({ ...probeEnv, PATH: [dir, probeEnv.PATH].join(windows ? ';' : ':') }))];
      cli = { installed: false, executable, reason: 'unusable' };
      for (const runtimeEnv of environments) {
        try {
          const output = await probe(executable, runtimeEnv, platform);
          const version = String(output).match(/\b\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\b/)?.[0];
          if (version) { cli = { installed: true, executable, version, verified: true, runtimePath: runtimeEnv.PATH }; break; }
        } catch {}
      }
      if (cli.installed) break;
    } catch {}
  }
  let connector = { installed: false };
  try {
    const profile = path.join(env.DSH_HOME || path.join(home, '.dsh'), 'profiles', 'web');
    const manifest = JSON.parse(fs.readFileSync(path.join(profile, 'package.json'), 'utf8'));
    const spec = manifest.dependencies?.['modularob-connectors'];
    const directory = path.join(profile, 'node_modules', 'modularob-connectors');
    const pkg = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
    const files = [pkg.main || 'index.js', pkg.dsh?.bundle?.patch];
    const intact = files.every(file => typeof file === 'string' && path.resolve(directory, file).startsWith(directory + path.sep) && fs.statSync(path.resolve(directory, file)).isFile());
    if (typeof spec === 'string' && /^(?:latest|\*|[~^]?\d[^\s]*)$/.test(spec) &&
        pkg.name === 'modularob-connectors' && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pkg.version) && intact) {
      connector = { installed: true, version: pkg.version };
    }
  } catch {}
  let fingerprint;
  try {
    const entry=fs.realpathSync(cli.executable), stat=fs.statSync(entry);
    const packageFile=path.join(env.DSH_HOME || path.join(home,'.dsh'),'profiles','web','node_modules','modularob-connectors','package.json');
    fingerprint=JSON.stringify([entry,stat.mtimeMs,stat.size,stat.ino,fs.realpathSync(packageFile),fs.statSync(packageFile).mtimeMs,fs.statSync(packageFile).ino,connector.version]);
  } catch {}
  const hasArtifacts=!!cli.executable || connector.installed || fs.existsSync(path.join(env.DSH_HOME || path.join(home,'.dsh'),'profiles','web','package.json')) || fs.existsSync(path.join(env.DSH_HOME || path.join(home,'.dsh'),'obsidian-web','url'));
  return { cli, connector, fingerprint, hasArtifacts };
}
async function openWeb(plugin, notify = () => {}, inspect = inspectInstallation) {
  if (plugin._modularobDshOpening || plugin._dshInstalling || plugin._dshServiceBusy) {
    notify(plugin._dshCleaning ? '上次安装正在后台清理，请稍后重试。' : 'DSH Web 安装或检查正在进行中...');
    return;
  }
  plugin._modularobDshOpening = true;
  try {
    let installation = await inspect({ verifyExecutable: false });
    plugin.settings ||= {};
    if (!installation.cli.installed || !installation.connector.installed) {
      plugin.settings.dshWebInstalled = false;
      await plugin.saveSettings().catch(error => console.error('[DSH Web] 保存状态失败:', error));
      await plugin.installDshWeb({ updateDsh:false, repair:!!(installation.hasArtifacts||installation.cli.installed||installation.connector.installed) });
      return;
    }
    plugin.ensureDshPnpmPolicy?.();
    const url = plugin.readDshWebUrl();
    if (url && await plugin.isDshWebRunning()) {
      plugin.settings.dshWebInstalled = true;
      plugin.settings.dshWebUrl = url;
      await plugin.saveSettings().catch(error => console.error('[DSH Web] 保存状态失败:', error));
      plugin.noticeDshServiceState?.(installation);
      await plugin.openInDshWebViewer(url);
      return;
    }
    if (installation.cli.verified === false) {
      installation = await inspect();
      if (!installation.cli.installed) {
        notify('已找到 DSH CLI，但当前 Node 环境无法运行它。请检查 Node 版本后重试。');
        return;
      }
    }
    notify('DSH Web 未运行，正在启动...');
    if (plugin.restartDshWeb) { plugin._modularobDshOpening=false; await plugin.restartDshWeb(); }
    else await plugin.installDshWeb({ updateDsh: false });
  } catch (error) {
    console.error('[DSH Web] 安装状态检查失败:', error);
    notify(`无法安装/打开 DSH Web：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    plugin._modularobDshOpening = false;
  }
}
module.exports = { PORT, stateDir, parseUrl, readUrl, isRunning, checkPort, reuseViewer, inspectInstallation, openWeb };
