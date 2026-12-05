import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const [pluginDir, tarball] = process.argv.slice(2)
if (!pluginDir || !tarball) throw new Error('Usage: node scripts/patch-cli-commander.mjs <plugin-directory> <release.tgz>')
const target = path.join(pluginDir, 'main.js')
let main = fs.readFileSync(target, 'utf8')
for (const [platform, file] of [['UNIX', 'dsh-web.sh'], ['WINDOWS', 'dsh-web.ps1']]) {
  const pattern = new RegExp(`const DSH_WEB_${platform}_SCRIPT_B64 = '[^']+';`)
  if (!pattern.test(main)) throw new Error(`Missing embedded ${platform} installer`)
  const encoded = fs.readFileSync(new URL(`../installers/${file}`, import.meta.url)).toString('base64')
  main = main.replace(pattern, `const DSH_WEB_${platform}_SCRIPT_B64 = '${encoded}';`)
}
const payload = fs.readFileSync(tarball)
const digest = crypto.createHash('sha256').update(payload).digest('hex')
const envLine = "env: { ...process.env, DSH_VAULT_PATH: vaultPath, DSH_UPDATE: options.updateDsh ? '1' : '0' },"
const patchedEnv = "env: { ...process.env, DSH_CONNECTOR_TARBALL: connectorTarball, DSH_VAULT_PATH: vaultPath, DSH_UPDATE: options.updateDsh ? '1' : '0' },"
if (!main.includes(envLine) && !main.includes(patchedEnv)) throw new Error('Unknown installer spawn environment')
main = main.replace(envLine, patchedEnv)
const validation = `        // Verify the offline connector before invoking the installer.
        const connectorTarball = require('path').join(this.app.vault.adapter.basePath, this.manifest.dir, 'modularob-connectors-0.6.7.tgz');
        const connectorHash = require('crypto').createHash('sha256').update(require('fs').readFileSync(connectorTarball)).digest('hex');
        if (connectorHash !== '${digest}') throw new Error('Connector package checksum mismatch');
`
main = main.replace(/        \/\/ Verify the offline connector[\s\S]*?checksum mismatch'\);\n/u, '')
main = main.replace('        this._dshInstalling = true;', validation + '        this._dshInstalling = true;')
// Refuse an unexpected target before any write; retain a dated backup.
const backup = `${target}.backup-${Date.now()}`
fs.copyFileSync(target, backup)
fs.copyFileSync(tarball, path.join(pluginDir, 'modularob-connectors-0.6.7.tgz'))
fs.writeFileSync(target, main)
console.log(`Updated ${target}\nBackup: ${backup}\nConnector SHA256: ${digest}`)
