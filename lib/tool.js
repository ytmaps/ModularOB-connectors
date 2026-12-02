/**
 * The one model-facing vault tool.
 *
 * The Obsidian connector is a skill pack: the Markdown, Canvas, and Bases
 * skills describe file formats, and the CLI and Headless skills use `bash`.
 * This tool closes the one gap a sandboxed shell leaves — writing files in a
 * vault outside the conversation workspace — and gives the agent a bounded way
 * to read, list, and search the selected vault.
 */

import { ObsidianError } from './obsidian.js'

const OUTPUT_SCHEMA = { type: 'object', additionalProperties: true }

/** @param {string} text */
function textBlock(text) {
  return [{ type: 'text', text }]
}

/**
 * Register `obsidian_file`.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {ReturnType<import('./obsidian.js').createObsidianService>} obsidian
 * @returns {() => void} disposer.
 */
export function registerObsidianFileTool(ctx, obsidian) {
  return ctx.tools.register({
    name: 'obsidian_file',
    description: 'Read, list, search, create, append, or overwrite text files in the Obsidian vault selected for this conversation. Paths are vault-relative. Use the loaded Obsidian skills for Markdown, Canvas, and Bases formats; use bash for obsidian and ob CLI commands. Reading another vault requires the user to switch the vault in the composer dropdown.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['read', 'write', 'list', 'search'],
          description: 'read returns one file; write creates or updates one file; list returns document paths; search finds matching lines in notes.',
        },
        path: {
          type: 'string',
          description: 'Vault-relative file path, such as "Projects/Plan.md" (read and write).',
        },
        content: {
          type: 'string',
          description: 'Complete text to write (write only).',
        },
        mode: {
          type: 'string',
          enum: ['create', 'overwrite', 'append'],
          description: 'Write behavior, default create. create fails when the file exists; append adds a line to the existing file.',
        },
        folder: {
          type: 'string',
          description: 'Vault-relative folder limiting list or search.',
        },
        query: {
          type: 'string',
          description: 'Literal case-insensitive text to find (search only).',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 200,
          description: 'Maximum rows: list defaults to 200, search defaults to 30 and caps at 100.',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render(args, value) {
        if (args?.action === 'read') {
          const lines = [`# ${value.path} (${value.bytes} bytes)${value.truncated ? ' — content truncated; use the read tool with an offset to continue' : ''}`, '', value.content ?? '']
          return textBlock(lines.join('\n'))
        }
        if (args?.action === 'write') {
          return textBlock(`${value.created ? 'Created' : 'Updated'} ${value.path} in "${value.vault}" (${value.bytes} bytes).`)
        }
        if (args?.action === 'list') {
          const lines = [`Documents in "${value.vault}"${value.folder ? ` under ${value.folder}` : ''}: ${value.total}${value.truncated ? '+' : ''}`]
          for (const file of value.paths ?? []) lines.push(`- ${file}`)
          return textBlock(lines.join('\n'))
        }
        const lines = [`Matches in "${value.vault}": ${(value.matches ?? []).length}${value.truncated ? '+' : ''} from ${value.scanned} notes${value.skipped > 0 ? `; skipped ${value.skipped} unreadable or oversized` : ''}`]
        for (const match of value.matches ?? []) lines.push(`- ${match.path}:${match.line}: ${match.text}`)
        if ((value.matches ?? []).length === 0) lines.push('No matches.')
        return textBlock(lines.join('\n'))
      },
    },
    presentCall(args) {
      const action = args?.action
      if (action === 'read') return { card: 'generic', title: `Read ${args?.path ?? 'vault file'}`, kind: 'read', rawInput: { action, path: args?.path } }
      if (action === 'write') return {
        card: 'generic',
        title: `${args?.mode === 'append' ? 'Append to' : args?.mode === 'overwrite' ? 'Overwrite' : 'Create'} ${args?.path ?? 'vault file'}`,
        kind: 'edit',
        rawInput: { action, path: args?.path, mode: args?.mode ?? 'create' },
      }
      if (action === 'list') return { card: 'generic', title: 'List Obsidian documents', kind: 'search', rawInput: { action, folder: args?.folder } }
      return { card: 'generic', title: `Search Obsidian: ${args?.query ?? ''}`, kind: 'search', rawInput: { action, query: args?.query, folder: args?.folder } }
    },
    async execute(args, exec) {
      const action = args?.action
      const sessionId = exec?.agent?.id
      if (typeof sessionId !== 'string' || sessionId.length === 0) {
        throw new ObsidianError('no-session', 'obsidian_file requires an owning conversation.')
      }
      if (action === 'read') {
        if (typeof args?.path !== 'string') throw new ObsidianError('path-empty', '`path` is required for read.')
        return obsidian.read(sessionId, args.path)
      }
      if (action === 'write') {
        if (typeof args?.path !== 'string') throw new ObsidianError('path-empty', '`path` is required for write.')
        if (typeof args?.content !== 'string') throw new ObsidianError('content-missing', '`content` is required for write.')
        return obsidian.write(sessionId, { path: args.path, content: args.content, mode: args.mode })
      }
      if (action === 'list') return obsidian.listFiles(sessionId, { folder: args?.folder, limit: args?.limit })
      if (action === 'search') return obsidian.search(sessionId, { query: args?.query, folder: args?.folder, limit: args?.limit })
      throw new ObsidianError('action-invalid', '`action` must be read, write, list, or search.')
    },
  })
}
