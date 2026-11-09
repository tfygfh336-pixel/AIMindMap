/* ============================================================
 * src/heat-badge.js —— 节点热度徽标的**纯逻辑那一半**（零 DOM、零 I/O、零时钟）
 * ------------------------------------------------------------
 * 卡 tmw78u9jy「节点热度」。它只回答三件事，界面层只照它画：
 *   ① 这个节点**该不该出徽标**：`listed` 为假（窗口内没有任何访问）⇒ **不出**（element count = 0），
 *      **绝不显示 0** —— "没被访问过"与"热度是 0"是两件事（`src/heat.js` 的 `NO_VISIT_REASON` 同口径）；
 *   ② 徽标上**两条数是分开的**：`human` / `ai` 各自 `{heat, rank, visits}`，**不许合并成一个数**
 *      （裁决一：人与 AI 是两条榜，合并就是把两种关注混成一个不可解释的分）。
 *   ③ 按热度排序时的**顺序**：`sortOrder(ids, heatOf, who)` —— 只对**同一父节点下的兄弟**排序，
 *      heat 高的在前；没有读数的排最后；**稳定**（同分保持原相对次序）。
 *
 * ## 与 `src/heat.js` 的 `SEARCH_RANK` 的关系（写清，别混）
 *   `SEARCH_RANK` / `searchBoost` 是**检索**用的：一次查询的命中列表里，"热度拉满"的命中最多能
 *   上浮几位。它是**局部位移上界**，随命中数变化，且只在有查询时才存在。
 *   本文件的排序是**持久视图顺序**：没有查询、没有上浮上限，比的是同一父节点下兄弟的**绝对热度**。
 *   ⇒ 两者**故意不同**：拿 `searchBoost` 当排序键会让"每次搜索后树序都变一点"，那不是排序，是抖动。
 *   同一条纪律的另一面：**两条热度的数值只能来自 `heatProfile()`**，本文件不算分位、不算加权。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.MMHeatBadge = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const HIDDEN_REASON = 'no-visit-in-window';

  /** 一条榜的读数（只留展示需要的三个字段；没有就 null） */
  function one(row, who) {
    if (!row || row.listed !== true) return null;
    return { who: who, heat: Number(row.heat) || 0, rank: row.rank === undefined ? null : row.rank,
      visits: Number(row.visits) || 0 };
  }

  /**
   * 徽标该不该出、上面写什么。
   * @param {object} profile `heatProfile()` 的返回值（人/ai 两条）
   * @returns {{visible:boolean, human:object|null, ai:object|null, reason:string}}
   *   `visible === false` ⇒ 调用方必须**把徽标元素从 DOM 里去掉**（不是 `textContent='0'`、不是灰掉）
   */
  function badgeFor(profile) {
    const p = profile || {};
    const h = one(p.human, 'human');
    const a = one(p.ai, 'ai');
    const visible = !!(h || a);
    return { visible: visible, human: h, ai: a, reason: visible ? 'listed' : HIDDEN_REASON };
  }

  /** 徽标上要不要写"人"这一条（两条独立：只有一条有数据时另一条不画，也不补 0） */
  function partsOf(badge) {
    const b = badge || {};
    const out = [];
    if (b.human) out.push({ who: 'human', text: String(b.human.heat) });
    if (b.ai) out.push({ who: 'ai', text: String(b.ai.heat) });
    return out;
  }

  /**
   * 同一父节点下兄弟的排序：热度高的在前；没有读数的排最后；**稳定**（同分保持原次序）。
   * @param {string[]} ids 兄弟节点 id（原顺序）
   * @param {function(string):number|null} heatOf 取某节点在**指定一侧**的热度（null/undefined = 没读数）
   * @param {'human'|'ai'} who 哪一侧 —— **必须显式给**，本函数不提供"合并热度"
   */
  function sortOrder(ids, heatOf, who) {
    if (who !== 'human' && who !== 'ai') throw new Error('sortOrder: who 只认 human / ai（不许合并两侧）');
    const list = Array.isArray(ids) ? ids.slice() : [];
    const score = (id) => {
      const v = heatOf(id);
      return (typeof v === 'number' && isFinite(v)) ? v : null;
    };
    return list
      .map((id, i) => ({ id: id, i: i, v: score(id) }))
      .sort((p, q) => {
        if (p.v === null && q.v === null) return p.i - q.i;      // 都没读数 ⇒ 保持原序
        if (p.v === null) return 1;                               // 没读数沉底
        if (q.v === null) return -1;
        if (q.v !== p.v) return q.v - p.v;                        // 高的在前
        return p.i - q.i;                                         // 同分稳定
      })
      .map((x) => x.id);
  }

  return { badgeFor: badgeFor, partsOf: partsOf, sortOrder: sortOrder, HIDDEN_REASON: HIDDEN_REASON };
});
