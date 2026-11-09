/* renderer/wheel-routing.js — 滚轮归属判定（卡 tmw589wkx）
 * 为什么单独一个文件：这条规则是"纯判定"，要能被单测直接调用（app-view.js 一加载就摸 document）。
 *
 * 四行语义：
 *   Ctrl/⌘ + 滚轮                ⇒ 'zoom'      （全场景最高优先）
 *   可滚动块内、该方向还有余量      ⇒ 'scroll'    （交浏览器默认滚动，不 preventDefault）
 *   可滚动块内、已到边             ⇒ 'swallow'   （吞掉；**不穿透**成缩放画布）
 *   不可滚动块 / 普通画布          ⇒ 'zoom'
 *
 * "滚到底"的判据是**几何**（scrollTop / clientHeight / scrollHeight），不是"把默认行为拦到底"。
 */
(function (root) {
  'use strict';
  const MM = root.MM = root.MM || {};

  function wheelRouteOf(ev) {
    if (!ev) return 'zoom';
    if (ev.ctrlKey) return 'zoom';
    let el = ev.target;
    let block = null;
    while (el && el !== ev.container) {
      if (el.classList && el.classList.contains && el.classList.contains('mm-embed-block')) { block = el; break; }
      el = el.parentElement;
    }
    if (!block) return 'zoom';
    const h = typeof block.scrollHeight === 'number' ? block.scrollHeight : 0;
    const ch = typeof block.clientHeight === 'number' ? block.clientHeight : 0;
    if (h - ch <= 1) return 'zoom';                        // 不可滚动 ⇒ 缩放画布
    const down = ev.deltaY > 0;
    const canMove = down
      ? block.scrollTop + ch < h - 1
      : block.scrollTop > 0;
    return canMove ? 'scroll' : 'swallow';
  }

  MM.wheelRouteOf = wheelRouteOf;
})(typeof self !== 'undefined' ? self : this);
