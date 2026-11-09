/* ============================================================
 * src/vocab-terms.js — 用 `docs/TAGS.md` §4 的词表做**最小语义扩召回**（不装模型）
 * ------------------------------------------------------------
 * 目的：查询词与库里的标签不是同一个说法时（"无线安全" vs 标签"无线"），
 * 字面检索靠不上、语义模型又没有 ⇒ 用**同义词表**这一层兜底。
 *
 * 口径：
 *   · 词表来源 = `docs/TAGS.md` §4 的 39 个标签（**唯一的词表本体**，本模块不另写一份）。
 *   · 匹配 = 双向**子串**：查询里含某个标签，或标签里含查询（都要求 ≥2 字）。
 *   · 只增候选、不改排序权重（调用方把结果当"别名展开"追加）。
 *   · 默认关闭（`--vocab` 才用），保证不给参数时输出逐字节不变。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

let cache = null;

/** 读 §4 的标签表（形如 `| `标签` | 含义 | ...`）；读不到 ⇒ 空表（不抛，检索不能因此失败） */
function loadLabels() {
  if (cache) return cache;
  cache = [];
  try {
    const file = path.resolve(__dirname, '..', 'docs', 'TAGS.md');
    const text = fs.readFileSync(file, 'utf8');
    const sec = text.split(/^## 4\./m)[1] || '';
    sec.split('\n').forEach((line) => {
      const m = line.match(/^\|\s*`([^`]+)`\s*\|/);
      if (m && m[1].trim()) cache.push(m[1].trim());
    });
  } catch (e) { cache = []; }
  return cache;
}

/**
 * 给定查询，返回**可拿来再搜一次**的词表标签（去重、去掉与查询完全相同的）。
 * @param {string} query
 * @param {number} [max] 最多几个（默认 3，避免一次展开太多把噪声放大）
 * @returns {string[]}
 */
function termsFor(query, max) {
  const q = String(query || '').trim();
  if (q.length < 2) return [];
  const limit = Number(max) > 0 ? Number(max) : 3;
  const out = [];
  loadLabels().forEach((label) => {
    if (label === q) return;
    const hit = (q.indexOf(label) >= 0) || (label.indexOf(q) >= 0);
    if (hit && out.indexOf(label) < 0) out.push(label);
  });
  return out.slice(0, limit);
}

module.exports = { loadLabels, termsFor };
