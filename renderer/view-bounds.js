/* renderer/view-bounds.js — 缩放/平移的边界与锚定数学（卡 tmw58opkh）
 * 纯函数，无 DOM：视图用一个 `{s, x, y}`（屏幕坐标 = 世界坐标 × s + (x,y)）。
 * 三条规则：
 *   ① 缩放夹取 0.1–4.0（越界静默夹住，不弹窗）；
 *   ② 缩放锚定光标：光标下的世界点缩放前后屏幕坐标不变；
 *   ③ 平移边界：内容与视口至少保留 50%（沿两轴分别算；内容比视口小时按内容自身尺寸算）。
 */
(function (root) {
  'use strict';
  const MM = root.MM = root.MM || {};
  const MIN = 0.1, MAX = 4.0, KEEP = 0.5;

  function clampScale(s) {
    s = Number(s);
    if (!isFinite(s)) return 1;
    return Math.max(MIN, Math.min(MAX, s));
  }

  /** 围绕 (px,py)（视口内坐标）缩放 factor 倍，返回新的 {s,x,y}。 */
  function zoomAt(view, px, py, factor) {
    const v = view || { s: 1, x: 0, y: 0 };
    const f = (Number(factor) > 0) ? Number(factor) : 1;
    const s2 = clampScale(v.s * f);
    const k = s2 / v.s;
    return { s: s2, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
  }

  /** 世界点 (wx,wy) 在视图里的屏幕坐标。 */
  function toScreen(view, wx, wy) {
    return { x: wx * view.s + view.x, y: wy * view.s + view.y };
  }

  /** 平移边界：把 `{s,x,y}` 夹到"内容至少有 50% 留在视口内"。
   *  @param bbox 世界坐标里的内容包围盒 `{x,y,w,h}`
   *  @returns `{x,y,clampedX,clampedY}`（clamped* 表示这一轴被夹过） */
  function clampTranslate(view, bbox, vw, vh) {
    const v = { s: clampScale(view.s), x: Number(view.x) || 0, y: Number(view.y) || 0 };
    const out = { x: v.x, y: v.y, clampedX: false, clampedY: false };
    if (!bbox || !vw || !vh) return out;
    const axis = (b0, size, viewport, tx) => {
      const screenSize = size * v.s;
      if (screenSize <= viewport * KEEP) {
        /* 内容比"半个视口"还小：允许自由移动，但**中心必须留在中间带**
         * （[25%, 75%] 视口）——拖不到完全看不见，也不会被硬拽回正中卡住。 */
        const centerMin = viewport * 0.25, centerMax = viewport * 0.75;
        const off = b0 * v.s + screenSize / 2;
        const lo = centerMin - off, hi = centerMax - off;
        return Math.max(lo, Math.min(hi, tx));
      }
      const need = viewport * KEEP;                          // 要求保留的重叠像素
      const lo = need - b0 * v.s - screenSize;               // 左/上边界
      const hi = viewport - need - b0 * v.s;                 // 右/下边界
      if (lo > hi) return (lo + hi) / 2;
      return Math.max(lo, Math.min(hi, tx));
    };
    const nx = axis(bbox.x, bbox.w, vw, v.x);
    const ny = axis(bbox.y, bbox.h, vh, v.y);
    out.clampedX = Math.abs(nx - v.x) > 0.5;
    out.clampedY = Math.abs(ny - v.y) > 0.5;
    out.x = nx; out.y = ny;
    return out;
  }

  MM.viewBounds = { MIN, MAX, KEEP, clampScale, zoomAt, toScreen, clampTranslate };
})(typeof self !== 'undefined' ? self : this);
