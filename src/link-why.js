/* ============================================================
 * src/link-why.js —— 【tmw4la2zp · 自省提示】链接 / 关联的"为什么"覆盖度（纯函数）
 * ------------------------------------------------------------
 * 要修的那件事（`docs/BACKLOG.md` 的对应条目）："我当初为什么这么连"没有地方记 ——
 * 三个月后回来的自己（或另一个 AI）只看到一条线，看不出理由。
 *
 * ## 实测结论（决定了本件该做什么）
 *   数据面**不缺**：1091 条跨项目链接 100% 带 `caption`、17 篇关联笔记 100% 带 `note`；
 *   读侧**也不缺**：`related` 会直接把 `caption` 打出来。
 *   ⇒ 缺的是**写的时候没人提醒"要说为什么"**。所以最便宜的实验 = 加一句提示 + **留一个可复跑的基线**，
 *     两周后用同一个命令再量一次。本模块就是那把尺子（不写盘、只读数）。
 *
 * ## 量什么（口径写死）
 *   · `captioned` / `total`：覆盖率（有理由的占多少）。
 *   · `whyLike`：**含"为什么类"词**的条数 —— 因为/所以/对照/依赖/否则/前提/避免/以便/用来/印证/反例/支撑/同一问题。
 *     ⚠️ 这是**粗判据**：它能说"这条像在解释"，说不了"解释得对不对"。占比**低不等于差**
 *     （`对照：X —— 同一问题两条路线` 这类短句信息量很大），所以本命令**只报数、不判好坏**。
 *   · `tooShort`：短到只像标签的（< 8 字）—— 这类才是真的"没写理由"。
 *   · 关联笔记的 `note` 覆盖同理。
 *
 * 纯函数：不读盘、不读时钟、不写盘。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MMLinkWhy = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** "像在解释为什么"的词（唯一一处；改它 = 改这把尺子，判据直接钉这条正则的存在） */
  const WHY_RE = /为什么|因为|所以|对照|对应|依赖|否则|前提|避免|以便|用来|印证|反例|支撑|同一问题|等价|区别/;

  /** 短到只像标签的门槛（< 8 字） */
  const TOO_SHORT = 8;

  const isWhyLike = (text) => WHY_RE.test(String(text === undefined || text === null ? '' : text));

  /**
   * 一份样本 → 一组读数。
   * @param {object} input `{links: Array<string caption>, assoc: Array<string note>}`
   * @returns {object} 计数与少量分布（全部可序列化，键序固定）
   */
  function summarize(input) {
    const o = input || {};
    const links = Array.isArray(o.links) ? o.links.map((x) => String(x === undefined || x === null ? '' : x).trim()) : [];
    const assoc = Array.isArray(o.assoc) ? o.assoc.map((x) => String(x === undefined || x === null ? '' : x).trim()) : [];

    const withCap = links.filter((c) => c.length > 0);
    const whyLinks = withCap.filter(isWhyLike);
    const tooShort = withCap.filter((c) => c.length < TOO_SHORT);
    const lens = withCap.map((c) => c.length);

    const withNote = assoc.filter((n) => n.length > 0);
    const whyAssoc = withNote.filter(isWhyLike);

    const pct = (a, b) => (b ? Math.round(a / b * 1000) / 10 : null);
    return {
      links: {
        total: links.length,
        captioned: withCap.length,
        missing: links.length - withCap.length,
        coveragePct: pct(withCap.length, links.length),
        whyLike: whyLinks.length,
        whyPct: pct(whyLinks.length, withCap.length),
        tooShort: tooShort.length,
        minLen: lens.length ? Math.min.apply(null, lens) : null,
        maxLen: lens.length ? Math.max.apply(null, lens) : null
      },
      assoc: {
        total: assoc.length,
        noted: withNote.length,
        missing: assoc.length - withNote.length,
        coveragePct: pct(withNote.length, assoc.length),
        whyLike: whyAssoc.length,
        whyPct: pct(whyAssoc.length, withNote.length)
      },
      /* 两个真该改的信号：缺理由的（`missing`）与短到像标签的（`tooShort`） */
      needsAttention: (links.length - withCap.length) + tooShort.length
    };
  }

  /* ==========================================================================
   * 【tmw4mnp81】「我当初为什么这么连」—— **一个反问，不需要任何模型**
   * --------------------------------------------------------------------------
   * 每一条**有连出边**的链接 ⇒ 一句反问（指向具体那一对节点），再按 caption 判定
   * 它**答不答得上**：
   *   · `ok`       = caption 有、且不短（能自己回答"为什么"）；
   *   · `tooShort` = caption 有、但短于 `TOO_SHORT`（像标签，答不上来）；
   *   · `missing`  = caption 空缺（完全答不上来）。
   * 口径与 `summarize` 共用同一个 `TOO_SHORT` —— 两把尺子量同一件事时必须一致。
   *
   * 为什么只做反问、不做打分：反问的作用是**把人（或 AI）拉回现场**，不是给一个分数。
   * 分数会让人去优化分数；一句「你当初为什么这么连」才会让人想起当时的判断。
   *
   * @param {Array} rows `[{project,id,topic,targetProject,targetId,targetTopic,caption}]`
   * @returns {{asked:number, links:number, unanswered:number, rows:Array}}
   */
  function promptsOf(rows) {
    const list = Array.isArray(rows) ? rows : [];
    let unanswered = 0;
    const out = list.map((r) => {
      const raw = (r && r.caption === undefined) || (r && r.caption === null) ? '' : r.caption;
      const cap = String(raw).trim();
      let verdict = 'ok';
      if (!cap) verdict = 'missing';
      else if (cap.length < TOO_SHORT) verdict = 'tooShort';
      if (verdict !== 'ok') unanswered++;
      return {
        project: r.project, id: r.id, topic: r.topic,
        targetProject: r.targetProject, targetId: r.targetId, targetTopic: r.targetTopic,
        caption: cap, verdict: verdict,
        question: '你当初为什么这么连「' + (r.targetTopic || r.targetId) + '」？'
      };
    });
    const nodes = new Set(list.map((r) => r.project + '/' + r.id));
    return { asked: nodes.size, links: list.length, unanswered: unanswered, rows: out };
  }

  return { WHY_RE, TOO_SHORT, isWhyLike, summarize, promptsOf };
});
