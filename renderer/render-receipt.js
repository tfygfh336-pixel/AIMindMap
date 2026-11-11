/* ============================================================
 * renderer/render-receipt.js —— 画图「机器可读收据」（archify 的 gates 思路，纯函数）
 * ------------------------------------------------------------
 * 零 DOM / 零 I/O / 零截图：**量我们自己的布局输出**（坐标 + 包围盒），不依赖 Chrome、不依赖 Electron。
 * 收据字段名固定（界面/报告要读它，不许改名）：
 *   { overflow, overlap, edgesCrossNodes, minGap, outside, verdict, firstFail }
 * gate 顺序照 archify：**遇到第一个不通过即停**（`firstFail` 说清是哪一个），并给"改哪里"的指引。
 *   outside → overflow → overlap → edgesCrossNodes → minGap
 * 节点**形状**（`rect | diamond | round`，2026-11-05）：形状只改**视觉**，但改视觉就等于改"哪块面积
 * 算节点" ⇒ 收据里的 overlap / edgesCrossNodes 必须跟着形状走（菱形按**顶点多边形**判，
 * 缺省矩形路径逐项不变）。取舍与理由见下面「节点形状的几何口径」那一段。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});
  const FIELDS = Object.freeze(['overflow', 'overlap', 'edgesCrossNodes', 'minGap', 'outside', 'verdict', 'firstFail']);
  const GATES = Object.freeze(['outside', 'overflow', 'overlap', 'edgesCrossNodes', 'minGap']);

  const box = (n) => ({ x0: n.x - n.w / 2, x1: n.x + n.w / 2, y0: n.y - n.h / 2, y1: n.y + n.h / 2 });
  const hit = (a, b) => !(a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0);

  /* ---------------- 节点形状（`rect | diamond | round`）的**几何口径**（唯一一处） ----------------
   * 形状只影响**视觉与包围盒估算**，**不改布局算法**：jsMind 量的是节点的 clientWidth/Height，
   * 那两样我们一个字节都不动（画法见 `renderer/style.css`：菱形是 `clip-path` 内切多边形、
   * 圆角是 `border-radius`，**两者都不改盒子尺寸**）⇒ 节点位置、连线端点、拖拽热区全都还是
   * 原来那套数。
   *
   * 取舍（为什么**不**做"外扩菱形"，即把菱形画得比矩形大一圈）：那样视觉会伸出矩形，
   *   于是路由与重叠判定都得按"更大的盒子"再算一遍 —— 而那个更大的盒子与 jsMind 布局用的盒子
   *   **不是同一个** ⇒ 多出第二套坐标系（本项目"放大后显示不全 / 线贴不住节点"的老病根）。
   *   这里选 **视觉 ⊆ 矩形**（菱形四角落在矩形四条边的中点上），于是：
   *     · `outside` / `minGap` 继续按矩形判 ⇒ **保守**（真有问题一定报，不会漏），一个字节没改；
   *     · 但会冒出一个**反向**误判：两个菱形**只在矩形角上相碰**（角是空的、视觉离得很远）时，
   *       矩形判定说"重叠" ⇒ `overlap` 假红（而 `overlap>0` 会让整份收据 verdict=fail）。
   *   ⇒ 只要**有一方是 diamond**，overlap 就改用**菱形多边形**判交（SAT，精确）；
   *     缺省 `rect`（含 `round`）一律走原来的矩形判定 ⇒ **老数据判定结果逐项不变**。
   *   · `edgesCrossNodes` 同理：菱形按多边形判"线有没有穿进节点"，于是穿过空角的走线不会被误否决。
   */
  const SHAPES = Object.freeze(['rect', 'diamond', 'round', 'circle']);
  /** 形状 → CSS 类名（类名的**唯一来源**：`renderer/app-core.js` 照它加类，不自己拼字符串） */
  const SHAPE_CLASS = Object.freeze({ rect: '', diamond: 'mm-shape-diamond', round: 'mm-shape-round', circle: 'mm-shape-circle' });

  /** 取形状（唯一口径）：`n.shape` 优先，其次 `n.data.shape`；不认识/缺省一律当 `rect`（不抛、不猜）。 */
  function shapeOf(n) {
    const raw = (n && typeof n === 'object') ? (n.shape !== undefined ? n.shape : (n.data && n.data.shape)) : undefined;
    return SHAPES.indexOf(raw) >= 0 ? raw : 'rect';
  }
  /** 形状 → 类名（不认识的一律给 rect 那一档 = 空串） */
  function shapeClass(shape) { return SHAPE_CLASS[SHAPES.indexOf(shape) >= 0 ? shape : 'rect']; }
  /** 节点的**视觉多边形**（4 顶点，顺序环绕）：rect/round = 矩形四角；diamond = 四条边的中点。
   *  与 `box()` **同源**（都从 x/y/w/h 算）⇒ 平移/缩放后两者一起动，不会各说各话。 */
  function polyOf(n) {
    const b = box(n);
    if (shapeOf(n) === 'diamond') return [[n.x, b.y0], [b.x1, n.y], [n.x, b.y1], [b.x0, n.y]];
    return [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]];
  }
  function proj(poly, ax, ay) {
    let lo = Infinity, hi = -Infinity;
    for (const p of poly) { const v = p[0] * ax + p[1] * ay; if (v < lo) lo = v; if (v > hi) hi = v; }
    return [lo, hi];
  }
  /** 两个凸多边形是否相交（SAT）。**边贴边不算相交** —— 与 `hit()` 逐项同义：
   *  矩形路径上"刚好贴上"一直是"不重叠"，菱形路径必须与它同口径，否则同一份数据两种判定。 */
  function polysOverlap(A, B) {
    for (const poly of [A, B]) {
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const ax = -(b[1] - a[1]), ay = b[0] - a[0];            // 边法线
        if (ax === 0 && ay === 0) continue;
        const pa = proj(A, ax, ay), pb = proj(B, ax, ay);
        if (pa[1] <= pb[0] || pb[1] <= pa[0]) return false;      // 找到分离轴 ⇒ 不相交
      }
    }
    return true;
  }
  const orient = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  /** 点是否在凸多边形内（含边）——逐条边同号判，退化（共线）不计反向 */
  function inPoly(p, poly) {
    let sign = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const c = orient(a[0], a[1], b[0], b[1], p[0], p[1]);
      if (c === 0) continue;
      const s = c > 0 ? 1 : -1;
      if (!sign) sign = s; else if (sign !== s) return false;
    }
    return true;
  }
  function segCross(a, b, c, d) {
    const d1 = orient(a[0], a[1], b[0], b[1], c[0], c[1]);
    const d2 = orient(a[0], a[1], b[0], b[1], d[0], d[1]);
    const d3 = orient(c[0], c[1], d[0], d[1], a[0], a[1]);
    const d4 = orient(c[0], c[1], d[0], d[1], b[0], b[1]);
    return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
  }
  /** 线段 vs 凸多边形（端点在内，或与任一条边真相交）—— `segHitsBox` 的多边形版 */
  function segHitsPoly(p, q, poly) {
    if (inPoly(p, poly) || inPoly(q, poly)) return true;
    for (let i = 0; i < poly.length; i++) if (segCross(p, q, poly[i], poly[(i + 1) % poly.length])) return true;
    return false;
  }
  /** 两框的"边到边"最近距离（重叠时返回 0） */
  function gap(a, b) {
    const dx = Math.max(a.x0 - b.x1, b.x0 - a.x1, 0);
    const dy = Math.max(a.y0 - b.y1, b.y0 - a.y1, 0);
    return Math.sqrt(dx * dx + dy * dy);
  }
  function segHitsBox(p, q, box2) {
    /* 线段 vs 轴对齐矩形：先看端点在内，再对四条边做线段相交 */
    const inside = (x, y) => x >= box2.x0 && x <= box2.x1 && y >= box2.y0 && y <= box2.y1;
    if (inside(p[0], p[1]) || inside(q[0], q[1])) return true;
    const cross = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const seg = (a, b, c, d) => {
      const d1 = cross(a[0], a[1], b[0], b[1], c[0], c[1]);
      const d2 = cross(a[0], a[1], b[0], b[1], d[0], d[1]);
      const d3 = cross(c[0], c[1], d[0], d[1], a[0], a[1]);
      const d4 = cross(c[0], c[1], d[0], d[1], b[0], b[1]);
      return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
    };
    const c1 = [box2.x0, box2.y0], c2 = [box2.x1, box2.y0], c3 = [box2.x1, box2.y1], c4 = [box2.x0, box2.y1];
    return seg(p, q, c1, c2) || seg(p, q, c2, c3) || seg(p, q, c3, c4) || seg(p, q, c4, c1);
  }

  /**
   * @param {{nodes:Array<{id,x,y,w,h,labelW?:number,padding?:number}>, edges?:Array<{from,to,points?:number[][]}>,
   *          viewBox?:{w:number,h:number}, minGapPx?:number}} scene
   * @returns {{overflow:number,overlap:number,edgesCrossNodes:number,minGap:number,outside:number,verdict:string,firstFail:string,detail:object}}
   */
  function renderReceipt(scene) {
    const s = scene || {};
    const nodes = (s.nodes || []).map((n) => Object.assign({}, n, { pad: typeof n.padding === 'number' ? n.padding : 8 }));
    const edges = s.edges || [];
    const vb = s.viewBox || null;
    const detail = { outside: [], overflow: [], overlap: [], edgesCrossNodes: [], minGapPair: null };

    /* ① outside：包围盒出画布 */
    if (vb) {
      nodes.forEach((n) => {
        const b = box(n);
        if (b.x0 < 0 || b.y0 < 0 || b.x1 > vb.w || b.y1 > vb.h) detail.outside.push({ id: n.id, box: b });
      });
    }
    /* ② overflow：标签宽 > 节点可用宽（w − 2·padding） */
    nodes.forEach((n) => {
      if (typeof n.labelW === 'number' && n.labelW > n.w - n.pad * 2 + 0.5) {
        detail.overflow.push({ id: n.id, labelW: Math.round(n.labelW), avail: Math.round(n.w - n.pad * 2), needPx: Math.round(n.labelW - (n.w - n.pad * 2)) });
      }
    });
    /* ③ overlap：任意两节点包围盒相交。
     * ⚠️ 有一方是 **diamond** ⇒ 按**视觉多边形**判交（见上面"节点形状"那段的取舍）：
     *   菱形在矩形角上是空的 ⇒ 矩形判定会把"只在角上相碰"读成重叠（假红）；
     *   矩形/圆角（缺省）仍然走原来那一行 `hit()`，判定结果与改前**逐项相同**。 */
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i], b = nodes[j];
        const bad = (shapeOf(a) === 'diamond' || shapeOf(b) === 'diamond')
          ? polysOverlap(polyOf(a), polyOf(b))
          : hit(box(a), box(b));
        if (bad) detail.overlap.push({ a: a.id, b: b.id });
      }
    }
    /* ④ edgesCrossNodes：连线（正交折线/贝塞尔取样点）穿过**非端点**节点的包围盒。
     * 菱形按多边形判（穿过空角不算穿节点）；矩形/圆角走原来的 `segHitsBox`（一个字节没改）。 */
    const byId = {};
    nodes.forEach((n) => { byId[n.id] = n; });
    edges.forEach((e) => {
      const pts = e.points || [];
      if (pts.length < 2) return;
      nodes.forEach((n) => {
        if (n.id === e.from || n.id === e.to) return;
        const poly = shapeOf(n) === 'diamond' ? polyOf(n) : null;
        for (let k = 1; k < pts.length; k++) {
          const crossed = poly
            ? segHitsPoly(pts[k - 1], pts[k], poly)
            : segHitsBox(pts[k - 1], pts[k], box(n));
          if (crossed) { detail.edgesCrossNodes.push({ edge: e.from + '→' + e.to, node: n.id }); return; }
        }
      });
    });
    /* ⑤ minGap：两两最近间距（重叠 = 0）。
     * ⚠️ 一律按**矩形**算 —— 对菱形是**保守**的（矩形角比菱形边近 ⇒ 报出来的间距偏小），
     *   宁可多报一次"太挤"，也不给一个偏大的乐观读数（口径：间距门禁只许严、不许松）。 */
    let minGap = Infinity, mp = null;
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const g = gap(box(nodes[i]), box(nodes[j]));
        if (g < minGap) { minGap = g; mp = [nodes[i].id, nodes[j].id]; }
      }
    }
    if (!isFinite(minGap)) minGap = nodes.length ? 0 : Infinity;
    if (mp) detail.minGapPair = { a: mp[0], b: mp[1], minGap: Math.round(minGap * 10) / 10 };

    const counts = {
      outside: detail.outside.length,
      overflow: detail.overflow.length,
      overlap: detail.overlap.length,
      edgesCrossNodes: detail.edgesCrossNodes.length,
      minGap: Math.round(minGap * 10) / 10
    };
    const limit = typeof s.minGapPx === 'number' ? s.minGapPx : 8;
    const failed = GATES.filter((k) => (k === 'minGap' ? counts.minGap < limit : counts[k] > 0));
    const firstFail = failed.length ? (failed[0] === 'minGap'
      ? ('minGap=' + counts.minGap + 'px < ' + limit + 'px（最近的一对：' + (mp ? mp.join(' / ') : '—') + '）')
      : (failed[0] + '=' + counts[failed[0]] + ' 处')) : '';
    const HINT = {
      outside: '有图元出画布 ⇒ 先扩画布或把最外圈的半径/标签外移量调小（看 detail.outside 的 id 与 box）',
      overflow: '标签比节点框宽 ⇒ 缩标签（省略 + title 全文）或加宽节点，**不许缩字号**',
      overlap: '两个节点框相交 ⇒ 加半径或加大扇区内间距（看 detail.overlap 的 a/b）',
      edgesCrossNodes: '连线穿过第三方节点 ⇒ 换走线（正交绕行）或调整节点方位（看 detail.edgesCrossNodes）',
      minGap: '最近间距过小 ⇒ 加大同层间距或错层'
    };
    return {
      overflow: counts.overflow, overlap: counts.overlap, edgesCrossNodes: counts.edgesCrossNodes,
      minGap: counts.minGap, outside: counts.outside,
      verdict: failed.length ? 'fail' : 'ok',
      firstFail: firstFail,
      hint: failed.length ? HINT[failed[0]] : '',
      detail: detail
    };
  }

  MM.RENDER_RECEIPT_FIELDS = FIELDS;
  MM.RENDER_RECEIPT_GATES = GATES;
  MM.renderReceipt = renderReceipt;
  /* —— 节点形状（`rect | diamond | round`）的**几何单源** ——
   * 形状本身不新开模块：它影响的是**包围盒/多边形**，而包围盒的唯一实现就在本文件。
   * `renderer/app-core.js` 只做两件事：把类名贴上 DOM（用 `MM.shapeClass`）、把 `shape` 写回数据。 */
  MM.NODE_SHAPES = SHAPES;
  MM.NODE_SHAPE_CLASS = SHAPE_CLASS;
  MM.shapeOf = shapeOf;
  MM.shapeClass = shapeClass;
  MM.nodePolyOf = polyOf;
  MM.polysOverlap = polysOverlap;
})();
