// DSH 0.3 WebServer supplies the admitted Peer. Only the older two-argument
// route contract with built-in browser authentication needs manual admission.
function admit(ctx, req, peer, dispatchedWithPeer) {
  if (!dispatchedWithPeer) {
    if (ctx.get('connection.authentication')) return 503
    const connection = ctx.get('connection')
    if (typeof connection?.authorizeIndex !== 'function' || typeof connection.admit !== 'function') return 503
    const result = connection.admit(req)
    if (result.rejection !== undefined) {
      return [401, 403].includes(result.rejection) ? result.rejection : 503
    }
    peer = result.peer
  }
  if (!peer || peer.signal?.aborted) return 401
  if (peer.principal?.kind !== 'owner') return 403
  return peer
}

/** Protect both JSON and event routes. Never retry a refused modern request on the legacy path. */
export function registerOwnerRoute(ctx, path, handle) {
  return ctx.webServer.register({
    kind: 'exact', path, auth: 'required',
    handler(req, res, peer) {
      let admission
      try {
        admission = admit(ctx, req, peer, arguments.length >= 3)
      } catch {
        // No request headers, session credentials or provider exceptions in diagnostics.
        admission = 503
      }
      if (typeof admission !== 'number') return handle(req, res, admission)
      const code = admission === 401 ? 'unauthorized' : admission === 403 ? 'forbidden' : 'host-auth-unavailable'
      res.writeHead(admission, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify({ ok: false, error: { code, message: code } }))
    },
  })
}
