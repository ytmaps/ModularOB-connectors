import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import runtime from '../lib/web-runtime.cjs'

for (const value of ['http://127.0.0.1:3080/?token=legacy', 'http://example.com:5000/?token=x', 'http://127.0.0.1:5000/', 'http://127.0.0.1:5000/?token=a&token=b', 'http://a:b@127.0.0.1:5000/?token=x']) {
  test(`reject unsupported saved URL: ${value}`, () => assert.equal(runtime.parseUrl(value), null))
}
test('checks saved port and token instead of accepting any listener', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/?token=valid') res.writeHead(303, { location: './', 'set-cookie': 'dsh-auth-test=secret; HttpOnly' })
    else res.writeHead(200)
    res.end()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  try {
    assert.equal(await runtime.isRunning(`http://127.0.0.1:${port}/?token=valid`), true)
    assert.equal(await runtime.isRunning(`http://127.0.0.1:${port}/?token=stale`), false)
    assert.equal((await runtime.checkPort()).ok, true)
  } finally { await new Promise(resolve => server.close(resolve)) }
  assert.equal(await runtime.isRunning(`http://127.0.0.1:${port}/?token=valid`), false)
})
test('both installer platforms request an OS-assigned port without killing listeners', async () => {
  const fs = await import('node:fs/promises')
  for (const filename of ['dsh-web.sh', 'dsh-web.ps1']) {
    const source = await fs.readFile(new URL(`../installers/${filename}`, import.meta.url), 'utf8')
    assert.match(source, /--host 127\.0\.0\.1 --port 0 --no-open/)
    assert.doesNotMatch(source, /\bkill\b|Stop-Process|Get-NetTCPConnection|lsof/)
  }
})
