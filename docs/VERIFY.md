# 验证基线（VERIFY）

<!-- registry（本块是 §5 登记表的**数据源**；改完跑 `npm run docs:registry` 重新生成表）
层: 契约
作用: 验证基线（各类计数 + 验证链）
不该写: 被测功能说明
更新方式: `doc-facts --write` 生成
-->

> 本文件由 `node scripts/doc-facts.js --write` **自动生成**，请勿手改。
> 作用：本工程「易腐事实」的唯一权威副本（命令数 / 工具数 / 用例数 / 断言数 / 版本号）。
> 其他文档**不要**再抄写这些数字，改为引用本文件，或直接运行 `node scripts/doc-facts.js`。

## 权威值

| 事实 | 值 | 来源 |
|------|----|------|
| CLI 命令数 | 106 | `cli/registry.js`（`registry.list().length`） |
| MCP 工具数 | 67 | `scripts/mcp-server.js`（导出的 `TOOLS.length`） |
| 单元测试 | 5119 用例 / 316 文件 | `tests/*.test.js`（vitest） |
| CLI 集成断言 | 711 | `scripts/cli-integration.js` |
| 冒烟断言 | 500 | `scripts/smoke-assertions.js` |
| 视觉断言（L2 关键区域） | 2 | `scripts/vision/roi-assertions.js`（`ROIS.length`） |
| 版本号 | 0.19.0 | `package.json` / `src/config.js` / `package-lock.json`（须一致） |

## 验证链

> **执行顺序、每步命令与耗时预算的唯一定义在 `scripts/verify.js`**；本表由它渲染，勿手改。

```bash
npm run verify    # 编码完整性 → 文档登记与家门 → 截断防护 → 规则文件自洽 → 可见性判据 → 冒烟域内自收尾 → 单向依赖 → 连带清单 → 确定性产物 → 标签词表契约 → 单测超时口径单源 → 单元测试 → 文档数字与版本一致 → CLI 集成断言 → 数据校验 → 冒烟（Electron 无头）（合计预算 1770s）
```

每步可单独运行；下表即 `docs/RULES.md` §2 的**门禁表**（§2 是唯一真源，本表从实现现算），顺序与 verify 链一致：

| 步 | 门禁 | 命令 | 耗时预算 | 覆盖 |
|----|------|------|---------|------|
| 1 | G1 | `npm run check:encoding` | 10s | 文件编码完整性：UTF-8 BOM / U+FFFD / 经典乱码特征；**提交进 index 的文本行尾一律 LF**（判的是**提交面** —— 工作树混合由 `core.autocrlf` 决定，**不判**）；扫描面 = **git 判为文本的跟踪文件（不看扩展名）** + `TEXT_EXT` 白名单只管非受管转储，**没扫什么每次运行都打印** |
| 2 | G8 | `npm run check:docs` | 10s | 文档登记与家门：表外文档 / 散落文档 / 工程根与顶层目录乱放 / 悬挂登记（登记表 = `docs/ARCHITECTURE.md` §5；工作产物区 = `.review/`） |
| 2b | T1 | `node scripts/truncation-guard.js` | 10s | 截断防护：scripts/ src/ cli/ renderer/ + main.js、preload.js、main-dsh-sidebar.js 里的 .js —— 体积 < 200 B 或内容恰为编码名（utf8/ascii/base64…）⇒ 红；静态扫「第二参就是 encoding」的写盘调用形态（4 字节事故的直接成因） |
| 3 | G9 | `npm run check:rules` | 10s | 规则文件自洽：声明条数 == 表格行数 / 表格未被引用块或空行打断 / 编号引用闭合 / 实现列点名的脚本存在 |
| 4 | V1 | `node scripts/visibility-judge-check.js` | 10s | 冒烟断言**判据的来源**：名字里声称"可见/看不见/遮挡/在框外/在面板内"的断言，必须有真判据（`elementFromPoint` 命中测试 / `scanRegion` 等真帧像素）或一行显式豁免（`判据-豁免: <原因>`）—— 只用 rect / 类名 / `style.display` 判"可见"的断言对**裁切与遮挡是盲的**（实测：同一元素被 `overflow:hidden` 裁掉时 rect 读数与正常显示完全相同，而真帧像素 81 vs 768） |
| 5 | V2 | `node scripts/smoke-state-check.js` | 10s | 冒烟**域内自收尾**（跨域状态污染）：凡是会**留下浮层/模态**的动作（`addNode`/`addTopic` 会顺手打开「编辑节点」框；`openFilePreview`/`openAudit`/`openPalette`/… 各自留下浮层），域末必须给出收尾（共用入口 `closeDialogs(ctx)`，或产品自己的关闭口）或写一行豁免 —— 而"每域隔离"收不掉 DOM 模态（它只还原项目数据 + 重开项目）⇒ 模态会跨域存活、盖住后面域的画布（实测：域 16 一处漏关 ⇒ 域 36/37 连锁红 11 条，而那两个文件一行都没改过 ✗）。运行时兜底是 main.js 的"域开始的干净前置"（有残留 ⇒ 该域判红并**点名是哪个域留下的**） |
| 6 | S1 | `node scripts/dep-direction-check.js` | 10s | **单向依赖**（声明在 `docs/ARCHITECTURE.md` §4 原则 2：renderer → main/scripts → cli → src，不反向依赖）：扫第一方源码的 `require`/`import` 边，按**单源分层图**（本门禁的 `LAYERS`，只写一处）判方向 —— **反向边即红并指名 `A → B`**，同层成环与"指向分层图之外"也判红（在册豁免除外）。它守的正是 skill 点名的"性质成立、检查没建"那一类：这条约束一直成立（实测零回边），但**一次顺手 `require` 就能破而全链不红** ✗ |
| 7 | S2 | `node scripts/collateral-check.js` | 10s | **改动即连带清单**：把"改动类型 → 连带处"做成**单源表**（本脚本的 `COLLATERAL`），并对其中**尚未机制化**的那几处直接断言（① MCP 派发到的每条 CLI 命令都必须存在；② 每个冒烟域都必须在断言注册面的索引里）；已机制化的那几处（G8 / G7 / G6 / V2 / V1 / G8 第 ⑮ 条…）**指过去复用**，只校验那个门禁真的挂在链上 ✗ 不重做。`--list` 现场打印全表（报错即指路） |
| 8 | S3 | `node scripts/determinism-check.js` | 10s | **确定性产物**（判据 `A-08`）：产物登记表（声明面 = `docs/ARCHITECTURE.md` §5.2，双向闭包）里**真值比**的产物必须"同一状态**连续两次**重算逐字节相同"（含时钟 / 随机 / 顺序 / 工作区四类扰动，差异来源可分类）；**允许不确定**的产物必须在生成器里**点名标注**"非确定性、不得当真值"；自述是生成物却没进表的一律判红。**乙档上线**：被当证据真值用、但判定尚不存在的那些住在**门禁侧的封闭欠账册**里（`--debt` 现场取，只减不增，修好忘销账或册上对象不存在都判红） |
| 9 | S4 | `node scripts/doc-facts.js --vocab` | 10s | **标签词表契约**：`docs/TAGS.md` 的「适用范围」清单（**扫描面的唯一来源**）↔ 真实 `projects/` —— 三条判据照 `docs/TAGS.md` §8 ① 与 §4，**不新造**：**闭集**（出现的标签必须都在 §4 的词表里）· **落点下限**（≥5 个节点，或 ≥3 且 §4 该行写明「门面特性」）· **词表空转**（§4 有、扫描面 0 落点）。**范围之外的项目一律不判**（实测：`comnet` 用的那套标签 —— `协议`/`机制`/`概念`… —— 是**另一份词表**，不是越界）⇒ 这是本步与"扫全库"判据的**全部区别**。它**判不了**"标签打得对不对" |
| 10 | S5 | `node scripts/vitest-timeout-check.js` | 10s | **单测超时口径单源**：`vitest.config.mjs:67-68` 是 `testTimeout` / `hookTimeout` 的**唯一真源**，`tests/` 里不许再各写一份 per-test 超时（实测清掉了 `doc-import.test.js:222`/`:245` 两处 `}, 30000);`）。**判据不是 grep，是真 tokenizer**（注释 / 字符串 / 模板 / 正则 / 括号配平），只认 `it`/`test` 的**第三位置参数**、`{ timeout }` 选项、`vi.setConfig({ testTimeout })`。**三档** = 判红 / 只报告（子进程 `timeout:` —— 那是「**子进程最多活多久**」，与「vitest 等多久」是两个维度、**没有换算关系**，宽泛匹配会 6 处假红）/ 在册 `PER_TEST_DEBT`（**上限 2，只减不增**）。它**判不了**「某个用例是不是该拆」 |
| 11 | G3 | `npm test`（附加 JSON reporter 把用例数交给 G6，省一次 vitest 重跑） | 96s | 共享核心 `src/` 各模块（含 data-store 原子写、BOM 容错与并发版本闸门） |
| 12 | G6 | `node scripts/doc-facts.js --check` | 20s | 文档数字与真值一致（含**第一屏 `SKILL.md` 自报的验证链步骤数** == `STEPS.length`）、版本号四处一致 |
| 13 | G7 | 同上（重算比对） | （与 G6 同一次调用） | 生成物是否过期（`docs/CLI.md` 与 registry 一致） |
| 14 | G4 | `node scripts/cli-integration.js` | 60s | 全部 CLI 命令端到端（**进程内调用**，临时项目，自动清理） |
| 15 | G2 | `node cli/mm-cli.js validate-all` | 15s | 全部项目结构 + 悬挂链接 + 环 |
| 16 | G5 | `npm run smoke` | 1340s | 渲染层（Electron 无头，含监听器泄漏回归）+ **真实数据隔离**；**分两档**（定档 = `scripts/verify.js` 的 `decideG5Tier`；名单与域数/断言数的**现算值** = `scripts/smoke-assertions.js` 的 `TIERS` / `tierSummary()`，每次冒烟都会打印）：`fast` = 只跑 `core` 域（**不产**截图 / 取景记录 / 视觉断言）、`full` = 全部域 + 视觉断言 + 取景记录；**必须 full 的条件（可判定）**：`--release` 放行点 / `--g5=full` / 历史里没有全量档 / 上次全量档是红的 / 距上次成功全量档 ≥ 24h / 取不到改动清单 / 改动命中 `scripts/smoke/**`·`scripts/smoke-*.js`·`main.js`。每次运行都打印**逐域耗时排行**（`summarizeTiming`），G5 预算按档取（快档 = `G5_FAST_BUDGET_MS`） |

> **只改了某一条冒烟断言时不必跑全链**：`SMOKE_ONLY=<文件前缀> npm run smoke`
> （等价写法 `electron . --smoke-only=<文件前缀>`）只跑选中的那几个断言文件，
> **永远并入 `01-*`**（预热：它负责加载渲染层并打开 comnet，后面的断言都假设这个前提）。
> 过滤运行**不产截图/取景记录/视觉断言**，其计数也**不代表本文件的冒烟真值** ——
> 真值只由全量运行代表（`npm run verify` 或 `npm run smoke` 不带选择串时）。
> 选择规则、以及"筛错名字必须响亮失败（采不到真值 = 红）"见 `scripts/smoke-select.js`。

> 耗时预算是**止涨线**，不是性能目标 —— 它防的是「每次只涨一点点、没人注意到」。
> 倍数**不是**"实测的 2–3 倍"（本文件原先这么写，实测不成立，已订正）：口径 = `tests/verify-budget.test.js`
> 的余量守卫「**预算 ≥ 1.25 × 窗口（最近 10 次）的 median**」，昂贵步骤（G3/G4/G5）实际只有 1.25–1.43 倍；
> 廉价门禁取 10/15/20 s 的整档，倍数远大于 2 但不具可比性。median 在 n=10 时取**第 5/6 个值的均值**
> ⇒ 单次负载尖峰抬不动线（要 **6 条**读数变慢才会动），代价是"持续慢化滞后 6–9 条读数"（有界）；
> 它**不会**被「一半慢一半快」的混合掩盖：混合窗口 `1.25×median ≥ 慢档` 只要慢档 ≤ 1.667×快档成立。
> 本链曾从 176 s 压到约 77 s（集成断言由"每条起一个进程"改为进程内调用），预算是让这个成果守得住。
> 超预算时 `npm run verify` 会红，并提示"若增长合理就改 `scripts/verify.js` 的预算**并说明理由**"。

> 门禁的分级、强制方式与"为什么这些不需要记住"，见 **`docs/RULES.md`**。

## 本机受限环境注意

- `npm test` 已固定 `--pool=threads`：默认 `forks` 池会 fork 子进程并用**管道 stdio** 收集结果，
  在禁止管道 stdio 的环境（企业 EDR / 沙箱）下报 `spawn EPERM` 与 "no tests" —— 那是**假失败**。
- `scripts/cli-integration.js` 已改为**进程内调用**（`cli/main.js` 的 `invokeSync`），不再依赖管道 stdio，
  上面那条历史假失败已消除；文件末尾保留 4 条**真子进程**对照断言（那 4 条仍需能 spawn 子进程）。
- ⚠️ **跑 `scripts/cli-integration.js` 时，别用会"提前关闭管道"的方式取输出**
  （PowerShell 的 `Select-Object -First N`、`head`、`| more` 都是这一类）。
  管道被提前关闭会**杀掉脚本** ⇒ 它**文件末尾的收尾清理不执行** ⇒ 留下一批 `it-probe-*` 探针项目
  （其中 `…-assoc` 是**故意注入过悬挂成员**的 fixture）⇒ 下一步 **G2 `validate-all` 把这些探针当项目验，报假红**。
  `[实测]` 2026-09-29：一次这样的运行留下 5 个探针，全链在 G2 报 `it-probe-…-assoc 悬挂关联成员`。
  处置：删掉 `projects/it-probe-*` 后重跑；**要看部分输出就先把结果存进变量或文件，再截取**。
  （脚本自己也防了一手：开工前清扫**超过 10 分钟**没动过的探针 —— 但刚被中断的那批太新，扫不掉。）
- **`npm run smoke`（G5）要求 Electron 能真正启动**：在部分受限路径 / 环境下 Chromium 进程
  会**立即死亡**（实测 `node_modules\.bin\electron.cmd --version` 也零输出、退出码
  `-2147483645` = `0x80000003` STATUS_BREAKPOINT），此时 G5 **假失败且没有任何断言输出**。
  判据：**先单独跑 `electron --version`** —— 它都出不来就是环境问题，与工程内容无关；
  实测同一份工程内容换一个能启动的 Electron 二进制即得 **112/112**。

### 旧路径残留扫描（实例搬家后还指着 %APPDATA%\AI MindMap 的配置）

```bash
node scripts/check-embedded.js --stale-paths \
  --root <工程A>/.appdata/dsh-home --root <工程B>/.appdata/dsh-home
```

- 扫 `*.yml / *.yaml / *.json / *.cmd / *.ps1`（跳 node_modules 与浏览器缓存），YAML 折行写的值也能抓到。
- 有残留 ⇒ 退出码 1；干净 ⇒ 0。典型残留：`permission-rules` 的 `rulesFile` 指着旧 `%APPDATA%\AI MindMap`（启动即 ENOENT、规则层静默失效）。

### 内置实例六项自检（能不能用，一条命令）

```bash
node scripts/check-embedded.js                     # 默认查 <工程>/.appdata/dsh-home
node scripts/check-embedded.js --home <dsh-home>   # 指定别的实例
```

- 六项：①服务在听（日志 `dsh web:` 行 + 真 TCP 探活）②本次 boot 段 `failed to import` = 0 ③`profiles/web/package.json` 的 bundles 含 `dsh-inline-visual` ④`skills/ai-mind-map/SKILL.md` 含「触发判据」⑤`profiles/web/cordis.patch.yml` 含 `VISUAL_RULES`（侧栏 0/3 的根因）⑥凭据文件存在（**只判路径与大小**）。
- 全 PASS ⇒ 退出码 0；任一 FAIL ⇒ 1，并在末尾逐条给「怎么修」。

### 真帧/冒烟一键自跑（受限环境：清代理 + --no-sandbox + 工程内沙箱）

> 实测（2026-11-06）：冒烟起不动的两个成因是**代理变量被继承**与**临时目录选错**（shell 的 TMP 在 bash 沙箱里，Electron 换令牌后写不进去）。

```bash
cd <工程根>
env -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY -u http_proxy -u https_proxy -u all_proxy SMOKE_ONLY=67 \
  node node_modules/electron/dist/electron.exe . --no-sandbox --smoke
```

- 临时沙箱**固定落在工程内** `<工程>/.mm-runtime/smoke-<pid>-<rand>/`（可用 `AI_MINDMAP_SMOKE_DIR` 改落点）；**不再用系统 TEMP**。
- 目录建不出来时会打印一句人话（原因 + 建议）并 `exit 3`，不会甩栈。
- `--smoke` **内部已兜住**：①没给 `--user-data-dir` 时自动指到工程内 `.mm-runtime/smoke-userdata-<pid>/`（默认的 `%APPDATA%\AI MindMap` 不存在时会让进程在启动阶段就以 4294930435 退出）②内部 `appendSwitch(disable-breakpad)` 与 `disable-crash-reporter`（命令行透传这两个会被参数解析拒，exit=2）。
- 出现 `crashpad … not connected`（退出码 4294930435）时：**可忽略** —— 它发生在进程收尾、断言已全部跑完之后；要消掉就再补 `--disable-crash-reporter`。
- ⚠️ **验证期间不要在工程内并发写文件**（例如另一个 AI 子代理正在改文件、或编辑器正在保存）。
  `[实测]` 2026-09-26：同一份内容，**有并发写入的 3 次全链里 2 次失败**（一次 G2「数据校验」报红 —— 它正在读那些被改的文件；
  一次 G3 `npm test` 以退出码 `3221225477` = `0xC0000005` 访问违例**原生崩溃** —— 测试进程脚下的文件被改），
  而**停止并发写入后连跑 6 次全部通过**（可用内存 6.5–7.1 GB 几乎不变，故**不是内存压力**）。
  这类红是**假失败**，属本文档第一类失败模式（"把测量环境的限制当成被测对象的缺陷"）的新实例。
  判据：**先看那次失败发生在哪一步** —— G2/G3 这类"读或跑工程文件"的步骤，最可能被并发写入污染；
  处置：**让它单独重跑一次**（`npm run verify`），不要直接当成"我改坏了"。

### 判据自动化自检（V 库可脚本化的那半边，一条命令）

```bash
node scripts/verify-all.js            # 逐条 PASS / FAIL / WARN + 汇总，有 FAIL ⇒ 退出码 1
node scripts/verify-all.js --json     # 机器可读
node scripts/verify-all.js --only V-027   # 只跑一条
node scripts/verify-all.js --inject V-027 # 自检：强制判红，验证失败路径与点名
node scripts/verify-all.js --out .mm-runtime/verify-last.json   # 落一份供别人读
```

- 覆盖 **16 条**：判红档 12（V-002 文档点名脚本存在性 · V-012 判据能红自检 · V-027…V-030 安全负例 · V-033 环境口径 · V-036 能力清单同源 · **V-040 公式定界符矩阵 + 真 KaTeX**）；报数档 4（V-002b 文档互相引用 · V-005 计数带时刻 · V-008 模型读数标待复跑 · V-010 团队假绿数 · V-034 比例三件套 · V-039 SMIL 放行状态）。
- 语义：**FAIL = 判据不满足（退出码 1）**；**WARN = 现在不满足但属于产品未做/团队账本现状，不算工程红**。
- 定时：`node scripts/verify-all.js --out .mm-runtime/verify-last.json` 建议每日一次（Windows `schtasks /Create /SC DAILY /TN "AI MindMap verify-all" /TR "…" /ST 09:00`）；`team-patrol.js` 每轮的汇总行会打印「⑨ verify nP/mW/kF」。
- 判不了（需人判/需真帧）：观感 9 条（V-018…V-026）、V-003 真帧日志、V-004 数字复现、V-006 转交覆盖、V-007 多副本、V-009 聚合范围、V-011 退回闭环、V-014/V-015/V-016 需给定靶子、V-017 判不了就写缺什么、V-035/V-037 需 DOM、V-038 需金样本。

## 文档体系快照

> 由本生成器**现场计算**（不是抄写）：接手者想一眼看清"文档体系现在长什么样"，看这一节即可。
> 规则与判定见 `docs/ARCHITECTURE.md` §5，判定实现见 `scripts/docs-registry-check.js`（G8）。

| 事实 | 值 | 来源 |
|------|----|------|
| 受管文档（登记表登记数） | 32 份 | `docs/ARCHITECTURE.md` §5 表 |
| 登记表分层的条目分布 | 入口 7 · 治理 1 · 契约 9 · 设计 7 · 记录 8 · 归档 2 | 同上（含归档族的前缀行） |
| 归档族 | `docs/archive/` 6 份 · `docs/changelog/` 17 份 | 磁盘现场统计（只增不改，不逐份登记） |
| 工作产物区（`.review/`） | 见 `.review/*/README.md` 的状态行（**目录清单刻意不进本文件**：工作区可随时整目录删除，清单写进来会让"新建/删除一个工作目录"变成"生成物过期" ✗） | 各目录的 `README.md`，死活判定见 G8（`npm run check:docs`） |
| 上次全链结果 | 见 `.review/last-verify.json`（`npm run verify` 与 `npm run check:docs` 都会打印当前值） | 每次 `npm run verify` 写入 |

> 交接面：「什么没做完」看 `docs/ROADMAP.md` 的「在飞 / 未收口」；
> 「最近改了什么」看 `CHANGELOG.md` 的 `[Unreleased]`；接手顺序见 `SKILL.md` 顶部「接手 5 步」。

---

*本文件由 `scripts/doc-facts.js` 生成（勿手改）；对应版本 v0.19.0。*
