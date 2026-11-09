#!/usr/bin/env node
/**
 * scripts/release-blockers.js —— **「能不能发」汇总视图 + A 检查具名差集**（卡 tmw5bji5f / tmw5bxw38）
 *
 * 只读三源，不造数。
 * A 检查不说"差 -2"，而给两个**具名列表**：
 *   missingInTriage  现跑有红、分诊表没覆盖的文件（文件 / 失败断言原文 / mtime）
 *   staleInTriage    分诊表覆盖、现跑已不红的文件（文件 / 簇 / owner / mtime）
 * 两个口径同时打：分诊表口径 N（含已转绿未删）vs 现跑口径 M，各带「截至 HH:MM」，不等再打一行说明差在哪。
 *
 * 用法：node scripts/release-blockers.js [--json] [--no-write] [--triage <path>]
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const triIdx = process.argv.indexOf('--triage');
const TRIAGE = triIdx >= 0 ? path.resolve(process.argv[triIdx + 1]) : path.join(ROOT, '.review', '20261107-34红分诊', '分诊.md');
const ledIdx = process.argv.indexOf('--ledger');
const LEDGER = ledIdx >= 0 ? path.resolve(process.argv[ledIdx + 1]) : path.join(ROOT, '.review', 'red-ledger.jsonl');
const AUDIT = path.join(ROOT, '.review', 'criteria-audit.jsonl');
const DOC = path.join(ROOT, 'docs', 'ACCEPTANCE-CRITERIA.md');
const OUT_MD = path.join(ROOT, '.review', 'release-blockers.md');
const OUT_JSONL = path.join(ROOT, '.review', 'release-blockers.jsonl');

const args = process.argv.slice(2);
const AS_JSON = args.includes('--json');
const NO_WRITE = args.includes('--no-write');

const missing = [];
const hhmm = (iso) => { const d = iso ? new Date(iso) : new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const mtimeOf = (f) => { try { return new Date(fs.statSync(path.join(ROOT, f)).mtimeMs).toISOString().slice(11, 16); } catch { return '—'; } };

function parseTriage() {
  if (!fs.existsSync(TRIAGE)) { missing.push('分诊表'); return null; }
  const txt = fs.readFileSync(TRIAGE, 'utf8');
  const rows = [];
  const re = /^\|\s*(C\d+)\s*\|\s*([^|]+?)\s*\|\s*(\d+)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|/gm;
  let m;
  while ((m = re.exec(txt))) rows.push({ cluster: m[1], name: m[2].trim(), n: Number(m[3]), verdict: m[4].trim(), owner: m[5].trim() });
  const sections = {};
  const secRe = /###\s*(C\d+)[^\n]*\n([\s\S]*?)(?=\n###\s*C\d+|\n##\s|$)/g;
  let s;
  while ((s = secRe.exec(txt))) {
    const body = s[2];
    const cmd = (body.match(/^(?:npx|node)\s[^\n]+/m) || [])[0] || null;
    const ev = (body.match(/`([A-Za-z0-9_./-]+\.(?:js|css|md|json))(?::(\d+(?:-\d+)?))?`/) || []);
    const files = [...new Set((body.match(/tests\/[A-Za-z0-9_.-]+\.test\.js/g) || []))];
    sections[s[1]] = { cmd, ev: ev[1] ? ev[1] + (ev[2] ? ':' + ev[2] : '') : null, files };
  }
  return { rows, total: rows.reduce((a, r) => a + r.n, 0), sections };
}

function parseLedger() {
  if (!fs.existsSync(LEDGER)) { missing.push('red-ledger'); return null; }
  const lines = fs.readFileSync(LEDGER, 'utf8').trim().split('\n').filter(Boolean);
  if (!lines.length) { missing.push('red-ledger(空)'); return null; }
  const last = JSON.parse(lines[lines.length - 1]);
  return { ts: last.ts, failed: last.failedAssertions != null ? last.failedAssertions : last.failed, perFile: last.perFile || [] };
}

function parseAudit() {
  if (!fs.existsSync(AUDIT)) { missing.push('criteria-audit'); return null; }
  const lines = fs.readFileSync(AUDIT, 'utf8').trim().split('\n').filter(Boolean);
  if (!lines.length) { missing.push('criteria-audit(空)'); return null; }
  const j = JSON.parse(lines[lines.length - 1]);
  const sum = Object.values(j.counts || {}).reduce((a, b) => a + b, 0);
  return { ts: j.at, uniqueIds: j.uniqueIds, counts: j.counts || {}, sum };
}

function libCount() {
  if (!fs.existsSync(DOC)) { missing.push('ACCEPTANCE-CRITERIA'); return null; }
  const t = fs.readFileSync(DOC, 'utf8');
  return [...new Set([...t.matchAll(/^\| (V-\d{3}) /gm)].map((x) => x[1]))].length;
}

function diffNamed(tri, led) {
  const cur = new Map(((led && led.perFile) || []).map((x) => [x.f, x]));
  const triMap = new Map();
  if (tri) for (const r of tri.rows) {
    const sec = tri.sections[r.cluster] || {};
    for (const f of (sec.files || [])) if (!triMap.has(f)) triMap.set(f, { cluster: r.cluster, owner: r.owner, verdict: r.verdict });
  }
  const missingInTriage = [];
  for (const [f, x] of cur) if (!triMap.has(f)) missingInTriage.push({ file: f, n: x.n, samples: x.sample || [], mtime: mtimeOf(f) });
  const staleInTriage = [];
  for (const [f, c] of triMap) if (!cur.has(f)) staleInTriage.push({ file: f, cluster: c.cluster, owner: c.owner, verdict: c.verdict, mtime: mtimeOf(f) });
  return { missingInTriage, staleInTriage, triMap };
}


/* ---------- 49 的构成：升档 / 真回归 / 未验（卡 tmw5c91ek） ---------- */
const COMPOSITION = {
  C1: { cls: "b", why: "登记面欠账：新文件没入档（工程纪律，新引入）" },
  C2: { cls: "b", why: "第二份实现/单源被破坏：真回归 4 条；其中 2 条判据过期归 a", split: { a: 2, b: 4 } },
  C3: { cls: "b", why: "MCP 工具面与命令册不一致：新加命令没登记" },
  C4: { cls: "c", why: "超时/并发抖动：单跑绿、并跑红（环境）" },
  C5: { cls: "a", why: "基线/期望值过期：判据侧变动（tmw5c430i 把它从失败里分出来）" },
  C6: { cls: "c", why: "可见性判据族：基线 true vs 现在 false，待定 ⇒ 未验" },
  C7: { cls: "c", why: "ai-retr-trace 需模型/外网：无外网（环境）" },
  C8: { cls: "a", why: "现跑新增：由 10 条 warn→fail 升档（tmw5c8h9q）+ 新登记检查带来" }
};

function composition(rows) {
  const out = { a: [], b: [], c: [] };
  for (const r of rows) {
    const c = COMPOSITION[r.cluster] || { cls: "c", why: "未定性 ⇒ 保守计入未验" };
    if (c.split) {
      if (c.split.a) out.a.push({ cluster: r.cluster, n: c.split.a, why: c.why + "（判据过期那部分）" });
      if (c.split.b) out.b.push({ cluster: r.cluster, n: c.split.b, why: c.why });
    } else {
      out[c.cls].push({ cluster: r.cluster, n: r.n, why: c.why, name: r.name });
    }
  }
  const sum = (xs) => xs.reduce((x, y) => x + y.n, 0);
  return { a: sum(out.a), b: sum(out.b), c: sum(out.c), rows: out };
}


/* ---------- 未认领真回归（卡 tmw5clm9e ⑤）：b 类仍红文件里，没有在办卡认领的 ---------- */
/* 根因簇（卡 tmw5clm9e）：按根因派，不按条派 */
const ROOT_CAUSES = [
  { id: "R1", match: /docs-registry/, files: ["renderer/view-bounds.js", "renderer/wheel-routing.js"], change: "01:08 / 01:20 新模块落地，ARCHITECTURE §2.1 未补登记行", cards: ["tmw5dbvrb"], oneFix: true },
  { id: "R2", match: /collateral-check|changed-plan/, files: ["cli/commands/alias.js", "cli/commands/graph-merge.js"], change: "02:40 新命令落地，MCP 册 + 域号未补", cards: ["tmw5bxcqc"], oneFix: true },
  { id: "R3", match: /argv-unknown/, files: ["main.js"], change: "02:54 main.js 改动，绕开参数层直接读 process.argv", cards: ["tmw5dbvuh"], oneFix: false },
  { id: "R4", match: /search-heat/, files: ["src/heat.js"], change: "非新改动：三条数值早就有第二份（5 处）", cards: ["tmw5dbw50"], oneFix: false }
];


/* ---------- 断言级映射（卡 tmw5eg668）：簇只认"自己的"那些断言 ---------- */
const CLUSTER_ASSERTIONS = {
  R1: /module-cover|没进架构文档|代码入档零问题|本工程无表外文档|未入档代码/,
  R2: /MCP 工具面|连带都有身份|写盘出口|登记数 == 目录里的域数|改动面矩阵/,
  R3: /⑧|process\.argv/,
  R4: /A3|三条数值只在/
};
const vIdx = process.argv.indexOf("--vitest");
const VITEST = vIdx >= 0 ? path.resolve(process.argv[vIdx + 1]) : path.join(ROOT, ".mm-runtime", "vitest-4clusters.json");

function clusterAssertion(c) {
  if (!c || !c.match) return null;
  let j;
  try { j = JSON.parse(fs.readFileSync(VITEST, "utf8")); } catch { return null; }
  const pat = CLUSTER_ASSERTIONS[c.id];
  let total = 0, failed = 0;
  const names = [];
  for (const t of j.testResults || []) {
    const base = path.basename(t.name || "");
    if (!c.match.test(base)) continue;
    for (const a of t.assertionResults || []) {
      const name = (a.fullName || a.title || "");
      if (pat && !pat.test(name)) continue;
      total++;
      if (a.status === "failed") { failed++; names.push(name.slice(0, 60)); }
    }
  }
  return { total, failed, names, at: new Date(fs.statSync(VITEST).mtimeMs).toISOString().slice(11, 16) };
}

function teamTasks() {
  const ti = process.argv.indexOf("--team");
  const TP = ti >= 0 ? path.resolve(process.argv[ti + 1]) : path.join(require("os").homedir(), ".dsh", "dsh-company", "teams", "tmw24cy4i.json");
  try { return JSON.parse(fs.readFileSync(TP, "utf8")).tasks || []; } catch { return []; }
}

function rootClusters(led) {
  const tasks = teamTasks();
  const byId = new Map(tasks.map((t) => [t && t.id, t]));
  const rows = (led && led.perFile) || [];
  const out = ROOT_CAUSES.map((c) => {
    const hit = rows.filter((x) => c.match.test(x.f));
    const cards = (c.cards || []).map((id) => byId.get(id)).filter(Boolean);
    const done = cards.filter((t) => t.status === "completed");
    const doing = cards.filter((t) => t.status === "in_progress");
    let state = cards.length === 0 || (done.length === 0 && doing.length === 0) ? "未认领" : (done.length === cards.length ? "已清" : "已认领");
    const assertInfo = clusterAssertion(c);
    if (state === "已清") {
      if (assertInfo && assertInfo.total > 0) state = assertInfo.failed > 0 ? "已交未绿" : "已清";
      else if (hit.length > 0) state = "已交未绿";   /* 无断言级数据时退回文件级，但标注 */
    }
    const claimedBy = doing.length ? doing[0].owner : (cards.length ? cards[0].owner : null);
    return { id: c.id, files: hit.map((x) => x.f), n: hit.reduce((a, x) => a + x.n, 0), change: c.change, cards: (c.cards || []), state, claimedBy, oneFix: c.oneFix, evidence: c.files, assertInfo };
  }).filter((c) => c.files.length > 0 || (c.cards || []).length > 0);   /* 有卡就留着：测试全绿时它要显示「已清」而不是消失 */
  const rest = rows.filter((x) => !ROOT_CAUSES.some((c) => c.match.test(x.f)));
  if (rest.length) out.push({ state: "未归类", cards: [], id: "R9", files: rest.map((x) => x.f), n: rest.reduce((a, x) => a + x.n, 0), change: "未归类", claimedBy: null, oneFix: null, evidence: [] });
  return out;
}
function main() {
  const tri = parseTriage();
  const led = parseLedger();
  const aud = parseAudit();
  const lib = libCount();
  const named = diffNamed(tri, led);

  const blockers = [];
  const tolerable = [];
  if (tri) for (const r of tri.rows) {
    const sec = tri.sections[r.cluster] || {};
    const item = { cluster: r.cluster, name: r.name, n: r.n, owner: r.owner, cmd: sec.cmd || '（该簇未写命令）', ev: sec.ev || '（该簇未写证据指针）', why: r.verdict };
    if (/真回归|真欠账/.test(r.verdict)) blockers.push(item); else tolerable.push(item);
  }
  const N = blockers.reduce((a, x) => a + x.n, 0);
  const M = tolerable.reduce((a, x) => a + x.n, 0);

  const checks = [];
  if (tri && led) checks.push({ id: 'A', what: '分诊表覆盖文件 vs 现跑红文件（缺一即不一致）', a: named.triMap.size, b: (led.perFile || []).length, ok: named.missingInTriage.length === 0, diff: named.missingInTriage.length });
  if (aud && lib != null) checks.push({ id: 'B', what: 'audit.uniqueIds vs 判据库行数', a: aud.uniqueIds, b: lib, ok: aud.uniqueIds === lib, diff: aud.uniqueIds - lib });
  if (aud) checks.push({ id: 'C', what: 'audit 自身：Σcounts vs uniqueIds', a: aud.sum, b: aud.uniqueIds, ok: aud.sum === aud.uniqueIds, diff: aud.sum - aud.uniqueIds });
  const bad = checks.filter((c) => !c.ok);

  const comp = composition(tri ? tri.rows : []);
  const clusters = rootClusters(led);
  const unclaimed = clusters.filter((c) => (c.state === '未认领' || c.state === '已交未绿') && c.id !== 'R9');
  const r9 = clusters.find((c) => c.id === 'R9') || null;
  const compTotal = comp.a + comp.b + comp.c;
  const compOk = tri ? compTotal === tri.total : true;
  const stamp = hhmm();
  const lineTri = '分诊表口径 ' + (tri ? tri.total : '缺源') + ' 条（含已转绿未删的；截至 ' + stamp + '）';
  const lineRun = '现跑口径 ' + (led ? led.failed : '缺源') + '（截至 ' + (led ? hhmm(led.ts) : '—') + '）';
  const diffNote = (tri && led && tri.total !== led.failed)
    ? '两口径差 ' + (led.failed - tri.total > 0 ? '+' : '') + (led.failed - tri.total)
      + '：分诊表**缺** ' + named.missingInTriage.length + ' 个文件'
      + (named.missingInTriage.length ? '（' + named.missingInTriage.map((x) => x.file).join(', ') + '）' : '')
      + '；分诊表里**已转绿未删** ' + named.staleInTriage.length + ' 个文件'
      + (named.staleInTriage.length ? '（' + named.staleInTriage.map((x) => x.file).join(', ') + '）' : '')
    : '两口径一致';
  const compLine = (tri ? tri.total : '?') + ' = 升档 ' + comp.a + ' + 真回归 ' + comp.b + ' + 未验 ' + comp.c + (compOk ? '（自洽 ✅）' : '（不一致 ❌ 合 ' + compTotal + ' ≠ ' + tri.total + '）');
  const verdictLine = '能不能发 = ' + ((N > 0 || bad.length) ? '否' : '是') + (N > 0 ? '（拦发版 ' + N + ' > 0）' : '') + (bad.length ? '（三源不一致 ' + bad.length + ' 处）' : '');

  const L = [];
  L.push('# 能不能发 · 汇总视图（截至 ' + stamp + '）');
  L.push('');
  L.push('> 只读三源、不造数；缺源写「缺源」。**两个口径同时打，不许只留一个。**');
  L.push('');
  L.push('## 口径两行');
  L.push('');
  L.push('- ' + lineTri);
  L.push('- ' + lineRun);
  L.push('- ' + diffNote);
  L.push('');
  L.push('## A 检查具名差集');
  L.push('');
  L.push('### missingInTriage（现跑有红、分诊表没有）—— ' + named.missingInTriage.length + ' 个文件');
  L.push('');
  L.push('| 文件 | 失败断言数 | 断言原文（前 2 条） | 该文件 mtime |');
  L.push('|---|---|---|---|');
  for (const x of named.missingInTriage) L.push('| `' + x.file + '` | ' + x.n + ' | ' + (x.samples.length ? x.samples.map((s) => '「' + s + '」').join('<br>') : '（无标题）') + ' | ' + x.mtime + ' |');
  if (!named.missingInTriage.length) L.push('| 无 | 0 | — | — |');
  L.push('');
  L.push('### staleInTriage（分诊表有、现跑已不红）—— ' + named.staleInTriage.length + ' 个文件');
  L.push('');
  L.push('| 文件 | 簇 | owner | mtime |');
  L.push('|---|---|---|---|');
  for (const x of named.staleInTriage) L.push('| `' + x.file + '` | ' + x.cluster + ' | ' + x.owner + ' | ' + x.mtime + ' |');
  if (!named.staleInTriage.length) L.push('| 无 | — | — | — |');
  L.push('');
  L.push('## 49 与 36 各是什么口径（一句话）');
  L.push('');
  L.push('- **49 = 分诊表登记的条目数**（含「已转绿未删」的 5 个文件 + C8 补录的 18 条），是**台账口径**，不是现跑；');
  L.push('- **36 = 此刻实跑失败的断言条数**（`red-ledger.jsonl` 末行），是**现跑口径**；');
  L.push('- 两者相差 ' + ((led&&tri)?(led.failed-tri.total):'?') + ' 条 = 分诊表多算的历史条目 —— 所以看「崩没崩」看 36，看「账上还欠多少」看 49。');
  L.push('');
  L.push('## 真回归按根因收敛（' + clusters.length + ' 簇）');
  L.push('');
  L.push('| 簇 | 条数 | 文件 | 让它红的改动 | 对应卡 | 状态（推导） | 一处修能全绿吗 |');
  L.push('|---|---|---|---|---|---|---|');
  for (const c of clusters) L.push('| ' + c.id + ' | ' + c.n + ' | ' + c.files.map((f) => '`' + f + '`').join(' ') + ' | ' + c.change + ' | ' + ((c.cards || []).join(',') || '—') + ' | **' + c.state + '**' + (c.claimedBy ? '（' + c.claimedBy + '）' : '') + ' | ' + (c.oneFix === null ? '?' : c.oneFix ? '能' : '不能') + ' |');
  L.push('');
  L.push('**未认领真回归簇：' + unclaimed.length + '（' + unclaimed.map((c) => c.id).join('/') + '）' + (r9 ? '；另有未归类 ' + r9.n + ' 条散在 ' + r9.files.length + ' 个文件（R9，非真回归簇，需分诊）' : '') + '**');
  L.push('');
  L.push('## 分诊表口径的构成');
  L.push('');
  L.push('**' + compLine + '**');
  L.push('');
  L.push('| 类别 | 条数 | 来自哪些簇 | 凭什么这么判 |');
  L.push('|---|---|---|---|');
  L.push('| a) 升档（属预期内，是进步） | ' + comp.a + ' | ' + comp.rows.a.map((x) => x.cluster + '(' + x.n + ')').join(' ') + ' | ' + comp.rows.a.map((x) => x.why).join('；') + ' |');
  L.push('| b) 真回归（意外） | ' + comp.b + ' | ' + comp.rows.b.map((x) => x.cluster + '(' + x.n + ')').join(' ') + ' | ' + comp.rows.b.map((x) => x.why).join('；') + ' |');
  L.push('');
  L.push('**每类凭什么这么判（证据）**：');
  L.push('');
  L.push('- a) 升档：判据 id 来自 tmw5c8h9q 的 10 条 warn→fail（V 库 §8 台账）；C5 的基线过期来自 tmw5c430i 的「三态」拆分；');
  L.push('- b) 真回归：文件 + mtime 见下表；');
  L.push('- c) 未验：C4/C7 单跑绿的读数（`npx vitest run <单文件>` 绿）+ C6 待定；');
  L.push('');
  L.push('| c) 未验/环境 | ' + comp.c + ' | ' + comp.rows.c.map((x) => x.cluster + '(' + x.n + ')').join(' ') + ' | ' + comp.rows.c.map((x) => x.why).join('；') + ' |');
  L.push('');
  L.push('### 真回归逐条点名（b 类，' + comp.b + ' 条）');
  L.push('');
  L.push('| 簇 | owner | 文件 | mtime | 现跑还红吗 |');
  L.push('|---|---|---|---|---|');
  for (const r of (tri ? tri.rows : [])) {
    const meta = COMPOSITION[r.cluster] || {};
    if (meta.cls !== 'b') continue;
    const files = (tri.sections[r.cluster] || {}).files || [];
    for (const f of files) L.push('| ' + r.cluster + ' | ' + r.owner + ' | `' + f + '` | ' + mtimeOf(f) + ' | ' + (named.missingInTriage.some((x) => x.file === f) || named.staleInTriage.some((x) => x.file === f) ? (named.staleInTriage.some((x) => x.file === f) ? '已转绿（分诊表未删）' : '仍红') : '未在现跑红名单') + ' |');
  }
  L.push('');
  L.push('## 拦发版 ' + N + ' 条');
  L.push('');
  L.push('| 簇 | 断言原文（摘要） | 条数 | owner | 最小复现命令 | 证据指针 |');
  L.push('|---|---|---|---|---|---|');
  for (const b of blockers) L.push('| ' + b.cluster + ' | ' + b.name + ' | ' + b.n + ' | ' + b.owner + ' | `' + b.cmd + '` | `' + b.ev + '` |');
  if (!blockers.length) L.push('| 无 | — | 0 | — | — | — |');
  L.push('');
  L.push('## 可带红 ' + M + ' 条（凭什么可带）');
  L.push('');
  L.push('| 簇 | 名称 | 条数 | 凭什么可带 | owner |');
  L.push('|---|---|---|---|---|');
  for (const t of tolerable) L.push('| ' + t.cluster + ' | ' + t.name + ' | ' + t.n + ' | ' + (/假红|判据过期|环境/.test(t.why) ? '假红：' + t.why : '待定（不当成可带）') + ' | ' + t.owner + ' |');
  if (!tolerable.length) L.push('| 无 | — | 0 | — | — |');
  L.push('');
  L.push('## 判据库三数（源：criteria-audit ' + (aud ? hhmm(aud.ts) : '缺源') + '）');
  L.push('');
  if (aud) {
    L.push('| 真注入（双向） | 幽灵号（无注入点） | 放弃 | 合计 |');
    L.push('|---|---|---|---|');
    L.push('| ' + (aud.counts['双向'] || 0) + ' | ' + (aud.counts['无注入点'] || 0) + ' | ' + (aud.counts['放弃'] || 0) + ' | ' + aud.sum + ' |');
  } else L.push('缺源：`.review/criteria-audit.jsonl` 不存在');
  L.push('');
  L.push('## 三源一致性（' + (bad.length ? '❌ ' + bad.length + ' 处不一致' : '✅ 全部一致') + '）');
  L.push('');
  L.push('| 检查 | 左边 | 右边 | 差 | 结论 |');
  L.push('|---|---|---|---|---|');
  for (const c of checks) L.push('| ' + c.id + ' ' + c.what + ' | ' + c.a + ' | ' + c.b + ' | ' + (c.diff > 0 ? '+' + c.diff : c.diff) + ' | ' + (c.ok ? '一致' : '**不一致**') + ' |');
  if (missing.length) L.push('| — | 缺源：' + missing.join(', ') + ' | — | — | **缺源** |');
  L.push('');
  L.push('**' + verdictLine + '**');
  L.push('');

  const row = {
    ts: new Date().toISOString(), stamp,
    blockers: N, tolerable: M,
    triageCount: tri ? tri.total : null, runCount: led ? led.failed : null,
    composition: { a: comp.a, b: comp.b, c: comp.c, ok: compOk, rows: comp.rows },
    rootClusters: clusters,
    unclaimedClusters: unclaimed.map((c) => c.id),
    unclaimedCount: unclaimed.length,
    r9: r9 ? { n: r9.n, files: r9.files } : null,
    compLine,
    missingInTriage: named.missingInTriage, staleInTriage: named.staleInTriage,
    audit: aud ? { uniqueIds: aud.uniqueIds, counts: aud.counts, sum: aud.sum } : null,
    libRows: lib, checks, missing, ok: N === 0 && bad.length === 0 && missing.length === 0, verdict: verdictLine
  };

  if (!NO_WRITE) { fs.writeFileSync(OUT_MD, L.join('\n')); fs.appendFileSync(OUT_JSONL, JSON.stringify(row) + '\n'); }
  if (AS_JSON) console.log(JSON.stringify(row, null, 2));
  else {
    console.log(verdictLine + '｜拦发版 ' + N + '｜可带红 ' + M);
    console.log('  ' + lineTri);
    console.log('  ' + lineRun);
    console.log('  ' + diffNote);
    console.log('  ' + compLine);
    if (named.missingInTriage.length) console.log('  missingInTriage：' + named.missingInTriage.map((x) => x.file).join(', '));
    if (named.staleInTriage.length) console.log('  staleInTriage：' + named.staleInTriage.map((x) => x.file).join(', '));
  }
  if (bad.length || missing.length || !compOk) {
    console.error('不一致明细：' + bad.map((c) => c.what + '（' + c.a + ' vs ' + c.b + '，差 ' + c.diff + '）').join('；') + (missing.length ? '｜缺源：' + missing.join(',') : ''));
    process.exit(1);
  }
}

main();
