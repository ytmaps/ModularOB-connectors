import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import policy from '../lib/pnpm-policy.cjs'
import YAML from '../lib/vendor/yaml/dist/index.js'

async function fixture(run) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'modularob-policy-'))
  const profile=path.join(root,'web'),file=path.join(profile,'pnpm-workspace.yaml')
  try {
    await fs.mkdir(path.join(profile,'node_modules/modularob-connectors'),{recursive:true})
    await fs.writeFile(path.join(profile,'package.json'),'{"dependencies":{"modularob-connectors":"0.6.13"}}')
    await fs.writeFile(path.join(profile,'node_modules/modularob-connectors/package.json'),'{"name":"modularob-connectors","version":"0.6.13"}')
    await run({root,profile,file})
  } finally {await fs.rm(root,{recursive:true,force:true})}
}

test('merges a persistent name exception while preserving settings, comments and other exemptions',()=>fixture(async c=>{
  await fs.writeFile(c.file,'# Profile settings\npackages: [.]\nminimumReleaseAge: 1440\npermissions:\n  some-plugin: {skills: true}\nminimumReleaseAgeExclude:\n  - trusted-plugin@1.2.3 # keep me\n  - modularob-connectors@0.6.12\n')
  assert.equal(policy.ensureProfilePolicy(c.profile).changed,true)
  const text=await fs.readFile(c.file,'utf8'),config=YAML.parse(text)
  assert.equal(config.minimumReleaseAge,1440)
  assert.deepEqual(config.permissions,{'some-plugin':{skills:true}})
  assert.deepEqual(config.minimumReleaseAgeExclude,['trusted-plugin@1.2.3','modularob-connectors@0.6.12','modularob-connectors'])
  assert.match(text,/# Profile settings/);assert.match(text,/# keep me/)
  const stat=await fs.stat(c.file)
  assert.equal(policy.ensureProfilePolicy(c.profile).changed,false)
  assert.equal((await fs.stat(c.file)).mtimeMs,stat.mtimeMs)
  assert.equal(await fs.readFile(c.file,'utf8'),text)
}))

test('creates a missing profile policy without modifying another profile',()=>fixture(async c=>{
  const desktop=path.join(c.root,'desktop');await fs.mkdir(desktop)
  const other=path.join(desktop,'pnpm-workspace.yaml');await fs.writeFile(other,'minimumReleaseAge: 2880\n')
  policy.ensureProfilePolicy(c.profile)
  assert.deepEqual(YAML.parse(await fs.readFile(c.file,'utf8')),{minimumReleaseAgeExclude:['modularob-connectors']})
  assert.equal(await fs.readFile(other,'utf8'),'minimumReleaseAge: 2880\n')
}))

for(const original of ['minimumReleaseAgeExclude: [trusted-plugin@1.0.0]\r\nnodeLinker: hoisted\r\n','\uFEFFminimumReleaseAge: 1440\n']) {
  test('supports flow lists, BOM and Windows line endings',()=>fixture(async c=>{
    await fs.writeFile(c.file,original);policy.ensureProfilePolicy(c.profile)
    const updated=await fs.readFile(c.file,'utf8')
    assert.ok(YAML.parse(updated).minimumReleaseAgeExclude.includes('modularob-connectors'))
    if(original.includes('\r\n'))assert.doesNotMatch(updated,/(?<!\r)\n/)
    if(original.startsWith('\uFEFF'))assert.ok(updated.startsWith('\uFEFF'))
  }))
}

for(const original of ['minimumReleaseAgeExclude: [unfinished','minimumReleaseAgeExclude: not-a-list\n','minimumReleaseAgeExclude: [123]\n','minimumReleaseAgeExclude: []\nminimumReleaseAgeExclude: []\n','- not-a-map\n']) {
  test('invalid policy is reported without replacing it',()=>fixture(async c=>{
    await fs.writeFile(c.file,original)
    assert.throws(()=>policy.ensureProfilePolicy(c.profile))
    assert.equal(await fs.readFile(c.file,'utf8'),original)
    assert.equal((await fs.readdir(c.profile)).some(name=>name.includes('.tmp')),false)
  }))
}

for(const spec of ['file:old.tgz','link:../dev','github:someone/plugin']) {
  test('does not exempt non-npm installations',()=>fixture(async c=>{
    await fs.writeFile(path.join(c.profile,'package.json'),JSON.stringify({dependencies:{'modularob-connectors':spec}}))
    assert.equal(policy.ensureProfilePolicy(c.profile).changed,false)
    await assert.rejects(fs.stat(c.file),{code:'ENOENT'})
  }))
}

test('both standalone installers embed the current shared policy editor',async()=>{
  const expected=(await fs.readFile(new URL('../lib/pnpm-policy.cjs',import.meta.url),'utf8')).replace(/\r\n/g,'\n')
  for(const name of ['dsh-web.sh','dsh-web.ps1']) {
    const source=await fs.readFile(new URL('../installers/'+name,import.meta.url),'utf8')
    const encoded=source.match(/const PNPM_POLICY_B64 = "([^"]+)";/)[1]
    assert.equal(Buffer.from(encoded,'base64').toString(),expected,'Run node scripts/sync-pnpm-policy.mjs after editing the shared editor')
  }
})
