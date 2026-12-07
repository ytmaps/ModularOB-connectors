const styles = `
.modularob-install-dialog .modal-close-button{display:none!important}
.dsh-web-install-modal{--install-accent:var(--interactive-accent);padding:6px 2px 2px}
.dsh-web-install-modal .install-eyebrow{font-size:10px;letter-spacing:.16em;color:var(--text-muted);font-weight:600;margin-bottom:10px}
.dsh-web-install-modal h2{font-size:22px;letter-spacing:-.025em;margin:0 0 8px;font-weight:600}
.dsh-web-install-modal .install-subtitle{font-size:13px;color:var(--text-muted);margin:0 0 28px;line-height:1.6}
.dsh-web-install-modal .dsh-web-install-milestones{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));position:relative;gap:12px;padding:0;margin:0 0 26px;width:100%;overflow:visible}
.dsh-web-install-modal .dsh-web-install-milestones::before{display:none}
.dsh-web-install-modal .install-step{position:relative;min-width:0}
.dsh-web-install-modal .install-step::after{content:'';position:absolute;height:1px;left:35px;right:0;top:13px;background:var(--background-modifier-border)}
.dsh-web-install-modal .install-step:last-child::after{display:none}
.dsh-web-install-modal .install-step.is-done::after{background:var(--install-accent);opacity:.45}
.dsh-web-install-modal .install-step-marker{position:relative;z-index:1;display:grid;place-items:center;width:27px;height:27px;border:1px solid var(--background-modifier-border);border-radius:50%;background:var(--background-primary);font-size:11px;color:var(--text-faint);font-weight:500;transition:background .2s,border-color .2s}
.dsh-web-install-modal .install-step.is-active .install-step-marker{border-color:var(--install-accent);color:var(--install-accent);box-shadow:0 0 0 4px color-mix(in srgb,var(--install-accent) 10%,transparent)}
.dsh-web-install-modal .install-step.is-done .install-step-marker{color:var(--text-on-accent);background:var(--install-accent);border-color:var(--install-accent)}
.dsh-web-install-modal .install-step-label{margin-top:11px;font-size:11px;line-height:1.4;color:var(--text-muted);white-space:nowrap}
.dsh-web-install-modal .install-step.is-active .install-step-label{color:var(--text-normal);font-weight:600}
.dsh-web-install-modal .dsh-web-install-stage{display:block;margin:0;padding:14px 16px;border:1px solid var(--background-modifier-border);border-radius:10px;font-size:13px;line-height:1.6;background:var(--background-secondary);color:var(--text-normal)}
.dsh-web-install-modal .dsh-web-install-stage::before{display:none}
.dsh-web-install-modal .install-footer{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-top:22px}
.dsh-web-install-modal .dsh-web-install-meta{margin:0;font-size:11px;color:var(--text-muted);font-variant-numeric:tabular-nums}
.dsh-web-install-modal button{margin:0;font-size:12px;border-radius:7px;padding:7px 14px;box-shadow:none}
.dsh-web-install-modal button:disabled{cursor:wait}
.dsh-web-install-modal .install-cancel{background:transparent;border:1px solid var(--background-modifier-border);color:var(--text-muted)}
.dsh-web-install-modal .install-cancel:hover{background:var(--background-modifier-hover);color:var(--text-normal)}
@media(max-width:460px){.dsh-web-install-modal .dsh-web-install-milestones{gap:6px}.dsh-web-install-modal .install-step-label{font-size:10px}.dsh-web-install-modal h2{font-size:20px}}
@media(prefers-reduced-motion:reduce){.dsh-web-install-modal *{transition:none!important}}
`;
function createModal(obsidian) {
  return class InstallModal extends obsidian.Modal {
    constructor(app, cancel) { super(app); this.cancelInstall = cancel; this.finished = false; this.cancelling = false; this.percent = 0; this.stage = '准备安装环境'; this.steps = []; }
    onOpen() {
      this.modalEl.addClass('modularob-install-dialog');
      this.modalEl.style.width = 'min(540px, 92vw)';
      this.modalEl.querySelector('.modal-close-button')?.hide();
      const el = this.contentEl; el.empty(); el.addClass('dsh-web-install-modal');
      el.createEl('style', { text: styles });
      el.createDiv({ cls: 'install-eyebrow', text: 'DSH WEB / SETUP' });
      el.createEl('h2', { text: '安装 DSH Web' });
      el.createEl('p', { cls: 'install-subtitle', text: '完成后自动打开。取消后窗口立即关闭，文件在后台清理。' });
      const list = el.createDiv({ cls: 'dsh-web-install-milestones' });
      list.setAttribute('aria-label', '安装步骤');
      this.steps = ['准备环境', '安装运行时', '安装连接器', '启动服务'].map((label, i) => {
        const item = list.createDiv({ cls: 'install-step' });
        const marker = item.createSpan({ cls: 'install-step-marker', text: String(i + 1) });
        item.createDiv({ cls: 'install-step-label', text: label });
        return { item, marker };
      });
      this.stageEl = el.createDiv({ cls: 'dsh-web-install-stage' }); this.stageEl.setAttribute('role', 'status'); this.stageEl.setAttribute('aria-live', 'polite');
      const footer = el.createDiv({ cls: 'install-footer' });
      this.elapsedEl = footer.createDiv({ cls: 'dsh-web-install-meta', text: '已用时 0 秒' });
      this.action = footer.createEl('button', { cls: 'install-cancel', text: '取消安装' }); this.action.onclick = () => void this.close();
      this.started = Date.now(); this.timer = setInterval(() => this.elapsedEl.setText(`已用时 ${Math.floor((Date.now()-this.started)/1000)} 秒`), 1000);
      this.render();
    }
    render() {
      this.stageEl?.setText(this.stage);
      const active = this.percent < 8 ? 0 : this.percent < 50 ? 1 : this.percent < 75 ? 2 : 3;
      this.steps.forEach(({ item, marker }, i) => {
        const done = this.succeeded || i < active;
        item.classList.toggle('is-done', done); item.classList.toggle('is-active', !this.finished && i === active);
        marker.setText(done ? '✓' : String(i+1));
        if (!this.finished && i === active) item.setAttribute('aria-current', 'step'); else item.removeAttribute('aria-current');
      });
    }
    setProgress(percent, stage) { if (this.dismissed || this.finished || this.cancelling) return; this.percent = Math.max(this.percent, Math.min(100, Number(percent)||0)); this.stage = stage || this.stage; this.render(); }
    close() {
      if (this.dismissed) return;
      this.dismissed = true;
      const cancel = !this.finished && !this.cancelling;
      if (cancel) this.cancelling = true;
      // Dismiss first; the task and its cleanup continue independently.
      super.close();
      if (cancel) this.cancelInstall?.();
    }
    finish(ok, message) {
      this.finished = true; this.succeeded = ok; this.stage = message; clearInterval(this.timer); if (this.dismissed) return; this.render();
      this.action.disabled = false; this.action.setText('完成'); this.action.classList.remove('install-cancel');
    }
    onClose() { clearInterval(this.timer); this.contentEl.empty(); }
  };
}
async function install(plugin, options, context) {
  if (plugin._dshInstalling) { context.notice(plugin._dshCleaning ? '上次安装正在后台清理，请稍后重试。' : 'DSH Web 安装正在进行中...'); return; }
  plugin._dshInstalling = true;
  const controller = new AbortController();
  const modal = plugin._createDshInstallModal(() => { plugin._dshCleaning = true; controller.abort(); context.notice('已取消安装，正在后台清理。'); }); modal.open();
  plugin.register?.(() => controller.abort());
  try {
    if (context.beforeInstall) await context.beforeInstall(controller.signal);
    if (controller.signal.aborted) { const error=new Error('安装已取消。'); error.name='AbortError'; throw error; }
    await context.runInstallation({ script: context.script, cwd: plugin.app.vault.adapter.basePath,
      env: { ...process.env, DSH_UPDATE: options.updateDsh ? '1' : '0', DSH_NO_OPEN: '1', DSH_VAULT_PATH: plugin.app.vault.adapter.basePath }, signal: controller.signal,
      onOutput: line => { const progress = line.match(/^PROGRESS\s+(\d+)\s+(.*)/); if (progress) modal.setProgress(Number(progress[1]), progress[2]); },
    });
    await context.onReady?.();
    const url = plugin.readDshWebUrl();
    if (url) { plugin.settings.dshWebInstalled = true; plugin.settings.dshWebUrl = url; await plugin.saveSettings(); }
    modal.finish(true, '安装完成，DSH Web 已就绪。');
    if (modal.dismissed) context.notice('安装已完成，DSH Web 已就绪。');
  } catch (error) {
    const message = error.name === 'AbortError' ? '安装已取消，本次产生的文件已清理。' : error.message;
    modal.finish(false, message);
    if (modal.dismissed) context.notice(message);
  } finally { plugin._dshInstalling = false; plugin._dshCleaning = false; }
}
module.exports = { createModal, install, styles };
