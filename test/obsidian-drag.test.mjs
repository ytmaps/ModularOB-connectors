import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import vm from 'node:vm'
import {createRequire} from 'node:module'
const {collectObsidianDrag, startObsidianDragBridge} = createRequire(import.meta.url)('../lib/obsidian-drag.cjs')
const context=vm.createContext({setTimeout,clearTimeout,Date})
vm.runInContext((await fs.readFile(new URL('../client.js',import.meta.url),'utf8')).split('window.__ModuleLoader__.load(')[0],context)
const type='application/x-modularob-obsidian-drag'

function vaultFixture() {
  const file={path:'笔记/a b.md',name:'a b.md'},folder={path:'资料',name:'资料',children:[]}
  const vault={adapter:{basePath:'/vault'},getAbstractFileByPath:p=>[file,folder].find(f=>f.path===p)}
  return {vault,file,folder}
}
test('host resolves actual vault objects including mixed multiselection, rejects forged paths',()=>{
  const {vault,file,folder}=vaultFixture()
  assert.deepEqual(collectObsidianDrag(vault,{type:'files',files:[file,folder,file]}),[
    {path:'/vault/笔记/a b.md',name:'a b.md',directory:false},{path:'/vault/资料',name:'资料',directory:true}])
  assert.deepEqual(collectObsidianDrag(vault,{type:'folder',file:folder}).map(f=>f.directory),[true])
  assert.equal(collectObsidianDrag(vault,{type:'files',files:[{...file}]}).length,0)
  assert.equal(collectObsidianDrag(vault,{type:'text',file}).length,0)
  const bad={path:'../outside.md',name:'outside.md'}
  assert.equal(collectObsidianDrag({...vault,getAbstractFileByPath:()=>bad},{type:'file',file:bad}).length,0)
})
test('references preserve absolute Unicode paths, quote whitespace and close folder quotes',()=>{
  const refs=context.modularobDroppedReferences([
    {path:'/vault/中文 空间/a.md',name:'a.md'},
    {path:'/vault/中文 空间',name:'中文 空间',directory:true},
    {path:'C:\\Vault\\file.md',name:'file.md'},
  ])
  assert.equal(refs[0].ref,'@"/vault/中文 空间/a.md"')
  assert.equal(refs[1].ref,'@"/vault/中文 空间/"'); assert.equal(refs[1].appearance,'folder')
  assert.equal(refs[2].ref,'@C:\\Vault\\file.md')
  for(const path of ['relative.md','/bad"quote.md','/bad\nline.md']) assert.equal(context.modularobDroppedReferences([{path}]),null)
})
function guestHarness({accepted=true}={}) {
  const listeners=new Map(),calls=[],nodes=new Set(),hints=[]
  const doc={documentElement:{lang:'zh-CN',dispatchEvent:e=>hints.push(e)},body:{appendChild:e=>nodes.add(e)},
    createElement:()=>({setAttribute(){},classList:{toggle(){}},remove(){nodes.delete(this)}}),
    addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:name=>listeners.delete(name)}
  const win={document:doc,DataTransfer:class{items={add(){}}},File:class{},DragEvent:class{constructor(type,options){this.type=type;Object.assign(this,options)}}},dispose=context.modularobObsidianDropBridge(win,()=>({addFiles:(refs,ids)=>{calls.push({refs,ids});return accepted},focus:()=>calls.push('focus')}))
  const fire=(name,{token='one',types=[type]}={})=>{
    const event={dataTransfer:{types,getData:()=>token},preventDefault(){this.prevented=true},stopImmediatePropagation(){this.stopped=true}}
    listeners.get(name)(event);return event
  }
  const update=()=>win.__modularobObsidianDrag.update({id:'one',entries:[{path:'/vault/note.md',name:'note.md'},{path:'/vault/folder',name:'folder',directory:true}]})
  return {win,dispose,fire,update,calls,listeners,nodes,hints}
}
test('guest consumes matching drop once via native atomic insertion and cleans listeners',()=>{
  const h=guestHarness()
  try {
    h.update();assert.equal(h.fire('dragover').dataTransfer.dropEffect,'copy')
    const event=h.fire('drop');assert.ok(event.prevented&&event.stopped)
    assert.equal(h.calls[0].refs.length,2);assert.equal(h.calls[0].ids.length,0);assert.equal(h.calls[1],'focus')
    assert.equal(h.nodes.size,0)
    h.fire('drop');assert.equal(h.calls.length,2)
  } finally {h.dispose()}
  assert.equal(h.listeners.size,0);assert.equal(h.nodes.size,0);assert.equal(h.win.__modularobObsidianDrag,undefined)
})
test('native files, text and stale/mismatched internal tokens never edit the draft',()=>{
  const h=guestHarness()
  try {
    h.update()
    for(const types of [['Files'],['text/plain']]) {assert.equal(h.fire('drop',{types}).prevented,undefined);assert.equal(h.fire('dragover',{types}).prevented,undefined)}
    h.fire('drop',{token:'different'});assert.equal(h.calls.length,0)
    h.update();h.win.__modularobObsidianDrag.clear('previous');h.fire('drop');assert.equal(h.calls.length,2)
    h.update();h.win.__modularobObsidianDrag.clear('one');h.fire('drop');assert.equal(h.calls.length,2)
  } finally {h.dispose()}
})
test('busy native composer refuses the batch without focusing or falling back to text',()=>{
  const h=guestHarness({accepted:false})
  try {h.update();h.fire('drop');assert.equal(h.calls.length,1);assert.equal(h.nodes.size,1)}finally{h.dispose()}
})
test('host-controlled hover uses native DSH file overlay and commits without a guest drop event',()=>{
  const h=guestHarness(),bridge=h.win.__modularobObsidianDrag
  try {
    h.update();assert.equal(bridge.hover('wrong'),false);assert.equal(h.hints.length,0)
    assert.equal(bridge.hover('one'),true);bridge.hover('one');assert.equal(h.hints.length,1)
    assert.equal(h.hints[0].type,'dragenter');assert.equal(h.calls.length,0)
    bridge.leave('one');assert.equal(h.hints.at(-1).type,'dragleave')
    bridge.hover('one');assert.equal(bridge.commit('old-drag'),false)
    assert.equal(bridge.commit('one'),true);assert.equal(h.calls[0].refs.length,2)
    assert.equal(h.calls[0].ids.length,0);assert.equal(h.hints.at(-1).type,'dragleave')
    assert.equal(bridge.commit('one'),false);h.fire('drop');assert.equal(h.calls.length,2)
  }finally{h.dispose()}
})
test('host forwards only opaque drag IDs to DataTransfer and paths only to the owned DSH origin',async()=>{
  const {vault,file}=vaultFixture(),listeners=new Map(),scripts=[],foreign=[]
  const win={addEventListener:(k,f)=>listeners.set(k,f),removeEventListener:k=>listeners.delete(k)}
  const doc={defaultView:win},main={getURL:()=> 'http://127.0.0.1:30890/',executeJavaScript:s=>{scripts.push(s);return Promise.resolve(true)}}
  const other={getURL:()=> 'https://example.org/',executeJavaScript:s=>foreign.push(s)}
  const workspace={containerEl:{ownerDocument:doc},getLeavesOfType:type=>type==='webviewer'?[{view:{webview:main}},{view:{webview:other}}]:[],on:()=>1,offref(){}}
  const runtime={parseUrl:v=>new URL(v),readUrl:()=> 'http://127.0.0.1:30890/?token=secret'}
  const dispose=startObsidianDragBridge({app:{vault,workspace,dragManager:{draggable:{type:'file',file}}}},runtime)
  try {
    const data=new Map();listeners.get('dragstart')({dataTransfer:{setData:(k,v)=>data.set(k,v)}})
    assert.equal(data.size,1);assert.match(data.get(type),/^[a-f0-9-]+$/)
    assert.equal(foreign.length,0);assert.match(scripts[0],/note|a b.md/);assert.doesNotMatch(scripts[0],/secret/)
  }finally{dispose()}
  assert.equal(listeners.size,0);assert.match(scripts.at(-1),/clear/)
})

test('host stages WebView hit testing before native drag and captures a real parent drop anywhere inside it',()=>{
  const {vault,file}=vaultFixture(),listeners=new Map(),scripts=[],styleValues=new Map()
  const win={addEventListener:(k,f)=>listeners.set(k,f),removeEventListener:k=>listeners.delete(k)}
  const doc={defaultView:win};win.document=doc
  let origin='http://127.0.0.1:30890/',scan
  const style={getPropertyValue:k=>styleValues.get(k)?.[0]||'',getPropertyPriority:k=>styleValues.get(k)?.[1]||'',setProperty:(k,v,p='')=>styleValues.set(k,[v,p]),removeProperty:k=>styleValues.delete(k)}
  style.setProperty('pointer-events','auto')
  const main={style,ownerDocument:doc,isConnected:true,getURL:()=>origin,
    getBoundingClientRect:()=>({left:100,top:50,right:700,bottom:850,width:600,height:800}),
    executeJavaScript:s=>{scripts.push(s);return Promise.resolve(true)}}
  const foreign={...main,style:{...style,setProperty:()=>assert.fail('foreign view intercepted')},getURL:()=> 'https://example.org/',executeJavaScript:()=>assert.fail('foreign page received data')}
  const workspace={containerEl:{ownerDocument:doc},getLeavesOfType:t=>t==='webviewer'?[{view:{webview:main}},{view:{webview:foreign}}]:[],on:(_,fn)=>{scan=fn;return 1},offref(){}}
  const runtime={parseUrl:v=>new URL(v),readUrl:()=> 'http://127.0.0.1:30890/?token=secret'}
  const dispose=startObsidianDragBridge({app:{vault,workspace,dragManager:{draggable:{type:'file',file}}}},runtime)
  const data=new Map(),transfer={types:[type],setData:(k,v)=>data.set(k,v),getData:k=>data.get(k)}
  const down=()=>listeners.get('pointerdown')({button:0,target:{closest:()=>({})}})
  const start=()=>listeners.get('dragstart')({dataTransfer:transfer})
  try {
    down();assert.equal(style.getPropertyValue('pointer-events'),'none')
    listeners.get('pointerup')();assert.equal(style.getPropertyValue('pointer-events'),'auto')
    down();start();assert.equal(style.getPropertyValue('pointer-events'),'none')
    const event={currentTarget:win,clientX:500,clientY:400,dataTransfer:transfer,preventDefault(){this.prevented=true},stopImmediatePropagation(){}}
    const outside={...event,clientY:40};listeners.get('dragover')(outside);assert.equal(outside.prevented,undefined)
    listeners.get('dragover')(event);assert.ok(event.prevented);assert.equal(transfer.dropEffect,'copy');assert.match(scripts.at(-1),/\.hover\(/)
    listeners.get('drop')(event);assert.equal(style.getPropertyValue('pointer-events'),'auto')
    assert.match(scripts.at(-2),/\.commit\(/);assert.match(scripts.at(-1),/\.clear\(/)
    down();start();origin='https://example.org/';scan();assert.equal(style.getPropertyValue('pointer-events'),'auto')
    origin='http://127.0.0.1:30890/';down();start()
  }finally{dispose()}
  assert.equal(style.getPropertyValue('pointer-events'),'auto');assert.equal(listeners.size,0)
})
