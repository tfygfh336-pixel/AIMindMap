/* ============================================================
 * cli/commands/graph-stage.js —— AI 生成图的**暂存窗**（卡 tmw503qph #5，最小 CLI 档）
 * ------------------------------------------------------------
 * 用户口径："AI 生成的图先**暂存**，勾选后再并入项目，而且**能撤销**"。
 *
 * 三条硬约束（每条都有对应实现，不是口号）：
 *   ① **暂存不污染项目**：`graph-stage` 只写 `.staging/<项目>/<批次>.json`（工程内的临时区），
 *      `projects/` 一个字节都不动 ⇒ 没并进去之前，导图里**看不见**任何 AI 生成的节点；
 *   ② **人点才并入**：`graph-merge <项目> --batch <id> --pick a,b` 只并勾中的那几条；
 *      不给 `--pick` 就并全部（并输出"并了哪些"，可复核）；
 *   ③ **可撤销**：并入时把"并了哪些节点 id"记进 `<批次>.merged.json`；
 *      `graph-merge --revert <批次>` 按那份记录逐个删（不靠"猜上次并了什么"）。
 *
 * 写盘走 `ctx.mutate` ⇒ 校验/原子写/并发闸门/`--dry-run`/变更账全部复用既有机制。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const { SKIP_WRITE } = require('../core.js');

const ROOT = path.resolve(__dirname, '..', '..');

/** 暂存目录（**永远在工程内、永远不在 projects/ 里**）：`.staging/<项目>/` */
function stagingDir(project) { return path.join(ROOT, '.staging', String(project)); }
function batchFile(project, batch) { return path.join(stagingDir(project), String(batch) + '.json'); }
function mergedFile(project, batch) { return path.join(stagingDir(project), String(batch) + '.merged.json'); }

function readJson(file, what) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) {
    throw Object.assign(new Error(what + '读不了：' + file + '（' + ((e && e.message) || e) + '）'), { __bad: true });
  }
}

/** 校验并规范化一批"待并入的节点"：只要 id/topic，detail 可选；id 必须唯一。 */
function normalizeNodes(raw) {
  const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.nodes) ? raw.nodes : null);
  if (!list) return { ok: false, reason: '暂存文件里没有 nodes 数组（形状：{nodes:[{id,topic,detail?}]}）' };
  const out = [];
  const seen = Object.create(null);
  for (const n of list) {
    if (!n || typeof n !== 'object') return { ok: false, reason: 'nodes 里有一条不是对象' };
    const id = String(n.id === undefined || n.id === null ? '' : n.id).trim();
    const topic = String(n.topic === undefined || n.topic === null ? '' : n.topic).trim();
    if (!id || !topic) return { ok: false, reason: '节点缺少 id 或 topic：' + JSON.stringify(n).slice(0, 80) };
    if (seen[id]) return { ok: false, reason: '同一批里 id 重复：' + id };
    seen[id] = 1;
    const one = { id: id, topic: topic };
    if (typeof n.detail === 'string' && n.detail.trim()) one.detail = n.detail;
    out.push(one);
  }
  return { ok: true, nodes: out };
}

/** 建议父节点（**只是建议**，并入时用 --parent 显式指定才采信）：
 *  规则 = 取项目**顶层主题**里与标题共享字符最多的那个；一个都对不上 ⇒ `root`。
 *  为什么不猜得更聪明：这一层是给人看的提示，猜错也只是提示错；写盘父节点由人用 --parent 指定。 */
function suggestParent(data, topic) {
  const tops = (data && data.data && Array.isArray(data.data.children)) ? data.data.children : [];
  const norm = (x) => String(x || "").toLowerCase().replace(/[^0-9a-z\u4e00-\u9fff]/g, "");
  const t = norm(topic);
  let best = null, bestScore = 0;
  tops.forEach((n) => {
    const s2 = norm(n && n.topic);
    if (!s2) return;
    let score = 0;
    for (const ch of new Set(s2)) if (t.indexOf(ch) >= 0) score += 1;
    if (score > bestScore) { bestScore = score; best = n.id; }
  });
  return bestScore >= 2 ? String(best) : "root";
}
module.exports = {
  /** `graph-stage --list <项目>`：**一条命令列暂存**（批次 → 节点 → 标题/命中来源/建议父节点/状态）
   *  \u6027\u8d28\uff1a\u53ea\u8bfb\uff08\u4e0d\u5199 projects/\u3001\u4e5f\u4e0d\u6539\u6682\u5b58\uff09\u3002\u201c\u72b6\u6001\u201d\u4e09\u6863\uff1apending\uff08\u5df2\u6682\u5b58\u672a\u5e76\u5165\uff09/merged\uff08\u5df2\u5e76\u5165\uff0c\u6709\u5e76\u5165\u8bb0\u5f55\uff09/discarded\uff08\u5df2\u4e22\u5f03\uff0c\u6682\u5b58\u6587\u4ef6\u4e0d\u5728\uff09\u3002 */
  list(ctx) {
    const project = ctx.args._[0] || (ctx.args.list === true ? null : String(ctx.args.list));   // 推荐写法：graph-stage <项目> --list
    if (!project) ctx.error("用法: graph-stage <项目> --list");
    const dir = stagingDir(project);
    if (!fs.existsSync(dir)) { ctx.out("暂存区为空：" + path.relative(ROOT, dir)); return; }
    const files = fs.readdirSync(dir).filter((f) => /\.json$/.test(f) && !/\.merged\.json$/.test(f)).sort();
    if (!files.length) { ctx.out("暂存区为空：" + path.relative(ROOT, dir)); return; }
    let { data } = ctx.read();
    ctx.out("暂存批次 " + files.length + " 个（项目 " + project + "）：");
    files.forEach((f) => {
      const batch = f.replace(/\.json$/, "");
      const rec = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
      const merged = fs.existsSync(mergedFile(project, batch))
        ? JSON.parse(fs.readFileSync(mergedFile(project, batch), "utf8")) : null;
      const state = merged ? ("merged(" + (merged.ids || []).length + ")") : "pending";
      ctx.out("\n\u00b7 批次 " + batch + "  \u72b6\u6001=" + state + "  \u521b\u5efa=" + (rec.createdAt || "?"));
      (rec.nodes || []).forEach((n) => {
        const inTree = (function find(q) { if (!q) return false; if (String(q.id) === String(n.id)) return true; return (q.children || []).some(find); })(data.data);
        ctx.out("    " + (inTree ? "\u2713" : "\u00b7") + " " + n.id + "  " + String(n.topic).slice(0, 40)
          + "  \u5efa\u8bae\u7236\u8282\u70b9=" + suggestParent(data, n.topic) + (inTree ? "  \uff08\u5df2\u5728\u4e3b\u6811\uff09" : ""));
      });
    });
  },

  /** `graph-stage <项目> --file <json> [--batch <id>]`：把 AI 生成的图**写进暂存区**（不动 projects/） */
  stage(ctx) {
    /* `--list <项目>` 是同一个命令的**只读视图**：在这里分派，避免为它再注册一条命令（登记面越小越不容易漂）。 */
    if (ctx.args.list !== undefined) return module.exports.list(ctx);
    const project = ctx.args._[0];
    if (!project) ctx.error('用法: graph-stage <项目> --file <json> [--batch <批次id>]');
    const file = ctx.args.file;
    if (!file || file === true) ctx.error('--file 需要一个 JSON 文件（形状：{nodes:[{id,topic,detail?}]}）');
    const raw = readJson(String(file), '暂存输入');
    const norm = normalizeNodes(raw);
    if (!norm.ok) ctx.error(norm.reason);
    const batch = String(ctx.args.batch === undefined || ctx.args.batch === true
      ? 'b' + Date.now().toString(36) : ctx.args.batch).trim();
    if (!/^[A-Za-z0-9._-]+$/.test(batch)) ctx.error('--batch 只能用字母数字 . _ -（给的是 ' + JSON.stringify(batch) + '）');
    fs.mkdirSync(stagingDir(project), { recursive: true });
    fs.writeFileSync(batchFile(project, batch), JSON.stringify({
      project: project, batch: batch, createdAt: new Date().toISOString(), nodes: norm.nodes
    }, null, 2), 'utf8');
    ctx.out('已暂存 ' + norm.nodes.length + ' 个节点 → ' + path.relative(ROOT, batchFile(project, batch))
      + '（**projects/ 一个字节没动**）');
    ctx.out('下一步：graph-merge ' + project + ' --batch ' + batch + ' --pick <id,id>'
      + '（不给 --pick 就并全部）；撤销：graph-merge ' + project + ' --revert ' + batch);
  },

  /** `graph-merge <项目> --batch <id> [--pick a,b]` / `--revert <批次>`：人点才并入 / 按记录撤销 */
  merge(ctx) {
    const project = ctx.args._[0];
    if (!project) ctx.error('用法: graph-merge <项目> --batch <批次id> [--pick id,id] ｜ graph-merge <项目> --revert <批次id>');
    const revert = ctx.args.revert === true ? null : (ctx.args.revert === undefined ? undefined : String(ctx.args.revert).trim());
    /* ---- `--discard <批次>`：**丢弃暂存**（删掉那批暂存文件）。不碰主项目 —— 丢弃 = 从没发生过。 ---- */
    const discard = ctx.args.discard === true ? null : (ctx.args.discard === undefined ? undefined : String(ctx.args.discard).trim());
    if (discard) {
      /* 只删**暂存**（未并入的那份）；**并入记录保留** —— 否则"先并入、再丢弃剩下的、再撤销"这条正常路径会把撤销的依据一起删掉。 */
      const f1 = batchFile(project, discard);
      let removed = 0;
      try { if (fs.existsSync(f1)) { fs.unlinkSync(f1); removed += 1; } } catch (e) { /* 删不掉就如实报 0 */ }
      const keptMerged = fs.existsSync(mergedFile(project, discard));
      if (!removed) ctx.error("没有这个批次：" + discard + "（" + path.relative(ROOT, stagingDir(project)) + "）");
      ctx.out("已丢弃批次 " + discard + " 的暂存（删掉 " + removed + " 个文件；**主项目一个字节没动**）"
        + (keptMerged ? "；并入记录保留 ⇒ 仍可 graph-merge --revert " + discard : ""));
      return;
    }
    /* ---- 撤销：按并入时记下的那份清单逐个删（读不到清单就**响亮拒绝**，不猜） ---- */
    if (revert) {
      const rec = readJson(mergedFile(project, revert), '并入记录');
      const ids = Array.isArray(rec.ids) ? rec.ids : [];
      if (!ids.length) ctx.error('这份并入记录里没有节点 id：' + mergedFile(project, revert));
      let removed = 0;
      ctx.mutate((d) => {
        const walk = (n) => {
          if (!n || !Array.isArray(n.children)) return;
          for (let i = n.children.length - 1; i >= 0; i--) {
            const c = n.children[i];
            if (c && ids.indexOf(String(c.id)) >= 0) { n.children.splice(i, 1); removed++; }
            else walk(c);
          }
        };
        walk(d.data);
        if (!removed) return SKIP_WRITE;
        return d;
      });
      try { fs.unlinkSync(mergedFile(project, revert)); } catch (e) { /* 清单删不掉不影响已撤销的事实 */ }
      ctx.out('已撤销批次 ' + revert + '：删掉 ' + removed + ' 个节点（记录 ' + ids.length + ' 个）');
      return;
    }
    const batch = String(ctx.args.batch === undefined || ctx.args.batch === true ? '' : ctx.args.batch).trim();
    if (!batch) ctx.error('--batch 需要一列批次 id（或改用 --revert <批次>）');
    const staged = readJson(batchFile(project, batch), '暂存批次');
    const all = Array.isArray(staged.nodes) ? staged.nodes : [];
    if (!all.length) ctx.error('这批暂存里没有节点：' + batchFile(project, batch));
    const want = String(ctx.args.pick === undefined || ctx.args.pick === true ? '' : ctx.args.pick)
      .split(',').map((s) => s.trim()).filter(Boolean);
    const picked = want.length ? all.filter((n) => want.indexOf(String(n.id)) >= 0) : all;
    const missing = want.filter((w) => !all.some((n) => String(n.id) === w));
    if (missing.length) ctx.error('--pick 里这些 id 不在本批次里：' + missing.join('、'));
    const added = [];
    ctx.mutate((d) => {
      const rootKids = Array.isArray(d.data.children) ? d.data.children : (d.data.children = []);
      picked.forEach((n) => {
        const id = String(n.id);
        if (rootKids.some((c) => c && String(c.id) === id)) return;      // 幂等：已在树里就不重复加
        const node = { id: id, topic: n.topic, expanded: false, children: [] };
        if (n.detail) node.detail = n.detail;
        rootKids.push(node);
        added.push(id);
      });
      if (!added.length) return SKIP_WRITE;
      return d;
    });
    if (added.length) {
      fs.writeFileSync(mergedFile(project, batch), JSON.stringify({
        project: project, batch: batch, at: new Date().toISOString(), ids: added
      }, null, 2), 'utf8');
    }
    ctx.out('已并入 ' + added.length + ' 个节点（批次 ' + batch + ' / 勾中 ' + picked.length + '）'
      + (added.length ? '：' + added.join('、') : '（都已经在树里，未重复加）')
      + '｜撤销：graph-merge ' + project + ' --revert ' + batch);
  }
};
