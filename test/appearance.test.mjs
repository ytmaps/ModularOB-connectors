import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import vm from 'node:vm'
import { createAppearanceStore, defaultAppearance, validateAppearance, bootstrapStyle, FIELDS, DEFAULT_SURFACES, registerAppearanceEvents } from '../lib/appearance.js'
import { EventEmitter } from 'node:events'

test('profile palettes persist, reject unsafe colors, serialize conflicting saves, and preserve corrupt files', async () => {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'modularob-appearance-'))
  try {
    const file=path.join(root,'web','appearance.json'), store=createAppearanceStore({file,profile:'web'})
    assert.equal(store.snapshot().appearance.enabled,true)
    const config=defaultAppearance();config.enabled=true;config.light.canvas='#f6f1e7';config.dark.canvas='#26231f'
    const results=await Promise.allSettled([store.save(config,0),store.save(config,0)])
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
    assert.equal(results.filter(r=>r.status==='rejected')[0].reason.code,'appearance-conflict')
    assert.equal(createAppearanceStore({file,profile:'web'}).snapshot().appearance.dark.canvas,'#26231f')
    assert.equal(createAppearanceStore({file:path.join(root,'desktop','appearance.json'),profile:'desktop'}).snapshot().appearance.enabled,true)
    config.light.canvas='var(--card-background-color)';assert.throws(()=>validateAppearance(config),/RRGGBB/)
    config.light.canvas='#fff;display:none';assert.throws(()=>validateAppearance(config))
    config.light.canvas='#ffffff';config.light.unknown='#ffffff';assert.throws(()=>validateAppearance(config))
    await fs.writeFile(file,'broken')
    const broken=createAppearanceStore({file,profile:'web'})
    assert.ok(broken.snapshot().warning)
    await assert.rejects(broken.save(defaultAppearance(),0),/repair/)
    assert.equal(await fs.readFile(file,'utf8'),'broken')
  } finally {await fs.rm(root,{recursive:true,force:true})}
})
test('first-paint styles are sanitized, mode-specific, and omit unconfigured tokens',()=>{
  const appearance=defaultAppearance();appearance.enabled=true;appearance.light.canvas='#123456'
  const css=bootstrapStyle(appearance)
  assert.match(css,/--dsw-alias-bg-base:#123456/)
  assert.doesNotMatch(css,/--dsw-specific-input-major/)
  assert.match(css,/--dsw-specific-sidebar-fill:#f6f5f2/)
  assert.match(css,/--dsw-alias-bg-base:#303030/)
  assert.match(css,/--dsw-specific-sidebar-fill:#303030/)
  appearance.enabled=false;assert.equal(bootstrapStyle(appearance),'')
})

test('appearance event stream admits only authenticated GET requests and disposes streams',()=>{
  let route,closed=false,subscribeCount=0
  const ctx={webServer:{register:r=>{route=r;return()=>{closed=true}}}}
  const store={snapshot:()=>({revision:1}),subscribe:()=>{subscribeCount++;return()=>{subscribeCount--}}}
  const dispose=registerAppearanceEvents(ctx,store)
  function response(){const res=new EventEmitter();res.parts=[];res.writeHead=status=>{res.status=status};res.write=part=>res.parts.push(part);res.end=()=>res.emit('close');return res}
  const denied=response();route.handler({headers:{},method:'GET'},denied,undefined);assert.equal(denied.status,401);assert.equal(subscribeCount,0)
  const controller = new AbortController()
  const revoked = response()
  route.handler({method:'GET'}, revoked, {principal:{kind:'owner'},signal:controller.signal})
  assert.equal(subscribeCount, 1)
  controller.abort()
  assert.equal(subscribeCount, 0)
  revoked.emit('close')
  assert.equal(subscribeCount, 0)
  const accepted=response();route.handler({headers:{},method:'GET'},accepted,{principal:{kind:'owner'}});assert.equal(accepted.status,200);assert.match(accepted.parts[0],/revision/);assert.equal(subscribeCount,1)
  dispose();assert.equal(closed,true);assert.equal(subscribeCount,0)
})

async function setupController({ deferred = false, failFirst = false } = {}) {
  const source=(await fs.readFile(new URL('../client.js',import.meta.url),'utf8')).split('window.__ModuleLoader__.load(')[0]
  const context=vm.createContext({});vm.runInContext(source,context)
  let eventSource,mode='light',layer=null,controller,attempts=0
  const requests=[],events=new Map(),saved=defaultAppearance();saved.light.canvas='#112233';saved.dark.input='#334455'
  let snapshot={appearance:saved,revision:0,fields:FIELDS,defaults:DEFAULT_SURFACES,profile:'web',connectorEnabled:true}
  const win={crypto:{randomUUID:()=> 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'},document:{querySelectorAll:()=>[]},EventSource:class{constructor(){eventSource=this}close(){this.closed=true}},addEventListener:(name,fn)=>events.set(name,fn),removeEventListener:name=>events.delete(name)}
  const apply=p=>{const next=structuredClone(snapshot.appearance);for(const c of p.changes)next[c.mode][c.field]=c.value;snapshot={...snapshot,appearance:next,revision:snapshot.revision+1};return snapshot}
  controller=context.modularobAppearanceController(win,async(method,p)=>{
    if(method==='appearance.get')return snapshot
    assert.equal(method,'appearance.patch');attempts++
    if(failFirst&&attempts===1)throw Error('network unavailable')
    if(deferred)return new Promise(resolve=>requests.push({params:p,resolve:()=>resolve(apply(p))}))
    requests.push({params:p});return apply(p)
  })
  const native={getTheme:()=>({active:{colorScheme:mode}}),overrideTokens:(name,tokens)=>{const mine={name,tokens};layer=mine;controller.refresh();return()=>{if(layer===mine)layer=null}}}
  controller.connect(native);await controller.start()
  return {controller,win,source:()=>eventSource,layer:()=>layer,mode:value=>{mode=value;controller.refresh()},snapshot:()=>snapshot,requests,events,flush:()=>new Promise(r=>setImmediate(r))}
}
test('autosave native layer follows modes and retracts on connector disable',async()=>{
  const h=await setupController()
  assert.equal(h.layer().tokens['--dsw-alias-bg-base'].light,'#112233')
  h.mode('dark');assert.equal(h.layer().tokens['--dsw-alias-bg-base'].dark,'#303030')
  h.controller.edit([{mode:'dark',field:'input',value:'#abcdef80'}])
  assert.equal(h.layer().tokens['--dsw-specific-input-major'].dark,'#abcdef80')
  await h.flush();assert.equal(h.snapshot().appearance.dark.input,'#abcdef80')
  h.source().onmessage({data:JSON.stringify({...h.snapshot(),connectorEnabled:false})});assert.equal(h.layer(),null)
  h.controller.stop();assert.equal(h.source().closed,true)
})
test('rapid edits coalesce and old acknowledgements never erase the latest value',async()=>{
  const h=await setupController({deferred:true})
  h.controller.edit([{mode:'light',field:'canvas',value:'#111111'}]);await h.flush()
  h.controller.edit([{mode:'light',field:'canvas',value:'#222222'}]);h.controller.edit([{mode:'light',field:'canvas',value:'#333333'}])
  assert.equal(h.layer().tokens['--dsw-alias-bg-base'].light,'#333333')
  h.requests[0].resolve();await h.flush()
  assert.equal(h.requests.length,2)
  assert.equal(h.requests[1].params.changes.length,1)
  assert.equal(h.requests[1].params.changes[0].value,'#333333')
  assert.equal(h.layer().tokens['--dsw-alias-bg-base'].light,'#333333')
  h.requests[1].resolve();await h.flush()
  assert.equal(h.snapshot().appearance.light.canvas,'#333333');assert.equal(h.controller.get().saving,false);h.controller.stop()
})
test('failed autosave retains the edit and retry persists it',async()=>{
  const h=await setupController({failFirst:true})
  h.controller.edit([{mode:'light',field:'canvas',value:'#12345600'}]);await h.flush()
  assert.match(h.controller.get().error,/network/)
  assert.equal(h.layer().tokens['--dsw-alias-bg-base'].light,'#12345600')
  h.controller.retry();await h.flush()
  assert.equal(h.snapshot().appearance.light.canvas,'#12345600');assert.equal(h.controller.get().error,null);h.controller.stop()
})
test('leaving the page flushes the newest edits with a newer sequence',async()=>{
  const h=await setupController({deferred:true})
  h.controller.edit([{mode:'light',field:'canvas',value:'#111111'}]);await h.flush()
  h.controller.edit([{mode:'light',field:'canvas',value:'#222222'}]);h.events.get('pagehide')()
  assert.equal(h.requests.length,2)
  assert.ok(h.requests[1].params.sequence>h.requests[0].params.sequence)
  assert.equal(h.requests[1].params.changes[0].value,'#222222')
  h.requests[0].resolve();await h.flush();h.requests.at(-1).resolve();await h.flush();h.controller.stop()
})

test('field patches merge separate edits and reject stale same-field requests',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'modularob-patch-'))
  try{
    const store=createAppearanceStore({file:path.join(root,'appearance.json'),profile:'web'}),id='a'.repeat(32)
    await store.patch([{mode:'light',field:'canvas',value:'#222222'}],id,2)
    await store.patch([{mode:'light',field:'canvas',value:'#111111'},{mode:'dark',field:'input',value:'#12345680'}],id,1)
    await store.patch([{mode:'light',field:'input',value:'#abcdef'}],'b'.repeat(32),1)
    assert.equal(store.snapshot().appearance.light.canvas,'#222222')
    assert.equal(store.snapshot().appearance.dark.input,'#12345680')
    assert.equal(store.snapshot().appearance.light.input,'#abcdef')
    const revision=store.snapshot().revision
    await store.patch([{mode:'light',field:'canvas',value:'#111111'}],id,1)
    assert.equal(store.snapshot().revision,revision)
    await assert.rejects(store.patch([{mode:'light',field:'unknown',value:'#111111'}],id,3))
  }finally{await fs.rm(root,{recursive:true,force:true})}
})

test('six-digit palettes remain compatible and alpha survives save, reload and first paint',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'modularob-alpha-'))
  try {
    const file=path.join(root,'appearance.json'),store=createAppearanceStore({file,profile:'web'})
    const value=defaultAppearance();value.enabled=true;value.light.canvas='#AABBCC';value.light.input='#11223380';value.dark.menu='#44556600'
    const saved=await store.save(value,0)
    assert.equal(saved.appearance.light.canvas,'#aabbcc')
    const loaded=createAppearanceStore({file,profile:'web'}).snapshot().appearance
    assert.equal(loaded.light.input,'#11223380')
    assert.equal(loaded.dark.menu,'#44556600')
    assert.match(bootstrapStyle(loaded),/--dsw-specific-input-major:#11223380/)
    assert.match(bootstrapStyle(loaded),/--dsw-specific-menu:#44556600/)
    for(const bad of ['#fff','#1234567','#123456789','#112233gg','#11223380;display:none']) {
      loaded.light.input=bad;assert.throws(()=>validateAppearance(loaded))
    }
  } finally {await fs.rm(root,{recursive:true,force:true})}
})
test('opacity conversion preserves RGB, supports transparent zero, and round-trips slider percentages',async()=>{
  const source=(await fs.readFile(new URL('../client.js',import.meta.url),'utf8')).split('window.__ModuleLoader__.load(')[0]
  const ctx=vm.createContext({});vm.runInContext(source,ctx)
  assert.equal(ctx.modularobColorParts('#123456').percent,100)
  assert.equal(ctx.modularobColorParts('#12345600').percent,0)
  assert.equal(ctx.modularobWithOpacity('#123456',0),'#12345600')
  assert.equal(ctx.modularobWithOpacity('#12345600',100),'#123456')
  assert.equal(ctx.modularobWithOpacity('#123456',50),'#12345680')
  for(let percent=0;percent<=100;percent++)assert.equal(ctx.modularobColorParts(ctx.modularobWithOpacity('#abcdef',percent)).percent,percent)
})

test('floral presets preserve supplied canvas seeds and provide complete light/dark surfaces',async()=>{
  const source=(await fs.readFile(new URL('../client.js',import.meta.url),'utf8')).split('window.__ModuleLoader__.load(')[0]
  const ctx=vm.createContext({});vm.runInContext(source,ctx)
  const presets=ctx.modularobAppearancePresets()
  assert.equal(presets.length,8);assert.equal(new Set(presets.map(p=>p.id)).size,8)
  const seeds={ranunculus:['#f7f1e8','#39342d'],hydrangea:['#dce3e4','#2f383e'],freesia:['#e8efe3','#3f443c'],campanula:['#fcf9f4','#303631'],rose:['#fff5f5','#4b2e34']}
  for(const preset of presets){
    const value=validateAppearance({enabled:true,...preset.palettes})
    for(const mode of ['light','dark']){
      assert.deepEqual(Object.keys(value[mode]).sort(),FIELDS.map(f=>f.id).sort())
      for(const color of Object.values(value[mode])) {
        if(preset.id==='default')assert.equal(color,'')
        else assert.match(color,/^#[a-f0-9]{6}$/)
      }
    }
    if(seeds[preset.id]){
      assert.equal(value.light.canvas,seeds[preset.id][0]);assert.equal(value.dark.canvas,seeds[preset.id][1])
      for(const mode of ['light','dark']){
        assert.notEqual(value[mode].input,value[mode].canvas)
        assert.notEqual(value[mode].sidebar,value[mode].canvas)
      }
    }
  }
  assert.equal(presets.find(p=>p.id==='warm').palettes.light.canvas,'#f6f1e7')
  assert.equal(presets.find(p=>p.id==='slate').palettes.dark.input,'#232933')
})

test('default preset clears custom palettes, restores base surface defaults and autosaves',async()=>{
  const h=await setupController()
  try {
    const source=(await fs.readFile(new URL('../client.js',import.meta.url),'utf8')).split('window.__ModuleLoader__.load(')[0]
    const ctx=vm.createContext({});vm.runInContext(source,ctx)
    const preset=ctx.modularobAppearancePresets().find(item=>item.id==='default')
    assert.ok(h.layer())
    h.controller.edit(['light','dark'].flatMap(mode=>FIELDS.map(field=>({mode,field:field.id,value:preset.palettes[mode][field.id]}))))
    assert.equal(h.layer().tokens['--dsw-alias-bg-base'].light,'#f6f5f2')
    assert.equal(h.layer().tokens['--dsw-specific-sidebar-fill'].light,'#f6f5f2')
    h.mode('dark');assert.equal(h.layer().tokens['--dsw-alias-bg-base'].dark,'#303030')
    assert.equal(h.layer().tokens['--dsw-specific-sidebar-fill'].dark,'#303030')
    await h.flush()
    assert.deepEqual(h.snapshot().appearance,defaultAppearance())
    assert.equal(h.controller.get().saving,false)
    assert.equal(h.requests.length,1)
    assert.equal(h.requests[0].params.changes.length,FIELDS.length*2)
  } finally {h.controller.stop()}
})

test('workspace background is transient, mode-specific, and yields to explicit page/sidebar colors',async()=>{
  const h=await setupController()
  const bridge=h.win.__modularobWorkspaceBackground
  const state={enabled:true,surface:'rgba(\n252,252,252,0.4\n)'}
  try {
    assert.equal(bridge.update(state),false)
    h.controller.edit(['light','dark'].flatMap(mode=>FIELDS.map(f=>({mode,field:f.id,value:''}))))
    await h.flush()
    const requests=h.requests.length
    assert.equal(bridge.update(state),true)
    assert.equal(h.layer().tokens['--dsw-alias-bg-base'].light,'transparent')
    for(const field of FIELDS.filter(f=>['input','dialog','menu'].includes(f.id)))for(const token of field.tokens)assert.equal(h.layer().tokens[token].light,'rgba(252, 252, 252, 1)',token)
    assert.equal(h.layer().tokens['--dsw-specific-sidebar-fill'].light,'rgba(252, 252, 252, 0.08)')
    assert.equal(h.layer().tokens['--dsw-specific-sidebar-tint'].light,'rgba(252, 252, 252, 0.08)')
    assert.equal(h.layer().tokens['--dsw-specific-sidebar-wash-top'].light,'transparent')
    assert.equal(h.layer().tokens['--dsw-specific-bubble'].light,'rgba(252, 252, 252, 0.4)')
    assert.equal(h.layer().tokens['--dsw-alias-settings-card-fill'].light,'rgba(252, 252, 252, 0.4)')
    assert.equal(h.requests.length,requests)
    assert.deepEqual(h.snapshot().appearance,defaultAppearance())
    h.mode('dark');bridge.update({enabled:true,surface:'rgba(35, 40, 45, 0.3)'})
    for(const field of FIELDS.filter(f=>['input','dialog','menu'].includes(f.id)))for(const token of field.tokens)assert.equal(h.layer().tokens[token].dark,'rgba(35, 40, 45, 1)',token)
    assert.equal(h.layer().tokens['--dsw-specific-bubble'].dark,'rgba(35, 40, 45, 0.3)')
    assert.equal(h.layer().tokens['--dsw-specific-sidebar-fill'].dark,'rgba(35, 40, 45, 0.08)')
    h.mode('light');bridge.update(state)
    h.controller.edit([{mode:'dark',field:'canvas',value:'#11223300'}])
    h.mode('dark');assert.equal(bridge.update(state),false)
    assert.equal(h.layer().tokens['--dsw-alias-bg-base'].dark,'#11223300')
    h.controller.edit([{mode:'dark',field:'canvas',value:''},{mode:'dark',field:'sidebar',value:'#22334480'}])
    assert.equal(bridge.update(state),false)
    assert.equal(h.layer().tokens['--dsw-specific-sidebar-fill'].dark,'#22334480')
    h.controller.edit([{mode:'dark',field:'sidebar',value:''}])
    assert.equal(bridge.update(state),true)
    h.mode('light');assert.equal(bridge.update(state),true)
    bridge.update({enabled:true,surface:'rgba(20, 30, 40, 0.9)'})
    assert.equal(h.layer().tokens['--dsw-specific-sidebar-fill'].light,'rgba(20, 30, 40, 0.08)')
    for(const field of FIELDS.filter(f=>['input','dialog','menu'].includes(f.id)))for(const token of field.tokens)assert.equal(h.layer().tokens[token].light,'rgba(20, 30, 40, 1)',token)
    assert.equal(bridge.update({enabled:false,surface:state.surface}),false)
    assert.equal(h.layer().tokens['--dsw-alias-bg-base'].light,'#f6f5f2')
    for(const field of FIELDS.filter(f=>['input','dialog','menu'].includes(f.id)))for(const token of field.tokens)assert.equal(h.layer().tokens[token],undefined,token)
    assert.equal(bridge.update({enabled:true,surface:'red;display:none'}),false)
    bridge.update(state);h.source().onmessage({data:JSON.stringify({...h.snapshot(),connectorEnabled:false})})
    assert.equal(bridge.update(state),false);assert.equal(h.layer(),null)
    await h.flush()
  } finally {h.controller.stop()}
  assert.equal(h.win.__modularobWorkspaceBackground,undefined)
  assert.equal(bridge.update(state),false)
})

test('custom control colors keep workspace transparency through edits, saves and mode changes',async()=>{
  const h=await setupController(),bridge=h.win.__modularobWorkspaceBackground
  const state={enabled:true,surface:'rgba(252, 252, 252, 0.4)'}
  const colors={input:'#123456',dialog:'#234567',menu:'#34567880',bubble:'#45678940',card:'#56789a'}
  const backdrop=mode=>{
    assert.equal(bridge.update(state),true)
    assert.equal(h.layer().tokens['--dsw-alias-bg-base'][mode],'transparent')
    assert.equal(h.layer().tokens['--dsw-specific-sidebar-fill'][mode],'rgba(252, 252, 252, 0.08)')
    assert.equal(h.layer().tokens['--dsw-specific-sidebar-wash-top'][mode],'transparent')
  }
  try{
    h.controller.edit(['light','dark'].flatMap(mode=>FIELDS.map(f=>({mode,field:f.id,value:''}))))
    await h.flush()
    for(const mode of ['light','dark']){
      h.mode(mode);backdrop(mode)
      for(const [field,value]of Object.entries(colors)){
        h.controller.edit([{mode,field,value}]);backdrop(mode)
        for(const token of FIELDS.find(f=>f.id===field).tokens)assert.equal(h.layer().tokens[token][mode],value)
        await h.flush();backdrop(mode)
        assert.equal(h.snapshot().appearance[mode][field],value)
      }
      for(const [field,value]of Object.entries(colors))for(const token of FIELDS.find(f=>f.id===field).tokens)assert.equal(h.layer().tokens[token][mode],value)
    }
    h.mode('light');backdrop('light')
    h.controller.edit(Object.keys(colors).map(field=>({mode:'light',field,value:''})))
    backdrop('light')
    for(const field of FIELDS.filter(f=>['input','dialog','menu'].includes(f.id)))for(const token of field.tokens)assert.equal(h.layer().tokens[token].light,'rgba(252, 252, 252, 1)')
    assert.equal(h.layer().tokens['--dsw-specific-bubble'].light,state.surface)
    assert.equal(h.layer().tokens['--dsw-alias-settings-card-fill'].light,state.surface)
  }finally{h.controller.stop()}
})
