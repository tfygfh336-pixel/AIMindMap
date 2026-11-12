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
  it('#toolbar 里有 #btn-dock-toggle，自绘 SVG，标题带快捷键', () => {
    const html = read('renderer/index.html');
    const tb = html.slice(html.indexOf('<div id="toolbar">'), html.indexOf('<div id="dsh-frame"'));
    const i = tb.indexOf('id="btn-dock-toggle"');
    expect(i).toBeGreaterThan(-1);
    const seg = tb.slice(i, i + 700);
    expect(seg).toContain('<svg');
    expect(seg).toContain('aria-pressed="false"');
    expect(seg).toContain('停靠面板（Ctrl+Shift+D）');
    expect(tb.indexOf('mm-secondary-ignored')).toBeLessThan(i);   // 紧跟二级关联那一组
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

describe('④ 菜单项与快捷键仍在', () => {
  it('main.js 里「切换停靠面板（第 4 面板）」+ CmdOrCtrl+Shift+D + toggleDockPanel 那一行还在', () => {
    const lines = read('main.js').split('\n');
    const k = lines.findIndex((l) => l.includes('切换停靠面板（第 4 面板）'));
    expect(k).toBeGreaterThan(-1);
    const line = lines.slice(k, k + 2).join(' ');
    expect(line).toContain('CmdOrCtrl+Shift+D');
    expect(line).toContain('toggleDockPanel');
  });
});
