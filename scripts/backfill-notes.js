#!/usr/bin/env node
/**
 * scripts/backfill-notes.js —— 给「假绿」卡**回填实质 note**（卡 tmw5btgb7 ⑤）
 *
 * 背景：40/189 张卡是"假绿"（note 为空或等于默认话术），根因是 `op=done` 会替人写
 * 「直接标记完成」。插件侧已经改成**拒收**（`index.js` 的 done 分支），本脚本补历史账。
 *
 * 数据源：`.review/20261107-假绿清账/贴回清单.jsonl`（40 条）
 *   · verdict=真做了（36 条）  ⇒ **回填**
 *   · verdict=存疑（3 条）      ⇒ 跳过（没查清之前不给人盖章）
 *   · verdict=需补证（1 条）    ⇒ 跳过（要人补证据）
 *
 * **走 team 接口**：本脚本动态加载 dsh-company 插件、拿它注册的 team 工具，用
 * `action=task op=report` 写盘 —— 也就是和人在会话里敲的是同一条路（同一把锁、
 * 同一份 saveTeam）。**不直接改 json**：直接把 teams/<id>.json 改掉会和插件的
 * 内存态/锁打架，还可能写坏别的进程正在写的字段。
 *
 * 幂等：卡上已有**实质 note**（非空、非默认话术）就跳过，不覆盖别人的话。
 *
 * 用法：
 *   node scripts/backfill-notes.js --dry-run     # 只看会改谁（默认就是 dry-run）
 *   node scripts/backfill-notes.js --apply       # 真写
 *   node scripts/backfill-notes.js --list <jsonl> --home <DSH_HOME>
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const REPO = path.resolve(__dirname, '..');
const PLUGIN = 'D:/.user_skills/dsh-company/index.js';   // 唯一真源（实例侧是它的副本）

function parseArgs(argv) {
  const o = { apply: false, list: path.join(REPO, '.review', '20261107-假绿清账', '贴回清单.jsonl'), home: null };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') o.apply = true;
    else if (a === '--dry-run') o.apply = false;
    else if (a === '--list') o.list = argv[++i];
    else if (a.startsWith('--list=')) o.list = a.slice(7);
    else if (a === '--home') o.home = argv[++i];
    else if (a.startsWith('--home=')) o.home = a.slice(7);
  }
  return o;
}

/** 与插件里 op=done 的判定**同一套话术**（改一处要改两处 —— 两侧都点名了这个清单） */
const BLAND = ['直接标记完成', '完成', 'done', 'ok'];
const isBland = (s) => {
  const t = String(s == null ? '' : s).replace(/\s+/g, '').toLowerCase();
  return !t || BLAND.indexOf(t) >= 0;
};

/** 从插件里取出 team 工具的 execute（真插件、真锁、真保存） */
async function loadTeamTool(home) {
  if (home) process.env.DSH_HOME = home;
  const mod = await import('file://' + PLUGIN.replace(/\\/g, '/'));
  let tool = null;
  const ctx = {
    tools: { register: (t) => { tool = t; return () => {}; } },
    effect: (fn) => { try { fn(); } catch (e) { /* ignore */ } },
    logger: { info() {}, warn() {}, error() {} },
    webServer: { register() {} },
    agents: { get: () => null },
    workspaceRegistry: {}, agentPresets: {},
    on() {}, emit() {}, plugin() {}, inject() {},
  };
  mod.apply(ctx);
  if (!tool) throw new Error('插件没有注册 team 工具');
  return tool.execute || tool.handler || tool.run;
}

/** 用**助理**的身份写：插件只允许「本人 / 派单人 / 老板 / 助理」汇报 ——
 *  脚本没有会话，所以借 assistant 那条成员的 sessionId 当自证身份。 */
function assistantSessionId() {
  try {
    const idxFile = path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'dsh-company', 'teams.json');
    const idx = JSON.parse(fs.readFileSync(idxFile, 'utf8'));
    const team = JSON.parse(fs.readFileSync(path.join(path.dirname(idxFile), 'teams', idx.active + '.json'), 'utf8'));
    const m = team.members && team.members.assistant;
    return m && m.sessionId ? String(m.sessionId) : null;
  } catch (e) { return null; }
}

function loadTasks() {
  const idxFile = path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'dsh-company', 'teams.json');
  let idx = { active: null };
  try { idx = JSON.parse(fs.readFileSync(idxFile, 'utf8')); } catch (e) { /* 用默认 */ }
  const id = idx.active;
  const f = path.join(path.dirname(idxFile), 'teams', id + '.json');
  const team = JSON.parse(fs.readFileSync(f, 'utf8'));
  return { file: f, team, byId: new Map((team.tasks || []).map((t) => [t.id, t])) };
}

async function main() {
  const args = parseArgs(process.argv);
  const rows = fs.readFileSync(args.list, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const counts = {};
  rows.forEach((r) => { counts[r.verdict] = (counts[r.verdict] || 0) + 1; });
  console.log('清单 ' + rows.length + ' 条 ｜ 判定分布 ' + JSON.stringify(counts));

  const exec = await loadTeamTool(args.home);
  const who = assistantSessionId();
  if (!who) throw new Error('拿不到 assistant 的 sessionId（团队里没绑定？）');
  console.log('以 @assistant 身份写（sessionId=' + String(who).slice(0, 8) + '…）');
  const { file, byId } = loadTasks();
  console.log('团队文件 ' + file + ' ｜ 任务 ' + byId.size + ' 张');
  console.log(args.apply ? '模式：**真写**' : '模式：dry-run（只看会改谁，加 --apply 才写）');
  console.log('-'.repeat(78));

  const plan = { write: [], skipVerdict: [], skipHasNote: [], missing: [] };
  for (const r of rows) {
    const card = byId.get(r.card);
    if (r.verdict !== '真做了') { plan.skipVerdict.push(r); continue; }
    if (!card) { plan.missing.push(r); continue; }
    const cur = card.report && card.report.note;
    if (!isBland(cur)) { plan.skipHasNote.push({ r, cur }); continue; }
    plan.write.push(r);
  }

  for (const r of plan.write) {
    const note = String(r.note || '').trim()
      + '（回填：.review/20261107-假绿清账/贴回清单.jsonl 判定=真做了，截至 ' + (r.截至 || '-') + '）';
    if (!args.apply) { console.log('[将写] ' + r.card + ' ｜ ' + note.slice(0, 80)); continue; }
    try {
      await exec({ action: 'task', op: 'report', taskId: r.card, reportState: 'ready', note }, { agent: { session: { id: who } } });
      console.log('[已写] ' + r.card + ' ｜ ' + note.slice(0, 80));
    } catch (e) {
      console.log('[失败] ' + r.card + ' ｜ ' + ((e && e.message) || e));
    }
  }

  console.log('-'.repeat(78));
  console.log('计划写 ' + plan.write.length + ' 张 ｜ 按判定跳过 ' + plan.skipVerdict.length
    + '（存疑/需补证）｜ 已有实质 note 跳过 ' + plan.skipHasNote.length + ' ｜ 看板无此卡 ' + plan.missing.length);
  for (const s of plan.skipVerdict) console.log('  跳过 ' + s.card + '（' + s.verdict + '）');
  for (const s of plan.missing) console.log('  跳过 ' + s.card + '（看板无此卡）');
  for (const s of plan.skipHasNote) console.log('  跳过 ' + s.r.card + '（已有 note：' + String(s.cur).slice(0, 40) + '）');
}

main().catch((e) => { console.error('[backfill] 失败：' + ((e && e.stack) || e)); process.exit(1); });
