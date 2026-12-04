import { test } from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createUpdater, compareVersions, PACKAGE_NAME } from '../lib/update.js'

const SHA = 'a'.repeat(40)
const OLD_SHA = 'b'.repeat(40)

async function setup() {
  const stateDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-obsidian-update-'))
  await fsp.writeFile(path.join(stateDir, 'profile.md'), '# My profile\n')
  await fsp.writeFile(path.join(stateDir, 'state.json'), '{"selected":{}}\n')
  await fsp.writeFile(path.join(stateDir, 'skills.json'), '{"version":1,"disabled":[]}\n')
  const calls = []
  const bundle = {
    name: PACKAGE_NAME,
    installed: true,
    availability: 'profile',
    version: '0.6.0',
    update: 'git',
    source: `github:ytmaps/ModularOB-connectors#${OLD_SHA}`,
  }
  const manager = {
    async listBundles() { return [bundle] },
    async updateBundle(name, version, options) {
      calls.push({ name, version, options })
      return { changed: true, application: 'applied', stage: 'install', target: name }
    },
  }
  const fetchImpl = async (url) => {
    if (url.includes('/commits')) return { ok: true, status: 200, json: async () => [{ sha: SHA }] }
    if (url.endsWith('/package.json')) return { ok: true, status: 200, json: async () => ({ version: '0.6.1' }) }
    return { ok: false, status: 404, json: async () => ({}) }
  }
  return { stateDir, manager, bundle, calls, fetchImpl, cleanup: () => fsp.rm(stateDir, { recursive: true, force: true }) }
}

test('compareVersions orders numeric versions', () => {
  assert.ok(compareVersions('0.6.1', '0.6.0') > 0)
  assert.ok(compareVersions('0.6.0', '0.6.0') === 0)
  assert.ok(compareVersions('0.5.9', '0.6.0') < 0)
  assert.throws(() => compareVersions('bad', '0.6.0'), /Invalid version/)
})

test('checks a Git install and applies a pinned GitHub update', async () => {
  const { stateDir, manager, calls, fetchImpl, cleanup } = await setup()
  try {
    const updater = createUpdater({ getPluginManager: () => manager, stateDir, fetchImpl })
    const info = await updater.check()
    assert.equal(info.supported, true)
    assert.equal(info.currentVersion, '0.6.0')
    assert.equal(info.latestVersion, '0.6.1')
    assert.equal(info.updateAvailable, true)
    assert.equal(info.sha, SHA)
    assert.equal(info.spec, `github:ytmaps/ModularOB-connectors#${SHA}`)

    const originalProfile = await fsp.readFile(path.join(stateDir, 'profile.md'), 'utf8')
    const applied = await updater.apply()
    assert.equal(applied.backupDir !== null, true)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].name, PACKAGE_NAME)
    assert.equal(calls[0].version, '0.6.1')
    assert.equal(calls[0].options.spec, `github:ytmaps/ModularOB-connectors#${SHA}`)
    assert.equal(await fsp.readFile(path.join(stateDir, 'profile.md'), 'utf8'), originalProfile)
    const backupProfile = await fsp.readFile(path.join(applied.backupDir, 'profile.md'), 'utf8')
    assert.equal(backupProfile, originalProfile)
    assert.equal(await fsp.readFile(path.join(stateDir, 'state.json'), 'utf8'), '{"selected":{}}\n')
    assert.equal(await fsp.readFile(path.join(applied.backupDir, 'skills.json'), 'utf8'), '{"version":1,"disabled":[]}\n')
  } finally {
    await cleanup()
  }
})

test('reports no update when the remote version is not newer', async () => {
  const { stateDir, manager, cleanup } = await setup()
  try {
    const sameVersionFetch = async (url) => {
      if (url.includes('/commits')) return { ok: true, status: 200, json: async () => [{ sha: SHA }] }
      return { ok: true, status: 200, json: async () => ({ version: '0.6.0' }) }
    }
    const updater = createUpdater({ getPluginManager: () => manager, stateDir, fetchImpl: sameVersionFetch })
    const info = await updater.check()
    assert.equal(info.supported, true)
    assert.equal(info.updateAvailable, false)
    await assert.rejects(() => updater.apply(), /Already at 0\.6\.0/)
  } finally {
    await cleanup()
  }
})

test('reports unsupported installs without touching state', async () => {
  const { stateDir, bundle, cleanup } = await setup()
  try {
    bundle.update = undefined
    const updater = createUpdater({ getPluginManager: () => ({ listBundles: async () => [bundle] }), stateDir })
    const info = await updater.check()
    assert.equal(info.supported, false)
    assert.match(info.reason, /not a GitHub Git install/)
  } finally {
    await cleanup()
  }
})

test('rejects an invalid remote version', async () => {
  const { stateDir, manager, cleanup } = await setup()
  try {
    const badFetch = async (url) => {
      if (url.includes('/commits')) return { ok: true, status: 200, json: async () => [{ sha: SHA }] }
      return { ok: true, status: 200, json: async () => ({ version: 'not-a-version' }) }
    }
    const updater = createUpdater({ getPluginManager: () => manager, stateDir, fetchImpl: badFetch })
    await assert.rejects(() => updater.check(), /no valid version/)
  } finally {
    await cleanup()
  }
})
