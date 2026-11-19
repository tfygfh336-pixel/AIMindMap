/* ============================================================
 * cli/registry.js — 命令注册表
 * ------------------------------------------------------------
 * 每条命令：{ name, aliases, usage, desc, options, compatOptions, fn }
 *   `options` —— **这条命令认识的选项键**（camelCase，与 `cli/core.js` 的 parseArgs 同一套归一规则）。
 *   为什么必须逐条声明（实测缺陷，2026-10-10）：写命令原先对**不认识的选项静默忽略** ——
 *   `add <项目> root --topic X --tags aaa,bbb` 打印"已添加"、退出码 0，而盘上没有任何 tags。
 *   调用方是 AI，它把"0 + 成功话术"当依据 ⇒ 一次静默 = 一条假数据 + 一个自以为成功的 AI。
 *   危险点在 `--tags` 在 edit / add-image 上**是合法选项**，跨命令误用极其自然。
 *   现在：未知选项由 `cli/main.js` 的 dispatch **唯一一处**判定 ⇒ exit 1 + 打印支持集。
 *   `compatOptions` —— **接受但不再写进 usage 的旧写法**（有意的向后兼容，各条在代码里注明原因）。
 *   两者的区别是**文档口径**：`options` 必须出现在 usage 里；`compatOptions` 故意不出现，
 *   但**照旧能跑**（例如 read 的 `--detail`：文本模式下仍是响亮报错、--json 下是空操作）。
 *   ⚠️ 新增选项时必须**同时**改三处：usage（文档）、options（判定）、命令体（实现）——
 *   `tests/cli-options.test.js` 会核对前两者，漏一处即红（用法字符串里的 `--x` 与 options 必须一一对上）。
 * docs-gen 依据本表重生成 docs/CLI.md，因此新增命令必须在此登记。
 * ============================================================ */
'use strict';

const path = require('path');
/**
 * 访问热度的**口径单源**（`src/heat.js`）—— 注册表只从它**现取**窗口天数 / 档位数 / 日志文件名，
 * 用来拼 desc（desc 会进生成物 `docs/CLI.md`）：数字写在这里就等于抄了第二份、迟早漂移。
 */
const heatSpec = require('../src/heat.js');
/**
 * 【W8】`--dry-run` 支持集的**口径单源**（`cli/core.js` 的 `DRY_RUN_COMMANDS`）——
 * 「哪些命令认 `--dry-run`」只有那一处登记，本表**现取**（与 heatSpec 同一条纪律）：
 * 各命令在自己的 `options` 里再抄一份 `dryRun` 就等于有了第二份清单，两处必然漂移，
 * 而漂移的方向是"某条命令的开关认不认"这种**只在踩到时才可见**的差异。
 */
const coreSpec = require('./core.js');
/**
 * 【W1】跨项目检索的两条**硬上限**也照上面同一条纪律**现取**（`src/item-index.js` 才是那一类事实
 * 的唯一实现处）—— desc 会进生成物 `docs/CLI.md`，数字抄在这里就等于第二份副本。
 */
const itemIndexSpec = require('../src/item-index.js');
/**
 * 【W4】混合检索的**路由表 / 预设权重 / 平滑常数 k**也照同一条纪律**现取**（`src/palette-rank.js`
 * 才是那一类事实的唯一实现处）—— desc 会进生成物 `docs/CLI.md`，数字抄在这里就等于第二份副本、
 * 迟早漂移（而漂移的方向恰好是"AI 照着文档写的权重与实际生效的不是一批"）。
 */
const paletteSpec = require('../src/palette-rank.js');
/**
 * 【`TL`／`W2`】时间线的**日志文件名**从 `src/changes.js` 现取（同 heatSpec / itemIndexSpec 的纪律）：
 * 日志名是那一处定义的，desc 里抄一个字面量就是第二份副本 —— 改名那天文档会静默说谎。
 */
const changesSpec = require('../src/changes.js');
/** 【W4】把预设表渲染成 `balanced(text=1,graph=0.5…)` 这种一行一段（**只回显，不判断**） */
function modeLine(id) {
  const w = paletteSpec.MODES[id];
  return id + '(' + paletteSpec.ROUTE_IDS.map((r) => r + '=' + w[r]).join(',') + ')';
}

/**
 * 【W4b】把**能扩召回的路由**渲染成 `graph(matchIn=near，上界 2 跳)` /
 * `expand(matchIn=expand，最短公共片段 ≥ 2 字)`（**只回显，不判断**）。
 * 路由名 / 新取值名 / 门槛三件全部从 `src/palette-rank.js` 的 ROUTES **现取** ——
 * 抄一份进 desc 就等于第二份副本，而漂移的方向恰好是"AI 照着文档给的取值跟实际报的不一样"。
 * 【W3-do】门槛的**人话**不在这里拼：`expand` 的门槛是"最短公共片段"、`graph` 是"跳数上界"，
 * 两处各拼一遍就会渲染出"上界 undefined 跳" ⇒ 走 `paletteSpec.boundText`（唯一一处）。
 */
function recallLine() {
  return paletteSpec.RECALL_ROUTE_IDS.map((id) => {
    const r = paletteSpec.ROUTES.filter((x) => x.id === id)[0];
    return id + '(matchIn=' + r.recallHit + '，' + paletteSpec.boundText(r) + ')';
  }).join(' / ');
}

/** 【W4b】扩召回接回来的命中报的 `matchIn` 取值（从路由表现取；可能是不止一个 —— 逐路各自声明） */
function recallHitNames() {
  return paletteSpec.RECALL_ROUTE_IDS
    .map((id) => (paletteSpec.ROUTES.filter((x) => x.id === id)[0] || {}).recallHit)
    .join(' / ');
}

const COMMANDS = [];
const BY_NAME = new Map();
/** 选项键 → 认识它的命令名（用于"你是不是把它用错了命令"的提示；init 后填） */
const KNOWERS = new Map();

function register(entry) {
  const cmd = {
    name: entry.name,
    aliases: entry.aliases || [],
    usage: entry.usage || '',
    desc: entry.desc || '',
    options: entry.options || [],
    compatOptions: entry.compatOptions || [],
    fn: entry.fn
  };
  if (!entry.file) {
    // 内联命令（如 init）直接从 entry.fn 使用
  }
  COMMANDS.push(cmd);
  BY_NAME.set(cmd.name, cmd);
  (cmd.aliases || []).forEach((a) => BY_NAME.set(a, cmd));
}

function loadFile(name) {
  // 按需加载命令文件，避免启动时全量 require
  return require(path.join(__dirname, 'commands', name + '.js'));
}

function get(name) {
  return BY_NAME.get(name) || null;
}

function list() { return COMMANDS.slice(); }

/** 选项键（camelCase）→ 命令行写法（kebab-case）：报错与 --help 都按命令行写法打印 */
function kebab(key) {
  return String(key).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
}

/**
 * 这条命令**认识**的全部选项键（含自动附带的输出开关）。
 *
 * `--compact` 只对"会输出 JSON 的命令"有意义（它改的是 `ctx.outJson` 的缩进与换行），
 * 所以不手写进每条命令，而是**派生**出来的 —— 手写必然漂移（本工程吃过"同一份清单多副本"的亏）。
 */
function allowedOptions(name) {
  const cmd = BY_NAME.get(name);
  if (!cmd) return [];
  const out = (cmd.options || []).concat(cmd.compatOptions || []);
  if (out.indexOf('json') >= 0 && out.indexOf('compact') < 0) out.push('compact');
  // 【W8】`--dry-run` 与前两者同一档：**派生**出来的（支持集在 cli/core.js 的 DRY_RUN_COMMANDS）。
  // 认这个开关的命令由那**一处**清单决定 ⇒ 各命令的 options 里不再各抄一份（否则就是第二份清单）。
  if (coreSpec.DRY_RUN_COMMANDS.indexOf(cmd.name) >= 0 && out.indexOf('dryRun') < 0) out.push('dryRun');
  return out;
}

/** 写进文档（usage）里的那一份：**不含** compatOptions（见文件头对两者的区分） */
function documentedOptions(name) {
  const cmd = BY_NAME.get(name);
  return cmd ? (cmd.options || []).slice() : [];
}

/** 认识某个选项的全部命令名（按注册顺序，去掉别名重复项） */
function optionKnowers(key) {
  return (KNOWERS.get(key) || []).slice();
}

/**
 * 未知选项 → 一句**能照着改**的 error 文本（纯函数 ⇒ 可单测）。
 *
 * 必须说清两件事（否则调用方只知道"错"，不知道"该写什么"）：
 *   ① 哪个选项不认识；如果它其实是**别的命令**的选项，直接点名（跨命令误用是最常见的形态）；
 *   ② 这条命令**支持哪些**选项（把支持集整份打出来）。
 */
function unknownOptionError(name, unknown) {
  const cmd = BY_NAME.get(name);
  const list0 = allowedOptions(name);
  const first = unknown[0];
  let msg = '未知选项 ' + first.token + '：' + name + ' 不认识它';
  const others = optionKnowers(first.key).filter((n) => n !== (cmd && cmd.name));
  if (others.length) msg += '（' + first.token + ' 是 ' + others.join(' / ') + ' 的选项，别用错命令）';
  if (unknown.length > 1) msg += '；另有 ' + (unknown.length - 1) + ' 个未知选项：'
    + unknown.slice(1).map((u) => u.token).join(' ');
  msg += '。' + name + ' 支持的选项：'
    + (list0.length ? list0.map((k) => '--' + kebab(k)).join(' ') : '（无）');
  if (cmd && cmd.usage) msg += '。用法：node cli/mm-cli.js ' + cmd.usage;
  return msg;
}

/**
 * 未知**短选项**（单短横线）→ 一句能照着改的 error 文本（纯函数 ⇒ 可单测）。
 *
 * 必须说清三件事（缺陷取证：`read -x` 原先报的是"项目不存在: -x" —— 原因错，会把人领到
 * 完全无关的方向上）：
 *   ① 这是**选项**写错了，不是项目名/文件名错；
 *   ② 本工程的约定是**长选项** `--xxx`（短选项只有 `-h`）；
 *   ③ 想把它当成一个"以 `-` 开头的值"传，怎么写（`--key=值`）。
 * 再附上该命令的**支持集**与用法 —— 与 `unknownOptionError` 同一口径（不知道能写什么时
 * 有正规入口：`<命令> --help`）。
 */
function unknownShortOptionError(name, tokens) {
  const cmd = BY_NAME.get(name);
  const list0 = allowedOptions(name);
  let msg = '不认识的选项 ' + tokens.join(' ') + '：本工程约定使用**长选项**（--xxx），'
    + '短选项只有 -h（= --help）';
  msg += '。要传一个以 "-" 开头的**值**，写成 `--<选项>=<值>`（如 `--topic=-x`）';
  msg += '；要把一个以 "-" 开头的文件当成位置参数，写成 `./-x.md`';
  msg += '。' + name + ' 支持的选项：'
    + (list0.length ? list0.map((k) => '--' + kebab(k)).join(' ') : '（无）');
  if (cmd && cmd.usage) msg += '。用法：node cli/mm-cli.js ' + cmd.usage;
  return msg;
}

/* ---------------- 登记全部命令 ---------------- */
function init() {
  if (COMMANDS.length) return;

  // 项目与数据
  register({ name: 'projects', usage: 'projects [--json]', options: ['json'], desc: '列出 projects/ 下全部项目（含 meta）', fn: loadFile('project').projects });
  register({ name: 'read', usage: 'read <项目> [--json] [--brief] [--skeleton] [--compact] [--subtree id] [--items <条目id,…>] [--images]', options: ['json', 'brief', 'skeleton', 'subtree', 'items', 'images'], compatOptions: ['detail'], desc: '读取项目可读视图（树 + 详情 + 图片清单）。四个变窄开关可叠加：--brief 去长文本 / --skeleton 再去 tags+links（只要结构）/ --subtree <id> 只要某棵子树 / --compact 单行 JSON；实测全叠加比全量省约 86%（`--detail` 不再写进用法但**照旧可用**：--json 下是空操作、文本模式下响亮报错并给出替代路径 —— 老调用方不会因为"它被移除了"而突然失败）。**`--items <条目id,…>` 是条目层（v3）的另一档**：只取这几条的正文，返回 `{meta,project,itemCount,items:[条目视图]}`；任一条目 id 不存在 ⇒ **整体失败并逐个点名**（不给半份），且与 --brief/--skeleton/--subtree 互斥（两种口径不混）', fn: loadFile('project').read });
  register({ name: 'list', aliases: ['tree'], usage: 'list <项目> [--json]', options: ['json'], desc: '树形列出项目全部节点', fn: loadFile('project').list });
  register({ name: 'get', usage: 'get <项目> <id> [--json] [--item <itemId>] [--detail] [--images]', options: ['json', 'item', 'detail', 'images'], desc: '查看节点（路径/详情/图片）。`--item <itemId>` 取**单条条目**（条目视图：nodeId/nodeTopic/path/itemId/type/html|qa/src/tags/at/by/verified，空值不产生噪音键）；不给它时行为同 v2，**并且**条目化节点额外带 `items` 摘要数组（`{itemId,type,src,verified,at,bytes}`，不含正文）', fn: loadFile('project').get });
  register({ name: 'search', usage: 'search [<项目>] <关键词|--tag 标签> [--expand-query] [--json] [--topic-only] [--full] [--tag <t>] [--src <s>] [--verified] [--type text|rich|qa] [--since <ISO|Nd|Nh|Nm|Nw>] [--now <ISO>] [--limit <n>] [--max-bytes <n>] [--no-heat] [--mode <预设>] [--weights <路由=权重,…>] [--recall <路由>] [--explain] [--explain-time]', options: ['json', 'topicOnly', 'tag', 'full', 'src', 'verified', 'type', 'since', 'now', 'limit', 'maxBytes', 'noHeat', 'mode', 'weights', 'recall', 'explain', 'explainTime', 'expandQuery'], desc: '搜索（**不给项目 ⇒ 全库检索**：`search <关键词>` 跨项目命中，每条带 `project`；实现委托 `search-all`，输出顶层也带 scope/scanned）。**默认口径 = 搜条目**：节点 topic ∪ 条目正文；`--topic-only` 回退 v2 只搜标题）。**命中 = 关键词是命中面的「非连续子序列」**（大小写不敏感 —— 与界面命令面板**同一个谓词、同一份打分**，`src/palette-rank.js` 是唯一实现处）：`闸门` 命中 `闸 与 门` 之间隔了字的标题，`tp` 命中 `TCP`；纯 `--tag`（无关键词）不参与这套排序。**顺序 = 那份模糊打分升序，同分保持「深度优先 + 条目序」** ⇒ 本机没有热度日志（或加 `--no-heat`）时，同一查询的节点顺序与命令面板**逐条相同**。命中形状：`{id,topic,nodeId,nodeTopic,itemId,type,itemized,matchIn,snippet,src,verified,score}`（`id`/`topic` 是 v2 兼容别名；未条目化节点 itemId=null/type=null/itemized=false；`score` 仍是**子串出现次数**，模糊命中回落 1）。过滤：`--tag`（条目级标签 → item-tag / 节点级 → node-tag；未条目化节点照 v2 报 tag）、`--src`（src 子串，字符串或数组任一项）、`--verified`（只要已核条目）、`--type`（text|rich|qa）、`--since <ISO|相对时长>`（at >= 界；**给了它就不给未条目化的节点命中** —— 节点上本来没有写入时间（`TL` 的节点级时间走 `timeline` 命令）；相对时长 `7d`/`24h`/`90m`/`2w` **必须配 `--now <ISO>`**，否则**报错**：本命令不读墙钟 —— 读墙钟会让同一查询两跑结果不同）；`--full` 在默认口径之上再并上 v2 的额外面（图片 caption / 节点级标签 / 链接说明）。排序：模糊打分（上面那一条）先定基线，热度（人 / AI 两条，近 30 天窗口）作为**一个封顶向量**在其上重排 —— 只重排、不改变命中与否，占总分 ≤ 8%（取值与理由的唯一一处：src/heat.js 的 SEARCH_RANK）；本机没有该日志时**不参考热度**（≠ 热度为 0，`--json` 的 heat.reason 会说明）。`--no-heat`：**显式**跳过热度日志 —— 本次调用**完全不碰它（不读、不写、不排序）**：日志坏了 / 认不出通道 / 时间乱序时这是**先拿到结果**的出口（往坏日志里再追加一条只会搅得更坏 ⇒ 写入这一半也必须一起关）；⚠ 它不改变默认档：默认遇到坏日志仍然**响亮失败**（不许静默降级成"按 0 排"）。预算：`--limit`（缺省 200，上界 1000）/ `--max-bytes`（缺省 65536，16–4194304）；`--json` 顶层 `{project,keyword,hits,hitCount,truncated,mode,budget:{bytes,estTokens,limit,maxBytes},heat:{applied,reason,weights,windowDays,rankedNodes,hitNodes,log}}`，超限截断并给续取方式（budget.resume）。非法值（含 --verified/--type/--since 写错）**当场报错**，不静默退化成默认值或"0 命中"。'
      /* 【W4】混合检索：**何时用** + "不给就逐字节不变" + 数字一律从 `src/palette-rank.js` **现取** */
      + '混合检索（**W4**）：**不给 `--mode` / `--weights` 时这一层是关的 —— 输出与从前逐字节相同**；'
      + '给了才启用，且只在**既有命中内部**重排（不增删命中、不改命中形状与 hitCount）。'
      + '`--mode`：' + Object.keys(paletteSpec.MODES).map(modeLine).join(' / ')
      + '（预设表与理由的唯一一处：src/palette-rank.js 的 MODES）。'
      + '`--weights text=1,graph=.5,…` 自己定权重：它是**完整名单**，没提到的路由权重按 0'
      + '（写在明面上，不做"在预设上偷偷覆盖"那套）；可选路由 ' + paletteSpec.ROUTE_IDS.join(' / ')
      + '—— 语义（`semantic`）已落地**词法向量**引擎（`src/vector-index.js`：char-bigram + BM25，**不是模型**；'
      + '`--explain` 的 `engine` 如实报 `lexical`）；它既能生成候选（`--recall semantic`）也能给名次，'
      + '候选门槛 = 路由表的 `topN`；`--mode semantic` **隐含**点名 `--recall semantic`（否则这一档结构上什么都不会发生，`--explain` 的 `recall.asked` 会如实写出来）。'
      + '另一条"生成候选"路是 `expand`（词法片段，不是向量）。'
      + '`--mode` 与 `--weights` **不能同给**（预设 vs 完整名单，两种口径不混）。'
      + '融合是 **RRF**：总分 = Σ 权重/(k + 名次)，k = ' + paletteSpec.RRF_K
      + '（只吃名次 ⇒ 不含量纲、不需要归一化；k 与理由只有 src/palette-rank.js 一处）。'
      + '`--explain` 只**多给读数**、**不改排序**：文本档逐路 + 逐条列出"由哪几路贡献、各自什么排名"，'
      + '`--json` 多一个顶层 `explain:{enabled,mode,k,weights,recall,routes,hits}`（`explain.hits` 与 `hits` '
      + '逐条同长同序；命中对象**不加任何键** —— 12 键契约不动）。'
      /* 【W4b】扩召回：**何时用** + "不给就逐字节不变" + 新取值从 `src/palette-rank.js` **现取** */
      + '扩召回（**W4b**）：`--recall <路由>` —— **不给它时输出与从前逐字节相同**（候选集、`hitCount`、'
      + '`matchIn` 取值集合都不变，与 W4 那条"默认关"同一条纪律）。给了才**真的扩召回**：把'
      + '"非字面命中"也接进结果 —— 候选来源逐路由表：`graph` = 头名在有界邻域里的近邻（门槛 = 那一行的 `bound`）；'
      + '【W3-do】`expand` = **候选生成**（查询与**标题**的最长公共片段 ≥ 2 字，**不需要头名** ⇒ '
      + '零字面命中的查询也能接回候选；**它是词法片段，不是向量、没有模型**）⇒ '
      + '`hitCount` 与 `hits` **会因此变多**，新命中的 `matchIn` = 该路声明的取值（' + recallLine() + '）。'
      + '能扩召回的只有路由表里标了 `recall` 的那几路（' + paletteSpec.RECALL_ROUTE_IDS.join(' / ') + '）；'
      + '它必须与 `--mode` / `--weights` **同给**（它改变的是**候选集**，而"这批候选怎么排"是融合那一层的事 —— '
      + '只给 --recall 就等于替你偷偷挑一个默认预设）；不认识的 route / 不能扩召回的路由 / 写两遍 ⇒ **当场报错**。'
      + '硬过滤仍正交：`--tag` 与关键词照旧 AND，给了条目级过滤（--src/--verified/--type/--since）就只允许条目命中 '
      + '⇒ 扩召回不参与（它不许绕过过滤）。`--explain` 里逐路报"这次接回来几条 / 为什么是 0"（没点名的那几路也在，'
      + '标 `asked:false`）。**命中形状仍是 12 键**：本件是**开** `matchIn` 的取值表（多一个 `'
      + recallHitNames() + '`），**不是加键**。'
      + '判据与读数：`tests/search-recall.test.js`（默认档逐字节不变 / 上界来自路由表 / 硬过滤不被绕过 / '
      + '黄金集扩量给读前读后 / 注入证明 / 一处实现的静态把守），语料 `tests/fixtures/hybrid-golden.json`。', fn: loadFile('project').search });
  /* 【W1】`search-all` —— 一次检索**扫全库**（跨项目）。选项面 = `search` 那一套 + `--scope`：
   * 相同的选项在这里**逐字同一个语义**（它们逐个项目转发给同一个 `searchItems`），所以多出来的
   * 只有"范围"这一维 —— 不新增第二套过滤/排序/预算口径。两条硬上限的数字从 `src/item-index.js`
   * **现取**（desc 会进 `docs/CLI.md`；抄一份数字在这里迟早漂移）。 */
  register({ name: 'search-all', usage: 'search-all <关键词|--tag 标签> [--scope 项目名,…] [--expand-query] [--vocab] [--json] [--compact] [--topic-only] [--full] [--tag <t>] [--src <s>] [--verified] [--type text|rich|qa] [--since <ISO|Nd|Nh|Nm|Nw>] [--now <ISO>] [--limit <n>] [--max-bytes <n>] [--no-heat] [--mode <预设>] [--weights <路由=权重,…>] [--recall <路由>] [--explain] [--explain-time]', options: ['json', 'topicOnly', 'tag', 'full', 'src', 'verified', 'type', 'since', 'now', 'scope', 'limit', 'maxBytes', 'noHeat', 'mode', 'weights', 'recall', 'explain', 'explainTime', 'vocab', 'expandQuery'], desc: '**跨项目检索**：一次调用扫**全库**（`projects/` 下全部项目，按**项目名升序**），每条命中带 `project` —— 这是卖点 1 那句"AI 不必每次上网搜"的技术前提（从前 `search` 必须点名**单个**项目）。`--scope 项目甲,项目乙` 把范围收回来（名单里的项目不存在 ⇒ **报错并逐个点名**；`--scope` 裸写/空名单 ⇒ 报错，不静默当"全库"）；其余选项与 `search` **同一个语义**（同一条 `searchItems` 实现）：`--tag` / `--full` / `--topic-only` / `--src` / `--verified` / `--type` / `--since` / `--limit` / `--max-bytes`；**命中口径与排序口径也逐字同一条**（命中 = 关键词是命中面的**非连续子序列**；项目内顺序 = 模糊打分升序、同分保持「深度优先 + 条目序」—— 打分与定序的唯一实现在 `src/palette-rank.js`，界面命令面板吃的是同一份）。顺序 = **项目名升序 × 项目内既有顺序**（项目内与 `search <该项目>` 逐条同序，含它自己的热度榜）；**不做跨项目重排**（**热度重排**的唯一实现是 `src/item-index.js` 的 `orderByHeat`；跨项目比分数会是第二份排序实现，且 nodeId 只在项目内唯一）。热度**逐项目各算各的榜**（人 / AI 两条，窗口 ' + heatSpec.WINDOW_DAYS + ' 天，封顶见 `src/heat.js` 的 SEARCH_RANK）；`--no-heat` = `search` 的同名开关（本次完全不碰任何项目的热度日志）。两条**硬上限**（调用方改不了，越限 ⇒ **响亮报错 + 一条命中都不返回**，与"截断"是两件事）：命中总数 ' + itemIndexSpec.SCAN_MAX_HITS + ' 条、扫描耗时 ' + itemIndexSpec.SCAN_MAX_MS + ' ms（取值与报文都在 `src/item-index.js` 的 `scanGate`）。`--limit` / `--max-bytes` 是**调用方预算**：截断时如实写 `truncated` 并给续取方式。**不许静默少扫**：某个项目的**数据读不出来** ⇒ 跳过它，但在 `skipped` 里逐个点名（文本档一行 `⚠ 跳过项目「…」`，汇总行写"⚠ 另有 N 个项目没扫成"）；它的**热度日志坏了** ⇒ 整体失败并点名那个项目（与 `search` 同一条纪律，出路 `--no-heat`）。无命中时**明确报"0 条"**（不是空输出）。`--json` 顶层 `{keyword,tag,scoped,scope,scanned,skipped,hits,hitCount,truncated,mode,budget,heat:{applied,reason,weights,windowDays,rankedNodes,hitNodes,perProject}}`'
      /* 【W4】混合检索：与 `search` **同一个开关、同一处语义**（逐项目各算各的融合） */
      + '。混合检索（**W4**）：`--mode` / `--weights` / `--explain` = `search` 的同名开关'
      + '（同一处解析与同一份路由表，`src/palette-rank.js`）；**不给 `--mode` / `--weights` 时这一层是关的**'
      + '（输出与从前逐字节相同）。顺序仍是 **项目名升序 × 项目内顺序**：融合是**逐项目各算各的**'
      + '（每路的名次都是项目内的）⇒ 每个项目的分片与 `search <该项目> --mode/--weights …` 逐条同序；'
      + '**仍然不做跨项目重排**（跨项目比分数/名次会是第二份排序实现，且 nodeId 只在项目内唯一）。'
      + '`--explain` 的 `routes[].ranked` 是**跨项目合计** + 逐项目分账（名次不能跨项目相加，'
      + '所以分账也一并给），`explain.hits` 每条带 `project`'
      /* 【W4b】扩召回：与 `search` 同名同义、逐项目各算各的；`explain.recall[].added` 同样给合计 + 分账 */
      + '。扩召回（**W4b**）：`--recall <路由>` = `search` 的同名开关（同一处解析；能扩召回的是 '
      + paletteSpec.RECALL_ROUTE_IDS.join(' / ') + '，报 `matchIn` = ' + recallHitNames() + '）；'
      + '**不给它时输出与从前逐字节相同**；给了也**逐项目各算各的**（候选来源与名次都是项目内的 ⇒ 每个项目的'
      + '命中与 `search <该项目> --recall …` 逐条相同）。`--explain` 的 `recall.routes[].added` '
      + '同样是**跨项目合计 + 逐项目分账**；命中形状仍是 **12 键**（开的是 `matchIn` 取值表，不是加键）',
    fn: loadFile('project').searchAll });
  register({ name: 'stats', usage: 'stats <项目> [--json]', options: ['json'], desc: '项目统计（节点数/深度/图片数/链接数）', fn: loadFile('project').stats });
  /* 【W5】标签清单。**为什么叫 `tags` 而不叫 `tag-*`**：`docs/FEATURES.md` §3 的 `TC`（标签治理，
   * 台账 `W10`）那一行的证据句逐字写着「命令表里 `tag-*` **零条**」—— 一旦这里占用 `tag-` 前缀，
   * 那条证据当场过期，而 `TC` 那一行不在本批的许改范围。`tags` 与 `assets`/`files`/`links`
   * 同属"列清单"那一族，正好让 `tag-*` 这个命名空间留给标签治理。
   * **不新立功能代号**：`docs/FEATURES.md` §5 第 108 行已裁定 `W5` 是"打包项"、不收录、
   * 无代号（且 §2 第 3 条不许代理自行起名）⇒ 本命令只以命令名出现。 */
  /* 【连线写入口】自由画布的边：加 / 删 / 列。形状的唯一实现在 `src/edges.js`（界面孪生 `renderer/edge-store.js`）；
   * 写盘走 `ctx.mutate` ⇒ 变更账、并发重放、写盘前校验、`--dry-run` 全在既有管道里。
   * ⚠️ 与 `link`/`unlink`（**节点级跨项目链接**，落在 `node.links`）是两件事：本组落在 `graph.edges`。 */
  /* 【别名表】只读：列出现有别名（用户词 → 库内词）与**为什么加**（`ref` 指到基准题号）。
   * 加别名的门槛就一句：能指出哪次真实输入/哪道基准题证明了它 —— 没有 `ref` 的条目不该存在。 */
  /* 【时间窗 + 主题】一条命令答完"最近 N 天里讲 X 的笔记"：时间轴与 `timeline` 同源、
   * 主题轴与 `search` 同一实现（`src/item-index.js` 的 `searchItems`），本命令只做**交集**。 */
  register({ name: 'recent', usage: 'recent <项目> --since <ISO|Nd|Nh|Nm|Nw> [--now <ISO>] [--about <关键词>] [--axes text,meta,struct] [--limit n] [--json] [--explain-time]', options: ['since', 'now', 'about', 'limit', 'json', 'explainTime', 'axes'], desc: '**时间窗 × 主题**一次答完（只读）：节点**最后一次被写**的时刻落在 `--since` 之后、**并且** `--about` 命中它 ⇒ 才列出来。时间轴 = `.changes.jsonl`（与 `timeline` 同源）；主题轴 = `searchItems`（与 `search` 同一实现），本命令只做交集、不另写匹配。相对写法（`14d`/`2w`）**必须配 `--now <ISO>`**（不读墙钟 ⇒ 两跑结果一致）。不给 `--about` ⇒ 等价于「这段时间改过的」（与 `timeline --since` 同口径，但输出形状一致便于脚本）。`--json` 给 `windowNodes` / `aboutNodes` / `hitCount` / `rows[]`，没有交集时也**明确说「时间窗内还有 N 个」**（不静默成空）。', fn: loadFile('recent').recent });
  register({
    name: 'alias',
    usage: 'alias list | alias add <别名> <指向词> | alias rm <别名> | alias suggest <词> [--json]',
    options: ['json'],
    desc: '**别名表维护闭环**：list 出表（词/指向/依据/使用次数=库内标题含该指向词的节点数）；add/rm 带校验（空值/重复/指向不存在/删内置 都拒并给原因；用户别名存 <userData>/aliases.json）；suggest <词> 按历史用法给候选（内置别名 / TAGS 词表 / 库内标题，不引模型）',
    fn: loadFile('alias').alias
  });
  register({ name: 'alias-list', usage: 'alias-list [--json]', options: ['json'], desc: '列出检索别名表（用户会怎么说 → 库里怎么写）：每条带 `aliases`、`term`、`why`、`ref`。只读。别名只**扩查询**（或语义），命中与排序逻辑不变；`AI_MINDMAP_NO_ALIASES=1` 可整表停用以做判别力自检。', fn: loadFile('aliases-cmd').aliasList });
  register({ name: 'edge-add', usage: 'edge-add <项目> --from <节点id> --to <节点id> [--kind support|refute|relate|custom] [--label 文本] [--dir forward|both|none] [--style dashed|dotted] [--id 边id] [--json]', options: ['from', 'to', 'kind', 'label', 'dir', 'style', 'id', 'json'], desc: '加一条**画布边**（`graph.edges`，形状 `{id?,from:{node},to:{node},dir,label?,style?,kind?}`）。`kind` = **边的语义类型**（`support` 支持 / `refute` 反驳 / `relate` 关联 / `custom` 自定义说明），**缺省不写键**（老数据逐字节不变）；`custom` 的说明文字放 `--label`。**幂等**：同一对节点同方向已有 ⇒ 报「已存在」且一个字节都不写（要给已有边补类型请用 `edge-set`，它会换 id）。自环 / 端点不存在 / `dir`·`kind` 非法 ⇒ **点名拒绝**。写盘走既有出口 ⇒ 会进 `.changes.jsonl`。', fn: loadFile('edges').edgeAdd });
  register({ name: 'edge-set', usage: 'edge-set <项目> (<边id> | --from <节点id> --to <节点id>) [--kind support|refute|relate|custom | --clear-kind] [--label 文本 | --clear-label] [--dir forward|both|none] [--style dashed|dotted | --clear-style] [--json]', options: ['from', 'to', 'kind', 'clearKind', 'label', 'clearLabel', 'dir', 'style', 'clearStyle', 'json'], desc: '**改一条画布边**（语义类型 / 说明 / 方向 / 线型）：只动点名字段，没点名的保持原样。`--clear-kind` / `--clear-label` / `--clear-style` = **删键**（回到"没设过"，与 `--collapsed false` 同一口径）。非法 `kind`/`dir`/`style` 当场拒；**没有变化就不写盘**（不产生空变更账）。为什么必须有它：`edge-add` 对已存在的同向边是幂等拒绝 ⇒ 补类型只能先删再加，那会**换掉边 id**（界面选中/引用会断）。写盘走 `ctx.mutate` ⇒ 版本闸门 / 校验 / 原子写 / 变更账全复用。', fn: loadFile('edges').edgeSet });
  register({ name: 'edge-rm', usage: 'edge-rm <项目> (<边id> | --from <节点id> --to <节点id>) [--json]', options: ['from', 'to', 'json'], desc: '删一条**画布边**（按边 id 或 `from→to`）。删空之后 `graph.edges` **不留空数组**；整张图没有实义内容时连 `graph` 键一起按既有规则去掉。边不存在 ⇒ exit 1 并点名。会进 `.changes.jsonl`。', fn: loadFile('edges').edgeRemove });
  register({ name: 'edge-list', usage: 'edge-list <项目> [--node <节点id>] [--json]', options: ['node', 'json'], desc: '列**画布边**（只读）：可按节点过滤（出边或入边）。答的是「脚本加了哪些线、有没有账」这件事的一半 —— 另一半看 `changes`。', fn: loadFile('edges').edgeList });
  /* 【块的两条写入口】`shape` / `embed` 这两个字段在界面上早就能造（右键菜单），CLI 一条入口都没有
   * ⇒ AI 只能看别人造的块、自己造不了。这两条把那条路补上，语义与界面**逐字相同**（取值表现取
   * `src/schema.js`；`rect` = 删键、`collapsed` 只在 true 时写键 —— 都是"少写一个字节"的既有口径）。 */
  register({ name: 'shape-set', usage: 'shape-set <项目> <id> --shape rect|diamond|round [--json]', options: ['shape', 'json'], desc: '设节点**形状**（`node.shape`），与界面右键「矩形（缺省）/ 菱形 / 圆角」同一份语义：取值只有 `rect` / `diamond` / `round`（**现取** `src/schema.js` 的 `SHAPE_VALUES`，与写盘闸门同一份）；`rect` = **删键**（缺省档，盘上与"从没设过形状"逐字节相同），不是写 `shape:"rect"`。不认识的取值**当场拒**（界面会把它静默归成 `rect` ⇒ 写进去等于"看不见地失效"）。**幂等**：盘上已是目标形状 ⇒ 报「未变化」且一个字节都不写（不产生空变更）。写盘走 `ctx.mutate` ⇒ 校验/原子写/并发闸门/`--dry-run`/变更账全复用既有机制', fn: loadFile('block').shapeSet });
  register({ name: 'embed-set', usage: 'embed-set <项目> <id> --kind svg|mermaid|layered|chart|ui (--src <文本> | --src-file <文件> | --layers <JSON> | --layers-file <文件> | --chart bar|line|area|pie|scatter|radar|gauge|sankey --data <JSON> | --kind ui --data <JSON 对象> [--title <文本>]) [--w <数>] [--h <数>] [--collapsed true|false] [--clear] [--json]', options: ['kind', 'src', 'srcFile', 'layers', 'layersFile', 'chart', 'data', 'title', 'w', 'h', 'collapsed', 'clear', 'json'], desc: '设节点**内嵌块**（`node.embed`，界面右键「插入分层块… / 插入 Mermaid 块… / 插入图表块…」的 CLI 等价物）：`kind` 只认 `svg` / `mermaid` / `layered` / `chart` / `ui`（**现取** `src/schema.js` 的 `EMBED_KINDS`；`html` 故意不放行 —— 渲染层画不了它，写进盘上就是"界面永远渲染失败"的块）。正文按 kind 取：`svg`/`mermaid` 用 `--src`（多行文本建议 `--src-file <文件>`），`layered` 用 `--layers`（JSON 数组 `[{title,items:[{label,kind?}]}]`）或 `--layers-file`，`chart` 用 `--chart <类型>` + `--data`（点图 bar/line/area/pie 每项 `{label,value}`、scatter 每项 `{x,y}` 传**数组**；radar/gauge/sankey 传**对象**：`{axes,series}` / `{min,max,value}` / `{nodes,links}`），`ui` 用 `--data <JSON 对象>`（`{ui:buttons/checkbox/radio/slider/tabs, items:[{id,label,body,checked}], min,max,value}`；**声明式、不执行脚本、不落盘交互状态**）；三种都支持 `--title`。`--layers-file` 与 `--data` **不占用 `--json`** —— 那是全仓统一的**输出**开关：几十条命令都拿它开关 JSON 输出，且被 `--compact` 派生与幂等回放读取；同一面旗帜两种语义正是本工程禁止的"两处表达"；给错组合（layered 却给 src、chart 却给 src、svg 却给 layers、两种来源同时给）**逐条点名拒绝**。`--w`/`--h` 是块的显示尺寸（缺省沿用盘上那一个，盘上也没有才用渲染层那份缺省 320×200 —— 数字的唯一源在 `renderer/embed-block.js`，这里由测试逐字钉住）；`--collapsed true` = 收成一行摘要，`false` = **删键**（契约：`false` 与"没有这个键"必须逐字节相同）；`--clear` = 去掉块。**一个节点只有一个块**：再设一次就是**替换**，回显会点名被替换的 kind（不静默覆盖）。**幂等**：结果与盘上逐字节相同 ⇒ 一个字节都不写。SVG 的消毒、Mermaid/图表的数据校验与渲染失败**都在渲染层**（`renderer/embed-block.js` / `renderer/chart.js`），本命令只负责把合法数据写进去', fn: loadFile('block').embedSet });
  register({ name: 'tags', usage: 'tags [<项目>…] [--json] [--vocab] [--candidates] [--overbroad] [--min <n>] [--promote-plan (--only-vocab|--any)] [--governance]', options: ['json', 'vocab', 'candidates', 'overbroad', 'min', 'promotePlan', 'onlyVocab', 'any', 'governance'], desc: '**标签清单**（只读）：有哪些标签、各多少个节点、分布在哪几个项目 —— 答的是 `stats` 答不了的那半（`stats` 只给标签总数，而 `search --tag` 要求你先知道标签名）。**不给项目名 = 全库**（按项目名升序扫）；点名项目 = 只扫这些（`tags 甲 乙`）。`--vocab` 追加**词表核对**三条判据：① 出现的标签是否都在 `docs/TAGS.md` §4 那个闭集里（`tags[].inVocab`）；② 落点是否达到 §2 第 6 条 / §8 判据① 的下限（≥5；§4 该行写明「门面特性」的 ≥3）；③ §4 里有、本次扫描面 0 落点的"词表空转"。⚠️ `--vocab` **必须点名项目**：那份词表的标题是「7 本书共用」，而"哪几个项目适用"在盘上没有机器可读的声明（`comnet` 有自己的标签，不受它约束）⇒ 全库只给清单、不给合规判断（不带项目名会响亮拒绝并给出路）。**不做标签之间的共现/孤岛/层级**（理由见 `cli/commands/project.js` 的 `tags` 函数头）。`--json` **两跑逐字节相同**：键序固定、无时间戳、排序一律码点序（不用 locale）。**`--overbroad`** = **过泛标签候选清单**（只读、**永不写盘、不改数据**）：判据只有两条、命中任一即入表 —— ① 用了 ≥ `--min`（缺省 40）个节点；② 占本库**带标签**节点 ≥ 15%。每条给：节点数 / 跨几个项目 / 占比 / 在不在词表 / **凭什么入表**（逐条写明是哪一条命中）。⚠️ 输出叫**候选**不叫判决：机械只说"用了多少、跨几个项目、占比、在不在词表"，"该拆还是该留"要人定（例如 `协议` 在 comnet 里可能本来就该这么大）。迁移那一步（重写节点标签）**不在本命令**，要另走"报告 → dry-run → 生效"。**`--promote-plan`** = 正文 `#词` **收编成标签的计划**（只出计划、**一个字节都不写**）：把候选折成「哪个节点会多出哪个标签」，给 `wouldTouchNodes` / `wouldAddTags` / 逐词清单（词 → 标签 → 节点）。**口径已拍板（2026-11-06）：只收词表内** —— 默认就是 `--only-vocab`：只有 `docs/TAGS.md` §4 里已有的词才自动成标签；不在词表里的**不建标签**，但在计划的 `notInVocab` 里给一句「这不在词表里（docs/TAGS.md §4）⇒ 不自动建标签」的提示（界面照这句显示）。`--any` 保留但降级为**诊断用**（实测 comnet 会多收 53 个词，前几名是 `#include` 415 次、`#define` 165 次这类代码预处理噪声）。两个 scope 同时给 ⇒ 报错（口径只能一条）。⚠️ **没有 `--apply`** —— 写的那一步等口径定了再单独做（那时本命令才登记进 `WRITE_COMMANDS` / `DRY_RUN_COMMANDS`）。', fn: loadFile('project').tags });
  /* 【F-010 后半】一个标签的**自动汇总页**：给定标签，看它带着的全部笔记（派生视图，不写盘）。 */
  register({
    name: 'tag-cross',
    usage: 'tag-cross [--top <n>] [--json] | tag-cross --hash [--json]',
    options: ['top', 'hash', 'json'],
    desc: '**标签两条**（只读）：①默认 = 跨库统计表，每个标签给 项目数/节点数/最近一次使用（lastAt=变更日志里该标签节点的最后一次写入，与 tag-page 同一口径），按节点数降序取前 N（默认 10）；② = 正文里的 `#中文标签` 提议（**只报告不写盘**），每条带依据行号与上下文，并给"若写盘会改哪些节点"的 dry-run 计数。边界：`#` 后至少 2 个汉字才算，`#abc`/`#123`/`#—` 都不算，遇非汉字即截断。',
    fn: loadFile('tag-cross').tagCross
  });
  register({ name: 'tag-page', usage: 'tag-page <标签> [--limit <n>] [--json]', options: ['limit', 'json'], desc: "**一个标签的自动汇总页**（只读；F-010 后半 = 老板定的**自动汇总**）：给定一个标签，把**带它的全部节点**排成一页 —— 每条给**四样**：项目名 / 节点标题 / 时间（变更日志里最后一笔）/ 来源（它在树里的路径 + 节点 id，能一眼看出这条笔记出处在哪）。**说明部分只从结构里长**：项目分布 / 时间跨度 / 最常出现的父主题 / 同现标签（同一个节点上还带着的），全部可复算；**不生成摘要、不猜\"这个标签什么意思\"**（那是语义，不在本件）。**派生视图**：不写盘、不改 `tags`、不新增节点、不产文件 —— 老板要的是\"自动汇总\"，不是\"生成一份文档存起来\"。**数与 `tags` 对得上**：主清单只认**节点级** `node.tags`（与 `src/query.js` 的 `computeTagCounts` 同一口径 ⇒ `tags` 报的节点数 == 这一页的 `total`）；条目级 `items[].tags` 的命中**单独一栏**（`itemHits`），不混进主清单。排序全序（时间降序 → 项目名 → 节点 id）⇒ 两跑逐字节相同。库里没有这个标签 ⇒ **明确的零结果** + 用同一套字面谓词给相近词（`tag-suggest` 的实现，不重写）。`--limit n` 只截**显示**（`truncated` 会说是截断）。**关键词 ≠ 标签**：给一个不是标签的词（如 `802.11`）⇒ 仍是**明确的零结果**，并**如实报这个词在节点标题里出现几次**（纯字面、不含语义）—— 回答的正是「我记得它成员很多」那种情况；同时提示：书名 / 领域名按 `docs/TAGS.md` §5 **禁用当标签**，此时正确的入口是 `search` 而不是标签页", fn: loadFile('tag-page').tagPage });
  /* 【tmw4la2zp】PDF 元数据摘要 + 逻辑切分（只读） */
  register({ name: 'pdf-info', usage: 'pdf-info <pdf 路径> [--split <层>] [--json]', options: ['split', 'json'], desc: "**一份 PDF 的元数据摘要 + 逻辑切分**（只读；tmw4la2zp 的 pdf-split-metadata 那一半）。数字全部来自读 PDF 的那个子进程（`scripts/pdf-outline-helper.mjs` 的 `stats`/`toc`/`notes`，经 `src/doc-import.js` 的 `pdfParseViaHelper` —— **spawn 点仍然只有一处**），再用 `src/pdf-report.js` 做摘要与切分。给：页数 / 提纲来源（书签 or 文字层）/ 标题数 / 段落数 / 字数 / **提纲层级分布** / 目录页条目 / 可疑页 / 剔除的页眉页脚行。`--split <层>` 按提纲第 1–6 层做**逻辑**切分：每段给「标题 + 起页–止页 + 含几条提纲」。⚠️ **不产新 PDF**：物理切分要 PDF 写库（本工程没装），不在本件范围。⚠️ 切分**不能用目录页**：`toc` 只是目录页那十几条；真提纲在 `md` 里、页码按 `pages[i]` 逐行对齐。**只读**：不写盘、不改项目。", fn: loadFile('pdf-info').pdfInfo });
  /* 【tmw4la2zp】链接「为什么」的覆盖度 + 实验基线（只读） */
  register({ name: 'link-why', usage: 'link-why [<项目>…] [--json] [--ask]', options: ['json', 'ask'], desc: "**量\"链接有没有写为什么\"并留基线**（只读；tmw4la2zp 的自省提示那半）。实测：1091 条跨项目链接 100% 带 `caption`、17 篇关联笔记 100% 带 `note`，且 `related` 已回显 caption⇒ **字段与读侧都不缺**，缺的是\"写的时候没人提醒要说为什么\"。所以最便宜的实验 = 加一句提示 + 两周后用**同一条命令**再量。给：覆盖率 / 缺理由条数 / 短到像标签（<8 字）条数 / **\"为什么型\"占比**（含 因为·所以·对照·依赖·否则·前提…）/ 长度区间；`--json` 另给逐项目与 `baseline`。⚠️ \"为什么型\"是**粗判据**：能说\"像在解释\"，说不了\"解释得对不对\" ⇒ 只报数、不判好坏。**`--ask`** 给**每一条连出边**一句反问「我当初为什么这么连「<目标>」？」（指向具体那一对节点，**不需要任何模型、不消耗一次调用**），并按 caption 判**答不答得上**：`ok`（有理由）/ `tooShort`（<8 字，像标签）/ `missing`（空缺）—— 口径与覆盖率同源。读数给：**问得出来**（多少节点 / 多少条边）与**答不上来**（多少条，含空缺与过短各几条）。它是把人和 AI **拉回现场**的工具，不是打分器：分数会让人去优化分数，一句反问才会让人想起当时的判断。只读。", fn: loadFile('link-why').linkWhy });
  register({ name: 'init', usage: 'init <项目> [--title 标题] [--dry-run]', options: ['title'], desc: '创建空项目（meta + root 节点）', fn: loadFile('project').init });
  /* 【tmwal7cgi】二级关联**候选**（离线、只读、旁路落盘）：三路信号 + 分数 + 人可读依据，不写 graph.edges */
  register({
    name: 'assoc-candidates',
    usage: 'assoc-candidates <项目> [--n 200] [--out <目录>] [--json]',
    options: ['n', 'out', 'json'],
    desc: '**二级关联候选**（离线、**只读项目数据**）：给一个项目生成 N 条「像是有关联」的节点对，每条带**分数**与**人可读依据**，落成**旁路文件**（缺省 `.review/<YYYYMMDD>-二级关联候选/candidates.json`）。'
      + '三路信号各出依据、每条标出**主要**来自哪一路：① `tag` 标签共现（共享标签按 idf 加权，近义标签「互为子串且 ≥2 字」按 0.5 计）② `kw` 关键词重合（`topic + detail` 的实词：汉字二元组 + 英文词，idf 余弦）③ `struct` 结构邻近（**同父 1.0** / **已有 links 的传递 0.9** / **同章 0.6**）。权重 `0.45 / 0.35 / 0.20`、分数 0–100。'
      + '**三条硬约束（命令层自己守）**：① **绝不写 `graph.edges`**（输出的 `graphEdges.before/after` 就是证据）② `--out` 落在任何 `projects/` 下 ⇒ **当场拒绝**（旁路文件不许混进数据目录）③ **不写死 comnet**：项目名来自位置参数，课程侧/书侧靠**树结构**判定（根下最大的两个子树），换项目也成立。'
      + '**它只产候选、不产结论**：已存在的一阶关系（`links` / `graph.edges`）与父子祖孙关系一律排除；`--json` 两跑逐字节相同（无时间戳、排序 = 分数降序 → a.id → b.id）。',
    fn: loadFile('assoc-candidates').assocCandidates
  });
  /* 【F-011 第一步】打标签时的**历史建议**：手里有一个草稿词，问"库里历史上像它的是哪几个"。 */
  register({ name: 'tag-suggest', usage: 'tag-suggest <项目> <草稿词> [--node <节点id>] [--limit <n>] [--json]', options: ['node', 'limit', 'json'], desc: '**打标签时给历史建议**（只读；F-011 第一步：**纯字面命中，不引语义**）。候选池**只来自本库历史真的用过的标签**（扫全部项目现算）；`docs/TAGS.md` §4 的词只用来标 `inVocab`，**不往池子里加词**（"词表里有、库里没人用过"是"该不该新增"，不是"历史怎么叫"）。命中四档按优先级：`exact` > `prefix` > `substring` > `subsequence`（子序列**复用** `src/palette-rank.js` 的 `fuzzyMatch` —— 与命令面板/`search` 同一个谓词，不写第二套）。每条建议带**两样证据**：`nodes`（多少节点在用）与 `lastAt`（这些节点最后一次被改动的时间，取自变更日志 —— 如实说明：**不是**"标签是哪天加上的"，全库没有标签级时间戳）；另附 `projects` / `inProject`（本项目几个）/ `inVocab`（在不在受控词表）。`--node <id>` 会把**该节点已有的标签排除**并单列（`excludedAlreadyOnNode`），节点不存在则点名拒绝。`--limit` 1–' + '50（缺省 8）。**零命中是明确的零结果**：如实报"库里没有相近的历史标签"，并给出扫了多少节点/多少标签、以及"词表里有 N 个从没被用过"这个参考读数，绝不拿词表凑数。与邻居分工：`tags` = 清单 / `tags --candidates` = 该不该收编 / `tag-suggest` = 怎么叫 / `alias-list` = 检索侧同义词（另一条轴，不在这里合并）。只读、零写盘、不进 `WRITE_COMMANDS`', fn: loadFile('tag-suggest').tagSuggest });
  register({ name: 'backlinks', usage: 'backlinks <项目> <id> [--json]', options: ['json'], desc: '查看节点反向链接（谁引用了我，跨项目）', fn: loadFile('relations').backlinks });
  register({ name: 'related', usage: 'related <项目> <id> [--json] [--depth N]', options: ['json', 'depth'], desc: '查看节点相关知识点（我引用谁 + 谁引用我，双向合并去重；--depth N 扩到 N 跳邻域，N 任意正整数，防环 + 结果上限 500 条，超限响亮报错）', fn: loadFile('relations').related });
  register({ name: 'source-chain', usage: 'source-chain <项目> <id> [--json] [--depth N] [--reverse]', options: ['json', 'depth', 'reverse'], desc: '**经验来源链（产品代号 `SC`，台账 `W17`）**：**只沿** `links[].caption` 以「出自：」开头的边多跳溯源，逐跳给出节点与那一跳的出处原文；`--reverse` 反查"谁把我当出处"（同一张图的入边方向，不需要第二套语义）。**与 `related` 的分工**：那个是**无类型区分**的双向邻域（浏览相关），这个是**有向 + 有类型**的溯源 ⇒ 判据只有一处（`src/source-chain.js`）。**三条硬口径**：① **只读**（不进写命令、不碰 `.changes.jsonl`、**不记热度** ⇒ `--json` 两跑逐字节相同：键序固定、无时间戳、无随机、排序一律码点序）；② **成环响亮拒绝并逐条点名环上的边**（含每条的 caption 与路径，**一条边都不丢**、也不替你挑一条断掉）；③ **撞上限响亮报错**（`--depth` 1–`MAX_DEPTH`、链条数/边条数各一档），绝不静默截断。`otherPrefixes` 如实报"这些边我没跟"（caption 前缀计数）——真实数据里 `来源：` 560 条由 `learn-path` 生成，**本命令有意不认**（词表唯一权威是 `docs/TAGS.md` §11，不越权替它认第 6 种写法）；`nearMiss` 报"以「出自」开头但不是「出自：」"的写法（`出自:` 这类会让一条出处声明**静默失效**）', fn: loadFile('relations').sourceChain });

  /* 【tmwcejyyc】概念目录的**后半**：候选清单 + **逐条**建为节点（禁止全自动批量建） */
  register({
    name: 'concept-candidates',
    usage: 'concept-candidates [<项目>…] [--min-mentions N] [--limit N] [--ignore a,b] [--include-identifiers] [--json]',
    options: ['minMentions', 'limit', 'ignore', 'includeIdentifiers', 'json'],
    desc: '**概念目录候选清单**（只读）：跨项目聚合「被反复提到」的概念，按**提及次数降序**，每条给 概念名 / 提及次数 / 出现在哪几个项目（最多 3 个 + "等 N 个"）。'
      + '口径与 `contents` **同一份**（`src/mentions.js` 的 `conceptCatalog`，不另算一遍）；给项目名 = 只扫这几个，不给 = 全库。'
      + '`--ignore a,b` 传本机忽略清单（来自界面 `localStorage`，**只过滤显示、不写任何数据**）。'
      + '**没有"全部建"**：本命令只列清单，建节点走 `concept-promote` 且**一次一个**。',
    fn: loadFile('concept').conceptCandidates
  });
  register({
    name: 'concept-promote',
    usage: 'concept-promote <项目> --name <概念名> [--under <父节点id>] [--json] [--dry-run]',
    options: ['name', 'under', 'json'],
    desc: '**单条**把概念补成节点（`tmwcejyyc`，**禁止批量**）：在 `--under`（缺省 root）下建一个以概念名命名的节点，'
      + '并把该概念**原有的提及处**补成指向它的链接（`links[].caption` 写「概念目录：<概念名>」）—— 只建空节点没有意义，'
      + '补链接才是"补成节点"的意义。**幂等**：同 id 节点已存在 ⇒ 复用；某处已连过 ⇒ 不重复加（回执里 `alreadyLinked`）。'
      + '**`--name` 只收一个**：带逗号/多个名字会被**明确拒绝**（不给批量入口）；写盘走 `ctx.mutate`（校验/原子写/`--dry-run`/幂等键全复用）。',
    fn: loadFile('concept').conceptPromote
  });

  // 内置 AI（功能 1 的后端通道：一次性问答；--dry-run 只打印提示词、不调模型）
  /* 【tmw503qph #5】AI 生成图的**暂存窗**（最小 CLI 档）：先 stage（写 .staging/，不碰 projects/），
   * 人 --pick 之后才 merge 进项目；merge 时记一份并入清单，--revert 按清单撤销。
   * 判据（三步都可复跑）：stage 后 projects/ 零变化；merge 只并勾中的；revert 后节点数与 merge 前一致。 */
  /* 【tmw7xe5j5】书间接缝：`--list` 出可勾选清单；`--apply --pick n,m` **只写勾中的**（写前备份）；`--undo --pick n` 撤回。
   * 清单与落盘**同源**（都读本命令里的 buildPlan ⇒ 候选来自 learn-path --propose-seams 的唯一实现）。 */
  register({ name: 'book-seams', usage: 'book-seams [--list] [--json] ｜ book-seams --apply --pick <编号…> [--json] ｜ book-seams --undo --pick <编号…> [--json]',
    options: ['list', 'apply', 'pick', 'undo', 'json'],
    desc: '**7 本书的书间接缝**：不加参数打印**可勾选清单**（编号 / 从哪本→到哪本 / 理由（引章名）/ 源节点→目标节点 / 建议标签 / **现状**（未写 · 目标链已存在））；`--apply --pick 1,3` **只写勾中的那几对**（写 links，caption 存那句理由；**写前先备份**到 `.review/book-seams-backup/<项目>/<时间戳>.json`，什么都不写时不造备份）；`--undo --pick 1` 按 from 节点+目标匹配删回。没有 pick 一律不写；pick 里编号不存在 ⇒ 响亮拒绝；同一条链不重复写（重跑同一条 pick 盘上零变化）。**不提供 `--dry-run`**：`--list` 打印的那一条就是 `--apply` 会写下去的那一条（清单即预览），另造一份"计划"只会与写盘口径漂。`--json` 给机械可读的清单 / 写入结果（`wrote` / `skipped` / `backups` / `undo`）。',
    fn: loadFile('book-seams').run });
  register({ name: 'book-seams-undo', usage: '(内部) 由 book-seams 的撤销分支调用：只接 --pick <编号…>，不单独暴露', options: ['pick'], desc: '占位，不单独暴露', hidden: true, fn: loadFile('book-seams').undo });
  register({ name: 'graph-stage', usage: 'graph-stage <项目> --file <json> [--batch <id>] [--json] ｜ graph-stage [<项目>] --list [--json]',
    options: ['file', 'batch', 'list', 'json'],
    desc: '把 **AI 生成的图先放进暂存区**（`.staging/<项目>/<批次>.json`），**projects/ 一个字节都不动** —— 没 merge 之前导图里看不见任何 AI 节点。输入形状 `{nodes:[{id,topic,detail?}]}`（也可以直接给数组）；id 必填且同批唯一。下一步 `graph-merge`。',
    fn: loadFile('graph-stage').stage });
  register({ name: 'graph-merge', usage: 'graph-merge <项目> --batch <id> [--pick id,id] ｜ graph-merge <项目> --revert <批次> [--dry-run] ｜ graph-merge <项目> --discard <批次>',
    options: ['batch', 'pick', 'revert', 'discard'],
    desc: '**人点才并入**：`--pick a,b` 只并勾中的那几条（不给就并全部）；并入时把「并了哪些 id」记进 `<批次>.merged.json`，`--revert <批次>` 按那份清单逐个删 ⇒ **可撤销**（读不到清单就响亮拒绝，不猜）。写盘走 `ctx.mutate` ⇒ 校验/原子写/并发闸门/--dry-run/变更账全复用。',
    fn: loadFile('graph-stage').merge });
  register({ name: 'ask', usage: 'ask <项目> [<节点id>] [--nodes a,b,c] [--question "..."] [--kind explain|ask] [--effort low|medium|high|xhigh] [--session <会话id>] [--json] [--timeout 秒] [--dry-run] [--no-presearch] [--verify-first N] [--evidence] [--top-k N] [--user-data <应用数据目录>] [--provider <id>] [--model <id>] [--api-key-env <变量名>] [--base-url <url>] [--no-skill-rules]', options: ['json', 'question', 'kind', 'effort', 'session', 'timeout', 'nodes', 'noPresearch', 'verifyFirst', 'evidence', 'topK', 'userData', 'provider', 'model', 'apiKeyEnv', 'baseUrl', 'noSkillRules'], desc: '向内嵌 DSH 提一个问题（走 `dsh headless` 一次性通道，stdout 即为答案）；**节点可选** —— 不给节点就是项目级提问，--nodes 可一次问多个节点（情境逐个列出）；**思考强度可调**（解释默认 low、问答默认 medium，经 `--patch` 覆盖 `agent-default-model`，取值由模型自己声明）；自动补齐情境；--dry-run 只打印提示词/通道 patch/命令行、**不调用模型**。**回答前自动检索**（默认开，--no-presearch 关）：按问题拆词在项目内检索前 5 条，**首次 N 次（--verify-first，默认 5）自动核验**（本地交叉验证：节点存在 + 标题/正文支撑关键词，不过的剔除不喂给模型）。**通道四样都能显式指定**（--user-data / --provider / --model / --api-key-env，不给就自动复用 web 平面那一套）；凭据只报「来源与是否存在」，值只注入子进程 env', fn: loadFile('dsh-ask').ask });

  register({ name: 'project-readonly', usage: 'project-readonly <项目> [--on|--off]', options: ['on', 'off'], desc: '项目级只读开关（meta.readOnly；--off 删键）', fn: loadFile('project').projectReadonly });
  register({ name: 'theme-layout', usage: 'theme-layout <项目> [--left a,b] [--right c,d] [--clear] [--dry-run]', options: ['left', 'right', 'clear'], desc: '设置顶层主题左右分侧（meta.layout；未列出的主题默认在右侧）', fn: loadFile('project').themeLayout });
  /* 【树偏移的 CLI 写入口】与界面拖动同一个数据、同一条口径（键域/零偏移/非空才写都在 src/ 侧），
   * 补的是"只有人能拖"这条路：侧栏 AI 说"把这个节点挪到右边"，此前没有任何命令能落这件事。 */
  register({ name: 'node-offset', usage: 'node-offset <项目> <id> (--x <n> [--y <n>] | --clear) [--json]', options: ['x', 'y', 'clear', 'json'], desc: '**移动节点位置**（`meta.themeOffsets` / `meta.nodeOffsets`，与界面拖动同一份数据、同一套口径）。键域**自动判定**：`root` 的直接子节点 ⇒ `meta.themeOffsets`，更深的节点 ⇒ `meta.nodeOffsets`（判据的唯一实现在 `src/schema.js` 的 `offsetTableOf()`）。`--x/--y` 给几维改几维，**没给的维度沿用盘上现值**（只右移就 `--x 120`）；`--clear` = 回到自动布局。三条与界面逐字相同的口径：① 坐标是**整数**（界面写回也是 `Math.round`）；② **零偏移 = 无偏移 ⇒ 删键**（不是写 `{x:0,y:0}`），表因此变空 ⇒ **连表键一起删**（`serializeTree` 同一口径 ⇒ 没动过的项目逐字节不变）；③ 分量绝对值 ≤ `OFFSET_LIMIT`（±20000，护栏：自动布局是千像素级，更大的值会把内容推到视口外找不回来）。`root` 没有偏移 ⇒ 点名拒绝。**幂等**：结果与盘上逐字节相同 ⇒ 一个字节都不写。⚠️ **负值要写 `--x=-40`**（以 `-` 开头的值会被解析器当成选项）。写盘走 `ctx.mutate` ⇒ 校验/原子写/并发闸门/`--dry-run`/变更账全复用既有机制', fn: loadFile('offset').nodeOffset });

  /* 【20261048】视频摘要：三条路（字幕 / ffmpeg / 两者结合）+ 两档 + 自动检测。
   * 三件要点（写进 desc 是因为**用户/下一个 AI 只读生成的 `docs/CLI.md`**）：
   *   ① 位置参数是**路径**，这是本工程**唯一一个不写 `projects/` 的命令**（它不产生笔记，产物只在输出里）；
   *   ② `--method` 的 `auto` 才自动挑；**显式指定而不可用时响亮拒绝，绝不悄悄换一条路**；
   *   ③ `--level detailed` 需要内容源（字幕或能解码且有人能读的音轨/画面），缺就明确失败 ——
   *      **不许拿文件名/目录名拼一份"看着像详细"的摘要**。
   * 判据的唯一实现：`src/video-summary.js`（纯逻辑：选路/档位契约/字幕解析/抽取式合成）
   * 与 `src/video-summary-probe.js`（副作用面：探字幕/探 ffmpeg/读播放列表/可注入执行器）。 */
  register({
    name: 'video-summary',
    usage: 'video-summary <目录|.m3u8> [--method auto|subtitle|ffmpeg|hybrid] [--level coarse|detailed] [--json]',
    options: ['method', 'level', 'json'],
    desc: '**视频摘要**（三条路 + 两档 + 自动检测）。⚠️ 位置参数是**文件系统路径**（目录或一份 `.m3u8`），'
      + '**不是项目名** —— 这是本工程**唯一一个不写 `projects/` 的命令**：它不建节点、不落盘，产物只在这次输出里'
      + '（要留就自己把 `--json` 的结果写进笔记）。'
      + '**三条路**（`--method`）：`subtitle` = 读 `.vtt`/`.srt` 解析成带时间戳的 cue（**纯文本，本机现在就能真做**）；'
      + '`ffmpeg` = 抽音轨给 ASR / 抽帧给视觉模型（**执行器已做成可注入的骨架**：没装 ffmpeg ⇒ `{ok:false, reason:"ffmpeg-missing"}`，'
      + '装不装是用户的决定）；`hybrid` = 两者拼（字幕给逐句，抽帧补画面里的字；任一段失败 ⇒ **如实降级**并标 `degraded`/`degradedFrom`/`degradedTo`）。'
      + '`auto`（默认）= **自动检测**：有字幕+有 ffmpeg ⇒ hybrid；无字幕+有 ffmpeg ⇒ ffmpeg；有字幕+无 ffmpeg ⇒ subtitle；'
      + '两样都没有 ⇒ 只能粗档。`why` 是**人话**且必须提到判据依据（例如"没有 .vtt/.srt 字幕 + 本机没有 ffmpeg ⇒ 只能粗档"）——'
      + '`why="hybrid"` 这种等于没说的答案会被判据判红。'
      + '**显式指定方法时绝不静默回退**：要的那条不可用 ⇒ 非 0 退出 + 说清"现在可用的是哪条"'
      + '（`--method subtitle` 而没字幕 / `--method ffmpeg` 而没 ffmpeg / `--method hybrid` 缺任何一边，各有独立报文）。'
      + '**两档**（`--level`，默认 `coarse`）：`coarse` = 结构 + 时长（播放列表 `#EXTINF` 之和，**不需要 ffmpeg**）+ 分片数 + '
      + '是否加密 + 课程/课时层级 + 一句话主题 —— 契约**禁止解码/抽帧/起进程/读字幕正文**（结构判据，偷偷加一步就红）；'
      + '`detailed` = 上面全部 + 逐段要点（带时间戳）+ 关键概念/术语 + 一图读懂的层级结构，'
      + '且**必须如实标 `extractive:true`**（本工程没有生成式摘要：要点是字幕原句按停顿切段后取段首句，术语是"反复出现的片段"）。'
      + '**没有内容源时 `detailed` 是明确失败**（`no-content-source` / `no-content-reader`），**不拿文件名硬凑**。'
      + '**如实边界**：ASR 与视觉模型本批**未接**（只留接口位）⇒ 只有"有字幕"这一条能出真内容；'
      + '分片（`.ts`）/密钥（`.key`）**一个都不读**（真实课程目录里那是 7.68 GB，摘要用不到）；'
      + '符号链接不跟随、隐藏项与依赖目录跳过（判据与导入命令**同一份** `entrySkipReason`）。'
      + '`--json` **两跑逐字节相同**（无时间戳、列表一律码点序）',
    fn: loadFile('project').videoSummary
  });

  // 编辑
  register({ name: 'add', usage: 'add <项目> <父id> --topic 标题 [--id id] [--detail html | --detail-md markdown] [--local-path 绝对路径] [--expanded true|false] [--force] [--dry-run]', options: ['topic', 'id', 'detail', 'detailMd', 'localPath', 'expanded', 'force'], desc: '在父节点下新增子节点（--detail 为 HTML；--detail-md 为 Markdown，命令内转 HTML；--local-path 记录本机文件夹，界面点击即打开）。**新节点默认折叠**（不给 --expanded 就显式写 expanded:false —— 缺键等于展开，靠省略折不起来）', fn: loadFile('edit').add });
  register({ name: 'add-root', usage: 'add-root <项目> --topic 标题 [--id id] [--detail html | --detail-md markdown] [--local-path 绝对路径] [--expanded true|false] [--force] [--dry-run]', options: ['topic', 'id', 'detail', 'detailMd', 'localPath', 'expanded', 'force'], desc: '新增顶层主题（不选父节点，直接挂在根节点下）—— 一个项目里可放多个不同方面的笔记。**新主题默认折叠**（同 add；要它展开就写 --expanded true，那是本命令唯一的逃生门）', fn: loadFile('edit').addRoot });
  register({ name: 'edit', usage: 'edit <项目> <id> [--topic 标题] [--detail html | --detail-md markdown] [--clear-detail] [--tags a,b] [--clear-tags] [--local-path 绝对路径 | --clear-local-path] [--expanded true|false] [--dry-run]', options: ['topic', 'detail', 'detailMd', 'clearDetail', 'tags', 'clearTags', 'localPath', 'clearLocalPath', 'expanded'], desc: '编辑节点字段（--detail HTML / --detail-md Markdown；--tags 覆盖设置标签，逗号分隔；--local-path 记录本机文件夹供界面点击打开）', fn: loadFile('edit').edit });
  register({ name: 'move', usage: 'move <项目> <id> <新父id> [--index n] [--dry-run]', options: ['index'], desc: '移动节点到新父节点。`--index n` = **移动完成后**在新父 children 里的下标（0 基）；上界 = 新父**移除该节点之后**的子节点数（n = 上界即插到末尾）⇒ 越界**响亮拒绝并报出合法范围**（不许静默退化成"插到末尾"）', fn: loadFile('edit').move });
  register({ name: 'expand-depth', usage: 'expand-depth <项目> [--depth N] [--id 子树根id] [--dry-run]', options: ['depth', 'id'], desc: '按深度规范化展开状态（默认前 2 层展开、更深的收起；--depth 0 = 全收起），一次原子写', fn: loadFile('edit').expandDepth });
  register({ name: 'remove', aliases: ['rm'], usage: 'remove <项目> <id> [--clean-assoc] [--clean-links] [--dry-run]', options: ['cleanAssoc', 'cleanLinks'], desc: '删除节点（含子树）；被关联/链接引用时需 --clean-assoc / --clean-links', fn: loadFile('edit').remove });
  register({
    name: 'clone',
    usage: 'clone <项目> <源id> <新父id> [--deep] [--repoint-items] [--json] [--dry-run]',
    options: ['deep', 'repointItems', 'json'],
    desc: '复制节点到新父节点（--deep 含子树）。副本上的**条目 id 重新签发**（全项目唯一，ITEM-MODEL §5.1），'
      + '而副本上的条目级边（`links[].item`）**默认逐字仍指原物**（引用语义，克隆不改它）——'
      + '`--json` 的 `itemEdges.kept` 会把"未被重指向"的条目级边逐条点名'
      + '（副本节点 / 边下标 / 目标 / 源条目 id，并标 `repointable`），'
      + '文本档**仅当副本上真有这类边**时多一行（没有 ⇒ 输出与从前逐字相同）。'
      + '`--repoint-items`：把它们改指**副本自己那份新条目**的**同序号**条目'
      + '（**语义改变**：引用原物 → 副本内部指涉）；对不上'
      + '（目标在别的项目 / 目标节点不在被复制范围 / 那个节点里没有这条条目）⇒ **拒绝并点名**，'
      + '**绝不按序号猜**（猜错就是换了一条边，而回显还说成功）',
    fn: loadFile('edit').clone
  });
  // 事务：操作清单一次生效（S7 实现，整合流按 `docs/ITEM-MODEL.md` §3 契约收编登记）
  register({ name: 'apply', usage: 'apply <项目> --ops-file ops.json [--dry-run]', options: ['opsFile'], desc: '按操作清单**一次事务**生效：一批改动在同一个 rev / 一次原子写 / 一条变更日志里完成 ⇒ 全成或全不动；逐条回执（应用/跳过/失败）。**只允许数据面操作**（需要外部副作用的动作必须留在事务外）。支持 `--idem <键>` 重试安全', fn: loadFile('edit').apply });
  /* 【W25】批量执行：**一次进程跑多条命令**。与上面 `apply` 是**一对、不是同一个东西**，
   * 这个区别必须写在登记处（最容易误读的地方）：
   *   · `apply` = **一个**项目、**一次**原子写、**全成或全不动**（事务）
   *   · `batch` = **任意**命令（含多个项目、含只读）、**逐条独立生效**、**失败不回滚**（批处理）
   * 为什么不做成"整批原子"：`apply` 已经是原子原语，再实现一套就是同一语义两处实现；
   * 而且 `batch` 能跑 `search`/`get` 这类只读命令，对读操作"回滚"没有意义。
   * 收益口径（`W25` 实测）：一次典型任务 8 次调用 = **5777 ms**（其中 94.7% 是 Node 启动），
   * 而"多跑一条命令"的增量≈0（同一条 op 跑 1/2/3/5 条 = 165.0/157.9/158.9/136.6 ms）
   * ⇒ 把 8 次塞进一个进程 = **950 ms（−83.6%）**。读数与脚本见 `.review/20261020-W25-perf/`。
   * ⚠️ 它**故意不给** `--dry-run` / `--idem` / `--continue` 三个开关：那两个归属问题写在命令文件头
   * （批次级幂等键是假承诺：幂等作用域是"项目 × 命令"，一批可含多项目）。 */
  register({ name: 'batch', usage: 'batch --calls-file calls.json [--json]', options: ['callsFile', 'json'], desc: '**一次进程跑多条命令**（W25 实测：一次典型任务 5777 ms → 950 ms，−83.6%）。payload 形如 `{"version":1,"calls":[["search","项目","词","--json"],["get","项目","id","--json"]]}`，也可只给裸数组；`--calls-file` 接受**文件路径或内联 JSON 文本**。语义：**逐条独立生效、失败不回滚** —— 第 3 条失败时前 2 条已在盘上（每条各自的写入仍是各自的一次原子写），回执逐条给 `code` 与 `stdout`/`stderr` ⇒ 调用方**只重试失败那几条**；要"全成或全不动"请用 `apply`。`dryRun` / `continueOnError` 写在 **payload 里**（`"dryRun":true` 只对认这个开关的命令注入 `--dry-run`）—— 命令行上**没有**这两个开关，理由见 `cli/commands/batch.js` 文件头。子调用走与单独执行**同一个入口**（`invokeSync`）⇒ 未知选项 / 别名 / 幂等守门照旧生效，批量化不是后门', fn: loadFile('batch').batch });
  // 条目层写原语（S2 实现，整合流按 `docs/ITEM-MODEL.md` §3 契约收编登记）
  register({ name: 'item-add', usage: 'item-add <项目> <节点id> --md "Markdown" | --html "HTML" [--src 出处] [--tags a,b] [--type text|rich] [--after itemId | --before itemId] [--force] [--dry-run]', options: ['md', 'html', 'src', 'tags', 'type', 'after', 'before', 'force'], compatOptions: ['noDedup'], desc: '新增**一条**条目（改一条不必重写整块 detail）。未条目化的节点会**自动条目化**（先把旧 detail 解析成条目，**且必须能逐字节回放**才动它）。--md 转 Markdown、--html 原样存（表格/代码块要用 --html）；同 type 同正文默认拒绝并点名，--force 放行', fn: loadFile('item').itemAdd });
  register({ name: 'item-edit', usage: 'item-edit <项目> <节点id> <itemId> [--md "Markdown" | --html "HTML"] [--src 出处 | --clear-src] [--tags a,b | --clear-tags] [--type text|rich] [--verified --how "怎么核的" | --clear-verified] [--dry-run]', options: ['md', 'html', 'src', 'clearSrc', 'tags', 'clearTags', 'type', 'verified', 'how', 'clearVerified'], desc: '改写**一条**条目（只动指定字段，回显**真的变了的字段名**）。--verified 必须同时给 --how（核验是三字段全必填的记录：at/by/how）', fn: loadFile('item').itemEdit });
  register({ name: 'item-remove', usage: 'item-remove <项目> <节点id> <itemId> [--clean-links] [--clean-assoc] [--dry-run]', options: ['cleanLinks', 'cleanAssoc'], desc: '删除**一条**条目。被 links[].item / assoc.members[].item 引用时**默认拒绝并逐个点名**，显式 --clean-links / --clean-assoc 才连带清理（不许静默删出悬挂引用）', fn: loadFile('item').itemRemove });
  register({ name: 'item-move', usage: 'item-move <项目> <节点id> <itemId> --to 目标节点id [--after itemId | --before itemId] [--dry-run]', options: ['to', 'after', 'before'], desc: '把一条条目移到**另一个节点**（一次原子写同时重渲染两侧 detail）。目标节点必须已条目化；只调顺序请用 item-order', fn: loadFile('item').itemMove });
  register({ name: 'item-order', usage: 'item-order <项目> <节点id> --ids i-a,i-b,… [--dry-run]', options: ['ids'], desc: '重排条目顺序（--ids 必须是该节点现有条目的**完整排列**；只重排、不增删）', fn: loadFile('item').itemOrder });
  register({ name: 'render-detail', usage: 'render-detail <项目> <节点id> | --all [--dry-run]', options: ['all'], desc: '按 items 重新渲染 detail（**G2 判"detail 与 items 不一致"时的唯一修法**）。幂等：已一致 ⇒ 实际变化 0。只处理条目化节点（没有 items 的节点 detail 是真源，不碰）', fn: loadFile('item').renderDetail });

  // 条目层复校与体检（S4 实现，整合流按契约收编登记）
  register({ name: 'recheck', usage: 'recheck <项目> [--src 子串] [--only i-a,i-b] [--limit n] [--root 目录] [--json] [--write-verified --how "怎么核的"] [--dry-run]', options: ['src', 'only', 'limit', 'root', 'json', 'writeVerified', 'how'], desc: '条目层复校：逐条点名 `ok` / `needs-recheck` / `src-gone` 与原因，并给出可执行的下一步。只读是默认；写回 `verified{at,by,how}` 必须显式 `--write-verified --how`，且**写回目标是「出处这一维判得过」**（判不过就不写并点名原因）', fn: loadFile('recheck').recheck });
  register({ name: 'health', usage: 'health [<项目>] [--project 项目名] [--all] [--root 目录] [--json]', options: ['project', 'all', 'root', 'json'], desc: '条目层体检（**真值出口**，不是门禁）：条目化/总数、type 分布、`items ↔ detail` 不一致（逐节点点名）、悬挂引用、`qa` 残留、**迁移五档**（可迁移/已条目化/无内容/不在范围/**跳过**，跳过项逐节点点名 + 原因分布）。确定性：两次 `--json` 逐字节相同，不带运行时刻', fn: loadFile('health').health });

  // 条目层迁移（S1 实现，整合流按 `docs/ITEM-MODEL.md` §6 契约收编登记）
  register({
    name: 'migrate',
    usage: 'migrate items <项目> [--dry-run] [--json]',
    options: ['json'],
    desc: '把 v2 节点的 detail **无损**迁成条目层 items（v2 → v3）：只迁"能逐字节回放"的节点，'
      + '其余整节点跳过并逐条点名（不许"修一下再写"）；`qa[]` 收敛成 `type:\'qa\'` 条目后删掉 `qa` 键；'
      + '写盘前自动 `export-json` 一份到 `.review/<日期>-条目层迁移/` 并打印绝对路径（**没有跳过备份的开关**）；'
      + '`meta.formatVersion` → 3（validate 同时接受 2 与 3）。幂等：第二次跑 `changed:{nodes:0,items:0}`',
    fn: loadFile('migrate').migrate
  });

  // AI 问答落盘（界面「写入本节点详情 / 新建子节点」两个动作的唯一出口；写操作只经 CLI）
  register({
    name: 'ask-apply',
    usage: 'ask-apply <项目> <id> --answer "回答" [--question "提问"] [--model 模型] [--at ISO时间] '
      + '[--answer-file 路径] [--as-child] [--child-id id] [--json] [--dry-run]',
    options: ['answer', 'question', 'model', 'at', 'answerFile', 'asChild', 'childId', 'json'],
    desc: '把一次 AI 问答落进节点（**一次原子写**完成三件事）：追加 `qa` 记录（`{q,a,at,model?}`，'
      + '追加不覆盖、完全相同的条目幂等）、把带来源标记与时间的问答追加到 detail 末尾（HTML 存储）、'
      + '`--as-child` 时再建一个子节点（标题取回答首行截断、详情放全文）。'
      + '空回答**响亮拒绝**（不许落一条空记录）。`--at` 由调用方给（界面上显示的时间就是落盘时间）',
    fn: loadFile('qa').askApply
  });

  // 导入导出
  register({ name: 'import-md', usage: 'import-md <项目> <md文件> [--parent id] [--force] [--dry-run] [--json]', options: ['parent', 'force', 'json'], desc: '从 Markdown 导入节点（追加到 parent）。**第一个标题之前的正文（前导正文）不会丢**，落点由父节点决定：父节点**没有 `items`** ⇒ 前置进它的 `detail`（`前导 + \\n + 原 detail`，原有内容一个字节都不覆盖）；父节点**有 `items`**（已条目化）⇒ 作为**首条条目**插进 `items[0]`，`detail` 随之按 `renderDetail(items)` 重建（条目化节点上 `detail` 是派生缓存，真源是 `items`）。父节点已是**坏数据**（`detail` 与 `renderDetail(items)` 不一致）或 `items` 不是数组时**响亮拒绝并给出两条真出路**（换父节点 / 先 `item-add` 再导），盘上零改动 —— 规则全文见 docs/ITEM-MODEL.md §2.1。**同一份来源默认只导一次**：本命令会给导入的子树的根写上 `origin`（来源路径 + 内容指纹，见 docs/DATA-FORMAT.md §2.8），再次导入同一 `src`+`sha256` 会**被拒并指名**上一次导到哪去了 —— 真的想要第二份就加 `--force`（那是有意的重复，不是手滑）。`--dry-run` 与真跑**同一份判据**（写盘前校验也一起跑：预览说能成 ⇒ 真跑必能成，真跑必失败 ⇒ 预览也必失败）。`--json`：机器可判的一份（`{ok,command,project,parent,nodes,themes,preamble,source,resourceRefs}`），与文本回档**同一份读数**；**两跑逐字节相同**（键序固定、无时间戳、无耗时、无绝对路径 —— 节点 id / 资源新文件名 / 试过的候选路径**不进**，它们的完整内容仍在文本回档里）', fn: loadFile('project').importMd });
  register({ name: 'import-project', usage: 'import-project <新项目名> <文件.md|.txt|.docx|.pdf> [--title 标题] [--dry-run] [--json] [--force]', options: ['title', 'json', 'force'], desc: '功能 5a：**从大文档建一个新项目 + 一棵新树**（md/txt/docx；PDF **有书签走书签、无书签自动回退文字层**，两样都没有才响亮拒绝）；1 级标题成为顶层主题；一次原子写入，失败不留半个项目；--dry-run 只预览格式/规模/前几个标题与来源、不写盘（并如实报"这份文档已经导过了"）；入参是**目录**或路径读不了时**响亮拒绝并给出路**；**同一份来源默认只导一次**（`origin.src`+`origin.sha256` 全库比对，重复会拒绝并指名是哪个项目导的）—— 真的想再建一棵就加 `--force`', fn: loadFile('project').importProject });
  register({ name: 'import-dir', usage: 'import-dir <新项目名> <目录> [--title 标题] [--ext md,txt] [--max-files N] [--vault|--no-vault] [--dry-run] [--json] [--force]', options: ['title', 'ext', 'maxFiles', 'vault', 'noVault', 'json', 'force'], desc: '批 5：**整库导入 —— 把一个文件夹的结构镜像成一棵树**（每一级子目录 = 一个容器节点，每个文件 = 该容器下的一个文件节点，标题取**文件名去扩展名**，文档自己的标题在它下面）。默认导 `.md/.txt/.docx/.pdf/.m3u8`（`--ext` 覆盖，只许写真的能导的扩展名）；隐藏文件/`.git`/`node_modules`/符号链接/空目录/无读权限/不支持的扩展名**一律跳过并逐类计数**（报告给"导入了 N 个文件 / 跳过 M 个（按原因分组）"，**不许静默**）；**【20261043】目录总量没有上限**：超过**单批线**（`MAX_IMPORT_BATCH_MB` / `MAX_IMPORT_BATCH_FILES`，数值见常量）只**按顶层子树分批**（每批一行进度 + `--json` 的 `batching`），**不是拒绝**；拒绝线只剩文件数 `--max-files`（默认 200，管的是"人还能不能核对结果"）。**视频目录**：`.m3u8` 当**视频入口** —— 节点 + 字段 `localPath` 指向本机那份播放列表（点开交给系统默认程序，**不内嵌、不拷贝**）+ 一句大概的详情（分片数/时长）；HLS 包里的**分片/密钥/索引**（`.ts`/`.key`/`*.m3u8.bak`）按「视频分片/密钥/索引」一类跳过 —— 判据**两侧都成立**才算分片（名字像 + 在 HLS 包里），所以工程里真的 `.ts` 源码绝不会被吞掉；目录节点与文档节点同样带 `localPath`（指向真实目录/文件）；**一次原子写**，失败不留半个项目；`--dry-run` 只出报告、绝不写盘（并如实报"会分几批"与"这个目录已经导过了"）；**幂等**：项目根记**目录清单指纹**（同一个目录重复导 ⇒ **整体拒绝**并指名）、每个文件节点记自己的来源指纹（同一个文件被别的命令导过也拒绝）—— 确实要第二份就加 `--force`。'
      + '【W12】**Obsidian 库直进**：目录里有 `.obsidian/`（或显式给 `--vault`）时多走一段**本地解析（零 LLM、零 token）** —— '
      + '① `[[页]]` / `[[页|别名]]` / `[[页#标题]]` 三类 wiki 链接接成**关联**：落点就是既有的 `links[]`'
      + '（`{ project: <本次项目>, id: <目标节点> }`，带 `#标题` 时指到那篇笔记里**对应的标题节点**，'
      + '`caption` 记原样写法与别名）；`![[图.png]]` 这类附件/图片嵌入走**既有资源管线**（与 `add-image` 同一处）。'
      + '② frontmatter 的 `tags` / `tag`（含 `#a` 写法）落到**该笔记文件节点的 `tags`**（与 `--tags` 同一套标签机制），'
      + '`aliases` / `alias` 参与**链接解析**（`[[别名]]` 能指到那篇笔记）。'
      + '③ **断链 / 同名多篇 / 附件没落成**一律**逐条点名**（并入跳过清单），**绝不写悬空链接**。'
      + '④ 附件目录 `assets/`、`attachments/` 按 P0 边界不导（附件本身属 P1）。'
      + '`--no-vault` = **显式关掉**（库目录里也只想拿结构时用）⇒ 与从前**逐字节相同**。'
      + '**不做**：笔记嵌入的正文合并（transclusion）、反向同步（本工程 → Obsidian）、daily notes 与插件语法；'
      + '`[[页#^块引用]]` 这类认得出但转不了的按"逐条点名"处理。', fn: loadFile('project').importDir });
  register({
    name: 'merge-project',
    usage: 'merge-project <目标项目> <源项目> [<源项目…>] [--parent <id>] [--links keep|repoint] '
      + '[--group-id <id>] [--dry-run] [--json]',
    options: ['parent', 'links', 'groupId', 'json'],
    desc: '**把若干个已有项目整棵并进一个已有项目**（唯一的跨项目"搬整棵树"入口；`move`/`clone` 都只收一个项目名，'
      + '`import-*` 建的是新项目）。每个源项目成为目标里的**一个分组节点** —— 而且它就是**源项目的根节点本身**，'
      + '只把 id 换成确定性的 `merge-<源项目名>`（全库 9 个项目的根 id 都是 `root`、根节点上只有 '
      + '`{id,topic,expanded,children}`、且全库**没有任何** links/assoc/anchors 指向 `id===\'root\'`）⇒ 换这一个 id '
      + '不可能改指任何边。**其余每一个 id 一律逐字带走、绝不重签发**：id 是 `links[]` / `assoc.members[]` 的唯一键，'
      + '重签发就是静默改指或改悬空（照 `clone --repoint-items` 的先例）。`origin` 逐字原样带走（溯源不重算）。'
      + '`--parent` 缺省 `root`（每本书成为目标的一个顶层主题）。`--links`：默认 `keep` = 边一个字节都不改'
      + '（源项目**默认保留** ⇒ 跨项目边不悬挂）；`repoint` = 把"指向本次也合并进来的源项目"的边改指到目标项目内'
      + '**同 id** 的节点（根改指那个分组节点），**每一条都逐条核验**目标 id 在源里真实存在，任一条不过 ⇒ '
      + '整条命令拒绝并点名，**绝不按序号猜**。**幂等**：`merge-<源项目名>` 已存在且该源全部非根 id 都已在目标里 ⇒ '
      + '拒绝并指名上一次合并落到哪个节点（判定键不用 `origin.src+sha256`：合并的输入是一个项目而不是一份文件，'
      + '而携带的 id 逐字相同，比指纹更硬）；**没有 `--force`**（再写一份必须重签发 471 个 id，那正是被禁止的）。'
      + '**一次原子写**（全源都验过才动盘，失败不留半个合并）；`--dry-run` 与真跑**同一份判据**（同一个函数 + 同一份'
      + '写盘前校验 ⇒ 预览说能成，真跑必能成）。**不合并** `data.assoc` / `data.bindings` / 未知节点字段 / '
      + '`meta.formatVersion` 与目标不同的源 —— 一律**拒绝并点名**，绝不静默丢。**不删源项目**、也不提供删；'
      + '撤销是一条既有命令：`remove <目标项目> <分组节点id>`。',
    fn: loadFile('merge').mergeProject
  });
  register({
    name: 'export-md',
    usage: 'export-md <项目> <输出目录> [--format heading|list] [--with-detail]',
    options: ['format', 'withDetail'],
    desc: '导出为文件夹：<项目>.md + assets/ + attachments/（v0.16 起）。'
      + '**读向导出**（给编辑器 / 人 / AI 读）—— 保证"读得懂、不静默丢"，**不保证** '
      + 'export-md → import-md 往返等价（往返与跨机迁移是 export-json 的职责）；'
      + '本命令**不**为往返发明标记语法（那会变成第二份数据格式）。'
      + '导出的不只是标题树：① 条目层 items[] 展开成该节点下的 `1.` 有序子列表，'
      + '行尾括注 = 核验状态 · 出处 · 条目标签（**未核也显示**：只写"已核"的话，'
      + '读者分不清"这条未核"与"这行丢了标注"）；② 节点 tags 作为行内 `#标签`；'
      + '③ localPath 作为行内**路径原文** + 失效说明（它按契约是本机绝对路径 ⇒ 恒不在导出目录内，'
      + '写成链接只会得到一个"点了没反应"的链接，反而说不清为什么打不开）；'
      + '④ 有 items 的节点**不导** detail（它逐字节等于 renderDetail(items)，'
      + '导两遍会让读者不知道哪份是真源）。'
      + '`--with-detail` **只管** detail，上面四样一律不受它控制（它们是结构与标注，不是正文长文）。'
      + '不导出（读向不需要，要全的用 export-json）：节点/条目 id、at/by、supersededBy、'
      + 'qa[] 原始结构、links[]、origin、expanded',
    fn: loadFile('project').exportMd
  });
  register({
    name: 'bind-sync',
    usage: 'bind-sync <项目> [--bind --dir <目录> --mode flat|mirror --include <模式,…> --ignore <模式,…> '
      + '--ext <扩展名,…> --debounce <毫秒> --id <绑定id>] [--binding <绑定id>] [--pause|--resume|--unbind|--list] '
      + '[--watch-dirs] [--forget-snapshot] [--confirm-deletions] [--check] [--all] [--json] [--dry-run]',
    options: ['bind', 'dir', 'mode', 'include', 'ignore', 'ext', 'debounce', 'id',
      'binding', 'pause', 'resume', 'unbind', 'list', 'watchDirs', 'forgetSnapshot', 'confirmDeletions', 'check', 'all', 'json'],
    desc: '【R4】**绑定工作区文件夹 → 定时/有变化就同步进思维导图**（零 token：纯本地文件事件 + 字符串处理，'
      + '**不经 LLM**）。形态：不带开关 ⇒ **同步一次**（增量：按 mtime/大小只处理变过的文件）；`--bind --dir <目录>` '
      + '新建一条绑定；`--pause` / `--resume` / `--unbind` 暂停/继续/解绑（**都只影响"要不要同步"，已导入的节点一个都不动**）；'
      + '`--list` 只看状态。**三条纪律**：① **界面有未保存编辑 ⇒ 本轮一个字节都不写**（回显报 `blocked-dirty`，'
      + '下一轮自己再来 —— 否则你保存时会撞冲突）；② **删除/改名只产出"待确认"提议，绝不自动删节点**（改名 = 新增 + 提议删旧）；'
      + '③ **转不了的文件逐条点名**进"未转换"清单（不静默跳过、也不拖垮同一批里别的文件）。'
      + '**`--confirm-deletions` = 确认流**（排期第⑥步）：把**读得到的提议**逐条列出来（名字 / 来源文件 / 来源节点）'
      + '并交给引擎那**一条既有**出口（`plan.confirmedNodeIds`）⇒ 只删被确认的那些；'
      + '未确认之前**盘上一个节点都不少**。是一条 fail-closed 的路：目录读不到 / 旁路快照读不出来 / 提议里'
      + '读不到对应节点 ⇒ **响亮拒绝**，一个节点都不删（读不到就不猜）；没有提议时是**幂等空转**（不报错，但它说清楚"一个都没删"）。'
      + '导入复用**同一条**既有管线（`import-dir` 的 `docToOutline` + `markdownToTree` + 资源引用解析），本命令不写第二套转换。'
      + '扫描快照落在**旁路文件** `<项目目录>/.bindings.json`（可随时删；丢了会从树里的 `origin` 重建，不会重复建节点）—— '
      + '**不进项目数据**，所以守护进程不会把项目 JSON 搅脏；`--forget-snapshot` 那道"丢掉重来"同理'
      + '（重读全部文件、按 `origin` 接回各文件的节点；代价是快照里那些"待确认"的提议一起没了）。'
      + '**一个文件在树里最多一个节点**：快照丢了、或者"提议删过的文件又回来"时，计划先问一句"树里已经有它的节点了吗"'
      + '（判据 = 快照里那条提议点过名的 `nodeId`，或树里 `origin.src` 现算出的那份对应关系）'
      + '⇒ 认得出就**就地更新**（读数是每行的 `reconnected` / `reconnectedList`），认不出才当新增；'
      + '文件回来时那条提议随之**撤回**（前提"盘上没了"已经不成立），不必等确认、也绝不会先多一个同名节点。'
      + '事件驱动由主进程守护（`fs.watch` 递归 + 防抖 + 低频巡检兜底），'
      + '应用开着才守护',
    fn: loadFile('project').bindSync
  });
  /* 【LP】`learn-path` —— **学习链路（Learning Path）**：若干本已入库的书 ⇒ 一条**有序**的链路 ⇒
   * 落成一个**新项目**（判据与排序全在 `src/learn-path.js`；设计稿在 `.review/20261020-LP-学习链路/`）。
   * 与 `R8` 的两种产物（无序图谱 / 无序新树）**不是同一个东西**：那两种都没有"顺序"这一维，
   * 而这条命令的全部价值就在顺序上（判据 = 无环 + 每步为什么排在这）。
   * ⚠️ 它是**写命令**（新建项目）⇒ 必须同时登记在 `cli/core.js` 的 `WRITE_COMMANDS`（`--idem`）
   * 与 `DRY_RUN_COMMANDS`（`--dry-run`）两处；不登记的话前者把它当只读命令拒掉、后者报"不写盘"。 */
  register({
    name: 'learn-path',
    aliases: ['lp'],
    usage: 'learn-path <项目…> [--out <新项目名>] [--order 项目,…] [--shape book|affinity] [--propose-seams [--per-concept n] [--max-terms n] [--seams c01,i02]] [--limit n] [--title 标题] [--force] [--json] [--dry-run]',
    options: ['out', 'order', 'shape', 'proposeSeams', 'perConcept', 'maxTerms', 'seams', 'limit', 'title', 'force', 'json'],
    desc: '【LP】**学习链路**：把若干本已入库的书（或若干份有树 + 正文的资料/经验）排成'
      + '**一条有序的链路**，落成一个**新项目**（`projects/<--out>/`）：步骤顺序 = `children` 顺序，'
      + '每步的 `links[]` 指回原书节点，`detail` 里写着"为什么排在这"。**输入只读**（生成前后对'
      + '输入项目逐字节对拍，任一字节不同即响亮失败）。'
      + '**有序从哪来**（封闭四档，写在每步的 `why.kind` 里）：`chapter-order` 书内章序（权威）、'
      + '`explicit-prereq` 人工标注的显式前置（权威：`links[].caption` 以「前置：」开头）、'
      + '`term-affinity` 术语共现导航（**弱** —— 共现是对称的，只决定"下一步学谁"，**不宣布前置**）、'
      + '`mechanical` 确定性兜底序（书序 → 书内序 → nodeId；**机械序，如实标注，不冒充推断**）。'
      + '图只有两种边（书内骨架 + 显式前置）⇒ 共现/兜底**不可能造出环**；真成环时**响亮拒绝并逐条点名'
      + '成环的边**（含声明处 `at`），**一条边都不静默丢**。`unresolvedEdges` 点名"指向非学习单元的'
      + '显式前置"（未生效的前置绝不当没事）。`gaps` = **跳级读数**（这一步引用了路径外的知识点，'
      + '按 outside-path / later / not-a-unit 三档计数）。'
      + '**AI 预算**：单位 = **调用次数**（计数来自调用日志的**条数**，不是自报计数器），'
      + '上界公式见 `src/learn-path.js` 的 `AI_BUDGET.maxCalls`；**本版是纯程序侧切片，maxCalls = 0、'
      + '一次也不调模型**（AI 只留接口位）。'
      + '`--order` 只影响**同分优先**（不覆盖章序与显式前置）；`--out` 缺省 `学习链路-<N>书`，'
      + '已存在则拒绝（覆盖必须显式 `--force`）；`--limit` 只生成前 N 步（`truncated` 如实报）；'
      + '`--json` 给全量报告（含 `sourceIntegrity` 与 `determinism.sha256` —— 同输入两次必须同一个值）。',
    fn: loadFile('learn-path').learnPath
  });
  register({ name: 'export-json', usage: 'export-json <项目> <输出.json>', options: [], desc: '导出为 aimap 单文件（图片 base64 内嵌，可移植）', fn: loadFile('project').exportJson });
  register({ name: 'export-html', usage: 'export-html <项目> <输出目录>', options: [], desc: '导出为静态站点（index.html + assets/，可分享部署；相关知识点已内联为可跳转链接）', fn: loadFile('project').exportHtml });
  register({ name: 'import-json', usage: 'import-json <aimap.json> [--name 项目名] [--json]', options: ['name', 'json'], desc: '从 aimap 单文件导入为新项目（解包图片）。`--json`：机器可判的一份（`{ok,command,project,nodes,images,files,assets,assoc,source}`，与文本回档**同一份读数**；`source` 只给文件名 + 内容指纹 ⇒ **不含绝对路径**）；**两跑逐字节相同**（键序固定、无时间戳、无耗时）。⚠️ 本命令**没有** `--dry-run`：它按设计走裸 `store.write`（见 docs/ARCHITECTURE.md §4b 的"接线边界"），中央短路拦不住 ⇒ 给那个开关只会得到一份"说没写、其实写了"的假报告；要看它会建成什么样，把 `AI_MINDMAP_PROJECTS_DIR` 指到临时目录先真导一次', fn: loadFile('project').importJson });
  /* 【W15】`import-grade` —— **导入分档（`IG`）**：每份带 `origin` 的导入，判它的产物**是不是源文的确定性函数**。
   * 判据全在 `src/import-grade.js`（把源文**重放**一遍导入器 → 与盘上子树按标题序列做多重集对齐）；
   * 本命令只做"定扫描面 → 读盘 → 调它 → 排输出"，**一行判据都不重写**。
   * **零写盘** ⇒ 不进 `WRITE_COMMANDS` / `DRY_RUN_COMMANDS`（两张手写清单都不用碰，`cli/core.js` 零改动）；
   * **零时钟零随机 + 显式排序** ⇒ `--json` 两跑逐字节相同。
   * 扫描面必须显式：**默认排除探针项目**（并打印排除了几个）、`--only` / `--project` 锁死、`--json` 带 `scope` ——
   * 否则别人的 `cli-integration` 在 `projects/` 下瞬时造的 `it-probe-*` / `imp-probe-*` 会让读数在两跑之间变化
   * （`W3` / `W7` 都撞过同一件事；本命令的探针前缀表**有意与 `scripts/cli-integration.js` 的 `PROBE_PREFIX` 同源**，
   *  由 `tests/import-grade.test.js` 读那个源文件逐条对齐 —— `cli/` 不许 require `scripts/`（S1 单向依赖））。 */
  register({ name: 'import-grade',
    usage: 'import-grade [<项目>] [--project 项目名] [--all] [--only 子串] [--limit n] [--include-probe] [--json]',
    options: ['project', 'all', 'only', 'limit', 'includeProbe', 'json'],
    desc: '【IG】导入分档读数（只读、零写盘）：每份 `origin` 源文件判 `clean`（与重放导入逐条全等）/`rewritten`（有节点在源文里找不到，逐条点名）/`grown`（导入后长过节点 ⇒ **不出分**：那时"本次导入的产物"没有边界）/`src-gone`/`unreadable`/`unknown-tool`，并给**可复算**的 precision / recall（**零模型**：对照组就是它自己）。'
      + '**默认排除探针项目**（`it-probe-*` / `imp-probe-*` / `it-s<N>-`，并打印排除了几个），`--include-probe` 放回；`--only` / `--project` 锁扫描面；`--json` 带 `scope`（这份读数覆盖了谁）。'
      + '**它是读数不是门禁**：退出码恒 0（除非命令自己出错），红/绿由别的判据管（与 `health` 同一档口径）。',
    fn: loadFile('import-grade').importGrade });

  // 图片与附件
  register({ name: 'add-image', usage: 'add-image <项目> <id> --file 图片 --caption 备注 [--source 出处] [--tags a,b] [--dry-run]', options: ['file', 'caption', 'source', 'tags'], desc: '给节点添加图片（复制进 assets/）', fn: loadFile('assets').addImage });
  register({ name: 'remove-image', usage: 'remove-image <项目> <id> <相对路径 assets/x.png> [--dry-run]', options: [], desc: '移除节点上的图片引用', fn: loadFile('assets').removeImage });
  register({ name: 'assets', usage: 'assets <项目> [--json]', options: ['json'], desc: '列出项目全部图片及 caption', fn: loadFile('assets').assets });
  register({ name: 'add-file', usage: 'add-file <项目> <id> --file 附件 --caption 备注 [--source 出处] [--dry-run]', options: ['file', 'caption', 'source'], desc: '给节点添加附件文件（复制进 attachments/，md/pdf 可内预览）', fn: loadFile('assets').addFile });
  register({ name: 'remove-file', usage: 'remove-file <项目> <id> <相对路径 attachments/x.md> [--dry-run]', options: [], desc: '移除节点上的附件引用', fn: loadFile('assets').removeFile });
  register({ name: 'files', usage: 'files <项目> [--json]', options: ['json'], desc: '列出项目全部附件及 caption', fn: loadFile('assets').files });

  // 界面控制（给**外部 AI 与内置 DSH 侧栏**用；人类用界面上的两个 ✕，不需要调它）
  // 两个方向各关一半：sidebar-only 关掉导图页（**真卸载这一页**）留侧栏；dsh-sidebar 留主界面关侧栏。
  register({
    name: 'sidebar-only',
    usage: 'sidebar-only <on|off> [--json]',
    options: ['json'],
    desc: 'on = 关掉左边思维导图页（**真卸载这一页**：内存释放、主窗口只剩占位页），DSH 侧栏继续可用；'
      + 'off = 重新加载导图页（回到上次的项目与侧栏停靠宽度）。⚠️ 有未保存编辑时 on 会被**拒绝**'
      + '（报错带原因、不弹模态框）—— 先让人保存，或让人点界面上的 ✕（那条路会先问「保存后关闭」）。无回执即报错（界面没在跑）',
    fn: loadFile('ui')['sidebar-only']
  });
  register({
    name: 'dsh-sidebar',
    usage: 'dsh-sidebar <on|off> [--json]',
    options: ['json'],
    desc: 'on = 打开侧栏 DSH；off = 关掉侧栏 DSH（连服务一起停、侧栏视图**销毁**；主界面与项目数据不受影响）。方向与 sidebar-only 相反',
    fn: loadFile('ui')['dsh-sidebar']
  });
  register({
    name: 'dsh-status',
    usage: 'dsh-status [--json]',
    options: ['json'],
    desc: '**只读**诊断：侧栏实况（可见性/总占宽/窄宽模式/是否横向溢出/内核右栏与自动加宽状态）。不改状态、不含 url/token',
    fn: loadFile('ui')['dsh-status']
  });
  register({
    name: 'dsh-prefill',
    usage: 'dsh-prefill "<文本>" | dsh-prefill --file <路径> [--json]',
    options: ['file', 'json'],
    desc: '把一段文本送进 DSH 侧栏的输入框（**不代替你发送** ✗ —— 侧栏按了发送才进它的会话历史）；等主进程**回执**才报成功 ✓；失败会给出原因（侧栏没开/服务没跑/找不到输入框）',
    fn: loadFile('ui')['dsh-prefill']
  });
  /* 【W11 / 功能代号 `DM`「草稿图」】AI 产出先进一个**临时**小窗给人看，人再决定并入/丢弃。
   * 与上面四条的分工：那四条驱动**已有界面**；这一条只**新增一个窗口装新内容**，对主图零写入。
   * 判据面：草稿窗是主进程内存里的对象（不落盘）⇒ 断言在 `scripts/smoke/55-草稿图.js`。 */
  register({
    name: 'draft-map',
    usage: 'draft-map --file <树.json> [--source 说明] [--json]',
    options: ['file', 'source', 'json'],
    desc: '把一棵树（`{topic, detail?, children?}`，也接受内联 JSON 文本）送进一个**临时导图小窗**：'
      + '置顶、按内容定窗口大小、**不落 projects/**、关窗即弃；人在窗口里决定「并入主导图（选落点）」'
      + '或「丢弃」。并入 = CLI `apply` 一次原子写 + 回读，且同指纹**幂等**拒绝'
      + '（⚠️ 与 `sidebar-only` 同一族：**无回执即报错**，界面没在跑就非 0 退出）',
    fn: loadFile('ui')['draft-map']
  });
  /* 【W21 / 功能代号 `AP`「指给你看」】让 AI **指挥界面做只读视图动作**：打开某篇笔记 / 打开关联视图。
   * 与 `draft-map` 的分工（两句都要读）：那个装**还不存在的数据**（一棵草稿树进临时小窗）；
   * 这个**指挥已有数据**做视图动作（树上的节点被选中/高亮，数据一个字节不动）。
   * 零写盘 ⇒ **不在** `WRITE_COMMANDS` / `DRY_RUN_COMMANDS` 里（那两个清单是"会改盘"的登记处）。 */
  register({
    name: 'locate',
    usage: 'locate <项目> <节点id> [--open] [--json]',
    options: ['json', 'open'],
    desc: '**检索的闭环**：打印该节点的父链路径（项目 › … › 自己）/ 是否叶子 / 一行摘要。'
      + '`--open` 时通过**控制通道**让正在运行的界面定位到它（与 point --mode note 同一条协议，不另写一套）；'
      + '界面没在跑 ⇒ **明确报错**（无回执 ≠ 成功）。零写盘',
    fn: loadFile('ui').locate
  });
  register({
    name: 'point',
    usage: 'point <项目> <节点id> [--mode note|related] [--json]\n       point <项目> --mode highlight --ids <id1,id2,…> [--json]',
    options: ['mode', 'json', 'ids'],
    desc: '**指给你看**（`AP`）：让正在运行的界面做一件**只读视图动作** —— '
      + '`--mode note`（默认）= 打开那篇笔记（选中 + 展开祖先链 + 详情框显示它）；'
      + '`--mode related` = 打开它的关联视图（高亮本节点与关联节点、其余虚化、视口缩放到框住）。'
      + '⚠️ 只作用于界面**当前打开的那个项目**：项目不符会被界面**拒绝并点名两个项目名**'
      + '（本命令不切项目：切项目会丢界面上未保存的编辑）；**无回执即报错**（界面没在跑就非 0 退出）；'
      + '**零写盘**（不读 projects/**、不调 mutate/write，界面侧调的是不写盘的两个渲染层函数）',
    fn: loadFile('ui').point
  });

  // 跨项目链接
  register({ name: 'link', usage: 'link <项目> <id> --to 目标项目 --id 目标id [--item 目标条目id] [--caption 说明] [--dry-run]', options: ['to', 'id', 'item', 'caption'], desc: '添加跨项目链接（`--item` ⇒ 边指向**目标节点里的某一条条目**，即 `{project,id,item}`）。**重复添加同一条边**（同项目/同目标/同条目）分三种结局，回显可分辨：省略 --caption/--item ⇒ **保留**原有值（幂等，回显「无变化」且不写盘）；显式给新值 ⇒ **覆盖**（回显「已更新链接」并写出 旧 → 新）；显式 `--caption ""` / `--item ""` ⇒ **清空**那一层（回显「已更新链接（caption 清空 / item 清空）」）。⚠️ 只写 `--caption` / `--item` 不给值会被**响亮拒绝**；目标节点在、但 `--item` 那条条目不在 ⇒ **拒绝并点名**（绝不造出"节点在、条目不在"的悬挂引用）。⚠️ **人手里敲不出"显式空串"**：PowerShell 会把裸 `""` 从 argv 里**抹掉** ⇒ `--caption ""` / `--item ""` 根本到不了命令（实测：argv 里只剩 `--caption` / `--item`，被解析成 `true`，随后被上面那条**响亮拒绝**）。要清空请用**等号形式** `--caption=` / `--item=`（PowerShell 里**加引号没用** —— 实测 `""` 同样被抹掉）。这是**外壳**（shell）的行为，**不是**本命令的行为：命令本身照旧支持"显式空串 = 清空"', fn: loadFile('links').link });
  register({ name: 'unlink', usage: 'unlink <项目> <id> --to 目标项目 --id 目标id [--dry-run]', options: ['to', 'id'], desc: '移除跨项目链接（指向该目标的边一律移除，含条目级的）', fn: loadFile('links').unlink });
  register({ name: 'links', usage: 'links <项目> [--json]', options: ['json'], desc: '列出项目全部跨项目链接（条目级的边多 `item` 字段并写成 `目标/节点#条目`；`--json` 另有 `itemEdges` 计数 —— **只增字段**，节点级的边形状不变）', fn: loadFile('links').links });
  register({ name: 'links-prune', usage: 'links-prune <项目> [--nodes a,b] [--items a#i-1,b#i-2] [--dry-run]', options: ['nodes', 'items'], desc: '清理悬空链接（目标已不存在，修好悬挂链接导致的校验红）。**条目级与节点级同一处判据**：节点整个不在了、或**节点还在但那一条条目已被删**，都会被抓出来剪掉，并在报告里**分开点名**（后者单独列出）；`--items 节点id#条目id` 是等价的精确档。`--nodes a,b` 是**按节点 id 的强力档**：**不比对项目名** ⇒ 链接指向**别的项目**里同名 id 的节点时**也照样剪**（删节点时正是要这个），且**含**精确指到它某一条目的边（即"含条目级"）', fn: loadFile('links').linksPrune });

  // 引用关系（backlinks / related 已在下方「引用关系」区登记，此处只加 orphans）
  register({ name: 'orphans', usage: 'orphans <项目> [--json] [--content-only] [--limit n]', options: ['json', 'contentOnly', 'limit'], desc: '关系审计：列出无任何引用关系的节点，并区分「含内容待处理」与「纯结构正常」', fn: loadFile('relations').orphans });
  register({ name: 'mentions', usage: 'mentions <项目> [--json] [--min-length n] [--include-structural] [--cross] [--limit n]', options: ['json', 'minLength', 'includeStructural', 'cross', 'limit'], desc: '未链接提及：正文提到了某节点却没建 links（orphans 的另一半，告诉你"该往哪连"）；--cross 扫描跨项目两个方向', fn: loadFile('relations').mentions });
  /* 【W16 / 功能代号 `CC`「概念目录」】概念提取（**不是**关系查询：见 cli/commands/relations.js 里
   * `contents` 的注释）。判据、`count` 口径与「概念索引」的生成全在 `src/mentions.js` 的
   * `conceptCatalog` / `indexBranch`；`--apply` 的写盘走 `ctx.mutate`（dry-run / 幂等键 / 写盘前校验
   * 全在同一管道）。`--json` 的字段只增不改，故列「演进中」（`docs/EXTENSIONS.md` §1.2）。 */
  register({
    name: 'contents',
    usage: 'contents <项目> [--json] [--depth N] [--parent <id>] [--min-count N] [--apply] [--dry-run]',
    options: ['json', 'depth', 'parent', 'minCount', 'apply'],
    desc: '概念目录（`CC`）：把树聚合成**按书内出现顺序**排的概念清单（同名合并、每条带落点 id 与路径），'
      + '可 `--apply` 一键补成「概念索引」分支（挂在 `--parent` 下，缺省 root；**幂等**，重复跑就地更新、'
      + '清单没变则一个字节都不写）。「概念」的判据可复算：概念名 = 标题去章节号前缀（`1.1 收包` → `收包`，'
      + '`802.11` 这类不会被误吃）· 同名（大小写折叠）合并 · `count` = 落点数 + 正文提及数，'
      + '**提及与 `mentions` 共用同一份命中计算**（`src/mentions.js` 的 `findMentions`）；'
      + '纯分组容器（无正文/无标签/无链接但有子节点）不算概念。`--parent` 限定作用域子树、'
      + '`--depth N` 限定层数、`--min-count N` 只留出现 N 次以上的概念。'
      + '**它不从 `tags` 派生**：标签是跨书共享的 39 词受控词表（`docs/TAGS.md`），'
      + '本书的概念数是数百个 —— 两者粒度与范围都不同，`tags` 只作为附加列随每条概念带出',
    fn: loadFile('relations').contents
  });

  // 关联笔记（N 元实体；界面里是「相关知识点」区可打开的二级页面）
  register({ name: 'assoc-list', usage: 'assoc-list <项目> [--node <id>] [--json] [--raw]', options: ['node', 'json', 'raw'], desc: '列出关联笔记（--node 看该节点**所属**的与**锚在**它的；--raw 附带原始实体）', fn: loadFile('assoc').assocList });
  register({ name: 'assoc-add', usage: 'assoc-add <项目> --members a,b,c | --anchor "项目/节点id#text:关键词" [--anchor …] [--title 标题] [--note html | --note-md markdown] [--kind note|canvas --canvas-project <画布项目>] [--id id] [--force] [--dry-run]', options: ['members', 'title', 'note', 'noteMd', 'id', 'force', 'anchor', 'kind', 'canvasProject'], desc: '新增关联笔记（成员 ≥2 **或** 锚点 ≥1；跨项目写 项目/节点id；锚点语法 `#tag:工具` / `项目/节点id#text:关键词` / `项目/节点id#item:条目id`）', fn: loadFile('assoc').assocAdd });
  register({ name: 'assoc-edit', usage: 'assoc-edit <项目> <assocId> [--title 标题] [--note html | --note-md markdown] [--clear-note] [--members a,b,c] [--anchor …] [--clear-anchors] [--dry-run]', options: ['title', 'note', 'noteMd', 'clearNote', 'members', 'anchor', 'clearAnchors'], desc: '修改关联笔记的标题/成员/锚点/笔记内容', fn: loadFile('assoc').assocEdit });
  register({ name: 'assoc-remove', usage: 'assoc-remove <项目> <assocId> [--dry-run]', options: [], desc: '删除关联笔记', fn: loadFile('assoc').assocRemove });
  register({ name: 'assoc-prune', usage: 'assoc-prune <项目> [--nodes a,b] [--dry-run]', options: ['nodes'], desc: '清理关联里已不存在的成员（修好悬挂成员导致的校验红）；**锚点只报不剪**', fn: loadFile('assoc').assocPrune });

  // 校验与工程
  register({ name: 'validate', usage: 'validate <项目|json文件> [--json] [--anchors]', options: ['json', 'anchors'], desc: '校验项目数据格式（含悬挂链接与悬挂关联成员）；--anchors 额外判"笔记锚点失效"（默认不判：它是写盘闸门，弱判据判红会让项目变只读）', fn: loadFile('project').validate });
  register({ name: 'validate-all', usage: 'validate-all', options: [], desc: '校验 projects/ 下全部项目', fn: loadFile('project').validateAll });
  register({ name: 'ui-state', usage: 'ui-state [<项目>] [--json]', options: ['json'], desc: '查界面是否有未保存编辑（写前协调：dirty 时先请用户保存再动笔）', fn: loadFile('project').uiState });
  register({
    name: 'changes',
    usage: 'changes [<项目>] [--since <rev|版本号>] [--json] [--limit n]',
    options: ['since', 'json', 'limit'],
    desc: '变更可见性（只读，多路同时编辑的**事前避让**）：最近是谁、什么时候、改了哪些对象。'
      + '--since <锚点> 回答"自这一版以来改了什么"，锚点取 `changes <项目> --json` 的 version 或 rev'
      + '（⚠ `read --json` 不含 version）。'
      + '⚠ 答不出来时**报错并非 0 退出**（锚点滑出窗口 / 本机无日志）—— 那**不等于"没有变更"**',
    fn: loadFile('changes').changes
  });

  /* 【`TL`「时间线」· 台账 `W2`】节点级的"最近改了什么"（**只读**）。
   * 与上面 `changes` 的分工写在这里（最容易混的一对）：`changes` 列**写入事件**（谁/何时/改了哪些对象，
   * 按 rev 排，为了并发避让）；`timeline` 列**笔记**（哪个节点、何时，按时间排，为了"看看最近做了什么"）。
   * 两者读同一份 `.changes.jsonl`、共用同一份投影（`src/changes.js` 的 `lastTouchedByNode`）。
   * ⚠️ 它是**只读**命令：不进 `cli/core.js` 的 `WRITE_COMMANDS`、不记热度 ⇒ `--json` 两跑逐字节相同。
   * ⚠️ 相对 `--since 7d` **必须**配 `--now <ISO>`：本命令不读墙钟（读墙钟 ⇒ 两跑不同 ⇒ 判据当场破）。 */
  register({
    name: 'timeline',
    usage: 'timeline [<项目>] [--since <ISO|Nd|Nh|Nm|Nw>] [--now <ISO>] [--limit n] [--json] [--created]',
    options: ['since', 'now', 'limit', 'json', 'created'],
    desc: '时间线（只读，`TL`／台账 `W2`）：**哪些笔记最近被改过**，按时间新→旧。'
      + '不给项目名 ⇒ 全库（与 `changes` 同一形态）。时间来源 = 变更日志（`'
      + changesSpec.FILE_NAME + '`，唯一写盘出口顺带产生）：'
      + '窗口内出现过的节点给**精确**时间（`atSource:"changes"`）、没出现的只知"**早于**窗口起点"'
      + '（`before-window`，给上界不给假时间）、本项目没有日志则 `unknown` —— '
      + '三档**都可分辨**，且 `summary` 逐档计数（"时间未知"绝不静默消失）。'
      + '⚠ 节点上没有 `updatedAt` 这类字段（`src/schema.js` 的契约表 15 项里没有），'
      + '`origin.at` 是**导入**时刻、不是改动时刻 ⇒ 只作 `importedAt` 信息列，不参与排序与判定。'
      + '排序 = `at` 降序 → 项目名升序 → nodeId 升序（`(项目,nodeId)` 全库唯一 ⇒ **同时间戳也有唯一答案**）。'
      + '`--since` 收绝对时间或相对时长（`m`/`h`/`d`/`w`）；**相对时长必须配 `--now <ISO>`**'
      + '（不读墙钟：读墙钟会让两跑结果不同）。`--limit 0` = 不截断',
    fn: loadFile('timeline').timeline
  });

  // 访问热度（热度条第一件：先只做"能读出来" —— 事件日志 + 窗口/排名口径 + 读出来，不碰检索与界面）
  // ⚠️ 窗口天数与档位数**从 `src/heat.js` 现取**（那是唯一一处定义）⇒ 改常量，用法里的数字跟着变，
  //    不会出现"文档写 30 天、代码算 7 天"这种第二份副本。
  register({
    name: 'visit',
    usage: 'visit <项目> <节点id> --channel <通道> [--json]',
    options: ['channel', 'json'],
    desc: '记一次**访问事件**（旁路日志 `' + heatSpec.FILE_NAME + '`，一行一条 JSON、不进 export-json、可随时删；'
      + '**O(1) 追加**：只多写一行，不读全量、不重写文件）。「谁（人/AI）」由 `--channel` 决定，'
      + '**不许调用方自报**；通道权重表只有一处（`src/heat.js` 的 `CHANNELS`），未知通道**响亮拒绝**。'
      + '时间取**写入时刻**（一次访问不该有两个时间 ⇒ 本命令没有 `--at`）。合法通道与权重见报错报文',
    fn: loadFile('heat').visit
  });
  register({
    name: 'visual',
    usage: 'visual <项目> <节点id> [--detail] [--depth n] | visual <项目> --assoc <assocId> [--kind tree|layers] | visual <项目> --selected --port <端口>',
    options: ['json', 'detail', 'depth', 'kind', 'assoc', 'selected', 'port', 'node', 'project'],
    desc: '**从画布内容源直接生成 `mm-visual` 内联块**（只读，不落盘）：把「项目 + 节点子树」/「关联笔记成员」/「当前选中节点」排成阉割版卡片的围栏文本，AI 复制即用，不用手写 JSON。'
      + 'tree 上限 64 节点 / 4 层（超了**截断并写进 stats.truncated**，不静默丢）；`--detail` 把节点详情（或 assoc 的 note）作为卡片里的一支「详情（N 字）」渲染，前 8 段、每段 80 字。'
      + '`--assoc <id>` 取某篇关联笔记的成员；`--selected` 走 `scripts/ui-probe.js` 读界面当前选中（需要应用带 `--remote-debugging-port` 起来，端口用 `--port`，默认 9337）。'
      + '规格不复制：四 kind 写法与上限的唯一权威是插件自述 `dsh-inline-visual/README.md`。**只读**：不写 `projects/`、不改卡片规格与围栏名、不碰 `renderer/` 与 `main.js`。',
    fn: loadFile('visual').main
  });
  register({
    name: 'heat',
    usage: 'heat <项目> [--json] [--limit <n>] [--node <id>] [--derived <summary|keys>]',
    options: ['json', 'limit', 'node', 'derived'],
    desc: '访问热度（只读，**热度条第一件**）：人 / AI 两条榜 + 每节点热度值 + **窗口内样本量**。'
      + '窗口 = 最近 ' + heatSpec.WINDOW_DAYS + ' 天（滚动）；排名在「窗口内被访问过的节点」这个**子集内**做'
      + '（零访问节点不进榜、不参与分位）；热度是**名次**的十档位置（1–' + heatSpec.HEAT_BANDS + '），'
      + '**与次数的绝对值无关**（次数 ×10 而名次不变 ⇒ 热度不变）。AI 侧按通道**加权**（权重表见 '
      + '`src/heat.js` 的 `CHANNELS`），人侧只算「打开详情框」。'
      + '`--derived summary|keys`（**只在 `--json` 里**）另给 **AI 侧的隐藏维度**：`tags` / `sections` / '
      + '`trees` 三组，**全部由节点热度派生**（不是各记一套），每维带 `nodes/visited/events` 样本量；'
      + '`keys` 是最省的一档（只要维度名）。**界面不显示这些维度**（渲染层只画节点自己的两条热度条）。'
      + '每维至多列 20 项（**只截显示**，名次与档位一律按全量算；`total`/`truncated`/`keys` 仍是全量读数）。'
      + '`--node <id>`（**只在 `--json` 里**）另给**这一个节点**的读数 `node`：'
      + '`{heat,bands,rank,visits,listed,reason,sample}` —— 界面两条热度条读的就是它，'
      + '折算（名次→档位→该亮几格）只有一处（`src/heat.js` 的 `heatProfile`）；'
      + '**按全量排名算，不受 `--limit` 影响**（被访问过但没进显示窗口的节点也能取到）。'
      + '⚠ 日志损坏 / 认不出的通道 / 时间乱序 / 未来时间戳 ⇒ **报错并非 0 退出并点名**（不静默当 0）；'
      + '本机没有该日志 ⇒ 明说"没有访问日志"，**不等于"热度为 0"**。`--limit` 只截断显示，'
      + '热度一律按全量排名算',
    fn: loadFile('heat').heat
  });
  /* 【I-5】`docs-gen --check`：把「生成物过期了没」的判定变成**廉价、可随手跑**的一件事。
   * 之前要判同一件事只能跑整条 `G6`（`scripts/doc-facts.js --check`），而它的真值要**现跑一遍
   * vitest**；`--check` 走的是**同一个渲染函数**（`renderCliDoc`）⇒ 判定口径不变、代价只剩几十毫秒。
   * ⚠️ 承重条件：`--check` 与写盘档**共用同一张产物表**（`cli/commands/release.js` 的 `genProducts()`，
   * 表里存的是**函数引用**）—— 否则"比对用的生成器"与"写盘用的生成器"会各自漂移，那就是第二份真值。 */
  register({ name: 'docs-gen', usage: 'docs-gen [--check] [--json]', options: ['check', 'json'], desc: '从 registry 重生成 docs/CLI.md。`--check`：**只比对、绝不写盘** —— 一致 ⇒ exit 0，不一致 ⇒ exit 1 并点名**哪一份生成物、第几行起**不一致（报错形状同 `G6`，含"磁盘这一行 / 应为这一行"与 fix 命令）。`--json`：固定键序的结构化报告（`{ok,mismatchCount,products[]}`，无时间戳 ⇒ 同一状态两跑逐字节相同）。**写盘档与比对档共用同一个渲染函数**（`renderCliDoc`）⇒ 两个方向不可能各自漂移。⚠️ **能力边界**：本命令只负责**它自己产的那一份**（`docs/CLI.md`）；`docs/VERIFY.md` 与 `ARCHITECTURE.md` §5 登记表由 `scripts/` 侧生成，而 `cli/` 不许 require `scripts/`（`S1`）⇒ 那两份的新鲜度归 `G7` / `G8` 第 ⑬ 条，本命令**不假装覆盖**（否则报错里的 fix 指针会骗人）', fn: loadFile('release').docsGen });
  register({ name: 'release', usage: 'release [版本号] [--major|--minor|--patch]', options: ['major', 'minor', 'patch'], desc: '发版：CHANGELOG 段落版 → [Unreleased] 重建 + 四处版本号同步 + README 版本锁（拒绝版本倒退）', fn: loadFile('release').release });
  register({ name: 'changelog', usage: 'changelog [--grep 关键词] [--full] [--limit n] [--json]', options: ['grep', 'full', 'limit', 'json'], desc: 'CHANGELOG 窄查询（只读）：段/条目索引（行号+行数+字节）或按关键词检索正文 —— 回答「上轮改了什么」不必通读全文（体量随迭代增长，要当前值就跑 `node scripts/doc-facts.js`，别在文档里写死）', fn: loadFile('release').changelog });
  register({ name: 'features', usage: 'features [--grep <词>] [--code <代号>] [--json]', options: ['grep', 'code', 'json'], desc: '产品功能名册（只读）：从 `docs/FEATURES.md` §3 的**唯一权威表**现算「代号 ↔ 中文名 ↔ 承载命令」—— 答「这个功能现在什么状态」与「这个代号指什么」，不必读整节名册（`W18` 量过它的阅读成本）。`--grep` 在**三处联合搜**（代号 / 中文名 / 该行提到的 CLI 命令名 —— 即 `GAP-4` 的三向互查）；**0 命中会响亮列出搜过的三处**并不静默返回空（exit 0，与 `changelog --grep` / `dsh-caps --grep` 同口径）。`--code` 精确取一行（取不到 exit 1 —— 检索与精确取行是两种语义）。另给**两个差集**（本命令最有价值的输出）：名册按"命令调用形态"提到而 `registry` 里没有的命令 / `registry` 有而名册任何一行都没提的命令（后者 = "一条命令回不到任何功能代号"）。零写盘（不记热度、不进 `WRITE_COMMANDS`），`--json` 两跑逐字节相同（键序固定、排序码点序、不读时钟）', fn: loadFile('features').features });
  register({ name: 'dsh-caps', usage: 'dsh-caps [--json] [--grep 关键词] [--unmounted]', options: ['json', 'grep', 'unmounted'], desc: 'DSH 能力边界（只读）：从 vendor/dsh 的装配清单 + 磁盘包目录机械读取「挂了什么/有什么」—— 防止为"其实已经有"的能力写新命令或装新插件。⚠️ 两条最易误判：host 平面 disabled:true ≠ 不可用；装配文件里没有 ≠ 不具备（包可能就在磁盘上、只是当前没挂）', fn: loadFile('release').dshCaps });

  // 选项键 → 认识它的命令（跨命令误用的提示用；放在最后统一建，避免遗漏）
  COMMANDS.forEach((c) => {
    (c.options || []).forEach((k) => {
      const arr = KNOWERS.get(k) || [];
      if (arr.indexOf(c.name) < 0) arr.push(c.name);
      KNOWERS.set(k, arr);
    });
  });
}

init();

module.exports = {
  register, get, list, allowedOptions, documentedOptions,
  unknownOptionError, unknownShortOptionError, optionKnowers, kebab
};
