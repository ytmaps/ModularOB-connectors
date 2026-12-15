// Store opacity as HEX alpha; legacy six-digit colors remain fully opaque.
function modularobColorParts(value, fallback = '#ffffff') {
  const valid = /^#[a-f0-9]{6}(?:[a-f0-9]{2})?$/i.test(value || '');
  const hex = valid ? value.slice(0, 7) : fallback;
  const alpha = valid && value.length === 9 ? parseInt(value.slice(7), 16) : 255;
  return { hex, alpha, percent: Math.round(alpha * 100 / 255) };
}
function modularobWithOpacity(value, percent, fallback = '#ffffff') {
  const alpha = Math.round(Math.max(0, Math.min(100, Number(percent))) * 255 / 100);
  return modularobColorParts(value, fallback).hex + (alpha === 255 ? '' : alpha.toString(16).padStart(2, '0'));
}

// Presets live in one registry. Floral canvas colors match backgroundPrimary.
function modularobMixHex(base, target, weight) {
  const channel = offset => Math.round(parseInt(base.slice(offset, offset + 2), 16) * (1 - weight) + parseInt(target.slice(offset, offset + 2), 16) * weight).toString(16).padStart(2, '0');
  return '#' + [1, 3, 5].map(channel).join('');
}
function modularobAppearancePresets() {
  const fields = ['canvas', 'input', 'bubble', 'sidebar', 'dialog', 'menu', 'card'];
  const fromArray = colors => Object.fromEntries(fields.map((field, i) => [field, colors[i]]));
  const floralPalette = (base, mode) => {
    const light = mode === 'light';
    return {
      canvas: base,
      input: modularobMixHex(base, '#ffffff', light ? 0.28 : 0.06),
      bubble: modularobMixHex(base, light ? '#000000' : '#ffffff', light ? 0.045 : 0.10),
      sidebar: modularobMixHex(base, '#000000', light ? 0.035 : 0.10),
      dialog: modularobMixHex(base, '#ffffff', light ? 0.42 : 0.10),
      menu: modularobMixHex(base, '#ffffff', light ? 0.36 : 0.08),
      card: modularobMixHex(base, '#ffffff', light ? 0.16 : 0.04),
    };
  };
  return [
    { id: 'default', zh: '默认', en: 'Default', palettes: {
      light: fromArray(fields.map(() => '')),
      dark: fromArray(fields.map(() => '')),
    } },
    { id: 'warm', zh: '暖纸', en: 'Warm paper', palettes: {
      light: fromArray(['#f6f1e7','#fffaf1','#eee4d1','#eae1d1','#fffaf1','#fffaf1','#f0e8d9']),
      dark: fromArray(['#26231f','#322e28','#3c352b','#201e1a','#38332c','#38332c','#302c26']),
    } },
    { id: 'slate', zh: '石墨', en: 'Graphite', palettes: {
      light: fromArray(['#f3f4f6','#ffffff','#e5e7eb','#e8eaed','#ffffff','#ffffff','#eaedf1']),
      dark: fromArray(['#181c22','#232933','#2b3340','#14181e','#2b323d','#2b323d','#222831']),
    } },
    ...[
      { id: 'ranunculus', zh: '洋牡丹', en: 'Ranunculus', light: '#f7f1e8', dark: '#39342d' },
      { id: 'hydrangea', zh: '绣球', en: 'Hydrangea', light: '#dce3e4', dark: '#2f383e' },
      { id: 'freesia', zh: '香雪兰', en: 'Freesia', light: '#e8efe3', dark: '#3f443c' },
      { id: 'campanula', zh: '风铃', en: 'Campanula', light: '#fcf9f4', dark: '#303631' },
      { id: 'rose', zh: '玫瑰', en: 'Rose', light: '#fff5f5', dark: '#4b2e34' },
    ].map(seed => ({ id: seed.id, zh: seed.zh, en: seed.en, palettes: { light: floralPalette(seed.light, 'light'), dark: floralPalette(seed.dark, 'dark') } })),
  ];
}

// Per-field autosave: preview immediately, serialize writes, coalesce newer edits.
function modularobWorkspaceSurface(value, opacity) {
  if (typeof value !== 'string') return null;
  const match = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(0(?:\.\d+)?|1(?:\.0+)?))?\s*\)$/.exec(value);
  if (!match || match.slice(1, 4).some(n => Number(n) > 255)) return null;
  return `rgba(${Number(match[1])}, ${Number(match[2])}, ${Number(match[3])}, ${opacity ?? (match[4] === undefined ? 1 : Number(match[4]))})`;
}
function modularobAppearanceController(win, callApi) {
  let runtime = null, removeLayer = null, signature = '', applying = false;
  let workspace = null, workspaceActive = false;
  let snapshot = null, source = null, stopped = false, scheduled = false, inFlight = null, sequence = 0;
  const clientId = win.crypto.randomUUID().replace(/-/g, '');
  const pending = new Map(), listeners = new Set();
  let status = { phase: 'loading', snapshot: null, appearance: null, supported: false, error: null, syncError: null };
  const effective = () => {
    if (!snapshot) return null;
    const value = JSON.parse(JSON.stringify(snapshot.appearance)); value.enabled = true;
    for (const changes of [inFlight, pending]) for (const edit of changes?.values() || []) value[edit.mode][edit.field] = edit.value;
    return value;
  };
  const notify = () => { status = { ...status, snapshot, appearance: effective(), supported: typeof runtime?.overrideTokens === 'function', saving: !!inFlight || pending.size > 0 }; for (const listener of listeners) listener(status); };
  const removeBootstrap = () => win.document.querySelectorAll('style').forEach(el => { if (el.textContent.startsWith('/* modularob appearance bootstrap */')) el.remove(); });
  const render = () => {
    if (applying || !snapshot || !runtime) return;
    const config = effective(), mode = runtime.getTheme().active.colorScheme, tokens = {};
    // Only page/sidebar colors opt out of the workspace backdrop. Customizing
    // a control keeps the backdrop active and overrides that field below.
    workspaceActive = !!(snapshot.connectorEnabled && workspace?.enabled && typeof runtime.overrideTokens === 'function' && ['canvas', 'sidebar'].every(field => config[mode][field] === ''));
    win.document.documentElement?.toggleAttribute('data-dsoc-workspace-background', workspaceActive);
    if (workspaceActive) {
      // Web paints the sidebar fill twice (column + root), while macOS uses a
      // single tint. An 8% wash stays subtle even when both layers composite
      // (~15%), instead of doubling the host's much stronger card opacity.
      // Interactive surfaces must hide the image/text behind them. Keep the
      // host surface RGB, but remove its alpha only for these three fields.
      const solid = modularobWorkspaceSurface(workspace.surface, 1);
      const values = { canvas: 'transparent', input: solid, bubble: workspace.surface, sidebar: modularobWorkspaceSurface(workspace.surface, 0.08), dialog: solid, menu: solid, card: workspace.surface };
      for (const field of snapshot.fields) if (values[field.id]) {
        for (const name of field.tokens) tokens[name] = { light: values[field.id], dark: values[field.id] };
        for (const name of field.clear || []) tokens[name] = { light: 'transparent', dark: 'transparent' };
      }
    }
    if (snapshot.connectorEnabled) for (const field of snapshot.fields) {
      const color = config[mode][field.id] || (!workspaceActive && snapshot.defaults?.[mode]?.[field.id]); if (!color) continue;
      for (const name of field.tokens) tokens[name] = { light: color, dark: color };
      for (const name of field.clear || []) tokens[name] = { light: 'transparent', dark: 'transparent' };
    }
    const nextSignature = mode + workspaceActive + JSON.stringify(tokens); if (nextSignature === signature) return;
    applying = true;
    try {
      if (typeof runtime.overrideTokens !== 'function') { removeBootstrap(); return; }
      const next = Object.keys(tokens).length ? runtime.overrideTokens('modularob-connectors.appearance', tokens) : null;
      removeLayer?.(); removeLayer = next; signature = nextSignature; removeBootstrap();
    } finally { applying = false; }
  };
  const adopt = value => {
    if (stopped || (snapshot && value.revision < snapshot.revision)) return;
    snapshot = value; status = { ...status, phase: 'ready', error: pending.size ? status.error : null, syncError: null }; render(); notify();
  };
  const schedule = () => {
    if (scheduled || stopped || inFlight || !pending.size) return;
    scheduled = true; Promise.resolve().then(() => { scheduled = false; void pump(); });
  };
  const pump = async () => {
    if (stopped || inFlight || !pending.size) return;
    const batch = new Map(pending); pending.clear(); inFlight = batch; notify();
    let success = false;
    try {
      const value = await callApi('appearance.patch', { changes: [...batch.values()], clientId, sequence: ++sequence });
      inFlight = null; status = { ...status, error: null }; adopt(value); success = true;
    } catch (error) {
      for (const [key, edit] of batch) if (!pending.has(key)) pending.set(key, edit);
      inFlight = null; status = { ...status, error: error.message };
    }
    if (!stopped) { render(); notify(); if (success) schedule(); }
  };
  const flushOnHide = () => {
    if (stopped || !pending.size) return;
    const final = new Map([...(inFlight || []), ...pending]);
    // A later sequence prevents an older, slower request overwriting this flush.
    void callApi('appearance.patch', { changes: [...final.values()], clientId, sequence: ++sequence }).catch(() => {});
  };
  const clearWorkspace = () => {
    workspace = null; workspaceActive = false;
    win.document.documentElement?.removeAttribute('data-dsoc-workspace-background');
  };
  const workspaceBridge = {
    update(value) {
      if (stopped) return false;
      const surface = modularobWorkspaceSurface(value?.surface);
      workspace = value?.enabled === true && surface ? { enabled: true, surface } : null;
      render(); return workspaceActive;
    },
    clear() { clearWorkspace(); render(); },
  };
  return {
    get: () => status,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    connect(theme) { runtime = theme; signature = ''; render(); notify(); return () => { removeLayer?.(); removeLayer = null; runtime = null; signature = ''; workspaceActive = false; win.document.documentElement?.removeAttribute('data-dsoc-workspace-background'); notify(); }; },
    refresh: render,
    edit(changes) {
      for (const edit of changes) {
        if (!snapshot || !['light', 'dark'].includes(edit.mode) || !snapshot.fields.some(f => f.id === edit.field) || (edit.value !== '' && !/^#[a-f0-9]{6}(?:[a-f0-9]{2})?$/i.test(edit.value))) throw Error('Invalid color edit');
        pending.set(edit.mode + '.' + edit.field, { ...edit });
      }
      status = { ...status, error: null }; render(); notify(); schedule();
    },
    retry() { status = { ...status, error: null }; notify(); schedule(); },
    async start() {
      stopped = false;
      win.__modularobWorkspaceBackground = workspaceBridge;
      try {
        adopt(await callApi('appearance.get')); if (stopped) return;
        source = new win.EventSource('/modularob-connectors/appearance/events');
        source.onmessage = event => { try { adopt(JSON.parse(event.data)); } catch {} };
        source.onopen = () => { if (pending.size) { status = { ...status, error: null }; schedule(); } };
        source.onerror = () => { if (!stopped) { status = { ...status, syncError: 'Connection interrupted; reconnecting…' }; notify(); } };
        win.addEventListener?.('pagehide', flushOnHide);
      } catch (error) { if (!stopped) { removeBootstrap(); status = { ...status, phase: 'error', error: error.message }; notify(); } }
    },
    stop() { flushOnHide(); stopped = true; clearWorkspace(); if (win.__modularobWorkspaceBackground === workspaceBridge) delete win.__modularobWorkspaceBackground; win.removeEventListener?.('pagehide', flushOnHide); source?.close(); source = null; removeLayer?.(); removeLayer = null; removeBootstrap(); signature = ''; },
  };
}

// Host context is page-local. Only an explicit Obsidian bridge enables auto
// selection; the server atomically preserves manual choices and cancellation.
function modularobVaultContext(win, callApi, changed) {
  let vaultPath = '', stopped = false;
  const active = new Set(), done = new Set(), pending = new Map(), errors = new Map(), failedAt = new Map();
  const hostListeners = new Set();
  let host = { present: false, vaultId: null }, resolving = null, lastHostFailure = 0;
  const publishHost = value => { host = value;for(const listener of hostListeners)listener(host) };
  const resolveHost = () => {
    if (resolving || stopped || !vaultPath || Date.now() - lastHostFailure < 10000) return;
    const path = vaultPath;
    resolving = callApi('vaults', {sessionId:'',vaultPath:path}).then(value => {
      if(!value.hostVaultId)lastHostFailure=Date.now();
      if(!stopped && path===vaultPath)publishHost({present:true,vaultId:value.hostVaultId ?? null});
    }).catch(() => {lastHostFailure=Date.now()}).finally(() => {resolving=null});
  };

  const ensure = sessionId => {
    if (stopped || !vaultPath || typeof sessionId !== 'string' || !sessionId) return Promise.resolve();
    const key = sessionId + '\n' + vaultPath;
    if (done.has(key) || Date.now() - (failedAt.get(key) || 0) < 10000) return Promise.resolve();
    if (pending.has(key)) return pending.get(key);
    const request = callApi('autoSelect', { sessionId, vaultPath }).then(value => {
      done.add(key);failedAt.delete(key);errors.delete(sessionId);if (!stopped) changed(sessionId, value);
    }).catch(error => {
      failedAt.set(key, Date.now());errors.set(sessionId, error.message);if (!stopped) changed(sessionId, null);
    }).finally(() => pending.delete(key));
    pending.set(key, request);return request;
  };
  const bridge = { status: () => ({sessions: [...active], hasContext: !!vaultPath}), update(value) {
    if (stopped || typeof value?.vaultPath !== 'string' || !value.vaultPath) return;
    if(vaultPath !== value.vaultPath) {
      vaultPath = value.vaultPath;lastHostFailure=0;publishHost({present:true,vaultId:null});
    }
    if(!host.vaultId)resolveHost();
    for (const id of active) void ensure(id);
  } };
  return {
    start() { stopped = false;win.__modularobVaultContext = bridge; },
    track(id) { if(typeof id !== 'string' || !id)return () => {};active.add(id);void ensure(id);return () => active.delete(id); },
    ensure,
    getHost: () => host,
    subscribeHost(listener) {hostListeners.add(listener);listener(host);return () => hostListeners.delete(listener)},
    refresh() { done.clear();failedAt.clear();for(const id of active)void ensure(id); },
    error: id => errors.get(id),
    async read(id) { const initial = await callApi('vaults', {sessionId:id});await ensure(id);return vaultPath ? callApi('vaults', {sessionId:id}) : initial; },
    stop() { stopped = true;active.clear();hostListeners.clear();if(win.__modularobVaultContext===bridge)delete win.__modularobVaultContext; },
  };
}

// Match DSH's completed @file grammar, including closed quotes for folders.
function modularobDroppedReferences(entries) {
  if (!Array.isArray(entries) || !entries.length) return null;
  const result = [], seen = new Set();
  for (const entry of entries) {
    if (typeof entry?.path !== 'string' || !/^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(entry.path) ||
      /[\u0000-\u001f\u007f-\u009f"]/.test(entry.path)) return null;
    const path = entry.path.replace(/[\\/]+$/, '') + (entry.directory ? '/' : '');
    if (seen.has(path)) continue;
    seen.add(path);
    const mention = /\s/u.test(path) ? `@"${path}"` : `@${path}`;
    const name = typeof entry.name === 'string' && entry.name ? entry.name : path.replace(/\/$/, '').split(/[\\/]/).pop();
    result.push({ source: 'reference', ref: mention, label: name + (entry.directory ? '/' : ''),
      appearance: entry.directory ? 'folder' : 'file', clipboardText: mention });
  }
  return result;
}

function modularobObsidianDropBridge(win, resolveInput) {
  const type = 'application/x-modularob-obsidian-drag', doc = win.document;
  let active = null, overlay = null, timer, depth = 0, nativeTransfer = null;
  const hide = () => { overlay?.remove(); overlay = null; depth = 0; };
  const showError = () => {
    if (!overlay) {
      overlay = doc.createElement('div'); overlay.className = 'dsoc-obsidian-drop';
      overlay.setAttribute('role', 'status'); doc.body.appendChild(overlay);
    }
    const zh = (doc.documentElement.lang || win.navigator?.language || '').startsWith('zh');
    overlay.textContent = zh ? '暂时无法添加，请打开对话后重新拖入' : 'Cannot add files now. Open a conversation and try again.';
    overlay.classList.toggle('is-error', true);
  };
  const valid = () => active && Date.now() < active.expires;
  const leaveNative = () => {
    if (!nativeTransfer) return;
    // DSH resets its native document-level overlay on leaving the viewport.
    doc.documentElement.dispatchEvent(new win.DragEvent('dragleave', { bubbles: true, dataTransfer: nativeTransfer, clientX: 0, clientY: 0 }));
    nativeTransfer = null;
  };
  const hover = id => {
    if (!valid() || active.id !== id) return false;
    if (!nativeTransfer) {
      // This empty placeholder only drives DSH's native DropOverlay. It is
      // never dropped, uploaded or added to the draft; commit uses real paths.
      nativeTransfer = new win.DataTransfer();
      nativeTransfer.items.add(new win.File([], 'obsidian-reference'));
      doc.documentElement.dispatchEvent(new win.DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: nativeTransfer }));
    }
    return true;
  };
  const commit = id => {
    if (!valid() || id !== active.id) return false;
    const batch = active;
    active = null; leaveNative(); hide(); clearTimeout(timer);
    let accepted = false;
    try {
      const references = modularobDroppedReferences(batch.entries);
      const input = references && resolveInput();
      // Use the same atomic, admission-guarded operation as DSH's native drop.
      if (typeof input?.addFiles === 'function') {
        accepted = input.addFiles(references, []) === true;
        if (accepted) input.focus();
      }
    } catch { /* Never replace a draft or send a message as a fallback. */ }
    if (!accepted) { showError(); timer = setTimeout(hide, 3500); }
    return accepted;
  };
  const ours = event => Array.from(event.dataTransfer?.types || []).includes(type);
  const consume = event => { event.preventDefault(); event.stopImmediatePropagation(); };
  const enter = event => { if (ours(event) && valid()) { consume(event); depth++; hover(active.id); } };
  const over = event => {
    if (!ours(event) || !valid()) return;
    consume(event); event.dataTransfer.dropEffect = 'copy'; hover(active.id);
  };
  const leave = event => { if (ours(event) && --depth <= 0) { leaveNative(); hide(); } };
  const drop = event => {
    if (!ours(event)) return;
    consume(event);
    commit(event.dataTransfer.getData(type));
  };
  const bridge = {
    update(value) {
      if (typeof value?.id !== 'string' || !modularobDroppedReferences(value.entries)) return false;
      leaveNative(); hide(); clearTimeout(timer);
      active = { id: value.id, entries: value.entries, expires: Date.now() + 120000 };
      timer = setTimeout(() => { active = null; leaveNative(); hide(); }, 120000);
      return true;
    },
    hover,
    leave(id) { if (active?.id === id) leaveNative(); },
    commit,
    clear(id) { if (!id || active?.id === id) { active = null; clearTimeout(timer); leaveNative(); hide(); } },
  };
  const listeners = [['dragenter', enter], ['dragover', over], ['dragleave', leave], ['drop', drop]];
  for (const [name, listener] of listeners) doc.addEventListener(name, listener, true);
  win.__modularobObsidianDrag = bridge;
  return () => {
    bridge.clear();
    for (const [name, listener] of listeners) doc.removeEventListener(name, listener, true);
    if (win.__modularobObsidianDrag === bridge) delete win.__modularobObsidianDrag;
  };
}

window.__ModuleLoader__.load({
  id: 'modularob-connectors',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const APPEARANCE_PRESETS = modularobAppearancePresets()
    const { useEffect, useRef, useState } = React

    const NS = 'modularobConnectors'
    const API_PATH = '/modularob-connectors/api'
    const appearanceController = modularobAppearanceController(window, callApi)

    const API_URL = (() => {
      try {
        return new URL(API_PATH, window.location.href).toString()
      } catch {
        return API_PATH
      }
    })()

    const en = {
      'side.label': 'ModularOB Connectors',
      'side.title': 'ModularOB Connectors',
      'vault.rowLabel': 'Obsidian vault',
      'vault.title': 'Vault used for this conversation',
      'vault.choose': 'Choose vault',
      'vault.loading': 'Loading…',
      'vault.none': 'No Obsidian vaults found.',
      'auth.unauthorized': 'Reopen DSH to sign in again.',
      'auth.forbidden': 'DSH denied access. Check your address and owner permissions.',
      'auth.unavailable': 'DSH authentication unavailable. Check DSH and connector versions.',
      'vault.loadFailed': 'Could not read Obsidian vaults.',
      'vault.failed': 'Could not change the Obsidian vault.',
      'vault.unavailable': 'Vault unavailable',
      'vault.stale': 'The previously selected vault is no longer registered. Choose another.',
      'vault.missing': 'missing',
      'vault.back': 'Back to Obsidian vault',
      'vault.clear': 'Clear vault selection',
      'action.retry': 'Retry',
      'profile.summary': 'Vault profile: {source}',
      'profile.bundled': 'bundled default',
      'profile.custom': 'customized',
      'profile.loading': 'Loading vault profile…',
      'profile.save': 'Save',
      'profile.saved': 'Vault profile saved.',
      'profile.saveFailed': 'Could not save the vault profile.',
      'profile.reset': 'Restore default',
      'profile.resetConfirm': 'Replace your edits with the default content?',
      'profile.restore': 'Restore',
      'profile.cancel': 'Cancel',
      'profile.restored': 'Default restored.',
      'profile.tooLong': 'The profile exceeds {max} characters.',
      'profile.loadFailed': 'Could not load the vault profile.',
      'profile.creation.target': 'New-note folder',
      'profile.creation.template': 'Default template',
      'profile.creation.templatePath': 'Template path',
      'profile.creation.templateFolder': 'Template folder',
      'profile.creation.notSet': 'Not set',
      'profile.creation.binding': 'When creating a note: write under {folder} using {template}.',
      'profile.tab.collections': 'Collections',
      'profile.tab.scopes': 'Path rules',
      'profile.tab.templates': 'Templates',
      'profile.tab.creation': 'Creation',
      'profile.tab.body': 'Body & workflow',
      'profile.tab.skills': 'SKILLS',
      'profile.tab.appearance': 'Style',
      'profile.tab.advanced': 'Advanced',
      'profile.skills.summary': 'Bundled skills · {enabled} of {total} enabled',
      'profile.skills.builtin': 'Bundled',
      'profile.skills.enabled': 'Enabled',
      'profile.skills.disabled': 'Disabled',
      'profile.skills.toggle': 'Enable',
      'profile.skills.note': 'Toggles take effect immediately; the next model step sees the updated skill catalog.',
      'profile.skills.saved': 'Skill setting applied.',
      'profile.skills.error': 'Could not load connector skills.',
      'profile.addCollection': 'Add collection',
      'profile.addScope': 'Add path rule',
      'profile.addTemplate': 'Add template',
      'profile.addSection': 'Add section',
      'profile.newCollection': 'New collection',
      'profile.newScope': 'New path rule',
      'profile.newTemplate': 'New template',
      'profile.newSection': 'New section',
      'profile.field.id': 'ID',
      'profile.field.title': 'Title',
      'profile.field.roots': 'Folders',
      'profile.field.aliases': 'Aliases',
      'profile.field.aliasesHelp': 'Separate aliases with commas.',
      'profile.field.fileTypes': 'File types',
      'profile.field.dateSource': 'Date source',
      'profile.field.dateFormat': 'Date format',
      'profile.field.dateProperty': 'Date property',
      'profile.field.paths': 'Paths',
      'profile.field.rules': 'Rules',
      'profile.field.templatePath': 'Template path',
      'profile.field.collection': 'Collection',
      'profile.field.collectionNone': 'None',
      'profile.field.defaultFolder': 'Default new-note folder',
      'profile.field.imageFolder': 'Image/attachment folder',
      'profile.field.defaultTemplate': 'Default template',
      'profile.field.scope': 'Path rule',
      'profile.field.heading': 'Section heading',
      'profile.date.none': 'Not used',
      'profile.date.filename': 'File name',
      'profile.date.frontmatter': 'Property',
      'profile.date.mtime': 'Modified time',
      'profile.selectFolder': 'Choose',
      'profile.vaultRoot': '/ (vault root)',
      'profile.folderTitle': 'Choose a folder',
      'profile.folderSearch': 'Search folders…',
      'profile.folderEmpty': 'No matching folder.',
      'profile.hostVaultUnavailable': 'The current Obsidian vault is not ready. Please check its registration and try again.',
      'profile.pickVaultFirst': 'Choose a validation vault first.',
      'profile.validationVault': 'Validation vault',
      'profile.validationVaultNone': 'No validation vault (syntax only)',
      'profile.enabled': 'Enabled',
      'profile.enabledTitle': 'Enable ModularOB Connectors',
      'profile.enabledOn': 'Connector enabled.',
      'profile.enabledOff': 'Connector disabled. The settings page stays available so you can re-enable it.',
      'profile.enabledFailed': 'Could not change the connector state.',
      'profile.update': 'Update',
      'profile.updating': 'Updating…',
      'profile.updateHint': 'Check npm official latest and update the connector; personal settings are preserved.',
      'profile.updateLatest': 'No newer npm latest release is available (installed {version}).',
      'profile.updateUnsupported': 'One-click update is unavailable for this install: {reason}',
      'profile.updateConfirm': 'Update to {latest}? The confirmed version from npm official replaces the plugin code; profile.md, state.json, and skills.json are preserved and backed up.',
      'profile.updateStarted': 'Update to {version} started; the page will refresh when it finishes.',
      'profile.updateFinished': 'Updated to {version}; reloading the page.',
      'profile.updateRestartRequired': 'Installed {version}. Restart this DSH app to load it.',
      'profile.updateMayHaveStarted': 'The update may have started; refresh the page shortly.',
      'profile.updateFailed': 'Could not check or apply the update.',
      'profile.activeNote': 'Read the active note',
      'profile.activeNoteFailed': 'Could not save the active-note setting.',
      'profile.sourceMode': 'Source',
      'profile.formMode': 'Form',
      'profile.sourceHint': 'Source mode edits the saved profile exactly. Switching back to the form reparses it.',
      'profile.sourceSaved': 'Source saved.',
      'profile.parseError': 'Could not parse the current profile:',
      'profile.unsaved': 'Unsaved changes',
      'profile.discardConfirm': 'Discard unsaved changes?',
      'profile.deleteConfirm': 'Delete “{name}”?',
      'profile.addPath': 'Add path',
      'profile.addRule': 'Add rule',
      'profile.remove': 'Remove',
      'profile.advancedHint': 'Unknown fields and parser warnings appear here. Use Source for the raw profile.',
    }

    const zh = {
      'side.label': 'ModularOB 连接器',
      'side.title': 'ModularOB 连接器',
      'vault.rowLabel': 'Obsidian 仓库',
      'vault.title': '当前对话使用的仓库',
      'vault.choose': '选择仓库',
      'vault.loading': '加载中…',
      'vault.none': '未找到 Obsidian 仓库。',
      'auth.unauthorized': '请重新打开 DSH 以恢复登录。',
      'auth.forbidden': 'DSH 拒绝访问，请检查访问地址和所有者权限。',
      'auth.unavailable': 'DSH 认证服务不可用，请检查 DSH 和连接器版本。',
      'vault.loadFailed': '无法读取 Obsidian 仓库列表。',
      'vault.failed': '无法切换 Obsidian 仓库。',
      'vault.unavailable': '仓库不可用',
      'vault.stale': '之前选择的仓库已不在 Obsidian 中，请重新选择。',
      'vault.missing': '缺失',
      'vault.back': '返回 Obsidian 仓库',
      'vault.clear': '取消仓库选择',
      'action.retry': '重试',
      'profile.summary': '仓库说明：{source}',
      'profile.bundled': '内置默认',
      'profile.custom': '已自定义',
      'profile.loading': '正在加载仓库说明…',
      'profile.save': '保存',
      'profile.saved': '仓库说明已保存。',
      'profile.saveFailed': '无法保存仓库说明。',
      'profile.reset': '恢复默认',
      'profile.resetConfirm': '用默认内容覆盖你的修改？',
      'profile.restore': '恢复',
      'profile.cancel': '取消',
      'profile.restored': '已恢复默认。',
      'profile.tooLong': '仓库说明超过 {max} 个字符。',
      'profile.loadFailed': '无法加载仓库说明。',
      'profile.creation.target': '新建目录',
      'profile.creation.template': '默认模板',
      'profile.creation.templatePath': '模板路径',
      'profile.creation.templateFolder': '模板所在目录',
      'profile.creation.notSet': '未设置',
      'profile.creation.binding': '新建笔记时：在 {folder} 下创建，使用 {template}。',
      'profile.tab.collections': '资料类型',
      'profile.tab.scopes': '路径规则',
      'profile.tab.templates': '模板',
      'profile.tab.creation': '创建默认',
      'profile.tab.body': '正文 / 工作流',
      'profile.tab.skills': 'SKILLS',
      'profile.tab.appearance': '样式',
      'profile.tab.advanced': '高级',
      'profile.skills.summary': '内置技能 · 已启用 {enabled} / {total}',
      'profile.skills.builtin': '内置',
      'profile.skills.enabled': '已启用',
      'profile.skills.disabled': '已关闭',
      'profile.skills.toggle': '启用',
      'profile.skills.note': '开关立即生效；下一条消息会使用新的技能列表。',
      'profile.skills.saved': '技能设置已生效。',
      'profile.skills.error': '无法加载连接器技能。',
      'profile.addCollection': '添加资料类型',
      'profile.addScope': '添加路径规则',
      'profile.addTemplate': '添加模板',
      'profile.addSection': '添加章节',
      'profile.newCollection': '新资料类型',
      'profile.newScope': '新路径规则',
      'profile.newTemplate': '新模板',
      'profile.newSection': '新章节',
      'profile.field.id': 'ID',
      'profile.field.title': '标题',
      'profile.field.roots': '目录',
      'profile.field.aliases': '别名',
      'profile.field.aliasesHelp': '多个别名用逗号分隔。',
      'profile.field.fileTypes': '文件类型',
      'profile.field.dateSource': '日期来源',
      'profile.field.dateFormat': '日期格式',
      'profile.field.dateProperty': '日期属性',
      'profile.field.paths': '路径',
      'profile.field.rules': '规则',
      'profile.field.templatePath': '模板路径',
      'profile.field.collection': '所属资料类型',
      'profile.field.collectionNone': '不关联',
      'profile.field.defaultFolder': '默认新建目录',
      'profile.field.imageFolder': '图片/附件目录',
      'profile.field.defaultTemplate': '默认模板',
      'profile.field.scope': '路径规则',
      'profile.field.heading': '章节标题',
      'profile.date.none': '不使用',
      'profile.date.filename': '文件名',
      'profile.date.frontmatter': '属性',
      'profile.date.mtime': '修改时间',
      'profile.selectFolder': '选择',
      'profile.vaultRoot': '/（仓库根目录）',
      'profile.folderTitle': '选择文件夹',
      'profile.folderSearch': '搜索文件夹…',
      'profile.folderEmpty': '没有匹配的文件夹。',
      'profile.hostVaultUnavailable': '当前 Obsidian 仓库尚未就绪，请检查仓库注册及目录是否可访问后重试。',
      'profile.pickVaultFirst': '请先选择“用于选择路径的仓库”。',
      'profile.validationVault': '用于选择路径的仓库',
      'profile.validationVaultNone': '未选择仓库（仅语法校验）',
      'profile.enabled': '启用',
      'profile.enabledTitle': '启用 ModularOB 连接器',
      'profile.enabledOn': '连接器已启用。',
      'profile.enabledOff': '连接器已关闭；设置页仍保留，可随时重新开启。',
      'profile.enabledFailed': '无法切换连接器状态。',
      'profile.update': '更新',
      'profile.updating': '更新中…',
      'profile.updateHint': '从 npm 官方源检查最新版并更新连接器；个人设置会保留。',
      'profile.updateLatest': '暂无更新的 npm 正式版（当前 {version}）。',
      'profile.updateUnsupported': '当前安装无法一键更新：{reason}',
      'profile.updateConfirm': '更新到 {latest}？将从 npm 官方源安装已确认的版本；profile.md、state.json、skills.json 等个人设置会保留并备份。',
      'profile.updateStarted': '已开始更新到 {version}；完成后页面会刷新。',
      'profile.updateFinished': '已更新到 {version}；即将刷新页面。',
      'profile.updateRestartRequired': '已安装 {version}，请重启当前 DSH 应用以加载新版。',
      'profile.updateMayHaveStarted': '更新可能已开始；请稍后刷新页面。',
      'profile.updateFailed': '检查或执行更新失败。',
      'profile.activeNote': '读取当前活动笔记',
      'profile.activeNoteFailed': '无法保存活动笔记设置。',
      'profile.sourceMode': '源码',
      'profile.formMode': '表单',
      'profile.sourceHint': '源码模式直接编辑已保存的 profile；切回表单会重新解析。',
      'profile.sourceSaved': '源码已保存。',
      'profile.parseError': '无法解析当前 profile：',
      'profile.unsaved': '有未保存修改',
      'profile.discardConfirm': '放弃未保存的修改？',
      'profile.deleteConfirm': '确定删除“{name}”？',
      'profile.addPath': '添加路径',
      'profile.addRule': '添加规则',
      'profile.remove': '删除',
      'profile.advancedHint': '这里显示未识别字段和解析警告；原始 profile 请用“源码”。',
    }


    // Per-session vault selection shared by the menu row and the model label.
    const vaultContext = modularobVaultContext(window, callApi, (sessionId, value) => {
      if (value) { setConnectorEnabled(value.enabled !== false);publishSelection(sessionId, value.selectedId ?? '') }
      for (const listener of [...selectionListeners]) listener()
    })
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

    // The connector's master switch is shared by the settings panel, the menu
    // row, and the trigger logo. The Host is authoritative; these stores only
    // keep the mounted client surfaces in sync.
    const connectorEnabledStore = { value: true, listeners: new Set() }

    function setConnectorEnabled(value) {
      const next = value !== false
      if (connectorEnabledStore.value === next) return
      connectorEnabledStore.value = next
      if (next) vaultContext.refresh()
      for (const listener of [...connectorEnabledStore.listeners]) listener()
    }

    function useConnectorEnabled() {
      const [value, setValue] = useState(connectorEnabledStore.value)
      useEffect(() => {
        const listener = () => setValue(connectorEnabledStore.value)
        connectorEnabledStore.listeners.add(listener)
        listener()
        return () => { connectorEnabledStore.listeners.delete(listener) }
      }, [])
      return value
    }

    class ApiError extends Error {
      constructor(code, message) {
        super(message)
        this.name = 'ApiError'
        this.code = code
      }
    }

    function loadErrorKey(error, fallback) {
      switch (error?.code) {
        case 'unauthorized': return 'auth.unauthorized'
        case 'forbidden': return 'auth.forbidden'
        case 'host-auth-unavailable': return 'auth.unavailable'
        default: return fallback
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
          keepalive: method === 'appearance.patch',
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
      if (response.status === 401) throw new ApiError('unauthorized', 'unauthorized')
      if (response.status === 403) throw new ApiError('forbidden', 'forbidden')
      if (response.status === 503 && (raw.trim() === 'authentication unavailable' || body?.error?.code === 'host-auth-unavailable')) {
        throw new ApiError('host-auth-unavailable', 'authentication unavailable')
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
      const [loadError, setLoadError] = useState(null)
      const [vaults, setVaults] = useState([])
      const [selectedId, setSelectedId] = useState('')
      const [stale, setStale] = useState(false)
      const [open, setOpen] = useState(false)
      const [pending, setPending] = useState(false)
      const alive = useRef(true)
      const connectorEnabled = useConnectorEnabled()

      const load = () => {
        setPhase('loading')
        return vaultContext.read(sessionId)
          .then((value) => {
            if (!alive.current) return
            setConnectorEnabled(value.enabled !== false)
            setVaults(Array.isArray(value.vaults) ? value.vaults : [])
            setSelectedId(typeof value.selectedId === 'string' ? value.selectedId : '')
            setStale(value.stale === true)
            setPhase('ready')
            publishSelection(sessionId, typeof value.selectedId === 'string' ? value.selectedId : '')
          })
          .catch((error) => {
            if (!alive.current) return
            setLoadError(loadErrorKey(error, 'vault.loadFailed'))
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
        const off = subscribeSelection(() => { const id = selectionBySession.get(sessionId);if (id !== undefined) {setSelectedId(id);setStale(false)} })
        return () => { alive.current = false;off() }
      }, [sessionId])

      if (!connectorEnabled) return null

      const selected = vaults.find(vault => vault.id === selectedId)
      const value = (() => {
        if (phase === 'loading') return t('vault.loading')
        if (phase === 'error') return t(loadError)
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
            console.error('modularob-connectors: vault clear failed', error)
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
            console.error('modularob-connectors: vault select failed', error)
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
          h('span', { key: 'label', className: 'dsoc-option-label' }, t(loadError)),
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
      const [autoError, setAutoError] = useState(null)
      const connectorEnabled = useConnectorEnabled()

      useEffect(() => {
        if (placement !== 'trigger') return undefined
        let alive = true
        const cached = selectionBySession.get(sessionId)
        if (cached !== undefined) setSelectedId(cached)
        vaultContext.read(sessionId)
          .then((value) => {
            if (!alive) return
            setConnectorEnabled(value.enabled !== false)
            const id = typeof value.selectedId === 'string' ? value.selectedId : ''
            publishSelection(sessionId, id)
            setSelectedId(id)
          })
          .catch(() => { /* the label stays without a logo */ })
        const off = subscribeSelection(() => {
          const next = selectionBySession.get(sessionId)
          if (next !== undefined) setSelectedId(next)
          setAutoError(vaultContext.error(sessionId) || null)
        })
        return () => { alive = false; off() }
      }, [sessionId, placement])

      const name = h('span', { key: 'name', className: 'dsoc-model-name' }, model?.name ?? model?.id ?? '')
      const badgeText = typeof model?.badge?.text === 'string' ? model.badge.text : ''
      const badge = badgeText.length > 0
        ? h('span', { key: 'badge', className: 'dsoc-model-badge' }, badgeText)
        : null
      const logo = connectorEnabled && placement === 'trigger' && selectedId.length > 0
        ? h(ObsidianLogo, { key: 'logo', size: 14 })
        : null
      const children = placement === 'trigger'
        ? [logo, badge, name, autoError && !selectedId ? h('span', {key:'vault-warning',role:'status',title:'当前仓库无法自动关联，请在模型菜单中选择仓库。'}, '⚠') : null]
        : [name, badge]
      return h('span', { className: 'dsoc-model' }, children)
    }

    const TABS = ['collections', 'scopes', 'templates', 'creation', 'body', 'skills', 'appearance', 'advanced']

    function cloneModel(model) {
      return JSON.parse(JSON.stringify(model))
    }

    function Field({ label, help, children }) {
      return h('label', { className: 'dsoc-field' }, [
        h('span', { key: 'label', className: 'dsoc-field-label' }, label),
        ...Array.isArray(children) ? children : [children],
        help ? h('span', { key: 'help', className: 'dsoc-field-help' }, help) : null,
      ])
    }

    function TextField({ label, value, onChange, placeholder, help }) {
      return h(Field, { label, help }, h('input', {
        className: 'dsoc-input',
        value: value ?? '',
        placeholder: placeholder ?? '',
        onChange: event => onChange(event.target.value),
      }))
    }

    function SelectField({ label, value, onChange, options }) {
      return h(Field, { label }, h('select', {
        className: 'dsoc-select',
        value: value ?? '',
        onChange: event => onChange(event.target.value),
      }, options.map(option => h('option', { key: option.value, value: option.value }, option.label))))
    }

    function SinglePathField({ t, label, value, onChange, onPick }) {
      return h(Field, { label }, h('div', { className: 'dsoc-row-line' }, [
        h('input', {
          key: 'input',
          className: 'dsoc-input',
          value: value ?? '',
          placeholder: 'Documents/...',
          onChange: event => onChange(event.target.value),
        }),
        h('button', {
          key: 'pick',
          type: 'button',
          className: 'dsoc-btn dsoc-btn--small',
          onClick: () => onPick(path => onChange(path)),
        }, t('profile.selectFolder')),
      ]))
    }

    function TrashIcon({ size = 14 }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      }, [
        h('path', { key: 'lid', d: 'M3 6h18' }),
        h('path', { key: 'top', d: 'M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2' }),
        h('path', { key: 'body', d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' }),
        h('path', { key: 'line1', d: 'M10 11v6' }),
        h('path', { key: 'line2', d: 'M14 11v6' }),
      ])
    }

    function PathRows({ t, label, values, onChange, onPick, placeholder, allowGlob }) {
      const list = Array.isArray(values) ? values : []
      const setAt = (index, value) => {
        const next = [...list]
        next[index] = value
        onChange(next)
      }
      return h('div', { className: 'dsoc-field' }, [
        h('span', { key: 'label', className: 'dsoc-field-label' }, label),
        ...list.map((value, index) => h('div', { key: `path-${index}`, className: 'dsoc-row-line' }, [
          h('input', {
            key: 'input',
            className: 'dsoc-input',
            value,
            placeholder: placeholder ?? (allowGlob ? 'Documents/**' : 'Documents/...'),
            onChange: event => setAt(index, event.target.value),
          }),
          h('button', {
            key: 'pick',
            type: 'button',
            className: 'dsoc-btn dsoc-btn--small',
            onClick: () => onPick(path => setAt(index, allowGlob ? (path.length === 0 ? '**' : `${path}/**`) : path)),
          }, t('profile.selectFolder')),
          h('button', {
            key: 'remove',
            type: 'button',
            className: 'dsoc-btn dsoc-btn--small dsoc-icon-btn',
            title: t('profile.remove'),
            'aria-label': t('profile.remove'),
            onClick: () => onChange(list.filter((_, item) => item !== index)),
          }, h(TrashIcon, { key: 'icon' })),
        ])),
        h('button', {
          key: 'add',
          type: 'button',
          className: 'dsoc-add',
          onClick: () => onChange([...list, '']),
        }, `+ ${t('profile.addPath')}`),
      ])
    }

    function Card({ title, onRemove, removeLabel = 'Remove', children }) {
      return h('section', { className: 'dsoc-card' }, [
        h('header', { key: 'head', className: 'dsoc-card-head' }, [
          h('span', { key: 'title', className: 'dsoc-card-title' }, title),
          onRemove ? h('button', {
            key: 'remove',
            type: 'button',
            className: 'dsoc-btn dsoc-btn--small dsoc-icon-btn',
            title: removeLabel,
            'aria-label': removeLabel,
            onClick: onRemove,
          }, h(TrashIcon, { key: 'icon' })) : null,
        ]),
        ...Array.isArray(children) ? children : [children],
      ])
    }

    function FolderPickerModal({ t, picker, onChoose, onClose }) {
      const [query, setQuery] = useState('')
      const folders = picker.folders ?? []
      const filtered = query.trim().length === 0
        ? folders
        : folders.filter(folder => folder.toLowerCase().includes(query.trim().toLowerCase()))
      return h('div', { className: 'dsoc-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('profile.selectFolder') }, [
        h('div', { key: 'card', className: 'dsoc-modal-card' }, [
          h('div', { key: 'head', className: 'dsoc-card-head' }, [
            h('span', { key: 'title', className: 'dsoc-card-title' }, t('profile.folderTitle')),
            h('button', { key: 'close', type: 'button', className: 'dsoc-btn dsoc-btn--small', onClick: onClose }, t('profile.cancel')),
          ]),
          h('input', {
            key: 'search',
            className: 'dsoc-input',
            value: query,
            placeholder: t('profile.folderSearch'),
            'aria-label': t('profile.folderSearch'),
            onChange: event => setQuery(event.target.value),
          }),
          picker.loading
            ? h('div', { key: 'loading', className: 'dsoc-muted' }, t('profile.loading'))
            : h('div', { key: 'list', className: 'dsoc-modal-list' }, [
              h('button', {
                key: 'root',
                type: 'button',
                className: 'dsoc-modal-item',
                onClick: () => onChoose(''),
              }, t('profile.vaultRoot')),
              ...filtered.map(folder => h('button', {
                key: folder,
                type: 'button',
                className: 'dsoc-modal-item',
                onClick: () => onChoose(folder),
              }, folder)),
              filtered.length === 0 ? h('div', { key: 'empty', className: 'dsoc-muted' }, t('profile.folderEmpty')) : null,
            ]),
        ]),
      ])
    }

    // Lucide rotate-ccw, ISC license: docs/LUCIDE-LICENSE.txt.
    function RotateCcwIcon() {
      return h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: false, className: 'lucide lucide-rotate-ccw' }, [
        h('path', { key: 'arc', d: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8' }),
        h('path', { key: 'arrow', d: 'M3 3v5h5' }),
      ])
    }

    function AppearanceSettings({ t }) {
      const chinese = t('profile.tab.appearance') === '样式'
      const text = chinese ? {
        title: '界面配色', hint: '修改后自动保存并立即生效。主内容和侧栏使用默认底色，其他空白项跟随 DSH；背景图片效果优先，浅色/深色模式仍由 DSH 决定。',
        light: '浅色配色', dark: '深色配色', follow: '重置为默认配色', opacity: '不透明度', pickColor: '选择颜色', choose: '选择预设…', invalid: '请输入 #RRGGBB 或 #RRGGBBAA；留空使用默认配色。', unsupported: '当前 DSH 未提供原生主题覆盖接口；配色不会应用。', shared: '弹窗/浮层颜色也会影响共用该令牌的组件。侧栏配色会统一其材质和渐变，遮罩、文字、按钮状态保持 DSH 设置。', reload: '重新读取', retry: '重试保存', failed: '自动保存失败，修改已保留，请重试。',
      } : {
        title: 'Interface colors', hint: 'Changes apply and save automatically. Page/sidebar use default colors; other empty fields follow DSH. Workspace images take priority; DSH controls light/dark mode.',
        light: 'Light palette', dark: 'Dark palette', follow: 'Reset to defaults', opacity: 'Opacity', pickColor: 'Choose color', choose: 'Choose preset…', invalid: 'Enter #RRGGBB or #RRGGBBAA; leave blank for the default palette.', unsupported: 'This DSH version has no native theme override API; colors will not be applied.', shared: 'Dialog colors also affect shared elevated surfaces. Sidebar colors unify its materials and gradients. Text, masks and interaction states retain DSH settings.', reload: 'Reload', retry: 'Retry', failed: 'Automatic save failed. Your edits are retained; please retry.',
      }
      const copy = value => JSON.parse(JSON.stringify(value))
      const fieldId = React.useId()
      const [status, setStatus] = useState(appearanceController.get)
      const [draft, setDraft] = useState(() => status.appearance ? copy(status.appearance) : null)
      const [mode, setMode] = useState('light')
      const invalidFields = useRef(new Map())
      useEffect(() => {
        const adopt = next => {
          setStatus(next)
          if (next.appearance) {
            const value = copy(next.appearance)
            for (const [key, color] of invalidFields.current) { const [scheme, field] = key.split('.'); value[scheme][field] = color }
            setDraft(value)
          }
        }
        adopt(appearanceController.get())
        return appearanceController.subscribe(adopt)
      }, [])
      if (status.phase === 'error') return h('div', { className: 'dsoc-notice dsoc-notice--error' }, [status.error, h('button', { className: 'dsoc-btn', onClick: () => void appearanceController.start() }, text.reload)])
      if (!draft || !status.snapshot) return h('p', { className: 'dsoc-note' }, 'Loading…')
      const valid = value => ['light', 'dark'].every(scheme => Object.values(value[scheme]).every(v => v === '' || /^#[a-f0-9]{6}(?:[a-f0-9]{2})?$/i.test(v)))
      const busy = !status.supported || !!status.snapshot.warning
      const updateColor = (scheme, field, value) => {
        const key = scheme + '.' + field
        setDraft(previous => ({ ...previous, [scheme]: { ...previous[scheme], [field]: value } }))
        if (value === '' || /^#[a-f0-9]{6}(?:[a-f0-9]{2})?$/i.test(value)) {
          invalidFields.current.delete(key); appearanceController.edit([{ mode: scheme, field, value }])
        } else invalidFields.current.set(key, value)
      }
      const preset = name => {
        const selected = APPEARANCE_PRESETS.find(item => item.id === name)
        if (!selected) return
        invalidFields.current.clear()
        appearanceController.edit(['light','dark'].flatMap(scheme => status.snapshot.fields.map(field => ({ mode: scheme, field: field.id, value: selected.palettes[scheme][field.id] ?? '' }))))
      }
      return h('section', { className: 'dsoc-appearance', 'data-modularob-appearance': '' }, [
        h('h3', { key: 'title' }, text.title),
        h('p', { key: 'hint', className: 'dsoc-field-help' }, text.hint),
        !status.supported ? h('p', { key: 'unsupported', className: 'dsoc-notice dsoc-notice--error' }, text.unsupported) : null,
        status.snapshot.warning ? h('p', { key: 'warning', className: 'dsoc-notice dsoc-notice--error' }, status.snapshot.warning) : null,
        status.syncError ? h('p', { key: 'connection', className: 'dsoc-muted' }, status.syncError) : null,
        status.error ? h('div', { key: 'save-error', role: 'alert', className: 'dsoc-notice dsoc-notice--error' }, [text.failed, h('button', { className: 'dsoc-btn', onClick: () => appearanceController.retry() }, text.retry)]) : null,
        h('div', { key: 'modes', className: 'dsoc-appearance-actions' }, [
          ...['light','dark'].map(scheme => h('button', { key: scheme, className: `dsoc-btn${scheme === mode ? ' dsoc-btn--primary' : ''}`, 'aria-pressed': scheme === mode, onClick: () => setMode(scheme) }, text[scheme])),
          h('select', { key: 'preset', className: 'dsoc-select dsoc-select--compact', value: '', disabled: busy, 'aria-label': text.choose, onChange: e => { if(e.target.value) preset(e.target.value) } }, [h('option', { value: '', key: '' }, text.choose), ...APPEARANCE_PRESETS.map(item => h('option', { value: item.id, key: item.id }, chinese ? item.zh : item.en))]),
        ]),
        ...status.snapshot.fields.map(field => {
          const value = draft[mode][field.id];
          const label = chinese ? field.zh : field.en;
          const parts = modularobColorParts(value, mode === 'dark' ? '#202124' : '#ffffff');
          return h('div', { key: field.id, className: 'dsoc-appearance-row' }, [
            h('label', { key: 'label', htmlFor: `${fieldId}-color-${mode}-${field.id}` }, label),
            h('div', { key: 'controls', className: 'dsoc-appearance-color-controls' }, [
              h('label', { key: 'picker', className: 'dsoc-color-swatch', title: `${label} · ${text.pickColor}` }, [
                h('span', { key: 'paint', 'aria-hidden': true, style: { '--dsoc-swatch-color': /^#[a-f0-9]{6}(?:[a-f0-9]{2})?$/i.test(value) ? value : 'transparent' } }),
                h('input', { key: 'input', type: 'color', value: parts.hex, disabled: busy, 'aria-label': `${label} ${text[mode]} · ${text.pickColor}`, onChange: e => { updateColor(mode,field.id,e.target.value+(parts.alpha===255?'':parts.alpha.toString(16).padStart(2,'0'))) } }),
              ]),
              h('input', { key: 'hex', id: `${fieldId}-color-${mode}-${field.id}`, className: 'dsoc-input', value, placeholder: '', maxLength: 9, disabled: busy, 'aria-invalid': value !== '' && !/^#[a-f0-9]{6}(?:[a-f0-9]{2})?$/i.test(value), onChange: e => { updateColor(mode,field.id,e.target.value) } }),
              h('button', { key: 'reset', className: 'dsoc-btn dsoc-color-reset', title: text.follow, 'aria-label': `${label} · ${text.follow}`, disabled: busy || !value, onClick: () => { updateColor(mode,field.id,'') } }, h(RotateCcwIcon)),
            ]),
            h('div', { key: 'opacity', className: 'dsoc-appearance-opacity' }, [
              h('label', { key: 'label', htmlFor: `${fieldId}-opacity-${mode}-${field.id}` }, text.opacity),
              h('input', { key: 'range', id: `${fieldId}-opacity-${mode}-${field.id}`, type: 'range', min: 0, max: 100, step: 1, value: parts.percent, disabled: busy || !/^#[a-f0-9]{6}(?:[a-f0-9]{2})?$/i.test(value), 'aria-label': `${label} · ${text.opacity}`, 'aria-valuetext': `${parts.percent}%`, onChange: e => { updateColor(mode,field.id,modularobWithOpacity(value,e.target.value,parts.hex)) } }),
              h('output', { key: 'value', htmlFor: `${fieldId}-opacity-${mode}-${field.id}` }, `${parts.percent}%`),
            ]),
          ]);
        }),
        h('p', { key: 'shared', className: 'dsoc-field-help' }, text.shared),
        !valid(draft) ? h('p', { key: 'invalid', className: 'dsoc-notice dsoc-notice--error' }, text.invalid) : null,

      ])
    }

    // Keep the toolbar/tabs outside the scroll viewport so transparent tabs
    // never share their painted area with the scrolling settings content.
    function SettingsLayout({ toolbar, children }) {
      return h('div', { className: 'dsoc-settings' }, [
        toolbar ? h('div', { key: 'header', className: 'dsoc-sticky' }, toolbar) : null,
        h('div', { key: 'scroll', className: 'dsoc-settings-scroll' }, children),
      ])
    }

    function ProfileSettings(props) {
      const { view = 'page', t } = props
      const [phase, setPhase] = useState('loading')
      const [loadError, setLoadError] = useState(null)
      const [payload, setPayload] = useState(null)
      const [draft, setDraft] = useState(null)
      const [tab, setTab] = useState('collections')
      const [notice, setNotice] = useState(null)
      const [pending, setPending] = useState(false)
      const [dirty, setDirty] = useState(false)
      const [sourceMode, setSourceMode] = useState(false)
      const [sourceText, setSourceText] = useState('')
      const [settings, setSettings] = useState({ activeNote: true, enabled: true })
      const [vaults, setVaults] = useState([])
      const [validationVaultId, setValidationVaultId] = useState('')
      const [hostVault, setHostVault] = useState(vaultContext.getHost)
      const effectiveVaultId = hostVault.present ? hostVault.vaultId || '' : validationVaultId
      useEffect(() => vaultContext.subscribeHost(setHostVault), [])
      const [skillsData, setSkillsData] = useState(null)
      const [skillsError, setSkillsError] = useState(false)
      const [skillsPending, setSkillsPending] = useState(() => new Set())
      const [updatePending, setUpdatePending] = useState(false)
      const [picker, setPicker] = useState(null)
      const alive = useRef(true)

      const load = () => {
        setPhase('loading')
        return Promise.all([
          callApi('profile.model.get'),
          callApi('settings.get'),
          callApi('vaults', { sessionId: '' }),
          callApi('skills.list').catch(() => null),
        ])
          .then(([profileValue, settingsValue, vaultValue, skillsValue]) => {
            if (!alive.current) return
            setPayload(profileValue)
            setDraft(profileValue.model === null ? null : cloneModel(profileValue.model))
            setSettings(settingsValue)
            setConnectorEnabled(settingsValue.enabled !== false)
            if (skillsValue === null) setSkillsError(true)
            else {
              setSkillsData(skillsValue)
              setSkillsError(false)
            }
            const list = Array.isArray(vaultValue.vaults) ? vaultValue.vaults : []
            setVaults(list)
            const first = list.find(vault => vault.exists) ?? list[0]
            setValidationVaultId(first?.id ?? '')
            if (profileValue.error !== null && profileValue.error !== undefined) {
              setSourceMode(true)
              setSourceText(profileValue.text ?? '')
            }
            setPhase('ready')
          })
          .catch((error) => {
            if (!alive.current) return
            setLoadError(loadErrorKey(error, 'profile.loadFailed'))
            setPhase('error')
          })
      }

      useEffect(() => {
        alive.current = true
        void load()
        return () => { alive.current = false }
      }, [])

      if (view === 'summary') {
        if (phase === 'error') return h('span', { className: 'dsoc-cfg-summary' }, t(loadError))
        return h('span', { className: 'dsoc-cfg-summary' }, payload === null
          ? t('profile.loading')
          : t('profile.summary', {
            source: payload.source === 'custom' ? t('profile.custom') : t('profile.bundled'),
          }))
      }

      if (phase === 'loading') return h('div', { className: 'dsoc-note' }, t('profile.loading'))
      if (phase === 'error') {
        return h(SettingsLayout, {}, [
          h('p', { key: 'msg', className: 'dsoc-notice dsoc-notice--error' }, t(loadError)),
          h('button', { key: 'retry', type: 'button', className: 'dsoc-btn', onClick: () => void load() }, t('action.retry')),
        ])
      }

      const update = (mutator) => {
        setDraft(previous => {
          if (previous === null) return previous
          const next = cloneModel(previous)
          mutator(next)
          return next
        })
        setDirty(true)
        setNotice(null)
      }

      const openPicker = (apply) => {
        if (effectiveVaultId.length === 0) {
          setNotice({ kind: 'error', text: t(hostVault.present ? 'profile.hostVaultUnavailable' : 'profile.pickVaultFirst') })
          return
        }
        setPicker({ folders: null, loading: true, apply })
        callApi('vault.folders', { vaultId: effectiveVaultId })
          .then(value => {
            if (!alive.current) return
            setPicker(previous => previous === null ? previous : ({ ...previous, folders: value.folders ?? [], loading: false }))
          })
          .catch(error => {
            if (!alive.current) return
            setPicker(null)
            setNotice({ kind: 'error', text: error instanceof Error ? error.message : t('profile.loadFailed') })
          })
      }

      const save = () => {
        if (draft === null) return
        setPending(true)
        setNotice(null)
        callApi('profile.model.save', { model: draft })
          .then(value => {
            if (!alive.current) return
            if (value.saved === false) {
              setNotice({ kind: 'error', text: (value.errors ?? []).join('；') || t('profile.saveFailed') })
              return
            }
            setPayload(value)
            setDraft(value.model === null ? null : cloneModel(value.model))
            setDirty(false)
            setNotice({ kind: 'success', text: t('profile.saved') })
          })
          .catch(error => {
            if (!alive.current) return
            setNotice({ kind: 'error', text: error instanceof Error && error.message.length > 0 ? error.message : t('profile.saveFailed') })
          })
          .finally(() => { if (alive.current) setPending(false) })
      }

      const saveSource = () => {
        setPending(true)
        setNotice(null)
        callApi('profile.set', { text: sourceText })
          .then(() => callApi('profile.model.get'))
          .then(value => {
            if (!alive.current) return
            setPayload(value)
            setDraft(value.model === null ? null : cloneModel(value.model))
            setDirty(false)
            setNotice({ kind: 'success', text: t('profile.sourceSaved') })
          })
          .catch(error => {
            if (!alive.current) return
            setNotice({ kind: 'error', text: error instanceof Error && error.message.length > 0 ? error.message : t('profile.saveFailed') })
          })
          .finally(() => { if (alive.current) setPending(false) })
      }

      const toggleActiveNote = (enabled) => {
        const previous = settings.activeNote
        setSettings(value => ({ ...value, activeNote: enabled }))
        callApi('settings.set', { activeNote: enabled }).catch(() => {
          setSettings(value => ({ ...value, activeNote: previous }))
          setNotice({ kind: 'error', text: t('profile.activeNoteFailed') })
        })
      }

      const runUpdate = () => {
        if (updatePending) return
        setUpdatePending(true)
        setNotice(null)
        let applying = false
        callApi('update.check')
          .then(info => {
            if (!alive.current) return null
            if (!info.supported) {
              setNotice({ kind: 'error', text: t('profile.updateUnsupported', { reason: info.reason ?? '' }) })
              return null
            }
            if (!info.updateAvailable) {
              setNotice({ kind: 'success', text: t('profile.updateLatest', { version: info.currentVersion }) })
              return null
            }
            if (!window.confirm(t('profile.updateConfirm', { latest: info.latestVersion }))) return null
            applying = true
            setNotice({ kind: 'success', text: t('profile.updateStarted', { version: info.latestVersion }) })
            return callApi('update.apply', { version: info.latestVersion })
          })
          .then(result => {
            if (result === null || result === undefined || !alive.current) return
            const needsRestart = result.result?.result?.application === 'restart-required'
            setNotice({ kind: 'success', text: t(needsRestart ? 'profile.updateRestartRequired' : 'profile.updateFinished', { version: result.latestVersion ?? '' }) })
            if (!needsRestart) setTimeout(() => { window.location.reload() }, 2500)
          })
          .catch(error => {
            if (!alive.current) return
            if (applying && !(error instanceof ApiError && error.code.startsWith('update-'))) {
              setNotice({ kind: 'error', text: t('profile.updateMayHaveStarted') })
              setTimeout(() => { window.location.reload() }, 5000)
              return
            }
            setNotice({ kind: 'error', text: error instanceof Error && error.message.length > 0 ? error.message : t('profile.updateFailed') })
          })
          .finally(() => { if (alive.current) setUpdatePending(false) })
      }

      const toggleEnabled = (enabled) => {
        const previous = settings
        setSettings(value => ({ ...value, enabled }))
        callApi('settings.set', { enabled })
          .then(value => {
            if (!alive.current) return
            setSettings(value)
            setConnectorEnabled(value.enabled !== false)
            setNotice({
              kind: 'success',
              text: value.enabled === false ? t('profile.enabledOff') : t('profile.enabledOn'),
            })
          })
          .catch(error => {
            if (!alive.current) return
            setSettings(previous)
            setNotice({ kind: 'error', text: error instanceof Error && error.message.length > 0 ? error.message : t('profile.enabledFailed') })
          })
      }

      const toggleSkill = (name, enabled) => {
        if (skillsPending.has(name)) return
        setSkillsPending(previous => new Set(previous).add(name))
        callApi('skills.setEnabled', { name, enabled })
          .then(value => {
            if (!alive.current) return
            setSkillsData(value)
            setNotice({ kind: 'success', text: t('profile.skills.saved') })
          })
          .catch(error => {
            if (!alive.current) return
            setNotice({ kind: 'error', text: error instanceof Error && error.message.length > 0 ? error.message : t('profile.skills.error') })
          })
          .finally(() => {
            if (!alive.current) return
            setSkillsPending(previous => {
              const next = new Set(previous)
              next.delete(name)
              return next
            })
          })
      }

      const enterSource = () => {
        if (dirty && !window.confirm(t('profile.discardConfirm'))) return
        setDirty(false)
        setSourceMode(true)
        setSourceText(payload?.text ?? '')
        setNotice(null)
      }

      const exitSource = () => {
        if (dirty && !window.confirm(t('profile.discardConfirm'))) return
        void load()
        setSourceMode(false)
        setNotice(null)
      }

      const resetDefault = () => {
        if (!window.confirm(t('profile.resetConfirm'))) return
        setPending(true)
        callApi('profile.reset')
          .then(() => { setSourceMode(false); return load() })
          .then(() => { if (alive.current) setNotice({ kind: 'success', text: t('profile.restored') }) })
          .catch(() => { if (alive.current) setNotice({ kind: 'error', text: t('profile.saveFailed') }) })
          .finally(() => { if (alive.current) setPending(false) })
      }

      const toolbar = h('div', { key: 'toolbar', className: 'dsoc-settings-toolbar' }, [
        h('label', { key: 'enabled', className: 'dsoc-check dsoc-check--inline', title: t('profile.enabledTitle') }, [
          h('input', {
            type: 'checkbox',
            checked: settings.enabled !== false,
            onChange: event => toggleEnabled(event.target.checked),
          }),
          t('profile.enabled'),
        ]),
        h('label', { key: 'active', className: 'dsoc-check dsoc-check--inline' }, [
          h('input', {
            type: 'checkbox',
            checked: settings.activeNote !== false,
            onChange: event => toggleActiveNote(event.target.checked),
          }),
          t('profile.activeNote'),
        ]),
        !hostVault.present ? h('select', {
          key: 'vault',
          className: 'dsoc-select dsoc-select--compact',
          value: validationVaultId,
          'aria-label': t('profile.validationVault'),
          onChange: event => setValidationVaultId(event.target.value),
        }, [
          h('option', { key: 'none', value: '' }, t('profile.validationVaultNone')),
          ...vaults.filter(vault => vault.exists).map(vault => h('option', { key: vault.id, value: vault.id }, vault.label ?? vault.path)),
        ]) : null,
        h('button', { key: 'update', type: 'button', className: 'dsoc-btn', disabled: Boolean(updatePending), title: t('profile.updateHint'), onClick: runUpdate }, updatePending ? t('profile.updating') : t('profile.update')),
        h('button', { key: 'source', type: 'button', className: 'dsoc-btn', onClick: sourceMode ? exitSource : enterSource }, sourceMode ? t('profile.formMode') : t('profile.sourceMode')),
        h('button', { key: 'reset', type: 'button', className: 'dsoc-btn', disabled: Boolean(pending), onClick: resetDefault }, t('profile.reset')),
        h('button', { key: 'save', type: 'button', className: 'dsoc-btn dsoc-btn--primary', disabled: Boolean(pending) || (!sourceMode && draft === null), onClick: sourceMode ? saveSource : save }, t('profile.save')),
        sourceMode && dirty ? h('span', { key: 'source-dirty', className: 'dsoc-tabs-status' }, t('profile.unsaved')) : null,
      ])

      if (sourceMode) {
        return h(SettingsLayout, { toolbar }, [
          payload?.error ? h('p', { key: 'parse', className: 'dsoc-notice dsoc-notice--error' }, `${t('profile.parseError')} ${payload.error}`) : null,
          notice !== null ? h('p', { key: 'notice', className: `dsoc-notice dsoc-notice--${notice.kind}` }, notice.text) : null,
          h('p', { key: 'hint', className: 'dsoc-field-help' }, t('profile.sourceHint')),
          h('textarea', {
            key: 'source',
            className: 'dsoc-textarea dsoc-textarea--source',
            value: sourceText,
            spellCheck: false,
            onChange: event => { setSourceText(event.target.value); setDirty(true) },
          }),
        ])
      }

      if (draft === null) {
        return h(SettingsLayout, { toolbar }, [
          h('p', { key: 'msg', className: 'dsoc-notice dsoc-notice--error' }, t('profile.parseError')),
        ])
      }

      const tabButtons = h('div', { key: 'tabs', className: 'dsoc-tabbar' }, [
        h('div', { key: 'list', className: 'dsoc-tabs', role: 'tablist' }, TABS.map(name => h('button', {
          key: name,
          type: 'button',
          role: 'tab',
          'aria-selected': tab === name ? 'true' : 'false',
          className: `dsoc-tab${tab === name ? ' dsoc-tab--active' : ''}`,
          onClick: () => setTab(name),
        }, t(`profile.tab.${name}`)))),
        dirty ? h('span', { key: 'dirty', className: 'dsoc-tabs-status' }, t('profile.unsaved')) : null,
      ])

      const collectionCards = draft.collections.map((collection, index) => h(Card, {
        key: `collection-${index}`,
        title: collection.title || collection.id || t('profile.newCollection'),
        removeLabel: t('profile.remove'),
        onRemove: () => {
          if (!window.confirm(t('profile.deleteConfirm', { name: collection.title || collection.id }))) return
          update(next => { next.collections.splice(index, 1) })
        },
      }, [
        h('div', { key: 'grid', className: 'dsoc-grid' }, [
          h(TextField, { key: 'id', label: t('profile.field.id'), value: collection.id, onChange: value => update(next => { next.collections[index].id = value }) }),
          h(TextField, { key: 'title', label: t('profile.field.title'), value: collection.title, onChange: value => update(next => { next.collections[index].title = value }) }),
        ]),
        h(PathRows, {
          key: 'roots',
          t,
          label: t('profile.field.roots'),
          values: collection.roots,
          onChange: values => update(next => { next.collections[index].roots = values }),
          onPick: openPicker,
        }),
        h(TextField, {
          key: 'aliases',
          label: t('profile.field.aliases'),
          value: (collection.aliases ?? []).join(', '),
          placeholder: '日记, 日志, 每日笔记',
          help: t('profile.field.aliasesHelp'),
          onChange: value => update(next => { next.collections[index].aliases = value.split(/[,，]/).map(item => item.trim()).filter(Boolean) }),
        }),
        h(SelectField, {
          key: 'date-source',
          label: t('profile.field.dateSource'),
          value: collection.date?.source ?? '',
          onChange: value => update(next => { next.collections[index].date.source = value }),
          options: [
            { value: '', label: t('profile.date.none') },
            { value: 'filename', label: t('profile.date.filename') },
            { value: 'frontmatter', label: t('profile.date.frontmatter') },
            { value: 'mtime', label: t('profile.date.mtime') },
          ],
        }),
        collection.date?.source === 'filename' || collection.date?.source === 'frontmatter'
          ? h(TextField, {
            key: 'date-format',
            label: t('profile.field.dateFormat'),
            value: collection.date.format,
            placeholder: 'YYYY-MM-DD',
            onChange: value => update(next => { next.collections[index].date.format = value }),
          })
          : null,
        collection.date?.source === 'frontmatter'
          ? h(TextField, {
            key: 'date-property',
            label: t('profile.field.dateProperty'),
            value: collection.date.property,
            placeholder: 'data',
            onChange: value => update(next => { next.collections[index].date.property = value }),
          })
          : null,
      ]))

      const scopeCards = draft.scopes.map((scope, index) => h(Card, {
        key: `scope-${index}`,
        title: `${t('profile.field.scope')} ${index + 1}`,
        removeLabel: t('profile.remove'),
        onRemove: () => {
          if (!window.confirm(t('profile.deleteConfirm', { name: `${t('profile.field.scope')} ${index + 1}` }))) return
          update(next => { next.scopes.splice(index, 1) })
        },
      }, [
        h(PathRows, {
          key: 'paths',
          t,
          label: t('profile.field.paths'),
          values: scope.paths,
          allowGlob: true,
          placeholder: 'Documents/Dailynote/**',
          onChange: values => update(next => { next.scopes[index].paths = values }),
          onPick: openPicker,
        }),
        h('label', { key: 'rules', className: 'dsoc-field' }, [
          h('span', { key: 'label', className: 'dsoc-field-label' }, t('profile.field.rules')),
          h('textarea', {
            className: 'dsoc-textarea',
            rows: 5,
            value: scope.rules ?? '',
            onChange: event => update(next => { next.scopes[index].rules = event.target.value }),
          }),
        ]),
      ]))

      const templateCards = draft.templates.map((template, index) => h(Card, {
        key: `template-${index}`,
        title: template.title || template.id || t('profile.newTemplate'),
        removeLabel: t('profile.remove'),
        onRemove: () => {
          if (!window.confirm(t('profile.deleteConfirm', { name: template.title || template.id }))) return
          update(next => { next.templates.splice(index, 1) })
        },
      }, [
        h('div', { key: 'grid', className: 'dsoc-grid' }, [
          h(TextField, { key: 'id', label: t('profile.field.id'), value: template.id, onChange: value => update(next => { next.templates[index].id = value }) }),
          h(TextField, { key: 'title', label: t('profile.field.title'), value: template.title, onChange: value => update(next => { next.templates[index].title = value }) }),
        ]),
        h(SinglePathField, {
          key: 'path',
          t,
          label: t('profile.field.templatePath'),
          value: template.path,
          onChange: value => update(next => { next.templates[index].path = value }),
          onPick: openPicker,
        }),
        h(TextField, {
          key: 'aliases',
          label: t('profile.field.aliases'),
          value: (template.aliases ?? []).join(', '),
          onChange: value => update(next => { next.templates[index].aliases = value.split(/[,，]/).map(item => item.trim()).filter(Boolean) }),
        }),
      ]))

      const creation = draft.creation ?? {}
      const defaultTemplate = draft.templates.find(template => template.id === creation.defaultTemplate)
      const templateFolder = defaultTemplate?.path
        ? (defaultTemplate.path.includes('/') ? defaultTemplate.path.split('/').slice(0, -1).join('/') : t('profile.vaultRoot'))
        : ''
      const creationSummary = h('div', { className: 'dsoc-creation-summary' }, [
        h('div', { key: 'binding' }, t('profile.creation.binding', {
          folder: creation.defaultFolder || t('profile.creation.notSet'),
          template: defaultTemplate?.title || t('profile.creation.notSet'),
        })),
        h('div', { key: 'path' }, `${t('profile.creation.templatePath')}: ${defaultTemplate?.path || t('profile.creation.notSet')}`),
        h('div', { key: 'folder' }, `${t('profile.creation.templateFolder')}: ${templateFolder || t('profile.creation.notSet')}`),
      ])
      const creationForm = h('div', { className: 'dsoc-grid' }, [
        h(SinglePathField, {
          key: 'default-folder',
          t,
          label: t('profile.field.defaultFolder'),
          value: creation.defaultFolder,
          onChange: value => update(next => { next.creation.defaultFolder = value }),
          onPick: openPicker,
        }),
        h(SinglePathField, {
          key: 'image-folder',
          t,
          label: t('profile.field.imageFolder'),
          value: creation.imageFolder,
          onChange: value => update(next => { next.creation.imageFolder = value }),
          onPick: openPicker,
        }),
        h(SelectField, {
          key: 'default-template',
          label: t('profile.field.defaultTemplate'),
          value: creation.defaultTemplate,
          onChange: value => update(next => { next.creation.defaultTemplate = value }),
          options: [
            { value: '', label: t('profile.field.collectionNone') },
            ...draft.templates.map(template => ({ value: template.id, label: `${template.title || template.id} — ${template.path}` })),
          ],
        }),
      ])

      const bodyCards = draft.body.map((section, index) => h(Card, {
        key: `body-${index}`,
        title: section.heading || t('profile.newSection'),
        removeLabel: t('profile.remove'),
        onRemove: () => {
          if (!window.confirm(t('profile.deleteConfirm', { name: section.heading || t('profile.newSection') }))) return
          update(next => { next.body.splice(index, 1) })
        },
      }, [
        h('div', { key: 'head', className: 'dsoc-row-line' }, [
          h('input', {
            key: 'heading',
            className: 'dsoc-input',
            value: section.heading,
            placeholder: t('profile.field.heading'),
            onChange: event => update(next => { next.body[index].heading = event.target.value }),
          }),
          h('button', {
            key: 'up',
            type: 'button',
            className: 'dsoc-btn dsoc-btn--small',
            disabled: index === 0,
            onClick: () => update(next => {
              const previous = next.body[index - 1]
              next.body[index - 1] = next.body[index]
              next.body[index] = previous
            }),
          }, '↑'),
          h('button', {
            key: 'down',
            type: 'button',
            className: 'dsoc-btn dsoc-btn--small',
            disabled: index === draft.body.length - 1,
            onClick: () => update(next => {
              const following = next.body[index + 1]
              next.body[index + 1] = next.body[index]
              next.body[index] = following
            }),
          }, '↓'),
        ]),
        h('textarea', {
          key: 'content',
          className: 'dsoc-textarea dsoc-textarea--body',
          value: section.content,
          onChange: event => update(next => { next.body[index].content = event.target.value }),
        }),
      ]))

      const skillCards = (skillsData?.skills ?? []).map(skill => h(Card, {
        key: `skill-${skill.name}`,
        title: skill.name,
      }, [
        h('div', { key: 'meta', className: 'dsoc-skill-meta' }, [
          h('span', { key: 'source', className: 'dsoc-badge' }, t('profile.skills.builtin')),
          h('span', { key: 'state', className: 'dsoc-muted' }, skill.enabled ? t('profile.skills.enabled') : t('profile.skills.disabled')),
        ]),
        h('p', { key: 'description', className: 'dsoc-skill-desc', title: skill.description }, skill.description),
        h('label', { key: 'toggle', className: 'dsoc-check dsoc-check--inline' }, [
          h('input', {
            type: 'checkbox',
            checked: skill.enabled,
            disabled: skillsPending.has(skill.name),
            onChange: event => toggleSkill(skill.name, event.target.checked),
          }),
          t('profile.skills.toggle'),
        ]),
      ]))

      let content
      if (tab === 'collections') {
        content = [
          h('div', { key: 'grid', className: 'dsoc-card-grid' }, collectionCards),
          h('button', { key: 'add', type: 'button', className: 'dsoc-add', onClick: () => update(next => { next.collections.push({ id: '', title: '', roots: [''], aliases: [], date: { source: '', format: '', property: '' } }) }) }, `+ ${t('profile.addCollection')}`),
        ]
      } else if (tab === 'scopes') {
        content = [
          h('div', { key: 'grid', className: 'dsoc-card-grid' }, scopeCards),
          h('button', { key: 'add', type: 'button', className: 'dsoc-add', onClick: () => update(next => { next.scopes.push({ paths: [''], rules: '' }) }) }, `+ ${t('profile.addScope')}`),
        ]
      } else if (tab === 'templates') {
        content = [
          h('div', { key: 'grid', className: 'dsoc-card-grid' }, templateCards),
          h('button', { key: 'add', type: 'button', className: 'dsoc-add', onClick: () => update(next => { next.templates.push({ id: '', title: '', path: '', aliases: [] }) }) }, `+ ${t('profile.addTemplate')}`),
        ]
      } else if (tab === 'creation') {
        content = [h(Card, { key: 'creation', title: t('profile.tab.creation') }, [creationForm, creationSummary])]
      } else if (tab === 'body') {
        content = [
          h('div', { key: 'list', className: 'dsoc-card-list' }, bodyCards),
          h('button', { key: 'add', type: 'button', className: 'dsoc-add', onClick: () => update(next => { next.body.push({ heading: '', content: '' }) }) }, `+ ${t('profile.addSection')}`),
        ]
      } else if (tab === 'skills') {
        content = skillsError
          ? [h('p', { key: 'error', className: 'dsoc-notice dsoc-notice--error' }, t('profile.skills.error'))]
          : [
            h('p', { key: 'note', className: 'dsoc-field-help' }, t('profile.skills.note')),
            h('p', { key: 'summary', className: 'dsoc-skill-summary' }, t('profile.skills.summary', {
              enabled: skillsData?.enabledCount ?? 0,
              total: skillsData?.total ?? 7,
            })),
            h('div', { key: 'grid', className: 'dsoc-card-grid' }, skillCards),
          ]
      } else if (tab === 'appearance') {
        content = h(AppearanceSettings, { t })
      } else {
        content = [
          h('p', { key: 'hint', className: 'dsoc-field-help' }, t('profile.advancedHint')),
          ...(payload?.warnings ?? []).map((warning, index) => h('p', { key: `warning-${index}`, className: 'dsoc-muted' }, warning)),
          h('button', { key: 'source', type: 'button', className: 'dsoc-btn', onClick: enterSource }, t('profile.sourceMode')),
        ]
      }

      return h(SettingsLayout, { toolbar: [toolbar, tabButtons] }, [
        notice !== null ? h('p', { key: 'notice', className: `dsoc-notice dsoc-notice--${notice.kind}` }, notice.text) : null,
        h('div', { key: 'content', className: 'dsoc-settings-content', role: 'tabpanel', 'data-dsoc-tab': tab }, content),
        picker !== null ? h(FolderPickerModal, {
          key: 'picker',
          t,
          picker,
          onChoose: path => {
            picker.apply(path)
            setPicker(null)
          },
          onClose: () => setPicker(null),
        }) : null,
      ])
    }

    function ObsidianPanelIcon({ size = 18 }) {
      return h(ObsidianLogo, { size })
    }

    function ConnectorMainPanel({ t }) {
      return h('div', { className: 'dsoc-main-panel' }, [
        h('div', { key: 'head', className: 'dsoc-main-head' }, [
          h(ObsidianLogo, { key: 'logo', size: 20 }),
          h('span', { key: 'title', className: 'dsoc-main-title' }, t('side.title')),
        ]),
        h(ProfileSettings, { key: 'settings', t, view: 'page' }),
      ])
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.inject(['conversation', 'sessions', 'uiSession'], dragCtx => {
          dragCtx.effect(() => modularobObsidianDropBridge(window, () => {
            const editor = [...document.querySelectorAll('[contenteditable="true"][role="textbox"]')].find(el => el.getClientRects().length);
            if (!editor) return null;
            const id = dragCtx.uiSession.adapter.current.getSnapshot().key;
            const binding = id && dragCtx.sessions.binding(id);
            return binding ? dragCtx.conversation.input.for(binding.ctx) : null;
          }), 'modularob-connectors: Obsidian file drop')
        })
        ctx.effect(() => { vaultContext.start();return () => vaultContext.stop() }, 'modularob-connectors: Obsidian vault context')
        ctx.inject(['uiSession'], sessionCtx => {
          sessionCtx.effect(() => {
            const current = sessionCtx.uiSession.adapter.current
            let untrack = () => {}
            const follow = () => { untrack();untrack = vaultContext.track(current.getSnapshot().key) }
            follow();const off = current.subscribe(follow)
            return () => { off();untrack() }
          }, 'modularob-connectors: active vault session')
        })
        ctx.effect(() => { void appearanceController.start(); return () => appearanceController.stop() }, 'modularob-connectors: appearance')
        ctx.inject(['theme'], themeCtx => {
          themeCtx.effect(() => appearanceController.connect(themeCtx.theme), 'modularob-connectors: native theme')
          themeCtx.on('theme/change', () => appearanceController.refresh())
        })
        ctx.effect(() => {
          const element = document.createElement('link')
          element.setAttribute('data-dsh-plugin', 'modularob-connectors')
          element.rel = 'stylesheet'
          element.href = new URL('modularob-connectors/styles.css', window.location.href).toString()
          document.head.appendChild(element)
          return () => element.remove()
        }, 'modularob-connectors: styles')

        ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'modularob-connectors: locale')
        const translate = ctx.locale.bind(NS)
        const MainPanel = (props) => h(ConnectorMainPanel, { t: props.t ?? translate })

        ctx.slots.inject('conversation.input.model.options', () => ctx.slots.register({
          name: 'conversation.input.model.options',
          id: 'modularob-vault',
          // Above the built-in agent-team row, directly under 推理等级.
          order: -10,
          locale: NS,
        }, VaultMenuRow))

        ctx.slots.inject('conversation.input.model.label', () => ctx.slots.register({
          name: 'conversation.input.model.label',
        }, ModelLabel))

        ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: 'modularob-connectors#modularob-connectors',
          locale: NS,
        }, ProfileSettings))

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: 'modularob',
          order: 20,
          label: () => translate('side.label'),
          locale: NS,
        }, ObsidianPanelIcon))

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: 'modularob',
          locale: NS,
        }, MainPanel))
      },
    }
  },
})
