#!/usr/bin/env node
/* ============================================================
 * scripts/pdf-split-audit.js —— PDF 切分的**覆盖率体检**（只读，不写盘、不装东西）
 * ------------------------------------------------------------
 * 为什么要有它：`pdf-info --split` 已经能给出"每段起页–止页"，但**没人把它翻成"这次切得够不够"**。
 * 实测三份真 PDF 就露出这个洞：
 *   · 样章①页覆盖 94% 看着健康，正文却只占 1 页、只有 1 个标题（密度 0.24）
 *   · 样章②有 19 个标题看着不错，页数读数却是 1、5 段页码全 `?`（页码可得率 0%）
 * ⇒ 单一指标会撒谎，所以**三条一起报**，任一条不达标判 FAIL。
 *
 * ⚠️ **口径只有一处实现**：三条指标与阈值全在 `src/pdf-report.js` 的 `coverageOf()` 与
 *   `COVERAGE_THRESHOLDS`。本脚本只负责"批量跑 + 打印 + 退出码"，**不自己再算一遍**
 *   （否则导入流程 / CLI / 脚本会各留一份会各自漂的副本）。
 *
 * 用法：
 *   node scripts/pdf-split-audit.js <pdf> [<pdf> ...]        # 人读
 *   node scripts/pdf-split-audit.js --json <pdf> ...         # 机器读
 *   node scripts/pdf-split-audit.js --split=2 <pdf> ...      # 指定按第几层切（默认 2；切不出自动回退第 1 层）
 *
 * 退出码：0 = 全部达标 · 1 = 有 PDF 不达标 · 2 = 取不到读数
 * 口径来源：`.review/20261106-P4输入通道/M1-b覆盖率体检.md`
 * ============================================================ */
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const docImport = require(path.join(ROOT, 'src', 'doc-import.js'));
const pdfReport = require(path.join(ROOT, 'src', 'pdf-report.js'));

const argv = process.argv.slice(2);
const AS_JSON = argv.includes('--json');
const splitArg = argv.find((a) => /^--split=/.test(a));
const LEVEL = splitArg ? Number(splitArg.split('=')[1]) : 2;
const files = argv.filter((a) => !a.startsWith('--'));

if (!files.length) {
  console.error('用法：node scripts/pdf-split-audit.js [--json] [--split=N] <pdf>...');
  process.exit(2);
}

const rows = files.map((file) => {
  try {
    const parsed = docImport.pdfParseViaHelper(file);
    return Object.assign({ file: path.basename(file) }, pdfReport.coverageOf(parsed, LEVEL, file));
  } catch (e) {
    return { file: path.basename(file), error: ((e && e.message) || '').split('\n')[0].slice(0, 140) };
  }
});

const bad = rows.filter((r) => r.error || !r.ok).length;

if (AS_JSON) {
  console.log(JSON.stringify({ level: LEVEL, thresholds: pdfReport.COVERAGE_THRESHOLDS, rows }, null, 1));
  process.exit(bad ? 1 : 0);
}

for (const r of rows) {
  if (r.error) { console.log('✗ ' + r.file + ' —— 取不到读数：' + r.error); continue; }
  console.log((r.ok ? '✓ ' : '✗ ') + r.file
    + ' ｜页 ' + r.pages + ' ｜标题 ' + r.headings + ' ｜段 ' + r.sections + '（有页码 ' + r.withRange + '）'
    + ' ｜①' + r.pageFromRate + '% ②' + r.coverRate + '% ③' + r.density
    + (r.ok ? '  ⇒ 三档全过' : '  ⇒ ' + r.fails.join('；')));
}
console.log('\n判据：①页码可得率 ≥90% ②页覆盖 ≥90% ③标题密度 ≥1.0（三条缺一不判绿）');
console.log((bad ? '✗ ' : '✓ ') + rows.length + ' 份里 ' + (rows.length - bad) + ' 份达标');
process.exit(bad ? 1 : 0);
