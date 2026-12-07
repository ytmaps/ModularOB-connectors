import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import transaction from '../lib/install-transaction.cjs'

test('npm and pnpm have distinct cache keys without mutating inherited settings',()=>{
 const original={NPM_CONFIG_CACHE_DIR:'old',npm_config_store_dir:'old',NPM_CONFIG_CACHE:'original',PNPM_CONFIG_STORE_DIR:'original-pnpm',PATH:'preserve',HTTPS_PROXY:'preserve-proxy'}
 const next=transaction.toolEnvironment(original,'/isolated')
 assert.equal(Object.keys(next).some(k=>/^npm_config_(?:store|cache)[-_]dir$/i.test(k)),false)
 assert.equal(next.npm_config_cache,path.join('/isolated','npm-cache'))
 assert.equal(next.pnpm_config_store_dir,path.join('/isolated','pnpm-store'))
 assert.equal(next.pnpm_config_cache_dir,path.join('/isolated','pnpm-cache'))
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
  const log=await fs.readFile(failure.logFile,'utf8');assert.match(log,/npm diagnostic logs:/)
 }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
})

test('npm help output with exit one explains that no installation command ran',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'npm-help-failure-'))
 try {
  await assert.rejects(transaction.runInstallation({script:'',command:process.execPath,args:['-e',"console.log('npm <command>');console.log('Usage:');process.exitCode=1;"],cwd:root,env:{...process.env,DSH_HOME:path.join(root,'state')},targets:[]}),/安装参数未正确传入/)
 }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
})

test('actual npm accepts isolated cache configuration without the unknown env warnings',{skip:process.platform==='win32'},async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'npm-env-real-'))
 try {
  const result=spawnSync('npm',['--version'],{env:transaction.toolEnvironment(process.env,root),encoding:'utf8',timeout:15000})
  assert.equal(result.status,0,result.stderr);assert.doesNotMatch(result.stderr,/Unknown env config/)
 }finally{await fs.rm(root,{recursive:true,force:true})}
})
