// Lifecycle operations are restricted to the authenticated, recorded loopback Web service.
const fs = require('node:fs');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const installLock = require('./install-lock.cjs');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
function exec(command, args) {
  return new Promise((resolve, reject) => execFile(command, args, { timeout: process.platform==='win32'?30000:8000, maxBuffer: 1024*1024, windowsHide: true }, (error, stdout) => error ? reject(error) : resolve(stdout.trim())));
}
async function listeners() {
  if (process.platform === 'win32') {
    const text = await exec('powershell.exe', ['-NoProfile','-Command', "@(Get-NetTCPConnection -LocalPort 30890 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique) -join ','"]);
    return text.split(',').filter(Boolean).map(Number);
  }
  try { return (await exec('lsof',['-nP','-a','-iTCP:30890','-sTCP:LISTEN','-t'])).split(/\s+/).filter(Boolean).map(Number); }
  catch (error) { if (error.code === 1) return []; throw error; }
}
async function processInfo(pid) {
  if (process.platform === 'win32') {
    const text = await exec('powershell.exe',['-NoProfile','-Command', `$p=Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; if($p){ @{pid=$p.ProcessId;parent=$p.ParentProcessId;command=$p.CommandLine;stamp=[string]$p.CreationDate} | ConvertTo-Json -Compress }`]);
    return text ? JSON.parse(text) : null;
  }
  try {
    const text = await exec('ps',['-p',String(pid),'-o','ppid=,command=']);
    const match = text.match(/^\s*(\d+)\s+([\s\S]+)$/);
    if (!match) return null;
    return { pid, parent:Number(match[1]), command:match[2], stamp:await exec('ps',['-p',String(pid),'-o','lstart=']) };
  } catch (error) { if (error.code === 1) return null; throw error; }
}
function isWebCommand(command) {
  return typeof command === 'string' && /(?:@deepseek-ai[/\\]dsh[/\\]|[/\\]bin[/\\]dsh(?:\s|$)|(?:^|\s)dsh(?:\.cmd)?(?:\s|$))/.test(command) && /(?:^|\s)web(?:\s|$)/.test(command) && /--port(?:=|\s+)30890(?:\s|$)/.test(command);
}
async function identify(runtime, { getListeners=listeners, getProcess=processInfo, authenticate=value=>runtime.isRunning(value), directory=runtime.stateDir(), allowInstallLock=false } = {}) {
  if (!allowInstallLock) await installLock.ensureIdle(path.join(path.dirname(directory),'.web-install.lock'));
  const pids = await getListeners();
  if (!pids.length) return null;
  const url = runtime.parseUrl(runtime.readUrl());
  const saved = Number(fs.existsSync(path.join(directory,'pid')) ? fs.readFileSync(path.join(directory,'pid'),'utf8').trim() : NaN);
  if (pids.length !== 1 || !Number.isSafeInteger(saved) || saved <= 1 || Number(url?.port) !== 30890 || !(await authenticate(url.href))) throw Error('无法验证 30890 服务归属；未停止任何进程。请关闭原启动窗口中的服务后重试。');
  const info = await getProcess(pids[0]);
  if (!info || !isWebCommand(info.command)) throw Error('30890 不是可验证的 DSH Web 进程，操作已停止。');
  let ancestor=info; const seen=new Set();
  while (ancestor && ancestor.pid !== saved && !seen.has(ancestor.pid) && seen.size<16) { seen.add(ancestor.pid); ancestor=ancestor.parent>1 ? await getProcess(ancestor.parent) : null; }
  if (!ancestor || ancestor.pid !== saved) throw Error('保存的服务 PID 与 30890 监听进程不一致；未停止任何进程。');
  return info;
}
async function stop(runtime, options={}) {
  const check=()=>{if(options.signal?.aborted){const error=Error('操作已取消。');error.name='AbortError';throw error;}};
  check();
  if(!options.getListeners && typeof runtime.checkPort==='function' && (await runtime.checkPort({url:''})).ok)return false;
  const info=await identify(runtime,options);
  if (!info) return false;
  const getProcess=options.getProcess || processInfo, getListeners=options.getListeners || listeners;
  const current=await getProcess(info.pid);
  if (!current || current.stamp!==info.stamp || current.command!==info.command || !(await getListeners()).includes(info.pid)) throw Error('服务身份发生变化，停止操作已中止。');
  const terminate=options.terminate || (async pid => {
    if (process.platform === 'win32') await exec('powershell.exe',['-NoProfile','-Command',`Stop-Process -Id ${pid} -ErrorAction Stop`]);
    else process.kill(pid,'SIGTERM');
  });
  check();
  await terminate(info.pid);
  const deadline=Date.now()+(options.timeoutMs ?? 8000);
  while ((await getListeners()).includes(info.pid)) {
    if (Date.now()>deadline) throw Error('DSH Web 未能正常停止，未强制终止进程。请等待当前任务结束后重试。');
    await wait(100);
  }
  if ((await getListeners()).length) throw Error('30890 被其他进程占用，未启动第二个服务。');
  return true;
}
function record(runtime) {
  const state=runtime.inspectInstallation({verifyExecutable:false});
  return state.then(installation => {
    fs.mkdirSync(runtime.stateDir(),{recursive:true});
    fs.writeFileSync(path.join(runtime.stateDir(),'service.json'),JSON.stringify({fingerprint:installation.fingerprint,recordedAt:new Date().toISOString()})+'\n');
  });
}
function stale(runtime, installation) {
  try { return JSON.parse(fs.readFileSync(path.join(runtime.stateDir(),'service.json'),'utf8')).fingerprint !== installation.fingerprint; } catch { return true; }
}
async function start(runtime, {spawnProcess=spawn, getProcess=processInfo, getListeners=listeners, timeoutMs=30000}={}) {
  const inspection=await runtime.inspectInstallation();
  if (!inspection.cli.installed) throw Error('DSH CLI 缺失或无法运行，请使用“修复DSH Web”。');
  const port=await runtime.checkPort({url:''}); if (!port.ok) throw Error(port.detail);
  const directory=runtime.stateDir(); fs.mkdirSync(directory,{recursive:true});
  const log=path.join(directory,'web.log');
  if (fs.existsSync(log)) fs.copyFileSync(log,path.join(directory,'web.previous.log'));
  const fd=fs.openSync(log,'w');
  const windows=process.platform==='win32';
  const executable=inspection.cli.executable;
  let child;
  try { child=spawnProcess(windows ? (process.env.ComSpec || 'cmd.exe') : executable,
    windows ? ['/d','/s','/c',`""${executable}" web --host 127.0.0.1 --port 30890 --no-open"`] : ['web','--host','127.0.0.1','--port','30890','--no-open'],
    {detached:true,windowsHide:true,windowsVerbatimArguments:windows,env:{...process.env,PATH:inspection.cli.runtimePath || process.env.PATH,NO_COLOR:'1'},stdio:['ignore',fd,fd]}); }
  finally { fs.closeSync(fd); }
  let spawnError; child.on('error',error=>{spawnError=error}); child.unref();
  try {
  const deadline=Date.now()+timeoutMs;
  while (Date.now()<deadline) {
    if (spawnError) throw spawnError;
    const text=fs.readFileSync(log,'utf8');
    const found=text.match(/http:\/\/127\.0\.0\.1:30890\/\?token=[A-Za-z0-9_.~-]+/);
    if (found && await runtime.isRunning(found[0])) {
      fs.writeFileSync(path.join(directory,'url'),found[0]+'\n');
      fs.writeFileSync(path.join(directory,'pid'),String(child.pid)+'\n');
      await identify(runtime,{getProcess,getListeners}); await record(runtime); return found[0];
    }
    if (/EADDRINUSE/.test(text)) throw Error('30890 已被占用，启动失败；未终止占用进程。');
    await wait(150);
  }
  throw Error('启动超时，请查看 ~/.dsh/obsidian-web/web.log 后重试。');
  } catch(error) {
    // Only terminate the still-live child created by this launch, never a port owner.
    if(child.exitCode===null && child.pid){try{if(windows)await exec('taskkill',['/PID',String(child.pid),'/T','/F']);else process.kill(child.pid,'SIGTERM');}catch{}}
    throw error;
  }
}
async function operate(plugin, runtime, mode, notify, confirm=()=>true, actions={stop,start}) {
  if (plugin._dshInstalling || plugin._dshCleaning || plugin._modularobDshOpening || plugin._dshServiceBusy) { notify('安装、清理或服务操作正在进行，请稍后重试。'); return; }
  if (!confirm()) return;
  plugin._dshServiceBusy=true;
  try {
    if (mode==='restart') {
      const installed=await runtime.inspectInstallation();
      if (!installed.cli.installed) throw Error('DSH CLI 已卸载，请使用“修复DSH Web”，将保留现有连接器设置。');
    }
    if(mode!=='repair')notify('正在重启 DSH Web…');
    if (mode==='repair') await plugin.installDshWeb({updateDsh:false,repair:true});
    else {
      await actions.stop(runtime);
      const url=await actions.start(runtime);
      plugin._modularobForceViewerReload=true;
      try { await plugin.openInDshWebViewer(url); } finally { plugin._modularobForceViewerReload=false; }
      notify('DSH Web 已重新启动，可以重新尝试插件更新或启停。');
    }
  } catch(error) { notify(error.message); }
  finally { plugin._dshServiceBusy=false; }
}
module.exports = { identify, stop, start, record, stale, operate, isWebCommand };
