import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
const root = fileURLToPath(new URL('..', import.meta.url))
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json')))
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'modularob-release'))
fs.mkdirSync(out, { recursive: true })
const packed = JSON.parse(execFileSync('npm', ['pack', '--json', '--cache', path.join(out, '.cache'), '--pack-destination', out], { cwd: root, encoding: 'utf8' }))[0]
const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'modularob-patch-'))
try {
  for (const file of ['package.json', 'scripts/patch-cli-commander.mjs', 'scripts/patch-cli-empty-state.mjs', 'scripts/patch-cli-connector-settings.mjs', 'scripts/cli-empty-state.cjs', 'lib/web-runtime.cjs', 'lib/workspace-background.cjs', 'lib/obsidian-drag.cjs', 'installers/dsh-web.sh', 'installers/dsh-web.ps1']) {
    fs.mkdirSync(path.dirname(path.join(stage, file)), { recursive: true })
    fs.copyFileSync(path.join(root, file), path.join(stage, file))
  }
  fs.copyFileSync(path.join(out, packed.filename), path.join(stage, packed.filename))
  fs.writeFileSync(path.join(stage, 'README.txt'), `CLI Commander coexistence patch / ModularOB ${pkg.version}\n\nRun from this extracted directory:\nnode scripts/patch-cli-commander.mjs "/path/to/vault/.obsidian/plugins/cli-commander" "./${packed.filename}"\n\nReload CLI Commander in Obsidian. main.js is backed up; data.json is preserved.\nWeb uses fixed localhost port 30890 and leaves Desktop running.\nThe connector installs offline; first-time DSH CLI/pnpm setup still requires npm access.\n`)
  const zip = `cli-commander-installer-patch-${pkg.version}.zip`
  execFileSync('python3', ['-c', 'import pathlib,sys,zipfile; root=pathlib.Path(sys.argv[1]); z=zipfile.ZipFile(sys.argv[2],"w",zipfile.ZIP_DEFLATED); [z.write(p,str(p.relative_to(root))) for p in sorted(root.rglob("*")) if p.is_file()]; z.close()', stage, path.join(out, zip)])
  fs.writeFileSync(path.join(out, 'SHA256SUMS'), [packed.filename, zip].map(file => `${crypto.createHash('sha256').update(fs.readFileSync(path.join(out, file))).digest('hex')}  ${file}\n`).join(''))
  console.log(JSON.stringify({ version: pkg.version, out, tarball: packed.filename, patch: zip }))
} finally { fs.rmSync(stage, { recursive: true, force: true }) }
