/* ============================================================
 * renderer/highlight.js — 「给一批节点加类、其余虚化」的**唯一 DOM 实现**
 * ------------------------------------------------------------
 * 背景（F-018 第一步）：同一件事原先在渲染层有**两份**实现 ——
 *   · `renderer/app-related.js` 的 `applyHighlight()`（`mm-rel-hit` / `mm-rel-dim`）
 *   · `renderer/app-tag-view.js` 的 `paint()`（`mm-tag-hit` / `mm-tag-dim`）
 * 两份各自遍历 `jmnode[nodeid]`、各自 toggle 两个类、各自维护"清账"。
 * 本文件把**写 DOM 那一半**收成一份；"高亮谁、虚化谁"的判定在 `src/highlight-model.js`
 * （纯逻辑、有单测）—— 本文件**不重新判一次**，只消费它的 `partition()`。
 *
 * 三条纪律（都抄自先前踩过的坑，不是新发明）：
 *   ① **只写类、不写内联样式**：jsMind 每次 `show_nodes` 会重写内联 background/color；
 *   ② **每帧不重写全量**：拖动/缩放时每帧都调 `apply()`，原实现每次对全部节点做 2 次
 *      `classList.toggle`（实测 556 个 ⇒ 每帧 ~1600 次 DOM 写）；这里用 WeakSet 记账，
 *      **同一签名**下只处理"新出现的元素"（jsMind 重排会重建元素 ⇒ 自动补类，不静默丢高亮）；
 *   ③ **缺依赖要响亮**：`MMHighlightModel` 没加载时直接抛错（不静默退化成"什么都不做"）。
 *
 * 对外 API（都挂在 `MM` 上）：
 *   · `MM.highlight.apply({root, ids, hitClass, dimClass})` → `{hit, dim, total, unknown}`
 *   · `MM.highlight.clear({root, hitClass, dimClass})`
 *   · `MM.highlightNodeIds(ids)` → AI 的 `--mode highlight` 入口（类名 `mm-ai-hit` / `mm-ai-dim`）
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});

  function model() {
    const m = window.MMHighlightModel;
    if (!m || typeof m.partition !== 'function') {
      throw new Error('src/highlight-model.js 没加载：高亮判定只有那一份（renderer/highlight.js 不重写一套）');
    }
    return m;
  }

  function rootOf(opts) {
    const o = opts || {};
    if (o.root) return o.root;
    return (MM.fdPanel && MM.fdPanel()) || document;
  }

  function allEls(root) {
    return Array.prototype.slice.call(root.querySelectorAll('jmnode[nodeid]'));
  }

  /* 每个 root 一份记账：签名变了就清账（换高亮状态 / 退出 / 成员集变化） */
  const book = new WeakMap();

  function apply(opts) {
    const o = opts || {};
    const root = rootOf(o);
    const hitClass = String(o.hitClass || 'mm-hl-hit');
    const dimClass = String(o.dimClass || 'mm-hl-dim');
    const ids = model().normalizeIds(o.ids);
    const els = allEls(root);
    const allIds = els.map((el) => el.getAttribute('nodeid'));
    const plan = model().partition(allIds, ids);
    const sig = hitClass + '|' + dimClass + '|' + ids.join(',');
    let st = book.get(root);
    if (!st || st.sig !== sig) { st = { sig: sig, seen: new WeakSet() }; book.set(root, st); }
    const want = new Set(plan.hit);
    for (const el of els) {
      if (st.seen.has(el)) continue;
      st.seen.add(el);
      const id = el.getAttribute('nodeid');
      const on = want.has(id);
      el.classList.toggle(hitClass, on);
      el.classList.toggle(dimClass, !on);
    }
    return { hit: plan.hit.length, dim: plan.dim.length, total: els.length, unknown: plan.unknown, hitIds: plan.hit };
  }

  function clear(opts) {
    const o = opts || {};
    const root = rootOf(o);
    const hitClass = String(o.hitClass || 'mm-hl-hit');
    const dimClass = String(o.dimClass || 'mm-hl-dim');
    book.delete(root);
    allEls(root).forEach((el) => el.classList.remove(hitClass, dimClass));
  }

  MM.highlight = { apply: apply, clear: clear };

  /**
   * AI 指认节点（`point --mode highlight` 的落地端）：给这批 id 加 `mm-ai-hit`、其余 `mm-ai-dim`。
   * 返回读数（命中几个 / 虚化几个 / 画布上共几个 / 哪几个 id 界面里没有）。
   */
  MM.highlightNodeIds = function (ids) {
    const r = MM.highlight.apply({ ids: ids, hitClass: 'mm-ai-hit', dimClass: 'mm-ai-dim' });
    /* 【F-018】"指给我看"不只是加类：把这批节点**缩放到框住**（唯一实现在 app-related.js 的 fitToNodes），
     * 否则被折叠/滚出视口的节点等于没指。没有该函数时跳过（不自己算第二套几何）。 */
    if (r.hit > 0 && typeof MM.fitToNodes === 'function') {
      try { MM.fitToNodes(r.hitIds, 0); } catch (e) { /* 几何失败不改高亮结果：读数仍如实返回 */ }
    }
    return r;
  };
})();
