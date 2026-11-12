/* renderer/icons.js —— 图标底座（卡 tmwd6j21d，第一期：**只建底座，不替换既有 emoji**）
 * 12 个动作 × 3 套皮肤；线宽/线端按皮肤变：paper 1.2 round / blueprint 1.4 butt+miter / modern 1.75 round。
 * 用法：MM.icon('plus') ⇒ '<svg …>'; 颜色走 currentColor。
 */
(function () {
  var MM = (window.MM = window.MM || {});
  var STROKE = {"paper":{"w":1.2,"cap":"round","join":"round"},"blueprint":{"w":1.4,"cap":"butt","join":"miter"},"modern":{"w":1.75,"cap":"round","join":"round"}};
  var PATHS = {"menu":"M4 6h16M4 12h16M4 18h10","plus":"M12 5v14M5 12h14","close":"M6 6l12 12M18 6L6 18","arrowRight":"M5 12h14M13 6l6 6-6 6","arrowUp":"M12 5v14M8 9l4-4 4 4","table":"M5 8h14M7 8v11h10V8","square":"M4 5h16v14H4z","layers":"M12 3l9 5-9 5-9-5 9-5z","circle":"M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0","bookmark":"M6 4v16l6-4 6 4V4z","chart":"M4 17l5-6 4 4 6-8","activity":"M3 12h4l3-7 4 14 3-7h4"};
  function currentSkin() {
    try { return document.documentElement.getAttribute('data-skin') || 'paper'; } catch (e) { return 'paper'; }
  }
  function icon(name, size) {
    var p = PATHS[name];
    if (!p) return '';
    var s = STROKE[currentSkin()] || STROKE.paper;
    var px = size || 16;
    return '<svg width="' + px + '" height="' + px + '" viewBox="0 0 24 24" fill="none" '
      + 'stroke="currentColor" stroke-width="' + s.w + '" stroke-linecap="' + s.cap + '" '
      + 'stroke-linejoin="' + s.join + '" aria-hidden="true"><path d="' + p + '"/></svg>';
  }
  MM.icon = icon;
  MM.iconNames = function () { return Object.keys(PATHS); };
  MM.iconStroke = function () { return (STROKE[currentSkin()] || STROKE.paper).w; };
})();
