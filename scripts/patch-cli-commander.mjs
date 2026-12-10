import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { Script } from 'node:vm'
import { patchEmptyState } from './patch-cli-empty-state.mjs'
import { patchConnectorSettings } from './patch-cli-connector-settings.mjs'
import { patchWebService } from './patch-cli-web-service.mjs'

const [pluginDir] = process.argv.slice(2)
if (!pluginDir) throw new Error('Usage: node scripts/patch-cli-commander.mjs <plugin-directory>')
const target = path.join(pluginDir, 'main.js')
let main = fs.readFileSync(target, 'utf8').replace(/\r\n/g,'\n')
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
// Replace progress modal and install handler with the cancellable transaction workflow.
const npmSource = fs.readFileSync(new URL('../lib/install-npm.cjs',import.meta.url),'utf8').replace(/^module\.exports = /mu,'return ')
const lockSource = fs.readFileSync(new URL('../lib/install-lock.cjs',import.meta.url),'utf8').replace(/^module\.exports = /mu,'return ')
const transactionSource = fs.readFileSync(new URL('../lib/install-transaction.cjs', import.meta.url), 'utf8').replace(/^module\.exports = /mu, 'return ').replace("require('./install-lock.cjs')",'MODULAROB_INSTALL_LOCK').replace("require('./install-npm.cjs')",'MODULAROB_INSTALL_NPM')
const installUISource = fs.readFileSync(new URL('./install-modal.cjs', import.meta.url), 'utf8').replace(/^module\.exports = /mu, 'return ')
const preflightSource = fs.readFileSync(new URL('../lib/install-preflight.cjs',import.meta.url),'utf8').replace(/^module\.exports = /mu,'return ').replace("require('./install-lock.cjs')",'MODULAROB_INSTALL_LOCK').replace("require('./install-npm.cjs')",'MODULAROB_INSTALL_NPM')
main = main.replace(/\/\/ BEGIN MODULAROB INSTALL FLOW[\s\S]*?\/\/ END MODULAROB INSTALL FLOW\n*/u, '')
const installAnchor = 'const DSH_WEB_UNIX_SCRIPT_B64 = '
if (!main.includes(installAnchor)) throw Error('Missing installer anchor')
main = main.replace(installAnchor, () => `// BEGIN MODULAROB INSTALL FLOW
const MODULAROB_INSTALL_NPM = (() => {
${npmSource}
})();
const MODULAROB_INSTALL_LOCK = (() => {
${lockSource}
})();
const MODULAROB_INSTALL_TRANSACTION = (() => {
${transactionSource}
})();
const MODULAROB_INSTALL_UI = (() => {
${installUISource}
})();
const MODULAROB_INSTALL_PREFLIGHT = (() => {
${preflightSource}
})();
// END MODULAROB INSTALL FLOW

` + installAnchor)
const oldModal = main.indexOf('class DSHWebInstallModal extends obsidian.Modal {')
const modalEnd = main.indexOf('function semverParts(', oldModal)
if (oldModal >= 0 && modalEnd > oldModal) main = main.slice(0, oldModal) + main.slice(modalEnd)
main = main.replace(/    _createDshInstallModal\(onCancel(?:, options)?\) \{[\s\S]*?\n    \}\n\n/u, '')
replaceMethod('    async installDshWeb(', '    async onload()', `    _createDshInstallModal(onCancel, options) {
        return new (MODULAROB_INSTALL_UI.createModal(obsidian))(this.app, onCancel, options);
    }

    async installDshWeb(options = {}) {
        const encoded = process.platform === 'win32' ? DSH_WEB_WINDOWS_SCRIPT_B64 : DSH_WEB_UNIX_SCRIPT_B64;
        return MODULAROB_INSTALL_UI.install(this, options, {
            script: Buffer.from(encoded, 'base64').toString('utf8'),
            runInstallation: MODULAROB_INSTALL_TRANSACTION.runInstallation,
            notice: message => new obsidian.Notice(message, 5000),
            revision: MODULAROB_INSTALL_PREFLIGHT.INSTALLER_REVISION,
            preflight: options => MODULAROB_INSTALL_PREFLIGHT.preflight(this,MODULAROB_DSH_WEB_RUNTIME,options),
            validate: (plan,info) => MODULAROB_INSTALL_PREFLIGHT.verify(MODULAROB_DSH_WEB_RUNTIME,plan,{...info,identify:MODULAROB_WEB_SERVICE.identify}),
            beforeInstall: signal => MODULAROB_WEB_SERVICE.stop(MODULAROB_DSH_WEB_RUNTIME, {signal,allowInstallLock:true}),
            restoreService: async () => {
                const url = await MODULAROB_WEB_SERVICE.start(MODULAROB_DSH_WEB_RUNTIME);
                await MODULAROB_WEB_SERVICE.record(MODULAROB_DSH_WEB_RUNTIME);
                await MODULAROB_DSH_WEB_RUNTIME.reuseViewer(this.app,url,{forceReload:true});
            },
            onReady: async (result,plan) => {
                await MODULAROB_WEB_SERVICE.record(MODULAROB_DSH_WEB_RUNTIME);
                this._modularobServiceHintShown=false;
                this._modularobForceViewerReload=true;
                try { return await MODULAROB_INSTALL_PREFLIGHT.openViewer(this,MODULAROB_DSH_WEB_RUNTIME,{plan}); }
                finally { this._modularobForceViewerReload=false; }
            },
        });
    }`)
// Generate a self-contained entry point; built-in Node modules remain local.
const runtimeSource = fs.readFileSync(new URL('../lib/web-runtime.cjs', import.meta.url), 'utf8').replace(/^module\.exports = /mu, 'return ')
const inlineRuntime = `// BEGIN MODULAROB INLINE WEB RUNTIME\nconst MODULAROB_DSH_WEB_RUNTIME = (() => {\n${runtimeSource}\n})();\n// END MODULAROB INLINE WEB RUNTIME\n`
main = main.replace(/\/\/ BEGIN MODULAROB INLINE WEB RUNTIME[\s\S]*?\/\/ END MODULAROB INLINE WEB RUNTIME\n*/u, '')
const runtimeAnchor = 'const DSH_WEB_UNIX_SCRIPT_B64 = '
if (!main.includes(runtimeAnchor)) throw new Error('Missing installer runtime anchor')
main = main.replace(runtimeAnchor, inlineRuntime + '\n' + runtimeAnchor)
const runtime = 'MODULAROB_DSH_WEB_RUNTIME'
const backgroundSource = fs.readFileSync(new URL('../lib/workspace-background.cjs', import.meta.url), 'utf8').replace(/^module\.exports = /mu, 'return ')
main = main.replace(/\/\/ BEGIN MODULAROB WORKSPACE BACKGROUND[\s\S]*?\/\/ END MODULAROB WORKSPACE BACKGROUND\n*/u, '')
main = main.replace(runtimeAnchor, `// BEGIN MODULAROB WORKSPACE BACKGROUND\nconst MODULAROB_WORKSPACE_BACKGROUND = (() => {\n${backgroundSource}\n})();\n// END MODULAROB WORKSPACE BACKGROUND\n\n` + runtimeAnchor)
main = main.replace(/        \/\/ BEGIN MODULAROB BACKGROUND LIFECYCLE[\s\S]*?        \/\/ END MODULAROB BACKGROUND LIFECYCLE\n/u, '')
const onloadAnchor = '    async onload() {\n'
if (!main.includes(onloadAnchor)) throw new Error('Missing CLI Commander onload hook')
main = main.replace(onloadAnchor, onloadAnchor + `        // BEGIN MODULAROB BACKGROUND LIFECYCLE\n        this.register(MODULAROB_WORKSPACE_BACKGROUND.startWorkspaceBackgroundBridge(this, ${runtime}));\n        // END MODULAROB BACKGROUND LIFECYCLE\n`)
const dragSource = fs.readFileSync(new URL('../lib/obsidian-drag.cjs', import.meta.url), 'utf8').replace(/^module\.exports = /mu, 'return ')
main = main.replace(/\/\/ BEGIN MODULAROB OBSIDIAN DRAG[\s\S]*?\/\/ END MODULAROB OBSIDIAN DRAG\n*/u, '')
main = main.replace(runtimeAnchor, `// BEGIN MODULAROB OBSIDIAN DRAG\nconst MODULAROB_OBSIDIAN_DRAG = (() => {\n${dragSource}\n})();\n// END MODULAROB OBSIDIAN DRAG\n\n` + runtimeAnchor)
main = main.replace(/        \/\/ BEGIN MODULAROB DRAG LIFECYCLE[\s\S]*?        \/\/ END MODULAROB DRAG LIFECYCLE\n/u, '')
main = main.replace(onloadAnchor, onloadAnchor + `        // BEGIN MODULAROB DRAG LIFECYCLE\n        this.register(MODULAROB_OBSIDIAN_DRAG.startObsidianDragBridge(this, ${runtime}));\n        // END MODULAROB DRAG LIFECYCLE\n`)
replaceMethod('    readDshWebUrl() {', '    async isDshWebRunning()', `    readDshWebUrl() {
        return ${runtime}.readUrl();
    }`)
replaceMethod('    async isDshWebRunning()', '    async openInDshWebViewer(', `    async isDshWebRunning() {
        const url = this.readDshWebUrl();
        return Number(${runtime}.parseUrl(url)?.port) === ${runtime}.PORT && ${runtime}.isRunning(url);
    }`)
main = main.replace(/        \/\/ BEGIN MODULAROB VIEWER REUSE[\s\S]*?        \/\/ END MODULAROB VIEWER REUSE\n/u, '')
const viewerAnchor = '    async openInDshWebViewer(url) {\n'
if (!main.includes(viewerAnchor)) throw new Error('Missing CLI Commander viewer hook')
main = main.replace(viewerAnchor, viewerAnchor + `        // BEGIN MODULAROB VIEWER REUSE\n        if (await ${runtime}.reuseViewer(this.app, url, {forceReload:this._modularobForceViewerReload === true})) return;\n        // END MODULAROB VIEWER REUSE\n`)
// Replace the browser fallback with an observed Obsidian WebView result.
const viewerStart=main.indexOf(viewerAnchor)
const viewerEnds=['    // BEGIN MODULAROB SERVICE METHODS','    async openDshWeb()'].map(marker=>main.indexOf(marker,viewerStart+viewerAnchor.length)).filter(index=>index>=0)
if(viewerStart<0||!viewerEnds.length)throw Error('Missing viewer boundaries')
main=main.slice(0,viewerStart)+`    async openInDshWebViewer(url) {
        return MODULAROB_INSTALL_PREFLIGHT.openViewer(this,${runtime});
    }

`+main.slice(Math.min(...viewerEnds))
replaceMethod('    async openDshWeb()', '    openDshWebPreflight()', `    async openDshWeb() {
        return ${runtime}.openWeb(this, message => new obsidian.Notice(message, 5000));
    }`)
main=main.replace(/class DSHWebPreflightModal extends obsidian\.Modal \{[\s\S]*?(?=class CLICommanderPlugin extends)/u,'')
main=main.replace(/    openDshWebPreflight\(\) \{(?:\}[ \t]*|[^\n]*\n[\s\S]*?\n    \})/u,'    openDshWebPreflight() {\n        return this.installDshWeb();\n    }')
main=main.replace(/    async updateDshCli\(\) \{[\s\S]*?\n    \}/u,'    async updateDshCli() {\n        return this.installDshWeb({updateDsh:true,repair:true});\n    }')
// Keep the command ID stable so existing hotkeys still work.
main = main.replaceAll('一键安装 DSH Web', '安装/打开DSH Web').replaceAll('一键安装DSH Web', '安装/打开DSH Web').replaceAll('键安装/打开DSH Web', '安装/打开DSH Web')
if(main.includes('    async checkPort()')) replaceMethod('    async checkPort()', '    async checkNode()', `    async checkPort() {
        return ${runtime}.checkPort();
    }`)
if (main.includes('    async releasePort()')) replaceMethod('    async releasePort()', '    async checkObsidian()', '')
main = main.replace(/            \} else if \(check.id === 'port'\) \{[\s\S]*?(?=            \} else if \(check.id === 'dsh'\))/u, '')
main = main.replace(/        if \(check.id === 'port' && this.releaseBtn\) \{[\s\S]*?        \}\n/u, '')
main = main.replace('DSH 桌面端已关闭，3080 端口空闲', '网页端固定使用 30890，支持桌面端同时运行').replace('自动分配网页端口，支持桌面端同时运行', '网页端固定使用 30890，支持桌面端同时运行')
// Remove the obsolete generated offline-package gate when regenerating main.js.
main = main.replace(/        \/\/ Verify the offline connector[\s\S]*?checksum mismatch'\);\n/u, '')
main = main.replace('DSH_CONNECTOR_TARBALL: connectorTarball, ', '')
if (main.includes('dsh-web-runtime.cjs')) throw new Error('External runtime reference remains')
main = patchEmptyState(main)
main = patchConnectorSettings(main)
main = patchWebService(main)
// Check syntax before writing and keep rollback files outside the plugin.
new Script(main, { filename: target })
const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-commander-inline-backup-'))
const backup = path.join(backupDir, 'main.js')
fs.copyFileSync(target, backup)
const oldRuntime = path.join(pluginDir, 'dsh-web-runtime.cjs')
if (fs.existsSync(oldRuntime)) fs.copyFileSync(oldRuntime, path.join(backupDir, 'dsh-web-runtime.cjs'))
fs.writeFileSync(target, main)
fs.rmSync(oldRuntime, { force: true })
console.log(`Updated ${target}\nBackup: ${backup}\nConnector source: npm official latest`)
