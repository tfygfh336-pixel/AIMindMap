/* 浮层组件（renderer/overlay-view.js）的三条判据：打开 / 关闭并还焦点 / 连开三节点浮层根恒 1。
 * 与工程既有做法一致：自己搭最小 DOM 桩（不加 jsdom 依赖），用 vm 加载**真文件**。 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = fs.readFileSync(path.join(ROOT, 'renderer', 'overlay-view.js'), 'utf8');

class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    /* ⚠️ `nodeType` 是真 DOM 的**标准属性**，桩里不写就等于"所有元素都不是元素"：
     * `overlay-view.js` 用 `activeElement.nodeType === 1` 认"焦点是不是落在元素上"，
     * 缺了它 ⇒ `lastFocus` 永远是 null ⇒ **关闭后焦点归还会被静默跳过**（本条判据因此红过一次）。 */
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
  closest(sel) { return this.className && String(this.className).split(/\s+/).indexOf(sel.replace(/^\./, '')) >= 0 ? this : null; }
  querySelector(sel) {
    const cls = sel.replace(/^\./, '');
    const hit = (n) => (n.className && String(n.className).split(/\s+/).indexOf(cls) >= 0 ? n : null);
    for (const c of this.children) { const h = hit(c) || (c.querySelector && c.querySelector(sel)); if (h) return h; }
    return null;
  }
}

const doc = {
  activeElement: null,
  body: new El('body'),
  listeners: {},
  createElement: (t) => new El(t),
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
};
function all() {
  const out = [];
  (function walk(n) { for (const c of n.children || []) { out.push(c); walk(c); } })(doc.body);
  return out;
}
doc.querySelectorAll = (sel) => {
  const cls = sel.replace(/^\./, '');
  return all().filter((n) => n.className && String(n.className).split(/\s+/).indexOf(cls) >= 0);
};
doc.getElementById = () => null;

const sandbox = { window: {}, document: doc, console };
sandbox.window.document = doc;
vm.createContext(sandbox);
vm.runInContext(SRC, sandbox, { filename: 'overlay-view.js' });

const OV = sandbox.window.MM.overlayView;

describe('浮层 · 打开', () => {
  it('open 后浮层可见、焦点进入浮层、节点 id 落到 data 属性', () => {
    const trigger = new El('button');
    doc.body.appendChild(trigger);
    doc.activeElement = trigger;
    expect(OV.open({ nodeId: 'n1', kind: 'rich' })).toBe(true);
    const root = doc.querySelectorAll('.mm-overlay')[0];
    expect(root.style.display).toBe('');
    expect(root.getAttribute('data-node-id')).toBe('n1');
    expect(doc.querySelectorAll('.mm-overlay-box')[0].focused).toBe(true);
  });
});

describe('浮层 · 关闭（焦点归还）', () => {
  it('close 后隐藏，焦点回到打开它的元素', () => {
    const trigger = doc.querySelectorAll('.mm-node-badge')[0] || (() => { const b = new El('button'); doc.body.appendChild(b); doc.activeElement = b; return b; })();
    doc.activeElement = trigger;
    OV.open({ nodeId: 'n2' });
    OV.close();
    const root = doc.querySelectorAll('.mm-overlay')[0];
    expect(root.style.display).toBe('none');
    expect(doc.activeElement).toBe(trigger);
  });
});

describe('浮层 · ESC 与连开（根恒 1）', () => {
  it('ESC 关闭；连续开三个节点，浮层根数仍是 1', () => {
    OV.open({ nodeId: 'a' }); OV.open({ nodeId: 'b' }); OV.open({ nodeId: 'c' });
    expect(doc.querySelectorAll('.mm-overlay').length).toBe(1);
    expect(doc.querySelectorAll('.mm-overlay')[0].getAttribute('data-node-id')).toBe('c');
    const [kd] = doc.listeners.keydown;
    kd({ key: 'Escape', preventDefault() {} });
    expect(OV.isOpen()).toBe(false);
  });
});
