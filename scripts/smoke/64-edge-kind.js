/* ============================================================
 * scripts/smoke/64-edge-kind.js —— 边带含义：**真帧**里画两条边、改类型、重开还在
 * ------------------------------------------------------------
 * 老板 2026-11-06（卡 `tmw4f0pv6`）：「不只支持/反驳，也可以写普通有什么关联」⇒ 类型落在
 * `graph.edges[].kind`（`support` 支持 / `refute` 反驳 / `relate` 关联 / `custom` 自定义说明）。
 *
 * 本域守的是**界面这一半真的能用**，三面串成一条链：
 *   ① **画两条边**：走菜单那条产品路径（`MM.edgeConnectNodes`，与右键"连一条边"同一套四步），
 *      真帧里必须出现 **2 条 `<path>`**（`#mm-edge-layer` 的 `data-count=2`），`edgeGraph` 里 2 条。
 *   ② **改类型**：先在一段真实线段上**发一次真的 `contextmenu`**（不是直接调函数）——
 *      证明"右键能打到那条线"（边层是 `pointer-events:none`，命中靠 `MM.edgeHitAt` 的几何距离）；
 *      然后点菜单里的「支持」⇒ 数据里 `kind` 变成 support、画面上出现「支持」两个字。
 *      第二条边用 `MM.edgeSetKind(id,'custom','…')`（**说明对话框保存时调的就是它**）⇒
 *      画面文字是「自定义说明：…」（说明与类型分开存的证据）。
 *   ③ **重开还在**：`MMApp.save()` 落盘（过 CLI 校验闸门）⇒ 从**盘上三份**读回 `kind` ⇒
 *      重新 `openProject` ⇒ 画面仍 2 条线、两段标注原样 ⇒ 再校验一次数据。
 *
 * 为什么必须有一条"重开"：`kind` 是**新增字段**，最容易的坏形态是"界面上设了、序列化时被白名单
 * 丢掉"—— 那种坏法在**当前会话**里完全看不出来（内存里还在），只有重开才现形。
 * 同理，② 一定要**真派发 contextmenu**：直接调 `MM.edgeSetKind` 会绕过命中测试，把
 * "右键根本打不到线"这个缺陷放过去（本域第一版就是这么绿的）。
 *
 * 夹具：`zz-smoke-64-edge-kind`（根 + 3 个节点，**初始没有任何边**），自建、自开、末条出口自删。
 * 纪律同 10/31/33/60/62：缺沙箱目录 ⇒ 抛；交还入口项目；`gone` 进读数。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../../src/data-store.js');
const WAIT = require('./_wait.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (v) => { const s = JSON.stringify(v); return s === undefined ? String(v) : s; };

const FIXTURE = 'zz-smoke-64-edge-kind';

function fixtureData() {
  return {
    meta: { name: FIXTURE, author: '', version: '0.0.0', formatVersion: 2 },
    format: 'node_tree',
    data: {
      id: 'root', topic: '根', expanded: true,
      children: [
        { id: 'n1', topic: '节点甲', children: [] },
        { id: 'n2', topic: '节点乙', children: [] },
        { id: 'n3', topic: '节点丙', children: [] }
      ]
    }
  };
}

function sandboxRoot() {
  const dir = process.env.AI_MINDMAP_PROJECTS_DIR;
  if (!dir) throw new Error('域 64 需要 AI_MINDMAP_PROJECTS_DIR（应由 --smoke 注入）；没有就拒绝跑');
  if (!/smoke/.test(dir)) throw new Error('域 64 的 projects 目录不像沙箱（' + dir + '）⇒ 拒绝');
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

/** 边层的读数：条数 / 每条的 id·kind·标注文字（**只读**，判据靠它） */
const EDGE_STATE_JS = '(function () {'
  + ' var layer = document.getElementById("mm-edge-layer");'
  + ' if (!layer) return JSON.stringify({ ok: false, reason: "没有 #mm-edge-layer" });'
  + ' var paths = layer.querySelectorAll("path[data-edge-id]");'
  + ' var texts = layer.querySelectorAll("text.mm-edge-label");'
  + ' var tl = [];'
  + ' for (var i = 0; i < texts.length; i++) {'
  + '   tl.push({ id: texts[i].getAttribute("data-edge-id"), kind: texts[i].getAttribute("data-edge-kind"),'
  + '     text: String(texts[i].textContent || "") });'
  + ' }'
  + ' var pl = [];'
  + ' for (var j = 0; j < paths.length; j++) {'
  + '   pl.push({ id: paths[j].getAttribute("data-edge-id"), kind: paths[j].getAttribute("data-edge-kind") });'
  + ' }'
  + ' var g = (window.MM.getEdgeGraph && window.MM.getEdgeGraph()) || {};'
  + ' var ge = (window.MM.listEdges ? window.MM.listEdges(g) : []) || [];'
  + ' return JSON.stringify({'
  + '   ok: true,'
  + '   drawn: paths.length,'
  + '   count: layer.getAttribute("data-count"),'
  + '   paths: pl, labels: tl,'
  + '   data: ge.map(function (e) { return { id: e.id, kind: e.kind === undefined ? null : e.kind,'
  + '     label: e.label === undefined ? null : e.label, from: e.from && e.from.node, to: e.to && e.to.node }; })'
  + ' }); })()';

/** 线段中点（屏幕坐标）：`getPointAtLength` 给逻辑坐标，再用 `getScreenCTM` 映射到屏幕 —— 与
 *  "真右键"用的 `clientX/Y` 同一坐标系（边层挂在带 transform 的 `<jmnodes>` 里，不能用 bbox 中心猜）。 */
const EDGE_MID_JS = (edgeId) => '(function () {'
  + ' var layer = document.getElementById("mm-edge-layer");'
  + ' var p = layer ? layer.querySelector("path[data-edge-id=\\"' + edgeId + '\\"]") : null;'
  + ' if (!p) return JSON.stringify({ ok: false, reason: "找不到那条边" });'
  + ' var len = p.getTotalLength ? p.getTotalLength() : 0;'
  + ' if (!len) return JSON.stringify({ ok: false, reason: "线长为 0" });'
  + ' var pt = p.getPointAtLength(len / 2);'
  + ' var m = p.getScreenCTM ? p.getScreenCTM() : null;'
  + ' if (!m) return JSON.stringify({ ok: false, reason: "拿不到 CTM" });'
  + ' var x = m.a * pt.x + m.c * pt.y + m.e, y = m.b * pt.x + m.d * pt.y + m.f;'
  + ' return JSON.stringify({ ok: true, x: Math.round(x), y: Math.round(y) });'
  + '})()';

/** 在屏幕上**真派发一次 contextmenu**（走产品自己的处理器 + 命中测试），并点菜单里那一条 */
async function rightClickAndPick(ctx, edgeId, itemText) {
  const mid = JSON.parse(await ctx.exec(EDGE_MID_JS(edgeId)));
  if (!mid.ok) return { ok: false, text: '取不到线段中点：' + J(mid) };
  const hit = JSON.parse(await ctx.exec('JSON.stringify(window.MM.edgeHitAt(' + mid.x + ',' + mid.y + ', 6) || null)'));
  if (!hit || !hit.id) return { ok: false, text: '几何命中没打到边（点=' + J(mid) + '）' };
  await ctx.exec(`(function () {
    var c = document.getElementById('mindmap-container') || document.body;
    c.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: ${mid.x}, clientY: ${mid.y} }));
    return 1;
  })()`);
  await WAIT.frames(ctx, { delayMs: 120 });
  const picked = await ctx.exec(`(function () {
    var m = document.getElementById('ctx-menu');
    if (!m || m.style.display === 'none') return 'no-menu';
    var items = m.querySelectorAll('.ctx-item');
    for (var i = 0; i < items.length; i++) {
      var t = String(items[i].textContent || '').replace(/^✓\\s*/, '');
      if (t === ${JSON.stringify(itemText)}) { items[i].click(); return 'clicked'; }
    }
    var names = [];
    for (var j = 0; j < items.length; j++) names.push(String(items[j].textContent || ''));
    return 'no-item:' + names.join('|');
  })()`);
  await WAIT.frames(ctx, { delayMs: 200 });
  return { ok: String(picked) === 'clicked', text: '点=' + J(mid) + ' 命中=' + hit.id + '（距离 ' + hit.dist
    + 'px） 菜单=' + String(picked), hit: hit };
}

const assertions = [
  {
    name: '①画两条边：菜单路径连两次 ⇒ 真帧 2 条 path（data-count=2）、edgeGraph 2 条',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      await WAIT.frames(ctx, { delayMs: 150 });
      const r = await ctx.exec(`(function () {
        var a = window.MM.edgeConnectNodes('n1', 'n2');
        var b = window.MM.edgeConnectNodes('n2', 'n3');
        return JSON.stringify({ a: a && a.ok, b: b && b.ok, ra: a && a.reason, rb: b && b.reason });
      })()`);
      await WAIT.frames(ctx, { delayMs: 260 });
      const st = JSON.parse(await ctx.exec(EDGE_STATE_JS));
      const two = JSON.parse(r);
      const bad = [];
      if (!two.a || !two.b) bad.push('连边失败：' + J(two));
      if (!st.ok) bad.push(st.reason || '边层读不到');
      if (st.drawn !== 2) bad.push('画面上的线=' + st.drawn + '（须 2）');
      if (String(st.count) !== '2') bad.push('data-count=' + J(st.count) + '（须 "2"）');
      if ((st.data || []).length !== 2) bad.push('edgeGraph 里的边=' + (st.data || []).length + '（须 2）');
      return {
        ok: bad.length === 0,
        text: '连线=' + J(two.a) + '/' + J(two.b) + ' ｜线=' + st.drawn + ' ｜data-count=' + J(st.count)
          + ' ｜edgeGraph=' + (st.data || []).length + (bad.length ? ' ⇒ ' + bad.join('；') : '')
      };
    }
  },
  {
    name: '②改类型：真右键打到那条线 ⇒ 点「支持」；第二条设自定义说明 ⇒ 数据与画面都对上',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      await WAIT.frames(ctx, { delayMs: 150 });
      const bad = [];
      const st0 = JSON.parse(await ctx.exec(EDGE_STATE_JS));
      if (!st0.ok || (st0.data || []).length !== 2) {
        return { ok: false, text: '前置不成立（须先有 2 条边）：' + J(st0) };
      }
      const e1 = st0.data[0].id || (st0.paths[0] && st0.paths[0].id);
      const e2 = st0.data[1].id || (st0.paths[1] && st0.paths[1].id);

      /* 第一条：**真右键 + 点菜单**（这才是"界面能改"的判据；直接调函数会绕过命中测试） */
      const pick = await rightClickAndPick(ctx, e1, '支持');
      if (!pick.ok) bad.push('右键菜单这一路没成：' + pick.text);

      /* 第二条：`custom` + 一句说明（对话框保存时调的就是这个出口） */
      const r2 = await ctx.exec('(function () { return JSON.stringify(window.MM.edgeSetKind('
        + JSON.stringify(e2) + ', "custom", "普通关联，不是支持") || null); })()');
      await WAIT.frames(ctx, { delayMs: 260 });

      const st = JSON.parse(await ctx.exec(EDGE_STATE_JS));
      const byId = (id) => (st.data || []).filter((e) => e.id === id)[0] || null;
      const d1 = byId(e1), d2 = byId(e2);
      if (!d1 || d1.kind !== 'support') bad.push('第一条边的 kind=' + J(d1 && d1.kind) + '（须 support）');
      if (!d2 || d2.kind !== 'custom') bad.push('第二条边的 kind=' + J(d2 && d2.kind) + '（须 custom）');
      if (!d2 || d2.label !== '普通关联，不是支持') bad.push('第二条边的说明=' + J(d2 && d2.label));

      const labelOf = (id) => ((st.labels || []).filter((t) => t.id === id)[0] || null);
      const l1 = labelOf(e1), l2 = labelOf(e2);
      if (!l1 || l1.text !== '支持') bad.push('第一条边的标注=' + J(l1 && l1.text) + '（须"支持"）');
      if (!l2 || l2.text !== '自定义说明：普通关联，不是支持') bad.push('第二条边的标注=' + J(l2 && l2.text));
      if (l1 && l1.kind !== 'support') bad.push('第一条标注的 data-edge-kind=' + J(l1.kind));
      if (l2 && l2.kind !== 'custom') bad.push('第二条标注的 data-edge-kind=' + J(l2.kind));

      return {
        ok: bad.length === 0,
        text: pick.text + ' ｜kind=' + J([d1 && d1.kind, d2 && d2.kind])
          + ' ｜标注=' + J([l1 && l1.text, l2 && l2.text])
          + ' ｜第二条返回=' + String(r2).slice(0, 80)
          + (bad.length ? ' ⇒ ' + bad.join('；') : '')
      };
    }
  },
  {
    name: '③重开还在：保存落盘（盘上带 kind）⇒ 重新打开 ⇒ 2 条线与两段标注原样',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      await WAIT.frames(ctx, { delayMs: 150 });
      const bad = [];

      const saved = await ctx.exec('(async function () { try { var r = await window.MMApp.save(); return "saved:" + String(r); } catch (e) { return "err:" + ((e && e.message) || e); } })()');
      await WAIT.frames(ctx, { delayMs: 200 });

      /* 从**盘上**读（不是读内存）：`kind` 有没有被序列化白名单丢掉，只有这一步看得见 */
      let disk = null;
      try { disk = JSON.parse(fs.readFileSync(fixtureFile(), 'utf8')); } catch (e) { disk = null; }
      const diskEdges = (disk && disk.graph && Array.isArray(disk.graph.edges)) ? disk.graph.edges : [];
      if (diskEdges.length !== 2) bad.push('盘上的边=' + diskEdges.length + '（须 2）');
      const kinds = diskEdges.map((e) => e.kind === undefined ? null : e.kind).sort();
      if (J(kinds) !== J(['custom', 'support'])) bad.push('盘上的 kind=' + J(kinds) + '（须 ["custom","support"]）');
      const custom = diskEdges.filter((e) => e.kind === 'custom')[0];
      if (!custom || custom.label !== '普通关联，不是支持') bad.push('盘上自定义说明的 label=' + J(custom && custom.label));

      /* 真·重开：换项目再回来（走完整的 载入 → 序列化 → 重画 链路） */
      await ctx.exec(CONFIRM_STUB);
      await ctx.exec('window.MMApp.openProject("comnet")');
      await sleep(400);
      await ctx.exec(CONFIRM_STUB);
      await ctx.exec('window.MMApp.openProject(' + JSON.stringify(FIXTURE) + ')');
      for (let i = 0; i < 40; i++) {
        if (String((await ctx.exec(CUR_PROJECT_JS)) || '').trim() === FIXTURE) break;
        await sleep(100);
      }
      await WAIT.frames(ctx, { delayMs: 320 });

      const st = JSON.parse(await ctx.exec(EDGE_STATE_JS));
      if (st.drawn !== 2) bad.push('重开后的线=' + st.drawn + '（须 2）');
      const texts = (st.labels || []).map((t) => t.text).sort();
      if (!(texts.length === 2 && texts[0] === '支持' && texts[1] === '自定义说明：普通关联，不是支持')) {
        bad.push('重开后的标注=' + J(texts));
      }
      const kinds2 = (st.data || []).map((e) => e.kind).sort();
      if (J(kinds2) !== J(['custom', 'support'])) bad.push('重开后 edgeGraph 的 kind=' + J(kinds2));

      return {
        ok: bad.length === 0,
        text: '保存=' + String(saved).slice(0, 40) + ' ｜盘上 kind=' + J(kinds)
          + ' ｜重开后线=' + st.drawn + ' ｜标注=' + J(texts)
          + (bad.length ? ' ⇒ ' + bad.join('；') : '')
      };
    }
  }
];

/* 出口收尾：末条之后交还 + 删夹具（`gone` 进断言读数）—— 与 10/31/33/60/62 同一条纪律 */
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

/* 夹具自述（与 60/62 同一格形状：`name` / `nodes` / `asserts` / `data`）——
 * `tests/smoke-64-judgments.test.js` 拿 `fixture.data()` **现算**节点数 / 项目名，
 * 把"文件头说的形状 == 夹具的形状"钉成断言（改了夹具却没人知道自述腐坏 ⇒ 那条会红）。 */
assertions.fixture = { name: FIXTURE, nodes: 4, asserts: assertions.length, data: fixtureData };

/* ⚠️ **导出就是数组本身**（不是 `{assertions}`）：冒烟运行器按"模块 = 断言数组"装载，
 *    套一层对象会让它读到 `undefined.run`（真帧报 `THREW: a.run is not a function`，2026-11-06 实测）。 */
module.exports = assertions;
