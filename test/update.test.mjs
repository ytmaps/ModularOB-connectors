import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createUpdater, compareVersions, PACKAGE_NAME, NPM_REGISTRY } from '../lib/update.js'
import YAML from '../lib/vendor/yaml/dist/index.js'

async function setup() {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'modularob-update-'))
  await fs.writeFile(path.join(stateDir, 'profile.md'), '# Personal profile\n')
  await fs.writeFile(path.join(stateDir, 'state.json'), '{"selected":{}}\n')
  await fs.writeFile(path.join(stateDir, 'skills.json'), '{"disabled":[]}\n')
  const profileDir=path.join(stateDir,'web')
  await fs.mkdir(path.join(profileDir,'node_modules',PACKAGE_NAME),{recursive:true})
  await fs.writeFile(path.join(profileDir,'package.json'),JSON.stringify({dependencies:{[PACKAGE_NAME]:'0.6.9'}}))
  await fs.writeFile(path.join(profileDir,'node_modules',PACKAGE_NAME,'package.json'),JSON.stringify({name:PACKAGE_NAME,version:'0.6.9'}))
  await fs.writeFile(path.join(profileDir,'pnpm-workspace.yaml'),'minimumReleaseAge: 1440\nminimumReleaseAgeExclude: [other-package@1.0.0]\n')
  const bundle = { name: PACKAGE_NAME, installed: true, update: 'registry', version: '0.6.9' }
  const manifest = { name: PACKAGE_NAME, version: '0.6.12', dsh: { bundle: { patch: './cordis.patch.yml' } } }
  const target = { version: '0.6.12', bundle: true }
  const calls = [], requests = []
  const manager = {
    async listBundles() { return [bundle] },
    async listVersions(name, options) {
      assert.equal(name, PACKAGE_NAME)
      assert.deepEqual(options, { registry: NPM_REGISTRY })
      // A higher stable version must not override the latest tag.
      return { status: 'listed', registry: NPM_REGISTRY, versions: [{ version: '0.9.0', bundle: true }, target] }
    },
    async updateBundle(name, version, options) {
      assert.ok(YAML.parse(await fs.readFile(path.join(profileDir,'pnpm-workspace.yaml'),'utf8')).minimumReleaseAgeExclude.includes(PACKAGE_NAME))
      calls.push({ name, version, options })
      bundle.version = version
      return { from: '0.6.9', to: version, step: 'install', result: { application: 'applied', version } }
    },
  }
  const fetchImpl = async (url, options) => {
    requests.push({ url, options })
    assert.equal(url, `${NPM_REGISTRY}${PACKAGE_NAME}/latest`)
    return { ok: true, json: async () => manifest }
  }
  const updater = createUpdater({ getPluginManager: () => manager, stateDir, profileDir, fetchImpl })
  return { stateDir, profileDir, bundle, manifest, target, calls, requests, manager, fetchImpl, updater,
    cleanup: () => fs.rm(stateDir, { recursive: true, force: true }) }
}

async function fixture(run) {
  const context = await setup()
  try { await run(context) } finally { await context.cleanup() }
}

test('SemVer comparison handles stable, prerelease, build metadata and invalid input', () => {
  for (const [a,b] of [['0.6.12','0.6.9'],['1.0.0','1.0.0-dev.6'],['1.0.0-dev.10','1.0.0-dev.2'],['1.0.0-beta','1.0.0-2'],['1.0.0-a.1','1.0.0-a']]) {
    assert.ok(compareVersions(a,b)>0)
    assert.ok(compareVersions(b,a)<0)
  }
  assert.equal(compareVersions('1.0.0+build.1','1.0.0+other'),0)
  for (const bad of ['bad','1.2.3garbage','01.2.3','1.2.3-01']) assert.throws(()=>compareVersions(bad,'1.2.3'),/Invalid version/)
})

test('checks official latest, installs the confirmed exact version and preserves settings', () => fixture(async c => {
  const info = await c.updater.check()
  assert.equal(info.latestVersion,'0.6.12')
  assert.equal(info.updateAvailable,true)
  assert.equal(info.registry,NPM_REGISTRY)
  assert.equal(c.requests[0].options.cache,'no-store')
  const result = await c.updater.apply(info.latestVersion)
  assert.deepEqual(c.calls,[{name:PACKAGE_NAME,version:'0.6.12',options:{registry:NPM_REGISTRY}}])
  for (const file of ['profile.md','state.json','skills.json']) {
    assert.equal(await fs.readFile(path.join(result.backupDir,file),'utf8'),await fs.readFile(path.join(c.stateDir,file),'utf8'))
  }
}))

for (const version of ['0.6.12','0.7.0','0.6.13-dev.1']) {
  test(`does not reinstall or downgrade ${version}`, () => fixture(async c => {
    c.bundle.version=version
    assert.equal((await c.updater.check()).updateAvailable,false)
    await assert.rejects(c.updater.apply('0.6.12'),/no newer/)
    assert.equal(c.calls.length,0)
  }))
}

for (const source of ['git','tarball',undefined]) {
  test(`does not use GitHub for unsupported source ${source}`, () => fixture(async c => {
    c.bundle.update=source
    assert.equal((await c.updater.check()).supported,false)
    assert.equal(c.requests.length,0)
  }))
}

test('missing plugin manager is reported without network access', () => fixture(async c => {
  const updater=createUpdater({stateDir:c.stateDir,getPluginManager:()=>undefined,fetchImpl:()=>assert.fail('network')})
  assert.equal((await updater.check()).supported,false)
}))

for (const changes of [{version:'bad'},{version:'0.7.0-beta.1'},{name:'other-package'},{dsh:{}},{deprecated:'Retired'}]) {
  test(`rejects invalid npm latest ${JSON.stringify(changes)}`, () => fixture(async c => {
    Object.assign(c.manifest,changes)
    await assert.rejects(c.updater.check())
    assert.equal(c.calls.length,0)
  }))
}

for (const target of [{incompatible:{runtime:'old'}},{bundle:false},{deprecated:'Retired'},{version:'0.6.11'}]) {
  test(`does not substitute another release when latest is unusable ${JSON.stringify(target)}`, () => fixture(async c => {
    Object.assign(c.target,target)
    await assert.rejects(c.updater.check(),/unavailable or incompatible/)
  }))
}

for (const listing of [{status:'refused',reason:'Offline'},{status:'listed',registry:'https://registry.npmmirror.com/',versions:[]}]) {
  test('registry failure or an alternate registry never reports already current', () => fixture(async c => {
    c.manager.listVersions=async()=>listing
    await assert.rejects(c.updater.check())
  }))
}

for (const response of [new Error('Offline'),{ok:false,status:503},{ok:true,json:async()=>{throw Error('invalid json')}}]) {
  test('npm network or metadata failure is an error without GitHub fallback', () => fixture(async c => {
    const updater=createUpdater({stateDir:c.stateDir,getPluginManager:()=>c.manager,fetchImpl:async()=>{
      if(response instanceof Error) throw response
      return response
    }})
    await assert.rejects(updater.check(),/npm official/)
  }))
}

test('latest changing after confirmation requires confirmation again', () => fixture(async c => {
  const info=await c.updater.check()
  c.manifest.version='0.6.13';c.target.version='0.6.13'
  await assert.rejects(c.updater.apply(info.latestVersion),/latest changed/)
  assert.equal(c.calls.length,0)
}))

test('update requires a confirmed version', () => fixture(async c => {
  await assert.rejects(c.updater.apply(),/confirm/)
  assert.equal(c.calls.length,0)
}))

for (const application of ['failed','cancelled',undefined]) {
  test(`host outcome ${application} is not a successful update`, () => fixture(async c => {
    c.manager.updateBundle=async()=>({result:{application}})
    await assert.rejects(c.updater.apply('0.6.12'),/did not complete/)
  }))
}

test('unexpected installed version is an error', () => fixture(async c => {
  c.manager.updateBundle=async()=>({result:{application:'applied'}})
  await assert.rejects(c.updater.apply('0.6.12'),/Expected 0.6.12, found 0.6.9/)
}))

test('restart-required outcome verifies the installed package', () => fixture(async c => {
  c.manager.updateBundle=async()=>{c.bundle.version='0.6.12';return {result:{application:'restart-required'}}}
  assert.equal((await c.updater.apply('0.6.12')).latestVersion,'0.6.12')
}))

test('backs up the appearance file for the current profile', () => fixture(async c => {
  const file=path.join(c.stateDir,'appearance.json')
  await fs.writeFile(file,'{"custom":"preserved"}\n')
  const updater=createUpdater({getPluginManager:()=>c.manager,stateDir:c.stateDir,profileDir:c.profileDir,fetchImpl:c.fetchImpl,extraStateFiles:{'appearance.json':file}})
  const result=await updater.apply('0.6.12')
  assert.equal(await fs.readFile(path.join(result.backupDir,'appearance.json'),'utf8'),'{"custom":"preserved"}\n')
}))

test('backup failure stops before installing', () => fixture(async c => {
  const updater=createUpdater({getPluginManager:()=>c.manager,stateDir:path.join(c.stateDir,'profile.md'),fetchImpl:c.fetchImpl})
  await assert.rejects(updater.apply('0.6.12'),/back up/)
  assert.equal(c.calls.length,0)
}))

test('an invalid profile policy stops before invoking the host updater',()=>fixture(async c=>{
  await fs.writeFile(path.join(c.profileDir,'pnpm-workspace.yaml'),'minimumReleaseAgeExclude: invalid\n')
  await assert.rejects(c.updater.apply('0.6.12'),/must be a list/)
  assert.equal(c.calls.length,0)
}))
