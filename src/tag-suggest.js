/* ============================================================
 * src/tag-suggest.js —— 【F-011 第一步】打标签时给**历史建议**：纯字面命中，**不引语义**
 * ------------------------------------------------------------
 * 要解决的问题：同一件事被写成「无线优化」「WiFi 排障」「wifi优化」三个标签，
 * 越攒越多近义词 ⇒ 以后谁都不敢用它们检索（这一条就是 `docs/BACKLOG.md` 的 F-011）。
 *
 * ## 本模块的能力边界（写死，判据直接钉它）
 *   · **候选池 = 本库历史真的用过的标签**（调用方扫盘给）。词表（`docs/TAGS.md` §4）只用来
 *     **标注**「这个词在不在受控词表里」（`inVocab`），**不**往候选池里加词 ——
 *     "词表里有、但库里从没用过"的词**不进建议**（那是"该不该新增"，不是"历史怎么叫"）。
 *   · **命中 = 字面**：`exact` > `prefix` > `substring` > `subsequence`（非连续子序列）。
 *     子序列那一档**复用** `src/palette-rank.js` 的 `fuzzyMatch`（与界面命令面板、`search`
 *     同一个谓词、同一份打分）—— 本模块**不写第二套"像不像"**。
 *   · **不引语义**：没有词向量、没有同义词表、没有"意思相近"。同义词/别名表（`alias-list`）
 *     属于检索侧的另一条轴，**不在这里合并**（合并了就说清不"为什么它被推荐"）。
 *   · **证据只有两样**：`nodes`（有多少节点在用）/ `lastAt`（这些节点最后一次被改动的时间）。
 *     另附 `projects`（跨几个项目）、`inProject`（本项目几个节点）、`inVocab`（在不在词表）——
 *     全是**可复算**的读数，不是打分。排序是**全序**（同分同计数也有唯一答案）⇒ 两跑逐字节相同。
 *
 * ## 为什么这些判定要单独一个模块（而不是写在命令里）
 *   命令层没有单测（`cli/commands/*` 只能靠端到端断言间接覆盖），而"什么算命中、怎么排序"
 *   是这块功能**全部**的判断 —— 放到 `src/` 才能被 `tests/tag-suggest.test.js` 逐条钉住，
 *   也才能被将来的界面（输入框下拉）复用同一份，而不是两边各写一套。
 *
 * ## 纯函数
 *   不读盘、不读时钟、不写盘；`lastAt` 由调用方从变更日志算好传进来。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./palette-rank.js'));
  } else {
    root.MMTagSuggest = factory(root.MMPaletteRank);
  }
})(typeof self !== 'undefined' ? self : this, function (palette) {
  'use strict';

  /** 命中的四档（**顺序即优先级**：靠前的更"像用户想打的那个词"）。 */
  const MATCH_KINDS = Object.freeze(['exact', 'prefix', 'substring', 'subsequence']);
  const KIND_RANK = Object.freeze({ exact: 0, prefix: 1, substring: 2, subsequence: 3 });

  /** 默认返回条数（命令层可用 `--limit` 覆盖） */
  const DEFAULT_LIMIT = 8;
  /** 上限（防一次把几千个标签倒给调用方） */
  const MAX_LIMIT = 50;

  const norm = (s) => String(s === undefined || s === null ? '' : s).toLowerCase();

  /**
   * 一个草稿词与一个历史标签的**字面**关系。
   * @returns {{kind:string, score:number}|null} 不命中 ⇒ null
   */
  function matchOf(draft, tag) {
    const d = norm(draft);
    const t = norm(tag);
    if (!d || !t) return null;
    if (d === t) return { kind: 'exact', score: 0 };
    if (t.indexOf(d) === 0) return { kind: 'prefix', score: 0 };
    if (t.indexOf(d) >= 0) return { kind: 'substring', score: 0 };
    /* 非连续子序列：与命令面板 / search 同一个谓词（`palette.fuzzyMatch` 越小越优） */
    const m = palette.fuzzyMatch(d, t);
    return m ? { kind: 'subsequence', score: m.score } : null;
  }

  /** 时间戳比较用（坏值/缺值一律当"没有时间"，排在最后；**不猜**） */
  function msOf(iso) {
    if (!iso) return -Infinity;
    const n = Date.parse(String(iso));
    return Number.isFinite(n) ? n : -Infinity;
  }

  /**
   * 排序键（**全序**：任何两个不同标签都比得出先后 ⇒ 两跑逐字节相同）。
   * 先看"像不像"（命中档 → 子序列分数），再看"有多常用"（节点数降序），再看"多久没动"（新→旧），
   * 最后按标签码点升序兜底（不许让排序依赖调用方给的顺序）。
   */
  function compare(a, b) {
    const ka = KIND_RANK[a.match];
    const kb = KIND_RANK[b.match];
    if (ka !== kb) return ka - kb;
    if (a.score !== b.score) return a.score - b.score;
    if (a.nodes !== b.nodes) return b.nodes - a.nodes;
    const ta = msOf(a.lastAt);
    const tb = msOf(b.lastAt);
    if (ta !== tb) return tb - ta;
    return a.tag < b.tag ? -1 : (a.tag > b.tag ? 1 : 0);
  }

  /**
   * 给一个草稿词出建议。
   *
   * @param {object} input
   *   · `draft`      草稿词（调用方已 trim；空 ⇒ 抛错由调用方判，这里返回空结果）
   *   · `candidates` 历史候选（**只来自扫盘**）：`[{tag, nodes, projects, inProject, lastAt, inVocab}]`
   *   · `exclude`    这个节点**已经有**的标签（同一组形状，用于"已存在就不推荐"）
   *   · `limit`      返回条数（缺省 `DEFAULT_LIMIT`，夹在 1..`MAX_LIMIT`）
   * @returns {{matches:Array, excluded:Array, considered:number, poolSize:number, draft:string}}
   *   · `matches`  = 排序后的建议（每项 `{tag, match, score, nodes, projects, inProject, lastAt, inVocab}`）
   *   · `excluded` = 本该命中、但这个节点已经有了的标签（**单列**，让界面能说"已经有了"）
   */
  function suggest(input) {
    const o = input || {};
    const draft = String(o.draft === undefined || o.draft === null ? '' : o.draft).trim();
    const pool = Array.isArray(o.candidates) ? o.candidates : [];
    const have = new Set((Array.isArray(o.exclude) ? o.exclude : []).map((x) => norm(typeof x === 'object' && x ? x.tag : x)));
    const limit = Math.max(1, Math.min(MAX_LIMIT, Number.isFinite(o.limit) ? Math.floor(o.limit) : DEFAULT_LIMIT));

    const matches = [];
    const excluded = [];
    if (!draft) return { draft: draft, matches: matches, excluded: excluded, considered: 0, poolSize: pool.length };

    pool.forEach((c) => {
      if (!c || typeof c.tag !== 'string' || !c.tag) return;
      const m = matchOf(draft, c.tag);
      if (!m) return;
      const row = {
        tag: c.tag,
        match: m.kind,
        score: m.score,
        nodes: Number.isFinite(c.nodes) ? c.nodes : 0,
        projects: Number.isFinite(c.projects) ? c.projects : 0,
        inProject: Number.isFinite(c.inProject) ? c.inProject : 0,
        lastAt: c.lastAt || null,
        inVocab: !!c.inVocab
      };
      if (have.has(norm(c.tag))) excluded.push(row);
      else matches.push(row);
    });

    matches.sort(compare);
    excluded.sort(compare);
    return {
      draft: draft,
      matches: matches.slice(0, limit),
      /* `excluded` 也截断（它只是提示，不是主答案）*/
      excluded: excluded.slice(0, limit),
      /* 命中总数（截断前）—— 让调用方看得见"还有多少没显示" */
      considered: matches.length,
      poolSize: pool.length
    };
  }

  return {
    MATCH_KINDS, DEFAULT_LIMIT, MAX_LIMIT,
    matchOf, suggest, compare,
    // 判据用：排序口径的单一入口（测试直接钉它，别在测试里再写一份比较器）
    _msOf: msOf
  };
});
