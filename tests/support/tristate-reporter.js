/* ============================================================
 * tests/support/tristate-reporter.js —— 把全量结果分成两行：`failed=真N ｜ 未验=M`
 * ------------------------------------------------------------
 * 为什么需要：`vitest` 原生的三态是"通过/失败/跳过"，但"跳过"里混着两件不同的事：
 *   · 压根没打算跑（`it.skip`）
 *   · **跑不了所以没验**（无外网 / 依赖缺失）—— 这一档必须显式打出来
 * 口径：
 *   · `未验` = 名字带 `〔未验〕` 标记的用例（`tests/helpers/tristate.js` 的 NET_MARK）；
 *   · `真红` = failed 里去掉带标记的那些；
 *   · 普通 skipped（不带标记）单独报数，不混进前两个数。
 * 输出（整轮结束时一行）：
 *   `[tristate] failed=真N ｜ 未验=M ｜ 跳过(非未验)=K ｜ 通过=P`
 * 判别力：真超时（sleep 90s）仍进 `真红`；无网用例进 `未验`、绝不进 `通过`。
 * ============================================================ */
'use strict';

const MARK = '〔未验〕';

class TristateReporter {
  constructor() { this.reset(); }
  reset() { this.byState = new Map(); this.reasons = []; }

  /** vitest 5：每条用例结束 */
  onTestCaseResult(tc) {
    /* 自检夹具（tests/tristate-selftest.test.js）不计入全量分档：它是判据的靶子，不是产品用例 */
    const mid = String((tc.module && (tc.module.moduleId || tc.module.id)) || '');
    if (mid.indexOf('tristate-selftest') >= 0 || String(tc.name || '').indexOf('自检') === 0) return;
    if (process.env.TRISTATE_DEBUG === "1") { console.log("[dbg2] keys=" + Object.keys(tc).join(",") + " name=" + tc.name + " state=" + (typeof tc.result === "function" ? JSON.stringify(tc.result()) : JSON.stringify(tc.result)).slice(0,80)); }
    const r = typeof tc.result === "function" ? (tc.result() || {}) : (tc.result || {});
    const state = r.state || tc.mode || "unknown";
    const name = String(tc.name || "");
    const unverified = name.indexOf(MARK) >= 0;
    const key = state + (unverified ? "+未验" : "");
    this.byState.set(key, (this.byState.get(key) || 0) + 1);
    if (unverified) this.reasons.push(name.replace(MARK, "").trim());
  }

  /** vitest 5：整轮结束 —— 只用 onTestCaseResult 累计的计数，不重复遍历 */
  onTestRunEnd() {
    this.print();
  }

  print() {
    const get = (k) => this.byState.get(k) || 0;
    const failedAll = get('failed');
    const failedUnver = get('failed+未验');
    const passedAll = get('passed');
    const passedUnver = get('passed+未验');
    const skippedAll = get('skipped') + get('skipped+未验') + get('pending');

    const unverified = failedUnver + passedUnver + get('skipped+未验');
    const realFailed = Math.max(0, failedAll - failedUnver);
    const passed = Math.max(0, passedAll - passedUnver);

    console.log('\n[tristate] failed=真' + realFailed + ' ｜ 未验=' + unverified
      + ' ｜ 跳过(非未验)=' + skippedAll + ' ｜ 通过=' + passed);
    if (unverified) console.log('[tristate] 未验清单（' + unverified + ' 条）：' + this.reasons.join(' / '));
  }
}

module.exports = TristateReporter;
module.exports.default = TristateReporter;
