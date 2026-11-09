/* ============================================================
 * src/tag-governance.js —— 标签治理的四条**汇总视图**（tmw78u9la）
 * ------------------------------------------------------------
 * 只组合既有实现，不另造口径：
 *   · `src/tag-overbroad.js`（过泛判据）· `src/changes.js`（lastAt 唯一来源）
 *   · 词表只用来标 `inVocab`，**不往候选池加词**（候选池只来自本库真用过的标签）
 *
 * 四条：
 *   ① 推荐（历史命中）  —— 由 `tag-suggest` 承担（本模块不重复）
 *   ② 变体合并建议      —— 一个标签是另一个的**前缀**且短的那个用得更多 ⇒ 可能该统一
 *   ③ 过泛拆分建议      —— 过泛标签按**父主题**分组给 top 组（各组节点数 + 最近使用）
 *   ④ 不存在的标签      —— 由 `tag-page` 的零结果路径承担（本模块不重复）
 * ============================================================ */
'use strict';

const changes = require('./changes.js');

/** 扫全库：tag → {nodes, ids[]}；node → {parents[], tags[], at} */
function scanTree(store) {
  const byTag = new Map();
  const nodeInfo = new Map();
  const names = store.list().map((p) => p.name).sort();
  names.forEach((name) => {
    let data;
    try { data = store.read(name).data; } catch (e) { return; }
    let logText = '';
    try { logText = require('fs').readFileSync(store.changeLogFile(name), 'utf8'); } catch (e) { logText = ''; }
    const touched = changes.lastTouchedByNode(changes.parseLog(logText).entries).byNode;
    (function walk(n, parents) {
      if (!n || typeof n.id !== 'string') return;
      const tags = (Array.isArray(n.tags) ? n.tags : []).filter((t) => typeof t === 'string' && t.trim());
      const hit = touched.get(n.id);
      nodeInfo.set(name + '/' + n.id, { project: name, id: n.id, topic: n.topic || '', parents: parents.slice(),
        tags: tags.slice(), at: hit && hit.at ? hit.at : null });
      tags.forEach((t) => {
        if (!byTag.has(t)) byTag.set(t, { nodes: 0, keys: [] });
        const rec = byTag.get(t); rec.nodes += 1; rec.keys.push(name + '/' + n.id);
      });
      (n.children || []).forEach((c) => walk(c, parents.concat([n.topic || n.id])));
    })(data.data, []);
  });
  return { byTag: byTag, nodeInfo: nodeInfo, projects: names.length };
}

const lastAtOf = (rec, nodeInfo) => {
  let at = null;
  rec.keys.forEach((k) => { const n = nodeInfo.get(k); if (n && n.at && (!at || n.at > at)) at = n.at; });
  return at;
};

/** ② 变体合并建议：前缀关系（短的用得更多 ⇒ 长的多半是同一件事的另一种写法） */
function mergeCandidates(byTag, nodeInfo, limit) {
  const list = Array.from(byTag.keys()).sort();
  const out = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = 0; j < list.length; j++) {
      if (i === j) continue;
      const a = list[i], b = list[j];
      if (b.length <= a.length || b.indexOf(a) !== 0) continue;   // a 是 b 的前缀
      const ra = byTag.get(a), rb = byTag.get(b);
      const suffix = b.slice(a.length);
      /* 只在'长的那半只是连接词/极短后缀'时才算**变体**；否则它是子主题（不该合并） */
      const kind = /^(与|和|的|、|及)/.test(suffix) ? 'merge' : 'subtopic';   // 只有连接词后缀才算'同一件事的另一种写法'
      out.push({ keep: a, mergeIn: b, kind: kind, suffix: suffix, aNodes: ra.nodes, bNodes: rb.nodes,
        aLastAt: lastAtOf(ra, nodeInfo), bLastAt: lastAtOf(rb, nodeInfo) });
    }
  }
  return out.slice(0, limit || 5);
}

/** ③ 过泛拆分建议：按父主题分组，给 top 组（组名 = 直接父标题） */
function splitSuggestions(tag, byTag, nodeInfo, limit) {
  const rec = byTag.get(tag);
  if (!rec) return null;
  const groups = new Map();
  rec.keys.forEach((k) => {
    const n = nodeInfo.get(k);
    const parent = n && n.parents.length ? n.parents[n.parents.length - 1] : '（顶层）';
    if (!groups.has(parent)) groups.set(parent, { parent: parent, nodes: 0, lastAt: null });
    const g = groups.get(parent);
    g.nodes += 1;
    if (n && n.at && (!g.lastAt || n.at > g.lastAt)) g.lastAt = n.at;
  });
  const rows = Array.from(groups.values()).sort((x, y) => (y.nodes - x.nodes) || (x.parent < y.parent ? -1 : 1));
  return { tag: tag, total: rec.nodes, groups: rows.slice(0, limit || 3) };
}

module.exports = { scanTree: scanTree, mergeCandidates: mergeCandidates, splitSuggestions: splitSuggestions, lastAtOf: lastAtOf };
