'use strict';
/* src/view-dead.js —— 【tmwmxk1yu】"侧栏 view / webContents 还能不能用"的**唯一判定**（纯函数）。
 *
 * 为什么单独成一个文件：`state.view` 是 Electron 的 `WebContentsView`，View 族**没有** `isDestroyed()`；
 * 它的"死"只体现在 `webContents.isDestroyed()` 上。旧代码写
 *     state.view && !state.view.isDestroyed && !state.view.isDestroyed()
 * —— 前半句判"有没有这个方法"（undefined ⇒ 真），后半句照样当函数调
 *    ⇒ `TypeError: state.view.isDestroyed is not a function`（拖详情进侧栏必现）。
 * 判定抽出来之后可以脱离 Electron 单测（tests/view-dead.test.js）。
 */
function viewDead(v) {
  if (!v) return true;
  try {
    if (typeof v.isDestroyed === 'function') return !!v.isDestroyed();
    if (v.webContents && typeof v.webContents.isDestroyed === 'function') return !!v.webContents.isDestroyed();
    return false;
  } catch (e) { return true; }
}
module.exports = { viewDead: viewDead };
