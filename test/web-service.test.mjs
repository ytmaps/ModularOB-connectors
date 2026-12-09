import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {EventEmitter} from 'node:events'
import service from '../lib/web-service.cjs'
import installLock from '../lib/install-lock.cjs'

async function fixture(run){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'dsh-owner-test-'))
 const directory=path.join(root,'obsidian-web')
 try{
  await fs.mkdir(directory)
  await fs.writeFile(path.join(directory,'pid'),'42\n')
  const runtime={stateDir:()=>directory,readUrl:()=> 'http://127.0.0.1:30890/?token=test',parseUrl:value=>new URL(value)}
  let pids=[42];let identity={pid:42,parent:1,command:'/npm/node_modules/@deepseek-ai/dsh/lib/bin.js web --host 127.0.0.1 --port 30890 --no-open',stamp:'one'}
  const kills=[]
  const options={directory,getListeners:async()=>pids,getProcess:async pid=>pid===identity?.pid?identity:null,authenticate:async()=>true,terminate:async pid=>{kills.push(pid);pids=[]},timeoutMs:20}
  await run({directory,runtime,options,kills,setPids:value=>pids=value,setIdentity:value=>identity=value})
 }finally{await fs.rm(root,{recursive:true,force:true})}
}
test('only the authenticated recorded DSH listener is stopped',()=>fixture(async c=>{
 assert.equal((await service.identify(c.runtime,c.options)).pid,42)
 assert.equal(await service.stop(c.runtime,c.options),true)
 assert.deepEqual(c.kills,[42])
}))
for(const problem of ['token','pid','foreign-command','desktop','multiple-listeners'])test(`reject unsafe restart: ${problem}`,()=>fixture(async c=>{
 if(problem==='token')c.options.authenticate=async()=>false
 if(problem==='pid')await fs.writeFile(path.join(c.directory,'pid'),'99')
 if(problem==='foreign-command')c.setIdentity({pid:42,parent:1,command:'node foreign-server.js --port 30890',stamp:'one'})
 if(problem==='desktop')c.setIdentity({pid:42,parent:1,command:'/npm/node_modules/@deepseek-ai/dsh/lib/bin.js web --port 3080',stamp:'one'})
 if(problem==='multiple-listeners')c.setPids([42,43])
 await assert.rejects(service.stop(c.runtime,c.options));assert.deepEqual(c.kills,[])
}))
test('PID reuse between verification and signal is refused',()=>fixture(async c=>{
 let reads=0;c.options.getProcess=async()=>({pid:42,parent:1,command:'/npm/node_modules/@deepseek-ai/dsh/lib/bin.js web --port 30890',stamp:++reads===1?'old':'new'})
 await assert.rejects(service.stop(c.runtime,c.options),/身份发生变化/);assert.deepEqual(c.kills,[])
}))
test('Windows launcher parent can own a child listener',()=>fixture(async c=>{
 c.setPids([43]);c.options.getProcess=async pid=>pid===43?{pid:43,parent:42,command:'node C:\\npm\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js web --port 30890',stamp:'child'}:pid===42?{pid:42,parent:1,command:'cmd.exe',stamp:'parent'}:null
 assert.equal((await service.identify(c.runtime,c.options)).pid,43)
}))
test('cancellation before stop never sends a signal',()=>fixture(async c=>{
 const controller=new AbortController();controller.abort();c.options.signal=controller.signal
 await assert.rejects(service.stop(c.runtime,c.options),{name:'AbortError'});assert.deepEqual(c.kills,[])
}))
test('an active install lock refuses lifecycle operations',()=>fixture(async c=>{
 const lease=await installLock.acquire(path.join(path.dirname(c.directory),'.web-install.lock'))
 try{await assert.rejects(service.stop(c.runtime,c.options),/安装或后台清理/)}finally{await lease.release()}
 assert.deepEqual(c.kills,[])
}))
test('startup saves a fresh URL and PID and records the current installation',()=>fixture(async c=>{
 const url='http://127.0.0.1:30890/?token=fresh'
 let spawned=false
 const read=await import('node:fs')
 c.runtime.readUrl=()=>read.readFileSync(path.join(c.directory,'url'),'utf8').trim()
 c.runtime.inspectInstallation=async()=>({cli:{installed:true,executable:'/fake/dsh',runtimePath:'chosen-node'},fingerprint:'new-install'})
 c.runtime.checkPort=async options=>{assert.equal(options.url,'');return {ok:true}}
 c.runtime.isRunning=async value=>value===url
 const result=await service.start(c.runtime,{...c.options,spawnProcess:(command,args,options)=>{
  spawned=true;assert.ok(command);assert.ok(args.join(' ').includes('--port 30890'));assert.equal(options.env.PATH,'chosen-node')
  read.writeSync(options.stdio[1],url+'\n')
  return Object.assign(new EventEmitter(),{pid:42,exitCode:null,unref(){}})
 }})
 assert.equal(spawned,true);assert.equal(result,url)
 assert.equal((await fs.readFile(path.join(c.directory,'pid'),'utf8')).trim(),'42')
 assert.equal(service.stale(c.runtime,{fingerprint:'new-install'}),false)
 assert.equal(service.stale(c.runtime,{fingerprint:'changed-install'}),true)
}))
test('an occupied port blocks startup without spawning or stopping anything',()=>fixture(async c=>{
 c.runtime.inspectInstallation=async()=>({cli:{installed:true}})
 c.runtime.checkPort=async()=>({ok:false,detail:'port in use'})
 await assert.rejects(service.start(c.runtime,{spawnProcess:()=>assert.fail('must not spawn')}),/port in use/)
 assert.deepEqual(c.kills,[])
}))
test('restart lifecycle stops, starts, and reloads the existing viewer in order',async()=>{
 const calls=[],notices=[]
 const plugin={openInDshWebViewer:async()=>{assert.equal(plugin._modularobForceViewerReload,true);calls.push('open')}}
 const runtime={inspectInstallation:async()=>({cli:{installed:true}})}
 await service.operate(plugin,runtime,'restart',text=>notices.push(text),()=>true,{stop:async()=>calls.push('stop'),start:async()=>{calls.push('start');return 'url'}})
 assert.deepEqual(calls,['stop','start','open']);assert.equal(plugin._dshServiceBusy,false)
})
test('repair after CLI uninstall enters the cancellable installer before stopping the service',async()=>{
 const calls=[];const plugin={installDshWeb:async options=>{assert.equal(options.repair,true);calls.push('install')}}
 await service.operate(plugin,{},'repair',()=>{},()=>true,{stop:()=>assert.fail('the installer hook owns stop so cancellation is already available'),start:()=>assert.fail('repair owns startup')})
 assert.deepEqual(calls,['install'])
})
test('restart refuses a missing CLI without taking down the running service',async()=>{
 const notices=[]
 await service.operate({}, {inspectInstallation:async()=>({cli:{installed:false}})},'restart',text=>notices.push(text),()=>true,{stop:()=>assert.fail('must preserve service')})
 assert.match(notices[0],/修复DSH Web/)
})
test('cleanup in progress blocks another restart',async()=>{
 const notices=[]
 await service.operate({_dshCleaning:true},{},'restart',text=>notices.push(text),()=>true,{stop:()=>assert.fail('busy')})
 assert.match(notices[0],/正在进行/)
})
