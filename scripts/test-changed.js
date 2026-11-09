#!/usr/bin/env node
/**
 * scripts/test-changed.js —— **改动文件 → 该跑哪些测试**（准入规则第 2 条的落地，卡 tmw5cyybj）
 * ---------------------------------------------------------------------------------------
 * 准入规则第 2 条（`decisions/1793992139011`）：「改完只跑该文件的测试、全量只在批次收口跑」。
 * 没有这条命令之前，它**全靠人记着** ⇒ 漏跑与"跑了但没跑它"都看不见。本文件把这句话变成
 * 一条**可复跑、可判红**的命令。
 *
 * ⚠️ 它是**副本内**的（`ai-mind-map-team/` 无 git）⇒ `--since` 用 **mtime**，不依赖 git。
 *
 * ## 映射规则（三档，顺序即优先级；**唯一实现在 `planFor`**）
 *   ① **同名**：`<dir>/x.js` ⇒ `tests/x.test.js`（存在才算）
 *   ② **目录族**：`renderer/*` ⇒ 一组"改了渲染层就都该看"的契约测试
 *      （`node-visual-css` / `detail-html-contract` / `ui-tokens` —— 表在 `FAMILIES`，只此一处）
 *   ③ **引用 grep**：测试文件正文里出现该模块的**路径**（`src/heat.js` / `../src/heat.js`）即算覆盖；
 *      文件名在**全仓唯一**时再按文件名兜一层（歧义名不猜 ⇒ 见 `uniqueBasenames`）
 *   另：改的本身就是 `tests/*.test.js` ⇒ 映射到它自己。
 *
 * ## 唯一漏洞口（必须响亮）
 * **映射不上就是"无对应测试"** —— 打进行尾的 `未覆盖：…`，且 **exit 2**。
 * 不许静默当通过：全绿的退出码只留给"每个改动文件都至少映射到一个测试文件"。
 * 确实要放行未覆盖的场合，显式给 `--allow-uncovered`（会打一行黄字，退出码才回到 0）。
 *
 * ## 用法
 *   node scripts/test-changed.js --files renderer/embed-menu.js,src/heat.js   # 显式清单
 *   node scripts/test-changed.js --since 30                                  # 副本内 30 分钟内 mtime 变动
 *   node scripts/test-changed.js --files src/heat.js --run                   # 真的跑并贴读数
 *   node scripts/test-changed.js --files x.js --json                         # 机器口径
 *   选项：`--root <dir>`（默认本仓）· `--run` · `--allow-uncovered` · `--verbose`
 *
 * ## 输出（默认**一行**）
 *   changed 5 ｜ 跑 3 个测试文件（覆盖 4/5）｜ 未覆盖：src/b.js
 *   （全绿时行尾是 `未覆盖：无`；改了 0 个文件时是 `changed 0 ｜ 跑 0 个测试文件（无改动）`）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '..');

/** `--since` 扫描时跳过的目录（数据 / 产物 / 别人的工作区，不是源码）。
 *  **所有点目录一律跳过**（`.git` / `.appdata` / `.review` / `.realframe` / `.mm-runtime`）——
 *  少写一条，mtime 扫描就会把一份 Electron userData 缓存里的几千个文件当成"改动"，
 *  实测 `.mm-runtime/` 漏掉时：99 个"改动"里 90 个是缓存，命令还会慢到 29 s。 */
const SKIP_DIRS = new Set([
  'node_modules', 'projects', 'coverage', 'dist', 'build', 'tmp', '_tmp', 'vendor'
]);
const skipDirName = (n) => n.startsWith('.') || SKIP_DIRS.has(n);

/**
 * **目录族**：改这个目录下的文件 ⇒ 这一组测试都该看。只有这一处表，别在别处再抄一份。
 * 为什么这三条：`renderer/**` 动的是同一套视觉契约（形状类名 / 详情正文 HTML / token 变量），
 * 单个文件改一个类名，红往往出现在契约测试里而不是同名测试里。
 */
const FAMILIES = [
  {
    dir: 'renderer/',
    tests: ['tests/node-visual-css.test.js', 'tests/detail-html-contract.test.js', 'tests/ui-tokens.test.js'],
    why: '渲染层共用一套视觉契约（类名 / 详情正文 HTML / token 变量）⇒ 三条契约测试都该看'
  }
];

/* ---------------------------------- 小工具 ---------------------------------- */

const toPosix = (p) => String(p).replace(/\\/g, '/');

/** 名字边界匹配：前后都不许是标识符字符（`.` 也算 —— 否则 `heat.js.bak` 会蒙过去） */
function nameHit(text, key) {
  const esc = String(key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(^|[^A-Za-z0-9_.\\-])' + esc + '($|[^A-Za-z0-9_.\\-])').test(String(text || ''));
}

/** 递归列出 root 下全部文件（相对路径，POSIX），跳过 SKIP_DIRS 与符号链接 */
function walkFiles(root, dir, out) {
  const relDir = dir || '';
  const abs = path.join(root, relDir);
  let names;
  try { names = fs.readdirSync(abs); } catch (e) { return out || []; }
  const acc = out || [];
  for (const n of names.slice().sort()) {
    const rel = relDir ? relDir + '/' + n : n;
    let st;
    try { st = fs.lstatSync(path.join(root, rel)); } catch (e) { continue; }
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) {
      if (skipDirName(n)) continue;
      walkFiles(root, rel, acc);
    } else if (st.isFile()) {
      acc.push(rel);
    }
  }
  return acc;
}

/** `tests/` 下全部 `*.test.js`（相对路径，POSIX，已排序） */
function listTests(root) {
  let names = [];
  try { names = fs.readdirSync(path.join(root, 'tests'), { withFileTypes: true }); } catch (e) { return []; }
  const out = [];
  for (const d of names) {
    if (d.isFile() && /\.test\.js$/.test(d.name)) out.push('tests/' + d.name);
  }
  return out.sort();
}

/** 文件名 → 它在全仓出现的次数（用来判"这个名字有没有歧义"） */
function basenameCounts(root) {
  const counts = new Map();
  for (const rel of walkFiles(root)) {
    const b = path.posix.basename(rel);
    counts.set(b, (counts.get(b) || 0) + 1);
  }
  return counts;
}

/** 一个改动文件能映射到哪些候选测试（未过滤存在性） */
function candidatesFor(rel, ctx) {
  const out = [];
  const add = (t) => { if (out.indexOf(t) < 0) out.push(t); };
  const base = path.posix.basename(rel);

  // 改的就是测试文件 ⇒ 它自己
  if (/^tests\/.+\.test\.js$/.test(rel)) add(rel);

  // ① 同名
  if (/\.js$/.test(base)) add('tests/' + base.replace(/\.js$/, '.test.js'));

  // ② 目录族
  for (const fam of FAMILIES) {
    if (rel.startsWith(fam.dir)) fam.tests.forEach(add);
  }

  // ③ 引用 grep（测试正文出现路径；唯一文件名再兜一层）
  const uniqueBase = ctx.counts.get(base) === 1;
  for (const t of ctx.tests) {
    if (out.indexOf(t) >= 0) continue;
    const text = ctx.textOf(t);
    if (nameHit(text, rel) || nameHit(text, '../' + rel) || (uniqueBase && nameHit(text, base))) add(t);
  }
  return out;
}

/**
 * 核心：给定一批改动文件，算出「该跑哪些测试 / 哪些没覆盖」。**纯读，不写盘**。
 * @param {string} root 工程根
 * @param {string[]} files 改动文件（相对 root，POSIX 或反斜杠都行）
 * @returns {{changed:string[], tests:string[], covered:number, uncovered:string[], mapping:Array<{file:string,tests:string[]}>}}
 */
function planFor(root, files) {
  const changed = (files || []).map(toPosix).map((f) => f.replace(/^\.\//, '')).filter(Boolean);
  const tests = listTests(root);
  const counts = basenameCounts(root);
  const cache = new Map();
  const ctx = {
    tests,
    counts,
    textOf(t) {
      if (!cache.has(t)) { try { cache.set(t, fs.readFileSync(path.join(root, t), 'utf8')); } catch (e) { cache.set(t, ''); } }
      return cache.get(t);
    }
  };

  const picked = [];
  const mapping = [];
  const uncovered = [];
  for (const f of changed) {
    const cands = candidatesFor(f, ctx).filter((t) => tests.indexOf(t) >= 0);
    mapping.push({ file: f, tests: cands });
    if (!cands.length) { uncovered.push(f); continue; }
    for (const t of cands) if (picked.indexOf(t) < 0) picked.push(t);
  }
  return {
    changed,
    tests: picked.sort(),
    covered: changed.length - uncovered.length,
    uncovered,
    mapping
  };
}

/** 那**一行**（格式就是验收口径，改之前先想清楚谁会读它） */
function formatLine(plan) {
  const n = plan.changed.length;
  if (!n) return 'changed 0 ｜ 跑 0 个测试文件（无改动）';
  // 未覆盖清单最多列 8 条：再多就把它变成"一行读不完"，等于另一种静默；
  // 但**条数一定报全**（`共 N 个`），逐条明细在 `--verbose`。
  const MAX = 8;
  let miss = '无';
  if (plan.uncovered.length) {
    miss = plan.uncovered.slice(0, MAX).join(', ')
      + (plan.uncovered.length > MAX ? ' …（共 ' + plan.uncovered.length + ' 个，逐条见 --verbose）' : '');
  }
  return 'changed ' + n + ' ｜ 跑 ' + plan.tests.length + ' 个测试文件（覆盖 '
    + plan.covered + '/' + n + '）｜ 未覆盖：' + miss;
}

/** `--since <分钟>`：副本内 mtime 变动（不依赖 git；无 git 是这套规则的前提） */
function filesSince(root, minutes) {
  const cutoff = Date.now() - Number(minutes) * 60 * 1000;
  return walkFiles(root).filter((rel) => {
    try { return fs.statSync(path.join(root, rel)).mtimeMs >= cutoff; } catch (e) { return false; }
  });
}

/* ----------------------------------- CLI ----------------------------------- */

function parseArgs(argv) {
  const a = { files: [], since: null, run: false, allowUncovered: false, verbose: false, json: false, root: REPO };
  for (let i = 0; i < argv.length; i++) {
    const s = argv[i];
    if (s === '--files') { a.files = a.files.concat(String(argv[++i] || '').split(',')); }
    else if (s === '--since') { a.since = argv[++i]; }
    else if (s === '--run') { a.run = true; }
    else if (s === '--allow-uncovered') { a.allowUncovered = true; }
    else if (s === '--verbose') { a.verbose = true; }
    else if (s === '--json') { a.json = true; }
    else if (s === '--root') { a.root = path.resolve(argv[++i] || ''); }
    else if (s === '--help' || s === '-h') { a.help = true; }
    else { a.bad = s; }
  }
  a.files = a.files.map((s) => s.trim()).filter(Boolean);
  return a;
}

function runVitest(root, tests) {
  const args = ['vitest', 'run'].concat(tests);
  const r = spawnSync('npx', args, { cwd: root, encoding: 'utf8', shell: true });
  const out = String(r.stdout || '') + String(r.stderr || '');
  // 只贴读数（整段输出会淹没那条本命令的结论）。
  // ⚠️ vitest 的进度行是 `\r` 覆盖写的（没有 `\n`）⇒ 必须按 `\r` 也切一刀，否则
  //    "Test Files / Tests" 那两行会被并进一条超长行里、正则永远匹配不到（实测踩过）。
  const clean = out.replace(/\x1b\[[0-9;]*m/g, '');
  const lines = clean.split(/\r\n|\r|\n/)
    .filter((l) => /^\s*(Test Files|Tests|Duration)\s/.test(l) || /^\s*(FAIL|✗)\b/.test(l));
  console.log(lines.length ? lines.join('\n') : clean.split(/\r\n|\r|\n/).slice(-8).join('\n'));
  return r.status === 0;
}

function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.help) {
    console.log('用法：node scripts/test-changed.js --files a.js,b.js [--run] ｜ --since <分钟> [--run]');
    console.log('      [--json] [--verbose] [--allow-uncovered] [--root <dir>]');
    return 0;
  }
  if (a.bad) { console.error('不认识的参数：' + a.bad); return 1; }
  if (!a.files.length && !a.since) {
    console.error('要么给 --files <清单>，要么给 --since <分钟>（二选一；不给就没得算）');
    return 1;
  }

  const files = a.files.length ? a.files : filesSince(a.root, a.since);
  const plan = planFor(a.root, files);
  const line = formatLine(plan);

  if (a.json) {
    console.log(JSON.stringify({ line, ...plan }, null, 2));
  } else {
    console.log(line);
    if (a.verbose) {
      for (const m of plan.mapping) {
        console.log('  ' + (m.tests.length ? '✓ ' : '✗ ') + m.file + ' ⇒ '
          + (m.tests.length ? m.tests.join(', ') : '无对应测试（未覆盖）'));
      }
    } else if (plan.uncovered.length) {
      for (const f of plan.uncovered) console.log('  ✗ ' + f + ' ⇒ 无对应测试（未覆盖）');
    }
  }

  let ok = true;
  if (a.run) {
    if (!plan.tests.length) { console.error('没有可跑的测试文件（全是未覆盖）⇒ 不跑空命令假装验证过'); ok = false; }
    else ok = runVitest(a.root, plan.tests);
  }

  if (plan.uncovered.length) {
    if (a.allowUncovered) {
      console.error('⚠️ 有未覆盖文件，但给了 --allow-uncovered ⇒ 视为放行（这是显式选择，不是默认档）');
    } else {
      console.error('✗ 有 ' + plan.uncovered.length + ' 个改动文件映射不到任何测试 ⇒ 不许当通过（exit 2）');
      return 2;
    }
  }
  return ok ? 0 : 1;
}

if (require.main === module) {
  process.exit(main());
}

module.exports = { planFor, formatLine, filesSince, listTests, FAMILIES, SKIP_DIRS, nameHit };
