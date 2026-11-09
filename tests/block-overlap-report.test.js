/* ============================================================
 * tests/block-overlap-report.test.js — 块「不许叠」判定（`MM.blockOverlapReport`）
 * ------------------------------------------------------------
 * 由来（老板原话，2026-11-05）：「刚打开的时候这些块怎么叠在一起了，加一个**不能叠起来**的判定，
 *   除非打开的是二次窗口，比如节点详情这种、或者关联笔记之类的，这种允许叠」。
 *
 * 这一层的判据为什么必须在这里（而不是只靠真帧冒烟）：
 *   · 真帧只能证明"这一个项目当前没叠"，证不了"两块只要相交就一定报"；
 *   · 白名单一旦写成"看起来像浮层就跳过"，真帧照样绿 —— 那正是本项目最贵的一类亏（门禁在空转）。
 *   ⇒ 这里用**假 DOM**（只实现判定真正会碰的那几个成员）逐条钉：
 *     相交必报（含面积）/ 只贴边不算叠 / 白名单命中记进 `allowed[]` 且**不影响 ok** / 量不到的节点记 `skipped`。
 *
 * 能力边界：这不跑真布局（jsMind 的坐标由真页面给）。真帧读数由冒烟域调同一个函数拿。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 把 embed-block.js（IIFE）装进假 window/document，只喂判定要用的东西。 */
function makeWorld(opts) {
  const o = opts || {};
  const panel = {
    _nodes: Object.create(null),
    querySelector(sel) {
      const m = /jmnode\[nodeid="([^"]+)"\]/.exec(sel);
      return m ? (this._nodes[m[1]] || null) : null;
    },
    querySelectorAll() { return []; }
  };
  const surfaces = o.surfaces || [];
  const document = {
    getElementById: (id) => (id === 'jsmind_container' ? panel : null),
    querySelectorAll: (sel) => surfaces.filter((s) => s.sel === sel).map((s) => s.el),
    createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, classList: { add() {}, remove() {}, contains: () => false } })
  };
  const window = {};
  /* 主窗状态（省略 jm 时 `currentJm()` 的唯一来源）：默认没有（= 纯浏览器/桩），
   * 需要测"省略 jm 也能取到当前导图"那条时由 `opts.state` 注入。 */
  if (o.state) window.MMApp = { getState: () => o.state };
  const src = fs.readFileSync(path.join(ROOT, 'renderer', 'embed-block.js'), 'utf8');
  new Function('window', 'document', src)(window, document);
  return { MM: window.MM, panel, document, window };
}

/** 一个块宿主节点：只给判定用到的字段（id / embed）+ 一个能给出矩形的元素 */
function block(id, w, h, rect) {
  return { id, topic: id, children: [], embed: { kind: 'layered', w, h, layers: [{ title: 'L', items: [{ label: 'x' }] }] }, __rect: rect };
}
function nodeEl(rect) {
  return {
    getBoundingClientRect: () => ({ left: rect.left, top: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top, right: rect.right, bottom: rect.bottom })
  };
}
function tree(nodes) { return { id: 'root', topic: 'root', children: nodes }; }

function run(nodes, opts) {
  const w = makeWorld(opts);
  w.MM.adapter = { getRoot: () => tree(nodes) };
  nodes.forEach((n) => { w.panel._nodes[n.id] = nodeEl(n.__rect); });
  return w.MM.blockOverlapReport({ view: { e_panel: w.panel } });
}

describe('块重叠判定：相交必报', () => {
  it('两块相交 ⇒ ok=false，pairs 一条，点名的就是这两个 id，且给出重叠面积', () => {
    const a = block('b-a', 300, 200, { left: 0, top: 0, right: 40, bottom: 40 });
    const b = block('b-b', 300, 200, { left: 60, top: 0, right: 100, bottom: 40 });
    const r = run([a, b]);
    expect(r.ok).toBe(false);
    expect(r.blocks).toBe(2);
    expect(r.pairs.length).toBe(1);
    expect([r.pairs[0].a, r.pairs[0].b]).toEqual(['b-a', 'b-b']);
    /* 两个 300×200 的块，中心 x 差 60、y 同为 20 ⇒ 重叠宽 300-60=240、高 200 ⇒ 48000 */
    expect(r.pairs[0].overlapArea).toBe(240 * 200);
    expect(r.allowed).toEqual([]);
  });

  it('互不相交 ⇒ ok=true、pairs 为空', () => {
    const a = block('b-a', 200, 100, { left: 0, top: 0, right: 20, bottom: 20 });
    const b = block('b-b', 200, 100, { left: 400, top: 0, right: 420, bottom: 20 });
    const r = run([a, b]);
    expect(r.ok).toBe(true);
    expect(r.pairs).toEqual([]);
    expect(r.blocks).toBe(2);
  });

  it('**只贴边不算叠**（与收据 hit() 同口径）：一块右缘 == 另一块左缘 ⇒ ok=true', () => {
    /* 两个 200 宽的块，中心 x 差 200 ⇒ a 占 [0,200]、b 占 [200,400]，在 x=200 处贴边 */
    const a = block('b-a', 200, 100, { left: 90, top: 10, right: 110, bottom: 30 });    // 中心 (100,20)
    const b = block('b-b', 200, 100, { left: 290, top: 10, right: 310, bottom: 30 });   // 中心 (300,20)
    const r = run([a, b]);
    expect(r.ok).toBe(true);
    expect(r.pairs).toEqual([]);
    /* 再挪近 1px ⇒ 必须报（证明上面那条不是"永远不报"） */
    const c = block('b-c', 200, 100, { left: 289, top: 10, right: 309, bottom: 30 });   // 中心 (299,20)
    expect(run([a, c]).ok).toBe(false);
  });

  it('三块两两相交 ⇒ pairs 是 C(3,2)=3 条（不是只报第一对）', () => {
    const mk = (id, x) => block(id, 300, 200, { left: x, top: 0, right: x + 40, bottom: 40 });
    const r = run([mk('b-1', 0), mk('b-2', 10), mk('b-3', 20)]);
    expect(r.pairs.length).toBe(3);
    expect(r.ok).toBe(false);
  });
});

describe('块重叠判定：二次窗口白名单（允许叠，但要留痕）', () => {
  it('节点详情浮框压住块 ⇒ ok 仍为 true，但 allowed 记一条带原因', () => {
    const a = block('b-a', 300, 200, { left: 0, top: 0, right: 40, bottom: 40 });
    const fdEl = nodeEl({ left: 0, top: 0, right: 380, bottom: 200 });
    const r = run([a], { surfaces: [{ sel: '.float-detail', el: fdEl }] });
    expect(r.ok).toBe(true);                       // 允许叠：不影响"块与块"的结论
    expect(r.pairs).toEqual([]);
    expect(r.allowed.length).toBe(1);
    expect(r.allowed[0].block).toBe('b-a');
    expect(r.allowed[0].surface).toBe('node-detail');
    expect(r.allowed[0].why).toMatch(/二次|关掉即恢复/);   // 理由必须写在返回值里（不是只说"允许"）
  });

  it('关联笔记的模态框同样在白名单里（老板点名的第二类）', () => {
    const a = block('b-a', 300, 200, { left: 0, top: 0, right: 40, bottom: 40 });
    const dlg = nodeEl({ left: -10, top: -10, right: 500, bottom: 400 });
    const r = run([a], { surfaces: [{ sel: '#assoc-dialog', el: dlg }] });
    expect(r.ok).toBe(true);
    expect(r.allowed.length).toBe(1);
    expect(r.allowed[0].surface).toBe('assoc-dialog');
  });

  it('白名单之外的东西压住块**不算**允许（没有 surfaces 时 ok 只看块与块）', () => {
    const a = block('b-a', 300, 200, { left: 0, top: 0, right: 40, bottom: 40 });
    const b = block('b-b', 300, 200, { left: 10, top: 0, right: 50, bottom: 40 });
    const r = run([a, b], { surfaces: [] });
    expect(r.ok).toBe(false);
    expect(r.allowed).toEqual([]);
  });

  it('白名单清单本身可读且每条都有 why（不许出现"没写理由的例外"）', () => {
    const w = makeWorld({});
    const list = w.MM.BLOCK_OVERLAP_ALLOWED;
    expect(Array.isArray(list)).toBe(true);
    expect(list.length).toBeGreaterThan(0);
    list.forEach((x) => {
      expect(String(x.sel || '').length).toBeGreaterThan(0);
      expect(String(x.kind || '').length).toBeGreaterThan(0);
      expect(String(x.why || '').length).toBeGreaterThan(8);
    });
  });
});

describe('块重叠判定：量不到的不许装成"没叠"', () => {
  it('节点元素缺失 / 尺寸为 0 ⇒ 记进 skipped（**ok 也必须变 false**：没证据不许说没叠）', () => {
    const a = block('b-a', 300, 200, { left: 0, top: 0, right: 40, bottom: 40 });
    const ghost = block('b-ghost', 300, 200, { left: 0, top: 0, right: 0, bottom: 0 });  // 量不到
    const r = run([a, ghost]);
    expect(r.blocks).toBe(1);      // 只数到一块
    expect(r.skipped).toBe(1);     // 另一块**如实记下来**
    expect(r.skippedIds).toEqual(['b-ghost']);   // 点名，省得往下查
    /* ★ 2026-11-05 真帧教训：**ok 必须并上 complete**。旧式只看 pairs ⇒ 这里会返回 ok:true，
     * 而"一块没量到"与"一个块都没有"长得一样 ⇒ 真机上一份空报告被读成了"没叠"（SMOKE_ONLY=60 抓到）。 */
    expect(r.ok).toBe(false);
    expect(r.complete).toBe(false);
  });

  it('全部量到 ⇒ complete=true 且 ok 由 pairs 决定（这才是"证明没叠"的资格）', () => {
    const a = block('b-a', 200, 100, { left: 0, top: 0, right: 20, bottom: 20 });
    const b = block('b-b', 200, 100, { left: 400, top: 0, right: 420, bottom: 20 });
    const r = run([a, b]);
    expect(r.skipped).toBe(0);
    expect(r.skippedIds).toEqual([]);
    expect(r.complete).toBe(true);
    expect(r.ok).toBe(true);       // 量全了 + 零相交
  });

  it('**一个块都没有**的项目：complete=true / ok=true（"没有块"与"没量到"必须可区分）', () => {
    const plain = { id: 'p1', topic: '没有块', children: [] };
    const r = run([plain]);
    expect(r.blocks).toBe(0);
    expect(r.skipped).toBe(0);
    expect(r.complete).toBe(true);
    expect(r.ok).toBe(true);
  });

  it('没有画布 / 没有树 ⇒ 返回空报告（不抛），且 complete=false / ok=false（空报告不许冒充"没叠"）', () => {
    const w = makeWorld({});
    const r = w.MM.blockOverlapReport({});
    expect(r.blocks).toBe(0);
    expect(r.pairs).toEqual([]);
    expect(r.complete).toBe(false);
    expect(r.ok).toBe(false);      // ★ 空报告**不是**"没叠"
  });

  it('省略 `jm` ⇒ 从主窗状态取当前导图（真帧读数 blocks=0 的那个**根因**，回归锁）', () => {
    /* 假 adapter：**要实参**（与真实现 `jm.get_node('root')` 同义）——给 null 就返回 null。
     * 旧实现省略 jm 时 `j` 恒 null ⇒ 直接走早退 ⇒ blocks=0/skipped=0/ok:true（真机就是这么绿的）。 */
    const jm = { id: 'fake-jm' };
    const w = makeWorld({ state: { jm: jm } });
    const nodes = [block('b-a', 300, 200, { left: 0, top: 0, right: 40, bottom: 40 }),
      block('b-b', 300, 200, { left: 60, top: 0, right: 100, bottom: 40 })];
    w.MM.adapter = { getRoot: (arg) => (arg ? tree(nodes) : null) };   // 要实参
    nodes.forEach((n) => { w.panel._nodes[n.id] = nodeEl(n.__rect); });
    const r = w.MM.blockOverlapReport();          // ★ 不给 jm
    expect(r.blocks).toBe(2);                     // 旧实现这里恒 0
    expect(r.complete).toBe(true);
    expect(r.ok).toBe(false);
    expect(r.pairs.length).toBe(1);
    expect(r.source).toBe('state');               // 取自哪棵树要**可读**（红了一眼看出）
  });

  it('主窗状态取不到 ⇒ 退到"最近一次渲染用的那棵树"（`last-sync`）；两者都没有才 `none`', () => {
    const jm = { id: 'rendered-jm' };
    const nodes = [block('b-a', 300, 200, { left: 0, top: 0, right: 40, bottom: 40 }),
      block('b-b', 300, 200, { left: 60, top: 0, right: 100, bottom: 40 })];
    const w = makeWorld({});                       // ★ 没有 MMApp（模拟换项目 / 桩环境）
    w.MM.adapter = { getRoot: (arg) => (arg ? tree(nodes) : null) };
    nodes.forEach((n) => { w.panel._nodes[n.id] = nodeEl(n.__rect); });

    const first = w.MM.blockOverlapReport(jm);     // 显式给一次 ⇒ 记住这棵树
    expect(first.source).toBe('arg');
    expect(first.blocks).toBe(2);

    const second = w.MM.blockOverlapReport();      // 再省略 ⇒ 走 last-sync，**仍然量到 2 块**
    expect(second.source).toBe('last-sync');
    expect(second.blocks).toBe(2);
    expect(second.complete).toBe(true);

    const bare = makeWorld({});                    // 从没量过、也没状态 ⇒ none（且不许说 ok）
    const none = bare.MM.blockOverlapReport();
    expect(none.source).toBe('none');
    expect(none.blocks).toBe(0);
    expect(none.ok).toBe(false);
  });
});

describe('块重叠判定：例外是**显式白名单**，不是"看起来像浮层"', () => {
  it('老板点名的两类都在名单里（节点详情 `.float-detail` / 关联笔记 `#assoc-dialog`）', () => {
    const w = makeWorld({});
    const sels = w.MM.BLOCK_OVERLAP_ALLOWED.map((x) => x.sel);
    expect(sels).toContain('.float-detail');
    expect(sels).toContain('#assoc-dialog');
  });

  it('名单每一项都有 kind 与 why（why 要说清"为什么允许叠"，不是只说"允许"）', () => {
    const w = makeWorld({});
    w.MM.BLOCK_OVERLAP_ALLOWED.forEach((x) => {
      expect(String(x.why || '').length).toBeGreaterThan(20);
      expect(String(x.why)).toMatch(/二次渲染面|二次窗口|关掉即恢复/);
    });
  });

  it('**跨文档边界**写明：草稿图窗是另一份 document（不跨窗口量，且它本身就是二次窗口）', () => {
    const w = makeWorld({});
    const s = w.MM.BLOCK_OVERLAP_SCOPE;
    expect(s && typeof s === 'object').toBe(true);
    expect(s.document).toBe('main-window');
    expect(s.crossWindow).toContain('draft-map');
    expect(String(s.note)).toMatch(/草稿|draft-map/);
    expect(String(s.note)).toMatch(/不跨窗口|另一份 document/);
  });
});
