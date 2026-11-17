/* ============================================================
 * src/float-panel-metrics.js —— 悬浮面板的"宽度 / 拖动块尺寸"纯算法（零 DOM）
 * ------------------------------------------------------------
 * 卡 tmwemsexx（老板 5 条投诉）。病根在这里：
 *   · `applyWidth()` 里有一段"不许与折叠按钮相交"的夹取，但那个按钮 `#mm-floatbar-tb-toggle`
 *     是**面板自己的子元素**（`position:absolute; right:2px`）⇒ `room = tgL - 8 - tbL`
 *     恒 ≈ `w - 28 < w` ⇒ **每次调用都把宽度再减 28px**。于是：
 *       拖到边上缩窄后拖回 ⇒ 宽度不会恢复（只在缩窄，没有"恢复"路径）；
 *       随手一拖（离边很远）⇒ 也缩窄（判据用的是"自己的按钮"，不是"出界"）。
 *   · 拖动块尺寸在折叠态写 `24×24`、展开态写 `''`（删掉内联声明）⇒ 展开后回落到样式表里的值，
 *     与折叠前不是同一个数（老板："折叠再展开一次，拖动块突然变大"）。
 *
 * 口径（本文件是唯一实现处）：
 *   1. **用户宽度 userW 是常量**（默认面板宽），自动缩窄只是**临时视觉**：
 *      缩窄量 = 面板右缘超出可用宽的量（`left + userW - avail`），拖回去 ⇒ 缩窄量归 0 ⇒ 宽度自动恢复。
 *   2. **只有真出界才缩**（overflow > 0）；离边远 = 不缩。阈值 = 0（"出界"本身就是阈值）。
 *   3. 缩窄有下限 minW（内容最小宽），并回报 `clamped` 让调用方知道"缩到底了"。
 *   4. 拖动块尺寸**只由 (面板类型, 折叠态) 决定**，两个分支都写同一组常量，绝不写空串。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMFloatPanelMetrics = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* 拖动块尺寸台账：横条（选项栏）宽>高，竖条（画布工具栏）高>宽。
   * 折叠态允许**小一档**，但必须是固定常量（不随"当前面板宽/高"变）——这是 B1-b / B1-e 的根治点。 */
  var HANDLE = {
    /* 【tmweupeia】选项栏：老板「拖动按钮太大」+「折叠态与原有 UI 重叠」⇒ 44×32/44×18 改成 32×24/24×24
     * （折叠面板只有 50–62px 宽，44 宽的手柄会压住右下角折叠按钮：实测手柄右缘 57 > 按钮左缘 53）。 */
    toolbar: { expanded: { w: 32, h: 24 }, collapsed: { w: 24, h: 24 } },
    /* 【tmweupiag】画布工具栏这一侧老板说「拖动按钮太大」：32×44 / 24×24 → 26×36 / 20×20（图标仍 12px，视觉不变、只收可点区）。 */
    drawbar: { expanded: { w: 26, h: 36 }, collapsed: { w: 20, h: 20 } }
  };

  /* 【tmwk1pmdn】三个悬浮面板（选项栏 / 画布工具栏 / 小地图）的**折叠按钮**统一范式：
   *   正方形 22×22、贴面板右下内缘 2px、圆角走 --r-chip；
   *   图标只有两个字形：展开态 ▾（点了收起）、折叠态 ▸（点了展开）；
   *   视觉：透明底 + 1px --border、hover 换 --hover 底 / --ink 字、active 用 --line。
   * 这是**唯一**尺寸来源（样式表若要写死，必须与本表一致；JS 侧一律从 handleSize/collapseSize 取）。 */
  var COLLAPSE = { size: 22, inset: 2 };
  function collapseSize() { return { size: COLLAPSE.size, inset: COLLAPSE.inset }; }

  function handleSize(kind, collapsed) {
    var k = HANDLE[kind] ? kind : 'toolbar';
    var v = collapsed ? HANDLE[k].collapsed : HANDLE[k].expanded;
    return { w: v.w, h: v.h };
  }

  /**
   * 面板宽度决策。
   * @param {{userW:number, avail:number, left:number, minW?:number}} o
   *   userW 用户宽度（常量）；avail 可用宽（pageWidth − 边距）；left 当前左缘；minW 内容最小宽
   * @returns {{width:number, overflow:number, clamped:boolean, right:number}}
   */
  function panelWidth(o) {
    var userW = Math.max(1, Number(o && o.userW) || 1);
    var avail = Math.max(1, Number(o && o.avail) || 1);
    var left = Math.max(0, Number(o && o.left) || 0);
    var minW = Math.max(1, Number(o && o.minW) || 1);
    /* 先看"用户宽度"是否本身就超过可用宽（窗口/侧栏太窄）⇒ 那是硬约束，不是位置问题 */
    var cap = Math.min(userW, avail);
    /* 再看位置：右缘超出多少 ⇒ 只缩这么多（临时视觉），拖回去就恢复 */
    var overflow = Math.max(0, Math.round(left + cap - avail));
    var width = Math.max(Math.min(minW, cap), cap - overflow);
    /* 位置也要回推：右缘绝不越过可用宽（否则面板自己的折叠按钮会被 overflow 裁掉 = B1-d）。
     * 宽度缩到底还不够时，把 left 往回推 —— 调用方照 left 写回样式即可。 */
    var maxLeft = Math.max(0, avail - width);
    var finalLeft = Math.min(left, maxLeft);
    return { width: width, left: finalLeft, overflow: overflow,
      clamped: width < cap && width === Math.min(minW, cap), right: finalLeft + width };
  }

  return { handleSize: handleSize, collapseSize: collapseSize, COLLAPSE: COLLAPSE, panelWidth: panelWidth, HANDLE: HANDLE };
});
