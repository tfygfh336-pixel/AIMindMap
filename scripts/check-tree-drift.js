#!/usr/bin/env node
/* ============================================================
 * scripts/check-tree-drift.js —— 两棵树**方向判据**（卡 tmw5dokss；前身 tmw5bowv1 ⑤）
 * ------------------------------------------------------------
 * ## 判据换了（这是本文件最重要的变化）
 * 旧判据是**计数门禁**：「同名不同内容 ≤ N」。实测它有两个毛病：
 *   ① 它只说"有漂移"，**不说哪边错了** —— 41 条里有 30 条是"主仓领先、等下发"，照它算全红；
 *   ② 只要两边一起改，它会**一直涨**：2026-11-07 03:2x–03:4x 实测 41 → 42 → 44，
 *      而每次涨都只是"有人在副本侧写了新东西"（没 git 的那一侧）。
 * ⇒ 新判据是**方向门禁**：**副本（B）不许有主仓（A）没有的行 / 文件**。
 *    - 副本独有 ⇒ **红**并逐条点名（不可回滚的一侧不该承载不可替代的工作）；
 *    - 主仓独有 ⇒ **不算红**，只报"待下发"（那是同步还没跑，不是错误）；
 *    - 两边同内容 ⇒ 绿。
 * 这样 `N` 就不需要了：**计数门禁只说"有漂移"，方向门禁才说"哪边错了"**。
 *
 * ## 行的口径
 * 文本按行比（`\r\n` 归一成 `\n`；空行也参与），比的是**多重集**：B 的每一行都要在 A 里
 * 有一行相同行抵消，抵不掉的就是"副本独有行"。二进制（含 NUL）无法按行判 ⇒ 单列为红，
 * 要求人工确认方向（不允许"二进制所以算了"）。运行副产物（`smoke-shot.png` 等）在 `SKIP_FILES`
 * 里**逐条带理由**豁免 —— 它们每次都不同，判进来只会制造永久红。
 *
 * ## 用法
 *   node scripts/check-tree-drift.js                 # 方向判据（红 ⇒ exit 1）
 *   node scripts/check-tree-drift.js --list          # 红项与"待下发"全量列出
 *   node scripts/check-tree-drift.js --json          # 机器可读（含两端全量清单）
 *   node scripts/check-tree-drift.js --a <dir> --b <dir>   # 换两棵树（单测用；默认兄弟目录）
 *   ⚠️ `--limit` 已退役：给了只会收到一句"计数门禁已退役"，不再影响判定。
 *
 * ## 边界
 * 只读，不写任何文件。**同步**是另一条命令：`scripts/sync-tree.js`（A→B 单向、会拒覆盖）。
 * ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_ROOT = path.resolve(__dirname, '..', '..');   // D:\.user_skills

/** 不参与判定（两棵树各自的本地目录，按名字，任意深度） */
const SKIP_DIRS = new Set(['node_modules', '.git', '.appdata', '.review', '.realframe', '.mm-runtime',
  'projects', 'dist', 'out', '.smoke-runtime', '.staging', '.aimm-tmp', '.qa-temp']);

/** 逐条豁免（带理由）：**运行副产物**，每次跑都不同 ⇒ 判方向只会制造永久红 */
const SKIP_FILES = new Map([
  ['smoke-shot.png', '真帧截图：每次取帧像素都不同，属运行副产物（谁跑的谁覆盖）'],
  ['smoke-frame.json', '取帧读数：同上，随那次运行变化']
]);

const BINARY_PROBE = 8192;

function sha(buf) { return crypto.createHash('sha1').update(buf).digest('hex'); }

function walk(base) {
  const out = new Map();      // rel → {sha, size, buf?}
  (function rec(dir) {
    let list = [];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of list) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue;
        try { if (fs.lstatSync(full).isSymbolicLink()) continue; } catch (err) { continue; }
        rec(full);
      } else {
        if (/\.bak(\b|[-._]|$)/i.test(e.name) || /~$/.test(e.name)) continue;   // 备份产物不算漂
        if (SKIP_FILES.has(e.name)) continue;
        let buf = null;
        try { buf = fs.readFileSync(full); } catch (err) { continue; }
        out.set(path.relative(base, full).replace(/\\/g, '/'), { sha: sha(buf), size: buf.length, buf });
      }
    }
  })(base);
  return out;
}

const isBinary = (buf) => buf.slice(0, BINARY_PROBE).indexOf(0) >= 0;
const toLines = (buf) => buf.toString('utf8').replace(/\r\n/g, '\n').split('\n');

/** B 的行里有多少抵不掉（= 副本独有行）。同时给出 A 独有行数（= 待下发）。 */
function lineDiff(aBuf, bBuf) {
  const aLines = toLines(aBuf);
  const bLines = toLines(bBuf);
  const pool = new Map();
  for (const l of aLines) pool.set(l, (pool.get(l) || 0) + 1);
  let bOnly = 0;
  const bOnlySamples = [];
  const uniq = new Set();
  for (const l of bLines) {
    const n = pool.get(l) || 0;
    if (n > 0) pool.set(l, n - 1);
    else {
      bOnly++;
      if (uniq.size < 3 && !uniq.has(l)) { uniq.add(l); bOnlySamples.push(l); }
    }
  }
  return { bOnly, bOnlyUnique: uniq.size, bOnlySamples, aOnly: aLines.length - (bLines.length - bOnly) };
}

/**
 * 判据本体（纯读）：返回红项 / 待下发 / 计数。
 * @returns {{ok:boolean, red:Array, pending:Array, stats:object}}
 */
function analyze(aDir, bDir) {
  const a = walk(aDir);
  const b = walk(bDir);
  const red = [];
  const pending = [];
  let same = 0;
  let differ = 0;

  for (const [rel, eb] of b) {
    const ea = a.get(rel);
    if (!ea) {
      red.push({ kind: 'only-in-copy', rel, size: eb.size });
      continue;
    }
    if (ea.sha === eb.sha) { same++; continue; }
    differ++;
    const binA = isBinary(ea.buf);
    const binB = isBinary(eb.buf);
    if (binA || binB) {
      red.push({ kind: 'binary-differs', rel, sizeA: ea.size, sizeB: eb.size });
      continue;
    }
    const d = lineDiff(ea.buf, eb.buf);
    if (d.bOnly > 0) red.push({ kind: 'copy-only-lines', rel, lines: d.bOnly, unique: d.bOnlyUnique, samples: d.bOnlySamples });
    if (d.aOnly > 0) pending.push({ kind: 'source-only-lines', rel, lines: d.aOnly, size: ea.size });
  }
  for (const [rel, ea] of a) {
    if (!b.has(rel)) pending.push({ kind: 'only-in-source', rel, size: ea.size });
  }

  red.sort((x, y) => String(x.rel).localeCompare(String(y.rel)));
  pending.sort((x, y) => String(x.rel).localeCompare(String(y.rel)));

  const stats = {
    sameContent: same,
    differ,
    filesOnlyInCopy: red.filter((r) => r.kind === 'only-in-copy').length,
    filesWithCopyOnlyLines: red.filter((r) => r.kind === 'copy-only-lines').length,
    copyOnlyLines: red.reduce((n, r) => n + (r.lines || 0), 0),
    binaryDiffer: red.filter((r) => r.kind === 'binary-differs').length,
    filesOnlyInSource: pending.filter((p) => p.kind === 'only-in-source').length,
    filesWithSourceOnlyLines: pending.filter((p) => p.kind === 'source-only-lines').length
  };
  return { ok: red.length === 0, red, pending, stats };
}

/* --------------------------------- CLI --------------------------------- */

function argVal(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : null;
}

function main(argv) {
  if (argv.includes('--limit')) {
    console.error('⚠️ `--limit` 已退役：判据已从「差异 ≤ N」改为「副本不许有主源没有的行」（计数门禁只说有漂移，方向门禁才说哪边错了）');
  }
  const aDir = path.resolve(argVal(argv, '--a') || path.join(DEFAULT_ROOT, 'ai-mind-map'));
  const bDir = path.resolve(argVal(argv, '--b') || path.join(DEFAULT_ROOT, 'ai-mind-map-team'));
  /* 【卡 tmwa3ze4l】副本已于 2026-11-10 10:50 归档 ⇒ **单树模式**。
   * 以前这里不分青红皂白报 `✗ 两棵树缺一棵`，而且退出码是 2（巡检会当成"检查本身坏了"）；
   * 更糟的是有人据此误报"某个文件会丢"。现在把三种情况分清：
   *   · 主源不在        ⇒ 真错误（exit 2），检查根本没法做；
   *   · 副本不在        ⇒ **正常状态**：打一行「副本已归档 · 单树模式，本节跳过」+ exit 0；
   *   · 两棵都在        ⇒ 行为与从前**完全一致**（`--b` 造个假副本可验）。
   * ⚠️ 这不是 try/catch 吞错：分支显式判断、显式打印、显式给退出码；也**没有**把红改成绿 ——
   *    两棵都在时红依旧是红（exit 1）。 */
  if (!fs.existsSync(aDir)) {
    console.error('✗ 主源不存在：' + aDir + '（这个检查没法做，不是"副本已归档"）');
    return 2;
  }
  if (!fs.existsSync(bDir)) {
    if (argv.includes('--json')) {
      console.log(JSON.stringify({
        at: new Date().toISOString(),
        mode: 'single-tree',
        reason: '副本已归档 · 单树模式，本节跳过',
        trees: { A: aDir, B: bDir, BExists: false },
        ok: true,
        skipped: 'drift',
      }, null, 2));
    } else {
      console.log('副本已归档 · 单树模式，本节跳过');
      console.log('  （副本目录不存在：' + bDir + '）');
      console.log('  （2026-11-10 10:50 起只维护主版本；要验两树行为可用 `--b <临时目录>` 造一个假副本）');
    }
    return 0;
  }

  const r = analyze(aDir, bDir);
  const s = r.stats;

  if (argv.includes('--json')) {
    console.log(JSON.stringify({
      at: new Date().toISOString(),
      trees: { A: aDir, B: bDir },
      ok: r.ok, stats: s,
      red: r.red,
      pending: argv.includes('--list') ? r.pending : undefined
    }, null, 2));
    return r.ok ? 0 : 1;
  }

  console.log('两棵树单向化 · 方向判据：副本不许有主仓没有的行/文件');
  console.log('  同内容 ' + s.sameContent + ' ｜ 同名不同 ' + s.differ
    + ' ｜ 只在副本（红）' + s.filesOnlyInCopy + ' ｜ 只在真源（待下发）' + s.filesOnlyInSource);
  if (!r.ok) {
    console.log('  ✗ 红：副本独有 ' + s.filesOnlyInCopy + ' 个文件，另有 ' + s.filesWithCopyOnlyLines
      + ' 个文件里共 ' + s.copyOnlyLines + ' 行副本独有' + (s.binaryDiffer ? '（含 ' + s.binaryDiffer + ' 个二进制待人工判）' : ''));
    const show = argv.includes('--list') ? r.red : r.red.slice(0, 10);
    for (const it of show) {
      if (it.kind === 'only-in-copy') console.log('    [只在副本] ' + it.rel + '（' + it.size + ' B）');
      else if (it.kind === 'binary-differs') console.log('    [二进制不同] ' + it.rel + '（A ' + it.sizeA + ' B / B ' + it.sizeB + ' B —— 无法按行判，须人工确认方向）');
      else console.log('    [副本独有行] ' + it.rel + ' +' + it.lines + ' 行（不同行 ' + it.unique + ' 种）'
        + (it.samples && it.samples.length ? ' 例："' + String(it.samples[0]).slice(0, 60) + '"' : ''));
    }
    if (!argv.includes('--list') && r.red.length > show.length) {
      console.log('    …另 ' + (r.red.length - show.length) + ' 项（`--list` 看全量）');
    }
  }
  const pend = s.filesOnlyInSource + s.filesWithSourceOnlyLines;
  if (pend) console.log('  ℹ 待下发（主源领先，不算红）：' + pend + ' 项 —— 跑 `node scripts/sync-tree.js` 下发');
  console.log(r.ok
    ? '✓ PASS：副本没有主仓没有的内容（主源领先项见上，属待下发）'
    : '✗ FAIL：副本有主仓没有的内容 ⇒ 要么按 diff 逐行搬回主仓，要么删掉（副本只读）');
  return r.ok ? 0 : 1;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { analyze, lineDiff, walk, isBinary, SKIP_DIRS, SKIP_FILES };
