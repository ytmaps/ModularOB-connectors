import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { Script } from 'node:vm'
import { pathToFileURL } from 'node:url'

export function patchEmptyState(main) {
  if (!main.includes('    async openDshWeb() {')) throw Error('CLI Commander DSH entry was not found')
  const source = fs.readFileSync(new URL('./cli-empty-state.cjs', import.meta.url), 'utf8').replace(/^module\.exports = /mu, 'return ')
  main = main.replace(/\/\/ BEGIN CLI EMPTY DSH BUTTON[\s\S]*?\/\/ END CLI EMPTY DSH BUTTON\n*/u, '')
  main = main.replace(/        \/\/ BEGIN CLI EMPTY DSH LIFECYCLE[\s\S]*?        \/\/ END CLI EMPTY DSH LIFECYCLE\n/u, '')
  const anchor = '    async onload() {\n'
  if (!main.includes(anchor)) throw Error('CLI Commander onload hook was not found')
  main = main.replace(anchor, anchor + '        // BEGIN CLI EMPTY DSH LIFECYCLE\n        this.register(CLI_EMPTY_DSH_BUTTON.installEmptyDshButton(this, obsidian));\n        // END CLI EMPTY DSH LIFECYCLE\n')
  main = main.trimEnd()
  main += `\n// BEGIN CLI EMPTY DSH BUTTON\nconst CLI_EMPTY_DSH_BUTTON = (() => {\n${source}\n})();\n// END CLI EMPTY DSH BUTTON\n`
  new Script(main)
  return main
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2]
  if (!dir) throw Error('Usage: node scripts/patch-cli-empty-state.mjs <cli-commander-directory>')
  const target = path.join(dir, 'main.js')
  const main = patchEmptyState(fs.readFileSync(target, 'utf8'))
  const backup = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cli-empty-dsh-backup-')), 'main.js')
  fs.copyFileSync(target, backup);fs.writeFileSync(target, main)
  console.log(JSON.stringify({ updated: target, backup }))
}
