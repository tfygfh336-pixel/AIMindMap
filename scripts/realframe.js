#!/usr/bin/env node
/**
 * scripts/realframe.js —— **真帧产线**（卡 tmw4x82en）
 *
 * 为"真帧类"卡（要一张界面截图当证据）提供一条可复跑的一条命令产线。
 * 今天两次卡住的成因都是"Electron 起不来"：**代理被继承** + **系统 TEMP 不可写**。
 * 这里把三件事固定下来：
 *   ① 临时数据目录建在**工作区内**（`<仓库>/.realframe/<时间戳>/userdata`），**绝不用系统 TEMP**
 *   ② 起 Electron 时**清掉 8 个代理变量** + `--no-sandbox` + `--user-data-dir=<临时>`
 *   ③ 产物一律收进 `--out <目录>`（`*.png` + `electron.log` + `result.json`）
 *
 * 两种取帧方式：
 *   · `--export-window`  —— 整窗截图（主页面 + 原生侧栏 view 合成），默认方式
 *   · `--smoke <域号,…>`  —— 跑指定冒烟域（等价 `SMOKE_ONLY=<域>`），日志进 out 目录
 *
 * **不碰**：`projects/**`（用夹具树，写在临时目录里）与老板正在用的窗口（用的是临时 userData，
 * 且 export 模式自己退出）。
 *
 * 用法：
 *   node scripts/realframe.js                        # 整窗截图，产物落 .realframe/<ts>/
 *   node scripts/realframe.js --out .review/真帧/run1
 *   node scripts/realframe.js --smoke 20,21          # 跑冒烟域
 *   node scripts/realframe.js --keep                 # 保留临时目录（默认也保留，便于取证）
 * 退出码：成功 0；失败 1（打印原因，含 electron 退出码）。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '..');
const WORK = path.join(REPO, '.realframe');

function parseArgs(argv) {
  const o = { out: null, smoke: null, keep: true, project: null, timeout: 60000 };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') o.out = argv[++i];
    else if (a.startsWith('--out=')) o.out = a.slice(6);
    else if (a === '--smoke') o.smoke = argv[++i];
    else if (a.startsWith('--smoke=')) o.smoke = a.slice(8);
    else if (a === '--project') o.project = argv[++i];
    else if (a.startsWith('--project=')) o.project = a.slice(10);
    else if (a === '--timeout') o.timeout = Number(argv[++i]) || o.timeout;
    else if (a === '--no-keep') o.keep = false;
  }
  return o;
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

function fail(msg, extra) {
  console.error('[realframe] 失败：' + msg);
  if (extra) console.error('[realframe] ' + extra);
  process.exit(1);
}

/** 夹具树：只写临时目录，**不碰 projects/** */
function writeFixture(dir) {
  const fixture = {
    formatVersion: 2,
    root: {
      id: 'root', topic: '真帧夹具（临时，不是真项目）',
      children: [
        { id: 'n1', topic: '节点一：控制通道' },
        { id: 'n2', topic: '节点二：userData' },
        { id: 'n3', topic: '节点三：插件' }
      ]
    }
  };
  const p = path.join(dir, 'fixture.json');
  fs.writeFileSync(p, JSON.stringify(fixture, null, 2), 'utf8');
  return p;
}

function main() {
  const args = parseArgs(process.argv);
  const ts = stamp();
  const runDir = args.out ? path.resolve(args.out) : path.join(WORK, ts);
  const userData = path.join(runDir, 'userdata');
  const logPath = path.join(runDir, 'electron.log');
  const pngPath = path.join(runDir, 'shot.png');
  fs.mkdirSync(userData, { recursive: true });

  /* 代理变量一个不留（继承下来 = 模型请求走策略代理被拒） */
  const env = Object.assign({}, process.env);
  const dropped = [];
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'NO_PROXY', 'no_proxy']) {
    if (env[k] !== undefined) { delete env[k]; dropped.push(k); }
  }

  const electron = require(path.join(REPO, 'node_modules', 'electron'));
  const argv = [REPO, '--no-sandbox', '--headless-control', '--user-data-dir=' + userData];

  if (args.smoke) {
    if (!/^[0-9]{2}(,[0-9]{2})*$/.test(String(args.smoke))) fail('--smoke 只收域号，如 20 或 20,21（收到：' + args.smoke + '）');
    env.SMOKE_ONLY = String(args.smoke);
    argv.push('--smoke');
  } else {
    /* 【卡 tmw523auf】`--project <名>`：必须让窗口真的打开这个项目，否则整窗截图拍到的
     * 是上一轮/默认项目、甚至空画布 —— 那就成了"看起来有图、其实不是它"的假证据。
     * 打开方式：预置 userData 里的 dsh-sidebar-prefs.json（应用启动时按 lastProject 回到该项目）。
     * 这条路只读 projects/**，不写任何项目数据。 */
    const projArg = args.project ? String(args.project) : null;
    const projIsFile = !!(projArg && /\.json$/i.test(projArg));
    if (projArg && !projIsFile) {
      const prefs = { width: 390, lastProject: projArg };
      fs.writeFileSync(path.join(userData, 'dsh-sidebar-prefs.json'), JSON.stringify(prefs, null, 2) + '\n', 'utf8');
      console.log('[realframe] 已预置 lastProject =', projArg, '（窗口启动即打开该项目）');
    }
    /* 夹具树只用于"自造一棵树"：传的是 .json 路径时走这条 */
    const fixture = projIsFile ? path.resolve(projArg) : writeFixture(runDir);
    if (projIsFile && !fs.existsSync(fixture)) fail('--project 指向的文件不存在：' + fixture);
    argv.push('--export-window', pngPath);
  }

  console.log('[realframe] 运行目录 =', runDir);
  console.log('[realframe] userData =', userData, '（工作区内，非系统 TEMP）');
  console.log('[realframe] 清掉的代理变量 =', dropped.length ? dropped.join(', ') : '（本来就没有）');
  console.log('[realframe] 启动 =', path.basename(electron), argv.slice(1).join(' '));

  const t0 = Date.now();
  /* 截图模式：**同步等，但只等 PNG 落地**（进程不自退是应用现状）。
   * 用 spawnSync + 短超时：超时会被 SIGTERM，PNG 若已写出就按成功算。 */
  const r = spawnSync(electron, argv, { cwd: REPO, env, encoding: 'utf8', timeout: args.timeout });
  const out = (r.stdout || '') + (r.stderr || '');
  fs.writeFileSync(logPath, out, 'utf8');
  const status = r.status === null ? (fs.existsSync(pngPath) ? 0 : 1) : r.status;
  const timedOut = !!(r.error && String(r.error.code || '') === 'ETIMEDOUT');
  const ms = Date.now() - t0;
  fs.writeFileSync(logPath, out, 'utf8');

  const result = { at: new Date().toISOString(), ms, exitCode: status, timedOut, smoke: args.smoke || null, png: null, log: logPath, userData };

  /* 超时但 PNG 已经写出 ⇒ 算成功：`--export-window` 出图后**进程不保证自退**
   * （内置 DSH 侧栏服务会把它拉住），这是应用现状不是本产线的错。 */
  const pngReady = fs.existsSync(pngPath);
  if (timedOut && pngReady && !args.smoke) {
    result.timedOut = true;
    result.failure = null;
    result.note = 'PNG 已产出；进程未在 ' + args.timeout + 'ms 内自退，已被超时终止（不留在屏幕上）';
  }
  if (result.note === undefined && (!pngReady && !args.smoke)) {
    result.failure = timedOut ? ('等不到 PNG（超时 ' + args.timeout + 'ms）：' + pngPath) : ('没有产出 PNG：' + pngPath);
    fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(result, null, 2), 'utf8');
    fail(result.failure + '（electron 退出码 = ' + result.exitCode + '）',
      '完整输出见 ' + logPath);
  }
  if (result.note === undefined && status !== 0) {
    result.failure = 'electron 退出码非 0';
    fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(result, null, 2), 'utf8');
    fail('electron 退出码 = ' + status + '（' + ms + 'ms）', '完整输出见 ' + logPath);
  }

  if (!args.smoke) {
    const st = fs.statSync(pngPath);
    result.png = pngPath;
    result.pngBytes = st.size;
    console.log('[realframe] 产物 PNG =', pngPath, '（' + st.size + ' B）');
  }
  fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(result, null, 2), 'utf8');
  console.log('[realframe] 日志 =', logPath);
  console.log('[realframe] result =', path.join(runDir, 'result.json'));
  console.log('[realframe] 成功（' + ms + 'ms，exit 0）');
}

try { main(); } catch (e) { fail((e && e.message) || String(e)); }
