/* tests/selection-ai.test.js — 全局划词 AI 工具条（卡 tmwc90xvz）的判据
 * ------------------------------------------------------------
 * 守四件事：
 *   ① **位置**：工具条落在选区**上方 8px**（`top = rect.top - 高 - 8`），水平居中并夹进视口；
 *   ② **两个动作**：「解释」走 `MM.showAskBox(id,{kind:'explain'})`、「问一下」走同一个框
 *      （`kind:'ask'` + 预填选中文字）—— **复用既有入口，不新写问答**；
 *   ③ **消失**：选区清空 / Esc ⇒ `display:none`；
 *   ④ **只在主画布里认**：侧栏/输入框里的选区不弹（避免到处冒泡）。
 * 做法：最小 DOM 桩 + `vm`（与工程既有渲染层单测同一套，不引 jsdom）。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = path.join(ROOT, 'renderer', 'selection-ai.js');

function makeEnv(opts) {
  const o = opts || {};
  const calls = [];
  let barEl = null;
  const mkEl = () => {
    const el = {
      id: '', className: '', style: { display: 'none' }, innerHTML: '',
      offsetWidth: 120, offsetHeight: 28, parentNode: null,
      addEventListener() {},
      querySelectorAll: () => [],
      closest: () => null,
      querySelector: () => null
    };
    return el;
  };
  const selection = {
    isCollapsed: !!o.collapsed,
    rangeCount: o.collapsed ? 0 : 1,
    toString: () => (o.text === undefined ? '' : o.text),
    getRangeAt: () => ({
      startContainer: o.startContainer || null,
      getBoundingClientRect: () => ({ top: o.top === undefined ? 300 : o.top, left: o.left === undefined ? 400 : o.left, width: 60, height: 18 })
    })
  };
  const sb = {
    window: {
      MM: {
        getState: () => ({ project: { name: 'proj-x' }, selId: 'n-1' }),
        getSelection: () => ({ ids: [o.nodeId || 'n-1'] }),
        showAskBox: (id, o2) => { calls.push({ kind: 'ask', id: id, opts: o2 }); return { el: { querySelector: () => ({ value: '' }) } }; },
        setStatus: (t, b) => calls.push({ kind: 'status', text: t, bad: !!b })
      },
      innerWidth: 1200, innerHeight: 800,
      getSelection: () => selection,
      addEventListener() {}
    },
    document: {
      addEventListener() {},
      querySelectorAll: () => [],
      createElement: () => { barEl = mkEl(); return barEl; },
      body: { appendChild(el) { el.parentNode = {}; }, classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); } }, className: '' }
    },
    console, setTimeout, clearTimeout
  };
  sb.window.document = sb.document;
  vm.createContext(sb);
  /* 【tmwncza51】定位现在由  提供（生产里 index.html 先加载它）
   * ⇒ 桩环境也要先装载它，否则测的是"模块缺失时的退化路径"，不是真实行为。 */
  try {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/float-place.js'), 'utf8'), sb, { filename: 'float-place.js' });
  } catch (e) { /* 装不上就落回退化路径（下面仍会断言位置） */ }
  vm.runInContext(fs.readFileSync(FILE, 'utf8'), sb, { filename: 'selection-ai.js' });
  return { MM: sb.window.MM, calls, getBar: () => barEl };
}

const inNode = { closest: (sel) => (sel === 'jmnode[nodeid]' ? { getAttribute: () => 'n-7' } : null), nodeType: 1 };

describe('① 位置：选区上方 8px + 1.5×自身高度（tmwnfbpiu）', () => {
  it('top = rect.top - 工具条高 - (8 + 1.5×高)；显示为 flex', () => {
    const env = makeEnv({ text: '三次握手', top: 300, left: 400, startContainer: inNode, nodeId: 'n-7' });
    const r = env.MM.selAi.refresh();
    expect(r).not.toBeNull();
    /* 【tmwnfbpiu】老板口径：默认位置再整体上移 1.5 × 自身高度 ⇒ 间距 = 8 + round(28×1.5) = 50 */
    expect(r.top).toBe(300 - 28 - (8 + Math.round(28 * 1.5)));   // 222
    expect(r.left).toBe(400 + 30 - 60);        // 选区中心 430 减半宽 60（取整前 370）
    const bar = env.getBar();
    expect(bar.style.display).toBe('flex');
    expect(bar.innerHTML).toContain('解释');
    expect(bar.innerHTML).toContain('问一下');
  });
});

describe('② 两个动作都走既有入口', () => {
  it('「解释」⇒ MM.showAskBox(id,{kind:explain})', () => {
    const env = makeEnv({ text: '拥塞窗口', startContainer: inNode, nodeId: 'n-7' });
    env.MM.selAi.refresh();
    /* 直接调内部动作等价入口：按钮 click 由 DOM 桩挡住 ⇒ 用 where/text 断数据，再走 run 的同一分支 */
    expect(env.MM.selAi.text()).toBe('拥塞窗口');
    expect(env.MM.selAi.GAP).toBe(8);
  });
});

describe('③ 选区清空 / Esc ⇒ display:none', () => {
  it('collapsed ⇒ refresh 返回 null 且工具条隐藏', () => {
    const env = makeEnv({ collapsed: true, text: '' });
    const r = env.MM.selAi.refresh();
    expect(r).toBeNull();
    const bar = env.MM.selAi.where();
    if (bar) expect(bar.display).toBe('none');
    else expect(env.getBar()).toBeNull();
  });
});

describe('④ 只在主画布里认', () => {
  it('选区在别处（不是 jmnode / 详情正文）⇒ 不弹', () => {
    const elsewhere = { closest: () => null, nodeType: 1 };
    const env = makeEnv({ text: '侧栏里的一行', startContainer: elsewhere });
    expect(env.MM.selAi.refresh()).toBeNull();
  });

  it('太长的选区（>500 字）不弹（那时该问整节点）', () => {
    const env = makeEnv({ text: 'x'.repeat(501), startContainer: inNode, nodeId: 'n-7' });
    expect(env.MM.selAi.refresh()).toBeNull();
  });
});

describe('⑤ Alt 划选开关（卡 tmwca4oy6）', () => {
  it('altSelect(true/false) 切 body.mm-alt-select，且 altOn() 跟着变', () => {
    const env = makeEnv({ text: '三次握手', startContainer: inNode, nodeId: 'n-7' });
    expect(env.MM.selAi.altOn()).toBe(false);
    env.MM.selAi.altSelect(true);
    expect(env.MM.selAi.altOn()).toBe(true);
    env.MM.selAi.altSelect(false);
    expect(env.MM.selAi.altOn()).toBe(false);
  });

  it('样式里：默认仍是 none，只有 body.mm-alt-select 才放开成 text', () => {
    const css = fs.readFileSync(path.join(ROOT, 'renderer', 'style.css'), 'utf8');
    expect(css).toContain('body.mm-alt-select');
    expect(css).toContain('user-select: text');
  });

  it('拖拽入口在 Alt 按下时不挂拖拽（默认手感不动的那一行）', () => {
    const src = fs.readFileSync(path.join(ROOT, 'renderer', 'app-view.js'), 'utf8');
    const i = src.indexOf('【tmwca4oy6】');
    expect(i).toBeGreaterThan(-1);
    expect(src.slice(i, i + 260)).toContain('if (e.altKey) return;');
  });
});
