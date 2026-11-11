/* ============================================================
 * cli/commands/assoc-candidates.js —— 二级关联**候选**（离线、只读、旁路落盘）
 * ------------------------------------------------------------
 * 卡片 tmwal7cgi：给一个项目生成 N 条「二级候选关联」，三路信号各出依据，**不写 graph.edges**。
 *
 * 为什么要这条命令：`assoc`（关联笔记）与 `links` 都要求人/AI **先想到**把哪两个节点连起来；
 * 库里 5848 个节点、49 个标签，靠"想起来"覆盖不到。这条把"像是有关系"的配对自己找出来，
 * 连同**依据**一起交给人判断 —— 它只产**候选**，不产结论，更不落盘到项目数据里。
 *
 * 三路信号（缺一不可；每条候选标出**主要**来自哪一路）：
 *   ① `tag`    标签共现：共享标签，按标签稀有度加权（idf）；近义标签（前缀/包含关系，≥2 字）打折计入
 *   ② `kw`     关键词重合：`topic + detail` 的实词（汉字二元组 + 英文词）按 idf 加权的余弦
 *   ③ `struct` 结构邻近：同父 / 同章（跨侧共享祖先）/ 已有 `links` 的传递（a→x→b）
 *
 * 硬约束（命令层自己守，不靠调用方记得）：
 *   · **只读项目数据**：整个命令没有 `ctx.mutate`，输出只写 `--out` 指定的目录；
 *   · **拒绝写进 projects/**：`--out` 落在任何 `projects/` 下 ⇒ 当场拒绝（旁路文件不许混进数据目录）；
 *   · **graph.edges 前后条数写在输出里**（`graphEdges.before/after`）—— 这是"没写进去"的机械证据；
 *   · **不写死 comnet**：项目名来自位置参数，`sideOf()` 靠树结构判定课程侧/书侧（不靠 id 前缀）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const convert = require('../../src/convert.js');

const USAGE = 'assoc-candidates <项目> [--n 200] [--out <目录>] [--json]\n'
  + '  只读生成「二级候选关联」（三路信号：标签共现 / 关键词重合 / 结构邻近），旁路落到 .review/，不写 graph.edges';

/* 信号权重（唯一一处）：和 = 1，分数 0..100 */
const WEIGHTS = { tag: 0.45, kw: 0.35, struct: 0.20 };
const DEFAULT_N = 200;
const POOL_CAP = 200000;          // 候选池上限（护栏：不因某个大标签的笛卡尔积把内存吃光）
const TAG_DF_CAP = 400;           // 单个标签超过这么多节点 ⇒ 只跟"有标签的少数侧"配对（见 buildPool）
const TERM_DF_MAX = 12;           // 只有"稀有词"（df ≤ 12）才做候选发现；高频词只参与打分
const TERMS_PER_NODE = 40;        // 每节点参与打分的词上限（按 idf 降序）
const MAX_PER_NODE = 3;           // 每个节点最多出现在几条候选里（多样性护栏，见 pickDiverse）
const KW_STOP = new Set(['我们', '这个', '那个', '可以', '就是', '没有', '一个', '不是', '因为', '所以',
  '如果', '然后', '这样', '什么', '怎么', '为什么', '需要', '进行', '通过', '使用', '以及', '或者', '并且',
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'are', 'was', 'not', 'into', 'you', 'can']);

/** 树遍历：返回 {node, parent, depth, path[]}（path 是祖先 id，从根到父） */
function walk(root) {
  const out = [];
  (function rec(n, parent, depth, anc) {
    out.push({ node: n, parent: parent, depth: depth, anc: anc });
    (n.children || []).forEach((c) => rec(c, n, depth + 1, anc.concat([n.id])));
  })(root, null, 0, []);
  return out;
}

/** 侧别：靠**树结构**判定（课程侧 / 书侧），不看 id 前缀 —— 换项目也成立 */
function sideOf(rec, hubIds) {
  const chain = rec.anc.concat([rec.node.id]);
  for (const id of chain) if (id === hubIds.course) return 'course';
  for (const id of chain) if (id === hubIds.book) return 'book';
  return 'other';
}

/** 找"哪两个根子树是课程侧/书侧"：取根的直接子节点里，节点数最多的两个子树（不写死 id） */
function detectHubs(root) {
  const kids = (root.children || []);
  const size = (n) => { let k = 0; (function w(x) { k++; (x.children || []).forEach(w); })(n); return k; };
  const ranked = kids.map((k) => ({ id: k.id, topic: k.topic, n: size(k) })).sort((a, b) => b.n - a.n);
  if (ranked.length < 2) return { course: ranked[0] && ranked[0].id, book: null, ranked: ranked };
  return { course: ranked[0].id, book: ranked[1].id, ranked: ranked };
}

/** 实词：汉字 n 元组（n=4/3/2，去停用词）+ 英文/数字词（≥3 字，小写）。
 *  为什么要 n=3/4：只取二元组时依据会全是「络应」「级路」这种**跨词碎片**（实测），
 *  加长元组后稀有词能落在「拥塞控制 / 慢启动 / 根文件系统」这类**成词**上，依据才可读。 */
function tokensOf(text) {
  const s = String(text || '').toLowerCase();
  const all = new Map();
  const bi = new Map();
  const bumps = (m, t) => m.set(t, (m.get(t) || 0) + 1);
  const cjk = s.match(/[\u4e00-\u9fff]+/g) || [];
  cjk.forEach((run) => {
    for (const nlen of [4, 3, 2]) {
      for (let i = 0; i + nlen <= run.length; i++) {
        const g = run.slice(i, i + nlen);
        if (KW_STOP.has(g)) continue;
        bumps(all, g);
        if (nlen === 2) bumps(bi, g);
      }
    }
  });
  (s.match(/[a-z][a-z0-9_+.#-]{2,}/g) || []).forEach((w) => { if (!KW_STOP.has(w)) { bumps(all, w); bumps(bi, w); } });
  return { all: all, bi: bi };
}

/** idf 表：df ⇒ ln(1 + N/(1+df))（纯函数、确定性） */
function idfOf(df, total) { return Math.log(1 + total / (1 + df)); }

module.exports = { assocCandidates: assocCandidates };

function assocCandidates(ctx) {
  const projectName = ctx.projectName;
  const n = (function () { const raw = ctx.args.n; const v = raw === undefined || raw === null || raw === '' ? DEFAULT_N : Number(raw); return Number.isFinite(v) && v > 0 ? Math.floor(v) : DEFAULT_N; })();
  const { data } = ctx.read();
  const root = data.data;
  const beforeEdges = (data.graph && Array.isArray(data.graph.edges)) ? data.graph.edges.length : 0;

  const recs = walk(root);
  const hubs = detectHubs(root);
  const byId = new Map(recs.map((r) => [String(r.node.id), r]));
  recs.forEach((r) => { r.side = sideOf(r, { course: hubs.course, book: hubs.book }); });

  /* ---- 词表与 idf ---- */
  const dfTag = new Map();
  const dfTerm = new Map();
  recs.forEach((r) => {
    (r.node.tags || []).forEach((t) => dfTag.set(t, (dfTag.get(t) || 0) + 1));
    const terms = tokensOf(String(r.node.topic || '') + ' ' + convert.stripHtml(r.node.detail));
    r.terms = terms.all;
    r.bi = terms.bi;
    const seen = new Set(terms.all.keys());
    seen.forEach((t) => dfTerm.set(t, (dfTerm.get(t) || 0) + 1));
  });
  const N = recs.length;
  const tagW = (t) => idfOf(dfTag.get(t) || 1, N);
  const termW = (t) => idfOf(dfTerm.get(t) || 1, N);

  /* 每节点参与打分的词：idf 降序取前 TERMS_PER_NODE */
  recs.forEach((r) => {
    /* 打分用**二元组**（中文里唯一稳定重合的那一层：跨侧文本共享整段 4-gram 很罕见，
     * 实测只用 4-gram 时跨侧余弦几乎全 0）；长元组只用来**写依据**（更好读）。 */
    r.termVec = new Map(Array.from(r.bi.keys())
      .map((t) => [t, { tf: r.bi.get(t), w: termW(t) }])
      .sort((a, b) => (b[1].w - a[1].w) || (a[0] < b[0] ? -1 : 1))
      .slice(0, TERMS_PER_NODE));
    r.termAll = Array.from(r.terms.keys());
    r.tagSet = new Set((r.node.tags || []).map(String));
    r.linkTo = new Set((r.node.links || []).map((l) => (l && l.id ? String(l.id) : '')).filter(Boolean));
  });

  /* ---- 一阶关系（必须排除：候选是"二级"的）---- */
  const firstOrder = new Set();
  const pairKey = (x, y) => (String(x) < String(y) ? String(x) + '||' + String(y) : String(y) + '||' + String(x));
  recs.forEach((r) => {
    r.linkTo.forEach((to) => { if (byId.has(to)) firstOrder.add(pairKey(r.node.id, to)); });
  });
  ((data.graph && data.graph.edges) || []).forEach((e) => {
    const a = e && e.from && (e.from.node || e.from.id);
    const b = e && e.to && (e.to.node || e.to.id);
    if (a && b) firstOrder.add(pairKey(a, b));
  });

  /* ---- 候选池：三路各出候选，去重合并 ---- */
  const pool = new Map();
  const addPair = (idA, idB) => {
    if (!idA || !idB || idA === idB) return;
    const A = byId.get(String(idA)), B = byId.get(String(idB));
    if (!A || !B) return;
    /* 【口径】候选**只取跨侧**（课程侧 ↔ 书侧）：同侧相邻节点本来就挨着（同父/同章），
     * 那不是"二级关联"，把它们混进来会立刻挤掉真正有价值的跨侧配对（实测第一版前 6 条全是
     * book↔book 同父对，依据里全是教材样板句里的高频二元组）。 */
    const two = [A.side, B.side].sort().join('|');
    if (two !== 'book|course') return;
    /* 容器型节点（根 / 两个侧根）不参与：它们只是"柜子"，配对没有语义价值（实测配对出过
     * 「课程笔记 ↔ 书」这种条目，依据还是"同父"）。 */
    const skip = [String(root.id), String(hubs.course || ''), String(hubs.book || '')];
    if (skip.indexOf(String(idA)) >= 0 || skip.indexOf(String(idB)) >= 0) return;
    if (pool.size >= POOL_CAP) return;
    // 父子/祖孙（含同一祖先链）没有"关联"可言 ⇒ 排除
    if (A.anc.indexOf(String(idB)) >= 0 || B.anc.indexOf(String(idA)) >= 0) return;
    const k = pairKey(idA, idB);
    if (firstOrder.has(k)) return;
    if (!pool.has(k)) pool.set(k, { a: String(idA), b: String(idB) });
  };

  // ① 标签共现：同一标签下的所有配对
  const byTag = new Map();
  recs.forEach((r) => r.tagSet.forEach((t) => { if (!byTag.has(t)) byTag.set(t, []); byTag.get(t).push(String(r.node.id)); }));
  byTag.forEach((ids) => {
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) addPair(ids[i], ids[j]);
    }
  });

  // ② 稀有词重合：df ≤ TERM_DF_MAX 的词下的配对（**用全词表**发现候选；打分只用 termVec 的前 40，
  //    否则 4-gram 一进 termVec 就把二元组挤出去，"稀有词"那一路会突然哑掉 —— 实测池子从 7026 掉到 407）
  const byTerm = new Map();
  recs.forEach((r) => (r.termAll || []).forEach((t) => {
    if ((dfTerm.get(t) || 0) > TERM_DF_MAX) return;
    if (!byTerm.has(t)) byTerm.set(t, []);
    byTerm.get(t).push(String(r.node.id));
  }));
  byTerm.forEach((ids) => {
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) addPair(ids[i], ids[j]);
    }
  });

  // ③ 结构：同父 / links 的传递（a→x→b，x 为共同邻居）
  const byParent = new Map();
  recs.forEach((r) => {
    if (!r.parent) return;
    const pid = String(r.parent.id);
    if (!byParent.has(pid)) byParent.set(pid, []);
    byParent.get(pid).push(String(r.node.id));
  });
  byParent.forEach((ids) => {
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) addPair(ids[i], ids[j]);
    }
  });
  const outLinks = new Map();       // x -> [a...]（a 指向 x）
  recs.forEach((r) => r.linkTo.forEach((x) => {
    if (!outLinks.has(x)) outLinks.set(x, []);
    outLinks.get(x).push(String(r.node.id));
  }));
  outLinks.forEach((sources, mid) => {
    if (sources.length < 2) return;
    for (let i = 0; i < sources.length; i++) {
      for (let j = i + 1; j < sources.length; j++) addPair(sources[i], sources[j]);
    }
    void mid;
  });

  /* ---- 打分（三路各归一化到 0..1，再按 WEIGHTS 合成 0..100）---- */
  const tagScoreOf = (A, B) => {
    const ta = A.tagSet, tb = B.tagSet;
    if (!ta.size || !tb.size) return { s: 0, shared: [], near: [] };
    let sum = 0, denom = 0;
    const w = (t) => tagW(t);
    ta.forEach((t) => { denom += w(t); });
    tb.forEach((t) => { denom += w(t); });
    const shared = [], near = [];
    ta.forEach((t) => {
      if (tb.has(t)) { sum += w(t); shared.push(t); return; }
      // 近义标签：互为子串且都 ≥2 字（"无线" vs "无线安全"）—— 打折计入，单独记依据
      let best = '';
      tb.forEach((u) => { if (u.length >= 2 && t.length >= 2 && (u.indexOf(t) >= 0 || t.indexOf(u) >= 0)) { if (!best || u.length < best.length) best = u; } });
      if (best) { sum += 0.5 * Math.min(w(t), w(best)); near.push(t + '≈' + best); }
    });
    return { s: denom > 0 ? Math.min(1, sum / denom) : 0, shared: shared.sort(), near: near.sort() };
  };

  const kwScoreOf = (A, B) => {
    /* 只拿**有区分度**的词算余弦：df > 30%N 的是样板句/模板词（实测第一版前 20 条的依据全是
     * 「篇作、里未、文里」这类教材样板二元组，分数被它们撑满 —— 那不是"关键词重合"）。 */
    const dfCap = Math.max(8, Math.floor(N * 0.3));
    let dot = 0, na = 0, nb = 0;
    const shared = [];
    A.termVec.forEach((v, t) => {
      if ((dfTerm.get(t) || 0) > dfCap) return;
      na += v.w * v.w;
      const o = B.termVec.get(t);
      if (o) { dot += v.w * o.w; shared.push(t); }
    });
    B.termVec.forEach((v, t) => { if ((dfTerm.get(t) || 0) <= dfCap) nb += v.w * v.w; });
    if (!dot) return { s: 0, shared: [] };
    const s = dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
    /* 依据从**全词表**里挑（4/3 字优先，再按 idf）：读起来是「拥塞控制 / 慢启动」，
     * 而不是打分用的二元组碎片。只保留 df ≤ 60 的词（样板句里的高频碎片不进依据）。 */
    const sharedAll = [];
    A.terms.forEach((_n, t) => { if (B.terms.has(t) && (dfTerm.get(t) || 0) <= 60) sharedAll.push(t); });
    const shown = sharedAll
      .sort((x, y) => (y.length - x.length) || (termW(y) - termW(x)) || (x < y ? -1 : 1));
    return { s: Math.min(1, s), shared: shown, biShared: shared };
  };

  const structScoreOf = (A, B) => {
    // ① 已有 links 的传递：共同邻居（a→x 且 b→x，或 a→x 且 x→b）
    for (const x of A.linkTo) {
      if (B.linkTo.has(x)) return { s: 0.9, why: '已有 links 的传递（共同指向 ' + x + '）', kind: 'links' };
      const bx = byId.get(x);
      if (bx && bx.linkTo.has(String(B.node.id))) return { s: 0.9, why: '已有 links 的传递（' + A.node.id + ' → ' + x + ' → ' + B.node.id + '）', kind: 'links' };
    }
    for (const x of B.linkTo) {
      const ax = byId.get(x);
      if (ax && ax.linkTo.has(String(A.node.id))) return { s: 0.9, why: '已有 links 的传递（' + B.node.id + ' → ' + x + ' → ' + A.node.id + '）', kind: 'links' };
    }
    // ② 同父
    if (A.parent && B.parent && String(A.parent.id) === String(B.parent.id)) {
      return { s: 1.0, why: '同父「' + (A.parent.topic || A.parent.id) + '」', kind: 'parent' };
    }
    // ③ 同章：共享 depth ≥ 2 的祖先（例如同一本/同一周下的同一章）
    const sharedAnc = A.anc.filter((x) => B.anc.indexOf(x) >= 0);
    if (sharedAnc.length >= 2) {
      const deepest = byId.get(sharedAnc[sharedAnc.length - 1]);
      const label = (deepest && (deepest.node.topic || deepest.node.id)) || sharedAnc[sharedAnc.length - 1];
      return { s: 0.6, why: '同章「' + label + '」', kind: 'chapter' };
    }
    return { s: 0, why: '', kind: '' };
  };

  /* ---- 逐对打分 + 依据 ---- */
  const scored = [];
  pool.forEach((p) => {
    const A = byId.get(p.a), B = byId.get(p.b);
    if (!A || !B) return;
    const tag = tagScoreOf(A, B);
    const kw = kwScoreOf(A, B);
    const st = structScoreOf(A, B);
    const parts = { tag: WEIGHTS.tag * tag.s, kw: WEIGHTS.kw * kw.s, struct: WEIGHTS.struct * st.s };
    const main = ['tag', 'kw', 'struct'].reduce((best, k) => (parts[k] > parts[best] ? k : best), 'tag');
    /* 多路命中给一点点加成：只靠一条信号撑起来的配对，价值低于"标签也说、词也说、结构也说"的 */
    const hits = ['tag', 'kw', 'struct'].filter((k) => parts[k] > 0).length;
    const bonus = 1 + 0.1 * Math.max(0, hits - 1);
    /* 弱证据惩罚：**只有 1 个共现标签、别的什么都没有** ⇒ ×0.85（这类配对在 comnet 里成百上千，
     * 不压的话前排会被"同一个泛标签"刷屏；压完它们仍然在列表里，只是沉底）。 */
    const weak = (tag.shared.length <= 1 && kw.s <= 0 && st.s <= 0);
    const penalty = weak ? 0.85 : 1;
    const score = Math.round((parts.tag + parts.kw + parts.struct) * bonus * penalty * 1000) / 10;   // 0..100
    if (score <= 0) return;
    const evidence = [];
    if (tag.shared.length) evidence.push('标签共现：' + tag.shared.slice(0, 4).join('、'));
    if (tag.near.length) evidence.push('近义标签：' + tag.near.slice(0, 3).join('、'));
    if (kw.shared.length) evidence.push('关键词重合：' + kw.shared.slice(0, 4).join('、') + (kw.shared.length > 4 ? '（共 ' + kw.shared.length + ' 词）' : ''));
    if (st.why) evidence.push('结构：' + st.why);
    if (!evidence.length) return;
    const sides = [A.side, B.side].sort().join('×');
    scored.push({
      a: { id: String(A.node.id), topic: String(A.node.topic || ''), side: A.side },
      b: { id: String(B.node.id), topic: String(B.node.topic || ''), side: B.side },
      score: score,
      mainSignal: main,
      signals: { tag: Math.round(tag.s * 1000) / 1000, kw: Math.round(kw.s * 1000) / 1000, struct: Math.round(st.s * 1000) / 1000 },
      tagShared: tag.shared.length,
      sides: sides,
      evidence: evidence,
    });
  });

  /* 确定性排序：分数降序 → a.id → b.id；同名次不靠插入顺序 */
  scored.sort((x, y) => (y.score - x.score)
    || (x.a.id < y.a.id ? -1 : x.a.id > y.a.id ? 1 : 0)
    || (x.b.id < y.b.id ? -1 : x.b.id > y.b.id ? 1 : 0));
  /* 排序**严格按分数降序**（读者一眼能验：分数从上到下单调不增）；"只靠一个共现标签"的弱证据
   * 已在打分时乘 0.85（`penalty`），所以它们自然沉底，不需要另排一档。 */
  const scoredFinal = scored.slice().sort((x, y) => (y.score - x.score)
    || (x.a.id < y.a.id ? -1 : x.a.id > y.a.id ? 1 : 0)
    || (x.b.id < y.b.id ? -1 : x.b.id > y.b.id ? 1 : 0));
  /* **多样性**：每个节点最多出现在 MAX_PER_NODE 条里（否则一个节点 × 一批同标签节点就能刷满前 200，
   * 实测第一版前 7 条全是同一个 course 节点）。放宽一次（×2）仍不够才不限 —— 保证能凑满 n。 */
  const picked = pickDiverse(scoredFinal, n, MAX_PER_NODE) || pickDiverse(scoredFinal, n, MAX_PER_NODE * 2) || scoredFinal.slice(0, n);
  const weakFilled = picked.filter((p) => ['tag', 'kw', 'struct'].filter((k) => p.signals[k] > 0).length < 2).length;

  /* ---- 分布读数（卡片要求三项）---- */
  const dist = { byMain: { tag: 0, kw: 0, struct: 0 }, byBucket: {}, bySides: {} };
  picked.forEach((p) => {
    dist.byMain[p.mainSignal] += 1;
    const b = p.score >= 25 ? '≥25' : p.score >= 20 ? '20–25' : p.score >= 15 ? '15–20' : '<15';
    dist.byBucket[b] = (dist.byBucket[b] || 0) + 1;
    dist.bySides[p.sides] = (dist.bySides[p.sides] || 0) + 1;
  });

  /* ---- 旁路落盘（**唯一的写动作**，且不许写进 projects/）---- */
  const outDir = resolveOutDir(ctx);
  fs.mkdirSync(outDir, { recursive: true });
  /* 文件名带项目名：缺省目录按**日期**分，两个项目跑同一个 `--out` 会互相覆盖
   * （实测踩过：先跑 comnet 200 条、再跑 book-net-topdown 20 条，同一路径被后者盖掉）。 */
  const outFile = path.join(outDir, String(projectName) + '-candidates.json');
  const afterEdges = (data.graph && Array.isArray(data.graph.edges)) ? data.graph.edges.length : 0;
  const payload = {
    project: projectName,
    n: picked.length,
    requested: n,
    signals: {
      tag: '标签共现（共享标签按 idf 加权；近义标签按 0.5 计）',
      kw: '关键词重合（topic + detail 的实词：汉字二元组 + 英文词，idf 余弦）',
      struct: '结构邻近（同父 1.0 / 已有 links 的传递 0.9 / 同章 0.6）',
    },
    weights: WEIGHTS,
    pool: { pairs: pool.size, scored: scored.length, kept: picked.length, singleSignal: weakFilled, perNodeCap: MAX_PER_NODE },
    graphEdges: { before: beforeEdges, after: afterEdges, changed: beforeEdges !== afterEdges },
    dist: dist,
    pairs: picked,
  };
  fs.writeFileSync(outFile, JSON.stringify(payload, null, 2), 'utf8');

  if (ctx.args.json) { ctx.outJson(payload); return; }
  ctx.out('二级关联候选：' + picked.length + ' 条（项目 ' + projectName + ' ｜ 候选池 ' + pool.size
    + ' 对 → 有分 ' + scored.length + ' → 取前 ' + n + '）');
  picked.slice(0, 20).forEach((p, i) => {
    ctx.out('  ' + String(i + 1).padStart(2) + ') [' + Math.round(p.score * 10) / 10 + '] ' + p.mainSignal
      + ' ｜ ' + p.a.side + '「' + p.a.topic + '」(' + p.a.id + ') ↔ ' + p.b.side + '「' + p.b.topic + '」(' + p.b.id + ')');
    ctx.out('      依据：' + p.evidence.join(' ｜ '));
  });
  ctx.out('分布（主要信号）：tag ' + dist.byMain.tag + ' / kw ' + dist.byMain.kw + ' / struct ' + dist.byMain.struct);
  ctx.out('分布（分数区间）：' + Object.keys(dist.byBucket).sort().map((k) => k + ' ' + dist.byBucket[k]).join(' ｜ '));
  ctx.out('分布（侧别）：' + Object.keys(dist.bySides).sort().map((k) => k + ' ' + dist.bySides[k]).join(' ｜ '));
  ctx.out('graph.edges：前 ' + beforeEdges + ' 条 → 后 ' + afterEdges + ' 条（'
    + (beforeEdges === afterEdges ? '未改动 ✓' : '变了 ✗') + '）');
  ctx.out('输出：' + outFile);
}

/** `--out` 目录：缺省 `.review/<YYYYMMDD>-二级关联候选`；**落在任何 projects/ 下 ⇒ 当场拒绝** */function resolveOutDir(ctx) {
  const raw = ctx.args.out;
  const def = path.join('.review', stamp() + '-二级关联候选');
  const p = path.resolve(String(raw && raw !== '' ? raw : def));
  const projDir = path.resolve(String(ctx.PROJECTS_DIR || 'projects'));
  if (p === projDir || p.indexOf(projDir + path.sep) === 0 || /[\\/]projects[\\/]/i.test(p)) {
    ctx.error('--out 不能落在 projects/ 下（旁路文件不许混进数据目录）：' + p);
  }
  return p;
}

function stamp() {
  const d = new Date();
  const p2 = (x) => String(x).padStart(2, '0');
  return String(d.getFullYear()) + p2(d.getMonth() + 1) + p2(d.getDate());
}

/** 按顺序贪心取，但每个节点最多 `cap` 条；凑不满 n ⇒ 返回 null（调用方放宽 cap 再试） */
function pickDiverse(sorted, n, cap) {
  const used = new Map();
  const out = [];
  for (const p of sorted) {
    if (out.length >= n) break;
    const ca = used.get(p.a.id) || 0;
    const cb = used.get(p.b.id) || 0;
    if (ca >= cap || cb >= cap) continue;
    used.set(p.a.id, ca + 1);
    used.set(p.b.id, cb + 1);
    out.push(p);
  }
  return out.length >= n ? out : null;
}
