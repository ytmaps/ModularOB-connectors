import { test } from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createProfileStore } from '../lib/profile.js'

async function setup() {
  const base = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-obsidian-profile-'))
  const defaultFile = path.join(base, 'default.md')
  await fsp.writeFile(defaultFile, '# Bundled profile\n\n- Notes/\n')
  return { base, defaultFile, file: path.join(base, 'profile.md'), cleanup: () => fsp.rm(base, { recursive: true, force: true }) }
}

test('bundled default, override, and reset', async () => {
  const { defaultFile, file, cleanup } = await setup()
  try {
    const store = createProfileStore({ file, defaultFile })
    assert.equal(store.describe().source, 'default')
    assert.match(store.text(), /Bundled profile/)

    await store.set('# Custom profile\n')
    assert.equal(store.describe().source, 'custom')
    assert.equal(store.text(), '# Custom profile\n')

    const reloaded = createProfileStore({ file, defaultFile })
    assert.equal(reloaded.text(), '# Custom profile\n')
    assert.equal(reloaded.describe().source, 'custom')

    await reloaded.reset()
    assert.equal(reloaded.describe().source, 'default')
    assert.match(reloaded.text(), /Bundled profile/)

    await assert.rejects(() => reloaded.set('x'.repeat(64_001)), /exceeds 64000/)
    await assert.rejects(() => reloaded.set(42), /must be text/)
  } finally {
    await cleanup()
  }
})

test('the bundled profile uses the DSH schema', async () => {
  const file = path.join(os.tmpdir(), `dsh-obsidian-profile-probe-${process.pid}.md`)
  try {
    const store = createProfileStore({ file })
    const text = store.text()
    assert.match(text, /^---\ndsh-profile-version: 1/)
    assert.ok(text.includes('卢曼卡片笔记工作流'))
    assert.ok(text.includes('Documents/I.P.A.R.A/0-收集箱'))
    assert.equal(text.includes('search-mode'), false)
    assert.equal(text.includes('flowtext-version'), false)
    assert.equal(text.includes('file-types'), false)
    assert.equal(text.includes('collection:'), false)
    assert.equal(text.includes('搜索间接描述时优先选择 collection'), false)
    assert.equal(store.describe().charCount, text.length)
    const parsed = store.model()
    assert.equal(typeof parsed.model.scopes[0].rules, 'string')
    assert.equal(parsed.error, null)
    assert.equal(parsed.model.collections.length, 14)
    assert.equal(parsed.model.scopes.length, 2)
    assert.equal(parsed.model.templates.length, 5)
    assert.equal(parsed.model.body.length, 5)
    assert.deepEqual(store.validate(parsed.model), [])
  } finally {
    await fsp.rm(file, { force: true })
  }
})

test('structured model saves and reparses', async () => {
  const file = path.join(os.tmpdir(), `dsh-obsidian-profile-model-${process.pid}.md`)
  try {
    const store = createProfileStore({ file })
    const parsed = store.model()
    const model = parsed.model
    model.collections[0].title = '改过的资料类型'
    model.collections[0].aliases = ['别名一', '别名二']
    assert.deepEqual(store.validate(model), [])
    const saved = await store.saveModel(model)
    assert.equal(saved.error, null)
    assert.equal(saved.model.collections[0].title, '改过的资料类型')
    assert.deepEqual(saved.model.collections[0].aliases, ['别名一', '别名二'])
    const reloaded = createProfileStore({ file })
    assert.equal(reloaded.model().model.collections[0].title, '改过的资料类型')
    assert.equal(reloaded.describe().source, 'custom')
  } finally {
    await fsp.rm(file, { force: true })
  }
})
