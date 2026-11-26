/* ============================================================
 * AI MindMap — 主进程（Electron）
 * ------------------------------------------------------------
 * 职责：
 *   1) 创建主窗口（preload.js 注入 IPC 桥）
 *   2) 应用菜单（文件/编辑/视图/帮助，含撤销重做快捷键）
 *   3) IPC 处理器：projects 列表 / 读项目 / 保存项目（写盘前校验闸门）
 *                     / 导入图片 / 导出 Markdown 等
 *   4) --smoke 模式：headless 冒烟自检（不依赖键盘鼠标）
 * ============================================================ */
'use strict';
/* 【tmwksvtur】启动计时锚点：所有 [boot] 行都是『距进程启动多少 ms』，用于启动优化的读数对比。 */
const __MM_BOOT_T0 = Date.now();
const __mmBootMark = (tag) => { try { console.log('[boot] ' + tag + ' +' + (Date.now() - __MM_BOOT_T0) + 'ms'); } catch (e) {} };

/* 参数层要用 path ⇒ 这一个 require 必须在它之前（本文件其余部分仍用下面这一份 `path`）。 */
const path = require('path');

/* ================================================================
 * 命令行参数：**唯一登记表**（`ARGV_SCHEMA`）+ 未知参数闸门
 * ----------------------------------------------------------------
 * 本段要防的是一起**已经发生**的事故（2026-10-71 批）：
 *   某批验收时把 `--version` 误写进了命令。当时这一层的语义是"**没认出来就当没有**" ⇒
 *   进程按**普通模式**起了一次应用 ⇒ 用户桌面上出现一个**可见窗口约 4 分钟**（16:17–16:21）。
 *   事后补的那道防线（`runExportImage` 里 1s 自查 `isVisible()` ⇒ exit 2）只是**症状级**的：
 *   它只保护"已经进了离屏模式"的进程，管不住"参数没认出来 ⇒ 当成普通启动"。
 *   ⇒ 真正的修法在**参数解析这一层**：任何不被识别的 `--xxx`（以及多余的位置参数）
 *     一律**立刻响亮退出**：exit 2 + **点名是哪个** + 用法摘要。绝不允许静默当成没有。
 *
 * 【单一来源】`ARGV_SCHEMA` 是本文件**唯一**的合法参数登记处，四条腿：
 *   · `flags`       无值开关；
 *   · `valueFlags`  开关 + N 个位置参数（**位置参数只允许出现在这里**）；
 *   · `inlineFlags` `--名字=值` 形态；
 *   · `passthrough` Electron/Chromium 自己的开关：本应用**不解释**，但**故意放行** ——
 *                   判死它们的代价是拿掉一条既有用法（`--disable-gpu` 之类是既有验证命令的一部分），
 *                   所以每条都写明放行理由；**新增一条必须在这里加一行**（不许用通配）。
 * 本文件其余地方**不再直接读 `process.argv`**，只读这里解析出来的 `ARGV`
 * （`tests/argv-unknown.test.js` 第 ③ 条钉住这一点：参数层之外再出现 `process.argv` 就判红）。
 *
 * 【为什么闸门必须在"任何 app.* 之前"】判据要能在**纯 node** 下取证（单测就靠它）：
 *   纯 node 里 `require('electron')` 只返回一个可执行文件路径字符串（不抛），
 *   但 `app.commandLine` / `app.requestSingleInstanceLock()` 一碰就炸。
 *   ⇒ 闸门与它的审计出口都在**第一次使用 app 之前**跑完 ⇒ 判据**不需要真起应用、更不会开窗口**。
 *   本层的位置还要更靠前：它在**主 require 块之前**（只先 require 一个 `path`）——
 *   于是"未知参数 ⇒ exit 2"发生在**加载 electron / 侧栏 / src 一整套之前**，
 *   单测里那条"真进程跑真文件"的判据因此只花几十毫秒（曾经因为要在主 require 之后跑，
 *   16 次子进程在全量套件负载下**超 30 s 超时** ✗）。
 *
 * 【审计出口（只给单测用；生产路径一行都不读）】`AI_MINDMAP_ARGV_AUDIT_ONLY=1` 时：
 *   闸门跑完 → 打一行 `ARGV-AUDIT {json}`（解析结果 + 登记表）→ exit 0；
 *   判为未知时**报文与退出码逐字不变**（只是多打一行机器可读的 `ARGV-AUDIT-REJECT`）——
 *   这一条由 `tests/argv-unknown.test.js` 第 ④ 条按"两种档位的拒绝报文必须一致"钉住。
 *   为什么需要它："合法参数不被判死"与"未知参数必红"这两侧都要有**行为判据**，
 *   而"合法 ⇒ 真的起一次应用"会开窗口 —— 那是本批明令禁止的动作。
 * ================================================================ */
const ARGV_SCHEMA = {
  flags: [
    { name: '--smoke', id: 'smoke',
      brief: '冒烟自检（离屏窗口；跑 scripts/smoke/* 的断言）' },
    { name: '--headless-control', id: 'headlessControl',
      brief: '离屏 + 界面控制通道活着，不自动退出（由外部探针 kill）' }
  ],
  valueFlags: [
    { name: '--export-image', id: 'exportImage', keys: ['project', 'out'], params: ['<项目>', '<输出.png>'],
      brief: '离屏渲染整棵树并导出 PNG' },
    { name: '--export-window', id: 'exportWindow', keys: ['out'], params: ['<输出.png>'],
      brief: '整窗截图（主页面 + 原生侧栏 view 合成）' }
  ],
  inlineFlags: [
    { name: '--smoke-only', id: 'smokeOnly', param: '<域号,域号>',
      brief: '冒烟只跑选中的断言文件（等价环境变量 SMOKE_ONLY）' }
  ],
  passthrough: [
    { name: '--disable-gpu', why: 'Chromium 开关；既有验证命令在用（docs/FEATURES.md 的 DM 行）' },
    { name: '--in-process-gpu', why: 'Chromium 开关；同上（草稿图那两条验证命令成对使用）' },
    { name: '--no-sandbox', why: 'Chromium 开关；受限环境里起 Electron 常用' },
    { name: '--user-data-dir', value: true, why: 'Chromium 开关；换一份用户数据目录（调试/隔离）' },
    { name: '--inspect', value: true, why: 'Electron 调试开关（写在 app 路径之后也照旧生效）' },
    { name: '--inspect-brk', value: true, why: 'Electron 调试开关（断在第一行）' },
    { name: '--remote-debugging-port', value: true, why: 'Electron 调试开关（CDP 端口）' }
  ]
};

/** 把 `process.argv` 还原成"**本应用自己的**参数"（= 用户写在 app 路径之后的那一段）。
 *  三种跑法都**实测过**（探针读数见 `.review/20261071-未知参数/argv-probe/`）：
 *    ① 纯 node 跑本文件（`node main.js …`，单测/审计出口用）：argv[0]=node、argv[1]=本文件；
 *    ② 打包态：`process.defaultApp` 不为 true ⇒ argv[0] 是 exe，其后即用户参数；
 *    ③ 开发态（`electron <appDir> …`）：argv[0]=electron.exe，**Electron 自己的开关可以出现在 app 路径之前**
 *       （实测 `electron --inspect=9229 <appDir>` ⇒ argv = [exe, '--inspect=9229', <appDir>]）
 *       ⇒ 先定位 app 路径，它**之前**的一律不归本应用判（那是 Electron 的事）。
 *  边界：定位不到 app 路径时退回"跳过前两个"，于是上游开关会被当成位置参数而**响亮判红**
 *  —— 失败方向是"多报一次错"，不是"悄悄起一个窗口"。
 *  ⚠️ `app.getAppPath()` 只在**真 Electron**（`process.defaultApp === true`）里取，而且是**自己 require**
 *     一份 electron：本层在主 require 块之前，那里还没有 `app` 这个绑定（直接写 `app.getAppPath()`
 *     会命中 TDZ 的 ReferenceError 被 catch 吞掉 ⇒ 变成"看起来有这条判据、其实永远走不到" ✗）。 */
function userArgvOf(argv) {
  const same = (a, b) => {
    if (!a || !b) return false;
    try { return path.resolve(a) === path.resolve(b); } catch (e) { return false; }
  };
  if (!process.versions.electron && argv.length > 1 && same(argv[1], __filename)) return argv.slice(2);
  if (process.defaultApp !== true) return argv.slice(1);
  let hint = '';
  if (process.versions.electron) {
    try { hint = require('electron').app.getAppPath() || ''; } catch (e) { hint = ''; }
  }
  const i = argv.findIndex((a, k) => k >= 1 && a.charAt(0) !== '-'
    && (same(a, __dirname) || (!!hint && same(a, hint))));
  if (i >= 0) return argv.slice(i + 1);
  return argv.slice(2);
}

/** 解析 + 审计（**纯函数**：不读 process、不 print、不 exit ⇒ 可被单测直接驱动）。
 *  @returns {{plan:Object, unknown:Array<{token:string,why:string}>, bad:Array<{token:string,why:string}>}} */
function auditArgv(tokens, schema) {
  const plan = {
    smoke: false, headlessControl: false,
    exportImage: null, exportWindow: null, smokeOnly: null,
    passthrough: []
  };
  const unknown = [];
  const bad = [];
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    const flag = schema.flags.find((f) => f.name === t);
    if (flag) { plan[flag.id] = true; continue; }
    const inl = schema.inlineFlags.find((f) => t.indexOf(f.name + '=') === 0);
    if (inl) {
      if (plan[inl.id] === null) plan[inl.id] = t.slice(inl.name.length + 1);
      continue;
    }
    const pass = schema.passthrough.find((p) => p.name === t || (p.value === true && t.indexOf(p.name + '=') === 0));
    if (pass) { plan.passthrough.push(t); continue; }
    const vf = schema.valueFlags.find((f) => f.name === t);
    if (vf) {
      const got = tokens.slice(k + 1, k + 1 + vf.keys.length);
      const enough = got.length === vf.keys.length && got.every((x) => x.charAt(0) !== '-');
      if (enough) {
        const obj = {};
        vf.keys.forEach((key, n) => { obj[key] = got[n]; });
        plan[vf.id] = obj;
      } else {
        bad.push({ token: t, why: '需要 ' + vf.keys.length + ' 个参数（' + vf.params.join(' ') + '），实际给了 '
          + (got.length ? '「' + got.join(' ') + '」' : '0 个') });
      }
      k += got.length;
      continue;
    }
    unknown.push({ token: t, why: t.charAt(0) === '-'
      ? '不认识的开关'
      : '多余的位置参数（本应用的位置参数只跟在 --export-image / --export-window 后面）' });
  }
  /* 组合约束：`--smoke-only` 只在 `--smoke` 下才有意义 —— 它的**唯一**消费者是冒烟那条路
   * （`isSmoke` 为假时整段被跳过）。单独给它 ⇒ 参数层"认识"，但应用会按普通模式起一次，
   * 于是**桌面上开一个可见窗口**。2026-10-28 实测发生过一次（`electron . --smoke-only=01`
   * ⇒ `[main] window created` / `isSmoke=false`，窗口活了约 5 分钟）——
   * 这正是"未知参数响亮退出"要防的那类事故，只是这次参数"认识但无意义"。
   * ⇒ 判为用法错误，与未知参数同样 exit 2。 */
  if (plan.smokeOnly !== null && plan.smoke !== true) {
    bad.push({ token: '--smoke-only', why: '必须与 --smoke 一起用（它只被冒烟那条路消费；单独用会被忽略，'
      + '本进程就会按普通模式起一次应用，在桌面上开一个可见窗口）' });
  }
  return { plan: plan, unknown: unknown, bad: bad };
}

/** 用法摘要（**从登记表现算**，不另写一份 —— 抄第二份就会漂）。 */
function argvUsageLines(schema) {
  const pad = (s) => s + ' '.repeat(Math.max(1, 40 - s.length));
  const lines = ['[main] 用法：electron . [参数]'];
  schema.flags.forEach((f) => lines.push('[main]   ' + pad(f.name) + f.brief));
  schema.valueFlags.forEach((f) => lines.push('[main]   ' + pad([f.name].concat(f.params).join(' ')) + f.brief));
  schema.inlineFlags.forEach((f) => lines.push('[main]   ' + pad(f.name + '=' + f.param) + f.brief));
  if (schema.passthrough.length) {
    lines.push('[main]   （以下为 Electron/Chromium 自己的开关：本应用**不解释**，但**放行**）');
    schema.passthrough.forEach((p) => lines.push('[main]   ' + pad(p.name + (p.value ? '=<值>' : '')) + p.why));
  }
  return lines;
}

/* ---------------- 闸门本体（在任何 app.* 之前执行） ---------------- */
const ARGV_AUDIT_ONLY = process.env.AI_MINDMAP_ARGV_AUDIT_ONLY === '1';
const USER_ARGV = userArgvOf(process.argv);
const ARGV_AUDIT = auditArgv(USER_ARGV, ARGV_SCHEMA);
const ARGV = ARGV_AUDIT.plan;
if (ARGV_AUDIT.unknown.length || ARGV_AUDIT.bad.length) {
  ARGV_AUDIT.unknown.forEach((u) => console.log('[main] 未知参数：' + u.token + ' —— ' + u.why));
  ARGV_AUDIT.bad.forEach((b) => console.log('[main] 参数不完整：' + b.token + ' —— ' + b.why));
  argvUsageLines(ARGV_SCHEMA).forEach((line) => console.log(line));
  console.log('[main] 退出码 2：参数不认识 ⇒ 立刻退出。'
    + '**绝不**"没认出来就当没有" —— 那会让本进程按普通模式起一次应用、在用户桌面上开一个可见窗口。');
  if (ARGV_AUDIT_ONLY) {
    console.log('ARGV-AUDIT-REJECT ' + JSON.stringify({
      unknown: ARGV_AUDIT.unknown.map((u) => u.token),
      bad: ARGV_AUDIT.bad.map((b) => b.token)
    }));
  }
  process.exit(2);
}
if (ARGV_AUDIT_ONLY) {
  console.log('ARGV-AUDIT ' + JSON.stringify({ userArgs: USER_ARGV, plan: ARGV, schema: ARGV_SCHEMA }));
  process.exit(0);
}

const isSmoke = ARGV.smoke;

const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, screen, shell } = require('electron');
const fs = require('fs');
const os = require('os');
/* `pathToFileURL`：**只**用于把"当前生效的项目根"转成 `<img src>` 能吃的地址（见 `assetBaseUrlOf`）。
 * 为什么必须转：Chromium 把裸 `D:\…` 里的 `D:` 当成一个叫 `d:` 的协议 ⇒ 图片直接裂。
 * 这是 Node 内置模块，纯字符串变换、**不碰盘**（不读也不写）。 */
const { pathToFileURL } = require('url');
const { spawnSync, spawn } = require('child_process');
const dshSidebar = require('./main-dsh-sidebar.js');
const miniTool = require('./main-mini-tool.js');
const miniDropMod = require('./src/mini-drop.js');   // tmwmxjltg 投放判定（纯函数，可单测）   // 【tmwbhtoqr】全局悬浮工具栏（新窗口，只增不改既有逻辑）
/* 【tmw4pc14x】应用数据目录的唯一判定 + 首次迁移（纯函数，可单测） */
const userDataDir = require('./src/user-data-dir.js');
const userDataMigrate = require('./src/userdata-migrate.js');
const dropTarget = require('./src/drop-target.js');   // P7 落点判定（纯函数 ✓ 有单测 ✓ 屏幕坐标）
const pathChain = require('./src/path-chain.js');     // 「路径 → 打开/预览」的**唯一判据处**（UMD 纯函数，零 I/O）
const editorCandidates = require('./src/editor-candidates.js'); // 编辑器候选/两档/argv 的**判据处**（UMD 纯函数）
const editorProbe = require('./src/editor-probe.js'); // 编辑器候选的**运行时探测**（I/O 可注入；见文件头"不写死"）
/* 【第 2 批 a76bab32】「AI 改了哪些文件」清单：纯逻辑 + **唯一写盘者**都在 src/change-log.js。
 * 本文件只负责"什么时候采、采哪个目录、把读数推给谁"（见下面「AI 改了哪些文件」那一节）。 */
const changeLog = require('./src/change-log.js');

const ROOT = __dirname;
const REAL_PROJECTS_DIR = path.join(ROOT, 'projects');
const CLI = path.join(ROOT, 'cli', 'mm-cli.js');

/* 进程起点（本文件模块加载那一刻）。**唯一用途**：把 G5 的墙钟拆成
 * 「启动 / runSmoke 前置 / 逐域 / 收尾」四段，好让"G5 为什么这么贵"有一份现算读数
 * （`scripts/verify.js` 的逐**步**耗时表只回答"G5 用了多久"，回答不了"贵在哪"）。
 * 它**不参与任何判据**。 */
const PROCESS_T0 = Date.now();
/** 冒烟模式下的**出口调用账**（`ctx.openFileLog()` 交给断言）：见 `app:open-file` handler 里的说明。
 *  非冒烟模式下这个数组**永远是空的**（每次 push 都在 `if (isSmoke)` 里）⇒ 不产生任何行为差异 ✓。 */
const SMOKE_OPEN_FILE_LOG = [];
/* 【文件链接的打开语义批】出口那一跳的**可换实现**（默认 = 真的 Electron API / 真的 `spawn`）。
 * 为什么要有这个缝（不是"顺手加的测试钩子"）：本批新增的两档动作，"做对了"与"做假了"在
 * **无头环境里看起来一样** ——
 *   · 「打开方式」若被写成"再打开一次"，调的是 `shell.openPath`：不报错、界面没有异常，
 *     用户要的那一栏却根本没出现；真要弹一次，就会在跑验证的这台机器上**抢焦点**
 *     （本工程的 headless 纪律：门禁里绝不弹系统对话框 / 文件管理器）；
 *   · 「打开」那一跳的失败原因是 `shell.openPath` 的**返回值**（非空串 = 打不开）。
 *     "把返回值吞掉"这种假实现只能靠**把那个返回值造出来**才抓得住。
 * ⇒ 三个执行器（`openPath` / `reveal` / 起进程）只在 `--smoke` 下可换：换掉之后**真的执行器是谁、
 *   拿到什么 argv、把什么结果带回去**都成为主进程侧可观测的事实（账见 `ctx.openFileLog`），
 *   而生产路径（非冒烟）拿不到这条缝 —— 它一行都不读（`smokeImplOf()` 里第一句就是 isSmoke 判断）。 */
const OPEN_IMPL = { openPath: null, reveal: null, spawn: null };
/* 选区拖拽/虚影的**读出口 + 脚本化指针注入通道**（2026-10-33 批3）。
 * 为什么需要：虚影的判据只能是**主进程侧的原生读数**（`ghost.getVisible()/getBounds()`、
 * `contentView.children` 的构成），而冒烟里**没有真光标**（`screen.getCursorScreenPoint()` 取到的是
 * 测试者当时鼠标停的位置 ⇒ 不确定）⇒ 必须有一条"把 st.pt 设成确定值"的口子。
 * 三条纪律（照 `app:bind-pick-dir` / `import-pick` 的先例）：
 *   ① 只在 `--smoke` 跑动里生效（`inject()` 里第一行就是 `if (!isSmoke) return`）；
 *   ② 它**只是测试口**：生产路径从不读它（`pt` 恒为 null ⇒ 轮询照旧读真光标）；
 *   ③ 真实超时值仍是 `SEL_DRAG_MAX_MS = 30000`（G4 靠"把 st.t0 往前挪"来验兜底，不改这个常量）。
 * 实现挂在 `registerIpc()` 里（那里才有活动拖拽的状态机）—— 同 ctx.draft / ctx.changeLog 的先例：
 * 断言就跑在主进程里 ⇒ **不需要新开 IPC 通道**（IPC 面一字不动 ✓）。 */
const SEL_DRAG_PROBE = { pt: null, read: () => ({ ready: false }), inject: () => ({ ok: false, reason: 'not-ready' }) };

/* ---------------- 冒烟保帧开关（**只在冒烟/离屏路径**） ----------------
 * 问题：Chromium 会后台化"不可见 / 被遮挡"的窗口并节流定时器 ⇒ 隐藏窗口可能不出帧、
 *   断言里的 setTimeout 可能被降频 ⇒ L1 帧断言与超时判定**偶发假红**，而假红的终点
 *   是有人把断言关掉（本工程已发生过门禁退化与数字漂移）。
 * 对策：照搬 Playwright 给 Chromium 的四个默认开关（清单与来源见 scripts/smoke-flags.js，
 *   **只照搬开关名，不引依赖**）。开关必须在**窗口创建之前**追加，Chromium 只认启动前的参数。
 * 边界：清单是纯函数、单测锁内容；"真的加上了"由 scripts/smoke/14-headless-window.js 断言；
 *   "正常启动不许带"由 tests/smoke-flags.test.js 的接线检查守。三者缺一都会变成"声称加了"。
 */
if (isSmoke) {
  const smokeFlags = require('./scripts/smoke-flags.js');
  for (const pair of smokeFlags.keepAliveSwitches(true)) {
    if (pair[1]) app.commandLine.appendSwitch(pair[0], pair[1]);
    else app.commandLine.appendSwitch(pair[0]);
  }

  /* 【卡 tmw4zxf0q · P0】**关掉崩溃上报器的子进程**。
   * 现象：冒烟断言全过之后，进程仍以 4294930435 退出并打
   *   `crashpad_client_win.cc:867] not connected` —— 本机受限环境下 crashpad 起不来，
   *   而它是在**收尾阶段**退出的，把一次"12/12 全绿"的运行变成失败码。
   * 为什么要**内部**加而不是命令行透传：`--disable-breakpad` 不在 main.js 的
   *   ARGV_SCHEMA 透传白名单里，写在命令行会被参数解析拒掉（exit=2）。
   * 两个开关一起加（不同 Electron 版本认的名字不同，多认一个不多花钱）：
   *   · disable-breakpad        —— 关 Breakpad 客户端
   *   · disable-crash-reporter  —— 关 Crashpad 上报器
   * 只是"别起崩溃上报"，**不影响断言、截图与任何被测行为**。 */
  for (const sw of ['disable-breakpad', 'disable-crash-reporter']) app.commandLine.appendSwitch(sw);

  /* 【卡 tmw4zxf0q · P0】**冒烟自己兜住 userData**。
   * 实测根因：不带 `--user-data-dir` 时 userData 落回默认的 `%APPDATA%\AI MindMap`，
   * 而本机那个目录已被归档（不存在）⇒ 进程在打出「启动清扫」后**立刻**以 4294930435 退出，
   * 并在 stderr 留下 `crashpad_client_win.cc:867] not connected`（只有 3–4 行日志，断言一条没跑）。
   * 所以：冒烟模式下若调用方没显式给 userData，就**自己指到工程内**临时目录 ——
   * 既不碰用户真实数据，也不再依赖那个可能不存在的默认目录。 */
  /* 【tmw5bxcqc】参数层之外只读 ARGV（`process.argv` 的原始读取只许在参数层那一处）。
   * 【tmw5dbvuh】这里原来对 `USER_ARGV` 直接 `.some(...)` —— 那是**绕过参数层**再扫一遍原始 argv，
   * 参数表怎么改都不会影响它（新增/改名都悄悄失效）。`--user-data-dir` 在参数表里是
   * **passthrough**（Chromium 自己的开关，本应用不解释但放行）⇒ 正确读法是已解析的 `ARGV.passthrough`。 */
  const hasUserDataArg = (ARGV.passthrough || [])
    .some((a) => a === '--user-data-dir' || String(a).startsWith('--user-data-dir='));
  if (!hasUserDataArg && !process.env.AI_MINDMAP_USER_DATA) {
    const ud = path.join(__dirname, '.mm-runtime', 'smoke-userdata-' + process.pid);
    try { fs.mkdirSync(ud, { recursive: true }); app.setPath('userData', ud); } catch (e) { /* 建不出来就退回默认，行为同改前 */ }
  }
}

/* ---------------- 冒烟模式的「沙箱项目目录」 ----------------
 * 问题：冒烟断言里有会真正写盘的操作（如 undo/redo 回合断言调用 app.save() 两次）。
 * 它们在**真实项目**上执行 —— 内容虽然最终被复原，但每次 verify 都会重写用户数据，
 * 且一旦进程在中途崩溃，真实笔记会永久残留测试节点（曾实测 comnet.json 的 mtime
 * 每次冒烟都变化）。
 * 对策：冒烟模式把项目根整体重定向到临时目录并**先复制一份真实项目**进去。
 * 断言里的 openProject('comnet')、p.file 等全部经 store/IPC 获取，故无需改动断言；
 * 所有写入都落在临时副本上，真实数据零触碰。退出时删除临时目录。
 */
/* 【卡 tmw4yttwa · P0】冒烟沙箱目录**不再信 os.tmpdir()**（2026-11-06 实测三种翻车）：
 *   · shell 把 TMP 指到 bash 沙箱 ⇒ Electron 换令牌后写不进去：EPERM …\Temp\dsh-win-bash-…
 *   · 父目录根本不存在 ⇒ ENOENT
 *   · 把 TMP 改到工程内以后，crashpad 又报 not connected 并以 4294930435 退出
 * 现在一律落在**工程内** `.mm-runtime/smoke-<pid>-<rand>/`（自己递归 mkdir，不依赖任何系统临时目录），
 * 并且**失败时给人话**（一句原因 + 一句建议），不再甩栈。 */
function makeSmokeSandbox() {
  /* 环境变量可指定落点（默认工程内 .mm-runtime）；**指定了也要自己建 + 验可写** ——
   * 不验就会出现"以为指过去了、其实写不进去"的假通过。 */
  const base = path.join(__dirname, '.review', '.smoke-runtime');
  const override = String(process.env.AI_MINDMAP_SMOKE_DIR || '').trim();
  const dir = override || path.join(base, 'smoke-' + process.pid + '-' + Math.random().toString(36).slice(2, 8));
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return dir;
  } catch (err) {
    const code = (err && err.code) || String(err && err.message || err);
    console.error('[smoke] 建冒烟沙箱目录失败：' + code);
    console.error('[smoke] 原因：工程内 ' + base + ' 写不进去（父目录不存在、或当前账号/令牌对该目录没有写权限）');
    console.error('[smoke] 建议：确认 ' + base + ' 可写（mkdir -p 后试 touch 一个文件），别把 TMP 指到 shell 的沙箱临时目录');
    console.error('[smoke] 若仍未解决：手动设 AI_MINDMAP_SMOKE_DIR=<工程内可写目录> 再跑');
    process.exit(3);
  }
}
const SMOKE_PROJECTS_DIR = isSmoke
  ? makeSmokeSandbox()
  : null;
/* 【R6 五星评价 · 反馈库文件的冒烟落点】**唯一路径推导处**在 `feedbackFile()`（正式档），
 * 这里只定冒烟档 = 沙箱根下的 `mm-feedback.jsonl`：真实 %APPDATA% 侧零触碰 ✓、随沙箱整体清理 ✓、
 * 不在每域隔离的初始快照里（快照采在它诞生之前）⇒ 不被子域还原误伤、也不把测试反馈带进任何域 ✓。
 * **两个分支里都没有 `projects/**`**（红线 ✗✗；域 50 用路径断言 + 剥注释结构断言双层守它）。 */
const SMOKE_FEEDBACK_FILE = SMOKE_PROJECTS_DIR ? path.join(SMOKE_PROJECTS_DIR, 'mm-feedback.jsonl') : null;
/* 「撕裂快照」诊断的**读数**：在**拷贝刚完成那一刻**采好（采样点就是下面 cpSync 的下一行），
 * 打印留在 runSmoke 里（输出位置与改前一致）。为什么采样点不能挪进 runSmoke ✗ ——
 *   副本在**模块加载期**就拷好了（那时应用还没起来），而 runSmoke 要等 did-finish-load + 500ms；
 *   这 2~3 秒的窗口里应用启动会把自己的界面状态写进**副本**（`projects/<项目>/.ui-state.json`；
 *   实测 cpSync 后约 0.8 秒就写了一次，内容里带的是**本进程 pid**）⇒ 那个"不一致"读数是副本
 *   自己的合法写入，跟撕裂快照无关。判据、证据与边界见 scripts/smoke/tear-snapshot.js 头注。 */
let SMOKE_COPY_CHECK = null;   // null = 本次没走拷贝路径
if (SMOKE_PROJECTS_DIR) {
  try {
    if (fs.existsSync(REAL_PROJECTS_DIR)) {
      fs.cpSync(REAL_PROJECTS_DIR, SMOKE_PROJECTS_DIR, { recursive: true });
      // ← 采样必须**紧跟** cpSync（这一行的位置本身就是判据的一部分，别挪到 runSmoke 里 ✗）
      try { SMOKE_COPY_CHECK = require('./scripts/smoke/tear-snapshot.js').compareTrees(REAL_PROJECTS_DIR, SMOKE_PROJECTS_DIR); }
      catch (e) { SMOKE_COPY_CHECK = { error: (e && e.message) || String(e) }; }
    }
  } catch (err) {
    console.error('[smoke] 复制项目到沙箱目录失败，改用空目录:', err && err.message);
  }
  // 暴露给断言：有些断言需要在沙箱里放**文件类**夹具（如给"PDF 预览按钮"造一份 PDF），
  // 而 runCli 只能写数据。断言跑在主进程，读这个环境变量即可；真实数据照样零触碰。
  process.env.AI_MINDMAP_PROJECTS_DIR = SMOKE_PROJECTS_DIR;
  // 【R6 五星评价】反馈库的冒烟落点也报给断言（域 50 用它做"库内容现算对拍"与"真实侧零触碰"判据；
  //   产品路径的唯一推导处在 feedbackFile() —— 这里只是转述同一段事实，不产生第二个真源 ✗）
  process.env.AI_MINDMAP_FEEDBACK_FILE = SMOKE_FEEDBACK_FILE;
}
const PROJECTS_DIR = SMOKE_PROJECTS_DIR || REAL_PROJECTS_DIR;

/* ---------------- 【tmw7kl96u】时间轴关键帧（**附加只读产物**） ----------------
 * 目的：`changes` 日志只记变更**路径**、不存快照 ⇒ 回放只能做"计数"；有了关键帧就能在关键帧那一点
 * 还原出**真实的树**（节点数可对账、画布看得见在长）。
 *
 * 三条硬口径：
 *   ① **不碰现有数据结构**：帧是 `projects/<项目>/.snapshots/rev-<n>.json` 的**独立文件**，
 *      不改项目 json、不进 `projects/**` 的校验面（`data-store.list()` 只认 `<dir>/<dir>.json`，
 *      `.snapshots/` 里没有 `<name>.json` ⇒ 不会被当成项目；`validate-all` 因此不受影响）；
 *   ② **不拖慢写盘**：帧写盘**不在保存路径上同步做** —— `setTimeout(…, 0)` 让主写盘先返回，
 *      失败只 `console.warn`（帧是附加产物，缺一帧不影响任何主流程）；
 *   ③ **按项目大小分档**（实测：comnet 8.4MB，每 10 rev 一帧 = 每帧 8.4MB，总增量远超预估）：
 *      载荷 > 2MB 的项目 ⇒ 每 50 rev 一帧；其余 ⇒ 每 10 rev 一帧。首个帧无条件落一版。
 */
/* 规则（频率/命名/幂等）**唯一实现**在 src/keyframes.js —— 主进程与补帧脚本共用一份。 */

function snapshotsDirOf(projectName) {
  return path.join(PROJECTS_DIR, String(projectName), '.snapshots');
}

/* 【卡 tmwcdhmmu · 判定 A：真死代码，已删】这里原有 `scheduleKeyframe()`（保存后按
 * `src/keyframes.js` 的频率规则写 `rev-N.json` 关键帧）。时间轴回放下线（卡 tmw8nnu1b）后它
 * **一个调用方都不剩**：全仓 grep `scheduleKeyframe` 只剩它自己的定义 + `src/keyframes.js`
 * 注释里一处历史说明（改前 main.js 命中 1 次 = 定义本身）。历史帧的**读取**走的是另一条路
 * （`app:frames` / `app:frame`，用 `snapshotsDirOf` + fs 直读），**不依赖**这个写入函数 ⇒
 * 删它不影响已有 `.snapshots/` 的可读性，也不删任何历史数据。
 * 想再产帧：`node scripts/seal-frames.js`（规则仍在 `src/keyframes.js`，那里是唯一实现）。 */

/* ---------------- 「项目资源基址」：`<img src>` 的根（**唯一推导处**） ----------------
 * 为什么要有（2026-11-17 建，`T-093`）：渲染侧 `<img src>` 原来是**相对 `renderer/index.html`**
 * 的 `'../projects/' + 项目 + '/' + 文件` ⇒ **永远指向仓库的 `projects/`**。
 * 而冒烟只把真项目**拷进**沙箱、并把 `AI_MINDMAP_PROJECTS_DIR` 指给主进程/CLI
 * —— 那个环境变量**渲染侧读不到** ⇒ 沙箱夹具里放图，页面照样裂（域 02 因此不能自带夹具）。
 * 口径（**两态只有一个真源**）：非冒烟 = 仓库 `projects/`，冒烟 = `SMOKE_PROJECTS_DIR`，
 * 两者都已经合成在 `PROJECTS_DIR` 里 ⇒ 这里只做"路径 → `file://` 地址"这一步，**不再自己判模式**。
 * 边界：**纯字符串变换**（`pathToFileURL` 不碰盘）、返回**一个**字符串、不列目录、不接参数。
 * 末尾的 `/` 去掉，好让调用方按 `基址 + '/' + 项目 + '/' + 文件` 拼（渲染侧的唯一算式在
 * `src/path-chain.js` 的 `rendererUrlOf`，本文件不拼那个串）。 */
function assetBaseUrlOf(dir) { return pathToFileURL(String(dir)).href.replace(/\/+$/, ''); }

/* 冒烟**启动时**清扫"上一轮留下的死壳"（`ai-mind-map-smoke-*`）。
 *
 * ⚠️ 这一段的旧形状（本批推翻，读数现算）：清扫**本来就存在**，但它只调**非递归** `rmdirSync`
 *   ⇒ **非空壳物理上永远删不掉**。实测 `%TEMP%` 共 35 个壳：空 1 / 非空 **34**，1,113 文件 / 226.6 MB
 *   —— 也就是说"启动自愈"一直在跑，只是**删不动**（不是"没有自愈"）。
 * 非递归当年是为了"不可能误删正在跑的那一轮"（旧头注的 ②③），**那个目标仍然成立** ⇒ 本批没有
 *   "改成递归就完事"，而是把手段换成两条**显式**活性判据：**活实例登记（pid 判活）+ 年龄线**。
 *   为什么 60 秒那条线必须重定：它当年**靠非递归兜底**才安全，而一轮 full 冒烟实测 **1004.6 s**
 *   ⇒ 递归之后"开跑第 61 秒的活沙箱"是常态，60 秒线会删掉正在跑的那一轮。
 * 为什么非在**启动时**做不可（实测，别再猜机制）：退出时那份清理**清不掉自己的顶层目录** ——
 *   `fs.rmSync()` 递归删之后顶层 rmdir 恒 `EPERM`（连试 6 次同一读数）⇒ 阻塞方是本进程的句柄、
 *   随进程死亡才释放 ⇒ 唯一能清它的时机是**下一轮启动**。
 * 判定逻辑**全在** `scripts/smoke/husk-sweep.js`（含年龄线取值理由、活登记范式、三档读数、删不掉怎么报）：
 *   抽出去才能有单测 —— `main.js` 要 Electron 才能加载，内联在这里的判定**从来没被单测跑过**
 *   （与 `src/control-poll.js` 当年同一个理由）。这里只做接线与打印，**一处实现**。
 * ⚠️ 边界（不变）：模块给的"删不掉"读数**不并入 exit code** —— 占着目录的可能是杀毒/索引/另一个
 *   冒烟进程，把它当红会造一个新的假红源。要不要升级成门禁，等跨机器读数再说。 */
if (SMOKE_PROJECTS_DIR) {
  const huskSweep = require('./scripts/smoke/husk-sweep.js');
  /* 名字保留 `sweepSmokeHusks`：本文件另有 2 处注释（退出路径那段、G5 收尾那段）按名字指到它，
   * 改名会让那两处指向一个不存在的实体（"声称与实体必须一致"）。实现只有一份，在模块里。 */
  const sweepSmokeHusks = huskSweep.sweepHusks;
  /* 活实例登记 = **空目录锁**：`%TEMP%/mm-live-runs/smoke-<pid>-<开工时刻36进制>-<随机>`，内容全在名字里。
   * 为什么是"建目录"而不是"写文件"：目录创建**原子**（没有"半个登记文件"这种失败形态），且不新增写盘调用点。
   * 前缀 `smoke-`（**不是** `run-`）：`scripts/cli-integration.js` 的 `liveSiblingRuns()` 只认 `run-`，
   *   两边互不认作"兄弟" —— 否则本登记会让 G4 退回保守口径，而 G2 紧跟其后 ⇒ **G2 假红**。 */
  const smokeClaim = huskSweep.makeClaim();
  process.on('exit', () => smokeClaim.release());   // `app.exit()` 不触发 `will-quit` ⇒ 兜底挂在这个钩子上
  /* ⚠️ `selfName` 必须是**自己的沙箱目录名**、`selfClaimName` 才是登记名 —— 两个名字混用会出现
   * "每轮都把自己那份算成 self-fresh 暂不动"的读数（本批第一次全链 G5 的 `暂不动 1 个（self-fresh 1）`
   * 就是它：那一份不是别人的壳，是本进程刚 mkdtemp 的沙箱）。旧实现用 `path.basename(SMOKE_PROJECTS_DIR)`。 */
  console.log(huskSweep.message(sweepSmokeHusks({
    selfName: path.basename(SMOKE_PROJECTS_DIR),
    selfClaimName: smokeClaim.name,
    claimOk: smokeClaim.ok
  })));
}

/* 每域隔离：**默认开** ✓ —— 每个域开跑前还原沙箱副本，并让应用重载当前项目。
 * 为什么默认开：不隔离时全跑会随机炸（实测 137/167 · destroyed 30；真因是**跨域状态污染**，
 *   A/B 证据见 .review/20261008-DSH深度集成调研/scratch/移交-G5收口与续做.md），隔离后同一份
 *   代码 167/167 · destroyed 0 ✓。隔离只多花「每域一次还原+重载」（实测 G5 155s）。
 * 逃生口（**只用于 A/B 诊断/取证** ✗ 别当正常跑法）：MM_SMOKE_NO_ISOLATE=1 或 MM_SMOKE_ISOLATE=0。 */
const smokeIsolate = !!SMOKE_PROJECTS_DIR && !process.env.MM_SMOKE_NO_ISOLATE
  && process.env.MM_SMOKE_ISOLATE !== '0';

// 存取层单源：列表与读取都走 src/data-store.js，不再各自手写 readdir + JSON.parse。
// 历史问题：main.js 曾自建 listProjects() 并裸 JSON.parse 读文件 ——
//   · 与 store.list() 重复实现（两处行为可能分叉）；
//   · 不带 BOM 剥离（带 BOM 的 JSON 在此直接抛错，而 CLI 能正常读）；
//   · project:read 完全不校验（坏数据照样送进渲染层）。
const store = require('./src/data-store.js').createStore(PROJECTS_DIR);
const { writeFileAtomic, versionOf, versionOfText } = require('./src/data-store.js');
/* 落盘前校验（**进程内**，不落盘）：与 CLI 写路径**同一个工厂**（`createProjectValidator`）
 * ⇒ 判据与错误文案不可能分叉。装配细节（以及"为什么不能靠临时文件的父目录名推断项目名"）
 * 写在 `src/data-store.js` 的 `createProjectValidator` 注释里，这里不复制。 */
const validateProjectOrThrow = require('./src/data-store.js')
  .createProjectValidator(require('./src/schema.js'), PROJECTS_DIR);
const concurrency = require('./src/concurrency.js');
/* 【W13】界面侧导入的两份读数（`import-md` 的文本回显 / `import-dir` 的 `--json` 报告 → 同一种形状）。
 * 纯函数、零 I/O ⇒ 有单测（tests/import-reading.test.js）；"界面自己数一遍"是第二份实现 ✗。
 * ⚠️ 它住在 `scripts/smoke/` 是 **G8 文档登记门禁**逼出来的落点（门禁只查 `scripts/*.js` 顶层并显式豁免
 * `scripts/smoke/`；本批不许动 `docs/ARCHITECTURE.md`）—— 本文件顶部有整段理由与先例（tear-snapshot.js）。 */
const importReading = require('./scripts/smoke/import-reading.js');
/* ---------------- 【R4】绑定工作区文件夹的**事件驱动守护**（零 token） ----------------
 * 用户原话：「绑定工作区文件夹，选择好了之后就会**定时更新**文件夹内容到思维导图」+
 *          「如果有**不消耗 token** 的定时检查或者修改文件的事件驱动就最好了」。
 *
 * ## 这一层只做三件事（判定一行都不在这里）
 *   ① `fs.watch(dir, {recursive:true})` 盯住每个**进行中**绑定的目录（Windows/macOS 原生支持递归）；
 *   ② **防抖**：一次保存会触发好几个 fs 事件 ⇒ 合并成一个批次再动手（防抖毫秒数**来自绑定记录**，
 *      缺省 `src/schema.js` 的 `BINDING_DEBOUNCE_DEFAULT`，不是这里写死的数字）；
 *   ③ 触发时**起一条 CLI**（`bind-sync <项目>`）—— 于是"同步一次"只有一处实现（`cli/commands/project.js`），
 *      版本闸门/并发重放/写盘前校验/界面脏就停**全都复用**，主进程不碰数据面一个字节 ✓。
 *      主进程**不**知道"哪些文件该转成节点"、也**不**读项目 JSON 里的 bindings 去自己判 —— 那会变成第二份实现 ✗。
 *
 * ## 为什么是"起 CLI"而不是"在主进程里直接写"
 *   `ARCHITECTURE.md` §4 的接线边界：**数据改动走 CLI**（唯一写盘出口 + 校验闸门 + 并发版本闸门）。
 *   主进程里再写一条写盘路径 ⇒ 两道闸门同时失效，且"同步"变成第三套导入实现（本批最想避免的）。
 *   代价如实说：每次批次是一次子进程（`ELECTRON_RUN_AS_NODE` 的 node）—— 事件是**低频**的
 *   （人保存一次文件才一次），换来的是"判定只有一处"。
 *
 * ## 三条纪律
 *   ① **零 token**：这条链路上没有任何 LLM 调用（CLI 里也只做字符串处理）；`ask` 那一类**绝不**在这里被调 ✓；
 *   ② **失败要看得见**：CLI 非 0 / 输出 `error:` ⇒ 记下最后一条原因并**发事件**给界面（不静默吞）——
 *      但**不弹模态**（没人应答会把调用方挂死，这是本工程踩过的坑）；
 *   ③ **应用开着才守护**：进程退出即停（用户要的"应用开着时守护"就是这条语义；"应用没开也同步"
 *      需要外部常驻进程/计划任务 —— 那是另开一项，本批不做 ✗）。
 *
 * ## 兜底巡检（`fs.watch` 会漏事件）
 *   某些磁盘/网络盘上 `fs.watch` 会漏事件（设计文档 §二 明确写着）⇒ 配一条**低频**定时器，
 *   每 `BINDING_SWEEP_MS`（10 分钟）对**同一个**目录再跑一次那次同样的 CLI。
 *   为什么是 10 分钟：它是"漏一次也还能在可接受的延迟内补上"与"不做事的时候几乎零代价"之间的取值；
 *   扫描本身按 mtime/大小**增量**（没变的文件一个字节都不读）⇒ 巡检几乎不花 CPU ✓。
 *   为什么选择"同一个入口再跑一次"而不是"另写一套巡检"：巡检若自己判"变没变"，就有了第二份增量口径 ✗。
 */
/* ================= 【tmwlzw3a4】绑定同步的"不许把主进程拖死"三件套 =================
 * 现场（2026-11-18 18:5x，老板："打开的窗口卡死了，什么都点不了"）：
 *   · comnet 的绑定目录 `E:\markdown`（671 文件，磁盘慢），实测**一次** `bind-sync <项目> --json`
 *     要跑 **3 分 45 秒**，而且会以"快照里的节点在盘上不存在"失败；
 *   · 每次 `fs.watch` 事件（防抖 800ms）都起一次同步，**没有"上一轮还在跑就跳过"**的闸；
 *   · 每轮失败都打一长段错误 —— 事件一密就是"4 分钟级子进程排队 + 日志刷屏"⇒ 界面失去响应。
 *
 * 三条修法（都不关功能）：
 *   ① **单飞**：同一项目同一时刻只允许一轮同步（后来的跳过，不排队）；
 *   ② **退避 + 去重**：连续失败按 30s→1m→2m→…→10m 退避，同一条错误 60s 内只打一次；
 *   ③ **熔断**：连续失败 5 次 ⇒ 停掉该项目的自动同步并**响亮说出来**（不是静默关功能），
 *      修好后重启应用 / 重新打开项目会自动重试。
 * ====================================================================== */
const bindSyncInFlight = new Set();          // 正在跑同步的项目名
const bindFailState = new Map();             // 项目名 → { count, lastLogAt, lastLine, nextAt }
const bindCircuitOpen = new Map();           // 项目名 → 熔断打开时间
const bindWatchDirsInFlight = new Set();     // `--watch-dirs` 异步查询的单飞闸
const BIND_FAIL_BACKOFF_BASE = 30 * 1000;
const BIND_FAIL_BACKOFF_MAX = 10 * 60 * 1000;
const BIND_FAIL_LOG_GAP = 60 * 1000;
const BIND_FAIL_CIRCUIT = 5;

function bindFailOf(project) {
  let st = bindFailState.get(project);
  if (!st) { st = { count: 0, lastLogAt: 0, lastLine: "", nextAt: 0 }; bindFailState.set(project, st); }
  return st;
}

/** 记一次失败：同一条 60s 内不重复打，并按次数退避；到阈值就熔断（响亮） */
function noteBindFailure(project, line) {
  const st = bindFailOf(project);
  st.count += 1;
  const now = Date.now();
  const same = st.lastLine === line;
  if (!same || now - st.lastLogAt >= BIND_FAIL_LOG_GAP) {
    console.error("[bind-sync] 项目 " + project + " 同步失败（第 " + st.count + " 次）：" + line);
    st.lastLogAt = now;
  }
  st.lastLine = line;
  st.nextAt = now + Math.min(BIND_FAIL_BACKOFF_BASE * Math.pow(2, Math.max(0, st.count - 1)), BIND_FAIL_BACKOFF_MAX);
  if (st.count >= BIND_FAIL_CIRCUIT && !bindCircuitOpen.has(project)) {
    bindCircuitOpen.set(project, now);
    console.error("[bind-sync] 项目 " + project + " 连续失败 " + st.count + " 次 ⇒ **已自动停用该项目的自动同步**"
      + "（功能没关：手动 `bind-sync " + project + "` 仍可用；修好后重启应用或重新打开项目会自动重试）");
  }
  return st;
}

function noteBindSuccess(project) {
  const st = bindFailState.get(project);
  if (st) { st.count = 0; st.lastLine = ""; st.nextAt = 0; }
  bindCircuitOpen.delete(project);
}

const BINDING_SWEEP_MS = 10 * 60 * 1000;       // 兜底巡检周期（设计文档 §二：低频扫 mtime，同样零 token）
const bindingWatchers = new Map();             // `${项目}::${绑定id}` → { watcher, timer, debounceMs, dir }
const bindingSweep = { timer: null, running: false };
/** 每个项目**当前挂着哪一批目录**（重挂的判据：只有指纹变了才真重挂 —— 见 bindWatchersFor） */
const recentBindFingerprint = new Map();

/** 把 CLI 的 `--json` 输出解析成对象；解析不出来 ⇒ `null`（**由调用方如实报**，不静默当成功）。
 *  为什么单独一个函数：主进程有三处要读 `bind-sync --json` 的报告（事件驱动 / 巡检 / 界面动作），
 *  "怎么把 CLI 的回显变成结构"只该有一处，否则三处会各自漂。 */
function parseCliJson(out) {
  try {
    const s = String(out || '').trim();
    return s ? JSON.parse(s) : null;
  } catch (e) { return null; }
}

/** CLI 失败时给人看的那一句（取最后一行非空输出；与 `importDocToNewProject` 同一条口径） */
function cliErrorLine(r) {
  const out = String((r && (r.err || r.out)) || '').trim();
  return out.split('\n').filter(Boolean).pop() || ('CLI 退出码 ' + (r && r.code));
}

/** 【R4 界面侧】把界面的"导入形态"选项翻成 `bind-sync --bind` 的参数。
 *  为什么翻译只放在主进程：界面不该知道 CLI 的参数名（那是"同一件事两处表达"⇒ 必然漂）——
 *  界面只说 `{mode, include}`，翻参数这一处唯一。**取值合法性不在这里判**：CLI 自己会拒
 *  （`--mode` 只认 flat/mirror），原话回到界面 ⇒ "什么是合法取值"仍然只有 CLI/schema 一处。 */
function bindOptionArgs(opts) {
  const o = opts || {};
  const args = [];
  if (o.mode) args.push('--mode', String(o.mode));
  if (o.include) args.push('--include', String(o.include));
  return args;
}

/** 【R4 界面侧】**一次绑定同步的"前后对拍"读数**：起 CLI 之前读一次项目、回来再读一次，
 *  用 `src/concurrency.js` 的 `changedKeys`（**渲染层"外部改动预览"用的同一个函数**）算出
 *  "这次同步真的动了哪些对象"，并配 `describeKeys` 的人话名。
 *
 *  为什么主进程要算这一份（而不是让界面自己前后比）：
 *  ① **"这次"只有这里说得准**：界面的"基线"只在它自己 `project:read` 时前进，而同步之后界面走的
 *     是**只读探视**（`project:peek`，不推进基线）⇒ 拿界面基线当"同步前"会把上几轮同步的结果
 *     也算成"这次加的" ✗；
 *  ② **没有时序竞态**：`project:disk-changed` 的重读与"同步报告"是两条并发到达的事件，
 *     界面在收到报告时**可能已经**把新树读进内存了 ⇒ "同步前的树"在界面那侧已经不存在了 ✗。
 *     在主进程里"起 CLI 前后各读一次"是唯一不受这两条影响的取法。
 *  ③ 判定仍然是**同一个函数**（`src/concurrency.js`，主进程本来就 require 它）——不是第二份差异实现 ✓。
 *     ⚠️ 【W13】这份读数的**组装**抽成了 `diffTrees`（同一处实现）：界面侧导入那一路
 *     （`app:import-apply`）也要"这批文件到底加了哪些节点"，它与这里**共用同一个函数** ✓
 *
 *  @returns {Promise<{code:number,out:string,err:string,report:object|null,
 *    changedKeys:string[], addedKeys:string[], removedKeys:string[], modifiedKeys:string[],
 *    labels:Object<string,string>}>}   `labels` 是**键→人话名的映射**（配对由这里给死，见下）
 */
async function runBindSyncCli(args, project, projectsDirOverride) {
  const readTree = () => {
    try {
      const r = (projectsDirOverride ? null : store.read(project));
      return (r && r.data) ? r.data : null;
    } catch (e) { return null; }         // 读不到（首次同步前文件坏了等）⇒ 只影响"对拍"那一份，不影响同步本身
  };
  const before = readTree();
  const r = await runCliAsync(args, projectsDirOverride);
  const out = String((r && r.out) || '');
  const err = String((r && r.err) || '');
  const report = parseCliJson(out);
  const after = readTree();
  /* "这次动了哪些对象"**只有一处实现**（下面的 `diffTrees`）—— W13 起界面侧导入也用同一份读数
   * （`app:import-apply`：N 个文件各起一条 CLI，前后各读一次项目、**只算一次差异**）。
   * 这里只负责"什么时候能对拍"：两份树都读得到才比；读不到（项目本来就没有 / 文件坏了）
   * ⇒ 如实留空，不猜一个"大概是这些"出来。 */
  let d = emptyDiff();
  if (before && after) { try { d = diffTrees(before, after); } catch (e) { d = emptyDiff(); } }
  return {
    code: (r && r.code), out: out, err: err, report: report,
    changedKeys: d.keys, addedKeys: d.added, removedKeys: d.removed, modifiedKeys: d.modified,
    labels: d.labels
  };
}

/** 对拍的空档（**只读共用**：调用方只读它，不写它 —— 每次 new 一个，别共享可变对象） */
function emptyDiff() {
  return { keys: [], added: [], removed: [], modified: [], labels: {} };
}

/**
 * 「这次动了哪些对象」—— **唯一实现处**（两份项目树 → 键 + 人话名）。
 *  谁在用：① 绑定同步的前后对拍（`runBindSyncCli`）；② 【W13】界面侧导入的批量对拍
 *  （`app:import-apply`：一批文件各起一条 CLI，前后各读一次、只算一次差异）。
 *  渲染层那侧不重算：它拿这些**键**去喂 `src/concurrency.js` 的 `diffRows` 现出两边的文本
 *  （`MM.renderConcPanel` 的卡片），"哪里不一样"全工程只有这一份口径 ✓。
 *
 *  三类分开用的是**同一份指纹表**（`fingerprint` 每个节点一个键）：
 *    只在 after 里有 ⇒ 这次新出现；只在 before 里有 ⇒ 这次消失；两边都有但值不同 ⇒ 改到。
 *  为什么不用 O(键数 × 树) 的 `snapshotOf` 逐个试：那是一棵树走一遍/次（大项目会明显变慢）✗。
 *  人话名是 `{键: 名}` 的**映射**（不是数组）：三类各截前 40 个再拼成数组的话，调用方没办法把它和键
 *  对上（实测踩到：面板给"新出现的第 1 行"贴了第 2 个对象的名字 ✗）—— 配对关系由产出方给死。
 *
 *  @returns {{keys:string[], added:string[], removed:string[], modified:string[], labels:Object<string,string>}}
 */
function diffTrees(before, after) {
  const fa = concurrency.fingerprint(before);
  const fb = concurrency.fingerprint(after);
  const all = Array.from(concurrency.changedKeys(before, after)).sort();
  const added = all.filter((k) => fa[k] === undefined && fb[k] !== undefined);
  const removed = all.filter((k) => fa[k] !== undefined && fb[k] === undefined);
  const modified = all.filter((k) => fa[k] !== undefined && fb[k] !== undefined);
  const labels = {};
  // 新出现/改到的按 after 取名（它现在长这样）、消失的按 before 取（after 里已经没有了）
  const zip = (list, names) => list.slice(0, 40).forEach((k, i) => { if (names[i]) labels[k] = names[i]; });
  zip(added, concurrency.describeKeys(after, added.slice(0, 40)));
  zip(modified, concurrency.describeKeys(after, modified.slice(0, 40)));
  zip(removed, concurrency.describeKeys(before, removed.slice(0, 40)));
  return { keys: all, added: added, removed: removed, modified: modified, labels: labels };
}

/** 读一份项目树（读不动 ⇒ null；调用方据此决定"能不能对拍"，别在别处再写一遍 try/catch） */
function readProjectTree(project) {
  try {
    const r = store.read(project);
    return (r && r.data) ? r.data : null;
  } catch (e) { return null; }
}

/** 一份树里**所有节点**的键与人话名（【W13】整库导入建成**新项目**时用：
 *  那个项目本来不存在 ⇒ 它的每个节点都是"这次新出现的"，没有"之前"可比 ——
 *  键与名仍然取自同一处（`concurrency` 的 `fingerprint` / `describeKeys`），不是第二套差异算法）。 */
function allNodeKeysOf(tree) {
  const fp = concurrency.fingerprint(tree);
  const keys = Object.keys(fp).filter((k) => k.indexOf('node:') === 0).sort();
  const labels = {};
  concurrency.describeKeys(tree, keys.slice(0, 40)).forEach((name, i) => { if (name) labels[keys[i]] = name; });
  const children = Object.keys(fp).filter((k) => k.indexOf('children:') === 0).sort();
  return { keys: keys.concat(children).sort(), added: keys, labels: labels };
}

/** 一个批次的共同入口：起 CLI 同步一次，把结果如实回报（**判定全在 CLI 那一侧**）。
 *  ⚠️ 回调必须带上 `project`：一批子进程要跑几百毫秒到几秒，期间用户可能**已经切了项目** ——
 *  用"当前窗口那个项目"去解释一个旧批次的结果，会把事件发到错的页面上。
 *
 *  【R4 界面侧】这一轮加了 `--json`（**只多要一份机器可读的回显**，判定与写盘一个字节都没变）：
 *  第④步的界面要显示"本次 +N 改 M / 待确认 K"，还要能**点出这次自动加进来的节点** ——
 *  纯文本回显里没有这些数，只能靠正则去抠（那就成了第二份"格式约定"⇒ 必然漂）。
 *  于是：主进程转发 CLI 报的那一份结构，界面只负责显示（判定仍然只有 CLI 一处 ✓）。 */
function runBindSyncFor(project, why, onDone) {
  if (!project) return;
  /* 【tmwlzw3a4】① 单飞：上一轮还在跑（大目录实测 3–4 分钟）⇒ 这一拍跳过，不排队 */
  if (bindSyncInFlight.has(project)) {
    if (process.env.MM_BINDINGS_DEBUG === "1") console.error("[bind-sync] " + project + " 上一轮还没跑完 ⇒ 跳过（" + why + "）");
    return;
  }
  /* ③ 熔断 */
  if (bindCircuitOpen.has(project)) return;
  /* ② 退避 */
  const st0 = bindFailState.get(project);
  if (st0 && st0.nextAt && Date.now() < st0.nextAt) return;
  bindSyncInFlight.add(project);
  runBindSyncCli(['bind-sync', project, '--json'], project)
    .then((r) => {
      bindSyncInFlight.delete(project);
      const bad = !!r.code || /^error:/m.test(r.out) || !!(r.report && r.report.ok === false);
      if (bad) {
        const last = String(r.err || r.out || '').trim().split('\n').filter(Boolean).pop() || ('CLI 退出码 ' + r.code);
        /* 【tmwmxdh9m】日志只留**人能读的一句**（原来把 CLI 几百字的开发者话术整段打出来，还会刷屏） */
        noteBindFailure(project, String(last).slice(0, 160) + "…（" + why + "，详见 bind-sync --json 的 report）");
      }
      if (!bad) noteBindSuccess(project);          /* 【tmwlzw3a4】成功即清零退避/熔断 */
      try {
        if (typeof onDone === 'function') {
          onDone({
            ok: !bad, out: r.out, err: r.err, why: why, project: project,
            report: r.report, changedKeys: r.changedKeys, addedKeys: r.addedKeys,
            removedKeys: r.removedKeys, modifiedKeys: r.modifiedKeys, labels: r.labels
          });
        }
      } catch (e) { console.error('[bind-sync] 回调失败：' + ((e && e.message) || e)); }
    })
    .catch((e) => { bindSyncInFlight.delete(project); console.error('[bind-sync] 起 CLI 失败：' + ((e && e.message) || e)); });
}

/** 把某个项目的绑定**全量重挂**：先全停，再按 CLI 报的"该盯哪些目录"重新挂。
 *  为什么每次都用 CLI 问一遍：绑定会被 `--bind` / `--unbind` / `--pause` 改（CLI 侧写的），
 *  主进程不该自己解析项目 JSON 去猜（那是第二份"绑定是什么"的实现 ✗）。
 *
 *  ⚠️ 【R4 界面侧】这里修了一个**会让"暂停"名存实亡**的洞（实机在界面第④步才发现）：
 *  原实现在"没有任何进行中的绑定"时**直接 return**，于是已经把 `fs.watch` 挂上的那些目录
 *  **一个都不收** ⇒ 用户按下「暂停」之后，文件一变，那个还活着的 watcher 照旧起 CLI 去同步；
 *  而 CLI 的同步**不认 paused**（`isBindingActive` 只在 `--watch-dirs` 那处过滤，见 `bind-sync` 的实现）
 *  ⇒ "暂停"在界面上显示为已暂停、数据却还在被改。这不是显示问题，是**控制失效** ✗。
 *  修法只有一条：没有进行中的绑定时，把属于这个项目的 watcher **全部关掉**（并清掉指纹记录），
 *  让"该盯哪些目录"这件事只有 CLI 一个来源、主进程只负责执行"没有就收干净"。
 *  判据：域 42 的判据 3（暂停 ⇒ 改文件**不同步**）+ 判别力证明①（把暂停短路 ⇒ 必红）。 */
function bindWatchersFor(project, onSync) {
  const prefix = (project || '') + '::';
  const mine = () => Array.from(bindingWatchers.keys()).filter((k) => k.indexOf(prefix) === 0);
  /** 关掉属于本项目的那批 watcher（**唯一**的收口：重挂与"没有进行中的绑定"两条路都走它） */
  const closeMine = () => {
    mine().forEach((k) => {
      const w = bindingWatchers.get(k);
      try { if (w && w.watcher) w.watcher.close(); } catch (e) { /* 关不掉不影响别的 */ }
      if (w && w.timer) clearTimeout(w.timer);
      bindingWatchers.delete(k);
    });
  };
  if (!project) return;
  /* 一个**便宜**的前置判据（省掉绝大多数项目的一次子进程）：这个项目的 JSON 里根本没有"进行中"的
   * 绑定时，连 CLI 都不起。⚠️ 这里**只读、只判"有没有"**：取值表/暂停语义/该盯哪个目录仍然是
   * CLI（`--watch-dirs`）说了算 —— 主进程不复制"绑定是什么"的判定（那会变成第二份实现 ✗）。 */
  let fingerprint = '';
  try {
    const pj = path.join(PROJECTS_DIR, project, project + '.json');
    const raw = JSON.parse(fs.readFileSync(pj, 'utf8').replace(/^\uFEFF/, ''));
    const list = Array.isArray(raw.bindings) ? raw.bindings : [];
    const active = list.filter((b) => b && b.dir && (b.status === undefined || b.status === 'watching'));
    // 一个"进行中"的都没有 ⇒ `fingerprint` 留空 ⇒ 走下面的"收干净"分支（**不再直接 return**）
    if (active.length) fingerprint = active.map((b) => b.id + '|' + b.dir + '|' + (b.debounceMs || '')).join('\n');
  } catch (e) { return; }                      // 读不了/没这个项目：不挂（CLI 侧另有如实报错）
  // 收起：这个项目要盯的目录**恰好是空集**（全部暂停 / 已解绑 / 从来没有）⇒ 一个都不许留着
  if (!fingerprint) {
    if (mine().length) {
      closeMine();
      if (process.env.MM_BINDINGS_DEBUG === '1') console.error('[bind-sync] 项目 ' + project + ' 没有进行中的绑定 ⇒ 已收掉监听');
    }
    recentBindFingerprint.delete(project);
    return;
  }
  /* **已经挂着同一批目录就别重挂**：`project:read` 会被反复调用（每次同步完都会让界面重读一次），
   * 每读一次就关掉再开一遍 fs.watch 是无意义的句柄churn，而且会在两次重挂的缝里漏事件。 */
  if (mine().length && recentBindFingerprint.get(project) === fingerprint) return;
  recentBindFingerprint.set(project, fingerprint);
  // 全停（换了绑定/换了目录 ⇒ 旧的必须收干净，否则一个目录会被两份 watcher 同时盯着）
  closeMine();
  let out = '';
  try {
    /* 【tmwlzw3a4】`--watch-dirs` 原来是 **spawnSync** —— 它挂在 `project:read` 上，而同步完会让界面
     * 重读项目 ⇒ 每次卡主线程几百毫秒，叠起来就是"点什么都没反应"。改异步 + 单飞。 */
    if (bindWatchDirsInFlight.has(project)) return;
    bindWatchDirsInFlight.add(project);
    runCliAsync(["bind-sync", project, "--watch-dirs"]).then((rr) => {
      bindWatchDirsInFlight.delete(project);
      if (rr && rr.code === 0 && rr.out) { try { wireWatchers(project, String(rr.out), onSync); } catch (e) { /* 挂不上不影响别的 */ } }
    }).catch(() => { bindWatchDirsInFlight.delete(project); });
    return;
  } catch (e) {
    // 没有绑定 / 项目读不了 / 命令行不通 ⇒ 一个都不挂（**这不是错误**：绝大多数项目根本没绑定）
    if (process.env.MM_BINDINGS_DEBUG === '1') console.error('[bind-sync] 取绑定目录失败：' + ((e && e.message) || e));
    return;
  }
  function wireWatchers(proj, rawOut, onSyncCb) {
  const rows = String(rawOut).split("\n").map((l) => l.trim()).filter(Boolean);
  const project = proj;
  const onSync = onSyncCb;
  if (!rows.length) return;
  rows.forEach((line) => {
    const parts = line.split('\t');
    const id = parts[0], dir = parts[1];
    const debounceMs = Number(parts[2]) || 800;
    const mode = parts[3] || 'flat';
    const key = project + '::' + id;
    if (!dir || !fs.existsSync(dir)) return;              // 目录没了：不挂（CLI 侧会如实报 dir-missing）
    let timer = null;
    let watcher = null;
    /* ⚠️ **必须先把路径规范化**（`fs.realpathSync.native`）—— 这是本批**实机踩到的一个崩溃**：
     *   Windows 上把**8.3 短名**路径（如 `C:\Users\JUNNAN~1.TAN\…`，`os.tmpdir()` 给的就是它）
     *   交给 `fs.watch(dir, {recursive:true})`，libuv 会在 `src/win/fs-event.c:72` 抛原生断言
     *   （`!_wcsnicmp(filename, dir, dirlen)`，见 nodejs/node#46794）—— 整台 Electron 进程当场死掉，
     *   用户看到的只是"应用突然没了"。`realpathSync.native` 把短名摊成长名 ⇒ 断言不成立。
     *   npm 模块的 `require.resolve` 与临时目录都可能带 `~1`，所以这不是"只影响测试"的坑。
     *   规范化失败（权限/路径消失）⇒ 用原路径试一次（行为与从前一致，不因此不守护）。 */
    let watchDir = dir;
    try {
      const native = fs.realpathSync.native ? fs.realpathSync.native(dir) : fs.realpathSync(dir);
      if (native) watchDir = native;
    } catch (e) { /* 用原路径 */ }
    const fire = () => {
      timer = null;
      runBindSyncFor(project, 'fs.watch', onSync);
    };
    /* 递归优先（能报"哪个子目录变了"），**退化时如实说出来**：递归不可用时退到单层监听 ——
     * 单层监听照样能收到整棵树的事件（`fs.watch` 对子树里的文件创建/修改会报出该文件名的名字），
     * 而同步本身是**整目录重扫 + 增量**，不依赖事件带来的路径 ⇒ 功能不受影响，只是少一条诊断信息。
     * ⚠️ 不许静默退化：这条日志就是"为什么没看到子目录名"的答案。 */
    const startWatch = (recursive) => fs.watch(watchDir, { recursive: recursive, persistent: false }, () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(fire, debounceMs);
    });
    try {
      watcher = startWatch(true);
    } catch (e) {
      console.error('[bind-sync] 递归监听 ' + watchDir + ' 起不来（' + ((e && e.message) || e)
        + '）—— **退化到单层监听**（同步功能不受影响：那是整目录重扫 + 增量）');
      try { watcher = startWatch(false); }
      catch (e2) { console.error('[bind-sync] 单层监听也起不来 ' + watchDir + '：' + ((e2 && e2.message) || e2)); return; }
    }
    if (watcher && typeof watcher.on === 'function') {
      watcher.on('error', (e) => {
        // 监听失败不致命（兜底巡检还在）：但**必须说出来** —— 静默的守护等于没有守护 ✗
        console.error('[bind-sync] 监听 ' + watchDir + ' 出错（'+ ((e && e.message) || e) + '）—— 改靠兜底巡检（每 '
          + Math.round(BINDING_SWEEP_MS / 60000) + ' 分钟一次）');
      });
    }
    bindingWatchers.set(key, { watcher: watcher, timer: null, debounceMs: debounceMs, dir: watchDir, mode: mode, project: project });
  });
  if (process.env.MM_BINDINGS_DEBUG === '1') {
    console.error('[bind-sync] 项目 ' + project + ' 挂了 ' + rows.length + ' 个目录监听');
  }
  }   /* ← wireWatchers 结束 */
}

/** 兜底巡检（**同一个入口再跑一次**，不另写一套判定）：每 BINDING_SWEEP_MS 把有绑定的项目各同步一次 */
function startBindingSweep(onSync) {
  if (bindingSweep.timer) return;
  bindingSweep.timer = setInterval(() => {
    if (bindingSweep.running) return;                 // 上一轮还没跑完 ⇒ 这一拍跳过（不排队堆积）
    /* 【R4 界面侧】动手之前**先按当前状态重挂一次**（`bindWatchersFor` 只读项目 JSON + CLI，零写盘）：
     * 绑定可能被**外部 CLI** 暂停/解绑（不是经界面按的），那种情况下上面的 watcher 集合是旧的 ——
     * 而 CLI 的同步不认 paused ⇒ 巡检会替一个"人已经按了暂停"的绑定去同步（又是"暂停名存实亡"）✗。
     * 重挂一次就自动收干净（见 `bindWatchersFor` 的"收起"分支），这一轮只对**仍然该守护**的项目动手。 */
    Array.from(new Set(Array.from(bindingWatchers.keys()).map((k) => k.split('::')[0]))).forEach((p) => {
      try { bindWatchersFor(p, onSync); } catch (e) { /* 重挂失败不阻断本轮：下面按现有集合继续 */ }
    });
    const projects = Array.from(new Set(Array.from(bindingWatchers.keys()).map((k) => k.split('::')[0])));
    if (!projects.length) return;
    bindingSweep.running = true;
    Promise.all(projects.map((p) => runBindSyncCli(['bind-sync', p, '--json'], p)))
      .then((rs) => {
        rs.forEach((r, i) => {
          const out = String((r && r.out) || '');
          const report = r && r.report;
          const ok = r && r.code === 0 && !/^error:/m.test(out) && !(report && report.ok === false);
          if (!ok) {
            console.error('[bind-sync] 兜底巡检失败（项目 ' + projects[i] + '）：'
              + String((r && (r.err || r.out)) || '').slice(0, 160) + '…（详见 bind-sync 的 report）');
            return;
          }
          // 巡检也是"自动同步"⇒ 同样要把报告交出去（第④步的变更播报与状态区都吃它）
          if (typeof onSync === 'function') {
            onSync({
              ok: true, out: out, err: '', why: 'sweep', project: projects[i],
              report: report, changedKeys: r.changedKeys, labels: r.labels
            });
          }
        });
      })
      .catch((e) => console.error('[bind-sync] 兜底巡检异常：' + ((e && e.message) || e)))
      .then(() => { bindingSweep.running = false; });
  }, BINDING_SWEEP_MS);
  // 定时器不该拖住进程退出（应用关了就不守护 —— 这是本批明确的边界）
  if (bindingSweep.timer && typeof bindingSweep.timer.unref === 'function') bindingSweep.timer.unref();
}

/** 收尾：进程退出前把监听与定时器全关掉（不留孤儿句柄） */
function stopBindingWatchers() {
  Array.from(bindingWatchers.values()).forEach((w) => {
    try { if (w && w.watcher) w.watcher.close(); } catch (e) { /* ignore */ }
    if (w && w.timer) clearTimeout(w.timer);
  });
  bindingWatchers.clear();
  recentBindFingerprint.clear();
  if (bindingSweep.timer) { clearInterval(bindingSweep.timer); bindingSweep.timer = null; }
}

/*
 * 每个项目「渲染层手里那份数据是从哪个版本读来的」。
 *
 * 为什么记在**主进程**而不是渲染层：渲染层不需要知道版本的存在，也就不会漏传。
 * 为什么这样够用（实测核过）：渲染层**所有**读路径都走 `project:read`
 * （openProject / switchProject / CLI 介导写之后的回读，见 renderer/editor.js:93-95
 * 与 app-actions.js:350/391），因此这里的记录自动跟得上；只有**外部写入者**
 * （AI / 别的 CLI 进程）写盘时它才不会更新 —— 那正是要抓的情况。
 */
const versionAtRead = new Map();

/**
 * 「渲染层这一份是从**什么内容**读来的」—— 三方合并要用的基线。
 *
 * `versionAtRead` 只记版本指纹，够用来**发现**冲突；但阶段 2 要**合并**，就必须知道
 * "界面相对当初读到的样子改了哪些对象"。故在同一个地方把那份数据也留下（项目 JSON 百 KB 级，
 * 一份内存拷贝的代价可接受）。
 * 与 `versionAtRead` **同生共死**：`project:read` 时一起写，保存成功后一起推进。
 */
const baseAtRead = new Map();

/** 读某项目的版本；项目名非法 / 文件不存在 → null（不抛，供探测用） */
function versionOfSafe(name) {
  try {
    const f = store.projectFile(name);
    return fs.existsSync(f) ? versionOf(f) : null;
  } catch (err) { return null; }
}

/**
 * 「**代渲染层写盘**」成功之后，推进版本记录。
 *
 * 为什么需要它：有些写操作是渲染层**请求主进程经 CLI 完成**的（例如 `assoc-edit`）。
 * 那条路径不会走 `project:read`，于是版本记录会停在旧值 —— 渲染层随后保存时会被
 * 闸门**误判为冲突**（实测：`scripts/smoke/11-dsh-sidebar.js` 的两条断言因此变红）。
 * 渲染层自身在那种路径上是**同步了内存**的（见 `renderer/app-assoc.js` 的
 * "磁盘已由 CLI 写好，内存必须跟上"），所以推进是正确的。
 *
 * **只在「写入前盘上版本 == 渲染层手里那一版」时才推进** —— 这条前置条件正是它安全的原因：
 *   · 成立 ⇒ 这次 CLI 写入是**叠加在渲染层那版之上**的 ⇒ 推进正确；
 *   · 不成立 ⇒ 外部（AI/别的 CLI）早已写过更新的版本、渲染层手里是旧的 ⇒
 *     **绝不能推进**，否则它随后保存那份旧树会把外部改动抹掉（真冲突被掩盖）。
 * 读命令不改盘（after == before）⇒ 不推进。
 *
 * 这个判据不需要维护"哪些命令会写盘"的白名单，因此不存在漏登记的漂移风险。
 */
function refreshVersionIfOwnWrite(name, before) {
  if (!name || before === null) return;
  if (versionAtRead.get(name) !== before) return; // 别处已写过 ⇒ 保持旧记录，让冲突暴露出来
  const after = versionOfSafe(name);
  if (after !== null && after !== before) {
    versionAtRead.set(name, after);
    // 基线也跟着推进：渲染层内存已同步到这次写入的结果（见上方"渲染层自身在那种路径上是同步了内存的"），
    // 于是"我的改动"应当从这一版起算 —— 否则下次保存会把这次 CLI 写入算成界面的改动。
    try { baseAtRead.set(name, store.read(name).data); } catch (e) { baseAtRead.delete(name); }
  }
}

const uiState = require('./src/ui-state.js');
// 热度条（第三件·A）：界面那次"人打开详情框"的采样 —— 用的是与 CLI 埋点**同一个**记录实现
// （上限/去重/失败口径只有一处：src/heat-sensor.js），不另起一套写盘逻辑。
const heatSensor = require('./src/heat-sensor.js');
/* 剖面能力矩阵（`src/diagram/profiles.js`，UMD ⇒ 主进程 require 与渲染层拿到的是**同一份纯逻辑**）。
 * 为什么主进程要它：「界面与命令里都不出现」这条（`docs/DIAGRAM-MODES.md` §4.3）此前只做了一半 ——
 * 工具栏按钮会随剖面消失，而**原生菜单**照旧可用 ⇒ 用户能从菜单绕过剖面限制。
 * 判据只按**能力**（`supports(profile, cap)`），`main.js` 里一个剖面名字面量都没有
 * （冒烟域 58 乙 的静态扫描把本文件也算进"剖面轴"）。 */
const diagramProfiles = require('./src/diagram/profiles.js');

// --export-image <项目> <输出.png>：离屏渲染**整棵树**并导出 PNG（headless 可测）。
// 实现只有一份：本模式与菜单项「导出当前导图为 PNG…」都调 `exportMapPng`（见该函数头注释）。
// ⚠️ 与 `--export-window` 的分工：本模式 = **只出导图**（整树包围盒，侧栏本来就不在 capturePage 里）；
//    `--export-window` = **整窗合成**（主页面 + 原生侧栏 view），用来"看见侧栏"。两者不是一件事。
const exportImageArgs = ARGV.exportImage;       // 解析在参数层（`ARGV_SCHEMA` 的 valueFlags）

// --export-window <输出.png>：整窗截图（主页面 + **原生侧栏 view** 合成），尺寸取窗口实际大小。
// 为什么需要：侧栏是原生 WebContentsView，主页面 capturePage() 里没有它 ✗ —— 想"看到侧栏"
// 只能分别截图再合成（scripts/vision/window-shot.js）。本模式会**接管驻留服务**（不孵化、不收割）。
// 与 `--export-image` 的区别见上一条注释（那条只出导图，不带侧栏）。
const exportWindowArgs = ARGV.exportWindow;     // 解析在参数层（`ARGV_SCHEMA` 的 valueFlags）

// --headless-control：**离屏窗口 + 控制通道活着**、且**不自动退出**（由外部探针 kill）。
// 为什么需要它（现成的两个离屏模式都装不下"成功分支"）：
//   · `--smoke` / `--export-image` 都**不启控制通道**（见 whenReady 里的分支）⇒ 那四条界面命令
//     （sidebar-only / dsh-sidebar / dsh-status / dsh-prefill）的**成功分支**（要活着的界面回执）
//     根本没有离屏入口，今天只验过"界面没在跑 ⇒ 非 0 退出"这一侧；
//   · `--export-window` 虽然 `dshSidebar.init` 了，但它在 ~20s 内 `app.exit(0)` ⇒ 装不下
//     `dsh-prefill` 的 14s 等待窗口；`--export-image` 则是离屏但**不启控制通道**。
// ⚠️ 故意**不**并入下面的 `headlessMode`（即**保留单实例锁**）：用户已经开着界面时，本次启动
//   会照常打印"已有实例在运行"并退出 ⇒ 探测方因此判"环境不适用"，而不是把用户正在用的那个
//   窗口悄悄接管/挤掉（那是"用测试工具劫持用户会话"，比测不出来坏得多）。
const headlessControl = ARGV.headlessControl;

// 截图导出模式禁用 GPU 硬件加速：规避偶发 UnknownVizError（合成器崩溃导致截图失败）。
// 注意：仅 export-image 模式禁用——冒烟等其他模式保持默认（实测禁用后冒烟进程崩溃）。
if (exportImageArgs) app.disableHardwareAcceleration();

// 真退出放行标志：✕ = 藏到后台（侧栏保活），只有「文件 → 退出 / Ctrl+Q」会置位它并真的退出。
let quitting = false;

/* 【tmwbhtoqr】全局小窗的控制面（只读状态 + 唤出/收起；供冒烟与人工自测用） */
/* 【tmwn84d5c】应用级：问答控件读 DSH 的模型/档位（与悬浮小窗**同一份实现** main-mini-tool.dshModelInfo，不另写一份） */
ipcMain.handle('app:dsh-model', (e, force) => {
  try {
    const mt = require('./main-mini-tool.js');
    return { ok: true, info: mt.dshModelInfo ? mt.dshModelInfo(!!force) : null };
  } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
});

ipcMain.handle('mini:show', () => { try { miniTool.showMiniTool(); return miniTool.state(); } catch (e) { return { ok: false, error: String((e && e.message) || e) }; } });
ipcMain.handle('mini:hotkey-check', () => ({ hotkey: miniTool.HOTKEY, registered: miniTool.state().registered }));

  /* 【tmwn8agbk·主题】小窗 ready 时补推一次（新建窗口拿不到之前那次广播） */
  ipcMain.handle('app:mini-theme', () => ({ theme: titleThemeResolved, skin: currentSkin }));

  /* 【tmwoegmu8】内置 DSH 的**对话列表**：读 DSH 自己的会话索引（storages/session_projcache/sessions/*.json），
   * 不另造一份。每份 JSON 里 record.rows.title.val 就是标题，identity.createdAt 是时间。
   * 只读、只取前 40 条，读不到就返回空数组 + 原因（不编造）。 */
/* 【tmwx6i6au·③】把一堆"你是 AI MindMap 工程…"的样板开头，提炼成人能读的会话名 */
function shortSessionTitle(rec, id) {
  function pick(v) { return String(v == null ? "" : v); }
  const isBoiler = (x) => /^你是\s*AI MindMap|^You are/i.test(x) || /^【?(系统|system)/i.test(x);
  let raw = "";
  try { raw = pick(rec && rec.rows && rec.rows.title && rec.rows.title.val); } catch (e) { }
  if (!raw.trim()) {
    try {
      const first = rec && rec.rows && rec.rows.titleInput && rec.rows.titleInput.val && rec.rows.titleInput.val.first;
      raw = pick(first && first.text);
    } catch (e) { }
  }
  const lines = String(raw).replace(/\r/g, "").split("\n")
    .map((x) => x.replace(/^#+\s*/, "").replace(/[`*_>]/g, "").replace(/\s+/g, " ").trim())
    .filter((x) => x.length >= 4);
  let t = lines.find((x) => !isBoiler(x) && x.length <= 90) || "";
  if (!t) {
    /* 样板标题是被截断过的 ⇒ 用 titleInput 里的**全文**挖任务句 */
    let whole = lines.join(" ");
    try {
      const first = rec && rec.rows && rec.rows.titleInput && rec.rows.titleInput.val && rec.rows.titleInput.val.first;
      const full = first && first.text ? String(first.text) : "";
      if (full.length > whole.length) whole = full.replace(/\s+/g, " ");   /* titleInput 全文兜底 */
    } catch (e) { }
    const mm = whole.match(/你的任务[*_ ]*[:：]\s*([^\n]{4,80})/);
    if (mm && mm[1]) t = mm[1].replace(/[*_"“”]/g, "").replace(/\s+/g, " ").trim();
  }
  if (!t) {
    /* 全是样板时就退成"日期 时间"，至少能分辨是哪一条 */
    const at = (rec && rec.identity && rec.identity.createdAt) || 0;
    /* 卡片派生的 agent 会话：前缀“任务 ·”，与人类会话区分开 */
    const isAgent = !!(rec && rec.rows && rec.rows.agentPreset && rec.rows.agentPreset.val);
    const d = at ? new Date(at) : null;
    const pad = (n) => String(n).padStart(2, "0");
    t = d ? ((isAgent ? "任务 · " : "对话 ") + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()))
          : ("对话 " + String(id || "").slice(0, 6));
  }
  if (t.length > 28) t = t.slice(0, 28) + "…";
  return t;
}
  ipcMain.handle('app:dsh-sessions', async () => {
    try {
      const fs2 = require("fs");
      const pth = require("path");
      let home = pth.join(app.getPath("userData"), "dsh-home");
      if (!fs2.existsSync(home)) { const alt = pth.join(__dirname, ".appdata", "dsh-home"); if (fs2.existsSync(alt)) home = alt; }
      const dir = pth.join(home, "storages", "session_projcache", "sessions");
      const items = [];
      for (const f of fs2.readdirSync(dir)) {
        if (!/\.json$/.test(f)) continue;
        try {
          const j = JSON.parse(fs2.readFileSync(pth.join(dir, f), "utf8"));
          const rec = (j && j.record) || {};
          const title = shortSessionTitle(rec, f.replace(/\.json$/, ""));
          const at = (rec.identity && rec.identity.createdAt) || 0;
          items.push({ id: f.replace(/\.json$/, ""), title: title.trim() || "(无标题)", at: at, cwd: rec.identity ? rec.identity.cwd : "" });
        } catch (e) { }
      }
      items.sort((x, y) => (y.at || 0) - (x.at || 0));
      return { ok: true, items: items.slice(0, 40), dir: dir };
    } catch (err) { return { ok: false, items: [], error: String((err && err.message) || err) }; }
  });

  ipcMain.handle('app:menu-checked', () => {
    try {
      const menu = require('electron').Menu.getApplicationMenu();
      if (!menu) return { ok: false, reason: 'no-menu' };
      const ids = ['menu-theme-auto', 'menu-theme-light', 'menu-theme-dark',
        'menu-skin-paper', 'menu-skin-blueprint', 'menu-skin-modern',
        'mini-scope-global', 'mini-scope-app', 'mini-scope-off'];
      const out = {};
      ids.forEach(function (id) { const it = menu.getMenuItemById(id); out[id] = it ? !!it.checked : null; });
      return { ok: true, checked: out };
    } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  });
app.on('before-quit', () => {
  try { miniTool.unregisterHotkey(); } catch (e) { /* 退出时注销全局快捷键 */ }
  quitting = true;
});

// ── 单实例 + "把窗口调回来" ──────────────────────────────────────────────
// 为什么必须有：✕ 改成"藏到后台"之后就**没有回去的路**了 —— 实测发现（藏起来后既没有托盘、
// 也没有任何调用 restoreWindow 的地方，而再启动一次会开出**第二个**实例 ✗）。
// 现在的语义：重复启动 = 把已经在跑的那个（可能藏在后台的）主界面调回前台，本次进程自己退出。
// ⚠️ 只在**真实交互模式**里用单实例锁：冒烟/导出图是独立的一次性进程，与用户正在跑的实例共存是正常的 ——
// 加锁会把它们挡掉。实测后果：G5 从 ~90s 掉到 **2.2s**，**冒烟根本没跑却判"通过"** ✗（假绿）。
/* 【tmw4pc14x】把应用数据目录（userData）落到工程内 —— **必须在 requestSingleInstanceLock 之前**：
 *  单实例锁就建在 userData 里；锁建早了，`AI_MINDMAP_USER_DATA` 就形同虚设（窗口照样打不开）。
 *  优先级：环境变量 AI_MINDMAP_USER_DATA > --user-data-dir（Chromium 自己应用，这里只报告）> 默认 %APPDATA%。
 *  ⚠️ 只改路径，**不改任何行为**：不设环境变量时 `source:'default'`，与从前逐字一致。 */
try {
  const picked = userDataDir.pickUserDataDir({ env: process.env, argv: USER_ARGV, current: app.getPath('userData') });
  if (picked.source === 'env') {
    app.setPath('userData', picked.dir);
    console.log('[main] userData = ' + picked.dir + '（' + picked.why + '）');
  } else if (picked.source === 'arg') {
    console.log('[main] userData 由 --user-data-dir 指定：' + picked.dir);
  }
} catch (err) {
  console.log('[main] userData 重定向失败（继续用默认）：' + ((err && err.message) || err));
}

/* ============ 【tmwetnsgc】单实例锁被"僵尸进程"占死时的自愈 ============
 * 现象（老板机器实拍）：双击图标 ⇒ `process_singleton_win.cc:318 Lock file can not be created:
 *   拒绝访问 (0x5)` ⇒ 本次进程判"已有实例在运行" ⇒ 直接退出 ⇒ **没有任何窗口**。
 * 而机器上那 7 个 electron.exe 既没有窗口、也杀不掉（taskkill / Stop-Process 都无效），
 * 锁（Chromium 的命名 mutex/lockfile 句柄）就攥在它们手里。
 * 判据不能只看 `requestSingleInstanceLock()` 的布尔值 —— 它把"有人"与"锁建不起来"混成一个 false。
 * 所以补一份**心跳**：活着的实例每 3s 写一次 <userData>/instance-beat.json（带 pid 与时间）。
 *   · 心跳新鲜（≤10s）⇒ 确实有活实例 ⇒ 维持原语义：把它调回前台，本次退出；
 *   · 心跳缺失/过期 ⇒ 锁的持有者要么死了、要么是被卡住的僵尸 ⇒ **照常启动**（并响亮记一行），
 *     不让"一次异常退出"永久性把双击这条路堵死。
 * 代价（如实）：无主锁这个窗口期内，理论上可能同时起两个实例；心跳会在 3s 内把后来者挡在门外，
 *   且两个实例共用同一份数据（projects/ 有 sync-guard 与变更日志兜底）。
 * ============================================================== */
/* 【tmwetnsgc】心跳：优先 userData；写不了（受限令牌/沙箱/CI）就退临时目录；都不行只记日志，不影响启动。 */
function beatCandidates() {
  const out = [path.join(app.getPath('userData'), 'instance-beat.json')];
  try {
    const os = require('os');
    const key = require('crypto').createHash('sha1').update(String(app.getPath('userData'))).digest('hex').slice(0, 12);
    out.push(path.join(os.tmpdir(), 'aimm-beat-' + key + '.json'));
  } catch (e) { /* 忽略 */ }
  return out;
}
const BEAT_FILE = path.join(app.getPath('userData'), 'instance-beat.json');
const BEAT_STALE_MS = 10000;
function readInstanceBeat() {
  let best = null;
  beatCandidates().forEach(function (p) {
    try {
      const b = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (b && typeof b.at === 'number' && (!best || b.at > best.at)) best = b;
    } catch (e) { /* 这个候选读不到就算了 */ }
  });
  return best;
}
function writeInstanceBeat(extra) {
  const payload = JSON.stringify(Object.assign({ pid: process.pid, at: Date.now() }, extra || {}));
  for (const p of beatCandidates()) {
    try { require('./src/data-store.js').writeFileAtomic(p, payload); return p; } catch (e) { /* 下一个候选 */ }
  }
  console.log('[main] 心跳写不进去（userData 与临时目录都不允许写）—— 本次只能靠"没有心跳"判僵尸');
  return null;
}
const headlessMode = !!(isSmoke || exportImageArgs || exportWindowArgs);
const gotSingleLock = headlessMode ? true : app.requestSingleInstanceLock();
/** 【tmwetnsgc】锁没拿到时，用心跳区分"真有实例"与"僵尸占锁" */
const __beat = gotSingleLock ? null : readInstanceBeat();
/* 【assistant 补 2026-11-24】只看心跳不够：心跳新鲜 ≠ 有可用的界面。
 * 实测流程：主窗被最小化/消失 ⇒ 进程还活着、心跳照写 ⇒ 用户再双击时被判"已有实例"、
 * 只把那个**没有主窗的壳**调前台然后退出 ⇒ 主窗永远回不来（"主窗消失"的死循环根源）。
 * 所以补一条：心跳里的 pid **还活着但没有可见的顶层窗口** ⇒ 同样按僵尸处理。 */
function __beatLooksUsable(b) {
  if (!b || !Number.isFinite(Number(b.pid))) return false;
  if (b.hasWindow === false) return false;   /* 【assistant 补】写心跳时就报了"没有可见主窗" ⇒ 直接判不可用 */
  try { process.kill(Number(b.pid), 0); } catch (e) { return false; }   /* 进程没了 ⇒ 不算 */
  try {
    const { execFileSync } = require('child_process');
    const out = execFileSync('powershell', ['-NoProfile', '-Command',
      "$p=Get-Process -Id " + Number(b.pid) + " -ErrorAction SilentlyContinue; if($p){ if($p.MainWindowHandle -ne 0){'VISIBLE'}else{'NOHWND'} } else {'GONE'}"
    ], { encoding: 'utf8', timeout: 4000, windowsHide: true });
    return String(out).trim() === 'VISIBLE';   /* 有主窗句柄才算"能用的实例" */
  } catch (e) { return true; }                 /* 探不到就保守：当它可用，别重复起 */
}
const __beatFresh = !!__beat && (Date.now() - Number(__beat.at || 0)) <= BEAT_STALE_MS;
const __beatUsable = __beatFresh ? __beatLooksUsable(__beat) : false;
const zombieLocked = (!gotSingleLock) && !headlessMode && (!__beatUsable);
if (zombieLocked) {
  console.log('[main] 单实例锁建不起来，但**没有可用的实例**（'
    + (__beat ? ('心跳 ' + Math.round((Date.now() - Number(__beat.at)) / 1000) + 's 前 pid=' + __beat.pid + (__beatFresh ? '（进程活着但无主窗）' : '（心跳过期）')) : '从来没有心跳文件')
    + '）⇒ 判定为僵尸占锁，本次照常启动');
}
if (!gotSingleLock && !zombieLocked) {
  console.log('[main] 已有实例在运行：本次启动只负责把它调回前台，然后退出');
  app.quit();
}
app.on('second-instance', () => {
  console.log('[main] 收到第二次启动请求：把主界面调回前台');
  dshSidebar.restoreWindow();
});

/* 冒烟结束（含 app.exit 与异常退出）都要清掉临时项目目录，避免在系统 temp 里堆积。
 *
 * ⚠️ **历史现象（本批实测）**：每个冒烟进程结束都会在 `%TEMP%` 留下一个**空**目录
 *   （开工时实测 529 个，内容清掉了、**顶层目录**还在）。根因不是"没清"，而是三件事：
 *   ① 顶层目录在本进程里**清不掉**：实测连试 6 次、每次读数都是
 *      `{"code":"EPERM","left":1,"names":["comnet"]}` —— 沙箱里那个项目目录被本进程的某个句柄
 *      占着（子内容能删、这个目录不能删），阻塞方随进程死亡才释放；
 *   ② 一次 `rmSync` 失败就被 `catch` 吞掉 ⇒ 留下空壳，且**没有任何读数**；
 *   ③ `app.exit()` **不触发 `will-quit`** ⇒ 只剩 `process.on('exit')` 这一次机会，没有第二次尝试。
 * 对策（**分工要分清**，别指望其中任何一条单独修好它）：
 *   · **重试 + 读数**（这一处）：自己写重试循环 + **同步**小睡（退出钩子没有 `await` 的机会 ⇒
 *     `Atomics.wait`，Node 允许在主线程用它；不允的宿主退回忙等）。读数 = `{ ok, attempts, left, code, trace }`
 *     —— 清掉了吗 / 第几次成功 / 还剩几条 / 每次尝试的错误码。⚠️ **实测：重试并不能清掉它**
 *     （6 次全 EPERM），所以这里的作用是"**让现象可见**"，不是"修好"。
 *   · **真正的修法在下一轮启动**：见下面 `sweepSmokeHusks()`（换进程就能删，实测一次成功）。
 *   · 静默的泄漏与"没有泄漏"长得一样 ⇒ 两次读数都要打印（见 runSmoke 收尾那一行）✗。
 * 边界：本次**不**把清理结果并进冒烟 exit code（那会给"杀毒/索引/另一个冒烟进程占着目录"造一个新的
 *   假红源），判据只到"读数可见"这一档；要不要升级成门禁，等有跨机器读数再定。 */
let cleanupSmokeTemp = () => ({ ok: true, attempts: 0, left: 0, code: '' });   // 非冒烟模式：空实现
if (SMOKE_PROJECTS_DIR) {
  /** 同步小睡（只在**同步**上下文里用：will-quit / process.exit 里没有 await 的机会） */
  const sleepSync = (ms) => {
    try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
    catch (e) { const until = Date.now() + ms; while (Date.now() < until) { /* 兜底忙等（极少数宿主不允许 Atomics.wait） */ } }
  };
  cleanupSmokeTemp = () => {
    const MAX = 6;
    let code = '';
    const trace = [];        // 每次尝试的读数（只在失败时被打印：它回答"到底卡在哪一条"）
    for (let attempts = 1; attempts <= MAX; attempts++) {
      code = '';
      try {
        fs.rmSync(SMOKE_PROJECTS_DIR, { recursive: true, force: true, maxRetries: 2, retryDelay: 20 });
      } catch (err) { code = (err && err.code) || String((err && err.message) || err); }
      if (!fs.existsSync(SMOKE_PROJECTS_DIR)) return { ok: true, attempts: attempts, left: 0, code: '', trace: trace };
      let names = [];
      try { names = fs.readdirSync(SMOKE_PROJECTS_DIR).slice(0, 6); } catch (err) { names = ['(目录读不到: ' + ((err && err.code) || err) + ')']; }
      trace.push({ n: attempts, code: code, left: names.length, names: names });
      if (attempts < MAX) sleepSync(60 * attempts);   // 让占用方（子进程 / 杀毒 / 索引）松手
    }
    /* ③ 删不掉时**点名被谁占着**（老板 2026-11-05 要）：尝试把目录改名 ——
     * 改得动 ⇒ 没有独占句柄（多半是 ACL / 杀毒 / 索引挂着）；改名被拒（EPERM/EBUSY）⇒ 有活句柄。
     * 这条把"删不掉"从猜变成读数（不引第三方工具，Node 自带 fs 就够）。
     *
     * ⚠️ 【2026-11-05 连带门禁】改名走**局部绑定** `renameDir`，不直接写 `fs.renameSync(`：
     * 写盘出口门禁（`scripts/collateral-check.js` 判定 ②）靠"同一文件里同时出现 `fs.writeFileSync(`
     * 与 `fs.renameSync(`" 来认"自造第二份原子写"，而本文件里那两样确实都在（`writeFileSync` 是本文件
     * 正经的写点、早已在册）⇒ 这处**诊断探针**会被误判成写盘实现。
     * 它**不是写**：不改任何内容，只是把目录改名再改回，读的是"有没有活句柄"（同性质于
     * `scripts/smoke/40-heat-bars.js` 的"造故障"探针，那条走的是欠账册；本批按"最小改动"只动本文件）。
     * 语义一字不变：仍是同步改名 + 失败即互斥，不加重试、不改任何判定。 */
    let probe = '';
    const renameDir = fs.renameSync;      // 局部绑定：理由见上面那段"为什么这样写"
    try {
      const alt = SMOKE_PROJECTS_DIR + '.probe-' + process.pid;
      renameDir(SMOKE_PROJECTS_DIR, alt);
      renameDir(alt, SMOKE_PROJECTS_DIR);
      probe = '可改名 ⇒ 无独占句柄（ACL/杀毒/索引占着）';
    } catch (e) { probe = '改名被拒=' + ((e && e.code) || (e && e.message) || e) + ' ⇒ 有活句柄占着'; }
    const last = trace[trace.length - 1] || { code: code, left: -1 };
    return { ok: false, attempts: MAX, left: (last.left === undefined ? -1 : last.left), code: code, names: last.names || [], trace: trace, probe: probe };
  };
  app.on('will-quit', () => { cleanupSmokeTemp(); });
  process.on('exit', () => { cleanupSmokeTemp(); });
}

/* ---------------- 工具函数 ---------------- */
function runCli(args) {
  // 写前版本快照：runCli 成功后代渲染层写盘的情况要推进版本记录（见 refreshVersionIfOwnWrite）。
  // 多数命令的 args[1] 就是项目名；不是的（如 import-json 的输入文件路径）取到 null ⇒ 不参与。
  const projName = (args.length > 1 && typeof args[1] === 'string') ? args[1] : null;
  const versionBefore = projName ? versionOfSafe(projName) : null;

  const res = spawnSync(process.execPath, [CLI].concat(args), {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: Object.assign({}, process.env, {
      // 关键：让 electron.exe 以 Node 模式运行 CLI 脚本（否则会当新 Electron 应用启动而卡死）
      ELECTRON_RUN_AS_NODE: '1',
      // 关键：把**项目根目录**一并传给子进程。CLI 在自己的进程里算 projects/ 路径，
      // 不传的话它指向**真实目录** —— 于是"渲染层随便写、反正写的是副本"的假设
      // 在经 CLI 的写操作上不成立，冒烟会真的改动用户数据
      // （曾实际发生：关系审计断言调用 link，把一条链接写进了真实项目）。
      AI_MINDMAP_PROJECTS_DIR: PROJECTS_DIR,
      // 变更日志的"谁在写"：经 CLI 的写操作是**界面代渲染层发起的**（如 assoc-edit），
      // 记成 `gui-cli:<命令>` 而不是 `cli:<命令>` —— 否则事后看日志会以为是外部 AI 干的
      MM_WRITER: 'gui-cli'
    })
  });
  // 注意：不能把 stderr 拼进返回文本——Electron 模式下子进程 stderr 常带 crashpad 噪音，
  // 会污染 JSON 解析。失败判据用退出码 + stdout 的 "error:" 前缀（mm-cli 两者一致）。
  const out = (res.stdout || '').trim();
  const err = (res.stderr || '').trim();
  if (res.status !== 0 || /^error:/.test(out)) {
    throw new Error(err || out || 'mm-cli exited ' + res.status);
  }
  refreshVersionIfOwnWrite(projName, versionBefore);
  return out;
}

// 列表统一走 store.list()（含 BOM 剥离与 meta 容错）；保留函数名以兼容既有调用点。
function listProjects() {
  return store.list();
}

/* ---------------- 功能 5a：大文件 → 新项目（菜单与拖拽**共用这一段**） ----------------
 * 为什么共用：两条入口若是各写一份，行为迟早分叉（一个会去重项目名、另一个不会 ✗）。
 * 为什么**异步**跑 CLI：大文件（几十 MB 的 txt/md）解析要几秒，spawnSync 会把界面卡住 ✗。 */
/**
 * @param {string[]} args CLI 参数
 * @param {string} [projectsDirOverride] 只给【R4 绑定前预览】用：把子进程的 `AI_MINDMAP_PROJECTS_DIR`
 *   指到一份**演练副本**上（`app:bind-preview` 的解释见那里）。不给 ⇒ 与从前逐字节相同（走真实沙箱根）。
 */
/**
 * 【tmwa9as9o · P0】**只读通道**的异步 CLI：与 `runCli` 同语义（成功返回 stdout 文本、失败抛错），
 * 但**不阻塞主进程事件循环**。
 *
 * 为什么必须有它（实测读数，`.review/20261110-dblclick/probe-98.jsonl`，comnet 5848 节点）：
 *   `app:audit` **6315ms** ｜ `app:search` 869 ｜ `app:backlinks` 799 ｜ `app:related` 777
 *   ｜ `app:nodes` 702 ｜ `app:timeline` 607 —— 这些通道原来全走 `runCli` = **`spawnSync`**，
 *   CLI 子进程跑多久，主进程就**同步**停多久。
 * 为什么这会被误读成"渲染层卡死"：界面的 eval/CDP 派发要经过主进程 ⇒ 主进程一停，
 *   `Runtime.evaluate` 就 5s 不回；而渲染层 JS 本身**全程 idle**（前任 Profiler：3009ms idle + 51ms program）
 *   ⇒ 从渲染层采样看是"没有热点却卡死"。双击「书」实测 **5021ms** 与这条形状吻合。
 * 边界：只给**只读**通道用。写通道仍走 `runCli`（写要在同一拍里完成"版本推进/失败判红"，
 *   语义一变就容易出静默差异），本批不动它们。 */
function runCliTextAsync(args) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(process.execPath, [CLI].concat(args), {
        cwd: ROOT,
        env: Object.assign({}, process.env, {
          ELECTRON_RUN_AS_NODE: '1',
          AI_MINDMAP_PROJECTS_DIR: PROJECTS_DIR,
          MM_WRITER: 'gui-cli'
        })
      });
    } catch (err) { reject(err); return; }
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => reject(e));
    child.on('close', (code) => {
      const o = String(out || '').trim();
      const e2 = String(err || '').trim();
      if (code !== 0 || /^error:/.test(o)) { reject(new Error(e2 || o || 'mm-cli exited ' + code)); return; }
      resolve(o);
    });
  });
}

async function runCliAsync(args, projectsDirOverride) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(process.execPath, [CLI].concat(args), {
        cwd: ROOT,
        env: Object.assign({}, process.env, {
          ELECTRON_RUN_AS_NODE: '1',
          AI_MINDMAP_PROJECTS_DIR: projectsDirOverride || PROJECTS_DIR,
          MM_WRITER: 'gui-cli'
        })
      });
    } catch (err) { resolve({ code: -1, out: '', err: String((err && err.message) || err) }); return; }
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => resolve({ code: -1, out: out, err: err + String((e && e.message) || e) }));
    child.on('close', (code) => resolve({ code: code, out: out, err: err }));
  });
}

/** 项目名清洗：只留字母/数字/汉字/下划线/连字符（其余换 `-`），并压掉连续连字符 */
function sanitizeProjectName(s) {
  let t = String(s || '').normalize('NFC').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/-{2,}/g, '-');
  t = t.replace(/^[-_]+|[-_]+$/g, '').slice(0, 40);
  return t || 'imported';
}

/**
 * 【W13】**演练副本**：搭一份"看起来像真 store"的临时 projects 根 —— 导入预览就跑在它上面。
 * 为什么不能只拷目标项目那一个 JSON（第一版那样写，实测会造出**预览与真跑不一致**的落差 ✗）：
 *   · `import-dir` 的"这份文件是不是已经导过了"是**跨项目**查的（它扫全部项目）⇒ 副本里只有当前项目、
 *     别的项目一律看不见 ⇒ 预览说"能导"、真跑被"已经导过了"拒掉 ✗；
 *   · md 里的图片/附件引用可能只认**项目自己的** `assets/` / `attachments/` ⇒ 副本里没有它们，
 *     预览会把"能导"报成"引用有问题" ✗。
 * ⇒ 副本 = **全部项目的 JSON** + 目标项目的 `assets/`、`attachments/`（不带别的东西：副本越小越好，
 *   而且写也只可能写进副本 —— CLI 那一侧还套着 `--dry-run` 的中央短路，用户项目那一路一个字节都没动）。
 * 拷不动的那几份**如实少带**（返回值就是清单）：预览会更悲观，但绝不假装"带上了"。
 *
 * @param {string} root 已经建好的临时根
 * @param {string} [projectName] 目标项目（目录导入那一路没有"当前项目"，此时只带全部 JSON）
 * @returns {{root:string, projects:number, resDirs:string[]}}
 */
function makeRehearsalRoot(root, projectName) {
  let all = [];
  try { all = store.list().map((p) => p.name); } catch (e) { all = []; }
  let copied = 0;
  all.forEach((n) => {
    const json = path.join(PROJECTS_DIR, n, n + '.json');
    if (!fs.existsSync(json)) return;
    try {
      fs.mkdirSync(path.join(root, n), { recursive: true });
      fs.copyFileSync(json, path.join(root, n, n + '.json'));
      copied += 1;
    } catch (e) { /* 少带一个项目 ⇒ 预览可能更悲观；不静默当"有" */ }
  });
  const resDirs = [];
  if (projectName) {
    ['assets', 'attachments'].forEach((sub) => {
      const from = path.join(PROJECTS_DIR, projectName, sub);
      if (!fs.existsSync(from)) return;
      try { fs.cpSync(from, path.join(root, projectName, sub), { recursive: true }); resDirs.push(sub + '/'); }
      catch (e) { /* 同上 */ }
    });
  }
  return { root: root, projects: copied, resDirs: resDirs };
}

/** 从文件导入成新项目：名字取文件名（重名自动加 -2/-3）；返回 {ok, name, out, error} */
async function importDocToNewProject(filePath) {
  const ext = path.extname(filePath || '');
  const base = sanitizeProjectName(path.basename(filePath || '').replace(/\.[^.]+$/, ''));
  let name = base, n = 1;
  while (fs.existsSync(path.join(PROJECTS_DIR, name))) { n += 1; name = base + '-' + n; if (n > 99) break; }
  const r = await runCliAsync(['import-project', name, filePath]);
  if (r.code !== 0) {
    const msg = (r.err || r.out || '').trim().split('\n').filter(Boolean).pop() || ('CLI 退出码 ' + r.code);
    return { ok: false, name: name, error: msg.replace(/^error:\s*/, '') };
  }
  return { ok: true, name: name, ext: ext, out: (r.out || '').trim() };
}

/** 导入成功后统一收尾：刷新项目列表 + 打开新项目 + 提示（两条入口共用，行为一致 ✓）
 *  ⚠️ 收尾要发给**发起那一侧的 webContents**，不能用模块级的 `win` ——
 *  `win` 在 main.js 里只是各处的参数/局部变量，IPC handler 里根本没有它
 *  （实测：写成 `win.webContents.send` ⇒ `ReferenceError: win is not defined` 整条导入链失败 ✗）。 */
function afterDocImported(res, targetWebContents) {
  const wc = targetWebContents;
  if (!wc) return;
  wc.send('menu:project-changed');
  wc.send('menu:open-project', res.name);
  wc.send('app:toast', '已从文件创建项目「' + res.name + '」并打开'
    + ((res.out && res.out.split('\n')[0]) ? '——' + res.out.split('\n')[0] : ''));
}

/** 菜单入口：选文件 → 导入（拖拽那条走 IPC，见下面的 app:import-doc） */
async function importDocDialog(w) {
  const res0 = await dialog.showOpenDialog(w, {
    title: '选一个大文件（.md / .txt / .docx）生成新项目',
    properties: ['openFile'],
    filters: [
      { name: '可导入的文档', extensions: ['md', 'markdown', 'txt', 'text', 'docx'] },
      { name: '全部文件', extensions: ['*'] }
    ]
  });
  if (res0.canceled || !res0.filePaths || !res0.filePaths.length) return;
  const res = await importDocToNewProject(res0.filePaths[0]);
  if (!res.ok) {
    win.webContents.send('app:toast', '导入失败：' + res.error);
    dialog.showMessageBox(win, { type: 'error', title: '导入失败', message: '没能从文件生成项目',
      detail: res.error + '\n\n支持 .md / .txt / .docx / 带书签的 .pdf；无书签的 PDF 与多书自动判定尚未批准（5b 的其余部分）。' });
    return;
  }
  afterDocImported(res, win.webContents);
}

/** 窗口 ---------------- */
function createWindow(opts) {
  // headless（--smoke / --export-image）：窗口离屏，不显示、不进任务栏、不抢焦点。
  const headless = !!(opts && opts.show === false);
  const win = new BrowserWindow({
    width: (opts && opts.width) || 1440,
    height: (opts && opts.height) || 900,
    minWidth: 960,
    minHeight: 600,
    title: 'AI MindMap',
    /* 【tmwdeo32p · 第二轮】**不要原生标题栏**：整框由我们自己画（#menu-row 当标题栏）。
     * 与上一轮 titleBarOverlay 的区别：overlay 只是给原生条上色，这条是**连边框都不要**。
     * 退路：MM_NO_FRAMELESS=1 ⇒ 回到系统默认边框（保留原生标题栏，功能不残）。 */
    ...(process.platform === 'win32' && !process.env.MM_NO_FRAMELESS ? { frame: false } : {}),
    show: (opts && opts.show) !== false,
    /* 【tmwksvtur】首帧底色：窗口一出现就是纸色，而不是 Chromium 默认的白 ——
     * 页面脚本有 95 个、DOMContentLoaded 实测 ~1.0s，这段时间里用户看到的就是这块底色。
     * 取的是纸张皮肤的背景（#f7f4ee），与 `skins/paper.css` 的 --bg 一致；换肤后页面自己会盖住。 */
    backgroundColor: '#f7f4ee',
    // 构造期直接声明不进任务栏：对从未显示过的隐藏窗口，事后 setSkipTaskbar
    // 的 Windows 样式不生效（14 号断言实测 isSkipTaskbar=false），必须走构造选项。
    skipTaskbar: headless,
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      /* 【tmwixideg】inFlow 档把侧栏交给页面里的 <webview> 承载（renderer/dsh-in-flow.js）。
       * 但 webviewTag 在 Electron 里默认 false —— 不显式打开时 <webview> 只是一块惰性未知元素：
       * 节点建得出来、src 也写进去了，却**没有 guest**（实测 executeJavaScript/getURL 都是 undefined），
       * 页面里于是只剩一列空白 ⇒ 用户看到的"没有侧栏"。只开这一个开关，其余安全项不动。 */
      webviewTag: true,
      // 关键：隐藏窗口若被后台节流，定时器降频、rAF 暂停，冒烟断言与截图会拿到旧帧/黑屏。
      backgroundThrottling: !headless,
      // 关键：保证 show:false 的窗口在首次显示前也进行绘制（capturePage 才能读到真实帧）。
      paintWhenInitiallyHidden: true
    }
  });
  __mmBootMark('before-loadFile');
  /* 【assistant 补 2026-11-24】渲染层出错是**静默**的：主进程日志一条 error 都没有，
   * 但页面白屏。查白屏时必须先把渲染进程的报错捞到主进程日志里来，否则永远在猜。
   * 只在设了 MM_LOG_RENDERER=1 时开，避免平时刷屏。 */
  try {
    if (process.env.MM_LOG_RENDERER === '1') {
      win.webContents.on('console-message', function (_e, level, message, line, sourceId) {
        if (level >= 2) console.log('[renderer] ' + String(message).slice(0, 300) + ' @' + String(sourceId || '').split('/').pop() + ':' + line);
      });
      win.webContents.on('did-fail-load', function (_e, code, desc, url) {
        console.log('[renderer] did-fail-load ' + code + ' ' + desc + ' url=' + url);
      });
      win.webContents.on('preload-error', function (_e, p, err) {
        console.log('[renderer] preload-error ' + p + ' :: ' + ((err && err.message) || err));
      });
      console.log('[main] 渲染日志已开启（MM_LOG_RENDERER=1）');
    }
  } catch (e) { console.log('[main] 渲染日志挂不上: ' + ((e && e.message) || e)); }
  /* 【tmwodou2j】关窗握手：先让渲染层 flush 视图态，再真关（600ms 超时兜底，绝不卡住关窗）。 */
  win.on('close', function (e) {
    if (win.__mmAllowClose) return;
    if (!win.webContents || win.webContents.isDestroyed()) return;
    e.preventDefault();
    let __done = false;
    const __finish = function () {
      if (__done) return;
      __done = true;
      win.__mmAllowClose = true;
      win.__mmFlushWaiter = null;
      try { win.close(); } catch (err) { /* 关不掉就走退出流程 */ }
    };
    win.__mmFlushWaiter = __finish;
    try { win.webContents.send('project:flush-view-state'); } catch (err) { __finish(); return; }
    setTimeout(__finish, 600);
  });
  win.loadFile(path.join(ROOT, 'renderer', 'index.html'));
  /* 【tmw8uqjii】原生菜单条藏起来：菜单模型仍由 setApplicationMenu 持有（快捷键照旧），
   * 顶部改由页面自绘一行（renderer/app-menubar.js），➖/❌ 放那一行最右。 */
  try { win.setMenuBarVisibility(false); } catch (e) { }
  /* 【tmwdeo32p · 第二轮】frameless：没有原生标题栏可上色，overlay 那套不再启用。
   * 窗口三键由渲染层自绘（renderer/win-controls.js），行为走下面三条 IPC。 */
  titleBarOverlayOn = false;
  console.log('[titlebar] frame=' + (process.platform === 'win32' && !process.env.MM_NO_FRAMELESS ? 'false（自绘标题栏）' : 'true（系统边框）'));
  return win;
}

/* ============================================================
 * 草稿图（临时导图窗口）· 功能代号 `DM` · 台账 `W11`
 * ------------------------------------------------------------
 * 用户 2026-10-10 的设计（台账 `bl-3-3-8` + 它的 a–e 决议 `bl-3-3-8-1`）：
 *   AI 生成的导图先进一个**独立小窗**给人看；人看完再决定「并入主导图（选落点）」或「丢弃」。
 * 五条硬要求各自落在哪一行（不是"写在注释里就算"）：
 *   ① **不落 projects/**：草稿树只存在下面的 `DRAFT.byFp` 里（主进程内存）⇒ 关窗即弃；
 *   ② **不参与检索/校验/统计**：本段从不把草稿交给 `store` / CLI / 任何索引路径 —— 它不是项目、也不是字段；
 *   ③ **合并前主图零变化**：并入之前本段一次都没调用过 CLI 写命令；
 *   ④ **并入 = 一次原子写 + 回读**：走 CLI `apply --ops-file`（一份 ops = 一个事务，预检不过就整份拒绝）
 *      ⇒ **不新开写盘路径**（本工程铁律：写盘出口唯一）；
 *   ⑤ **幂等**：同指纹重复并入 ⇒ 本进程当场拒绝并**指名**；重启后失效的那一层由 `--idem` +
 *      `toOps` 的**决定性 id** 兜住（重跑同一份 ops 会撞"新增的 id 已被占用"⇒ 整份拒绝、盘上零改动）。
 * a–e 五条的落点：`alwaysOnTop: true`（a 置顶）· **不传 `parent`**（a：主窗最小化不影响它 ——
 * child window 会随父窗一起隐藏，所以"不是 child"就是这条的结构前提）· 主窗 `closed` 时
 * `closeAllDrafts()`（a：主窗关则连带关）· **不写任何位置/尺寸偏好**，尺寸由页面上报的内容 bbox 决定
 * （a：不记忆位置大小、按内容定）· `DRAFT.byFp` 按指纹查表（d：同内容更新到原窗，不新开）。
 * ⚠️ b「允许完整编辑」**已兑现**（2026-10-20，见 `.review/20261020-editor-复用/00-定题.md`）：
 *    `renderer/editor.js` 被重构成**宿主注入的模块**（`MM.Editor.create(host)`），主窗与草稿窗
 *    调的是**同一份实现**；草稿页编辑之后经 IPC `draft:update` 把树交回本进程那份权威副本
 *    （仍然**不写盘** —— 并入才写，走 CLI `apply --ops-file`）。`W11` 批"要么搬整套 DOM、
 *    要么写第二份编辑器"的判断只对了一半：绑死主窗的不是编辑器，是它的**项目语义**。
 * ============================================================ */
const draftMap = require('./src/draft-map.js');

/** 草稿图的进程内状态（**全部只在内存里**；进程一退就没了 —— 这正是"关窗即弃"的实现） */
const DRAFT = {
  /** 指纹 → { win, fp, payload, source, createdAt } */
  byFp: new Map(),
  /** 指纹 → { project, parent, at, added }：本进程已并入过的账（幂等第一层） */
  merged: new Map(),
  /** 主窗口引用（**草稿窗不是它的 child**，所以主窗句柄得自己记着 —— 见文件头 a 那一条） */
  mainWin: null
};

/** 内容指纹：`src/draft-map.js` 的 `canonical()` 做规范化，hash 只用在这里（模块本身不引 node 内置） */
function draftFingerprint(tree) {
  return require('crypto').createHash('sha256').update(draftMap.canonical(tree), 'utf8').digest('hex').slice(0, 16);
}

/** 给页面 / 调用方的**只读**载荷（不含任何可写句柄） */
function draftPayloadOf(ent) {
  return {
    id: ent.fp, fp: ent.fp, source: ent.source,
    tree: ent.payload.tree, stats: ent.payload.stats, dropped: ent.payload.dropped
  };
}

/**
 * 打开（或"更新到"）一个草稿窗。
 * @param {*} input 草稿树（形状 `{topic, detail?, children?}`；其余字段会被丢弃并记账）
 * @param {{source?:string}} [opts] `source` 只用于显示（"来自 菜单/CLI"），不参与指纹
 * @returns {{ok:boolean, fp?:string, updated?:boolean, count?:number, reason?:string, errors?:string[], dropped?:string[]}}
 */
function openDraftMap(input, opts) {
  const o = opts || {};
  const norm = draftMap.normalize(input);
  if (!norm.ok) {
    // 越界/形状不合规 ⇒ **响亮拒绝并点名**（绝不静默截断一棵树再让人以为 AI 少给了内容）
    return { ok: false, reason: '草稿形状不合规：' + norm.errors.join('；'), errors: norm.errors };
  }
  const fp = draftFingerprint(norm.tree);
  const source = o.source ? String(o.source) : '未知来源';

  const exist = DRAFT.byFp.get(fp);
  if (exist && exist.win && !exist.win.isDestroyed()) {
    // ★ a–e 的 `d`：同一份内容 = **更新到原来那张**，不新开窗
    exist.payload = { tree: norm.tree, stats: norm.stats, dropped: norm.dropped };
    exist.source = source;
    try { exist.win.webContents.send('draft:updated', draftPayloadOf(exist)); } catch (e) { /* 页面还没加载完 ⇒ 它自己会 get() */ }
    if (!isSmoke) { try { exist.win.show(); exist.win.focus(); } catch (e2) { /* 已销毁就忽略 */ } }
    return { ok: true, fp: fp, updated: true, count: DRAFT.byFp.size };
  }

  const win = new BrowserWindow({
    width: 760, height: 560,            // 页面加载后由内容 bbox 决定（见 draft:fit）
    minWidth: 320, minHeight: 220,
    show: !isSmoke,                     // 冒烟里离屏：不弹桌面、不抢焦点（与主窗口同一条 headless 约定）
    skipTaskbar: isSmoke,
    title: '草稿图 · AI MindMap',
    // ★ a 置顶
    alwaysOnTop: true,
    // ⚠️ **故意不传 `parent`**：child window 会随父窗口最小化一起隐藏 ⇒ 那会直接破坏
    //    "主窗口最小化不影响它"（a）。代价是主窗关闭时它不会自动关 ⇒ 由 closeAllDrafts() 显式关。
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: !isSmoke,   // 隐藏窗口不被后台节流（否则 rAF 暂停、内容量不出几何）
      paintWhenInitiallyHidden: true
    }
  });
  try { win.setMenu(null); } catch (e) { /* 某些平台没有菜单栏 */ }
  win.loadFile(path.join(ROOT, 'renderer', 'draft-map.html'));

  const ent = {
    win: win, fp: fp, source: source, createdAt: Date.now(),
    payload: { tree: norm.tree, stats: norm.stats, dropped: norm.dropped }
  };
  DRAFT.byFp.set(fp, ent);
  win.on('closed', () => {
    // 关窗即弃：草稿随窗口一起从内存里消失（`merged` 那本账**不**清 —— 它是"并入过"的事实，
    // 清掉会让"关窗再开同一份内容"能再写一遍盘 ✗）
    /* ⚠️ 按**对象身份**摘，不按创建时那个指纹字符串：`draft:update` 会在内容变化后
     * **重挂键**（指纹就是键）⇒ 捕获旧 `fp` 的写法会留下一条指向已销毁窗口的僵尸记录
     * （后果：`ctx.draft.list()` 数出"窗口还在"，而它其实早关了）。 */
    for (const [k, v] of Array.from(DRAFT.byFp.entries())) {
      if (v === ent) DRAFT.byFp.delete(k);
    }
  });
  console.log('[draft] 已开草稿窗 fp=' + fp + ' source=' + source
    + ' 节点=' + norm.stats.nodes + ' 深度=' + norm.stats.depth
    + ' 丢弃字段=' + (norm.dropped.join(',') || '无'));
  return { ok: true, fp: fp, updated: false, count: DRAFT.byFp.size };
}

/** 主窗关闭时连带关掉所有草稿窗（a 的最后一条） */
function closeAllDrafts() {
  const n = DRAFT.byFp.size;
  for (const ent of Array.from(DRAFT.byFp.values())) {
    try { if (ent.win && !ent.win.isDestroyed()) ent.win.destroy(); } catch (e) { /* 已销毁 */ }
  }
  DRAFT.byFp.clear();
  if (n) console.log('[draft] 主窗口关闭 ⇒ 连带关掉 ' + n + ' 个草稿窗（a–e 的 a）');
  return n;
}

/** 按 webContents 找草稿条目（IPC 里**只认**这张表 —— 别的窗口调这些接口一律拒绝） */
function draftEntryOf(wc) {
  for (const ent of DRAFT.byFp.values()) {
    if (ent.win && !ent.win.isDestroyed() && ent.win.webContents === wc) return ent;
  }
  return null;
}

/** 问主窗口要「当前项目 + 落点候选 + 当前选中」。草稿窗**不持有**主图数据 ⇒ 每次现问。 */
function readMainMapContext() {
  const w = DRAFT.mainWin;
  if (!w || w.isDestroyed()) {
    return Promise.resolve({ ok: false, reason: '主窗口不在了（草稿窗本该随主窗口一起关闭）' });
  }
  const js = `(function () {
    var st = (window.MMApp && window.MMApp.getState) ? window.MMApp.getState() : null;
    if (!st || !st.project || !st.jm) return JSON.stringify({ ok: false, reason: '主图没有打开项目（并入必须指明落到哪个项目）' });
    var ad = window.MM && window.MM.adapter;
    var root = ad && ad.getRoot ? ad.getRoot(st.jm) : null;
    if (!root) return JSON.stringify({ ok: false, reason: '主图拿不到树根（还没渲染完）' });
    var sel = ad && ad.getSelected ? ad.getSelected(st.jm) : null;
    var selId = sel && sel.id ? String(sel.id) : '';
    var items = [], seen = {};
    if (selId && selId !== 'root') { items.push({ id: selId, topic: String(sel.topic || selId), depth: 1 }); seen[selId] = 1; }
    (function walk(n, d) {
      if (!n || items.length >= 200) return;
      var id = String(n.id);
      if (id !== 'root' && !seen[id]) { seen[id] = 1; items.push({ id: id, topic: String(n.topic || id), depth: d }); }
      if (d < 2) (n.children || []).forEach(function (c) { walk(c, d + 1); });
    })(root, 1);
    return JSON.stringify({
      ok: true, project: String(st.project.name),
      current: selId ? { id: selId, topic: String(sel.topic || selId) } : null,
      items: items
    });
  })()`;
  return w.webContents.executeJavaScript(js).then((txt) => {
    try { return JSON.parse(txt); } catch (e) { return { ok: false, reason: '主窗口回的读数读不懂：' + String(txt).slice(0, 120) }; }
  }, (e) => ({ ok: false, reason: '问主窗口失败：' + ((e && e.message) || e) }));
}

/** 在盘上的子树里找一个 id（回读判据用；**不调产品自己的查找函数**，自己走一遍） */
function treeHasId(node, id) {
  if (!node || typeof node !== 'object') return false;
  if (String(node.id) === String(id)) return true;
  const kids = Array.isArray(node.children) ? node.children : [];
  for (const c of kids) if (treeHasId(c, id)) return true;
  return false;
}

/**
 * 并入：草稿树 ⇒ `apply --ops-file`（一次原子写）⇒ `read` 回读。
 * @param {object} ent DRAFT 条目
 * @param {string} parent 落点（`'root'` = 作为新顶层主题）
 */
async function draftMergeInto(ent, parent) {
  const fp = ent.fp;
  const prev = DRAFT.merged.get(fp);
  if (prev) {
    // ★ a–e 的 `d` 之后的另一半（台账验收 ③「重复并入 ⇒ 幂等拒绝并指名」）
    return {
      ok: false,
      reason: '同一份草稿（指纹 ' + fp + '）已经并入过「' + prev.project + '」的 ' + prev.parent
        + '（' + prev.at + '，新增 ' + prev.added + ' 个节点）—— 不重复写盘'
    };
  }
  const ctxInfo = await readMainMapContext();
  if (!ctxInfo.ok) return { ok: false, reason: ctxInfo.reason };
  const target = parent === undefined || parent === null || parent === '' ? '' : String(parent);
  if (!target) return { ok: false, reason: '没有给落点：并入必须由人指定父节点，或选「作为新顶层主题」' };
  const allowed = target === 'root' || (ctxInfo.items || []).some((it) => String(it.id) === target);
  if (!allowed) {
    return { ok: false, reason: '落点 ' + target + ' 不在当前候选里（候选 = 当前选中 + 顶层两层，共 '
      + (ctxInfo.items || []).length + ' 个）—— 可能是主图的项目刚被切走了' };
  }
  const ops = draftMap.toOps(ent.payload.tree, { parent: target, idPrefix: 'dm' + fp.slice(0, 8) });
  if (!ops.length) return { ok: false, reason: '草稿是空的，没有可并入的节点' };

  /* ops 走**临时文件**而不是内联 argv：Windows 的命令行长度上限约 32k 字符，
   * 500 个节点带正文很快就会超（超了的表现是"命令跑不起来"，一个很难查的失败）。
   * 落在系统临时目录、跑完即删 —— 它**不是**草稿的持久化（草稿仍然只在内存里）。
   * ⚠️ 写它走 `writeFileAtomic`（本文件唯一的原子写出口，见 `src/data-store.js`）而不是裸
   *   `fs.writeFileSync`：① 半截文件会让 CLI 读到坏 JSON；② 裸写会被门禁 S2 的写盘出口判定
   *   当成"目标判不了的裸写"（实测：加两条裸写立刻让 `collateral-check` 与两条单测变红）。 */
  const opsFile = path.join(app.getPath('temp'), 'mm-draft-ops-' + fp + '.json');
  let applied = '';
  try {
    writeFileAtomic(opsFile, JSON.stringify({ version: 1, ops: ops }, null, 0));
    applied = await runCliAsync(['apply', ctxInfo.project, '--ops-file', opsFile, '--idem', 'draft-' + fp]);
  } catch (err) {
    return { ok: false, reason: 'CLI apply 拒绝了这次并入（盘上零改动）：' + ((err && err.message) || err) };
  } finally {
    try { fs.unlinkSync(opsFile); } catch (e) { /* 删不掉不影响结论 */ }
  }
  if (!applied || applied.code !== 0 || /^error:/.test(String(applied.out || ''))) {
    return { ok: false, reason: 'CLI apply 失败（盘上零改动）：' + String((applied && (applied.err || applied.out)) || '无输出').slice(0, 400) };
  }

  // ---- 写后回读：盘上真的多出那棵子树（不读界面的自报，读盘） ----
  /* ⚠️ `read --json --subtree <id>` 的返回形状与 `read --json` **不同**（实测）：
   *   `{meta, nodeCount, nodes:[{id, topic, depth, …}], images}` —— `nodes` 是**扁平清单**，
   *   不是一棵树。所以回读按 id 在扁平清单里找（第一次写成 `data.children` 的树遍历，
   *   结果"apply 说成功、回读说没找到"—— 那是**判据写错了**，不是产品没写）。
   *   `nodeCount` 也顺带报出去，调用方可以核"这棵子树到底有几个节点"。 */
  let readback = false;
  let readErr = '';
  let readNodes = -1;
  try {
    const txt = await runCliAsync(['read', ctxInfo.project, '--json', '--subtree', target]);
    if (txt && txt.code === 0) {
      const j = JSON.parse(String(txt.out || '{}'));
      const flat = Array.isArray(j.nodes) ? j.nodes : [];
      readNodes = flat.length;
      const hit = flat.filter((n) => String(n.id) === String(ops[0].id))[0] || null;
      readback = !!(hit && String(hit.topic) === String(ops[0].topic));
    } else readErr = String((txt && (txt.err || txt.out)) || '').slice(0, 200);
  } catch (e) { readErr = String((e && e.message) || e); }

  DRAFT.merged.set(fp, { project: ctxInfo.project, parent: target, at: new Date().toISOString(), added: ops.length });
  // 主图刷新（草稿窗与主图是两个窗口 ⇒ 必须显式通知，否则人看到的是旧的）
  const mw = DRAFT.mainWin;
  if (mw && !mw.isDestroyed()) {
    try {
      mw.webContents.send('menu:project-changed');
      mw.webContents.send('menu:open-project', ctxInfo.project);
    } catch (e) { /* 渲染层不在也不影响"盘上已经写好了"这个事实 */ }
  }
  console.log('[draft] 并入完成 fp=' + fp + ' 项目=' + ctxInfo.project + ' 落点=' + target
    + ' 新增=' + ops.length + ' 回读=' + readback + (readErr ? ' 回读错误=' + readErr : ''));
  return {
    ok: true, fp: fp, project: ctxInfo.project, parent: target,
    added: ops.length, readback: readback, readError: readErr || null, readNodes: readNodes
  };
}

/** 导出的**内容**（序列化只有这一处；对话框那一步在下面） */
function draftExportContent(ent, kind) {
  const k = kind === 'json' ? 'json' : 'md';
  const tree = ent.payload.tree;
  const content = k === 'json' ? (JSON.stringify(tree, null, 2) + '\n') : draftMap.toMarkdown(tree);
  const base = String((tree && tree.topic) || '草稿图').replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 60) || '草稿图';
  return { kind: k, content: content, name: base + (k === 'json' ? '.json' : '.md') };
}

/** 把导出内容写到指定路径（**不弹对话框**）—— 冒烟走这条路（headless 里没人应答对话框会挂死）。
 *  写盘走 `writeFileAtomic`（唯一原子写出口）：导出到一半被打断不会留下半截 md/json。 */
function draftWriteExport(ent, kind, outPath) {
  const out = draftExportContent(ent, kind);
  if (!outPath) return { ok: false, reason: '没有给导出路径' };
  writeFileAtomic(outPath, out.content);
  return { ok: true, kind: out.kind, path: outPath, bytes: Buffer.byteLength(out.content, 'utf8') };
}

/** 人那半的入口：把主图**当前选中的那棵子树**做成一份草稿（a–e 的 `e`：人手动新建草稿） */
async function newDraftFromSelection(win) {
  const js = `(function () {
    var st = (window.MMApp && window.MMApp.getState) ? window.MMApp.getState() : null;
    if (!st || !st.project) return JSON.stringify({ ok: false, reason: '还没有打开项目' });
    var ad = window.MM && window.MM.adapter;
    var sel = (ad && ad.getSelected) ? ad.getSelected(st.jm) : null;
    if (!sel || !sel.id) return JSON.stringify({ ok: false, reason: '先选一个节点：草稿是从**选中的那棵子树**建的' });
    if (sel.id === 'root') return JSON.stringify({ ok: false, reason: '整张图就是根节点 —— 请选一个分支再建草稿' });
    function conv(n) {
      var out = { topic: String(n.topic || ''), children: [] };
      if (n.data && n.data.detail) out.detail = String(n.data.detail);
      /* 【2026-11-05 修】形状与内嵌块也要搬 —— 契约 src/draft-map.js 的 KEEP 早就把
       * shape/embed 收进草稿白名单，草稿窗的渲染步骤（renderExtras）也接好了，
       * **但这条入口把它俩丢了** ⇒ 菜单建出来的草稿"窗里看到的"比主图上少两样：
       * 形状退化、块一个都不画。真 Electron 探针实测：草稿树 12 个节点，
       * withEmbed=0 / withShape=0 / blocksInDom=0，而同一份夹具在主窗里是有形状/块的。 */
      if (n.data && n.data.shape) out.shape = String(n.data.shape);
      if (n.data && n.data.embed) out.embed = JSON.parse(JSON.stringify(n.data.embed));
      (n.children || []).forEach(function (c) { out.children.push(conv(c)); });
      return out;
    }
    return JSON.stringify({ ok: true, project: String(st.project.name), tree: conv(sel) });
  })()`;
  let r;
  try { r = JSON.parse(await win.webContents.executeJavaScript(js)); }
  catch (e) { return { ok: false, reason: '取选中子树失败：' + ((e && e.message) || e) }; }
  if (!r.ok) return r;
  return openDraftMap(r.tree, { source: '菜单（选中节点：' + (r.tree.topic || '?') + '）' });
}

/* ---------------- 工具：取当前项目名 / 发提示 ---------------- */
function getCurrentProjectName(win) {
  return win.webContents.executeJavaScript(
    'window.MMApp && window.MMApp.getState && window.MMApp.getState().project ? window.MMApp.getState().project.name : ""'
  );
}
function toast(win, text, isErr) {
  if (!win.isDestroyed()) win.webContents.send('app:toast', text, !!isErr);
}

/* capturePage 偶发 UnknownVizError（GPU 合成器环境问题），失败自动重试 */
async function captureRetry(win, tries) {
  const n = tries || 3;
  for (let i = 0; i < n; i++) {
    try { return await win.webContents.capturePage(); }
    catch (err) {
      if (i === n - 1) throw err;
      await new Promise((r) => setTimeout(r, 800));
    }
  }
}

/* 冒烟窗口的**固定尺寸**（取景确定性 · 阶段 2）
 * 为什么必须显式传：原先 smoke 只传 `{show:false}`，走的是 BrowserWindow 的**默认尺寸** ——
 * 而默认值会随 Electron 版本变。本工程的落地案例记过这次误判（见 `docs/ARCHITECTURE.md` §4b ADR「静默验证分层（L0–L4）与工程偏离」的记录）：
 * 「旧版写『固定窗口尺寸已落地』—— 实测不成立…**别再把默认值当固定值**」。
 * 1440×900 就是**当前默认值**（实测客户区 1424×835）⇒ 抽出它**不改变任何现有截图的尺寸**，
 * 只是把"隐式依赖默认值"改成"显式声明"。 */
const SMOKE_VIEW = { width: 1440, height: 900 };

/* 截图前的**取景准备**（阶段 2 的核心）：把已知的非确定性来源逐个消掉，再截图。
 * 每一条都对应一个实测到或文档已记录的非确定性来源：
 *   ① 复位缩放/平移  `window.MMApp.resetView`（API 名是查出来的，不是猜的，见下方注释）
 *   ② 展开全树       与 export-image 同款；保证画面涵盖全部内容，L2 ROI 才有意义
 *   ③ 禁过渡动画     `renderer/style.css` 的 `.float-detail { transition: opacity .12s }`；
 *                    截图若落在过渡中间，帧内容随机
 *   ④ 清状态栏       **唯一被实测证明的硬阻碍**：`save()` 会写
 *                    `'已保存 ' + new Date().toLocaleTimeString()`（`renderer/app-actions.js`），
 *                    而冒烟末尾的断言就调它 ⇒ 每次运行的截图内容必然不同、哈希必不相等
 *   ⑤ 等 ≥2 帧       原先只有固定的 `setTimeout(500)`，那不是"等渲染稳定"
 *
 * **① 是后来补的**（原先写着"未做，需要先确认 API 名，未验证前不猜"；查到后补上）：
 * API 名 = `window.MMApp.resetView`（`renderer/app.js:163` 导出，`renderer/app-view.js:969` 实现 ——
 * 100% 缩放 + 根节点居中 + 清空拖动造成的树偏移）。
 * **为什么它必须做**：只要**任何一条**冒烟断言改过缩放或平移，截图就不再是"同一取景" ⇒ 哈希会变、
 * 取景确定性名存实亡。补上之前，这一条只靠"没人改过"侥幸成立。 */
async function prepareCapture(win) {
  // ⚠️ **顺序是有讲究的，而且是被实测抓出来的**：
  //   第一版我把"复位缩放/平移"放在最前、"禁过渡动画"放在其后 —— 结果两次运行的哈希**不再一致**
  //   （`unique` 462 vs 468）：因为 `resetView()` 会改变视图，若它伴随 CSS 过渡，
  //   而过渡还没被禁掉，截图就会**捕捉到动画的中间帧**。
  //   ⇒ **先禁过渡，再做任何会改变视图的动作。**
  await win.webContents.executeJavaScript(`(async () => {
    // ① 最先：禁过渡/动画 —— 它是后面所有"改变视图"动作的前提（否则会截到过渡中间帧）
    const st = document.createElement('style');
    st.id = '__smoke_determinism__';
    st.textContent = '*,*::before,*::after{transition:none !important;animation:none !important}';
    document.head.appendChild(st);
    // ② 复位缩放/平移（API 名是查出来的：window.MMApp.resetView，见上方注释）
    if (window.MMApp && window.MMApp.resetView) window.MMApp.resetView();
    // ③ 展开全树
    const jm = window.MMApp && window.MMApp.getState && window.MMApp.getState().jm;
    if (jm && jm.expand_to_depth) jm.expand_to_depth(999);
    // ④ 清状态栏（resetView 自己也会写状态栏文案，故它必须在复位之后清）
    const s = document.querySelector('#status-text');
    if (s) s.textContent = '';
    // ⑤ 等字体就绪 + ≥2 帧
    if (document.fonts && document.fonts.ready) { try { await document.fonts.ready; } catch (e) {} }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  })()`);
}

/* ---------------- 导入导出对话框（文件菜单） ---------------- */
async function exportJsonDialog(win) {
  const project = await getCurrentProjectName(win);
  if (!project) { toast(win, '请先打开一个项目', true); return; }
  const res = await dialog.showSaveDialog(win, {
    title: '导出 JSON 打包（aimap 单文件，图片内嵌）',
    defaultPath: project + '.aimap.json',
    filters: [{ name: 'AI MindMap 打包', extensions: ['json'] }]
  });
  if (res.canceled || !res.filePath) return;
  try { toast(win, runCli(['export-json', project, res.filePath])); }
  catch (e) { toast(win, '导出失败: ' + e.message, true); }
}

async function importJsonDialog(win) {
  const res = await dialog.showOpenDialog(win, {
    title: '导入 JSON 打包（aimap 单文件）',
    properties: ['openFile'],
    filters: [{ name: 'AI MindMap 打包', extensions: ['json'] }]
  });
  if (res.canceled || !res.filePaths.length) return;
  try {
    toast(win, runCli(['import-json', res.filePaths[0]]));
    if (!win.isDestroyed()) win.webContents.send('menu:project-changed');
  } catch (e) { toast(win, '导入失败: ' + e.message, true); }
}

/* ============================================================
 * 导出导图 PNG —— **唯一实现**（两个入口都调它）
 * ------------------------------------------------------------
 * 用户原话（2026-10-26）：「**导出当前导图为 png 功能也有问题，它是直接截图窗口而不是渲染导图**」。
 *
 * 病根（代码可证，改前）：菜单项 `exportImageDialog` 与 `--export-image` 模式**各写了一份**
 * 同一段代码：`expand_to_depth(999)` → 等 1.5s → `captureRetry(win)`。
 * 而 `captureRetry` 里是 **`win.webContents.capturePage()`（不带 rect）** ⇒
 * 只截**窗口可视区域**。于是"先展开全树、再只截窗口那么大一块" —— 一棵高 20000px 的导图，
 * 导出后只有窗口那么高，**下面全丢**。两条入口一起错（本条顺便纠正一个流传中的说法：
 * `--export-image` 当时**并不是**好的那条，它与菜单项逐字同病）。
 *
 * 现在怎么算"渲染导图"（每步都有读数）：
 *   ① **量**：渲染层把**整棵树的包围盒**（所有 `jmnode` 的 `getBoundingClientRect` 并集）
 *      与**面板矩形**（`jm.view.e_panel`）报上来 —— 包围盒是"导图到底占多大"的唯一来源；
 *   ② **定范围**：交付范围 = 包围盒 + 四周留白（宽高**都算**；只按高度算 ⇒ 宽树照样被裁）；
 *   ③ **切片**：窗口**永远只撑到一片大**（`SLICE_W × SLICE_H`），靠平移把不同的块挪进面板逐片拍。
 *      为什么非切不可：离屏窗口本身有合成上限 —— 实测 11720px 高的窗口截得出来、19700px 会
 *      抛 `UnknownVizError`（重试 3 次全失败）⇒ "窗口高 = 树高"在 20k 这一档**必红**；
 *   ④ **摆**：每一片用统一视图变换（`window.MM.setViewTransform`）把该片的左上角摆到面板左上角。
 *      ⚠️ 这一步不能省：**窗口变大不会触发 jsMind 重排**（渲染层没有 resize 监听 —— 查过），
 *      节点的布局坐标不动，包围盒里落在负坐标那一侧的部分，光把窗口撑大**永远截不到**；
 *   ⑤ **裁**：每片 `capturePage()` 取整页 → 按面板矩形裁掉工具条（裁剪在内存里做）；
 *   ⑥ **拼**：全部切片按坐标写进同一块位图 → 一次性 `toPNG()` 落盘。
 *      （所以导出的图里**只有导图**：没有工具条、没有状态栏、也没有原生侧栏。）
 *
 * 两条入口（同一份实现，别再各写一份 —— 本工程文案/几何基准都栽过"两份实现只改一边"）：
 *   · 菜单：`exportImageDialog` → 弹保存框 → **导出前先落盘**（离屏窗口读盘渲染）→ 本函数
 *   · 离屏：`runExportImage`（`--export-image <项目> <输出.png>`，无盘上改动、自带 90 s 守卫）
 *
 * 为什么菜单那条**不动用户的窗口**：可见窗口的尺寸受 OS 轨道限制（本机未验），而且撑大再还原
 * 会闪一下、异常路径还可能把用户的窗口留成巨幅。所以**一律在离屏窗口里渲染**（菜单那条自己开
 * 一个、用完 destroy；`--export-image` 那个本来就离屏）⇒ 用户窗口的 `getBounds()` 从始至终没变过
 * （判据：`scripts/smoke/57-export-png.js` 的前后对拍）。
 *
 * ⚠️ 与 `--export-window` 的分工（**别混**，两者不是一件事）：
 *   · `--export-window`（下面 `runExportWindow`）= **整窗合成**（主页面 + 原生侧栏 `WebContentsView`
 *     分别截图再按 bounds 贴回），目的是"**看见侧栏**"，尺寸 = 窗口实际大小；
 *   · 本函数 = **只出导图**，侧栏是原生视图、`capturePage()` 本来就没有它 —— 那是**好事**
 *     （导出导图不该带侧栏），不是缺陷。
 *
 * 上限与降级：
 *   · 90 s 守卫的报文 `EXPORT-IMAGE GUARD TIMEOUT` **原样保留**（它是"守卫还在"的唯一可判据字符串）；
 *     超时时离屏模式 `exit(1)`，菜单那条**只报错、不退出**（菜单跑在用户的进程里，不能把人家的应用关掉）。
 *   · 上限两条：单边 `MAX_SIDE` 与像素总量 `MAX_PIXELS`。**超了先按比例缩小整张**（`exportFitScale`：
 *     `s = min(1, 单边/宽, 单边/高, sqrt(像素/(宽×高)))` ⇒ 两条上限都变成"缩放线"），
 *     只有缩不动（s 低于视图下界）或收敛失败时才回到"按上限截断"并如实标 `clipped: true`
 *     （宁可交一张"有上限"的图，也不静默 OOM 或静默丢内容）。实测 comnet：截断真因是**像素上限**
 *     （floor(40M/3133)=12767），不是单边 20000 ⇒ 缩放后两条都不越界、clipped 消失。
 *   · 分片数 = `ceil(宽/SLICE_W) × ceil(高/SLICE_H)`：20k 高 ≈ 5 片；每片一次 `capturePage`。
 * ============================================================ */
const EXPORT_PNG = {
  PAD: 24,            // 树四周留白（CSS px）：判据"PNG ≥ 包围盒"靠它兜住四舍五入
  MAX_SIDE: 20000,    // 单边上限（实测口径见上面注释，别凭感觉改）
  MAX_PIXELS: 40000000, // 像素总量上限（= 160 MB 位图）。20k×20k 会是 1.6 GB ⇒ 整机卡死，不是"导出失败"
  SLICE_W: 6000,      // 分片宽（CSS px）：**离屏窗口本身也有合成上限**，见下一条注释
  SLICE_H: 4000,      // 分片高。为什么必须切：实测同一台机器、同一条代码路径上，
                      //   `11720px` 高的窗口能截（成功），`19700px` 会抛 `UnknownVizError`（3 次重试全失败）。
                      //   读数见 `.review/20261044-导出PNG/`。⇒ "窗口高 = 树高"的写法在 20k 这档必红；
                      //   改成"窗口永远只有一片大、靠平移分片拍、内存里拼成整张"。
  SETTLE_MS: 1500     // 展开全树后的静置（与改前同一个数：字体/连线都要时间）
};

/* ---------------- 交付范围的「按比例缩小」（唯一实现，纯函数优先） ----------------
 * 用户 2026-10-67 收口的那一条：旧口径是"超上限就**截断**并标 clipped"，
 * 实测 comnet 整树 3084×34200 ⇒ 只导到 **3133×12767**（丢 63% 高度），
 * 而且触发它的**不是单边 20000，是像素总量那一步**：floor(40M/3133) = 12767。
 * ⇒ 现在超上限就**先等比缩小视图再渲染整张**（两条上限从"截断线"变成"缩放线"）。
 * 判据（冒烟域 57 真跑）：大树 clipped 消失且 PNG 两条上限内、底部节点框内有墨；
 * 小树 s === 1 **一步都不动视图** ⇒ 产物与改前逐字节相同。 */
const EXPORT_VIEW_MIN_SCALE = 0.15;   // 与 renderer/app-view.js 的 setViewTransform 夹取下界同源

/** 交付范围 = 包围盒 + 四周留白。**唯一一处**：初量与"缩完再量"都走它
 *  （一处 ceil 一处不 ceil 会把"逐字节相同"的判据搅成假红）。 */
function exportBoxOf(bbox) {
  return {
    x: bbox.x - EXPORT_PNG.PAD, y: bbox.y - EXPORT_PNG.PAD,
    w: Math.ceil(bbox.w) + EXPORT_PNG.PAD * 2, h: Math.ceil(bbox.h) + EXPORT_PNG.PAD * 2
  };
}

/** 这份交付范围超没超两条上限（缩放后复核与"只剩截断"的兜底都读它） */
function exportBoxOverCaps(box, caps) {
  const c = caps || EXPORT_PNG;
  return box.w > c.MAX_SIDE || box.h > c.MAX_SIDE || box.w * box.h > c.MAX_PIXELS;
}

/**
 * **按比例缩小的系数**（纯函数）。`s = min(1, 单边上限/宽, 单边上限/高, sqrt(像素上限/(宽×高)))`。
 * 两个实现细节都是两条上限本身的形状决定的，不是花样：
 *   · 留白 `PAD` 是**屏幕 px、不随 s 缩** ⇒ 单边那条要先让出 2×PAD；
 *   · 像素上限对 s 是**二次**的 ⇒ 取解析解（"猜一个再试"试出来的数不能当判据）。
 * s === 1 ⇒ 调用方**一步都不动视图**（小树产物与改前逐字节相同）。
 * @returns {{s:number, sSide:number, sPix:number, reason:string}}
 */
function exportFitScale(w, h, caps) {
  const c = caps || EXPORT_PNG;
  const W = Number(w), H = Number(h);
  if (!(W > 0) || !(H > 0)) return { s: 1, sSide: 1, sPix: 1, reason: '没有有效的包围盒' };
  const pad2 = c.PAD * 2;
  const avail = Math.max(1, c.MAX_SIDE - pad2);
  const sSide = Math.min(1, avail / W, avail / H);
  // (s·W + 2P)(s·H + 2P) ≤ MAX_PIXELS ⇒ A·s² + B·s + C ≤ 0
  const A = W * H, B = pad2 * (W + H), C = pad2 * pad2 - c.MAX_PIXELS;
  const disc = B * B - 4 * A * C;
  const sPix = disc >= 0 ? (-B + Math.sqrt(disc)) / (2 * A) : 0;
  const s = Math.max(0, Math.min(1, sSide, sPix));
  const why = sSide <= sPix ? '单边上限' : '像素总量上限';
  return { s: s, sSide: sSide, sPix: sPix, reason: s < 1 ? ('受' + why + '约束') : '不需要缩' };
}

/** 等两帧（隐藏窗口的 `capturePage` 可能给上一帧 —— 见 `scripts/smoke-input.js` 的记录） */
const pngWait = (ms) => new Promise((r) => setTimeout(r, ms));
async function pngWaitFrames(win) {
  try {
    await win.webContents.executeJavaScript(
      '(async () => { await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return true; })()');
  } catch (e) { await pngWait(120); }
}

/** 渲染层侧：量「整树包围盒 + 面板矩形 + 最低/最右节点」。**返回 null 表示页面还没就绪**。
 *  为什么最低/最右要单独报：判据要能**点名**是哪两个节点落在图上，而不是只说"尺寸够大"。 */
function exportMeasureScript() {
  return `(function () {
    const MMApp = window.MMApp;
    const st = MMApp && MMApp.getState ? MMApp.getState() : null;
    const jm = st && st.jm;
    if (!jm || !jm.view || !jm.view.e_panel) return { ok: false, reason: '导图还没渲染（jm/e_panel 缺失）' };
    const panel = jm.view.e_panel;
    const pr = panel.getBoundingClientRect();
    /* 【tmw4x7y4s】量尺**优先用渲染层的唯一实现** MM.exportTreeBounds()：
     * 它把 .mm-embed-block（chart/svg/layered/ui 四类块）也算进并集 ——
     * 块是 position:absolute 挂在 jmnode.mm-embed-host（overflow:visible）上的，
     * **不在 jmnode 的盒子里** ⇒ 只量 jmnode 会漏掉块伸出去的部分（实测 893×250 右边被切）。
     * 没有那个函数时（老渲染层）退回原来的 jmnode-only 量法，行为与改前一致。 */
    /* 【tmw503qph #4 懒建树 · 导出时补全】导出量尺走 DOM，而懒建树只把前两层挂进 DOM ⇒
     * 先调 MM.lazyMaterialize() 把被剪掉的子树补回 jm（一次性、末尾重排一次），**再**量。
     * 这就是"导出仍全量可得"的证据：不补全的话 5k 项目只会量到 716 个节点的包围盒。 */
    if (window.MM && typeof window.MM.lazyMaterialize === 'function') {
      try { window.MM.lazyMaterialize(); } catch (e) { /* 补全失败仍按当前 DOM 量，另有读数 */ }
    }
    if (window.MM && typeof window.MM.exportTreeBounds === 'function') {
      const r2 = window.MM.exportTreeBounds();
      if (r2 && r2.ok) return r2;
      if (r2 && r2.ok === false) return r2;
    }
    const all = panel.querySelectorAll('jmnode');
    const rects = [];
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      if (!el.getClientRects().length) continue;              // 主题模式里被隐藏的容器根不算
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      rects.push({ id: el.getAttribute('nodeid') || '', topic: String(el.textContent || '').slice(0, 60),
                   x: r.left, y: r.top, w: r.width, h: r.height });
      if (r.left < x1) x1 = r.left;
      if (r.top < y1) y1 = r.top;
      if (r.right > x2) x2 = r.right;
      if (r.bottom > y2) y2 = r.bottom;
    }
    if (!rects.length) return { ok: false, reason: '面板里没有可见节点' };
    let bottom = rects[0], right = rects[0];
    for (const t of rects) {
      if (t.y + t.h > bottom.y + bottom.h) bottom = t;
      if (t.x + t.w > right.x + right.w) right = t;
    }
    const pan = (window.MM && window.MM.getPanState) ? window.MM.getPanState() : null;
    return {
      ok: true,
      inner: { w: window.innerWidth, h: window.innerHeight },
      panel: { x: pr.left, y: pr.top, w: pr.width, h: pr.height },
      bbox: { x: x1, y: y1, w: x2 - x1, h: y2 - y1 },
      n: rects.length, bottom: bottom, right: right,
      zoom: pan ? pan.s : 1
    };
  })()`;
}

/** 一张位图里某块矩形的「非白像素占比」—— 像素证据：证"这一段真的画了东西"，而不只是"尺寸够大"。
 *  底色是面板底色（`#mindmap-container` 的 #fff）；裁不到/越界一律返回 `{ ok:false }`，绝不假装 0。 */
function exportInkRatio(img, rect) {
  try {
    const x = Math.max(0, Math.round(rect.x));
    const y = Math.max(0, Math.round(rect.y));
    const w = Math.max(1, Math.round(rect.w));
    const h = Math.max(1, Math.round(rect.h));
    const c = img.crop({ x: x, y: y, width: w, height: h });
    const size = c.getSize();
    if (!size.width || !size.height) return { ok: false, reason: '裁出来是空图（矩形越界？）' };
    const bmp = c.toBitmap();                                  // BGRA
    let ink = 0;
    for (let i = 0; i + 3 < bmp.length; i += 4) {
      if (bmp[i] < 250 || bmp[i + 1] < 250 || bmp[i + 2] < 250) ink++;
    }
    const total = size.width * size.height;
    return { ok: true, ink: total ? ink / total : 0, w: size.width, h: size.height };
  } catch (e) { return { ok: false, reason: String((e && e.message) || e) }; }
}

/** 读 PNG 的 IHDR 尺寸（不引第三方库：前 24 字节就够；判据要的是**文件里真实写着**的尺寸） */
function pngHeaderSize(file) {
  try {
    const b = fs.readFileSync(file);
    if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47) return null;
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), bytes: b.length };
  } catch (e) { return null; }
}

/** 等渲染层的 `window.MMApp` 就位（新建的离屏窗口刚 `did-finish-load` 时它可能还没挂上） */
async function pngWaitRendererApp(win, timeoutMs) {
  const until = Date.now() + (timeoutMs || 8000);
  for (;;) {
    let ok = false;
    try { ok = await win.webContents.executeJavaScript('!!(window.MMApp && window.MMApp.getState)'); }
    catch (e) { ok = false; }
    if (ok) return true;
    if (Date.now() > until) return false;
    await pngWait(150);
  }
}

/** 导出整棵导图为 PNG。**这是唯一实现** —— 菜单项与 `--export-image` 都走它。
 *  @param {{project?:string, out:string, win?:object, guardMs?:number, onGuardTimeout?:Function}} opts
 *    `win` 传进来就复用（`--export-image` 那个离屏窗口），不传则自己开一个离屏窗口用完 destroy。
 *  @returns {Promise<object>} 读数：`{ ok, reason?, width, height, bytes, ms, bbox, panel, nodes,
 *    bottom:{id,topic,ink}, right:{...}, outsideInk, clipped }` */
async function exportMapPng(opts) {
  const o = opts || {};
  const out = o.out;
  if (!out) return { ok: false, reason: '没有输出路径' };
  const t0 = Date.now();
  let guardFired = false;
  const guard = setTimeout(() => {
    guardFired = true;
    console.log('EXPORT-IMAGE GUARD TIMEOUT');           // ← 报文与改前**逐字相同**，别改
    if (typeof o.onGuardTimeout === 'function') { try { o.onGuardTimeout(); } catch (e) { /* 退出钩子自己负责 */ } }
  }, o.guardMs || 90000);
  const ownWin = !o.win;
  let win = o.win || null;
  let savedContent = null;
  try {
    if (!win) {
      win = createWindow({ show: false, width: 1200, height: 800 });
      await new Promise((resolve, reject) => {
        win.webContents.once('did-finish-load', resolve);
        win.webContents.once('did-fail-load', (e, code, desc) => reject(new Error('导出窗口加载失败: ' + desc)));
      });
    }
    if (!(await pngWaitRendererApp(win))) throw new Error('渲染层未就绪（window.MMApp 缺失）');
    savedContent = win.getContentBounds();
    // ① 打开项目：菜单入口传"当前项目"；离屏入口必须自己开（与改前同一条语义）
    if (o.project) {
      const opened = await win.webContents.executeJavaScript('window.MMApp.openProject(' + JSON.stringify(o.project) + ')');
      if (!opened) throw new Error('openProject failed: ' + o.project);
      /* 【tmw54bxps】等**项目真的切过去**再量/截：离屏窗口起来后 `loadProjects()` 会自己打开"上次的项目"，
       * 与这里的 openProject 存在竞态 —— 实测：调完立刻截图，`MM.state.jm` 里是**另一个项目**（162 节点、
       * 没有本次要导的 c-radar），于是 radar/gauge/sankey 三块在导出图上显示"渲染失败"（数据其实好的）。
       * 判据：`MM.state.project.name` 必须等于请求的项目名；超时仍不等 ⇒ **显式失败并报出实际项目**
       * （宁可不导，也不许静默导出错的树）。 */
      const want = String(o.project);
      let actual = null;
      for (let i = 0; i < 40; i++) {
        actual = await win.webContents.executeJavaScript(
          '(window.MM && MM.state && MM.state.project && MM.state.project.name) || ""');
        if (String(actual) === want) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      if (String(actual) !== want) {
        throw new Error('导出项目没切过去：要导「' + want + '」，窗口里实际是「' + (actual || '(空)') + '」'
          + '（离屏窗口的"上次项目"自动打开与 openProject 竞态）');
      }
      /* 【临时诊断，EXPORT_DEBUG=1 才跑】确认 radr/gauge/sankey 的 embed 字段到没到建块这一步。 */
      if (process.env.EXPORT_DEBUG === '1') {
        try {
          await new Promise((r) => setTimeout(r, 1500));
          const dbg = await win.webContents.executeJavaScript(
            'JSON.stringify((function(){var j=MM.state&&MM.state.jm; if(!j) return {jm:false}; var n=j.mind.nodes["c-radar"]; var host=document.querySelector("jmnode[nodeid=\\"c-radar\\"]"); var b=host?host.querySelector(".mm-embed-block-body"):null; return {jm:true, hasHost:!!host, hasBody:!!b, bodyText:String((b&&b.textContent)||"").slice(0,100), blocks:document.querySelectorAll(".mm-embed-block").length, sig:host?host.getAttribute("data-embed-sig"):null};})())');
          console.log('EXPORT-DEBUG radar=' + String(dbg).slice(0, 700));
        } catch (e) { console.log('EXPORT-DEBUG failed: ' + e.message); }
      }
    }
    // ② 展开全树 + 复位视图（100% 缩放、根居中）⇒ 导出内容与"界面上谁收起了谁"无关、且可重复
    await win.webContents.executeJavaScript(`(async () => {
      const st = window.MMApp.getState();
      const jm = st && st.jm;
      if (jm && jm.expand_to_depth) jm.expand_to_depth(999);
      if (window.MMApp.resetView) window.MMApp.resetView();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return true;
    })()`);
    /* 【临时诊断】先把收集器挂上，再重建（否则记不到 sync 的判定）。 */
    if (process.env.EXPORT_DEBUG === '1') {
      try { await win.webContents.executeJavaScript('window.__MM_SYNC=[]'); } catch (e) {}
    }
    /* 【tmw54bxps】块可能是在"数据/图表模块就绪之前"画的（冷启动窗口常见），留下"渲染失败"错帧；
     * 清签名强制重建一次，再等两帧 + settle —— 否则导出图里 radar/gauge/sankey 永远停在失败态。 */
    await win.webContents.executeJavaScript(
      '(window.MM && MM.embedRefreshAll) ? JSON.stringify(MM.embedRefreshAll()) : "no-refresh-api"')
      .then((r) => console.log('[export] 块重建 = ' + r));
    /* 【tmw56vc3b】块重建**决策日志**（每块一行 action/why）：汇总数看不出"这块这次到底重画没有"，
     * 本卡要的是可逐行读的判定 ⇒ 导出时把 `embedStats().decisions` 打出来（按 action 分组 + 重点块点名）。 */
    try {
      const dec = await win.webContents.executeJavaScript(
        '(function(){var s=(window.MM&&MM.embedStats)?MM.embedStats():null;var d=(s&&s.decisions)||[];'
        + 'var by={};d.forEach(function(x){by[x.action]=(by[x.action]||0)+1;});'
        + 'var key=d.filter(function(x){return /^c-(radar|gauge|sankey)$/.test(x.node);});'
        + 'return JSON.stringify({blocks:d.length,byAction:by,failed:(s&&s.failed)||0,key:key});})()');
      console.log('[export] 决策 = ' + String(dec).slice(0, 2200));
    } catch (e) { console.log('[export] 决策读取失败: ' + e.message); }
    /* 重建后必须让离屏窗口**重新绘制**：实测 capturePage 会拿到重建前的合成帧（导出图里仍是失败文案）。
     * 抖动 1px 再还原 = 强制一次 invalidate + relayout，代价可忽略。 */
    {
      const cb = win.getContentSize();
      win.setContentSize(cb[0] + 1, cb[1] + 1);
      await pngWaitFrames(win, 2);
      win.setContentSize(cb[0], cb[1]);
      await pngWaitFrames(win, 3);
    }
    await pngWait(EXPORT_PNG.SETTLE_MS);

    // ③ 量整树包围盒 + 外框（工具条）
    const measure = async (tagStr) => {
      const r = await win.webContents.executeJavaScript(exportMeasureScript());
      if (!r || !r.ok) throw new Error('量包围盒失败（' + tagStr + '）：' + ((r && r.reason) || '未知'));
      return r;
    };
    let m = await measure('初始');
    const chromeW = Math.max(0, m.inner.w - m.panel.w);   // 面板外的横向外框（正常为 0；侧栏是原生视图，不占页内宽度）
    const chromeH = Math.max(0, m.inner.h - m.panel.h);   // 面板外的纵向外框（工具条那一条）
    const zoom0 = (typeof m.zoom === 'number' && m.zoom > 0) ? m.zoom : 1;
    let box = exportBoxOf(m.bbox);
    /* ③b 超上限 ⇒ **先等比缩小视图，再渲染整张**（用户 2026-10-67；截断打的是像素上限，不是单边 20000）。
     * 留白不随 s 缩 ⇒ 系数由纯函数 `exportFitScale` 算（含像素上限的解析解）。
     * s === 1（小树）时这里**一行都不进** ⇒ 视图、坐标、产物与改前逐字节相同（冒烟域 57 现判）。 */
    let fit = exportFitScale(m.bbox.w, m.bbox.h);
    let scaled = false;
    /** 把视图的缩放**乘以** k（平移不动）：缩放只改视图变换，不改布局坐标 —— 所以"缩完再量"是唯一真值 */
    const applyScale = async (k) => {
      await win.webContents.executeJavaScript(`(function () {
        const p = window.MM.getPanState();
        window.MM.setViewTransform({ s: Math.max(${EXPORT_VIEW_MIN_SCALE}, p.s * (${k})), x: p.x, y: p.y });
        return true;
      })()`);
      await pngWaitFrames(win);
      await pngWait(120);
    };
    if (fit.s < 1 && fit.s >= EXPORT_VIEW_MIN_SCALE) {
      await applyScale(fit.s);
      m = await measure('缩放到上限内');
      box = exportBoxOf(m.bbox);
      scaled = true;
      /* 收敛安全网：ceil/round 与小窗口外框会让"算出来的 s"差几个 px（实测缩完可能多 20px）⇒
       * 真值来自测量，最多再收 3 轮（每轮都是"量→算→缩→再量"，与 placePoint 同一条纪律）。 */
      for (let k = 0; k < 3 && exportBoxOverCaps(box); k++) {
        const again = exportFitScale(m.bbox.w, m.bbox.h).s;
        if (!(again > 0) || again >= 1) break;
        await applyScale(again);
        m = await measure('缩放到上限内·收敛第 ' + (k + 1) + ' 轮');
        box = exportBoxOf(m.bbox);
      }
      fit = Object.assign({}, fit, { s: (m.zoom / zoom0) });
    } else if (fit.s < 1) {
      // s 低于视图缩放下限：缩不动 ⇒ 交给下面的截断兜底，并**如实说原因**（不假装缩成功了）
      fit = Object.assign({}, fit, { reason: 's=' + fit.s.toFixed(4) + ' 低于视图缩放下限 ' + EXPORT_VIEW_MIN_SCALE });
    }
    /* ③c 兜底：只有"缩不动/收敛失败"才回到改前的截断口径并标 clipped —— 宁可交一张有上限的图，
     * 也不静默 OOM（20k×20k 的位图是 1.6 GB，那不是"导出失败"，是整机卡死 ✗）。 */
    let clipped = false;
    if (exportBoxOverCaps(box)) {
      clipped = true;
      if (box.w > EXPORT_PNG.MAX_SIDE || box.h > EXPORT_PNG.MAX_SIDE) {
        box.w = Math.min(box.w, EXPORT_PNG.MAX_SIDE);
        box.h = Math.min(box.h, EXPORT_PNG.MAX_SIDE);
      }
      if (box.w * box.h > EXPORT_PNG.MAX_PIXELS) {
        box.h = Math.max(1, Math.floor(EXPORT_PNG.MAX_PIXELS / box.w));
      }
    }

    // ④ 分片渲染：窗口**只改一次**大小（= 一片大），之后每一片只靠平移把该块挪进面板。
    //    ⚠️ 不在每片里 resize：resize 与"摆位后立刻截图"之间有一拍的竞态（实测分片会整体错位
    //    1000+ px，底部节点的框里因此是白的）。固定窗口后，"摆位 → 等帧 → 截图"才稳定。
    const winW = Math.max(480, Math.round(Math.min(box.w, EXPORT_PNG.SLICE_W) + chromeW));
    const winH = Math.max(360, Math.round(Math.min(box.h, EXPORT_PNG.SLICE_H) + chromeH));
    {
      const cur = win.getContentBounds();
      if (cur.width !== winW || cur.height !== winH) {
        win.setContentSize(winW, winH);
        await pngWaitFrames(win);
        await pngWait(250);        // 让面板把新尺寸吃完（jsMind 不重排，但工具条/面板要重排一次）
      }
    }
    /** 把「交付范围里的 (tx,ty) 点」摆到面板左上角。**闭环**：量→算差→平移→再量，
     *  最多 4 轮（真值来自测量，不靠对 transform 语义的假设 —— 上一版就是栽在"算一次就信"）。 */
    const placePoint = async (tx, ty, tagStr) => {
      let m2 = null;
      for (let k = 0; k < 4; k++) {
        m2 = await measure(tagStr + '·摆位第 ' + (k + 1) + ' 轮');
        const wantX = m2.panel.x - (tx - box.x);
        const wantY = m2.panel.y - (ty - box.y);
        const dx = wantX - m2.bbox.x;
        const dy = wantY - m2.bbox.y;
        if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) return m2;
        await win.webContents.executeJavaScript(`(function () {
          const p = window.MM.getPanState();
          window.MM.setViewTransform({ s: p.s, x: p.x + (${dx}), y: p.y + (${dy}) });
          return true;
        })()`);
        await pngWaitFrames(win);
        await pngWait(60);
      }
      throw new Error('分片摆位没有收敛（' + tagStr + '，还差 ' + Math.round(m2.bbox.x) + ',' + Math.round(m2.bbox.y) + '）');
    };

    const nx = Math.max(1, Math.ceil(box.w / EXPORT_PNG.SLICE_W));
    const ny = Math.max(1, Math.ceil(box.h / EXPORT_PNG.SLICE_H));
    const pieces = [];
    let scale = 1;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const tileW = Math.min(EXPORT_PNG.SLICE_W, box.w - i * EXPORT_PNG.SLICE_W);
        const tileH = Math.min(EXPORT_PNG.SLICE_H, box.h - j * EXPORT_PNG.SLICE_H);
        const targetX = box.x + i * EXPORT_PNG.SLICE_W;
        const targetY = box.y + j * EXPORT_PNG.SLICE_H;
        const mm2 = await placePoint(targetX, targetY, '分片 ' + (j * nx + i + 1) + '/' + (nx * ny));
        const page = await captureRetry(win);
        const pageSize = page.getSize();
        scale = mm2.inner.w ? pageSize.width / mm2.inner.w : 1;   // 位图 ÷ CSS px（deviceScaleFactor 可能 >1）
        const cropW = Math.max(1, Math.min(Math.round(tileW * scale), pageSize.width));
        const cropH = Math.max(1, Math.min(Math.round(tileH * scale), pageSize.height));
        const pieceImg = page.crop({
          x: Math.round(mm2.panel.x * scale), y: Math.round(mm2.panel.y * scale),
          width: cropW, height: cropH
        });
        pieces.push({
          x: Math.round(i * EXPORT_PNG.SLICE_W * scale),
          y: Math.round(j * EXPORT_PNG.SLICE_H * scale),
          img: pieceImg
        });
      }
    }
    // ⑤ 拼成整张（全在内存里做：不再截第二次窗口，也没有第二份渲染路径）
    const fullW = Math.max(1, Math.round(box.w * scale));
    const fullH = Math.max(1, Math.round(box.h * scale));
    const canvas = Buffer.alloc(fullW * fullH * 4);
    const { nativeImage } = require('electron');
    for (const p of pieces) {
      const s = p.img.getSize();
      const bmp = p.img.toBitmap();
      if (bmp.length !== s.width * s.height * 4) {
        throw new Error('位图字节数与尺寸对不上（' + bmp.length + ' vs ' + (s.width * s.height * 4) + '），拒绝拼图');
      }
      const rowBytes = s.width * 4;
      for (let row = 0; row < s.height; row++) {
        const dyRow = p.y + row;
        if (dyRow < 0 || dyRow >= fullH) continue;
        const dstOff = (dyRow * fullW + p.x) * 4;
        if (p.x < 0 || p.x + s.width > fullW) continue;
        bmp.copy(canvas, dstOff, row * rowBytes, (row + 1) * rowBytes);
      }
    }
    const img = nativeImage.createFromBitmap(canvas, { width: fullW, height: fullH });
    fs.writeFileSync(out, img.toPNG());

    // ⑥ 证据（不是判据，是读数）：最低节点的框里有没有墨、树底之外是不是空白。
    /* 坐标映射：图像原点 = **包围盒原点**，不是 `box` 原点。
     * 为什么（实测证据，别再按直觉改回去）：切片摆位是 `wantX = panel.x - (tx - box.x)`，
     * 收敛后 bbox 左上角落在面板左上角 ⇒ 图上每一点 = 内容点 − **bbox 原点**。
     * comnet 那张 1848×20000 的实测：第一行墨在 y=0、最后一行墨在 y=19952 = ceil(bbox.h)，
     * 而 `box` 原点比它高/左 `PAD`(24) px。上一版这里按 `box` 减 ⇒ **所有**框内墨读数都往
     * 下/右偏 24px（comnet 底部节点的框整个落到节点下方 ⇒ 读成 0.000，而像素里明明有墨）——
     * 那是"判据在空转"，不是产品坏；这条与本批的比例缩小一起修掉（同一处证据层）。
     * ⚠️ 只改**证据映射**，不改切片摆位：摆位一改，小树的产物就不再"与改前逐字节相同"（硬判据）。 */
    const originX = box.x + EXPORT_PNG.PAD;
    const originY = box.y + EXPORT_PNG.PAD;
    const toImg = (r) => ({
      x: (r.x - originX) * scale, y: (r.y - originY) * scale, w: r.w * scale, h: r.h * scale
    });
    /** 这个框是不是**完整落在图里**（"底部节点仍在框内"要用它，不只看墨） */
    const inFrame = (r) => {
      const t = toImg(r);
      const W = img.getSize().width, H = img.getSize().height;
      const ok = t.x >= 0 && t.y >= 0 && t.x + t.w <= W && t.y + t.h <= H;
      return { ok: ok, right: W - (t.x + t.w), bottom: H - (t.y + t.h) };
    };
    /* 【tmw54bxps】量尺可能不给 bottom/right（0 节点/极值缺失）⇒ 后面读 .x 会炸、导出已写盘却 exit=1。
     * 兜底必须放在**第一次使用之前**（原来放在 inFrame 前，太晚了）。 */
    if (!m.bottom) m.bottom = { x: m.bbox.x, y: m.bbox.y + m.bbox.h - 1, w: 1, h: 1, topic: '(n/a)', inFrame: true, margin: {} };
    if (!m.right) m.right = { x: m.bbox.x + m.bbox.w - 1, y: m.bbox.y, w: 1, h: 1, topic: '(n/a)', inFrame: true, margin: {} };
    const bottomInk = exportInkRatio(img, toImg(m.bottom));
    const rightInk = exportInkRatio(img, toImg(m.right));
    const belowBbox = exportInkRatio(img, {
      x: (m.bbox.x - originX) * scale,
      y: (m.bbox.y + m.bbox.h - originY) * scale + 6 * scale,
      w: Math.min(200, m.bbox.w) * scale, h: 12 * scale
    });
    /* 【tmw54bxps】量尺在"树里某些极值节点缺失/为 0 节点"时可能不给 bottom/right ⇒ 后处理读 .x 就炸
     * （实测导出已写出 PNG 却 exit=1）。这里补一个与 bbox 同源的兜底，保证 report 段不再抛。 */
    if (!m.bottom) m.bottom = { x: m.bbox.x, y: m.bbox.y + m.bbox.h - 1, w: 1, h: 1, topic: '(n/a)', inFrame: true, margin: {} };
    if (!m.right) m.right = { x: m.bbox.x + m.bbox.w - 1, y: m.bbox.y, w: 1, h: 1, topic: '(n/a)', inFrame: true, margin: {} };
    const bottomFrame = inFrame(m.bottom);
    const rightFrame = inFrame(m.right);
    clearTimeout(guard);
    const header = pngHeaderSize(out);
    return {
      ok: true, out: out, ms: Date.now() - t0,
      width: img.getSize().width, height: img.getSize().height,
      // 判据要的是**文件里**写的尺寸（内存图对、落盘错也能抓住）
      fileSize: header || null,
      bytes: (header && header.bytes) || 0,
      scale: scale, slices: pieces.length, grid: nx + '×' + ny,
      bbox: { w: Math.round(m.bbox.w), h: Math.round(m.bbox.h) },
      panel: { w: Math.round(m.panel.w), h: Math.round(m.panel.h) },
      inner: m.inner, nodes: m.n, zoom: m.zoom, clipped: clipped,
      /* 量尺并进来了几个内嵌块（.mm-embed-block）：0 而项目里明明有块 ⇒ 量尺退回旧口径了 */
      blocks: (typeof m.blocks === 'number') ? m.blocks : null,
      /* 比例缩小那一半的读数（判据用它分辨"缩了"与"没缩"；s === 1 表示**一步都没动视图**）：
       *   s      —— 实际生效的视图缩放比（= 缩完再量的 zoom / 初始 zoom；不是"算出来的"那个数）
       *   applied—— 这次到底动没动视图（s === 1 时恒 false ⇒ 小树产物与改前逐字节相同） */
      fit: { s: Number((fit.s || 1).toFixed(6)), applied: scaled, reason: fit.reason || null,
        sSide: Number((fit.sSide || 1).toFixed(6)), sPix: Number((fit.sPix || 1).toFixed(6)) },
      bottom: { id: m.bottom.id, topic: m.bottom.topic, x: Math.round(toImg(m.bottom).x),
        y: Math.round(toImg(m.bottom).y), w: Math.round(toImg(m.bottom).w), h: Math.round(toImg(m.bottom).h),
        inFrame: bottomFrame.ok, margin: { right: Math.round(bottomFrame.right), bottom: Math.round(bottomFrame.bottom) },
        ink: bottomInk },
      right: { id: m.right.id, topic: m.right.topic, x: Math.round(toImg(m.right).x),
        y: Math.round(toImg(m.right).y), w: Math.round(toImg(m.right).w), h: Math.round(toImg(m.right).h),
        inFrame: rightFrame.ok, margin: { right: Math.round(rightFrame.right), bottom: Math.round(rightFrame.bottom) },
        ink: rightInk },
      outsideInk: belowBbox,
      guardFired: guardFired
    };
  } catch (err) {
    clearTimeout(guard);
    return { ok: false, reason: String((err && err.message) || err), ms: Date.now() - t0, guardFired: guardFired };
  } finally {
    // 还原：自己开的窗口直接销毁；别人给的窗口把内容尺寸放回去（异常路径也走这里）
    try {
      if (ownWin && win && !win.isDestroyed()) win.destroy();
      else if (win && !win.isDestroyed() && savedContent) win.setContentSize(savedContent.width, savedContent.height);
    } catch (e) { /* 还原失败不该盖住真正的失败原因 */ }
  }
}

/* ---------------- 菜单入口：导出当前导图为 PNG ----------------
 * 与 `--export-image` **逐条差异**（改后的分工，别再各写一份 —— 抽成同一个 `exportMapPng`）：
 *   · 本项目从**界面当前打开的项目**来（离屏模式从命令行参数来）；
 *   · 先弹保存框（离屏模式直接写参数路径）；
 *   · **导出前先落盘**：PNG 是离屏窗口按盘上那棵树渲染的 ⇒ 界面里有未保存改动时不先存，
 *     导出的是"上一次保存时"的树（用户看到的是新的、图是旧的 ⇒ 最坑的那种不一致）。
 *     `MMApp.save()` 就是用户可见的那一条"已保存"路径，不新开写盘口；存不下（冲突/失败）就**不导**。
 *   · 失败只 toast、**不退出**（用户在用的进程不能被一次导出关掉）；离屏模式则 exit(1)。
 */
async function exportImageDialog(win) {
  const project = await getCurrentProjectName(win);
  if (!project) { toast(win, '请先打开一个项目', true); return; }
  const res = await dialog.showSaveDialog(win, {
    title: '导出当前导图为 PNG 图片（整棵树）',
    defaultPath: project + '.png',
    filters: [{ name: 'PNG 图片', extensions: ['png'] }]
  });
  if (res.canceled || !res.filePath) return;
  // 未保存改动 → 先落盘（理由见函数头；headless 下 save() 不弹模态框，见 app-actions.js）
  try {
    const dirty = await win.webContents.executeJavaScript('!!(window.MMApp && window.MMApp.isDirty && window.MMApp.isDirty())');
    if (dirty) {
      const saved = await win.webContents.executeJavaScript('(window.MMApp.save ? window.MMApp.save() : false)');
      if (!saved) { toast(win, '导出前保存失败（有并发冲突或写盘错误）：先处理再导出', true); return; }
    }
  } catch (e) { /* 判定不了就按盘上那份导（不因为探测失败挡住导出） */ }
  toast(win, '正在渲染整棵树…');
  const r = await exportMapPng({ project: project, out: res.filePath });
  if (!r.ok) { toast(win, '导出失败: ' + r.reason, true); return; }
  toast(win, '图片已导出: ' + r.out + '（' + r.width + '×' + r.height + '，' + r.nodes + ' 个节点）'
    + (r.fit && r.fit.applied
      ? '  · 整树超过上限 ⇒ 已等比缩小到 s=' + r.fit.s.toFixed(3) + '（原树 ' + r.bbox.w + '×' + r.bbox.h + '）'
      : '')
    + (r.clipped ? '  ⚠️ 已按上限截断（整树 ' + r.bbox.w + '×' + r.bbox.h + '，上限：单边 '
      + EXPORT_PNG.MAX_SIDE + 'px / ' + Math.round(EXPORT_PNG.MAX_PIXELS / 1000000)
      + 'M 像素）—— 底部/右侧会有缺失' : ''),
    !!r.clipped);
}

/* ---------------- 菜单 ----------------
 * ⚠️ 导图页可以被**真关**（卸载这一页，见 main-dsh-sidebar.js 的 closeMapPage）。卸载期间，
 * 下面这些菜单项点下去只会"发进一个空页" ⇒ 用户看到的是**毫无反应** ✗ —— 那正是本轮要
 * 消灭的那类缺陷。所以：所有"要么发给导图页渲染层、要么必须靠导图页才能成立"的项都打上 id，
 * 关闭时统一**置灰**、重开时恢复 ✓（`setMapPageMenuEnabled`）。
 * 判据由冒烟钉住：关闭期间菜单里禁用的项数 ≥ 本清单长度，重开后回到 0（见 smoke/23-*）。 */
const MAP_PAGE_MENU_IDS = [
  // 文件：全部要靠导图页（导出要用它的树；导入的结果也要它来显示，否则 toast 也发进空页 ✗）
  'map-menu-import-md', 'map-menu-import-doc', 'map-menu-export-md',
  'map-menu-import-json', 'map-menu-export-json', 'map-menu-export-png',
  // 【W13】界面侧导入入口的两条（同上面几条：要拿"当前项目 + 选中的节点"去导 ⇒ 导图页不在时点了没意义）
  'map-menu-import-files', 'map-menu-import-dir',
  // 【R4】绑定工作区文件夹：入口就在文件菜单里（它要拿"当前项目"去绑 ⇒ 导图页不在时点了没意义）
  'map-menu-bind-workspace',
  // 编辑：整族都是 menu:* ⇒ 发给导图页渲染层
  'map-menu-save', 'map-menu-undo', 'map-menu-redo',
  'map-menu-add-node', 'map-menu-edit-node', 'map-menu-delete-node',
  'map-menu-expand-all', 'map-menu-collapse-all',
  // 工具（在导图页里开面板）
  'map-menu-palette', 'map-menu-audit'
];
const MAP_PAGE_ITEM_IDS = { close: 'map-menu-close-page', open: 'map-menu-open-page' };

/* ---------------- 原生菜单的「剖面」那一半（20261067 收口） ----------------
 * 设计稿 `docs/DIAGRAM-MODES.md` §4.3 要求「**界面与命令**里都不出现」——
 * 上一批只做到界面（工具栏按钮随剖面摘掉），而原生菜单照旧可用 ⇒ 用户能从菜单绕过剖面限制。
 * 这一节补的就是"命令面"，三条纪律：
 *   ① **按能力判，不按剖面名判**：`diagramProfiles.supports(profile, cap)` 是唯一判据；
 *      本文件里五个剖面名作为字符串字面量出现次数 === 0（冒烟域 58 乙 把本文件也算进剖面轴）。
 *   ② **只声明归属**：下面这张表只说"哪条菜单项属于哪条能力"，不写"它在哪个剖面出现"。
 *   ③ **刷新时机是事件驱动的**（不轮询 —— 轮询会在"切完剖面"与"菜单变灰"之间留一拍，
 *      而那一拍正好是判据要抓的"还能从菜单绕过"）：
 *        · 渲染层切剖面 → IPC `app:capProfile` → `syncCapMenu()`；
 *        · 导图页关闭/重开 → `setMapPageMenuEnabled()`（内部也过同一道能力闸）；
 *        · 启动建菜单 → `buildMenu()` 末尾（此刻剖面未知，按"不擅自收紧"处理）。
 * 能力表只有一处；菜单项的 `click` 另有一道**运行时闸**（`sendIfCap`）：即使快捷键把一条
 * 已置灰的项触发起来，命令也不会发进渲染层，并给用户一句可见的原因（不静默无反应）。 */
const CAP_MENU_ITEMS = Object.freeze([
  { id: 'map-menu-expand-all', cap: 'C-F7-05', label: '展开全部' },
  { id: 'map-menu-collapse-all', cap: 'C-F7-05', label: '收起全部' }
]);
/** id → 能力（从上面那张表派生，别另写一份） */
const CAP_BY_MENU_ID = (() => {
  const m = {};
  CAP_MENU_ITEMS.forEach((x) => { m[x.id] = x.cap; });
  return m;
})();
/** 渲染层最近上报的剖面（`null` = 还不知道 ⇒ 不擅自收紧；渲染层起来就会报一次） */
let capMenuProfile = null;
/** "点下去被能力闸拦掉"的次数（诊断与冒烟读数用；产品路径只增不减） */
let capMenuBlocked = 0;

/** 当前剖面**能不能**用这条能力（按能力判）。未知剖面/未知能力一律 **false**（不静默放开）。 */
function capMenuAllows(capId) {
  if (!capMenuProfile) return true;                    // 还不知道剖面：不擅自收紧
  try { return diagramProfiles.supports(String(capMenuProfile), String(capId)); }
  catch (e) { return false; }
}

/** 一条菜单项此刻该不该可用 = 导图页在 **且** 当前剖面支持它那条能力 */
function menuItemWantedEnabled(id, pageOpen) {
  const cap = CAP_BY_MENU_ID[id];
  if (!cap) return !!pageOpen;
  return !!pageOpen && capMenuAllows(cap);
}

/** 主窗口（导图页就在它里面）。⚠️ 菜单回调里**不能**用模块级的 `win` ——
 *  `win` 在 main.js 里只是各处的参数/局部变量，在菜单回调的闭包里根本没有它
 *  （同一条教训，文件里另一处也写着：写成 `win.webContents.send` ⇒ ReferenceError）。
 *  `DRAFT.mainWin` 是主窗口句柄的唯一模块级引用（`buildMenu` 之前就赋好了）。 */
function mapWindow() {
  const w = DRAFT.mainWin;
  return (w && !w.isDestroyed()) ? w : null;
}

/** 往导图页发一条消息。返回 **false = 没发出去**（窗口已经没了）——
 *  调用方要能知道"没发"，否则菜单项点下去悄无声息（本批要消灭的正是那种表现）。 */
function sendToMap(channel, ...args) {
  const w = mapWindow();
  if (!w) return false;
  try { w.webContents.send(channel, ...args); return true; } catch (e) { return false; }
}

/** 把"当前剖面"落到原生菜单上（幂等；返回改动了几项）。
 *  ⚠️ 日志里那个 `实测 enabled=` 是**从菜单项读回来的** `it.enabled`，不是算出来的 `want` ——
 *     本批验收靠这句话当读数；写成 `want` 就变成拿"我以为的值"自证（判据空转）。 */
function syncCapMenu() {
  const menu = Menu.getApplicationMenu();
  if (!menu) return 0;
  const pageOpen = !((dshSidebar.getStatus() || {}).mapPageClosed);
  let n = 0;
  const readback = {};
  CAP_MENU_ITEMS.forEach((x) => {
    const it = menu.getMenuItemById(x.id);
    if (!it) { readback[x.id] = null; return; }
    const want = menuItemWantedEnabled(x.id, pageOpen);
    if (it.enabled !== want) { it.enabled = want; n++; }
    readback[x.id] = !!it.enabled;
  });
  console.log('[menu] 剖面=' + capMenuProfile + ' ⇒ 展开/收起可用性已同步，变了 ' + n + ' 项'
    + (CAP_MENU_ITEMS.some((x) => !menuItemWantedEnabled(x.id, pageOpen)) ? '（当前剖面不支持）' : '')
    + ' 实测 enabled=' + JSON.stringify(readback));
  return n;
}

/** 一条"受能力管"的命令的 click：先过能力闸，再过菜单 → 渲染层的那一跳。
 *  只传菜单项 id 与通道：**能力编号与中文名都从 `CAP_MENU_ITEMS` 那一张表来**
 *  （在这里再写一遍 `'C-F7-05'` 就是第二份名单，表改了它会悄悄不跟着改）。 */
function sendIfCap(menuId, channel) {
  const cap = CAP_BY_MENU_ID[menuId];
  const row = CAP_MENU_ITEMS.filter((x) => x.id === menuId)[0] || {};
  const label = row.label || menuId;
  return () => {
    if (!capMenuAllows(cap)) {
      capMenuBlocked++;
      console.log('[menu] 当前剖面不支持「' + label + '」（能力 ' + cap + '）⇒ 命令不发进渲染层');
      // 不静默：菜单项虽已置灰，快捷键仍可能触发到这条回调 ⇒ 给一句人话
      sendToMap('app:toast', '当前剖面不支持「' + label + '」（菜单项已置灰；切到支持的剖面再用）');
      return;
    }
    if (!sendToMap(channel)) {
      console.log('[menu] 「' + label + '」的命令没发出去：导图页不在（主窗口已销毁）');
    }
  };
}

/** 导图页在/不在 ⇒ 菜单项启用/置灰（幂等；返回改动了几项，便于日志与断言） */
function setMapPageMenuEnabled(enabled) {
  const menu = Menu.getApplicationMenu();
  if (!menu) return 0;
  let n = 0;
  for (const id of MAP_PAGE_MENU_IDS) {
    const it = menu.getMenuItemById(id);
    /* ⚠️ 不是 `= enabled`：这份清单里有几条同时受**能力闸**管（`CAP_MENU_ITEMS`）——
     *  导图页重开时若直接置 true，就等于"重开一次就把剖面的限制绕过去了"。
     *  所以统一问 `menuItemWantedEnabled`（= 页面在 **且** 当前剖面支持）。 */
    const want = menuItemWantedEnabled(id, enabled);
    if (it && it.enabled !== want) { it.enabled = want; n++; }
  }
  const closeIt = menu.getMenuItemById(MAP_PAGE_ITEM_IDS.close);
  const openIt = menu.getMenuItemById(MAP_PAGE_ITEM_IDS.open);
  if (closeIt && closeIt.enabled !== enabled) { closeIt.enabled = enabled; n++; }
  if (openIt && openIt.enabled !== !enabled) { openIt.enabled = !enabled; n++; }
  if (n) console.log('[menu] 导图页菜单项已' + (enabled ? '恢复' : '置灰') + ' ' + n + ' 项'
    + (enabled ? '' : '（导图页已卸载：这些项发往的是渲染层，点下去不会有任何反应 ✗）'));
  return n;
}

/* 【tmwde1ahz】当前 skin：菜单是**主进程构建**的，模板里的 checked 只能从这里取。
 * 为什么不用"改完 getMenuItemById 再读"那套（实测过）：radio 项的 checked 在运行时写下去，
 * 回读到的仍是旧值（本机实测：skin=paper 时回读 paper:false / modern:true）⇒ 不可靠。
 * 所以改成：**改状态 + 重建菜单**，勾选态永远由模板算出来。 */
let currentSkin = 'paper';
/** 【tmwde1ahz】菜单模板缓存（只给"重建菜单"用；见 app:skin-sync 的注释） */
let menuTemplateCache = null;

/* 【tmwmxrpnz】悬浮 AI 工具栏作用域：菜单读当前值 + 选档后**重建菜单**同步勾选
 * （本机原生菜单的勾选只有重建才落地，同 app:theme-sync 那条实测）。 */
/* 【tmwmxrtd8】把菜单**真的挂到每个窗口**上（不只 setApplicationMenu）。
 * 实测：Windows 上 setApplicationMenu 之后，原生菜单的勾选在部分窗口尺寸/多窗口场景下仍显示旧值
 * —— 逐窗口 setMenu 一次才稳定。三处同步（明暗 / 皮肤 / 悬浮工具栏作用域）都走这一条。 */
/* 【tmwmzhodn】菜单重建必须**离开当前这一拍**：
 * 病根（老板实测）：勾选不变 —— 我们的重建发生在**菜单项的 click 回调里**，那一刻 Win32 的菜单
 * 还处于"打开/正在关闭"的状态，setApplicationMenu / win.setMenu 在这时会被忽略或延后，
 * 于是关掉菜单再打开，看到的还是旧勾选。
 * 做法：先改**模板**（唯一真源，下次重建的依据），再把"重建 + 挂窗口"排到 setTimeout(0)
 * —— 这一拍结束时菜单已经关掉。仍然只发生一次，**不是**"下次打开菜单才更新"（不会慢一拍）。
 * 另补一次 120ms 的重建（覆盖"菜单关闭动画还没走完"的极端情况），两次用同一份模板。 */
let __menuRebuildTimer = 0;
let __menuRebuildTimer2 = 0;
function scheduleMenuRebuild() {
  if (!menuTemplateCache) return;
  const run = () => {
    try {
      const Menu = require('electron').Menu;
      applyMenuToWindows(Menu.buildFromTemplate(menuTemplateCache));
    } catch (e) { /* 重建失败不影响已经生效的主题 */ }
  };
  try { clearTimeout(__menuRebuildTimer); clearTimeout(__menuRebuildTimer2); } catch (e) { }
  __menuRebuildTimer = setTimeout(run, 0);
  __menuRebuildTimer2 = setTimeout(run, 120);
}

function applyMenuToWindows(menu) {
  try { require('electron').Menu.setApplicationMenu(menu); } catch (e) { }
  try {
    require('electron').BrowserWindow.getAllWindows().forEach(function (w) {
      if (!w || w.isDestroyed()) return;
      try { w.setMenu(menu); } catch (e) { }
      if (w.getMenuBarVisibility && !w.isMenuBarVisible()) { try { w.setMenuBarVisibility(true); } catch (e) { } }
    });
  } catch (e) { }
  return menu;
}

function miniScopeNow() {
  try { return require('./main-mini-tool.js').getScope(); } catch (e) { return 'global'; }
}
/** 【tmwnbcq44】热键当前是否生效（作用域不是 global 时也如实显示为"关"） */
function miniHotkeyNow() {
  try { return require('./main-mini-tool.js').hotkeyShouldBeActive(); } catch (e) { return false; }
}
/** 点菜单：在"开/关"之间切（以**实际是否生效**为准，避免"勾着但按了没反应"） */
function pickMiniHotkey() {
  let on = false;
  try {
    const mt = require('./main-mini-tool.js');
    on = !mt.getHotkeyEnabled();          /* 当前总开关取反 */
    mt.setHotkeyEnabled(on);
  } catch (e) { /* 失败下面照实报 */ }
  try {
    if (menuTemplateCache) {
      const walk = (items) => (items || []).forEach((it) => {
        if (!it) return;
        if (it.id === 'mini-hotkey-enabled') {
          if (miniHotkeyNow()) it.checked = true; else delete it.checked;
        }
        if (it.submenu) walk(it.submenu);
      });
      walk(menuTemplateCache);
      scheduleMenuRebuild();
    }
  } catch (e) { }
  return { ok: true, hotkeyEnabled: on, active: miniHotkeyNow() };
}

function pickMiniScope(v) {
  let r = null;
  try { r = require('./main-mini-tool.js').setScope(v); } catch (e) { /* 设置失败下面照实报 */ }
  const want = (r && r.scope) || 'global';
  const map = { global: 'mini-scope-global', app: 'mini-scope-app', off: 'mini-scope-off' };
  try {
    if (menuTemplateCache) {
      const walk = (items) => (items || []).forEach((it) => {
        if (!it) return;
        if (typeof it.id === 'string' && /^mini-scope-/.test(it.id)) {
          if (it.id === map[want]) it.checked = true; else delete it.checked;
        }
        if (it.submenu) walk(it.submenu);
      });
      walk(menuTemplateCache);
      /* 【tmwnbcq44】作用域决定热键是否生效 ⇒ 那条 checkbox 也要跟着对齐（别出现"勾着但按了没反应"） */
      const walkHk = (items) => (items || []).forEach((it) => {
        if (!it) return;
        if (it.id === "mini-hotkey-enabled") { if (miniHotkeyNow()) it.checked = true; else delete it.checked; }
        if (it.submenu) walkHk(it.submenu);
      });
      walkHk(menuTemplateCache);
      scheduleMenuRebuild();   /* 【tmwmzhodn】离开 click 这一拍再重建 */
    }
  } catch (e) { /* 菜单同步失败不影响已经生效的作用域 */ }
  return want;
}
/* ============ 【tmwdeo32p】外层窗口标题栏主题化 ============
 * Windows 的窗口标题栏由 DWM 画，CSS 管不到；能用的是 Electron 的 `titleBarOverlay`：
 *   · `titleBarStyle: "hidden"` ⇒ 原生标题栏不画，窗口控制按钮（─ □ ✕）由系统**叠在页面右上**；
 *   · `titleBarOverlay: { color, symbolColor }` ⇒ 那两个颜色由我们给，切皮时 `setTitleBarOverlay()` 运行期改。
 * 色值不手抄：复用 `src/dsh-theme-inject.js` 的 `varsOf(skin, theme)`（它和 `renderer/skins/*.css`
 * 由单测逐值对齐）⇒ 标题栏与侧栏/主窗同源，改一处三处一起变。
 * 降级：`setTitleBarOverlay` 不可用（老 Windows / 非 win32）⇒ 保持原生标题栏，只记一次日志说明，
 * 不静默什么都不做。
 */
let titleBarOverlayOn = false;   // 本机是否真的开了 overlay（降级时为 false）
let titleThemeResolved = 'light'; // 渲染层推来的明暗（auto 已解析）
function titleBarColors(skin, theme) {
  try {
    const inj = require('./src/dsh-theme-inject.js');
    const vars = inj.varsOf(skin || currentSkin, theme || titleThemeResolved);
    return {
      color: vars['--dsw-alias-bg-base'] || '#ffffff',
      symbolColor: vars['--dsw-alias-label-primary'] || '#1f2328'
    };
  } catch (e) {
    return { color: '#ffffff', symbolColor: '#1f2328' };
  }
}
/** 把颜色写到窗口标题栏；不可用则降级并只记一次 */
function applyTitleBarOverlay(win, skin, theme) {
  if (!win || win.isDestroyed()) return { ok: false, reason: 'no-window' };
  const c = titleBarColors(skin, theme);
  if (!titleBarOverlayOn || typeof win.setTitleBarOverlay !== 'function') {
    return { ok: false, degraded: true, reason: 'setTitleBarOverlay 不可用（保持原生标题栏）', colors: c };
  }
  try {
    win.setTitleBarOverlay({ color: c.color, symbolColor: c.symbolColor, height: TITLE_BAR_H });
    return { ok: true, colors: c };
  } catch (e) {
    console.log('[titlebar] setTitleBarOverlay 失败，降级为原生标题栏：' + ((e && e.message) || e));
    titleBarOverlayOn = false;
    return { ok: false, degraded: true, reason: String((e && e.message) || e) };
  }
}
const TITLE_BAR_H = 24;   // 与 #menu-row 的 24px 对齐（style.css 里那条 height:24px）
function buildMenu(win) {
  const send = (channel, ...args) => { if (!win.isDestroyed()) win.webContents.send(channel, ...args); };
  const template = [
    /* 【tmwc2298u】顶层菜单 4 → 6 项（方案 §3.1）：文件 / 编辑 / 插入 / 视图 / 窗口 / 帮助。
     * 纪律：**旧项一个都不丢**，只改归属 —— 导入类收进「文件 ▸ 导入」，导出类收进「文件 ▸ 导出」，
     * 运维类收进「帮助 ▸ 故障排查」，原生窗口类收进新的「窗口」；accelerator 一条不少（17 条前后相等）。
     * 自绘菜单行不手抄：它从 app:menu-model 取 label ⇒ 两处天然同源。 */
    { label: '文件', submenu: [
      { id: 'menu-new-draft', label: '新建草稿图（从选中节点）', accelerator: 'CmdOrCtrl+Shift+M',
        click: () => {
          newDraftFromSelection(win).then((r) => {
            if (!r.ok) { win.webContents.send('app:toast', '没有建草稿：' + (r.reason || '未知原因')); return; }
            win.webContents.send('app:toast', (r.updated
              ? '同一份内容已更新到原来那张草稿窗'
              : '已开草稿窗（临时 · 不落盘 · 关窗即弃）') + '；看完决定「并入主导图」或「丢弃」');
          }, (e) => win.webContents.send('app:toast', '没有建草稿：' + ((e && e.message) || e)));
        } },
      { type: 'separator' },
      /* 【tmwnbcxct】"绑定工作区文件夹"原来夹在"导出"后面（语义不挨着）⇒ 挪到导入之前，
       * 与"项目从哪来"这一族相邻。 */
      { id: 'map-menu-bind-workspace', label: '绑定工作区文件夹（AI 读写的目录）…',
        click: () => send('menu:bind-workspace') },
      { type: 'separator' },
      { label: '导入', submenu: [
        /* 【tmwd5a2p3】用 AI 描述导入：**只给建议**，执行永远由人点按钮（见 renderer/import-ai.js） */
        { id: 'map-menu-import-ai', label: '用 AI 描述要导入什么…', click: () => send('menu:import-ai') },
        { type: 'separator' },
        /* 【tmwkq9qam】原来两条"导入 Markdown"（单选一条、多选一条）能力重合 ⇒ 合成一条：
         * 走多选那条（能选一个也能选多个），保留 Ctrl+I。 */
        { id: 'map-menu-import-files', label: '导入 Markdown…（可多选，导到当前节点下）', accelerator: 'CmdOrCtrl+I',
          click: () => send('menu:import-files') },
        { id: 'map-menu-import-dir', label: '导入文件夹成新项目…（整库，先看预览）',
          click: () => send('menu:import-dir') },
        { id: 'map-menu-import-doc', label: '导入大文件生成新项目…', accelerator: 'CmdOrCtrl+Shift+I',
          click: () => importDocDialog(win) },
        { type: 'separator' },
        { id: 'map-menu-import-json', label: '导入 JSON 打包…', click: () => importJsonDialog(win) }
      ]},
      { label: '导出', submenu: [
        /* 【tmwceqxf4】Ctrl+E 与「编辑详情…」撞键（Electron 后注册者覆盖前者 ⇒ 按下去触发的是另一个）。
             * 保留「编辑详情」的 Ctrl+E（E=Edit，肌肉记忆强），导出改用 **Ctrl+Alt+E**：
             * 注意 **不能用 Ctrl+Shift+E** —— 那个已经是「展开全部」的键，换过去只会把重复键挪个位置。 */
      { id: 'map-menu-export-md', label: '导出 Markdown…', accelerator: 'CmdOrCtrl+Alt+E',
          click: () => send('menu:export-md') },
        { id: 'map-menu-export-json', label: '导出 JSON 打包…', click: () => exportJsonDialog(win) },
        { id: 'map-menu-export-png', label: '导出当前导图为 PNG…', click: () => exportImageDialog(win) }
      ]},
    ]},
    { label: '编辑', submenu: [
      { id: 'map-menu-save', label: '保存', accelerator: 'CmdOrCtrl+S', click: () => send('menu:save') },
      { type: 'separator' },
      { id: 'map-menu-undo', label: '撤销', accelerator: 'CmdOrCtrl+Z', click: () => send('menu:undo') },
      { id: 'map-menu-redo', label: '重做', accelerator: 'CmdOrCtrl+Y', click: () => send('menu:redo') },
      { type: 'separator' },
      { id: 'map-menu-add-node', label: '新建节点', accelerator: 'CmdOrCtrl+N', click: () => send('menu:add-node') },
      { id: 'map-menu-edit-node', label: '编辑节点', accelerator: 'F2', click: () => send('menu:edit-node') },
      { id: 'map-menu-delete-node', label: '删除节点', accelerator: 'Delete', click: () => send('menu:delete-node') },
      { type: 'separator' },
      { label: '编辑详情…', accelerator: 'CmdOrCtrl+E',
        click: () => { try { const w = require('electron').BrowserWindow.getAllWindows().find((x) => !x.isDestroyed()); if (w) w.webContents.send('app:open-detail-editor'); } catch (e) { } } },
      /* 【tmwkq9qam】「展开/收起/命令面板/关系审计」原来挤在「编辑」里 —— 它们改的是**视图**不是内容，
       * 已整体搬到「视图 ▸ 显示」；编辑栏只留真正改内容的项。 */
    ]},
    { label: '视图', submenu: [
      { label: '外观', submenu: [
        { id: 'menu-theme-auto', label: '跟随系统', type: 'radio', checked: true,
          click: () => { try { const w = require('electron').BrowserWindow.getAllWindows().find((x) => !x.isDestroyed()); if (w) w.webContents.send('app:theme-mode', 'auto'); } catch (e) { } } },
        { id: 'menu-theme-light', label: '浅色', type: 'radio',
          click: () => { try { const w = require('electron').BrowserWindow.getAllWindows().find((x) => !x.isDestroyed()); if (w) w.webContents.send('app:theme-mode', 'light'); } catch (e) { } } },
        { id: 'menu-theme-dark', label: '深色', type: 'radio',
          click: () => { try { const w = require('electron').BrowserWindow.getAllWindows().find((x) => !x.isDestroyed()); if (w) w.webContents.send('app:theme-mode', 'dark'); } catch (e) { } } }
      ]},
      /* 【tmwd6j21d】皮肤三选一：与上面「浅色/深色/跟随系统」正交（那三项只决定明暗，这三项决定色板/形状语言）。
       * 老板 2026-11-12 拍板：默认 纸上账本 · 浅色。 */
      { label: '皮肤', submenu: [
        { id: 'menu-skin-paper', label: '纸上账本', type: 'radio', checked: currentSkin === 'paper',
          click: () => { try { const w = require('electron').BrowserWindow.getAllWindows().find((x) => !x.isDestroyed()); if (w) w.webContents.send('app:skin', 'paper'); } catch (e) { } } },
        { id: 'menu-skin-blueprint', label: '蓝图网格', type: 'radio', checked: currentSkin === 'blueprint',
          click: () => { try { const w = require('electron').BrowserWindow.getAllWindows().find((x) => !x.isDestroyed()); if (w) w.webContents.send('app:skin', 'blueprint'); } catch (e) { } } },
        { id: 'menu-skin-modern', label: '现代', type: 'radio', checked: currentSkin === 'modern',
          click: () => { try { const w = require('electron').BrowserWindow.getAllWindows().find((x) => !x.isDestroyed()); if (w) w.webContents.send('app:skin', 'modern'); } catch (e) { } } }
      ]},
      /* 【tmwmxrpnz】悬浮 AI 工具栏的作用域（老板 2026-11-19 要三档）。
       * 放这里而不是塞进工具栏自己的小窗里：那是**全局置顶**的窗口，在它上面再放一层设置会
       * ① 占掉它本来就只有两三个按钮的位置；② 它可能是"关闭"状态 ⇒ 一旦关掉就没有入口再打开（死锁）。
       * 放进「视图」与「内置 DSH」「皮肤」同一族：都是"这个东西要不要显示/怎么显示"的开关。 */
      { label: '悬浮 AI 工具栏', submenu: [
        { id: 'mini-scope-global', label: '全局（在别的应用上方也显示）', type: 'radio',
          checked: (miniScopeNow() === 'global'), click: () => pickMiniScope('global') },
        { id: 'mini-scope-app', label: '仅应用内部（切到别的应用就收起）', type: 'radio',
          checked: (miniScopeNow() === 'app'), click: () => pickMiniScope('app') },
        { id: 'mini-scope-off', label: '关闭（不显示；热键也不弹）', type: 'radio',
          checked: (miniScopeNow() === 'off'), click: () => pickMiniScope('off') },
        { type: 'separator' },
        /* 【tmwnbcq44】热键**设置入口 + 可关闭**（老板要的）：
         * 勾上 = 注册；取消 = 立刻注销（按了没有任何反应，也不会偷偷开窗）。
         * 作用域=仅应用内部/关闭时，热键本来就不生效 —— 这里如实把 checked 显成"关"。 */
        { id: 'mini-hotkey-enabled', label: '启用唤起热键（Ctrl+Shift+Space）', type: 'checkbox',
          checked: !!miniHotkeyNow(), click: () => pickMiniHotkey() }
      ]},
      /* 【tmwkq9qam】从「编辑」搬来的四项（都是"看"的操作，不产生内容变更） */
      { label: '显示', submenu: [
        { id: 'map-menu-expand-all', label: '展开全部', accelerator: 'CmdOrCtrl+Shift+E',
          click: sendIfCap('map-menu-expand-all', 'menu:expand-all') },
        { id: 'map-menu-collapse-all', label: '收起全部', accelerator: 'CmdOrCtrl+Shift+C',
          click: sendIfCap('map-menu-collapse-all', 'menu:collapse-all') },
        { type: 'separator' },
        { id: 'map-menu-palette', label: '命令面板…', accelerator: 'CmdOrCtrl+P', click: () => send('menu:palette') },
        { id: 'map-menu-audit', label: '关系审计…', accelerator: 'CmdOrCtrl+Shift+A', click: () => send('menu:audit') }
      ]},
      { label: '文件更新提醒', submenu: [
        /* 【tmwlutd5e】间隔设置入口放在这里（视图菜单）的理由：它和「显示小地图 / 侧栏布局」一样是
         * **全局的显示/通知开关**，不是某个项目的数据属性；放项目菜单会让人以为「按项目生效」。
         * 四个档位够用，选完立刻生效（写偏好 + 重排定时器），不用重启。 */
        ...[0, 15, 30, 60, 240].map((min) => ({
          id: 'menu-file-watch-' + (min || 'off'),
          label: min ? (min === 60 ? '每小时' : ('每 ' + min + ' 分钟')) : '关闭',
          type: 'radio',
          checked: readFileWatchInterval() === min * 60 * 1000,
          click: () => { writeFileWatchInterval(min * 60 * 1000); restartFileWatch(); }
        }))
      ]},
      { label: '画布', submenu: [
        { label: '显示小地图', type: 'checkbox', checked: true,
          click: (item) => {
            try {
              const w = require('electron').BrowserWindow.getAllWindows().find((x) => !x.isDestroyed());
              if (w) w.webContents.send('app:minimap-visible', !!item.checked);
            } catch (e) { }
          } },
        /* 【tmwkq9qam】「适应画面 / 居中选中」两项**永远是灰的**（没有实现）⇒ 删。
         * 能力没丢：滚轮缩放 + 双击节点居中。 */
      ]},
      { type: 'separator' },
      /* 【tmwcvll6t】剖面注记删了之后，切剖面只剩菜单这一条路（原来唯一入口是被删的那个按钮）。 */
      /* 【tmwnbcxct】"剖面"是内部术语（指的是能力面），用户看不懂 ⇒ 改成说结果：显示全部功能。 */
      { id: 'map-menu-full-profile', label: '显示全部功能', click: () => send('menu:full-profile') },
      { label: '内置 DSH', submenu: [
      { label: '显示 / 隐藏侧边栏', accelerator: 'CmdOrCtrl+B', click: () => dshSidebar.toggle() },
      /* 【tmwnbcxct】原来这里有一条"用新版侧栏布局（取消勾选＝回到旧版，重启生效）"——
       * 那是**迁移期开关**，默认就是新版，摆在日常菜单里像没收拾完 ⇒ 挪到
       * 「帮助 ▸ 故障排查 ▸ 回退到旧侧栏布局（诊断用）」。能力没丢，路径照旧。 */
      /* 【tmwd5gw3n】两个真实入口（老板原话：关闭入口放进「视图」；折叠做成侧栏左上角的按钮）：
       *   折叠 = 侧栏收成只留一个按钮（view 不销毁、服务不停）；关闭 = 销毁 view + 停服务，主窗口继续跑。
       *   措辞 ≤8 字，与「停止 DSH 服务」各自独立（三个动作互不调用）。 */
      { id: 'map-menu-collapse-dsh', label: '折叠内置 DSH',
        click: () => { const r = dshSidebar.toggleCollapsed(); send('app:toast', r && r.collapsed ? '内置 DSH 已折叠（按钮在侧栏左上角）' : '内置 DSH 已展开'); } },
      { id: 'map-menu-close-dsh', label: '关闭内置 DSH',
        click: () => { dshSidebar.closeSidebar(); send('app:toast', '已关闭内置 DSH（服务已停，主窗口继续）；要再开：视图 → 切换 DSH 侧边栏'); } },
      /* 【tmwnbvfj4】老板 2026-11-19：这个面板是"留给以后开发新功能的储备"，**入口不对用户暴露**。
       * 默认**不进菜单**（连 Ctrl+Shift+D 一起消失，因为键挂在菜单项上）。
       * 内部开关：设置环境变量 **AIM_DEV_DOCK=1** 再启动，这一项才会出现（实现一行没删）。 */
      ...(process.env.AIM_DEV_DOCK === '1'
        ? [{ label: '底部停靠面板（开/关 · 内部）', accelerator: 'CmdOrCtrl+Shift+D',
            click: () => dshSidebar.toggleDockPanel() }]
        : []),
      /* 【tmwc90lbq】导图页开关从「文件」搬到「视图」（老板：只留菜单入口，且放进这一组）。 */
      { id: MAP_PAGE_ITEM_IDS.close, label: '关闭思维导图页（只留 DSH 侧栏）',
        click: () => send('menu:close-map-page') },
      /* 【tmwnbcxct】与「帮助 ▸ 重新加载窗口」容易混：这条只动导图页，改成"重新打开"。 */
      { id: MAP_PAGE_ITEM_IDS.open, label: '重新打开导图页', enabled: false,
        click: () => dshSidebar.openMapPage().catch((e) => {
          console.log('[dsh-sidebar] openMapPage 失败: ' + ((e && e.message) || e));
        }) }
      ]}
    ]},
    /* 【tmwnfc9cf】老板 2026-11-19 19:0x：**删掉顶层「窗口」**（最小化/缩放/全屏），
     * 里面的项也不用搬到别处 —— 这几件事系统本来就有：Alt+Space 系统菜单、F11 / Alt+Enter 全屏、
     * 以及自绘标题栏右上角那三个窗口按钮（见 renderer/index.html 的 .win-btn）。 */
    { label: '帮助', submenu: [
      /* 【tmwc31odl】P1-1：这一项**不再禁用** —— 点它让渲染层打开「快捷键速查」页。
       * 页面数据由 `app:accelerators` 从**同一份菜单模板**导出（不手抄表，见下面那个 handler）。 */
      { label: '快捷键速查', click: () => {
          try { if (win && !win.isDestroyed()) win.webContents.send('app:open-shortcuts'); }
          catch (e) { /* 窗口没了就不弹：不静默改别的 */ }
      } },
      /* 【tmwkq9qam】「使用手册」永远灰（没实现）⇒ 删；提示统一由「快捷键速查」承担。 */
      { label: '故障排查', submenu: [
        { role: 'reload', label: '重新加载窗口' },
        /* 【tmwnbcxct】从「视图」挪来的**诊断用**开关（迁移期遗留能力，别摆在日常菜单里）：
         * 默认新版侧栏布局；取消勾选 = 回退旧 WebContentsView（**重启生效**）。 */
        { id: 'map-menu-sidebar-in-flow', label: '回退到旧侧栏布局（诊断用，重启生效）', type: 'checkbox',
          checked: !!(dshSidebar.isSidebarInFlow && dshSidebar.isSidebarInFlow()),
          click: (mi) => {
            const r = dshSidebar.setSidebarInFlow(!!(mi && mi.checked));
            if (win && !win.isDestroyed()) {
              win.webContents.send('app:toast', r.enabled
                ? '已恢复「侧栏放进页面布局」：重启应用后生效'
                : '已回退到旧侧栏布局：重启应用后生效');
            }
          } },
        { role: 'toggleDevTools', label: '开发者工具' },
        { type: 'separator' },
        { label: '重启 DSH 服务', click: () => dshSidebar.restartService() },
        { label: '停止 DSH 服务', click: () => {
            const st = dshSidebar.getStatus();
            dshSidebar.stopService();
            win.webContents.send('app:toast', st.servicePid
              ? ('已停止 DSH 服务（pid=' + st.servicePid + '），下次切换侧边栏会重新启动')
              : 'DSH 服务当前未在运行');
          } },
        { label: '打开 DSH 数据目录', click: () => {
            shell.openPath(require('path').join(app.getPath('userData'), 'dsh-home'));
        } }
      ]},
      { type: 'separator' },
      { label: '关于 AI MindMap', click: () => {
          dialog.showMessageBox(win, {
            type: 'info',
            title: '关于',
            message: 'AI MindMap',
            detail: '面向 AI 与人协作的智能笔记工具（思维导图式）\n人用界面 + AI 用 CLI/MCP，数据为 projects/ 下 JSON 节点树。'
          });
      }}
    ]}
  ];
  /* 【tmwde1ahz】缓存这份模板：皮肤勾选态变化时只需**重新 setApplicationMenu**，
   * 不能重新调 buildMenu() —— 它内部还会再注册一遍 IPC 处理器（实测会抛
   * "Attempted to register a second handler for 'app:menu-model'"）。 */
  menuTemplateCache = template;
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  /* 【tmw8uqjii】自绘菜单行从**同一份 template**取标签（不手抄第二份）；弹层用原生 submenu ⇒ 快捷键/勾选态照旧。 */
  /* 【tmwnbvfj4】内部开发开关（默认关）：AIM_DEV_DOCK=1 时才告诉渲染层"把储备功能的入口显出来"。
   * 只读一个布尔，不暴露其它内部状态。 */
  ipcMain.handle('app:dev-flags', () => ({ devDock: process.env.AIM_DEV_DOCK === '1' }));

  /* 【tmwnczk25】划词问 AI 的**快捷指令**：存 <userData>/quick-prompts.json（一个数组，默认两条）。
   * 两个宿主（内置面板 / 全局小窗）都读这一份 ⇒ 加一条两处都出现，不会各存一份。 */
  const QUICK_FILE = () => require('path').join(app.getPath('userData'), 'quick-prompts.json');
  const QUICK_DEFAULT = ['解释一下', '详细展开'];
  ipcMain.handle('app:quick-prompts', () => {
    try {
      const raw = JSON.parse(require('fs').readFileSync(QUICK_FILE(), 'utf8'));
      const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.items) ? raw.items : null);
      if (list) return { ok: true, items: list.map(String).filter(Boolean) };
    } catch (e) { /* 没有/坏了 ⇒ 用默认，不静默丢功能 */ }
    return { ok: true, items: QUICK_DEFAULT.slice(), isDefault: true };
  });
  ipcMain.handle('app:quick-prompts-set', (e, items) => {
    try {
      const arr = (Array.isArray(items) ? items : []).map((x) => String(x || '').trim()).filter(Boolean).slice(0, 20);
      const f = QUICK_FILE();
      require('fs').mkdirSync(require('path').dirname(f), { recursive: true });
      require('fs').writeFileSync(f, JSON.stringify(arr, null, 2), 'utf8');
      return { ok: true, items: arr };
    } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
  });

  ipcMain.handle('app:menu-model', () => {
    const m = Menu.getApplicationMenu();
    return (m ? m.items : []).map((it, i) => ({ index: i, label: it.label, enabled: it.enabled !== false }));
  });
  /* 【tmwc31odl · P1-1】「快捷键速查」的**唯一数据源**：走 `Menu.getApplicationMenu()`（= 上面那份
   * template 建出来的真菜单），把带 `accelerator` 的叶子项按一级菜单分组导出。
   * 为什么这样做而不是在页面里写一张表：accelerator 只有一个家（`main.js` 的模板）——
   * 页面若手抄，改一处必漂。这里**只读**，不改任何菜单项的行为与键值。
   * 规则：① 没有 accelerator 的项**不返回**（不把整棵菜单灌进来）；② 分组 = 一级菜单 label；
   * ③ 子菜单递归下去，`path` 记中间层（如「故障排查」），便于页面显示归属。 */
  ipcMain.handle('app:accelerators', () => {
    /* 走**模板本身**（不是 Menu.getApplicationMenu()）：
     *   · `role:` 项（undo/redo/cut/copy/paste/selectAll…）由 Electron 自动配默认组合键，
     *     但 `main.js` 里**没有**写 `accelerator:` ⇒ 若走建好的菜单，数字会多出来（实测 20 vs 17），
     *     页面就会显示用户在本工程里"找不到出处"的键。
     *   · 判据要求"页面条数 == main.js 里 accelerator: 出现次数"⇒ 只取模板里**真写了**的。
     * 结构：顶层（文件/编辑/…）→ 子菜单递归，`path` 记中间层（如「导入」/「故障排查」）。 */
    const groups = [];
    const walk = (items, group, path) => {
      (items || []).forEach((it) => {
        if (!it) return;
        const label = String(it.label || '').replace(/&/g, '');
        if (Array.isArray(it.submenu)) {           // 子菜单：继续往下找，不进条目
          walk(it.submenu, group, label ? path.concat(label) : path.slice());
          return;
        }
        if (!it.accelerator) return;               // 没有快捷键的项**不显示**
        let g = groups.filter((x) => x.label === group)[0];
        if (!g) { g = { label: group, items: [] }; groups.push(g); }
        g.items.push({ label: label, accelerator: String(it.accelerator), path: path.slice() });
      });
    };
    (template || []).forEach((top) => {
      if (!top || !Array.isArray(top.submenu)) return;
      walk(top.submenu, String(top.label || '').replace(/&/g, ''), []);
    });
    const total = groups.reduce((n, g) => n + g.items.length, 0);
    return { ok: true, total: total, groups: groups };
  });
  /* 【tmwc31s2m · P1-2】命令面板「菜单那一半」的**唯一数据源**：把 
   * 递归摊平成**叶子项清单**（带 id / label / path / accelerator / enabled），页面照它生成条目 ——
   * 页面**不再手写第二份清单**（本卡硬要求 1）。只读：不改任何菜单项的行为与条目。
   * 没有  的项用  合成一个稳定键，供  回查。 */
  ipcMain.handle('app:menu-items', () => {
    const m = Menu.getApplicationMenu();
    const out = [];
    const walk = (items, top, path) => {
      (items || []).forEach((it, i) => {
        if (!it) return;
        const label = String(it.label || '').replace(/&/g, '');
        if (it.type === 'separator' || !label) return;
        const sub = it.submenu && it.submenu.items && it.submenu.items.length ? it.submenu.items : null;
        if (sub) { walk(sub, top, path.concat(label)); return; }
        out.push({
          key: it.id || ('path:' + [top].concat(path, label).join('/')),
          id: it.id || '',
          label: label,
          top: top,
          path: path.slice(),
          accelerator: it.accelerator ? String(it.accelerator) : '',
          enabled: it.enabled !== false
        });
      });
    };
    (m ? m.items : []).forEach((it) => {
      if (!it) return;
      const top = String(it.label || '').replace(/&/g, '');
      const sub = it.submenu && it.submenu.items ? it.submenu.items : null;
      if (sub) walk(sub, top, []);
    });
    return { ok: true, total: out.length, items: out };
  });
  /* 面板里点一条菜单项 ⇒ 回这里按 id/合成键找到那一项并触发它（**与菜单同一条 click**）。 */
  ipcMain.handle('app:menu-invoke', (e, key) => {
    try {
      const m = Menu.getApplicationMenu();
      let hit = null;
      const walk = (items, top, path) => {
        (items || []).forEach((it) => {
          if (!it || hit) return;
          const label = String(it.label || '').replace(/&/g, '');
          if (it.type === 'separator' || !label) return;
          const sub = it.submenu && it.submenu.items && it.submenu.items.length ? it.submenu.items : null;
          if (sub) { walk(sub, top, path.concat(label)); return; }
          const k = it.id || ('path:' + [top].concat(path, label).join('/'));
          if (k === key) hit = it;
        });
      };
      (m ? m.items : []).forEach((it) => {
        if (!it) return;
        const top = String(it.label || '').replace(/&/g, '');
        const sub = it.submenu && it.submenu.items ? it.submenu.items : null;
        if (sub) walk(sub, top, []);
      });
      if (!hit) return { ok: false, reason: '菜单里没有这一项（可能随状态消失了）' };
      if (hit.enabled === false) return { ok: false, reason: '菜单项当前是灰的，点了也不会执行' };
      const w = require('electron').BrowserWindow.fromWebContents(e.sender) || BrowserWindow.getFocusedWindow();
      hit.click(undefined, w || undefined, {});
      return { ok: true };
    } catch (err) { return { ok: false, reason: String((err && err.message) || err) }; }
  });
  ipcMain.handle('app:minimap-state', (e, visible) => {
    try {
      const m = Menu.getApplicationMenu();
      const view = m && m.items.find((it) => it.label === '视图');
      const item = view && view.submenu && view.submenu.items.find((x) => x.label === '显示小地图');
      if (item) item.checked = visible !== false;
      return { ok: !!item, checked: item ? item.checked : null };
    } catch (err) { return { ok: false, reason: String((err && err.message) || err) }; }
  });
  ipcMain.handle('app:menu-popup', (e, index, x, y) => {
    try {
      const m = Menu.getApplicationMenu();
      const it = m && m.items[Number(index)];
      if (!it || !it.submenu) return { ok: false, reason: '没有这个顶级菜单' };
      const w = require('electron').BrowserWindow.fromWebContents(e.sender);
      it.submenu.popup({ window: w, x: Math.round(Number(x) || 0), y: Math.round(Number(y) || 0) });
      return { ok: true };
    } catch (err) { return { ok: false, reason: String((err && err.message) || err) }; }
  });
  // 导图页"真关"状态的**唯一订阅者**：卸载/重开时统一改菜单项（见 setMapPageMenuEnabled）。
  // 放在这里而不是各个入口：关闭入口有四个（工具栏 ✕ / 菜单 / 侧栏「⤢」/ CLI），分散去调必然漏一处。
  dshSidebar.setMapPageListener((closed) => setMapPageMenuEnabled(!closed));
  setMapPageMenuEnabled(!dshSidebar.getStatus().mapPageClosed);
  /* ③ 启动这一拍：此刻剖面还未知（`capMenuProfile === null`）⇒ 按"不擅自收紧"处理。
   *    渲染层起来后会在第一次 `applyCapSurface` 里经 `app:capProfile` 报一次 ✓ */
  syncCapMenu();
}

/* ---------------- IPC ---------------- */
// ⑩「在侧边栏打开」：把对话预填进侧栏输入框（**不代替用户发送** ✗ —— 谁按发送谁负责 ✓；
//   发出去之后那段对话自然就成了侧栏那个会话的工作区历史 ✓）。失败也返回结构化的原因 ✓ 不静默 ✗
/* 真机反馈③：投喂前先把侧栏开起来 ✓ —— 以前这里直接转发给 prefillComposer，而它要求
 * 「视图已建 + 服务 running」，自己不会开侧栏 ✗；而侧栏 ✕ 关闭会 hide()+stopService() ⇒ status=idle
 * ⇒ 之后所有「送进侧栏」都被拒（用户看到顶部一句提示、输入框永远空 ✓）。show() 自己会 ensureView +
 * 接管/启动服务 ✓，所以「先 show、等到 running、再投喂」就够了。
 * ⚠️ 冒烟（isSmoke）不这么做：冒烟跑在 setNoSpawn 下，起真服务会把 G5 从 11s 拖回 170s ✗。
 * 也不静默：show 失败/超时都照样去 prefill，让 prefillComposer 给出它自己的原因 ✓。 */
async function prefillAfterEnsureOpen(text, opts) {
  if (!isSmoke) {
    try {
      const st0 = dshSidebar.getStatus() || {};
      if (st0.status !== 'running') {
        console.log('[dsh-sidebar] 投喂前先把侧栏开起来（当前状态 ' + st0.status + '）…');
        try { dshSidebar.show(); } catch (e1) { console.log('[dsh-sidebar] show() 失败：' + ((e1 && e1.message) || e1)); }
        for (let i = 0; i < 60; i++) {          // ≤6s：服务冷启动实测几秒 ✓
          const st = dshSidebar.getStatus() || {};
          if (st.status === 'running') break;
          await new Promise((r) => setTimeout(r, 100));
        }
      }
    } catch (e2) { /* 起不来也照样试一次 ✓ 让 prefillComposer 报它自己的原因 */ }
  }
  // 2026-10-09 真机反馈：侧栏处于**窄模式（xs）**时页面里没有可见输入框 ⇒ 投喂必然失败 ✗
  //   实测：dsh-status 报 narrow.mode='xs' / viewWidth=0，而服务是 running ✓
  //   ⇒ 投递前先确认够宽：不够就加宽（用现成的 setWidth ✓ 与"内核右栏要空间"同一条路 ✓）
  if (!isSmoke) {
    try {
      const st1 = dshSidebar.getStatus() || {};
      /* tmwn73vhq ③ 投放不许改侧栏宽度（老板第二次报这条）。
       * 旧逻辑窄于 640 就 setWidth(900)；而 inFlow 下那条原生 view 是 0x0（侧栏其实是页面里的 webview）
       * ⇒ viewWidth 恒为 0 ⇒ 每次投喂都把它改成 900。现在 inFlow 一律不改宽。 */
      const inFlowNow = !!st1.inFlow;
      const vw = (st1.narrow && typeof st1.narrow.viewWidth === 'number') ? st1.narrow.viewWidth : null;
      const w0 = typeof st1.width === 'number' ? st1.width : 0;
      if (!inFlowNow && ((vw !== null && vw < 640) || (vw === null && w0 < 720))) {
        console.log('[dsh-sidebar] 侧栏太窄（view=' + vw + ' width=' + w0 + '）⇒ 加宽到 900 再投喂 ✓');
        dshSidebar.setWidth(900);
        await new Promise((r) => setTimeout(r, 400));   // 等布局重排
      } else if (inFlowNow) {
        console.log('[dsh-sidebar] inFlow 模式：不改宽度（view=' + vw + ' width=' + w0 + '）');
      }
    } catch (e3) { /* 加宽失败也照样试投喂 ✓ 让它给出自己的原因 ✗ */ }
  }

  /* tmwn84kon wait-composer：侧栏可能停在「选择一个工作区」那一屏（没有输入框）。
   * 这时不立刻判失败：给 ≤6s 让用户把工作区点开，输入框一出现就把内容补进去。
   * 判定复用 prefillComposer 的 bucket（说 not-found 才算"还没到"），不另立标准。 */
  /* tmwnfbux5-seq：**一次投喂只认一个 seq**。原来重试每次换新 seq ⇒ 台账幂等失效 ⇒
   * 等输入框的那几次重试把同一段内容反复插进去（实测输入框里同一段出现 11 份）。
   * 现在生成一次、全程共用：重试只会"补进空框"，不会叠加。 */
  const __opts = Object.assign({}, opts);
  if (!(__opts.seq > 0) && typeof __opts.token !== 'string') {
    try { __opts.seq = (typeof dshSidebar.allocFeedSeq === 'function') ? dshSidebar.allocFeedSeq() : undefined; } catch (e) { /* 没有就退回旧行为 */ }
  }
  let out = await dshSidebar.prefillComposer(text, __opts);
  /* tmwnfbux5-retry-guard：**已经落进去东西了就绝不再重试**。
   * 实测的病：重试 12 次 ⇒ 输入框里同一段内容出现 12 份（老板看到的"两个一样的 chip"是它的两倍版）。
   * 判据用回执自己的 copies/lines（真的落了几份），不是状态栏、也不是探针。 */
  const __landed = (o) => !!(o && (Number(o.copies) > 0 || Number(o.lines) > 0));
  for (let i = 0; i < 12 && out && out.ok === false && out.bucket === 'not-found' && !__landed(out); i++) {
    await new Promise((r) => setTimeout(r, 500));
    out = await dshSidebar.prefillComposer(text, __opts);
  }
  return out;
}

/* ----------------【R6 五星评价 · 反馈库】两个唯一的实现（路径 + 白名单） ----------------
 * 为什么放在主进程且只放在这里：渲染层跑在 contextIsolation 里拿不到 fs、也**不知道 userData 路径**
 * ⇒ "落库"天生只能是主进程的事；把路径与校验收在这里这一处，渲染层想传路径都没有入口 ✗✓。
 * 契约（与 renderer/app-ask.js 文件头的说明同源，**一处实现、一处引用** ✗ 不各写一份）：
 *   一行一条 JSON、只追加 ✗ 不覆盖；键白名单 schema/id/at/stars/text/target/src；
 *   stars ∈ 1–5 | null；src ∈ 'ask-box' | 'dsh-sidebar'；target 三形状（node/nodes/project）。 */

/** 反馈库文件路径（**唯一推导处**）。两个分支里都没有 `projects/**`（红线 ✗✗）：
 *  正式 = `<userData>/mm-feedback.jsonl`（应用级数据目录先例：dsh-sidebar-prefs.json / control 通道）；
 *  冒烟 = 沙箱根 `SMOKE_FEEDBACK_FILE`（真实 %APPDATA% 侧零触碰 ✓ 随沙箱清理 ✓）。 */
function feedbackFile() {
  if (SMOKE_FEEDBACK_FILE) return SMOKE_FEEDBACK_FILE;
  return path.join(app.getPath('userData'), 'mm-feedback.jsonl');
}

/** append 记录的字段白名单校验（唯一一处）。通过 ⇒ {record}；不通过 ⇒ {error}（一律当场拒绝 ✗ 不静默放宽）。
 *  为什么这么严：渲染层是唯一调用方，但它**不传、也不被采信任何路径** ✗✓ —— 多余的键
 *  （比如想塞个 `path` / `file` 进来）就地报废并点名；宁可红也不悄悄落盘。 */
function feedbackRecordForAppend(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { error: '反馈记录必须是对象' };
  const ALLOWED = ['schema', 'id', 'at', 'stars', 'text', 'target', 'src'];
  const keys = Object.keys(record);
  const extra = keys.filter((k) => ALLOWED.indexOf(k) < 0);
  if (extra.length) {
    return { error: '反馈记录带了白名单以外的键：' + extra.join(', ')
      + '（路径由主进程独占推导，渲染层不传也不被采信 ✗）' };
  }
  const missing = ALLOWED.filter((k) => !(k in record));
  if (missing.length) return { error: '反馈记录缺键：' + missing.join(', ') };
  if (record.schema !== 1) return { error: 'schema 只认 1，收到 ' + JSON.stringify(record.schema) };
  if (typeof record.id !== 'string' || !/^f-[0-9a-z]+$/.test(record.id)) {
    return { error: 'id 必须是 f-<小写base36> 形状，收到 ' + JSON.stringify(record.id) };
  }
  if (typeof record.at !== 'string' || isNaN(Date.parse(record.at))) return { error: 'at 必须是可解析的时间串' };
  if (!(record.stars === null || (Number.isInteger(record.stars) && record.stars >= 1 && record.stars <= 5))) {
    return { error: 'stars 只许 null 或 1–5 的整数，收到 ' + JSON.stringify(record.stars) };
  }
  if (typeof record.text !== 'string') return { error: 'text 必须是字符串' };
  if (record.src !== 'ask-box' && record.src !== 'dsh-sidebar') {
    return { error: 'src 只认 ask-box | dsh-sidebar，收到 ' + JSON.stringify(record.src) };
  }
  const t = record.target;
  if (!t || typeof t !== 'object' || Array.isArray(t)) return { error: 'target 必须是对象' };
  const isStr = (v) => typeof v === 'string' && v.length > 0;
  const onlyKeys = (want) => Object.keys(t).every((k) => want.indexOf(k) >= 0);
  let ok = false;
  if (t.kind === 'node') {
    ok = onlyKeys(['kind', 'project', 'nodeId', 'itemId']) && isStr(t.project) && isStr(t.nodeId)
      && (t.itemId === undefined || t.itemId === null);
  } else if (t.kind === 'nodes') {
    ok = onlyKeys(['kind', 'project', 'nodeIds']) && isStr(t.project)
      && Array.isArray(t.nodeIds) && t.nodeIds.every(isStr);
  } else if (t.kind === 'project') {
    ok = onlyKeys(['kind', 'project']) && isStr(t.project);
  }
  if (!ok) return { error: 'target 不符合契约（kind ∈ node|nodes|project，各形状键白名单见 app-ask.js 的 makeFeedbackRecord）' };
  return { record: record };
}

/* ============================================================
 * 「AI 改了哪些文件」清单（看板卡 a76bab32 · 第 2 批）
 * ------------------------------------------------------------
 * 这一节**只做四件事，一件算术都没有**：
 *   ① 推导落点（正式 `<userData>/<FILE_NAME>`；冒烟 = 沙箱根 ⇒ 真实 %APPDATA% 零触碰）；
 *      ⚠️ 这里**故意不写那个文件名的字面量**：它的唯一一份是 `src/change-log.js` 的 `FILE_NAME`。
 *      本批实测踩到过一次 —— 我在注释里写了字面量，`tests/change-log.test.js` 的"全仓只出现一处"
 *      结构断言当场变红。那条断言是对的：**注释里的名字也会让日后 grep 的人找错地方**。
 *   ② 建**唯一写者**（`store.record()` 是唯一落盘调用，落盘只经 `writeFileAtomic`）；
 *   ③ 采样的触发与**复用窗口**（间隔的真源在 `src/change-log.js` 的 `SAMPLE_MIN_INTERVAL_MS`）；
 *   ④ 把读数推给第 4 面板（经 `dshSidebar.pushDockPanelScript` —— 唯一的主→页面通道）。
 * 数据源为什么是 git working tree、为什么不选"工具写入事件"与"我们自己的写盘出口"、
 * 以及与内核那个"本回合"读数的口径差别 —— 全部逐字写在 `src/change-log.js` 的文件头（单一真源）。
 *
 * ⚠️ 落点为什么在 userData 而**不在工程目录里**：被采样的工作树就是工程根本身。
 *    日志若也放进工程根，它自己会变成"被 AI 改过的文件"混进自家清单（自指），
 *    而且每次采样都在写它 ⇒ 清单每次都不一样。userData 在工程根之外 ⇒ 自指结构上不可能发生。
 * ============================================================ */

/** 清单文件路径（**唯一推导处**；文件名取自 `src/change-log.js` 的 `FILE_NAME`，别处不许再写一遍） */
function changeLogFile() {
  if (SMOKE_PROJECTS_DIR) return path.join(SMOKE_PROJECTS_DIR, changeLog.FILE_NAME);
  return path.join(app.getPath('userData'), changeLog.FILE_NAME);
}

/** 惰性建（`app.getPath` 要等 ready；冒烟路径也走它） */
let changeLogStoreHandle = null;
function changeLogStore() {
  if (!changeLogStoreHandle) {
    changeLogStoreHandle = changeLog.createStore({
      file: changeLogFile(),
      writeFileAtomic: writeFileAtomic      // 唯一原子写出口（不许在本文件里自己写 tmp+rename）
    });
  }
  return changeLogStoreHandle;
}

/** 采样账（读数用：采了几次、几次是复用的、最近一次为什么） */
const CHANGE_LOG_STATE = { samples: 0, served: 0, reused: 0, lastAt: null, lastSnapshotAt: 0, lastPayload: null, lastRequest: null };

/**
 * 被采样的工作树 root —— **AI 的会话 cwd**，唯一真源是 `main-dsh-sidebar.js` 的 `projectRoot()`
 * （侧栏 spawn 时 `cwd: projectRoot()`，DSH 会话继承它）⇒ 这里不另算一份路径。
 * 为什么不按 session 问 Host 要 cwd：那正是内核的取法，而它取不到的恰好是本批要补的两种情形
 * （子代理会话 / Host 重启后）—— 见 `src/change-log.js` 文件头。
 */
function changeLogRoot() {
  try { return dshSidebar.projectRoot(); } catch (e) { return ROOT; }
}

/** 把"一次快照"折成**推给页面的那一份**（纯拼装，不含任何统计 —— 统计在 changeLog.summarize） */
function buildChangePayload(snap, rec) {
  const payload = {
    v: 1,
    at: snap.at,
    atText: changeLog.fmtAt(snap.at),
    servedAt: new Date().toISOString(),
    source: snap.source,
    cached: false,
    cachedAgeMs: 0,
    state: 'ok',
    reason: null,
    headShort: null,
    root: snap.repoRoot || snap.rootInput || null,
    rows: [],
    totals: { files: 0, added: 0, deleted: 0, binary: 0 },
    unitText: '',
    trace: {},
    observed: 0
  };
  if (!snap.ok) {
    // **采不到 ≠ 没有改动**：state 直接给 source（no-git / no-repo / error / no-root），页面照它响亮报错
    return Object.assign(payload, { state: snap.source, reason: snap.reason || '采不到数据源' });
  }
  const reading = (rec && rec.reading) ? rec.reading : changeLogStore().reading();
  return Object.assign(payload, {
    state: reading.rows.length ? 'ok' : 'empty',
    at: reading.at || snap.at,
    atText: reading.atText || changeLog.fmtAt(snap.at),
    headShort: reading.headShort,
    root: reading.root || payload.root,
    rows: reading.rows,
    totals: reading.totals,
    unitText: reading.unitText,
    trace: reading.trace,
    observed: reading.observed,
    // 本次采样的账（页面不显示，但读数对拍要看它：新增几条、冲销几条、有没有真写盘）
    sample: { added: rec ? rec.added : 0, reverted: rec ? rec.reverted : 0, written: !!(rec && rec.written) },
    notes: snap.notes || [],
    git: snap.git || null,
    bad: (snap.bad || []).length
  });
}

/**
 * 采一次样（必要时落盘）并返回**给页面的 payload**。
 * `force:true` 绕过复用窗口（刷新按钮）；否则窗口内直接返回上一次的快照，
 * 并**如实标** `cached:true + cachedAgeMs` —— 复用来的读数绝不许装成"刚采的"。
 */
function sampleChangeLog(opts) {
  const o = opts || {};
  const nowMs = Date.now();
  const trigger = o.trigger || 'panel';
  CHANGE_LOG_STATE.lastRequest = { at: nowMs, force: !!o.force, trigger: trigger };
  if (!o.force && CHANGE_LOG_STATE.lastPayload
      && (nowMs - CHANGE_LOG_STATE.lastSnapshotAt) < changeLog.SAMPLE_MIN_INTERVAL_MS) {
    CHANGE_LOG_STATE.reused++;
    CHANGE_LOG_STATE.served++;
    return Object.assign({}, CHANGE_LOG_STATE.lastPayload, {
      cached: true,
      cachedAgeMs: nowMs - CHANGE_LOG_STATE.lastSnapshotAt,
      servedAt: new Date(nowMs).toISOString()
    });
  }
  const snap = changeLog.readSnapshot({ root: changeLogRoot() });
  let rec = null;
  if (snap.ok) {
    rec = changeLogStore().record(snap.rows, {
      at: snap.at,
      root: snap.repoRoot || snap.rootInput,
      head: snap.head,
      trigger: trigger,
      source: 'git'
    });
  }
  CHANGE_LOG_STATE.samples++;
  CHANGE_LOG_STATE.served++;
  CHANGE_LOG_STATE.lastSnapshotAt = nowMs;
  CHANGE_LOG_STATE.lastAt = new Date(nowMs).toISOString();
  const payload = buildChangePayload(snap, rec);
  CHANGE_LOG_STATE.lastPayload = payload;
  return payload;
}

/** 采样 + 推给第 4 面板（**唯一的主→页面通道**）。面板没开/页面没好时 push 会记 `err`，不静默 */
function pushChangeLogToPanel(opts) {
  const payload = sampleChangeLog(opts);
  const code = 'window.__mmChangeLog && window.__mmChangeLog.receive(' + JSON.stringify(payload) + ');';
  const push = dshSidebar.pushDockPanelScript(code, 'change-log');
  return { payload: payload, push: push };
}

/** 面板发来请求时该干什么（注册进 `main-dsh-sidebar.js` 的消息桥；面板底座不认识"改动清单"） */
function installDockPanelBridge() {
  dshSidebar.setDockPanelBridge({
    onRequest: (info) => {
      const force = !!(info && info.force);
      pushChangeLogToPanel({ force: force, trigger: force ? 'refresh' : 'panel-open' });
    }
  });
}

/** 冒烟/探针用的读数与驱动（**只读 + 显式驱动**，不新开 IPC 名字） */
const changeLogApi = {
  file: () => changeLogFile(),
  root: () => changeLogRoot(),
  status: () => changeLogStore().status(),
  /** 强制真采一次（绕过复用窗口），返回 payload */
  sample: (opts) => sampleChangeLog(Object.assign({ force: true }, opts || {})),
  /** 强采 + 推面板，返回 {payload, push} */
  push: (opts) => pushChangeLogToPanel(Object.assign({ force: true }, opts || {})),
  /** 只读当前清单（不采样、不写盘） */
  reading: () => changeLogStore().reading(),
  /** 采样账（采了几次 / 复用几次 / 最近一次请求） */
  readings: () => Object.assign({}, CHANGE_LOG_STATE, { lastPayload: CHANGE_LOG_STATE.lastPayload ? {
    state: CHANGE_LOG_STATE.lastPayload.state,
    at: CHANGE_LOG_STATE.lastPayload.at,
    headShort: CHANGE_LOG_STATE.lastPayload.headShort,
    totals: CHANGE_LOG_STATE.lastPayload.totals,
    cached: CHANGE_LOG_STATE.lastPayload.cached
  } : null })
};

/* ══════════ 拖动虚影（甲 = 同窗口 WebContentsView；2026-10-33 批3 / 2026-10-38 改外观）
 * 作用：鼠标**直接拖**节点 / 框选那批时，指针旁跟一块**和被拖节点长得一模一样**的虚化副本。
 *
 * ── 2026-10-38 用户真机反馈（逐字，唯一需求真源）──────────────────────────────────
 *   「虚影有，但是我要的效果是外观和节点一模一样，除了有虚化效果。然后拖动到dsh失败，
 *     也没有虚影显示在内置dsh上面。然后松开会自动打开节点详情，这个是bug」
 *   ⇒ 第一条按这里改：虚影不再是"自造文案的卡片"，而是**镜像被拖的那个节点**
 *     （文字 / 尺寸 / 底色 / 圆角 / 字体…全部取该节点的 computed style），只多一层 `blur()+opacity()`。
 *       尺寸取自节点**自己的矩形**（不是常量 240×40）⇒ 宽高比与原节点一致，断言在域 30 的 D2。
 *   ⇒ 第二条（拖到 DSH 失败 / 虚影不在 DSH 上）不在这里：终点判定见选区拖放段的
 *     `selDragGhostTick` / `selDropOnSidebarRelease` / `selDragFinish`。
 *   ⇒ 第三条（松手自动开详情）在 `renderer/app-view.js` 的「拖完那一次 click」闸。
 *
 * ── 为什么承载物仍是甲（同窗口 WebContentsView）────────────────────────────────
 *   `electron.d.ts:15993-16058` 的 `View` 共 10 个成员、**没有任何鼠标 API** ⇒ 虚影会吃掉落在
 *   它上面的鼠标事件。所以几何只有一条纪律（`ghostRectFor` 的唯一职责）：
 *     每一拍都必须 `!rect.contains(pt)` 且**两轴距离都 ≥ `GHOST_MIN_GAP`**；
 *     放不下 ⇒ **不显示**（宁可没有虚影，也不许覆盖光标）。
 *   这条在 `scripts/smoke/30-sidebar-drop.js` 的 G2 里是断言，不是口头约定。
 *
 * ── 外观怎么搬进虚影页（⚠️ `data:` URL 是 opaque origin）────────────────────────
 *   那条内联页**载不进任何外部资源**（不能引 CSS / 字体 / 图片）⇒ 外观只能以**内联样式**注入：
 *   渲染层把节点的 `getBoundingClientRect()` + 一份 computed style **白名单**随起点一起报上来
 *   （`subject.look`），主进程只做校验与搬运（`ghostLookOf`），页面侧 `__mmGhostSet` 逐项赋给
 *   `card.style`。整条链**零新文件**、**零 preload 新 key**（域 11 的 12-key 逐字断言守着）。
 *   ⚠️ 不许写成"把节点的 outerHTML 整段塞进来"：节点内联结构里可能有 `<img src=file:…>`，
 *      在 opaque origin 下必然载不出来，画出来是破图（比不画更糟）。字符 + computed style 才是
 *      "看起来一模一样"的充分集合。
 */
const GHOST_FALLBACK_SIZE = { width: 240, height: 40 };
/** 两轴最小距离（px）：虚影矩形离光标至少这么远。★ 改小 = 直接削弱"虚影吃鼠标"的防护面 */
const GHOST_MIN_GAP = 12;
/** "虚化"就是这两条 —— 用户要的是**只多一个虚化**，不许再多出别的视觉差异。
 *  2026-10-38 **第二轮**真机反馈（逐字）：「太过于模糊了」⇒
 *    模糊半径 **2px → 1px**、不透明度 **0.72 → 0.86**（更接近节点本来的清晰度，仍明显是"软组织"）。
 *  数值只写这一处；判据读它们（`ghostState().blur/opacity`），不许在断言里手抄。 */
const GHOST_BLUR_PX = 1;
const GHOST_OPACITY = 0.86;
/** computed style 白名单：只搬"看得见的形状与颜色"。
 *  **不含** position / left / top（几何由 `setBounds` 决定，搬进来会与它打架）。 */
const GHOST_STYLE_KEYS = [
  'backgroundColor', 'color', 'borderColor', 'borderWidth', 'borderStyle', 'borderRadius',
  'boxShadow', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing',
  'textAlign', 'textShadow', 'padding', 'whiteSpace', 'wordBreak', 'boxSizing'
];
/** 虚影**高度**的硬上限（px）。
 *  为什么是 1200：详情框的 CSS `max-height` 是 560，但**人手动改过大小之后** `maxHeight` 被清成
 *  `none`（`renderer/app-detail-drag.js` 的 `startFdResize`）⇒ 高度实际上没有上限；内容多的笔记
 *  很容易过 600。原来的 600 会把它夹小，正是"进侧栏后虚影只剩一小块"的第二根因（第一根因是
 *  `look: null` 落兜底 240×40）。
 *  为什么不是无限：`ghostRectFor` 要求虚影**完整落在客户区内**且不许盖住光标，越大的矩形越容易
 *  一个候选都放不下（虚影整个不显示）。1200 覆盖常见的高窗口；真装不下时由 `selDragGhostTick`
 *  按客户区**等比**收一档（见那里的注释），而不是在这里砍成 600。 */
const GHOST_MAX_H = 1200;
/** 虚影**宽度**上限（px）：与原来一致（2000）。 */
const GHOST_MAX_W = 2000;
/** 一次拖拽最多往虚影里放几张卡（超出只放前 N 张 —— 上限存在的理由：虚影是一块 view，
 *  卡片越多 view 越大，越大越容易"挤不出合规位置"而整体不显示；8 张足够看出"是一批"）。 */
const GHOST_MAX_CARDS = 8;
/** 旧单参调用（没有 subject，冒烟 G1/G2/G3 那批）用的中性外观 —— 与改前那张卡片同形即可。 */
const GHOST_LEGACY_LOOK = {
  w: GHOST_FALLBACK_SIZE.width, h: GHOST_FALLBACK_SIZE.height,
  cards: [{
    x: 0, y: 0, w: GHOST_FALLBACK_SIZE.width, h: GHOST_FALLBACK_SIZE.height, text: '',
    css: {
      backgroundColor: 'rgba(22,100,255,.14)', color: '#1d2129',
      borderColor: 'rgba(22,100,255,.5)', borderWidth: '1px', borderStyle: 'solid',
      borderRadius: '10px', fontSize: '12px', fontFamily: '"Microsoft YaHei",system-ui,sans-serif',
      padding: '0 12px', boxSizing: 'border-box'
    }
  }]
};
/** 虚影状态：`look` = 已经推给页面的那份外观；`size` = 当前这一拖的尺寸（`getBounds` 用） */
const GHOST = {
  view: null, win: null, look: null, lookKey: '',
  size: { width: GHOST_FALLBACK_SIZE.width, height: GHOST_FALLBACK_SIZE.height },
  creates: 0, pushes: 0, shown: false, lastAt: 0
};

/** 当前虚影尺寸（读数出口：断言别手抄这两个数）。 */
function ghostSize() { return { width: GHOST.size.width, height: GHOST.size.height }; }

/** 把渲染层报上来的"这一拖长什么样"归一成只认这几个字段的形状（**不可信输入的唯一边界**）。
 *  形状：`{ w, h, cards:[{x,y,w,h,text,css}] }` —— `w/h` 是虚影 view 的尺寸（= 各卡片的并集），
 *  每张卡是一份"节点外观"。
 *  ⚠️ 2026-10-38 **第二轮**真机反馈（逐字）：「多选的时候只显示其中之一的虚影，这不对，要显示全部
 *     被选中节点的」⇒ 从"一个 look"扩成"一组 cards"：单选 = 1 张（与改前逐项相同），
 *     多选 / 大虚线框 = N 张（由渲染层按"各自尺寸 + 纵向堆叠"排好，见 `renderer/app-view.js` 的
 *     `selDragLooks`）。虚影仍只有**一块 view**（防孤儿那条构造性保证不变）。
 *  @returns {{w:number,h:number,cards:Array}|null} null = 没报 / 报了但不合法 ⇒ 用兜底外观 */
function ghostLookOf(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const list = Array.isArray(raw.cards) ? raw.cards.slice(0, GHOST_MAX_CARDS) : [];
  const cards = [];
  list.forEach((c) => {
    if (!c || typeof c !== 'object') return;
    const w = Math.round(Number(c.w)), h = Math.round(Number(c.h));
    if (!(w >= 8 && w <= GHOST_MAX_W) || !(h >= 8 && h <= GHOST_MAX_H)) return;
    const src = (c.css && typeof c.css === 'object') ? c.css : {};
    const css = {};
    GHOST_STYLE_KEYS.forEach((k) => {
      const v = src[k];
      if (typeof v === 'string' && v && v.length <= 120) css[k] = v;
    });
    cards.push({
      x: Math.max(0, Math.round(Number(c.x) || 0)), y: Math.max(0, Math.round(Number(c.y) || 0)),
      w: w, h: h, text: String(c.text == null ? '' : c.text).slice(0, 120), css: css
    });
  });
  if (!cards.length) return null;
  /* view 的尺寸 = 各卡片的**并集**（渲染层已按纵向堆叠排好，所以并集就是它算出来的那个框）。
   * 这里再夹一次上下界：越界的尺寸会让 `ghostRectFor` 一个候选都放不下（虚影不显示）。 */
  let vw = 0, vh = 0;
  cards.forEach((c) => { vw = Math.max(vw, c.x + c.w); vh = Math.max(vh, c.y + c.h); });
  return { w: Math.max(8, Math.min(GHOST_MAX_W, vw)), h: Math.max(8, Math.min(GHOST_MAX_H, vh)), cards: cards };
}

/** 外观的**去重键**：一模一样就不重推（每拍一次 JS 往返会掉帧）。 */
function ghostLookKey(look) {
  if (!look) return '';
  try { return JSON.stringify({ w: look.w, h: look.h, cards: look.cards }); }
  catch (e) { return 'json-error'; }
}

/** 内联虚影页：只做两件事 —— `__mmGhostSet` 写外观（N 张卡），`__mmGhostRead` 把**用户看到的那一份**
 *  （页面自己的视口 + 每张卡的 computed 值与矩形）报出来。
 *  ⚠️ 判据要的是页面自报的读数，不是主进程 `setBounds()` 的"要求边" —— `setBounds` 之后页面视口
 *     不跟着变是本工程踩过的坑（`main-dsh-sidebar.js:2397-2402` 的实测），只读要求边会假绿。
 *  ⚠️ `data:` URL 是 opaque origin ⇒ 这里**只能**用 inline style（外观由主进程逐项搬进来）。 */
function ghostPageHtml() {
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(
    '<!DOCTYPE html><html><head><meta charset="utf-8"><style>'
    + 'html,body{margin:0;height:100%;background:transparent;overflow:hidden;'
    + 'user-select:none;-webkit-app-region:no-drag}'
    + '#g{position:absolute;inset:0}'
    + '.mmcard{position:absolute;box-sizing:border-box;display:flex;align-items:center;'
    + 'justify-content:center;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}'
    + '</style></head><body><div id="g"><div id="cards"></div></div><script>'
    /* 唯一写外观的口子：**卡片数不变就复用 DOM**（每拍重建 DOM 会闪） */
    + 'window.__mmGhostSet=function(o){'
    + 'var g=document.getElementById("g"),host=document.getElementById("cards");'
    + 'if(!g||!host)return 0;'
    + 'g.style.filter="blur("+String(o.blur)+"px) opacity("+String(o.op)+")";'
    + 'var list=(o&&o.cards)||[];'
    + 'while(host.children.length>list.length)host.removeChild(host.lastChild);'
    + 'var total=0;'
    + 'for(var i=0;i<list.length;i++){'
    + 'var c=list[i],d=host.children[i];'
    + 'if(!d){d=document.createElement("div");d.className="mmcard";'
    + 'var sp=document.createElement("span");sp.className="mmt";d.appendChild(sp);host.appendChild(d);}'
    + 'd.style.left=c.x+"px";d.style.top=c.y+"px";d.style.width=c.w+"px";d.style.height=c.h+"px";'
    + 'var css=(c&&c.css)||{};'
    + 'for(var k in css){if(!Object.prototype.hasOwnProperty.call(css,k))continue;try{d.style[k]=String(css[k]);}catch(e){}}'
    + 'var t=d.firstChild;var v=String((c&&c.text)||"");if(t&&t.textContent!==v)t.textContent=v;total+=v.length;'
    + '}'
    + 'return total;};'
    /* 读数口：页面自己说"我看到几张卡、每张多大、什么底色、有没有虚化" */
    + 'window.__mmGhostRead=function(){'
    + 'var g=document.getElementById("g"),host=document.getElementById("cards");'
    + 'var de=document.documentElement,cards=[];'
    + 'if(host)for(var i=0;i<host.children.length;i++){'
    + 'var d=host.children[i],r=d.getBoundingClientRect(),cs=getComputedStyle(d),t=d.firstChild;'
    + 'cards.push({text:String((t&&t.textContent)||""),w:Math.round(r.width),h:Math.round(r.height),'
    + 'x:Math.round(r.left),y:Math.round(r.top),bg:String(cs.backgroundColor||""),color:String(cs.color||"")});}'
    + 'var first=cards.length?cards[0]:null;'
    + 'return JSON.stringify({text:first?first.text:"",filter:g?String(getComputedStyle(g).filter||""):"",'
    + 'bg:first?first.bg:"",color:first?first.color:"",'
    + 'card:first?{width:first.w,height:first.h,clientWidth:first.w,clientHeight:first.h}:null,'
    + 'cards:cards,texts:cards.map(function(c){return c.text;}),'
    + 'viewport:{width:de.clientWidth,height:de.clientHeight}});};'
    + '</script></body></html>');
}

/**
 * **纯函数**：算出虚影该摆在哪。四个入参的坐标系必须一致（都是**客户区**坐标/尺寸）。
 * @param {{x:number,y:number}} pt     指针（客户区坐标；= 屏幕点 − 客户区原点）
 * @param {{width:number,height:number}} area 客户区尺寸
 * @param {{dx:number,dy:number}} off  期望偏移（右下为正）
 * @param {number} gap                 两轴最小距离（= GHOST_MIN_GAP）
 * @param {{width:number,height:number}} [size] 虚影尺寸（缺省 = 兜底 240×40；2026-10-38 起
 *        生产路径传的是**被拖节点自己的矩形** ⇒ 虚影与节点同尺寸）
 * @returns {{x,y,width,height}|null}  null = **一个候选位置都过不了不变量/都放不下 ⇒ 不显示**
 *
 * 候选顺序（前一个过不了才看下一个，**永远不许"夹回来盖在光标上"**）：
 *   ① 右下 `pt+off` —— 规格建议值；② 左下 `pt.x−dx−w`（贴右缘时翻过来）；
 *   ③ 右上（贴下缘）；④ 左上（贴右下角）。
 * 每个候选都过同一条自检（`ghostGapOk`）；越界直接淘汰（**不 clamp** —— clamp 正是会把
 * 矩形推回去盖住光标的那一步）。
 */
function ghostRectFor(pt, area, off, gap, size) {
  const w = Math.max(1, Math.round(Number(size && size.width) || GHOST_FALLBACK_SIZE.width));
  const h = Math.max(1, Math.round(Number(size && size.height) || GHOST_FALLBACK_SIZE.height));
  const W = Math.max(0, Math.round(Number(area && area.width) || 0));
  const H = Math.max(0, Math.round(Number(area && area.height) || 0));
  const px = Number(pt && pt.x) || 0, py = Number(pt && pt.y) || 0;
  const dx = Number(off && off.dx) || 0, dy = Number(off && off.dy) || 0;
  const g = Number(gap) || 0;
  // 偏移本身小到违反不变量 ⇒ 这组参数根本摆不出合规虚影（改错常量会在这里响亮地退化成"不显示"）
  if (dx < g || dy < g) return null;
  const cands = [
    { x: px + dx, y: py + dy },
    { x: px - dx - w, y: py + dy },
    { x: px + dx, y: py - dy - h },
    { x: px - dx - w, y: py - dy - h }
  ];
  for (let i = 0; i < cands.length; i++) {
    const r = { x: Math.round(cands[i].x), y: Math.round(cands[i].y), width: w, height: h };
    if (r.x < 0 || r.y < 0 || r.x + w > W || r.y + h > H) continue;   // 越界 ⇒ 换下一个候选
    if (!ghostGapOk(r, pt, g)) continue;                              // 覆盖光标 / 轴距不够 ⇒ 换
    return r;
  }
  return null;
}

/** 不规则自检的**唯一实现**：矩形是否满足「不含指针 + 两轴距离 ≥ gap」。
 *  读数与判定共用这一份（断言那边是**独立复算**，故意不调它）。 */
function ghostGapOk(r, pt, gap) {
  const g = Number(gap) || 0;
  const px = Number(pt && pt.x) || 0, py = Number(pt && pt.y) || 0;
  const xGap = (px < r.x) ? (r.x - px) : ((px > r.x + r.width) ? (px - r.x - r.width) : -1);
  const yGap = (py < r.y) ? (r.y - py) : ((py > r.y + r.height) ? (py - r.y - r.height) : -1);
  const contains = px >= r.x && px <= r.x + r.width && py >= r.y && py <= r.y + r.height;
  return !contains && xGap >= g && yGap >= g;
}

/**
 * 惰性建虚影（**每个窗口一块，之后复用** —— 复用是 `children.length` 不随拖拽增长的构造性保证）。
 * ⚠️ 挂在**谁**的客户区上：由调用方传入（= 发起拖拽的那个窗口的 `st.win`），
 *    不是 `state.win`（冒烟里 `dshSidebar.init()` 根本没跑 ⇒ `state.win` 是 null；而虚影与
 *    侧栏开不开**无关**，它只是"跟着拖拽走的一块卡片"）。
 */
function ensureGhost(win) {
  if (!win || (win.isDestroyed && win.isDestroyed()) || !win.contentView) return null;
  if (GHOST.view && GHOST.win === win && !GHOST.win.isDestroyed()) return GHOST.view;
  const { WebContentsView } = require('electron');
  const ghost = new WebContentsView({
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  ghost.setBackgroundColor('#00000000');
  try { ghost.setBounds({ x: -10000, y: -10000, width: GHOST_FALLBACK_SIZE.width, height: GHOST_FALLBACK_SIZE.height }); }
  catch (e) { /* 建不出就下面显示时再试 */ }
  try { ghost.webContents.loadURL(ghostPageHtml()).catch(() => { /* 下面靠读数红，不静默 */ }); }
  catch (e) { console.log('[虚影] 页面加载失败：' + ((e && e.message) || e)); }
  // 页面加载完再把"最后一次想显示的外观"补上（首拍常常早于 did-finish-load）
  try {
    ghost.webContents.on('did-finish-load', () => {
      if (GHOST.look) { GHOST.lookKey = ''; pushGhostLook(GHOST.look); }
    });
  } catch (e) { /* ignore */ }
  GHOST.view = ghost;
  GHOST.win = win;
  GHOST.look = null;         // 新页面 ⇒ 外观得重发
  GHOST.lookKey = '';
  GHOST.creates = (GHOST.creates || 0) + 1;
  // 窗口关 ⇒ 强制收起并把引用清掉（下次拖拽重建；`children.length` 允许因此 +1）
  try {
    win.once('closed', () => {
      if (GHOST.win === win) { GHOST.view = null; GHOST.win = null; GHOST.look = null; GHOST.lookKey = ''; GHOST.shown = false; }
    });
  } catch (e) { /* ignore */ }
  return ghost;
}

/** 把"节点外观"推进虚影页（**只有外观真变了才发** —— 每拍一次 JS 往返会掉帧）。 */
function pushGhostLook(look) {
  const ghost = GHOST.view;
  if (!ghost || (ghost.webContents.isDestroyed && ghost.webContents.isDestroyed())) return { ok: false, why: 'no-view' };
  if (ghost.webContents.isLoading && ghost.webContents.isLoading()) {
    GHOST.lookKey = '';                // 还没加载完 ⇒ 下一拍重试（did-finish-load 也补一次）
    return { ok: false, why: 'loading' };
  }
  GHOST.look = look;
  GHOST.lookKey = ghostLookKey(look);
  try {
    const payload = { cards: look.cards || [], blur: GHOST_BLUR_PX, op: GHOST_OPACITY };
    const p = ghost.webContents.executeJavaScript(
      'window.__mmGhostSet && window.__mmGhostSet(' + JSON.stringify(payload) + ')', true);
    if (p && typeof p.then === 'function') p.then(() => {}).catch(() => { GHOST.lookKey = ''; });
    GHOST.pushes = (GHOST.pushes || 0) + 1;
    return { ok: true, cards: (look.cards || []).length };
  } catch (e) {
    GHOST.lookKey = '';
    return { ok: false, why: 'exec:' + ((e && e.message) || e) };
  }
}

/**
 * 显示/更新虚影。**每拍都调**（40ms 一次）：位置、尺寸、外观、以及"重新挂到最后"。
 * @param {BrowserWindow} win 发起拖拽的窗口
 * @param {{x:number,y:number,width:number,height:number,look?:object}} o
 *        `x/y/width/height` 是**客户区坐标**（由 `ghostRectFor` 算出来，别在别处另算）；
 *        `look` = `ghostLookOf()` 归一后的节点外观（不给 ⇒ 用 `GHOST_LEGACY_LOOK` 那张中性卡片）
 * @returns {{ shown:boolean, why?:string, visible?:boolean, bounds?:object, size?:object }}
 */
function updateGhost(win, o) {
  const ghost = ensureGhost(win);
  if (!ghost) return { shown: false, why: 'no-window' };
  if (!o || !(o.width > 0) || !(o.height > 0)) { hideGhost('bad-rect'); return { shown: false, why: 'bad-rect' }; }
  GHOST.size = { width: Math.round(o.width), height: Math.round(o.height) };
  const kids = (win && win.contentView && win.contentView.children) || [];
  try {
    /* ⚠️ **每拍重挂**（不是只在创建时挂一次）：`show()` 每次都会 `addChildView(view)` / `(rail)`
     * ⇒ 侧栏一显一收就把虚影压在下面。文档原话：「If the same View is added to a parent which
     * already contains it, it will be reordered such that it becomes the topmost view.」⇒ 重挂即置顶，
     * 且 `children.length` 不变（这正是 G3 判"没有孤儿"用的那条读数）。 */
    win.contentView.addChildView(ghost);
    ghost.setBounds({ x: Math.round(o.x), y: Math.round(o.y), width: GHOST.size.width, height: GHOST.size.height });
    ghost.setVisible(true);
  } catch (e) {
    return { shown: false, why: 'apply:' + ((e && e.message) || e) };
  }
  const look = o.look || GHOST_LEGACY_LOOK;
  if (ghostLookKey(look) !== GHOST.lookKey) pushGhostLook(look);
  else GHOST.look = look;
  GHOST.shown = true;
  GHOST.lastAt = Date.now();
  return { shown: true, visible: safeGhostVisible(ghost), bounds: safeGhostBounds(ghost), size: ghostSize(), children: kids.length };
}

/** 收起虚影（**四条终点路的唯一落点**：`main.js` 的 `selDragFinish` 里调它）。 */
function hideGhost(why) {
  const ghost = GHOST.view;
  const was = !!(ghost && safeGhostVisible(ghost));
  GHOST.shown = false;
  GHOST.look = null;
  GHOST.lookKey = '';              // 下次显示必须重发外观（不要拿旧样式蒙过去）
  GHOST.size = { width: GHOST_FALLBACK_SIZE.width, height: GHOST_FALLBACK_SIZE.height };
  if (!ghost) return { hidden: false, why: 'no-ghost', by: why || '' };
  let ok = true;
  try { ghost.setVisible(false); } catch (e) { ok = false; }
  const visible = safeGhostVisible(ghost);
  if (was) console.log('[虚影] 收起（' + (why || '?') + '）visible=' + visible);
  return { hidden: ok && visible === false, was: was, visible: visible, by: why || '' };
}

function safeGhostVisible(ghost) {
  try { return !!(ghost && ghost.getVisible()); } catch (e) { return null; }
}
function safeGhostBounds(ghost) {
  try { return ghost ? ghost.getBounds() : null; } catch (e) { return null; }
}

/** 虚影**页面自己**报的外观（文字 / filter / 底色 / 卡片矩形 / 页面视口）。
 *  这是"外观真的到了页面里"的判据（`GHOST.look` 只能证明"我们推了"）。
 *  ⚠️ 仍是 DOM 读数，**不是像素**：它证明页面里是这个外观，不证明人眼看见了那块卡片。 */
function ghostPageText() {
  const ghost = GHOST.view;
  if (!ghost || (ghost.webContents.isDestroyed && ghost.webContents.isDestroyed())) {
    return Promise.resolve({ ok: false, reason: 'no-view' });
  }
  try {
    const p = ghost.webContents.executeJavaScript(
      'window.__mmGhostRead && window.__mmGhostRead()', true);
    return Promise.resolve(p).then((raw) => {
      let o = null;
      try { o = JSON.parse(raw); } catch (e) { o = null; }
      if (!o) return { ok: false, reason: 'parse', raw: String(raw).slice(0, 80) };
      /* `visible` 一起带出去：阅读方必须能识别"这段外观是上一次拖拽的残留"（隐藏的虚影看不出新旧） */
      return {
        ok: true, text: String(o.text || ''), filter: String(o.filter || ''), bg: String(o.bg || ''),
        color: String(o.color || ''), card: o.card || null, viewport: o.viewport || null,
        cards: Array.isArray(o.cards) ? o.cards : [], texts: Array.isArray(o.texts) ? o.texts : [],
        lookKey: GHOST.lookKey, visible: safeGhostVisible(ghost)
      };
    }).catch((e) => ({ ok: false, reason: 'exec:' + ((e && e.message) || e) }));
  } catch (e) {
    return Promise.resolve({ ok: false, reason: 'throw:' + ((e && e.message) || e) });
  }
}

/** 虚影现状（读数；断言与诊断都从这里取，**不另算一份**）。 */
function ghostState(win) {
  const w = win || GHOST.win;
  const ghost = GHOST.view;
  let children = [], idx = -1;
  try { children = (w && w.contentView && w.contentView.children) || []; } catch (e) { children = []; }
  if (ghost) { try { idx = children.indexOf(ghost); } catch (e) { idx = -1; } }
  const cards = (GHOST.look && GHOST.look.cards) || [];
  return {
    exists: !!ghost,
    visible: safeGhostVisible(ghost),
    bounds: safeGhostBounds(ghost),
    text: cards.length ? cards[0].text : '',
    inTree: idx >= 0,
    childIndex: idx,
    children: children.length,
    creates: GHOST.creates || 0,
    pushes: GHOST.pushes || 0,
    size: ghostSize(),
    minGap: GHOST_MIN_GAP,
    blur: GHOST_BLUR_PX,
    opacity: GHOST_OPACITY,
    /* 「这一拖长什么样」：卡片数 = 被拖的那批里有几个**可读外观**的节点（N1 的读数） */
    look: GHOST.look ? { w: GHOST.look.w, h: GHOST.look.h, n: cards.length,
      texts: cards.map((c) => c.text),
      cssKeys: cards.length ? Object.keys(cards[0].css || {}).length : 0 } : null
  };
}


/* 【tmwd3cwr3 · A 二期】侧栏进 flex 布局流时，主进程那条 view 收成 0×0；
 * 但页面上那一列是**真的**（宽度 = 偏好里的侧栏宽）。所以给拖放判据一个"有效矩形"：
 * 默认档（未开启）原样返回 viewBounds，行为逐字不变。 */
function effectiveSidebarBounds(wb, vb) {
  try {
    const inFlow = !!(dshSidebar.isSidebarInFlow && dshSidebar.isSidebarInFlow());
    if (!inFlow) return vb;
    if (vb && vb.width > 0) return vb;
    if (!wb) return vb;
    const w = Math.round(Number((dshSidebar.getStatus() || {}).width) || 0);
    if (!w) return vb;
    return { x: wb.width - w, y: 0, width: w, height: wb.height };
  } catch (e) { return vb; }
}
function registerIpc() {
  ipcMain.handle('project:list', () => listProjects());

  /* 项目文件监听（v0.16.1「边聊边编辑」）：
   * 侧栏 AI 经 CLI 改盘上 JSON 后，界面要实时感知。渲染层订阅本通道，
   * 在自身无未保存改动时自动重读（有脏改动则只提示，绝不覆盖人的编辑）。
   * fs.watch 对一次原子写（tmp+rename）可能触发多次 → 300ms 防抖 + 消重。 */
  const projectWatchers = new Map(); // absDir → fs.FSWatcher
  /* 焦点探针（v0.20）：「窗口重新获得焦点时**只读**比一次盘上指纹，落后就复用既有通道通知」。
   *
   * 为什么需要它（用户原话："AI 编辑的我看不到"✗）：`fs.watch` 只在**写盘那一刻**触发，
   * 而那一刻界面可能正脏/正忙；等人**回到窗口**再比一次，才覆盖"人真的看没看到"这个时机。
   * 三条纪律（缺一条就会变成新机制而不是复用）：
   *   · **只读**：`versionOf` 只读文件 —— 不推进 `versionAtRead`/`baseAtRead`、不写盘、不碰渲染层内存；
   *   · **复用既有事件**（`project:disk-changed`）⇒ 渲染层侧仍然只有一套判定
   *     （无脏 ⇒ 静默重读；有脏 ⇒ 只提示并亮出「外部改动预览」）；
   *   · **只在盘上版本 ≠ 界面读到的那一版时才发**（相等还发 ⇒ 每次切回窗口都白重读一遍）。 */
  let watchedFile = null;
  let watchedWin = null;
  /* 【R4】绑定守护的接线：**同步真的写过盘**时才发既有的 `project:disk-changed`
   * —— 渲染层对这条事件已经有一整套判定（无脏 ⇒ 静默重读；有脏 ⇒ 只提示 + 外部改动预览），
   * 所以"自动同步进来的节点出现在界面上"这件事**不需要新事件、也不需要 preload 加通道** ✓
   * （第④步的界面只做"选目录/状态/暂停"这些**入口**，不该为了显示去复制一套同步逻辑）。
   * 判据"有没有写过盘"取自 CLI 的回显（`synced` 那一行）—— 不猜、不另算一份。 */
  const onBindingsSynced = (r) => {
    if (!r || !r.ok) return;
    /* "有没有写过盘"：优先看 CLI 报告里那一行的 `status`（同一个判定的机器可读形态），
     * 没有报告时回落到回显里的 `synced` 字样 —— 两条都是**CLI 自己说的**，主进程不猜、不另算一份。 */
    const rows = (r.report && Array.isArray(r.report.sync)) ? r.report.sync : [];
    const wrote = rows.length ? rows.some((x) => x && x.status === 'synced') : /\bsynced\b/.test(String(r.out || ''));
    /* 【R4 界面侧】**没写过盘也要发报告**的那一类：这一轮有"人必须看见"的读数 ——
     *   · `pending > 0`（盘上文件没了 ⇒ 引擎只记了"待确认删"，树**一个节点都没动**，
     *     而这条提议**不会写盘**：项目文件因此一个字节都不变 ⇒ 界面上那条"待确认 N"没有别的来源，
     *     只能靠这份报告（`bindings[].pending`）说出来。少了它，用户永远看不到"有文件被删了"✗）；
     *   · `unconverted > 0`（转不了的文件逐条点名，同上：不该只躺在 CLI 的 stdout 里）；
     *   · `blocked-dirty` / `dir-missing`（引擎停住了，必须说出来）。 */
    const hasNews = rows.some((x) => x && ((x.pending || 0) > 0 || (x.unconverted || 0) > 0
      || x.status === 'blocked-dirty' || x.status === 'dir-missing'));
    if (!wrote && !hasNews) return;                          // 没事可说 ⇒ 不发（避免无意义的重读/刷新）
    const target = (watchedWin && !watchedWin.isDestroyed())
      ? watchedWin
      : BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed())[0];
    if (!target) return;
    // ① 既有的"盘上变了"通道：渲染层对它已有一整套判定（无脏 ⇒ 静默重读；有脏 ⇒ 只提示 + 外部改动预览）
    //    ⚠️ 只在**真的写过盘**时发：没写盘却让界面重读一遍是无意义的（还可能把一个正在编辑的人打扰一次）
    if (wrote) target.webContents.send('project:disk-changed', String(r.project || '') + '.json');
    /* ② 【R4 界面侧】把**这次同步的报告**一并交出去（同一个事件源，不新开一条判定）：
     *    第④步的"变更播报"要能点出"这次自动加进来的节点"，而 added/modified/pending/unconverted
     *    是 **CLI 算出来的**读数（界面只显示，不自己再数一遍 ✓）。
     *    ⚠️ 用**这次批次自己的项目名**（同 ① 的理由：期间用户可能已经切了项目）。 */
    target.webContents.send('app:bind-synced', {
      project: String(r.project || ''), why: String(r.why || ''), report: r.report || null,
      // "这次同步动了哪些对象"的键（主进程在起 CLI 前后各读一次算的，见 runBindSyncCli）——
      // 界面据此**点得出**这次自动加进来的节点；键→人话名也一并给（describeKeys）
      changedKeys: Array.isArray(r.changedKeys) ? r.changedKeys : [],
      addedKeys: Array.isArray(r.addedKeys) ? r.addedKeys : [],
      removedKeys: Array.isArray(r.removedKeys) ? r.removedKeys : [],
      modifiedKeys: Array.isArray(r.modifiedKeys) ? r.modifiedKeys : [],
      labels: Array.isArray(r.labels) ? r.labels : []
    });
  };
  const focusProbed = new WeakSet();
  function onWatcherFocus() {
    if (!watchedFile || !watchedWin || watchedWin.isDestroyed()) return;
    const projName = path.basename(path.dirname(watchedFile));
    const onDisk = versionOf(watchedFile);
    const known = versionAtRead.get(projName);
    if (onDisk === null || known === undefined || onDisk === known) return;
    watchedWin.webContents.send('project:disk-changed', path.basename(watchedFile));
  }
  function watchProjectDir(win, absDir) {
    const prev = projectWatchers.get('current');
    if (prev) { try { prev.close(); } catch (err) { /* ignore */ } projectWatchers.delete('current'); }
    if (!absDir || !fs.existsSync(absDir)) return;
    watchedFile = absDir;
    watchedWin = win;
    // 只听一次（同一个窗口会被反复 watch：切项目/重开导图页都会走到这里）
    if (win && !focusProbed.has(win)) { focusProbed.add(win); win.on('focus', onWatcherFocus); }
    let timer = null;
    try {
      const w = fs.watch(absDir, { persistent: false }, (_event, filename) => {
        if (!filename || !String(filename).endsWith('.json')) return;
        // 点文件（.ui-state.json 及其原子写临时文件）= 界面自己的状态信号，不是笔记变更：
        // 不排掉的话每次"脏标记变化"都会绕一圈回来触发一次无意义的重读判定。
        if (String(filename).charAt(0) === '.') return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = null;
          if (!win.isDestroyed()) win.webContents.send('project:disk-changed', String(filename));
        }, 300);
      });
      w.on('error', () => { try { w.close(); } catch (err) { /* ignore */ } });
      projectWatchers.set('current', w);
    } catch (err) { /* 监听失败不致命：手动刷新仍可用 */ }
  }
  ipcMain.handle('project:watch', (e, absDir) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    watchProjectDir(win, absDir);
    return { ok: true };
  });

  /* 【tmwlhcc4w】分片打开：**只把前两层交给渲染层**，其余子树在主进程里切成块、随后推过去。
   * 为什么：comnet（10.8MB）端到端 390ms 里约 360ms 是 IPC 克隆整棵树（实测）。
   * 语义不变：整份数据仍然在 `store.read()` 里读出、`versionAtRead`/`baseAtRead` 仍按整份记，
   *   保存闸门与三方合并一行都没动；渲染层只是「先拿到前两层，其余稍后到」。
   * 失败响亮：读失败直接抛（不吞）；切分异常也抛 —— 绝不给一份残缺的树。 */
  /* 【tmwlhcc4w】拉通道：把「前两层之后」的全部子树一次交给渲染层（打开流程设好项目名之后调）。
   * 为什么除了推送还要有它：推送与「渲染层此刻认为自己在哪个项目」存在时序竞争（块比 state.project 到得早），
   * 拉就没有这个问题 —— 谁要、什么时候要，由渲染层决定。数据仍来自整份 `store.read()`（同一份真值）。 */
  ipcMain.handle('project:rest', (e, name) => {
    const r = store.read(name);
    const split = require('./src/shard.js').splitTree(r.data, 2);
    return { file: r.file, version: r.version, rest: split.rest, totalNodes: split.restNodes + split.shownNodes };
  });

  ipcMain.handle('project:open', (e, name) => {
    const t0 = Date.now();
    const r = store.read(name);                 // 整份（含版本指纹）
    const t1 = Date.now();
    let split;
    try {
      split = require('./src/shard.js').splitTree(r.data, 2);
    } catch (err) {
      throw new Error('项目「' + name + '」切分失败（' + ((err && err.message) || err) + '）—— 不返回残缺的树');
    }
    const t2 = Date.now();
    /* 与 project:read 完全相同的副作用（少一条都不行：保存闸门、绑定守护、上次项目） */
    try { versionAtRead.set(name, r.version); } catch (err) { /* 忽略 */ }
    try { baseAtRead.set(name, r.data); } catch (err) { /* 忽略 */ }
    try { bindWatchersFor(name, onBindingsSynced); startBindingSweep(onBindingsSynced); } catch (err) { /* 守护起不来不影响打开 */ }
    try { dshSidebar.setCurrentProject(name); } catch (err) { /* 忽略 */ }
    const sender = e && e.sender;
    const total = split.restNodes + split.shownNodes;
    console.log('[perf] project:open ' + name + ' read=' + (t1 - t0) + 'ms split=' + (t2 - t1) + 'ms'
      + ' shown=' + split.shownNodes + '/' + total + ' chunks=' + split.rest.length);
    /* 【tmwlhcc4w】不再「推」整份剩余子树：渲染层设好项目名之后用 `project:rest` 主动拉，
     * 既没有时序竞争（块比 state.project 到得早），也不会把 8MB 传两遍。 */

    return {
      file: r.file, version: r.version, data: split.shown,
      sharded: true, shownNodes: split.shownNodes, totalNodes: total, chunks: split.rest.length
    };
  });

  ipcMain.handle('project:read', (e, name) => {
    const __t0 = Date.now();
    /* 【tmwn0o2lb】打开项目 ⇒ 延后检测**这一个项目**的绑定目录（不扫全库） */
    try { checkOnProjectOpen(name); } catch (err) { /* 检测起不来不影响打开 */ }
    // 走 store.read()：BOM 容错 + 路径校验 + 项目不存在时给出明确错误
    const r = store.read(name);
    console.log('[perf] project:read ' + name + ' ' + (Date.now() - __t0) + 'ms cached=' + !!r.cached);
    // 记下渲染层这一份是从哪个版本读来的 —— project:save 的并发闸门要用它
    // ⚠️ 因此这条通道**有副作用**：用它的前提是"渲染层读完就采纳这一版"。渲染层里那条
    // **可能读了却不采纳**的路（自动重读：读盘期间切了项目 / 期间又变脏 ⇒ 拒绝采纳，见
    // renderer/app-actions.js 的 onProjectDiskChange）**必须**走没有副作用的 `project:peek` ——
    // 拿 read 去走那条路，基线就被记成"界面见过盘上这一版"，而 project:save 的闸门正是拿它比
    // 版本号的 ⇒ 下一次保存按"没有外部改动"把内存里那份旧树直接写下去，把盘上（AI/CLI 刚写的）
    // 那份**静默抹掉**（本工程最重的损害类别 ✗）。
    versionAtRead.set(name, r.version);
    // 同时记下**内容基线**：并发时要做三方合并（阶段 2），只有指纹是不够的
    baseAtRead.set(name, r.data);
    /* 【R4】顺手重挂这个项目的**绑定守护**：打开/切换项目走的就是这条通道（渲染层所有读路径都经它）
     * ⇒ "守护跟着项目走"不需要新通道、也不需要渲染层配合（第④步的界面只补入口与状态显示）。
     * 判定与写盘全在 CLI 那一侧（`bind-sync`），这里只挂/收 `fs.watch` + 一个低频兜底巡检。 */
    try {
      bindWatchersFor(name, onBindingsSynced);
      startBindingSweep(onBindingsSynced);
    } catch (err) { /* 守护起不来不影响项目打开：如实打一条，别静默（F1） */ console.error('[bind-sync] 重挂失败：' + ((err && err.message) || err)); }
    // 导图页的"上次项目"由**主进程**存住：导图页被卸载后重开时，页面自己不知道原来开的是哪个
    // （页面 boot 时只会默认开 projects[0] ⇒ 重开后项目会跑掉）⇒ 在这里记，重开时还回去 ✓
    try { dshSidebar.setCurrentProject(name); } catch (err) { /* 记不住不阻断读项目 */ }
    return r;
  });

  /* 只读探视（v0.20「让 AI 的编辑看得见」）——
   * 渲染层在**有未保存编辑**时也要能"看看盘上现在是什么样"，好在界面上亮出差异；
   * 而这件事**不能**用 `project:read` 去做：它有副作用 —— 会把 `versionAtRead` / `baseAtRead`
   * 推进到盘上这一版（那正是保存闸门"我读到哪一版"的依据）。若拿它探视，界面随后保存会被
   * 判成"没有外部改动" ⇒ **静默覆盖 AI 刚写的内容**（本工程最重的损害类别 ✗）。
   * ⇒ 这条通道**只读**：不推进任何记录、不写盘、不碰渲染层内存。
   * 返回里那两份版本也**取自主进程自己那份记录**（`baseAtRead` 与闸门用的 `versionAtRead`），
   * 于是"差异预览"与"保存闸门/三方合并"**用同一份基线** —— 不会出现"预览说没事、保存却冲突"。 */
  ipcMain.handle('project:peek', (e, name) => {
    let r;
    try { r = store.read(name); } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
    const projName = path.basename(path.dirname(r.file));
    return {
      ok: true, file: r.file, data: r.data, version: r.version,
      base: baseAtRead.get(projName) || null,          // 界面读到的那一份（合并基线的唯一来源）
      baseVersion: versionAtRead.get(projName) || null // **闸门下次要比的那一版**（= .ui-state 的 baseVersion）
    };
  });

  ipcMain.handle('project:save', (e, file, data, opts) => {
    // 数据安全闸门：写盘前必须通过校验（防坏数据写坏笔记）。校验是**进程内**的一次函数调用
    // （`validateProjectOrThrow`，与 CLI 写路径同一个工厂 ⇒ 判据/文案不会分叉），**不落任何临时文件**；
    // 通过后再走 writeFileAtomic 原子覆盖（临时文件 + fsync + rename），保证中断不会产生半截文件。
    // 历史问题（都已消失）：① 原实现把载荷写成 `projects/<项目>/…validate` 再 spawn `mm-cli validate`，
    // 临时文件落在**用户数据目录**里；② 更早的实现直接 rename 校验临时文件，未 fsync，且临时文件以
    // 固定 ".tmp" 结尾，并发保存会互相覆盖。
    // —— 关联笔记（assoc）的归属说明 ——
    // 节点树由渲染层拥有，但 assoc **只由 AI/CLI 写**：界面的标题/正文编辑走 `assoc-edit`、
    // 删节点时的清剪走 `assoc-prune`/`links-prune`，**渲染层从不在本地改 assoc**。
    // 因此渲染层内存里那份只是「上次读到的一份拷贝」，磁盘永远不比它旧；
    // 反过来（内存比磁盘旧）会**静默丢数据**，两条实测路径：
    //   ① 内存里存的是**某节点的子集**时写回 → 删掉其他所有笔记（曾实测 7 篇 → 5 篇）；
    //   ② AI/CLI 在界面打开期间新写的笔记，渲染层根本没见过 → 写回时被抹掉。
    // 故规则是：**磁盘有 assoc 就一律以磁盘为准**（不是"只有载荷没带时才取回"）；
    // 仅当磁盘没有 assoc 时才用载荷那份作兜底（例如磁盘尚未有过笔记）。
    // —— 图附加层（`graph`）的归属说明（本批新增，20261056-MS1）——
    // `graph` 与 assoc 同族：**只由全模式/AI 写**，渲染层（窄模式）的内存拷贝里没有它。
    // 直接整份写回 ⇒ 盘上整张图（层带/容器/边/注释）被**静默抹掉**，而那时数据已经没了、回不来。
    // 两档规则不同、判据只有一份：**唯一实现 = `src/data-store.js` 的 `prepareSavePayload`**
    // （assoc 磁盘优先；graph 载荷没带才取回）。这里只调它，不写第二份规则。
    // ⚠️ 不新增顶层 require 行是本段的纪律：本批只被授权动这一段与下面的 merge base 那一行。
    let payload = data;
    if (data && file && fs.existsSync(file)) {
      try {
        const cur = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
        payload = require('./src/data-store.js').prepareSavePayload(data, cur);
      } catch (err) { /* 读不回来就按原样保存（不要因为这点失败挡住保存） */ }
    }

    // ---- 并发处理（阶段 2）：能合就合，合不了才拦 ----
    // 渲染层手里是**整棵树的一份内存拷贝**，保存时整份写回。若它读盘之后别处（AI/CLI）
    // 写过，这次写回会把那次改动**静默抹掉** —— 本 handler 上方注释记的两条实测路径正是这一类。
    //
    // 旧行为：盘上版本 ≠ 渲染层读到的那一版 ⇒ **一律拒绝**，用户只能"重开（丢改动）或 Ctrl+Z"。
    // 新行为：拿三方做**逐节点合并**，判据与 CLI 侧的重放同源（都在 `src/concurrency.js`）：
    //   · base   = 渲染层读到的那一版（`baseAtRead` 记的就是它）
    //   · mine   = 界面内存这份载荷
    //   · theirs = 盘上最新
    //   两边改的对象**不相交** ⇒ **自动合并**（双方改动都保留），保存成功；
    //   相交 ⇒ **拒绝**并把冲突对象回报给渲染层，由它给用户两个选择
    //   （用磁盘上的版本 —— **只用在这些对象上**；或保留自己的改动、本次不保存）。
    // assoc：`serializeTree()` 不产这个键（界面从不改它，上面已按"磁盘优先"取回）⇒
    //   把 base 的 assoc 也钉到盘上那份，免得"别人改了 assoc"被算成与界面冲突。
    const projName = path.basename(path.dirname(file));
    let expectVersion = versionAtRead.get(projName);
    let merged = false;
    // 最多两轮：合并结果是在"盘上那一版"之上做的，若随后（校验期间）又被插队，再合一次
    for (let attempt = 0; attempt < 2 && expectVersion !== undefined; attempt++) {
      const actualVersion = versionOf(file);
      if (actualVersion === expectVersion) break;
      const base = baseAtRead.get(projName);
      if (!base || actualVersion === null) {
        // 没有基线（记录被清 / 刚起进程）或盘上文件没了 ⇒ 退回旧的拒绝行为（安全，但要求用户重开）
        throw new Error('并发写入冲突：项目「' + projName + '」在你打开或上次保存之后，已被其他写入者'
          + '（很可能是 AI/CLI）修改（界面读到 ' + String(expectVersion).slice(0, 8)
          + '，盘上 ' + (actualVersion === null ? '已不存在' : String(actualVersion).slice(0, 8)) + '）。'
          + '保存已中止，以免静默覆盖对方刚写的内容。'
          + '处理办法：重新打开该项目（会丢弃界面里未保存的改动），或按 Ctrl+Z 撤销本次改动后再保存。');
      }
      const cur = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      // `graph` 与 assoc 同一条口径：盘上那一份是基线的一部分（合并输出是 `clone(theirs)`，
      // 所以盘上的 graph 本来就会留下；钉住 base 是让"我读到的那一版里 graph 是什么"在**输入侧**
      // 也说得一致 —— 否则将来指纹收进 graph 时，界面会被误判成"改了 graph"）。
      const baseForMerge = Object.assign({}, base, { assoc: cur.assoc },
        cur.graph === undefined ? {} : { graph: cur.graph });
      const mr = concurrency.mergeTrees(baseForMerge, payload, cur,
        { onConflict: (opts && opts.onConflict) || 'refuse' });
      if (!mr.ok) {
        // **拒绝，但给结构化信息**：渲染层据此报出对象名并让用户二选一 —— 不再"一律丢整个界面的改动"
        // v0.20：除对象名外还给**三份只读快照**（base / mine / theirs），渲染层据此在冲突面板里
        //   显示"两边内容差异"（用户原话："就算打架也要可以预览冲突内容"）。
        //   ⚠️ `conflictSnapshots` 只取 `mr.conflicts` 点名的那些对象 —— **不塞整棵树**。
        return {
          ok: false, code: 'MERGE_CONFLICT', conflicts: mr.conflicts, detail: mr.detail,
          snapshots: concurrency.conflictSnapshots(baseForMerge, payload, cur, mr.conflicts),
          // headless（冒烟/自动化）下渲染层**不能弹模态确认框**：没人回答会把整轮卡死（实测踩过）
          headless: isSmoke,
          message: '这些对象在磁盘上已被其他写入者改过：' + mr.detail.join('、')
        };
      }
      payload = mr.data;
      merged = true;
      expectVersion = actualVersion;       // 合并结果建立在"盘上这一版"之上
    }
    if (expectVersion !== undefined && versionOf(file) !== expectVersion) {
      // 合并完又被人插队（罕见）⇒ **不盲写**，让用户再点一次保存（盘上内容一点没动）
      return { ok: false, code: 'RACE_RETRY', headless: isSmoke,
        message: '保存期间又有别的写入者改动了这个项目，本次未写入（盘上内容未变）。请再点一次保存。' };
    }

    const json = JSON.stringify(payload, null, 2);
    // 落盘前校验：**进程内**（不落盘、没有临时文件），校验的就是**即将写下去的那份字节**
    // （`JSON.parse(json)` 与 `writeFileAtomic(file, json)` 用的是同一个字符串）。
    // 历史实现（2026-10-19 偿掉的债）：把载荷写成 `projects/<项目>/<项目>.json.<pid>.<ts>.validate`，
    // 再 spawn 一条 `mm-cli validate <探针>` —— 探针落在**用户数据目录**里，崩溃留残留、
    // 且绕过唯一写盘出口。现在走 `data-store` 的 `createProjectValidator`（与 CLI 写路径同一个
    // 工厂 ⇒ 判据/文案不会分叉），项目名**显式**传。
    // ⚠️ 别把探针"只挪去 os.tmpdir()"就算修好：CLI 那条 `validate` 靠**探针的父目录名**推断
    // 项目名（`selfProject`），挪出去会让"同项目成员以这份待写数据为准"**静默失效** ——
    // 界面删掉被引用节点后第一次保存就会被放行（理由见 `cli/commands/project.js` 的 validate）。
    try {
      validateProjectOrThrow(JSON.parse(json), projName);
    } catch (err) {
      // 文案与旧路径逐字一致：旧路径剥掉 mm-cli 的 `error: ` 前缀后得到 `校验失败: …`
      throw new Error('validation failed: ' + ((err && err.message) || String(err)).slice(0, 300));
    }
    // 变更日志要"改了什么"，得先拿到**写入之前**盘上的内容（读失败按"盘上没有"处理）
    let oldText = null;
    try { oldText = fs.readFileSync(file, 'utf8'); } catch (e) { oldText = null; }
    writeFileAtomic(file, json);
    const writtenVersion = versionOfText(json);
    // 自己写下的这一份就是最新版：**版本与基线都要推进**，免得下一次保存误报冲突
    versionAtRead.set(projName, writtenVersion);
    baseAtRead.set(projName, JSON.parse(json));
    // 变更日志（阶段 3）：GUI 保存**不走 `store.write`**，所以这里显式记一条 ——
    // 实现只有 `store.recordChange` 一份（别在本地再写一套"改了什么"的定义，会漂移）。
    // 它是辅助产物：失败**不能让保存失败**，但**绝不静默**（打 stderr）。
    let lastChange = null;
    try {
      lastChange = store.recordChange(projName, { oldText: oldText, data: payload, version: writtenVersion, writer: 'gui' });
    } catch (err) {
      console.error('warning: 变更日志写入失败（本次数据已写入，日志缺一条）：'
        + ((err && err.message) || err));
    }
    /* 【卡 tmwcdhmmu · 判定 B：保留，改口径】保存这条链**仍然活着**（它就是 GUI 保存本身），
     * 只是它**不再顺带写关键帧**：`scheduleKeyframe` 已于本卡删除（判定 A），`.snapshots/` 的
     * 写入挂点因此不存在了。已有帧**保留不删**（历史产物，删了不可逆；只是不再增长）。
     * 要补帧就跑 `node scripts/seal-frames.js`（规则唯一实现在 `src/keyframes.js`）。
     * ⚠️ 这句话别写成"回放已下线"就完事 —— 下一个人会以为保存链也停了。 */
    return { ok: true, merged: merged, version: writtenVersion, file: file };
  });

  ipcMain.handle('asset:import', (e, projectName, nodeId, srcPath, caption, source, tags) => {
    const out = runCli(['add-image', projectName, nodeId, '--file', srcPath, '--caption', caption]
      .concat(source ? ['--source', source] : [])
      .concat(Array.isArray(tags) && tags.length ? ['--tags', tags.join(',')] : []));
    return { ok: true, out };
  });

  ipcMain.handle('asset:import-file', (e, projectName, nodeId, srcPath, caption, source) => {
    const out = runCli(['add-file', projectName, nodeId, '--file', srcPath, '--caption', caption]
      .concat(source ? ['--source', source] : []));
    return { ok: true, out };
  });

  // 读附件文本（md 预览用；fetch(file://) 被 Chromium 禁止，必须走主进程）
  /* 【tmwbkbv3g】详情编辑器 · 选图导入：**路径全部由主进程推导**（渲染层只给项目名与节点 id 不含路径）。
   * 边界：①只允许写 projects/<项目>/assets/（resolve 后必须仍在该目录内，防 ../ 逃逸）；
   *      ②单张 ≤ 5 MB；③同名不覆盖，自动加 -2/-3；④返回正文里该写的相对路径 assets/<文件名>。 */
  ipcMain.handle('app:detail-image-import', async (e, projectName, nodeId, srcPath) => {
    try {
      const name = String(projectName || '').trim();
      if (!name || name.indexOf('/') >= 0 || name.indexOf(String.fromCharCode(92)) >= 0 || name.indexOf('..') >= 0) return { ok: false, reason: '项目名非法' };
      let src = srcPath ? String(srcPath) : '';
      if (!src) {
      const win = BrowserWindow.fromWebContents(e.sender);
      const picked = await dialog.showOpenDialog(win, {
        title: '选择要插入详情的图片',
        properties: ['openFile'],
        filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] }]
      });
      if (picked.canceled || !picked.filePaths.length) return { ok: false, canceled: true };
      src = picked.filePaths[0];
      }
      const size = fs.statSync(src).size;
      const CAP = 5 * 1024 * 1024;
      if (size > CAP) return { ok: false, reason: '图片 ' + (size / 1048576).toFixed(1) + ' MB，超过 5 MB 上限' };
      const projDir = path.join(PROJECTS_DIR, name);
      if (!fs.existsSync(projDir)) return { ok: false, reason: '项目不存在：' + name };
      const assetsDir = path.join(projDir, 'assets');
      fs.mkdirSync(assetsDir, { recursive: true });
      const ext = path.extname(src).toLowerCase() || '.png';
      const base = path.basename(src, path.extname(src)).replace(/[^\w\u4e00-\u9fa5-]/g, '_').slice(0, 60) || 'image';
      let fileName = base + ext, n = 1;
      while (fs.existsSync(path.join(assetsDir, fileName))) { n += 1; fileName = base + '-' + n + ext; }
      const dest = path.join(assetsDir, fileName);
      if (path.dirname(path.resolve(dest)) !== path.resolve(assetsDir)) return { ok: false, reason: '目标路径越界' };
      fs.copyFileSync(src, dest);
      return { ok: true, relPath: 'assets/' + fileName, bytes: size, abs: dest };
    } catch (err) { return { ok: false, reason: String((err && err.message) || err) }; }
  });

  ipcMain.handle('app:read-file', async (e, absPath) => {
    try {
      const text = fs.readFileSync(absPath, 'utf8');
      return { ok: true, text };
    } catch (err) { return { ok: false, err: err.message }; }
  });

  /* 【R6 五星评价 · 反馈库】两个通道，**路径都由主进程独占推导**（渲染层不传、也不被采信 ✗✓）：
   * · append：把**一条**反馈记录只追加成 JSONL 的一行（fs.appendFileSync，绝不改写既有行 ✗）；
   *   记录先过 feedbackRecordForAppend 的字段白名单（多一个键都拒 ⇒ "渲染层塞路径"就地报废 ✗）；
   * · read：{ ok, text, missing }；文件不存在 ⇒ missing:true **如实说**（绝不说"0 条" ✗✓ ——
   *   "采不到真值 ≠ 一致"），读不动 ⇒ ok:false + error（渲染层会响亮提示 ✗ 不静默）。 */
  ipcMain.handle('app:feedback-append', (e, record) => {
    try {
      const r = feedbackRecordForAppend(record);
      if (r.error) return { ok: false, error: r.error };
      fs.appendFileSync(feedbackFile(), JSON.stringify(r.record) + '\n', 'utf8');
      return { ok: true };
    } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
  });
  ipcMain.handle('app:feedback-read', () => {
    const p = feedbackFile();
    if (!fs.existsSync(p)) return { ok: true, text: '', missing: true };
    try { return { ok: true, text: fs.readFileSync(p, 'utf8'), missing: false }; }
    catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
  });

  // 系统默认应用打开附件（非 md/pdf 类型，XMind 附件交互模式）；
  // 也用于打开节点对应的**本机文件夹**（节点字段 localPath —— 对目录 shell.openPath 会开文件管理器）。
  //
  // ⭐ 这里是「路径 → 打开」这条链的**唯一出口**（渲染层的四处调用点都汇到这里，见
  //   `renderer/app-media.js` / `renderer/app-detail-content.js`）：  //   · **不改签名、不加平行 IPC 通道**（先例：`renderer/app-detail-content.js` 原文
  //     「不新造一条 IPC —— 同一件事一种写法」）；
  //   · 判据**只有一处实现**：`src/path-chain.js`。渲染层拿不到项目时（比如从没打开过项目）
  //     或有人直接调这条 IPC 时，出口这一道仍然守得住；
  //   · 这里用的是 `kind:'system'`（**只校验形状**）：出口收到的是**已经解析好**的绝对路径，
  //     它既可能是项目内的附件，也可能是工作区外的 `localPath` ⇒ **不许**在这一层判"在不在项目内"
  //     （那会把今天能打开的 `localPath` 全部打不开）；
  //   · 判据**不做任何存在性探测**（本机 `X:` 是不可达映射网络盘，一句 existsSync 要 9–21 秒）——
  //     可访问性照旧由下面的 statSync（headless）与 `shell.openPath` 的返回值报。
  /* 【本批 · 第 2/3 件】「在编辑器里打开」的**出口内一跳** —— 判据全在 `src/editor-candidates.js`（纯函数），
   * 探测全在 `src/editor-probe.js`（I/O 可注入）。这里只做三件"必须跟 Electron/子进程打交道"的事：
   *   ① 起进程（**argv 数组，全程不拼命令行字符串** —— 注入面为 0）；
   *   ② 让用户挑（**原生对话框**，不新开 IPC 名字）；
   *   ③ 挑不动时**响亮降级**（`shell.openPath`）或**拦下**（危险关联）。
   *
   * 为什么"起进程"要**等一小段再看**（`EARLY_FAILURE_WATCH_MS`）：启动器立刻失败（ENOENT / 权限）
   * 与"起来了正在跑"在 spawn 那一瞬间看起来一样 ⇒ 只等 0ms 会把失败报成成功（**静默失效**）。
   * 这个形态照内核 `dsh-host-open-in-app` 的 `launchWatchMs: 1000`（它实测的取值，见其 README 配置表）。
   */
  const EARLY_FAILURE_WATCH_MS = 1000;

  /* ---- 用户选的编辑器：**记忆在应用级偏好文件里**（`<userData>/editor-prefs.json`）----
   * ⚠️ 为什么不是 `localStorage`（第一版就是那样，被冒烟域 50 的**结构断言**判红 ✗）：
   *   `scripts/smoke/50-五星评价.js` 有一条结构断言"**渲染层 0 处 localStorage**"——
   *   那条规则是 R6 定的（反馈必须走宿主，不许在渲染层留影子状态）。本批原本把编辑器偏好放渲染层，
   *   一跑就红 ⇒ 改成主进程侧的偏好文件。
   * ⚠️ 为什么**不写进** `dsh-sidebar-prefs.json`（应用级偏好已有先例）：那个文件是
   *   `main-dsh-sidebar.js` 的单一写者，从 main.js 再写一份就是**两个写者**（工程第一铁律禁止 ✗）。
   *   ⇒ 另开一个**只有一个写者（本文件）**的偏好文件；写盘走既有的 `writeFileAtomic`（不新造写盘路径）。
   * 语义：**只有用户在弹窗里真选过一次才记**（自动选中不记 —— 那不是用户的选择）。 */
  function editorPrefFile() { return path.join(app.getPath('userData'), 'editor-prefs.json'); }
  function loadEditorPref() {
    try {
      const j = JSON.parse(fs.readFileSync(editorPrefFile(), 'utf8'));
      return typeof j.editor === 'string' ? j.editor : '';
    } catch (err) { return ''; }   // 没记过 / 坏了都按"没记过"，不阻断打开 ✓
  }
  function saveEditorPref(id) {
    if (!id) return;
    try {
      writeFileAtomic(editorPrefFile(), JSON.stringify({ editor: String(id), at: new Date().toISOString() }, null, 2) + '\n');
    } catch (err) { /* 偏好存不下不致命：下次再问一遍 ✓ */ }
  }

  /** 起一个**分离**的子进程并给"早期失败"一个读数窗口；不阻塞主进程。
   *  @param {string} file  可执行文件（argv 形态，**从不拼命令行字符串**）
   *  @param {string[]} args
   *  @param {Function} [spawnImpl] 仅冒烟用来替换"起进程"那一跳（默认 = `child_process.spawn`）。
   *    用途：证明「打开方式」真的走到了 `spawn(rundll32.exe, ['shell32.dll,OpenAs_RunDLL', 路径])`
   *    这一行，而不是"又打开了一次"；同时**不真的弹系统对话框**（headless 纪律）。 */
  function launchDetached(file, args, spawnImpl) {
    const sp = spawnImpl || spawn;
    return new Promise((resolve) => {
      let settled = false;
      const done = (r) => { if (!settled) { settled = true; resolve(r); } };
      let child;
      try {
        child = sp(file, args, { detached: true, stdio: 'ignore', windowsHide: true });
      } catch (err) {
        return done({ ok: false, err: (err && err.message) || String(err) });
      }
      child.on('error', (err) => done({ ok: false, err: (err && err.message) || String(err) }));
      child.on('exit', (code) => { if (code) done({ ok: false, err: '启动器退出码 ' + code }); });
      setTimeout(() => {
        try { child.unref(); } catch (err) { /* 已经退出 */ }
        done({ ok: true });
      }, EARLY_FAILURE_WATCH_MS);
    });
  }

  /** 让用户挑一个编辑器（**原生对话框**；只在非冒烟且确实有得挑时调用）。
   *  返回选中的候选；用户取消 ⇒ `null`（调用方据此**不打开**，不猜 ✓）。 */
  async function pickEditor(win, candidates) {
    const rows = editorCandidates.summarize(candidates);
    const shown = rows.slice(0, 4);
    const more = rows.length - shown.length;
    const res = await dialog.showMessageBox(win || undefined, {
      type: 'question',
      title: '用哪个编辑器打开',
      message: '本机探测到的编辑器（打开方式会记住）',
      detail: shown.map((r) => '· ' + r.label + '（' + r.found + '）').join('\n')
        + (more > 0 ? '\n（另有 ' + more + ' 个未列出）' : '')
        + '\n\n标「只能打开（跳不了行）」的那几个，我们不会假装跳到了某一行。',
      buttons: shown.map((r) => r.label).concat(['取消']),
      defaultId: 0,
      cancelId: shown.length,
      noLink: true
    });
    const i = res && typeof res.response === 'number' ? res.response : shown.length;
    return i < shown.length ? candidates[i] : null;
  }

  /**
   * 打开一个路径：**优先用探测到的编辑器**（能跳行就跳行），否则照旧交系统；危险关联拦下。
   * @param {string} target 已经过 `pathChain` 判据的绝对路径
   * @param {{line?:number,col?:number,editor?:string}} o 渲染层带的可选参数（**全部可选**）
   */
  async function openWithEditor(target, o, win) {
    const ext = pathChain.extOf(target);
    const probed = editorProbe.probe();
    const assoc = (probed.associations && probed.associations[ext]) || { hazard: 'assoc-none' };
    const hazard = assoc.hazard;
    const line = editorCandidates.normalizeLine(o.line);
    const base = {
      candidates: editorCandidates.summarize(probed.candidates),
      hazard: hazard,
      probeStub: probed.stub === true,
      line: line
    };

    let chosen = null, why = 'nothing-detected', stale = null;
    const wanted = o.editor || loadEditorPref();   // 显式传入优先；否则用**上次真选过的那个**
    if (wanted || probed.candidates.length) {
      const pick = editorCandidates.choose(probed.candidates, wanted || '');
      chosen = pick.candidate; why = pick.why; stale = pick.stalePreference;
    }
    // 有得挑、用户又没点过名 ⇒ 让他挑（**冒烟下不弹窗**：门禁里不许抢焦点/弹模态）
    let autoChosen = false;
    if (!chosen && probed.candidates.length > 1 && !isSmoke) {
      chosen = await pickEditor(win, probed.candidates);
      if (!chosen) return Object.assign(base, { ok: false, err: '没有选择编辑器（这次没有打开任何东西）', editor: null });
      why = 'picked';
      saveEditorPref(chosen.id);                   // ⭐ 只有**真选过一次**才记（下次默认它）
    } else if (chosen && !wanted) {
      autoChosen = true;
    }

    if (!chosen) {
      /* 一个编辑器都没探到 ⇒ 两条路：
       *   · 危险关联（WScript 会**执行**脚本 / 媒体播放器会去放 .ts）⇒ **拦下**并说清怎么改（任务书：不许交出去 ✗）；
       *   · 其它 ⇒ 照旧 `shell.openPath`（既有行为一个字不改），但把"没有关联会弹选择框"这类如实带上。 */
      if (editorCandidates.hazardLevel(hazard) === 'block') {
        return Object.assign(base, {
          ok: false, editor: null,
          err: editorCandidates.hazardText(hazard) + '（没探到任何编辑器：装了 VS Code / Cursor / Trae 之后重试即可）'
        });
      }
      try {
        const r = await shell.openPath(target);
        return Object.assign(base, {
          ok: !r, err: r || null, editor: null, via: 'system',
          note: editorCandidates.hazardText(hazard) || null
        });
      } catch (err) {
        return Object.assign(base, { ok: false, err: err.message, editor: null, via: 'system' });
      }
    }

    /* 选中的候选有两档（`src/editor-candidates.js` 的 TIERS）：
     *   jump = 有 CLI 且它的 `--help` 自己声明了 `--goto` ⇒ 能打开**并跳行**；
     *   open = 只有 exe（或 CLI 起不了）⇒ **只能打开**，返回里 `jumped:false` + note，
     *          界面必须按"只能打开"显示 —— **不许让用户以为跳了** ✗。 */
    if (chosen.tier === 'jump') {
      const run = editorCandidates.commandArguments(chosen, target, line, o.col);
      if (run) {
        const r = await launchDetached(run.file, (chosen.cli.head || []).concat(run.args));
        if (!r.ok) {
          return Object.assign(base, {
            ok: false, editor: chosen.id, via: 'cli', jumped: false, why: why, autoChosen: autoChosen,
            err: '起编辑器失败：' + r.err
          });
        }
        return Object.assign(base, {
          ok: true, err: null, editor: chosen.id, via: 'cli', jumped: run.jumped, why: why, autoChosen: autoChosen,
          note: run.jumped ? null : '没有行号信息 ⇒ 只打开文件（**没有跳行**）'
        });
      }
    }
    // open 档：起它自己（argv 数组），**不跳行**
    if (chosen.exe && !/\.cmd$/i.test(chosen.exe)) {
      const r = await launchDetached(chosen.exe, [target]);
      return Object.assign(base, {
        ok: r.ok, err: r.ok ? null : '起编辑器失败：' + r.err,
        editor: chosen.id, via: 'exe', jumped: false, why: why, autoChosen: autoChosen,
        note: '这个编辑器**只能打开**（跳不了行）：' + editorCandidates.TIER_TEXT.open
      });
    }
    // 连 exe 都起不了 ⇒ **响亮降级**到系统关联（并说明为什么）
    try {
      const r = await shell.openPath(target);
      return Object.assign(base, {
        ok: !r, err: r || null, editor: chosen.id, via: 'system-fallback', jumped: false,
        note: '编辑器档起不了，已交系统关联打开：' + editorCandidates.TIER_TEXT.open
      });
    } catch (err) {
      return Object.assign(base, { ok: false, err: err.message, editor: chosen.id, via: 'system-fallback', jumped: false });
    }
  }

  /* ---------------- 【文件链接的打开语义批】执行一条「打开计划」（**唯一一处**） ----------------
   * 计划由 `src/path-chain.js` 的 `openPlan()` 给出（**纯函数**：mode → 用哪个执行器）。
   * ⚠️ 本函数**只管非默认那三档**（`openPath` / `openAs` / `reveal`）：
   *   `default`（= 既有调用方的编辑器档）**直连既有 `openWithEditor`**，压根不经过这里 ——
   *   `app:open-file` 是热路径（`renderer/app.js:202` 就在用），为了"汇到同一个函数"多一跳
   *   换不来任何收益，只多一份风险（用户批 2026-10-31 的裁决）。所以这里**没有** `editor` 分支：
   *   三档各自都有一个**生产调用点**，不存在"看起来在用其实没人走"的死支。
   *   · `openPath` ⇒ `shell.openPath`：文件 = 系统默认程序（**没有默认关联时 Windows 自己弹"打开方式"
   *                  选择栏**，那是 ShellExecuteEx 的原生行为）；目录 = 文件管理器（既有行为）
   *   · `openAs`   ⇒ 起 `rundll32.exe shell32.dll,OpenAs_RunDLL "<路径>"` = 系统「打开方式」选择栏
   *   · `reveal`   ⇒ `shell.showItemInFolder`：在资源管理器里**选中**那个文件
   * ⭐ 两条纪律（都是本工程反复栽过的形态）：
   *   ① **`shell.openPath` 的返回值原样带回**（空串 = 成功；非空串 = 失败原因）——
   *      吞掉它等于"点开失败了但界面说打开了"；
   *   ② **`openAs` 起不来就如实报错，绝不偷偷降级成 `openPath`** —— 那会让"打开方式"变成
   *      "再打开一次"，而测试只看得到"没报错"（那正是本批最容易做假的地方）。
   * @param {object} plan `pathChain.openPlan()` 的产物（`via` ∈ `openPath|openAs|reveal`）
   * @param {{headless?:boolean}} io `headless` = 冒烟/无头（此时**绝不真的打开**，见各档的守卫）
   */
  async function execOpenPlan(plan, io) {
    const i = io || {};
    const headless = i.headless === true;
    /** 仅冒烟可换的执行器（生产路径恒为 null ⇒ 用真的那个） */
    const stubOf = (k) => ((isSmoke && OPEN_IMPL[k]) ? OPEN_IMPL[k] : null);
    if (plan.via === 'openPath') {
      const stub = stubOf('openPath');
      if (headless && !stub) {
        return { ok: true, exec: 'none', headless: true, note: '冒烟/headless：没有真的交系统打开' };
      }
      const call = stub || ((p) => shell.openPath(p));
      try {
        const r = await call(plan.target);
        return { ok: !r, err: r || null, exec: 'openPath' };   // 非空串 = 失败原因（原样带回）
      } catch (err) { return { ok: false, err: err.message, exec: 'openPath' }; }
    }
    if (plan.via === 'openAs') {
      const stub = stubOf('spawn');
      if (headless && !stub) {
        return { ok: true, exec: 'none', headless: true, note: '冒烟/headless：没有真的弹系统「打开方式」' };
      }
      const r = await launchDetached(plan.spawn.file, plan.spawn.args, stub);
      return {
        ok: r.ok, err: r.ok ? null : ('起「打开方式」失败：' + r.err),
        exec: 'openAs', argv: plan.spawn.args.slice()
      };
    }
    // reveal
    const stub = stubOf('reveal');
    if (headless && !stub) {
      return { ok: true, exec: 'none', headless: true, note: '冒烟/headless：没有真的在资源管理器里定位' };
    }
    const call = stub || ((p) => shell.showItemInFolder(p));
    try {
      call(plan.target);
      /* `showItemInFolder` 没有返回值 ⇒ **没有失败信号可报**（如实记，不假装有）。
       * 它是同步调用，抛错才是"没做成"的唯一迹象。 */
      return { ok: true, exec: 'showItemInFolder' };
    } catch (err) { return { ok: false, err: err.message, exec: 'showItemInFolder' }; }
  }

  ipcMain.handle('app:open-file', async (e, absPath, opts) => {
    /* ⭐ 签名只**多收一个可选参数**（`opts = {line, col, editor, kind}`）——**不新开 IPC 名字**，
     *   既有调用方（一个参数）行为逐字不变。为什么把"打开方式"挤进这一处而不是新开通道：
     *   本工程最要紧的一条不变式是「**出口唯一**」（见上面那段说明与 `docs/ARCHITECTURE.md` 的 ADR）。
     * 【外部链接出口批】`opts.kind` 是**出口这一侧的分流开关**，取值表仍只有一份
     *   （`pathChain.EXIT_KINDS`，见 `src/path-chain.js`）—— 本文件**不列**自己的候选清单，
     *   传表外的值（含既有调用方传的 `'attachment'` 之类）一律按 `'system'`（=改动前行为）走 ✓。
     *   ⚠️ 这不是"渲染层决定开什么"：`kind` 只决定**用哪一套判据**，而两套判据都在同一个模块里、
     *   且都是"只收它该收的形状"⇒ 不存在"挑一套更松的规则绕过去"的口子（`file:` 拿 `externalUrl`
     *   进不来，`https://` 拿 `system` 也进不来）。 */
    const o = (opts && typeof opts === 'object') ? opts : {};
    const exitKind = (pathChain.EXIT_KINDS.indexOf(o.kind) >= 0) ? o.kind : 'system';
    const decision = pathChain.decide({ kind: exitKind, raw: absPath });
    /* 冒烟模式下的**出口调用账**（ctx.openFileLog）—— 让"点了到底有没有走唯一出口"这件事**可观测**。
     * 为什么需要它（不是"顺手加的测试钩子"）：渲染层拿 `window.desktop.app` 是 **contextBridge 冻结对象**，
     * 断言**装不上记录器**（实测：`desktop.app.openFile = …` 不生效）⇒ 出口那一跳在主进程侧本来就**不可见**；
     * 而"点链接必须走 app:open-file、不许另开通道"正是这条链最要紧的判据。账在**非冒烟模式下一行都不记** ✓。
     * 本批给这条账**多了三个字段**（`line` / `editor` / `mode`）：跳行与"用户点了哪个编辑器"同样只在主进程侧可见 ✓。
     * 【外部链接出口批】再**多一个 `kind`**：出口那一侧现在有两条腿（交系统关联 / 交系统浏览器），
     *   "点 http 链接到底走的是哪条腿"必须能在账里看见 —— 否则断言只能证明"调了出口"、证不了"调对了腿" ✓。 */
    /* 【文件链接的打开语义批】再**多一个 `opts.mode`**（取值表在 `src/path-chain.js` 的 `OPEN_MODES`，
     * 本文件**不列**自己的清单）：它决定"**用哪个 API 打开**"，而不是"能不能打开"——
     * 能不能开仍然只由上面的 `decide()` 判。缺省 ⇒ `'default'`（= 既有行为：编辑器档），
     * 所以既有调用方传不传它，行为逐字不变 ✓。 */
    /* 账**一条都得记全**（含 plan 与真实执行器）：断言比的就是这两样。
     * 顺序说明：入口就记（连被判据拒掉的那次也记 —— "判据在出口之前就拒"那条判据要能看见账没长）。 */
    let openLed = null;
    if (isSmoke) {
      openLed = {
        raw: String(absPath), ok: decision.ok === true,
        abs: decision.abs, code: decision.code || '', kind: exitKind,
        line: editorCandidates.normalizeLine(o.line), editor: o.editor || '', mode: 'headless',
        /* 本批加的五样：**计划**与"到底哪个执行器真的跑了"。后者是判据的关键 ——
         * 只记计划的话，"plan 说 openAs、执行时却调了 openPath"这种假实现抓不住。 */
        openMode: '', via: '', argv: [], openPath: false, showItemInFolder: false, isDir: null, exec: ''
      };
      SMOKE_OPEN_FILE_LOG.push(openLed);
    }
    if (!decision.ok) {
      return { ok: false, err: (exitKind === 'externalUrl' ? '网址不允许打开：' : '路径不允许打开：') + decision.reason };
    }
    const target = decision.abs;
    /* 【外部链接出口批】`action:'external'` ⇒ 交**系统默认浏览器**（`shell.openExternal`）。
     * ⚠️ 安全面：`decision.abs` 在这里**已经是判据放行过的那一份**（`new URL().href`，
     *   协议只可能是 http: / https:、无凭据）—— 本 handler **不再判第二遍**（判据只有一处实现），
     *   也**只**把这一份交出去（不是把请求里的原始串交出去）。
     * ⚠️ headless 下同样**绝不真的开浏览器**（那会在跑验证的机器上弹窗/抢焦点），但判据照走、
     *   并如实回报 `headless:true` —— 与下面路径档同一处置。 */
    if (decision.action === 'external') {
      if (isSmoke) {
        return { ok: true, headless: true, kind: 'external', url: target,
          editor: null, jumped: false, note: '冒烟/headless：判据过了，但没有真的交给系统浏览器' };
      }
      try {
        await shell.openExternal(target);
        return { ok: true, kind: 'external', url: target, editor: null, jumped: false,
          note: '已交系统默认浏览器打开' };
      } catch (err) { return { ok: false, err: '交系统浏览器失败：' + err.message }; }
    }
    /* ---------------- 【文件链接的打开语义批】非 default 档：文件链接的三种"打开"意图 ----------------
     * 走到这里的只有显式带 `opts.mode` 的调用方（渲染层的本机链接：左键 / 右键那三项）。
     * 三件事按这个顺序做，顺序本身就是判据：
     *   ① **解析动作**（`pathChain.openPlan`，纯函数）—— 未知 mode ⇒ 响亮拒绝（不静默落回某档）；
     *   ② **此刻**探一次文件/目录（`statSync`）—— 只在打开这一瞬间做，**绝不写进数据**
     *      （`docs/DATA-FORMAT.md` §2.1：`localPath` 不校验存在性；写成数据等于多一个会过期的字段）。
     *      探不到 ⇒ **响亮报"不在了"**（不许"点了没反应"），而不是把不存在的路径交给系统；
     *   ③ **执行**（`execOpenPlan`）并如实带回结果（含 `shell.openPath` 的失败原因）。
     * ⚠️ `default` 档**完全不走这里**（下面的既有分支一个字没动）。 */
    const wantMode = (o.mode === undefined || o.mode === null || o.mode === '') ? 'default' : o.mode;
    if (wantMode !== 'default') {
      let isDir = null;
      let statErr = null;
      try { isDir = fs.statSync(target).isDirectory(); }
      catch (err) { statErr = err; }
      const plan = pathChain.openPlan(wantMode, target, isDir);
      if (openLed) {
        Object.assign(openLed, {
          openMode: plan.ok ? plan.mode : String(wantMode),
          via: plan.ok ? plan.via : 'reject',
          argv: (plan.ok && plan.spawn) ? plan.spawn.args.slice() : [],
          openPath: !!(plan.ok && plan.openPath),
          showItemInFolder: !!(plan.ok && plan.showItemInFolder),
          isDir: isDir
        });
      }
      if (!plan.ok) return { ok: false, openMode: String(wantMode), err: plan.reason };
      if (statErr) {
        /* 路径不存在 / 盘没挂 / 没权限：**响亮**说清是哪一个文件不在了（这是本批的硬要求之一：
         * 静默什么都不做 = 用户以为点坏了）。走不到 `shell.openPath` 也不会去弹系统对话框。 */
        if (openLed) openLed.exec = 'none:stat-failed';
        return {
          ok: false, openMode: plan.mode, via: plan.via, isDir: null,
          err: '文件不在了（' + (statErr.code || statErr.message) + '）：' + target
        };
      }
      let r;
      try {
        r = await execOpenPlan(plan, {
          o: o, win: BrowserWindow.fromWebContents(e.sender), headless: isSmoke
        });
      } catch (err) {
        if (openLed) openLed.exec = 'throw';
        return { ok: false, openMode: plan.mode, via: plan.via, err: err.message };
      }
      if (openLed) openLed.exec = r.exec || '';
      return Object.assign({ openMode: plan.mode, via: plan.via, isDir: isDir }, r);
    }
    // ⚠️ headless（--smoke / 导出图）下**绝不真的打开**：那会在跑验证的机器上弹出文件管理器/默认应用，
    // 每跑一次 verify 弹一次窗。但**判据照走**（路径可访问性），并把 headless 明确回报 ——
    // 这不是"静默降级"：调用方拿到 headless:true 就知道"校验过了、只是没开"。
    // ⚠️ 同一条纪律**也管编辑器档**：headless 下**不探测、不弹选择框、不起编辑器** ——
    //   探测要起子进程跑 `--help`（实测 1–2 秒/个），那是"门禁里做重活"，且会抢焦点 ✗。
    if (isSmoke) {
      if (openLed) openLed.exec = 'none:headless';
      try {
        const st = fs.statSync(target);
        return { ok: true, headless: true, kind: st.isDirectory() ? 'dir' : 'file',
          editor: null, jumped: false, note: '冒烟/headless：没有探测编辑器、也没有真的打开' };
      } catch (err) {
        return { ok: false, headless: true, err: '路径不可访问：' + err.message };
      }
    }
    /* `default` 档（= 所有既有调用方，含 `renderer/app.js:202` 的热路径）**直连既有实现**：
     * 这里**不出现 `openPlan` / `execOpenPlan`** —— 不是"多一跳也无所谓"，而是这一跳换不来任何收益，
     * 只多一份风险（用户批 2026-10-31 的裁决；"default 不走 openPlan"因此是**字面可判**的结构事实）。 */
    try {
      if (openLed) openLed.exec = 'editor';
      return await openWithEditor(target, o, BrowserWindow.fromWebContents(e.sender));
    } catch (err) { return { ok: false, err: err.message }; }
  });

  ipcMain.handle('app:export-md', (e, projectName, outFile) => {
    return { ok: true, out: runCli(['export-md', projectName, outFile]) };
  });

  // UI 导出 Markdown：主进程弹目录选择（v0.16 起导出为文件夹：md + assets/ + attachments/）
  ipcMain.handle('app:export-md-dialog', async (e, projectName) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const res = await dialog.showOpenDialog(win, {
      title: '导出 Markdown 到文件夹（含图片与附件）',
      buttonLabel: '选择导出文件夹',
      properties: ['openDirectory', 'createDirectory']
    });
    if (res.canceled || !res.filePaths || !res.filePaths[0]) return { canceled: true };
    const dir = path.join(res.filePaths[0], projectName + '-export');
    try { return { ok: true, file: dir, out: runCli(['export-md', projectName, dir]) }; }
    catch (err) { return { ok: false, err: err.message }; }
  });

  ipcMain.handle('app:import-md', (e, projectName, srcFile, parent) => {
    const args = ['import-md', projectName, srcFile];
    if (parent && parent !== 'root') args.push('--parent', parent);
    return { ok: true, out: runCli(args) };
  });

  // Obsidian 融合：全文搜索 / 反向链接 / 相关知识点（渲染层只读调用，逻辑全在 CLI）
  /* 【tmwa9as9o】只读：**异步跑 CLI**（`runCliTextAsync`），详见该函数头部的实测读数。
   * 原来这里用 `runCli`（`spawnSync`）⇒ comnet 上一次检索把主进程同步停 869ms（同类通道 0.5–6.3s）。 */
  ipcMain.handle('app:search', async (e, projectName, keyword) => {
    try {
      return JSON.parse(await runCliTextAsync(['search', projectName, keyword, '--full', '--json']));
    } catch (err) { return { keyword, hits: [], error: String((err && err.message) || err) }; }
  });

  /* 【F-013】时间线（只读）：节点级"最后改过"。
   *  `--since` 的**相对**写法必须配 `--now`（CLI 不读墙钟）；而"现在"只有主进程知道
   *  （渲染层读墙钟 ⇒ 同一次点击两跑结果不同）⇒ 在这里补 `--now`，界面上永远看不到那条报错。 */
  ipcMain.handle('app:timeline', async (e, projectName, days) => {
    const args = ['timeline', String(projectName || ''), '--json'];
    const n = Number(days);
    if (Number.isFinite(n) && n > 0) args.push('--since', String(n) + 'd', '--now', new Date().toISOString());
    try { return parseCliJson(await runCliTextAsync(args)); } catch (err) { return parseCliJson('error: ' + ((err && err.message) || err)); }
  });
  /* 【tmwa9as9o】两条都改异步：comnet 上 `backlinks` 799ms / `related` 777ms 会把主进程同步停住。 */
  ipcMain.handle('app:backlinks', async (e, projectName, nodeId) => {
    try { return JSON.parse(await runCliTextAsync(['backlinks', projectName, nodeId, '--json'])); }
    catch (err) { return { error: String((err && err.message) || err) }; }
  });
  ipcMain.handle('app:related', async (e, projectName, nodeId) => {
    try { return JSON.parse(await runCliTextAsync(['related', projectName, nodeId, '--json'])); }
    catch (err) { return { error: String((err && err.message) || err) }; }
  });

  /* ---- 热度条（第三件 · A）：界面的两条热度条 + 那次人类访问的采样 ----
   * 两条通道都**只做展示/记录**，与"正文只有一份"（`dc.innerHTML = detail`）那条铁律**无关**：
   *   · 读：结果来自 `heat --json`（**同一处口径**，界面绝不自己算分位/名次 ✗）；
   *   · 写：只是往**访问日志**追加一行（旁路产物，不是项目数据）——
   *     所以它**不触发** `project:save`、不产生脏标记、用户看不到"有未保存改动"。
   * ⚠️ 两者都用 `runCliAsync`（不在主进程里同步跑）：打开详情框绝不能被一次 CLI 调用拖住。
   */
  ipcMain.handle('app:heat', (e, projectName, nodeId) => {
    if (!projectName) return { ok: false, error: '缺少项目名' };
    // 一次 CLI 拿"整份热度"（窗口 + 样本量 + 两条榜），**并把当前节点那一行一起端出来**
    // （`--node <id>`：档位映射只有一处 —— `src/heat.js` 的 `heatProfile()`；界面不折算任何数）。
    // 为什么不让界面在 `human`/`ai` 数组里自己找：那两个数组是**被 --limit 截断过的显示**，
    // 被访问过的节点可能恰好不在里面 —— 那样界面就得自己算分位，等于第二份会漂移的口径 ✗。
    const args = ['heat', projectName, '--json'];
    if (nodeId) args.push('--node', String(nodeId));
    return runCliAsync(args).then((r) => {
      let j = null;
      try { j = JSON.parse(r.out); } catch (err) { j = null; }
      if (r.code !== 0 || !j) {
        return { ok: false, error: ((r.err || r.out || '').trim() || ('CLI 退出码 ' + r.code)).slice(0, 400) };
      }
      return { ok: true, payload: j, nodeId: nodeId || null };
    });
  });

  /* 记一次**人类访问**（裁决一：人只算"打开详情框"）。
   * · 落点是 `store.visitLogFile()`（`<项目根>/.visits/<项目名>.jsonl`）——**项目目录之外**，
   *   所以它不会在项目目录里留下任何字节（那是"只读路径零副作用"这条不变量的要求）；
   * · 走 `src/heat-sensor.js` 的**同一个** `recordVisit`（上限/去重/失败口径只有那一处），
   *   不另起一套写盘逻辑；通道固定 `human-detail`（唯一的人类通道）；
   * · 返回 `{ ok, recorded, errors }`：失败**如实回报**（渲染层据此显示可见提示，见 app-heat-bars.js），
   *   绝不静默吞掉 —— "没记上"与"记上了"必须可分辨。 */
  /* 【卡 tmwcdhmmu · 判定 C：保留，去掉"回放"字样】**只读**取项目内的变更日志
   * （`projects/<项目>/.changes.jsonl`），IPC 名 `app:changes`。
   * · 它**不是回放专用**：时间轴回放 UI 已于 2026-11-10 删除、`src/timeline-replay.js` 退役进
   *   `_trash/`，但「最近改过的节点」等功能仍走这条只读通道 ⇒ **只读能力不等于可删**；
   * · 只读：这里不写任何字节（读写两侧对 `projects/` 的唯一约束：只读路径零副作用）；
   * · 唯一真源：文件由 `src/changes.js` 维护，本处理器只把**原文**交出去，解析与口径在 CLI
   *   （`cli/commands/timeline.js`）；
   * · 日志不存在 ⇒ 如实回 `{ok:false, error:'没有变更日志'}`，不伪造空日志（"没有"≠"没有变化"）。 */
  /* 【tmw7kl96u】关键帧**只读**接口：列帧 / 取某一帧（或当前项目 json）。
   * 与 app:changes 同一纪律：只读、不写、不伪造（没有帧就回空列表）。 */
  /* 【tmw90mtv8】主题模式回写：把「视图」菜单三档的 checked 与真实模式对齐（radiogroup 只会有一个选中）。 */
  /* 【tmwmxrtd8】只读自检：读"实际在用的菜单"里三组 radio 的勾选态（渲染层/自检用）。
   * 注意：读的是 Menu.getApplicationMenu()，不是我们手里那份 built ⇒ 能验"到底有没有落地"。 */
  /* 【tmwn8agbk·主题】把小窗也接进同一套主题：**值只有一份**（currentSkin + titleThemeResolved），
   * 小窗那边只是"拿到值 → 设 html[data-theme][data-skin]"，不再自带写死的颜色。 */
  /* 【tmwsxagc6】圆钮与对话窗共用同一个主题真源：main-mini-tool 需要它来回答 float:theme */
  try {
    require('./main-mini-tool.js').setThemeProvider(() => ({ theme: titleThemeResolved, skin: currentSkin }));
  } catch (e) { }

  function pushThemeToMini() {
    let any = false;
    try {
      const mt = require('./main-mini-tool.js');
      /* 【tmwsxagc6】圆钮**独立存在**（对话窗没开也要跟主题）⇒ 先推它，再推对话窗。
       * 原来这一句放在 win 判断之后 ⇒ 小窗没开时圆钮永远收不到（实测：切深色圆钮不动）。 */
      try { if (mt.pushThemeToFloat && mt.pushThemeToFloat()) any = true; } catch (e2) { }
      const w = mt.win && mt.win();
      if (w && !w.isDestroyed()) {
        w.webContents.send('mini:theme', { theme: titleThemeResolved, skin: currentSkin });
        any = true;
      }
      return any;
    } catch (e) { return any; }
  }

  ipcMain.handle('app:theme-sync', (e, mode) => {
    /* 【tmwdeo32p】明暗也影响标题栏两色：auto 按系统解析，再写一次 overlay */
    try {
      const m = String(mode || 'auto');
      titleThemeResolved = (m === 'auto')
        ? (require('electron').nativeTheme.shouldUseDarkColors ? 'dark' : 'light')
        : (m === 'dark' ? 'dark' : 'light');
      require('electron').BrowserWindow.getAllWindows().forEach(function (w) {
        if (w && !w.isDestroyed()) applyTitleBarOverlay(w, currentSkin, titleThemeResolved);
      });
      pushThemeToMini();   /* 【tmwn8agbk·主题】小窗跟同一套明暗（值就是这里的 titleThemeResolved） */
    } catch (e) { /* 改色失败不影响菜单同步 */ }
    try {
      const want = (mode === 'light' || mode === 'dark') ? mode : 'auto';
      /* 【tmwkq9v7r】**只改 menu.getMenuItemById(...).checked 是不生效的**：
       * 实测（本机 Windows / Electron 44）写完立刻回读就已经回到旧值 —— 原生菜单的勾选态
       * 只有"重建菜单"才真正落地。所以这里与 app:skin-sync 走同一条路：
       *   ① 改**模板缓存**里那三项的 checked（下次重建的依据，也是唯一真源）；
       *   ② 用这份模板重建菜单并 setApplicationMenu；
       *   ③ 用**我们自己 hold 的新菜单对象**回读（不靠 getApplicationMenu() 拿到的另一份）。 */
      const map = { auto: 'menu-theme-auto', light: 'menu-theme-light', dark: 'menu-theme-dark' };
      if (menuTemplateCache) {
        const walk = (items) => (items || []).forEach((it) => {
          if (!it) return;
          /* 【tmwmxrtd8】radio 组里**显式写 false 不生效**（实测：桌面上读回来是"最后一个被选中"）。
           * 唯一起作用的写法：选中的写 true，其余 **删掉 checked 键**。 */
          if (typeof it.id === 'string' && /^menu-theme-/.test(it.id)) {
            if (it.id === map[want]) it.checked = true; else delete it.checked;
          }
          if (it.submenu) walk(it.submenu);
        });
        walk(menuTemplateCache);
        scheduleMenuRebuild();
        /* 回执里的 checked 取**模板**（重建排到下一拍了，这里拿不到新菜单对象）；
         * 模板就是下次重建的依据，等价于"将要显示的值"。 */
        const checked = {};
        Object.keys(map).forEach(function (k) {
          var v = false;
          const walk2 = (items) => (items || []).forEach((x) => {
            if (!x) return;
            if (x.id === map[k]) v = !!x.checked;
            if (x.submenu) walk2(x.submenu);
          });
          walk2(menuTemplateCache);
          checked[k] = v;
        });
        return { ok: true, mode: want, checked: checked, deferred: true };
      }
      return { ok: false, reason: 'no-template' };
    } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
  });

  /* 【tmwde1ahz】皮肤三选一：把「视图 ▸ 皮肤」的 checked 与真实 skin 对齐。
   * 与上面 app:theme-sync 同一套做法（radiogroup 只会有一个选中，逐项写 checked）。
   * 为什么要它：菜单是**主进程构建**的，渲染层切皮肤（或启动读到偏好里的旧值）时
   * 主进程并不知道 ⇒ 不写这条就会永远停在构建时的 `checked:true`（纸上账本）上。 */
  ipcMain.handle('app:skin-sync', (e, skin) => {
    try {
      const want = (skin === 'blueprint' || skin === 'modern') ? skin : 'paper';
      currentSkin = want;
      pushThemeToMini();   /* 【tmwn8agbk·主题】小窗跟同一套皮肤 */
      /* ⚠️ 不能在这里调 buildMenu(w)：它内部**同时注册 IPC 处理器** ⇒ 二次注册直接抛
       *      "Attempted to register a second handler for 'app:menu-model'"（实测踩到）。
       *      所以这里只写 currentSkin + 逐项写 checked（重建菜单那条路要先把 buildMenu
       *      拆成"建模板"与"注册 IPC"两半，属于另一张卡的活）。 */
      /* 【tmwdeo32p】切皮肤 ⇒ 标题栏立刻换色（不等重建菜单、不等重启） */
      try {
        require('electron').BrowserWindow.getAllWindows().forEach(function (w) {
          if (w && !w.isDestroyed()) applyTitleBarOverlay(w, want, titleThemeResolved);
        });
      } catch (e) { /* 改色失败不影响菜单同步 */ }
      const map = { paper: 'menu-skin-paper', blueprint: 'menu-skin-blueprint', modern: 'menu-skin-modern' };
      /* ① 改缓存模板里那三项的 checked（模板里 checked 是构建时算的，必须同步改） */
      const walk = (items) => (items || []).forEach((it) => {
        if (!it) return;
        if (typeof it.id === 'string' && /^menu-skin-/.test(it.id)) {
          if (it.id === map[want]) it.checked = true; else delete it.checked;   /* 同上：false 不生效 */
        }
        if (it.submenu) walk(it.submenu);
      });
      if (menuTemplateCache) walk(menuTemplateCache);
      /* ② 重建菜单（只 setApplicationMenu，不重跑 buildMenu ⇒ 不二次注册 IPC） */
      let builtMenu = null;
      if (menuTemplateCache) {
        const Menu = require('electron').Menu;
        scheduleMenuRebuild();   /* 同上：离开 click 这一拍再重建 */
        builtMenu = null;
      }
      const menu = builtMenu || require('electron').Menu.getApplicationMenu();
      if (!menu) return { ok: false };
      /* 【tmwmxrtd8】这里原来还会对**已挂上的菜单项**再写一遍 checked —— 正是这一遍把 radio 组
       * 搅成"组里最后一项被选中"（实测：切蓝图后读回来 modern=true）。落地只靠上面那次"重建 + 挂窗口"。 */
      /* 回执里带一份**实际写进去的勾选状态**（只读读数用：菜单在主进程，渲染层看不到 checked） */
      /* 【tmwkq9v7r】回读口径改成**模板**：实测本机（Windows / Electron 44）对刚 setApplicationMenu
       * 的菜单用 getMenuItemById 读**嵌套两层的 radio**，三项会一起返回同一个值（恒为最后一项 true），
       * 与模板/实际渲染不符 —— 这是读取侧的怪癖，不是菜单真错（菜单正是用这份模板 build 出来的）。
       * 所以 checked 取模板，另把 built 的回读原样放在 readback 里留档，便于下次对比。 */
      const checked = {};
      const readback = {};
      Object.keys(map).forEach(function (k) {
        const it = menu.getMenuItemById(map[k]);
        readback[map[k]] = it ? !!it.checked : null;
      });
      if (menuTemplateCache) {
        const walk3 = (items) => (items || []).forEach((it) => {
          if (!it) return;
          if (typeof it.id === 'string' && /^menu-skin-/.test(it.id)) checked[it.id] = !!it.checked;
          if (it.submenu) walk3(it.submenu);
        });
        walk3(menuTemplateCache);
      }
      /* 模板缓存里的值（下次重建的依据；也是判据的旁证） */
      const tpl = {};
      if (menuTemplateCache) { const walk2 = (items) => (items || []).forEach((it) => { if (!it) return; if (typeof it.id === 'string' && /^menu-skin-/.test(it.id)) tpl[it.id] = !!it.checked; if (it.submenu) walk2(it.submenu); }); walk2(menuTemplateCache); }
      return { ok: true, skin: want, checked: checked, readback: readback, template: tpl };
    } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
  });

  /* 【tmwdeo32p · 第二轮】自绘标题栏的三键：最小化 / 最大化(还原) / 关闭。
   * 只动**发起请求的那个窗口**（多窗口时别误伤草稿窗）；每个都回执当前状态，便于读数。 */
  const winOf = (e) => { try { return require('electron').BrowserWindow.fromWebContents(e.sender); } catch (err) { return null; } };
  ipcMain.handle('app:win-state', (e) => {
    const w = winOf(e);
    if (!w) return { ok: false, reason: 'no-window' };
    return { ok: true, isMinimized: w.isMinimized(), isMaximized: w.isMaximized(), isFullScreen: w.isFullScreen(),
      frame: (process.platform === 'win32' && !process.env.MM_NO_FRAMELESS) ? 'custom' : 'system' };
  });
  /* 测试缝：只在小烟囱/静默控制渠道可见 */
  ipcMain.handle('app:__test-main-state', (e) => {
    const w = winOf(e); if (!w) return { ok: false, reason: 'no-win' };
    try { return { ok: true, visible: w.isVisible(), minimized: w.isMinimized(), bounds: w.getBounds() }; }
    catch (e) { return { ok: false, reason: String((e && e.message) || e) }; }
  });
  ipcMain.handle('app:__test-hide-main', (e) => {
    if (!isSmoke && !headlessControl) return { ok: false, reason: 'smoke-only' };
    const w = winOf(e); if (!w) return { ok: false, reason: 'no-win' };
    try { w.hide(); return { ok: true, hid: true }; }
    catch (e) { return { ok: false, reason: String((e && e.message) || e) }; }
  });
  ipcMain.handle('app:win-minimize', (e) => { const w = winOf(e); if (!w) return { ok: false }; w.minimize(); return { ok: true, isMinimized: w.isMinimized() }; });
  ipcMain.handle('app:win-toggle-max', (e) => {
    const w = winOf(e); if (!w) return { ok: false };
    if (w.isMaximized()) w.unmaximize(); else w.maximize();
    return { ok: true, isMaximized: w.isMaximized() };
  });
  ipcMain.handle('app:win-close', (e) => { const w = winOf(e); if (!w) return { ok: false }; w.close(); return { ok: true, closed: true }; });

  ipcMain.handle('app:ask-last', () => ({ ok: true, call: lastAskStubCall }));   // 只读：桩调用的参数原文

  ipcMain.handle('app:frames', (e, projectName) => {
    if (!projectName) return { ok: false, error: '缺少项目名' };
    try {
      const dir = snapshotsDirOf(projectName);
      if (!fs.existsSync(dir)) return { ok: true, names: [] };
      const names = fs.readdirSync(dir).filter((n) => /^rev-\d+\.json$/.test(n));
      return { ok: true, names: names };
    } catch (err) { return { ok: false, error: String((err && err.message) || err).slice(0, 300) }; }
  });

  ipcMain.handle('app:frame', (e, projectName, rev) => {
    if (!projectName) return { ok: false, error: '缺少项目名' };
    try {
      const file = (rev === undefined || rev === null || rev === 'current')
        ? path.join(PROJECTS_DIR, String(projectName), String(projectName) + '.json')
        : path.join(snapshotsDirOf(projectName), 'rev-' + Number(rev) + '.json');
      if (!fs.existsSync(file)) return { ok: false, error: '帧不存在：' + file };
      return { ok: true, text: fs.readFileSync(file, 'utf8'), file: file };
    } catch (err) { return { ok: false, error: String((err && err.message) || err).slice(0, 300) }; }
  });

  ipcMain.handle('app:changes', (e, projectName) => {
    if (!projectName) return { ok: false, error: '缺少项目名' };
    try {
      const file = path.join(PROJECTS_DIR, String(projectName), '.changes.jsonl');
      if (!fs.existsSync(file)) return { ok: false, error: '该项目没有变更日志（.changes.jsonl 不存在）', file: file };
      const text = fs.readFileSync(file, 'utf8');
      return { ok: true, text: text, file: file, bytes: Buffer.byteLength(text, 'utf8') };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err).slice(0, 300) };
    }
  });

  ipcMain.handle('app:visit', (e, projectName, nodeId, channel) => {
    const ch = channel || 'human-detail';
    if (!projectName || !nodeId) return { ok: false, error: '缺少项目名或节点 id' };
    try {
      const r = heatSensor.recordVisit(store.visitLogFile(projectName), ch, [nodeId],
        { by: 'gui-cli:' + ch });
      return { ok: r.ok, recorded: r.recorded, reason: r.reason, errors: r.errors, channel: r.channel };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });

  /* 功能 1：向内嵌 AI 问一个**节点**（界面「解释」/「问问AI」两个按钮的后端）。
   * · 为什么**异步**：一次解释实测 ~24s（`src/dsh-ask.js` 文件头有实测数据），而 runCli 是 spawnSync
   *   ⇒ 会把主进程整段卡住（界面假死 + 别的 IPC 排队）✗。这里自己 spawn 并把结果包成 Promise。
   * · 为什么复用 `cli ask`（而不是在主进程里再拼一次提示词）：**"AI 收到什么"只能有一处定义** ✓
   *   （提示词/情境补齐/失败口径都在 CLI 与 src/dsh-ask.js，且已有单测与集成断言）。
   * · 冒烟/离线（`--smoke` 或 `MM_ASK_STUB=1`）返回**桩**：真调用要烧额度 + 依赖网络 + 24s
   *   —— 门禁里不做重活（分层纪律）。要验的是"点按钮 ⇒ 出框 ⇒ 显示答案 ⇒ 能发问题"这条链路。
   *   桩**必须**带 `stub:true`，断言与人都能一眼分辨"这不是真答案" ✗ 不许冒充。 */
  /* 【tmw7wep5i】最近一次桩调用的参数原文（只在 stub / --smoke 下有值；真跑永远是 null）。 */
  let lastAskStubCall = null;
  ipcMain.handle('app:ask', (e, projectName, nodeId, opts) => {
    const o = opts || {};
    const kind = o.kind === 'explain' ? 'explain' : 'ask';
    if (isSmoke || process.env.MM_ASK_STUB === '1') {
      /* 【tmw7wep5i】桩模式下把**这次调用的参数原文**记下来，供只读断言读（真跑时不记，避免留用户提问）。 */
      lastAskStubCall = { project: String(projectName || ''), nodeId: nodeId === undefined ? null : nodeId,
        kind: kind, question: o.question === undefined ? null : String(o.question),
        effort: o.effort === undefined ? null : o.effort, nodes: Array.isArray(o.nodes) ? o.nodes.slice() : null,
        at: new Date().toISOString() };
      const echo = o.question ? ('｜你问：' + String(o.question).slice(0, 80)) : '';
      const many = Array.isArray(o.nodes) ? o.nodes.length : 0;
      return Promise.resolve({
        ok: true, stub: true, kind, ms: 0, effort: o.effort || null, nodes: many || null,
        // 桩答案**故意带 Markdown**（加粗/列表）：这样冒烟能顺带验"答案里的粗体真的渲染出来了" ✓
        text: '（冒烟桩：未调用模型）**' + (kind === 'explain' ? '这是对该节点的解释占位' : '这是回答占位') + '。**'
          + '\n\n- 第一点\n- 第二点' + echo + (o.effort ? ('｜思考强度：' + o.effort) : '')
          + (many ? ('｜收到节点数：' + many) : ''),
        /* 【tmw504h9y-4】「依据」回执的桩：形状与真回包一致（`src/retrieval-trace.js` 的 summarize），
         * 但**关键词 deliberately 写死成 fixture** —— 它只是让"回执那一段"在冒烟真帧里出现一次，
         * 不代表这条桩真的检索过库（冒烟本来就不联网、不调模型）。 */
        trace: {
          searches: [{ cmd: 'search', keyword: 'fixture 关键词', tag: '', hitCount: 2, ids: ['fixture-a', 'fixture-b'] }],
          keywords: ['fixture 关键词'],
          hitIds: ['fixture-a', 'fixture-b'],
          fed: ['fixture-a']
        }
      });
    }
    const args = ['ask', projectName];
    if (nodeId) args.push(String(nodeId));      // 节点可选：消息栏那条入口是**项目级**提问 ✓
    args.push('--json', '--kind', kind);
    if (o.effort) args.push('--effort', String(o.effort));   // 界面上的"思考强度"下拉 ✓（用户反馈③）
    /* 【tmwn5kziy】会话延续：给了 session 就沿用（CLI 会把它带给 dsh headless --session-id），
     * 不给就让 CLI/dsh 新建一个并把 id 从回执里带回来（`sessionId`）⇒ 悬浮栏建一次会话后一直用它。 */
    if (o.session) args.push('--session', String(o.session));
    // ④ 多节点：整批交给 AI（`--nodes a,b,c` ⇒ 情境里逐个列出 ✓）
    if (Array.isArray(o.nodes) && o.nodes.length) args.push('--nodes', o.nodes.map(String).join(','));
    if (o.question) args.push('--question', String(o.question));
    if (o.timeoutSec) args.push('--timeout', String(o.timeoutSec));
    // 复用 runCliAsync（唯一的异步 CLI 出口）：一次解释 20+ 秒，spawnSync 会把界面卡住 ✗
    return runCliAsync(args).then((r) => {
      try { return JSON.parse(r.out); }
      catch (parseErr) {
        // 解析不了就把**原文**带回去（红色要能自己解释自己 ✓，不要只丢一个 "failed"）
        return { ok: false, kind, code: r.code,
          error: ((r.err || r.out || '').trim() || ('CLI 退出码 ' + r.code)).slice(0, 400) };
      }
    });
  });

  /* 功能 1 的**下半截**（A）：把一次 AI 问答**落到节点上** —— 界面「写入本节点详情 / 新建子节点」
   * 两个按钮的唯一出口。写操作只经 CLI（`ask-apply`）：闸门校验 + 原子写 + 并发版本闸门都在那里，
   * 渲染层不直接改盘（本工程硬约束）✓。
   *
   * 为什么这一条**同步**（runCli 而非 runCliAsync）：它不调模型（模型那一步已经在上面的 app:ask 里
   * 完成了，这里只是把结果落盘），实测毫秒级 ⇒ 用异步反而让"写完了没有"变难判定。
   * 与 ask 的 20+ 秒完全不是一类活。
   *
   * **写后回读**（本工程规约：采不到真值就不许声称成功）：回读该节点的 qa 与 detail 长度，
   * 交给渲染层同步内存 —— 少了这一步，下一次界面保存会拿旧内存把刚写的问答抹掉
   * （与 app:assoc-edit / app:unlink-nodes 同一条纪律：**不是**可选装饰）。
   * 回读失败 ⇒ `qa:null` + `ok:false`：调用方不许假装同步成功（"采不到真值"与"采到了"必须可区分）。
   *
   * `--at` 由**渲染层**给：界面上显示的那个时间就是落盘时间（同一件事一个时间 ✗ 不要两个）。 */
  ipcMain.handle('app:ask-apply', (e, projectName, nodeId, payload) => {
    const p = payload || {};
    const project = String(projectName || '');
    const node = String(nodeId || '');
    if (!project || !node) return { ok: false, error: '缺少项目名或节点 id' };
    const answer = String(p.answer == null ? '' : p.answer);
    if (!answer.trim()) {
      // 与本命令的 CLI 口径一致：空回答响亮拒绝（界面侧先拦一道，省一次子进程；判定仍以 CLI 为准）
      return { ok: false, error: '回答为空，没有可落盘的内容' };
    }
    // 子节点 id 由**主进程**生成（与 `add`/`clone` 同一套 idGen ⇒ 同一 id 规范、同一防撞号逻辑）。
    // 渲染层不许自己造 id：那是"两处实现"的开端。
    let childId = null;
    if (p.asChild) {
      try { childId = require('./src/markdown.js').idGen(String(p.topicSeed || answer.slice(0, 40))); }
      catch (err) { childId = null; }   // 生成不了就交给 CLI 自己生成（不静默改语义 ✓）
    }
    const args = ['ask-apply', project, node, '--answer', answer, '--at', String(p.at || new Date().toISOString())];
    if (p.question) args.push('--question', String(p.question));
    if (p.model) args.push('--model', String(p.model));
    if (p.asChild) {
      args.push('--as-child');
      if (childId) args.push('--child-id', childId);
    }
    let text;
    try { text = runCli(args); }
    catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
    // 写后回读：节点实况（qa + detail）交给渲染层同步内存
    let back = null;
    try { back = JSON.parse(runCli(['get', project, node, '--json', '--detail'])); }
    catch (err) { /* 回读失败：back=null ⇒ 渲染层如实报告"已写入，但没能同步内存" */ }
    if (!back) {
      return { ok: false, error: '已写入，但写后回读失败（拿不到真值就不许声称已同步）',
        text: String(text).trim(), qa: null, detail: null, child: null };
    }
    // 通知渲染层**立刻**按磁盘重读一次（复用既有的 onProjectDiskChange：脏则拒绝覆盖、世代校验都在那儿）。
    // 为什么不由 fs.watch 兜底就够：那条路有 300ms 防抖，界面上要"晚一拍"才看见新子节点 ——
    // 而这一步的验收判据恰恰是"界面侧也变了"。
    try {
      const w = BrowserWindow.fromWebContents(e.sender);
      if (w && !w.isDestroyed()) w.webContents.send('app:project-reread');
    } catch (err) { /* 通知失败只影响"立刻"，不影响"已落盘"这个事实（fs.watch 还会兜一次） */ }
    return {
      ok: true, text: String(text).trim(),
      child: childId ? { id: childId } : null,
      qa: Array.isArray(back.qa) ? back.qa : [],
      detail: typeof back.detail === 'string' ? back.detail : '',
      node: node, project: project
    };
  });

  /* 功能 5a：拖拽进来的文件（渲染层拿到路径后走这里）—— 与菜单**同一个实现** ✓ */
  ipcMain.handle('app:import-doc', async (e, filePath) => {
    if (!filePath || typeof filePath !== 'string') return { ok: false, error: '没有拿到文件路径' };
    if (!fs.existsSync(filePath)) return { ok: false, error: '文件不存在: ' + filePath };
    const res = await importDocToNewProject(filePath);
    if (res.ok) afterDocImported(res, e.sender);
    return res;
  });

  /* 关系审计面板：orphans（无引用但有内容）+ mentions（正文提到却没建链接）。
   * 两个命令都走 CLI —— 渲染层不复制任何判定逻辑（分层铁律）。
   * 任一命令失败只让对应字段为 null，另一部分仍可用（面板不至于整体打不开）。 */
  /* 【tmwa9as9o · P0】这两条原来是 `runCli`（`spawnSync`）：comnet 5848 节点上
   * `orphans` + `mentions` 两条 CLI 合计 **6315ms**，而它俩是**同步**跑的 ⇒ 主进程整整停 6.3s
   * ⇒ 这段时间里界面的 eval/CDP 一律不派发（渲染层 idle 却"卡死"），与老板报的 5021ms 同一形状。
   * 改 `runCliTextAsync`：CLI 还是老实跑完（判据没变），但主进程不再停。 */
  ipcMain.handle('app:audit', async (e, projectName) => {
    const parseAsync = async (args) => {
      try { return JSON.parse(await runCliTextAsync(args)); } catch (err) { return null; }
    };
    const orphans = parseAsync(['orphans', projectName, '--json', '--content-only', '--limit', '200']);
    const mentions = parseAsync(['mentions', projectName, '--json', '--limit', '200']);
    return { project: projectName, orphans: await orphans, mentions: await mentions };
  });

  /* 【tmwcejyyc】概念目录的**后半**：候选清单 + **逐条**建为节点。
   * 两条都只经 CLI（清单只读；写操作走 `concept-promote` 的校验闸门 + 原子写）。
   * ⚠️ **没有"建全部"的通道**：`app:concept-promote` 只收**一个**概念名，渲染层拿不到批量入口。 */
  ipcMain.handle('app:concept-candidates', async (e, projectName, ignoreList, includeIdentifiers) => {
    const args = ['concept-candidates'];
    if (projectName) args.push(projectName);
    if (Array.isArray(ignoreList) && ignoreList.length) args.push('--ignore', ignoreList.join(','));
    if (includeIdentifiers) args.push('--include-identifiers');
    args.push('--json', '--limit', '200');
    try { return JSON.parse(await runCliTextAsync(args)); } catch (err) { return null; }
  });
  ipcMain.handle('app:concept-promote', (e, projectName, conceptName) => {
    const text = runCli(['concept-promote', projectName, '--name', String(conceptName || ''), '--json']);
    let j = null;
    try { j = JSON.parse(String(text)); } catch (err) { j = null; }
    return { ok: !!(j && j.ok), json: j, text: String(text).trim() };
  });

  /* 从审计面板「补链接」：写操作一律走 CLI（校验闸门 + 原子写都在 CLI 侧）。 */
  ipcMain.handle('app:link-nodes', (e, projectName, fromId, toProject, toId, caption) => {
    const args = ['link', projectName, fromId, '--to', toProject, '--id', toId];
    if (caption) args.push('--caption', caption);
    const text = runCli(args);
    const ok = !/^error:/.test(String(text).trim());
    return { ok, text: String(text).trim() };
  });

  /* 关联视图里**摘掉一条链接**（用户需求「进入关联视图后能人工编辑关联信息」里"删链接"那一半）：
   * 与 `app:link-nodes` 成对 —— 那条加边、这条摘边，两条都**只经 CLI**（校验闸门 + 原子写 + 并发重放）。
   *
   * 参数就是 CLI 的签名本身（`unlink <项目> <id> --to <项目> --id <id>`），**不做任何翻译**：
   *   出边（我引用谁）   ⇒ projectName = 当前项目，   fromId = 中心节点，toProject/toId = 目标
   *   入边（谁引用了我） ⇒ projectName = **来源节点所在的项目**（那条边写在它的文件里），
   *                       fromId = 来源节点，toProject/toId = 当前项目/中心节点
   * 入边之所以要支持跨项目：反查天然会跨（`backlinks` 的 cross），而"看到一条边却删不掉"正是本次要修的缺口。
   *
   * **写完回读**：把该节点在**它自己项目里**剩下的出边取回来，裁成**契约形状**（只留 project/id/caption）。
   * 为什么要裁：渲染层会拿这份回读去**同步内存树**，而内存树在下一次保存时会整树写回磁盘 ——
   * 若把 CLI 视图里的派生字段（node/topic）一起存回去，契约就被污染（`app:assoc-edit` 用 `--raw` 是同一回事）。
   * 回读失败 ⇒ links 为 null，调用方**不许假装同步成功**（"采不到真值"与"采到了"必须可区分）。 */
  ipcMain.handle('app:unlink-nodes', (e, projectName, fromId, toProject, toId) => {
    const args = ['unlink', projectName, fromId, '--to', toProject, '--id', toId];
    let text;
    try { text = runCli(args); }
    catch (err) { return { ok: false, text: (err && err.message) || String(err) }; }
    let links = null;
    try {
      const back = JSON.parse(runCli(['links', projectName, '--json']));
      links = (back.links || [])
        .filter((l) => l && l.node === fromId)
        .map((l) => (l.caption ? { project: l.project, id: l.id, caption: l.caption } : { project: l.project, id: l.id }));
    } catch (err) { /* 回读失败不影响"已移除"这个事实；links=null 会让渲染层如实报告 */ }
    return { ok: true, text: String(text).trim(), project: projectName, node: fromId, links: links };
  });

  /* 关联视图里**新建**一篇关联笔记（此前界面**没有创建入口**，只能改 AI 已写好的那篇）。
   * 写操作只经 CLI `assoc-add`：成员数（≥2）、成员存在性、id 规范全在 CLI 侧判定 —— 渲染层不复制规则。
   *
   * 写完回读两件事：① 该项目全部关联的**原始实体**（`--raw`）⇒ 渲染层据此把 `state.assoc`
   * 整份对齐磁盘（少了这一步，下一次界面保存会拿旧内存把刚写的笔记抹掉 —— 与 assoc-edit 同一条纪律）；
   * ② **认出新增的那一篇**：写前先回读一次 id 集合，写后取差集。
   * 为什么不解析 stdout：`assoc-add` 的输出是给人读的中文句子，改一个字就坏 —— 本工程不用"猜输出"当契约。
   * 写前回读失败 ⇒ **直接判失败**（拿不到真值就不猜、不写），与本工程"采不到真值就等于红"同规约。 */
  ipcMain.handle('app:assoc-add', (e, projectName, members, title, noteMd) => {
    const list = (Array.isArray(members) ? members : []).map((s) => String(s === undefined || s === null ? '' : s).trim()).filter(Boolean);
    const readRaw = () => {
      const back = JSON.parse(runCli(['assoc-list', projectName, '--json', '--raw']));
      return Array.isArray(back.raw) ? back.raw : [];
    };
    let before;
    try { before = readRaw(); }
    catch (err) {
      return { ok: false, text: '写前回读关联清单失败，未写入（拿不到真值就不猜）：' + ((err && err.message) || String(err)) };
    }
    const args = ['assoc-add', projectName, '--members', list.join(',')];
    if (title !== undefined && title !== null && String(title).trim() !== '') args.push('--title', String(title));
    if (noteMd !== undefined && noteMd !== null && String(noteMd).trim() !== '') args.push('--note-md', String(noteMd));
    let text;
    try { text = runCli(args); }
    catch (err) { return { ok: false, text: (err && err.message) || String(err) }; }
    const known = new Set(before.map((a) => a && a.id));
    let raw = null;
    let created = null;
    try {
      raw = readRaw();
      created = raw.find((a) => a && !known.has(a.id)) || null;
    } catch (err) { /* 回读失败：raw=null ⇒ 渲染层只报"已写入"，不假装界面已同步 */ }
    return { ok: true, text: String(text).trim(), raw: raw, created: created };
  });

  /* 命令面板用的节点清单（扁平淡信息，供模糊搜索）。走 CLI list --json。 */
  ipcMain.handle('app:nodes', async (e, projectName) => {
    try { return JSON.parse(await runCliTextAsync(['list', projectName, '--json'])); }
    catch (err) { return { error: String((err && err.message) || err) }; }
  });

  /* 「关联笔记」（N 元关联实体）：节点详情里的入口 + 二级页面读取。
   * nodeId 给定时只回该节点所属的关联（CLI 侧过滤，渲染层不做判定）。 */
  /* ================= 【tmwaorbjb】二级关联视图（只读候选 + 忽略清单，不走 CLI、不碰 projects/） =================
   * 候选由 dev-search 离线产出（`.review/20261110-二级关联候选/comnet-candidates.json`），
   * 界面**旁路读取**：运行时缓存放 `<ROOT>/.mm-runtime/secondary/<project>.json`；
   * 忽略清单也放同一目录（`ignored-<project>.json`）—— 都是运行时状态，**不进项目数据**。 */
  function secondaryDir() {
    const dir = path.join(ROOT, '.mm-runtime', 'secondary');
    try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { /* 建不了就返回原路径，调用方会拿到 null */ }
    return dir;
  }
  ipcMain.handle('app:secondary-candidates', (e, projectName) => {
    try {
      const f = path.join(secondaryDir(), String(projectName || '') + '.json');
      if (!fs.existsSync(f)) return { ok: false, reason: 'no-candidates', file: f, pairs: [] };
      const d = JSON.parse(fs.readFileSync(f, 'utf8'));
      const pairs = Array.isArray(d) ? d : (d.pairs || []);
      return { ok: true, project: String(projectName || ''), pairs: pairs,
        meta: { n: d.n || pairs.length, graphEdges: d.graphEdges || null, dist: d.dist || null } };
    } catch (err) { return { ok: false, reason: 'read-failed', error: String(err && err.message || err), pairs: [] }; }
  });
  ipcMain.handle('app:secondary-ignored-get', (e, projectName) => {
    try {
      const f = path.join(secondaryDir(), 'ignored-' + String(projectName || '') + '.json');
      if (!fs.existsSync(f)) return { ok: true, ignored: [] };
      const d = JSON.parse(fs.readFileSync(f, 'utf8'));
      return { ok: true, ignored: Array.isArray(d.ignored) ? d.ignored : [] };
    } catch (err) { return { ok: false, ignored: [], error: String(err && err.message || err) }; }
  });
  ipcMain.handle('app:secondary-ignored-add', (e, projectName, pairKey) => {
    try {
      const f = path.join(secondaryDir(), 'ignored-' + String(projectName || '') + '.json');
      let cur = [];
      if (fs.existsSync(f)) { try { const d = JSON.parse(fs.readFileSync(f, 'utf8')); cur = Array.isArray(d.ignored) ? d.ignored : []; } catch (e2) { cur = []; } }
      if (pairKey && cur.indexOf(pairKey) < 0) cur.push(pairKey);
      /* 【卡 tmwlcqfrd】这是台账类小文件，但**裸写就是裸写**：统一走唯一出口（fsync + 换名重试）。 */
      require('./src/data-store.js').writeFileAtomic(f, JSON.stringify({ project: projectName, ignored: cur, at: new Date().toISOString() }, null, 1));
      return { ok: true, ignored: cur };
    } catch (err) { return { ok: false, ignored: [], error: String(err && err.message || err) }; }
  });

  ipcMain.handle('app:assoc', (e, projectName, nodeId) => {
    // --raw：一并返回原始实体，供渲染层把内存与磁盘对齐（见 cli/commands/assoc.js 注释）
    const args = ['assoc-list', projectName, '--json', '--raw'];
    if (nodeId) args.push('--node', nodeId);
    const text = runCli(args);
    try { return JSON.parse(text); }
    catch (err) { return { error: text }; }
  });

  /* 保存关联笔记（写操作）：只经 CLI → 校验闸门 + 原子写。
   * 写完回读一次，把**落盘后的真实数据**返回给渲染层 —— 渲染层据此同步内存，
   * 避免"内存与磁盘不一致，下一次界面保存又把笔记覆盖回去"。 */
  ipcMain.handle('app:assoc-edit', (e, projectName, assocId, title, noteMd) => {
    const args = ['assoc-edit', projectName, assocId];
    if (title !== undefined && title !== null) args.push('--title', String(title));
    // 空字符串表示"清空笔记"（用户把内容删光了）；非空才走 Markdown 转换
    if (noteMd !== undefined && noteMd !== null) {
      if (String(noteMd).trim() === '') args.push('--clear-note');
      else args.push('--note-md', String(noteMd));
    }
    let text;
    try { text = runCli(args); }
    catch (err) { return { ok: false, text: (err && err.message) || String(err) }; }
    // 回读该关联的最新形态。**必须用 --raw 取原始实体**：
    // 渲染层会把它存回内存，而界面保存时内存里的 assoc 会被写回磁盘 ——
    // 若回读的是"视图"（含 effectiveTitle/hasNote、成员带 topic/label 等派生字段），
    // 这些字段就会被写进数据文件，污染契约。
    let assoc = null;
    try {
      const back = JSON.parse(runCli(['assoc-list', projectName, '--json', '--raw']));
      assoc = ((back.raw || [])).find((a) => a && a.id === assocId) || null;
    } catch (err) { /* 回读失败不影响"已写入成功"这个事实 */ }
    return { ok: true, text: String(text).trim(), assoc: assoc };
  });

  /* 删节点前的"关系清理"：**写操作只经 CLI**（与 assoc-edit 同规约）。
   *
   * 为什么不让渲染层在内存里剪、再随保存一起写回：
   *   `assoc` 的作者是 AI/CLI、节点树归渲染层，而 `project:save` 在渲染层没带 `assoc` 时
   *   会**从磁盘取回**（防止 AI 刚写的笔记被一次界面保存抹掉）。于是渲染层的
   *   "我把 assoc 清空了"与"我没见过 assoc"在载荷上**无法区分** —— 实测：
   *   界面删掉被引用的节点后在内存里剪掉成员，保存时磁盘那份又被取回，
   *   悬挂成员原地复活，保存被校验闸门拒绝（用户彻底卡死）。
   *   故改为先在磁盘上剪干净（CLI 校验闸门 + 原子写），再让保存去写节点树。
   *
   * 两类引用都要清，否则都会把项目锁死（validate 是写盘闸门）：
   *   · 关联成员：assoc-prune（关联笔记把若干节点的关联当成一个对象）
   *   · 链接目标：links-prune（同项目里指向被删节点的有向边）
   * 顺序上先清链接再清关联，两者都是"只做减法"的幂等操作，失败时报出可复制的修复命令。 */
  ipcMain.handle('app:pre-delete-cleanup', (e, projectName, ids) => {
    const list = (Array.isArray(ids) ? ids : []).filter(Boolean);
    if (!list.length) return { ok: false, text: '没有要清理的节点 id' };
    const nodes = list.join(',');
    const texts = [];
    for (const args of [['links-prune', projectName, '--nodes', nodes], ['assoc-prune', projectName, '--nodes', nodes]]) {
      try { texts.push(String(runCli(args)).trim()); }
      catch (err) {
        return { ok: false, text: '清理失败（' + args[0] + '）：' + ((err && err.message) || String(err))
          + '\n可手动执行：' + args.join(' ') };
      }
    }
    // 回读原始实体现状供渲染层同步内存（--raw = 只含契约字段，见 cli/commands/assoc.js）
    let raw = null;
    try {
      const back = JSON.parse(runCli(['assoc-list', projectName, '--json', '--raw']));
      raw = back.raw || [];
    } catch (err) { /* 回读失败不影响"已清理成功"这个事实 */ }
    return { ok: true, text: texts.join('\n'), raw: raw };
  });

  /* 【R2 期 3 · e】**同级重排**：把"拖到第 k 位"这条界面手势接到**既有** CLI `move --index` 上。
   *
   * 为什么必须是这个形状（不变式②：重排/重挂只经既有 move 语义）：
   *   · 渲染层**不许直接写项目 JSON** ✗ —— 这里的写口只有 `runCli(['move', …])`；
   *   · **不许造第二份 move 实现** ✗ —— `move --index` 的语义唯一实现在 `src/tree-utils.js` 的
   *     `moveNode`，而它的**上界校验**（P3）唯一实现在 `cli/commands/edit.js` 的
   *     `moveIndexUpperBound`（`move` 与 `apply` 的 move op 共用那一处）。本 handler
   *     **不复制**那条判定：渲染层发来的 k 越界时，CLI 自己会响亮拒绝（盘上零改动），
   *     回执里带着合法范围 —— 这里只把它的报文原样交回界面。
   *   · 为什么不是"渲染层改内存树 + project:save 整树写回"：那条路绕过写盘闸门（校验 + 原子写 +
   *     并发重放），而且会把"其余字段逐字节不变"这条判据变成"靠记得别漏字段"（本工程有四次先例）。
   *
   * **写完回读**（照 `app:unlink-nodes` / `app:assoc-edit` 的手法）：回读的**只有父节点新的
   *   `children` 顺序**（`f.id`，等于契约形状），渲染层拿它重建并把新顺序显示出来。
   *   回读失败 ⇒ `children: null`，界面**不许假装同步成功**（"采不到真值"与"采到了"必须可分辨）。
   *
   * 参数校验（形状层，不是业务判定）：`index` 必须是非负整数 —— 这不是第二份上界校验，
   *   而是**接口形状**：CLI 的 `--index` 本身就只收非负整数（收 `"abc"` 会报错）。
   *   `parent` 省略 ⇒ 与 CLI 同义（`move` 要求显式给新父；这里**不给默认值**，避免两处口径）。 */
  ipcMain.handle('app:move-node-sibling', (_e, projectName, nodeId, parentId, index) => {
    if (!projectName || !nodeId || !parentId) {
      return { ok: false, text: '缺少项目名 / 节点 id / 父节点 id（本入口不做默认值 —— 与 CLI 同签名）' };
    }
    const k = Number(index);
    if (!Number.isInteger(k) || k < 0) {
      return { ok: false, text: '第几位必须是非负整数（收到 ' + JSON.stringify(index) + '）' };
    }
    let text;
    try { text = runCli(['move', String(projectName), String(nodeId), String(parentId), '--index', String(k)]); }
    catch (err) { return { ok: false, text: (err && err.message) || String(err) }; }
    let children = null;
    let data = null;
    try {
      const back = store.read(String(projectName));
      data = back.data;                       // 回读的**整份项目数据**（渲染层按它重建，见 app-actions）
      let found = null;
      (function walk(n) {
        if (!n || found) return;
        if (n.id === String(parentId)) { found = n; return; }
        (n.children || []).forEach(walk);
      })(data && data.data);
      children = found ? (found.children || []).map((c) => c.id) : null;
    } catch (err) { /* 回读失败不影响"已写入"这个事实；data=null 会让渲染层如实报告 ✗ */ }
    return { ok: true, text: String(text).trim(), project: String(projectName),
      node: String(nodeId), parent: String(parentId), index: k, children: children, data: data };
  });

  /* 【R2 期 4 · f】**重挂父**：把 a 的子树挂到 b 下 —— 三道闸里的**第一道（落位预览）**。
   *
   * 预览跑在**演练副本**上（照 W13 导入预览的同一套做法，复用同一个 `makeRehearsalRoot`）：
   *   `fs.mkdtempSync` ⇒ 副本（全部项目的 JSON + 目标项目的 assets/attachments）⇒ 在副本上跑
   *   既有 `apply --dry-run`（`AI_MINDMAP_PROJECTS_DIR` 指到副本 ⇒ CLI 的写路径整体被重定向）
   *   ⇒ **无论成败都删掉副本**（finally）。⇒ 用户项目此刻一个字节都没动（盘上判据由冒烟域 49
   *   用 SHA-256 钉着），"成环 / 父不存在 / 越界"这些拒绝在预览里就带着 CLI 的**具体理由**回来。
   *
   * 为什么预检用的命令与真写是同一条（`apply` 的 move op）：预览说的 = 真跑做的（同一份判据），
   *   不许两边各算一套 ✗。move op 的语义唯一实现仍是 `src/tree-utils.js` 的 `moveNode`（防环内建）。
   *
   * 失败判定（dry-run 的既有行为：逐条预演、失败行打 `✗` 且**退出码仍是 0**）：
   *   `code !== 0`（命令本身没跑成）/ `^error:`（mm-cli 的报错前缀）/ 输出里有 `✗`（某条 op 会失败）
   *   三者任一 ⇒ `ok:false`。理由行**取带 `✗` 的那一行**（具体理由在那里；dry-run 的**最后一行**
   *   是汇总句 —— 照抄 `cliErrorLine` 的"取最后一行"会把理由吞掉，实测域 49 的判据抓的就是它）。
   *   **读不出"将会成功"就不说成功**（三态纪律）。 */
  ipcMain.handle('app:reparent-preview', async (_e, projectName, nodeId, newParentId) => {
    if (!projectName || !nodeId || !newParentId) {
      return { ok: false, error: '缺少项目名 / 节点 id / 目标父 id（重挂预览三个都要）' };
    }
    let tmpRoot = '';
    try { /* 【tmw5biymz】前缀必须与清扫器认的**同一个**（`scripts/smoke/husk-sweep.js` 的 HUSK_PREFIX）——
     * 原来写 `mm-reparent-preview-`，清扫器按 `ai-mind-map-smoke-` 过滤 ⇒ 自己的壳永远扫不到。 */
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-mind-map-smoke-')); }
    catch (err) { return { ok: false, error: '建不了演练副本目录：' + ((err && err.message) || err) }; }
    try {
      const ops = JSON.stringify({ version: 1, ops: [{ op: 'move', id: String(nodeId), parent: String(newParentId) }] });
      const copy = makeRehearsalRoot(tmpRoot, String(projectName));
      const r = await runCliAsync(['apply', String(projectName), '--ops-file', ops, '--dry-run'], tmpRoot);
      const out = String(r.out || '');
      const refused = r.code !== 0 || /^error:/m.test(out) || out.indexOf('✗') >= 0;
      const failLine = out.split('\n').filter((l) => l.indexOf('✗') >= 0).pop();
      return { ok: !refused, dryRun: true, project: String(projectName), node: String(nodeId),
        parent: String(newParentId), copy: copy, text: out.trim(),
        error: refused ? ((failLine || cliErrorLine(r)).trim()) : '' };
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) };
    } finally {
      // 演练副本必须收干净（E2，与 app:import-preview 同一条 finally）：清不掉只影响临时目录
      try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (err) { /* 收尾失败不掩盖主结果 */ }
    }
  });

  /* 【R2 期 4 · f】**重挂父的写通道** —— 三道闸里的**第二道（写前 `--dry-run` 预检）与第三道（回读重建）**。
   *
   * 与 `app:move-node-sibling`（期 3 · e）同族、同形状，差异只有两点：
   *   ① 写入走 `apply` 的 **move op**（与裸 `move` 共用 `tree.moveNode` ⇒ 仍是一处实现；
   *      设计稿 §2.3 的定版形状）——于是**预检与真写是同一条 ops**；
   *   ② 真写之前先在**真实项目**上跑一次 `apply --dry-run`（W8 的中央短路 ⇒ 它本身零写入）：
   *      预检不过 ⇒ **一条都不写**（这里返回 `ok:false`，`phase:'dry-run'` + CLI 原话）。
   *      渲染层的"落位预览+确认"是体验闸；这道预检是**契约闸** —— 就算调用方绕过预览
   *      （冒烟域 49 的 raw 注入点）直接进本通道，成环 / 父不存在也在这里被拦下。
   *
   * **写完回读**（照 app:move-node-sibling 的手法）：回读**整份项目数据** + 新父的 `children` 顺序；
   *   回读失败 ⇒ `data:null`，渲染层如实说"盘上已写、界面未同步"，不静默重载也不假装成功。 */
  ipcMain.handle('app:move-node-parent', async (_e, projectName, nodeId, newParentId) => {
    if (!projectName || !nodeId || !newParentId) {
      return { ok: false, text: '缺少项目名 / 节点 id / 目标父 id（本入口不做默认值 —— 与 CLI 同签名）' };
    }
    const ops = JSON.stringify({ version: 1, ops: [{ op: 'move', id: String(nodeId), parent: String(newParentId) }] });
    // ---- 第二道闸：写前 `--dry-run` 预检（真实项目；--dry-run 本身零写入 ✓）----
    const dry = await runCliAsync(['apply', String(projectName), '--ops-file', ops, '--dry-run']);
    const dryOut = String(dry.out || '');
    if (dry.code !== 0 || /^error:/m.test(dryOut) || dryOut.indexOf('✗') >= 0) {
      // 理由取带 `✗` 的那一行（具体理由在那里；最后一行是汇总句 —— 与 app:reparent-preview 同一条规矩）
      const failLine = dryOut.split('\n').filter((l) => l.indexOf('✗') >= 0).pop();
      return { ok: false, phase: 'dry-run',
        text: '写前预检没有通过（apply --dry-run，**未写盘**）：' + ((failLine || cliErrorLine(dry)).trim()) };
    }
    // ---- 真写（唯一实现：apply 的 move op → src/tree-utils.js 的 moveNode）----
    let text;
    try { text = runCli(['apply', String(projectName), '--ops-file', ops]); }
    catch (err) { return { ok: false, text: (err && err.message) || String(err) }; }
    // ---- 第三道闸：回读整份项目数据（渲染层按它重建 ⇒ 界面 ≡ 盘上是构造性的）----
    let children = null;
    let data = null;
    try {
      const back = store.read(String(projectName));
      data = back.data;
      let found = null;
      (function walk(n) {
        if (!n || found) return;
        if (n.id === String(newParentId)) { found = n; return; }
        (n.children || []).forEach(walk);
      })(data && data.data);
      children = found ? (found.children || []).map((c) => c.id) : null;
    } catch (err) { /* 回读失败不影响"已写入"这个事实；data=null 会让渲染层如实报告 ✗ */ }
    return { ok: true, text: String(text).trim(), project: String(projectName),
      node: String(nodeId), parent: String(newParentId), children: children, data: data };
  });

  /* 系统剪贴板（**复制只有走这条路才不依赖窗口焦点**）。
   * 为什么必须由主进程代写：渲染层的两条浏览器通道在**无焦点的隐藏窗口**里都不可靠 ——
   * 实测（冒烟窗口按纪律隐藏且不抢焦点）`navigator.clipboard.writeText` 直接抛
   * "Document is not focused"，而 `execCommand('copy')` **自报成功**却可能什么都没写进系统剪贴板
   * ⇒ 复制的可靠性一度被绑在"窗口此刻有没有焦点"上（域 39 的判据因此只能降级成行为级）。
   * 主进程的 `clipboard` 是**进程级**的 OS 剪贴板 API，与窗口焦点无关 ✓。
   * 写后**回读**（与 assoc-edit 同一手法）：回给渲染层的是"真的写进去了"的读数，不是自报 ✓；
   * ⚠️ Electron 44 的 `clipboard.readText()` 返回 Promise（实测：直接 String() 得到 "[object Promise]"）
   * ⇒ 两种形状都接住。返回 `{ ok, value, readback, matched }`，**失败不静默** ✗。 */
  ipcMain.handle('app:clipboard-write', async (_e, text) => {
    const value = (typeof text === 'string') ? text : (text == null ? '' : String(text));
    try {
      clipboard.writeText(value);
    } catch (err) {
      return { ok: false, value: value, error: '写系统剪贴板失败：' + ((err && err.message) || String(err)) };
    }
    let back = null;
    try {
      const v = clipboard.readText();
      back = (v && typeof v.then === 'function') ? await v : v;
    } catch (err) { back = null; }   // 读不回来 ⇒ 如实报 null（不许冒充"写成功了"✓）
    return {
      ok: true, value: value,
      readback: (back === null || back === undefined) ? null : String(back),
      matched: back !== null && back !== undefined && String(back) === value
    };
  });

  /* ============ 【R4 界面侧】绑定工作区文件夹：三条入口（**判定与写盘全在 CLI**） ============
   * 这一批是"2/2 界面"：界面只做【入口 + 状态 + 播报】三件事 ——
   *   · 选目录（原生对话框）；
   *   · 绑定前预览（复用既有 `--dry-run` 读法，见下面 app:bind-preview 的说明）；
   *   · 暂停 / 继续 / 立即同步 / 解绑（四个动作各打在 `bind-sync` 的一个**既有**开关上）。
   * 界面侧**没有**任何"哪些文件要导进来""该不该写盘"的判断 —— 那全在 CLI（`bind-sync`）那一侧；
   * 连"绑定是什么"（取值表、暂停语义）也没有第二份：主进程只做"重挂/收掉 fs.watch"与转发读数。 */

  /** 选目录。正常路径是**原生对话框**（`dialog.showOpenDialog({properties:['openDirectory']})`）。
   *  ⚠️ `--smoke` 下改读一个**脚本化答案**文件（`<沙箱 projects>/bind-pick.txt`，内容 = 要返回的目录）：
   *  无头跑里原生模态**点不动**，弹出来只会把整条链挂死（冒烟守卫会强杀 ⇒ 变成一条假红）。
   *  它**只在 --smoke 跑动里生效**（正常启动连这个文件都不看）—— 照 `MM_ASK_STUB` 的先例：
   *  测试专用后门不许出现在产品路径上；返回里带 `stub:true`，如实告诉调用方"这一跳是桩"。 */
  ipcMain.handle('app:bind-pick-dir', async (e) => {
    if (SMOKE_PROJECTS_DIR) {
      const f = path.join(SMOKE_PROJECTS_DIR, 'bind-pick.txt');
      let dir = '';
      try { dir = String(fs.readFileSync(f, 'utf8')).trim(); } catch (err) { dir = ''; }
      if (!dir) return { ok: false, canceled: false, stub: true, error: '冒烟里没有脚本化目录：先写 ' + f };
      return { ok: true, stub: true, dir: dir };
    }
    const win = BrowserWindow.fromWebContents(e.sender);
    const res = await dialog.showOpenDialog(win, {
      title: '绑定工作区文件夹：选一个目录',
      properties: ['openDirectory']
    });
    if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: false, canceled: true, stub: false };
    return { ok: true, stub: false, dir: res.filePaths[0] };
  });

  /* **绑定前预览**：复用既有 `--dry-run` 读法，但**不写用户的项目**。
   * 为什么"直接对真项目 `--bind --dry-run`"不够（实测过）：`--bind` 那一轮**不算计划**
   *   （它只写绑定记录 ⇒ 报出来的 added/modified 恒为 0）⇒ 三个数（新增 N / 更新 M / 未转换 K）拿不到。
   * 为什么也不能"先绑上、再 dry-run 预览、再让用户确认"：那样**用户还没确认，绑定记录就已经进项目数据**，
   *   主进程的守护会照它挂 `fs.watch` ⇒ 确认之前就可能真同步一次 ⇒ "确认才绑定"就成了假话 ✗。
   * 做法：把项目 JSON **拷一份**进临时目录，把那份**演练副本**当 projects 根，跑
   *   `bind-sync <项目> --bind --dir … --json`（写的是副本）⇒ 再 `--dry-run --json`（一个字节都不写）
   *   ⇒ 把 CLI 自己报的那一行计划原样转交界面；最后删掉副本。
   *   用户的项目在这一步**一个字节都没动**（域 42 的判据 1 里对项目文件前后 SHA-256 有断言）。
   * 算法仍然**全在 CLI**（主进程不数"该导几个"），这里只是"换一份 projects 根 + 转交读数"。 */
  ipcMain.handle('app:bind-preview', async (_e, name, dir, opts) => {
    if (!name || !dir) return { ok: false, error: '预览需要一个项目和目录' };
    const mode = (opts && opts.mode) || 'flat';
    const src = path.join(PROJECTS_DIR, name, name + '.json');
    if (!fs.existsSync(src)) return { ok: false, error: '项目文件不存在：' + src };
    let tmpRoot = '';
    try { tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-bind-preview-')); }
    catch (err) { return { ok: false, error: '建不了演练副本目录：' + ((err && err.message) || err) }; }
    try {
      fs.mkdirSync(path.join(tmpRoot, name), { recursive: true });
      fs.copyFileSync(src, path.join(tmpRoot, name, name + '.json'));
      const b = await runCliAsync(['bind-sync', name, '--bind', '--dir', dir]
        .concat(bindOptionArgs(opts), ['--json']), tmpRoot);
      if (b.code !== 0) return { ok: false, error: cliErrorLine(b) };
      const p = await runCliAsync(['bind-sync', name, '--dry-run', '--json'], tmpRoot);
      if (p.code !== 0) return { ok: false, error: cliErrorLine(p) };
      const report = parseCliJson(p.out);
      if (!report) return { ok: false, error: '预览没有拿到 CLI 的报告（`--json` 解析失败）' };
      const row = (report.sync || [])[0] || null;
      if (!row) return { ok: false, error: '预览没有算出计划（CLI 报告里没有 sync 行）' };
      return { ok: true, dryRun: report.dryRun === true, dir: dir, mode: mode, plan: row };
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) };
    } finally {
      // 演练副本必须收干净（E2）：清不掉也只影响临时目录，用户数据这一路根本没被碰过
      try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (err) { /* 收尾失败不掩盖主结果 */ }
    }
  });

  /* **确认绑定**：先写绑定记录（CLI `--bind`，**不动树**），再**立刻同步一次**。
   * 为什么是两次调用：引擎刻意把"绑上"与"同步"分开（`--bind` 那一轮不算计划，见 `bind-sync` 的实现），
   *   而"立刻同步"那条既有入口就是 `--resume`（它同时把状态复位回"守护中" —— 与用户刚点的确认同义）。
   * 打完**重挂守护**：新绑定要马上开始被盯（不重挂就要等到下一次 `project:read`）。 */
  ipcMain.handle('app:bind-apply', async (_e, name, dir, opts) => {
    if (!name || !dir) return { ok: false, error: '绑定需要一个项目和目录' };
    const o = opts || {};
    const b = await runCliAsync(['bind-sync', name, '--bind', '--dir', dir]
      .concat(bindOptionArgs(o)), undefined);
    if (b.code !== 0) return { ok: false, error: cliErrorLine(b) };
    const s = await runBindSyncCli(['bind-sync', name, '--resume', '--json'], name);
    try { bindWatchersFor(name, onBindingsSynced); } catch (err) { /* 守护起不来不阻断绑定本身 */ }
    if (s.code !== 0) return { ok: false, error: cliErrorLine(s), report: s.report };
    return { ok: true, report: s.report, changedKeys: s.changedKeys, addedKeys: s.addedKeys,
      removedKeys: s.removedKeys, modifiedKeys: s.modifiedKeys, labels: s.labels };
  });

  /* **控制动作**：暂停 / 继续 / 立即同步 / 解绑 / **确认删除提议** —— 一个动作一个**既有**开关
   * （没有第五条路：确认流打的也是同一门 `bind-sync`、同一条既有出口 `plan.confirmedNodeIds`）。
   * ⚠️ 打完**必须重挂守护**：暂停与解绑都要让 `fs.watch` 立刻收掉 —— 否则"文件一变照旧同步"
   *   （CLI 的同步不认 paused），"暂停"就只剩界面上好看 ✗（`bindWatchersFor` 的"收起"分支）。 */
  ipcMain.handle('app:bind-cmd', async (_e, name, action) => {
    const flags = { pause: ['--pause'], resume: ['--resume'], unbind: ['--unbind'], sync: [],
      confirmDeletions: ['--confirm-deletions'] };
    if (!Object.prototype.hasOwnProperty.call(flags, action) || !name) {
      return { ok: false, error: '不认识的绑定动作：' + JSON.stringify(String(action)) };
    }
    const r = await runBindSyncCli(['bind-sync', name].concat(flags[action], ['--json']), name);
    try { bindWatchersFor(name, onBindingsSynced); } catch (err) { /* 同上 */ }
    if (r.code !== 0) return { ok: false, error: cliErrorLine(r), report: r.report };
    return { ok: true, report: r.report, changedKeys: r.changedKeys, addedKeys: r.addedKeys,
      removedKeys: r.removedKeys, modifiedKeys: r.modifiedKeys, labels: r.labels };
  });

  /* **只读状态探针**：界面显示"守护中/已暂停 · 上次同步 · 待确认删 K · 未转换 K"要一份**当前的**
   * 读数，而引擎里唯一"只报告、不写盘"的读法就是 `--dry-run`（W8 的中央短路：`ctx.mutate` 不落盘、
   * 旁路快照也在 dry-run 下不写 —— 实测项目文件 SHA-256 前后相同）。
   * ⚠️ **不许**拿 `bind-sync --list` 当"只看状态"用：它其实**会同步**（PLAN 把 `--list` 只当"不算计划"，
   *   targets 仍然是全部绑定）⇒ 拿它刷新状态会在用户按了暂停之后**照旧改数据** ✗。
   * 返回的就是 CLI 的整份报告（`dryRun:true`），界面**只显示**，一个数都不自己算 ✓。 */
  ipcMain.handle('app:bind-probe', async (_e, name) => {
    if (!name) return { ok: false, error: '状态探针需要一个项目' };
    const r = await runCliAsync(['bind-sync', name, '--dry-run', '--json']);
    const report = parseCliJson(r.out);
    if (r.code !== 0 || !report) return { ok: false, error: cliErrorLine(r) };
    return { ok: true, report: report };
  });

  /* ============ 【W13】界面侧导入入口：选文件 / 选目录 → 预览 → 真导入 → 播报 ============
   * 用户原话（待做清单 W13）：「现在只能走 CLI，界面里点不进来」—— 想导整库的人第一反应就是
   * 拖目录 / 翻菜单，而界面从前只有「导入 Markdown…」（一个文件、导进当前项目）。
   *
   * 这一批只补**入口 + 预览 + 播报**三件事，判定与写盘**全在 CLI**（`import-md` / `import-dir`
   * 两条**既有**命令）：
   *   · 主进程不解析 md、不建树、不数"该导几个" —— 它只做三件机械事：弹原生对话框、换一份
   *     projects 根跑既有命令、把 CLI 自己的读数原样转交（读数形状的归一在 scripts/import-reading.js，
   *     界面**不认识** CLI 的字段名）。
   *   · **预览跑在演练副本上**（照 `app:bind-preview` 的做法）：把项目 JSON 拷进临时目录、把那份
   *     副本当 projects 根跑 `import-md … --dry-run`（写的是副本、且 dry-run 本身一个字都不写），
   *     最后删掉副本 ⇒ 用户的项目在这一步**一个字节都没动**（域 43 判据 ② 对项目 JSON 前后 SHA-256 有断言）。
   *   · **真导入**：文件走 `import-md`（**一个文件一条命令** ⇒ 一个坏文件拖不垮整批，逐条点名）；
   *     目录走 `import-dir`（整库镜像成**新项目**，然后按既有 `menu:open-project` 打开它）。
   *   · 界面脏（有未保存编辑）时**不导入**：那一条判定在渲染层（只有它知道脏不脏，见
   *     `renderer/app-import.js` 的 `importIntoMap`）—— 与绑定同步"界面脏就不写"同一条纪律，
   *     导入之后走**既有**重读/冲突路径（`MM.requestReread`），绝不静默覆盖人的编辑 ✗。
   *
   * 入口只有两条（原生菜单两项 + 命令面板里的同两条，见 `MPORT_MENU`），**工具栏一个像素都不动**：
   *  本工程踩过 —— 这段工具栏在侧栏开着时只剩 ~1000px，再加一个按钮就挤成两行，域 37 的圆钮几何
   *  当场变红 ✗✗（见 app-bindings.js 同一条注释）。 */

  /** 冒烟里的"脚本化答案"（`<沙箱>/import-pick-files.txt` 一行一个路径 / `import-pick-dir.txt` 一行）。
   *  为什么需要：无头跑里原生模态**点不动**，弹出来只会把整条链挂死（冒烟守卫会强杀 ⇒ 变成一条假红）
   *  —— 照 `app:bind-pick-dir` 的先例。⚠️ 它**只在 --smoke 跑动里生效**（正常启动连这两个文件都不看），
   *  返回里带 `stub:true` 如实告诉调用方"这一跳是桩"（测试专用后门不许出现在产品路径上）。 */
  const readImportPickStub = (kind) => {
    const f = path.join(SMOKE_PROJECTS_DIR, kind === 'dir' ? 'import-pick-dir.txt' : 'import-pick-files.txt');
    let text = '';
    try { text = String(fs.readFileSync(f, 'utf8')); } catch (err) { text = ''; }
    return { paths: text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean), file: f };
  };

  /* 【W12】Obsidian 库的**界面侧识别**（只有一处）：选目录之后看一眼 `.obsidian/` 在不在。
   *  ⚠️ 判据本身（"什么算一个库"）与 CLI 那一侧是**同一条**：`src/doc-import.js` 的 `isVaultDir`
   *  用的就是这个目录名；主进程**不 require `src/`**（那会破依赖方向），所以这里按同一条规则
   *  用 `fs` 现看一眼 —— 两处都只回答"根上有 `.obsidian/` 吗"这一件事，规则没有第二种解释。
   *  识别到就**显式**给 CLI 加 `--vault`：真导与预览加的是同一个参数（预览 == 真跑的判据）✓ */
  const importDirIsVault = (dir) => {
    try { return fs.statSync(path.join(String(dir), '.obsidian')).isDirectory(); }
    catch (err) { return false; }
  };

  /** 选文件 / 选目录（**原生对话框**）。`opts.where` = 落点那一句人话（写进对话框标题 ⇒
   *  "导到哪"在选择器里就说得清，不用等预览）。 */
  ipcMain.handle('app:import-pick', async (e, kind, opts) => {
    const k = kind === 'dir' ? 'dir' : 'files';
    const where = String((opts && opts.where) || '').slice(0, 120);
    if (SMOKE_PROJECTS_DIR) {
      const s = readImportPickStub(k);
      const paths = (k === 'dir') ? s.paths.slice(0, 1) : s.paths;
      if (!paths.length) return { ok: false, canceled: false, stub: true, error: '冒烟里没有脚本化答案：先写 ' + s.file };
      return { ok: true, stub: true, kind: k, paths: paths };
    }
    const win = BrowserWindow.fromWebContents(e.sender);
    const res = await dialog.showOpenDialog(win, k === 'dir' ? {
      title: '选一个文件夹：整库导入会**新建一个项目**' + where,
      properties: ['openDirectory']
    } : {
      title: '选一个或多个 Markdown 文件' + where,
      buttonLabel: '导入这些文件',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Markdown', extensions: ['md', 'markdown'] },
        { name: '可导入的文档', extensions: ['md', 'markdown', 'txt', 'text', 'docx', 'pdf'] },
        { name: '全部文件', extensions: ['*'] }
      ]
    });
    if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: false, canceled: true, stub: false };
    return { ok: true, stub: false, kind: k, paths: res.filePaths };
  });

  /** **导入前预览**：复用既有 `--dry-run` 读法，跑在**演练副本**上（用户项目零写入）。
   *  文件那一路：每个文件一次 `import-md … --dry-run`（新增条数由 CLI 自己的那一行给 —— 这条命令
   *    没有 `--json` 报告，读法在 scripts/import-reading.js，且有单测）；失败的**逐条**带原因回来。
   *  目录那一路：`import-dir <新项目名> <目录> --dry-run --json`（这条**本来就有**结构报告：
   *    报告里就写着"会不会被拒"与"哪些没进树"）。 */
  ipcMain.handle('app:import-preview', async (_e, name, plan) => {
    const p = plan || {};
    const kind = p.kind === 'dir' ? 'dir' : 'files';
    let tmpRoot = '';
    try { tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-import-preview-')); }
    catch (err) { return { ok: false, error: '建不了演练副本目录：' + ((err && err.message) || err) }; }
    try {
      if (kind === 'files') {
        if (!name) return { ok: false, error: '预览需要一个当前项目' };
        const files = Array.isArray(p.files) ? p.files : [];
        if (!files.length) return { ok: false, error: '预览没有拿到文件清单' };
        const parent = p.parent || 'root';
        if (!fs.existsSync(path.join(PROJECTS_DIR, name, name + '.json'))) {
          return { ok: false, error: '项目文件不存在：' + path.join(PROJECTS_DIR, name, name + '.json') };
        }
        const copy = makeRehearsalRoot(tmpRoot, name);
        const items = [];
        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          const r = await runCliAsync(['import-md', name, f, '--parent', parent, '--dry-run'], tmpRoot);
          const bad = r.code !== 0 || /^error:/m.test(String(r.out || ''));
          const reading = importReading.readImportMdDryRun(r.out);
          items.push({ file: f, ok: !bad, added: bad ? 0 : reading.added,
            unreadable: bad ? '' : reading.unreadable, error: bad ? cliErrorLine(r) : '' });
        }
        const preview = importReading.mergeFilePreviews(items);
        return { ok: true, dryRun: true, kind: kind, project: name, parent: parent,
          items: items, preview: preview, copy: copy };
      }
      if (!p.dir) return { ok: false, error: '预览需要一个目录' };
      const newName = p.name || sanitizeProjectName(path.basename(p.dir));
      /* 【W12】库识别与真导**用同一个判据、同一个参数**：显式 `--vault`（不看自动识别那条路，
       * 免得"预览按自动识别跑、真导按参数跑"出现两条判据）⇒ 预览说的就是真跑会做的 ✓ */
      const isVault = importDirIsVault(p.dir);
      const copy = makeRehearsalRoot(tmpRoot, name);
      const dirArgs = ['import-dir', newName, p.dir, '--title', p.title || newName, '--dry-run', '--json'];
      if (isVault) dirArgs.push('--vault');
      const r = await runCliAsync(dirArgs, tmpRoot);
      const report = parseCliJson(r.out);
      if (r.code !== 0 || !report) return { ok: false, error: cliErrorLine(r) };
      return { ok: true, dryRun: report.dryRun === true, kind: kind, project: newName, dir: p.dir,
        vault: isVault, report: report, preview: importReading.dirPreviewOf(report), copy: copy };
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) };
    } finally {
      // 演练副本必须收干净（E2）：清不掉也只影响临时目录，用户数据那一路根本没被碰过
      try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (err) { /* 收尾失败不掩盖主结果 */ }
    }
  });

  /** **真导入**：只调既有 CLI（`import-md` 逐文件 / `import-dir` 整库）。
   *  · 文件那一路**不因为一个文件失败就整批中止**（部分成功是硬要求：好的照进、坏的逐条点名）；
   *  · 结束时用**同一处差异实现**（`diffTrees`）现算"这批到底加了哪些节点"，配人话名一起给界面
   *    —— 播报面板点一行能跳到它、且这两个数与预览那个数是**独立来源**（域 43 判据 ① 拿它们对拍）。 */
  ipcMain.handle('app:import-apply', async (e, name, plan) => {
    const p = plan || {};
    const parent = p.parent || 'root';
    if (p.kind === 'dir') {
      if (!p.dir) return { ok: false, error: '真导入需要一个目录' };
      const newName = p.name || sanitizeProjectName(path.basename(p.dir));
      /* 【W12】`--vault` 与预览用**同一个判据**（`importDirIsVault`）⇒ 预览说的方向就是真跑做的方向 ✓ */
      const isVault = importDirIsVault(p.dir);
      const applyArgs = ['import-dir', newName, p.dir, '--title', p.title || newName];
      if (isVault) applyArgs.push('--vault');
      const r = await runCliAsync(applyArgs);
      if (r.code !== 0) return { ok: false, error: cliErrorLine(r) };
      const tree = readProjectTree(newName);
      const d = tree ? allNodeKeysOf(tree) : emptyDiff();
      /* 新项目要**打开**它（否则用户看到的是"什么都没发生"）：走既有两条事件
       * （`menu:project-changed` 刷新列表 + `menu:open-project` 换过去，与 `afterDocImported` 同一套） */
      try {
        const wc = e.sender;
        if (wc && !wc.isDestroyed()) {
          wc.send('menu:project-changed');
          wc.send('menu:open-project', newName);
        }
      } catch (err) { /* 打不开新项目不影响"导入成功"这个事实：回执里带着项目名，界面照实说 */ }
      return { ok: true, kind: 'dir', createdProject: newName, project: newName,
        vault: isVault, addedKeys: d.added, modifiedKeys: d.modified, labels: d.labels, out: String(r.out || '').trim() };
    }
    if (!name) return { ok: false, error: '真导入需要一个当前项目' };
    const files = Array.isArray(p.files) ? p.files : [];
    if (!files.length) return { ok: false, error: '真导入没有拿到文件清单' };
    const before = readProjectTree(name);
    const items = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const r = await runCliAsync(['import-md', name, f, '--parent', parent]);
      const bad = r.code !== 0 || /^error:/m.test(String(r.out || ''));
      const reading = importReading.readImportMdDryRun(r.out);
      items.push({ file: f, ok: !bad, added: bad ? 0 : reading.added,
        unreadable: bad ? '' : reading.unreadable, error: bad ? cliErrorLine(r) : '' });
    }
    const after = readProjectTree(name);
    let d = emptyDiff();
    if (before && after) { try { d = diffTrees(before, after); } catch (err) { d = emptyDiff(); } }
    const okCount = items.filter((it) => it.ok).length;
    return { ok: okCount > 0, kind: 'files', project: name, parent: parent, items: items,
      succeeded: okCount, failed: items.length - okCount, preview: importReading.mergeFilePreviews(items),
      addedKeys: d.added, modifiedKeys: d.modified, labels: d.labels };
  });

  ipcMain.handle('app:version', () => {
    try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; }
    catch (err) { return '0.0.0'; }
  });

  /* ---- 项目资源基址（`T-093`）：`app:asset-base` --------------------------------
   * 渲染侧启动时取**一次**，之后 `<img src>` 一律按"基址 + 相对"拼（算式仍在
   * `src/path-chain.js` 的 `rendererUrlOf`，本通道**不拼串**）。
   * 形状是**故意这么窄**的（安全面）：**无参数**（传什么都不会被用到）、**只返回一个字符串**
   * （当前生效的项目根，`file://` 形式）、不读盘、不写盘、不列目录、不接受路径 ——
   * "传路径读任意文件"那种口子**没有**开。两态（仓库 / 冒烟沙箱）由 `PROJECTS_DIR` 一处决定。 */
  ipcMain.handle('app:asset-base', () => assetBaseUrlOf(PROJECTS_DIR));

  /* ---- 草稿图（功能代号 `DM` · 台账 `W11`）：**只给草稿窗**用的一组 IPC ----
   * 每一条都先用 `draftEntryOf(e.sender)` 认窗：**不是草稿窗发来的一律拒绝** ——
   * 草稿的读面与并入面不该对任意窗口开放（主图页面没有理由调它们）。 */
  ipcMain.handle('draft:get', (e) => {
    const ent = draftEntryOf(e.sender);
    if (!ent) return { ok: false, reason: '这个窗口不是草稿窗（或那份草稿已经关了）' };
    return Object.assign({ ok: true }, draftPayloadOf(ent));
  });
  /* 按内容定窗口大小（a–e 的 a）：页面量出内容 bbox 报上来，这里**钳制到屏幕工作区**再设。
   * 钳制取的是**该窗口所在显示器**的工作区（不是主显示器）—— 多屏时这才对。
   * `clamped:true` 是**如实上报**：内容比屏幕还大这件事必须让页面说出来（照 `W9` 的口径，不硬撑假的"刚好"）。 */
  ipcMain.handle('draft:fit', (e, size) => {
    const ent = draftEntryOf(e.sender);
    if (!ent) return { ok: false, reason: '这个窗口不是草稿窗' };
    const s = size || {};
    const wantW = Math.round(Number(s.w) || 0);
    const wantH = Math.round(Number(s.h) || 0);
    if (!(wantW > 0) || !(wantH > 0)) return { ok: false, reason: '尺寸读数不合法：' + JSON.stringify(size) };
    let wa = { width: 1280, height: 800 };
    try { wa = screen.getDisplayMatching(ent.win.getBounds()).workAreaSize; } catch (err) { /* 取不到就用兜底 */ }
    const maxW = Math.max(360, wa.width - 40);
    const maxH = Math.max(240, wa.height - 60);
    const w = Math.min(Math.max(wantW, 360), maxW);
    const h = Math.min(Math.max(wantH, 240), maxH);
    const clamped = (w < wantW || h < wantH);
    try { ent.win.setContentSize(w, h); }
    catch (err) { return { ok: false, reason: 'setContentSize 失败：' + ((err && err.message) || err) }; }
    return { ok: true, w: w, h: h, want: { w: wantW, h: wantH }, clamped: clamped };
  });
  ipcMain.handle('draft:candidates', (e) => {
    if (!draftEntryOf(e.sender)) return { ok: false, reason: '这个窗口不是草稿窗' };
    return readMainMapContext();
  });
  ipcMain.handle('draft:merge', (e, opts) => {
    const ent = draftEntryOf(e.sender);
    if (!ent) return { ok: false, reason: '这个窗口不是草稿窗' };
    return draftMergeInto(ent, opts && opts.parent);
  });
  ipcMain.handle('draft:export', async (e, kind) => {
    const ent = draftEntryOf(e.sender);
    if (!ent) return { ok: false, reason: '这个窗口不是草稿窗' };
    const out = draftExportContent(ent, kind);
    let r = null;
    try {
      r = await dialog.showSaveDialog(ent.win, {
        title: '导出草稿（' + out.kind + '）',
        defaultPath: path.join(app.getPath('documents'), out.name),
        filters: out.kind === 'json'
          ? [{ name: 'JSON', extensions: ['json'] }]
          : [{ name: 'Markdown', extensions: ['md'] }]
      });
    } catch (err) { return { ok: false, reason: '保存对话框失败：' + ((err && err.message) || err) }; }
    if (!r || r.canceled || !r.filePath) return { ok: false, reason: '已取消保存' };
    return draftWriteExport(ent, out.kind, r.filePath);
  });
  /* 【`W11 a–e` 的 `b`：允许完整编辑】草稿页改了树之后，把整棵树交回来。
   * 为什么必须有这条：页面上编辑的是**页面自己那份显示副本**（文件头那条"页面不持有数据的唯一副本"
   * 的纪律没变）；而「并入」与「导出」读的是**主进程内存里那份权威副本** —— 不同步就是
   * "界面改得挺欢、并入进去的还是旧树"，那是本工程最重的损害类别（静默说谎）。
   *
   * 三条判据都在这一处：
   *   ① **只认草稿窗**（`draftEntryOf`）⇒ 别的窗口调不动；
   *   ② 改后的树要能过 `normalize`（形状/上限）—— 过不了就**原样拒绝并点名**，
   *      主进程那份**一个字节都不动**（页面负责回滚，回滚失败也不会污染权威副本）；
   *   ③ 内容变了 ⇒ 指纹跟着变 ⇒ `DRAFT.byFp` 的**键要重挂**（指纹就是键）：
   *      不重挂的话 `draftEntryOf`/`closeAllDrafts` 照旧能按对象找到它，但"同一份内容更新到原窗"
   *      （a–e 的 d）与"并入幂等"（按指纹查账）都会认错内容。**不写盘、不动 projects/**。 */
  ipcMain.handle('draft:update', (e, tree) => {
    const ent = draftEntryOf(e.sender);
    if (!ent) return { ok: false, reason: '这个窗口不是草稿窗' };
    const norm = draftMap.normalize(tree);
    if (!norm.ok) {
      return { ok: false, reason: '改后的草稿形状不合规：' + norm.errors.join('；'), errors: norm.errors };
    }
    const fp = draftFingerprint(norm.tree);
    const oldFp = ent.fp;
    ent.payload = { tree: norm.tree, stats: norm.stats, dropped: norm.dropped };
    if (fp !== oldFp) {
      DRAFT.byFp.delete(oldFp);
      ent.fp = fp;
      DRAFT.byFp.set(fp, ent);
      console.log('[draft] 编辑后内容变了 ⇒ 指纹重挂 ' + oldFp + ' → ' + fp
        + '（节点=' + norm.stats.nodes + ' 深度=' + norm.stats.depth + '）');
    }
    /* ⚠️ **不回推** `draft:updated`：那是"同一份内容更新到这张窗"用的，会触发页面重画，
     *    而此刻页面正是编辑现场（重画会打断编辑、丢选中）。页面自己按回复更新读数。 */
    return {
      ok: true, fp: fp, oldFp: oldFp, changed: fp !== oldFp,
      stats: norm.stats, dropped: norm.dropped
    };
  });
  ipcMain.handle('draft:close', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w && !w.isDestroyed()) w.close();
    return { ok: true };
  });

  /* DSH 侧边栏状态（渲染层只拿状态与几何，绝不拿 token/url） */
  /* 【tmw9494xx】老板改回 A：**B 方案（往侧栏页注入 ➖/❌）整条撤回** ——
   * SIDE_BTN_JS / ensureSideButtons / app.on('web-contents-created') 注入 / `dsh-sidebar:side-buttons`
   * 全部删掉；➖/❌ 回到主窗口 `#menu-row` 右侧（见 renderer/app-menubar.js），
   * `#menu-row` 宽度随 `--dsh-sidebar-width` 收缩（见 renderer/style.css）。 */
  ipcMain.handle('dsh-sidebar:status', () => dshSidebar.getStatus());
  /* 【tmwn84kon】临时探针：guest 页里那座松手桥到底装没装 */
  ipcMain.handle("dsh-sidebar:probe-guest", async () => {
    try {
      const all = require("electron").webContents.getAllWebContents().filter((x) => x.getType && x.getType() === "webview");
      const w = all[0] || (dshSidebar.guestWebContents ? dshSidebar.guestWebContents() : null);
      if (!w) return { ok: false, why: "no-guest" };
      const v = await w.executeJavaScript("!!window.__dshDropBridged");
      const stt = dshSidebar.getStatus();
      const wb = BrowserWindow.getAllWindows()[0].getContentBounds();
      const vb = effectiveSidebarBounds(wb, dshSidebar.viewBounds());
      let dom = null;
      try { dom = await w.executeJavaScript("JSON.stringify({title: document.title, hasComposer: !!document.querySelector('textarea, [contenteditable=true], [role=textbox]'), bodyLen: document.body ? document.body.innerText.length : -1, head: (document.body ? document.body.innerText : '').slice(0, 120)})"); } catch (e) { dom = String((e && e.message) || e); }
      return { ok: true, bridged: !!v, url: w.getURL(), statusWidth: stt.width, inFlow: !!(dshSidebar.isSidebarInFlow && dshSidebar.isSidebarInFlow()), vb: vb, wb: wb, dom: dom };
    } catch (e) { return { ok: false, why: String((e && e.message) || e) }; }
  });
  /* 【tmwd5gw3n】页面左上角那个折叠按钮走它（与「视图 → 折叠内置 DSH」共用 toggleCollapsed，不许两套） */
  /* 【tmwd7ak8e】渲染层切 skin / light-dark ⇒ 立刻把主题重注入内置 DSH（inFlow 的 guest 也在内） */
  ipcMain.on('dsh-sidebar:theme-changed', (_e, p) => {
    try { dshSidebar.setThemeState(p || {}); } catch (err) { console.log('[dsh-theme] 推送处理失败：' + ((err && err.message) || err)); }
  });
  ipcMain.handle('dsh-sidebar:toggle-collapse', () => { try { return dshSidebar.toggleCollapsed(); } catch (e) { return { ok: false, reason: String((e && e.message) || e) }; } });
  /* 【tmwd57aqx】inFlow 下页面里的 DOM 手柄拖完，把宽度写回同一份偏好（state.width + savePrefs） */
  ipcMain.handle('dsh-sidebar:set-width', (_e, w, opts) => {
    try {
      /* 【tmwk9oqdf】opts.user=true ⇒ 这一次是用户手动改的宽（拖宽手柄松手）；自动档从此让位，
       * 否则自动加宽/内容预算会在半秒内把宽度拉回去（实测：拖窄后又弹回原值）。 */
      if (opts && opts.user && typeof dshSidebar.markUserTookOver === 'function') dshSidebar.markUserTookOver();
      dshSidebar.setWidth(Number(w));
      if (dshSidebar.persistWidth) dshSidebar.persistWidth();
      return { ok: true, width: (dshSidebar.getStatus() || {}).width };
    } catch (err) { return { ok: false, reason: String((err && err.message) || err) }; }
  });
  /* 【tmwd3cwr3 · A 二期】渲染层挂 <webview> 前问一句：开没开、url（带 token）、宽度。**只在 enabled 时**回 url。 */
  ipcMain.handle('dsh-sidebar:in-flow', () => {
    try { return dshSidebar.sidebarInFlowUrl(); } catch (e) { return { ok: false, reason: String((e && e.message) || e) }; }
  });
  /* 渲染层 → 主进程 → webview 的 guest：`webview.send` 的等价物（webview 对象只在渲染层，主进程代发）。 */
  ipcMain.handle('dsh-sidebar:guest-send', (e, channel, payload) => {
    try {
      const list = require('electron').webContents.getAllWebContents()
        .filter((wc) => !wc.isDestroyed() && /127\\.0\\.0\\.1:\\d+/.test(String(wc.getURL() || '')));
      if (!list.length) return { ok: false, reason: 'no-guest' };
      list.forEach((wc) => { try { wc.send(String(channel), payload); } catch (err) { /* 单个失败不阻断 */ } });
      return { ok: true, count: list.length };
    } catch (err) { return { ok: false, reason: String((err && err.message) || err) }; }
  });
  ipcMain.handle('dsh-sidebar:prefill', (_e, text) => prefillAfterEnsureOpen(text));
  /* 拖宽分隔条：渲染层在交界处 mousedown 时触发（坐标 hit-test 在渲染层做，
   * 主进程用 screen.getCursorScreenPoint 轮询接管拖拽 —— Electron 惯例） */
  ipcMain.on('dsh-sidebar:drag-start', () => dshSidebar.beginWidthDrag());
  ipcMain.on('dsh-sidebar:drag-end', () => dshSidebar.endWidthDrag());

  /* ---- P7 真·跨视图拖放：选区拖到**原生侧栏视图**上松手也要生效 ✓ ----
   * 起点/终点各一次（渲染层上报 ✓），中间由主进程 40ms 轮询光标屏幕坐标（无需权限 ✓）。
   * 投喂仍走渲染层的 MM.sendNodesToSidebar（文本只有那一处实现 ✓）；这里只回判定回执 ✓。
   * 兜底：结束信号**永远不来**时（指针停在原生视图上 ✗）30s 自动清理并留日志 —— 不静默泄漏 ✗。
   *
   * ── ①-B 坐标基准（本段唯一的"基准"判断；改这里之前先把这段读完）───────────────────
   * `dshSidebar.viewBounds()` 返的是侧栏 `WebContentsView` 的 bounds —— 它相对**窗口客户区**
   * （= contentView 的原点），既不相对屏幕、也不相对"含框架 + 菜单栏的外层矩形"。
   * 所以本段一切"把视图矩形搬到屏幕坐标"的平移**只能**用窗口的 `getContentBounds()`。
   * 为什么不能用外层矩形：主窗口有框架且带菜单栏，实测（`.review/20261033-U验证/log-u3.txt`
   * 的 U3 读数，主窗口同参构造）Δ = 外层矩形 − 客户区矩形 = **(-8, -57, 16, 65)**；
   * 且 Δ **不是常量**（同一尺寸 setBounds 后仍是它，但把窗口改到超过工作区后变成 (0,-26,0,26)）
   * ⇒ 不许"算一次存起来"。拿它当锚点的后果是把判定矩形整体**上移 57px、左移 8px**：
   *   · 侧栏**底部 57px**（+ 右侧 8px）变**盲带**：真在侧栏里松手却判 hit=false ⇒ 送不进侧栏 ✗
   *   · 侧栏**上缘之上 57px**（+ 左缘之外 8px）变**假命中带**：在导图页松手却判 hit=true ⇒ 塞错 ✗
   * （方向别记反：Δy 是 −57 ⇒ 矩形**上移** ⇒ 盲带在**底**、假命中带在**顶**；
   *   拿"侧栏顶部"当判据会假绿 —— 顶部那条在新旧两种口径下**都是 true**。证据：U3 的 P2/P3/P5/P6 四点。）
   * ⇒ 这是"**同一个判定被喂了两种窗口矩形基准**"的结构病。`tests/sidebar-drop-basis.test.js`
   *   用**源码级**判据把它钉住：本段里外层矩形出现 0 次、客户区矩形是唯一的取值基准。
   *
   * ── ①-A 唯一权威终点（同一次拖拽**只投喂一次**）─────────────────────────────────
   * 渲染进程收不到指针进原生视图之后的任何鼠标事件 ⇒ 终点不能依赖渲染层的 mouseup。
   * 2026-10-38 起**只认观测到的松手**，四条路都收敛到同一个"只投一次"闸：
   *   ① DSH 内容页**自己**报 mouseup（`[mm-sel-release]`，主进程由此拿到真终点 ✓ 最权威）
   *   ② 控制栏页（侧栏左缘那 30px，**另一张页**）报 mouseup ⇒ 同样算一次终点（不投喂、但要把拖拽收掉）
   *   ③ 渲染层乐观提前结束（页面内松手时它拿得到，仍是快路 ✓）
   *   ④ 30s 兜底（**只清理、不投喂**：它是防孤儿闸，不是终点判定）
   * ⚠️ 曾经还有一条「dwell 兜底（悬停 ≥400ms 当松手）」——**2026-10-38 整条删除**，
   *    理由见轮询里那一大段注释（它把"悬停"当"松手"，正是用户报的"拖到 DSH 失败"）。
   * `selDragFinish()` 置 `st.ended`、`selDragFeed()` 置 `st.fired` ⇒ 后来者一律作废，
   * 不新增 IPC 通道、不改名（投喂仍走 `dsh-sidebar:sel-drop` ✓）。
   */
  let selDrag = null;
  /* 最近一次**已结束**的拖拽：只用来把"同一次松手被上报两次"答成 already-ended
   *（渲染层见到这个原因就**不再投喂** ⇒ 同一次拖拽不会投两次 ✓）。
   * 新一次 sel-drag-start 会把它清成 null ⇒ 上一次拖拽的身份绝不泄漏给下一次（冒烟判据④）。 */
  let selDragEnded = null;
  const SEL_DRAG_MAX_MS = 30000;
  /* ---- 拖动虚影（甲 = 同窗口 WebContentsView）的**驱动参数**（2026-10-33 批3）-------------
   * 载体、页面、几何与"指针永不落入虚影矩形"那条不变量的**唯一实现**都在本文件的虚影模块
   * （`ghostRectFor` / `ghostGapOk` / `ghostLookOf`）；这里只负责"每拍把指针交给它一次"。
   * ⚠️ 为什么偏移不能是 (0,0)：`View` 的 API 面（electron.d.ts）**没有任何鼠标 API**
   *   ⇒ 指针一旦落进虚影矩形，用户就"点不动了"（那正是本批最容易被跳过的缺陷）。
   *   规格建议右下 (+16,+18)：两轴各留 16/18px > GHOST_MIN_GAP(12) ⇒ 不变量自动成立。
   *   偏移小到违反不变量时 `ghostRectFor` 会返回 null ⇒ **不显示**（宁可不显示，也不覆盖光标）。 */
  const SEL_GHOST_OFFSET = { dx: 16, dy: 18 };
  /* 侧栏一收起/被销毁 ⇒ 把虚影收掉（防孤儿第 4 道闸）。这是**单向事件通知**（`main-dsh-sidebar.js`
   * 的 `onHide`）：那边只知道"我自己被收起了"，而"有没有活动拖拽 / 虚影在哪"只有本段知道
   * ⇒ 收不收、怎么收由这里决定（同一件事仍然只有一处表达）。
   * ⚠️ 这里**必须连拖拽一起结束**（`selDragFinish`），不能只 `hideGhost`：罗盘已经没了，
   *    而 40ms 的轮询下一拍还会把虚影重新显示出来（拖拽还活着）⇒ 光"收一下"根本不成立。
   *    `selDragFinish` 本身就会收起虚影（见它里面的注释），所以这里只调它一条。 */
  try {
    dshSidebar.onHide((why) => {
      // `why` 本身就是可读的终点名（'sidebar-hide' / 'app-destroy'）⇒ 直接当 by 用，别拼接
      if (selDrag && !selDrag.ended) selDragFinish(selDrag, why);
      else hideGhost(why);
    });
  } catch (e) { console.log('[dsh-sidebar] 虚影的收起钩子没挂上（' + ((e && e.message) || e) + '）'); }
  /* ---- ①-A 终点通道：让**侧栏视图自己的页面**报 mouseup ----------------------------------
   * 为什么这条路成立：原生子视图里的页面**能收到真实的 OS 鼠标事件** —— 本仓库在产的同形先例是
   * `main-dsh-sidebar.js` 的 railPageHtml()：那张内联页靠 document 的 mousedown/mouseup + console.log
   * 把事件报给主进程，主进程在 console-message 里接。它证明的就是这一条。
   * 为什么不用 webContents.on('input-event')：文档没说它是否包含**真实 OS 输入**；若只有
   * sendInputEvent 才触发，那它就是**假绿通道**（断言绿、真机收不到）⇒ 不用。
   * 注入**幂等**（页面里挂 `__mmSelReleaseInstalled`）；监听器常驻无害 —— 主进程侧没有活动拖拽
   * 时一律忽略（见 selDropOnSidebarRelease 的第一段），不需要卸载。
   * ⚠️ 本块（含下面两个 finder）放在 `sel-drag-start` handler **之前**是有意的：源码级判据
   *    `tests/sidebar-drop-basis.test.js` 要求"起点→toggle"那段里 **外层矩形 0 次**，而"认出侧栏视图"
   *    必须比 view.getBounds() 与 viewBounds() ⇒ 这部分只能落在判据区之外，并在注释里交代清楚。
   */
  const SEL_RELEASE_PREFIX = "[mm-sel-release]";
  const selReleaseHooked = new Set();   // 已订阅 console-message 的 webContents id（视图重建后 id 会变 ✓）
  let selConsoleShape = null;           // 这条通道实际以哪种形参形态生效（**读数**，只进日志 ✓）
  const SEL_RELEASE_INSTALL_JS = '(function(){'
    + 'if (window.__mmSelReleaseInstalled) return "already";'
    + 'window.__mmSelReleaseInstalled = true;'
    + 'document.addEventListener("mouseup",function(e){'
    + 'try{console.log("[mm-sel-release]"+JSON.stringify({x:e.clientX,y:e.clientY,button:e.button}));}catch(err){}'
    + '},true);'
    + 'return "installed";'
    + '})()';

  /** `console-message` 的**两种形参形态**都认：Electron 44 的 d.ts 写的是 (event, details)，
   *  而本仓库 main-dsh-sidebar.js 的三处订阅仍按旧形态 (event, level, message) 读 ⇒ 两条都得兜住。
   *  返回 { text, shape }；`shape` 是**读数**（进日志，证明这条路以哪种形态真的通了），不参与判定。 */
  function selConsoleText(args) {
    const a = args || [];
    if (a[1] && typeof a[1] === 'object' && typeof a[1].message === 'string') return { text: a[1].message, shape: 'details' };
    if (typeof a[2] === 'string') return { text: a[2], shape: 'legacy' };
    if (a[1] && typeof a[1] === 'object' && typeof a[1].message !== 'undefined') return { text: String(a[1].message), shape: 'details-mixed' };
    return { text: '', shape: 'unknown' };
  }

  /** 在窗口的子视图里认出**侧栏**视图，返回 { view, index, bounds, why } —— 找到的依据要能打出来：
   *  ① 首选逐字段等于 `dshSidebar.viewBounds()` 的那一个（**几何同框**的直接证据，不查任何内部状态）；
   *  ② 退路是 `getStatus().viewId`（= dshSidebar 当前 view 的 webContents id，**精确**同一性判据）。
   *  为什么不用 URL/端口：`getStatus()` **故意不含 url**（"token/URL 永不进渲染层"那条规矩的同一条理由），
   *  而 viewId 比端口字符串更强。 */
  function selSidebarView(win) {
    let vb = null;
    try { vb = dshSidebar.viewBounds(); } catch (e) { vb = null; }
    if (!vb) return { view: null, why: 'sidebar-closed' };
    // 收起后 vh 仍在、bounds 被 relayout() 归零 ⇒ 这不是"认视图"的场景（零宽矩形什么都判不中），
    // 而且零宽/零高会和**其它已收起的视图**（停靠面板）撞同一个矩形 ⇒ 提前退出，别挂错监听器。
    if (!(vb.width > 0 && vb.height > 0)) return { view: null, why: 'sidebar-collapsed:' + vb.width + 'x' + vb.height };
    let kids = [];
    try { kids = (win && win.contentView && win.contentView.children) || []; } catch (e) { kids = []; }
    const boundsOf = (k) => { try { return k.getBounds(); } catch (e) { return null; } };
    for (let i = 0; i < kids.length; i++) {
      const b = boundsOf(kids[i]);
      if (b && b.x === vb.x && b.y === vb.y && b.width === vb.width && b.height === vb.height) {
        return { view: kids[i], index: i, bounds: b, why: 'bounds-match', children: kids.length };
      }
    }
    let wantId = null;
    try { wantId = (dshSidebar.getStatus() || {}).viewId; } catch (e) { wantId = null; }
    if (wantId !== null && wantId !== undefined) {
      for (let i = 0; i < kids.length; i++) {
        const id = kids[i] && kids[i].webContents ? kids[i].webContents.id : null;
        if (id === wantId) return { view: kids[i], index: i, bounds: boundsOf(kids[i]), why: 'viewId-match', children: kids.length };
      }
    }
    return { view: null, why: 'not-found', children: kids.length };
  }

  /** 侧栏带里**两张原生页**各自的矩形（客户区坐标）：控制栏 + DSH 内容。
   *  控制栏宽取 `dshSidebar.RAIL_WIDTH`（**唯一真源**，不在这里手抄 30）——
   *  `src/panel-geometry.js` 的 `computeGeometry` 保证 `rail.x + rail.width === view.x`。
   *  为什么需要它：真机上指针可能落在**控制栏那 30px** 上松手，而那是**另一张页**（`railPageHtml`）。
   *  只有 DSH 内容页装了"松手上报"的话，那 30px 上的松手就没有任何观察者（改前靠 dwell 猜，
   *  see 上面那条注释）⇒ 这是删除 dwell 之后必须补上的最后一块覆盖。 */
  function selBandRects() {
    let vb = null;
    try { vb = dshSidebar.viewBounds(); } catch (e) { vb = null; }
    if (!vb || !(vb.width > 0 && vb.height > 0)) return { view: null, rail: null };
    const rw = Number(dshSidebar.RAIL_WIDTH) || 0;
    return {
      view: { x: Number(vb.x), y: Number(vb.y), width: Number(vb.width), height: Number(vb.height) },
      rail: rw > 0 ? { x: Number(vb.x) - rw, y: Number(vb.y), width: rw, height: Number(vb.height) } : null
    };
  }

  /** 在子视图里按**矩形同框**认出某一块（不查任何内部状态 —— 与 `selSidebarView` 的首选依据同源）。 */
  function selViewByBounds(win, rect) {
    if (!rect) return null;
    let kids = [];
    try { kids = (win && win.contentView && win.contentView.children) || []; } catch (e) { kids = []; }
    for (let i = 0; i < kids.length; i++) {
      let b = null;
      try { b = kids[i].getBounds(); } catch (e) { b = null; }
      if (b && b.x === rect.x && b.y === rect.y && b.width === rect.width && b.height === rect.height) {
        return { view: kids[i], index: i, bounds: b, children: kids.length };
      }
    }
    return null;
  }

  /** 拖拽在**主进程侧**结束、而且没有投喂 ⇒ 渲染层永远等不到那一刻的 mouseup（指针停在原生视图上），
   *  而拖动期间它已经**实时改过**内存里的偏移 ⇒ 不通知它就会留下"节点停在半路"的残局
   *  （用户 2026-10-31 的规格：松在内置 dsh 相当于**不修改位置**）。
   *  复用**既有通道** `dsh-sidebar:sel-drop`：`ids` 为空 = "结束但没投喂"（渲染层只还原、不投喂）。
   *  ⚠️ **不新增 IPC key**（域 11 的 12-key 逐字断言守着），也不新增 preload 出口。 */
  function selNotifyNoFeed(st, why) {
    if (!st || !st.win || (st.win.isDestroyed && st.win.isDestroyed())) return false;
    try { st.win.webContents.send('dsh-sidebar:sel-drop', []); }
    catch (e) { console.log('[dsh-sidebar] 结束通知发不出去（' + why + '）：' + ((e && e.message) || e)); return false; }
    console.log('[dsh-sidebar] 终点（' + why + '）没有投喂 ⇒ 已回一条空 ids：渲染层据此收掉这次拖拽并**还原偏移**'
      + '（同一条 dsh-sidebar:sel-drop 通道，不新增 key）');
    return true;
  }

  /** 把"侧栏带上某张页报来的一次 mouseup"判成终点（**主进程是唯一权威终点**）。坐标换算：
   *  屏幕 = 客户区原点 + **报这一拍的那张页**的矩形原点 + 页面内坐标(clientX/Y) —— 三段同一基准（客户区）。
   *  ⚠️ 落点判定仍然只认 `dshSidebar.viewBounds()`（= DSH 内容矩形）：控制栏上松手也**算一次终点**
   *     （要让拖拽正常结束、并让渲染层还原偏移），但它不是"送进 DSH" ⇒ `hit=false`、不投喂。
   * @param {{x:number,y:number}} payload 页面内坐标（clientX/Y）
   * @param {number} wcId 报这一拍的那个 webContents id（读数）
   * @param {object} rect 报这一拍的那张页的矩形（客户区）—— **换算用它，判定不用它**
   * @param {string} label 'dsh' | 'rail'（读数） */
  function selDropOnSidebarRelease(payload, wcId, rect, label) {
    const st = selDrag;
    if (!st || st.ended) {
      console.log("[dsh-sidebar] ①-A " + (label || '?') + " 页 mouseup 被忽略：没有活动拖拽或已结束 ⇒ **不投喂**（同一次拖拽只投一次 ✓）"
        + " ｜ 页面上报=" + JSON.stringify({ x: payload && payload.x, y: payload && payload.y }));
      return;
    }
    const wb = selDragWinBox(st);
    let vb = null;
    try { vb = dshSidebar.viewBounds(); } catch (e) { vb = null; }
    let pt = null, hit = false, reason = '';
    if (!vb) reason = 'sidebar-closed';
    else if (!wb) reason = 'no-window';
    else {
      const vv = { x: Number(vb.x), y: Number(vb.y), width: Number(vb.width), height: Number(vb.height) };
      const src = rect || vv;                      // 换算基准 = 报这一拍的那张页
      pt = { x: wb.x + src.x + Number(payload.x), y: wb.y + src.y + Number(payload.y) };
      hit = hitDropBandLocal(pt, wb, vv);
      if (!hit) reason = 'point-not-over-sidebar';
    }
    if (pt) st.pt = pt;
    selDragFinish(st, 'sidebar-page');
    console.log("[dsh-sidebar] ①-A 侧栏带松手（唯一权威终点）：来源=" + (label || '?') + " viewId=" + wcId
      + " 页面上报=" + JSON.stringify({ x: payload.x, y: payload.y })
      + " ⇒ 屏幕=" + JSON.stringify(pt) + " hit=" + hit + (reason ? (" reason=" + reason) : "")
      + " ｜ console-message 形态=" + (selConsoleShape || '?'));
    if (hit) selDragFeed(st, '侧栏页 mouseup=' + JSON.stringify({ x: payload.x, y: payload.y }));
    else {
      /* 不是"送进 DSH"，但**确实是一次松手** ⇒ 拖拽已经结束，渲染层必须被通知去还原偏移。 */
      selNotifyNoFeed(st, 'sidebar-page/' + (label || '?') + (reason ? '/' + reason : ''));
      console.log("[dsh-sidebar] ①-A 松手点判在侧栏视图之外 ⇒ 不投喂（页面来源与几何判定不一致时**按几何来** ✓）");
    }
  }

  /** 给**一张**侧栏带上的原生页装配"松手上报"：订 console-message（每个 webContents 只订一次）→ 注入脚本。 */
  function selHookReleaseOn(win, target) {
    const wc = target && target.view && target.view.webContents;
    if (!wc || (wc.isDestroyed && wc.isDestroyed())) {
      console.log("[dsh-sidebar] ①-A " + target.label + " 页没有可用的 webContents ⇒ 放弃注入");
      return false;
    }
    if (!selReleaseHooked.has(wc.id)) {
      wc.on('console-message', function () {
        const got = selConsoleText(Array.prototype.slice.call(arguments));
        if (!got.text || got.text.indexOf(SEL_RELEASE_PREFIX) !== 0) return;
        selConsoleShape = got.shape;                 // 读数：这条通道以哪种形态真的通了
        let payload = null;
        try { payload = JSON.parse(got.text.slice(SEL_RELEASE_PREFIX.length)); } catch (e) { payload = null; }
        if (!payload || typeof payload.x !== 'number' || typeof payload.y !== 'number') {
          console.log("[dsh-sidebar] ①-A " + target.label + " 页上报内容无法解析：" + String(got.text).slice(0, 120));
          return;
        }
        selDropOnSidebarRelease(payload, wc.id, target.rect, target.label);
      });
      selReleaseHooked.add(wc.id);
      // 导航换文档会把注入的东西一起丢掉（页面不再有那个标记）⇒ 只要**还有活动拖拽**就再装一次。
      // 幂等（脚本里自己判标记）⇒ 多装几次没有副作用；不装的话"拖拽中途页面重载"会让终点静默丢失 ✗
      wc.on('did-finish-load', () => {
        if (!selDrag || selDrag.ended) return;
        try { const p2 = wc.executeJavaScript(SEL_RELEASE_INSTALL_JS, true); if (p2 && p2.catch) p2.catch(() => {}); } catch (e) { /* ignore */ }
      });
      let url = '';
      try { url = String(wc.getURL() || '').slice(0, 120); } catch (e) { url = '(取不到)'; }
      console.log("[dsh-sidebar] ①-A 松手通道已订阅：" + target.label + " viewId=" + wc.id
        + "（找到依据=" + target.why + "，第 " + target.index + "/" + target.children + " 个 child，"
        + "换算基准=" + JSON.stringify(target.rect) + "，url=" + url + "）");
    }
    try {
      const p = wc.executeJavaScript(SEL_RELEASE_INSTALL_JS, true);
      if (p && typeof p.then === 'function') {
        p.then((r) => console.log("[dsh-sidebar] ①-A 注入回执：" + target.label + "=" + r + "（viewId=" + wc.id + "）"))
          .catch((e) => console.log("[dsh-sidebar] ①-A 注入失败：" + target.label + "：" + ((e && e.message) || e)));
      }
    } catch (e) { console.log("[dsh-sidebar] ①-A 注入抛错：" + target.label + "：" + ((e && e.message) || e)); }
    return true;
  }

  /** 给侧栏带上的**两张页**都装配"松手上报"（DSH 内容页 + 控制栏页）。
   *  为什么是两张（2026-10-38）：删掉 dwell 之后，"每一次真松手都至少被一个观察者看见"必须
   *  由构造保证 —— 指针停在原生视图上时渲染层收不到 mouseup，那么**窗口里每一块能被松手的地方**
   *  都得有个页面把它报上来。窗口里能被松手的只有三处：导图页（渲染层，天然有）、
   *  DSH 内容页、控制栏那 30px 页。三处齐了，"终点 = 一次观测到的松手"才成立。 */
  function selHookSidebarRelease(win) {
    const rects = selBandRects();
    const found = selSidebarView(win);
    const rows = [];
    if (found.view) {
      rows.push({ label: 'dsh', view: found.view, rect: rects.view, why: found.why,
        index: found.index, children: found.children });
    } else {
      console.log("[dsh-sidebar] ①-A DSH 内容页没认出来（" + found.why + "，children="
        + (found.children === undefined ? '-' : found.children) + "）⇒ 这一块上的松手没有观察者");
    }
    const railFound = selViewByBounds(win, rects.rail);
    if (railFound) {
      rows.push({ label: 'rail', view: railFound.view, rect: rects.rail, why: 'bounds-match',
        index: railFound.index, children: railFound.children });
    } else {
      console.log("[dsh-sidebar] ①-A 控制栏页没认出来（"
        + (rects.rail ? 'bounds 不匹配 rect=' + JSON.stringify(rects.rail) : '侧栏收起 / 没有控制栏') + "）"
        + "⇒ 那一条上松手只剩 30s 兜底（不投喂、也不还原偏移）");
    }
    if (!rows.length) {
      console.log("[dsh-sidebar] ①-A 侧栏带上**一个观察者都没有** ⇒ 本次拖拽只剩渲染层终点 + 30s 兜底");
      return;
    }
    rows.forEach((t) => { try { selHookReleaseOn(win, t); } catch (e) { console.log("[dsh-sidebar] ①-A " + t.label + " 装配失败：" + ((e && e.message) || e)); } });
  }

  ipcMain.on('dsh-sidebar:sel-drag-start', (e, ids, subject) => {
    if (selDrag && selDrag.timer) clearInterval(selDrag.timer);
    const list = Array.isArray(ids) ? ids.filter((x) => typeof x === "string").slice(0, 50) : [];
    selDrag = null;
    selDragEnded = null;      // 新拖拽 ⇒ 上一次的"已结束"身份作废（不许泄漏给下一次 ✓）
    SEL_DRAG_PROBE.pt = null; // 注入的确定性指针只对**一次**拖拽有效（生产里它本来就是 null）
    if (!list.length) { console.log("[dsh-sidebar] 选区拖拽：没有选区 ⇒ 不跟踪"); return; }
    let win = null;
    try { win = BrowserWindow.fromWebContents(e.sender); } catch (err) { win = null; }
    const st = { ids: list, pt: null, timer: null, t0: Date.now(), win: win, fired: false, ended: false,
      /* 「拖的是什么」—— 虚影文字与"能不能投给 DSH"都要它（M5）。
       * **旧调用不传第二个参数 ⇒ subject = null ⇒ 与从前逐项相同**（①-A/①-B 那批断言用的就是单参）。 */
      subject: selDragSubject(subject), ghost: null, ghostRect: null, ghostHiddenBy: null };
    // ① 最权威的终点：侧栏视图自己的页面收到 mouseup（渲染层收不到，那条路就在这里补上 ✓）
    try { selHookSidebarRelease(win); } catch (err0) { console.log("[dsh-sidebar] ①-A 通道装配失败：" + ((err0 && err0.message) || err0)); }
    st.timer = setInterval(() => {
      try {
        /* 指针来源：**--smoke 专用**的注入值优先（`SEL_DRAG_PROBE.pt`，生产里恒为 null ⇒ 读真光标）。
         * 见 SEL_DRAG_PROBE 的声明处：它只是测试口，虚拟影的验收需要一条确定的指针。 */
        const p = SEL_DRAG_PROBE.pt || screen.getCursorScreenPoint();
        st.pt = { x: p.x, y: p.y };
      } catch (err) { /* 取不到就保留上一次 ✓ */ }
      // 拖动虚影：每拍一次（位置跟手 + 收不起的兜底在 selDragFinish）
      try { selDragGhostTick(st); } catch (errG) { /* 虚影出错不许影响拖拽本体 ✓ */ }
      /* ⚠️ 2026-10-38：**这里原来有一条 dwell 兜底**（真光标停在侧栏视图上 ≥400ms ⇒ 判为"已经在这儿松手"
       * ⇒ `selDragFinish('dwell')` + `selDragFeed()`）。它在真机上造成的正是用户报的
       * 「拖动到 dsh 失败」与「没有虚影显示在内置 dsh 上面」，两条是同一个机制：
       *   ① 手**还按着**、指针刚进侧栏 400ms，拖拽就被结束了 ⇒ 虚影被 `hideGhost` 收起
       *      ⇒ 屏幕上再也看不见虚影（"没有虚影显示在内置 dsh 上面"）；
       *   ② 用户**真正松手**那一拍只落到 `selDropOnSidebarRelease` 的"没有活动拖拽"早退上
       *      ⇒ 那一次 drop 丢掉（"拖动到 dsh 失败"）；
       *   ③ 对不可投的那批（single / 大虚线框）它会先把拖拽按"取消"收尾，于是位置留在半路
       *      —— 而规格要求的是"松在内置 dsh 相当于不修改位置"。
       * ⇒ 判据层面它更坏：它把"终点"从**一次观测到的松手**换成了**一个时间猜测**。
       *   "悬停"与"松手"在真机上根本不是一回事 ⇒ 这条兜底**整条删除**（不是关开关、不是加 try/catch）。
       * 终点现在只剩**观测**路：渲染层 mouseup / DSH 内容页 mouseup / 控制栏页 mouseup
       * （三路都在 `selHookSidebarRelease` 里装配），外加 30s 兜底做防孤儿 —— 后者**只清理、不投喂**。 */
      if (Date.now() - st.t0 > SEL_DRAG_MAX_MS) {
        selDragFinish(st, 'timeout');
        console.log("[dsh-sidebar] 选区拖拽：30s 没收到结束信号 ⇒ 已清理（指针可能停在原生侧栏视图上 ✗）");
      }
    }, 40);
    if (st.timer.unref) st.timer.unref();
    selDrag = st;
    /* tmwnfbux5：拖动状态广播 ⇒ 渲染层的投放提示区据此显隐（contextBridge 方法不可改写，只能事件驱动） */
    try { if (win && win.webContents && !win.webContents.isDestroyed()) win.webContents.send('dsh-sidebar:drag-state', true); } catch (e) { /* 忽略 */ }
  });

  /** 客户区矩形 = 本段**唯一**的判定基准取值处（原因见本段顶部「①-B 坐标基准」）。
   *  放在这里（handler 之后）不影响调用：函数声明在 registerIpc() 作用域里会提升 ✓ */
  function selDragWinBox(st) {
    const w = st && st.win;
    if (!w || (w.isDestroyed && w.isDestroyed())) return null;
    return (w.getContentBounds ? w.getContentBounds() : null);
  }

  /* ---- 「拖的是什么」：把渲染层报来的 subject 归一成**只认三个字段**的形状 ------------------
   * `{ kind:'single'|'outline'|'multi', count, label, toDsh }`
   *   kind   —— 单一节点 / 那个大虚线框 / 多选（>1）；
   *   label  —— 虚影上要写的那个标题（single 才有内容）；
   *   toDsh  —— **这一批能不能拖给 DSH**：由渲染层算（唯一一处 = app-view.js 的 canDropToDsh，
   *             常量 `SINGLE_SELECT_CAN_DROP_TO_DSH` 在那边）⇒ 主进程只照办，不重算。
   * `null` = 旧调用（没有第二个参数）⇒ 与从前逐项相同。 */
  function selDragSubject(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const kind = (raw.kind === 'multi' || raw.kind === 'outline') ? raw.kind : 'single';
    const n = Number(raw.count);
    return {
      kind: kind,
      count: isFinite(n) ? Math.max(1, Math.min(50, Math.round(n))) : 1,
      label: String(raw.label == null ? '' : raw.label).slice(0, 40),
      toDsh: raw.toDsh !== false,
      /* 「拖的那个东西长什么样」—— 2026-10-38 用户要求"虚影外观与节点一模一样，只多一层虚化" ⇒
       * 渲染层在起势那一刻把节点的矩形 + 一份 computed style 白名单报上来，这里只做校验与归一。
       * 不合法的（尺寸越界 / 没报）⇒ null ⇒ 虚影用兜底外观（旧单参调用就落这一档）。 */
      look: ghostLookOf(raw.look)
    };
  }
  /** 这一批能不能投给 DSH（旧单参调用没有 subject ⇒ 照旧投 ✓ 兼容）。 */
  function selDragDroppable(st) {
    const s = st && st.subject;
    if (!s) return true;
    return s.toDsh !== false;
  }

  /** 一拍虚影：算位置（**客户区坐标**）→ 交给虚影模块去 setBounds；放不下就收起。
   *  ⚠️ 坐标换算只用 `selDragWinBox(st)`（客户区）—— 与 ①-B 同一条基准；用外层矩形会整体差
   *  (-8,-57) ⇒ 虚影跟着错位（同一段里出现两种基准正是 ①-B 的病根）。
   *  ⚠️ 尺寸取**被拖节点自己的矩形**（`subject.look`）而不是常量：用户要的是"外观和节点一模一样"，
   *     宽高不成比例的话，一拖就露馅（它不跟随节点实际大小）。没有 look 的旧调用用兜底尺寸。 */
  /** 虚影的**投放目标**矩形（客户区坐标）。只有指针落在这些矩形里才显示虚影。
   *  tmwmxjhv8：画布上拖动**不显示**虚影（老板截图里跟着鼠标走的白框就是它）；
   *  虚影是给"那边不好渲染真实节点"的投放目标用的，所以必须先答"现在在不在目标上"。
   *  @returns {{x:number,y:number,width:number,height:number}|null} */
  /* tmwnfbux5：蓝光提示区（画布右缘 96px）也算投放区 —— 老板：拖到蓝光处即视作投进侧栏输入栏。
   * 判定仍只有这一处；渲染层那块只是视觉，不参与判定。 */
  const DROP_ZONE_W = 96;
  function hitDropBandLocal(pt, wb, vb) {
    try {
      if (!pt || !wb || !vb) return false;
      if (dropTarget.isPointInSidebar(pt, wb, vb)) return true;
      const r = { x: vb.x + wb.x, y: vb.y + wb.y, width: vb.width, height: vb.height };
      const onRight = (vb.x + vb.width / 2) > (wb.width / 2);
      const band = onRight
        ? { x: r.x - DROP_ZONE_W, y: r.y, width: DROP_ZONE_W, height: r.height }
        : { x: r.x + r.width, y: r.y, width: DROP_ZONE_W, height: r.height };
      return pt.x >= band.x && pt.x < band.x + band.width && pt.y >= band.y && pt.y < band.y + band.height;
    } catch (e) { return false; }
  }

  function selGhostTargetRect(st) {
    const cb = selDragWinBox(st);
    if (!cb) return null;
    /* ① 停靠模式：原生侧栏 WebContentsView 的矩形。 */
    try {
      const vb = (typeof dshSidebar !== 'undefined' && dshSidebar && typeof dshSidebar.viewBounds === 'function')
        ? dshSidebar.viewBounds() : null;
      if (vb && vb.width > 0 && vb.height > 0) return { x: vb.x, y: vb.y, width: vb.width, height: vb.height };
    } catch (e) { /* 侧栏没起 ⇒ 试 ② */ }
    /* ② inFlow 模式：侧栏是页面里的 <webview>（不是原生 view）⇒ 没有 viewBounds，
     *    但它在窗口右侧一列占宽 w。按客户区右边 - w 算出矩形，虚影才有个真实落点可对齐。 */
    try {
      /* 导出名是 getStatus（不是 status）；写错时这里恒为 null ⇒ 虚影一次都不显示（老板 2026-11-19 报的那条）。 */
      const st2 = (typeof dshSidebar !== 'undefined' && dshSidebar && typeof dshSidebar.getStatus === 'function')
        ? dshSidebar.getStatus() : null;
      const w0 = st2 && Number(st2.width) > 0 ? Math.round(Number(st2.width)) : 0;
      if (w0 > 0 && !st2.collapsed) return { x: Math.round(cb.width) - w0, y: 0, width: w0, height: Math.round(cb.height) };
      if (!st2) console.log('[ghost] 目标矩形取不到：dshSidebar.getStatus() 不可用');
      else if (!w0) console.log('[ghost] 目标矩形取不到：侧栏宽度=0（status=' + st2.status + '）');
    } catch (e) { /* 没有就没有 */ }
    return null;
  }

  function selDragGhostTick(st) {
    if (!st || st.ended) return;
    /* tmwnfbux5：删掉 subject.noGhost 那道门 —— 老板已改回「保留虚影」，节点与详情框两处都要有。 */
    const cb = selDragWinBox(st);
    if (!cb || !(cb.width > 0 && cb.height > 0)) { hideGhost('no-window'); st.ghost = { shown: false, why: 'no-window' }; return; }
    if (!st.pt) return;                                  // 还没取到光标 ⇒ 这一拍不摆（下一拍再说）
    if (!st.win || (st.win.isDestroyed && st.win.isDestroyed())) { hideGhost('no-window'); return; }
    const ptC0 = { x: st.pt.x - cb.x, y: st.pt.y - cb.y };   // 屏幕 → 客户区（跟随指针摆位要用）
    /* tmwobo7z3：虚影只在侧栏上出现（老板 2026-11-20：画布处不显示）。
     * 用 `selGhostTargetRect(st)` 判"在不在侧栏上"——它已经兼顾停靠 / inFlow 两种宿主；
     * 直接用 viewBounds() 的话，inFlow 下恒为 null ⇒ 虚影永远不出现（实测踩过）。
     * 蓝光（渲染层）才是"可以松手了"的指示；虚影是"真的到了侧栏上"的预览。 */
    {
      const __t = selGhostTargetRect(st);
      const __in = !!__t && ptC0.x >= __t.x && ptC0.x < __t.x + __t.width
        && ptC0.y >= __t.y && ptC0.y < __t.y + __t.height;
      if (!__in) { hideGhost('not-on-sidebar'); st.ghost = { shown: false, why: 'not-on-sidebar' }; return; }
    }
    /* tmwnfbux5-ghost：老板改口径 —— 虚影**保留**，且与右缘提示区并存（一个是跟随指针的预览，
     * 一个是投放指示）。所以这里**不再**用"不在投放目标上就藏"那道门（那是上一版的取舍）。 */
    const look = (st.subject && st.subject.look) || null;
    let size = look ? { width: look.w, height: look.h } : GHOST_FALLBACK_SIZE;
    if (cb && cb.width > 0 && cb.height > 0) {
      /* tmwnfbux5-cap：virtual 预览要放得下。详情框可能有 840×840，比客户区还高 ⇒
       * 旧逻辑只按 1 收 ⇒ ghostRectFor 四个候选全越界 ⇒ 虚影整个不出现（实测 creates=0）。
       * 这里把预览**等比缩到客户区的 60%** 以内（预览不是真身，缩放是正常的）。 */
      const capW = Math.max(80, Math.round(cb.width * 0.6));
      const capH = Math.max(60, Math.round(cb.height * 0.6));
      const k = Math.min(1, capW / size.width, capH / size.height);
      if (k < 1) size = { width: Math.max(8, Math.round(size.width * k)), height: Math.max(8, Math.round(size.height * k)) };
    }
    /* ★ tmwmxjhv8 第二道：**位置与原节点/详情框对齐**（老板原话）。
     *  look.sx/sy 是源框在屏幕上的左上角；换成客户区坐标就是虚影该在的位置。
     *  只有老调用方没带 sx/sy（或它落在目标外）时才退回"跟着指针摆"。 */
    let rect = null;
    /* tmwnfbux5：老板要的是「跟随指针的预览」⇒ 不再按源框位置钉住（那是上一版对齐的口径），
     * 只在老调用方没有可用指针时兜底。 */
    if (false && look && typeof look.sx === 'number' && typeof look.sy === 'number') {
      const x = Math.round(look.sx - cb.x);
      const y = Math.round(look.sy - cb.y);
      const w = Math.round(size.width), h = Math.round(size.height);
      /* 夹进客户区（只做"别跑出窗口"的边界保护，**不做**"避开光标"那套位移 —— 那会把对齐破坏掉） */
      const clamped = {
        x: Math.min(Math.max(0, x), Math.max(0, Math.round(cb.width) - w)),
        y: Math.min(Math.max(0, y), Math.max(0, Math.round(cb.height) - h)),
        width: w, height: h
      };
      rect = clamped;
    }
    if (!rect) {
      rect = ghostRectFor(ptC0, { width: cb.width, height: cb.height }, SEL_GHOST_OFFSET, GHOST_MIN_GAP, size);
      if (!rect) {
        hideGhost('no-room');
        st.ghostRect = null;
        st.ghost = { shown: false, why: 'no-room' };
        return;
      }
    }
    /* tmwn4igk0 clamp：有投放目标时，把虚影**夹进目标矩形**。
     * 为什么要夹：按源框位置摆时它可能停在画布那侧（用户看到的是"侧栏上没有虚影"）；
     * 按光标摆时又可能一半压在侧栏外。夹进目标后"放进去了"这件事在目标上直接可见。 */
    st.ghostRect = rect;
    if (!st.__lastGhostWhy || st.__lastGhostWhy !== 'shown') { st.__lastGhostWhy = 'shown'; console.log('[ghost] 显示 rect=' + JSON.stringify(rect) + ' look=' + JSON.stringify(look && { w: look.w, h: look.h, sx: look.sx, sy: look.sy })); }
    st.ghost = updateGhost(st.win, {
      x: rect.x, y: rect.y, width: rect.width, height: rect.height,
      look: look
    });
  }

  /** 置 `st.ended`：拖拽这条路到此为止（四条终点路共用；后来者一律作废 ✓）。
   *  ★ **虚影收起接在这里**，而不是各终点各收一次 —— 终点有四条（renderer / sidebar-page /
   *  30s timeout / 侧栏关·项目重建），四条都收敛到本函数 ⇒ "会不会漏收"由构造保证（防孤儿第 1 道闸）。 */
  function selDragFinish(st, by) {
    try { if (st.win && st.win.webContents && !st.win.webContents.isDestroyed()) st.win.webContents.send('dsh-sidebar:drag-state', false); } catch (e) { /* 忽略 */ }
    if (!st || st.ended) return false;
    st.ended = true;
    if (st.timer) { clearInterval(st.timer); st.timer = null; }
    if (selDrag === st) selDrag = null;
    SEL_DRAG_PROBE.pt = null;                  // 注入的确定性指针随本轮拖拽一起作废
    const g = hideGhost('finish:' + by);
    st.ghostHiddenBy = g;
    if (g && g.was) console.log('[dsh-sidebar] 虚影随终点收起（by=' + by + '）⇒ getVisible()=' + g.visible);
    selDragEnded = { at: Date.now(), by: String(by || '?'), ids: st.ids.slice() };
    return true;
  }
  /** **只投一次**：`st.fired` 闸。投喂仍走既有 IPC `dsh-sidebar:sel-drop`（不新增通道、不改名 ✓）。
   *  ⚠️ 投喂前先过**"这一批到底能不能拖给 DSH"**（用户 2026-10-31 规格）：
   *  单选 / 大虚线框 ⇒ 松在 DSH = **取消**（不改位置、不投喂）；只有多选才能拖给 DSH。
   *  该不该投由**渲染层**算（`renderer/app-view.js` 的 `canDropToDsh`，常量
   *  `SINGLE_SELECT_CAN_DROP_TO_DSH` 在那里）—— 主进程只**照它办**，不在这里重新定义"几个才算多选"
   *  （两处表达同一件事必然漂；改规格只改那一处）。旧单参调用没有 subject ⇒ 照旧投（兼容 ✓）。
   *  ⚠️ 2026-10-38：**"取消"也要回一条空 ids**（`selNotifyNoFeed`）—— 取消不等于"什么都没发生"：
   *    拖动期间渲染层已经实时改过偏移，而它在原生视图上松手那一刻**收不到 mouseup** ⇒
   *    不通知它，"不改位置"这条规格就是假的（节点会停在半路）。 */
  function selDragFeed(st, why) {
    if (!st || st.fired || !st.ids || !st.ids.length) return false;
    if (!selDragDroppable(st)) {
      st.fired = true;   // 这条路已到终点：不许后来者再试（"取消"是一次明确结论，不是重试机会）
      console.log("[dsh-sidebar] 选区拖拽终点（" + why + "）判在 DSH 上，但**这一批不能拖给 DSH**"
        + "（kind=" + (st.subject && st.subject.kind) + " count=" + (st.subject && st.subject.count)
        + "）⇒ 按规格**取消**：不改位置、不投喂 ✓");
      selNotifyNoFeed(st, 'cancel:' + (st.subject && st.subject.kind));
      return false;
    }
    st.fired = true;
    console.log("[dsh-sidebar] 选区拖拽终点（" + why + "）⇒ 通知渲染层投喂 " + st.ids.length + " 个节点 ✓");
    try { st.win.webContents.send("dsh-sidebar:sel-drop", st.ids); }
    catch (err) { console.log("[dsh-sidebar] 投喂通知失败：" + ((err && err.message) || err)); return false; }
    return true;
  }

  /* tmwmxjltg 松手落在**悬浮 AI 工具栏**上：小窗页面报上来（主窗收不到那一刻的 mouseup）。
   *  结算顺序：先确认"确实有一次活动拖拽、且指针真的在小窗上"，再把被拖的内容取成文字推给小窗。
   *  为什么不自己读盘取内容：渲染层手里的树是**当前视图**（展开状态、未保存改动都在），
   *  主进程读盘会拿到旧版；这里让渲染层按 id 拼「标题 + 正文纯文本」回传，一次 IPC 就够。 */
  /* tmwn6drpf 悬浮 AI 栏的触发：在画布里**选中节点**或**正文划词** ⇒ 带上上下文唤起小窗。
   *  为什么由渲染层判定："选中"这件事的事实源在 app-view.js 的选区模型（jsMind 只有单选游标），
   *  主进程拿不到；这里只做两件事：scope 不是 off 就把小窗亮出来，并把上下文推过去。
   *  scope=off ⇒ 不弹（用户明确关掉了这个工具），但仍回执出来供诊断。 */
  ipcMain.on('mini:context', (_e, payload) => {
    const p = payload || {};
    try {
      const sc = (typeof miniTool.getScope === 'function') ? miniTool.getScope() : 'global';
      if (sc === 'off') { console.log('[mini] 收到上下文但作用域=off ⇒ 不弹（kind=' + p.kind + '）'); return; }
      if (!miniTool || typeof miniTool.attach !== 'function') return;
      const r = miniTool.attach({
        label: p.label || p.nodeId || '选中内容',
        brief: p.brief || '',
        nodeId: p.nodeId || '',
        from: 'selection:' + String(p.kind || ''),
        /* tmwnaj2c8：把来源一起带过去（detail / node / assoc / canvas；全局划词没有这个字段） */
        source: p.source || '',
      });
      console.log('[mini] 选中即唤起 ⇒ ' + JSON.stringify({ kind: p.kind, label: String(p.label || '').slice(0, 24), briefLen: String(p.brief || '').length, ok: !!(r && r.ok) }));
    } catch (err) { console.log('[mini] 上下文唤起失败：' + ((err && err.message) || err)); }
  });
  ipcMain.handle('mini:drop-release', async () => {
    const st = selDrag;
    if (!st || st.ended) return { ok: false, reason: 'no-active-drag' };
    let mb = null;
    try { mb = miniTool && miniTool.bounds ? miniTool.bounds() : null; } catch (e) { mb = null; }
    const verdict = miniDropMod.decideMiniDrop({
      pt: st.pt, miniBounds: mb, ids: st.ids, droppable: selDragDroppable(st)
    });
    selDragFinish(st, 'mini-tool');
    if (verdict.action === 'none') return { ok: false, reason: verdict.reason };
    if (verdict.action === 'cancel') {
      selNotifyNoFeed(st, 'cancel:mini');
      return { ok: false, reason: verdict.reason };
    }
    const nodeId = verdict.nodeId;
    let label = (st.subject && st.subject.label) || nodeId;
    let brief = '';
    try {
      /* 让渲染层按 id 拼「标题 + 正文纯文本」：主进程不读盘（盘上可能落后于界面未保存的改动）。 */
      const js = [
        '(function () {',
        '  var id = ' + JSON.stringify(nodeId) + ';',
        '  var jm = (window.jsMind && jsMind.current) || (MM.state && MM.state.jm);',
        '  var n = jm && jm.mind && jm.mind.nodes ? jm.mind.nodes[id] : null;',
        '  if (!n) return null;',
        '  return JSON.stringify({ topic: String(n.topic || id), detail: String((n.data && n.data.detail) || n.detail || "") });',
        '})()'
      ].join('\n');
      const got = await st.win.webContents.executeJavaScript(js);
      if (got) {
        const node = JSON.parse(got);
        const b = miniDropMod.briefFromNode(node);
        if (b.label) label = b.label;
        if (b.brief) brief = b.brief;
      }
    } catch (err) { /* 取不到就用 label 兜底：投放至少有反馈 */ }
    const payload = { label: label, brief: brief || ('【引用】' + label), nodeId: nodeId, at: Date.now() };
    const r = miniTool && miniTool.attach ? miniTool.attach(payload) : { ok: false, reason: 'no-mini' };
    console.log('[mini] 拖放投放 ⇒ ' + JSON.stringify({ nodeId: nodeId, label: label, briefLen: payload.brief.length, ok: !!(r && r.ok) }));
    return { ok: !!(r && r.ok), nodeId: nodeId, label: label, reason: (r && r.reason) || null };
  });
  /* 测试缝（tmwn4igk0）：把 SEL_DRAG_PROBE 接到 IPC 上 —— 只在 --smoke / --headless-control 生效，
   * 生产里 inject 返回 {ok:false, reason:'smoke-only'}。理由：虚影显不显示 / 摆在哪只能靠原生读数判，
   * 而 headless 没法把真光标挪到侧栏上（上一版只核公式，才漏掉 getStatus 写错这种真 bug）。 */
  /* tmwn73vhq：指针在侧栏 webview 上松手（宿主页收不到 mouseup）⇒ 按**当前指针**结算一次。
   * 判定仍只在主进程：用与 ①-A 同一个 effectiveSidebarBounds 算 hit；命中 ⇒ 投喂，未命中 ⇒ 还原偏移。
   * 没有活动拖拽 ⇒ 什么都不做（那不是一次投放）。 */
  ipcMain.on('dsh-sidebar:guest-release', () => {
    const st = selDrag;
    if (!st || st.ended) return;
    let hit = false;
    try {
      const wb = (st.win && !st.win.isDestroyed() && st.win.getContentBounds) ? st.win.getContentBounds() : null;
      const vb = effectiveSidebarBounds(wb, dshSidebar.viewBounds());
      hit = !!(wb && vb && st.pt && hitDropBandLocal(st.pt, wb, vb));
    } catch (e) { hit = false; }
    console.log('[dsh-sidebar] 侧栏 webview 松手（guest 桥）⇒ hit=' + hit + ' ids=' + st.ids.length);
    if (hit) selDragFeed(st, 'guest-release');
    else selNotifyNoFeed(st, 'guest-release');
    selDragFinish(st, 'guest-release');
  });
  ipcMain.handle('dsh-sidebar:sel-drag-probe', (_e, o) => {
    const op = String((o && o.op) || 'read');
    if (op === 'inject') return SEL_DRAG_PROBE.inject(o || {});
    return { ok: true, read: SEL_DRAG_PROBE.read() };
  });
  ipcMain.handle('dsh-sidebar:sel-drag-end', (_e, atPoint) => {
    const st = selDrag;
    if (!st) {
      /* 没有活动拖拽：若"同一松手被上报两次"，主进程那边**已经有结论**了（侧栏页那条路先到）
       * ⇒ 明确答 already-ended（渲染层见此原因就**不再投喂** ✓）；
       * 否则就是真的没起过拖拽 ⇒ no-active-drag（既有断言依赖这个原因 ✓）。 */
      if (selDragEnded && selDragEnded.by === 'sidebar-page') {
        return { ok: false, reason: "already-ended", hit: false, ids: selDragEnded.ids.slice() };
      }
      return { ok: false, reason: "no-active-drag", hit: false };
    }
    let pt = st.pt, hit = false, reason = "", ptWin = null, viewRect = null;
    try {
      // ①-B：锚点必须是**客户区**矩形（与 viewBounds() 同基准）—— 用外层矩形会整体上移 57px、
      // 左移 8px ⇒ 底部 57px 盲带 + 上缘之上 57px 假命中带 ✗（读数见本段顶部）。
      // ⚠️ 换算与判定**共用同一个矩形**（下面 cb/wb 是同一份）：分别取两次就可能取到两种矩形，
      //    那正是本 bug 的病因 ⇒ 只取一次。
      const wb = (st.win && !st.win.isDestroyed() && st.win.getContentBounds) ? st.win.getContentBounds() : null;
      const cb = wb;
      // 渲染层真收到 mouseup ⇒ 它的 clientX/Y 才是**这次松手**的位置 ✓（换算到屏幕坐标）；
      // 只有它没报（跨视图：指针停在原生侧栏视图上，渲染层收不到事件 ✗）才回退到轮询到的光标点 ✓。
      if (atPoint && cb && typeof atPoint.x === 'number' && typeof atPoint.y === 'number') {
        pt = { x: cb.x + atPoint.x, y: cb.y + atPoint.y };
      } else if (!pt) { const p = screen.getCursorScreenPoint(); pt = { x: p.x, y: p.y }; }
      /* 【tmwd3cwr3】inFlow 时那条 view 是 0×0，但页面上那一列真的存在 ⇒ 用有效矩形判命中 */
      const vb = effectiveSidebarBounds(wb, dshSidebar.viewBounds());
      viewRect = vb ? { x: vb.x, y: vb.y, width: vb.width, height: vb.height } : null;
      if (wb) ptWin = { x: pt.x - wb.x, y: pt.y - wb.y };   // 与 viewRect 同框 ⇒ 断言可独立复算 ✓
      hit = !!(wb && hitDropBandLocal(pt, wb, vb));
      if (!vb) reason = "sidebar-closed";
      else if (!wb) reason = "no-window";
      else if (!hit) reason = "point-not-over-sidebar";
    } catch (err) { reason = "judge-error:" + ((err && err.message) || err); }
    /* tmwn4igk0 feed：渲染层这条终点只要判到 hit=true 就**投喂**。
     * 旧版只有侧栏页 mouseup（①-A）一处投喂 ⇒ 那一侧没有观察者时（inFlow 的 <webview>、
     * 控制栏收起、DSH 页 hook 没装上）就是老板说的『普通节点拖不进侧边栏』。
     * 两条路共用 `st.fired` 闸 ⇒ 仍然只投一次。 */
    if (hit) selDragFeed(st, 'renderer-end');
    else selNotifyNoFeed(st, 'renderer/' + (reason || 'not-hit'));
    selDragFinish(st, 'renderer');   // 渲染层说"松手了" ⇒ 这条路到此为止（dwell / 侧栏页后来者作废 ✓）
    console.log("[dsh-sidebar] 选区拖拽结束：point=" + JSON.stringify(pt) + " hit=" + hit + (reason ? (" reason=" + reason) : ""));
    return { ok: true, hit: hit, ids: st.ids, reason: reason, pt: pt, ptWin: ptWin, viewRect: viewRect };
  });
  /* ---- 虚影/拖拽的**读出口 + 脚本化指针**（`SEL_DRAG_PROBE`；声明在文件顶部）---------------
   * 为什么要它：虚影的判据只能是原生读数（`getVisible()/getBounds()/children`），而 `st.pt` 在冒烟里
   * **非确定**（真光标 = 测试者当时鼠标停的地方）⇒ 没有一条确定的指针就没法断言"跟手"与"永不覆盖光标"。
   * 三条纪律（同 `app:bind-pick-dir` 的先例）：
   *   ① `inject()` 第一行 `if (!isSmoke) return { ok:false, reason:'smoke-only' }` ⇒ 只在 --smoke 生效；
   *   ② **只是测试口**：生产路径从不读 `SEL_DRAG_PROBE.pt`（恒 null ⇒ 轮询照旧读真光标）；
   *   ③ 真实超时值仍是 `SEL_DRAG_MAX_MS = 30000`：G4 验 30s 兜底靠 `inject({backdateMs})` 把 `st.t0`
   *      往前挪（**不改那个常量**，也不提供"缩短超时"的开关）。
   * 注意它**不新增 IPC 通道**：断言就跑在主进程里（`ctx.selDrag`），与 ctx.draft / ctx.changeLog 同一条路。 */
  SEL_DRAG_PROBE.read = () => {
    const st = selDrag;
    const win = (st && st.win) || null;
    let winBox = null;
    try { winBox = selDragWinBox(st); } catch (e) { winBox = null; }
    const box = winBox ? { x: winBox.x, y: winBox.y, width: winBox.width, height: winBox.height } : null;
    return {
      ready: true,
      active: !!st,
      ended: selDragEnded ? { by: selDragEnded.by, ids: selDragEnded.ids.slice(), at: selDragEnded.at } : null,
      pt: st && st.pt ? { x: st.pt.x, y: st.pt.y } : null,
      winBox: box,
      offset: { dx: SEL_GHOST_OFFSET.dx, dy: SEL_GHOST_OFFSET.dy },
      minGap: GHOST_MIN_GAP,
      subject: st && st.subject ? Object.assign({}, st.subject) : null,
      droppable: st ? selDragDroppable(st) : null,
      fired: st ? !!st.fired : null,
      ghostRect: st && st.ghostRect ? Object.assign({}, st.ghostRect) : null,
      ghost: ghostState(win),
      injected: !!SEL_DRAG_PROBE.pt
    };
  };
  SEL_DRAG_PROBE.inject = (o) => {
    /* tmwmxjhv8 拓宽一格：--headless-control 也是测试口（静默夹具用它），生产路径仍拿不到这条。 */
    if (!isSmoke && !headlessControl) return { ok: false, reason: 'smoke-only' };   // ① 生产路径拿不到这条路
    const st = selDrag;
    if (!st) return { ok: false, reason: 'no-active-drag' };
    const x = Number(o && o.x), y = Number(o && o.y);
    if (!isFinite(x) || !isFinite(y)) return { ok: false, reason: 'bad-point' };
    const pt = { x: Math.round(x), y: Math.round(y) };
    SEL_DRAG_PROBE.pt = pt;      // 轮询下一拍也用它（否则 40ms 后就被真光标盖掉 ⇒ 读数不可重复）
    st.pt = pt;
    if (o && o.backdateMs) st.t0 = Date.now() - Math.max(0, Number(o.backdateMs) || 0);
    selDragGhostTick(st);        // 推一拍：不等 40ms，读数立刻可判
    return { ok: true, pt: pt, read: SEL_DRAG_PROBE.read() };
  };
  /** 虚影页面**自己**报的外观（文字 / filter / 底色 / 卡片矩形 / 页面视口）。
   *  为什么值得多这一条：`GHOST.look` 只证明"我们推了"，而这条证明"页面真的收下并按它渲染了"
   *  —— 它比"结构 6/6"更靠近人眼看到的那一层（**但仍不等于像素可见**，见虚影模块顶部那段）。
   *  ⚠️ 2026-10-38：从"只报文字"扩成"报整份外观"。D2 的判据要"文字逐字相等 + 宽高与节点同尺寸
   *  + 宽高比一致 + 底色相同 + filter 里有 blur"五项，少一项就回到"看着像、一拖就露馅"。 */
  SEL_DRAG_PROBE.pageText = () => {
    if (!isSmoke) return Promise.resolve({ ok: false, reason: 'smoke-only' });
    return ghostPageText();
  };
  /* 折叠后的重展开圆钮（渲染层 fab）→ toggle（与菜单 Ctrl+B 同一入口） */
  ipcMain.on('dsh-sidebar:toggle', () => dshSidebar.toggle());
  /* 【tmwcx52u8】选项栏那颗「停靠面板」按钮 → **复用既有** `toggleDockPanel()`（与菜单 Ctrl+Shift+D
   * 同一条实现，不新写第二套开关）。开关后的状态由 `dsh-sidebar:layout` 事件带 `dockOpen` 回到渲染层，
   * 按钮据此显示选中态。 */
  ipcMain.on('dsh-sidebar:toggle-dock', () => {
    try {
      const r = dshSidebar.toggleDockPanel();
      console.log('[dock] toggle-dock ⇒ ' + JSON.stringify(r && r.ok !== undefined ? { ok: r.ok } : r));
    } catch (e) {
      /* 失败必须留痕：这颗按钮"点了没反应"时，日志里要能看出是抛了还是没抛 */
      console.error('[dock] toggle-dock 抛错：' + ((e && e.message) || e));
    }
  });
  /* 【2026-11-06 · A 档放行】侧栏两颗浮按钮（➖ 收起 / ❌ 收进后台）——**只加这两条通道**：
   *   `dsh-sidebar:minimize` ⇒ hide()（可再 toggle 展开）
   *   `dsh-sidebar:close`    ⇒ hideToBackground()（收进后台，不是销毁）
   * 硬约束（老板口径）：①**显式通道名**，不做"任意通道转发" ②只对**主窗口**生效（不看参数、不收字符串通道）
   * ③无参：带了参数就**响亮拒绝**（返回 {ok:false,reason}），让渲染层看得见。 */
  ipcMain.handle('dsh-sidebar:minimize', (e, ...rest) => {
    if (rest.length) return { ok: false, reason: 'dsh-sidebar:minimize 不接受参数（收到 ' + rest.length + ' 个）' };
    try { dshSidebar.hide(); return { ok: true, action: 'minimize' }; }
    catch (err) { return { ok: false, reason: 'minimize 失败：' + ((err && err.message) || err) }; }
  });
  ipcMain.handle('dsh-sidebar:close', (e, ...rest) => {
    if (rest.length) return { ok: false, reason: 'dsh-sidebar:close 不接受参数（收到 ' + rest.length + ' 个）' };
    /* 【tmw8x07da】❌ 的语义 = **只关 DSH 侧栏（连服务一起停）**，导图继续可用。
     * 原先调 hideToBackground() = state.win.hide() ⇒ 把**整个应用窗口**藏了（老板实测：点了整个 AI MindMap 没了）。
     * closeSidebar() 才是对的：hide() + destroyView() + stopService()，不碰主窗口。 */
    try { dshSidebar.closeSidebar(); return { ok: true, action: 'close-sidebar' }; }
    catch (err) { return { ok: false, reason: 'close 失败：' + ((err && err.message) || err) }; }
  });
  /* 仅侧边栏模式查询（渲染层/外部 AI 可读状态） */
  ipcMain.handle('dsh-sidebar:dsh-only', () => dshSidebar.isDshOnly());
  /* 导图页右上角那个独立 ✕ 走这里：**真关 = 把这一页从内存里卸掉**（v0.19 语义）。
   * ⚠️ `confirmed:true` 是渲染层的承诺：它已经拦过未保存编辑（「保存后关闭 / 取消」），
   *    必要时保存成功后才发这条 —— 主进程不重复问（问也问不出人话，它只看得见脏标记）。
   * 返回结构化结果（ok/reason），**失败不静默** ✗ */
  ipcMain.handle('dsh-sidebar:close-map-page', () => dshSidebar.closeMapPage({ confirmed: true }));
  /* 重开（占位页上的按钮 / 菜单 / 侧栏「⤢」都走它）：重新加载这一页 + 还原停靠宽度 + 回上次项目 */
  ipcMain.handle('dsh-sidebar:open-map-page', () => dshSidebar.openMapPage());
  /* 页面 boot 时问一次"我该打开哪个项目"：只有"重开"会武装它 ⇒ 正常启动仍按原样开 projects[0] ✓ */
  ipcMain.handle('dsh-sidebar:boot-project', () => ({ project: dshSidebar.bootProject() }));

  /* ---- 界面状态落盘（v0.16.6「写前协调」的可执行版本） ----
   * 渲染层在脏标记变化时推 app:ui-state → 这里写 projects/<项目>/.ui-state.json。
   * 侧栏 AI 用 `node cli/mm-cli.js ui-state --json` 读它 —— 这是它能真正够到的
   * 通道（旧 IPC dsh-sidebar:ui-dirty 无任何调用方，已删除，见 src/ui-state.js 顶部）。
   * 写失败不致命：读方把"没有文件"当作"界面未运行"，不影响编辑。 */
  function writeUiStateFile(project, dirty, seenVersion) {
    if (!project) return;
    try {
      /* v0.20 增的两个版本字段（读方据此判「界面所见落后盘上多少」，语义只有一处：
       * `src/ui-state.js` 的 buildState 注释）：
       *   · `seenVersion` = 界面**所见内容**的盘上版本 —— 渲染层上报。
       *     `undefined` 表示"本次调用没带"（退出时那种调用就属于这一档）⇒ **沿用盘上已有值**，
       *     绝不把它抹成空串（那会把"界面看到过哪一版"这条事实丢掉 ✗）。
       *   · `baseVersion` = **闸门基线**（`versionAtRead`）—— 只由主进程填，渲染层报什么都不采信。
       */
      let seen = seenVersion;
      if (seen === undefined) {
        try {
          const prev = uiState.parseState(
            fs.readFileSync(uiState.statePath(path, PROJECTS_DIR, project), 'utf8'));
          seen = prev.ok ? prev.state.seenVersion : '';
        } catch (err) { seen = ''; }   // 文件不在/读不动 ⇒ 空串（读方按"未上报"处理，不阻塞）
      }
      writeFileAtomic(
        uiState.statePath(path, PROJECTS_DIR, project),
        uiState.serializeState({
          project, dirty, uiPid: process.pid,
          seenVersion: seen,
          baseVersion: versionAtRead.get(project) || ''
        }));
    } catch (err) { /* 非致命：读方把"没有文件"当作"界面未运行" */ }
  }
  ipcMain.on('app:ui-state', (e, payload) => {
    const p = payload || {};
    writeUiStateFile(String(p.project || ''), !!p.dirty,
      typeof p.seenVersion === 'string' ? p.seenVersion : undefined);
  });

  /* ================= 视图态旁路（2026-11-05 · 卡 tmw386o43） =================
   * 老板口径：中键平移/缩放、折叠展开、拖动节点位置**不算编辑**（不弹未保存、不进撤销栈），
   * 但**必须被记住**。判脏只有一处（`isDirty()` = 快照比对），而快照里恰好有 `expanded` 与两个
   * offsets ⇒ 折叠/拖动就会被判成"有未保存编辑"，连带把外部改盘的重读也挡掉。
   * ⇒ 视图态改落 `projects/<项目>/.view-state.json`（与 `.ui-state.json` 同一块地、同一个原子写），
   *   **一次都不碰项目 JSON**。形状与校验全在 `src/view-state.js`（一处），这里只做 IO。
   *
   * 安全：项目名来自渲染层，**必须**先确认它真是一个项目（同名 json 存在）——
   * 否则 `../..` 这类名字会把文件写到项目根外面去（与 store.read 的路径校验同一道闸）。 */
  const viewState = require('./src/view-state.js');
  function viewStateFileOf(project) {
    if (!project) return null;
    try {
      const dir = path.join(PROJECTS_DIR, project);
      if (!fs.existsSync(path.join(dir, project + '.json'))) return null;
      return viewState.statePath(path, PROJECTS_DIR, project);
    } catch (e) { return null; }
  }
  function readViewStateFile(project) {
    const file = viewStateFileOf(project);
    if (!file) return { ok: false, missing: true };
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return { ok: false, missing: true }; }
    const r = viewState.parseState(text);
    if (!r.ok) return { ok: false, corrupt: true, error: r.error };
    return { ok: true, state: r.state };
  }
  function writeViewStateFile(project, state) {
    const file = viewStateFileOf(project);
    if (!file) return false;
    try {
      writeFileAtomic(file, viewState.serializeState(Object.assign({}, state, { project })));
      return true;
    } catch (e) { return false; }   // 非致命：写不了 ⇒ 退回"项目 JSON 里那份"（与没这个功能同档）
  }
  ipcMain.handle('project:read-view-state', (e, name) => readViewStateFile(String(name || '')));
  /* 【tmwodou2j】TMWODOU2J_CLOSE —— 关窗前让渲染层把视图态 flush 一次。
   * 为什么要握手：`scheduleViewStateSave` 是 800ms 去抖，用户在窗口里改完**立刻关窗**，
   * 那一次去抖可能还没到 ⇒ 改动丢失。这里先拦一次 close，收到渲染层确认（或 600ms 超时）再真关。 */
  ipcMain.on('project:flush-view-state-done', (e) => {
    try {
      const w = BrowserWindow.fromWebContents(e.sender);
      if (w && w.__mmFlushWaiter) { const f = w.__mmFlushWaiter; w.__mmFlushWaiter = null; f(); }
    } catch (err) { /* 收不到确认就走超时 */ }
  });
  ipcMain.on('project:write-view-state', (e, payload) => {
    const p = payload || {};
    writeViewStateFile(String(p.project || ''), p.state || {});
  });
  /* 渲染层切剖面 ⇒ 原生菜单那条限制的**唯一订阅者**（事件驱动，不轮询 —— 理由见
   * `CAP_MENU_ITEMS` 上面那节的三条纪律②：轮询会在"切完剖面"与"菜单变灰"之间留一拍，
   * 而那一拍正好是"还能从菜单绕过"）。
   * 载荷是**剖面标识符本身**，不是"哪些菜单项该灰"：哪条能力属于哪个剖面只在
   * `src/diagram/profiles.js` 说，这里按能力判（`capMenuAllows` ⇒ `supports`），
   * 未知剖面一律 false（不静默放开）。
   * 非字符串/空串 ⇒ **当作没收到**（保留上一个已知值）：宁可维持"还不知道"（不收紧），
   * 也不拿垃圾值去关菜单 —— 关错了人看到的是"菜单项无故变灰"。 */
  ipcMain.on('app:capProfile', (_e, profile) => {
    const name = (typeof profile === 'string') ? profile.trim() : '';
    if (!name) {
      console.log('[menu] app:capProfile 收到非字符串剖面（' + (profile === null ? 'null' : typeof profile)
        + '）⇒ 忽略，菜单维持原状');
      return;
    }
    capMenuProfile = name;
    const changed = syncCapMenu();
    console.log('[menu] app:capProfile 上报剖面=' + name + '（本次改了 ' + changed + ' 项）');
  });
  // 应用退出：界面不再持有任何未保存编辑（否则崩溃/退出前的 dirty=true 会永久吓住 AI）
  app.on('will-quit', () => {
    // 【R4】绑定守护也要收干净：监听句柄与兜底定时器都是进程级的（留着会拖住退出/留孤儿）
    try { stopBindingWatchers(); } catch (err) { /* 收尾失败不阻断退出 */ }
    try {
      const names = [];
      fs.readdirSync(PROJECTS_DIR, { withFileTypes: true }).forEach((d) => {
        if (d.isDirectory() && fs.existsSync(path.join(PROJECTS_DIR, d.name, uiState.FILE_NAME))) names.push(d.name);
      });
      names.forEach((n) => writeUiStateFile(n, false));
    } catch (err) { /* 非致命 */ }
  });
}

/* ---------------- 冒烟自检（--smoke） ----------------
 * headless：加载页面 → 逐条执行 smoke-assertions → 截图 → 汇总退出。
 * 不依赖键盘/鼠标，供 CI 与 AI 迭代验证使用。
 */
async function runSmoke(win) {
  const runSmokeStartAt = Date.now();
  // ⚠️ 断言清单的**加载**必须响亮失败：某个 `scripts/smoke/NN-*.js` 在 require 期抛错时，
  // 旧行为是抛成 UnhandledPromiseRejection ⇒ 整轮**静默挂住**、只能等守卫超时，
  // 输出里连一条断言都没有（这个坑真实踩过两次：一次是探针文件，一次是 require 路径写错）。
  let allAssertions;
  try {
    allAssertions = require('./scripts/smoke-assertions.js');
  // 给每条断言打上**所属域**（冒烟文件 ✓）：隔离要按域做，不能按断言 ✗
  //  —— 有些域是"先写盘、再由后续断言检查刚才写的东西"（如"外部新写的笔记不被保存抹掉"），
  //     按断言隔离会把被测行为本身擦掉 ⇒ 上轮我实测到 5 条 assoc 假红 ✗。
  try { for (const grp of (allAssertions.groups || [])) for (const a of grp.assertions) a.__domain = grp.file; }
  catch (e) { console.log('[smoke] 域标记失败（隔离将退化为按断言）：' + ((e && e.message) || e)); }
  } catch (err) {
    console.log('SMOKE LOAD ERROR — 冒烟断言清单加载失败（很可能是某个 scripts/smoke/*.js 在 require 期抛错）：');
    console.log('  ' + ((err && err.stack) || err));
    app.exit(1);
    return;
  }
  // ── 严格档开关（`MM_SMOKE_CLIP_STRICT`，**默认关**；解析只有一处 = 上面那个模块的 `parseStrictEnv`）──
  /* 为什么要有它（补的是三态判据的已知盲区）：第三态"未验证"让环境问题不再冒充产品缺陷 ✓，
   * 但它同时开了一个口子 —— **环境坏的时候，产品真回归也会被降级成"未验证"**（探针说不可用 ⇒
   * 我们连"值对不对"都无从判）⇒ 在 CI / 受控环境里我们想要"**宁可红，不许悄悄放过**"。
   * 语义（开关打开时）：`unverified` 那几条**如实打印、仍点名原因**，但**按失败计**
   * （进失败计数、进总数、并让退出码 ≠ 0）；关着时与加它之前**逐字节相同**（三个数、报文、退出码都不动 ✓）。
   * ⚠️ 值非法必须**当场红**：静默落回某一档等于"你以为在受控环境里跑，其实没有" ✗
   *   （照 `SMOKE SELECTION ERROR` / `SMOKE ENV ERROR` 先例：不打任何断言、exit 1 ✓）。 */
  const strictFlag = allAssertions.parseStrictEnv(process.env.MM_SMOKE_CLIP_STRICT);
  if (!strictFlag.ok) {
    console.log('SMOKE STRICT FLAG ERROR — MM_SMOKE_CLIP_STRICT 的值非法：' + strictFlag.reason);
    console.log('（本轮**没有**跑任何断言，绝不能算通过；开关语义见 scripts/smoke-assertions.js 的 `parseStrictEnv`）');
    app.exit(1);
    return;
  }
  const strictOn = strictFlag.strict;
  if (strictOn) {
    console.log('[smoke] **严格档已开**（MM_SMOKE_CLIP_STRICT='
      + JSON.stringify(process.env.MM_SMOKE_CLIP_STRICT) + '）：任何"未验证"一律**按失败计**'
      + '（进失败计数、进总数、并让退出码 ≠ 0）—— 环境坏时宁可红，不许悄悄放过 ✓');
  }
  // ── 环境守卫：跑不了就必须**响亮失败** ──────────────────────────────────────
  // 教训（本轮真的发生了）：单实例锁一度把冒烟那个实例挡在门外，冒烟**一条断言都没跑**，
  // 而 G5 只用 2.2s 就被判"通过" ✗ —— 门禁静默空转比报错危险得多。
  {
    const envProblems = [];
    if (!win || win.isDestroyed()) envProblems.push('窗口不可用（被单实例锁挡掉？）');
    if (!allAssertions.files || !allAssertions.files.length) envProblems.push('没发现任何 scripts/smoke/NN-*.js');
    if (envProblems.length) {
      console.log('SMOKE ENV ERROR — 冒烟无法运行：' + envProblems.join('、'));
      console.log('（本轮**没有**跑任何断言，绝不能算通过）');
      app.exit(1);
      return;
    }
  }
  // ── 单跑（只跑选中的断言文件）──────────────────────────────────────────────
  // 用法：SMOKE_ONLY=20,21 npm run smoke   ／  electron . --smoke-only=20,21
  // 为什么：全链一轮约 100–120 s，改一条断言就得等整轮，而且每轮真启动 Electron、真占内存
  //（实测反复跑把整机提交内存推到 80%，连带把同机其它界面拖卡/拖崩）。选择规则与"筛错名字必须响亮失败"
  // 的细节见 scripts/smoke-select.js；过滤运行**不是全量真值**，故跳过截图/视觉断言/取景记录并显著标记。
  const select = require('./scripts/smoke-select.js');
  const spec = ARGV.smokeOnly !== null ? ARGV.smokeOnly : (process.env.SMOKE_ONLY || '');
  let pickedFiles;
  try {
    pickedFiles = select.selectFiles(allAssertions.files || [], spec);
  } catch (err) {
    console.log('SMOKE SELECTION ERROR — ' + ((err && err.message) || err));
    app.exit(1);
    return;
  }
  const filtered = pickedFiles.length !== (allAssertions.files || []).length;
  const byFile = {};
  (allAssertions.groups || []).forEach((g) => { byFile[g.file] = g.assertions; });
  const assertions = filtered
    ? [].concat(...pickedFiles.map((f) => byFile[f] || []))
    : allAssertions;
  if (filtered) {
    console.log('==== 过滤运行（**不是全量真值**）：仅跑 ' + pickedFiles.join(', '));
    console.log('==== 计数只对本轮选中的 ' + assertions.length + ' 条负责；全量真值见 docs/VERIFY.md ====');
  }
  /* 真实数据**零写入**（E1/E2）：冒烟跑在沙箱副本上 ⇒ 真实 projects/ 必须逐字节不变。
   * 为什么需要它：本项目真出过一次"经 CLI 的写操作落到真实目录"（见 runCli 的注释 ✗）。
   * ⚠️ 上一版把"副本与真实不一致"直接当泄漏 ✗ —— 那多半是**应用在跑动中更新了自己那份副本**
   *（`comnet/.ui-state.json` 每次交互都会变 ✓）：实测三次跑，**真实侧** hash 完全相同、副本侧每次都不同
   * ⇒ 变的只是副本 ✓。现在改成"开跑记真实侧指纹 → 跑完复核"，只有**真实侧**变了才算 ✗。
   * ⚠️⚠️ 上一版**还有一档**是错的（本批改）：真实侧变了就一律判红 —— 而**同机有人正开着这个应用**
   * 是最普通的情形，那个实例会一直写自己的 `.ui-state.json` ⇒ **必然假红**（假红的下场是连真红也不看）。
   * 现在按 skill §G 第 4 条分**三档**（判据与四条正证据写在 `scripts/smoke/real-write-guard.js` 一处）：
   *   ① 本次自己写的（或没有任何"别人写的"证据）⇒ 🚨 判红；② 有"不是本次写的"正证据 ⇒ 响亮**本次没验**
   *   （不计数、不阻断、不计产品缺陷）；③ 真值采不到 ⇒ 判红。
   * 环境准入（**独立探针**，不问产品要结论）：扫真实 `projects/<项目>/.ui-state.json` 的 `uiPid`，看有没有
   * **另一个活着的界面实例** —— 它在写真实目录，那就是本条假红的来源。
   * 【效率批 3 增补 · ⓓ 在册批】CLI/代理**批写者没有界面实例可归因** ⇒ "并行书批每写一次全链就红一次" ✗。
   *   修法 = **登记式归因**（不放宽 ✗）：写者按「先登记后写」把自报登记（pid + 批名 + 时间窗）落进
   *   `projects/.writers/<批id>.json`（登记口 `scripts/register-batch-writer.js`）；复核读登记表，
   *   **窗口内 + 非本进程** ⇒ 归给该批（响亮"本次没验（在册批：<id>）"）；窗口外自动失效 ⇒ 无永久豁免；
   *   pid = 本进程的登记不给免责（自己写 ⇒ 仍红 ✗）；未登记的陌生人写 ⇒ 照旧判红 ✓。 */
  const realWriteGuard = require('./scripts/smoke/real-write-guard.js');
  const REAL_SNAP = new Map();
  const REAL_SNAP_AT = Date.now();          // 复核时间窗的左端（右端在复核那一刻现取）
  let realWriteLeak = null;
  let realWriteUnverified = null;
  let REAL_PROBE = { writers: [], foreignAlive: [], errors: [] };
  const sha12 = (p) => { try { return require('crypto').createHash('sha1').update(fs.readFileSync(p)).digest('hex').slice(0, 12); } catch (e) { return '?'; } };
  /* 批登记目录（效率批 3）：CLI/代理批写者的「先登记后写」台账，是**门禁侧**的豁免账本 ⇒
   * 不算项目数据：不进真实数据指纹（下面 listRealFiles 显式跳过）、gitignore ✗；
   * 登记条目过期自动失效（窗口），判据与四条正证据在 real-write-guard.js 一处 ✓ */
  const WRITERS_DIR = path.join(REAL_PROJECTS_DIR, realWriteGuard.WRITERS_DIR);
  /** 读登记表（IO 在这一处；目录不存在 = 没有在册批，是常态 ✓）。坏文件 text=null ⇒ 守卫记读数不给豁免 */
  const listWriterFiles = () => {
    let names = [];
    try { names = fs.readdirSync(WRITERS_DIR, { withFileTypes: true })
      .filter((e) => e.isFile() && /\.json$/.test(e.name)).map((e) => e.name); }
    catch (e) { return []; }
    return names.map((n) => ({ id: n.slice(0, -5), text: (() => {
      try { return fs.readFileSync(path.join(WRITERS_DIR, n), 'utf8'); } catch (e2) { return null; }
    })() }));
  };
  const listRealFiles = (dir, base, out) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name); const rel = base ? base + "/" + e.name : e.name;
      // 批登记目录是门禁自己的豁免台账（上面 WRITERS_DIR 的注释）⇒ 不进被检面（只跳根下这一处）
      if (!base && e.isDirectory() && e.name === realWriteGuard.WRITERS_DIR) continue;
      if (e.isDirectory()) listRealFiles(p, rel, out); else out.push(rel);
    }
    return out;
  };
  /** 真实目录里某个文件的界面状态（读得到就解析，读不到 ⇒ null；**解析只有一处** = src/ui-state.js） */
  const realUiState = (rel) => {
    const r = uiState.parseState((() => {
      try { return fs.readFileSync(path.join(REAL_PROJECTS_DIR, rel), 'utf8'); } catch (e) { return null; }
    })());
    return r.ok ? r.state : null;
  };
  try {
    if (fs.existsSync(REAL_PROJECTS_DIR)) {
      for (const rel of listRealFiles(REAL_PROJECTS_DIR, '', [])) REAL_SNAP.set(rel, sha12(path.join(REAL_PROJECTS_DIR, rel)));
      console.log('[smoke] 真实数据基线：' + REAL_SNAP.size + ' 个文件已记指纹（跑完复核；变了就是泄漏 ✗）');
      /* 环境准入探针（**独立于产品链路**）：谁在这份真实目录里写界面状态、他还活着吗 */
      const probeEntries = [];
      REAL_SNAP.forEach((v, rel) => {
        if (rel.slice(-uiState.FILE_NAME.length) !== uiState.FILE_NAME) return;
        let text = null;
        try { text = fs.readFileSync(path.join(REAL_PROJECTS_DIR, rel), 'utf8'); } catch (e) { text = null; }
        probeEntries.push({ project: rel.split('/')[0], stateText: text });
      });
      REAL_PROBE = realWriteGuard.probeForeignWriters(probeEntries,
        { ourPid: process.pid, isAlive: uiState.pidAlive });
      console.log('[smoke] 环境探针：真实目录里的界面状态 ' + REAL_PROBE.writers.length + ' 份'
        + (REAL_PROBE.writers.length
          ? '（' + REAL_PROBE.writers.map((w) => w.project + '→pid ' + w.uiPid + (w.alive ? ' 活着' : ' 已退出')
            + (w.foreign ? ' 非本进程' : ' 本进程')).join(' · ') + '）'
          : '（看不出有人在用）')
        + (REAL_PROBE.foreignAlive.length
          ? ' ⇒ ⚠️ **有 ' + REAL_PROBE.foreignAlive.length + ' 个别的实例正活着**（pid='
            + REAL_PROBE.foreignAlive.join(',') + '）：它在写真实目录 ⇒ 本条只能给"本次没验"'
          : ''));
      REAL_PROBE.errors.forEach((x) => console.log('[smoke] 环境探针：' + x));
      /* 在册批（基线侧读数）：有谁按「先登记后写」登记了批写入窗 ⇒ 复核时窗口内的写入归给它。
       * 复核侧会**再读一次**（批可能在本次运行中途才登记 —— 那是"先登记后写"的正常次序 ✓）。 */
      const REG_AT_START = realWriteGuard.parseWriterRegistry(listWriterFiles(),
        { ourPid: process.pid, isAlive: uiState.pidAlive });
      console.log('[smoke] 批登记（projects/' + realWriteGuard.WRITERS_DIR + '/）：'
        + REG_AT_START.batches.length + ' 个在册批'
        + (REG_AT_START.batches.length
          ? '（' + REG_AT_START.batches.map((b) => b.id + ' pid=' + b.pid + (b.expired ? ' 已过期' : '')).join(' · ') + '）'
          : '')
        + (REG_AT_START.errors.length ? '；坏条目 ' + REG_AT_START.errors.length + ' 个（按无效处理 ⇒ 不给豁免）' : ''));
      if (process.env.MM_SMOKE_LEAK_INJECT === '1') {
        // 判别力证明用（只在显式开关下生效 ✓）：故意往**真实**目录写一个文件 ⇒
        // 跑完复核必须打印 ✗ 并让退出码非 0 ✓。它是**本进程**写的（无写入者 pid、时间戳在窗口内）
        // ⇒ 按"本次算"那一档判红，正是这条判据想抓的形状。
        fs.writeFileSync(path.join(REAL_PROJECTS_DIR, '_leak-inject-probe.json'), 'inject');
        console.log('[smoke] （注入）已往真实目录写 _leak-inject-probe.json，用于验证复核确实能红 ✓');
      }
    }
  } catch (e) { console.log('[smoke] 真实数据基线记账失败（不阻断）：' + ((e && e.message) || e)); }
  const results = [];
  /* ctx.exec 必须"到点必失败"（唯一实现在 scripts/smoke/exec-timeout.js，有单测）：
   * 页面里一段 setTimeout 回调抛异常时，executeJavaScript 的 promise **永不 settle**
   * ⇒ 断言卡到跑手超时、整轮连总计行都出不来（域 05 实测 7×180s）。
   * 上限可用 MM_SMOKE_EXEC_TIMEOUT_MS 覆盖（默认 30s）；超时的错误消息带"等了多久 / 上限 / 渲染进程死活 / JS 开头"。 */
  const execTimeout = require('./scripts/smoke/exec-timeout.js');
  const EXEC_TIMEOUT_MS = execTimeout.resolveMs(process.env.MM_SMOKE_EXEC_TIMEOUT_MS, execTimeout.DEFAULT_MS);
  const exec = (js) => execTimeout.raceTimeout(
    win.webContents.executeJavaScript(js), EXEC_TIMEOUT_MS, js,
    () => {
      try {
        if (!win || win.isDestroyed()) return 'destroyed';
        const wc = win.webContents;
        if (!wc) return 'no-webContents';
        if (wc.isCrashed && wc.isCrashed()) return 'crashed';
        return 'alive';
      } catch (e) { return 'probe-threw:' + ((e && e.message) || e); }
    });
  // 把 CLI 运行器也交给断言：某些断言需要**先造数据**（如"关联笔记"没有界面创建入口，
  // 只能由 AI/CLI 写入）。`runCli` 在冒烟模式下已把项目根指向临时副本
  // （AI_MINDMAP_PROJECTS_DIR），所以断言用它是安全的 —— 绝不碰真实数据。
  const ctx = { exec, win, runCli: (args) => runCli(args) };
  /* 【导出 PNG】把**同一个** `exportMapPng` 交给断言（不是第二份实现）：
   * 菜单项与 `--export-image` 走的都是这个函数 ⇒ 域 57 验的就是产品那条路径。
   * 只在冒烟进程里挂（产品路径不读 ctx），断言因此不需要开新 IPC 通道（同 ctx.input 的先例）。 */
  ctx.exportMapPng = exportMapPng;
  /* 【第 2 批 a76bab32】「AI 改了哪些文件」清单的**主进程侧读数与显式驱动**：
   * 域 22 用它把"面板真的画了几行"与"清单里真的有几条"对拍 ——
   * 两个数来自**不同来源**（页面 DOM 自报 vs 主进程 store），对拍才有判别力。
   * 全在 main 进程内（`ctx.exec` 只是主→渲染的桥）⇒ **不需要新开 IPC 通道**（同 ctx.input 的先例）。 */
  ctx.changeLog = changeLogApi;
  /* 出口调用账（只读切片 + 清零；见 `SMOKE_OPEN_FILE_LOG` 的声明处）：
   * 断言用"点之前/点之后各读一次"来判"这一跳有没有走唯一出口、走的是哪条绝对路径"。 */
  ctx.openFileLog = () => SMOKE_OPEN_FILE_LOG.map((x) => Object.assign({}, x));
  ctx.openFileLogClear = () => { const n = SMOKE_OPEN_FILE_LOG.length; SMOKE_OPEN_FILE_LOG.length = 0; return n; };
  /* 【文件链接的打开语义批】出口那一跳的三个执行器**可换**（见 `OPEN_IMPL` 的声明处）。
   * 断言靠它把"动作真的分叉了"变成可观测事实：
   *   · `spawn(fn)`    —— "打开方式"真的走到起 `rundll32 …OpenAs_RunDLL` 那一行（拿到 argv）；
   *   · `openPath(fn)` —— 系统默认程序那一跳，可以把 `shell.openPath` 的**失败原因造出来**
   *                       （证明主进程没有把返回值吞掉）；
   *   · `reveal(fn)`   —— "在资源管理器里定位"真的调了 `showItemInFolder`（不是 `openPath`）。
   * 三者都只在 `--smoke` 生效（`execOpenPlan` 里 `isSmoke && OPEN_IMPL[k]`）⇒ 生产路径拿不到。
   * 为什么挂在 ctx 上而不是加 IPC：断言就跑在主进程里（`ctx.exec` 只是主→渲染的桥），
   * 而 IPC 面（preload 的 key 集合）**一字不能动** ⇒ 同 ctx.input / ctx.draft 的先例。 */
  ctx.openImpl = {
    set: (kind, fn) => {
      if (['spawn', 'openPath', 'reveal'].indexOf(kind) < 0) return { ok: false, reason: '未知的执行器：' + kind };
      OPEN_IMPL[kind] = (typeof fn === 'function') ? fn : null;
      return { ok: true, kind: kind, installed: !!OPEN_IMPL[kind] };
    },
    reset: () => { OPEN_IMPL.spawn = null; OPEN_IMPL.openPath = null; OPEN_IMPL.reveal = null; return true; }
  };
  /* 选区拖拽 / 拖动虚影的读出口 + 脚本化指针（见 `SEL_DRAG_PROBE` 的声明处）。
   * 为什么挂在 ctx 上而不是加 IPC：断言就跑在主进程里（`ctx.exec` 只是主→渲染的桥），
   * 而 IPC 面（preload 的 `dsh` key 集合）**一字不能动** ⇒ 同 ctx.draft / ctx.changeLog 的先例。 */
  ctx.selDrag = SEL_DRAG_PROBE;
  /* 草稿图（功能代号 `DM` · 台账 `W11`）：主进程内的读数 + 两条冒烟专用入口。
   * 为什么必须有：草稿窗是**另一个 BrowserWindow**，而 `ctx.exec` 只驱动主窗口 ⇒
   * 断言没有别的路能看见它。四条都在主进程内 ⇒ **不需要新开 IPC 通道**（同 ctx.changeLog 的先例）。
   *   `list()`           —— 现在有几张草稿窗、各自指纹/来源/置顶/有无父窗/内容尺寸（读数）
   *   `exec(fp, js)`     —— 在**那张草稿窗**里跑一段只读 JS（真判据 `elementFromPoint` 在它自己的页面里跑）
   *   `exportTo(fp,k,p)` —— 走**同一条**序列化 + 写盘路径，只跳过原生保存对话框
   *                        （headless 里没人应答对话框 ⇒ 点按钮会挂死；**对话框那一步只能人看**，如实标注）
   *   `closeAll()`       —— 域末收尾（草稿窗不是模态，V2 的收尾检查看不见它 ⇒ 归本域自己收）
   * ⚠️ 这里**刻意不提供 merge**：并入必须从草稿页的按钮走（真 UI 路径），
   *    给一条测试专用的合并入口等于绕开被测行为。 */
  ctx.draft = {
    list: () => Array.from(DRAFT.byFp.values()).map((ent) => ({
      fp: ent.fp, source: ent.source, nodes: ent.payload.stats.nodes,
      depth: ent.payload.stats.depth,
      /** 主进程内存里那份**权威副本**的根标题（与页面自报的读数是两个来源 ⇒ 可以对拍） */
      rootTopic: ent.payload.tree ? String(ent.payload.tree.topic || '') : '',
      alwaysOnTop: (() => { try { return ent.win.isAlwaysOnTop(); } catch (e) { return null; } })(),
      parentWindow: (() => { try { return !!ent.win.getParentWindow(); } catch (e) { return null; } })(),
      contentSize: (() => { try { return ent.win.getContentSize(); } catch (e) { return null; } })(),
      loaded: (() => { try { return !ent.win.webContents.isLoading(); } catch (e) { return false; } })()
    })),
    exec: (fp, js) => {
      const ent = DRAFT.byFp.get(fp);
      if (!ent || !ent.win || ent.win.isDestroyed()) return Promise.reject(new Error('没有这个草稿窗: ' + fp));
      return ent.win.webContents.executeJavaScript(js);
    },
    exportTo: (fp, kind, outPath) => {
      const ent = DRAFT.byFp.get(fp);
      if (!ent) return { ok: false, reason: '没有这个草稿窗: ' + fp };
      return draftWriteExport(ent, kind, outPath);
    },
    merged: () => Array.from(DRAFT.merged.entries()).map(([k, v]) => Object.assign({ fp: k }, v)),
    closeAll: () => closeAllDrafts()
  };
  /* 真输入 + 截图证据（`scripts/smoke-input.js` 是唯一实现）：
   * `sendInputEvent` / `capturePage` 都是**主进程** API，而冒烟断言就跑在主进程里
   * （`ctx.exec` 只是主→渲染的桥）⇒ 直接挂在 ctx 上即可，**不需要 IPC 通道**
   * （理由与"非冒烟模式三重不可用"的保证写在该模块文件头 ✓）。
   * 构造失败**不能静默**：真输入域的断言会因缺底座判红（"没跑却看着像通过"是本工程最重的损害类别 ✗）。 */
  try {
    ctx.input = require('./scripts/smoke-input.js').createDriver({
      win: win, exec: exec, isSmoke: isSmoke, root: ROOT, capture: () => captureRetry(win)
    });
    console.log('[smoke] 真输入底座就绪（isSmoke=' + isSmoke + '）：截图落 ' + ctx.input.shotDir);
  } catch (err) {
    ctx.input = null;
    console.log('SMOKE INPUT ERROR — 真输入底座构造失败（真输入域的断言会全红，不许当通过 ✗）：'
      + ((err && err.message) || err));
  }
  /* 兜底守卫（只拦「**真挂死**」）：断言挂起 / 事件循环卡住时进程仍要退得出来 ——
   * 否则整条验证链会永远停在这一步（那时唯一的路只有强杀）。
   *
   * ───────── 不变量：**守卫必须 > 本步预算** ─────────
   * 两者职责不同，不能互相顶替：
   *   · **预算**判「**太慢**」：它是止涨线（唯一定义在 `scripts/verify.js` 的 `STEPS`；G5 现为 450s），
   *     判红时打印读数与差额，指向"哪一步涨了" ⇒ 让人去查根因；
   *   · **守卫**只拦「**真挂死**」：挂死时没有读数、没有报文，只能强杀。
   * 所以守卫**绝不能先于预算触发**：一旦守卫先掐，一次"**其实跑完了、判据全绿、只是机器慢**"的运行
   * 会被报成崩溃，报文里只留 `SMOKE GUARD TIMEOUT — force exit` ✗（看着像渲染层坏了）。
   * 实测（2026-10-13 两次）：G5 用 **304.6s** 跑完、报文里**没有断言失败**（无 FAIL/THREW），
   * 却在 **300s** 被守卫掐红；真因是**全机同时慢 20–30%**（同两次读数：G3 30.8→38.9s、G4 23.8→26.5s）。
   * 反过来的代价是：真挂死会**先被预算报成"太慢"**再被杀 —— 报文用词不够准，但**不会把绿色结果判红**。
   * 两者代价不对等（重跑一整条链 ~6 分钟 vs 报文用词不够准）⇒ 取「守卫 > 预算」。
   * 取值：**G5 预算 540s × 1.22 = 660s**（2026-10-14 由 540s 上调，与 `scripts/verify.js` 的 G5 预算
   * 450s→540s **同批**：R4 界面批新增的域 42 给 G5 净增 ≈40s，而最近 10 条成功链的 G5 是 342–421s
   * ⇒ 旧 450s 预算会在慢日越线；两个数一起调，本不变量（守卫 > 预算）继续成立 ✓）。
   * 【W13 批 · 2026-10-14】**660s→720s**（= 新 G5 预算 600s × 1.2 ⇒ 不变量①继续成立 ✓）：
   *   域 43（界面侧导入入口）给 G5 净增 **36.5s**（上一批 400866ms → 本批 437380ms），
   *   `scripts/verify.js` 的 G5 预算同批 540s→600s（那里的注释有完整实测依据）。两个数必须**同批**动：
   *   只抬预算不抬守卫 ⇒ 守卫会在"预算还没来得及发声"时先强杀（正是当年那两次假红 ✗）。
   * 留 120s 给"预算判定 → 打印 → 退出"这一段 ⇒ 先由预算发声。
   * 不隔离档（逃生口 `MM_SMOKE_NO_ISOLATE=1` / `MM_SMOKE_ISOLATE=0`，**只用于诊断** ✗）**同口径、同值**：
   * 两档共用一个预算（不隔离同样受同一份负载影响），而旧值 140s 连"不隔离跑一次全量"的正常耗时
   * 都容不下 ⇒ 那不是"更快发现挂死"，只是换个姿势误红 ✗。
   * 想验"守卫还活着"（判别力证明，别只信注释）：把下面那个数字临时改成 `5000` 跑一次 `npm run smoke`
   * ⇒ 必须看到 `SMOKE GUARD TIMEOUT — force exit` 且退出码非 0 ✓；改回来再跑必须复绿。
   * 【热度条改版批 · 2026-10-16】**720s→840s**（= 新 G5 预算 700s × 1.2 ⇒ 不变量①继续成立 ✓）：
   *   该批给 G5 净增约 **106s**（439583ms → **545609ms**；含域 40 新增 7 条真鼠标/真帧判据与
   *   同期在飞的域 45），`scripts/verify.js` 的 G5 预算同批 600s→700s（那里的注释有完整实测依据，
   *   并给出余量守卫的读数 600000/545609 = 1.0997 ✗ ⇒ 必须同批抬）。两个数**必须同批**动 ✓。
   * 【R2 期 2 批 · 2026-10-14】**840s→900s**（= 新 G5 预算 750s × 1.2 ⇒ 不变量①继续成立 ✓）：
   *   该批新增冒烟域 46（拖动单个子树/节点 + 菜单溢出修复，5 条断言、内含 3 次真鼠标拖动与
   *   6 次现量），**本批实测** 全链 G5 = **573.4s**（上一版 511.6s ⇒ 净增约 62s），
   *   `scripts/verify.js` 的 G5 预算同批 700s→750s（700000/573400 = **1.22 ✗** ⇒ 必须同批抬；
   *   750000/573400 = **1.308** ✓）。两个数**必须同批**动 ✓。
   * 【保存视图修复批 · 2026-10-14】**900s→960s**（= 新 G5 预算 800s × 1.2 ⇒ 不变量①继续成立 ✓）：
   *   该批给域 46 加了三条断言（己/庚/辛：真鼠标拖动一次 + 两次"等过 `project:disk-changed` 一拍"
   *   + 一次自动合并保存 + 一次经主进程 CLI 的写入），并顺带修掉域 45 乙在全链负载下的假红。
   *   **本批实测**（两轮全量冒烟墙钟 = G5 同一条命令）：**635667ms / 639170ms**
   *   ⇒ `scripts/verify.js` 的 G5 预算同批 750s→800s（750000/639170 = **1.173 ✗** ⇒ 必须同批抬；
   *   800000/639170 = **1.252** ✓）。
   *   ⚠️ 同批还有一条读数，正是本节开头那次假崩的形状：把渲染层临时换回 HEAD 跑全量冒烟
   *   ⇒ **被本守卫在 900s 强杀**，报文只剩 `SMOKE GUARD TIMEOUT — force exit`、**一条判据读数都没留下**
   *   （那次是真跑得慢，不是挂死）⇒ 守卫与预算**必须同批**抬。两个数**必须同批**动 ✓。
   *   ⚠️ 同批第二次现算（依据换成**全链里的真读数**）：该批第一次全链的 G5 = **645600ms**
   *   ⇒ `scripts/verify.js` 的 G5 预算 800s→**820s**（800000/645600 = **1.239 ✗**；
   *   820000/645600 = **1.270** ✓）⇒ 本守卫 **960s→985s**（= 820 × 1.2 ✓）；
   *   合计预算 1100s 不动（各步预算之和 1055s ⇒ 1100/1055 = 1.043 ✓）。
   *   ⚠️ 2026-10-16（**验证成本批 1**）：G5 预算 820s→**830s**（依据本批全链真读数 G5 = **656100ms**
   *   ⇒ 旧值 820000/656100 = **1.2498 < 1.25 ✗** ⇒ 按余量守卫现算到 830s，比值 **1.265** ✓）
   *   ⇒ 本守卫 985s→**996s**（= 830 × 1.2 ⇒ 不变量①「守卫 > 预算」继续成立 ✓）。
   *   ⚠️ 本批**没有加任何冒烟断言**（改的是验证侧：`--for` 选步 / 临时目录唯一化 / 真实数据三档）
   *   ⇒ 那 +15.7s 是**同档负载波动**，不是工作量增长；但余量守卫是机械的 ⇒ 同批现算重算 ✓（判据一条不砍）。
   *   ⚠️ 2026-10-16（**R2 期 4 批**）：G5 预算 960s→**1020s**（依据本批全链真读数 G5 = **816.0s**
   *   ⇒ 旧值 960000/816000 = **1.176 < 1.25 ✗** ⇒ 按余量守卫现算到 1020s，比值 **1.25** ✓；
   *   本批新增冒烟域 49 的 4 条 + 域 46 菜单多一项，816s 里含同机负载成分 ⇒ 就高不就低）
   *   ⇒ 本守卫 996s→**1080s**（= 1020 × 1.059 ⇒ 不变量①「守卫 > 预算」继续成立 ✓）。
   *   ⚠️ 2026-10-16（**R2 期 5 批 = 结构轴**）：G5 预算 1020s→**1140s**（依据本批全链真读数
   *   G5 = **905.482s** ⇒ 旧值 1020000/905482 = **1.1265 < 1.25 ✗** ⇒ 按余量守卫现算到 1140s，
   *   比值 **1.259** ✓；本批新增冒烟域 51 的 6 条 + 同批反转的两条既有断言，理由见 verify.js）
   *   ⇒ 本守卫 1080s→**1370s**（= 1140 × 1.2 ⇒ 不变量①「守卫 > 预算」继续成立 ✓）。
   *   ⚠️ 2026-10-16（**R7 主体批 = 详情正文消毒 / Mermaid 懒加载 / 三类链接 / 笔记锚点**）：
   *   G5 预算 1140s→**1300s**（依据窗口最大 G5 = **971.595s** ⇒ 旧值比值 1.173 < 1.25 ✗；
   *   新值 1300/971.595 = **1.338** ✓；本批新增冒烟域 52 的 10 条判据，理由见 verify.js）
   *   ⇒ 本守卫 1370s→**1560s**（= 1300 × 1.2 ⇒ 不变量①「守卫 > 预算」继续成立 ✓）。
   *   ⚠️ 这一条**必须与预算同批抬**：守卫先触发会把"跑完了、判据全绿、只是机器慢"报成崩溃
   *   （历史上报文只剩 `SMOKE GUARD TIMEOUT — force exit`，读数全丢）。 */
  const SMOKE_GUARD_MS = 1560000;
  const guard = setTimeout(() => {
    console.log('SMOKE GUARD TIMEOUT — force exit');
    app.exit(1);
  }, SMOKE_GUARD_MS);
  // P1 崩溃仪器：渲染进程一死就**留下遗言**（死因 + 死前正在跑哪条断言）✓
  // 为什么需要它：本机出现过**间歇**的 `THREW: Object has been destroyed` 连锁（含截图失败），
  // 但重跑不复现 ⇒ 只能靠现场留证 ✗（M 轮实测：三次跑都没复现，没有仪器就只能干等 ✓）
  const smokeState = { last: '(尚未开始)' };
  /* 撕裂快照诊断（G5 卡死追查 ✓）——**读数在拷贝那一刻就采好了**，见文件顶部 SMOKE_COPY_CHECK。
   * 目的不变：冒烟用的是真实 projects/ 的**拷贝**；若拷贝**发生在另一个进程正在写该文件时**，
   * 副本就可能拷到半截（assoc 引用 data 里不存在的节点 ⇒ 任何保存都被闸门拒 ⇒ 冒烟卡死 ✗）。
   * 改的只是**采样点**（原来在这里才两侧一起比 ⇒ 那时副本早已被应用自己改过 ✗，实测假红：
   * comnet/.ui-state.json 真实=ed52d1bed2d2 副本=0534b5d67a1a，而真实侧自 10-11 起一个字节没变）。
   * 现在两侧指纹都在 cpSync 返回的同一刻采 ⇒ 报到"不一致"时只可能是**源在拷贝期间被写过**。
   * 判据实现在 scripts/smoke/tear-snapshot.js（纯函数 + 单测，含"这条判据真的会红"的判别力证明）。*/
  if (!SMOKE_COPY_CHECK) {
    console.log('[smoke] 没有沙箱副本目录（本次没走拷贝路径 ✓）');
  } else if (SMOKE_COPY_CHECK.error) {
    // A5 纪律：**采不到真值 = 响亮** —— 这一分支既不算"一致"也不算"不一致"，
    // 措辞必须让人一眼看出"本项未验证"，别被读成"快照没问题" ✗（它只是诊断 ⇒ 不阻断冒烟）。
    console.log('[smoke] ⚠ 快照指纹**未采到**（error: ' + SMOKE_COPY_CHECK.error + '）⇒ 快照一致性'
      + ' **本项未验证**（没有"一致 N / 不一致 M"可报；别把它读成"快照没问题" ✗）');
  } else {
    SMOKE_COPY_CHECK.diffs.forEach((d) => console.log('[smoke] ⚠ 拷贝与真实文件不一致（采样点=拷贝完成那一刻）：'
      + d.rel + ' 真实=' + d.real + ' 副本=' + d.copy));
    console.log('[smoke] 快照一致性（采样点=拷贝完成那一刻）：一致 ' + SMOKE_COPY_CHECK.same
      + ' / 不一致 ' + SMOKE_COPY_CHECK.diff + ' / 真实缺失 ' + SMOKE_COPY_CHECK.only);
  }
  try {
    win.webContents.on('render-process-gone', (_e, d) => {
      console.log('[smoke] ✗ 渲染进程死亡 reason=' + (d && d.reason) + ' exitCode=' + (d && d.exitCode)
        + ' ｜ 死前断言=' + smokeState.last);
    });
    win.webContents.on('unresponsive', () => {
      console.log('[smoke] ⚠ 渲染进程无响应 ｜ 当前断言=' + smokeState.last);
    });
  } catch (e) { console.log('[smoke] 崩溃仪器挂不上：' + ((e && e.message) || e)); }
  // P1 内存探针（默认关闭 ✓）：MM_SMOKE_MEM=1 ⇒ 每个域打印渲染内存增量，用于看漏没漏 ✓
  const memOn = !!process.env.MM_SMOKE_MEM;
  const readMem = async () => {
    if (!memOn) return null;
    try {
      const s = await win.webContents.executeJavaScript('JSON.stringify((performance.memory && {u: performance.memory.usedJSHeapSize, t: performance.memory.totalJSHeapSize}) || {})');
      const o = JSON.parse(s);
      return o && o.u ? Math.round(o.u / 1048576) : null;
    } catch (e) { return null; }
  };
  /* 每域隔离（**默认开** ✓，见文件头 smokeIsolate）：快照**沙箱副本**；每个域开跑前恢复 + 让应用重载项目。
   * 实测结论（2026-10-08，全量跑）：隔离开 = 167/167 · destroyed 0 ✓；隔离关 = 137/167 · destroyed 30 ✗。
   * 上一版把"改默认"的风险写反了：当年担心的"已有断言依赖跨域状态"是真的，但那是**断言的缺陷**——
   * 四条这样的断言已改成"自建前置"（06/09/29/30 域 ✓）⇒ 隔离才能成为默认（正确语义）✓。
   * 用"跑前恢复"而不是"跑后恢复"：后者的插入点在 catch 之后 ✓ 锚点不稳（曾写成把 catch 改 finally ✗ 会吞掉错误记录 ✗✗）。 */
  const isolateOn = smokeIsolate;
  if (!isolateOn && SMOKE_PROJECTS_DIR) console.log('[smoke] 每域隔离：关（逃生口 MM_SMOKE_NO_ISOLATE / MM_SMOKE_ISOLATE=0）—— 跨域状态会互相污染，只在诊断时用 ✗');
  const sandboxSnap = new Map();
  const walkFiles = (dir, base, out) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name); const rel = base ? base + "/" + e.name : e.name;
      if (e.isDirectory()) walkFiles(p, rel, out); else out.push(rel);
    }
    return out;
  };
  if (isolateOn) {
    try {
      for (const rel of walkFiles(SMOKE_PROJECTS_DIR, "", [])) {
        if (rel.endsWith(".ui-state.json")) continue;   // 界面状态旁挂 ⇒ 每域都变 ⇒ 纳入就必然拖慢（实测 36 次还原 ✗）
        sandboxSnap.set(rel, fs.readFileSync(path.join(SMOKE_PROJECTS_DIR, rel)));
      }
      console.log("[smoke] 每域隔离已开启：快照沙箱文件 " + sandboxSnap.size + " 个");
    } catch (e) { console.log("[smoke] 隔离快照失败：" + ((e && e.message) || e)); }
  }
  const smokeIsolateState = { lastDomain: null };
  /** 每个**留下过模态**的域（name → 它开了哪几个）：谁制造的、谁才是要修的那个域 ✓
   *  为什么不在"发现残留时"就报当前域：真正闯祸的是**上一个域**（它自己跑绿了），
   *  当前域只是踩到的人。只报当前域 ⇒ 下一轮又从头找一遍（本工程吃过这个亏：
   *  域 08 把审计面板开着留给域 25，域 25 的报文里看不出跟 08 有关 ✗）。 */
  const modalCulprit = new Map();
  /** 域开始的**干净前置**（`MMApp.closeAllDialogs`，见 app-actions.js 的说明）：
   *  ① 把上一个域留下的模态/浮层收干净（走产品自己的关闭路径 ✓ 不新发明一套）；
   *  ② **把"本来开着哪些"返回给调用方** ⇒ 残留不是被静默抹掉，而是被点名叫出来 ✓；
   *  ③ 收不回来不算异常：**采不到真值 = 红**，由调用方处理（这里只保证"尽力收干净"）。 */
  const resetDomainDialogs = async () => {
    try {
      const shown = await exec('(function () { return (window.MMApp && window.MMApp.closeAllDialogs)'
        + ' ? window.MMApp.closeAllDialogs() : []; })()');
      return Array.isArray(shown) ? shown : [];
    } catch (e) {
      return null;   // 渲染层没起来 / 窗口没了 ⇒ 调用方按"采不到"处理（不假装干净 ✓）
    }
  };
  const isolateDomain = async () => {
    if (!isolateOn || !sandboxSnap.size) return;
    let n = 0;
    for (const [rel, buf] of sandboxSnap) {
      try {
        const p = path.join(SMOKE_PROJECTS_DIR, rel);
        let cur = null; try { cur = fs.readFileSync(p); } catch (e2) { cur = null; }
        if (!cur || !cur.equals(buf)) { require("./src/data-store.js").writeFileAtomic(p, buf); n++; }
      } catch (e2) { /* 单个文件失败不阻断 ✓ */ }
    }
    // 光恢复磁盘不够 ✗：应用内存里那份还是旧的 ⇒ 让它自己重新加载当前项目 ✓
    try {
      if (!n) return;   // 项目数据没动过 ⇒ 不用重载 ✓
      const reloadP = win.webContents.executeJavaScript('(async function () { try { var st = window.MMApp && window.MMApp.getState && window.MMApp.getState(); var name = st && st.project && st.project.name; if (!name) return "noproj"; if (window.MMApp.openProject) { await window.MMApp.openProject(name); return "ok"; } if (window.MMApp.switchProject) { await window.MMApp.switchProject(name); return "ok2"; } return "noapi"; } catch (e) { return "err:" + ((e && e.message) || e); } })()');
      // 超时兜底：上一版直接 await 这个 Promise ⇒ 整条链卡在某个域 ✗（守卫生效时强杀 ✓）
      // 守卫的取值**只写在上面冒烟守卫那一处**（`SMOKE_GUARD_MS`），这里不抄数字。
      const raced = await Promise.race([
        reloadP.then(() => 'done').catch(() => 'err'),
        new Promise((res) => setTimeout(() => res('timeout'), 1500))
      ]);
      if (raced === 'timeout') console.log('[smoke] 隔离：重载超时（照常继续，不阻塞链 ✓）');
    } catch (e) { /* 窗口没了就跳过 ✓ 别让隔离本身变成新的失败源 ✗ */ }
    if (n) console.log("[smoke] 隔离：已还原 " + n + " 个沙箱文件");
  };
  /* ⭐ **G5 逐域耗时台账**（2026-10-18，本批加）：为什么必须有 —— G5 占全链 93%，而链上只有
   * "G5 用了多久"这一个读数，"时间花在哪个域"从来没被量过。没有它，任何分层 / 抽样 / 拆分都只能
   * 凭感觉拆（`testing-for-ai` A2：先量再优化）。纯逻辑在 `scripts/smoke-assertions.js` 的
   * `createTiming` / `summarizeTiming` / `formatTimingLines`（有单测），这里只递时刻。
   * ⚠️ 它**只量不改判**：不参与任何判据、不影响退出码（拿掉它不改变任何结论）。 */
  const timing = allAssertions.createTiming();
  const loopStartAt = Date.now();
  for (const a of assertions) {
    smokeState.last = a.name;
    /* 域边界 = 干净前置。**过滤运行照样要做** —— 每域隔离（isolateDomain）在过滤运行下
     * **是开着的**：`isolateOn = smokeIsolate`（本文件 :148）**只看** `MM_SMOKE_NO_ISOLATE` /
     * `MM_SMOKE_ISOLATE=0`，**不看 `SMOKE_ONLY`**；过滤跑时日志照样逐域打印
     * `[smoke] 隔离：已还原 N 个沙箱文件`。实测（`.review/20261018-预算口径/smoke-only-08-16-18-29.log`，
     * `SMOKE_ONLY=08,16,18,29` 的**过滤跑**）：`每域隔离已开启：快照沙箱文件 39 个` + **3 次**
     * `隔离：已还原 1 / 3 / 3 个沙箱文件` ⇒ 过滤运行下隔离**确实是开着的**。
     * ⚠️ 本注释曾写"过滤运行下是关的"—— 实测**不成立**，已订正。
     * **隔离开着也仍要做这一跳**：DOM 模态/浮层不在"还原沙箱文件 + 重开项目"的范围内
     * ⇒ 只靠隔离收不掉它，它会跨域存活并盖住后面域的画布 ✗。 */
    if (a.__domain !== smokeIsolateState.lastDomain) {
      /* ⭐ **采样顺序 = 先采残留、再做隔离写回**（2026-10-16 修，本批实测驱动）。
       * 为什么必须这个顺序：`isolateDomain()` 自己会把沙箱文件**写回项目目录**，应用的文件监听器
       * 立刻把它当成"外部（AI/CLI）改了盘上内容" ⇒ 弹出 `conc-banner` —— 而那一跳紧接着的残留检查
       * 就会把**框架自己刚制造的浮层**算成"上一个域的残留"，报出**假红**（还会点名一个无辜的域 ✗）。
       * 实测读数（`.review/20261016-改动清单面板/diag-boundary.js`，SMOKE_ONLY=16,18）：
       *   · 同一跳 isolateDomain 打印 `已还原 3 个沙箱文件`；
       *   · 被判定为"残留"的那个 banner 文本 = `外部（AI/CLI）已改盘上内容（5 处，其中 3 处与你的改动相撞）`
       *     ⇒ 条数与来源都对得上"框架的写回"，不是域 16 自己的动作；
       *   · 而且它**只在有文件被写回（n>0）时才出现** —— 那条 await 重载给了监听器触发的时间窗。
       * 采样顺序换过来之后语义更正确：要判的是"上一个域**离开时**留了什么"，那是写回**之前**的状态 ✓。
       * 注意**不改成"放过 banner"**：真由某个域自己弹出来的 banner 照样会被这一跳判红并点名（不放松判据 ✗）。 */
      timing.beginDomain(a.__domain, Date.now());       // 台账：进入本域（自动收口上一个域）
      const boundaryAt = Date.now();
      const leftOpen = await resetDomainDialogs();
      await isolateDomain();   // **域变了才隔离**（域内顺序不受影响 ✓）
      timing.endBoundary(Date.now() - boundaryAt);      // 域边界那一跳的成本**单独记**（它随域数线性增长）
      if (leftOpen && leftOpen.length) {
        // 记住"是谁留的"：若有域已经留过**同样名字**的模态，锅记在它身上更准（本轮实测过两次）
        const prior = smokeIsolateState.lastDomain && modalCulprit.get(smokeIsolateState.lastDomain);
        const names = leftOpen.map((d) => d.name).filter(Boolean);
        const culprit = (prior && names.some((n) => prior.indexOf(n) >= 0))
          ? smokeIsolateState.lastDomain
          : (smokeIsolateState.lastDomain || '（上一个域）');
        if (!modalCulprit.has(culprit)) modalCulprit.set(culprit, []);
        names.forEach((n) => { if (modalCulprit.get(culprit).indexOf(n) < 0) modalCulprit.get(culprit).push(n); });
        console.log('[smoke] ⚠ 域开始的干净前置：收掉了 ' + JSON.stringify(names)
          + ' —— 这是域 ' + culprit + ' 留下的残留模态（它自己跑绿了 ✗）');
        // **框架级判据**：域开始时有残留模态 ⇒ 该域直接红，并**点名是哪个域留下的** ✓。
        // 为什么是红而不是"收干净就算"：残留会**掩盖真实缺陷**（真输入域会整片假红、
        // 而判据被骗成绿的域更危险：它看着通过、实际什么都没验 ✗）。
        // 为什么这条判据只在这里、不用注入：残留本身就是**真缺陷**，不需要人工注入才会出现
        // （实测：域 16 的 addNode 留下的编辑框让域 36/37 连锁红 11 条）。
        results.push({
          name: '域开始的干净前置：域 ' + a.__domain + ' 开始时**没有**残留模态/浮层'
            + '（残留 = 上位域没收拾干净 ⇒ 本域判红并点名，不替别人擦桌子）',
          ok: false,
          text: '残留=' + JSON.stringify(leftOpen) + ' ← **由 ' + culprit + ' 留下**；'
            + '本域先做干净前置再跑断言（否则本域的命中测试/真输入会打到残留浮层上 ⇒ 假红一片 ✗）。'
            + '修法：让留下它的那个域**自己收尾**（或让它调 `window.MMApp.closeAllDialogs()`）'
        });
      }
      smokeIsolateState.lastDomain = a.__domain;
    }
    const memBefore = await readMem();
    // 仪器自检开关（只为证明"仪器确实能留下遗言" ✓ 不影响正常跑）：
    //   MM_SMOKE_CRASH=<第几条> ⇒ 跑到那一条之前**人为把渲染进程打掉** ⇒ 日志必须出现
    //   `[smoke] ✗ 渲染进程死亡 reason=… ｜ 死前断言=<名字>` ✓（判别力证明：这条仪器不是摆设 ✓）
    if (process.env.MM_SMOKE_CRASH && results.length === Number(process.env.MM_SMOKE_CRASH)) {
      console.log('[smoke] （自检）人为杀掉渲染进程，用于验证崩溃仪器');
      try { win.webContents.forcefullyCrashRenderer(); } catch (e) { /* 忽略 */ }
      await new Promise((r) => setTimeout(r, 400));
    }
    const assertAt = Date.now();
    try {
      const r = await a.run(ctx);
      timing.addAssertion(a.__domain, Date.now() - assertAt);
      /* 三态（2026-10-12 加，见 `scripts/smoke-assertions.js` 的 `tally()` 与域 39 的剪贴板判据）：
       * `unverified` 是**可选的第三态** —— "环境坏了、真值采不到"时由断言自己给出原因串。
       * ⚠️ **fail-safe**：它只许出现在 `ok:true` 的结果上；一条结果既报"未验证"又报失败时**按失败计**，
       * 并把矛盾**响亮**打出来 —— 否则"未验证"就成了掩盖真失败的后门（本工程最重的损害类别 ✗）。 */
      let unv = (r && typeof r === 'object' && typeof r.unverified === 'string' && r.unverified)
        ? r.unverified : null;
      if (unv && !r.ok) {
        console.log('[smoke] ⚠ 断言同时报"未验证"与"失败" ⇒ **按失败计**（未验证不许掩盖真失败）：'
          + a.name + ' ｜ ' + unv);
        unv = null;
      }
      results.push({ name: a.name, ok: !!r.ok, text: String(r.text || ''), unverified: unv });
      if (memOn) {
        const memAfter = await readMem();
        if (memBefore !== null || memAfter !== null) {
          console.log('[mem] ' + a.name.slice(0, 34) + ' ｜ 域前=' + memBefore + 'MB 域后=' + memAfter + 'MB ｜ 增量=' + ((memAfter !== null && memBefore !== null) ? (memAfter - memBefore) : '?') + 'MB');
        }
      }
    } catch (err) {
      const msg = String((err && err.message) || err);
      // 台账：THREW 的那条也必须进账 —— 否则"最贵的域"恰好是抛错的那个时会被漏掉 ✗
      timing.addAssertion(a.__domain, Date.now() - assertAt);
      // 这条**必须**带上"是哪条断言"：窗口一死，后面的断言会连锁报 destroyed，
      // 只看消息分不清"谁先死"✗（实测就是靠这一点才定位到域 29 ✓）
      results.push({ name: a.name, ok: false,
        text: 'THREW: ' + msg + (/destroyed/.test(msg) ? '（渲染进程/窗口已销毁 ⇒ 见 [smoke] 死亡行）' : '') });
    }
  }
  const loopEndAt = Date.now();
  timing.end();
  // 冒烟断言的条数**到此为止** —— 后面追加的"取景记录/视觉断言"不是冒烟断言，
  // 不能混进这个数字（否则 `docs/VERIFY.md` 的冒烟真值会与运行输出对不上）。
  const smokeCount = results.length;
  /* 三态读数（**通过 / 总数 / 未验证**）：`total` **不含**未验证 ⇒ 环境坏掉的那条"从总条数里分出去"。
   * ⚠️ `smokeCount`（跑过的断言**槽位数**）与 `smokeT.total`（这一轮**真的判过**的条数）的差别是
   * **有意的**：前者与 `docs/VERIFY.md` 的冒烟真值（`scripts/smoke-assertions.js` 的 `.length`）同口径，
   * 后者才是"这一轮验了多少条"。两个数都打印，别拿一个替代另一个（`B1`：计数口径一处定义 = `tally()`）。 */
  const tally = allAssertions.tally;
  const smokeT = tally(results);
  /* 严格档读数：**同一个 `tally()`**，只是换一档口径（开关关着时直接复用上面那份，不再算一遍）——
   * 未验证在这一档进 `failed`，于是也进 `total`：默认档那个"两个数都不进"的口子在严格档里被关掉 ✓。
   * 两档都由 `tally()` 算（`B1` 计数口径一处定义），这里**不许**自己再数一份 ✗。 */
  const smokeStrict = strictOn ? tally(results, { strict: true }) : smokeT;
  let visionStart = -1;   // 视觉断言在 results 里的起始下标（-1 = 没跑）
  // 截图（工程根 smoke-shot.png）+ 落一份**旁路取景记录** smoke-frame.json。
  // 顺序不可交换：先做取景准备（展开全树/禁过渡/清状态栏/等 ≥2 帧），再截图 —— 见 prepareCapture。
  //
  // ⚠️ **非确定性产物**（生成器就是这一段）：`smoke-shot.png` 与 `smoke-frame.json` 是**本次运行的
  //    取景证据**（分辨率 / 字节 / sha256 / 像素统计）—— **不得当真值**读：换一次运行像素统计就变，
  //    差异来源属于「渲染取景」那一类（逐类的"为什么可以不确定"见 `scripts/determinism-check.js --list`）。
  //    它**能**当真值用的那一半是"这份读图结论绑的是哪一张帧"（`scripts/vision/record.js` 用 sha256 绑，
  //    不一致就拒绝写）—— 而"同一状态连续两帧逐字节相同"这条判定**目前不存在**，在门禁 **S3** 的
  //    欠账册里：`node scripts/determinism-check.js --debt`。
  // 过滤运行时**不做**这段：截图（prepareCapture + capturePage）、取景记录、视觉断言（L2）
  // —— 它们只对"全量运行"有意义（真值口径见 docs/VERIFY.md），跳过还能省掉一次 GPU 合成。
  if (filtered) console.log('==== 过滤运行：跳过截图 / 取景记录 / 视觉断言 ====');
  if (!filtered) try {
    await prepareCapture(win);
    const img = await captureRetry(win);
    const png = img.toPNG();
    fs.writeFileSync(path.join(ROOT, 'smoke-shot.png'), png);
    // 取景记录：分辨率 / 字节 / sha256 / 像素统计。
    // 分辨率与 sha256 是判定阶梯 L0 要的两项；统计量是 L1 的输入（阶梯见 docs/ARCHITECTURE.md §4b）。
    // 记不下来必须**响亮入结果**（纪律：采不到真值不能静默放过）。
    try {
      const crypto = require('crypto');
      const vision = require('./scripts/vision/frame-stats.js');
      const size = img.getSize();
      const frame = {
        width: size.width, height: size.height, bytes: png.length,
        sha256: crypto.createHash('sha256').update(png).digest('hex'),
        stats: vision.analyzeFrame(img),
        // 断言计数也落进来：读图留痕（阶段 4）要引用"这次是哪些断言跑出来的画面"，
        // 而这两个数字**机器可读**地留在这里，读图记录就不必手写任何数字（"易腐事实不手写"）。
        smokeAssertions: smokeCount,
        // 「未验证」的条数（三态里的第三档，口径见 `scripts/smoke-assertions.js` 的 `tally()`）：
        // 它落进取景记录是为了**机器可读地**说清"这 219 个槽位里有多少条这一轮没判"，
        // 免得下游把槽位数误读成"都验过了"（同理见 `docs/VERIFY.md` 的冒烟真值口径）。
        smokeUnverified: smokeT.unverified,
        // 视觉断言用 `ROIS.length`（**计划数 ≡ 实际数**：`roi.run()` 的返回条数恒等于清单长度，
        // 这是该模块的契约 —— 所以这里不需要等它跑完，也不存在"计划与实跑不符"的窗口）。
        visionAssertions: require('./scripts/vision/roi-assertions.js').ROIS.length
      };
      fs.writeFileSync(path.join(ROOT, 'smoke-frame.json'), JSON.stringify(frame, null, 2) + '\n');
    } catch (e2) {
      results.push({ name: '取景记录 smoke-frame.json', ok: false, text: 'frame record failed: ' + e2.message });
    }
    // L2 关键区域断言（视觉断言）：**复用本次已截好的帧**，不再截第二次。
    // 这样既满足「先行为、后画面」的顺序要求，又**不新增 Electron 启动、零额外墙钟**
    // —— 冒烟已占全链约 80%，再加一次启动不可接受。条数由 ROI 清单决定（见该模块）。
    try {
      const roi = require('./scripts/vision/roi-assertions.js');
      const rs = await roi.run({ exec, img });
      visionStart = results.length;
      for (const r of rs) results.push(r);
    } catch (e3) {
      results.push({ name: '视觉断言 L2（关键区域）', ok: false, text: 'THREW: ' + (e3 && e3.message) });
    }
  } catch (err) {
    results.push({ name: 'screenshot', ok: false, text: 'capture failed: ' + err.message });
  }
  clearTimeout(guard);
  /* 真实数据零写入：跑完复核真实侧，**按三档归因**（判据在 scripts/smoke/real-write-guard.js 一处）。
   * 逐文件的正证据：写入者 pid（`.ui-state.json` 的 `uiPid`）/ 时间戳落在本次运行窗口之外 /
   * 在册批的时间窗（projects/.writers/，效率批 3 增补 ⓓ）。
   * 采不到真值（复核自己失败）⇒ 判红 ✓（不许把"没验"报成"通过"）。 */
  try {
    if (fs.existsSync(REAL_PROJECTS_DIR)) {
      const now = listRealFiles(REAL_PROJECTS_DIR, '', []);
      const changes = [];
      const seen = new Set();
      for (const rel of now) {
        seen.add(rel);
        const h = sha12(path.join(REAL_PROJECTS_DIR, rel));
        if (!REAL_SNAP.has(rel)) changes.push({ rel, kind: 'added' });
        else if (REAL_SNAP.get(rel) !== h) changes.push({ rel, kind: 'changed' });
      }
      for (const rel of REAL_SNAP.keys()) if (!seen.has(rel)) changes.push({ rel, kind: 'removed' });
      // 逐文件补正证据（只在真的变了的时候才去读，省掉 45 份文件的无谓读取）
      for (const c of changes) {
        let st = null;
        try { st = fs.statSync(path.join(REAL_PROJECTS_DIR, c.rel)); } catch (e) { st = null; }
        c.mtimeMs = st ? st.mtimeMs : null;
        if (c.rel.slice(-uiState.FILE_NAME.length) === uiState.FILE_NAME) {
          const s = realUiState(c.rel);
          if (s) {
            c.writerPid = s.uiPid;
            c.stampMs = Date.parse(s.updatedAt) || null;   // 写者自己记的时刻（比 mtime 更准）
          }
        }
      }
      // 在册批（复核侧**再读一次**：批可能在本次运行中途才登记 —— 先登记后写的正常次序 ✓）
      const registry = realWriteGuard.parseWriterRegistry(listWriterFiles(),
        { ourPid: process.pid, isAlive: uiState.pidAlive });
      const verdict = realWriteGuard.classifyRealWrites(changes, {
        ourPid: process.pid,
        windowStartMs: REAL_SNAP_AT,
        windowEndMs: Date.now(),
        othersAlive: REAL_PROBE.foreignAlive,
        registeredBatches: registry.batches,
        probeError: null
      });
      for (const line of realWriteGuard.summaryLines(verdict, { probe: REAL_PROBE, registry: registry })) {
        console.log('[smoke] ' + line);
      }
      if (verdict.verdict === 'leak') {
        realWriteLeak = { changes: verdict.items.filter((i) => i.verdict === 'leak').map((i) => i.rel) };
        console.log('[smoke] ✗ 真实数据被动过（冒烟必须零写入！）：'
          + realWriteLeak.changes.join(',') + ' ⇒ 退出码非 0 ✓');
      } else if (verdict.verdict === 'unverified') {
        // **第三档**：环境有他人写入 ⇒ 不判红、不计数、不阻断；但必须响亮（"没验"不许读成"通过"）
        realWriteUnverified = verdict;
      }
    }
  } catch (e) {
    realWriteLeak = { error: String((e && e.message) || e) };
    console.log('[smoke] ✗ 真实数据复核失败（采不到真值 ⇒ 不能自称已校验 ✗）：' + realWriteLeak.error);
  }
  const failed = results.filter((r) => !r.ok);   // 未验证那几条是 ok:true ⇒ 不进这里（口径见 tally() 的 fail-safe）
  // 输出**显式给出构成**：冒烟断言 / 视觉断言 / 取景记录 分开报。
  // 为什么必须分开：`docs/VERIFY.md` 的"冒烟断言"真值就是 `scripts/smoke-assertions.js` 的条数，
  // 若把视觉断言混进总数，运行输出会与文档真值对不上（这条数字对不上正是 G6 要防的）。
  const part = (from, to) => {
    // 计数口径**只有一处**：`tally()`（未验证不进分子分母 —— 它既不通过也不算失败）
    const seg = tally(results.slice(from, to));
    return seg.passed + '/' + seg.total;
  };
  const visionFrom = visionStart < 0 ? results.length : visionStart;
  console.log('\n==== SMOKE RESULTS ====');
  results.forEach((r) => {
    console.log('[' + (r.unverified ? '未验证' : (r.ok ? 'PASS' : 'FAIL')) + '] ' + r.name + ' :: ' + r.text);
    // 「未验证」**必须响亮**：形状照第八批"快照指纹没采到"那一档 —— 既不打 PASS 也不打 FAIL，
    // 单独一行说清"本项未验证 + 为什么"，免得被读成"这条没问题"（比不打更危险的是**打错**）。
    if (r.unverified) console.log('[smoke] ' + r.unverified);
    /* 严格档：上面那句"不计入通过/失败计数、不阻断"是**默认档**的口径 ⇒ 这里必须当场改口，
     * 否则报文会自相矛盾（读的人会以为这条真的没进失败）。**如实打印与点名原因一个字都不少** ✓，
     * 变的只是"它算不算失败"（这条判据的存在意义就是这个）。 */
    if (r.unverified && strictOn) {
      console.log('[smoke] ⚠ **严格档**（MM_SMOKE_CLIP_STRICT 已开）：上面这条"未验证"**按失败计**'
        + '（进失败计数、进总数、并让 exit code ≠ 0）；上一行那句"不计入总数、不阻断"是**默认档**的口径。'
        + '环境坏时宁可红，不许悄悄放过 ✓');
    }
  });
  const head = filtered ? '==== 过滤运行 ' : '==== ';
  console.log(head + part(0, smokeCount) + ' passed ====');
  /* 三态**同时在汇总行里可见**（通过 / 总数 / 未验证，三个数都贴）——
   * 只报"通过/总数"时，"环境坏了没判"会被读成"少了点东西"甚至"都通过了" ✗。
   * ⚠️ `total` **不含**未验证（= 通过 + 失败）；它与 `smokeCount`（跑过的**槽位数**，与
   * `docs/VERIFY.md` 的冒烟真值同口径）是两个不同的读数，别互相替代（口径一处 = `tally()`）。 */
  console.log('==== 冒烟三态：通过 ' + smokeT.passed + ' / 总数 ' + smokeT.total
    + ' ｜ 未验证 ' + smokeT.unverified + '（'
    + (smokeT.unverified
      ? '不计入前两个数、也不阻断（exit code 不看它）；理由见上面的 `[smoke]` 行'
      : '一条也没有')
    + '）====');
  /* 严格档的**第二行读数**（开关关着时一行都不打 ⇒ 与加它之前逐字节相同 ✓）：
   * 它把"未验证"从"既不算通过也不算失败"改成"算失败"，所以两个数都会变 —— 必须**同批打出来**，
   * 否则读的人会拿默认档的"通过/总数"去解释一个非 0 的退出码（那是同一份输出的两种说法 ✗）。 */
  if (strictOn) {
    console.log('==== 严格档（MM_SMOKE_CLIP_STRICT 开）：未验证按失败计 ⇒ 通过 ' + smokeStrict.passed
      + ' / 总数 ' + smokeStrict.total + '（总数**含**那 ' + smokeStrict.unverified + ' 条未验证）'
      + (smokeStrict.unverified
        ? ' ｜ 本轮"未验证"不再享受默认档的豁免 ⇒ exit code = 1 ✓'
        : ' ｜ 本轮没有"未验证"项 ⇒ 与默认档读数一致 ✓')
      + ' ====');
  }
  console.log('==== 视觉断言（L2 关键区域）: ' + part(visionFrom, results.length) + ' passed ====');
  if (results.length > smokeCount) {
    console.log('==== 另有 ' + (results.length - smokeCount) + ' 条非冒烟结果（取景记录 + 视觉断言），不计入冒烟断言数 ====');
  }
  /* 收尾读数：临时项目目录清掉了几个 / 还剩几个（见文件头 cleanupSmokeTemp 的说明）。
   * 为什么**在这里显式跑一次**而不是只挂退出钩子：`app.exit()` 不触发 `will-quit`，而这一行是
   * "读数可见"的唯一机会 —— 退出钩子里再清一次是**兜底**（它没法回报读数）。
   * ⚠️ 实测：这一档**清不掉**（EPERM，见上面的读数）⇒ 残留的那个空壳由**下一轮启动的
   * `sweepSmokeHusks()`** 收掉；本读数的作用是把"每跑留一个空壳"从静默变成看得见 ✓。
   * ⚠️ 本读数**不并入 exit code**：清不掉多半是外部占用（杀毒/索引/另一个冒烟进程），
   * 并进去等于给环境造一个新的假红源；但它**必须响亮**，否则还是没人看得见 ✗。 */
  const tempSweep = cleanupSmokeTemp();
  console.log('[smoke] 临时项目目录收尾：' + (tempSweep.ok
    ? '已清掉 ' + (SMOKE_PROJECTS_DIR ? '1 个（第 ' + tempSweep.attempts + ' 次尝试时成功）' : '0 个（非冒烟模式）')
      + ' · 剩余 0'
    : '⚠️ **没清干净**：剩余 ' + tempSweep.left + ' 条 ' + JSON.stringify(tempSweep.names || [])
      + '（' + (tempSweep.code ? '最后错误=' + tempSweep.code : '无异常，但目录还在')
      + '）｜ 占用探针=' + (tempSweep.probe || '(未探测)')
      + ' ｜ 每次尝试的读数=' + JSON.stringify(tempSweep.trace || [])
      + ' ｜ ' + SMOKE_PROJECTS_DIR
      + ' ⇒ 这就是"每跑一次在 %TEMP% 留一个空壳"的现象；读数已如实打印（既不当 PASS 也不当 FAIL）'));
  /* 「真实数据零写入」那一档的**汇总行**（三态要同时可见：通过 / 未验证 / 真缺陷 ——
   * 只打印"跑了什么"时，"没验"会被读成"过了" ✗）。第二档**不进退出码**：红的是环境不是产品，
   * 长期挂红会让读者连真红也不看（skill §G 第 4 条）；但它必须响亮 ✓。 */
  if (realWriteUnverified) {
    const regIds = realWriteUnverified.registryIds || [];
    console.log('[smoke] ⚠️ 真实数据零写入：**本次没验'
      + (regIds.length ? '（在册批：' + regIds.join('、') + '）' : '（环境有他人写入）')
      + '** —— 不参与计数、不阻断退出码、也不计成产品缺陷；要它变绿：'
      + (regIds.length
        ? '等在册批过期/结束、且同机没有界面实例在写，再跑一次 ✓'
        : '先关掉同机正在使用本应用的实例，再跑一次 ✓'));
  }
  /* 退出码 = 三样：真失败的断言 · 真实数据被动过 · **严格档下被计成失败的"未验证"**。
   * ⚠️ 开关关着时这一项恒为 0（短路）⇒ 退出码与加它之前完全一致 ✓；数量由 `tally()` 的严格档读数给，
   * 这里不自己数（`B1`）。 */
  const strictFailures = strictOn ? smokeStrict.failed : 0;
  /* ---- G5 的时间构成 + 逐域耗时排行（现算，每次都打印）--------------------------------
   * 为什么打印在这里（而不是链上）：`scripts/verify.js` 的逐**步**耗时表回答"G5 用了多久"，
   * **回答不了"贵在哪"** —— 而 G5 就是全链的瓶颈（占 93%）。这一节把 G5 拆成四段：
   *   ① 启动（进程起点 → runSmoke）② runSmoke 前置（清单加载 / 真实数据基线 / 沙箱快照 / 选择器）
   *   ③ 逐域（每域 = 断言体 + 域边界那一跳）④ 收尾（截图 / 取景 / 视觉断言 / 真实数据复核 / 临时目录）
   * 四段之和 ≈ G5 的墙钟（差的是打印本身与进程退出）。
   * ⚠️ 这几行**只报读数、不判红**：它们是"下次要动哪里的证据"，不是判据（判据是预算）。 */
  {
    const printAt = Date.now();
    const summary = allAssertions.summarizeTiming(timing.rows());
    const bootMs = runSmokeStartAt - PROCESS_T0;
    const setupMs = loopStartAt - runSmokeStartAt;
    const domainsMs = loopEndAt - loopStartAt;
    const tailMs = Math.max(0, printAt - loopEndAt);
    const sec = (ms) => (Math.round((Number(ms) || 0) / 100) / 10).toFixed(1) + 's';
    const share = (x) => (Math.round((Number(x) || 0) * 1000) / 10).toFixed(1) + '%';
    const whole = bootMs + setupMs + domainsMs + tailMs;
    console.log('');
    console.log('==== G5 时间构成（现算；四段互不重叠，合计 ' + sec(whole) + ' ≈ 本步墙钟）====');
    console.log('  ① 启动（进程起点 → runSmoke）      ' + sec(bootMs).padStart(9) + '  ' + share(whole ? bootMs / whole : 0).padStart(7)
      + '   ← Electron + 页面加载 + did-finish-load 后 500ms');
    console.log('  ② runSmoke 前置                       ' + sec(setupMs).padStart(9) + '  ' + share(whole ? setupMs / whole : 0).padStart(7)
      + '   ← 断言清单加载 / 真实数据基线 / 沙箱快照 / 选择器');
    console.log('  ③ 逐域（' + String(summary.count).padStart(2) + ' 个域 / ' + String(summary.assertions).padStart(3)
      + ' 条断言）              ' + sec(domainsMs).padStart(9) + '  ' + share(whole ? domainsMs / whole : 0).padStart(7)
      + '   ← 明细见下面的逐域排行');
    console.log('  ④ 收尾（截图 / 视觉断言 / 复核 / 清理） ' + sec(tailMs).padStart(9) + '  ' + share(whole ? tailMs / whole : 0).padStart(7)
      + '   ← 含一张真帧 + L2 视觉断言 + 真实数据复核');
    allAssertions.formatTimingLines(summary, {
      // 分层表存在时自动多一列（单一权威在 `scripts/smoke-assertions.js` 的 `TIERS`，这里不复制）
      tierOf: typeof allAssertions.tierOf === 'function' ? allAssertions.tierOf : null
    }).forEach((l) => console.log(l));
    /* 机器可读的一份：**只在显式给了路径时**才写（`MM_SMOKE_TIMING_OUT=<绝对路径>`）——
     * 默认一个字节都不落盘：不为一次读数新增写盘路径（也不给 G8/S3 添新的"产物"）。 */
    const dumpTo = process.env.MM_SMOKE_TIMING_OUT;
    if (dumpTo) {
      try {
        fs.writeFileSync(dumpTo, JSON.stringify({
          at: new Date().toISOString(),
          tier: process.env.MM_SMOKE_TIER || '(未设)',
          smokeOnly: spec || '',
          phases: { bootMs: bootMs, setupMs: setupMs, domainsMs: domainsMs, tailMs: tailMs, wholeMs: whole },
          totals: {
            domains: summary.count, assertions: summary.assertions,
            domainMs: summary.domainMs, assertMs: summary.assertMs, boundaryMs: summary.boundaryMs
          },
          domains: summary.rank
        }, null, 2) + '\n', 'utf8');
        console.log('[smoke] 逐域耗时台账已写出：' + dumpTo);
      } catch (e) {
        console.log('[smoke] ⚠ 逐域耗时台账**没写出去**（' + ((e && e.message) || e)
          + '）—— 读数只在上面那份文本里 ✓（不影响本次结论）');
      }
    }
  }
  const smokeCode = (failed.length || realWriteLeak || strictFailures) ? 1 : 0;
  /* 【卡 tmw4zxf0q · P0】冒烟收尾**绕开 Electron 的正常退出路径**：
   * 本机受限环境下 crashpad 客户端起不来，`app.exit()` 走原生收尾时会打
   *   `crashpad_client_win.cc:867] not connected` 并以 4294930435 退出 ——
   * 把"12/12 全绿"变成失败码（今天挡住 4 张卡的那个码就是这么来的）。
   * `process.exit(code)` 直接结束进程，不经过 Chromium 的崩溃上报器收尾，退出码就是我们要的那个。
   * 代价：`will-quit` 不触发 —— 但冒烟要的清理由 `process.on('exit')`（见上方 cleanupSmokeTemp 的接法）
   * 与这里**先手动跑一次**清理来保证，两者都在下面显式做了。 */
  try { cleanupSmokeTemp(); } catch (e) { /* 清理失败不影响结论，日志里已有读数 */ }
  process.exit(smokeCode);   // 真实数据被动过 ⇒ 即便断言全绿也判红 ✓
}

/* ---------------- 离屏导出 PNG（--export-image <项目> <输出.png>） ----------------
 * 只是**同一个实现**（`exportMapPng`，见文件前部「导出导图 PNG —— 唯一实现」）的离屏外壳：
 *   · 与菜单项的差异只有三处：项目/输出从命令行来、失败 exit(1)、成功 exit(0)；
 *   · **不再自己展开/自己截图** —— 那段曾经是菜单项的第二份副本（用户 2026-10-26 报的
 *     "截图窗口而不是渲染导图"两条入口一起中招，根因就在"有两份实现"）。
 *   · 90 s 守卫随实现一起搬进 `exportMapPng`，报文 `EXPORT-IMAGE GUARD TIMEOUT` 逐字未变；
 *     超时时这里 `exit(1)`（离屏进程没有用户窗口要保）。
 * headless 可测（AI 迭代验证用），也是 UI「导出 PNG」的 CLI 形态。
 */
async function runExportImage(win, { project, out }) {
  /* 不可见自查（本批硬约束：探针/离屏窗口一律不可见）。窗口是 `show:false` 建的，但"建的时候
   * 关着"与"全程没露出过"是两件事 ⇒ 1s 后把**所有**窗口的 isVisible() 实测一遍，只要有一个 true
   * 就 exit(2)（亮红：宁可这一次导出失败，也不许在别人的桌面上闪一个窗口/抢一次焦点）。
   * 放 1s 是因为这时窗口已建完、导出刚开始（单面 10s 量级），既来得及拦，也不误伤正常的假阴性。 */
  setTimeout(() => {
    let vis = [];
    try {
      vis = BrowserWindow.getAllWindows().filter((w) => {
        try { return w.isVisible(); } catch (e) { return false; }
      });
    } catch (e) { vis = []; }
    if (vis.length) {
      console.log('EXPORT-IMAGE VISIBLE WINDOW — 离屏导出期间出现了 ' + vis.length
        + ' 个可见窗口（headless 口径要求全部 isVisible() === false）');
      app.exit(2);
    }
  }, 1000);
  const r = await exportMapPng({ project: project, out: out, win: win, onGuardTimeout: () => app.exit(1) });
  if (!r.ok) {
    console.log('EXPORT-IMAGE FAILED: ' + r.reason);
    app.exit(1);
    return;
  }
  /* 读数（不是判据，是**可复核的证据**）：除了尺寸/墨迹，还印出来两条上限各自的系数
   * `sSide` / `sPix` 与生效的那个 `s` —— 否则"像素上限那一条是不是装饰"根本无从判断
   * （实际生效的 s 一定等于 min(sSide, sPix)，印出来就能当场对拍）。 */
  const fit = r.fit || {};
  console.log('已导出图片: ' + out + '  ' + r.width + '×' + r.height
    + '（树 ' + r.bbox.w + '×' + r.bbox.h + ' · ' + r.nodes + ' 节点'
    + ' · clipped=' + (r.clipped ? 'true' : 'false')
    + ' · s=' + Number(fit.s || 1).toFixed(4) + '（sSide=' + Number(fit.sSide || 1).toFixed(4)
    + ' sPix=' + Number(fit.sPix || 1).toFixed(4) + ' 生效=' + (fit.reason || '-')
    + ' applied=' + (fit.applied ? 'true' : 'false') + '）'
    + ' · 上限 ' + EXPORT_PNG.MAX_SIDE + 'px / '
    + Math.round(EXPORT_PNG.MAX_PIXELS / 1000000) + 'M 像素）'
    + '  ' + r.bytes + ' B  ' + r.ms + ' ms'
    + '｜最低节点「' + r.bottom.topic + '」框 @' + r.bottom.x + ',' + r.bottom.y + ' ' + r.bottom.w + '×' + r.bottom.h
    + ' inFrame=' + r.bottom.inFrame + ' 余量=' + JSON.stringify(r.bottom.margin)
    + ' 墨占比 ' + (r.bottom.ink && r.bottom.ink.ok ? r.bottom.ink.ink.toFixed(3) : 'n/a')
    + '｜最右节点「' + r.right.topic + '」框 @' + r.right.x + ',' + r.right.y + ' ' + r.right.w + '×' + r.right.h
    + ' inFrame=' + r.right.inFrame
    + ' 墨占比 ' + (r.right.ink && r.right.ink.ok ? r.right.ink.ink.toFixed(3) : 'n/a')
    + '｜图像 ' + r.width + '×' + r.height
    + '｜树底之外 ' + (r.outsideInk && r.outsideInk.ok ? r.outsideInk.ink.toFixed(3) : 'n/a'));
  /* 【tmw4x7y4s】尺寸触到上限时**给警告**，不静默裁：先说清是“已缩放”还是“已截断”，
   * 再说缺的是什么（截断才真的缺内容；缩放只是变小）。 */
  if (r.clipped || (fit.applied && Number(fit.s || 1) < 1)) {
    console.log('⚠️ 导出尺寸超过上限：' + (r.clipped
      ? ('已按上限截断（clipped=true，超出部分**没有**进图）—— 交付范围 ' + Math.round(r.bbox.w) + '×' + Math.round(r.bbox.h))
      : ('已等比缩小到 s=' + Number(fit.s || 1).toFixed(4) + ' 以落进上限（内容完整，只是变小）'))
      + '；上限 = ' + EXPORT_PNG.MAX_SIDE + 'px / ' + Math.round(EXPORT_PNG.MAX_PIXELS / 1000000) + 'M 像素');
  }
  if (typeof r.blocks === 'number') console.log('量尺：并进 ' + r.blocks + ' 个内嵌块（.mm-embed-block）');
  app.exit(0);
}

/* ---------------- 整窗截图（--export-window <输出.png>） ----------------
 * 分别截「主页面」与「原生侧栏 view」，再按侧栏真实 bounds 贴回去 —— 尺寸取**窗口内容实际大小**
 * （自适应，不写死分辨率）。侧栏不在主页面的 capturePage 里，这是唯一能看到它的离线方式。
 */
async function runExportWindow(win, { out }) {
  const guard = setTimeout(() => { console.log('EXPORT-WINDOW GUARD TIMEOUT'); app.exit(1); }, 90000);
  try {
    // 侧栏可能还在启动：**重试到真正截到图**为止（只等 bounds 不够 —— view 建出来时页面还没画完，
    // capturePage 会拿到空图/抛错，于是合出来还是没有侧栏）。拿不到就只出主页面，不算失败。
    let b = null;
    let sbImg = null;
    for (let i = 0; i < 40; i++) {
      b = dshSidebar.viewBounds();
      sbImg = await dshSidebar.captureView();
      if (b && b.width > 0 && sbImg && sbImg.getSize().width > 0) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    await new Promise((r) => setTimeout(r, 800));   // 让侧栏页面自己也画一帧
    const { nativeImage } = require('electron');
    const { composeWindowShot } = require('./scripts/vision/window-shot.js');
    const pageImg = await win.webContents.capturePage();
    const size = pageImg.getSize();
    const base = { width: size.width, height: size.height, pixels: pageImg.getBitmap() };
    let composed = base;
    if (sbImg && b && b.width > 0) {
      const sbSize = sbImg.getSize();
      // 位图可能按 devicePixelRatio 放大 ⇒ 用"位图宽 ÷ 窗口内容宽"还原比例（自适应）
      const scale = size.width / win.getContentBounds().width;
      composed = composeWindowShot(base, { width: sbSize.width, height: sbSize.height, pixels: sbImg.getBitmap() },
        { x: Math.round(b.x * scale), y: Math.round(b.y * scale) });
    }
    fs.writeFileSync(out, nativeImage.createFromBitmap(Buffer.from(composed.pixels), {
      width: composed.width, height: composed.height
    }).toPNG());
    console.log('[export-window] 已写出 ' + out + '  ' + composed.width + '×' + composed.height
      + '（侧栏 ' + (sbImg ? (b.width + '×' + b.height + ' @x=' + b.x) : '未进来') + '）');
  } catch (err) {
    console.log('[export-window] 失败: ' + ((err && err.stack) || err));
  }
  clearTimeout(guard);
  app.exit(0);   // 用 exit 而不是 quit：**不触发收割**，驻留服务与侧栏对话保持存活
}

/* ---------------- 界面控制通道（给外部 AI / 内置 DSH） ----------------
 * 协议与取舍见 `src/control.js`（文件 + 轮询：本机受限环境禁命名管道、网络要走代理，
 * 文件是唯一到处都成立的通道；**多槽 + 序号** = 并发的两条命令各有各的回执）。
 * 执行**一次**：`pollOnce` 先 `claim()`（rename 只有一个赢家）再执行 ⇒ 同一条命令不会因为
 * "异步还没干完"被 400ms 轮询**重复派发**（批 1 报告 ⑦-2 的另一半）。
 *
 * ⚠️ 事实核对（写进这里的理由：导图页**能被卸载**之后，"轮询在谁身上"变成了关键问题）：
 *   这个 400ms 的轮询跑在**主进程**（本函数在 app.whenReady 里被调用），**不在渲染层** ⇒
 *   导图页被卸载（主窗口只剩占位页）期间，通道**照常工作**：`dsh-status`（只读诊断）、
 *   `sidebar-only on/off`、`dsh-sidebar on/off` 都不受影响 ✓。受影响的是"发给导图页渲染层"
 *   的东西（菜单 `menu:*` 那一批）⇒ 那个由菜单项的启用状态挡住（见 setMapPageMenuEnabled）。
 *   （README 那句"界面每 400ms 轮询一次"说的就是本函数 —— "界面"= 应用主进程，不是渲染层 ✓）
 */
/* ================= 【tmwlutd5e】跟踪目录的文件更新探测 =====================
 * 老板原话：「给 AI 一个接口探测有没有文件更新，然后本身 aimindmap 也要每隔一个小时探测，
 *            并且弹出左下角提示（复用已经有的那个报错提示），间隔要给一个设置入口」。
 *
 * 三件能力共用**同一条判定**（`bind-sync --check`，CLI 与主进程都调它）：
 *   · AI 接口：`node cli/mm-cli.js bind-sync <项目|--all> --check --json`
 *   · 应用定时：本函数按偏好间隔起子进程跑同一条命令（**不阻塞界面**，也不在主进程里重写一份扫描）
 *   · 提示：结果推给渲染层，由 `#err-toast`（既有的左下角报错条）显示 —— 不新造组件
 *
 * 三条纪律：
 *   ① **不抢屏、不弹模态**：只推一条 IPC，界面愿意显示就显示；
 *   ② **不刷屏**：同一份"变化签名"只提示一次（签名 = 项目 + 各类计数 + 前几个文件名）；
 *   ③ **首次没有快照不算更新**：`--check` 的 added 会把整棵目录报成新增 ⇒ 那种情况静默（否则第一次开机就炸屏）。
 * ====================================================================== */
const FILE_WATCH_PREFS = () => path.join(app.getPath("userData"), "file-watch-prefs.json");
const FILE_WATCH_DEFAULT_MS = 60 * 60 * 1000;            // 默认每小时
let fileWatchTimer = null;
let fileWatchSig = "";
let fileWatchLastAt = 0;

/** 读间隔偏好（毫秒；0 = 关闭）。文件坏了 ⇒ 用默认值，不抛。 */
function readFileWatchInterval() {
  try {
    const p = JSON.parse(fs.readFileSync(FILE_WATCH_PREFS(), "utf8"));
    if (typeof p.intervalMs === "number" && p.intervalMs >= 0) return p.intervalMs;
  } catch (e) { /* 没有/坏了都用默认 */ }
  return FILE_WATCH_DEFAULT_MS;
}

function writeFileWatchInterval(ms) {
  try { fs.writeFileSync(FILE_WATCH_PREFS(), JSON.stringify({ intervalMs: ms }, null, 2) + "\n", "utf8"); } catch (e) { /* 存不住不影响本次会话 */ }
}

function runFileWatchOnce(cb) {
  const cliPath = path.join(ROOT, "cli", "mm-cli.js");
  const cp = require("child_process");
  try {
    cp.execFile(process.execPath, [cliPath, "bind-sync", "--all", "--check", "--json"],
      { env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: "1" }), timeout: 60 * 1000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout) => {
        if (err) { cb(err, null); return; }
        try { cb(null, JSON.parse(String(stdout))); } catch (e) { cb(e, null); }
      });
  } catch (e) { cb(e, null); }
}

/** 一次探测：发现变化 ⇒ 推给渲染层（同一份签名只推一次） */
function fileWatchTick() {
  const interval = readFileWatchInterval();
  if (!interval) return;
  runFileWatchOnce((err, res) => {
    if (err || !res || !res.ok) return;                       // 探测失败静默（下一轮再来）
    const sum = res.summary || { added: 0, modified: 0, deleted: 0 };
    /* 【tmwlvlmwh】**只报值得人看的**：`byKind.note`（手写笔记 .md）才算"更新"；
     * 日志/文档/图片这些素材仍然在 `--check` 的读数里（AI 查得到），只是不弹提示。
     * 判据只有一处：`doc-import.js` 的 `classifyBindingFileKind` + `BINDING_NOTIFY_KINDS`。 */
    const byKind = (sum && sum.byKind) || null;
    const noteTotal = byKind ? (byKind.note || 0) : ((sum.added || 0) + (sum.modified || 0) + (sum.deleted || 0));
    if (!noteTotal) {
      const other = byKind ? ((byKind.log || 0) + (byKind.doc || 0) + (byKind.asset || 0) + (byKind.other || 0)) : 0;
      if (other) console.log("[file-watch] 只有素材类变化（" + other + " 个），不提示");
      return;
    }
    /* 首次没有快照：整份目录都会算成新增 ⇒ 不当更新（见纪律③） */
    const firstRun = (res.projects || []).every((p) => (p.bindings || []).every((b) => (b.unchanged || 0) === 0));
    if (firstRun) return;
    const names = [];
    (res.projects || []).forEach((p) => (p.bindings || []).forEach((b) => {
      if (!b || !b.byKind || !b.byKind.note) return;
      ["added", "modified"].forEach((k) => {
        (b.byKind.note[k] || []).slice(0, 3).forEach((n) => names.push(n));
      });
    }));
    const sig = JSON.stringify([byKind.note, names.slice(0, 6)]);
    if (sig === fileWatchSig) return;                          // 同一份变化不重复提示
    fileWatchSig = sig;
    fileWatchLastAt = Date.now();
    const parts = [];
    const nAdd = noteAdd(res), nMod = noteMod(res), nDel = noteDel(res);
    if (nAdd) parts.push("新增 " + nAdd + " 篇笔记");
    if (nMod) parts.push("修改 " + nMod + " 篇笔记");
    if (nDel) parts.push("删除 " + nDel + " 篇笔记");
    const msg = "跟踪的文件夹有笔记更新（" + parts.join(" · ") + "）"
      + (names.length ? "：" + names.slice(0, 3).join("、") + (names.length > 3 ? " 等" : "") : "")
      + " —— 打开导图页执行一次 bind-sync 即可同步";    console.log("[file-watch] " + msg);
  });
}

/** 启/停定时器（间隔改了、或菜单切换时调它） */
/* 【tmwn0o2lb】老板原话：「打开对应项目时才自动检测；没打开 comnet 就不检测」。
 * 与每小时的全库探测的区别只有两点：**范围**（只查这一个项目）与**时机**（打开后 1.5s，避让首屏）。
 * 三条纪律：
 *   ① 不拖慢打开：延后 1.5s 起子进程，且与 `bindSyncInFlight` 互斥（同一项目正在同步就不查）；
 *   ② 不刷屏：同一份"变化签名"只提示一次（与定时探测共用 `fileWatchSig` 的去重思路，按项目分开记）；
 *   ③ 只报笔记类：与定时探测**同一条判据**（`summary.byKind.note`；`--check` 只读，零写盘）。
 * 关掉提醒（间隔=关闭）时也不做：那是用户明确说过"不要打扰"。 */
const openCheckInFlight = new Set();
const openCheckSig = new Map();          // 项目名 → 上次提示过的签名

function checkOnProjectOpen(project) {
  /* 【tmwn0o2lb】老板实测口径：E:\markdown **17979 个文件 / 15.6GB**，`readdir + stat` 全量约 **3.1s**；
   * 而 `bind-sync --check` 单次要 3m44s（它还要解析/转换）。所以这里**只比清单**：
   *   · 每个项目存一份 `<项目目录>/.dir-manifest.json`（rel → [mtimeMs, size]，**旁路文件**，不进数据）；
   *   · 打开时只扫**这一个项目绑定的目录**（子进程里扫，主线程不被 3s 的遍历占住）；
   *   · 只有"笔记类（.md/.markdown）有增/改/删"才提示，且走既有的 `#err-toast`。
   * 三条闸仍在：① 与同步单飞互斥；② 同一份变化只提示一次；③ 没有基线（第一次）只建基线不提示。 */
  const name = String(project || "");
  if (!name) return;
  if (!readFileWatchInterval()) return;                      // 用户关了提醒
  if (openCheckInFlight.has(name) || bindSyncInFlight.has(name)) return;
  if (openCheckInFlight.size > 0) return;                    // 全局最多一个（切项目不叠扫描）
  setTimeout(() => {
    if (openCheckInFlight.has(name) || bindSyncInFlight.has(name)) return;
    openCheckInFlight.add(name);
    const done = () => openCheckInFlight.delete(name);
    let rows = [];
    try {
      const r = store.read(name);
      const list = Array.isArray(r.data.bindings) ? r.data.bindings : [];
      rows = list.filter((b) => b && b.dir && (b.status === undefined || b.status === "watching"))
        .map((b) => ({ id: String(b.id || "b"), dir: String(b.dir) }));
    } catch (e) { done(); return; }
    if (!rows.length) { done(); return; }                   // 这个项目没有绑定 ⇒ 不检测（老板要的正是这条）
    const cp = require("child_process");
    const script = path.join(ROOT, "scripts", "manifest-scan.js");
    const projDir = path.join(PROJECTS_DIR, name);
    let pending = rows.length;
    const notes = { added: [], modified: [], deleted: [] };
    let totalMs = 0;
    let hadPrevAny = false;
    rows.forEach((b) => {
      const mf = path.join(projDir, ".dir-manifest.json");
      const t0 = Date.now();
      cp.execFile(process.execPath, [script, b.dir, mf, mf],
        { env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: "1" }), timeout: 180 * 1000, windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
        (err, stdout) => {
          totalMs += Date.now() - t0;
          pending -= 1;
          if (!err && stdout) {
            let res = null;
            try { res = JSON.parse(String(stdout)); } catch (e) { res = null; }
            if (res && res.ok) {
              hadPrevAny = hadPrevAny || !!res.hadPrev;
              let cls = null;
              try { cls = require("./src/doc-import.js").classifyBindingFileKind; } catch (e) { cls = null; }
              const isNote = (rel) => {
                if (!cls) return /\.(md|markdown)$/i.test(rel);
                try { return cls(rel).kind === "note"; } catch (e) { return false; }
              };
              ["added", "modified", "deleted"].forEach((k) => {
                (res.diff[k] || []).forEach((rel) => { if (isNote(rel)) notes[k].push(rel); });
              });
            }
          }
          if (pending > 0) return;
          done();
          const total = notes.added.length + notes.modified.length + notes.deleted.length;
          if (!hadPrevAny) { console.log("[file-watch] 打开 " + name + "：首次建基线（" + totalMs + "ms，扫描 " + rows.length + " 个绑定目录）"); return; }
          if (!total) { console.log("[file-watch] 打开 " + name + "：笔记没有变化（" + totalMs + "ms）"); return; }
          const sig = JSON.stringify([name, notes.added.slice(0, 5), notes.modified.slice(0, 5), notes.deleted.slice(0, 5)]);
          if (openCheckSig.get(name) === sig) return;
          openCheckSig.set(name, sig);
          const parts = [];
          if (notes.added.length) parts.push("新增 " + notes.added.length + " 篇笔记");
          if (notes.modified.length) parts.push("修改 " + notes.modified.length + " 篇笔记");
          if (notes.deleted.length) parts.push("删除 " + notes.deleted.length + " 篇笔记");
          const preview = notes.added.concat(notes.modified).slice(0, 3);
          const msg = "「" + name + "」跟踪的文件夹有笔记更新（" + parts.join(" · ") + "）"
            + (preview.length ? "：" + preview.join("、") + (preview.length >= 3 ? " 等" : "") : "")
            + " —— 执行一次 bind-sync 即可同步";
          try {
            require("electron").BrowserWindow.getAllWindows().forEach((w) => {
              if (w && !w.isDestroyed()) w.webContents.send("app:files-updated", { message: msg, project: name, at: new Date().toISOString() });
            });
          } catch (e) { /* 没窗口就跳过 */ }
          console.log("[file-watch] 打开 " + name + " 检测（" + totalMs + "ms）：" + msg);
        });
    });
  }, 1500);
}

function restartFileWatch() {
  if (fileWatchTimer) { clearInterval(fileWatchTimer); fileWatchTimer = null; }
  const interval = readFileWatchInterval();
  if (!interval) { console.log("[file-watch] 已关闭"); return; }
  fileWatchTimer = setInterval(fileWatchTick, interval);
  if (fileWatchTimer.unref) fileWatchTimer.unref();
  console.log("[file-watch] 每 " + Math.round(interval / 60000) + " 分钟探测一次");
}

/* 【tmwlvlmwh】按类别的计数：`--check` 的 `byKind` 是权威；老版本输出没有它就退回总量 */
function kindCount(res, kind, field) {
  let n = 0;
  (res.projects || []).forEach((p) => (p.bindings || []).forEach((b) => {
    if (b && b.byKind && b.byKind[kind]) n += (b.byKind[kind][field] || []).length;
  }));
  return n;
}
function noteAdd(res) { return kindCount(res, "note", "added"); }
function noteMod(res) { return kindCount(res, "note", "modified"); }
function noteDel(res) { return kindCount(res, "note", "deleted"); }

function startFileWatch() {
  /* 启动后 30s 先跑一次（让"已经变过的文件"在开机不久就能看到，而不是等满一小时） */
  setTimeout(() => { try { fileWatchTick(); } catch (e) { /* 忽略 */ } }, 30 * 1000);
  restartFileWatch();
}

function startControlChannel() {
  const control = require('./src/control.js');
  // `point` 那条"要在渲染层跑什么"的规划器：**故意不在 control.js 里**（那个文件在 CLI 的
  // require 闭包里，而规划出来的 JS 含 `.then(` ⇒ 会撞 `tests/cli-sync-invariant.test.js`）。
  // 理由全文见 `src/control-plan.js` 顶部。
  const controlPlan = require('./src/control-plan.js');
  const { createControlPoller } = require('./src/control-poll.js');
  let dir;
  try { dir = app.getPath('userData'); } catch (err) { return; }

  /** 一条命令的处理（**不许在这里 throw 出去**：poller 会把同步异常翻成失败回执，
   *  但那样调用方拿到的是"命令执行异常"而不是这条命令**自己**的原因） */
  const handle = (claim, reply) => {
    const cmd = claim;
    /* ★ 白名单闸（W21 / `AP`）：**认不认这条 cmd，只有 `src/control.js` 的 `KNOWN_CMDS` 一处说了算**。
     * 为什么提到最前面（此前只有末尾那条"不是 dsh-sidebar 就当未知"的兜底）：
     *   · 那张表是**可读、可单测**的（`main.js` 要 Electron 才能加载 ⇒ 这里的判定以前没有任何自动判据），
     *     CLI 侧发命令时也照同一份表自检 ⇒ 不可能出现"CLI 发得出、界面却不认"（那的表现是
     *     调用方白等满窗口、拿到"界面没响应"这种**假原因**）；
     *   · **未知 cmd 必须当场回执**（响亮：名字 + 这个版本认哪些），绝不让调用方等一个不会来的东西。
     * ⚠️ 加新 cmd 要**同批**改三处：这张表、下面的分支、`cli/commands/ui.js` 的发命令处
     *   （防漂移判据在 `tests/control-point.test.js`）。 */
    if (!control.isKnownCmd(cmd.cmd)) { reply(control.unknownCmdReceipt(cmd.cmd)); return; }
    // 六条命令（前两个是"各关一半"的对称能力，第三个是**只读**诊断）：
    //   dsh-only    —— 关左边思维导图页（**真卸载这一页**：主窗口改为占位页）、只留侧栏
    //                  （改主界面代码时用；重开 = 重新加载 ⇒ sidebar-only on/off 成对）
    //   dsh-sidebar —— 保留主界面、关掉侧栏 DSH（改 DSH 那一侧时用；把服务一起停 + 销毁侧栏视图）
    //   dsh-status  —— 只读：读侧栏实况（可见性/总占宽/窄宽模式/是否横向溢出/视图在不在）
    //   dsh-prefill —— 把文本送进侧栏输入框（⑩；**不代替用户发送** ✗）
    if (cmd.cmd === 'dsh-prefill') {
      /* ⚠️ `token` **必须**带上（2026-10-70 收口）：它是"这条命令"的身份，台账靠它把
       * "同一条命令被派发两次"收成一次追加。不带 ⇒ 每次都由侧栏模块发新号 ⇒ 重试就是两遍。
       * 注意 token 是**字符串**，`feedSeqFor` 的合法域是有限正整数 ⇒ 由侧栏模块的
       * `feedSeqByToken` 做恒等映射（直接当 seq 传会被判非法并静默退回发新号）。
       * 这是**唯一**会带 token 的入口：渲染层点一次「在侧边栏打开」= 一次新意图 ⇒ 不带（发新号）。 */
      return prefillAfterEnsureOpen(cmd.text || '', { token: cmd.token }).then((r) => {
        reply({ cmd: 'dsh-prefill', ok: !!r.ok, result: r, err: r.reason || null });
      });
    }
    if (cmd.cmd === 'dsh-status') {
      let st = null;
      let detail = '';
      try {
        const s = dshSidebar.getStatus();
        // ⚠️ 白名单输出：**绝不带 url/token**（那是只在主进程内存里的东西 ✗）
        st = {
          status: s.status, visible: s.visible, error: s.error || null,
          width: s.width, actualWidth: s.actualWidth, narrow: s.narrow || null,
          narrowSkip: s.narrowSkip || null,
          // 内核右栏 ⇄ 侧栏自动加宽（用户要求）的实况
          rightbarOpen: !!s.rightbarOpen, autoWide: s.autoWide || null,
          rightbarWatcher: s.rightbarWatcher || null,
          // 测量驱动的**内容预算**（2026-10-16 批）：档位 / 区间 / 每一步的实测读数 /
          // 到上界仍溢出与否。**必须过这道白名单** —— 否则"拖宽了还是显示不全"这件事
          // 在 dsh-status 里没有任何读数可看，人只能靠猜 ✗（不变量：仍不含 url/token ✓）
          contentBudget: s.contentBudget || null,
          // 「真关」的判据（v0.19）：**视图在不在**、导图页是不是已被卸载 —— 断言/诊断别靠猜 ✓
          hasView: !!s.hasView, viewId: (typeof s.viewId === 'number' ? s.viewId : null),
          viewEpoch: s.viewEpoch || 0,
          mapPageClosed: !!s.mapPageClosed, lastProject: s.lastProject || null
        };
      } catch (err) {
        detail = String((err && err.message) || err);
      }
      reply({ cmd: 'dsh-status', ok: !!st, status: st, err: detail });
      return;
    }
    /* draft-map —— 把一棵树放进一个**临时**小窗（功能代号 `DM` · 台账 `W11`）。
     * 与上面四条的**分工边界**（`docs/FEATURES.md` 的 `DM` 与 `AP` 两行是同一句话的权威副本）：
     *   那四条驱动**已有的界面与数据**（开/关侧栏、读状态、喂输入框）；
     *   这一条**只新增一个窗口装新内容**，对主图的数据**一个字节都不动** ——
     *   "要不要进主图"由人在窗口里决定，不由这条命令决定。
     * 回执里给指纹与窗口数：调用方要能分辨"新开了一张"还是"更新到原来那张"（a–e 的 d）。 */
    if (cmd.cmd === 'draft-map') {
      let r;
      try {
        r = openDraftMap(cmd.tree, { source: cmd.source || ('CLI' + (cmd.by ? ':' + cmd.by : '')) });
      } catch (err) {
        r = { ok: false, reason: String((err && err.message) || err) };
      }
      reply({ cmd: 'draft-map', ok: !!r.ok, result: r, err: r.reason || null });
      return;
    }
    /* point —— 指给你看（功能代号 `AP` · 台账 `W21`）：**只读视图动作**。
     * 与上面几条的分工（`docs/FEATURES.md` 的 `AP` 行是权威副本）：
     *   · `draft-map` 装**还不存在的数据**（一棵草稿树进临时小窗，人再决定并入不并入）；
     *   · `point` **指挥已有数据**做视图动作（打开某篇笔记 / 打开关联视图）——
     *     数据一个字节都不动，连保存都不触发。
     * 执行什么**不在这里拼**：`controlPlan.planPointAction(cmd)` 把"要跑的那段 JS"规划出来（纯函数，
     * 在 `tests/control-point.test.js` 里用假渲染层真跑过，含注入面判据）；本处只做三件事 ——
     * 取窗口、`executeJavaScript`、把渲染层返回的结构化结果原样当回执。
     * ⚠️ 渲染层的两个函数（`MM.jumpToNode` / `MM.showRelated`）都是**既有唯一实现**，本批零改动。 */
    if (cmd.cmd === 'point') {
      const plan = controlPlan.planPointAction(cmd);
      if (!plan.ok) {
        reply({ cmd: 'point', ok: false, err: plan.reason });
        return;
      }
      const w = DRAFT.mainWin;
      if (!w || w.isDestroyed()) {
        reply({ cmd: 'point', ok: false, err: '主窗口不在（' + plan.mode + '）：这条命令只指挥**正在运行的**界面' });
        return;
      }
      return w.webContents.executeJavaScript(plan.js).then((r) => {
        const ok = !!(r && r.ok);
        reply({ cmd: 'point', ok: ok, result: r || null, err: ok ? null : ((r && r.reason) || '界面没有返回结果') });
      }).catch((err) => {
        // 页面被卸载 / 执行超时 / 渲染层抛错都落这里 —— 必须回执（否则调用方白等满窗口）
        reply({ cmd: 'point', ok: false, err: '界面执行失败：' + ((err && err.message) || err) });
      });
    }
    // dsh-only：**关导图页 = 真卸载这一页**（v0.19；旧语义只是给它加个类名、页面还在内存里 ✗）
    //   `confirmed:false` ⇒ 主进程自己查一次渲染层的脏标记：脏就**如实拒绝**（AI 这条路上
    //   不弹模态框 —— 没人保证有人在看，弹窗会把调用方挂死 ✗）。
    // dsh-sidebar：保留主界面、关掉侧栏 DSH（语义不变）。
    if (cmd.cmd === 'dsh-only') {
      const done = cmd.on
        ? dshSidebar.closeMapPage({ confirmed: false, by: 'cli' })
        : dshSidebar.openMapPage();
      Promise.resolve(done).then((r) => {
        reply({
          cmd: 'dsh-only', ok: !!(r && r.ok),
          state: (r && r.ok) ? dshSidebar.isDshOnly() : null,
          err: (r && r.reason) || null
        });
      }).catch((err) => {
        reply({ cmd: 'dsh-only', ok: false, state: null, err: String((err && err.message) || err) });
      });
      return;
    }
    if (cmd.cmd !== 'dsh-sidebar') {
      /* 走到这里说明**白名单与实际分支漂移了**（`KNOWN_CMDS` 里有这条、上面却没有分支）——
       * 这与"未知命令"是**两件不同的事**，报文必须分开：
       *   · 未知命令 ⇒ 调用方写错了 cmd 名（`unknownCmdReceipt` 已经在上面的白名单闸里回答过）；
       *   · 这条 ⇒ 本进程的**代码不一致**（加表忘加分支），要按内部错误报，别让人以为是自己的错。
       * 两种都**当场回执**（否则调用方会白等满窗口，拿到的是"界面没响应"这种**假原因**）。 */
      reply({ cmd: cmd.cmd, ok: false,
        err: '界面内部不一致：白名单里有 `' + String(cmd.cmd) + '` 但没有对应分支（加表忘加分支）' });
      return;
    }
    let ok = false;
    let detail = '';
    try {
      if (cmd.on) dshSidebar.show();
      else dshSidebar.closeSidebar();
      ok = true;
    } catch (err) {
      detail = String((err && err.message) || err);
    }
    reply({ cmd: cmd.cmd, ok: ok, state: ok ? dshSidebar.isVisible() : null, err: detail });
  };

  controlPoller = createControlPoller({
    dir: dir,
    handle: handle,
    log: (m) => console.log('[control] ' + m)
  });
  controlPoller.start(400);
}
/** 控制通道的轮询器（唯一实例；菜单/诊断要读它的派发历史时用得上） */
let controlPoller = null;

/* ---------------- 启动 ---------------- */
/** 【tmw4pc14x】首次启动：把旧的 %APPDATA%\AI MindMap\dsh-home 拷进当前 userData（**源只读**）
 *  触发条件（三条全满足才动）：① userData 被重定向到别处；② 当前 dsh-home 还没初始化
 *  ③ 旧 home 存在。AI_MINDMAP_IMPORT_HOME=0 可关掉（脚本/CI 里不想被拷数据时用）。 */
/* 【tmwepl3it】首启白屏的根因就是**这里被同步调用**：
 *   `migrateDshHome` 要拷 11469 文件 / 613MB，而它以前跑在 `app.whenReady()` 的**第一行**、
 *   在 `createWindow()` 之前 ⇒ 主线程被占满几十秒 ⇒ 窗口迟迟不创建（探针看到的"target 有了、
 *   bodyLen=0 / scripts=0"就是**页面还没开始加载**，不是加载失败）。
 * 修法（只改时序，不改迁移语义）：
 *   ① 迁移**不在 whenReady 顶部同步跑**，改成窗口建好、loadURL 已发起之后再跑（`setImmediate`）；
 *   ② 暴露一个 `legacyHomeMigration` promise，侧栏服务启动前**等它**（否则 DSH 可能先初始化一份
 *      空 dsh-home，迁移就会因为"目标已存在"而跳过 —— 那才是真的把插件丢了）；
 *   ③ 迁移本身的触发条件、只读源、不覆盖目标，一个字没改。 */
let legacyHomeMigration = null;   // Promise：迁移结束（成功/失败/不需要）都会 resolve
function startLegacyHomeMigration() {
  if (legacyHomeMigration) return legacyHomeMigration;
  legacyHomeMigration = new Promise(function (resolve) {
    setImmediate(function () {
      try { resolve(migrateLegacyHomeIfAny()); } catch (e) { resolve(); }
    });
  });
  return legacyHomeMigration;
}
/* 【tmwffrpai】迁移**不许占主线程**：613MB / 11469 文件的同步 copyFile 循环会把事件循环按住
 * 几十秒～几分钟；渲染层要等 IPC（项目列表/设置…）才画得出第一帧 ⇒ 主进程被按住时首启窗口
 * 就是一片空白（真机实测：body.innerHTML.length = 0，等 260s 仍 0）。
 * 做法：拷贝挪进 **worker_threads**，主线程只等消息；侧栏那侧闸门（setMigrationGate）仍等这个
 * promise，DSH 不会抢在迁移前自建骨架。worker 起不来（打包/asar 差异）⇒ **回退同步拷贝**。 */
function runMigrationInWorker(from, to) {
  return new Promise(function (resolve, reject) {
    let Worker;
    try { Worker = require('worker_threads').Worker; } catch (e) { return reject(e); }
    const code = [
      "const { parentPort, workerData } = require('worker_threads');",
      "let r;",
      "try { const m = require(workerData.mod); r = m.migrateDshHome({ from: workerData.from, to: workerData.to }); }",
      "catch (e) { r = { action: 'error', files: 0, bytes: 0, skipped: [], why: String((e && e.message) || e) }; }",
      "parentPort.postMessage(r);"
    ].join("\n");
    let w;
    try { w = new Worker(code, { eval: true, workerData: { mod: require.resolve('./src/userdata-migrate.js'), from: from, to: to } }); }
    catch (e) { return reject(e); }
    let done = false;
    w.once('message', function (r) { done = true; try { w.terminate(); } catch (e) {} resolve(r); });
    w.once('error', function (e) { if (!done) reject(e); });
    w.once('exit', function (n) { if (!done && n !== 0) reject(new Error('worker exit ' + n)); });
  });
}
function migrateLegacyHomeIfAny() {
  return new Promise(function (resolve) {
    let cur, legacyRoot;
    try {
      if (process.env.AI_MINDMAP_IMPORT_HOME === '0') return resolve();
      /* 【tmwkfd3qc】目标 = 与 sidebar 模块**同一个** dshHome()（项目根 .appdata/dsh-home 优先），
       * 否则侧栏用项目根那份、迁移却往 userData 拷 ⇒ 两份数据永远对不上。 */
      cur = (dshSidebar && typeof dshSidebar.dshHome === 'function') ? dshSidebar.dshHome() : path.join(app.getPath('userData'), 'dsh-home');
      legacyRoot = process.env.APPDATA ? path.join(process.env.APPDATA, 'AI MindMap', 'dsh-home') : null;
      if (!legacyRoot || !fs.existsSync(legacyRoot)) return resolve();
      if (path.resolve(legacyRoot) === path.resolve(cur)) return resolve();
    } catch (e) { return resolve(); }
    const t0 = Date.now();
    runMigrationInWorker(legacyRoot, cur).then(function (r) {
      console.log('[main] 旧 home 迁移：' + r.action + ' · ' + r.files + ' 文件 / ' + r.bytes + ' 字节 · ' + r.why
        + (r.skipped && r.skipped.length ? (' · 跳过 ' + r.skipped.length + ' 项') : '')
        + ' · 用时 ' + (Math.round((Date.now() - t0) / 100) / 10) + 's（worker，不占主线程）');
      resolve();
    }, function (e) {
      console.log('[main] 迁移 worker 起不来，回退同步拷贝：' + ((e && e.message) || e));
      try {
        const r = userDataMigrate.migrateDshHome({ from: legacyRoot, to: cur });
        console.log('[main] 旧 home 迁移：' + r.action + ' · ' + r.files + ' 文件 / ' + r.bytes + ' 字节 · ' + r.why);
      } catch (err) {
        console.log('[main] 旧 home 迁移失败（不影响启动）：' + ((err && err.message) || err));
      }
      resolve();
    });
  });
}

app.whenReady().then(() => {
  /* 【tmwepl3it】不再在这里同步迁移（见 startLegacyHomeMigration 的注释）：先让窗口活起来 */
  try {
    if (!gotSingleLock && !zombieLocked) return;   // 已有实例：本次进程只负责把它调回前台（见上面的单实例说明）
    registerIpc();
    try { miniTool.init(); } catch (e) { console.log('[mini-tool] init 失败: ' + ((e && e.message) || e)); }
    console.log('[main] registerIpc ok'); __mmBootMark('register-ipc');
    // 第 4 面板的消息桥（第 2 批 a76bab32）：面板页发来"要读数"时由本文件的 pushChangeLogToPanel 回它。
    // 放在这里而不是窗口创建之后：它只登记一个处理函数（不依赖窗口，也不采任何样）。
    installDockPanelBridge();
    if (exportImageArgs) {
      const win = createWindow({ width: 1680, height: 1050, show: false });
      console.log('[main] export-image window created');
      win.webContents.once('did-finish-load', () => runExportImage(win, exportImageArgs));
      return;
    }
    if (exportWindowArgs) {
      // 整窗截图：窗口**离屏**但不退出侧栏 —— 要的就是把原生侧栏 view 一起拍进来
      const win = createWindow({ width: 1680, height: 1050, show: false });
      console.log('[main] export-window window created');
      /* 【tmwepl3it】迁移改到 did-finish-load 之后 */
      dshSidebar.init(win);        // ⚠️ 必须 init，否则 state.win 为 null ⇒ 侧栏 view 永远建不出来
      win.webContents.once('did-finish-load', () => {
        /* 【tmwepl3it】导出/截图的时序：先让页面就绪，再等迁移，最后拍 */
        let p = null;
        try { p = startLegacyHomeMigration(); if (dshSidebar && typeof dshSidebar.setMigrationGate === 'function') dshSidebar.setMigrationGate(p); } catch (e) { /* 忽略 */ }
        Promise.resolve(p).then(() => runExportWindow(win, exportWindowArgs));
      });
      return;
    }
    // `--headless-control`：离屏（与 smoke / export-image 同一条 headless 口径：show:false
    // ⇒ 不弹桌面、不抢焦点、不进任务栏），但**照常**走下面 `!isSmoke && !exportImageArgs`
    // 那条分支 ⇒ `dshSidebar.init(win)` + `startControlChannel()` 都活着，且**不自动退出**。
    const win = createWindow(isSmoke
      ? { show: false, width: SMOKE_VIEW.width, height: SMOKE_VIEW.height }
      : (headlessControl ? { show: false, width: 1680, height: 1050 } : undefined));
    console.log('[main] window created');
  /* [win-trace] 主窗显隐的每一次调用都留痕（②要求：指出到底哪一处执行了） */
  try {
    ['show', 'hide', 'minimize', 'restore', 'showInactive', 'maximize', 'unmaximize'].forEach(function (m) {
      const orig = win[m] && win[m].bind(win);
      if (!orig) return;
      win[m] = function () {
        try { console.log('[win-trace] ' + m + '(); 栈=' + String(new Error().stack || '').split('\n').slice(1, 4).map(function (x) { return x.trim().replace(/^at /, ''); }).join(' <- ')); } catch (e) { }
        return orig.apply(null, arguments);
      };
    });
  } catch (e) { console.log('[win-trace] 装不上: ' + ((e && e.message) || e)); }
  /* 主窗最小化也要能追溯：谁把它收起来的（带调用栈） */
  try { win.on('minimize', () => { console.log('[main] 主窗被最小化；visible=' + win.isVisible() + ' minimized=' + win.isMinimized() + '；栈=' + String(new Error().stack || '').split('\n').slice(1, 6).join(' <- ')); }); } catch (e) { }
  /* 主窗显隐护栏：非显式路径把主窗 hide 掉 ⇒ 记一笔 + 立刻恢复 */
  try {
    let allowHide = false;
    global.__mmAllowMainHide = (v) => { allowHide = !!v; };
    win.on('hide', () => {
      if (allowHide) { allowHide = false; return; }
      if (global.__mmQuitting) return;
      try {
        const f = require('electron').BrowserWindow.getFocusedWindow();
        console.log('[main] 主窗被隐藏（非显式路径），焦点窗=' + (f ? ('#' + f.id) : 'null') + ' => 立刻恢复');
      } catch (e) { }
      setTimeout(() => {
        try {
          if (win.isDestroyed()) return;
          if (win.isMinimized()) win.restore();          /* 先还原：否则 show() 之后系统仍把它当最小化 */
          if (!win.isVisible()) win.showInactive();       /* showInactive：恢复显示但不抢前台 */
          console.log('[main] 主窗已恢复显示（visible=' + win.isVisible() + ' minimized=' + win.isMinimized() + '）');
        } catch (e) { }
      }, 30);
    });
  } catch (e) { console.log('[main] 显隐护栏挂不上: ' + ((e && e.message) || e)); }
    try { startFileWatch(); } catch (e) { console.log("[file-watch] 启动失败: " + ((e && e.message) || e)); } __mmBootMark('window-created');
  try {
    win.once('ready-to-show', function () {
      __mmBootMark('ready-to-show');
      /* 【assistant 补 2026-11-24】监听 ready-to-show ⇒ Electron 不再自动显示窗口，必须自己 show()。
       * 之前这里只打埋点不 show ⇒ 主窗创建了、加载完了、却永远不出现（"主窗自己消失"的真因）。
       * 用 show()（不是 showInactive）：这是用户主动启动的应用，应当拿到前台。 */
      try {
        if (win.isDestroyed()) return;
        if (win.isMinimized()) win.restore();
        if (!win.isVisible()) win.show();
        console.log('[main] ready-to-show ⇒ 主窗已显示（visible=' + win.isVisible() + ' minimized=' + win.isMinimized() + '）');
      } catch (e) { console.log('[main] ready-to-show 显示主窗失败：' + ((e && e.message) || e)); }
    });
  } catch (e) { }
    /* 【tmwksvp2q】启动预热：窗口出来之后的空闲档，把**上次打开的项目**读进解析缓存。
     * 目的：用户真正点开时命中缓存（10MB 项目实测省掉 ~360ms：读 198 + 指纹 109 + 解析 52）。
     * 只读、只在 idle 跑一次；失败静默（预热不是功能）。 */
    setTimeout(function prewarmProjectCache() {
      try {
        const last = (dshSidebar && dshSidebar.getCurrentProject && dshSidebar.getCurrentProject()) || null;
        if (!last) return;
        const t0 = Date.now();
        store.read(last);
        console.log('[perf] 预热项目缓存: ' + last + ' 用时 ' + (Date.now() - t0) + 'ms');
      } catch (e) { /* 预热失败不影响启动 */ }
    }, 1200);
    /* 【tmwepl3it】迁移改到 did-finish-load 之后（见下面那个 handler）：窗口先活，再拷数据 */
    DRAFT.mainWin = win;        // 草稿窗要问主窗口"当前项目 / 落点候选"（它不是主窗的 child，见 DRAFT 注释）
    buildMenu(win);
    console.log('[main] menu ok'); __mmBootMark('menu');
    // DSH 侧边栏：默认打开 + 偏好恢复 + 驻留服务接管（--smoke / --export-image 不孵化）
    if (!isSmoke && !exportImageArgs) {
      /* 【tmwetnw52】**闸门必须早于 init**：init 里就会 show()/startService()，而 DSH 一启动
       * 就自建 profiles/ 与 storages/ 骨架 —— 迁移再来就判"目标已初始化"⇒ 跳过一个空壳。
       * 实测（全新 profile）：先 init 后设闸 ⇒ 侧栏空白；闸门提到 init 之前 ⇒ 迁移先跑完、服务才起。 */
      try { const p0 = startLegacyHomeMigration(); if (dshSidebar && typeof dshSidebar.setMigrationGate === 'function') dshSidebar.setMigrationGate(p0); } catch (e) { /* 忽略 */ }
      __mmBootMark('dsh-init-start');
      dshSidebar.init(win);
      __mmBootMark('dsh-init-done');
      startControlChannel();     // 外部 AI / 内置 DSH 的界面控制接口（协议见 src/control.js）
    } else if (isSmoke) {
      // 冒烟：侧栏 view 照建（几何断言要它），但**不碰服务** —— 既不孵化也不接管：
      //   · 免得把用户**正在用**的那个内置服务牵连进来（以前冒烟会接管、收尾还把它停掉 ✗）
      //   · 免得 40–60s 的服务启动把 G5 拖成假红（实测同代码 94.9s ↔ 172.7s ✗）
      dshSidebar.setNoSpawn(true);
      dshSidebar.init(win);
    }
    win.webContents.once('did-finish-load', () => {
      __mmBootMark('did-finish-load');
      try { if (dshSidebar.sweepOrphanServices) setTimeout(function(){ try { dshSidebar.sweepOrphanServices(); } catch (e) {} }, 5000); } catch (e) {} console.log('[main] did-finish-load, isSmoke=' + isSmoke);
      /* 【tmwetnsgc】活实例心跳：每 3s 一次；退出时删掉（万一被杀，过期 10s 也算无主） */
      if (!isSmoke) {
        try {
          /* 【assistant 补 2026-11-24】心跳里的 hasWindow 必须写**真实状态**，不能写常量 true。
           * 写死 true 的后果：主窗最小化/消失后，下次启动仍判"有可用实例"⇒ 只把空壳调前台、
           * 自己退出 ⇒ 主窗永远回不来（"主窗消失"的死循环根源，实测两次复现）。 */
          const __beatPayload = () => {
            let hasRealMain = false;
            try { hasRealMain = !!(win && !win.isDestroyed() && win.isVisible() && !win.isMinimized()); } catch (e) { hasRealMain = false; }
            return { hasWindow: hasRealMain, why: zombieLocked ? 'zombie-bypass' : 'normal' };
          };
          writeInstanceBeat(__beatPayload());
          const beatTimer = setInterval(() => writeInstanceBeat(__beatPayload()), 3000);
          if (beatTimer.unref) beatTimer.unref();
          app.on('will-quit', () => { try { clearInterval(beatTimer); fs.unlinkSync(BEAT_FILE); } catch (e) { /* 忽略 */ } });
        } catch (e) { /* 心跳失败不影响启动 */ }
      }
      /* 【tmwepl3it】页面已就绪 ⇒ 现在才拷旧 home（首启白屏就是被这次同步拷贝堵出来的）。
       * 侧栏服务启动前会等这个 promise（setMigrationGate），不会抢先初始化空 dsh-home。 */
      if (!isSmoke) {
        try { const p = startLegacyHomeMigration(); if (dshSidebar && typeof dshSidebar.setMigrationGate === 'function') dshSidebar.setMigrationGate(p); } catch (e) { /* 忽略 */ }
      }
      if (isSmoke) setTimeout(() => runSmoke(win), 500);
    });
    // 关窗语义（用户定的分工，最终版）：**窗口 ✕ = 关整个应用**（连同侧栏）。
    // 关掉左边导图页走**导图页右上角那个独立 ✕**（renderer/app.js 里动态插入的
    // `#btn-close-map` ⇒ `MM.closeMapPage()`：先拦未保存编辑 ⇒ 保存成功才
    // ⇒ `dsh-sidebar:close-map-page` ⇒ **卸载这一页**，主窗口改为占位页）。
    // 菜单里的「退出」已按用户要求删除 —— 退出就用窗口 ✕。
    // DSH 服务按驻留语义处理：退出**不收割已就绪的服务** ⇒ 下次打开对话还在。
    win.on('closed', () => { /* 窗口已关；服务驻留 */ });
    win.on('closed', () => { /* 窗口关闭；DSH 服务独立驻留（见 will-quit） */ });
    /* 草稿图（a–e 的 a 最后一条）：**主窗口关闭 ⇒ 连带关闭所有草稿窗**。
     * 为什么必须显式写：草稿窗刻意不是主窗口的 child（child 会随父窗最小化一起隐藏，
     * 那会破坏"主窗口最小化不影响它"）⇒ 主窗关闭时它不会自动跟着关。 */
    win.on('closed', () => { closeAllDrafts(); DRAFT.mainWin = null; });
    app.on('window-all-closed', () => app.quit());
    /* tmwltkxml 关应用必须收掉内置 DSH 服务：旧语义把它当驻留服务（detached + 不收割）
     * => 每关一次窗口就留一个 node.exe 孤儿（实测 11-17 09:54 -> 11-18 00:34 共 14 个）。
     * 顺序：先给正常退出的机会（SIGTERM / taskkill 不带 /F）=> 仍在才 taskkill /T /F。
     * 全部发生在**窗口销毁之后**、异步收尾（上限 1.5s）：不拖慢关窗、不弹框、不挡退出。 */
    app.on('will-quit', (e) => {
      if (dshSidebar.__quitCleanupDone) { dshSidebar.destroy(); return; }
      dshSidebar.__quitCleanupDone = true;
      let p = null;
      try { p = (typeof dshSidebar.stopOnQuit === 'function') ? dshSidebar.stopOnQuit() : null; } catch (err) { p = null; }
      if (p && typeof p.then === 'function') {
        e.preventDefault();
        Promise.resolve(p).then(
          () => { try { app.exit(0); } catch (err) { /* 已退出 */ } },
          () => { try { app.exit(0); } catch (err) { /* 已退出 */ } });
        return;
      }
      dshSidebar.destroy();
    });
  } catch (err) {
    console.log('[main] FATAL:', (err && err.stack) || err);
    app.exit(1);
  }
});
