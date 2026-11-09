/* ============================================================
 * src/search-trace.js —— 【T-080】检索的可观测化：统一的"检索说明"（文本一行 + `--json` 的 `trace` 字段）
 * ------------------------------------------------------------
 * ⚠️ **默认输出里没有任何耗时**（这是被 6 条回归判据打回来的教训）：
 *   `batch` 的 W25-B/W25-D、`heat-sensor` 的 B1、`search-hybrid`/`search-recall` 的 A2 都在钉
 *   "同一命令两次跑**逐字节相同**"与"**无耗时字段**"；把 `elapsedMs` 塞进默认输出 ⇒ 全部判红。
 *   ⇒ 耗时**只在显式开关**打开时出现：`--explain-time`（或环境变量 `MM_TRACE_TIME=1`）。
 *
 * 口径：
 *   ① 默认：`trace = {axis, aliases[], hitCount, top[≤5]}`（**无耗时**；字段与顺序固定）。
 *   ② `--explain-time`：多一个 `elapsedMs`（**唯一不稳定字段**），其余逐字段不变。
 *   ③ 文本档一行：`检索说明：轴=… ｜ 别名=… ｜ 命中 N 条 ｜ 前5=…`（默认档**不含**耗时）。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MMSearchTrace = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** 耗时开关：命令层把 `--explain-time` 传进来；环境变量 `MM_TRACE_TIME=1` 也认（供脚本用） */
  function timeEnabled(flag) {
    if (flag === true) return true;
    const v = String((typeof process !== 'undefined' && process.env ? process.env.MM_TRACE_TIME : '') || '').toLowerCase();
    return v === '1' || v === 'true' || v === 'yes';
  }

  /** 造 trace（默认**不含**耗时；`withTime` 才加 `elapsedMs`） */
  function build(o) {
    const src = o || {};
    const aliases = Array.isArray(src.aliases) ? src.aliases.map(String).slice().sort() : [];
    /* `ids` = 调用方给的**完整命中顺序**；`top` = 已经裁好的 trace（`line()` 会把 build 过的对象再喂回来）
     * ⇒ 两者都认，否则文本档那条行会丢 `top`（实测踩到：文本档显示「前5=（无）」而 JSON 有 4 个 id）。 */
    const ids = Array.isArray(src.ids) ? src.ids.map(String)
      : (Array.isArray(src.top) ? src.top.map(String) : []);
    const out = {
      axis: String(src.axis || ''),
      aliases: aliases,
      hitCount: Number(src.hitCount) || 0,
      top: ids.slice(0, 5)
    };
    if (timeEnabled(src.withTime)) out.elapsedMs = Math.round((Number(src.ms) || 0) * 10) / 10;
    return out;
  }

  /** 文本档那一行（默认不含耗时；空值如实写"无"） */
  function line(t) {
    const tr = build(t);
    return '检索说明：轴=' + (tr.axis || '（未标注）')
      + ' ｜ 别名=' + (tr.aliases.length ? tr.aliases.join(' / ') : '无')
      + ' ｜ 命中 ' + tr.hitCount + ' 条'
      + (('elapsedMs' in tr) ? ' ｜ 耗时 ' + tr.elapsedMs + ' ms' : '')
      + ' ｜ 前5=' + (tr.top.length ? tr.top.join(' , ') : '（无）');
  }

  /** 判据用：两次 trace 是否"除耗时外相同"（耗时字段两边都可能没有） */
  function sameExceptElapsed(a, b) {
    const strip = (x) => {
      const y = build(Object.assign({}, x, { withTime: true }));   // 补齐 elapsedMs 再删，免得"一个有、一个没有"误判
      delete y.elapsedMs;
      return JSON.stringify(y);
    };
    return strip(a) === strip(b);
  }

  return { build: build, line: line, sameExceptElapsed: sameExceptElapsed, timeEnabled: timeEnabled };
});
