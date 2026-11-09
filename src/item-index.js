/* ============================================================
 * src/item-index.js — 条目级索引 / 检索 / 取回（UMD 纯逻辑，无 I/O）
 * ------------------------------------------------------------
 * 契约（**已冻结，别改口径**）：`docs/ITEM-MODEL.md`
 *   §3.1 条目视图 · §3.4 命中形状与预算 · §7 qa 派生化 · §5.1 条目 id 全项目唯一。
 *
 * 本模块是**这一类事实的唯一实现处**（照工程"一份事实只写一处"的规矩）：
 *   · 命中形状 {id,topic,nodeId,nodeTopic,itemId,type,itemized,matchIn,snippet,src,verified,score}
 *   · 命中长度与预算的**全套常量**（snippet 上界 / `--limit` / `--max-bytes` / token 估算口径）
 *     —— 契约 §3.4 明写"本文不抄数值"，所以命令层、文档、测试里都不许再写一份数字。
 *   · 条目视图（§3.1）、`get` 的条目摘要数组（§3.3）、`qa` 的派生化（§7）。
 *
 * ⚠️ **它不实现"什么算命中、谁排前面"**（【W6】，2026-10-13）：那是 `src/palette-rank.js` 的
 * `fuzzyMatch` + `rankRows`，命令面板与这里**共用同一份**（判据"同一查询在 UI 与 CLI 一致顺序"）。
 * 本模块只负责"把哪些面喂给它"（标题 / 正文 / 条目正文 / 图片说明 / 链接说明）与"命中的形状"。
 *
 * 三条纪律：
 *   ① **不落盘**：只读查询**不生成索引文件**（工程既有纪律 —— 给最频繁的动作新增一道强制
 *      重生成步骤是净成本）。索引只在内存里：`buildIndexes(root)` 建一次，批量/多次查询的
 *      调用方把它经 `opts.indexes` 传回来复用（照 `src/relations.js` 的 buildIndexes 先例）。
 *   ② **纯函数**：不改树、不读盘、不读时钟（`--since` 只比较给定的时间串，不取 now）。
 *   ③ 本模块**不认识"项目名"**：顶层 `{project}` 由命令层附加（同 `src/query.js` 的 computeStats 先例）。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./tree-utils.js'), require('./convert.js'), require('./palette-rank.js'),
      require('./vector-index.js'));
  } else {
    // ⚠️ 浏览器侧要 `root.MMPaletteRank` 先在场（`src/palette-rank.js` 先 `<script>` 载入）——
    // 单个谓词/打分实现只有那一份（W6：命令面板与 AI 侧检索同一份，见那边文件头）。
    root.MMItemIndex = factory(root.MMTree, root.MMConvert, root.MMPaletteRank, root.MMVectorIndex);
  }
})(typeof self !== 'undefined' ? self : this, function (tree, convert, paletteRank, vectorIndex) {
  'use strict';

  /* ---------------- 常量（唯一实现处：别在别处再写一份数字） ---------------- */

  /** snippet 的**长度上界**（字符）。契约 §3.4：「长度上界只有一处实现」。 */
  const SNIPPET_MAX = 120;
  /** 关键词前后的取窗（沿用 v2 的 pos-20 … pos+60 口径，再统一上界到 SNIPPET_MAX）。 */
  const SNIPPET_LEFT = 20;
  const SNIPPET_RIGHT = 60;

  /** `--limit` 的缺省与上界：**有界缺省**（契约 §3.4「两者缺省值都有界」）。 */
  const DEFAULT_LIMIT = 200;
  const LIMIT_MAX = 1000;

  /** `--max-bytes` 的缺省与上界（字节）。 */
  const DEFAULT_MAX_BYTES = 65536;
  const MAX_BYTES_MAX = 4 * 1024 * 1024;
  /**
   * `--max-bytes` 的**下界**。为什么不让它小到 1：hits 全被截光时返回的是 `[]`，
   * 光那个空数组就有 2 字节 —— 上界比它小的话，"实际返回字节 ≤ 上界"这条承诺**永远做不到**，
   * 于是那个参数值本身是自相矛盾的。给一个能容纳空结果的下界，承诺才无条件成立
   * （命令层拿它当 `ctx.intOption('maxBytes', {min: MIN_MAX_BYTES})`，越界当场报错）。
   */
  const MIN_MAX_BYTES = 16;

  /**
   * 【W1 · `search-all` 跨项目检索】的**两条硬上限**：越限 ⇒ **响亮报错**（不返回半份结果），
   * 与 `--limit` / `--max-bytes` 的"截断可见"是**两件事**，别互相冒充：
   *   · `--limit` / `--max-bytes` = **调用方给的预算** ⇒ 截断 + 非静默地报出来（`truncated` / `budget.resume`）；
   *   · 这两条 = **能力上限**（调用方改不了）⇒ 整次检索**被拒绝**，报文里给读数与出路。
   * 为什么上限必须"拒绝"而不是"截断"：跨项目检索的调用方是 AI，`hitCount` 会被它当成
   * "库里关于这个关键词的全部" —— 悄悄少给一部分，它后面所有推理都建立在一个虚假的完整上 ✗。
   *
   * 值为什么在这里：本模块是"检索预算与长度上界"这一类事实的**唯一实现处**（见文件头），
   * 这两条与 `DEFAULT_LIMIT` 同族 ⇒ 命令层、文档、测试都不许再写一份数字（`cli/registry.js`
   * 的 desc 也是从本模块**现取**这两个数）。
   */
  /** 全库命中总数上界（超过 ⇒ 报错：让人收窄关键词 / 用 `--scope` 收窄项目） */
  const SCAN_MAX_HITS = 2000;
  /** 全库扫描耗时上界（毫秒；超过 ⇒ 报错 —— 越过它意味着这次检索已不适合"顺手扫一遍"） */
  const SCAN_MAX_MS = 3000;

  /**
   * 预算报告里 "估算 token" 的换算口径：`ceil(bytes / 4)`。
   * 为什么是 4：照本机 DSH 的既有启发式（`CHARS_PER_TOKEN = 4`，见
   * `docs/changelog/v0.16.0.md`）—— 一份口径好过两份。
   * ⚠️ **它不是计费真值**：中文一字 3 字节 ÷ 4 ≈ 0.75，而实际通常 ≥ 1 token ⇒ 中文场景会**低报**。
   * 它的用途是"这次比上次大多少""还塞不塞得进上下文"这类**相对**判断。
   */
  const BYTES_PER_TOKEN = 4;

  /** `--since` 的续取提示（截断时才出现，`budget.resume`）。 */
  const RESUME_ADVICE = '续取方式：① 收窄关键词（更长的词命中更少）；② 加 --since <ISO> 只看新条目；'
    + '③ 用 --limit <n> 接着取（本次已取满）；④ 用 get <项目> <节点id> --item <itemId> 只取某一条正文。';

  /**
   * `matchIn` 的取值表（**封闭**，契约 §3.4）。
   * `detail` 是**v2 兼容值**：`--full` 下"未条目化节点的正文命中"从 v2 起就报它，
   * 而 `tests/query.test.js` 钉着这个字面量 ⇒ 不能改（改了要动别人的文件，那是越界）。
   * `item-tag` / `node-tag` 只出现在 mode='items'；mode='topic-only' 一律用 v2 那五个值。
   *
   * 【W4b】**表开了新值 `near`**（扩召回接回来的近邻）—— 这是**开取值表**、不是**加键**：
   * 命中的键仍然是 12 个（`tests/item-index.test.js` 逐键数过，`docs/ITEM-MODEL.md` §3.4 也是 12）。
   * `near` 只在**显式**给了 `--recall` 时才会出现（默认档一个字节都不变）。
   * 【W3-do】**再开一个值 `expand`**（候选生成那一路接回来的）—— 同样是开表、不是加键：
   * 它与 `near` 的**来源不同**：`near` 是图邻域（跳数，从头名出发），`expand` 是**片段落**
   * （查询与标题的最长公共片段 ≥ 2 字，**不需要头名** ⇒ 零字面命中的查询也能接回候选）。
   * ⚠️ 取值名本身不在这里定死归属：它由 `src/palette-rank.js` 的 `ROUTES` 里那一行 `recallHit` 声明，
   * 本表必须含它 —— 两边不许漂（`tests/item-index.test.js` 有一条断言把"表 ⇄ 路由表"钉在一起）。
   */
  const MATCH_IN = Object.freeze(['topic', 'item', 'item-tag', 'node-tag', 'caption', 'tag', 'link', 'detail',
    'near', 'expand', 'semantic']);

  /** `type` 的取值表（封闭，契约 §1）：别的值判红。 */
  const TYPES = Object.freeze(['text', 'rich', 'qa']);

  /* ---------------- 基础口径（字节 / 文本 / 列归一） ---------------- */

  /**
   * UTF-8 字节数 —— **唯一的字节口径**：`--max-bytes`、`budget.bytes`、条目摘要的 `bytes` 都走它。
   * 三层兜底的理由：本模块是 UMD（Node + 浏览器双端）。Node 有 `Buffer`、浏览器有
   * `TextEncoder`；两者都没有时按码点手算（代理对算 4 字节）。**别在别处再写一份字节数**。
   */
  function utf8Bytes(s) {
    const str = (s === undefined || s === null) ? '' : String(s);
    if (typeof TextEncoder === 'function') return new TextEncoder().encode(str).length;
    if (typeof Buffer !== 'undefined' && Buffer.byteLength) return Buffer.byteLength(str, 'utf8');
    let bytes = 0;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      if (c < 0x80) bytes += 1;
      else if (c < 0x800) bytes += 2;
      else if (c >= 0xd800 && c <= 0xdbff) { bytes += 4; i++; }
      else bytes += 3;
    }
    return bytes;
  }

  /** 预算报告里的 token 粗估（口径见 BYTES_PER_TOKEN）。 */
  function estTokens(bytes) {
    return Math.ceil((Number(bytes) || 0) / BYTES_PER_TOKEN);
  }

  /**
   * 条目的**检索面纯文本**（也是 `get` 摘要里 `bytes` 的口径 —— 两处只有这一份实现）。
   *   · `text` / `rich`：`convert.stripHtml(item.html)`（剥标签 + 解实体 + 压空白）
   *   · `qa`：`q + ' ' + a` —— 正文由 `src/qa.js` 渲染，这里只要"可搜的文本"，
   *     所以**不**去复制那段渲染逻辑（复制它就会有两份会漂移的问答渲染）
   */
  function itemText(item) {
    if (!item || typeof item !== 'object') return '';
    if (item.type === 'qa') {
      const qa = item.qa || {};
      const q = (qa.q === undefined || qa.q === null) ? '' : String(qa.q);
      const a = (qa.a === undefined || qa.a === null) ? '' : String(qa.a);
      return [q, a].filter((x) => x).join(' ');
    }
    return convert.stripHtml(item.html);
  }

  /**
   * `item.src` 归一成字符串数组（§1 允许"字符串或字符串数组"；读命令面统一成数组形状）。
   *
   * ⚠️ **`src` 归一化的唯一实现就在这里** —— 谓词只写这一遍：只留**非空字符串**、保序、
   * **不去重**（同一个出处写两遍是数据的事，不是归一化该修的）。
   * `src/item-src.js` 的 `normalizeSrc(v)` 是它的**薄适配**（把"值"包成条目形状再调这里），
   * 两处因此是"同一份实现的两个用法"，不再是"两份同口径的实现互证"。
   * 方向为什么是那一侧来调这一侧：本模块按 **UMD 双端**写（浏览器侧本可 `<script>` 直载；
   * 今天 `renderer/index.html` 还没载它），那边是 **Node-only**（要读盘）—— 双端模块依赖
   * Node-only 模块，浏览器侧会**静默失效**；
   * 详见 `src/item-src.js` 里 `normalizeSrc` 的注释（含同层不成环的实测依据）。
   */
  function srcList(item) {
    if (!item || item.src === undefined || item.src === null) return [];
    const raw = Array.isArray(item.src) ? item.src : [item.src];
    return raw.filter((s) => typeof s === 'string' && s.length > 0);
  }

  /** 标签命中判定：**精确相等**（v2 口径，不做模糊/大小写折叠 —— 折叠会引入第二套"什么算命中"） */
  function hasTag(list, tag) {
    if (!tag) return false;
    return Array.isArray(list) && list.indexOf(tag) >= 0;
  }

  /**
   * 【W6】关键词命中（**这一维的判定与打分的唯一入口**）：走 `src/palette-rank.js` 的
   * `fuzzyMatch` —— 命令面板筛的命令/节点用的就是它。
   *
   * 口径（判据见待做清单 W6 一节）：
   *   · 命中 = **非连续子序列**（于是"子串命中"是它的特例，不是第二条判据 —— 旧实现那些
   *     `indexOf(kw) >= 0` 全被它取代）；
   *   · 大小写不敏感（与面板一致）；
   *   · 分数越小越优（可为负），`start` = 命中首字符位置（取 snippet 窗口用）。
   * ⚠️ 本模块**不 trim** 关键词（`cli` 层给什么就用什么）：判定与定序必须用**同一个** needle。
   */
  function faceMatch(kw, text) {
    return paletteRank.fuzzyMatch(kw, text);
  }

  /** 第一个命中关键词的图片说明（`--full` 的额外面之一）；形状与 `faceMatch` 同源：{text, start} | null */
  function firstCaption(node, kw) {
    const imgs = node.images || [];
    for (let i = 0; i < imgs.length; i++) {
      const c = imgs[i] && imgs[i].caption;
      const m = c ? faceMatch(kw, c) : null;
      if (m) return { text: c, start: m.start };
    }
    return null;
  }

  /** 第一个命中关键词的节点级标签（`--full` 的额外面之一） */
  function firstTag(tags, kw) {
    const list = tags || [];
    for (let i = 0; i < list.length; i++) {
      const t = typeof list[i] === 'string' ? list[i] : null;
      const m = t ? faceMatch(kw, t) : null;
      if (m) return { text: t, start: m.start };
    }
    return null;
  }

  /** 第一个命中关键词的跨项目链接说明（`--full` 的额外面之一） */
  function firstLinkCaption(node, kw) {
    const links = node.links || [];
    for (let i = 0; i < links.length; i++) {
      const c = links[i] && links[i].caption;
      const m = c ? faceMatch(kw, c) : null;
      if (m) return { text: c, start: m.start };
    }
    return null;
  }

  /** 关键词在文本里出现的次数（`score` 的口径；至少 1 —— 能被调用的前提就是已命中） */
  function countOccurrences(text, kw) {
    if (!kw) return 1;
    let n = 0;
    let i = 0;
    for (;;) {
      const p = text.indexOf(kw, i);
      if (p < 0) break;
      n++;
      i = p + kw.length;
    }
    return n || 1;
  }

  /**
   * snippet：没有位置（纯标签命中）就取**正文头部**；有位置就取关键词周围的窗口。
   * 最后统一 `slice(0, SNIPPET_MAX)` —— 于是"命中片段有多长"只有这一个上界。
   */
  function clip(text, pos) {
    const s = (text === undefined || text === null) ? '' : String(text);
    if (!s) return '';
    if (pos === undefined || pos === null || pos < 0) return s.slice(0, SNIPPET_MAX);
    const from = Math.max(0, pos - SNIPPET_LEFT);
    return s.slice(from, pos + SNIPPET_RIGHT).slice(0, SNIPPET_MAX);
  }

  /* ---------------- 选项解析（纯函数；命令层只负责把 reason 变成 ctx.error） ---------------- */

  /**
   * 布尔开关（`--verified`）：只认 true/false 两个字面量 + 裸写（= true）。
   * 为什么收窄（照 `cli/commands/edit.js` 的 `--expanded` 先例）：`--verified=nonsense`
   * 若按"非 false 即 true"处理，会**静默按错误的方向过滤** —— 那种"看起来生效、其实没生效"
   * 比直接报错危险得多。
   */
  function parseFlag(v) {
    if (v === undefined || v === null) return { ok: true, value: false, reason: '' };
    if (v === true || v === 'true' || v === '') return { ok: true, value: true, reason: '' };
    if (v === false || v === 'false') return { ok: true, value: false, reason: '' };
    return { ok: false, value: false, reason: '只能是 true 或 false（收到 ' + JSON.stringify(v) + '）' };
  }

  /**
   * **相对时长** `<n><单位>`（单位封闭四档：`m` 分钟 / `h` 小时 / `d` 天 / `w` 周，大小写不敏感）。
   * 返回毫秒数，认不出 ⇒ `null`（**不抛**：调用方要能分辨"这不是相对时长"与"这是个坏时间"）。
   *
   * 为什么单位表是**封闭**的而不是走 `Date.parse` 的宽松形态：`Date.parse('7d')` 在 V8 里是 `NaN`，
   * 而 `Date.parse('2026')` 是**合法的**（= 2026-01-01）—— 宽松解析会把"写错的相对时长"读成一个
   * 莫明其妙的时间点。时间线/`--since` 的界一错，结果就是"少回一半"且**看不出来**
   * （同 `parseSince` 上面那条"静默退化"的理由）。⇒ 只认这四档，别的一律当"不是相对时长"。
   * ⚠️ 刻意**不收负号与小数的怪写法**（`-1d` / `1.5d` 一律认不出）：时间界往前推才有意义，
   * 往后推等于"未来"，那不是一个"自某时以来"能表达的语义。
   */
  const DURATION_UNITS = Object.freeze({ m: 60 * 1000, h: 60 * 60 * 1000, d: 24 * 60 * 60 * 1000, w: 7 * 24 * 60 * 60 * 1000 });
  function parseDuration(v) {
    if (v === undefined || v === null) return null;
    const m = /^\s*(\d+)\s*([mhdw])\s*$/i.exec(String(v));
    if (!m) return null;
    const n = Number(m[1]);
    if (!Number.isFinite(n) || n <= 0) return null;
    return n * DURATION_UNITS[m[2].toLowerCase()];
  }

  /**
   * `--now <ISO>`：由调用方**显式**给出的"现在"。返回 `{ok, value(毫秒|null), reason}`。
   *
   * 为什么"现在"必须是个参数（本工程唯一一处允许出现墙钟的例外就在调用方，**不在这里**）：
   * `--since 7d` 若自己去读 `Date.now()`，同一条命令两跑的界会差几毫秒 —— 跨过毫秒边界时
   * 命中集就变了，而 `--json` 的判据是"两跑 sha256 相同"。⇒ 时钟是**输入**，不是环境。
   * 只收绝对时间：`--now 7d` 是自我指涉（"七天后之前"？），一律拒绝并说明。
   */
  function parseNow(v) {
    if (v === undefined || v === null || v === '') return { ok: true, value: null, reason: '' };
    if (parseDuration(v) !== null) {
      return { ok: false, value: null,
        reason: '--now 需要一个**绝对**时间（如 2026-10-20 或 2026-10-20T00:00:00Z），收到 ' + JSON.stringify(v)
          + '：相对时长自己指自己（"现在"不能由"多久之前"算出来）' };
    }
    const ms = Date.parse(String(v));
    if (!Number.isFinite(ms)) {
      return { ok: false, value: null,
        reason: '需要一个能解析的绝对时间（如 2026-10-20 或 2026-10-20T00:00:00Z），收到 ' + JSON.stringify(v) };
    }
    return { ok: true, value: ms, reason: '' };
  }

  /**
   * `--since <ISO|相对时长>`：**当场判非法**。契约只对 `--limit`/`--max-bytes` 明说"非法值要报错"，
   * 但一个写错的时间串会静默变成"0 命中"，而"0 命中"与"条件写错"在回显上分不开 ——
   * 同一个坑（静默退化）就同一套处理。返回 `{ok, value(毫秒|null), relative, reason}`。
   *
   * 两种形态、一个出口：绝对时间（`2026-10-11` / `2026-10-11T04:00:00Z`）与相对时长（`7d`）。
   * **相对时长必须给 `now`**（`--now` 的毫秒值）：不给 ⇒ `ok:false` + 点名缺什么 ——
   * 绝不偷偷读墙钟（理由见 `parseNow`）。`now` 只有相对形态才用得上，绝对形态给了也不影响结果。
   *
   * @param {*} v `--since` 原值
   * @param {number|null} [nowMs] 已经解析好的"现在"（**毫秒**；来自 `parseNow` 的 `value`）
   */
  function parseSince(v, nowMs) {
    if (v === undefined || v === null || v === '') return { ok: true, value: null, relative: null, reason: '' };
    const dur = parseDuration(v);
    if (dur !== null) {
      if (!Number.isFinite(nowMs)) {
        return { ok: false, value: null, relative: null,
          reason: String(v) + ' 是**相对时长**，需要一个显式的"现在"：加 `--now <ISO>`'
            + '（本命令不读墙钟 —— 读墙钟会让 --json 两跑不同，"最近 7 天"就不可复现了）' };
      }
      return { ok: true, value: nowMs - dur, relative: { raw: String(v), ms: dur, base: nowMs }, reason: '' };
    }
    const ms = Date.parse(String(v));
    if (!Number.isFinite(ms)) {
      return { ok: false, value: null, relative: null,
        reason: '需要一个能解析的时间（如 2026-10-11 或 2026-10-11T04:00:00Z，或相对时长 7d），收到 ' + JSON.stringify(v) };
    }
    return { ok: true, value: ms, relative: null, reason: '' };
  }

  /** `--type <t>`：取值表封闭（§1），非法值当场报错并给出允许集。 */
  function parseType(v) {
    if (v === undefined || v === null || v === '') return { ok: true, value: '', reason: '' };
    const t = String(v);
    if (TYPES.indexOf(t) < 0) {
      return { ok: false, value: '', reason: '只能是 ' + TYPES.join(' / ') + ' 之一（收到 ' + JSON.stringify(v) + '）' };
    }
    return { ok: true, value: t, reason: '' };
  }

  /** `--items i-a,i-b` / `--item i-a` 归一：逗号或空白分隔 → 去空、**去重保序**。 */
  function normalizeItemIds(v) {
    if (v === undefined || v === null) return [];
    const raw = Array.isArray(v) ? v : String(v).split(/[,\s]+/);
    const out = [];
    raw.forEach((x) => {
      const s = String(x === undefined || x === null ? '' : x).trim();
      if (s && out.indexOf(s) < 0) out.push(s);
    });
    return out;
  }

  /* ---------------- 索引（内存，一次建、多次用；不落盘） ---------------- */

  /**
   * **一次建索引，多次复用**（照 `src/relations.js` 的 buildIndexes 先例）。
   * 批量/多次查询的调用方务必把返回值经 `opts.indexes` 传回 —— 否则每次查询都要重跑一遍
   * `stripHtml`（那是检索里唯一的重活）。
   *
   * 三张表：
   *   · `entries`  深度优先的节点条目表（**命中顺序就是它**），每条条目带**预计算的纯文本**
   *   · `byNodeId` 节点 id → entry（O(1) 定位）
   *   · `itemById` 条目 id → `{node, item, path}`（**项目级反查**：§5.1 保证条目 id 全项目唯一，
   *                所以 `get --item`/`read --items` 与"这个 itemId 属于哪个节点"的报错都靠它）
   *
   * **为什么正文维不建词表倒排**（如实说明，别以为漏了）：本模块做的是**子串**检索（`indexOf`），
   * 词表倒排服务不了子串；要用它就得先定义"什么算一个词"（中文还要分词或二元组）——
   * 那是第二套口径，收益不抵复杂度。预计算纯文本已经消掉了唯一的重活。
   */
  function buildIndexes(root) {
    const entries = [];
    const byNodeId = Object.create(null);   // null 原型：防 `__proto__` 这类 id 污染索引
    const itemById = Object.create(null);

    (function dfs(node, depth, path, seq) {
      if (!node || typeof node !== 'object') return;
      const here = path.concat([node.id]);
      const itemized = Array.isArray(node.items);
      const items = [];
      if (itemized) {
        node.items.forEach((item, i) => {
          if (!item || typeof item !== 'object') return;
          const rec = { item: item, text: itemText(item), seq: seq + ':' + i };
          items.push(rec);
          if (item.id !== undefined && item.id !== null && !(item.id in itemById)) {
            itemById[item.id] = { node: node, item: item, path: here };
          }
        });
      }
      const entry = { node: node, depth: depth, path: here, itemized: itemized, items: items, seq: entries.length };
      entries.push(entry);
      byNodeId[node.id] = entry;
      (node.children || []).forEach((c) => dfs(c, depth + 1, here, seq));
    })(root, 0, [], '0');

    return { entries: entries, byNodeId: byNodeId, itemById: itemById };
  }

  /** 项目级按条目 id 定位（`get --item` / `read --items` 用）：找不到返回 null。 */
  function findItem(root, itemId, indexes) {
    if (!itemId) return null;
    const idx = indexes || buildIndexes(root);
    return idx.itemById[itemId] || null;
  }

  /* ---------------- 视图形状（契约 §3.1 / §3.3） ---------------- */

  function nodePathOf(root, nodeId, path) {
    if (Array.isArray(path) && path.length) return path.slice();
    return tree.pathTo(root, nodeId) || [nodeId];
  }

  /**
   * 条目视图（契约 §3.1）：**空值不产生噪音键**（`src`/`tags`/`at`/`by`/`verified`/`supersededBy`/`qa`
   * 缺省即不出现）。`html` 原样带出（保真，便于原地改写）；`type:'qa'` **禁止**出现 `html`
   *（同一事实两处表达），由 `qa` 子对象承载。
   * 键顺序照契约逐字：nodeId,nodeTopic,path,itemId,type,html,src,tags,at,by,verified,supersededBy,qa。
   */
  function itemView(node, item, path) {
    const out = {
      nodeId: node.id,
      nodeTopic: node.topic,
      path: Array.isArray(path) ? path.slice() : [node.id],
      itemId: item.id,
      type: item.type
    };
    if (item.type !== 'qa' && item.html !== undefined) out.html = item.html;
    const src = srcList(item);
    if (src.length) out.src = src;
    if (Array.isArray(item.tags) && item.tags.length) out.tags = item.tags.slice();
    if (item.at) out.at = item.at;
    if (item.by) out.by = item.by;
    if (item.verified && typeof item.verified === 'object') out.verified = item.verified;
    if (item.supersededBy) out.supersededBy = item.supersededBy;
    if (item.type === 'qa' && item.qa && typeof item.qa === 'object') out.qa = item.qa;
    return out;
  }

  /**
   * `get` 的条目**摘要**（契约 §3.3）：`{itemId,type,src,verified:<bool>,at,bytes}` —— **不含正文**。
   * `verified` 是**布尔**（"核过没有"），不是 §1 的三字段对象（整份记录走 `get --item`）。
   * `bytes` 的口径 = 该条目**检索面纯文本**的 UTF-8 字节数（与 snippet/预算同源，见 itemText）。
   */
  function itemSummary(item) {
    const out = { itemId: item.id, type: item.type };
    const src = srcList(item);
    if (src.length) out.src = src;
    out.verified = !!item.verified;
    if (item.at) out.at = item.at;
    out.bytes = utf8Bytes(itemText(item));
    return out;
  }

  /**
   * 条目化节点的 `qa` **视图派生**（契约 §7）：由 items 里 `type:'qa'` 的条目**按条目序**取
   * `item.qa`（形状/字段顺序与 v2 一致）⇒ 老消费者照常可用，且 `read --json` 迁移前后逐字节不变。
   * 返回 `null` 表示"没有 qa 面"（调用方据此不产生噪音键）。
   */
  function qaFromItems(node) {
    if (!node || !Array.isArray(node.items)) return null;
    const out = [];
    node.items.forEach((it) => {
      if (it && it.type === 'qa' && it.qa && typeof it.qa === 'object') out.push(it.qa);
    });
    return out.length ? out : null;
  }

  /* ---------------- 检索（契约 §3.4） ---------------- */

  /**
   * 造一条命中（形状 = 契约 §3.4 逐字）。
   * `id`/`topic` 是 **v2 兼容别名**（老消费者：MCP `search_nodes`、渲染层都读这两个键）。
   * 空值不产生噪音键：`snippet` 取不到就不出现、`src` 为空就不出现。
   * `itemId`/`type` 为 `null` = 这次命中不在条目面上（节点级命中，或未条目化节点）；
   * `itemized` 如实反映"该节点有没有 items"（**注意**：topic-only 口径下条目化节点的
   * itemId 也是 null —— 契约 AC9 就是这么钉的）。
   */
  function hitOf(entry, item, matchIn, extra) {
    const n = entry.node;
    const out = {
      id: n.id,
      topic: n.topic,
      nodeId: n.id,
      nodeTopic: n.topic,
      itemId: item ? item.id : null,
      type: item ? (item.type === undefined ? null : item.type) : null,
      itemized: !!entry.itemized,
      matchIn: matchIn
    };
    const snippet = extra && extra.snippet;
    if (snippet) out.snippet = snippet;
    if (item) {
      const src = srcList(item);
      if (src.length) out.src = src;
    }
    out.verified = !!(item && item.verified);
    out.score = (extra && extra.score) ? extra.score : 1;
    return out;
  }

  /**
   * `--src` 的**子串匹配**（契约 §3.4：「只命中 `src` 含**子串**的条目」）。
   *
   * ⚠️ **这一维的匹配只有这一处实现**：`src/item-src.js` 的 `matchesSrc()` 是它的**薄转发**。
   * 改前是两份同口径实现（那份与 `passItemFilters` 里那行 `list.some(s => s.indexOf(f.src) >= 0)`）
   * ⇒ 第五批收成一处（方向与理由同第四批的 `normalizeSrc`）：本模块是 **UMD 双端**，
   * `src/item-src.js` 是 **Node-only**（要读盘）—— 双端模块依赖 Node-only 模块，浏览器那一侧
   * 会**静默失效**（那边既没有 `MMItemSrc` 可注入、也没有 `root.MMItemSrc` 可传）。
   *
   * ## 契约（**两层分工，别把两层的判据混起来**）
   *   · **空 needle 不是过滤条件 —— 判断"有没有过滤"归过滤层；匹配函数的契约是 needle 非空**。
   *     "这一维到底过滤没过滤"由 `passItemFilters` 开头的 `if (f.src)` 回答（命令层的
   *     `--src` 有没有**出现**同理），判的是"**参数出现没出现**"，**不是**它的真值；
   *   · 所以本函数只回答"命中不命中"，**不回答**"要不要过滤"。`needle` 为空串 / `null` /
   *     `undefined` 属**契约外**输入，这里按"**不命中**"返回 `false` 兜底（与收口前
   *     `matchesSrc` 的读数**逐字一致**）—— 这里的 `false` 意思是"没命中"，
   *     **不是**"没给过滤"：后者只有过滤层能答（把 `false` 读成"有过滤且不通过"是误读）。
   *
   * @param {object|string[]} itemOrSrc 条目（读 `.src`）或 `src` 数组本身
   * @param {string} needle 非空子串（契约要求；空值走上面的兜底）
   */
  function srcMatches(itemOrSrc, needle) {
    if (needle === undefined || needle === null || needle === '') return false;
    const list = Array.isArray(itemOrSrc) ? srcList({ src: itemOrSrc }) : srcList(itemOrSrc);
    const q = String(needle);
    return list.some((s) => s.indexOf(q) >= 0);
  }

  /**
   * 条目级过滤（契约 §3.4 的 `--src`/`--verified`/`--type`/`--since`）。
   *
   * **这四维只有条目有** ⇒ 给了它们就**只返回条目级命中**（未条目化节点、以及"节点级命中"
   * 一律不返回）。契约对 `--since` 明说了这条（"给了它就不返回未条目化的节点命中"），
   * 本实现把同一条规矩扩到另外三个：否则 `--type qa` 会连"没有 type 的节点命中"一起返回，
   * 那是同一类"过滤了却没真的过滤"的坑。
   *
   * **这一层就是"过滤层"**（`srcMatches` 的契约注释里的那两层分工）：四维各自用
   * "**参数有没有给**"判有没有过滤 —— `if (f.type)` / `if (f.verified)` / `if (f.src)` /
   * `if (f.since !== null)`。所以 `src` 为空串 ⇒ **这条过滤不存在**（不是"过滤条件是一个空串"）⇒
   * 跳过这一段、任何条目都通过；**匹配本身**（needle 非空那个前提）一律走 `srcMatches`，
   * 本函数里不许再写一遍子串判定。
   *
   * `--since` 的两个细节：① 比较 `item.at >= since`（ISO → 毫秒）；② **没有 `at` 的条目
   * 不返回** —— `at` 在契约 §1 里是可选字段，而"取不到时间"不能满足"新于某时刻"。
   */
  function passItemFilters(item, f) {
    if (!item) return false;
    if (f.type && item.type !== f.type) return false;
    if (f.verified && !item.verified) return false;
    if (f.src) {
      if (!srcMatches(item, f.src)) return false;
    }
    if (f.since !== null) {
      const t = item.at ? Date.parse(item.at) : NaN;
      if (!Number.isFinite(t) || t < f.since) return false;
    }
    return true;
  }

  /**
   * **热度向量的排序**（热度条第二件）—— 命中顺序**最后一道**重排（全工程唯一一处）。
   *
   * ⚠️ 它是**最后一道**、不是唯一一道：入参 `hits` 已经是**字面匹配**排好的顺序
   * （【W6】`src/palette-rank.js` 的 `rankRows`：模糊分升序、同分保持 DFS+条目序）。
   * 分工写清楚，免得两处打架：字面匹配决定**基线顺序**，热度只在这个基线上做**封顶**的微调。
   *
   * 为什么它在这里、数值却在 `src/heat.js`：
   *   · **数值与口径**（人 / AI / 合并三条上限、名次→档位）只有一处 = `src/heat.js` 的
   *     `SEARCH_RANK` + `searchBoost`（那里把"两条榜"折成一个已封顶的加数 + 它占总分的份额）；
   *   · **排序**只有一处 = 本函数。它只认两个数，**不认识任何热度取值**（所以本模块仍是纯逻辑、
   *     不读盘、不认识项目名 —— 见文件头三条纪律）。
   *
   * 公式（`scale` = 热度项占总分的份额上限，由 `heat.js` 给）：
   *   总分(i) = (1 − scale) × 基础分(i) + 热度项[命中.nodeId]
   *   基础分(i) = (n − i) / n —— i 是**既有顺序**（深度优先 + 条目序）里的位置。
   * 三条性质（判据靠它们）：
   *   ① **零热度 ⇒ 顺序逐字不变**：热度项全 0 时总分随 i 严格递减 ⇒ 排序结果与不排序相同；
   *   ② **热度只是重排，不增删命中**：入参与出参是同一批对象（同一个数组元素），
   *      `hitCount`（=截断前命中总数）与 `hits` 的内容都不受影响；
   *   ③ **确定性**：同分按原位置（`a - b`）—— 不依赖 Array.sort 的稳定性，也不按 id 抢位。
   *
   * @param {Array} hits `searchItems` 收上来的命中（既有顺序）
   * @param {{scale:number, byNode:Map}} [heat] `src/heat.js` 的 `searchBoost()` 产物；
   *        不给 ⇒ 原样返回（既有调用方与 `--topic-only` 等路径行为不变）
   */
  function orderByHeat(hits, heat) {
    const arr = Array.isArray(hits) ? hits : [];
    if (!heat || arr.length < 2) return arr;
    const raw = Number(heat.scale);
    if (!Number.isFinite(raw) || raw <= 0) return arr;
    const scale = Math.min(1, raw);            // 份额 >1 夹到 1（= 顺序全由热度决定，注入证明走这条）
    const byNode = heat.byNode;
    const boost = (h) => {
      if (!byNode || typeof byNode.get !== 'function') return 0;
      const v = byNode.get(h.nodeId);
      return Number.isFinite(v) ? v : 0;
    };
    const n = arr.length;
    const key = (i) => (1 - scale) * ((n - i) / n) + boost(arr[i]);
    const order = arr.map((h, i) => i).sort((a, b) => (key(b) - key(a)) || (a - b));
    return order.map((i) => arr[i]);
  }

  /* ---------------- 【W4】排序信号：每路只出**名次**（融合、权重、预设全在 `src/palette-rank.js`） ----------------
   * 清单出处：`## W4｜混合检索与"权重怎么处理"`。这一段只做两件事：
   *   ① 把**每路自己的名次**算出来（各路口径写在各自函数头，**不许互相借用分数**）；
   *   ② 交给 `paletteRank.fuse`（RRF）合成**一个**顺序 —— 顺序就是那一个函数的结果。
   * ⚠️ 本模块**不写任何权重、预设、`k` 或融合公式**（那些数字与理由只有 `src/palette-rank.js` 一处；
   *   这里连 `k` 都不算，`--explain` 里也是从那一处**现取**再报出来）。
   * ⚠️ **W4 那一层只重排、不增删命中**：每一路都只在**既有候选集内部**定序 ⇒ 命中形状（契约 §3.4 的
   *   12 键）、`hitCount`、`matchIn` 封闭取值表**一个字都不动**。
   * 【W4b】把"非字面命中"也带回来是**召回扩展**（另一件，已落地）：它由 `--recall <路由>` **显式**点名
   *   —— 开了它 `hitCount` 与 `hits` 才会变多（那是它的用途），`matchIn` 多一个封闭取值 `near`；
   *   **不给 `--recall` 时这一段整段不生效**（候选集与从前逐字节相同，见 `searchItems` 里那段实现）。
   */

  /**
   * **图距离**（W4 的 `graph` 路）：以"文本那一路的头名"为心，在 `node.links` 与 `assoc.members`
   * 上做**无向** BFS，返回 `节点id → 跳数`（跳数 = 最短距离，与 `related --depth` 的语义同源）。
   *
   * 五条口径与理由：
   *   · ⭐ **头名自己算 0 跳、并且在名次里**（`hops.get(头名) === 0`）—— 这条是**实测出来**的：
   *     第一版把"距离 0"排除在外，于是"最相关的那个节点"在这一路上**反而没有名次**，
   *     而它的邻居们白得一份贡献 ⇒ 黄金集里"共享内存"那条的头名被自己的邻居挤到第 3 名
   *     （`tests/fixtures/hybrid-golden.json` 第 1 条期望：#1）。**距离 0 是一段真实的名次**，
   *     不是"没有名次"（一个节点的"相关邻居"排在它前面，本来就说不通）。
   *   · **无向**：`related` / `backlinks` 这套"相关知识点"本来就是双向读的（我引用谁 + 谁引用我），
   *     "隔几个人"更与边的方向无关 ⇒ 两向都算。
   *   · **只算本项目内的边**：跨项目节点**不在候选集里**（候选 = 本项目本次命中的那几条），
   *     算了也用不上，而且 nodeId 只在项目内唯一 ⇒ 不过滤会串项目（与 `search-all` 不做跨项目重排
   *     是同一条理由）。`selfProject` 由命令层给：它只回答"这条边是不是本项目的"，
   *     与 `src/relations.js` 的 `selfProject` 同形（那一个参数也是这个用途）。
   *   · **深度有界**：上界取 `src/palette-rank.js` 路由表里那一行的 `bound`（取值与理由都在那里）。
   *   · **拿不到头名 ⇒ 这一路恒空**：如实记 `ranked: 0`（不许假装排过 ✗）。
   *
   * @returns {Map<string, number>} 节点 → 跳数（**含头名自己的 0**）
   */
  function graphHopsFrom(leaderId, root, opts) {
    const hops = new Map();
    const o = opts || {};
    const maxHops = Number(o.maxHops);
    const leader = (leaderId === undefined || leaderId === null) ? '' : String(leaderId);
    if (!leader) return hops;
    hops.set(leader, 0);                        // ⭐ 距离 0：头名自己（见上面第一条口径）
    if (!(maxHops > 0)) return hops;
    const self = (o.selfProject === undefined || o.selfProject === null) ? '' : String(o.selfProject);
    if (!self) return hops;                     // 不知道"本项目叫什么" ⇒ 一条边都不敢认（如实恒空）

    // ---- 邻接表（无向）：node.links 是一条有向边（`project` = 目标项目）；assoc 的一组成员两两相关 ----
    const adj = new Map();
    const link2 = (a, b) => {
      if (!a || !b || a === b) return;
      if (!adj.has(a)) adj.set(a, new Set());
      if (!adj.has(b)) adj.set(b, new Set());
      adj.get(a).add(b);
      adj.get(b).add(a);
    };
    (function walk(n) {
      if (!n) return;
      (n.links || []).forEach((l) => {
        if (l && l.id !== undefined && String(l.project) === self) link2(String(n.id), String(l.id));
      });
      (n.children || []).forEach(walk);
    })(root);
    (Array.isArray(o.assoc) ? o.assoc : []).forEach((a) => {
      const local = ((a && a.members) || [])
        .filter((m) => m && m.id !== undefined && String(m.project) === self)
        .map((m) => String(m.id));
      for (let i = 0; i < local.length; i++) {
        for (let j = i + 1; j < local.length; j++) link2(local[i], local[j]);
      }
    });

    // ---- 逐层 BFS（同层按键序展开 ⇒ 结果与遍历顺序无关，可复现；防环靠 seen）----
    const seen = new Set([leader]);
    let ring = [leader];
    for (let d = 1; d <= maxHops && ring.length; d++) {
      const next = [];
      ring.forEach((id) => {
        const nb = adj.get(id);
        if (!nb) return;
        Array.from(nb).sort().forEach((x) => {
          if (seen.has(x)) return;
          seen.add(x);
          hops.set(x, d);
          next.push(x);
        });
      });
      ring = next;
    }
    return hops;
  }

  /**
   * 【W3-do】**候选生成**（`--recall expand` 那一路的候选来源）：查询与节点**标题**的
   * 最长公共片段 ≥ `minShared` 字的节点，按"片段越长越前、同长按 DFS 序"排序。
   *
   * 为什么它必须存在（这不是"再加一路排序信号"，`W3` 的实测把理由钉死了）：
   * 按 `W4b` 的契约，能接回"非字面命中"的只有 `graph`，而它**从头名出发**
   * （`graphHopsFrom(leaderId, …)`）⇒ **没有字面命中就没有头名、没有邻域** ⇒
   * 18 条真实漏检里 17 条 `hitCount=0`，`--recall graph` 结构性接回 **0/18**（本批复现过）。
   * 所以这一路**不收 `leaderId`** —— 它的输入只有 (关键词, 候选池)。
   *
   * 三条口径（判据靠它们，`tests/search-recall.test.js` 的 M 组钉着）：
   *   · **只看标题**（`entry.node.topic`）：`W3` 实测 `--full` 把 T1 前 10 率从 100% 打到 80%
   *     （`BGP` 1→131，445 条命中大半来自 detail）⇒ 候选生成只在标题这一面做，
   *     免得"多接回来的候选"把"确实该排第一的那条"挤下去；
   *   · **零词表、零模型、零 I/O**：片段谓词是 `paletteRank.longestSharedFragment`（唯一实现），
   *     门槛是路由表那一行的 `minShared`（`paletteRank.EXPAND_MIN_SHARED`）——
   *     本函数不写死任何一个数；
   *   · **纯函数**：同一批 (关键词, 池) 两次调用给出**逐条相同**的 Map（不读时钟、无随机、
   *     不依赖 `Array.prototype.sort` 的稳定性：同长时显式按池内先后）。
   *
   * @param {string} kw 关键词（空 ⇒ 返回空表）
   * @param {Array} pool 候选池（已过标签闸门的 entry；**硬过滤是正交的，这里不重判**）
   * @param {number} minShared 最短公共片段（字；由路由表现取）
   * @returns {Map<string, number>} 节点 id → 公共片段长度，**按名次顺序**插入（Map 保插入序）
   */
  function expandCandidatesOf(kw, pool, minShared) {
    const out = new Map();
    const q = (kw === undefined || kw === null) ? '' : String(kw);
    const floor = Number(minShared);
    if (!q || !(floor > 0)) return out;
    const rows = [];
    (Array.isArray(pool) ? pool : []).forEach((entry, i) => {
      if (!entry || !entry.node) return;
      const id = String(entry.node.id);
      if (out.has(id)) return;                          // 同一个节点只算一次（池里重复不影响名次）
      const shared = paletteRank.longestSharedFragment(q, entry.node.topic);
      if (!(shared >= floor)) return;
      rows.push({ id: id, shared: shared, i: i });
    });
    rows.sort((a, b) => (b.shared - a.shared) || (a.i - b.i));   // 片段长降序，同长按池内先后
    rows.forEach((r) => out.set(r.id, r.shared));
    return out;
  }

  /**
   * 【W3 落地 · 2026-11-05】**语义（词法向量）候选**（`--recall semantic` 那一路的候选来源）：
   * 查询与**节点标题**的 BM25 相关性 Top-N。
   *
   * 为什么它在 `expand` 之外还要存在（用读数说话，见 `.review/20261105-semantic/10-方案与基线.md`）：
   *   · W3 那 18 条"换说法"上，默认档 **0/18**、`--recall expand` **16/18**（但前 10 只有 1 条，
   *     名次中位数 79.5）、本路（BM25）**17/18**（前 10 12 条、中位 3）。
   *   · 两者的差别是门槛：`expand` 要"**连续**公共片段 ≥ 2 字"（解释性最强、候选少、排不上）；
   *     本路是词袋（同义/词序不敏感、候选多、能把对的那条排上来）。
   *   · **不是模型、不是语义**：按字面相近，不按意思（"共享内存 ≈ System V 内存段"它连不上）。
   *     `--explain` 的 `engine: 'lexical'` 就是给读的人看这一格的。
   *
   * 三条口径（判据靠它们，`tests/search-semantic.test.js` 钉着）：
   *   · **只看标题**（与 `expand` 同一条理由：`--full` 会把字面题的前 10 率打下来）；
   *   · **零 I/O**：索引在内存里现建（6.4k 节点标题 ≈ 30ms），不落盘、不缓存 ——
   *     缓存是另一件事（要指纹与失效口径），本批不引入；
   *   · **纯函数**：同一批 (关键词, 池) 两次调用给出逐条相同的 Map（不读时钟、无随机）。
   *
   * @param {string} kw 关键词（空 ⇒ 返回空表）
   * @param {Array} pool 候选池（已过标签闸门的 entry；硬过滤正交，这里不重判）
   * @param {number} topN 取前几名（由路由表的 `topN` 现取，本函数不写死）
   * @returns {Map<string, number>} 节点 id → BM25 分数，**按名次顺序**插入（Map 保插入序）
   */
  function vectorCandidatesOf(kw, pool, topN) {
    const out = new Map();
    const q = (kw === undefined || kw === null) ? '' : String(kw);
    const top = Number(topN);
    if (!q || !(top > 0) || !vectorIndex) return out;
    const docs = [];
    const seen = new Set();
    (Array.isArray(pool) ? pool : []).forEach((entry) => {
      if (!entry || !entry.node) return;
      const id = String(entry.node.id);
      if (seen.has(id)) return;                        // 同一个节点只算一次（池里重复不影响名次）
      seen.add(id);
      docs.push({ id: id, title: entry.node.topic || '', body: '' });
    });
    if (!docs.length) return out;
    const index = vectorIndex.buildIndex(docs);
    vectorIndex.search(index, q, top).forEach((r) => out.set(r.id, r.score));
    return out;
  }

  /**
   * **来源可信度**的档位（W4 的 `trust` 路；**判据只有这一处**）：数越大越先看。
   *   3 = 命中带 `verified`（**已核**：`src/item-model.js` §1 的 `{at,by,how}` 三件套）
   *   2 = 人写的（节点上没有 `origin`）
   *   1 = 导入来的（节点带 `origin` —— `src/schema.js`：origin 目前只有 `kind:'import'` 一种）
   * ⚠️ 这是**排序**用的强弱档，**不是**"可信 / 不可信"的判定（导入的同样可以是对的）：
   *   它只兑现"同等相关时，人核过 / 人写过的先看"这一条启发式，且在 `--explain` 里逐条可见。
   */
  function trustBucket(fact) {
    if (fact && fact.verified) return 3;
    if (fact && fact.imported) return 1;
    return 2;
  }

  /**
   * 按 `key` 升序给一批候选**定名次**（`key` 越小越优；同 `key` 时按**文本那一路的名次**兜底，
   * 再不行按输入序 —— 于是任何一路的"平手"都不会打乱基线方向，也不依赖 sort 的稳定性）。
   * @param {number[]} indexes 参与这一路的候选下标（没进这个数组 = 这一路**没给它名次**）
   * @param {(i:number)=>number} keyOf
   * @param {(i:number)=>number} textRankOf 文本那一路的名次（缺 = 很大）
   */
  function routeOrder(indexes, keyOf, textRankOf) {
    return indexes.slice().sort((a, b) => {
      const ka = keyOf(a);
      const kb = keyOf(b);
      if (ka !== kb) return ka - kb;
      return (textRankOf(a) - textRankOf(b)) || (a - b);
    });
  }

  /**
   * **时效**的取值（W4 的 `time` 路）：只取条目上**现成的那一格** —— `at`；
   * 没有 `at` 的 `qa` 条目回落到 `qa.at`（同一条记录上现成的时间真值）。
   *   · **不派生**（不看变更日志、不加字段）：**`TL`/台账 `W2` 已落地并有意不扩这一路**
   *     —— 节点级的派生时间（变更日志）属于 `timeline` 命令，不进检索排序。三条理由
   *     （两种"时效"口径会在同一个结果里并存 / "时间未知"会被排序吞掉 / 会改动既有 `--mode`
   *     读数与黄金集）写在 `.review/20261020-W2-recency/00-定题.md` §3.3，别在这里再抄一份。
   *   · 取不到时间 ⇒ 返回 `null` = **"没有时间信息"**（不是"时间 = 0"）⇒ 这一条**不参与**这一路，
   *     `--explain` 里如实体现（"时间未知"这件事看得见，不是被静默排到末尾 ✗）。
   */
  function itemTimeOf(item) {
    if (!item) return null;
    const cands = [item.at, item.qa && item.qa.at];
    for (let i = 0; i < cands.length; i++) {
      const t = cands[i] ? Date.parse(cands[i]) : NaN;
      if (Number.isFinite(t)) return t;
    }
    return null;
  }

  /** 【W4】一条命中的排序信号原料（图 / 可信度 / 时效三路各取一格；**取值只有这一处**） */
  function factOf(node, item) {
    return {
      nodeId: (node && node.id !== undefined) ? String(node.id) : '',
      verified: !!(item && item.verified),
      imported: !!(node && node.origin),
      time: itemTimeOf(item)
    };
  }

  /** 卡预算：先按 `--limit` 截，再按 `--max-bytes` 逐条回退（**不许静默少给**：截了就给 truncated） */
  function applyBudget(hits, limit, maxBytes) {
    let out = (limit > 0 && hits.length > limit) ? hits.slice(0, limit) : hits.slice();
    let truncated = out.length < hits.length;
    let bytes = utf8Bytes(JSON.stringify(out));
    while (out.length && bytes > maxBytes) {
      out = out.slice(0, out.length - 1);
      truncated = true;
      bytes = utf8Bytes(JSON.stringify(out));
    }
    return { hits: out, truncated: truncated, bytes: bytes };
  }

  /**
   * **卡预算 + 组预算报告**（唯一实现处）：`searchItems` 与 `search-all` 都走它。
   *
   * 为什么把它单列并导出：跨项目检索（`search-all`）要在**合并后的整批命中**上卡同一套预算 ——
   * 若命令层自己再拼一个 `budget` 对象，那"截断时给续取方式"这条口径就有两份会漂的副本 ✗
   * （本工程的老病：同一份清单多副本）。数字仍是 `applyBudget` 算的那一份，这里只补 token 估算与 resume。
   *
   * @returns {hits, truncated, budget:{bytes,estTokens,limit,maxBytes,resume?}}（`resume` 只在截断时出现）
   */
  function budgeted(hits, limit, maxBytes) {
    const arr = Array.isArray(hits) ? hits : [];
    const b = applyBudget(arr, limit, maxBytes);
    const budget = { bytes: b.bytes, estTokens: estTokens(b.bytes), limit: limit, maxBytes: maxBytes };
    if (b.truncated) budget.resume = RESUME_ADVICE;     // 只增字段：截断时才出现
    return { hits: b.hits, truncated: b.truncated, budget: budget };
  }

  /**
   * 【W1】`search-all` 的**扫描闸门**（唯一实现处）：把"扫到现在"的读数交进来 ⇒ 放行 / 拦下。
   *
   * 三条性质（`tests/search-all.test.js` 靠它们判，别改口径）：
   *   ① 两条上限**各自独立**判：命中越限与耗时越限是两种失败，`code` 分别是 `scan-hits` / `scan-time`
   *      （调用方据此分辨"改关键词"还是"改范围/换时间"）；
   *   ② 边界口径是 `>` 不是 `>=`：**等于上限放行**、**大于上限**才拦（"上限"= 允许的最大值）；
   *   ③ 报文三件套：**读数**（命中 / 项目 / 毫秒）+ 越过的是**哪一条**（含上限值）+ **出路**
   *      （`--scope` 收窄项目 / `--tag`、更长关键词 收窄命中）—— 只说"超限了"等于没说（F1 响亮）。
   *
   * ⚠️ 本函数**不读时钟**（本模块三条纪律之一）：`elapsedMs` 由命令层读 `Date.now()` 算好送进来
   * —— 纯函数 ⇒ 越限判定可被单测直接钉，不必靠"跑得够慢"。
   *
   * @param {{hits?:number, projects?:number, elapsedMs?:number, project?:string}} reading
   * @returns {{ok:true, hits, projects, elapsedMs}} 或 {ok:false, code:'scan-hits'|'scan-time', message, …读数}
   */
  function scanGate(reading) {
    const o = reading || {};
    const hits = Number(o.hits) || 0;
    const projects = Number(o.projects) || 0;
    const ms = Number(o.elapsedMs) || 0;
    const out = { hits: hits, projects: projects, elapsedMs: ms };
    const at = projects
      ? '（扫到第 ' + projects + ' 个项目' + (o.project ? '「' + o.project + '」' : '') + '时）'
      : '';
    const ways = '出路三条（任选）：① `--scope 项目名,项目名` 只扫某几个项目；'
      + '② `--tag` 或**更长**的关键词（越长命中越少）；③ 逐个项目 `search` 分开取。';
    if (hits > SCAN_MAX_HITS) {
      return Object.assign({ ok: false, code: 'scan-hits',
        message: '跨项目检索被**上限**拦下：命中 ' + hits + ' 条 > 上限 ' + SCAN_MAX_HITS + ' 条' + at
          + '。这不是截断 —— 本次**一条都不返回**（少给一部分会让"库里关于它的全部"变成假话）。' + ways }, out);
    }
    if (ms > SCAN_MAX_MS) {
      return Object.assign({ ok: false, code: 'scan-time',
        message: '跨项目检索被**上限**拦下：已扫 ' + ms + ' ms > 上限 ' + SCAN_MAX_MS + ' ms' + at
          + '。这不是截断 —— 本次**一条都不返回**。' + ways
          + '④ 若库本来就大，请把"全库扫一遍"改成按项目的 `search`（单项目有它自己的预算口径）。' }, out);
    }
    return Object.assign({ ok: true }, out);
  }

  /**
   * 检索条目（契约 §3.4）。**默认口径 = 搜条目**（节点 topic ∪ 条目正文）；
   * `topicOnly:true` 退回 v2（只搜标题）。
   *
   * 【W6】**命中与顺序**：命中 = 关键词是命中面的**非连续子序列**（大小写不敏感），
   * 顺序 = 那份模糊打分升序、同分保持 DFS+条目序 —— 判定与定序都在
   * `src/palette-rank.js`（命令面板同一份实现，判据"同一查询在 UI 与 CLI 一致顺序"）。
   * 纯 `--tag`（无关键词）**不排序**（没有可打分的东西）。热度在**那之后**才重排（封顶）。
   *
   * @param root 树根（`data.data`）
   * @param opts {
   *   keyword, tag, full, topicOnly,
   *   src, verified, type, since,        // 条目级过滤（见 passItemFilters）
   *   limit, maxBytes,                   // 缺省值有界（常量在上方）；**合法性由调用方挡**（core.intOption）
   *   heat,                              // 热度向量：{scale, byNode} —— 由 src/heat.js 的 searchBoost 造
   *                                      // （本模块不认识"热度"的任何数值；不给 ⇒ 顺序 = 模糊分序）
   *   indexes,                           // buildIndexes(root) 的结果（多次查询务必传）
   *   mode, weights,                     // 【W4】混合检索：预设名 / 权重名单（**原样**交给
   *                                      // `paletteRank.hybridSpecOf` 解析 —— 解析、权重表、RRF 都在那一处；
   *                                      // 两个都不给 ⇒ 不启用 ⇒ 顺序与从前逐字相同）
   *   explain,                           // 【W4】要"每路贡献"的读数（不影响排序，只多返回一个 `explain`）
   *   recall,                            // 【W4b】**扩召回**：能扩召回的路由名单（`--recall` 的原文，
   *                                      // **原样**交给同一个 `hybridSpecOf` 解析）。不给 ⇒ 不扩召回
   *                                      // ⇒ 候选集与从前逐字节相同；给了 ⇒ 头名有界邻域里"还没进
   *                                      // 候选集"的节点也进结果（`matchIn` = 路由表那一行的 `recallHit`）。
   *                                      // ⚠️ 它必须与 `mode` / `weights` 同给（理由见 `hybridSpecOf`）
   *   selfProject, assoc                 // 【W4】图距离这一路要的两样数据：本项目名（只用于判"这条边
   *                                      // 是不是本项目的"）与项目文件里的 `assoc` 集合（`data.assoc`）。
   *                                      // 不给 ⇒ 图距离那一路恒空（如实记 ranked:0，不假装排过）
   * }
   * @returns {ok, message?, mode, hits, hitCount, truncated, budget, explain?}
   *   · `hitCount` = **截断前的命中总数**（"全量命中数"）；`hits.length` 才是本次返回数
   *     （⚠️ 扩召回**真的会**让它变大 —— 那是它的用途；不开 `--recall` 时与从前同一个数）
   *   · `budget` = `{bytes, estTokens, limit, maxBytes}`，截断时另加 `resume`（续取方式）
   *   · `explain`（只在 `opts.explain` 时出现）= `{enabled, mode, k, weights, recall, routes[], hits[]}`：
   *     `routes` 逐路给 `{id,label,source,installed,weight,ranked,note}`，`recall` 给
   *     `{on, asked[], routes:[{id,hitValue,bound,asked,added,note}]}`（扩召回那一路的读数，见
   *     `recallReport`），`hits` 与**返回的** `hits` 逐条同长同序、每项
   *     `{nodeId,itemId,total,parts:[{route,rank,weight,add}]}` ——
   *     ⚠️ 它**不是**命中对象上的键（契约 §3.4 的 12 键一个字不动）。
   *   · `ok:false` 时 `hits` 为空数组，`message` 是**完整可打印**的报错（命令层只需 `ctx.error(r.message)`）
   */
  function searchItems(root, opts) {
    const o = opts || {};
    const mode = o.topicOnly ? 'topic-only' : 'items';
    const kw = (o.keyword === undefined || o.keyword === null) ? '' : String(o.keyword);
    const tag = (o.tag === undefined || o.tag === null) ? '' : String(o.tag);
    const full = !!o.full;
    /* 【tmw88rg1z】`literal`：命中必须是关键词**字面连续**出现（大小写不敏感），而不是"非连续子序列"。
     * 谁用：中文长问句的汉字窗口兜底（唯一实现在 `src/recall-window.js`）—— 窗口是从用户原话里
     * 切出来的**词**，词必须真在正文里连着出现；引擎默认的模糊谓词会让「里讲拥塞控制的是」这类
     * 8 字窗口"散落命中"（每个字都在正文里出现过，但根本不是那个词）⇒ 那就是硬凑。
     * 默认关（不给时输出与从前逐字节相同）；与扩召回**互斥**（救援只吃字面，见下面 recall 那行）。 */
    const literal = !!o.literal;
    const kwLower = String(o.keyword === undefined || o.keyword === null ? '' : o.keyword).toLowerCase();
    const litOk = (text) => !literal || String(text === undefined || text === null ? '' : text).toLowerCase().indexOf(kwLower) >= 0;

    const fail = (code, message) => ({ ok: false, code: code, message: message, mode: mode,
      hits: [], hitCount: 0, truncated: false, budget: null });

    // 参数闸门（不静默退化：写错的过滤条件必须当天红，而不是变成"0 命中"）
    const vf = parseFlag(o.verified);
    if (!vf.ok) return fail('bad-option', '--verified ' + vf.reason);
    const tf = parseType(o.type);
    if (!tf.ok) return fail('bad-option', '--type ' + tf.reason);
    /* `--now` 与 `--since` 在这里**同一道闸**（时间线的界是这两条的产物，缺一条就判不出界）：
     * `--now` 先解成毫秒，`--since` 再拿它当相对时长的基点。两条都在碰任何东西之前判，
     * 报文各自点名缺什么 / 该改哪个标志。⚠️ 本模块**不读时钟**：`o.now` 是调用方给的**输入**。 */
    const nf = parseNow(o.now);
    if (!nf.ok) return fail('bad-option', nf.reason);
    const sf = parseSince(o.since, nf.value);
    if (!sf.ok) return fail('bad-option', '--since ' + sf.reason);
    /* 【W4】混合检索的**参数闸门也在这一处**（与上面三条同一条纪律）：`--mode` / `--weights`
     * 写错了就在碰任何东西之前红，而且报文来自唯一那一份解析（命令层不复制一份条件表）。
     * 【W4b】`--recall` 走的是同一个闸门（同一个 `hybridSpecOf`）：取值合法性、以及"它必须与
     * `--mode` / `--weights` 同给"这条口径的报文，都只有 `src/palette-rank.js` 一份。 */
    const hs = paletteRank.hybridSpecOf({ mode: o.mode, weights: o.weights, recall: o.recall });
    if (!hs.ok) return fail('bad-option', hs.message);
    const hybrid = hs.spec;
    /** 【W4b】扩召回的生效配置（`{on, routes}`；不给 `--recall` ⇒ `on:false` ⇒ 下面整段不生效）
     *  【tmw88rg1z】`literal` 档**强制关掉它**：窗口救援要的是"正文里真有这个词"，而扩召回是按
     *  片段/邻域**猜**出来的候选 —— 两件事混在一起就分不清"接回来的"和"真有的"了。 */
    const recall = literal ? { on: false, routes: [] } : (hybrid.recall || { on: false, routes: [] });
    if (!kw && !tag) return fail('no-criteria', '缺少关键词（或用 --tag 按标签搜索）');

    // 条目级过滤 × topic-only：**两种口径不混**（同 `read --items` × `--brief` 的纪律）
    const itemOnly = [];
    if (o.src) itemOnly.push('--src');
    if (vf.value) itemOnly.push('--verified');
    if (tf.value) itemOnly.push('--type');
    if (sf.value !== null) itemOnly.push('--since');
    if (mode === 'topic-only' && itemOnly.length) {
      return fail('mode-clash', '--topic-only 与 ' + itemOnly.join(' / ') + ' 不能同给：'
        + '这几个是**条目级**过滤，而 --topic-only 是回到 v2 的"只搜标题"口径（没有条目面）。'
        + '去掉 --topic-only，或去掉它们。');
    }

    const f = { src: o.src ? String(o.src) : '', verified: vf.value, type: tf.value, since: sf.value };
    const onlyItems = !!(f.src || f.verified || f.type || f.since !== null);
    const limit = (typeof o.limit === 'number' && o.limit > 0) ? o.limit : DEFAULT_LIMIT;
    const maxBytes = (typeof o.maxBytes === 'number' && o.maxBytes > 0) ? o.maxBytes : DEFAULT_MAX_BYTES;

    const idx = o.indexes || buildIndexes(root);
    const raw = [];
    /* 【W6】与命中**逐条平行**的"命中面原文"：定序时拿它重算分数（`rankRows` 自己算，
     * 本模块不写第二遍打分）。为什么不把这段文本挂到命中对象上：命中形状是**冻结契约**
     * （契约 §3.4，`tests/item-index.test.js` 与集成断言都逐键数过 —— 恰好 12 个键），
     * 挂上去就是加键；挂成不可枚举属性又是"看不见的字段"，比平行数组更难查。
     * ⚠️ 两个数组**必须同时 push** ⇒ 统一走下面的 `addHit`（手写 `raw.push` 会漏掉同步）。 */
    const faceTexts = [];
    /* 【W4】与命中**逐条平行**的"排序信号原料"：落在哪个节点、带不带 `verified`、是不是导入来的
     * （`origin`）、有没有时间真值 —— 三路各取自己需要的那一格（见 `factOf`）。
     * 与 `faceTexts` 同一条纪律：**必须同时 push**，所以也走 `addHit`。 */
    const facts = [];
    /* 【W4b】扩召回的**候选池**（只有显式给了 `--recall` 时才被读）：只收**已经过了标签闸门**的 entry
     * —— 硬过滤（`--tag` 与关键词是 AND）是正交的，扩召回**不许**绕过它；而"过没过"这件事只判一次
     * （就在下面主循环那道闸门处，判过了才 push 进来），免得同一个谓词在文件里写两遍慢慢漂。 */
    const recallPool = [];
    const addHit = (hit, faceText, fact) => { raw.push(hit); faceTexts.push(faceText); facts.push(fact); };

    idx.entries.forEach((entry) => {
      const n = entry.node;
      if (!n) return;
      const nodeTag = tag ? hasTag(n.tags, tag) : false;
      const anyItemTag = tag ? entry.items.some((rec) => hasTag(rec.item.tags, tag)) : false;

      // ---------------- 纯标签检索（无关键词） ----------------
      if (!kw) {
        if (!tag) return;
        if (entry.itemized) {
          entry.items.forEach((rec) => {
            const itemTag = hasTag(rec.item.tags, tag);
            if (!itemTag && !nodeTag) return;
            if (!passItemFilters(rec.item, f)) return;
            addHit(hitOf(entry, rec.item, itemTag ? 'item-tag' : 'node-tag',
              { snippet: clip(rec.text, -1), score: 1 }), rec.text, factOf(n, rec.item));
          });
          return;
        }
        // 未条目化节点：节点级标签命中，报 v2 的 `tag`（`tests/query.test.js` 钉着这个字面量）
        if (!nodeTag) return;
        if (onlyItems) return;
        addHit(hitOf(entry, null, 'tag', {}), '', factOf(n, null));
        return;
      }

      // ---------------- 关键词检索 ----------------
      // `--tag` 与关键词是 **AND**（v2 口径：两者都要满足）
      if (tag && !nodeTag && !anyItemTag) return;
      /* 【W4b】过了这道闸门 ⇒ 也允许被扩召回带回来（**同一道硬过滤只判一次**，见 `recallPool`）。
       * 注意：这里只决定"有没有资格进候选池"，**入池 ≠ 进结果** —— 进结果还要看它是否真在
       * 头名的有界邻域里（那一步在下面的扩召回段，条件只有"跳数 ≤ 路由表那一行的 `bound`"）。 */
      recallPool.push(entry);

      /* 【W6】命中判定 = 非连续子序列（`faceMatch` ⇒ `src/palette-rank.js` 的 `fuzzyMatch`）。
       * 改前这里是 `n.topic.indexOf(kw) >= 0` 一类**字面子串**判定 —— 于是"tcp"在 CLI 能命中
       * "T 类 C 协议 P"，而"tp"（跳过 c）在面板能命中、在 CLI 不能。现在两边同一个谓词。
       * `m.start` 是命中首字符位置：snippet 窗口照它取（**不**再另算一次 indexOf ——
       * 那样"命中在哪"与"窗口开在哪"就会有两套口径）。 */
      const mTopic = faceMatch(kw, n.topic);
      const detailText = full ? convert.stripHtml(n.detail) : '';
      const mDetail = (full && (mode === 'topic-only' || !entry.itemized)) ? faceMatch(kw, detailText) : null;
      const captionHit = full ? firstCaption(n, kw) : null;
      const tagHitText = full ? firstTag(n.tags, kw) : null;
      const linkHit = full ? firstLinkCaption(n, kw) : null;

      // 节点级面，按优先级取**最强的那一个**（v2 是逗号连成一串；现在是封闭取值表的单值）：
      // topic > item/detail > caption > tag|node-tag > link
      const faces = [];
      if (mTopic) faces.push({ m: 'topic', text: n.topic, start: mTopic.start });
      // 正文面（v2 的 `--full` 面，**不能丢**：`tests/query.test.js` 钉着它）：
      //   · topic-only ⇒ v2 逐字口径，所有节点的 detail 都搜（条目化节点的 detail 是派生缓存，
      //     在 v2 里它就是那个 detail）；
      //   · 默认口径（items）⇒ **只对未条目化节点**搜 detail。条目化节点的正文由"条目面"承载，
      //     再搜一遍派生 detail 会让同一段文字既出条目命中又出节点命中（重复命中）。
      // 命中仍报 v2 的 `detail`（matchIn 取值表里的兼容值，契约 §3.4 的封闭表含它）。
      if (mDetail) faces.push({ m: 'detail', text: detailText, start: mDetail.start });
      if (captionHit !== null) faces.push({ m: 'caption', text: captionHit.text, start: captionHit.start });
      if (tagHitText !== null) {
        faces.push({ m: (mode === 'items' && entry.itemized) ? 'node-tag' : 'tag',
          text: tagHitText.text, start: tagHitText.start });
      }
      if (linkHit !== null) faces.push({ m: 'link', text: linkHit.text, start: linkHit.start });

      // 节点级命中：条目级过滤给了就不返回（那几维只描述条目）
      /* 【tmw88rg1z】`literal` 档：先按"字面连续"筛掉那些只是**散落**命中的面（子序列谓词太松），
       * 再从剩下的面里取优先级最高的那个 —— 语义与不筛时逐字相同（筛掉的本来就不是这个词）。 */
      const litFaces = literal ? faces.filter((x) => litOk(x.text)) : faces;
      if (!onlyItems && litFaces.length) {
        const face = litFaces[0];
        addHit(hitOf(entry, null, face.m, {
          snippet: clip(face.text, face.start),
          // `score` 的口径**没变**（契约 §3.4 的示例就是"出现次数"，`>= 1`）：模糊命中取不到子串
          // 出现次数，`countOccurrences` 会回落成 1 —— 它不是排序键（排序键是上面那份打分）
          score: countOccurrences(face.text, kw)
        }), face.text, factOf(n, null));
      }

      // 条目面（**只有默认口径才有**：--topic-only 是"回到 v2 的只搜标题"）
      if (mode === 'items') {
        entry.items.forEach((rec) => {
          const m = faceMatch(kw, rec.text);
          if (!m) return;
          if (!litOk(rec.text)) return;                 // 【tmw88rg1z】窗口救援：条目正文里必须字面连着有
          if (tag && !hasTag(rec.item.tags, tag) && !nodeTag) return;
          if (!passItemFilters(rec.item, f)) return;
          addHit(hitOf(entry, rec.item, 'item',
            { snippet: clip(rec.text, m.start), score: countOccurrences(rec.text, kw) }), rec.text, factOf(n, rec.item));
        });
      }
    });

    /* ---- 【W6】定序：**唯一实现** = `src/palette-rank.js` 的 `rankRows`（命令面板吃的就是它）----
     * 排的是"字面匹配"这一路：分数升序、同分保持上面那段扫出来的顺序（DFS + 条目序）。
     * 判据"同一查询在 UI 与 CLI 得到一致顺序"就靠这一行与 `rankPalette` 里那一行是同一个函数。
     * · 空关键词（纯 `--tag` 检索）⇒ **不排**：没有可打分的东西，就不假装排过（顺序照旧）。
     * · 排名在**热度之前**：热度（H1）是**最后一道**重排、且封顶，它把这里的顺序当作基线 ——
     *   于是 `--no-heat` / 本机没有热度日志时，CLI 顺序与命令面板**逐条相同**。 */
    const ranked = kw ? paletteRank.rankRows(raw, kw, (h, i) => faceTexts[i]) : raw;

    /* ---- 【W4】多路融合（**融合只在 `src/palette-rank.js` 一处**；这里只把每路的名次算出来）----
     * 顺序：**文本那一路先定基线**（它同时是候选集的定义，见文件头）⇒ 其余各路在这一批候选内部
     * 各自出名次 ⇒ `fuse()`（RRF）合成一个顺序 ⇒ 最后才轮到热度（H1，封顶、只重排）。
     * ⚠️ `--mode` / `--weights` **都不给 ⇒ 这里整段不生效**（`hybrid.enabled === false`）⇒
     *   `ordered` 与从前逐字相同（W6 判据② 与 H1 的判据都不受影响）。 */
    const idxOfHit = new Map();                     // 命中对象 → 下标（同一条命中是**不同**的对象）
    raw.forEach((h, i) => idxOfHit.set(h, i));
    const textOrder = kw ? ranked.map((h) => idxOfHit.get(h)) : [];
    const textRank = new Map();
    textOrder.forEach((i, k) => { if (!textRank.has(i)) textRank.set(i, k + 1); });
    const textRankOf = (i) => (textRank.has(i) ? textRank.get(i) : Number.MAX_SAFE_INTEGER);

    /* 【W4b】头名 = 文本那一路的第 1 名（无关键词 ⇒ 没有头名）。扩召回与"图距离"这一路**共用**它。 */
    const leaderId = (kw && textOrder.length) ? facts[textOrder[0]].nodeId : '';
    /**
     * 【W4b】某一路的**跳数表**（每次 BFS 只算一遍、被复用）：扩召回与"图距离"这一路问的是
     * 同一个问题（"头名的有界邻域里有哪些节点、各几跳"）⇒ **同一个函数、同一张表**（`graphHopsFrom`），
     * 上界也从该路由那一行的 `bound` 现取。两处各算一遍必然出现"排得上名次却进不了候选集"。
     */
    const hopCache = new Map();
    const hopsOf = (rid) => {
      if (hopCache.has(rid)) return hopCache.get(rid);
      const row = paletteRank.ROUTES.filter((r) => r.id === rid)[0];
      const map = (leaderId && row)
        ? graphHopsFrom(leaderId, root, { selfProject: o.selfProject, assoc: o.assoc, maxHops: row.bound })
        : new Map();
      hopCache.set(rid, map);
      return map;
    };

    /* ---------------- 【W4b】扩召回：把"名次表里本来就有、只是从前没有候选位"的节点接回来 ----------------
     * 清单出处：`## W4｜混合检索与"权重怎么处理"`（本件是它被裁出去的另一半）。**显式档**：
     * 不给 `--recall` 时这里整段不执行 ⇒ 候选集、`hitCount`、`matchIn` 取值集合与从前逐字节相同
     * （与 W4 的"不给 --mode / --weights 就不启用"同一条纪律；理由见 `docs/EXTENSIONS.md` §1.2）。
     *
     * ⭐ **一处实现**（本工程铁律 1）——这一段**没有**任何自己的打分 / 排序 / 命中构造：
     *   · 候选从哪来 = `graphHopsFrom`（与"图距离"那一路**同一个函数、同一张表、同一个上界**）；
     *   · 命中对象 = `hitOf`（与字面命中**同一个构造**；只把 `matchIn` 换成路由表那一行声明的
     *     `recallHit`）—— 所以命中形状仍是契约 §3.4 的那 12 个键（**开的是取值表，不是加键**）；
     *   · 命中面原文 = 空串 ⇒ `rankRows`（上面那一行）本来就会把它从"文本那一路"里丢掉，
     *     **不需要**另写一套"这不是字面命中"的判定；它只由扩召回那一路给名次；
     *   · 顺序 = 下面 `paletteRank.fuse`（**原样**处理新候选），权重 / `k` 仍只有那一处；
     *   · 硬过滤照旧 = 标签闸门（`recallPool` 只收过了闸门的 entry）+ 条目级过滤
     *     （给了 `--src/--verified/--type/--since` 就只允许条目命中 ⇒ 扩召回不参与）。
     *
     * 三条如实登记的性质（判据靠它们，`tests/search-recall.test.js` 钉着）：
     *   ① **默认档一个字节都不变**（没给 `--recall`）；
     *   ② **真的扩召回**：`hitCount` 与 `hits` 都会变多，新命中的 `matchIn` = 那一行的 `recallHit`
     *      （扩召回**不是**"重排"：它改变"哪些节点算命中"）；
     *   ③ **上界就是路由表那一行的 `bound`**：`bound` 跳之外的不接（"三跳起关系只剩同在一个库里"）。
     * 为什么"没接回来"必须逐路说明（`recallNote`）：空结果有两种（本项目没有那份数据 / 这一批确实
     * 不需要扩）—— 不说清，读的人会把它误读成"扩召回没生效"。 */
    const recallAdded = {};                        // routeId → 接回来的节点 id（**进候选集的顺序**）
    const recallNote = {};                         // routeId → "一条都没接回来"的原因（读数逐路点名用）
    /* 【W3-do】逐路接回来的命中在 `raw` 里的下标（**按那一路自己的名次顺序**）。
     * 用途只有一个：给"候选生成"那一路一份 `orderings` —— 它只给自己生成的那批候选定名次，
     * **不给字面命中定序**（`W3` 的诊断：缺的是候选集，不是重排器；重排器修不了任何一条漏检）。 */
    const recallOrder = {};
    if (recall.on) {
      const haveNode = new Set();
      raw.forEach((h) => { if (h.nodeId !== undefined && h.nodeId !== null) haveNode.add(String(h.nodeId)); });
      /* 节点 id → 池里的 entry（"按名次顺序遍历"要用它；池内顺序本身是 DFS 序） */
      const poolById = new Map();
      recallPool.forEach((entry) => { if (entry && entry.node) poolById.set(String(entry.node.id), entry); });
      recall.routes.forEach((rid) => {
        const row = paletteRank.ROUTES.filter((r) => r.id === rid)[0];
        const hitValue = row ? row.recallHit : '';
        if (!hitValue) {                           // 表说它能扩召回、却没声明取值 ⇒ 不静默跳过
          recallNote[rid] = '这一路在路由表里标了能扩召回，却没有声明 `recallHit` 取值 ⇒ 不接回任何东西';
          return;
        }
        if (onlyItems) {
          recallNote[rid] = '条目级过滤给了（' + itemOnly.join(' / ') + '）⇒ 候选集只允许条目命中，扩召回不参与';
          return;
        }
        if (!kw) { recallNote[rid] = '没有关键词（纯 --tag 检索）⇒ 没有头名可扩'; return; }
        /* 【W3-do】候选来源**由路由表声明**（`recallSource`），本模块只做分派 —— 认不出就响亮记一条
         * （不静默跳过：读的人必须能看见"这一路这次为什么一条都没接回"）。 */
        const source = row ? row.recallSource : '';
        let map;
        let order = null;                          // null = 沿用池内顺序（graph 与 W4b 逐条相同）
        if (source === 'expand') {
          const floor = Number(row.minShared);
          if (!(floor > 0)) {                      // 声明了片段候选、却没给门槛 ⇒ 不猜一个默认值
            recallNote[rid] = '这一路的候选来源是「片段」，却没有在路由表里声明 `minShared` 门槛 ⇒ 一条都不接回';
            return;
          }
          map = expandCandidatesOf(kw, recallPool, floor);
          order = Array.from(map.keys());          // Map 保插入序 = 这一路自己的名次（片段长降序）
        } else if (source === 'graph') {
          if (!leaderId) { recallNote[rid] = '本批没有字面命中（没有头名）⇒ 这一路无从扩起'; return; }
          map = hopsOf(rid);
        } else if (source === 'vector') {
          /* 【W3 落地】候选来源 = 标题的 BM25 相关性（见 `vectorCandidatesOf`）。
           * `order` 用 Map 的插入序 = 这一路自己的名次（分数降序、同分按池内先后）。 */
          const top = Number(row.topN);
          if (!(top > 0)) { recallNote[rid] = '这一路的候选来源是「向量」，却没有在路由表里声明 `topN` 门槛 ⇒ 一条都不接回'; return; }
          map = vectorCandidatesOf(kw, recallPool, top);
          order = Array.from(map.keys());
        } else {
          recallNote[rid] = '这一路在路由表里声明的候选来源 `' + (source || '（空）')
            + '` 本模块不认识 ⇒ 一条都不接回（认得的只有 graph / expand / vector）';
          return;
        }
        const seq = order ? order.map((id) => poolById.get(id)) : recallPool;
        const added = [];
        const indexes = [];
        seq.forEach((entry) => {
          if (!entry || !entry.node) return;
          const nodeId = String(entry.node.id);
          if (!map.has(nodeId) || haveNode.has(nodeId)) return;   // 不在候选集里 / 已经在命中里
          haveNode.add(nodeId);                                   // 同一节点只接一次（跨路去重）
          addHit(hitOf(entry, null, hitValue, {}), '', factOf(entry.node, null));
          added.push(nodeId);
          indexes.push(raw.length - 1);
        });
        recallAdded[rid] = added;
        recallOrder[rid] = indexes;
        if (!added.length) {
          if (source === 'expand') {
            recallNote[rid] = '没有任何节点的**标题**与关键词有 ≥ ' + Number(row.minShared)
              + ' 字的公共片段（或它们都已经在命中里）';
          } else if (source === 'vector') {
            recallNote[rid] = '没有任何节点的**标题**与关键词共享词元（bigram；或它们都已经在命中里）';
          } else {
            recallNote[rid] = (map.size <= 1)
              ? '头名在 links / assoc 上没有可用的本项目邻居（或本项目没给 selfProject ⇒ 一条边都不敢认）'
              : '头名的有界邻居**都已经在命中里**（这一批不需要扩召回）';
          }
        }
      });
      /* ⚠️ `idxOfHit` 是在扩召回**之前**建好的（文本名次要用它），新候选得补进去 ——
       * 补法就是"再过一遍 `raw`"（已有的原值不动、新键补上），别手写第二个映射。 */
      raw.forEach((h, i) => { if (!idxOfHit.has(h)) idxOfHit.set(h, i); });
    }

    let fused = null;
    if (hybrid.enabled && raw.length) {
      const allIdx = raw.map((h, i) => i);
      const orderings = {};
      /* 【W3-do】**生成候选的分数只来自"它凭什么是候选"的那一份证据**：`expand` 接回来的候选
       * 只有 `expand` 那一路给它名次，**不进** graph / trust / time 三路。
       *
       * 为什么它必须这样（判据是"结构上不可能"，不是"实测更好看"）：三路都按全量下标定名次 ⇒
       * 一条只靠 2 字片段进来的候选会同时拿到"已核（trust 第 1）""时间新（time 第 1）"
       * "是头名邻居（graph 第 1）"三份贡献 —— 而这三份**都与"这条查询问的是什么"无关**，
       * 凑起来就能压过真命中。本批的评价集实测**没有**出现这种凑分（T1 名次排除前后逐条相同），
       * 所以这条规则**不是**为了修某个已发生的坏读数，而是把那一类坏读数变成不可能。
       * ⚠️ `--recall graph` 的 `near` 候选**不在**这条规则里（它的证据本来就是图邻域，且 W4b 的
       * 黄金集钉着它现在的顺序 —— 本批一个字都不动它）。不对称是**证据来源不同**，记在契约 §3.4。
       * ⚠️ T1 在 `search-all` 里的"跨项目前 10"下移**与这条规则无关**（它在排除前后一样）——
       * 原因是 `search-all` 不做跨项目重排（见 `.review/20261020-W3-semantic-do/20-验收.md` §3）。 */
      const generated = new Set((recallOrder.expand || []).concat(recallOrder.semantic || []));
      const literalIdx = allIdx.filter((i) => !generated.has(i));
      if (kw) orderings.text = textOrder;           // 纯 --tag：没有可打分的东西 ⇒ 这一路不给名次
      /* 图距离：以**文本那一路的头名**为心（无关键词 ⇒ 没有心 ⇒ 这一路恒空，如实记 ranked:0）。
       * 深度上界从路由表现取（`bound`），本模块不写这个数字。
       * 【W4b】这张表就是扩召回用的那一张（`hopsOf` 缓存）—— 两处不可能算出两个答案。 */
      const hops = hopsOf('graph');
      orderings.graph = routeOrder(literalIdx.filter((i) => hops.has(facts[i].nodeId)),
        (i) => hops.get(facts[i].nodeId), textRankOf);
      /* 【W3-do】候选生成那一档：**只给它自己接回来的那批候选**定名次（片段长降序 = 接进来的顺序）。
       * 为什么不给字面命中定序：那就变成一个重排器 —— `W3` 的实测判死了这条（18 条漏检里 17 条
       * 连候选都没有，重排器修不了任何一条）。也不重算片段长度：名次顺序就是扩召回那段**接进来的
       * 顺序**（同一份数据，不算第二遍 ⇒ 两处不可能给出两个顺序）。 */
      if (recallOrder.expand && recallOrder.expand.length) orderings.expand = recallOrder.expand;
      /* 【W3 落地】语义向量那一路：同样**只给它自己接回来的候选**定名次（BM25 降序）。
       * 不给字面命中定序 —— 理由同上（重排器修不了"连候选都没有"的漏检）。 */
      if (recallOrder.semantic && recallOrder.semantic.length) orderings.semantic = recallOrder.semantic;
      // 来源可信度：档位高者先（档位判定只有 trustBucket 一处）
      orderings.trust = routeOrder(literalIdx, (i) => -trustBucket(facts[i]), textRankOf);
      // 时效：有时间真值者按新→旧；**没有的整条不参与这一路**（后面在 --explain 里说明）
      orderings.time = routeOrder(literalIdx.filter((i) => Number.isFinite(facts[i].time)),
        (i) => -facts[i].time, textRankOf);
      fused = paletteRank.fuse(orderings, hybrid.weights, raw.length);
    }
    const baseline = fused ? fused.order.map((i) => raw[i]) : ranked;
    const ordered = orderByHeat(baseline, o.heat);   // 热度：**只重排**，不增删命中（不改变"命中/不命中"）
    // 预算与预算报告只有一处实现（`budgeted`）：`search-all` 的合并批走的是同一个函数
    const b = budgeted(ordered, limit, maxBytes);
    const out = {
      ok: true, mode: mode, hits: b.hits, hitCount: raw.length,
      truncated: b.truncated, budget: b.budget
    };
    if (o.explain) out.explain = explainPayload(fused, hybrid, b.hits, idxOfHit, recallReport(recall, recallAdded, recallNote));
    return out;
  }

  /**
   * 【W4b】`--explain` 里的**扩召回读数**（唯一一处）：逐路回答"这一路这次接回来几条、为什么是 0"。
   *
   * 形状（判据靠它，别改）：
   *   `{on, asked:[路由id…], routes:[{id, hitValue, bound, minShared, boundText, asked, added, note}]}`
   * 【W3-do】多出的 `minShared` / `boundText`：第二路（`expand`）的门槛是"最短公共片段"而不是跳数，
   * 两处渲染（`cli/registry.js` 的 desc、`cli/commands/project.js` 的文本档）都要能逐路说对，
   * 而**门槛的人话只有一处**（`src/palette-rank.js` 的 `boundText`）—— 这里只是把它带出来。
   * 三条口径：
   *   · `routes` 列**路由表里所有能扩召回的路由**（不是"只列这次点名的") —— 没点名的那几行也要
   *     在（`asked:false` + 说明"只定序、不扩召回"）：**少一路必须看得见**（同 W4 的 EMPTY_ROUTE_NOTE）；
   *   · `hitValue` / `bound` 从路由表**现取**（本模块不写这两个数）；
   *   · `added` = 这一路真接回来几条（0 时 `note` 必须说明是"没有那份数据"还是"不需要扩"）。
   */
  function recallReport(recall, addedOf, noteOf) {
    const spec = recall || { on: false, routes: [] };
    const asked = Array.isArray(spec.routes) ? spec.routes.slice() : [];
    return {
      on: !!spec.on,
      asked: asked,
      routes: paletteRank.RECALL_ROUTE_IDS.map((rid) => {
        const row = paletteRank.ROUTES.filter((r) => r.id === rid)[0] || {};
        const isAsked = asked.indexOf(rid) >= 0;
        const added = (isAsked && addedOf && addedOf[rid]) ? addedOf[rid].length : 0;
        return {
          id: rid, hitValue: row.recallHit, bound: row.bound, minShared: row.minShared, topN: row.topN,
          boundText: paletteRank.boundText(row), asked: isAsked, added: added,
          note: isAsked ? (added ? null : ((noteOf && noteOf[rid]) || '这一路没有接回任何候选'))
            : '本次没点名它（--recall 没给 / 没列它）⇒ 只定序、不扩召回'
        };
      })
    };
  }

  /**
   * 【W4】"某一路在这一批里为什么没出力"的**固定说法**（键 = 路由 id；措辞不含量值 ⇒ 不构成第二份真值）。
   * 为什么必须有：清单 W4 的判据要求"每路贡献可见"，而 W3 那一节又明写"**不许静默少一路**"——
   * 一路恒空（没有那个维度的数据 / 这一路没装）与"这一路算了但没有贡献"是**两件事**，
   * 必须分开说，否则读到 `add: 0` 的人会猜（而猜错的方向通常是"库里的数据没问题"）。
   */
  const EMPTY_ROUTE_NOTE = Object.freeze({
    text: '这一路没参与：没有关键词（纯 --tag 检索没有可打分的东西）',
    graph: '这一路恒空：没有文本头名（无关键词）或本项目没有任何 links / assoc 边可用',
    expand: '这一路恒空：本次没点名它（`--recall` 没给 expand）⇒ 它不生成候选；'
      + '它只给自己生成的那批候选定名次（不给字面命中定序 —— 那是重排器，W3 已判死）',
    trust: '这一路恒空：候选一条都没有（不可能出现，出现即数据有问题）',
    time: '这一路恒空：本批命中里没有一条带时间信息（取值只认 item.at / qa.at）',
    semantic: '这一路恒空：本次没点名它（`--recall` 没给 semantic）⇒ 它不生成候选；'
      + '它只给自己接回的那批候选定名次（不是重排器）'
  });

  /**
   * 【W4】`--explain` 的读数（**只读** `fuse()` 的产物：名次、权重、总分都不在这里重算）。
   *
   * 两条形状约定（判据靠它们，别改）：
   *   · `routes[]` **逐路都在** —— 未安装的、恒空的、权重为 0 的都要出现并各自说明原因
   *     （"少了一路"必须看得见，而不是那一行不存在 ✗）；
   *   · `hits[]` 与**返回的** `hits` 逐条同长同序（入参就是已经过预算的那一批）。
   *     ⚠️ 它**不是**命中对象上的键：契约 §3.4 的 12 键一个字不动（平行数组，理由同 `faceTexts`）。
   * 【W4b】`recall` 读数由调用方（`searchItems` 的 `recallReport`）算好交进来 —— **只读不改**：
   * 这里只补一条"这一路权重是 0 时，接回来的候选实际上不出力"的说明（否则读到
   * `added: 2` 的人会以为它们被公平排过名次）。
   */
  function explainPayload(fused, hybrid, shownHits, idxOfHit, recall) {
    const spec = hybrid || { enabled: false, mode: null, k: null, weights: null };
    const rec = recall || null;
    const routes = paletteRank.ROUTES.map((r) => {
      const row = fused ? fused.routes.filter((x) => x.id === r.id)[0] : null;
      const rawW = spec.weights ? spec.weights[r.id] : 0;
      const weight = (Number.isFinite(rawW) && rawW > 0) ? rawW : 0;
      let note = null;
      if (!r.installed) note = '未安装（' + r.why + '）：权重收下，但不产生名次';
      else if (!spec.enabled) note = '混合检索未启用（给 --mode 或 --weights 才启用这一层）';
      else if (!row || row.ranked === 0) note = EMPTY_ROUTE_NOTE[r.id] || '这一路在本批没有名次';
      return {
        id: r.id, label: r.label, source: r.source, installed: !!r.installed,
        engine: r.engine || null,
        weight: weight, ranked: row ? row.ranked : 0, note: note
      };
    });
    if (rec) {
      rec.routes.forEach((rr) => {
        const line = routes.filter((x) => x.id === rr.id)[0];
        if (line && rr.added > 0 && line.weight === 0) {
          line.note = '这一路**权重是 0** ⇒ 它接回来的候选（扩召回 ' + rr.added + ' 条）排在末尾：'
            + '名次算了，但 RRF 里它不出力（要它们参与排序就给这一路一个 > 0 的权重）';
        }
      });
    }
    const hits = (Array.isArray(shownHits) ? shownHits : []).map((h) => {
      const i = idxOfHit.get(h);
      const known = (i !== undefined && fused);
      return {
        nodeId: h.nodeId, itemId: (h.itemId === undefined) ? null : h.itemId,
        total: known ? fused.totals[i] : 0,
        parts: known ? paletteRank.contributionsOf(fused, i) : []
      };
    });
    const out = {
      enabled: !!spec.enabled, mode: spec.mode, k: spec.k, weights: spec.weights,
      routes: routes, hits: hits
    };
    /* 【W4b】扩召回读数（**只在给了 `--explain` 时出现**，且**不是**命中对象上的键 —— 12 键不动）。
     * ⚠️ 它**总是**出现在 explain 里（哪怕没给 `--recall`）：读的人要能看见"这几路能扩召回、
     * 这次没点名它们" —— 少一路 / 少一个开关都必须看得见（同 W4 的逐路纪律）。 */
    if (rec) out.recall = rec;
    return out;
  }

  /* ---------------- 取回（契约 §3.1 / §3.3 的读命令面） ---------------- */
  /**
   * `get <项目> <节点id> --item <itemId>` 的条目视图（契约 §3.1）。
   * **报文也在这里定**（单源）：调用方只做 `if (!r.ok) ctx.error(r.message)`，
   * 不再自己拼一句话（否则"条目不在这个节点"与"条目不存在"两种情况的措辞会各写一份）。
   *
   * @returns {ok:true, code:'ok', view} 或 {ok:false, code, message}
   *   code: 'node-missing' | 'item-missing' | 'item-elsewhere'
   */
  function getItemView(root, nodeId, itemId, indexes) {
    const node = tree.find(root, nodeId);
    if (!node) return { ok: false, code: 'node-missing', message: '节点不存在: ' + nodeId };
    const id = (itemId === undefined || itemId === null) ? '' : String(itemId).trim();
    if (!id) {
      return { ok: false, code: 'item-missing',
        message: '缺少条目 id（用法: get <项目> <节点id> --item <itemId>）' };
    }
    const items = Array.isArray(node.items) ? node.items : null;
    if (items) {
      const hit = items.filter((it) => it && it.id === id)[0];
      if (hit) {
        return { ok: true, code: 'ok', view: itemView(node, hit, nodePathOf(root, nodeId, null)) };
      }
    }
    // 不在该节点 ⇒ **指名它实际属于哪个节点**（契约 §3.3 的必错情形）
    const elsewhere = findItem(root, id, indexes);
    if (elsewhere) {
      return { ok: false, code: 'item-elsewhere',
        message: '节点 ' + nodeId + ' 下没有条目 ' + id + '（它在节点 ' + elsewhere.node.id
          + (elsewhere.node.topic ? '「' + elsewhere.node.topic + '」' : '') + ' 下）' };
    }
    return { ok: false, code: 'item-missing',
      message: '条目不存在: ' + id + (items
        ? '（节点 ' + nodeId + ' 下共 ' + items.length + ' 条，逐个 id 见 get --json 的 items 摘要）'
        : '（节点 ' + nodeId + ' 未条目化：它没有 items）') };
  }

  /**
   * `read <项目> --items <i-a,i-b,…>`（契约 §3.3）：只取这几条的**正文**。
   *   · 任何一个 id 不存在 ⇒ **整体失败**并逐个点名（**不给半份**：调用方会把"缺失"当"空"）
   *   · 与 `--brief`/`--skeleton`/`--subtree` 同给 ⇒ 拒绝（两种口径不混）
   * 顺序 = 调用方给的顺序；重复的 id 只取一次（重复写同一个 id 不等于"要两份"）。
   * @returns {ok:true, view:{meta, project, itemCount, items}} 或 {ok:false, code, message, missing?}
   */
  function readItemsView(data, idsRaw, opts) {
    const o = opts || {};
    const ids = normalizeItemIds(idsRaw);
    if (!ids.length) {
      return { ok: false, code: 'no-ids', missing: [],
        message: '--items 需要一个或多个条目 id：read <项目> --items i-a,i-b（逗号分隔）' };
    }
    const clash = [];
    if (o.brief) clash.push('--brief');
    if (o.skeleton) clash.push('--skeleton');
    if (o.subtree !== undefined && o.subtree !== null && o.subtree !== false) clash.push('--subtree');
    if (clash.length) {
      return { ok: false, code: 'mode-clash', missing: [],
        message: '--items 与 ' + clash.join(' / ') + ' 不能同给：前者只取指定条目的正文，'
          + '后者是整棵树的视图口径（两种口径不混）' };
    }
    const root = data && data.data;
    const idx = buildIndexes(root);
    const missing = ids.filter((id) => !idx.itemById[id]);
    if (missing.length) {
      return { ok: false, code: 'item-missing', missing: missing,
        message: '条目不存在: ' + missing.join(' / ') + '（**整份都不返回** —— 半份会让调用方把"缺失"当"空"；'
          + '先用 search 拿到存在的 id）' };
    }
    const items = ids.map((id) => {
      const r = idx.itemById[id];
      return itemView(r.node, r.item, r.path);
    });
    return { ok: true, code: 'ok', view: {
      meta: (data && data.meta) || null,
      project: (o.project === undefined || o.project === null) ? null : o.project,
      itemCount: items.length,
      items: items
    } };
  }

  return {
    // 常量（唯一实现处）
    SNIPPET_MAX: SNIPPET_MAX, DEFAULT_LIMIT: DEFAULT_LIMIT, LIMIT_MAX: LIMIT_MAX,
    DEFAULT_MAX_BYTES: DEFAULT_MAX_BYTES, MIN_MAX_BYTES: MIN_MAX_BYTES, MAX_BYTES_MAX: MAX_BYTES_MAX,
    BYTES_PER_TOKEN: BYTES_PER_TOKEN, MATCH_IN: MATCH_IN, TYPES: TYPES,
    RESUME_ADVICE: RESUME_ADVICE,
    // 口径
    utf8Bytes: utf8Bytes, estTokens: estTokens, itemText: itemText, srcList: srcList,
    // 【W6】关键词命中判定（= 非连续子序列）的**唯一入口**：本体是 `src/palette-rank.js` 的
    // `fuzzyMatch`（命令面板同一份）。导出它，好让"这一维的谓词只有一处"能被直接钉住。
    faceMatch: faceMatch,
    // `--src` 这条边界的**两层分工**（见 `srcMatches` 的契约注释：空 needle 不是过滤条件，
    // "有没有给过滤"归过滤层）：`srcMatches` = 唯一匹配实现，`passItemFilters` = 过滤层。
    // 两者都导出，是因为这条边界要能被**直接钉住**（`src/item-src.js` 的 `matchesSrc` 只是薄转发）。
    srcMatches: srcMatches, passItemFilters: passItemFilters,
    // 选项解析
    parseFlag: parseFlag, parseSince: parseSince, parseType: parseType, normalizeItemIds: normalizeItemIds,
    /* 【`TL`/`W2`】时间界的解析：`--since`（绝对或相对）+ `--now`（显式的"现在"）+ 相对时长的单位表。
     * 导出这三件是因为 `timeline` 命令与 `search` **必须用同一份口径**（同一个"7 天"），
     * 而"现在"永远是**调用方给的输入**（本模块不读时钟）。 */
    parseNow: parseNow, parseDuration: parseDuration, DURATION_UNITS: DURATION_UNITS,
    // 索引
    buildIndexes: buildIndexes, findItem: findItem,
    // 视图
    itemView: itemView, itemSummary: itemSummary, qaFromItems: qaFromItems,
    // 检索与取回
    searchItems: searchItems, getItemView: getItemView, readItemsView: readItemsView,
    // 热度向量的**排序**唯一实现处（数值/口径在 src/heat.js：这里一个热度数字都没有）
    orderByHeat: orderByHeat,
    /* 【W4】混合检索的三路原料与 `--explain` 读数（**融合/权重/预设/`k` 都不在本模块**，
     * 它们在 `src/palette-rank.js` 一处）。导出这三件是为了让"每路怎么出名次"能被**直接钉住**
     * （端到端只看得见合成后的顺序，看不见"某一路恒空"这类事实）。 */
    graphHopsFrom: graphHopsFrom, trustBucket: trustBucket, itemTimeOf: itemTimeOf,
    /* 【W3-do】候选生成的**候选来源**唯一实现（`--recall expand` 那一路；不收头名 —— 与 `graphHopsFrom`
     * 的关键区别就是这个）。导出它，好让"片段候选怎么来"能被**直接钉住**（端到端只看得到几条命中）。 */
    expandCandidatesOf: expandCandidatesOf,
    explainPayload: explainPayload,
    /* 【W4b】扩召回的 `--explain` 读数（唯一一处）：`{on,asked,routes[{id,hitValue,bound,asked,added,note}]}`。
     * 导出它，是为了让"没接回来时必须逐路说明原因"这条口径能被**直接钉住**（端到端只看得到 `added`）。 */
    recallReport: recallReport,
    // 预算与预算报告的**唯一实现处**（`searchItems` 自己走的就是它；`search-all` 的合并批也走它）
    budgeted: budgeted,
    /** 【W1】全库检索的两条硬上限 + 扫描闸门（唯一实现处；命令层与登记表都不许再写一份数字） */
    scanGate: scanGate, SCAN_MAX_HITS: SCAN_MAX_HITS, SCAN_MAX_MS: SCAN_MAX_MS
  };
});
