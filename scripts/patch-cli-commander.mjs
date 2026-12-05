import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const [pluginDir, tarball] = process.argv.slice(2)
if (!pluginDir || !tarball) throw new Error('Usage: node scripts/patch-cli-commander.mjs <plugin-directory> <release.tgz>')
const version = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).version
const target = path.join(pluginDir, 'main.js')
let main = fs.readFileSync(target, 'utf8')
for (const [platform, file] of [['UNIX', 'dsh-web.sh'], ['WINDOWS', 'dsh-web.ps1']]) {
  const pattern = new RegExp(`const DSH_WEB_${platform}_SCRIPT_B64 = '[^']+';`)
  if (!pattern.test(main)) throw new Error(`Missing embedded ${platform} installer`)
  const encoded = fs.readFileSync(new URL(`../installers/${file}`, import.meta.url)).toString('base64')
  main = main.replace(pattern, `const DSH_WEB_${platform}_SCRIPT_B64 = '${encoded}';`)
}
// Replace complete known methods, refusing changed layouts before writing.
function replaceMethod(start, end, replacement) {
  const a = main.indexOf(start), b = main.indexOf(end, a + start.length)
  if (a < 0 || b < 0) throw new Error(`Unknown CLI Commander layout: ${start.trim()}`)
  main = main.slice(0, a) + replacement + '\n\n' + main.slice(b)
}
const runtime = `require(require('path').join(this.app.vault.adapter.basePath, this.manifest.dir, 'dsh-web-runtime.cjs'))`
replaceMethod('    readDshWebUrl() {', '    async isDshWebRunning()', `    readDshWebUrl() {
        return ${runtime}.readUrl();
    }`)
replaceMethod('    async isDshWebRunning()', '    async openInDshWebViewer(', `    async isDshWebRunning() {
        return ${runtime}.isRunning(this.readDshWebUrl());
    }`)
replaceMethod('    async checkPort()', '    async checkNode()', `    async checkPort() {
        return require(require('path').join(this.plugin.app.vault.adapter.basePath, this.plugin.manifest.dir, 'dsh-web-runtime.cjs')).checkPort();
    }`)
if (main.includes('    async releasePort()')) replaceMethod('    async releasePort()', '    async checkObsidian()', '')
main = main.replace(/            \} else if \(check.id === 'port'\) \{[\s\S]*?(?=            \} else if \(check.id === 'dsh'\))/u, '')
main = main.replace(/        if \(check.id === 'port' && this.releaseBtn\) \{[\s\S]*?        \}\n/u, '')
main = main.replace('DSH 桌面端已关闭，3080 端口空闲', '自动分配网页端口，支持桌面端同时运行')
const payload = fs.readFileSync(tarball)
const digest = crypto.createHash('sha256').update(payload).digest('hex')
const envLine = "env: { ...process.env, DSH_VAULT_PATH: vaultPath, DSH_UPDATE: options.updateDsh ? '1' : '0' },"
const patchedEnv = "env: { ...process.env, DSH_CONNECTOR_TARBALL: connectorTarball, DSH_VAULT_PATH: vaultPath, DSH_UPDATE: options.updateDsh ? '1' : '0' },"
if (!main.includes(envLine) && !main.includes(patchedEnv)) throw new Error('Unknown installer spawn environment')
main = main.replace(envLine, patchedEnv)
const validation = `        // Verify the offline connector before invoking the installer.
        const connectorTarball = require('path').join(this.app.vault.adapter.basePath, this.manifest.dir, 'modularob-connectors-${version}.tgz');
        const connectorHash = require('crypto').createHash('sha256').update(require('fs').readFileSync(connectorTarball)).digest('hex');
        if (connectorHash !== '${digest}') throw new Error('Connector package checksum mismatch');
`
main = main.replace(/        \/\/ Verify the offline connector[\s\S]*?checksum mismatch'\);\n/u, '')
main = main.replace('        this._dshInstalling = true;', validation + '        this._dshInstalling = true;')
// Refuse an unexpected target before any write; retain a dated backup.
const backup = `${target}.backup-${Date.now()}`
fs.copyFileSync(target, backup)
fs.copyFileSync(tarball, path.join(pluginDir, `modularob-connectors-${version}.tgz`))
fs.copyFileSync(new URL('../lib/web-runtime.cjs', import.meta.url), path.join(pluginDir, 'dsh-web-runtime.cjs'))
fs.writeFileSync(target, main)
console.log(`Updated ${target}\nBackup: ${backup}\nConnector SHA256: ${digest}`)
