import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import transaction from '../lib/install-transaction.cjs'
import ui from '../scripts/install-modal.cjs'
const flow=overrides=>{
 const context={script:'',notice(){},preflight:async()=>({env:{...process.env}}),validate:async()=>({url:'http://127.0.0.1:30890/?token=fixture'}),onReady:async()=>true,...overrides}
 const run=context.runInstallation
 if(run)context.runInstallation=async options=>{await options.beforeInstall?.(options.signal);if(options.signal?.aborted)throw Object.assign(Error('cancelled'),{name:'AbortError'});return run(options)}
 return context
}

for (const mode of ['cancel', 'failure', 'success']) {
  test(`installation transaction ${mode} restores old files and removes new artifacts`, { timeout: 15000 }, async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'install-rollback-test-'))
    try {
      const existing = path.join(root, 'prefix'), added = path.join(root, 'web/node_modules')
      await fs.mkdir(existing); await fs.writeFile(path.join(existing,'original'), 'keep')
      if (process.platform !== 'win32') await fs.symlink('original', path.join(existing,'link'))
      const controller = new AbortController()
      const code = `const fs=require('node:fs'),path=require('node:path');
        const root=process.env.TEST_ROOT;
        fs.mkdirSync(path.join(root,'web/node_modules'),{recursive:true});
        fs.writeFileSync(path.join(root,'prefix/original'),'changed');
        fs.writeFileSync(path.join(root,'web/node_modules/partial'),'partial');
        ${mode === 'cancel' ? `require('node:child_process').spawn(process.execPath,['-e',"setTimeout(()=>require('node:fs').writeFileSync(process.env.TEST_ROOT+'/prefix/original','late'),700)"],{stdio:'inherit'});` : ''}
        console.log('PROGRESS 8 Installing');
        ${mode === 'cancel' ? 'setInterval(()=>{},1000);' : mode === 'failure' ? 'process.exit(1);' : 'process.exit(0);'}`
      const run = transaction.runInstallation({ script: '', command: process.execPath, args: ['-e',code], cwd: root, env: { ...process.env, DSH_HOME: path.join(root,'state'), TEST_ROOT: root }, targets: [existing, added], signal: controller.signal,
        onOutput: line => { if (mode === 'cancel' && line.startsWith('PROGRESS')) controller.abort() },
      })
      if (mode === 'success') await run
      else await assert.rejects(run, mode === 'cancel' ? { name:'AbortError' } : /安装失败/)
      if (mode === 'cancel') await new Promise(resolve=>setTimeout(resolve,800))
      assert.equal(await fs.readFile(path.join(existing,'original'),'utf8'),mode === 'success' ? 'changed' : 'keep')
      if (process.platform !== 'win32') assert.equal(await fs.readlink(path.join(existing,'link')), 'original')
      if (mode !== 'success') await assert.rejects(fs.stat(added), {code:'ENOENT'})
      await assert.rejects(fs.stat(path.join(root,'state/.web-install.lock')), {code:'ENOENT'})
    } finally { await fs.rm(root,{recursive:true,force:true}) }
  })
}

test('cancel and Escape dismiss immediately while cleanup runs independently', () => {
  const calls=[]
  class Modal { close(){calls.push('closed')} }
  const modal = new (ui.createModal({Modal}))({},()=>{calls.push('cancelled')})
  modal.stageEl={setText(){throw Error('A dismissed modal must not be updated')}}
  modal.close();modal.close()
  assert.deepEqual(calls,['closed','cancelled'])
  assert.equal(modal.dismissed,true)
  modal.finish(false,'后台清理完成')
  modal.setProgress(50,'Late progress')
  assert.deepEqual(calls,['closed','cancelled'])
})

test('plugin remains busy until cancellation cleanup settles', async () => {
  let cleanup, modal, aborted=false,started
  const entered=new Promise(resolve=>{started=resolve})
  const gate=new Promise(resolve=>{cleanup=resolve})
  const plugin={app:{vault:{adapter:{basePath:'/tmp'}}},settings:{},register(){},_createDshInstallModal(cancel){modal={open(){},finish(ok,text){this.result={ok,text}},cancel};return modal}}
  const run=ui.install(plugin,{}, flow({runInstallation:async({signal})=>{signal.addEventListener('abort',()=>{aborted=true});started();await gate;const error=Error('cancelled');error.name='AbortError';throw error}}))
  await entered
  modal.cancel();assert.equal(aborted,true);assert.equal(plugin._dshInstalling,true);assert.equal(plugin._dshCleaning,true)
  cleanup();await run
  assert.equal(plugin._dshInstalling,false);assert.equal(plugin._dshCleaning,false);assert.equal(modal.result.ok,false)
  assert.match(modal.result.text,/已清理/)
})

test('installation stops the old service before package mutation and reloads after commit', async () => {
  const calls=[]
  const plugin={app:{vault:{adapter:{basePath:'/tmp'}}},settings:{},register(){},readDshWebUrl:()=> 'url',saveSettings:async()=>calls.push('save'),
    _createDshInstallModal(){return {open(){},finish(ok){assert.equal(ok,true);calls.push('finish')}}}}
  await ui.install(plugin,{}, flow({preflight:async()=>{calls.push('preflight');return {env:{...process.env}}},beforeInstall:async signal=>{assert.equal(signal.aborted,false);calls.push('stop')},
    runInstallation:async({env,validate})=>{assert.equal(env.DSH_NO_OPEN,'1');calls.push('install');return {value:await validate({})}},onReady:async()=>{calls.push('reload');return true}}))
  assert.deepEqual(calls,['preflight','stop','install','save','reload','finish'])
})

for(const mode of ['failure','cancel'])test(`transaction backs up before stopping and restores the old service after ${mode}`,async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'service-rollback-'))
 try{
  const original=path.join(root,'original');await fs.writeFile(original,'keep')
  let stopped=false,restored=false
  const controller=new AbortController()
  await assert.rejects(transaction.runInstallation({script:'',cwd:root,env:{...process.env,DSH_HOME:path.join(root,'state'),TARGET:original},targets:[original],signal:controller.signal,
   beforeInstall:async()=>{stopped=true;await fs.writeFile(original,'changed-after-snapshot');return true},
   command:process.execPath,args:['-e',mode==='cancel'?"console.log('PROGRESS 8 active');setInterval(()=>{},1000)":'process.exit(1)'],
   onOutput:line=>{if(mode==='cancel'&&line.startsWith('PROGRESS'))controller.abort()},
   restoreService:async()=>{assert.equal(await fs.readFile(original,'utf8'),'keep');restored=true},
  }),mode==='cancel'?{name:'AbortError'}:/安装失败/)
  assert.equal(stopped,true);assert.equal(restored,true)
 }finally{await fs.rm(root,{recursive:true,force:true})}
})

test('cancelling during ownership verification prevents the package transaction', async () => {
  let modal,release
  const gate=new Promise(resolve=>{release=resolve})
  const plugin={app:{vault:{adapter:{basePath:'/tmp'}}},settings:{},register(){},
    _createDshInstallModal(cancel){return modal={open(){},cancel,finish(ok){assert.equal(ok,false)}}}}
  const run=ui.install(plugin,{}, flow({beforeInstall:async()=>gate,runInstallation:()=>assert.fail('must not change packages')}))
  modal.cancel();assert.equal(plugin._dshCleaning,true)
  release();await run
  assert.equal(plugin._dshInstalling,false);assert.equal(plugin._dshCleaning,false)
})

test('failed service ownership verification prevents package mutation', async () => {
  const plugin={app:{vault:{adapter:{basePath:'/tmp'}}},settings:{},register(){},_createDshInstallModal(){return {open(){},finish(ok,message){assert.equal(ok,false);assert.match(message,/unverified/)}}}}
  await ui.install(plugin,{}, flow({beforeInstall:async()=>{throw Error('unverified service')},runInstallation:()=>assert.fail('must not change packages')}))
  assert.equal(plugin._dshInstalling,false)
})

test('a zero-work executor cannot report success even when it returns normally',async()=>{
 let result
 const plugin={app:{vault:{adapter:{basePath:'/tmp'}}},settings:{},register(){},saveSettings:()=>assert.fail('must not persist success'),_createDshInstallModal(){return {open(){},finish(ok,message){result={ok,message}}}}}
 await ui.install(plugin,{},flow({runInstallation:async()=>undefined}))
 assert.equal(result.ok,false);assert.match(result.message,/未返回通过验收/)
})
test('a prerequisite failure never stops the service or invokes installation',async()=>{
 let result
 const plugin={app:{vault:{adapter:{basePath:'/tmp'}}},settings:{},register(){},_createDshInstallModal(){return {open(){},finish(ok,message){result={ok,message}}}}}
 await ui.install(plugin,{},flow({preflight:async()=>{throw Error('CLI disabled')},beforeInstall:()=>assert.fail('must preserve service'),runInstallation:()=>assert.fail('must not install')}))
 assert.equal(result.ok,false);assert.equal(result.message,'CLI disabled')
})
test('a navigation failure preserves the validated installation and never says the page opened',async()=>{
 let result
 const plugin={app:{vault:{adapter:{basePath:'/tmp'}}},settings:{},register(){},saveSettings:async()=>{},_createDshInstallModal(){return {open(){},finish(ok,message){result={ok,message}}}}}
 await ui.install(plugin,{},flow({runInstallation:async()=>({value:{url:'http://127.0.0.1:30890/?token=fixture'}}),onReady:async()=>{throw Error('CLI navigation failed')}}))
 assert.equal(result.ok,false);assert.match(result.message,/服务已就绪.*未能/)
 assert.equal(plugin.settings.dshWebInstalled,true)
})
test('readiness rejection rolls back files before committing and retains a redacted diagnostic log',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'readiness-rollback-'))
 try{
  const target=path.join(root,'original');await fs.writeFile(target,'keep')
  const code=`require('node:fs').writeFileSync(process.env.TARGET,'changed');console.error('http://127.0.0.1:30890/?token=secret');console.log('DSH_INSTALL_RESULT '+JSON.stringify({runId:process.env.DSH_INSTALL_RUN_ID}));`
  let failure
  try{await transaction.runInstallation({script:'',cwd:root,env:{...process.env,TARGET:target,DSH_HOME:path.join(root,'state')},targets:[target],command:process.execPath,args:['-e',code],validate:async()=>{throw Error('service authentication failed')}})}catch(error){failure=error}
  assert.match(failure.message,/authentication/)
  assert.equal(await fs.readFile(target,'utf8'),'keep')
  const log=await fs.readFile(failure.logFile,'utf8');assert.match(log,/\[stderr\]/);assert.doesNotMatch(log,/token=secret/)
 }finally{await fs.rm(root,{recursive:true,force:true})}
})
for(const receipt of ['',`console.log('DSH_INSTALL_RESULT '+JSON.stringify({runId:'stale'}));`])test('exit zero without a fresh receipt cannot commit an installation',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'missing-install-receipt-'))
 try{
  await assert.rejects(transaction.runInstallation({script:'',cwd:root,env:{...process.env,DSH_HOME:path.join(root,'state')},targets:[],command:process.execPath,args:['-e',receipt],validate:()=>assert.fail('invalid receipt must fail before postconditions') }),/未返回本次执行/)
 }finally{await fs.rm(root,{recursive:true,force:true})}
})
test('a background descendant holding output handles does not keep setup pending',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'setup-output-drain-'))
 let pid
 try{
  const code=`const c=require('node:child_process').spawn(process.execPath,['-e','setTimeout(()=>{},10000)'],{detached:true,stdio:['ignore','inherit','inherit']});require('node:fs').writeFileSync(process.env.PID_FILE,String(c.pid));c.unref();`
  const started=Date.now()
  await transaction.runInstallation({script:'',cwd:root,env:{...process.env,PID_FILE:path.join(root,'pid'),DSH_HOME:path.join(root,'state')},targets:[],command:process.execPath,args:['-e',code]})
  pid=Number(await fs.readFile(path.join(root,'pid'),'utf8'))
  assert.ok(Date.now()-started<4500,'setup waited on the background process output handles')
 }finally{
  try{pid ||= Number(await fs.readFile(path.join(root,'pid'),'utf8'));if(pid>1)process.kill(pid)}catch{}
  await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100})
 }
})
