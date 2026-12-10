import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import npm from '../lib/install-npm.cjs'
import preflight from '../lib/install-preflight.cjs'

async function fixture(run) {
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'ZhuanZ (无密码)（中文） & space-'))
 try {await run(root)} finally {await fs.rm(root,{recursive:true,force:true})}
}
test('npm paths retain Chinese, spaces and both types of parentheses',()=>{
 for(const value of ['C:\\Users\\ZhuanZ (无密码)\\npm','C:\\用户（无密码）\\npm','\\\\server\\共享 (资料)\\npm'])assert.equal(npm.prefix(value,'win32'),value)
 for(const value of ['',[],undefined,'C:npm','\\npm','relative','C:\\npm\nwarning','C:\\用\uFFFD户\\npm'])assert.throws(()=>npm.prefix(value,'win32'))
})
test('npm runs its validated JS entry with literal path arguments, bypassing a broken cmd shim',()=>fixture(async root=>{
 const packageRoot=path.join(root,'node_modules/npm'),bin=path.join(packageRoot,'bin')
 await fs.mkdir(bin,{recursive:true})
 await fs.writeFile(path.join(packageRoot,'package.json'),JSON.stringify({name:'npm',bin:{npm:'bin/npm-cli.cjs'}}))
 await fs.writeFile(path.join(bin,'npm-cli.cjs'),'process.stdout.write(JSON.stringify(process.argv.slice(2)))')
 const shim=path.join(root,'npm.cmd');await fs.writeFile(shim,'@echo off\r\nexit /b 99\r\n')
 const args=['config','get','prefix',root,'C:\\Users\\ZhuanZ (无密码)\\npm']
 assert.deepEqual(JSON.parse(await preflight.run(process.execPath,[npm.cliEntry(shim),...args])),args)
 await fs.writeFile(path.join(packageRoot,'package.json'),JSON.stringify({name:'other',bin:{npm:'bin/npm-cli.cjs'}}))
 assert.throws(()=>npm.cliEntry(shim),/JavaScript/)
 await fs.writeFile(path.join(packageRoot,'package.json'),JSON.stringify({name:'npm',bin:{npm:'../../../outside.cjs'}}))
 await fs.writeFile(path.join(root,'outside.cjs'),'')
 assert.throws(()=>npm.cliEntry(shim),/JavaScript/)
}))
test('prefix write checks leave no directory or probe artifacts',()=>fixture(async root=>{
 npm.writable(path.join(root,'not-created','npm'))
 assert.deepEqual(await fs.readdir(root),[])
 await fs.writeFile(path.join(root,'file'),'')
 assert.throws(()=>npm.writable(path.join(root,'file','npm')),/不可写/)
}))
