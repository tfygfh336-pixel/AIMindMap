#!/usr/bin/env node
/* ============================================================
 * scripts/sync-tree.js —— **单向同步入口**：主仓（A，有 git）→ 副本（B，无 git）（卡 tmw5dokss ⑤）
 * ------------------------------------------------------------
 * ## 为什么只有这一个方向
 * 主仓有 git（可回溯、可回滚），副本没有。**不可回滚的一侧不能承载不可替代的工作。**
 * 所以：A 是唯一可写侧，B 只读；B 上手写的东西要**搬回 A**（按 diff 逐行），
 * 再由这条命令下发 —— 而不是反过来覆盖 A。
 *
 * ## 保护性失败（这条命令存在的主要理由）
 * 整份覆盖是 2026-11-07 两次事故的形状（02:57 某文件被写成 4 字节、03:26 一次 `cp` 冲掉
 * 副本侧 23 行真工作）。所以本命令**逐文件**判：目标文件里只要有一行是 A 没有的 ⇒ **跳过它、
 * 点名、exit 2**，其余安全的照常下发（不因为一处不安全就整批不动，但也绝不静默跳过）。
 * 只在副本存在的文件**不会被删**（删除是破坏性操作，留给人的决定），只报"仍红"。
 *
 * ## 用法
 *   node scripts/sync-tree.js --dry-run            # 看会动哪些文件（不写盘）
 *   node scripts/sync-tree.js                      # 真下发（安全的才写）
 *   node scripts/sync-tree.js --only renderer/app-core.js,main.js
 *   node scripts/sync-tree.js --a <dir> --b <dir>  # 换两棵树（单测用）
 * 退出码：0 = 全部下发且副本已无红；1 = 下发完成但副本仍有红（只在副本的文件 / 不安全的跳过）；
 *         2 = 有文件因"副本有主仓没有的行"被**拒绝覆盖**（保护性失败，必须人先搬回主仓）。
 * ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const { analyze } = require('./check-tree-drift.js');

const DEFAULT_ROOT = path.resolve(__dirname, '..', '..');

function argVal(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : null;
}

/** 把一个文件从 A 按字节复制到 B（目标目录不存在则建） */
function copyFile(aDir, bDir, rel) {
  const dst = path.join(bDir, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(path.join(aDir, rel), dst);
}

function main(argv) {
  const aDir = path.resolve(argVal(argv, '--a') || path.join(DEFAULT_ROOT, 'ai-mind-map'));
  const bDir = path.resolve(argVal(argv, '--b') || path.join(DEFAULT_ROOT, 'ai-mind-map-team'));
  const dry = argv.includes('--dry-run');
  const only = (() => {
    const v = argVal(argv, '--only');
    return v ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : null;
  })();

  if (!fs.existsSync(aDir) || !fs.existsSync(bDir)) {
    console.error('✗ 两棵树缺一棵：' + aDir + ' / ' + bDir);
    return 2;
  }

  const r = analyze(aDir, bDir);
  // 红项按文件索引：这些文件**不许整份覆盖**（B 侧有 A 没有的行/字节）
  const unsafe = new Map();
  for (const it of r.red) {
    if (it.kind === 'only-in-copy') continue;                   // 只在副本：不覆盖、也不删
    unsafe.set(it.rel, it);
  }
  const onlyInCopy = r.red.filter((it) => it.kind === 'only-in-copy').map((it) => it.rel);

  // 待下发的文件 = A 有、B 没有或与 A 不同
  const crypto = require('crypto');
  const walk = require('./check-tree-drift.js').walk;
  const shaOf = (dir, rel) => crypto.createHash('sha1').update(fs.readFileSync(path.join(dir, rel))).digest('hex');
  const aFiles = walk(aDir);
  const bFiles = walk(bDir);
  let targets = [...aFiles.keys()].filter((rel) => !bFiles.has(rel) || shaOf(aDir, rel) !== shaOf(bDir, rel));
  if (only) targets = targets.filter((rel) => only.indexOf(rel) >= 0);

  /* `--force`：**显式**允许覆盖"副本那一处与主源不同"的文件（默认是保护性拒绝）。
   * 为什么需要它：主源把一行**改掉**（v1→v2）时，副本里的 v1 在 A 里不存在 ⇒ 判据会算成
   * "副本独有行" ⇒ 默认拒绝。这类"落后于主源"与"副本自己写的新内容"在文本层**分不开**
   * （没有 git 历史可比），所以只能由人显式表态。强制时会**逐条列出将丢失多少行**，绝不静默。 */
  const force = argv.includes('--force');
  const skipped = force ? [] : targets.filter((rel) => unsafe.has(rel));
  // 源侧体检（sync-guard）：**不把坏源传出去**。4 字节事故里同步工具"忠于原文"地把坏文件复制到了第二份。
  // 只体检"源码/文档"这几类扩展名：`.cmd` / `.vbs` / `.gitignore` 这类本来就可能只有几十字节。
  const noGuard = argv.includes('--no-guard');
  const GUARDED = /\.(js|mjs|md|json|css|html)$/i;
  const badSource = [];
  if (!noGuard) {
    const syncGuard = require('./sync-guard.js');
    for (const rel of targets) {
      if (unsafe.has(rel) || !GUARDED.test(rel)) continue;
      // 第三方运行包不体检：`vendor/` 里本来就有一批**故意很小**的 shim
      // （实测 4 个 85–90 B 的 `dump-config-*.js` / `profile-boot-*.js` 是上游产物，不是截断）
      if (rel.startsWith('vendor/')) continue;
      const g = syncGuard.checkFile(path.join(aDir, rel));
      if (!g.ok) badSource.push({ rel, reason: g.reason });
    }
  }
  const badSet = new Set(badSource.map((b) => b.rel));
  const changed = targets.filter((rel) => !unsafe.has(rel) && !badSet.has(rel)).sort();
  // `--force` 时真正被强制覆盖的（会丢副本独有内容）—— 逐条打，绝不静默
  const forced = force ? targets.filter((rel) => unsafe.has(rel) && !badSet.has(rel)).sort() : [];
  const forcedLines = forced.reduce((n, rel) => n + ((unsafe.get(rel) || {}).lines || 0), 0);

  if (dry) {
    console.log('（dry-run，不写盘）待下发 ' + changed.length + ' 个文件（A → B）'
      + (skipped.length ? ' ｜ 拒绝覆盖 ' + skipped.length + ' 个' : '')
      + (badSource.length ? ' ｜ 源侧体检不过 ' + badSource.length + ' 个' : '')
      + (forced.length ? ' ｜ **强制覆盖** ' + forced.length + ' 个（将丢 ' + forcedLines + ' 行）' : ''));
    for (const rel of changed) console.log('  ↓ ' + rel);
    for (const rel of skipped) console.log('  ✗ 拒绝覆盖 ' + rel + '（' + why(unsafe.get(rel)) + '）');
    for (const rel of forced) console.log('  ⚠ 强制覆盖 ' + rel + '（将丢 ' + ((unsafe.get(rel) || {}).lines || 0) + ' 行副本独有内容）');
    for (const b of badSource) console.log('  ✗ 拒绝同步 ' + b.rel + '（源侧体检：' + b.reason + '）');
    for (const rel of onlyInCopy) console.log('  ⚠ 只在副本、不会删：' + rel);
    return (skipped.length || badSource.length) ? 2 : 0;
  }

  for (const rel of changed) copyFile(aDir, bDir, rel);
  for (const rel of forced) copyFile(aDir, bDir, rel);

  const after = analyze(aDir, bDir);
  console.log('同步 ' + (changed.length + forced.length) + ' 个文件（A → B）｜ 拒绝覆盖 ' + skipped.length + ' 个'
    + '｜ 源侧体检不过 ' + badSource.length + ' 个'
    + '｜ 强制覆盖 ' + forced.length + ' 个（丢 ' + forcedLines + ' 行）'
    + '｜ 只在副本未删 ' + onlyInCopy.length + ' 个');
  for (const rel of skipped) console.error('✗ 拒绝覆盖：' + rel + ' —— ' + why(unsafe.get(rel)));
  for (const rel of forced) console.error('⚠ 强制覆盖：' + rel + ' —— 丢 ' + ((unsafe.get(rel) || {}).lines || 0) + ' 行（这是显式选择，不是默认档）');
  for (const b of badSource) console.error('✗ 拒绝同步：' + b.rel + ' —— 源侧体检：' + b.reason);

  if (skipped.length || badSource.length) {
    console.error('⇒ 保护性失败：' + (skipped.length ? '副本有主源没有的行/字节；' : '')
      + (badSource.length ? '主源里有文件体检不过（疑似截断/占位）；' : '')
      + '先把它们按 diff 搬回主仓或修好，再跑一次。');
    return 2;
  }
  if (!after.ok) {
    console.error('⇒ 下发完成，但副本仍有主仓没有的内容（见上）⇒ 方向门禁仍红');
    return 1;
  }
  console.log('✓ 副本已与主仓同向（主仓领先项已全部下发）');
  return 0;
}

function why(it) {
  if (!it) return '未知';
  if (it.kind === 'binary-differs') return '二进制不同，无法按行判方向';
  return '副本独有 ' + it.lines + ' 行';
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { main };
