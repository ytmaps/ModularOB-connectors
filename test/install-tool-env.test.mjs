import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import transaction from '../lib/install-transaction.cjs'

test('transactions preserve stable store/cache settings and isolate only diagnostic logs',()=>{
 const original={NPM_CONFIG_CACHE_DIR:'old',npm_config_store_dir:'old',NPM_CONFIG_CACHE:'original',PNPM_CONFIG_STORE_DIR:'original-pnpm',PATH:'preserve',HTTPS_PROXY:'preserve-proxy'}
 const next=transaction.toolEnvironment(original,'/isolated')
 assert.equal(Object.keys(next).some(k=>/^npm_config_(?:store|cache)[-_]dir$/i.test(k)),false)
 assert.equal(next.NPM_CONFIG_CACHE,'original')
 assert.equal(next.PNPM_CONFIG_STORE_DIR,'original-pnpm')
 assert.equal(next.pnpm_config_cache_dir,undefined)
 const defaults=transaction.toolEnvironment({},'/another-transaction')
 assert.equal(defaults.pnpm_config_store_dir,undefined)
 assert.equal(defaults.npm_config_cache,undefined)
 assert.equal(next.npm_config_logs_dir,path.join('/isolated','npm-debug'))
 assert.equal(next.HTTPS_PROXY,'preserve-proxy');assert.equal(original.NPM_CONFIG_CACHE,'original')
 assert.equal(Object.keys(next).filter(k=>k.toLowerCase()==='npm_config_cache').length,1)
})

test('npm root errors survive repeated trailing warnings and npm debug files survive rollback',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'npm-diagnostics-'))
 try {
  const env={...process.env,DSH_HOME:path.join(root,'state')}
  const code=`const fs=require('node:fs'),path=require('node:path');fs.mkdirSync(process.env.npm_config_logs_dir,{recursive:true});fs.writeFileSync(path.join(process.env.npm_config_logs_dir,'debug-0.log'),'npm error code EACCES\\n_authToken=topsecret\\nauthorization: Bearer private-token\\n');console.error('npm error code EACCES');console.error('npm error permission denied');for(let i=0;i<20;i++)console.error('npm warn trailing warning');process.exitCode=1;`
  let failure
  try{await transaction.runInstallation({script:'',command:process.execPath,args:['-e',code],cwd:root,env,targets:[]})}catch(error){failure=error}
  assert.match(failure.message,/npm error code EACCES/)
  assert.doesNotMatch(failure.message,/trailing warning/)
  const logDir=path.dirname(failure.logFile)
  const debugDir=(await fs.readdir(logDir)).find(name=>name.endsWith('-npm'))
  assert.ok(debugDir)
  const content=await fs.readFile(path.join(logDir,debugDir,'debug-0.log'),'utf8')
  assert.match(content,/EACCES/);assert.doesNotMatch(content,/topsecret|private-token/)
  const log=await fs.readFile(failure.logFile,'utf8');assert.match(log,/Package manager diagnostic log:/)
 }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
})

test('npm help output with exit one explains that no installation command ran',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'npm-help-failure-'))
 try {
  await assert.rejects(transaction.runInstallation({script:'',command:process.execPath,args:['-e',"console.log('npm <command>');console.log('Usage:');process.exitCode=1;"],cwd:root,env:{...process.env,DSH_HOME:path.join(root,'state')},targets:[]}),/安装参数未正确传入/)
 }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
})

test('pnpm error codes and redacted manager logs survive profile rollback',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'pnpm-diagnostics-'))
 try{
  const home=path.join(root,'dsh'),profile=path.join(home,'profiles/web'),manager=path.join(profile,'.plugin-manager')
  await fs.mkdir(manager,{recursive:true});await fs.writeFile(path.join(manager,'keep'),'original')
  const code=`const fs=require('node:fs'),path=require('node:path');const file=path.join(process.env.DSH_HOME,'profiles/web/.plugin-manager/logs/operation-Test/pnpm.log');fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,['store conflict','_authToken=secret-value'].join(String.fromCharCode(10)));console.error('Error: ERR_PNPM_UNEXPECTED_STORE');for(let i=0;i<15;i++)console.error('additional context');console.error('dsh: plugin command failed; diagnostics: '+file);process.exitCode=1;`
  let failure;try{await transaction.runInstallation({script:'',command:process.execPath,args:['-e',code],cwd:root,env:{...process.env,DSH_HOME:home},targets:[manager]})}catch(error){failure=error}
  assert.equal(failure.code,'ERR_PNPM_UNEXPECTED_STORE');assert.match(failure.message,/依赖与当前 pnpm store 不一致/)
  assert.equal(await fs.readFile(path.join(manager,'keep'),'utf8'),'original')
  await assert.rejects(fs.stat(path.join(manager,'logs/operation-Test/pnpm.log')),{code:'ENOENT'})
  assert.equal(failure.diagnosticFiles.length,1)
  const log=await fs.readFile(failure.diagnosticFiles[0],'utf8');assert.match(log,/store conflict/);assert.doesNotMatch(log,/secret-value/)
 }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
})

test('actual npm accepts isolated cache configuration without the unknown env warnings',{skip:process.platform==='win32'},async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'npm-env-real-'))
 try {
  const result=spawnSync('npm',['--version'],{env:transaction.toolEnvironment(process.env,root),encoding:'utf8',timeout:15000})
  assert.equal(result.status,0,result.stderr);assert.doesNotMatch(result.stderr,/Unknown env config/)
 }finally{await fs.rm(root,{recursive:true,force:true})}
})
