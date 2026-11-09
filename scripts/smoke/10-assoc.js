/* ============================================================
 * scripts/smoke/10-assoc.js — 「关联笔记」二级页面与数据存活
 * ------------------------------------------------------------
 * 覆盖四件事，其中第三件是最要紧的**数据安全**回归：
 *   1) 二级页面确实是"复用详情框组件"——拖动/改大小/📌/🖥 全都在
 *   2) 它只能从「相关知识点」区的关联入口进入（不是节点、不在树里）
 *   3) **界面保存不会抹掉关联笔记**：assoc 是项目级集合、不属于节点树，
 *      若 serializeTree 忘了带它，界面每次保存都会把它从盘上删掉
 *      （同一类缺陷本工程已犯过：meta.author 被硬编码成空串写回）
 *   4) **界面删被关联引用的节点**会先确认并同步剪掉成员 —— 否则落盘数据带悬挂成员，
 *      保存闸门会拒绝**此后所有**保存，而界面没有改成员的入口（用户被卡死）
 *
 * 数据来源：关联**没有界面创建入口**（设计如此：它由 AI/CLI 写入，界面只负责展示与编辑）。
 * 故本域先用 ctx.runCli 造两篇关联笔记，再验证界面。
 *
 * 【2026-11-12 夹具化】本域原来 `PROJ = 'comnet'`：它**自己不 openProject**，直接吃"前一个域打开的
 * 那个真实项目"（`tcp-handshake` / `tcp-reliable` / `dns` 都来自 comnet 的真实内容）⇒ 单独跑必红，
 * 且真实项目内容一变就假失败。现在改成**自带夹具** `zz-smoke-10-assoc`：
 *   · 写进冒烟沙箱（`AI_MINDMAP_PROJECTS_DIR`，`main.js` 在 `--smoke` 下注入；指向真 `projects/` 就抛）；
 *   · 断言里用到的**节点 id 逐字不变**（`tcp-handshake` / `tcp-reliable` / `dns`）⇒ 断言文案与判据一条没改；
 *   · 第 1 条断言负责"写夹具 + 打开 + seed 两篇关联"；后续断言只 `ensureOpen`（不重写夹具，否则会抹掉前面的状态）；
 *   · **最后一条断言的出口删掉夹具并核 `gone`**（放在出口是为了不新增断言 ⇒ `smoke-assertions.js` 的 `.length` 一个数不变）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../../src/data-store.js');

/** 夹具项目名（`zz-` 前缀：一眼看出是夹具，且不与真实项目撞名） */
const FIXTURE = 'zz-smoke-10-assoc';
const PROJ = FIXTURE;
const A1 = 'tcp-handshake';
const A2 = 'tcp-reliable';
const TITLE = '冒烟探针：三次握手与可靠传输';
/** 第二篇探针：**故意不含 A1**，用来验证"打开 A1 详情"不会用子集覆盖全量集合 */
const TITLE2 = '冒烟探针二：不引用握手节点';

/* ================= 夹具（沙箱项目；收尾删干净） =================
 * 树只要满足三件事：三个成员 id 都在树里；`tcp-handshake` 有正文（详情框有内容可渲染）；
 * 根有子节点（最后一条断言要找一个"有子节点的节点"当父节点造删除探针）。
 * 展开态：**只展开根** —— 与产品"打开只展开根"一致；本域断言全靠 `showDetail()` 走 API、
 * 不靠点节点，所以深层节点不需要在 DOM 里。 */
function fixtureData() {
  return {
    meta: { name: FIXTURE, author: '', version: '0.0.0', formatVersion: 2 },
    format: 'node_tree',
    data: {
      id: 'root', topic: '根（冒烟夹具 · 关联笔记）', expanded: true,
      children: [
        { id: A1, topic: '三次握手（冒烟夹具）', detail: '<p>夹具正文：用来验证关联笔记二级页面。</p>', children: [] },
        { id: A2, topic: '可靠传输（冒烟夹具）', children: [] },
        { id: 'dns', topic: 'DNS（冒烟夹具）', children: [] }
      ]
    }
  };
}

/** 冒烟沙箱根。**只认** `main.js` 在 `--smoke` 下注入的 `AI_MINDMAP_PROJECTS_DIR`；
 *  缺失或指向真 `projects/` ⇒ 抛（宁可红，也不许悄悄写进真实数据）。 */
function sandboxRoot() {
  const raw = process.env.AI_MINDMAP_PROJECTS_DIR;
  if (!raw) throw new Error('没有 AI_MINDMAP_PROJECTS_DIR（不在 --smoke 沙箱路径里？）⇒ 拒绝落夹具');
  const root = path.resolve(raw);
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

/** 确认"当前打开的就是夹具"；不是就打开它。**不重写夹具** —— 重写会抹掉前一条断言留下的关联/编辑结果。 */
async function ensureOpen(ctx) {
  const cur = await ctx.exec('(function () { var s = window.MMApp.getState(); return (s && s.project && s.project.name) || ""; })()');
  if (String(cur).trim() === FIXTURE) return { opened: false, current: FIXTURE };
  await ctx.exec('window.MMApp.openProject(' + JSON.stringify(FIXTURE) + ')');
  await new Promise((r) => setTimeout(r, 300));
  return { opened: true, current: FIXTURE };
}

/** 造数据：在沙箱副本里新增两篇关联笔记 */
function seed(ctx) {
  try {
    ctx.runCli(['assoc-add', PROJ, '--members', A1 + ',' + A2, '--title', TITLE, '--note-md', '**先建连**，再在其上做可靠传输。']);
    // 第二篇不含 A1 —— 这样"查看 A1 详情"拿到的子集 ≠ 全量，才能暴露"子集覆盖全量"的缺陷
    ctx.runCli(['assoc-add', PROJ, '--members', A2 + ',dns', '--title', TITLE2, '--note-md', '第二篇探针，用于验证子集同步不会覆盖全量。']);
    return true;
  } catch (e) {
    return false;
  }
}

/** 轮询等待某条件成立（渲染有异步 IPC） */
async function waitFor(ctx, js, tries) {
  let last = '';
  for (let i = 0; i < (tries || 40); i++) {
    last = await ctx.exec(js);
    try { if (JSON.parse(last).ok) return last; } catch (e) { /* 继续等 */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  return last;
}

const assertions = [
  {
    name: '关联笔记：节点详情的「相关知识点」区出现关联入口（这是二级页面唯一入口）',
    run: async (ctx) => {
      writeFixture();                                  // 幂等：先删后写，落进冒烟沙箱（指向真 projects/ 就抛）
      await ctx.exec('window.MMApp.openProject(' + JSON.stringify(FIXTURE) + ')');
      await new Promise((r) => setTimeout(r, 300));
      const seeded = seed(ctx);
      if (!seeded) return { ok: false, text: 'seed 失败：assoc-add 未能写入沙箱副本' };
      // 选中成员节点 → 等关联入口出现
      await ctx.exec(
        `(function () {
           var app = window.MMApp;
           var jm = app.getState().jm;
           var n = jm.get_node(${JSON.stringify(A1)});
           if (n) app.showDetail(n);
           return 1;
         })()`
      );
      const chk = await waitFor(ctx, `(function () {
        var el = document.querySelector('.float-detail .fd-assoc');
        if (!el) return JSON.stringify({ ok: false, text: 'no .fd-assoc container' });
        var rows = el.querySelectorAll('.assoc-entry');
        return JSON.stringify({
          ok: rows.length > 0 && el.textContent.indexOf(${JSON.stringify(TITLE)}) >= 0,
          text: '入口数=' + rows.length + ' 含标题=' + (el.textContent.indexOf(${JSON.stringify(TITLE)}) >= 0)
        });
      })()`);
      let ok = false, detail = chk;
      try { const o = JSON.parse(chk); ok = o.ok; detail = o.text; } catch (e) { detail = chk; }
      return { ok, text: detail };
    }
  },
  {
    name: '关联笔记：点入口打开二级页面（kind=assoc），标题与笔记正文按 HTML 渲染',
    run: async (ctx) => {
      await ensureOpen(ctx);   // 夹具化：不再依赖"前一个域打开的是哪个项目"
      // 打开二级页面并验证内容。
      // **必须锚定本域自己造的那篇探针笔记（TITLE）**，不能盲取"第一个入口"：
      // 真实项目里可能已经有 AI/用户写的关联笔记（本轮就给 comnet 建了 5 篇），
      // 而它们的成员数各不相同 —— 盲取第一个会让断言随真实内容变化而假失败（实测）。
      const chk = await ctx.exec(
        `(function () {
           var app = window.MMApp;
           var rows = document.querySelectorAll('.float-detail .fd-assoc .assoc-entry');
           var row = null;
           rows.forEach(function (el) { if (el.textContent.indexOf(${JSON.stringify(TITLE)}) >= 0) row = el; });
           if (!row) return JSON.stringify({ ok: false, text: '没有找到探针关联入口（共 ' + rows.length + ' 个）' });
           row.click();
           var st = app.getFloatDetailState();
           // 找到 assoc 类型的框
           var found = null;
           for (var i = 0; i < (st.boxes || 0); i++) {
             var b = app.getFloatDetailState(i);
             if (b.kind === 'assoc' && b.visible) found = b;
           }
           if (!found) return JSON.stringify({ ok: false, text: '没有可见的 assoc 框，kinds=' + JSON.stringify(st.kinds) });
           // 取该框的 DOM 内容（同样按 TITLE 定位）
           var boxes = document.querySelectorAll('.float-detail');
           var box = null;
           boxes.forEach(function (el) { if (el.querySelector('.fd-title') && el.querySelector('.fd-title').textContent.indexOf('关联笔记：' + ${JSON.stringify(TITLE)}) === 0) box = el; });
           if (!box) return JSON.stringify({ ok: false, text: '未找到标题以「关联笔记：探针」开头的框' });
           var title = box.querySelector('.fd-title').textContent;
           var note = box.querySelector('.fd-detail-content');
           var members = box.querySelectorAll('.fd-related .bl-item').length;
           return JSON.stringify({
             ok: title.indexOf(${JSON.stringify(TITLE)}) >= 0
                 && !!note.querySelector('strong')          // Markdown 已由 CLI 转成 HTML
                 && members === 2,                          // 本域 seed 的就是 2 个成员
             text: '标题=' + title + ' 笔记含<strong>=' + !!note.querySelector('strong')
                 + ' 成员数=' + members + ' kind=' + found.kind
           });
         })()`
      );
      let ok = false, detail = chk;
      try { const o = JSON.parse(chk); ok = o.ok; detail = o.text; } catch (e) { detail = chk; }
      return { ok, text: detail };
    }
  },
  {
    // 【数据安全回归】两条实测过的丢数据路径，都在"界面保存把内存那份 assoc 写回"上：
    //   ① 详情框取 assoc 用的是 `assoc-list --node <当前节点>` —— **该节点的子集**。
    //      渲染层若拿子集整体替换内存，看一次节点详情就会把别的笔记挤出内存，
    //      随后保存即从磁盘删掉它们（实测 7 篇 → 5 篇）。
    //   ② AI/CLI 在界面打开期间新写的笔记，渲染层内存里根本没有 —— 保存时同样会被抹掉。
    name: '【数据安全】查看节点详情不丢别的关联笔记（子集不覆盖全量；外部新写的也不被保存抹掉）',
    run: async (ctx) => {
      await ensureOpen(ctx);   // 夹具化：不再依赖"前一个域打开的是哪个项目"
      // 两步走，否则测不到：A2 同属两篇探针（先看它，内存里才有两篇），
      // 而 A1 只属第一篇 —— 再看 A1 时"该节点的子集"才 ≠ 内存里的集合。
      const showAndWait = async (nodeId) => {
        await ctx.exec(
          `(function () {
             var app = window.MMApp;
             var n = app.getState().jm.get_node(${JSON.stringify(nodeId)});
             if (n) app.showDetail(n);
             return 1;
           })()`
        );
        for (let i = 0; i < 30; i++) {
          const ready = await ctx.exec(`document.querySelectorAll('.float-detail .fd-assoc .assoc-entry').length > 0`);
          if (ready) break;
          await new Promise((r) => setTimeout(r, 200));
        }
      };
      const titlesJs = `(window.MMApp.getState().assoc || []).map(function (a) { return a && a.title; })`;

      await showAndWait(A2);
      let a2Info = '';
      try {
        const p = JSON.parse(await ctx.exec(
          `(function () { var t = ${titlesJs};
             return JSON.stringify({ n: t.length, has2: t.indexOf(${JSON.stringify(TITLE2)}) >= 0 }); })()`
        ));
        a2Info = '看完 A2 后内存篇数=' + p.n + ' 含第二篇=' + p.has2;
      } catch (e) { a2Info = 'A2 步骤读取失败'; }

      await showAndWait(A1);                       // 关键一步：A1 的子集不含第二篇
      const chk = await ctx.exec(
        `(function () { var t = ${titlesJs};
           return JSON.stringify({
             ok: t.indexOf(${JSON.stringify(TITLE)}) >= 0 && t.indexOf(${JSON.stringify(TITLE2)}) >= 0,
             text: '看完 A1 后内存篇数=' + t.length
                 + ' 含第一篇=' + (t.indexOf(${JSON.stringify(TITLE)}) >= 0)
                 + ' 含第二篇（不含 A1 的那篇）=' + (t.indexOf(${JSON.stringify(TITLE2)}) >= 0)
           }); })()`
      );
      let memOk = false, detail = chk;
      try { const o = JSON.parse(chk); memOk = o.ok; detail = o.text; } catch (e) { detail = chk; }

      // 再真正保存一次，从磁盘确认两篇都还在（内存对了但写盘丢了一样是数据丢失）
      await ctx.exec('window.MMApp.save()');
      await new Promise((r) => setTimeout(r, 900));
      let diskOk = false, diskInfo = '';
      try {
        const j = JSON.parse(ctx.runCli(['assoc-list', PROJ, '--json']));
        const titles = (j.items || []).map((x) => x && x.title);
        diskOk = titles.indexOf(TITLE) >= 0 && titles.indexOf(TITLE2) >= 0;
        diskInfo = '保存后磁盘篇数=' + titles.length;
      } catch (e) { diskInfo = '读取失败: ' + (e && e.message); }

      return { ok: memOk && diskOk, text: a2Info + ' | ' + detail + ' | ' + diskInfo + ' 两篇都在=' + diskOk };
    }
  },
  {
    name: '关联笔记：二级页面与节点详情同款特性（可拖动/改大小把手/📌/🖥 齐备）',
    run: async (ctx) => {
      await ensureOpen(ctx);   // 夹具化：不再依赖"前一个域打开的是哪个项目"
      const chk = await ctx.exec(
        `(function () {
           var boxes = document.querySelectorAll('.float-detail');
           var box = null;
           boxes.forEach(function (el) {
             var t = el.querySelector('.fd-title');
             if (t && t.textContent.indexOf('关联笔记：' + ${JSON.stringify(TITLE)}) === 0) box = el;
           });
           if (!box) return JSON.stringify({ ok: false, text: '没有二级页面的框' });
           var handles = box.querySelectorAll('.fd-rs').length;
           var lockMap = box.querySelectorAll('.fd-lock-map').length;
           var lockScreen = box.querySelectorAll('.fd-lock-screen').length;
           var draggableHead = !!box.querySelector('.fd-head');
           return JSON.stringify({
             ok: handles === 8 && lockMap === 1 && lockScreen === 1 && draggableHead,
             text: '改大小把手=' + handles + ' 小锁=' + lockMap + ' 大锁=' + lockScreen + ' 标题栏=' + draggableHead
           });
         })()`
      );
      let ok = false, detail = chk;
      try { const o = JSON.parse(chk); ok = o.ok; detail = o.text; } catch (e) { detail = chk; }
      return { ok, text: detail };
    }
  },
  {
    name: '关联笔记：可上锁（大锁后大小与位置冻结）—— 与节点详情同一套机制',
    run: async (ctx) => {
      await ensureOpen(ctx);   // 夹具化：不再依赖"前一个域打开的是哪个项目"
      const chk = await ctx.exec(
        `(function () {
           var app = window.MMApp;
           var boxes = document.querySelectorAll('.float-detail');
           var box = null;
           boxes.forEach(function (el) {
             var t = el.querySelector('.fd-title');
             if (t && t.textContent.indexOf('关联笔记：' + ${JSON.stringify(TITLE)}) === 0) box = el;
           });
           if (!box) return JSON.stringify({ ok: false, text: '没有二级页面的框' });
           box.querySelector('.fd-lock-screen').click();
           var st = app.getFloatDetailState();
           var mine = null;
           for (var i = 0; i < st.boxes; i++) { var b = app.getFloatDetailState(i); if (b.kind === 'assoc') mine = b; }
           var geo = { left: box.style.left, top: box.style.top };
           app.setViewScale(1.6);
           var after = { left: box.style.left, top: box.style.top };
           var frozen = geo.left === after.left && geo.top === after.top;
           box.querySelector('.fd-lock-screen').click();   // 解锁，免影响后续
           app.setViewScale(1);
           return JSON.stringify({
             ok: !!mine && mine.lock === 'screen' && frozen,
             text: 'lock=' + (mine && mine.lock) + ' 缩放前后位置一致=' + frozen
           });
         })()`
      );
      let ok = false, detail = chk;
      try { const o = JSON.parse(chk); ok = o.ok; detail = o.text; } catch (e) { detail = chk; }
      return { ok, text: detail };
    }
  },
  {
    name: '【数据安全】界面保存不会抹掉关联笔记（assoc 不属于节点树，必须被 serializeTree 带出）',
    run: async (ctx) => {
      await ensureOpen(ctx);   // 夹具化：不再依赖"前一个域打开的是哪个项目"
      // 关键回归：先确认盘上有 assoc，再触发一次界面保存，最后从盘上重新读回。
      // 若 serializeTree 漏掉 assoc，这一步会把它删掉 —— 而且是**静默**删掉。
      const before = ctx.runCli(['assoc-list', PROJ, '--json']);
      let beforeCount = -1;
      try { beforeCount = JSON.parse(before).count; } catch (e) { /* 交给断言失败 */ }

      await ctx.exec('window.MMApp.save()');
      await new Promise((r) => setTimeout(r, 700));

      const after = ctx.runCli(['assoc-list', PROJ, '--json']);
      let afterCount = -1, hasNote = false;
      try {
        const j = JSON.parse(after);
        afterCount = j.count;
        hasNote = !!(j.items[0] && j.items[0].hasNote);
      } catch (e) { /* 交给断言失败 */ }

      return {
        ok: beforeCount > 0 && afterCount === beforeCount && hasNote,
        text: '保存前=' + beforeCount + ' 保存后=' + afterCount + ' 笔记仍在=' + hasNote
      };
    }
  },
  {
    // 走**真实 UI 路径**（打开二级页面 → 点「编辑笔记」→ 填表 → 保存），
    // 而不是直接调 IPC —— 后者会绕过渲染层的内存同步逻辑，测不到真正的行为。
    name: '关联笔记：页面内编辑经 CLI 落盘（Markdown → HTML），并同步进内存',
    run: async (ctx) => {
      await ensureOpen(ctx);   // 夹具化：不再依赖"前一个域打开的是哪个项目"
      // 1) 打开**探针那篇**的二级页面（按 TITLE 定位入口，不盲取第一个 —— 见首条断言的说明）
      await ctx.exec(
        `(function () {
           var rows = document.querySelectorAll('.float-detail .fd-assoc .assoc-entry');
           var row = null;
           rows.forEach(function (el) { if (el.textContent.indexOf(${JSON.stringify(TITLE)}) >= 0) row = el; });
           if (row) row.click();
           return 1;
         })()`
      );
      await new Promise((r) => setTimeout(r, 400));
      // 2) 点「编辑笔记」→ 填表 → 保存（按钮同样取自探针那个框）
      const opened = await ctx.exec(
        `(function () {
           var boxes = document.querySelectorAll('.float-detail');
           var box = null;
           boxes.forEach(function (el) {
             var t = el.querySelector('.fd-title');
             if (t && t.textContent.indexOf('关联笔记：' + ${JSON.stringify(TITLE)}) === 0) box = el;
           });
           if (!box) return JSON.stringify({ ok: false, text: '没找到探针的二级页面框' });
           var btn = box.querySelector('.assoc-edit-btn');
           if (!btn) return JSON.stringify({ ok: false, text: '二级页面没有「编辑笔记」按钮' });
           btn.click();
           var dlg = document.getElementById('assoc-dialog');
           if (!dlg || dlg.style.display === 'none') return JSON.stringify({ ok: false, text: '编辑对话框未打开' });
           document.getElementById('assoc-title').value = ${JSON.stringify(TITLE)};
           document.getElementById('assoc-note').value = '**改过的**笔记内容';
           document.getElementById('assoc-ok').click();
           return JSON.stringify({ ok: true, text: '已提交保存' });
         })()`
      );
      let openOk = false;
      try { openOk = JSON.parse(opened).ok; } catch (e) { /* 下面统一报 */ }
      if (!openOk) return { ok: false, text: String(opened).slice(0, 160) };

      // 3) 等保存完成（写盘 + 回读 + 同步内存）
      await new Promise((r) => setTimeout(r, 900));
      const chk = await ctx.exec(
        `(function () {
           var app = window.MMApp;
           var st = app.getState();
           var mem = (st.assoc || []).filter(function (a) { return a && a.title === ${JSON.stringify(TITLE)}; })[0];
           var dlg = document.getElementById('assoc-dialog');
           return JSON.stringify({
             ok: !!mem && mem.note.indexOf('<strong>改过的</strong>') >= 0 && (!dlg || dlg.style.display === 'none'),
             text: '内存 note 含<strong>=' + (!!mem && mem.note.indexOf('<strong>改过的</strong>') >= 0)
                 + ' 对话框已关闭=' + (!dlg || dlg.style.display === 'none')
           });
         })()`
      );
      let ok = false, detail = chk;
      try { const o = JSON.parse(chk); ok = o.ok; detail = o.text; } catch (e) { detail = chk; }
      // 4) 磁盘也应是 HTML 形式（同样按 TITLE 找探针那篇，而不是取 items[0]）
      let diskOk = false, diskNote = '';
      try {
        const j = JSON.parse(ctx.runCli(['assoc-list', PROJ, '--json']));
        const probe = (j.items || []).filter((x) => x && x.title === TITLE)[0];
        diskNote = (probe && probe.note) || '';
        diskOk = diskNote.indexOf('<strong>改过的</strong>') >= 0;
      } catch (e) { /* 交给断言失败 */ }
      return { ok: ok && diskOk, text: detail + ' | 磁盘含<strong>=' + diskOk };
    }
  },
  {
    name: '关联笔记：编辑后再保存界面不回退（内存与磁盘一致），且数据里不混入视图派生字段',
    run: async (ctx) => {
      await ensureOpen(ctx);   // 夹具化：不再依赖"前一个域打开的是哪个项目"
      await ctx.exec('window.MMApp.save()');
      await new Promise((r) => setTimeout(r, 800));
      const out = ctx.runCli(['assoc-list', PROJ, '--json', '--raw']);
      let kept = false, clean = false, count = -1, keys = [];
      try {
        const j = JSON.parse(out);
        count = j.count;
        // 按 TITLE 取探针那篇的原始实体（不取 raw[0]：真实项目里可能有别的关联笔记）
        const raw = (j.raw || []).filter((a) => a && a.title === TITLE)[0] || {};
        keys = Object.keys(raw);
        kept = typeof raw.note === 'string' && raw.note.indexOf('改过的') >= 0;
        // 只允许契约字段；effectiveTitle / hasNote / 成员里的 topic/label 都是"视图派生值"，
        // 一旦被写进文件就是数据污染（它们本该只存在于 CLI 的输出里）。
        const allowed = ['id', 'title', 'members', 'note'];
        const extra = keys.filter((k) => allowed.indexOf(k) < 0);
        const memberExtra = ((raw.members || [])[0] ? Object.keys(raw.members[0]) : [])
          .filter((k) => ['project', 'id'].indexOf(k) < 0);
        clean = extra.length === 0 && memberExtra.length === 0;
        if (!clean) keys = keys.concat(memberExtra.map((k) => 'member.' + k));
      } catch (e) { /* 交给断言失败 */ }
      return {
        ok: count > 0 && kept && clean,
        text: '保存后仍含改过的内容=' + kept + ' 关联数=' + count
          + ' 字段干净=' + clean + ' 字段=' + JSON.stringify(keys)
      };
    }
  },
  {
    // 这是 assoc 与节点树**唯一的交叉点**，也是最容易把用户卡死的一条路：
    // 界面上删掉一个被关联引用的节点 → 落盘数据带"悬挂成员" → 保存闸门（CLI validate）拒绝
    // → 而界面没有"改成员"的入口 → 用户无法保存任何改动，只能去命令行自救。
    // 所以必须走**真实 UI 路径**（MM.deleteNode → 确认 → 剪枝 → 保存）验证整条链是通的。
    name: '关联笔记：界面删被引用的节点会先确认、并同步剪掉成员（不留悬挂成员 → 保存不被闸门拒）',
    run: async (ctx) => {
      await ensureOpen(ctx);   // 夹具化：不再依赖"前一个域打开的是哪个项目"
      // 前置：盘上确实有一篇引用 tcp-reliable 的关联（成员恰好 2 个 → 剪掉一个就整篇删除）
      const before = ctx.runCli(['assoc-list', PROJ, '--json', '--node', A2]);
      let beforeCount = -1;
      try { beforeCount = JSON.parse(before).count; } catch (e) { /* 交给断言失败 */ }
      if (beforeCount < 1) return { ok: false, text: '前置失败：没有引用 ' + A2 + ' 的关联（前序断言可能已改动数据）' };

      // 1) 桩掉 window.confirm：既避免冒烟被弹窗卡住，又能断言"确实先问过"
      await ctx.exec(
        `(function () {
           window.__origConfirm = window.confirm;
           window.__confirmMsg = '';
           window.confirm = function (m) { window.__confirmMsg = String(m); return true; };
           return 1;
         })()`
      );
      // 2) 走真实 UI 路径删除（内部会异步读 assoc 再剪枝）
      await ctx.exec('window.MMApp.deleteNode(' + JSON.stringify(A2) + ')');
      let gone = false;
      for (let i = 0; i < 40; i++) {
        gone = await ctx.exec('!window.MMApp.getState().jm.get_node(' + JSON.stringify(A2) + ')');
        if (gone) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      // 3) 取内存与确认文案，然后还原 confirm
      const chk = await ctx.exec(
        `(function () {
           var st = window.MMApp.getState();
           var still = (st.assoc || []).filter(function (a) {
             return (a.members || []).some(function (m) { return m && m.id === ${JSON.stringify(A2)}; });
           }).length;
           var msg = window.__confirmMsg || '';
           window.confirm = window.__origConfirm;
           return JSON.stringify({
             ok: still === 0 && msg.length > 0,
             text: '内存里仍引用被删节点的关联数=' + still + ' 确认文案长度=' + msg.length,
             msg: msg
           });
         })()`
      );
      let memOk = false, detail = chk, msg = '';
      try { const o = JSON.parse(chk); memOk = o.ok; detail = o.text; msg = o.msg || ''; } catch (e) { detail = chk; }
      const askedFirst = msg.indexOf('关联笔记') >= 0 && msg.indexOf('清理') >= 0;

      // 4) 保存：若内存没剪干净，闸门会拒绝（这是"用户被卡死"的复现条件）
      await ctx.exec('window.MMApp.save()');
      await new Promise((r) => setTimeout(r, 900));

      let diskOk = false, dangling = '', count2 = -1;
      try {
        const j = JSON.parse(ctx.runCli(['assoc-list', PROJ, '--json']));
        count2 = j.count;
        const v = ctx.runCli(['validate', PROJ]);
        diskOk = v.indexOf('校验通过') >= 0;
        dangling = (j.items || []).map((it) => it.id).join(',');
      } catch (e) { dangling = '读取失败: ' + (e && e.message); }

      return {
        ok: gone && memOk && askedFirst && diskOk,
        text: '节点已删=' + gone + ' 删除前先确认=' + askedFirst + ' | ' + detail
          + ' | 保存后 validate 通过=' + diskOk + ' 关联数=' + count2
      };
    }
  },
  {
    /* ── 2026-10-22：**状态栏文案**（补的是"为什么 `已删除：undefined` 活了一个月"）──────
     * 改前 `renderer/editor.js` 的 `deleteNode` 是**先 removeNode 再拼文案**，而 jsMind 的
     * `remove_node` 会把节点对象的自有字段逐个 `delete`（`for (var a in e) delete e[a]`，见
     * `node_modules/jsmind/es6/jsmind.js` 的 `remove_node` 方法体）⇒ 状态栏永远是
     * `已删除：undefined`。它没被抓到，**不是因为它难复现**，而是因为**没有任何域判过这条文案**
     * （本域当时的删除断言只判"节点真没了/内存剪干净/保存没被拒"）。
     * ⇒ 这条判的就是那句话本身：读**页面状态栏元素**的 `textContent`，与**删前从页面上读到的标题**
     *   做严格相等。（与 `scripts/smoke/56-草稿图编辑.js` 那条成对：草稿窗判 `#status`、
     *   主窗判 `#status-text`；两窗共用同一份 `renderer/editor.js`，只判一边会漏"只修一半"。） */
    name: '状态栏文案：主窗删掉一个节点后读到的文本是「已删除：<删前的真标题>」，不是「已删除：undefined」'
      + '（判据 = `#status-text` 的真实 textContent）',
    run: async (ctx) => {
      await ensureOpen(ctx);   // 夹具化：不再依赖"前一个域打开的是哪个项目"
      const mm = require('../smoke-assertions.js');
      const PROBE = 'smoke-del-probe';
      const TITLE = '冒烟删除探针';
      /* 造一个**全新的**探针节点：新 id 不可能出现在任何关联笔记或任何节点的入边链接里
       * ⇒ 删除预检直接放行（不弹确认）⇒ 文案是**不带**"（并清理 …）"后缀的那一支 ⇒ 可以严格相等。
       * 为什么不用 `MMApp.addNode`：它会顺手打开「编辑节点」模态，而那条链**不是**本条的判据
       * （开着它只会让"删除"这一步多一个不确定因素）；本条的判据是**删除之后**的状态栏。
       * 残留自愈：上一轮若崩在这一步，同 id 的节点还挂在树里 ⇒ 先摘掉再造。 */
      const setup = await ctx.exec(`(function () {
        var jm = window.MMApp.getState().jm;
        if (!jm) return JSON.stringify({ ok: false, text: '导图未就绪' });
        var root = window.MM.adapter.getRoot(jm);
        var parent = null;
        (function walk(n) {
          if (parent || !n) return;
          if (n.children && n.children.length) { parent = n; return; }
          (n.children || []).forEach(walk);
        })(root);
        if (!parent) return JSON.stringify({ ok: false, text: '树里找不到可作父节点的节点' });
        if (window.MM.adapter.getNode(jm, ${JSON.stringify(PROBE)})) {
          window.MM.adapter.removeNode(jm, ${JSON.stringify(PROBE)});
        }
        window.MM.adapter.addNode(jm, parent.id, ${JSON.stringify(PROBE)}, ${JSON.stringify(TITLE)}, { detail: '' });
        var n = window.MM.adapter.getNode(jm, ${JSON.stringify(PROBE)});
        return JSON.stringify({ ok: !!n && n.topic === ${JSON.stringify(TITLE)},
          parent: parent.id, topic: n ? String(n.topic) : '' });
      })()`);
      let sOk = false, sDetail = setup, sTopic = '';
      try { const o = JSON.parse(setup); sOk = !!o.ok; sDetail = o.text || ''; sTopic = o.topic || ''; }
      catch (e) { sDetail = 'setup 返回读不懂：' + String(setup).slice(0, 200); }
      if (!sOk) return { ok: false, text: '前置失败（造不出探针节点）：' + sDetail };

      // 真 UI 路径删除（`MMApp.deleteNode` → 预检 → removeNode → 状态栏）
      await ctx.exec('window.MMApp.deleteNode(' + JSON.stringify(PROBE) + ')');
      let gone = false;
      for (let i = 0; i < 40; i++) {
        gone = await ctx.exec('!window.MM.adapter.getNode(window.MMApp.getState().jm, '
          + JSON.stringify(PROBE) + ')');
        if (gone) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      /* 状态栏读的是**页面元素自己的 textContent**（`renderer/app-core.js` 的 setStatus 写的就是它）
       * —— 不是 `MM.setStatus` 的返回值、也不是本文件里任何一个常量。 */
      const statusText = await ctx.exec(`(function () {
        var el = document.getElementById('status-text');
        return el ? String(el.textContent) : null;
      })()`);
      /* 收尾：本条**没有**真的打开模态（用 adapter 造节点、预检无引用不弹框），但 V2 的静态判据
       * 只要看见 `addNode(` 就要求同一段里有收尾动作 ⇒ 走共用入口；`n` 应为 0（不等于 0 就是真漏了）。 */
      const closed = await mm.closeDialogs(ctx);

      const got = String(statusText === null || statusText === undefined ? '' : statusText);
      const want = '已删除：' + TITLE;
      const statusOk = got === want;
      const noUndef = got.indexOf('undefined') < 0;
      /* 收尾：删掉本域夹具并核 gone。放在**最后一条断言的出口**（不新增断言 ⇒ 冒烟断言总数不变）；
       * 收尾失败并入 ok —— 夹具留在沙箱里会让下一域读到"不该存在"的项目，那是跨域污染，必须说出来。 */
      const fixtureGone = removeFixture();
      /* 【2026-11-05 跨域契约】删完夹具**把界面交还**一个还在盘上的项目 —— 否则下一个用到
       * "当前项目"的域会拿 "zz-smoke-10-assoc" 去 openProject，报「项目不存在」（与域 03 同一坑，
       * 实测：过滤跑 06–15 时域 11 的第一条就红在这里）。 */
      let handed10 = '';
      try {
        const cur = await ctx.exec('(function () { var s2 = window.MMApp.getState(); return (s2 && s2.project && s2.project.name) || ""; })()');
        if (String(cur) === FIXTURE) {
          const root = sandboxRoot();
          const t = fs.existsSync(path.join(root, 'comnet', 'comnet.json')) ? 'comnet' : '';
          if (t) { await ctx.exec('window.MMApp.openProject(' + JSON.stringify(t) + ')'); handed10 = t; }
        }
      } catch (e) { /* 不掩盖主判据 */ }
      return {
        ok: gone && statusOk && fixtureGone,
        text: '删前页面上的真标题=' + JSON.stringify(sTopic)
          + ' ｜ 节点已从树里消失=' + gone
          + ' ｜ 状态栏（#status-text 的真实 textContent）=' + JSON.stringify(got)
          + ' ⇒ 严格等于 ' + JSON.stringify(want) + ' = ' + statusOk
          + ' ｜ 不含 "undefined" = ' + noUndef
          + ' ｜ 本段收尾关掉的模态数=' + closed.n
          + ' ｜ 夹具已删=' + fixtureGone + ' ｜ 交还项目=' + (handed10 || '(无需/失败)')
      };
    }
  }
];

/* 夹具元信息（与 `01-core.js` 同形）：一份数据 / 一处写盘 / 一处删除；供自检与文档引用，不参与断言。 */
assertions.fixture = {
  name: FIXTURE, node: A1, members: [A1, A2, 'dns'],
  data: fixtureData, write: writeFixture, remove: removeFixture, sandboxRoot: sandboxRoot
};

module.exports = assertions;

