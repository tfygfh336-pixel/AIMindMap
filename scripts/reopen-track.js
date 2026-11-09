/**
 * scripts/reopen-track.js —— **退回闭环追踪**（卡 tmw52k0vt）
 *
 * 问题（2026-11-06 实测）：昨天 19 张退回卡**0 张重交**，全靠人追才推动。
 * 原因不是人懒，是**没有任何地方记着"这张卡被退回过、退给谁、什么时候、还没回话"** ——
 * 退回只存在于 `relations` 的一句话里（`from=qa to=dev-data summary="【验收退回·qa】…"`），
 * 既不会被巡检扫到，也不会因为有新证据而自动消失。
 *
 * 本模块做三件事，全部是纯函数 + 一个 sidecar 文件（`~/.dsh/dsh-company/reopen-track.json`）：
 *   ① **采集**：从 `team.relations` 里认「退回/reopen/changes_requested」的条目 → 抽出卡号与时间/原因/owner
 *   ② **判活**：一条退回记录在 N 分钟内 note 与状态**都没变** ⇒ `stale`（退回无人处理）
 *   ③ **闭环**：note 变了 或 状态不再是 pending ⇒ `closed`（已响应，移出清单）
 *
 * 为什么不改 team.json 的 schema：卡是团队真源、被插件读，加字段要动整个插件的序列化；
 * 而"退回"本来就是**派生视图**（从 relations 算出来的），放 sidecar 才不会污染真源。
 *
 * 用法（脚本层）：
 *   const { collectReopen, judge, readTrack, writeTrack } = require('./reopen-track.js');
 */
'use strict';

const fs = require('fs');
const path = require('path');
/* 【tmw5bxcqc】写 sidecar 走**唯一原子写出口**（`src/data-store.js` 的 writeFileAtomic）。
 * 本文件以前自带一份 tmp+rename（第二实现）⇒ 已被写盘出口门禁点名。 */
const { writeFileAtomic } = require('../src/data-store.js');

/** 默认阈值：退回后 **30 分钟**既不回话也不动状态 ⇒ 算"退回无人处理" */
const REOPEN_STALE_MS = 30 * 60 * 1000;

/** 认定"这是一条退回"的词（与 docs/团队操作卡.md §7 的措辞对齐） */
const REOPEN_WORDS = /退回|打回|重做|reopen|changes_requested|退回重建|验收退回/i;

const TASK_ID_RE = /tmw[0-9a-z]{5,}/g;

/**
 * 从团队数据里采集"退回事件"。**纯函数**（不读盘、不取当前时间）。
 * @param {object} team 团队数据（只要有 relations / tasks）
 * @returns {Array<{id:string, at:number, by:string, to:string, reason:string, owner:string|null, snapshotNote:string, snapshotStatus:string|null}>}
 */
function collectReopen(team) {
  const t = team || {};
  const tasks = Array.isArray(t.tasks) ? t.tasks : [];
  const byId = new Map(tasks.map((x) => [x && x.id, x]));
  const out = [];
  const seen = new Set();
  for (const r of (Array.isArray(t.relations) ? t.relations : [])) {
    if (!r || !REOPEN_WORDS.test(String(r.summary || ''))) continue;
    const ids = String(r.summary || '').match(TASK_ID_RE) || [];
    for (const id of ids) {
      const key = id;
      const card = byId.get(id) || null;
      /* 同一张卡被退回多次：只保留**最早一条未闭环**的（后面的会覆盖一次就够 ——
       * 我们要的是"它还没被处理"，不是退回次数统计）。 */
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id,
        at: Number(r.at) || 0,
        by: String(r.from || '').slice(0, 40),
        to: String(r.to || '').slice(0, 40),
        reason: String(r.summary || '').replace(/\s+/g, ' ').slice(0, 180),
        /* owner 用**当时卡上的 owner**；卡不存在了就记 null（后面判"卡已消失"） */
        owner: card ? (card.owner || null) : null,
        snapshotNote: card ? String(card.note == null ? '' : card.note) : null,
        snapshotStatus: card ? String(card.status == null ? '' : card.status) : null,
      });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * 判一条退回记录现在是 `closed` 还是 `stale` 还是 `open`（还在期限内）。
 * 闭环口径（卡 tmw52k0vt 第 ③ 条）：**note 变了** 或 **状态从 pending 变了** ⇒ 已响应。
 * @param {object} entry collectReopen 的一条（含 snapshot*）
 * @param {object|null} card 当前卡（不存在传 null）
 * @param {number} now
 * @param {number} [staleMs]
 */
function judge(entry, card, now, staleMs) {
  const limit = Number(staleMs) || REOPEN_STALE_MS;
  const t = Number(now) || Date.now();
  if (!card) {
    return { state: 'stale', why: 'card-missing：这张卡已经不在团队里（被删/改名），退回无从核对', ageMs: t - (entry.at || 0) };
  }
  /* 已完成 = 已响应（比「状态从 pending 变了」更宽一档）：否则一张**在开追踪之前就已完成**的卡，
   * 它的快照状态本来就是 completed ⇒ 永远判 stale，清单一辈子清不掉。 */
  if (String(card.status) === 'completed' || String(card.status) === 'done') {
    return { state: 'closed', why: 'responded：卡已完成（' + card.status + '）', ageMs: t - (entry.at || 0) };
  }
  const noteNow = String(card.note == null ? '' : card.note);
  const statusNow = String(card.status == null ? '' : card.status);
  const noteChanged = noteNow !== String(entry.snapshotNote == null ? '' : entry.snapshotNote);
  const statusChanged = statusNow !== String(entry.snapshotStatus == null ? '' : entry.snapshotStatus);
  const ageMs = t - (entry.at || 0);
  if (noteChanged || statusChanged) {
    return { state: 'closed', why: 'responded：' + (noteChanged ? 'note 变了' : '') + (noteChanged && statusChanged ? ' + ' : '') + (statusChanged ? '状态 ' + entry.snapshotStatus + '→' + statusNow : ''), ageMs };
  }
  if (ageMs > limit) {
    return { state: 'stale', why: '退回 ' + Math.round(ageMs / 60000) + ' 分钟没人动（note 与状态都没变）', ageMs };
  }
  return { state: 'open', why: '还在 ' + Math.round(limit / 60000) + ' 分钟窗口内', ageMs };
}

/* ---------------- sidecar 读写（坏文件不阻塞巡检） ---------------- */

function defaultTrackPath(home) {
  return path.join(home || path.join(require('os').homedir(), '.dsh'), 'dsh-company', 'reopen-track.json');
}

/** 读 sidecar；不存在/坏了都返回空表（巡检不能因为 sidecar 坏而停工）。 */
function readTrack(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { version: 1, updatedAt: j.updatedAt || 0, entries: Array.isArray(j.entries) ? j.entries : [] };
  } catch (e) {
    return { version: 1, updatedAt: 0, entries: [] };
  }
}

/** 写 sidecar：**不自己写 tmp+rename**，交给唯一出口 `writeFileAtomic`（它自带 tmp + fsync + rename）。 */
function writeTrack(file, data) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const body = JSON.stringify({ version: 1, updatedAt: Date.now(), entries: (data && data.entries) || [] }, null, 2) + '\n';
  writeFileAtomic(file, body);
  return file;
}

/**
 * 把"采集 + 判定"合起来，返回**要给巡检查看的清单**（只留 stale 的）。
 * 同时把最新的快照写回 entries（这样"note 变了"才有基线可比）。
 * @returns {{stale:Array, entries:Array}}
 */
function refresh(team, prevTrack, now, staleMs) {
  const collected = collectReopen(team);
  const byId = new Map((Array.isArray(team && team.tasks) ? team.tasks : []).map((x) => [x && x.id, x]));
  const prevById = new Map(((prevTrack && prevTrack.entries) || []).map((e) => [e.id, e]));
  const entries = [];
  const stale = [];
  for (const c of collected) {
    if (!byId.has(c.id)) continue;   /* 卡已被删/改名 ⇒ 不重建条目（剪枝才不会被 relations 长回来） */
    const prev = prevById.get(c.id);
    /* 基线取**第一次见到它时**的快照（prev 有就用 prev 的），否则这条"note 变了"会被自己刷新掉 */
    const base = prev
      ? { ...c, snapshotNote: prev.snapshotNote, snapshotStatus: prev.snapshotStatus, owner: prev.owner || c.owner }
      : c;
    const card = byId.get(c.id) || null;
    const v = judge(base, card, now, staleMs);
    const row = { ...base, judgedAt: Number(now) || Date.now(), state: v.state, why: v.why, ageMs: v.ageMs };
    entries.push(row);
    if (v.state === 'stale') stale.push(row);
  }
  return { stale, entries };
}


/* ---------------- 孤儿剪枝 + 同卡去重（卡 tmw5782pv） ----------------
 * 背景：卡被删/改名后，它的退回条目会永远留在 sidecar 里 ⇒ 巡检每天报"card-missing"噪声。
 * 两条约束：
 *   ① **剪枝**：id 不在 team.tasks 里的条目直接移除（并记一行日志：谁清的、几条）；
 *   ② **去重**：同一 id 只留**最新**一条（按 judgedAt/at 取最大），旧条目丢弃。
 * 纯函数 + 一个落盘壳 pruneTrack()，读写 sidecar 时都走它。 */

function pruneEntries(entries, team) {
  const alive = new Set(((team && team.tasks) || []).map((t) => t && t.id).filter(Boolean));
  const list = Array.isArray(entries) ? entries : [];
  const orphans = [];
  const kept = [];
  for (const e of list) {
    if (!e || !e.id) continue;
    if (!alive.has(e.id)) { orphans.push(e.id); continue; }
    kept.push(e);
  }
  /* 同 id 去重：留最新 */
  const byId = new Map();
  let dupes = 0;
  for (const e of kept) {
    const old = byId.get(e.id);
    if (!old) { byId.set(e.id, e); continue; }
    dupes++;
    const tOld = Number(old.judgedAt || old.at || 0);
    const tNew = Number(e.judgedAt || e.at || 0);
    if (tNew >= tOld) byId.set(e.id, e);
  }
  return { entries: [...byId.values()], orphans, dupes };
}

function pruneLogPath(home) {
  return path.join(home || path.join(require('os').homedir(), '.dsh'), 'dsh-company', 'reopen-prune.log');
}

/**
 * 读 → 剪枝 + 去重 → 有变化才写回 → 追加一行日志。
 * @returns {{changed:boolean, orphans:Array, dupes:number, before:number, after:number, log:string}}
 */
function pruneTrack(file, team, opts) {
  const o = opts || {};
  const who = o.who || 'patrol';
  const track = readTrack(file);
  const before = track.entries.length;
  const r = pruneEntries(track.entries, team);
  const changed = r.orphans.length > 0 || r.dupes > 0;
  if (changed) writeTrack(file, { entries: r.entries });
  const line = '[' + new Date().toISOString() + '] who=' + who
    + ' 孤儿剪掉 ' + r.orphans.length + ' 条' + (r.orphans.length ? '（' + r.orphans.join(',') + '）' : '')
    + ' ｜ 同卡去重 ' + r.dupes + ' 条 ｜ 条目 ' + before + ' → ' + r.entries.length;
  const lp = o.logPath || pruneLogPath(o.home);
  if (changed && !o.noLog) {
    try { fs.mkdirSync(path.dirname(lp), { recursive: true }); fs.appendFileSync(lp, line + '\n', 'utf8'); } catch { /* 日志写不进去不影响剪枝 */ }
  }
  return { changed, orphans: r.orphans, dupes: r.dupes, before, after: r.entries.length, log: line, logPath: lp };
}

module.exports = { collectReopen, judge, readTrack, writeTrack, refresh, defaultTrackPath, REOPEN_STALE_MS, REOPEN_WORDS, pruneEntries, pruneTrack, pruneLogPath };
