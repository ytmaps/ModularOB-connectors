import { readFile } from 'node:fs/promises'

export const STYLES_PATH = '/modularob-connectors/styles.css'
const stylesheet = new URL('../styles.css', import.meta.url)

// DSH's package-asset route accepts images only. Serve this package's one
// stylesheet through its own exact route, with no user-supplied file paths.
export function registerStylesheet(ctx) {
  return ctx.webServer.register({
    kind: 'exact',
    path: STYLES_PATH,
    async handler(req, res) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { allow: 'GET, HEAD' })
        res.end()
        return
      }
      try {
        const css = await readFile(stylesheet)
        res.writeHead(200, {
          'content-type': 'text/css; charset=utf-8',
          'content-length': css.length,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        })
        res.end(req.method === 'HEAD' ? undefined : css)
      } catch (error) {
        ctx.logger?.warn?.(`modularob-connectors: could not read styles.css: ${error.message}`)
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
        res.end()
      }
    },
  })
}
