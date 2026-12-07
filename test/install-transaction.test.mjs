import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import transaction from '../lib/install-transaction.cjs'
import ui from '../scripts/install-modal.cjs'

for (const mode of ['cancel', 'failure', 'success']) {
  test(`installation transaction ${mode} restores old files and removes new artifacts`, { timeout: 15000 }, async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'install-rollback-test-'))
    try {
      const existing = path.join(root, 'prefix'), added = path.join(root, 'web/node_modules')
      await fs.mkdir(existing); await fs.writeFile(path.join(existing,'original'), 'keep')
      if (process.platform !== 'win32') await fs.symlink('original', path.join(existing,'link'))
      const controller = new AbortController()
      const code = `const fs=require('node:fs'),path=require('node:path');
        const root=process.env.TEST_ROOT;
        fs.mkdirSync(path.join(root,'web/node_modules'),{recursive:true});
        fs.writeFileSync(path.join(root,'prefix/original'),'changed');
        fs.writeFileSync(path.join(root,'web/node_modules/partial'),'partial');
        ${mode === 'cancel' ? `require('node:child_process').spawn(process.execPath,['-e',"setTimeout(()=>require('node:fs').writeFileSync(process.env.TEST_ROOT+'/prefix/original','late'),700)"],{stdio:'inherit'});` : ''}
        console.log('PROGRESS 8 Installing');
        ${mode === 'cancel' ? 'setInterval(()=>{},1000);' : mode === 'failure' ? 'process.exit(1);' : 'process.exit(0);'}`
      const run = transaction.runInstallation({ script: '', command: process.execPath, args: ['-e',code], cwd: root, env: { ...process.env, DSH_HOME: path.join(root,'state'), TEST_ROOT: root }, targets: [existing, added], signal: controller.signal,
        onOutput: line => { if (mode === 'cancel' && line.startsWith('PROGRESS')) controller.abort() },
      })
      if (mode === 'success') await run
      else await assert.rejects(run, mode === 'cancel' ? { name:'AbortError' } : /安装失败/)
      if (mode === 'cancel') await new Promise(resolve=>setTimeout(resolve,800))
      assert.equal(await fs.readFile(path.join(existing,'original'),'utf8'),mode === 'success' ? 'changed' : 'keep')
      if (process.platform !== 'win32') assert.equal(await fs.readlink(path.join(existing,'link')), 'original')
      if (mode !== 'success') await assert.rejects(fs.stat(added), {code:'ENOENT'})
      await assert.rejects(fs.stat(path.join(root,'state/.web-install.lock')), {code:'ENOENT'})
    } finally { await fs.rm(root,{recursive:true,force:true}) }
  })
}

test('cancel and Escape dismiss immediately while cleanup runs independently', () => {
  const calls=[]
  class Modal { close(){calls.push('closed')} }
  const modal = new (ui.createModal({Modal}))({},()=>{calls.push('cancelled')})
  modal.stageEl={setText(){throw Error('A dismissed modal must not be updated')}}
  modal.close();modal.close()
  assert.deepEqual(calls,['closed','cancelled'])
  assert.equal(modal.dismissed,true)
  modal.finish(false,'后台清理完成')
  modal.setProgress(50,'Late progress')
  assert.deepEqual(calls,['closed','cancelled'])
})

test('plugin remains busy until cancellation cleanup settles', async () => {
  let cleanup, modal, aborted=false
  const gate=new Promise(resolve=>{cleanup=resolve})
  const plugin={app:{vault:{adapter:{basePath:'/tmp'}}},settings:{},register(){},_createDshInstallModal(cancel){modal={open(){},finish(ok,text){this.result={ok,text}},cancel};return modal}}
  const run=ui.install(plugin,{}, {script:'',notice(){},runInstallation:async({signal})=>{signal.addEventListener('abort',()=>{aborted=true});await gate;const error=Error('cancelled');error.name='AbortError';throw error}})
  modal.cancel();assert.equal(aborted,true);assert.equal(plugin._dshInstalling,true);assert.equal(plugin._dshCleaning,true)
  cleanup();await run
  assert.equal(plugin._dshInstalling,false);assert.equal(plugin._dshCleaning,false);assert.equal(modal.result.ok,false)
  assert.match(modal.result.text,/已清理/)
})
