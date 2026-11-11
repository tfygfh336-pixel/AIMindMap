/* ============================================================
 * cli/commands/concept.js —— 「概念目录」的后半：候选清单 + **逐条**建为节点（tmwcejyyc）
 * ------------------------------------------------------------
 * 背景：`contents` 那半（列出/统计概念、生成"概念索引"分支）已落地。老板/助理已定：
 *   **补成节点必须逐个点头，禁止全自动批量建** —— 往用户笔记里塞节点是不可逆动作。
 * 于是这里只做两件事，都不批量：
 *
 *   concept-candidates [<项目>…] [--min-mentions N] [--limit N] [--ignore a,b] [--json]
 *     跨项目聚合「被提及但没有独立页面之外的概念」候选，按**提及次数降序**；
 *     每条给 概念名 / 提及次数 / 出现在哪几个项目（最多 3 个 + "等 N 个"）。
 *     `--ignore` 是本机忽略清单（来自界面 localStorage），只**过滤显示**，不写任何东西。
 *
 *   concept-promote <项目> --name <概念名> [--under <父节点id>] [--json] [--dry-run]
 *     **单条**：在父节点下建一个以概念名为标题的节点，并把该概念**原有的提及处**补成指向它的链接。
 *     幂等：同 id 节点已存在 ⇒ 复用；某处已连过 ⇒ 不重复加。
 *
 * 三条不变量（本文件自己守）：
 *   ① 没有"全部建/批量建"：本命令**一次只接受一个 `--name`**，数组/逗号会被拒绝（不给批量入口）；
 *   ② 不改 `mentions` 的统计口径：候选与提及都来自 `src/mentions.js` 的 `conceptCatalog`
 *      （**同一个函数**；链接落点用同一份 `usableTopic` 判定，不另写一套"算不算提及"）；
 *   ③ 不碰标签体系、忽略清单不写项目数据（它只活在界面 localStorage 里，由 `--ignore` 传进来）。
 * ============================================================ */
'use strict';

const mentions = require('../../src/mentions.js');
const convert = require('../../src/convert.js');

module.exports = { conceptCandidates, conceptPromote };

/** 把每个项目的概念目录聚成"同名概念 → {mentions, projects[]}"（跨项目按名字折叠） */
function collect(projectNames, readOne, minMentions) {
  const byKey = new Map();
  projectNames.forEach((name) => {
    let root;
    try { root = readOne(name); } catch (e) { return; }              // 读不动的项目跳过（不拖垮整张清单）
    const cat = mentions.conceptCatalog(root, { selfProject: name });
    cat.items.forEach((it) => {
      const k = mentions.conceptNameOf(it.name).toLowerCase();
      if (!k) return;
      let rec = byKey.get(k);
      if (!rec) { rec = { name: it.name, key: k, mentions: 0, nodes: 0, projects: [] }; byKey.set(k, rec); }
      rec.mentions += it.mentions;
      rec.nodes += it.nodes;
      if (rec.projects.indexOf(name) < 0) rec.projects.push(name);
    });
  });
  return Array.from(byKey.values())
    .filter((x) => x.mentions >= minMentions)
    .sort((a, b) => (b.mentions - a.mentions) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** 「出现在哪几个项目」的人话：最多 3 个，再多说"等 N 个" */
function projectsLine(projects) {
  const top = projects.slice(0, 3);
  return { shown: top, more: Math.max(0, projects.length - top.length), text: top.join('、') + (projects.length > 3 ? ' 等 ' + projects.length + ' 个' : '') };
}

function conceptCandidates(ctx) {
  const limit = ctx.intOption('limit', { min: 1, def: 50 });
  const minMentions = ctx.intOption('minMentions', { min: 1, def: 1 });
  const ignoreRaw = ctx.args.ignore === undefined || ctx.args.ignore === null ? '' : String(ctx.args.ignore);
  const ignored = ignoreRaw ? require('../../src/concept-ignore.js').parse(JSON.stringify(ignoreRaw.split(','))) : [];

  const names = resolveProjects(ctx);
  const { ctxAny } = { ctxAny: ctx };
  const identifiers = require('../../src/concept-identifiers.js');
  const all = collect(names, (n) => ctxAny.store.read(n).data.data, minMentions)
    .filter((x) => !ignored.some((g) => String(g).trim().toLowerCase() === x.key))
    .map((x) => {
      const pj = projectsLine(x.projects);
      return { name: x.name, key: x.key, mentions: x.mentions, nodes: x.nodes, projects: x.projects, projectsShown: pj.shown, projectsMore: pj.more, projectsText: pj.text };
    });
  /* 【tmwcf52t3】疑似代码标识符：**只标注 + 下沉 + 开关**，一条都不删。
   * 默认（不带 `--include-identifiers`）= 只显示概念类；开了才全显示（标识符排在后面、带标记）。 */
  const annotated = identifiers.conceptFirst(identifiers.annotate(all));
  const includeIdentifiers = ctx.args.includeIdentifiers === true || ctx.args.includeIdentifiers === 'true';
  const rows = includeIdentifiers ? annotated : annotated.filter((x) => !x.identifier);
  const identifierRows = annotated.filter((x) => x.identifier);

  if (ctx.args.json) {
    ctx.outJson({
      ok: true, projects: names, total: rows.length, all: annotated.length,
      identifiers: identifierRows.length, includeIdentifiers: includeIdentifiers,
      shown: Math.min(limit, rows.length), ignored: ignored, items: rows.slice(0, limit)
    });
    return;
  }
  if (!rows.length) {
    ctx.out('概念目录：**没有候选**（这可能是好事）—— 没有"被反复提及、却没有独立页面"的概念；'
      + '或本机忽略清单把它们都过滤掉了（`--ignore` 传入）。');
    return;
  }
  ctx.out('概念目录候选：' + rows.length + ' 条（概念类在前、按提及次数降序，前 ' + Math.min(limit, rows.length) + '）'
    + (identifierRows.length ? '；另有 ' + identifierRows.length + ' 条**疑似代码标识符**已下沉'
      + (includeIdentifiers ? '' : '（默认不显示，`--include-identifiers` 可看全部）') : '')
    + (ignored.length ? '；本机已忽略 ' + ignored.length + ' 条' : ''));
  rows.slice(0, limit).forEach((r, i) => {
    ctx.out('  ' + String(i + 1).padStart(2) + '. ' + r.name.padEnd(20) + ' 提及 ' + String(r.mentions).padStart(3)
      + ' ｜ 项目 ' + r.projectsText + (r.identifier ? '  [疑似标识符]' : ''));
  });
  ctx.out('（逐条处理：`concept-promote <项目> --name "<概念名>"` —— 一次一条，没有"全部建"）');
}

/* ---------------- 单条：建为节点 + 把提及处补成链接 ---------------- */

function conceptPromote(ctx) {
  const rawName = ctx.args.name === undefined || ctx.args.name === null ? '' : String(ctx.args.name).trim();
  if (!rawName) ctx.error('--name 必填（一次只建**一个**概念）。本命令**没有批量入口**：概念目录要逐条点头。');
  if (rawName.indexOf(',') >= 0) ctx.error('--name 只接受**一个**概念名（收到逗号）：批量建节点被明确禁止 —— 请逐条来。');
  const underId = ctx.args.under === undefined || ctx.args.under === null ? '' : String(ctx.args.under).trim();
  const { data } = ctx.read();
  const scopeRoot = underId ? ctx.tree.find(data.data, underId) : data.data;
  if (!scopeRoot) ctx.error('节点不存在: ' + underId);

  const cat = mentions.conceptCatalog(data.data, { selfProject: ctx.projectName });
  const wantKey = mentions.conceptNameOf(rawName).toLowerCase();
  const item = cat.items.find((x) => x.key === wantKey) || cat.items.find((x) => x.name === rawName);
  if (!item) {
    const near = cat.items.filter((x) => x.name.indexOf(rawName) >= 0 || rawName.indexOf(x.name) >= 0).slice(0, 5).map((x) => x.name);
    ctx.error('这个项目里没有这个概念：' + rawName
      + (near.length ? '（相近的：' + near.join(' / ') + '）' : '（`concept-candidates` 先看清单）'));
  }

  const nodeId = 'concept-' + mentions.shortHash(ctx.projectName + '/' + item.key);
  /* 提及落点：**与 conceptCatalog 同一份口径** —— 先过 `usableTopic`（它决定"算不算一个可提及的概念名"），
   * 再用**落地节点的原标题**做包含判定（`findMentions` 里搜的也是 `n.topic`，不是折叠后的概念名；
   * 用概念名会漏掉「3.6 拥塞控制」这种带章节号的写法 —— 实测 `usableTopic` 返回的是布尔，第一版还误把它当词）。 */
  const topicRaw = String((item.topics && item.topics[0]) || item.name);
  const needle = mentions.usableTopic(topicRaw) ? topicRaw : '';
  const sites = [];
  (function walk(n) {
    if (!n) return;
    const text = convert.stripHtml(n.detail);
    if (needle && text && text.indexOf(needle) >= 0) sites.push(String(n.id));
    (n.children || []).forEach(walk);
  })(data.data);

  const state = { nodeId: nodeId, created: false, reused: false, sites: sites.length, linked: 0, already: 0, under: '' };
  ctx.mutate((d) => {
    const target = underId ? ctx.tree.find(d.data, underId) : d.data;
    if (!target) ctx.error('节点不存在: ' + underId);
    state.under = String(target.id);
    const kids = Array.isArray(target.children) ? target.children.slice() : [];
    const existing = kids.find((c) => c && String(c.id) === nodeId);
    if (existing) state.reused = true;
    else {
      kids.push({ id: nodeId, topic: item.name, detail: '<p>由概念目录补成：该概念在正文里被提及 ' + item.mentions + ' 次。</p>', children: [] });
      target.children = kids;
      state.created = true;
    }
    /* 把每一处提及的节点指向新节点（已连过的不重复加） */
    sites.forEach((siteId) => {
      if (siteId === nodeId) return;
      const n = ctx.tree.find(d.data, siteId);
      if (!n) return;
      const links = Array.isArray(n.links) ? n.links.slice() : [];
      const dup = links.some((l) => l && String(l.id) === nodeId && String(l.project || ctx.projectName) === ctx.projectName);
      if (dup) { state.already += 1; return; }
      links.push({ project: ctx.projectName, id: nodeId, caption: '概念目录：' + item.name });
      n.links = links;
      state.linked += 1;
    });
    /* `ctx.mutate` 的契约：**改动函数的返回值就是要写下去的那份数据**（返回 undefined ⇒
     * 写盘校验会报「顶层必须是对象」，实测踩到）。 */
    return d;
  });

  const payload = {
    ok: true, project: ctx.projectName, concept: item.name, key: item.key,
    nodeId: nodeId, under: state.under, created: state.created, reused: state.reused,
    mentionSites: state.sites, linked: state.linked, alreadyLinked: state.already,
    conceptMentions: item.mentions, conceptNodes: item.nodes
  };
  if (ctx.args.json) { ctx.outJson(payload); return; }
  ctx.out('已建为节点：' + item.name + ' → ' + nodeId + '（挂在 ' + (state.under || 'root') + ' 下）');
  ctx.out('  该概念正文提及 ' + item.mentions + ' 处 ⇒ 本次补链接 ' + state.linked + ' 条'
    + (state.already ? '（另 ' + state.already + ' 条早已连过）' : '')
    + '；节点 ' + (state.created ? '新建' : '复用') + ' 1 个');
  ctx.out('  跳到它：界面里点该行或命令面板搜「' + item.name + '」');
}

/** 位置参数：给了就这几个项目，没给 = 全库（按名字升序，确定性）
 *  ⚠️ `ctx.args._` 已经被 core 去掉命令名 ⇒ **不要再 slice(1)**（第一版多切一个，于是
 *  `concept-candidates comnet` 变成了"扫全库"，且位置参数被吞掉 —— 实测抓到）。 */
function resolveProjects(ctx) {
  const want = (ctx.args._ || []).filter(Boolean);
  if (want.length) return want.map(String);
  return ctx.store.list().map((p) => p.name).sort();
}
