// Both standalone installers carry exactly the same editor as the npm package.
import fs from 'node:fs'
const source = fs.readFileSync(new URL('../lib/pnpm-policy.cjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const encoded = Buffer.from(source).toString('base64')
for (const filename of ['dsh-web.sh', 'dsh-web.ps1']) {
  const file = new URL('../installers/' + filename, import.meta.url)
  const original = fs.readFileSync(file, 'utf8')
  const next = original.replace(/const PNPM_POLICY_B64 = "[^"]*";/u, `const PNPM_POLICY_B64 = "${encoded}";`)
  if (next === original && !original.includes(encoded)) throw Error('Missing policy marker in ' + filename)
  fs.writeFileSync(file, next)
}
