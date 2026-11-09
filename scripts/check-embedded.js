#!/usr/bin/env node
/**
 * scripts/check-embedded.js —— **内置实例可用性**一条命令验（卡 tmw53nmjn）
 *
 * 背景：所有人都在踩同一类坑 —— 不知道内置实例能不能用、缺什么、缺到哪一步。
 * 现在一次输出**六项 PASS/FAIL**，每项都写清判据与"怎么修"：
 *
 *   ① 服务在听        —— 启动日志最后一条 `dsh web: http://127.0.0.1:<port>` + 真 TCP 探活
 *   ② 导入无报错      —— 本次 boot 段里 `failed to import` 计数 = 0
 *   ③ bundles 齐      —— `profiles/web/package.json` 的 dsh.profile.bundles **逐个点名**含 `dsh-inline-visual`
 *   ④ 技能已注入      —— `skills/ai-mind-map/SKILL.md` 存在且含「触发判据」
 *   ⑤ 补丁含判据      —— `profiles/web/cordis.patch.yml` 含 `VISUAL_RULES`（**侧栏 0/3 的根因**）
 *   ⑥ 凭据在          —— 凭据文件存在且非空（**只判路径与大小，绝不读内容**）
 *
 * 用法：
 *   node scripts/check-embedded.js                      # 默认查 <仓库>/.appdata/dsh-home
 *   node scripts/check-embedded.js --home <dsh-home>
 *   node scripts/check-embedded.js --json
 * 退出码：六项全 PASS ⇒ 0；任一 FAIL ⇒ 1。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const net = require('net');

const REPO = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const o = { home: null, json: false, stalePaths: false, roots: [] };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') o.json = true;
    else if (a === '--stale-paths') o.stalePaths = true;
    else if (a === '--root') o.roots.push(argv[++i]);
    else if (a === '--home') o.home = argv[++i];
    else if (a.startsWith('--home=')) o.home = a.slice(7);
  }
  return o;
}

/** 旧路径判据：实例从 %APPDATA%\AI MindMap 搬到工程内 .appdata 后，
 *  任何**配置**还指着旧绝对路径都会在启动时报 ENOENT（permission-rules 就这样静默失效）。
 *  这里把"还有谁指着旧路径"做成一条可复跑的命令（卡 tmw55sw00 ④）。 */
const STALE_RE = /AppData[\\/]+Roaming[\\/]+AI\s*MindMap/i;
const STALE_SKIP = new Set(['node_modules', 'Local Storage', 'Cache', 'GPUCache', 'Code Cache', 'blob_storage', 'Session Storage']);
const STALE_EXT = /\.(ya?ml|json|cmd|bat|ps1)$/i;

function scanStalePaths(roots) {
  const hits = [];
  const walk = (dir, depth) => {
    if (depth > 6) return;
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) {
      if (STALE_SKIP.has(e.name)) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { walk(p, depth + 1); continue; }
      if (!STALE_EXT.test(e.name)) continue;
      let txt = '';
      try { txt = fs.readFileSync(p, 'utf8'); } catch (e) { continue; }
      if (!STALE_RE.test(txt)) continue;
      /* 值可能跨行（YAML 折行）⇒ 归一化后再截片段，避免"看着没有其实有" */
      const flat = txt.replace(/\s*\n\s*/g, ' ');
      const m = flat.match(/.{0,50}AppData[\\/]+Roaming[\\/]+AI\s*MindMap.{0,70}/i);
      hits.push({ file: p, snippet: (m ? m[0] : '').replace(/\s+/g, ' ').slice(0, 150) });
    }
  };
  for (const r of roots) if (r && fs.existsSync(r)) walk(r, 0);
  return hits;
}

/** 真 TCP 探活（不信任日志里的端口，连一下才算"在听"） */
function tcpAlive(port, host) {
  return new Promise((resolve) => {
    const sock = net.connect({ port, host: host || '127.0.0.1' });
    let done = false;
    const fin = (v) => { if (!done) { done = true; try { sock.destroy(); } catch (e) { /* ignore */ } resolve(v); } };
    sock.once('connect', () => fin(true));
    sock.once('error', () => fin(false));
    setTimeout(() => fin(false), 1500);
  });
}

function readJsonSafe(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; }
}

async function main() {
  const args = parseArgs(process.argv);
  const home = args.home ? path.resolve(args.home) : path.join(REPO, '.appdata', 'dsh-home');

  /* ④' `--stale-paths`：只列"还指着旧 %APPDATA%\AI MindMap 的配置"，不跑六项。
   *   为什么单独一档：六项是"现在能不能用"，这一档是"搬家的残留有没有清干净"，
   *   两者的修法完全不同（一个是补配置，一个是改路径），混在一行里会互相淹没。 */
  if (args.stalePaths) {
    const roots = args.roots.length ? args.roots : [home, path.join(REPO, '.appdata', 'dsh-home')];
    const uniq = Array.from(new Set(roots.map((p) => path.resolve(p))));
    const hits = scanStalePaths(uniq);
    if (args.json) console.log(JSON.stringify({ roots: uniq, hits }, null, 2));
    else {
      console.log('旧路径残留扫描（%APPDATA%\\AI MindMap）｜ 扫 ' + uniq.length + ' 个根：' + uniq.join(' ｜ '));
      console.log('-'.repeat(78));
      if (!hits.length) console.log('（干净：没有任何配置还指着旧路径）');
      for (const h of hits) console.log('[旧路径] ' + h.file + '\n         ' + h.snippet);
      console.log('-'.repeat(78));
      console.log(hits.length ? (hits.length + ' 处残留') : '0 处残留');
    }
    process.exit(hits.length ? 1 : 0);
  }

  const profile = path.join(home, 'profiles', 'web');
  const pkgFile = path.join(profile, 'package.json');
  const patchFile = path.join(profile, 'cordis.patch.yml');
  const skillFile = path.join(home, 'skills', 'ai-mind-map', 'SKILL.md');
  const credFile1 = path.join(home, '.credentials.yaml');
  const credFile2 = path.join(home, 'credentials.yaml');
  const logFile = path.join(REPO, '.appdata', 'dsh-service.log');

  const rows = [];
  const add = (name, ok, why, fix) => rows.push({ name, ok: !!ok, why: why || '', fix: ok ? '' : (fix || '') });

  /* ① 服务在听 */
  let port = null;
  let logText = '';
  try { logText = fs.readFileSync(logFile, 'utf8'); } catch (e) { logText = ''; }
  const webLines = logText.split('\n').filter((l) => /dsh web: http:\/\/127\.0\.0\.1:(\d+)/.test(l));
  if (webLines.length) {
    const m = webLines[webLines.length - 1].match(/dsh web: http:\/\/127\.0\.0\.1:(\d+)/);
    port = m ? Number(m[1]) : null;
  }
  const alive = port ? await tcpAlive(port) : false;
  add('① 服务在听', alive,
    port ? ('端口 ' + port + ' ｜ 日志行 ' + webLines.length + ' 条 ｜ TCP ' + (alive ? '可连' : '连不上')) : '启动日志里没有 `dsh web:` 行',
    '启动内置实例（打开应用或 `node scripts/start-personal.js`），让日志出现 `dsh web: http://127.0.0.1:<port>`');

  /* ② 导入无报错（只看**本次 boot 段**：最后一条 dsh web 行之后的日志） */
  const lastWebIdx = logText.lastIndexOf('dsh web: http://127.0.0.1:');
  const bootSection = lastWebIdx >= 0 ? logText.slice(lastWebIdx) : logText;
  const importFails = (bootSection.match(/failed to import/g) || []).length;
  add('② 导入无报错', importFails === 0,
    '本次 boot 段 `failed to import` 计数 = ' + importFails,
    '看日志里被点名的插件包，补依赖（junctions）或禁用该 bundle');

  /* ③ bundles 逐个点名 */
  const pkg = readJsonSafe(pkgFile);
  const bundles = (pkg && pkg.dsh && pkg.dsh.profile && Array.isArray(pkg.dsh.profile.bundles)) ? pkg.dsh.profile.bundles : [];
  const named = Array.isArray(bundles) ? bundles : [];
  const hasVisual = named.some((b) => String(b).includes('dsh-inline-visual'));
  add('③ bundles 含 dsh-inline-visual', hasVisual,
    'bundles 共 ' + named.length + ' 条 ｜ ' + (hasVisual ? '已含 dsh-inline-visual' : '**缺** dsh-inline-visual'),
    '把 `dsh-inline-visual` 加进 `profiles/web/package.json` 的 `dsh.profile.bundles`');

  /* ④ 技能已注入且含「触发判据」 */
  let skillText = '';
  let skillSize = 0;
  try { skillText = fs.readFileSync(skillFile, 'utf8'); skillSize = Buffer.byteLength(skillText); } catch (e) { skillText = ''; }
  const hasTrigger = skillText.indexOf('触发判据') >= 0;
  add('④ 技能含「触发判据」', skillSize > 0 && hasTrigger,
    skillFile ? (skillSize ? (skillSize + ' B ｜ ' + (hasTrigger ? '含触发判据' : '**没有**触发判据章节')) : '文件不存在') : '路径为空',
    '把仓库 `SKILL.md` 的「触发判据」章节同步进 `<home>/skills/ai-mind-map/SKILL.md`');

  /* ⑤ 补丁含 VISUAL_RULES（侧栏 0/3 的根因） */
  let patchText = '';
  try { patchText = fs.readFileSync(patchFile, 'utf8'); } catch (e) { patchText = ''; }
  const hasVisualRules = patchText.indexOf('VISUAL_RULES') >= 0;
  add('⑤ 补丁含 VISUAL_RULES', hasVisualRules,
    patchFile ? (patchText ? (Buffer.byteLength(patchText) + ' B ｜ ' + (hasVisualRules ? '含 VISUAL_RULES' : '**没有** VISUAL_RULES（侧栏画图判据进不了上下文）')) : '文件不存在') : '路径为空',
    '往 `profiles/web/cordis.patch.yml` 追加 VISUAL_RULES 段（见 `.review/20261107-阉割版真在用/README.md` §7）');

  /* ⑥ 凭据存在（只判路径与大小，绝不读内容） */
  let credPath = null;
  let credSize = 0;
  for (const p of [credFile1, credFile2]) {
    try {
      const st = fs.statSync(p);
      if (st.isFile()) { credPath = p; credSize = st.size; break; }
    } catch (e) { /* 继续找下一个 */ }
  }
  add('⑥ 凭据文件在', !!credPath && credSize > 0,
    credPath ? (path.basename(credPath) + ' ｜ ' + credSize + ' B（只判路径与大小，未读内容）') : '两个候选路径都不存在',
    '登录一次或把凭据写到 `<home>/.credentials.yaml`');

  /* 输出 */
  const failed = rows.filter((r) => !r.ok);
  if (args.json) {
    console.log(JSON.stringify({ home, ok: failed.length === 0, rows }, null, 2));
  } else {
    console.log('内置实例可用性检查 ｜ ' + home);
    console.log('-'.repeat(78));
    for (const r of rows) console.log('[' + (r.ok ? 'PASS' : 'FAIL') + '] ' + r.name + ' —— ' + r.why);
    console.log('-'.repeat(78));
    console.log(failed.length ? (failed.length + ' / ' + rows.length + ' 项 FAIL') : ('六项全 PASS（' + rows.length + ' / ' + rows.length + '）'));
    for (const r of failed) console.log('  ↳ 修 ' + r.name + '：' + r.fix);
  }
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error('[check-embedded] 内部错误：' + ((e && e.stack) || e)); process.exit(2); });
