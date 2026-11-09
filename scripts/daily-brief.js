#!/usr/bin/env node
/**
 * scripts/daily-brief.js —— **一屏晨报**（合并巡检 / 建卡质量 / 判据自动化，纯只读）
 *
 * 目的：把四张表（patrol 八类 · card-score 低分卡 · verify-all 的 P/W/F · 在跑/空闲/报错数）
 * 压成**一屏**、四段（**要人 / 要改 / 挂了 / 数**）。每条都带 **卡号 + 人名 + 数字**。
 * 没有异常的那一段写「无」，**不许省段**（省段就没人知道是真没事还是没查）。
 *
 * 用法：
 *   node scripts/daily-brief.js                # 打到屏幕
 *   node scripts/daily-brief.js --out <path>   # 另落一份 txt（默认 <工程>/.mm-runtime/daily-brief-last.txt）
 *   node scripts/daily-brief.js --json         # 机器可读
 *
 * 退出码：总是 0（只读报告；红不红看 verify-all）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const wantJson = args.includes('--json');
const outIdx = args.indexOf('--out');
const outFile = outIdx >= 0 ? args[outIdx + 1] : path.join(ROOT, '.mm-runtime', 'daily-brief-last.txt');

/**
 * 【卡 tmw5gk19b】看板卡索引：`id → {status, note}`。
 * 为什么要它：晨报 ①②③④ 是**给现在的活**看的；历史卡（completed）不该混进主计数 ——
 * 实测过：6 张「已完成但 report.state=blocked」被算进"挂了"、13 张「已完成但 note 只写"直接标记完成"」
 * 被算进"假绿"，而当时看板上**只剩 1 张未完成卡**。
 */
function loadCards() {
  const os = require('os');
  const dir = path.join(os.homedir(), '.dsh', 'dsh-company');
  try {
    const reg = JSON.parse(fs.readFileSync(path.join(dir, 'teams.json'), 'utf8'));
    const f = path.join(dir, 'teams', (reg.active || reg.current || reg.teamId) + '.json');
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    const map = new Map();
    (j.tasks || []).forEach((t) => map.set(t.id, {
      status: t.status,
      note: String((t.report && t.report.note) || '')
    }));
    return map;
  } catch { return new Map(); }
}

/** 未完成卡 = pending / in_progress；`completed` 一律不算"当前活" */
const isOpenCard = (c) => !!c && (c.status === 'pending' || c.status === 'in_progress');

function teamStats() {
  const os = require('os');
  const dir = path.join(os.homedir(), '.dsh', 'dsh-company');
  try {
    const reg = JSON.parse(fs.readFileSync(path.join(dir, 'teams.json'), 'utf8'));
    const f = path.join(dir, 'teams', (reg.active || reg.current || reg.teamId) + '.json');
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    const tasks = j.tasks || [];
    const members = Object.keys(j.members || {});
    const running = tasks.filter((t) => t.status === 'in_progress').length;
    const pending = tasks.filter((t) => t.status === 'pending').length;
    const idle = members.filter((m) => !tasks.some((t) => t.owner === m && (t.status === 'in_progress' || t.status === 'pending'))).length;
    return { running, pending, idle, members: members.length, total: tasks.length };
  } catch { return null; }
}

function runJson(script, extraArgs) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', script), '--json'].concat(extraArgs || []), {
    cwd: ROOT, encoding: 'utf8', timeout: 180000
  });
  try { return JSON.parse((r.stdout || '').trim()); } catch { return null; }
}

const WARN_VERDICTS = {
  'V-039': '必须留 WARN：SMIL 五标签仍全 false（产品未做，@dev-renderer / tmw4t59jc，放行后自动转 PASS）',
  'V-010': '必须留 WARN：34 张假绿是团队账本（不替人判红，根治靠 op=done 收 note，@assistant）',
  'V-005': 'WARN 但需调阈值：130 张「有数无时刻」，其中多数是无关紧要的数字（待区分"真计数"）',
  'V-008': 'WARN：29 张提到模型读数却没标「待复跑」（口径问题，写卡时加一句即可）',
  'V-034': 'WARN：7 张只有百分比没有分子/分母（同上，写卡时补 n/m）'
};

function main() {
  const patrol = runJson('team-patrol.js');
  const score = runJson('card-score.js');
  const vf = path.join(ROOT, '.mm-runtime', 'verify-last.json');
  let verify = null;
  if (fs.existsSync(vf)) { try { verify = JSON.parse(fs.readFileSync(vf, 'utf8')); } catch { verify = null; } }
  if (!verify) verify = runJson('verify-all.js');

  const st = teamStats();
  /* 【卡 tmw5gk19b】主计数只认**未完成卡**：patrol 的卡级发现（有 id 的那些）先按看板状态过滤；
   * 成员级发现（`id === '-'`，如"① 空手"）不是卡，照旧保留。 */
  const cards = loadCards();
  const isCardFinding = (f) => f && f.id && f.id !== '-';
  const findingsAll = (patrol && patrol.findings) || [];
  const findings = findingsAll.filter((f) => !isCardFinding(f) || isOpenCard(cards.get(f.id)));
  const findingsHist = findingsAll.filter((f) => isCardFinding(f) && !isOpenCard(cards.get(f.id)));
  /** 历史遗留（不影响当前）：已完成卡上仍挂着 blocked 标签 / 假绿 note */
  const HIST = (() => {
    let blockedTag = 0; let fakeNote = 0;
    cards.forEach((c) => {
      if (c.status !== 'completed') return;
      if (/直接标记完成/.test(c.note)) fakeNote += 1;
    });
    findingsHist.forEach((f) => { if (String(f.kind).indexOf('④ 真阻塞') >= 0) blockedTag += 1; });
    return { blockedTag, fakeNote };
  })();
  const byKind = (k) => findings.filter((f) => String(f.kind).indexOf(k) >= 0);
  const lowCards = ((score && score.rows) || []).filter((r) => r.total < 2);
  const warnRows = ((verify && verify.rows) || []).filter((r) => r.verdict === 'WARN');
  const failRows = ((verify && verify.rows) || []).filter((r) => r.verdict === 'FAIL');

  /* 红的方向（读 .review/red-ledger.jsonl 最后两行，不跑 vitest） */
  let redLine = null;
  try {
    const lp = path.join(ROOT, '.review', 'red-ledger.jsonl');
    const ls = fs.readFileSync(lp, 'utf8').trim().split('\n').filter(Boolean);
    if (ls.length) {
      const cur = JSON.parse(ls[ls.length - 1]);
      const prev = ls.length > 1 ? JSON.parse(ls[ls.length - 2]) : null;
      const F = cur.failedAssertions != null ? cur.failedAssertions : cur.failed;
      const PF = prev ? (prev.failedAssertions != null ? prev.failedAssertions : prev.failed) : null;
      const d = PF == null ? 0 : F - PF;
      const arrow = d < 0 ? '↓' + Math.abs(d) : d > 0 ? '↑' + d : '持平';
      redLine = '断言失败 ' + F + (PF != null ? ' (上次 ' + PF + ', ' + arrow + ')' : ' (基线 none)')
        + '｜红文件 ' + cur.redFiles.length
        + '｜新增红文件：' + ((cur.newRedFiles||cur.newRed||[]).length ? (cur.newRedFiles||cur.newRed).slice(0, 3).join(',') + ((cur.newRedFiles||cur.newRed).length > 3 ? '…' : '') : '无')
        + '｜新变绿文件：' + ((cur.fixedFiles||cur.fixed||[]).length ? (cur.fixedFiles||cur.fixed).slice(0, 3).join(',') + ((cur.fixedFiles||cur.fixed).length > 3 ? '…' : '') : '无');
    }
  } catch { redLine = null; }

  /* 能不能发（读 .review/release-blockers.jsonl 最后一行，不重算） */
  let relLine = null;
  try {
    const rp = path.join(ROOT, '.review', 'release-blockers.jsonl');
    const rl = fs.readFileSync(rp, 'utf8').trim().split('\n').filter(Boolean);
    if (rl.length) { const r = JSON.parse(rl[rl.length - 1]); relLine = r.verdict + '｜拦发版 ' + r.blockers + '｜可带红 ' + r.tolerable + '｜分诊表口径 ' + r.triageCount + ' 条 vs 现跑口径 ' + r.runCount + '（截至 ' + r.stamp + '）'
      + '\n     构成：' + (r.compLine || '—') + ' ｜ 缺 ' + (r.missingInTriage||[]).length + ' 个文件 / 已转绿未删 ' + (r.staleInTriage||[]).length + ' 个文件'; }
  } catch { relLine = null; }

  /* 第一行：未认领真回归 > 0 ⇒ 不开新批次（decisions 第 3 条） */
  let gateLine = null;
  try {
    const rp2 = path.join(ROOT, '.review', 'release-blockers.jsonl');
    const rl2 = fs.readFileSync(rp2, 'utf8').trim().split('\n').filter(Boolean);
    if (rl2.length) {
      const r2 = JSON.parse(rl2[rl2.length - 1]);
      const cls2 = r2.rootClusters || [];
      const un = cls2.filter((c) => c.state === '未认领').map((c) => c.id);
      const yj = cls2.filter((c) => c.state === '已交未绿').map((c) => c.id);
      if (un.length || yj.length) {
        gateLine = '⚠️ 已交未绿 ' + yj.length + ' 簇（' + (yj.join('/') || '—') + '）· 未认领 ' + un.length + ' 簇（' + (un.join('/') || '—') + '）⇒ 按 decisions 第 3 条：**不开新批次**';
      } else gateLine = '✅ 真回归全绿：已交未绿 0 · 未认领 0 ⇒ 可开新批次';
    }
  } catch { gateLine = null; }

  const L = [];
  const push = (s) => L.push(s);
  if (gateLine) push(gateLine);

  /* ① 要人 */
  const returned = byKind('⑦ 退回未闭环');
  const escaped = returned.filter((f) => {
    const m = String(f.why || '').match(/已\s*(\d+)\s*分钟/);
    return m && Number(m[1]) >= 120;
  });

  const needPeople = byKind('⑤ 等人');
  push('① 要人（等人/待决定）—— ' + needPeople.length + ' 条 + 退回超 2h ' + escaped.length + ' 条（🔴 升级）');
  if (!needPeople.length && !escaped.length) push('   无');
  escaped.slice(0, 4).forEach((f) => push('   🔴 ' + f.id + ' ｜ @' + f.who + ' ｜ 退回超 2h 未动：' + String(f.why).slice(0, 44)));
  needPeople.slice(0, 6).forEach((f) => push('   ' + f.id + ' ｜ @' + f.who + ' ｜ ' + String(f.why).slice(0, 56)));

  /* ② 要改 */
  push('② 要改（退回未闭环 / 建卡低分）—— ' + returned.length + ' + ' + lowCards.length + ' 条');
  if (!returned.length && !lowCards.length) push('   无');
  returned.slice(0, 4).forEach((f) => push('   ' + f.id + ' ｜ @' + f.who + ' ｜ ' + String(f.why).slice(0, 50)));
  lowCards.slice(0, 4).forEach((r) => push('   ' + r.id + ' ｜ @' + r.owner + ' ｜ acceptance ' + r.total + '/3（缺 ' + r.items.filter((i) => !i.got).map((i) => i.key).join(',') + '）'));

  /* ③ 挂了 */
  const sysErr = byKind('⑥ 系统错误');
  const blocked = byKind('④ 真阻塞');
  push('③ 挂了（系统错误 / 真阻塞 / 判据判红）—— ' + sysErr.length + ' + ' + blocked.length + ' + ' + failRows.length + ' 条');
  if (!sysErr.length && !blocked.length && !failRows.length) push('   无');
  sysErr.slice(0, 3).forEach((f) => push('   ' + f.id + ' ｜ @' + f.who + ' ｜ ' + String(f.why).slice(0, 50)));
  blocked.slice(0, 3).forEach((f) => push('   ' + f.id + ' ｜ @' + f.who + ' ｜ ' + String(f.why).slice(0, 50)));
  failRows.slice(0, 3).forEach((r) => push('   ' + r.id + ' ｜ verify ｜ ' + String(r.detail).slice(0, 50)));

  /* ④ 数 */
  const idle = byKind('① 空手').length;
  const fake = byKind('③ 假绿').length;
  if (relLine) push('   ' + relLine);
  if (redLine) push('   红向：' + redLine);
  /* 【卡 tmw5gk19b】② 历史遗留单列：**不计入**上面 ①②③ 与下面 ④ 的主数 */
  push('   🗄 历史遗留（不影响当前）：blocked 标签 ' + HIST.blockedTag + ' · 假绿 note ' + HIST.fakeNote
    + '（**不计入**上面的"挂了/假绿"主数；口径见 docs/团队操作卡.md §晨报口径）');
  push('④ 数 —— verify ' + (verify ? verify.pass + 'P/' + verify.warn + 'W/' + verify.fail + 'F' : '采不到')
    + ' ｜ 在跑 ' + (st ? st.running : '?') + ' / 待办 ' + (st ? st.pending : '?')
    + ' ｜ 空闲岗 ' + (st ? st.idle + '/' + st.members : idle)
    + ' ｜ 报错 ' + sysErr.length + ' ｜ 假绿 ' + fake + ' ｜ 低分卡 ' + lowCards.length);
  push('   WARN 待定性 ' + warnRows.length + ' 条（谁判：V-039→@dev-renderer · V-010→@assistant · V-005/008/034→@qa-parttime）—— 逐条草稿如下');
  warnRows.forEach((r) => push('   ' + r.id + ' → ' + (WARN_VERDICTS[r.id] || '待定性')));

  /* 闭环：与上一份 brief 的「要改」名单比 */
  const histFile = path.join(ROOT, '.mm-runtime', 'brief-history.json');
  const fixIds = returned.map((f) => f.id).concat(lowCards.map((r) => r.id));
  let prevIds = null;
  try { prevIds = JSON.parse(fs.readFileSync(histFile, 'utf8')).fixIds || null; } catch { prevIds = null; }
  if (!prevIds) {
    push('闭环：首日，无对比（上一份 brief 不存在）');
  } else {
    const solved = prevIds.filter((id) => !fixIds.includes(id));
    const added = fixIds.filter((id) => !prevIds.includes(id));
    push('闭环：上一份 brief 里「要改」的 ' + prevIds.length + ' 条，本次已解决 ' + solved.length + ' 条' + (added.length ? '，新进 ' + added.length + ' 条' : ''));
  }

  const text = L.join('\n');
  if (wantJson) {
    console.log(JSON.stringify({ at: new Date().toISOString(), needsPeople: needPeople.length, needsFix: returned.length + lowCards.length, broken: sysErr.length + blocked.length + failRows.length, verify: verify ? { p: verify.pass, w: verify.warn, f: verify.fail } : null, warns: warnRows.map((r) => r.id), lines: L }, null, 2));
  } else {
    const head = '== 晨报 ' + new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) + ' ==';
    console.log(head);
    console.log(text);
    try {
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      fs.writeFileSync(outFile, head + '\n' + text + '\n');
      fs.writeFileSync(histFile, JSON.stringify({ at: new Date().toISOString(), fixIds }, null, 1));
    } catch { /* 写不进去不影响打印 */ }
  }
}

main();
