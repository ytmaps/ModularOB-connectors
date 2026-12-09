// Built-ins only; shared by the launcher, preflight and transaction runner.
const fs = require('node:fs/promises');
const sync = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const {execFile} = require('node:child_process');
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
const exec = (command,args) => {
  const parameters=[...args],index=parameters.indexOf('-Command');
  if(command==='powershell.exe'&&index>=0)parameters[index+1]='[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; '+parameters[index+1];
  return new Promise((resolve,reject)=>execFile(command,parameters,{encoding:'utf8',env:{...process.env,LC_ALL:'C'},windowsHide:true,timeout:8000,maxBuffer:1024*1024},(error,stdout)=>error?reject(error):resolve(stdout.trim())));
};
const aborted = signal => {if(signal?.aborted)throw Object.assign(Error('安装已取消。'),{name:'AbortError'});};
async function processIdentity(pid) {
  if(!Number.isSafeInteger(pid)||pid<=0)throw Error('Invalid lock PID');
  try{process.kill(pid,0)}catch(error){if(error.code==='ESRCH')return null;if(error.code!=='EPERM')throw error;}
  try{
    if(process.platform==='win32'){
      const text=await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',`$ErrorActionPreference='Stop'; $p=Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if($p){@{pid=$p.Id;start=$p.StartTime.ToUniversalTime().ToString('o')}|ConvertTo-Json -Compress}`]);
      return text?JSON.parse(text):null;
    }
    const start=await exec('ps',['-p',String(pid),'-o','lstart=']);return start?{pid,start}:null;
  }catch(error){try{process.kill(pid,0)}catch(e){if(e.code==='ESRCH')return null;}throw Error('无法核实安装任务进程身份：'+error.message);}
}
let bootPromise,selfPromise;
function bootInfo(){return bootPromise||=(async()=>{
  if(process.platform==='win32'){
    const key=await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop'; (Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToUniversalTime().ToString('o')"]);
    const at=Date.parse(key);if(!Number.isFinite(at))throw Error('无法读取系统启动时间');return {key,at};
  }
  if(process.platform==='darwin'){
    const key=await exec('sysctl',['-n','kern.boottime']),match=key.match(/sec\s*=\s*(\d+),\s*usec\s*=\s*(\d+)/);
    if(!match)throw Error('无法读取系统启动时间');return {key:match[1]+':'+match[2],at:Number(match[1])*1000+Number(match[2])/1000};
  }
  const key=(await fs.readFile('/proc/sys/kernel/random/boot_id','utf8')).trim();
  const at=Number((await fs.readFile('/proc/stat','utf8')).match(/^btime (\d+)$/m)?.[1])*1000;
  if(!key||!Number.isFinite(at))throw Error('无法读取系统启动时间');return {key,at};
})().catch(error=>{bootPromise=null;throw error;});}
async function managedInstallers(journal) {
  let rows;
  if(process.platform==='win32'){
    const text=await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop'; @(Get-CimInstance Win32_Process | Where-Object {$_.Name -match '^(powershell|pwsh|sh|bash|node|cmd|npm|pnpm|dsh)\\.exe$'} | Select-Object ProcessId,CommandLine) | ConvertTo-Json -Compress"]);
    const result=text?JSON.parse(text):[];rows=(Array.isArray(result)?result:[result]).map(p=>({pid:p.ProcessId,command:p.CommandLine||''}));
  }else rows=(await exec('ps',['-axo','pid=,command='])).split('\n').map(line=>{const m=line.match(/^\s*(\d+)\s+(.+)$/);return {pid:Number(m?.[1]),command:m?.[2]||''};});
  const normalize=value=>process.platform==='win32'?value.replace(/\\/g,'/').toLowerCase():value;
  return rows.filter(p=>{
    if(p.pid===process.pid)return false;
    const dedicated=/dsh-install-transaction-[^/\\\s]+[/\\]install\.(?:ps1|sh)(?:["\s]|$)/i.test(p.command)&&(!journal||normalize(p.command).includes(normalize(journal)));
    const packageTask=/(?:pnpm|npm|dsh)(?:-cli)?(?:\.(?:js|cjs|cmd))?["\s]/i.test(p.command)&&/\b(?:install|add|update|remove)\b/.test(p.command)&&/(?:modularob-connectors|@deepseek-ai[/\\]dsh|\bpnpm@)/.test(p.command);
    return dedicated||packageTask;
  });
}
async function legacyOwnerGone(snapshot){
  // Old launchers did not write an owner. Within the same boot, require a
  // complete Obsidian restart, not an arbitrary elapsed-time threshold.
  if(!/obsidian/i.test(process.execPath))return false;
  const since=Math.max(snapshot.born,snapshot.modified);
  if(process.platform==='win32'){
    const text=await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop'; @(Get-CimInstance Win32_Process | Where-Object {$_.Name -like 'Obsidian*'} | ForEach-Object {$_.CreationDate.ToUniversalTime().ToString('o')}) | ConvertTo-Json -Compress"]);
    const rows=text?JSON.parse(text):[];return (Array.isArray(rows)?rows:[rows]).every(value=>Number.isFinite(Date.parse(value))&&Date.parse(value)>since);
  }
  const rows=(await exec('ps',['-axo','pid=,lstart=,command='])).split('\n');
  return rows.filter(line=>/Obsidian\.app\/Contents|Obsidian Helper/.test(line)).every(line=>{
    const match=line.match(/^\s*\d+\s+(.{24})\s/);const stamp=Date.parse(match?.[1]);return Number.isFinite(stamp)&&stamp>since;
  });
}
async function read(directory){
  let stat;try{stat=await fs.lstat(directory)}catch(error){if(error.code==='ENOENT')return null;throw error;}
  if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('安装锁路径不是有效目录，未自动删除：'+directory);
  let owner=null;try{owner=JSON.parse(await fs.readFile(path.join(directory,'owner.json'),'utf8'))}catch(error){if(error.code!=='ENOENT'&&!(error instanceof SyntaxError))throw error;}
  const valid=owner?.schema===1&&typeof owner.token==='string'&&/^[a-f0-9-]{36}$/i.test(owner.token)&&Number.isSafeInteger(owner.owner?.pid)&&typeof owner.owner.start==='string'&&typeof owner.boot?.key==='string';
  const key=valid?owner.token:crypto.createHash('sha256').update([stat.dev,stat.ino,stat.birthtimeMs,directory].join(':')).digest('hex');
  return {owner:valid?owner:null,key,dev:stat.dev,ino:stat.ino,born:stat.birthtimeMs,modified:stat.mtimeMs};
}
function same(a,b){return !!a&&!!b&&a.key===b.key&&a.dev===b.dev&&a.ino===b.ino&&a.born===b.born;}
async function archive(directory,snapshot,reason){
  // A retained nonempty destination is also a race fence: two reclaimers with
  // the same old token can never rename a newly acquired lock over it.
  const history=path.join(path.dirname(directory),'.web-install-lock-history');
  await fs.mkdir(history,{recursive:true});if((await fs.lstat(history)).isSymbolicLink())throw Error('安装锁历史目录不能是符号链接');
  if(!same(snapshot,await read(directory)))return false;
  try{await fs.writeFile(path.join(directory,'.recovery-fence'),JSON.stringify({reason,at:Date.now()}),{flag:'wx',mode:0o600})}catch(error){if(error.code!=='EEXIST')throw error;}
  if(!same(snapshot,await read(directory)))return false;
  const destination=path.join(history,snapshot.key);
  try{await fs.rename(directory,destination);return true}catch(error){
    if(['ENOENT','EEXIST','ENOTEMPTY'].includes(error.code))return false;
    if(['EPERM','EACCES'].includes(error.code)){try{if((await fs.readdir(destination)).length)return false}catch{}}
    throw error;
  }
}
function busy(message){return Object.assign(Error(message),{code:'DSH_INSTALL_BUSY'});}
async function ensureIdle(directory,{signal,inspect=processIdentity,boot=bootInfo,scan=managedInstallers,legacyGone=legacyOwnerGone}={}){
  aborted(signal);let recovered=false;
  for(let attempt=0;attempt<5;attempt++){
    const snapshot=await read(directory);if(!snapshot)return {recovered};
    const currentBoot=await boot();aborted(signal);
    const owner=snapshot.owner;
    if(owner){
      if(owner.state!=='released'){
        const active=await inspect(owner.owner.pid);
        if(active?.start===owner.owner.start)throw busy(`已有 DSH Web 安装或后台清理正在进行（PID ${active.pid}），请等待其完成。`);
        for(const child of owner.children||[]){if(!child.start&&owner.boot.key!==currentBoot.key)continue;const active=await inspect(child.pid);const reused=active&&!child.start&&Number.isFinite(child.createdAt)&&Date.parse(active.start)>child.createdAt+1000;if(active&&!reused&&(!child.start||active.start===child.start))throw busy(`上次 DSH Web 安装进程仍在运行（PID ${active.pid}），未清除安装锁。`);}
      }
    }else if(Math.max(snapshot.born,snapshot.modified)>=currentBoot.at&&!(await legacyGone(snapshot))){
      throw Object.assign(Error('旧版安装锁缺少进程记录，暂时无法确认归属。请完全退出 Obsidian 后重新打开再试；已保留锁和安装文件。'),{code:'DSH_INSTALL_LOCK_UNKNOWN'});
    }
    const active=await scan(owner?.journal);aborted(signal);
    if(active.length)throw busy(`检测到 DSH Web 安装进程仍在运行（PID ${active[0].pid}），未清除安装锁。`);
    if(await archive(directory,snapshot,owner?.state==='released'?'released':'abandoned'))recovered=true;
    else await wait(20);
  }
  throw busy('安装锁状态正在变化，请稍后重试。');
}
async function acquire(directory,{signal,runId,onLost=()=>{}}={}){
  aborted(signal);
  const [owner,boot]=await Promise.all([selfPromise||=processIdentity(process.pid).catch(error=>{selfPromise=null;throw error}),bootInfo()]);
  if(!owner){selfPromise=null;throw Error('无法读取当前安装进程身份');}
  let recovered=false;
  for(let attempt=0;attempt<5;attempt++){
    aborted(signal);
    try{await fs.mkdir(directory);break}catch(error){if(error.code!=='EEXIST')throw error;recovered=(await ensureIdle(directory,{signal})).recovered||recovered;if(attempt===4)throw busy('安装锁状态正在变化，请稍后重试。');}
  }
  const record={schema:1,token:crypto.randomUUID(),runId,owner,boot,state:'active',createdAt:Date.now(),heartbeatAt:Date.now(),children:[]};
  let closed=false,lost=null,queue=Promise.resolve();
  const owns=()=>{try{return JSON.parse(sync.readFileSync(path.join(directory,'owner.json'),'utf8')).token===record.token}catch{return false}};
  const write=async(initial=false)=>{
    if(!initial&&!owns())throw Error('安装锁归属发生变化，已停止本次操作。');
    const temporary=path.join(directory,'owner-'+crypto.randomUUID()+'.tmp');
    try{await fs.writeFile(temporary,JSON.stringify(record),{flag:'wx',mode:0o600});await fs.rename(temporary,path.join(directory,'owner.json'));}finally{await fs.rm(temporary,{force:true})}
  };
  try{await write(true)}catch(error){try{await fs.rmdir(directory)}catch{}throw error;}
  const update=changes=>{const operation=queue.then(async()=>{if(closed)return;Object.assign(record,changes,{heartbeatAt:Date.now()});await write()});queue=operation.catch(error=>{lost=error;try{onLost(error)}catch{}});return operation;};
  const timer=setInterval(()=>{void update({}) .catch(()=>{})},2000);timer.unref?.();
  return {
    recovered,owns,
    check(){if(lost||!owns())throw lost||Error('安装锁归属发生变化，已停止本次操作。');},
    update,
    async trackChild(pid){if(!Number.isSafeInteger(pid))return;await update({children:[{pid,start:null,createdAt:Date.now()}]});const child=await processIdentity(pid);await update({children:child?[child]:[]});},
    async release(){
      if(closed)return;closed=true;clearInterval(timer);await queue;
      if(!owns())return;
      record.state='released';record.children=[];record.heartbeatAt=Date.now();
      try{await write()}finally{const snapshot=await read(directory);if(snapshot?.owner?.token===record.token)await archive(directory,snapshot,'released');}
    },
  };
}
module.exports = { acquire, ensureIdle, processIdentity, bootInfo };
