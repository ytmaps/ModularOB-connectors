import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import transaction from '../lib/install-transaction.cjs'
import preflight from '../lib/install-preflight.cjs'

// Real pnpm layouts and normal subsequent commands; only tiny local fixture
// tarballs are installed, never another plugin into the user's real profile.
const enabled=process.env.RUN_PROFILE_REPAIR_INTEGRATION==='1'||process.env.RUN_PNPM_POLICY_INTEGRATION==='1'
for(const mode of ['existing-store','retired-store','failure','cancel'])test(`real pnpm Web repair lifecycle: ${mode}`,{skip:!enabled,timeout:120000},async context=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'真实修复 with spaces-'))
 try{
  const home=path.join(root,'dsh'),profile=path.join(home,'profiles/web'),store=path.join(root,'stable-store')
  await fs.mkdir(profile,{recursive:true})
  const env={...process.env,DSH_HOME:home,npm_config_cache:path.join(root,'npm-cache'),CI:'true',NO_COLOR:'1'}
  for(const key of Object.keys(env))if(/^pnpm_config_(?:store|cache)[-_]dir$/i.test(key))delete env[key]
  const pnpm=preflight.findCommands('pnpm',preflight.directories(env))[0]
  const npm=preflight.findCommands('npm',preflight.directories(env))[0]
  assert.ok(pnpm&&npm,'npm and pnpm must be installed for this integration test')
  const run=(args)=>preflight.run(pnpm,args,{cwd:profile,env,timeout:30000,signal:context.signal})
  const packs={}
  for(const name of ['modularob-connectors','fixture-companion','fixture-next-plugin']){
   const dir=path.join(root,name);await fs.mkdir(dir)
   await fs.writeFile(path.join(dir,'package.json'),JSON.stringify({name,version:'1.0.0'}))
   await fs.writeFile(path.join(dir,'marker'),name)
   const pack=JSON.parse(await preflight.run(npm,['pack','--json','--ignore-scripts'],{cwd:dir,env,timeout:30000,signal:context.signal}))[0]
   packs[name]=path.join(dir,pack.filename)
  }
  await fs.writeFile(path.join(profile,'package.json'),JSON.stringify({name:'fixture-profile',private:true}))
  const retired=path.join(root,'dsh-install-transaction-retired/pnpm-store')
  const settings=value=>'nodeLinker: hoisted\nstoreDir: '+JSON.stringify(value)+'\ncacheDir: '+JSON.stringify(path.join(root,'pnpm-cache'))+'\n'
  await fs.writeFile(path.join(profile,'pnpm-workspace.yaml'),settings(mode==='retired-store'?retired:store))
  await run(['add',packs['fixture-companion'],'--ignore-scripts'])
  const oldStore=preflight.readModuleStore(profile)
  assert.ok(oldStore)
  if(mode==='retired-store'){
   await fs.rm(retired,{recursive:true,force:true})
   await fs.writeFile(path.join(profile,'pnpm-workspace.yaml'),settings(store))
  }
  await fs.writeFile(path.join(profile,'conversation-settings.json'),'preserve user settings')
  const stable=await run(['store','path'])
  const worker=path.join(root,'worker.cjs')
  await fs.writeFile(worker,`
const tools=require(process.env.PREFLIGHT_MODULE);
tools.run(process.env.PNPM_CLI,['add',process.env.FIXTURE_PACKAGE,'--ignore-scripts'],{env:process.env,cwd:process.env.PROFILE,timeout:30000}).then(output=>{
 console.log(output);
 if(process.env.FIXTURE_MODE==='failure'){console.error('fixture install failure');process.exitCode=1;return}
 if(process.env.FIXTURE_MODE==='cancel'){console.log('READY_TO_CANCEL');setInterval(()=>{},1000);return}
 console.log('DSH_INSTALL_RESULT '+JSON.stringify({runId:process.env.DSH_INSTALL_RUN_ID}));
}).catch(error=>{console.error(error.message);process.exitCode=1});
`)
  const targets=['node_modules','package.json','pnpm-lock.yaml','pnpm-workspace.yaml','.plugin-manager'].map(name=>path.join(profile,name))
  const repair=async()=>{
   const controller=new AbortController();const abort=()=>controller.abort();context.signal.addEventListener('abort',abort,{once:true})
   try{return await transaction.runInstallation({script:'',command:process.execPath,args:[worker],cwd:profile,targets,signal:controller.signal,
    env:{...env,PREFLIGHT_MODULE:fileURLToPath(new URL('../lib/install-preflight.cjs',import.meta.url)),PNPM_CLI:pnpm,PROFILE:profile,FIXTURE_PACKAGE:packs['modularob-connectors'],FIXTURE_MODE:mode},
    rebuildProfile:mode==='retired-store'&&preflight.readModuleStore(profile)!==stable,
    onOutput:line=>{if(line.includes('READY_TO_CANCEL'))controller.abort()},
    validate:async()=>{
     assert.equal(preflight.readModuleStore(profile),stable)
     for(const name of ['modularob-connectors','fixture-companion'])assert.equal(await fs.readFile(path.join(profile,'node_modules',name,'marker'),'utf8'),name)
    },
   })}finally{context.signal.removeEventListener('abort',abort)}
  }
  if(['failure','cancel'].includes(mode)){
   await assert.rejects(repair(),mode==='cancel'?{name:'AbortError'}:/fixture install failure/)
   assert.equal(preflight.readModuleStore(profile),oldStore)
   await assert.rejects(fs.stat(path.join(profile,'node_modules/modularob-connectors')),{code:'ENOENT'})
  }else{
   await repair()
   for(let i=0;i<2;i++){
    await run(['remove','modularob-connectors','--ignore-scripts'])
    await repair()
   }
  }
  // This invocation runs outside any installer transaction, exactly like a
  // later plugin operation. No ephemeral store environment can leak into it.
  await run(['add',packs['fixture-next-plugin'],'--ignore-scripts'])
  await run(['remove','fixture-next-plugin','--ignore-scripts'])
  assert.equal(preflight.readModuleStore(profile),stable)
  assert.equal(await fs.readFile(path.join(profile,'node_modules/fixture-companion/marker'),'utf8'),'fixture-companion')
  assert.equal(await fs.readFile(path.join(profile,'conversation-settings.json'),'utf8'),'preserve user settings')
 }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
})
