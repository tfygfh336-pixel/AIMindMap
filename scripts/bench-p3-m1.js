#!/usr/bin/env node
/**
 * scripts/bench-p3-m1.js — P3·M1 检索尺子：20 条"该找到的"用例 × 三档（字面 / 扩召回 / 语义）
 * 产出：每档的 命中@10 / 命中@不限 / 平均耗时 + 逐条明细。**读数工具**，不挂 verify。
 *
 * 用例集：`tests/fixtures/p3-m1-cases.json`（20 条：query + 目标 nodeId；12 条术语、8 条换说法/冷门）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const main = require('../cli/main.js');

const ROOT = path.resolve(__dirname, '..');
const CASES = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'p3-m1-cases.json'), 'utf8'));
const T = () => Number(process.hrtime.bigint()) / 1e6;

const MODES = [
  { id: 'literal', args: [] },
  { id: 'expand', args: ['--expand-query'] },
  { id: 'semantic', args: ['--mode', 'semantic', '--recall', 'semantic'] }
];

function runCase(c, mode) {
  const t0 = T();
  const r = main.invokeSync(['search', c.q, '--json', '--no-heat', '--limit', '10'].concat(mode.args));
  const ms = T() - t0;
  if (r.code !== 0) return { ok: false, ms, err: String(r.stderr || '').slice(0, 80) };
  const j = JSON.parse(r.stdout);
  const hits = j.hits || [];
  const rank = hits.findIndex((h) => h.nodeId === c.target) + 1;
  return { ok: true, ms, hit: rank > 0, rank, total: hits.length };
}

const rows = [];
CASES.cases.forEach((c) => {
  const one = { q: c.q, target: c.target };
  MODES.forEach((m) => { one[m.id] = runCase(c, m); });
  rows.push(one);
});

const summary = {};
MODES.forEach((m) => {
  const ok = rows.map((r) => r[m.id]).filter((x) => x && x.ok);
  const hits = ok.filter((x) => x.hit).length;
  summary[m.id] = {
    hit10: hits, rate: +(100 * hits / rows.length).toFixed(1),
    avgMs: Math.round(ok.reduce((a, x) => a + x.ms, 0) / Math.max(1, ok.length))
  };
});

if (process.argv.indexOf('--json') >= 0) {
  process.stdout.write(JSON.stringify({ summary, rows }, null, 2) + '\n');
} else {
  console.log('P3·M1 检索尺子（20 条该找到的用例，命中@10）');
  MODES.forEach((m) => {
    const s = summary[m.id];
    console.log('  ' + m.id.padEnd(9) + ' 命中 ' + (s.hit10 + '/' + rows.length) + ' (' + s.rate + '%)  平均 ' + s.avgMs + 'ms');
  });
  const misses = rows.filter((r) => !r.semantic.hit).map((r) => r.q);
  if (misses.length) console.log('  语义档未命中：' + misses.join(' / '));
}
