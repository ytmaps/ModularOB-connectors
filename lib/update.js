/**
 * One-click self-update for registry, Git and archive installs.
 *
 * The updater asks the Host plugin manager for this bundle's installed source,
 * reads the latest commit and package version from GitHub, and hands the plugin
 * manager a pinned Git spec. It never edits the connector's state directory:
 * `profile.md`, `state.json`, and `skills.json` are copied to a backup folder
 * and otherwise left untouched.
 */

import fsp from 'node:fs/promises'
import path from 'node:path'

export const PACKAGE_NAME = 'modularob-connectors'
const FALLBACK_REPO = { owner: 'ytmaps', name: 'ModularOB-connectors' }
const FULL_SHA = /^[0-9a-f]{40}$/i
const SEMVER = /^(\d+)\.(\d+)\.(\d+)/

/** A stable update error. */
export class UpdateError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message)
    this.name = 'UpdateError'
    this.code = code
  }
}

function parseVersion(value) {
  const match = SEMVER.exec(String(value ?? ''))
  return match === null ? null : match.slice(1, 4).map(Number)
}

/** Negative when left is older, positive when newer, zero when equal. */
export function compareVersions(left, right) {
  const a = parseVersion(left)
  const b = parseVersion(right)
  if (a === null || b === null) throw new UpdateError('update-invalid-version', `Invalid version: ${String(left)} or ${String(right)}`)
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index]
  }
  return 0
}

/** The GitHub repository named by a saved Git spec. */
function repoOfSource(source) {
  if (typeof source !== 'string') return null
  const cleaned = source.replace(/#.*$/u, '').replace(/^git\+/u, '').trim()
  const patterns = [
    /^github:([^/\s]+)\/([^/\s#]+?)(?:\.git)?$/u,
    /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s#]+?)(?:\.git)?$/u,
    /^git@github\.com:([^/\s]+)\/([^/\s#]+?)(?:\.git)?$/u,
    /^ssh:\/\/git@github\.com\/([^/\s]+)\/([^/\s#]+?)(?:\.git)?$/u,
  ]
  for (const pattern of patterns) {
    const match = pattern.exec(cleaned)
    if (match !== null) return { owner: match[1], name: match[2] }
  }
  return null
}

async function readJson(fetchImpl, url, options = {}) {
  if (typeof fetchImpl !== 'function') throw new UpdateError('update-unavailable', 'Network fetch is not available.')
  let response
  try {
    const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(8_000) : undefined
    response = await fetchImpl(url, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'modularob-connectors' },
      ...signal === undefined ? {} : { signal },
    })
  } catch (error) {
    throw new UpdateError('update-network', `Could not reach GitHub: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (response === undefined || !response.ok) {
    if (options.allow404 === true && response !== undefined && response.status === 404) return null
    throw new UpdateError('update-network', `GitHub returned ${response === undefined ? 'no response' : String(response.status)}.`)
  }
  try {
    return await response.json()
  } catch (error) {
    throw new UpdateError('update-network', `Could not read GitHub's response: ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function latestOnGitHub(repo, fetchImpl) {
  const commitsUrl = `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/commits?per_page=1`
  const commits = await readJson(fetchImpl, commitsUrl)
  const sha = Array.isArray(commits) && typeof commits[0]?.sha === 'string' ? commits[0].sha : ''
  if (!FULL_SHA.test(sha)) throw new UpdateError('update-network', 'GitHub did not return a full commit.')
  const packageUrl = `https://raw.githubusercontent.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/${sha}/package.json`
  const manifest = await readJson(fetchImpl, packageUrl)
  if (manifest === null || typeof manifest !== 'object' || typeof manifest.version !== 'string' || parseVersion(manifest.version) === null) {
    throw new UpdateError('update-invalid-version', 'The remote package.json has no valid version.')
  }
  return { sha, version: manifest.version }
}

/** The latest non-draft GitHub release's package tarball, when it has one. */
async function latestRelease(repo, fetchImpl) {
  const release = await readJson(
    fetchImpl,
    `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/releases/latest`,
    { allow404: true },
  )
  if (release === null || typeof release !== 'object') return null
  const version = String(release.tag_name ?? '').replace(/^v/iu, '')
  if (parseVersion(version) === null) return null
  const assets = Array.isArray(release.assets) ? release.assets : []
  const asset = assets.find(candidate => typeof candidate?.browser_download_url === 'string' && /\.(?:tgz|tar\.gz)$/iu.test(String(candidate.name ?? '')))
  return { version, assetUrl: asset?.browser_download_url ?? null }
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

/**
 * Create the updater.
 * @param {{getPluginManager: () => any, stateDir: string, logger?: {warn?: (message: string) => void}, fetchImpl?: typeof fetch}} options
 */
export function createUpdater({ getPluginManager, stateDir, logger, extraStateFiles = {}, fetchImpl = globalThis.fetch }) {
  const manager = () => {
    try {
      return getPluginManager?.()
    } catch {
      return undefined
    }
  }

  const installedBundle = async () => {
    const host = manager()
    if (host === undefined || host === null || typeof host.listBundles !== 'function') {
      throw new UpdateError('update-unavailable', 'The DSH plugin manager is not available.')
    }
    const bundles = await host.listBundles()
    return Array.isArray(bundles) ? bundles.find(bundle => bundle.name === PACKAGE_NAME) : undefined
  }

  /** Read the latest release tarball or Git commit, whichever can replace this install. */
  const check = async () => {
    let bundle
    try {
      bundle = await installedBundle()
    } catch (error) {
      return { supported: false, reason: error instanceof Error ? error.message : String(error) }
    }
    if (bundle === undefined || bundle.installed !== true) {
      return { supported: false, reason: 'The connector is not installed as a profile bundle.' }
    }
    if (typeof bundle.version !== 'string' || parseVersion(bundle.version) === null) {
      return { supported: false, reason: 'The installed bundle has no valid version.' }
    }
    const source = typeof bundle.source === 'string' ? bundle.source : ''
    const repo = repoOfSource(source) ?? FALLBACK_REPO
    const currentVersion = bundle.version

    // A Git copy updates through the plugin manager's pinned-commit path.
    if (bundle.update === 'git' && source.length > 0) {
      const remote = await latestOnGitHub(repo, fetchImpl)
      const updateAvailable = compareVersions(remote.version, currentVersion) > 0
      return {
        supported: true,
        mode: 'git',
        currentVersion,
        latestVersion: remote.version,
        updateAvailable,
        sha: remote.sha,
        spec: `${source.replace(/#.*$/u, '')}#${remote.sha}`,
        repository: repo,
      }
    }

    // Registry installations stay on their configured registry, including when
    // the version list is empty or the registry is temporarily unreachable.
    if (bundle.update === 'registry') {
      const host = manager()
      if (typeof host?.listVersions !== 'function') {
        throw new UpdateError('update-unavailable', 'The DSH plugin manager cannot list registry versions.')
      }
      const listing = await host.listVersions(PACKAGE_NAME)
      if (listing?.status !== 'listed' || !Array.isArray(listing.versions)) {
        throw new UpdateError('update-registry', listing?.reason ?? 'Cannot reach the package registry. Try again later.')
      }
      const latest = listing.versions
        .filter(item => /^\d+\.\d+\.\d+$/u.test(item.version) && item.bundle === true && !item.incompatible && !item.deprecated)
        .sort((a, b) => compareVersions(b.version, a.version))[0]
      const latestVersion = latest?.version ?? currentVersion
      return {
        supported: true, mode: 'registry', currentVersion, latestVersion,
        updateAvailable: compareVersions(latestVersion, currentVersion) > 0,
        registry: listing.registry, repository: repo,
      }
    }

    // Other installs prefer the latest GitHub release tarball, which needs no Git.
    const release = await latestRelease(repo, fetchImpl)
    if (release !== null && release.assetUrl !== null && compareVersions(release.version, currentVersion) > 0) {
      return {
        supported: true,
        mode: 'tarball',
        currentVersion,
        latestVersion: release.version,
        updateAvailable: true,
        assetUrl: release.assetUrl,
        repository: repo,
      }
    }

    // No usable release asset: use GitHub's source archive at the latest commit.
    // pnpm handles the archive's single top-level directory, so this needs no Git.
    const remote = await latestOnGitHub(repo, fetchImpl)
    return {
      supported: true,
      mode: 'archive',
      currentVersion,
      latestVersion: remote.version,
      updateAvailable: compareVersions(remote.version, currentVersion) > 0,
      sha: remote.sha,
      // 直连 codeload：github.com/archive 会二次跳转到 codeload，
      // 受限网络下多一跳更容易失败（实测 github.com/archive 超时、codeload 200）
      assetUrl: `https://codeload.github.com/${repo.owner}/${repo.name}/tar.gz/${remote.sha}`,
      repository: repo,
    }
  }

  /** Back up personal state and hand the update to the DSH plugin manager. */
  const apply = async () => {
    const info = await check()
    if (!info.supported) throw new UpdateError('update-unsupported', info.reason)
    if (info.updateAvailable !== true) throw new UpdateError('update-current', `Already at ${info.currentVersion}.`)
    const host = manager()
    if (host === undefined || host === null) throw new UpdateError('update-unavailable', 'The DSH plugin manager is not available.')
    if ((info.mode === 'git' || info.mode === 'registry') && typeof host.updateBundle !== 'function') {
      throw new UpdateError('update-unavailable', `The DSH plugin manager cannot update ${info.mode} installs.`)
    }
    if (info.mode !== 'git' && info.mode !== 'registry' && typeof host.installBundle !== 'function') {
      throw new UpdateError('update-unavailable', 'The DSH plugin manager cannot install release tarballs.')
    }
    const backupDir = await backupState(stateDir, logger, extraStateFiles)
    const result = info.mode === 'git'
      ? await host.updateBundle(PACKAGE_NAME, info.latestVersion, { spec: info.spec })
      : info.mode === 'registry'
        ? await host.updateBundle(PACKAGE_NAME, info.latestVersion, { registry: info.registry })
        : await host.installBundle(
        info.assetUrl,
        { enabled: true, saveExact: true, expected: { name: PACKAGE_NAME, version: info.latestVersion } },
      )
    return { ...info, backupDir, result }
  }

  return { check, apply }
}
