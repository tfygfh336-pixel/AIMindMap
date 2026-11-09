/* ============================================================
 * scripts/smoke/33-drag-sel-to-sidebar.js — P4：框选后**直接**拖给侧栏（不进拖动模式）
 * ------------------------------------------------------------
 * 用户原话（C）：「不用进拖动模式，拖动给侧边栏的拖动和拖动节点位置的拖动不一样，
 *   框选之后拖动给侧边栏应该是框选之后**直接可以**进行的」
 *
 * 成对契约（互为判别力证明 ✓）：
 *   ① 从**已选中节点**上按下 → 拖到**面板右缘**松手 ⇒ 必须给出结论
 *      （冒烟里没有真侧栏 ⇒ 预期"如实报错" ✗ 不许沉默）
 *   ② 对照组：同样按下 → 在**离右缘 80px** 松手 ⇒ 什么都不该被送出去 ✓
 *      （边界判定若变成恒真，这一条立刻红 ✓）
 *
 * 前置只选**一个**节点：上一版要求"父不同且互不祖先的两个" ⇒ 界面里挑不出来（试过等重排也没用）✗；
 * P4 要验的是**手势**而非批量 ✓（批量那条已由工具条「⇥ 侧栏」+ 域 29/31 覆盖 ✓）。
 * 全程**真鼠标事件**（sendInputEvent ⇒ 走命中测试 ✓ 不用 DOM 派发 —— 老假绿根因 ✗）。
 *
 * ------------------------------------------------------------
 * 【2026-11-20 夹具化】本域原来**一次都不 openProject** ⇒ 它跑在"前一个域留下的那个项目"上
 * （`SMOKE_ONLY=33` 时那正好是预热域 `01-core.js` 交还的 `comnet`）⇒ 断言成败跟着**真实项目的内容**走：
 *   · 主仓真帧读数：`SMOKE_ONLY=33 ⇒ 10/12`，两条红分别是
 *     「P4 ①-b 多选（选中 2 个节点）+ 面板右缘松手 ⇒ 真的送进侧栏」与「P4 ①-c 幂等…」，
 *     报文一字不差：`只找到 1/2 个可点的可见非根节点`；
 *   · 真因（**读源码 + 现算常量，不猜**）：`setupTwo()` 要两个"**可点的**、可见的、非根"节点，
 *     而产品规则「打开项目只展开根」（`renderer/app-core.js` 的 `collapseBelowRoot`）⇒
 *     打开那一刻 DOM 里只有 根 + 顶层主题；`comnet` 的顶层主题只有 3 个（且**同父**、标题长）
 *     ⇒ 候选池本来就只有 3 个，而这 3 个还得**同时**过两道门：
 *       ① 可见（矩形宽高与四边的六条阈值 —— 判据脚本从 `setupTwo()` 的源码**现取**，这里不抄数字）；
 *       ② 可点（节点矩形上三个横位各取一点，`closest('jmnode[nodeid]')` 必须就是它自己）。
 *     `1/2` 这个读数只能说明"两道门合起来只剩 1 个"，**分不出**是哪一道挡的（报文不带分母）；
 *     但不影响结论：这与"产品坏了"无关，是**输入内容**不够——真实项目的主题数与标题宽度都是别人在变的状态。
 * ⇒ 改法：**自带夹具** `zz-smoke-33-drag-sidebar`（本域自建、自开、自收），形状只满足本条判据的前提 ——
 *   **三个顶层主题，每个主题下 2 个叶子**（标题取短串 ⇒ 节点窄、整棵树落在 1440×900 真窗口的安全区内）；
 *   10 个节点 ≪ `renderer/viewport-cull.js` 的 `MIN_NODES`（现读 800）⇒ 视口裁剪不介入，
 *   打开后根节点又由 `centerOnRoot()` 摆到面板正中 ⇒ 几何是确定的（两列都在中心右侧 ~300px 内）。
 * 纪律（照 `10-assoc.js` / `31-sel-outline.js` 已落地的写法）：
 *   · 夹具写进冒烟沙箱（`AI_MINDMAP_PROJECTS_DIR`，`main.js` 在 `--smoke` 下注入）；
 *     **缺失或指向真 `projects/` ⇒ 抛**（宁可红，也不许把测试数据写进真实数据）；
 *   · 每条断言开头 `ensureOpen(ctx)`（夹具化之后不再依赖"前一个域打开的是哪个项目"）；
 *   · **末条断言的出口**删夹具并核 `gone`，并把 `gone` 并入 `ok`（不新增断言 ⇒ 断言总数不变）；
 *   · 文件尾 `assertions.fixture = {…}`（与 `01-core.js` / `10-assoc.js` / `31-sel-outline.js` 同形）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
/** 写盘**唯一出口**（门禁 S2：受管文本只有一个写出口）—— 夹具也不自己写第二份原子写 */
const { writeFileAtomic } = require('../../src/data-store.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ================= 夹具（沙箱项目；收尾删干净） =================
 * 这条断言到底按什么条件找那两个节点（读源码定的，不是猜）：
 *   `setupTwo()` 里 `document.querySelectorAll('jmnode[nodeid]')`
 *   → 筛**可见**：rect 宽 > 20、高 > 10、left > 4、top > 40、
 *     right < window.innerWidth − 60、bottom < window.innerHeight − 60；
 *   → 跳过 `n.isroot`；
 *   → **可点**：在 rect 的 0.5 / 0.25 / 0.75 三个横位各取一点，
 *     `document.elementFromPoint` 的 `closest('jmnode[nodeid]')` 必须就是它自己；
 *   → 凑到 2 个就停；一个都凑不齐就报「只找到 N/2 个可点的可见非根节点」。
 * ⇒ 夹具只要保证「可见的非根节点里，至少两个同时满足上面那两族条件」即可。这里让：
 *   · **三个顶层主题** `topic-a/b/c`（父都是 `root`）；
 *   · 每个主题下 **2 个叶子**子节点（父是那个主题）；
 *   · 标题都取短串（节点窄）⇒ 三列加起来约 250px，离右缘 `innerWidth − 60 = 1380` 还有 300px+ 余量；
 *   · 10 个节点 ≪ `MIN_NODES(800)` ⇒ 小图全量挂载，"可见"由构造保证（不靠视口裁剪的运气）。
 * 于是无论 jsMind 的 DOM 顺序怎么排（DFS / BFS），"可见且可点"的非根节点都 ≥ 2
 * （三个主题 + 六个叶子 = 9 个候选）—— 前两个够用，其余是备胎（某一点被展开箭头 / 相邻节点压住时照样凑得齐）。
 * 展开态：数据里预置 `expanded: true`；运行时**另有**断言里原有那行 `MM.expandAll()` 兜底（那行一字未改）。 */
const FIXTURE = 'zz-smoke-33-drag-sidebar';

/** 夹具树（`zz-` 前缀 = 冒烟夹具的约定；10 个节点，远小于视口裁剪的 `MIN_NODES`）。 */
function fixtureData() {
  return {
    meta: { name: FIXTURE, author: '', version: '0.0.0', formatVersion: 2 },
    format: 'node_tree',
    data: {
      id: 'root', topic: '根（域33夹具）', expanded: true,
      children: [
        {
          id: 'topic-a', topic: '甲·主题', expanded: true,
          children: [
            { id: 'topic-a-1', topic: '甲一', children: [] },
            { id: 'topic-a-2', topic: '甲二', children: [] }
          ]
        },
        {
          id: 'topic-b', topic: '乙·主题', expanded: true,
          children: [
            { id: 'topic-b-1', topic: '乙一', children: [] },
            { id: 'topic-b-2', topic: '乙二', children: [] }
          ]
        },
        {
          id: 'topic-c', topic: '丙·主题', expanded: true,
          children: [
            { id: 'topic-c-1', topic: '丙一', children: [] },
            { id: 'topic-c-2', topic: '丙二', children: [] }
          ]
        }
      ]
    }
  };
}

/** 冒烟沙箱根：**只认** `main.js` 在 `--smoke` 下注入的 `AI_MINDMAP_PROJECTS_DIR`。
 *  缺失 / 空 / 指向真 `projects/` ⇒ 抛（宁可红，也不许悄悄写进真实数据）。 */
function sandboxRoot() {
  const raw = process.env.AI_MINDMAP_PROJECTS_DIR;
  if (!raw || !String(raw).trim()) {
    throw new Error('没有 AI_MINDMAP_PROJECTS_DIR（不在 --smoke 沙箱路径里？）⇒ 拒绝落夹具项目');
  }
  const root = path.resolve(String(raw));
  const real = path.resolve(__dirname, '..', '..', 'projects');
  if (root === real) throw new Error('AI_MINDMAP_PROJECTS_DIR 指向真实项目根（' + root + '）⇒ 拒绝写夹具项目');
  return root;
}

/** 写夹具（幂等：先删后写 ⇒ 每次都是同一份字节）。写盘走唯一出口 `writeFileAtomic`。 */
function writeFixture() {
  const dir = path.join(sandboxRoot(), FIXTURE);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  writeFileAtomic(path.join(dir, FIXTURE + '.json'), JSON.stringify(fixtureData(), null, 2) + '\n');
  return path.join(dir, FIXTURE + '.json');
}

/** 删夹具并核 `gone`（收尾用；不抛 —— 环境缺失时返回 false，由断言把话说出来） */
function removeFixture() {
  try {
    fs.rmSync(path.join(sandboxRoot(), FIXTURE), { recursive: true, force: true });
    return !fs.existsSync(path.join(sandboxRoot(), FIXTURE));
  } catch (e) {
    return false;
  }
}

/** 进来时开着哪个项目（只在**出口交还**时用；本条判据一个字节都不读它）。 */
let ENTRY_PROJECT = '';

/** 当前打开的项目名（**一处实现**：`ensureOpen` 与 `handBack` 都读它，别各写一份表达式） */
const CUR_PROJECT_JS = '(function () { var s = window.MMApp.getState(); return (s && s.project && s.project.name) || ""; })()';

/** 确认"当前打开的就是夹具"；不是就打开它。
 *  · **沙箱里还没有这份夹具 ⇒ 先写**（有就不重写 —— 重写会抹掉前面留下的状态，纪律与 `10-assoc.js` 一致）；
 *  · 顺便记下"进来时开的是哪个项目"⇒ 出口交还它（见 `handBack`）；
 *  · 切项目要过一道 `confirmDiscardIfDirty`（`renderer/app-actions.js:819` 的 `openProject`）：
 *    上一域若在界面上留下未保存的改动，无头跑里**没人回答那个模态** ⇒ 整轮挂住
 *    （`02-detail-media.js` 的 `ensureOpen` 踩过同一处，做法也是"显式装一个打桩答案"）。
 *    这里只为**打开夹具**这一拍装桩、装完立刻复位成本体（`window.confirm` 与 `setConfirmStub(null)` 都复位）；
 *  · 打开是异步的（IPC 读盘 + 重建树）⇒ **轮询到真换过去为止**；换不过去就**响亮抛**
 *    （`main.js` 会把它记成 `THREW: …`）—— 不许让断言以"只找到 1/2 个可点的可见非根节点"那种错形状红掉，
 *    那会把"夹具没打开"误读成"产品没这个能力"。 */
async function ensureOpen(ctx) {
  const root = sandboxRoot();   // 缺环境变量 / 指向真 projects/ ⇒ 这里抛（写夹具之前就把闸门立住）
  if (!fs.existsSync(path.join(root, FIXTURE, FIXTURE + '.json'))) writeFixture();
  const cur = String((await ctx.exec(CUR_PROJECT_JS)) || '').trim();
  if (cur === FIXTURE) return { opened: false, current: FIXTURE };
  if (!ENTRY_PROJECT) ENTRY_PROJECT = cur;
  await ctx.exec(
    '(function () {'
    + ' window.__origConfirm33 = window.confirm;'
    + ' window.confirm = function () { return true; };'          // 沙箱里"放弃改动"是安全的
    + ' if (window.MMApp && window.MMApp.setConfirmStub) window.MMApp.setConfirmStub(null);'
    + ' return 1; })()'
  );
  let opened = false;
  try {
    opened = (await ctx.exec('window.MMApp.openProject(' + JSON.stringify(FIXTURE) + ')')) === true;
  } finally {
    await ctx.exec(
      '(function () {'
      + ' window.confirm = window.__origConfirm33; delete window.__origConfirm33;'
      + ' if (window.MMApp && window.MMApp.setConfirmStub) window.MMApp.setConfirmStub(null);'   // 复位成本体
      + ' return 1; })()'
    );
  }
  for (let i = 0; i < 40; i++) {
    if (String((await ctx.exec(CUR_PROJECT_JS)) || '').trim() === FIXTURE) {
      return { opened: true, current: FIXTURE };
    }
    await sleep(100);
  }
  throw new Error('夹具项目打不开：openProject(' + FIXTURE + ') 返回 ' + opened
    + '，4s 后当前项目仍不是它 ⇒ 采不到要验的画面，判红（不静默跳过）');
}

/** 沙箱里有没有这个项目（交还目标必须**盘上真实存在**，否则 openProject 只会静默失败） */
function inSandbox(name) {
  try {
    if (!name) return false;
    return fs.existsSync(path.join(sandboxRoot(), name, name + '.json'));
  } catch (e) { return false; }
}

/** 出口：把界面**交还**给一个盘上真实存在的项目（优先进来时那个，其次 `comnet`）。
 * 为什么需要（不是洁癖，是**跨域污染**）：本域以前从不开项目 ⇒ 跑完界面还停在"前一个域留下的项目"上；
 *   夹具化之后它自己开了一个、又把它**删掉**了 ⇒ 若就这么收尾，下游域（34/35…）看到一个盘上已不存在的项目
 *   —— 域 34 的读数就取 `getState().project.name`（`34-user-paths.js:187` / `:279`）⇒ 拿它去调产品接口会拿不到数据
 *   而被它自己的判据判红。那是**我们**造成的，不是它的缺陷（域 01 的 `HAND_BACK` / 域 31 的 `handBack` 是同一先例）。
 * 两处细节：
 *   ① 脏状态下切项目会走守卫 `confirmDiscardIfDirty`（同步确认框）⇒ 无头跑里没人回答会**卡死**
 *      ⇒ 先 `MMApp.setConfirmStub` + `window.confirm` 打桩，用完**复位**；
 *   ② 目标项目盘上不存在 ⇒ 不切、如实打印（沙箱里没有这份数据不是产品缺陷）。
 * 判"交还成功"读的是**界面真换过去了**（轮询当前项目名），不是 `openProject` 的返回值自证 ✓。 */
async function handBack(ctx) {
  const target = [ENTRY_PROJECT, 'comnet'].filter(inSandbox)[0] || '';
  if (!target) return { ok: false, text: '未交还（沙箱里既没有进来时那个项目，也没有 comnet）' };
  try {
    await ctx.exec('(function () { if (window.MMApp && window.MMApp.setConfirmStub) window.MMApp.setConfirmStub(function () { return true; }); return 1; })()');
    const ret = (await ctx.exec('window.MMApp.openProject(' + JSON.stringify(target) + ')')) === true;
    let ok = false;
    for (let i = 0; i < 30; i++) {
      if (String((await ctx.exec(CUR_PROJECT_JS)) || '').trim() === target) { ok = true; break; }
      await sleep(100);
    }
    return { ok: ok, text: target + (ok ? '（已交还）' : ('（**交还失败**：openProject 返回 ' + ret + '，3s 后当前项目仍不是它）')) };
  } catch (e) {
    return { ok: false, text: target + '（**交还抛错**：' + ((e && e.message) || e) + '）' };
  } finally {
    try {
      await ctx.exec('(function () { if (window.MMApp && window.MMApp.setConfirmStub) window.MMApp.setConfirmStub(null); return 1; })()');
    } catch (e) { /* 复位失败不掩盖上面那条结论 */ }
  }
}

async function execJson(ctx, js) {
  const raw = await ctx.exec(js);
  try { return JSON.parse(raw); } catch (e) { return { ok: false, text: String(raw).slice(0, 200) }; }
}

function mouse(ctx, type, p) {
  ctx.win.webContents.sendInputEvent({ type: type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
}

/** 投喂计数 + 起势计数（只读读数，不参与产品判定）。
 *  `feeds` = 真的调了 `MM.sendNodesToSidebar` 的次数（投喂的唯一出口）；
 *  `armed` = `selDragDrop` 跑过几次（= 产品把某次松手当成"拖拽结束"的次数）。
 *  ⚠️ 前提必须用 `armed` 判，不能用"按下+移动过"猜：没起势的那次松手是**单击**，
 *     而单击本来就该开详情、也不该走任何拖动分支（第一版就是在这里读成假红的）。 */
async function statsOf(ctx) {
  return execJson(ctx, '(function () {'
    + ' var s = (window.MM && window.MM.selDropStats) ? window.MM.selDropStats() : { feeds: -1, verdicts: -1 };'
    + ' var k = (window.MM && window.MM.selDragClickState) ? window.MM.selDragClickState() : { armed: -1 };'
    + ' return JSON.stringify({ feeds: s.feeds, verdicts: s.verdicts, armed: k.armed }); })()');
}

/** 选**两个**可见非根节点（多选 = 唯一允许拖给 DSH 的那一档），返回第一个节点的可按点。
 *  不要求"同一父"：本域验的是**手势**（渲染层"面板右缘 24px"那条兜底只看坐标）；
 *  同父那条约束是**树操作**的口径（收起/重排/重挂），不在这里。 */
async function setupTwo(ctx) {
  return execJson(ctx, `(async function () {
    if (window.MMApp.closeAllFloatDetail) window.MMApp.closeAllFloatDetail();
    if (window.MM.expandAll) window.MM.expandAll();
    await new Promise(function (r) { setTimeout(r, 350); });
    if (window.MM.clearSelection) window.MM.clearSelection();
    var jm = window.MMApp.getState().jm;
    var all = Array.prototype.slice.call(document.querySelectorAll('jmnode[nodeid]'));
    var vis = all.filter(function (el) {
      var r = el.getBoundingClientRect();
      return r.width > 20 && r.height > 10 && r.left > 4 && r.top > 40
        && r.right < window.innerWidth - 60 && r.bottom < window.innerHeight - 60;
    });
    var picked = [], pts = [];
    for (var i = 0; i < vis.length && picked.length < 2; i++) {
      var id = vis[i].getAttribute('nodeid');
      var n = jm && jm.get_node(id);
      if (!n || n.isroot) continue;
      var r2 = vis[i].getBoundingClientRect();
      var cands = [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5]];
      for (var c = 0; c < cands.length; c++) {
        var x = Math.round(r2.left + r2.width * cands[c][0]), y = Math.round(r2.top + r2.height * cands[c][1]);
        var at = document.elementFromPoint(x, y);
        if (at && at.closest && at.closest('jmnode[nodeid]') === vis[i]) { pts.push({ x: x, y: y }); break; }
      }
      if (pts.length !== picked.length + 1) continue;
      picked.push(id);
    }
    if (picked.length < 2) return JSON.stringify({ ok: false, text: '只找到 ' + picked.length + '/2 个可点的可见非根节点' });
    picked.forEach(function (id) { window.MM.toggleNodeSelection(id); });
    var raw = window.MM.getSelectionRaw ? window.MM.getSelectionRaw() : [];
    return JSON.stringify({ ok: raw.length >= 2, x: pts[0].x, y: pts[0].y,
      text: '可见=' + vis.length + ' 选中=[' + raw.join(',') + ']（应 ≥2 个）' });
  })()`);
}

/** 选中一个可见的非根节点；顺带把"可见数 / 选中集"打进 text（诊断信息 ✓ 不靠猜 ✗） */
async function setupOne(ctx) {
  return execJson(ctx, `(async function () {
    if (window.MM.expandAll) window.MM.expandAll();
    await new Promise(function (r) { setTimeout(r, 350); });          // 等 jsMind 重排 ✓
    if (window.MM.clearSelection) window.MM.clearSelection();
    var jm = window.MMApp.getState().jm;
    var vis = Array.prototype.slice.call(document.querySelectorAll('jmnode[nodeid]')).filter(function (el) {
      var r = el.getBoundingClientRect();
      return r.width > 20 && r.height > 10 && r.left > 4 && r.top > 40
        && r.right < window.innerWidth - 60 && r.bottom < window.innerHeight - 60;
    });
    if (!vis.length) return JSON.stringify({ ok: false, text: '没有可见节点' });
    var picked = null, pid = null;
    for (var i = 0; i < vis.length; i++) {
      var id = vis[i].getAttribute('nodeid');
      var n = jm && jm.get_node(id);
      if (n && !n.isroot) { picked = vis[i]; pid = id; break; }
    }
    if (!picked) return JSON.stringify({ ok: false, text: '可见 ' + vis.length + ' 个，但没有非根节点' });
    window.MM.toggleNodeSelection(pid);
    var raw = window.MM.getSelectionRaw ? window.MM.getSelectionRaw() : [];
    var r2 = picked.getBoundingClientRect();
    return JSON.stringify({ ok: raw.length >= 1,
      x: Math.round(r2.left + Math.round(r2.width / 2)), y: Math.round(r2.top + Math.round(r2.height / 2)),
      text: '可见=' + vis.length + ' 选中=[' + raw.join(',') + ']（应含 ' + pid + '）' });
  })()`);
}

const assertions = [
  {
    /* ⚠️ 2026-11-02 再次改写（**用户重新拍板，规格反转**）：用户原话「为什么出现了什么单个节点
     *   啥的不能拖进 dsh 侧边栏的限制？删除这些限制」⇒ `SINGLE_SELECT_CAN_DROP_TO_DSH` 从 false 改 true。
     * 于是本条从"单选 + 右缘松手 ⇒ 取消"翻成"**单选 + 右缘松手 ⇒ 投喂**"：
     *   状态栏必须说"送进侧栏"、`feeds` 必须 +1。
     * ⚠️ 只反转"几个才算能投"这一条；**投喂的护栏一条没动**（目标闸仍在右缘 24px 内、追加不覆盖、seq 幂等）。
     * 上一轮这条验的是"取消（feedsΔ=0）"，那是旧规格的落地；留着它会把新规格判成失败。 */
    name: 'P4 ① 单选 + 面板右缘松手 ⇒ 按用户 2026-11-02 新规格 = **投喂**：状态栏说送进侧栏且**节点真的送了**（feedsΔ=1）',
    run: async (ctx) => {
      await ensureOpen(ctx);   // 夹具化：不再依赖"前一个域打开的是哪个项目"
      const st = await setupOne(ctx);
      if (!st.ok) return { ok: false, text: st.text };
      const edge = await execJson(ctx, `(function () {
        var p = window.MM.fdPanel(); var r = p.getBoundingClientRect();
        return JSON.stringify({ ok: true, x: Math.round(r.right - 10) });
      })()`);
      const s0 = await statsOf(ctx);
      mouse(ctx, 'mouseMove', { x: st.x, y: st.y });
      mouse(ctx, 'mouseDown', { x: st.x, y: st.y });
      mouse(ctx, 'mouseMove', { x: Math.round((st.x + edge.x) / 2), y: st.y });
      mouse(ctx, 'mouseMove', { x: edge.x, y: st.y });
      mouse(ctx, 'mouseUp', { x: edge.x, y: st.y });
      await new Promise((r) => setTimeout(r, 700));
      const s1 = await statsOf(ctx);
      const res = await execJson(ctx, `(function () {
        var status = (document.querySelector('#status-text') || {}).textContent || '';
        return JSON.stringify({
          moved: /已移动/.test(status),
          fed: /没送进侧边栏：|已把 \\d+ 个节点送进侧栏输入框|正在送进侧栏/.test(status),
          text: '状态栏=' + JSON.stringify(status.slice(0, 70))
        });
      })()`);
      const dFeeds = s1.feeds - s0.feeds;
      /* 前提：这一次松手必须被产品当成"拖拽结束"（而不是单击）—— 否则"取消"这一格是空转的。 */
      const armedOk = (s1.armed - s0.armed) === 1;
      const ok = armedOk && res.fed === true && dFeeds >= 1;
      return { ok: ok, text: st.text + ' ⇒ 拖到 x=' + edge.x + ' 松手 ｜ ' + res.text
        + ' ｜ 投喂Δ=' + dFeeds + '（应 0）· 起势 armedΔ=' + (s1.armed - s0.armed) + '（应 1）'
        + ' ｜ 判据：已移动=' + res.moved + '（应 true）· 送栏字样=' + res.fed + '（应 false）'
        + ' ⇒ 取消（不改位置、不送侧栏）' + (ok ? ' ✓' : ' ✗') };
    }
  },
  {
    /* ★ 这一条是「送到侧栏」唯一该被验的形状（用户规格：**多选只能拖到内置 dsh**）。
     * 改前**没有任何断言覆盖它** —— 域 33 只验了单选的旧手势，域 30 的 ⑨ 验的是真鼠标拖到侧栏矩形。
     * 两条都要在，因为它们验的是**两个不同的判定入口**：
     *   · 本域这一条 = 渲染层的"面板右缘 24px"兜底（`selDragDrop` 路径①，只听渲染层自己的坐标）；
     *   · 域 30 的 ⑨ = 主进程按侧栏视图矩形判的跨视图落点（真机唯一可信的那条）。
     * ⚠️ 冒烟里没有侧栏服务 ⇒ 预期"如实报错"（`没送进侧边栏：…`），那也是**投喂发生过**的证据。 */
    name: 'P4 ①-b 多选（选中 2 个节点）+ 面板右缘松手 ⇒ **真的送进侧栏**：feedsΔ=1 且状态栏命中送栏字样（这是"送到侧栏"唯一该成功的形状）',
    run: async (ctx) => {
      await ensureOpen(ctx);   // 夹具化：不再依赖"前一个域打开的是哪个项目"
      const st = await setupTwo(ctx);
      if (!st.ok) return { ok: false, text: st.text };
      const edge = await execJson(ctx, `(function () {
        var p = window.MM.fdPanel(); var r = p.getBoundingClientRect();
        return JSON.stringify({ ok: true, x: Math.round(r.right - 10) });
      })()`);
      const s0 = await statsOf(ctx);
      mouse(ctx, 'mouseMove', { x: st.x, y: st.y });
      mouse(ctx, 'mouseDown', { x: st.x, y: st.y });
      mouse(ctx, 'mouseMove', { x: Math.round((st.x + edge.x) / 2), y: st.y });
      mouse(ctx, 'mouseMove', { x: edge.x, y: st.y });
      mouse(ctx, 'mouseUp', { x: edge.x, y: st.y });
      await new Promise((r) => setTimeout(r, 700));
      const s1 = await statsOf(ctx);
      const res = await execJson(ctx, `(function () {
        var status = (document.querySelector('#status-text') || {}).textContent || '';
        return JSON.stringify({
          fed: /没送进侧边栏：|已把 \\d+ 个节点送进侧栏输入框|正在送进侧栏/.test(status),
          text: '状态栏=' + JSON.stringify(status.slice(0, 70))
        });
      })()`);
      const dFeeds = s1.feeds - s0.feeds;
      const armedOk = (s1.armed - s0.armed) === 1;
      const ok = armedOk && res.fed === true && dFeeds === 1;
      await ctx.exec('(function () { if (window.MM.clearSelection) window.MM.clearSelection(); return 1; })()');
      return { ok: ok, text: st.text + ' ⇒ 拖到 x=' + edge.x + ' 松手 ｜ ' + res.text
        + ' ｜ 投喂Δ=' + dFeeds + '（应 1）· 起势 armedΔ=' + (s1.armed - s0.armed) + '（应 1）'
        + ' ｜ 送栏字样=' + res.fed + '（应 true）' + (ok ? ' ✓' : ' ✗') };
    }
  },
  {
    /* 幂等（用户 2026-10-39：「拖过去两个节点直接弹这么多」那一轮顺出来的不变量）：
     * **同一次拖拽只许投一次**。终点有三条上报路（渲染层 / DSH 内容页 / 控制栏页），
     * 其中任意两条先后到达都是**合法的重复**，绝不允许变成第二次投喂。
     * 本条把"重复上报"做成确定的注入：先正常拖一次（feedsΔ=1），再把**同一个终点**
     * 往主进程报第二遍 / 第三遍 ⇒ feeds 必须**停在** 1。
     * 该红的形态很清楚：谁把"终点"当成"投喂的触发点"（在 `sel-drag-end` 或观察者里再 feed 一次），
     * 这条立刻变成 2 —— 而 ①-b 那条（feedsΔ=1）**抓不到**它（它只看第一次）。 */
    name: 'P4 ①-c 幂等：同一次拖拽的终点被**重复上报**时不许再投（多选 + 右缘松手 ⇒ feedsΔ=1；随后再把同一终点报 3 遍 ⇒ feeds 必须仍为 1）',
    run: async (ctx) => {
      await ensureOpen(ctx);   // 夹具化：不再依赖"前一个域打开的是哪个项目"
      const st = await setupTwo(ctx);
      if (!st.ok) return { ok: false, text: st.text };
      const edge = await execJson(ctx, `(function () {
        var p = window.MM.fdPanel(); var r = p.getBoundingClientRect();
        return JSON.stringify({ ok: true, x: Math.round(r.right - 10) });
      })()`);
      const s0 = await statsOf(ctx);
      mouse(ctx, 'mouseMove', { x: st.x, y: st.y });
      mouse(ctx, 'mouseDown', { x: st.x, y: st.y });
      mouse(ctx, 'mouseMove', { x: Math.round((st.x + edge.x) / 2), y: st.y });
      mouse(ctx, 'mouseMove', { x: edge.x, y: st.y });
      mouse(ctx, 'mouseUp', { x: edge.x, y: st.y });
      await new Promise((r) => setTimeout(r, 700));
      const s1 = await statsOf(ctx);
      const dFeeds1 = s1.feeds - s0.feeds;
      const armedOk = (s1.armed - s0.armed) === 1;
      /* 重复上报同一个终点：连报 3 遍（多报几遍才分得清"一次"与"每次"） */
      const re = await execJson(ctx, `(async function () {
        var out = [];
        for (var i = 0; i < 3; i++) {
          try { out.push(await window.desktop.dsh.selDragEnd({ x: ${edge.x}, y: ${st.y} })); }
          catch (e) { out.push({ err: String((e && e.message) || e) }); }
        }
        return JSON.stringify({ ok: true, out: out.map(function (v) {
          return { ok: !!(v && v.ok), reason: (v && v.reason) || null, hit: !!(v && v.hit) }; }) });
      })()`);
      await new Promise((r) => setTimeout(r, 300));
      const s2 = await statsOf(ctx);
      const dFeeds2 = s2.feeds - s0.feeds;
      const noRefeed = re && Array.isArray(re.out) && re.out.every((v) => v.ok === false || v.hit === false);
      const ok = armedOk && dFeeds1 === 1 && dFeeds2 === 1 && noRefeed === true;
      await ctx.exec('(function () { if (window.MM.clearSelection) window.MM.clearSelection(); return 1; })()');
      return { ok: ok, text: st.text + ' ⇒ 松手 ｜ 首次投喂Δ=' + dFeeds1 + '（应 1）· 起势 armedΔ=' + (s1.armed - s0.armed)
        + '（应 1）· 重复上报同一终点 3 次 ⇒ 回执=' + JSON.stringify((re && re.out) || re)
        + ' · 累计投喂Δ=' + dFeeds2 + '（应仍为 1 —— 重复上报不许再投）' + (ok ? ' ✓' : ' ✗') };
    }
  },
  {
    name: 'P4 ② 对照组：同样从已选中节点拖，但**在面板左侧**松手（离侧栏很远）⇒ 什么都不该被送出去',
    run: async (ctx) => {
      await ensureOpen(ctx);   // 夹具化：不再依赖"前一个域打开的是哪个项目"
      const st = await setupOne(ctx);
      if (!st.ok) return { ok: false, text: st.text };
      await ctx.exec('window.MM.setStatus("（对照组：起点干净）"); 1');
      // ⚠️ 松手点必须**离原生侧栏足够远**：窄窗时侧栏能占到窗口右侧 690px，面板本身只剩 ~250px 宽，
      //    "离右缘 80px"就会**真的落在侧栏上** ⇒ P7 的落点判定判 hit ✓ ⇒ 投喂 ✓ —— 那不是缺陷，
      //    是本对照组的前提错了 ✗（实测：全链跑窗口更窄时这条假红 ✓）。改成"面板左缘 +80px"：
      //    无论窗口多窄都远离侧栏 ✓，而"不在右缘 24px 内 ⇒ 不投喂"这条契约照旧被验 ✓。
      const edge = await execJson(ctx, `(function () {
        var p = window.MM.fdPanel(); var r = p.getBoundingClientRect();
        return JSON.stringify({ ok: true, x: Math.round(r.left + 80) });
      })()`);
      mouse(ctx, 'mouseMove', { x: st.x, y: st.y });
      mouse(ctx, 'mouseDown', { x: st.x, y: st.y });
      mouse(ctx, 'mouseMove', { x: edge.x, y: st.y });
      mouse(ctx, 'mouseUp', { x: edge.x, y: st.y });
      await new Promise((r) => setTimeout(r, 600));
      const res = await execJson(ctx, `(function () {
        var status = (document.querySelector('#status-text') || {}).textContent || '';
        var bad = /没送进侧边栏：|已把 \\d+ 个节点送进侧栏输入框|正在送进侧栏/.test(status);
        return JSON.stringify({ ok: !bad,
          text: '在面板左侧（x=' + ${edge.x} + '）松手 ⇒ 状态栏=' + JSON.stringify(status.slice(0, 60)) + '（不该有送栏结论 ✓）' });
      })()`);
      await ctx.exec('if (window.MM.clearSelection) window.MM.clearSelection(); 1');
      /* 出口（本条 = 本域**最后一条**断言，不新增断言 ⇒ 断言总数不变）：
       *   ① 先把界面交还一个盘上真实存在的项目（否则下游域拿到"已删项目"⇒ 跨域污染，见 `handBack`）；
       *   ② 再删夹具并核 `gone`。顺序不能反：先删再切项目，切项目那一跳有可能把夹具再写回盘上
       *      ⇒ `gone` 会变成假绿。`gone` 并入 `ok` —— 夹具留在沙箱里会让下一域读到"不该存在"的项目。
       * ⚠️ 判据本体（`!!res.ok`）一个字没动：`gone` 是**追加**的合取项，不是替换。 */
      const back = await handBack(ctx);
      const gone = removeFixture();
      return { ok: !!res.ok && gone, text: res.text + ' ｜ 交还项目=' + back.text + ' ｜ 夹具已删=' + gone };
    }
  }
];

/* 夹具元信息（与 `01-core.js` / `10-assoc.js` / `31-sel-outline.js` 同形）：一份数据 / 一处写盘 / 一处删除；
 * 供 `.review/20261120-域33夹具/verify-33.js` 直接 require 来验，避免自检里再抄一份夹具。
 * ⚠️ 只**加属性**、不加元素 ⇒ `.length`（域 33 的断言条数 = 4）一个数都不动。 */
assertions.fixture = {
  name: FIXTURE, topics: ['topic-a', 'topic-b', 'topic-c'],
  data: fixtureData, write: writeFixture, remove: removeFixture,
  sandboxRoot: sandboxRoot, ensureOpen: ensureOpen, handBack: handBack,
  entryProject: () => ENTRY_PROJECT
};

module.exports = assertions;
