/* ============================================================
 * scripts/smoke/60-render-blocks.js —— 冒烟分域 60：块的三件新能力（页面真帧）
 *
 * 为什么有这个域（2026-11-26）：
 *   这一批渲染功能（块级 Mermaid / 块拖拽与改尺寸 / 对齐成表）当初**只有离线自检**
 *   （假 DOM 跑纯逻辑）。铁律 3 要求"加了/改了渲染功能就加冒烟断言"，而离线自检**证明不了**
 *   "在真页面上这三件事真的成立"。本域补的就是这一层。
 *
 * 它断言什么（只读 + 一次真指针手势；不改盘上任何项目数据）：
 *   ① 夹具里的 **Mermaid 块**在真页面上真的画出了东西：块体里有 svg、**svg 的实际尺寸非零**、
 *      而且块根上**没有** `data-embed-error`（失败态不许算"画出来了"）；
 *   ② **分层块**画出来了，且 **展开态有改尺寸把手**（`.mm-embed-resize`）、**收纳态没有**；
 *   ③ **一键成表**两档一起判：没有选中块时状态栏（真页面那个 `#status-text`）给出**可读拒绝**
 *      且偏移表没被动过；**选两个块**时它必须真的成表（`ok:true` + `writes>=1` + 偏移表变了
 *      + 块的屏幕位置变了）—— 后半就是前半的**正向对照**（防止"功能删了、只留一句恒真的拒绝"）；
 *   ④ **真指针拖拽 + 真指针改尺寸**：用 `ctx.input`（`webContents.sendInputEvent`，走 Chromium
 *      真实输入管线）在块本体上按住并拖过 4px 阈值，松手后 `MM.embedGesture().writes.offsets`
 *      与 `.sizes` **各增量 1**，且树偏移表、块的数据尺寸**真的变了**
 *      （只读计数不够：计数涨了而数据没动 = 假记账；数据动了而计数没涨 = 记账漏了，两者都判红）。
 *      两道**前置**（2026-11-05 修）：① 退出拖动模式后**回读** `MMApp.dragModeActive()` 必须是 false
 *      （否则块手势让位给画布，"拖动不生效"会被误报成产品缺陷；回读不到也判红）；
 *      ② **清掉屏幕上的浮动详情框**并回读（2026-11-05 真机红：`命中的是 DIV.fd-scroll`）。
 *         它不是产品缺陷而是**跨域残留状态**：详情框是不透明的 z-index:50 浮层（盖住画布是它的
 *         正常语义，用户看不见底下的块），而框架的"干净前置"只收模态/浮层一族、**不收详情框**
 *         （`scripts/smoke-state-check.js` 的 OPENERS 注释点名"各有各的域在收拾"）⇒ 本域自己关；
 *         关不掉就**判红**（不许让"真指针被吃掉"再次伪装成产品缺陷）；
 *      ③ 拖动点与把手点各做一次 `document.elementFromPoint` **命中前置**，不命中就点名是谁吃掉了点击
 *         （若命中的是详情框内部，报文会**直说**是前置没清干净）；
 *   ⑤ **块不许叠**（老板 2026-11-05 点名，`MM.blockOverlapReport()`）：真帧里两块相交 ⇒ `ok:false`
 *      + `pairs` 点名这一对 + 重叠面积 >0；右移一块 ⇒ `ok:true`；再复位 ⇒ 回到 `ok:false`。
 *      三面夹一条判据（会红 / 能绿 / 读数跟着几何走），并要求 `complete:true`（"一块都没量到"
 *      不许冒充"证明没叠"）。见那条断言自己的头注。
 *
 * 自带夹具（`zz-smoke-60-blocks`）：3 个节点 —— 根、一个**收纳态的分层块**（`b-layered`，
 * `collapsed:true`）、一个**展开态的 Mermaid 块**（`b-mermaid`，没有 `collapsed` 键）。
 *
 * ⚠️ **夹具的形状是准**（2026-11-05 对齐，此前本文件头写反过：说"展开的分层块 + 收纳的 Mermaid 块"，
 *   与夹具相反）。判据为什么要求这个形状（不是随便挑的样例，**改夹具会打红断言**）：
 *     · ① 要在块体里读到真的 svg，而**收纳态的 mermaid 只画一条摘要横条**（块体里没有 svg）
 *       ⇒ mermaid 那块必须在**展开态**；
 *     · ② 要"展开态有把手 / 收纳态没有"，两档得**同时在场** ⇒ 分层块留在**收纳态**。
 *   ⇒ 照旧文件头那句话去改夹具（把 mermaid 改成收纳）会同时打红 ① 与 ②。夹具是准，文件头服从夹具。
 *
 * 夹具自己写、自己开、出口交还并删除（与 01/17/25/31/33/34/37 同一套纪律）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../../src/data-store.js');
const WAIT = require('./_wait.js');
/* 两条**盲区判据**（2026-11-06 接进真帧）：裁切 / 遮挡。纯函数，单测在 tests/blind-spot-judge.test.js。 */
const { judgeClipped, judgeOccluded } = require('./blind-spot-judge.js');
/** 注入键（默认空 ⇒ 正常跑完全不生效）：`60-clip` 把块内 svg 撑出块体；`60-occlude` 在状态栏上盖一层。 */
const INJECT = process.env.MM_SMOKE_INJECT || '';
const INJ = (k) => INJECT.split(',').indexOf('60-' + k) >= 0;
   // 等真帧/等条件：理由见该文件头部（离屏窗口的 rAF 被节流到 ~1fps）

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** `JSON.stringify` 的**保底版**：`JSON.stringify(undefined)` 返回的是 `undefined`（不是字符串），
 *  直接在报文里 `.slice()` 当场抛 ⇒ 断言"红得像崩了"，还丢了真正的原因（出口不存在时就是这样）。
 *  报文一律用它：`undefined` 也要能读出一行字。 */
const J = (v) => { const s = JSON.stringify(v); return s === undefined ? String(v) : s; };

const FIXTURE = 'zz-smoke-60-blocks';

/** 冒烟沙箱里的项目根（`main.js` 在 `--smoke` 下注入；没有就当场抛，绝不回退真实 projects/） */
function sandboxRoot() {
  const dir = process.env.AI_MINDMAP_PROJECTS_DIR;
  if (!dir) throw new Error('域 60 需要 AI_MINDMAP_PROJECTS_DIR（应由 --smoke 注入）；没有就拒绝跑，避免写进真实 projects/');
  if (!/smoke/.test(dir)) throw new Error('域 60 的 projects 目录不像沙箱（' + dir + '）⇒ 拒绝');
  return dir;
}

/** 夹具内容：根 + **收纳态**的分层块 + **展开态**的 Mermaid 块（形状的理由见文件头） */
function fixtureData() {
  /* 形状与 01/17/20/37 的夹具一致：`meta` + `format:'node_tree'` + 树放在 `data` 里。
   * （首版写成 `{version, meta, root}` ⇒ 打开后一个节点都不在 DOM 上，断言当场报"找不到 b-mermaid"。） */
  return {
    meta: { name: FIXTURE, author: '', version: '0.0.0', formatVersion: 2 },
    format: 'node_tree',
    data: {
      id: 'root',
      topic: '根',
      expanded: true,
      children: [
        {
          id: 'b-layered',
          topic: '分层块（收纳态，不该有把手）',
          embed: {
            kind: 'layered', w: 320, h: 200, collapsed: true,
            layers: [
              { title: '第一层', items: [{ label: '条目 A' }, { label: '条目 B' }] },
              { title: '第二层', items: [{ label: '条目 C', kind: 'pill' }] }
            ]
          },
          children: []
        },
        {
          id: 'b-mermaid',
          topic: 'Mermaid 块（展开态：块体里才有 svg，也才有把手）',
          embed: { kind: 'mermaid', src: 'flowchart LR\nA-->B', w: 320, h: 200 },
          children: []
        }
      ]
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

/** 进来时开着哪个项目（只在出口交还时用；断言不读它） */
let ENTRY_PROJECT = '';

const CUR_PROJECT_JS = '(function () { var s = window.MMApp.getState(); return (s && s.project && s.project.name) || ""; })()';

/** 页内错误收集器（一次性、幂等）：`error` 事件带 filename/lineno ⇒ 断言抛错时能指到**页面哪一行**。
 *  为什么要有：真帧打回过 `THREW: detail is not defined` 这种没头没尾的报文，查不动。 */
const PAGE_ERR_JS = `(function () { if (!window.__mm60Errors) { window.__mm60Errors = []; window.addEventListener('error', function (e) { try { window.__mm60Errors.push({ msg: String((e && e.message) || ''), src: String((e && e.filename) || ''), line: e && e.lineno, col: e && e.colno }); } catch (_) {} }); } return 1; })()`;

/** 确认当前打开的是夹具；不是就打开它（沙箱里没有就先写） */
async function ensureOpen(ctx) {
  /* 页内错误收集（一次性、幂等）：`error` 事件带 filename/lineno ⇒ 断言抛错时能指到**页面哪一行**。
     为什么要有：真帧打回过 `THREW: detail is not defined` 这种没头没尾的报文，查不动。 */
  try {
    await ctx.exec(PAGE_ERR_JS);
  } catch (e) { /* 收集器装不上不影响断言本身 */ }
  const cur = String((await ctx.exec(CUR_PROJECT_JS)) || '').trim();
  if (!ENTRY_PROJECT) ENTRY_PROJECT = cur;
  if (cur === FIXTURE) return { ok: true, text: '已在夹具' };
  if (!fs.existsSync(path.join(sandboxRoot(), FIXTURE, FIXTURE + '.json'))) writeFixture();
  if (window_confirmStub) await ctx.exec(window_confirmStub);
  await ctx.exec('window.MMApp.openProject(' + JSON.stringify(FIXTURE) + ')');
  for (let i = 0; i < 40; i++) {
    if (String((await ctx.exec(CUR_PROJECT_JS)) || '').trim() === FIXTURE) return { ok: true, text: '已打开夹具' };
    await sleep(100);
  }
  return { ok: false, text: '打不开夹具' };
}

const window_confirmStub = '(function () { if (window.MMApp && window.MMApp.setConfirmStub) window.MMApp.setConfirmStub(function () { return true; }); return 1; })()';

/** 出口：先交还（真实存在的项目），再删夹具 —— 顺序反了会让自动保存把夹具写回去 */
async function handBack(ctx) {
  const target = [ENTRY_PROJECT, 'comnet'].filter((n) => n && fs.existsSync(path.join(sandboxRoot(), n)))[0] || '';
  if (!target) return { ok: false, text: '未交还（沙箱里既没有进来时那个项目，也没有 comnet）' };
  try {
    await ctx.exec(window_confirmStub);
    await ctx.exec('window.MMApp.openProject(' + JSON.stringify(target) + ')');
    for (let i = 0; i < 30; i++) {
      if (String((await ctx.exec(CUR_PROJECT_JS)) || '').trim() === target) return { ok: true, text: target + '（已交还）' };
      await sleep(100);
    }
    return { ok: false, text: target + '（**交还失败**：3s 后仍不是它）' };
  } catch (e) {
    return { ok: false, text: target + '（**交还抛错**：' + ((e && e.message) || e) + '）' };
  }
}

/* 状态栏的两个**真实载体**（`renderer/index.html` 里只有这两个；选择器照抄 id，别猜类名）：
 *   · `#status-text` —— "最近一次动作"（`renderer/app-core.js` 的 `setStatus` 只写它）；
 *   · `#err-toast-text` —— 报错的持久载体（`showErrToast` 写这里）。
 * 拒绝文案可能落在任一处，所以两处都读（旧写法 `#status-bar, .status-bar, #status` 在真页面 0 命中）。 */

const assertions = [
  {
    name: '块级 Mermaid：块体里有 svg 且**实际尺寸非零**、没停在"渲染中…"、也不是失败态（data-embed-error）',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      await sleep(300);
      /* 夹具里 b-mermaid 就是**展开态**（收纳态只画摘要横条、块体里没有 svg ⇒ 等不到 svg 也说不清是谁的问题）。
       * 首版靠运行时 `setNodeEmbed` 去折叠键 ⇒ 没生效、相位为空 ⇒ 改成夹具直接给展开态。 */
      const exists = await ctx.exec('(!!document.querySelector(\'jmnode[nodeid="b-mermaid"]\'))');
      if (!exists) return { ok: false, text: '夹具里找不到 b-mermaid 的节点元素' };
      // 等异步渲染落地（最多 15s：真 mermaid 首次要解析 5MB 库）
      let r = null;
      for (let i = 0; i < 60; i++) {
        const raw = await ctx.exec(`(function () {
          var host = document.querySelector('jmnode[nodeid="b-mermaid"]');
          var blk = host ? host.querySelector('.mm-embed-block') : null;
          var body = blk ? blk.querySelector('.mm-embed-block-body') : null;
          var svg = body ? body.querySelector('svg') : null;
          var rect = (svg && svg.getBoundingClientRect) ? svg.getBoundingClientRect() : null;
          var blkRect = (blk && blk.getBoundingClientRect) ? blk.getBoundingClientRect() : null;
          /* 注入（负对照）：把 svg 撑得比块体大 40px ⇒ 裁切判据必须红 */
          if (${INJ('clip')} && svg && svg.style && blkRect) {
            svg.style.width = Math.round(blkRect.width + 40) + 'px';
            svg.style.height = Math.round(blkRect.height + 40) + 'px';
            rect = svg.getBoundingClientRect();
          }
          var txt = body ? (body.textContent || '') : '';
          var pendingEl = blk ? blk.querySelector('[data-mm-embed-phase="pending"]') : null;
          /* 判据口径（第 4 修 · 2026-11-05）：**"画出来了"必须同时是三件事**：
           *   ① 块体里真的有 svg；② 它的**实际盒子**宽高都 > 0（0x0 的空图以前照样绿）；
           *   ③ 块根上**没有** data-embed-error（以前失败态只 break、不进 ok 判断 ⇒ err 时还绿）。
           * 另外照旧要求不再有 pending 占位（或占位文字「渲染中」）。
           * ⚠️ 这段注释写在**模板字符串里面** ⇒ 里面不许出现反引号（写了会截断模板串，语法当场报错；
           *    域 50 也踩过同一次，见那里的注释）。 */
          return JSON.stringify({
            block: !!blk,
            svg: !!svg,
            w: rect ? Math.round(rect.width) : 0,
            h: rect ? Math.round(rect.height) : 0,
            pending: !!(pendingEl || /渲染中/.test(txt)),
            err: blk ? (blk.getAttribute('data-embed-error') || '') : '',
            blockRect: blkRect ? { left: Math.round(blkRect.left), top: Math.round(blkRect.top), width: Math.round(blkRect.width), height: Math.round(blkRect.height) } : null,
            svgRect: rect ? { left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) } : null
          });
        })()`);
        r = JSON.parse(raw);
        const drawn = r.svg && r.w > 0 && r.h > 0 && !r.pending;
        if (drawn || r.err) break;
        await sleep(250);
      }
      const errNow = !!(r && r.err);
      const drawn = !!(r && r.svg && r.w > 0 && r.h > 0 && !r.pending);
      /* ★ 裁切判据（2026-11-06）：svg 必须**完整落在块体内** —— 0×0 之外还要防"画了但被块体裁掉"
       *   （今晚菱形文字被裁就是这一类）。缺矩形（老环境）就不判，但报文里说清。 */
      const clip = (r && r.blockRect && r.svgRect)
        ? judgeClipped({ contentRect: r.svgRect, containerRect: r.blockRect, tol: 2 })
        : { ok: true, why: '' };
      const ok = drawn && !errNow && clip.ok;
      const why = errNow ? ('块根带 data-embed-error=' + JSON.stringify(r.err) + '（失败态不许算"画出来了"）')
        : !r || !r.block ? '块根本身没建出来'
        : !r.svg ? '块体里没有 svg'
        : r.pending ? '还停在「渲染中…」占位'
        : (r.w <= 0 || r.h <= 0) ? ('svg 实际尺寸是 ' + r.w + '×' + r.h + '（0 尺寸 = 没画出来）')
        : !clip.ok ? clip.why
        : '';
      return {
        ok: ok,
        text: '块体里有 svg=' + (r && r.svg) + ' ｜svg 实际尺寸=' + (r && r.w) + '×' + (r && r.h)
          + ' ｜占位中=' + (r && r.pending) + ' ｜data-embed-error=' + JSON.stringify(r && r.err)
          + ' ｜裁切检查=' + (clip.ok ? 'ok' : clip.why)
          + (ok ? '' : ' ⇒ ' + why)
      };
    }
  },
  {
    name: '块改尺寸把手：展开态有、收纳态没有（判 DOM 结构：展开态建把手、收纳态不建）',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      await sleep(300);
      const r = JSON.parse(await ctx.exec(`(function () {
        function probe(id) {
          var host = document.querySelector('jmnode[nodeid="' + id + '"]');
          var blk = host ? host.querySelector('.mm-embed-block') : null;
          return { block: !!blk, handle: !!(blk && blk.querySelector('.mm-embed-resize')) };
        }
        return JSON.stringify({ expanded: probe('b-mermaid'), collapsed: probe('b-layered') });
      })()`));
      const ok = r.expanded.block && r.expanded.handle && r.collapsed.block && !r.collapsed.handle;
      return {
        ok: ok,
        text: '展开块=' + JSON.stringify(r.expanded) + ' · 收纳块=' + JSON.stringify(r.collapsed)
          + '（须：展开=有把手、收纳=无把手）'
      };
    }
  },
  {
    name: '一键成表两档：没选中块时可读拒绝（真读 #status-text）＋ 选两个块时偏移表与块位置**真的变了**',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      await sleep(200);
      /* ① 拒绝档。三条改动都在**加严**（旧的判据在这三种情形下都是绿）：
       *   · 选择器换成真页面那个 #status-text（旧写法 #status-bar, .status-bar, #status
       *     在 renderer/index.html 里 **0 命中** ⇒ "状态栏给出可读拒绝"这半**从来没验过**）；
       *   · "可读"只认**真载体**上的文字，不再接受返回值里的 reason 顶替
       *     （旧判据有 || out.reason 那一支 ⇒ 拒绝时不写状态栏照样绿）；
       *   · 还要求状态栏文案**相对调用前变了**（旧的 || /选中|至少|块/ 会被上一条残留文案喂饱）。 */
      const r = JSON.parse(await ctx.exec(`(function () {
        var hasApi = !!window.MM.embedGridBlocks;
        var hasClear = !!window.MM.clearSelection;
        if (!hasApi || !hasClear) return JSON.stringify({ hasApi: hasApi, hasClear: hasClear });
        window.MM.clearSelection();
        /* 先把状态栏清空（产品自己的写入口，幂等）：这样"拒绝写了状态栏吗"就是一个**确定**的判据，
         * 不会被上一条动作的残留文案喂饱（旧判据那半正是靠 /选中|至少|块/ 匹配旧文案也能绿）。
         * 清不掉（缺 setStatus）⇒ st0 就是当时那句，下面仍要求 st1 与它不同。 */
        var st0 = '';
        try { if (window.MM.setStatus) window.MM.setStatus(''); } catch (e) { /* 清不掉就按原样读 */ }
        st0 = (function () { var s = document.querySelector('#status-text'); return s ? (s.textContent || '') : ''; })();
        var before = JSON.stringify({ t: window.MM.getTreeOffsets ? window.MM.getTreeOffsets() : null,
                                       n: window.MM.getNodeOffsets ? window.MM.getNodeOffsets() : null });
        var out = null;
        try { out = window.MM.embedGridBlocks(); } catch (e) { out = { ok: false, threw: String((e && e.message) || e) }; }
        var st1 = (function () { var s = document.querySelector('#status-text'); return s ? (s.textContent || '') : ''; })();
        var et1 = (function () { var s = document.querySelector('#err-toast-text'); return s ? (s.textContent || '') : ''; })();
        var after = JSON.stringify({ t: window.MM.getTreeOffsets ? window.MM.getTreeOffsets() : null,
                                     n: window.MM.getNodeOffsets ? window.MM.getNodeOffsets() : null });
        /* ★ 遮挡判据（2026-11-06）：状态栏文字对不对，还要看**它能不能被点到** */
        var hitSelf = null, hitLabel = '';
        (function () {
          var stEl = document.querySelector('#status-text');
          if (!stEl || !stEl.getBoundingClientRect) return;
          var rr = stEl.getBoundingClientRect();
          var cx = Math.round(rr.left + rr.width / 2), cy = Math.round(rr.top + rr.height / 2);
          function label(el) {
            if (!el) return '(null)';
            return (el.tagName || '') + (el.id ? '#' + el.id : '') + (el.className ? '.' + String(el.className).split(/\\s+/)[0] : '');
          }
          var at = document.elementFromPoint ? document.elementFromPoint(cx, cy) : null;
          hitSelf = !!(at && stEl.contains && stEl.contains(at));
          hitLabel = label(at);
          /* 注入（负对照）：盖一层全屏探针 ⇒ 命中测试必须变成它，判据必须红 */
          if (${INJ('occlude')}) {
            var ov = document.createElement('div');
            ov.id = 'zz-occl-probe';
            ov.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;z-index:2147483647;background:rgba(0,0,0,0.01)';
            document.body.appendChild(ov);
            var at2 = document.elementFromPoint ? document.elementFromPoint(cx, cy) : null;
            hitSelf = !!(at2 && stEl.contains && stEl.contains(at2));
            hitLabel = label(at2);
            try { document.body.removeChild(ov); } catch (e) {}
          }
        })();
        return JSON.stringify({ hasApi: true, hasClear: true, hasStatusEl: !!(document.querySelector('#status-text')),
          out: out, st0: st0, st1: st1, et1: et1, same: before === after,
          hitSelf: hitSelf, hitLabel: hitLabel });
      })()`));
      const outObj = (r.out && typeof r.out === 'object') ? r.out : null;
      const refused = !!outObj && outObj.ok === false;
      const statusNow = String((r.st1 || '') + '\u0001' + (r.et1 || ''));
      const readable = /选中|至少|块/.test(statusNow);
      const changed = String(r.st1 || '') !== String(r.st0 || '');
      /* ★ 遮挡判据：状态栏写了字还不够，**中心点必须点得到它自己**（被工具条盖住 = 用户看不见）。
       *   `hitSelf === null` ⇒ 页面没给命中测试（老环境）⇒ 不判红，但报文里说清"没测"。 */
      const occl = judgeOccluded({ hitIsTarget: r.hitSelf !== false, hitLabel: r.hitLabel, targetLabel: '#status-text' });
      const occlOk = (r.hitSelf === null) ? true : occl.ok;
      const refuseOk = !!r.hasApi && !!r.hasClear && !!r.hasStatusEl && refused && readable && changed && r.same && occlOk;
      /* ② 正向对照：**能成表的情形下偏移表真的变了**。
       * 为什么必须有：① 只判"拒绝"⇒ 功能整条删掉、只留一句恒真的"要选中至少 2 个块"，
       * ①照样绿（审计 S14）。这里选两个**同父**块（祖孙同选会被产品响亮拒绝，那是另一条契约），
       * 调同一个出口 ⇒ 必须 ok:true、writes>=1、偏移表变了、**块的屏幕位置也变了**
       * （偏移表变了而块没动 = 记账假绿；块动了而偏移表没变 = 没走唯一入口，两者都判红）。 */
      const g = JSON.parse(await ctx.exec(`(function () {
        if (!window.MM.applySelection) return JSON.stringify({ noApply: true });
        var ids = ['b-layered', 'b-mermaid'];
        window.MM.applySelection(ids, ids, { hideBox: true });
        var sel = window.MM.getSelection ? window.MM.getSelection() : null;
        var ids2 = (sel && sel.ids) ? sel.ids : [];
        function boxOf(id) {
          var h = document.querySelector('jmnode[nodeid="' + id + '"]');
          var b = h ? h.querySelector('.mm-embed-block') : null;
          var rr = (b && b.getBoundingClientRect) ? b.getBoundingClientRect() : null;
          return rr ? { l: Math.round(rr.left), t: Math.round(rr.top), w: Math.round(rr.width), h: Math.round(rr.height) } : null;
        }
        var b0 = JSON.stringify({ a: boxOf('b-layered'), b: boxOf('b-mermaid') });
        var c0 = JSON.stringify({ t: window.MM.getTreeOffsets ? window.MM.getTreeOffsets() : null,
                                  n: window.MM.getNodeOffsets ? window.MM.getNodeOffsets() : null });
        var out2 = null;
        try { out2 = window.MM.embedGridBlocks ? window.MM.embedGridBlocks() : null; } catch (e) { out2 = { ok: false, threw: String((e && e.message) || e) }; }
        var c1 = JSON.stringify({ t: window.MM.getTreeOffsets ? window.MM.getTreeOffsets() : null,
                                  n: window.MM.getNodeOffsets ? window.MM.getNodeOffsets() : null });
        var b1 = JSON.stringify({ a: boxOf('b-layered'), b: boxOf('b-mermaid') });
        var st2 = (function () { var s = document.querySelector('#status-text'); return s ? (s.textContent || '') : ''; })();
        return JSON.stringify({ selCount: ids2.length, out2: out2, offChanged: c0 !== c1,
          boxesChanged: b0 !== b1, st2: st2, b0: b0, b1: b1 });
      })()`));
      const out2 = (g.out2 && typeof g.out2 === 'object') ? g.out2 : null;
      const posOk = !!out2 && out2.ok === true && Number(out2.writes) >= 1 && Number(out2.count) === 2
        && !!g.offChanged && !!g.boxesChanged && g.selCount === 2;
      /* 收尾：清选区 + 还原视图（清掉 ② 写下的偏移；产品入口，幂等）。放在本断言末尾，
       * 让下一条（真指针手势）从一个干净视图起步。 */
      await ctx.exec('(function () { try { if (window.MM.clearSelection) window.MM.clearSelection(); } catch (e) {}'
        + ' try { if (window.MMApp && window.MMApp.resetView) window.MMApp.resetView(); } catch (e) {} return 1; })()');
      const ok = refuseOk && posOk;
      const refuseWhy = !refuseOk
        ? ('拒绝档不合格：出口=' + !!r.hasApi + ' 清选区=' + !!r.hasClear + ' 状态栏元素=' + !!r.hasStatusEl
          + ' 返回ok=false=' + refused + ' 可读=' + readable + ' 文案有变化=' + changed + ' 偏移表未动=' + r.same)
        : '';
      const posWhy = !posOk
        ? ('正向对照不合格：选中=' + g.selCount + ' 返回=' + J(out2).slice(0, 120)
          + ' 偏移表变了=' + !!g.offChanged + ' 块位置变了=' + !!g.boxesChanged)
        : '';
      return {
        ok: ok,
        text: '拒绝档：状态栏="' + String(r.st1 || '') + '"（原="' + String(r.st0 || '') + '"）｜返回='
          + J(r.out).slice(0, 90) + ' ｜偏移表未动=' + r.same
          + ' ｜成表档：选中=' + g.selCount + ' 返回=' + J(out2).slice(0, 110)
          + ' ｜偏移表变了=' + !!g.offChanged + ' ｜块位置变了=' + !!g.boxesChanged
          + (ok ? '' : ' ⇒ ' + refuseWhy + ' ' + posWhy)
      };
    }
  },
  {
    name: '块拖动与改尺寸：真指针走完整手势，writes 的 offsets/sizes 各 +1，且偏移与尺寸真的变了',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      /* 采不到真输入底座 ⇒ **红**（不是静默跳过：本域这条判据的全部价值就在"真的拖了"） */
      if (!ctx.input || typeof ctx.input.drag !== 'function') {
        return { ok: false, text: '缺真输入底座（ctx.input.drag）⇒ 拖动/改尺寸这件事**没验**，不许当通过' };
      }
      await sleep(200);
      /* 前置（都是**幂等**的产品入口，不改任何判据口径）：
       *   · 退出拖动模式 —— 块手势那一档在拖动模式下会让位给画布（产品语义），本域要的是块手势本身；
       *   · 还原视图 —— 清掉上一条断言写下的偏移并回到 100% 缩放，几何才好量、也不继承别人的位移。
       * ⚠️ **必须回读**（2026-11-05 修）：旧写法把 `setDragMode(false)` 包在 `try { … } catch (e) {}` 里、
       *   且**不回读** —— 它抛错会被吞掉，而 `fdDragMode` 可能仍是 `true`；那时"块手势让位给画布"
       *   会伪装成"拖动不生效"（offsets/sizes 增量 0），看着像产品缺陷。回读不到也**判红**（不许静默当关）。 */
      const pre = JSON.parse(await ctx.exec(`(function () {
        var err = '', before = null, after = null;
        try {
          if (window.MMApp && window.MMApp.dragModeActive) before = !!window.MMApp.dragModeActive();
          else err += '缺 MMApp.dragModeActive（无法回读）；';
        } catch (e) { err += 'dragModeActive(前) 抛错：' + ((e && e.message) || e) + '；'; }
        try {
          if (window.MMApp && window.MMApp.setDragMode) window.MMApp.setDragMode(false);
          else err += '缺 MMApp.setDragMode；';
        } catch (e) { err += 'setDragMode 抛错：' + ((e && e.message) || e) + '；'; }
        try {
          if (window.MMApp && window.MMApp.dragModeActive) after = !!window.MMApp.dragModeActive();
          else err += '缺 MMApp.dragModeActive（无法回读）；';
        } catch (e) { err += 'dragModeActive(后) 抛错：' + ((e && e.message) || e) + '；'; }
        /* ★【2026-11-05 真机红】先清掉屏幕上的**浮动详情框** —— 它会吃掉块的拖拽落点。
         *   真机报文：命中的是 {"tag":"DIV","cls":"fd-scroll"} ⇒ 指针落在详情框的正文区上。
         *   为什么是**测**这一侧清、不是改产品：详情框是 z-index:50 的**浮层**，盖住画布就是它的
         *   正常语义（不透明，用户根本看不见底下的块 ⇒ 不存在"看得见块却拖不动"这种产品缺陷）；
         *   而它属于**跨域残留状态**：冒烟框架的"干净前置"只收模态/浮层一族，
         *   scripts/smoke-state-check.js 的 OPENERS 词表已点名「浮动详情框…各有各的域在收拾」。
         *   本域前面的域（全链跑法下：域 01 直接 dispatch 了一次节点 click）会把它留在屏幕上，
         *   且它**不会自己关**（clearSelection 也不关它）⇒ 这里按产品自己的入口关掉。
         *   关完**必须回读**：关不掉就判红。否则"真指针被吃掉"又会伪装成产品缺陷（本条的由来）。 */
        var fdBefore = 0, fdAfter = 0, fdErr = '';
        function fdVisible() {
          var n = 0, all = document.querySelectorAll('.float-detail');
          for (var i = 0; i < all.length; i++) {
            var el = all[i];
            var cs = (window.getComputedStyle ? window.getComputedStyle(el) : null);
            var disp = (cs && cs.display) || (el.style && el.style.display) || '';
            if (String(disp) !== 'none') n += 1;
          }
          return n;
        }
        try { fdBefore = fdVisible(); } catch (e) { fdErr += '数详情框抛错：' + ((e && e.message) || e) + '；'; }
        if (fdBefore) {
          try {
            if (window.MMApp && window.MMApp.closeAllFloatDetail) window.MMApp.closeAllFloatDetail();
            else if (window.MM && window.MM.closeAllFloatDetail) window.MM.closeAllFloatDetail();
            else fdErr += '屏上有 ' + fdBefore + ' 个浮动详情框，但缺 closeAllFloatDetail（关不掉）；';
          } catch (e) { fdErr += '关详情框抛错：' + ((e && e.message) || e) + '；'; }
          try { fdAfter = fdVisible(); } catch (e) { fdErr += '数详情框(后)抛错：' + ((e && e.message) || e) + '；'; }
        }
        try { if (window.MMApp && window.MMApp.resetView) window.MMApp.resetView(); }
        catch (e) { err += 'resetView 抛错：' + ((e && e.message) || e) + '；'; }
        return JSON.stringify({ before: before, after: after, err: err,
          fd: { before: fdBefore, after: fdAfter, err: fdErr } });
      })()`));
      if (pre.after !== false) {
        return { ok: false, text: '拖动模式前置没成立：回读 dragModeActive=' + J(pre.after)
          + '（须 false；改前=' + J(pre.before) + '）' + (pre.err ? ' ｜' + pre.err : '')
          + ' ⇒ 块手势这一档会让位给画布，本项没验' };
      }
      if (pre.fd && pre.fd.after !== 0) {
        return { ok: false, text: '前置没清干净：屏上还有 ' + pre.fd.after + ' 个可见的浮动详情框'
          + '（改前 ' + pre.fd.before + ' 个）' + (pre.fd.err ? ' ｜' + pre.fd.err : '')
          + ' ⇒ 块的拖拽落点会被它吃掉（真指针落到 .fd-scroll 上），本项没验' };
      }
      await WAIT.frames(ctx, { delayMs: 120 });

      /* 量拖拽起点（在渲染层按**真实盒子**算，别猜）：块正文里（避开标题行与右下角把手）。
       * 方向一律**朝画布中心**走 ⇒ 终点不会越出窗口，也不靠"猜块在屏幕哪半"写死符号。
       * ★【2026-11-05 真帧 · 第三次】把口径从「窗口」改成「**画布**」：
       *   DSH 侧栏展开时 `body.dsh-sidebar-on` 给 `#main` 加 `margin-right: 420px`（`renderer/style.css:185`）
       *   ⇒ 可视画布只剩 ~780px 宽。旧写法拿 `window.innerWidth/2` 当中心、只判"在窗口内"：
       *   把手中心落到 x≈857（已在 `#main` 之外）⇒ 真帧报文 `命中的是 {"tag":"BODY","cls":"dsh-sidebar-on"}`。
       *   现在：中心与"够不够得到"都按 `#jsmind_container` 的**真实矩形 ∩ 视口**算；量不到画布才退回旧口径。
       *   而且"够不到"不再直接判红，先**把块挪进画布**（产品唯一偏移入口 `MM.nudgeOffsetRoot`，最多 3 次），
       *   挪完仍够不到才判红 —— 判据不许建立在"这块恰好可见"上。 */
      const GEO_JS = `(function () {
        var host = document.querySelector('jmnode[nodeid="b-mermaid"]');
        var blk = host ? host.querySelector('.mm-embed-block') : null;
        if (!blk) return JSON.stringify({ ok: false, reason: '找不到 b-mermaid 的块元素' });
        var hd = blk.querySelector('.mm-embed-resize');
        var r = blk.getBoundingClientRect();
        var W = window.innerWidth, H = window.innerHeight;
        /* 画布真实矩形。与下面 geo2 那段是**逐字同一份**（两处各写一遍是刻意的：改成模板插值共享会给
         * 这两段带上插值语法，tests/smoke-60-judgments.test.js 的「模板整体编译」检查就会跳过它们）。 */
        function canvasBox() {
          var el = document.getElementById('jsmind_container') || document.getElementById('main');
          if (!el) return null;
          var b = el.getBoundingClientRect();
          if (!(b && b.width > 0 && b.height > 0)) return null;
          return { l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom),
                   w: Math.round(b.width), h: Math.round(b.height) };
        }
        var cv = canvasBox();
        var p = { x: Math.round(r.left + r.width * 0.35), y: Math.round(r.top + r.height * 0.62) };
        function inCanvas(q) {
          if (!q || !cv) return null;
          return q.x >= cv.l + 2 && q.x <= cv.r - 2 && q.y >= cv.t + 2 && q.y <= cv.b - 2;
        }
        function inside(q) {
          if (!q) return false;
          if (!(q.x > 2 && q.y > 2 && q.x < W - 2 && q.y < H - 2)) return false;
          var ic = inCanvas(q);
          return ic === null ? true : ic;                  // 量不到画布 ⇒ 只判视口（与旧口径相同）
        }
        var cx = cv ? (cv.l + cv.r) / 2 : W / 2, cy = cv ? (cv.t + cv.b) / 2 : H / 2;
        var dxP = p.x > cx ? -64 : 64, dyP = p.y > cy ? -48 : 48;
        /* 够不到时"该把块挪多少"：把点推进画布内（留 32px 余量），单次最多 320（别把块甩出画布） */
        function moveInto(q) {
          if (!cv) return { dx: 0, dy: 0 };
          var M = 32;
          var tx = Math.min(Math.max(q.x, cv.l + M), cv.r - M);
          var ty = Math.min(Math.max(q.y, cv.t + M), cv.b - M);
          function clamp(v) { return Math.max(-320, Math.min(320, Math.round(v))); }
          return { dx: clamp(tx - q.x), dy: clamp(ty - q.y) };
        }
        /* ★ 命中前置（照 37-圆钮工具栏绑定.js 的同一套做法）：真指针走 Chromium 命中测试，
         *   所以"这个坐标点下去会落到谁身上"必须先量出来 —— 块被浮层/详情框/另一块盖住时，
         *   拖动会静默落到别人身上，表现出来只是"offsets 增量 0"（看着像产品缺陷）。
         *   命中就记下 className + 最近的 jmnode 的 nodeid（报文里能直接看出"谁吃掉了点击"）。 */
        var at = (typeof document.elementFromPoint === 'function') ? document.elementFromPoint(p.x, p.y) : null;
        function who(el) {
          if (!el) return null;
          var h = (el.closest ? el.closest('jmnode') : null);
          return { tag: el.tagName || '', cls: String(el.className || '').slice(0, 48),
                   jmn: h ? (h.getAttribute('nodeid') || '') : '' };
        }
        var hit = who(at);
        /* 命中的东西是不是**浮动详情框**（「.float-detail」内部）：单列一个读数，
         * 让下一次红的时候一眼看出"是前置没清干净"还是"真被别的东西盖住"（两种修的落点完全不同）。
         * ⚠️ 本段住在**模板字符串里面** ⇒ 里面一律写「」不写反引号：反引号会把模板串**当场截断**，
         *   剩下的字符被当成代码执行 —— 2026-11-05 真帧那句 THREW: detail is not defined 就是这么来的
         *   （原来这里把「.float-detail」用反引号括起来 ⇒ GEO_JS 在这里被截断，随后「.float-detail」
         *   变成"取属性再减去标识符 detail"，运行时抛 ReferenceError，而 node --check 一句都不报）。
         *   本文件头 ① 的注释记过同一坑（域 50 也踩过）。 */
        var inFloat = !!(at && at.closest && at.closest('.float-detail'));
        /* ★ 两件事必须分开报：命中判据 **不可用**（拿不到）与"命中的不是块"（真被别的东西吃掉）。
         *   旧写法把两者压成同一个 false ⇒ 报文会冤枉产品。 */
        var canHit = !!(at && typeof blk.contains === 'function');
        var inBlock = canHit && blk.contains(at);
        return JSON.stringify({ ok: true, hasHandle: !!hd,
          block: { l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
          p: p, pTo: { x: p.x + dxP, y: p.y + dyP },
          pIn: inside(p), inCanvas: inCanvas(p), canvas: cv, moveTo: moveInto(p),
          hit: hit, canHit: canHit, inBlock: inBlock, inFloat: inFloat, view: { w: W, h: H } });
      })()`;
      /** 把 b-mermaid 的树偏移按**屏幕位移**推着走（产品唯一入口 `MM.nudgeOffsetRoot`）。
       *  base 传**当前偏移**：`nudgeOffsetRoot` 的语义是"base + 位移"（base=null 等于绝对覆盖），
       *  不传当前值的话第二次自愈会把块弹回原点（三次挪动互相抵消 = 看起来"挪了却没用"）。
       *  ⚠️ 参数走**形参**不走模板插值：插值会给这段模板带上插值语法，模板编译检查就会跳过它。 */
      const NUDGE_JS = `(function (DX, DY) {
        var o = null;
        try {
          var t = (window.MM.getTreeOffsets ? window.MM.getTreeOffsets() : null) || {};
          var n = (window.MM.getNodeOffsets ? window.MM.getNodeOffsets() : null) || {};
          o = t['b-mermaid'] || n['b-mermaid'] || null;
        } catch (e) { o = null; }
        try {
          window.MM.nudgeOffsetRoot('b-mermaid', o ? { x: o.x, y: o.y } : null, DX, DY);
        } catch (e) { /* 挪不动 ⇒ 下一次仍量到画布外 ⇒ 判红（不静默） */ }
        return 1;
      })`;
      const nudgeBlock = async (dx, dy) => {
        await ctx.exec('(' + NUDGE_JS + ')(' + Number(dx) + ', ' + Number(dy) + ')');
      };
      /** 关掉屏上所有**浮动详情框**（产品入口；幂等、关不掉也不抛 —— 关不掉就由调用方判红）。
       *  为什么会需要它：详情框是不透明浮层，而且会在**拖动的晚到 click**（300ms）之后自己弹出来，
       *  它的角把手 `.fd-rs-*` 只有 14×14，正好压在块把手上 ⇒ 必须量点前再收一次。 */
      const closeFloatDetail = async () => ctx.exec(`(function () {
        try {
          if (window.MMApp && window.MMApp.closeAllFloatDetail) window.MMApp.closeAllFloatDetail();
          else if (window.MM && window.MM.closeAllFloatDetail) window.MM.closeAllFloatDetail();
        } catch (e) { /* 关不掉：下一轮仍会量到 ⇒ 判红 */ }
        return 1;
      })()`);
      /* ★【2026-11-05 第二轮】命中浮动详情框 ⇒ **当场关掉、等两帧、再量**（最多 3 次）。
       * 上一版只在 ④ 的"前置"里关一次，可真机仍然红 —— 因为详情框可能是**前置之后**才开的：
       * 本页的点击判定有 300ms 延迟窗口（`app-detail-content.js` 的 `noteNodeClick`），
       * 一次真手势收尾产生的 click 会晚 300ms 弹详情框；它正好落在 `WAIT.frames(120ms)` 之后、
       * 量点之前 ⇒ "前置关过了、量的时候又开着"。⇒ 量点这一步做成**自愈**，而不是假设前置赢了一切。
       * 三次之后仍然量到同一个详情框 ⇒ 如实判红（`inFloat` 那条会点名），不静默。
       * ★【2026-11-05 第三次】同一个循环里再加一档自愈：点不在**画布**内 ⇒ 先把块挪进去再量
       * （侧栏展开时画布被压窄，块/把手可能落在 `#main` 之外；不许让判据靠"恰好可见"过关）。 */
      let geo = null;
      let geoClosedFd = 0;
      let geoMoved = 0;
      for (let attempt = 0; attempt < 4; attempt++) {
        geo = JSON.parse(await ctx.exec(GEO_JS));
        if (!geo || !geo.ok) break;
        if (geo.inFloat) {
          await closeFloatDetail();
          geoClosedFd += 1;
          await WAIT.frames(ctx, { delayMs: 120 });
          continue;
        }
        if (geo.pIn) break;
        const mv = geo.moveTo || null;
        if (!mv || (!mv.dx && !mv.dy)) break;          // 画布量不到/推不动 ⇒ 交给下面判红
        await nudgeBlock(mv.dx, mv.dy);
        geoMoved += 1;
        await WAIT.frames(ctx, { delayMs: 160 });
      }
      if (!geo.ok) return { ok: false, text: geo.reason };
      if (!geo.pIn) return { ok: false, text: '块正文里的拖拽起点够不到：点=' + JSON.stringify(geo.p)
        + '（块=' + J(geo.block) + '，画布=' + J(geo.canvas) + '，视口=' + J(geo.view) + '）'
        + '；已把块朝画布内挪 ' + geoMoved + ' 次仍不可达 ⇒ 真指针够不到，本项没验' };
      if (!geo.canHit) return { ok: false, text: '命中判定不可用（块元素没有 contains）⇒ 落点是否命中块无法判定，本项没验' };
      if (!geo.inBlock) return { ok: false, text: '拖动落点没命中块：点=' + JSON.stringify(geo.p) + ' 命中的是 ' + J(geo.hit)
        + (geo.inFloat ? '（**命中的是浮动详情框**：自愈重试关了 ' + geoClosedFd + ' 次仍在 ⇒ 有东西在反复打开它）' : '')
        + '（须命中块自己或块内元素，`blk.contains(命中元素)`）⇒ 真指针会被它吃掉，本项没验' };
      if (!geo.hasHandle) return { ok: false, text: '展开态块上没有改尺寸把手（本域 ② 与 ④ 都要求它存在）⇒ 改尺寸这件事没验' };

      /** 一次性读数：手势计数 + 偏移两桶 + 块的内联尺寸 + 数据里那份 embed（序列化现读，不看 DOM 自证） */
      const JS_READ = `(function () {
        var g = window.MM.embedGesture ? window.MM.embedGesture() : null;
        var tree = window.MM.serializeTree ? window.MM.serializeTree() : null;
        var emb = null;
        /* ⚠️ **起点必须是 tree.data**（2026-11-05 修）：MM.serializeTree() 返回的是
         * { meta, format, data: <根节点> }（renderer/app-core.js 的 serializeTree 包装层），
         * 从这里起走的话 n.id 永远是 undefined ⇒ emb 恒 null ⇒ sizeInData 恒假 ⇒
         * **④ 不论手势好坏都不可能绿**（结构性恒红）。兼容两种形状：探针的假页面返回的是**裸树**。 */
        (function walk(n) {
          if (!n || emb) return;
          if (String(n.id) === 'b-mermaid') { emb = (n.embed && typeof n.embed === 'object') ? n.embed : null; return; }
          (n.children || []).forEach(walk);
        })(tree && tree.data ? tree.data : tree);
        var host = document.querySelector('jmnode[nodeid="b-mermaid"]');
        var blk = host ? host.querySelector('.mm-embed-block') : null;
        return JSON.stringify({
          hasGesture: !!g,
          writes: g && g.writes ? { offsets: g.writes.offsets, sizes: g.writes.sizes } : null,
          lastDrag: g && g.lastDrag ? g.lastDrag : null,
          lastResize: g && g.lastResize ? g.lastResize : null,
          off: { t: window.MM.getTreeOffsets ? window.MM.getTreeOffsets() : null,
                 n: window.MM.getNodeOffsets ? window.MM.getNodeOffsets() : null },
          styleSize: (blk && blk.style) ? { w: blk.style.width, h: blk.style.height } : null,
          dataW: emb ? emb.w : null, dataH: emb ? emb.h : null
        });
      })()`;
      const read = async () => JSON.parse(await ctx.exec(JS_READ));

      const before = await read();
      if (!before.hasGesture || !before.writes) {
        return { ok: false, text: '手势记账出口不可读（MM.embedGesture 缺失）⇒ 拖动这件事没验' };
      }

      /* ---- ① 真指针拖块：按住块正文 → 拖过 4px 阈值 → 松手 ---- */
      await ctx.input.drag(geo.p, geo.pTo, null, { steps: 4, stepDelayMs: 40 });
      const dragged = await WAIT.until(ctx, read, {
        done: (v) => !!(v && v.writes && v.writes.offsets - before.writes.offsets >= 1),
        timeoutMs: 6000, intervalMs: 100
      });
      await WAIT.frames(ctx, { delayMs: 120 });
      const afterDrag = await read();
      const dOffsets = Number(afterDrag.writes.offsets) - Number(before.writes.offsets);
      const offChanged = JSON.stringify(afterDrag.off) !== JSON.stringify(before.off);

      /* ---- ② 真指针改尺寸：按住把手 → 拖过阈值 → 松手（唯一写盘口是 MM.setNodeEmbed） ----
       * ⚠️ **必须重新量一次把手**：上一次拖动已经把整块（连同把手）挪了 (dx, dy) 屏幕像素，
       * 用拖动前那个坐标去按 = 按在空处（首版就是这么错的：改尺寸那一步永远按不到把手，
       * 表面现象是"sizes 增量 0"，看起来像产品缺陷，其实是判据自己拿了过期坐标）。
       * ★【2026-11-05 真帧 · 第三次】报文必须能分开三件事，否则修错落点：
       *   ① **把手不存在**（元素没了）/ ② **把手有元素但尺寸 0**（没渲染出来）/ ③ **把手存在但点在画布外**
       *   —— 真帧那次是 ③：`命中的是 {"tag":"BODY","cls":"dsh-sidebar-on"}`（x≈857 已在 `#main` 之外）。
       *   所以这里多报 `handleRect` / `handleSize` / `canvas` / `inCanvas`；够不到时先把块挪进画布再量。 */
      const GEO2_JS = `(function () {
        var host = document.querySelector('jmnode[nodeid="b-mermaid"]');
        var blk = host ? host.querySelector('.mm-embed-block') : null;
        var hd = blk ? blk.querySelector('.mm-embed-resize') : null;
        if (!hd) return JSON.stringify({ ok: false, reason: '拖完之后展开态块的把手不见了' });
        var hr = hd.getBoundingClientRect();
        var W = window.innerWidth, H = window.innerHeight;
        /* 画布真实矩形（与 GEO_JS 那段逐字同一份，理由见那边的注释） */
        function canvasBox() {
          var el = document.getElementById('jsmind_container') || document.getElementById('main');
          if (!el) return null;
          var b = el.getBoundingClientRect();
          if (!(b && b.width > 0 && b.height > 0)) return null;
          return { l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom),
                   w: Math.round(b.width), h: Math.round(b.height) };
        }
        var cv = canvasBox();
        var handleRect = { l: Math.round(hr.left), t: Math.round(hr.top), w: Math.round(hr.width), h: Math.round(hr.height) };
        var hp = { x: Math.round(hr.left + hr.width / 2), y: Math.round(hr.top + hr.height / 2) };
        function inCanvas(q) {
          if (!q || !cv) return null;
          return q.x >= cv.l + 2 && q.x <= cv.r - 2 && q.y >= cv.t + 2 && q.y <= cv.b - 2;
        }
        function hpIn() {
          if (!(hp.x > 2 && hp.y > 2 && hp.x < W - 2 && hp.y < H - 2)) return false;
          var ic = inCanvas(hp);
          return ic === null ? true : ic;                  // 量不到画布 ⇒ 只判视口（与旧口径相同）
        }
        /* 朝**画布中心**走（旧写法拿窗口中心，侧栏展开时方向会反着推、把块推得更靠边） */
        var cx = cv ? (cv.l + cv.r) / 2 : W / 2, cy = cv ? (cv.t + cv.b) / 2 : H / 2;
        var dx = hp.x > cx ? -56 : 56, dy = hp.y > cy ? -40 : 40;
        /* 够不到时"该把块挪多少"：把把手中心推进画布内（留 32px 余量），单次最多 320 */
        var mv = { dx: 0, dy: 0 };
        if (cv) {
          var M = 32;
          var tx = Math.min(Math.max(hp.x, cv.l + M), cv.r - M);
          var ty = Math.min(Math.max(hp.y, cv.t + M), cv.b - M);
          function clamp(v) { return Math.max(-320, Math.min(320, Math.round(v))); }
          mv = { dx: clamp(tx - hp.x), dy: clamp(ty - hp.y) };
        }
        /* ★ 同一道命中前置，落在**把手**上：按不到把手时 sizes 增量 0 与"产品坏了"是两件事。
         *   这里把命中的元素与它所属的 jmnode 都记进报文，红的时候直接说"是谁吃掉了对把手的点击"。 */
        var at = (typeof document.elementFromPoint === 'function') ? document.elementFromPoint(hp.x, hp.y) : null;
        /* ★ 与 GEO_JS 同一档读数：命中的是不是**浮动详情框内部**。
         * 2026-11-05 真帧实测：拖动松手会产生一个**晚 300ms 的 click**（「app-detail-content.js」的
         * 「noteNodeClick」）⇒ 前置关掉之后详情框又开了，而它的角把手（「.fd-rs-ne」，14×14）
         * 恰好盖在块把手的位置上 ⇒ 报文 命中的是 {"tag":"SPAN","cls":"fd-rs fd-rs-ne"}。
         * 它不是产品缺陷（详情框是不透明浮层，用户看不见底下的块），是本域要清掉的**跨域残留**。
         * ⚠️ 同上：本段住在模板串里 ⇒ 一律「」，不写反引号（写了模板会当场截断）。 */
        var inFloat = !!(at && at.closest && at.closest('.float-detail'));
        var hit = null;
        if (at) {
          var hj = (at.closest ? at.closest('jmnode') : null);
          hit = { tag: at.tagName || '', cls: String(at.className || '').slice(0, 48),
                  jmn: hj ? (hj.getAttribute('nodeid') || '') : '' };
        }
        var canHit = !!(at && typeof hd.contains === 'function');
        var inHandle = canHit && hd.contains(at);
        var br = blk ? blk.getBoundingClientRect() : null;
        return JSON.stringify({ ok: true, hp: hp, hpTo: { x: hp.x + dx, y: hp.y + dy },
          hit: hit, canHit: canHit, inHandle: inHandle, inFloat: inFloat,
          block: br ? { l: Math.round(br.left), t: Math.round(br.top), w: Math.round(br.width), h: Math.round(br.height) } : null,
          handleRect: handleRect, handleSize: { w: handleRect.w, h: handleRect.h },
          canvas: cv, inCanvas: inCanvas(hp), moveTo: mv,
          hpIn: hpIn(), view: { w: W, h: H } });
      })()`;
      /* ★ 自愈（两档，判据一点没放宽：挪完之后仍然要求"真指针命中把手 + sizes 恰好 +1 + 数据尺寸真的变了"）：
       *   ① **被浮动详情框盖住** ⇒ 关掉它再量（详情框是跨域残留：拖动的晚到 click 会在前置之后把它打开，
       *      而它的角把手「.fd-rs-ne」14×14 恰好压在块把手上 —— 2026-11-05 真帧就是这个形态）；
       *   ② **把手不在画布里** ⇒ 把块挪进画布再量。
       *   两种各试最多 3 次；仍然不行 ⇒ 下面如实判红，并报 handleRect / canvas / 命中的是谁。
       *   （关闭入口就是我上面定义的那一个 `closeFloatDetail`，两处共用同一份，不另写第二份。） */
      await closeFloatDetail();          // 拖动的晚到 click 会顺手开详情框 ⇒ 量把手前先主动收一次（省一轮重试）
      await WAIT.frames(ctx, { delayMs: 120 });
      let geo2 = null;
      let handleMoved = 0;
      let handleClosedFd = 0;
      for (let attempt = 0; attempt < 4; attempt++) {
        geo2 = JSON.parse(await ctx.exec(GEO2_JS));
        if (!geo2.ok) break;
        /* ① 被浮动详情框盖住 ⇒ 关掉它、等两帧、再量 */
        if (geo2.inFloat) {
          await closeFloatDetail();
          handleClosedFd += 1;
          await WAIT.frames(ctx, { delayMs: 120 });
          continue;
        }
        /* 把手有元素但**尺寸 0** ⇒ 挪也没用（没渲染出来/被裁成 0），直接交给下面判红 */
        if (!geo2.handleSize || !(geo2.handleSize.w > 0 && geo2.handleSize.h > 0)) break;
        if (geo2.inHandle) break;                        // 命中就是命中（常规路径）
        /* ② 不在画布里 ⇒ 把块挪进画布再量 */
        if (!geo2.hpIn) {
          const mv2 = geo2.moveTo || null;
          if (!mv2 || (!mv2.dx && !mv2.dy)) break;       // 推不动（画布量不到）⇒ 交给下面判红
          await nudgeBlock(mv2.dx, mv2.dy);
          handleMoved += 1;
          await WAIT.frames(ctx, { delayMs: 160 });
          continue;
        }
        break;                                           // 在画布里、也不在详情框里，却没命中 ⇒ 判红
      }
      if (!geo2.ok) return { ok: false, text: geo2.reason + '（拖完之后块=' + J(geo2.block) + '）' };
      if (geo2.inFloat) return { ok: false, text: '改尺寸落点落在**浮动详情框内部**（把手矩形=' + J(geo2.handleRect)
        + '，点=' + JSON.stringify(geo2.hp) + '，命中=' + J(geo2.hit) + '）：已关详情框 ' + handleClosedFd
        + ' 次仍在 ⇒ 有东西在反复打开它（跨域残留清不干净），本项没验' };
      if (!geo2.handleSize || !(geo2.handleSize.w > 0 && geo2.handleSize.h > 0)) {
        return { ok: false, text: '改尺寸把手**有元素但实际尺寸是 '
          + (geo2.handleSize ? geo2.handleSize.w + '×' + geo2.handleSize.h : 'null')
          + '**（handleRect=' + J(geo2.handleRect) + '）⇒ 没渲染出来 / 被裁成 0，真指针按不到，本项没验' };
      }
      if (!geo2.hpIn) return { ok: false, text: '改尺寸把手存在（handleRect=' + J(geo2.handleRect) + '）但中心点 '
        + JSON.stringify(geo2.hp) + ' 落在**画布之外**（canvas=' + J(geo2.canvas) + '，视口=' + J(geo2.view) + '）'
        + '；已把块朝画布内挪 ' + handleMoved + ' 次仍够不到 ⇒ 真指针会落到画布外'
        + '（真帧 2026-11-05 命中 BODY.dsh-sidebar-on 就是这个形态），本项没验' };
      if (!geo2.canHit) return { ok: false, text: '命中判定不可用（把手没有 contains）⇒ 落点是否命中把手无法判定，本项没验' };
      if (!geo2.inHandle) return { ok: false, text: '改尺寸落点没命中把手：点=' + JSON.stringify(geo2.hp) + ' 命中的是 ' + J(geo2.hit)
        + '（把手矩形=' + J(geo2.handleRect) + '，画布=' + J(geo2.canvas) + '，已挪块 ' + handleMoved + ' 次）'
        + '（须命中 `.mm-embed-resize` 自己或它内部）⇒ 真指针对把手的按下会被它吃掉，本项没验' };
      await ctx.input.drag(geo2.hp, geo2.hpTo, null, { steps: 3, stepDelayMs: 40 });
      const resized = await WAIT.until(ctx, read, {
        done: (v) => !!(v && v.writes && v.writes.sizes - afterDrag.writes.sizes >= 1),
        timeoutMs: 6000, intervalMs: 100
      });
      await WAIT.frames(ctx, { delayMs: 160 });
      const afterResize = await read();
      const dSizes = Number(afterResize.writes.sizes) - Number(afterDrag.writes.sizes);
      const lr = afterResize.lastResize;
      /* 尺寸**真的写进数据**了（序列化现读）：与 lastResize 报的 w/h 一致，且与拖动前那份不同 */
      const sizeInData = !!lr && Number(afterResize.dataW) === Number(lr.w)
        && Number(afterResize.dataH) === Number(lr.h);
      const sizeDiffers = !!lr && (Number(afterResize.dataW) !== Number(before.dataW)
        || Number(afterResize.dataH) !== Number(before.dataH));

      /* 判定（每一条都对应一种以前会假绿的情形）：
       *   · dOffsets === 1：计数**确实涨了一次**（旧的 ④ 只判"字段是 number" ⇒ 恒 0 也绿）；
       *   · offChanged：'偏移表真的变了'（计数涨了而数据没动 = 假记账）；
       *   · dSizes === 1 + sizeInData + sizeDiffers：改尺寸那几个 += 1 真的被执行到，
       *     而且落到唯一写盘口（setNodeEmbed）之后的序列化数据里。 */
      const okDrag = dOffsets === 1 && offChanged;
      const okResize = dSizes === 1 && sizeInData && sizeDiffers;
      const ok = okDrag && okResize;
      const why = [
        okDrag ? '' : ('拖动档：offsets 增量=' + dOffsets + '（须 1）偏移表变了=' + offChanged),
        okResize ? '' : ('改尺寸档：sizes 增量=' + dSizes + '（须 1）数据里尺寸对上=' + sizeInData
          + '（data=' + afterResize.dataW + '×' + afterResize.dataH + ' 报=' + (lr ? lr.w + '×' + lr.h : 'null') + '）'
          + ' 与拖动前不同=' + sizeDiffers)
      ].filter(Boolean).join(' ｜');
      return {
        ok: ok,
        text: '拖动模式回读=' + J(pre.after) + '（改前=' + J(pre.before) + '）'
          + ' ｜画布=' + J(geo.canvas) + '（侧栏展开时它比窗口窄 —— 几何一律按它算）'
          + ' ｜拖动落点=' + JSON.stringify(geo.p) + '→' + JSON.stringify(geo.pTo)
          + '（命中=' + J(geo.hit) + '；挪块进画布=' + geoMoved + ' 次）'
          + ' ｜offsets 增量=' + dOffsets + ' ｜偏移表变了=' + offChanged
          + ' ｜把手（拖之后重量）=' + JSON.stringify(geo2.hp) + '→' + JSON.stringify(geo2.hpTo)
          + '（命中=' + J(geo2.hit) + '；把手矩形=' + J(geo2.handleRect) + '）'
          + ' ｜sizes 增量=' + dSizes + ' ｜数据尺寸=' + afterResize.dataW + '×' + afterResize.dataH
          + ' ｜真输入事件数=' + (typeof ctx.input.sentCount === 'function' ? ctx.input.sentCount() : '?')
          + ' ｜等待轮次=' + dragged.tries + '/' + resized.tries
          + (ok ? '' : ' ⇒ ' + why)
      };
    }
  },
  {
    /* 【2026-11-05 · 老板点名：「刚打开的时候这些块怎么叠在一起了，加一个不能叠起来的判定」】
     * 这条断言守的是**判定本身在真页面上会响**，用三面夹：
     *   A 面（必须红）：把 b-mermaid **下移 58px**（= 两个兄弟节点的中心距：节点高 38 + vspace 20）
     *     ⇒ 两块中心重合 ⇒ 必然相交，`ok` 必须 false、`pairs` 点名这一对、面积 > 0。
     *     为什么**不再依赖"打开时那两块本来就叠"**：相交条件 = 块高 H > 72，而 mermaid 块的高度
     *     取决于它实际渲染出来的图（图源/字体一变就可能不叠）⇒ 判据不许建立在"大概会叠"上。
     *   B 面（必须绿）：把 b-mermaid **下移 300px**（走**既有**的树偏移唯一入口 `MM.nudgeOffsetRoot`，
     *     不新开坐标表）⇒ 必须 ok=true 且两块都还在（complete）。**缺 B 面，"恒 false"的判据也能过 A 面**。
     *     为什么是"下移"：夹具里的 mermaid 是 `flowchart LR`（宽而矮），高度方向分开与"它渲染多宽"无关；
     *     300 也留在 1200×800 窗口内（左右移会把块推出视口，裁剪一摘元素就会读成 blocks<2）。
     *   C 面（再回到红）：再下移回 58 ⇒ 又必须 false（读数跟着真实几何走，不是被上面某步喂成绿的）。
     * ⚠️ 三面**每面都要求** `complete=true`（量到了才谈得上"叠没叠"）。这正是 2026-11-05 真帧
     *    抓到的那条缺陷：`blocks=0 / skipped=0 / complete=false / ok=true` —— 一份"一个块都没看见"
     *    的报告长得像"没叠"。⇒ 产品侧同步改了两处（`currentJm` 取当前导图 + `ok` 并上 `complete`）。 */
    name: '块不许叠：真帧里相交必报（含面积）→ 分开后转绿 → 再叠回红；三面都要求 complete',
    run: async (ctx) => {
      const open = await ensureOpen(ctx);
      if (!open.ok) return { ok: false, text: open.text };
      await sleep(200);
      /* 前置：上一条断言（③成表 / ④拖动）会改偏移与尺寸；这里**只用产品既有入口**复位：
       * `MM.resetView()` = 缩放回 100% + 清树偏移 + 根居中（`renderer/app-view.js` 的唯一实现）。
       * 缩放必须是 100% —— 下面那些位移是按**屏幕像素**给的（`nudgeOffsetRoot` 会除以 scale）。 */
      await ctx.exec('(function () { if (window.MM.resetView) window.MM.resetView();'
        + ' if (window.MM.clearSelection) window.MM.clearSelection(); return 1; })()');
      await WAIT.frames(ctx, { delayMs: 200 });

      const rep = async () => JSON.parse(await ctx.exec('JSON.stringify(window.MM.blockOverlapReport())'));
      const nudge = async (dy) => {
        await ctx.exec('(function () { window.MM.nudgeOffsetRoot("b-mermaid", null, 0, ' + dy + '); return 1; })()');
        await WAIT.frames(ctx, { delayMs: 240 });
      };
      const bad = [];

      /* ---- A 面：两块确定地叠在一起 ⇒ ok=false，pairs 点名这一对，并给出重叠面积 ---- */
      await nudge(-58);
      const a = await rep();
      if (a.blocks !== 2) {
        /* ★ 量不到时**当场把"为什么"写进报文**（lead 点名要查的那件事：夹具挂没挂上 / 取的哪棵树）。
         * 上一版只报 `量到块数=0`，还得人回来翻代码才知道 `source` 是 `none` 还是 `state`。 */
        let diag = null;
        try {
          diag = JSON.parse(await ctx.exec(`(function () {
            var st = (window.MMApp && window.MMApp.getState) ? window.MMApp.getState() : null;
            return JSON.stringify({
              hasLayered: !!document.querySelector('jmnode[nodeid="b-layered"]'),
              hasMermaid: !!document.querySelector('jmnode[nodeid="b-mermaid"]'),
              jmNodes: document.querySelectorAll('jmnode[nodeid]').length,
              hasJm: !!(st && st.jm),
              project: (st && st.project && st.project.name) || null
            });
          })()`));
        } catch (e) { diag = { err: String((e && e.message) || e) }; }
        bad.push('A 面（相交）：量到块数=' + a.blocks + '（须 2）｜取树来源 source=' + a.source
          + '｜skipped=' + a.skipped + ' ' + J(a.skippedIds) + '｜页面诊断=' + J(diag));
      }
      if (a.complete !== true) {
        bad.push('A 面（相交）：complete=' + a.complete + '（须 true；source=' + a.source
          + '；skipped=' + a.skipped + ' ' + J(a.skippedIds) + '）');
      }
      /* ★ 取树来源必须是**真取到了**（'none' = 压根没拿到导图）。
       * 2026-11-05 真帧就是这样绿的：产品省略 `jm` 时取不到树、直接返回空报告，而它的 `ok`
       * 初值是 `true` ⇒ 报文 `blocks=0 / complete=false / ok=true`。产品侧已改成
       * `ok = complete && pairs.length===0`；这里再从**读数侧**钉一次 —— 两份都不许单独回退。 */
      if (!a.source || a.source === 'none') {
        bad.push('A 面（相交）：取树来源 source=' + J(a.source) + '（须 arg/state/last-sync 之一）'
          + ' ⇒ 报告压根没拿到导图，什么也没证明');
      }
      if (a.ok !== false) bad.push('A 面（相交）：两块相交时 ok=' + a.ok + '（须 false）');
      const pa = (a.pairs || [])[0];
      if (!pa) bad.push('A 面（相交）：pairs 为空（须点名相交的那一对）');
      else {
        const named = [String(pa.a), String(pa.b)].sort().join('|');
        if (named !== 'b-layered|b-mermaid') bad.push('A 面（相交）：点名的不是那两块，而是 ' + named);
        if (!(Number(pa.overlapArea) > 0)) bad.push('A 面（相交）：overlapArea=' + pa.overlapArea + '（须 >0）');
        if (!pa.rectA || !pa.rectB) bad.push('A 面（相交）：缺 rectA/rectB');
      }

      /* ---- B 面：分开 ⇒ ok=true ----
       * 下移 300px：两块高度各 44 与 H，(44+H)/2 < 300 对 H < 556 恒成立 ⇒ 必然分开；
       * 竖直方向也是"与 mermaid 实际渲染多宽无关"的那一维（它是 LR 流程图，宽而矮）。 */
      await nudge(300);
      const b = await rep();
      if (b.blocks !== 2) bad.push('B 面（分开）：量到块数=' + b.blocks + '（须 2；skipped=' + b.skipped + ' ' + J(b.skippedIds) + '）');
      if (b.complete !== true) bad.push('B 面（分开）：complete=' + b.complete + '（skipped=' + b.skipped + '）');
      if (b.ok !== true) {
        bad.push('B 面（分开）：ok=' + b.ok + '（须 true；pairs=' + J(b.pairs).slice(0, 160) + '）');
      }

      /* ---- C 面：再叠回去 ⇒ 又必须 false（读数跟着真实几何走，不是被上面某一步喂成绿的） ---- */
      await nudge(-58);
      const c = await rep();
      if (c.blocks !== 2) bad.push('C 面（再叠）：量到块数=' + c.blocks + '（须 2）');
      if (c.complete !== true) bad.push('C 面（再叠）：complete=' + c.complete);
      if (c.ok !== false) bad.push('C 面（再叠）：ok=' + c.ok + '（须回到 false）');

      const rect = (x) => x ? ('x[' + Math.round(x.left) + ',' + Math.round(x.right) + '] y['
        + Math.round(x.top) + ',' + Math.round(x.bottom) + ']') : 'null';
      return {
        ok: bad.length === 0,
        text: '两块真实矩形：' + (pa ? (pa.a + ' ' + rect(pa.rectA) + ' / ' + pa.b + ' ' + rect(pa.rectB)) : '（没量到）')
          + ' ｜相交对=' + (a.pairs || []).length
          + '（' + (a.pairs || []).map((p) => p.a + '∩' + p.b + ' ' + p.overlapArea + 'px²').join('；') + '）'
          + ' ｜complete=' + a.complete + ' ｜skipped=' + a.skipped + J(a.skippedIds)
          + ' ｜取树来源(source)=' + a.source
          + ' ｜下移 300 后 ok=' + b.ok + '（pairs=' + (b.pairs || []).length + '）'
          + ' ｜再叠回 ok=' + c.ok
          + (bad.length ? ' ⇒ ' + bad.join('；') : '')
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
    const hb = await handBack(ctx);
    const gone = removeFixture();
    return {
      ok: !!r.ok && hb.ok && gone,
      text: r.text + ' ｜交还=' + hb.text + ' ｜夹具已删=' + gone
    };
  }
};

/* 夹具自述。`data` 那一格是 **2026-11-05 恒绿审计**新增：此前本行只有 `name` / `nodes` / `asserts`
 * 三个**没人读**的数（全仓除定义外 **0 处消费者**）⇒ 加一条断言、或把夹具换成别的形状，
 * 都不会有任何东西变红（自述腐坏）。现在 `tests/smoke-60-judgments.test.js` 拿 `data()` **现算**
 * 节点数 / 项目名，并把"文件头说的形状 == 夹具的形状"钉成断言 ——
 * `.review/20261105-域60加严/README.md` §5 第 4 条自己记的那笔"没有机械门禁核对文件头"由此销账。 */
/* ★【2026-11-05 · 断言异常不再裸奔成 THREW】
 * 真帧打回过一次：`[FAIL] 块拖动与改尺寸 … :: THREW: detail is not defined` —— 报文只有一句
 * 没头没尾的 ReferenceError，既分不清是**断言自己**抛的还是**页面里**抛的，也看不到行号，
 * 等于这条判据"连跑都跑不到"（比红更糟：连"哪儿坏了"都不说）。
 *
 * 这一层护栏做三件事（**只加可读性，不改任何判定语义**）：
 *   ① 断言体抛错 ⇒ 转成一条**普通失败**（`ok:false`），不再让整条 THREW 盖掉"是哪一步"；
 *   ② 附上**页内错误**（`window.__mm60Errors`，由 `ensureOpen` 装的一次性 `error` 监听收集，
 *      带 `src:line:col`）—— 页面里抛的错原本根本不会进断言报文；
 *   ③ 两样写进同一行文本 ⇒ 下一次红直接指到"文件:行"。
 * ⚠️ 它**不吞错**：`ok` 仍是 false、原因照样打印；只是把"崩了"变成"红得有据"。 */
const RAW_RUN = assertions.map((a) => a.run);
assertions.forEach((a, i) => {
  a.run = async (ctx) => {
    try {
      return await RAW_RUN[i](ctx);
    } catch (e) {
      let pageErrs = '';
      try {
        const raw = await ctx.exec('JSON.stringify((window.__mm60Errors || []).slice(0, 3))');
        if (raw && raw !== '[]') pageErrs = ' ｜页内错误：' + raw;
      } catch (e2) { /* 连页内读数都拿不到 ⇒ 只报断言这一条 */ }
      return { ok: false, text: '断言抛错（不再是裸 THREW）：' + ((e && e.message) || String(e)) + pageErrs };
    }
  };
});

assertions.fixture = { name: FIXTURE, nodes: 3, asserts: assertions.length, data: fixtureData };

module.exports = assertions;
