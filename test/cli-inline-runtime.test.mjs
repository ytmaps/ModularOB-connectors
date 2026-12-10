import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import vm from 'node:vm'

test('patch generates a standalone runtime and can be reapplied without its old helper', async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cli-inline-test-'))
  try {
    // Minimal supported plugin structure, including the three original call sites.
    await fs.writeFile(path.join(dir,'main.js'), `
const DSH_WEB_UNIX_SCRIPT_B64 = 'old';
const DSH_WEB_WINDOWS_SCRIPT_B64 = 'old';
const DEFAULT_SETTINGS = {
};
class CLICommanderSettingTab {
    display() {
        el.createEl('h2',{text:'CLI Commander 设置'});
    }
}
class Preflight {
    async checkPort() { return require('./dsh-web-runtime.cjs').checkPort(); }
    async checkNode() {}
}
class Plugin {
    async installDshWeb() {
        this._dshInstalling = true;
        const options={ env: { ...process.env, DSH_VAULT_PATH: vaultPath, DSH_UPDATE: options.updateDsh ? '1' : '0' }, };
    }
    async onload() {
        const dshRibbon = {};
        this.addCommand({ id:'install-dsh-web', name:'一键安装 DSH Web', callback:()=>this.openDshWeb() });
        dshRibbon.addClass('dsh-web-ribbon-icon');
    }
    async loadSettings() {
        this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    }
    async saveSettings() {
        await this.saveData(this.settings);
    }
    readDshWebUrl() { return require('./dsh-web-runtime.cjs').readUrl(); }
    async isDshWebRunning() { return false; }
    async openInDshWebViewer(url) {
    }
    async openDshWeb() {}
    openDshWebPreflight() {}

}`.replace(/\n/g,'\r\n'))
    await fs.writeFile(path.join(dir,'dsh-web-runtime.cjs'),'old helper')
    const run=()=>execFileSync(process.execPath,['scripts/patch-cli-commander.mjs',dir],{encoding:'utf8'})
    run()
    const first=await fs.readFile(path.join(dir,'main.js'),'utf8')
    await assert.rejects(fs.stat(path.join(dir,'dsh-web-runtime.cjs')), {code:'ENOENT'})
    assert.equal(first.split('// BEGIN CLI EMPTY DSH BUTTON').length,2)
    assert.doesNotMatch(first,/dsh-web-runtime\.cjs/)
    assert.doesNotMatch(first,/require\(['"]\.\/install-lock\.cjs['"]\)/)
    assert.match(first,/const MODULAROB_INSTALL_LOCK =/)
    assert.match(first,/const MODULAROB_INSTALL_NPM =/)
    assert.doesNotMatch(first,/require\(['"]\.\/install-npm\.cjs['"]\)/)
    assert.ok(first.includes("exe$'}"),'PowerShell dollar-quote source must survive embedding literally')
    assert.doesNotMatch(first,/DSH_CONNECTOR_TARBALL|connectorTarball|checksum mismatch/)
    const match=first.match(/const DSH_WEB_UNIX_SCRIPT_B64 = '([^']+)'/)
    const installer=Buffer.from(match[1],'base64').toString()
    assert.match(installer,/modularob-connectors@latest/)
    assert.doesNotMatch(installer,/npmmirror|DSH_CONNECTOR_TARBALL/)
    assert.doesNotMatch(first,/require\([^\n]*workspace-background/)
    assert.equal(first.split('// BEGIN MODULAROB BACKGROUND LIFECYCLE').length,2)
    assert.equal(first.split('// BEGIN MODULAROB OBSIDIAN DRAG').length,2)
    assert.equal(first.split('// BEGIN MODULAROB DRAG LIFECYCLE').length,2)
    assert.doesNotMatch(first,/require\([^\n]*obsidian-drag/)
    assert.equal(first.split('// BEGIN MODULAROB CONNECTOR SETTING').length,2)
    assert.match(first,/modularobConnectorEnabled: true/)
    assert.match(first,/name:'安装\/打开DSH Web'/)
    assert.equal(first.split('// BEGIN MODULAROB WEB SERVICE').length,2)
    assert.equal(first.split('// BEGIN MODULAROB PNPM POLICY').length,2)
    assert.match(first,/this.ensureDshPnpmPolicy\(\);/)
    assert.match(first,/id:'restart-dsh-web',name:'重启DSH Web'/)
    assert.match(first,/id:'repair-dsh-web',name:'修复DSH Web'/)
    assert.match(first,/beforeInstall: signal => MODULAROB_WEB_SERVICE.stop/)
    assert.match(first,/forceReload:plugin._modularobForceViewerReload===true/)
    assert.match(first,/preflight: options => MODULAROB_INSTALL_PREFLIGHT.preflight/)
    assert.match(first,/validate: \(plan,info\) => MODULAROB_INSTALL_PREFLIGHT.verify/)
    assert.match(first,/return MODULAROB_DSH_WEB_RUNTIME\.openWeb\(this/)
    const source=first.split('// BEGIN MODULAROB INLINE WEB RUNTIME')[1].split('// END MODULAROB INLINE WEB RUNTIME')[0]
    const runtime=vm.runInNewContext(source+'\nMODULAROB_DSH_WEB_RUNTIME',{require:createRequire(import.meta.url),process,URL})
    assert.equal(runtime.parseUrl('http://127.0.0.1:12345/?token=valid').port,'12345')
    assert.equal(runtime.parseUrl('http://127.0.0.1:3080/?token=legacy'),null)
    assert.equal((await runtime.checkPort()).ok,true)
    // Previously generated offline gates must not survive regenerating the installer.
    const legacy = first.replace("        const encoded = process.platform === 'win32' ? DSH_WEB_WINDOWS_SCRIPT_B64 : DSH_WEB_UNIX_SCRIPT_B64;", `        // Verify the offline connector before invoking the installer.
        const connectorTarball = 'removed.tgz';
        if (!connectorTarball) throw new Error('Connector package checksum mismatch');
        const encoded = process.platform === 'win32' ? DSH_WEB_WINDOWS_SCRIPT_B64 : DSH_WEB_UNIX_SCRIPT_B64;`).replace('env: { ...process.env, DSH_VAULT_PATH:', 'env: { ...process.env, DSH_CONNECTOR_TARBALL: connectorTarball, DSH_VAULT_PATH:')
    await fs.writeFile(path.join(dir,'main.js'),legacy)
    run()
    assert.equal(await fs.readFile(path.join(dir,'main.js'),'utf8'),first)
  } finally {await fs.rm(dir,{recursive:true,force:true})}
})
