/* ============================================================
 * src/retrieval-trace.js — 「AI 回答前到底查了什么」的**记录与汇总**（Node 侧，零依赖）
 * ------------------------------------------------------------
 * 背景（图纸条目 `ai-retr-trace` / 功能池 `F-028`）：AI 问答那一侧此前是"把情境拼进提示词就问"，
 * 没有任何一步记录**它查过什么**。于是"答偏了"只能猜，`zero 命中` 与 `根本没查` 也分不开。
 *
 * 机制（一条不变量：**默认零成本**）：
 *   · 只有设了环境变量 `AI_MINDMAP_TRACE_FILE` 才记录；没设 ⇒ `record()` 第一行就返回 false，
 *     不建目录、不读盘、不解析（默认档不慢也不落盘）。
 *   · `ask` 在拉起内嵌 DSH **之前**把该变量指向一个临时文件；内嵌 AI 若真的调用了本工程的
 *     `search` / `search-all` / `recent`，命令层就追加一行 JSONL（每次检索一行）。
 *   · ask 返回后读回这个文件 → 汇总成 `{searches, keywords, hitIds, fed}`，
 *     放进 `--json` 的 `trace` 字段，并在文本档末尾打一行"查了什么"。
 *
 * 记录形状（每行一条，字段**只增不改**）：
 *   `{at, cmd, keyword, tag, hitCount, ids[], matchIn{}, routes[]?}`
 *   · `ids` 是**本次返回的**命中（已过 --limit/--max-bytes 预算）——"返回了"才是"被查了"；
 *   · `routes` 只在调用方给了 `--explain` 时才有（逐路名次条数）。
 *
 * 纪律：记录**绝不**影响检索结果（写失败吞掉并返回 false；不抛、不改 stdout）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

/** 当前要写到的 trace 文件（未设置 ⇒ 空串 = 关闭） */
function file() {
  return String(process.env.AI_MINDMAP_TRACE_FILE || '').trim();
}

/** 是否开启（调用方据此决定是否付出"组装 entry"的成本） */
function enabled() {
  return !!file();
}

/**
 * 追加一条记录。**关闭 / 写失败一律返回 false，不抛**（trace 不许影响检索）。
 * @param {object} entry `{cmd, keyword, tag, hitCount, ids, matchIn, routes?}`
 * @returns {boolean} 真的写进去了
 */
function record(entry) {
  const f = file();
  if (!f) return false;
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const line = JSON.stringify(Object.assign({ at: new Date().toISOString() }, entry || {}));
    fs.appendFileSync(f, line + '\n', 'utf8');
    return true;
  } catch (e) {
    return false;
  }
}

/**
 * 读回一个 trace 文件（坏行跳过，不因一行坏 JSON 丢掉整份）。
 * @param {string} f
 * @returns {object[]}
 */
function readAll(f) {
  if (!f || !fs.existsSync(f)) return [];
  const out = [];
  String(fs.readFileSync(f, 'utf8')).split('\n').forEach((line) => {
    const s = line.trim();
    if (!s) return;
    try { out.push(JSON.parse(s)); } catch (e) { /* 坏行跳过：trace 不是判据 */ }
  });
  return out;
}

/**
 * 汇总成"给模型看的内容"与"AI 查了什么"。
 * @param {object[]} entries `readAll` 的结果
 * @param {{fedIds?:string[]}} [opts] `fedIds` = 最终作为情境喂给模型的节点
 * @returns {{searches:object[], keywords:string[], hitIds:string[], fed:string[]}}
 */
function summarize(entries, opts) {
  const list = Array.isArray(entries) ? entries : [];
  const keywords = [];
  const hitIds = [];
  const seenK = new Set();
  const seenI = new Set();
  const searches = list.map((e) => {
    const kw = String(e.keyword === undefined || e.keyword === null ? '' : e.keyword);
    const tag = String(e.tag === undefined || e.tag === null ? '' : e.tag);
    if (kw && !seenK.has(kw)) { seenK.add(kw); keywords.push(kw); }
    (Array.isArray(e.ids) ? e.ids : []).forEach((id) => { if (!seenI.has(id)) { seenI.add(id); hitIds.push(id); } });
    return { cmd: e.cmd || '', keyword: kw, tag: tag, hitCount: Number(e.hitCount) || 0,
      ids: Array.isArray(e.ids) ? e.ids.slice() : [], routes: Array.isArray(e.routes) ? e.routes : null };
  });
  return {
    searches: searches,
    keywords: keywords,
    hitIds: hitIds,
    fed: (Array.isArray(opts && opts.fedIds) ? opts.fedIds : []).map(String)
  };
}

/** 人话一行（文本档用）：`查了 2 次（关键词 a、b）/ 命中 7 条 / 喂给模型 1 个节点` */
function line(trace) {
  const t = trace || { searches: [], keywords: [], hitIds: [], fed: [] };
  const n = t.searches.length;
  if (!n) return '查了什么：**没有检索**（这一次只用了提示词里的情境；"没查"与"查了 0 条"是两件事，这里如实说没查）';
  return '查了什么：' + n + ' 次检索（' + (t.keywords.length ? '关键词 ' + t.keywords.join('、') : '纯标签')
    + '）｜命中 ' + t.hitIds.length + ' 个节点｜喂给模型 ' + t.fed.length + ' 个节点'
    + (t.hitIds.length ? '（' + t.hitIds.slice(0, 5).join(', ') + (t.hitIds.length > 5 ? ' …' : '') + '）' : '');
}

module.exports = { file: file, enabled: enabled, record: record, readAll: readAll, summarize: summarize, line: line };
