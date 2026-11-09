/* ============================================================
 * scripts/smoke/65-device-box.js —— 「设备框（一框三行两列）」+ 多文字槽 + **块参与布局**
 * ------------------------------------------------------------
 * 老板 2026-11-06（卡 `tmw4la6jz` 第 1 格）：图上要能画**真实设备的框**（一框三行两列）与对齐的表格。
 * 这一批落了三样（每样都有它自己的坏法，所以每条断言只盯一个坏法）：
 *   ① **框本身**：分层块 3 层 × 每层 2 条（= 三行两列），条目能带**多文字槽**（格子里几行小字）。
 *      坏法 = "数据里有、画面上没有"（渲染层没画 slots）或"列数不对"（一行 2 条排成 1 条）。
 *   ② **块参与布局**（本批的主目标，也是老板看到"框把邻居压住"的根因）：
 *      块的渲染尺寸要写成**宿主的足迹**（`min-width/min-height` + 库的缓存尺寸）并重排一次。
 *      坏法 = "块 232 高、节点还是 38 高" ⇒ 邻居照旧被压；判据必须量**真帧里两个节点的矩形**。
 *   ③ **删块要撤回足迹**：坏法 = 删了块节点还是"块那么大"（静默的永态，邻居永远回不到原位）。
 *   ④ **落盘往返**：`slots` 与层别名 `id` 要存得下、读得回（序列化白名单最容易把它们丢掉，
 *      而这种坏法**只有重开才现形**）。
 *
 * 夹具：`zz-smoke-66-device-box`（根 + 3 个兄弟节点；n1 带设备框，n2/n3 是普通节点用来量邻居位置）。
 * 纪律同 60/62/64/65：缺沙箱目录 ⇒ 抛；出口先交还再删；读数带 `gone`。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../../src/data-store.js');
const WAIT = require('./_wait.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (v) => { const s = JSON.stringify(v); return s === undefined ? String(v) : s; };

const FIXTURE = 'zz-smoke-66-device-box';
const BOX_W = 360;
const BOX_H = 260;                 // 3 层 × (主标签 + 2 行小字)：内容高 ≈ 208 + 边框，给 260 留余量

/** 三行两列 + 每格两行小字（= 老板要的"一框三行两列"最实的样子） */
function deviceLayers() {
  return [
    { id: 'l-device', title: '设备', items: [
      { label: 'SW-01', slots: ['华为 S5720', '48 口'] },
      { label: 'SW-02', slots: ['华为 S6720', '24 口'] }
    ] },
    { id: 'l-port', title: '端口', items: [
      { label: 'GE0/0/1', slots: ['10.0.0.1', 'trunk'] },
      { label: 'GE0/0/2', slots: ['10.0.0.2', 'access'] }
    ] },
    { id: 'l-role', title: '角色', items: [
      { label: '接入层', slots: ['VLAN 10', 'STP 根'] },
      { label: '汇聚层', slots: ['VLAN 20', 'STP 备'] }
    ] }
  ];
}

function fixtureData() {
  return {
    meta: { name: FIXTURE, author: '', version: '0.0.0', formatVersion: 2 },
    format: 'node_tree',
    data: {
      id: 'root', topic: '根', expanded: true,
      children: [
        { id: 'n1', topic: '设备框', embed: { kind: 'layered', w: BOX_W, h: BOX_H, layers: deviceLayers() } },
        { id: 'n2', topic: '邻居甲', children: [] },
        { id: 'n3', topic: '邻居乙', children: [] }
      ]
    }
  };
}

function sandboxRoot() {
  const dir = process.env.AI_MINDMAP_PROJECTS_DIR;
  if (!dir) throw new Error('域 66 需要 AI_MINDMAP_PROJECTS_DIR（应由 --smoke 注入）；没有就拒绝跑');
  if (!/smoke/.test(dir)) throw new Error('域 66 的 projects 目录不像沙箱（' + dir + '）⇒ 拒绝');
  return dir;
}
const fixtureFile = () => path.join(sandboxRoot(), FIXTURE, FIXTURE + '.json');

function writeFixture() {
  const dir = path.join(sandboxRoot(), FIXTURE);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  writeFileAtomic(fixtureFile(), JSON.stringify(fixtureData(), null, 2));
  return fixtureFile();
}
function removeFixture() {
  try {
    fs.rmSync(path.join(sandboxRoot(), FIXTURE), { recursive: true, force: true });
    return !fs.existsSync(path.join(sandboxRoot(), FIXTURE));
  } catch (e) { return false; }
}

let ENTRY_PROJECT = '';
const CUR_PROJECT_JS = '(function () { var s = window.MMApp.getState(); return (s && s.project && s.project.name) || ""; })()';
const CONFIRM_STUB = '(function () { if (window.MMApp && window.MMApp.setConfirmStub) window.MMApp.setConfirmStub(function () { return true; }); return 1; })()';

async function ensureOpen(ctx) {
  const cur = String((await ctx.exec(CUR_PROJECT_JS)) || '').trim();
  if (!ENTRY_PROJECT) ENTRY_PROJECT = cur;
  if (cur === FIXTURE) return { ok: true, text: '已在夹具' };
  if (!fs.existsSync(fixtureFile())) writeFixture();
  await ctx.exec(CONFIRM_STUB);
  await ctx.exec('window.MMApp.openProject(' + JSON.stringify(FIXTURE) + ')');
  for (let i = 0; i < 40; i++) {
    if (String((await ctx.exec(CUR_PROJECT_JS)) || '').trim() === FIXTURE) return { ok: true, text: '已打开夹具' };
    await sleep(100);
  }
  return { ok: false, text: '打不开夹具' };
}

async function handBack(ctx) {
  const target = [ENTRY_PROJECT, 'comnet'].filter((n) => n && fs.existsSync(path.join(sandboxRoot(), n)))[0] || '';
  if (!target) return { ok: false, text: '未交还（沙箱里没有可交还的项目）' };
  try {
    await ctx.exec(CONFIRM_STUB);
    await ctx.exec('window.MMApp.openProject(' + JSON.stringify(target) + ')');
    for (let i = 0; i < 30; i++) {
      if (String((await ctx.exec(CUR_PROJECT_JS)) || '').trim() === target) return { ok: true, text: target + '（已交还）' };
      await sleep(100);
    }
    return { ok: false, text: target + '（交还失败）' };
  } catch (e) { return { ok: false, text: target + '（交还抛错：' + ((e && e.message) || e) + '）' }; }
}

/** 真帧读数：设备框的层/条目/小字 + 两个邻居与它自己的矩形（**布局是否让位**全靠这几格） */
const STATE_JS = `(function () {
  function rect(sel) {
    var el = document.querySelector(sel);
    if (!el) return null;
    var r = el.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left),
             right: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height),
             cy: Math.round(r.top + r.height / 2) };
  }
  var host = document.querySelector('jmnode[nodeid="n1"]');
  var block = host ? host.querySelector('.mm-embed-block') : null;
  var svg = block ? block.querySelector('svg[data-role="embed-layered"]') : null;
  var layers = svg ? svg.querySelectorAll('g[data-layer-index]') : [];
  var slots = svg ? svg.querySelectorAll('text[data-role="embed-item-slot"]') : [];
  var labels = svg ? svg.querySelectorAll('text[data-role="embed-item-label"]') : [];
  var layerIds = [];
  for (var i = 0; i < layers.length; i++) layerIds.push(layers[i].getAttribute('data-layer-id') || '');
  var slotTexts = [];
  for (var j = 0; j < slots.length; j++) slotTexts.push(String(slots[j].textContent || ''));
  var st = (window.MM && MM.embedStats) ? MM.embedStats() : null;
  return JSON.stringify({
    ok: true,
    hasBlock: !!block,
    layers: layers.length,
    layerItems: (function () { var a = []; for (var k = 0; k < layers.length; k++) a.push(Number(layers[k].getAttribute('data-layer-items')) || 0); return a; })(),
    layerIds: layerIds,
    labels: labels.length,
    slots: slots.length,
    slotTexts: slotTexts.slice(0, 4),
    n1: rect('jmnode[nodeid="n1"]'),
    n2: rect('jmnode[nodeid="n2"]'),
    n3: rect('jmnode[nodeid="n3"]'),
    footprint: (st && st.footprint) || null,
    layout: (window.MM && MM.embedLayoutState) ? MM.embedLayoutState() : null
  });
})()`;

const SET_EMBED_JS = (embed) => '(function () { return JSON.stringify(window.MM.setNodeEmbed("n1", '
  + (embed === null ? 'null' : JSON.stringify(embed)) + ')); })()';

const assertions = [
  {
    name: '①设备框画出来：3 层 × 每层 2 条（三行两列），每格两行小字都在',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      await ctx.exec('(function () { if (window.MM.resetView) window.MM.resetView(); return 1; })()');
      await WAIT.frames(ctx, { delayMs: 320 });
      const st = JSON.parse(await ctx.exec(STATE_JS));
      const bad = [];
      if (!st.hasBlock) bad.push('n1 身上没有块元素');
      if (st.layers !== 3) bad.push('层数=' + st.layers + '（须 3）');
      if (J(st.layerItems) !== J([2, 2, 2])) bad.push('每层的条目数=' + J(st.layerItems) + '（须 [2,2,2] ⇒ 三行两列）');
      if (st.labels !== 6) bad.push('主标签数=' + st.labels + '（须 6 = 3×2）');
      if (st.slots !== 12) bad.push('小字行数=' + st.slots + '（须 12 = 3×2×2）');
      if (st.slotTexts.indexOf('华为 S5720') < 0) bad.push('小字内容没画出来：' + J(st.slotTexts));
      return {
        ok: bad.length === 0,
        text: '层=' + st.layers + ' 每层条目=' + J(st.layerItems) + ' 主标签=' + st.labels
          + ' 小字=' + st.slots + ' ｜别名=' + J(st.layerIds)
          + (bad.length ? ' ⇒ ' + bad.join('；') : '')
      };
    }
  },
  {
    name: '②块参与布局：宿主被撑到块那么大、邻居**让位**（不再被 3.8× 的框压住）',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      await WAIT.frames(ctx, { delayMs: 200 });
      const st = JSON.parse(await ctx.exec(STATE_JS));
      const bad = [];
      const n1 = st.n1, n2 = st.n2;
      if (!n1 || !n2) return { ok: false, text: '量不到 n1/n2 的矩形：' + J({ n1: n1, n2: n2 }) };
      /* 宿主盒要装得下块（块 260 高 + 呼吸位 24）；只按文字算的话这里会是 ~38 */
      if (n1.h < BOX_H) bad.push('n1 宿主高=' + n1.h + '（须 ≥ 块高 ' + BOX_H + '；38 就是"块没参与布局"）');
      /* 邻居真的让开了：n2 的顶不能在 n1 的底之上（否则就是被压住） */
      if (n2.top < n1.bottom - 1) bad.push('n2 顶=' + n2.top + ' < n1 底=' + n1.bottom + '（邻居被压住了）');
      /* 中心距要跟着块走：旧行为**恒 58**（节点高 38 + vspace 20）；块参与布局后它涨到
       * "两节点半高之和 + vspace" 那一档（272/2 + 38/2 + 20 = 175）。
       * ⚠️ 别拿「≥ 块高」当判据：中心距天然比块高小（两节点各出一半），第一版就栽在这个错口径上。 */
      const gap = n2.cy - n1.cy;
      if (gap <= 100) bad.push('n1→n2 中心距=' + gap + '（须 > 100；58 = 仍按文字高排，块没参与布局）');
      /* 足迹记账与重排次数（不是"看着像排过了"） */
      if (!st.footprint || !(st.footprint.blocks >= 1)) bad.push('embedStats().footprint 缺失：' + J(st.footprint));
      if (!st.layout || !(st.layout.count >= 1)) bad.push('重排出口一次都没走：' + J(st.layout));
      return {
        ok: bad.length === 0,
        text: 'n1 高=' + n1.h + ' 底=' + n1.bottom + ' ｜n2 顶=' + n2.top + ' 中心距=' + gap
          + ' ｜足迹=' + J(st.footprint) + ' ｜重排=' + J(st.layout)
          + (bad.length ? ' ⇒ ' + bad.join('；') : '')
      };
    }
  },
  {
    name: '③删掉块 ⇒ 足迹撤回（节点回到文字大小、邻居回原位）',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      await WAIT.frames(ctx, { delayMs: 200 });
      const before = JSON.parse(await ctx.exec(STATE_JS));
      if (!before.hasBlock) return { ok: false, text: '前置不成立：n1 本来就没有块' };
      const embed = JSON.parse(await ctx.exec('JSON.stringify((window.MM.getState ? 0 : 0) || 0)')) && null;  // 占位，下面直接读节点
      const savedRaw = await ctx.exec('(function () { var st = MMApp.getState(); var jm = st.jm;'
        + ' var n = MM.adapter.getNode(jm, "n1"); return JSON.stringify((n && n.data && n.data.embed) || null); })()');
      const setRes = JSON.parse(await ctx.exec(SET_EMBED_JS(null)));
      await WAIT.frames(ctx, { delayMs: 300 });
      const after = JSON.parse(await ctx.exec(STATE_JS));
      const bad = [];
      if (after.hasBlock) bad.push('删块之后 n1 身上还有块元素');
      if (!(after.n1 && after.n1.h <= 60)) bad.push('删块后宿主高=' + J(after.n1 && after.n1.h) + '（须回到文字大小 ≤60）');
      const gapBack = (after.n2 && after.n1) ? (after.n2.cy - after.n1.cy) : -1;
      if (!(gapBack > 0 && gapBack < BOX_H)) bad.push('删块后中心距=' + gapBack + '（须回落到 < 块高 ' + BOX_H + '）');
      if (setRes && setRes.ok === false) bad.push('setNodeEmbed(null) 失败：' + J(setRes.reason));
      /* 复原（后面两条断言还要用这个框）——复原也走同一个入口，顺带证明它能再加回来 */
      if (savedRaw && savedRaw !== 'null') {
        const back = JSON.parse(await ctx.exec(SET_EMBED_JS(JSON.parse(savedRaw))));
        await WAIT.frames(ctx, { delayMs: 300 });
        if (back && back.ok === false) bad.push('复原块失败：' + J(back.reason));
      }
      return {
        ok: bad.length === 0,
        text: '删块前 n1 高=' + (before.n1 && before.n1.h) + ' → 删后 ' + (after.n1 && after.n1.h)
          + ' ｜中心距 ' + (before.n2.cy - before.n1.cy) + ' → ' + gapBack
          + (bad.length ? ' ⇒ ' + bad.join('；') : '')
      };
    }
  },
  {
    name: '④落盘往返：slots 与层别名存得下、重开还在（序列化白名单最容易丢这两个键）',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      await WAIT.frames(ctx, { delayMs: 200 });
      const bad = [];
      await ctx.exec('(async function () { try { await window.MMApp.save(); } catch (e) {} return 1; })()');
      await WAIT.frames(ctx, { delayMs: 250 });

      let disk = null;
      try { disk = JSON.parse(fs.readFileSync(fixtureFile(), 'utf8')); } catch (e) { disk = null; }
      const layers = (disk && disk.data && disk.data.children || []).filter((c) => c.id === 'n1')[0];
      const ls = (layers && layers.embed && layers.embed.layers) || [];
      const ids = ls.map((L) => L.id || '');
      const slotsOnDisk = ls.reduce((n, L) => n + (L.items || []).reduce((m, it) => m + ((it.slots || []).length), 0), 0);
      if (ids.join(',') !== 'l-device,l-port,l-role') bad.push('盘上的层别名=' + J(ids));
      if (slotsOnDisk !== 12) bad.push('盘上的小字行数=' + slotsOnDisk + '（须 12）');

      /* 真重开：换项目再回来 */
      await ctx.exec(CONFIRM_STUB);
      await ctx.exec('window.MMApp.openProject("comnet")');
      await sleep(400);
      await ctx.exec(CONFIRM_STUB);
      await ctx.exec('window.MMApp.openProject(' + JSON.stringify(FIXTURE) + ')');
      for (let i = 0; i < 40; i++) {
        if (String((await ctx.exec(CUR_PROJECT_JS)) || '').trim() === FIXTURE) break;
        await sleep(100);
      }
      await WAIT.frames(ctx, { delayMs: 400 });
      const st = JSON.parse(await ctx.exec(STATE_JS));
      if (st.slots !== 12) bad.push('重开后小字行数=' + st.slots + '（须 12）');
      if (J(st.layerIds) !== J(['l-device', 'l-port', 'l-role'])) bad.push('重开后的层别名=' + J(st.layerIds));
      const gap2 = (st.n2 && st.n1) ? (st.n2.cy - st.n1.cy) : -1;
      if (!(gap2 > 100)) bad.push('重开后邻居又贴回去了（中心距=' + gap2 + '；58 = 足迹没跟着重开恢复）');
      return {
        ok: bad.length === 0,
        text: '盘上别名=' + J(ids) + ' 小字=' + slotsOnDisk
          + ' ｜重开后层=' + st.layers + ' 小字=' + st.slots + ' 别名=' + J(st.layerIds)
          + (bad.length ? ' ⇒ ' + bad.join('；') : '')
      };
    }
  }
];

/* 出口收尾：末条之后交还 + 删夹具（`gone` 进断言读数） */
const _origLast = assertions[assertions.length - 1];
assertions[assertions.length - 1] = {
  name: _origLast.name,
  run: async (ctx) => {
    const r = await _origLast.run(ctx);
    const hb = await handBack(ctx);
    const gone = removeFixture();
    return { ok: !!r.ok && hb.ok && gone, text: r.text + ' ｜交还=' + hb.text + ' ｜夹具已删=' + gone };
  }
};

assertions.fixture = { name: FIXTURE, nodes: 4, asserts: assertions.length, data: fixtureData };

module.exports = assertions;
