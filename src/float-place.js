/* src/float-place.js —— 【tmwnaiy9s】悬浮栏定位（纯函数，UMD）
 * ------------------------------------------------------------
 * 老板口径（2026-11-19 16:3x）：
 *   ① 默认贴在**被选节点 / 被划的那段词**上方；
 *   ② 交互后展开仍**向上**长（不遮住内容）；
 *   ③ 撞边缘**自动翻面**：上方放不下 ⇒ 下方；靠右边缘 ⇒ 往左对齐（不出窗口）；
 *   ④ **不许抖**（同一锚点反复定位不能一会儿上一会儿下）；尺寸变了要重新避让。
 *
 * 这一层只算数：给定"锚点矩形 / 气泡尺寸 / 视口 / 间距 / 上一次落在哪一侧"，
 * 返回 `{left, top, side, clampedX}`。**不碰 DOM**，所以判据可以直接单测（不起界面）。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMFloatPlace = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const EDGE = 8;      /* 离视口边缘至少留 8px（与既有浮层一致） */
  const GAP = 8;       /* 与锚点之间 8px（老板口径"上方 8px"） */

  /** 某个方向上放得下吗？（放得下 = 整块都在视口内） */
  function fits(rect, vp) {
    return rect.top >= vp.top + EDGE && rect.top + rect.h <= vp.bottom - EDGE;
  }

  /**
   * @param {{anchor:{x:number,y:number,w:number,h:number}, size:{w:number,h:number},
   *          viewport:{top?:number,left?:number,right:number,bottom:number},
   *          gap?:number, prevSide?:('above'|'below'|null)}} o
   * @returns {{left:number, top:number, side:'above'|'below', clampedX:boolean, gap:number}}
   */
  function placeFloat(o) {
    const a = (o && o.anchor) || { x: 0, y: 0, w: 0, h: 0 };
    const s = (o && o.size) || { w: 0, h: 0 };
    const v = (o && o.viewport) || { top: 0, left: 0, right: 1200, bottom: 800 };
    const gap = (typeof (o && o.gap) === 'number') ? o.gap : GAP;
    const vLeft = typeof v.left === 'number' ? v.left : 0;
    const vTop = typeof v.top === 'number' ? v.top : 0;

    const above = { left: 0, top: a.y - gap - s.h, w: s.w, h: s.h };
    const below = { left: 0, top: a.y + a.h + gap, w: s.w, h: s.h };
    const canAbove = fits(above, { top: vTop, bottom: v.bottom });
    const canBelow = fits(below, { top: vTop, bottom: v.bottom });

    /* ④ 防抖：上一次在哪一侧，只要那一侧还放得下就**留在原侧**
     *    （否则"上方差 1px 放不下"会在两帧之间来回翻，看起来就是抖）。 */
    let side;
    const prev = (o && o.prevSide) || null;
    if (prev === 'above' && canAbove) side = 'above';
    else if (prev === 'below' && canBelow) side = 'below';
    else if (canAbove) side = 'above';
    else if (canBelow) side = 'below';
    else {
      /* 两侧都放不下：挑"空间大的那侧"，再把 top 夹进视口（宁可压一点边缘，也不要跑到屏幕外） */
      const roomAbove = a.y - vTop;
      const roomBelow = v.bottom - (a.y + a.h);
      side = roomAbove >= roomBelow ? 'above' : 'below';
    }

    let top = side === 'above' ? (a.y - gap - s.h) : (a.y + a.h + gap);
    top = Math.max(vTop + EDGE, Math.min(top, v.bottom - EDGE - s.h));

    /* ③ 左右避让：先居中；靠边就把整块夹进视口（靠右时视觉上就是"往左对齐"） */
    const vRight = v.right;
    let left = a.x + a.w / 2 - s.w / 2;
    const minLeft = vLeft + EDGE;
    const maxLeft = Math.max(minLeft, vRight - EDGE - s.w);
    const wantLeft = left;
    left = Math.max(minLeft, Math.min(left, maxLeft));
    return { left: Math.round(left), top: Math.round(top), side: side,
      clampedX: Math.abs(left - wantLeft) > 0.5, gap: gap };
  }

  return { placeFloat, EDGE, GAP };
});
