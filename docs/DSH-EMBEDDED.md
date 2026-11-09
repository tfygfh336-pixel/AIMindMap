# 内置 DSH 台账（DSH-EMBEDDED）

<!-- registry
层: 设计
作用: 记录「应用内置的独立 DSH 实例」当前被改动成什么样、每项改动属于哪一侧、升级运行包后会不会丢、以及怎么重建/怎么核对
不该写: 不写内核私有常数本身（只写"来源文件+复核命令"，因为它们是易腐数字）；不写会话/消费等运行时状态；不复制 CHANGELOG 的变更叙事
更新方式: 每次动内置 DSH（迁移插件、改配置、加应用侧注入、换运行包）后同批更新本表；改完跑 `npm run docs:registry`
-->

## 0. 为什么需要这份台账

内置实例的现状**只存在于 `%APPDATA%\AI MindMap\dsh-home` 的现网状态里** ✗ ——
2026-09-30 那次插件/配置迁移（7553 文件 / 199.21 MB）**在仓库里零记录**：
`git grep` 无命中、CHANGELOG 无条目、commit 里没有它。后果：换机器或换人接手时，
"内置实例现在是什么配置"**只能靠现场反推** ✗。

这份台账就是那个缺失的单一真源。**判据**：每条改动都要能回答三件事 ——
① 属于哪一侧；② 运行包升级后会不会丢；③ 怎么重建、怎么核对（给命令，不给形容词）。

## 1. 三层结构与"升级会不会丢"

| 层 | 位置 | 升级运行包后 |
|---|---|---|
| **数据侧** | `%APPDATA%\AI MindMap\dsh-home\`（profiles/web、.agent-presets、skills、storages、sessions） | **保留** ✓（换包不碰 dsh-home） |
| **应用侧** | 本仓库代码（`main-dsh-sidebar.js`、`main.js`、`src/control.js`…）与**注入到内核页面的** CSS/JS | **保留** ✓（在 git 里），但**有效性**可能静默失效 ✗（依赖内核私有 DOM/文案） |
| **运行包侧** | `vendor\dsh\`（自带 node + DSH + pnpm，796.4 MB（快照，dsh 0.2.1-rc.5）） | **全丢** ✗ —— 整体替换。**规矩：一律不 patch** ✓（哈希清单 `npm run dsh:maint -- verify` 会判红） |

> ⚠️ `docs/ARCHITECTURE.md` 里"换包流程**永不触碰** dsh-home（用户数据）"这句话
> **只对换包流程成立** ✓。**插件/配置导入是另一条受控通道**，它就是往 dsh-home 写东西 ✓ ——
> 读那句话时别误以为 dsh-home 只读。

## 2. 台账

### A. 数据侧（dsh-home）

| # | 改动 | 现状证据 | 升级运行包 | 重跑导入 | 怎么重建 / 核对 |
|---|---|---|---|---|---|
| A1 | 人设 `liangshen`（5 文件）写入 `.agent-presets\` | 回执 `receipt-migrate-ed160722fe48.json`（deployed 5 项 created） | 保留 ✓ | **会被源侧覆盖** ✗ | `dsh-migrate-in` 配置层重放；核对：文件数 + 哈希。⚠️ **2026-10-08 更正（重要）**：这份目录是**遗留形态、内核已不再读它** —— 内核自带 skill `dsh-agent-preset/skills/editing-cordis-compositions/SKILL.md` 原文写着"**Nothing reads that directory any more**"；「梁神模式」真正生效靠的是**已安装的插件 `@linxin666/dsh-liangshen`**（它激活时把自带的 preset **声明**给 registry，"declare = enabled"，不往 dsh-home 写东西）。⇒ **"文件数 + 哈希"核对的是那份不影响生效的副本** ✗；要核"模式真的可用"请按 A5 的判据（列表里能选） |
| A2 | 插件载荷：`profiles\web\node_modules` **7543 文件 / 199.02 MB** + `config\rules.yaml` + `cordis.patch.yml` + `package.json`（8 bundle）+ pnpm lock/workspace；合计 **7553 文件 / 199.21 MB**（快照，dsh 0.1.7-rc.2） | 回执 `receipt-migrate-45242730bc15.json` + `packages\migrate-45242730bc15\manifest.json`（I1–I4 全 ✓） | 保留 ✓ | **会被源侧覆盖** ✗ | `dsh-migrate-in` 载荷层重放；核对：文件数/字节**容差 0** |
| A3 | **迁移后手工改过 `cordis.patch.yml`**（16:37:48，晚于 apply 15 分钟）：`defaultPreset` `full-access-review` → **`workspace-write`** + 4 行沙箱注释 | 改完当时与迁移包 payload 逐字节不同（差 9 行）；与全局 `~/.dsh` 差 15 行。**2026-09-30 晚复核（实测）：该键已又变回 `full-access-review`** ⇒ 那次手改**已经被后来的重跑冲掉** ✓ —— 这就是"手工态必丢"的直接证据（不是推测） | 保留 ✓ | **会丢** ✗✗ | 唯一不可复现的数据侧改动 ⇒ **现在只许**把值写进 `dsh-home\.embedded-overrides.json` 再 `render`（§3-② / B9）✓；核对 = 自检第 6 项（`overrides check`） |
| A4 | 内置实例**自建**物（非我们的改动，但要知道边界）：`profiles\web\cordis.yml`（空入口模板）、`hub.log`、根下 `storages/ sessions/ dsh-usage/ task-board/ skin-center/`、`skills\`（应用侧写入）、`node_modules\@deepseek-ai.stale-*`（升级残留） | `dsh-service.log` 有成功启动 | 保留 ✓ | 明确**不迁** ✓（含凭据 `.credentials.yaml`，有意不迁 ✓） | 无需动作；别把它们当"配置"迁移 ✗ |
| A5 | **「aimindmap 模式」的 agent preset 声明**（2026-10-08 新增）：`cordis.patch.yml` 末尾的**生成块** `- insert: - id: preset-aimindmap / name: @deepseek-ai/dsh-agent-preset`，其 `plugins` 清单（19 个顶层条目）**从运行包自带的 `presets/standard.patch.yml` 生成**、只替换 `persona.prefix` 为本工程的人设文本；**同块还有一条按 id 覆盖** `agent-preset-registry: {default: aimindmap}`（= 设成**默认模式**；按 id 覆盖会整份替换该行 config，而该行只有 `default` 一个键 ⇒ 是完整的）。⚠️ **用户选择优先**：若使用者在界面里选过模式（volatile `selectedDefault`），部署默认对它不生效 | `render` 回执 + `overrides check` 的 `✓ $presets.aimindmap`（**逐行比对**生成块与"现在重新生成的结果"）+ `✓ permission.defaultPreset`；声明在 `dsh-home\.embedded-overrides.json` 的 `"$presets"` | 保留 ✓（overrides 在 dsh-home；生成块在 patch 里） | **会丢** ✗（重跑导入按 A3 同路径覆盖） | **重建**：`node scripts/dsh-embedded-overrides.js render` → `check`（非 0 = 没生效）。**核对生效**（人工，5 秒）：内置侧栏 → 新建任务 → 模式选择器里应有「aimindmap 模式」，且**默认徽标**在它身上（若不在：你先在界面里选过一次模式 ⇒ 用户选择优先，再选一次 aimindmap 即可）。⚠️ **生效判据** **不是**"文件里有那几行" —— 那是 A1 栽过的坑。⚠️ **2026-10-10 扩展（第二个模式）**：新增 **「迭代模式」**（`$presets.iterate`，人设 = **改本工程本体**；不设 `makeDefault` ⇒ 默认仍 aimindmap），并修掉一处**会让第二模式必红**的误报：渲染器过去**每个 preset 各带一对横幅**、而 `check` 天生只认**第一个**生成块 ⇒ 现在**一个横幅对包住全部 preset 的声明**（"文件里有几个生成块"恒等于 1 ✓），`check` 的判据相应改为"整个生成区与现在重新生成的结果逐行一致"，并加了回归单测（多模式 + 单块 + 幂等 + 手改可抓）。自检第 6 项覆盖本行 |
| A6 | **第三方运行时投递（批 2b）**：`dsh-browser-plus@0.5.1` + **`electron@42.9.3`（含 `dist\` 完整运行时）** 落进 `profiles\web\node_modules\`；`profiles\web\package.json` 的 `dsh.profile.bundles` **8 → 9 项**（追加 `"dsh-browser-plus"`） | 投递后实测（2026-10-16 16:52–16:54）：`dsh-browser-plus\` **89 文件 / 1,934,107 B**；`electron\`（包元数据 + `dist\` + `path.txt`）**85 文件 / 362,078,783 B**，其中 `dist\` = **75 文件 / 360,939,106 B**；载荷实测 `profiles\web\node_modules` = **7717 文件 / 572,696,201 B**（详见 `..\.review\20261016-浏览器插件投递\批2b-投递.md`）。**最强判据**：`GET /api/dsh-browser-plus/status` **500 → 200 `{"ok":true,"tasks":0}`**（500 版 = `no usable browser provider is registered`，批 1 隔离实验读数） | 保留 ✓（数据侧） | **会丢** ✗（`profiles\web\package.json` 是迁移载荷的一部分，重跑导入按 A3 同路径覆盖 ⇒ bundles 里那一项与 `node_modules` 下的两个目录都会回退到 7543 文件态） | **重建**：① 物理复制三处（插件载荷 89/1,934,107 + electron 骨架 9/1,139,665 + `dist\` 75/360,939,106 + `path.txt` 12B）；② `package.json` 的 `dsh.profile.bundles` 追加 `"dsh-browser-plus"`（**这是生效开关**，只上载荷不上清单 ⇒ 打印 `skipping profile bundle`）；③ 重启服务。**核对**：`node scripts\dsh-embedded-check.js --json`（第 3 项要求"投递包 8 项全在且顺序不变"+ 现网多余项 = 新插件；第 4 项计数按上述载荷实测值）、`--dump-config` 应出现 **7 行** `dsh-browser-plus/*` 装配行、`GET /api/dsh-browser-plus/status` = **200**、`vendor\dsh` 仍 `npm run dsh:maint -- verify` = OK。⚠️ **不要把 `cordis.patch.yml` 当成投递目标** —— 它是生成物、唯一写者是 `scripts\dsh-embedded-overrides.js`，本项**完全不需要**改它 |
| A6′ | ⚠️ **这是内置实例里第一个"既不在 `vendor\dsh` 哈希清单里、也不属我方代码"的第三方运行时**（前批点出的最大风险，见 §5 R11）：`electron@42.9.3` 是 **~345 MB 的完整 Chromium/Node 运行时**，插件的 `browser_*` 工具面**全靠它**；版本门是**精确相等**（44.3.0 一律拒），且随插件升级会要求**另一个**精确版本 ⇒ 它是一个**需要人跟的活依赖**，不是"装完就完事"的文件 | 判据可复现：① `require.resolve('electron', { paths: [<插件目录>] })` 必须命中 `<dsh-home>\profiles\web\node_modules\electron\index.js`；② 该 `<pkg>\package.json` 的 `version` **逐字** `42.9.3`；③ `<pkg>\dist\electron.exe` 在位；④ 插件自带 `probeElectronAvailability()` **= true**（2026-10-16 实测：true ✓）；⑤ 服务日志出现 `[dsh-browser-plus host] spawning electron: <…>\electron.exe` | 保留 ✓（同上） | 同 A6 | **升级/重装后可能静默失去**：插件若升到要求别的 Electron 版本，第 ④ 条会变 false、`/status` 退回 **500** ⇒ 按 A6 步骤①重取对应版本。**许可证**：Electron 是 **MIT + Chromium 第三方声明**，`dist\LICENSE`（1,096 B）与 `dist\LICENSES.chromium.html`（20,367,775 B）**必须随 dist 一起带**（对外分发前与 R3 同批处理） | ⚠️ **2026-10-16 补记**：该目录形态之谜（R9）**已由隔离实验结案** ⇒ 新插件一律写 **web 级**（判据见 R9 与 A6） |（2026-10-16 投递当时快照）
| A6″ | **规矩（与本批同生）**：往 `profiles\web\node_modules\` 手装第三方运行时，**必须**留齐四处读数 —— ①载荷文件数/字节 ②`dsh.profile.bundles` 现值 ③`/api/dsh-browser-plus/status` ④`--dump-config` 的 7 行装配行，并**同批**写进本台账。否则下次没人能回答"内置实例里多出来的那 345 MB 是什么、该不该在" |（2026-10-16 投递当时快照）
| A6‴ | 本项**不属**迁移载荷的"源侧可复现"范围：源机（全局 `~/.dsh`）**没有**这份 Electron（批 1 全机搜索 42.9.3 为 0 命中）⇒ 只能**物理复制**进来，`dsh-migrate-in` 重放**不会**带它 ⇒ 换机器/重装必须走 A6 的重建步骤 |
| A6⁗ | **批 3 实测：插件的能力面 / 生命周期 / 副作用，逐条给读数**（2026-10-18）。① **真开窗**成立：窗口标题 `dsh-browser-plus`、`visible=true`、`getBounds()=1400×900 @(260,70)`，与 **OS 层 DWM `EXTENDED_FRAME_BOUNDS`** `1402×901` 对拍 **偏差 ≤2px**（⚠️ `GetWindowRect` 会大 16×8，那是不可见缩放边框，**不是**几何漂移；**绝不用 `capturePage()` 判原生视图**）。② **CDP 通**：`Runtime.evaluate` / DOM 快照 / `Page.captureScreenshot`（PNG 20 042 字符）/ **`Input` 真点击**（页面副作用 `clicked1`）四域齐。③ **43 个 `browser_*`**：注册面 **43/43**（真 `defineTool`+`ctx.tools.register`）、调用面 **50 次调用 0 失败覆盖 43/43**（离线本地页；插件自带 `smoke:browser-tools` 硬编码 example.com/iana.org，本机网络策略挡 ⇒ 不用它）。④ **回收**：`WM_CLOSE` 关窗 ⇒ 整棵 electron 树 **5→0**；`dispose()`（服务停/插件卸载）⇒ **5→0**；**但空闲 120 s 不回收**（3/3 仍活）⇒ 见 A6⁵。⑤ **冷启动**：`npm start` 后服务由**应用自己**孵化（新 pid、三源一致）、`/api/dsh-browser-plus/status` = **200**、`dsh-status` 的 `rightbarWatcher=on`。⚠️ **易腐**：窗口尺寸/标题来自插件 `host-main.js` 的 `makeWindow()`（`1400×900`、`title:'dsh-browser-plus'`），插件升级即可能变。**复核**：`node .review\20261018-浏览器批3\probe-window-cdp.js`（PASS 时 exit 0）、`…\probe-tools-registry.js`、`…\probe-tools-callsurface.js`、`…\probe-coldstart-verify.js`；证据 `.review\20261018-浏览器批3\` |
| A6⁵ | ⚠️ **副作用与两条探针陷阱（批 3 新增，必须记住）**。① **`/status` 不是纯读**：一次命中 ⇒ 拉起 **3 个** `electron.exe`（HOST-MAIN+gpu+utility，实测 60.3 / 164.8 / 168.1 MB 三次复现），且**永不自动回收**（空闲 120 s 后 3/3 仍活；代码里唯一 killer 是 `dispose()`，只在服务停/插件卸载时触发）⇒ 只读巡检**不要**把它当廉价探活。② **绝对不要连宿主 RPC 端口做探活** ✗：`remote-host.js` 是"**父侧 listen、子进程回连**"（`ElectronChildClient` 注释原话），server 的 accept 是 `if (this.client !== undefined) this.client.attach(socket)`，而 `attach()` 第一句 `this.socket = socket` ⇒ **任何第三方回连都会顶掉现存 socket**（无鉴权、无"已连接则拒"）；随后 `fail() -> onChildExit()` **只 `server.close()`、不 kill**，而子进程的 `socket.on('close') => app.exit(0)` **永远等不到** ⇒ **3 个 electron 变成真孤儿、provider 通道断开**（本批实测：端口变 `ECONNREFUSED`、子进程全活）。要探活请用 HTTP 路由或进程表。③ **`browser_scrape` 的 `status` 实现要求带 `id`**，而 `docs/tool-reference.md` 把 `id` 标为可选并写"用 `action=status` 轮询" ⇒ **文档与实现不一致**（不带 `id` 报 `browser_scrape status requires id`）。**复核**：`node .review\20261018-浏览器批3\list-electrons.js`、`…\probe-status-idle.js idle 120`（判据今天 = **FAIL/没有空闲回收**，将来若加了回收会自动转 PASS）；证据 `.review\20261018-浏览器批3\批3-读数.md` §3/§5/§6 |
| A6⁶ | **「不做空闲回收」是有据的设计选择（批 3 决定，不擅自改第三方包）**：`dsh-browser-plus` 是 dsh-home 里的第三方包（见 A6′/R11），往里加定时器 = **手工态**，重跑导入**静默丢失**且无哈希清单能报它（A3 栽过）。⇒ 保留**两条已验证的真实回收路径**：**人关窗**（5→0 实测）与**停/重启服务**（`dispose()`，5→0 实测；`taskkill /PID <服务pid> /F` 后子进程 **+2s 内 0/3**）。**升级触发条件**（满足任一再做，且必须做在**应用侧**）：① `/status` 或探活被定期调用、常驻占用变得可观；② 出现多任务各自开窗的用法；③ 上游插件自己加了 idle 配置项（那时只改配置）。届时判据必须是"注入不回收 ⇒ 断言必红 ⇒ 原始 Buffer 三记还原 ⇒ 复绿"，且能区分"正在用"与"空闲"。**空壳判据已交付**：`probe-status-idle.js idle` |
| A7 | **「拖节点 ⇒ 真 chip」的客户端插件**（2026-10-41 新增；**2026-10-42 语义改追加，版本 0.2.0**）：`@aimm/dsh-client-chip-feed@0.2.0` 落进 `profiles\web\node_modules\@aimm\`（**4 个文件**：`package.json` / `cordis.patch.yml` / `lib/index.js`（空 apply，只为让装配行出现在 Host Loader）/ `lib/client.js`（手写 `window.__ModuleLoader__.load({id, factory})`，不经构建）），并把 `@aimm/dsh-client-chip-feed` **追加**为 `profiles\web\package.json` 的 `dsh.profile.bundles` **第 10 项**（= 生效开关；只上载荷不上清单 ⇒ 启动时打印 `skipping profile bundle`）。**载荷的真源在仓库里**：`src\dsh-chip-feed.js`（`files()` 产出四个文件的全文 + `install` / `uninstall` / `verify`；`tests\dsh-chip-feed.test.js` 31 格）。⇒ 它是**应用侧代码的数据侧投递物**：可重建、可核对、可撤回，**不是手改生成物**。<br>**2026-10-42 投喂语义（本行的"语义"部分已被本批改写，别按 0.1.0 理解）**：投喂 = **追加**，幂等 = **`seq` 去重**，两者**不是一回事**。用户真机原话「是块了，但是我先拉了两个过去，然后又选了两个过去，就会覆盖掉第一次的两个」⇒ 0.1.0 那版是 `setDraft('')` + 逐条 `insertReference`（用"清空"换幂等）⇒ 第二次投喂必然覆盖第一次。0.2.0：插件记住已应用过的 `seq` 集合（进程内、FIFO 上限 64；**不用"高水位 seq>last"**，因为调用方给的 seq 不保证单调，高水位会把合法追加静默吞掉），同 seq 直接回 `{ok:true,already:true}`（一个块都不插），新 seq 才**追加**（`input.focus()` → 光标折叠到末尾 → 等一帧 → `addFiles(refs,[])`（= 内核真人拖文件那条入口，在选区末尾批量追加）→ 退路 `insertReference` 用**末尾锚点 span**）；主进程侧另有投喂台账（`feedLedger`，FIFO 64）在**碰页面之前**短路，并对"页面上的块比台账还少"判红（= 清空回来的单向证据）。纯文本兜底同理去掉了"全选→delete"（改成光标移末尾 + 逐行 `insertText` + 行间 `insertParagraph`），幂等同样靠主进程台账。<br>⚠️ **0.2.0 必须重投**：`verify()` 会报 `drift: ['lib/client.js']`（内容级判据），不重投就是"旧载荷冒充新载荷"。 | 投递前后读数（2026-10-26 10:13 实测，**0.1.0**）：`package.json` 的 sha256 `e6a62b29…` → `c0eea242…`；载荷 4 文件 sha256（`lib/client.js` = `6c1ebaa2…`、`lib/index.js` = `84e7e221…`、`cordis.patch.yml` = `fb307696…`）；`profiles\web\node_modules` **7717 文件 / 572,696,201 B** → **7721 文件 / 572,704,304 B**（**+4 文件 / +8,103 B**，正好是那 4 个载荷文件；与 A6 的 7717 基线逐字对得上）；`profiles\web\cordis.patch.yml` 的 sha256 **前后一致** `aec65458…`（= 本项**没有**碰生成物 ✓），`cordis.yml` 与 `node_modules\.package-map.json` 也前后一致。**装配面预检**（隔离 home + 真 `--dump-config`）：`skipping profile bundle` **0 条**、装配行 id `aimm-chip-feed` **命中**、层标签含 `@aimm/dsh-client-chip-feed`（`node .review\20261041-真chip\probe-compose.js` exit 0）。<br>**0.2.0 载荷读数**（本批改完的仓库侧真值，`node .review\20261042-追加语义\check-payload.js` 可复算）：`lib/client.js` 6780 → **10721 B**（sha256 `e86c38fc…`）、`lib/index.js` 412 B（`84e7e221…`，未变）、`cordis.patch.yml` 322 B（`fb307696…`，未变）、`package.json` 589 B（版本号变 0.2.0）；**4 文件合计 12,044 B**（0.1.0 = 8,103 B，**+3,941 B 全在 client.js**）。⇒ 投递后 `profiles\web\node_modules` 应为 **7721 文件 / 572,708,245 B**（+3,941 B）。⚠️ **未验**：0.2.0 载荷尚未真正投进本机 dsh-home（本批禁跑 electron，等父代理全链放行后重投）。 | 保留 ✓（数据侧；换运行包不碰 dsh-home） | **会丢** ✗（`profiles\web\package.json` 是迁移载荷的一部分，重跑导入按 A3 同路径覆盖 ⇒ bundles 那一项与 `node_modules\@aimm\` 都会回退） | **重建**：`node .review\20261041-真chip\install-plugin.js`（幂等；写 `package.json` 前先在同目录留 `package.json.bak-aimm-chip-<时间戳>`）→ `node .review\20261041-真chip\probe-compose.js`（必须 exit 0）→ **重启应用**（插件在服务启动时装配，没有热生效）。**核对**：`node cli\mm-cli.js dsh-status --json` 的 `chipFeed.{installed,payloadOk,bundlesEntry}` 三项为 true（内容级，不是"目录存在"），`lastPrefill.{chipMode,chipReason}` 是每次投喂的现场读数。**撤回**：`node .review\20261041-真chip\install-plugin.js --uninstall`（删载荷 + 摘 bundles 项 + 收掉空 `@aimm` 容器）→ 重启。⚠️ **有效性极易静默失效** ✗：它依赖内核三处私有面 —— `ctx.sessions.scope(id)` 拿到 session 作用域 ctx、`ctx.conversation.input.for(actx)` 的 `SessionInput`（`insertReference` / `addFiles` / `setDraft`）、内置 `reference` source 的**恒等 codec**。内核改名/加校验 ⇒ chip 不出现**且不报错** ⇒ 判据是 `lastPrefill.chipMode` 变 `text` + `chipReason` 给原因（**降级必须可见**）。⚠️ **死 chip 红线**：只许用内置 `source:'reference'`；编造 source 名会在提交时被 `serializeReference` 拒（整条发送被拒、**不会**退化成文本）⇒ 主进程在**插入前**还拦一道（`src\dsh-chip-feed.js` 的 `SOURCE` 常量被改过就根本不试）。⚠️ **未验**（2026-10-41 本批）：真 `InputState.occurrences`（= "真的是 N 个块"的唯一真值）**没有验** —— 它要求真服务 + 真装插件 + 真 session，而插件要重启应用才装配；本批只验到"装配面接纳 + 载荷形状 + 降级可见"（详见 `..\.review\20261041-真chip\收口报告.md` 的"哪些验了/哪些未验"表） |

**依赖与副作用（批 2b 实测，供下次判断）**

- 体积：`profiles\web` **7554 文件 / 208,932,017 B** ⇒ **7728 文件 / 572,945,064 B**（+174 文件 / +364,013,047 B，≈ +347 MB）。（2026-10-16 投递当时快照）
- `profiles\web\node_modules` **仍 0 reparse 点**（自检第 7 项 PASS）；`profiles\node_modules` 仍 **481 链接 / 0 文件**（本批一字未写）。
- `profiles\web\cordis.yml`（223 B 空入口模板）在**每次服务启动时会被重写** —— mtime 会变，**不是**异常；`cordis.patch.yml`（生成物）本批**未改**（mtime 仍是 2026-10-10T15:03:39Z）。
- 命中 `/api/dsh-browser-plus/status` 会**真的把 Electron 子进程拉起来**（日志实证 `[dsh-browser-plus host] spawning electron: …\electron.exe`；实测 3 个 `electron.exe`，父进程 = 服务 pid，**无可见窗口**）⇒ 这条端点是"探活"而非"纯读"，下次做只读巡检要预期这个副作用。
- ~~本批**未验**：43 个 `browser_*` 工具逐个可用性、真开窗/截图/CDP、窗口生命周期（属批 3 范围）~~ ✅ **这五项已由批 3 验完**（见 A6⁗：真开窗 + 几何对拍、CDP 四域、生命周期、`browser_*` 注册面 43/43 与调用面 50 次调用 0 失败、冷启动）。
- ⚠️ **顺带发现（非本批引入）**：自检第 6 项（`overrides check`）**红** —— 生成块里 `iterate` 的 `description` 长标量被重排为多行折叠形态，与渲染器"单行"期望不一致（对应 patch 块 mtime = 2026-10-10T15:03:39Z，早于本批）；修法 = `render`（重写为单行）；**本批未擅自修，也未放宽门禁**。
  - ✅ **该红已清（2026-10-16，父代理执行）**：按渲染器自己的指示跑 `node scripts/dsh-embedded-overrides.js render`（它先备份 `cordis.patch.yml.bak-2026-10-16T09-02-07-728Z`；本脚本是 patch 文件的**唯一写者**） ⇒ 复跑 `check` **exit 0 全绿**（`✓ $presets（aimindmap ← standard, iterate ← standard）：生成块与当前内置 preset 逐行一致`）。 patch 文件当时 `30526 B / e99b39f5…` → `30515 B / 9715b0cc…`。 ⚠️ **一份 patch 里本来就不该出现 `dsh-browser-plus`** —— 它是靠 `dsh.profile.bundles` 启用的（实测 `含 dsh-browser-plus 行 = false` 是**正确形态**，不是漏配）。

| A8 | **运行包升级 0.1.7-rc.2 → 0.2.1-rc.5**（2026-11-05 收口）：`vendor\dsh` 现役 **`dsh-0.2.1-rc.5-win32-x64-63614f-2a43bbceff7b`（快照：63614 文件 / 796.4 MB）**；三个备份 `dsh-0.1.7-rc.2-backup`（27566 / 558.0 MB）、`dsh-0.2.0-rc.2-backup`（27714 / 558.5 MB）、`dsh-0.1.5-rc.1-backup`（26509 / 318.7 MB）。**上游改了什么（只列会影响我们那两块的东西）**：① `<presets>\standard.patch.yml` 的 `persona.config.suffix: Your working directory is {{cwd}}.` **被上游删掉了** ⇒ 我们生成的 preset 块跟着少了这一个键（**不是我们改丢的**；判据见 `tests\dsh-embedded-overrides.test.js` 那条"只改 prefix、其它键从运行包**现读**"）；② 新增 `time-context`（`@deepseek-ai/dsh-time-context`）与 `tool-schedule`（`@deepseek-ai/dsh-tool-schedule`）两个装配行；③ `plan-mode` 的 section 文案改；④ subagent 的 `backgroundMode` 字段去掉、`tool-subagent-codex` / `tool-subagent-claude-code` 两行消失。**升级后必做的一步（否则自检第 6 项红）**：`node scripts\dsh-embedded-overrides.js render` → `… check`。本批实测：render 前 `$presets` 与现运行包**不一致**（旧块里还带着 suffix、缺那两个新插件），render 后 `✓ 逐行一致`；写盘前自动备份 `cordis.patch.yml.bak-2026-11-05T05-08-32-655Z`。**同批跟着改的判据**：装配面夹具 `tests\fixtures\dsh-composed-tree-web.txt` 用 `node scripts\dsh-fixture-freshness.js --write` 重生成（287 → **300 行**；`tests\dsh-assembly-probe.test.js` 的层级读数与 `disabled` 三态计数同批改：59/41/18 → 50/29/21、`compaction-basic` 同名 4 → 5）。**载荷现状（重要，别拿 9 月的回执当全真值）**：`profiles\web\node_modules` 现 **10061 文件 / 558.65 MB**，而回执 `receipt-migrate-45242730bc15` 是 7543 / 199.02 MB ⇒ **自检第 4 项会 FAIL**，差的是 13 个顶层项：`electron`（A6，+345.3 MB）、`dsh-browser-plus`（A6）、`@linxin666` / `dsh-permission-rules` / `dsh-auto-review` / `dsh-cost-meter` / `dsh-plugin`（插件版本升过）、`@deepseek-ai → @deepseek-ai.stale-0.1.7-rc.2`（pnpm 把旧目录改名留档）、`@aimm`（A7 chip-feed）等。⚠️ **修法不是"重跑迁移"**：`dsh-migrate-in` 会把 `node_modules` 按源侧覆盖 ⇒ **A6 的 electron/browser-plus 与 A7 的 chip-feed 一起回退**（A2/A6 两处都写着"重跑导入会丢"）；要收口得走 A6 那条"重建三处 + bundles 清单 + 重启"的完整路径。**未验**：应用侧注入链（自检第 8 项）与"右栏真能开"（第 9 项）—— 本批没开应用；间接证据 = `dsh-home\profiles\web\hub.log` 最近一次 `Plugin Hub 已启动（profile=web）` 是 **2026-11-05T03:58:23Z**（升级之后，11:58 本地）✓。 | `vendor\dsh\manifest.json`；`npm run dsh:maint -- verify` → `OK dsh-0.2.1-rc.5-…`；`node scripts\dsh-embedded-check.js --json`（第 1/3/5/7 项 PASS，第 2 项由 maint verify 覆盖，第 4/6 项见"现状/必做"两列，第 8/9 项 UNKNOWN）；逐键 diff：`diff vendor\dsh-0.1.7-rc.2-backup\app\node_modules\@deepseek-ai\dsh-web-app\presets\standard.patch.yml vendor\dsh\app\node_modules\@deepseek-ai\dsh-web-app\presets\standard.patch.yml` | 保留 ✓（换包不碰 dsh-home） | 本次**没有重跑迁移**（理由见左列"修法不是重跑迁移"）⇒ 载荷维持现态 | **升级 / 重跑导入之后固定三步**：`render` → `check` → `embedded-check --json`（第 6 项必须 PASS）。运行包本体回滚 = `npm run dsh:maint -- rollback`，或把 `vendor\dsh-<旧版>-backup` 改回 `vendor\dsh`。⚠️ **2026-11-05 补正（重要）**：上面那句"render 后 ✓ 逐行一致"是在 **`%APPDATA%\AI MindMap\dsh-home`** 上取得的；应用用 `--user-data-dir` 启动时**真 home 在别处**，那一处至今仍是旧块 ⇒ 真 home 上自检第 6 项 **FAIL**。定位与判据见 **A9** |

| A9 | **「内置实例读的到底是哪个 dsh-home」= 本次最大的易误判点**（2026-11-05 实测）：应用以 `--user-data-dir=<某目录>` 启动 ⇒ Electron 的 `userData` 被改 ⇒ 内置实例读的是 **`<userData>\dsh-home`**，**不是** `%APPDATA%\AI MindMap\dsh-home`。本机真 home = `D:\.user_skills\.mm-runtime\ai-mind-map\ui-real\dsh-home`（同级还有 `ui-stable` 一份；**怎么区分谁在用**：`ui-stable` 的 patch 快照只有 343 B / Nov 2，`ui-real` 这份 29912 B / Nov 5 13:46 ⇒ **认字节数与 mtime，别认目录名**）。**而三处工具的默认 home 全是 `%APPDATA%\AI MindMap`**：`scripts\dsh-embedded-check.js:23`、`scripts\dsh-embedded-overrides.js:64`、`cli\commands\ui.js:74`（就是 `dsh-status` 这条诊断通道）⇒ **默认档会改/查/问一个没人读的实例，三种情况都不报错**（写：静默成功；查：退化成 UNKNOWN 或 FAIL；问：答"主界面没有响应"）。物证（同一个文件名、两份内容）：真 home `cordis.patch.yml` = `2784b2bd…` / 29912 B / mtime 2026-11-05T05:46:28Z；`%APPDATA%` 那份 = `f8936daf…` / 29024 B / 05:08:32Z，且**只有它**有 `cordis.patch.yml.bak-2026-11-05T05-08-32-655Z`（真 home 最新备份停在 10-16） ⇒ 那次 `render` 打在了错的 home 上。 | 上面两处 sha256 / 字节 / mtime 现读；`node cli/mm-cli.js dsh-status --json` ⇒ `error: 主界面没有响应或读不到状态（C:\Users\…\AppData\Roaming\AI MindMap）`（而应用**确实在跑**）| 保留 ✓（换包不碰 dsh-home） | 不适用（本行讲"定位"，不是"内容"） | **核对三件事逐条对**：① 跑 `dsh-embedded-check` / `dsh-embedded-overrides` 一律显式 `--home "<真 home>"`（或设 `AI_MINDMAP_USERDATA`）；`dsh-status` **没有**任何 override ⇒ 这个启动方式下它够不着实况（要判只能真机点一次）② 操作前后比**真 home** 的 sha256 —— 拿 `%APPDATA%` 那份的 sha 去比 = 已经在打错目标 ③ 看 `<真 home>\profiles\web\cordis.patch.yml.bak-*` **最新一条的时间是否就是本次操作** ✅ 这是唯一不会骗人的证据 |
| A10 | **本次数据侧版本对齐**（2026-11-05，全部在**真 home** 上做）：① 旧核心包隔离为 `@deepseek-ai.stale-0.1.7-rc.2`（pnpm 改名留档；更早还有 `.stale-0.1.5-rc.2`）；② `@linxin666` 整族 **0.4.3 → 0.4.14**（现读 **24 个包**，版本全部 `0.4.14`）；③ 5 个插件升级：`dsh-context 0.81.0`、`dsh-cost-meter 1.9.55`、`dsh-plugin 2.3.3`、`dsh-permission-rules 0.7.20`、`dsh-auto-review 0.15.0`；④ `profiles\web\package.json` 的依赖**恰好 6 项**、逐项对齐 = 上面 5 个 + `@linxin666/dsh-web-all 0.4.14`。⚠️ **上游 0.4.14 少了三样**：`dsh-update`、`dsh-client-ui-model-capabilities`、`dsh-remote-web-ui` —— 依赖它们的功能会**静默消失**（不报错），复核时要按名字点名找。 | 现读 `node_modules\@linxin666\*\package.json`（24/24 = 0.4.14）与 `profiles\web\package.json`（6 项，无第 7 项） | 保留 ✓（数据侧） | **会丢** ✗（重跑导入按源侧覆盖 ⇒ 回退到源侧版本） | **重建**：`dsh-migrate-in` 载荷层重放**不适用**（会把 A6/A7 一起回退，见 A8）⇒ 逐包物理替换 + 重启服务。**核对**：逐包打印 `name/version` 与上表比对（现读脚本 = `node -e` 遍历 `node_modules/@linxin666`）；`package.json` 必须恰好 6 项；**点名找那三样** —— 在 `node_modules` 里逐名找 `dsh-update` / `dsh-client-ui-model-capabilities` / `dsh-remote-web-ui` ⇒ 期望 **0 命中**（= 确实没有，不是漏看） |
| A11 | **`cordis.patch.yml` 尾部追加两条禁用**（本次升级新增，真 home 的 patch 尾部**快照**在第 514-517 行，带注释「2026-11-05 升级 0.2.1-rc.5（应用侧 home）」）：`- id: web-ui-browser-view` + `disabled: true`（与 `dsh-browser-plus` **抢 `browser_click` 工具名**）、`- id: web-ui-win-bash` + `disabled: true`（**起不来**）。⚠️ 这两条**进不了 B9 的白名单**：`scripts\dsh-embedded-overrides.js:104-109` 的 `ALLOWED` 只有 `permission` / `agent-default-model` / `permission-rules` / `auto-review` 四个 id、且**没有 `disabled` 这个键** ⇒ 今天**只能手写**，`render` 不维护它。 | 真 home patch 514-517 行；`render --dry-run` 实测**不会抹掉**它（跑前跑后 sha256 同为 `2784b2bd…`） | 保留 ✓（数据侧） | **会丢** ✗（导入按源侧覆盖 patch） | **重建**：把那 4 行写回（若想让它"可重放"，得先扩 `ALLOWED` 白名单 —— 那是 `scripts\**` 改动，另开一条）。**核对**：在 `<真 home>\profiles\web\cordis.patch.yml` 里分别数 `web-ui-browser-view` 与 `web-ui-win-bash` ⇒ 期望**两个 id 各出现一次、且各带一行 `disabled: true`** |
| A12 | **8 个本地插件登记进内置实例的 `dsh.profile.bundles`**（2026-11-05，卡 `tmw38738p`；本条 2026-11-06 补记）：bundles **10 → 18**，新增的是 `dsh-approval-plus` / `dsh-pin-memo` / `dsh-company` / `@khorsheed/dsh-client-message-tools` / `dsh-prompt-enhance` / `dsh-session-bridge` / `dsh-session-merge` / `dsh-suggest-actions`。⚠️ **它们不进 `dependencies`**（依赖仍是 6 条：`@linxin666/dsh-web-all` / `dsh-auto-review` / `dsh-context` / `dsh-cost-meter` / `dsh-permission-rules` / `dsh-plugin`）—— 本地插件是 `link:` + 目录拷贝，**只靠 bundles 里那一行才生效**；只拷目录不加这一行 ⇒ 启动时打印 `skipping profile bundle`（静默少一个插件）。⚠️ **数 symlink 别只数顶层**：顶层 6 个，第 7 个在 scoped 子目录 `node_modules/@khorsheed/` 下（顶层 `readdir` 看不见）—— 这就是"6 vs 7"争议的来源，`session-bridge` 另有 **41 个文件**。 | 现读 `profiles\web\package.json`：`dsh.profile.bundles.length = 18`、`dependencies = 6`、mtime `2026-11-05T09:56:07Z`；同目录备份 `package.json.bak-plugins-20261105T175529`（**667 B**，存在） | 保留 ✓（`package.json` 在 dsh-home 里，换运行包不碰） | **会丢** ✗（重跑导入按源侧覆盖 `package.json`） | **重建**：把 8 行追加回 `dsh.profile.bundles` 并确保对应目录在 `node_modules`（`link:` 或实体拷贝）；**核对**三条：`bundles.length === 18`、`dependencies` 仍 6 条、启动日志里 `skipping profile bundle` = **0** |
| A13 | **团队面板数据接线：实例读自己的 `dsh-company/`，此前是空壳**（2026-11-07，卡 `tmw55sw1h`）。病象：侧栏「团队」面板 0 岗位、日志 `.appdata\dsh-service.log` 反复打 `[dsh-company] loaded, members=0, shared=…\dsh-home\dsh-company\shared`。根因：插件的数据目录是 **`<真 home>\dsh-company\`**（`index.js:23-30`：`DSH_HOME` 或 `~/.dsh` 下拼 `dsh-company`），实例那份 `teams.json` 的 `active=main`、`teams\main.json` 无 `members` 键 ⇒ 0 人被**正确**读出。真数据在全局 `~/.dsh\dsh-company`：`active=tmw24cy4i`、13 人 / 200 卡。修法 = `node scripts\dsh-company-sync.js --apply` 把 `teams.json` + `teams\<active>.json` **单向复制**进实例，`.sync.json` 记源指纹（同指纹自动跳过，`--force` 才重写）；**不 junction 全局目录**的理由：①两个实例会共写同一份团队库（双写），②Windows 符号链接要管理员权限。**实例侧不回写**（面板在内置侧是只读视图，面板里改的东西下次同步会被覆盖 —— 这是口径不是 bug）。 | 接线后日志 `[dsh-company] loaded, members=13`；面板 DOM `dshco-root`=1、`dshco-member`=13、`dshco-node`=13、`dshco-task`=200；摘要 chip `13 有会话` / `13/13` / `188/200`；`.sync.json` 的 `fingerprint=f0ce559f…`、二次 `--apply` 打 `skipped: 源指纹未变` | 保留 ✓（`dsh-company\` 在 dsh-home 里，换运行包不碰） | **会丢** ✗（重跑导入按源侧覆盖 dsh-home） | **重建**：`node scripts\dsh-company-sync.js --apply`（`open-aimm.cmd` 启动前已接这一步）。**核对**：`loaded, members=13` + 面板出现 + `.sync.json` 的 `active=tmw24cy4i`。⚠️ **状态点（2026-11-07 01:00 补做，路 A′）**：插件只用 `<真 home>\sessions\**\session-*.jsonl.zstd` 判四档（`index.js:360-378`、`597-618`），所以同步还要带**会话日志**——`dsh-company-sync.js --with-sessions` 以同样单向口径把 13 个成员的日志复制到 `<真 home>\sessions\--team-mirror--\<sid>\`（大小+mtime 变了才重拷；13 个会话快照 65 MB，2026-11-07 实测）。读数：镜像后摘要出现 `4 工作中`、`N 状态未知` chip 消失（unknown=0）、无 `报错` chip ⇒ **4 工作中 + 9 空闲**；实例侧栏会话列表仍「暂无会话」（没把团队会话灌进用户列表）。**为什么不 junction**：两个 DSH 进程会共写同一批会话日志（半帧/坏帧风险）；复制只读、可回滚，代价是状态滞后到上次同步。回滚 = 删 `sessions\--team-mirror--\` + 启动命令去掉 `--with-sessions`。**同批修正了错标**：`client.js:939` 原把 `liveN`（= 绑没绑会话）写成「N 在线」，与顶部「有会话」chip 同源却两种说法 ⇒ 组织图 chip 改为按四档如实报「N 状态未知」（单源 `D:\.user_skills\dsh-company\client.js`，实例拷贝 `.appdata\dsh-home\plugins\dsh-company\client.js`，备份 `client.js.bak-20261107T0040`）；复验 chips = `13 节点` / `13 状态未知` / `深度 3` |

### B. 应用侧（本仓库代码 / 注入）

| # | 改动 | 证据 | 升级后 | 怎么核对 |
|---|---|---|---|---|
| B1 | 侧栏上限 **720 → 900** + 内核右栏**自动加宽/关掉还原**（`ensureRightbarRoom` 幂等、只在自己仍是自动宽度时还原） | `b777bc2`；`main-dsh-sidebar.js` 常量区 | 代码保留 ✓；**900/756 是内核私有常数** ✗ 内核改预算即失效 | 自检第 8/9 项 + 重读内核 `computeColumns` |
| B2 | **注入内核页面的右栏观察器**：事实信号 `data-rightbar-collapsed`（MutationObserver）+ **意图信号**（点按钮双语正则 / Ctrl+Shift+B） | `main-dsh-sidebar.js`；`dsh-status.rightbarWatcher` | 代码保留 ✓；**有效性可能静默失效** ✗（内核改文案/DOM ⇒ 装上了但永不触发，**不报错** ✗） | `dsh-status --json` 的 `rightbarWatcher ∈ {on, already}` + 人工点一次看 `rightbarOpen` |
| B3 | 观察器**超时兜底**（3s，超时记状态、下一轮重试）+ 冒烟门禁"安装必须有终态" | `a1b056c`（真机 bug：注入撞页面加载时 `executeJavaScript` 永不返回 ⇒ 状态停在 null ⇒ 永久失效 ✗） | 保留 ✓ | 冒烟 `24-*`（`安装有终态=true`） |
| B4 | **窄宽适配**（应用侧注入）：`.dsh-narrow/-xs` 类（阈值 340/460）+ `overflow-x:hidden` / `min-width:0` / `max-width:100%` + CSS 变量 `--dsh-viewport-width`；并量出 overflow 写进 `status.narrow` | `a3f24f1` / `c7c7e5c` | 代码保留 ✓；**弱依赖内核类名** ✗ 不命中也不报错 | `dsh-status --json` 的 `narrow.mode` / `narrow.metrics.overflow` 非 null |
| B5 | 左侧**原生控制栏**（30px：拖宽热区 +「—」+「✕」合一）+ 对称命令 `sidebar-only` / `dsh-sidebar`（off 连服务一起停） | `a3f24f1` / `6931919` / `4794a1c` / `fbc3746`；`src/control.js`（**无回执即报错**） | 保留 ✓ | `node cli/mm-cli.js --help` 有这三条；冒烟 22/23/24 |
| B6 | **只读诊断 `dsh-status`**（可见性/总占宽/窄宽/溢出/`rightbarOpen`/`autoWide`/`rightbarWatcher`；**白名单输出，绝不含 url/token**） | `docs/CLI.md`；`AI-GUIDE.md` §4.0 | 保留 ✓ | **升级后自检的主要仪器** ✓ |
| B7 | **指针 skill 注入**：应用孵化时写 `dsh-home\skills\ai-mind-map\SKILL.md`（幂等） | `src/dsh-sidebar-skill.js` | 保留（启动按需重写） ✓ | 文件存在 + 内容里的真源路径正确 |
| B8 | **内核事实进文档**（本台账 + `AI-GUIDE.md` §4.0 + `ARCHITECTURE.md` 侧栏段 + CHANGELOG） | 上述文件 | 保留 ✓；**756/900 等数字易腐** ✗ | 升级后重读内核源码并更新本台账 |
| B9 | **本地覆盖"可重放"**（治理 A3 的那条机制，已落地）：`dsh-home\.embedded-overrides.json`（陈述式差异：现在有 `permission.defaultPreset` 与 `$presets.aimindmap`、`$presets.iterate`）+ 渲染器 `scripts\dsh-embedded-overrides.js`（`render [--dry-run]` / `check`；白名单 4 个条目，白名单外**报错退出**；写盘前备份 `.bak-<时间>`；幂等）。**2026-10-08 扩展**：新增 `$presets` —— 渲染器会**插入**一条 `@deepseek-ai/dsh-agent-preset` 声明，清单**从运行包自带的 `presets/<cloneFrom>.patch.yml` 生成**（不手抄进仓库，避免随升级漂移）、只替换 persona 文本；`check` 会把生成块与"现在重新生成的结果"**逐行比对**（手改/半截都判红）。**2026-10-10 修正（多模式）**：生成区从"**每个 preset 各一对横幅**"改为"**一个横幅对包住全部声明**" —— 旧形态下第二个模式必然让 `check` 报红（`check` 只读第一个块），那是**误报**；现判据 = 整个生成区与"现在重新生成"逐行一致 ✓（回归单测见下）。**它同时是那份 patch 文件的唯一写者**（新增"要渲染进 patch 的东西"请扩它，别再开第二个写者 ✗） | §3-②；`tests/dsh-embedded-overrides.test.js`（26 条：锁"连跑两次 sha256 不变"、白名单边界、生成块与运行包逐行 id 对齐、**多模式单块**、check 抓手改、require 守卫） | 代码保留 ✓；overrides 在 dsh-home 里 ⇒ 按 A 类**保留** ✓ | **升级 / 重跑导入之后要跑它**：`node scripts/dsh-embedded-overrides.js render`（把手改态渲染回去）→ `node scripts/dsh-embedded-overrides.js check`（非 0 = 没生效）。自检第 6 项就是这次 `check` ✓ |
| B10 | **升级后自检**（只读、不起 Electron、10 项三态）：`scripts\dsh-embedded-check.js`（`--home` / `--json`）——§4 那张表就是它的 10 项 | `tests/dsh-embedded-check.test.js`（锁真实字段名 + `UNKNOWN ≠ PASS` + `--json` 必须是合法 JSON 数组） | 代码保留 ✓；判据依赖的字段名是**迁移侧**的（回执 + 投递包 `manifest.json`）⇒ 迁移侧改结构会让它退化 ✗ | **换运行包 / 重跑导入之后必跑**：`node scripts/dsh-embedded-check.js --json`。真值来源 = 回执 `receipt-migrate-*.json` **及其指向的** `packageDir\manifest.json`（第 3 项比 bundles、第 4 项比 `files{}` 的文件数/字节）。**UNKNOWN ≠ 通过** ✗ |
| B11 | **「每回合改动清单」这一面：内核自带，我们**不**再实现第二份**（2026-10-16 取证，决定"不做"）—— 宿主录制器 `@deepseek-ai/dsh-workspace-changes` + 客户端 `@deepseek-ai/dsh-client-ui-deliverables`（turn-tail 的**改动卡片** + 右栏 **`changes-review` tab** + 逐文件两版对比 + "在应用里打开"）。**这不是我们改的东西**，本行只记"它在哪、怎么复核" —— 因为 2026-10-16 看板卡 `5b59b657` 的前提（"内核做了这件事但**没有 UI** ⇒ 这才是缺口"）经实测**不成立**：本行就是防止下一个人再去建那份第二实现 ✗（第二份实现 = 破工程第一铁律；而且新 bundle 还要写 `profiles\web` 并重启服务） | ① 挂载点（**内核私有面，易腐**）：`<runtime>\app\node_modules\@deepseek-ai\dsh-web-app\cordis.patch.yml` 的 `- id: ui-deliverables` / `- id: workspace-changes`（**实测两行都无 `disabled:`**）；② 内置实例的 `profiles\web\cordis.patch.yml` 里这两个 id **零命中**（= 没被关掉是**正确形态**，不是漏配）；③ **运行实例**下发的客户端清单含 `@deepseek-ai/dsh-client-ui-deliverables/client.js`（探针实测 5 次命中）；④ 会话日志里 `workspace/changes` 事件确实出现（实测 **13 条**）。**⑤（2026-10-16 第二批取证：把上一轮"只在装配面推断"的那一格补成实测）** 注册是**无条件**的（`dsh-client-ui-deliverables/lib/client.js:2297` 的 `sidebarRightTabs.register` + `2298-2319` 的 `sidebar.right.pane.tab` slot，都在 `apply()` 里、**无 enabled/disabled 分支**）；而它**不是常驻 tab** —— `canOpen` 要求资源地址 `dsh-resource://changes-review/session/<sid>/<seq>/<turn>`（`:2011`），拿不到就 `throw`（`:1790`），唯一入口是回合尾部卡片里那一行 `ctx.sidebarRight.openResource(...)`（`:2286-2288`）；右栏本身**起手折叠且零 tab**（`dsh-client-ui-sidebar-right/lib/client.js:5111-5114` 逐字 "collapsed, one pane, no tabs … a collapsed column never holds a page nobody asked for"）。**⑥ 三道会把面吞掉的闸（都有出处）**：(a) **子代理会话一律不录** —— `dsh-workspace-changes/lib/types/index.js:28-29` 逐字 `return origin === 'subagent' || (delegationDepth ?? 0) > 0 ? undefined : cwd;`（实测本机 16/29 会话是子代理、`changes` **全 no**；13 个非子代理里**只有 1** 个 yes）；(b) **摘要是 Host 进程内存态** —— `:85` 的 `summary: (id, seq) => byId.get(id)?.summary(seq)` + `:125` 的 `session/disposed ⇒ forget`（实测：日志里那 13 条事件拿 `(sessionId, seq)` 问运行实例 `GET /api/changes.summary` ⇒ **13/13 `404 Change summary unavailable.`**）；(c) `developerTools.enabled` 把关**卡片本身**（`client.js:1638` 的 `showCodeDiff ? matched.changes : null`），本机**开着**（见下）。**⑦ DOM 面实测（第二条独立读数，不靠推断）**：把 SPA 装进隐藏 Electron 窗口，探到 `__DSH_BOOT__=true` / 88 条 resource / `client-ui-deliverables` resource=**1**（**已真加载**）/ `client-ui-sidebar-right` resource=**1** / `data-sidebar-right-open`=**0** / tab 元素=**0** / `[data-changes-review]`=**0** / 可见文字「改动·变更·Changes」=**0·0·0**。⚠️ **两个假绿陷阱**：① **不能用 `script[src]` 数插件** —— SPA 插件是 esbuild 的 `??` 分块、走动态 `import()`，DOM 里没有 `<script src>` 节点（第一版因此**误报全 0**；正解 = `performance.getEntriesByType('resource')`）；② **不能只等"读数稳定"就收工** —— 首帧空壳 `bodyChars=233` 时同样是稳定的（第一版差点假绿；已改成最少等 6s）。⚠️ **开关**：这一面由客户端偏好 `developerTools.enabled` 把关（内核 README 里叫 "Coding Tools"；`dsh-client-ui-deliverables/lib/client.js` 的 `showCodeDiff: ctx.configForms.developerTools.enabled`），**默认 true**（`dsh-client-ui-settings/lib/*` 的 `Schema.boolean().default(true)`）⇒ 缺失值 = 开着 | **保留 ✓**（两侧都在，我们没有新增任何东西） | 不适用（本行是"不做"的记录） | **复核命令（只读，随时可重跑）**：① 装配：`node .review/20261016-改动清单面板/probe-dsh-deliverables.js`（先 `?token=` 换 cookie 再读 SPA，打印 `ui-deliverables` 命中数与 `client.js` 地址；**不打印 token**）；② 录制器有没有在跑：`node .review/20261016-改动清单面板/probe-session-events.js`（解**多帧 zstd** 后逐字节扫 `workspace/changes`；⚠️ **不许**用 ripgrep（无扩展名 `.zstd` 会被跳过）也**不许**用 `zstdDecompressSync`（只吃第一帧 ⇒ 静默只看第一行））；③ 挂载行：`Select-String -Path <runtime>\app\node_modules\@deepseek-ai\dsh-web-app\cordis.patch.yml -Pattern 'ui-deliverables|workspace-changes'`；④ **DOM 面**：`node .review/20261016-改动清单面板2/run-dom-probe.js`（**会起一个隐藏 Electron 窗口**，读完即退；别跟 verify/冒烟并发。打印右栏折叠态、tab 元素数、`[data-changes-review]` 数、各插件 resource 加载数）；⑤ **接口面**（这条最能说明"为什么看不见"）：`node .review/20261016-改动清单面板2/probe-summary-live.js`（拿日志里真实的 `(sessionId, seq)` 问 `GET /api/changes.summary`；**判"路由在不在"必须看正文** —— 路由自己的报文是 `404 Change summary unavailable.`，网关的通用报文是 `404 not found`，而**无 cookie 时两者都 401** ⇒ 单看状态码会误判）；⑥ **分布面**：`node .review/20261016-改动清单面板2/probe-session-origin.js`（逐会话列 `origin` / `delegationDepth` / 有没有 `workspace/changes`，用来量"子代理会话到底占多少"）。**人工确认（5 秒）**：内置侧栏里让 AI 改一个文件，收尾的助手消息下方应出现**改动卡片**（多文件时带「N 个文件 / +A −D 行」表头），点其中一行应打开右栏的 **`changes-review`** tab（并排/统一对比切换）。⚠️ **三种"一定看不到"的情形都是设计、不是坏了**：① 活是**子代理**干的（⑥(a)）；② **重开过会话 / 重启过应用** ⇒ 摘要只在 Host 内存里（⑥(b)，内核 README 逐字 "A conversation reopened after a Host restart therefore has no card, and no comparison, for its earlier turns."）；③ 右栏**起手是折叠的**且**没有任何常驻「改动」入口**（⑤）⇒ 别去菜单里找，它只在卡片里点出来。⚠️ **静默失效风险**：内核若改 id 名或把这两行 compose out ⇒ 面直接消失且**不报错**（台账 R6 那一类）⇒ 升级运行包后按上面三条复核 |
| B12 | ⚠️ **「文档预览桥」取证结论：宿主打不开 `documentpreview`，本批不做**（2026-10-18，卡 `68dc71c0`）。三道门（都逐字）：① 它的**宿主侧**只有一条 `webserver/index-inject` 往页面塞 `__DSH_DOCUMENT_PREVIEW_CONFIG__`，**没有打开接口**（`dsh-client-ui-sidebar-documentpreview\lib\index.js:25-33`；全 279 个包的宿主入口 `lib/index.js` 对 `sidebarRight/openResource/openTab` **0 命中**）；② 它是**地址类型**（`patterns: ["dsh-resource://file/**"]`、`priority:"fallback"`，`lib\client.js:1083-1084`）且 `canOpen` 只认 `parseFileAddress(address)?.scope === "session"`（`:1085`）—— `parseFileAddress` **实现了** `absolute` 分支（`:78-90`）却被 `canOpen` 否掉 ⇒ **绝对路径也开不了**；③ `openResource`/`openTab` 第一句都是 `require()`，无挂载 seat 直接 `throw "sidebarRight: no session surface is mounted"`（`dsh-client-ui-sidebar-right\lib\client.js:6750-6753`、`:6403`、`:6412`）。⭐ **但它不是 `changes-review` 那种零入口**：`@deepseek-ai/dsh-client-ui-sidebar-files` 是**页面类型**（无 `patterns`）+ **guide 入口**（`id:"workspace"`、`commandId:"workspace.files"`、`order:10`，`lib\client.js:22-37`），其文件行 `tabActions.openResource(fileAddressFor(...))`（`:650`）⇒ **展开右栏 → guide →「工作区文件」→ 点文件 = 文档预览**（右栏起手 collapsed/零 tab、首次展开 seed 默认页，`dsh-client-ui-sidebar-right\lib\client.js:5110-5114` + `:584-593`；本实例 guide 入口有 `files`(10) 与 `terminal`(20)，`browser` 被 profile 门关掉）。**同批另一条读数（排除了一个原以为致命的前置）**：文件**读**不受 workspace 根约束 —— `locateFile` 不调 `confine()`（`dsh-api-workspace-files\lib\index.js:588-599`；代码注释 `:479` 逐字 "files outside it are allowed"），只有 `list()`（`:500`）受限 ⇒ 导图页附件（`projects\<proj>\attachments\…`）**可以**被预览。⚠️ **未核实**：DOM 层一次实测（要起侧栏，本批为不撞并行批次主动没起）、合成键盘事件能否触发 `workspace.files`、guide 入口框个数。**复核**：`node .review\20261018-文档预览桥-前置取证\probe-documentpreview-openable.js`（`exit 0` = 结论仍成立；`exit 1` = 运行包升级推翻了前提）；判别力 `…\prove-discrimination.js`（5/5 注入必红 + 三记还原 + `vendor/dsh` 0 漂移）。证据 `.review\20261018-文档预览桥-前置取证\`。**易腐**：`canOpen`/`patterns`/`require()` 三处都是内核私有实现；`sidebar-files` 的 guide 入口与 `workspace.files` 命令同理。 |

| B13 | **拉服务用哪个 node + 服务自己的临时目录**（2026-11-05 升级 0.2.1-rc.5 时新增，`main-dsh-sidebar.js:337-376`）：① `MM_DSH_NODE` **显式指定优先**（`:350` 进候选、`:353` 直接返回，不做探测）；否则对「运行包自带 node → 系统 node」**各探测一次能不能 `mkdtemp`**（`:345-348`），能者胜（`:352` 系统 node 兜底）；② 给侧栏服务一个**独立干净临时目录** `<userData>\dsh-tmp`（`:357`、`:373-375`），并写进子进程的 `TEMP` / `TMP` / `TMPDIR`。**根因**：运行包自带 node 与系统 node 是**逐字节相同**的同一个二进制（size / sha256 都一致），但**放在 `D:\` 工程目录下**运行时 `mkdtemp` 一律 **EPERM** —— 这是**路径级**限制，不是 ACL、不是只读属性；同一份二进制放到 `C:\Program Files\nodejs` 下就正常。⇒ 0.2.1 的核心插件 `spill-local` 启动即要建私有 spill 根 ⇒ 不修就是 `startup failed`。 | `main-dsh-sidebar.js:337-376`（注释里逐条写了实测）；本机 `<userData>\dsh-tmp` 存在 | 代码保留 ✓（应用侧不进 dsh-home ⇒ 重跑导入不受影响）；**有效性依赖内核** ✗（`spill-local` 改名或换行为 ⇒ 这段探测变成无用功，且**不报错**） | **核对**：起侧栏后日志出现 `[sidebar] 用外部 node 拉服务:` = 走了兜底档；`MM_DSH_NODE=<系统 node> npm start` 能起 = 显式档有效；删掉 `dsh-tmp` 重启应自动重建；**反证**：把服务的 `TEMP` 指回 `%TEMP%` 应重现 `startup failed` |

### C. 运行包侧（vendor\dsh）

| # | 事实 | 证据 |
|---|---|---|
| C1 | 现役 **`dsh 0.2.1-rc.5`**（id `dsh-0.2.1-rc.5-win32-x64-63614f-…`，63614 文件 / 796.4 MB，2026-11-05 换包；见 A8）；三个备份：`vendor/dsh-0.1.7-rc.2-backup`、`vendor/dsh-0.2.0-rc.2-backup`、`vendor/dsh-0.1.5-rc.1-backup` | `vendor\dsh\manifest.json` |
| C2 | **升级通道**：`npm run dsh:vendor`（`--out` 必须是不存在的新目录，绝不覆盖）→ `npm run dsh:maint -- import <包目录>`（装到 `userData\dsh-runtimes\<id>` + `active.json` **原子切换**；`rollback` 回 bundled） | `scripts\vendor-dsh.js`、`scripts\dsh-maintenance.js`、`src\dsh-package.js` |
| C3 | 本次**对 vendor 零补丁** ✓（抽查 `app\lib\bin.js`、`app\package.json` 与全局安装 SHA256 完全一致） | 哈希比对 |

## 3. "升级不丢改动"的三条机制（含治理 A3）

**① 台账即真源**：本文件；改动同批更新，`npm run docs:registry` 重生成登记表。

**② 把手工态变成"可重放"**（治理 A3 ✗）：
- 新增陈述式 `dsh-home\.embedded-overrides.json`（**只写差异**：`defaultPreset` / `provider` / `model` / `reasoningEffort` / `rulesFile`）；
- 新增纯函数脚本 `scripts\dsh-embedded-overrides.js`，把 overrides **渲染进** `profiles\web\cordis.patch.yml`；
- 固定顺序：`migrate-in apply` → `overrides render` → 重启服务。**禁止**迁移后手工编辑该文件 ✗。
- 验证三条（报错必须含"对象 + 期望 + 实际"）：连跑两次 sha256 不变（幂等）✓；
  临时副本重放后与现网**逐字节**一致（重放证明）✓；解析 YAML 断言字段相等 ✓。

**③ 换包固定流程**（顺序即防线）：
停服务 → **备份配置层到 dsh-home 之外**（记前后 sha256）→ 制新包到 `vendor\dsh-<ver>`（新目录）→
旧包改名 `*-backup` → 新包改名 `vendor\dsh` → `npm run dsh:maint -- verify` → 重启 → 自检 → 更新本台账 + CHANGELOG。
**禁止**：编辑 `vendor\dsh\**` ✗、编辑 `userData\dsh-runtimes\**` ✗。

## 4. 升级后自检清单（10 项；一条命令 + 人工两项）

| # | 检查 | 判据 |
|---|---|---|
| 1 | 运行包版本 | `manifest.dshVersion` == 目标 |
| 2 | 运行包**零补丁** | `npm run dsh:maint -- verify` 通过 |
| 3 | profile 清单 | 投递包那 **8 项**逐字在、且顺序不变；**现网允许更多**（多出来的是目的侧既有 + A6 新增的 `dsh-browser-plus`）。脚本的判据就是这个（2026-10-16 实测：现网 9 项 = PASS ✓） |
| 4 | 载荷完整 | 真值 = 投递包 `manifest.json` 的 `files{}`（**7543 文件 / 199.02 MB**，容差 0）；**实测会比它大**（2026-10-16：7717 文件 / 572,696,201 B）⇒ 这一项在本批**预期 FAIL**，差额 = A6 的 174 文件（插件 89 + electron 85）；差额来源必须能用 A6 的数字逐条对上，否则才算真问题 |
| 5 | **模式被声明**（2026-10-08 更正判据） | `overrides.$presets` 里每个模式都在 `cordis.patch.yml` 里有对应的 `- id: preset-<id>` 行。**旧判据**（`.agent-presets\<name>` 的文件数与哈希）**已废** —— 内核不再读那个目录（见 A1 更正），它核对的是**不影响生效的副本** ✗；遗留目录现在只作为**信息**附带报告。内容级核对（生成块逐行比对）在第 6 项，不在这里重复 |
| 6 | 本地覆盖生效 | `cordis.patch.yml` 的 `defaultPreset/model/rulesFile` == overrides 渲染结果；**且 `$presets` 的生成块与"现在重新生成的结果"逐行一致** —— 判据是**整个生成区**（一个横幅对里有**全部**模式的声明；**文件里有几个生成块恒等于 1** ⇒ 多模式不再误报），手改/半截/旧形态（一模式一块）都算没生效 ✗ |
| 7 | **独立性** | payload 内零 reparse 点；无"源机器绝对路径"引用（复用迁移的 I1/I2 判据） |
| 8 | 注入链完好 | `node cli/mm-cli.js dsh-status --json`：`narrow.mode` 与 `rightbarWatcher` **都非 null** |
| 9 | 内核事实仍成立 | 把侧栏拖到 900 ⇒ 点「打开侧边栏」⇒ 右栏真的出现（`rightbarOpen=true`、`autoWide` 有还原值）—— **人工确认**（判据不可机械判定，故不做硬门禁 ✗） |
| 10 | 状态未被污染 | 回执 `deployed[]` 里没有 `sessions/ storages/ dsh-usage/ task-board/ skills/` |

### 4.1 最近一次实测快照（2026-11-05T05:47Z · 真 home = `…\ui-real\dsh-home` · `cordis.patch.yml` = `2784b2bd…`）

> 命令：`node scripts/dsh-embedded-check.js --home "D:/.user_skills/.mm-runtime/ai-mind-map/ui-real/dsh-home" --json`
> 合计 **PASS 5 · FAIL 2 · UNKNOWN 3**。**UNKNOWN 不许读成通过** ✗。

| # | 状态 | 依据（现跑读数，不是推断） |
|---|---|---|
| 1 | **PASS** | `manifest` = `dsh-0.2.1-rc.5-win32-x64-63614f-2a43bbceff7b` |
| 2 | **PASS**（脚本自己报 UNKNOWN，因为它不代跑） | 我另跑 `npm run dsh:maint -- verify` ⇒ `OK dsh-0.2.1-rc.5-win32-x64-63614f-2a43bbceff7b（source=bundled，dsh 0.2.1-rc.5，pnpm 10.15.1）` |
| 3 | **PASS** | 投递包 8 项全在且顺序不变（现网 10 项，多出的是目的侧既有） |
| 4 | **FAIL**（预期内） | 期望 7543 文件 / 199.02 MB，实际 **10061 文件 / 558.65 MB** —— 差额是 A8 逐项点名的 13 个顶层项（A6/A7/被升过版本的插件） |
| 5 | **PASS** | 已声明且在 patch 里：`aimindmap`、`iterate` |
| 6 | **FAIL** | `✗ $presets（aimindmap, iterate）：生成块与"现在重新生成"的结果不一致` ⇒ 真 home 上**没有跑过 render**（A9：那次打在了 `%APPDATA%` 上）。**修法 = 带 `--home` 重跑 `render` → `check`，本次未执行**（会写老板正在用的实例） |
| 7 | **PASS** | payload 内 reparse 点 = 0 |
| 8 | **UNKNOWN** | **不是"应用没开"** —— 应用在跑，但 `dsh-status` 的 userData 写死 `%APPDATA%\AI MindMap`（`cli\commands\ui.js:74`）⇒ 够不着 `--user-data-dir` 启动的实例。判它只能真机点一次 |
| 9 | **UNKNOWN** | 人工项：侧栏拖到 900 → 点「打开侧边栏」→ 读 `rightbarOpen` / `autoWide`。本次没做 |
| 10 | **PASS** | 回执 7553 项里没有首段是状态目录（sessions / storages / dsh-usage / task-board / skills）的 ✓ |

## 5. 已知风险与开放问题

| # | 风险 | 说明 |
|---|---|---|
| R1 | 目标机 DSH 版本不同 | 插件版本闭包不成立（现有 `dsh-closure` 阻断）；"只导配置层"的降级路径没人验证过 |
| R2 | 原生依赖跨机器 | payload 含 `sharp` / `node-pty` / `koffi` / `@img/*`；内置 pnpm 不认 allowBuilds ⇒ 原生构建会被**静默跳过** ⇒ 只能物理复制本机 ABI 的二进制；ARM64 可能不可用 |
| R3 | **插件侧没有许可证门禁** ✗ | Node 侧有"缺许可证直接失败"的硬约束 ✓，但 `@linxin666/*` 等插件能否随应用分发**未知** ⇒ 对外分发前需要一条门禁 |
| R4 | 体积与断网 | payload 现 558.65 MB（含 A6 的 electron 345 MB；回执基线是 199 MB）、运行包 796.4 MB（快照，dsh 0.2.1-rc.5）；断网时只能走 zip 包 |
| R5 | 手工态（A3） | 不治理，别人的机器上会重演 |
| R6 | 内核私有依赖 ⇒ 静默失效 | 观察器/窄宽 CSS 都依赖内核 DOM 与文案；变了**不报错** ✗ ⇒ 靠 `dsh-status` + 自检第 9 项；新增的第三方运行时静默失效风险见 R11 |
| R7 | 配置与状态路径混放 | 迁移靠**路径白名单**而非内容分类 ⇒ 加新插件类型容易漏 |
| R8 | 快照漂移 | 本台账带清点时刻；并发编辑会让"改了什么"漂移 ⇒ 更新时一并改时刻 |
| R9 | **已结案（2026-10-16 隔离实验）**：`profiles\node_modules` 真实目录之谜 | **结论：新插件一律写 `profiles\web\node_modules`（web 级）**，依据见 `A6′` 行尾的补记。⚠️ **谜面本身是计数错觉**（2026-10-23 现测复核）：顶层 186 项 = **163 链接 + 23 真实目录 + 0 文件**，而 23 个"真实目录"**全是 `@scope` 容器、容器里的条目也全是链接**（合计 318）⇒ 163 + 318 = **481**，正是 `:54` 那个数（**递归口径**）⇒ **包本体全是链接，容器是 Windows 放 junction 的必要前提**，与迁移铁律 #4 不冲突。原写的"真实目录与 reparse 点混存"是**把容器目录数进了真实包目录** ⇒ 措辞已订正 |
| R10 | **开放**：两侧没有共同版本锚 | 建议 `dsh-home\.embedded-state.json`（上次 opId + 源指纹 + overrides 哈希）让下次迁移能**主动报出**"源变了 / 本地改过了" |
| R11 | **第三方运行时依赖**（2026-10-16 新增，见 A6/A6′）：`profiles\web\node_modules\electron@42.9.3`（~345 MB）**既不在 `vendor\dsh` 的哈希清单里、也不属我方代码** ⇒ `dsh:maint -- verify` 与自检**都不会**报它；它随 A6 保留、随重跑导入丢失，且插件对版本是**精确锁**（42.9.3）。症状是**静默退化成 500**（`no usable browser provider is registered`），不是报错。核对 = A6′ 那 5 条读数（尤其 `probeElectronAvailability() === true`） |（2026-10-16 投递当时快照）
| R12 | **工具默认 home ≠ 应用实读 home**（2026-11-05 新增，本次踩中） | 三处工具默认 `%APPDATA%\AI MindMap`（见 A9），而应用 `--user-data-dir` 启动时真 home 在别处 ⇒ `render` 静默改错目录、`check` 退化成 UNKNOWN/FAIL、`dsh-status` 答"主界面没有响应"。**没有门禁能守**（这是机器本地状态，进不了 `verify`）⇒ 只能靠两条人肉证据：比 sha256、看 `.bak-*` 最新时间 |

## P6 会话标题：取证结论（2026-10-08，**不改内核**）

**用户现象**：侧栏工作区历史里，会话要**点开那条记录**才会出现名字。

**取证（读数据侧实况 ✓ 不猜）**：
- 标题**确实存在**且**确实会生成**：`dsh-home/storages/session_projcache/sessions/<session-id>.json` 的
  `record.rows.title` 里就是标题本身（实测 **8/8** 个会话都有，例如「我是谁」「TCP 连接管理讲解」），
  同目录还有 `record.rows.titleInput`（保存用来生成标题的输入，含首条消息文本 ✓）。
- **写入者**是内核插件 `@deepseek-ai/dsh-session-title`（`vendor/dsh/app/node_modules/@deepseek-ai/`）
  —— 它把 `title` 与 `titleInput` 做成两个**会话投影**行 ✓。
- 标题行的 `seq` 明显**晚于**首条消息（实测一例：title 在 seq=20，而 titleInput.first 在 seq=8）
  ⇒ 它是**会话进行到一定阶段才生成**的 ✓ 而不是"会话一开始就有" ✓。

**结论（含"升级会不会丢"）**：
- 这是**内核行为**，不是本仓库代码、也不是注入层 ⇒ **不属于应用侧可改范围** ✓
  ⇒ 按既定纪律**不 patch `vendor/dsh`** ✓（打了也一定在下次升级运行包时丢 ✗，而且 `dsh:maint -- verify` 会判红 ✗）。
- 因此本项**不产生任何"升级会丢"的改动** ✓：台账里只留结论与复核方法 ✓。

**复核命令（任何时候都能重跑，只读）**：
```bash
# 看标题是否存在（Windows：%APPDATA%\AI MindMap\dsh-home）
node -e "const fs=require('fs'),p=process.argv[1];for(const f of fs.readdirSync(p)){const o=JSON.parse(fs.readFileSync(p+'/'+f,'utf8'));const r=(o.record&&o.record.rows)||{};console.log(f.slice(0,20), r.title? JSON.stringify(r.title.val) : '(无标题)');}" "<dsh-home>/storages/session_projcache/sessions"
# 看谁在写这两个字段（应命中 dsh-session-title ✓）
#   在 vendor/dsh/app/node_modules/@deepseek-ai 下搜 titleInput
```

**若仍要改善体验，可选的三条路（都需用户拍板 ✓ 我没有擅自做）**：
1. **不动内核**：接受"新会话名字晚一点出现"（内核设计如此 ✓ 最稳 ✓）；
2. **应用侧兜底**（我们自己的只读入口）：在 `mm-cli` 里加一条"列出会话及其标题"的命令 ✓
   —— 只读 `session_projcache` ✓ 不写内核文件 ✓ 也不受升级影响 ✓；
3. **写回数据侧**（风险最高 ✗）：由我们的代码在会话缺标题时**补写** `record.rows.title` ✗
   —— 这属于"手工编辑生成物" ✗（本台账 §0 铁律 3 明确禁止 ✓），只应在用户明确要求且接受风险时做 ✓。

---

## 全局 profile（`~/.dsh/profiles/web`）· 2026-11-06 六包升到 0.2.1-rc.5 的验收

> 本文件其余部分讲的是**内置实例**（`<userData>\dsh-home`）。这一节记的是**全局**那套（`~/.dsh`）——两套
> 互不相干、各有各的 home 与 node_modules；记在同一份台账里的理由只有一条：**坏法一样**（宿主/运行包换版后，
> 插件静默失效且不报错）。

### 本次升级（助理手工执行，本文只做验收，未重做）

| 项 | 读数 |
|---|---|
| 改了什么 | 6 个核心包 **0.1.7-rc.2 → 0.2.1-rc.5**：`dsh-brand` / `dsh-llm` / `dsh-timeout` / `dsh-typert-protocol` / `dsh-util-crypto` / `dsh-util-values`（逐包读 `node_modules/@deepseek-ai/*/package.json`；同目录另两个 `cosmokit 1.8.6`、`schemastery 3.18.5` **未变**） |
| 时间 | `2026-11-06T08:08:22Z`（`package.json` 与 `pnpm-lock.yaml` 的 mtime，本地 16:08） |
| package.json | 由**未声明**变成**显式 6 条 pin `0.2.1-rc.5`**（备份那份 `dependencies` 里一条都没有） |
| 备份 | `D:\.user_skills\.mm-runtime\dsh-profile-web-backup-20261106`：`package.json` 1453 B · `pnpm-lock.yaml` 32991 B · `cordis.yml` 223 B · `cordis.patch.yml` 14684 B · `node_modules-@deepseek-ai` **8 项** |

### 验收读数（2026-11-06 现跑）

| # | 检查 | 命令 | 读数 | 判定 |
|---|---|---|---|---|
| 1 | 版本 | `dsh --version` | `0.2.1-rc.5` | **PASS** |
| 2 | 六包真装上 | 逐包读 `package.json` | 6/6 = `0.2.1-rc.5` | **PASS** |
| 3 | peer 冲突 | `pnpm peers check` | exit 1：**17 个 `missing peer`**、**0 个 `unmet/conflicting`** | **不是回归**（见下） |
| 4 | 装配自检 | `dsh --profile web --dump-config` | exit **0** / **1529 行**（快照）/ `skipping profile bundle` **0** 条 | **PASS** |
| 5 | 两个用 `dsh-llm` 的插件（装配面） | 同上，grep | `- id: message-tools` + `name: '@khorsheed/dsh-client-message-tools'`；`- id: prompt-enhance` + `name: dsh-prompt-enhance` | **PASS（装配面）** |
| 6 | 两个插件**运行面**能不能加载 | —— | 见下「未验」 | **UNKNOWN** |

**第 3 行为什么不算红（判据是"缺"≠"冲突"）**：17 条**全是 `missing peer`**，索要的是**宿主运行时提供**的包 ——
`@deepseek-ai/cordis`（宿主目录里真有）、`dsh-*` 核心面与 `react` / `react-dom`（由宿主/客户端 bundle 提供）：
profile 本来就不装它们。判据一条命令：`pnpm peers check 2>&1 | grep -c "unmet\|conflicting"` ⇒ **0**。
另一条更强的证据：这些 peer 的索要者里**有一半是升级前就在的包** —— `dsh-context@0.81.0`、`dsh-auto-review@0.15.0`、
`dsh-permission-rules@0.7.20` 与 19 个 `@linxin666@0.4.14` **全在备份的 package.json 里** ⇒ 用旧树跑同一条命令，
这 17 条里的大半一条都不会少。**没有 `unmet`（版本对不上）才是"无回归"的判据；"缺"是这套 profile 的常态。**

### 未验（如实写）

- **两个插件的运行面**：`hub.log` 最后一条 `Plugin Hub 已启动（profile=web）` 是 **2026-11-05T06:30:44Z**，
  **早于本次升级（11-06 16:08）** ⇒ **升级后 web 服务一次都没启动过**，所以"插件 `apply()` 成没成功"没有读数。
  要验只需起一次：`dsh web` 后看 `hub.log` 有没有这两个插件的加载行 / 有没有 error 行。
  **本次没起**：会占端口、可能抢用户正在用的实例 —— 这类"起服务"的动作留给助理/用户。
- 因此**没有触发回滚**（回滚条件是"真红"：版本不符 / 出现 `unmet` 版本冲突 / `dump-config` 非 0；三条都没发生）。

### 回滚（只在出现真红时用）

```bash
P="$USERPROFILE/.dsh/profiles/web"; B="D:/.user_skills/.mm-runtime/dsh-profile-web-backup-20261106"
# 0) 先停掉在跑的 web 服务（node_modules 被占用时替换会失败/留半截）
cp -f "$B/package.json"       "$P/package.json"
cp -f "$B/pnpm-lock.yaml"     "$P/pnpm-lock.yaml"
cp -f "$B/cordis.yml"         "$P/cordis.yml"
cp -f "$B/cordis.patch.yml"   "$P/cordis.patch.yml"
rm -rf "$P/node_modules/@deepseek-ai"
cp -a  "$B/node_modules-@deepseek-ai" "$P/node_modules/@deepseek-ai"
# 核对：版本应回到 0.1.7-rc.2，且装配仍 exit 0
node -p "require('$P/node_modules/@deepseek-ai/dsh-llm/package.json').version"
dsh --profile web --dump-config > /dev/null && echo "dump-config exit 0"
```


---

## 内置实例的数据目录搬到 `.appdata`（卡 `tmw4pc14x`，2026-11-06）· 读数与回滚

> 机制与优先级见 `docs/ARCHITECTURE.md` **§10**（本节只记**这次的读数**与**怎么退回去**，不重复那份设计说明）。

### 这次换到了哪

| 项 | 读数（2026-11-06 快照） |
|---|---|
| 运行中的数据目录 | `<工程>/.appdata/`（由 `AI_MINDMAP_USER_DATA` 指过去；启动脚本 `npm run start:personal`） |
| `.appdata/dsh-home` | **12 733 文件 / 599.3 MB**，mtime `2026-11-06T08:42:38Z` |
| 旧 `%APPDATA%\AI MindMap\dsh-home` | **234 245 文件 / 2680.1 MB**（**只读，一个字节没动**；两次快照差 20 倍是因为它多攒了别处的会话/缓存） |
| 服务坐标 | `.appdata/dsh-service.json` ⇒ `pid 34944` · `http://127.0.0.1:3153/…` · `since 2026-11-06T08:42:42Z` |
| 运行锁 | `.appdata/dsh-runtime.lock` ⇒ `holder:"service"` · `owner.op:"sidebar"` · `since 2026-11-06T08:42:19Z` |
| 侧栏偏好 | `.appdata/dsh-sidebar-prefs.json` ⇒ `width 420` · `lastProject "AI产品经理"` |

**判据（"真的搬过去了"不是感觉）**：上表三样都在 `.appdata/` 里、且 `dsh-service.log` 末尾有
`Plugin Hub 已启动（profile=web）`；同时 `%APPDATA%\AI MindMap\dsh-home` 的 **mtime 停在迁移前**（= 没被写）。

### 回滚（三种诉求，别混）

```bash
# ① 只想回到"默认 %APPDATA%"：什么都不用删 —— 不走脚本就是默认行为
npm start                       # = 数据仍在 %APPDATA%\AI MindMap，与迁移前一致

# ② 想换一个数据目录（不删任何数据）
AI_MINDMAP_USER_DATA=D:\somewhere npm run start:personal

# ③ 想彻底不用 .appdata（**会丢掉里面那些会话/插件状态**，先确认没有只存在这里的东西）
#    0) 先停侧栏服务（菜单：视图 → 停止 DSH 服务）
rm -rf .appdata                 # Windows: rmdir /s /q .appdata
```

**R 类风险**：`.appdata/dsh-home` 里的 `profiles\web\node_modules` 是**这 599 MB（快照）的大头** ——
删了它，插件要重新装；`dsh-service.json` 里的 token 是**活的凭据**，别贴进文档/工单。

**与"全局 profile"那条的关系**：`~/.dsh/profiles/web`（全局，见上一节）与 `<工程>\.appdata\dsh-home\profiles\web`（内置）
是**两套**，各升各的、各有各的回滚；不要把一处的备份用到另一处。
