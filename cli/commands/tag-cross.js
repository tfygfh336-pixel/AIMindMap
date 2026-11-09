/* ============================================================
 * cli/commands/tag-cross.js —— 标签的两条：跨库统计表 + 正文 `#中文标签` 提议（tmw6fvo7c）
 * ------------------------------------------------------------
 *   tag-cross                 每个标签 → 项目数 / 节点数 / 最近一次使用（按节点数降序，默认前 10）
 *   tag-cross --hash          正文里的 `#中文标签` 提议：**只报告、不写盘**，每条带依据行号
 *   --top <n> / --json
 *
 * 时间口径：`lastAt` = 该标签涉及的节点里，**变更日志里最后一次被写**的时间（与 tag-page 同一个
 *  `changes.lastTouchedByNode`，不另造口径）。没有日志的节点不计时，标签全无日志 ⇒ lastAt=null。
 *
 * `#` 的边界（中文标签规则，写死在这里唯一一处）：
 *   · `#` 前必须是行首 / 空白 / 标点（`（`、`「`、`，` 等）—— `abc#标签` 不算；
 *   · `#` 后必须是**汉字**且**至少 2 个汉字**：`#测试标签` 算，`#abc` / `#123` / `#—` 都不算；
 *   · 遇到非汉字（字母/数字/标点/空白）即截断 —— `#测试标签 v2` 只取「测试标签」。
 * ============================================================ */
'use strict';

const fs = require('fs');
const changes = require('../../src/changes.js');

const USAGE = '标签两条：\n  tag-cross [--top <n>] [--json]        跨库统计（项目数 / 节点数 / 最近使用）\n  tag-cross --hash [--json]             正文 #中文标签 提议（只报告，不写盘）';

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff]/;
const HASH_RE = /(^|[\s（(【\[「『，,。；;：:、!！?？>》])(#([\u3400-\u4dbf\u4e00-\u9fff]{2,}))/g;

/** 从一段纯文本里抽 `#中文标签`，带**行号**（1 起）与上下文 */
function hashTagsIn(text) {
  const out = [];
  const s = String(text || '');
  if (s.indexOf('#') < 0) return out;
  const lines = s.split('\n');
  const seen = new Set();
  lines.forEach((line, i) => {
    let m;
    HASH_RE.lastIndex = 0;
    while ((m = HASH_RE.exec(line)) !== null) {
      const tag = m[3];
      const key = (i + 1) + '#' + tag;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ line: i + 1, tag: tag, context: line.trim().slice(0, 60) });
    }
  });
  return out;
}

const plain = (html) => String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d)>/gi, '\n').replace(/<[^>]+>/g, '');

function scan(ctx) {
  const tags = new Map();          // tag -> {projects:Set, nodes:0, ids:[]}
  const proposals = [];            // {project,nodeId,topic,line,tag,context,where}
  const names = ctx.store.list().map((p) => p.name).sort();
  names.forEach((name) => {
    let data;
    try { data = ctx.store.read(name).data; } catch (e) { return; }
    let logText = '';
    try { logText = fs.readFileSync(ctx.store.changeLogFile(name), 'utf8'); } catch (e) { logText = ''; }
    const touched = changes.lastTouchedByNode(changes.parseLog(logText).entries).byNode;
    (function walk(n) {
      if (!n || typeof n !== 'object') return;
      const ts = Array.isArray(n.tags) ? n.tags.filter((t) => typeof t === 'string' && t.trim()) : [];
      ts.forEach((t) => {
        if (!tags.has(t)) tags.set(t, { projects: new Set(), nodes: 0, ids: [] });
        const rec = tags.get(t);
        rec.projects.add(name); rec.nodes += 1; rec.ids.push(n.id);
      });
      const hit = touched.get(n.id);
      const at = hit && hit.at ? hit.at : null;
      ts.forEach((t) => { const rec = tags.get(t); if (at && (!rec.lastAt || at > rec.lastAt)) rec.lastAt = at; });
      [['detail', n.detail]].forEach(([where, html]) => {
        hashTagsIn(plain(html)).forEach((x) => proposals.push({ project: name, nodeId: n.id, topic: n.topic || '', where: where, line: x.line, tag: x.tag, context: x.context }));
      });
      (Array.isArray(n.items) ? n.items : []).forEach((it) => {
        if (!it) return;
        hashTagsIn(plain(it.html)).forEach((x) => proposals.push({ project: name, nodeId: n.id, topic: n.topic || '', where: 'items[' + (it.id || '?') + ']', line: x.line, tag: x.tag, context: x.context }));
      });
      (n.children || []).forEach(walk);
    })(data.data);
  });
  return { tags: tags, proposals: proposals };
}

module.exports = {
  hashTagsIn: hashTagsIn,
  tagCross(ctx) {
    const wantHash = !!ctx.args.hash;
    const top = ctx.intOption('top', { min: 1, max: 200, def: 10 });
    const { tags, proposals } = scan(ctx);

    if (wantHash) {
      const wouldTouch = new Map();     // nodeId -> Set(tag)
      proposals.forEach((p) => {
        if (!wouldTouch.has(p.project + '/' + p.nodeId)) wouldTouch.set(p.project + '/' + p.nodeId, new Set());
        wouldTouch.get(p.project + '/' + p.nodeId).add(p.tag);
      });
      if (ctx.args.json) {
        ctx.outJson({ ok: true, proposals: proposals, wouldTouchNodes: wouldTouch.size,
          wouldAddTags: proposals.length });
        return;
      }
      if (!proposals.length) {
        ctx.out('正文里没有 `#中文标签` 提议（规则：# 后至少 2 个汉字；#abc / #123 / #— 都不算）。');
        return;
      }
      ctx.out('`#中文标签` 提议：' + proposals.length + ' 条（**只报告，不写盘**）');
      proposals.slice(0, 50).forEach((p) => {
        ctx.out('  ' + p.project + ' / ' + p.nodeId + '  ' + p.where + ':' + p.line + '  #' + p.tag
          + '  —— ' + p.context);
      });
      ctx.out('若写盘会改：' + wouldTouch.size + ' 个节点、' + proposals.length + ' 个标签（dry-run 清单见 --json）');
      return;
    }

    const rows = Array.from(tags.entries()).map(([tag, rec]) => ({
      tag: tag, projects: rec.projects.size, nodes: rec.nodes, lastAt: rec.lastAt || null
    })).sort((a, b) => (b.nodes - a.nodes) || (a.tag < b.tag ? -1 : 1));

    if (ctx.args.json) { ctx.outJson({ ok: true, total: rows.length, top: top, rows: rows }); return; }
    ctx.out('标签跨库统计：' + rows.length + ' 个标签（按节点数降序，前 ' + top + '）');
    rows.slice(0, top).forEach((r) => {
      ctx.out('  ' + r.tag.padEnd(18) + ' 项目 ' + String(r.projects).padStart(2)
        + ' ｜ 节点 ' + String(r.nodes).padStart(4) + ' ｜ 最近 ' + (r.lastAt ? r.lastAt.slice(0, 10) : '（无日志）'));
    });
  }
};
