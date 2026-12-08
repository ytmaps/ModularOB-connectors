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
.dsh-web-install-modal .dsh-web-install-stage{display:block;margin:0;padding:14px 16px;border:1px solid var(--background-modifier-border);border-radius:10px;font-size:13px;line-height:1.6;background:var(--background-secondary);color:var(--text-normal);overflow-wrap:anywhere}
.dsh-web-install-modal .dsh-web-install-stage::before{display:none}
.dsh-web-install-modal .install-footer{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-top:22px}
.dsh-web-install-modal .dsh-web-install-meta{margin:0;font-size:11px;color:var(--text-muted);font-variant-numeric:tabular-nums}
.dsh-web-install-modal button{margin:0;font-size:12px;border-radius:7px;padding:7px 14px;box-shadow:none}
.dsh-web-install-modal button:disabled{cursor:wait}
.dsh-web-install-modal .install-cancel{background:transparent;border:1px solid var(--background-modifier-border);color:var(--text-muted)}
.dsh-web-install-modal .install-cancel:hover{background:var(--background-modifier-hover);color:var(--text-normal)}
.dsh-web-install-modal .install-checks{margin:14px 0;display:grid;gap:8px;font-size:12px}
.dsh-web-install-modal .install-check{display:flex;gap:8px;line-height:1.5;color:var(--text-muted)}
.dsh-web-install-modal .install-check[data-status=failed]{color:var(--text-error)}
.dsh-web-install-modal .install-check[data-status=passed] .install-check-icon{color:var(--text-success)}
@media(max-width:460px){.dsh-web-install-modal .dsh-web-install-milestones{gap:6px}.dsh-web-install-modal .install-step-label{font-size:10px}.dsh-web-install-modal h2{font-size:20px}}
@media(prefers-reduced-motion:reduce){.dsh-web-install-modal *{transition:none!important}}
`;
function createModal(obsidian) {
  return class InstallModal extends obsidian.Modal {
    constructor(app, cancel, options={}) { super(app); this.options=options;this.checkRows=new Map();this.cancelInstall = cancel; this.finished = false; this.cancelling = false; this.percent = 0; this.stage = '检测安装环境'; this.steps = []; }
    onOpen() {
      this.modalEl.addClass('modularob-install-dialog');
      this.modalEl.style.width = 'min(540px, 92vw)';
      this.modalEl.querySelector('.modal-close-button')?.hide();
      const el = this.contentEl; el.empty(); el.addClass('dsh-web-install-modal');
      el.createEl('style', { text: styles });
      el.createDiv({ cls: 'install-eyebrow', text: 'DSH WEB / SETUP' });
      el.createEl('h2', { text: this.options.repair?'修复 DSH Web':'安装 DSH Web' });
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
      this.checkList=el.createDiv({cls:'install-checks'});
      const footer = el.createDiv({ cls: 'install-footer' });
      this.elapsedEl = footer.createDiv({ cls: 'dsh-web-install-meta', text: '已用时 0 秒' });
      this.action = footer.createEl('button', { cls: 'install-cancel', text: '取消安装' }); this.action.onclick = () => void this.close();
      this.copyButton=footer.createEl('button',{text:'复制诊断'});this.copyButton.style.display='none';
      this.copyButton.onclick=()=>{if(typeof navigator!=='undefined')void navigator.clipboard?.writeText(this.diagnostic||this.stage)};
      el.createDiv({cls:'dsh-web-install-meta',text:'安装器 '+(this.options.revision||'unknown')});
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
    setCheck(check) {
      if(this.dismissed||this.finished)return;
      let row=this.checkRows.get(check.id);
      if(!row){const el=this.checkList.createDiv({cls:'install-check'});row={el,icon:el.createSpan({cls:'install-check-icon'}),text:el.createSpan()};this.checkRows.set(check.id,row)}
      row.el.dataset.status=check.status;row.icon.setText(check.status==='passed'?'✓':check.status==='failed'?'×':'…');row.text.setText(check.label+'：'+check.detail);
      if(check.status==='failed'&&!row.help) {
        row.help=true;
        if(check.id==='obsidian') {
          const settings=row.el.createEl('button',{text:'打开设置'});settings.onclick=()=>{this.app.setting?.open();this.app.setting?.openTabById?.('general')};
          const download=row.el.createEl('button',{text:'更新 Obsidian'});download.onclick=()=>window.open('https://obsidian.md/download');
        } else if(check.id==='node'||check.id==='npm'||check.detail.includes('Node.js')) {
          const download=row.el.createEl('button',{text:'下载 Node.js'});download.onclick=()=>window.open('https://nodejs.org/');
        }
      }
    }
    setDiagnostic(text){this.diagnostic=text;if(!this.dismissed&&this.copyButton)this.copyButton.style.display='';}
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
      if(!ok&&this.retry){this.action.setText('重新检测');this.action.onclick=()=>{this.close();setTimeout(()=>this.retry(),0)}}
    }
    onClose() { clearInterval(this.timer); this.contentEl.empty(); }
  };
}
async function install(plugin, options, context) {
  if (plugin._dshInstalling) { context.notice(plugin._dshCleaning ? '上次安装正在后台清理，请稍后重试。' : 'DSH Web 安装正在进行中...'); return; }
  plugin._dshInstalling = true;
  const controller = new AbortController();
  const modal = plugin._createDshInstallModal(() => { plugin._dshCleaning = true; controller.abort(); context.notice('已取消安装，正在后台清理。'); },{...options,revision:context.revision}); modal.retry=()=>install(plugin,options,context);modal.open();
  plugin.register?.(() => controller.abort());
  try {
    if(typeof context.preflight!=='function'||typeof context.validate!=='function')throw Error('安装器缺少前置检测或验收模块，请更新 CLI Commander。');
    const plan=await context.preflight({signal:controller.signal,updateDsh:options.updateDsh===true,onCheck:check=>modal.setCheck?.(check)});
    if(controller.signal.aborted){const error=Error('安装已取消。');error.name='AbortError';throw error;}
    modal.setProgress?.(3,'环境检测通过，检查现有服务');
    modal.setProgress?.(3,'环境检测通过，准备回滚备份');
    const result=await context.runInstallation({ script: context.script, cwd: plugin.app.vault.adapter.basePath,
      env: { ...plan.env, DSH_UPDATE: options.updateDsh ? '1' : '0', DSH_REUSE_TOOLS:plan.modifyTools===false?'1':'0', DSH_NO_OPEN: '1', DSH_VAULT_PATH: plugin.app.vault.adapter.basePath }, signal: controller.signal,
      includeToolPrefix:plan.modifyTools!==false,
      rebuildProfile:plan.rebuildProfile===true,
      beforeInstall:async signal=>{modal.setProgress?.(4,'备份完成，检查并停止现有服务');return context.beforeInstall?.(signal)},
      restoreService:context.restoreService,
      validate: async info=>{modal.setProgress?.(92,'验证安装文件及 DSH Web 服务');return context.validate(plan,info)},
      onOutput: line => { const progress = line.match(/^PROGRESS\s+(\d+)\s+(.*)/); if (progress) modal.setProgress(Number(progress[1]), progress[2]); },
    });
    if(!result?.value?.url)throw Error('安装未返回通过验收的服务地址，不能判定安装完成。');
    const url=result.value.url;
    plugin.settings.dshWebInstalled = true; plugin.settings.dshWebUrl = url; await plugin.saveSettings();
    let opened,openError;
    try{opened=await context.onReady?.(result.value,plan)}catch(error){openError=error.message}
    if(opened!==true){modal.setDiagnostic?.('服务已通过验收。\n'+(openError||'')+(result.logFile?'\n安装日志：'+result.logFile:''));modal.finish(false,'DSH Web 服务已就绪，但未能在 Obsidian 中打开。请检查 CLI 后重试。');return;}
    modal.finish(true, '安装完成，DSH Web 已就绪。');
    if (modal.dismissed) context.notice('安装已完成，DSH Web 已就绪。');
  } catch (error) {
    const message = error.name === 'AbortError'&&!error.serviceRestoreFailed ? '安装已取消，本次产生的文件已清理。' : error.message+(error.logFile?'\n安装日志：'+error.logFile:'');
    modal.setDiagnostic?.(message+'\n'+(error.diagnosticFiles||[]).join('\n')+'\n'+JSON.stringify(error.checks||[],null,2));
    modal.finish(false, message);
    if (modal.dismissed) context.notice(message);
  } finally { plugin._dshInstalling = false; plugin._dshCleaning = false; }
}
module.exports = { createModal, install, styles };
