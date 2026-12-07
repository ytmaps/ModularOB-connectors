/**
 * Host half of the Obsidian connector.
 *
 * It discovers Obsidian vaults, stores the vault each conversation selects,
 * registers the official connector skills, and exposes the one vault file tool
 * plus the composer picker's authenticated API.
 */

import path from 'node:path'
import { createAppearanceStore, registerAppearanceEvents, bootstrapStyle } from './lib/appearance.js'
import { registerVaultApi } from './lib/api.js'
import { createObsidianService } from './lib/obsidian.js'
import { createProfileStore } from './lib/profile.js'
import { createSkillManager } from './lib/skills.js'
import { createUpdater } from './lib/update.js'
import pnpmPolicy from './lib/pnpm-policy.cjs'
import { registerStylesheet } from './lib/styles.js'
import { registerObsidianFileTool } from './lib/tool.js'

/** Bundle row id. */
export const name = 'modularob-connectors'

/** The vault file tool is the connector's model-facing surface. */
export const inject = ['tools']

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {unknown} config
 */
export function apply(ctx, config) {
  const obsidian = createObsidianService(config)
  ctx.inject(['webServer'], webCtx => {
    webCtx.effect(() => registerStylesheet(webCtx), 'modularob-connectors: stylesheet')
  })
  const profile = createProfileStore()
  const profileContext = ctx.get('profileContext')
  if (profileContext?.dir) {
    try { pnpmPolicy.ensureProfilePolicy(profileContext.dir) }
    catch (error) { ctx.logger?.warn?.(`modularob-connectors: could not save pnpm release-age exemption: ${error.message}`) }
  }
  // Never share appearance implicitly between Desktop and Web profiles.
  const appearance = profileContext?.dir ? createAppearanceStore({
    file: path.join(profileContext.dir, 'modularob-connectors', 'appearance.json'),
    profile: profileContext.name, enabled: () => obsidian.getPreferences().enabled,
  }) : null
  ctx.on('webserver/index-inject', table => {
    if (!appearance || !obsidian.getPreferences().enabled) return
    const text = bootstrapStyle(appearance.snapshot().appearance)
    if (text) table.push({ kind: 'style', text })
  })
  const skillManager = createSkillManager(ctx, {
    stateFile: path.join(path.dirname(obsidian.stateFile), 'skills.json'),
  })
  const updater = createUpdater({
    getPluginManager: () => ctx.get('pluginManager'),
    stateDir: path.dirname(obsidian.stateFile),
    profileDir: profileContext?.dir,
    logger: ctx.logger,
    extraStateFiles: appearance ? { 'appearance.json': appearance.file } : {},
  })
  // Active-note snapshots, refreshed once at the start of each turn.
  const activeNotes = new Map()
  let toolDispose = null

  const syncTool = () => {
    const enabled = obsidian.getPreferences().enabled
    if (enabled && toolDispose === null) {
      try {
        toolDispose = registerObsidianFileTool(ctx, obsidian)
      } catch (error) {
        ctx.logger?.warn?.(`modularob-connectors: could not register the vault file tool: ${error instanceof Error ? error.message : String(error)}`)
      }
    } else if (!enabled && toolDispose !== null) {
      toolDispose()
      toolDispose = null
    }
  }
  syncTool()
  ctx.effect(() => () => {
    if (toolDispose !== null) {
      toolDispose()
      toolDispose = null
    }
  }, 'modularob-connectors: vault file tool')

  ctx.inject(['skills'], (skillCtx) => {
    if (obsidian.getPreferences().enabled) skillManager.attach(skillCtx)
    else skillManager.setSuspended(true)
    ctx.effect(() => () => skillManager.dispose(), 'modularob-connectors: skills')
  })

  ctx.effect(() => obsidian.onPreferences(() => {
    syncTool()
    appearance?.notify()
    skillManager.setSuspended(!obsidian.getPreferences().enabled)
  }), 'modularob-connectors: master switch')

  ctx.inject(['systemPrompt'], (promptCtx) => {
    promptCtx.effect(() => promptCtx.systemPrompt.context({
      name: 'obsidian-vault',
      order: 60,
      // Vault names and paths are literal data, never prompt templates.
      interpolate: false,
      // Empty when the conversation has no explicit vault choice, so sessions
      // that never use Obsidian stay untouched.
      text: (context) => {
        if (!obsidian.getPreferences().enabled) return ''
        const sessionId = context?.agent?.id ?? context?.scope?.id
        const base = obsidian.promptText(sessionId)
        if (base.length === 0) return ''
        if (!obsidian.getPreferences().activeNote) return base
        const active = activeNotes.get(sessionId)
        return typeof active?.path === 'string' && active.path.length > 0
          ? `${base}\nCurrent Obsidian active note: ${active.path}`
          : base
      },
    }), 'modularob-connectors: vault context')

    // The bundled flowtext profile, injected only for a conversation that has
    // selected a vault. A section with an empty text is dropped by assembly, so
    // sessions without a vault pay nothing.
    promptCtx.effect(() => promptCtx.systemPrompt.section({
      name: 'obsidian-vault-profile',
      order: 70,
      interpolate: false,
      text: (context) => {
        if (!obsidian.getPreferences().enabled) return ''
        const sessionId = context?.agent?.id ?? context?.scope?.id
        return obsidian.selectedVault(sessionId) === null ? '' : profile.text()
      },
    }), 'modularob-connectors: vault profile')
  })

  // Read the running app's active note once at the start of each turn. The
  // prompt context above only reads this cache, so assembly stays synchronous.
  ctx.on('agent/pre-step', async (payload, next) => {
    await obsidian.settleSelections()
    if (!obsidian.getPreferences().enabled) return next()
    const sessionId = payload?.agent?.id
    const vault = obsidian.selectedVault(sessionId)
    if (vault === null || !obsidian.getPreferences().activeNote) return next()
    const cached = activeNotes.get(sessionId)
    const failedRecently = cached?.path === null && Date.now() - cached.at < 30_000
    if (!failedRecently && (payload.step <= 1 || cached === undefined || cached.vaultId !== vault.id)) {
      try {
        activeNotes.set(sessionId, { path: await obsidian.readActiveNote(vault), vaultId: vault.id, at: Date.now() })
      } catch {
        activeNotes.set(sessionId, { path: null, vaultId: vault.id, at: Date.now() })
      }
    }
    return next()
  })

  ctx.inject(['webServer', 'connection'], (webCtx) => {
    webCtx.effect(
      () => registerVaultApi(webCtx, obsidian, { connection: webCtx.connection, profile, skills: skillManager, updater, appearance }),
      'modularob-connectors: vault api',
    )
    if (appearance) webCtx.effect(() => registerAppearanceEvents(webCtx, webCtx.connection, appearance), 'modularob-connectors: appearance events')
  })
}
