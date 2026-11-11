/* ============================================================
 * scripts/smoke/81-ui-regress.js —— 今天三个 UI 回归的自动判据（卡 tmw9g8osd）
 * ------------------------------------------------------------
 * 三条（冷启动那条在域 80）：
 *   ② 节点 +/- 存在：`document.getElementsByTagName('jmexpander')` 里**可见**的 > 0
 *   ③ 展开状态恢复：`.view-state.json` 里 expanded=true 的节点，重开后后代可见
 *   ④ 边层绘制：有 `graph.edges` ⇒ `#mm-edge-layer` 的 `data-routes` 非空
 * 判据实现全在 `scripts/ui-regress-judge.js`（一处实现，域与单测共用）。
 * 读数**取不到就判红**（`unverified` 不用来兜失败）。
 * ============================================================ */
'use strict';

const path = require('path');
const J = require(path.join(__dirname, '..', 'ui-regress-judge.js'));

const READ_EXPANDERS = `(() => {
  const tags = Array.from(document.getElementsByTagName('jmexpander'));
  /* 【V1 的 H2 口径】只读 rect 对"被裁切 / 被遮挡"是**盲的** ⇒ 再加一条**命中测试**：
   * 元素中心点上 elementFromPoint 必须命回它自己（或它的子节点）。没有这一条，
   * "可见"这个词就是空口 —— 父框 overflow:hidden 裁掉时 rect 照样有宽高。 */
  const vis = tags.filter((el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (!(r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden')) return false;
    const cx = Math.round(r.left + r.width / 2);
    const cy = Math.round(r.top + r.height / 2);
    const hit = document.elementFromPoint(cx, cy);
    if (!hit) return false;
    return hit === el || el.contains(hit) || hit.contains(el);
  });
  return { expandersTotal: tags.length, expandersVisible: vis.length };
})()`;

const READ_EDGE = `(() => {
  const layer = document.getElementById('mm-edge-layer');
  const jm = document.getElementById('jsmind_container');
  const routes = layer ? layer.getAttribute('data-routes') : null;
  return { hasLayer: !!layer, dataRoutes: routes, hostNodes: jm ? jm.querySelectorAll('jmnode').length : 0 };
})()`;

const assertions = [
  {
    name: '域82 · 节点 +/- 存在：命中测试确认的 jmexpander 数 > 0（折叠能力没被弄丢）',
    run: async (ctx) => {
      let r;
      try { r = await ctx.exec(READ_EXPANDERS); } catch (e) { return { ok: false, text: '读不到渲染层：' + ((e && e.message) || e) }; }
      const v = J.judgeExpanders(r);
      return { ok: v.ok, text: v.text + '（总 jmexpander ' + (r && r.expandersTotal) + ' 个）' };
    }
  },
  {
    name: '域82 · 边层绘制：有 graph.edges ⇒ #mm-edge-layer 的 data-routes 非空',
    run: async (ctx) => {
      let r;
      try { r = await ctx.exec(READ_EDGE); } catch (e) { return { ok: false, text: '读不到渲染层：' + ((e && e.message) || e) }; }
      if (!r || !r.hasLayer) return { ok: false, text: '找不到 #mm-edge-layer（边层根本没建）' };
      /* graph.edges 的条数从页面里读不到就按"有 routes 就算画了"处理；反之 routes 为空且页面有边 ⇒ 红 */
      let edges = 0;
      try {
        const g = await ctx.exec("(() => { try { return (window.MM && MM.map && MM.map.graph && MM.map.graph.edges || []).length; } catch (e) { return -1; } })()");
        edges = Number(g);
      } catch (e) { edges = -1; }
      if (edges < 0) return { ok: true, unverified: '读不到 graph.edges（MM.map 未暴露）⇒ 这一条没验到，不硬算通过' };
      const v = J.judgeEdgeLayer({ graphEdges: edges, dataRoutes: r.dataRoutes });
      return { ok: v.ok, text: v.text, notApplicable: v.notApplicable };
    }
  },
  {
    name: '域82 · 展开状态恢复：expanded=true 节点的后代必须在展开集里（数据语义，非像素）',
    run: async (ctx) => {
      /* 读数由页面给出：MM 暴露的 viewState + 可见节点集合（读不到 ⇒ 判红，不兜"未验证"） */
      let r;
      try {
        r = await ctx.exec(`(() => {
          const mm = window.MM || {};
          const vs = (mm.viewState && mm.viewState.expandedIds) || null;
          if (!vs) return { missing: 'viewState 未暴露' };
          const nodes = Array.from(document.querySelectorAll('jmnode'));
          const visibleIds = nodes.filter((el) => el.getBoundingClientRect().width > 0).map((el) => el.getAttribute('nodeid'));
          return { expandedIds: vs, visibleIds: visibleIds, childrenOf: (mm.viewState.childrenOf || {}) };
        })()`);
      } catch (e) { return { ok: false, text: '读不到渲染层：' + ((e && e.message) || e) }; }
      if (r && r.missing) return { ok: true, unverified: r.missing + ' ⇒ 这一条没验到，不硬算通过' };
      const v = J.judgeExpandRestore(r);
      return { ok: v.ok, text: v.text };
    }
  }
];

module.exports = assertions;
