/* ============================================================
 * cli/commands/visual.js —— 从**画布内容源**直接生成 `mm-visual` 内联块（只读，不落盘）
 * ------------------------------------------------------------
 * 为什么有它：阉割版卡片（`dsh-inline-visual`）的输入以前只能手写 JSON/Markdown，
 * AI 想让老板"看画布上这块子树"，只能自己重新组织一份数据 —— 费事且容易和画布不一致。
 * 本命令把「项目 + 节点子树 / 关联笔记成员 / 当前选中节点」直接变成可粘贴的围栏，
 * 数据只从 `projects/<项目>/<项目>.json` **读**，不写任何文件。
 *
 * 用法（AI 侧一行）：
 *   node cli/mm-cli.js visual <项目> <节点id> [--detail] [--depth 3] [--kind tree] [--json]
 *   node cli/mm-cli.js visual <项目> --assoc <assocId> [--detail] [--json]
 *   node cli/mm-cli.js visual <项目> --selected --port 9337 [--detail] [--json]
 *
 * 规格不复制：四 kind 的写法与上限的唯一权威是插件自述
 * `D:\.user_skills\dsh-inline-visual\README.md`（tree 64 节点/4 层 · layers 8×12 · flow 9 步 · sketch 24×24）。
 * 本命令只做"取数 + 排版"，遇到超上限会**截断并如实写进 stats.truncated**（不静默丢）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const TREE_MAX_NODES = 64;
const TREE_MAX_DEPTH = 4;
const LABEL_MAX = 48;
const DETAIL_MAX_ITEMS = 8;
const DETAIL_ITEM_MAX = 80;

function projectFile(name) {
  return path.join(ROOT, 'projects', String(name), String(name) + '.json');
}

function loadProject(name) {
  const f = projectFile(name);
  if (!fs.existsSync(f)) throw new Error('项目不存在：' + name + '（找不到 ' + path.relative(ROOT, f) + '）');
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  return { j, file: f, root: (j.data && j.data.id) ? j.data : (j.root || null) };
}

function walk(node, fn, depth) {
  if (!node) return;
  fn(node, depth || 0);
  (node.children || []).forEach((c) => walk(c, fn, (depth || 0) + 1));
}

function findNode(node, id) {
  let hit = null;
  walk(node, (n) => { if (!hit && String(n.id) === String(id)) hit = n; });
  return hit;
}

function plain(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function clip(s, n) {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

/** 详情 → 卡片内的条目（详情是 HTML；按段落/列表项切，逐条截断） */
function detailItems(node) {
  const raw = String((node && node.detail) || '');
  if (!raw) return { items: [], chars: 0 };
  const chunks = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|h[1-6]|div)>/gi, '\n')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .split('\n')
    .map(plain)
    .filter(Boolean);
  const items = chunks.slice(0, DETAIL_MAX_ITEMS).map((x) => clip(x, DETAIL_ITEM_MAX));
  return { items, chars: plain(raw).length, total: chunks.length };
}

/** 子树 → tree 的 Markdown 列表写法（`# 标题` + 缩进 `- `） */
function treeMarkdown(rootNode, opts) {
  const o = opts || {};
  const maxDepth = Math.min(Number(o.depth) > 0 ? Number(o.depth) : TREE_MAX_DEPTH, TREE_MAX_DEPTH);
  const lines = [];
  const stats = { nodes: 0, truncated: 0, depthUsed: 0, detailChars: 0, detailItems: 0 };
  const st = { full: false };
  function rec(n, level) {
    if (st.full) { stats.truncated += 1; return; }
    if (level > maxDepth) { stats.truncated += 1; return; }
    if (stats.nodes >= TREE_MAX_NODES) { st.full = true; stats.truncated += 1; return; }
    const label = clip(n.topic || n.id, LABEL_MAX);
    lines.push((level === 0 ? '# ' + label : '  '.repeat(level) + '- ' + label));
    stats.nodes += 1;
    stats.depthUsed = Math.max(stats.depthUsed, level);
    (n.children || []).forEach((c) => rec(c, level + 1));
  }
  rec(rootNode, 0);
  if (o.detail) {
    const d = detailItems(rootNode);
    stats.detailChars = d.chars || 0;
    if (d.items.length) {
      lines.push('  - 详情（' + d.chars + ' 字' + (d.total > d.items.length ? '／显示前 ' + d.items.length + ' 段' : '') + '）');
      d.items.forEach((x) => lines.push('    - ' + x));
      stats.detailItems = d.items.length;
      stats.nodes += d.items.length;
    }
  }
  return { body: lines.join('\n'), stats };
}

/** 关联笔记 → tree（成员）或 layers（成员按项目分层） */
function assocFence(project, assocId, opts) {
  const o = opts || {};
  const { j } = loadProject(project);
  const list = Array.isArray(j.assoc) ? j.assoc : [];
  const a = list.find((x) => String(x.id) === String(assocId));
  if (!a) throw new Error('找不到关联笔记：' + assocId + '（该项目共 ' + list.length + ' 篇）');
  const ids = new Set();
  walk(j.data, (n) => ids.add(String(n.id)));
  const topicOf = (id) => {
    let t = '';
    walk(j.data, (n) => { if (!t && String(n.id) === String(id)) t = String(n.topic || ''); });
    return t;
  };
  const members = (a.members || []).map((m) => ({
    project: m.project || project,
    id: m.id,
    label: clip(topicOf(m.id) || ('(不在树上) ' + m.id), LABEL_MAX)
  }));
  const kind = String(o.kind || 'tree');
  let body;
  const lines = [];
  if (kind === 'layers') {
    const byProj = new Map();
    members.forEach((m) => {
      if (!byProj.has(m.project)) byProj.set(m.project, []);
      byProj.get(m.project).push(m.label);
    });
    lines.push('# ' + clip(a.title || assocId, LABEL_MAX));
    Array.from(byProj.entries()).slice(0, 8).forEach(([p, labels]) => {
      lines.push('- ' + p);
      labels.slice(0, 12).forEach((x) => lines.push('  - ' + x));
    });
  } else {
    lines.push('# ' + clip(a.title || assocId, LABEL_MAX));
    members.slice(0, TREE_MAX_NODES).forEach((m) => lines.push('  - ' + m.label));
  }
  body = lines.join('\n');
  const stats = { nodes: members.length, truncated: Math.max(0, members.length - TREE_MAX_NODES), depthUsed: 1, detailChars: 0, detailItems: 0 };
  if (o.detail && a.note) {
    const d = detailItems({ detail: a.note });
    stats.detailChars = d.chars || 0;
    const extra = [];
    extra.push('  - 笔记（' + (d.chars || 0) + ' 字' + (d.total > d.items.length ? '／显示前 ' + d.items.length + ' 段' : '') + '）');
    d.items.forEach((x) => extra.push('    - ' + x));
    body = body + '\n' + extra.join('\n');
    stats.detailItems = d.items.length;
  }
  return { body, stats, kind, id: a.id, title: a.title || '' };
}

/** 当前选中节点：走 CDP（scripts/ui-probe.js，只读），不碰 renderer/ 与 main.js */
function selectedNodeViaCdp(project, port) {
  const probe = path.join(ROOT, 'scripts', 'ui-probe.js');
  if (!fs.existsSync(probe)) throw new Error('缺 scripts/ui-probe.js（当前选中节点要靠它读界面）');
  const expr = 'JSON.stringify((function(){try{var MM=window.MM;if(!MM||!MM.getState)return{ok:false,why:"界面没有 MM.getState"};var st=MM.getState();var ad=MM.adapter;var sel=ad&&ad.getSelected?ad.getSelected(st.jm):null;return{ok:!!sel,id:sel?String(sel.id):null,project:st&&st.project?String(st.project.name):null};}catch(e){return{ok:false,why:String(e&&e.message||e)}}})())';
  const out = execFileSync(process.execPath, [probe, '--port=' + port, '--eval', expr], { cwd: ROOT, encoding: 'utf8', timeout: 30000 });
  const j = JSON.parse(out);
  const v = typeof j.eval === 'string' ? JSON.parse(j.eval) : j.eval;
  if (!v || !v.ok || !v.id) throw new Error('界面没有选中节点（' + ((v && v.why) || '可能停在空工作区') + '）；请先在画布上点一个节点，或改用 `visual <项目> <节点id>`');
  if (v.project && String(v.project) !== String(project)) throw new Error('界面当前打开的是「' + v.project + '」，不是「' + project + '」——先切项目或改用显式节点 id');
  return v.id;
}

function fence(body) {
  return '```mm-visual\n' + body + '\n```';
}

function main(ctx) {
  const args = ctx.args || {};
  const pos = Array.isArray(args._) ? args._ : [];
  const project = ctx.projectName || pos[0] || args.project;
  if (!project) ctx.error('visual 需要项目名：node cli/mm-cli.js visual <项目> [<节点id> | --assoc <id> | --selected --port N]');
  const nodeId = pos[1] || args.node || '';
  const wantJson = !!args.json;
  const detail = !!args.detail;

  let result;
  if (args.assoc) {
    result = assocFence(project, args.assoc, { detail, kind: args.kind });
  } else {
    let id = nodeId;
    if (!id && args.selected) id = selectedNodeViaCdp(project, args.port || 9337);
    if (!id) ctx.error('给一个节点 id，或用 --assoc <assocId> / --selected --port <端口>');
    const { j } = loadProject(project);
    const node = findNode(j.data || j.root, id);
    if (!node) ctx.error('节点不存在：' + id + '（项目 ' + project + '）');
    const r = treeMarkdown(node, { detail, depth: args.depth });
    result = { body: r.body, stats: r.stats, kind: 'tree', id: node.id, title: String(node.topic || '') };
  }

  const text = fence(result.body);
  if (wantJson) {
    ctx.outJson({
      ok: true, project, kind: result.kind, id: result.id, title: result.title,
      stats: Object.assign({ chars: text.length, bodyChars: result.body.length }, result.stats),
      fence: text
    });
    return;
  }
  ctx.out(text);
}

module.exports = { main };
