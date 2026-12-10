// Exercise the production Modal -> preflight -> transaction -> .ps1 -> verifier chain.
// Native fixture .cmd tools replace downloads; only their own loopback server is started.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import syncFs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
import ui from '../scripts/install-modal.cjs'
import preflight from '../lib/install-preflight.cjs'
import transaction from '../lib/install-transaction.cjs'
import baseRuntime from '../lib/web-runtime.cjs'
import service from '../lib/web-service.cjs'

for(const mode of ['success','noop','bad-auth','syntax-error'])test(`Windows production installation chain: ${mode}`,{skip:process.platform!=='win32',timeout:60000},async context=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'完整安装 (无密码)（中文） with spaces-'))
 let runtime
 try {
  const bin=path.join(root,'bin'),dshHome=path.join(root,'dsh'),state=path.join(dshHome,'obsidian-web')
  await fs.mkdir(bin)
  const node=path.join(bin,'node.exe');await fs.copyFile(process.execPath,node)
  const cli=path.join(bin,'fixture-cli.cjs'),calls=path.join(root,'calls.jsonl'),viewer=path.join(root,'viewer-opened')
  const command=(name)=>`@echo off\r\n"%~dp0node.exe" "%~dp0fixture-cli.cjs" ${name} %*\r\nexit /b %errorlevel%\r\n`
  for(const name of ['npm','pnpm','obsidian'])await fs.writeFile(path.join(bin,name+'.cmd'),command(name))
  // PowerShell prefers .ps1 for an unqualified npm invocation. That path must
  // never be used by the installer, including calls made inside its function.
  await fs.writeFile(path.join(bin,'npm.ps1'),'& "$PSScriptRoot/node.exe" "$PSScriptRoot/fixture-cli.cjs" npm.ps1 @args\nexit 1\n')
  await fs.writeFile(cli,`
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const [tool,...args]=process.argv.slice(2),env=process.env;
fs.appendFileSync(env.FIXTURE_CALLS,JSON.stringify({tool,args})+'\\n');
if(tool==='npm.ps1'){console.log('npm <command>');process.exitCode=1;}
else if(tool==='npm') {
 if(args[0]==='--version')console.log('11.0.0');
 else if(args[0]==='config')console.log(env.FIXTURE_BIN);
 else if(args[0]==='view')console.log(JSON.stringify(args.includes('engines.node')?'>=24.9.0':args[1].startsWith('@deepseek-ai/dsh')?'0.2.2-rc.5':args[1].startsWith('pnpm')?'12.26.0':'0.6.14'));
 else if(args[0]==='install'){console.error('npm warning fixture: non-fatal stderr');fs.writeFileSync(path.join(env.FIXTURE_BIN,'dsh.cmd'),${JSON.stringify(command('dsh'))});}
 else process.exit(9);
} else if(tool==='pnpm')console.log('12.26.0');
else if(tool==='obsidian') {
 if(args.includes('version'))console.log('1.12.7 (installer 1.12.7)');
 else if(args.includes('info=path'))console.log(env.FIXTURE_ROOT);
 else if(args.includes('web'))fs.writeFileSync(env.FIXTURE_VIEWER,'open');
 else process.exit(8);
} else if(tool==='dsh') {
 if(args[0]==='--version')console.log('0.2.2-rc.5');
 else if(args[0]==='plugin') {
  const profile=path.join(env.DSH_HOME,'profiles/web'),pkg=path.join(profile,'node_modules/modularob-connectors');
  fs.mkdirSync(pkg,{recursive:true});
  fs.writeFileSync(path.join(profile,'package.json'),JSON.stringify({dependencies:{'modularob-connectors':'0.6.14'}}));
  fs.writeFileSync(path.join(pkg,'package.json'),JSON.stringify({name:'modularob-connectors',version:'0.6.14',main:'index.js',dsh:{bundle:{patch:'cordis.patch.yml'}}}));
  fs.writeFileSync(path.join(pkg,'index.js'),'');fs.writeFileSync(path.join(pkg,'cordis.patch.yml'),'[]');
  fs.cpSync(env.FIXTURE_VENDOR,path.join(pkg,'lib/vendor/yaml'),{recursive:true});
 } else if(args[0]==='web') {
  const server=http.createServer((req,res)=>{if(env.FIXTURE_MODE!=='bad-auth'&&req.url==='/?token=fixture'){res.writeHead(303,{location:'./','set-cookie':'dsh-auth-fixture=ok; HttpOnly'})}else res.writeHead(401);res.end()});
  server.listen(30890,'127.0.0.1',()=>console.log('http://127.0.0.1:30890/?token=fixture'));
 }
}
`)
  const npmRoot=path.join(bin,'node_modules/npm');await fs.mkdir(path.join(npmRoot,'bin'),{recursive:true})
  await fs.writeFile(path.join(npmRoot,'package.json'),JSON.stringify({name:'npm',bin:{npm:'bin/npm-cli.cjs'}}))
  await fs.writeFile(path.join(npmRoot,'bin/npm-cli.cjs'),`process.argv.splice(2,0,'npm');require(${JSON.stringify(cli)});`)
  const env={...preflight.normalizedEnv(process.env,[bin]),DSH_HOME:dshHome,FIXTURE_ROOT:root,FIXTURE_BIN:bin,FIXTURE_CALLS:calls,FIXTURE_MODE:mode,FIXTURE_VIEWER:viewer,FIXTURE_VENDOR:fileURLToPath(new URL('../lib/vendor/yaml',import.meta.url))}
  runtime={...baseRuntime,stateDir:()=>state,
   readUrl:()=>{try{return syncFs.readFileSync(path.join(state,'url'),'utf8').trim()}catch{return ''}},
   inspectInstallation:options=>baseRuntime.inspectInstallation({...options,env:options?.env||env,candidatePaths:[path.join(bin,'dsh.cmd')]}),
   checkPort:()=>baseRuntime.checkPort({url:''})}
  const webview={getURL:()=> 'http://127.0.0.1:30890/',executeJavaScript:async()=>true,loadURL:async()=>{}}
  let result;const progress=[]
  const plugin={settings:{},register(){},saveSettings:async()=>{},app:{vault:{getName:()=> '测试 vault',adapter:{basePath:root}},workspace:{getLeavesOfType:()=>syncFs.existsSync(viewer)?[{view:{webview}}]:[],revealLeaf:async()=>{}}},
   _createDshInstallModal(cancel){context.signal.addEventListener('abort',cancel,{once:true});return {open(){},setCheck(row){if(row.status!=='checking')console.log('[Windows '+mode+'] '+row.id+': '+row.status)},setDiagnostic(){},setProgress(percent,text){progress.push({percent,text});console.log('[Windows '+mode+'] '+percent+' '+text)},finish(ok,message){result={ok,message};console.log('[Windows '+mode+'] result: '+ok+' '+message)}}}}
  const readMetadata=async name=>({name,version:name==='@deepseek-ai/dsh'?'0.2.2-rc.5':name==='pnpm'?'12.26.0':'0.6.14',engines:{node:'>=24.9.0'},dsh:{bundle:true}})
  let script=await fs.readFile(new URL('../installers/dsh-web.ps1',import.meta.url),'utf8')
  if(mode==='noop')script='Write-Host "PROGRESS 100 pretend complete"\n'
  if(mode==='syntax-error')script='if (\n'
  await ui.install(plugin,{}, {script,revision:preflight.INSTALLER_REVISION,notice(){},
   preflight:options=>preflight.preflight(plugin,runtime,{...options,env,readMetadata,candidates:{node:[node],npm:[path.join(bin,'npm.cmd')],obsidian:[path.join(bin,'obsidian.cmd')]}}),
   beforeInstall:signal=>service.stop(runtime,{signal}),
   runInstallation:options=>transaction.runInstallation({...options,targets:[path.join(bin,'dsh.cmd'),path.join(dshHome,'profiles/web'),state]}),
   validate:(plan,info)=>preflight.verify(runtime,plan,{...info,identify:service.identify}),
   onReady:async(value,plan)=>preflight.openViewer(plugin,runtime,{plan}),
  })
  if(mode==='success') {
   assert.equal(result.ok,true,result.message);assert.equal(plugin.settings.dshWebInstalled,true)
   assert.ok(progress.some(p=>p.percent===50));assert.ok(progress.some(p=>p.percent===75));assert.ok(progress.some(p=>p.percent===92))
   const operations=(await fs.readFile(calls,'utf8')).trim().split('\n').map(JSON.parse)
   assert.ok(operations.some(o=>o.tool==='npm'&&o.args[0]==='install'))
   assert.ok(operations.some(o=>o.tool==='npm'&&o.args[0]==='config'))
   assert.equal(operations.some(o=>o.tool==='npm.ps1'),false,'PowerShell shim must not reparse the install arguments')
   assert.ok(operations.some(o=>o.tool==='npm'&&o.args.includes('--allow-scripts=pnpm,@deepseek-ai/dsh-subprocess-local,koffi,node-pty,protobufjs')))
   assert.ok(operations.some(o=>o.tool==='dsh'&&o.args[0]==='plugin'))
   assert.ok(operations.some(o=>o.tool==='obsidian'&&o.args.includes('web')))
   await service.stop(runtime)
  } else {
   assert.equal(result.ok,false,result.message);assert.notEqual(plugin.settings.dshWebInstalled,true)
   await assert.rejects(fs.stat(path.join(dshHome,'profiles/web')),{code:'ENOENT'})
   assert.equal((await fs.readdir(path.join(dshHome,'logs/web-install'))).length,1)
  }
 }finally{
  try{const logDir=path.join(root,'dsh/logs/web-install');for(const file of await fs.readdir(logDir))console.log((await fs.readFile(path.join(logDir,file),'utf8')).slice(-2500))}catch{}
  // Only the PID saved by this isolated fixture can be cleaned up here.
  try{const pid=syncFs.readFileSync(path.join(runtime.stateDir(),'pid'),'utf8').trim();if(/^\d+$/.test(pid))execFileSync('taskkill',['/PID',pid,'/T','/F'],{stdio:'ignore'})}catch{}
  await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100})
 }
})
