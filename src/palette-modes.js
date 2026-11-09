/* ============================================================
 * src/palette-modes.js —— 「模式 × 命令」的**唯一真源**（纯函数，零 DOM）
 * ------------------------------------------------------------
 * 卡 tmw503qr5 第 5 条：「一种模式支持全部功能，其它模式只暴露各自需要的」。
 *
 * 分类依据**只看命令实现依赖什么**（可查，不是拍脑袋）：
 *   · 只对树有意义 ⇒ 仅树：`expand-all` / `collapse-all`（树展开状态）、
 *     `add-node` / `add-topic` / `edit-node` / `delete-node`（`MM.addNode/addTopic/editNode/deleteNode`）、
 *     `undo` / `redo`（`app-actions.js:634` 走 `state.history` + `rebuildFromJson` ⇒ **只有树历史**，无图形档分支）、
 *     `search-nodes`（`jumpToNode` 用 `state.jm` + `expandAncestors` + `showDetail` ⇒ 只作用于树）、
 *     `related-view`（要 `jm` 选中节点）、`embed:*`（内嵌块挂在树节点上，要选中节点）
 *   · 与模式无关（项目级 / 视图级）⇒ 全域：`reset-view`（两模式都有视图变换）、
 *     `audit` / `seams` / `timeline`（项目级读写）、`bind-workspace` / `import-files` / `import-dir`（项目级导入）
 *
 * 判别力在这里定死（`judge`）：某一模式**该有的少了**（missing）红，**不该有的混进来了**（extra）也红。
 * 两个方向都要判 —— 只判"少了"会放过"把所有按钮都显示出来"这种更常见的退化。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.MMPaletteModes = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /** tree: null = **全部**（一种模式支持全部功能）；diagram: 显式白名单 */
  const MODE_COMMANDS = {
    tree: null,
    diagram: [
      'reset-view',
      'audit', 'seams', 'timeline',
      'bind-workspace', 'import-files', 'import-dir'
    ]
  };

  /** 该模式允许的命令 id（allIds 传入"当前清单实际有哪些"） */
  function allowIds(allIds, mode) {
    const all = Array.isArray(allIds) ? allIds : [];
    const allow = Object.prototype.hasOwnProperty.call(MODE_COMMANDS, mode) ? MODE_COMMANDS[mode] : null;
    if (!mode || !Object.prototype.hasOwnProperty.call(MODE_COMMANDS, mode)) return all.slice();   // 未知模式 = 不过滤
    if (allow === null) return all.slice();
    return all.filter((id) => allow.indexOf(id) >= 0);
  }

  /** 双向判据：该有的少了 ⇒ missing；不该有的出现了 ⇒ extra。两者都算不达标 */
  function judge(allIds, shownIds, mode) {
    const all = Array.isArray(allIds) ? allIds : [];
    const shown = Array.isArray(shownIds) ? shownIds : [];
    const expect = allowIds(all, mode);
    const missing = expect.filter((id) => shown.indexOf(id) < 0);
    const extra = shown.filter((id) => expect.indexOf(id) < 0);
    return { ok: missing.length === 0 && extra.length === 0, expect: expect, missing: missing, extra: extra };
  }

  return { MODE_COMMANDS: MODE_COMMANDS, allowIds: allowIds, judge: judge };
});
