import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import vm from 'node:vm'
import { registerOwnerRoute } from '../lib/host-auth.js'

const owner = { principal: { kind: 'owner' } }
const guest = { principal: { kind: 'guest' } }

function mockHost(services = {}) {
  const lookups = []
  const ctx = {
    get(name) { lookups.push(name); return services[name] },
    webServer: { register(route) { return route } },
  }
  const route = registerOwnerRoute(ctx, '/private', (req, res, peer) => {
    res.peer = peer
    res.status = 200
  })
  assert.equal(route.auth, 'required')
  assert.equal(route.kind, 'exact')
  return {
    lookups,
    request(...args) {
      const res = {
        writeHead(status, headers) { this.status = status; this.headers = headers },
        end(text) { this.body = JSON.parse(text) },
      }
      route.handler({ headers: {} }, res, ...args)
      return res
    },
  }
}

test('authenticated routes use only the host peer, even when the peer is missing or revoked', () => {
  const host = mockHost({ connection: { authorizeIndex() {}, admit: () => ({ peer: owner }) } })
  assert.equal(host.request(owner).peer, owner)
  for (const [peer, status] of [[guest, 403], [{}, 403], [null, 401], [undefined, 401], [{ ...owner, signal: AbortSignal.abort() }, 401]]) {
    const res = host.request(peer)
    assert.equal(res.status, status)
    assert.equal(res.peer, undefined)
    assert.equal(res.headers['cache-control'], 'no-store')
  }
  assert.deepEqual(host.lookups, [])
})

test('missing peer cannot downgrade a host with modern authentication or unknown capabilities', () => {
  const connection = { authorizeIndex() {}, admit: () => ({ peer: owner }) }
  const hybrid = mockHost({ connection, 'connection.authentication': {} })
  assert.equal(hybrid.request().status, 503)
  assert.deepEqual(hybrid.lookups, ['connection.authentication'])
  assert.equal(mockHost().request().status, 503)
  assert.equal(mockHost({ connection: { admit: connection.admit } }).request().status, 503)
})

test('legacy admission checks each request, requires an owner and never discloses exceptions', () => {
  let result
  const host = mockHost({ connection: {
    authorizeIndex() {},
    admit() {
      if (!result) throw Error('sensitive credential')
      return result
    },
  } })
  for (const [value, expected] of [[{ peer: owner }, 200], [{ peer: guest }, 403], [{ rejection: 401 }, 401],
    [{ rejection: 403, peer: owner }, 403], [{ rejection: 500 }, 503], [{}, 401], [null, 503]]) {
    result = value
    const res = host.request()
    assert.equal(res.status, expected)
    if (expected === 503) assert.deepEqual(res.body, { ok: false, error: { code: 'host-auth-unavailable', message: 'host-auth-unavailable' } })
  }
})

test('client distinguishes host authentication failures from vault and profile errors', async () => {
  const source = await fs.readFile(new URL('../client.js', import.meta.url), 'utf8')
  const methods = source.slice(source.indexOf('    class ApiError'), source.indexOf('    function Chevron'))
  for (const [status, body, key] of [[401, 'unauthorized', 'auth.unauthorized'], [403, 'forbidden', 'auth.forbidden'],
    [503, 'authentication unavailable', 'auth.unavailable'], [503, '{"error":{"code":"host-auth-unavailable"}}', 'auth.unavailable'],
    [503, 'maintenance', null], [500, 'error', null]]) {
    for (const fallback of ['vault.loadFailed', 'profile.loadFailed']) {
      const message = await vm.runInNewContext(methods + "\ncallApi('vaults').catch(error => loadErrorKey(error, fallback))", {
        API_URL: '/test', fallback, fetch: async () => new Response(body, { status }),
      })
      assert.equal(message, key ?? fallback)
    }
  }
})
