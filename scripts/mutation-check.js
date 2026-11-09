#!/usr/bin/env node
/* ============================================================
 * scripts/mutation-check.js —— 变异体检的**可复跑入口**（2026-11-06）
 * ------------------------------------------------------------
 * 图谱条目 `mutation-check`（"给检查本身加自动检查"）的落地：把 `scripts/mutate-gates.js`
 * 里已有的变异体接成**一条命令**，默认覆盖 3 个门禁（G9 / S2 / V1）。
 *
 * 为什么不直接在文档里写命令行：命令行会长（`--only=a,b,c` 要背三个 id）、id 拼错**不会有任何提示**
 * （`--only` 收了但一个都没匹配到 ⇒ 0 个变异体、退出码 0 ⇒ 看起来"通过"）。本入口做两件事：
 *   ① id 拼错 **响亮报错**（对着 `mutate-gates.js` 导出的 `GATES` 校验，不维护第二份名单）；
 *   ② 打一行**汇总读数**（变异体 / 拦下 / 漏过 / 假红 / 未测），让"跑没跑、跑了几条"一眼可见。
 *
 * 用法：
 *   node scripts/mutation-check.js                      # 默认三门禁（G9 + S2 + V1）
 *   node scripts/mutation-check.js --list               # 只看默认覆盖了哪几个门禁
 *   node scripts/mutation-check.js --all                # 全部在册门禁（GATES 里那几条）
 *   node scripts/mutation-check.js --only=rules-consistency   # 只跑一条
 *   node scripts/mutation-check.js --json               # 透传 JSON（给机器读）
 *   node scripts/mutation-check.js --strict             # 有"漏过/静默"时退出码非 0
 * ============================================================ */
'use strict';

const { spawnSync } = require('child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const { GATES } = require('./mutate-gates.js');

/** 默认覆盖：**至少三门禁**（图谱条目 mutation-check 的验收要求）。按"最常用 + 最便宜"挑。 */
const DEFAULT_IDS = ['rules-consistency', 'collateral-check', 'visibility-judge'];

const args = process.argv.slice(2);
const has = (k) => args.some((a) => a === k || a.startsWith(k + '='));
const val = (k) => {
  const a = args.find((x) => x.startsWith(k + '='));
  return a ? a.slice(k.length + 1) : '';
};

const allIds = GATES.map((g) => g.id);
const codeOf = (id) => {
  const g = GATES.filter((x) => x.id === id)[0];
  return g ? g.code : '?';
};

let ids = DEFAULT_IDS.slice();
if (has('--all')) ids = allIds.slice();
if (has('--only')) {
  ids = val('--only').split(',').map((x) => x.trim()).filter(Boolean);
  if (!ids.length) {
    console.error('✗ --only 是空的 ⇒ 不猜，直接拒绝（空名单跑出来"0 个变异体、退出码 0"会被读成通过）');
    process.exit(2);
  }
}

/* ① id 拼错必须响亮：对着 GATES 校验（名单只有一处，不抄第二份） */
const unknown = ids.filter((id) => allIds.indexOf(id) < 0);
if (unknown.length) {
  console.error('✗ 未知门禁 id：' + unknown.join('、'));
  console.error('  在册的只有：' + allIds.map((id) => id + '(' + codeOf(id) + ')').join(' / '));
  process.exit(2);
}

if (has('--list')) {
  console.log('本入口默认覆盖 ' + ids.length + ' 个门禁：');
  ids.forEach((id) => console.log('  · ' + id + '（' + codeOf(id) + '）'));
  console.log('（在册全部：' + allIds.map((id) => codeOf(id)).join(' / ') + '）');
  process.exit(0);
}

console.log('[mutation-check] 覆盖 ' + ids.length + ' 个门禁：'
  + ids.map((id) => codeOf(id)).join(' / ') + '（' + ids.join(',') + '）');

const passThrough = ['--only=' + ids.join(',')];
if (has('--json')) passThrough.push('--json');
if (has('--strict')) passThrough.push('--strict');
if (has('--keep')) passThrough.push('--keep');

/* ② 真跑：子进程跑 mutate-gates（它自己在 %TEMP% 建只读镜像，真仓不动） */
const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'mutate-gates.js')].concat(passThrough), {
  cwd: ROOT,
  stdio: 'inherit'
});

const code = (r.status === null) ? 1 : r.status;
if (code !== 0) {
  console.error('[mutation-check] ✗ mutate-gates 退出码 ' + code
    + '（--strict 下"漏过/静默"会非 0；不带 --strict 时它只报告）');
  process.exit(code);
}
console.log('[mutation-check] ✓ 跑完（退出码 0）。判据：每个门禁"注入后必红（exit 1，基线 0）"、'
  + '无害对照"读数逐字不变"、负对照"如实报没拦下"。');
process.exit(0);
