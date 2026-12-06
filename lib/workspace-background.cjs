// Embedded into CLI Commander's main.js by the patcher, not loaded externally.
function startWorkspaceBackgroundBridge(plugin, runtime) {
  const entries = new Map();
  let stopped = false, timer;
  const matches = webview => {
    try {
      const expected = runtime.parseUrl(runtime.readUrl());
      const actual = new URL(webview.getURL());
      return !!expected && actual.origin === expected.origin && actual.pathname === '/' &&
        (!actual.searchParams.has('token') || actual.searchParams.get('token') === expected.searchParams.get('token'));
    } catch { return false; }
  };
  const restore = entry => {
    if (!entry.original) return;
    const style = entry.webview.style;
    // Do not overwrite a later style applied by another plugin.
    if (style.getPropertyValue('background-color') === 'transparent' && style.getPropertyPriority('background-color') === 'important') {
      const { value, priority } = entry.original;
      if (value) style.setProperty('background-color', value, priority);
      else style.removeProperty('background-color');
    }
    entry.original = null;
  };
  const readTheme = webview => {
    const doc = webview.ownerDocument, win = doc.defaultView;
    const container = doc.querySelector('.horizontal-main-container');
    const enabled = doc.body.classList.contains('shib-workspace-background-image-toggle') &&
      !!container && win.getComputedStyle(container).backgroundImage !== 'none';
    return { enabled, surface: enabled ? win.getComputedStyle(doc.body).getPropertyValue('--card-foreground-color').trim() : '' };
  };
  const sync = async entry => {
    if (stopped || entry.busy) return;
    if (!matches(entry.webview)) { restore(entry); return; }
    entry.busy = true;
    const epoch = entry.epoch;
    try {
      const theme = readTheme(entry.webview);
      // Forward the current vault only to the verified local DSH page.
      // Never forward launch tokens or background image URLs.
      const origin = runtime.parseUrl(runtime.readUrl()).origin;
      const script = `location.origin === ${JSON.stringify(origin)} && location.pathname === '/' && (() => { globalThis.__modularobVaultContext?.update(${JSON.stringify({vaultPath: plugin.app.vault?.adapter?.basePath})}); return globalThis.__modularobWorkspaceBackground?.update(${JSON.stringify(theme)}) === true })()`;
      const active = await entry.webview.executeJavaScript(script);
      if (stopped || epoch !== entry.epoch || !matches(entry.webview)) return;
      if (active) {
        if (!entry.original) entry.original = { value: entry.webview.style.getPropertyValue('background-color'), priority: entry.webview.style.getPropertyPriority('background-color') };
        entry.webview.style.setProperty('background-color', 'transparent', 'important');
      } else restore(entry);
    } catch { restore(entry); }
    finally { if (epoch === entry.epoch) entry.busy = false; }
  };
  const detach = entry => {
    entry.epoch++;
    restore(entry);
    for (const [name, listener] of entry.listeners) entry.webview.removeEventListener(name, listener);
  };
  const scan = () => {
    if (stopped) return;
    const alive = new Set();
    for (const leaf of plugin.app.workspace.getLeavesOfType('webviewer')) {
      const webview = leaf.view?.webview;
      if (!webview) continue;
      alive.add(webview);
      let entry = entries.get(webview);
      if (!entry) {
        entry = { webview, epoch: 0, busy: false, original: null, listeners: [] };
        const reset = () => { entry.epoch++; entry.busy = false; restore(entry); schedule(); };
        entry.listeners = [['dom-ready', schedule], ['did-start-loading', reset], ['did-navigate', reset]];
        for (const [name, listener] of entry.listeners) webview.addEventListener(name, listener);
        entries.set(webview, entry);
      }
      void sync(entry);
    }
    for (const [webview, entry] of entries) if (!alive.has(webview)) { detach(entry); entries.delete(webview); }
  };
  const schedule = () => { clearTimeout(timer); if (!stopped) timer = setTimeout(scan, 80); };
  const doc = plugin.app.workspace.containerEl.ownerDocument;
  const observer = new doc.defaultView.MutationObserver(schedule);
  observer.observe(doc.body, { attributes: true, attributeFilter: ['class', 'style'] });
  observer.observe(doc.head, { subtree: true, childList: true, characterData: true, attributes: true });
  const layoutRef = plugin.app.workspace.on('layout-change', schedule);
  // Also detects CSS file reloads, inactive tabs becoming ready and client HMR.
  const interval = setInterval(scan, 1000);
  scan();
  return () => {
    stopped = true; clearTimeout(timer); clearInterval(interval); observer.disconnect();
    plugin.app.workspace.offref(layoutRef);
    for (const entry of entries.values()) {
      detach(entry);
      if (matches(entry.webview)) void Promise.resolve().then(() => entry.webview.executeJavaScript('globalThis.__modularobWorkspaceBackground?.clear()')).catch(() => {});
    }
    entries.clear();
  };
}
module.exports = { startWorkspaceBackgroundBridge };
