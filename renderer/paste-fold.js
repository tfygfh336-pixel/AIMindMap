/* ============================================================
 * renderer/paste-fold.js —— F-022「粘贴超过阈值自动折叠成块」的**纯函数层**
 * ------------------------------------------------------------
 * 老板已定阈值：**超过 200 字**自动折叠；≤200 字照常落成纯文本。
 * 「200」是**唯一一处**数字（下面 `THRESHOLD`），UI 与判据都从这里读 —— 不许在别处再写一个 200。
 *
 * 为什么把"判不判折叠"抽成纯函数：
 *   ① 阈值与"怎么数一个字"必须可单测（200 / 201 两个边界各一条，是验收明文要求）；
 *   ② 渲染层是 IIFE、跑不进 jsdom（没有排版），把可判的部分放到能被 require 的地方来。
 *
 * 「一个字」的口径（**必须写清，否则 200 与 201 的边界会漂**）：
 *   · 用 `Array.from(text).length` —— 按 **Unicode 码点**数，不是 UTF-16 长度：
 *     一个 emoji（😀）算 1 字，而 `'😀'.length === 2`。用 `.length` 会把 100 个 emoji 数成 200 字，
 *     用户看到的"才写了一半"就被折叠了。
 *   · **先 trim 再数**：粘贴前后带的换行/空格不算用户内容（从网页复制常带一坨尾随空白），
 *     否则"复制了 190 字 + 3 个换行"会被折叠，用户无法理解。
 *   · 判定是**严格大于**阈值：正好 200 字**不折**（老板原话"超过 200 字"）。
 *
 * 折叠成什么形态（老板 2026-11-06 追加口径：「沿用现有 embed 块形态，不许造第三种」）：
 *   现有四个 kind（svg / mermaid / layered / chart）里只有 `layered` 能装**任意文本**：
 *   一段粘贴 = 1 层（标题取首行摘要），每一行 = 一个 `item.label`。
 *   ⇒ `toLayeredEmbed()` 只**生成数据**，不碰 DOM；渲染仍走 `renderer/embed-block.js` 那一条路
 *   （同一个 `.mm-embed-block`、同一套失败态、同一个尺寸限制），所以是"沿用形态"，不是"第三种块"。
 *
 * ⚠️ 本模块**不写盘、不碰 node 引用**：它只回答"该不该折 / 折成什么形状"。
 * ============================================================ */
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;   // Node（单测/CLI）
  root.MM = root.MM || {};
  root.MM.pasteFold = api;                                                  // 浏览器（主窗 / 草稿窗）
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  /** 老板定的阈值（**唯一一处**）：超过它才折叠 */
  const THRESHOLD = 200;

  /** 数"字"：按 Unicode 码点，先去掉首尾空白（理由见文件头） */
  function countChars(text) {
    const s = (text === undefined || text === null) ? '' : String(text);
    return Array.from(s.trim()).length;
  }

  /** 该不该折叠：严格大于阈值 */
  function shouldFold(text) {
    return countChars(text) > THRESHOLD;
  }

  /** 首行摘要（给分层块的层标题用）：去掉行首尾空白，超长截断并标省略 */
  function summaryOf(text, max) {
    const cap = max === undefined ? 24 : max;
    const first = String((text === undefined || text === null) ? '' : text)
      .split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean)[0] || '';
    const chars = Array.from(first);
    return chars.length > cap ? (chars.slice(0, cap).join('') + '…') : first;
  }

  /** 把一段粘贴文本折成 **layered embed**（现成 kind，不新增形态）。
   *  返回 `{kind, w, h, layers:[{title, items:[{label}]}]}`；调用方把它写进 `node.embed`。
   *  · 空行不产生 item（否则块里全是空盒子）；
   *  · 一行之外的换行语义靠"每行一个 item"保留（块的形态本来就是"层 + 条目"）；
   *  · 行数上限与 `renderer/embed-block.js` 的 layered 上限一致（那边是唯一权威，这里只是**提前截断**
   *    并把截断事实写进层标题 —— 不静默丢）。 */
  function toLayeredEmbed(text, opts) {
    const o = opts || {};
    const maxItems = o.maxItems || 40;             // 与 embed-block 的 layered 上限同量级
    const lines = String(text === undefined || text === null ? '' : text)
      .split(/\r?\n/)
      .map(function (l) { return l.trim(); })
      .filter(Boolean);
    const kept = lines.slice(0, maxItems);
    const items = kept.map(function (l) {
      const chars = Array.from(l);
      return { label: chars.length > 60 ? (chars.slice(0, 60).join('') + '…') : l };
    });
    const total = countChars(text);
    const title = summaryOf(text) + (total > 0 ? '（' + total + ' 字）' : '');
    const truncated = lines.length > kept.length;
    return {
      kind: 'layered',
      w: o.w || 360,
      h: o.h || 240,
      layers: [{
        title: truncated ? (title + ' · 另 ' + (lines.length - kept.length) + ' 行未展开') : title,
        items: items
      }]
    };
  }

  return {
    THRESHOLD: THRESHOLD,
    countChars: countChars,
    shouldFold: shouldFold,
    summaryOf: summaryOf,
    toLayeredEmbed: toLayeredEmbed
  };
});
