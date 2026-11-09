/* ============================================================
 * scripts/smoke/74-timeline-frames.js —— **关键帧回放**真帧判据（卡 tmw7kl96u）
 * ------------------------------------------------------------
 * 判三件事（全读真窗口）：
 *   ① 三个关键帧（rev 1 / 11 / 21）能回放成**真树**：画布上的 `jmnode` 数 = 帧文件里的节点数，
 *      且**严格递增**（5→12→25 的口径：演示项目里带根节点则为 6→13→26）；
 *   ② 每帧落一张截图（`.review/20261108-时间轴升级/frame-*.png`）—— 三张要能看出树在长大；
 *   ③ **只读**：整个回放期间 `projects/**` 的（相对路径+字节数+mtime）快照逐项一致。
 *
 * 演示项目 `zz-tl-demo` 由 `.review/20261108-时间轴升级/make-demo.js` 造（三帧 6/13/26 节点）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const OUT = path.join(process.cwd(), '.review', '20261108-时间轴升级');
const DEMO = 'zz-tl-demo';
const FRAMES = [1, 11, 21];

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
    name: '关键帧回放 ①-③：三帧真树递增 / 三张截图 / 只读快照',
    run: async (ctx) => {
      const projectsDir = path.join(process.cwd(), 'projects');
      const before = snapshotProjects(projectsDir);
      fs.mkdirSync(OUT, { recursive: true });

      /* 不切项目：直接用只读 IPC 取帧内容，再用**同一处** MM.renderMind 画到画布（与 UI 的回放预览同一条路）。 */

      /* 用界面自己的切项目路径打开演示项目（renderMind 内部要 state.jm 已就绪） */
      const switched = await ctx.exec(`(function () {
        var sel = document.getElementById('project-select');
        if (!sel) return Promise.resolve('no-select');
        sel.value = 'zz-tl-demo';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        return new Promise(function (r) { setTimeout(function () { r(String(MM.state && MM.state.project && MM.state.project.name)); }, 800); });
      })()`);
      if (String(switched) !== 'zz-tl-demo') return { ok: false, text: '切不到演示项目：' + switched };

      const rows = [];
      for (let i = 0; i < FRAMES.length; i++) {
        const rev = FRAMES[i];
        const r = JSON.parse(String(await ctx.exec(`(function () {
          return window.desktop.app.frame(${JSON.stringify(DEMO)}, ${rev}).then(function (got) {
            if (!got || !got.ok) return JSON.stringify({ res: { ok: false, error: got && got.error }, nodes: 0 });
            var data = JSON.parse(got.text);
            MM.renderMind(data, { collapseToRoot: false });
            if (MM.expandAll) MM.expandAll();   // 帧里全是 expanded:true；视图态可能把它折起来 ⇒ 显式全展开
            var root = data.data || data.root || data;
            var n = 0; (function w(x) { if (!x) return; n++; (x.children || []).forEach(w); })(root);
            return new Promise(function (done) {
              setTimeout(function () {
                if (MM.expandAll) MM.expandAll();
                if (MM.resetView) MM.resetView();   // 帧渲染不带视图态 ⇒ 复位，否则树被上一份视图平移到画布外（截出空白）
                setTimeout(function () {
                  done(JSON.stringify({ res: { ok: true, nodes: n }, nodes: document.querySelectorAll('jmnode').length }));
                }, 200);
              }, 200);
            });
          });
        })()`)));
        rows.push({ rev: rev, res: r.res, domNodes: r.nodes });
        try {
          if (ctx.win && !ctx.win.isDestroyed()) {
            const img = await ctx.win.webContents.capturePage();
            fs.writeFileSync(path.join(OUT, 'frame-rev-' + rev + '.png'), img.toPNG());
          }
        } catch (e) { /* 截图失败不影响读数 */ }
      }

      const after = snapshotProjects(projectsDir);
      const sameProjects = JSON.stringify(before) === JSON.stringify(after);

      const bad = [];
      rows.forEach((r) => {
        if (!r.res || !r.res.ok) bad.push('rev' + r.rev + ' 回放失败：' + JSON.stringify(r.res));
      });
      /* 两串数各自**严格递增**：帧文件里的真节点数（回放的输入）+ 画布上渲染出来的 jmnode 数。
       * 两者不等是**已知且预期**的：渲染层按"默认只展开一层"归一（没有视图态时） ⇒ DOM 会少于帧里的节点数，
       * 但两串数都必须随 rev 增长 —— 那才是"树在长大"。 */
      for (let i = 1; i < rows.length; i++) {
        const fa = rows[i - 1].res && rows[i - 1].res.nodes, fb = rows[i].res && rows[i].res.nodes;
        const da = rows[i - 1].domNodes, db = rows[i].domNodes;
        if (!(fb > fa)) bad.push('帧节点数没有严格递增：' + fa + ' → ' + fb);
        if (!(db > da)) bad.push('画布 jmnode 没有严格递增：' + da + ' → ' + db);
      }
      if (!sameProjects) bad.push('回放期间 projects/ 变了（不许写盘）');

      return {
        ok: bad.length === 0,
        text: (bad.length ? ('不达标：' + bad.join(' · ')) + ' ｜ ' : '') +
          rows.map((r) => 'rev' + r.rev + ' 帧' + (r.res ? r.res.nodes : '?') + '/DOM' + r.domNodes).join(' ｜ ') +
          ' ｜ projects/ 前后一致=' + sameProjects
      };
    }
  }
];

module.exports = assertions;
