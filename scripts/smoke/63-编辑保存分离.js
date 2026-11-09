/* ============================================================
 * scripts/smoke/63-编辑保存分离.js —— 视图不是编辑，但必须被记住（卡 tmw386o43）
 * ------------------------------------------------------------
 * 老板口径（2026-11-05）：中键平移/缩放、折叠展开、拖动节点位置**不算编辑**
 * （不弹未保存、不进撤销栈），但**必须被记住**、下次打开恢复；只有真改内容才算编辑。
 *
 * 三条断言（各段**自建前置**，前一段红了不连锁）：
 *   甲 视图动作不置脏、不进撤销栈；CLI `ui-state` 读到 dirty=false
 *   乙 只做过视图动作 ⇒ 关导图页**不弹确认框**（桩答「取消」仍直接卸页）、可重开
 *   丙 只在"视图动作"之后外部改盘 ⇒ 界面**自动采纳**（新节点进内存）、dirty 仍 false、视野不被冲掉
 *
 * ⚠️ 本域**不许把异常抛给框架**（2026-11-05 实红教训）：`ctx.exec` 里抛同步错时，框架只回
 *   `Script failed to execute`，日志里**没有任何页内错误行**（收集器抓不到）⇒ 三条一起变成
 *   "THREW"，定位全靠猜。所以：每个 exec 都过 `run()`（返回 `{ok, value, err}`），每个断言体
 *   都包 try/catch，失败时**把页码/步骤名 + error.message + 前 200 字 stack 写进 text**。
 *
 * 真值口径：项目 JSON 与旁路文件都读**沙箱副本**（`AI_MINDMAP_PROJECTS_DIR`），真实 `projects/` 零写入。
 * 夹具名带时间戳：沙箱里若有上一轮残留（清理偶发 EPERM），`init` 会当场失败 ⇒ 换名字天然避开。
 * ⚠️ 本文件注释不要写成行内标记形态（G9 会数判定条数）。
 * ============================================================ */
'use strict';

const path = require('path');
const fs = require('fs');
const sidebar = require(path.join(__dirname, '..', '..', 'main-dsh-sidebar.js'));   // 与 main.js 同一实例

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* 夹具名**每次现取**：沙箱可能清不掉（DSH 托管树下 Everyone(S,DC) 拒绝项 ⇒ 递归删 EPERM），
 * 于是同名项目会残留在**同一沙箱**里，init 就报「项目已存在」（2026-11-05 实测乙/丙 前置换红）。
 * 修法两层：① 名字带 base36 时间戳 + 序号 + 随机段（**不是** slice(-6) —— 那个每 16.7 分钟就撞一次）；
 * ② 撞名时**换名重试**（不依赖"删得掉"这件事）。 */
let P = '';
let fixtureSeq = 0;
function newFixtureName() {
  fixtureSeq++;
  return 'zz-view-state-63-' + Date.now().toString(36) + '-' + fixtureSeq + '-'
    + Math.floor(Math.random() * 1e9).toString(36);
}

/** 当前页面的"存在性"事实（真关之后 #main / MMApp 都不该存在） */
const aliveJs = `(function () {
  return { hasMain: !!document.getElementById('main'), hasMMApp: typeof window.MMApp !== 'undefined',
           hasMM: typeof window.MM !== 'undefined' };
})()`;

/** 统一执行口：**永不抛**，把页内同步异常变成 `{ok:false, err}`（见文件头 ⚠️）。
 *  返回 `{ok, value, err, ms}`；`value` 是页面里那段脚本的返回值。 */
async function run(ctx, js, ms) {
  const t0 = Date.now();
  try {
    const v = await Promise.race([
      ctx.exec(js),
      sleep(ms || 8000).then(() => ({ __timeout: true }))
    ]);
    const ms0 = Date.now() - t0;
    if (v && v.__timeout) return { ok: false, err: 'timeout(' + ms0 + 'ms)', value: null, ms: ms0 };
    return { ok: true, value: v, err: '', ms: ms0 };
  } catch (e) {
    return { ok: false, err: String((e && e.message) || e), value: null, ms: Date.now() - t0 };
  }
}

async function ensureMapPage(ctx) {
  try { sidebar.init(ctx.win); sidebar.show(); } catch (e) { /* 下面用活体探针判 */ }
  let st = null;
  try { st = sidebar.getStatus(); } catch (e) { /* 同上 */ }
  if (st && st.mapPageClosed) { try { await sidebar.openMapPage(); await sleep(800); } catch (e) { /* 探针判 */ } }
  for (let i = 0; i < 30; i++) {
    const a = await run(ctx, aliveJs, 4000);
    if (a.ok && a.value && a.value.hasMMApp === true) return { ok: true, why: '' };
    await sleep(300);
  }
  const a2 = await run(ctx, aliveJs, 4000);
  return { ok: false, why: '导图页没就绪（alive=' + JSON.stringify(a2.value) + ' err=' + a2.err + '）' };
}

/** 建夹具：root → t1 → (c1, c2)，t1 展开。返回 `''` = 建好了；否则是失败原因（**不抛**）。
 *  ⚠️ 一个进程里**只建一次**：`init` 对已存在的项目会报「项目已存在」（实测把 乙/丙 两条前置换红）。 */
let fixtureMade = false;
function writeFixture(ctx) {
  if (fixtureMade) return '';            // 本进程已建过（甲 建好的那份，乙/丙 直接复用）
  let lastErr = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    P = newFixtureName();
    /* 先尽力删掉沙箱里同名的那一份（删不掉**不阻断**：下面的换名重试才是主保险） */
    try {
      const root = process.env.AI_MINDMAP_PROJECTS_DIR;
      if (root) fs.rmSync(path.join(root, P), { recursive: true, force: true });
    } catch (e) { /* EPERM 很常见：交给撞名重试 */ }
    try {
      ctx.runCli(['init', P]);
    } catch (e) {
      lastErr = String((e && e.message) || e);
      if (/已存在/.test(lastErr)) continue;     // 撞名 ⇒ 换一个名字再试
      return '夹具 init 失败：' + lastErr;
    }
    const steps = [
      ['t1', ['add', P, 'root', '--topic', '甲', '--id', 't1', '--expanded', 'true']],
      ['c1', ['add', P, 't1', '--topic', '甲一', '--id', 'c1']],
      ['c2', ['add', P, 't1', '--topic', '甲二', '--id', 'c2']],
      ['c11', ['add', P, 'c1', '--topic', '甲一一', '--id', 'c11']]
    ];
    for (const [name, args] of steps) {
      try { ctx.runCli(args); } catch (e) { return '夹具步骤 ' + name + ' 失败：' + ((e && e.message) || e) + '（夹具名=' + P + '）'; }
    }
    fixtureMade = true;
    return '';
  }
  return '夹具连续撞名 3 次（沙箱里的同名项目清不掉）：' + lastErr;
}
async function openFixture(ctx) {
  const r = await run(ctx, 'window.MMApp.openProject(' + JSON.stringify(P) + ')', 15000);
  if (!r.ok) return { ok: false, why: 'openProject 抛错：' + r.err };
  for (let i = 0; i < 40; i++) {
    const ok = await run(ctx, '(function () { var s = window.MMApp.getState();'
      + ' return !!(window.__mindReady === true && s && s.project && s.project.name === ' + JSON.stringify(P) + '); })()', 4000);
    if (ok.ok && ok.value === true) return { ok: true, why: '' };
    await sleep(200);
  }
  const last = await run(ctx, '(function () { var s = window.MMApp.getState();'
    + ' return JSON.stringify({ ready: window.__mindReady === true, proj: (s && s.project && s.project.name) || "", jm: !!(s && s.jm) }); })()', 4000);
  return { ok: false, why: '等就绪超时：' + (last.ok ? last.value : last.err) };
}

/** 页内读数（永不抛）：`editModelReport` 不在 MMApp 上，只在 MM 上 —— 这里**两个都探**。 */
const REPORT_JS = `(function () {
  var m = (window.MM && typeof window.MM.editModelReport === 'function') ? window.MM.editModelReport() : null;
  return JSON.stringify({ report: m, dirty: window.MMApp.isDirty(),
    view: window.MM.getPanState ? window.MM.getPanState() : null });
})()`;

/** 只做**视图动作**：平移+缩放（setViewTransform 是平移缩放唯一出口）、展开一级、拖一个子树偏移。
 *  每一步各自 try/catch，任何一步失败都能**点名是哪一步**（而不是一条 "Script failed to execute"）。 */
const viewActionsJs = `(function () {
  var out = { steps: [], errs: [] };
  function step(name, fn) { try { fn(); out.steps.push(name); } catch (e) { out.errs.push(name + ': ' + ((e && e.message) || e)); } }
  step('setViewTransform', function () { window.MM.setViewTransform({ x: 40, y: -20, s: 1.2 }); });
  step('toggleNodeExpanded', function () { window.MM.toggleNodeExpanded('c1'); });
  step('setTreeOffsets', function () { window.MM.setTreeOffsets({}, { c2: { x: 24, y: -12 } }); });
  return JSON.stringify(out);
})()`;

const stubJs = (answer) => `(function () {
  window.__mmConfirmCalls = 0;
  window.MMApp.setConfirmStub(function () { window.__mmConfirmCalls++; return ${answer ? 'true' : 'false'}; });
  return 'stubbed';
})()`;

/** 断言体的统一包装：任何异常都变成 `{ok:false, text:'THREW @<step>: ...'}`（不抛给框架） */
async function guarded(stepName, fn) {
  try { return await fn(); }
  catch (e) {
    const st = String((e && e.stack) || '').split('\n').slice(0, 4).join(' ⏎ ').slice(0, 200);
    return { ok: false, text: 'THREW @' + stepName + ': ' + ((e && e.message) || e) + ' ⏎ ' + st };
  }
}

module.exports = [
  {
    name: '甲 视图动作（平移/缩放/展开/拖动位置）不算编辑：脏=false、撤销栈不增、CLI 读到 dirty=false',
    run: (ctx) => guarded('甲', async () => {
      const fx = writeFixture(ctx);
      if (fx) return { ok: false, text: '前置失败：' + fx };
      const op = await openFixture(ctx);
      if (!op.ok) return { ok: false, text: '前置失败：' + op.why };

      const base = await run(ctx, REPORT_JS, 5000);
      if (!base.ok) return { ok: false, text: '甲·读基线失败：' + base.err };
      const before = JSON.parse(base.value);

      const act = await run(ctx, viewActionsJs, 8000);
      if (!act.ok) return { ok: false, text: '甲·视图动作脚本抛错：' + act.err };
      const acted = JSON.parse(act.value);

      const after = await run(ctx, REPORT_JS, 5000);
      if (!after.ok) return { ok: false, text: '甲·读结果失败：' + after.err };
      const a = JSON.parse(after.value);

      let cli = {};
      try { cli = JSON.parse(ctx.runCli(['ui-state', P, '--json'])); } catch (e) { cli = { __err: String((e && e.message) || e) }; }

      const ok = acted.errs.length === 0
        && before.report && a.report
        && a.report.dirty === false && a.report.contentDirty === false
        && a.report.undoDepth === before.report.undoDepth
        && Math.abs((a.view && a.view.s) - 1.2) < 1e-6          // 视野真的被改了（否则本断言空转）
        && cli.dirty === false;
      return {
        ok: ok,
        text: '步骤=' + JSON.stringify(acted.steps) + (acted.errs.length ? ' ✗页内报错=' + JSON.stringify(acted.errs) : '')
          + ' · 前 dirty/undo=' + (before.report ? before.report.dirty + '/' + before.report.undoDepth : '(无读数)')
          + ' · 后 dirty=' + (a.report ? a.report.dirty : '(无读数)') + ' 撤销深度=' + (a.report ? a.report.undoDepth : '?')
          + ' 视野=' + JSON.stringify(a.view) + ' · CLI dirty=' + cli.dirty
          + (ok ? '' : ' ✗ 视图动作被判成了编辑（或视野没变 = 空转）')
      };
    })
  },
  {
    name: '乙 只做过视图动作 ⇒ 关导图页不弹确认框（页面直接卸载）、可重开',
    run: (ctx) => guarded('乙', async () => {
      const page0 = await ensureMapPage(ctx);
      if (!page0.ok) return { ok: false, text: '前置失败：' + page0.why };
      const fx = writeFixture(ctx);
      if (fx) return { ok: false, text: '前置失败：' + fx };
      const op = await openFixture(ctx);
      if (!op.ok) return { ok: false, text: '前置失败：' + op.why };
      const act = await run(ctx, viewActionsJs, 8000);
      if (!act.ok) return { ok: false, text: '乙·视图动作脚本抛错：' + act.err };

      /* 判别力放在**确认框的回答**上（不在调用计数上）：桩固定回答「取消」。
       *  · 真弹了框 ⇒ 回答"取消" ⇒ closeMapPage 返回 false、页面留在原地 ⇒ 红；
       *  · 没弹框 ⇒ 页面直接卸载 ⇒ 返回 true（页面没了，promise 不 settle 也是**预期**）。 */
      await run(ctx, stubJs(false), 4000);
      const closed = await run(ctx,
        'Promise.resolve(window.MMApp.closeMapPage()).then(function (r) { return JSON.stringify({ ok: !!r }); })', 9000);
      const raw = closed.ok ? String(closed.value) : '';
      const ret = (raw && raw.charAt(0) === '{') ? JSON.parse(raw) : { ok: 'no-return:' + (closed.err || raw) };
      const alive = await run(ctx, aliveJs, 4000);
      const gone = !!(alive.value && alive.value.hasMain === false && alive.value.hasMMApp === false);
      const closedNoPrompt = (ret.ok === true) || (gone === true);

      let reopened = false;
      try { await sidebar.openMapPage(); await sleep(900); reopened = true; } catch (e) { reopened = false; }
      const ok = closedNoPrompt && gone;
      return {
        ok: ok,
        text: '关页返回=' + JSON.stringify(ret.ok) + ' · 页面已卸载=' + gone + ' · 已重开=' + reopened
          + '（桩答「取消」：若一弹框就关不掉 ⇒ 返回 false 且页面还在）'
          + (ok ? '' : ' ✗ 关页仍被"未保存"挡住，或根本没卸载')
      };
    })
  },
  {
    name: '丙 视图动作之后外部改盘 ⇒ 自动采纳（adopted），且用户的视野不被重读冲掉',
    run: (ctx) => guarded('丙', async () => {
      const page0 = await ensureMapPage(ctx);
      if (!page0.ok) return { ok: false, text: '前置失败：' + page0.why };
      const fx = writeFixture(ctx);
      if (fx) return { ok: false, text: '前置失败：' + fx };
      const op = await openFixture(ctx);
      if (!op.ok) return { ok: false, text: '前置失败：' + op.why };
      const act = await run(ctx, viewActionsJs, 8000);
      if (!act.ok) return { ok: false, text: '丙·视图动作脚本抛错：' + act.err };

      const b = await run(ctx, REPORT_JS, 5000);
      const before = b.ok ? JSON.parse(b.value) : { view: null };
      try { ctx.runCli(['add', P, 'c2', '--topic', '外部加的', '--id', 'ext1']); }
      catch (e) { return { ok: false, text: '前置失败：外部写盘失败 ' + ((e && e.message) || e) }; }

      let seen = null, kind = '';
      for (let i = 0; i < 40; i++) {
        const d = await run(ctx, '(function () { var d = window.MMApp.getLastDiskChange && window.MMApp.getLastDiskChange();'
          + ' var s = window.MMApp.getState();'
          + ' return JSON.stringify({ d: d || null, has: !!(s && s.jm && s.jm.get_node("ext1")),'
          + ' view: window.MM.getPanState ? window.MM.getPanState() : null }); })()', 4000);
        if (d.ok && d.value && String(d.value).charAt(0) === '{') {
          seen = JSON.parse(d.value);
          kind = (seen.d && seen.d.kind) || '';
          if (seen.has === true) break;
        }
        await sleep(250);
      }
      const a = await run(ctx, REPORT_JS, 5000);
      const after = a.ok ? JSON.parse(a.value) : { report: null };
      const viewKept = !!(seen && seen.view && before.view
        && Math.abs(seen.view.s - before.view.s) < 1e-6
        && Math.abs(seen.view.x - before.view.x) < 1 && Math.abs(seen.view.y - before.view.y) < 1);
      const ok = !!(seen && seen.has) && !!(after.report && after.report.dirty === false) && viewKept;
      return {
        ok: ok,
        text: '盘上改动采纳门类=' + (kind || '(没发生)') + ' · 新节点进内存=' + !!(seen && seen.has)
          + ' · 重读后 dirty=' + (after.report ? after.report.dirty : '(无读数)') + ' · 视野保留=' + viewKept
          + '（前=' + JSON.stringify(before.view) + ' 后=' + JSON.stringify(seen && seen.view) + '）'
          + (ok ? '' : ' ✗ 要么被"未保存"挡住没采纳，要么重读把视野折回了')
      };
    })
  }
];
