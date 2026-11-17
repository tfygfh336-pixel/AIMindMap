#!/usr/bin/env node
/* ============================================================
 * scripts/probe-draft-shots.js —— 「小窗 11 项能力 · 真帧截图」探针（跑手）
 * ------------------------------------------------------------
 * 一条命令跑完：
 *
 *     node scripts/probe-draft-shots.js
 *     node scripts/probe-draft-shots.js --check      # 只验前置、打印将要执行的命令，不 spawn
 *
 * 它做四件事（都不碰产品代码、不碰真实 projects/**）：
 *   ① 把 `.review/20261105-小窗对齐画布/probe-domain.js` 临时拷成
 *      `scripts/smoke/98-probe-draft-shots.js`（冒烟只认 `NN-*.js` 这一种命名），**拷完当场验大小**；
 *   ② 用**独立临时 userData** 起一份 Electron：
 *      `electron . --smoke --no-sandbox --user-data-dir=<temp>`（`TEMP/TMP/TMPDIR` 也指到同一个临时目录）；
 *   ③ 探针在**主进程**里开草稿窗（菜单 `menu-new-draft`）→ 逐项滚动 → 读 DOM →
 *      `webContents.capturePage()` 取**真帧**，写进 `.review/20261105-小窗对齐画布/shots/`；
 *   ④ 打印逐项读数（PNG 尺寸 / 墨迹比 / DOM 谓词），并把 `readings.json` 留在 shots/ 旁边。
 *
 * ## 为什么这一版要重写「跑起来」这一段（2026-11-05 实测事故）
 * 上一版用 `spawnSync(..., timeout: 900000)`：**一旦子进程不吐字节也不退出，父进程就静默挂到超时**
 * （实测 15 分钟零输出、shots 空、临时域都没留痕、子进程也没起）。三个坑各有对策：
 *   · **看得见**：spawn 之前先打印**完整命令行 + cwd**；每个阶段打 `[stage] 拷贝域 / spawn / 等退出`；
 *   · **不许无限等**：改成异步 `spawn` + **空闲看门狗**（默认 60 s 内子进程一个新字节都没有 ⇒ 杀 +
 *     打印 exit code 与 stderr 尾部）＋硬上限（默认 15 min）；
 *   · **失败点要能指名**：拷贝域 / spawn / 等退出 三段各自有退出码，异常一律打 `FAIL@<段>`。
 *
 * 退出码（**分段**，便于一眼定位）：
 *   0  = 11 张 + 总览都拍到
 *   1  = 跑完了但**有缺项**（缺哪几项打在最后那张表里）
 *   2  = 前置不满足（探针主体不存在 / 找不到 electron）
 *   13 = **FAIL@拷贝域**（复制临时冒烟域失败或复制后大小不符）
 *   14 = **FAIL@spawn**（子进程起不来：`spawn` 抛错或 `error` 事件）
 *   15 = **FAIL@等退出·空闲超时**（60 s 无任何输出 ⇒ 已杀）
 *   16 = **FAIL@等退出·硬超时**（整体超过 15 min ⇒ 已杀）
 *   17 = **FAIL@等退出**（子进程自己以非 0 退出）
 *
 * 调试开关：`--idle-ms=<n>` 改空闲阈值、`--hard-ms=<n>` 改硬上限、`--keep-domain` 保留临时域文件
 * （默认无论成败都删；残留的**自家**临时域会在下次开跑时被识别并清掉，别人的 `98-*` 一律拒绝覆盖）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const SG = require('./sync-guard.js');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DOMAIN_SRC = path.join(ROOT, '.review', '20261105-小窗对齐画布', 'probe-domain.js');
const DOMAIN_DEST = path.join(ROOT, 'scripts', 'smoke', '98-probe-draft-shots.js');
const SHOT_DIR = path.join(ROOT, '.review', '20261105-小窗对齐画布', 'shots');
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');

/* ---------------- 参数 ---------------- */
const ARGS = process.argv.slice(2);
const hasFlag = (name) => ARGS.indexOf(name) >= 0;
const numArg = (name, dflt) => {
  const hit = ARGS.filter((a) => a.indexOf(name + '=') === 0)[0];
  const v = hit ? Number(hit.split('=')[1]) : NaN;
  return Number.isFinite(v) && v > 0 ? v : dflt;
};
const CHECK_ONLY = hasFlag('--check');
const KEEP_DOMAIN = hasFlag('--keep-domain') || process.env.MM_PROBE_KEEP_DOMAIN === '1';
const IDLE_MS = numArg('--idle-ms', 60000);        // 子进程 60 s 一个字节都没有 ⇒ 认为卡死
const HARD_MS = numArg('--hard-ms', 900000);       // 整体硬上限 15 min

const t0 = Date.now();
const stamp = () => {
  const s = Math.round((Date.now() - t0) / 100) / 10;
  return '[+' + String(s).padStart(6, ' ') + 's]';
};
/** 每个阶段都打一行：日志里"最后一行 stage"就是失败点 */
function stage(name, extra) {
  console.log(stamp() + ' [stage] ' + name + (extra === undefined ? '' : ' — ' + extra));
}
/** 删临时目录：**重试 6 次**（冒烟沙箱的句柄是异步放的，一次 rmSync 常 EPERM）；
 *  仍删不掉就**响亮打出来** —— 留在 `.review` 下的残壳会让全仓扫描的门禁判红，这个必须让人看见。 */
function cleanupTmp() {
  for (let i = 1; i <= 6; i++) {
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* 再试 */ }
    if (!fs.existsSync(TMP)) { console.log(stamp() + ' [probe] 临时目录已删：' + TMP); return true; }
    try { require('child_process').execSync('timeout /t 0 /nobreak >nul 2>nul', { stdio: 'ignore' }); } catch (e) { /* 无所谓 */ }
  }
  console.log(stamp() + ' [probe] ⚠ 临时目录删不掉（句柄未放）：' + TMP);
  console.log(stamp() + ' [probe] ⚠ 它会让全仓扫描的门禁判红 —— 请手动删掉这个目录再跑门禁');
  return false;
}
function failAt(stageName, msg, code) {
  console.error(stamp() + ' [FAIL@' + stageName + '] ' + msg);
  process.exit(code);
}

/* ---------------- ① 前置 ---------------- */
if (!fs.existsSync(DOMAIN_SRC)) failAt('前置', '找不到探针主体：' + DOMAIN_SRC, 2);
if (!fs.existsSync(ELECTRON)) failAt('前置', '找不到 electron 可执行文件：' + ELECTRON, 2);

/* 仓库里本来就有个 98-* 的话：**内容与我们这份探针逐字节相同** ⇒ 上一次跑残留的自家临时域，清掉继续；
 * 内容不同 ⇒ 是别人的断言文件，**拒绝覆盖**（别把别人的断言踩掉）。 */
if (fs.existsSync(DOMAIN_DEST)) {
  let same = false;
  try { same = fs.readFileSync(DOMAIN_DEST, 'utf8') === fs.readFileSync(DOMAIN_SRC, 'utf8'); } catch (e) { same = false; }
  if (!same) failAt('前置', 'scripts/smoke/98-probe-draft-shots.js 已存在且**内容不同** —— 不覆盖别人的断言文件（先确认/删掉它）', 2);
  if (!KEEP_DOMAIN) {
    fs.rmSync(DOMAIN_DEST, { force: true });
    stage('前置', '清掉上次残留的自家临时域 98-probe-draft-shots.js');
  }
}

/* 临时目录：userData 与 TMP 都指到这里 ⇒ 默认 profile（可能是老板正在用的那份）一个字节都不碰 */
/* 临时根落点（2026-11-05 实测定稿：三个落点都试过）：
 *   ✗ shell 的 `os.tmpdir()`（DSH 自己的临时夹）→ electron 子进程在里面 kdtemp 报 **EPERM**
 *     （`main.js:283` 的冒烟沙箱建不出来 ⇒ "App threw an error during load" 之后**不退出**）—— 上一版
 *     15 分钟零输出的真因。
 *   ✗ 真实 `%LOCALAPPDATA%\Temp` → 同样在载荷期抛错（本会话对子进程的临时夹写得进去、electron 建子目录却不成）。
 *   ✓ **工程的 `.review/**` 下** → 实测能跑通（本目录树刚被父进程写过，ACL 证明可写）。
 *   ⇒ 代价：冒烟沙箱偶尔删不掉（句柄未放）时会留残壳，而残壳会让 `docs-registry` 那种**全仓扫描**的门禁
 *     被判红。所以：① 每次跑完**重试删除** TMP；② 删不干净就**响亮打出来**（路径 + 让它自己删），
 *     绝不静默留一堆扫不动的目录。 */
let TMP = '';
let TMP_WHERE = '';
try {
  TMP = fs.mkdtempSync(path.join(SHOT_DIR, '..', '.probe-tmp-'));
  TMP_WHERE = '（工程 .review 下；跑完会重试删除）';
} catch (e) {
  TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-probe-draft-'));
  TMP_WHERE = '（回落：DSH 临时夹 —— 注意本机实测 electron 在该处会 EPERM）';
}
const USER_DATA = path.join(TMP, 'userdata');
const LOG_FILE = path.join(TMP, 'probe.log');
fs.mkdirSync(USER_DATA, { recursive: true });
fs.mkdirSync(SHOT_DIR, { recursive: true });

const CHILD_ARGV = ['.', '--smoke', '--no-sandbox', '--user-data-dir=' + USER_DATA];
const CHILD_ENV = Object.assign({}, process.env, {
  SMOKE_ONLY: '98-probe-draft-shots',      // 只跑本探针那一个域（冒烟会自动并入 01-* 预热）
  MM_PROBE_SHOTS_DIR: SHOT_DIR,            // 帧写哪里（绝对路径，别让子进程按自己的 cwd 猜）
  TEMP: TMP, TMP: TMP, TMPDIR: TMP          // 子进程的临时目录也隔离（死亡壳清扫逻辑会扫 %TEMP%）
});

/* ★ ② 要的第一样：**spawn 之前**就把完整命令行与 cwd 打出来 */
console.log(stamp() + ' [probe] cwd  = ' + ROOT);
console.log(stamp() + ' [probe] cmd  = ' + JSON.stringify([ELECTRON].concat(CHILD_ARGV)));
console.log(stamp() + ' [probe] env  = ' + JSON.stringify({ SMOKE_ONLY: '98-probe-draft-shots', MM_PROBE_SHOTS_DIR: SHOT_DIR, TEMP: TMP }));
console.log(stamp() + ' [probe] userData = ' + USER_DATA + '（独立临时目录' + TMP_WHERE + '）');
console.log(stamp() + ' [probe] shots = ' + SHOT_DIR);
console.log(stamp() + ' [probe] 看门狗 = 空闲 ' + Math.round(IDLE_MS / 1000) + 's / 硬上限 ' + Math.round(HARD_MS / 1000) + 's');

if (CHECK_ONLY) {
  stage('--check', '前置全过；**不 spawn**。去掉 --check 就是正式跑');
  process.exit(0);
}

/* ---------------- ①.5 spawn 能力自检（先分清"是环境不让起进程"还是"electron 的问题"） ----------------
 * 上一版零输出的教训：分不清是"我们没接好"还是"这台机器的会话不允许起子进程"。
 * 这里起一个**最小子进程**（同一个 node），要它在 8 s 内吐出一行；超时/失败 ⇒ 明确报"环境不让 spawn"。
 * 用异步 spawn + 杀，不用 spawnSync —— 同步版一旦卡住，外面看到的就是"什么都没发生"（那正是上一版的症状）。 */
async function preflightSpawn() {
  return new Promise((resolve) => {
    let out = '';
    let child = null;
    const t = setTimeout(() => {
      try { child && child.kill(); } catch (e) { /* 忽略 */ }
      resolve({ ok: false, why: '8 s 内没有输出（像是会话不允许起子进程）' });
    }, 8000);
    try {
      child = spawn(process.execPath, ['-e', 'console.log("PREFLIGHT_OK")'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      clearTimeout(t);
      resolve({ ok: false, why: 'spawn 抛错：' + ((e && e.message) || e) });
      return;
    }
    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.stderr.on('data', (d) => { out += d.toString('utf8'); });
    child.on('error', (e) => { clearTimeout(t); resolve({ ok: false, why: 'error 事件：' + ((e && e.message) || e) }); });
    child.on('exit', (code) => {
      clearTimeout(t);
      const ok = code === 0 && out.indexOf('PREFLIGHT_OK') >= 0;
      resolve({ ok: ok, why: ok ? '' : ('exit=' + code + ' 输出=' + JSON.stringify(out.slice(0, 200))) });
    });
  });
}

(async function main() {
const pf = await preflightSpawn();
stage('spawn 能力自检', pf.ok ? 'ok（最小子进程 8 s 内吐了字节）' : '**失败** —— ' + pf.why);
if (!pf.ok) {
  failAt('spawn 能力', '这台机器/这个会话起不了子进程 ⇒ electron 一定也起不来。先解决环境，再跑本探针。', 14);
}

/* ---------------- ② 拷贝临时冒烟域（失败点=拷贝域） ---------------- */
let domainCopied = false;
try {
  SG.copyGuarded(DOMAIN_SRC, DOMAIN_DEST);
  if (!fs.existsSync(DOMAIN_DEST)) throw new Error('复制后文件不存在：' + DOMAIN_DEST);
  const a = fs.statSync(DOMAIN_SRC).size;
  const b = fs.statSync(DOMAIN_DEST).size;
  if (a !== b) throw new Error('复制后大小不符：src=' + a + ' B / dest=' + b + ' B');
  domainCopied = true;
  stage('拷贝域', 'ok（' + b + ' B）→ ' + DOMAIN_DEST);
} catch (e) {
  failAt('拷贝域', (e && e.message) || String(e), 13);
}

/* ---------------- ③ spawn（失败点=spawn） ---------------- */
stage('spawn', '起 electron…');
const logFd = fs.openSync(LOG_FILE, 'a');
let child = null;
try {
  child = spawn(ELECTRON, ['--headless-control'].concat(CHILD_ARGV), {
    cwd: ROOT, env: CHILD_ENV, windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
} catch (e) {
  fs.closeSync(logFd);
  if (domainCopied && !KEEP_DOMAIN) { try { fs.rmSync(DOMAIN_DEST, { force: true }); } catch (e2) { /* 忽略 */ } }
  failAt('spawn', 'spawn 抛错：' + ((e && e.message) || e), 14);
}
stage('spawn', 'pid=' + child.pid);

/* 子进程输出：**边写日志边留尾部**（看门狗超时要打印 stderr 尾部） */
let lastActivity = Date.now();
let tail = '';
const MAX_TAIL = 16000;
const onChunk = (buf) => {
  if (!buf || !buf.length) return;
  lastActivity = Date.now();
  try { fs.writeSync(logFd, buf); } catch (e) { /* 日志写不进去不影响主流程 */ }
  tail = (tail + buf.toString('utf8')).slice(-MAX_TAIL);
  /* 把探针自己的行**实时**转出来（否则外面看起来像"什么都没发生"） */
  buf.toString('utf8').split(/\r?\n/).forEach((l) => {
    if (/^\[probe\]|^==== |^SMOKE |^\[smoke\]|FAIL|THREW|Uncaught|TypeError/.test(l)) console.log(stamp() + ' [child] ' + l.slice(0, 400));
  });
};
child.stdout.on('data', onChunk);
child.stderr.on('data', onChunk);

let exited = null;           // {code, signal}
let killReason = '';         // 'idle' | 'hard' | 'fatal' | ''
/* **载荷期致命错误 ⇒ 立刻杀**，不要等 45/60 s 空闲超时：实测踩到过一次
 * "App threw an error during load / EPERM: mkdtemp"——electron 打完这段就**不退出**，
 * 看起来与"还在跑"一模一样。命中这些模式就当场收，并把原因记成 fatal。 */
const FATAL_PATTERNS = [
  /App threw an error during load/,
  /An unhandled exception occurred/,
  /Cannot find module /,
  /EPERM: operation not permitted/,
  /EACCES: permission denied/,
  /Uncaught Exception/i
];
const checkFatal = (text) => {
  if (!text || killReason) { /* 已经处理过 */ }
  const hit = FATAL_PATTERNS.filter((re) => re.test(text))[0];
  if (hit && !killReason && !exited) {
    killReason = 'fatal';
    stage('等退出', '检测到载荷期致命错误（' + String(hit) + '）⇒ 立刻杀子进程，不等空闲超时');
    try { child.kill(); } catch (e) { /* 忽略 */ }
    setTimeout(() => { try { child.kill('SIGKILL'); } catch (e) { /* 忽略 */ } }, 2000);
  }
};
const onChunkBoth = onChunk;
const onChunkFatal = (buf) => { onChunkBoth(buf); try { checkFatal(buf.toString('utf8')); } catch (e) { /* 忽略 */ } };
child.stdout.removeAllListeners('data');
child.stderr.removeAllListeners('data');
child.stdout.on('data', onChunkFatal);
child.stderr.on('data', onChunkFatal);

child.on('error', (e) => {
  fs.closeSync(logFd);
  failAt('spawn', '子进程 error 事件：' + ((e && e.message) || e), 14);
});
child.on('exit', (code, signal) => { exited = { code: code, signal: signal }; });

/* ---------------- ④ 等退出（失败点=等退出；带空闲看门狗） ---------------- */
const done = new Promise((resolve) => {
  const timer = setInterval(() => {
    if (exited) { clearInterval(timer); resolve(); return; }
    const idle = Date.now() - lastActivity;
    if (idle > IDLE_MS && !killReason) {
      killReason = 'idle';
      stage('等退出', '空闲 ' + Math.round(idle / 1000) + 's 无任何输出 ⇒ 杀掉子进程（pid=' + child.pid + '）');
      try { child.kill(); } catch (e) { /* 已经没了 */ }
      setTimeout(() => { try { child.kill('SIGKILL'); } catch (e) { /* 忽略 */ } }, 3000);
    } else if (Date.now() - t0 > HARD_MS && !killReason) {
      killReason = 'hard';
      stage('等退出', '整体超过 ' + Math.round(HARD_MS / 1000) + 's ⇒ 杀掉子进程（pid=' + child.pid + '）');
      try { child.kill(); } catch (e) { /* 忽略 */ }
      setTimeout(() => { try { child.kill('SIGKILL'); } catch (e) { /* 忽略 */ } }, 3000);
    }
  }, 500);
  child.on('exit', () => { clearInterval(timer); setTimeout(resolve, 300); });   // 等 300ms 把残余输出冲干净
});
stage('等退出', '等子进程结束（这段最长会等到 ' + Math.round(HARD_MS / 1000) + 's）');

await done;
  try { fs.closeSync(logFd); } catch (e) { /* 忽略 */ }
  /* ③ 要的第三样：**退出点**与 exit code / stderr 尾部一并打出来 */
  const code = exited ? exited.code : null;
  stage('等退出', '结束 exit=' + JSON.stringify({ code: code, signal: exited ? exited.signal : null })
    + (killReason ? ' ｜ 我方杀掉（' + killReason + ' 超时）' : ''));
  console.log(stamp() + ' [probe] log = ' + LOG_FILE + '（' + (() => { try { return fs.statSync(LOG_FILE).size; } catch (e) { return '?'; } })() + ' B）');
  if (killReason || code !== 0) {
    console.log('---- stderr/stdout 尾部（最后 ' + Math.min(tail.length, 4000) + ' 字符）----');
    console.log(tail.slice(-4000) || '(子进程一个字节都没输出 —— 这就是"看起来什么都没发生"的现场)');
  }
  if (domainCopied && !KEEP_DOMAIN) {
    try { fs.rmSync(DOMAIN_DEST, { force: true }); } catch (e) { /* 删不掉就留着，最后会报 */ }
  }
  if (killReason === 'fatal') failAt('等退出·载荷期致命错误', '子进程在载荷阶段抛错（见上面的 stdout/stderr 尾部），我方已杀', 18);
  if (killReason === 'idle') failAt('等退出·空闲超时', '子进程 ' + Math.round(IDLE_MS / 1000) + 's 无任何输出（已杀）', 15);
  if (killReason === 'hard') failAt('等退出·硬超时', '整体超过 ' + Math.round(HARD_MS / 1000) + 's（已杀）', 16);
  if (code !== 0) failAt('等退出', '子进程以 exit=' + code + ' 退出（不是 0）', 17);

  /* ---------------- ⑤ 结果表（**以盘上的文件为准**，不信报文） ---------------- */
  const files = fs.readdirSync(SHOT_DIR).filter((f) => /\.png$/.test(f)).sort();
  const statSize = (f) => { try { return fs.statSync(path.join(SHOT_DIR, f)).size; } catch (e) { return null; } };
  let readings = null;
  try { readings = JSON.parse(fs.readFileSync(path.join(SHOT_DIR, 'readings.json'), 'utf8')); } catch (e) { readings = null; }
  const byName = new Map();
  if (readings && Array.isArray(readings.items)) readings.items.forEach((it) => byName.set(it.file, it));

  console.log('---- PNG 清单（' + files.length + ' 个）----');
  const missing = [];
  files.forEach((f) => {
    const it = byName.get(f);
    const px = it ? (it.png.w + 'x' + it.png.h) : '?';
    const ink = it ? (it.ink && it.ink.ratio) : '?';
    const more = it ? ('  形状=' + (it.read.shapeAttr || '-') + ' 块=' + (it.read.blockKind || '无') + ' 图=' + (it.read.svgDataChart || '-')
      + (it.blank ? '  ⚠空白帧' : '') + (it.png && it.png.fellBackFull ? '  (退整窗)' : '')) : '';
    console.log('  ' + f.padEnd(28) + String(statSize(f)).padStart(8) + ' B  ' + px.padEnd(10) + ' 墨迹比=' + ink + more);
  });
  ((readings && readings.items) || []).forEach((it) => {
    /* 空白帧**算缺项**：一张单色 PNG 不是证据（宁可报"这项没拍到"，不许拿它冒充拍到了） */
    if (it.blank) missing.push(it.file + '（空白帧：墨迹比≈0，capturePage 没拿到新帧）');
    if (files.indexOf(it.file) < 0) missing.push(it.file + '（报文说拍了，盘上没有 ⇒ 写盘失败）');
  });
  if (!readings) missing.push('readings.json 没写出来（探针在写读数前就断了 —— 看上面的日志）');
  ['小窗-00-总览.png', '小窗-01-形状.png', '小窗-02-块svg.png', '小窗-03-块mermaid.png', '小窗-04-块layered.png',
    '小窗-05-图表bar.png', '小窗-06-图表line.png', '小窗-07-图表area.png', '小窗-08-图表pie.png',
    '小窗-09-图表scatter.png', '小窗-10-正文公式.png', '小窗-11-长正文.png'
  ].forEach((n) => { if (files.indexOf(n) < 0 && missing.indexOf(n) < 0) missing.push(n + '（没生成）'); });

  if (missing.length) {
    console.log('---- ✗ 缺 ' + missing.length + ' 项 ----');
    missing.forEach((m) => console.log('  - ' + m));
    console.log('复跑（一行）：node scripts/probe-draft-shots.js');
    process.exit(1);
  }
  console.log('---- ✓ 11 张 + 总览齐了 ----');
  /* 反向判据的正面读数（c10 公式 / c11 长正文）：小窗正文是纯文本 ⇒ 这三项应当全是"没画出来/没执行" */
  if (readings && readings.pageEvidence) {
    const pe = readings.pageEvidence;
    console.log('---- 页面谓词（c10/c11 的反向判据）----');
    console.log('  katex 元素=' + pe.katex + '（期望 0，正文不渲染）  img 元素=' + pe.img
      + '（期望 0）  window.__xss=' + pe.xss + '（期望 undefined）'
      + '  正文里 "$E=mc^2$" 出现在节点文本里=' + pe.htmlTextLeft + '（读数：detail 不画进节点 ⇒ false 正常；公式本来就是"不渲染"才是对的）');
  }
  console.log('复跑（一行）：node scripts/probe-draft-shots.js');
  cleanupTmp();
  process.exit(0);
})().catch((e) => failAt('未捕获异常', (e && e.stack) || String(e), 2));
