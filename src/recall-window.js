/* ============================================================
 * src/recall-window.js — 中文长问句的「汉字连续窗口」兜底（**唯一实现处**）
 * ------------------------------------------------------------
 * 病根（实测）：中文没有分词器，`dsh-ask` 的切词只按标点/空白与单字虚词切，
 * 「这本书里讲拥塞控制的是哪几节」会被当成**一个 10 字词**；而检索谓词是"非连续子序列"，
 * 长词几乎必然 0 命中 ⇒ 用户拿一整句话去搜，命中就是 0（search / search-all / ask 三处同病）。
 *
 * 口径（与卡 tmw85uywi / tmw88rg1z 一一对应，两个命令 + ask **共用这一份**）：
 *   ① 只在**第一层 0 命中**时启用（救援，不是重排）⇒ 本来有命中的查询逐字节不变；
 *   ② 窗口 = 连续汉字串上滑窗，长度 8→3 **从长到短**，取到第一个**真命中**的长度就停；
 *   ③ 必须**字面连续**：候选发现走 `corpus` 的 `indexOf(窗口)`（连续包含），
 *      最终命中再交回检索引擎（`literal:true`）确认 —— 引擎的"子序列命中"不能当词用；
 *   ④ 问句外壳黑名单里的窗口一律丢掉（"什么是/这本书/列出来/节点"在正文里只是噪音）；
 *   ⑤ 顺序固定（长度降序 → 出现位置升序）、去重按 `keyOf` ⇒ 同一查询两次同集。
 * 本模块**纯逻辑**：不读盘、不读时钟、不调模型；语料与检索引擎都由调用方注入。
 * ============================================================ */
'use strict';

const MIN_LEN = 4;                 // 中文窗口**从 4 字起**：3 字实测会误伤（"运行时"命中"运行时间选项"）
const MAX_LEN = 8;                 // 8 字以上在真实正文里几乎不连续出现
const DEFAULT_MAX_CALLS = 6;       // 最后一步"交回引擎确认"最多调几次（命中层通常 1~2 个窗口）；

/** 连续汉字串（中文部分的切分起点；ASCII/标点不参与窗口） */
function chineseRuns(q) {
  return String(q === undefined || q === null ? '' : q).match(/[\u4e00-\u9fa5]+/g) || [];
}

/**
 * 某一长度的全部候选窗口（去重、去问句外壳；顺序 = 汉字串出现顺序 → 串内位置升序，固定）。
 * 黑名单只挡"提问的措辞"，不挡实词 —— 挡的是"拿问句外壳当依据"这种硬凑。
 */
function windowsAt(segs, len) {
  const SHELL = /(什么|为什|怎么|怎样|如何|哪些|哪个|哪几|几节|是否|能不能|可以|有没有|没有|这本|本书|书里|里面|列出|给出|节点|标题|列表|就说|区别|介绍|解释|说说|讲讲|一共|多少|以及|其中|就是|不是)/;
  const out = [];
  (segs || []).forEach((seg) => {
    for (let i = 0; i + len <= seg.length; i++) {
      const w = seg.slice(i, i + len);
      if (SHELL.test(w)) continue;
      if (out.indexOf(w) < 0) out.push(w);
    }
  });
  return out;
}

/** 归一化：只留字母数字与汉字（标点/空白/HTML 标签不影响"连续包含"；与核验口径同一把尺） */
function normFace(s) {
  return String(s === undefined || s === null ? '' : s).toLowerCase().replace(/[^0-9a-z\u4e00-\u9fff]/g, '');
}

/**
 * 把一棵项目树摊成"字面发现"用的语料（`search` / `ask` 用；`search-all` 逐项目调用后拼起来）。
 * 面 = **与检索引擎默认口径同形的那些面**：节点 `topic` + 每个条目的正文（`items`）；
 * `--full` 档才把未条目化节点的 `detail` 也算进来（引擎里 detail 面同样只在 `--full` 时被搜）。
 * 为什么要同形：语料是"这里**可能**有这个词"的候选，最终命中仍由引擎按 `literal:true` 确认 ——
 * 语料多算一格就会白跑几次引擎（如把 `topic` 和 `detail` 拼起来，"以太网"+"帧结构"之间会**造出**
 * 一个正文里并不存在的"以太网帧"，实测踩过）；语料少算一格则保守漏接。
 * @param {object} root 项目树的根
 * @param {string} [prefix] 键前缀（`search-all` 传项目名，键成 `项目/节点id`）
 * @param {{full?:boolean}} [opts]
 */
function treeCorpus(root, prefix, opts) {
  const o = opts || {};
  const out = [];
  const pfx = prefix ? String(prefix) + '/' : '';
  (function walk(n) {
    if (!n) return;
    const key = pfx + String(n.id);
    out.push({ key: key, text: normFace(n.topic) });
    const items = Array.isArray(n.items) ? n.items : [];
    if (items.length) {
      items.forEach((it) => {
        out.push({ key: key + '#' + String(it && it.id), text: normFace(itemTextOf(it)) });
      });
    } else if (o.full) {
      out.push({ key: key + '#detail', text: normFace(String(n.detail || '').replace(/<[^>]+>/g, ' ')) });
    }
    (n.children || []).forEach(walk);
  })(root);
  return out;
}

/** 条目正文（与 `src/item-index.js` 的 `itemText` 同一口径；本模块不引它，免得两个模块互相依赖） */
function itemTextOf(item) {
  if (!item || typeof item !== 'object') return '';
  if (item.type === 'qa') {
    const qa = item.qa || {};
    return [qa.q, qa.a].filter((x) => x !== undefined && x !== null && String(x)).join(' ');
  }
  return String(item.html === undefined || item.html === null ? '' : item.html).replace(/<[^>]+>/g, ' ');
}

/**
 * 一档"候选发现"（**不调检索引擎**）：在语料里找**字面连续出现**的窗口。
 * 轮次固定、**逐轮取第一个有命中的轮**（每轮内部顺序也固定）：
 *   ① 汉字 8→**4** 字（长短语最专指）→ ② 查询里**显式写出的英文/编号术语**（TCP / TLS / VLAN …，
 *   用户既然打了这个词，它本身就是检索词）。
 * ⚠️ **没有 3 字那一轮**（`MIN_LEN = 4`）：实测 3 字窗口会误伤 ——
 *   「Rust 异步运行时 Tokio 的调度器」里的「运行时」会命中 comnet 的「运行时形态」「运行时间选项」，
 *   反例题因此从 0 变 23 条。宁可少接（漏掉"以太网"这种 3 字概念），不许凑。
 * @param {string} query 用户原话（可含问句外壳）
 * @param {Array<{key:string,text:string}>} corpus 归一化后的语料（调用方给；空数组 ⇒ 0 命中）
 * @returns {{used:boolean, windowLen:number, windows:string[], corpusHits:number, kind:string}}
 *          `windows` = 命中的那一轮里**在语料里出现过**的窗口（按固定顺序），交回引擎确认的就是它
 */
function plan(query, corpus) {
  const none = { used: false, windowLen: 0, windows: [], corpusHits: 0, kind: '' };
  const segs = chineseRuns(query);
  const texts = (corpus || []).map((x) => String((x && x.text) || ''));
  if (!texts.length) return none;
  const rounds = [];
  for (let len = MAX_LEN; len >= MIN_LEN; len--) rounds.push({ kind: 'cn', len: len, wins: windowsAt(segs, len) });
  rounds.push({ kind: 'ascii', len: 0, wins: asciiTerms(query) });
  for (const rd of rounds) {
    if (!rd.wins.length) continue;
    const hitWins = rd.wins.filter((w) => texts.some((t) => t.indexOf(w) >= 0));
    if (hitWins.length) return { used: true, windowLen: rd.len, windows: hitWins, corpusHits: hitWins.length, kind: rd.kind };
  }
  return none;
}

/** 查询里**显式写出的英文/编号术语**（**≥3 字符**、小写、去重、保序）；中文问句里出现 TCP/TLS/VLAN 时靠它。
 *  两条限制，都是实测逼出来的（不是口味）：
 *   · **≥3 字符**：2 字符（`W1` / `W6` / `AI`）太噪 —— 集成断言的零结果针「W6这个词谁都不命中<tag>」
 *     曾被 `w6` 救活，把"命中 0 条"变成非 0；
 *   · **原样里要带大写**：中文问句里用户点名的技术术语通常是大写缩写（TCP / TLS / VLAN / SDN / MAC / QUIC），
 *     而小写字母数字串在探针/编号里满地都是 —— `Date.now().toString(36)` 这类 tag 混进来，
 *     会把「W1这个词谁都不命中<tag>」变成"命中"（实测抓到）。宁漏不凑：小写术语接不回来就不接。
 */
function asciiTerms(query) {
  const m = String(query === undefined || query === null ? '' : query).match(/[A-Za-z][A-Za-z0-9._+-]{1,}/g) || [];
  const out = [];
  m.forEach((raw) => {
    const s = raw.toLowerCase();
    if (s.length < 3) return;
    if (!/[A-Z]/.test(raw)) return;
    if (out.indexOf(s) < 0) out.push(s);
  });
  return out;
}

/**
 * 完整救援：先 `plan`（免费），再对**命中层的那几个窗口**各调一次引擎确认（`maxCalls` 封顶）。
 * @param {string} query
 * @param {object} opts { corpus:()=>Array<{key,text}>, search:(term)=>Array<hit>, keyOf?:(hit)=>string, maxCalls?:number }
 * @returns {{used:boolean, windowLen:number, windows:string[], hits:Array, hitCount:number, calls:number,
 *            groups:Array<{term:string, hits:Array}>}}
 *          `hits` 的顺序 = 窗口顺序 → 每个窗口的引擎顺序（去重保留首次出现）⇒ 确定性；
 *          `groups` 保留"这一条是哪个窗口接回来的"（证据段要说明用的是哪个词）。
 */
function rescue(query, opts) {
  const o = opts || {};
  const p = plan(query, typeof o.corpus === 'function' ? o.corpus() : o.corpus);
  if (!p.used) return { used: false, windowLen: 0, windows: [], hits: [], hitCount: 0, calls: 0, groups: [] };
  const keyOf = (typeof o.keyOf === 'function') ? o.keyOf : (h) => String(h && h.nodeId) + '#' + String((h && h.itemId) || '');
  const maxCalls = Number.isFinite(o.maxCalls) && o.maxCalls > 0 ? Math.floor(o.maxCalls) : DEFAULT_MAX_CALLS;
  const hits = [];
  const groups = [];
  const seen = new Set();
  const tried = [];
  let calls = 0;
  for (const w of p.windows) {
    if (calls >= maxCalls) break;                  // 封顶：多窗口时只确认前几个（顺序固定 ⇒ 可复跑）
    calls += 1;
    tried.push(w);
    const got = (typeof o.search === 'function') ? (o.search(w) || []) : [];
    const mine = [];
    got.forEach((h) => {
      const k = keyOf(h);
      if (seen.has(k)) return;
      seen.add(k);
      hits.push(h);
      mine.push(h);
    });
    if (mine.length) groups.push({ term: w, hits: mine });
  }
  return { used: true, windowLen: p.windowLen, windows: tried, hits: hits, hitCount: hits.length, calls: calls, groups: groups };
}

module.exports = {
  MIN_LEN: MIN_LEN, MAX_LEN: MAX_LEN, DEFAULT_MAX_CALLS: DEFAULT_MAX_CALLS,
  chineseRuns: chineseRuns, windowsAt: windowsAt, normFace: normFace, treeCorpus: treeCorpus,
  asciiTerms: asciiTerms, plan: plan, rescue: rescue
};
