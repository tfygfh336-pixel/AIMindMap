/* ============================================================
 * renderer/edge-router.js —— 自由画布的「边」：正交路由 + 先量后画（纯函数，零 DOM）
 * ------------------------------------------------------------
 * 口径（PM 2026-11-02 批）：
 *   · 边放 `graph.edges`（不新开顶层键）；方向 from→to，`dir ∈ {forward,both,none}`；
 *   · **正交折线 ≤ 5 段**，超过报「放不下」；段数进收据 `routeSegments`；
 *   · **不许穿节点**：用 `MM.renderReceipt` 里的同一套几何（不另写判定）；
 *   · **先量后画**：整条链最多重试 3 次（L → Z → 绕行），仍 fail 就报「放不下」，**不画半成品**；
 *   · 绕行把画布撑到 > 当前 1.5 倍 ⇒ 也报「放不下」。
 * 只做"算路由 + 出收据"，**不碰 SVG/DOM**（画由调用方按 points 画）。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});
  const MAX_SEG = 5;
  const MAX_RETRY = 3;
  const GROW_LIMIT = 1.5;

  const boxOf = (n) => ({ x0: n.x - n.w / 2, x1: n.x + n.w / 2, y0: n.y - n.h / 2, y1: n.y + n.h / 2 });
  const portOf = (n, side) => {
    const b = boxOf(n);
    if (side === 'R') return [b.x1, n.y];
    if (side === 'L') return [b.x0, n.y];
    if (side === 'B') return [n.x, b.y1];
    return [n.x, b.y0];                     // 'T'
  };
  /** 依据相对方位挑出入口：谁在右边就从右侧出 */
  function ports(a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? ['R', 'L'] : ['L', 'R'];
    return dy >= 0 ? ['B', 'T'] : ['T', 'B'];
  }
  /** 候选路由：0=L 形、1=Z 形（中段走中线）、2=绕外侧（上方/下方各一条） */
  function candidates(a, b, seg, pad) {
    const [sa, sb] = ports(a, b);
    const p = portOf(a, sa), q = portOf(b, sb);
    const out = [];
    const push = (pts) => { if (pts.length >= 2) out.push(pts); };
    /* 0) L 形：一次折 */
    if (sa === 'R' || sa === 'L') push([p, [q[0], p[1]], q]);
    else push([p, [p[0], q[1]], q]);
    /* 1) Z 形：中段在两者之间 */
    const midX = (p[0] + q[0]) / 2, midY = (p[1] + q[1]) / 2;
    if (sa === 'R' || sa === 'L') push([p, [midX, p[1]], [midX, q[1]], q]);
    else push([p, [p[0], midY], [q[0], midY], q]);
    /* 2) 绕外侧：从 a 的出口先拐到"障碍外侧"再过去（上/下各一条） */
    const yTop = seg.yTop - pad, yBot = seg.yBot + pad;
    push([p, [p[0], yTop], [q[0], yTop], q]);
    push([p, [p[0], yBot], [q[0], yBot], q]);
    /* 3) 绕最外圈（左右） */
    const xLeft = seg.xLeft - pad, xRight = seg.xRight + pad;
    push([p, [xLeft, p[1]], [xLeft, q[1]], q]);
    push([p, [xRight, p[1]], [xRight, q[1]], q]);
    return out;
  }
  const segCount = (pts) => pts.length - 1;
  const dedupe = (pts) => pts.filter((p, i) => i === 0 || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]);

  /**
   * @param {Array<{id,x,y,w,h}>} nodes
   * @param {Array<{id,from,to,dir?,label?}>} edges
   * @param {{viewBox?:{w,h}, pad?:number, minGapPx?:number}} opts
   * @returns {{ok:boolean, verdict:string, reason:string, firstFail:string, receipt:object,
   *            routes:Array<{id,from,to,points:number[][],segments:number,label?:string,dir?:string}>,
   *            routeSegments:number, attempts:number, viewBox:{w,h}}}
   */
  function routeEdges(nodes, edges, opts) {
    const o = opts || {};
    const pad = typeof o.pad === 'number' ? o.pad : 24;
    const byId = {};
    (nodes || []).forEach((n) => { byId[n.id] = n; });
    const boxes = (nodes || []).map((n) => boxOf(n));
    const seg = {
      xLeft: Math.min.apply(null, [0].concat(boxes.map((b) => b.x0))),
      xRight: Math.max.apply(null, [0].concat(boxes.map((b) => b.x1))),
      yTop: Math.min.apply(null, [0].concat(boxes.map((b) => b.y0))),
      yBot: Math.max.apply(null, [0].concat(boxes.map((b) => b.y1)))
    };
    const baseVb = o.viewBox || { w: Math.ceil((seg.xRight - seg.xLeft) * 2), h: Math.ceil((seg.yBot - seg.yTop) * 2) };
    const receipt = (MM.renderReceipt || function () { return { ok: true, verdict: 'ok' }; });
    const tryRoute = (maxSeg) => {
      const routes = [];
      const skipped = [];
      for (const e of (edges || [])) {
        const a = byId[e.from], b = byId[e.to];
        /* 【tmwkeq4ul】端点当前不可见（折叠/裁剪）**不是错误**：跳过这条边继续画别的，
         * 绝不因为一条边把整批 routes 清空（comnet 1544 条边里屏上只有 3 个节点 ⇒ 以前一条都画不出）。 */
        if (!a || !b) { skipped.push(e.id || ''); continue; }
        const cands = candidates(a, b, seg, pad).map(dedupe).filter((pts) => segCount(pts) <= maxSeg);
        if (!cands.length) return { fail: '边 ' + (e.id || '') + ' 在 ' + maxSeg + ' 段内无法绕开节点', routes: [] };
        /* 逐候选过 renderReceipt：要求 edgesCrossNodes 为 0 才采纳（这是"不许穿节点"的唯一判据） */
        let chosen = null;
        for (const pts of cands) {
          const one = { nodes: nodes, edges: [{ from: e.from, to: e.to, points: pts }], viewBox: baseVb, minGapPx: 0 };
          const r = receipt(one);
          if (!r || r.edgesCrossNodes === 0) { chosen = pts; break; }
        }
        if (!chosen) return { fail: '边 ' + (e.id || '') + ' 的所有候选路由都穿过节点（≤' + maxSeg + ' 段）', routes: [] };
        /* `kind` 必须一起带出去：画标注（`edge-draw` 的 `edgeLabelTextOf`）读它。
         * 少了它 = "数据里有类型、线上没字"，而且**不会有任何东西红**
         * （2026-11-06 域 64 真帧抓到：kind 已落盘、`data-edge-kind` 空、`text.mm-edge-label` 一个都没有）。 */
        routes.push({
          id: e.id, from: e.from, to: e.to, points: chosen, segments: segCount(chosen),
          label: e.label || '', dir: e.dir || 'forward', kind: e.kind || ''
        });
      }
      return { routes: routes, skipped: skipped };
    };

    /* 【tmwkeq4ul】先把"端点当前不可见"的边挑出去：它们**不参与**路由也不参与成败判定。
     * 全都不可见时直接成功返回空 routes（清空边层但不报错）—— comnet 打开就是这个形态。 */
    const byId0 = {}; (nodes || []).forEach(function (n) { byId0[n.id] = n; });
    const visibleEdges = [], hiddenIds = [];
    (edges || []).forEach(function (e) { if (byId0[e.from] && byId0[e.to]) visibleEdges.push(e); else hiddenIds.push(e.id || ''); });
    if ((edges || []).length && !visibleEdges.length) {
      return { ok: true, verdict: 'ok', routes: [], skipped: hiddenIds, fail: '' };
    }
    let attempts = 0, got = null, lastFail = '', lastSkipped = hiddenIds.slice();
    for (const maxSeg of [3, 4, MAX_SEG].slice(0, MAX_RETRY)) {
      attempts++;
      const r = tryRoute(maxSeg);
      /* 成功 = 能画的都画上了（端点不可见的那批按跳过计，不算失败）。 */
      if (r.routes.length + (r.skipped ? r.skipped.length : 0) >= (edges || []).length) { got = r.routes; lastSkipped = (r.skipped || []).concat(hiddenIds); break; }
      lastFail = r.fail || 'route failed';
    }
    const routeSegments = got ? got.reduce((m, x) => Math.max(m, x.segments), 0) : 0;
    const full = got ? { nodes: nodes, edges: got.map((x) => ({ from: x.from, to: x.to, points: x.points })), viewBox: baseVb, minGapPx: o.minGapPx } : null;
    const rc = full ? receipt(full) : { ok: false, verdict: 'fail', firstFail: lastFail, overflow: 0, overlap: 0, edgesCrossNodes: 0, minGap: 0, outside: 0, hint: '' };
    const growRatio = o.growBase ? Math.max(baseVb.w / o.growBase.w, baseVb.h / o.growBase.h) : 1;
    const growFail = growRatio > GROW_LIMIT;
    const ok = !!got && rc.verdict === 'ok' && !growFail;
    return {
      ok: ok,
      verdict: ok ? 'ok' : 'fail',
      reason: ok ? '' : (growFail ? ('绕行把画布撑到 ' + growRatio.toFixed(2) + ' 倍 > ' + GROW_LIMIT + ' 倍 ⇒ 放不下')
        : (lastFail || rc.firstFail || '放不下')),
      firstFail: ok ? '' : (growFail ? 'grow' : (rc.firstFail || 'route')),
      receipt: rc, routes: got || [], routeSegments: routeSegments, attempts: attempts, viewBox: baseVb
    };
  }

  MM.EDGE_MAX_SEGMENTS = MAX_SEG;
  MM.EDGE_MAX_RETRY = MAX_RETRY;
  MM.routeEdges = routeEdges;
})();
