#!/usr/bin/env node
/**
 * scripts/check-embedded-dsh.js —— 内置 DSH 实例**一键自检**（卡 tmw4vctcq）
 *
 * 一条命令输出 PASS/FAIL，七项：
 *   ① 服务在听（日志里的最后一条 `dsh web: http://127.0.0.1:<port>` + 真连那个端口）
 *   ② 当前这轮 boot 的 `failed to import` 为 0（同时打印全日志计数做对照）\n *   ③ 启动日志里出现 `model listing … loaded N model(s)`（没有 ⇒ 模型通道没起，多半是继承了 HTTP(S)_PROXY）
 *   ④ `profiles/web/package.json` 的 bundles 含点名插件（逐个点名，缺哪个写哪个）
 *   ⑤ `skills/ai-mind-map/SKILL.md` 存在 + 含关键行（小窗 / 阉割）
 *   ⑥ 凭据文件存在且非空（**只判存在与大小，绝不打印内容**）
 *   ⑦ 数据目录是工程内 `.appdata`，且旧路径 `%APPDATA%\AI MindMap` 不存在（=零新增的强口径）
 *   ⑧ **团队面板接线**（卡 tmw57yjvl）：`[dsh-company] loaded, members=N` 的 **N > 0**，且**盘上** teams.json
 *      指向的团队文件里 member 数 > 0。N=0 ⇒ FAIL 并提示跑接线脚本（"重启就空"的那类事故靠它拦）
 *   ⑨ 团队面板真出现在页面里 —— 本自检**不起 Electron** ⇒ 标 **UNKNOWN（需真帧）** 并写明该查什么；
 *      ⚠️ 卡里写的 `#web-ui-task-board` 在本版本**不存在**（全仓 0 命中），别拿它当判据
 *
 * 用法：
 *   node scripts/check-embedded-dsh.js                       # 默认查本仓库的 .appdata
 *   node scripts/check-embedded-dsh.js --home <dsh-home>     # 查别的实例（如主版本 .appdata）
 *   node scripts/check-embedded-dsh.js --json                # 机器可读
 * 退出码：全 PASS ⇒ 0；有 FAIL ⇒ 1（CI 可用）。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const net = require('net');
const os = require('os');

const REPO = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const out = { home: null, json: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--home') out.home = argv[++i];
    else if (a.startsWith('--home=')) out.home = a.slice(7);
  }
  return out;
}

const exists = (p) => { try { fs.statSync(p); return true; } catch (e) { return false; } };
const sizeOf = (p) => { try { return fs.statSync(p).size; } catch (e) { return -1; } };

/** 实例 = <userData>/dsh-home；日志在 <userData>/dsh-service.log */
function resolveInstance(args) {
  if (args.home) {
    const home = path.resolve(args.home);
    const userData = path.dirname(home);
    return { home, userData, source: '--home' };
  }
  const appdata = path.join(REPO, '.appdata');
  return { home: path.join(appdata, 'dsh-home'), userData: appdata, source: '工程内 .appdata' };
}

function readLog(userData) {
  for (const p of [path.join(userData, 'dsh-service.log'), path.join(userData, 'dsh-home', 'dsh-service.log')]) {
    if (exists(p)) return { path: p, text: fs.readFileSync(p, 'utf8') };
  }
  return { path: null, text: '' };
}

/** 当前这轮 boot 的日志段 = 倒数第二条 `dsh web:` 之后到文件尾（每条 web 行是上一轮的收尾） */
function currentBootSection(text) {
  const lines = text.split('\n');
  const idx = [];
  lines.forEach((l, i) => { if (/dsh web: http:\/\/127\.0\.0\.1:\d+/.test(l)) idx.push(i); });
  if (!idx.length) return { section: text, startLine: 1, webLine: null };
  const start = idx.length >= 2 ? idx[idx.length - 2] : 0;
  return { section: lines.slice(start).join('\n'), startLine: start + 1, webLine: lines[idx[idx.length - 1]] };
}

function tcpProbe(port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); resolve(true); });
    s.setTimeout(timeoutMs, () => { s.destroy(); resolve(false); });
    s.on('error', () => resolve(false));
  });
}

const REQUIRED_BUNDLES = [
  'dsh-inline-visual',
  'dsh-company',
  'dsh-pin-memo',
  'dsh-session-bridge',
  'dsh-session-merge',
  'dsh-prompt-enhance',
  'dsh-approval-plus',
  '@khorsheed/dsh-client-message-tools',
  'dsh-cost-meter',
];

const SKILL_KEYS = ['小窗', '阉割'];

(async () => {
  const args = parseArgs(process.argv);
  const inst = resolveInstance(args);
  const checks = [];
  /* add 的三态：true=PASS / false=FAIL / **null=UNKNOWN（做不到，需真帧；不算 FAIL，也不许当 PASS 读）** */
  const add = (name, ok, detail) => checks.push({ name, ok: ok === null ? null : !!ok, detail: detail || '' });

  /* ① 服务 */
  const log = readLog(inst.userData);
  const boot = currentBootSection(log.text);
  let port = null;
  if (boot.webLine) { const m = /:(\d+)\//.exec(boot.webLine); if (m) port = Number(m[1]); }
  const listening = port ? await tcpProbe(port) : false;
  add('① 服务在听', !!port && listening,
    port ? `port=${port} ｜ ${boot.webLine.trim()} ｜ TCP ${listening ? '可连' : '连不上'}` : `没找到 dsh web 行（日志：${log.path || '不存在'}）`);

  /* ② 导入错误 */
  const cur = (boot.section.match(/failed to import/g) || []).length;
  const all = (log.text.match(/failed to import/g) || []).length;
  add('② failed to import = 0', cur === 0, `本轮段落（自第 ${boot.startLine} 行起）= ${cur} ｜ 全日志 = ${all}（历史，仅对照）`);

  /* ②b 模型清单：没有它 = 模型通道根本没起来（最典型的成因是继承了 HTTP(S)_PROXY，见卡 tmw4voa5d） */
  /* 只看**最后一条**模型相关日志：一轮里可能 listing 失败后又成功（重试），也可能反过来 —— 以最后一次为准 */
  const modelLines = boot.section.split('\n').filter((l) => /model listing/.test(l));
  const lastModelLine = modelLines.length ? modelLines[modelLines.length - 1] : '';
  const modelListed = /loaded\s+\d+\s+model\(s\)/.test(lastModelLine) ? lastModelLine.trim() : null;
  const listFailed = /failed/.test(lastModelLine);
  const transportErr = /Connection error|TRANSPORT/.test(boot.section);
  const proxyEnv = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']
    .filter((k) => process.env[k]);
  let why = '';
  if (modelListed) why = modelListed;
  else if (listFailed || transportErr) {
    /* 日志里**确实有失败痕迹** ⇒ 才把"代理继承"说成主因，这是实测出来的因果，不是猜 */
    why = '本轮段落里 model listing 没成功' + (listFailed ? '（有 failed 行）' : '') + (transportErr ? '（有 TRANSPORT/Connection error）' : '')
      + '\n       ⚠ 多半是继承了 HTTP(S)_PROXY：Electron 会照着代理发模型请求，被策略代理拒 ⇒ Connection error (TRANSPORT)'
      + (proxyEnv.length ? '\n       运行本自检的进程确实带着：' + proxyEnv.join(', ') + ' ⇒ 起实例前把这几个变量删掉（.review/20261106-系统阻塞/start-noproxy.js 已处理；start-personal.js 也已清）' : '');
  } else {
    why = '本轮 boot 还没有 model listing（刚重启、还没发过消息时是正常的）⇒ 发一句话或等一次模型调用后再跑本自检';
  }
  /* 反向信号：本轮里出现"模型请求失败"也算红 —— 只认 listing 会漏掉"listing 过了但聊天仍 TRANSPORT"的情况 */
  const chatBroken = /Connection error|TRANSPORT/.test(boot.section) || listFailed;
  if (modelListed && chatBroken) why += '\n       ⚠ 虽然 listing 成功，但本轮还有失败痕迹（Connection error / TRANSPORT / listing failed）—— 模型通道不算通';
  add('③ 启动日志含 model listing（模型通道已起）', !!modelListed && !chatBroken, why);

  /* ④ bundles */
  const pkgPath = path.join(inst.home, 'profiles', 'web', 'package.json');
  let bundles = [];
  try { bundles = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).dsh.profile.bundles || []; } catch (e) { /* 留空 */ }
  const missing = REQUIRED_BUNDLES.filter((b) => bundles.indexOf(b) < 0);
  /* 光在 package.json 里写着不算：**磁盘上得真能解析到**（profiles/web/node_modules → profiles/node_modules → plugins/），
   * 否则 DSH 会打 "cannot resolve profile bundle" 然后静默 skipping。这条是"改名插件"能把③判红的唯一原因。 */
  const onDisk = (b) => [
    path.join(inst.home, 'profiles', 'web', 'node_modules', b),
    path.join(inst.home, 'profiles', 'node_modules', b),
    path.join(inst.home, 'plugins', b),
  ].some((p) => exists(p));
  const broken = REQUIRED_BUNDLES.filter((b) => bundles.indexOf(b) >= 0 && !onDisk(b));
  add('④ bundles 含点名插件且磁盘可达', bundles.length > 0 && missing.length === 0 && broken.length === 0,
    `bundles=${bundles.length} 条 ｜ 未登记 ${missing.length ? missing.join(', ') : '无'} ｜ 登记了但磁盘找不到 ${broken.length ? broken.join(', ') : '无'}`);

  /* ⑤ skill 注入 */
  const skillCands = [
    path.join(inst.home, 'skills', 'ai-mind-map', 'SKILL.md'),
    path.join(os.homedir(), '.dsh', 'skills', 'ai-mind-map', 'SKILL.md'),
    path.join(REPO, 'SKILL.md'),
  ];
  const skill = skillCands.find((p) => exists(p));
  let skillText = '';
  let srcText = '';
  if (skill) { try { skillText = fs.readFileSync(skill, 'utf8'); } catch (e) { /* 留空 */ } }
  const hitKeys = SKILL_KEYS.filter((k) => skillText.indexOf(k) >= 0);
  /* 内置实例里那份 skill 常是**指针技能**（3 KB 左右，正文写"真源与全部文档在 <路径>"）——
   * 关键规范行不在它身上，而在它指向的真源 SKILL.md 里。两处都认，但要说清在哪命中。 */
  let srcPath = '';
  let srcHit = [];
  if (skill && hitKeys.length < SKILL_KEYS.length) {
    const m = /真源[^\n]*?`([^\n`]+\.md)`/.exec(skillText) || /真源与全部文档在`?\s*([^\n`]+)/.exec(skillText);
    const guess = m ? m[1].trim() : '';
    const cands = [guess, path.join(REPO, 'SKILL.md'), path.join(guess, 'SKILL.md')].filter(Boolean);
    for (const c of cands) {
      const p = c.endsWith('.md') ? c : path.join(c, 'SKILL.md');
      if (exists(p)) {
        const t = fs.readFileSync(p, 'utf8');
        const hit = SKILL_KEYS.filter((k) => t.indexOf(k) >= 0);
        if (hit.length > srcHit.length) { srcPath = p; srcHit = hit; srcText = t; }
      }
    }
  }
  const totalHits = new Set([...hitKeys, ...srcHit]);
  const okSkill = !!skill && (hitKeys.length === SKILL_KEYS.length || srcHit.length === SKILL_KEYS.length);
  add('⑤ SKILL.md 已注入且含关键行', okSkill,
    skill
      ? `${skill}（${Buffer.byteLength(skillText)} B）` + (hitKeys.length === SKILL_KEYS.length
        ? `｜ 本体命中 [${hitKeys.join(', ')}]`
        : `｜ 本体是指针技能（命中 ${hitKeys.length}/${SKILL_KEYS.length}），真源 ${srcPath || '(未定位)'} 命中 [${srcHit.join(', ') || '无'}]`)
      : '没找到 SKILL.md');

  /* ⑥ 凭据（只判存在与大小） */
  const credPath = path.join(inst.home, '.credentials.yaml');
  const credSize = sizeOf(credPath);
  add('⑥ 凭据文件存在且非空', credSize > 0, credPath + `（${credSize > 0 ? credSize + ' B' : '不存在'}；内容不读取）`);

  /* ⑦ 数据目录 */
  const base = path.basename(inst.userData);
  const inProject = base === '.appdata';
  const legacy = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'AI MindMap');
  const legacyExists = exists(legacy);
  let legacyFiles = 0;
  if (legacyExists) {
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const q = path.join(d, e.name); if (e.isDirectory()) { try { if (!fs.lstatSync(q).isSymbolicLink()) walk(q); } catch (err) { /* 跳过 */ } } else legacyFiles++; } };
    try { walk(legacy); } catch (e) { /* 跳过 */ }
  }
  add('⑦ 工程内 .appdata 且旧路径零新增', inProject && !legacyExists,
    `userData=${inst.userData}（${inProject ? '工程内' : '**不是 .appdata**'}）｜ 旧路径 ${legacy}：${legacyExists ? `**仍存在，${legacyFiles} 文件**` : '已不存在（=零新增）'}`);

  /* ⑧ 团队面板接线（卡 tmw57yjvl）：日志 `[dsh-company] loaded, members=N` 的 N 必须 > 0。
   * **为什么不能只信日志**：那行是**上一轮启动时**打的，数据后来可能被清空/回滚（"重启就空"就是这么来的）
   * ⇒ 同时读盘上 `dsh-company/teams.json` 指向的团队文件里的 member 数，两处都 > 0 才算 PASS。 */
  const dcDir = path.join(inst.home, 'dsh-company');
  const dcLogLines = boot.section.split('\n').filter((l) => /\[dsh-company\] loaded, members=\d+/.test(l));
  const dcLastLine = dcLogLines.length ? dcLogLines[dcLogLines.length - 1].trim() : '';
  const dcLogN = dcLogLines.length ? Number(/members=(\d+)/.exec(dcLastLine)[1]) : null;
  let dcActive = '';
  let dcDiskN = null;
  try {
    const idx = JSON.parse(fs.readFileSync(path.join(dcDir, 'teams.json'), 'utf8'));
    dcActive = String(idx.active || '');
    const tf = path.join(dcDir, 'teams', dcActive + '.json');
    if (exists(tf)) {
      const t = JSON.parse(fs.readFileSync(tf, 'utf8'));
      dcDiskN = t && t.members && typeof t.members === 'object' ? Object.keys(t.members).length : 0;
    }
  } catch (e) { /* 读不到就留 null（下面按 FAIL 处理并说清读不到哪一步） */ }
  const dcOk = dcLogN !== null && dcLogN > 0 && dcDiskN !== null && dcDiskN > 0;
  let dcDetail = `日志 members=${dcLogN === null ? '(无 loaded 行)' : dcLogN}`
    + ` ｜ 盘上 active=${dcActive || '(读不到 teams.json)'}`
    + ` ｜ teams/${dcActive || '?'}.json members=${dcDiskN === null ? '(读不到)' : dcDiskN}`;
  if (dcLogN !== null && dcLogN > 0 && !(dcDiskN > 0)) {
    dcDetail += '\n       ⚠ 日志说有人、**盘上却是空壳** ⇒ 数据侧被清过（日志是上一轮的，不算数）';
  }
  if (!dcOk) {
    dcDetail += '\n       ⇒ 数据侧空壳：跑接线脚本 node scripts/dsh-company-sync.js --apply --with-sessions'
      + '（不跑 = 面板 0 岗位、状态点全"未知"）';
  }
  add('⑧ 团队面板接线（loaded members=N > 0 且盘上非空壳）', dcOk, dcDetail);

  /* ⑨ 团队面板真出现在页面里：本自检**不起 Electron**（与 ③ 同一条边界）⇒ 只能标 UNKNOWN「需真帧」。 */
  add('⑨ 团队面板在实例页面里出现（需真帧）', null,
    '本自检不起 Electron ⇒ UNKNOWN。真帧做法：node scripts/realframe.js --export-window → 看 .realframe/<ts>/*.png；'
    + 'DOM 判据用 dshco-root / dshco-member（dsh-company 客户端的真实类名）。'
    + '\n       ⚠ 卡里写的 #web-ui-task-board 在本版本 **不存在**（全仓 0 命中，2026-11-07 核）—— 按它会得到恒假 FAIL。');

  /* 输出 */
  if (args.json) {
    console.log(JSON.stringify({ instance: inst, checks, ok: checks.every((c) => c.ok !== false), unknown: checks.filter((c) => c.ok === null).length }, null, 2));
  } else {
    console.log('内置 DSH 自检 ｜ 实例: ' + inst.home + ' ｜ 来源: ' + inst.source);
    console.log('日志: ' + (log.path || '(无)'));
    console.log('-'.repeat(78));
    for (const c of checks) {
      console.log((c.ok === true ? '[PASS] ' : c.ok === false ? '[FAIL] ' : '[UNKNOWN] ') + c.name);
      console.log('       ' + c.detail);
    }
    const bad = checks.filter((c) => c.ok === false).length;
    const unk = checks.filter((c) => c.ok === null).length;
    const pass = checks.length - bad - unk;
    console.log('-'.repeat(78));
    if (bad === 0) {
      console.log(`全部 ${pass} 项 PASS` + (unk ? ` ｜ ${unk} 项 UNKNOWN（需真帧，不算 FAIL）` : ''));
    } else {
      console.log(`${bad} / ${checks.length} 项 FAIL` + (unk ? ` ｜ ${unk} 项 UNKNOWN` : ''));
    }
  }
  process.exit(checks.every((c) => c.ok !== false) ? 0 : 1);
})();
