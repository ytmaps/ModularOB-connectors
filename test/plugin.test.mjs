import { test } from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { createObsidianService } from '../lib/obsidian.js'
import { registerObsidianFileTool } from '../lib/tool.js'
import { createSkillManager } from '../lib/skills.js'
import { registerVaultApi, API_PATH } from '../lib/api.js'
import { createProfileStore } from '../lib/profile.js'
import { createAppearanceStore, defaultAppearance } from '../lib/appearance.js'

async function setup() {
  const base = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-obsidian-host-'))
  const vault = path.join(base, 'Vault')
  await fsp.mkdir(vault, { recursive: true })
  await fsp.writeFile(path.join(vault, 'Welcome.md'), '# Welcome\n\nA task.\n')
  await fsp.mkdir(path.join(vault, 'Documents', 'Notes'), { recursive: true })
  const registryFile = path.join(base, 'obsidian.json')
  await fsp.writeFile(registryFile, JSON.stringify({ vaults: { a: { path: vault, ts: 1, open: true } }, cli: true }))
  const service = createObsidianService({}, { obsidianConfigFile: registryFile, stateFile: path.join(base, 'state.json') })
  return { base, vault, service, cleanup: () => fsp.rm(base, { recursive: true, force: true }) }
}

test('registers the vault file tool and executes actions', async () => {
  const { service, cleanup } = await setup()
  try {
    await service.select('session-a', 'a')
    const tools = []
    const ctx = { tools: { register(definition) { tools.push(definition); return () => {} } } }
    const dispose = registerObsidianFileTool(ctx, service)
    assert.equal(tools.length, 1)
    const tool = tools[0]
    assert.equal(tool.name, 'obsidian_file')
    assert.equal(tool.parameters.additionalProperties, false)
    const exec = { agent: { id: 'session-a' } }
    const read = await tool.execute({ action: 'read', path: 'Welcome.md' }, exec)
    assert.match(tool.output.render({ action: 'read' }, read)[0].text, /# Welcome/)
    const written = await tool.execute({ action: 'write', path: 'New.md', content: 'Body' }, exec)
    assert.equal(written.created, true)
    const listed = await tool.execute({ action: 'list' }, exec)
    assert.ok(listed.paths.includes('New.md'))
    const found = await tool.execute({ action: 'search', query: 'task' }, exec)
    assert.ok(found.matches.length >= 1)
    await assert.rejects(() => tool.execute({ action: 'read', path: 'Welcome.md' }, {}), /owning conversation/)
    dispose()
  } finally {
    await cleanup()
  }
})

test('skill manager lists, toggles, and persists the seven bundled skills', async () => {
  const stateFile = path.join(os.tmpdir(), `dsh-obsidian-skills-${process.pid}-${Date.now()}.json`)
  const registered = []
  const ctx = {
    logger: { warn() {} },
    get(name) {
      if (name !== 'skills') return undefined
      return {
        register(skill) {
          registered.push(skill)
          return () => {
            const index = registered.indexOf(skill)
            if (index >= 0) registered.splice(index, 1)
          }
        },
      }
    },
  }
  try {
    const manager = createSkillManager(ctx, { stateFile })
    assert.equal(manager.list().total, 7)
    assert.equal(manager.list().enabledCount, 7)
    manager.attach(ctx)
    assert.deepEqual(registered.map(skill => skill.name).sort(), [
      'defuddle',
      'json-canvas',
      'knap',
      'obsidian-bases',
      'obsidian-cli',
      'obsidian-headless',
      'obsidian-markdown',
    ])
    for (const skill of registered) {
      assert.ok(skill.description.length > 20)
      assert.ok(skill.content.length > 100)
      assert.equal(skill.source, 'bundled')
      assert.equal(skill.resourceBase.kind, 'directory')
      assert.equal(await fsp.stat(skill.resourceBase.path).then(stat => stat.isDirectory()), true)
    }
    const markdown = registered.find(skill => skill.name === 'obsidian-markdown')
    assert.ok(await fsp.stat(path.join(markdown.resourceBase.path, 'references', 'PROPERTIES.md')).then(stat => stat.isFile()))

    await manager.setEnabled('knap', false)
    assert.equal(registered.length, 6)
    assert.equal(manager.list().enabledCount, 6)
    const saved = JSON.parse(await fsp.readFile(stateFile, 'utf8'))
    assert.deepEqual(saved.disabled, ['knap'])
    manager.dispose()
    assert.equal(registered.length, 0)

    const reloaded = createSkillManager(ctx, { stateFile })
    reloaded.attach(ctx)
    assert.equal(registered.length, 6)
    assert.equal(reloaded.list().skills.find(skill => skill.name === 'knap').enabled, false)
    await reloaded.setEnabled('knap', true)
    assert.equal(registered.length, 7)
    reloaded.setSuspended(true)
    assert.equal(registered.length, 0)
    reloaded.setSuspended(false)
    assert.equal(registered.length, 7)
    await assert.rejects(() => reloaded.setEnabled('missing', true), /Unknown connector skill/)
    await assert.rejects(() => reloaded.setEnabled('knap', 'yes'), /boolean/)
    reloaded.dispose()
    assert.equal(registered.length, 0)
  } finally {
    await fsp.rm(stateFile, { force: true })
  }
})

test('vault API authenticates and dispatches', async () => {
  const { base, service, cleanup } = await setup()
  try {
    let route = null
    const ctx = {
      logger: { warn() {} },
      get: name => name === 'connection' ? connection : undefined,
      webServer: { register(candidate) { route = candidate; return () => {} } },
    }
    const connection = {
      authorizeIndex() {},
      admit(request) {
        if (request.headers.host !== '127.0.0.1:1') return { rejection: 403 }
        if (request.headers.authorization !== 'Bearer ok') return { rejection: 401 }
        return { peer: { principal: { kind: 'owner' } } }
      },
    }
    const defaultFile = path.join(base, 'profile-default.md')
    await fsp.writeFile(defaultFile, [
      '---',
      'dsh-profile-version: 1',
      'collections:',
      '  notes:',
      '    title: Notes',
      '    roots: [Notes]',
      '    aliases: [note]',
      'scopes: []',
      'templates: {}',
      'creation: {}',
      '---',
      '',
      '# Vault',
      '',
    ].join('\n'))
    const profile = createProfileStore({ file: path.join(base, 'profile.md'), defaultFile })
    const skillState = {
      skills: [{ name: 'obsidian-markdown', description: 'Markdown', enabled: true, source: 'bundled' }],
      total: 1,
      enabledCount: 1,
    }
    const skills = {
      list: () => skillState,
      setEnabled: async (name, enabled) => {
        if (name !== 'obsidian-markdown') throw new Error('unknown')
        skillState.skills[0].enabled = enabled
        skillState.enabledCount = enabled ? 1 : 0
        return skillState
      },
    }
    const updater = {
      check: async () => ({ supported: true, currentVersion: '0.6.0', latestVersion: '0.6.1', updateAvailable: true }),
      apply: async version => { assert.equal(version, '0.6.1'); return ({ supported: true, currentVersion: '0.6.0', latestVersion: '0.6.1', updateAvailable: true, result: { changed: true } }) },
    }
    registerVaultApi(ctx, service, { profile, skills, updater, appearance: createAppearanceStore({ file: path.join(base, 'appearance.json'), profile: 'test' }) })
    assert.equal(route.path, API_PATH)

    const call = async (payload, headers = { host: '127.0.0.1:1', authorization: 'Bearer ok' }) => {
      const req = new PassThrough()
      req.method = 'POST'
      req.headers = headers
      const res = {
        statusCode: 0,
        headersSent: false,
        body: '',
        writeHead(status) { this.statusCode = status; this.headersSent = true },
        end(body) { this.body = body ?? '' },
      }
      const pending = route.handler(req, res)
      setTimeout(() => { req.end(JSON.stringify(payload)) }, 0)
      await pending
      return { status: res.statusCode, body: JSON.parse(res.body) }
    }

    const listed = await call({ method: 'vaults', params: { sessionId: 's' } })
    assert.equal(listed.status, 200)
    assert.equal(listed.body.value.vaults.length, 1)
    assert.equal(listed.body.value.selectedId, null)
    assert.equal(listed.body.value.enabled, true)
    const selected = await call({ method: 'select', params: { sessionId: 's', vaultId: 'a' } })
    assert.equal(selected.body.value.selectedId, 'a')
    assert.equal((await call({ method: 'vaults', params: { sessionId: 's' } })).body.value.selectedId, 'a')
    const cleared = await call({ method: 'clear', params: { sessionId: 's' } })
    assert.equal(cleared.body.value.selectedId, null)
    assert.equal((await call({ method: 'vaults', params: { sessionId: 's' } })).body.value.selectedId, null)
    assert.equal((await call({ method: 'vaults' }, { host: '127.0.0.1:1' })).status, 401)
    assert.equal((await call({ method: 'vaults' }, { host: 'evil:1', authorization: 'Bearer ok' })).status, 403)
    assert.equal((await call({ method: 'nope' })).status, 400)
    const appearance = await call({ method: 'appearance.get' })
    assert.equal(appearance.body.value.profile, 'test')
    const palette = defaultAppearance(); palette.enabled = true; palette.light.canvas = '#f6f1e7'
    assert.equal((await call({ method: 'appearance.save', params: { revision: 0, appearance: palette } })).body.value.revision, 1)
    assert.equal((await call({ method: 'appearance.save', params: { revision: 0, appearance: palette } })).body.error.code, 'appearance-conflict')
    assert.equal((await call({ method: 'appearance.save' }, { host: '127.0.0.1:1' })).status, 401)

    assert.equal((await call({method:'autoSelect',params:{sessionId:'host-default',vaultPath:path.join(base,'Vault')}})).body.value.selectedId,'a')
    assert.equal((await call({method:'autoSelect',params:{sessionId:'denied',vaultPath:base}}, {host:'127.0.0.1:1'})).status,401)
    const model = await call({ method: 'profile.model.get' })
    assert.equal(model.body.value.error, null)
    assert.equal(model.body.value.model.collections.length, 1)
    const edited = model.body.value.model
    edited.collections[0].title = 'Edited notes'
    const savedModel = await call({ method: 'profile.model.save', params: { model: edited } })
    assert.equal(savedModel.body.value.saved, true)
    assert.equal(savedModel.body.value.model.collections[0].title, 'Edited notes')
    const invalid = model.body.value.model
    invalid.collections[0].roots = []
    const rejected = await call({ method: 'profile.model.save', params: { model: invalid } })
    assert.equal(rejected.body.value.saved, false)
    assert.ok(rejected.body.value.errors.length > 0)

    const folders = await call({ method: 'vault.folders', params: { vaultId: 'a' } })
    assert.ok(folders.body.value.folders.includes('Documents'))
    assert.ok(folders.body.value.folders.includes('Documents/Notes'))

    const listedSkills = await call({ method: 'skills.list' })
    assert.equal(listedSkills.body.value.total, 1)
    assert.equal(listedSkills.body.value.skills[0].name, 'obsidian-markdown')
    const toggledSkill = await call({ method: 'skills.setEnabled', params: { name: 'obsidian-markdown', enabled: false } })
    assert.equal(toggledSkill.body.value.skills[0].enabled, false)
    assert.equal(toggledSkill.body.value.enabledCount, 0)

    const update = await call({ method: 'update.check' })
    assert.equal(update.body.value.updateAvailable, true)
    const applied = await call({ method: 'update.apply', params: { version: '0.6.1' } })
    assert.equal(applied.body.value.result.changed, true)

    const preferences = await call({ method: 'settings.get' })
    assert.equal(preferences.body.value.activeNote, true)
    const changed = await call({ method: 'settings.set', params: { activeNote: false } })
    assert.equal(changed.body.value.activeNote, false)
    assert.equal((await call({ method: 'settings.get' })).body.value.activeNote, false)
    const disabled = await call({ method: 'settings.set', params: { enabled: false } })
    assert.equal(disabled.body.value.enabled, false)
    assert.equal((await call({ method: 'settings.get' })).body.value.enabled, false)
    const enabled = await call({ method: 'settings.set', params: { enabled: true } })
    assert.equal(enabled.body.value.enabled, true)

    const profileDefault = await call({ method: 'profile.get' })
    assert.equal(profileDefault.body.value.source, 'custom')
    const saved = await call({ method: 'profile.set', params: { text: '# Edited\n' } })
    assert.equal(saved.body.value.source, 'custom')
    assert.equal((await call({ method: 'profile.get' })).body.value.text, '# Edited\n')
    const restored = await call({ method: 'profile.reset' })
    assert.equal(restored.body.value.source, 'default')
    assert.match(restored.body.value.text, /dsh-profile-version: 1/)
  } finally {
    await cleanup()
  }
})
