import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import vm from 'node:vm'

async function harness({ defer = false } = {}) {
  let tick, stopped = false, current = 'http://127.0.0.1:34567/', resolve, enabled = true
  const attrs = new Map(), listeners = new Map(), scripts = []
  const style = {
    getPropertyValue: k => attrs.get(k)?.[0] || '', getPropertyPriority: k => attrs.get(k)?.[1] || '',
    setProperty: (k,v,p='') => attrs.set(k,[v,p]), removeProperty: k => attrs.delete(k),
  }
  const doc = { body: { classList: { contains: () => enabled } }, head: {}, querySelector: () => ({}), defaultView: {
    getComputedStyle: () => ({ backgroundImage: 'url("https://example.test/private-image.png")', getPropertyValue: () => 'rgba(250,250,250,0.4)' }),
    MutationObserver: class { observe() {} disconnect() { stopped = true } },
  } }
  const webview = { style, ownerDocument: doc, getURL: () => current,
    addEventListener: (name,fn) => listeners.set(name,fn), removeEventListener: name => listeners.delete(name),
    executeJavaScript: script => { scripts.push(script); return defer ? new Promise(r => { resolve = r }) : Promise.resolve(enabled) },
  }
  const workspace = { containerEl: { ownerDocument: doc }, getLeavesOfType: () => [{view:{webview}}], on: () => 1, offref() {} }
  const context = vm.createContext({ module: {exports:{}}, URL, setInterval: fn => { tick = fn; return 1 }, clearInterval() {}, setTimeout: () => 1, clearTimeout() {} })
  vm.runInContext(await fs.readFile(new URL('../lib/workspace-background.cjs',import.meta.url),'utf8'), context)
  const runtime = { parseUrl: value => new URL(value), readUrl: () => 'http://127.0.0.1:34567/?token=launch-secret' }
  const dispose = context.module.exports.startWorkspaceBackgroundBridge({app:{workspace}},runtime)
  const flush = () => new Promise(r => setImmediate(r))
  return { style, scripts, listeners, dispose, flush, tick: () => tick(), enabled: v => { enabled = v }, navigate: url => { current = url }, resolve: v => resolve(v), stopped: () => stopped }
}

test('bridge targets only the saved local Web origin and restores host styles on disable/unload',async()=>{
  const h=await harness()
  await h.flush()
  assert.equal(h.style.getPropertyValue('background-color'),'transparent')
  assert.doesNotMatch(h.scripts[0],/private-image|launch-secret/)
  h.enabled(false);h.tick();await h.flush()
  assert.equal(h.style.getPropertyValue('background-color'),'')
  h.enabled(true);h.tick();await h.flush()
  h.navigate('https://example.test/');h.listeners.get('did-start-loading')();h.tick();await h.flush()
  assert.equal(h.style.getPropertyValue('background-color'),'')
  assert.equal(h.scripts.length,3)
  h.navigate('http://127.0.0.1:34567/');h.tick();await h.flush()
  h.dispose();await h.flush()
  assert.equal(h.style.getPropertyValue('background-color'),'')
  assert.equal(h.stopped(),true);assert.equal(h.listeners.size,0)
  assert.match(h.scripts.at(-1),/clear/)
})

test('late replies cannot make a navigated or disposed WebView transparent',async()=>{
  const h=await harness({defer:true})
  h.navigate('https://example.test/');h.listeners.get('did-start-loading')()
  h.resolve(true);await h.flush()
  assert.equal(h.style.getPropertyValue('background-color'),'')
  h.navigate('http://127.0.0.1:34567/');h.tick();h.dispose();h.resolve(true);await h.flush()
  assert.equal(h.style.getPropertyValue('background-color'),'')
})
