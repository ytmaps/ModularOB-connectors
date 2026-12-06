// Keep CLI Commander's native settings/data storage; embed no separate config file.
export function patchConnectorSettings(main) {
  const blocks = ['DEFAULT', 'SETTING', 'RIBBON', 'LOAD', 'SAVE'];
  for (const block of blocks) main = main.replace(new RegExp(`^[ \\t]*// BEGIN MODULAROB CONNECTOR ${block}\\n[\\s\\S]*?^[ \\t]*// END MODULAROB CONNECTOR ${block}\\n`, 'mu'), '');
  const insert = (anchor, block, code, indent = '        ') => {
    if (!main.includes(anchor)) throw Error(`Missing CLI Commander connector settings anchor: ${block}`);
    main = main.replace(anchor, anchor + `${indent}// BEGIN MODULAROB CONNECTOR ${block}\n${code}${indent}// END MODULAROB CONNECTOR ${block}\n`);
  };
  insert('const DEFAULT_SETTINGS = {\n', 'DEFAULT', '    modularobConnectorEnabled: true,\n', '    ');
  insert("        el.createEl('h2',{text:'CLI Commander 设置'});\n", 'SETTING', `        new obsidian.Setting(el)
            .setName('ModularOB 连接器')
            .setDesc('显示 DSH Ribbon 图标和新标签页的“打开 Deepseek Harness”入口；关闭后已打开的 DSH 网页仍可使用。')
            .addToggle(toggle => toggle.setValue(this.plugin.settings.modularobConnectorEnabled !== false).onChange(async value => {
                this.plugin.settings.modularobConnectorEnabled = value;
                await this.plugin.saveSettings();
            }));
`);
  insert("        dshRibbon.addClass('dsh-web-ribbon-icon');\n", 'RIBBON', `        this._modularobDshRibbon = dshRibbon;
        this._refreshModularobEntrances?.();
`);
  insert('        this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());\n', 'LOAD', '        this._refreshModularobEntrances?.();\n');
  insert('        await this.saveData(this.settings);\n', 'SAVE', '        this._refreshModularobEntrances?.();\n');
  return main;
}
