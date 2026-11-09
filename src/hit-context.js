/* ============================================================
 * src/hit-context.js — 检索结果的**可读性三件**：命中定位 / 片段截断 / 高亮
 * ------------------------------------------------------------
 * 为什么单独一个模块：三件事都要"找到命中的那个词在哪"，散在命令层会写出第二套定位逻辑；
 * 这里纯字符串、零 I/O、可单测（`tests/hit-context.test.js`）。
 *
 * 口径：
 *   · 命中词 = 关键词本身 + 按标点/空白切开的各段（≥2 字），都去重；
 *   · 截断 = 命中位置前后各 `radius` 字（默认 20），两端被切掉时补 `…`；
 *   · 高亮 = 用 `**词**` 包住（终端里读得出来，且不用 ANSI ⇒ 测试与重定向输出都稳定）。
 * ============================================================ */
'use strict';

/** 关键词 → 命中词表（整句 + 切段，去重、长度 ≥2） */
function termsOf(keyword) {
  const raw = String(keyword === undefined || keyword === null ? '' : keyword).trim();
  if (!raw) return [];
  const out = [];
  const push = (t) => { const s = String(t || '').trim(); if (s.length >= 2 && out.indexOf(s) < 0) out.push(s); };
  push(raw);
  raw.split(/[\s,，、;；:：/|]+/).forEach(push);
  return out;
}

/** 在文本里找第一个命中的位置（返回 [start, end)），找不到 ⇒ null */
function locate(text, terms) {
  const s = String(text === undefined || text === null ? '' : text);
  const lower = s.toLowerCase();
  let best = null;
  (terms || []).forEach((t) => {
    const i = lower.indexOf(String(t).toLowerCase());
    if (i >= 0 && (!best || i < best[0])) best = [i, i + String(t).length];
  });
  return best;
}

/** 按命中位置截取上下文（前后各 radius 字）；没有命中 ⇒ 从头截 2*radius 字 */
function context(text, terms, radius) {
  const s = String(text === undefined || text === null ? '' : text);
  const r = Number(radius) > 0 ? Number(radius) : 20;
  const hit = locate(s, terms);
  let start = 0;
  let end = s.length;
  if (hit) {
    start = Math.max(0, hit[0] - r);
    end = Math.min(s.length, hit[1] + r);
  } else {
    end = Math.min(s.length, r * 2);
  }
  return (start > 0 ? '…' : '') + s.slice(start, end) + (end < s.length ? '…' : '');
}

/** 给命中词加 **…**（大小写不敏感；重叠区间合并，从后往前插，不嵌套） */
function mark(text, terms) {
  let s = String(text === undefined || text === null ? "" : text);
  const lower = s.toLowerCase();
  const ranges = [];
  (terms || []).filter(Boolean).sort((a, b) => b.length - a.length).forEach((t) => {
    const w = String(t).toLowerCase();
    let i = 0;
    while (i <= lower.length - w.length) {
      const at = lower.indexOf(w, i);
      if (at < 0) break;
      ranges.push([at, at + w.length]);
      i = at + w.length;
    }
  });
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  ranges.forEach((r) => {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push(r.slice());
  });
  for (let i = merged.length - 1; i >= 0; i--) {
    const a = merged[i][0], b = merged[i][1];
    s = s.slice(0, a) + "**" + s.slice(a, b) + "**" + s.slice(b);
  }
  return s;
}

/** 一条命中行：定位 + 截断 + 高亮（返回 {text, hit}；hit=false 表示没找到命中词） */
function excerpt(text, terms, radius) {
  const hit = locate(text, terms);
  return { text: mark(context(text, terms, radius), terms), hit: !!hit };
}

module.exports = { termsOf: termsOf, locate: locate, context: context, mark: mark, excerpt: excerpt };
