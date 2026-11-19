/* tests/dock-toggle.test.js — 选项栏「停靠面板」按钮（卡 tmwcx52u8）的判据
 * ------------------------------------------------------------
 * 守四件事：
 *   ① **入口真的在选项栏里**（`#toolbar` 内、紧跟二级关联那一组），图标是自绘 SVG（不是 emoji）；
 *   ② **只调既有开关**：`renderer/dock-toggle.js` → `desktop.dsh.toggleDock()`
 *      → 主进程 `dsh-sidebar:toggle-dock` → `dshSidebar.toggleDockPanel()`（既有实现，全仓只有这一套）；
 *   ③ **选中态跟真值走**：`dsh.status()` 与 `dsh-sidebar:layout` 里的 `dockOpen` 都读，
 *      据此切 `is-on` + `aria-pressed`；
 *   ④ **另外两处入口没丢**：菜单项 + `Ctrl+Shift+D` 仍在 `main.js`。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

describe('① 入口在选项栏里，图标是 SVG', () => {
  /* 【tmwnbvfj4】入口默认隐藏 ⇒ 标题不再对外露出快捷键；这里只验"按钮与接线还在、默认不可见"。 */
  it('#toolbar 里仍保留 #btn-dock-toggle（自绘 SVG），但默认被 CSS 藏起来', () => {
    const html = read('renderer/index.html');
    const tb = html.slice(html.indexOf('<div id="toolbar">'), html.indexOf('<div id="dsh-frame"'));
    const i = tb.indexOf('id="btn-dock-toggle"');
    expect(i).toBeGreaterThan(-1);
    const seg = tb.slice(i, i + 700);
    expect(seg).toContain('<svg');
    expect(seg).toContain('aria-pressed="false"');
    expect(seg).not.toContain('Ctrl+Shift+D');            // 不再对用户宣传快捷键
    expect(tb.indexOf('mm-secondary-ignored')).toBeLessThan(i);   // 位置没变
  });

  it('接线文件挂进了 index.html（且只挂一次）', () => {
    const html = read('renderer/index.html');
    const hits = html.split('src="dock-toggle.js"').length - 1;
    expect(hits).toBe(1);
  });
});

describe('② 只调既有开关（不新写第二套）', () => {
  it('preload 暴露 dsh.toggleDock ⇒ 发 dsh-sidebar:toggle-dock', () => {
    expect(read('preload.js')).toContain("toggleDock: () => ipcRenderer.send('dsh-sidebar:toggle-dock')");
  });

  it('主进程那条 IPC 调的仍是 dshSidebar.toggleDockPanel()', () => {
    const main = read('main.js');
    const i = main.indexOf("ipcMain.on('dsh-sidebar:toggle-dock'");
    expect(i).toBeGreaterThan(-1);
    expect(main.slice(i, i + 400)).toContain('dshSidebar.toggleDockPanel()');
  });

  it('渲染层点击只发通道，不自己改面板状态', () => {
    const src = read('renderer/dock-toggle.js');
    const i = src.indexOf("addEventListener('click'");
    expect(i).toBeGreaterThan(-1);
    const seg = src.slice(i, i + 700);
    expect(seg).toContain('toggleDock()');
    expect(seg).not.toContain('openDockPanel');
    expect(seg).not.toContain('closeDockPanel');
  });
});

describe('③ 选中态跟真值走', () => {
  it('主进程 layout 事件与 status 都带 dockOpen；渲染层据此切 is-on / aria-pressed', () => {
    expect(read('main-dsh-sidebar.js')).toContain('dockOpen: !!state.dock.open');
    const src = read('renderer/dock-toggle.js');
    expect(src).toContain("classList.toggle('is-on'");
    expect(src).toContain('aria-pressed');
    expect(src).toContain('dsh.status()');
  });
});

describe('④ 入口隐藏但实现仍在（tmwnbvfj4）', () => {
  /* 老板 2026-11-19：停靠面板是**留给以后开发新功能的储备**，入口不给用户看。
   * 所以判据改成：① 菜单里默认**没有**这一项；② 实现与通道一行没删；③ 内部开关写在代码里。 */
  it('菜单里默认**没有**停靠面板入口（只在 AIM_DEV_DOCK=1 时才出现）', () => {
    const src = read('main.js');
    expect(src.includes('AIM_DEV_DOCK')).toBe(true);
    expect(/AIM_DEV_DOCK === '1'[\s\S]{0,200}底部停靠面板/.test(src) || /底部停靠面板[\s\S]{0,200}AIM_DEV_DOCK/.test(src)).toBe(true);
    // 那条无条件菜单项必须已经不在了
    const lines = src.split('\n');
    const bare = lines.findIndex((l) => l.includes('底部停靠面板（开/关）') && l.includes('accelerator'));
    expect(bare).toBe(-1);
  });
  it('实现与通道仍在：toggleDockPanel + dsh-sidebar:toggle-dock + preload 的 toggleDock', () => {
    expect(read('main-dsh-sidebar.js')).toContain('function toggleDockPanel()');
    expect(read('main.js')).toContain("dsh-sidebar:toggle-dock");
    expect(read('preload.js')).toContain('toggleDock');
  });
  it('渲染层入口默认被 CSS 藏起来（html 没有 data-dev-dock 时 display:none）', () => {
    expect(read('renderer/style.css')).toContain('html:not([data-dev-dock="1"]) #btn-dock-toggle');
  });
});
