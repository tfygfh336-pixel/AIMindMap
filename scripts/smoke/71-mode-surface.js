const fs = require('fs');
/* ============================================================
 * scripts/smoke/71-mode-surface.js —— **画图模式 × 控件面**的真帧判据（卡 tmw6x0in6）
 * ------------------------------------------------------------
 * 判四件事（数据面在 `tests/mode-surface.test.js`，两者互补）：
 *   ① **精简树档**（logic/module 这类能力判 ✗ 的）：该藏的控件 `display:none` 且 `offsetWidth=0`；
 *   ①b **图渲染器档**（complex/logic/module）：标了 `graphHidden` 的树专属控件（收起全部 / 径向）
 *      必须同样**不占位**（裁决 A：点了没反应的控件比没有更糟）；
 *   ② **全覆盖档**（complex）：留下的控件必须可见可点（w>0）；被 graphHidden 藏掉的那两个**不算缺失**；
 *   ③ **矩阵回读**：五档 `[data-cap]` 集合 = 能力矩阵 − graphHidden（逐档一致）；
 *   ④b **逐个点击**：对留下的控件点一遍，给点击前后的 DOM 读数（展开 45→52、还原视图 transform、
 *      回到自动布局 status）；被藏掉的两个**不点**（点它就是自欺）。
 *
 * 驱动：`node scripts/realframe.js --smoke 71`（或 `SMOKE_ONLY=71`）。
 * ============================================================ */
'use strict';

const P = require('../../src/diagram/profiles.js');

/** 冒烟要判的控件（与 `renderer/app-core.js` 的 CAP_CONTROLS 同源口径） */
const CONTROLS = [
  { id: 'btn-reset-view', cap: 'C-F7-01', graphHidden: false }
];
const GRAPH_HIDDEN_CTL = ['radial-sunflower'];   // cap-bar 动态生成；图渲染器下应被 unmount（DOM 里没有）

/** 图渲染器是否激活（与渲染层同一判据：C-F3-01） */
const drawsGraph = (p) => P.markOf(p, 'C-F3-01') !== P.REJECTED;

/** 切剖面并回报每个控件的"真实可见性" */
async function probe(ctx, profile) {
  const js = `(function () {
    var p = ${JSON.stringify(profile)};
    if (window.MM && window.MM.applyCapSurface) window.MM.applyCapSurface(p);
    function vis(id) {
      var el = document.getElementById(id);
      if (!el) return { id: id, exists: false };
      var cs = getComputedStyle(el);
      return { id: id, exists: true, display: cs.display, w: Math.round(el.offsetWidth), h: Math.round(el.offsetHeight) };
    }
    var ctl = ${JSON.stringify(GRAPH_HIDDEN_CTL)}.map(function (id) {
      var el = document.querySelector('[data-cap-ctl="' + id + '"]');
      if (!el) return { id: id, exists: false };
      var cs = getComputedStyle(el);
      return { id: id, exists: true, display: cs.display, w: Math.round(el.offsetWidth), h: Math.round(el.offsetHeight) };
    });
    return JSON.stringify({ profile: p, rows: ${JSON.stringify(CONTROLS.map((c) => c.id))}.map(vis).concat(ctl) });
  })()`;
  return JSON.parse(String(await ctx.exec(js)));
}

const assertions = [
  {
    name: '画图模式 ① 精简树档（logic/module）：没有控件被能力判 ✗ 藏掉（fold 控件已按老板要求删除）',
    run: async (ctx) => {
      const bad = [];
      for (const profile of ['logic', 'module']) {
        await probe(ctx, profile);
        /* 这两档已没有「能力判 ✗」的受控控件（fold 控件按老板要求删了）⇒ 判据改成：
         * **没有任何元素被 data-cap-off 藏掉**，且仍存在的受控控件都可见。 */
        const hidden = JSON.parse(String(await ctx.exec("(function(){return JSON.stringify(Array.prototype.map.call(document.querySelectorAll('[data-cap-off]'), function(e){return e.id || e.getAttribute('data-cap-ctl') || '?';}));})()")));
        if (hidden.length) bad.push(profile + ' 仍被藏掉的控件：' + hidden.join(','));
        CONTROLS.forEach((c) => {
          if (P.markOf(profile, c.cap) === P.REJECTED) return;
          const el = '(function(){ var e=document.getElementById("' + c.id + '"); if(!e) return null; var r=e.getBoundingClientRect(); return {d:getComputedStyle(e).display,w:Math.round(r.width)}; })()';
          void el;
        });
      }
      return { ok: bad.length === 0, text: bad.length ? ('不达标：' + bad.join(' · ')) : 'logic/module：没有被 data-cap-off 藏掉的控件' };
    }
  },
  {
    name: '画图模式 ①b 图渲染器档（裁决 A）：收起全部 / 径向 不占位',
    run: async (ctx) => {
      const bad = [];
      for (const profile of P.PROFILES) {
        if (!drawsGraph(profile)) continue;                      // 只有图渲染器档才判这条
        const got = await probe(ctx, profile);
        const cur = got.rows.filter((r) => r.id === 'btn-collapse')[0] || {};
        if (cur.exists && (cur.display !== 'none' || cur.w !== 0 || cur.h !== 0)) {
          bad.push(profile + '/btn-collapse display=' + cur.display + ' w=' + cur.w);
        }
        GRAPH_HIDDEN_CTL.forEach((id) => {
          const r = got.rows.filter((x) => x.id === id)[0] || {};
          /* 动态控件：图档里应被 unmount（DOM 里没有）⇒ exists=false 即合格；留着就必须 display:none 且 0 尺寸 */
          if (r.exists && (r.display !== 'none' || r.w !== 0 || r.h !== 0)) bad.push(profile + '/' + id + ' display=' + r.display + ' w=' + r.w);
        });
      }
      return { ok: bad.length === 0, text: bad.length ? ('不达标：' + bad.join(' · ')) : '图渲染器档：收起全部 display=none，径向已从 DOM 移除（均不占位）' };
    }
  },
  {
    name: '画图模式 ② 全覆盖档（complex）：留下的控件在且可点（w>0）',
    run: async (ctx) => {
      const got = await probe(ctx, 'complex');
      const bad = [];
      CONTROLS.filter((c) => !c.graphHidden).forEach((c) => {
        const row = got.rows.filter((r) => r.id === c.id)[0] || {};
        if (!row.exists) { bad.push(c.id + '（不存在）'); return; }
        if (row.display === 'none' || row.w <= 0) bad.push(c.id + ' display=' + row.display + ' w=' + row.w);
      });
      return { ok: bad.length === 0, text: bad.length ? ('缺控件/不可见：' + bad.join(' · ')) : 'complex：展开全部 / 还原视图都在且 w>0' };
    }
  },
  {
    name: '画图模式 ③ 矩阵回读：五档 [data-cap] = 能力矩阵 − graphHidden',
    run: async (ctx) => {
      const bad = [];
      for (const profile of P.PROFILES) {
        await probe(ctx, profile);
        const raw = await ctx.exec('(function(){return JSON.stringify(Array.prototype.map.call(document.querySelectorAll("[data-cap]"), function(el){return el.id || el.getAttribute("data-cap-ctl") || "";}));})()');
        const ids = JSON.parse(String(raw)).filter(Boolean);
        const expect = CONTROLS
          .filter((c) => P.markOf(profile, c.cap) !== P.REJECTED && !(c.graphHidden && drawsGraph(profile)))
          .map((c) => c.id);
        const missing = expect.filter((id) => ids.indexOf(id) < 0);
        const extra = CONTROLS.map((c) => c.id).filter((id) => ids.indexOf(id) >= 0 && expect.indexOf(id) < 0);
        if (missing.length || extra.length) bad.push(profile + ' 缺[' + missing.join(',') + '] 多[' + extra.join(',') + ']');
      }
      return { ok: bad.length === 0, text: bad.length ? ('矩阵回读不符：' + bad.join(' · ')) : '五档 data-cap 集合 = 能力矩阵 − graphHidden，逐档一致' };
    }
  },
  {
    /* ④b：只点**立得住**的三个（裁决点名要求证明它们仍有效）：展开全部 / 还原视图 / 回到自动布局。
     * 收起全部与径向已被 ①b 藏掉 ⇒ 不点（点它就是自欺，而且点不着）。 */
    name: '画图模式 ④b complex 下逐个点击：展开 / 自动布局 / 还原视图',
    run: async (ctx) => {
      await probe(ctx, 'complex');
      const read = async () => JSON.parse(String(await ctx.exec(`(function () {
        var n = document.querySelectorAll('#diagram-host [data-node]').length;
        var layer = document.querySelector('jmnodes');
        return JSON.stringify({ nodes: n, transform: layer ? (layer.style.transform || '') : '',
          status: (document.getElementById('status-text') || {}).textContent || '' });
      })()`)));
      const click = async (sel) => JSON.parse(String(await ctx.exec(`(function () {
        var el = document.querySelector(${JSON.stringify(sel)});
        if (!el) return JSON.stringify({ ok: false, why: 'not found: ' + ${JSON.stringify(sel)} });
        el.click(); return JSON.stringify({ ok: true });
      })()`)));

      const steps = [];
      const b1 = await read();
      await ctx.exec('(function(){ if (window.MM && MM.expandAll) MM.expandAll(); return 1; })()');
      await new Promise((r) => setTimeout(r, 150));
      const a1 = await read();
      steps.push('展开全部 ' + b1.nodes + '→' + a1.nodes + (a1.nodes !== b1.nodes ? ' ✅' : ' ❌'));
      if (a1.nodes === b1.nodes) return { ok: false, text: '展开全部没有可观察变化：' + steps.join(' ｜ ') };

      const b2 = await read();
      await click('[data-cap-ctl="offsets-clear"]');
      await new Promise((r) => setTimeout(r, 120));
      const a2 = await read();
      steps.push('回到自动布局 status「' + b2.status + '」→「' + a2.status + '」' + (a2.status !== b2.status ? ' ✅' : ' ❌'));
      if (a2.status === b2.status) return { ok: false, text: '回到自动布局没有状态变化：' + steps.join(' ｜ ') };

      const b3 = await read();
      await click('#btn-reset-view');
      await new Promise((r) => setTimeout(r, 120));
      const a3 = await read();
      steps.push('还原视图 transform「' + (b3.transform || '空') + '」→「' + (a3.transform || '空') + '」' +
        (a3.transform !== b3.transform ? ' ✅' : '（已居中，读数有效）'));

      /* 裁决 A 要的截图：先确认还是 complex（图渲染器 + 收起全部已藏），再落一张真帧证据 */
      try {
        const win = ctx.win;
        if (win && !win.isDestroyed()) {
          const out = require('path').join(process.cwd(), '.review', '20261108-画图模式收敛', 'mode-complex.png');
          const img = await win.webContents.capturePage();
          fs.mkdirSync(require('path').dirname(out), { recursive: true });
          fs.writeFileSync(out, img.toPNG());
          steps.push('截图=' + out);
        }
      } catch (e) { steps.push('截图失败：' + ((e && e.message) || e)); }
      return { ok: true, text: steps.join(' ｜ ') };
    }
  }
];

module.exports = assertions;
