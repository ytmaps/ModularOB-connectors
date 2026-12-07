import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import YAML from '../lib/vendor/yaml/dist/index.js'

for (const mode of ['success', 'query-failed', 'install-failed', 'version-mismatch', 'prerelease', 'old-pnpm', 'broken-cli']) {
  test(`Unix npm installer: ${mode}`, async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'modularob-install-'))
    try {
      const bin = path.join(dir, '.npm-global/bin'), dshHome = path.join(dir, 'custom-dsh')
      await fs.mkdir(bin, { recursive: true })
      await fs.mkdir(path.join(dshHome, 'profiles/web'), { recursive: true })
      await fs.writeFile(path.join(dshHome, 'profiles/web/package.json'), '{"dependencies":{"@local/dsh-obsidian-connector":"old"}}')
      const vendor=path.join(dshHome,'profiles/web/node_modules/modularob-connectors/lib/vendor/yaml')
      await fs.cp(fileURLToPath(new URL('../lib/vendor/yaml',import.meta.url)),vendor,{recursive:true})
      const policyFile=path.join(dshHome,'profiles/web/pnpm-workspace.yaml')
      await fs.writeFile(policyFile,'minimumReleaseAge: 1440\nminimumReleaseAgeExclude:\n  - another-trusted-plugin@1.0.0\n')
      const log = path.join(dir, 'calls')
      const mocks = {
        npm: `#!/bin/sh
printf 'npm %s\\n' "$*" >> "$CALLS"
case "$*" in
  *install*) touch "$TOOLS_READY";;
  *view*)
    [ "$MODE" = query-failed ] && exit 1
    case "$*" in
      *engines.node*) echo '">=24.9.0"'; exit 0;;
      *pnpm@latest*) echo '"12.26.0"'; exit 0;;
      *@deepseek-ai/dsh*) echo '"0.2.2-rc.5"'; exit 0;;
    esac
    if [ "$MODE" = prerelease ]; then echo '"0.7.3-beta.1"'; else echo '"0.7.3"'; fi;;
esac
`,
        pnpm: `#!/bin/sh
if [ "$MODE" = old-pnpm ] && [ ! -e "$TOOLS_READY" ]; then echo 10.0.0; else echo 12.26.0; fi
`,
        dsh: `#!/bin/sh
printf 'dsh %s\\n' "$*" >> "$CALLS"
case "$*" in
  --version) if [ "$MODE" = broken-cli ] && [ ! -e "$TOOLS_READY" ]; then exit 1; fi; echo 0.2.2-rc.5; exit 0;;
  *remove*) exit 0;;
esac
[ "$MODE" = install-failed ] && exit 1
version=0.7.3
[ "$MODE" = version-mismatch ] && version=0.6.9
mkdir -p "$DSH_HOME/profiles/web/node_modules/modularob-connectors"
printf '{"name":"modularob-connectors","version":"%s"}' "$version" > "$DSH_HOME/profiles/web/node_modules/modularob-connectors/package.json"
printf '{"dependencies":{"modularob-connectors":"%s","@local/dsh-obsidian-connector":"old"}}' "$version" > "$DSH_HOME/profiles/web/package.json"
`,
      }
      for (const [command, mock] of Object.entries(mocks)) await fs.writeFile(path.join(bin, command), mock, { mode: 0o755 })
      const source = (await fs.readFile(new URL('../installers/dsh-web.sh', import.meta.url), 'utf8')).split('echo "PROGRESS 75')[0]
      const result = spawnSync('/bin/sh', ['-s'], { input: source, encoding: 'utf8', env: {
        ...process.env, HOME: dir, DSH_HOME: dshHome, CALLS: log, MODE: mode, DSH_UPDATE: '0',TOOLS_READY:path.join(dir,'tools-ready'),
      } })
      const calls = await fs.readFile(log, 'utf8')
      assert.doesNotMatch(calls,/github:|npmmirror|prefer-offline|approve --all/)
      if (mode === 'success' || mode === 'old-pnpm' || mode === 'broken-cli') {
        assert.equal(result.status, 0, result.stderr)
        assert.match(calls,/add modularob-connectors@0.7.3 --save-exact --registry=https:\/\/registry.npmjs.org\/ --minimum-release-age-exclude=modularob-connectors/)
        assert.ok(calls.indexOf('add ') < calls.indexOf('remove '))
        assert.match(result.stdout,/Installed ModularOB 0.7.3/)
        assert.deepEqual(YAML.parse(await fs.readFile(policyFile,'utf8')).minimumReleaseAgeExclude,['another-trusted-plugin@1.0.0','modularob-connectors'])
        if (mode === 'old-pnpm') assert.match(calls,/install -g .*pnpm@12.26.0/)
        if (mode === 'broken-cli') assert.match(calls,/@deepseek-ai\/dsh@0.2.2-rc.5/)
      } else {
        assert.notEqual(result.status, 0)
        assert.equal(calls.includes('remove'), false)
        assert.equal(result.stdout.includes('PROGRESS 70'), false)
        if (mode === 'query-failed' || mode === 'prerelease') assert.equal(calls.includes('dsh plugin'), false)
        assert.deepEqual(YAML.parse(await fs.readFile(policyFile,'utf8')).minimumReleaseAgeExclude,['another-trusted-plugin@1.0.0'])
      }
    } finally { await fs.rm(dir, { recursive: true, force: true }) }
  })
}

test('fixed-port bind failure preserves the previous launch state without random fallback',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'modularob-port-conflict-'))
  try {
    const bin=path.join(dir,'bin'),state=path.join(dir,'state')
    await fs.mkdir(bin);await fs.mkdir(state)
    await fs.writeFile(path.join(bin,'dsh'),'#!/bin/sh\necho "$*" > "$CALLS"\necho "EADDRINUSE: 30890" >&2\nexit 1\n',{mode:0o755})
    const oldURL='http://127.0.0.1:12345/?token=previous\n'
    await fs.writeFile(path.join(state,'url'),oldURL);await fs.writeFile(path.join(state,'pid'),'previous-pid\n')
    const source=await fs.readFile(new URL('../installers/dsh-web.sh',import.meta.url),'utf8')
    const startup=source.slice(source.indexOf('echo "PROGRESS 75'),source.indexOf('echo "PROGRESS 95'))
    const result=spawnSync('/bin/sh',['-s'],{input:'set -eu\nLOG="$STATE_DIR/web.log"\nURL=""\n'+startup,encoding:'utf8',timeout:10000,env:{...process.env,PATH:bin+path.delimiter+process.env.PATH,STATE_DIR:state,CALLS:path.join(dir,'calls')}})
    assert.equal(result.status,1,result.stderr)
    assert.match(result.stdout,/30890/)
    assert.match(await fs.readFile(path.join(dir,'calls'),'utf8'),/--port 30890 --no-open/)
    assert.equal(await fs.readFile(path.join(state,'url'),'utf8'),oldURL)
    assert.equal(await fs.readFile(path.join(state,'pid'),'utf8'),'previous-pid\n')
  } finally {await fs.rm(dir,{recursive:true,force:true})}
})
