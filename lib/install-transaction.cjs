// Roll back only installation-owned files, never conversation or connector settings.
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn, execFile } = require('node:child_process');
async function exists(file) { try { await fs.lstat(file); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } }
function stopTree(pid, signal = 'SIGTERM') {
  if (!pid) return Promise.resolve();
  if (process.platform === 'win32') return new Promise((resolve, reject) => execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, error => !error || error.code === 128 ? resolve() : reject(Error('无法终止安装进程树：' + error.message))));
  try { process.kill(-pid, signal); } catch (error) { if (error.code !== 'ESRCH') throw error; }
  return Promise.resolve();
}
function abortError() { const error = new Error('安装已取消，已清理本次安装文件。'); error.name = 'AbortError'; return error; }
async function runInstallation({ script, cwd, env = process.env, signal, onOutput = () => {}, targets, command, args }) {
  const home = os.homedir(), dshHome = env.DSH_HOME || path.join(home, '.dsh');
  let prefix = path.join(home, '.npm-global');
  if (!targets && process.platform === 'win32') {
    prefix = await new Promise((resolve, reject) => execFile(env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm config get prefix'], { env, timeout: 8000, windowsHide: true }, (error, stdout) => error ? reject(error) : resolve(stdout.trim())));
    if (!path.isAbsolute(prefix)) throw Error('无法确定 npm 全局安装目录。');
  }
  const profile = path.join(dshHome, 'profiles', 'web');
  const owned = targets || [prefix, ...['node_modules', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'cordis.yml', 'cordis.patch.yml', '.plugin-manager'].map(name => path.join(profile, name)), path.join(dshHome, 'obsidian-web')];
  await fs.mkdir(dshHome, { recursive: true });
  const lock = path.join(dshHome, '.web-install.lock');
  try { await fs.mkdir(lock); } catch (error) { if (error.code === 'EEXIST') throw Error('另一个 DSH Web 安装正在进行，请等待其完成。'); throw error; }
  let journal, child, killTimer, committed = false, touched = false;
  const snapshots = [], createdParents = [], servers = new Set();
  const cancelled = () => { if (!committed && child?.pid) { void stopTree(child.pid).catch(() => {}); killTimer ||= setTimeout(() => void stopTree(child.pid, 'SIGKILL').catch(() => {}), 2000); } };
  const check = () => { if (signal?.aborted) throw abortError(); };
  try {
    journal = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-install-transaction-'));
    for (const [i, target] of owned.entries()) {
      check();
      let parent = path.dirname(target);
      while (!(await exists(parent))) { createdParents.push(parent); parent = path.dirname(parent); }
      const present = await exists(target), backup = path.join(journal, 'backup', String(i));
      if (present) { await fs.mkdir(path.dirname(backup), { recursive: true }); await fs.cp(target, backup, { recursive: true, verbatimSymlinks: true }); }
      snapshots.push({ target, backup, present });
    }
    check();
    const windows = process.platform === 'win32';
    signal?.addEventListener('abort', cancelled, { once: true });
    const childEnv = { ...env, DSH_INSTALL_TRANSACTION: '1', npm_config_cache: path.join(journal, 'npm-cache'), npm_config_store_dir: path.join(journal, 'pnpm-store'), npm_config_cache_dir: path.join(journal, 'pnpm-cache') };
    child = spawn(command || (windows ? 'powershell.exe' : '/bin/sh'), args || (windows ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', '-'] : ['-s']), { cwd, env: childEnv, windowsHide: true, detached: !windows, stdio: ['pipe', 'pipe', 'pipe'] });
    touched = true;
    let buffer = '';
    const feed = data => {
      const text = data.toString(); buffer += text;
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim(); buffer = buffer.slice(index + 1);
        const match = line.match(/^DSH_INSTALL_PID (\d+)$/);
        if (match) servers.add(Number(match[1])); else onOutput(line + '\n');
      }
    };
    child.stdout.on('data', feed); child.stderr.on('data', feed);
    const ended = new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
    child.stdin.on('error', () => {}); child.stdin.end(script);
    if (signal?.aborted) cancelled();
    const code = await ended;
    // Terminate lingering descendants before touching files; shell exit alone is insufficient.
    if (signal?.aborted || code !== 0) { await stopTree(child.pid, 'SIGKILL'); if (signal?.aborted) throw abortError(); throw Error(`安装失败（退出码 ${code}）。`); }
    check(); committed = true;
  } catch (error) {
    if (touched) {
      try {
        await stopTree(child?.pid, 'SIGKILL');
        for (const pid of servers) await stopTree(pid, 'SIGKILL');
        onOutput('ROLLBACK 正在清理本次安装并恢复原有文件\n');
        for (const { target, backup, present } of snapshots.reverse()) {
          await fs.rm(target, { recursive: true, force: true });
          if (present) { await fs.mkdir(path.dirname(target), { recursive: true }); await fs.cp(backup, target, { recursive: true, verbatimSymlinks: true }); }
        }
        for (const dir of [...new Set(createdParents)].sort((a,b) => b.length-a.length)) { try { await fs.rmdir(dir); } catch (e) { if (!['ENOENT','ENOTEMPTY','EEXIST'].includes(e.code)) throw e; } }
      } catch (restoreError) { const recovery = journal; journal = null; throw Error(`自动清理未完成，请保留恢复备份 ${recovery}：${restoreError.message}`); }
    }
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancelled); clearTimeout(killTimer);
    if (journal) await fs.rm(journal, { recursive: true, force: true });
    await fs.rm(lock, { recursive: true, force: true });
  }
}
module.exports = { runInstallation };
