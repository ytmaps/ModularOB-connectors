/**
 * Obsidian vault discovery, per-conversation selection, and vault file access.
 *
 * Vaults come from Obsidian's own registry (`obsidian.json`) plus optional
 * configured paths. The browser dropdown and the agent tool share this service,
 * so the vault a person selects is exactly the vault the agent reads and writes.
 *
 * File access is vault-relative, refuses `..` and hidden segments, does not
 * follow symlinks, and is limited to text files the connector skills create.
 */

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { resolveCommand, runCommand } from './cli.js'

const DOCUMENT_EXTENSIONS = Object.freeze(['.md', '.canvas', '.base', '.txt'])
const SEARCHABLE_EXTENSIONS = Object.freeze(['.md'])
const DEFAULT_MAX_READ_BYTES = 400_000
const DEFAULT_MAX_WRITE_BYTES = 1_048_576
const MAX_WRITE_BYTES = 5 * 1024 * 1024
const STATUS_TTL_MS = 5_000
const MAX_SELECTIONS = 200

/** An expected, user-facing failure. */
export class ObsidianError extends Error {
  /**
   * @param {string} code - stable machine code.
   * @param {string} message - sentence for the user or model.
   */
  constructor(code, message) {
    super(message)
    this.name = 'ObsidianError'
    this.code = code
  }
}

/** @param {string} input @param {string} [home] */
export function resolveHome(input, home = os.homedir()) {
  const text = String(input ?? '').trim()
  if (text === '~') return home
  if (text.startsWith('~/') || text.startsWith('~\\')) return path.join(home, text.slice(2))
  return path.resolve(text)
}

/** The default Obsidian configuration file for this platform. */
export function defaultObsidianConfigFile() {
  if (typeof process.env.OBSIDIAN_CONFIG_PATH === 'string' && process.env.OBSIDIAN_CONFIG_PATH.trim().length > 0) {
    return resolveHome(process.env.OBSIDIAN_CONFIG_PATH)
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'obsidian', 'obsidian.json')
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming')
    return path.join(appData, 'obsidian', 'obsidian.json')
  }
  const configHome = process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config')
  return path.join(configHome, 'obsidian', 'obsidian.json')
}

function defaultStateFile() {
  const home = process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh')
  return path.join(home, 'obsidian-connector', 'state.json')
}

/**
 * Normalize the plugin config.
 * @param {unknown} raw
 */
export function normalizeConfig(raw) {
  const config = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const warnings = []
  const vaults = []
  const seen = new Set()
  const push = (entry) => {
    let vaultPath = ''
    let name = ''
    if (typeof entry === 'string') vaultPath = entry
    else if (entry !== null && typeof entry === 'object' && typeof entry.path === 'string') {
      vaultPath = entry.path
      name = typeof entry.name === 'string' ? entry.name.trim() : ''
    } else {
      warnings.push('Ignored a vault entry that is neither a path nor an object with `path`.')
      return
    }
    const resolved = resolveHome(vaultPath)
    if (resolved.length === 0) return
    const key = process.platform === 'win32' || process.platform === 'darwin' ? resolved.toLowerCase() : resolved
    if (seen.has(key)) return
    seen.add(key)
    vaults.push({ name: name.length > 0 ? name : (path.basename(resolved) || 'Vault'), path: resolved, source: 'config' })
  }
  if (Array.isArray(config.vaults)) config.vaults.forEach(push)
  const maxReadBytes = Number.isFinite(config.maxReadBytes)
    ? Math.min(Math.max(Math.trunc(Number(config.maxReadBytes)), 4096), 2_000_000)
    : DEFAULT_MAX_READ_BYTES
  const maxWriteBytes = Number.isFinite(config.maxWriteBytes)
    ? Math.min(Math.max(Math.trunc(Number(config.maxWriteBytes)), 1024), MAX_WRITE_BYTES)
    : DEFAULT_MAX_WRITE_BYTES
  return {
    obsidianConfigFile: typeof config.obsidianConfigFile === 'string' && config.obsidianConfigFile.trim().length > 0
      ? resolveHome(config.obsidianConfigFile)
      : defaultObsidianConfigFile(),
    vaults,
    allowWrite: config.allowWrite !== false,
    maxReadBytes,
    maxWriteBytes,
    cliPath: typeof config.cliPath === 'string' && config.cliPath.trim().length > 0 ? config.cliPath.trim() : 'obsidian',
    stateFile: typeof config.stateFile === 'string' && config.stateFile.trim().length > 0
      ? resolveHome(config.stateFile)
      : defaultStateFile(),
    warnings,
  }
}

/** Read Obsidian's vault registry. @param {string} file */
function readRegistry(file) {
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (error) {
    if (error !== null && typeof error === 'object' && error.code === 'ENOENT') {
      return { found: false, vaults: [], cli: false, error: null }
    }
    return { found: false, vaults: [], cli: false, error: `Could not read ${file}: ${error instanceof Error ? error.message : String(error)}` }
  }
  try {
    const parsed = JSON.parse(text)
    const raw = parsed !== null && typeof parsed === 'object' && parsed.vaults !== null && typeof parsed.vaults === 'object'
      ? parsed.vaults
      : {}
    const vaults = Object.entries(raw)
      .filter(([, value]) => value !== null && typeof value === 'object' && typeof value.path === 'string')
      .map(([id, value]) => ({
        id,
        path: resolveHome(value.path),
        ts: Number.isFinite(value.ts) ? Number(value.ts) : 0,
        open: value.open === true,
        source: 'obsidian',
      }))
    return { found: true, vaults, cli: parsed?.cli === true, error: null }
  } catch (error) {
    return { found: true, vaults: [], cli: false, error: `Obsidian's registry is not valid JSON: ${error instanceof Error ? error.message : String(error)}` }
  }
}

/** @param {string} file */
function loadState(file) {
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (error) {
    if (error !== null && typeof error === 'object' && error.code === 'ENOENT') return { selected: {}, activeNote: true, enabled: true, error: null }
    return { selected: {}, activeNote: true, enabled: true, error: `Could not read the saved vault selection: ${error instanceof Error ? error.message : String(error)}` }
  }
  try {
    const parsed = JSON.parse(text)
    const raw = parsed !== null && typeof parsed === 'object' && parsed.selected !== null && typeof parsed.selected === 'object'
      ? parsed.selected
      : {}
    const selected = {}
    for (const [sessionId, vaultId] of Object.entries(raw)) {
      if (vaultId === null || typeof vaultId === 'string' && vaultId.length > 0) Object.defineProperty(selected, sessionId, { value: vaultId, enumerable: true, writable: true, configurable: true })
    }
    return { selected, activeNote: parsed?.activeNote !== false, enabled: parsed?.enabled !== false, error: null }
  } catch (error) {
    return { selected: {}, activeNote: true, enabled: true, error: `The saved vault selection is not valid JSON: ${error instanceof Error ? error.message : String(error)}` }
  }
}

/** @param {string} file @param {{selected: Record<string, string | null>, activeNote: boolean, enabled: boolean}} state */
async function saveState(file, state) {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}.tmp`
  await fsp.writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  await fsp.rename(temporary, file)
}

/** @param {string} relPath */
function normalizeRelative(relPath) {
  const raw = String(relPath ?? '').trim()
  if (raw.length === 0) throw new ObsidianError('path-empty', 'A vault-relative path is required.')
  if (raw.includes('\u0000')) throw new ObsidianError('path-invalid', 'Paths cannot contain null bytes.')
  const forward = raw.replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/^\/+/, '')
  const segments = forward.split('/')
  if (segments.some(part => part === '..')) throw new ObsidianError('path-outside', 'Paths must stay inside the vault.')
  if (segments.some(part => part.startsWith('.'))) {
    throw new ObsidianError('path-hidden', 'Hidden files and folders are not accessible through the connector.')
  }
  if (forward.length === 0) throw new ObsidianError('path-empty', 'A vault-relative path is required.')
  return forward
}

/** @param {string} root @param {string} absolute */
function assertInside(root, absolute) {
  const relative = path.relative(root, absolute)
  if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) return
  throw new ObsidianError('path-outside', 'Paths must stay inside the vault.')
}

/** @param {string} root @param {string} relPath @param {{forWrite?: boolean}} [options] */
async function resolveInside(root, relPath, options = {}) {
  const relative = normalizeRelative(relPath)
  const absolute = path.resolve(root, relative)
  assertInside(root, absolute)
  if (options.forWrite === true) {
    const parent = path.dirname(absolute)
    // Check the deepest existing ancestor before creating anything, so a
    // symlinked directory cannot redirect the mkdir outside the vault.
    await assertExistingAncestorsInside(root, parent)
    await fsp.mkdir(parent, { recursive: true })
    assertInside(root, await fsp.realpath(parent))
    if (fs.existsSync(absolute)) assertInside(root, await fsp.realpath(absolute))
  } else {
    assertInside(root, await fsp.realpath(absolute))
  }
  return absolute
}

/** Walk up to the deepest existing directory and verify it resolves inside the vault. */
async function assertExistingAncestorsInside(root, absolute) {
  let current = absolute
  while (true) {
    if (fs.existsSync(current)) {
      assertInside(root, await fsp.realpath(current))
      return
    }
    const parent = path.dirname(current)
    if (parent === current) return
    current = parent
  }
}

/** @param {string} absolute @param {number} limit */
async function readTextCapped(absolute, limit) {
  const handle = await fsp.open(absolute, 'r')
  try {
    const stat = await handle.stat()
    const length = Math.min(stat.size, limit + 1)
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, 0)
    const bytes = buffer.subarray(0, bytesRead)
    if (bytes.includes(0)) throw new ObsidianError('binary-file', 'Only text files can be read.')
    let text = bytes.toString('utf8')
    const truncated = stat.size > limit
    if (truncated) {
      const lastBreak = text.lastIndexOf('\n')
      if (lastBreak > 0) text = text.slice(0, lastBreak)
    }
    return { text, bytes: stat.size, mtimeMs: stat.mtimeMs, truncated }
  } finally {
    await handle.close()
  }
}

/**
 * Walk a vault, skipping hidden folders and symlinks.
 * @param {string} root
 * @param {{extensions: readonly string[], maxFiles?: number}} options
 */
async function walkVault(root, options) {
  const files = []
  const queue = ['']
  let cursor = 0
  while (cursor < queue.length) {
    const relDir = queue[cursor]
    cursor += 1
    const absDir = relDir.length === 0 ? root : path.join(root, relDir)
    let entries
    try {
      entries = await fsp.readdir(absDir, { withFileTypes: true })
    } catch {
      continue
    }
    entries.sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const relative = relDir.length === 0 ? entry.name : `${relDir}/${entry.name}`
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') queue.push(relative)
        continue
      }
      if (!entry.isFile()) continue
      if (!options.extensions.includes(path.extname(entry.name).toLowerCase())) continue
      files.push(relative)
      if (files.length >= (options.maxFiles ?? 4000)) return { files, truncated: true }
    }
  }
  return { files, truncated: false }
}

/** @param {unknown} value @param {number} min @param {number} max @param {number} fallback */
function clampInt(value, min, max, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(Math.max(Math.trunc(value), min), max)
}

/**
 * Create the Obsidian service.
 * @param {unknown} rawConfig
 * @param {{stateFile?: string, obsidianConfigFile?: string}} [options] - test overrides.
 */
export function createObsidianService(rawConfig, options = {}) {
  const settings = normalizeConfig(rawConfig)
  if (typeof options.stateFile === 'string') settings.stateFile = options.stateFile
  if (typeof options.obsidianConfigFile === 'string') settings.obsidianConfigFile = options.obsidianConfigFile
  const loaded = loadState(settings.stateFile)
  const state = { selected: loaded.selected, activeNote: loaded.activeNote !== false, enabled: loaded.enabled !== false }
  const stateWarning = loaded.error
  let cache = null
  let saveQueue = Promise.resolve()

  const discover = () => {
    const now = Date.now()
    if (cache !== null && now - cache.at < STATUS_TTL_MS) return cache.value
    const registry = readRegistry(settings.obsidianConfigFile)
    const merged = []
    const seen = new Set()
    const add = (vault) => {
      const key = process.platform === 'win32' || process.platform === 'darwin' ? vault.path.toLowerCase() : vault.path
      if (seen.has(key)) return
      seen.add(key)
      let exists = false
      try {
        exists = fs.statSync(vault.path).isDirectory()
      } catch {
        exists = false
      }
      merged.push({ ...vault, name: vault.name || path.basename(vault.path) || 'Vault', exists })
    }
    for (const vault of registry.vaults) add(vault)
    settings.vaults.forEach((vault, index) => add({ ...vault, id: `config:${vault.path}`, ts: -index, open: false }))
    merged.sort((left, right) => {
      if (left.open !== right.open) return left.open ? -1 : 1
      if (left.ts !== right.ts) return right.ts - left.ts
      return left.name.localeCompare(right.name)
    })
    // Disambiguate same-named vaults by their parent folder.
    const counts = new Map()
    for (const vault of merged) counts.set(vault.name, (counts.get(vault.name) ?? 0) + 1)
    for (const vault of merged) {
      vault.label = (counts.get(vault.name) ?? 0) > 1
        ? `${vault.name} · ${path.basename(path.dirname(vault.path))}`
        : vault.name
    }
    const value = {
      vaults: merged,
      cli: registry.cli,
      registryFile: settings.obsidianConfigFile,
      registryFound: registry.found,
      warnings: [
        ...settings.warnings,
        ...(stateWarning === null ? [] : [stateWarning]),
        ...(registry.error === null ? [] : [registry.error]),
      ],
    }
    cache = { at: now, value }
    return value
  }

  const byId = (id) => discover().vaults.find(vault => vault.id === id) ?? null

  /** The explicitly selected vault for a conversation, or null. */
  const selectedVault = (sessionId) => {
    if (typeof sessionId !== 'string' || sessionId.length === 0) return null
    const id = state.selected[sessionId]
    return typeof id === 'string' ? byId(id) : null
  }

  /** Resolve the vault a tool call targets, with guidance when none is selected. */
  const requireVault = (sessionId) => {
    const id = typeof sessionId === 'string' ? state.selected[sessionId] : undefined
    if (typeof id !== 'string') {
      throw new ObsidianError('no-vault', 'No Obsidian vault is selected for this conversation. Ask the user to choose one from the vault dropdown in the composer.')
    }
    const vault = byId(id)
    if (vault === null) {
      throw new ObsidianError('vault-missing', 'The selected Obsidian vault is no longer registered. Ask the user to choose another one in the composer dropdown.')
    }
    if (!vault.exists) throw new ObsidianError('vault-folder-missing', `The selected vault folder does not exist: ${vault.path}`)
    return vault
  }

  /** Persist explicit cancellation so host defaults cannot reselect it. */
  const clear = async (sessionId) => {
    if (typeof sessionId !== 'string' || sessionId.length === 0) throw new ObsidianError('session-missing', 'A conversation id is required.')
    const operation = saveQueue.then(async () => {
      const next = { ...state.selected, [sessionId]: null }
      await saveState(settings.stateFile, { selected: next, activeNote: state.activeNote, enabled: state.enabled })
      state.selected = next
    })
    saveQueue = operation.then(() => undefined, () => undefined)
    await operation
    return { selectedId: null }
  }

  const vaultForPath = vaultPath => {
    if (typeof vaultPath !== 'string' || !vaultPath) return null
    const canonical = value => { try { const result = fs.realpathSync(value);return process.platform === 'win32' ? result.toLowerCase() : result } catch { return null } }
    const expected = canonical(vaultPath)
    return expected ? discover().vaults.find(item => item.exists && canonical(item.path) === expected) ?? null : null
  }

  /** The registry payload the browser dropdown reads. */
  const list = (sessionId, vaultPath) => {
    const data = discover()
    const storedId = typeof sessionId === 'string' ? state.selected[sessionId] : undefined
    const selected = selectedVault(sessionId)
    return {
      vaults: data.vaults.map(vault => ({
        id: vault.id,
        label: vault.label,
        path: vault.path,
        open: vault.open,
        exists: vault.exists,
      })),
      selectedId: selected?.id ?? null,
      choice: storedId === null ? 'cancelled' : typeof storedId === 'string' ? 'selected' : 'unset',
      enabled: state.enabled,
      hostVaultId: vaultForPath(vaultPath)?.id ?? null,
      stale: typeof storedId === 'string' && selected === null,
      cli: data.cli,
      registryFile: data.registryFile,
      registryFound: data.registryFound,
      warnings: data.warnings,
    }
  }

  /** Persist the conversation's vault choice, serialized with other saves. */
  const select = async (sessionId, vaultId) => {
    if (typeof sessionId !== 'string' || sessionId.length === 0) throw new ObsidianError('session-missing', 'A conversation id is required.')
    if (typeof vaultId !== 'string' || vaultId.length === 0) throw new ObsidianError('vault-id-missing', 'A vault id is required.')
    const vault = byId(vaultId)
    if (vault === null) throw new ObsidianError('vault-unknown', 'That Obsidian vault is not available.')
    if (!vault.exists) throw new ObsidianError('vault-folder-missing', `The vault folder does not exist: ${vault.path}`)
    const operation = saveQueue.then(async () => {
      const next = { ...state.selected }
      delete next[sessionId]
      next[sessionId] = vaultId
      const keys = Object.keys(next).filter(key => typeof next[key] === 'string')
      if (keys.length > MAX_SELECTIONS) {
        for (const key of keys.slice(0, keys.length - MAX_SELECTIONS)) delete next[key]
      }
      await saveState(settings.stateFile, { selected: next, activeNote: state.activeNote, enabled: state.enabled })
      // Publish in memory only after the file write succeeded, so a failed save
      // never leaves the agent on a vault the dropdown did not accept.
      state.selected = next
    })
    saveQueue = operation.then(() => undefined, () => undefined)
    await operation
    return { selectedId: vaultId }
  }

  /** Apply an Obsidian host default only while the conversation is untouched. */
  const autoSelect = async (sessionId, vaultPath) => {
    if (typeof sessionId !== 'string' || !sessionId) throw new ObsidianError('session-missing', 'A conversation id is required.')
    if (typeof vaultPath !== 'string' || !vaultPath) throw new ObsidianError('vault-unknown', 'The current Obsidian vault is unavailable.')
    const operation = saveQueue.then(async () => {
      if (!state.enabled || Object.hasOwn(state.selected, sessionId)) return list(sessionId)
      const vault = vaultForPath(vaultPath)
      if (!vault) throw new ObsidianError('vault-unknown', 'The current Obsidian vault is not registered or its folder is missing.')
      const next = { ...state.selected, [sessionId]: vault.id }
      const choices = Object.keys(next).filter(key => typeof next[key] === 'string')
      for (const key of choices.slice(0, Math.max(0, choices.length - MAX_SELECTIONS))) delete next[key]
      await saveState(settings.stateFile, { ...state, selected: next })
      state.selected = next
      return list(sessionId)
    })
    saveQueue = operation.then(() => undefined, () => undefined)
    return operation
  }

  /** Prompt context for an agent's next assembly, empty without an explicit choice. */
  const promptText = (sessionId) => {
    const vault = selectedVault(sessionId)
    if (vault === null) return ''
    return [
      `Obsidian vault for this conversation: "${vault.name}" at ${vault.path}.`,
      'Use the obsidian_file tool with vault-relative paths to read, list, search, create, or update files there. Run obsidian (app CLI) with bash and pass vault="' + vault.name + '" when it needs a target; run ob (Headless) with --path "' + vault.path + '".',
    ].join('\n')
  }

  /** @param {string} sessionId @param {string} relPath */
  const read = async (sessionId, relPath) => {
    const vault = requireVault(sessionId)
    const root = await fsp.realpath(vault.path)
    const relative = normalizeRelative(relPath)
    const extension = path.extname(relative).toLowerCase()
    if (!DOCUMENT_EXTENSIONS.includes(extension)) {
      throw new ObsidianError('unsupported-file', `Only ${DOCUMENT_EXTENSIONS.join(', ')} files can be read.`)
    }
    let absolute
    try {
      absolute = await resolveInside(root, relative)
    } catch (error) {
      if (error instanceof ObsidianError) throw error
      throw new ObsidianError('file-missing', `No such file in the vault: ${relative}`)
    }
    const { text, bytes, mtimeMs, truncated } = await readTextCapped(absolute, settings.maxReadBytes)
    return { vault: vault.name, path: relative, content: text, bytes, mtimeMs, truncated }
  }

  /** @param {string} sessionId @param {{path: string, content: string, mode?: string}} request */
  const write = async (sessionId, request) => {
    if (!settings.allowWrite) throw new ObsidianError('write-disabled', 'Writing is disabled by this plugin\'s `allowWrite: false` config.')
    const vault = requireVault(sessionId)
    const root = await fsp.realpath(vault.path)
    const relative = normalizeRelative(request?.path)
    const extension = path.extname(relative).toLowerCase()
    if (!DOCUMENT_EXTENSIONS.includes(extension)) {
      throw new ObsidianError('unsupported-file', `Only ${DOCUMENT_EXTENSIONS.join(', ')} files can be written.`)
    }
    if (typeof request?.content !== 'string') throw new ObsidianError('content-missing', '`content` must be a string.')
    const mode = request.mode ?? 'create'
    if (!['create', 'overwrite', 'append'].includes(mode)) throw new ObsidianError('mode-invalid', '`mode` must be create, overwrite, or append.')
    const bytes = Buffer.byteLength(request.content, 'utf8')
    if (bytes > settings.maxWriteBytes) throw new ObsidianError('file-too-large', `The content exceeds the ${settings.maxWriteBytes}-byte limit.`)
    const absolute = await resolveInside(root, relative, { forWrite: true })
    const exists = fs.existsSync(absolute)
    if (mode === 'create' && exists) throw new ObsidianError('file-exists', `The file already exists: ${relative}`)

    if (mode === 'append' && exists) {
      // Append at the end without a capped re-read: a large existing note keeps
      // every byte. Add a separating newline only when the file does not end
      // with one.
      const stat = await fsp.stat(absolute)
      if (stat.size + bytes > settings.maxWriteBytes) {
        throw new ObsidianError('file-too-large', `The file would exceed the ${settings.maxWriteBytes}-byte limit.`)
      }
      let prefix = ''
      if (stat.size > 0) {
        const handle = await fsp.open(absolute, 'r')
        try {
          const last = Buffer.alloc(1)
          await handle.read(last, 0, 1, stat.size - 1)
          if (last[0] !== 0x0a) prefix = '\n'
        } finally {
          await handle.close()
        }
      }
      await fsp.appendFile(absolute, prefix + request.content, 'utf8')
      const updated = await fsp.stat(absolute)
      return { vault: vault.name, path: relative, bytes: updated.size, created: false, mode }
    }

    const temporary = `${absolute}.${process.pid}.${Date.now().toString(36)}.tmp`
    await fsp.writeFile(temporary, request.content, 'utf8')
    await fsp.rename(temporary, absolute)
    return { vault: vault.name, path: relative, bytes, created: !exists, mode }
  }

  /** @param {string} sessionId @param {{folder?: string, limit?: number}} request */
  const listFiles = async (sessionId, request = {}) => {
    const vault = requireVault(sessionId)
    const root = await fsp.realpath(vault.path)
    const folder = typeof request.folder === 'string' && request.folder.trim().length > 0
      ? normalizeRelative(request.folder).replace(/\/+$/, '')
      : ''
    const limit = clampInt(request.limit, 1, 200, 200)
    const { files, truncated } = await walkVault(root, { extensions: ['.md', '.canvas', '.base'], maxFiles: 4000 })
    const filtered = folder.length === 0 ? files : files.filter(file => file === folder || file.startsWith(`${folder}/`))
    return {
      vault: vault.name,
      folder,
      total: filtered.length,
      truncated: truncated || filtered.length > limit,
      paths: filtered.slice(0, limit),
    }
  }

  /** @param {string} sessionId @param {{query?: string, folder?: string, limit?: number}} request */
  const search = async (sessionId, request = {}) => {
    const vault = requireVault(sessionId)
    const root = await fsp.realpath(vault.path)
    const query = typeof request.query === 'string' ? request.query.trim() : ''
    if (query.length === 0) throw new ObsidianError('query-missing', '`query` is required.')
    const folder = typeof request.folder === 'string' && request.folder.trim().length > 0
      ? normalizeRelative(request.folder).replace(/\/+$/, '')
      : ''
    const limit = clampInt(request.limit, 1, 100, 30)
    const { files, truncated: walkTruncated } = await walkVault(root, { extensions: SEARCHABLE_EXTENSIONS, maxFiles: 4000 })
    const matches = []
    let scanned = 0
    let skipped = 0
    let truncated = walkTruncated
    const needle = query.toLowerCase()
    for (const relative of files) {
      if (scanned >= 800) {
        truncated = true
        break
      }
      if (folder.length > 0 && relative !== folder && !relative.startsWith(`${folder}/`)) continue
      const absolute = path.join(root, relative)
      const stat = await fsp.stat(absolute).catch(() => null)
      if (stat === null) continue
      if (stat.size > 2 * 1024 * 1024) {
        skipped += 1
        truncated = true
        continue
      }
      scanned += 1
      let text
      try {
        text = (await readTextCapped(absolute, Math.min(stat.size, 2 * 1024 * 1024))).text
      } catch {
        skipped += 1
        truncated = true
        continue
      }
      const lines = text.split(/\r?\n/)
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index]
        if (!line.toLowerCase().includes(needle)) continue
        matches.push({ path: relative, line: index + 1, text: line.trim().slice(0, 240) })
        if (matches.length >= limit) {
          truncated = true
          break
        }
      }
      if (matches.length >= limit) break
    }
    return { vault: vault.name, query, scanned, skipped, truncated, matches }
  }

  const preferenceListeners = new Set()
  const notifyPreferences = () => {
    const value = { activeNote: state.activeNote, enabled: state.enabled }
    for (const listener of preferenceListeners) {
      try {
        listener(value)
      } catch {
        // A listener must not break a completed preference write.
      }
    }
  }

  /** The plugin's behavior preferences. */
  const getPreferences = () => ({ activeNote: state.activeNote, enabled: state.enabled })

  /** Subscribe to preference changes; returns an unsubscribe function. */
  const onPreferences = (listener) => {
    if (typeof listener !== 'function') return () => {}
    preferenceListeners.add(listener)
    return () => preferenceListeners.delete(listener)
  }

  /** Persist the active-note preference. */
  const setActiveNote = async (enabled) => {
    if (typeof enabled !== 'boolean') throw new ObsidianError('setting-invalid', '`activeNote` must be a boolean.')
    const operation = saveQueue.then(async () => {
      await saveState(settings.stateFile, { selected: state.selected, activeNote: enabled, enabled: state.enabled })
      state.activeNote = enabled
    })
    saveQueue = operation.then(() => undefined, () => undefined)
    await operation
    notifyPreferences()
    return getPreferences()
  }

  /** Persist the connector's master enable flag. */
  const setEnabled = async (enabled) => {
    if (typeof enabled !== 'boolean') throw new ObsidianError('setting-invalid', '`enabled` must be a boolean.')
    const operation = saveQueue.then(async () => {
      await saveState(settings.stateFile, { selected: state.selected, activeNote: state.activeNote, enabled })
      state.enabled = enabled
    })
    saveQueue = operation.then(() => undefined, () => undefined)
    await operation
    notifyPreferences()
    return getPreferences()
  }

  /** List folders of one vault for the settings page's path picker. */
  const listFolders = async (vaultId) => {
    const vault = byId(vaultId)
    if (vault === null) throw new ObsidianError('vault-unknown', 'That Obsidian vault is not available.')
    if (!vault.exists) throw new ObsidianError('vault-folder-missing', `The vault folder does not exist: ${vault.path}`)
    const root = await fsp.realpath(vault.path)
    const folders = []
    const queue = ['']
    while (queue.length > 0 && folders.length < 500) {
      const relDir = queue.shift()
      const absDir = relDir.length === 0 ? root : path.join(root, relDir)
      let entries
      try {
        entries = await fsp.readdir(absDir, { withFileTypes: true })
      } catch {
        continue
      }
      entries.sort((left, right) => left.name.localeCompare(right.name))
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue
        const relative = relDir.length === 0 ? entry.name : `${relDir}/${entry.name}`
        folders.push(relative)
        if (folders.length >= 500) break
        queue.push(relative)
      }
    }
    folders.sort((left, right) => left.localeCompare(right))
    return { vault: vault.name, folders }
  }

  /** Ask the running Obsidian app for its active file, as a vault-relative path. */
  const readActiveNote = async (vault) => {
    const executable = await resolveCommand(settings.cliPath)
    if (executable === null) return null
    const code = 'JSON.stringify({vault:app.workspace.getActiveFile()?.vault?.getName() ?? "", path:app.workspace.getActiveFile()?.path ?? ""})'
    let result
    try {
      result = await runCommand(executable, [`vault=${vault.name}`, 'eval', `code=${code}`], {
        cwd: vault.path,
        timeoutMs: 2500,
        maxBytes: 64 * 1024,
      })
    } catch {
      return null
    }
    if (!result.ok) return null
    const line = result.stdout.trim().split(/\r?\n/).filter(Boolean).pop() ?? ''
    const jsonText = line.startsWith('=> ') ? line.slice(3) : line
    let parsed
    try {
      parsed = JSON.parse(jsonText)
    } catch {
      return null
    }
    if (!parsed || parsed.vault !== vault.name || typeof parsed.path !== 'string' || parsed.path.length === 0) return null
    const filePath = parsed.path.replace(/^file:/, '')
    const relative = path.relative(vault.path, filePath).replace(/\\/g, '/')
    if (relative.length === 0 || relative.startsWith('..') || path.isAbsolute(relative)) return null
    if (relative.split('/').some(part => part.startsWith('.'))) return null
    return relative
  }

  return {
    settings,
    stateFile: settings.stateFile,
    list,
    select,
    autoSelect,
    settleSelections: () => saveQueue,
    clear,
    selectedVault,
    requireVault,
    promptText,
    read,
    write,
    listFiles,
    search,
    getPreferences,
    onPreferences,
    setActiveNote,
    setEnabled,
    listFolders,
    readActiveNote,
    refresh() {
      cache = null
    },
  }
}
