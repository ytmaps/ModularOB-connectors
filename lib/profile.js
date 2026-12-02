/**
 * The user-editable vault profile prompt.
 *
 * The bundled `profile/FLOWTEXT.md` is the exact FlowText vault profile the
 * plugin ships with. A conversation with a selected vault receives it verbatim
 * as a system-prompt section. The Plugins settings page edits an override copy
 * stored outside the package; the bundled file is never modified.
 */

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseProfile, serializeProfile, validateModel } from './profile-model.js'

const BUNDLED_PROFILE = fileURLToPath(new URL('../profile/VAULT.md', import.meta.url))
const MAX_CHARS = 64_000

/** A profile read/write failure with a stable code. */
export class ProfileError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'ProfileError'
    this.code = code
  }
}

function defaultOverrideFile() {
  const home = process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh')
  return path.join(home, 'obsidian-connector', 'profile.md')
}

/**
 * Load the bundled profile and the user's override.
 * @param {{file?: string, defaultFile?: string}} [options] - test overrides.
 */
export function createProfileStore(options = {}) {
  const bundledFile = options.defaultFile ?? BUNDLED_PROFILE
  const overrideFile = options.file ?? defaultOverrideFile()
  let bundledText
  try {
    bundledText = fs.readFileSync(bundledFile, 'utf8')
  } catch (error) {
    throw new ProfileError('profile-default-missing', `The bundled vault profile is missing: ${bundledFile}`)
  }
  let overrideText = null
  let warning = null
  try {
    overrideText = fs.readFileSync(overrideFile, 'utf8')
  } catch (error) {
    if (error === null || typeof error !== 'object' || error.code !== 'ENOENT') {
      warning = `Could not read the saved vault profile; using the bundled default: ${error instanceof Error ? error.message : String(error)}`
    }
  }
  let text = overrideText ?? bundledText
  let source = overrideText === null ? 'default' : 'custom'

  const snapshot = () => ({
    text,
    source,
    charCount: text.length,
    maxChars: MAX_CHARS,
    path: overrideFile,
    ...(warning === null ? {} : { warning }),
  })

  return {
    get file() {
      return overrideFile
    },
    /** The current prompt text. */
    text() {
      return text
    },
    /** The settings-page payload. */
    describe: snapshot,
    /** Parse the current text into the editable model. */
    model() {
      const parsed = parseProfile(text)
      return {
        ...snapshot(),
        model: parsed.model,
        warnings: [
          ...(warning === null ? [] : [warning]),
          ...parsed.warnings,
        ],
        error: parsed.error,
      }
    },
    /** Validate a model without saving it. */
    validate(model) {
      return validateModel(model)
    },
    /** Serialize and save a structured model. */
    async saveModel(model) {
      const errors = validateModel(model)
      if (errors.length > 0) {
        const error = new ProfileError('profile-invalid', errors.join(' '))
        error.errors = errors
        throw error
      }
      await this.set(serializeProfile(model))
      return this.model()
    },
    /**
     * Save an edited profile. The bundled file stays untouched.
     * @param {string} next
     */
    async set(next) {
      if (typeof next !== 'string') throw new ProfileError('profile-invalid', 'The vault profile must be text.')
      if (next.length > MAX_CHARS) throw new ProfileError('profile-too-long', `The vault profile exceeds ${MAX_CHARS} characters.`)
      await fsp.mkdir(path.dirname(overrideFile), { recursive: true })
      const temporary = `${overrideFile}.${process.pid}.${Date.now().toString(36)}.tmp`
      await fsp.writeFile(temporary, next, { encoding: 'utf8', mode: 0o600 })
      await fsp.rename(temporary, overrideFile)
      text = next
      source = 'custom'
      warning = null
      return snapshot()
    },
    /** Drop the override and return to the bundled profile. */
    async reset() {
      await fsp.rm(overrideFile, { force: true })
      text = bundledText
      source = 'default'
      warning = null
      return snapshot()
    },
  }
}
