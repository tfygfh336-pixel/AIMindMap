/* ============================================================
 * src/lazy-expander.js — 懒建树边界节点的**展开钮判据**（UMD）
 * ------------------------------------------------------------
 * 只放两条纯规则，浏览器与 Node 共用同一份（渲染层读它，单测读它）：
 *   ① 一个节点被挂到 jsMind 上时，`expanded` 该写什么
 *   ② 一个节点该不该显示展开钮
 *
 * 为什么这两条必须单独成文件（2026-11-19 · tmwmx6cgg）：
 * 它们原先是散在渲染层的两处 if 里，且**两处口径不一致**——
 *   · 懒建树的截断层把 `expanded` 强制成 false（"数据必须与画面一致"）；
 *   · 但后续 `lazyMaterializeOne` 把更深一层挂上来时又照抄了数据里的 `expanded: true`，
 *     而它的子树还在 `pendingSubtrees` 里、画面上一个孩子都没有。
 * Compnet「课程笔记」同层 M1–M5 里恰好 4 个 true / 1 个 false（`.view-state.json`），
 * 于是 4 个节点"按钮写着 + 、数据却说已展开"⇒ 第一次点走**收起**分支、画面零变化
 * （老板看到的"点了没反应"），只有那个 false 的 M4 正常。
 *
 * ⇒ 判据收到一处：**有孩子留在 pending 里 ⇒ 挂上来时就是收起的**。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMLazyExpander = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** 这个孩子**要不要把子树留在 pending 里**（= 它挂上来时是边界节点）。 */
  function defersSubtree(child) {
    return !!(child && Array.isArray(child.children) && child.children.length > 0);
  }

  /** 挂到 jsMind 时该写进 `node.expanded` 的值。
   *
   *  子树留在 pending ⇒ **false**：画面上它一个孩子都没有，写 true 就是"数据说展开、画面是收着"，
   *  第一次点圆钮会落进收起分支（看起来没反应）。这与 `lazyPrune` 在截断层做的是同一条规则，
   *  原先只是没在"后续再挂一层"的地方执行。
   *  叶子/子树已经一起挂上来 ⇒ 照抄数据里的值（缺省 true，与 jsMind 的 `!!a` 同口径）。 */
  function mountedExpanded(child) {
    if (defersSubtree(child)) return false;
    return !!(child && child.expanded !== false);
  }

  /** 该不该给这个节点显示展开钮。
   *
   *  库的 `_show_expander` 只看 `node.children.length`：懒建树下边界节点的子节点在
   *  `pendingSubtrees` 里、`children` 为空 ⇒ 库会把钮藏起来（`display:none`）。
   *  判据 = **有真实孩子** 或 **有还没挂上来的子树**，两者任一成立就该有钮。 */
  function shouldShowExpander(childCount, hasPending) {
    return (childCount > 0) || !!hasPending;
  }

  /** 钮上的字：与库的 `_get_expander_text` 的 `char` 档逐字一致（注意是 U+2212 减号，不是连字符）。 */
  function expanderText(expanded) {
    return expanded ? '−' : '+';
  }

  return { defersSubtree, mountedExpanded, shouldShowExpander, expanderText };
});
