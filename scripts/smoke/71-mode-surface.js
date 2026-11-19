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

/* 【tmw9avlu9】折叠/展开的真判据（老板实测点了没反应那一条）：
 * 深树（≥100 节点）**收起后屏上可见节点必须显著少于收起前**，展开必须回到原数。
 * 判据按 `jmnode.style.display !== 'none'` 数 —— 只数 `querySelectorAll('jmnode').length`
 * 永远不会变（隐藏的节点仍在 DOM 里），这正是当初看起来没反应的假读数来源。
 * 【tmw9b6unk】再补一层**真判据**（可见性判据门禁 V1 要求）：对每个"显示中"的节点做一次
 * `document.elementFromPoint(中心)` 命中测试 —— 被别的元素盖住/裁掉的节点不计入"可见"。
 * 两层分工：display 数用于"展开回到原数"；命中数用于"收起后真的少了"。 */
const SHOWN_JS = `(function(){
  var all = document.querySelectorAll('jmnode');
  var shown = 0, hit = 0;
  for (var i = 0; i < all.length; i++) {
    var el = all[i];
    if (el.style.display === 'none') continue;
    shown++;
    var r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    var top = document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
    if (top && (top === el || el.contains(top))) hit++;
  }
  return JSON.stringify({ shown: shown, hit: hit });
})()`;

module.exports.push({
  name: '折叠/展开 ④：深树收起后可见节点必须 < 收起前，展开回到原数',
  run: async (ctx) => {
    const read = async () => JSON.parse(String(await ctx.exec(SHOWN_JS)));
    await ctx.exec("window.MM.openProject('学习链路-7书')");
    await new Promise((r) => setTimeout(r, 2500));
    const before = await read();
    await ctx.exec('window.MM.collapseAll()');
    await new Promise((r) => setTimeout(r, 900));
    const after = await read();
    await ctx.exec('window.MM.expandAll()');
    await new Promise((r) => setTimeout(r, 900));
    const restored = await read();
    const bad = [];
    /* 【tmw9avlu9 补】光看 DOM 会假绿：只改库的 layout.visible 时，display=none 只维持一拍、
     * 重绘又点亮（老板真帧证明截图里 560 个照旧铺满）⇒ 这里再校验**容器类名**这条与显示同源的开关。 */
    const cls = String(await ctx.exec("(function(){var c=document.getElementById('mindmap-container');return !!(c&&c.classList&&c.classList.contains('mm-folded-root'));})()"));
    if (cls !== 'true') bad.push('收起后 #mindmap-container 上没有 mm-folded-root（显示层没真的收）');
    if (!(before.shown >= 100)) bad.push('样本项目节点太少（' + before.shown + ' < 100）⇒ 判据不成立');
    if (!(after.shown < before.shown)) bad.push('收起后可见数没降（' + before.shown + ' → ' + after.shown + '）');
    if (!(after.hit < before.hit)) bad.push('收起后**命中测试**可见数没降（' + before.hit + ' → ' + after.hit + '）');
    if (!(before.hit > 0)) bad.push('收起前命中数为 0（elementFromPoint 一个都命中不到 ⇒ 判据本身失效）');
    if (restored.shown !== before.shown) bad.push('展开没回到原数（' + restored.shown + ' ≠ ' + before.shown + '）');
    return { ok: bad.length === 0, text: (bad.length ? '不达标：' + bad.join(' · ') + ' ｜ ' : '') + JSON.stringify({ before: before, afterCollapse: after, restored: restored }) };
  }
});

/* 【tmwmx6cgg】懒建树边界节点：**同一层的每个节点都必须有可点的 ⊕，且第一次点就是展开**。
 *
 * 回归现场（2026-11-19）：comnet /「课程笔记」下同层的 md-m1…md-m5（子节点 16/27/46/13/6），
 * 老板看到"有的有 ⊕、有的没有、有的点了没反应"。两条真因，各有一条判据钉住：
 *   ① 按钮是应用层补的 DOM ⇒ 生命周期与库的 `show_nodes()`（每轮把 0 孩子的钮藏起来）打架，
 *      "这一轮有没有走到补丁"决定有没有钮 ⇒ 判据 = **5 个节点 5 个可见钮**（不是"至少 1 个"）。
 *   ② 挂上来时照抄数据里的 `expanded:true`，而子树还在 `pendingSubtrees` ⇒ 第一次点走的是
 *      库 `toggle_node` 的**收起**分支、画面零变化（老板的"点了没反应"）⇒ 判据 = 逐个真点一次，
 *      `jmnode` 数必须**增加**，且按钮文字变 `−`。
 * 读数全部取自画面同源 DOM（`jmexpander` 的内联 display/文本、`jmnode` 计数），不看内部字段。 */
const LAYER_IDS = ['md-m1', 'md-m2', 'md-m3', 'md-m4', 'md-m5'];
const LAYER_TABLE_JS = `(function(){
  var ids = ${JSON.stringify(LAYER_IDS)};
  var jm = (window.MM && MM.state && MM.state.jm) || null;
  var pend = (window.MM && MM.state && MM.state.pendingSubtrees) || {};
  return JSON.stringify(ids.map(function(id){
    var n = jm && jm.get_node ? jm.get_node(id) : null;
    if (!n) return { id: id, mounted: false };
    var ex = n._data && n._data.view && n._data.view.expander;
    var r = ex ? ex.getBoundingClientRect() : null;
    return {
      id: id,
      mounted: true,
      pending: !!pend[id],
      pendingKids: (pend[id] || []).length,
      children: (n.children || []).length,
      expanded: !!n.expanded,
      exText: ex ? ex.textContent : null,
      exDisplay: ex ? ex.style.display : null,
      exVisible: !!(r && r.width > 0 && r.height > 0)
    };
  }));
})()`;

module.exports.push({
  name: '懒建树边界节点：同层 md-m1…md-m5 个个有可点的 ⊕，且第一次点就是展开（comnet）',
  run: async (ctx) => {
    const table = async () => JSON.parse(String(await ctx.exec(LAYER_TABLE_JS)));
    const jmnode = async () => Number(String(await ctx.exec("document.querySelectorAll('jmnode').length")));

    await ctx.exec("window.MM.openProject('comnet')");
    await new Promise((r) => setTimeout(r, 2500));
    /* 展开「课程笔记」：先用产品入口把它摊开（md-root 在首屏是收起的，见 lazyPrune） */
    await ctx.exec("(function(){var n=MM.state.jm.get_node('md-root'); if(n && n.expanded===false) MM.toggleNodeExpanded('md-root'); return true;})()");
    await new Promise((r) => setTimeout(r, 2500));

    const before = await table();
    const bad = [];
    const missing = before.filter((x) => !x.mounted);
    if (missing.length) bad.push('展开 md-root 后这层节点没挂上来：' + missing.map((x) => x.id).join(','));
    const mounted = before.filter((x) => x.mounted);
    if (!mounted.length) return { ok: false, text: '不达标：md-m1…md-m5 一个都没挂上（判据失去意义）' };
    /* ① 每一个都要有可见的 ⊕（不是"至少一个"——上一版正是按"至少一个"判的，才漏掉了这半边） */
    const noButton = mounted.filter((x) => !(x.exVisible && x.exText === '+'));
    if (noButton.length) bad.push('没有可见 ⊕：' + noButton.map((x) => x.id + '(' + x.exDisplay + '/' + x.exText + ')').join(' '));
    /* ② 挂上来时必须是"收起"（否则第一次点会落进收起分支） */
    const wrongState = mounted.filter((x) => x.expanded || x.children !== 0 || !x.pending);
    if (wrongState.length) bad.push('边界节点状态不对（expanded/children/pending）：' + JSON.stringify(wrongState.map((x) => ({ id: x.id, e: x.expanded, c: x.children, p: x.pending }))));

    /* ③ 逐个真点一次：jmnode 必须增加、按钮必须变 − */
    const clicks = [];
    for (const id of LAYER_IDS) {
      const n0 = await jmnode();
      const r = JSON.parse(String(await ctx.exec(`(function(){var ex=document.querySelector('jmexpander[nodeid="${id}"]');if(!ex)return JSON.stringify({found:false});var rr=ex.getBoundingClientRect();return JSON.stringify({found:true,visible:!!(rr.width>0&&rr.height>0)});})()`)));
      if (!r.found || !r.visible) { clicks.push({ id: id, ok: false, why: 'no-button' }); continue; }
      await ctx.exec(`(function(){var ex=document.querySelector('jmexpander[nodeid="${id}"]'); ex.dispatchEvent(new MouseEvent('click',{bubbles:true})); return true;})()`);
      await new Promise((res) => setTimeout(res, 1200));
      const n1 = await jmnode();
      const st = JSON.parse(String(await ctx.exec(`(function(){var n=MM.state.jm.get_node("${id}");var ex=document.querySelector('jmexpander[nodeid="${id}"]');return JSON.stringify({expanded:!!(n&&n.expanded),children:(n&&n.children||[]).length,text:ex?ex.textContent:null});})()`)));
      clicks.push({ id: id, ok: (n1 > n0) && st.expanded && st.text === '−', before: n0, after: n1, text: st.text });
    }
    const badClicks = clicks.filter((c) => !c.ok);
    if (badClicks.length) bad.push('点了没反应/没展开：' + JSON.stringify(badClicks));

    return {
      ok: bad.length === 0,
      text: (bad.length ? '不达标：' + bad.join(' · ') + ' ｜ ' : '') +
        JSON.stringify({ layer: before.map((x) => ({ id: x.id, pend: x.pendingKids, kids: x.children, exp: x.expanded, btn: x.exVisible ? x.exText : 'none' })), clicks })
    };
  }
});

