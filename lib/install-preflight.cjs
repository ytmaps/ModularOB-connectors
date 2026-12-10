// Built-ins only: this must also work before any connector is installed.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const https = require('node:https');
const {execFile} = require('node:child_process');
const installLock = require('./install-lock.cjs');
const npmTools = require('./install-npm.cjs');
const INSTALLER_REVISION = 'web-setup-20261210.1';
const REGISTRY = 'https://registry.npmjs.org/';
function abort(signal) {
  if (signal?.aborted) { const error=Error('安装已取消。');error.name='AbortError';throw error; }
}
function normalizedEnv(env, directories, platform=process.platform) {
  const key=Object.keys(env).find(key=>key.toLowerCase()==='path');
  const result={...env};
  for(const name of Object.keys(result))if(name.toLowerCase()==='path')delete result[name];
  const delimiter=platform==='win32'?';':':';
  result.PATH=[...new Set([...directories,...(env[key]||'').split(delimiter)].filter(Boolean))].join(delimiter);
  return result;
}
function directories(env=process.env, home=os.homedir(), platform=process.platform) {
  const key=Object.keys(env).find(key=>key.toLowerCase()==='path');
  const dirs=(env[key]||'').split(platform==='win32'?';':':').filter(Boolean);
  if(platform==='win32') {
    dirs.push(env.NVM_SYMLINK,env.NVM_HOME,path.join(env.ProgramFiles||'C:\\Program Files','nodejs'),
      path.join(env.APPDATA||path.join(home,'AppData','Roaming'),'npm'),path.join(home,'.npm-global'),
      path.join(env.LOCALAPPDATA||path.join(home,'AppData','Local'),'Programs','nodejs'),
      path.join(env.LOCALAPPDATA||path.join(home,'AppData','Local'),'Obsidian'));
  } else {
    try {for(const version of fs.readdirSync(path.join(home,'.nvm/versions/node')).sort((a,b)=>b.localeCompare(a,undefined,{numeric:true})))dirs.push(path.join(home,'.nvm/versions/node',version,'bin'));}catch{}
    dirs.push(path.join(home,'.npm-global/bin'),'/opt/homebrew/bin','/usr/local/bin',path.join(home,'.local/bin'));
  }
  return [...new Set(dirs.filter(Boolean))];
}
function findCommands(name, dirs, platform=process.platform) {
  const extensions=platform==='win32'?(name==='obsidian'?['.com','.cmd','.exe']:name==='node'?['.exe']:['.cmd','.exe']):[''];
  return dirs.flatMap(dir=>extensions.map(ext=>path.join(dir,name+ext))).filter(file=>{
    try{fs.accessSync(file,platform==='win32'?fs.constants.F_OK:fs.constants.X_OK);return fs.statSync(file).isFile();}catch{return false;}
  });
}
function run(executable,args,{env=process.env,signal,timeout=10000,platform=process.platform,cwd}={}) {
  abort(signal);
  const batch=platform==='win32'&&/\.(?:cmd|bat)$/i.test(executable);
  // Only fixed npm/Obsidian arguments use a batch shim. Never interpolate script text.
  const quote=value=>'"'+String(value).replace(/"/g,'""')+'"';
  return new Promise((resolve,reject)=>execFile(batch?(env.ComSpec||'cmd.exe'):executable,
    batch?['/d','/s','/c','"'+[executable,...args].map(quote).join(' ')+'"']:args,
    {env,signal,timeout,cwd,windowsHide:true,windowsVerbatimArguments:batch,maxBuffer:1024*1024},(error,stdout,stderr)=>{
      if(signal?.aborted){try{abort(signal)}catch(e){reject(e)};return;}
      if(error)reject(Error(`${path.basename(executable)} 执行失败（退出码 ${error.code}）：stderr=${JSON.stringify((stderr||'').slice(-1200))}；stdout=${JSON.stringify((stdout||'').slice(-1200))}；${error.message}`));
      else resolve(stdout.trim());
    }));
}
function version(value) {const m=String(value).trim().match(/^v?(\d+)\.(\d+)\.(\d+)$/);return m?m.slice(1).map(Number):null;}
function atLeast(actual,minimum) {
  const a=version(actual),b=version(minimum);if(!a||!b)return false;
  for(let i=0;i<3;i++)if(a[i]!==b[i])return a[i]>b[i];return true;
}
function satisfiesNode(actual,range) {
  // Fail closed if a future manifest uses a range the launcher cannot verify.
  const m=String(range).trim().match(/^>=\s*(\d+(?:\.\d+){0,2})$/);
  if(!m)throw Error(`无法自动验证 Node 要求 ${range}，请更新 CLI Commander 安装器。`);
  return atLeast(actual,[...m[1].split('.'),'0','0'].slice(0,3).join('.'));
}
function metadata(name,{signal,version='latest'}={}) {
  abort(signal);
  return new Promise((resolve,reject)=>{
    const request=https.get(REGISTRY+encodeURIComponent(name)+'/'+encodeURIComponent(version),{headers:{accept:'application/json','cache-control':'no-cache'}},response=>{
      if(response.statusCode!==200){response.resume();reject(Error(`npm 官方源返回 ${response.statusCode}（${name}）。`));return;}
      let text='';response.setEncoding('utf8');
      response.on('data',chunk=>{text+=chunk;if(text.length>1024*1024)request.destroy(Error('npm 元数据过大。'));});
      response.on('end',()=>{try{resolve(JSON.parse(text))}catch{reject(Error('npm 官方源返回无效 JSON。'))}});
      response.on('error',reject);
    });
    request.setTimeout(12000,()=>request.destroy(Error('npm 官方源请求超时。')));
    const cancel=()=>request.destroy(Object.assign(Error('安装已取消。'),{name:'AbortError'}));
    signal?.addEventListener('abort',cancel,{once:true});
    request.on('close',()=>signal?.removeEventListener('abort',cancel));request.on('error',reject);
  });
}
function readModuleStore(profile) {
  try {
    const text=fs.readFileSync(path.join(profile,'node_modules','.modules.yaml'),'utf8').replace(/^\uFEFF/,'');
    let value;
    if(text.trimStart().startsWith('{'))value=JSON.parse(text).storeDir;
    else {const raw=text.match(/^storeDir:\s*(.+?)\s*$/m)?.[1];value=raw?.startsWith('"')?JSON.parse(raw):raw?.startsWith("'")?raw.slice(1,-1).replace(/''/g,"'"):raw;}
    if(value===undefined)return null;
    if(typeof value!=='string'||!path.isAbsolute(value))throw Error('storeDir must be absolute');
    return path.normalize(value);
  }catch(error){if(error.code==='ENOENT')return null;throw Error('无法读取 Web profile 的依赖仓库记录：'+error.message);}
}
async function preflight(plugin,runtime,{signal,onCheck=()=>{},env=process.env,platform=process.platform,home=os.homedir(),execute=run,readMetadata=metadata,candidates,updateDsh=false}={}) {
  const checks=[];
  async function check(id,label,callback) {
    abort(signal);onCheck({id,label,status:'checking',detail:'检测中…'});
    try {const result=await callback();const row={id,label,status:'passed',detail:result.detail};checks.push(row);onCheck(row);return result;}
    catch(error){if(error.name==='AbortError')throw error;const row={id,label,status:'failed',detail:error.message};checks.push(row);onCheck(row);throw Object.assign(error,{checks});}
  }
  const dirs=directories(env,home,platform);
  await check('lock','安装任务状态',async()=>{const result=await installLock.ensureIdle(path.join(env.DSH_HOME||path.join(home,'.dsh'),'.web-install.lock'),{signal});return {detail:result.recovered?'已回收失效安装锁':'没有正在进行的安装任务'};});
  const node=await check('node','系统 Node.js',async()=>{
    for(const executable of candidates?.node||findCommands('node',dirs,platform)) {
      try {const selected=normalizedEnv(env,[path.dirname(executable),...dirs],platform);const text=await execute(executable,['--version'],{env:selected,platform,signal});
        if(atLeast(text,'24.9.0'))return {executable,env:selected,version:text.replace(/^v/,''),detail:`Node.js ${text.replace(/^v/,'')}`};
      }catch(error){if(signal?.aborted)throw error;}
    }
    throw Error('未找到可运行的系统 Node.js ≥24.9.0。请安装新版 Node.js，并重启 Obsidian。');
  });
  const npm=await check('npm','npm 命令',async()=>{
    let detail='';
    for(const executable of candidates?.npm||findCommands('npm',directories(node.env,home,platform),platform)) {
      try {const cliJs=platform==='win32'?npmTools.cliEntry(executable):null;const v=await execute(cliJs?node.executable:executable,cliJs?[cliJs,'--version']:['--version'],{env:node.env,platform,signal});if(version(v))return {executable,cliJs,detail:`npm ${v}`};detail=v;}catch(error){if(signal?.aborted)throw error;detail=error.message;}
    }
    throw Error('未找到可用的 npm。请修复 Node.js/npm 安装后重试。'+(detail?'\n检测详情：'+detail:''));
  });
  const obsidian=await check('obsidian','Obsidian 安装程序和 CLI',async()=>{
    let failure='Obsidian CLI 不可用，请在“设置 → 通用 → 命令行界面”开启并注册 CLI。';
    for(const executable of candidates?.obsidian||findCommands('obsidian',dirs,platform)) {
      try {
        const output=await execute(executable,['version'],{env:node.env,platform,signal});
        const installer=output.match(/installer\s+(\d+\.\d+\.\d+)/i)?.[1];
        if(!installer||!atLeast(installer,'1.12.7')){failure=`Obsidian 安装程序需要 ≥1.12.7（检测结果：${installer||'无法读取'}）。请更新安装程序。`;continue;}
        const vault=plugin.app.vault,base=vault.adapter.basePath||vault.adapter.getBasePath?.();
        const name=vault.getName?.()||path.basename(base);
        const actual=await execute(executable,[`vault=${name}`,'vault','info=path'],{env:node.env,platform,signal,cwd:base});
        const normalize=value=>{try{return fs.realpathSync(value.trim())}catch{return path.resolve(value.trim())}};
        const a=normalize(actual),b=normalize(base);
        if((platform==='win32'?a.toLowerCase():a)!==(platform==='win32'?b.toLowerCase():b)){failure='Obsidian CLI 未能连接当前仓库，请重新注册 CLI 并重试。';continue;}
        return {executable,vault:name,detail:`安装程序 ${installer}，CLI 已连接当前仓库`};
      }catch(error){if(signal?.aborted)throw error;failure=error.message;}
    }
    throw Error(failure);
  });
  const prefix=await check('npm-path','npm 安装目录',async()=>{
    const result=platform==='win32'?npmTools.prefix(await execute(node.executable,[npm.cliJs,'config','get','prefix'],{env:node.env,platform,signal}),platform):path.join(home,'.npm-global');
    npmTools.writable(result);return {value:result,detail:result};
  }).then(result=>result.value);
  const cli=path.join(prefix,platform==='win32'?'dsh.cmd':'bin/dsh');
  let installed;
  if(!updateDsh&&typeof runtime.inspectInstallation==='function')installed=await runtime.inspectInstallation({env:node.env,candidatePaths:[cli]});
  let pnpm;
  const toolDirs=[path.dirname(cli),...directories(node.env,home,platform)];
  for(const executable of candidates?.pnpm||findCommands('pnpm',toolDirs,platform))try{
    const v=await execute(executable,['--version'],{env:node.env,platform,signal});
    if(atLeast(v,'12.23.0')){pnpm={executable,version:v};break;}
  }catch(error){if(signal?.aborted)throw error;}
  const pinned={};
  if(installed?.cli?.installed&&/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(installed.cli.version))pinned['@deepseek-ai/dsh']=installed.cli.version;
  if(pnpm)pinned.pnpm=pnpm.version;
  const targets=await check('registry','npm 官方源及版本兼容性',async()=>{
    const names=['@deepseek-ai/dsh','modularob-connectors','pnpm'];
    const manifests=await Promise.all(names.map(name=>readMetadata(name,{signal,version:pinned[name]||'latest'})));
    for(let i=0;i<names.length;i++) {
      const pkg=manifests[i];
      if(pinned[names[i]]&&pkg?.version!==pinned[names[i]])throw Error(`npm ${names[i]} 未返回已安装版本的元数据。`);
      if(pkg?.name!==names[i]||!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(pkg.version)||pkg.deprecated)throw Error(`npm ${names[i]} 的 latest 元数据无效。`);
      if(!satisfiesNode(node.version,pkg.engines?.node||'>=0.0.0'))throw Error(`Node.js ${node.version} 不满足 ${pkg.name}@${pkg.version} 的要求 ${pkg.engines.node}。请更新 Node.js。`);
    }
    if(!manifests[1].dsh?.bundle||!version(manifests[1].version)||!atLeast(manifests[2].version,'12.23.0'))throw Error('npm latest 的连接器或 pnpm 不满足安装要求。');
    return {dsh:manifests[0].version,connector:manifests[1].version,pnpm:manifests[2].version,detail:`${pinned['@deepseek-ai/dsh']?'复用 DSH':'安装 DSH'} ${manifests[0].version} / 连接器 ${manifests[1].version}`};
  });
  const profile=path.join(env.DSH_HOME||path.join(home,'.dsh'),'profiles','web');
  const store=await check('store','pnpm 依赖仓库',async()=>{
    const recorded=readModuleStore(profile);
    if(!pnpm)return {rebuild:!!recorded,detail:recorded?'需要更新 pnpm，将备份后重建当前 profile 依赖':'沿用 pnpm 默认稳定仓库'};
    if(!fs.existsSync(profile))return {rebuild:false,detail:'首次安装沿用 pnpm 稳定仓库'};
    const current=await execute(pnpm.executable,['store','path'],{env:node.env,platform,signal,cwd:profile});
    if(!path.isAbsolute(current)||/dsh-install-transaction-[^/\\]+[/\\]pnpm-store(?:[/\\]|$)/.test(current))throw Error('pnpm 当前 store 指向无效或临时目录，请修正 profile / 环境中的 store 配置。');
    const normalize=value=>{let result;try{result=fs.realpathSync(value)}catch{result=path.resolve(value)}return platform==='win32'?result.toLowerCase():result;};
    const rebuild=!!recorded&&normalize(recorded)!==normalize(current);
    return {rebuild,detail:rebuild?'store 已变化，将备份后重建 Web 依赖，保留其他插件和设置':`沿用 ${current}`};
  });
  await check('port','DSH Web 端口 30890',async()=>{const result=await runtime.checkPort();if(!result.ok)throw Error(result.detail);return {detail:result.detail}});
  abort(signal);
  return {checks,targets,obsidian,node,cli,modifyTools:!pinned['@deepseek-ai/dsh']||!pnpm,rebuildProfile:store.rebuild,env:{...node.env,DSH_NODE_DIR:path.dirname(node.executable),DSH_NODE_EXECUTABLE:node.executable,DSH_NPM_CLI_JS:npm.cliJs||'',DSH_NPM_PREFIX:prefix,DSH_NPM_EXECUTABLE:npm.executable,DSH_PNPM_EXECUTABLE:pnpm?.executable||'',DSH_CLI_EXECUTABLE:cli,DSH_TARGET_CLI_VERSION:targets.dsh,DSH_TARGET_CONNECTOR_VERSION:targets.connector,DSH_TARGET_PNPM_VERSION:targets.pnpm}};
}
async function verify(runtime,plan,{receipt,signal,identify}={}) {
  abort(signal);
  if(!receipt||receipt.port!==30890||receipt.connectorVersion!==plan.targets.connector||receipt.dshVersion!==plan.targets.dsh)throw Error('安装器没有返回本次完整安装的有效结果，未通过验收。');
  const installation=await runtime.inspectInstallation({env:plan.env,candidatePaths:plan.cli?[plan.cli]:undefined});
  if(!installation.cli.installed||installation.cli.version!==plan.targets.dsh)throw Error('安装后 DSH CLI 无法运行或版本不匹配。');
  if(!installation.connector.installed||installation.connector.version!==plan.targets.connector)throw Error('安装后连接器文件缺失或版本不匹配。');
  const url=runtime.readUrl();
  if(Number(runtime.parseUrl(url)?.port)!==30890||!(await runtime.isRunning(url)))throw Error('DSH Web 未通过 30890 服务认证，安装尚未就绪。');
  if(identify && !(await identify(runtime,{allowInstallLock:true})))throw Error('无法确认本次 DSH Web 的监听进程，未通过验收。');
  abort(signal);return {url,installation};
}
async function openViewer(plugin,runtime,{plan,execute=run,timeout=5000}={}) {
  const url=runtime.readUrl();
  if(Number(runtime.parseUrl(url)?.port)!==30890)throw Error('没有有效的 DSH Web 服务地址。');
  if(await runtime.reuseViewer(plugin.app,url,{forceReload:plugin._modularobForceViewerReload===true}))return true;
  const env=plan?.env||process.env;
  const executables=plan?.obsidian?.executable?[plan.obsidian.executable]:findCommands('obsidian',directories(env));
  const vault=plugin.app.vault.getName?.()||path.basename(plugin.app.vault.adapter.basePath);
  for(const executable of executables) {
    try {
      await execute(executable,[`vault=${vault}`,'web',`url=${url}`,'newtab'],{env});
      const deadline=Date.now()+timeout;
      while(Date.now()<deadline){if(await runtime.reuseViewer(plugin.app,url))return true;await new Promise(resolve=>setTimeout(resolve,100))}
    }catch{}
  }
  throw Error('Obsidian CLI 未能打开 Web 页面。请在设置中启用并重新注册 CLI，然后重试。');
}
module.exports = {INSTALLER_REVISION,preflight,verify,run,findCommands,directories,normalizedEnv,atLeast,satisfiesNode,openViewer,readModuleStore};
