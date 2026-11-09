/* ============================================================
 * src/keyframes.js —— 时间轴关键帧的**规则那一半**（纯函数：不做 I/O）
 * ------------------------------------------------------------
 * 卡 tmw7kl96u。主进程的保存路径（`main.js` 的 `scheduleKeyframe`）与本仓的补帧脚本
 * （`scripts/seal-frames.js`）**共用这一份**，避免"两处各定一个频率"。
 *
 * 规则（每条都有实测依据，理由见卡与下表）：
 *   · **按载荷大小分档**：> 2MB 的项目每 **50** rev 一帧，其余每 **10** rev 一帧。
 *     依据：实测 17 个项目合计 10MB，`comnet` 单项目 8.4MB ⇒ "每 10 rev 一帧"在大项目上
 *     就是每帧 8.4MB，总增量远超 4MB 预估，主要被大项目吃掉。
 *   · **首个帧无条件落**：没有任何帧时，那一 rev 一定写 —— 否则小 rev 区间将永远没有锚点。
 *   · **幂等**：同一 rev 已有帧就不再写（重复保存不会堆等价文件）。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.MMKeyframes = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const BIG_BYTES = 2 * 1024 * 1024;
  const STEP_BIG = 50;
  const STEP_SMALL = 10;

  /** 该项目的帧间隔（按**载荷字节数**判，不按项目名判） */
  function stepFor(payloadBytes) {
    return Number(payloadBytes) > BIG_BYTES ? STEP_BIG : STEP_SMALL;
  }

  /** 帧文件名（唯一命名处） */
  function frameName(rev) {
    return 'rev-' + Number(rev) + '.json';
  }

  /**
   * 这一次要不要写帧。
   * @param {{rev:number, payloadBytes:number, existing:string[]}} o
   *   `existing` = 目录里已有的帧文件名（用来判"首个帧"与幂等）
   * @returns {{write:boolean, step:number, reason:string}}
   */
  function decide(o) {
    const opt = o || {};
    const rev = Number(opt.rev);
    const step = stepFor(opt.payloadBytes);
    const existing = Array.isArray(opt.existing) ? opt.existing : [];
    if (!isFinite(rev) || rev <= 0) return { write: false, step: step, reason: 'bad-rev' };
    if (existing.indexOf(frameName(rev)) >= 0) return { write: false, step: step, reason: 'exists' };
    if (!existing.length) return { write: true, step: step, reason: 'first' };
    if (rev % step !== 0) return { write: false, step: step, reason: 'not-on-step' };
    return { write: true, step: step, reason: 'on-step' };
  }

  return { BIG_BYTES: BIG_BYTES, STEP_BIG: STEP_BIG, STEP_SMALL: STEP_SMALL,
    stepFor: stepFor, frameName: frameName, decide: decide };
});
