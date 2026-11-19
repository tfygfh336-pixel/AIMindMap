/* ============================================================
 * cli/commands/dsh-ask.js —— 向内嵌 DSH 提问（功能 1 的后端命令）
 * ------------------------------------------------------------
 *   ask <项目> <id> [--question "..."] [--kind explain|ask] [--json]
 *       [--timeout 秒] [--dry-run]
 *
 * 为什么 CLI 先有、界面后有：界面上「解释 / 问问AI」两个按钮最终点的是**同一条通道**，
 * 把它先做成可机械验证的命令行，就不必为了"能不能问答"去开界面（本工程的老规矩：先能跑通
 * 再上界面，且失败要能单独定位 ✓）。
 *
 * `--dry-run` = 只打印**将要发给 AI 的完整提示词**与命令行，**不调用模型**：
 *   · 让门禁能在**不烧额度、不依赖网络**的前提下检查"AI 到底收到什么"（情境有没有补齐）；
 *   · 也是使用者自查"为什么它答偏了"的第一入口 ✓
 *
 * 通道细节与实测数据见 `src/dsh-ask.js` 的文件头。
 * ============================================================ */
'use strict';

const path = require('path');
const fs = require('fs');
/* 【tmw5bxcqc】写盘走唯一出口（原先是两处裸 writeFileSync：计数 sidecar / patch 临时文件）。 */
const { writeFileAtomic } = require('../../src/data-store.js');
const dshAsk = require('../../src/dsh-ask.js');
const os = require('os');
const retrievalTrace = require('../../src/retrieval-trace.js');
const itemIndex = require('../../src/item-index.js');
const convert = require('../../src/convert.js');
/* 【tmw88rg1z】中文长问句的汉字窗口兜底：**算法只写一处**（`src/recall-window.js`），
 * 这里只提供"本项目的语料 + 怎么搜一个词"，`search` / `search-all` 提供它们各自的。 */
const recallWindow = require('../../src/recall-window.js');

/** 正文转纯文本（HTML→Markdown 后截断；提示词不追求完整，追求"够 AI 判语境"） */
function detailToText(html, limit) {
  if (!html) return '';
  let text = '';
  try { text = convert.htmlToMarkdown ? convert.htmlToMarkdown(html) : String(html); }
  catch (e) { text = String(html); }
  text = text.replace(/\n{3,}/g, '\n\n').trim();
  const max = limit || 1500;
  return text.length > max ? text.slice(0, max) + '…（已截断）' : text;
}

/** 相关知识点摘要（我引用谁 / 谁引用我），最多 8 条 —— 够交代语境即可 */
function relatedToText(relations, projectName, node, all, tree) {
  try {
    const r = relations.relatedAll(projectName, node, all, { depth: 1 });
    const items = (r.items || []).slice(0, 8);
    if (!items.length) return '';
    return items.map((x) => {
      const arrow = x.dir === 'out' ? '→' : x.dir === 'in' ? '←' : '↔';
      const t = x.topic || (tree && x.node ? (tree.find(null, x.node) || {}).topic : '') || x.node;
      return arrow + ' ' + t + (x.project && x.project !== projectName ? '［' + x.project + '］' : '');
    }).join('；');
  } catch (e) { return ''; }
}

/** 收集情境（**一处定义**：界面与 CLI 都走这里，免得"AI 收到什么"有两份说法）。
 *  节点是**可选**的：消息栏那条入口常在没有选中节点时使用（项目级提问 ✓）；
 *  `--nodes a,b,c` 是**多节点**（用户反馈④：框选后把所有所选都给 AI 看 ✓）。 */
function collectContext(ctx) {
  const id = ctx.args._[1];
  const many = String(ctx.args.nodes || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (many.length) {
    const { data } = ctx.read();
    const nodes = [];
    const missing = [];
    many.forEach((nid) => {
      const n = ctx.tree.find(data.data, nid);
      if (!n) { missing.push(nid); return; }               // 不静默丢：下面如实报出来 ✓
      const chain = (ctx.tree.pathTo ? ctx.tree.pathTo(data.data, nid) : null) || [n];
      nodes.push({
        id: nid, topic: n.topic,
        pathText: chain.map((x) => (x && typeof x === 'object' ? x.topic : (ctx.tree.find(data.data, x) || {}).topic))
          .filter(Boolean).join(' / '),
        tags: Array.isArray(n.tags) ? n.tags : [],
        detailText: detailToText(n.detail)
      });
    });
    if (missing.length) ctx.error('这些节点不存在：' + missing.join('、'));
    return {
      project: ctx.projectName,
      projectRoot: path.resolve(__dirname, '..', '..'),
      nodes: nodes, multi: true,
      nodeId: nodes.length === 1 ? nodes[0].id : null,     // 只有一个就按单节点渲染（措辞更贴 ✓）
      topic: nodes.length === 1 ? nodes[0].topic : null
    };
  }
  if (!id) {
    // 项目级：只给项目与"你能动手做什么"（见 src/dsh-ask.js 的 buildContextBlock）
    return {
      project: ctx.projectName,
      projectRoot: path.resolve(__dirname, '..', '..'),
      projectLevel: true,
      nodeId: null, topic: null, pathText: '', tags: [], detailText: '', relatedText: ''
    };
  }
  const { data, file } = ctx.read();
  const node = ctx.tree.find(data.data, id);
  if (!node) ctx.error('节点不存在: ' + id);
  const all = [];
  try {
    fs.readdirSync(ctx.PROJECTS_DIR, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .forEach((e) => {
        const f = path.join(ctx.PROJECTS_DIR, e.name, e.name + '.json');
        if (!fs.existsSync(f)) return;
        try { all.push({ name: e.name, data: JSON.parse(fs.readFileSync(f, 'utf8')) }); } catch (err) { /* 跳过坏项目 */ }
      });
  } catch (e) { /* 没有 projects 目录就只按本项目算 */ }
  const chain = (ctx.tree.pathTo ? ctx.tree.pathTo(data.data, id) : null) || [node];
  // ⚠️ `pathTo` 返回的是 **id 数组**（不是节点对象）—— 第一版按节点取 `.topic` ⇒ 路径全是空的
  //（实测 dry-run 打出「 /  /  / 」才现形 ✗）。这里统一映射成标题、并滤掉映射不到的空位。
  const pathText = chain
    .map((x) => (x && typeof x === 'object' ? x.topic : (ctx.tree.find(data.data, x) || {}).topic))
    .filter(Boolean).join(' / ');
  // 工程根 = **仓库根**（不是 projects 目录）：给 AI 交代"你在哪个工程里"，它才好用 CLI 自查
  const projectRoot = path.resolve(__dirname, '..', '..');
  return {
    project: ctx.projectName,
    projectRoot: projectRoot,
    nodeId: id,
    topic: node.topic,
    pathText: pathText,
    tags: Array.isArray(node.tags) ? node.tags : [],
    detailText: detailToText(node.detail),
    relatedText: relatedToText(require('../../src/relations.js'), ctx.projectName, node, all, ctx.tree),
    node: node
  };
}

/* ============================================================
 * 【tmw4pbxid】回答前自动检索（presearch）+ 首次 N 次自动核验（verify）
 * ------------------------------------------------------------
 * 为什么放在命令层：这两件事都要读项目数据、都要记 trace，而 src/dsh-ask.js 是**纯拼装**
 * （给它什么就说什么，不读盘）——放那里会让"提示词只由入参决定"这条可测性消失。
 *
 * 口径（三条，与卡片验收一一对应）：
 *   ① 预检索：默认开（--no-presearch 关掉）。检索词 = 用户问题；没有问题时用节点标题。
 *      命中取前 5 条，只把 id/标题/命中面/摘要喂给模型。
 *   ② 核验：**本地交叉验证**（不联网）—— 对每条命中检查 ①节点仍在树里 ②标题或正文包含检索词的
 *      至少一个"词"（>=2 字）。任一条不过 ⇒ 剔除（不喂给模型）。
 *      为什么选本地：检索本身就是本机数据，联网核验既慢又引入外部依赖；本地能给出可复跑的判定。
 *   ③ 首次 N 次：--verify-first N（默认 5）—— 用 %TEMP% 下的计数文件记录"第几次 ask"，
 *      前 N 次自动核验并记录，之后只记录不拦截（N=0 关闭）。计数文件读不出来 ⇒ 当 0（不崩）。
 * ============================================================ */
function verifyCounterPath() {
  return path.join(os.tmpdir(), 'mm-ask-verify-count.txt');
}
function readVerifyCount() {
  try { return parseInt(String(fs.readFileSync(verifyCounterPath(), 'utf8')).trim(), 10) || 0; } catch (e) { return 0; }
}
function bumpVerifyCount() {
  const n = readVerifyCount() + 1;
  try { writeFileAtomic(verifyCounterPath(), String(n)); } catch (e) { /* 计数失败不影响问答 */ }
  return n;
}

/** 本地核验：节点仍在树里 + 标题/正文至少支撑一个检索词
 *  【tmw85uywi】`termsOverride`：检索层若用了汉字窗口兜底，核验必须按**实际检索用的那批词**验
 *  —— 否则会出现"召回命中了、核验却拿原来那批粘连词去比对、全部判不支持"⇒ 证据仍为空（实测就是这条）。 */
function verifyRetrieval(data, hits, keyword, termsOverride) {
  const terms = (Array.isArray(termsOverride) && termsOverride.length) ? termsOverride : keywordTerms(keyword);
  const checked = [];
  const dropped = [];
  hits.forEach((h) => {
    const node = (function find(n) {
      if (!n) return null;
      if (String(n.id) === String(h.id)) return n;
      for (const ch of (n.children || [])) { const x = find(ch); if (x) return x; }
      return null;
    })(data);
    const norm = (x) => String(x || '').toLowerCase().replace(/[^0-9a-z\u4e00-\u9fff]/g, '');
    const text = node ? norm(String(node.topic || '') + ' ' + String(node.detail || '')) : '';
    const supported = !!node && (terms.length === 0 || terms.some((t) => text.indexOf(norm(t)) >= 0));
    const rec = { id: h.id, topic: h.topic, exists: !!node, supported: supported,
      evidence: node ? (terms.some((t) => norm(node.topic).indexOf(norm(t)) >= 0) ? 'title' : 'body') : null };
    checked.push(rec);
    if (!supported) dropped.push(rec);
  });
  return { checked: checked, dropped: dropped, kept: checked.filter((x) => x.supported) };
}

/** 把一句问题拆成可检索的词：标点/空白切分，再按常见虚词切一刀（中文没有分词器，这已经够用） */
function keywordTerms(q) {
  const raw = String(q || '').split(/[\s,，。\?？!！;；:：、]+/).filter(Boolean);
  const stop = /(为什么|怎么样|怎么|如何|哪些|什么|区别|是否|能不能|可以|和|与|及|的|是|有|在|吗|呢|了)/g;
  const out = [];
  raw.forEach((seg) => {
    seg.split(stop).forEach((t) => {
      const s = t.trim();
      if (s.length >= 2 && out.indexOf(s) < 0) out.push(s);
    });
  });
  return out;
}

/* ============================================================
 * 【tmw85uywi / tmw88rg1z】汉字连续窗口兜底 —— 召回不足的修法（**算法本体在 src/recall-window.js**）
 * ------------------------------------------------------------
 * 实测（`.review/20261109-召回修复/probe-windows.mjs`，只读探针）：
 *   q2「这本书里讲拥塞控制的是哪几节？…」⇒ 整句 0、现有切词 0（"这本书里讲拥塞控制"被当成**一个** 10 字词）；
 *   而 4 字窗口「拥塞控制」命中 1（`td-ch3-cc`）—— **是召回不足，不是取证路径断**。
 * 这里**不再写算法**：窗口生成、长→短取层、问句外壳黑名单、确定性顺序、字面连续，
 * 全部在 `src/recall-window.js` 一处（`search` / `search-all` / `ask` 三个命令共用同一份）。
 * 本文件只负责两件事：① 给语料（本项目节点的 标题+正文）；② 给"怎么搜一个词"。
 * ============================================================ */

/** 预检索：项目内前 5 条（与 CLI search 同一个引擎 src/item-index.js）
 *  **按词分别搜、按节点合并**：整句直接搜（"…有什么区别"）在子序列谓词下命中率接近 0 —— 实测过。
 *  **0 命中时走汉字窗口兜底**（见上）：兜底是救援层，不改有命中问题的排序。 */
function presearch(ctx, keyword) {
  const q = String(keyword || '').trim();
  if (!q) return { query: '', hitCount: 0, hits: [], termsUsed: [], fallback: { used: false, windowLen: 0, windows: [] } };
  const terms = keywordTerms(q);
  const { data } = ctx.read();
  const merged = new Map();       // nodeId -> 最好的一条
  let total = 0;                  // 读数口径：第一层 = 引擎 hitCount 之和；兜底层 = **过关（连续命中）的条数**
  /** 搜一个词并把命中并进 merged；**计数不在这里做**（兜底层要把"散落命中"剔掉，见下） */
  const feed = (t) => {
    const r = itemIndex.searchItems(data.data, { keyword: t, limit: 5 });
    if (!r || !r.ok) return { count: 0, hits: [] };
    (r.hits || []).forEach((h) => {
      const cur = merged.get(h.nodeId);
      if (!cur || (h.score || 0) > (cur.score || 0)) {
        merged.set(h.nodeId, { id: h.nodeId, topic: h.nodeTopic, matchIn: h.matchIn, score: h.score || 0,
          snippet: String(h.snippet || '').replace(/\s+/g, ' ').slice(0, 120), term: t });
      }
    });
    return { count: r.hitCount || 0, hits: r.hits || [] };
  };
  terms.forEach((t) => { total += feed(t).count; });
  /* 【tmw85uywi / tmw88rg1z】救援层：第一层 0 命中才启用（有命中就一个字都不动 ⇒ 不改变既有问题的结果）。
   * 算法在 `src/recall-window.js`（与 `search` / `search-all` 同一份）；这里只给语料 + 搜一个词的办法。 */
  let fallback = { used: false, windowLen: 0, windows: [] };
  const termsUsed = terms.slice();
  if (merged.size === 0) {
    const res = recallWindow.rescue(q, {
      corpus: recallWindow.treeCorpus(data.data),
      search: (w) => {
        /* `literal: true`：窗口必须**字面连续**出现在标题/正文里（引擎默认的子序列谓词会把
         * 「里讲拥塞控制的是」这种散落命中当成命中 —— 那不是词，是硬凑）。 */
        const r = itemIndex.searchItems(data.data, { keyword: w, limit: 5, literal: true });
        return (r && r.ok) ? (r.hits || []) : [];
      },
      maxCalls: recallWindow.DEFAULT_MAX_CALLS,
    });
    if (res.used) {
      res.groups.forEach((g) => {
        g.hits.forEach((h) => {
          total += 1;                                  // 读数口径：兜底层只数**过关**的条数
          const cur = merged.get(h.nodeId);
          if (!cur || (h.score || 0) > (cur.score || 0)) {
            merged.set(h.nodeId, { id: h.nodeId, topic: h.nodeTopic, matchIn: h.matchIn, score: h.score || 0,
              snippet: String(h.snippet || '').replace(/\s+/g, ' ').slice(0, 120), term: g.term });
          }
        });
      });
      fallback = { used: true, windowLen: res.windowLen, windows: res.windows };
      termsUsed.push.apply(termsUsed, res.windows);
    }
  }
  /* 【tmw84zhdg】确定性：得分相同就按 id 升序（不许依赖 Map 插入顺序/时间戳），
   *  top-k 显式可配（--top-k，默认 5）—— 否则同一问题两次可能拿到不同集合。 */
  const k = (function () { const raw = ctx.args.topK; const n = raw === undefined || raw === null || raw === '' ? 5 : Number(raw); return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 5; })();
  const hits = Array.from(merged.values())
    .sort((a, b) => (b.score || 0) - (a.score || 0) || String(a.id).localeCompare(String(b.id)))
    .slice(0, k);
  return { query: q, terms: terms, termsUsed: termsUsed, fallback: fallback, hitCount: total, hits: hits };
}

/* ============================================================
 * 【tmw4uyqjs】按节点取证回答（--evidence）
 * ------------------------------------------------------------
 * 口径三条（与卡片验收一一对应）：
 *   ① 证据**只能来自本次检索结果**（presearch + 本地核验后的 retrieval）；模型说什么都不进证据段；
 *   ② 检索为空 ⇒ 明确写「未检索到强相关节点」，**不拿相似标题充数**（不编）；
 *   ③ 每条证据给 project/nodeId + 标题 + 命中的那句话 + 能否点开（该 id 在项目树里真的存在）。
 * 为什么在命令层：证据要读盘（存在性核验），而 src/dsh-ask.js 是纯拼装（不读盘）。
 * ============================================================ */
function evidenceOf(ctx, retrieval, projectName) {
  const { data } = ctx.read();
  function find(n, id) {
    if (!n) return null;
    if (String(n.id) === String(id)) return n;
    for (const ch of (n.children || [])) { const x = find(ch, id); if (x) return x; }
    return null;
  }
  const items = (retrieval || []).map((x) => ({
    project: projectName, id: x.id, topic: x.topic,
    snippet: (function () {
      /* 「命中的那句话」：标题命中时 `snippet` 只有标题 ⇒ 从正文里**挑含检索词的那一句**；
       * 正文也没有这句就退回标题（如实：命中的就是标题，不编造一句话）。 */
      const raw = String(x.snippet || "").replace(/\s+/g, " ").trim();
      const node = find(data.data, x.id);
      const term = String(x.term || "").trim();
      if (node && term && raw === String(node.topic || "").trim()) {
        const plain = String(node.detail || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        const seg = plain.split(/(?<=[。！？!?；;])/).filter(function (z) { return z.indexOf(term) >= 0; })[0];
        if (seg) return seg.trim().slice(0, 120);
      }
      return raw;
    })(),
    matchIn: x.matchIn || "",
    openable: !!find(data.data, x.id)
  }));
  return { count: items.length, items: items, none: items.length === 0 };
}

/* ============================================================
 * 【tmw84zhdg】结构整形：让「依据 N 条」里的 N **由产品算**，不信模型。
 * ------------------------------------------------------------
 * 实测（3 题 × 3 次）：模型 3 次里有 1 次写成「依据 6 条：」但只列 3 条 ——
 * N 是模型自己数的，它数错一次，结构合规就挂一次（一致率 67% 卡在这）。
 * 所以：有依据 ⇒ 首行 N 一律按**实际列出的条目数**改写（并统一成 `依据 N 条：`）；
 *       无依据 ⇒ 整篇只留 `没有依据`（不带任何别的措辞）。
 * ============================================================ */
function normalizeEvidenceAnswer(text, evidence) {
  /* 【tmw84zhdg · 第二版】骨架由产品生成，不信模型的措辞：
   *   有依据 ⇒ 产品直接按本次证据清单写 `依据 N 条：` + 逐条 `1) <id> — <片段>`，
   *            模型正文接在骨架之后（它若也写了"依据…条："行，先剥掉，避免双骨架）。
   *   无依据 ⇒ 整篇只写 `没有依据`。
   * 为什么改成产品生成：实测模型 3 次里 1 次把 N 写成 6、还拿 A/B 当 id ⇒ 靠模型自报 N 永远有抖动。 */
  const raw = String(text || '').trim();
  const items = (evidence && evidence.items) || [];
  if (!items.length) return '没有依据';
  const head = '依据 ' + items.length + ' 条：';
  const skeleton = items.map(function (e, i) {
    return (i + 1) + ') ' + e.id + ' — ' + String(e.snippet || '').slice(0, 120);
  }).join('\n');
  /* 剥掉模型自己写的那行/那段骨架 */
  const lines = raw.split(/\r?\n/);
  while (lines.length && (/^依据\s*[0-9]*\s*条[:：]/.test(lines[0].trim()) || /^\s*[0-9]+[).、]\s*/.test(lines[0].trim()))) lines.shift();
  const body = lines.join('\n').trim();
  return head + '\n' + skeleton + (body ? '\n\n' + body : '');
}

function printEvidence(ctx, evidence) {
  if (!evidence || evidence.none) {
    ctx.out("---- 依据 ----");
    ctx.out("未检索到强相关节点（本次回答没有可引用的依据；**不拿相似标题充数**）");
    return;
  }
  ctx.out("---- 依据（" + evidence.count + " 条，均来自本次检索）----");
  evidence.items.forEach((e, i) => {
    ctx.out("  " + (i + 1) + ". " + e.project + "/" + e.id + " · " + (e.topic || "(无标题)")
      + (e.openable ? "" : "（⚠ 该 id 在树里已找不到）"));
    if (e.snippet) ctx.out("     命中：" + e.snippet);
  });
}

/* ============================================================================
 * 【tmw51hcmo】一次性问答的**通道层**：home / 凭据 / provider 路由显式可指定
 * ----------------------------------------------------------------------------
 * 背景（实测四条，见 `.review/20261107-阉割版真在用/README.md`）：
 *   ① `resolveAskRuntime` 不传 userDataPath ⇒ 退回旧默认 `%APPDATA%\AI MindMap`，
 *      而应用数据已搬到工程内 `.appdata` ⇒ `EPERM: mkdir …profiles\headless`；
 *   ② 系统 TEMP 不可写 ⇒ `EPERM: mkdtemp`；
 *   ③ headless profile 是**空 patch** ⇒ 没有模型供应商路由 ⇒
 *      `MISSING_CREDENTIAL … provider route "deepseek-official"`；
 *   ④ 有了路由但该路由的 `apiKeyEnv` 没解析到 ⇒ `no credential for provider route "turing"`。
 *
 * 本段做的三件事：
 *   · **显式指定**：`--user-data` / `--provider` / `--model` / `--api-key-env` / `--base-url`；
 *     没给就**从 web 平面那份 patch 里读同一套**（同一个真源，不另抄一份配置）。
 *   · **凭据只解析、不打印**：值只进子进程 env；对外只说"从哪来 / 有没有"（路径 + 存在性）。
 *   · **四类失败各给一句人话 + 一条可复现命令**（不甩栈）。
 * ========================================================================== */

/** 只报"路径 + 存在性"，**永远不返回内容** */
function describeCredentialFile(file) {
  if (!file) return '（未指定凭据文件）';
  let exists = false;
  try { exists = fs.existsSync(file); } catch (e) { exists = false; }
  return file + (exists ? '（存在）' : '（不存在）');
}

/** 极简解析 `<home>/.credentials.yaml` 的 `refs:` 段：`refs:` 下两空格缩进的 `NAME: value`。
 *  ⚠️ 返回的是**值**，仅供注入子进程 env；调用方**不许把它写进任何输出**。 */
function readCredentialRefs(file) {
  if (!file) return { ok: false, why: 'no-file' };
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return { ok: false, why: 'unreadable' }; }
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^refs:\s*$/.test(l));
  if (start < 0) return { ok: false, why: 'no-refs' };
  const refs = {};
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) continue;
    if (!/^\s{2}\S/.test(l)) break;                  // 回到顶格 ⇒ refs 段结束
    const m = /^\s{2}([A-Za-z0-9_]+):\s*(\S.*)$/.exec(l);
    if (m) refs[m[1]] = m[2].trim();
  }
  return { ok: Object.keys(refs).length > 0, refs: refs };
}

/** 从 web 平面的 patch 里读**同一套** provider/model/baseURL/apiKeyEnv（真源复用，不抄第二份）。
 *  【P0-2 · dev-search 实测 2026-11-10】**必须按 provider 分块读**：profile 里有两个块
 *  （`turing` @:167 用 `TURING_API_KEY`、`turning` @:209 用 `TURNING_API_KEY`，baseURL 还相同）。
 *  旧实现是"provider/model 取**第一个**块、apiKeyEnv/baseURL 取**最后出现**的那个值"⇒ 默认路由
 *  provider=turing 却解析出 TURNING_API_KEY ⇒ 真跑 `MISSING_CREDENTIAL … TURNING_API_KEY is not set`。
 *  （实测读数：改前 `--dry-run` 给出 provider=turing / model=turing/gpt-6-astra / apiKeyEnv=**TURNING**_API_KEY。）
 *  修法：先把每个 provider 块解析成 `{apiKeyEnv, baseURL, models[]}`，再按 `wantProvider` 选块；
 *  要的块不存在时**不借用别的 provider 的凭据**（返回空 apiKeyEnv，交给显式 `--api-key-env` 兜）。 */
function readWebProviders(home) {
  try {
    const f = path.join(String(home || ''), 'profiles', 'web', 'cordis.patch.yml');
    const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
    const i0 = lines.findIndex((l) => /^\s*-\s*id:\s*llm-pi-ai\s*$/.test(l));
    if (i0 < 0) return null;
    const blocks = {};
    const order = [];
    let cur = '';
    for (let i = i0 + 1; i < lines.length; i++) {
      const l = lines[i];
      if (/^\s{0,4}-\s*(id|name):/.test(l)) break;     // 下一个**顶层条目**（更深缩进的 - id: 是 models 列表）
      const pm = /^\s{6}([A-Za-z0-9_-]+):\s*$/.exec(l);
      if (pm) { cur = pm[1]; if (!blocks[cur]) { blocks[cur] = { apiKeyEnv: '', baseURL: '', models: [] }; order.push(cur); } continue; }
      if (!cur) continue;
      const km = /^\s{8}(apiKeyEnv|baseURL|api):\s*(\S.*)$/.exec(l);
      if (km && km[1] === 'apiKeyEnv') blocks[cur].apiKeyEnv = km[2].trim();
      if (km && km[1] === 'baseURL') blocks[cur].baseURL = km[2].trim();
      const mm = /^\s{10}-\s*id:\s*(\S+)\s*$/.exec(l);
      if (mm) blocks[cur].models.push(mm[1]);
    }
    return order.length ? { blocks: blocks, order: order } : null;
  } catch (e) { return null; }
}

/** 选一个 provider 块（`wantProvider` 给了就选它；没给取第一个）。找不到 ⇒ 返回该名字 + 空凭据（不借用别家的）。 */
function readWebProvider(home, wantProvider) {
  const all = readWebProviders(home);
  if (!all) return null;
  const want = String(wantProvider || '').trim();
  const name = want ? (all.blocks[want] ? want : '') : all.order[0];
  if (!name) return { provider: want, model: '', apiKeyEnv: '', baseURL: '', providers: all.order, known: false };
  const b = all.blocks[name];
  return { provider: name, model: (b.models[0] || ''), apiKeyEnv: (b.apiKeyEnv || ''), baseURL: (b.baseURL || ''), providers: all.order, known: true };
}

/** 供应商补丁（headless 平面用）：插 `llm-pi-ai` + 覆盖 `agent-default-model`。
 *  ⚠️ 凭据**不进文件**：`apiKeyEnv` 只写变量名，值由调用方注入子进程 env。 */
function buildProviderPatch(cfg) {
  const c = cfg || {};
  const p = String(c.provider || '');
  const model = String(c.model || '');
  if (!p || !model) throw new Error('provider/model 不完整');
  const lines = [
    '# 由 cli/commands/dsh-ask.js 生成（一次性）：给 headless 平面补模型供应商路由。',
    '# 凭据只写**变量名**；值由父进程注入子进程 env（不落文件、不进日志）。',
    '- id: agent-default-model',
    '  config:',
    '    provider: ' + p,
    '    model: ' + model
  ];
  if (c.effort) lines.push('    reasoningEffort: ' + c.effort);
  lines.push('- id: llm-pi-ai', '  name: "@deepseek-ai/dsh-llm-pi-ai"', '  config:', '    providers:', '      ' + p + ':');
  if (c.apiKeyEnv) lines.push('        apiKeyEnv: ' + c.apiKeyEnv);
  lines.push('        api: openai-completions');
  if (c.baseURL) lines.push('        baseURL: ' + c.baseURL);
  lines.push('        models:', '          - id: ' + model, '            name: ' + model);
  /* 【P0 · dev-search 实测 2026-11-10】给了 `reasoningEffort` 却**没有在 models[] 里声明
   * `reasoningEfforts`** ⇒ dsh-llm-pi-ai 的 `resolveModelReasoning()` 拿 `entry.reasoningEfforts === undefined`
   * ⇒ `{reasoning:false}`，于是请求里那个档**不被承认** ⇒ 真跑一律
   * `UNSUPPORTED_REASONING_EFFORT`（他连测 6 次：2 provider × 4 effort 全挂）。
   * 修法：**只在给了 effort 时**补一段声明（不给就一个字节都不写，保持既有测试口径）；
   * 声明的 wire 值取同名档，`off: null`（DSH 侧只允许 `off` 留空，且要求至少一个非 off 档）。 */
  if (c.effort) {
    lines.push('            reasoningEfforts:',
      '              ' + c.effort + ': ' + c.effort,
      '              off: null');
  }
  lines.push('');
  return lines.join('\n');
}

/** 临时目录：**工作区内可写目录优先**（确定性 —— 受限环境里系统 TEMP 会 EPERM，而父进程探测
 *  可能碰巧过；跨进程一致比"看着可写"重要），系统 tmpdir 只作兜底。返回一个**能 mkdtemp** 的目录。 */
function writableTmpRoot(repoRoot) {
  const os = require('os');
  const cands = [path.join(repoRoot, '.mm-runtime', 'ask-tmp'), os.tmpdir()];
  for (const d of cands) {
    try {
      fs.mkdirSync(d, { recursive: true });
      const probe = fs.mkdtempSync(path.join(d, 'mm-ask-probe-'));
      fs.rmdirSync(probe);
      return { dir: d, fallback: d !== cands[0] };
    } catch (e) { /* 下一个 */ }
  }
  return { dir: null, fallback: false };
}

/** 四类失败 → 一句人话 + 一条可复现命令（**不甩栈**）。 */
function explainAskFailure(error, ctxInfo) {
  const text = String(error || '');
  const info = ctxInfo || {};
  const home = info.home || '<home>';
  const userData = info.userDataPath || '<userData>';
  const repro = (extra) => '重跑：node cli/mm-cli.js ask <项目> --question "…" --user-data "' + userData + '"' + (extra || '');
  if (/EPERM[^\n]*mkdir[^\n]*profiles/i.test(text) || /EPERM: operation not permitted, mkdir/.test(text)) {
    return { layer: '通道·home', line: '一次性问答的数据目录指到了不可写的位置（旧默认路径）。用 --user-data 指到应用真正在用的那份。', repro: repro('') };
  }
  if (/EPERM[^\n]*mkdtemp/i.test(text)) {
    return { layer: '通道·TEMP', line: '系统临时目录不可写（EPERM mkdtemp）。把 TMP/TEMP 指到工作区内可写目录再跑。', repro: 'TMP="<可写目录>" TEMP="$TMP" ' + repro('') };
  }
  if (/no API key for provider route/i.test(text)) {
    return { layer: '通道·供应商路由', line: '这个平面没有任何模型供应商路由（headless profile 是空 patch）。用 --provider/--model 指定（不给就自动复用 web 平面那份）。', repro: repro(' --provider turing --model deepseek-v4.1-flash') };
  }
  if (/UNSUPPORTED_REASONING_EFFORT/i.test(text)) {
    return { layer: '通道·思考强度', line: '这个 provider/model 不声明该思考强度（web 平面那份 patch 里它只声明 high/max）。去掉 --effort 或改用已声明的取值。', repro: repro('') };
  }
  if (/MISSING_CREDENTIAL|no credential for provider route/i.test(text)) {
    return { layer: '通道·凭据', line: '路由有了、但它的 apiKeyEnv 没解析到凭据。看下面这行"凭据来源"（只报路径与存在性）：' + (info.credSource || '（未解析）'), repro: repro(' --api-key-env ' + (info.apiKeyEnv || 'TURING_API_KEY')) };
  }
  return { layer: '通道·其它', line: '提问失败（原因见上）。', repro: repro('') };
}

/** 走通道提一次问：写临时 patch、把凭据**只注入子进程 env**、跑 `dsh headless`、用完删 patch。
 *  为什么不用 `src/dsh-ask.js` 的 `askOnce`：它只支持"思考强度"那一种 patch，而这里要的是
 *  **provider 路由 + 凭据 + TEMP 兜底**同时生效；argv 语义仍复用 `buildAskArgs`（不另造一套）。 */
function runAskThroughChannel(o) {
  const opts = o || {};
  const rt = opts.runtime || {};
  const t0 = Date.now();
  const dir = (opts.tmpRoot && opts.tmpRoot.dir) || os.tmpdir();
  let patchFile = null;
  const env = Object.assign({}, process.env, opts.extraEnv || {}, { DSH_HOME: String(rt.home || '') });
  /* 【P0 · 2026-11-10 实测】**代理变量必须从子进程里摘掉**。
   * 现象：走通道提问一律 `TRANSPORT: Connection error.`，探针给 `000 / 0.14s`（连都没连上），
   * 而 `--provider turning` 那条 401/2.63s（连上了、只是没凭据）—— 说明不是路由也不是 key，是代理。
   * 根因：父进程带着 `HTTP(S)_PROXY / ALL_PROXY`，`dsh headless` 继承后把所有出网请求塞进代理，
   * 而代理并不通该模型端点 ⇒ 瞬间 000。`launch-aimm.cmd` 早就为同一个坑清过这些变量
   * （原注释：「Electron inherits them and the embedded DSH model calls then fail」）。
   * 对照读数：同一问清掉代理后 `ok=true / ms=23107`；不清则 `ok=false / ms=40727 / Connection error`。
   * 只摘代理相关变量，**其它环境原样传**（含用户自己设的 NO_PROXY 语义不再需要，一并清）。 */
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'NO_PROXY', 'no_proxy']) {
    delete env[k];
  }
  /* TEMP **总是**指到通道目录：父进程探测通过、子进程仍可能 EPERM（实测过）⇒ 跨进程一致优先 */
  if (opts.tmpRoot && opts.tmpRoot.dir) { env.TMP = dir; env.TEMP = dir; env.TMPDIR = dir; }
  /* 凭据：**只进子进程 env**，绝不写进 patch 文件、也绝不进日志 */
  if (opts.apiKeyEnv && opts.apiKey) env[opts.apiKeyEnv] = opts.apiKey;
  try {
    if (opts.patchText) {
      patchFile = path.join(dir, 'mm-ask-patch-' + process.pid + '-' + Date.now() + '.yml');
      fs.mkdirSync(dir, { recursive: true });
      writeFileAtomic(patchFile, String(opts.patchText));
    }
    /* 【tmwn5kziy】会话延续：给了 sessionId 就沿用；没给就让 dsh 用 --json 新建一个并把 id 带回来
     * （首次提问 ⇒ 需要新 id；之后每次带上它 ⇒ 上下文接上，不再是"每问一次一个新会话"）。 */
    const sessionId = String(opts.sessionId || '');
    /* 【boss 2026-11-19】把内置 DSH 的 **aimindmap 预设**挂到这次一次性问答上：
     * 从 <dsh-home>/profiles/web/cordis.patch.yml 摘出 preset 段 → 临时 patch → --patch 传入。
     * 实测该插入被接受（--dump-config 输出含 preset-aimindmap）；拿不到就照旧跑（不编造）。 */
    let presetFile = null;
    try {
      const presetText = dshAsk.buildAimindmapPresetPatch(rt.home);
      if (presetText) {
        presetFile = path.join(dir, 'mm-ask-preset-' + process.pid + '-' + Date.now() + '.yml');
        fs.mkdirSync(dir, { recursive: true });
        writeFileAtomic(presetFile, presetText);
      }
    } catch (e) { presetFile = null; }
    const args = dshAsk.buildAskArgs(String(opts.prompt || ''), {
      patchFile: patchFile, presetPatch: presetFile, sessionId: sessionId, json: !sessionId
    });
    const r = require('child_process').spawnSync(rt.node, [rt.dsh].concat(args), {
      cwd: process.cwd(), env: env, encoding: 'utf8', windowsHide: true,
      timeout: Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : dshAsk.DEFAULT_TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024
    });
    const ms = Date.now() - t0;
    const stdout = String((r && r.stdout) || '');
    const stderr = String((r && r.stderr) || '');
    const code = r && typeof r.status === 'number' ? r.status : null;
    if (r && r.error) {
      const isTimeout = r.error.code === 'ETIMEDOUT' || /timed? ?out/i.test(String(r.error.message || ''));
      return { ok: false, text: '', ms: ms, code: code, effort: opts.effort || '',
        error: isTimeout ? ('超时（' + Math.round((opts.timeoutMs || 0) / 1000) + 's）') : ('拉起子进程失败：' + (r.error.message || r.error)) };
    }
    if (code !== 0) return { ok: false, text: '', ms: ms, code: code, effort: opts.effort || '',
      error: 'dsh headless 退出码 ' + code + '：' + (stderr.trim() || stdout.trim() || '（无输出）').slice(0, 600) };
    /* 【tmwn5kziy】要了新会话的 id 时 stdout 是事件流：会话 id 在第一条，答案在 final 事件里 */
    const gotSession = sessionId || dshAsk.parseSessionId(stdout);
    let text = stdout.trim();
    if (!sessionId) {
      const finals = stdout.split(/\r?\n/).map((l) => { try { return JSON.parse(l); } catch (e) { return null; } })
        .filter((ev) => ev && ev.type === 'final');
      const last = finals.length ? finals[finals.length - 1] : null;
      text = last && typeof last.text === 'string' ? last.text.trim() : '';
    }
    if (!text) return { ok: false, text: '', ms: ms, code: code, effort: opts.effort || '', sessionId: gotSession, error: '退出码 0 但没有任何输出（不当成空答案）' };
    return { ok: true, text: text, ms: ms, code: code, effort: opts.effort || '', sessionId: gotSession };
  } finally {
    if (patchFile) { try { fs.unlinkSync(patchFile); } catch (e) { /* 用完就删 */ } }
    if (presetFile) { try { fs.unlinkSync(presetFile); } catch (e) { /* 用完就删 */ } }
  }
}

/* 【tmw522tcf】判据只留**一处实现**：现在住在 `src/ai-entry.js`（`skillRulesBlock` / `appendSkillRules`），
 * 因为 persona 拼装（侧栏那条路）也要用同一段。这里只做转发，**不许再抄一份** ——
 * 抄一份就必然漂移：改了 cli 忘了 persona，侧栏又回到 0/3（这正是这张卡要治的病）。
 * 以前这两个函数就长在本文件里，靠这段注释记一笔"搬走过"。 */
const { skillRulesBlock, appendSkillRules } = require('../../src/ai-entry.js');

module.exports = {
  describeCredentialFile, readCredentialRefs, readWebProvider, buildProviderPatch,
  writableTmpRoot, explainAskFailure, runAskThroughChannel, skillRulesBlock, appendSkillRules, normalizeEvidenceAnswer,
  ask(ctx) {
    /* 【tmw522tcf】`--no-skill-rules` 必须同时关掉**两处**：cli 自己的注入点，以及
     * persona 拼装（`aiEntry.personaBlock()` 默认也会拼判据）。后者靠这个环境变量 ——
     * 只关一处的话开关看起来"没生效"（实测：加了开关仍然 grep 到 1 处，白排查一轮）。 */
    if (ctx.args.noSkillRules) process.env.AI_MINDMAP_NO_SKILL_RULES = '1';
    const info = collectContext(ctx);
    const kind = ctx.args.kind === 'explain' ? 'explain' : 'ask';
    const question = ctx.args.question || '';
    // 项目级提问必须有内容 —— 「解释这个节点」在项目级没有意义（没有节点可解释 ✗）。
    // 多节点（--nodes）算"有节点" ⇒ 不给问题也能解释（解释它们**合在一起**是什么 ✓）
    const hasNodes = !!(info.nodeId || (info.nodes && info.nodes.length));
    if (!hasNodes && !question) ctx.error('项目级提问要带 --question "…"（或改用 ask <项目> <节点id> --kind explain）');
    if (kind === 'ask' && !question) ctx.error('--kind ask 需要 --question "…"（或直接用 --kind explain）');
    /* ---- 【tmw4pbxid】回答前先检索（默认行为，不靠人记得调）---- */
    const keyword = String(question || info.topic || '').trim();
    const pre = ctx.args.noPresearch ? { query: '', hitCount: 0, hits: [] } : presearch(ctx, keyword);
    /* ---- 首次 N 次：自动核验（默认前 5 次）---- */
    const verifyFirst = (function () {
      const raw = ctx.args.verifyFirst;
      const n = raw === undefined || raw === null || raw === '' ? 5 : Number(raw);
      return Number.isFinite(n) && n >= 0 ? n : 5;
    })();
    const nth = bumpVerifyCount();
    const verifyOn = verifyFirst > 0 && nth <= verifyFirst;
    let verification = null;
    let retrieval = pre.hits;
    if (verifyOn && pre.hits.length) {
      const { data } = ctx.read();
      const v = verifyRetrieval(data.data, pre.hits, keyword, pre.termsUsed);
      verification = { nth: nth, budget: verifyFirst, checked: v.checked.length, dropped: v.dropped.length,
        kept: v.kept.map((x) => ({ id: x.id, topic: x.topic, evidence: x.evidence })), droppedIds: v.dropped.map((x) => x.id) };
      retrieval = v.kept.map((k) => {
        const src = pre.hits.filter((h) => h.id === k.id)[0] || {};
        return { id: k.id, topic: k.topic, matchIn: src.matchIn, snippet: src.snippet, term: src.term };
      });
    }
    /* 【tmw84zhdg】--evidence 时把**本次证据清单原样**喂进提示词，并给硬格式契约：
     *   有依据 ⇒ 首行 `依据 N 条：` + 逐条 `1) <节点id> — <原文片段>`；无依据 ⇒ 只写 `没有依据`。
     * 为什么必须把清单喂进去：不喂，模型就会自由发挥（1 个 id 还是 5 个 id 全看它心情），
     * 引用集合的确定性就无从谈起。 */
    const evidenceForPrompt = ctx.args.evidence ? evidenceOf(ctx, retrieval, info.project) : null;
    const basePrompt = dshAsk.buildAskPrompt(Object.assign({}, info, { kind, question, retrieval: retrieval, evidence: evidenceForPrompt }));
    /* 【tmw51hcmo-②】把「阉割版触发判据」从 SKILL.md 抠出来拼到提示词尾部：
     * headless 平面**不加载技能**（实测），判据只有在这里才进得了模型上下文。
     * 真源仍是 SKILL.md（本文件只读、不抄）；`--no-skill-rules` 可关（对照组/排查用）。 */
    const rulesPath = path.join(path.resolve(__dirname, '..', '..'), 'SKILL.md');
    const rulesText = ctx.args.noSkillRules ? '' : skillRulesBlock(rulesPath);
    const prompt = appendSkillRules(basePrompt, rulesText);
    /* ---- 【tmw4uyqjs】按节点取证：证据**只从本次检索结果**里取（模型产出不进证据段）---- */
    const evidence = evidenceForPrompt;
    /* ---- 【tmw51hcmo】通道：home / TEMP / provider 路由 / 凭据（四样都显式可指定） ---- */
    const REPO = path.resolve(__dirname, '..', '..');
    const userDataArg = ctx.args.userData || process.env.AI_MINDMAP_USER_DATA || '';
    let userDataPath = userDataArg ? path.resolve(String(userDataArg)) : '';
    if (!userDataPath) {
      /* 没指定就**探测**工程内 `.appdata`（应用现在把 userData 落这儿）；探测不到才退回旧默认 */
      const probe = path.join(REPO, '.appdata');
      userDataPath = fs.existsSync(path.join(probe, 'dsh-home')) ? probe : path.join(process.env.APPDATA || '', 'AI MindMap');
    }
    const runtime = dshAsk.resolveAskRuntime({ repoRoot: REPO, userDataPath: userDataPath });
    const tmpRoot = writableTmpRoot(REPO);
    // --timeout：非法值当场报错（`--timeout abc` 以前会让 `Number(...) > 0` 为假 ⇒ 悄悄用默认超时，
    // 调用方以为自己设的时限生效了 —— 而这条命令烧真实额度，静默改参数尤其不能容忍）
    const timeoutSec = ctx.intOption('timeout', { min: 1, def: undefined });
    // 思考强度（用户反馈③"太慢"）：解释默认 low（原话："解释的时候自动降低思考强度增加速度"✓），
    // 问答默认 medium；两者都能用 --effort 覆盖（界面上的下拉框发的就是这个 ✓）。
    // ⚠️ 取值由**模型自己声明**（deepseek-flash: low/medium/high/xhigh）⇒ 未知值一律拒绝，不猜 ✗
    const effort = ctx.args.effort || dshAsk.DEFAULT_EFFORT[kind];
    if (dshAsk.EFFORTS.indexOf(effort) < 0) {
      ctx.error('未知的思考强度: ' + effort + '（可用：' + dshAsk.EFFORTS.join(' / ') + '）');
      return;
    }

    /* ---- provider/model：显式 > 与 web 平面同一份（不抄第二份配置） ----
     * 【P0-2】`--provider` 给了就**按这个名字选块**（profile 里有 turing / turning 两个块，
     * 旧实现会把 A 块的 provider 配上 B 块的 apiKeyEnv ⇒ 真跑 `MISSING_CREDENTIAL`） */
    const webCfg = readWebProvider(runtime.home, ctx.args.provider) || {};
    const provider = ctx.args.provider || webCfg.provider || '';
    const model = ctx.args.model || webCfg.model || '';
    const apiKeyEnv = ctx.args.apiKeyEnv || webCfg.apiKeyEnv || '';
    const baseURL = ctx.args.baseUrl || webCfg.baseURL || '';
    /* ---- 凭据：**值只进子进程 env**；对外只说"从哪来 / 有没有" ---- */
    const credFile = path.join(runtime.home, '.credentials.yaml');
    let apiKey = apiKeyEnv ? String(process.env[apiKeyEnv] || '') : '';
    let credSource = apiKeyEnv ? ('环境变量 ' + apiKeyEnv + '（' + (apiKey ? '已设置' : '未设置') + '）') : '（无 apiKeyEnv）';
    if (apiKeyEnv && !apiKey) {
      const refs = readCredentialRefs(credFile);
      if (refs.ok && refs.refs[apiKeyEnv]) {
        apiKey = refs.refs[apiKeyEnv];
        credSource = '凭据文件 ' + describeCredentialFile(credFile) + ' 的 refs.' + apiKeyEnv + '（已解析）';
      } else {
        credSource = '凭据文件 ' + describeCredentialFile(credFile) + ' 的 refs.' + apiKeyEnv + '（未找到）';
      }
    }
    const channel = { userDataPath: userDataPath, dshHome: runtime.home, provider: provider, model: model,
      apiKeyEnv: apiKeyEnv, credSource: credSource, tmpRoot: tmpRoot.dir,
      tmpFallback: !!tmpRoot.fallback };
    /* 【tmw85uywi 顺手】effort 必须用**解析后的那个值**（`ctx.args.effort` 只在显式给了才有）：
     * 以前这里读 `ctx.args.effort`，⇒ 不带 `--effort` 时通道 patch 里根本没有 `reasoningEffort`，
     * "解释默认 low（自动提速）"**静默失效**（cli-integration 那条断言就是这么红的：patch 只打出 provider/model）。 */
    const channelPatchText = (provider && model)
      ? buildProviderPatch({ provider: provider, model: model, apiKeyEnv: apiKeyEnv, baseURL: baseURL, effort: effort })
      : '';

    // ⚠️ 判定统一走 `ctx.dryRun`（【W8】起它是**全工程唯一读取点**，见 cli/core.js 的注释）。
    //    第一版这里写的是错键名（`ctx.args['dry-run']`，本工程的解析器归一到**驼峰** key）
    //    ⇒ 标志被**静默忽略**、白白烧了一次真模型调用 ✗（实测：本该 0.4s 的 dry-run 跑了 23.3s 才现形）。
    //    tests/dsh-ask.test.js 锁死这条契约；`tests/w8-dry-run.test.js` 再静态把守"命令层不许自己读 args"。
    if (ctx.dryRun) {
      // 顺便把"将要打的思考强度 patch 长什么样"也打出来（离线可验 ✓ 不用真跑模型）
      let patchText = patchTextOfChannel();
      function patchTextOfChannel() {
        if (channelPatchText) return channelPatchText;      // 通道补丁（provider 路由）优先：它已经把 effort 写进去了
        try {
          const dump = require('child_process').spawnSync(runtime.node, [runtime.dsh, '--profile', dshAsk.ASK_PLANE, '--dump-config'],
            { encoding: 'utf8', windowsHide: true, timeout: 20000, env: Object.assign({}, process.env, { DSH_HOME: runtime.home }) });
          return dshAsk.buildEffortPatch(effort, dshAsk.parseAgentModel(String((dump && dump.stdout) || '')));
        } catch (e) { return '（生成失败：' + ((e && e.message) || e) + '）'; }
      }
      const out = {
        ok: true, dryRun: true, project: info.project, target: { id: info.nodeId, topic: info.topic },
        kind, effort, prompt, timeoutMs: (timeoutSec ? timeoutSec * 1000 : dshAsk.DEFAULT_TIMEOUT_MS),
        effortPatch: patchText,
        channel: channel,
        presearch: { query: pre.query, hitCount: pre.hitCount, fed: retrieval.map((x) => x.id), fallback: pre.fallback || { used: false } },
        verify: verification,
        evidence: evidence,
        command: { node: runtime.node, args: [runtime.dsh].concat(dshAsk.buildAskArgs(prompt, { patchFile: '<临时 patch>' })), cwd: process.cwd(), dshHome: runtime.home }
      };
      if (ctx.args.json) { ctx.outJson(out); return; }
      ctx.out('（--dry-run：只打印将要发给 AI 的内容，**没有调用模型** ✓）');
      ctx.out('命令行：' + runtime.node + ' ' + runtime.dsh + ' --profile ' + dshAsk.ASK_PLANE + ' --patch <临时patch> "<下面这段>"');
      ctx.out('DSH_HOME：' + runtime.home);
      ctx.out('userData：' + userDataPath);
      ctx.out('供应商路由：' + (provider ? (provider + ' / ' + model + (baseURL ? ' @ ' + baseURL : '')) : '（未解析到）'));
      ctx.out('凭据来源：' + credSource);
      ctx.out('临时目录：' + (tmpRoot.dir || '（没有可写目录）') + (tmpRoot.fallback ? '（系统 TEMP 不可写，已退到工程内）' : ''));
      ctx.out('思考强度：' + effort + '（' + (ctx.args.effort ? '显式指定' : '按用途默认') + '）');
      ctx.out('超时：' + Math.round(out.timeoutMs / 1000) + 's');
      ctx.out('---- 通道 patch ----');
      String(patchText).split('\n').forEach((l) => ctx.out(l));
      ctx.out('---- 提示词 ----');
      prompt.split('\n').forEach((l) => ctx.out(l));
      if (evidence) printEvidence(ctx, evidence);
      return;
    }

    /* 【ai-retr-trace】这次问答期间，内嵌 AI 若调了本工程的 search/search-all，命令层会把
     * 「检索词 / 每路命中数 / 命中 id」追加到这个**临时**文件里（变量只对这一个子进程生效）。
     * 默认档（ask 之外）没有这个变量 ⇒ 零成本、零落盘。 */
    const traceFile = path.join(tmpRoot.dir || os.tmpdir(), 'mm-ask-trace-' + process.pid + '-' + Date.now() + '.jsonl');
    /* 走**模块出口**（`module.exports.runAskThroughChannel`）：判据要能替身它 —— 替不了就只能真调模型 ✗
     * （原来的替身点是 `dshAsk.askOnce`；通道层接管后那个点不再被走到，替身会静默失效并真烧一次额度，实测 120s 超时） */
    const runner = (module.exports && module.exports.runAskThroughChannel) || runAskThroughChannel;
    const r = runner({
      runtime: runtime, prompt: prompt, timeoutMs: timeoutSec ? timeoutSec * 1000 : undefined,
      patchText: channelPatchText, channel: channel, tmpRoot: tmpRoot, apiKey: apiKey, apiKeyEnv: apiKeyEnv,
      extraEnv: { AI_MINDMAP_TRACE_FILE: traceFile }, effort: effort,
      sessionId: String(ctx.args.session || '')   /* 【tmwn5kziy】--session <id> ⇒ 沿用该会话 */
    });
    if (!r.ok) {
      /* 四类失败 → 一句人话 + 一条可复现命令（**不甩栈**）。
       * ⚠️ 顺序很重要：先打出**原始原因**，再出结论 —— 反过来一旦走了 `ctx.error` 就提前退出，
       *    现场只剩"通道·其它"，等于把诊断线索丢了（第一版就是这样，白跑两次）。 */
      const raw = String(r.error || '').replace(/\s+/g, ' ').trim();
      const hint = explainAskFailure(raw, { home: runtime.home, userDataPath: userDataPath,
        credSource: credSource, apiKeyEnv: apiKeyEnv });
      r.hint = Object.assign({}, hint, { raw: raw.slice(0, 300) });
      if (ctx.args.json) {
        ctx.outJson({ ok: false, project: info.project, target: { id: info.nodeId, topic: info.topic },
          kind, effort, ms: r.ms, code: r.code, text: '', error: raw, hint: r.hint, channel: channel });
        process.exitCode = 1;
        return;
      }
      ctx.out('为什么：' + raw);
      ctx.out(hint.repro);
      ctx.error('提问失败［' + hint.layer + '］：' + hint.line);
      return;
    }
    const sessionOut = r.sessionId || '';
    const fedIds = ((info.nodes && info.nodes.length) ? info.nodes.map((n) => n.id)
      : (info.nodeId ? [info.nodeId] : [])).concat(retrieval.map((x) => x.id));
    const trace = retrievalTrace.summarize(retrievalTrace.readAll(traceFile), { fedIds: fedIds });
    try { fs.unlinkSync(traceFile); } catch (e) { /* 用完就删；删不掉不影响结果 */ }
    /* ---- 埋点（热度条第三件 · C）：把该节点当**情境**喂进模型**并真的产出了回答** ⇒
     * 通道 `ai-ask`（AI 侧最强信号，权重理由见 src/heat.js 的 CHANNELS）。
     * 口径三条（只有本命令知道这些事实）：
     *   ① 记在**调用之后**，且只在 `r.ok` 时 —— 「答得出来」才算内容被消耗；
     *      叫了模型却失败 = 没读到东西（那一条**不记**，也不假装记了）；
     *   ② `--dry-run` **不记**（不调模型、没有产出）；
     *   ③ 项目级提问（`--question` 无节点）**没有对象可记** ⇒ 不记（不是记到 root 上：root 不是答案的对象）。 */
    if (r.ok) {
      const ids = info.nodes && info.nodes.length ? info.nodes.map((n) => n.id) : (info.nodeId ? [info.nodeId] : []);
      if (ids.length) ctx.recordVisit('ai-ask', ids);
    }
    if (ctx.args.json) {
      ctx.outJson({ ok: r.ok, project: info.project, target: { id: info.nodeId, topic: info.topic },
        kind, effort, ms: r.ms, code: r.code, text: ctx.args.evidence ? normalizeEvidenceAnswer(r.text, evidence) : r.text, error: r.error || null,
        hint: r.hint || null, channel: channel,
        sessionId: r.sessionId || '',   /* 【tmwn5kziy】会话 id：首次由 dsh 新建并回传，之后带着它复用 */
        trace: trace,
        presearch: { query: pre.query, hitCount: pre.hitCount, fed: retrieval.map((x) => x.id), fallback: pre.fallback || { used: false } },
        verify: verification, evidence: evidence });
      if (!r.ok) process.exitCode = 1;
      return;
    }
    const label = (info.nodes && info.nodes.length > 1)
      ? (info.nodes.length + ' 个节点（' + info.nodes.slice(0, 3).map((n) => n.topic).join('、')
        + (info.nodes.length > 3 ? ' 等' : '') + '）')
      : (info.topic || '(项目级)');
    if (!r.ok && !r.hint) ctx.error('向内嵌 DSH 提问失败（' + r.ms + 'ms）：' + r.error);
    ctx.out('「' + label + '」' + (kind === 'explain' ? '的解释' : '') + '（' + (r.ms / 1000).toFixed(1) + 's，思考强度 '
      + (r.effort || effort) + '）：');
  /* 【tmw84zhdg】元数据：模型 / effort / k 必打；temperature 本工程**没有这个字段**，如实写"无"。 */
  if (ctx.args.evidence) {
    ctx.out('---- 元数据 ----');
    ctx.out('model=' + (model || '(未解析)') + ' ｜ effort=' + (r.effort || effort) + ' ｜ k=' + (pre.hits || []).length
      + ' ｜ temperature=（本工程通道无此字段；一致率只靠 model/effort/k 三条）');
  }
    /* 【tmw84zhdg】--evidence 时先整形再打印：N 由产品算，模型不许自己数。 */
  const shownText = ctx.args.evidence ? normalizeEvidenceAnswer(r.text, evidence) : r.text;
  ctx.out(shownText);
    if (evidence) printEvidence(ctx, evidence);
    ctx.out(retrievalTrace.line(trace));
  }
};
