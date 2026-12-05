import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

for (const mode of ['bundled', 'mirror-fallback', 'failed']) {
  test(`Unix installer: ${mode}`, async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'modularob-install-'))
    try {
      const bin = path.join(dir, '.npm-global/bin')
      await fs.mkdir(bin, { recursive: true })
      await fs.mkdir(path.join(dir, '.dsh/profiles/web'), { recursive: true })
      await fs.writeFile(path.join(dir, '.dsh/profiles/web/package.json'), '{"dependencies":{"@local/dsh-obsidian-connector":"old"}}')
      const log = path.join(dir, 'calls')
      const mock = `#!/bin/sh\nprintf '%s\\n' "$*" >> "$CALLS"\ncase "$*" in\n  *remove*) exit 0;;\nesac\ncase "$MODE:$*" in\n  failed:*) exit 1;;\n  mirror-fallback:*npmmirror*) exit 1;;\nesac\nexit 0\n`
      for (const command of ['npm', 'pnpm', 'dsh']) {
        await fs.writeFile(path.join(bin, command), mock, { mode: 0o755 })
      }
      const tarball = path.join(dir, 'connector.tgz')
      await fs.writeFile(tarball, 'mock')
      // Stop before server startup: these tests must never kill a real listener.
      const source = (await fs.readFile(new URL('../installers/dsh-web.sh', import.meta.url), 'utf8')).split('echo "PROGRESS 75')[0]
      const result = spawnSync('/bin/sh', ['-s'], { input: source, encoding: 'utf8', env: {
        ...process.env, HOME: dir, CALLS: log, MODE: mode, DSH_UPDATE: '0',
        DSH_CONNECTOR_TARBALL: mode === 'bundled' ? tarball : '',
      } })
      const calls = await fs.readFile(log, 'utf8')
      assert.equal(calls.includes('github:'), false)
      assert.equal(calls.includes('approve --all'), false)
      if (mode === 'failed') {
        assert.notEqual(result.status, 0)
        assert.equal(calls.includes('remove'), false)
        assert.equal(result.stdout.includes('PROGRESS 70'), false)
      } else {
        assert.equal(result.status, 0, result.stderr)
        assert.ok(calls.indexOf('add ') < calls.indexOf('remove '))
        if (mode === 'bundled') assert.equal(calls.includes('registry='), false)
        else {
          assert.ok(calls.indexOf('npmmirror') < calls.indexOf('npmjs.org'))
        }
      }
    } finally { await fs.rm(dir, { recursive: true, force: true }) }
  })
}
