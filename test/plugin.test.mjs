import { test } from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { createObsidianService } from '../lib/obsidian.js'
import { registerObsidianFileTool } from '../lib/tool.js'
import { registerSkills } from '../lib/skills.js'
import { registerVaultApi, API_PATH } from '../lib/api.js'
import { createProfileStore } from '../lib/profile.js'

async function setup() {
  const base = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-obsidian-host-'))
  const vault = path.join(base, 'Vault')
  await fsp.mkdir(vault, { recursive: true })
  await fsp.writeFile(path.join(vault, 'Welcome.md'), '# Welcome\n\nA task.\n')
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

test('registers all bundled connector skills', async () => {
  const registered = []
  const ctx = {
    logger: { warn() {} },
    get(name) {
      if (name !== 'skills') return undefined
      return { register(skill) { registered.push(skill); return () => {} } }
    },
  }
  const dispose = registerSkills(ctx)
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
  dispose()
})

test('vault API authenticates and dispatches', async () => {
  const { base, service, cleanup } = await setup()
  try {
    let route = null
    const ctx = {
      logger: { warn() {} },
      webServer: { register(candidate) { route = candidate; return () => {} } },
    }
    const connection = {
      admit(request) {
        if (request.headers.host !== '127.0.0.1:1') return { rejection: 403 }
        if (request.headers.authorization !== 'Bearer ok') return { rejection: 401 }
        return { peer: { principal: 'owner' } }
      },
    }
    const defaultFile = path.join(base, 'profile-default.md')
    await fsp.writeFile(defaultFile, '# Bundled profile\n')
    const profile = createProfileStore({ file: path.join(base, 'profile.md'), defaultFile })
    registerVaultApi(ctx, service, { connection, profile })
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
    const selected = await call({ method: 'select', params: { sessionId: 's', vaultId: 'a' } })
    assert.equal(selected.body.value.selectedId, 'a')
    assert.equal((await call({ method: 'vaults', params: { sessionId: 's' } })).body.value.selectedId, 'a')
    const cleared = await call({ method: 'clear', params: { sessionId: 's' } })
    assert.equal(cleared.body.value.selectedId, null)
    assert.equal((await call({ method: 'vaults', params: { sessionId: 's' } })).body.value.selectedId, null)
    assert.equal((await call({ method: 'vaults' }, { host: '127.0.0.1:1' })).status, 401)
    assert.equal((await call({ method: 'vaults' }, { host: 'evil:1', authorization: 'Bearer ok' })).status, 403)
    assert.equal((await call({ method: 'nope' })).status, 400)

    const profileDefault = await call({ method: 'profile.get' })
    assert.equal(profileDefault.body.value.source, 'default')
    assert.match(profileDefault.body.value.text, /Bundled profile/)
    const saved = await call({ method: 'profile.set', params: { text: '# Edited\n' } })
    assert.equal(saved.body.value.source, 'custom')
    assert.equal((await call({ method: 'profile.get' })).body.value.text, '# Edited\n')
    const restored = await call({ method: 'profile.reset' })
    assert.equal(restored.body.value.source, 'default')
    assert.match(restored.body.value.text, /Bundled profile/)
  } finally {
    await cleanup()
  }
})
