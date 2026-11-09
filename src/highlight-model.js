/* ============================================================
 * src/highlight-model.js — 「高亮哪些节点 / 虚化哪些」的**纯逻辑**（UMD，零 DOM、零 I/O）
 * ------------------------------------------------------------
 * 为什么要有它：渲染层原先有**两份**同一件事的实现 ——
 *   · `renderer/app-related.js` 的 `applyHighlight()`（`mm-rel-hit` / `mm-rel-dim`）
 *   · `renderer/app-tag-view.js` 的 `paint()`（`mm-tag-hit` / `mm-tag-dim`）
 * 两份各自"取 id → 判在不在集合里 → toggle 两个类"，连"只写类不写内联样式"那条纪律都是抄的。
 * 抽出来以后：**判定**在这一份（本文件，可单测），**写 DOM** 在一份（`renderer/highlight.js`），
 * 两个视图与 AI 的 highlight 都只是"传 ids + 传两个类名"的薄调用。
 *
 * 口径（判据靠它们，`tests/highlight-model.test.js` 钉着）：
 *   · `normalizeIds`：接受数组或逗号/空白分隔的字符串；去空、trim、**保序去重**；
 *   · `partition`：`hit` = 目标里**确实出现在 allIds 中**的那些（保持目标顺序）；
 *     `dim` = allIds 里**不在目标里**的（保持 allIds 顺序）；`unknown` = 目标里不存在的 id
 *     （**不静默吞**：调用方要能说出"你点名的这几个界面里没有"）；
 *   · 纯函数、不读时钟、无随机 ⇒ 同一输入两次给出逐项相同的结果。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMHighlightModel = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * 把调用方给的 id 列表归一成字符串数组（保序去重）。
   * @param {string|string[]|null|undefined} input 逗号 / 空白分隔的字符串，或数组
   * @returns {string[]}
   */
  function normalizeIds(input) {
    const raw = Array.isArray(input) ? input : String(input === undefined || input === null ? '' : input).split(/[\s,]+/);
    const seen = new Set();
    const out = [];
    raw.forEach((x) => {
      const id = String(x === undefined || x === null ? '' : x).trim();
      if (!id || seen.has(id)) return;
      seen.add(id);
      out.push(id);
    });
    return out;
  }

  /**
   * 分成"亮 / 暗 / 不存在"三堆。
   * @param {string[]} allIds 当前画布上**有的**节点 id（顺序 = 树序或 DOM 序，由调用方给）
   * @param {string[]} targetIds 要高亮的 id（先过 `normalizeIds`）
   * @returns {{hit:string[], dim:string[], unknown:string[]}}
   */
  function partition(allIds, targetIds) {
    const all = normalizeIds(allIds);
    const want = normalizeIds(targetIds);
    const present = new Set(all);
    const wantSet = new Set(want);
    const hit = want.filter((id) => present.has(id));
    const dim = all.filter((id) => !wantSet.has(id));
    const unknown = want.filter((id) => !present.has(id));
    return { hit: hit, dim: dim, unknown: unknown };
  }

  return { normalizeIds: normalizeIds, partition: partition };
});
