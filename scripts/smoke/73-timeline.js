/* ============================================================
 * scripts/smoke/73-timeline.js —— 时间轴回放的**真帧**判据（卡 tmw7gaxze）
 * ------------------------------------------------------------
 * 判四件事：
 *   ① 控件在、默认停在**最新**（range.value === 窗口 to）；
 *   ② 三个时间点（早/中/近）回放：给"累计出现节点数 vs 当前树节点数"，且**单调不减**；
 *   ③ 性能：每点一次拖动的耗时（`MM.timelineState().ms`）——远小于一帧（16.7ms）即不影响主画布；
 *   ④ **只读**：回放前后 `projects/` 的**文件清单 + 每个文件字节数 + mtime** 逐项一致（外面再核对 sha）。
 *   另：每个时间点落一张截图（`.review/20261108-时间轴回放/point-*.png`）。
 *
 * ⚠️ 口径：这是**计数回放**（日志只记变更路径、不存快照）⇒ 报的是"累计出现节点数"，不是"当时的树"。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const OUT = path.join(process.cwd(), '.review', '20261108-时间轴回放');

/** 递归快照 projects/ 的 (相对路径, 字节数, mtimeMs) —— 只读，不改任何字节 */
function snapshotProjects(dir) {
  const out = [];
  (function walk(d) {
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    list.sort((a, b) => (a.name < b.name ? -1 : 1)).forEach((e) => {
      const f = path.join(d, e.name);
      if (e.isDirectory()) { walk(f); return; }
      try { const st = fs.statSync(f); out.push(path.relative(dir, f).replace(/\\/g, '/') + '|' + st.size + '|' + Math.round(st.mtimeMs)); } catch (x) { out.push(path.relative(dir, f) + '|ERR'); }
    });
  })(dir);
  return out;
}

const assertions = [
  {
    name: '时间轴 ①-④：默认最新 / 三点计数回放单调 / 耗时 / 只读快照',
    run: async (ctx) => {
      const projectsDir = path.join(process.cwd(), 'projects');
      const before = snapshotProjects(projectsDir);

      /* ① 载入 + 默认最新 */
      const init = JSON.parse(String(await ctx.exec(`(function () {
        var p = MM.timelineLoad ? MM.timelineLoad() : null;
        var q = p && p.then ? p : Promise.resolve(p);
        return q.then(function (r) {
          var st = MM.timelineState ? MM.timelineState() : null;
          var range = document.getElementById('tl-range');
          return JSON.stringify({ load: r, state: st, range: range ? { min: range.min, max: range.max, value: range.value } : null });
        });
      })()`)));
      if (!init.state || init.state.from === null) {
        return { ok: false, text: '时间轴没载入到日志：' + JSON.stringify(init.load) };
      }

      /* ② 三个时间点 + 截图 + 耗时 */
      const pts = [init.state.from,
        Math.round((init.state.from + init.state.to) / 2),
        init.state.to];
      const rows = [];
      try { fs.mkdirSync(OUT, { recursive: true }); } catch (e) { /* 已有 */ }
      for (let i = 0; i < pts.length; i++) {
        const r = JSON.parse(String(await ctx.exec(`(function () {
          MM.timelineSetRev(${pts[i]});
          return JSON.stringify(MM.timelineState());
        })()`)));
        rows.push(r);
        try {
          if (ctx.win && !ctx.win.isDestroyed()) {
            const img = await ctx.win.webContents.capturePage();
            fs.writeFileSync(path.join(OUT, 'point-' + (i + 1) + '.png'), img.toPNG());
          }
        } catch (e) { /* 截图失败不影响读数 */ }
      }

      const after = snapshotProjects(projectsDir);
      const sameProjects = JSON.stringify(before) === JSON.stringify(after);
      const mono = rows.every((r, i) => i === 0 || r.seen >= rows[i - 1].seen);
      const slow = rows.filter((r) => r.ms > 16.7);

      const bad = [];
      if (!mono) bad.push('累计出现节点数不是单调不减：' + rows.map((r) => r.seen).join(' → '));
      if (slow.length) bad.push('有 >16.7ms 的回放：' + slow.map((r) => r.ms.toFixed(1) + 'ms').join(','));
      if (!sameProjects) bad.push('projects/ 在回放期间发生了变化（不许写盘）');

      return {
        ok: bad.length === 0,
        text: (bad.length ? ('不达标：' + bad.join(' · ')) + ' ｜ ' : '') +
          '窗口 rev ' + init.state.from + '–' + init.state.to + '（' + init.state.count + ' 条）｜ 默认停最新=' +
          (String(init.range && init.range.value) === String(init.state.to)) +
          ' ｜ 三点：' + rows.map((r) => 'rev' + r.rev + ' 累计' + r.seen + '/树' + r.treeNodes + ' ' + r.ms.toFixed(1) + 'ms').join(' ｜ ') +
          ' ｜ projects/ 前后一致=' + sameProjects
      };
    }
  }
];

module.exports = assertions;
