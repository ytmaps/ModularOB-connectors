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
    assert.equal((await runtime.checkPort({port,url:`http://127.0.0.1:${port}/?token=valid`})).ok,true)
    assert.equal((await runtime.checkPort({port,url:`http://127.0.0.1:${port}/?token=stale`})).ok,false)
    assert.equal(await runtime.isRunning(`http://127.0.0.1:${port}/?token=valid`),true)
    assert.equal((await runtime.checkPort()).ok, true)
  } finally { await new Promise(resolve => server.close(resolve)) }
  assert.equal(await runtime.isRunning(`http://127.0.0.1:${port}/?token=valid`), false)
})
test('both installer platforms use fixed 30890 and authenticate before reusing a service', async () => {
  const fs = await import('node:fs/promises')
  for (const filename of ['dsh-web.sh', 'dsh-web.ps1']) {
    const source = await fs.readFile(new URL(`../installers/${filename}`, import.meta.url), 'utf8')
    assert.match(source, /--host 127\.0\.0\.1 --port 30890 --no-open/)
    assert.match(source,/response.statusCode === 303/)
    assert.match(source,/url.port !== '30890'/)
    assert.match(source,/EADDRINUSE/)
    assert.doesNotMatch(source, /\bkill\b|Stop-Process|Get-NetTCPConnection|lsof/)
  }
})

test('fixed-port viewer reuse preserves a loaded page and renews an error page',async()=>{
  const target='http://127.0.0.1:30890/?token=current'
  let ready=true,loads=[],reveals=0
  const webview={getURL:()=> 'http://127.0.0.1:30890/',executeJavaScript:async()=>ready,loadURL:async value=>{loads.push(value)}}
  const app={workspace:{getLeavesOfType:()=>[{view:{webview}}],revealLeaf:async()=>{reveals++}}}
  assert.equal(runtime.PORT,30890)
  assert.equal(await runtime.reuseViewer(app,target),true)
  assert.equal(loads.length,0);assert.equal(reveals,1)
  assert.equal(await runtime.reuseViewer(app,target,{forceReload:true}),true)
  assert.deepEqual(loads,[target]);loads=[]
  ready=false;assert.equal(await runtime.reuseViewer(app,target),true)
  assert.deepEqual(loads,[target])
  webview.getURL=()=> 'http://127.0.0.1:3080/'
  assert.equal(await runtime.reuseViewer(app,target),false)
  assert.equal(await runtime.reuseViewer(app,'http://127.0.0.1:12345/?token=other'),false)
})
