/* ============================================================
 * cli/commands/pdf-info.js —— 【tmw4la2zp · pdf-split-metadata】`pdf-info <pdf>`
 * ------------------------------------------------------------
 * 要修的缺口：PDF 已经能读（书签 / 文字层出提纲 ⇒ `import-project`），但"这份 PDF 是什么、
 * 有几页、提纲分几层、按章切开各占哪几页"没有一处能问。
 *
 * ## 口径（与导入同源，不另算一份）
 *   · 数字全部来自 `scripts/pdf-outline-helper.mjs` 的 `stats` / `toc` / `notes`（经
 *     `src/doc-import.js` 的 `pdfParseViaHelper` —— **spawn 点仍然只有一处**），
 *     再用 `src/pdf-report.js` 做摘要与切分（纯函数）。
 *   · **只读**：不写盘、不改任何项目、不产 PDF 文件。`--split` 是**逻辑**切分（给页范围），
 *     不是把 PDF 物理切开 —— 物理切分要写 PDF（需要写库），没装也不在本件范围。
 *
 * ## 为什么不是 `import-project` 的一个开关
 *   `import-project` 的产物是**一棵树**（要落盘）。本命令的产物是**一次读数**（不落盘）——
 *   两者连失败语义都不同（前者"没导进来"，后者"没读到"），塞进一个命令会让两种失败混成一种。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const docImport = require('../../src/doc-import.js');
const pdfReport = require('../../src/pdf-report.js');

const USAGE = '用法: pdf-info <pdf 路径> [--split <层>] [--json]';

module.exports = {
  pdfInfo(ctx) {
    const file = ctx.args._ && ctx.args._[0] !== undefined ? String(ctx.args._[0]).trim() : '';
    if (!file) ctx.error(USAGE);
    const abs = path.resolve(file);
    if (!fs.existsSync(abs)) ctx.error('文件不存在: ' + abs);
    if (!/\.pdf$/i.test(abs)) ctx.error('只认 .pdf（收到 ' + path.basename(abs) + '）—— 其它格式请直接 `import-md` / `import-project`');

    let parsed = null;
    try {
      parsed = docImport.pdfParseViaHelper(abs);
    } catch (e) {
      /* 子进程那三种失败（超时 / 超限 / 无输出）已经在 src 侧说清了原因与出路，原样透出 */
      ctx.error('读这份 PDF 失败：' + ((e && e.message) || e));
    }

    const summary = pdfReport.summarize(parsed, abs);
    /* 覆盖率体检：三条一起（阈值与"为什么三条"见 src/pdf-report.js 的 COVERAGE_THRESHOLDS） */
    const coverage = pdfReport.coverageOf(parsed, 2, abs);

    let split = null;
    if (ctx.args.split !== undefined) {
      const lv = Number(ctx.args.split);
      if (!Number.isInteger(lv) || lv < pdfReport.MIN_LEVEL || lv > pdfReport.MAX_LEVEL) {
        ctx.error('--split 是提纲层级（' + pdfReport.MIN_LEVEL + '–' + pdfReport.MAX_LEVEL + ' 的整数，收到 '
          + JSON.stringify(ctx.args.split) + '）');
      }
      split = pdfReport.splitsOf(parsed, lv);
    }

    const payload = {
      ok: true,
      command: 'pdf-info',
      file: path.basename(abs),
      bytes: fs.statSync(abs).size,
      summary: summary,
      split: split,
      coverage: coverage,
      notes: summary.notes,
      boundary: '只读：不写盘、不改项目、不产 PDF。`--split` 是逻辑切分（给页范围），物理切成多个 PDF 不在本件'
    };
    if (ctx.args.json) { ctx.outJson(payload); return; }

    ctx.out('PDF：' + path.basename(abs) + '（' + (payload.bytes / 1024).toFixed(1) + ' KB）');
    ctx.out('  页数 ' + (summary.pages === null ? '（读不到）' : summary.pages)
      + ' · 声明 ' + (summary.declaredPages === null ? '（抽不到）'
        : (summary.declaredPages === summary.pages ? summary.declaredPages + ' 页（一致）'
          : summary.declaredPages + ' 页（*不一致*）'))
      + ' · 文字层可用 ' + (summary.textLayerPages === null ? '（未评估）' : summary.textLayerPages + ' 页')
      + ' · 提纲来源 ' + summary.sourceText
      + ' · 标题 ' + (summary.headings === null ? '（没有）' : summary.headings)
      + ' · 段落 ' + (summary.paragraphs === null ? '（没有）' : summary.paragraphs)
      + ' · 字数 ' + (summary.chars === null ? '（没有）' : summary.chars));
    const lv = summary.outlineLevels.length
      ? summary.outlineLevels.map((n) => '第' + n + '层 ' + summary.levelCounts[n]).join(' · ')
      : '（提纲层级读不到）';
    ctx.out('  提纲层级：' + lv + ' ｜ 目录条目 ' + summary.tocEntries
      + '（能抽印刷页码的 ' + summary.tocWithPrintedPage + ' 条）');
    if (summary.suspectPages.length) ctx.out('  ⚠️ 可疑页：' + summary.suspectPages.join(','));
    if (summary.repeatedLines) ctx.out('  剔除的重复行（页眉页脚）：' + summary.repeatedLines + ' 行');
    summary.notes.forEach((n) => ctx.out('  · ' + n));
    /* 覆盖率体检：三条一起报；不达标就说清"哪一条红" + 建议改走文字层（别只甩一个数字） */
    ctx.out('  覆盖率体检：' + (coverage.ok ? '✓ 三档全过' : '✗ 不达标 → ' + coverage.fails.join('；'))
      + ' ｜ ①页码可得率 ' + coverage.pageFromRate + '% ②页覆盖 ' + coverage.coverRate
      + '% ③标题密度 ' + coverage.density + '（第 ' + coverage.level + ' 层 ' + coverage.sections + ' 段）'
      + (coverage.level !== 2 ? '（第 2 层切不出，已回退第 ' + coverage.level + ' 层）' : ''));
    if (!coverage.ok) {
      ctx.out('  ⇒ 这次切分会很浅：' + (summary.source === 'outline'
        ? '这份 PDF 靠书签建树，建议改走文字层或先 OCR'
        : '建议先 OCR 再把文字层导入'));
    }

    if (split) {
      ctx.out('');
      if (split.why) {
        ctx.out('按第 ' + split.level + ' 层切分：**切不出来** —— ' + split.why);
      } else {
        ctx.out('按第 ' + split.level + ' 层切分：' + split.sections.length + ' 段（覆盖 '
          + split.covered + ' / ' + split.totalHeadings + ' 条提纲）');
        split.sections.forEach((s, i) => {
          const range = (s.pageFrom === null ? '?' : s.pageFrom) + '–' + (s.pageTo === null ? '?' : s.pageTo);
          const why = (s.pageFrom === null || s.pageTo === null) && s.pageWhy ? '（页码不明：' + s.pageWhy + '）' : '';
          ctx.out('  ' + (i + 1) + '. ' + s.title + '（第 ' + range + ' 页，含 ' + s.headings + ' 条提纲）' + why);
        });
        const noPage = split.sections.filter((s) => s.pageFrom === null).length;
        if (noPage) {
          ctx.out('  ⚠️ ' + noPage + '/' + split.sections.length + ' 段的起页拿不到 ⇒ 点开定位不到具体页；'
            + '这不是"这些章没有页"，而是这份 PDF 的页码来源不可用（见上面各段的说明）。');
        }
        ctx.out('  ⚠️ 这是**逻辑**切分（页范围），没有生成新文件；要物理切开需要 PDF 写库（未装）');
      }
    }
  }
};
