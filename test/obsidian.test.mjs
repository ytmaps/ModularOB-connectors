import { test } from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createObsidianService, defaultObsidianConfigFile } from '../lib/obsidian.js'

async function setup() {
  const base = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-obsidian-'))
  const vault = path.join(base, 'Vault')
  await fsp.mkdir(path.join(vault, 'Notes'), { recursive: true })
  await fsp.mkdir(path.join(vault, 'Projects'), { recursive: true })
  await fsp.mkdir(path.join(vault, '.hidden'), { recursive: true })
  await fsp.writeFile(path.join(vault, 'Welcome.md'), '# Welcome\n\nA task and [[Notes/Plan]].\n')
  await fsp.writeFile(path.join(vault, 'Notes', 'Plan.md'), '# Plan\n\n- [ ] First task\n')
  await fsp.writeFile(path.join(vault, 'Projects', 'Board.canvas'), '{"nodes":[],"edges":[]}')
  await fsp.writeFile(path.join(vault, '.hidden', 'secret.md'), 'hidden\n')
  const missing = path.join(base, 'Missing')
  const registryFile = path.join(base, 'obsidian.json')
  await fsp.writeFile(registryFile, JSON.stringify({
    vaults: {
      a: { path: vault, ts: 20, open: true },
      b: { path: path.join(base, 'Other'), ts: 10 },
      m: { path: missing, ts: 30, open: true },
    },
    cli: true,
  }))
  const stateFile = path.join(base, 'state.json')
  const service = createObsidianService({}, { obsidianConfigFile: registryFile, stateFile })
  return { base, vault, registryFile, stateFile, service, cleanup: () => fsp.rm(base, { recursive: true, force: true }) }
}

test('discovers vaults from Obsidian registry and config', async () => {
  const { base, service, cleanup } = await setup()
  try {
    const listed = service.list('session-1')
    assert.equal(listed.registryFound, true)
    assert.equal(listed.cli, true)
    assert.equal(listed.vaults.length, 3)
    assert.equal(listed.selectedId, null)
    assert.equal(listed.vaults[0].id, 'm', 'open vaults sort by timestamp first')
    assert.equal(listed.vaults.find(vault => vault.id === 'a').exists, true)
    assert.equal(listed.vaults.find(vault => vault.id === 'm').exists, false)
    assert.equal(defaultObsidianConfigFile().endsWith('obsidian.json'), true)
  } finally {
    await cleanup()
  }
})

test('selection is per conversation and persists', async () => {
  const { service, stateFile, cleanup } = await setup()
  try {
    assert.equal(service.promptText('session-1'), '')
    const selected = await service.select('session-1', 'a')
    assert.equal(selected.selectedId, 'a')
    assert.match(service.promptText('session-1'), /Obsidian vault for this conversation/)
    assert.equal(service.promptText('session-2'), '')
    assert.equal(service.list('session-1').selectedId, 'a')
    await assert.rejects(() => service.select('session-1', 'nope'), /not available/)
    await assert.rejects(() => service.select('session-1', 'm'), /does not exist/)

    const reloaded = createObsidianService({}, { obsidianConfigFile: path.join(path.dirname(stateFile), 'obsidian.json'), stateFile })
    assert.equal(reloaded.list('session-1').selectedId, 'a')
    await assert.rejects(() => reloaded.read('session-2', 'Welcome.md'), /No Obsidian vault is selected/)
  } finally {
    await cleanup()
  }
})

test('clearing a selection removes the logo, context, and vault access', async () => {
  const { service, registryFile, stateFile, cleanup } = await setup()
  try {
    await service.select('s', 'a')
    assert.equal(service.list('s').selectedId, 'a')
    await service.clear('s')
    assert.equal(service.list('s').selectedId, null)
    assert.equal(service.list('s').stale, false)
    assert.equal(service.promptText('s'), '')
    await assert.rejects(() => service.read('s', 'Welcome.md'), /No Obsidian vault is selected/)
    const reloaded = createObsidianService({}, { obsidianConfigFile: registryFile, stateFile })
    assert.equal(reloaded.list('s').selectedId, null)
    await service.clear('s')
  } finally {
    await cleanup()
  }
})

test('reads, lists, and searches the selected vault', async () => {
  const { service, cleanup } = await setup()
  try {
    await service.select('s', 'a')
    const welcome = await service.read('s', 'Welcome.md')
    assert.match(welcome.content, /# Welcome/)
    assert.equal(welcome.truncated, false)
    const listed = await service.listFiles('s', { limit: 10 })
    assert.ok(listed.paths.includes('Welcome.md'))
    assert.ok(listed.paths.includes('Projects/Board.canvas'))
    assert.equal(listed.paths.some(file => file.startsWith('.hidden')), false)
    const notes = await service.listFiles('s', { folder: 'Notes' })
    assert.deepEqual(notes.paths, ['Notes/Plan.md'])
    const found = await service.search('s', { query: 'task' })
    assert.ok(found.matches.length >= 2)
    await assert.rejects(() => service.read('s', '../escape.md'), /inside the vault/)
    await assert.rejects(() => service.read('s', '.hidden/secret.md'), /Hidden/)
    await assert.rejects(() => service.read('s', 'missing.md'), /No such file/)
  } finally {
    await cleanup()
  }
})

test('writes notes in create, append, and overwrite modes', async () => {
  const { service, base, cleanup } = await setup()
  try {
    await service.select('s', 'a')
    const created = await service.write('s', { path: 'Inbox/Idea.md', content: '# Idea\n' })
    assert.equal(created.created, true)
    assert.equal(created.bytes, 7)
    await assert.rejects(() => service.write('s', { path: 'Inbox/Idea.md', content: 'x' }), /already exists/)
    await service.write('s', { path: 'Inbox/Idea.md', content: 'Second line', mode: 'append' })
    const read = await service.read('s', 'Inbox/Idea.md')
    assert.match(read.content, /# Idea\nSecond line/)
    await service.write('s', { path: 'Inbox/Idea.md', content: 'Replaced', mode: 'overwrite' })
    assert.equal((await service.read('s', 'Inbox/Idea.md')).content, 'Replaced')
    await assert.rejects(() => service.write('s', { path: 'note.exe', content: 'x' }), /Only/)
    await assert.rejects(() => service.write('s', { path: '.hidden/x.md', content: 'x' }), /Hidden/)

    const readOnly = createObsidianService({ allowWrite: false }, { obsidianConfigFile: path.join(base, 'obsidian.json'), stateFile: path.join(base, 'ro.json') })
    await readOnly.select('s', 'a')
    await assert.rejects(() => readOnly.write('s', { path: 'x.md', content: 'x' }), /allowWrite/)
  } finally {
    await cleanup()
  }
})

test('appending preserves content beyond the read cap', async () => {
  const { service, vault, cleanup } = await setup()
  try {
    await service.select('s', 'a')
    const big = 'x'.repeat(500_000)
    await fsp.writeFile(path.join(vault, 'Big.md'), big)
    const result = await service.write('s', { path: 'Big.md', content: 'TAIL', mode: 'append' })
    const after = await fsp.readFile(path.join(vault, 'Big.md'), 'utf8')
    assert.equal(after.length, 500_005)
    assert.ok(after.endsWith('\nTAIL'))
    assert.equal(result.bytes, 500_005)
  } finally {
    await cleanup()
  }
})

test('concurrent selections are serialized', async () => {
  const { service, stateFile, cleanup } = await setup()
  try {
    await Promise.all([
      service.select('conversation-a', 'a'),
      service.select('conversation-b', 'a'),
    ])
    const reloaded = createObsidianService({}, { obsidianConfigFile: path.join(path.dirname(stateFile), 'obsidian.json'), stateFile })
    assert.equal(reloaded.list('conversation-a').selectedId, 'a')
    assert.equal(reloaded.list('conversation-b').selectedId, 'a')
    assert.equal(reloaded.list('conversation-a').stale, false)
  } finally {
    await cleanup()
  }
})

test('a failed save leaves the in-memory selection unchanged', async () => {
  const { base, registryFile, cleanup } = await setup()
  try {
    const stateDir = path.join(base, 'state-dir')
    await fsp.mkdir(stateDir, { recursive: true })
    const failing = createObsidianService({}, { obsidianConfigFile: registryFile, stateFile: stateDir })
    await assert.rejects(() => failing.select('s', 'a'))
    assert.equal(failing.list('s').selectedId, null)
    assert.equal(failing.list('s').stale, false)
  } finally {
    await cleanup()
  }
})

test('a removed vault is reported as stale, not as no selection', async () => {
  const { service, registryFile, cleanup } = await setup()
  try {
    await service.select('s', 'a')
    await fsp.writeFile(registryFile, JSON.stringify({ vaults: { b: { path: path.join(path.dirname(registryFile), 'Other'), ts: 1 } }, cli: false }))
    service.refresh()
    const listed = service.list('s')
    assert.equal(listed.selectedId, null)
    assert.equal(listed.stale, true)
    await assert.rejects(() => service.read('s', 'Welcome.md'), /no longer registered/)
  } finally {
    await cleanup()
  }
})

test('search reports skipped unreadable notes', async () => {
  const { service, vault, cleanup } = await setup()
  try {
    await service.select('s', 'a')
    await fsp.writeFile(path.join(vault, 'Binary.md'), Buffer.from([0x23, 0x20, 0x00, 0x74, 0x61, 0x73, 0x6b]))
    const found = await service.search('s', { query: 'task' })
    assert.ok(found.matches.some(match => match.path === 'Welcome.md'))
    assert.equal(found.skipped, 1)
    assert.equal(found.truncated, true)
  } finally {
    await cleanup()
  }
})

test('symlinked directories cannot redirect writes outside the vault', async () => {
  const { service, base, vault, cleanup } = await setup()
  try {
    await service.select('s', 'a')
    const outside = path.join(base, 'outside')
    await fsp.mkdir(outside, { recursive: true })
    await fsp.symlink(outside, path.join(vault, 'link'), 'dir')
    await assert.rejects(() => service.read('s', 'link/note.md'), /inside the vault|No such file/)
    await assert.rejects(() => service.write('s', { path: 'link/deep/new.md', content: 'x' }), /inside the vault/)
    assert.equal(await fsp.stat(path.join(outside, 'deep', 'new.md')).catch(() => null), null)
  } finally {
    await cleanup()
  }
})

test('Obsidian auto selection defaults once, persists explicit cancellation and preserves manual choices',async()=>{
 const {service,vault,base,cleanup}=await setup()
 try{
  assert.equal((await service.autoSelect('auto',vault)).selectedId,'a')
  await service.clear('auto')
  assert.equal((await service.autoSelect('auto',vault)).selectedId,null)
  assert.equal(service.list('auto').choice,'cancelled')
  const restored=createObsidianService({}, {stateFile:service.stateFile,obsidianConfigFile:service.settings.obsidianConfigFile})
  assert.equal((await restored.autoSelect('auto',vault)).selectedId,null)
  assert.equal((await restored.autoSelect('new',vault)).selectedId,'a')
  await service.clear('unset')
  assert.equal((await service.autoSelect('unset',vault)).selectedId,null)
  await service.select('manual','a')
  assert.equal((await service.autoSelect('manual',path.join(base,'Other'))).selectedId,'a')
  await assert.rejects(service.autoSelect('bad',base),/registered/)
  assert.equal(service.list('bad').choice,'unset')
  await service.setEnabled(false)
  assert.equal((await service.autoSelect('disabled',vault)).selectedId,null)
 }finally{await cleanup()}
})
test('queued auto writes never defeat cancellation, regardless of request order',async()=>{
 const {service,vault,cleanup}=await setup()
 try{
  await Promise.all([service.autoSelect('a',vault),service.clear('a')])
  assert.equal(service.list('a').choice,'cancelled')
  await Promise.all([service.clear('b'),service.autoSelect('b',vault)])
  assert.equal(service.list('b').choice,'cancelled')
  await service.select('b','a');assert.equal(service.list('b').selectedId,'a')
 }finally{await cleanup()}
})

test('settings resolve the current host vault without selecting or undoing cancellation',async()=>{
 const {service,vault,base,cleanup}=await setup()
 try{
  assert.equal(service.list('s',vault).hostVaultId,'a');assert.equal(service.list('s').choice,'unset')
  const alias=path.join(base,'Alias');await fsp.symlink(vault,alias)
  assert.equal(service.list('s',alias).hostVaultId,'a')
  await service.clear('s');const value=service.list('s',vault)
  assert.equal(value.selectedId,null);assert.equal(value.choice,'cancelled');assert.equal(value.hostVaultId,'a')
  assert.equal(service.list('s').hostVaultId,null)
 }finally{await cleanup()}
})
