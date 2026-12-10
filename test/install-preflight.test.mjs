import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import preflight from '../lib/install-preflight.cjs'

async function fixture(run) {
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'安装环境 with spaces-'))
 try {
  const calls=[],checks=[]
  const plugin={app:{vault:{getName:()=> '测试 vault',adapter:{basePath:root}}}}
  const runtime={checkPort:async()=>({ok:true,detail:'30890 available'})}
  const candidates={node:[path.join(root,'node')],npm:[path.join(root,'npm')],obsidian:[path.join(root,'obsidian')],pnpm:[]}
  const manifests={
   '@deepseek-ai/dsh':{name:'@deepseek-ai/dsh',version:'0.2.2-rc.5',engines:{node:'>=24.9.0'}},
   'modularob-connectors':{name:'modularob-connectors',version:'0.6.14',engines:{node:'>=22.19.0'},dsh:{bundle:true}},
   pnpm:{name:'pnpm',version:'12.26.0',engines:{node:'>=18'}},
  }
  const options={platform:'linux',candidates,home:root,env:{PATH:'/original'},onCheck:r=>checks.push(r),readMetadata:async name=>manifests[name],execute:async(executable,args,options)=>{
   calls.push({executable,args,options})
   if(executable===candidates.node[0])return 'v24.10.0'
   if(executable===candidates.npm[0])return args[0]==='config'?root:'11.0.0'
   return args[0]==='version'?'1.12.7 (installer 1.12.7)':root
  }}
  await run({root,plugin,runtime,candidates,manifests,options,calls,checks})
 }finally{await fs.rm(root,{recursive:true,force:true})}
}

test('preflight checks external runtime, installer, current-vault IPC, official targets and port',()=>fixture(async c=>{
 const plan=await preflight.preflight(c.plugin,c.runtime,c.options)
 assert.equal(plan.targets.connector,'0.6.14');assert.equal(plan.env.DSH_TARGET_CLI_VERSION,'0.2.2-rc.5')
 assert.ok(plan.env.PATH.startsWith(c.root+path.delimiter))
 assert.ok(c.calls.some(call=>call.args.includes('vault=测试 vault')&&call.args.includes('info=path')))
 assert.equal(c.checks.filter(c=>c.status==='passed').length,8)
}))
test('repair reuses compatible tools and plans a backed-up rebuild for a retired store',()=>fixture(async c=>{
 const profile=path.join(c.root,'.dsh/profiles/web');await fs.mkdir(path.join(profile,'node_modules'),{recursive:true})
 const old=path.join(c.root,'dsh-install-transaction-retired/pnpm-store/v11'),stable=path.join(c.root,'stable-store/v11')
 await fs.writeFile(path.join(profile,'node_modules/.modules.yaml'),JSON.stringify({storeDir:old}))
 c.runtime.inspectInstallation=async()=>({cli:{installed:true,version:'0.2.1'}})
 c.candidates.pnpm=[path.join(c.root,'pnpm')]
 const execute=c.options.execute;c.options.execute=(cmd,args,options)=>cmd===c.candidates.pnpm[0]?Promise.resolve(args[0]==='store'?stable:'12.23.0'):execute(cmd,args,options)
 const requests=[];c.options.readMetadata=async(name,{version})=>{requests.push({name,version});return {...c.manifests[name],version:version==='latest'?c.manifests[name].version:version}}
 const plan=await preflight.preflight(c.plugin,c.runtime,c.options)
 assert.equal(plan.targets.dsh,'0.2.1');assert.equal(plan.targets.pnpm,'12.23.0');assert.equal(plan.rebuildProfile,true);assert.equal(plan.modifyTools,false)
 assert.equal(requests.find(r=>r.name==='modularob-connectors').version,'latest')
 assert.equal(c.calls.some(call=>call.args[0]==='install'),false)
 await fs.writeFile(path.join(profile,'node_modules/.modules.yaml'),`storeDir: '${stable}'\n`)
 assert.equal((await preflight.preflight(c.plugin,c.runtime,c.options)).rebuildProfile,false)
 c.options.updateDsh=true
 assert.equal((await preflight.preflight(c.plugin,c.runtime,c.options)).targets.dsh,c.manifests['@deepseek-ai/dsh'].version)
}))
test('Node 22 fails before metadata lookups or any installation',()=>fixture(async c=>{
 c.options.execute=async()=> 'v22.19.0';c.options.readMetadata=()=>assert.fail('must not resolve/install packages')
 await assert.rejects(preflight.preflight(c.plugin,c.runtime,c.options),/>=24.9.0|≥24.9.0/)
}))
test('Windows npm prefix failures are caught before metadata or installation, without executing a shim',()=>fixture(async c=>{
 const root=path.join(c.root,'node_modules/npm');await fs.mkdir(path.join(root,'bin'),{recursive:true})
 await fs.writeFile(path.join(root,'package.json'),JSON.stringify({name:'npm',bin:{npm:'bin/npm-cli.cjs'}}))
 const entry=path.join(root,'bin/npm-cli.cjs');await fs.writeFile(entry,'')
 c.options.platform='win32';c.candidates.npm=[path.join(c.root,'npm.cmd')]
 const execute=c.options.execute
 c.options.execute=(cmd,args,opts)=>{
  assert.notEqual(cmd,c.candidates.npm[0],'must not execute npm.cmd')
  if(args[0]&&path.basename(args[0])==='npm-cli.cjs')return args[1]==='--version'?'11.9.0':'C:\\Users\\ZhuanZ (无密码)\\npm\nextra output'
  return execute(cmd,args,opts)
 }
 c.options.readMetadata=()=>assert.fail('must stop before metadata or installation')
 await assert.rejects(preflight.preflight(c.plugin,c.runtime,c.options),/多行/)
 assert.equal(c.checks.at(-1).id,'npm-path');assert.equal(c.checks.at(-1).status,'failed')
}))
test('target manifest engines can raise the required Node version',()=>fixture(async c=>{
 c.manifests['@deepseek-ai/dsh'].engines.node='>=26.0.0'
 await assert.rejects(preflight.preflight(c.plugin,c.runtime,c.options),/不满足.*>=26/)
}))
for(const output of ['1.14.0 (installer 1.11.7)','1.14.0'])test('app version never substitutes for the installer version',()=>fixture(async c=>{
 const execute=c.options.execute;c.options.execute=(cmd,args,opts)=>cmd===c.candidates.obsidian[0]?output:execute(cmd,args,opts)
 await assert.rejects(preflight.preflight(c.plugin,c.runtime,c.options),/安装程序需要/)
}))
test('a CLI registered to another vault does not pass IPC verification',()=>fixture(async c=>{
 const execute=c.options.execute;c.options.execute=(cmd,args,opts)=>cmd===c.candidates.obsidian[0]&&args.includes('info=path')?'/another/vault':execute(cmd,args,opts)
 await assert.rejects(preflight.preflight(c.plugin,c.runtime,c.options),/当前仓库/)
}))
test('retry probes CLI again after the user enables it',()=>fixture(async c=>{
 let enabled=false;const execute=c.options.execute
 c.options.execute=(cmd,args,opts)=>{if(cmd===c.candidates.obsidian[0]&&!enabled)throw Error('CLI disabled');return execute(cmd,args,opts)}
 await assert.rejects(preflight.preflight(c.plugin,c.runtime,c.options),/CLI disabled/)
 enabled=true;assert.ok(await preflight.preflight(c.plugin,c.runtime,c.options))
}))
test('foreign port and unreachable registry block setup',()=>fixture(async c=>{
 c.runtime.checkPort=async()=>({ok:false,detail:'foreign listener'})
 await assert.rejects(preflight.preflight(c.plugin,c.runtime,c.options),/foreign listener/)
 c.options.readMetadata=async()=>{throw Error('registry unreachable')}
 await assert.rejects(preflight.preflight(c.plugin,c.runtime,c.options),/registry unreachable/)
}))
test('Windows PATH normalization does not leave conflicting Path and PATH keys',()=>{
 const env=preflight.normalizedEnv({Path:'C:\\old',SystemRoot:'C:\\Windows'},['C:\\selected'],'win32')
 assert.equal(Object.keys(env).filter(k=>k.toLowerCase()==='path').length,1)
 assert.equal(env.PATH,'C:\\selected;C:\\old');assert.equal(env.SystemRoot,'C:\\Windows')
})
test('cancellation stops checks before any command',()=>fixture(async c=>{
 const controller=new AbortController();controller.abort();c.options.signal=controller.signal;c.options.execute=()=>assert.fail('must not execute')
 await assert.rejects(preflight.preflight(c.plugin,c.runtime,c.options),{name:'AbortError'})
}))
test('readiness rejects zero-work, wrong versions, missing files and an unauthenticated URL',async()=>{
 const targets={dsh:'0.2.2-rc.5',connector:'0.6.14'},plan={targets,env:{}}
 const receipt={dshVersion:targets.dsh,connectorVersion:targets.connector,port:30890}
 const url='http://127.0.0.1:30890/?token=fixture'
 const runtime={inspectInstallation:async()=>({cli:{installed:true,version:targets.dsh},connector:{installed:true,version:targets.connector}}),readUrl:()=>url,parseUrl:value=>new URL(value),isRunning:async()=>true}
 await assert.rejects(preflight.verify(runtime,plan,{receipt:null}),/完整安装/)
 await assert.rejects(preflight.verify(runtime,plan,{receipt:{...receipt,connectorVersion:'0.6.13'}}),/完整安装/)
 assert.equal((await preflight.verify(runtime,plan,{receipt})).url,url)
 runtime.isRunning=async()=>false;await assert.rejects(preflight.verify(runtime,plan,{receipt}),/认证/)
 runtime.inspectInstallation=async()=>({cli:{installed:false}});await assert.rejects(preflight.verify(runtime,plan,{receipt}),/CLI/)
})
test('viewer errors do not open a browser or report successful navigation',async()=>{
 const plugin={app:{vault:{adapter:{basePath:'/vault'},getName:()=> 'vault'}}}
 const runtime={readUrl:()=> 'http://127.0.0.1:30890/?token=fixture',parseUrl:v=>new URL(v),reuseViewer:async()=>false}
 await assert.rejects(preflight.openViewer(plugin,runtime,{plan:{obsidian:{executable:'/fixture/obsidian'},env:{}},execute:async()=>{},timeout:1}),/未能打开/)
})
