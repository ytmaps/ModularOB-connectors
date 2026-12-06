import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'

export const DEFAULT_SURFACES = {
  light: { canvas: '#f6f5f2', sidebar: '#f6f5f2' },
  dark: { canvas: '#303030', sidebar: '#303030' },
}

export const APPEARANCE_EVENTS = '/modularob-connectors/appearance/events'
export const FIELDS = [
  { id: 'canvas', en: 'Page background', zh: '主内容背景', tokens: ['--dsw-alias-bg-base'] },
  { id: 'input', en: 'Message input', zh: '消息输入框', tokens: ['--dsw-specific-input-major'] },
  { id: 'bubble', en: 'User message bubble', zh: '用户消息气泡', tokens: ['--dsw-specific-bubble'] },
  { id: 'sidebar', en: 'Sidebar', zh: '侧边栏', tokens: ['--dsw-specific-sidebar-fill', '--dsw-specific-sidebar-tint'], clear: ['--dsw-specific-sidebar-wash-top', '--dsw-specific-sidebar-wash-top-clear', '--dsw-specific-sidebar-wash-bottom', '--dsw-specific-sidebar-wash-bottom-clear'] },
  { id: 'dialog', en: 'Dialogs / elevated surfaces', zh: '弹窗 / 浮层', tokens: ['--dsw-alias-bg-layer-2'] },
  { id: 'menu', en: 'Menus / dropdowns', zh: '菜单 / 下拉框', tokens: ['--dsw-menu-surface-fill', '--dsw-specific-menu', '--dsw-alias-menu-group-header-fill'] },
  { id: 'card', en: 'Settings cards', zh: '设置卡片', tokens: ['--dsw-alias-settings-card-fill'] },
]
export const defaultAppearance = () => ({ enabled: true, light: Object.fromEntries(FIELDS.map(f => [f.id, ''])), dark: Object.fromEntries(FIELDS.map(f => [f.id, ''])) })
export class AppearanceError extends Error {
  constructor(code, message) { super(message); this.code = code }
}
export function validateAppearance(raw) {
  const fail = () => { throw new AppearanceError('appearance-invalid', 'Use light/dark colors in #RRGGBB or #RRGGBBAA format; empty colors follow DSH.') }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') || Object.keys(raw).some(k => !['enabled', 'light', 'dark'].includes(k))) fail()
  const out = defaultAppearance(); out.enabled = true
  for (const mode of ['light', 'dark']) {
    const colors = raw[mode]
    if (!colors || typeof colors !== 'object' || Array.isArray(colors) || Object.keys(colors).some(k => !FIELDS.some(f => f.id === k))) fail()
    for (const { id } of FIELDS) {
      const value = colors[id] ?? ''
      if (typeof value !== 'string' || (value !== '' && !/^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(value))) fail()
      out[mode][id] = value.toLowerCase()
    }
  }
  return out
}
export function appearanceTokens(appearance) {
  const tokens = {}
  if (!appearance.enabled) return tokens
  for (const field of FIELDS) {
    const light = appearance.light[field.id] || DEFAULT_SURFACES.light[field.id], dark = appearance.dark[field.id] || DEFAULT_SURFACES.dark[field.id]
    if (!light && !dark) continue
    // Empty page/sidebar fields use connector defaults; other empty fields
    // retain DSH defaults. Obsidian workspace transparency takes priority live.
    for (const token of field.tokens) tokens[token] = { light, dark }
    for (const token of field.clear ?? []) tokens[token] = { light: light ? 'transparent' : '', dark: dark ? 'transparent' : '' }
  }
  return tokens
}
export function bootstrapStyle(appearance) {
  if (!appearance.enabled) return ''
  return '/* modularob appearance bootstrap */\n' + ['light', 'dark'].map(mode => {
    const values = Object.entries(appearanceTokens(appearance)).filter(([, v]) => v[mode]).map(([k, v]) => `${k}:${v[mode]}`).join(';')
    return `body${mode === 'dark' ? '[data-ds-dark-theme]' : ':not([data-ds-dark-theme])'}{${values}}`
  }).join('\n')
}
export function createAppearanceStore({ file, profile, enabled = () => true }) {
  let appearance = defaultAppearance(), revision = 0, warning = null, queue = Promise.resolve()
  const listeners = new Set()
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (data.schema !== 1 || !Number.isSafeInteger(data.revision) || data.revision < 0) throw Error('Unsupported style settings format')
    appearance = validateAppearance(data.appearance); revision = data.revision
  } catch (error) {
    if (error.code !== 'ENOENT') warning = 'Saved style settings could not be read. Defaults are active; the original file was preserved.'
  }
  const snapshot = () => ({ appearance: structuredClone(appearance), revision, fields: FIELDS, defaults: structuredClone(DEFAULT_SURFACES), profile, connectorEnabled: enabled(), warning })
  const notify = () => { for (const listener of listeners) { try { listener(snapshot()) } catch {} } }
  const sequences = new Map()
  const commit = async next => {
    if (warning) throw new AppearanceError('appearance-corrupt', 'Back up and repair the unreadable style settings file before saving.')
    await fsp.mkdir(path.dirname(file), { recursive: true })
    const temp = `${file}.${crypto.randomUUID()}.tmp`
    try {
      await fsp.writeFile(temp, JSON.stringify({ schema: 1, revision: revision + 1, appearance: next }, null, 2) + '\n', { mode: 0o600 })
      await fsp.rename(temp, file)
    } finally { await fsp.rm(temp, { force: true }) }
    appearance = next; revision++; notify(); return snapshot()
  }
  const enqueue = operation => {
    const result = queue.then(operation); queue = result.catch(() => {}); return result
  }
  return {
    file, snapshot, notify,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    save(raw, expectedRevision) {
      return enqueue(() => {
        const next = validateAppearance(raw)
        if (expectedRevision !== revision) throw new AppearanceError('appearance-conflict', 'Settings changed in another window. Reload before saving.')
        return commit(next)
      })
    },
    patch(changes, clientId, sequence) {
      return enqueue(async () => {
        if (!Array.isArray(changes) || changes.length < 1 || changes.length > FIELDS.length * 2) throw new AppearanceError('appearance-invalid', 'Invalid color changes.')
        const tracked = clientId !== undefined || sequence !== undefined
        if (tracked && (typeof clientId !== 'string' || !/^[a-f0-9]{32}$/.test(clientId) || !Number.isSafeInteger(sequence) || sequence < 1)) throw new AppearanceError('appearance-invalid', 'Invalid edit sequence.')
        const previous = sequences.get(clientId) ?? new Map()
        const next = structuredClone(appearance), accepted = []
        for (const change of changes) {
          if (!change || !['light', 'dark'].includes(change.mode) || !FIELDS.some(f => f.id === change.field) || typeof change.value !== 'string' || (change.value !== '' && !/^#[a-f0-9]{6}(?:[a-f0-9]{2})?$/i.test(change.value))) throw new AppearanceError('appearance-invalid', 'Use HEX RGB/RGBA colors, or an empty color.')
          const key = change.mode + '.' + change.field
          if (tracked && sequence <= (previous.get(key) ?? 0)) continue
          next[change.mode][change.field] = change.value.toLowerCase(); accepted.push(key)
        }
        if (!accepted.length) return snapshot()
        const result = await commit(validateAppearance(next))
        if (tracked) {
          for (const key of accepted) previous.set(key, sequence)
          sequences.delete(clientId); sequences.set(clientId, previous)
          if (sequences.size > 128) sequences.delete(sequences.keys().next().value)
        }
        return result
      })
    },
  }
}
export function registerAppearanceEvents(ctx, connection, store) {
  const streams = new Set()
  const disposeRoute = ctx.webServer.register({ kind: 'exact', path: APPEARANCE_EVENTS, handler(req, res) {
    let rejection
    try { rejection = connection.admit({ headers: req.headers }).rejection } catch { rejection = 401 }
    if (rejection === 401 || rejection === 403) { res.writeHead(rejection); res.end(); return }
    if (req.method !== 'GET') { res.writeHead(405, { allow: 'GET' }); res.end(); return }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
    const send = snapshot => res.write(`data: ${JSON.stringify(snapshot)}\n\n`)
    streams.add(res); send(store.snapshot())
    const unsubscribe = store.subscribe(send)
    const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 15000); heartbeat.unref?.()
    const close = () => { clearInterval(heartbeat); unsubscribe(); streams.delete(res) }
    res.on('close', close); res.on('error', close)
  } })
  return () => { disposeRoute(); for (const stream of streams) stream.end(); streams.clear() }
}
