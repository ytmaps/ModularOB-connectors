import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerStylesheet, STYLES_PATH } from '../lib/styles.js'

test('stylesheet route serves CSS bytes, supports HEAD and rejects other methods', async () => {
  let route, disposed = false
  const dispose = registerStylesheet({ webServer: { register(value) { route = value; return () => { disposed = true } } } })
  assert.equal(route.kind, 'exact')
  assert.equal(route.path, STYLES_PATH)
  const css = await readFile(new URL('../styles.css', import.meta.url))
  async function request(method) {
    const res = { writeHead(status, headers) { this.status = status; this.headers = headers }, end(body) { this.body = body } }
    await route.handler({ method }, res)
    return res
  }
  const get = await request('GET')
  assert.equal(get.status, 200)
  assert.equal(get.headers['content-type'], 'text/css; charset=utf-8')
  assert.equal(get.headers['content-length'], css.length)
  assert.equal(get.headers['cache-control'], 'no-store')
  assert.deepEqual(get.body, css)
  const head = await request('HEAD')
  assert.equal(head.status, 200)
  assert.equal(head.headers['content-length'], css.length)
  assert.equal(head.body, undefined)
  const post = await request('POST')
  assert.equal(post.status, 405)
  assert.equal(post.headers.allow, 'GET, HEAD')
  dispose(); assert.equal(disposed, true)
})
