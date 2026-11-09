/* ============================================================
 * 详情代码块装饰层（语言标签 + 复制控件）的**两条硬约束**判据 —— 2026-11-06
 * ------------------------------------------------------------
 * 为什么要单独立一条：装饰层是往**用户正文容器**（`.fd-detail-content`）里插 DOM 的，
 * 而"正文容器的文字与标签只能来自 `detail`"是既有契约（`scripts/smoke/52-详情渲染.js` 的
 * 「真实语料真渲染」逐字判它）。第一版把「复制」写成 `textContent`、把控件写成 `<button>`
 * ⇒ 那条判据立刻红（多出"代码复制"四个字 + 一个白名单外的 `button`），而且是**抽样抽到才红**
 * （很难现场看见）。所以把两条约束**钉在单元级**：样式怎么画随便，**DOM 里不许出现这两样**。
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

/* ---------- 最小 DOM 桩（只够跑 decorateCodeBlocks；元素要支持 classList / dataset / 插入） ---------- */
class CL {
  constructor(el) { this.el = el; this.set = new Set(); }
  add(c) { this.set.add(c); }
  remove(c) { this.set.delete(c); }
  contains(c) { return this.set.has(c); }
  toString() { return Array.from(this.set).join(' '); }
}

class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.nodeType = 1;
    this.className = '';
    this.dataset = {};
    this.attrs = {};
    this.children = [];
    this.parentNode = null;
    this._text = '';
    this.listeners = {};
    this.classList = new CL(this);
  }
  set textContent(v) { this._text = String(v); }
  get textContent() {
    let s = this._text;
    for (const c of this.children) s += c.textContent;
    return s;
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] === undefined ? null : this.attrs[k]; }
  /* ⚠️ 真 DOM 的 `appendChild` 会把节点从旧父节点**摘走**（这里就是 `wrap.appendChild(pre)`）；
   * 桩里不摘 ⇒ 正文文字被数两遍，判据会假红。 */
  appendChild(c) {
    if (c.parentNode) {
      const i = c.parentNode.children.indexOf(c);
      if (i >= 0) c.parentNode.children.splice(i, 1);
    }
    c.parentNode = this;
    this.children.push(c);
    return c;
  }
  insertBefore(n, ref) {
    const i = this.children.indexOf(ref);
    n.parentNode = this;
    this.children.splice(i < 0 ? this.children.length : i, 0, n);
    return n;
  }
  remove() {
    if (!this.parentNode) return;
    const i = this.parentNode.children.indexOf(this);
    if (i >= 0) this.parentNode.children.splice(i, 1);
    this.parentNode = null;
  }
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
  fire(t, ev) { (this.listeners[t] || []).forEach((fn) => fn(ev || {})); }
  querySelectorAll(sel) {
    const out = [];
    const want = String(sel).split('>').pop().trim().toUpperCase();
    (function walk(n) { for (const c of n.children) { if (c.tagName === want) out.push(c); walk(c); } })(this);
    return out;
  }
}

const doc = {
  body: new El('body'),
  createElement: (t) => new El(t),
  execCommand() { return true; },
};

/* ---------- 装真文件 ---------- */
const sb = { window: {}, document: doc, console, setTimeout() {} };
sb.window.document = doc;
sb.window.MMHtmlWhitelist = W;                 // app-md 读 `root.MMHtmlWhitelist`
vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'renderer', 'app-md.js'), 'utf8'), sb, { filename: 'app-md.js' });
const MM = sb.window.MM;

/** 造一个"详情正文容器 + 一个围栏代码块"，返回 { dc, code, pre, copied } */
function fixture(lang) {
  const copied = [];
  sb.navigator = { clipboard: { writeText(t) { copied.push(t); } } };
  const dc = new El('div');
  dc.ownerDocument = doc;
  const pre = new El('pre');
  const code = new El('code');
  code.className = 'language-' + (lang || 'js');
  code.textContent = 'const a = 1;\nconsole.log(a);';
  pre.appendChild(code);
  dc.appendChild(pre);
  return { dc, code, pre, copied };
}

/** 收集"这次新插进 dc 的元素"（压平） */
function flat(n, out) {
  out = out || [];
  for (const c of n.children) { out.push(c); flat(c, out); }
  return out;
}

describe('代码块装饰 · 不往正文塞文字', () => {
  it('语言名与「复制/已复制」都不进 textContent（走 `attr(data-lang)` + CSS content）', () => {
    const { dc, code } = fixture('js');
    const before = dc.textContent;
    expect(MM.mdDecorateCode(dc)).toBe(1);
    expect(dc.textContent).toBe(before);                       // 正文文字**逐字不变**
    /* 只查**装饰件**（bar / lang / copy）：`fd-code` 与 `pre` 是包装层，它们的 textContent
     * 本来就包含代码原文（那是用户的），不是"装饰塞进来的字"。 */
    const DECOR = ['fd-code-bar', 'fd-code-lang', 'fd-code-copy'];
    const decor = flat(dc).filter((e) => DECOR.indexOf(e.className) >= 0);
    expect(decor.length).toBe(3);
    for (const el of decor) {
      expect(el.textContent, '装饰元素 .' + el.className + ' 自带文字了').toBe('');
    }
    const lang = flat(dc).filter((e) => e.className === 'fd-code-lang')[0];
    expect(lang.getAttribute('data-lang')).toBe('js');          // 语言名在属性上（CSS 画）
    expect(code.textContent).toContain('const a = 1;');          // 代码原文一个字不丢
  });

  it('无语言围栏 ⇒ data-lang 退成「代码」，同样不产生文字', () => {
    const { dc } = fixture('js');
    dc.children[0].children[0].className = '';
    MM.mdDecorateCode(dc);
    const lang = flat(dc).filter((e) => e.className === 'fd-code-lang')[0];
    expect(lang.getAttribute('data-lang')).toBe('代码');
    expect(lang.textContent).toBe('');
  });
});

describe('代码块装饰 · 只用白名单标签', () => {
  it('插进正文容器的每个元素的标签名都在 ALLOW_TAGS 里', () => {
    const { dc } = fixture('js');
    MM.mdDecorateCode(dc);
    const bad = flat(dc).map((e) => e.tagName.toLowerCase()).filter((t) => !W.isAllowedTag(t));
    expect(bad, '这些标签不在正文白名单里（`button` 就不在）').toEqual([]);
  });

  it('复制控件是 `span[role=button][tabindex=0]` 且带 aria-label', () => {
    const { dc } = fixture('js');
    MM.mdDecorateCode(dc);
    const btn = flat(dc).filter((e) => e.className === 'fd-code-copy')[0];
    expect(btn.tagName).toBe('SPAN');
    expect(btn.getAttribute('role')).toBe('button');
    expect(btn.getAttribute('tabindex')).toBe('0');
    expect(btn.getAttribute('aria-label')).toContain('复制');
  });
});

describe('代码块装饰 · 复制真的复制', () => {
  it('点一下 ⇒ 剪贴板收到代码原文，且控件进 `is-copied` 态', () => {
    const { dc, copied } = fixture('js');
    MM.mdDecorateCode(dc);
    const btn = flat(dc).filter((e) => e.className === 'fd-code-copy')[0];
    btn.fire('click');
    expect(copied).toEqual(['const a = 1;\nconsole.log(a);']);
    expect(btn.classList.contains('is-copied')).toBe(true);
  });

  it('键盘 Enter / 空格也能复制（`role=button` 要配得上键盘）', () => {
    const { dc, copied } = fixture('js');
    MM.mdDecorateCode(dc);
    const btn = flat(dc).filter((e) => e.className === 'fd-code-copy')[0];
    let prevented = 0;
    btn.fire('keydown', { key: 'Enter', preventDefault() { prevented++; } });
    btn.fire('keydown', { key: ' ', preventDefault() { prevented++; } });
    expect(copied.length).toBe(2);
    expect(prevented).toBe(2);
  });

  it('判别力：同一个 `<pre>` 再装饰一次不会叠加第二套控件（幂等）', () => {
    const { dc } = fixture('js');
    MM.mdDecorateCode(dc);
    MM.mdDecorateCode(dc);
    expect(flat(dc).filter((e) => e.className === 'fd-code-copy').length).toBe(1);
  });
});
