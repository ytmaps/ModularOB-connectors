/**
 * DSH vault profile model: YAML head + Markdown body.
 *
 * This is the connector's own schema. It deliberately has no FlowText fields
 * such as `search-mode`, `search`, or `imports`; DSH owns search and does not
 * expand imports. The model is what the settings form edits; the serializer
 * produces the exact text the model receives.
 */

import YAML from 'yaml'

const PROFILE_VERSION = 1
const FILE_TYPES = new Set([
  'md', 'canvas', 'base', 'txt',
  'pdf', 'docx', 'xlsx', 'pptx', 'doc', 'xls', 'ppt',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg',
])
const DATE_SOURCES = new Set(['filename', 'frontmatter', 'mtime'])

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function asString(value) {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

function asStringArray(value) {
  if (Array.isArray(value)) return [...new Set(value.map(asString).filter(Boolean))]
  const single = asString(value)
  return single.length > 0 ? [single] : []
}

function normalizeDateSource(value) {
  const source = asString(value).toLowerCase()
  if (source === 'modified' || source === 'mtime' || source === 'filesystem') return 'mtime'
  if (source === 'property' || source === 'frontmatter') return 'frontmatter'
  if (source === 'filename') return 'filename'
  return ''
}

/** Split the Markdown body at level-1 headings. */
function parseBody(text) {
  const source = String(text ?? '').trim()
  if (source.length === 0) return []
  const sections = []
  let current = { heading: '', content: [] }
  for (const line of source.split(/\r?\n/)) {
    const match = /^# (.+?)\s*$/.exec(line)
    if (match) {
      if (current.heading !== '' || current.content.some(entry => entry.trim().length > 0)) {
        sections.push(current)
      }
      current = { heading: match[1].trim(), content: [] }
    } else {
      current.content.push(line)
    }
  }
  if (current.heading !== '' || current.content.some(entry => entry.trim().length > 0)) {
    sections.push(current)
  }
  return sections.map(section => ({
    heading: section.heading,
    content: section.content.join('\n').trim(),
  }))
}

/**
 * Parse a profile text into the editable model.
 * @param {string} text
 * @returns {{model: object | null, warnings: string[], error: string | null}}
 */
export function parseProfile(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '')
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(source)
  if (match === null) {
    return { model: null, warnings: [], error: 'The profile must start with a YAML block between --- lines.' }
  }
  let document
  try {
    document = YAML.parse(match[1]) ?? {}
  } catch (error) {
    return { model: null, warnings: [], error: `Invalid YAML: ${error instanceof Error ? error.message : String(error)}` }
  }
  if (!isObject(document)) {
    return { model: null, warnings: [], error: 'The YAML block must be a mapping.' }
  }
  const warnings = []
  if ('flowtext-version' in document && !('dsh-profile-version' in document)) {
    warnings.push('Ignored FlowText-only fields while reading this profile.')
  }
  for (const key of ['scope', 'imports', 'search']) {
    if (key in document) warnings.push(`Ignored the FlowText-only field "${key}".`)
  }

  const collections = []
  if (isObject(document.collections)) {
    for (const [id, value] of Object.entries(document.collections)) {
      const raw = isObject(value) ? value : {}
      if ('search-mode' in raw || 'searchMode' in raw) {
        warnings.push(`Ignored "search-mode" on collection "${id}".`)
      }
      const date = isObject(raw.date) ? raw.date : {}
      collections.push({
        id,
        title: asString(raw.title) || id,
        roots: asStringArray(raw.roots),
        aliases: asStringArray(raw.aliases),
        fileTypes: asStringArray(raw['file-types'] ?? raw.fileTypes).map(type => type.replace(/^\./, '').toLowerCase()),
        date: {
          source: normalizeDateSource(date.source),
          format: asString(date.format),
          property: asString(date.property),
        },
      })
    }
  }

  const scopes = Array.isArray(document.scopes)
    ? document.scopes.map(scope => ({
      paths: asStringArray(isObject(scope) ? scope.paths : []),
      rules: asStringArray(isObject(scope) ? scope.rules : []),
    }))
    : []

  const templates = []
  if (isObject(document.templates)) {
    for (const [id, value] of Object.entries(document.templates)) {
      const raw = isObject(value) ? value : {}
      templates.push({
        id,
        title: asString(raw.title) || id,
        path: asString(raw.path),
        aliases: asStringArray(raw.aliases),
        collection: asString(raw.collection ?? raw.collectionId),
      })
    }
  }

  const creationRaw = isObject(document.creation) ? document.creation : {}
  const creation = {
    defaultFolder: asString(creationRaw['default-folder'] ?? creationRaw.defaultFolder),
    imageFolder: asString(creationRaw['image-folder'] ?? creationRaw.imageFolder),
    defaultTemplate: asString(creationRaw['default-template'] ?? creationRaw.defaultTemplate),
  }

  const known = new Set(['dsh-profile-version', 'flowtext-version', 'collections', 'scopes', 'templates', 'creation', 'scope', 'imports', 'search'])
  const extra = {}
  for (const [key, value] of Object.entries(document)) {
    if (!known.has(key)) extra[key] = value
  }
  if (Object.keys(extra).length > 0) {
    warnings.push(`Preserved unknown top-level fields: ${Object.keys(extra).join(', ')}.`)
  }

  const version = Number(document['dsh-profile-version'] ?? PROFILE_VERSION)
  return {
    model: {
      version: Number.isFinite(version) ? version : PROFILE_VERSION,
      collections,
      scopes,
      templates,
      creation,
      body: parseBody(source.slice(match[0].length)),
      extra,
    },
    warnings,
    error: null,
  }
}

/** Whether a vault-relative path is safe. Globs are allowed only when asked. */
export function isSafeRelativePath(value, allowGlob = false) {
  const text = asString(value).replace(/\\/g, '/')
  if (text.length === 0) return false
  if (text.startsWith('/') || /^[a-zA-Z]:\//.test(text) || text.includes('\u0000')) return false
  const segments = text.split('/')
  if (segments.some(segment => segment === '' || segment === '..')) return false
  if (!allowGlob && /[*?[\]{}]/.test(text)) return false
  return true
}

/**
 * Validate one model.
 * @param {object} model
 * @returns {string[]} human-readable errors; empty when valid.
 */
export function validateModel(model) {
  const errors = []
  if (!isObject(model)) return ['The profile model is invalid.']
  if (Number(model.version) !== PROFILE_VERSION) errors.push(`Unsupported dsh-profile-version: ${String(model.version)}.`)
  const collectionIds = new Set()
  const templateIds = new Set()

  for (const collection of Array.isArray(model.collections) ? model.collections : []) {
    const id = asString(collection.id)
    const label = id.length > 0 ? `资料类型 ${id}` : '资料类型'
    if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(id)) errors.push(`${label}：ID 必须以字母开头，只能含字母、数字、_、-。`)
    else if (collectionIds.has(id)) errors.push(`${label}：ID 重复。`)
    else collectionIds.add(id)
    if (asString(collection.title).length === 0) errors.push(`${label}：标题不能为空。`)
    if (!Array.isArray(collection.roots) || collection.roots.length === 0) errors.push(`${label}：至少需要一个目录。`)
    for (const root of collection.roots ?? []) {
      if (!isSafeRelativePath(root)) errors.push(`${label}：目录 "${String(root)}" 不是安全的仓库相对路径。`)
    }
    for (const type of collection.fileTypes ?? []) {
      if (!FILE_TYPES.has(String(type).toLowerCase())) errors.push(`${label}：不支持的文件类型 "${String(type)}"。`)
    }
    const date = isObject(collection.date) ? collection.date : {}
    if (date.source !== '' && !DATE_SOURCES.has(date.source)) errors.push(`${label}：日期来源无效。`)
    if (date.source === 'frontmatter' && asString(date.property).length === 0) errors.push(`${label}：日期来源为属性时必须填写属性名。`)
  }

  for (const [index, scope] of (Array.isArray(model.scopes) ? model.scopes : []).entries()) {
    const label = `路径规则 ${index + 1}`
    if (!Array.isArray(scope.paths) || scope.paths.length === 0) errors.push(`${label}：至少需要一个路径。`)
    for (const pathValue of scope.paths ?? []) {
      if (!isSafeRelativePath(pathValue, true)) errors.push(`${label}：路径 "${String(pathValue)}" 无效。`)
    }
    if (!Array.isArray(scope.rules) || scope.rules.length === 0) errors.push(`${label}：至少需要一条规则。`)
    for (const rule of scope.rules ?? []) {
      if (asString(rule).length === 0) errors.push(`${label}：规则不能为空。`)
    }
  }

  for (const template of Array.isArray(model.templates) ? model.templates : []) {
    const id = asString(template.id)
    const label = id.length > 0 ? `模板 ${id}` : '模板'
    if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(id)) errors.push(`${label}：ID 必须以字母开头，只能含字母、数字、_、-。`)
    else if (templateIds.has(id)) errors.push(`${label}：ID 重复。`)
    else templateIds.add(id)
    if (asString(template.title).length === 0) errors.push(`${label}：标题不能为空。`)
    if (!isSafeRelativePath(template.path) || !/\.md$/i.test(asString(template.path))) errors.push(`${label}：模板路径必须是仓库内的 .md 文件。`)
    if (asString(template.collection).length > 0 && !collectionIds.has(asString(template.collection))) {
      errors.push(`${label}：所属资料类型 "${String(template.collection)}" 不存在。`)
    }
  }

  const creation = isObject(model.creation) ? model.creation : {}
  for (const [key, label] of [['defaultFolder', '默认新建目录'], ['imageFolder', '图片/附件目录']]) {
    const value = asString(creation[key])
    if (value.length > 0 && !isSafeRelativePath(value)) errors.push(`${label}：不是安全的仓库相对路径。`)
  }
  if (asString(creation.defaultTemplate).length > 0 && !templateIds.has(asString(creation.defaultTemplate))) {
    errors.push('默认模板：引用的模板不存在。')
  }

  const headings = new Set()
  for (const [index, section] of (Array.isArray(model.body) ? model.body : []).entries()) {
    const heading = asString(section.heading)
    if (heading.length === 0) errors.push(`正文第 ${index + 1} 节：标题不能为空。`)
    else if (headings.has(heading)) errors.push(`正文章节 "${heading}" 重复。`)
    else headings.add(heading)
  }

  return errors
}

/**
 * Serialize a valid model into profile text.
 * @param {object} model
 * @returns {string}
 */
export function serializeProfile(model) {
  const document = {
    'dsh-profile-version': PROFILE_VERSION,
  }
  const collections = {}
  for (const collection of model.collections ?? []) {
    const entry = {
      title: asString(collection.title),
      roots: (collection.roots ?? []).map(asString).filter(Boolean),
    }
    if ((collection.aliases ?? []).length > 0) entry.aliases = collection.aliases.map(asString).filter(Boolean)
    if ((collection.fileTypes ?? []).length > 0) entry['file-types'] = collection.fileTypes.map(type => String(type).toLowerCase())
    const date = isObject(collection.date) ? collection.date : {}
    if (asString(date.source).length > 0) {
      entry.date = { source: date.source }
      if (asString(date.format).length > 0) entry.date.format = asString(date.format)
      if (asString(date.property).length > 0) entry.date.property = asString(date.property)
    }
    collections[asString(collection.id)] = entry
  }
  document.collections = collections
  document.scopes = (model.scopes ?? []).map(scope => ({
    paths: (scope.paths ?? []).map(asString).filter(Boolean),
    rules: (scope.rules ?? []).map(asString).filter(Boolean),
  }))
  const templates = {}
  for (const template of model.templates ?? []) {
    const entry = {
      title: asString(template.title),
      path: asString(template.path),
    }
    if ((template.aliases ?? []).length > 0) entry.aliases = template.aliases.map(asString).filter(Boolean)
    if (asString(template.collection).length > 0) entry.collection = asString(template.collection)
    templates[asString(template.id)] = entry
  }
  document.templates = templates
  const creation = {}
  if (asString(model.creation?.defaultFolder).length > 0) creation['default-folder'] = asString(model.creation.defaultFolder)
  if (asString(model.creation?.imageFolder).length > 0) creation['image-folder'] = asString(model.creation.imageFolder)
  if (asString(model.creation?.defaultTemplate).length > 0) creation['default-template'] = asString(model.creation.defaultTemplate)
  document.creation = creation
  for (const [key, value] of Object.entries(isObject(model.extra) ? model.extra : {})) {
    if (!(key in document)) document[key] = value
  }
  const yaml = YAML.stringify(document, { lineWidth: 0 }).trimEnd()
  const body = (model.body ?? [])
    .map(section => {
      const content = asString(section.content).trim()
      const heading = asString(section.heading).trim()
      if (heading.length === 0) return content
      return `# ${heading}\n\n${content}`
    })
    .filter(Boolean)
    .join('\n\n')
  return `---\n${yaml}\n---\n\n${body}\n`
}
