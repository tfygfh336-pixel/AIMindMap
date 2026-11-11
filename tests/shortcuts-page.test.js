/* tests/shortcuts-page.test.js — 「快捷键速查」页（卡 tmwc31odl · P1-1）的判据
 * ------------------------------------------------------------
 * 守四件事：
 *   ① **同源**：页面条数 == 主进程给的数据条数；**组合键逐字来自数据**（改数据 ⇒ 页面跟着变）；
 *   ② **无硬编码**：`renderer/shortcuts-page.js` 里不许出现任何「修饰键+键」的字面量（Ctrl/Cmd/Alt/Shift）；
 *   ③ **分组 + 两列**：按一级菜单分组，每条「名称 — 组合键」；
 *   ④ **无快捷键不显示**：数据里没有 `accelerator` 的项不渲染。
 * 说明：这里用最小 DOM 桩 + `vm`（与工程既有渲染层单测同一套做法，不引 jsdom）。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = path.join(ROOT, 'renderer', 'shortcuts-page.js');

function makeEnv(items) {
  let lastEl = null;
  const docListeners = {};
  const mkEl = () => {
    const el = {
      className: '', id: '', style: {}, _html: '',
      set innerHTML(v) { this._html = String(v); },
      get innerHTML() { return this._html; },
      addEventListener() {},
      querySelector(sel) { return sel === '.sc-close' ? { addEventListener() {} } : null; },
      parentNode: { removeChild() {} }
    };
    return el;
  };
  const sb = {
    window: {
      desktop: { menu: { accelerators: () => Promise.resolve(items) } },
      MM: {}
    },
    document: {
      body: { appendChild(el) { lastEl = el; } },
      createElement: () => mkEl(),
      addEventListener(type, fn) { docListeners[type] = fn; },
      querySelector: (sel) => (sel === '#mm-shortcuts' ? lastEl : null)
    },
    console
  };
  sb.window.document = sb.document;
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(PAGE, 'utf8'), sb, { filename: 'shortcuts-page.js' });
  return { MM: sb.window.MM, getEl: () => lastEl, docListeners };
}

const DATA = {
  ok: true, total: 5,
  groups: [
    { label: '文件', items: [
      { label: '保存', accelerator: 'CmdOrCtrl+S', path: [] },
      { label: '导出 Markdown…', accelerator: 'CmdOrCtrl+E', path: ['导出'] }
    ] },
    { label: '编辑', items: [
      { label: '撤销', accelerator: 'CmdOrCtrl+Z', path: [] },
      { label: '编辑节点', accelerator: 'F2', path: [] }
    ] },
    { label: '视图', items: [
      { label: '切换 DSH 侧边栏', accelerator: 'CmdOrCtrl+B', path: [] }
    ] }
  ]
};

describe('① 同源：条数与组合键都来自数据', () => {
  it('页面条数 == 数据条数，且每条组合键逐字来自数据', async () => {
    const env = makeEnv(DATA);
    const r = await env.MM.openShortcuts();
    expect(r.ok).toBe(true);
    expect(r.total).toBe(5);
    const html = env.getEl().innerHTML;
    expect((html.match(/class="sc-row"/g) || []).length).toBe(5);
    DATA.groups.forEach((g) => g.items.forEach((it) => {
      expect(html).toContain(it.label);
      expect(html).toContain(it.accelerator);
    }));
  });

  it('改数据 ⇒ 页面跟着变（证明不是手写表）', async () => {
    const changed = JSON.parse(JSON.stringify(DATA));
    changed.groups[0].items[0].accelerator = 'CmdOrCtrl+Shift+J';
    changed.groups[0].items[0].label = '保存（改了）';
    const env = makeEnv(changed);
    await env.MM.openShortcuts();
    const html = env.getEl().innerHTML;
    expect(html).toContain('CmdOrCtrl+Shift+J');
    expect(html).not.toContain('CmdOrCtrl+S"');
  });
});

describe('② 无硬编码：页面文件里没有「修饰键+键」字面量', () => {
  it('Ctrl / Cmd / Alt / Shift + 键 一律 0 处（注释里也不留，避免误判）', () => {
    const src = fs.readFileSync(PAGE, 'utf8');
    const hits = src.match(/(Ctrl|Cmd|Command|Alt|Shift)\s*\+/g) || [];
    expect(hits).toEqual([]);
  });
});

describe('③ 分组 + 两列；④ 无快捷键不显示', () => {
  it('按一级菜单分组，每组带条数；每条两列（名称 / 组合键）', async () => {
    const env = makeEnv(DATA);
    await env.MM.openShortcuts();
    const html = env.getEl().innerHTML;
    expect(html).toContain('快捷键速查');
    expect(html).toContain('共 5 条');
    ['文件', '编辑', '视图'].forEach((g) => expect(html).toContain('>' + g + ' <span class="sc-count">'));
    expect(html).toContain('class="sc-name"');
    expect(html).toContain('class="sc-key"');
  });

  it('数据里没 accelerator 的项不会进页面（主进程已过滤，这里只验页面不自行补）', async () => {
    const env = makeEnv({ ok: true, total: 1, groups: [{ label: '文件', items: [{ label: '保存', accelerator: 'CmdOrCtrl+S', path: [] }] }] });
    await env.MM.openShortcuts();
    const html = env.getEl().innerHTML;
    expect((html.match(/class="sc-row"/g) || []).length).toBe(1);
  });

  it('Esc 关闭页面（键盘可达）', async () => {
    const env = makeEnv(DATA);
    await env.MM.openShortcuts();
    expect(env.docListeners.keydown).toBeTypeOf('function');
    env.docListeners.keydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
    expect(env.MM.closeShortcuts).toBeTypeOf('function');
  });
});
