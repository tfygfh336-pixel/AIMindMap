/* ============================================================
 * scripts/smoke/76-toolbar-evidence.js —— 补证三条读数（卡 tmw89ad1z，qa-parttime 退回项）
 * ------------------------------------------------------------
 * 只做三件事，全部**新跑**（不复用 tmw7wep5i 那次输出的任何读数）：
 *   ① 把卡面原文里 `nodeTool…` 那条断言**真跑一次**：打印 `MM.nodeToolbarState()` 的**完整 JSON 原文**；
 *   ② 选中 root / 非 root 两次的 **element count**：
 *      · 卡面写的是 `.mm-node-tools` —— 本仓**没有这个类名**（工具条是 `#mm-node-toolbar[data-role=node-toolbar]`）
 *        ⇒ 本域同时读**两个选择器**，把"卡面选择器命中 0 / 实际选择器命中 1"这件事直接摆在读数里，
 *        而不是拿一个永远为 0 的选择器假装"root 不出现"通过 ✗；
 *   ③ 工具条与节点框的 `getBoundingClientRect()` 四值 + **相交面积**（面积 = 0 才算不遮挡）。
 *
 * 截图：`.review/20261109-工具条补证/node-toolbar.png`（本域现场 capturePage，不复用旧图）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const OUT = path.join(process.cwd(), '.review', '20261109-工具条补证');

/** 两个矩形的相交面积（轴对齐；不交 = 0） */
function intersectionArea(a, b) {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return (w > 0 && h > 0) ? Math.round(w * h * 100) / 100 : 0;
}

const assertions = [
  {
    name: '工具条补证 ①②③：nodeToolbarState 原文 / root 与非 root 的 element count / 相交面积',
    run: async (ctx) => {
      fs.mkdirSync(OUT, { recursive: true });
      const bad = [];

      /* 前置：关掉别的域留下的详情框 + 复位视图（否则工具条会挂在别人的节点上） */
      await ctx.exec('(function(){ try { MM.closeAllFloatDetail && MM.closeAllFloatDetail(); } catch(e){} try { MM.resetView && MM.resetView(); } catch(e){} return 1; })()');

      const ids = JSON.parse(String(await ctx.exec(`(function () {
        var jm = MM.state && MM.state.jm;
        var root = jm && MM.adapter.getRoot(jm);
        var all = Array.prototype.map.call(document.querySelectorAll('jmnode[nodeid]'), function (n) { return n.getAttribute('nodeid'); });
        var nonRoot = all.filter(function (x) { return x !== (root && root.id); });
        return JSON.stringify({ rootId: root && root.id, nonRoot: nonRoot[0] || null, plotted: all.length });
      })()`)));
      if (!ids.rootId || !ids.nonRoot) return { ok: false, text: '取不到 root/非 root 节点：' + JSON.stringify(ids) };

      /* ① nodeToolbarState() 原文 —— root 与非 root 各一次 */
      const rootState = JSON.parse(String(await ctx.exec(`(function () {
        MM.showNodeToolbar(${JSON.stringify(ids.rootId)});
        return JSON.stringify(MM.nodeToolbarState ? MM.nodeToolbarState() : null);
      })()`)));
      const nodeState = JSON.parse(String(await ctx.exec(`(function () {
        MM.showNodeToolbar(${JSON.stringify(ids.nonRoot)});
        return JSON.stringify(MM.nodeToolbarState ? MM.nodeToolbarState() : null);
      })()`)));

      /* ② element count：两个选择器都读（卡面的 .mm-node-tools 与实际存在的 #mm-node-toolbar） */
      const rootCount = JSON.parse(String(await ctx.exec(`(function () {
        MM.showNodeToolbar(${JSON.stringify(ids.rootId)});
        return JSON.stringify({
          cardSelector: document.querySelectorAll('.mm-node-tools').length,
          realSelector: Array.prototype.filter.call(document.querySelectorAll('#mm-node-toolbar'),
            function (el) { return el.style.display !== 'none' && el.getBoundingClientRect().width > 0; }).length,
          anyReal: document.querySelectorAll('#mm-node-toolbar').length
        });
      })()`)));
      const nodeCount = JSON.parse(String(await ctx.exec(`(function () {
        MM.showNodeToolbar(${JSON.stringify(ids.nonRoot)});
        return JSON.stringify({
          cardSelector: document.querySelectorAll('.mm-node-tools').length,
          realSelector: Array.prototype.filter.call(document.querySelectorAll('#mm-node-toolbar'),
            function (el) { return el.style.display !== 'none' && el.getBoundingClientRect().width > 0; }).length,
          anyReal: document.querySelectorAll('#mm-node-toolbar').length
        });
      })()`)));

      if (rootCount.realSelector !== 0) bad.push('root 上工具条可见数 = ' + rootCount.realSelector + '（应为 0）');
      if (nodeCount.realSelector !== 1) bad.push('非 root 上工具条可见数 = ' + nodeCount.realSelector + '（应为 1）');

      /* ③ 矩形四值 + 相交面积（对非 root 那一次） */
      const geo = JSON.parse(String(await ctx.exec(`(function () {
        var id = ${JSON.stringify(ids.nonRoot)};
        var node = document.querySelector('jmnode[nodeid="' + id + '"]');
        var bar = document.getElementById('mm-node-toolbar');
        if (!node || !bar) return JSON.stringify({ ok: false });
        var r = function (x) { var b = x.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height }; };
        return JSON.stringify({ ok: true, node: r(node), bar: r(bar) });
      })()`)));
      const area = geo.ok ? intersectionArea(geo.bar, geo.node) : null;
      if (!geo.ok) bad.push('读不到矩形');
      else if (area > 0) bad.push('工具条与节点框**相交**，相交面积 = ' + area + ' px²（设计有问题，须报）');

      /* 截图（现场一张，不复用旧图） */
      try {
        if (ctx.win && !ctx.win.isDestroyed()) {
          fs.writeFileSync(path.join(OUT, 'node-toolbar.png'), (await ctx.win.webContents.capturePage()).toPNG());
        }
      } catch (e) { /* 截图失败不影响读数 */ }

      return {
        ok: bad.length === 0,
        text: (bad.length ? ('不达标：' + bad.join(' · ')) + ' ｜ ' : '') +
          '①nodeToolbarState(root)=' + JSON.stringify(rootState) +
          ' ①nodeToolbarState(非root)=' + JSON.stringify(nodeState) +
          ' ②root 计数：卡面选择器 ' + rootCount.cardSelector + ' / 实际选择器 ' + rootCount.realSelector +
          ' ｜ 非root 计数：卡面选择器 ' + nodeCount.cardSelector + ' / 实际选择器 ' + nodeCount.realSelector +
          ' ③bar=' + JSON.stringify(geo.bar) + ' node=' + JSON.stringify(geo.node) +
          ' 相交面积=' + area + 'px²'
      };
    }
  }
];

module.exports = assertions;
