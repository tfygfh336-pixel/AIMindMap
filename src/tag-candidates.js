/* ============================================================
 * src/tag-candidates.js —— 【F-009 后半·裁定②】正文里随手写的 `#词`：**候选提示**，永不自动进词表
 * ------------------------------------------------------------
 * 口径（写死，判据直接钉它）：
 *   · 抽取来源 = 节点的详情正文（`node.detail`）与每条条目正文（`node.items[].html`）；
 *     **先剥标签再抽**（否则 `style="var(--surface)"`、`&nbsp;` 这类会被当成词）。
 *   · 形态 = `#` 紧跟 2..24 个「字母/数字/下划线/连字符」；归一化 = 小写比较，展示保留原样。
 *   · **两组**输出：
 *       (a) `outside` = 词表**外**（真候选）；
 *       (b) `insideUnused` = 词表**内**、但本项目（扫描面）**一个落点都没有**（顺带有用的信息）。
 *   · 计数：`count` = 出现次数（同一节点出现两次算 2）；`nodeCount` = **出现于几个节点**（去重）；
 *     排序 = `count` 降序 → 归一化名升序（全序，两跑逐字节相同）。
 *   · **本模块是纯函数**：不读盘、不读时钟、**不写盘**。命令层拿它只做展示：
 *     本功能**没有** `--apply`，也就没有"一键收编"的口子（裁定②的理由见
 *     `.review/20261031-F009/README.md`：词表是治理对象，内容不许绕过它）。
 *
 * 与邻居的分工（三条命令各管一件事，别再长第四条）：
 *   · `contents`（概念目录）= 树里的**标题概念**（按书内顺序、可 `--apply` 补成概念索引分支）；
 *   · `mentions`         = 正文提到了**某个已有节点**的名字却没建 links（该往哪连）；
 *   · `tags --candidates`= 正文里的 `#词` 与**受控词表**（`docs/TAGS.md` §4）的差集（该不该收编，人定）。
 * ============================================================ */
'use strict';

const MIN_LEN = 2;
const MAX_LEN = 24;
/** `#词`：字母/数字/下划线/连字符（不用 `\w` 以避开下划线的语义差异，中文靠 `\p{L}`） */
const HASH_RE = /#([\p{L}\p{N}_-]{2,24})/gu;

/** 剥标签 + 解几个常见实体，得到可扫描的纯文本（不追求完整 HTML 解析：我们只找 `#词`） */
function textOf(html) {
  return String(html === undefined || html === null ? '' : html)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(nbsp|lt|gt|amp|quot|#\d+|#x[0-9a-f]+);/gi, ' ');
}

const keyOf = (s) => String(s || '').toLowerCase();

/** 从一段正文里抽 `#词`（返回原样词，可能重复） */
function hashtagsOf(html) {
  const out = [];
  const text = textOf(html);
  let m;
  HASH_RE.lastIndex = 0;
  while ((m = HASH_RE.exec(text))) out.push(m[1]);
  return out;
}

/**
 * 扫整棵树。
 * @param {*} root 树的根（`data.data`）
 * @returns {{occurrences: Array<{tag:string, nodeId:string}>, nodes:number}}
 */
function scanHashtags(root) {
  const occurrences = [];
  let nodes = 0;
  (function walk(node) {
    if (!node || typeof node !== 'object') return;
    nodes++;
    const htmls = [];
    if (typeof node.detail === 'string') htmls.push(node.detail);
    (node.items || []).forEach((it) => { if (it && typeof it.html === 'string') htmls.push(it.html); });
    htmls.forEach((h) => hashtagsOf(h).forEach((tag) => occurrences.push({ tag: tag, nodeId: String(node.id) })));
    (node.children || []).forEach(walk);
  })(root);
  return { occurrences: occurrences, nodes: nodes };
}

/** 把出现记录折成行（纯函数） */
function foldOccurrences(occurrences) {
  const acc = new Map();
  (occurrences || []).forEach((o) => {
    const k = keyOf(o && o.tag);
    if (!k) return;
    if (!acc.has(k)) acc.set(k, { key: k, display: String(o.tag), count: 0, nodeIds: new Set() });
    const rec = acc.get(k);
    rec.count++;
    rec.nodeIds.add(String(o.nodeId));
  });
  const rows = [];
  acc.forEach((rec) => {
    rows.push({
      hashtag: rec.display,
      count: rec.count,
      nodeCount: rec.nodeIds.size,
      nodes: Array.from(rec.nodeIds).sort()
    });
  });
  rows.sort((a, b) => (b.count - a.count) || (keyOf(a.hashtag) < keyOf(b.hashtag) ? -1 : keyOf(a.hashtag) > keyOf(b.hashtag) ? 1 : 0));
  return rows;
}

/**
 * 分两组。
 * @param {{occurrences:Array, nodes:number}} scanned `scanHashtags` 的返回
 * @param {string[]} vocabTags 受控词表（`docs/TAGS.md` §4 的唯一权威读法：`core.readTagVocabulary`）
 * @param {string[]} usedTags 本扫描面**已经用过**的标签名（`tags` 命令第 ④ 步的计数结果）
 */
function classify(scanned, vocabTags, usedTags) {
  const vocab = (vocabTags || []).map(keyOf);
  const vocabSet = new Set(vocab);
  const usedSet = new Set((usedTags || []).map(keyOf));
  const rows = foldOccurrences(scanned && scanned.occurrences);
  const outside = rows.filter((r) => !vocabSet.has(keyOf(r.hashtag)));
  const insideUsed = rows.filter((r) => vocabSet.has(keyOf(r.hashtag)));
  /* (b) 的另一半：词表里有、但本项目**一个落点都没有** —— 跟"正文里写了"无关，是纯词表信息 */
  const insideUnused = vocab
    .filter((k) => !usedSet.has(k))
    .map((k) => {
      const hit = rows.filter((r) => keyOf(r.hashtag) === k)[0];
      return {
        tag: hit ? hit.hashtag : k,
        /* 正文里出现了几次（没出现就是 0）：这两件事**分开列**，不混成一个数 */
        mentionedInBody: hit ? hit.count : 0,
        mentionedInNodes: hit ? hit.nodeCount : 0,
        nodes: hit ? hit.nodes : []
      };
    });
  return {
    outside: outside,
    insideUnused: insideUnused,
    insideUsed: insideUsed,
    scanned: { nodes: (scanned && scanned.nodes) || 0, hashtagOccurrences: (scanned && scanned.occurrences || []).length }
  };
}

module.exports = { MIN_LEN: MIN_LEN, MAX_LEN: MAX_LEN, textOf: textOf, hashtagsOf: hashtagsOf, scanHashtags: scanHashtags, foldOccurrences: foldOccurrences, classify: classify };
