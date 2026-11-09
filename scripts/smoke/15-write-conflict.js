/* ============================================================
 * scripts/smoke/15-write-conflict.js —— 多路同时编辑（GUI 侧：合并 / 冲突）
 * ------------------------------------------------------------
 * 覆盖的是 main.js `project:save` 顶部注释里**已实测过**的事故类别：
 *   「AI/CLI 在界面打开期间新写的笔记，渲染层根本没见过 → 写回时被抹掉」
 *
 * **阶段 1 时**这里的判据是"外部写入后保存必须被**拒绝**"（只拦不合）。
 * **阶段 2 起**改成更强的判据：**两边改的对象不相交 ⇒ 自动合并，双方的改动都要在**；
 * 只有**撞在同一个对象上**才拒绝 —— 而拒绝时也必须**盘上一字不动**。
 * 为什么判据要升级：旧判据把"拒绝"当成功，于是**用户全部未保存的改动一起丢掉**（只剩重开一条路）；
 * 新判据直接问"数据有没有丢、有没有人白做"。
 *
 * 判据刻意**不依赖 DOM 文案**，而用实质事实（读盘比对）：
 *   · 合并成功 ⇒ `save()` 返回 true，且**盘上同时存在**外部写的节点与界面的改动；
 *   · 冲突     ⇒ `save()` 返回 false，且盘上文件**逐字节等于**外部写入者刚写的那一份。
 * 另外两条是护栏：**假阳性守卫**（无并发写时必须能存，否则闸门是废件）
 * 与**可恢复守卫**（重开项目后必须能存，否则闸门把项目永久卡死）。
 *
 * v0.20 增补一条（用户 2026-10-13 原话："**就算打架也要可以预览冲突内容**"）：拦下之后
 * 渲染层不再只报**对象名** + 二选一 confirm，而是开一个**冲突面板**逐对象显示两边内容
 * （三份只读快照由 `main.js` 的 `conflictSnapshots` 给出，只含冲突对象；渲染层侧的行构造
 * 只有 `src/concurrency.js` 的 `diffRows` 一份）—— 本文件最后一条判它。
 * ============================================================ */
'use strict';

const fs = require('fs');

// 冒烟共用工具（收尾纪律与用法见 scripts/smoke-assertions.js 顶部）：动了 addNode 就要收模态
const mm = require('../smoke-assertions.js');
const WAIT = require('./_wait.js');   // 等真帧/等条件：理由见该文件头部第 5 条

const PROBE_ID = 'cc-probe-1';        // 外部写入者加在**根**下的节点（与界面的改动不同父 ⇒ 不相交）
const PROBE_ID2 = 'cc-probe-2';       // 外部写入者加在 **overview** 下的节点（与界面的改动同父 ⇒ 相交）
const PROBE_TOPIC = '并发闸门探针';

/** 等主进程 IPC + 原子写落盘（与 13-ui-state.js 同一手法） */
const settle = 'new Promise(function (res) { setTimeout(res, 300); })';

/** `ctx.runCli` 在 CLI **非 0 退出**时会抛错（harness 行为）。这里统一兜住并返回 {ok, out}，
 *  否则"节点已被删掉"这种**预期内**的失败会把整条断言炸掉而不是给出判据。 */
function cli(ctx, args) {
  try { return { ok: true, out: String(ctx.runCli(args)) }; }
  catch (e) { return { ok: false, out: String((e && e.message) || e) }; }
}

const readProj = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

/** 某节点的直接子节点数（用于确认"界面的改动确实落盘了"） */
function childCount(proj, id) {
  let hit = null;
  (function walk(n) {
    if (!n || hit) return;
    if (n.id === id) { hit = n; return; }
    (n.children || []).forEach(walk);
  })(proj.data);
  return hit ? (hit.children || []).length : -1;
}

/** 造一个 schema 合法的探针节点（形状从现有节点克隆） */
function makeProbe(proj, id, topic) {
  const template = (Array.isArray(proj.data.children) && proj.data.children[0]) || proj.data;
  const probe = JSON.parse(JSON.stringify(template));
  probe.id = id;
  probe.topic = topic;
  probe.children = [];
  return probe;
}

const assertions = [
  {
    name: '并发：只有内存改动、无人并发写 → 保存正常（不误报）',
    run: async (ctx) => {
      await ctx.exec('window.MMApp.openProject("comnet")');
      await ctx.exec(settle);
      const dirty = await ctx.exec(`(async () => {
        var app = window.MMApp;
        app.addNode(app.getState().jm.mind.root.id);   // 挂根：不再依赖"当前项目有 overview 节点"
        var d = app.isDirty();
        var saved = await app.save();
        return { d: d, saved: saved, clean: !app.isDirty() };
      })()`);
      // 收尾：`addNode` 顺手开的「编辑节点」模态必须当场关掉（跨域存活会盖住后面的真输入域；
      // 共用工具见 scripts/smoke-assertions.js 的「收尾纪律」）
      const closed = await mm.closeDialogs(ctx);
      return {
        ok: dirty.d === true && dirty.saved === true && dirty.clean === true,
        text: '内存脏=' + dirty.d + ' → save()=' + dirty.saved + ' → 保存后干净=' + dirty.clean
          + '（无并发写时必须能存，否则闸门是废件）｜ 收尾关掉的模态=' + closed.n
      };
    }
  },

  {
    name: '并发合并：外部改了**别的对象** → 保存自动合并（两边改动都在）',
    run: async (ctx) => {
      // 1) 界面加载项目：主进程据此记下"渲染层这份是从哪一版、什么内容读来的"
      await ctx.exec('window.MMApp.openProject("comnet")');
      await ctx.exec(settle);
      const projFile = await ctx.exec('window.MMApp.getState().project.file');

      // 2) 界面里做一个未保存的改动：往 **md-root** 下加子节点（改的是 children:md-root ——
      //    **故意与第 3 步的外部写入不同对象**，这样才测得到"自动合并"而不是"同对象冲突"）。
      //    2026-11-05：原写法用 overview 当界面改动的父，而 comnet 已没有该节点（前提腐烂）⇒ 换真实节点。
      await ctx.exec(`(function () { var jm = window.MMApp.getState().jm; if (!jm.get_node('md-root')) return 'no-md-root'; window.MMApp.addNode('md-root'); return window.MMApp.isDirty(); })()`);
      const before = readProj(projFile);
      const otherBefore = childCount(before, 'md-root');

      // 3) 模拟**外部写入者**（另一个进程自己跑 CLI，主进程毫不知情）：往**根**下加节点。
      //    为什么不用 `ctx.runCli` 造这一步：它走 main.js 自己的 `runCli`，会被
      //    `refreshVersionIfOwnWrite` 正确地认作"**代渲染层**写盘"，因而不是"外部写入"。
      //    直接改文件对闸门而言效果完全相同：文件版本变了，而 `versionAtRead` / `baseAtRead` 没变。
      const proj = readProj(projFile);
      proj.data.children = (proj.data.children || []).concat([makeProbe(proj, PROBE_ID, PROBE_TOPIC)]);
      fs.writeFileSync(projFile, JSON.stringify(proj, null, 2), 'utf8');

      // 4) 界面保存 ⇒ 应当**自动合并**（不是拒绝）
      const saved = await ctx.exec('(async () => await window.MMApp.save())()');

      // 5) 实质判据：外部写的节点**和**界面的改动，两者都必须落盘
      const after = readProj(projFile);
      const rootAfter = childCount(after, 'root');
      const probeThere = cli(ctx, ['get', 'comnet', PROBE_ID, '--json']).ok === true;
      const otherAfter = childCount(after, 'md-root');
      const mineThere = otherAfter === otherBefore + 1;   // 我加在 md-root 下的节点也落盘（两边都在）
      // 收尾（同第 1 条）：`addNode` 开的「编辑节点」模态关掉，别让它跨域存活
      const closed = await mm.closeDialogs(ctx);

      return {
        ok: saved === true && probeThere === true && mineThere === true,
        text: 'save()=' + saved + ' · 外部节点仍在=' + probeThere + ' · 界面改动也落盘=' + mineThere
          + '（md-root 子节点 ' + otherBefore + '→' + otherAfter + '）'
          + ' ｜ 收尾关掉的模态=' + closed.n
          + (saved === false ? '｜⚠️ 仍被一律拒绝：用户的改动全丢了' : '')
      };
    }
  },

  {
    name: '并发冲突：外部改了**同一对象** → 拒绝且盘上一字不动；再用「磁盘版本」能存（其余改动保住）',
    run: async (ctx) => {
      await ctx.exec('window.MMApp.openProject("comnet")');
      await ctx.exec(settle);
      const projFile = await ctx.exec('window.MMApp.getState().project.file');

      // 界面：① 往 **root** 下加子节点（与外部**同对象**）② 往 **md-root** 下加子节点（**另一个对象**，不该受牵连）
      // 2026-11-05：原写法用 overview 当撞车的父，而 comnet 已没有这个节点（夹具化后前提腐烂）
      // ⇒ 改用项目根（一定存在）当撞车对象，另找一个**确实存在**的深层节点当不相交对象。判据一个字没改。
      await ctx.exec(`(function () {
        var app = window.MMApp, jm = app.getState().jm;
        if (!jm.get_node('md-root')) return 'no-md-root';
        app.addNode(jm.mind.root.id);      // 会与外部撞车（同一个父 = root）
        app.addNode('md-root');            // 与外部不相交
        return app.isDirty();
      })()`);
      const before = readProj(projFile);
      const rootBefore = childCount(before, 'root');
      const otherBefore = childCount(before, 'md-root');

      // 外部：往 **root** 下加探针（同一个父 ⇒ children:root 相交）
      const proj = readProj(projFile);
      if (!proj.data || proj.data.id !== 'root') return { ok: false, text: '前置失败：项目根不是 root' };
      proj.data.children = (proj.data.children || []).concat([makeProbe(proj, PROBE_ID2, PROBE_TOPIC + '（同对象）')]);
      const written = JSON.stringify(proj, null, 2);
      fs.writeFileSync(projFile, written, 'utf8');

      // ① 界面保存 ⇒ 必须被拦（同一对象，顺序会歧义，不能自动决定）
      const saved = await ctx.exec('(async () => await window.MMApp.save())()');
      const untouched = fs.readFileSync(projFile, 'utf8') === written;   // 我们一个字节都没写

      // ② 用「磁盘上的版本」重试 ⇒ 应当成功：冲突对象取盘上那份，**我别的改动照常落盘**
      const resolved = await ctx.exec('(async () => await window.MMApp.resolveConflict("theirs"))()');
      const after = readProj(projFile);
      const rootAfter = childCount(after, 'root');
      const otherAfter = childCount(after, 'md-root');
      const theirsWon = rootAfter === rootBefore + 1;    // 只有外部那个探针（我加在 root 下的被丢弃）
      const mineKept = otherAfter === otherBefore + 1;   // 我加在 md-root 下的节点保住了
      const probeThere = cli(ctx, ['get', 'comnet', PROBE_ID2, '--json']).ok === true;
      // 收尾（同第 1 条）：本断言用了两次 `addNode`（各开一个模态）
      const closed2 = await mm.closeDialogs(ctx);

      return {
        ok: saved === false && untouched === true && resolved === true && theirsWon === true
          && mineKept === true && probeThere === true,
        text: '首次 save()=' + saved + '（应 false）· 盘上逐字节未变=' + untouched
          + ' ｜ resolveConflict("theirs")=' + resolved + '（应 true）· 冲突对象取盘上=' + theirsWon
          + '（root ' + rootBefore + '→' + rootAfter + '）· 我的其他改动保住=' + mineKept
          + '（md-root ' + otherBefore + '→' + otherAfter + '）· 收尾关掉的模态=' + closed2.n
          + (saved === true ? '｜⚠️ 同一对象被自动决定了 —— 那是"最后写者赢"，会静默丢数据' : '')
      };
    }
  },

  {
    name: '变更可见性：界面保存也会记进变更日志（GUI 那条写路径与 CLI 共用同一份记账）',
    run: async (ctx) => {
      // 为什么单独测这一条：GUI 的保存**不走 `store.write`**（它自己跑 validate 探针 +
      // writeFileAtomic），所以它的记账是**另一个调用点**。不测就等于"两个出口只验了一个"。
      await ctx.exec('window.MMApp.openProject("comnet")');
      await ctx.exec(settle);
      const saved = await ctx.exec(`(async () => {
        var app = window.MMApp;
        app.addNode(app.getState().jm.mind.root.id);   // 挂根：不再依赖"当前项目有 overview 节点"
        return await app.save();
      })()`);
      const log = JSON.parse(cli(ctx, ['changes', 'comnet', '--json']).out);
      const last = (log.changes || [])[(log.changes || []).length - 1] || null;
      const isGui = !!last && /^gui/.test(String(last.writer));
      const named = !!last && !last.created && Array.isArray(last.changed) && last.changed.length > 0;
      // 收尾（同第 1 条）：这条也用了 `addNode`
      const closed3 = await mm.closeDialogs(ctx);
      return {
        ok: saved === true && isGui === true && named === true,
        text: 'save()=' + saved + ' · 日志最后一条写入者=' + (last ? last.writer : '（无）')
          + '（应 gui…）· 记下了改动的对象=' + (last ? last.changed.join(',') : '（无）')
          + ' ｜ 收尾关掉的模态=' + closed3.n
      };
    }
  },

  {
    name: '并发：重新打开项目后恢复可保存（闸门不会把项目永久卡死）',
    run: async (ctx) => {
      // 清掉上面留下的探针与内存改动
      await ctx.exec('(function () { window.MMApp.undo(); return true; })()');
      cli(ctx, ['remove', 'comnet', PROBE_ID]);
      cli(ctx, ['remove', 'comnet', PROBE_ID2]);

      // 重新打开 = 重新读盘 ⇒ 主进程记下的版本与基线都刷新为当前盘上那一版
      await ctx.exec('window.MMApp.openProject("comnet")');
      await ctx.exec(settle);
      const again = await ctx.exec(`(async () => {
        var app = window.MMApp;
        app.addNode(app.getState().jm.mind.root.id);   // 挂根：不再依赖"当前项目有 overview 节点"
        var saved = await app.save();
        app.undo();                 // 清掉探针改动，不留状态给后续分域
        return { saved: saved };
      })()`);

      const gone = cli(ctx, ['get', 'comnet', PROBE_ID, '--json']);
      const gone2 = cli(ctx, ['get', 'comnet', PROBE_ID2, '--json']);
      const removed = gone.ok === false && gone2.ok === false;
      // 收尾（同第 1 条）：这条也用了 `addNode`
      const closed4 = await mm.closeDialogs(ctx);

      return {
        ok: again.saved === true && removed === true,
        text: '重新打开后 save()=' + again.saved + '（应 true，证明闸门可恢复）｜探针已清理=' + removed
          + ' ｜ 收尾关掉的模态=' + closed4.n
      };
    }
  },

  {
    /* v0.20：用户原话"**就算打架也要可以预览冲突内容**"。
     * 第 3 条判的是"拦得住 + 盘上一字不动 + 程序化二选一语义不变"；
     * 这一条判**内容可读**：冲突面板逐对象给出两边内容（不只是对象名），
     * 且「用盘上」按钮走**真鼠标点击**（`sendInputEvent`：走 Chromium 命中测试 ——
     * `dispatchEvent` 合成点击会绕过命中测试，本工程 29/36 域都因此吃过假绿 ✗）。
     * 安全声明照旧：面板**只读**，写盘仍然只有 `save()` 那一条路。 */
    name: '并发冲突可见性：面板逐对象显示两边内容（不只对象名），「用盘上」真点击后语义与 resolveConflict 一致',
    run: async (ctx) => {
      if (!ctx.input) return { ok: false, text: '真输入/截图底座不可用（smoke-input 构造失败）⇒ 本项无法验证' };
      await ctx.exec('window.MMApp.openProject("comnet")');
      await ctx.exec(settle);
      const projFile = await ctx.exec('window.MMApp.getState().project.file');
      const before = readProj(projFile);
      const rootBefore = childCount(before, 'root');
      const otherBefore = childCount(before, 'md-root');

      // 界面：① 往 **root** 下加（会与外部**同对象**撞车）② 往 **md-root** 下加（不相交，之后必须保住）
      // 2026-11-05：原写法用 overview 当撞车对象，comnet 已无该节点（前提腐烂）⇒ 换成一定存在的 root / md-root。
      const mine = await ctx.exec(`(function () {
        var app = window.MMApp;
        var ids0 = Object.keys(app.getState().jm.mind.nodes);
        app.addNode(app.getState().jm.mind.root.id);   // 撞车的那一个：与外部同父（root）
        var ids1 = Object.keys(app.getState().jm.mind.nodes);
        app.addNode('md-root');                        // 不相交的那一个

        var ids2 = Object.keys(app.getState().jm.mind.nodes);
        return { addedFirst: ids1.filter(function (i) { return ids0.indexOf(i) < 0; }),
                 addedSecond: ids2.filter(function (i) { return ids1.indexOf(i) < 0; }) };
      })()`);
      const sealed = await mm.closeDialogs(ctx);   // addNode 会顺手开「编辑节点」模态：别让它盖住面板

      // 外部写入者（另一个进程，主进程毫不知情）：往 **root** 下加探针 ⇒ children:root 相交
      const proj = readProj(projFile);
      if (!proj.data || proj.data.id !== 'root') return { ok: false, text: '前置失败：项目根不是 root' };
      proj.data.children = (proj.data.children || []).concat([makeProbe(proj, PROBE_ID2, PROBE_TOPIC + '（面板内容）')]);
      const written = JSON.stringify(proj, null, 2);
      fs.writeFileSync(projFile, written, 'utf8');

      // 保存 ⇒ 被拦（同一对象）+ 面板亮出**两边内容**
      const saved = await ctx.exec('(async () => await window.MMApp.save())()');
      const untouched = fs.readFileSync(projFile, 'utf8') === written;   // 拦下时盘上一个字节都不动
      const panel = await ctx.exec(`(function () {
        var p = document.getElementById('conc-panel');
        var open = !!p && p.style.display !== 'none';
        var rows = Array.prototype.map.call(document.querySelectorAll('#conc-body .conc-row'), function (x) {
          return { key: x.getAttribute('data-key'),
                   label: x.querySelector('.conc-row-head').textContent,
                   sides: Array.prototype.map.call(x.querySelectorAll('.conc-side pre'), function (s) { return s.textContent; }) };
        });
        var btns = Array.prototype.map.call(document.querySelectorAll('#conc-actions button'), function (b) {
          var r = b.getBoundingClientRect();
          var cx = Math.round(r.left + r.width / 2), cy = Math.round(r.top + r.height / 2);
          var el = document.elementFromPoint(cx, cy);
          return { act: b.getAttribute('data-conc-act'), text: b.textContent,
                   hitSelf: el === b || (el && b.contains(el)), pt: { x: cx, y: cy } };
        });
        return { open: open, rows: rows, btns: btns,
                 pending: window.MMApp.hasPendingConflict(), meta: document.getElementById('conc-meta').textContent };
      })()`);
      // 截图前先等渲染稳定（≥2 帧 + 400ms）：隐藏窗口的 capturePage 可能给**旧帧**
      //（scripts/smoke-input.js 实测记录过"拍到的还是上一个项目的画面"）⇒ 不等就直接拍会留下假证据 ✗
      await WAIT.frames(ctx, { delayMs: 400 });
      const shot = await ctx.input.shot('15-conc-conflict-panel.png');

      const row = (panel.rows || []).filter((r) => r.key === 'children:root')[0] || null;
      // 取某一侧文本：**安全取值**（缺失/形状不对 ⇒ 空串 ⇒ 判红时给的是"内容没进来"，而不是一个 TypeError）
      const sideText = (r, i) => (r && Array.isArray(r.sides) && typeof r.sides[i] === 'string') ? r.sides[i] : '';
      const theirSideShown = sideText(row, 1).indexOf(PROBE_ID2) >= 0;      // 盘上那一条**内容**在
      const mySideShown = mine.addedFirst.length === 1
        && sideText(row, 0).indexOf(mine.addedFirst[0]) >= 0;
      /* 面板只列**冲突对象**（这正是"别把整棵树塞过去"那条要求）：本场景构造出来的相交键只有
       * `children:overview`（我加在 overview 下、外部也加在 overview 下）⇒ 行数必须恰好 1。
       * 我改的 root **不该**出现在这里，它的"保住"由下面点击后的 `mineKept` 证明
       * （面板少列 ≠ 改动丢了）。若哪天面板改成"列出全部改动"，这条会红 ✓ */
      const CLASH_KEY = 'children:root';
      const onlyConflicts = (panel.rows || []).length === 1
        && (panel.rows || [])[0].key === CLASH_KEY;
      const btnTheirs = (panel.btns || []).filter((b) => b.act === 'theirs')[0] || null;
      const btnMine = (panel.btns || []).filter((b) => b.act === 'mine')[0] || null;

      // 「用盘上」= **真鼠标点击**（不是 dispatchEvent，也不是直接调 resolveConflict）
      let after = null, theirsWon = false, mineKept = false, probeThere = false;
      if (btnTheirs && btnTheirs.hitSelf) {
        await ctx.input.click(btnTheirs.pt);
        await WAIT.frames(ctx);
        after = readProj(projFile);
        theirsWon = childCount(after, 'root') === rootBefore + 1;      // 只有外部那个探针（我的被丢弃）
        mineKept = childCount(after, 'md-root') === otherBefore + 1;   // 我别的改动照常落盘
        probeThere = cli(ctx, ['get', 'comnet', PROBE_ID2, '--json']).ok === true;
      }
      const stillOpen = await ctx.exec('(function () { return window.MMApp.concPanelOpen(); })()');

      // 收尾：清探针 + 重开项目（内存与盘一致），并收掉图层
      cli(ctx, ['remove', 'comnet', PROBE_ID2]);
      await ctx.exec('window.MMApp.openProject("comnet")');
      const closed5 = await mm.closeDialogs(ctx);

      return {
        ok: saved === false && untouched === true && panel.open === true && panel.pending === true
          && onlyConflicts && theirSideShown && mySideShown
          && !!btnTheirs && !!btnMine && btnTheirs.hitSelf === true
          && theirsWon === true && mineKept === true && probeThere === true && stillOpen === false
          && shot.bytes > 0,
        text: 'save()=' + saved + '（应 false）· 盘上逐字节未变=' + untouched
          + ' · 面板打开=' + panel.open + '（meta：' + panel.meta + '）· 未决冲突在册=' + panel.pending
          + ' · 行=' + (panel.rows || []).map((r) => r.key + '/' + r.label).join(' , ')
          + '（只列冲突对象=' + onlyConflicts + '）'
          + ' · 盘上一侧内容在=' + theirSideShown + ' / 我这一侧内容在=' + mySideShown
          + ' · 按钮=' + (panel.btns || []).map((b) => b.act + '(命中=' + b.hitSelf + ')').join(' , ')
          + ' · 真点击后：外部探针在=' + probeThere + ' / 冲突对象取盘上=' + theirsWon
          + ' / 我的其他改动保住=' + mineKept + ' / 面板已关=' + (stillOpen === false)
          + ' · 截图=' + shot.file + '(' + shot.bytes + 'B,' + shot.sha256 + ')'
          + ' ｜ 收掉的模态=' + sealed.n + '，收尾关掉=' + closed5.n
      };
    }
  }
];

module.exports = assertions;
