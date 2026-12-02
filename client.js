window.__ModuleLoader__.load({
  id: '@local/dsh-obsidian-connector',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React

    const NS = 'obsidianConnector'
    const API_PATH = '/dsh-obsidian-connector/api'

    const API_URL = (() => {
      try {
        return new URL(API_PATH, window.location.href).toString()
      } catch {
        return API_PATH
      }
    })()

    const en = {
      'vault.rowLabel': 'Obsidian vault',
      'vault.title': 'Vault used for this conversation',
      'vault.choose': 'Choose vault',
      'vault.loading': 'Loading…',
      'vault.none': 'No Obsidian vaults found.',
      'vault.loadFailed': 'Could not read Obsidian vaults.',
      'vault.failed': 'Could not change the Obsidian vault.',
      'vault.unavailable': 'Vault unavailable',
      'vault.stale': 'The previously selected vault is no longer registered. Choose another.',
      'vault.missing': 'missing',
      'vault.back': 'Back to Obsidian vault',
      'vault.clear': 'Clear vault selection',
      'action.retry': 'Retry',
      'profile.summary': 'Vault profile: {source} · {count} characters',
      'profile.bundled': 'bundled default',
      'profile.custom': 'customized',
      'profile.loading': 'Loading vault profile…',
      'profile.hint': 'This text is sent as part of the system prompt only in conversations that selected an Obsidian vault. It is copied verbatim from FLOWTEXT.md; edits here apply to every selected vault and take effect on the next message.',
      'profile.save': 'Save',
      'profile.saved': 'Vault profile saved.',
      'profile.saveFailed': 'Could not save the vault profile.',
      'profile.reset': 'Restore bundled default',
      'profile.resetConfirm': 'Replace your edits with the bundled FLOWTEXT.md?',
      'profile.restore': 'Restore',
      'profile.cancel': 'Cancel',
      'profile.restored': 'Bundled default restored.',
      'profile.tooLong': 'The profile exceeds {max} characters.',
      'profile.loadFailed': 'Could not load the vault profile.',
    }

    const zh = {
      'vault.rowLabel': 'Obsidian 仓库',
      'vault.title': '当前对话使用的仓库',
      'vault.choose': '选择仓库',
      'vault.loading': '加载中…',
      'vault.none': '未找到 Obsidian 仓库。',
      'vault.loadFailed': '无法读取 Obsidian 仓库列表。',
      'vault.failed': '无法切换 Obsidian 仓库。',
      'vault.unavailable': '仓库不可用',
      'vault.stale': '之前选择的仓库已不在 Obsidian 中，请重新选择。',
      'vault.missing': '缺失',
      'vault.back': '返回 Obsidian 仓库',
      'vault.clear': '取消仓库选择',
      'action.retry': '重试',
      'profile.summary': '仓库说明：{source} · {count} 字符',
      'profile.bundled': '内置默认',
      'profile.custom': '已自定义',
      'profile.loading': '正在加载仓库说明…',
      'profile.hint': '这段文字只会在已选择 Obsidian 仓库的对话中作为系统提示词发送。内容逐字来自 FLOWTEXT.md；此处的修改会应用到所有已选仓库，并在下一条消息生效。',
      'profile.save': '保存',
      'profile.saved': '仓库说明已保存。',
      'profile.saveFailed': '无法保存仓库说明。',
      'profile.reset': '恢复内置默认',
      'profile.resetConfirm': '用内置 FLOWTEXT.md 覆盖你的修改？',
      'profile.restore': '恢复',
      'profile.cancel': '取消',
      'profile.restored': '已恢复内置默认。',
      'profile.tooLong': '仓库说明超过 {max} 个字符。',
      'profile.loadFailed': '无法加载仓库说明。',
    }

    const CSS = `
.dsoc-row { box-sizing:border-box; display:flex; align-items:center; gap:6px; width:auto; min-width:100%; height:34px; padding:0 8px; border:none; border-radius:var(--dsw-radius-md, 8px); background:transparent; color:var(--dsw-alias-label-primary); font-size:13px; line-height:20px; cursor:pointer; text-align:left; outline:none; }
.dsoc-row:hover, .dsoc-row:focus-visible { background:var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2)); }
.dsoc-row-label { flex:0 0 auto; white-space:nowrap; }
.dsoc-row-value { flex:1 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; text-align:right; color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.dsoc-chevron { flex:0 0 auto; color:var(--dsw-alias-menu-icon, currentColor); }
.dsoc-row-logo { flex:0 0 auto; display:block; }
.dsoc-options { display:flex; flex-direction:column; max-height:180px; overflow-y:auto; overscroll-behavior:contain; }
.dsoc-divider { flex:none; height:1px; margin:4px 6px; background:var(--dsw-alias-border-l1); }
.dsoc-option--clear { color:var(--dsw-alias-label-secondary); }
.dsoc-clear-mark { flex:0 0 auto; }
.dsoc-model { display:inline-flex; align-items:center; gap:5px; min-width:0; }
.dsoc-model-logo { flex:0 0 auto; display:block; }
.dsoc-model-name { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dsoc-model-badge { flex:0 0 auto; padding:1px 5px; border-radius:999px; background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-secondary); font-size:10px; line-height:1.4; }
.dsoc-pane { display:flex; flex-direction:column; }
.dsoc-option { display:flex; align-items:center; gap:8px; width:100%; min-height:34px; padding:0 8px; border:none; border-radius:var(--dsw-radius-md, 8px); background:transparent; color:var(--dsw-alias-label-primary); font-size:13px; line-height:20px; text-align:left; cursor:pointer; outline:none; }
.dsoc-option:hover, .dsoc-option:focus-visible { background:var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2)); }
.dsoc-option:disabled { opacity:.55; cursor:default; }
.dsoc-option:disabled:hover { background:transparent; }
.dsoc-option-label { flex:1 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dsoc-option-note { flex:0 0 auto; color:var(--dsw-alias-label-secondary); font-size:11px; }
.dsoc-check { flex:0 0 auto; color:var(--dsw-alias-brand-primary); }
.dsoc-note { padding:6px 8px; color:var(--dsw-alias-label-secondary); font-size:12px; }

.dsoc-cfg { display:flex; flex-direction:column; gap:10px; }
.dsoc-cfg-hint { margin:0; color:var(--dsw-alias-label-secondary); font-size:12px; line-height:1.55; }
.dsoc-cfg-text { box-sizing:border-box; width:100%; min-height:420px; resize:vertical; padding:10px 12px; border-radius:8px; border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); font-family:ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size:12px; line-height:1.55; }
.dsoc-cfg-text:focus-visible { outline:2px solid var(--dsw-alias-brand-primary); outline-offset:-1px; }
.dsoc-cfg-foot { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.dsoc-cfg-meta { flex:1 1 auto; min-width:0; color:var(--dsw-alias-label-secondary); font-size:12px; }
.dsoc-cfg-notice { margin:0; font-size:12px; }
.dsoc-cfg-notice--error { color:var(--dsw-alias-state-error-primary); }
.dsoc-cfg-notice--success { color:var(--dsw-alias-state-success-primary); }
.dsoc-cfg-confirm { display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:8px 10px; border:1px solid var(--dsw-alias-state-warn-primary); border-radius:8px; }
.dsoc-btn { height:28px; padding:0 10px; border-radius:6px; border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); font:inherit; font-size:12px; cursor:pointer; }
.dsoc-btn:hover { background:var(--dsw-alias-bg-layer-2); }
.dsoc-btn:disabled { opacity:.55; cursor:default; }
.dsoc-btn--primary { border-color:var(--dsw-alias-brand-primary); color:var(--dsw-alias-brand-primary); background:transparent; }
.dsoc-cfg-summary { color:var(--dsw-alias-label-secondary); font-size:12px; }
`

    // Per-session vault selection shared by the menu row and the model label.
    const selectionBySession = new Map()
    const selectionListeners = new Set()

    function publishSelection(sessionId, selectedId) {
      if (typeof sessionId !== 'string' || typeof selectedId !== 'string') return
      if (selectionBySession.get(sessionId) === selectedId) return
      selectionBySession.set(sessionId, selectedId)
      for (const listener of [...selectionListeners]) listener()
    }

    function subscribeSelection(listener) {
      selectionListeners.add(listener)
      return () => { selectionListeners.delete(listener) }
    }

    class ApiError extends Error {
      constructor(code, message) {
        super(message)
        this.name = 'ApiError'
        this.code = code
      }
    }

    async function callApi(method, params) {
      let response
      try {
        response = await fetch(API_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ method, params: params ?? {} }),
          credentials: 'same-origin',
        })
      } catch {
        throw new ApiError('offline', 'fetch-failed')
      }
      const raw = await response.text()
      let body = null
      try {
        body = raw.length > 0 ? JSON.parse(raw) : null
      } catch {
        body = null
      }
      if (response.status === 401 || response.status === 403) {
        throw new ApiError('unauthorized', body?.error?.message ?? 'unauthorized')
      }
      if (!response.ok) throw new ApiError(body?.error?.code ?? `http-${response.status}`, body?.error?.message ?? `HTTP ${response.status}`)
      if (body === null || body.ok !== true) throw new ApiError(body?.error?.code ?? 'failed', body?.error?.message ?? 'request-failed')
      return body.value
    }

    function Chevron({ direction }) {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 12,
        height: 12,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        className: 'dsoc-chevron',
        'aria-hidden': true,
      }, h('path', { d: direction === 'left' ? 'M10 3.5 5.5 8 10 12.5' : 'M6 3.5 10.5 8 6 12.5' }))
    }

    function Check() {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        className: 'dsoc-check',
        'aria-hidden': true,
      }, h('path', { d: 'm3.2 8.4 3.1 3.1 6.5-6.8' }))
    }

    function ClearMark() {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 12,
        height: 12,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        className: 'dsoc-clear-mark',
        'aria-hidden': true,
      }, h('path', { d: 'm4 4 8 8M12 4l-8 8' }))
    }

    const LOGO_PATHS = [
      'm6.91927 14.5955c.64053-.1907 1.67255-.4839 2.85923-.5565-.71191-1.7968-.88376-3.3691-.74554-4.76905.15962-1.61678.72977-2.9662 1.28554-4.11442.1186-.24501.2326-.47313.3419-.69198.1549-.30984.3004-.60109.4365-.8953.2266-.48978.3948-.92231.4798-1.32416.0836-.39515.0841-.74806-.0148-1.08657-.099-.338982-.3093-.703864-.7093-1.1038132-.5222-.1353116-1.1017-.0165173-1.53613.3742922l-5.15591 4.638241c-.28758.25871-.47636.60929-.53406.99179l-.44455 2.94723c.69903.6179 2.42435 2.41414 3.47374 4.90644.09364.2224.1819.4505.26358.6838z',
      'm2.97347 10.3512c-.02431.1037-.05852.205-.10221.3024l-2.724986 6.0735c-.279882.6238-.15095061 1.3552.325357 1.8457l4.288349 4.4163c2.1899-3.2306 1.87062-6.2699.87032-8.6457-.75846-1.8013-1.90801-3.2112-2.65683-3.9922z',
      'm5.7507 23.5094c.07515.012.15135.0192.2281.0215.81383.0244 2.18251.0952 3.29249.2997.90551.1669 2.70051.6687 4.17761 1.1005 1.1271.3294 2.2886-.5707 2.4522-1.7336.1192-.8481.343-1.8075.7553-2.6869l-.0095.0033c-.6982-1.9471-1.5865-3.2044-2.5178-4.0073-.9284-.8004-1.928-1.1738-2.8932-1.3095-1.60474-.2257-3.07497.1961-4.00103.4682.55465 2.3107.38396 5.0295-1.48417 7.8441z',
      'm17.3708 19.3102c.9267-1.3985 1.5868-2.4862 1.9352-3.0758.1742-.295.1427-.6648-.0638-.9383-.5377-.7126-1.5666-2.1607-2.1272-3.5015-.5764-1.3785-.6624-3.51876-.6673-4.56119-.0019-.39626-.1275-.78328-.3726-1.09465l-3.3311-4.23183c-.0117.19075-.0392.37998-.0788.56747-.1109.52394-.32 1.04552-.5585 1.56101-.1398.30214-.3014.62583-.4646.95284-.1086.21764-.218.4368-.3222.652-.5385 1.11265-1.0397 2.32011-1.1797 3.73901-.1299 1.31514.0478 2.84484.8484 4.67094.1333.0113.2675.0262.4023.0452 1.1488.1615 2.3546.6115 3.4647 1.5685.9541.8226 1.8163 2.0012 2.5152 3.6463z',
    ]

    /** The connector logo shown at the left of the vault row once a vault is selected. */
    function ObsidianLogo({ size = 16 }) {
      return h('svg', {
        viewBox: '0 0 22 24',
        width: size,
        height: Math.round(size * 24 / 22),
        className: 'dsoc-row-logo',
        'aria-hidden': true,
        focusable: false,
      }, LOGO_PATHS.map((d, index) => h('path', { key: index, fill: '#A88BFA', d })))
    }

    /**
     * The `conversation.input.model.options` row:
     * root row → vault list, matching the native model menu's cell shape.
     */
    function VaultMenuRow(props) {
      const { sessionId, t, dismiss, reportFailure } = props
      const [phase, setPhase] = useState('loading')
      const [vaults, setVaults] = useState([])
      const [selectedId, setSelectedId] = useState('')
      const [stale, setStale] = useState(false)
      const [open, setOpen] = useState(false)
      const [pending, setPending] = useState(false)
      const alive = useRef(true)

      const load = () => {
        setPhase('loading')
        return callApi('vaults', { sessionId })
          .then((value) => {
            if (!alive.current) return
            setVaults(Array.isArray(value.vaults) ? value.vaults : [])
            setSelectedId(typeof value.selectedId === 'string' ? value.selectedId : '')
            setStale(value.stale === true)
            setPhase('ready')
            publishSelection(sessionId, typeof value.selectedId === 'string' ? value.selectedId : '')
          })
          .catch((error) => {
            if (!alive.current) return
            console.error('obsidian-connector: vault list failed', error)
            setVaults([])
            setSelectedId('')
            setStale(false)
            setPhase('error')
          })
      }

      useEffect(() => {
        alive.current = true
        setOpen(false)
        setPending(false)
        void load()
        return () => { alive.current = false }
      }, [sessionId])

      const selected = vaults.find(vault => vault.id === selectedId)
      const value = (() => {
        if (phase === 'loading') return t('vault.loading')
        if (phase === 'error') return t('vault.loadFailed')
        if (stale) return t('vault.unavailable')
        if (selected !== undefined) return selected.label ?? selected.path
        return t('vault.choose')
      })()

      const clearSelection = () => {
        setPending(true)
        callApi('clear', { sessionId })
          .then(() => {
            if (!alive.current) return
            setSelectedId('')
            setStale(false)
            setPending(false)
            setOpen(false)
            publishSelection(sessionId, '')
            dismiss()
          })
          .catch((error) => {
            if (!alive.current) return
            console.error('obsidian-connector: vault clear failed', error)
            setPending(false)
            reportFailure(t('vault.failed'))
          })
      }

      const choose = (vault) => {
        setPending(true)
        callApi('select', { sessionId, vaultId: vault.id })
          .then(() => {
            if (!alive.current) return
            setSelectedId(vault.id)
            setStale(false)
            setPending(false)
            setOpen(false)
            publishSelection(sessionId, vault.id)
            dismiss()
          })
          .catch((error) => {
            if (!alive.current) return
            console.error('obsidian-connector: vault select failed', error)
            setPending(false)
            reportFailure(t('vault.failed'))
          })
      }

      if (!open) {
        return h('button', {
          type: 'button',
          role: 'menuitem',
          className: 'dsoc-row',
          title: selected !== undefined ? `${t('vault.title')}: ${selected.path}` : t('vault.title'),
          'aria-haspopup': 'menu',
          'aria-expanded': 'false',
          onClick: () => {
            setOpen(true)
            if (phase === 'error') void load()
          },
        }, [
          selected !== undefined ? h(ObsidianLogo, { key: 'logo', size: 16 }) : null,
          h('span', { key: 'label', className: 'dsoc-row-label' }, t('vault.rowLabel')),
          h('span', { key: 'value', className: 'dsoc-row-value' }, value),
          h(Chevron, { key: 'chevron', direction: 'right' }),
        ])
      }

      let body
      if (phase === 'loading') {
        body = h('div', { key: 'loading', className: 'dsoc-note' }, t('vault.loading'))
      } else if (phase === 'error') {
        body = h('button', { key: 'retry', type: 'button', role: 'menuitem', className: 'dsoc-option', onClick: () => void load() }, [
          h('span', { key: 'label', className: 'dsoc-option-label' }, t('vault.loadFailed')),
          h('span', { key: 'action', className: 'dsoc-option-note' }, t('action.retry')),
        ])
      } else if (vaults.length === 0) {
        body = h('div', { key: 'none', className: 'dsoc-note' }, t('vault.none'))
      } else {
        body = vaults.map(vault => h('button', {
          key: vault.id,
          type: 'button',
          role: 'menuitemradio',
          'aria-checked': vault.id === selectedId ? 'true' : 'false',
          className: 'dsoc-option',
          disabled: pending || vault.exists === false,
          onClick: () => choose(vault),
        }, [
          h('span', { key: 'label', className: 'dsoc-option-label' }, vault.label ?? vault.path),
          vault.id === selectedId ? h(Check, { key: 'check' }) : null,
          vault.exists === false ? h('span', { key: 'missing', className: 'dsoc-option-note' }, t('vault.missing')) : null,
        ]))
      }

      const children = [
        h('button', {
          key: 'back',
          type: 'button',
          role: 'menuitem',
          className: 'dsoc-row',
          title: t('vault.back'),
          onClick: () => setOpen(false),
        }, [
          selected !== undefined ? h(ObsidianLogo, { key: 'logo', size: 16 }) : null,
          h(Chevron, { key: 'chevron', direction: 'left' }),
          h('span', { key: 'label', className: 'dsoc-row-label' }, t('vault.rowLabel')),
          h('span', { key: 'value', className: 'dsoc-row-value' }, stale ? t('vault.unavailable') : selected?.label ?? ''),
        ]),
      ]
      // The vault list scrolls inside a bounded area; the back row and the
      // clear footer stay visible even with many vaults (the menu surface clips
      // at its own max-height).
      children.push(h('div', { key: 'options', className: 'dsoc-options' }, Array.isArray(body) ? body : [body]))
      if (selectedId.length > 0 || stale) {
        children.push(h('div', { key: 'clear-divider', className: 'dsoc-divider' }))
        children.push(h('button', {
          key: 'clear',
          type: 'button',
          role: 'menuitem',
          className: 'dsoc-option dsoc-option--clear',
          disabled: pending,
          onClick: clearSelection,
        }, [
          h(ClearMark, { key: 'icon' }),
          h('span', { key: 'label', className: 'dsoc-option-label' }, t('vault.clear')),
        ]))
      }
      return h('div', { className: 'dsoc-pane', role: 'group', 'aria-label': t('vault.rowLabel') }, children)
    }

    /**
     * The trigger's inline model label. The slot is single, so this renders the
     * model name for every placement and adds the connector logo only in the
     * composer trigger when the conversation has a selected vault.
     */
    function ModelLabel(props) {
      const { model, placement, sessionId } = props
      const [selectedId, setSelectedId] = useState(() => selectionBySession.get(sessionId) ?? '')

      useEffect(() => {
        if (placement !== 'trigger') return undefined
        let alive = true
        const cached = selectionBySession.get(sessionId)
        if (cached !== undefined) {
          setSelectedId(cached)
        } else {
          callApi('vaults', { sessionId })
            .then((value) => {
              if (!alive) return
              const id = typeof value.selectedId === 'string' ? value.selectedId : ''
              publishSelection(sessionId, id)
              setSelectedId(id)
            })
            .catch(() => { /* the label stays without a logo */ })
        }
        const off = subscribeSelection(() => {
          const next = selectionBySession.get(sessionId)
          if (next !== undefined) setSelectedId(next)
        })
        return () => { alive = false; off() }
      }, [sessionId, placement])

      const name = h('span', { key: 'name', className: 'dsoc-model-name' }, model?.name ?? model?.id ?? '')
      const badgeText = typeof model?.badge?.text === 'string' ? model.badge.text : ''
      const badge = badgeText.length > 0
        ? h('span', { key: 'badge', className: 'dsoc-model-badge' }, badgeText)
        : null
      const logo = placement === 'trigger' && selectedId.length > 0
        ? h(ObsidianLogo, { key: 'logo', size: 14 })
        : null
      const children = placement === 'trigger'
        ? [logo, badge, name]
        : [name, badge]
      return h('span', { className: 'dsoc-model' }, children)
    }

    function ProfileSettings(props) {
      const { view = 'page', t } = props
      const [phase, setPhase] = useState('loading')
      const [text, setText] = useState('')
      const [meta, setMeta] = useState(null)
      const [notice, setNotice] = useState(null)
      const [pending, setPending] = useState('')
      const [confirmReset, setConfirmReset] = useState(false)
      const alive = useRef(true)

      const load = () => {
        setPhase('loading')
        return callApi('profile.get')
          .then((value) => {
            if (!alive.current) return
            setText(typeof value.text === 'string' ? value.text : '')
            setMeta(value)
            setPhase('ready')
          })
          .catch(() => {
            if (alive.current) setPhase('error')
          })
      }

      useEffect(() => {
        alive.current = true
        void load()
        return () => { alive.current = false }
      }, [])

      if (view === 'summary') {
        const source = meta?.source === 'custom' ? t('profile.custom') : t('profile.bundled')
        return h('span', { className: 'dsoc-cfg-summary' }, meta === null
          ? t('profile.loading')
          : t('profile.summary', { source, count: meta.charCount }))
      }

      if (phase === 'loading') return h('div', { className: 'dsoc-note' }, t('profile.loading'))
      if (phase === 'error') {
        return h('div', { className: 'dsoc-cfg' }, [
          h('p', { key: 'msg', className: 'dsoc-cfg-notice dsoc-cfg-notice--error' }, t('profile.loadFailed')),
          h('button', { key: 'retry', type: 'button', className: 'dsoc-btn', onClick: () => void load() }, t('action.retry')),
        ])
      }

      const max = meta?.maxChars ?? 64000
      const tooLong = text.length > max
      const source = meta?.source === 'custom' ? t('profile.custom') : t('profile.bundled')

      const save = () => {
        setPending('save')
        setNotice(null)
        callApi('profile.set', { text })
          .then((value) => {
            if (!alive.current) return
            setMeta(value)
            setNotice({ kind: 'success', text: t('profile.saved') })
          })
          .catch((error) => {
            if (!alive.current) return
            setNotice({ kind: 'error', text: error instanceof Error && error.message.length > 0 ? error.message : t('profile.saveFailed') })
          })
          .finally(() => { if (alive.current) setPending('') })
      }

      const reset = () => {
        setPending('reset')
        setNotice(null)
        callApi('profile.reset')
          .then((value) => {
            if (!alive.current) return
            setText(typeof value.text === 'string' ? value.text : '')
            setMeta(value)
            setConfirmReset(false)
            setNotice({ kind: 'success', text: t('profile.restored') })
          })
          .catch((error) => {
            if (!alive.current) return
            setNotice({ kind: 'error', text: error instanceof Error && error.message.length > 0 ? error.message : t('profile.saveFailed') })
          })
          .finally(() => { if (alive.current) setPending('') })
      }

      return h('div', { className: 'dsoc-cfg' }, [
        h('p', { key: 'hint', className: 'dsoc-cfg-hint' }, t('profile.hint')),
        h('textarea', {
          key: 'text',
          className: 'dsoc-cfg-text',
          value: text,
          spellCheck: false,
          'aria-label': t('profile.summary', { source, count: text.length }),
          onChange: (event) => {
            setText(event.target.value)
            setNotice(null)
          },
        }),
        meta?.warning ? h('p', { key: 'warning', className: 'dsoc-cfg-notice' }, meta.warning) : null,
        tooLong ? h('p', { key: 'long', className: 'dsoc-cfg-notice dsoc-cfg-notice--error' }, t('profile.tooLong', { max })) : null,
        notice !== null ? h('p', { key: 'notice', className: `dsoc-cfg-notice dsoc-cfg-notice--${notice.kind}` }, notice.text) : null,
        confirmReset ? h('div', { key: 'confirm', className: 'dsoc-cfg-confirm' }, [
          h('span', { key: 'q', className: 'dsoc-cfg-hint' }, t('profile.resetConfirm')),
          h('button', { key: 'yes', type: 'button', className: 'dsoc-btn', disabled: Boolean(pending), onClick: reset }, t('profile.restore')),
          h('button', { key: 'no', type: 'button', className: 'dsoc-btn', onClick: () => setConfirmReset(false) }, t('profile.cancel')),
        ]) : null,
        h('div', { key: 'foot', className: 'dsoc-cfg-foot' }, [
          h('span', { key: 'meta', className: 'dsoc-cfg-meta' }, `${source} · ${text.length} / ${max}`),
          confirmReset ? null : h('button', {
            key: 'reset',
            type: 'button',
            className: 'dsoc-btn',
            disabled: Boolean(pending),
            onClick: () => setConfirmReset(true),
          }, t('profile.reset')),
          h('button', {
            key: 'save',
            type: 'button',
            className: 'dsoc-btn dsoc-btn--primary',
            disabled: Boolean(pending) || tooLong,
            onClick: save,
          }, t('profile.save')),
        ]),
      ])
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => {
          const element = document.createElement('style')
          element.setAttribute('data-dsh-plugin', 'obsidian-connector')
          element.textContent = CSS
          document.head.appendChild(element)
          return () => element.remove()
        }, 'obsidian-connector: styles')

        ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'obsidian-connector: locale')

        ctx.slots.inject('conversation.input.model.options', () => ctx.slots.register({
          name: 'conversation.input.model.options',
          id: 'obsidian-vault',
          // Above the built-in agent-team row, directly under 推理等级.
          order: -10,
          locale: NS,
        }, VaultMenuRow))

        ctx.slots.inject('conversation.input.model.label', () => ctx.slots.register({
          name: 'conversation.input.model.label',
        }, ModelLabel))

        ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: '@local/dsh-obsidian-connector#obsidian-connector',
          locale: NS,
        }, ProfileSettings))
      },
    }
  },
})
