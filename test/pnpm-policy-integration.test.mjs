import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import http from 'node:http'
import crypto from 'node:crypto'
import {execFileSync,spawn} from 'node:child_process'
import policy from '../lib/pnpm-policy.cjs'

// Real pnpm, isolated profile, fixture packages and a loopback registry; no real plugins are installed.
test('a newly published connector does not block a later unrelated pnpm add', {skip:process.env.RUN_PNPM_POLICY_INTEGRATION!=='1',timeout:60000},async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'modularob-pnpm-integration-'))
  let server
  try {
    const profile=path.join(root,'profile');await fs.mkdir(profile)
    await fs.writeFile(path.join(profile,'package.json'),'{"name":"fixture-profile","private":true}')
    await fs.writeFile(path.join(profile,'pnpm-workspace.yaml'),'minimumReleaseAge: 1440\nminimumReleaseAgeStrict: true\nminimumReleaseAgeExclude: [trusted-other-package@1.0.0]\n')
    const packages={}
    for(const [name,version,fresh] of [['modularob-connectors','0.6.13',true],['fixture-unrelated-plugin','1.0.0',false],['fixture-new-plugin','1.0.0',true]]) {
      const directory=path.join(root,name);await fs.mkdir(directory)
      await fs.writeFile(path.join(directory,'package.json'),JSON.stringify({name,version}))
      const pack=JSON.parse(execFileSync('npm',['pack','--json','--ignore-scripts','--cache',path.join(root,'npm-cache')],{cwd:directory,encoding:'utf8'}))[0]
      const bytes=await fs.readFile(path.join(directory,pack.filename))
      packages[name]={version,bytes,fresh,integrity:'sha512-'+crypto.createHash('sha512').update(bytes).digest('base64')}
    }
    server=http.createServer((req,res)=>{
      const name=req.url.slice(1).split('/')[0],pkg=packages[name]
      if(!pkg){res.writeHead(404);res.end();return}
      if(req.url.endsWith('.tgz')){res.writeHead(200,{'content-type':'application/octet-stream'});res.end(pkg.bytes);return}
      res.setHeader('content-type','application/json')
      res.end(JSON.stringify({name,'dist-tags':{latest:pkg.version},time:{[pkg.version]:pkg.fresh?new Date().toISOString():'2020-01-01T00:00:00.000Z'},versions:{[pkg.version]:{name,version:pkg.version,dist:{tarball:`${registry}/${name}/package.tgz`,integrity:pkg.integrity}}}}))
    })
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    const registry=`http://127.0.0.1:${server.address().port}`
    const run=(args)=>new Promise((resolve,reject)=>{
      const child=spawn('pnpm',[...args,'--ignore-scripts','--registry='+registry,'--store-dir='+path.join(root,'store'),'--cache-dir='+path.join(root,'cache')],{cwd:profile,env:{...process.env,CI:'true',NO_COLOR:'1'},stdio:['ignore','pipe','pipe']})
      let output='';child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',chunk=>output+=chunk)
      child.once('error',reject);child.once('close',code=>resolve({code,output}))
    })
    const initial=await run(['add','modularob-connectors@0.6.13','--save-exact','--minimum-release-age-exclude=modularob-connectors'])
    assert.equal(initial.code,0,initial.output)
    const blocked=await run(['add','fixture-unrelated-plugin@1.0.0'])
    assert.notEqual(blocked.code,0,blocked.output)
    assert.match(blocked.output,/ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION/)
    policy.ensureProfilePolicy(profile)
    const repaired=await run(['add','fixture-unrelated-plugin@1.0.0'])
    assert.equal(repaired.code,0,repaired.output)
    const stillProtected=await run(['add','fixture-new-plugin@1.0.0'])
    assert.notEqual(stillProtected.code,0,stillProtected.output)
    assert.match(stillProtected.output,/ERR_PNPM_NO_MATURE_MATCHING_VERSION/)
  }finally{
    if(server)await new Promise(resolve=>server.close(resolve))
    await fs.rm(root,{recursive:true,force:true})
  }
})
