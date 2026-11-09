/* ============================================================
 * scripts/smoke/exec-timeout.js —— `ctx.exec` 的**超时护栏**（唯一实现）
 * ------------------------------------------------------------
 * 为什么必须有它（2026-11-05 实测）：`webContents.executeJavaScript(js)` 返回的 promise
 * **只在渲染进程回一条结果时才 settle**。而页面里一段 `new Promise(res => setTimeout(...))`
 * 的回调里如果抛异常（例如 `jmnode` 没找到 ⇒ `querySelector` 命中 null ⇒ `.click()` 抛错），
 * 那个 Promise **永远不会 settle** —— 表现得就像"死等"。
 * 域 05 就是这样把整轮吃光的：7 条断言各卡 180s（`end≈180007ms ok=false`），21 分钟撞满跑手的
 * 25 分钟上限，`exit=null`，**总计行与 FAIL 清单一条都没出**。
 *
 * 判据口径（本文件只做这一件事，语义必须能单测）：
 *   · 到点 ⇒ **拒绝**，错误消息里带三个读数：跑了多久 / 上限多少 / JS 开头 80 字；
 *   · 不到点 ⇒ 原样透传（成功值或原始错误，不改一个字节）；
 *   · 超时之后底层 promise 的落定**不许冒成 unhandledRejection**（race 已接管它）。
 * ============================================================ */
'use strict';

/** 默认上限（毫秒）。可用 `MM_SMOKE_EXEC_TIMEOUT_MS` 覆盖（正数才认，非法值落回默认，不静默当 0）。 */
const DEFAULT_MS = 30000;

function resolveMs(raw, fallback) {
  const n = Number(raw);
  return (Number.isFinite(n) && n > 0) ? n : fallback;
}

/**
 * 给一个 promise 加"到点必失败"的护栏。
 * @param {Promise|*} p 被护栏的 promise（非 promise 会被 Promise.resolve 包一层）
 * @param {number} ms 上限毫秒
 * @param {string} [describe] 人读的现场描述（一般传那段 JS 的开头，会截断到 80 字）
 * @param {function} [probe] 可选的现场探针：超时时调一次，返回值拼进错误消息（例如渲染进程死活）
 * @returns {Promise} 到点拒绝（Error，message 含读数）；否则透传
 */
function raceTimeout(p, ms, describe, probe) {
  const limit = resolveMs(ms, DEFAULT_MS);
  const started = Date.now();
  const label = String(describe == null ? '' : describe).replace(/\s+/g, ' ').slice(0, 80);
  let timer = null;
  const guard = new Promise((_res, rej) => {
    timer = setTimeout(() => {
      let live = 'unknown';
      if (typeof probe === 'function') {
        try { live = String(probe()); } catch (e) { live = 'probe-threw:' + ((e && e.message) || e); }
      }
      rej(new Error('ctx.exec 超时：已等 ' + (Date.now() - started) + 'ms（上限 ' + limit + 'ms）'
        + ' ｜渲染进程=' + live + ' ｜JS 开头=' + (label || '(空)')));
    }, limit);
    /* 不让护栏自己吊住进程：整轮该结束就结束（与 `_wait.js` 里的 sleep 同一处理）。 */
    if (timer && typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([Promise.resolve(p), guard]).then(
    (v) => { if (timer) clearTimeout(timer); return v; },
    (e) => { if (timer) clearTimeout(timer); throw e; }
  );
}

module.exports = { raceTimeout, DEFAULT_MS, resolveMs };
