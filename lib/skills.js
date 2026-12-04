/**
 * Bundled Obsidian connector skills and their enable/disable state.
 *
 * The skill files come from obsidianmd/obsidian-skills (MIT); see
 * `skills/LICENSE`. Each skill's directory is its resource base, so the model
 * can resolve the `references/...` links the skill text uses.
 *
 * The manager owns the live registrations: toggling a skill disposes or
 * registers it immediately, and the disabled set is persisted so a plugin
 * reload keeps the choice.
 */

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SKILLS_DIR = fileURLToPath(new URL('../skills/', import.meta.url))
const STATE_VERSION = 1
const SKILLS_STATE_FILE = 'skills.json'

/** @param {string} text */
function parseSkill(text) {
  const source = text.replace(/^\uFEFF/, '')
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/.exec(source)
  if (match === null) return { name: '', description: '', content: source.trim() }
  const frontmatter = match[1]
  const field = (key) => {
    const found = new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(frontmatter)
    if (found === null) return ''
    let value = found[1].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    return value
  }
  return {
    name: field('name'),
    description: field('description'),
    content: source.slice(match[0].length).trim(),
  }
}

/** @param {string} skillsDir */
function loadBundledSkills(skillsDir = SKILLS_DIR) {
  const entries = fs.readdirSync(skillsDir, { withFileTypes: true })
  const skills = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const directory = path.join(skillsDir, entry.name)
    const file = path.join(directory, 'SKILL.md')
    if (!fs.existsSync(file)) continue
    const parsed = parseSkill(fs.readFileSync(file, 'utf8'))
    const name = parsed.name.length > 0 ? parsed.name : entry.name
    skills.push({
      name,
      description: parsed.description.length > 0 ? parsed.description : `Obsidian connector skill: ${name}.`,
      content: parsed.content,
      directory,
    })
  }
  skills.sort((left, right) => left.name.localeCompare(right.name))
  return skills
}

/** The default per-profile state file. */
export function defaultSkillsStateFile() {
  const home = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim().length > 0
    ? process.env.DSH_HOME.trim()
    : path.join(os.homedir(), '.dsh')
  return path.join(home, 'obsidian-connector', SKILLS_STATE_FILE)
}

/** @param {string} file @param {{warn?: (message: string) => void}} [logger] */
function loadState(file, logger) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || parsed.version !== STATE_VERSION || !Array.isArray(parsed.disabled)) {
      logger?.warn?.(`obsidian-connector: invalid ${file}; all connector skills are enabled.`)
      return { disabled: new Set() }
    }
    return { disabled: new Set(parsed.disabled.filter(name => typeof name === 'string' && name.length > 0)) }
  } catch (error) {
    if (error !== null && typeof error === 'object' && error.code === 'ENOENT') return { disabled: new Set() }
    logger?.warn?.(`obsidian-connector: could not read ${file}: ${error instanceof Error ? error.message : String(error)}`)
    return { disabled: new Set() }
  }
}

/** @param {string} file @param {Set<string>} disabled */
async function saveState(file, disabled) {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}.tmp`
  await fsp.writeFile(temporary, `${JSON.stringify({ version: STATE_VERSION, disabled: [...disabled].sort() }, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  })
  await fsp.rename(temporary, file)
}

/** A skill manager error with a stable machine-readable code. */
export class SkillError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message)
    this.name = 'SkillError'
    this.code = code
  }
}

/**
 * Create the connector's skill manager.
 *
 * `attach` registers every enabled skill into the supplied DSH context. Calls
 * to `setEnabled` are serialized, so rapid toggles cannot interleave writes.
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{stateFile?: string, skillsDir?: string}} [options]
 */
export function createSkillManager(ctx, options = {}) {
  const stateFile = typeof options.stateFile === 'string' && options.stateFile.length > 0
    ? options.stateFile
    : defaultSkillsStateFile()
  const definitions = loadBundledSkills(options.skillsDir)
  const byName = new Map(definitions.map(skill => [skill.name, skill]))
  const state = loadState(stateFile, ctx.logger)
  const disposers = new Map()
  let registry = null
  let attached = false
  let suspended = false
  let queue = Promise.resolve()

  const list = () => ({
    skills: definitions.map(skill => ({
      name: skill.name,
      description: skill.description,
      enabled: !state.disabled.has(skill.name),
      source: 'bundled',
    })),
    total: definitions.length,
    enabledCount: definitions.filter(skill => !state.disabled.has(skill.name)).length,
  })

  const register = (skill) => {
    if (registry === null || typeof registry.register !== 'function') {
      throw new SkillError('skills-unavailable', 'The DSH skill registry is not available.')
    }
    return registry.register({
      name: skill.name,
      description: skill.description,
      content: skill.content,
      source: 'bundled',
      resourceBase: { kind: 'directory', path: skill.directory },
    })
  }

  /** Register enabled skills into the supplied context. Idempotent. */
  const attach = (skillCtx = ctx) => {
    if (attached || suspended) return
    const service = skillCtx !== null && typeof skillCtx === 'object' && typeof skillCtx.get === 'function'
      ? skillCtx.get('skills')
      : undefined
    if (service === undefined || service === null || typeof service.register !== 'function') {
      ctx.logger?.warn?.('obsidian-connector: no skill registry; connector skills were not registered')
      return
    }
    registry = service
    for (const skill of definitions) {
      if (state.disabled.has(skill.name)) continue
      try {
        disposers.set(skill.name, register(skill))
      } catch (error) {
        ctx.logger?.warn?.(`obsidian-connector: could not register ${skill.name}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    attached = true
  }

  const setEnabledUnlocked = async (name, enabled) => {
    const skill = byName.get(name)
    if (skill === undefined) throw new SkillError('skill-unknown', `Unknown connector skill: ${String(name)}.`)
    if (typeof enabled !== 'boolean') throw new SkillError('skill-invalid', '`enabled` must be a boolean.')
    const currentlyEnabled = !state.disabled.has(name)
    if (currentlyEnabled === enabled) return list()
    if (enabled) {
      if (suspended) {
        const next = new Set(state.disabled)
        next.delete(name)
        await saveState(stateFile, next)
        state.disabled = next
        return list()
      }
      if (registry === null) attach()
      if (registry === null) throw new SkillError('skills-unavailable', 'The DSH skill registry is not available.')
      if (disposers.has(name)) {
        disposers.get(name)()
        disposers.delete(name)
      }
      const dispose = register(skill)
      const next = new Set(state.disabled)
      next.delete(name)
      try {
        await saveState(stateFile, next)
      } catch (error) {
        dispose()
        throw error
      }
      disposers.set(name, dispose)
      state.disabled = next
      return list()
    }
    const dispose = disposers.get(name)
    if (dispose !== undefined) {
      dispose()
      disposers.delete(name)
    }
    const next = new Set(state.disabled)
    next.add(name)
    try {
      await saveState(stateFile, next)
    } catch (error) {
      // Put the registration back so memory matches the still-saved state.
      if (registry !== null) {
        try {
          disposers.set(name, register(skill))
        } catch {
          // The next attach/reload retries.
        }
      }
      throw error
    }
    state.disabled = next
    return list()
  }

  const setEnabled = (name, enabled) => {
    const operation = queue.then(() => setEnabledUnlocked(name, enabled))
    queue = operation.then(() => undefined, () => undefined)
    return operation
  }

  /** Stop or resume all registrations without changing individual states. */
  const setSuspended = (value) => {
    if (typeof value !== 'boolean') throw new SkillError('skill-invalid', '`suspended` must be a boolean.')
    if (value === suspended) return
    suspended = value
    if (suspended) {
      for (const disposeSkill of disposers.values()) disposeSkill()
      disposers.clear()
      attached = false
    } else {
      attached = false
      attach(ctx)
    }
  }

  const dispose = () => {
    for (const disposeSkill of disposers.values()) disposeSkill()
    disposers.clear()
    attached = false
    registry = null
  }

  return {
    stateFile,
    list,
    attach,
    setEnabled,
    setSuspended,
    dispose,
  }
}
