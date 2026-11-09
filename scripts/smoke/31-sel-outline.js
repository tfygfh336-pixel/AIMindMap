/* ============================================================
 * scripts/smoke/31-sel-outline.js — P5：真正被框选的节点画虚线描边
 * ------------------------------------------------------------
 * 用户原话（C②）：
 *   「原本框选了几个子节点后，就会用虚线框展示被框选的子节点的父节点下的所有内容，
 *     现在应该是除了保留那个虚线框设计之外，还将实际被框选的节点用虚线描出来，
 *     比如框选了 a 和 b，那就把 a 和 b 节点的边框变成虚线，并且**不会被同一父节点下的条件限制**
 *     （这与拖动的逻辑独立）」
 * ⇒ 两条契约：
 *   ① 父级那块虚线框**仍然在**（原有设计不删 ✓）；
 *   ② 真正被框选的节点**各自有虚线描边**（类 mm-sel-raw ✓），且**跨父也能同时上色** ✓
 *     —— 这一层用的是 applySelection 里的 fdSelectionRaw（未裁剪）✓ 与拖动/收起的裁剪口径解耦 ✓
 * 本域用**界面自己的选区入口**（MM.applySelection 不行 —— 它是内部函数；用框选真实手势太久 ✗）
 * ⇒ 直接调 `MM.toggleNodeSelection`（Ctrl+点击那条路径 ✓ 它内部走 applySelection ✓ 会存 raw ✓），
 *   再断言"两个**不同父**的节点同时上了色" ✓ —— 这一条正是"不受同一父限制"的判据 ✓
 *
 * ============================================================
 * 【2026-11-18 夹具化】本域原来**一次都不 openProject** ⇒ 它跑在"前一个域留下的那个项目"上
 * （`SMOKE_ONLY=31` 时那正好是预热域 `01-core.js` 交还的 `comnet`）⇒ 断言成败跟着**真实项目的内容**走：
 *   · 主仓真帧读数：`SMOKE_ONLY=31 ⇒ 8/9`，唯一红的就是本条
 *     ——「找不到两个不同父的可见节点」；
 *   · 真因（**读源码 + 现算常量，不猜**）：
 *     ① 产品规则「打开项目只展开根」⇒ 打开时 DOM 里只有 根 + 顶层主题；
 *     ② 顶层主题**同父**（都是 `root`）⇒ 本条"挑两个**父不同**的可见节点"必然只凑到 1 个 ⇒ 判红；
 *     ③ 本条虽然自己调了 `MM.expandAll()`，但 `renderer/viewport-cull.js` 的 `MIN_NODES = 800`
 *        之上会**按视口只挂看得见的那部分**（comnet 是四位数节点的真实项目）⇒ 展开后仍拿不到
 *        "两个不同父的可见节点"。
 * ⇒ 改法：**自带夹具** `zz-smoke-31-outline`（本域自建、自开、自收），形状只满足本条判据的前提 ——
 *   **至少两个顶层主题、且每个主题下都有可见子节点**（这样"父不同"的两个可见节点一定凑得到）；
 *   展开态：数据里预置 `expanded: true`，且本条原有那行 `MM.expandAll()` **原样保留**（判据一个字没改）；
 *   节点总数 7 ≪ `MIN_NODES(800)` ⇒ 视口裁剪不会介入，"可见"这件事由构造保证 ✓。
 * 纪律（照 `10-assoc.js` / `03-edit-search.js` 已落地的写法）：
 *   · 夹具写进冒烟沙箱（`AI_MINDMAP_PROJECTS_DIR`，`main.js` 在 `--smoke` 下注入）；
 *     **缺失或指向真 `projects/` ⇒ 抛**（宁可红，也不许把测试数据写进真实数据）；
 *   · 每条断言开头 `ensureOpen(ctx)`（夹具化之后不再依赖"前一个域打开的是哪个项目"）；
 *   · **末条断言的出口**删夹具并核 `gone`，并把 `gone` 并入 `ok`（不新增断言 ⇒ 断言总数不变）；
 *   · 文件尾 `assertions.fixture = {…}`（与 `01-core.js` / `10-assoc.js` 同形，供自检判据引用）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
/** 写盘**唯一出口**（门禁 S2：受管文本只有一个写出口）—— 夹具也不自己写第二份原子写 */
const { writeFileAtomic } = require('../../src/data-store.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ================= 夹具（沙箱项目；收尾删干净） =================
 * 这条断言到底按什么条件找那两个节点（读源码定的，不是猜）：
 *   `document.querySelectorAll('jmnode[nodeid]')` 里筛**可见**（rect 宽高 > 10）
 *   → 跳过 `n.isroot` → 第一个留下当基准，再找**父 id 与它不同**的那个（`jm.get_node(id).parent.id`）。
 * ⇒ 夹具只要保证"可见的非根节点里存在两个父不同的"即可。这里让：
 *   · 两个**顶层主题** `topic-a` / `topic-b`（父都是 `root`）；
 *   · **每个主题下 2 个可见子节点**（父分别是 `topic-a` / `topic-b`）。
 * 于是无论 jsMind 的 DOM 顺序怎么排，前两个候选里必然出现"父不同"的一对
 * （`topic-a`(父 root) 与 `topic-a-1`(父 topic-a) 就够，`topic-b` 那一支是第二条备胎）。
 * 展开态：数据里预置 `expanded: true`；运行时**另有**本条原有那行 `MM.expandAll()` 兜底（那行一字未改）。 */
const FIXTURE = 'zz-smoke-31-outline';

/** 夹具树（`zz-` 前缀 = 冒烟夹具的约定；7 个节点，远小于视口裁剪的 `MIN_NODES`）。 */
function fixtureData() {
  return {
    meta: { name: FIXTURE, author: '', version: '0.0.0', formatVersion: 2 },
    format: 'node_tree',
    data: {
      id: 'root', topic: '根（冒烟夹具 · 选区描边）', expanded: true,
      children: [
        {
          id: 'topic-a', topic: '主题甲（冒烟夹具 · 第 1 层）', expanded: true,
          children: [
            { id: 'topic-a-1', topic: '甲·子一（冒烟夹具）', children: [] },
            { id: 'topic-a-2', topic: '甲·子二（冒烟夹具）', children: [] }
          ]
        },
        {
          id: 'topic-b', topic: '主题乙（冒烟夹具 · 第 1 层）', expanded: true,
          children: [
            { id: 'topic-b-1', topic: '乙·子一（冒烟夹具）', children: [] },
            { id: 'topic-b-2', topic: '乙·子二（冒烟夹具）', children: [] }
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
 *  · **沙箱里还没有这份夹具 ⇒ 先写**（本域只有 1 条断言，它自己负责把夹具造出来；
 *    有夹具就不重写 —— 重写会抹掉前面留下的状态，这条纪律与 `10-assoc.js` 一致）；
 *  · 顺便记下"离开的是哪个项目"⇒ 出口交还它（见 `handBack`）；
 *  · 打开是异步的（IPC 读盘 + 重建树）⇒ **轮询到真换过去为止**；换不过去就**响亮抛**
 *    （`main.js` 会把它记成 `THREW: …`）—— 不许让断言以"找不到两个不同父的可见节点"那种错形状红掉，
 *    那会把"夹具没打开"误读成"产品没这个能力"。 */
async function ensureOpen(ctx) {
  const root = sandboxRoot();   // 缺环境变量 / 指向真 projects/ ⇒ 这里抛（写夹具之前就把闸门立住）
  if (!fs.existsSync(path.join(root, FIXTURE, FIXTURE + '.json'))) writeFixture();
  const cur = String((await ctx.exec(CUR_PROJECT_JS)) || '').trim();
  if (cur === FIXTURE) return { opened: false, current: FIXTURE };
  ENTRY_PROJECT = cur;
  const opened = (await ctx.exec('window.MMApp.openProject(' + JSON.stringify(FIXTURE) + ')')) === true;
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
 *   夹具化之后它自己开了一个、又把它**删掉**了 ⇒ 若就这么收尾，下游域看到的是一个盘上已不存在的项目 ——
 *   域 34 的 ②/⑤ 会读 `getState().project.name` 再真调 `app.related(<name>, id)`（IPC 读盘）⇒ 拿不到数据
 *   而被它自己的判据判红。那是**我们**造成的，不是它的缺陷（域 01 的 `HAND_BACK` 就是这个先例）。
 * 两处细节：
 *   ① 脏状态下切项目会走守卫 `confirmDiscardIfDirty`（同步确认框）⇒ 无头跑里没人回答会**卡死**
 *      ⇒ 先 `MMApp.setConfirmStub(=>true)`（自动化唯一的打桩口，域 43 的先例），用完**复位**；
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

const assertions = [
  {
    name: 'P5 选区：两个**不同父**的节点同时虚线描边（不受同父限制）+ 父级虚线框仍在',
    run: async (ctx) => {
      await ensureOpen(ctx);   // 夹具化：不再依赖"前一个域打开的是哪个项目"
      const pre = await execJson(ctx, `(function () {
        var jm = window.MMApp.getState().jm;
        if (!jm) return JSON.stringify({ ok: false, text: '没有 jm' });
        if (window.MM.clearSelection) window.MM.clearSelection();
        // 先**展开全树**：实测折叠状态下可见节点常常同父（甚至只有一条链）⇒ 挑不出"两个不同父" ✗
        if (window.MM.expandAll) window.MM.expandAll();
        // 找两个**父不同**的可见节点（用 jsMind 的真实父子关系判 ✓ 不猜 id 形状 ✓）
        var vis = Array.prototype.slice.call(document.querySelectorAll('jmnode[nodeid]')).filter(function (el) {
          var r = el.getBoundingClientRect();
          return r.width > 10 && r.height > 10;
        });
        var picked = [];
        for (var i = 0; i < vis.length && picked.length < 2; i++) {
          var id = vis[i].getAttribute('nodeid');
          var n = jm.get_node(id);
          if (!n || n.isroot) continue;
          var pid = n.parent ? n.parent.id : '(none)';
          if (picked.length === 0) { picked.push({ id: id, pid: pid }); continue; }
          if (pid !== picked[0].pid) picked.push({ id: id, pid: pid });
        }
        if (picked.length < 2) return JSON.stringify({ ok: false, text: '找不到两个不同父的可见节点' });
        picked.forEach(function (p) { if (window.MM.toggleNodeSelection) window.MM.toggleNodeSelection(p.id); });
        var cls = (window.MM.rawSelectionClass && window.MM.rawSelectionClass()) || 'mm-sel-raw';
        var painted = picked.map(function (p) {
          var el = document.querySelector('jmnode[nodeid="' + p.id + '"]');
          return { id: p.id, pid: p.pid, cls: !!(el && el.classList.contains(cls)) };
        });
        var raw = window.MM.getSelectionRaw ? window.MM.getSelectionRaw() : [];
        var box = document.getElementById('dsh-selection-outline');
        // ★ 真判据：**算出来的样式**必须真的是虚线描边 —— 光有类名会假绿 ✗
        //   （实测踩到：「.jmnodes jmnode.mm-sel-raw」用的是 class 选择器，而那个容器只有 tag ⇒ 规则永不命中）
        var styleOk = painted.every(function (x) {
          var el = document.querySelector('jmnode[nodeid="' + x.id + '"]');
          if (!el || !window.getComputedStyle) return false;
          var cs = window.getComputedStyle(el);
          return cs.outlineStyle === 'dashed' && parseFloat(cs.outlineWidth) >= 1.5;
        });
        return JSON.stringify({
          ok: painted.every(function (x) { return x.cls; }) && styleOk && raw.length >= 2
            // ★ 契约更正（用户 2026-10-08）：Ctrl 加选**不该**出现大虚线框 ✓ 大框只属于"框选"；改之前这条断言把错的行为钉成了契约 ✗
            && !!box && box.style.display === 'none',
          text: '两个不同父节点=' + JSON.stringify(painted) + ' ｜ raw=' + raw.join(',')
            + ' ｜ 大虚线框可见=' + (!!box && box.style.display !== 'none') + '（Ctrl 加选必须 false ✓）'
            + ' ｜ 描边类=' + cls + ' ｜ 真的画成虚线=' + styleOk
        });
      })()`);
      // 收尾：清掉选区与描边，不给后续断言留脏状态 ✓
      await ctx.exec('(function () { if (window.MM.clearSelection) window.MM.clearSelection(); if (window.MM.paintRawSelection) window.MM.paintRawSelection(); return 1; })()');
      /* 出口（本条 = 本域**唯一也是最后一条**断言，不新增断言 ⇒ 断言总数不变）：
       *   ① 先把界面交还一个盘上真实存在的项目（否则下游域拿到"已删项目"⇒ 跨域污染，见 `handBack`）；
       *   ② 再删夹具并核 `gone`。顺序不能反：先删再切项目，切项目那一跳有可能把夹具再写回盘上
       *      ⇒ `gone` 会变成假绿。`gone` 并入 `ok` —— 夹具留在沙箱里会让下一域读到"不该存在"的项目。 */
      const back = await handBack(ctx);
      const gone = removeFixture();
      return {
        ok: !!pre.ok && gone,
        text: pre.text + ' ｜ 交还项目=' + back.text + ' ｜ 夹具已删=' + gone
      };
    }
  }
];

/* 夹具元信息（与 `01-core.js` / `10-assoc.js` 同形）：一份数据 / 一处写盘 / 一处删除；
 * 供 `.review/20261118-域31夹具/verify-31.js` 直接 require 来验，避免自检里再抄一份夹具。
 * ⚠️ 只**加属性**、不加元素 ⇒ `.length`（域 31 的断言条数）一个数都不动。 */
assertions.fixture = {
  name: FIXTURE, topics: ['topic-a', 'topic-b'],
  data: fixtureData, write: writeFixture, remove: removeFixture,
  sandboxRoot: sandboxRoot, ensureOpen: ensureOpen, handBack: handBack,
  entryProject: () => ENTRY_PROJECT
};

module.exports = assertions;
