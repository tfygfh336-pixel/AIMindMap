/* ============================================================
 * scripts/smoke/25-related-view.js — 关联节点可视化（功能 2）
 * ------------------------------------------------------------
 * 覆盖四条，都是**几何或机制**级证据（不是"看起来做了"）：
 *   1) 详情的「关联笔记」区有「展示关联节点」按钮；点它之后：关联节点被高亮、其余被轻微虚化、
 *      并且**视口缩放到刚好框住**它们（判据是屏幕几何：目标节点的矩形都落在面板内，
 *      且贴合度足够 —— 只判"都在里面"会被"缩得太小"骗过 ✗）
 *   2) 关系层**随导图同变换**：改一次视图变换后，线的端点在**屏幕坐标**上仍贴合两端节点
 *      （这正是"忘了把 SVG 挂进 fdViewEls()"会露馅的地方 ✗）
 *   3) 点线 ⇒ 打开那篇关联笔记，且位置**取决于鼠标点击位置**（大锁钉住，不跟导图跑）
 *      —— 与"从入口原位打开"是两种位置来源，这里判的是**离点击点足够近**
 *   4) 退出（Esc）⇒ 高亮/虚化类被清干净、线层清空（**不留残影**：下次展示前是干净状态）
 *
 * 数据：【2026-11-22 起**自带夹具**】关联笔记与链接都由夹具提前放进**冒烟沙箱副本**
 * （`zz-smoke-35-rel`，见下面「夹具」那一段），不再吃"前一个域留下的项目"。
 * `ctx.runCli` 与主进程的 PROJECTS_DIR 都已被 AI_MINDMAP_PROJECTS_DIR 指向沙箱 —— 不碰真实数据 ✓
 * ============================================================ */
'use strict';

/* ⚠️ **域号订正（2026-11-22）**：本文件是 `scripts/smoke/25-related-view.js`（域 **25**）。
 *   上游任务单写作"域 35 / `scripts/smoke/35-*.js`"，实测**连跑变红的那三条断言属于本文件**：
 *   `35-rel-edit.js` 的 6 条全是「关联信息**编辑条**」，它自己建链接、自己建关联笔记，
 *   **不依赖**预先存在的 `links` / `assoc` ⇒ 把夹具做在 35 上，这三条红一条都不会变。
 *   取证与逐条读数：`.review/20261122-域35/RUNLOG.md` §0（判据脚本 `verify-25.js` 同目录）。 */

const fs = require('fs');
const path = require('path');
/** 写盘**唯一出口**（门禁 S2：受管文本只有一个写出口）—— 夹具也不自己写第二份原子写 */
const { writeFileAtomic } = require('../../src/data-store.js');

/* ================= 夹具（沙箱项目；收尾删干净） =================
 * 【2026-11-22 夹具化】本域原来**一次都不 openProject** ⇒ 它跑在"前一个域留下的那个项目"上
 * （`SMOKE_ONLY=25` 时那正好是预热域 `01-core.js` 交还的 `comnet`），而且只用 CLI 现造**半件**数据
 * （一篇按"运行时挑到的两个节点"建的关联笔记）。三条断言因此**依赖前序域交还的项目内容**：
 *   · ①「高亮集 == `relatedMembers()` ∪ 当前节点」—— 要有**至少一个真实关联成员**，否则 `want`
 *     与 `got` 只剩当前节点、`hasB` 恒假（冒烟实测报 `高亮集=md-root（应为 md-root,md-root）含第二个节点=false`）；
 *   · ②「关系线随导图变换」—— 要有**关系边**才画得出线（前序交还的那棵树里那些节点**没有链接**
 *     ⇒ `关系层里没有线`）；
 *   · ③「点线 ⇒ 打开那篇关联笔记」—— 命中层的热区必须带 `data-assoc`，即那条边得挂在**一篇关联笔记**上
 *     （⇒ `命中层里没有可点的线（热区 0 条 / 带 assoc 0 条）`）。
 * ⇒ 改法：**自带夹具** `zz-smoke-35-rel`（自建、自开、自收），形状只满足这三条判据的前提：
 *   · 两个**互相有关系**的节点（都可见）：`topic-a`（第 1 层主题）与 `topic-a-1`（它的子节点）
 *     —— 而 DFS 前序遍历里**前两个非根节点正好就是它们**（断言 ① 的 pick 就是按这个顺序取的）；
 *   · 一条真实的 `links`：`topic-a` → `topic-a-1`（同项目内的有向边，带 caption）；
 *   · 一篇真实的 `assoc`：成员 = 这两个节点，且**只有一篇**
 *     （⚠️ 恰好一篇是硬前提：`onLineClick` 只取 `assocIds[0]`，而 `data-assoc` 是 `join(',')`
 *      ⇒ 两篇以上时断言 ③ 的 `st.assocId === c.assoc` 必假）；
 *   · 另有一支**无关联**的 `topic-b / topic-b-1`：断言 ① 的「虚化」那半（`dims.length > 0`）需要它。
 * 三条纪律（照 `10-assoc.js` / `31-sel-outline.js` / `33-*.js` / `34-*.js` 已落地的写法）：
 *   ① 夹具写进冒烟沙箱（`AI_MINDMAP_PROJECTS_DIR`，`main.js` 在 `--smoke` 下注入）；
 *      **缺失或指向真 `projects/` ⇒ 抛**（宁可红，也不许把测试数据写进真实数据）；
 *   ② 每条断言开头 `ensureOpen(ctx)`（夹具化之后不再依赖"前一个域打开的是哪个项目"）；
 *   ③ **末条断言的出口**：先 `handBack` 交还一个盘上真实存在的项目，**再** `removeFixture()`，
 *      并把 `gone` 并入 `ok`（顺序反了会让"切项目时的自动保存"把夹具再写回盘上 ⇒ `gone` 假绿）；
 *   ④ 文件尾 `assertions.fixture = {…}`（与 `01-core.js` / `10-assoc.js` / `31-*.js` 同形，
 *      供 `.review/20261122-域35/verify-25.js` 直接 require 来验，避免自检里再抄一份夹具）。
 * ⚠️ **节点名依旧不写死、节点也不自造**（原文那两条教训仍然成立）：挑节点仍从**界面当前的树**里取，
 *   夹具只保证"取到的那两个一定有关系"、"另有一支一定没关系"。 */
const FIXTURE = 'zz-smoke-35-rel';

/** 夹具里那篇关联笔记的标题（与夹具化之前 `seed()` 用的**同一个**标题 ⇒ 报文与读数口径不变） */
const TITLE = '冒烟探针·功能2：握手与可靠传输';

/** 夹具树（`zz-` 前缀 = 冒烟夹具的约定；**5 个节点** ≪ `renderer/viewport-cull.js` 的 `MIN_NODES`
 *  ⇒ 视口裁剪一律不介入，"可见"由构造保证）。 */
function fixtureData() {
  return {
    meta: { name: FIXTURE, author: '', version: '0.0.0', formatVersion: 2 },
    format: 'node_tree',
    data: {
      id: 'root', topic: '根（冒烟夹具 · 关联节点）', expanded: true,
      children: [
        {
          id: 'topic-a', topic: '主题甲（冒烟夹具 · 第 1 层）', expanded: true,
          // ↓ 那条"关系线"的来源：同项目内的有向边（`links` 落在**节点**上，不在 `data` 里）
          links: [{ project: FIXTURE, id: 'topic-a-1', caption: '冒烟夹具：甲与甲·子一互为关联' }],
          children: [{ id: 'topic-a-1', topic: '甲·子一（冒烟夹具）', expanded: true }]
        },
        {
          id: 'topic-b', topic: '主题乙（冒烟夹具 · 无关联）', expanded: true,
          children: [{ id: 'topic-b-1', topic: '乙·子一（冒烟夹具）', expanded: true }]
        }
      ]
    },
    // ↓ 那篇关联笔记：断言 ③ 打开的就是它（`data-assoc` = 它的 id，`assocId` 必须逐字相等）
    assoc: [{
      id: 'a-smoke35rel',
      title: TITLE,
      members: [{ project: FIXTURE, id: 'topic-a' }, { project: FIXTURE, id: 'topic-a-1' }],
      note: '<p><strong>先建连</strong>，再在其上做可靠传输。</p>'
    }]
  };
}

/** 夹具里的全部 id（`ensureOpen` 的形态闸门按它逐个核"真的渲染出来了"） */
const FIXTURE_IDS = ['root', 'topic-a', 'topic-a-1', 'topic-b', 'topic-b-1'];

let PICK = [];   // [nodeA, nodeB]，由第 1 条断言运行时挑好
/** 入口前置的读数（`ensureOpen` 写它；只进报文，不参与任何判据） */
let ENTRY = '';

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
  } catch (e) { return false; }
}

/** 进来时开着哪个项目（只在**出口交还**时用；本条判据一个字节都不读它）。 */
let ENTRY_PROJECT = '';

/** 当前打开的项目名（**一处实现**：`ensureOpen` 与 `handBack` 都读它，别各写一份表达式） */
const CUR_PROJECT_JS = '(function () { var s = window.MMApp.getState(); return (s && s.project && s.project.name) || ""; })()';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 形态闸门：**当前打开的就是夹具那一棵树，且 5 个节点真的都渲染出来了**。
 *  为什么要 `expandAll`：打开项目**只展开根**（`app-core.js` 的 `collapseBelowRoot`）⇒ 第 1 层主题的
 *  子树一开始是**收起**的，而这三条判据的前提是"两个关联节点都**可见**"（收起的节点几何是 0×0，
 *  `app-related.js` 的 `rectOf` 会把它们当"没渲染"⇒ 线不画、高亮也落不上）。"用户也只能点到看得见的
 *  节点"⇒ 夹具的职责就是把它们摆到画面上（与 `34-user-paths.js` / `37-*.js` 的 `prep()` 同一做法）。
 *  判据三项：① 项目名对；② `jm.mind.nodes` 里 5 个 id 都在；③ 每个 id 的 `jmnode` 元素都在、且
 *  `getBoundingClientRect` 真有尺寸（元素在但 0×0 = 折叠在里面的，等于不可见 ⇒ 不算）。 */
const FIXTURE_SHAPE_JS = `(function () {
  var app = window.MMApp, MM = window.MM;
  var s = app && app.getState ? app.getState() : null;
  var jm = s && s.jm;
  var ids = ${JSON.stringify(FIXTURE_IDS)};
  var name = (s && s.project && s.project.name) || '';
  if (!jm) return JSON.stringify({ ok: false, project: name, text: '没有 jm（项目还没打开）' });
  if (MM.expandAll) MM.expandAll();
  if (MM.centerOnRoot) MM.centerOnRoot();
  var missing = [], noEl = [], zero = [];
  ids.forEach(function (id) {
    var n = jm.get_node ? jm.get_node(id) : ((jm.mind && jm.mind.nodes) ? jm.mind.nodes[id] : null);
    if (!n) { missing.push(id); return; }
    var el = document.querySelector('jmnode[nodeid="' + id + '"]');
    if (!el) { noEl.push(id); return; }
    var r = el.getBoundingClientRect();
    if (!(r.width > 4 && r.height > 4)) zero.push(id + '=' + Math.round(r.width) + 'x' + Math.round(r.height));
  });
  var ok = name === ${JSON.stringify(FIXTURE)} && !missing.length && !noEl.length && !zero.length;
  return JSON.stringify({ ok: ok, project: name, missing: missing, noEl: noEl, zero: zero,
    text: '项目=' + name + ' 缺节点=' + JSON.stringify(missing) + ' 没元素=' + JSON.stringify(noEl)
      + ' 元素0尺寸=' + JSON.stringify(zero) });
})()`;

/** 确认"当前打开的就是夹具、而且夹具要验的画面真的在屏幕上"；不是就打开它。
 *  · **沙箱里还没有这份夹具 ⇒ 先写**（有就不重写 —— 重写会抹掉前面断言留下的状态）；
 *  · 顺便记下"离开的是哪个项目"⇒ 出口交还它（见 `handBack`）；
 *  · 打不开 / 形态不对 ⇒ **响亮抛**（`main.js` 会记成 `THREW: …`）：不许让断言以"找不到线/高亮集不对"
 *    那种错形状红掉 —— 那会把"夹具没摆好"误读成"产品没这个能力"。 */
async function ensureOpen(ctx) {
  const root = sandboxRoot();   // 缺环境变量 / 指向真 projects/ ⇒ 这里抛（写夹具之前就把闸门立住）
  if (!fs.existsSync(path.join(root, FIXTURE, FIXTURE + '.json'))) writeFixture();
  const cur = String((await ctx.exec(CUR_PROJECT_JS)) || '').trim();
  if (cur !== FIXTURE) {
    if (!ENTRY_PROJECT) ENTRY_PROJECT = cur;
    /* 切项目要过一道 `confirmDiscardIfDirty`（`renderer/app-actions.js` 的 `openProject`）：
     * 上一域若在界面上留下未保存改动，无头跑里**没人回答那个模态** ⇒ 整轮挂住。
     * 这里只为**打开夹具**这一拍装桩、装完立刻复位（`03`/`10`/`33`/`34` 各域同一做法）。 */
    await ctx.exec(
      '(function () {'
      + ' window.__origConfirm25 = window.confirm;'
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
        + ' window.confirm = window.__origConfirm25; delete window.__origConfirm25;'
        + ' if (window.MMApp && window.MMApp.setConfirmStub) window.MMApp.setConfirmStub(null);'
        + ' return 1; })()'
      );
    }
    for (let i = 0; i < 40; i++) {
      if (String((await ctx.exec(CUR_PROJECT_JS)) || '').trim() === FIXTURE) break;
      await sleep(100);
    }
    if (String((await ctx.exec(CUR_PROJECT_JS)) || '').trim() !== FIXTURE) {
      throw new Error('夹具项目打不开：openProject(' + FIXTURE + ') 返回 ' + opened
        + '，4s 后当前项目仍不是它 ⇒ 采不到要验的画面，判红（不静默跳过）');
    }
    ENTRY = opened ? 'fixture-opened' : 'fixture-already';
  } else if (!ENTRY) {
    ENTRY = 'fixture-already';
  }
  /* 形态：展开到"全都看得见"之后再核一次（`expandAll` 之后要等一拍重排 ⇒ 轮询到成立为止） */
  let last = null;
  for (let i = 0; i < 30; i++) {
    last = await execJson(ctx, FIXTURE_SHAPE_JS);
    if (last && last.ok) {
      await sleep(120);   // 重排落地（线/高亮都是 rAF 里画的）后才把画面交给断言
      return { opened: cur !== FIXTURE, current: FIXTURE, text: last.text };
    }
    await sleep(100);
  }
  throw new Error('夹具画面摆不出来（' + FIXTURE + '）：' + ((last && last.text) || '读数拿不到')
    + ' ⇒ 三条判据的前提不成立，判红（不静默跳过；先查夹具结构 / 打开后是否被折叠或裁剪）');
}

/** 沙箱里有没有这个项目（交还目标必须**盘上真实存在**，否则 `openProject` 只会静默失败） */
function inSandbox(name) {
  try {
    if (!name) return false;
    return fs.existsSync(path.join(sandboxRoot(), name, name + '.json'));
  } catch (e) { return false; }
}

/** 出口：把界面**交还**给一个盘上真实存在的项目（优先进来时那个，其次 `comnet`）。
 * 为什么需要（不是洁癖，是**跨域污染**）：本域自己开了一个项目、又把它**删掉**了 ⇒ 若就这么收尾，
 *   下游域看到的是一个盘上已不存在的项目（它们也会读 `getState().project.name` 再真调
 *   `app.related(<name>, id)` 之类的 IPC ⇒ 拿不到数据而被自己的判据判红）。那是**我们**造成的。
 * 两处细节（照 `31-sel-outline.js` / `33-*.js` / `34-*.js` 的先例）：
 *   ① 脏状态下切项目会走守卫 `confirmDiscardIfDirty`（同步确认框）⇒ 无头跑里没人回答会**卡死**
 *      ⇒ 先 `MMApp.setConfirmStub(()=>true)`（自动化唯一的打桩口），用完**复位**；
 *      （夹具展开过全树 ⇒ 内存里 `expanded` 变了 = 有未保存改动 ⇒ 这一跳一定会走到守卫。）
 *   ② 目标项目盘上不存在 ⇒ 不切、如实打印。
 * 判"交还成功"读的是**界面真换过去了**（轮询当前项目名），不是 `openProject` 的返回值自证 ✓ */
async function handBack(ctx) {
  const target = [ENTRY_PROJECT, 'comnet'].filter(inSandbox)[0] || '';
  if (!target) return { ok: false, text: '未交还（沙箱里既没有进来时那个项目，也没有 comnet）' };
  try {
    await ctx.exec('(function () { if (window.MMApp && window.MMApp.setConfirmStub) window.MMApp.setConfirmStub(function () { return true; }); return 1; })()');
    const ret = (await ctx.exec('window.MMApp.openProject(' + JSON.stringify(target) + ')')) === true;
    for (let i = 0; i < 60; i++) {
      if (String((await ctx.exec(CUR_PROJECT_JS)) || '').trim() === target) {
        return { ok: true, text: target + '（已交还）' };
      }
      await sleep(100);
    }
    return { ok: false, text: target + '（**交还失败**：openProject 返回 ' + ret + '，6s 后当前项目仍不是它）' };
  } catch (e) {
    return { ok: false, text: target + '（**交还抛错**：' + ((e && e.message) || e) + '）' };
  } finally {
    try {
      await ctx.exec('(function () { if (window.MMApp && window.MMApp.setConfirmStub) window.MMApp.setConfirmStub(null); return 1; })()');
    } catch (e) { /* 复位失败不掩盖上面那条结论 */ }
  }
}

/** 夹具自带那篇关联笔记 ⇒ **不再运行时造**（运行时再造一篇会让它变成"第二篇"，
 *  而 `onLineClick` 只取 `assocIds[0]`、`data-assoc` 却是 `join(',')` ⇒ 断言 ③ 的
 *  `st.assocId === c.assoc` 必假 ✗）。这里只**核一遍**它在盘上、且成员正好是这两个节点：
 *  夹具坏了要**响亮**说出来（静默跑下去会以判据红的面目出现，误导排查方向）。
 *  ⚠️ 返回形状与夹具化之前那个 `seed()` **完全一致**（`{ok, text}`）⇒ 断言体里调用它的那两行
 *     一个字节都不用改（判据不动，见 `.review/20261122-域35/RUNLOG.md` §5）。 */
function seed(ctx, a, b) {
  try {
    const raw = JSON.parse(ctx.runCli(['assoc-list', FIXTURE, '--json', '--raw']));
    const mine = (raw.raw || []).filter((x) => x && x.title === TITLE
      && (x.members || []).some((m) => m && m.id === a)
      && (x.members || []).some((m) => m && m.id === b));
    if (mine.length !== 1) {
      return { ok: false, text: '夹具里的关联笔记不是恰好 1 篇（实测 ' + mine.length
        + ' 篇，成员 ' + a + ',' + b + '）⇒ 夹具坏了或没写进沙箱（见本文件头的「夹具」说明）' };
    }
    return { ok: true, text: '' };
  } catch (e) {
    return { ok: false, text: 'seed 失败：' + String((e && e.message) || e).replace(/\s+/g, ' ').slice(0, 300) };
  }
}

/** 轮询等待（渲染有异步 IPC） */
async function waitFor(ctx, js, tries) {
  let last = '';
  for (let i = 0; i < (tries || 40); i++) {
    last = await ctx.exec(js);
    try { if (JSON.parse(last).ok) return last; } catch (e) { /* 继续等 */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  return last;
}

/** 在渲染层执行并解析 JSON（失败时把原文当诊断） */
async function execJson(ctx, js) {
  const raw = await ctx.exec(js);
  try { return JSON.parse(raw); } catch (e) { return { ok: false, text: String(raw).slice(0, 200) }; }
}

const assertions = [
  {
    name: '关联节点：详情按钮「展示关联节点」⇒ 高亮关联节点 + 虚化其余 + 缩放到刚好框住（屏幕几何判定）',
    /* 入口前置（**自建前置**，不是放宽判据）：本域要"界面里开着的就是**带关联的那棵树**" ——
     * 断言 ① 的 pick 是从**界面当前的树**里取的，而关系边（`links`）与关联笔记（`assoc`）来自
     * **盘上那份项目** ⇒ 两个前提对不上时判据必然红（实测：过滤运行里树里只剩 2 个节点、
     * ⑦c 读到"线=0 高亮=0"，而单跑本域是全绿 ⇒ 定性是**顺序/状态依赖**）。
     * 【2026-11-22 夹具化】处置 = 自己那一份夹具项目（`zz-smoke-35-rel`，见文件头「夹具」）：
     * `run` 第一句的 `ensureOpen` 负责**写 / 开 / 核形态**（打不开或形态不对就响亮抛，
     * 不以判据红的面目出现），下面这三条判据一个字节都不动 ✓。
     * 随后**先把别的域留下的浮动详情框收干净**：后面点的是
     * `document.querySelector('.rel-show-btn')`（文档里**第一个**圆钮），而隐藏旧框的圆钮也住在
     * 同一个卫星浮层里 ⇒ 不收干净就可能点到别人家的钮（`34-*.js` 记过同款坑；本条的 `waitFor`
     * 已只认"可见那个框"的圆钮，这里把"浮层里只剩我们那一个"也补齐）。 */
    run: async (ctx) => {
      await ensureOpen(ctx);
      await ctx.exec(`(function () {
        if (window.MMApp && window.MMApp.closeAllFloatDetail) window.MMApp.closeAllFloatDetail();
        return 1;
      })()`);
      // ① 运行时挑两个**真实存在**的节点（理由见文件头：写死会顺序依赖、自造进不了界面内存）
      const pick = await execJson(ctx, `(function () {
        var jm = window.MMApp.getState().jm, out = [];
        (function walk(n) {
          if (!n) return;
          if (n.id && n.id !== 'root' && out.length < 2 && out.indexOf(n.id) < 0) out.push(n.id);
          (n.children || []).forEach(walk);
        })(jm.get_node('root'));
        return JSON.stringify({ ok: out.length === 2, text: out.join(',') });
      })()`);
      if (!pick.ok) return { ok: false, text: '挑不到两个节点：' + pick.text };
      PICK = pick.text.split(',');
      const s = seed(ctx, PICK[0], PICK[1]);
      if (!s.ok) return { ok: false, text: s.text };
      // ② 打开第一个节点的详情（会从磁盘重拉关联笔记并同步进内存 ✓）
      await ctx.exec(`(function () {
        var app = window.MMApp, jm = app.getState().jm, n = jm.get_node(${JSON.stringify(PICK[0])});
        if (n) app.showDetail(n);
        return 1;
      })()`);
      // 等按钮出现（详情内容是异步拉的）
      const btn = await waitFor(ctx, `(function () {
        // 只认**可见那个**框（域与域之间会留下隐藏的旧框 —— 34-域记过同款坑 ✓）
        var boxes = Array.prototype.slice.call(document.querySelectorAll('.float-detail'));
        var boxEl0 = null;
        for (var bi = 0; bi < boxes.length; bi++) {
          var q0 = boxes[bi].getBoundingClientRect();
          if (boxes[bi].style.display !== 'none' && q0.width > 40 && q0.height > 40) { boxEl0 = boxes[bi]; break; }
        }
        var b = (boxEl0 && MM.fdRelShowBtnOf) ? MM.fdRelShowBtnOf(boxEl0) : document.querySelector('.rel-show-btn');
        if (!b) return JSON.stringify({ ok: false, text: '还没有 .rel-show-btn' });
        // ★ 用户 2026-10-08「关联视图去哪里了？」⇒ 只验存在不够 ✗：必须真的**看得见** ✓
        //   （有面积 + 落在面板内 —— 同型的坑刚在 ① 上踩过：类名在、样式不生效 ✓）
        var r = b.getBoundingClientRect();
        var p = (window.MM.fdPanel ? window.MM.fdPanel() : null);
        var pr = p ? p.getBoundingClientRect() : null;
        var area = r.width > 8 && r.height > 8;
        var inside = !!pr && r.left >= pr.left - 2 && r.right <= pr.right + 2 && r.top >= pr.top - 2 && r.bottom <= pr.bottom + 2;
        // ★ 命中测试：rect 对 overflow 裁切是**盲的**（本工程实测：被裁掉的圆钮 rect 看着"在框外、在面板内"，
        //   而 elementFromPoint 点不到、真帧 0 像素）⇒ 可见性必须叠加这一条 ✓
        var cx = Math.round(r.left + r.width / 2), cy = Math.round(r.top + r.height / 2);
        var at = document.elementFromPoint(cx, cy);
        var hitSelf = !!(at && at.closest && at.closest('.rel-show-btn') === b);
        // ★ 圆形判定（用户 2026-10-08 第二批："变成一个圆形按钮浮在节点详情左边" ✓）
        var cs = window.getComputedStyle(b);
        // ★ 不遮挡节点详情框（用户 2026-10-08 第二批 ✗）：圆钮必须在框的**横向之外** ✓
        //   ⚠️ 圆钮已搬进**卫星浮层**（与框同级）⇒ \`b.closest('.float-detail')\` 永远为 null ✗，
        //   必须用「框 ↔ 圆钮」的映射反查它**自己**那个框（MM.fdBoxOfSatellite ✓）
        var bx = MM.fdBoxOfSatellite ? MM.fdBoxOfSatellite(b) : null;
        var bq = bx ? bx.getBoundingClientRect() : null;
        var outsideBox = !!bq && (r.right <= bq.left + 1 || r.left >= bq.right - 1);
        var radius = cs.borderTopLeftRadius || '';
        var round = (radius === '50%' || parseFloat(radius) >= Math.min(r.width, r.height) / 2 - 1);
        return JSON.stringify({ ok: !!area && !!inside && hitSelf && round && outsideBox,
          text: '按钮=' + (b.textContent || '').trim() + ' 面积=' + Math.round(r.width) + 'x' + Math.round(r.height)
            + ' 在面板内=' + inside + ' 命中圆钮=' + hitSelf + ' 圆形=' + round + ' 圆角=' + radius
            + ' 在框外(不遮挡)=' + outsideBox + ' 档=' + (b.getAttribute('data-place') || '') });
      })()`);
      let o = JSON.parse(btn);
      if (!o.ok) return { ok: false, text: o.text };
      // 点它
      await ctx.exec(`(function () { var b = document.querySelector('.rel-show-btn'); if (b) b.click(); return 1; })()`);
      const res = await waitFor(ctx, `(function () {
        var MM = window.MM;
        var panel = MM.fdPanel ? MM.fdPanel() : null;   // 权威口径：视图层自己的面板（不猜选择器）
        var p = panel ? panel.getBoundingClientRect() : null;
        var hits = Array.prototype.slice.call(document.querySelectorAll('jmnode.mm-rel-hit'));
        var dims = document.querySelectorAll('jmnode.mm-rel-dim');
        var svg = document.querySelector('#mm-rel-layer');
        if (!hits.length) return JSON.stringify({ ok: false, text: '还没有 .mm-rel-hit（高亮没生效）' });
        if (!p) return JSON.stringify({ ok: false, text: 'MM.fdPanel() 拿不到面板' });
        // ① 每个高亮节点都应在面板内（"刚好展示"的必要条件）
        var out = 0, L = Infinity, T = Infinity, R = -Infinity, B = -Infinity;
        hits.forEach(function (el) {
          var r = el.getBoundingClientRect();
          L = Math.min(L, r.left); T = Math.min(T, r.top); R = Math.max(R, r.right); B = Math.max(B, r.bottom);
          if (r.left < p.left - 2 || r.right > p.right + 2 || r.top < p.top - 2 || r.bottom > p.bottom + 2) out++;
        });
        // ② 贴合度：并集应占据面板的相当一部分（否则就是"缩得太小"，看着像框住了其实没利用空间）
        var span = Math.max((R - L) / p.width, (B - T) / p.height);
        var st = MM.getPanState();
        var fitOk = (out === 0) && (span >= 0.55 || st.s >= 3.9);
        return JSON.stringify({
          ok: fitOk && dims.length > 0 && !!svg && Number(svg.dataset.count) > 0,
          text: '高亮=' + hits.length + ' 虚化=' + dims.length + ' 线=' + (svg ? svg.dataset.count : '无')
            + ' 越界=' + out + ' 占比=' + span.toFixed(2) + ' s=' + st.s.toFixed(2)
            // 尺寸一并记（排查"线/节点跑到视口外"时必须先知道这两个数谁大）
            + ' 面板=' + Math.round(p.width) + 'x' + Math.round(p.height)
            + ' 窗口=' + window.innerWidth + 'x' + window.innerHeight
            + ' 面板位置=(' + Math.round(p.left) + ',' + Math.round(p.top) + ')'
        });
      })()`);
      o = JSON.parse(res);
      // 再补一条：高亮集合必须等于模型成员 **∪ 当前节点**（当前节点也高亮，它是星形中心）。
      // 注意不能只比成员集 —— 实测第一版就是漏了当前节点而被判红（断言自己写错，不是功能错）
      const setChk = await execJson(ctx, `(function () {
        var jm = window.MMApp.getState().jm, MM = window.MM;
        var want = MM.relatedMembers().concat([${JSON.stringify(PICK[0])}]).sort().join(',');
        var got = Array.prototype.slice.call(document.querySelectorAll('jmnode.mm-rel-hit'))
          .map(function (el) { return el.getAttribute('nodeid'); }).sort().join(',');
        var hasB = got.indexOf(${JSON.stringify(PICK[1])}) >= 0;
        return JSON.stringify({ ok: want === got && hasB, text: '高亮集=' + got + '（应为 ' + want + '）含第二个节点=' + hasB });
      })()`);
      return { ok: !!o.ok && !!setChk.ok, text: '入口前置=' + ENTRY + ' ｜ ' + o.text + ' ｜ ' + setChk.text };
    }
  },
  {
    name: '关联节点：关系线随导图变换（缩放/平移后，线的端点**落在两端节点矩形边界上**，到矩形 ≤ 6px 且在框内）',
    run: async (ctx) => {
      await ensureOpen(ctx);   // 夹具化：不再吃"前一个域打开的是哪个项目"
      // 先把视图改到一个"随便但不规则"的变换：线若没挂进 fdViewEls()，端点必然错位 ox*(1-s)
      await ctx.exec(`window.MM.setViewTransform({ s: 0.8, x: 60, y: 40 }); 1`);
      await ctx.exec(`window.MM.redrawRelatedLines(); 1`);
      const res = await execJson(ctx, `(function () {
        var svg = document.querySelector('#mm-rel-layer');
        if (!svg) return JSON.stringify({ ok: false, text: '没有 #mm-rel-layer' });
        var lines = svg.querySelectorAll('path.mm-rel-line');
        if (!lines.length) return JSON.stringify({ ok: false, text: '关系层里没有线' });
        // 线自身的"逻辑坐标"取自 d 属性；用 getScreenCTM 换算到屏幕，与节点自身的屏幕矩形比
        var bad = [], maxErr = 0;
        for (var i = 0; i < lines.length; i++) {
          var p = lines[i], d = p.getAttribute('d');
          var m = d.match(/^M([-\\d.]+),([-\\d.]+) L([-\\d.]+),([-\\d.]+)$/);
          if (!m) { bad.push('d格式=' + d); break; }
          var a = document.querySelector('jmnode[nodeid="' + p.getAttribute('data-rel-a') + '"]');
          var b = document.querySelector('jmnode[nodeid="' + p.getAttribute('data-rel-b') + '"]');
          if (!a || !b) { bad.push('端点节点找不到'); break; }
          var ctm = p.getScreenCTM();
          function toScreen(x, y) {
            var q = svg.createSVGPoint(); q.x = Number(x); q.y = Number(y);
            var s = q.matrixTransform(ctm); return { x: s.x, y: s.y };
          }
          var s1 = toScreen(m[1], m[2]), s2 = toScreen(m[3], m[4]);
          var r1 = a.getBoundingClientRect(), r2 = b.getBoundingClientRect();
          /* 端点该落在**节点矩形的边界上**（2026-10-30 收口批的口径订正 —— 原判据把旧行为写死了）：
           *   关系线端点已统一成内核的端点规则（MMDiagram.relationsOf = route.autoPorts +
           *   route.portPoint，与图里每条直连边同一个函数）⇒ 落在节点框**边界**上，**不是**中心。
           * 原来判"端点 ≈ 节点中心（≤6px）"：真实项目 24 对实测，改前 48/48 个端点离边界 32–56px，
           * 改后 0/48（到矩形距离 0.00px）⇒ 那条判据钉的是旧的错误行为，不是"端点该在哪"。
           * ⇒ 现在判两件：① 端点到**节点矩形**的距离 ≤ 6px；② 端点落在该矩形内/边界上（±1px）。
           * 判别力**没变松**：线没挂进 fdViewEls() 时端点整体错位 ox*(1-s)、张冠李戴时端点在别的节点旁
           * ⇒ ①和②都爆炸（本目录的 inject-smoke.js 真跑过：端点整体偏 30px ⇒ 本断言红）。 */
          function toRectDist(p, r) {
            var dx = Math.max(r.left - p.x, p.x - r.right, 0);
            var dy = Math.max(r.top - p.y, p.y - r.bottom, 0);
            return Math.hypot(dx, dy);
          }
          function inRect(p, r) {
            return p.x >= r.left - 1 && p.x <= r.right + 1 && p.y >= r.top - 1 && p.y <= r.bottom + 1;
          }
          var e1 = toRectDist(s1, r1), e2 = toRectDist(s2, r2);
          var o1 = inRect(s1, r1), o2 = inRect(s2, r2);
          maxErr = Math.max(maxErr, e1, e2);
          if (e1 > 6 || e2 > 6 || !o1 || !o2) {
            bad.push('第' + i + '条：到节点矩形距离 ' + Math.max(e1, e2).toFixed(1) + 'px'
              + ((!o1 || !o2) ? '，且端点落在节点矩形**外**' : ''));
          }
        }
        return JSON.stringify({ ok: bad.length === 0, text: '线=' + lines.length + ' 最大"端点到节点矩形"误差='
          + maxErr.toFixed(1) + 'px'
          + (bad.length ? ' ✗ ' + bad.slice(0, 2).join('；') : '') });
      })()`);
      return { ok: !!res.ok, text: res.text };
    }
  },
  {
    name: '关联节点：点线 ⇒ 按**鼠标点击位置**打开那篇关联笔记（大锁钉住，不跟导图跑）',
    run: async (ctx) => {
      await ensureOpen(ctx);   // 夹具化：不再吃"前一个域打开的是哪个项目"
      // 前置①：**把上一条断言留下的详情框收掉**。详情框浮在关系线之上，会挡掉真鼠标事件
      //   （真人同样点不穿它）—— 本断言判的是"点线 ⇒ 按点击位置开笔记"，
      //   不该被一个与线无关的框搅进来（实测：编辑条让视口上移后，采到的点正好压在框上，
      //   点击打到框里的关联条目 ⇒ 打开的是**另一篇**且没有大锁，看着像功能坏了）。
      await ctx.exec(`(function () {
        if (window.MMApp && window.MMApp.closeAllFloatDetail) window.MMApp.closeAllFloatDetail();
        return 1;
      })()`);
      // 前置②：**重新进入展示态**。上一条断言为了验"线跟变换"把视图改成了 s=0.8/平移，
      // 关联节点可能因此散到视口外（实测就这样：整条线的采样点全在视口外 ✗）——
      // 本断言自己建前置条件，不依赖上一条留下的视图（真人点线时也正看着那次 fit ✓）
      await ctx.exec(`window.MM.showRelated(${JSON.stringify(PICK[0])}); 1`);
      await waitFor(ctx, `(function () {
        var svg = document.querySelector('#mm-rel-layer');
        return JSON.stringify({ ok: !!svg && Number(svg.dataset.count) > 0,
          text: '线=' + (svg ? svg.dataset.count : '无') });
      })()`);
      // 找一条**带关联笔记**的线（data-assoc 非空）在视口内的一个点。
      // · 为什么挑"带 assoc"：链接关系的线本身没有关联笔记（点它只应给说明，不该硬开一篇）；
      // · 为什么沿整条线采样：线常常很长、中点跑到视口外，而真人只会点看得见的那一段 ✓
      const hitPt = await execJson(ctx, `(function () {
        var svg = document.querySelector('#mm-rel-hit-layer');
        if (!svg) return JSON.stringify({ ok: false, text: '没有命中层 #mm-rel-hit-layer' });
        var hits = Array.prototype.slice.call(svg.querySelectorAll('path.mm-rel-hitpath'));
        var withAssoc = hits.filter(function (h) { return (h.getAttribute('data-assoc') || '').length > 0; });
        function ptAt(h, t) {
          var d = h.getAttribute('d').match(/^M([-\\d.]+),([-\\d.]+) L([-\\d.]+),([-\\d.]+)$/);
          if (!d) return null;
          var ctm = h.getScreenCTM();
          var q = svg.createSVGPoint();
          q.x = Number(d[1]) + (Number(d[3]) - Number(d[1])) * t;
          q.y = Number(d[2]) + (Number(d[4]) - Number(d[2])) * t;
          return q.matrixTransform(ctm);
        }
        var T = [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9, 0.05, 0.15, 0.25, 0.45, 0.55, 0.75, 0.95];
        var diag = [];
        var desc = function (el) {
          if (!el) return 'null';
          var chain = [], cur = el, n = 0;
          while (cur && n < 4 && cur.tagName !== 'BODY') {
            chain.push((cur.tagName || '?') + (cur.id ? '#' + cur.id : '') + (cur.getAttribute && cur.getAttribute('class') ? '.' + String(cur.getAttribute('class')).split(' ').slice(0, 2).join('.') : ''));
            cur = cur.parentElement; n++;
          }
          return chain.join(' < ');
        };
        for (var i = 0; i < withAssoc.length; i++) {
          for (var k = 0; k < T.length; k++) {
            var m = ptAt(withAssoc[i], T[k]);
            if (!m) continue;
            var inVp = m.x > 12 && m.y > 12 && m.x < window.innerWidth - 12 && m.y < window.innerHeight - 12;
            // ★ 只挑**真的在最上面**的点：视口内还不够 —— 详情框/编辑条压在线上时，
            //   真鼠标事件落到的是那个框（真人同样点不穿它）⇒ 必须用 elementFromPoint 判一次。
            var top = document.elementFromPoint(m.x, m.y);
            var onTop = top === withAssoc[i];
            if (diag.length < 3) diag.push('t=' + T[k] + ' (' + Math.round(m.x) + ',' + Math.round(m.y) + ') 视口内=' + inVp + ' 最上层=' + desc(top));
            if (!inVp || !onTop) continue;
            window.__relClick = { x: m.x, y: m.y, assoc: withAssoc[i].getAttribute('data-assoc'), inViewport: true };
            return JSON.stringify({ ok: true, x: Math.round(m.x), y: Math.round(m.y), assoc: withAssoc[i].getAttribute('data-assoc'), onTop: true });
          }
        }
        return JSON.stringify({ ok: false, text: '命中层里没有可点的线（热区 ' + hits.length + ' 条 / 带 assoc ' + withAssoc.length + ' 条）'
          + '；首几个采样点：' + diag.join(' ｜ ') });
      })()`);
      if (!hitPt.ok) return { ok: false, text: '找不到可点位置：' + (hitPt.text || JSON.stringify(hitPt)) };
      // ★ 用**真鼠标事件**点它（不是 DOM 派发！）—— 这是本功能最早的假绿根因：
      //   视觉线在节点层**下面**，真事件永远落在节点层上；而 `dispatchEvent` 直接派到 path 上会
      //   **绕过命中测试** ⇒ 断言绿、功能坏 ✗。sendInputEvent 走 Chromium 的真实命中测试 ✓
      ctx.win.webContents.sendInputEvent({ type: 'mouseMove', x: hitPt.x, y: hitPt.y });
      ctx.win.webContents.sendInputEvent({ type: 'mouseDown', x: hitPt.x, y: hitPt.y, button: 'left', clickCount: 1 });
      ctx.win.webContents.sendInputEvent({ type: 'mouseUp', x: hitPt.x, y: hitPt.y, button: 'left', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 300));
      const chk = await waitFor(ctx, `(function () {
        var c = window.__relClick;
        var st = window.MM.getFloatDetailState ? window.MM.getFloatDetailState() : null;
        if (!st) return JSON.stringify({ ok: false, text: '拿不到详情框状态（MM.getFloatDetailState）' });
        if (st.kind !== 'assoc') return JSON.stringify({ ok: false, text: '最后打开的框不是关联页：kind=' + st.kind });
        var lockOk = st.lock === 'screen';
        var idOk = st.assocId === c.assoc;
        var dx = Math.abs(st.left - c.x), dy = Math.abs(st.top - c.y);
        // 位置判据（无魔数版）：**框的矩形要覆盖住点击点**（±40 容差），纵向用框的**真实高**
        //（框可比视口还高 ⇒ "左上角落在点击点"与"被夹回视口"都等价于覆盖住那个点 ✓）
        var covers = c.x >= st.left - 40 && c.x <= st.left + st.width + 40
          && c.y >= st.top - 40 && c.y <= st.top + st.height + 40;
        var inVp = (c.x > 0 && c.y > 0 && c.x < window.innerWidth && c.y < window.innerHeight);
        var posOk = inVp
          ? (covers && dx < 120)
          : (st.left >= 0 && st.top >= 0 && st.left < window.innerWidth && st.top < window.innerHeight);
        return JSON.stringify({
          ok: lockOk && idOk && posOk,
          text: '打开 assocId=' + st.assocId + '（点的线带 ' + c.assoc + '）大锁=' + lockOk
            + ' 框位置=(' + Math.round(st.left) + ',' + Math.round(st.top) + ') 点击点=('
            + Math.round(c.x) + ',' + Math.round(c.y) + ') 偏差=(' + Math.round(dx) + ',' + Math.round(dy) + ')'
            + ' 盖住点击点=' + covers + ' 点在视口内=' + inVp
            + ' 框尺寸=' + st.width + 'x' + st.height
        });
      })()`);
      const o = JSON.parse(chk);
      return { ok: !!o.ok, text: '真鼠标点击 (' + hitPt.x + ',' + hitPt.y + ') 落在带 assoc=' + hitPt.assoc + ' 的线上 ｜ ' + o.text };
    }
  },
  {
    name: '关联节点：Esc 退出 ⇒ 高亮/虚化/线全清（不留残影），视图与框复位（不给后续断言留脏状态）',
    run: async (ctx) => {
      await ensureOpen(ctx);   // 夹具化：不再吃"前一个域打开的是哪个项目"
      await ctx.exec(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); 1`);
      const res = await execJson(ctx, `(function () {
        var hits = document.querySelectorAll('jmnode.mm-rel-hit').length;
        var dims = document.querySelectorAll('jmnode.mm-rel-dim').length;
        var svg = document.querySelector('#mm-rel-layer');
        var lines = svg ? svg.querySelectorAll('path.mm-rel-line').length : -1;
        var cnt = svg ? Number(svg.dataset.count) : -1;
        return JSON.stringify({ ok: hits === 0 && dims === 0 && lines === 0 && cnt === 0,
          text: '高亮=' + hits + ' 虚化=' + dims + ' 线=' + lines + ' data-count=' + cnt });
      })()`);
      // 收尾：关掉本域打开的框 + 复位视图（本域改了 s/x/y，别留给后面的域）
      await ctx.exec(`(function () {
        if (window.MMApp && window.MMApp.closeAllFloatDetail) window.MMApp.closeAllFloatDetail();
        if (window.MM && window.MM.resetView) window.MM.resetView();
        return 1;
      })()`);
      return { ok: !!res.ok, text: res.text };
    }
  },
  {
    name: '⑦c 性能：连续重绘**不重复刷类**（拖动时的卡顿主因），且高亮不丢',
    run: async (ctx) => {
      await ensureOpen(ctx);   // 夹具化：不再吃"前一个域打开的是哪个项目"
      await ctx.exec(`window.MM.showRelated(${JSON.stringify(PICK[0])}); 1`);
      const waited = await waitFor(ctx, `(function () {
        var svg = document.querySelector('#mm-rel-layer');
        return JSON.stringify({ ok: !!svg && Number(svg.dataset.count) > 0, text: '线=' + (svg ? svg.dataset.count : 无) });
      })()`);
      const res = await execJson(ctx, `(async function () {
        // 数"写了多少次高亮类"（DOMTokenList.toggle 是唯一的写入口 ✓）—— 与机器快慢无关的确定性判据 ✓
        var orig = DOMTokenList.prototype.toggle, writes = 0;
        DOMTokenList.prototype.toggle = function (t, f) {
          if (t === 'mm-rel-hit' || t === 'mm-rel-dim') writes++;
          return orig.apply(this, arguments);
        };
        function raf() { return new Promise(function (r) { requestAnimationFrame(function () { r(1); }); }); }
        var nodes = document.querySelectorAll('jmnode[nodeid]').length;
        MM.scheduleRelatedRedraw(); await raf();          // 第 1 帧：把账建起来（这一帧该写全量 ✓）
        var firstFrame = writes;
        for (var i = 0; i < 12; i++) { MM.scheduleRelatedRedraw(); await raf(); }   // 之后 12 帧
        var total = writes;
        DOMTokenList.prototype.toggle = orig;
        var hit = document.querySelectorAll('jmnode.mm-rel-hit').length;
        var dim = document.querySelectorAll('jmnode.mm-rel-dim').length;
        return JSON.stringify({
          firstFrame: firstFrame, total: total, nodes: nodes, hit: hit, dim: dim,
          ok: firstFrame <= nodes * 2 && total <= nodes * 2 + 4 && hit > 0 && (hit + dim) >= nodes - 2,
          text: '节点=' + nodes + ' 第 1 帧写=' + firstFrame + ' 共 13 帧写=' + total
            + '（上限 ' + (nodes * 2 + 4) + '）｜ 高亮=' + hit + ' 虚化=' + dim + '（合计应≈节点数 ✓ 高亮没丢）'
        });
      })()`);
      // 收尾：**退出关联视图**。本域最后一条又调了一次 showRelated（它自己要前置），不退的话
      // 高亮/虚化/**关联信息编辑条**会一直挂到后面的域去 —— 实测代价：编辑条占着面板顶部，
      // 域 33「从已选中节点拖到右缘」挑中的节点中心正好落在条上 ⇒ 真鼠标按下打到条上、拖拽根本没启动，
      // 状态栏停在选区提示上（红得莫名其妙 ✗，与 08 域那次是同一类"跨域状态泄漏"）。
      await ctx.exec(`(function () {
        if (window.MM && window.MM.clearRelated) window.MM.clearRelated();
        if (window.MMApp && window.MMApp.closeAllFloatDetail) window.MMApp.closeAllFloatDetail();
        return 1;
      })()`);
      /* 出口（本条 = 本域**最后一条**断言，不新增断言 ⇒ 断言总数仍是 5 条）：
       *   ① 先把界面**交还**一个盘上真实存在的项目（否则下游域拿到"盘上已删的项目"⇒ 跨域污染，
       *      见 `handBack` 的注释与 `31-sel-outline.js` / `34-*.js` 的先例）；
       *   ② **再**删夹具并核 `gone`。顺序不能反：先删再切项目，切项目那一跳的自动保存有可能把夹具
       *      再写回盘上 ⇒ `gone` 变成假绿。`gone` 并入 `ok` —— 夹具留在沙箱里会让下一域读到
       *      "不该存在"的项目（域 31/33/34 都踩着这一条）。 */
      const back = await handBack(ctx);
      const gone = removeFixture();
      return { ok: !!res.ok && gone, text: '线=' + JSON.parse(waited).text + ' ｜ ' + res.text
        + ' ｜ 交还项目=' + back.text + ' ｜ 夹具已删=' + gone };
    }
  }
];

/* 夹具元信息（与 `01-core.js` / `10-assoc.js` / `31-*.js` / `34-*.js` 同形）：一份数据 / 一处写盘 /
 * 一处删除；供 `.review/20261122-域35/verify-25.js` 直接 require 来验，避免自检里再抄一份夹具。
 * ⚠️ 只**加属性**、不加元素 ⇒ `.length`（本域的断言条数 = 5）一个数都不动。 */
assertions.fixture = {
  name: FIXTURE, title: TITLE, ids: FIXTURE_IDS.slice(),
  data: fixtureData, write: writeFixture, remove: removeFixture,
  sandboxRoot: sandboxRoot, ensureOpen: ensureOpen, handBack: handBack,
  entryProject: () => ENTRY_PROJECT, seed: seed
};

module.exports = assertions;
