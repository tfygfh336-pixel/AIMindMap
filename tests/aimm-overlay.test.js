/* ============================================================
 * 站内链接 `aimm://` ⇒ 浮层（B+C 步3 · 1C 的"文字链接"那一半）的**接线**判据
 * ------------------------------------------------------------
 * 为什么单独立一条：`tests/overlay-view.test.js` 只证明**浮层自己能开**，
 * 证明不了"正文里点了 `aimm://` 会把这一次点击交给它"—— 那正是历史上栽过的缝
 * （模块都在、界面没接上）。本文件按**产品加载顺序**装进两个真文件
 * （`renderer/overlay-view.js` → `renderer/app-md.js`），只调**唯一实现**
 * `MM.mdFollowAim`（渲染层不为判据复制一份分支）。
 * 真帧（浮层真的出现在窗口里）归冒烟/截图，这里判"交给浮层的那份东西对不对"。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const W = require('../src/html-whitelist.js');

/* ---------- 最小 DOM 桩（只够跑这两个文件；`nodeType` 必须有，理由见 overlay-view.test.js） ---------- */
class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.nodeType = 1;
    this.children = [];
    this.attrs = {};
    this.style = {};
    this.className = '';
    this._text = '';
    this.focused = false;
    this.listeners = {};
  }
  set textContent(v) { this._text = String(v); }
  get textContent() { return this._text; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] === undefined ? null : this.attrs[k]; }
  removeAttribute(k) { delete this.attrs[k]; }
  appendChild(c) { this.children.push(c); c.parentNode = this; return c; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  focus() { doc.activeElement = this; for (const e of all()) e.focused = false; this.focused = true; }
  querySelector(sel) { const hit = match(sel); for (const c of this.children) { const h = hit(c) || (c.querySelector && c.querySelector(sel)); if (h) return h; } return null; }
  querySelectorAll(sel) { return all(this).filter(match(sel)); }
  closest(sel) { return match(sel)(this) ? this : null; }
}

const doc = {
  activeElement: null,
  body: new El('body'),
  listeners: {},
  createElement: (t) => new El(t),
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
  querySelector(sel) { return all().filter(match(sel))[0] || null; },
  querySelectorAll(sel) { return all().filter(match(sel)); },
  getElementById() { return null; },
};
function all(from) {
  const out = [];
  (function walk(n) { for (const c of n.children || []) { out.push(c); walk(c); } })(from || doc.body);
  return out;
}
/** `.cls` / `tag` 两种选择器就够（本文件不测更复杂的） */
function match(sel) {
  const s = String(sel).trim();
  if (s[0] === '.') {
    const cls = s.slice(1);
    return (n) => !!(n.className && String(n.className).split(/\s+/).indexOf(cls) >= 0);
  }
  return (n) => String(n.tagName || '').toUpperCase() === s.toUpperCase();
}

/* ---------- 装两个真文件 ---------- */
const sb = { window: {}, document: doc, console };
sb.window.document = doc;
vm.createContext(sb);

const follows = [];
const items = [];
const statuses = [];
vm.runInContext(fs.readFileSync(path.join(ROOT, 'renderer', 'overlay-view.js'), 'utf8'), sb, { filename: 'overlay-view.js' });

const MM = sb.window.MM;
/* ⚠️ 挂在 **window 上**（不是 MM 上）：app-md 读的是 root.MMHtmlWhitelist ——
 *   真页面里由 src/html-whitelist.js 的 UMD 装到 window，这里照它的落点放。 */
sb.window.MMHtmlWhitelist = W;
MM.getState = () => ({ project: { name: 'comnet' }, jm: {}, assoc: [] });
/* 假 `followNodeRef`：**只模拟"目标在不在"**，真实现仍归 app-actions.js（本文件不测画布）。 */
MM.followNodeRef = (proj, id) => { follows.push([proj, id]); return id !== 'missing'; };
MM.fdSelectItem = (box, item) => { items.push(item); return true; };
MM.setStatus = (t, e) => { statuses.push([t, !!e]); };

vm.runInContext(fs.readFileSync(path.join(ROOT, 'renderer', 'app-md.js'), 'utf8'), sb, { filename: 'app-md.js' });

const OV = MM.overlayView;
const bodyText = () => {
  const b = doc.querySelector('.mm-overlay-body');
  return b ? b.textContent : '';
};
const reset = () => { follows.length = 0; items.length = 0; statuses.length = 0; if (OV.isOpen()) OV.close({ keepFocus: true }); };

describe('站内链接 ⇒ 浮层 · 打开', () => {
  it('点 `aimm://项目/节点` ⇒ 画布跟到位 **且** 浮层打开并收到那个 nodeId', () => {
    reset();
    expect(MM.mdFollowAim('aimm://comnet/kn-tcp')).toBe(true);
    expect(follows).toEqual([['comnet', 'kn-tcp']]);       // ① 既有那条路没被顶掉
    expect(OV.isOpen()).toBe(true);                        // ② 浮层真开了
    const info = OV.info();
    expect(info.nodeId).toBe('kn-tcp');
    expect(info.kind).toBe('ref');
    expect(bodyText()).toContain('站内引用：comnet/kn-tcp'); // ③ 打开的是**这一次点击**的目标
  });

  it('带 `#条目` ⇒ 浮层正文点名定位到那一条（不是只给节点）', () => {
    reset();
    /* 第 2 个参数＝点击发生的那个详情框（真实点击一定落在框里；`fdSelectItem` 要它） */
    expect(MM.mdFollowAim('aimm://comnet/kn-tcp#item-2', { el: doc.body })).toBe(true);
    expect(items).toEqual(['item-2']);
    expect(bodyText()).toContain('定位到条目：#item-2');
  });
});

describe('站内链接 ⇒ 浮层 · 关闭与连开', () => {
  it('close 后浮层不可见并还焦点；连开三个节点浮层根仍恒 1', () => {
    reset();
    const trigger = new El('button');
    doc.body.appendChild(trigger);
    doc.activeElement = trigger;
    MM.mdFollowAim('aimm://comnet/a');
    MM.mdFollowAim('aimm://comnet/b');
    MM.mdFollowAim('aimm://comnet/c');
    expect(doc.querySelectorAll('.mm-overlay').length).toBe(1);   // 连开 = 换内容，不叠层
    expect(OV.info().nodeId).toBe('c');
    expect(bodyText()).toContain('站内引用：comnet/c');
    OV.close();
    expect(OV.isOpen()).toBe(false);
    expect(doc.activeElement).toBe(trigger);                      // 焦点回到打开它的元素
  });
});

describe('站内链接 ⇒ 浮层 · 失效目标', () => {
  it('目标不存在 ⇒ 不开浮层、返回 false、状态栏点名（不拿空框假装打开）', () => {
    reset();
    expect(MM.mdFollowAim('aimm://comnet/missing')).toBe(false);
    expect(OV.isOpen()).toBe(false);
    expect(statuses.length).toBe(1);
    expect(statuses[0][1]).toBe(true);
    expect(statuses[0][0]).toContain('站内链接打不开');
  });

  it('形状不对（`aimm://项目/`）⇒ 同一套响亮报错，且**不**碰画布', () => {
    reset();
    expect(MM.mdFollowAim('aimm://comnet/')).toBe(false);
    expect(follows).toEqual([]);
    expect(OV.isOpen()).toBe(false);
    expect(statuses[0][0]).toContain('形状不对');
  });
});

