/* ============================================================
 * cli/commands/tag-suggest.js —— 【F-011 第一步】`tag-suggest`：打标签时给**历史建议**
 * ------------------------------------------------------------
 * 要修的难受：同一件事被叫成「无线优化 / WiFi 排障 / wifi优化」，标签越攒越多近义词，
 * 以后没有人敢用它们检索。AI 与人都需要一句话问："我以前是怎么叫这件事的？"
 *
 * ## 与邻居的分工（四条命令各管一件事，别再长第五条）
 *   · `tags`              = 有哪些标签、各多少个节点（**清单**，含 `--vocab` 合规与 `--candidates` 收编候选）；
 *   · `tags --candidates` = 正文里手写的 `#词` 与受控词表的差集（**该不该收编**，人定）；
 *   · `tag-suggest`（本命令）= 手里有一个**草稿词**，问"库里历史上像它的是哪几个"（**怎么叫**）；
 *   · `alias-list`        = 检索侧的**同义词**（那是另一条轴：扩查询，不改标签）。
 *
 * ## 口径（唯一实现都在 `src/tag-suggest.js`，本文件只做"读盘 → 调它 → 回显"）
 *   · 候选池**只来自本库历史**（扫全部项目现算）；`docs/TAGS.md` §4 的词只用来标 `inVocab`，
 *     **不往池子里加词** —— "词表里有、库里没人用过"是"该不该新增"，不是"历史怎么叫"。
 *   · 命中是**字面**：exact > prefix > substring > subsequence（子序列复用 `src/palette-rank.js`）。
 *     没有语义、没有同义词表合并 —— 那是 `alias-list` / 语义检索的活。
 *   · 证据两样：`nodes`（多少节点在用）/ `lastAt`（这些节点最后一次被改动的时间，取自变更日志）。
 *     `lastAt` 的**含义边界**（如实说）：日志记的是"这个节点最后一次被写"，**不是"这个标签是哪天加上去的"**
 *     —— 全库没有标签级时间戳，这里不编一个。
 *
 * ## 只读
 *   不写盘、不进 `WRITE_COMMANDS` / `DRY_RUN_COMMANDS`；不带 `--dry-run`（没有可预览的改动）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const tree = require('../../src/tree-utils.js');
const changes = require('../../src/changes.js');
const tagSuggest = require('../../src/tag-suggest.js');
const core = require('../core.js');

const USAGE = '用法: tag-suggest <项目> <草稿词> [--node <节点id>] [--limit <n>] [--json]';

/** 项目名排序（与 `tags` / `search-all` 同一口径：码点序，不用 locale） */
function compareProjectNames(a, b) { return a < b ? -1 : (a > b ? 1 : 0); }

/**
 * 扫全库，算候选池。
 *
 * 为什么不用 `query.computeTagCounts`：它只给"标签 → 节点数"，而建议要**时间**（`lastAt`）
 * 与**本项目**的落点数。这里按"项目 → 树 → 节点标签"扫一遍、顺手取每个节点最后一次改动
 * （`changes.lastTouchedByNode`，与 `timeline` 同一份日志、同一个键解析）——
 * 一个遍历喂满三样读数，不重复读盘。
 *
 * 读不动的项目**跳过但看得见**（`skipped[]`），与 `search-all` 同一条纪律：不许静默少扫。
 */
function scanPool(ctx, targetProject) {
  const byTag = new Map();          // tag → { nodes, projects:Set, inProject, lastMs, lastAt }
  const skipped = [];
  let projects = 0;
  let nodes = 0;

  const names = ctx.store.list().map((p) => p.name).sort(compareProjectNames);
  names.forEach((name) => {
    let data = null;
    try { data = ctx.store.read(name).data; }
    catch (e) { skipped.push({ project: name, reason: String((e && e.message) || e) }); return; }
    projects++;
    /* 变更日志：路径的唯一推导处是 `store.changeLogFile`；解析的唯一实现在 `src/changes.js` */
    let text = '';
    try { text = fs.readFileSync(ctx.store.changeLogFile(name), 'utf8'); } catch (e) { text = ''; }
    const touched = changes.lastTouchedByNode(changes.parseLog(text).entries).byNode;

    tree.walk(data && data.data, (n) => {
      nodes++;
      const tags = Array.isArray(n.tags) ? n.tags : [];
      if (!tags.length) return;
      const t = touched.get(n.id);
      const ms = t && Number.isFinite(t.ms) ? t.ms : -Infinity;
      tags.forEach((tag) => {
        if (typeof tag !== 'string' || !tag) return;
        const cur = byTag.get(tag) || { tag: tag, nodes: 0, projects: new Set(), inProject: 0, lastMs: -Infinity, lastAt: null };
        cur.nodes++;
        cur.projects.add(name);
        if (name === targetProject) cur.inProject++;
        if (ms > cur.lastMs) { cur.lastMs = ms; cur.lastAt = t.at; }
        byTag.set(tag, cur);
      });
    });
  });

  const candidates = [...byTag.values()].map((c) => ({
    tag: c.tag,
    nodes: c.nodes,
    projects: c.projects.size,
    inProject: c.inProject,
    lastAt: c.lastAt,
    inVocab: false                       // 词表标注在下面统一补（不给 --vocab 时也要标：它是读数不是合规）
  }));
  return { candidates: candidates, projects: projects, nodes: nodes, skipped: skipped };
}

module.exports = {
  tagSuggest(ctx) {
    const project = ctx.projectName;
    const draft = ctx.args._ && ctx.args._[1] !== undefined ? String(ctx.args._[1]).trim() : '';
    if (!project || !(ctx.args._ && ctx.args._[1] !== undefined)) ctx.error(USAGE);

    /* 草稿词为空串（给了引号但里面没字）⇒ 拒绝：空词会让"命中"退化成"列全部标签"，
     * 那不是建议，是把词表倒给人看。 */
    if (!draft) ctx.error('草稿词为空：给一个你正想打的标签词（例：`tag-suggest ' + project + ' wifi`）');

    const limitRaw = ctx.args.limit;
    let limit = tagSuggest.DEFAULT_LIMIT;
    if (limitRaw !== undefined) {
      const n = Number(limitRaw);
      if (!Number.isInteger(n) || n < 1 || n > tagSuggest.MAX_LIMIT) {
        ctx.error('--limit 必须是 1–' + tagSuggest.MAX_LIMIT + ' 的整数（收到 ' + JSON.stringify(limitRaw) + '）');
      }
      limit = n;
    }

    /* `--node <id>`：把这个节点**已有的标签**排除掉（"建议一个它已经有的标签"是噪音），
     * 并顺带校验节点真的在这个项目里（**并给出它实际在哪个项目**的线索 —— 与 `get` 同一条口径）。 */
    const nodeId = ctx.args.node === undefined ? '' : String(ctx.args.node);
    let exclude = [];
    if (nodeId) {
      const data = ctx.store.read(project).data;
      const node = tree.find(data && data.data, nodeId);
      if (!node) ctx.error('节点不存在: ' + nodeId + '（项目 ' + project + '）');
      exclude = Array.isArray(node.tags) ? node.tags.slice() : [];
    }

    const scan = scanPool(ctx, project);

    /* 词表：**只用于标注** `inVocab`。读不到词表不是致命错（建议本身不依赖它）——
     * 但要说清"没标"这件事，不能让调用方以为"全都不在词表里"。 */
    let vocabSet = null;
    let vocabNote = '';
    const v = core.readTagVocabulary();
    if (v.ok) vocabSet = new Set(v.items.map((it) => it.tag));
    else vocabNote = '词表读不到（' + v.message + '）⇒ 本次不给 `inVocab` 标注';
    if (vocabSet) scan.candidates.forEach((c) => { c.inVocab = vocabSet.has(c.tag); });

    const res = tagSuggest.suggest({ draft: draft, candidates: scan.candidates, exclude: exclude, limit: limit });

    const payload = {
      ok: true,
      command: 'tag-suggest',
      project: project,
      draft: draft,
      node: nodeId || null,
      poolSize: scan.candidates.length,
      considered: res.considered,
      returned: res.matches.length,
      suggestions: res.matches.map((m) => ({
        tag: m.tag,
        match: m.match,
        nodes: m.nodes,
        projects: m.projects,
        inProject: m.inProject,
        lastAt: m.lastAt,
        inVocab: vocabSet ? m.inVocab : null
      })),
      excludedAlreadyOnNode: res.excluded.map((m) => m.tag),
      /* 边界：词表里有、本库历史里**一个落点都没有**的词 —— 不参与建议（它们是"该不该新增"） */
      vocabNotUsed: vocabSet ? [...vocabSet].filter((t) => !scan.candidates.some((c) => c.tag === t)).length : null,
      vocabNote: vocabNote || null,
      scan: { projects: scan.projects, nodes: scan.nodes, skipped: scan.skipped },
      note: res.matches.length
        ? '建议**只来自本库历史**（词表只用来标 inVocab）；命中是字面（exact > prefix > substring > subsequence），没有语义'
        : '库里没有相近的历史标签 —— 这是**明确的零结果**，不是"没跑"（下面写清了扫了多少节点/多少标签）'
    };
    if (ctx.args.json) { ctx.outJson(payload); return; }

    /* ---- 文本档 ---- */
    const vocabText = vocabSet
      ? '（其中受控词表 §4 里 ' + scan.candidates.filter((c) => c.inVocab).length + ' 个）'
      : '（' + (vocabNote || '未标注词表') + '）';
    ctx.out('本库历史标签：' + scan.candidates.length + ' 个' + vocabText
      + ' · 扫了 ' + scan.projects + ' 个项目 / ' + scan.nodes + ' 个节点'
      + (scan.skipped.length ? '（跳过 ' + scan.skipped.length + ' 个读不动的项目：' + scan.skipped.map((s) => s.project).join(',') + '）' : ''));
    if (nodeId) {
      ctx.out('节点 ' + nodeId + ' 已有标签 ' + (exclude.length ? exclude.join(',') : '（无）')
        + ' —— 已从建议里排除');
    }

    if (!res.matches.length) {
      ctx.out('库里没有相近的历史标签：草稿词「' + draft + '」在 ' + scan.candidates.length
        + ' 个历史标签里**零命中**（字面：exact/前缀/子串/子序列都不成立）。');
      if (res.excluded.length) ctx.out('（另有 ' + res.excluded.length + ' 个命中但该节点已经有：' + res.excluded.map((m) => m.tag).join(',') + '）');
      if (vocabSet) {
        ctx.out('参考：受控词表 §4 里有 ' + (payload.vocabNotUsed || 0) + ' 个词**本库从没用过** —— 它们不在建议里'
          + '（建议只回答"历史怎么叫"，不回答"该不该新增"）。');
      }
      ctx.out('下一步：确实没有合适的 ⇒ 新起一个标签（`edit <项目> <id> --tags …`）；'
        + '怀疑只是叫法不同 ⇒ 用 `tags` 看全量清单，或 `alias-list` 看检索侧的同义词。');
      return;
    }

    ctx.out('草稿词「' + draft + '」→ 建议 ' + res.matches.length + ' 条'
      + (res.considered > res.matches.length ? '（共命中 ' + res.considered + ' 条，已截断）' : ''));
    res.matches.forEach((m, i) => {
      const kindText = { exact: '完全同名', prefix: '前缀命中', substring: '子串命中', subsequence: '子序列命中' }[m.match] || m.match;
      ctx.out('  ' + (i + 1) + '. ' + m.tag
        + ' ' + kindText
        + ' · ' + m.nodes + ' 个节点 / ' + m.projects + ' 个项目（本项目 ' + m.inProject + '）'
        + ' · 最近 ' + (m.lastAt ? m.lastAt.slice(0, 10) : '（无日志）')
        + (vocabSet ? (m.inVocab ? ' · 在词表' : ' · 不在词表') : ''));
    });
    if (res.excluded.length) ctx.out('（另有命中但该节点已经有：' + res.excluded.map((m) => m.tag).join(',') + '）');
    ctx.out('依据：`nodes` = 用在几个节点；`最近` = 这些节点最后一次被写的时间（变更日志，不是"标签加上的时间"）。');
  }
};
