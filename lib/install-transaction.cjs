// Roll back only installation-owned files, never conversation or connector settings.
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn, execFile } = require('node:child_process');
const {StringDecoder} = require('node:string_decoder');
const crypto = require('node:crypto');
const fsSync = require('node:fs');
const installLock = require('./install-lock.cjs');
async function exists(file) { try { await fs.lstat(file); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } }
function stopTree(pid, signal = 'SIGTERM') {
  if (!pid) return Promise.resolve();
  if (process.platform === 'win32') return new Promise((resolve, reject) => execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, error => !error || error.code === 128 ? resolve() : reject(Error('无法终止安装进程树：' + error.message))));
  try { process.kill(-pid, signal); } catch (error) { if (error.code !== 'ESRCH') throw error; }
  return Promise.resolve();
}
function abortError() { const error = new Error('安装已取消，已清理本次安装文件。'); error.name = 'AbortError'; return error; }
function toolEnvironment(env,journal) {
  const result={...env};
  // A pnpm store is part of the installed layout, not a disposable download
  // directory. Keep valid user/project store and cache settings unchanged.
  for(const key of Object.keys(result))if(/^npm_config_(?:logs[-_]dir|cache[-_]dir|store[-_]dir)$/i.test(key))delete result[key];
  return {...result,npm_config_logs_dir:path.join(journal,'npm-debug')};
}
async function runInstallation({ script, cwd, env = process.env, signal, onOutput = () => {}, targets, command, args, validate, beforeInstall, restoreService, rebuildProfile=false, includeToolPrefix=true }) {
  const home = os.homedir(), dshHome = env.DSH_HOME || path.join(home, '.dsh');
  let prefix = path.join(home, '.npm-global');
  if (!targets && includeToolPrefix && process.platform === 'win32') {
    prefix = await new Promise((resolve, reject) => execFile(env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm config get prefix'], { env, timeout: 8000, windowsHide: true }, (error, stdout) => error ? reject(error) : resolve(stdout.trim())));
    if (!path.isAbsolute(prefix)) throw Error('无法确定 npm 全局安装目录。');
  }
  const profile = path.join(dshHome, 'profiles', 'web');
  const owned = targets || [...(includeToolPrefix?[prefix]:[]), ...['node_modules', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'cordis.yml', 'cordis.patch.yml', '.plugin-manager'].map(name => path.join(profile, name)), path.join(dshHome, 'obsidian-web')];
  await fs.mkdir(dshHome, { recursive: true });
  const lock = path.join(dshHome, '.web-install.lock');
  let journal, child, killTimer, committed = false, touched = false, stoppedService=false;
  const runId=crypto.randomUUID(),logDir=path.join(dshHome,'logs','web-install'),logFile=path.join(logDir,runId+'.log');
  const lease=await installLock.acquire(lock,{signal,runId,onLost:()=>{void stopTree(child?.pid,'SIGKILL').catch(()=>{})}});
  const redact=text=>text.replace(/([?&]token=)[^\s"'<>]+/gi,'$1[redacted]').replace(/(_authToken\s*[=:]\s*)\S+/gi,'$1[redacted]').replace(/(authorization\s*[=:]\s*)(?:Bearer|Basic)\s+\S+/gi,'$1[redacted]').replace(/npm_[A-Za-z0-9]{30,}/g,'[redacted]').replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi,'$1[redacted]@');
  let logBytes=0;
  const log=text=>{if(logBytes<4*1024*1024){const safe=redact(text);fsSync.appendFileSync(logFile,safe,{mode:0o600});logBytes+=Buffer.byteLength(safe)}};
  const snapshots = [], createdParents = [], servers = new Set();
  const operationLogs=new Set(),diagnosticFiles=[];
  const preserveLogs=async()=>{
    const copy=async(source,destination,allowed)=>{
      const stat=await fs.lstat(source);if(!stat.isFile()||stat.isSymbolicLink())return;
      const actual=await fs.realpath(source),base=await fs.realpath(allowed);
      const relative=path.relative(base,actual);if(relative.startsWith('..'+path.sep)||path.isAbsolute(relative))return;
      await fs.mkdir(path.dirname(destination),{recursive:true,mode:0o700});
      const handle=await fs.open(source,'r');
      try{const buffer=Buffer.alloc(256*1024),offset=Math.max(0,stat.size-buffer.length);const {bytesRead}=await handle.read(buffer,0,buffer.length,offset);let text=buffer.subarray(0,bytesRead).toString();if(offset)text='[Earlier log lines omitted]\n'+text.slice(text.indexOf('\n')+1);await fs.writeFile(destination,redact(text),{mode:0o600});diagnosticFiles.push(destination);}finally{await handle.close()}
    };
    if(journal)try{
      const base=path.join(journal,'npm-debug');
      for(const name of (await fs.readdir(base)).filter(n=>/^[\w.-]+\.log$/.test(n)).sort().slice(-8))await copy(path.join(base,name),path.join(logDir,runId+'-npm',name),base);
    }catch(error){if(error.code!=='ENOENT')log('Could not retain npm debug logs: '+error.message+'\n')}
    const base=path.join(profile,'.plugin-manager','logs');
    for(const source of [...operationLogs].slice(-8))try{await copy(source,path.join(logDir,runId+'-pnpm',path.basename(path.dirname(source))+'-pnpm.log'),base)}catch(error){if(error.code!=='ENOENT')log('Could not retain pnpm debug log: '+error.message+'\n')}
    for(const file of diagnosticFiles)log('Package manager diagnostic log: '+file+'\n');
  };
  const cancelled = () => { if (!committed && child?.pid) { void stopTree(child.pid).catch(() => {}); killTimer ||= setTimeout(() => void stopTree(child.pid, 'SIGKILL').catch(() => {}), 2000); } };
  const check = () => { if (signal?.aborted) throw abortError();lease.check(); };
  try {
    await fs.mkdir(logDir,{recursive:true});log(`DSH Web installation ${runId}\n`);
    journal = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-install-transaction-'));
    await lease.update({journal});
    for (const [i, target] of owned.entries()) {
      check();
      let parent = path.dirname(target);
      while (!(await exists(parent))) { createdParents.push(parent); parent = path.dirname(parent); }
      const present = await exists(target), backup = path.join(journal, 'backup', String(i));
      if (present) { await fs.mkdir(path.dirname(backup), { recursive: true }); await fs.cp(target, backup, { recursive: true, verbatimSymlinks: true }); }
      snapshots.push({ target, backup, present });
    }
    check();
    // Snapshot while the old service is still available; only then stop it.
    stoppedService=await beforeInstall?.(signal)===true;
    check();
    if(rebuildProfile){
      const modules=path.join(profile,'node_modules');
      if(!owned.some(target=>{const relative=path.relative(path.resolve(target),modules);return relative===''||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative))}))throw Error('依赖重建缺少回滚备份，已停止操作。');
      JSON.parse(await fs.readFile(path.join(profile,'package.json'),'utf8'));
      onOutput('PROGRESS 5 已备份旧依赖，将按稳定 store 重建当前 Web profile\n');
      touched=true;await fs.rm(modules,{recursive:true,force:true,maxRetries:10,retryDelay:100});
    }
    check();
    const windows = process.platform === 'win32';
    signal?.addEventListener('abort', cancelled, { once: true });
    const childEnv = { ...toolEnvironment(env,journal), DSH_INSTALL_TRANSACTION: '1', DSH_INSTALL_RUN_ID:runId };
    let launchArgs=args;
    const fileScript=!command&&!args;
    if(fileScript) {
      const scriptFile=path.join(journal,windows?'install.ps1':'install.sh');
      await fs.writeFile(scriptFile,windows?'\uFEFF$ErrorActionPreference = \'Stop\'\ntry {\n'+script+'\nexit 0\n} catch {\n[Console]::Error.WriteLine($_.Exception.ToString())\nexit 1\n}\n':script,'utf8');
      launchArgs=windows?['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',scriptFile]:[scriptFile];
    }
    child = spawn(command || (windows ? 'powershell.exe' : '/bin/sh'), launchArgs || ['-s'], { cwd, env: childEnv, windowsHide: true, detached: !windows, stdio: ['pipe', 'pipe', 'pipe'] });
    touched = true;
    let receipt,receiptError,phase='执行安装脚本',npmUsage=false,packageError;const stderrTail=[],npmErrors=[];
    const consume = (line,stream) => {
        line=line.trim();log(`[${stream}] ${line}\n`);
        const progress=line.match(/^PROGRESS\s+\d+\s+(.+)/);if(progress)phase=progress[1];
        if(/^npm <command>/.test(line))npmUsage=true;
        packageError ||= line.match(/\bERR_PNPM_[A-Z_]+\b/)?.[0];
        const diagnostic=line.match(/diagnostics:\s*(.+[/\\]pnpm\.log)\s*$/i);if(diagnostic){const file=path.resolve(diagnostic[1]),base=path.join(profile,'.plugin-manager','logs')+path.sep;if(file.startsWith(base))operationLogs.add(file);}
        if(/\bnpm (?:error\b|ERR!)/i.test(line)&&npmErrors.length<24)npmErrors.push(redact(line));
        if(stream==='stderr'&&line){stderrTail.push(redact(line));if(stderrTail.length>8)stderrTail.shift()}
        const match = line.match(/^DSH_INSTALL_PID (\d+)$/);
        if (stream==='stdout' && match) servers.add(Number(match[1]));
        else if(stream==='stdout' && line.startsWith('DSH_INSTALL_RESULT ')) {
          try {if(receipt)throw Error('duplicate result');receipt=JSON.parse(line.slice('DSH_INSTALL_RESULT '.length));}
          catch(error){receiptError=error;}
        } else onOutput(redact(line)+'\n');
    };
    for(const [name,stream] of [['stdout',child.stdout],['stderr',child.stderr]]) {
      const decoder=new StringDecoder('utf8');let buffer='';
      const feed=text=>{buffer+=text;let index;while((index=buffer.indexOf('\n'))>=0){consume(buffer.slice(0,index),name);buffer=buffer.slice(index+1)}};
      stream.on('data',data=>feed(decoder.write(data)));
      let finished=false;
      const finish=()=>{if(finished)return;finished=true;feed(decoder.end());if(buffer)consume(buffer,name);buffer=''};
      stream.on('end',finish);stream.on('close',finish);
    }
    const ended = new Promise((resolve, reject) => {
      let drain;
      child.once('error',reject);
      child.once('close',code=>{clearTimeout(drain);resolve(code)});
      // A detached Windows server may inherit an unused pipe handle. The setup
      // process exit is authoritative; drain its output, then close our readers.
      child.once('exit',()=>{drain=setTimeout(()=>{child.stdout.destroy();child.stderr.destroy()},1000)});
    });
    child.stdin.on('error', () => {});
    try{await lease.trackChild(child.pid)}catch(error){await stopTree(child.pid,'SIGKILL');await ended.catch(()=>{});throw error;}
    child.stdin.end(fileScript ? undefined : script);
    if (signal?.aborted) cancelled();
    const code = await ended;
    // Terminate lingering descendants before touching files; shell exit alone is insufficient.
    if (signal?.aborted || code !== 0) { await stopTree(child.pid, 'SIGKILL'); if (signal?.aborted) throw abortError(); const detail=npmUsage?'npm 仅返回帮助信息，安装参数未正确传入。':packageError==='ERR_PNPM_UNEXPECTED_STORE'?'ERR_PNPM_UNEXPECTED_STORE：现有依赖与当前 pnpm store 不一致，请重新检测依赖仓库后修复。':npmErrors.length?npmErrors.join('\n').slice(0,1800):[packageError,stderrTail.join('\n').slice(-800)].filter(Boolean).join('\n');throw Object.assign(Error(`安装失败：${phase}（退出码 ${code}）。`+(detail?'\n'+detail:'')),{code:packageError}); }
    check();
    if(validate && (receiptError || receipt?.runId!==runId))throw Error('安装器未返回本次执行的完整结果，未通过验收。');
    const value=validate ? await validate({receipt,env:childEnv,signal}) : undefined;
    check(); committed = true;log('Installation verified and committed\n');
    return {receipt,value,logFile};
  } catch (error) {
    error.logFile=logFile;try{log(`FAILED: ${error.message}\n`)}catch{}
    try{await stopTree(child?.pid,'SIGKILL');await preserveLogs()}catch(diagnosticError){try{log('Could not retain diagnostics: '+diagnosticError.message+'\n')}catch{}}
    error.diagnosticFiles=diagnosticFiles;
    if(!lease.owns()){const recovery=journal;journal=null;throw Object.assign(Error('安装锁归属已变化，未覆盖其他任务的文件。请保留恢复备份 '+recovery),{logFile,diagnosticFiles,cause:error});}
    if (touched) {
      try {
        await stopTree(child?.pid, 'SIGKILL');
        for (const pid of servers) await stopTree(pid, 'SIGKILL');
        onOutput('ROLLBACK 正在清理本次安装并恢复原有文件\n');
        for (const { target, backup, present } of snapshots.reverse()) {
          await fs.rm(target, { recursive: true, force: true, maxRetries:10, retryDelay:100 });
          if (present) { await fs.mkdir(path.dirname(target), { recursive: true }); await fs.cp(backup, target, { recursive: true, verbatimSymlinks: true }); }
        }
        for (const dir of [...new Set(createdParents)].sort((a,b) => b.length-a.length)) { try { await fs.rmdir(dir); } catch (e) { if (!['ENOENT','ENOTEMPTY','EEXIST'].includes(e.code)) throw e; } }
      } catch (restoreError) { const recovery = journal; journal = null; throw Object.assign(Error(`自动清理未完成，请保留恢复备份 ${recovery}：${restoreError.message}`),{logFile,diagnosticFiles,cause:error}); }
    }
    if(stoppedService&&restoreService)try{await restoreService();log('Previous Web service restored after rollback\n')}catch(restoreError){error.serviceRestoreFailed=true;error.message+='\n文件已回滚，但原服务未能恢复：'+restoreError.message;log('Service restore failed: '+restoreError.message+'\n')}
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancelled); clearTimeout(killTimer);
    // A failed Windows temp-directory cleanup must not leave an eternal lock.
    try{if (journal) await fs.rm(journal, { recursive: true, force: true, maxRetries:10,retryDelay:100 });}
    finally{await lease.release();}
  }
}
module.exports = { runInstallation, toolEnvironment };
