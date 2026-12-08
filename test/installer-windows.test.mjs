import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import YAML from '../lib/vendor/yaml/dist/index.js'

for (const mode of ['success', 'query-failed', 'install-failed', 'version-mismatch', 'prerelease', 'old-pnpm', 'broken-cli']) {
  test(`Windows npm installer: ${mode}`, { skip: process.platform !== 'win32' }, async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'modularob-install-'))
    try {
      const dshHome = path.join(dir, 'custom-dsh'), log = path.join(dir, 'calls')
      await fs.mkdir(path.join(dshHome, 'profiles/web'), { recursive: true })
      await fs.writeFile(path.join(dshHome, 'profiles/web/package.json'), '{"dependencies":{"@local/dsh-obsidian-connector":"old"}}')
      await fs.cp(fileURLToPath(new URL('../lib/vendor/yaml',import.meta.url)),path.join(dshHome,'profiles/web/node_modules/modularob-connectors/lib/vendor/yaml'),{recursive:true})
      const policyFile=path.join(dshHome,'profiles/web/pnpm-workspace.yaml')
      await fs.writeFile(policyFile,'minimumReleaseAge: 1440\nminimumReleaseAgeExclude:\n  - another-trusted-plugin@1.0.0\n')
      const mocks = String.raw`
function npm.cmd {
  Add-Content -Path $env:CALLS -Value ('npm ' + ($args -join ' '))
  $global:LASTEXITCODE = 0
  if ($args[0] -eq 'config') { $env:TEST_BIN; return }
  if ($args[0] -eq 'install') { $global:TOOLS_READY = $true; return }
  if ($args[0] -eq 'view') {
    if ($env:MODE -eq 'query-failed') { $global:LASTEXITCODE = 1; return }
    if ($args -contains 'engines.node') { '">=24.9.0"'; return }
    if ($args[1] -eq 'pnpm@latest') { '"12.26.0"'; return }
    if ($args[1] -like '@deepseek-ai/dsh*') { '"0.2.2-rc.5"'; return }
    if ($env:MODE -eq 'prerelease') { '"0.7.3-beta.1"' } else { '"0.7.3"' }
  }
}
function pnpm {
  $global:LASTEXITCODE = 0
  if ($env:MODE -eq 'old-pnpm' -and -not $global:TOOLS_READY) { '10.0.0' } else { '12.26.0' }
}
function dsh {
  Add-Content -Path $env:CALLS -Value ('dsh ' + ($args -join ' '))
  $global:LASTEXITCODE = 0
  if ($args -contains '--version') { if ($env:MODE -eq 'broken-cli' -and -not $global:TOOLS_READY) { $global:LASTEXITCODE = 1 } else { '0.2.2-rc.5' }; return }
  if ($args -contains 'remove') { return }
  if ($env:MODE -eq 'install-failed') { $global:LASTEXITCODE = 1; return }
  $version = if ($env:MODE -eq 'version-mismatch') { '0.6.9' } else { '0.7.3' }
  $destination = Join-Path $env:DSH_HOME 'profiles\web\node_modules\modularob-connectors'
  New-Item -ItemType Directory -Force $destination | Out-Null
  @{ name = 'modularob-connectors'; version = $version } | ConvertTo-Json | Set-Content (Join-Path $destination 'package.json')
  @{ dependencies = @{ 'modularob-connectors' = $version; '@local/dsh-obsidian-connector' = 'old' } } | ConvertTo-Json | Set-Content (Join-Path $env:DSH_HOME 'profiles\web\package.json')
}
`
      const source = (await fs.readFile(new URL('../installers/dsh-web.ps1', import.meta.url), 'utf8')).split("Write-Host 'PROGRESS 75")[0]
      const script = path.join(dir, 'test.ps1')
      await fs.writeFile(script, '\ufeff' + mocks + source)
      const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], {
        encoding: 'utf8', timeout: 30000,
        env: { ...process.env, DSH_HOME: dshHome, CALLS: log, MODE: mode, DSH_UPDATE: '0', TEST_BIN: dir,DSH_CLI_EXECUTABLE:'dsh',DSH_PNPM_EXECUTABLE:'pnpm' },
      })
      const calls = await fs.readFile(log, 'utf8')
      assert.doesNotMatch(calls, /github:|npmmirror|prefer-offline/)
      if (mode === 'success' || mode === 'old-pnpm' || mode === 'broken-cli') {
        assert.equal(result.status, 0, result.stdout + result.stderr)
        assert.match(calls, /add modularob-connectors@0.7.3 --save-exact --registry=https:\/\/registry.npmjs.org\/ --minimum-release-age-exclude=modularob-connectors/)
        assert.ok(calls.indexOf('add ') < calls.indexOf('remove '))
        assert.deepEqual(YAML.parse(await fs.readFile(policyFile,'utf8')).minimumReleaseAgeExclude,['another-trusted-plugin@1.0.0','modularob-connectors'])
        if (mode === 'old-pnpm') assert.match(calls, /install -g .*pnpm@12.26.0/)
        if (mode === 'broken-cli') assert.match(calls, /@deepseek-ai\/dsh@0.2.2-rc.5/)
      } else {
        assert.notEqual(result.status, 0)
        assert.doesNotMatch(calls, /remove/)
        assert.doesNotMatch(result.stdout, /PROGRESS 70/)
        assert.deepEqual(YAML.parse(await fs.readFile(policyFile,'utf8')).minimumReleaseAgeExclude,['another-trusted-plugin@1.0.0'])
      }
    } finally { await fs.rm(dir, { recursive: true, force: true }) }
  })
}
