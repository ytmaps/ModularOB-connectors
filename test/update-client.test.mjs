import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import vm from 'node:vm'

const source = await fs.readFile(new URL('../client.js', import.meta.url), 'utf8')
const start = source.indexOf('      const runUpdate = () => {')
const handler = source.slice(start, source.indexOf('\n      const toggleEnabled', start))
class ApiError extends Error {
  constructor(code, message) { super(message); this.code = code }
}

for (const mode of ['applied', 'restart-required', 'target-changed', 'offline', 'cancel', 'current']) {
  test(`update button: ${mode}`, { timeout: 5000 }, async () => {
    const calls = [], notices = [], timers = []
    let finish
    const done = new Promise(resolve => { finish = resolve })
    vm.runInNewContext(handler + '\nrunUpdate()', {
      ApiError, Error, updatePending: false, alive: { current: true },
      setUpdatePending: pending => { if (!pending) finish() },
      setNotice: notice => notices.push(notice),
      t: (key, params) => ({ key, params }),
      setTimeout: (fn, ms) => timers.push(ms),
      window: { confirm: () => mode !== 'cancel', location: { reload() {} } },
      callApi: async (method, params) => {
        calls.push({ method, params })
        if (method === 'update.check') return { supported: true, currentVersion: '0.6.9', latestVersion: '0.6.12', updateAvailable: mode !== 'current' }
        if (mode === 'target-changed') throw new ApiError('update-target-changed', 'Check latest again')
        if (mode === 'offline') throw new ApiError('offline', 'fetch-failed')
        return { latestVersion: '0.6.12', result: { result: { application: mode } } }
      },
    })
    await done
    if (mode === 'cancel' || mode === 'current') {
      assert.equal(calls.length, 1)
      assert.equal(timers.length, 0)
    } else {
      assert.equal(calls[1].method, 'update.apply')
      assert.equal(calls[1].params.version, '0.6.12')
      if (mode === 'restart-required') {
        assert.equal(notices.at(-1).text.key, 'profile.updateRestartRequired')
        assert.equal(timers.length, 0)
      } else if (mode === 'target-changed') {
        assert.equal(notices.at(-1).text, 'Check latest again')
        assert.equal(timers.length, 0)
      } else if (mode === 'offline') {
        assert.equal(notices.at(-1).text.key, 'profile.updateMayHaveStarted')
        assert.deepEqual(timers, [5000])
      } else {
        assert.equal(notices.at(-1).text.key, 'profile.updateFinished')
        assert.deepEqual(timers, [2500])
      }
    }
  })
}
