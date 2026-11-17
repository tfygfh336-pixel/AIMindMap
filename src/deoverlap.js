'use strict';
/* src/deoverlap.js —— 画布"盒子不许互相遮挡"的**纯函数求解器**（卡 tmwkq9yyo）
 * ============================================================
 * 为什么单独成一个模块：算法要能被**单测复跑**（不依赖 Electron / DOM），
 * 渲染层只负责"量尺寸 → 调用它 → 把 offset_y 写回"。
 *
 * 输入：一组盒子 `{x, y, w, h, dir}`（dir = 左/右/中，两侧 y 轴互不相干）与最小间隙 gap。
 * 输出：每个盒子需要**向下平移**的量（同一父子的子树会跟着一起动，这一层由调用方保证），
 *       以及迭代次数/是否收敛。
 *
 * 算法（扫描 + 迭代到不动点）：
 *   1. 按 dir 分组，各组内按 y 升序；
 *   2. 扫一遍：若当前盒顶 < 上一个盒底 + gap ⇒ 把它下推 (差值)，更新 lastBottom；
 *   3. 重复整轮直到**没有任何一对相交**或到达迭代上限（推一个盒可能撞到下一个，所以要迭代）；
 *   4. 返回最大下推量（调用方用它判断"要不要真的改布局"）。
 * 收敛性：每次推都是单调向下、且下界被上一个盒底钳住 ⇒ 有限步内必然无重叠（最坏 O(n²) 轮，
 * 上限设成 n*2+8 足够；正常图 2–3 轮）。
 */
function overlaps(a, b, gap) {
  var g = typeof gap === 'number' ? gap : 0;
  var ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  var oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return ox > 0 && oy > -(g - 0.0001) - 0.0001 ? (ox > 0 && oy > 0) : false;
}

/** 统计相交对与总面积（验收读数用；gap=0 才是"真重叠"） */
function stats(boxes, gap) {
  var g = typeof gap === 'number' ? gap : 0;
  var pairs = 0, area = 0, worst = 0;
  for (var i = 0; i < boxes.length; i++) {
    for (var j = i + 1; j < boxes.length; j++) {
      var a = boxes[i], b = boxes[j];
      var ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + g;
      var oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + g;
      if (ox > 0 && oy > 0) {
        pairs++;
        var s = g > 0 ? (ox - g) * (oy - g) : ox * oy;
        area += Math.max(0, s);
        worst = Math.max(worst, Math.max(0, s));
      }
    }
  }
  return { pairs: pairs, area: Math.round(area), worst: Math.round(worst) };
}

/**
 * @param {Array<{x:number,y:number,w:number,h:number,dir?:number}>} boxes
 * @param {{gap?:number, maxPass?:number}} [opts]
 * @returns {{offsets:number[], passes:number, converged:boolean, pairs:number, area:number}}
 */
function solve(boxes, opts) {
  var o = opts || {};
  var gap = typeof o.gap === 'number' ? o.gap : 8;
  var maxPass = typeof o.maxPass === 'number' ? o.maxPass : Math.max(64, boxes.length * 4 + 16);
  var offs = boxes.map(function () { return 0; });
  var work = boxes.map(function (b, i) { return { x: b.x, y: b.y, w: b.w, h: b.h, dir: b.dir || 0, i: i }; });

  if (stats(work).pairs === 0) return { offsets: offs, passes: 0, converged: true, pairs: 0, area: 0 };

  /* 【统一成一组】左右两侧在画布上 x 区间本来就不相交（根在中间），按 dir 分组反而会
   * 漏掉"跨侧 x 重叠"的极端情况；这里统一按 x 是否交叠来判断，dir 只作为排序稳定项。 */
  var byDir = { 0: work.slice() };

  for (var pass = 0; pass < maxPass; pass++) {
    var movedThisPass = false;
    Object.keys(byDir).forEach(function (d) {
      var list = byDir[d].sort(function (a, b) { return (a.y - b.y) || (a.x - b.x); });
      var placed = [];
      for (var k = 0; k < list.length; k++) {
        var b = list[k];
        /* 只跟**在 x 上真的有交叠**的已放置盒子比较 —— 不同列的盒子互不影响
         * （不然会把整棵树按节点顺序往下推，越推越离谱，也永远收敛不到"最小位移"）。 */
        /* 反复收敛：往下推之后可能又撞上更靠下的盒子 ⇒ 对同一个盒子迭代到不再相交（有界）。 */
        for (var guard = 0; guard < 64; guard++) {
          var need = -Infinity;
          for (var q = 0; q < placed.length; q++) {
            var p2 = placed[q];
            if (p2.x < b.x + b.w && p2.x + p2.w > b.x) need = Math.max(need, p2.y + p2.h + gap);
          }
          if (need === -Infinity || b.y >= need) break;
          var delta = Math.round((need - b.y) * 100) / 100;
          b.y += delta;
          offs[b.i] += delta;
          movedThisPass = true;
        }
        placed.push(b);
      }
    });
    var s2 = stats(work);
    if (s2.pairs === 0) return { offsets: offs, passes: pass + 1, converged: true, pairs: 0, area: 0 };
    if (!movedThisPass) break;
  }
  var fin = stats(work);
  return { offsets: offs, passes: pass, converged: fin.pairs === 0, pairs: fin.pairs, area: fin.area };
}


try { if (typeof module !== "undefined" && module.exports) module.exports = { solve: solve, stats: stats, overlaps: overlaps }; } catch (e) { /* 浏览器直接 <script> 加载时没有 module */ }

/* 供渲染层（<script> 直接加载）使用：同一个实现，不许在浏览器侧再写第二份。 */
try { if (typeof window !== "undefined") { window.MMDeoverlap = { solve: solve, stats: stats, overlaps: overlaps }; } } catch (e) { /* 非浏览器环境 */ }
