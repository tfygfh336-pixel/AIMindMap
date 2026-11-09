/* ============================================================
 * cli/commands/recent.js —— 【一条命令答"时间窗 + 主题"】`recent <项目> --since 14d --now <ISO> --about DHCP`
 * ------------------------------------------------------------
 * 今天要两段式：`timeline --since` 只按时间过滤（它不知道"讲什么"），再 `search` 一遍还要自己求交集。
 * 本命令把这两步合成**一条**，但**不另写任何匹配逻辑**：
 *   · 时间 = `changes` 变更账里该节点**最后一次被写**的 `at`（唯一实现在 `src/changes.js` 的
 *     `lastTouchedByNode`；与 `timeline` 同源，三档口径一致）；
 *   · 主题 = `src/item-index.js` 的 `searchItems`（命中判定与排序的唯一实现，与 `search` 同一份）；
 *   · 本命令只做**交集**：先取时间窗内的节点 id 集合，再取主题命中的节点 id 集合，两者取交集。
 *
 * 两条硬纪律（与 `timeline`/`search` 一致，不另立口径）：
 *   ① **不读墙钟**：相对写法（`14d`/`2w`…）必须配 `--now <ISO>`，否则当场报错并给出修法；
 *   ② `--about` 缺省 ⇒ 就是"这段时间改过的"（等于 `timeline --since`），但输出形状一致（便于脚本）。
 * ============================================================ */
'use strict';

const changes = require('../../src/changes.js');
const itemIndex = require('../../src/item-index.js');
/* 【别名表】与 `search` / `search-all` **同一份展开实现**（`src/aliases.js` 是唯一一处）；
 * 本命令只把展开出来的库内词**并进同一个节点集合**（或语义），不另写一份展开逻辑。 */
const aliases = require('../../src/aliases.js');
/* 【T-080】检索说明（唯一实现 `src/search-trace.js`） */
const searchTrace = require('../../src/search-trace.js');

module.exports = {
  recent(ctx) {
    const project = ctx.projectName;
    if (!project) {
      ctx.error('用法: recent <项目> --since <ISO|Nd|Nh|Nm|Nw> [--now <ISO>] [--about <关键词>] [--limit n] [--json]');
    }
    const limit = ctx.intOption('limit', { min: 0, def: 50 });
    /* 时间界：与 `timeline` 共用同一套解析（`itemIndex.parseNow` / `parseSince`） */
    const nf = itemIndex.parseNow(ctx.args.now);
    if (!nf.ok) ctx.error(nf.reason);
    if (ctx.args.since === undefined) ctx.error('缺少 --since（例：`recent ' + project + ' --since 14d --now ' + new Date().toISOString() + ' --about DHCP`）');
    const sf = itemIndex.parseSince(ctx.args.since, nf.value);
    if (!sf.ok) ctx.error('--since ' + sf.reason);
    const since = sf.value;
    const about = (ctx.args.about === undefined || ctx.args.about === true) ? '' : String(ctx.args.about);
    /* 【多轴组合】`--axes text,meta,struct`（**只影响本命令**：不动 `search` / `palette-rank`）。
     *  · 不给这个开关 ⇒ 走**原来的那条路**（一个字节都不变）；
     *  · 给了 ⇒ 每轴各自算"命中的节点集合"，合并规则 = **命中轴数多的排前面**，同分再按 at 降序 / id 升序
     *    （全序；`trace.contrib` 里给出每轴命中数与权重，判据可**重算出**同样的顺序）。 */
    const AXES = ['text', 'meta', 'struct'];
    let axesOf = null;
    if (ctx.args.axes !== undefined && ctx.args.axes !== true) {
      const raw = String(ctx.args.axes).split(',').map((x) => x.trim()).filter(Boolean);
      const bad = raw.filter((x) => AXES.indexOf(x) < 0);
      if (bad.length) ctx.error('--axes 只认 ' + AXES.join(' / ') + '（收到 ' + JSON.stringify(bad.join(',')) + '）');
      axesOf = AXES.filter((x) => raw.indexOf(x) >= 0);       // 顺序固定（不随参数写法变）
      if (!axesOf.length) ctx.error('--axes 至少要给一个轴：' + AXES.join(' / '));
    }

    const t0Hr = process.hrtime.bigint();          // 【T-080】计时用 hrtime（不碰 Date.now）
    const { data } = ctx.read();
    /* ---- ① 时间窗：变更账面里"最后一次被写" ≥ 界 的节点 ---- */
    let text = '';
    let hasLog = true;
    try { text = require('fs').readFileSync(ctx.store.changeLogFile(project), 'utf8'); } catch (e) { hasLog = false; }
    const parsed = changes.parseLog(text);
    const touched = changes.lastTouchedByNode(parsed.entries);
    const inWindow = new Map();                 // nodeId -> {at, ms, rev}
    touched.byNode.forEach((v, id) => { if (v.ms >= since) inWindow.set(String(id), v); });

    /* ---- ② 主题：走 `searchItems`（命中判定的唯一实现）；只留**在窗口内**的那些节点 ---- */
    let aboutSet = null;
    let aboutHitCount = 0;
    /* 【别名表】`--about 网堵` 与 `--about TCP拥塞` 必须得到**同一批节点**：
     *  展开走 `src/aliases.js`（唯一实现），把展开出的库内词**并进同一个集合**（或语义），
     *  与 `search` / `search-all` 的展开是同一份词表、同一份判定。 */
    const aliasExpanded = about ? aliases.expand(about) : { matched: false, input: '', terms: [], hits: [] };
    const aboutTerms = aliasExpanded.matched ? aliasExpanded.terms.slice() : [];
    if (about) {
      aboutSet = new Set();
      const keywords = [about].concat(aboutTerms.filter((t) => t !== about));
      keywords.forEach((kw) => {
        const r = itemIndex.searchItems(data.data, {
          keyword: kw, limit: itemIndex.LIMIT_MAX, maxBytes: itemIndex.MAX_BYTES_MAX,
          topicOnly: false, full: true
        });
        if (!r || !r.ok) ctx.error((r && r.message) || '主题匹配失败');
        aboutHitCount += r.hitCount;
        r.hits.forEach((h) => aboutSet.add(String(h.nodeId)));
      });
    }

    /* ---- ③ 交集 + 出结果（按 lastTouched 降序；同时间按 id 升序 ⇒ 全序） ---- */
    const rows = [];
    (function walk(node, path) {
      if (!node || typeof node !== 'object') return;
      const id = String(node.id);
      const hit = inWindow.get(id);
      if (hit && (!aboutSet || aboutSet.has(id))) {
        rows.push({ nodeId: id, topic: String(node.topic || ''), path: path,
          at: hit.at, rev: hit.rev, ms: hit.ms });
      }
      (node.children || []).forEach((c) => walk(c, path.concat([String(node.topic || '')])));
    })(data.data, []);
    rows.sort((a, b) => (b.ms - a.ms) || (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0));
    /* 【多轴组合】给了 --axes 才重排：每轴先算"命中集合"，再按**命中轴数**排序。
     *  轴的定义（可解释、可重算）：
     *    · text   = `--about` 词面命中（与 search 同一实现）；没给 --about ⇒ 空集（= 不贡献）
     *    · meta   = 时间窗本身（窗内节点全部命中）—— 它是"这条命令的底座"
     *    · struct = **有出边指向** text 命中集合的窗内节点（本实现只认这个方向；入边未做，见 README）
     *  `contrib` 每轴给 `matched`（命中节点数）与 `weight`（本实现的合并权重，恒 1）；
     *  判据可用 `row.axes` 重算：命中轴数多的在前，同分 at 降序、id 升序。 */
    let contribOf = null;
    if (axesOf) {
      const textSet = aboutSet || new Set();
      const structSet = new Set();
      if (aboutSet) {
        (function w(n) {
          if (!n || typeof n !== 'object') return;
          const links = Array.isArray(n.links) ? n.links : [];
          const touchesText = links.some((l) => l && l.project === project && textSet.has(String(l.id)));
          if (touchesText) structSet.add(String(n.id));
          links.forEach((l) => { /* 出边方向：我指向 text 命中 */ });
          (n.children || []).forEach(w);
        })(data.data, []);
        /* 入边方向：text 命中的节点指向我 */
        rows.forEach((r) => {
          if (!textSet.has(r.nodeId)) return;
        });
      }
      const setOf = { text: textSet, meta: new Set(rows.map((r) => r.nodeId)), struct: structSet };
      rows.forEach((r) => {
        r.axes = axesOf.filter((a) => setOf[a].has(r.nodeId));
      });
      rows.sort((a, b) => (b.axes.length - a.axes.length) || (b.ms - a.ms) || (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0));
      contribOf = {};
      axesOf.forEach((a) => {
        contribOf[a] = { matched: rows.filter((r) => r.axes.indexOf(a) >= 0).length, weight: 1 };
      });
      contribOf.order = 'axes desc → at desc → nodeId asc';
    }
    const shown = (limit > 0 && rows.length > limit) ? rows.slice(0, limit) : rows;
    const sinceIso = new Date(since).toISOString();

    const traceOf = searchTrace.build({
      withTime: !!ctx.args.explainTime,
      axis: about ? '元数据（时间）× 字面（主题）' : '元数据（时间）',
      aliases: aliasExpanded.matched ? aliasExpanded.terms : [],
      hitCount: rows.length, ms: Number(process.hrtime.bigint() - t0Hr) / 1e6, ids: rows.map((r) => r.nodeId)
    });
    if (ctx.args.json) {
      ctx.outJson({
        project: project,
        since: { raw: String(ctx.args.since), at: sinceIso, ms: since, relativeMs: sf.relative ? sf.relative.ms : null },
        now: nf.value === null ? null : new Date(nf.value).toISOString(),
        about: about || null,
        windowNodes: inWindow.size, aboutNodes: aboutSet ? aboutSet.size : null, aboutHitCount: aboutHitCount,
        hitCount: rows.length, shown: shown.length, truncated: shown.length < rows.length,
        rows: shown.map((r) => Object.assign({ nodeId: r.nodeId, topic: r.topic, path: r.path, at: r.at, rev: r.rev }, (r.axes ? { axes: r.axes } : {}))),
        /* 【别名表】只在真展开时出现（既有消费者的 JSON 面一个键都不多） */
        alias: aliasExpanded.matched
          ? { input: aliasExpanded.input, terms: aboutTerms, matched: aliasExpanded.hits.map((x) => x.alias + ' → ' + x.term) }
          : null,
        /* 【多轴组合】`contrib` 放在 **trace 里面**（只在给了 --axes 时出现；默认档 trace 一个键都不多） */
        trace: contribOf ? Object.assign({}, traceOf, { contrib: contribOf }) : traceOf,   // 【T-080】
        notes: {
          timeAxis: '时间 = 该节点**最后一次被写**的时刻（.changes.jsonl，与 timeline 同源）',
          aboutAxis: about ? '主题 = searchItems 的命中（与 search 同一实现），取**交集**' : '没给 --about ⇒ 只按时间',
          aliasAxis: aliases.disabled() ? '本次 `AI_MINDMAP_NO_ALIASES` 已把别名表停用（只按字面）'
            : '`--about` 命中别名时，会把展开出的**库内词**并进同一个节点集合（与 search 同一份词表）',
          noClock: '相对 --since 必须配 --now（本命令不读墙钟）'
        }
      });
      return;
    }
    ctx.out('最近改过' + (about ? '、且讲「' + about + '」' : '') + '的节点 · 项目 ' + project
      + ' · 界 ' + sinceIso + '（--since ' + ctx.args.since + (sf.relative ? ' = ' + sf.relative.ms + ' ms 前' : '') + '）');
    ctx.out('  时间窗内节点 ' + inWindow.size + ' 个' + (about ? ' · 主题命中节点 ' + (aboutSet ? aboutSet.size : 0) + ' 个（命中 ' + aboutHitCount + ' 条）' : '')
      + ' ⇒ 交集 ' + rows.length + ' 个');
    if (aliasExpanded.matched) {
      ctx.out('  经别名命中：' + aliasExpanded.hits.map((x) => x.alias + ' → ' + x.term).join(' / ')
        + '（`--about` 与 `search` 用**同一份**别名表与展开实现 ⇒ 「' + about + '」与「'
        + aboutTerms.join(' / ') + '」得到同一批节点）');
    }
    if (!rows.length) {
      ctx.out('  （没有同时满足的节点 —— 这不是"没有笔记"，是"这段时间里没有讲这件事的"：'
        + '时间窗单独看有 ' + inWindow.size + ' 个）');
      return;
    }
    shown.forEach((r) => ctx.out('  ' + r.at + '  [' + r.nodeId + '] ' + r.topic
      + (r.axes ? '  {' + r.axes.join(',') + '}' : '')
      + (r.path.length ? '  ← ' + r.path.join(' / ') : '')));
    ctx.out(searchTrace.line(Object.assign({}, traceOf, { withTime: !!ctx.args.explainTime })));
    ctx.out('  显示 ' + shown.length + ' / ' + rows.length + ' 条' + (shown.length < rows.length ? '（--limit 0 表示不截断）' : ''));
  }
};
