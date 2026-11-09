/* ============================================================
 * scripts/smoke/61-绘图能力.js —— 冒烟分域 61：桥接四修 + 图表块 + 公式（真帧）
 * ------------------------------------------------------------
 * 这一批改的是"内核会画、桥接层丢了"的四条，以及两条新能力（图表块 / KaTeX）。
 * 判据都在**真页面**上量，不读实现自报：
 *
 *  甲 四修（切到**图形剖面**后读 SVG）：
 *    ① `diamond` 在 v3 条目化数据（`items[type:'qa']`）下出现 ≥1 个 —— 夹具节点 `b-qa`；
 *       判别力：桥接层把 `diamond` 判据排在 `items ⇒ row` 之后时，这个数是 0。
 *    ② 容器 `padding:20 / gap:40` 真的生效：`b-qa` 与 `b-plain` 的**纵向间隙** == 40（±1px）；
 *       判别力：桥接不搬 gap ⇒ 恒为内核缺省 8。
 *    ③ 层带 `watermark.text` 真的画出来（`text.mm-watermark` 内容 == 夹具里那个词）；
 *       判别力：桥接不搬 watermark ⇒ 0 条。
 *    ④ `route:'straight'` 的边在布线档里仍是**两点一条线段**（`data-points` 两个点、`data-route="straight"`）；
 *       判别力：正交性保险不跳过 straight ⇒ 3 个点（被拆成 L 形）。
 *
 *  乙 图表块（**树形剖面**）：`jmnode[b-chart]` 里有 `<svg data-chart="bar">`、3 根柱、没有
 *     `data-embed-error`，且块根 `data-mm-chart="rendered"`。
 *
 *  丙 公式（**树形剖面**）：打开 `b-math` 的详情框 ⇒ 出现 `.katex`、`MM.mdMathStats().formulas ≥ 1`、
 *     没有降级条；再做一次**负对照**（没有 `$` 的文本不触发加载）。
 *
 * 夹具自带（`zz-smoke-61-draw`），自己写、自己开、出口交还并删除；只读断言，不改盘上数据。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../../src/data-store.js');
const { renderDetail } = require('../../src/item-model.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FIXTURE = 'zz-smoke-61-draw';

function sandboxRoot() {
  const dir = process.env.AI_MINDMAP_PROJECTS_DIR;
  if (!dir) throw new Error('域 61 需要 AI_MINDMAP_PROJECTS_DIR（应由 --smoke 注入）');
  if (!/smoke/.test(dir)) throw new Error('域 61 的 projects 目录不像沙箱（' + dir + '）⇒ 拒绝');
  return dir;
}

/** 问答条目的 detail 必须**逐字节等于** renderDetail(items)（v3 契约）；直接借产品实现，不手拼 HTML。 */
function qaItems() {
  return [{ id: 'i1', type: 'qa', qa: { q: '这是待判断的问题吗？', a: '是。', at: '2026-11-05T00:00:00.000Z' } }];
}

function fixtureData() {
  const items = qaItems();
  return {
    meta: { name: FIXTURE, author: '', version: '0.0.0', formatVersion: 3 },
    format: 'node_tree',
    data: {
      id: 'root', topic: '根', expanded: true,
      children: [
        { id: 'b-qa', topic: '问答', items: items, detail: renderDetail(items), children: [] },
        { id: 'b-plain', topic: '普通', children: [] },
        { id: 'b-chart', topic: '图表', embed: {
          kind: 'chart', chart: 'bar', title: '示例', w: 360, h: 240,
          data: [{ label: 'A', value: 32 }, { label: 'B', value: 58 }, { label: 'C', value: 41 }]
        }, children: [] },
        { id: 'b-math', topic: '公式', detail: '<p>勾股定理：$a^2+b^2=c^2$。</p>', children: [] }
      ]
    },
    /* 图形剖面读的那一份（桥接层 `diagramPickStoredParts`）：容器 / 层带 / 直连边都从这里来 */
    graph: {
      direction: 'LR',
      containers: [{
        id: 'c1', label: '一个组', rect: [0, 0, 420, 320], layout: 'stack',
        children: ['b-qa', 'b-plain'], padding: 20, gap: 40
      }],
      /* 层带刻意比"节点+容器"的包围盒大一圈（±160）：水印要放在**留白**里，
       * 层带若刚好贴着内容，内核会正确地拒绝"把水印叠在框上"（E_WATERMARK_NO_ROOM）——
       * 判据要测的是"桥接把 watermark 搬进去了、内核画出来了"，不是"内核会不会拒绝坏版式"。 */
      layers: [{ rect: [-160, -160, 1200, 900], label: '层 A', watermark: { text: '水印-61', rotate: -90, opacity: 0.2 } }],
      edges: [{ id: 's1', from: { node: 'b-plain' }, to: { node: 'b-qa' }, route: 'straight' }]
    }
  };
}

function writeFixture() {
  const dir = path.join(sandboxRoot(), FIXTURE);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  writeFileAtomic(path.join(dir, FIXTURE + '.json'), JSON.stringify(fixtureData(), null, 2) + '\n');
  return path.join(dir, FIXTURE + '.json');
}
function removeFixture() {
  try {
    fs.rmSync(path.join(sandboxRoot(), FIXTURE), { recursive: true, force: true });
    return !fs.existsSync(path.join(sandboxRoot(), FIXTURE));
  } catch (e) { return false; }
}

let ENTRY_PROJECT = '';
const CUR = '(function () { var s = window.MMApp.getState(); return (s && s.project && s.project.name) || ""; })()';
const confirmStub = '(function () { if (window.MMApp && window.MMApp.setConfirmStub) window.MMApp.setConfirmStub(function () { return true; }); return 1; })()';

async function ensureOpen(ctx) {
  const cur = String((await ctx.exec(CUR)) || '').trim();
  if (!ENTRY_PROJECT) ENTRY_PROJECT = cur;
  if (cur === FIXTURE) return { ok: true, text: '已在夹具' };
  if (!fs.existsSync(path.join(sandboxRoot(), FIXTURE, FIXTURE + '.json'))) writeFixture();
  await ctx.exec(confirmStub);
  await ctx.exec('window.MMApp.openProject(' + JSON.stringify(FIXTURE) + ')');
  for (let i = 0; i < 40; i++) {
    if (String((await ctx.exec(CUR)) || '').trim() === FIXTURE) return { ok: true, text: '已打开夹具' };
    await sleep(100);
  }
  return { ok: false, text: '打不开夹具' };
}

async function handBack(ctx) {
  const target = [ENTRY_PROJECT, 'comnet'].filter((n) => n && fs.existsSync(path.join(sandboxRoot(), n)))[0] || '';
  if (!target) return { ok: false, text: '未交还（沙箱里没有可交还的项目）' };
  try {
    await ctx.exec(confirmStub);
    await ctx.exec('window.MMApp.openProject(' + JSON.stringify(target) + ')');
    for (let i = 0; i < 30; i++) {
      if (String((await ctx.exec(CUR)) || '').trim() === target) return { ok: true, text: target + '（已交还）' };
      await sleep(100);
    }
    return { ok: false, text: target + '（交还失败：3s 后仍不是它）' };
  } catch (e) { return { ok: false, text: target + '（交还抛错：' + ((e && e.message) || e) + '）' }; }
}

const profileNow = (ctx) => ctx.exec('window.MMApp.capProfile()');
const setProfile = (ctx, p) => ctx.exec('(function () { try { return window.MMApp.setCapProfile(' + JSON.stringify(p) + '); } catch (e) { return String(e && e.message || e); } })()');

/** 切到图形剖面并等 SVG 出几何 */
async function toGraphProfile(ctx) {
  const r = await setProfile(ctx, 'complex');
  if (String(r).indexOf('E_') === 0) return { ok: false, text: '切剖面失败：' + r };
  for (let i = 0; i < 40; i++) {
    const n = Number(await ctx.exec('document.querySelectorAll(\'svg[data-mm="diagram"] g[data-node]\').length') || 0);
    if (n > 0) return { ok: true, text: '图形剖面已就绪（' + n + ' 个节点）' };
    await sleep(100);
  }
  return { ok: false, text: '切到图形剖面后 4s 内没有 g[data-node] ｜ ' + String(await graphFailDiag(ctx)) };
}

/** 失败诊断：把页面自己说的话带出来（状态栏 / active 读数 / svg 数），
 *  否则只看到"没有 g[data-node]"，分不清"没切过去"还是"切了但渲染失败退回树"。 */
function graphFailDiag(ctx) {
  return ctx.exec(`(function () {
    var st = document.getElementById('status-text');
    var host = document.getElementById('diagram-host');
    return JSON.stringify({
      status: st ? (st.textContent || '').slice(0, 200) : '',
      active: !!(window.MM && window.MM.diagramActive && window.MM.diagramActive()),
      hostHidden: !host || host.hasAttribute('hidden'),
      hostEmpty: !host || host.innerHTML === '',
      svg: document.querySelectorAll('svg[data-mm="diagram"]').length,
      profile: window.MMApp ? window.MMApp.capProfile() : ''
    });
  })()`);
}

/** 落一张**本批自己的**真帧证据（不占用别的批次 `04-…/shots/`；截图目录 = 本卡工作区）。
 *  `ctx.input.capture()` 在**主进程**侧拿 NativeImage ⇒ 这里直接写盘，不经过 `ctx.input.shot`
 *  （那个固定落别人的 shots/，会把本批证据混进别的批次）。返回写进断言文本的读数。 */
async function snap(ctx, name) {
  const fs = require('fs');
  const path = require('path');
  const dir = path.join(__dirname, '..', '..', '.review', '20261105-绘图能力', 'shots');
  fs.mkdirSync(dir, { recursive: true });
  /* 离屏窗口（show:false）的合成器**比 DOM 慢一拍**：实测"后一步的截图里出现前一步的画面"。
   * 截前等一拍再截（1.2s；rAF 在隐藏窗口被节流到 ~0.5fps，不能用 settle 的两帧）。 */
  await sleep(3000);
  const img = await ctx.input.capture();
  const png = img.toPNG();
  const file = path.join(dir, name);
  fs.writeFileSync(file, png);
  const size = img.getSize ? img.getSize() : { width: 0, height: 0 };
  return { file: path.relative(path.join(__dirname, '..', '..'), file), bytes: png.length,
    width: size.width, height: size.height };
}

/** 清场：关掉所有浮动详情框 + 收掉持久错误条（跨域会残留上一个域的框与报错，截图要干净）。
 *  `closeAllFloatDetail` 是产品的唯一收口（`closeFdBox` 只认 box 对象，残留的孤儿框关不掉）。 */
async function closeBoxes(ctx) {
  try {
    await ctx.exec('(function () { if (!window.MM) return 0;'
      + ' if (window.MM.closeAllFloatDetail) window.MM.closeAllFloatDetail();'
      + ' if (window.MM.hideErrToast) window.MM.hideErrToast();'
      + ' if (window.MM.setStatus) window.MM.setStatus("");'
      + ' return 1; })()');
    await sleep(400);
  } catch (e) { /* 关不掉不影响判据 */ }
}

/** 在 SVG 里按节点**标题文字**找它的分组（id 是桥接层现编的 n000…，标题才是夹具能控制的那一半） */
function nodeGroupByText(title) {  return `(function () {
    var svg = document.querySelector('svg[data-mm="diagram"]');
    if (!svg) return null;
    var gs = svg.querySelectorAll('g[data-node]');
    for (var i = 0; i < gs.length; i++) {
      var t = gs[i].querySelector('text');
      if (t && (t.textContent || '').indexOf(${JSON.stringify(title)}) >= 0) return gs[i];
    }
    return null;
  })()`;
}

const assertions = [
  {
    name: '① diamond：v3 条目化数据（items[type:qa]）在图形剖面里画成菱形（≥1 个 polygon 形状）',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      await closeBoxes(ctx);                        // 跨域残留的详情框会遮住画布（也会进截图）
      const g = await toGraphProfile(ctx);
      if (!g.ok) return g;
      const r = await ctx.exec(`(function () {
        var svg = document.querySelector('svg[data-mm="diagram"]');
        if (!svg) return JSON.stringify({ svg: false });
        var el = ${nodeGroupByText('问答')};
        return JSON.stringify({
          svg: true,
          found: !!el,
          shape: el ? (el.getAttribute('data-shape') || '') : '',
          diamonds: svg.querySelectorAll('g[data-node][data-shape="diamond"]').length
        });
      })()`);
      const d = JSON.parse(String(r));
      const ok = d.svg && d.found && d.shape === 'diamond' && d.diamonds >= 1;
      return { ok, text: '夹具节点 b-qa 的形状=' + d.shape + '；全图 diamond 数=' + d.diamonds
        + '（旧实现：items 先判 row ⇒ 这里是 0）' };
    }
  },
  {
    name: '② 容器 padding/gap：stack 容器里两个子节点的纵向间隙 == 声明的 40（±1px）',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      const g = await toGraphProfile(ctx);
      if (!g.ok) return g;
      const r = await ctx.exec(`(function () {
        var a = ${nodeGroupByText('问答')}, b = ${nodeGroupByText('普通')};
        if (!a || !b) return JSON.stringify({ found: false });
        var ra = { y: +a.getAttribute('data-y'), h: +a.getAttribute('data-h') };
        var rb = { y: +b.getAttribute('data-y'), h: +b.getAttribute('data-h') };
        /* 容器 stack 按 children 顺序排：b-qa 在上、b-plain 在下 ⇒ 间隙 = 下一个的 y − 上一个的底 */
        var gap = Math.round((rb.y - (ra.y + ra.h)) * 100) / 100;
        return JSON.stringify({ found: true, gap: gap });
      })()`);
      const d = JSON.parse(String(r));
      const ok = d.found && Math.abs(d.gap - 40) <= 1;
      return { ok, text: '两子节点纵向间隙=' + d.gap + 'px（声明 40；旧实现恒 8）' };
    }
  },
  {
    name: '③ 层带 watermark：`text.mm-watermark` 的内容 == 夹具里的词，且 opacity < 1',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      const g = await toGraphProfile(ctx);
      if (!g.ok) return g;
      const r = await ctx.exec(`(function () {
        var svg = document.querySelector('svg[data-mm="diagram"]');
        var w = svg ? svg.querySelectorAll('text.mm-watermark') : [];
        var hit = null;
        for (var i = 0; i < w.length; i++) if ((w[i].textContent || '').indexOf('水印-61') >= 0) hit = w[i];
        return JSON.stringify({ count: w.length, hit: !!hit,
          opacity: hit ? (hit.getAttribute('fill-opacity') || '') : '' });
      })()`);
      const d = JSON.parse(String(r));
      const ok = d.hit && Number(d.opacity) < 1;
      return { ok, text: '水印条数=' + d.count + '；命中=' + d.hit + '；opacity=' + d.opacity
        + '（旧实现：桥接不搬 watermark ⇒ 0 条）' };
    }
  },
  {
    name: '④ route:straight：布线档里仍是两点一条线段（data-points 两个点、data-route=straight）',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      const g = await toGraphProfile(ctx);
      if (!g.ok) return g;
      const r = await ctx.exec(`(function () {
        var svg = document.querySelector('svg[data-mm="diagram"]');
        var gs = svg ? svg.querySelectorAll('g[data-edge]') : [];
        for (var i = 0; i < gs.length; i++) {
          if (gs[i].getAttribute('data-route') === 'straight') {
            var pts = (gs[i].getAttribute('data-points') || '').trim().split(/\\s+/).filter(Boolean);
            return JSON.stringify({ found: true, points: pts.length });
          }
        }
        return JSON.stringify({ found: false });
      })()`);
      const d = JSON.parse(String(r));
      const ok = d.found && d.points === 2;
      /* 缩一档再居中：`diagramCenter` 只平移不缩放（zoom 缺省 1），5 个节点的图在 ~730px 画布上会左右裁掉。
       * 连缩 3 档（≈0.66×）后居中，截图才装得下菱形/容器/水印。 */
      await ctx.exec('(function () { if (!window.MM) return 0;'
        + ' if (window.MM.diagramZoomBy) { window.MM.diagramZoomBy(-1); window.MM.diagramZoomBy(-1); window.MM.diagramZoomBy(-1); }'
        + ' if (window.MM.diagramCenter) window.MM.diagramCenter(); return 1; })()');
      const shot = await snap(ctx, '61-a-graph.png');
      return { ok, text: 'straight 边点数=' + (d.points || 0)
        + '（旧实现被正交性保险拆成 3 点，而 data-route 仍写 straight）｜截图=' + shot.file + ' ' + shot.width + '×' + shot.height };
    }
  },
  {
    name: '⑤ 图表块：树形剖面里 bar 图真的画出来（svg[data-chart=bar] + 3 根柱 + 无失败态）',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      await setProfile(ctx, 'mindmap');            // 块挂在 jmnode 上 ⇒ 必须在树形剖面
      await closeBoxes(ctx);                       // 详情框会盖住块（截图要干净）
      let d = null;
      for (let i = 0; i < 30; i++) {
        const raw = await ctx.exec(`(function () {
          var host = document.querySelector('jmnode[nodeid="b-chart"]');
          var blk = host ? host.querySelector('.mm-embed-block') : null;
          var svg = blk ? blk.querySelector('svg[data-chart]') : null;
          return JSON.stringify({
            host: !!host, block: !!blk, svg: !!svg,
            chart: svg ? svg.getAttribute('data-chart') : '',
            bars: svg ? svg.querySelectorAll('[data-bar]').length : 0,
            phase: blk ? (blk.getAttribute('data-mm-chart') || '') : '',
            err: blk ? (blk.getAttribute('data-embed-error') || '') : ''
          });
        })()`);
        d = JSON.parse(String(raw));
        if (d.svg) break;
        await sleep(150);
      }
      const ok = d && d.svg && d.chart === 'bar' && d.bars === 3 && !d.err && d.phase === 'rendered';
      /* 把视口对到图表节点上（否则块可能停在屏幕外，截出来的"证据"里没有它） */
      await ctx.exec('(function () { if (window.MM && window.MM.resetView) window.MM.resetView(); })()');
      const shot = await snap(ctx, '61-b-chart.png');
      return { ok, text: `chart=${d && d.chart} 柱数=${d && d.bars} 相位=${d && d.phase} 失败态=${(d && d.err) || '无'}`
        + ' ｜截图=' + shot.file + ' ' + shot.width + '×' + shot.height };
    }
  },
  {
    name: '⑥ 公式（KaTeX）：详情框里 $…$ 渲染成 .katex、读数 formulas ≥ 1、无降级条',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      await setProfile(ctx, 'mindmap');
      await closeBoxes(ctx);                       // 关掉上一个断言可能残留的框，再开 b-math 的
      const neg = await ctx.exec('window.MM.mdHasMath("这一行没有公式")');
      const pos = await ctx.exec('window.MM.mdHasMath("勾股定理 $a^2+b^2=c^2$")');
      /* 先把视口对到公式节点上，再开详情框（反了的话框可能停在节点旧位置，截出来框在屏幕外） */
      await ctx.exec('(function () { if (window.MM && window.MM.resetView) window.MM.resetView(); })()');
      const opened = await ctx.exec(`(function () {
        var jm = window.MM.getState().jm;
        var n = window.MM.adapter.getNode(jm, 'b-math');
        if (!n) return 'no-node';
        window.MM.showDetail(n);
        return 'ok';
      })()`);
      if (String(opened) !== 'ok') return { ok: false, text: '打不开 b-math 详情框：' + opened };
      let d = null;
      for (let i = 0; i < 60; i++) {
        const raw = await ctx.exec(`(function () {
          var dc = document.querySelector('.fd-detail-content');
          var st = window.MM.mdMathStats ? window.MM.mdMathStats() : {};
          return JSON.stringify({
            dc: !!dc,
            katex: dc ? dc.querySelectorAll('.katex').length : 0,
            fail: dc ? dc.querySelectorAll('.fd-math-fail').length : 0,
            formulas: st.formulas || 0,
            loader: st.loaderSrc || ''
          });
        })()`);
        d = JSON.parse(String(raw));
        if (d.katex > 0) break;
        await sleep(150);
      }
      const ok = d && d.katex >= 1 && d.formulas >= 1 && d.fail === 0 && neg === false && pos === true;
      const shot = await snap(ctx, '61-c-math.png');
      return { ok, text: `katex 数=${d && d.katex} 累计公式=${d && d.formulas} 降级条=${d && d.fail} 加载=${d && d.loader}`
        + `；负对照（无 \$）=${neg}，正对照=${pos} ｜截图=` + shot.file + ' ' + shot.width + '×' + shot.height };
    }
  }
];

/* 出口：交还项目 + 关详情框 + 删夹具 */
const _last = assertions[assertions.length - 1];
assertions[assertions.length - 1] = {
  name: _last.name,
  run: async (ctx) => {
    const r = await _last.run(ctx);
    try { await ctx.exec('(function(){ if (window.MM && window.MM.fdBoxes) window.MM.fdBoxes().forEach(function(b){ if (window.MM.closeFdBox) window.MM.closeFdBox(b); }); })()'); } catch (e) { /* 关不掉不影响判据 */ }
    const hb = await handBack(ctx);
    const gone = removeFixture();
    return { ok: !!r.ok && hb.ok && gone, text: r.text + ' ｜交还=' + hb.text + ' ｜夹具已删=' + gone };
  }
};

assertions.fixture = { name: FIXTURE, nodes: 4, asserts: assertions.length, data: fixtureData };

module.exports = assertions;
