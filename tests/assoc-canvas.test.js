/* ============================================================
 * tests/assoc-canvas.test.js — 画布版关联笔记（卡 tmwbqqsob）的判据
 * ------------------------------------------------------------
 * 守五件事：
 *   ① **数据形状**：`kind:'canvas'` + `canvas{project,sources,at}` 合法；未知 kind / 缺 project /
 *      来源 type 不是 node|file / 未知键 ⇒ **响亮拒绝并点名**。旧 assoc（没有 kind）**仍合法**，
 *      且校验**不改写数据**（JSON 逐字相同 ⇒ 23 篇旧笔记的字节不会因为这次改动而变）。
 *   ② **同一个列表**：画布版出现在关联笔记列表里（不是第二个列表），但带 `is-canvas` 类 + `data-kind`
 *      + 不同图标（🖼 vs 📝）；样式里两支颜色不同（给两个色值）。
 *   ③ **点开进小窗画布**：点画布版那行 ⇒ 调 `MM.openCanvasProject(画布项目)`，**不**走普通笔记页。
 *   ④ **宿主没就绪不装**：没有 `openCanvasProject` ⇒ 记录"未就绪"并退到笔记页（不静默无反应）。
 *   ⑤ **来源清单**：笔记页里列出 N 条（节点/文件分列），节点行走 `data-node`/`data-project`（复用
 *      既有 `followNodeRef`），文件行带 `data-type="file"`（走 `MM.openByChain`）。
 * ============================================================ */
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assocModel = require('../src/assoc.js');

/* ---------------- ① 数据形状 ---------------- */
describe('① 数据形状：kind/canvas 合法且校验不改写数据', () => {
  const canvasAssoc = () => ({
    id: 'a-canvas1', members: [{ project: 'comnet', id: 'n1' }, { project: 'comnet', id: 'n2' }],
    kind: 'canvas',
    canvas: {
      project: '画布项目甲', at: '2026-11-11T06:00:00.000Z',
      sources: [
        { type: 'node', project: 'book-linux-net', id: 'tcp-1', label: '拥塞控制' },
        { type: 'file', path: 'attachments/x.md', label: '附件' }
      ]
    }
  });

  it('合法的画布版通过；旧 assoc（没有 kind）也通过', () => {
    expect(assocModel.validateAssoc(canvasAssoc(), 0).ok).toBe(true);
    expect(assocModel.validateAssoc({ id: 'a-old', members: [{ project: 'p', id: 'a' }, { project: 'p', id: 'b' }], title: '旧笔记', note: '<p>旧正文</p>' }, 0).ok).toBe(true);
  });

  it('校验是**只读**的：过一遍校验之后 JSON 逐字不变（旧 23 篇不会被改写）', () => {
    const legacy = { id: 'a-old', members: [{ project: 'p', id: 'a' }, { project: 'p', id: 'b' }], note: '<p>x</p>' };
    const before = JSON.stringify(legacy);
    assocModel.validateAssoc(legacy, 0);
    expect(JSON.stringify(legacy)).toBe(before);
    const c = canvasAssoc();
    const b2 = JSON.stringify(c);
    assocModel.validateAssoc(c, 0);
    expect(JSON.stringify(c)).toBe(b2);
  });

  it('未知 kind / 缺 canvas.project / 来源 type 非法 / 未知键 ⇒ 点名拒绝', () => {
    const bad1 = Object.assign(canvasAssoc(), { kind: 'drawing' });
    const r1 = assocModel.validateAssoc(bad1, 0);
    expect(r1.ok).toBe(false);
    expect(r1.errors.join()).toContain('kind 只能是 note / canvas');

    const bad2 = canvasAssoc(); delete bad2.canvas.project;
    const r2 = assocModel.validateAssoc(bad2, 0);
    expect(r2.ok).toBe(false);
    expect(r2.errors.join()).toContain('缺少 project');

    const bad3 = canvasAssoc(); bad3.canvas.sources[0].type = 'video';
    const r3 = assocModel.validateAssoc(bad3, 0);
    expect(r3.ok).toBe(false);
    expect(r3.errors.join()).toContain('type 只能是 node / file');

    const bad4 = canvasAssoc(); bad4.canvas.sources[0].zzz = 1;
    const r4 = assocModel.validateAssoc(bad4, 0);
    expect(r4.ok).toBe(false);
    expect(r4.errors.join()).toContain('未知键 zzz');

    const bad5 = canvasAssoc(); delete bad5.kind;               // 有 canvas 却没 kind ⇒ 拒绝（不靠猜）
    const r5 = assocModel.validateAssoc(bad5, 0);
    expect(r5.ok).toBe(false);
    expect(r5.errors.join()).toContain('kind 不是 canvas');
  });

  it('访问器：isCanvas / canvasOf / sourcesOf 是唯一判定处', () => {
    const c = canvasAssoc();
    expect(assocModel.isCanvas(c)).toBe(true);
    expect(assocModel.canvasOf(c).project).toBe('画布项目甲');
    expect(assocModel.sourcesOf(c).length).toBe(2);
    expect(assocModel.isCanvas({ id: 'a', members: [] })).toBe(false);
    expect(assocModel.sourcesOf({ id: 'a', members: [] })).toEqual([]);
  });
});

/* ---------------- ②③④⑤ 渲染层（vm + 最小 DOM 桩） ---------------- */
function makeRow(kind, i) {
  const attrs = { 'data-i': String(i), 'data-kind': kind };
  const l = {};
  return {
    attrs, listeners: l,
    getAttribute: (k) => (attrs[k] === undefined ? null : attrs[k]),
    addEventListener: (t, fn) => { l[t] = fn; },
    click: () => l.click && l.click({ preventDefault() {} })
  };
}

describe('②③④ 关联笔记列表：同列表、换色、点开进小窗画布' /* tmwlcqfrd */, () => {
  let MM;
  let html;
  let rows;
  let statuses;
  let pages;
  let opened;
  const el = {
    set innerHTML(v) { html = String(v); },
    get innerHTML() { return html; },
    querySelectorAll: () => rows,
    querySelector: () => null,
    addEventListener() {}
  };

  beforeEach(() => {
    html = ''; statuses = []; pages = []; opened = [];
    const sb = { window: {}, document: { createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, addEventListener() {} }), querySelector: () => null, addEventListener() {} }, console };
    vm.createContext(sb);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'renderer', 'app-assoc.js'), 'utf8'), sb, { filename: 'app-assoc.js' });
    MM = sb.window.MM;
    MM.setStatus = (t, e) => statuses.push([t, !!e]);
    MM.escHtml = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    MM.showAssocPage = (a) => pages.push(a.id);
    MM.getState = () => ({ project: { name: 'comnet' }, jm: {}, assoc: [] });
    MM.fdQ = () => ({ textContent: '', innerHTML: '', querySelector: () => null, querySelectorAll: () => [] });
    const items = [
      { id: 'a-note1', effectiveTitle: '普通笔记甲', members: [{ project: 'comnet', id: 'n1' }, { project: 'comnet', id: 'n2' }], hasNote: true, kind: 'note' },
      { id: 'a-canvas1', effectiveTitle: '画布版乙', members: [{ project: 'comnet', id: 'n1' }, { project: 'comnet', id: 'n3' }], hasNote: false, kind: 'canvas', canvas: { project: '画布项目甲', sources: [] } }
    ];
    rows = [makeRow('note', 0), makeRow('canvas', 1)];
    MM.renderAssocEntries(el, { items: items }, { id: 'n1' });
  });

  it('同一个列表里两行都在，画布版带 is-canvas + data-kind=canvas + 图标 🖼', () => {
    expect(html).toContain('关联笔记（2）');
    expect((html.match(/class="assoc-entry/g) || []).length).toBe(2);
    expect(html).toContain('class="assoc-entry is-canvas" data-i="1" data-kind="canvas"');
    expect(html).toContain('class="assoc-entry" data-i="0" data-kind="note"');
    expect(html).toContain('🖼');
    expect(html).toContain('📝');
  });

  it('两支颜色不同（画布版走 --assoc-accent / --assoc-accent-ink 两个 token，且与普通款不同）', () => {
    /* 【卡 tmwlcqfrd】配色已 token 化（tokens.css），style.css 里不再有字面量 ⇒ 断言跟着搬家：
     * ① token 真的定义且两档不同；② 画布版规则真的引用它；③ 普通款不引用它。 */
    const tokens = fs.readFileSync(path.join(ROOT, 'renderer', 'tokens.css'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'renderer', 'style.css'), 'utf8');
    expect(tokens).toMatch(/--assoc-accent:\s*#7c5cff/);
    expect(tokens).toMatch(/--assoc-accent-ink:\s*#4b34c9/);
    expect(css).toContain('.assoc-entry.is-canvas');
    expect(css).toMatch(/\.assoc-entry\.is-canvas[^{]*\{[^}]*--assoc-accent|--assoc-accent/s);
    const plain = (css.match(/\.assoc-entry \{[^}]*\}/s) || [''])[0];
    expect(plain.includes('--assoc-accent')).toBe(false);
  });

  it('点画布版 ⇒ 调 MM.openCanvasProject(画布项目)，不走普通笔记页', () => {
    MM.openCanvasProject = (p) => { opened.push(p); return true; };
    rows[1].click();
    expect(opened).toEqual(['画布项目甲']);
    expect(pages).toEqual([]);
  });

  it('点普通笔记 ⇒ 仍走 showAssocPage（既有行为一个字不变）', () => {
    MM.openCanvasProject = (p) => { opened.push(p); return true; };
    rows[0].click();
    expect(pages).toEqual(['a-note1']);
    expect(opened).toEqual([]);
  });

  it('宿主没就绪 ⇒ 状态栏如实说 + 退到笔记页（不静默无反应）', () => {
    delete MM.openCanvasProject;
    rows[1].click();
    expect(pages).toEqual(['a-canvas1']);
    const msg = statuses.map((x) => x[0]).join('|');
    expect(msg).toContain('小窗宿主未就绪');
    /* 【卡 tmwlcqfrd】文案不再带卡号，但**必须点名是哪一篇**（"又静默又说不清"才是缺陷） */
    expect(msg).toContain('画布项目甲');
  });
});

describe('⑤ 来源清单：笔记页里逐条列出，节点/文件分开绑', () => {
  it('画布版笔记页的 html 里有「来源清单（N 条：节点 x / 文件 y）」与逐行 data-type', () => {
    const holders = {};
    const mk = (k) => (holders[k] = holders[k] || { textContent: '', innerHTML: '', appendChild() {}, querySelector: () => null, querySelectorAll: () => [] });
    const sb = { window: {}, document: { createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, addEventListener() {} }), querySelector: () => null, addEventListener() {} }, console };
    vm.createContext(sb);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'renderer', 'app-assoc.js'), 'utf8'), sb, { filename: 'app-assoc.js' });
    const MM = sb.window.MM;
    MM.getState = () => ({ project: { name: 'comnet' }, jm: {}, assoc: [], assetBase: '' });
    MM.escHtml = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    MM.fdQ = (box, sel) => mk(sel);
    MM.setStatus = () => {};
    MM.positionFdBox = () => {};
    const canvasAssoc = {
      id: 'a-canvas1', effectiveTitle: '画布版乙',
      members: [{ project: 'comnet', id: 'n1' }, { project: 'comnet', id: 'n3' }],
      kind: 'canvas', note: '',
      canvas: {
        project: '画布项目甲', at: '2026-11-11T06:00:00.000Z',
        sources: [
          { type: 'node', project: 'book-linux-net', id: 'tcp-1', label: '拥塞控制' },
          { type: 'node', project: 'book-net-topdown', id: 'td-ch3-cc', label: '拥塞控制章' },
          { type: 'file', path: 'attachments/x.md', label: '附件甲' }
        ]
      }
    };
    MM.renderAssocPage({}, canvasAssoc, { id: 'n1' });
    const rel = holders['.fd-related'].innerHTML;
    expect(rel).toContain('来源清单（画布项目 画布项目甲 · 3 条：节点 2 / 文件 1）');
    expect((rel.match(/data-type="node"/g) || []).length).toBe(2);
    expect((rel.match(/data-type="file"/g) || []).length).toBe(1);
    expect(rel).toContain('data-node="tcp-1" data-project="book-linux-net"');
    expect(rel).toContain('来源快照：2026-11-11T06:00:00.000Z');
  });
});
