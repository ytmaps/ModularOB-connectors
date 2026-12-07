/** Update this profile from the official npm latest channel. */
import fsp from 'node:fs/promises'
import path from 'node:path'
import pnpmPolicy from './pnpm-policy.cjs'

export const PACKAGE_NAME = 'modularob-connectors'
export const NPM_REGISTRY = 'https://registry.npmjs.org/'
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u

export class UpdateError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'UpdateError'
    this.code = code
  }
}

function parseVersion(value) {
  if (typeof value !== 'string') return null
  const match = SEMVER.exec(value)
  if (!match || match[4]?.split('.').some(part => /^0\d+$/u.test(part))) return null
  return { core: match.slice(1, 4).map(BigInt), pre: match[4]?.split('.') ?? [] }
}

/** SemVer comparison, including prereleases; build metadata does not affect order. */
export function compareVersions(left, right) {
  const a = parseVersion(left), b = parseVersion(right)
  if (!a || !b) throw new UpdateError('update-invalid-version', `Invalid version: ${left} or ${right}`)
  for (let i = 0; i < 3; i++) {
    if (a.core[i] !== b.core[i]) return a.core[i] > b.core[i] ? 1 : -1
  }
  if (!a.pre.length || !b.pre.length) return Number(!a.pre.length) - Number(!b.pre.length)
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i], y = b.pre[i]
    if (x === y) continue
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1
    const nx = /^\d+$/u.test(x), ny = /^\d+$/u.test(y)
    if (nx && ny) return BigInt(x) > BigInt(y) ? 1 : -1
    if (nx !== ny) return nx ? -1 : 1
    return x > y ? 1 : -1
  }
  return 0
}

async function latestManifest(fetchImpl) {
  let response
  try {
    response = await fetchImpl(`${NPM_REGISTRY}${PACKAGE_NAME}/latest`, {
      headers: { accept: 'application/json', 'cache-control': 'no-cache' },
      cache: 'no-store', signal: AbortSignal.timeout(8000),
    })
  } catch (error) {
    throw new UpdateError('update-network', `Could not reach npm official: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!response?.ok) throw new UpdateError('update-network', `npm official returned ${response?.status ?? 'no response'}.`)
  let manifest
  try { manifest = await response.json() }
  catch { throw new UpdateError('update-network', 'npm official returned invalid JSON.') }
  if (manifest?.name !== PACKAGE_NAME || !parseVersion(manifest.version) || parseVersion(manifest.version).pre.length) {
    throw new UpdateError('update-invalid-version', 'npm latest must name this package at a valid stable version.')
  }
  if (!manifest.dsh?.bundle || manifest.deprecated) {
    throw new UpdateError('update-invalid-package', 'npm latest is deprecated or does not declare a DSH bundle.')
  }
  return manifest
}

/** Copy the personal state files before an update. */
async function backupState(stateDir, logger, extraStateFiles = {}) {
  const backupDir = path.join(stateDir, 'backups', `update-${Date.now()}`)
  try {
    await fsp.mkdir(backupDir, { recursive: true })
    for (const [name, source] of [
      ...['profile.md', 'state.json', 'skills.json'].map(name => [name, path.join(stateDir, name)]),
      ...Object.entries(extraStateFiles),
    ]) {
      try {
        await fsp.copyFile(source, path.join(backupDir, name))
      } catch (error) {
        if (error === null || typeof error !== 'object' || error.code !== 'ENOENT') throw error
      }
    }
    return backupDir
  } catch (error) {
    logger?.warn?.(`modularob-connectors: could not back up settings before update: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}

/** The host owns compatibility checks, profile locking, installation and rollback. */
export function createUpdater({ getPluginManager, stateDir, profileDir, logger, extraStateFiles = {}, fetchImpl = globalThis.fetch }) {
  const manager = () => {
    try { return getPluginManager?.() } catch { return undefined }
  }
  const installedBundle = async () => {
    const host = manager()
    if (typeof host?.listBundles !== 'function') throw new UpdateError('update-unavailable', 'The DSH plugin manager is not available.')
    const bundles = await host.listBundles()
    return Array.isArray(bundles) ? bundles.find(bundle => bundle.name === PACKAGE_NAME) : undefined
  }

  const check = async () => {
    let bundle
    try { bundle = await installedBundle() }
    catch (error) { return { supported: false, reason: error.message } }
    if (!bundle?.installed || bundle.update !== 'registry') {
      return { supported: false, reason: 'Install the connector from npm in this profile to use npm updates.' }
    }
    if (!parseVersion(bundle.version)) return { supported: false, reason: 'The installed bundle has no valid version.' }
    const manifest = await latestManifest(fetchImpl)
    const info = {
      supported: true, mode: 'registry', registry: NPM_REGISTRY,
      currentVersion: bundle.version, latestVersion: manifest.version,
      updateAvailable: compareVersions(manifest.version, bundle.version) > 0,
    }
    if (info.updateAvailable) {
      const host = manager()
      if (typeof host?.listVersions !== 'function') throw new UpdateError('update-unavailable', 'The DSH plugin manager cannot check version compatibility.')
      const listing = await host.listVersions(PACKAGE_NAME, { registry: NPM_REGISTRY })
      if (listing?.status !== 'listed' || listing.registry !== NPM_REGISTRY || !Array.isArray(listing.versions)) {
        throw new UpdateError('update-registry', listing?.reason ?? 'Cannot verify npm latest through the official registry.')
      }
      const target = listing.versions.find(item => item.version === manifest.version)
      if (!target || target.bundle !== true || target.incompatible || target.deprecated) {
        throw new UpdateError('update-incompatible', 'npm latest is unavailable or incompatible with this DSH version.')
      }
    }
    return info
  }

  let applying = false
  const apply = async (expectedVersion) => {
    if (applying) throw new UpdateError('update-pending', 'An update is already in progress.')
    if (!parseVersion(expectedVersion)) throw new UpdateError('update-invalid-version', 'Check and confirm the target version before updating.')
    applying = true
    try {
      const info = await check()
      if (!info.supported) throw new UpdateError('update-unsupported', info.reason)
      if (info.latestVersion !== expectedVersion) throw new UpdateError('update-target-changed', 'npm latest changed. Check and confirm the new version before updating.')
      if (!info.updateAvailable) throw new UpdateError('update-current', `Already at ${info.currentVersion}; no newer npm latest is available.`)
      const host = manager()
      if (typeof host?.updateBundle !== 'function') throw new UpdateError('update-unavailable', 'The DSH plugin manager cannot update npm installs.')
      const backupDir = await backupState(stateDir, logger, extraStateFiles)
      if (!backupDir) throw new UpdateError('update-backup', 'Could not back up personal settings; update cancelled.')
      if (profileDir) pnpmPolicy.ensureProfilePolicy(profileDir)
      // An exact target avoids latest being silently resolved to an older release by pnpm.
      // DSH also supplies expected name/version and rolls back an unexpected package.
      const result = await host.updateBundle(PACKAGE_NAME, expectedVersion, { registry: NPM_REGISTRY })
      const outcome = result?.result
      if (!['applied', 'restart-required'].includes(outcome?.application) || outcome.error) {
        throw new UpdateError('update-failed', outcome?.error?.diagnostic ?? `npm update did not complete (${outcome?.application ?? 'unknown result'}).`)
      }
      const installed = await installedBundle()
      if (installed?.version !== expectedVersion) throw new UpdateError('update-version-mismatch', `Expected ${expectedVersion}, found ${installed?.version ?? 'no installed version'}.`)
      return { ...info, backupDir, result }
    } finally { applying = false }
  }
  return { check, apply }
}
