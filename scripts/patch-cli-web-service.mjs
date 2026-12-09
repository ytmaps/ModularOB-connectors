import fs from 'node:fs'
export function patchWebService(main) {
  main=main.replace(/\/\/ BEGIN MODULAROB PNPM POLICY[\s\S]*?\/\/ END MODULAROB PNPM POLICY\n*/u,'')
  main=main.replace(/\/\/ BEGIN MODULAROB WEB SERVICE[\s\S]*?\/\/ END MODULAROB WEB SERVICE\n*/u,'')
  main=main.replace(/        \/\/ BEGIN MODULAROB SERVICE ENTRANCES[\s\S]*?        \/\/ END MODULAROB SERVICE ENTRANCES\n/u,'')
  main=main.replace(/        \/\/ BEGIN MODULAROB SERVICE SETTINGS[\s\S]*?        \/\/ END MODULAROB SERVICE SETTINGS\n/u,'')
  main=main.replace(/    \/\/ BEGIN MODULAROB SERVICE METHODS[\s\S]*?    \/\/ END MODULAROB SERVICE METHODS\n*/u,'')
  const source=fs.readFileSync(new URL('../lib/web-service.cjs',import.meta.url),'utf8').replace(/^module\.exports = /mu,'return ').replace("require('./install-lock.cjs')",'MODULAROB_INSTALL_LOCK')
  const anchor='const DSH_WEB_UNIX_SCRIPT_B64 = '
  if(!main.includes(anchor))throw Error('Missing Web installer anchor')
  main=main.replace(anchor,`// BEGIN MODULAROB WEB SERVICE\nconst MODULAROB_WEB_SERVICE = (() => {\n${source}\n})();\n// END MODULAROB WEB SERVICE\n\n`+anchor)
  const policySource=fs.readFileSync(new URL('../lib/pnpm-policy.cjs',import.meta.url),'utf8').replace(/^module\.exports = /mu,'return ')
  main=main.replace(anchor,`// BEGIN MODULAROB PNPM POLICY\nconst MODULAROB_PNPM_POLICY = (() => {\n${policySource}\n})();\n// END MODULAROB PNPM POLICY\n\n`+anchor)
  const ribbon="        dshRibbon.addClass('dsh-web-ribbon-icon');\n"
  if(!main.includes(ribbon))throw Error('Missing DSH ribbon anchor')
  main=main.replace(ribbon,ribbon+`        // BEGIN MODULAROB SERVICE ENTRANCES
        this.ensureDshPnpmPolicy();
        this.addCommand({id:'restart-dsh-web',name:'重启DSH Web',callback:()=>this.restartDshWeb()});
        this.addCommand({id:'repair-dsh-web',name:'修复DSH Web',callback:()=>this.repairDshWeb()});
        this.registerDomEvent(dshRibbon,'contextmenu',event=>{
            event.preventDefault();
            const menu=new obsidian.Menu();
            menu.addItem(item=>item.setTitle('重启DSH Web').setIcon('refresh-cw').onClick(()=>this.restartDshWeb()));
            menu.addItem(item=>item.setTitle('修复DSH Web').setIcon('wrench').onClick(()=>this.repairDshWeb()));
            menu.showAtMouseEvent(event);
        });
        // END MODULAROB SERVICE ENTRANCES
`)
  const settings="        el.createEl('h2',{text:'CLI Commander 设置'});\n"
  if(!main.includes(settings))throw Error('Missing CLI settings anchor')
  main=main.replace(settings,settings+`        // BEGIN MODULAROB SERVICE SETTINGS
        new obsidian.Setting(el).setName('DSH Web 服务').setDesc('更新或启停插件异常时，先重启服务；CLI 缺失或安装损坏时，修复安装。保留对话和个人设置。')
            .addButton(button=>button.setButtonText('重启服务').onClick(()=>this.plugin.restartDshWeb()))
            .addButton(button=>button.setButtonText('修复安装').onClick(()=>this.plugin.repairDshWeb()));
        // END MODULAROB SERVICE SETTINGS
`)
  const method='    async openDshWeb() {'
  if(!main.includes(method))throw Error('Missing DSH open method')
  main=main.replace(method,`    // BEGIN MODULAROB SERVICE METHODS
    ensureDshPnpmPolicy() {
        const path=require('node:path');
        const profile=path.join(path.dirname(MODULAROB_DSH_WEB_RUNTIME.stateDir()),'profiles','web');
        try {
            return MODULAROB_PNPM_POLICY.ensureProfilePolicy(profile,{yamlFile:path.join(profile,'node_modules','modularob-connectors','lib','vendor','yaml','dist','index.js')});
        } catch(error) {
            console.error('[DSH Web] pnpm policy:',error);
            if(!this._modularobPolicyWarningShown) {
                this._modularobPolicyWarningShown=true;
                new obsidian.Notice('无法保存连接器的发布时间例外，安装其他插件前请检查 pnpm-workspace.yaml：'+error.message,10000);
            }
        }
    }
    restartDshWeb() {
        return MODULAROB_WEB_SERVICE.operate(this,MODULAROB_DSH_WEB_RUNTIME,'restart',message=>new obsidian.Notice(message,8000));
    }
    repairDshWeb() {
        return MODULAROB_WEB_SERVICE.operate(this,MODULAROB_DSH_WEB_RUNTIME,'repair',message=>new obsidian.Notice(message,8000));
    }
    noticeDshServiceState(installation) {
        if(this._modularobServiceHintShown || !MODULAROB_WEB_SERVICE.stale(MODULAROB_DSH_WEB_RUNTIME,installation)) return;
        this._modularobServiceHintShown=true;
        const fragment=document.createDocumentFragment();
        fragment.append('当前服务可能仍使用旧安装。插件更新或启停异常时，请重启服务。 ');
        const button=document.createElement('button');button.textContent='重启DSH Web';
        button.onclick=()=>this.restartDshWeb();fragment.append(button);
        new obsidian.Notice(fragment,12000);
    }
    // END MODULAROB SERVICE METHODS

`+method)
  return main
}
