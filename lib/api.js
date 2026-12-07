/**
 * The composer vault picker's HTTP API.
 *
 * The route belongs to this plugin and admits each request with the harness
 * connection service, so it accepts only the authenticated browser session
 * that the `/api` bridge would accept. It lists Obsidian vaults and stores one
 * conversation's choice.
 */

import { ObsidianError } from './obsidian.js'
import { ProfileError } from './profile.js'
import { SkillError } from './skills.js'
import { UpdateError } from './update.js'
import { AppearanceError } from './appearance.js'

export const API_PATH = '/modularob-connectors/api'
const MAX_BODY_BYTES = 512 * 1024

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx - context carrying `webServer`.
 * @param {ReturnType<import('./obsidian.js').createObsidianService>} obsidian
 * @param {{connection: {admit: (request: {headers: unknown}) => {rejection?: 401 | 403}}, profile: ReturnType<import('./profile.js').createProfileStore>, skills: ReturnType<import('./skills.js').createSkillManager>, updater: ReturnType<import('./update.js').createUpdater>}} options
 * @returns {() => void} route disposer.
 */
export function registerVaultApi(ctx, obsidian, options) {
  const { connection, profile, skills, updater, appearance } = options
  return ctx.webServer.register({
    kind: 'exact',
    path: API_PATH,
    async handler(req, res) {
      let admission
      try {
        admission = connection.admit({ headers: req.headers })
      } catch {
        sendJson(res, 401, { ok: false, error: { code: 'unauthorized', message: 'The browser session is not authenticated.' } })
        return
      }
      if (admission.rejection === 401 || admission.rejection === 403) {
        sendJson(res, admission.rejection, { ok: false, error: { code: 'unauthorized', message: 'The browser session is not authenticated.' } })
        return
      }
      if (req.method !== 'POST') {
        res.writeHead(405, { allow: 'POST', 'content-type': 'text/plain; charset=utf-8' })
        res.end('Method not allowed')
        return
      }
      let payload
      try {
        payload = await readJson(req)
      } catch (error) {
        const status = error !== null && typeof error === 'object' && 'status' in error ? Number(error.status) : 400
        sendJson(res, status, { ok: false, error: { code: 'bad-request', message: error instanceof Error ? error.message : 'Invalid request.' } })
        return
      }
      const method = payload !== null && typeof payload === 'object' ? payload.method : undefined
      const params = payload !== null && typeof payload === 'object' && payload.params !== null && typeof payload.params === 'object'
        ? payload.params
        : {}
      try {
        if (method === 'appearance.get' || method === 'appearance.save' || method === 'appearance.patch') {
          if (!appearance) throw new AppearanceError('appearance-unavailable', 'This DSH runtime does not expose a profile directory.')
          const value = method === 'appearance.get' ? appearance.snapshot()
            : method === 'appearance.patch' ? await appearance.patch(params.changes, params.clientId, params.sequence)
              : await appearance.save(params.appearance, params.revision)
          sendJson(res, 200, { ok: true, value })
          return
        }
        if (method === 'vaults') {
          sendJson(res, 200, { ok: true, value: obsidian.list(params.sessionId, params.vaultPath) })
          return
        }
        if (method === 'autoSelect') {
          sendJson(res, 200, { ok: true, value: await obsidian.autoSelect(params.sessionId, params.vaultPath) })
          return
        }
        if (method === 'select') {
          sendJson(res, 200, { ok: true, value: await obsidian.select(params.sessionId, params.vaultId) })
          return
        }
        if (method === 'clear') {
          sendJson(res, 200, { ok: true, value: await obsidian.clear(params.sessionId) })
          return
        }
        if (method === 'profile.model.get') {
          sendJson(res, 200, { ok: true, value: profile.model() })
          return
        }
        if (method === 'profile.model.save') {
          const errors = profile.validate(params.model)
          if (errors.length > 0) {
            sendJson(res, 200, { ok: true, value: { saved: false, errors } })
            return
          }
          const value = await profile.saveModel(params.model)
          sendJson(res, 200, { ok: true, value: { saved: true, ...value } })
          return
        }
        if (method === 'profile.get') {
          sendJson(res, 200, { ok: true, value: profile.describe() })
          return
        }
        if (method === 'profile.set') {
          sendJson(res, 200, { ok: true, value: await profile.set(params.text) })
          return
        }
        if (method === 'profile.reset') {
          sendJson(res, 200, { ok: true, value: await profile.reset() })
          return
        }
        if (method === 'settings.get') {
          sendJson(res, 200, { ok: true, value: obsidian.getPreferences() })
          return
        }
        if (method === 'settings.set') {
          if (typeof params.enabled === 'boolean') await obsidian.setEnabled(params.enabled)
          if (typeof params.activeNote === 'boolean') await obsidian.setActiveNote(params.activeNote)
          sendJson(res, 200, { ok: true, value: obsidian.getPreferences() })
          return
        }
        if (method === 'vault.folders') {
          sendJson(res, 200, { ok: true, value: await obsidian.listFolders(params.vaultId) })
          return
        }
        if (method === 'skills.list') {
          sendJson(res, 200, { ok: true, value: skills.list() })
          return
        }
        if (method === 'skills.setEnabled') {
          sendJson(res, 200, { ok: true, value: await skills.setEnabled(params.name, params.enabled) })
          return
        }
        if (method === 'update.check') {
          sendJson(res, 200, { ok: true, value: await updater.check() })
          return
        }
        if (method === 'update.apply') {
          sendJson(res, 200, { ok: true, value: await updater.apply(params.version) })
          return
        }
        sendJson(res, 400, { ok: false, error: { code: 'unknown-method', message: `Unknown method: ${String(method)}` } })
      } catch (error) {
        if (error instanceof ObsidianError || error instanceof ProfileError || error instanceof SkillError || error instanceof UpdateError || error instanceof AppearanceError) {
          sendJson(res, 200, { ok: false, error: { code: error.code, message: error.message } })
          return
        }
        ctx.logger?.warn?.(`modularob-connectors: vault API failed: ${error instanceof Error ? error.message : String(error)}`)
        sendJson(res, 500, { ok: false, error: { code: 'internal-error', message: 'The connector could not complete that request.' } })
      }
    },
  })
}

/** @param {import('node:http').IncomingMessage} req */
function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let failed = false
    req.on('data', (chunk) => {
      if (failed) return
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > MAX_BODY_BYTES) {
        failed = true
        const error = new Error('The request is too large.')
        error.status = 413
        reject(error)
        req.destroy()
        return
      }
      chunks.push(buffer)
    })
    req.on('end', () => {
      if (failed) return
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (text.length === 0) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(text))
      } catch {
        const error = new Error('The request body is not valid JSON.')
        error.status = 400
        reject(error)
      }
    })
    req.on('error', (error) => {
      if (!failed) reject(error)
    })
  })
}

/** @param {import('node:http').ServerResponse} res @param {number} status @param {unknown} value */
function sendJson(res, status, value) {
  if (res.headersSent) {
    res.end()
    return
  }
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}
