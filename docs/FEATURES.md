# 产品功能名册（代号 ↔ 中文名 · 唯一权威）

<!-- registry（本块是 §5 登记表的**数据源**；改完跑 `npm run docs:registry` 重新生成表）
层: 契约
作用: 产品功能的名字唯一权威 —— 代号 ↔ 中文名 ↔ 一句话 ↔ 承载命令/域 ↔ 实现状态（人与 AI 用同一个词指同一件事）
不该写: 命令的完整用法与选项（→ `docs/CLI.md`，生成物）；**"这个功能要不要做"**（→ `projects/卖点讨论` 的待做台账 `bl-3` 子树）；修复/bugfix 与门禁条数（→ `CHANGELOG.md` / `docs/RULES.md` §2）；工程欠账与阶段（→ `docs/ROADMAP.md`「在飞」）；内部模块职责与实现理由（→ `docs/ARCHITECTURE.md` §2）
更新方式: 手写（新增或改一个功能的名字时**同批**改这里 + 思维导图 `projects/卖点讨论` 的「功能名册」子树；改完跑 `node cli/mm-cli.js validate 卖点讨论` 与 `npm run docs:registry`）
-->

> 本文件的读者是**人和 AI 两侧**：人只记中文名，AI 需要代号与承载命令。

## 0. 本册不答什么（先说清楚，否则每个词都会被读成两个意思）

> **本册不答"这个功能要不要做"** —— 那是 `projects/卖点讨论` 的待做台账（`bl-3`）的字段。
> 本册只答"**这个东西我们叫它什么**"。所以表里出现 `未实现` **不代表**它被列为待做；反之亦然。

台账那边才有用户的**拍板记录**（例：`W11` 的"用户 2026-10-10 设计"、`W21` 的"用户 E3 已拍板做/要"）。
本册**不复制**这些裁决，也不替它们表态 —— 一句话进不进本节，判据是"**用户会不会用这个名字指一件事**"，
不是"这件事要不要做"。

**两件不同的事必须分两列写**（上一版把它们塞进同一列 `状态`，读者只能读成一句话"名字和功能都还没定"）：

| 列 | 取值 | 怎么来的 |
|---|---|---|
| **`实现状态`** | `已实现` / `未实现` / `未实现（部分）` | **实测**（跑命令 / 找实现）。`已实现` 必须给验证命令；`未实现` 系列必须给**"不存在"的证据**（缺哪条命令、哪个字段、哪个模块） |
| **名字** | 见 §2 第 3 条 | **用户**。名字定没定，与本册的代码现状无关 |

⚠️ **"功能能用" ≠ "我起的名字你会用"** —— 这两件事曾经被同一列盖住。现在分开：
`实现状态` 是查出来的事实，名字是用户的一句话。

## 1. 为什么有这本册子

**一条事实只写一处**：一个功能的名字**只在这里写**。别处（`README.md`、`SKILL.md`、命令 `--help`、思维导图、
`.review/` 工作稿）出现名字时只能是**摘要 + 指针**，不许另起一套叫法。

它不是"文档洁癖"，是三条已经发生过的损害：

1. **同一个符号指两件事**。`bind-sync` 的 `--help` 用 `【R4】` 自称，而 `docs/RULES.md` §3 的 `R4` 是
   一条**铁律**（"测试一律 headless"）⇒ 读到 `R4` 的人得先猜上下文。（现状见 §4，本册**不重编号**别人的编号。）
2. **用户只能说工单号**。待做台账里一批 `W` 编号、一条 `K` 编号：能力早就在盘上了，但用户要说
   "那个 `W12`" —— AI 得先反查才知道是"Obsidian 库直进"。（台账的落地情况**不在本册维护**，
   本册只在「备注」列点出它对应哪个编号，供销账时对照。）
3. **一个已有先例证明这条路可行**：`LP`（学习链路）。代号给机器与文档用，中文名给人用，两边同一个词。

## 2. 命名约定

1. **代号 = 2 位大写字母**，字母来自英文能力名的首字母（`CS` = Cross-project Search）。
   代号**一旦发出就不再改**：改代号等于改所有文档、命令帮助与用户的记忆。
   ⚠️ `W1` / `K8` / `G-01` / `R1a` 这类**不是代号**，它们是**工单号** —— 工单兑现之后就消失了，
   不承载"某项能力叫什么"。（唯一一次代号改判：`CT`，理由与撞号核对见该行「备注」。）
2. **中文名 = 2–4 字**，用户一看就知道是什么，且**彼此必须可区分**（两个名字听起来像同一件事，
   等于没有名字）。
3. **名字的状态只有一个：已定。**
   **本册所有名字已由用户于 2026-10-19 确认**（同一天用户还指定 `CT` 的中文名用「持续跟踪」，
   取代本册初版那个暂定名 —— 逐字原话记在 `CHANGELOG.md` 的同日条目里）。
   **新加一行时先问用户：用户点头再写进本册；没点头的不要写进来。**
   ⇒ 代理（父/子）自己起的名**不进本册**，哪怕功能已经在盘上能跑 —— 那时它只是"有个命令"，
   还不是"有个名字"。
4. **`实现状态` 只有三个取值**（口径见 §0 的表）：
   - `已实现` —— 承载物在盘上可验证（命令能跑 / 开关真的生效 / 模块真的在盘上），该行必须给出**验证命令**；
   - `未实现` —— 给不出上面那类证据；该行必须给出**"不存在"的证据**（跑出来的拒绝对话 / 零命中的扫描面）；
   - `未实现（部分）` —— 一半在盘上、一半不在；该行**两条证据都要给**（正面一条、缺口一条）。
     ⚠️ 把半成品写成纯 `未实现` 是**另一种撒谎**（把有的说成没有）。
5. **不写易腐数字**：本册不写"共 N 个功能"，**以本表的行数为准**。引用代码一律**按符号定位、不按行号**
   （`docs/ARCHITECTURE.md` §5.0 第 2 条：行号也是易腐数字）。
6. **谁定名字**：见第 3 条。**不许在别处先起名再用** —— 那样本册就不是唯一权威。

## 3. 名册（唯一权威表）

| 代号 | 中文名 | 一句话 | 承载（命令 / 门禁 / 域 / 模块） | 实现状态 | 为什么这么叫 | 备注 |
|------|--------|--------|------------------------------|---------|-------------|------|
| `CT` | 持续跟踪 | 把一个工作区文件夹绑到项目上：文件有变化或按低频巡检，就把内容同步进导图（零 token、纯本地、不经 LLM） | `bind-sync <项目> --bind --dir <目录>`；**验证** `node cli/mm-cli.js bind-sync --help` ⇒ exit 0（选项里 `--bind` / `--dir` / `--pause` / `--resume` / `--unbind` / `--list` / `--confirm-deletions` 都在） | 已实现 | 用户原话就是「持续跟踪」。它确实是**持续**的：`fs.watch` 递归 + 防抖 + 低频巡检兜底，应用开着就一直盯着 —— 而不是"跑一次同步"。代号取 `Continuous Tracking` 的首字母。**不叫"同步"** 是因为删除/改名只产出「待确认」提议、绝不自动删节点（`--confirm-deletions` 才动）—— 叫同步会让人以为它敢删 | 2026-10-19 用户确认名字并用「持续跟踪」定稿（本册初版那个暂定中文名随之作废），代号同批由 `FT` 改 `CT`（`CT` 四形态全仓零占用已核）。`bind-sync --help` 里仍自称【R4】，见 §4。界面上有未保存编辑时本轮**一个字节都不写** |
| `LP` | 学习链路 | 把几本书（或几份有树 + 正文的资料/经验）排成**一条有序链路**，落成一个**新项目**；输入只读 | `learn-path <项目…> [--out] [--order] [--limit]`；**验证** `node cli/mm-cli.js learn-path --help` ⇒ exit 0 | 已实现 | 用户原话就是「学习链路」；`Learning Path` 的首字母。本册的"代号 + 中文名"形态照它立 | 既有先例（用户先于本册就用这个名字）。与其余各行的区别：它是**用户定的名**，不是本册提的 |
| `CS` | 跨库检索 | 一次检索扫**全库**（全部项目），每条命中带项目名，可用 `--scope` 把范围收回来 | `search-all <关键词> [--scope] [--tag] [--since]`；MCP `search_nodes` 不给 `project` 即全库。**验证** `node cli/mm-cli.js search-all --help` ⇒ exit 0 | 已实现 | `Cross-project Search`。与 `search`（必须点名单个项目）是一对，"跨库"就是用户口中的那个词 | 台账 `W1` |
| `MR` | 混合检索 | 字面 / 图距离 / 来源可信度 / 时效 / 语义几路**各自出名次**，再用 RRF 融合；`--explain` 能看每路贡献 | `search`、`search-all` 的 `--mode` / `--weights` / `--recall` / `--explain`。**验证** `node cli/mm-cli.js search --help` ⇒ exit 0 且四个选项都在；真跑 `search <项目> <词> --mode balanced --explain` ⇒ exit 0 并打印逐路读数 | 已实现 | `Mixed Retrieval`。"混合"指**多路信号融合**，而不是把好几个维度硬塞进一个分数 | 台账 `W4`。语义那一路要等 `SM` 装上（`--explain` 里它恒「未安装」） |
| `FH` | 模糊命中 | 关键词只要按顺序**散落**在标题/正文里就算命中（`闸门` 命中「闸 与 门」之间隔了字的标题） | `search` / `search-all` 的命中谓词（`src/palette-rank.js` 的 `fuzzyMatch` 是唯一实现，界面命令面板吃同一份）。**验证** `node cli/mm-cli.js search <项目> 写闸 --topic-only` ⇒ exit 0 且命中「①c 写盘闸门与并发保护」（`写闸` 与它非连续） | 已实现 | `Fuzzy Hit`。"模糊"= 不要求连续；"命中"点明它改的是**命中判据**，不是排序 | 台账 `W6` |
| `TL` | 时间线 | 按时间找"最近改过的"：**节点级**的 `timeline`（全库/单项目，时间新→旧）+ `search`/`search-all` 的 `--since`（绝对时间或相对时长）；`MR` 的 `time` 路由**有意不扩**（口径冲突，理由见「备注」） | `timeline [<项目>] [--since <ISO\|Nd\|Nh\|Nm\|Nw>] [--now <ISO>] [--limit n] [--json]`（只读；时间从变更日志派生，三档来源可分辨）+ `search`/`search-all` 的 `--since`/`--now`。**验证**：`node cli/mm-cli.js timeline --help` ⇒ exit 0 且选项含 `--since`/`--now`/`--limit`；`node cli/mm-cli.js timeline --json --limit 3` ⇒ exit 0（全库 2310 节点，1785 条有精确时间）；`node cli/mm-cli.js timeline --since 7d --now 2026-10-20T00:00:00Z` ⇒ exit 0 并打印界与"时间未知"条数；`node cli/mm-cli.js timeline --since 7d` ⇒ exit 1 且点名缺 `--now`；`node cli/mm-cli.js search book-linux-net 内存 --since 7d --now 2026-10-20T00:00:00Z --json` ⇒ exit 0（同一份 `parseSince`）。两跑 sha256 相同的读数见 `.review/20261020-W2-recency/probe/03-repro.js` | 已实现 | `Timeline`。叫"时间线"而不是"时效检索"，因为它回答的是"最近改了什么"这一句人话 | 台账 `W2`。2026-10-19 用户拍板它**该有名字**（"要不要做"与"有没有名"是两件事，见 §0 —— 本行只记名字与实测，台账状态由台账自己维护）。**2026-10-20 定题与落地**（`.review/20261020-W2-recency/00-定题.md`）：节点上**没有** `createdAt`/`updatedAt`（`src/schema.js` 契约字段表 15 项里没有），条目层 `at` 在真实语料里是**空集**（10 个项目 2310 节点全是 v2、0 个条目）⇒ 时间**只能**从 `.changes.jsonl` 派生，覆盖 1785/2310（其余 525 条只知"早于日志窗口起点"）；加 `updatedAt` 字段那条路线**做不成**（G8 的⑪与 `cloneNode` 判据会红，而修它们要改 `renderer/**` 与 `docs/DATA-FORMAT.md`，都在该批禁区）。**两处显式偏离**：① `MR` 的 `time` 路由**不扩**（否则一个结果里并存"条目级 `--since`"与"节点级派生时间"两种时效口径，且"时间未知"会被排序吞掉）—— `src/palette-rank.js` 那句预登记已同批改成如实；② 不做时间线**视图**（一棵按时间排的树会与 `children` 这个唯一顺序真源冲突，且要动 `renderer/**`）。⚠️ 已知文档债：`docs/ITEM-MODEL.md` §3.4 的 `--since <ISO>` 一列现在还应收相对时长，那份文件不在该批可改范围（行为口径未变：仍是"按 `at` 与条目级过滤"） |
| `DR` | 写前预演 | 会改盘的命令都能先出一份"这次将改动哪些对象"的清单，**一个字节都不写** | 全部写命令的 `--dry-run`（判定 / 打印 / 短路**单源**在 `cli/core.js` 的 `DRY_RUN_COMMANDS`）。**验证** `add <项目> <父id> --topic 探针 --dry-run` ⇒ exit 0 且输出带 `[dry-run 未写盘]`，随后 `search <项目> 探针` ⇒ 0 命中 | 已实现 | `Dry Run` 的直译，且"预演"是动作词（用户说"先预演一下"就懂）。不叫"预览"是为了不跟导入的"预览"混 | 台账 `W8`。`import-json` 是唯一**明确不支持**的写命令（`DRY_RUN_UNSUPPORTED`，给了会得到假报告 ⇒ 响亮拒绝） |
| `IW` | 导入向导 | 界面里走完「选文件 / 选文件夹 → 预览 → 确认 → 结果播报」；判定与写盘**全在 CLI** | 原生菜单 + 命令面板 `MM.importIntoMap({kind})`（`renderer/app-import.js` 导出），预览复用 `--dry-run`。**验证（源码面）** `MM.importIntoMap =` 在 `renderer/app-import.js`；`renderer/index.html` 装载该脚本；`main.js` 发 `menu:import-files` / `menu:import-dir`；`renderer/app.js` 收这两条；`renderer/app-palette.js` 两处面板入口 | 已实现 | `Import Wizard`。它只是**入口**，不是判定 —— 叫"向导"才不会让人以为界面上另有一份导入逻辑 | 台账 `W13`。**边界**：**拖入目录**那条提示仍写「暂不支持 这种 格式」（入口在菜单/面板，不在拖拽） |
| `VD` | 库直进 | Obsidian 库（vault）整库直进：目录结构 + `.md` + `[[wikilink]]` → 树与边，断链逐条点名 | `import-dir <新项目> <目录> --vault`（`--no-vault` 显式关掉即回到**逐字节相同**的旧行为）。**验证** `node cli/mm-cli.js import-dir --help` ⇒ exit 0 且选项含 `--vault` 与 `--no-vault` | 已实现 | `Vault Direct`。"直进"点明它是一次导入，**不是**长期双向同步（反向同步明确不做） | 台账 `W12` |
| `SM` | 语义检索 | 按意思找而不是按字面（"共享内存" ≈ "System V 内存段"） | **已实现（词法向量档）**：`search <项目> <词> --mode semantic --recall semantic` ⇒ 命中的 `matchIn` = `semantic`（契约 `docs/ITEM-MODEL.md` §3.4，取值表 10 → 11）；`--explain` 逐路报 `engine: lexical`（**不是模型**）。读数（`W3` 那 18 条换说法，`.review/20261105-semantic/10-方案与基线.md`）：默认档 **0/18** → 本路 **16/18**（单项目 comnet 前 10 11/18）。判据 `node node_modules/vitest/vitest.mjs run --pool=threads tests/search-semantic.test.js tests/vector-index.test.js` ⇒ exit 0 | 已实现（词法向量） | `Semantic`。不把实现方式（向量）写进名字，否则换实现就得改名 | 台账 `W3`。**2026-11-05 落地词法向量引擎**（`src/vector-index.js`：char-bigram 倒排 + BM25，零依赖、两跑逐字节相同）；**真语义（预训练嵌入）仍是条件项**（`T-041`：可选组件、默认不装、装上才启用 `engine: model`），判据与读数见 `.review/20261105-semantic/10-方案与基线.md` §5 |
| `TV` | 标签视图 | 与关联视图**平行**的一条轴：点一个标签 ⇒ 带该标签的节点高亮、其余虚化、视口缩放到刚好框住，顶部条带列出成员（点一条跳到它）；**成员由 `tags` 现场派生**（零存储）；框不住时**如实说**（`clamped:true` + 状态栏明说"散得比最小缩放还开"） | `renderer/app-tag-view.js` + `src/tree-utils.js` 的 `nodesByTag` + 冒烟域 `scripts/smoke/54-标签视图.js`（6 条）。**验证** `node node_modules/vitest/vitest.mjs run --pool=threads tests/tag-view.test.js tests/tag-view-render.test.js` ⇒ exit 0（派生口径 6 条 + 渲染层接线 9 条）；`node scripts/docs-registry-check.js` ⇒ exit 0（模块已登记 §2.1） | 已实现 | `Tag View`。与既有「关联视图」对仗，用户一眼知道是"看标签的那个视图" | 台账 `W9`。不叫"标签图谱"：那会被误当成一种新的关系类型。**2026-10-20 定题**（`.review/20261020-W9-tag-view/00-定题.md`）把台账原话**收窄成两处不做**，都有实测读数：① **成员两两连线不做**（C(n,2)：7 本书里最大标签 21 个成员 ⇒ 210 条，`comnet` 的 `协议` 177 个成员 ⇒ 15,576 条；"同标签"只说明同一件事 ⇒ 连线会宣称不存在的两两关系）；② **手写「标签笔记」不做**（含义那一半已在 `docs/TAGS.md` §4：39/39 行都有「一句话定义」；注解那一半 85.0% 可由「命中词」派生；输入面 0 —— 全库 10 篇 assoc 里带标签锚点的 0 篇；且标签笔记是项目级的 ⇒ 全库要 85–97 份同一段"含义"的副本，必然与 §4 漂移） |
| `TC` | 标签治理 | 推荐标签（带依据）+ 与历史标签对齐（不新造近义词）+ 过泛标签的重分类与批量迁移 | **未实现**：命令表里 `tag-*` **零条**；`stats` 的用法只有 `stats <项目> [--json]`（无清单、无推荐、无迁移开关） | 未实现 | `Tag Curator`。"治理"能盖住推荐 / 归一 / 重分类三件事；"整理"听起来像排序 | 台账 `W10`。硬要求：推荐 ≠ 自动写入；合并/拆分要「预览 → 执行 → 可回滚」 |
| `DM` | 草稿图 | AI（或人）产出一棵树 ⇒ 进一个**独立小窗**给人看，人再决定「并入主导图（选落点）」或「丢弃」；**不落 `projects/`**、关窗即弃 | `draft-map --file <树.json>`（AI 侧工具面，走界面控制通道 `src/control.js`；**不需要点名项目** —— 落到哪个项目由人在窗口里选）+ 菜单「新建草稿图（从选中节点）」（人侧入口）+ `renderer/draft-map.html` / `renderer/draft-map.js`（草稿页）+ `src/draft-map.js`（形状/指纹/转 ops/导出的纯函数）+ 冒烟域 `scripts/smoke/55-草稿图.js`（7 条）与 `scripts/smoke/56-草稿图编辑.js`（7 条，编辑面）。并入 = CLI `apply --ops-file` 一次原子写 + 回读，同指纹**幂等**拒绝并指名。**验证** `node node_modules/vitest/vitest.mjs run --pool=threads tests/draft-map.test.js tests/editor-reuse.test.js` ⇒ exit 0（21 + 22 条：纯函数语义 + "一份实现"的结构锁）；`electron . --smoke --smoke-only=55,56 --disable-gpu --in-process-gpu` ⇒ exit 0（7 + 7 条，真窗口/真写盘/真回读/真编辑）；`node scripts/docs-registry-check.js` ⇒ exit 0（三个新文件已登记 §2.1/§2.3） | 已实现 | `Draft Map`。"草稿"点明它不参与检索 / 校验 / 统计、关窗即弃 | 台账 `W11`。与 `IW` 的区别：那个是"内容进来"，这个是"AI 产出先别进来"。**2026-10-20 定题**（`.review/20261020-W11-temp-map/00-定题.md`）：a/c/d/e 四项**已兑现**（置顶 / 按内容定窗口大小 / 主窗最小化不影响 / 主窗关连带关 / 无限多张但同内容更新到原窗 / 导出 md+json / AI 与人都能生成），**`b 允许完整编辑` 已兑现**（2026-10-20：`renderer/editor.js` 重构成**宿主注入的模块** `MM.Editor.create(host)`，主窗与草稿页调**同一份实现**；草稿页能改标题 / 改正文 / 加子节点 / 加同级 / 删 / 移动（同级换位 + 改挂父），改完的树经 IPC `draft:update` 交回主进程那份**权威副本**、**仍然一个字节都不落盘**。`W11` 批"b 不做"的理由只对了一半 —— 绑死主窗的不是编辑器，是它的**项目语义**；草稿窗做不到的那几件（写盘 / 撤销栈 / 标签 / 展开状态 / 图片附件 / 跨项目链接 / MD 导入导出 / 浮层）是**能力位**上的显式分层，不是各调用点的 `if (isDraft)`。验证：`electron . --smoke --smoke-only=56 --disable-gpu --in-process-gpu` ⇒ exit 0（7 条，**页面自报 × 主进程权威副本**两个来源对拍）），另「保留草稿」选项也**不做**（落盘会引出"陈旧草稿谁清"，那要人守）。`docs/EXTENSIONS.md` 把它列「演进中」 |
| `CC` | 概念目录 | 列出"被反复提及却没有自己页面"的概念，并可一键补成节点 + 把命中的位置补成链接 | **正面（已落地的一半）**：`contents <项目> [--json] [--depth N] [--parent <id>] [--min-count N] [--apply]` 从树里提出**按书内出现顺序**排的概念清单（同名合并、每条带 `ids[]` 落点与 `path`），`--apply` 一键补成「概念索引」分支（**幂等**：第二次就地认出"已是最新"⇒ 一个字节都不写）；"提及"这一半与 `mentions` **共用同一个** `src/mentions.js` 的 `findMentions`。**验证** `node cli/mm-cli.js contents --help` ⇒ exit 0 且 `--json`/`--depth`/`--parent`/`--min-count`/`--apply` 都在选项表里。**缺口（未落地的一半，两条都要说清）**：① `mentions` 的用法里仍**没有**"汇总/目录"选项，`contents` 也**没有**任何"把命中的位置自动补成链接"的开关 —— 自动改写用户正文的风险大于收益，`src/mentions.js` 文件头写着"只报告候选，不生成 links"；② "被反复提及却**没有自己页面**的概念"在**单棵树内算不出来**（概念名只可能来自树里的标题 ⇒ 每个概念天生有落点），那种名字只能来自跨项目（`mentions --cross` 的既有职责）或外部术语表 | 未实现（部分） | `Concept Catalog`。"目录"是用户口中的"目录页"（书最前面那张表），不是文件系统目录 | 台账 `W16`。必须与 `mentions` **共用**命中计算（已共用：同一个 `findMentions`） |
| `SC` | 来源链 | 让"一条经验"显式指向它的来源（资料节点 / 问答条目 / 导入来源 / 外部 URL），并能从来源反查；**"链"= 沿线走多跳**（A 出自 B 出自 C），单级那一半由既有字段承载 | `source-chain <项目> <节点id> [--json] [--depth N] [--reverse]`（**只沿** `links[].caption` 以「出自：」开头的边多跳溯源，`--reverse` 反查"谁把我当出处"；判据唯一实现 = `src/source-chain.js`；**零写盘**）。**验证** `node cli/mm-cli.js source-chain --help` ⇒ exit 0 且选项含 `--depth`/`--reverse`/`--json`；真跑 `node cli/mm-cli.js source-chain book-net-topdown td-ch6-vlan --json` ⇒ exit 0 且 `chains[0]` 逐跳带那一跳的 `出自：` 原文 | 已实现（**单级那一半本来就绿**：`link --caption "出自：…"` + `backlinks` 反查 + `links-prune`/`validate` 的悬挂处理，2026-10-20 沙箱实测上游 4 条判据全绿；本行新增的只是"链"= 多跳 + 环拒绝） | `Source Chain`。"链"指**边走**（就是既有的 `links[]`），不是新字段 —— 先零 schema 改动，需要机械校验再升级 | 台账 `W17`。与 `CC` 的区别：那个找"还没有页的概念"，这个给"已有的经验"记出处。⚠️ **词表洞（本批不修，见 `.review/20261020-W17-provenance/00-定题.md` §9）**：真实数据里另有 **560 条** `来源：` 开头的出处说明（由 `cli/commands/learn-path.js` 的 `captionOfStep` 生成），不在 `docs/TAGS.md` §11 的 5 种里 ⇒ `source-chain` **有意不认它**，只报进 `otherPrefixes`；要收编得先改词表 |
| `IG` | 导入分档 | 每份**导入过的源文件**判"产物是不是源文的确定性函数"：保真 / 有改写 / 导入后长过节点，并给**可复算**的 precision / recall | `import-grade [<项目>] [--project 名] [--all] [--only 子串] [--limit n] [--include-probe] [--json]`（只读、**零写盘** ⇒ 不在 `WRITE_COMMANDS`/`DRY_RUN_COMMANDS` 里；判据唯一实现 = `src/import-grade.js`；`--json` 两跑逐字节相同）。**验证** `node cli/mm-cli.js import-grade --json` ⇒ exit 0 且 `totals.judgeable > 0`、`precision === recall`（2026-10-21 实测：38 份源文件 ⇒ 可判 37 份、**precision = recall = 0.9712**；逐条点名在 `rows[].extraInTree`/`missingInTree`）；`node cli/mm-cli.js import-grade --project <一个 it-probe-* 项目>` ⇒ **exit 1** 并指路 `--include-probe` | 已实现 | `Import Grade`。**为什么不用"程序化 vs AI 辅助"**：导入链的模型调用实测 **= 0**（那条轴对 6 条导入命令给的是同一个值、**没有分布**）；有分布且机械可判的是**保真度**这一轴 —— 判决、读数与"若接 AI 要先动什么"全在 `.review/20261020-W15-import/00-定题.md` §2/§4 | 台账 `W15`。与 `SM` 的区别：那个是"按意思找"（检索），这个是"判导入有没有丢/改"（数据保真）。**判不了什么**：判不出"是谁改的"（`origin` 里没有改写者字段）、也判不出"改得对不对"（改写可能让标题更准）；它只报"有改写、在哪几条"，好让复核有落点 |
| `AP` | 指给你看 | 让 AI 能指挥界面：打开关联视图、高亮这几个节点、打开某篇笔记 | **已落地三条动作**：`point <项目> <节点id> [--mode note\|related]`（界面控制通道的第 6 条 cmd `point`；`note` = 打开那篇笔记 = 渲染层 `MM.jumpToNode`，`related` = 打开关联视图 = 渲染层 `MM.showRelated`，两个都是**既有唯一实现**、本批零渲染层改动）+ `highlight`（F-018）= 高亮 `--ids` 点名的那组节点、其余虚化：`point <项目> --mode highlight --ids a,b,c`，判定在 `src/highlight-model.js`、写 DOM 在 `renderer/highlight.js`（唯一实现）+ 通道白名单单源 `src/control.js` 的 `KNOWN_CMDS`。**验证**：`node cli/mm-cli.js point bad-proj n-a --mode nope` ⇒ exit 1 且列出 note / related / highlight；`node node_modules/vitest/vitest.mjs run --pool=threads tests/control-point.test.js tests/highlight-point.test.js tests/highlight-model.test.js` ⇒ exit 0（38 条：假渲染层真跑规划出的 JS + 注入面 + CLI 半边 + 纯逻辑）；`node scripts/docs-registry-check.js` ⇒ exit 0（§2.2/§2.3 已登记）。**本批已补齐**（F-018）：highlight 抽成单源（判定 `src/highlight-model.js` + 写 DOM `renderer/highlight.js`），`--mode highlight` 可用；读数：单测 38 条（`tests/highlight-model.test.js` + `tests/highlight-point.test.js` + `tests/control-point.test.js`），`grep -rn "classList.toggle" renderer/{highlight,app-related,app-tag-view}.js` ⇒ 只有 `highlight.js` 一处 | 已实现 | 名字直接用用户原话「让 AI **指给你看**」—— 用户记得住的正是这一句 | 台账 `W21` 的**界面**那半；另半（`ask-apply` 的 MCP 透传）属**工具面补齐**，不单独立名，本批同批交付（工具数 51→52）。**2026-10-20 定题**（`.review/20261020-W21-ask-apply/00-定题.md`）逐条量过三个动作：两个动作**命中"指挥已有数据做视图动作"且已有现成实现**；第三个（高亮任意 id 集）语义上也命中，但**唯一正确的实现位置在 `renderer/`**（禁区）⇒ 不做，理由与下一批的落地条件写在定题 §3.3。**边界（如实）**：`--smoke` 下控制通道不启动（`main.js` 的 `if (!isSmoke …)`）⇒ "界面真的选中了/真画了关联线"这一半**没有自动判据**，只能人看（步骤见定题 §5.3）；这两条命令**不写盘**（`point` 不在 `WRITE_COMMANDS`/`DRY_RUN_COMMANDS` 里） |

| `CH` | 数据图表块 | 节点里放一张**数据图**：8 种（柱 / 折线 / 面积 / 饼 / 散点 / 雷达 / 仪表 / 桑基），原生 SVG 自绘、零第三方引擎、不执行脚本 | `embed-set <项目> <id> --kind chart --chart <bar\|line\|area\|pie\|scatter\|radar\|gauge\|sankey> --data <JSON>`（几何唯一实现 `renderer/chart.js`；契约 `src/schema.js` 的 `EMBED_CHARTS`） | **已实现**：`npx vitest run tests/chart-svg.test.js` ⇒ **26 passed**（几何/比例/决定论/转义/三种新图）；真帧域 `scripts/smoke/61-绘图能力.js`（要 Electron） | 图表就是一种"块"，和 svg/mermaid/layered 同层同族 ⇒ 不另起名 | 上限 40 点；坏数据在块里写「渲染失败：原因」，不白屏。`radar/gauge/sankey` 是 2026-11-06 新增三种 |
| `UI` | 交互组件块 | 节点里的块**就地可用**：按钮 / 勾选 / 单选 / 滑块 / 页签，声明式、**从不 eval、不执行脚本、不联网** | `embed-set <项目> <id> --kind ui --ui <buttons\|checkbox\|radio\|slider\|tabs> …`（唯一实现 `renderer/embed-ui.js`；契约 `src/schema.js` 的 `EMBED_UI`） | **已实现**：`npx vitest run tests/embed-ui.test.js` ⇒ **10 passed**（5 种控件 + 坏声明 + 不 innerHTML） | "UI" 就是用户在块里能点的东西，直白 | 交互状态**只在内存**（不写盘，刷新回声明初值）；块外框恒为 `w×h`，内容超出块内滚动 |
| `SB` | 内嵌 HTML 视图（B+C 的安全底座） | 画布里的块能承载一段 **HTML 视图**，跑在 `<iframe sandbox>`（opaque origin）：禁网、禁 eval、拿不到宿主 IPC | `renderer/embed-sandbox.js`（渲染侧唯一实现，`tests/embed-sandbox.test.js` 13 条钉 CSP/沙箱四边界） | **未实现（部分）**：正面 = 沙箱模块与 13 条断言在盘上、`npx vitest run tests/embed-sandbox.test.js` ⇒ **13 passed**；**缺口 = 写不进去**：`embed-set` 的 `--kind` 只有 `svg\|mermaid\|layered\|chart\|ui` 五档（`node cli/mm-cli.js --help` 可查），`kind:'sandbox'` 目前只能手写 JSON 再用写盘闸门校验 | B+C 是老板对"链接 → 画布内嵌 HTML 视图"的需求代号；安全底座先落地，名字照需求叫 | 体积上限 = `src/schema.js` 的 `EMBED_SANDBOX_LIMIT`（与渲染层 `LIMITS.maxBytes` 逐字比对）；页面级 CSP 一个字节不动 |
| `VA` | SVG 动画 | 让内嵌 SVG 块**动起来**（SMIL `<animate>` / 受控 `@keyframes`），而不是一张静态图 | —— | **未实现**：**不存在证据** = `grep -rn "animate\|SMIL\|@keyframes" renderer/ src/` 在嵌入块路径上**零命中**；`src/html-whitelist.js` 的白名单里也没有 `animate`/`animateTransform`/`set` 这几个标签（放行表见 §2.2 的 URL/标签档） | "动画"就是那个词，没有更准的叫法 | 在飞卡 `tmw4t59jc`；落地时判据应是"SMIL 实测放行 + `@keyframes` 受控 + 真帧域里 SVG 属性随 t 变化"，**不是**"文件里有 animate 标签" |

## 4. 代号撞号现状（**只描述，不擅自改别人的编号**）

> 本册只负责"从今天起新立的名字不再撞"，**不重编号**既有文档与台账的编号 ——
> 那会成片改别人的引用（且改漏了没有任何门禁抓得到）。要统一编号是另一件事，得用户拍板。

| 撞号 | 现状（如实写） | 读到时怎么分辨 |
|------|---------------|---------------|
| `R4` **双重占用** | `docs/RULES.md` §3 的 `R4` 是**铁律**（"测试一律 headless"）；`bind-sync` 的命令帮助也用 `【R4】` 当功能代号 | 讲**规则**的是铁律；讲**命令行为**的指的是本册的 `CT`（那是本册立名之前的旧自称，命令帮助里没跟着改） |
| `W` 系列**两套编号** | ① `projects/卖点讨论` 的待做台账：`W1`…`W26`（功能与工程混合）；② `docs/RULES.md` §7「封闭欠账册」：另一套 `W1`…（写盘出口、冒烟夹具一类）。**同一个 `W5`/`W6`/`W11` 在两套里是两件事** | 先看它写在**哪份文件**里：台账在思维导图里，欠账册在 `docs/RULES.md` §7 |
| 编号族（非功能代号） | `G1`…`G9` / `R1`…`R7`（**含 `a`~`d` 后缀**，以 `docs/RULES.md` §3 的表为准） / `S1`…`S5` 与 `V1`/`V2`（`docs/RULES.md`）、`G-01`…`G-22`（台账「缺口与边界」）、`E`/`C`/`D`/`A`/`F`/`H` 各组（方法论 skill 内的编号） | 它们**都不是**功能代号：前两类是门禁 / 铁律 / 欠账，最后一类是 skill 段落编号。新立功能代号必须避开它们 |

## 5. 不收录什么（以及它们归哪份文档）

| 不收录 | 为什么 | 归哪儿 |
|--------|--------|--------|
| **修复 / bugfix**（台账 `K8`、`W14`、`W19`、`W20` 一类） | 它们的结局是"某条缺陷不再发生"，**没有可称呼的能力面**；硬安一个产品名会污染词汇（用户喊了名字，发现那是个 bug） | 销账写 `CHANGELOG.md`；台账状态由台账自己维护 |
| **门禁与铁律**（`G1`…`G9`、`R1`…`R7` 含 `a`~`d` 后缀） | 它们是"必须怎么做事"，不是"能做什么" | `docs/RULES.md` §2 / §3（唯一权威） |
| **工程欠账**（`G-01`…`G-22`） | 是"欠着的活"，不是能力 | 台账「三、缺口与边界」 |
| **横切口径 / 元工程**（`W18` 文档体系、`W22` 推 GitHub、`W23` 落盘规矩补条、`W24` skill 合并提案、`W25` 性能优化、`W26` 使用者版 skill） | 它们是**贯穿性工作**，说不出"帮我看一下 XX"指哪一件具体能力 | `docs/ROADMAP.md`「在飞」/ 台账按编号推进 |
| **打包项**（`W5` 标签关系补齐） | `W5` 是**两个子能力的打包**（跨项目标签聚合 / 正文 `#标签` 抽取），一个名字盖不住，且其聚合那半已由 `CS`（`search-all --tag`）承载。**2026-10-20 定题裁决**（`.review/20261020-W5-tag-relations/00-定题.md`）：① 清单那半已由 `tags`（只读）兑现 —— 台账原话的「列出全部标签 + 计数 ✗」不再是缺口；② `W5b`（正文 `#标签` 抽取）**不做**：实测 7 本书全部 `detail` 里 `#` 只有 6 个、剥掉实体/代码/URL 后落词表上的 **0 个** ⇒ 输入面为零；③ "**标签之间**"的共现 / 覆盖 / 孤岛 / 层级**明确不做**（共现只有 38 对、最强一对 5 个节点、94.9% 的标签对从不同时出现；孤岛按 §8 判据① 恒为空；层级被 §3 否决），且共现统计已有归属（`W10` 的"同类 = 共现统计"） | 台账；**成形后再进本册**（那时才说得出"帮我看一下 XX"） |
| **内部模块与字段** | 用户不会说"帮我看一下 `item-index`" | `docs/ARCHITECTURE.md` §2 / `docs/DATA-FORMAT.md` |

> `W2`（时间线）曾按"四条判据里有三条未成形"被收进本表 —— 那份判据其实是"**做没做**"，
> 而本册只管"**有没有名**"（见 §0）。2026-10-19 用户拍板它该有名字 ⇒ 现在是 §3 的 `TL` 行。

## 6. 改这一册的动作

1. **新增一个功能** ⇒ **先问用户名字**（§2 第 3 条），用户点头后：在 §3 加一行 + 在思维导图
   `projects/卖点讨论` 的「功能名册」子树加一个同名节点
   （`topic` = `<代号>（<中文名>）`，`detail` 写一句话 / 承载 / **实测状态 + 证据** / 为什么这么叫）。
2. **改名** ⇒ 只改这里与那个节点的 `topic`。⚠️ **别改台账节点的标题** —— 那是另一本账，改它要单独一批。
   ⚠️ **也别改节点 `id`**：`links` / `assoc` 可能引用它，改 id 会造死引用。
3. **落地一个 `未实现` 的功能** ⇒ `实现状态` 改 `已实现`，并在承载列补一条**验证命令**（判据必须来自执行）。
   反向（某能力被下线 / 被吸收）⇒ `实现状态` 改回 `未实现` 并给"不存在"的证据；**行别删**，除非连名字也废弃。
4. **收口（这个名字彻底不要了）** ⇒ 删掉该行 + 同步删导图节点，把结局记进 `CHANGELOG.md`
   —— 本册不承担"它去哪了"的叙事（那是变更日志的事）。
5. **改完跑**：`node cli/mm-cli.js validate 卖点讨论`（数据面）+ 文档自检（`npm run check:docs`）；
   只有文档改动时也**不是**验收 —— 验收口径见 `docs/ARCHITECTURE.md` §6 的「③跑」那一段。
