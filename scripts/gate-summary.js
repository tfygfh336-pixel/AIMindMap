/* scripts/gate-summary.js — 门禁总闸（卡 tmw5f487e）
 * ------------------------------------------------------------
 * 为什么要有它（真实观察，不是假想）：2026-11-07 同一时刻
 *   `red-direction` 报 **79 条断言失败 / 18 个红文件**，
 *   而 `truncation-guard` / `criteria-admission` / `release-blockers` **全 rc=0 报绿**。
 * 七个门禁各看各的、互不汇总 ⇒ 串联 `&&` 一路跑到底，谁都不"停"，最后没人说得出一句话结论。
 *
 * 本文件只做两件事（**不改任何门禁的判定**）：
 *   ① 按表串行跑各门禁，记 rc / 耗时 / 它自己报的失败数；
 *   ② 给一行总结论：**任一门禁红 ⇒ 总红**。禁止"其它都绿所以算通过"。
 *
 * 用法：
 *   node scripts/gate-summary.js                 # 跑全部（≈6 min）
 *   node scripts/gate-summary.js --fast          # 只跑必跑档（≈7 s）
 *   node scripts/gate-summary.js --only truncation-guard,write-outlet-blind
 *   node scripts/gate-summary.js --json [out.json]
 * 退出码：0 = 全绿；1 = 至少一门红；2 = 用法错误。
 */
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

/** 门禁表：`red` = 在输出里找"它自己报的失败数"（rc 可能仍是 0，比如 red-direction）。 */
const GATES = [
  { id: 'truncation-guard', tier: 'fast', cmd: process.execPath, args: ['scripts/truncation-guard.js'], why: '每次提交都该跑：源码被截断是最贵的事故' },
  { id: 'sync-guard', tier: 'batch', cmd: process.execPath, args: ['node_modules/vitest/vitest.mjs', 'run', 'tests/sync-guard.test.js'], why: '复制/同步前置体检；22s，收口前跑一次' },
  { id: 'criteria-admission', tier: 'slow', cmd: process.execPath, args: ['scripts/criteria-audit.js'], why: '41 条逐条 perturb；190s ⇒ 发版前/nightly' },
  { id: 'release-blockers', tier: 'fast', cmd: process.execPath, args: ['scripts/release-blockers.js'], why: '「能不能发」汇总；1.6s' },
  { id: 'red-direction', tier: 'slow', cmd: process.execPath, args: ['scripts/red-direction.js'], why: '全量跑测试集；140s ⇒ nightly', red: /断言失败\s*(\d+)/ },
  { id: 'test-changed', tier: 'fast', cmd: process.execPath, args: ['scripts/test-changed.js', '--since', '1440'], why: '改动 → 该跑哪些测试；2s' },
  { id: 'write-outlet-blind', tier: 'fast', cmd: process.execPath, args: ['scripts/write-outlet-blind.js'], why: '写盘盲区册；1.4s' }
];

/** 纯函数：给一堆结果 ⇒ 一行结论。**任何一条红就是红**，不搞加权、不搞"多数绿"。 */
function summarize(results) {
  const red = results.filter((r) => !r.ok);
  return {
    ok: red.length === 0,
    total: results.length,
    redCount: red.length,
    line: red.length === 0
      ? '✓ 全绿（' + results.length + ' 门禁，总 ' + Math.round(results.reduce((a, r) => a + r.ms, 0) / 100) / 10 + 's）'
      : '✗ 总红：' + red.length + '/' + results.length + ' 门禁红 —— ' + red.map((r) => r.id).join('、')
        + '（**不因其它门禁绿而通过**）',
    results: results
  };
}

function runGate(g) {
  const t0 = Date.now();
  const r = spawnSync(g.cmd, g.args, { cwd: ROOT, encoding: 'utf8', timeout: 900000 });
  const ms = Date.now() - t0;
  const out = String(r.stdout || '') + String(r.stderr || '');
  const rc = (typeof r.status === 'number') ? r.status : 124;
  let failCount = 0;
  if (g.red) {
    const m = g.red.exec(out);
    if (m) failCount = Number(m[1]) || 0;
  }
  const ok = rc === 0 && failCount === 0;
  return { id: g.id, tier: g.tier, rc: rc, ms: ms, failCount: failCount, ok: ok,
    tail: out.trim().split('\n').slice(-1)[0].slice(0, 120) };
}

function main() {
  const argv = process.argv.slice(2);
  const jsonIdx = argv.indexOf('--json');
  const jsonOut = jsonIdx >= 0 ? (argv[jsonIdx + 1] && argv[jsonIdx + 1].indexOf('--') !== 0 ? argv[jsonIdx + 1] : null) : null;
  const onlyIdx = argv.indexOf('--only');
  const only = onlyIdx >= 0 ? String(argv[onlyIdx + 1] || '').split(',').map((s) => s.trim()).filter(Boolean) : null;
  const fast = argv.includes('--fast');

  let list = GATES.slice();
  if (only) list = list.filter((g) => only.includes(g.id));
  else if (fast) list = list.filter((g) => g.tier === 'fast');
  if (!list.length) { console.error('没有匹配的门禁'); process.exit(2); }

  const results = [];
  for (const g of list) {
    process.stderr.write('… ' + g.id + ' ');
    const r = runGate(g);
    process.stderr.write((r.ok ? '✓' : '✗') + ' ' + (r.ms / 1000).toFixed(1) + 's\n');
    results.push(r);
  }
  const sum = summarize(results);

  if (jsonOut) {
    try { fs.mkdirSync(path.dirname(path.resolve(ROOT, jsonOut)), { recursive: true }); fs.writeFileSync(path.resolve(ROOT, jsonOut), JSON.stringify(sum, null, 2), 'utf8'); }
    catch (e) { /* 写不进去不影响结论 */ }
  }
  if (argv.includes('--json')) {
    process.stdout.write(JSON.stringify(sum, null, 2) + '\n');
  } else {
    console.log('== 门禁总闸 ==');
    console.log(sum.line);
    console.log('');
    console.log('| 门禁 | 档 | rc | 耗时 | 自报失败数 | 结论 |');
    console.log('|---|---|---|---|---|---|');
    results.forEach((r) => {
      console.log('| ' + r.id + ' | ' + r.tier + ' | ' + r.rc + ' | ' + (r.ms / 1000).toFixed(1) + 's | '
        + (r.failCount || '-') + ' | ' + (r.ok ? '绿' : '**红**') + ' |');
    });
    console.log('');
    console.log('（任一门禁红 ⇒ 总红；本工具**不改**任何门禁的判定，只做汇总）');
  }
  process.exit(sum.ok ? 0 : 1);
}

module.exports = { summarize, GATES, runGate };
if (require.main === module) main();
