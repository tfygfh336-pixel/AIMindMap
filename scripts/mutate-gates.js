#!/usr/bin/env node
/* ============================================================
 * scripts/mutate-gates.js — 门禁变异体检（最小版）
 * ------------------------------------------------------------
 * 存在理由（来源：`.review/20261013-全网借鉴日报/日报.md` 第 10 条）：
 *   那篇的实测读数是"175 个变异体 78 个漏过"、"删掉四个字就能绕过全部检查"。
 *   也就是说：**门禁到底会不会红**这件事，当时是**靠人手验一次**的，没变成常规动作。
 *   本工具把它变成常规动作：**把合法输入 / 实现变异成多个变体，逐个去撞门禁，看它拦不拦**。
 *   刻意不做那 175 个 —— 每个门禁挑几条**有代表性**的，宁少勿滥。
 *
 * 四条纪律（缺一条这次体检就不算数）：
 *   甲 **只在副本上做破坏**：真仓只读地复制进 %TEMP%，所有变异都落在副本里；真仓一个字节都不动，
 *      副本在 `finally` 里自清。⇒"做变异测试"与"改坏仓库"是两件事。
 *   乙 **红必须是"新红"**：每条变异体先跑一遍**未变异的副本**取基线；只有"期望的原因出现在
 *      变异体输出里、且**基线输出里没有**这个原因"才记"拦下"。镜像与真仓逐字节相同 ⇒ 基线的红
 *      只可能来自真仓自己的存量问题，那不是本工具的读数 ✗（否则会把"门禁本来就红"记成"我拦下了"）。
 *   丙 **不是恒真**：每个门禁都带①一条**无害对照**（只改注释/空白 ⇒ 读数必须逐字不变，否则记"假红"）
 *      与②一条**负对照**（把门禁**钝化**后再注入真违规 ⇒ 必须如实报"没拦下"）。
 *      一条只会喊"拦下了"的工具，与一条不会红的门禁一样没用 ✗。
 *   丁 **采不到 / 归不了因就说不知道**：读不出真值、或基线本来就红着同一个原因 ⇒ 记 **未测**，
 *      既不算拦下也不算漏过（静默跳过会把"没测"读成"通过"）。
 *
 * 判定清单见 `classify()` 的 ①…⑤ 标记（此处刻意不写死条数：写死了就会漂，
 * 而"条数声明"的权威副本是 `docs/RULES.md` §2 的门禁行）。
 *
 * 边界（诚实标注 —— 哪些**测不了**，别以为它包住一切）：
 *   · 在册门禁 = **GATES 里那几条**（2026-10-19 起：G9 `rules-consistency` ·
 *     S1 `dep-direction-check` · S2 `collateral-check` · G6+G7 `doc-facts --check` ·
 *     V1 `visibility-judge-check` · V2 `smoke-state-check` · G8 `docs-registry-check`）。
 *     ⚠️ **这里刻意不数"几个"**：写死过一次（那时写的是"这五个门禁"，而 S2 与 V2 早已在册）
 *     ⇒ 台账自述先于代码腐坏。现成读数看 `GATES.map(g => g.code)` 或运行时的
 *     "被判的门禁："那一行。
 *     其余（G1/G2/G3/G4/G5/S3）**未测**：它们要么要起 Electron、要么要跑全链，
 *     不在"最小版"里（也不该在一台正被别的流占着的机器上跑）。
 *   · 变体是**手工挑的**（每个门禁至少两条真变异 + 一份无害对照 + 一份负对照；条数见 `variants`，此处不写死），
 *     能回答"这几类破坏拦不拦"，**回答不了覆盖率**（"所有可能的破坏里拦住了百分之多少"）✗。
 *     G8 是唯一的例外：它的**每条判定逐条各造一条注入**（判定的权威清单由
 *     `node scripts/docs-registry-check.js --judgments` 现场取 —— 本文件不抄那份清单）。
 *     "门禁 × 有没有证明"的汇总表不在这里：住在
 *     `.review/20261016-T4-G8判别力/tools/coverage-table.js`（现算，欠账册与之一致性互校）。
 *   · 它测的是**门禁**（外加**一条产品级**，见下条），**不是产品整体行为**：产品行为仍靠 G3/G4/G5。
 *   · **产品级只有一条**（`F3` `pdf-thresholds`，2026-10-22 加）：改 `src/pdf-text.js` 的 4 个阈值 ⇒
 *     `tests/pdf-text.test.js` 的**行为断言**必须红。口径如实：它**只覆盖这一份单测 + 这 4 个阈值**，
 *     **不代表产品整体行为**，也不是"产品已经被变异测试过了"。
 *     它**不在门禁之列**（`code` 是功能号 `F3`，不是 `G*`/`S*`/`V*`），一次要跑 7 遍 vitest
 *     （基线 + 6 条变体，实测 ≈12–15 s）⇒ **故意不进 `npm test`**：`scripts/verify.js` 的 G3 那一步
 *     是整链预算最紧的一段（预算值以 `STEPS` 为准），塞进去就是给全链造一个新红源 ✗。
 *     单跑：`node scripts/mutate-gates.js --only=pdf-thresholds`。
 *   · 门禁若**不支持指向外部输入**，就只能测"能测的那一半"——每个门禁的 `seam` 字段写明
 *     本工具注在哪一层（输入文本 / 一份程序集 / 门禁实现），没测到的部分记"未测"。
 *   · 它**不改任何门禁的判定**：钝化只发生在副本里，真仓的门禁逐字节不变（`--json` 里带
 *     真仓每份门禁脚本的 sha256 前后对照，供复核）。
 *
 * 用法：
 *   node scripts/mutate-gates.js                  # 全量体检（只读真仓；临时件在 %TEMP% 里自清）
 *   node scripts/mutate-gates.js --json           # 只吐 JSON（给机器读 / 给测试读）
 *   node scripts/mutate-gates.js --only=dep-direction,rules-consistency
 *   node scripts/mutate-gates.js --strict         # 有漏过/静默 ⇒ exit 1（默认只报告）
 *   node scripts/mutate-gates.js --out=<file>     # 把 JSON 落盘（默认不落盘；仓库根不留东西）
 *   node scripts/mutate-gates.js --keep           # 保留副本目录（排查用；正常结束自清）
 *
 * 退出码（理由见 `exitCodeFor()`）：
 *   0 = 跑完并报出读数（**默认**：漏过是**读数**不是回归 —— 常年红的门禁下场是被关掉）
 *   1 = **有漏过**（只在 `--strict` 下才取这个码，留给"新门禁上线前必须零漏过"的场景）
 *   2 = 采不到真值 / 环境不齐（复制不出副本、门禁脚本不存在、某个门禁跑不起来）
 * ============================================================ */
'use strict';

const fs = require('fs');
const SG = require('./sync-guard.js');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '..');
const MIRROR_PREFIX = 'dsh-mutate-gates-';

/* ⚠️ 为什么下面这些"注入用的依赖边"要在**运行时拼串**，而不是写成字面量（首次跑就被抓到）：
 *   S1 门禁（`scripts/dep-direction-check.js`）的输入是"**剥注释、但保留字符串**的源码文本" ——
 *   保留字符串是它的必需（它要读 `require('…')` 里的路径字面量）；代价是：
 *   **本文件里任何一处 `require('…')` 字面量都会被它当成一条真的依赖边**。
 *   实测：写成字面量时 S1 在真仓报 2 条违规，两条都指向本文件（一条反向边 `→ renderer/`、
 *   一条图外边 `→ tools/`）⇒ 本工具第一次运行就把自己的基线搞红了（而且它如实把那两条判成
 *   "未测/归不了因"，没有记成"我拦下了" ✓）。⇒ 拼串让源码里不留任何可被当成依赖的形态。
 *   （注释里可以照写 `require('…')`：S1 会剥注释 —— 注释里的示例不是实现。） */
const REQ = 'requ' + 'ire';
const EDGE = {
  reverse: REQ + "('../renderer/app-core.js');",
  self: (rel) => REQ + "('./" + path.posix.basename(rel) + "');",
  outside: REQ + "('../tools/mut-probe.js');"
};

/** 副本内容 = 门禁真正会读的那些：显式清单（不复制 node_modules / vendor / build / backups /
 *  projects / .git / .review —— 门禁的扫描面都不含它们，而备份与构建产物是几百 MB 级的重物）。 */
const COPY_DIRS = ['cli', 'docs', 'renderer', 'scripts', 'src', 'tests'];
const COPY_ROOT_FILES = [
  '.gitignore', 'package.json', 'package-lock.json', 'README.md', 'SKILL.md', 'CHANGELOG.md',
  'main.js', 'main-dsh-sidebar.js', 'preload.js', 'electron-builder.yml', 'vitest.config.mjs'
];

/* ===============================================================
 * 副本（唯一允许写的地方）
 * =============================================================== */
function copyInto(src, dst, skip) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (skip && skip.has(e.name)) continue;
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyInto(s, d, null);
    else if (e.isFile()) SG.copyGuarded(s, d);
  }
}

function makeMirror() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), MIRROR_PREFIX));
  const root = path.join(home, 'repo');
  fs.mkdirSync(root, { recursive: true });
  for (const d of COPY_DIRS) {
    const abs = path.join(REPO, d);
    if (fs.existsSync(abs)) copyInto(abs, path.join(root, d), d === 'scripts' ? null : null);
  }
  for (const f of COPY_ROOT_FILES) {
    const abs = path.join(REPO, f);
    if (fs.existsSync(abs)) SG.copyGuarded(abs, path.join(root, f));
  }
  return { home, root };
}

/** 副本的可写视图：**写入前先存原始字节**，用完 `restore()` 逐字节还原（只还原被写过的文件）。
 *  这样"每条变异体都是从同一个未变异的副本出发"这件事**由构造保证**，不靠人记得撤销。
 *  ⚠️ **连 mtime 一起还原**（2026-10-16 实测补的口子）：G8 这类门禁会在输出里打印
 *  「最近 N 分钟内被改动的受管文件」这种**告知行**，而 `fs.writeFileSync` 会把 mtime 刷成"现在"
 *  ⇒ 上一条变体还原过的文件会**留在窗口里**，于是后面每条变体（含无害对照）的读数都多出一行差异
 *  ⇒ 无害对照被自己记成"假红"（实测：`docs/changelog` 那条对照就是这样红的）。
 *  "逐字节还原"本来就该连时间戳一起 —— 否则副本并不是"未变异的副本"。
 *  （写回 mtime 用 `fs.utimesSync`；`stat.mtime` 是亚毫秒精度，用 `Date` 回写会取整到毫秒级 ——
 *   这仍足以让"最近 10 分钟"窗口的判定不变。） */
function makeMirrorApi(root) {
  const saved = new Map();
  const savedDirs = new Set();
  const abs = (rel) => path.join(root, rel.split('/').join(path.sep));
  const save = (rel) => {
    if (saved.has(rel)) return;
    const p = abs(rel);
    if (!fs.existsSync(p)) { saved.set(rel, null); return; }
    const st = fs.statSync(p);
    saved.set(rel, { buf: fs.readFileSync(p), atime: st.atime, mtime: st.mtime });
  };
  const read = (rel) => fs.readFileSync(abs(rel), 'utf8');
  const write = (rel, text) => { save(rel); fs.writeFileSync(abs(rel), text, 'utf8'); };
  /** 造目录：G8 第 ⑨ 条（"工作目录必须声明死活"）的靶子就是一个**没有 README 的目录**。
   *  与 `write()` 同一口径 —— 造之前先记"它原来不存在"，`restore()` 里递归删掉。
   *  为什么不直接在变体里 `fs.mkdirSync`：那会把目录**留到后面每条变体**里（⑨ 的红会污染
   *  后面的无害对照 ⇒ 记成"假红"），于是"每条变体都从未变异的副本出发"不再是构造保证 ✗。 */
  const mkdir = (rel) => {
    const p = abs(rel);
    if (!fs.existsSync(p)) { fs.mkdirSync(p, { recursive: true }); savedDirs.add(p); }
    return rel;
  };
  const edit = (rel, fn) => {
    const before = read(rel);
    const after = fn(before);
    if (after === before) throw new Error('变异没有改变 ' + rel + '（靶点没找对：期望的片段不存在）');
    write(rel, after);
    return { rel, deltaBytes: after.length - before.length };
  };
  const append = (rel, text) => edit(rel, (s) => (s.endsWith('\n') ? s : s + '\n') + text + '\n');
  const restore = () => {
    for (const [rel, rec] of saved) {
      const p = abs(rel);
      if (rec === null) { fs.rmSync(p, { force: true }); continue; }
      fs.writeFileSync(p, rec.buf);
      try { fs.utimesSync(p, rec.atime, rec.mtime); } catch (e) { /* 时间戳还原失败不该吞掉还原本身 */ }
    }
    saved.clear();
    for (const p of savedDirs) fs.rmSync(p, { recursive: true, force: true });
    savedDirs.clear();
  };
  return { root, read, write, mkdir, edit, append, restore, savedFiles: () => [...saved.keys()] };
}

/* ===============================================================
 * 跑门禁（真子进程、真 exit code）
 * =============================================================== */
function runGate(mirrorRoot, cfg, env) {
  const t = Date.now();

  /* ---- 外挂 runner（产品级靶子专用）：`cfg.exec` 存在时跑**真仓**的那个程序 ---- *
   * 为什么需要它：产品级靶子要跑 `tests/pdf-text.test.js`，而那要用 vitest —— 副本里**没有
   * node_modules**，且 ESM 的**裸包名解析不认 `NODE_PATH`**（实测 `ERR_MODULE_NOT_FOUND`
   * ⇒ `gateEnv()` 里那条 NODE_PATH 对 ESM 无效）。⇒ 只能跑**真仓**那份 vitest
   * （`node <真仓>/node_modules/vitest/vitest.mjs …`；⚠️ 直接 spawn 那个 `.mjs` 在 Windows 上是 **EFTYPE**）；
   * `cwd` 仍钉在**副本**里 ⇒ 被测文件与变异都来自副本。
   * 机制与读数：`.review/20261022-r2F变异/probe-mirror.js`（副本里补一条 node_modules 联接 ⇒ 38/38 全绿）。
   * ⚠️ `args` 里的 `<mirror>` 由这里替换成副本根：结构化报告必须落在**副本**里 ——
   *   `--reporter=json` **不带** `--outputFile` 会落到 `<cwd>/.vitest/json/output.json`，
   *   而 cwd 若是真仓就是"真仓多一个陌生顶层目录"⇒ G8 判红（实测踩过）。
   * ⚠️ 默认通路（下面那段 `process.execPath + 副本脚本`）**一个字节都没动**：它是现有 7 条门禁的路径。 */
  const ex = cfg.exec || null;
  if (ex) {
    const args = ex.args.map((a) => String(a).split('<mirror>').join(mirrorRoot));
    const io = args.findIndex((a) => a.startsWith('--outputFile='));
    const outFile = io >= 0 ? args[io].slice('--outputFile='.length) : null;
    // 上一条变体的报告可能还在 ⇒ 先删：否则"这一条根本没写出报告"会读到**旧读数**（把红读成绿）。
    if (outFile) { try { fs.rmSync(outFile, { force: true }); } catch (e) { /* 删不掉下面会读不到 ⇒ 响亮 */ } }
    const r = spawnSync(ex.file, args, {
      cwd: mirrorRoot, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 300000
    });
    let raw = null;
    let readError = null;
    if (!outFile) readError = '`cfg.exec.args` 里没有 --outputFile=（拿不到结构化读数）';
    else {
      try { raw = JSON.parse(fs.readFileSync(outFile, 'utf8')); }
      catch (e) { readError = '读不到结构化报告 ' + outFile + '（' + ((e && e.message) || e) + '）'; }
    }
    const fingerprintOk = raw && typeof cfg.fingerprint === 'function';
    if (raw && !fingerprintOk) readError = '`cfg.exec` 有报告但本门禁没写 `fingerprint()` ⇒ 归不了因';
    const plain = String(r.stdout || '') + (r.stderr ? '\n' + r.stderr : '');
    const out = fingerprintOk
      ? cfg.fingerprint(raw, r.status)
      : 'EXIT ' + String(r.status) + '\nREPORT-MISSING ' + readError + '\n' + plain.slice(-4000);
    return {
      exit: r.status === null ? null : r.status,
      out, ms: Date.now() - t,
      spawnError: r.error ? String(r.error.message || r.error)
        : (fingerprintOk ? null : '采不到结构化读数（' + readError + '）')
    };
  }

  const r = spawnSync(process.execPath, [path.join(mirrorRoot, cfg.script)].concat(cfg.args || []), {
    cwd: mirrorRoot, env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 120000
  });
  const out = String(r.stdout || '') + (r.stderr ? '\n' + r.stderr : '');
  return {
    exit: r.status === null ? null : r.status,
    out, ms: Date.now() - t,
    spawnError: r.error ? String(r.error.message || r.error) : null
  };
}

function gateEnv(mirrorRoot, pins) {
  const env = Object.assign({}, process.env);
  // 副本里没有 node_modules ⇒ 裸包名（如 MCP SDK）要能解析到真仓的（只读依赖，不是被测对象）
  env.NODE_PATH = path.join(REPO, 'node_modules');
  // doc-facts 没有这个变量就会去跑一次 vitest（副本里没有 vitest ⇒ 采不到真值 ⇒ 假红）。
  // 钉住的值来自副本自己的 `docs/VERIFY.md` 声明（透明：JSON 里记下值与来源）。
  env.AI_MINDMAP_UNIT_TESTS = String(pins.unitTests);
  return env;
}

/** 真值钉子：副本 `docs/VERIFY.md` 里声明的用例数（读不出来就退回"测试文件数"）。 */
function unitTestsPin(mirrorRoot) {
  try {
    const md = fs.readFileSync(path.join(mirrorRoot, 'docs', 'VERIFY.md'), 'utf8');
    const m = /\|\s*单元测试\s*\|\s*(\d+)\s*用例\s*\/\s*(\d+)\s*文件/.exec(md);
    if (m) return { unitTests: Number(m[1]), source: 'docs/VERIFY.md 的声明值（' + m[1] + ' 用例 / ' + m[2] + ' 文件）' };
  } catch (e) { /* 落到下面 */ }
  const n = fs.existsSync(path.join(mirrorRoot, 'tests'))
    ? fs.readdirSync(path.join(mirrorRoot, 'tests')).filter((f) => /\.test\.js$/.test(f)).length : 1;
  return { unitTests: n, source: '读不到 VERIFY.md 的声明值，退回测试文件数 ' + n };
}

/* ===============================================================
 * 判定：期望 vs 实测（清单见 ①…⑤）
 * =============================================================== */
const VERDICT = {
  caught: '拦下', escaped: '漏过', asExpected: '符合预期',
  falseAlarm: '假红', untested: '未测', silent: '静默'
};

const normalize = (s) => String(s).replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trim();

function classify(variant, base, mut) {
  // ① 无害对照：期望"读数一个字都不变"
  if (variant.expect === 'unchanged') {
    return (normalize(base.out) === normalize(mut.out) && base.exit === mut.exit) ? 'asExpected' : 'falseAlarm';
  }
  const inBase = variant.reason.test(base.out);
  const inMut = variant.reason.test(mut.out);
  // ② 基线本来就红着这个原因 ⇒ **归不了因**（记未测；不许记成"我拦下了"）
  if (inBase) return 'untested';
  // ③ 负对照：门禁已被钝化，这条破坏**本就不该**被拦下 ⇒ 期望"没拦下"
  if (variant.expect === 'escape') return inMut ? 'falseAlarm' : 'asExpected';
  // ④ 真变异：期望"拦下"（原因出现 + 退出码非 0）
  if (!inMut) return 'escaped';
  // ⑤ 打印了违规却 exit 0 ⇒ 那是"静默"（门禁没判红），不是拦下
  return mut.exit === 0 ? 'silent' : 'caught';
}

/** 退出码语义（纯函数，便于单测）。理由：漏过是**读数**不是回归 —— 门禁本来就有盲区，
 *  把它做成默认红 ⇒ 这条命令会长期红 ⇒ 下场是被关掉（skill `B4` 的实测教训）。
 *  `--strict` 留给"新门禁上线前必须零漏过"。静默（打印了违规却 exit 0）与漏过同判：都是"该红没红"。 */
function exitCodeFor(report, opts) {
  if (report.envError) return 2;
  const s = report.summary || {};
  if ((opts && opts.strict) && ((s.escaped || 0) > 0 || (s.silent || 0) > 0)) return 1;
  return 0;
}

/* ===============================================================
 * S2 ⑥ 的夹具（笔记数据扫描根）—— **只读真仓，写在副本**
 * ---------------------------------------------------------------
 * 为什么不用真仓数据当靶子：`projects/comnet/` 是**使用态数据**，别的批会并发改写
 * ⇒ 拿它注入/复原必然假红（而且会让"注入"污染用户数据）。
 * 为什么夹具是**仓内的一个文件**（`tests/fixtures/note-residue/…`）而不是 `prepareMirror()` 现造：
 * 现造要在本文件里多一处裸写调用点 ⇒ S2 ⑤ 的「豁免面」会从 82 涨到 83、
 * 撞穿 `WRITE_OUTLET_SITE_CAP`（实测：加完之后真仓 S2 直接 red ✗）。改成仓内夹具后
 * **一个写调用点都不新增**，那条 cap 的"只减不增"也就没被稀释。
 * 夹具里刻意放了**全套合法例外**（`int *p;` / `a*b` / `*.js` / `<code>` 里的残留）
 * ⇒ 基线本身同时就是"不假红"的证明。
 * =============================================================== */
const S2_FIXTURE_REL = 'tests/fixtures/note-residue/fx-proj/fx-proj.json';
/** 改夹具里靶子节点的 detail（走 `M.edit` ⇒ 每条变体都从"未变异的副本"出发） */
function S2SetDetail(M, rel, html) {
  return M.edit(rel, (s) => {
    const o = JSON.parse(s);
    o.data.children[1].detail = html;
    return JSON.stringify(o, null, 2);
  });
}

/* ===============================================================
 * V2 的注入靶子（**全在副本里**，不新增写调用点、不需要夹具）
 * ---------------------------------------------------------------
 * 为什么不需要夹具：V2（`scripts/smoke-state-check.js`）读的是**冒烟域源码文本**
 * （`scripts/smoke/NN-*.js`），而副本里本来就有一份完整拷贝 ⇒ 直接改副本即可。
 * ⚠️ 反例（本工程已付过代价）：曾经在 `prepareMirror()` 里用裸 `fs` 现造夹具
 * ⇒ `mutate-gates.js` 多一个写调用点 ⇒ S2 ⑤ 的**豁免面** 82 → 83、撞穿
 * `WRITE_OUTLET_SITE_CAP` ⇒ 真仓 S2 当场 exit 1。本条目**一个写调用点都不新增**
 * （只借用既有的 `M.edit` / `M.append`）。
 * =============================================================== */
/** 收尾动作的**替身**：不含任何 `CLOSERS` 词（`mutProbeNoopCloser` 里没有 `close…` 形态）
 *  ⚠️ 刻意**不**写成 `closeDialogsX` 那种"原词 + 后缀" —— 门禁是**子串匹配**，
 *  `'closeDialogsX'.indexOf('closeDialogs') >= 0` ⇒ 变异等于没做（第一次就这么写，被自检抓住）。 */
const V2_NOOP_CLOSER = 'mutProbeNoopCloser';
/** "打开浮层但从不收尾"的注入段：形状照 `V1-3` 那条（append 一个合法的 `{ name, run }` 入口）。
 *  ⚠️ 这段文本里**不得**出现任何 `CLOSERS` 词，否则门禁会把它读成"已经收尾" ⇒ 漏过。 */
const V2_OPEN_PROBE = [
  '{',
  "  name: '变异注入探针：打开命令面板读一屏（这一段没有收尾）',",
  '  run: async (ctx) => {',
  "    const w = await ctx.exec('JSON.stringify(window.MMApp.openPalette()).length');",
  '    return { ok: Number(w) > 8 };',
  '  }',
  '}'
].join('\n');

/** 把该文件里**出现过的收尾动作全部**换成替身（⇒ 最后一个"打开且此后没关过"的动作无法收尾） */
function V2StripClosers(M, c) {
  if (!c.stripRel) throw new Error('副本里找不到"把收尾动作删掉就会漏"的冒烟域，这一条测不了');
  return M.edit(c.stripRel, (s) => {
    let out = s;
    c.stripTokens.forEach((t) => { out = out.split(t).join(V2_NOOP_CLOSER); });
    if (out === s) throw new Error('没有可替换的收尾动作，靶点没找对');
    const left = c.stripTokens.filter((t) => out.indexOf(t) >= 0);
    if (left.length) throw new Error('收尾动作还有残留（变异不彻底）：' + left.join('、'));
    return out;
  });
}

/** "豁免把判定短路掉"的注入段（变体 `V2-3`）：一段**打开却从不收尾**的断言 + **两行** `收尾-豁免:`。
 *  为什么这么造（2026-10-19 对账批 `G-20`）：门禁的豁免是**整份文件级**的 —— 一行 `收尾-豁免:`
 *  就让整个域闭嘴。所以"豁免能不能随手加"只能靠**条数上界**拦；这一段把它撞穿上界 ⇒ 必须红。
 *  ⚠️ 三条约束（写错就测不到）：① 两行都必须落在**行首注释**（门禁只认 `//` / ` * ` 行）；
 *  ② 文本里**不得**出现任何 `CLOSERS` 词（否则被判成"已经收尾"）；③ 只用既有的 `M.append`，
 *  不新增写调用点（S2 ⑤ 的「豁免面」cap 只减不增）。 */
const V2_EXEMPT_PROBE = [
  '// 收尾-豁免: 变异注入 A —— 这一段故意不收尾，用来证明"豁免条数超上界必红"',
  '// 收尾-豁免: 变异注入 B —— 同上，第二条只为撞穿门禁声明的上界',
  V2_OPEN_PROBE
].join('\n');


/* ===============================================================
 * F3 的注入器（**产品级**：改的是**产品源文件**，判据是**产品单测**）
 * ---------------------------------------------------------------
 * 与上面 7 条的区别（两者的失效方式不同，别混）：
 *   门禁级：改**门禁的输入** ⇒ 门禁必须红（红的是"这道检查还在不在"）；
 *   产品级：改**产品的阈值** ⇒ 产品的**行为断言**必须红（红的是"行为还对不对"）。
 * ⚠️ 本批最容易被做假的地方（照 `SPEC.md` §3.4 F-3 的自证要求）：往测试里加一条
 *   `expect(...CONSTANTS.MIN_TITLE_FACTOR).toBe(1.15)` 也能让它"变红"，但那只证明
 *   "那个数字就是那个数字"，**不证明"改阈值会让行为错"** ⇒ 下面四条真变异的 `reason`
 *   一律指向**行为断言的全名**（`FAIL: <fullName>`），且 `tests/mutate-gates.test.js`
 *   有一条结构断言专门禁掉"常量值断言"这个形态。
 * =============================================================== */
/** 产品靶子（改的就是它；同时进 `repoHashesBefore/After` ⇒ `repoUnchanged` 覆盖它）。 */
const PDF_SRC = 'src/pdf-text.js';
/** `tests/pdf-text.test.js` 一起进哈希面：变异体 `F3-neg` 会**同时**改它（`describe.skip`）。 */
const PDF_TEST = 'tests/pdf-text.test.js';
/** 本批的 4 个阈值。**只写名字，不写值** —— 值由 `discover()` 从副本源码现读（手抄就会漂）。 */
const PDF_THRESHOLDS = ['MIN_TITLE_FACTOR', 'PARA_FACTOR', 'EDGE_LINES', 'SIZE_GUARD_TOL'];

/** vitest 的 JSON 报告 → **不含耗时**的稳定文本（`classify()` 拿它做 reason 匹配与逐字比较）。
 *  ⚠️ 去掉耗时不是洁癖：无害对照的判据是"读数**逐字**不变"（`classify()` 的 ①），
 *    任何带 duration 的报告都会因为毫秒抖动让**每一条对照**都变成假红。
 *  ⚠️ 只收 `status === 'failed'`：写成 `status !== 'passed'` 会把 **skipped** 也算成失败 ——
 *    本批的负对照正是 `describe.skip` 那一组 ⇒ 那样写会把"没拦下"读成"拦下了"（实测踩过）。
 *  ⚠️ 计数取报告自己的 `numTotalTests` / `numPassedTests` / `numFailedTests`（对方是权威），
 *    只在字段缺失时才从 `assertionResults` 现数。 */
function vitestFingerprint(raw, exit) {
  const tests = ((raw && raw.testResults) || []).flatMap((f) => (f.assertionResults || []).map((a) => ({
    name: a.fullName || a.title || '(无名断言)', status: a.status
  })));
  const failed = tests.filter((t) => t.status === 'failed').map((t) => t.name).sort();
  const pick = (v, alt) => (typeof v === 'number' ? v : alt);
  const lines = [
    'EXIT ' + String(exit),
    'TOTAL ' + pick(raw && raw.numTotalTests, tests.length)
      + ' PASSED ' + pick(raw && raw.numPassedTests, tests.filter((t) => t.status === 'passed').length)
      + ' FAILED ' + pick(raw && raw.numFailedTests, failed.length)
  ];
  failed.forEach((n) => lines.push('FAIL: ' + n));
  return lines.join('\n');
}

/** 把副本里的一个阈值常量改成变异值。
 *  `from` 来自 `discover()`（从副本源码读出来的**字面量原文**，例如 `0.10`）——
 *  这样 `String(0.1) !== '0.10'` 这类格式化差异不会变成"靶点没找对"。
 *  找不到靶点 ⇒ 抛（上游记"未测"），**不静默跳过**（照 R1d：没做不能看不出没做）。 */
function mutateThreshold(M, c, name, to) {
  const from = c && c.values ? c.values[name] : null;
  if (!from) throw new Error('副本里没探到阈值 ' + name + '（discover 没找到靶点）');
  const oldText = 'const ' + name + ' = ' + from + ';';
  const newText = 'const ' + name + ' = ' + to + ';';
  return M.edit(PDF_SRC, (s) => {
    if (s.indexOf(oldText) < 0) throw new Error('靶点没找对：' + PDF_SRC + ' 里没有 `' + oldText + '`');
    return s.split(oldText).join(newText);
  });
}

/** 改副本里某份池子（功能池 / 工程台账）**第一条数据行**的某一格。
 *  为什么要这层：两份池子的列数与列序都会变，而变异体只想改"某一格"——
 *  直接按字符替换会把"改的是第几列"写死在每条变体里，加一列就全部错位（实测踩过）。
 *  靶点找不到 / 列数不够 ⇒ throw（不静默空转；变异体检宁可中止，也不报一条假读数）。 */
function editPoolRow(M, rel, rowRe, cellIndex, text) {
  return M.edit(rel, (s) => {
    const ls = s.split('\n');
    const i = ls.findIndex((l) => rowRe.test(l));
    if (i < 0) throw new Error(rel + ' 里找不到靶点数据行（' + rowRe + '），这一条测不了');
    const cells = ls[i].split('|');
    if (cells.length <= cellIndex + 1) {
      throw new Error(rel + ' 第 ' + (i + 1) + ' 行只有 ' + (cells.length - 2) + ' 列，取不到第 ' + cellIndex + ' 格，这一条测不了');
    }
    cells[cellIndex] = text;
    ls[i] = cells.join('|');
    return ls.join('\n');
  });
}

/* ===============================================================
 * 变体目录（四个门禁 · 手工挑）
 *   expect: 'caught'   真变异，期望拦下
 *           'unchanged' 无害对照，期望读数逐字不变
 *           'escape'    负对照（门禁已钝化），期望**没拦下**
 * =============================================================== */
const GATES = [
  /* ---------------------------- G9 ---------------------------- */
  {
    id: 'rules-consistency', code: 'G9', title: '规则文件自洽',
    script: 'scripts/rules-consistency.js', args: [],
    seam: '镜像 CLI 全链（真子进程 + 真 exit code）：输入 = 副本的 docs/RULES.md、各受管文档'
      + '与 docs/ROADMAP.md（判定 ⑨ 的靶子）；门禁自己的判定 ①…⑨ 全在同一进程里跑'
      + '（本工具不改它的判定，只改它的输入）',
    discover(M) {
      const rc = realModule('scripts/rules-consistency.js');
      const rel = rc.RULES;
      const lines = M.read(rel).split('\n');
      const claim = rc.parseCountClaims(lines)[0] || null;
      const rows = rc.findIdRows(lines);
      // 挑一条"被别的文档引用过"的铁律：删掉它的**定义**才会变成悬挂引用
      const referenced = new Set();
      rc.SCAN_DOCS.forEach((d) => {
        if (d === rel) return;
        let t = null;
        try { t = M.read(d); } catch (e) { return; }
        rc.collectReferences(t).forEach((_line, id) => referenced.add(id));
      });
      const refRow = rows.filter((r) => r.id[0] === 'R' && referenced.has(r.id)).pop() || null;
      const gateRows = rows.filter((r) => r.id[0] === 'G');
      // 判定 ⑨ 的靶子：ROADMAP「在飞」表里**当前放行**的某一行 + 该表「下一步」列的**实际列号**
      // （列号从门禁自己的解析器取，本文件不写死 —— 实测那张表加过「证据」列，列序变过）
      let ns = { col: -1, rows: [] };
      try {
        const sc = realModule('scripts/rules-consistency.js').scanNextStep(M.read(rc.NEXT_STEP_REL));
        ns = { col: sc.columnIndex, rows: sc.rows.filter((x) => x.verdict === 'pass') };
      } catch (e) { ns = { col: -1, rows: [] }; }
      return { rc, rel, claim, refRow, gateRows, ns };
    },
    variants: [
      {
        id: 'G9-1', kind: '改真值', expect: 'caught', reason: /\[条数不符\]/,
        name: '把 docs/RULES.md §3 声明的「共 N 条」+1（声明数与表格行数不一致）',
        apply(M, c) {
          if (!c.claim) throw new Error('RULES.md 里没有「共 N 条」声明，这一条测不了');
          const idx = c.claim.line - 1;
          return M.edit(c.rel, (s) => {
            const ls = s.split('\n');
            ls[idx] = ls[idx].replace(/共\s*\d+\s*条/, '共 ' + (c.claim.claimed + 1) + ' 条');
            return ls.join('\n');
          });
        }
      },
      {
        id: 'G9-2', kind: '注入违规', expect: 'caught', reason: /\[表格结构\]/,
        name: '在 §2 门禁表的两个 ID 行之间插一段引用块（markdown 表格一断即结束 ⇒ 后面的行掉出表格）',
        apply(M, c) {
          const row = c.gateRows[1] || c.gateRows[0];
          if (!row) throw new Error('§2 里找不到 ID 行，这一条测不了');
          return M.edit(c.rel, (s) => {
            const ls = s.split('\n');
            ls.splice(row.idx, 0, '', '> 变异注入：插进表格中间的旁注（真实事故形状：G6/G7/G8 曾这样掉出表格）');
            return ls.join('\n');
          });
        }
      },
      {
        id: 'G9-3', kind: '注入违规', expect: 'caught', reason: /\[悬挂引用\]/,
        name: '删掉一条**被别的文档引用过**的铁律定义行（引用不会跟着消失 ⇒ 悬挂引用）',
        apply(M, c) {
          if (!c.refRow) throw new Error('找不到"被引用过的铁律"，这一条测不了');
          return M.edit(c.rel, (s) => {
            const ls = s.split('\n');
            ls.splice(c.refRow.idx, 1);
            return ls.join('\n');
          });
        }
      },
      {
        id: 'G9-4', kind: '注入违规', expect: 'caught', reason: /\[下一步为空\/空话\]/, judgment: '⑨',
        name: '把 `docs/ROADMAP.md`「在飞」表里某一行的「下一步」改成**禁词**（看起来像动作、其实谁也不知道下一步做什么）'
          + ' —— 禁词从门禁自己的表里取，本文件不抄词表',
        apply(M, c) {
          const row = c.ns.rows[0];
          if (!row || c.ns.col < 0) throw new Error('ROADMAP「在飞」表里没有可用的数据行，这一条测不了');
          const word = c.rc.NEXT_STEP_BANNED[0];
          return M.edit(c.rc.NEXT_STEP_REL, (s) => {
            const ls = s.split('\n');
            const parts = ls[row.line - 1].split('|');    // `| a | b |` ⇒ ['', ' a ', ' b ', '']，格 k = parts[k+1]
            if (parts.length < c.ns.col + 3) throw new Error('这一行的列数比表头少，靶点没找对');
            parts[c.ns.col + 1] = ' ' + word + ' ';
            ls[row.line - 1] = parts.join('|');
            return ls.join('\n');
          });
        }
      },
      {
        id: 'G9-5', kind: '注入违规', expect: 'caught', reason: /\[下一步为空\/空话\]/, judgment: '⑨',
        name: '把 `docs/ROADMAP.md`「在飞」表里某一行的「下一步」**清空**（在飞的事没有"下一步"= 把回程票丢了）',
        apply(M, c) {
          const row = c.ns.rows[0];
          if (!row || c.ns.col < 0) throw new Error('ROADMAP「在飞」表里没有可用的数据行，这一条测不了');
          return M.edit(c.rc.NEXT_STEP_REL, (s) => {
            const ls = s.split('\n');
            const parts = ls[row.line - 1].split('|');
            if (parts.length < c.ns.col + 3) throw new Error('这一行的列数比表头少，靶点没找对');
            parts[c.ns.col + 1] = ' ';
            ls[row.line - 1] = parts.join('|');
            return ls.join('\n');
          });
        }
      },
      {
        id: 'G9-h', kind: '无害对照', expect: 'unchanged',
        name: '只在 RULES.md 末尾追加一行**不含数字与编号**的散文',
        apply: (M, c) => M.append(c.rel, '（变异对照：这一行不含任何数字与编号，门禁读数应与基线逐字相同）')
      },
      {
        id: 'G9-neg', kind: '负对照', expect: 'escape', reason: /\[条数不符\]/,
        name: '先把门禁**钝化**（副本里 analyze() 直接 return []）再注入 G9-1 的破坏 ⇒ 必须报"没拦下"',
        apply(M, c) {
          M.edit('scripts/rules-consistency.js', (s) => s.replace(
            'function analyze(rulesText, docTexts) {\n  const lines = String(rulesText || \'\').split(\'\\n\');',
            'function analyze(rulesText, docTexts) {\n  if (1) return [];   // 负对照：门禁被钝化\n'
            + '  const lines = String(rulesText || \'\').split(\'\\n\');'));
          const idx = c.claim.line - 1;
          return M.edit(c.rel, (s) => {
            const ls = s.split('\n');
            ls[idx] = ls[idx].replace(/共\s*\d+\s*条/, '共 ' + (c.claim.claimed + 1) + ' 条');
            return ls.join('\n');
          });
        }
      }
    ]
  },

  /* ---------------------------- S1 ---------------------------- */
  {
    id: 'dep-direction', code: 'S1', title: '单向依赖（依赖只许朝 rank 小的方向）',
    script: 'scripts/dep-direction-check.js', args: [],
    seam: '镜像 CLI 全链（真子进程 + 真 exit code）：输入 = 副本里的第一方源码文本'
      + '（src/ · renderer/ · cli/ · scripts/ · main*.js · preload.js）',
    discover(M) {
      const files = fs.readdirSync(path.join(M.root, 'src')).filter((f) => /\.js$/.test(f)).sort();
      return { target: 'src/' + files[0], srcFiles: files };
    },
    variants: [
      {
        id: 'S1-1', kind: '注入违规', expect: 'caught', reason: /\[S1-反向\]/,
        name: '在 src/ 的一个模块里加一条**反向** require（src rank 1 → renderer rank 4）',
        apply: (M, c) => M.append(c.target, EDGE.reverse)
      },
      {
        id: 'S1-2', kind: '注入违规', expect: 'caught', reason: /\[S1-环\]/,
        name: '让同一个模块 require 自己（同 rank 自环）',
        apply: (M, c) => M.append(c.target, EDGE.self(c.target))
      },
      {
        id: 'S1-3', kind: '注入违规', expect: 'caught', reason: /\[S1-图外\]/,
        name: '加一条指向"不在分层图内、也没登记豁免"的依赖（谁都得有个家）',
        apply: (M, c) => M.append(c.target, EDGE.outside)
      },
      {
        id: 'S1-h', kind: '无害对照', expect: 'unchanged',
        name: '只在同一个模块里加一行注释（门禁先剥注释再取边 ⇒ 读数应逐字不变）',
        apply: (M, c) => M.append(c.target, '// 变异对照：只加一行注释')
      },
      {
        id: 'S1-neg', kind: '负对照', expect: 'escape', reason: /\[S1-反向\]/,
        name: '先把门禁**钝化**（副本里 findReverseEdges 直接 return []）再加一条反向边 ⇒ 必须报"没拦下"',
        apply: (M, c) => {
          M.edit('scripts/dep-direction-check.js', (s) => s.replace(
            'function findReverseEdges(edges) {\n  const bad = [];',
            'function findReverseEdges(edges) {\n  const bad = [];\n  if (1) return bad;   // 负对照：门禁被钝化'));
          return M.append(c.target, EDGE.reverse);
        }
      }
    ]
  },

  /* ---------------------------- S2 ---------------------------- */
  {
    id: 'collateral-check', code: 'S2', title: '连带清单 + 写盘出口 + 笔记正文残留',
    script: 'scripts/collateral-check.js',
    // 数据扫描根指到**仓内夹具**：真仓 `projects/` 一个字节不动，也不依赖使用态数据
    //（`comnet` 会被别的批并发改写 ⇒ 拿它当注入靶子必然假红）。
    args: ['--note-root=tests/fixtures/note-residue'],
    seam: '镜像 CLI 全链（真子进程 + 真 exit code）：本批注入两个面 ——'
      + '**判定 ⑥ 的数据输入**（副本里 `tests/fixtures/note-residue/fx-proj/fx-proj.json` 的 `node.detail`；'
      + '门禁自己的判据一个字没改，`--note-root=` 只把扫描根指向仓内夹具，默认仍指向真仓 `projects/`）'
      + '与**判定 ② 的输入文本**（副本里 `scripts/smoke-assertions.js` 的「分域文件（仅索引）」段 —— '
      + '门禁读的是**文本**，不是 require 它，所以抹掉一个文件名不会把门禁自己弄崩）',
    discover() { return { fixture: S2_FIXTURE_REL }; },
    variants: [
      {
        id: 'S2-1', kind: '注入违规', expect: 'caught', reason: /\[note-residue\]/, judgment: '⑥',
        name: '把 `**粗体**` 写进 detail（`ada00407` 的缺陷形状：`validate-all` 全绿、渲染成坏字）'
          + ' ⇒ 必须点名项目 / 节点 / 规则 / 行列 / 片段',
        apply: (M, c) => S2SetDetail(M, c.fixture, '<p>这一行是干净的，但下一行坏了：**粗体残留**啊</p>')
      },
      {
        id: 'S2-2', kind: '注入违规', expect: 'caught', reason: /\[note-residue\]/, judgment: '⑥',
        name: '把成对反引号 `` `dmesg | tail` `` 写进 detail ⇒ 必须判红（行内代码该写 `<code>`）',
        apply: (M, c) => S2SetDetail(M, c.fixture, '<p>这一行写了 `dmesg | tail` 这种行内代码</p>')
      },
      {
        id: 'S2-4', kind: '注入违规', expect: 'caught', reason: /规则 `tag-in-code`/, judgment: '⑥',
        name: '把 `02d26501` 的**真实坏字**写进 detail：`<code>linux-netfilter-tc-<em></code>` 与 '
          + '`<code>qos-</em></code>`（两个通配 `*` 被转换器跨 code 边界配对、把 `<code>` 劈成两半）'
          + ' ⇒ 必须判红并点名规则 `tag-in-code`（①–⑤ 抓不到这种形状：源头的 `*` 已经没了）',
        apply: (M, c) => S2SetDetail(M, c.fixture,
          '<p><code>linux-netfilter-tc-<em></code> 与 <code>qos-</em></code></p>')
      },
      {
        id: 'S2-5', kind: '注入违规', expect: 'caught', reason: /规则 `tag-in-code`/, judgment: '⑥',
        name: '只放**闭标签**进代码区（`<code>qos-</em></code>`，开标签在 code 外）⇒ 同样必须判红'
          + '（"跨出 code 边界"两个方向都要抓）',
        apply: (M, c) => S2SetDetail(M, c.fixture, '<p>只放一个闭合：<code>qos-</em></code></p>')
      },
      {
        id: 'S2-4c', kind: '无害对照', expect: 'unchanged',
        name: '把第 6 条规则的**两条主边界**写进 detail：`<code>struct Qdisc *q</code>`（代码区里的 `*` 是字面量）'
          + ' 与正文 `<em>强调</em>`（不在代码区里的正常强调）⇒ 读数必须**逐字不变**'
          + '（判据不是"见 `<em>` 就红"；与基线**同码区数 / 同正文强调数**才比得出来，故两者都各一处）',
        apply: (M, c) => S2SetDetail(M, c.fixture,
          '<p>结构体 <code>struct Qdisc *q</code> 是字面指针；正文里的 <em>强调</em> 合法。</p>')
      },
      {
        id: 'S2-index', kind: '注入违规', expect: 'caught', reason: /\[smoke-index\]/, judgment: '②',
        name: '把某个冒烟域的文件名从**断言注册面索引**里抹掉（`scripts/smoke-assertions.js` 的'
          + '「分域文件（仅索引）」段查不到它）—— 域**照样会跑**（自动发现），但接手者不知道它存在'
          + '（实测存量曾经有 11 处这种"跑了但没人知道"）',
        apply(M) {
          const entryRel = 'scripts/smoke-assertions.js';
          const src = M.read(entryRel);
          const names = fs.readdirSync(path.join(M.root, 'scripts', 'smoke'))
            .filter((f) => /^\d+-.+\.js$/.test(f)).sort();
          // 只挑"在索引里**只出现一次**"的文件名：抹掉后一定真的查不到（出现两次的要抹两处，
          // 那会让变异"看起来做了、实际没做"⇒ 漏过被误记成门禁的盲区）
          const target = names.find((n) => (src.split(n).length - 1) === 1) || null;
          if (!target) throw new Error('索引里找不到"只出现一次"的冒烟域文件名，这一条测不了');
          return M.edit(entryRel, (s) => {
            const out = s.split(target).join('（变异注入：已从索引里抹掉）');
            if (out === s) throw new Error('变异没有生效（靶点没找对）');
            if (out.indexOf(target) >= 0) throw new Error('文件名还有残留（变异不彻底）：' + target);
            return out;
          });
        }
      },
      {
        id: 'S2-3', kind: '无害对照', expect: 'unchanged',
        name: '把**合法例外**写进 detail：`int *p;` / `char **pp;` / `a*b` / `*.js` / `a*?b`（全是裸写、不成对）'
          + ' 再加一处正文 `<em>` 与一处 `<code>struct Qdisc *q</code>`'
          + ' ⇒ 读数必须**逐字不变**（"不假红"的机器版：判据不是"含 * 就红"，也不是"见 `<em>` 就红"）。'
          + ' 每个 `*` 各占一行是**判据的口径**（只抓单行内的**成对**定界符），不是为了让读数好看；'
          + ' 末行那两处是**同码区数 / 同正文强调数**的钉子（面子读数与基线一致才比得出"逐字不变"）',
        apply: (M, c) => S2SetDetail(M, c.fixture,
          '<p>指针 int *p;</p>\n<p>指针的指针 char **pp;</p>\n<p>乘法 a*b</p>\n<p>通配 *.js</p>\n<p>正则 a*?b</p>\n'
          + '<p>正文 <em>强调</em> 合法，<code>struct Qdisc *q</code> 里的星号是字面量</p>')
      },
      {
        id: 'S2-neg', kind: '负对照', expect: 'escape', reason: /\[note-residue\]/, judgment: '⑥',
        name: '先把判据**钝化**（副本里 `scanDetailResidue()` 直接返回空命中）再注入**两种**残留：'
          + '`S2-1` 的 `**粗体**` 与 `S2-4` 的 `<code>…-<em></code>`（两代缺陷各一处）'
          + ' ⇒ 必须如实报"没拦下"（证明"拦下"不是恒真：判据一钝，工具就会说漏过）',
        apply: (M, c) => {
          M.edit('scripts/collateral-check.js', (s) => s.replace(
            "  const src = String(text == null ? '' : text);\n  const m = noteResidueMask(src);",
            '  if (1) return { hits: [], masked: { pre: 0, code: 0, comment: 0 } };   // 负对照：判据被钝化\n'
            + "  const src = String(text == null ? '' : text);\n  const m = noteResidueMask(src);"));
          return S2SetDetail(M, c.fixture, '<p>这一行是干净的，但下一行坏了：**粗体残留**啊</p>'
            + '<p><code>linux-netfilter-tc-<em></code></p>');
        }
      }
    ]
  },

  /* -------------------------- G6 / G7 ------------------------- */
  {
    id: 'doc-facts', code: 'G6+G7', title: '文档数字与版本一致性 + 生成物未过期',
    script: 'scripts/doc-facts.js', args: ['--check'],
    seam: '镜像 CLI 全链（真子进程 + 真 exit code）：输入 = 副本里的受管 markdown + 生成物 + 真值来源；'
      + '副本没有 node_modules（裸包名走 NODE_PATH 指向真仓），'
      + '`AI_MINDMAP_UNIT_TESTS` 钉在副本 VERIFY.md 声明值上（否则它会去副本里跑一次 vitest ⇒ 采不到真值）',
    discover(M, baseline) {
      // 真值从**门禁自己的基线输出**里读（`printFacts` 会打出来）—— 不另抄一份口径
      const m = /CLI 命令数\s*:\s*(\d+)/.exec(baseline.out || '');
      return { commandsTruth: m ? Number(m[1]) : null, docRel: 'README.md' };
    },
    variants: [
      {
        id: 'DF-1', kind: '注入违规', expect: 'caught', reason: /\[CLI 命令数\]/,
        name: '往受管文档里写一行**假事实**（把 CLI 命令数写成 真值+1 —— "数字与真值不符"）',
        apply(M, c) {
          if (!c.commandsTruth) throw new Error('基线输出里没读出 CLI 命令数真值，这一条测不了');
          return M.append(c.docRel, '本工程有 ' + (c.commandsTruth + 1) + ' 个 CLI 命令（变异注入：这个数是假的）');
        }
      },
      {
        id: 'DF-2', kind: '注入违规', expect: 'caught', reason: /\[体量数字（KB\/MB）\]/,
        name: '注入一个**没有版本锚/历史标记**的体量数字（会被读成现状）',
        apply: (M, c) => M.append(c.docRel, '镜像体积已达 512 KB（变异注入：没有版本锚）')
      },
      {
        id: 'DF-3', kind: '注入违规', expect: 'caught', reason: /\[未来版本号\]/,
        name: '注入一个**高于发布版本**的 v 形版本号（且同行没有"计划/拟/预计"这类放行词）',
        apply: (M, c) => M.append(c.docRel, '构建号 v99.9.9 出现过（变异注入）')
      },
      {
        id: 'DF-c', kind: '无害对照', expect: 'unchanged',
        name: '往同一个文档写一行**真值正确**的命令数声明（够不着真值的工具会把它判红）',
        apply(M, c) {
          if (!c.commandsTruth) throw new Error('基线输出里没读出 CLI 命令数真值，这一条测不了');
          return M.append(c.docRel, '本工程有 ' + c.commandsTruth + ' 个 CLI 命令（变异对照：这里写的是真值）');
        }
      },
      {
        id: 'DF-h', kind: '无害对照', expect: 'unchanged',
        name: '只在文档末尾追加一行**不含数字**的散文（三张扫描面都该看不见它）',
        apply: (M, c) => M.append(c.docRel, '（变异对照：这一行不含任何数字，门禁读数应与基线逐字相同）')
      },
      {
        id: 'DF-neg', kind: '负对照', expect: 'escape', reason: /\[CLI 命令数\]/,
        name: '先把门禁**钝化**（副本里 scan() 直接 return []）再注入 DF-1 的假事实 ⇒ 必须报"没拦下"',
        apply(M, c) {
          M.edit('scripts/doc-facts.js', (s) => s.replace(
            'function scan(values) {\n  const hits = [];',
            'function scan(values) {\n  const hits = [];\n  if (1) return hits;   // 负对照：门禁被钝化'));
          if (!c.commandsTruth) throw new Error('基线输出里没读出 CLI 命令数真值，这一条测不了');
          return M.append(c.docRel, '本工程有 ' + (c.commandsTruth + 1) + ' 个 CLI 命令（变异注入：这个数是假的）');
        }
      }
    ]
  },

  /* ---------------------------- V1 ---------------------------- */
  {
    id: 'visibility-judge', code: 'V1', title: '可见性判据（名字声称可见 ⇒ 必须有真判据）',
    script: 'scripts/visibility-judge-check.js', args: [],
    seam: '镜像 CLI 全链（真子进程 + 真 exit code）：输入 = 副本里的脚本层源码文本'
      + '（scripts/smoke/NN-*.js）；靶点用门禁自己导出的纯函数 analyze()/REAL_JUDGES 在现场找',
    discover(M) {
      const vj = realModule('scripts/visibility-judge-check.js');
      const entries = vj.loadSmokeFiles(path.join(M.root, 'scripts', 'smoke'));
      const r = vj.analyze(entries);
      const ok = r.judged.filter((x) => x.verdict === 'ok');
      return {
        realJudgeTokens: vj.REAL_JUDGES.map((j) => j.token),
        visWords: vj.VIS_WORDS,
        judgeFile: ok.length ? ok[0].rel : null,
        judgeName: ok.length ? ok[0].name : null,
        anySmoke: entries.length ? entries[0].rel : null,
        baseline: { triggered: r.triggered, judged: ok.length, problems: r.problems.length }
      };
    },
    variants: [
      {
        id: 'V1-1', kind: '注入违规', expect: 'caught', reason: /条断言在名字里声称/,
        name: '把一条**有真判据**的可见性断言的真判据全换成 `getComputedStyle`（名字仍带可见性词 ⇒ 只剩盲判据）',
        apply(M, c) {
          if (!c.judgeFile) throw new Error('副本里找不到"有真判据"的可见性断言，这一条测不了');
          return M.edit(c.judgeFile, (s) => {
            let out = s;
            c.realJudgeTokens.forEach((tok) => { out = out.split(tok).join('getComputedStyle'); });
            return out;
          });
        }
      },
      {
        id: 'V1-2', kind: '注入违规', expect: 'caught', reason: /名字里声称可见性的断言只剩/,
        name: '把冒烟断言**名字**里的可见性词全删掉（"把名字里的词删掉就能让它闭嘴" ⇒ 下限判定必须拦住）',
        apply(M) {
          const dir = path.join(M.root, 'scripts', 'smoke');
          const files = fs.readdirSync(dir).filter((f) => /^\d+-.+\.js$/.test(f));
          const words = realModule('scripts/visibility-judge-check.js').VIS_WORDS;
          let touched = 0;
          files.forEach((f) => {
            const rel = 'scripts/smoke/' + f;
            const before = M.read(rel);
            const after = before.replace(/name:\s*'((?:[^'\\]|\\.)*)'/g, (all, nm) => {
              let n2 = nm;
              words.forEach((w) => { n2 = n2.split(w).join('已改名'); });
              return n2 === nm ? all : "name: '" + n2 + "'";
            });
            if (after !== before) { M.write(rel, after); touched++; }
          });
          if (!touched) throw new Error('冒烟断言名字里没有可见性词，这一条测不了');
          return { rel: 'scripts/smoke/*', touched };
        }
      },
      {
        id: 'V1-3', kind: '注入违规', expect: 'caught', reason: /条断言在名字里声称/,
        name: '注入一条"**名字里写着真实判据、代码里只有 rect**"的断言（判据写在名字里不算判据）',
        apply(M, c) {
          if (!c.anySmoke) throw new Error('副本里没有冒烟域文件，这一条测不了');
          return M.append(c.anySmoke, [
            '{',
            "  name: '变异注入探针：圆钮**完整落在面板内**（elementFromPoint 命中 + 真帧像素）',",
            '  run: async (ctx) => {',
            "    const w = await ctx.exec('JSON.stringify(mutProbeEl.getBoundingClientRect()).length');",
            '    return { ok: Number(w) > 8 };',
            '  }',
            '}'
          ].join('\n'));
        }
      },
      {
        id: 'V1-h', kind: '无害对照', expect: 'unchanged',
        name: '只在冒烟域源码里加一行注释（不含可见性词与判据字样 ⇒ 读数应逐字不变）',
        apply: (M, c) => M.append(c.anySmoke, '// 变异对照：只加一行注释')
      },
      {
        id: 'V1-neg', kind: '负对照', expect: 'escape', reason: /条断言在名字里声称/,
        name: '先把门禁**钝化**（副本里 judgeAssertion 无论怎么判都返回 ok）再注入 V1-1 的破坏 ⇒ 必须报"没拦下"',
        apply(M, c) {
          M.edit('scripts/visibility-judge-check.js', (s) => s.replace(
            "function judgeAssertion(rawRegion, srcRaw) {\n  const code = expandSnippets",
            'function judgeAssertion(rawRegion, srcRaw) {\n'
            + '  if (1) return { judges: [], real: [], exempt: null, blind: [], verdict: \'ok\' };   // 负对照：门禁被钝化\n'
            + '  const code = expandSnippets'));
          if (!c.judgeFile) throw new Error('副本里找不到"有真判据"的可见性断言，这一条测不了');
          return M.edit(c.judgeFile, (s) => {
            let out = s;
            c.realJudgeTokens.forEach((tok) => { out = out.split(tok).join('getComputedStyle'); });
            return out;
          });
        }
      }
    ]
  },

  /* ---------------------------- V2 ----------------------------
   * 为什么补这一条（2026-10-19 对账批 P0 第二条）：`docs/RULES.md` §2 表后那句曾写着
   * 「V1 / V2 的判别力证明与豁免口径尚未补齐」—— V1 补过之后这句话对 V1 已经过期，
   * 而对 V2 **仍然成立**：V2 从来不在 GATES 里，却一直以"✅ 挂链的门禁"身份出现在
   * `docs/VERIFY.md` 的链路表里 ⇒ 一条**从没红过**的门禁被当成"已在守"。
   * 本条目把它的三条**真判据**各撞一遍（见下 variants 的 id）：能不能拦下"漏收尾"（`V2-1`）、
   * 能不能拦下"新写一段漏收尾"（`V2-2`）、以及**豁免条数超上界**能不能拦下（`V2-3`）——
   * 最后那一条是 `G-20` 剩的那半：豁免是**整份文件级**的（一行让整个域闭嘴），
   * 所以"豁免不许随手加"只能靠上界，而"上界真的在守"必须被实测过，不能只写在注释里 ✗。
   * ------------------------------------------------------------ */
  {
    id: 'smoke-state', code: 'V2', title: '冒烟域内自收尾（跨域状态污染）',
    script: 'scripts/smoke-state-check.js', args: [],
    seam: '镜像 CLI 全链（真子进程 + 真 exit code）：输入 = 副本里的**冒烟域源码文本**'
      + '（`scripts/smoke/NN-*.js`）；靶点用门禁**自己导出的纯函数**'
      + '（`analyzeSource()` / `CLOSERS` / `OPENERS`）在现场找 —— 本工具不另抄一份'
      + '"什么算打开 / 什么算收尾"的口径。而且**先预测再审**：只有"把收尾动作换成替身"或'
      + '"追加一段未收尾的开浮层断言"在纯函数上**已经**变成问题时，才选那个域当靶子'
      + '（否则这一条会在一个"删了也不红"的文件上跑，然后被记成漏过 —— 那是靶子挑错，不是门禁的读数）'
      + ' ⚠️ 三条**能力边界**（写在这里，别以为它包住一切）：'
      + '① V2 读的是**静态源码文本**，判不了"收尾动作到底关没关掉那个东西"（`closeDialogs` 选择器写错也认）；'
      + '② 它**不读** `main.js` 的运行时兜底（域开始的干净前置）—— 那一层要真起 Electron 才会触发，'
      + '不在"最小版"里；'
      + '③ **"注册面索引"不在本域**：索引住在 `scripts/smoke-assertions.js`，由 **S2 判定 ②** 守'
      + '（对应变体 `S2-index`，就在上面 S2 那一条里）—— 别指望 V2 会红。',
    discover(M) {
      const ss = realModule('scripts/smoke-state-check.js');
      const dir = path.join(M.root, 'scripts', 'smoke');
      const files = fs.readdirSync(dir).filter((f) => /^\d+-.+\.js$/.test(f)).sort();
      const relOf = (f) => 'scripts/smoke/' + f;
      const closerTokens = ss.CLOSERS.map((c) => c.token);
      let strip = null, appendRel = null, cleanRel = null;
      for (const f of files) {
        const src = M.read(relOf(f));
        // 只挑**基线干净**的域：基线本来就红的话，`classify()` 会把原因判成"归不了因"（未测）
        if (ss.analyzeSource(src).length) continue;
        if (!cleanRel) cleanRel = relOf(f);
        if (!appendRel && ss.analyzeSource(src + '\n' + V2_OPEN_PROBE + '\n').length) appendRel = relOf(f);
        if (strip) continue;
        const toks = closerTokens.filter((t) => src.indexOf(t) >= 0);
        if (!toks.length) continue;
        let out = src;
        toks.forEach((t) => { out = out.split(t).join(V2_NOOP_CLOSER); });
        if (!ss.analyzeSource(out).length) continue;   // 删掉收尾也不红 ⇒ 这个域不适合当靶子
        strip = { rel: relOf(f), tokens: toks };
      }
      return {
        stripRel: strip ? strip.rel : null,
        stripTokens: strip ? strip.tokens : null,
        appendRel, cleanRel,
        scanCount: files.length, closerCount: closerTokens.length
      };
    },
    variants: [
      {
        id: 'V2-1', kind: '注入违规', expect: 'caught', reason: /\[未收尾\]/,
        name: '把某个冒烟域里出现过的**收尾动作全部换成不认识的标识符**'
          + '（`closeDialogs(ctx)` / `closeAudit` / `closePalette` ⇒ `mutProbeNoopCloser`）'
          + ' ⇒ 域跑完时浮层还开着，必须点名"哪个域、哪一段、第几行、打开了什么"',
        apply: (M, c) => V2StripClosers(M, c)
      },
      {
        id: 'V2-2', kind: '注入违规', expect: 'caught', reason: /\[未收尾\]/,
        name: '在某个**干净的**冒烟域末尾追加一段"打开命令面板、从不收尾"的断言'
          + '（真实形状：新写一条 `openPalette` 断言忘了给收尾 ⇒ 模态跨域存活）',
        apply(M, c) {
          if (!c.appendRel) {
            throw new Error('副本里找不到"追加一段未收尾的开浮层断言就会红"的干净冒烟域，这一条测不了');
          }
          return M.append(c.appendRel, V2_OPEN_PROBE);
        }
      },
      {
        id: 'V2-h', kind: '无害对照', expect: 'unchanged',
        name: '只在冒烟域源码里加一行注释（不含任何"打开 / 收尾"词 ⇒ 读数应逐字不变）',
        apply(M, c) {
          if (!c.cleanRel) throw new Error('副本里没有基线干净的冒烟域，这一条测不了');
          return M.append(c.cleanRel, '// 变异对照：只加一行注释');
        }
      },
      {
        id: 'V2-3', kind: '注入违规', expect: 'caught', reason: /超过上界/,
        name: '在某个**干净的**冒烟域末尾追加一段"打开命令面板、从不收尾"的断言，**再加两行** `收尾-豁免:`'
          + ' ⇒ 豁免是**整份文件级**的（整个域立刻闭嘴），所以这一处只能靠**豁免条数上界**拦住 ⇒ '
          + '必须点名"超过上界"并判红（证明上界真的在守，而不是只打印一行好看的读数）',
        apply(M, c) {
          if (!c.cleanRel) throw new Error('副本里没有基线干净的冒烟域，这一条测不了');
          return M.append(c.cleanRel, V2_EXEMPT_PROBE);
        }
      },
      {
        id: 'V2-neg', kind: '负对照', expect: 'escape', reason: /\[未收尾\]/,
        name: '先把门禁**钝化**（副本里 `analyzeSource()` 直接 `return []`）再注入 V2-1 的同一处破坏'
          + ' ⇒ 必须如实报"没拦下"',
        apply(M, c) {
          M.edit('scripts/smoke-state-check.js', (s) => s.replace(
            'function analyzeSource(src) {\n  const text = String(src);',
            'function analyzeSource(src) {\n  if (1) return [];   // 负对照：门禁被钝化\n'
            + '  const text = String(src);'));
          return V2StripClosers(M, c);
        }
      }
    ]
  },

  /* ---------------------------- G8 ----------------------------
   * 为什么给 G8 补这一条（2026-10-16 T4 批）：14 条门禁里当时只有 G9 / S1 / V1（＋与 G6 共用脚本的 G7）
   * 有变异体检，而 G8 **是本工程唯一检出过真事故的门禁** ——
   *   事故③「台账说 L10 已落地，仓库里根本没那个文件」= 本批变体 `G8-3`（判定 ③ 悬挂登记）；
   *   事故④「`mutate-gates.js` 被文档点名却从未提交」  = 本批变体 `G8-7`（判定 ⑦ 代码未入档）。
   * 也就是说：**最有用的一条门禁，此前没人证明过它会红**。本条目把它的每一条判定逐条撞一遍。
   * 判定编号（①…⑳）不在本文件抄一份 —— 权威清单是 `node scripts/docs-registry-check.js --judgments`；
   * 变体只挂"我撞的是哪一号"，缺号由 `tests/mutate-gates.test.js` 的覆盖用例现算。
   * ------------------------------------------------------------ */
  {
    id: 'docs-registry', code: 'G8', title: '文档体系完整性（每条判定各有一条注入变异体）',
    script: 'scripts/docs-registry-check.js', args: [],
    seam: '镜像 CLI 全链（真子进程 + 真 exit code）：输入 = 副本里的文档 / 源码 / 归档 / 工作目录；'
      + '靶点一律用门禁**自己导出的纯函数**在现场找（`parseRegistryTable` / `collectDocHeaders` / '
      + '`parseStabilityTable` / `REG_END` / `REGISTRY_DOC`），不在本工具里另抄一份判定口径。'
      + '副本刻意不复制 `.review/`（工作产物区，重且天天在动）⇒ `prepareMirror()` 按 `docs/ROADMAP.md`'
      + '「在飞 / 未收口」的指针把**目录存在性**补出来（第 ⑥ 条判的就是它、第 ⑨ 条判"有没有 README"）。'
      + '不补的话基线会因"副本不完整"而红 —— 那是本工具的假红，不是门禁的读数 ✗。',
    /** 副本忠实性（在**取基线之前**跑）：把「在飞 / 未收口」指针指向的 `.review/<目录>` 补成"目录 + README"。
     *  ⚠️ 用裸 `fs` 写、**刻意不走 `M.write()`**：这几份属于**副本构造**，必须活过每一次 `restore()`
     *  否则后面每条变体都在"指针已死"的副本上跑，无害对照会立刻变成假红。 */
    prepareMirror(M) {
      const made = [];
      const rel = 'docs/ROADMAP.md';
      if (!fs.existsSync(path.join(M.root, rel))) return made;
      const lines = M.read(rel).split('\n');
      const start = lines.findIndex((l) => /^##\s.*在飞\s*\/\s*未收口/.test(l));
      if (start < 0) return made;
      let end = lines.length;
      for (let i = start + 1; i < lines.length; i++) if (/^##\s/.test(lines[i])) { end = i; break; }
      /** 一个目录在副本里补 README（G8 第 ⑨ 条：`.review` 的直接子目录必须有 README **声明状态词**）。
       *  只给 `.review/<第一段>` 这一层补 —— 与门禁的检查口径一致，不多补。
       *
       *  ⚠️ 2026-10-20 订正：第 ⑨ 条原先**只判 README 存不存在**，这条存根因此只写了一段"存在性"说明。
       *  该条已改成**必须出现状态词**（`在飞`/`已收口`/`已废弃`/`已完成`）⇒ 旧存根会在这条门禁下判红，
       *  而变异体检要求"期望原因**只出现在变体、不出现在基线**" ⇒ 基线先红会让 G8-9 那一行
       *  **退化成"报漏过"**（噪音，噪音的下场是被无视）。所以存根必须自带状态词。
       *  写的是"已收口"而不是"在飞"：副本是跑完即删的一次性镜像，本来就不该被接手者当成在飞工作。 */
      const ensureTopReadme = (refDir) => {
        const seg = refDir.split('/');
        if (seg[0] !== '.review' || seg.length < 2) return;
        const top = path.join(M.root, seg[0], seg[1]);
        if (!fs.existsSync(top)) { fs.mkdirSync(top, { recursive: true }); made.push(seg[0] + '/' + seg[1] + '/'); }
        const rm = path.join(top, 'README.md');
        if (!fs.existsSync(rm)) {
          fs.writeFileSync(rm, '# 副本存根（变异体检）\n\n'
            + '状态：已收口（副本存根，跑完即删）\n\n'
            + '真仓里这个工作目录的内容不进副本；这里只补**存在性 + 状态词**，因为 G8 第 ⑥ 条读"目录在不在"、'
            + '第 ⑨ 条读"README 有没有**声明状态词**"（2026-10-20 之前只读存在性，那是本条判据的已知假绿）。\n', 'utf8');
          made.push(seg[0] + '/' + seg[1] + '/README.md');
        }
      };
      const seen = new Set();
      lines.slice(start, end).forEach((l) => {
        for (const m of l.matchAll(/`(\.review\/[^`\s]+)`/g)) {
          const ref = m[1].replace(/[\\/]+$/, '');
          /* 占位写法不是真指针（与门禁同口径）。**含 `:` / `@` 的串也不是**：
           * 门禁自己的 `isRepoPathPointer()` 对 `[:@]` 直接判 false（那是 `host:port` /
           * **带行号的散文形态**，例：`.review/20260926-静默闭环2-5/README.md:5`）⇒ 副本不该为它造桩。
           * 2026-10-22 实测（本条是**先于本批就存在的缺陷**，打的是 G8 前置）：不跳过时
           * `fs.mkdirSync('…\\README.md:5')` 在 Windows 上因路径非法字符 `:` 直接 **ENOENT** ⇒
           * 整份体检在 G8 前置就 abort（exit 2；那次读数存于 `.review/20261022-r2F变异/out-mutate-all.before.json`）。 */
          if (/[<>*]/.test(ref) || /[:@]/.test(ref) || seen.has(ref)) continue;
          seen.add(ref);
          // 指针可能指向**目录**，也可能指向目录里的**一份文件**（实测两种都有）——
          // 两种都要让 `fs.existsSync(ref)` 成立，但只有"目录"那种要自带 README。
          const asFile = /\.(md|html?|json|jsonl|js|txt|png)$/i.test(ref);
          const abs = path.join(M.root, ref.split('/').join(path.sep));
          if (asFile) {
            const dir = path.dirname(abs);
            if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
            ensureTopReadme(ref.slice(0, ref.lastIndexOf('/')));
            if (!fs.existsSync(abs)) { fs.writeFileSync(abs, '（副本存根：内容不进副本）\n', 'utf8'); made.push(ref); }
          } else {
            if (!fs.existsSync(abs)) { fs.mkdirSync(abs, { recursive: true }); made.push(ref + '/'); }
            ensureTopReadme(ref);
          }
        }
      });
      return made;
    },
    discover(M) {
      const dr = realModule('scripts/docs-registry-check.js');
      const arch = M.read('docs/ARCHITECTURE.md');
      const reg = dr.parseRegistryTable(arch);
      if (!reg.found) throw new Error('副本里找不到 §5 登记表（§5 段缺失）⇒ 判定 ①/③/⑩ 的靶点无从找起');
      const archLines = arch.split('\n');

      // ③（悬挂登记）：在 §5 表**末尾**（END 标记之前）插一行指向不存在文件的登记
      const regEndLine = archLines.findIndex((l) => l.includes(dr.REG_END)) + 1;

      // ⑤（归档重复）：拿一份**已归档**的版本号，把它的段再写回主文件（真事故的形状：两边各活一半）
      let dupVersion = null;
      let archiveDoc = null;
      const archDir = path.join(M.root, 'docs', 'changelog');
      if (fs.existsSync(archDir)) {
        const main = M.read('CHANGELOG.md');
        const vers = fs.readdirSync(archDir).filter((f) => /^v.+\.md$/i.test(f)).sort();
        dupVersion = vers.map((f) => f.replace(/\.md$/i, ''))
          .find((v) => !new RegExp('^## \\[' + v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\]', 'm').test(main))
          || null;
        archiveDoc = vers.length ? 'docs/changelog/' + vers[0] : null;
      }

      // ⑥（交接死指针）：插在「在飞 / 未收口」小节的表格里（小节与表头都在现场找，不写死行号）
      let roadIdx = -1;
      if (fs.existsSync(path.join(M.root, 'docs', 'ROADMAP.md'))) {
        const ls = M.read('docs/ROADMAP.md').split('\n');
        const s0 = ls.findIndex((l) => /^##\s.*在飞\s*\/\s*未收口/.test(l));
        if (s0 >= 0) {
          let e0 = ls.length;
          for (let i = s0 + 1; i < ls.length; i++) if (/^##\s/.test(ls[i])) { e0 = i; break; }
          let sep = -1;
          for (let i = s0; i < e0; i++) if (/^\|\s*:?-{2,}/.test(ls[i])) { sep = i; break; }
          roadIdx = (sep >= 0 ? sep : s0) + 1;
        }
      }

      // ⑦（代码未入档）：文件名必须在架构文档里**查不到** —— 查得到就说明靶点会撞上
      // "文件名子串也算登记"这条已知假绿（T5 记账：`src/editor.js` / `src/s.js` 会假绿），
      // 那时这一条**测不了**，如实记未测，不许拿一个假绿当读数。
      const moduleProbe = 'src/zz-t4-unregistered-probe.js';
      const moduleProbeVisible = arch.includes(path.posix.basename(moduleProbe));
      const archHasArchitecture = arch.includes('ARCHITECTURE.md');

      // ⑩（导航不可达）：挑一份**按文件名在 SKILL.md 里能查到**的登记文档，给它改名
      const skill = M.read('SKILL.md');
      const navDoc = [...reg.exact].filter((x) => x.includes('/') && fs.existsSync(path.join(M.root, x)))
        .map((x) => ({ rel: x, base: x.slice(x.lastIndexOf('/') + 1) }))
        .filter((o) => skill.includes(o.base)
          && [...reg.exact].filter((y) => y.includes(o.base)).length === 1)[0] || null;

      // ⑬ / ⑭（元信息与生成的登记表）：挑一份**有合格元信息**的受管文档
      //（排除 §5 的载体本身：改它的元信息会同时搅动 §5，两个判定会互相顶）
      const headers = dr.collectDocHeaders(M.root)
        .filter((e) => e.state === 'ok' && e.meta && e.rel.startsWith('docs/') && e.rel !== dr.REGISTRY_DOC);
      const headerDoc = headers.length ? headers[0].rel : null;

      // ⑫（章节断号）：挑一份**有编号章节**的 docs/*.md，在末尾插一个跳号章节
      const numDeny = new Set(['ARCHITECTURE.md', 'ROADMAP.md', 'DATA-FORMAT.md', 'EXTENSIONS.md',
        'RULES.md', 'CLI.md', 'VERIFY.md']);
      let numberingDoc = null;
      fs.readdirSync(path.join(M.root, 'docs')).filter((f) => /\.md$/i.test(f) && !numDeny.has(f)).sort()
        .forEach((f) => {
          if (numberingDoc) return;
          const rel = 'docs/' + f;
          const tops = (M.read(rel).match(/^##\s+(\d+)\./gm) || []).map((h) => Number(/^##\s+(\d+)\./.exec(h)[1]));
          if (!tops.length) return;
          numberingDoc = { rel, gap: Math.max.apply(null, tops) + 2 };
        });

      // ⑪a（契约缺字段）：`layout` 是契约里真实存在、且**不由 schema 校验**的那个字段
      //（它正是判定 ⑪ 的出处：`meta.layout` 曾经在契约里根本没写）
      const contractField = 'layout';
      const contractFieldPresent = /\blayout\b/.test(M.read('docs/DATA-FORMAT.md'));

      // ⑮（CLI 稳定性表覆盖）：挑一条**在整份文档里只出现一次**的注册表命令，把它从 §1.2 表里漏掉
      let stabilityCmd = null;
      try {
        const ext = M.read('docs/EXTENSIONS.md');
        const tab = dr.parseStabilityTable(ext);
        stabilityCmd = realModule('cli/registry.js').list().map((c) => c.name)
          .filter((n) => tab && tab.cmds.has(n)
            && (ext.match(new RegExp('`' + n + '`', 'g')) || []).length === 1)[0] || null;
      } catch (e) { stabilityCmd = null; }

      // ⑯（整行重复）：找一条**表格数据行**（不是表头、不是分隔行），靶点用门禁自己的
      // `tableDataRows()` 现场找 —— 本工具不另抄一份"什么算数据行"的口径。
      // 优先挑**两份文档以上都能命中**的那份：`docs/ARCHITECTURE.md`（表格最多，且它就是真实事故的现场）。
      let dupRow = null;
      for (const rel of ['docs/ARCHITECTURE.md', 'docs/DATA-FORMAT.md', 'docs/RULES.md',
        'docs/EXTENSIONS.md', 'docs/VERIFY.md']) {
        if (!fs.existsSync(path.join(M.root, rel))) continue;
        const rows = dr.tableDataRows(M.read(rel));
        for (const [line, idxs] of rows) {
          // 行号 0 基 ⇒ 插到它**后面**；避开表格最后一行（那里插入会贴到下一段之外）
          if (!idxs.length || line.trim().length < 20) continue;
          dupRow = { rel, idx: idxs[0], line };
          break;
        }
        if (dupRow) break;
      }

      return {
        regEndLine, dupVersion, archiveDoc, roadIdx, moduleProbe, moduleProbeVisible, archHasArchitecture,
        navDoc, headerDoc, numberingDoc, contractField, contractFieldPresent, stabilityCmd, dupRow,
        regCount: reg.exact.size, docsScanned: M.read('SKILL.md').length
      };
    },
    variants: [
      {
        id: 'G8-1', judgment: '①', kind: '注入违规', expect: 'caught', reason: /\[表外文档\]/,
        name: '在 `docs/` 下造一份**没进 §5 登记表**的文档（"这份文档没有家"）',
        apply: (M) => M.write('docs/PROBE-T4-UNREGISTERED.md',
          '# 变异注入探针（未登记）\n\n这一份故意不进 §5 登记表。\n')
      },
      {
        id: 'G8-2', judgment: '②', kind: '注入违规', expect: 'caught', reason: /\[家目录非法\]/,
        name: '把一份 .md 放到 `src/` 下（文档只能住在 `docs/` 或 `renderer/` 的应用 HTML）',
        apply: (M) => M.write('src/PROBE-T4-STRAY.md', '# 变异注入探针（放错家门）\n')
      },
      {
        id: 'G8-3', judgment: '③', kind: '注入违规', expect: 'caught', reason: /\[悬挂登记\]/,
        name: '往 §5 表加一行**指向不存在文件**的登记（真实事故③的形状：台账说已落地、仓库里没那个文件）',
        apply(M, c) {
          if (!c.regEndLine) throw new Error('§5 里找不到 END 标记，这一条测不了');
          return M.edit('docs/ARCHITECTURE.md', (s) => {
            const ls = s.split('\n');
            ls.splice(c.regEndLine - 1, 0,
              '| 记录 | `docs/PROBE-T4-GHOST.md` | 变异注入探针（磁盘上不存在） | 无 | 无 |');
            return ls.join('\n');
          });
        }
      },
      {
        id: 'G8-4', judgment: '④', kind: '注入违规', expect: 'caught', reason: /\[乱放\]/,
        name: '往**工程根**扔一个不在白名单里的文件（"AI 在工程根随手写 report"）',
        apply: (M) => M.write('PROBE-T4-STRAY.bin', 'probe\n')
      },
      {
        id: 'G8-5', judgment: '⑤', kind: '注入违规', expect: 'caught', reason: /\[历史重复\]/,
        name: '把一份**已归档**的版本段再写回 `CHANGELOG.md`（同一段历史两处副本；两边都不进 G6 扫描）',
        apply(M, c) {
          if (!c.dupVersion) throw new Error('docs/changelog/ 里找不到"主文件里已经没有它"的版本号，这一条测不了');
          return M.append('CHANGELOG.md',
            '## [' + c.dupVersion + '] 变异注入：这一段同时躺在 docs/changelog/ 与主文件里\n');
        }
      },
      {
        id: 'G8-6', judgment: '⑥', kind: '注入违规', expect: 'caught', reason: /\[交接死指针\]/,
        name: '在「在飞 / 未收口」小节里插一个指向**不存在目录**的证据指针（接手者白找一场）',
        apply(M, c) {
          if (c.roadIdx < 0) throw new Error('docs/ROADMAP.md 里找不到「在飞 / 未收口」小节，这一条测不了');
          return M.edit('docs/ROADMAP.md', (s) => {
            const ls = s.split('\n');
            ls.splice(c.roadIdx, 0, '| **在飞** | 变异注入探针 | 目录不存在 | 无 | `.review/PROBE-T4-GHOST/` |');
            return ls.join('\n');
          });
        }
      },
      {
        id: 'G8-7', judgment: '⑦', kind: '注入违规', expect: 'caught', reason: /\[代码未入档\]/,
        name: '造一个**架构文档里查不到**的 `src/` 模块（新代码不进文档 ⇒ 接手者不知道它存在）',
        apply(M, c) {
          if (c.moduleProbeVisible) {
            throw new Error('探针文件名在架构文档里已经存在（会撞上"文件名子串也算登记"的已知假绿）'
              + '，这一条测不了 —— 要测须另挑一个文档里不出现的名字');
          }
          return M.write(c.moduleProbe, '// 变异注入：一个谁也没登记过的 src 模块\n');
        }
      },
      {
        id: 'G8-8', judgment: '⑧', kind: '注入违规', expect: 'caught', reason: /\[归档缺横幅\]/,
        name: '往 `docs/archive/` 造一份**开头 8 行没有任何历史标记**的旧稿（归档仍会被 grep 到）',
        apply: (M) => M.write('docs/archive/PROBE-T4-NO-BANNER.md',
          '# 变异注入探针：归档但没有横幅\n\n（开头 8 行内不含任何提示词；这份文件会被当成现状引用）\n')
      },
      {
        id: 'G8-9', judgment: '⑨', kind: '注入违规', expect: 'caught', reason: /\[工作目录无状态\]/,
        name: '在 `.review/` 下造一个**没有 README** 的工作目录（接手者无法判断能否删除）',
        apply: (M) => M.mkdir('.review/PROBE-T4-NO-README')
      },
      {
        id: 'G8-10', judgment: '⑩', kind: '注入违规', expect: 'caught', reason: /\[导航不可达\]/,
        name: '把一份受管文档在 `SKILL.md` 导航里的名字改掉（登记了却从第一屏找不到 = 等于没有这份文档）',
        apply(M, c) {
          if (!c.navDoc) throw new Error('找不到"按文件名出现在 SKILL.md 里"的登记文档，这一条测不了');
          const to = c.navDoc.base.replace(/\.md$/i, '-已改名.md');
          return M.edit('SKILL.md', (s) => s.split(c.navDoc.base).join(to));
        }
      },
      {
        id: 'G8-11a', judgment: '⑪', kind: '注入违规', expect: 'caught', reason: /\[契约缺字段\]/,
        name: '把 `docs/DATA-FORMAT.md` 里的字段名 `layout` 全部改名（契约失守：照着契约改就会漏）',
        apply(M, c) {
          if (!c.contractFieldPresent) throw new Error('契约里没有 `layout` 这个词，这一条测不了');
          return M.edit('docs/DATA-FORMAT.md', (s) => {
            const out = s.replace(new RegExp('\\b' + c.contractField + '\\b', 'g'), c.contractField + 'X');
            if (out === s) throw new Error('变异没有生效');
            if (new RegExp('\\b' + c.contractField + '\\b').test(out)) throw new Error('还有残留的字段名，变异不彻底');
            return out;
          });
        }
      },
      {
        id: 'G8-11b', judgment: '⑪', kind: '注入违规', expect: 'caught', reason: /\[检查表过期\]/,
        name: '在副本的 `src/schema.js` 里出现一个**没进 `SCHEMA_FIELDS` 清单**的字段（新字段永远不会被检查）',
        apply: (M) => M.append('src/schema.js',
          '\n// 变异注入：node.probeT4Field —— 本判定读的是**源码文本**，所以这个写法也会被抓到\nvoid 0;\n')
      },
      {
        id: 'G8-12', judgment: '⑫', kind: '注入违规', expect: 'caught', reason: /\[章节断号\]/,
        name: '在一份受管文档末尾插一个**跳号**的一级章节（读者会去找一个不存在的节）',
        apply(M, c) {
          if (!c.numberingDoc) throw new Error('docs/ 里找不到带编号章节的文档，这一条测不了');
          return M.edit(c.numberingDoc.rel, (s) => s.replace(/\s*$/, '')
            + '\n\n## ' + c.numberingDoc.gap + '. 变异注入探针（故意跳号）\n\n（上一节的编号加二）\n');
        }
      },
      {
        id: 'G8-13', judgment: '⑬', kind: '注入违规', expect: 'caught', reason: /\[登记表过期\]/,
        name: '手改一份文档头部元信息的 `作用` 行但不重生成 §5 表（表是生成的，不是手写的）',
        apply(M, c) {
          if (!c.headerDoc) throw new Error('副本里找不到带合格元信息的受管文档，这一条测不了');
          return M.edit(c.headerDoc, (s) => {
            const out = s.replace(/^(\s*作用[:：]\s*).+$/m, '$1变异注入：这句作用被手改了（登记表没重生成）');
            if (out === s) throw new Error('没找到 `作用` 行，这一条测不了');
            return out;
          });
        }
      },
      {
        id: 'G8-14', judgment: '⑭', kind: '注入违规', expect: 'caught', reason: /\[层不在取值表\]/,
        name: '把一份文档元信息的 `层` 改成**取值表里没有的值**（值不在表内 = 配置错误，不是文档错误）',
        apply(M, c) {
          if (!c.headerDoc) throw new Error('副本里找不到带合格元信息的受管文档，这一条测不了');
          return M.edit(c.headerDoc, (s) => {
            const out = s.replace(/^(\s*层[:：]\s*).+$/m, '$1变异注入不存在的层');
            if (out === s) throw new Error('没找到 `层` 行，这一条测不了');
            return out;
          });
        }
      },
      {
        id: 'G8-15', judgment: '⑮', kind: '注入违规', expect: 'caught', reason: /稳定性三级表漏登记/,
        name: '把一条注册表里的命令从 `docs/EXTENSIONS.md` §1.2 的三级表里漏掉（谁都不知道能不能依赖它）',
        apply(M, c) {
          if (!c.stabilityCmd) throw new Error('找不到"只在 §1.2 表里出现一次"的注册表命令，这一条测不了');
          const tok = '`' + c.stabilityCmd + '`';
          return M.edit('docs/EXTENSIONS.md', (s) => {
            const ls = s.split('\n');
            const s0 = ls.findIndex((l) => /^###\s*1\.2\b/.test(l));
            if (s0 < 0) throw new Error('§1.2 段找不到');
            let e0 = ls.length;
            for (let i = s0 + 1; i < ls.length; i++) {
              if (/^###\s/.test(ls[i]) || /^##\s/.test(ls[i])) { e0 = i; break; }
            }
            for (let i = s0; i < e0; i++) {
              if (ls[i].includes(tok)) { ls[i] = ls[i].replace(tok, '`' + c.stabilityCmd + '-已漏掉`'); break; }
            }
            const out = ls.join('\n');
            if (out === s) throw new Error('§1.2 表里没有 ' + tok + '，这一条测不了');
            const tab = realModule('scripts/docs-registry-check.js').parseStabilityTable(out);
            if (tab && tab.cmds.has(c.stabilityCmd)) throw new Error('命令还在表里（变异不彻底）');
            return out;
          });
        }
      },
      {
        id: 'G8-16', judgment: '⑯', kind: '注入违规', expect: 'caught', reason: /\[整行重复\]/,
        name: '把同一条**表格数据行**再写一遍（真实事故的形状：`137ab3e` 的"还原 + 登记"两步叠加，'
          + '实测写出过 3 组、共 −6,882 B，当时全链是绿的）',
        apply(M, c) {
          if (!c.dupRow) throw new Error('副本里找不到可复用的表格数据行，这一条测不了');
          return M.edit(c.dupRow.rel, (s) => {
            const ls = s.split('\n');
            // 行号是 1 基 ⇒ 数组下标 idx-1；把这一行**原样再插一份**到它后面（相邻重复 = 事故的形状）
            const at = c.dupRow.idx - 1;
            if (ls[at] !== c.dupRow.line) throw new Error('靶点行已被别处改动，这一条测不了');
            ls.splice(at + 1, 0, ls[at]);
            return ls.join('\n');
          });
        }
      },
      {
        id: 'G8-17', judgment: '⑰', kind: '注入违规', expect: 'caught', reason: /\[需求池\]/,
        name: '把**功能池**表头里 `优先级` 与 `目标版本` 两列**对调**'
          + '（列序一换，所有按列读的东西 —— 人读的和机器读的 —— 都开始读别的列）',
        apply(M) {
          return M.edit('docs/BACKLOG.md', (s) => {
            const out = s.replace('| 优先级 | 目标版本 |', '| 目标版本 | 优先级 |');
            if (out === s) throw new Error('功能池表头里找不到那两列，这一条测不了');
            return out;
          });
        }
      },
      {
        id: 'G8-18', judgment: '⑱', kind: '注入违规', expect: 'caught', reason: /\[需求池\]/,
        name: '把**功能池**第一条的 `优先级` 改成词表外的值（`P9`）—— 四档之外的档不存在，'
          + '读者只能自己猜它算不算"最急"',
        apply: (M) => editPoolRow(M, 'docs/BACKLOG.md', /^\|\s*F-\d{3}\s*\|/, 4, ' P9 ')
      },
      {
        id: 'G8-18b', judgment: '⑱', kind: '注入违规', expect: 'caught', reason: /\[需求池\]/,
        name: '往**功能池**里塞一处文件路径（老板视图的**红线**：路径 / 门禁号 / 断言名 / 工程词 / 工程编号一律不许出现）'
          + '—— 这一条就是"功能池退回成技术清单"的那个入口',
        apply: (M) => editPoolRow(M, 'docs/BACKLOG.md', /^\|\s*F-\d{3}\s*\|/, 2, ' 把导入改成 `docs/RULES.md` 那样 ')
      },
      {
        id: 'G8-19', judgment: '⑲', kind: '注入违规', expect: 'caught', reason: /\[需求池\]/,
        name: '把**功能池**第一条的 `目标版本` 写成一个**低于当前发布版本**的具体版本号'
          + '（`v0.0.1`；真值现读 `package.json`）—— 还没做的功能不可能排在已发布的版本里',
        apply: (M) => editPoolRow(M, 'docs/BACKLOG.md', /^\|\s*F-\d{3}\s*\|/, 5, ' v0.0.1 ')
      },
      {
        id: 'G8-18d', judgment: '⑱', kind: '注入违规', expect: 'caught', reason: /\[需求池\]/,
        name: '把一条台账行的 `类型` 写成**词表外**的值（`杂事`）—— 词表是机器判据的一部分：'
          + '加一档要同批改四处（枚举 / 台账 §1.3 / 单测 / 本变异体），少改一处就该在这里红',
        apply: (M) => editPoolRow(M, 'docs/ENG-BACKLOG.md', /^\|\s*T-\d{3}\s*\|/, 4, ' 杂事 ')
      },
      {
        id: 'G8-18c', judgment: '⑱', kind: '注入违规', expect: 'caught', reason: /\[需求池\]/,
        name: '把一条**「已收口」**的台账行的「验收判据」改成"已修好"（既没有读数、也没有解析得出的指针）'
          + '—— 状态词说做完了、证据说没跑过，这正是 2026-10-31 那 6 笔"假账"的形状',
        apply: (M) => editPoolRow(M, 'docs/ENG-BACKLOG.md', /^\|\s*T-\d{3}\s*\|.*\|\s*已收口\s*\|\s*$/, 6, ' 已修好 ')
      },
      {
        id: 'G8-20', judgment: '⑳', kind: '注入违规', expect: 'caught', reason: /\[需求池闭包\]/,
        name: '在「在飞 / 未收口」里插一行**只在交接面一侧**的 `F-999`（功能池里没有这一行）—— '
          + '两处各写一半，等于没有一处能回答"这个功能在不在做"',
        apply(M, c) {
          if (c.roadIdx < 0) throw new Error('docs/ROADMAP.md 里找不到「在飞 / 未收口」小节，这一条测不了');
          return M.edit('docs/ROADMAP.md', (s) => {
            const ls = s.split('\n');
            ls.splice(c.roadIdx, 0, '| **在飞** | **F-999** · 变异注入探针（功能池里没有这一行） '
              + '| 结论 | 起一次干净全链读绿读数 | `docs/ROADMAP.md` |');
            return ls.join('\n');
          });
        }
      },
      {
        id: 'G8-h', kind: '无害对照', expect: 'unchanged',
        name: '只在**已归档**版本段的末尾追加一行散文（归档族只增不改 ⇒ 读数应逐字不变）',
        apply(M, c) {
          if (!c.archiveDoc) throw new Error('docs/changelog/ 里没有归档版本段，这一条测不了');
          return M.append(c.archiveDoc, '（变异对照：这一行不含任何数字与版本段标记，门禁读数应与基线逐字相同）');
        }
      },
      {
        id: 'G8-h2', kind: '无害对照', expect: 'unchanged',
        name: '只在 `.review/` 里写一份**非文档**工作产物（工作产物区任意文件都允许 ⇒ 读数应逐字不变）',
        // ⚠️ 刻意用 `.txt` 而不是 `.md`：`collectDocs()` 会把 `.review/*.md` 也算进"有家的文档"，
        // 于是成功行里的份数从 N 变 N+1 —— 那不是"门禁动了"，而是**这条对照本来就会动一个读数**。
        // 选 `.txt` 才能把"工作产物区的豁免"这一件事单独隔出来测。
        apply: (M) => M.write('.review/PROBE-T4-HARMLESS.txt',
          '变异对照：工作产物区的一份稿子，不该动任何判定。\n')
      },
      {
        id: 'G8-neg', judgment: '⑦', kind: '负对照', expect: 'escape', reason: /\[代码未入档\]/,
        name: '先把门禁**钝化**（副本里 `checkModuleCoverage` 直接 return []）再注入 G8-7 的未入档模块 ⇒ 必须报"没拦下"',
        apply(M, c) {
          M.edit('scripts/docs-registry-check.js', (s) => s.replace(
            'function checkModuleCoverage(root) {\n  const problems = [];',
            'function checkModuleCoverage(root) {\n  const problems = [];\n'
            + '  if (1) return problems;   // 负对照：门禁被钝化'));
          return M.write(c.moduleProbe, '// 变异注入：一个谁也没登记过的 src 模块\n');
        }
      }
    ]
  },

  /* ---------------------------- F3（**产品级**，不在门禁之列） ----------------------------
   * 来源：`SPEC.md` §3.4 的 F-3 第一增量 —— 把 `src/pdf-text.js` 的 4 个阈值做成产品级变异体。
   * 判据两侧（缺一条这批就不算数）：**该红的** 4 个阈值各改一格 ⇒ `tests/pdf-text.test.js`
   * 必须变红、且红的是**行为断言**；**该绿的** 不改 / 只改注释 ⇒ 全绿；**不是恒真** 负对照
   * （改阈值 + 把这组断言整体 `describe.skip`）⇒ 必须如实报"没拦下"。
   *
   * 边界（如实标注，别把它读成"产品都被测过了"）：
   *   · **产品级只覆盖 `tests/pdf-text.test.js` 这一份 / `src/pdf-text.js` 的这 4 个阈值**；
   *     不代表产品整体行为（那仍靠 G3/G4/G5）。
   *   · 它**不是门禁**：`code` 用 `F3`（功能号），不是 `G*`/`S*`/`V*` 那套门禁编号。
   *   · 一次要跑 7 遍 vitest（基线 + 6 条变体，实测 ≈12–15 s）⇒ **故意不进 `npm test`**：
   *     `scripts/verify.js` 的 G3 那一步是整链预算最紧的一段（预算值以 `STEPS` 为准，本批现读 69 s），
   *     把它塞进 `npm test` 就是给全链造一个新红源 ✗。单跑：`node scripts/mutate-gates.js --only=pdf-thresholds`。
   * ------------------------------------------------------------ */
  {
    id: 'pdf-thresholds', code: 'F3',
    title: 'PDF 纯函数阈值（产品级：改阈值 ⇒ 单测必须红）',
    script: PDF_SRC,
    watch: [PDF_TEST],
    args: [],
    /* 外挂 runner：跑**真仓**那份 vitest（副本里没有 node_modules），cwd = 副本，报告落在副本里。
     * ⚠️ 形状是 `node <真仓>/node_modules/vitest/vitest.mjs run …`，**不是**直接 spawn 那个 `.mjs`：
     *  2026-10-22 实测 Windows 上 `spawnSync(<...>/vitest.mjs, …)` 返回 **EFTYPE**
     *  （CreateProcess 不认这个文件类型）⇒ `exec.file` 只能是 node，脚本路径放 `args[0]`。
     *  与两份设计验证脚本（`.review/20261022-r2F变异/probe-mirror.js`）的实测写法一致。 */
    exec: {
      file: process.execPath,
      args: [path.join(REPO, 'node_modules', 'vitest', 'vitest.mjs'),
        'run', PDF_TEST, '--reporter=json', '--outputFile=<mirror>/.vitest-out.json']
    },
    seam: '**产品级，不是门禁**：靶子 = `tests/pdf-text.test.js` 这一份单测；变异注在**副本**的 '
      + '`src/pdf-text.js` 上（4 个阈值常量），由真仓的 vitest（外挂 runner、cwd = 副本）跑那份单测 ⇒ '
      + '判据是"改阈值 ⇒ 行为断言必须红"，不是"常量值被改了"。只覆盖这 4 个阈值 + 这一份测试文件，'
      + '**不代表产品整体行为**（产品行为仍靠 G3/G4/G5）。',
    /** 副本前置（在**取基线之前**跑）：给副本补一条指向真仓 `node_modules` 的**目录联接（junction）**。
     *  ⚠️ 为什么非要它：ESM 的**裸包名解析不认 `NODE_PATH`** —— 副本没有 `node_modules` 时
     *  vitest / `pdfjs-dist` 直接 `ERR_MODULE_NOT_FOUND`（实测；见 `.review/20261022-r2F变异/probe-mirror.js`
     *  与 `probe-mutants.js`：补上联接后基线 **38/38 全绿、1776 ms**）。Windows 建 junction 不需要管理员。
     *  ⚠️ 收尾必须**先 unlink 这条联接**再删副本目录（`rmSync(recursive)` 跨 junction 的行为依平台/实现而异，
     *  万一跟进去就是在删真仓的 `node_modules`）—— 清理与哨兵核对在 `buildReport()` 的 `finally` 里。
     *  用裸 `fs`、**不走 `M.write()`**：它属于**副本构造**，必须活过每一次 `restore()`。 */
    prepareMirror(M) {
      const link = path.join(M.root, 'node_modules');
      if (fs.existsSync(link)) return [];
      fs.symlinkSync(path.join(REPO, 'node_modules'), link, 'junction');
      return [link + ' → ' + path.join(REPO, 'node_modules') + '（目录联接；收尾先 unlink 再删副本）'];
    },
    fingerprint: vitestFingerprint,
    /** 靶点 = 4 个阈值在副本源码里的**字面量原文**（现读；本文件不抄 `1.15` / `0.10` 这类会漂的值）。 */
    discover(M) {
      const src = M.read(PDF_SRC);
      const values = {};
      PDF_THRESHOLDS.forEach((name) => {
        const m = new RegExp('^\\s*const ' + name + ' = ([0-9.]+);', 'm').exec(src);
        if (!m) throw new Error('副本的 ' + PDF_SRC + ' 里找不到阈值 ' + name + '（靶点没找对）');
        values[name] = m[1];
      });
      return { values };
    },
    variants: [
      {
        id: 'F3-1', kind: '改产品阈值', expect: 'caught',
        reason: /FAIL: .*与正文\*\*同字号\*\*的 `2\.1 xxx` 靠编号成立/,
        name: 'MIN_TITLE_FACTOR → 1.0（"字号显著大于基准"的门槛塌掉 ⇒ 与正文同字号的编号行也被当标题；'
          + '期望红的是"同字号的 2.1 靠编号成立"那条**行为**断言）',
        apply: (M, c) => mutateThreshold(M, c, 'MIN_TITLE_FACTOR', '1.0')
      },
      {
        id: 'F3-2', kind: '改产品阈值', expect: 'caught',
        reason: /FAIL: .*行距 ≤ 1\.8× 并成一段/,
        name: 'PARA_FACTOR → 1.0（"段中断"判据塌掉 ⇒ 该并的段不再并；期望红的是"行距 ≤ 1.8× 并成一段"）',
        apply: (M, c) => mutateThreshold(M, c, 'PARA_FACTOR', '1.0')
      },
      {
        id: 'F3-3', kind: '改产品阈值', expect: 'caught',
        reason: /FAIL: .*半数十页以上重复的行被剔/,
        name: 'EDGE_LINES → 0（首尾候选面空掉 ⇒ 页眉页脚不再被剔；期望红的是"半数十页以上重复的行被剔"）',
        apply: (M, c) => mutateThreshold(M, c, 'EDGE_LINES', '0')
      },
      {
        id: 'F3-4', kind: '改产品阈值', expect: 'caught',
        reason: /FAIL: .*★ 判据①：21pt 那一级\*\*在\*\*/,
        name: 'SIZE_GUARD_TOL → 10（字号簇容差大到把 21pt 与 9pt 归成一簇 ⇒ 封面大标题被当页眉；'
          + '期望红的是"判据①：21pt 那一级在"这条**行为**断言）',
        apply: (M, c) => mutateThreshold(M, c, 'SIZE_GUARD_TOL', '10')
      },
      {
        id: 'F3-h', kind: '无害对照', expect: 'unchanged',
        name: '只改 `src/pdf-text.js` 里 `LINE_FACTOR` 那句**注释**（一个值都不动）⇒ 读数必须逐字不变',
        apply(M) {
          const from = '（Calibre 的 LINE_FACTOR：抄方法 ✓ 没抄代码 ✗） */';
          const to = '（Calibre 的 LINE_FACTOR：抄方法 ✓ 没抄代码 ✗；变异对照：只改这句注释、一个值都没动） */';
          return M.edit(PDF_SRC, (s) => {
            if (s.indexOf(from) < 0) throw new Error('靶点没找对：找不到 LINE_FACTOR 那句注释');
            return s.replace(from, to);
          });
        }
      },
      {
        id: 'F3-neg', kind: '负对照', expect: 'escape', reason: /FAIL: .*★ 判据①：21pt 那一级\*\*在\*\*/,
        name: '先把守护 `SIZE_GUARD_TOL` 的那一组断言**整体** `describe.skip`，再改这个阈值 ⇒ 必须报"没拦下"'
          + '（⚠️ 不许只 skip 一半：本批实测同类变异 `PARA_FACTOR`→1.0 有 **4 条失败用例、分散在 4 个 describe**'
          + '（段 / 标题候选 / 端到端 / 夹具自检）⇒ 只 skip 一组仍会红，那会把"工具没在瞎报"这件事测错）',
        apply(M, c) {
          mutateThreshold(M, c, 'SIZE_GUARD_TOL', '10');
          const from = "describe('字号守卫（F2）";
          const to = "describe.skip('字号守卫（F2）";
          return M.edit(PDF_TEST, (s) => {
            if (s.indexOf(from) < 0) throw new Error('靶点没找对：' + PDF_TEST + ' 里找不到 ' + from);
            return s.replace(from, to);
          });
        }
      }
    ]
  }
];

/** 真仓的门禁模块（`require` 零副作用 —— 每份门禁都带 `require.main === module` 守卫，
 *  所以本工具能借它们的**导出**在现场找靶点，而不是另抄一份口径）。 */
function realModule(rel) { return require(path.join(REPO, rel)); }

/* ===============================================================
 * 副本收尾：拆 `node_modules` 目录联接 + 核对真仓哨兵
 * =============================================================== */
/** 真仓 `node_modules` 的**哨兵**（两份都必须在；读数进报告的 `mirror.junction.sentinel*`）。
 *  为什么挑这两个：产品级靶子同时要用 vitest（runner）与 `pdfjs-dist`（`tests/pdf-text.test.js`
 *  最后一条用例真的解析一份 PDF）—— 若"跨 junction 删除"发生，最先消失的就是它们。 */
const NODE_MODULES_SENTINELS = ['node_modules/vitest/package.json', 'node_modules/pdfjs-dist/package.json'];

/** 拆掉副本里那条 `node_modules` 联接，并给出"真仓没被删"的取证读数。
 *  ⚠️ 只在**副本**上动手：`lstat` 判"是不是联接"，不是联接就**不删**（并把原因如实记下来）。
 *  ⚠️ 拆前/拆后各核一次哨兵 —— 两次都 true 才说明跨 junction 删除没有发生。 */
function removeMirrorJunction(mirrorRoot) {
  const link = path.join(mirrorRoot, 'node_modules');
  const sentinel = () => NODE_MODULES_SENTINELS.map((rel) => ({ rel, ok: fs.existsSync(path.join(REPO, rel)) }));
  const rec = { link, existed: false, unlinked: false, sentinelBefore: sentinel(), sentinelAfter: null, note: null };
  try {
    const st = fs.lstatSync(link);
    rec.existed = true;
    if (st.isSymbolicLink()) { fs.unlinkSync(link); rec.unlinked = true; }
    else rec.note = '副本里的 node_modules 不是联接（意外：本工具的 prepareMirror 只会造联接）⇒ 不删';
  } catch (e) {
    if (e && e.code !== 'ENOENT') rec.note = '拆联接失败：' + ((e && e.message) || e);
  }
  rec.sentinelAfter = sentinel();
  return rec;
}

/* ===============================================================
 * 主流程
 * =============================================================== */
function sha256(p) {
  try { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex').slice(0, 16); }
  catch (e) { return null; }
}

function firstLine(out, re) {
  if (re) {
    const hit = String(out).split('\n').find((l) => re.test(l));
    if (hit) return hit.trim().slice(0, 150);
  }
  const bad = String(out).split('\n').find((l) => /✗|失败|错误|Error/.test(l));
  return (bad || String(out).split('\n').filter(Boolean).slice(-1)[0] || '').trim().slice(0, 150);
}

function summarize(variants) {
  const s = { total: variants.length, caught: 0, escaped: 0, asExpected: 0, falseAlarm: 0, untested: 0, silent: 0 };
  variants.forEach((v) => { s[v.verdict] = (s[v.verdict] || 0) + 1; });
  s.arithmeticOk = s.total === s.caught + s.escaped + s.asExpected + s.falseAlarm + s.untested + s.silent;
  return s;
}

function buildReport() {
  const args = process.argv.slice(2);
  const opt = {
    json: args.includes('--json'),
    strict: args.includes('--strict'),
    keep: args.includes('--keep'),
    out: (args.find((a) => a.startsWith('--out=')) || '').slice(6) || null,
    only: (args.find((a) => a.startsWith('--only=')) || '').slice(7)
  };
  const log = (s) => { if (!opt.json) process.stdout.write(s + '\n'); else process.stderr.write(s + '\n'); };

  const selected = GATES.filter((g) => !opt.only || opt.only.split(',').map((x) => x.trim()).includes(g.id));
  const report = {
    tool: 'scripts/mutate-gates.js',
    generatedAt: new Date().toISOString(),
    repo: REPO,
    mode: { only: opt.only || '(全部)', strict: !!opt.strict, keep: !!opt.keep },
    envError: null,
    mirror: { dir: '(已自清)', copiedFiles: 0, ms: 0, junction: null },
    unitTestsPin: null,
    repoHashesBefore: null, repoHashesAfter: null, repoUnchanged: null,
    gates: [], summary: null, selfCheck: null,
    knownGaps: [
      // ⚠️ 这里**刻意不写"几个门禁"**：写死过一次（"只测这六个门禁"），而 V2 当时根本不在册 ——
      // 那种自述会先于代码腐坏（判分口径的权威副本是上面的 GATES 数组 + 运行时那行"被判的门禁："）
      '在册门禁 = `GATES` 里那几条：G9 / S1 / S2 / G6+G7 / V1 / V2 / G8；'
        + '其余（G1·G2·G3·G4·G5·S3）未测（要起 Electron 或跑全链）',
      '此外有 **1 条产品级**条目（`F3` `pdf-thresholds`，**不是门禁**）：它改的是产品源文件的阈值、判据是产品单测。'
        + '⚠️ 口径如实：**产品级只覆盖 `tests/pdf-text.test.js` 这一份 / `src/pdf-text.js` 的 4 个阈值**，'
        + '**不代表产品整体行为**（产品行为仍靠 G3/G4/G5）',
      '变体是**手工挑的**（每个门禁 ≥2 条真变异 + 1 无害对照 + 1 负对照；G8 例外：每条判定各一条）：'
        + '能回答"这几类破坏拦不拦"，除 G8 外回答不了覆盖率'
        + '（**这里刻意不写"几条"**：那个数会随加变体而漂，现成读数看上面的"变异体 N"汇总行）',
      '产品级那一条的副作用（实测，不猜）：副本里的 `node_modules` 是**指向真仓的目录联接** ⇒ vitest 会往'
        + '真仓 `node_modules/.vite` 写依赖缓存（本批读数：该目录**已存在**；在真仓直接跑 `npm test` 也会建它）。'
        + '它不是受管文件、不在 `repoHashes` 面内、也不被 git 跟踪。'
        + '报告里 `mirror.junction` 记着拆联接前后的真仓哨兵核对读数'
    ]
  };

  if (!selected.length) { report.envError = '--only 没有选中任何门禁'; return report; }

  /** 哈希面 = 每个条目的 `script` + `watch`（产品靶子有 `watch`）+ `docs/RULES.md`。
   *  ⚠️ 用 `GATES`（全部条目）而不是 `selected`：`repoUnchanged` 问的是"**真仓**有没有被这次体检碰过"，
   *  与"这次只跑哪几条"无关（`--only` 下漏掉别的文件就答不了这一问）。 */
  function hashedRelPaths() {
    const rels = [];
    GATES.forEach((g) => {
      rels.push(g.script);
      (g.watch || []).forEach((w) => rels.push(w));
    });
    rels.push('docs/RULES.md');
    return [...new Set(rels)];
  }

  report.repoHashesBefore = hashedRelPaths()
    .map((rel) => ({ rel, sha: sha256(path.join(REPO, rel)) }));

  let mirror = null;
  try {
    const t0 = Date.now();
    mirror = makeMirror();
    report.mirror.ms = Date.now() - t0;
    report.mirror.copiedFiles = countFiles(mirror.root);
    const M = makeMirrorApi(mirror.root);
    const pin = unitTestsPin(mirror.root);
    report.unitTestsPin = pin;
    const env = gateEnv(mirror.root, pin);
    log('== 门禁变异体检（scripts/mutate-gates.js）==');
    log('  真仓（只读）：' + REPO);
    log('  副本（可写）：' + mirror.root + '（' + report.mirror.copiedFiles + ' 个文件 / '
      + report.mirror.ms + ' ms；结束自清，除非 --keep）');
    log('  真值钉子：AI_MINDMAP_UNIT_TESTS=' + pin.unitTests + '（来源：' + pin.source + '）');
    log('  被判的门禁：' + selected.map((g) => g.code + ' ' + g.id).join(' · '));

    const allVariants = [];
    for (const g of selected) {
      log('');
      log('── ' + g.code + ' ' + g.title + '（' + g.script + '）──');
      log('   注在哪一层：' + g.seam);
      const row = { id: g.id, code: g.code, title: g.title, script: g.script, seam: g.seam, baseline: null, variants: [] };

      // **副本忠实性前置**：必须在**取基线之前**跑。它做的事是"把副本补全到门禁真正会读的样子"
      //（不是注入）—— 若留到 discover()（基线之后）才补，基线会被"副本不完整"染红，
      // 而那正是本工具最不该冒充成读数的东西（照纪律乙：红必须是新红）。
      // 用裸 `fs` 写、不走 `M.write()`：前置件属于**副本**，不该被 `restore()` 撤销。
      if (typeof g.prepareMirror === 'function') {
        try {
          const made = g.prepareMirror(M) || [];
          if (made.length) log('   副本前置（不是注入）：' + made.join('、'));
        } catch (e) {
          report.envError = '副本前置失败：' + g.id + '（' + ((e && e.message) || e) + '）';
          row.baseline = { exit: null, ms: 0, spawnError: report.envError };
          log('   ✗ ' + report.envError);
          report.gates.push(row);
          break;
        }
      }

      const base = runGate(mirror.root, g, env);
      if (base.spawnError || base.exit === null) {
        row.baseline = { exit: base.exit, ms: base.ms, spawnError: base.spawnError };
        report.envError = '门禁跑不起来：' + g.script + '（' + (base.spawnError || '超时/被杀') + '）';
        log('   ✗ 基线都跑不起来：' + report.envError);
        report.gates.push(row);
        break;
      }
      row.baseline = { exit: base.exit, ms: base.ms, head: firstLine(base.out, null) };
      log('   基线（未变异副本）：exit ' + base.exit + ' · ' + base.ms + ' ms'
        + (base.exit === 0 ? ' ✓' : ' ⚠ 基线本来就红（下面每条变体都要与它比"新原因"）')
        + ' ｜ ' + row.baseline.head);

      let ctx = null;
      try { ctx = g.discover ? g.discover(M, base) : {}; }
      catch (e) { ctx = null; report.gates.push(row); log('   ⚠ 靶点探测失败（本门禁全部记未测）：' + (e && e.message)); }
      row.discovered = ctx ? Object.keys(ctx).filter((k) => k !== 'rc') : null;

      for (const v of g.variants) {
        if (ctx === null) {
          const rec = { id: v.id, kind: v.kind, name: v.name, expect: v.expect, verdict: 'untested',
            note: '靶点探测失败（见上）', exit: null, ms: 0, evidence: null };
          row.variants.push(rec); allVariants.push(rec); continue;
        }
        let mut = null, applyError = null;
        try { v.apply(M, ctx); } catch (e) { applyError = (e && e.message) || String(e); }
        if (applyError) {
          const rec = { id: v.id, kind: v.kind, name: v.name, expect: v.expect, verdict: 'untested',
            note: '变异没落下去：' + applyError, exit: null, ms: 0, evidence: null };
          row.variants.push(rec); allVariants.push(rec);
          log('   [未测 ⚠] ' + v.id + ' ' + v.kind + '：' + v.name + '\n            ' + rec.note);
          M.restore();
          continue;
        }
        mut = runGate(mirror.root, g, env);
        const verdict = classify(v, base, mut);
        const rec = {
          id: v.id, kind: v.kind, name: v.name, expect: v.expect, verdict,
          reason: v.reason ? String(v.reason) : null,
          exit: mut.exit, ms: mut.ms,
          evidence: firstLine(mut.out, v.reason || null),
          note: mut.spawnError || null
        };
        row.variants.push(rec); allVariants.push(rec);
        const box = verdict === 'caught' || verdict === 'asExpected' ? '✓'
          : verdict === 'untested' ? '⚠' : '✗';
        log('   [' + VERDICT[verdict] + ' ' + box + '] ' + v.id + ' ' + v.kind + '：' + v.name);
        log('            期望 ' + v.expect + ' ｜ exit ' + mut.exit + '（基线 ' + base.exit + '）· ' + mut.ms + ' ms'
          + ' ｜ ' + (rec.evidence || '(无输出)'));
        M.restore();
      }
      report.gates.push(row);
    }

    report.summary = summarize(allVariants);
    const harmless = allVariants.filter((v) => v.expect === 'unchanged');
    const neg = allVariants.filter((v) => v.expect === 'escape');
    report.selfCheck = {
      harmlessTotal: harmless.length,
      harmlessAsExpected: harmless.filter((v) => v.verdict === 'asExpected').length,
      harmlessFalseAlarm: harmless.filter((v) => v.verdict === 'falseAlarm').length,
      negTotal: neg.length,
      negAsExpected: neg.filter((v) => v.verdict === 'asExpected').length,
      negFalseAlarm: neg.filter((v) => v.verdict === 'falseAlarm').length,
      note: '无害对照（只改注释/空白）必须"读数逐字不变"（否则记假红）；'
        + '负对照（先把门禁钝化再注入真违规）必须"没拦下"（否则记假红）——'
        + '两条一起证明本工具既会报拦下、也会报漏过，不是恒真。'
    };
  } catch (e) {
    report.envError = '体检中途失败：' + ((e && e.stack) || e);
  } finally {
    if (mirror && !opt.keep) {
      /* ⚠️ **先拆联接、再删副本**（顺序不可换）：`removeMirrorJunction()` 里 unlink 掉副本的
       * `node_modules` junction，并在拆前/拆后各核一次真仓哨兵 —— 两条读数进 `mirror.junction`。
       * 然后再 `rmSync(home)`：这时副本里已经没有指向真仓的联接了，跨 junction 删除的风险归零。 */
      report.mirror.junction = removeMirrorJunction(mirror.root);
      try { fs.rmSync(mirror.home, { recursive: true, force: true }); }
      catch (e) { process.stderr.write('⚠ 副本自清失败（请手工删）：' + mirror.home + '\n'); }
    } else if (mirror) {
      report.mirror.dir = mirror.root;
      /* `--keep` 不删副本 ⇒ 联接也留着（排查用）。**必须显式写出来**：它是一条指向真仓
       * `node_modules` 的联接，手工删这个目录前要先 unlink 它，否则可能连真仓一起删。 */
      report.mirror.junction = {
        link: path.join(mirror.root, 'node_modules'),
        kept: true, unlinked: false,
        note: '--keep：副本与联接都留着。手工删副本前**先** `fs.unlinkSync(<副本>/node_modules)` 再删目录'
      };
    }
  }

  report.repoHashesAfter = hashedRelPaths()
    .map((rel) => ({ rel, sha: sha256(path.join(REPO, rel)) }));
  report.repoUnchanged = JSON.stringify(report.repoHashesBefore) === JSON.stringify(report.repoHashesAfter);

  const exit = exitCodeFor(report, opt);
  report.exitCode = exit;
  return report;
}

function countFiles(dir) {
  let n = 0;
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(d, e.name));
      else n++;
    }
  })(dir);
  return n;
}

function printHuman(report) {
  const s = report.summary;
  console.log('');
  console.log('── 汇总 ──');
  if (s) {
    console.log('  变异体 ' + s.total + ' · 拦下 ' + s.caught + ' · 漏过 ' + s.escaped
      + ' · 符合预期 ' + s.asExpected + ' · 假红 ' + s.falseAlarm + ' · 未测 ' + s.untested
      + ' · 静默 ' + s.silent);
    console.log('  （自检：' + s.total + ' = ' + s.caught + '+' + s.escaped + '+' + s.asExpected + '+'
      + s.falseAlarm + '+' + s.untested + '+' + s.silent + ' '
      + (s.arithmeticOk ? '✓' : '✗ 账不平') + '）');
  }
  const escaped = [];
  report.gates.forEach((g) => g.variants.forEach((v) => { if (v.verdict === 'escaped') escaped.push(g.code + ' ' + v.id); }));
  if (escaped.length) {
    console.log('  ✗ 漏过（破坏没被拦住，点名）：' + escaped.join(' · '));
  } else if (s) {
    console.log('  ✓ 没有漏过');
  }
  const sc = report.selfCheck;
  if (sc) {
    console.log('');
    console.log('── 自证：本工具不是恒真 ──');
    console.log('  无害对照 ' + sc.harmlessTotal + ' 条 ⇒ 读数逐字不变 ' + sc.harmlessAsExpected
      + ' 条 · 假红 ' + sc.harmlessFalseAlarm + ' 条（只改注释/空白被报成"门禁动了"= 乱报 ✗）');
    console.log('  负对照 ' + sc.negTotal + ' 条 ⇒ 如实报"没拦下" ' + sc.negAsExpected
      + ' 条 · 假红 ' + sc.negFalseAlarm + ' 条（门禁被钝化后仍报"拦下"= 乱报 ✗）');
  }
  console.log('');
  console.log('  真仓未改：' + (report.repoUnchanged
    ? '✓ ' + (report.repoHashesBefore || []).length
      + ' 份文件（门禁脚本 + 产品靶子与其单测 + docs/RULES.md）的 sha256 前后一致'
    : '✗ 有文件被改动（这不该发生）'));
  const jn = report.mirror && report.mirror.junction;
  if (jn) {
    const ok = (list) => (list || []).every((s) => s.ok);
    console.log('  副本联接收尾：' + (jn.kept
      ? '⚠ 保留（--keep）：' + (jn.note || '')
      : (jn.unlinked ? '✓ 已先 unlink 再删副本' : '（本次没有建联接）')
        + ' ｜ 真仓哨兵 拆前 ' + (ok(jn.sentinelBefore) ? '✓' : '✗') + ' / 拆后 ' + (ok(jn.sentinelAfter) ? '✓' : '✗')
        + '（' + NODE_MODULES_SENTINELS.join(' · ') + '）' + (jn.note ? ' ｜ ' + jn.note : '')));
  }
  console.log('  未测/边界：');
  report.knownGaps.forEach((g) => console.log('    · ' + g));
  console.log('');
  console.log('  退出码 ' + report.exitCode + '：'
    + (report.exitCode === 2 ? '采不到真值/环境不齐'
      : report.exitCode === 1 ? '有漏过（--strict）'
        : '跑完并报出读数（默认只报告；--strict 时"有漏过/静默"才判红）'));
  if (report.envError) console.error('  ✗ ' + report.envError);
}

function main() {
  const report = buildReport();
  const json = process.argv.includes('--json');
  const outArg = (process.argv.slice(2).find((a) => a.startsWith('--out=')) || '').slice(6);
  if (json) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    if (outArg) fs.writeFileSync(outArg, JSON.stringify(report, null, 2) + '\n', 'utf8');
    process.exitCode = report.exitCode;
    return;
  }
  printHuman(report);
  if (outArg) {
    fs.writeFileSync(outArg, JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.log('  JSON 已落盘：' + outArg);
  }
  process.exitCode = report.exitCode;
}

module.exports = {
  GATES, VERDICT, classify, exitCodeFor, summarize, normalize, firstLine,
  makeMirror, makeMirrorApi, unitTestsPin, realModule, exitMain: main,
  runGate, vitestFingerprint, removeMirrorJunction, NODE_MODULES_SENTINELS,
  PDF_THRESHOLDS, PDF_SRC, PDF_TEST,
  MIRROR_PREFIX
};

if (require.main === module) main();
