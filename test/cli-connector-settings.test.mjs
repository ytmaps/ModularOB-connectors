import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const {installEmptyDshButton}=createRequire(import.meta.url)('../scripts/cli-empty-state.cjs')

function fixture(settings={}) {
  let opened=0
  const values=new Map(),leaves=[]
  const style={getPropertyValue:k=>values.get(k)?.[0]||'',getPropertyPriority:k=>values.get(k)?.[1]||'',setProperty:(k,v,p='')=>values.set(k,[v,p]),removeProperty:k=>values.delete(k)}
  style.setProperty('display','flex')
  const doc={body:{},querySelector:()=>null,defaultView:{MutationObserver:class{observe(){}disconnect(){}}}}
  const element=()=>({ownerDocument:doc,className:'',children:[],attributes:new Map(),listeners:new Map(),isConnected:false,
    setAttribute(k,v){this.attributes.set(k,v)},
    appendChild(child){this.children.push(child);child.parent=this;child.isConnected=true;return child},
    addEventListener(k,fn){this.listeners.set(k,fn)},removeEventListener(k){this.listeners.delete(k)},
    remove(){this.isConnected=false;if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this)},
    querySelector(){return this.children.find(e=>e.attributes.has('data-cli-dsh-empty-action'))||null},
  })
  doc.createElement=element
  const addLeaf=()=>{const list=element();list.isConnected=true;leaves.push({view:{containerEl:{ownerDocument:doc,querySelector:()=>list}}});return list}
  const list=addLeaf(),plugin={settings,_modularobDshRibbon:{style},registerEvent(){},openDshWeb(){opened++},
    app:{workspace:{containerEl:{ownerDocument:doc},getLeavesOfType:()=>leaves,on:()=>1,onLayoutReady(){}}}}
  const dispose=installEmptyDshButton(plugin,{setIcon(){},Notice:class{}})
  return {plugin,list,style,addLeaf,dispose,opened:()=>opened}
}

test('connector entry defaults on, hides immediately, restores all empty leaves once and preserves ribbon styling',async()=>{
  const f=fixture()
  try {
    const refresh=()=>f.plugin._refreshModularobEntrances()
    refresh();assert.equal(f.list.children.length,1);assert.equal(f.style.getPropertyValue('display'),'flex')
    f.plugin.settings.modularobConnectorEnabled=false;refresh()
    assert.equal(f.list.children.length,0);assert.equal(f.style.getPropertyValue('display'),'none')
    const second=f.addLeaf();refresh();assert.equal(second.children.length,0)
    f.plugin.settings.modularobConnectorEnabled=true;refresh();refresh()
    assert.equal(f.list.children.length,1);assert.equal(second.children.length,1)
    assert.equal(f.style.getPropertyValue('display'),'flex')
    f.list.children[0].listeners.get('click')();await new Promise(r=>setImmediate(r));assert.equal(f.opened(),1)
    // A toggle between click and the queued open must not launch the hidden entry.
    f.list.children[0].listeners.get('click')();f.plugin.settings.modularobConnectorEnabled=false;refresh()
    await new Promise(r=>setImmediate(r));assert.equal(f.opened(),1)
  }finally{f.dispose()}
  assert.equal(f.list.children.length,0);assert.equal(f.style.getPropertyValue('display'),'flex')
  assert.equal(f.plugin._refreshModularobEntrances,undefined)
})
test('persisted disabled state creates no new-tab entry at startup; deferred settings loading has no entry flash',()=>{
  const f=fixture({modularobConnectorEnabled:false})
  try {f.plugin._refreshModularobEntrances();assert.equal(f.list.children.length,0);assert.equal(f.style.getPropertyValue('display'),'none')}
  finally{f.dispose()}
  const pending=fixture(null)
  try {pending.plugin._refreshModularobEntrances();assert.equal(pending.list.children.length,0)
    pending.plugin.settings={modularobConnectorEnabled:false};pending.plugin._refreshModularobEntrances();assert.equal(pending.list.children.length,0)
  }finally{pending.dispose()}
})
