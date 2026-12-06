// Embedded in CLI Commander's main.js; no external helper is loaded by Obsidian.
const OBSIDIAN_DRAG_TYPE = 'application/x-modularob-obsidian-drag';

function collectObsidianDrag(vault, draggable) {
  const path = require('path');
  const root = vault?.adapter?.basePath;
  if (!root || !['file', 'folder', 'files'].includes(draggable?.type)) return [];
  const files = draggable.type === 'files' ? draggable.files : [draggable.file];
  if (!Array.isArray(files)) return [];
  const result = [], seen = new Set();
  for (const file of files) {
    if (!file || typeof file.path !== 'string' || !file.path || vault.getAbstractFileByPath(file.path) !== file) return [];
    const absolute = path.resolve(root, file.path), relative = path.relative(root, absolute);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return [];
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    result.push({ path: absolute, name: file.name, directory: Array.isArray(file.children) });
  }
  return result;
}

function startObsidianDragBridge(plugin, runtime) {
  const documents = new Map(), targets = new Map(), verified = new Map();
  let disposed = false, active = null, hovered = null, candidate = false, clearTimer, candidateTimer;
  const viewers = () => plugin.app.workspace.getLeavesOfType('webviewer').map(leaf => leaf.view?.webview).filter(Boolean);
  const owned = webview => {
    try {
      const expected = runtime.parseUrl(runtime.readUrl()), actual = new URL(webview.getURL());
      if (!expected || actual.origin !== expected.origin || actual.pathname !== '/' ||
        (actual.searchParams.has('token') && actual.searchParams.get('token') !== expected.searchParams.get('token'))) return null;
      return expected;
    } catch { return null; }
  };
  const send = (webview, method, value) => {
    try {
      const expected = verified.get(webview);
      if (!expected) return Promise.resolve(false);
      const script = `location.origin === ${JSON.stringify(expected.origin)} && location.pathname === '/' && globalThis.__modularobObsidianDrag?.${method}(${JSON.stringify(value)})`;
      return Promise.resolve(webview.executeJavaScript(script)).catch(() => false);
    } catch { return Promise.resolve(false); }
  };
  const restore = webview => {
    const original = targets.get(webview);
    if (!original) return;
    const style = webview.style;
    if (style.getPropertyValue('pointer-events') === 'none' && style.getPropertyPriority('pointer-events') === 'important') {
      if (original.value) style.setProperty('pointer-events', original.value, original.priority);
      else style.removeProperty('pointer-events');
    }
    targets.delete(webview);
  };
  const stage = () => {
    // Prepare BEFORE Chromium starts its native drag session: its cross-renderer
    // hit test can keep routing to the guest even after adding an overlay later.
    // The parent document then receives the real drop at these same coordinates.
    for (const webview of verified.keys()) if (webview.isConnected) {
      if (!targets.has(webview)) targets.set(webview, { value: webview.style.getPropertyValue('pointer-events'), priority: webview.style.getPropertyPriority('pointer-events') });
      webview.style.setProperty('pointer-events', 'none', 'important');
    }
  };
  const clear = () => {
    clearTimeout(clearTimer); clearTimeout(candidateTimer); candidate = false;
    const id = active?.id; active = null; hovered = null;
    for (const webview of targets.keys()) restore(webview);
    if (id) for (const webview of verified.keys()) void send(webview, 'clear', id);
  };
  const down = event => {
    if (disposed || event.button !== 0 || !event.target?.closest?.('.nav-file-title, .nav-folder-title')) return;
    candidate = true; stage();
    clearTimeout(candidateTimer);
    candidateTimer = setTimeout(() => { if (!active) clear(); }, 5000);
  };
  const up = () => { if (!active && candidate) clear(); };
  const start = event => {
    if (disposed || !event.dataTransfer) return;
    const entries = collectObsidianDrag(plugin.app.vault, plugin.app.dragManager?.draggable);
    if (!entries.length) { if (candidate) clear(); return; }
    clear();
    const id = require('crypto').randomUUID();
    // Other web pages get an opaque identifier, never absolute vault paths.
    try { event.dataTransfer.setData(OBSIDIAN_DRAG_TYPE, id); } catch { return; }
    active = { id, entries }; stage();
    for (const webview of verified.keys()) void send(webview, 'update', active);
    clearTimer = setTimeout(clear, 120000);
  };
  const targetAt = event => {
    for (const webview of targets.keys()) {
      if (!verified.has(webview) || webview.ownerDocument !== event.currentTarget.document || !webview.isConnected) continue;
      const r = webview.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && event.clientX >= r.left && event.clientX < r.right && event.clientY >= r.top && event.clientY < r.bottom) return webview;
    }
    return null;
  };
  const ours = event => active && Array.from(event.dataTransfer?.types || []).includes(OBSIDIAN_DRAG_TYPE);
  const hover = webview => {
    if (hovered === webview) return;
    if (hovered && active) void send(hovered, 'leave', active.id);
    hovered = webview;
    if (hovered && active) void send(hovered, 'hover', active.id);
  };
  const over = event => {
    if (!ours(event)) return;
    const webview = targetAt(event);
    hover(webview);
    if (!webview) return;
    event.preventDefault(); event.stopImmediatePropagation(); event.dataTransfer.dropEffect = 'copy';
  };
  const leave = event => { if (ours(event) && !targetAt(event)) hover(null); };
  const drop = event => {
    if (!ours(event)) return;
    const webview = targetAt(event);
    if (!webview) return;
    event.preventDefault(); event.stopImmediatePropagation();
    const id = active.id;
    // Queue before clear; the guest's native insertion consumes the batch once.
    if (event.dataTransfer.getData(OBSIDIAN_DRAG_TYPE) === id) void send(webview, 'commit', id);
    clear();
  };
  const end = () => { clearTimeout(clearTimer); clearTimer = setTimeout(clear, 500); };
  const scan = () => {
    if (disposed) return;
    // getURL() is synchronous Electron IPC. Keep it out of pointer/drag handlers
    // so the source renderer can start the native drag without waiting on a guest.
    const live = new Set(viewers());
    for (const webview of live) {
      const expected = owned(webview);
      if (expected) verified.set(webview, expected);
      else verified.delete(webview);
    }
    for (const webview of verified.keys()) if (!live.has(webview)) verified.delete(webview);
    const alive = new Set([plugin.app.workspace.containerEl.ownerDocument]);
    for (const type of ['file-explorer', 'webviewer']) for (const leaf of plugin.app.workspace.getLeavesOfType(type)) {
      if (leaf.view?.containerEl?.ownerDocument) alive.add(leaf.view.containerEl.ownerDocument);
    }
    for (const doc of alive) if (!documents.has(doc)) {
      // Capture pointerdown early, but let Obsidian populate draggable before
      // our bubbling dragstart reads the actual file/folder selection.
      const events = [['pointerdown', down, true], ['pointerup', up, true], ['dragstart', start, false], ['dragend', end, false], ['dragenter', over, true], ['dragover', over, true], ['dragleave', leave, true], ['drop', drop, true]];
      for (const [name, listener, capture] of events) doc.defaultView.addEventListener(name, listener, capture);
      documents.set(doc, () => { for (const [name, listener, capture] of events) doc.defaultView.removeEventListener(name, listener, capture); });
    }
    for (const [doc, remove] of documents) if (!alive.has(doc)) { remove(); documents.delete(doc); }
    for (const webview of targets.keys()) if (!verified.has(webview) || !webview.isConnected || !alive.has(webview.ownerDocument)) {
      if (hovered === webview) hover(null);
      restore(webview);
    }
  };
  const ref = plugin.app.workspace.on('layout-change', scan);
  const interval = setInterval(scan, 1000);
  scan();
  return () => {
    disposed = true; clear(); clearInterval(interval);
    plugin.app.workspace.offref(ref);
    for (const remove of documents.values()) remove();
    documents.clear(); verified.clear();
  };
}
module.exports = { collectObsidianDrag, startObsidianDragBridge };
