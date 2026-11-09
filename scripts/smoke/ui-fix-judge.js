/* ============================================================
 * scripts/smoke/ui-fix-judge.js —— 「侧栏 ➖/❌ 浮层化后画布变宽」的**判据唯一实现**（纯函数）
 * ------------------------------------------------------------
 * 为什么单独抽出来：这条断言以前写在域 68 里，只有"跑一次看结果"，**判据本身没法被证明**。
 * 抽成纯函数后：三态逻辑（PASS / FAIL / 未验证）能在 G3 里被单测钉住，且**坏值必须红**。
 *
 * 判据（三态，缺一不可）：
 *   · `railWidth` 读不到（undefined/null）或 **> 0** ⇒ **unverified**（"浮层化未落地"）
 *     —— ⚠️ 读不到一律当"未落地"，**绝不**默认通过（读不到 = 没证据）。
 *   · `railWidth === 0` 且 `canvasW >= minWidth`（默认 1032 = 改前 1004 + 28）⇒ PASS
 *   · `railWidth === 0` 但 `canvasW < minWidth` ⇒ FAIL（差多少要写出来）
 * ============================================================ */
'use strict';

const DEFAULT_MIN = 1032;   // 改前基线 1004 + 28（一颗按钮宽的典型值）

/**
 * @param {object} o
 * @param {number} o.canvasW 画布可用宽度（`#mindmap-container` 的 rect.width）
 * @param {number|null|undefined} o.railWidth 侧栏控制栏（rail）占宽；0 = 已浮层化
 * @param {number} [o.minWidth=1032]
 * @returns {{verdict:'pass'|'fail'|'unverified', ok:boolean, why:string, gap:number}}
 */
function judgeUifix(o) {
  const opt = o || {};
  const canvasW = Number(opt.canvasW);
  const minW = Number.isFinite(Number(opt.minWidth)) ? Number(opt.minWidth) : DEFAULT_MIN;
  const rail = opt.railWidth;
  const railKnown = rail !== null && rail !== undefined && Number.isFinite(Number(rail));
  const gap = Math.max(0, minW - (Number.isFinite(canvasW) ? canvasW : 0));

  if (!railKnown || Number(rail) > 0) {
    return {
      verdict: 'unverified',
      ok: false,
      why: '控制栏仍独占 ' + (railKnown ? Number(rail) + 'px' : '（读不到）')
        + ' ⇒ 浮层化未落地；现画布 ' + (Number.isFinite(canvasW) ? canvasW : '?') + 'px，需 ≥' + minW + 'px（差 ' + gap + 'px）',
      gap: gap
    };
  }
  if (!Number.isFinite(canvasW)) {
    return { verdict: 'unverified', ok: false, why: '画布宽度读不到（canvasW=' + JSON.stringify(opt.canvasW) + '）', gap: gap };
  }
  if (canvasW >= minW) {
    return { verdict: 'pass', ok: true, why: '', gap: 0 };
  }
  return {
    verdict: 'fail',
    ok: false,
    why: '控制栏已不占列，但画布只有 ' + canvasW + 'px（需 ≥' + minW + 'px，差 ' + gap + 'px）',
    gap: gap
  };
}

module.exports = { judgeUifix, DEFAULT_MIN };
