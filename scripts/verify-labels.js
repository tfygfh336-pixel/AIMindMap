/* ============================================================
 * scripts/verify-labels.js —— `failedGate` 的**人话翻译**（唯一实现）
 * ------------------------------------------------------------
 * 为什么单独成文件（2026-10-31）：「上次全链失败于 X」这句话有**两个打印点** ——
 *   `scripts/verify.js`（人跑 verify 看到的那行）与 `scripts/docs-registry-check.js`
 *   （G8 / `npm run check:docs`，**每次 verify 都跑**）。
 *   翻译原先只写在 verify.js 里 ⇒ G8 那边把 `BUDGET` / `PLAN` **原值**打给人看：
 *   同一句话两处表达、只有一处被翻译（实测缺口见 `.review/20261031-交叉复核/README.md` U1）。
 * ⚠️ 为什么是"抽公共件"而不是让 G8 去 require verify.js：`scripts/verify.js` 已经
 *   `require('./docs-registry-check.js')` ⇒ 反向 require **会成环**。本模块**零依赖**
 *   （不读盘、不 require 任何别的脚本）⇒ 两个打印点都能安全 require。
 * ⚠️ 判据在 `tests/verify-budget.test.js`（静态：两个打印点都必须 require 本模块、谁都不许
 *   自己再定义一份；注入：删掉下面 `BUDGET` 那一支 ⇒ 两处同时露原值 ⇒ 断言必红）。
 * ============================================================ */
'use strict';

/**
 * 记录里 `failedGate` 的**人话**（只影响打印，不影响判定与退出码）。
 * 为什么要翻译（2026-10-30）：`failedGate` 除了门禁 ID，还多了两个**非门禁**的成因
 * —— `BUDGET`（预算超线）/ `PLAN`（改动面分叉）。不翻译的话，读者会以为链上有一个叫
 * `BUDGET` 的门禁，或者以为"失败于 ?"是记录坏了 —— 两者都会把人引到错的方向。
 * ⚠️ 值本身**不改**（`last-verify.json` 里仍写 `BUDGET` / `PLAN`）：机器读的是那个值，
 * 翻译只在这一处做，免得两份口径。
 */
function failedGateLabel(run) {
  const g = run && run.failedGate ? String(run.failedGate) : '';
  if (g === 'BUDGET') return '预算守卫（门禁全绿，只是某一步超了它的预算线）';
  if (g === 'PLAN') return '改动面分叉（门禁全绿，但"计划 = 实跑"不成立）';
  return g || '?';
}

module.exports = { failedGateLabel };
