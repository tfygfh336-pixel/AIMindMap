/* ============================================================
 * src/timeline-replay.js —— 时间轴回放的**计数口径**（纯函数、零 I/O、零 DOM）
 * ------------------------------------------------------------
 * 卡 tmw7gaxze。**先说清口径，免得读数看起来像"真重建"**：
 *
 *   `projects/<项目>/.changes.jsonl` 里每条只有 `{rev, at, writer, created, changed[]}`，
 *   `changed[]` 是**变更路径**（`node:<id>` / `children:<id>` / `assoc:<id>` …），**不含内容、也没有快照**。
 *   ⇒ 本模块做的是**计数回放**（cumulative count replay），**不是**"按时间点重建出当时的树"：
 *     · 能算准的：到 rev R 为止**出现过**多少个不同的节点 id（`seenNodes`）、其中**首次出现**于哪一段、
 *       路径被改过多少次（`touched`）；
 *     · 算不准的：**删除**。删一个节点只会在父节点的 `children:` 路径上体现，被删节点自己的 id
 *       不会再出现 ⇒ "当时有几个节点"与"日志里见过几个 id"**不是一回事**（后者只多不少）。
 *     ⇒ 所以对外一律叫「累计出现节点数」，并同时给出现在树里的实际节点数当**对照**，不冒充"当时节点数"。
 *
 *   窗口是**有界**的（`src/changes.js` 的 `MAX_ENTRIES = 200`）⇒ 早于窗口起点的 rev **已被滚掉**：
 *   `windowOf()` 给出起止，`pointAt()` 对窗口外的 rev 返回 `{ok:false, reason:'rolled-off'}`，
 *   调用方必须**如实说"该时间点已被滚掉、无法回放"**，不许静默夹到窗口边缘充数。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.MMTimelineReplay = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const ROLLED_OFF = 'rolled-off';

  /** 路径 → 节点 id（`node:x` / `children:x` / `assoc:x` …；认不出返回 null） */
  function nodeOfKey(key) {
    const s = String(key === undefined || key === null ? '' : key);
    const i = s.indexOf(':');
    if (i < 0) return null;
    const kind = s.slice(0, i);
    const id = s.slice(i + 1);
    if (!id) return null;
    if (kind === 'node' || kind === 'children' || kind === 'items' || kind === 'assoc') return id;
    return null;
  }

  /** 解析 jsonl 文本 → 条目数组（坏行跳过并计入 `bad`，不静默） */
  function parse(text) {
    const out = { entries: [], bad: 0 };
    String(text === undefined || text === null ? '' : text).split(/\r?\n/).forEach((line) => {
      const s = line.trim();
      if (!s) return;
      let o = null;
      try { o = JSON.parse(s); } catch (e) { o = null; }
      if (!o || typeof o.rev !== 'number' || typeof o.at !== 'string') { out.bad++; return; }
      out.entries.push({
        rev: o.rev,
        at: o.at,
        writer: String(o.writer || ''),
        created: !!o.created,
        changed: Array.isArray(o.changed) ? o.changed.slice() : []
      });
    });
    out.entries.sort((a, b) => a.rev - b.rev);
    return out;
  }

  /** 窗口：起止 rev / 起止时间 / 条数（调用方要如实标注"更早的历史已被滚掉"） */
  function windowOf(entries) {
    const list = Array.isArray(entries) ? entries : [];
    if (!list.length) return { from: null, to: null, atFrom: null, atTo: null, count: 0 };
    return { from: list[0].rev, to: list[list.length - 1].rev, atFrom: list[0].at, atTo: list[list.length - 1].at, count: list.length };
  }

  /**
   * 回放到 rev R 的累计读数（R 含）。
   * @returns {{ok:boolean, reason?:string, rev:number, at:string, seenNodes:number, firstSeen:number,
   *            touched:number, byWriter:object}}
   *   `seenNodes` = 到 R 为止**出现过**的不同节点 id 数（**只多不少**，删除看不见）；
   *   `firstSeen` = 其中在 (R-1, R] 这一段**第一次**出现的个数。
   */
  function pointAt(entries, rev) {
    const list = Array.isArray(entries) ? entries : [];
    if (!list.length) return { ok: false, reason: 'empty-log' };
    const w = windowOf(list);
    const r = Number(rev);
    if (!isFinite(r)) return { ok: false, reason: 'bad-rev' };
    if (r < w.from) return { ok: false, reason: ROLLED_OFF, window: w };   // 已被滚掉：不许夹到边缘充数
    const seen = new Set();
    const byWriter = {};
    let touched = 0, firstSeen = 0, at = list[0].at;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.rev > r) break;
      at = e.at;
      (e.changed || []).forEach((k) => {
        touched++;
        const id = nodeOfKey(k);
        if (id === null) return;
        if (!seen.has(id)) { seen.add(id); if (e.rev === r) firstSeen++; }
      });
      const who = e.writer || 'unknown';
      byWriter[who] = (byWriter[who] || 0) + 1;
    }
    return { ok: true, rev: r, at: at, seenNodes: seen.size, firstSeen: firstSeen, touched: touched, byWriter: byWriter };
  }

  /**
   * 取 n 个时间点（早 / 中 / 近），按 rev 均分。**只在窗口内取**；
   * 窗口外的点调用方要另行说明（本函数不造窗口外的点，避免"看起来回放到了"的假象）。
   */
  function pointsOf(entries, n) {
    const list = Array.isArray(entries) ? entries : [];
    const k = Math.max(1, Math.min(50, Number(n) || 3));
    if (!list.length) return [];
    const w = windowOf(list);
    const out = [];
    for (let i = 0; i < k; i++) {
      const frac = k === 1 ? 1 : i / (k - 1);
      const rev = Math.round(w.from + (w.to - w.from) * frac);
      out.push(rev);
    }
    return out;
  }

  /** 帧文件名 → [{rev, file}]（只认 `rev-<n>.json`；排序后就绪） */
  function framesOf(names) {
    const list = Array.isArray(names) ? names : [];
    return list
      .map((n) => {
        const m = /^rev-(\d+)\.json$/.exec(String(n));
        return m ? { rev: Number(m[1]), file: String(n) } : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.rev - b.rev);
  }

  /** 找 **≤ rev 的最近关键帧**；比所有帧都早 ⇒ 返回最早那一帧并标 `beforeFirst:true`（如实说明只能回到这里） */
  function frameAt(frames, rev) {
    const list = Array.isArray(frames) ? frames.slice().sort((a, b) => a.rev - b.rev) : [];
    if (!list.length) return null;
    const r = Number(rev);
    if (!isFinite(r)) return null;
    if (r < list[0].rev) return Object.assign({}, list[0], { beforeFirst: true });
    let pick = list[0];
    list.forEach((f) => { if (f.rev <= r) pick = f; });
    return Object.assign({}, pick, { beforeFirst: false });
  }

  /** 树里的节点数（帧文件里**实际**有多少个节点 —— 与累计出现不是一回事） */
  function countNodes(root) {
    let n = 0;
    (function walk(x) { if (!x) return; n++; (Array.isArray(x.children) ? x.children : []).forEach(walk); })(root);
    return n;
  }

  return { parse: parse, windowOf: windowOf, pointAt: pointAt, pointsOf: pointsOf, nodeOfKey: nodeOfKey,
    framesOf: framesOf, frameAt: frameAt, countNodes: countNodes, ROLLED_OFF: ROLLED_OFF };
});
