/**
 * Small subprocess helper for the one CLI call the connector makes: asking the
 * running Obsidian app for its active file.
 *
 * Arguments are passed literally (no shell), output and runtime are bounded,
 * and a missing executable resolves to null instead of throwing.
 */

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Run one executable with literal arguments.
 * @param {string} command
 * @param {string[]} args
 * @param {{cwd?: string, timeoutMs?: number, maxBytes?: number}} [options]
 * @returns {Promise<{ok: boolean, code: number | null, stdout: string, stderr: string, timedOut: boolean}>}
 */
export function runCommand(command, args, options = {}) {
  const { cwd, timeoutMs = 10_000, maxBytes = 256 * 1024 } = options
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch (error) {
      reject(error)
      return
    }
    const out = []
    const err = []
    let outBytes = 0
    let errBytes = 0
    let timedOut = false
    let settled = false
    let timer = null

    const stop = () => {
      try {
        child.kill('SIGTERM')
      } catch {
        // Already gone.
      }
      const force = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
          // Already gone.
        }
      }, 1200)
      force.unref?.()
    }

    const consume = (chunk, target, kind) => {
      if (settled) return
      const remaining = maxBytes - (kind === 'out' ? outBytes : errBytes)
      if (remaining <= 0) {
        stop()
        return
      }
      const buffer = Buffer.from(chunk)
      const slice = buffer.length > remaining ? buffer.subarray(0, remaining) : buffer
      if (buffer.length > remaining) stop()
      target.push(slice)
      if (kind === 'out') outBytes += slice.length
      else errBytes += slice.length
    }

    child.stdout?.on('data', chunk => consume(chunk, out, 'out'))
    child.stderr?.on('data', chunk => consume(chunk, err, 'err'))
    child.on('error', (error) => {
      if (settled) return
      settled = true
      if (timer !== null) clearTimeout(timer)
      reject(error)
    })
    timer = setTimeout(() => {
      timedOut = true
      stop()
    }, timeoutMs)
    timer.unref?.()
    child.on('close', (code) => {
      if (settled) return
      settled = true
      if (timer !== null) clearTimeout(timer)
      resolve({
        ok: !timedOut && code === 0,
        code,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
        timedOut,
      })
    })
  })
}

/**
 * Find an executable on PATH or in common per-user bin directories.
 * @param {string} command
 * @param {string} [home]
 * @returns {Promise<string | null>}
 */
export async function resolveCommand(command, home = os.homedir()) {
  const name = typeof command === 'string' ? command.trim() : ''
  if (name.length === 0) return null
  if (name.includes('/') || name.includes('\\')) {
    try {
      fs.accessSync(name, fs.constants.X_OK)
      return name
    } catch {
      return null
    }
  }
  try {
    const found = await runCommand(process.platform === 'win32' ? 'where' : 'which', [name], {
      timeoutMs: 5_000,
      maxBytes: 8 * 1024,
    })
    if (found.ok) {
      const first = found.stdout.split(/\r?\n/).map(line => line.trim()).find(Boolean)
      if (first !== undefined) return first
    }
  } catch {
    // Fall through to the candidate directories.
  }
  const candidates = [
    '/usr/local/bin',
    '/opt/homebrew/bin',
    '/usr/bin',
    '/bin',
    path.join(home, '.local', 'bin'),
    path.join(home, 'bin'),
  ].map(directory => path.join(directory, name))
  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
      return candidate
    } catch {
      // Try the next one.
    }
  }
  return null
}
