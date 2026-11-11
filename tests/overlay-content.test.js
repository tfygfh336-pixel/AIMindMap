/* ============================================================
 * tests/overlay-content.test.js — 浮层承载**多种内容**（卡 tmwbpgbzr）的判据
 * ------------------------------------------------------------
 * 守四件事（每条都会红，不是"跑过了"）：
 *   ① **四种 kind 各开一次**：`subtree` / `project` / `note` / `visual` ⇒ 浮层里出现对应
 *      `data-mm-oc=<kind>`、标题 `data-mm-oc-title`、元素数 `data-mm-oc-count`（尺寸/读数口径
 *      与老板 2026-11-10 的"验收不许靠截图"一致：这里量的是 **DOM 元素数与文本**）。
 *   ② **一个入口**：只有 `MM.openInOverlay(kind, id)`；不认识的 kind ⇒ **响亮拒绝**（不白屏、不猜）。
 *   ③ **内容由 id 决定**：`subtree` 的 id 是节点 id、`note` 是关联笔记 id、`project` 是项目名；
 *      同一 kind 换 id ⇒ 换内容（不叠层，浮层根恒 1）。
 *   ④ **不接管既有 kind**：`ref` / `sandbox` / `mm-embed` 不归本文件管 ⇒ 传进来原样返回 false，
 *      不改它们的行为（`tests/aimm-overlay.test.js` 仍守 `ref` 那条）。
 *
 * 环境：最小 DOM 桩（与 `tests/aimm-overlay.test.js` 同款；工程里没有 jsdom，也不装）。
 * 真帧（浮层真的在窗口里）归冒烟，这里判"交给浮层的那份内容对不对"。
 * ============================================================ */
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ---------------- 最小 DOM 桩 ---------------- */
class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.nodeType = 1;
    this.children = [];
    this.attrs = {};
    this.style = {};
    this.className = '';
    this._text = '';
    this.listeners = {};
  }
  set textContent(v) { this._text = String(v); if (v === '') this.children = []; }
  get textContent() {
    if (this.children.length) return this.children.map((c) => c.textContent).join('');
    return this._text;
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] === undefined ? null : this.attrs[k]; }
  removeAttribute(k) { delete this.attrs[k]; }
  appendChild(c) { this.children.push(c); c.parentNode = this; return c; }
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
  focus() {}
  querySelector(sel) {
    for (const c of this.children) {
      if (match(sel)(c)) return c;
      const h = c.querySelector ? c.querySelector(sel) : null;
      if (h) return h;
    }
    return null;
  }
  querySelectorAll(sel) { return all(this).filter(match(sel)); }
}
const doc = {
  activeElement: null,
  body: new El('body'),
  createElement: (t) => new El(t),
  addEventListener() {},
  querySelector(sel) { return all().filter(match(sel))[0] || null; },
  querySelectorAll(sel) { return all().filter(match(sel)); },
};
function all(from) {
  const out = [];
  (function walk(n) { for (const c of n.children || []) { out.push(c); walk(c); } })(from || doc.body);
  return out;
}
function match(sel) {
  const s = String(sel).trim();
  if (s[0] === '.') {
    const cls = s.slice(1);
    return (n) => !!(n.className && String(n.className).split(/\s+/).indexOf(cls) >= 0);
  }
  return (n) => String(n.tagName || '').toUpperCase() === s.toUpperCase();
}

/* ---------------- 装两个真文件 ---------------- */
const sb = { window: {}, document: doc, console };
sb.window.document = doc;
vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'renderer', 'overlay-view.js'), 'utf8'), sb, { filename: 'overlay-view.js' });
const MM = sb.window.MM;

/** 一棵 3 层小树 + 一份关联笔记 + 一份 mm-visual spec（都只活在内存里，不碰 projects/） */
const TREE = {
  data: {
    id: 'root', topic: '根（判据用）', children: [
      { id: 'n-a', topic: '甲：传输层', children: [
        { id: 'n-a1', topic: '甲一：TCP', children: [{ id: 'n-a1x', topic: '甲一·细分', children: [] }] },
        { id: 'n-a2', topic: '甲二：UDP', children: [] }
      ] },
      { id: 'n-b', topic: '乙：网络层', children: [] }
    ]
  }
};
const ASSOC = { id: 'a-1', title: '独立笔记一：两个队列为什么必要', note: '<p>这是<b>一份独立笔记</b>的正文。</p>', members: [{ project: 'p', id: 'n-a1' }, { project: 'p', id: 'n-a2' }] };
const SPEC = { kind: 'flow', title: '判据用流程图', steps: [{ label: '一' }, { label: '二' }, { label: '三' }] };

function mindState() {
  const nodes = {};
  (function w(n) { nodes[n.id] = { id: n.id, topic: n.topic, data: { id: n.id, topic: n.topic }, children: n.children || [] }; (n.children || []).forEach(w); })(TREE.data);
  return { mind: { root: nodes.root, nodes } };
}
MM.getState = () => ({ project: { name: 'probe-proj', root: TREE.data }, jm: mindState(), assoc: [ASSOC] });
/* mm-visual 渲染核心：真实现要 vendor 客户端（懒加载）；这里只判**分派与容器**，
 * 用假渲染器返回一段最小 SVG —— 渲染器本身归 `mm-visual-block.js` 的判据。 */
MM.mmvParse = (src) => ({ ok: true, kind: 'flow', title: 'from-src', steps: [{ label: '一' }, { label: '二' }], src: String(src) });
MM.mmvRender = (spec) => ({ svg: '<svg width="120" height="40"><text>' + (spec.kind || '') + '</text></svg>', width: 120, height: 40 });
MM.Sanitize = { inject: (box, html) => { box.innerHTML = html; return true; } };

vm.runInContext(fs.readFileSync(path.join(ROOT, 'renderer', 'overlay-content.js'), 'utf8'), sb, { filename: 'overlay-content.js' });

const OC = MM.overlayContent;
const OV = MM.overlayView;
const body = () => doc.querySelector('.mm-overlay-body');
const rows = (b) => b.querySelectorAll('.mm-oc-row');
const reset = () => { if (OV.isOpen()) OV.close({ keepFocus: true }); };

/* ---------------- ① 四种 kind 各开一次 ---------------- */
describe('① 四种内容类型各开一次（kind + 元素数 + 标题）', () => {
  const cases = [
    ['subtree', 'n-a', { minCount: 4, title: '甲：传输层' }],
    ['project', '', { minCount: 3, title: 'probe-proj' }],
    ['note', 'a-1', { minCount: 2, title: '独立笔记一：两个队列为什么必要' }],
    ['visual', 'n-a1', { minCount: 3, title: 'flow · 判据用流程图' }]
  ];
  cases.forEach(([kind, id, want]) => {
    it('`' + kind + '` ⇒ data-mm-oc=' + kind + '、标题与元素数都对得上', () => {
      reset();
      const r = MM.openInOverlay(kind, id, kind === 'visual' ? { spec: SPEC } : {});
      expect(r.ok).toBe(true);
      expect(r.kind).toBe(kind);
      expect(OV.info().open).toBe(true);
      expect(OV.info().kind).toBe(kind);
      const b = body();
      expect(b.getAttribute('data-mm-oc')).toBe(kind);
      expect(b.getAttribute('data-mm-oc-ok')).toBe('1');
      expect(b.getAttribute('data-mm-oc-title')).toBe(want.title);
      const count = Number(b.getAttribute('data-mm-oc-count'));
      expect(count).toBeGreaterThanOrEqual(want.minCount);
      /* 可见元素数（DOM 读数，不是截图）：浮层根的个数恒 1 */
      expect(doc.querySelectorAll('.mm-overlay').length).toBe(1);
      expect(b.querySelectorAll('.mm-oc-row').length + b.children.length).toBeGreaterThan(0);
    });
  });

  it('四种 kind 都在 `KINDS` 里登记（加内容 = 加分支 + 登记，不另造入口）', () => {
    expect(OC.KINDS).toEqual(['subtree', 'project', 'note', 'visual']);
    expect(typeof MM.openInOverlay).toBe('function');
    expect(MM.overlaySubtree).toBeUndefined();
    expect(MM.overlayProject).toBeUndefined();
  });
});

/* ---------------- ② 一个入口 + 响亮拒绝 ---------------- */
describe('② 一个入口：不认识的 kind 响亮拒绝', () => {
  it('`openInOverlay("graph")` ⇒ ok=false 且点名可选集合（不白屏、不猜）', () => {
    reset();
    const r = MM.openInOverlay('graph', 'n-a');
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('不认识的 kind=graph');
    expect(r.reason).toContain('subtree');
    expect(OV.isOpen()).toBe(false);
  });

  it('kind 缺省 / 空串 ⇒ 同样拒绝', () => {
    expect(MM.openInOverlay('', 'n-a').ok).toBe(false);
    expect(MM.openInOverlay(undefined, 'n-a').ok).toBe(false);
  });
});

/* ---------------- ③ 内容由 id 决定 + 换内容不叠层 ---------------- */
describe('③ 内容由 id 决定：换 id = 换内容，浮层根恒 1', () => {
  it('subtree：n-a 有 4 行、n-b 有 1 行；info().id 跟着变', () => {
    reset();
    MM.openInOverlay('subtree', 'n-a');
    const c1 = rows(body()).length;
    expect(OV.info().id).toBe('n-a');
    MM.openInOverlay('subtree', 'n-b');
    const c2 = rows(body()).length;
    expect(OV.info().id).toBe('n-b');
    expect(c1).toBe(4);        // n-a + n-a1 + n-a1x + n-a2
    expect(c2).toBe(1);        // n-b
    expect(doc.querySelectorAll('.mm-overlay').length).toBe(1);
  });

  it('note：不存在的 assocId ⇒ ok=false 且报文点名（不画空框）', () => {
    reset();
    MM.openInOverlay('note', 'a-nope');
    const b = body();
    expect(b.getAttribute('data-mm-oc-ok')).toBe('0');
    expect(String(b.textContent)).toContain('a-nope');
  });

  it('subtree：不存在的节点 id ⇒ ok=false 且点名（不白屏）', () => {
    reset();
    MM.openInOverlay('subtree', 'n-ghost');
    expect(String(body().textContent)).toContain('n-ghost');
    expect(body().getAttribute('data-mm-oc-ok')).toBe('0');
  });
});

/* ---------------- ④ 不接管既有 kind ---------------- */
describe('④ 既有 kind（ref / sandbox / mm-embed）不归本文件管', () => {
  it('`MM.overlayContent.render({kind:"ref"})` ⇒ 返回 false 且不写 body（不抢别人的内容）', () => {
    reset();
    OV.open({ nodeId: 'n-a', kind: 'ref', payload: {} });
    const before = body().getAttribute('data-mm-oc');
    const r = OC.render({ kind: 'ref', nodeId: 'n-a' });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('这个浮层不管 kind=ref');
    expect(body().getAttribute('data-mm-oc')).toBe(before);   // 没有留下本文件的标记
  });

  it('close 之后内容被清掉（不留半张旧内容）', () => {
    MM.openInOverlay('subtree', 'n-a');
    expect(body().getAttribute('data-mm-oc')).toBe('subtree');
    OV.close();
    expect(body().getAttribute('data-mm-oc')).toBe(null);
    expect(body().children.length).toBe(0);
  });
});

/* ---------------- ⑥ 详情里点 `aimm://` 链接 ⇒ 浮层里是**对应内容** ---------------- */
describe('⑥ 详情里点站内链接 ⇒ 浮层显示目标子树（装了分派器）/ 退回文本框（没装）', () => {
  /** 把 `app-md.js` 也装进来（按真页面顺序：overlay-view → overlay-content → app-md） */
  function loadAppMd() {
    const W = require('../src/html-whitelist.js');
    sb.window.MMHtmlWhitelist = W;
    const follows = [];
    MM.followNodeRef = (proj, id) => { follows.push([proj, id]); return id !== 'n-ghost'; };
    MM.fdSelectItem = () => true;
    MM.setStatus = () => {};
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'renderer', 'app-md.js'), 'utf8'), sb, { filename: 'app-md.js' });
    return { follows };
  }

  it('装了 `overlay-content.js` ⇒ kind=subtree、id=目标节点、正文行数=4（不是那两行纯文本）', () => {
    reset();
    loadAppMd();
    const ok = MM.mdFollowAim('aimm://probe-proj/n-a');
    expect(ok).toBe(true);
    const info = OV.info();
    expect(info.open).toBe(true);
    expect(info.kind).toBe('subtree');
    expect(info.id).toBe('n-a');
    expect(rows(body()).length).toBe(4);
    expect(String(body().textContent)).toContain('甲：传输层');
    expect(String(body().textContent)).not.toContain('内容渲染由步2 的沙箱块接管');
  });

  it('没装分派器（老环境）⇒ 退回 kind=ref 的两行纯文本，导航与浮层行为不变', () => {
    reset();
    const keep = { oc: MM.overlayContent, open: MM.openInOverlay };
    delete MM.overlayContent;
    delete MM.openInOverlay;
    try {
      MM.mdFollowAim('aimm://probe-proj/n-a');
      const info = OV.info();
      expect(info.open).toBe(true);
      expect(info.kind).toBe('ref');                     // 契约：老路径逐字不变
      expect(String(body().textContent)).toContain('站内引用：probe-proj/n-a');
    } finally {
      MM.overlayContent = keep.oc;
      MM.openInOverlay = keep.open;
    }
  });
});

/* ---------------- 读数（打印出来就是交付里的数字） ---------------- */
describe('⑤ 读数：四种 kind 的 DOM 证据（可复跑）', () => {
  it('每种 kind 的 title / count / 行数 一行一条', () => {
    const lines = [];
    [['subtree', 'n-a', {}], ['project', '', {}], ['note', 'a-1', {}], ['visual', 'n-a1', { spec: SPEC }]].forEach(([k, id, o]) => {
      reset();
      MM.openInOverlay(k, id, o);
      const b = body();
      lines.push([k, 'title=' + b.getAttribute('data-mm-oc-title'),
        'count=' + b.getAttribute('data-mm-oc-count'),
        'rows=' + rows(b).length,
        'bodyChildren=' + b.children.length].join(' | '));
    });
    reset();
    // eslint-disable-next-line no-console
    console.log('\n[overlay-content 读数]\n' + lines.join('\n'));
    expect(lines.length).toBe(4);
  });
});
