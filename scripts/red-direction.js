#!/usr/bin/env node
/**
 * scripts/red-direction.js —— **红的方向**机器台账（卡 tmw5a57fv / tmw5atoqq 二次校正）
 *
 * 单位分列（不许相减）：
 *   failedAssertions = 断言失败条数（Σ perFile[].n）
 *   redFiles         = 有断言失败的文件数
 *   newRedFiles / fixedFiles = **文件**增删（与 failedAssertions 不同单位）
 *
 * 自洽检查：failedAssertions 必须 == Σ perFile[].n，不等 ⇒ exit 1（不许写不自洽的账）
 *
 * 用法：
 *   node scripts/red-direction.js                     # 真跑一次 vitest
 *   node scripts/red-direction.js --from <vitest.json> # 读现成 json（快）
 *   node scripts/red-direction.js --selfcheck         # 自检档：账里标 selfCheck:true，且**不计入** failedAssertions
 *   node scripts/red-direction.js --no-append         # 只看不记
 *
 * 台账：.review/red-ledger.jsonl
 *   {ts, baseline, failedAssertions, passed, redFiles, perFile:[{f,n}], newRedFiles, fixedFiles, selfCheck, churn:{changedFiles, windowMs}}
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const LEDGER = path.join(ROOT, '.review', 'red-ledger.jsonl');
const PROBE = 'tests/zz-red-probe.test.js';
const args = process.argv.slice(2);
const fromIdx = args.indexOf('--from');
const FROM = fromIdx >= 0 ? args[fromIdx + 1] : null;
const SELFCHECK = args.includes('--selfcheck');
const NO_APPEND = args.includes('--no-append');

function runVitest() {
  const out = path.join(ROOT, '.mm-runtime', 'vitest-red-' + process.pid + '.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  spawnSync(process.execPath, [path.join(ROOT, 'node_modules', 'vitest', 'vitest.mjs'), 'run',
    '--pool=threads', '--reporter=json', '--outputFile=' + out], { cwd: ROOT, encoding: 'utf8', timeout: 900000 });
  if (!fs.existsSync(out)) throw new Error('vitest 没产出 json');
  return out;
}

function parse(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const perFile = [];
  let passed = 0;
  for (const f of j.testResults || []) {
    const rel = path.relative(ROOT, f.name || '').replace(/\\/g, '/');
    const bad = (f.assertionResults || []).filter((a) => a.status === 'failed').length;
    passed += (f.assertionResults || []).filter((a) => a.status === 'passed').length;
    if (bad > 0) {
      const titles = (f.assertionResults || []).filter((a) => a.status === 'failed').map((a) => (a.fullName || a.title || '').trim());
      perFile.push({ f: rel, n: bad, sample: titles.slice(0, 2) });
    }
  }
  /* 自检探针：不计入断言数，单独标 selfCheck */
  const probeRows = perFile.filter((x) => x.f === PROBE);
  const real = perFile.filter((x) => x.f !== PROBE);
  const failedAssertions = real.reduce((s, x) => s + x.n, 0);
  const redFiles = real.map((x) => x.f).sort();
  return { failedAssertions, passed, redFiles, perFile: real.sort((a, b) => a.f.localeCompare(b.f)), probe: probeRows };
}

function lastEntry() {
  if (!fs.existsSync(LEDGER)) return null;
  const lines = fs.readFileSync(LEDGER, 'utf8').trim().split('\n').filter(Boolean);
  if (!lines.length) return null;
  try { return JSON.parse(lines[lines.length - 1]); } catch { return null; }
}

/* 窗口内 mtime 变过的文件（只扫 tests/ 与 src/、renderer/、scripts/，够用且快） */
function churn(sinceTs) {
  const since = sinceTs ? Date.parse(sinceTs) : 0;
  const changed = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.git') walk(p); continue; }
      const st = fs.statSync(p);
      if (since && st.mtimeMs > since) changed.push({ f: path.relative(ROOT, p).replace(/\\/g, '/'), at: new Date(st.mtimeMs).toISOString() });
    }
  };
  ['tests', 'src', 'renderer', 'scripts'].forEach((d) => walk(path.join(ROOT, d)));
  changed.sort((a, b) => a.at.localeCompare(b.at));
  return changed;
}

function main() {
  const file = FROM || runVitest();
  const cur = parse(file);
  const prev = lastEntry();
  const prevRed = new Set((prev && prev.redFiles) || []);
  const curRed = new Set(cur.redFiles);
  const baseline = prev ? 'prev' : 'none';
  const newRedFiles = prev ? cur.redFiles.filter((f) => !prevRed.has(f)) : [];   /* 无基线时不把全量当新增 */
  const fixedFiles = prev ? [...prevRed].filter((f) => !curRed.has(f)) : [];

  /* 行内自洽 */
  const sum = cur.perFile.reduce((s, x) => s + x.n, 0);
  const ok = sum === cur.failedAssertions;

  const row = {
    ts: new Date().toISOString(),
    baseline,
    failedAssertions: cur.failedAssertions,
    passed: cur.passed,
    redFiles: cur.redFiles,
    perFile: cur.perFile,
    newRedFiles,
    fixedFiles,
    selfCheck: SELFCHECK || cur.probe.length > 0,
    churn: { windowMs: prev ? Date.parse(new Date().toISOString()) - Date.parse(prev.ts) : 0, changedFiles: churn(prev && prev.ts) }
  };

  if (!ok) {
    console.error('自洽检查失败：failedAssertions(' + cur.failedAssertions + ') != Σ perFile.n(' + sum + ') ⇒ 不写账，exit 1');
    process.exit(1);
  }
  if (row.selfCheck && !SELFCHECK) console.error('[注意] 检测到自检探针 ' + PROBE + '，本行记为 selfCheck:true（其断言数已排除）');

  const d = prev ? cur.failedAssertions - prev.failedAssertions : 0;
  const arrow = d < 0 ? '↓' + Math.abs(d) : d > 0 ? '↑' + d : '持平';
  const human = '断言失败 ' + cur.failedAssertions + (prev ? ' (上次 ' + prev.failedAssertions + ', ' + arrow + ')' : '（基线 none）')
    + '｜红文件 ' + cur.redFiles.length
    + '｜新增红文件：' + (newRedFiles.length ? newRedFiles.slice(0, 3).join(',') : '无')
    + '｜新变绿文件：' + (fixedFiles.length ? fixedFiles.slice(0, 3).join(',') : '无')
    + '｜窗口内改动 ' + row.churn.changedFiles.length + ' 个文件'
    + (row.selfCheck ? '｜⚠️ selfCheck' : '');

  if (!NO_APPEND) {
    fs.mkdirSync(path.dirname(LEDGER), { recursive: true });
    fs.appendFileSync(LEDGER, JSON.stringify(row) + '\n');
  }
  console.log(human);
  if (row.churn.changedFiles.length) {
    console.log('窗口内被改的文件（前 6）：' + row.churn.changedFiles.slice(0, 6).map((x) => x.f + '@' + x.at.slice(11, 16)).join(' , '));
  }
}

try { main(); } catch (e) { console.error('red-direction 失败：' + e.message); process.exit(2); }
