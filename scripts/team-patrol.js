#!/usr/bin/env node
/**
 * scripts/team-patrol.js —— 团队巡检的**脚本判定**（卡 tmw4vxxc5）
 *
 * 目的：把"凭感觉报停滞"换成一条命令能复核的六类判定。每条都给 **卡号 + 人名 + 一句原因**。
 *
 * 六类：
 *   ① 空手        — 岗位**在办 0 且排队 0**（人闲着，没有任何活）
 *   ② 排队未开工  — 有 pending 卡，但该岗位会话**已空闲 >10 分钟**（有活没动）
 *   ③ 假绿        — report.note 命中「直接标记完成 / 已完成 / 修好了」这类词，
 *                   却**既没写路径也没有数字**（没有可核对的证据）
 *   ④ 真阻塞      — state=blocked 且 **>30 分钟没动**（打印 note 里的原因）
 *   ⑤ 等人        — note 里出现「等助理 / 等老板 / 要读数 / 待决定」（等人不是停滞，是待办）
 *   ⑥ 系统错误    — note/标题里出现 `{{model}}` 无值、provider/model 缺失之类（归"等修复"）
 *   ⑧ 低分卡      — acceptance 按 `scripts/card-score.js` 打分 **< 2 分**（缺命令/预期值/产物路径），
 *                   建卡质量不合格 ⇒ 先补 acceptance 再开工（复用同一份打分函数，不抄第二份正则）
 *   ⑦ 退回未闭环  — 卡被**退回**后超过 N 分钟（默认 30）**note 与状态都没变** ⇒ 退回无人处理；
 *                   卡已被删/改名也报（退回无从核对）。闭环口径：note 变了 或 状态变了 或 已完成 ⇒ 移出清单。
 *                   数据源：`team.relations` 里的退回条目 → sidecar `~/.dsh/dsh-company/reopen-track.json`
 *
 * **不报**：卡龄 / 停滞时长本身（"卡放了 3 天"不是问题）；`state=ready` **不算**停滞（等人来收，
 * 不是它出差错）。这两条是本脚本的**判别力来源** —— 否则它只会把"老卡"全刷一遍。
 *
 * 用法：
 *   node scripts/team-patrol.js                 # 读 ~/.dsh 的当前团队
 *   node scripts/team-patrol.js --home <DSH_HOME> [--team <id>] [--json]
 *   node scripts/team-patrol.js --team-file <path.json>   # 直接指定团队文件（做判别力测试用）
 * 退出码：①-⑥ 有任何一条 ⇒ 1；全干净 ⇒ 0。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const { scoreCard } = require('./card-score.js');
const { spawnSync } = require('child_process');
const ROOT_ = path.resolve(__dirname, '..');
const reopenTrack = require('./reopen-track.js');

const IDLE_MS = 10 * 60 * 1000;      // ② 有 pending 且会话空闲 >10 分钟
const BLOCKED_MS = 30 * 60 * 1000;   // ④ blocked 且 >30 分钟没动

function parseArgs(argv) {
  const o = { home: null, team: null, teamFile: null, json: false, reopenMinutes: null };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') o.json = true;
    else if (a === '--home') o.home = argv[++i];
    else if (a === '--team') o.team = argv[++i];
    else if (a === '--team-file') o.teamFile = argv[++i];
    else if (a.startsWith('--home=')) o.home = a.slice(7);
    else if (a.startsWith('--team=')) o.team = a.slice(7);
    else if (a.startsWith('--team-file=')) o.teamFile = a.slice(13);
  }
  return o;
}

function loadTeam(args) {
  if (args.teamFile) {
    const p = path.resolve(args.teamFile);
    return { team: JSON.parse(fs.readFileSync(p, 'utf8')), file: p, home: null };
  }
  const home = args.home || process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  const base = path.join(home, 'dsh-company');
  const idx = JSON.parse(fs.readFileSync(path.join(base, 'teams.json'), 'utf8'));
  const id = args.team || idx.active;
  const file = path.join(base, 'teams', id + '.json');
  return { team: JSON.parse(fs.readFileSync(file, 'utf8')), file, home };
}

const now = Date.now();
const mins = (ms) => Math.round(ms / 60000);

/** 会话空闲时长：拿 <DSH_HOME>/sessions 里对应 sessionId 目录的最近修改时间 */
function sessionIdleMs(home, sessionId) {
  if (!home || !sessionId) return null;
  const root = path.join(home, 'sessions');
  if (!fs.existsSync(root)) return null;
  let best = null;
  const walk = (d, depth) => {
    if (depth > 2) return;
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      const q = path.join(d, e.name);
      if (e.isDirectory()) {
        if (e.name.indexOf(sessionId) >= 0) {
          const st = fs.statSync(q);
          if (!best || st.mtimeMs > best) best = st.mtimeMs;
        }
        walk(q, depth + 1);
      }
    }
  };
  try { walk(root, 0); } catch (e) { return null; }
  return best ? now - best : null;
}

const FAKE_GREEN = /直接标记完成|已完成|修好了|搞定了/;
const HAS_NUMBER = /\d/;
const HAS_PATH = /[A-Za-z]:\\|\/|\.js\b|\.md\b|\.json\b|\.png\b|`[^`]+`/;
const WAITING = /等助理|等老板|要读数|待决定/;
const SYS_ERR = /\{\{model\}\}|has no provider\/model|prompt variable .* no value|模型无值/;

function main() {
  const args = parseArgs(process.argv);
  const { team, file, home } = loadTeam(args);
  const tasks = Array.isArray(team.tasks) ? team.tasks : [];
  const members = team.members && typeof team.members === 'object' ? team.members : {};
  const findings = [];
  const add = (kind, id, who, why) => findings.push({ kind, id: id || '-', who: who || '-', why });

  const byOwner = (name) => tasks.filter((t) => t && t.owner === name);
  const isLive = (t) => t && (t.status === 'in_progress' || t.status === 'pending');

  /* ① 空手：岗位在办 0 且排队 0 */
  for (const name of Object.keys(members)) {
    const mine = byOwner(name);
    const active = mine.filter((t) => t.status === 'in_progress').length;
    const queued = mine.filter((t) => t.status === 'pending').length;
    if (active === 0 && queued === 0) add('① 空手', '-', name, `在办 0、排队 0（名下共 ${mine.length} 张历史卡）`);
  }

  for (const t of tasks) {
    if (!t || !t.id) continue;
    const note = String((t.report && t.report.note) || '');
    const state = String((t.report && t.report.state) || '');

    /* ② 排队未开工：有 pending 卡 + 会话空闲 >10 分钟 */
    if (t.status === 'pending') {
      const sid = (members[t.owner] || {}).sessionId;
      const idle = sessionIdleMs(home, sid);
      if (idle !== null && idle > IDLE_MS) {
        add('② 排队未开工', t.id, t.owner, `pending 卡 + 会话已空闲 ${mins(idle)} 分钟（>10）`);
      }
    }

    /* ③ 假绿：完成类措辞 + 既无路径也无数字 */
    if (FAKE_GREEN.test(note) && !HAS_NUMBER.test(note) && !HAS_PATH.test(note)) {
      add('③ 假绿', t.id, t.owner, `note 说"${note.slice(0, 24)}"但既无路径也无数字`);
    }

    /* ④ 真阻塞：blocked 且 >30 分钟没动 */
    if (state === 'blocked') {
      const at = (t.report && t.report.at) || t.startedAt || t.createdAt || 0;
      const age = at ? now - at : 0;
      if (age > BLOCKED_MS) add('④ 真阻塞', t.id, t.owner, `blocked 已 ${mins(age)} 分钟未动：${note.slice(0, 40) || '(无 note)'}`);
    }

    /* ⑤ 等人 */
    if (WAITING.test(note) && state !== 'blocked') {
      add('⑤ 等人', t.id, t.owner, `note 提到等待：${note.slice(0, 40)}`);
    }

    /* ⑥ 系统错误 */
    if (SYS_ERR.test(note) || SYS_ERR.test(String(t.title || ''))) {
      add('⑥ 系统错误', t.id, t.owner, '环境/装配问题（归"等修复"，不催办）');
    }

    /* ⑧ 低分卡（卡 tmw551r74）：acceptance < 2 分 = 建卡质量不合格（复用 card-score 的打分函数） */
    if (t.status !== 'completed') {
      const sc = scoreCard({ id: t.id, owner: t.owner, status: t.status, title: t.title, acceptance: t.acceptance });
      if (sc.total < 2) {
        const lack = sc.items.filter((i) => !i.got).map((i) => i.label).join('、');
        add('⑧ 低分卡', t.id, t.owner, 'acceptance ' + sc.total + '/3 分（缺：' + lack + '）');
      }
    }
  }

  /* ⑦ 退回未闭环（卡 tmw52k0vt）：退回后 N 分钟内 note 与状态都没变 ⇒ 报"退回无人处理"。
   *  数据从 relations 现算（sidecar 只存**基线快照**：靠它才判得出"note 变没变"）。
   *  ⚠️ `--team-file`（判别力测试）**不写** sidecar，免得测试污染真团队的追踪表。 */
  let reopenRows = [];
  try {
    const trackFile = reopenTrack.defaultTrackPath(home);
    const pr = reopenTrack.pruneTrack(trackFile, team, { who: 'team-patrol', home });
    if (pr.changed) console.log('[patrol] 追踪剪枝：' + pr.log);
    const prev = reopenTrack.readTrack(trackFile);
    const staleMs = Number(args.reopenMinutes) ? Number(args.reopenMinutes) * 60 * 1000 : reopenTrack.REOPEN_STALE_MS;
    const { stale, entries } = reopenTrack.refresh(team, prev, Date.now(), staleMs);
    reopenRows = stale;
    if (!args.teamFile) {
      try { reopenTrack.writeTrack(trackFile, { entries }); } catch (e) { /* 写不进去不影响判定 */ }
    }
    for (const r of stale) {
      const who = r.owner || (r.to ? r.to : '-');
      add('⑦ 退回未闭环', r.id, who, r.why + (r.by ? '（退回人 @' + r.by + (r.to ? ' → @' + r.to : '') + '）' : ''));
    }
  } catch (e) {
    console.log('[patrol] ⑦ 退回追踪算不出来：' + ((e && e.message) || e) + '（不影响 ①-⑥ 的结论）');
  }

  /* ⑨ 判据自动化汇总（卡 tmw55s2bw）：读 verify-last.json（没有就现跑一次快照，不阻塞巡检） */
  let verifyLine = null;
  try {
    const vf = path.join(ROOT_, '.mm-runtime', 'verify-last.json');
    let rec = null;
    if (fs.existsSync(vf)) { try { rec = JSON.parse(fs.readFileSync(vf, 'utf8')); } catch { rec = null; } }
    if (!rec) {
      const r = spawnSync(process.execPath, [path.join(ROOT_, 'scripts', 'verify-all.js'), '--json'], { cwd: ROOT_, encoding: 'utf8', timeout: 120000 });
      try { rec = JSON.parse((r.stdout || '').trim()); } catch { rec = null; }
    }
    if (rec) {
      verifyLine = '⑨ verify ' + rec.pass + 'P/' + rec.warn + 'W/' + rec.fail + 'F' + (rec.fail ? ' ⚠️ 有判红' : '');
      if (rec.fail) {
        const bad = (rec.rows || []).filter((x) => x.verdict === 'FAIL').map((x) => x.id);
        for (const id of bad) add('⑨ 判据判红', id, 'verify-all', '该条判据不满足（见 node scripts/verify-all.js --only ' + id + '）');
      }
    }
  } catch (e) { verifyLine = '⑨ verify 采不到（' + ((e && e.message) || e) + '）'; }

  /* 输出 */
  if (args.json) {
    console.log(JSON.stringify({ file, findings, ok: findings.length === 0 }, null, 2));
  } else {
    console.log('团队巡检 ｜ 团队文件: ' + file);
    console.log('任务 ' + tasks.length + ' 张 ｜ 成员 ' + Object.keys(members).length + ' 人 ｜ 判定 ' + findings.length + ' 条');
    console.log('-'.repeat(78));
    if (!findings.length) console.log('（干净：八类都没有命中）');
    for (const f of findings) console.log(f.kind + ' ｜ ' + f.id + ' ｜ @' + f.who + ' ｜ ' + f.why);
    console.log('-'.repeat(78));
    const count = {};
    for (const f of findings) count[f.kind] = (count[f.kind] || 0) + 1;
    console.log(Object.keys(count).length ? Object.entries(count).map(([k, v]) => k + ' ' + v).join(' ｜ ') : '无问题');
    if (verifyLine) console.log(verifyLine);
  }
  process.exit(findings.length ? 1 : 0);
}

main();
