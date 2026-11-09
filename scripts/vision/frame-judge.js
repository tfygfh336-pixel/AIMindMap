/* ============================================================
 * scripts/vision/frame-judge.js —— 真帧（截图）验收的**唯一判据**（2026-11-06 起）
 * ------------------------------------------------------------
 * 为什么有它（实测的假证据案例）：小窗 11 张真帧，数量齐（12 个 PNG）、exit 0、
 * 墨迹比 0.03–0.08 全部"过"，但看图 —— ①形状那张 **412 B 全空白**；②05/08/09 三张
 * **裁的是同一片区域**（节点压盖、框没对准）；③小窗里 **bar 无柱、pie 无扇**。
 * ⇒ 「文件在 + 墨迹比 > 阈值」**不构成**"画出来了"。
 *
 * 两条硬判据（缺一条就红）：
 *   ① **裁到的就是目标**：截图裁框 `shotRect` 与目标节点 `targetRect` 对拍（默认 ±2px）；
 *   ② **成形**：**图形元素计数**必须齐（bar 的柱数 / pie 的扇数 / 形状的 polygon 数 …），
 *      不是像素占比。
 * 墨迹比（`inkRatio`）只当**辅助**：回答"这一帧不是全白"，不能单独定阳。
 *
 * 本模块是**纯函数**（零 Electron、零 I/O）⇒ 能在 G3 单测里证明"三种假证据都会红"。
 * ============================================================ */
'use strict';

const DEFAULT_TOL = 2;

/** 矩形对拍：四条边都在 ±tol 内 */
function rectMatches(a, b, tol) {
  if (!a || !b) return false;
  const t = (tol == null) ? DEFAULT_TOL : tol;
  const near = (x, y) => Math.abs(Number(x) - Number(y)) <= t;
  return near(a.left, b.left) && near(a.top, b.top)
    && near(a.width, b.width) && near(a.height, b.height);
}

/**
 * 判一张真帧是不是"真的画出了目标"。
 * @param {object} o
 * @param {{left,top,width,height}} o.shotRect   截图实际裁到的区域（页面坐标）
 * @param {{left,top,width,height}} o.targetRect 目标节点的真实矩形
 * @param {object} o.counts  图形元素计数，形如 `{ bar: 3, sector: 0 }`；**每项都必须 > 0**
 * @param {number} [o.inkRatio] 墨迹比（只作辅助读数，不参与定阳）
 * @param {number} [o.tol=2] 矩形容差（px）
 * @returns {{ok:boolean, why:string, checks:object}}
 */
function judgeFrame(o) {
  const opt = o || {};
  const tol = (opt.tol == null) ? DEFAULT_TOL : opt.tol;
  const counts = opt.counts || {};
  const keys = Object.keys(counts);
  const zero = keys.filter((k) => !(Number(counts[k]) > 0));
  const rectOk = rectMatches(opt.shotRect, opt.targetRect, tol);
  const countsOk = keys.length > 0 && zero.length === 0;
  const ok = rectOk && countsOk;
  const why = ok ? ''
    : (!rectOk ? ('截图裁到的区域不是目标节点（shot=' + JSON.stringify(opt.shotRect || null)
        + ' target=' + JSON.stringify(opt.targetRect || null) + '，容差 ±' + tol + 'px）')
      : ('图形元素没成形（缺：' + zero.map((k) => k + '=' + counts[k]).join('、')
        + (keys.length ? '' : '计数一项都没给') + '）'));
  return {
    ok: ok, why: why,
    checks: {
      rect: rectOk, counts: countsOk, zero: zero,
      inkRatio: (opt.inkRatio == null ? null : opt.inkRatio)   // 只回报，不参与判定
    }
  };
}

module.exports = { judgeFrame, rectMatches, DEFAULT_TOL };
