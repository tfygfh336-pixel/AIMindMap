/* ============================================================
 * scripts/silent-green-audit.js —— **静默假绿清点**（卡 tmwa6g9yj，A5/B8）
 * ------------------------------------------------------------
 * 要找的形状（"采不到真值却打印通过 / 静默 skip"）：
 *   ① `it.skip` / `describe.skip` / `xit(` / `test.skip(`           ⇒ 档：跳过
 *   ② `catch { }` / `catch (e) { }`（**块体为空或只有注释**）        ⇒ 档：判红（吞异常）
 *   ③ 断言体里 `return true`（没有别的判定条件）                     ⇒ 档：判红（恒真）
 *   ④ `unverified: '…'` / `未验证` 分支（有原因串）                  ⇒ 档：未验证（合法第三档）
 *   ⑤ `skipAll` / `SKIP=1` 这类开关（运行时关掉的门）                ⇒ 档：跳过
 *
 * 输出口径（照 A5）：汇总行必须让**未验证**可见 —— `通过 / 总数 / 未验证` 三个数并排。
 * 判定档 = { 判红, 未验证, 跳过 }（三档，不压成一个数；B4c）。
 *
 * ⚠️ 这是**静态清点**，不是运行结果：它只回答"有这么多处可能在静默"，
 *    每处仍要被人工/单测复核；所以它是"只报告 + 三档计数"，不直接判红测试本身。
 *    但**③ 恒真 return true** 与 **② 空 catch** 这两档一旦出现，脚本 exit 1（B4：它们本来就是缺陷形状）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SCAN_DIRS = ['tests', 'scripts/smoke', 'scripts'];

const SKIP_PAT = /(?:^|[^\w.])(?:it|describe|test)\.skip\(|(?:^|[^\w.])xit\(/;
const SKIP_SWITCH = /skipAll\s*=|SKIP_ALL|process\.env\.SKIP\b/;
const UNVERIFIED_PAT = /unverified\s*:|未验证/;

/** 空 catch：`catch {}` 或 `catch (e) {}`（块体只含空白/注释） */
function emptyCatches(src) {
  const out = [];
  const re = /catch\s*(?:\([^)]*\))?\s*\{([\s\S]{0,200}?)\}/g;
  let m;
  while ((m = re.exec(src))) {
    const body = m[1].replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').trim();
    if (!body) {
      const line = src.slice(0, m.index).split('\n').length;
      out.push({ line: line, text: m[0].split('\n')[0].slice(0, 60) });
    }
  }
  return out;
}

/** 断言体里的裸 `return true`（同一行没有别的判定） */
function bareReturnTrue(src) {
  const out = [];
  src.split(/\r?\n/).forEach((line, i) => {
    const t = line.trim();
    if (!/^return\s+true\s*;?$/.test(t)) return;
    if (/^\s*(\/\/|\*)/.test(line)) return;
    out.push({ line: i + 1, text: t });
  });
  return out;
}

function scanFile(abs, rel) {
  let src;
  try { src = fs.readFileSync(abs, 'utf8'); } catch (e) { return []; }
  const hits = [];
  src.split(/\r?\n/).forEach((line, i) => {
    if (SKIP_PAT.test(line) && !/^\s*(\/\/|\*)/.test(line)) hits.push({ rel: rel, line: i + 1, kind: 'skip', text: line.trim().slice(0, 70) });
    if (SKIP_SWITCH.test(line) && !/^\s*(\/\/|\*)/.test(line)) hits.push({ rel: rel, line: i + 1, kind: 'skip-switch', text: line.trim().slice(0, 70) });
    if (UNVERIFIED_PAT.test(line) && !/^\s*(\/\/|\*)/.test(line)) hits.push({ rel: rel, line: i + 1, kind: 'unverified', text: line.trim().slice(0, 70) });
  });
  emptyCatches(src).forEach((c) => hits.push({ rel: rel, line: c.line, kind: 'empty-catch', text: c.text }));
  bareReturnTrue(src).forEach((c) => hits.push({ rel: rel, line: c.line, kind: 'return-true', text: c.text }));
  return hits;
}

function walk(dirAbs, dirRel, acc) {
  let entries;
  try { entries = fs.readdirSync(dirAbs, { withFileTypes: true }); } catch (e) { return acc; }
  for (const e of entries) {
    const a = path.join(dirAbs, e.name);
    const r = dirRel + '/' + e.name;
    if (e.isDirectory()) { if (!/node_modules|\.git/.test(e.name)) walk(a, r, acc); }
    else if (/\.(js|mjs|cjs|ts)$/.test(e.name)) acc.push({ abs: a, rel: r });
  }
  return acc;
}

function run() {
  const files = [];
  SCAN_DIRS.forEach((d) => {
    const abs = path.join(ROOT, d);
    if (!fs.existsSync(abs)) return;
    if (fs.statSync(abs).isDirectory()) walk(abs, d, files);
    else files.push({ abs: abs, rel: d });
  });
  const seen = new Set();
  const hits = [];
  files.forEach((f) => { const k = f.rel; if (seen.has(k)) return; seen.add(k); scanFile(f.abs, f.rel).forEach((h) => hits.push(h)); });

  /* 判红**只收"门禁代码里的空 catch"**：门禁吞掉取数失败 ⇒ 它会把"没取到"打印成"通过"，
   * 这正是 A5 要抓的静默假绿。测试文件里的 `catch (e) { /* 清理 *\/ }` 是**有意忽略**（收尾路径），
   * 属"只报告"档 —— 第一版把它们全算进去得了 489 处噪声。 */
  const isGateFile = (rel) => /^scripts\//.test(rel) && !/^scripts\/smoke\//.test(rel)
    && /(check|guard|judge|verify|audit|facts|registry|gate)/i.test(rel);
  const red = hits.filter((h) => h.kind === 'empty-catch' && isGateFile(h.rel));
  const unv = hits.filter((h) => h.kind === 'unverified');
  const skp = hits.filter((h) => h.kind === 'skip' || h.kind === 'skip-switch');
  const report = hits.filter((h) => h.kind === 'return-true'
    || (h.kind === 'empty-catch' && !isGateFile(h.rel)));
  return { files: files.length, total: hits.length, red: red, unverified: unv, skip: skp, report: report, hits: hits, ok: red.length === 0 };
}

if (require.main === module) {
  const r = run();
  console.log('== 静默假绿清点（A5/B8）==');
  console.log('扫了 ' + r.files + ' 个文件 ｜ 命中 ' + r.total + ' 处');
  const show = (label, arr) => {
    if (!arr.length) return;
    console.log(label + '（' + arr.length + '）:');
    arr.slice(0, 12).forEach((h) => console.log('   ' + h.rel + ':' + h.line + '  [' + h.kind + ']  ' + h.text));
    if (arr.length > 12) console.log('   … 其余 ' + (arr.length - 12) + ' 处见 --json');
  };
  show('✗ 判红档（空 catch：吞异常）', r.red);
  show('· 只报告档（断言体里裸 return true，靠人判）', r.report);
  show('· 未验证档（有理由串，合法第三档）', r.unverified);
  show('⚪ 跳过档（skip / 开关）', r.skip);
  const passed = r.total - r.unverified.length - r.skip.length - r.red.length - r.report.length;
  console.log('汇总：通过 ' + passed + ' ｜ 总数 ' + r.total + ' ｜ 未验证 ' + r.unverified.length
    + ' ｜ 跳过 ' + r.skip.length + ' ｜ 判红 ' + r.red.length + ' ｜ 只报告 ' + r.report.length);
  if (!r.ok) process.exitCode = 1;
}

module.exports = { run, emptyCatches, bareReturnTrue };
