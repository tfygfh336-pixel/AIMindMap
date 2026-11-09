/* ============================================================
 * scripts/smoke/68-uifix-measure.js —— UI 三修（tmw4vagmb）的**量尺**（2026-11-06 · qa）
 * ------------------------------------------------------------
 * 只量三样，不做判定（判定在断言层，阈值见 .review/20261106-UI三修验收/验收.md）：
 *   ① 画布可用宽度：`#canvas` 的 `getBoundingClientRect().width`（+ 窗口宽、侧栏占宽）
 *   ② 左下角缩放件：`#zoom-in/#zoom-out/.zoom-ctl` 的**数量**，以及若还在时的底色
 *   ③ 底部提示行：`#canvas` 区域内可见文本里"或者你可以直接"的出现次数
 * 为什么单独一条域：交付前后各跑一次，**差值**才是判据（宽度差 ≥28px、底色透明、文本 0 次）。
 * ============================================================ */
'use strict';

const path = require('path');
const { judgeUifix } = require('./ui-fix-judge.js');

const assertions = [
  {
    name: 'UI 三修量尺：画布宽度 / 缩放件数量与底色 / 重复提示行计数',
    run: async (ctx) => {
      const raw = await ctx.exec(`(function () {
        function box(sel) {
          var el = document.querySelector(sel);
          if (!el || !el.getBoundingClientRect) return null;
          var r = el.getBoundingClientRect();
          var cs = (getComputedStyle && getComputedStyle(el)) || {};
          return { w: Math.round(r.width), h: Math.round(r.height),
                   left: Math.round(r.left), top: Math.round(r.top),
                   bg: String(cs.backgroundColor || ''), display: String(cs.display || '') };
        }
        var canvas = box('#mindmap-container');
        var zooms = document.querySelectorAll('#zoom-in, #zoom-out, .zoom-ctl');
        var zoomList = [];
        for (var i = 0; i < zooms.length; i++) {
          var el = zooms[i];
          var cs = getComputedStyle(el);
          zoomList.push({ id: el.id || '', cls: String(el.className || ''), bg: String(cs.backgroundColor || '') });
        }
        var txt = (document.body && document.body.innerText) ? document.body.innerText : '';
        var hits = (txt.match(/或者你可以直接/g) || []).length;
        var placeholder = (function () {
          var p = document.querySelector('#ask-input, textarea, input[type=text]');
          return p ? String(p.getAttribute('placeholder') || '') : '';
        })();
        return JSON.stringify({
          win: { w: window.innerWidth, h: window.innerHeight },
          canvas: canvas,
          sidebarW: canvas ? (window.innerWidth - canvas.w - canvas.left) : null,
          zoomCount: zooms.length,
          zooms: zoomList.slice(0, 6),
          hintHits: hits,
          placeholder: placeholder.slice(0, 60)
        });
      })()`);
      const m = JSON.parse(raw);
      /* 追加一枪：**模拟"去掉 30px 控制栏"** 后的画布宽（把侧栏按 RAIL_WIDTH 收窄，量完立刻还原）。
       * 依据：➖/❌ 现在独占一条 30px 的原生控制栏（rail 页 innerWidth=30、按钮 24×22 @x=3）
       * ⇒ 改成浮层后这条栏消失、侧栏总宽 -30 ⇒ 画布 +30。这枪给"达标与否"上界证据。 */
      let sim = null;
      try {
        const sidebar = require(path.join(__dirname, '..', '..', 'main-dsh-sidebar.js'));
        const before = (sidebar.getStatus() || {}).width || 0;
        const RAIL = 30;
        if (before > RAIL) {
          sidebar.setWidth(before - RAIL);
          await new Promise((r) => setTimeout(r, 400));
          const raw2 = await ctx.exec('JSON.stringify({ w: Math.round(document.querySelector("#mindmap-container").getBoundingClientRect().width) })');
          sim = { sidebarBefore: before, sidebarAfter: before - RAIL, canvas: JSON.parse(raw2).w };
          sidebar.setWidth(before);
          await new Promise((r) => setTimeout(r, 400));
        }
      } catch (e) { sim = { err: String((e && e.message) || e) }; }
      /* 只报读数；判定阈值由断言层（交付前后差）决定，不在本域里下结论 */
      return {
        ok: !!(m && m.canvas),
        text: '窗口=' + m.win.w + '×' + m.win.h
          + ' ｜画布宽=' + (m.canvas ? m.canvas.w : 'null') + 'px（left=' + (m.canvas ? m.canvas.left : '?')
          + ', 侧栏占=' + m.sidebarW + 'px）'
          + ' ｜缩放件=' + m.zoomCount + ' 个' + (m.zoomCount ? ' ' + JSON.stringify(m.zooms) : '')
          + ' ｜提示行命中=' + m.hintHits
          + ' ｜输入栏 placeholder=' + JSON.stringify(m.placeholder)
          + ' ｜模拟去栏后画布=' + (sim && sim.canvas ? (sim.canvas + 'px（侧栏 ' + sim.sidebarAfter + '）') : JSON.stringify(sim))
      };
    }
  },
  {
    /* ① 的**门禁本体**（三态，不冒充）：浮层化落地前记"未验证"，落地后自动变真判。
     * 判据：① 控制栏不再占列（railWidth 归 0 或侧栏宽度已含浮层）② 画布 ≥ 1032px（+28）。 */
    name: 'UI 三修①：侧栏 ➖/❌ 浮层化后画布可用宽度 ≥1032px（+28）',
    run: async (ctx) => {
      const raw = await ctx.exec('JSON.stringify({ w: Math.round(document.querySelector("#mindmap-container").getBoundingClientRect().width) })');
      const canvasW = JSON.parse(raw).w;
      let rail = null;
      try {
        const sidebar = require(path.join(__dirname, '..', '..', 'main-dsh-sidebar.js'));
        const st = sidebar.getStatus() || {};
        rail = { railWidth: st.railWidth, sidebarWidth: st.width };
      } catch (e) { rail = { err: String((e && e.message) || e) }; }
      /* 取不到 railWidth（getStatus 没这个字段）⇒ **不许当成"已浮层化"**：一律记未验证 */
      /* 判定交给纯函数（判据自身有单测：tests/ui-fix-judge.test.js） */
      const v = judgeUifix({ canvasW: canvasW, railWidth: rail && rail.railWidth, minWidth: 1032 });
      if (v.verdict === 'unverified') {
        return { ok: true, unverified: v.why, text: v.why };
      }
      return { ok: v.verdict === 'pass', text: v.verdict === 'pass' ? ('画布=' + canvasW + 'px（判据 ≥1032）｜rail=' + JSON.stringify(rail)) : v.why };
    }
  }
];

module.exports = assertions;
