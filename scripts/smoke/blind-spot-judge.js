/* ============================================================
 * scripts/vision/blind-spot-judge.js —— 两条"盲区"判据：**裁切** 与 **遮挡**（2026-11-06）
 * ------------------------------------------------------------
 * 为什么有它：图谱里那两条 ⚠️（断言 ① 的"画出来了"、断言 ③ 的"可读拒绝"）过去只判
 * `getBoundingClientRect()` 与文字内容 ⇒ 对"被裁掉"与"被盖住"是**盲的**。
 * 本工程实测过：同一元素被 `overflow:hidden` 裁掉时，rect 读数与正常显示**完全相同**；
 * 一个被工具条盖住的按钮，rect 也完全正常。⇒ 只判 rect/文字 = 结构性恒绿。
 *
 * 两条判据的**可执行定义**（都是纯函数，零 Electron / 零 I/O ⇒ 可单测、可注入）：
 *   ① `judgeClipped({ contentRect, containerRect, tol })`
 *      内容矩形必须**完整落在**容器矩形内（四边都不许超出，允许 tol px 亚像素误差）。
 *      红时点名**超出哪一边、超出多少 px**（不是"看起来被裁了"）。
 *   ② `judgeOccluded({ hitIsTarget, hitLabel, targetLabel })`
 *      在目标**中心点**做命中测试（页面侧 `document.elementFromPoint(x,y)`，判 `target.contains(hit)`），
 *      结果必须是 `true`；否则红，并点名**是谁盖住了它**（`hitLabel`，形如 `DIV#toolbar`）。
 *      为什么不在这里直接调 DOM：本模块只收"命中测试的结论"，从而能在 G3 里被单测（不用起 Electron）。
 * ============================================================ */
'use strict';

const DEFAULT_TOL = 1;

const near = (a, b, tol) => Math.abs(Number(a) - Number(b)) <= tol;

/**
 * ① 裁切判据：内容是否完整落在容器内。
 * @param {object} o
 * @param {{left,top,width,height}} o.contentRect 内容（文字块 / svg / 卡片）的真实矩形
 * @param {{left,top,width,height}} o.containerRect 容器（节点 / 面板 / 层带）的真实矩形
 * @param {number} [o.tol=1] 亚像素容差
 * @returns {{ok:boolean, why:string, overflow:object}}
 */
function judgeClipped(o) {
  const opt = o || {};
  const c = opt.contentRect, b = opt.containerRect;
  const tol = (opt.tol == null) ? DEFAULT_TOL : opt.tol;
  if (!c || !b) {
    return { ok: false, why: '裁切判据缺少矩形（content=' + JSON.stringify(c || null) + ' container=' + JSON.stringify(b || null) + '）', overflow: {} };
  }
  /* 四条边分别算：正数 = 内容**超出**容器的那一侧多少 px */
  const over = {
    left: Number(b.left) - Number(c.left),                              // 内容左边比容器左边更左 ⇒ 裁左
    top: Number(b.top) - Number(c.top),
    right: (Number(c.left) + Number(c.width)) - (Number(b.left) + Number(b.width)),
    bottom: (Number(c.top) + Number(c.height)) - (Number(b.top) + Number(b.height))
  };
  const bad = Object.keys(over).filter((k) => over[k] > tol);
  if (!bad.length) return { ok: true, why: '', overflow: over };
  return {
    ok: false,
    why: '内容被容器裁掉：' + bad.map((k) => k + ' 超出 ' + Math.round(over[k] * 100) / 100 + 'px').join('、')
      + '（容差 ' + tol + 'px；rect=' + JSON.stringify(c) + ' 容器=' + JSON.stringify(b) + '）',
    overflow: over
  };
}

/**
 * ② 遮挡判据：目标中心点的命中测试结果必须是"命中目标自己（或其后代）"。
 * @param {object} o
 * @param {boolean} o.hitIsTarget 页面侧算好的：`target.contains(document.elementFromPoint(cx,cy))`
 * @param {string} [o.hitLabel] 命中的那个元素的标签（红时报文用它点名"谁盖住了"）
 * @param {string} [o.targetLabel] 目标自己的标签（便于人读）
 * @returns {{ok:boolean, why:string}}
 */
function judgeOccluded(o) {
  const opt = o || {};
  if (opt.hitIsTarget) return { ok: true, why: '' };
  const who = opt.hitLabel || '(命中测试没给元素)';
  const me = opt.targetLabel || '(目标)';
  return {
    ok: false,
    why: '目标被别的东西盖住（不可点）：' + me + ' 的中心点命中的是 ' + who
      + ' ⇒ 真指针会落到它身上'
  };
}

module.exports = { judgeClipped, judgeOccluded, DEFAULT_TOL };
