/* scripts/smoke/81-jump-reveal.js —— 【tmw9jqxyt】收起后点搜索结果必须点亮目标（平树兜底）
 *
 * 事故（dev-renderer 真帧复现）：`学习链路-7书` 是 root + 560 个叶子（平树）；
 * `collapseAll()` 对它走**兜底路径**（`layout.set_visible(root.children,false)` + 容器类
 * `mm-folded-root`），**不写任何 expanded**；而库的 `expand_node(root)` 对 `isroot` 直接 return
 * ⇒ 搜索点结果后 `expandAncestors` 无从下手，目标 `offsetParent === null`，点了等于没反应。
 *
 * 判据（缺一不可）：
 *   ① 收起后：目标 `offsetParent === null`（确实不可见）
 *   ② 走产品路径 `MM.jumpToNode(id)` 后：目标 `offsetParent !== null`
 *   ③ 祖先链**每级** `expanded === true`（逐级打印）
 *   ④ 可见节点数增加（平树兜底是 display 开关，元素总数不变 ⇒ 看可见数）
 *   ⑤ 目标 rect 四值落在 innerWidth/innerHeight 内
 *
 * 判别力：把 `jumpToNode` 里那句 `MM.unfoldRootIfHidden()` 注释掉 ⇒ ②④ 立刻红（实测 可见 1→1）。
 */
'use strict';
module.exports = [{
  name: '收起 → 搜 → 点结果 ⇒ 目标必须可见且居中（平树兜底）',
  run: async (ctx) => {
    await ctx.exec("window.MM.openProject('学习链路-7书')");
    await new Promise((r) => setTimeout(r, 2500));
    const raw = await ctx.exec(`(function () {
      var app = window.MMApp, st = app.getState(), jm = st.jm;
      if (!jm) return JSON.stringify({ ok: false, why: 'no jm' });
      var targetId = 'lp-0001';
      var visCount = function () {
        return Array.prototype.filter.call(document.querySelectorAll('jmnode'), function (x) { return x.offsetParent !== null; }).length;
      };
      if (!document.querySelector('jmnode[nodeid="' + targetId + '"]'))
        return JSON.stringify({ ok: false, why: 'DOM 里没有 ' + targetId });
      window.MM.collapseAll();
      jm.view.relayout();
      var hiddenEl = document.querySelector('jmnode[nodeid="' + targetId + '"]');
      var collapsed = { offsetParentNull: !hiddenEl || hiddenEl.offsetParent === null,
        display: hiddenEl ? getComputedStyle(hiddenEl).display : '(无元素)',
        containerCls: (document.getElementById('mindmap-container') || {}).className || '' };
      var totalBefore = document.querySelectorAll('jmnode').length, visBefore = visCount();
      window.MM.jumpToNode(targetId);
      var el2 = document.querySelector('jmnode[nodeid="' + targetId + '"]');
      var totalAfter = document.querySelectorAll('jmnode').length, visAfter = visCount();
      var chain = [], node = window.MM.adapter.getNode(jm, targetId);
      for (var p = node; p; p = p.parent) chain.push({ id: p.id, expanded: p.expanded === true });
      chain.reverse();
      var r = el2 ? el2.getBoundingClientRect() : null;
      return JSON.stringify({ ok: true, targetId: targetId, collapsed: collapsed,
        totalBefore: totalBefore, totalAfter: totalAfter, visBefore: visBefore, visAfter: visAfter,
        visibleAfter: !!el2 && el2.offsetParent !== null,
        chainAllExpanded: chain.every(function (c) { return c.expanded; }),
        chain: chain,
        rect: r ? { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) } : null,
        inViewport: !!r && r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight,
        /* 【tmw5b79j5 / V1】真判据：中心点命中自身（抓遮挡）。rect 在"被裁掉/被盖住"时与正常显示完全一样，
         * 只有命中测试能读出来。 */
        hitSelf: (function () {
          if (!r) return false;
          var hit = document.elementFromPoint(Math.round((r.left + r.right) / 2), Math.round((r.top + r.bottom) / 2));
          return !!(hit && el2 && (hit === el2 || el2.contains(hit)));
        })(),
        vw: window.innerWidth, vh: window.innerHeight });
    })()`);
    let d = {};
    try { d = JSON.parse(String(raw)); } catch (e) { d = {}; }
    if (!d.ok) return { ok: false, text: '无法取证：' + (d.why || String(raw).slice(0, 160)) };
    const ok = d.collapsed.offsetParentNull && d.visibleAfter && d.chainAllExpanded && d.inViewport && d.visAfter > d.visBefore && d.hitSelf === true;
    return { ok: ok,
      text: '收起后不可见=' + d.collapsed.offsetParentNull
        + '（display=' + d.collapsed.display + ' 容器类=' + JSON.stringify(d.collapsed.containerCls) + '）'
        + ' ｜跳转后可见=' + d.visibleAfter
        + ' ｜祖先链=' + d.chain.map(function (c) { return c.id + ':' + c.expanded; }).join('>')
        + ' ｜jmnode ' + d.totalBefore + '→' + d.totalAfter + '（可见 ' + d.visBefore + '→' + d.visAfter + '）'
        + ' ｜rect=' + JSON.stringify(d.rect) + ' 视口=' + d.vw + '×' + d.vh + ' 在视口内=' + d.inViewport
        + ' ｜中心命中自身=' + d.hitSelf + '（elementFromPoint）' };
  }
}];
