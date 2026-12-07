import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import runtime from '../lib/web-runtime.cjs'

async function installationFixture(run) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-install-state-'))
  try {
    const dshHome = path.join(home, 'custom-dsh')
    const profile = path.join(dshHome, 'profiles/web')
    const directory = path.join(profile, 'node_modules/modularob-connectors')
    await fs.mkdir(directory, { recursive: true })
    await fs.writeFile(path.join(profile, 'package.json'), JSON.stringify({ dependencies: { 'modularob-connectors': '0.6.12' } }))
    await fs.writeFile(path.join(directory, 'package.json'), JSON.stringify({ name: 'modularob-connectors', version: '0.6.12', main: 'index.js', dsh: { bundle: { patch: './cordis.patch.yml' } } }))
    await fs.writeFile(path.join(directory, 'index.js'), '')
    await fs.writeFile(path.join(directory, 'cordis.patch.yml'), '')
    const executable = path.join(home, 'dsh')
    await fs.writeFile(executable, '#!/bin/sh\necho 0.2.2-rc.5\n', { mode: 0o755 })
    const options = { home, env: { ...process.env, DSH_HOME: dshHome }, candidatePaths: [executable] }
    await run({ home, profile, directory, executable, options })
  } finally { await fs.rm(home, { recursive: true, force: true }) }
}

test('checks a runnable CLI and actual npm files in the custom Web profile', { skip: process.platform === 'win32' }, () => installationFixture(async c => {
  const state = await runtime.inspectInstallation(c.options)
  assert.equal(state.cli.installed, true)
  assert.equal(state.cli.version, '0.2.2-rc.5')
  assert.equal(state.connector.installed, true)
  assert.equal(state.connector.version, '0.6.12')
}))

test('uninstalled, dangling and broken executables do not count as installed', { skip: process.platform === 'win32' }, () => installationFixture(async c => {
  await fs.unlink(c.executable)
  assert.equal((await runtime.inspectInstallation(c.options)).cli.installed, false)
  await fs.symlink(path.join(c.home, 'removed-cli'), c.executable)
  assert.equal((await runtime.inspectInstallation(c.options)).cli.installed, false)
  await fs.unlink(c.executable)
  await fs.writeFile(c.executable, '#!/bin/sh\necho 0.2.2\nexit 1\n', { mode: 0o755 })
  assert.equal((await runtime.inspectInstallation(c.options)).cli.installed, false)
}))

for (const missing of ['package.json', 'index.js', 'cordis.patch.yml']) {
  test(`connector with missing ${missing} needs repair`, () => installationFixture(async c => {
    await fs.unlink(path.join(c.directory, missing))
    const state = await runtime.inspectInstallation({ ...c.options, probe: async () => '0.2.2' })
    assert.equal(state.connector.installed, false)
  }))
}

test('a stale profile dependency does not count as an installed connector', () => installationFixture(async c => {
  await fs.writeFile(path.join(c.profile, 'package.json'), '{"dependencies":{}}')
  assert.equal((await runtime.inspectInstallation({ ...c.options, probe: async () => '0.2.2' })).connector.installed, false)
}))

test('an old archive install enters npm repair', () => installationFixture(async c => {
  await fs.writeFile(path.join(c.profile, 'package.json'), JSON.stringify({ dependencies: { 'modularob-connectors': 'file:old.tgz' } }))
  assert.equal((await runtime.inspectInstallation({ ...c.options, probe: async () => '0.2.2' })).connector.installed, false)
}))

for (const cli of [true, false]) for (const connector of [true, false]) for (const running of [true, false]) {
  test(`entry: cli=${cli}, connector=${connector}, service=${running}`, async () => {
    const calls = []
    const plugin = {
      settings: { dshWebInstalled: true, dshWebUrl: 'stale' },
      async saveSettings() { calls.push('save') },
      readDshWebUrl() { calls.push('url'); return 'http://127.0.0.1:30890/?token=fixture' },
      async isDshWebRunning() { calls.push('health'); return running },
      async openInDshWebViewer() { calls.push('open') },
      async installDshWeb(options) { assert.equal(options.updateDsh, false); calls.push('install') },
    }
    await runtime.openWeb(plugin, () => {}, async () => { calls.push('inspect'); return { cli: { installed: cli }, connector: { installed: connector } } })
    assert.equal(calls[0], 'inspect')
    assert.equal(calls.includes('open'), cli && connector && running)
    assert.equal(calls.includes('install'), !(cli && connector && running))
    if (!cli || !connector) {
      assert.equal(calls.includes('health'), false)
      assert.equal(plugin.settings.dshWebInstalled, false)
    }
    assert.equal(plugin._modularobDshOpening, false)
  })
}

test('concurrent clicks do not start duplicate checks or installers', async () => {
  let release, checks = 0, installs = 0
  const gate = new Promise(resolve => { release = resolve })
  const plugin = { settings: {}, saveSettings: async () => {}, installDshWeb: async () => { installs++ } }
  const inspect = async () => { checks++; await gate; return { cli: { installed: false }, connector: { installed: false } } }
  const first = runtime.openWeb(plugin, () => {}, inspect)
  await runtime.openWeb(plugin, () => {}, inspect)
  release(); await first
  assert.equal(checks, 1); assert.equal(installs, 1)
  plugin._dshInstalling = true
  await runtime.openWeb(plugin, () => {}, inspect)
  assert.equal(checks, 1)
})

test('running service uses a fast on-disk check without launching dsh --version', () => installationFixture(async c => {
  const state = await runtime.inspectInstallation({ ...c.options, verifyExecutable:false, probe:()=>assert.fail('CLI probe must not run on the open path') })
  assert.equal(state.cli.installed,true)
  assert.equal(state.cli.verified,false)
}))

test('preserves caller PATH and retries nvm when a different Node gives empty output', () => installationFixture(async c => {
  const bin=path.join(c.home,'.nvm/versions/node/v24.23.0/bin')
  await fs.mkdir(bin,{recursive:true})
  const seen=[]
  const state=await runtime.inspectInstallation({...c.options,platform:'darwin',env:{...c.options.env,PATH:'caller-node'},probe:async(executable,env)=>{
    seen.push(env.PATH)
    return env.PATH.startsWith(bin+':')?'0.2.2-rc.5':''
  }})
  assert.ok(seen[0].startsWith('caller-node:'))
  assert.equal(state.cli.installed,true)
  assert.equal(state.cli.version,'0.2.2-rc.5')
}))

test('live service opens without a version probe or reinstallation', async () => {
  const checks=[],calls=[]
  const plugin={settings:{},saveSettings:async()=>{},readDshWebUrl:()=> 'http://127.0.0.1:30890/?token=fixture',isDshWebRunning:async()=>true,openInDshWebViewer:async()=>calls.push('open'),installDshWeb:()=>assert.fail('must not reinstall')}
  await runtime.openWeb(plugin,()=>assert.fail('must not show repair notice'),async options=>{
    checks.push(options);assert.equal(options.verifyExecutable,false)
    return {cli:{installed:true,verified:false},connector:{installed:true}}
  })
  assert.equal(checks.length,1);assert.deepEqual(calls,['open'])
})

test('missing CLI enters the shared checked installer without duplicate repair notices', async () => {
  let repaired=false
  const plugin={settings:{},saveSettings:async()=>{},isDshWebRunning:()=>assert.fail('disk state wins'),
    repairDshWeb:()=>assert.fail('must not reenter another notice layer'),installDshWeb:async options=>{assert.equal(options.repair,true);repaired=true}}
  await runtime.openWeb(plugin,()=>{},async()=>({cli:{installed:false},connector:{installed:true}}))
  assert.equal(repaired,true)
})

test('a stopped service starts its installed CLI without another package installation', async () => {
  let started=false
  const plugin={settings:{},readDshWebUrl:()=>'',restartDshWeb:async()=>{assert.equal(plugin._modularobDshOpening,false);started=true},installDshWeb:()=>assert.fail('must not reinstall')}
  await runtime.openWeb(plugin,()=>{},async()=>({cli:{installed:true,verified:true},connector:{installed:true}}))
  assert.equal(started,true)
})

for(const cli of [false,true])test('a first Web installation is not labelled repair even with a shared global CLI',async()=>{
 const notices=[];let options
 const plugin={settings:{},saveSettings:async()=>{},installDshWeb:async value=>{options=value}}
 await runtime.openWeb(plugin,message=>notices.push(message),async()=>({cli:{installed:cli},connector:{installed:false},hasArtifacts:false}))
 assert.equal(options.repair,false);assert.deepEqual(notices,[])
})
