import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import vm from 'node:vm'
const context=vm.createContext({});vm.runInContext((await fs.readFile(new URL('../client.js',import.meta.url),'utf8')).split('window.__ModuleLoader__.load(')[0],context)
test('only Obsidian context triggers automatic selection, tracks new sessions and coalesces host refreshes',async()=>{
 const win={},calls=[],changes=[]
 const c=context.modularobVaultContext(win,async(method,params)=>{calls.push({method,params});return {selectedId:'current'}},(id,value)=>changes.push({id,value}))
 c.start();c.track('first');await c.read('first');assert.equal(calls.some(c=>c.method==='autoSelect'),false)
 win.__modularobVaultContext.update({vaultPath:'/vault'});await c.ensure('first')
 for(let i=0;i<10;i++)win.__modularobVaultContext.update({vaultPath:'/vault'})
 await c.ensure('first');assert.equal(calls.filter(c=>c.method==='autoSelect').length,1)
 c.track('second');await c.ensure('second');assert.equal(changes.at(-1).id,'second')
 c.stop();assert.equal(win.__modularobVaultContext,undefined)
})
test('failed automatic selection keeps the manual list available and avoids one-second retry loops',async()=>{
 const win={};let attempts=0
 const c=context.modularobVaultContext(win,async method=>{if(method==='autoSelect'){attempts++;throw Error('not registered')}return {vaults:[],selectedId:null}},()=>{})
 c.start();win.__modularobVaultContext.update({vaultPath:'/unknown'});c.track('s');await c.ensure('s')
 assert.equal((await c.read('s')).selectedId,null);assert.equal(attempts,1);assert.equal(c.error('s'),'not registered');c.stop()
})

test('settings receive reactive host identity without requiring a conversation',async()=>{
 const win={},calls=[],values=[]
 const c=context.modularobVaultContext(win,async(method,params)=>{calls.push({method,params});return {hostVaultId:params.vaultPath==='/vault'?'a':'b'}},()=>{})
 c.start();const off=c.subscribeHost(value=>values.push(value))
 assert.equal(c.getHost().present,false)
 win.__modularobVaultContext.update({vaultPath:'/vault'});win.__modularobVaultContext.update({vaultPath:'/vault'})
 await new Promise(r=>setImmediate(r));assert.equal(c.getHost().vaultId,'a');assert.equal(c.getHost().present,true)
 assert.equal(calls.length,1);assert.equal(calls[0].method,'vaults');assert.equal(calls[0].params.sessionId,'')
 win.__modularobVaultContext.update({vaultPath:'/other'});await new Promise(r=>setImmediate(r));assert.equal(c.getHost().vaultId,'b')
 off();c.stop()
})
