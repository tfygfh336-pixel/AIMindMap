/* renderer/icons.js —— 图标底座（卡 tmwd6j21d，第一期：**只建底座，不替换既有 emoji**）
 * 12 个动作 × 3 套皮肤；线宽/线端按皮肤变：paper 1.2 round / blueprint 1.4 butt+miter / modern 1.75 round。
 * 用法：MM.icon('plus') ⇒ '<svg …>'; 颜色走 currentColor。
 */
(function () {
  var MM = (window.MM = window.MM || {});
  var STROKE = {"paper":{"w":1.2,"cap":"round","join":"round"},"blueprint":{"w":1.4,"cap":"butt","join":"miter"},"modern":{"w":1.75,"cap":"round","join":"round"}};
  var PATHS = {"menu":"M4 6h16M4 12h16M4 18h10","plus":"M12 5v14M5 12h14","close":"M6 6l12 12M18 6L6 18","arrowRight":"M5 12h14M13 6l6 6-6 6","arrowUp":"M12 5v14M8 9l4-4 4 4","table":"M5 8h14M7 8v11h10V8","square":"M4 5h16v14H4z","layers":"M12 3l9 5-9 5-9-5 9-5z","circle":"M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0","bookmark":"M6 4v16l6-4 6 4V4z","chart":"M4 17l5-6 4 4 6-8","activity":"M3 12h4l3-7 4 14 3-7h4","search":"M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4","undo":"M9 7L4 12l5 5M4 12h9a6 6 0 0 1 0 12h-1","redo":"M15 7l5 5-5 5M20 12h-9a6 6 0 0 0 0 12h1","pin":"M12 3v9M8 3h8l-1 6 3 3H6l3-3-1-6zM12 15v6","screen":"M3 5h18v11H3zM9 20h6M12 16v4","link":"M10 13a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 11a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"};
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
