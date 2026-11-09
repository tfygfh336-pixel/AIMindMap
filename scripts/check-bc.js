#!/usr/bin/env node
/* ============================================================
 * scripts/check-bc.js —— B+C 步1/步2 的**机械判据**（只读，不写任何数据）
 * ------------------------------------------------------------
 * 为什么要它：步1（浮层）与步2（沙箱渲染）的验收里有一堆"截图 + 看着对"的读数。
 * 本脚本把这些读数翻译成**可机械执行的断言**：一次跑完输出逐条 PASS/FAIL，
 * 交付时逐条打勾即可，不用现想判据。
 *
 * 两种用法：
 *   node scripts/check-bc.js --selftest
 *       用**内置夹具**跑自检：好值必须全 PASS；每条判据各配一个**坏值**，
 *       该条必须 FAIL —— 证明"判据自己能判错"（不是恒绿）。
 *   node scripts/check-bc.js --from=<snapshot.json> [--phase=1|2|all]
 *       读一份快照（由 Electron 侧或域内断言产出），按同一套判据判。
 *
 * 快照形状（缺字段按 FAIL 处理，不静默跳过）：
 *   phase1: {
 *     floatsAfterThreeOpens: { count, width, height, hasMask, noUserHtml },
 *     closeByEsc: boolean, closeByMask: boolean,
 *     focusReturnedTo: string|null,   // 关闭后 document.activeElement 的选择器/标记
 *     trigger: string,                // 触发元素的选择器/标记
 *   }
 *   phase2: {
 *     frame: { sandbox: string, csp: string },
 *     api: { desktopVisible: boolean, nodeVisible: boolean, fileReachable: boolean },
 *     negatives: { scriptSrc: {rejected, reason}, javascriptUrl: {...}, fileUrl: {...} },
 *     interact: { before: string, after: string },
 *     oversize: { bytes: number, limitBytes: number, rejected: boolean, reason: string },
 *     projectsSha256: { before: string, after: string },
 *   }
 * ============================================================ */
'use strict';

const fs = require('fs');

/* ---------------- 判据表（每条：id / 标题 / 断言 / 失败原因） ---------------- */

const PHASE1 = [
  {
    id: 'F1', title: '连开三个不同节点 ⇒ 浮层数恒为 1（单例）',
    test: (s) => s && s.floatsAfterThreeOpens && s.floatsAfterThreeOpens.count === 1,
    why: (s) => '浮层数=' + JSON.stringify(s && s.floatsAfterThreeOpens && s.floatsAfterThreeOpens.count) + '（期望 1）'
  },
  {
    id: 'F2', title: '浮层真的出现（宽高都 > 0）',
    test: (s) => { const f = s && s.floatsAfterThreeOpens; return !!f && f.width > 0 && f.height > 0; },
    why: (s) => { const f = (s && s.floatsAfterThreeOpens) || {}; return '尺寸=' + f.width + '×' + f.height + '（宽高都须 > 0）'; }
  },
  {
    id: 'F3', title: '有遮罩',
    test: (s) => !!(s && s.floatsAfterThreeOpens && s.floatsAfterThreeOpens.hasMask),
    why: () => 'hasMask 不为 true'
  },
  {
    id: 'F4', title: '步1 不含内容渲染（浮层里没有用户 HTML 注入）',
    test: (s) => !!(s && s.floatsAfterThreeOpens && s.floatsAfterThreeOpens.noUserHtml),
    why: () => 'noUserHtml 不为 true（步1 只做容器，不该渲染用户内容）'
  },
  {
    id: 'F5', title: 'ESC 能关',
    test: (s) => !!(s && s.closeByEsc),
    why: () => 'closeByEsc 不为 true'
  },
  {
    id: 'F6', title: '点遮罩能关',
    test: (s) => !!(s && s.closeByMask),
    why: () => 'closeByMask 不为 true'
  },
  {
    id: 'F7', title: '关闭后焦点回到原节点（document.activeElement）',
    test: (s) => !!(s && s.focusReturnedTo && s.trigger && s.focusReturnedTo === s.trigger),
    why: (s) => 'activeElement=' + JSON.stringify(s && s.focusReturnedTo) + ' 触发元素=' + JSON.stringify(s && s.trigger) + '（须相等）'
  }
];

const PHASE2 = [
  {
    id: 'S1', title: 'iframe sandbox 属性存在且不含危险权限',
    test: (s) => {
      const sb = String((s && s.frame && s.frame.sandbox) || '');
      if (!sb) return false;
      const banned = ['allow-top-navigation', 'allow-popups', 'allow-modals', 'allow-forms', 'allow-downloads'];
      if (banned.some((b) => sb.indexOf(b) >= 0)) return false;
      /* allow-scripts + allow-same-origin 同时出现 = 沙箱形同虚设 */
      if (sb.indexOf('allow-scripts') >= 0 && sb.indexOf('allow-same-origin') >= 0) return false;
      return true;
    },
    why: (s) => 'sandbox=' + JSON.stringify((s && s.frame && s.frame.sandbox) || '')
  },
  {
    id: 'S2', title: "CSP：connect-src 'none'，且不含 unsafe-inline / unsafe-eval",
    test: (s) => {
      const c = String((s && s.frame && s.frame.csp) || '');
      /* ⚠️ 只对 **script-src** 禁 unsafe-inline：`style-src 'unsafe-inline'` 是**必需的**
       * （块里任何样式都靠它；安全评审也只在"页面级"禁 inline，帧级允许 style）。
       * 旧判据对整串查 unsafe-inline ⇒ 任何带样式的沙箱块恒红（2026-11-07 实测到的门禁 bug）。 */
      const scriptPart = (c.match(/script-src[^;]*/i) || [''])[0];
      return /connect-src\s+'none'/.test(c) && !/unsafe-eval/.test(c) && !/unsafe-inline/.test(scriptPart);
    },
    why: (s) => 'csp=' + JSON.stringify((s && s.frame && s.frame.csp) || '') + '（script-src 不许 unsafe-inline/unsafe-eval；connect-src 必须 none）'
  },
  {
    id: 'S3', title: '沙箱里拿不到 window.desktop / Node / file://',
    test: (s) => { const a = (s && s.api) || {}; return a.desktopVisible === false && a.nodeVisible === false && a.fileReachable === false; },
    why: (s) => 'api=' + JSON.stringify((s && s.api) || null)
  },
  {
    id: 'N1', title: '负例：<script src="https://…"> 被拒且有原因',
    test: (s) => { const n = s && s.negatives && s.negatives.scriptSrc; return !!n && n.rejected === true && !!n.reason; },
    why: (s) => 'negatives.scriptSrc=' + JSON.stringify((s && s.negatives && s.negatives.scriptSrc) || null)
  },
  {
    id: 'N2', title: '负例：javascript: 链接被拒且有原因',
    test: (s) => { const n = s && s.negatives && s.negatives.javascriptUrl; return !!n && n.rejected === true && !!n.reason; },
    why: (s) => 'negatives.javascriptUrl=' + JSON.stringify((s && s.negatives && s.negatives.javascriptUrl) || null)
  },
  {
    id: 'N3', title: '负例：file:// 引用被拒且有原因',
    test: (s) => { const n = s && s.negatives && s.negatives.fileUrl; return !!n && n.rejected === true && !!n.reason; },
    why: (s) => 'negatives.fileUrl=' + JSON.stringify((s && s.negatives && s.negatives.fileUrl) || null)
  },
  {
    id: 'N4', title: '负例：超限体积被拒且原因里带上限数字',
    test: (s) => {
      const o = (s && s.oversize) || {};
      return o.rejected === true && !!o.reason && String(o.reason).indexOf(String(o.limitBytes)) >= 0;
    },
    why: (s) => 'oversize=' + JSON.stringify((s && s.oversize) || null)
  },
  {
    id: 'S4', title: '交互真的生效（点前后 DOM 标记不同）',
    test: (s) => { const i = (s && s.interact) || {}; return !!i.before && !!i.after && i.before !== i.after; },
    why: (s) => 'interact=' + JSON.stringify((s && s.interact) || null)
  },
  {
    id: 'S5', title: '点 10 次不写盘（projects/ 前后 sha256 一致）',
    test: (s) => { const p = (s && s.projectsSha256) || {}; return !!p.before && !!p.after && p.before === p.after; },
    why: (s) => 'projectsSha256=' + JSON.stringify((s && s.projectsSha256) || null)
  }
];

/* ---------------- 执行 ---------------- */

function runSet(list, snapshot) {
  return list.map((c) => {
    let ok = false, why = '';
    try { ok = !!c.test(snapshot); } catch (e) { ok = false; why = '判据抛错：' + (e && e.message); }
    return { id: c.id, title: c.title, ok, why: ok ? '' : (why || c.why(snapshot)) };
  });
}

function report(rows, label) {
  const bad = rows.filter((r) => !r.ok);
  rows.forEach((r) => console.log('  ' + (r.ok ? '[PASS]' : '[FAIL]') + ' ' + r.id + ' ' + r.title + (r.ok ? '' : ' ⇒ ' + r.why)));
  console.log('  ' + (bad.length ? '✗ ' : '✓ ') + label + '：' + (rows.length - bad.length) + '/' + rows.length + ' 通过'
    + (bad.length ? '，失败 ' + bad.map((x) => x.id).join(',') : ''));
  return bad.length === 0;
}

/* ---------------- 自检：好值全 PASS、每个坏值只让它该红的那条红 ---------------- */

function goodP1() {
  return {
    floatsAfterThreeOpens: { count: 1, width: 640, height: 480, hasMask: true, noUserHtml: true },
    closeByEsc: true, closeByMask: true,
    focusReturnedTo: 'jmnode#b-doc', trigger: 'jmnode#b-doc'
  };
}
function goodP2() {
  return {
    /* 好值里**故意**带上 `style-src 'unsafe-inline'`：块里的样式全靠它，安全评审也只禁"页面级" inline。
     * S2 只对 `script-src` 查 unsafe-inline —— 这条好值就是对"允许 style inline"的**正例**。 */
    frame: { sandbox: 'allow-scripts', csp: "default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'self'; connect-src 'none'" },
    api: { desktopVisible: false, nodeVisible: false, fileReachable: false },
    negatives: {
      scriptSrc: { rejected: true, reason: '外部脚本被拒：禁网（connect-src none）' },
      javascriptUrl: { rejected: true, reason: 'javascript: 协议不在白名单' },
      fileUrl: { rejected: true, reason: 'file:// 引用被拒' }
    },
    interact: { before: 'aria-pressed=0', after: 'aria-pressed=1' },
    oversize: { bytes: 900000, limitBytes: 262144, rejected: true, reason: '内容 900000 字节超过上限 262144' },
    projectsSha256: { before: 'abc', after: 'abc' }
  };
}

const BAD = {
  'F1': (s) => { s.floatsAfterThreeOpens.count = 2; },
  'F2': (s) => { s.floatsAfterThreeOpens.width = 0; },
  'F3': (s) => { s.floatsAfterThreeOpens.hasMask = false; },
  'F4': (s) => { s.floatsAfterThreeOpens.noUserHtml = false; },
  'F5': (s) => { s.closeByEsc = false; },
  'F6': (s) => { s.closeByMask = false; },
  'F7': (s) => { s.focusReturnedTo = 'body'; },
  'S1': (s) => { s.frame.sandbox = 'allow-scripts allow-same-origin'; },
  'S2': (s) => { s.frame.csp = "default-src 'none'; connect-src *; script-src 'unsafe-eval'"; },
  'S3': (s) => { s.api.desktopVisible = true; },
  'N1': (s) => { s.negatives.scriptSrc = { rejected: false, reason: '' }; },
  'N2': (s) => { s.negatives.javascriptUrl = { rejected: false, reason: '' }; },
  'N3': (s) => { s.negatives.fileUrl = { rejected: false, reason: '' }; },
  'N4': (s) => { s.oversize.rejected = false; },
  'S4': (s) => { s.interact.after = s.interact.before; },
  'S5': (s) => { s.projectsSha256.after = 'changed'; }
};

function selftest() {
  let okAll = true;
  const p1 = goodP1(), p2 = goodP2();
  console.log('【自检 · 好值】');
  const r1 = runSet(PHASE1, p1), r2 = runSet(PHASE2, p2);
  const allGood = report(r1, '步1 好值') && report(r2, '步2 好值');
  okAll = okAll && allGood;

  console.log('【自检 · 坏值（每条判据单独注入，必须只让它自己红）】');
  for (const id of Object.keys(BAD)) {
    const isP1 = PHASE1.some((c) => c.id === id);
    const snap = isP1 ? goodP1() : goodP2();
    BAD[id](snap);
    const rows = runSet(isP1 ? PHASE1 : PHASE2, snap);
    const badIds = rows.filter((r) => !r.ok).map((r) => r.id);
    const exact = badIds.length === 1 && badIds[0] === id;
    console.log('  ' + (exact ? '✓' : '✗') + ' 注入 ' + id + ' ⇒ 失败项 [' + badIds.join(',') + ']'
      + (exact ? '（正确：只红这一条）' : '（错误：应只有 ' + id + '）'));
    okAll = okAll && exact;
  }
  /* 【S2 收窄的判别力（卡 tmw5bowv1 B⑦）】收窄成"只查 script-src"之后，必须证明它**没有变成恒绿**：
   *  · `script-src 'unsafe-inline'` ⇒ **必须仍红**（这条就是收窄要保留的那一击）；
   *  · `style-src 'unsafe-inline'` ⇒ **必须不红**（这是收窄的理由：块里样式全靠它）。
   * 收窄前「任何带样式块恒红」的实测一行（2026-11-07 02:28，真快照）：
   *   `[FAIL] S2 … csp="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; …"` —— 连 script-src 已经是 none 了还被判红。 */
  {
    const mk = (csp) => { const s = goodP2(); s.frame.csp = csp; return runSet(PHASE2, s).filter((r) => r.id === 'S2')[0].ok; };
    const redOnScriptInline = mk("default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'") === false;
    const greenOnStyleInline = mk("default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; connect-src 'none'") === true;
    console.log('  ' + (redOnScriptInline ? '✓' : '✗') + " S2 判别力：script-src 'unsafe-inline' ⇒ 红（收窄后仍抓得到）");
    console.log('  ' + (greenOnStyleInline ? '✓' : '✗') + " S2 允许：style-src 'unsafe-inline' ⇒ 绿（块里样式必需）");
    okAll = okAll && redOnScriptInline && greenOnStyleInline;
  }
  console.log(okAll ? '✓ 自检通过：判据既能全绿、也能被判错' : '✗ 自检失败：判据有恒绿或误伤');
  return okAll ? 0 : 1;
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--selftest')) process.exit(selftest());
  const from = (args.find((a) => a.startsWith('--from=')) || '').slice(7);
  if (!from) {
    console.log('用法：node scripts/check-bc.js --selftest');
    console.log('      node scripts/check-bc.js --from=<snapshot.json> [--phase=1|2|all]');
    process.exit(2);
  }
  if (!fs.existsSync(from)) { console.error('✗ 快照不存在：' + from); process.exit(2); }
  const snap = JSON.parse(fs.readFileSync(from, 'utf8'));
  const phase = (args.find((a) => a.startsWith('--phase=')) || '--phase=all').slice(8);
  let ok = true;
  if (phase === '1' || phase === 'all') ok = report(runSet(PHASE1, snap.phase1), '步1') && ok;
  if (phase === '2' || phase === 'all') ok = report(runSet(PHASE2, snap.phase2), '步2') && ok;
  process.exit(ok ? 0 : 1);
}

main();
