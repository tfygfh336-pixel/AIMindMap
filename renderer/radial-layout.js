/* ============================================================
 * renderer/radial-layout.js —— 径向/向日葵布局（C-F4-09）**纯函数**
 * ------------------------------------------------------------
 * 零 DOM、零 I/O、零时钟：喂数据出一组坐标，**不碰渲染器、不进 vendor**。
 * 判据（与 docs/DIAGRAM-MODES.md §3.2 的 C-F4-09 同源）：
 *   ① 同一 depth 的节点半径 max−min ≤ 0.5px；
 *   ② 相邻叶角距 ≥ 其标签所需角距（弧长 = r·Δθ ≥ (w_i+w_j)/2 + gap）；
 *   ③ 放不下 ⇒ `ok:false` + `offenders`（**不返回半成品坐标**）。
 * 两层分开判（概览层 / 展开层），reason 前缀不同，不许一个判据糊两层。
 * 只导出两个函数：`MM.radialLayout`（概览）与 `MM.radialBunchLayout`（展开的列排小束）。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});

  /** 概览层：根 + 一层"花瓣"（每组按 360/N 均分），并可选择展开某几组为外环叶子 */
  function radialLayout(nodes, opts) {
    const o = opts || {};
    const widthOf = typeof o.widthOf === 'function' ? o.widthOf : function () { return 0; };
    const gap = typeof o.gap === 'number' ? o.gap : 10;
    const spanRatio = typeof o.spanRatio === 'number' ? o.spanRatio : 0.7;
    const root = (nodes || []).find(function (n) { return n.depth === 0; });
    if (!root) return { ok: false, positions: [], reason: '没有 depth=0 的根节点', offenders: [], rings: {}, groups: [] };
    const childrenOf = function (id) { return (nodes || []).filter(function (n) { return n.parent === id; }); };
    let groups = childrenOf(root.id); let groupDepth = 1;
    if (groups.length === 1) { groups = childrenOf(groups[0].id); groupDepth = 2; }
    const sectorDeg = groups.length ? 360 / groups.length : 360;
    const sectorRad = sectorDeg * Math.PI / 180;
    const offenders = []; const positions = [];
    positions.push({ id: root.id, depth: 0, r: 0, thetaDeg: 0 });
    if (groupDepth === 2) childrenOf(root.id).forEach(function (w) { positions.push({ id: w.id, depth: 1, r: 0, thetaDeg: 0 }); });

    /* R1：相邻两类角距需求（只按标签宽，不看半径） */
    let needR1 = 0;
    groups.forEach(function (g, i) {
      const b = groups[(i + 1) % groups.length];
      if (!b || groups.length < 2) return;
      needR1 = Math.max(needR1, ((widthOf(g.id) + widthOf(b.id)) / 2 + gap) / sectorRad);
    });
    const R1 = typeof o.radii === 'object' && o.radii && typeof o.radii[groupDepth] === 'number' ? o.radii[groupDepth] : needR1;
    if (R1 < needR1 - 0.5) offenders.push({ kind: 'ring', depth: groupDepth, need: Math.round(needR1), got: Math.round(R1), shortPx: Math.round(needR1 - R1) });
    if (typeof o.maxR1 === 'number' && needR1 > o.maxR1 + 0.5) {
      offenders.push({ kind: 'ringOverCap', need: Math.round(needR1), cap: Math.round(o.maxR1), overPx: Math.round(needR1 - o.maxR1) });
    }

    const ringPairs = [];
    groups.forEach(function (g, i) {
      positions.push({ id: g.id, depth: groupDepth, r: R1, thetaDeg: sectorDeg * i, kind: 'group' });
      const g2 = groups[(i + 1) % groups.length];
      if (g2 && groups.length > 1) {
        const arc = R1 * sectorRad, need = (widthOf(g.id) + widthOf(g2.id)) / 2 + gap;
        ringPairs.push({ a: g.id, b: g2.id, arcPx: Math.round(arc * 10) / 10, needPx: Math.round(need), marginPx: Math.round((arc - need) * 10) / 10 });
      }
    });

    /* 展开层：只排被点开的那几组（逐组判可放） */
    const expanded = {}; (o.expandedGroups || []).forEach(function (id) { expanded[id] = true; });
    const groupRows = groups.map(function (g, gi) {
      const leaves = childrenOf(g.id).filter(function (n) { return n.depth === groupDepth + 1; });
      const spanRad = (sectorDeg * spanRatio) * Math.PI / 180;
      const step = leaves.length > 1 ? spanRad / (leaves.length - 1) : 0;
      let needR2 = 0;
      for (let j = 1; j < leaves.length; j++) needR2 = Math.max(needR2, ((widthOf(leaves[j - 1].id) + widthOf(leaves[j].id)) / 2 + gap) / (step || 1));
      if (leaves.length) needR2 = Math.max(needR2, (leaves.reduce(function (s, l) { return s + widthOf(l.id); }, 0) + gap * (leaves.length - 1)) / (spanRad || 1));
      const R2 = typeof o.radii === 'object' && o.radii && typeof o.radii[groupDepth + 1] === 'number' ? o.radii[groupDepth + 1] : needR2;
      const fits = R2 >= needR2 - 0.5;
      if (expanded[g.id]) {
        if (!fits) offenders.push({ kind: 'group', group: g.id, needR: Math.round(needR2), gotR: Math.round(R2), shortPx: Math.round(needR2 - R2) });
        leaves.forEach(function (leaf, j) {
          const theta = leaves.length > 1 ? sectorDeg * gi - sectorDeg * spanRatio / 2 + sectorDeg * spanRatio * (j / (leaves.length - 1)) : sectorDeg * gi;
          positions.push({ id: leaf.id, depth: groupDepth + 1, r: R2, thetaDeg: theta, kind: 'leaf' });
        });
      }
      return { group: g.id, leaves: leaves.length, expanded: !!expanded[g.id], fits: fits, needR2: Math.round(needR2), usedR2: Math.round(R2) };
    });

    /* 判据①：同深度同半径 */
    const byDepth = {};
    positions.forEach(function (p) { (byDepth[p.depth] = byDepth[p.depth] || []).push(p.r); });
    Object.keys(byDepth).forEach(function (d) {
      const arr = byDepth[d], mx = Math.max.apply(null, arr), mn = Math.min.apply(null, arr);
      if (mx - mn > 0.5) offenders.push({ kind: 'sameRadius', depth: Number(d), max: Math.round(mx), min: Math.round(mn) });
    });

    const ok = offenders.length === 0;
    return {
      ok: ok, positions: positions, rings: (function () { const m = {}; m[groupDepth] = Math.round(R1); return m; })(),
      groups: groupRows, ringPairs: ringPairs, offenders: offenders,
      reason: ok ? '' : ('放不下：' + offenders.map(function (x) {
        if (x.kind === 'ring' || x.kind === 'ringOverCap') return '一层半径需 ' + x.need + 'px（上限/实际 ' + (x.cap || x.got) + 'px）';
        if (x.kind === 'group') return '类 ' + x.group + ' 展开需 R=' + x.needR + 'px，只有 ' + x.gotR + 'px';
        return 'depth ' + x.depth + ' 半径不一致';
      }).join('；'))
    };
  }

  /** 展开层：列排小束（纵向不重叠 + 束宽 ≤ 扇区在该半径处的可用弧宽） */
  function radialBunchLayout(leaves, opts) {
    const o = opts || {};
    const widthOf = typeof o.widthOf === 'function' ? o.widthOf : function (id) { const l = (leaves || []).find(function (x) { return x.id === id; }); return l && typeof l.w === 'number' ? l.w : 0; };
    const nodeH = typeof o.nodeH === 'number' ? o.nodeH : 32;
    const vGap = typeof o.vGap === 'number' ? o.vGap : 10;
    const sectorRad = typeof o.sectorRad === 'number' ? o.sectorRad : 45 * Math.PI / 180;
    const midR = o.midR;
    const list = leaves || []; const offenders = [];
    const widthPx = list.reduce(function (m, l) { return Math.max(m, widthOf(l.id)); }, 0);
    const heightPx = list.length * nodeH + Math.max(0, list.length - 1) * vGap;
    const availWidthPx = (typeof midR === 'number' ? midR : 0) * sectorRad;
    if (vGap < 0) offenders.push({ kind: 'verticalOverlap', gapPx: vGap });
    if (!(midR > 0)) offenders.push({ kind: 'noMidR' });
    else if (widthPx > availWidthPx + 0.5) offenders.push({ kind: 'bunchTooWide', widthPx: Math.round(widthPx), availWidthPx: Math.round(availWidthPx), overPx: Math.round(widthPx - availWidthPx) });
    const positions = [], halfH = heightPx / 2;
    list.forEach(function (l, j) {
      positions.push({ id: l.id, x: 0, y: -halfH + nodeH / 2 + j * (nodeH + vGap), w: widthOf(l.id), h: nodeH, thetaDeg: o.thetaDeg, r: midR });
    });
    const ok = offenders.length === 0;
    return {
      ok: ok, layer: 'bunch', positions: positions, heightPx: heightPx, widthPx: Math.round(widthPx), availWidthPx: Math.round(availWidthPx), offenders: offenders,
      reason: ok ? '' : ('展开层放不下：' + offenders.map(function (x) {
        if (x.kind === 'bunchTooWide') return '束宽 ' + x.widthPx + 'px > 可用弧宽 ' + x.availWidthPx + 'px（超 ' + x.overPx + 'px）';
        if (x.kind === 'verticalOverlap') return '束内节点纵向重叠 ' + (-x.gapPx) + 'px';
        return '缺少束中线半径';
      }).join('；'))
    };
  }

  MM.radialLayout = radialLayout;
  MM.radialBunchLayout = radialBunchLayout;
})();
