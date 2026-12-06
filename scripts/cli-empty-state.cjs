// Embedded into CLI Commander main.js. Uses only Obsidian's existing empty
// view markup and the plugin's established DSH open/start flow.
function installEmptyDshButton(plugin, obsidian) {
  const marker = 'data-cli-dsh-empty-action';
  const buttons = new Map(), observers = new Map();
  let disposed = false, timer;
  const schedule = () => {
    clearTimeout(timer);
    if (!disposed) timer = setTimeout(scan, 60);
  };
  function scan() {
    if (disposed) return;
    const documents = new Set([plugin.app.workspace.containerEl.ownerDocument]);
    for (const leaf of plugin.app.workspace.getLeavesOfType('empty')) {
      const container = leaf.view?.containerEl;
      if (!container) continue;
      documents.add(container.ownerDocument);
      const list = container.querySelector('.empty-state-action-list');
      if (!list || list.querySelector(`[${marker}]`)) continue;
      const button = list.ownerDocument.createElement('div');
      button.className = 'text-icon-button tappable mod-pill empty-state-action';
      button.setAttribute(marker, '');
      button.setAttribute('role', 'button');button.setAttribute('tabindex', '0');
      button.setAttribute('aria-label', '打开 Deepseek Harness');
      const icon = button.appendChild(list.ownerDocument.createElement('span'));
      icon.className = 'text-button-icon';obsidian.setIcon(icon, 'modularob-dsh-web');
      const label = button.appendChild(list.ownerDocument.createElement('span'));
      label.className = 'text-button-label';label.textContent = '打开 Deepseek Harness';
      let opening = false;
      const open = () => {
        if (disposed || opening) return;
        opening = true;
        void Promise.resolve().then(() => plugin.openDshWeb()).catch(() => {
          if (!disposed) new obsidian.Notice('无法打开 DSH Web，请从 CLI Commander 重试。');
        }).finally(() => { opening = false; });
      };
      const keydown = event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault();open(); }
      };
      button.addEventListener('click', open);button.addEventListener('keydown', keydown);
      buttons.set(button, () => {
        button.removeEventListener('click', open);button.removeEventListener('keydown', keydown);button.remove();
      });
      list.appendChild(button);
    }
    for (const [button, remove] of buttons) if (!button.isConnected) { remove();buttons.delete(button); }
    for (const doc of documents) if (!observers.has(doc)) {
      const observer = new doc.defaultView.MutationObserver(schedule);
      observer.observe(doc.querySelector('.workspace') || doc.body, { childList: true, subtree: true });
      observers.set(doc, observer);
    }
    for (const [doc, observer] of observers) if (!documents.has(doc)) { observer.disconnect();observers.delete(doc); }
  }
  plugin.registerEvent(plugin.app.workspace.on('layout-change', schedule));
  plugin.registerEvent(plugin.app.workspace.on('active-leaf-change', schedule));
  plugin.registerEvent(plugin.app.workspace.on('window-open', schedule));
  plugin.app.workspace.onLayoutReady(schedule);
  schedule();
  return () => {
    disposed = true;clearTimeout(timer);
    for (const observer of observers.values()) observer.disconnect();observers.clear();
    for (const remove of buttons.values()) remove();buttons.clear();
  };
}
module.exports = { installEmptyDshButton };
