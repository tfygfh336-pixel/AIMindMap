/* ============================================================
 * cli/commands/tag-page.js —— 【F-010 后半】`tag-page <标签>`：一个标签的**自动汇总页**
 * ------------------------------------------------------------
 * 要修的难受：点了标签只看到一堆标题，还得一条条点开才知道它们是什么（`docs/BACKLOG.md` F-010）。
 *
 * ## 老板定的口径（写死）
 *   · **自动汇总，不是生成文档**：本命令**只往 stdout 打一页**（`--json` 给结构化）。
 *     **不写盘、不改 tags、不新增节点、不生成文件** —— 派生视图就该是派生的。
 *   · 一页里要有四样：**项目名 / 节点标题 / 时间 / 来源**（来源 = 它在树里的路径 + 节点 id）。
 *   · "说明"的部分**只从结构里长**：项目分布 / 时间跨度 / 最常出现的父主题 / 同现标签。
 *     **不生成摘要**、不猜"这个标签是什么意思"（那是语义，不在本件）。
 *
 * ## 与邻居的分工（别再长第五条）
 *   · `tags`        = 有哪些标签、各多少个节点（清单）
 *   · `tags --vocab` = 词表合规（一份词表 / 几本书）
 *   · `tag-suggest` = 手里有草稿词，问"历史怎么叫"（建议）
 *   · `tag-page`（本命令）= 给定一个**已有的标签**，看它带着的全部笔记（汇总页）
 *
 * ## 数与 `tags` 对得上
 *   主清单只认**节点级** `node.tags`（与 `src/query.js` 的 `computeTagCounts` 同一口径）⇒
 *   同一个标签，`tags` 报的节点数与这一页的 `total` **必须相等**（集成断言钉这一条）。
 *   条目级（`items[].tags`）的命中单独一栏，不混进主清单。
 * ============================================================ */
'use strict';

const fs = require('fs');
const tree = require('../../src/tree-utils.js');
const changes = require('../../src/changes.js');
const tagPage = require('../../src/tag-page.js');
const tagSuggest = require('../../src/tag-suggest.js');
const core = require('../core.js');

const USAGE = '用法: tag-page <标签> [--limit <n>] [--json]';

function compareProjectNames(a, b) { return a < b ? -1 : (a > b ? 1 : 0); }

/** 节点标题（空标题给占位，别让清单里出现空行） */
const topicOf = (n) => (typeof n.topic === 'string' && n.topic.trim() ? n.topic : '（无标题）');

/**
 * 扫全库，收集**带这个标签**的节点与条目级命中。
 *
 * 为什么自己递归而不是 `tree.walk`：汇总页要打印"来源"（父链路径），
 * 而 `tree.walk` 只给节点、不给祖先 —— 自己走一遍顺手把路径带上，比事后 each node 找父更快。
 */
function scan(ctx, tag) {
  const rows = [];
  const itemHits = [];
  const skipped = [];
  const allTags = new Map();          // 标签 → 节点数（供"没有这个标签"时给相近词）
  const titleHits = [];               // **标题里**出现这个词的节点（关键词 ≠ 标签；零结果时才有用）
  const needle = tag.toLowerCase();
  let projects = 0;
  let nodes = 0;

  const names = ctx.store.list().map((p) => p.name).sort(compareProjectNames);
  names.forEach((name) => {
    let data = null;
    try { data = ctx.store.read(name).data; }
    catch (e) { skipped.push({ project: name, reason: String((e && e.message) || e) }); return; }
    projects++;
    let text = '';
    try { text = fs.readFileSync(ctx.store.changeLogFile(name), 'utf8'); } catch (e) { text = ''; }
    const touched = changes.lastTouchedByNode(changes.parseLog(text).entries).byNode;

    const visit = (n, pathTitles) => {
      if (!n || typeof n !== 'object') return;
      nodes++;
      const tags = Array.isArray(n.tags) ? n.tags.filter((t) => typeof t === 'string' && t.trim()) : [];
      tags.forEach((t) => allTags.set(t, (allTags.get(t) || 0) + 1));
      /* 关键词面：只有"这个标签一个节点都没有"时才会被回显 —— 用来回答
       * "我记得它成员很多啊"：那多半是**标题关键词**（如 `802.11`），不是标签。纯字面、不含语义。 */
      if (needle && topicOf(n).toLowerCase().indexOf(needle) >= 0) {
        titleHits.push({ project: name, id: n.id, topic: topicOf(n) });
      }
      if (tags.indexOf(tag) >= 0) {
        const hit = touched.get(n.id);
        rows.push({
          project: name,
          id: n.id,
          topic: topicOf(n),
          path: pathTitles.slice(),
          at: hit && hit.at ? hit.at : null,
          rev: hit && Number.isFinite(hit.rev) ? hit.rev : null,
          tags: tags.slice()                       // 供"同现标签"统计（纯计数）
        });
      }
      /* 条目级命中：单独一栏（不混进主清单，否则与 `tags` 的数对不上） */
      if (Array.isArray(n.items)) {
        n.items.forEach((it) => {
          if (!it || !Array.isArray(it.tags)) return;
          if (it.tags.indexOf(tag) >= 0) {
            itemHits.push({ project: name, id: n.id, topic: topicOf(n), path: pathTitles.slice(), itemId: it.id || null });
          }
        });
      }
      const next = pathTitles.concat([topicOf(n)]);
      (n.children || []).forEach((c) => visit(c, next));
    };
    if (data && data.data) visit(data.data, []);
  });

  return { rows: rows, itemHits: itemHits, titleHits: titleHits, skipped: skipped, projects: projects, nodes: nodes, allTags: allTags };
}

module.exports = {
  tagPage(ctx) {
    const tag = ctx.args._ && ctx.args._[0] !== undefined ? String(ctx.args._[0]).trim() : '';
    if (!tag) ctx.error(USAGE);

    let limit = 0;                       // 0 = 全部（汇总页的重点就是"全部清单"）
    if (ctx.args.limit !== undefined) {
      const n = Number(ctx.args.limit);
      if (!Number.isInteger(n) || n < 1) ctx.error('--limit 必须是正整数（0 或不给 = 全部；收到 ' + JSON.stringify(ctx.args.limit) + '）');
      limit = n;
    }

    const s = scan(ctx, tag);

    /* 词表：只用于标"在不在受控词表"（读不到 ⇒ null，如实标"未核对"，不当成"不在"） */
    let inVocab = null;
    const v = core.readTagVocabulary();
    if (v.ok) inVocab = v.items.some((it) => it.tag === tag);

    const page = tagPage.buildPage({
      tag: tag,
      rows: s.rows,
      itemHits: s.itemHits,
      inVocab: inVocab,
      coTagsOf: (r) => (r.tags || []).filter((t) => t !== tag)
    });

    /* ---- 没有这个标签：**明确的零结果** + 用同一套字面谓词给相近词（不新写一份"像不像"） ---- */
    if (!page.total && !page.itemHits.length) {
      const near = tagSuggest.suggest({
        draft: tag,
        candidates: [...s.allTags.entries()].map(([t, n]) => ({ tag: t, nodes: n, projects: 0, inProject: 0, lastAt: null, inVocab: false })),
        limit: 5
      });
      const payload = {
        ok: true, command: 'tag-page', tag: tag, total: 0, projects: [], span: null, inVocab: inVocab,
        parents: [], coTags: [], rows: [], itemHits: [],
        nearby: near.matches.map((m) => ({ tag: m.tag, match: m.match, nodes: m.nodes })),
        vocabSize: v.ok ? v.items.length : null,
        scan: { projects: s.projects, nodes: s.nodes, skipped: s.skipped },
        note: '库里没有这个标签 —— 明确的零结果（不是"没跑"）：扫了 ' + s.projects + ' 个项目 / ' + s.nodes + ' 个节点'
      };
      if (ctx.args.json) { ctx.outJson(payload); return; }
      ctx.out('标签说明：' + tag);
      ctx.out('库里没有这个标签（扫了 ' + s.projects + ' 个项目 / ' + s.nodes + ' 个节点，标签共 '
        + s.allTags.size + ' 个）—— **明确的零结果**，不是"没跑"。');
      /* 两件容易混的事，分开说清：
       *   ① 它**不在词表里** ⇒ 连"该不该新增"都还没定（词表是治理入口）；
       *   ② 若它长得像**书名/领域名**（`802.11`、`Wi-Fi` 这类），`docs/TAGS.md` §5 明确**禁用当标签** ——
       *      那就不是"没人用过"，而是"规定不许用"，此时正确的入口是 `search`（按关键词找），不是标签页。
       * 本命令**不猜**它属于哪一类（判"是不是书名/领域名"是语义判断），只把这两条路摆出来。 */
      if (v.ok) {
        ctx.out('它不在受控词表里（`docs/TAGS.md` §4 共 ' + v.items.length + ' 个词）。'
          + '⚠️ 若它是**书名 / 领域名**（`802.11` / `Wi-Fi` 这类），§5 明确**禁用当标签** —— '
          + '那不是"没人用过"，而是"规定不许用"。');
      } else {
        ctx.out('词表读不到（' + v.message + '）⇒ 无法判断它在不在词表');
      }
      if (near.matches.length) {
        ctx.out('相近的历史标签（字面）：');
        near.matches.forEach((m) => ctx.out('  · ' + m.tag + '（' + m.nodes + ' 个节点，' + m.match + '）'));
        ctx.out('要看哪一个：`node cli/mm-cli.js tag-page ' + near.matches[0].tag + '`');
      }
      ctx.out('想按这个**关键词**（不是标签）找笔记：`node cli/mm-cli.js search <项目名> ' + tag + '`');
      /* 关键词面：回答"我记得它成员很多"——那多半是**标题关键词**。纯字面匹配，不含语义。 */
      if (s.titleHits.length) {
        ctx.out('（参考）这个词在**节点标题**里出现 ' + s.titleHits.length + ' 次 —— 那是**关键词**，不是标签：');
        s.titleHits.slice(0, 5).forEach((h) => ctx.out('  · ' + h.project + ' · ' + h.topic));
        if (s.titleHits.length > 5) ctx.out('  …还有 ' + (s.titleHits.length - 5) + ' 条');
      }
      ctx.out('全量标签清单：`node cli/mm-cli.js tags`');
      return;
    }

    const shown = limit > 0 ? page.rows.slice(0, limit) : page.rows;

    const payload = {
      ok: true,
      command: 'tag-page',
      tag: page.tag,
      total: page.total,
      projectCount: page.projectCount,
      projects: page.projects,
      span: page.span,
      inVocab: page.inVocab,
      parents: page.parents,
      coTags: page.coTags,
      rows: shown.map((r) => ({ project: r.project, id: r.id, topic: r.topic, path: r.path, at: r.at, rev: r.rev })),
      shown: shown.length,
      truncated: page.total > shown.length,
      itemHits: page.itemHits.map((r) => ({ project: r.project, id: r.id, topic: r.topic, path: r.path, itemId: r.itemId })),
      scan: { projects: s.projects, nodes: s.nodes, skipped: s.skipped },
      note: '派生视图：本命令不写盘、不改 tags、不新增节点（老板定的"自动汇总"，不是"生成一份文档"）'
    };
    if (ctx.args.json) { ctx.outJson(payload); return; }

    /* ---- 文本档：一页 ---- */
    const dateOf = (iso) => (iso ? iso.slice(0, 10) : '（无日志）');
    ctx.out('标签说明：' + page.tag);
    ctx.out('  ' + page.total + ' 个节点 · ' + page.projectCount + ' 个项目'
      + ' · 时间 ' + dateOf(page.span.firstAt) + ' → ' + dateOf(page.span.lastAt)
      + '（有日志 ' + page.span.dated + '/' + page.total + '）'
      + ' · ' + (page.inVocab === null ? '词表未核对' : (page.inVocab ? '在受控词表' : '不在受控词表')));
    ctx.out('  扫了 ' + s.projects + ' 个项目 / ' + s.nodes + ' 个节点'
      + (s.skipped.length ? '（跳过 ' + s.skipped.length + ' 个读不动的项目：' + s.skipped.map((x) => x.project).join(',') + '）' : '')
      + ' · 派生视图，未写盘');

    if (page.projects.length) {
      ctx.out('');
      ctx.out('项目分布：' + page.projects.map((p) => p.project + ' ' + p.nodes).join(' · '));
    }
    if (page.parents.length) {
      ctx.out('最常出现的父主题：' + page.parents.map((p) => p.parent + ' ' + p.nodes).join(' · '));
    }
    if (page.coTags.length) {
      ctx.out('同现标签（同一个节点上还带着的）：' + page.coTags.map((c) => c.tag + ' ' + c.nodes).join(' · '));
    }

    ctx.out('');
    ctx.out('带这个标签的节点（' + shown.length + ' / ' + page.total + '，按最近改动降序）：');
    shown.forEach((r, i) => {
      ctx.out('  ' + (i + 1) + '. ' + r.project + ' · ' + r.topic);
      ctx.out('     来源：' + (r.path.length ? r.path.join(' › ') : '（根）')
        + '（节点 ' + r.id + '）· 最近 ' + dateOf(r.at));
    });
    if (page.total > shown.length) {
      ctx.out('  …还有 ' + (page.total - shown.length) + ' 条没显示（`--limit` 给更大值，或不分页直接看 `--json`）');
    }

    if (page.itemHits.length) {
      ctx.out('');
      ctx.out('另在**条目层**命中 ' + page.itemHits.length + ' 处（`items[].tags`，不计入上面的节点数）：');
      page.itemHits.slice(0, 10).forEach((h) => {
        ctx.out('  · ' + h.project + ' · ' + h.topic + '（条目 ' + (h.itemId || '?') + '）');
      });
      if (page.itemHits.length > 10) ctx.out('  …还有 ' + (page.itemHits.length - 10) + ' 处');
    }
  }
};
