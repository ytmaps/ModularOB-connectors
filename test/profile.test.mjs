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

test('the bundled profile is the shipped FLOWTEXT.md', async () => {
  const file = path.join(os.tmpdir(), `dsh-obsidian-profile-probe-${process.pid}.md`)
  try {
    const store = createProfileStore({ file })
    const text = store.text()
    assert.match(text, /^---\nflowtext-version: 1/)
    assert.ok(text.includes('卢曼卡片笔记工作流'))
    assert.ok(text.includes('Documents/I.P.A.R.A/0-收集箱'))
    assert.equal(store.describe().charCount, text.length)
    assert.ok(store.describe().charCount > 3000)
  } finally {
    await fsp.rm(file, { force: true })
  }
})
