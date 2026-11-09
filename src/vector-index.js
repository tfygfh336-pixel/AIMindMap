/* ============================================================
 * src/vector-index.js — **词法向量索引**（char-bigram 倒排 + BM25；UMD 纯逻辑，零 I/O、零依赖）
 * ------------------------------------------------------------
 * 它是什么：把"节点标题"当作文档，把中文拆成**字符二元组**（bigram）+ 英文/数字词，
 * 建一份倒排表，用 BM25 给查询排序。查询与文档共享的词项越多越罕见，分越高。
 *
 * 它**不是**什么（必须写在一开头，免得被当成语义模型）：
 *   · 没有模型、没有词表、没有网络、没有向量化（"向量"指 TF-IDF/BM25 这套词袋空间的权重向量）；
 *   · 它**按字面相近**，不按意思 —— "共享内存" 与 "System V 内存段" 它连不上；
 *     那一条要预训练嵌入（台账 `T-041` 的模型那一半，本批没做）。
 *   ⇒ `--explain` 必须报 `engine: 'lexical'`（调用方负责，别让名字骗人）。
 *
 * 为什么是 char-bigram 而不是分词：本工程零词表、零依赖；中文不分词时 bigram 是标准做法
 * （召回够、实现短、两跑逐字节相同）。代价是"词的边界"信息丢了 —— 对标题级短文本影响很小。
 *
 * 定位（与 `src/palette-rank.js` 的分工，**不许互相抄**）：
 *   · 本模块只出"候选的**名次**"（`search` 返回排好序的 id 列表）；
 *   · 融合（RRF）、权重、预设、`--explain` 全在 `src/palette-rank.js`；候选集怎么接回结果在
 *     `src/item-index.js`（`--recall semantic` 那一段）。
 *   · 本模块**不读文件、不读时钟、不写盘**：输入是调用方给的文档数组，输出是纯数据。
 *
 * 确定性（`--json` 两跑逐字节相同的前提）：
 *   · 词项遍历顺序 = 文档顺序 = 调用方给的顺序（`Map` 保插入序）；
 *   · 浮点累加顺序固定（按查询词项出现顺序、按倒排表顺序）；
 *   · 同分按**文档下标升序**（显式比较器，不依赖 `Array.prototype.sort` 的稳定性）。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMVectorIndex = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ⚠️ 边界：索引只有 bigram ⇒ **单字查询**不会命中两字以上的词。产品默认档的字面匹配
   * （fuzzyMatch）照旧能处理单字查询；这一路只是"候选生成"，不该为单字再造一套谓词。
   *
   * BM25 的两个经典参数（唯一一处）。k1 控制"词频饱和"，b 控制"长文档惩罚"：
   * 标题都很短（4–20 字），所以 b 的效果主要体现在"标题长的节点别被系统性抬高"。 */
  const K1 = 1.2;
  const B = 0.75;
  /** 标题词项的加权倍数（字段加权）：标题比正文更能代表"这个节点讲什么"。 */
  const TITLE_BOOST = 3;

  const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff]/;

  /**
   * 分词：中文连续串 → 字符二元组（单字串保留单字）；英文/数字串 → 小写词。
   * 例：`"硬中断、软中断与 NAPI"` → `['硬中','中断','断、'? 不 —— 标点会切断]`
   * 标点/空白一律当分隔符（它们不进入词项表）。
   *
   * @param {string} text
   * @returns {string[]} 词项序列（**可重复**；调用方负责计词频）
   */
  function tokenize(text) {
    const s = String(text === undefined || text === null ? '' : text);
    const out = [];
    let run = '';
    let word = '';
    const flushCjk = () => {
      if (!run) return;
      if (run.length === 1) out.push(run);
      for (let i = 0; i + 1 < run.length; i++) out.push(run.slice(i, i + 2));
      run = '';
    };
    const flushWord = () => {
      if (word) out.push(word.toLowerCase());
      word = '';
    };
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (CJK.test(ch)) { flushWord(); run += ch; continue; }
      flushCjk();
      if (/[A-Za-z0-9_]/.test(ch)) word += ch;
      else flushWord();
    }
    flushCjk(); flushWord();
    return out;
  }

  /**
   * 建索引。
   *
   * @param {Array<{id:string, title?:string, body?:string}>} docs 文档（顺序 = 稳定的同分次序）
   * @param {{titleBoost?:number}} [opts]
   * @returns {{ids:string[], post:Map<string, number[]>, dl:Int32Array, avgdl:number, n:number}}
   *   `post` 的值是扁平数组 `[docIdx, tf, docIdx, tf, …]`（与 `src/item-index.js` 的 hist 同一写法）。
   */
  function buildIndex(docs, opts) {
    const list = Array.isArray(docs) ? docs : [];
    const boost = (opts && Number(opts.titleBoost) > 0) ? Number(opts.titleBoost) : TITLE_BOOST;
    const ids = [];
    const post = new Map();
    const dl = new Int32Array(list.length);
    let sum = 0;
    list.forEach((d, i) => {
      const tf = new Map();
      tokenize(d && d.title).forEach((t) => tf.set(t, (tf.get(t) || 0) + boost));
      tokenize(d && d.body).forEach((t) => tf.set(t, (tf.get(t) || 0) + 1));
      ids.push(String(d && d.id));
      let len = 0;
      tf.forEach((v, t) => {
        len += v;
        let arr = post.get(t);
        if (!arr) { arr = []; post.set(t, arr); }
        arr.push(i, v);
      });
      dl[i] = len;
      sum += len;
    });
    const n = list.length;
    return { ids: ids, post: post, dl: dl, avgdl: n ? sum / n : 0, n: n };
  }

  /**
   * 查询：返回按 BM25 分数降序的 `{id, score}`（同分按文档下标升序；空查询 ⇒ 空数组）。
   *
   * @param {object} index `buildIndex` 的产物
   * @param {string} keyword
   * @param {number} [limit] 最多返回几条（≤0 / 缺省 = 不限）
   * @returns {Array<{id:string, score:number, docIndex:number}>}
   */
  function search(index, keyword, limit) {
    const idx = index || {};
    const post = idx.post;
    const n = Number(idx.n) || 0;
    const q = tokenize(keyword);
    if (!n || !post || !q.length) return [];
    const scores = new Float64Array(n);
    const touched = [];
    const seen = new Set();
    q.forEach((t) => {
      if (seen.has(t)) return;
      seen.add(t);
      const arr = post.get(t);
      if (!arr) return;
      const df = arr.length / 2;
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
      for (let k = 0; k < arr.length; k += 2) {
        const i = arr[k];
        const tf = arr[k + 1];
        const norm = 1 - B + B * (idx.dl[i] / (idx.avgdl || 1));
        if (scores[i] === 0) touched.push(i);
        scores[i] += idf * (tf * (K1 + 1)) / (tf + K1 * norm);
      }
    });
    touched.sort((a, b) => (scores[b] - scores[a]) || (a - b));
    const out = [];
    const max = (limit === undefined || limit === null || Number(limit) <= 0) ? touched.length : Math.floor(Number(limit));
    for (let k = 0; k < touched.length && k < max; k++) {
      out.push({ id: idx.ids[touched[k]], score: scores[touched[k]], docIndex: touched[k] });
    }
    return out;
  }

  /**
   * 只要名次（`--recall semantic` 的候选顺序）：与 `search` 同一次计算，少返回 score。
   * 单独留一个函数是为了让调用方读起来像"候选生成"，而不是"我在这里做了一次查询"。
   */
  function rankIds(index, keyword, limit) {
    return search(index, keyword, limit).map((r) => r.id);
  }

  return {
    K1: K1, B: B, TITLE_BOOST: TITLE_BOOST,
    tokenize: tokenize, buildIndex: buildIndex, search: search, rankIds: rankIds
  };
});
