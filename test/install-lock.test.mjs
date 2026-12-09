import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import {spawn,execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import locks from '../lib/install-lock.cjs'
import transaction from '../lib/install-transaction.cjs'

const quiet={scan:async()=>[]}
async function fixture(run){const root=await fs.mkdtemp(path.join(os.tmpdir(),'安装锁 with spaces-'));try{await run({root,directory:path.join(root,'.web-install.lock')})}finally{await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100})}}
async function seed(directory,changes={}){
 await fs.mkdir(directory)
 const owner={schema:1,token:crypto.randomUUID(),boot:await locks.bootInfo(),owner:{pid:99999999,start:'retired'},state:'active',children:[],...changes}
 await fs.writeFile(path.join(directory,'owner.json'),JSON.stringify(owner));return owner
}
function kill(child){if(!child?.pid)return;try{if(process.platform==='win32')execFileSync('taskkill',['/PID',String(child.pid),'/T','/F'],{stdio:'ignore'});else process.kill(-child.pid,'SIGKILL')}catch{}}
async function stopped(child){if(!child||child.exitCode!==null||child.signalCode!==null)return;await new Promise(resolve=>{const timer=setTimeout(resolve,3000);child.once('exit',()=>{clearTimeout(timer);resolve()})})}

test('live owners remain protected even when their heartbeat is old',()=>fixture(async({directory})=>{
 const lease=await locks.acquire(directory)
 try{
  const owner=JSON.parse(await fs.readFile(path.join(directory,'owner.json'),'utf8'));owner.heartbeatAt=0
  await fs.writeFile(path.join(directory,'owner.json'),JSON.stringify(owner))
  await assert.rejects(locks.ensureIdle(directory,quiet),{code:'DSH_INSTALL_BUSY'})
  assert.equal(JSON.parse(await fs.readFile(path.join(directory,'owner.json'),'utf8')).token,owner.token)
 }finally{await lease.release()}
 await assert.rejects(fs.stat(directory),{code:'ENOENT'})
}))

test('a process exiting without cleanup leaves a recoverable lock',()=>fixture(async({directory})=>{
 const module=fileURLToPath(new URL('../lib/install-lock.cjs',import.meta.url))
 const child=spawn(process.execPath,['-e',`require(${JSON.stringify(module)}).acquire(process.argv[1]).then(()=>process.exit(0)).catch(()=>process.exit(1))`,directory],{stdio:'ignore'})
 assert.equal(await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve)}),0)
 assert.equal((await locks.ensureIdle(directory,quiet)).recovered,true)
 const lease=await locks.acquire(directory);await lease.release()
}))

test('PID reuse and a previous system boot do not keep an abandoned lock alive',()=>fixture(async({directory})=>{
 await seed(directory,{owner:{pid:12345,start:'previous-start'}})
 assert.equal((await locks.ensureIdle(directory,{...quiet,inspect:async pid=>({pid,start:'new-start'})})).recovered,true)
 await seed(directory,{boot:{key:'previous-system-boot',at:0},owner:{pid:process.pid,start:'previous-system-start'}})
 assert.equal((await locks.ensureIdle(directory,quiet)).recovered,true)
}))

test('a changed boot marker never overrides a matching live process identity',()=>fixture(async({directory})=>{
 await seed(directory,{boot:{key:'different-clock-or-boot-marker',at:0},owner:await locks.processIdentity(process.pid)})
 await assert.rejects(locks.ensureIdle(directory,quiet),{code:'DSH_INSTALL_BUSY'})
}))

test('a live orphaned installer child prevents reclamation after the owner exits',()=>fixture(async({directory})=>{
 const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{detached:true,stdio:'ignore'})
 try{
  const identity=await locks.processIdentity(child.pid)
  await seed(directory,{children:[identity]})
  await assert.rejects(locks.ensureIdle(directory,quiet),{code:'DSH_INSTALL_BUSY'})
  assert.ok(await locks.processIdentity(child.pid),'reclamation must not terminate the child')
 }finally{kill(child);await stopped(child)}
 assert.equal((await locks.ensureIdle(directory,quiet)).recovered,true)
}))

test('legacy empty locks recover after reboot or a verified full app restart',()=>fixture(async({directory})=>{
 await fs.mkdir(directory)
 const boot={key:'new-boot',at:Date.now()+10000}
 assert.equal((await locks.ensureIdle(directory,{...quiet,boot:async()=>boot})).recovered,true)
 await fs.mkdir(directory)
 await assert.rejects(locks.ensureIdle(directory,{...quiet,legacyGone:async()=>false}),{code:'DSH_INSTALL_LOCK_UNKNOWN'})
 assert.equal((await locks.ensureIdle(directory,{...quiet,legacyGone:async()=>true})).recovered,true)
}))

test('unknown or malformed lock state is preserved while ownership cannot be verified',()=>fixture(async({directory})=>{
 await fs.mkdir(directory);await fs.writeFile(path.join(directory,'owner.json'),'{incomplete')
 await assert.rejects(locks.ensureIdle(directory,{...quiet,legacyGone:async()=>false}),{code:'DSH_INSTALL_LOCK_UNKNOWN'})
 assert.equal(await fs.readFile(path.join(directory,'owner.json'),'utf8'),'{incomplete')
}))

test('an unrecorded dedicated installer process prevents legacy lock cleanup',{timeout:45000},()=>fixture(async({root,directory})=>{
 const journal=await fs.mkdtemp(path.join(os.tmpdir(),'dsh-install-transaction-'))
 let child
 try{
  const windows=process.platform==='win32',script=path.join(journal,windows?'install.ps1':'install.sh')
  const ready=path.join(root,'fixture-ready')
  await fs.writeFile(script,windows?"[System.IO.File]::WriteAllText($env:LOCK_FIXTURE_READY,'ready')\nStart-Sleep -Seconds 30\n":'printf ready > "$LOCK_FIXTURE_READY"\nsleep 30\n')
  child=spawn(windows?'powershell.exe':'/bin/sh',windows?['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script]:[script],{env:{...process.env,LOCK_FIXTURE_READY:ready},windowsHide:true,detached:!windows,stdio:['pipe','pipe','pipe']})
  let failure,stderr='';child.once('error',error=>{failure=error});child.stderr.on('data',data=>{stderr+=data});child.stdout.resume();child.stdin.on('error',()=>{});child.stdin.end()
  const deadline=Date.now()+10000
  while(true){try{await fs.access(ready);break}catch{}if(failure)throw failure;if(Date.now()>deadline||child.exitCode!==null)throw Error(`Installer fixture did not become ready (exit=${child.exitCode}, signal=${child.signalCode}): ${stderr}`);await new Promise(resolve=>setTimeout(resolve,25))}
  await seed(directory,{journal})
  await assert.rejects(locks.ensureIdle(directory),{code:'DSH_INSTALL_BUSY'})
 }finally{kill(child);await stopped(child);await fs.rm(journal,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
}))

test('simultaneous claimants acquire at most one lock and an old release cannot delete it',()=>fixture(async({root,directory})=>{
 const claims=await Promise.allSettled(Array.from({length:4},()=>locks.acquire(directory)))
 const held=claims.filter(r=>r.status==='fulfilled');assert.equal(held.length,1)
 const old=held[0].value
 await fs.rename(directory,path.join(root,'previous-lock'))
 const replacement=await locks.acquire(directory)
 const token=JSON.parse(await fs.readFile(path.join(directory,'owner.json'),'utf8')).token
 await old.release()
 assert.equal(JSON.parse(await fs.readFile(path.join(directory,'owner.json'),'utf8')).token,token)
 await replacement.release()
}))

test('concurrent stale-lock recovery cannot steal the replacement owner',()=>fixture(async({directory})=>{
 await seed(directory)
 let arrived=0,release;const gate=new Promise(resolve=>{release=resolve})
 const inspect=async pid=>{if(pid===process.pid)return locks.processIdentity(pid);if(++arrived===4)release();await gate;return null}
 const results=await Promise.allSettled(Array.from({length:4},async()=>{await locks.ensureIdle(directory,{...quiet,inspect});return locks.acquire(directory)}))
 const held=results.filter(result=>result.status==='fulfilled');assert.equal(held.length,1)
 const lease=held[0].value;assert.equal(lease.owns(),true);await lease.release()
}))

test('a failed transaction-directory cleanup still releases the installation lock',()=>fixture(async({root,directory})=>{
 const original=fs.rm;let leftover
 fs.rm=async function(file,options){if(path.basename(String(file)).startsWith('dsh-install-transaction-')&&options?.recursive){leftover=file;throw Error('fixture cleanup failure')}return original.call(this,file,options)}
 try{
  await assert.rejects(transaction.runInstallation({script:'',command:process.execPath,args:['-e','process.exit(0)'],cwd:root,env:{...process.env,DSH_HOME:root},targets:[]}),/fixture cleanup failure/)
  await assert.rejects(fs.stat(directory),{code:'ENOENT'})
  const lease=await locks.acquire(directory);await lease.release()
 }finally{fs.rm=original;if(leftover)await original(leftover,{recursive:true,force:true})}
}))
