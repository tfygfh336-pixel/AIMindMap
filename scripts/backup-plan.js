#!/usr/bin/env node
/**
 * scripts/backup-plan.js —— **备份第二道闸：先定"该备份什么"，再谈推**（卡 tmw7xe5kp）
 *
 * 背景：`backup-dryrun.js` 显示「0 个提交可推、1447 个未跟踪文件 / 180 MB」。
 * 这意味着**现在推什么根本没定** —— 一推就把 180 MB 运行时垃圾送出去。本脚本把三层定清楚：
 *
 *   ① **该备份**（白名单）：只有这些目录/文件属于"产品与文档"，值得上远端。
 *   ② **永不备份**（黑名单）：依赖 / 运行时数据 / 临时目录 / 备份副本 / 凭据 —— 不管在不在白名单里都不许上。
 *   ③ **误推风险**：既**不在白名单**、又**没被 `.gitignore` 忽略**的文件 —— 一旦 `git add -A` 就会被推上去。
 *      这一层是重点：它量化"照现在的 .gitignore 推一次，会误推多少"。
 *
 * **只读**：不 commit、不 push、**不改 `.gitignore`**（只给建议行）。
 *
 * 用法：
 *   node scripts/backup-plan.js            # 人读
 *   node scripts/backup-plan.js --json     # 机读
 *   node scripts/backup-plan.js --limit 15 # 每张表列几条
 * 退出码：能算出来 ⇒ 0；算不出来 ⇒ 1。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO = path.resolve(__dirname, '..');

/* ── ① 该备份（白名单）：只这几样上远端 ─────────────────────────── */
const BACKUP_INCLUDE = [
  'projects/',
  'docs/',
  'SKILL.md',
  'cli/',
  'src/',
  'renderer/',
  'scripts/',
  'tests/',
  'launch-aimm.cmd',   // 交付用启动器（清代理 + 开工前自检 + 起 electron）
  '启动AI MindMap.vbs', // Windows 双击入口
  'main.js',
  'preload.js',
  'package.json',
];

/* ── ② 永不备份（黑名单）：命中即排除，哪怕它在白名单目录里 ──────── */
const NEVER_BACKUP = [
  { pat: /(^|\/)node_modules\//, why: '依赖（可再生）' },
  { pat: /(^|\/)\.appdata\//, why: '内置实例数据（会话库/缓存/凭据）' },
  { pat: /(^|\/)\.mm-runtime\//, why: '冒烟沙箱（临时）' },
  { pat: /(^|\/)\.realframe\//, why: '真帧临时目录' },
  { pat: /\.bak(\b|[-.])/, why: '改动前备份（*.bak*）' },
  { pat: /(^|\/)\.review\//, why: '工作产物目录（大图/日志，不进版本库）' },
  { pat: /(^|\/)projects\/[^/]+\/\.snapshots\//, why: '项目内快照' },
  { pat: /(^|\/)\.credentials\.ya?ml$/, why: '凭据文件' },
  { pat: /\.(key|pem|p12|pfx)$/i, why: '私钥/证书' },
  { pat: /(^|\/)id_[A-Za-z0-9_.-]+$/, why: 'SSH 私钥（id_*）' },
];

/* ── ④ .gitignore 建议（**只建议，不改文件**）────────────────────── */
const GITIGNORE_SUGGEST = [
  '# ── 备份第二道闸（卡 tmw7xe5kp 建议，未写入）────────────────',
  '# 运行时数据与临时目录（会随每次启动/冒烟重新生成）',
  '.appdata/',
  '.mm-runtime/',
  '.realframe/',
  '# 工作产物（报告/截图/日志；要留档的请另建 docs/ 下的正式文档）',
  '.review/',
  '# 改动前备份副本',
  '*.bak*',
  '# 凭据与密钥（一进版本库就是事故）',
  '.credentials.yaml',
  '*.key',
  '*.pem',
  'id_*',
  '# 项目内快照',
  'projects/*/.snapshots/',
];

function git(args, input) {
  try {
    return execFileSync('git', ['-C', REPO].concat(args), {
      encoding: 'utf8', stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], input, maxBuffer: 64 * 1024 * 1024,
    });
  } catch (e) { return null; }
}

function walk(dir, out, base) {
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
  for (const e of ents) {
    if (e.name === '.git') continue;
    const abs = path.join(dir, e.name);
    const rel = path.relative(base, abs).replace(/\\/g, '/');
    if (e.isDirectory()) walk(abs, out, base);
    else if (e.isFile()) out.push(rel);
  }
  return out;
}

function human(n) {
  if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
  if (n >= 1024) return (n / 1024).toFixed(1) + ' KB';
  return n + ' B';
}

function inInclude(rel) {
  return BACKUP_INCLUDE.some((p) => (p.endsWith('/') ? rel === p.slice(0, -1) || rel.indexOf(p) === 0 : rel === p));
}

function neverReason(rel) {
  for (const r of NEVER_BACKUP) if (r.pat.test(rel)) return r.why;
  return null;
}

function main() {
  const args = process.argv.slice(2);
  const json = args.indexOf('--json') >= 0;
  const li = args.indexOf('--limit');
  const LIMIT = li >= 0 ? (Number(args[li + 1]) || 10) : 10;

  const all = walk(REPO, [], REPO);

  /* 已跟踪集合：已经在库里的文件不算"误推"（它们本来就会随提交更新，不是新垃圾）。 */
  const trackedOut = git(['ls-files']) || '';
  const trackedSet = new Set(trackedOut.split('\n').map((x) => x.trim()).filter(Boolean));

  /* 第一遍：纯路径分类（不碰 git）。候选 = 既不在白名单、也不命中黑名单规则的文件。 */
  const candidates = [];
  for (const rel of all) if (!neverReason(rel) && !inInclude(rel)) candidates.push(rel);

  /* 第二遍：问 git「这些候选里哪些已被 .gitignore 忽略」——**只喂候选集**
   * （早先喂全部 40 万条路径，输出超 maxBuffer ⇒ 整个 ignoredSet 空 ⇒ 所有文件都被当成误推风险，那是假读数）。 */
  const ignoreOut = git(['check-ignore', '--stdin'], candidates.join('\n')) || '';
  const ignoredSet = new Set(ignoreOut.split('\n').map((x) => x.trim()).filter(Boolean));

  const include = { files: 0, bytes: 0, list: [] };
  const projectsOnly = { files: 0, bytes: 0 };
  const excluded = new Map();   // why -> {files, bytes}
  const risk = { files: 0, bytes: 0, list: [] };

  for (const rel of all) {
    let size = 0;
    try { size = fs.statSync(path.join(REPO, rel)).size; } catch (e) { size = 0; }
    const nw = neverReason(rel);
    const inc = inInclude(rel);

    if (nw) {
      const cur = excluded.get(nw) || { files: 0, bytes: 0 };
      cur.files += 1; cur.bytes += size;
      excluded.set(nw, cur);
      continue;
    }
    if (inc) {
      include.files += 1; include.bytes += size; include.list.push(rel);
      if (rel.indexOf('projects/') === 0) { projectsOnly.files += 1; projectsOnly.bytes += size; }
      continue;
    }

    /* 既不在白名单、又没被忽略 ⇒ `git add -A` 会把它带上 = 误推风险 */
    if (!ignoredSet.has(rel) && !trackedSet.has(rel)) { risk.files += 1; risk.bytes += size; risk.list.push({ rel, size }); }
  }

  risk.list.sort((a, b) => b.size - a.size);

  const report = {
    repo: REPO,
    include: { patterns: BACKUP_INCLUDE, files: include.files, bytes: include.bytes, projectsOnly },
    neverBackup: { rules: NEVER_BACKUP.map((r) => String(r.pat)), byReason: [...excluded.entries()].map(([why, v]) => ({ why, ...v })) },
    misPushRisk: { files: risk.files, bytes: risk.bytes, top: risk.list.slice(0, LIMIT).map((x) => ({ file: x.rel, bytes: x.size })) },
    gitignoreSuggest: GITIGNORE_SUGGEST,
    onePush: { files: include.files, bytes: include.bytes, note: '按本清单 + 现有 .gitignore 之外，仍会有 misPushRisk 那些文件被 add -A 带上；先把它们忽略掉才算干净' },
  };

  if (json) { process.stdout.write(JSON.stringify(report, null, 2) + '\n'); return; }

  console.log('备份第二道闸 · 先定"该备份什么"（只读：不 commit / 不 push / 不改 .gitignore）');
  console.log('仓库 ' + REPO);
  console.log('-'.repeat(78));
  console.log('① 该备份（白名单，共 ' + include.files + ' 个文件 / ' + human(include.bytes) + '）：');
  for (const p of BACKUP_INCLUDE) console.log('  · ' + p);
  console.log('-'.repeat(78));
  console.log('② 永不备份（黑名单，命中即排除）：');
  for (const [why, v] of [...excluded.entries()].sort((a, b) => b[1].bytes - a[1].bytes)) {
    console.log('  · ' + why + ' —— ' + v.files + ' 个 / ' + human(v.bytes));
  }
  console.log('-'.repeat(78));
  console.log('③ 误推风险：**不在白名单、也没被 .gitignore 忽略** ⇒ ' + risk.files + ' 个 / ' + human(risk.bytes));
  for (const x of risk.list.slice(0, LIMIT)) console.log('  ⚠ ' + human(x.size).padStart(8) + '  ' + x.rel);
  if (risk.list.length > LIMIT) console.log('  …另 ' + (risk.list.length - LIMIT) + ' 个');
  console.log('-'.repeat(78));
  console.log('④ .gitignore 建议（**未写入**，仅建议）：');
  for (const l of GITIGNORE_SUGGEST) console.log('  ' + l);
  console.log('-'.repeat(78));
  console.log('⑤ 若按此清单推一次：**' + include.files + ' 个文件 / ' + human(include.bytes) + '**');
  console.log('   其中 projects/ 占 ' + projectsOnly.files + ' 个 / ' + human(projectsOnly.bytes)
    + '（⚠️ 与 2026-10-19 用户裁定冲突：projects/ 是「使用态」，裁定为**不入库**、备份走 export-json；'
    + '若含它，体积见上；若不含，去掉这一项即可）');
  console.log('   （先把上面 ' + risk.files + ' 个误推风险文件忽略掉，否则 add -A 会一并带上）');
}

main();
