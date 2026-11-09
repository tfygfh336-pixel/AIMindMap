/* ============================================================
 * cli/commands/link-why.js —— 【tmw4la2zp · 自省提示】`link-why [<项目>…]`
 * ------------------------------------------------------------
 * 一件事：量"链接与关联有没有写为什么"，并**留一个可复跑的基线**。
 *
 * ## 为什么是"量"而不是"改数据"
 *   实测（2026-11-06）：1091 条跨项目链接 100% 带 `caption`、17 篇关联笔记 100% 带 `note`，
 *   读侧 `related` 也已经把 caption 打出来 ⇒ **字段与读侧都不缺**，缺的是**写的时候有人提醒**。
 *   所以最便宜的实验是"加一句提示 + 两周后用同一条命令再量"，本命令就是那把尺子（只读）。
 *
 * ## 口径
 *   判据在 `src/link-why.js`（唯一实现）：覆盖率 / "为什么型"占比（粗判据，**只报数不判好坏**）/
 *   短到像标签的条数。`--json` 给每个项目 + 全库两份读数，两跑逐字节相同。
 *
 * ## 只读
 *   不写盘、不进 `WRITE_COMMANDS` / `DRY_RUN_COMMANDS`、没有 `--dry-run`。
 * ============================================================ */
'use strict';

const tree = require('../../src/tree-utils.js');
const linkWhy = require('../../src/link-why.js');

const USAGE = '用法: link-why [<项目>…] [--json]';

function compareProjectNames(a, b) { return a < b ? -1 : (a > b ? 1 : 0); }

/** 从一个项目的数据里抽两列样本（links 的 caption / assoc 的 note） */
function sampleOf(data) {
  const links = [];
  const assoc = [];
  tree.walk(data && data.data, (n) => {
    (n.links || []).forEach((l) => { if (l && typeof l === 'object') links.push(l.caption); });
  });
  (data && Array.isArray(data.assoc) ? data.assoc : []).forEach((a) => { if (a && typeof a === 'object') assoc.push(a.note); });
  return { links: links, assoc: assoc };
}

module.exports = {
  linkWhy(ctx) {
    const all = ctx.store.list().map((p) => p.name).sort(compareProjectNames);
    if (!all.length) ctx.error('库里一个项目都没有 —— 先 `init <项目>`');

    const named = [];
    (Array.isArray(ctx.args._) ? ctx.args._ : []).forEach((x) => {
      const n = (typeof x === 'string') ? x.trim() : '';
      if (n && named.indexOf(n) < 0) named.push(n);
    });
    if (named.length) {
      const missing = named.filter((n) => all.indexOf(n) < 0);
      if (missing.length) ctx.error('点名的项目不在库里：' + missing.join(' / ')
        + ' · 库里现有 ' + all.length + ' 个：' + all.join(' / ') + '（名字要写目录名）');
    }
    const names = named.length ? named.slice().sort(compareProjectNames) : all;

    const skipped = [];
    const perProject = [];
    const allLinks = [];
    const allAssoc = [];
    /* 【tmw4mnp81】`--ask` 需要"节点 → 它连出去的每一条边"的明细（含目标标题）——
     * 这跟 `sampleOf` 拿的"一串 caption"不是一件事，所以另外收一份；
     * 只在 `--ask` 时才做（不给就一分钱不花）。目标标题走**全库 id→标题**一张表（跨项目也能解析）。 */
    const wantAsk = !!ctx.args.ask;
    const askRows = [];
    let topicIndex = null;
    if (wantAsk) {
      topicIndex = new Map();
      names.forEach((name) => {
        let data = null;
        try { data = ctx.store.read(name).data; } catch (e) { return; }
        const walk = (n) => { if (!n) return; if (!topicIndex.has(n.id)) topicIndex.set(n.id, n.topic || '(无标题)'); (n.children || []).forEach(walk); };
        if (data && data.data) walk(data.data);
      });
    }
    names.forEach((name) => {
      let data = null;
      try { data = ctx.store.read(name).data; }
      catch (e) { skipped.push({ project: name, reason: String((e && e.message) || e) }); return; }
      const s = sampleOf(data);
      allLinks.push.apply(allLinks, s.links);
      allAssoc.push.apply(allAssoc, s.assoc);
      if (wantAsk) {
        const walk = (n) => {
          if (!n) return;
          (n.links || []).forEach((l) => {
            if (!l || typeof l !== 'object') return;
            askRows.push({
              project: name, id: n.id, topic: n.topic || '(无标题)',
              targetProject: l.project || null, targetId: l.id || null,
              targetTopic: topicIndex.get(l.id) || null,
              caption: l.caption
            });
          });
          (n.children || []).forEach(walk);
        };
        if (data && data.data) walk(data.data);
      }
      const sum = linkWhy.summarize(s);
      perProject.push({ project: name, links: sum.links, assoc: sum.assoc, needsAttention: sum.needsAttention });
    });

    const ask = wantAsk ? linkWhy.promptsOf(askRows) : null;

    const total = linkWhy.summarize({ links: allLinks, assoc: allAssoc });
    const payload = {
      ok: true,
      command: 'link-why',
      scope: names.length === all.length ? '全库' : names,
      projects: perProject,
      total: total,
      scan: { projects: names.length, skipped: skipped },
      /* 基线的意义写在返回里：两周后用同一条命令再量，比这个数 */
      baseline: {
        /* 口径必须跟着数一起给：同一个命令点不点名项目，whyPct 差得很远（实测 comnet 40.7% vs 全库 17.5%）
         * ⇒ 裸引这个数就是错的，所以 scope 与它同格返回、回显里也印在一起。 */
        scope: named.length ? ('点名 ' + names.length + ' 个项目：' + names.join(', ')) : ('全库 ' + names.length + ' 个项目'),
        capturedAt: new Date().toISOString().slice(0, 10),
        whyPct: total.links.whyPct,
        coveragePct: total.links.coveragePct,
        note: '这是**基线**：加"写完必须写为什么"的提示之后，用**同一条命令（同口径）**再量，看 whyPct 怎么变'
      },
      note: '只读；"为什么型"是**粗判据**（能说像在解释，说不了解释得对不对）⇒ 只报数、不判好坏'
    };
    if (ask) payload.ask = ask;
    if (ctx.args.json) { ctx.outJson(payload); return; }

    ctx.out('链接的"为什么"覆盖度 · ' + (named.length ? '点名 ' + names.length + ' 个项目' : '全库 ' + names.length + ' 个项目'));
    const L = total.links;
    ctx.out('  跨项目链接 ' + L.total + ' 条：带 caption ' + L.captioned
      + (L.coveragePct === null ? '' : '（' + L.coveragePct + '%）')
      + ' · 缺理由 ' + L.missing
      + ' · 短到像标签 ' + L.tooShort
      + (L.minLen === null ? '' : ' · 长度 ' + L.minLen + '–' + L.maxLen + ' 字'));
    ctx.out('  其中"为什么型"（含 因为/所以/对照/依赖/否则/前提…）：' + L.whyLike
      + (L.whyPct === null ? '' : '（' + L.whyPct + '%）')
      + ' ← **这是基线，两周后再量**（口径：' + payload.baseline.scope + '）');
    const A = total.assoc;
    ctx.out('  关联笔记 ' + A.total + ' 篇：带 note ' + A.noted
      + (A.coveragePct === null ? '' : '（' + A.coveragePct + '%）')
      + ' · 缺理由 ' + A.missing
      + (A.whyPct === null ? '' : ' · 其中"为什么型" ' + A.whyPct + '%'));

    if (perProject.length) {
      ctx.out('');
      ctx.out('逐项目（只列有链接或有关联的）：');
      perProject.filter((p) => p.links.total || p.assoc.total).forEach((p) => {
        ctx.out('  ' + p.project + '：链接 ' + p.links.total + '（缺理由 ' + p.links.missing
          + ' / 短 ' + p.links.tooShort + ' / 为什么型 ' + (p.links.whyPct === null ? '—' : p.links.whyPct + '%') + '）'
          + ' · 关联 ' + p.assoc.total + '（缺理由 ' + p.assoc.missing + '）');
      });
    }
    if (skipped.length) ctx.out('  （跳过 ' + skipped.length + ' 个读不动的项目：' + skipped.map((s) => s.project).join(',') + '）');
    ctx.out('');
    ctx.out('说明：字段与读侧都不缺（`related` 已回显 caption）⇒ 该改的是**写的时候有没有被提醒**；'
      + '本命令只报数，不判好坏。复跑同一句即可对比 —— **但必须同口径**：全库与点名项目是两个数。');

    /* ---- 【tmw4mnp81】`--ask`：给每条连出边一句反问（不需要模型） ---- */
    if (ask) {
      ctx.out('');
      ctx.out('「我当初为什么这么连」—— 每条连出边一句反问（**不需要任何模型**，就是一个反问）');
      ctx.out('  问得出来：' + ask.asked + ' 个节点 / ' + ask.links + ' 条边'
        + ' · **答不上来**：' + ask.unanswered + ' 条'
        + '（无 caption ' + ask.rows.filter((r) => r.verdict === 'missing').length
        + ' · caption 过短 ' + ask.rows.filter((r) => r.verdict === 'tooShort').length + '）');
      const bad = ask.rows.filter((r) => r.verdict !== 'ok');
      const show = bad.length ? bad : ask.rows;
      show.slice(0, 15).forEach((r, i) => {
        /* ⚠️ ✓ 这一档只表示"写了 caption 且不短"，**不表示**"写的是理由" ——
         *   `学习链路-7书` 那 560 条边全是「来源：第X章…」（出处，不是为什么），按长度判它是 ✓。
         *   真要判"像不像理由"得看上面的"为什么型"占比（WHY_RE 粗判据），那是另一栏。 */
        const mark = r.verdict === 'missing' ? '⚠️ 空缺' : (r.verdict === 'tooShort' ? '⚠️ 过短' : '✓ 有 caption');
        ctx.out('  ' + (i + 1) + '. ' + mark + ' ' + r.question);
        ctx.out('     ' + r.project + '/' + r.id + ' → ' + (r.targetProject || '?') + '/' + r.targetId
          + (r.caption ? (' ｜ caption：「' + r.caption + '」') : ' ｜ caption：（空）'));
      });
      if (show.length > 15) ctx.out('  …还有 ' + (show.length - 15) + ' 条（`--json` 里 `ask.rows` 是全量）');
      if (bad.length) ctx.out('  ⚠️ 上面标 ⚠️ 的就是「答不上来」的那些 —— 补一句为什么，比补一个分数有用。');
      ctx.out('  （✓ 只表示"写了 caption 且不短"，**不表示**"写的是理由"；判"像不像理由"看上面的"为什么型"占比）');
    }
  }
};
