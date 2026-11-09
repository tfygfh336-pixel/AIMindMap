/* ============================================================
 * src/tag-page.js —— 【F-010 后半】一个标签的"自动汇总页"：**派生视图**，永不写盘
 * ------------------------------------------------------------
 * 要修的难受：点了标签只看到一堆笔记标题，还得一条条点开才知道它们是什么（`docs/BACKLOG.md` F-010）。
 *
 * ## 三条口径（写死，判据直接钉它）
 *   ① **派生视图**：本模块是纯函数（不读盘、不读时钟、不写盘）；它的输出只活在这一次调用的返回值里。
 *      **不改 tags、不新增节点、不落任何文件** —— 老板定的就是"自动汇总"，不是"生成一份文档存起来"。
 *   ② **数与 `tags` 对得上**：节点清单只认**节点级** `node.tags`（与 `src/query.js` 的 `computeTagCounts`
 *      同一口径 ⇒ 同一个标签，`tags` 报的节点数与这一页的条数**必须相等**）。
 *      条目级（`items[].tags`）的命中**单独一栏**（`itemHits`），不混进主清单 —— 混进去就两处数对不上。
 *   ③ **"说明"只从结构里长**：覆盖几个项目、时间跨度、最常出现的父主题、同现标签 —— 全是可复算的读数。
 *      **不做摘要生成**、不猜"这个标签是什么意思"（那是语义，不在本件）。
 *
 * 排序是**全序**（时间降序 → 项目名 → 节点 id）⇒ 同一份数据两跑逐字节相同。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MMTagPage = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** 「最常出现的父主题」取前几个（页面上的"这个标签主要挂在哪些主题下"） */
  const PARENT_TOP = 5;
  /** 「同现标签」取前几个（纯计数：与它在同一个节点上出现过的别的标签） */
  const CO_TAG_TOP = 5;

  const msOf = (iso) => {
    if (!iso) return -Infinity;
    const n = Date.parse(String(iso));
    return Number.isFinite(n) ? n : -Infinity;
  };

  /**
   * 排一列计数器（`Map<name, count>` → 计数降序 → 名字码点升序，全序）。
   * 抽出来是因为父主题与同现标签用的是**同一套**排序：两处各写一遍必然漂。
   */
  function ranked(map, topN) {
    return [...map.entries()]
      .map(([name, count]) => ({ name: name, count: count }))
      .sort((a, b) => (a.count !== b.count ? b.count - a.count : (a.name < b.name ? -1 : (a.name > b.name ? 1 : 0))))
      .slice(0, topN);
  }

  /**
   * 组装一页标签说明。
   *
   * @param {object} input
   *   · `tag`      目标标签（原样回显，不做大小写归一 —— 库里的标签名就是它的身份）
   *   · `rows`     带这个标签的节点：`[{project, id, topic, path:[标题…], at, rev}]`
   *                （`path` 不含节点自己，末项是它的直接父标题；`at` = 变更日志里最后一笔，可空）
   *   · `itemHits` 条目级命中（同上形状 + `itemId`），**单独一栏**
   *   · `coTagsOf` 函数：`(row) => string[]`，给一个节点返回它的**其它**标签（用于同现统计）
   *   · `inVocab`  在不在受控词表（`docs/TAGS.md` §4）；`null` = 词表没读到（如实标"未核对"）
   * @returns {object} 页对象（字段见下；全部可序列化，键序固定）
   */
  function buildPage(input) {
    const o = input || {};
    const tag = String(o.tag === undefined || o.tag === null ? '' : o.tag);
    const rows = Array.isArray(o.rows) ? o.rows.slice() : [];
    const itemHits = Array.isArray(o.itemHits) ? o.itemHits.slice() : [];
    const coTagsOf = typeof o.coTagsOf === 'function' ? o.coTagsOf : () => [];

    /* ---- 节点清单：时间降序（无时间排最后）→ 项目名 → 节点 id（全序） ---- */
    rows.sort((a, b) => {
      const ta = msOf(a.at);
      const tb = msOf(b.at);
      if (ta !== tb) return tb - ta;
      if (a.project !== b.project) return a.project < b.project ? -1 : 1;
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });

    /* ---- 项目分布 ---- */
    const byProject = new Map();
    rows.forEach((r) => byProject.set(r.project, (byProject.get(r.project) || 0) + 1));
    const projects = ranked(byProject, Number.MAX_SAFE_INTEGER).map((x) => ({ project: x.name, nodes: x.count }));

    /* ---- 时间跨度（只统计**有**日志的节点；一个都没有 ⇒ 两端都是 null，不编时间） ---- */
    let firstAt = null;
    let lastAt = null;
    rows.forEach((r) => {
      if (!r.at) return;
      if (firstAt === null || msOf(r.at) < msOf(firstAt)) firstAt = r.at;
      if (lastAt === null || msOf(r.at) > msOf(lastAt)) lastAt = r.at;
    });
    const dated = rows.filter((r) => r.at).length;

    /* ---- 父主题分布（路径末项 = 直接父标题） ---- */
    const parentMap = new Map();
    rows.forEach((r) => {
      const p = Array.isArray(r.path) && r.path.length ? r.path[r.path.length - 1] : '（顶层）';
      parentMap.set(p, (parentMap.get(p) || 0) + 1);
    });

    /* ---- 同现标签（同一个节点上还带过什么；纯计数） ---- */
    const coMap = new Map();
    rows.forEach((r) => {
      const list = coTagsOf(r) || [];
      new Set(list).forEach((t) => { if (t && t !== tag) coMap.set(t, (coMap.get(t) || 0) + 1); });
    });

    return {
      tag: tag,
      /* 主清单条数 —— 与 `tags` 报的**节点数**同一口径（都只认节点级 tags） */
      total: rows.length,
      projects: projects,
      projectCount: projects.length,
      span: { firstAt: firstAt, lastAt: lastAt, dated: dated },
      inVocab: o.inVocab === undefined ? null : o.inVocab,
      parents: ranked(parentMap, PARENT_TOP).map((x) => ({ parent: x.name, nodes: x.count })),
      coTags: ranked(coMap, CO_TAG_TOP).map((x) => ({ tag: x.name, nodes: x.count })),
      rows: rows,
      itemHits: itemHits
    };
  }

  return { PARENT_TOP, CO_TAG_TOP, buildPage, ranked, _msOf: msOf };
});
