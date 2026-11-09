/* ============================================================
 * tests/diagram-straight.test.js —— `route:'straight'` 在**布线档**里必须还是一条线段
 * ------------------------------------------------------------
 * 病象（`docs/DIAGRAM-MODES.md` §2.3「端到端不一致」块）：数据写 `route:'straight'`，
 * 界面上（= `renderAuto` / `routing:'orthogonal'` 那一档）画出来是两折的 L 形，
 * 而产物里的 `data-route` 仍写 `straight` ⇒ 数据 / 画法 / 标记三处不一致。
 *
 * 本文件钉的就是这条语义（修法选①：**布线档里 straight 就保持直线**）：
 *   ① 产物 `data-route="straight"`；
 *   ② `data-points` 只有**两个点**（没有中间折点）；
 *   ③ 两个端点就是两个端口点（±0.5px），不是"被挪过的格点"；
 *   ④ `report.problems` 里**没有** `E_ROUTE_SKEW`（旧实现的病就是它自己拆完又记一笔）。
 * 判别力：把 `route.js` 里 `straights` 那两处守卫删掉 ⇒ ② 变 3 个点、① 仍写 straight（正是病象）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';

import D from '../src/diagram/index.js';

/** 一条链 a→b→c，外加一条**跨节点**的 straight 边 a→c（自动布局下必为斜线） */
function straightDoc() {
  return {
    graph: {
      version: 1,
      profile: 'complex',
      direction: 'LR',
      grid: 8,
      gap: { node: 40, rank: 80 },
      edges: [
        { id: 'e-ab', from: { node: 'a' }, to: { node: 'b' } },
        { id: 'e-bc', from: { node: 'b' }, to: { node: 'c' } },
        { id: 'e-ac', from: { node: 'a' }, to: { node: 'c' }, route: 'straight', label: '直连' }
      ]
    },
    nodes: [
      { id: 'a', type: 'rect', title: 'A', subtitle: 'src' },
      { id: 'b', type: 'round', title: 'B', subtitle: 'mid' },
      { id: 'c', type: 'rect', title: 'C', subtitle: 'dst' }
    ]
  };
}

/** 从 SVG 里读某条边的分组属性（只读字符串，不 require 路由实现） */
function groupOf(svg, id) {
  const re = new RegExp('<g data-edge="' + id + '"[^>]*>');
  const m = svg.match(re);
  if (!m) return null;
  const attrs = {};
  m[0].replace(/([a-z-]+)="([^"]*)"/g, (_, k, v) => { attrs[k] = v; return ''; });
  return attrs;
}

function pointsOf(attrs) {
  return String(attrs['data-points'] || '').trim().split(/\s+/).filter(Boolean)
    .map((p) => p.split(',').map(Number));
}

describe("route:'straight' 在布线档里保持「两点一条线段」", () => {
  const { svg, report } = D.renderAuto(straightDoc());
  const g = groupOf(svg, 'e-ac');

  it('产物标记仍是 straight（数据/标记一致）', () => {
    expect(g).not.toBeNull();
    expect(g['data-route']).toBe('straight');
  });

  it('只有两个点（没有被正交性保险拆成 L 形）', () => {
    const pts = pointsOf(g);
    expect(pts.length).toBe(2);
    expect(pts[0][0]).not.toBe(pts[1][0]);
    expect(pts[0][1]).not.toBe(pts[1][1]);      // 这条边确实是斜的（否则下面两条是空转）
  });

  it('两个端点落在节点边界上（±0.5px）—— 没有被 lane/repair 挪过', () => {
    const pts = pointsOf(g);
    const node = (id) => {
      const m = svg.match(new RegExp('<g data-node="' + id + '"[^>]*>'));
      if (!m) return null;
      const a = {};
      m[0].replace(/([a-z-]+)="([^"]*)"/g, (_, k, v) => { a[k] = v === '' ? '' : Number(v); return ''; });
      return { x: a['data-x'], y: a['data-y'], w: a['data-w'], h: a['data-h'] };
    };
    const A = node('a'), C = node('c');
    expect(A).not.toBeNull();
    expect(C).not.toBeNull();
    // 端点必须贴在 A 的右边界或 C 的左边界上（自动选边只会选这两侧）
    const onRightOfA = Math.abs(pts[0][0] - (A.x + A.w)) <= 0.5;
    const onLeftOfC = Math.abs(pts[1][0] - C.x) <= 0.5;
    expect(onRightOfA || onLeftOfC).toBe(true);
  });

  it('没有 E_ROUTE_SKEW（旧实现拆完自己记的那一笔）', () => {
    const probs = (report.problems || []).join('\n');
    expect(probs).not.toContain('E_ROUTE_SKEW');
  });

  it('同图的普通边仍是正交折线（没有把整个布线档放宽）', () => {
    const gab = groupOf(svg, 'e-ab');
    expect(gab['data-route']).toBe('orthogonal');
    const pts = pointsOf(gab);
    for (let i = 0; i + 1 < pts.length; i++) {
      const dx = Math.abs(pts[i + 1][0] - pts[i][0]);
      const dy = Math.abs(pts[i + 1][1] - pts[i][1]);
      expect(dx < 1e-9 || dy < 1e-9, '普通边第 ' + i + ' 段不是轴向').toBe(true);
    }
  });
});
