/* ============================================================
 * src/pdf-report.js —— 【tmw4la2zp · pdf-split-metadata】PDF 的**元数据摘要 + 逻辑切分**（纯函数）
 * ------------------------------------------------------------
 * 要修的缺口：PDF 已经能读（`scripts/pdf-outline-helper.mjs` 走书签 / 文字层出提纲），
 * 但"这份 PDF 是什么、几页、提纲怎么分层、按章切开各占哪几页"没有一处能问。
 *
 * ## 两件事（都不写盘）
 *   ① **元数据摘要**：页数 / 字数 / 标题数 / 段落数 / 层级分布 / 可疑页 / 剔除的页眉页脚行 ——
 *      全部来自 helper 的 `stats` 与 `notes`，**不另算一份**（跟导入看到的是同一份数字）。
 *   ② **逻辑切分**：按提纲某一层切开，给每段的 `title / 起页 / 止页 / 含几条标题`。
 *      ⚠️ **逻辑**切分（告诉你"这一章在第几页到第几页"），**不产新 PDF**——物理切分要 PDF 写库，
 *      本工程没装，也不在本件范围（别在这里悄悄做 ✗）。
 *
 * ## 一条容易搞错的地方（本模块的核心判据）
 *   切分**不能用 `toc`**：那份 `toc` 是**目录页**抽出来的 12 条（只有第 1 层编号），
 *   而真正的提纲在 `md` 里（`stats.levelCounts` = 第1层 1 条 / 第2层 13 / 第3层 62）。
 *   页码则来自 helper 的 `pages` 数组（**逐行对齐 md**，长度 = 标题数）。
 *   ⇒ 本模块按 `md` 的 `#` 层级切，用 `pages[i]` 取第 i 条标题所在的页。判不出层级就如实说，不猜。
 *
 * 纯函数：不读盘、不读时钟、不写盘；入参就是 helper 的 JSON。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MMPdfReport = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MIN_LEVEL = 1;
  const MAX_LEVEL = 6;

  /** `md` 里的标题行 → `[{level, title}]`（顺序与 helper 的 `pages` 数组一一对应） */
  function headingsOf(parsed) {
    const md = String((parsed && parsed.md) || '');
    const out = [];
    md.split('\n').forEach((line) => {
      const m = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
      if (m) out.push({ level: m[1].length, title: m[2] });
    });
    return out;
  }

  /** 文件名里声明的页数（如「…-出版社样章24页.pdf」⇒ 24）。**弱来源**：只为发现"说的与实的不符"，
   *  抽不到就返回 null —— 不猜、不拿别的数凑。 */
  function declaredPagesOf(filePath) {
    const base = String(filePath || '').split(/[\\/]/).pop() || '';
    const m = base.match(/(\d+)\s*页/);
    if (!m) return null;
    const n = Number(m[1]);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  /** helper 的 JSON → 一份可打印的元数据摘要（缺什么标"（没有）"，不补 0、不猜） */
  function summarize(parsed, filePath) {
    const p = parsed || {};
    const stats = p.stats && typeof p.stats === 'object' ? p.stats : {};
    const toc = p.toc && Array.isArray(p.toc.entries) ? p.toc.entries : [];
    const levelCounts = stats.levelCounts && typeof stats.levelCounts === 'object' ? stats.levelCounts : {};
    const heads = headingsOf(p);
    const pagesOf = Number.isFinite(stats.pages) ? stats.pages
      : (Array.isArray(p.pages) && p.pages.length ? Math.max.apply(null, p.pages) : null);
    const isText = p.source === 'text';
    const suspect = Array.isArray(stats.suspectPages) ? stats.suspectPages.slice() : [];
    /* 有文字层内容的页数：**只有走过文字层的那条路**才谈得上（书签路本版根本不读页内文字）
     * ⇒ 书签路一律 null 并在 notes 里说清"没评估"，绝不用页数冒充"文字层可用页数"。 */
    const textLayerPages = isText && Number.isFinite(pagesOf)
      ? Math.max(0, pagesOf - suspect.length) : null;
    const declaredPages = declaredPagesOf(filePath);
    const notes = Array.isArray(p.notes) ? p.notes.slice() : [];
    if (declaredPages !== null && Number.isFinite(pagesOf) && declaredPages !== pagesOf) {
      notes.push('文件名声明 ' + declaredPages + ' 页，实际 ' + pagesOf + ' 页 ⇒ 不一致（以实际为准）');
    }
    if (!isText) {
      notes.push('走书签路：本版没有评估文字层（不读页内文字）⇒ 判断不了是不是扫描件');
    } else if (textLayerPages === 0) {
      notes.push('整本没有可用的文字层（疑似扫描件）⇒ 切分会很浅，建议先 OCR');
    }
    return {
      source: isText ? 'text' : 'outline',
      sourceText: isText ? '文字层（无书签，逐页抽标题）' : '书签（PDF 自带提纲）',
      pages: pagesOf,
      declaredPages: declaredPages,
      textLayerPages: textLayerPages,
      chars: Number.isFinite(stats.chars) ? stats.chars : null,
      headings: Number.isFinite(stats.headings) ? stats.headings : heads.length,
      paragraphs: Number.isFinite(stats.paragraphs) ? stats.paragraphs : null,
      /* 层级分布只从 `stats.levelCounts` 读（它是真提纲；`toc` 只是目录页那 12 条） */
      levelCounts: levelCounts,
      outlineLevels: Object.keys(levelCounts).map(Number).filter((n) => Number.isFinite(n)).sort((a, b) => a - b),
      suspectPages: suspect,
      repeatedLines: Number.isFinite(stats.repeatedLines) ? stats.repeatedLines : null,
      /* 目录页条目（**不是**提纲）：能抽到印刷页码的只有带"点线+页码"的那些 */
      tocEntries: toc.length,
      tocWithPrintedPage: toc.filter((e) => Number.isFinite(e.printedPage)).length,
      notes: notes
    };
  }

  /**
   * 按提纲第 `level` 层做**逻辑**切分。
   * @returns {{level:number, sections:Array<{title,pageFrom,pageTo,headings}>,
   *            covered:number,totalHeadings:number,why:string|null}}
   *   `why` 非空 = 这一层切不出来（如实说明该换哪层），不返回假分段。
   */
  function splitsOf(parsed, level) {
    const p = parsed || {};
    const want = Number.isInteger(level) ? Math.max(MIN_LEVEL, Math.min(MAX_LEVEL, level)) : MIN_LEVEL;
    const heads = headingsOf(p);
    const pages = Array.isArray(p.pages) ? p.pages : [];
    const totalPages = Number.isFinite(p.stats && p.stats.pages) ? p.stats.pages : null;
    const source = p.source === 'text' ? 'text' : 'outline';

    const at = [];
    heads.forEach((h, i) => { if (h.level === want) at.push(i); });
    if (!at.length) {
      const levels = [...new Set(heads.map((h) => h.level))].sort((a, b) => a - b);
      return {
        level: want, sections: [], covered: 0, totalHeadings: heads.length,
        why: levels.length
          ? ('第 ' + want + ' 层没有标题（这份文档的提纲层级是 ' + levels.map((n) => '第' + n + '层').join(' / ') + '）⇒ 换一层试试')
          : '提纲里一个标题都没有（这份 PDF 可能没有文字层）'
      };
    }
    const sections = at.map((startIdx, n) => {
      const endIdx = (n + 1 < at.length ? at[n + 1] : heads.length) - 1;   // 本段含到"下一条同级标题之前"
      const fromPage = Number.isFinite(pages[startIdx]) ? pages[startIdx] : null;
      /* 段末页 = 下一段起页 - 1（人读的"这一章到第几页"）；末段到总页数 */
      const nextPage = n + 1 < at.length && Number.isFinite(pages[at[n + 1]]) ? pages[at[n + 1]] : null;
      let toPage;
      if (nextPage !== null) toPage = Math.max(fromPage === null ? nextPage - 1 : fromPage, nextPage - 1);
      else toPage = totalPages;
      /* 页码是 `?` 时**必须说清为什么**（不许只甩一个问号让人猜是坏了还是本来没有）。
       * 两类原因分开写：①这条提纲本身没带页码 ②总页数读不到 ⇒ 末段算不出到第几页。 */
      const whys = [];
      if (fromPage === null) {
        whys.push(source === 'text' ? '文字层没给出所在页' : '书签没带页码');
      }
      if (toPage === null || !Number.isFinite(toPage)) {
        whys.push(totalPages === null ? '总页数读不到' : '段末页算不出');
      }
      return {
        title: heads[startIdx].title,
        pageFrom: fromPage,
        pageTo: Number.isFinite(toPage) ? toPage : null,
        headings: endIdx - startIdx + 1,
        pageWhy: whys.length ? whys.join('；') : null
      };
    });
    return { level: want, sections: sections, covered: at.length, totalHeadings: heads.length, why: null };
  }

  /* 覆盖率体检的阈值（**唯一一处**：脚本、CLI、导入流程都读这三个数，
   *  口径来源 `.review/20261106-P4输入通道/M1-b覆盖率体检.md`；改这里就是改全部） */
  const COVERAGE_THRESHOLDS = Object.freeze({ pageFrom: 0.9, cover: 0.9, density: 1.0 });

  /**
   * 覆盖率体检：切完"够不够"（三条一起报，任一不达标 `ok:false`）。
   * 为什么必须三条：实测页覆盖 94% 的样章正文只 1 页 1 标题（密度 0.24）；
   * 另一份有 19 个标题却页数读数=1、页码全丢（页码可得率 0%）⇒ 单指标会撒谎。
   * @returns {{level:number, sections:number, withRange:number, pages:number|null, headings:number|null,
   *            declaredPages:number|null, pageFromRate:number, coverRate:number, density:number,
   *            ok:boolean, fails:string[], thresholds:object, why:string|null}}
   */
  function coverageOf(parsed, level, filePath) {
    const p = parsed || {};
    const sum = summarize(p, filePath);
    const want = Number.isInteger(level) ? level : 2;
    let sp = splitsOf(p, want);
    let usedLevel = want;
    if (!sp.sections.length && want !== MIN_LEVEL) {          // 只有一级标题的 PDF：回退第 1 层
      sp = splitsOf(p, MIN_LEVEL);
      usedLevel = MIN_LEVEL;
    }
    const totalPages = sum.pages;
    const heads = sum.headings;
    let withRange = 0;
    const covered = new Set();
    for (const s of sp.sections) {
      /* ⚠️ 不能用 `Number(s.pageFrom)` —— `null` 会被 Number 转成 0 而"看起来像有限数"，
       * 那会让"页码全丢"的文档算出 100% 可得率（实测 E3 正是这么红的）。 */
      const from = s.pageFrom;
      const to = s.pageTo;
      if (Number.isFinite(from) && Number.isFinite(to) && from > 0 && to >= from) {
        withRange++;
        for (let n = from; n <= to; n++) covered.add(n);
      }
    }
    const pageFromRate = sp.sections.length ? withRange / sp.sections.length : 0;
    const coverRate = totalPages ? Math.min(covered.size, totalPages) / totalPages : 0;
    const density = totalPages && Number.isFinite(heads) ? heads / totalPages : 0;
    const fails = [];
    if (!sp.sections.length) fails.push('切分给出 0 段' + (sp.why ? '（' + sp.why + '）' : ''));
    if (pageFromRate < COVERAGE_THRESHOLDS.pageFrom) fails.push('页码可得率 ' + Math.round(pageFromRate * 100) + '% < 90%');
    if (coverRate < COVERAGE_THRESHOLDS.cover) fails.push('页覆盖 ' + Math.round(coverRate * 100) + '% < 90%');
    if (density < COVERAGE_THRESHOLDS.density) fails.push('标题密度 ' + density.toFixed(2) + ' < 1.0');
    return {
      level: usedLevel, sections: sp.sections.length, withRange: withRange,
      pages: totalPages, headings: heads, declaredPages: sum.declaredPages,
      pageFromRate: +(pageFromRate * 100).toFixed(1),
      coverRate: +(coverRate * 100).toFixed(1),
      density: +density.toFixed(2),
      ok: fails.length === 0, fails: fails,
      thresholds: COVERAGE_THRESHOLDS, why: sp.why || null
    };
  }

  return { MIN_LEVEL, MAX_LEVEL, headingsOf, declaredPagesOf, summarize, splitsOf,
    coverageOf, COVERAGE_THRESHOLDS };
});
