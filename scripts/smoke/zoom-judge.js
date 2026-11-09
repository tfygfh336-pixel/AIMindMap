/* ============================================================
 * scripts/smoke/zoom-judge.js —— 「缩放真的落到视图层了吗」的**判据唯一实现**（纯函数）
 * ------------------------------------------------------------
 * 为什么单独抽出来：这条判据换过三版写法（读 style 字符串 → 量包围盒比 → 读 fdViewState），
 * 每换一次都因为是"藏在冒烟域模板字符串里、没法被单测证明"而重犯同一类错。
 * 抽成纯函数后可以钉住三件事（见 tests/zoom-judge.test.js）：
 *   ① 正常态必须过；② **摘掉 transform ⇒ 必红**（反例，防止判据自己放宽）；
 *   ③ scroll 非 0 / zoom≠3 / 未居中 都必须红。
 *
 * 输入（来自页面，均由产品自己的只读读数给）：
 *   { zoom, scaledCount, layers:[{from,tf}], scrollLeft, scrollTop, centered }
 * ============================================================ */
'use strict';

/** @returns {{ok:boolean, why:string}} */
function judgeZoom(o) {
  const v = o || {};
  const fails = [];
  const zoom = Number(v.zoom);
  if (!(Math.abs(zoom - 3) < 1e-6)) fails.push('zoom=' + v.zoom + '（期望 3）');
  const scaled = Number(v.scaledCount);
  if (!(scaled >= 1)) {
    /* 反例就是走到这里：把 transform 摘掉 ⇒ scaledCount=0 ⇒ 必红，**不许**放宽成"没有 scale 层也算过" */
    fails.push('没有任何视图层带 scale(3)（scaledCount=' + v.scaledCount + '，层='
      + JSON.stringify((v.layers || []).map((l) => (l && l.from) + '=' + ((l && l.tf) || '(空)')) ) + '）');
  }
  if (Number(v.scrollLeft) !== 0 || Number(v.scrollTop) !== 0) {
    fails.push('缩放退化成滚动（scroll=' + v.scrollLeft + ',' + v.scrollTop + '，期望 0,0）');
  }
  if (!v.centered) fails.push('「还原视图」后根节点没有回到面板中心');
  /* 【2026-11-07 补强】取样的滚动容器必须是 overflow:hidden —— 这是"平移/缩放只走 transform、
   * 绝不退化成隐藏滚动"这条契约的另一半。不判它的话 scroll=0 在任何状态下恒真
   * （容器设成 overflow:hidden 后永远滚不动），那条断言就失去了判别力。 */
  if (v.overflowY !== undefined && v.overflowY !== null && String(v.overflowY) !== 'hidden') {
    fails.push('滚动容器 overflow-y=' + v.overflowY + '（期望 hidden：缩放不许退化成滚动）');
  }
  return { ok: fails.length === 0, why: fails.join('；') };
}

module.exports = { judgeZoom: judgeZoom };
