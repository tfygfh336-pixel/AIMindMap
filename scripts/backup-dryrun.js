#!/usr/bin/env node
/**
 * scripts/backup-dryrun.js —— **异地备份 dry-run**（卡 tmw7vb5i7）
 *
 * 老板批了"推送"，但**推之前必须先看见会推什么**。本脚本只做三件事：
 *   ① **算**：这次真推会把哪些文件送出去 —— 已提交待推的提交、已改未提交的改动、未跟踪文件；
 *      每种都给**文件数 + 总体积**，并按扩展名/目录给 Top 项。
 *   ② **标红**：敏感内容（凭据 / 私钥 / `.env` / `.appdata` / 会话库 / token 字样）逐个列出并标 🔴。
 *   ③ **自证清白**：运行前后 `git status --porcelain` 与 `.git` 目录（文件数 + 总字节）必须**完全一致**，
 *      不然后面那个"会推什么"就不算数。**不发任何网络请求**（脚本里没有 fetch/push/ls-remote）。
 *
 * **不 commit、不 push、不 add、不 fetch** —— 只读。
 *
 * 用法：
 *   node scripts/backup-dryrun.js                 # 人读
 *   node scripts/backup-dryrun.js --json          # 机读
 *   node scripts/backup-dryrun.js --repo <路径>   # 默认 = 本脚本所在仓库
 *   node scripts/backup-dryrun.js --limit 15      # 每张表最多列几条（默认 10）
 * 退出码：算得出来 ⇒ 0（**有敏感项也是 0**：它只是"看见"，不是"拒绝"）；算不出来 ⇒ 1。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

/* 永不备份的东西（打印给人看 + 命中即标红）—— 与 .gitignore 同口径，但这里**独立列一份**：
 *  .gitignore 是"git 不跟踪"，本清单是"备份也不许带"（两者会分叉，所以要各自可读）。 */
const NEVER_BACKUP = [
  'node_modules/（依赖，可再生）',
  'dist/ · dist-portable/ · build/（构建产物）',
  '.appdata/（内置实例数据：会话库/缓存/凭据）',
  '.mm-runtime/（冒烟沙箱）',
  '.realframe/（真帧临时目录）',
  '*.bak* · *.bak-*（改动前的备份）',
  'projects/（笔记数据：用户裁定"使用态不入库"，备份走 export-json）',
  '*.pem · id_ed25519* · .env · .env.*（密钥与凭据）',
  '.credentials.yaml · credentials.yaml（DSH 凭据）',
];

/* ══════════════════════════════════════════════════════════════════════════
 * 【卡 tmw7we92e】敏感判据**分两类，严格区分**：
 *   ✅ 真凭据（必须标红）：
 *      · 文件面：`.credentials.yaml` / `*.key` / `*.pem` / `id_rsa*`·`id_ed25519*` / `.env*`
 *      · 内容面：形如**真密钥的值** —— `sk-` 长串、`ghp_` 等 GitHub token、PEM 私钥块、
 *        以及赋给 key/secret/password 的 **32+ 位随机串**
 *   ❌ 误报（**不计入**）：`token: 0`、`tokens: Number(...)`、`inputTokens`、`outputTokens`、
 *      `window`、`maxTokens` 之类**计数器/变量名** —— 它们的值是数字或表达式，不是密钥。
 *
 *   旧版为什么报 909 条：一是把整个 `.appdata/` 目录**逐文件**算成敏感项（890 条），
 *   二是内容规则（宽正则）把 tokens: 0 这种计数器也算了进去。
 *   现在：目录面**收成 1 条**（带文件数），内容面**只认真密钥形状**。
 * ════════════════════════════════════════════════════════════════════════ */

/** 目录面：整目录禁止备份（收成 1 条，不逐文件计数） */
const NEVER_DIRS = [
  { name: '.appdata', why: '内置实例数据目录（会话库/缓存/凭据面）' },
  { name: '.mm-runtime', why: '冒烟沙箱（临时）' },
  { name: '.realframe', why: '真帧临时目录' },
  { name: 'node_modules', why: '依赖（可再生）' },
];

/** 文件面：**真凭据文件名**（命中即 🔴，且是真凭据） */
const REAL_CRED_PATH = [
  { re: /(^|\/)\.credentials\.ya?ml$/i, why: 'DSH 凭据文件' },
  { re: /(^|\/)\.env(\.|$)/i, why: '.env 环境变量文件' },
  /* `id_*` 一律按私钥对待（卡面点名 `id_test` 也必须标红 —— 宁可多报一个名字，也别漏一把真钥） */
  { re: /(^|\/)id_[A-Za-z0-9_.-]+$/i, why: 'SSH 私钥（id_* 命名约定）' },
  { re: /\.(pem|p12|pfx|key)$/i, why: '私钥/密钥文件' },
];

/** 内容面：**真密钥形状**（只有这四类算；不看变量名） */
const REAL_CRED_CONTENT = [
  { re: /sk-[A-Za-z0-9_-]{20,}/, why: 'OpenAI 风格 API key（sk- 长串）' },
  { re: /(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/, why: 'GitHub token（gh?_ 长串）' },
  { re: /-----BEGIN (RSA |OPENSSH |EC |DSA |PGP )?PRIVATE KEY-----/, why: 'PEM 私钥块' },
  { re: /(api[_-]?key|secret|password|passwd|access[_-]?token|refresh[_-]?token|private[_-]?key)\s*[:=]\s*['\"][A-Za-z0-9_\-]{32,}['\"]/i, why: '硬编码凭据（32+ 位随机串赋值）' },
];

/** 误报排除：**计数器/变量名** —— 值是数字或表达式，不是密钥（显式列出，供自检对照） */
const NOT_SECRET_HINTS = [
  /\b(tokens?|inputTokens|outputTokens|cacheRead|cacheWrite|window|maxTokens|totalTokens)\s*[:=]\s*\d+\b/i,
  /\b(tokens?|inputTokens|outputTokens|window|maxTokens|totalTokens)\s*[:=]\s*Number\s*\(/i,
];

/** 判一个文本里有没有**真密钥**（返回命中的规则名；没有 ⇒ null）。供脚本与单测共用。 */
function scanRealCredential(text) {
  const t = String(text == null ? '' : text);
  for (const r of REAL_CRED_CONTENT) if (r.re.test(t)) return r.why;
  return null;
}

/** 判一个路径是不是**真凭据文件**（返回原因；不是 ⇒ null）。 */
function classifyCredentialPath(rel) {
  const p = String(rel == null ? '' : rel).replace(/\\/g, '/');
  for (const r of REAL_CRED_PATH) if (r.re.test(p)) return r.why;
  return null;
}

/** 判一个路径是不是落在**永不备份目录**里（返回原因；不是 ⇒ null）。 */
function classifyNeverDir(rel) {
  const p = String(rel == null ? '' : rel).replace(/\\/g, '/');
  for (const d of NEVER_DIRS) if (p === d.name || p.indexOf(d.name + "/") === 0) return d.why;
  return null;
}

function parseArgs(argv) {
  const o = { repo: null, json: false, limit: 10 };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') o.json = true;
    else if (a === '--repo') o.repo = argv[++i];
    else if (a.startsWith('--repo=')) o.repo = a.slice(7);
    else if (a === '--limit') o.limit = Number(argv[++i]) || 10;
  }
  return o;
}

function git(repo, args) {
  try {
    return execFileSync('git', ['-C', repo].concat(args), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (e) {
    return null; // 命令失败（如没有 origin）当作"算不出"，由调用方处理
  }
}

function bytes(p) {
  try { return fs.statSync(p).size; } catch (e) { return 0; }
}

/** `.git` 目录快照：文件数 + 总字节（用来证明"没改 .git"） */
function gitDirSnapshot(repo) {
  const dir = path.join(repo, '.git');
  let files = 0;
  let total = 0;
  const walk = (d) => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else { files += 1; total += bytes(p); }
    }
  };
  walk(dir);
  return { files, bytes: total };
}

function human(n) {
  if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
  if (n >= 1024) return (n / 1024).toFixed(1) + ' KB';
  return n + ' B';
}

function main() {
  const args = parseArgs(process.argv);
  const repo = path.resolve(args.repo || path.join(__dirname, '..'));
  const L = args.limit;

  /* ---- 0. 自证清白：跑之前的快照 ---- */
  const statusBefore = git(repo, ['status', '--porcelain']) || '';
  const gitBefore = gitDirSnapshot(repo);

  /* ---- 1. 仓库身份 ---- */
  const branch = git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']) || '(未知)';
  const upstream = git(repo, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']) || '';
  const remotes = (git(repo, ['remote', '-v']) || '').split('\n').filter(Boolean);
  const aheadCount = upstream ? Number(git(repo, ['rev-list', '--count', upstream + '..HEAD']) || '0') : null;

  /* ---- 2. 已提交待推 ---- */
  let committed = [];
  if (upstream && aheadCount > 0) {
    const raw = git(repo, ['log', '--format=%h %s', upstream + '..HEAD']) || '';
    committed = raw.split('\n').filter(Boolean);
  }

  /* ---- 3. 工作区改动（已跟踪文件）---- */
  const statusLines = statusBefore.split('\n').filter(Boolean);
  const tracked = statusLines.filter((l) => !l.startsWith('??'));
  const untracked = (git(repo, ['ls-files', '-o', '--exclude-standard']) || '').split('\n').filter(Boolean);

  /* ---- 4. 体积 ---- */
  const untrackedSized = untracked.map((f) => ({ f, s: bytes(path.join(repo, f)) }));
  const untrackedTotal = untrackedSized.reduce((a, b) => a + b.s, 0);

  /* ---- 5. 敏感项：路径级 + 内容级 ---- */
  const sensitiveRaw = [];
  const addSensitive = (file, why, extra) => sensitiveRaw.push({ file, why, ...(extra || {}) });

  /* ── 文件面：真凭据文件（逐条） ───────────────────────────── */
  for (const { f } of untrackedSized) {
    const why = classifyCredentialPath(f);
    if (why) addSensitive(f, why);
  }

  /* ── 目录面：永不备份目录**收成 1 条**（带文件数，不逐文件计数）──
   *  旧版把 `.appdata/` 的 890 个文件逐个算成敏感项 ⇒ 清单没人看得完，真信号被淹。 */
  const dirFaces = [];
  for (const d of NEVER_DIRS) {
    const inside = untrackedSized.filter((x) => classifyNeverDir(x.f) === d.why);
    if (inside.length) dirFaces.push({ dir: d.name + "/", why: d.why, files: inside.length, bytes: inside.reduce((a, b) => a + b.s, 0) });
  }
  /* 内容级：只扫未跟踪的小文件（已跟踪文件的内容审计属于另一件事，别在这里假装做了） */
  /* ── 内容面：只认真密钥形状；计数器（tokens: 0 之类）**不算** ── */
  for (const { f, s } of untrackedSized) {
    if (s > 1048576) continue;
    let txt = '';
    try { txt = fs.readFileSync(path.join(repo, f), 'utf8'); } catch (e) { continue; }
    const why = scanRealCredential(txt);
    if (why) addSensitive(f, why + '（内容命中）');
  }

  /* 同一文件命中多条规则 ⇒ 合成一条（路径面 + 内容面各命中一次时最容易重复） */
  const mergedMap = new Map();
  for (const it of sensitiveRaw) {
    const cur = mergedMap.get(it.file);
    if (!cur) mergedMap.set(it.file, { file: it.file, why: it.why });
    else if (cur.why.indexOf(it.why) < 0) cur.why = cur.why + ' ／ ' + it.why;
  }
  const mergedSensitive = [...mergedMap.values()];

  /* ---- 6. 自证清白：跑之后的快照 ---- */
  const statusAfter = git(repo, ['status', '--porcelain']) || '';
  const gitAfter = gitDirSnapshot(repo);
  const clean = statusBefore === statusAfter
    && gitBefore.files === gitAfter.files
    && gitBefore.bytes === gitAfter.bytes;

  /* ---- 7. 输出 ---- */
  const report = {
    repo,
    branch,
    upstream: upstream || null,
    remotes,
    commitsAhead: aheadCount,
    committed,
    willPush: {
      committedFiles: committed.length,
      trackedChanges: tracked.length,
      untrackedFiles: untrackedSized.length,
      untrackedBytes: untrackedTotal,
    },
    trackedTop: tracked.slice(0, L),
    untrackedTop: untrackedSized.sort((a, b) => b.s - a.s).slice(0, L).map((x) => ({ file: x.f, bytes: x.s, size: human(x.s) })),
    sensitive: mergedSensitive,
    dirFaces,
    /* 口径自述：敏感项 = **真凭据**（文件名面 + 内容面）；计数器类误报已排除 */
    sensitiveRule: '真凭据 = .credentials.yaml/.env/id_*/ *.key/*.pem + 形如真钥的值（sk-/gh?_/PEM/32+ 位随机串）；tokens: 0 等计数器不计入',
    neverBackup: NEVER_BACKUP,
    noSideEffect: {
      ok: clean,
      statusLinesBefore: statusLines.length,
      statusLinesAfter: statusAfter.split('\n').filter(Boolean).length,
      gitFilesBefore: gitBefore.files,
      gitFilesAfter: gitAfter.files,
      gitBytesBefore: gitBefore.bytes,
      gitBytesAfter: gitAfter.bytes,
    },
  };

  if (args.json) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else {
    console.log('异地备份 · dry-run（**不 commit、不 push、不发任何网络请求**）');
    console.log('仓库 ' + repo);
    console.log('分支 ' + branch + (upstream ? (' ｜ 上游 ' + upstream) : ' ｜ （没有上游）'));
    for (const r of remotes) console.log('  remote: ' + r);
    console.log('-'.repeat(78));
    console.log('会推什么：');
    console.log('  已提交待推      ' + (aheadCount === null ? '（没有上游，算不出）' : (aheadCount + ' 个提交')));
    for (const c of committed.slice(0, L)) console.log('    · ' + c);
    console.log('  已改未提交      ' + tracked.length + ' 个文件（**未 commit，本次不会推**）');
    for (const t of tracked.slice(0, L)) console.log('    · ' + t);
    if (tracked.length > L) console.log('    …另 ' + (tracked.length - L) + ' 个');
    console.log('  未跟踪文件      ' + untrackedSized.length + ' 个 / ' + human(untrackedTotal) + '（**未 add，本次不会推**）');
    for (const u of report.untrackedTop) console.log('    · ' + u.size + '\t' + u.file);
    if (untrackedSized.length > L) console.log('    …另 ' + (untrackedSized.length - L) + ' 个');
    console.log('-'.repeat(78));
    /* 敏感项分组：909 条逐行没人看得完，按**判据**聚合才看得见重点。
     * 分组顺序刻意把「真凭据」排在「运行时数据」前面（前者一进备份就是事故）。 */
    const sensitive = mergedSensitive;
    console.log('🔴 敏感项：' + (sensitive.length ? (sensitive.length + ' 个（**任何一个都不许进备份**）') : '无'));
    const groups = new Map();
    for (const it of sensitive) {
      const key = it.why;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(it.file);
    }
    const groupList = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
    for (const [why, files] of groupList) {
      console.log('    🔴 ' + String(files.length).padStart(4) + ' 个 —— ' + why);
      for (const file of files.slice(0, 2)) console.log('           · ' + file);
      if (files.length > 2) console.log('           …同组另 ' + (files.length - 2) + ' 个');
    }
    console.log('-'.repeat(78));
    console.log('永不备份（清单）：');
    for (const x of NEVER_BACKUP) console.log('  · ' + x);
    console.log('-'.repeat(78));
    console.log('副作用自检：' + (clean ? '✅ 干净（git status 与 .git 快照前后完全一致）'
      : ('❌ 不一致！status ' + report.noSideEffect.statusLinesBefore + '→' + report.noSideEffect.statusLinesAfter
        + ' ｜ .git ' + gitBefore.files + '→' + gitAfter.files + ' 个文件 / ' + human(gitBefore.bytes) + '→' + human(gitAfter.bytes))));
    console.log('真推命令（**我不执行，等老板点**）：');
    console.log('  git -C ' + JSON.stringify(repo) + ' push ' + (upstream ? upstream.split('/')[0] : 'origin') + ' HEAD');
  }

  process.exit(report.noSideEffect.ok ? 0 : 1);
}

if (require.main === module) main();

module.exports = { scanRealCredential, classifyCredentialPath, classifyNeverDir, NEVER_DIRS, REAL_CRED_CONTENT, REAL_CRED_PATH, NOT_SECRET_HINTS };

