/**
 * Register the Obsidian connector skills.
 *
 * The skill files come from obsidianmd/obsidian-skills (MIT); see
 * `skills/LICENSE`. Each skill's directory is its resource base, so the model
 * can resolve the `references/...` links the skill text uses.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SKILLS_DIR = fileURLToPath(new URL('../skills/', import.meta.url))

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

/**
 * Register every bundled skill into the skill registry.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host plugin context.
 * @returns {() => void} disposer for every registration.
 */
export function registerSkills(ctx) {
  const skills = ctx.get('skills')
  if (skills === undefined || typeof skills.register !== 'function') {
    ctx.logger?.warn?.('obsidian-connector: no skill registry; connector skills were not registered')
    return () => {}
  }
  const disposers = []
  let entries
  try {
    entries = fs.readdirSync(SKILLS_DIR, { withFileTypes: true })
  } catch (error) {
    ctx.logger?.warn?.(`obsidian-connector: could not read ${SKILLS_DIR}: ${error instanceof Error ? error.message : String(error)}`)
    return () => {}
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const directory = path.join(SKILLS_DIR, entry.name)
    const file = path.join(directory, 'SKILL.md')
    if (!fs.existsSync(file)) continue
    try {
      const parsed = parseSkill(fs.readFileSync(file, 'utf8'))
      const name = parsed.name.length > 0 ? parsed.name : entry.name
      const description = parsed.description.length > 0 ? parsed.description : `Obsidian connector skill: ${name}.`
      disposers.push(skills.register({
        name,
        description,
        content: parsed.content,
        source: 'bundled',
        resourceBase: { kind: 'directory', path: directory },
      }))
    } catch (error) {
      ctx.logger?.warn?.(`obsidian-connector: skipped skill ${entry.name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return () => {
    for (const dispose of disposers.reverse()) dispose()
  }
}
