/* ============================================================
 * src/tag-overbroad.js —— 【tmw4mnl8e】"过泛标签"的**判据与清单**（纯函数，只报告不改数据）
 * ------------------------------------------------------------
 * 什么叫"过泛"：一个标签被**大量节点**用、却几乎不区分任何东西 —— 它既不能用来找东西，
 * 又会把真正的细分标签挤掉（`docs/ENG-BACKLOG.md` T-037 说的"近义标签越滚越多"是同一件事的另一面）。
 *
 * ## 本模块只做**候选判定**，不做"该拆还是该留"的决定
 *   机械能给的是：用了多少节点、跨几个项目、占本库带标签节点的比例、在不在受控词表。
 *   机械给不了的是：这个标签是不是**本来就该这么大**（`协议` 在 comnet 里也许合理）。
 *   ⇒ 所以输出字段叫 `candidates`（候选），每条带 `reasons`（凭什么进这张表），
 *     而**不**叫 `overbroad`（那是一个断言，得人来下）。
 *
 * ## 判据（两个门槛，任一满足即进候选；都不是"结论"）
 *   ① `nodes >= minNodes`（缺省 40）：绝对量大 —— 一条标签吃掉几十个节点，检索时几乎无法缩小范围；
 *   ② `nodes / taggedNodes >= minShare`（缺省 0.15）：相对量大 —— 占本库带标签节点 15% 以上。
 *   两个都要满足才报警会更保守，但那样"小库里的大标签"永远看不见 ⇒ 用**或**，并逐条写清是哪一条命中。
 *
 * ## 纯函数
 *   不读盘、不读时钟、不写盘；排序全序（节点数降序 → 标签码点）⇒ 两跑逐字节相同。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MMTagOverbroad = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** 绝对量门槛（缺省）：一条标签用了 ≥ 这么多节点 */
  const MIN_NODES = 40;
  /** 相对量门槛（缺省）：占本库"带标签节点"的比例 */
  const MIN_SHARE = 0.15;
  /** 一个标签最多在几个项目里出现才算"过泛候选"的那一半（不设门槛，只报数） */

  const cmp = (a, b) => (a < b ? -1 : (a > b ? 1 : 0));

  /**
   * @param {object} input
   *   · `tags`：`[{tag, nodes, projects:[{project,nodes}], inVocab}]`（`tags` 命令现成的形状）
   *   · `taggedNodes`：本库**带标签**的节点数（分母）
   *   · `minNodes` / `minShare`：可选覆盖两个门槛
   * @returns {{minNodes:number, minShare:number, taggedNodes:number, total:number,
   *            candidates:Array<{tag,nodes,projects,projectNames,share,sharePct,inVocab,reasons:string[]}>,
   *            note:string}}
   */
  function candidatesOf(input) {
    const o = input || {};
    const list = Array.isArray(o.tags) ? o.tags : [];
    const tagged = Number.isFinite(o.taggedNodes) ? o.taggedNodes : 0;
    const minNodes = Number.isFinite(o.minNodes) ? o.minNodes : MIN_NODES;
    const minShare = Number.isFinite(o.minShare) ? o.minShare : MIN_SHARE;

    const out = [];
    list.forEach((t) => {
      if (!t || typeof t.tag !== 'string' || !t.tag) return;
      const nodes = Number.isFinite(t.nodes) ? t.nodes : 0;
      const projects = Array.isArray(t.projects) ? t.projects : [];
      const share = tagged > 0 ? nodes / tagged : 0;
      const reasons = [];
      if (nodes >= minNodes) reasons.push('用了 ' + nodes + ' 个节点（≥ ' + minNodes + '）');
      if (tagged > 0 && share >= minShare) reasons.push('占带标签节点 ' + (Math.round(share * 1000) / 10) + '%（≥ ' + (minShare * 100) + '%）');
      if (!reasons.length) return;
      out.push({
        tag: t.tag,
        nodes: nodes,
        projects: projects.length,
        projectNames: projects.map((p) => p.project + ':' + p.nodes),
        share: Math.round(share * 10000) / 10000,
        sharePct: Math.round(share * 1000) / 10,
        /* null = **未核对**（没给词表）；别折成 false —— "未核对"与"不在词表"是两件事 */
        inVocab: (t.inVocab === undefined || t.inVocab === null) ? null : !!t.inVocab,
        reasons: reasons
      });
    });

    /* 全序：节点数降序 → 标签码点升序 */
    out.sort((a, b) => (a.nodes !== b.nodes ? b.nodes - a.nodes : cmp(a.tag, b.tag)));
    return {
      minNodes: minNodes,
      minShare: minShare,
      taggedNodes: tagged,
      total: list.length,
      candidates: out,
      note: '这是**候选**清单，不是判决：机械只说"用了多少、跨几个项目、占比多少、在不在词表"；'
        + '"该拆还是该留"要人定（例如 `协议` 在 comnet 里可能本来就该这么大）。本命令**不改数据**。'
    };
  }

  return { MIN_NODES, MIN_SHARE, candidatesOf };
});
