#!/usr/bin/env node
/**
 * scripts/card-score.js —— **建卡质量闸**（0–3 分，纯只读）
 *
 * 今天最该治的病：acceptance 写得虚（没命令、没预期值、没产物路径），
 * 结果是"卡看起来有验收、实际判不了"。本工具给每张**未完成卡**打分：
 *
 *   a) **可执行命令 / DOM 断言**（1 分）—— 出现命令、`文件:行`、或 DOM 断言手段
 *   b) **预期值 / 阈值**（1 分）—— 出现数字+单位、比较符、百分比、期望值
 *   c) **产物路径要求**（1 分）—— 出现 `docs/` `.review/` `scripts/` `tests/` 等路径或 `产出`
 *
 * 判定：< 2 分 = **不许开工**（先补分项）；3 分 = 可直接建卡。
 *
 * 用法：
 *   node scripts/card-score.js            # 全部未完成卡 + 分布 + 最缺哪条
 *   node scripts/card-score.js --json     # 机器可读
 *   node scripts/card-score.js --all      # 连已完成卡一起看（默认只看未完成）
 *   node scripts/card-score.js --id tmw4xxxx   # 只看一张
 *
 * 退出码：总是 0（**只读报告，不是门禁**）。要做闸门就在建卡流程里读这个分数。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const args = process.argv.slice(2);
const wantJson = args.includes('--json');
const allCards = args.includes('--all');
const tIdx = args.indexOf('--text');
const onlyText = tIdx >= 0 ? args[tIdx + 1] : null;
const idIdx = args.indexOf('--id');
const onlyId = idIdx >= 0 ? args[idIdx + 1] : null;

function teamFile() {
  const dir = path.join(os.homedir(), '.dsh', 'dsh-company');
  const reg = path.join(dir, 'teams.json');
  if (fs.existsSync(reg)) {
    try {
      const j = JSON.parse(fs.readFileSync(reg, 'utf8'));
      const active = j.active || j.current || j.teamId;
      if (active) {
        const f = path.join(dir, 'teams', active + '.json');
        if (fs.existsSync(f)) return f;
      }
    } catch { /* 落回下一条 */ }
  }
  const dirTeams = path.join(dir, 'teams');
  if (fs.existsSync(dirTeams)) {
    const f = fs.readdirSync(dirTeams).filter((x) => x.endsWith('.json'))[0];
    if (f) return path.join(dirTeams, f);
  }
  throw new Error('找不到团队 json（' + dir + '）');
}

/* ===== 【tmw5fumbe】约束句 vs 可判条目 =====
 * 病：acceptance 里写"不许改别人的文件 / 只改本职能 / 别扩到别人的地盘 / 请给读数"，
 *     这些**没有输出可验**，却会被 a/b/c 的正则误认为"有命令/有产物"⇒ 虚分。
 * 规则：约束句**不计入** a/b/c，只统计"可判条目"（含命令、期望值、DOM 断言、
 *       或人工判据格式「【人工：谁/看什么】」）。*/
const CONSTRAINT = /(只许|不许|不得|禁止|别改|只改|只动|不许动|不要改|请给读数|只改本职能|别扩到|别人)/;
const MANUAL = /【人工[：:][^】]*】/;

/** 把 acceptance 切成条目（按 ①②③ / 换行 / ；切） */
function splitItems(text) {
  return String(text || '').replace(/([①②③④⑤⑥⑦⑧⑨⑩⑪⑫])/g, '\n$1')
    .split(/\n/).map((x) => x.trim()).filter(Boolean);   // 只按 ①②③/换行 切；**不按分号切**（分号会把"命令"与"期望值"拆到两条里，制造假 0 分）
}

/* 【tmw5fumbe 追加·dev-render 要求】「含命令但不含期望值」仍不算 —— 「跑一下 verify」不可判。
 *   OUTCOME 认的是**结果词**（PASS/FAIL/变绿/判红/通过…），数字+单位/比较符走 RE.exp。
 *   可判 = （有命令或 DOM 断言 或 产物路径）且（有期望结果）｜或【人工：谁/看什么】 */
const OUTCOME = /(PASS|FAIL|passed|通过|全绿|变绿|转绿|判红|变红|为 0|等于|即红|期望|预期)/i;

/** 条目四分类：manual / judgeable / unjudgeable（有命令无期望值，不算）/ constraint（约束句，不算） */
function classifyItems(text) {
  return splitItems(text).map((x) => {
    if (MANUAL.test(x)) return { text: x, kind: 'manual' };
    /* 手段 = 命令 / DOM 断言 / 截图测量 / 产物路径（dev-render 口径里的四种） */
    const hasCmd = RE.cmd.test(x) || /(DOM|断言|截图|读图|测量)/.test(x);
    const hasPath = RE.path.test(x);
    const hasExp = RE.exp.test(x) || OUTCOME.test(x);
    if (CONSTRAINT.test(x) && !hasCmd && !hasExp && !hasPath) return { text: x, kind: 'constraint' };
    /* 可判 ⟺ **既有可执行手段（命令/DOM/产物路径）又有期望结果** ——
     * 与 score() 的 a/b 保持同一口径（否则会出现"判为可判但 0 分"的自相矛盾，踩过）。 */
    if ((hasCmd || hasPath) && hasExp) return { text: x, kind: 'judgeable' };
    return { text: x, kind: 'unjudgeable' };   // 只有命令 / 只有期望值 ⇒ 都不可判
  });
}

const RE = {
  // a) 可执行命令 / DOM 断言
  cmd: /(node |npm |npx |vitest |grep |awk |ls |test -[edf] |git )|`[^`]*`|[A-Za-z0-9_./-]+:[0-9]{1,4}\b|getBoundingClientRect|elementFromPoint|querySelector|isAllowedTag|--json/,
  // b) 预期值 / 阈值
  exp: /[0-9]+\s*(ms|px|条|行|个|张|%|次|秒|份|处|步|页|字|倍|项|层|类|段|s\b)|[<>=≤≥]\s*[0-9]|[0-9]+\s*\/\s*[0-9]+|阈值|预期|期望|不超过|至少|必须\s*[0-9]/,
  // c) 产物路径要求
  path: /(\.review\/|docs\/|scripts\/|tests\/|renderer\/|src\/|cli\/|projects\/)|产出|落到|写进|路径/
};

function score(card) {
  const a = String(card.acceptance || '');
  const t = String(card.title || '');
  /* 【tmw5fumbe】只把"可判条目"送去扫描；约束句不进 text ⇒ 不再贡献虚分 */
  const items0 = classifyItems(a);
  const judgeables = items0.filter((x) => x.kind === 'judgeable' || x.kind === 'manual').map((x) => x.text);
  const counts = {
    judgeable: items0.filter((x) => x.kind === 'judgeable').length,
    manual: items0.filter((x) => x.kind === 'manual').length,
    constraint: items0.filter((x) => x.kind === 'constraint').length,
    unjudgeable: items0.filter((x) => x.kind === 'unjudgeable').length
  };
  const text = judgeables.join('；') + '\n' + t;
  const items = [
    { key: 'a', label: '可执行命令/DOM 断言', got: RE.cmd.test(text) },
    { key: 'b', label: '预期值/阈值', got: RE.exp.test(text) },
    { key: 'c', label: '产物路径要求', got: RE.path.test(text) }
  ];
  const total = items.filter((i) => i.got).length;
  return { id: card.id, owner: card.owner, status: card.status, title: t.slice(0, 40), total, items, acceptLen: a.length, counts };
}

/** 【tmw5fumbe】自检：A（只有约束句）必须明显低于 B（三条真判据） */
function selftest() {
  const A = '只许改本职能文件；不许动别人的代码；请给读数。';
  const B = '① `node scripts/verify-all.js` ⇒ V-043 PASS；② `npx vitest run tests/criteria-admission.test.js` ⇒ 4 passed；③ 产物 `.review/x/README.md` 存在';
  const ra = score({ id: 'A', owner: '-', status: '-', title: '', acceptance: A });
  const rb = score({ id: 'B', owner: '-', status: '-', title: '', acceptance: B });
  console.log('A（只有约束句）：分=' + ra.total + '/3  条目=' + JSON.stringify(ra.counts));
  console.log('B（三条真判据）：分=' + rb.total + '/3  条目=' + JSON.stringify(rb.counts));
  const C = '跑一下 `node scripts/verify-all.js` 看看。';
  const rc = score({ id: 'C', owner: '-', status: '-', title: '', acceptance: C });
  console.log('C（有命令无期望值）：分=' + rc.total + '/3  条目=' + JSON.stringify(rc.counts));
  console.log('判定：A ' + (ra.total < rb.total ? '明显低于 B ✓' : '并不低于 B ✗') + ' ｜ C ' + (rc.total === 0 ? '=0 分（不算验收 ✓）' : '≠0 ✗'));
  process.exit(ra.total < rb.total && rc.total === 0 ? 0 : 1);
  process.exit(ra.total < rb.total ? 0 : 1);
}

function main() {
  if (args.includes('--selftest')) { selftest(); return; }
  if (onlyText !== null) {
    const r = score({ id: '(--text)', owner: '-', status: '-', title: '', acceptance: onlyText });
    if (wantJson) { console.log(JSON.stringify(r, null, 2)); return; }
    console.log('分数 = ' + r.total + '/3｜缺：' + (r.items.filter((i) => !i.got).map((i) => i.key).join(',') || '—'));
    return;
  }
  const team = JSON.parse(fs.readFileSync(teamFile(), 'utf8'));
  let cards = (team.tasks || []).filter((c) => (allCards ? true : c.status !== 'completed'));
  if (onlyId) cards = (team.tasks || []).filter((c) => c.id === onlyId);
  if (!cards.length) {
    console.log('数据不足：没有可打分的卡（团队 json 里 0 张）');
    return;
  }
  const rows = cards.map(score).sort((x, y) => x.total - y.total || (x.id < y.id ? -1 : 1));

  const dist = [0, 0, 0, 0];
  rows.forEach((r) => { dist[r.total]++; });
  const miss = { a: 0, b: 0, c: 0 };
  rows.forEach((r) => r.items.forEach((i) => { if (!i.got) miss[i.key]++; }));
  const blocked = rows.filter((r) => r.total < 2).length;

  if (wantJson) {
    console.log(JSON.stringify({ at: new Date().toISOString(), total: rows.length, dist, missing: miss, blocked, rows }, null, 2));
    return;
  }

  console.log('== 建卡质量闸 · 评分 ==（' + new Date().toISOString() + '）');
  console.log('卡数 = ' + rows.length + '｜<2 分（不许开工）= ' + blocked + ' 张');
  console.log('');
  console.log('分数分布：  3 分 ' + dist[3] + ' 张 ｜ 2 分 ' + dist[2] + ' 张 ｜ 1 分 ' + dist[1] + ' 张 ｜ 0 分 ' + dist[0] + ' 张');
  console.log('最缺哪条：  a 命令/DOM 缺 ' + miss.a + ' 张 ｜ b 预期值缺 ' + miss.b + ' 张 ｜ c 产物路径缺 ' + miss.c + ' 张');
  const C = rows.reduce((o, r) => { o.judgeable += r.counts.judgeable; o.manual += r.counts.manual; o.constraint += r.counts.constraint; o.unjudgeable += (r.counts.unjudgeable || 0); return o; }, { judgeable: 0, manual: 0, constraint: 0, unjudgeable: 0 });
  console.log('条目构成：  可判 ' + C.judgeable + ' ｜ 人工【】' + C.manual + ' ｜ 约束句（不计入）' + C.constraint + ' ｜ 有命令无期望值（不计入）' + C.unjudgeable);
  console.log('');
  console.log('| 卡号 | 分 | 缺 | owner | 标题 |');
  console.log('|---|---|---|---|---|');
  rows.forEach((r) => {
    const lack = r.items.filter((i) => !i.got).map((i) => i.key).join(',') || '—';
    console.log('| ' + r.id + ' | ' + r.total + ' | ' + lack + ' | ' + r.owner + ' | ' + r.title + ' |');
  });
}

module.exports = { scoreCard: score, RE };

if (require.main === module) {
  try { main(); } catch (e) { console.error('card-score 失败：' + e.message); process.exit(2); }
}
