#!/usr/bin/env node
/**
 * scripts/search-bench.js — **检索尺子的一键复跑**（读数工具，**不是门禁**，不挂在 verify 链上）
 * ------------------------------------------------------------
 * 一句话：`node scripts/search-bench.js` —— 出「命中率 / 前 10 / 噪声条数 / 耗时」，并把基线落成 JSON。
 *
 * 口径（与 T-086 ⑤ 同一条，题与真值在 `tests/fixtures/retrieval-bench.json`）：
 *   A 默认档：`search-all <q> --scope <8 项目> --no-heat --limit 1000 --max-bytes 4194304 --json`
 *   B 语义档：上面这串 + `--mode semantic --recall semantic`
 *   命中 = 该题 targets 里任意一个节点出现在结果里；前 10 = 命中且名次 ≤ 10；
 *   噪声 = B 有、A 没有、且不是该题 target 的节点；多接回的真命中 = B 有、A 没有、是 target。
 *
 * 确定性（判据③）：`--no-time` 时输出里**不含任何耗时/时间戳**，同一命令两跑逐字节相同；
 * `--check` 会真的跑两遍并比 sha256（顺带把"两跑一致"变成一条可执行的读数）。
 *
 * 用法：
 *   node scripts/search-bench.js                 # 表格 + 写基线 JSON
 *   node scripts/search-bench.js --json          # 只打印 JSON
 *   node scripts/search-bench.js --no-time       # 去掉耗时（确定性模式）
 *   node scripts/search-bench.js --check         # 跑两遍比 sha256（确定性判据）
 *   node scripts/search-bench.js --out <file>    # 基线落盘路径（缺省 tests/fixtures/retrieval-baseline.json）
 *   node scripts/search-bench.js --project-dir <dir>   # 语料根（缺省 AI_MINDMAP_PROJECTS_DIR 或 ./projects）
 */
'use strict';

const fs = require('fs');
const path = require('path');
/* 【tmw5bxcqc】写盘走唯一出口（原先裸 writeFileSync 写 outFile）。 */
const { writeFileAtomic } = require('../src/data-store.js');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'retrieval-bench.json');

/* ---------------- 参数 ---------------- */
const argv = process.argv.slice(2);
const has = (name) => argv.indexOf(name) >= 0;
const val = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && argv[i + 1].charAt(0) !== '-' ? argv[i + 1] : dflt;
};
const wantJson = has('--json');
const noTime = has('--no-time');
const check = has('--check');
const indexSize = has('--index-size');
const useVocab = has('--vocab');   // 词表扩召回（--vocab）：只加在 B 档上，用于对比

const projectDir = path.resolve(val('--project-dir', process.env.AI_MINDMAP_PROJECTS_DIR || path.join(ROOT, 'projects')));
const outFile = path.resolve(val('--out', path.join(ROOT, 'tests', 'fixtures', 'retrieval-baseline.json')));

/* ⚠️ 必须在 require cli/main.js **之前**设好：`cli/core.js` 在 require 时就读它 */
process.env.AI_MINDMAP_PROJECTS_DIR = projectDir;
const cliMain = require(path.join(ROOT, 'cli', 'main.js'));

const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
const QUERIES = fixture.queries || [];
const SCOPE = (fixture.scope || []).join(',');
const LIMIT = fixture.limit || 1000;
const MAXBYTES = fixture.maxBytes || 4194304;

/* ---------------- 真值自检（target 失效 ⇒ 响亮报错，不静默算成 0 命中） ---------------- */
function corpusIds() {
  const ids = new Set();
  (fixture.scope || []).forEach((name) => {
    const f = path.join(projectDir, name, name + '.json');
    if (!fs.existsSync(f)) throw new Error('语料里没有项目「' + name + '」（' + f + '）—— 用 --project-dir 指到对的地方');
    const p = JSON.parse(fs.readFileSync(f, 'utf8'));
    (function walk(n) { ids.add(String(n.id)); (n.children || []).forEach(walk); })(p.data);
  });
  return ids;
}
{
  const ids = corpusIds();
  /* 口径：**每题至少有一个 target 在语料里**（一题多答案；某些语料版本里个别 id 会失效，
   * 只要该题还有对得上的答案，读数仍然有效）。整题一个都不在 ⇒ 响亮报错（那是真值失效）。 */
  const dead = [];
  const pruned = [];
  QUERIES.forEach((q) => {
    const alive = (q.targets || []).filter((t) => ids.has(String(t)));
    (q.targets || []).forEach((t) => { if (!ids.has(String(t))) pruned.push(q.id + ':' + t); });
    if (!alive.length) dead.push(q.id);
    q.aliveTargets = alive;
  });
  if (dead.length) {
    console.error('error: 这些题在当前语料里**一个 target 都不存在**（真值失效，读数无效）：' + dead.join(', '));
    console.error('处置：按概念同一性重新钉真值，并把改动记进 fixture 的 pin（别静默改）。');
    process.exit(2);
  }
  if (pruned.length) console.error('⚠ 这些 target 在当前语料里不存在（该题仍有别的 target 可判，已跳过它们）：' + pruned.join(', '));
}

/* ---------------- 跑两条路由 ---------------- */
function one(q, extra) {
  const t0 = process.hrtime.bigint();
  const r = cliMain.invokeSync(['search-all', q, '--scope', SCOPE, '--json', '--no-heat',
    '--limit', String(LIMIT), '--max-bytes', String(MAXBYTES)].concat(extra));
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  if (r.code !== 0) throw new Error('CLI 失败（' + q + '）：' + String(r.stderr || r.stdout).slice(0, 300));
  return { doc: JSON.parse(r.stdout), ms: ms };
}

const idsOf = (doc) => (doc.hits || []).map((h) => h.nodeId || h.id);
const rankOf = (doc, targets) => {
  const ids = idsOf(doc);
  for (let i = 0; i < ids.length; i++) if (targets.indexOf(ids[i]) >= 0) return i + 1;
  return 0;
};

function bench() {
  const rows = [];
  QUERIES.forEach((item) => {
    const A = one(item.q, []);
    const B = one(item.q, ['--mode', 'semantic', '--recall', 'semantic'].concat(useVocab ? ['--vocab'] : []));
    const aIds = idsOf(A.doc);
    const bIds = idsOf(B.doc);
    const aSet = new Set(aIds);
    const extras = bIds.filter((id) => !aSet.has(id));
    const trueExtras = extras.filter((id) => item.targets.indexOf(id) >= 0);
    const rankA = rankOf(A.doc, item.aliveTargets);
    const rankB = rankOf(B.doc, item.aliveTargets);
    rows.push({
      id: item.id, tier: item.tier, rankA: rankA, rankB: rankB,
      hitsA: aIds.length, hitsB: bIds.length,
      extras: extras.length, trueExtras: trueExtras.length, noise: extras.length - trueExtras.length,
      msA: Math.round(A.ms * 10) / 10, msB: Math.round(B.ms * 10) / 10
    });
  });
  return rows;
}

const p = (arr, q) => {
  if (!arr.length) return null;
  const s = arr.slice().sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))];
};
const sum = (a) => a.reduce((x, y) => x + y, 0);

function summarize(rows) {
  const m = (k) => {
    const hit = rows.filter((r) => r[k] > 0);
    return {
      hit: hit.length, hitRate: +(100 * hit.length / rows.length).toFixed(1),
      top10: hit.filter((r) => r[k] <= 10).length,
      totalHits: sum(rows.map((r) => (k === 'rankA' ? r.hitsA : r.hitsB)))
    };
  };
  const A = m('rankA');
  const B = m('rankB');
  const recovered = rows.filter((r) => r.rankA === 0 && r.rankB > 0).map((r) => r.id);
  const lost = rows.filter((r) => r.rankA > 0 && r.rankB === 0).map((r) => r.id);
  const extras = sum(rows.map((r) => r.extras));
  const trueExtras = sum(rows.map((r) => r.trueExtras));
  const out = {
    questions: rows.length,
    A: A, B: B,
    delta: {
      recovered: recovered, lost: lost,
      trueExtras: trueExtras, extras: extras, noise: extras - trueExtras,
      extrasPrecision: extras ? +(100 * trueExtras / extras).toFixed(1) : null
    }
  };
  if (!noTime) {
    out.timingMs = { A: { p50: p(rows.map((r) => r.msA), 0.5), p95: p(rows.map((r) => r.msA), 0.95) },
      B: { p50: p(rows.map((r) => r.msB), 0.5), p95: p(rows.map((r) => r.msB), 0.95) } };
  }
  return out;
}

/* ---------------- --index-size：索引规模/构建/冷加载（语义索引方案的读数） ----------------
 * 口径：**标题**进索引（与产品 semantic 路由一致）；正文默认不进（见 10-方案.md §5）。
 * 「二进制」用的是**提案里的缓存编码**（词表 + (docIdx u32, tf u16) 倒排 + dl），
 * 产品还没落这个缓存格式 —— 这里量的是"如果按提案落，多大/多快"。 */
function stripHtml(x) { return String(x || "").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " "); }

function loadDocs() {
  const docs = [];
  (fixture.scope || []).forEach((name) => {
    const f = path.join(projectDir, name, name + ".json");
    const p = JSON.parse(fs.readFileSync(f, "utf8"));
    (function walk(n) { docs.push({ id: String(n.id), title: String(n.topic || ""), body: stripHtml(n.detail) }); (n.children || []).forEach(walk); })(p.data);
  });
  return docs;
}

function encodeIndex(idx) {
  const terms = Array.from(idx.post.keys());
  let cap = 8 + idx.dl.length * 4;
  terms.forEach((t) => { cap += 2 + Buffer.byteLength(t) + 4 + idx.post.get(t).length * 3; });
  const b = Buffer.allocUnsafe(cap);
  let o = 0;
  b.writeUInt32LE(idx.n, o); o += 4;
  b.writeUInt32LE(terms.length, o); o += 4;
  terms.forEach((t) => { const len = Buffer.byteLength(t); b.writeUInt16LE(len, o); o += 2; b.write(t, o, len, "utf8"); o += len; });
  terms.forEach((t) => { const arr = idx.post.get(t); b.writeUInt32LE(arr.length / 2, o); o += 4;
    for (let i = 0; i < arr.length; i += 2) { b.writeUInt32LE(arr[i], o); o += 4; b.writeUInt16LE(arr[i + 1] & 0xffff, o); o += 2; } });
  for (let i = 0; i < idx.dl.length; i++) { b.writeInt32LE(idx.dl[i], o); o += 4; }
  return b.subarray(0, o);
}

function decodeIndex(buf) {
  let o = 0;
  const n = buf.readUInt32LE(o); o += 4;
  const tc = buf.readUInt32LE(o); o += 4;
  const terms = [];
  for (let i = 0; i < tc; i++) { const len = buf.readUInt16LE(o); o += 2; terms.push(buf.toString("utf8", o, o + len)); o += len; }
  const post = new Map();
  for (let i = 0; i < tc; i++) { const c = buf.readUInt32LE(o); o += 4; const arr = new Array(c * 2);
    for (let k = 0; k < c; k++) { arr[k * 2] = buf.readUInt32LE(o); o += 4; arr[k * 2 + 1] = buf.readUInt16LE(o); o += 2; }
    post.set(terms[i], arr); }
  const dl = new Int32Array(n);
  for (let i = 0; i < n; i++) { dl[i] = buf.readInt32LE(o); o += 4; }
  return { ids: null, post: post, dl: dl, n: n };
}

function measureIndex() {
  const vectorIndex = require(path.join(ROOT, "src", "vector-index.js"));
  const docs = loadDocs();
  const t0 = process.hrtime.bigint();
  const idx = vectorIndex.buildIndex(docs);
  const buildMs = Number(process.hrtime.bigint() - t0) / 1e6;
  let postings = 0;
  idx.post.forEach((arr) => { postings += arr.length / 2; });
  const json = Buffer.from(JSON.stringify({ terms: Array.from(idx.post.entries()) }), "utf8");
  const bin = encodeIndex(idx);
  const t1 = process.hrtime.bigint();
  decodeIndex(bin);
  const loadMs = Number(process.hrtime.bigint() - t1) / 1e6;
  const gz = require("zlib").gzipSync(bin).length;
  const out = {
    corpus: path.relative(ROOT, projectDir).split(path.sep).join("/"),
    scope: fixture.scope, nodes: docs.length, terms: idx.post.size, postings: postings,
    buildMs: Math.round(buildMs), jsonBytes: json.length, jsonGzipBytes: require("zlib").gzipSync(json).length,
    binBytes: bin.length, binGzipBytes: gz, bytesPerNode: Math.round(bin.length / docs.length),
    coldLoadMs: Math.round(loadMs)
  };
  return out;
}

function runOnce() {
  const rows = bench();
  const summary = summarize(rows);
  /* 逐题的**排名**也进 JSON（不带耗时）：两跑一致才叫确定，光看汇总会漏掉"同为 14/30 但名次换了" */
  const payload = {
    fixture: path.relative(ROOT, FIXTURE).split(path.sep).join('/'),
    corpus: path.relative(ROOT, projectDir).split(path.sep).join('/'),
    scope: fixture.scope,
    limit: LIMIT, maxBytes: MAXBYTES,
    summary: summary,
    ranks: rows.map((r) => ({ id: r.id, rankA: r.rankA, rankB: r.rankB }))
  };
  return { payload: payload, rows: rows };
}

function printTable(summary, rows) {
  const line = (name, s) => name.padEnd(10) + ' 命中 ' + (s.hit + '/' + summary.questions) + ' (' + s.hitRate + '%)'
    + '  前10 ' + s.top10 + '/' + summary.questions + '  返回 ' + s.totalHits
    + (summary.timingMs ? '  P50 ' + summary.timingMs[name].p50 + 'ms / P95 ' + summary.timingMs[name].p95 + 'ms' : '');
  console.log(line('A', summary.A));
  console.log(line('B', summary.B));
  console.log('多接回真命中 ' + summary.delta.trueExtras + ' 条（' + summary.delta.recovered.length + ' 题：'
    + summary.delta.recovered.join(',') + '）');
  console.log('噪声 ' + summary.delta.noise + ' 条（新增候选 ' + summary.delta.extras + '，真命中占比 '
    + summary.delta.extrasPrecision + '%）；把 A 的命中弄丢：' + (summary.delta.lost.length ? summary.delta.lost.join(',') : '无'));
}

if (indexSize) {
  const m = measureIndex();
  if (wantJson) { process.stdout.write(JSON.stringify(m, null, 2) + '\n'); } else {
    console.log('语料: ' + m.corpus + ' / ' + m.scope.length + ' 项目 / ' + m.nodes + ' 节点');
    console.log('词项 ' + m.terms + ' | 倒排 ' + m.postings + ' | 构建 ' + m.buildMs + 'ms');
    console.log('JSON ' + (m.jsonBytes / 1048576).toFixed(1) + 'MB (gz ' + (m.jsonGzipBytes / 1048576).toFixed(1) + 'MB)'
      + ' | 二进制 ' + (m.binBytes / 1048576).toFixed(1) + 'MB (gz ' + (m.binGzipBytes / 1048576).toFixed(1) + 'MB)'
      + ' | 每节点 ' + (m.bytesPerNode / 1024).toFixed(1) + 'KB');
    console.log('冷加载（解码+建表）' + m.coldLoadMs + 'ms');
  }
  process.exit(0);
}

const first = runOnce();

if (check) {
  const second = runOnce();
  const a = JSON.stringify(first.payload);
  const b = JSON.stringify(second.payload);
  const ha = crypto.createHash('sha256').update(a).digest('hex');
  const hb = crypto.createHash('sha256').update(b).digest('hex');
  console.log('两跑 sha256: ' + ha.slice(0, 16) + ' vs ' + hb.slice(0, 16) + ' ⇒ ' + (a === b ? 'PASS' : 'FAIL'));
  if (a !== b) process.exit(1);
}

/* 落地基线（deterministic 模式下列序固定、无时间戳 ⇒ 两跑逐字节相同） */
fs.mkdirSync(path.dirname(outFile), { recursive: true });
writeFileAtomic(outFile, JSON.stringify(first.payload, null, 2) + '\n');

if (wantJson) {
  process.stdout.write(JSON.stringify(first.payload, null, 2) + '\n');
} else {
  printTable(first.payload.summary, first.rows);
  console.log('基线 → ' + path.relative(ROOT, outFile).split(path.sep).join('/'));
}
