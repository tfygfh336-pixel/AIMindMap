#!/usr/bin/env node
/**
 * scripts/p1-seams-demo.js —— 学习链路「人定接缝」的**一键复跑演示**（卡 tmw503qph #2 / M5）
 * ------------------------------------------------------------
 * 一句话：**算候选 → 勾 id → 落盘 → 重排**，三步各打一行读数，全程在**沙箱副本**里跑。
 *
 * 为什么要有它：这三步单独都能跑（`--propose-seams` / `--seams` / `link` / `--shape book`），
 * 但"接缝到底有没有真的搬动步序"必须**连着看**才有意义 —— 之前只落 i 类（规范→实现）时
 * 段数仍是 7（书序本来就满足那些前置），混入 c 类（同概念）后段数 7→9。这条链子现在一条命令可复跑。
 *
 * 口径（三条硬约束）：
 *   ① **只在副本里跑**：把 7 本书（+ comnet，因为书里的 links 指向它）复制到
 *      `.review/20261106-P1学习链路/sandbox/projects/`，`AI_MINDMAP_PROJECTS_DIR` 指过去 ⇒ 真实 `projects/` 零改动；
 *   ② **人点才落盘**：落盘走的是 `--seams` 打印出来的那几条 `link` 命令（不是脚本自己编的边）；
 *   ③ 读数三行：候选条数 / 落盘成功数 / 重排后的 步数·段数·跨书显式边·未解析数。
 *
 * 用法：
 *   node scripts/p1-seams-demo.js                       # 默认勾 i01,i02,c01
 *   node scripts/p1-seams-demo.js --pick i01,i02,c01    # 自己指定候选 id
 *   node scripts/p1-seams-demo.js --json                # 机读
 */
'use strict';

const fs = require('fs');
const SG = require('./sync-guard.js');
const path = require('path');
const cp = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const CLI = path.join(ROOT, 'cli', 'mm-cli.js');
const BOOKS = ['book-80211-guide', 'book-wifi7', 'book-net-topdown', 'book-linux-net',
  'book-linux-kernel-net', 'book-linux-src-fun', 'book-linux-proc-mem'];
const ORDER = BOOKS.join(',');
const SANDBOX = path.join(ROOT, '.review', '20261106-P1学习链路', 'sandbox', 'projects');

function env() {
  return Object.assign({}, process.env, { AI_MINDMAP_PROJECTS_DIR: SANDBOX, MM_WRITER: 'p1-demo' });
}
function runCli(args) {
  const r = cp.spawnSync(process.execPath, [CLI].concat(args), { cwd: ROOT, env: env(), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status, out: String(r.stdout || ''), err: String(r.stderr || '') };
}
function json(res) { try { return JSON.parse(res.out); } catch (e) { return null; } }

function prepareSandbox() {
  fs.mkdirSync(SANDBOX, { recursive: true });
  const need = BOOKS.concat(['comnet']);
  need.forEach((n) => {
    const src = path.join(ROOT, 'projects', n);
    const dst = path.join(SANDBOX, n);
    if (!fs.existsSync(src)) return;
    if (fs.existsSync(dst)) fs.rmSync(dst, { recursive: true, force: true, maxRetries: 3, retryDelay: 60 });
    SG.copyTreeGuarded(src, dst, { recursive: true });
  });
  return need.filter((n) => fs.existsSync(path.join(SANDBOX, n))).length;
}

/** 把 `link … --caption "前置：…"` 这类命令行拆成 argv（不经过 shell，引号自己处理） */
function argvOf(cmd) {
  const m = String(cmd).match(/(?:[^\s"]+|"[^"]*")+/g) || [];
  return m.slice(2).map((a) => a.replace(/^"/, '').replace(/"$/, ''));   // 丢掉 node 与 cli/mm-cli.js，保留命令名
}

function plan(books) {
  return ['learn-path'].concat(books, ['--out', '链路-演示', '--shape', 'book', '--order', ORDER, '--dry-run', '--json']);
}

function main() {
  const argv = process.argv.slice(2);
  const asJson = argv.indexOf('--json') >= 0;
  const pickIdx = argv.indexOf('--pick');
  const pick = pickIdx >= 0 ? String(argv[pickIdx + 1] || '') : 'i01,i02,c01';

  const copied = prepareSandbox();
  const before = json(runCli(plan(BOOKS)));
  if (!before) { console.error('前置失败：重排跑不出来（沙箱里缺书？复制了 ' + copied + ' 个）'); process.exit(1); }
  const segOf = (steps) => {
    const segs = [];
    (steps || []).forEach((s) => {
      const last = segs[segs.length - 1];
      if (last && last.p === s.project) last.n += 1; else segs.push({ p: s.project, n: 1 });
    });
    return segs;
  };
  const crossOf = (report) => {
    const P = (k) => String(k).split('\u0000')[0];
    const ex = (report.graph && report.graph.explicitEdges) || [];
    return ex.filter((e) => P(e.from) !== P(e.to)).length;
  };
  const b = { steps: before.stepCount, segs: segOf(before.steps).length, cross: crossOf(before) };

  // ① 算候选（只预演）
  const pre = json(runCli(['learn-path'].concat(BOOKS, ['--propose-seams', '--seams', pick, '--json'])));
  if (!pre || !pre.ok) { console.error('前置失败：候选算不出来 —— ' + ((pre && pre.error) || '')); process.exit(1); }

  // ② 人点才落盘：跑 --seams 打印出来的那几条 link 命令
  let landed = 0;
  (pre.commands || []).forEach((c) => {
    const r = runCli(argvOf(c));
    if (r.code === 0) landed += 1;
    else console.error('落盘失败：' + String(r.err || r.out).slice(0, 120));
  });

  // ③ 重排
  const after = json(runCli(plan(BOOKS)));
  if (!after) { console.error('前置失败：落盘后重排跑不出来'); process.exit(1); }
  const a = { steps: after.stepCount, segs: segOf(after.steps).length, cross: crossOf(after) };

  const report = {
    ok: true,
    sandbox: path.relative(ROOT, SANDBOX).replace(/\\/g, '/'),
    copied: copied,
    pick: pick,
    before: b,
    picked: (pre.picked || []).length,
    written: pre.written === true ? true : false,
    landed: landed,
    after: a,
    unresolved: (after.graph && (after.graph.unresolvedEdges || []).length) || 0
  };
  if (asJson) { console.log(JSON.stringify(report, null, 2)); return; }
  console.log('沙箱：' + report.sandbox + '（复制 ' + copied + ' 个项目；真实 projects/ 零改动）');
  console.log('① 候选：勾 ' + pick + ' ⇒ ' + report.picked + ' 条，written=' + report.written + '（预演不写盘）');
  console.log('② 落盘：' + report.landed + '/' + (pre.commands || []).length + ' 条成功（跑的是 --seams 打印出来的 link 命令）');
  console.log('③ 重排：步 ' + b.steps + '→' + a.steps + ' ｜ 段 ' + b.segs + '→' + a.segs
    + ' ｜ 跨书显式边 ' + b.cross + '→' + a.cross + ' ｜ 未解析 ' + report.unresolved);
  console.log('判读：' + (a.segs !== b.segs
    ? '段数变化 ⇒ 接缝**真的搬动了步序**'
    : '段数未变 ⇒ 这些接缝与书序一致（没有可搬的东西）') + '；未解析 ' + report.unresolved + ' 条。');
}

main();
