#!/usr/bin/env node
/* ============================================================
 * scripts/backfill-frames.js —— 回溯帧（卡 tmw7mqesh）
 * ------------------------------------------------------------
 * 干什么：按分档频率，给每个项目的**历史 rev** 补关键帧，写 `projects/<项目>/.snapshots/rev-<n>.json`。
 *
 * ## 先说清"回溯帧是什么、不是什么"（本卡的诚实边界）
 *   `changes.jsonl` 只记**变更路径**（`node:<id>` 表示该节点自身字段变了，`children:<父id>` 表示**父的
 *   子 id 列表**变了），**不记列表变成什么**，也不存快照 ⇒ 从日志**推不出**当时的树结构。
 *   所以回溯帧是**近似骨架**：
 *     · `nodes[]` = 到该 rev 为止**出现过**的节点 id（只多不少：删除看不见）；
 *     · `parent`  = 从**当前项目树**反查（节点今天还在 ⇒ 给今天的父亲；已删除 ⇒ null）；
 *     · `counts`  = `{seen, firstSeen, touched}`（与 `src/timeline-replay.js` 的计数口径同源）。
 *   ⇒ 一律标 `approx: true` + `source: "backfill"`，UI 与真帧可区分（见 renderer 的空心点）。
 *
 * ## 四条纪律
 *   ① **不覆盖真帧**：目标已存在 ⇒ 跳过并计数（真帧是字节复制的，比回溯帧可信）；
 *   ② **不写项目数据**：只往 `.snapshots/` 写；项目 json 与日志一个字节都不碰；
 *   ③ **失败安全**：先写 `*.tmp` 再 `rename`（同目录 ⇒ 同一文件系统，rename 是原子的）；
 *   ④ **大项目存骨架**（>2MB）：不存全量 json（comnet 全量帧 = 8.28MB × 3 = 24.8MB，白占）；
 *      骨架几百 KB 就够画"树在长"。
 *
 * 用法：
 *   node scripts/backfill-frames.js --dry-run          # 只算不写
 *   node scripts/backfill-frames.js                    # 真写
 *   node scripts/backfill-frames.js --only comnet      # 只处理一个项目
 *   node scripts/backfill-frames.js --json             # 机读摘要
 * ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PROJECTS_DIR = path.join(ROOT, 'projects');
const TR = require(path.join(ROOT, 'src', 'timeline-replay.js'));
const K = require(path.join(ROOT, 'src', 'keyframes.js'));

const argv = process.argv.slice(2);
const DRY = argv.includes('--dry-run');
const AS_JSON = argv.includes('--json');
const onlyIdx = argv.indexOf('--only');
const ONLY = onlyIdx >= 0 ? argv[onlyIdx + 1] : null;

function bytesOf(file) { try { return fs.statSync(file).size; } catch (e) { return 0; } }

/** 当前树：id → parentId（回溯帧的 parent 只能从这里反查） */
function parentMapOf(projectName) {
  const file = path.join(PROJECTS_DIR, projectName, projectName + '.json');
  const map = new Map();
  let root = null;
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    root = j.data || j.root || j;
  } catch (e) { return { map: map, ok: false }; }
  (function walk(n, parent) {
    if (!n || !n.id) return;
    map.set(String(n.id), parent === null ? null : String(parent));
    (Array.isArray(n.children) ? n.children : []).forEach((c) => walk(c, n.id));
  })(root, null);
  return { map: map, ok: true, rootId: root && root.id };
}

/** 某 rev 的骨架帧 */
function skeletonAt(entries, rev, parentMap) {
  const p = TR.pointAt(entries, rev);
  if (!p.ok) return null;
  const seen = [];
  entries.forEach((e) => {
    if (e.rev > rev) return;
    (e.changed || []).forEach((k) => {
      const id = TR.nodeOfKey(k);
      if (id !== null && seen.indexOf(id) < 0) seen.push(id);
    });
  });
  return {
    approx: true,
    source: 'backfill',
    rev: rev,
    at: p.at,
    counts: { seen: p.seenNodes, firstSeen: p.firstSeen, touched: p.touched },
    nodes: seen.map((id) => ({ id: id, parent: parentMap.has(id) ? parentMap.get(id) : null }))
  };
}

/** 原子写（同目录 tmp + rename） */
function writeAtomic(file, text) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

function main() {
  const projects = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .filter((n) => !ONLY || n === ONLY)
    .filter((n) => fs.existsSync(path.join(PROJECTS_DIR, n, '.changes.jsonl')));

  const report = { generated: 0, skipped: 0, bytes: 0, projects: [], missing: [] };

  projects.forEach((name) => {
    const logFile = path.join(PROJECTS_DIR, name, '.changes.jsonl');
    const jsonFile = path.join(PROJECTS_DIR, name, name + '.json');
    const size = bytesOf(jsonFile);
    const parsed = TR.parse(fs.readFileSync(logFile, 'utf8'));
    const w = TR.windowOf(parsed.entries);
    if (w.from === null) { report.missing.push({ project: name, why: 'empty-log' }); return; }
    const step = K.stepFor(size);
    const snapDir = path.join(PROJECTS_DIR, name, '.snapshots');
    const existing = fs.existsSync(snapDir) ? fs.readdirSync(snapDir).filter((n) => /^rev-\d+\.json$/.test(n)) : [];
    const pm = parentMapOf(name);

    /* 要补的 rev：窗口内每 step 一个 + 窗口首个 rev（首个必落） */
    const revs = [];
    const first = w.from;
    revs.push(first);
    for (let r = Math.ceil(w.from / step) * step; r <= w.to; r += step) if (r !== first) revs.push(r);
    revs.sort((a, b) => a - b);

    const per = { project: name, jsonBytes: size, step: step, from: w.from, to: w.to,
      earliestBackfillable: first, generated: 0, skipped: 0, bytes: 0, frames: [] };

    revs.forEach((rev) => {
      const file = path.join(snapDir, K.frameName(rev));
      if (existing.indexOf(K.frameName(rev)) >= 0 || fs.existsSync(file)) { per.skipped++; report.skipped++; return; }
      const sk = skeletonAt(parsed.entries, rev, pm.map);
      if (!sk) return;
      const text = JSON.stringify(sk);
      const n = Buffer.byteLength(text, 'utf8');
      if (!DRY) {
        fs.mkdirSync(snapDir, { recursive: true });
        writeAtomic(file, text);
      }
      per.generated++; per.bytes += n; report.generated++; report.bytes += n;
      per.frames.push({ rev: rev, nodes: sk.nodes.length, counts: sk.counts, bytes: n });
    });

    report.projects.push(per);
  });

  if (AS_JSON) { console.log(JSON.stringify(report, null, 2)); return; }
  console.log('回溯帧：生成 ' + report.generated + ' 帧 / 跳过 ' + report.skipped + ' 帧 / 共 ' + report.bytes + ' 字节'
    + (DRY ? '（--dry-run：没写盘）' : ''));
  report.projects.forEach((p) => {
    console.log('  ' + p.project.padEnd(22) + ' 大小 ' + (p.jsonBytes / 1024 / 1024).toFixed(2) + 'MB  档 ' + p.step
      + '  rev ' + p.from + '→' + p.to + '  生成 ' + p.generated + ' / 跳过 ' + p.skipped + ' / ' + p.bytes + ' 字节'
      + '  最早可回填 rev=' + p.earliestBackfillable);
  });
}

main();
