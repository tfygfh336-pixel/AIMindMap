/* ============================================================
 * tests/tristate-selftest.test.js —— 三态分档的**判别力自检**（只在 TRISTATE_SELFTEST=1 时跑）
 * ------------------------------------------------------------
 * 要证明两向都成立（卡 tmw5c430i ④）：
 *   ① 造一个**真超时**（sleep 90s，超时线 2s）⇒ 它必须仍算 **真红**，不许被算成"未验"；
 *   ② 造一个**无外网**用例（标记 〔未验〕 + `ctx.skip()`）⇒ 它必须进 **未验**，不进 `通过`。
 * 平时整轮不跑（否则全量永远有一条红）。
 *
 * 复现：
 *   TRISTATE_SELFTEST=1 npx vitest run tests/tristate-selftest.test.js --pool=threads
 * 期望结尾（2026-11-07 订正）：
 *   Tests  1 failed | 1 passed | 1 skipped (3)     ← ① 真超时算红、② 进未验、③ 通过
 *   [tristate] failed=真0 ｜ 未验=0 ｜ …            ← **全 0 是对的**
 * 为什么要写"全 0 是对的"：reporter 会把**本文件的夹具**排除在分档之外（`onTestCaseResult` 里
 * `moduleId` 含 `tristate-selftest` 就 return）—— 否则它自己的靶子会把每一轮全量的数污染掉。
 * 上一版这里写的是 `failed=真1 ｜ 未验=1`，**那行永远打不出来**（两棵树实测都是全 0）；
 * 判分档要看上面那行 `Tests` 与 `[未验]` 标记行，不是看 `[tristate]`。要调试分档加 `TRISTATE_DEBUG=1`。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { noNet, NET_MARK } from './helpers/tristate.js';

const ON = process.env.TRISTATE_SELFTEST === '1';

describe.skipIf(!ON)('三态自检（只在 TRISTATE_SELFTEST=1 时跑）', () => {
  /* ① 真超时：sleep 90s，超时线 2s ⇒ 必须红（不是未验） */
  it('自检①：真超时 90s ⇒ 必须算真红', { timeout: 2000 }, async () => {
    await new Promise((r) => setTimeout(r, 90000));
    expect(true).toBe(true);
  });

  /* ② 无外网：标 〔未验〕 + skip ⇒ 必须进未验 */
  it('自检②：无外网用例' + NET_MARK, (ctx) => {
    return noNet(ctx, '自检②：无外网用例');
  });

  /* ③ 正常用例：必须仍算通过（证明分档没有把普通用例算进未验） */
  it('自检③：普通用例 ⇒ 通过', () => {
    expect(1 + 1).toBe(2);
  });
});
