#!/usr/bin/env node
/* ============================================================
 * scripts/time-review.js —— 「按时间回顾：这段时间新增/改动了什么」（只读）
 * ------------------------------------------------------------
 * 数据全来自既有 `timeline`（变更日志 `.changes.jsonl`），**不另算一份时间轴**。
 * 两条轴**不可相减**，所以两个数分开报：
 *   · 改动 = `touched`（这个节点**最后一次被写**落在窗口内）
 *   · 新增 = `created`（这个节点**第一次出现**落在窗口内）
 *
 * 为什么必须传 `--now`：不固定"现在"，同一个窗口两次跑会得到不同结果
 * （时间窗是相对墙钟算的）⇒ 自检那条"两次完全一致"就永远做不到。
 *
 * 「一句话它是什么」用的是**节点自己正文的首句**（去标签后截 40 字），
 * 不是我们概括出来的 —— 查得到才写，查不到就写"（没有正文）"。
 *
 * 用法：
 *   node scripts/time-review.js --days=7  --now=2026-11-07T21:30:00+08:00
 *   node scripts/time-review.js --days=14 --now=... [--per-project=3] [--json]
 *
 * 退出码：0 = 正常 · 2 = 参数不合法（缺 --now / 缺 --days）
 * ============================================================ */
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const get = (k) => {
  const hit = argv.find((a) => a.startsWith('--' + k + '='));
  return hit ? hit.slice(k.length + 3) : null;
};
const AS_JSON = argv.includes('--json');
const DAYS = Number(get('days'));
const NOW = get('now');
const PER = Number(get('per-project') || 3);

if (!Number.isInteger(DAYS) || DAYS <= 0) {
  console.error('用法：node scripts/time-review.js --days=<正整数> --now=<ISO> [--per-project=3] [--json]');
  console.error('  ⚠️ --now 必填：不固定"现在"，同一窗口两次跑结果会不同（自检就没法做）');
  process.exit(2);
}
if (!NOW) {
  console.error('缺 --now（ISO 时间）。例：--now=2026-11-07T21:30:00+08:00');
  process.exit(2);
}

const run = (extra) => JSON.parse(execFileSync('node',
  [path.join(ROOT, 'cli', 'mm-cli.js'), 'timeline', '--since', DAYS + 'd', '--now', NOW, '--limit', '0', '--json'].concat(extra),
  { encoding: 'utf8', cwd: ROOT, maxBuffer: 128 * 1024 * 1024 }));

const touched = run([]);
const created = run(['--created']);

/* 每个项目取最近被写的 N 个节点；组内按时间降序（与 timeline 同序），项目按条数降序、同数按名字 */
const byProject = new Map();
for (const r of touched.rows) {
  if (!byProject.has(r.project)) byProject.set(r.project, []);
  byProject.get(r.project).push(r);
}
const projects = [...byProject.entries()]
  .sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1));

const oneLine = (topic) => String(topic || '').replace(/\s+/g, ' ').trim().slice(0, 40);

if (AS_JSON) {
  console.log(JSON.stringify({
    days: DAYS, now: NOW,
    touched: touched.rows.length, created: created.rows.length,
    projects: byProject.size,
    perProject: projects.map(([p, rows]) => ({
      project: p, touched: rows.length,
      nodes: rows.slice(0, PER).map((r) => ({ id: r.nodeId, topic: oneLine(r.topic), at: r.at, basis: r.atSource }))
    }))
  }, null, 1));
  process.exit(0);
}

const lines = [];
lines.push('时间回顾 · 最近 ' + DAYS + ' 天（基准时刻 ' + NOW + '）');
lines.push('改动（最后一次被写落在窗口内）：' + touched.rows.length + ' 个节点'
  + ' ｜ 新增（第一次出现在窗口内）：' + created.rows.length + ' 个节点'
  + ' ｜ 涉及项目：' + byProject.size + ' 个');
lines.push('（两条轴不同源，**不可相减**：改动看"最后被写"，新增看"第一次出现"）');
lines.push('');
for (const [p, rows] of projects) {
  lines.push('【' + p + '】改动 ' + rows.length + ' 个');
  for (const r of rows.slice(0, PER)) {
    lines.push('  · ' + (r.at ? String(r.at).slice(0, 16).replace('T', ' ') : '时间未知')
      + ' ｜ ' + oneLine(r.topic));
  }
  if (rows.length > PER) lines.push('  …（本组另有 ' + (rows.length - PER) + ' 个未列）');
}
console.log(lines.join('\n'));
