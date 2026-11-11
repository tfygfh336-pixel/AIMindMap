/* ============================================================
 * scripts/smoke/98-zz-final-dbl.js —— **临时验收探针**（tmwa9as9o 收口用，验完即删）
 * 三条各自独立（一条炸不吞别条）：
 *   A1 comnet 双击「书」（**人手的完整一击序列**）→ 渲染层恢复应答 ms / 可见数 / expanded / 状态栏
 *   A2 小项目 comnet 之外的 book-80211-guide：双击有孩子的节点 → 可见数变化（折叠/展开真的发生）
 *   A3 判别力：同一份 CLI「同步跑」 vs「异步跑」时主进程最大阻塞（修前/修后形状）
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', '..', '.review', '20261110-dblclick', 'final-98.jsonl');
function note(tag, obj) {
  try {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.appendFileSync(OUT, JSON.stringify(Object.assign({ tag: tag, at: new Date().toISOString() }, obj)) + '\n');
  } catch (e) { /* 落盘失败不阻断 */ }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function j(ctx, js) {
  const raw = await ctx.exec(js);
  try { return JSON.parse(raw); } catch (e) { return { parseError: String(raw).slice(0, 300) }; }
}

function lagMonitor() {
  const st = { gaps: [], last: Date.now() };
  st.timer = setInterval(() => {
    const n = Date.now(), g = n - st.last - 25; st.last = n;
    if (g > 60) st.gaps.push([n, g]);
  }, 25);
  st.stop = async () => { await sleep(160); clearInterval(st.timer); return { gaps: st.gaps.slice(0, 8), max: st.gaps.reduce((m, g) => Math.max(m, g[1]), 0) }; };
  return st;
}

const VIS = "[].filter.call(document.querySelectorAll('jmnode'),function(e){return e.offsetParent!==null}).length";

/** 「人手完整一击」：move + click1 + click2（Chromium 由此派发 dblclick） */
async function humanDbl(ctx, pt) {
  const wc = ctx.win.webContents;
  const t0 = Date.now();
  for (const ev of [
    { type: 'mouseMove', x: pt.x, y: pt.y },
    { type: 'mouseDown', x: pt.x, y: pt.y, button: 'left', clickCount: 1 },
    { type: 'mouseUp', x: pt.x, y: pt.y, button: 'left', clickCount: 1 },
    { type: 'mouseDown', x: pt.x, y: pt.y, button: 'left', clickCount: 2 },
    { type: 'mouseUp', x: pt.x, y: pt.y, button: 'left', clickCount: 2 }
  ]) wc.sendInputEvent(ev);
  const lat = [];
  for (let i = 0; i < 30; i++) {
    const s = Date.now();
    try { await ctx.exec('1'); } catch (e) { /* 超时也记 */ }
    lat.push(Date.now() - s);
    if (lat[lat.length - 1] < 60 && Date.now() - t0 > 800) break;
    await sleep(40);
  }
  return { wallMs: Date.now() - t0, evalRtt: lat.slice(0, 10), maxEvalRtt: Math.max.apply(null, lat) };
}

/** 「只发第二击」：不发第一击 ⇒ 不会被第一击开的详情框挡住（专门验 toggle 那一路） */
async function cleanDbl(ctx, pt) {
  const wc = ctx.win.webContents;
  const t0 = Date.now();
  for (const ev of [
    { type: 'mouseMove', x: pt.x, y: pt.y },
    { type: 'mouseDown', x: pt.x, y: pt.y, button: 'left', clickCount: 2 },
    { type: 'mouseUp', x: pt.x, y: pt.y, button: 'left', clickCount: 2 }
  ]) wc.sendInputEvent(ev);
  const lat = [];
  for (let i = 0; i < 25; i++) {
    const s = Date.now();
    try { await ctx.exec('1'); } catch (e) { /* 超时也记 */ }
    lat.push(Date.now() - s);
    if (lat[lat.length - 1] < 60 && Date.now() - t0 > 600) break;
    await sleep(40);
  }
  return { wallMs: Date.now() - t0, maxEvalRtt: Math.max.apply(null, lat) };
}

async function openProject(ctx, name) {
  return j(ctx, `(async function () {
    var app = window.MMApp;
    var t0 = performance.now();
    await app.openProject(${JSON.stringify(name)});
    var jm = app.getState().jm;
    return JSON.stringify({ project: (app.getState().project || {}).name,
      openMs: Math.round(performance.now() - t0), total: Object.keys(jm.mind.nodes).length,
      visible: ${VIS} });
  })()`);
}

async function closeBoxes(ctx) {
  return j(ctx, `(function () { try { if (window.MM.closeAllFloatDetail) window.MM.closeAllFloatDetail(); } catch (e) {}
    return JSON.stringify({ boxes: document.querySelectorAll('.float-detail').length }); })()`);
}

async function state(ctx, id) {
  return j(ctx, `(function () {
    var jm = window.MMApp.getState().jm, n = jm.get_node(${JSON.stringify(id)});
    return JSON.stringify({ total: Object.keys(jm.mind.nodes).length, visible: ${VIS},
      kids: n ? (n.children || []).length : -1, expanded: n ? !!n.expanded : null,
      pending: (window.MM.lazyPendingOf && MM.lazyPendingOf(${JSON.stringify(id)}) || []).length,
      status: (document.getElementById('status-text') || {}).textContent || '' });
  })()`);
}

module.exports = [
  {
    name: 'A1 comnet 双击「书」（人手完整一击）→ 渲染层恢复应答',
    run: async (ctx) => {
      if (!ctx.input) return { ok: false, text: '没有真输入底座' };
      const o1 = await openProject(ctx, 'comnet');
      await closeBoxes(ctx);
      const g = await j(ctx, `(function () {
        var jm = window.MMApp.getState().jm, n = jm.get_node('books-hub');
        if (!n) return JSON.stringify({ ok: false });
        try { jm.scroll_node_to_center(n); } catch (e) {}
        var el = n._data && n._data.view && n._data.view.element;
        var b = el.getBoundingClientRect();
        return JSON.stringify({ ok: true, x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) });
      })()`);
      if (!g.ok) return { ok: false, text: '「书」坐标取不到' };
      const before = await state(ctx, 'books-hub');
      const r = await humanDbl(ctx, { x: g.x, y: g.y });
      const after = await state(ctx, 'books-hub');
      const out = { open: o1, before: before, after: after, dbl: r };
      note('A1', out);
      return { ok: true, text: 'A1 comnet 双击「书」（人手完整一击）：'
        + '渲染层恢复应答 **' + r.maxEvalRtt + 'ms**（eval 序列 ' + JSON.stringify(r.evalRtt) + '）'
        + ' ｜ 可见 ' + before.visible + '→' + after.visible + '（总 ' + after.total + ' 节点）'
        + ' ｜ 书.kids=' + after.kids + ' expanded=' + after.expanded + ' pending=' + after.pending
        + ' ｜ 状态栏=' + JSON.stringify(after.status)
        + ' ｜ openProject=' + o1.openMs + 'ms' };
    }
  },
  {
    name: 'A2 comnet：只发第二击（不被详情框挡）→ 双击确实展开一层',
    run: async (ctx) => {
      if (!ctx.input) return { ok: false, text: '没有真输入底座' };
      await openProject(ctx, 'comnet');
      await closeBoxes(ctx);
      const g = await j(ctx, `(function () {
        var jm = window.MMApp.getState().jm, n = jm.get_node('books-hub');
        try { jm.scroll_node_to_center(n); } catch (e) {}
        var el = n._data && n._data.view && n._data.view.element;
        var b = el.getBoundingClientRect();
        return JSON.stringify({ ok: true, x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) });
      })()`);
      const before = await state(ctx, 'books-hub');
      const r = await cleanDbl(ctx, { x: g.x, y: g.y });
      const after = await state(ctx, 'books-hub');
      note('A2', { before: before, after: after, dbl: r });
      return { ok: true, text: 'A2 comnet 双击「书」（只发第二击）：eval 最大 ' + r.maxEvalRtt + 'ms'
        + ' ｜ 可见 ' + before.visible + '→' + after.visible
        + ' ｜ kids ' + before.kids + '→' + after.kids + ' ｜ expanded ' + before.expanded + '→' + after.expanded
        + ' ｜ 状态栏=' + JSON.stringify(after.status) };
    }
  },
  {
    name: 'A3 小项目：双击有孩子的节点 ⇒ 可见数真的变化（折叠/展开）',
    run: async (ctx) => {
      if (!ctx.input) return { ok: false, text: '没有真输入底座' };
      const o = await openProject(ctx, 'book-80211-guide');
      await closeBoxes(ctx);
      const pick = await j(ctx, `(function () {
        var jm = window.MMApp.getState().jm, ids = Object.keys(jm.mind.nodes || {});
        for (var i = 0; i < ids.length; i++) {
          var n = jm.mind.nodes[ids[i]];
          if (!n || n.isroot) continue;
          if (!(n.children && n.children.length)) continue;
          var el = n._data && n._data.view && n._data.view.element;
          if (!el || el.offsetParent === null) continue;
          var b = el.getBoundingClientRect();
          if (b.width < 6 || b.height < 6) continue;
          if (b.top < 10 || b.bottom > window.innerHeight - 10) continue;
          return JSON.stringify({ ok: true, id: n.id, topic: String(n.topic || '').slice(0, 12),
            kids: n.children.length, expanded: !!n.expanded,
            x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) });
        }
        return JSON.stringify({ ok: false, why: '没有可见的有孩子节点' });
      })()`);
      if (!pick.ok) return { ok: false, text: '小项目里找不到可见的父节点：' + JSON.stringify(pick) };
      const before = await state(ctx, pick.id);
      const r1 = await cleanDbl(ctx, { x: pick.x, y: pick.y });
      const mid = await state(ctx, pick.id);
      const r2 = await cleanDbl(ctx, { x: pick.x, y: pick.y });
      const after = await state(ctx, pick.id);
      note('A3', { open: o, pick: pick, before: before, mid: mid, after: after, dbl1: r1, dbl2: r2 });
      return { ok: true, text: 'A3 小项目 ' + (o.project || '?') + '(' + before.total + ' 节点) 双击「' + pick.topic + '」：'
        + '可见 ' + before.visible + '→' + mid.visible + '→' + after.visible
        + ' ｜ expanded ' + before.expanded + '→' + mid.expanded + '→' + after.expanded
        + ' ｜ eval 最大 ' + r1.maxEvalRtt + '/' + r2.maxEvalRtt + 'ms'
        + ' ｜ 状态栏=' + JSON.stringify(mid.status) + ' → ' + JSON.stringify(after.status) };
    }
  },
  {
    name: 'A4 判别力：同一份 CLI 同步跑 vs 异步跑，主进程阻塞对照',
    run: async (ctx) => {
      const { spawnSync } = require('child_process');
      const ROOT = path.join(__dirname, '..', '..');
      const CLI = path.join(ROOT, 'cli', 'mm-cli.js');
      const env = Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' });
      const m1 = lagMonitor();
      const t0 = Date.now();
      spawnSync(process.execPath, [CLI, 'orphans', 'comnet', '--json', '--content-only', '--limit', '200'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: env });
      spawnSync(process.execPath, [CLI, 'mentions', 'comnet', '--json', '--limit', '200'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: env });
      const syncWall = Date.now() - t0;
      const l1 = await m1.stop();

      const m2 = lagMonitor();
      const t2 = Date.now();
      const rtt = [];
      const kick = (async () => { try { await ctx.exec(`(async function () { await window.desktop.app.audit('comnet'); return 'done'; })()`); } catch (e) { /* 记 */ } })();
      let done = false; kick.then(() => { done = true; });
      for (let i = 0; i < 200 && !done; i++) {
        const s = Date.now();
        try { await ctx.exec('1+1'); } catch (e) { /* 超时也记 */ }
        rtt.push(Date.now() - s);
        await sleep(40);
      }
      await kick;
      const asyncWall = Date.now() - t2;
      const l2 = await m2.stop();
      note('A4', { sync: { wallMs: syncWall, mainMaxGapMs: l1.max }, async: { wallMs: asyncWall, mainMaxGapMs: l2.max, evalMaxRttMs: Math.max.apply(null, rtt) } });
      return { ok: true, text: 'A4 同一份 CLI（orphans+mentions）：同步版墙钟 ' + syncWall + 'ms / **主进程最大阻塞 '
        + l1.max + 'ms** ⟂ 异步版墙钟 ' + asyncWall + 'ms / **主进程最大阻塞 ' + l2.max
        + 'ms** / 期间界面 eval 最大往返 ' + Math.max.apply(null, rtt) + 'ms' };
    }
  }
];
