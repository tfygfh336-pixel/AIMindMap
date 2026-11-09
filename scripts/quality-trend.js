#!/usr/bin/env node
/**
 * scripts/quality-trend.js —— **质量趋势与退化预警**
 *
 * 把已有的复核/验收产物（`.review/**` 里的表）变成一条命令能看的趋势 + 阈值告警。
 * 五个指标（分子/分母都写在输出里，不藏口径）：
 *
 *   1. 通过率          = ✅ / (✅ + ❌)                        —— "能判的里面过几成"
 *   2. 假绿率          = 无证据 / 该批抽样                      —— note 空或只有"直接标记完成"
 *   3. 读数不可达率    = ⏳ / 总抽样                            —— 需要真帧/新会话/模型才能判的
 *   4. 不一致率        = (原判过宽 + 过严) / 可判                —— 复核批专用
 *   5. 退回后重交成功率 = 被退回后**后来的表里改判通过** / 被退回总数 —— 跨表追踪
 *
 * 用法：
 *   node scripts/quality-trend.js            # 表格 + 告警 + 结论
 *   node scripts/quality-trend.js --json     # 机器可读
 *   node scripts/quality-trend.js --strict   # 有 🔴 时 exit 1（默认总是 0，只报告）
 *
 * 设计约束（照《读数必须可达》）：
 *   · 表不存在 / 解析不到行 ⇒ 该批记 "数据不足"，**不崩、不静默当 0**；
 *   · 指标缺一个就少一行，绝不拿"没数据"冒充"没退化"。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const REVIEW = path.join(ROOT, '.review');

/** 表清单：文件 → 批次名（顺序 = 时间顺序） */
const TABLES = [
  { f: '.review/20261106-待验证清账/复核表.md', name: '复核批1(pm)' },
  { f: '.review/20261106-待验证清账/复核表-2.md', name: '复核批2' },
  { f: '.review/20261106-待验证清账/复核表-3.md', name: '复核批3' },
  { f: '.review/20261106-待验证清账/复核表-4.md', name: '复核批4' },
  { f: '.review/20261106-待验证清账/复核表-5.md', name: '复核批5(假绿)' },
  { f: '.review/20261106-待验证清账/复核表-6.md', name: '复核批6' },
  { f: '.review/20261106-待验证清账/验收表-滚动-20261106-2205.md', name: '滚动验收#1' },
  { f: '.review/20261106-待验证清账/验收表-滚动-20261106-2208.md', name: '滚动验收#2' },
  { f: '.review/20261106-读数可达复核/复核.md', name: '读数可达复核' },
  { f: '.review/20261106-假绿追证/清单.md', name: '假绿追证(22张)' }
];

const THRESHOLDS = {
  passRate: { dir: 'low', warn: 0.70, bad: 0.60, label: '通过率' },
  fakeRate: { dir: 'high', warn: 0.05, bad: 0.10, label: '假绿率' },
  unreachRate: { dir: 'high', warn: 0.10, bad: 0.15, label: '读数不可达率' },
  mismatchRate: { dir: 'high', warn: 0.08, bad: 0.12, label: '不一致率' },
  resubmitRate: { dir: 'low', warn: 0.50, bad: 0.30, label: '退回后重交成功率' }
};

function readTable(rel) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) return null;
  const text = fs.readFileSync(p, 'utf8');
  const rows = text.split('\n').filter((l) => /^\|\s*\d+\s*\|/.test(l));
  return { text, rows, file: p };
}

function rowVerdict(line) {
  if (/✅/.test(line)) return 'pass';
  if (/❌/.test(line)) return 'ret';
  if (/⏳/.test(line)) return 'undec';
  if (/⚠️/.test(line)) return 'mismatch';
  return 'other';
}

function analyze() {
  const batches = [];
  const returned = [];      // { id, at }
  const passesLater = new Map();   // id -> [表序号,…]

  TABLES.forEach((t, idx) => {
    const tab = readTable(t.f);
    if (!tab || !tab.rows.length) {
      batches.push({ name: t.name, rows: 0, missing: true });
      return;
    }
    const c = { pass: 0, ret: 0, undec: 0, mismatch: 0, other: 0 };
    tab.rows.forEach((l) => { c[rowVerdict(l)]++; });
    const total = tab.rows.length;
    const decidable = c.pass + c.ret + c.mismatch;
    const ids = tab.rows.map((l) => (l.match(/tmw[0-9a-z]{6,}/) || [])[0]).filter(Boolean);
    tab.rows.forEach((l, i) => {
      const v = rowVerdict(l);
      if (v === 'ret' || v === 'mismatch') returned.push({ id: ids[i], at: idx, kind: v });
      if (v === 'pass' && ids[i]) { if (!passesLater.has(ids[i])) passesLater.set(ids[i], []); passesLater.get(ids[i]).push(idx); }
    });
    batches.push({
      name: t.name,
      rows: total,
      pass: c.pass, ret: c.ret, undec: c.undec, mismatch: c.mismatch,
      passRate: decidable ? c.pass / decidable : null,
      unreachRate: total ? c.undec / total : null,
      mismatchRate: decidable ? c.mismatch / decidable : null,
      fakeRate: null
    });
  });

  /* 假绿率：批 5 用"无证据 / 抽样"；追证那张用"1 - 真做了率" */
  const b5 = batches.find((b) => b.name.indexOf('复核批5') === 0);
  if (b5 && b5.rows) b5.fakeRate = b5.ret / b5.rows;
  const chase = batches.find((b) => b.name.indexOf('假绿追证') === 0);
  if (chase) {
    const tab = readTable('.review/20261106-假绿追证/清单.md');
    const real = (tab.text.match(/真做了/g) || []).length;
    const rows = tab.rows.length;
    if (rows) chase.fakeRate = Math.max(0, 1 - real / rows);
  }

  /* 退回后重交成功率：被退回的卡，在后来的表里出现 ✅ */
  const later = returned.filter((r) => r.id && (passesLater.get(r.id) || []).some((i) => i > r.at));
  const resubmitRate = returned.length ? later.length / returned.length : null;

  return { batches, resubmitRate, returnedCount: returned.length, resubmitted: later.length };
}

function grade(metric, value) {
  const th = THRESHOLDS[metric];
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  if (th.dir === 'high') {
    if (value > th.bad) return '🔴';
    if (value > th.warn) return '⚠️';
    return '✅';
  }
  if (value < th.bad) return '🔴';
  if (value < th.warn) return '⚠️';
  return '✅';
}

const fmt = (v) => (v === null || v === undefined ? '数据不足' : (v * 100).toFixed(1) + '%');

function main() {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const strict = args.includes('--strict');
  const r = analyze();

  const lines = [];
  lines.push('== 质量趋势 ==（' + new Date().toISOString() + '）');
  lines.push('');
  lines.push('| 批次 | 抽样 | 通过率(✅/(✅+❌+⚠️)) | 假绿率 | 不可达率(⏳/总) | 不一致率 |');
  lines.push('|---|---|---|---|---|---|');
  let alerts = 0;
  r.batches.forEach((b) => {
    if (b.missing) { lines.push('| ' + b.name + ' | — | 数据不足 | 数据不足 | 数据不足 | 数据不足 |'); return; }
    const cells = [b.passRate, b.fakeRate, b.unreachRate, b.mismatchRate].map((v, i) => {
      const key = ['passRate', 'fakeRate', 'unreachRate', 'mismatchRate'][i];
      const g = grade(key, v);
      if (g === '🔴') alerts++;
      return fmt(v) + (g === '—' ? '' : ' ' + g);
    });
    lines.push('| ' + b.name + ' | ' + b.rows + ' | ' + cells.join(' | ') + ' |');
  });
  lines.push('');
  lines.push('退回后重交成功率：' + fmt(r.resubmitRate) + ' ' + grade('resubmitRate', r.resubmitRate) +
    '（被退回 ' + r.returnedCount + ' 张，后来改判通过 ' + r.resubmitted + ' 张）');
  lines.push('');
  lines.push('阈值：通过率 <70%⚠️/<60%🔴 · 假绿率 >5%⚠️/>10%🔴 · 不可达率 >10%⚠️/>15%🔴 · 不一致率 >8%⚠️/>12%🔴 · 重交成功率 <50%⚠️/<30%🔴');

  if (json) {
    console.log(JSON.stringify({ at: new Date().toISOString(), batches: r.batches, resubmitRate: r.resubmitRate, alerts, thresholds: THRESHOLDS }, null, 2));
  } else {
    console.log(lines.join('\n'));
  }
  if (strict && alerts > 0) process.exit(1);
}

main();
