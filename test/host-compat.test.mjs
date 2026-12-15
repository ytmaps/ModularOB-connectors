import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// Run with DSH_TEST_BIN pointing to dsh/lib/bin.js and DSH_TEST_PACKAGE to the release tgz.
const { DSH_TEST_BIN: bin, DSH_TEST_PACKAGE: tgz } = process.env
test('packed connector in an isolated DSH Web profile', { skip: !bin && !tgz, timeout: 60000 }, async () => {
  assert.ok(bin && tgz, 'Set both DSH_TEST_BIN and DSH_TEST_PACKAGE')
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'modularob-host-'))
  const env = {
    PATH: process.env.PATH, HOME: home, USERPROFILE: home, TMPDIR: home,
    DSH_HOME: path.join(home, '.dsh'), OBSIDIAN_CONFIG_PATH: path.join(home, 'obsidian.json'),
    NO_COLOR: '1', LANG: 'en_US.UTF-8',
  }
  const options = { cwd: home, env, stdio: ['ignore', 'pipe', 'pipe'] }
  let child
  try {
    const vault = path.join(home, 'Test Vault')
    fs.mkdirSync(vault)
    fs.writeFileSync(env.OBSIDIAN_CONFIG_PATH, JSON.stringify({ vaults: { demo: { path: vault, open: true } } }))
    const cli = path.resolve(bin)
    execFileSync(process.execPath, [cli, '--profile', 'web', '--dump-config'], { ...options, timeout: 15000 })
    const profile = path.join(env.DSH_HOME, 'profiles', 'web')
    const name = 'modularob-connectors'
    const dir = path.join(profile, 'node_modules', name)
    fs.mkdirSync(dir, { recursive: true })
    execFileSync('tar', ['-xzf', path.resolve(tgz), '-C', dir, '--strip-components', '1'], options)
    const manifest = path.join(profile, 'package.json')
    const pkg = JSON.parse(fs.readFileSync(manifest))
    pkg.dependencies[name] = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'))).version
    pkg.dsh.profile.bundles.push(name)
    fs.writeFileSync(manifest, JSON.stringify(pkg))

    child = spawn(process.execPath, [cli, 'web', '--host', '127.0.0.1', '--port', '0', '--no-open'], options)
    // Keep the one-time sign-in URL and cookie out of test output.
    let output = ''
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.resume()
    let url
    for (let i = 0; i < 250 && child.exitCode === null; i++) {
      url = output.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/)?.[0]
      if (url) break
      await delay(100)
    }
    assert.ok(url, 'DSH did not provide a local sign-in URL')
    const origin = new URL(url).origin
    const login = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(5000) })
    const cookie = login.headers.getSetCookie().map(v => v.split(';')[0]).join('; ')
    assert.ok(cookie, 'DSH sign-in did not set a session cookie')
    const api = origin + '/modularob-connectors/api'
    const events = origin + '/modularob-connectors/appearance/events'
    const headers = { cookie, origin, 'content-type': 'application/json' }
    for (const [endpoint, method] of [[api, 'POST'], [events, 'GET']]) {
      const denied = await fetch(endpoint, { method, headers: { origin }, signal: AbortSignal.timeout(5000) })
      assert.equal(denied.status, 401, endpoint)
      const foreign = await fetch(endpoint, { method, headers: { ...headers, origin: 'https://example.invalid' }, signal: AbortSignal.timeout(5000) })
      assert.equal(foreign.status, 403, endpoint)
    }
    async function call(method) {
      const body = JSON.stringify({ method, params: { sessionId: 'fixture', vaultId: 'demo' } })
      const res = await fetch(api, { method: 'POST', headers, body, signal: AbortSignal.timeout(5000) })
      assert.equal(res.status, 200, method)
      const result = await res.json()
      assert.equal(result.ok, true, method)
      return result.value
    }
    assert.equal((await call('vaults')).vaults[0]?.id, 'demo')
    assert.ok((await call('profile.model.get')).model)
    assert.equal((await call('settings.get')).enabled, true)
    assert.ok((await call('skills.list')).total > 0)
    assert.equal((await call('appearance.get')).profile, 'web')
    assert.equal((await call('select')).selectedId, 'demo')
    assert.equal((await call('clear')).selectedId, null)
    const res = await fetch(events, { headers, signal: AbortSignal.timeout(5000) })
    assert.equal(res.status, 200)
    const reader = res.body.getReader()
    try { assert.match(new TextDecoder().decode((await reader.read()).value), /^data: /) }
    finally { await reader.cancel() }
  } finally {
    if (child && child.exitCode === null && !child.signalCode) {
      const closed = once(child, 'close')
      child.kill()
      const force = setTimeout(() => child.kill('SIGKILL'), 3000)
      try { await closed } finally { clearTimeout(force) }
    }
    fs.rmSync(home, { recursive: true, force: true })
  }
})
