/* ============================================================
 * scripts/smoke/62-fd-drop-sidebar.js —— 把**浮框**（节点详情 / 关联笔记）拖给侧栏 + 拖完**画布鼠标状态复位**
 * ------------------------------------------------------------
 * 老板要的是两件事（2026-11-05，本单 `tmw386xlx`）：
 *   ① 拖节点详情 / 关联笔记到侧边栏 —— 把**这块浮框的内容**送进侧栏输入框（与"拖节点"同一条通道）；
 *   ② 拖拽之后画布**不许留残留**：虚线框元素数 = 0、光标回默认、拖拽标志 = false。
 *
 * ## 为什么这三条要写成断言（而不是"我手动拖过、没问题"）
 *   ② 的三样**每一种都是"看不见但会咬人"的状态**：
 *     · 虚线框还在 ⇒ 下一次框选/点节点会拿到错的选择起点；
 *     · `body.mm-dragging` 还在 ⇒ 整页光标停在 grabbing（用户以为程序卡住）；
 *     · 手势标志没清 ⇒ 下一次按下被当成"同一次拖拽"的继续。
 *   它们的共同点是：**只在特定顺序下出现**（先真实拖动、再收到"松在原生侧栏上"的回执），
 *   靠"点两下看看"根本复现不出来 ⇒ 只能由真帧断言 + 静态接线锁（`tests/fd-drop-sidebar.test.js`）合起来守。
 *
 * ## 冒烟里怎么把"松在原生侧栏上"这条**真路径**走通
 *   侧栏是主进程的原生 `WebContentsView`：冒烟没有真侧栏，也不可能让系统把鼠标事件交给它。
 *   所以这里走**同一条回执**的两个端点：
 *     · 手势的**起点与过程**是真的（`ctx.input` → `webContents.sendInputEvent`：按下标题行、拖 60px）；
 *     · 终点用主进程会发的那**一条消息**的形状来驱动：`MM.fdDropFromSidebarIds(['fdbox:node:<id>'])`
 *       —— 它正是 `dsh-sidebar:sel-drop` 处理器**交给浮框那一路**的那个入口（`renderer/app-view.js`）。
 *   ⇒ 断言证明的是"回执一到 ⇒ 投喂 + 回原位 + 复位"这条链；**真的把窗口拖到原生侧栏上**
 *     那段（主进程判定 + 侧栏页 mouseup 上报）由域 30/33 的既有判据覆盖，本域不重做一遍。
 *
 * 夹具：`zz-smoke-62-fd-drop`（根 + 2 个带正文的节点 + 1 条关联笔记），自建、自开、自收。
 * 纪律同 10/31/33/60：缺沙箱目录 ⇒ 抛；末条断言出口删夹具并核 `gone`。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../../src/data-store.js');
const WAIT = require('./_wait.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (v) => { const s = JSON.stringify(v); return s === undefined ? String(v) : s; };

const FIXTURE = 'zz-smoke-62-fd-drop';

function fixtureData() {
  return {
    meta: { name: FIXTURE, author: '', version: '0.0.0', formatVersion: 2 },
    format: 'node_tree',
    data: {
      id: 'root', topic: '根', expanded: true,
      children: [
        { id: 'n1', topic: '详情节点甲', detail: '<p>甲的正文</p>', children: [] },
        { id: 'n2', topic: '详情节点乙', detail: '<p>乙的正文</p>', children: [] }
      ]
    },
    /* 项目级关联集合（与 `data` 平级，见 `src/assoc.js` 的文件头）：成员 ≥2，id 用既有规则 */
    assoc: [{
      id: 'a-smoke',
      title: '关联甲',
      members: [{ project: FIXTURE, id: 'n1' }, { project: FIXTURE, id: 'n2' }],
      note: '<p>关联正文</p>'
    }]
  };
}

function sandboxRoot() {
  const dir = process.env.AI_MINDMAP_PROJECTS_DIR;
  if (!dir) throw new Error('域 62 需要 AI_MINDMAP_PROJECTS_DIR（应由 --smoke 注入）；没有就拒绝跑');
  if (!/smoke/.test(dir)) throw new Error('域 62 的 projects 目录不像沙箱（' + dir + '）⇒ 拒绝');
  return dir;
}

function writeFixture() {
  const dir = path.join(sandboxRoot(), FIXTURE);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  writeFileAtomic(path.join(dir, FIXTURE + '.json'), JSON.stringify(fixtureData(), null, 2));
  return path.join(dir, FIXTURE + '.json');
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
  if (!fs.existsSync(path.join(sandboxRoot(), FIXTURE, FIXTURE + '.json'))) writeFixture();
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

/** 把所有浮框关掉、复位画布鼠标状态（**产品既有入口**；不手改内部变量） */
const CLEAN_JS = '(function () {'
  + ' try { if (window.MM.closeAllFloatDetail) window.MM.closeAllFloatDetail(); } catch (e) {}'
  + ' try { if (window.MM.resetCanvasMouseState) window.MM.resetCanvasMouseState(); } catch (e) {}'
  + ' return 1; })()';

/** 取最后一块浮框标题行的中心点（真指针要按在这里才是"拖框"，按在正文里不是） */
const HEAD_POINT_JS = '(function () {'
  + ' var list = document.querySelectorAll(".float-detail");'
  + ' var el = list.length ? list[list.length - 1] : null;'
  + ' var head = el ? el.querySelector(".fd-head") : null;'
  + ' var r = head ? head.getBoundingClientRect() : null;'
  + ' return JSON.stringify({ ok: !!(r && r.width > 4 && r.height > 4),'
  + '   from: r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null });'
  + '})()';

/** 打开一块浮框：kind=node ⇒ 节点详情；kind=assoc ⇒ 关联笔记二级页面 */
async function openBox(ctx, kind, id) {
  const js = kind === 'assoc'
    ? '(function () { var st = window.MMApp.getState(); var a = (st.assoc || []).filter(function (x) { return x.id === "'
      + id + '"; })[0];'
      + ' if (!a) return "no-assoc"; var jm = st.jm; var n = MM.adapter.getNode(jm, "n1");'
      + ' MM.showAssocPage(a, n); return "ok"; })()'
    : '(function () { var st = window.MMApp.getState(); var n = MM.adapter.getNode(st.jm, "' + id + '");'
      + ' if (!n) return "no-node"; MM.showDetail(n); return "ok"; })()';
  const r = await ctx.exec(js);
  return String(r) === 'ok';
}

/** 真指针：按下标题行 → 拖 60px（**不松手**），返回落点。松手由调用方决定（两条终点路不同）。 */
async function pressAndDrag(ctx) {
  const g = JSON.parse(await ctx.exec(HEAD_POINT_JS));
  if (!g.ok) return { ok: false, text: '取不到浮框标题行的可点区域：' + J(g) };
  const to = { x: g.from.x + 60, y: g.from.y + 40 };
  await ctx.input.moveTo(g.from);
  await ctx.input.mouseDown(g.from);
  await ctx.input.moveTo(to);
  await WAIT.frames(ctx, { delayMs: 120 });
  return { ok: true, from: g.from, to: to };
}

const assertions = [
  {
    name: '拖**节点详情**浮框：主进程报"松在侧栏上" ⇒ 真的投喂那个节点、框回原位、画布鼠标状态全复位',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      await ctx.exec(CLEAN_JS);
      await WAIT.frames(ctx, { delayMs: 150 });

      if (!(await openBox(ctx, 'node', 'n1'))) return { ok: false, text: '打不开 n1 的详情浮框' };
      await WAIT.frames(ctx, { delayMs: 200 });

      /* 投喂的"下游"用桩记录：真 prefill 会让冒烟去开侧栏（那是域 06/11 的事，本域只验链路）。
       * 桩只替换**最外那一层出口**（`MM.sendNodesToSidebar`），被验的是它**被调用**且入参正确。 */
      const before = JSON.parse(await ctx.exec(`(function () {
        window.__fd61 = { sent: [], assoc: [] };
        window.__fd61_saved = { nodes: window.MM.sendNodesToSidebar, assoc: window.MM.sendAssocToSidebar };
        window.MM.sendNodesToSidebar = function (ids) { window.__fd61.sent.push(ids); return Promise.resolve({ ok: true }); };
        window.MM.sendAssocToSidebar = function (a) { window.__fd61.assoc.push(a && a.id); return Promise.resolve({ ok: true }); };
        var st = MM.getFloatDetailState();
        return JSON.stringify({ boxes: st.boxes, nodeId: st.nodeId, left: st.left, top: st.top });
      })()`));

      const drag = await pressAndDrag(ctx);
      if (!drag.ok) return { ok: false, text: drag.text };

      /* 终点：主进程那条 `sel-drop` 会带着**合成 id** 回来 —— 这里直接喂同一条形状。 */
      const armed = JSON.parse(await ctx.exec('JSON.stringify(MM.fdDropState())'));
      const wantSynthetic = 'fdbox:node:n1';
      const claimed = await ctx.exec('window.MM.fdDropFromSidebarIds(["' + wantSynthetic + '"])');
      await ctx.input.mouseUp(drag.to);          // 收掉真手势（此时 fdDrag 已被投喂路径收走 ⇒ 是空操作）
      await WAIT.frames(ctx, { delayMs: 200 });

      const after = JSON.parse(await ctx.exec(`(function () {
        var st = MM.getFloatDetailState();
        var ms = MM.canvasMouseState();
        var d = MM.fdDropState();
        var rec = window.__fd61;
        if (window.__fd61_saved) { window.MM.sendNodesToSidebar = window.__fd61_saved.nodes; window.MM.sendAssocToSidebar = window.__fd61_saved.assoc; }
        return JSON.stringify({ nodeId: st.nodeId, left: st.left, top: st.top, mouse: ms, drop: d, sent: rec.sent });
      })()`));

      const back = Math.abs(after.left - before.left) <= 1 && Math.abs(after.top - before.top) <= 1;
      const bad = [];
      if (armed.synthetic !== wantSynthetic) bad.push('起势上报的合成 id=' + J(armed.synthetic) + '（须 ' + wantSynthetic + '）');
      if (claimed !== 'true' && claimed !== true && String(claimed) !== 'true') bad.push('fdDropFromSidebarIds 没认领合成 id（回=' + J(claimed) + '）');
      if (!(after.sent && after.sent.length === 1 && after.sent[0][0] === 'n1')) bad.push('没投喂 n1（收到 ' + J(after.sent) + '）');
      if (after.nodeId !== 'n1') bad.push('当前框不是 n1（' + J(after.nodeId) + '）');
      if (!back) bad.push('框没回原位：改前 (' + before.left + ',' + before.top + ') → 改后 (' + after.left + ',' + after.top + ')');
      const ms = after.mouse || {};
      if (Number(ms.dashedCount) !== 0) bad.push('虚线框元素数=' + J(ms.dashedCount) + '（须 0）');
      if (ms.draggingClass !== false) bad.push('body 上还有 mm-dragging（' + J(ms.draggingClass) + '）');
      if (/grabbing/i.test(String(ms.cursor || ''))) bad.push('光标还是 ' + JSON.stringify(ms.cursor) + '（须回默认）');
      if (ms.selectionDrag !== false || ms.rubber !== false) bad.push('手势标志没清：' + J({ sel: ms.selectionDrag, rubber: ms.rubber }));
      if (!(after.drop && after.drop.counts && Number(after.drop.counts.feeds) >= 1)) bad.push('投喂计数没涨：' + J(after.drop && after.drop.counts));

      return {
        ok: bad.length === 0,
        text: '合成 id=' + J(armed.synthetic) + ' ｜投喂=' + J(after.sent)
          + ' ｜框位置 ' + J([before.left, before.top]) + '→' + J([after.left, after.top]) + '（回原位=' + back + '）'
          + ' ｜画布状态=' + J(after.mouse) + ' ｜投喂计数=' + J(after.drop && after.drop.counts)
          + (bad.length ? ' ⇒ ' + bad.join('；') : '')
      };
    }
  },
  {
    name: '拖**关联笔记**浮框：同一条回执 ⇒ 投喂的是**那条关联**（不是节点）、框回原位、状态复位',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      await ctx.exec(CLEAN_JS);
      await WAIT.frames(ctx, { delayMs: 150 });

      if (!(await openBox(ctx, 'assoc', 'a-smoke'))) return { ok: false, text: '打不开关联笔记 a-smoke 的浮框' };
      await WAIT.frames(ctx, { delayMs: 200 });

      const before = JSON.parse(await ctx.exec(`(function () {
        window.__fd61b = { sent: [], assoc: [] };
        window.__fd61b_saved = { nodes: window.MM.sendNodesToSidebar, assoc: window.MM.sendAssocToSidebar };
        window.MM.sendNodesToSidebar = function (ids) { window.__fd61b.sent.push(ids); return Promise.resolve({ ok: true }); };
        window.MM.sendAssocToSidebar = function (a) { window.__fd61b.assoc.push(a && a.id); return Promise.resolve({ ok: true }); };
        var st = MM.getFloatDetailState();
        return JSON.stringify({ kind: st.kind, assocId: st.assocId, left: st.left, top: st.top });
      })()`));
      if (before.assocId !== 'a-smoke') return { ok: false, text: '当前浮框不是关联笔记：' + J(before) };

      const drag = await pressAndDrag(ctx);
      if (!drag.ok) return { ok: false, text: drag.text };
      const armed = JSON.parse(await ctx.exec('JSON.stringify(MM.fdDropState())'));
      const claimed = await ctx.exec('window.MM.fdDropFromSidebarIds(["fdbox:assoc:a-smoke"])');
      await ctx.input.mouseUp(drag.to);
      await WAIT.frames(ctx, { delayMs: 200 });

      const after = JSON.parse(await ctx.exec(`(function () {
        var st = MM.getFloatDetailState();
        var ms = MM.canvasMouseState();
        var rec = window.__fd61b;
        if (window.__fd61b_saved) { window.MM.sendNodesToSidebar = window.__fd61b_saved.nodes; window.MM.sendAssocToSidebar = window.__fd61b_saved.assoc; }
        return JSON.stringify({ assocId: st.assocId, left: st.left, top: st.top, mouse: ms, assoc: rec.assoc, sent: rec.sent });
      })()`));

      const back = Math.abs(after.left - before.left) <= 1 && Math.abs(after.top - before.top) <= 1;
      const bad = [];
      if (armed.synthetic !== 'fdbox:assoc:a-smoke') bad.push('起势上报的合成 id=' + J(armed.synthetic));
      if (!(after.assoc && after.assoc.length === 1 && after.assoc[0] === 'a-smoke')) bad.push('没投喂那条关联（收到 ' + J(after.assoc) + '）');
      if (after.sent && after.sent.length) bad.push('关联笔记被当成**节点**投喂了：' + J(after.sent));
      if (!back) bad.push('框没回原位：改前 (' + before.left + ',' + before.top + ') → 改后 (' + after.left + ',' + after.top + ')');
      if (Number((after.mouse || {}).dashedCount) !== 0) bad.push('虚线框元素数=' + J(after.mouse && after.mouse.dashedCount));
      if ((after.mouse || {}).draggingClass !== false) bad.push('body 上还有 mm-dragging');
      if (/grabbing/i.test(String((after.mouse || {}).cursor || ''))) bad.push('光标还是 grabbing');

      return {
        ok: bad.length === 0,
        text: '合成 id=' + J(armed.synthetic) + ' ｜关联投喂=' + J(after.assoc) + ' ｜节点投喂=' + J(after.sent)
          + ' ｜框位置 ' + J([before.left, before.top]) + '→' + J([after.left, after.top]) + '（回原位=' + back + '）'
          + ' ｜画布状态=' + J(after.mouse) + (bad.length ? ' ⇒ ' + bad.join('；') : '')
      };
    }
  },
  {
    name: '对照组：普通松手（没有"松在侧栏上"的回执）⇒ **不投喂**，而且鼠标状态一样复位',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      await ctx.exec(CLEAN_JS);
      await WAIT.frames(ctx, { delayMs: 150 });
      if (!(await openBox(ctx, 'node', 'n2'))) return { ok: false, text: '打不开 n2 的详情浮框' };
      await WAIT.frames(ctx, { delayMs: 200 });

      const before = JSON.parse(await ctx.exec(`(function () {
        window.__fd61c = { sent: 0, assoc: 0 };
        window.__fd61c_saved = { nodes: window.MM.sendNodesToSidebar, assoc: window.MM.sendAssocToSidebar };
        window.MM.sendNodesToSidebar = function () { window.__fd61c.sent++; return Promise.resolve({ ok: true }); };
        window.MM.sendAssocToSidebar = function () { window.__fd61c.assoc++; return Promise.resolve({ ok: true }); };
        var st = MM.getFloatDetailState();
        /* ★ 对照组要判的是"这一轮有没有投喂"，而 fdDropState().counts 是**全会话累计**
         * （前面两条断言已经投喂过 2 次）⇒ 必须取基线做差。第一版直接拿绝对值判 feeds===0，
         * 真帧里当场红成"对照组却记了投喂 …feeds:2"（不是产品缺陷，是判据自己把历史算进来了）。
         * ⚠️ 这段是**页内脚本的模板字符串**：注释里不许出现反引号（会提前结束整段）。 */
        var ds = MM.fdDropState();
        return JSON.stringify({ left: st.left, top: st.top, counts: (ds && ds.counts) || null });
      })()`));

      const drag = await pressAndDrag(ctx);
      if (!drag.ok) return { ok: false, text: drag.text };
      /* 直接松手：`fdEndDragSmart` 会去问主进程（冒烟里主进程答 hit=false ⇒ 普通收尾） */
      await ctx.input.mouseUp(drag.to);
      await WAIT.frames(ctx, { delayMs: 250 });

      const after = JSON.parse(await ctx.exec(`(function () {
        var ms = MM.canvasMouseState();
        var rec = window.__fd61c;
        if (window.__fd61c_saved) { window.MM.sendNodesToSidebar = window.__fd61c_saved.nodes; window.MM.sendAssocToSidebar = window.__fd61c_saved.assoc; }
        return JSON.stringify({ mouse: ms, sent: rec.sent, assoc: rec.assoc, drop: MM.fdDropState() });
      })()`));

      const bad = [];
      if (after.sent !== 0 || after.assoc !== 0) bad.push('对照组却投喂了：' + J({ sent: after.sent, assoc: after.assoc }));
      if (Number((after.mouse || {}).dashedCount) !== 0) bad.push('虚线框元素数=' + J(after.mouse && after.mouse.dashedCount));
      if ((after.mouse || {}).draggingClass !== false) bad.push('body 上还有 mm-dragging');
      if ((after.mouse || {}).selectionDrag !== false) bad.push('选区拖拽标志没清');
      /* 累计计数**做差**：只判"这一轮新增的投喂数 = 0"（绝对值为 2 是前两条断言的，不是本轮的） */
      const b0 = Number((before.counts || {}).feeds) || 0;
      const b1 = Number(((after.drop || {}).counts || {}).feeds) || 0;
      const delta = b1 - b0;
      if (delta !== 0) bad.push('对照组这一轮却记了投喂：+' + delta + '（前 ' + b0 + ' → 后 ' + b1 + '）');
      return {
        ok: bad.length === 0,
        text: '投喂=' + J({ sent: after.sent, assoc: after.assoc }) + ' ｜画布状态=' + J(after.mouse)
          + ' ｜投喂计数=' + J({ before: b0, after: b1, delta: delta }) + (bad.length ? ' ⇒ ' + bad.join('；') : '')
      };
    }
  }
];

/** 出口收尾：末条之后交还 + 删夹具（`gone` 进断言读数） */
const _origLast = assertions[assertions.length - 1];
assertions[assertions.length - 1] = {
  name: _origLast.name,
  run: async (ctx) => {
    const r = await _origLast.run(ctx);
    await ctx.exec(CLEAN_JS);
    const hb = await handBack(ctx);
    const gone = removeFixture();
    return { ok: !!r.ok && hb.ok && gone, text: r.text + ' ｜交还=' + hb.text + ' ｜夹具已删=' + gone };
  }
};

assertions.fixture = { name: FIXTURE, nodes: 3, asserts: assertions.length, data: fixtureData };

module.exports = assertions;
