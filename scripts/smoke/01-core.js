/* ============================================================
 * scripts/smoke/01-core.js —— 冒烟断言分域 01：核心加载与视图基线
 * （加载就绪 / 点击→浮动详情 / 详情定位 / 滚轮缩放 / 缩放范围 /
 *   单一 transform 缩放模型 / 单一 DOM 树 / 面板无滚动条）
 *
 * 由入口 scripts/smoke-assertions.js 按顺序拼接执行。
 * 本文件是对拆分前单体 smoke-assertions.js 的逐字搬运，勿改断言文案与顺序。
 *
 * ------------------------------------------------------------
 * 【2026-11-05 修：本域不再依赖"上次打开的项目 / 真实项目内容"】
 *
 * 现场（实测）：第 2/3 条红 —— `click node → float detail shows :: no node el`、
 *   `float detail sits below its node box :: missing`。
 * 旧实现：第 1 条 `openProject("comnet")` —— 项目**内容**来自真实 `projects/`（冒烟只把整个目录
 *   复制成沙箱副本，见 `main.js` 的 `SMOKE_PROJECTS_DIR`）⇒ 这两条断言一直在**量真实的 comnet
 *   长什么样**，而不是量本域要验的那件事。
 * 真因（不是"功能改坏了"，实测两条读数）：
 *   ① 产品规则「打开项目**只展开根**」（域 17 第 ② 条钉着：打开后 `root.expanded=true`、
 *      第 1 层主题 `expanded=false`）⇒ 打开时**只有第 1 层节点进 DOM**；
 *   ② 真实 `comnet` 里 `tcp-handshake` 在**第 4 层**（`_projects-cleared-20261103/comnet/comnet.json`
 *      只读现算：889 节点、`root.expanded=true`、第 1 层只有 `comp-net/wlan-book/md-root` 三个、
 *      `tcp-handshake` 深度 = 4）⇒ 画面上只有三个根主题，`jmnode[nodeid="tcp-handshake"]`
 *      物理上不存在 ⇒ `no node el` / `missing`。项目越大越深，这两条就越必然红。
 * 改法（**本域自己决定打开哪个项目，且内容由本文件定死**）：
 *   · 本域把夹具项目 `zz-smoke-01-core` **写进冒烟沙箱**（`AI_MINDMAP_PROJECTS_DIR`，
 *     由 `main.js` 在 `--smoke` 下注入；没有它就**当场抛**，绝不回退到真实 `projects/`）；
 *   · 判据节点 `tcp-handshake` 放在夹具的**第 1 层** ⇒ 按"只展开根"的规则也一定渲染；
 *   · 第 1 条把自己打开的项目名**打进日志**（`[smoke] 域 01：…`）与报文 ⇒ 排查时一眼看到跑的是哪个项目；
 *   · 第 3 条末尾把界面**交还** `comnet`（`handBack`）—— 这是**跨域契约**，与夹具是两件事：
 *     夹具是本域的**输入**，`comnet` 是本域交还给下游的**出口状态**。为什么出口必须是它：
 *     域 02/03/05/10 自己**一次都不打开项目**（实测 `openProject` 出现 0 次），它们直接从
 *     "当前项目"里取 `tcp-handshake`；旧实现是靠"第 1 条顺手打开 comnet"**隐式**满足的，
 *     本批把它改成**显式**：谁负责交还、交还哪个项目，写在 `HAND_BACK` 那一处。
 * ⚠️ 出口这条契约**仍然跟着真实项目内容走**（域 02 要 `comnet` 的 `tcp-handshake` 上有图片）
 *   —— 那是下游域的缺陷，本批**只列不改**（清单见 `.review/20261105-冒烟隔离/README.md` §5）。
 * ⚠️ 为什么"交还"塞在第 3 条尾部、不新加一条断言：`docs/VERIFY.md` 的「冒烟断言」真值是
 *   `scripts/smoke-assertions.js` 的 `.length`（现 418）；加一条就要重生成该文件（`facts:write`
 *   要跑 vitest）⇒ 本批**新增冒烟断言 0 条**，把收尾并进本域**最后一条需要夹具**的断言里，
 *   交还结果写进报文（失败即红，契约破了要说出来）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
/** 写盘**唯一出口**（见 `docs/ARCHITECTURE.md` §6 横切规矩 ①）：夹具也不自己写第二份原子写 */
const { writeFileAtomic } = require('../../src/data-store.js');
const { judgeZoom } = require('./zoom-judge.js');   // 判据唯一实现（含反例单测）

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ============================================================
 * 冒烟夹具项目：**本域自建、自开、自收**
 * ------------------------------------------------------------
 * 为什么不是"打开某个真实项目"：真实项目的内容是**别人在变的状态**（节点数、深度、展开态），
 * 断言会跟着它飘 —— 这就是本次两条红的来源。夹具的内容由本文件决定 ⇒ 可预期、可复现。
 * 形状与 `mm-cli init` + `add --detail-md` 的产物同构（现场用 CLI 造了一份对照）。
 * ============================================================ */

/** 夹具项目名。`zz-` 前缀是冒烟夹具的约定（域 19/20/41/45/46/48/49/51/57/58/59 同）。 */
const FIXTURE = 'zz-smoke-01-core';

/** 判据锚点节点：**必须是夹具的第 1 层**（打开项目只展开根 ⇒ 只有第 1 层一定渲染）。 */
const NODE = 'tcp-handshake';

/** 本域结束时**要在界面上留下**的项目 = 跨域契约（**不是**本域的夹具）。
 *  域 02/03/05/10 自己不打开项目（`openProject` 出现 0 次）⇒ 它们默认"当前项目里有
 *  `tcp-handshake`"；旧实现靠第 1 条顺手打开 comnet 满足它，本批改成这一处显式声明。
 *  ⚠️ 这条契约**仍然跟着真实项目内容走**：本批只把它从"隐式"改成"显式"，不替下游修。 */
const HAND_BACK = 'comnet';

/** 进来时开着哪个项目（只在收尾交还时用；本域判据一条都不读它）。 */
let ENTRY_PROJECT = '';

/** 交还结果（`handBack()` 写在最后一条需要夹具的断言里；报文与判据都读这一份）。 */
let backStatus = { ok: true, text: '(尚未交还)' };

/** 夹具的项目 JSON（`detail` 里带"三次握手" —— 第 2/3 条要判的就是它渲染出来的正文）。 */
function fixtureData() {
  return {
    meta: { name: FIXTURE, author: '', version: '0.0.0', formatVersion: 2 },
    format: 'node_tree',
    data: {
      id: 'root',
      topic: '冒烟夹具（01-core 自建）',
      expanded: true,
      children: [
        {
          id: NODE,
          topic: 'TCP 三次握手',
          expanded: true,
          detail: '<h2>三次握手</h2><p>SYN → SYN+ACK → ACK。本节点由 scripts/smoke/01-core.js 写进冒烟沙箱。</p>',
          children: [
            { id: 'tcp-reliable', topic: '可靠性（第 2 层：打开项目时按产品规则收起）', expanded: false, children: [] }
          ]
        },
        { id: 'tcp-close', topic: '四次挥手（第 1 层）', expanded: false, children: [] }
      ]
    }
  };
}

/** 真实项目根（`<repo>/projects`）—— **只用来拒绝写它**，从不写。 */
const REAL_ROOT = path.resolve(path.join(__dirname, '..', '..', 'projects'));

/**
 * 冒烟沙箱根：**只认** `main.js` 在 `--smoke` 下注入的 `AI_MINDMAP_PROJECTS_DIR`。
 * 取不到就抛（"采不到真值 ⇒ 红"，且绝不把测试数据写进真实 `projects/`）。
 * @returns {string} 绝对路径
 */
function sandboxRoot() {
  const raw = process.env.AI_MINDMAP_PROJECTS_DIR;
  if (!raw || !String(raw).trim()) {
    throw new Error('没有 AI_MINDMAP_PROJECTS_DIR（不在 --smoke 沙箱路径里？）'
      + ' ⇒ 本域拒绝写夹具项目：绝不把测试数据写进真实 projects/');
  }
  const root = path.resolve(String(raw));
  if (root === REAL_ROOT) {
    throw new Error('AI_MINDMAP_PROJECTS_DIR 指向真实项目根（' + root + '）⇒ 拒绝写夹具项目');
  }
  return root;
}

/**
 * 把夹具写进沙箱（幂等：先删后写 ⇒ 每次跑都是同一份字节）。
 * 写盘走**唯一出口** `src/data-store.js` 的 `writeFileAtomic`（不自己写第二份
 * tmp+rename）—— 门禁 S2 的规矩：受管文本的写盘出口只有一个（本域写的是沙箱夹具，
 * 但那条规矩没有"测试可以例外"的条款；顺带也避免了"写到一半留下半截 JSON"）。
 * @returns {string} 夹具 JSON 的绝对路径（写进日志用）
 */
function writeFixture() {
  const dir = path.join(sandboxRoot(), FIXTURE);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  writeFileAtomic(path.join(dir, FIXTURE + '.json'), JSON.stringify(fixtureData(), null, 2) + '\n');
  return path.join(dir, FIXTURE + '.json');
}

/** `sandboxRoot()` 的不抛版本（收尾用：收尾不该因为环境缺失而再抛一次） */
function sandboxRootOrEmpty() {
  try { return sandboxRoot(); } catch (e) { return ''; }
}

/**
 * 收尾：把界面**交还**下游域要的那个项目（`HAND_BACK`，缺它才退回"进来时那个项目"）。
 * 为什么必须交还：域 02/03/05/10 自己不开项目，直接从"当前项目"里取 `tcp-handshake` ——
 *   旧实现是靠第 1 条顺手打开 comnet 隐式满足的；夹具化之后这一跳必须显式说出来。
 * 三态（口径同工程惯例：动作失败要红，环境缺数据不许假装成功，也不许当成产品缺陷）：
 *   · 交还成功 ⇒ `ok:true`；
 *   · 目标打不开 ⇒ `ok:false`（跨域契约破了要**当场红**，别让下一个域替我们踩）；
 *   · 沙箱里压根没有这个项目 ⇒ `ok:true` + **大声打印**（下游域会以它们自己的红指出"没有这份数据"）。
 * @returns {Promise<{ok:boolean,text:string}>}
 */
async function handBack(ctx) {
  const root = sandboxRootOrEmpty();
  const has = (name) => !!name && !!root && fs.existsSync(path.join(root, name, name + '.json'));
  const target = has(HAND_BACK) ? HAND_BACK : (has(ENTRY_PROJECT) ? ENTRY_PROJECT : '');
  if (!target) {
    console.log('[smoke] 域 01：沙箱里没有 ' + HAND_BACK + '（也没有进来时那个项目）⇒ 不交还；'
      + '下游域（02/03/05/10 自己不打开项目）会因拿不到 ' + NODE + ' 而红 —— 原因在数据不在本域动作');
    return { ok: true, text: '未交还（沙箱里没有 ' + HAND_BACK + '）' };
  }
  try {
    const ok = await ctx.exec('window.MMApp.openProject(' + JSON.stringify(target) + ')');
    console.log('[smoke] 域 01：交还项目=' + target + '（进来时=' + (ENTRY_PROJECT || '(无)') + '）→ ' + ok);
    return { ok: ok === true, text: target + (ok === true ? '（已交还）' : '（**交还失败**）') };
  } catch (e) {
    const msg = (e && e.message) || String(e);
    console.log('[smoke] 域 01：交还项目失败=' + msg);
    return { ok: false, text: target + '（**交还抛错**：' + msg + '）' };
  }
}

const assertions = [
  {
    name: 'renderer loaded, jsMind ready (opens its own fixture project, not "the last one")',
    run: async (ctx) => {
      /* ① 只**记下**进来时开着哪个项目（日志 + 交还时的兜底目标）—— 本域的判据一条都不读它。
       *    旧实现缺的正是这一步：它直接冲着真实项目 `comnet` 去，于是断言的成败跟着真实数据走。 */
      ENTRY_PROJECT = String((await ctx.exec(
        '(function () { var s = window.MMApp.getState(); return (s && s.project && s.project.name) || ""; })()'
      )) || '');
      /* ② 夹具先落进**冒烟沙箱**（AI_MINDMAP_PROJECTS_DIR）；真实 projects/ 一个字节都不碰 */
      const file = writeFixture();
      /* ③ 显式打开**本域自己指定的**项目：不听"上次打开的是谁"，也不看真实项目的内容 */
      await ctx.exec('window.MMApp.openProject(' + JSON.stringify(FIXTURE) + ')');
      let ready = false;
      for (let i = 0; i < 40; i++) {
        ready = (await ctx.exec(
          'window.__mindReady === true && window.MMApp.getState().project && window.MMApp.getState().project.name === ' + JSON.stringify(FIXTURE)
        )) === true;
        if (ready) break;
        await sleep(200);
      }
      /* ④ "点得到"的前置：**盘上有这个节点 ≠ DOM 里有这个节点**。
       *    产品规则「打开项目只展开根」只渲染第 1 层 ⇒ 夹具把判据节点放在第 1 层；
       *    真实 comnet 把它埋在第 4 层（见文件头证据）⇒ 旧写法注定拿不到这个元素。 */
      const sel = 'jmnode[nodeid="' + NODE + '"]';
      let clickable = false;
      for (let i = 0; i < 20; i++) {
        clickable = (await ctx.exec('!!document.querySelector(' + JSON.stringify(sel) + ')')) === true;
        if (clickable) break;
        await sleep(100);
      }
      const onScreen = await ctx.exec('document.querySelectorAll("jmnode[nodeid]").length');
      const text = '项目=' + FIXTURE + ' ｜ 就绪=' + ready + ' ｜ 可点节点（' + NODE + '）=' + clickable
        + ' ｜ 屏上 jmnode 数=' + onScreen + ' ｜ 夹具=' + file + ' ｜ 进来时开着=' + (ENTRY_PROJECT || '(无)');
      console.log('[smoke] 域 01：' + text);
      return { ok: ready && clickable, text: text };
    }
  },
  {
    name: 'click node → float detail shows',
    run: async (ctx) => {
      // 模拟真实鼠标点击节点（非手动调 showDetail）：验证 点击→选中→浮动详情 全链路
      const chk = await ctx.exec(
        `(function () {
          var nodeEl = document.querySelector('jmnode[nodeid="tcp-handshake"]');
          if (!nodeEl) {
            // 红的时候要说清楚"当时开的是哪个项目"（旧报文只有一句 no node el，排查得靠猜 ✗）
            var st = window.MMApp.getState();
            return 'no node el（当时项目=' + ((st && st.project && st.project.name) || '(无)') + '）';
          }
          nodeEl.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
          var fd = document.querySelector('.float-detail');
          var visible = fd && fd.style.display !== 'none';
          var dc = document.querySelector('.float-detail .fd-detail-content');
          var text = dc ? dc.textContent.trim() : '';
          return 'visible=' + visible + ' len=' + text.length + ' hasHandshake=' + (text.indexOf('三次握手') >= 0);
        })()`
      );
      return { ok: /visible=true/.test(chk) && /hasHandshake=true/.test(chk), text: chk };
    }
  },
  {
    name: 'float detail sits below its node box (no flip, no clamp)',
    run: async (ctx) => {
      // 契约（positionFdBox · follow）：固定出现在「节点框的下面 +8px」；
      // 不上下翻转（否则节点上下移动时会上下区间跳）、也不夹进可见区。
      let chk = null, thrown = null;
      try {
        chk = await ctx.exec(
          `(function () {
            var app = window.MMApp;
            app.positionFloatDetail();
            var fd = document.querySelector('.float-detail');
            var nodeEl = document.querySelector('jmnode[nodeid="tcp-handshake"]');
            if (!fd || fd.style.display === 'none' || !nodeEl) return 'missing';
            var fr = fd.getBoundingClientRect();
            var nr = nodeEl.getBoundingClientRect();
            var gap = Math.round(fr.top - nr.bottom);
            var cx = Math.round(fr.left + fr.width / 2);
            var ncx = Math.round(nr.left + nr.width / 2);
            return JSON.stringify({
              below: fr.top >= nr.bottom - 1, gap: gap,
              dxCenter: Math.abs(cx - ncx),
              fdTop: Math.round(fr.top), nodeBottom: Math.round(nr.bottom),
              ok: fr.top >= nr.bottom - 1 && gap >= 6 && gap <= 10 && Math.abs(cx - ncx) <= 2
            });
          })()`
        );
      } catch (e) {
        thrown = e;
      } finally {
        /* 收尾：把界面交还**下游域要的那个项目**（`HAND_BACK` = comnet）—— 本域**最后一条需要夹具**
         * 的断言，交还点就放在这里。为什么必须交还：域 02/03/05/10 自己不开项目，直接从"当前项目"
         * 里取 `tcp-handshake`（旧实现是靠第 1 条顺手打开 comnet 隐式满足的）。
         * 交还失败 ⇒ 本条判红：跨域契约破了要**说出来**，不能让下一个域替我们踩。 */
        backStatus = await handBack(ctx);
      }
      if (thrown) throw thrown;
      let ok = false, detail = chk;
      try { ok = JSON.parse(chk).ok; } catch (e) { detail = chk; }
      return { ok: ok === true && backStatus.ok, text: detail + ' ｜ 交还项目=' + backStatus.text };
    }
  },
  {
    name: 'wheel zoom at pointer',
    run: async (ctx) => {
      // 滚轮=缩放（非滚动）：派发 wheel 事件 → jsMind zoom_current 变化
      const chk = await ctx.exec(
        `(function () {
          var app = window.MMApp;
          var jm = app.getState().jm;
          if (!jm) return 'no jm';
          var before = jm.view.zoom_current;
          var panel = document.querySelector('jmnodes').parentElement;
          var rect = panel.getBoundingClientRect();
          var e1 = new WheelEvent('wheel', { deltaY: -100, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2, bubbles: true, cancelable: true });
          panel.dispatchEvent(e1);
          var after = jm.view.zoom_current;
          // 还原
          var e2 = new WheelEvent('wheel', { deltaY: 100, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2, bubbles: true, cancelable: true });
          panel.dispatchEvent(e2);
          var restored = jm.view.zoom_current;
          return 'before=' + before + ' after=' + after + ' restored=' + restored;
        })()`
      );
      return { ok: /after=1\.1/.test(chk) && /restored=1/.test(chk), text: chk };
    }
  },
  {
    name: 'zoom range extended (0.15–4, beat old 2.1 cap)',
    run: async (ctx) => {
      // 配置生效 + 边界真实可达：缩小应低于旧下限 1 并受面板/最小限制卡住，
      // 放大应超过旧上限 2.1 直到新 max≈4；最后还原到 1
      const chk = await ctx.exec(
        `(function () {
          var jm = window.MMApp.getState().jm;
          if (!jm) return 'no jm';
          var z = jm.view.opts.zoom;
          var panel = document.querySelector('jmnodes').parentElement;
          var rect = panel.getBoundingClientRect();
          var cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
          var fire = function (deltaY, n) {
            for (var i = 0; i < n; i++) {
              panel.dispatchEvent(new WheelEvent('wheel', { deltaY: deltaY, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
            }
          };
          fire(100, 60);
          var minReached = jm.view.zoom_current;
          fire(-100, 80);
          var maxReached = jm.view.zoom_current;
          fire(100, 30);
          var restored = jm.view.zoom_current;
          return JSON.stringify({ confMin: z.min, confMax: z.max, minReached: minReached, maxReached: maxReached, restored: restored });
        })()`
      );
      let ok = false, detail = chk;
      try {
        const o = JSON.parse(chk);
        ok = o.confMin === 0.15 && o.confMax === 4
          && o.minReached < 0.21
          && o.maxReached > 3.5
          && Math.abs(o.restored - 1) < 0.1;
      } catch (e) { detail = chk; }
      return { ok, text: detail };
    }
  },
  {
    name: 'zoom 只落在视图层、不退化隐藏滚动（读产品自己的 fdViewState）',
    run: async (ctx) => {
      /* ⚠️【2026-11-07 判据第二次修正】两次都栽在"读实现细节"：
       *   ① 老版读 `jmnodes.style.transform` 字符串 —— 实现换了载体后读到空串 ⇒ 假红；
       *   ② 我改成量 jmnodes 的包围盒比 —— 但缩放现在落在**别的视图层**上（fdViewEls()），
       *      jmnodes 的 rect 不含那层 transform ⇒ ratio 恒 1 ⇒ 还是假红。
       * 正确姿势：读产品自己给的只读读数 `MM.fdViewState()`（它报"缩放到底落在哪些元素上、各自 tf"），
       * 断言：有层带 scale(3)、scroll 恒 0、还原视图后根节点回到面板中心。 */
      const chk = await ctx.exec(
        `(function () {
          var app = window.MMApp; var jm = app.getState().jm;
          if (!jm) return JSON.stringify({ ok: false, why: 'no jm' });
          var panel = document.querySelector('jmnodes').parentElement;
          app.resetView();
          window.MM.setViewScale(3);
          app.positionFloatDetail();
          var st = (window.MM.fdViewState ? window.MM.fdViewState() : null);
          if (!st) return JSON.stringify({ ok: false, why: '没有 MM.fdViewState（读数入口缺失）' });
          var applied = st.applied || [];
          var scaled = applied.filter(function (a) { return /scale\\(3(\\.0+)?\\)/.test(String(a.tf)); });
          var sl = panel.scrollLeft, stv = panel.scrollTop;
          var ovY = (window.getComputedStyle ? window.getComputedStyle(panel).overflowY : null);
          var zoom = jm.view ? jm.view.zoom_current : null;
          return new Promise(function (res) {
            app.resetView();
            requestAnimationFrame(function () { requestAnimationFrame(function () {
              var rootEl = document.querySelector('jmnode[nodeid="root"]');
              var pr = panel.getBoundingClientRect();
              var r = rootEl ? rootEl.getBoundingClientRect() : null;
              var centered = !!r
                && Math.abs((r.left + r.width / 2) - (pr.left + pr.width / 2)) <= 3
                && Math.abs((r.top + r.height / 2) - (pr.top + pr.height / 2)) <= 3;
              res(JSON.stringify({
                ok: sl === 0 && stv === 0 && scaled.length > 0 && Math.abs(zoom - 3) < 1e-6 && centered,
                sl: sl, st: stv, zoom: zoom, scaledCount: scaled.length,
                layers: applied.map(function (a) { return a.from + '=' + (a.tf || '(空)'); }),
                overflowY: ovY,
                centered: centered
              }));
            }); });
          });
        })()`
      );
      let v = null;
      try { v = JSON.parse(chk); } catch (e) { v = null; }
      /* 判据是**唯一实现**（scripts/smoke/zoom-judge.js，含反例单测）：
       * 这里只负责把页面读数拼成它要的形状，别在域里再写一份判定。 */
      const verdict = judgeZoom({
        zoom: v && v.zoom, scaledCount: v && v.scaledCount,
        layers: (v && v.layers || []).map(function (x) { var i = String(x).indexOf('='); return { from: String(x).slice(0, i), tf: String(x).slice(i + 1) }; }),
        scrollLeft: v && v.sl, scrollTop: v && v.st, centered: !!(v && v.centered),
        overflowY: v && v.overflowY
      });
      return { ok: verdict.ok, text: verdict.ok
        ? ('scale(3) 落在 ' + v.scaledCount + ' 层；scroll=' + v.sl + ',' + v.st + '；还原后居中=' + v.centered)
        : ('不达标：' + verdict.why) };
    }
  },
  {
    name: 'single live mindmap DOM tree (no duplicated jmnode)',
    run: async (ctx) => {
      // jsMind 不清理 container → 重复建图会在同一容器堆叠出多棵 DOM 树，出现重复 jmnode，
      // 于是 document.querySelector 可能命中旧树（详情框锚定/平移/滚动都会作用到错误元素）。
      const chk = await ctx.exec(
        `(function () {
          var app = window.MMApp;
          var jm = app && app.getState ? app.getState().jm : null;
          if (!jm) return { ok: false, text: 'no jm' };
          var roots = document.querySelectorAll('jmnode[nodeid="root"]').length;
          var inners = document.querySelectorAll('#mindmap-container .jsmind-inner').length;
          var hosts = document.querySelectorAll('#jsmind_container').length;
          return { ok: roots === 1 && inners === 1 && hosts === 1,
            text: 'jmnode[root]=' + roots + ' jsmind-inner=' + inners + ' jsmind_container=' + hosts };
        })()`
      );
      return chk;
    }
  },
  {
    name: 'mindmap panel has no scrollbars (pan/zoom only)',
    run: async (ctx) => {
      // 需求：移除上下左右滚动条 —— 平移完全靠中键拖动、缩放靠滚轮
      const chk = await ctx.exec(
        `(function () {
          var app = window.MMApp;
          var jm = app && app.getState ? app.getState().jm : null;
          if (!jm) return { ok: false, text: 'no jm' };
          var panel = document.querySelector('jmnodes').parentElement;
          var cs = getComputedStyle(panel);
          var sbW = panel.offsetWidth - panel.clientWidth;
          var sbH = panel.offsetHeight - panel.clientHeight;
          return { ok: cs.overflow === 'hidden' && sbW === 0 && sbH === 0,
            text: 'overflow=' + cs.overflow + ' scrollbarW=' + sbW + ' scrollbarH=' + sbH };
        })()`
      );
      return chk;
    }
  }
];

module.exports = assertions;

/* ============================================================
 * 自检出口（只给 `.review/20261105-冒烟隔离/selftest.js` 用）
 * ------------------------------------------------------------
 * 为什么挂在导出的数组上而不是另开一个模块：本域要断言的东西就是"夹具内容 + 选项目的逻辑"，
 * 而这两样**只有一份实现**（本文件）。让它可被 node 直接 require 来验，就避免了自检里
 * 再抄一份夹具 —— 抄一份的下场是"自检验的是副本，产品跑的是原件"。
 * ⚠️ 只**加属性**、不加元素 ⇒ `.length`（= `docs/VERIFY.md` 的冒烟真值）一个数都不动。
 * ============================================================ */
assertions.fixture = { name: FIXTURE, node: NODE, handBackProject: HAND_BACK, data: fixtureData, write: writeFixture, sandboxRoot: sandboxRoot, handBack: handBack, entryProject: () => ENTRY_PROJECT };
