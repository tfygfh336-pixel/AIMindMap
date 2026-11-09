/* ============================================================
 * src/search-suggest.js — 零结果时的「相近词建议」（不编、不引模型）
 * ------------------------------------------------------------
 * 只用三处**已有**的历史：① 别名表（src/aliases.js 的库内词）② 库里用过的标签 ③ 库内标题。
 * 建议的来源必须能被指出（每条带 why），没有就明说"没有候选"，绝不生成新词。
 * ============================================================ */
'use strict';

/**
 * @param {string} word 用户敲的词
 * @param {{aliases?:Array<{term:string,aliases:string[]}>, vocab?:string[], tags?:string[], titles?:string[]}} pool
 * @param {number} [max]
 * @returns {{term:string, why:string}[]}
 */
function suggest(word, pool, max) {
  const w = String(word || '').trim();
  const out = [];
  if (w.length < 2) return out;
  const lower = w.toLowerCase();
  const p = pool || {};
  (p.aliases || []).forEach((e) => {
    if ((e.aliases || []).some((a) => String(a).toLowerCase().indexOf(lower) >= 0 || lower.indexOf(String(a).toLowerCase()) >= 0)) {
      out.push({ term: e.term, why: '别名表里有相近说法：' + (e.aliases || []).join('、') });
    }
  });
  (p.tags || []).forEach((t) => {
    if (String(t).toLowerCase().indexOf(lower) >= 0) out.push({ term: String(t), why: '库里用过的标签' });
  });
  (p.vocab || []).forEach((t) => {
    if (String(t).toLowerCase().indexOf(lower) >= 0) out.push({ term: String(t), why: 'TAGS 词表里的标签' });
  });
  (p.titles || []).forEach((t) => {
    if (String(t).toLowerCase().indexOf(lower) >= 0) out.push({ term: String(t), why: '库内标题包含它' });
  });
  /* 兜底：整词不同但**共享 ≥2 个连续片段**（中文 bigram）的标题/标签 —— 只用来"提示可能想问的词"，
   * 不是扩召回（不改检索结果）。这一层只在上面全空时启用，且只取 3 条。 */
  if (!out.length && w.length >= 2) {
    const grams = new Set();
    for (let i = 0; i + 1 < w.length; i++) grams.add(w.slice(i, i + 2));
    const score = (t) => {
      const low = String(t).toLowerCase();
      let n = 0;
      grams.forEach((g) => { if (low.indexOf(g) >= 0) n += 1; });
      return n;
    };
    const cand = [];
    (p.titles || []).forEach((t) => { const n = score(t); if (n >= 2) cand.push({ term: String(t), n: n, why: "库内标题与它共享 " + n + " 个连续片段" }); });
    (p.tags || []).forEach((t) => { const n = score(t); if (n >= 2) cand.push({ term: String(t), n: n, why: "历史标签与它共享 " + n + " 个连续片段" }); });
    cand.sort((a, b) => b.n - a.n);
    cand.slice(0, 3).forEach((x) => out.push({ term: x.term, why: x.why }));
  }
  const seen = new Set();
  const uniq = out.filter((x) => { const k = x.term; if (seen.has(k)) return false; seen.add(k); return true; });
  return uniq.slice(0, Number(max) > 0 ? Number(max) : 3);
}

module.exports = { suggest: suggest };
