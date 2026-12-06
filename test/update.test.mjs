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
  const installs = []
  const manager = {
    async listBundles() { return [bundle] },
    async updateBundle(name, version, options) {
      calls.push({ name, version, options })
      return { changed: true, application: 'applied', stage: 'install', target: name }
    },
    async installBundle(spec, options) {
      installs.push({ spec, options })
      return { changed: true, application: 'applied', stage: 'install', target: PACKAGE_NAME }
    },
  }
  const fetchImpl = async (url) => {
    if (url.includes('/commits')) return { ok: true, status: 200, json: async () => [{ sha: SHA }] }
    if (url.endsWith('/package.json')) return { ok: true, status: 200, json: async () => ({ version: '0.6.1' }) }
    return { ok: false, status: 404, json: async () => ({}) }
  }
  return { stateDir, manager, bundle, calls, installs, fetchImpl, cleanup: () => fsp.rm(stateDir, { recursive: true, force: true }) }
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

test('updates a non-Git install from the latest release tarball', async () => {
  const { stateDir, manager, bundle, installs, cleanup } = await setup()
  try {
    bundle.update = undefined
    bundle.source = 'link:/Users/me/dev/modularob-connectors'
    const fetchImpl = async (url) => {
      if (url.endsWith('/releases/latest')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            tag_name: 'v0.6.2',
            assets: [{ name: 'obsidian-connector.tgz', browser_download_url: 'https://example.com/obsidian-connector.tgz' }],
          }),
        }
      }
      return { ok: false, status: 404, json: async () => ({}) }
    }
    const updater = createUpdater({ getPluginManager: () => manager, stateDir, fetchImpl })
    const info = await updater.check()
    assert.equal(info.supported, true)
    assert.equal(info.mode, 'tarball')
    assert.equal(info.latestVersion, '0.6.2')
    assert.equal(info.assetUrl, 'https://example.com/obsidian-connector.tgz')
    const applied = await updater.apply()
    assert.equal(installs.length, 1)
    assert.equal(installs[0].spec, 'https://example.com/obsidian-connector.tgz')
    assert.equal(installs[0].options.enabled, true)
    assert.equal(installs[0].options.expected.name, PACKAGE_NAME)
    assert.equal(installs[0].options.expected.version, '0.6.2')
    assert.equal(applied.backupDir !== null, true)
  } finally {
    await cleanup()
  }
})

test('falls back to the GitHub source archive when the release has no tarball', async () => {
  const { stateDir, manager, bundle, installs, cleanup } = await setup()
  try {
    bundle.update = undefined
    bundle.source = 'link:/Users/me/dev/modularob-connectors'
    const fetchImpl = async (url) => {
      if (url.endsWith('/releases/latest')) return { ok: false, status: 404, json: async () => ({}) }
      if (url.includes('/commits')) return { ok: true, status: 200, json: async () => [{ sha: SHA }] }
      if (url.endsWith('/package.json')) return { ok: true, status: 200, json: async () => ({ version: '0.6.2' }) }
      return { ok: false, status: 404, json: async () => ({}) }
    }
    const updater = createUpdater({ getPluginManager: () => manager, stateDir, fetchImpl })
    const info = await updater.check()
    assert.equal(info.supported, true)
    assert.equal(info.mode, 'archive')
    assert.equal(info.updateAvailable, true)
    // 直连 codeload：github.com/archive 会二次跳转，受限网络下多一跳更易失败
    assert.equal(info.assetUrl, `https://codeload.github.com/ytmaps/ModularOB-connectors/tar.gz/${SHA}`)
    await updater.apply()
    assert.equal(installs.length, 1)
    assert.equal(installs[0].spec, info.assetUrl)
  } finally {
    await cleanup()
  }
})

test('reports a missing plugin manager without touching state', async () => {
  const { stateDir, cleanup } = await setup()
  try {
    const updater = createUpdater({ getPluginManager: () => undefined, stateDir })
    const info = await updater.check()
    assert.equal(info.supported, false)
    assert.match(info.reason, /plugin manager/i)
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

test('updates a registry install through the plugin manager, without GitHub', async () => {
  const { stateDir, manager, bundle, calls, cleanup } = await setup()
  try {
    bundle.update = 'registry'
    bundle.source = PACKAGE_NAME
    const listing = {
      status: 'listed',
      installed: '0.6.0',
      registry: 'https://registry.npmmirror.com/',
      versions: [{ version: '0.6.2', bundle: true }, { version: '0.6.1', bundle: true }],
    }
    manager.listVersions = async () => listing
    // GitHub must not be reached on the registry path.
    const failingFetch = async () => {
      throw new Error('GitHub must not be contacted for a registry install')
    }
    const updater = createUpdater({ getPluginManager: () => manager, stateDir, fetchImpl: failingFetch })
    const info = await updater.check()
    assert.equal(info.supported, true)
    assert.equal(info.mode, 'registry')
    assert.equal(info.latestVersion, '0.6.2')
    assert.equal(info.updateAvailable, true)
    await updater.apply()
    assert.equal(calls.length, 1)
    assert.equal(calls[0].name, PACKAGE_NAME)
    assert.equal(calls[0].version, '0.6.2')
  } finally {
    await cleanup()
  }
})

for (const listing of [
  { status: 'listed', registry: null, versions: [] },
  { status: 'refused', reason: 'Registry unavailable' },
]) {
  test(`registry ${listing.status} never falls through to GitHub`, async () => {
    const { stateDir, manager, bundle, cleanup } = await setup()
    try {
      bundle.update = 'registry'
      manager.listVersions = async () => listing
      const updater = createUpdater({ getPluginManager: () => manager, stateDir,
        fetchImpl: async () => assert.fail('GitHub must not be contacted') })
      if (listing.status === 'listed') {
        assert.equal((await updater.check()).updateAvailable, false)
      } else {
        await assert.rejects(updater.check, /Registry unavailable/)
      }
    } finally { await cleanup() }
  })
}

test('registry updates skip prereleases and incompatible packages', async () => {
  const { stateDir, manager, bundle, cleanup } = await setup()
  try {
    bundle.update = 'registry'
    manager.listVersions = async () => ({ status: 'listed', registry: null, versions: [
      { version: '0.9.0', bundle: true, incompatible: {} },
      { version: '0.8.0-beta.1', bundle: true },
      { version: '0.7.0', bundle: false },
      { version: '0.6.1', bundle: true },
      { version: '0.6.2', bundle: true },
    ] })
    const updater = createUpdater({ getPluginManager: () => manager, stateDir })
    assert.equal((await updater.check()).latestVersion, '0.6.2')
  } finally { await cleanup() }
})

test('update backup includes the current profile appearance file', async () => {
  const { stateDir, manager, fetchImpl, cleanup } = await setup()
  try {
    const file = path.join(stateDir, 'profile-appearance.json')
    await fsp.writeFile(file, '{"schema":1,"custom":"preserved"}\n')
    const updater = createUpdater({ getPluginManager: () => manager, stateDir, fetchImpl, extraStateFiles: { 'appearance.json': file } })
    const applied = await updater.apply()
    assert.equal(await fsp.readFile(path.join(applied.backupDir, 'appearance.json'), 'utf8'), '{"schema":1,"custom":"preserved"}\n')
  } finally { await cleanup() }
})
