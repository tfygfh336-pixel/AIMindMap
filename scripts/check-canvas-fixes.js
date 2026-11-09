#!/usr/bin/env node
/**
 * scripts/check-canvas-fixes.js — 4 条画布「端到端不可达」修复的**一键回归**（读数工具，不挂 verify 链）
 * ------------------------------------------------------------
 * 四条（`docs/DIAGRAM-MODES.md` §2.1/§2.2 的 C-F1-01 / C-F2-02 / C-F2-06 / 路由那条）：
 *   ① diamond 在 v3 条目化数据下出不来 —— `hasQaItem` 必须排在 `items ⇒ row` 之前
 *   ② 容器 `padding` / `gap` 写了不生效 —— 桥接必须搬过去
 *   ③ 层 `watermark` 写了不生效 —— 桥接必须搬过去
 *   ④ `route: 'straight'` 被吃成 `orthogonal` —— 白名单必须保留 straight / curve
 *
 * 做法（与 `tests/diagram-diamond-v3.test.js` 同一招）：**从 renderer/app-core.js 现读函数原文**，
 * 在假上下文里跑真的实现；"修前"用对照实现算 —— 这样判据钉的是真代码，不是测试里另写的一套。
 *
 * 用法：
 *   node scripts/check-canvas-fixes.js           # 打印 PASS/FAIL，失败退出码 1
 *   node scripts/check-canvas-fixes.js --json    # 机器可读
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC_FILE = (function () { const i = process.argv.indexOf('--src'); return (i > 0 && process.argv[i + 1]) ? path.resolve(process.argv[i + 1]) : path.join(ROOT, 'renderer', 'app-core.js'); })();
const SRC = fs.readFileSync(SRC_FILE, 'utf8');

/* ---------------- 从源码抠函数（原文，不抄） ---------------- */
function pick(patterns, name) {
  for (const re of patterns) {
    const m = SRC.match(re);
    if (m) return m[0];
  }
  throw new Error('app-core.js 里找不到 ' + name + '（改名了？）');
}

const srcHasQaItem = pick([/function hasQaItem\(n\) \{[\s\S]*?\n  \}/], 'hasQaItem');
const srcNodeOf = pick([/function diagramNodeOf\(n, depth\) \{[\s\S]*?\n  \}/], 'diagramNodeOf');
const srcParts = pick([/function diagramPickStoredParts\(stored, dIdOf\) \{[\s\S]*?\n  \}/], 'diagramPickStoredParts');
const srcNumOr = pick([/const numOr = \(v\) => [^\n]+/], 'numOr');

const harness = new Function([
  srcNumOr,
  'const DIAGRAM_SUBTITLE_MAX = 24;',
  'const diagramPlainText = (x) => String(x || "").replace(/<[^>]*>/g, "").trim();',
  srcHasQaItem,
  srcNodeOf,
  srcParts,
  'return { hasQaItem: hasQaItem, diagramNodeOf: diagramNodeOf, diagramPickStoredParts: diagramPickStoredParts };'
].join('\n'));
const impl = harness();

/* 路由白名单那一行（在边构造里，原文取出后求值） */
const routeLine = (SRC.match(/route: \(e\.route === 'straight' \|\| e\.route === 'curve'\) \? e\.route : 'orthogonal'/) || [])[0];
if (!routeLine) throw new Error("app-core.js 里找不到 route 白名单那一行（改名了？）");
const routeOf = new Function('e', 'return ' + routeLine.replace(/^route: /, '') + ';');

/* ---------------- 四条检查 ---------------- */
const checks = [];

/* ① diamond（v3 条目化） */
{
  const v3 = { id: 'q', topic: '要不要上向量库？', items: [{ type: 'qa', html: '<p>问</p>' }], children: [] };
  const after = impl.diagramNodeOf(v3, 1).type;
  const before = Array.isArray(v3.items) ? 'row' : 'rect';     // 旧顺序（items 先判）
  checks.push({ name: 'diamond / v3 条目化', before: before, after: after, expect: 'diamond' });
}
/* ② 容器 padding / gap */
{
  const stored = { containers: [{ label: 'C', rect: [0, 0, 100, 100], children: ['n1'], padding: 20, gap: 40 }] };
  const dIdOf = new Map([['n1', 'n001']]);
  const out = impl.diagramPickStoredParts(stored, dIdOf);
  const box = (out.containers || [])[0] || {};
  const after = 'padding=' + box.padding + ',gap=' + box.gap;
  checks.push({ name: '容器 padding / gap', before: 'padding=undefined,gap=undefined', after: after,
    expect: 'padding=20,gap=40', fail: box.padding !== 20 || box.gap !== 40 });
}
/* ③ watermark */
{
  const stored = { layers: [{ rect: [0, 0, 100, 100], label: 'L', watermark: { text: '草稿', rotate: -30, opacity: 0.2 } }] };
  const out = impl.diagramPickStoredParts(stored, new Map());
  const wm = ((out.layers || [])[0] || {}).watermark;
  const after = wm ? ('text=' + wm.text + ',rotate=' + wm.rotate + ',opacity=' + wm.opacity) : 'undefined';
  checks.push({ name: '层 watermark', before: 'undefined', after: after,
    expect: 'text=草稿,rotate=-30,opacity=0.2', fail: !wm || wm.text !== '草稿' });
}
/* ④ straight 路由 */
{
  const after = routeOf({ route: 'straight' });
  const before = 'orthogonal';                                 // 旧：白名单没 straight ⇒ 一律 orthogonal
  const curve = routeOf({ route: 'curve' });
  checks.push({ name: "route: 'straight'", before: before, after: after,
    expect: 'straight', fail: after !== 'straight' || curve !== 'curve' });
}

/* ---------------- 输出 ---------------- */
const results = checks.map((c) => {
  const pass = !c.fail && c.after === c.expect;
  return { name: c.name, pass: pass, before: c.before, after: c.after, expect: c.expect };
});
const ok = results.every((r) => r.pass);

if (process.argv.indexOf('--json') >= 0) {
  process.stdout.write(JSON.stringify({ ok: ok, results: results }, null, 2) + '\n');
} else {
  results.forEach((r) => {
    console.log((r.pass ? 'PASS' : 'FAIL') + '  ' + r.name
      + '  ｜修前 ' + r.before + ' → 修后 ' + r.after
      + (r.pass ? '' : '  ｜实际 ' + r.after + '，期望 ' + r.expect));
  });
  console.log(ok ? '全部通过（4/4）' : '有失败（' + results.filter((r) => !r.pass).length + '/4）');
}
process.exit(ok ? 0 : 1);
