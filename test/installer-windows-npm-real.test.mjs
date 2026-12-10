// Download real packages into a disposable prefix on Windows. The fixture suite
// covers the rest of the production chain, including service and viewer checks.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {execFile} from 'node:child_process'
import preflight from '../lib/install-preflight.cjs'
import preflightNpm from '../lib/install-npm.cjs'
import transaction from '../lib/install-transaction.cjs'

test('Windows npm 11.21.3 really installs DSH and pnpm through the production bootstrap',{
 skip:process.platform!=='win32'||process.env.RUN_REAL_NPM_INSTALL!=='1',timeout:1200000,
},async context=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'真实安装 (无密码)（中文） with spaces-'))
 try {
  const nodeDir=path.dirname(process.execPath),npm=path.join(nodeDir,'npm.cmd'),prefix=path.join(root,'npm prefix')
  const env={...preflight.normalizedEnv(process.env,[nodeDir]),npm_config_prefix:prefix,
   DSH_HOME:path.join(root,'dsh'),DSH_NODE_DIR:nodeDir,DSH_NPM_EXECUTABLE:npm,DSH_NODE_EXECUTABLE:process.execPath,DSH_NPM_CLI_JS:preflightNpm.cliEntry(npm),DSH_NPM_PREFIX:prefix,
   DSH_CLI_EXECUTABLE:path.join(prefix,'dsh.cmd'),DSH_TARGET_CLI_VERSION:'0.2.2-rc.5',DSH_TARGET_PNPM_VERSION:'12.26.0'}
  const version=await preflight.run(npm,['--version'],{env})
  assert.equal(version.trim(),'11.21.3')
  // Harmless comparison with the previous helper, using npm's real .ps1 shim.
  const probe=path.join(root,'legacy-probe.ps1')
  await fs.writeFile(probe,"\uFEFFfunction Invoke-LegacyProbe { & npm @args '--registry=https://registry.npmjs.org/' '--prefer-online' }\nInvoke-LegacyProbe install -g --help --no-audit --no-fund --allow-scripts=pnpm,@deepseek-ai/dsh-subprocess-local,koffi,node-pty,protobufjs '@deepseek-ai/dsh@0.2.2-rc.5' 'pnpm@12.26.0'\nexit $LASTEXITCODE\n")
  const legacy=await new Promise(resolve=>execFile('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',probe],{env,encoding:'utf8',timeout:30000},(error,stdout,stderr)=>resolve({code:error?.code||0,stdout,stderr})))
  console.log('Previous helper probe:',JSON.stringify({code:legacy.code,help:legacy.stdout.includes('npm <command>'),stdout:legacy.stdout.slice(0,300),stderr:legacy.stderr.slice(0,300)}))
  const source=await fs.readFile(new URL('../installers/dsh-web.ps1',import.meta.url),'utf8')
  const boundary=source.indexOf("Write-Host 'PROGRESS 50")
  assert.ok(boundary>0)
  const script=source.slice(0,boundary)+`\nWrite-Host ('DSH_INSTALL_RESULT ' + (@{runId=$env:DSH_INSTALL_RUN_ID}|ConvertTo-Json -Compress))\n`
  const output=[]
  await transaction.runInstallation({script,cwd:root,env,targets:[prefix],signal:context.signal,
   onOutput:line=>{output.push(line);console.log(line.trimEnd())},
   validate:async({env:installedEnv})=>{
    for(const [name,expected] of [['dsh','0.2.2-rc.5'],['pnpm','12.26.0']]){
     const result=await preflight.run(path.join(prefix,name+'.cmd'),['--version'],{env:installedEnv,timeout:30000})
     assert.equal(result.trim(),expected)
    }
    console.log('Real DSH and pnpm executable versions verified')
   },
  })
  console.log('Real installation transaction committed and temporary cache removed')
  assert.ok(output.some(line=>line.includes('RUN npm install -g')))
  assert.ok(output.some(line=>line.includes('PROGRESS 45')))
  assert.doesNotMatch(output.join(''),/Unknown env config|npm <command>/)
 }catch(error){
  if(error.logFile){
   console.error(await fs.readFile(error.logFile,'utf8'))
   const debug=error.logFile.replace(/\.log$/,'-npm')
   try{for(const file of (await fs.readdir(debug)).slice(-2))console.error(file+'\n'+(await fs.readFile(path.join(debug,file),'utf8')).slice(-12000))}catch{}
  }
  throw error
 }finally{console.log('Removing disposable real installation');await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:300});console.log('Disposable real installation removed')}
})
