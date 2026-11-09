/* ============================================================
 * cli/commands/edges.js —— 【连线写入口】自由画布的「边」终于有了 CLI 入口
 * ------------------------------------------------------------
 * 背景（今天的真缺口）：那 18 条连线是脚本直接改 JSON 写进去的 ⇒ **没进 `.changes.jsonl`**；
 * 界面上拖出来的线有账、脚本加的没账。本文件把"加/删/列边"接回**既有写盘出口**：
 *   `ctx.mutate(fn)` ⇒ 版本闸门 / 并发重放 / 写盘前校验（`src/schema.js` 的 `validateGraph`
 *   + `validateGraphRefs`，边字段与端点存在性都在那儿判）/ 一次原子写 / `--dry-run` 中央短路
 *   / `.changes.jsonl` 追加 —— **一条都不另写**。
 *
 * 形状与三条硬规矩的唯一实现：`src/edges.js`（纯函数；界面孪生是 `renderer/edge-store.js`）。
 * 幂等的判据：同一对节点**同方向**已有边 ⇒ 报"已存在"、**一个字节都不写**（不是"悄悄再插一条"）。
 * ============================================================ */
'use strict';

const edges = require('../../src/edges.js');

const USAGE_ADD = '用法: edge-add <项目> --from <节点id> --to <节点id> '
  + '[--kind support|refute|relate|custom] [--label <文本>] [--dir forward|both|none] '
  + '[--style dashed|dotted] [--id <边id>] [--json]';
const USAGE_RM = '用法: edge-rm <项目> (<边id> | --from <节点id> --to <节点id>) [--json]';
const USAGE_SET = '用法: edge-set <项目> (<边id> | --from <节点id> --to <节点id>) '
  + '[--kind support|refute|relate|custom | --clear-kind] [--label <文本> | --clear-label] '
  + '[--dir forward|both|none] [--style dashed|dotted | --clear-style] [--json]';

/** 边摘要（`--json` 与文本档共用，字段固定）；`kind` 只在**设过**时才出现（缺省不写键） */
function edgeOut(e) {
  const o = { from: String(e.from && e.from.node), to: String(e.to && e.to.node), dir: String(e.dir) };
  if (e.id !== undefined) o.id = e.id;
  if (e.label !== undefined) o.label = e.label;
  if (e.style !== undefined) o.style = e.style;
  if (e.kind !== undefined) o.kind = e.kind;
  return o;
}

/** 一行的类型读数：`kind=support（支持）`；没设 ⇒ 空串（文本档不印噪音） */
function kindText(e) {
  if (!e || e.kind === undefined) return '';
  return '  kind=' + String(e.kind) + '（' + (edges.kindLabel(e.kind) || '?') + '）';
}

module.exports = {
  /** `edge-add <项目> --from … --to …`：加一条边（幂等；自环/端点不存在/非法 dir 一律点名拒绝） */
  edgeAdd(ctx) {
    const project = ctx.projectName;
    const from = ctx.args.from === undefined ? '' : String(ctx.args.from);
    const to = ctx.args.to === undefined ? '' : String(ctx.args.to);
    if (!project || !from || !to) ctx.error(USAGE_ADD);
    const dir = ctx.args.dir === undefined ? 'forward' : String(ctx.args.dir);
    if (edges.DIRS.indexOf(dir) < 0) {
      ctx.error('--dir 非法：' + JSON.stringify(ctx.args.dir) + '（只认 ' + edges.DIRS.join(' / ')
        + '）—— 少了这条判据，一个 typo 就会写进一条画不出来的边');
    }
    /* 语义类型（可选）：非法值当场拒（写进去 = 画不出来也说不清，比没写更糟） */
    const kind = (ctx.args.kind === undefined) ? undefined : String(ctx.args.kind);
    if (kind !== undefined && edges.KINDS.indexOf(kind) < 0) {
      ctx.error('--kind 非法：' + JSON.stringify(ctx.args.kind) + '（只认 ' + edges.KINDS.join(' / ')
        + '；不给 = 没有语义类型）');
    }

    /* 先探一次：盘上已是目标状态 ⇒ 不产生空写入（`store.write` 会追加一条 `.changes.jsonl`，
     * 空写入会让别的会话在 `changes` 里看到"有人动过这里"的假信号 —— 与 `link` 同一口径）。 */
    const preData = ctx.read().data;                 // `read()` 给的是 {file, data}，图在 data.graph
    const preRes = edges.addEdge(preData && preData.graph, {
      from: from, to: to, dir: dir, label: ctx.args.label, style: ctx.args.style, id: ctx.args.id, kind: kind
    });
    const preList = edges.listEdges(preData && preData.graph);
    if (!preRes.ok && preRes.existing) {
      /* 幂等：本来就存在 ⇒ 报"已存在"，**不动盘**（exit 0，因为"已达成目标"不是错误） */
      report(false, preRes.existing, preList.length);
      return;
    }
    if (!preRes.ok) ctx.error(preRes.reason);

    let applied = null;
    ctx.mutate((data) => {
      /* 端点存在性：点名到具体哪个端（`validateGraphRefs` 也会拦，但报文只有 id，
       * 这里先说清 from 还是 to，用户才知道该改哪一侧） */
      const a = ctx.tree.find(data.data, from);
      if (!a) ctx.error('端点不存在: from=' + from);
      const b = ctx.tree.find(data.data, to);
      if (!b) ctx.error('端点不存在: to=' + to);
      const res = edges.addEdge(data.graph, {
        from: from, to: to, dir: dir, label: ctx.args.label, style: ctx.args.style, id: ctx.args.id, kind: kind
      });
      if (!res.ok) {
        if (res.existing) { applied = { existed: true, edge: res.existing }; return data; }   // 并发期间别人已加
        ctx.error(res.reason);
      }
      applied = { existed: false, edge: res.edge };
      const kept = edges.stripEmptyGraph(res.graph);
      if (kept === null) delete data.graph; else data.graph = kept;
      return data;
    });

    report(!(applied && applied.existed), applied && applied.edge, edges.listEdges(ctx.read().data.graph).length);

    /** 报数：文本档一行、`--json` 一份；`added:false` 就是"已存在" */
    function report(added, edge, count) {
      const payload = {
        ok: true,
        project: project,
        added: !!added,
        edge: edge ? edgeOut(edge) : null,
        edgeCount: count,
        note: added ? '已加边并进入变更账（`.changes.jsonl` 会多一条）'
          : '这条边已经存在 ⇒ 一个字节都没写（幂等）'
      };
      if (ctx.args.json) { ctx.outJson(payload); return; }
      ctx.out((added ? '已加边：' : '已存在（未改动）：')
        + (edge ? String(edge.from && edge.from.node) + '→' + String(edge.to && edge.to.node)
          + '  dir=' + String(edge.dir) + (edge.id ? '  id=' + edge.id : '') + kindText(edge) : '(无)')
        + ' ｜ 现在共 ' + count + ' 条边');
      if (!added) ctx.out('  （同方向已有一条 ⇒ 不产生第二条；要改方向请先 `edge-rm` 再 `edge-add`）');
    }
  },

  /**
   * `edge-set`：**改一条边**（语义类型 / 说明 / 方向 / 线型）—— 老板 2026-11-06 那张卡的 CLI 半边。
   *
   * 为什么要有独立命令（而不是只给 `edge-add --kind`）：`edge-add` 对"已存在的同向边"是**幂等拒绝**的
   * （不写盘），所以"给一条已经画好的边补类型"根本走不到 —— 只能先 `edge-rm` 再 `edge-add`，
   * 那会**换掉边的 id**（界面上的选中/引用都会断）。`edge-set` 按 id 或 `from→to` 定位，只改点名字段。
   *
   * 三条口径与 `edge-add` 逐条相同：非法值当场拒（不给"悄悄不生效"）、**没有变化就不写盘**、
   * 写盘走 `ctx.mutate`（版本闸门 / 校验 / 原子写 / 变更账一条不另写）。
   */
  edgeSet(ctx) {
    const project = ctx.projectName;
    const posKey = (ctx.args._ && ctx.args._[1] !== undefined) ? String(ctx.args._[1]) : '';
    const from = ctx.args.from === undefined ? '' : String(ctx.args.from);
    const to = ctx.args.to === undefined ? '' : String(ctx.args.to);
    const key = posKey || (from && to ? from + '→' + to : '');
    if (!project || !key) ctx.error(USAGE_SET);

    /* 组装 patch：**只收点名的字段**（undefined = 不动）。
     * `--clear-kind` / `--clear-label` / `--clear-style` = 删键（回到"没设过"，与 `--collapsed false` 同一口径）。 */
    const patch = {};
    if (ctx.args.kind !== undefined) {
      const k = String(ctx.args.kind);
      if (edges.KINDS.indexOf(k) < 0) {
        ctx.error('--kind 非法：' + JSON.stringify(ctx.args.kind) + '（只认 ' + edges.KINDS.join(' / ') + '）');
      }
      patch.kind = k;
    }
    if (ctx.args.clearKind) patch.kind = null;
    if (ctx.args.label !== undefined) patch.label = String(ctx.args.label);
    if (ctx.args.clearLabel) patch.label = '';
    if (ctx.args.dir !== undefined) patch.dir = String(ctx.args.dir);
    if (ctx.args.style !== undefined) patch.style = String(ctx.args.style);
    if (ctx.args.clearStyle) patch.style = '';
    if (!Object.keys(patch).length) {
      ctx.error('没有要改的字段（至少给一个：--kind / --clear-kind / --label / --clear-label / --dir / --style / --clear-style）');
    }

    let out = null;
    let wrote = false;
    ctx.mutate((data) => {
      const res = edges.updateEdge(data.graph, key, patch);
      if (!res.ok) ctx.error(res.reason);
      out = { edge: res.edge, changed: res.changed };
      if (!res.changed) return data;                  // 幂等：一个字节都不写（不产生空变更账）
      wrote = true;
      const kept = edges.stripEmptyGraph(res.graph);
      if (kept === null) delete data.graph; else data.graph = kept;
      return data;
    });

    const e = out && out.edge;
    if (ctx.args.json) {
      ctx.outJson({
        ok: true, project: project, changed: !!wrote, key: key,
        edge: e ? edgeOut(e) : null,
        note: wrote ? '已改边并进入变更账（`.changes.jsonl` 会多一条）' : '这条边本来就是这些值 ⇒ 一个字节都没写（幂等）'
      });
      return;
    }
    ctx.out((wrote ? '已改边：' : '未变化（幂等，未写盘）：') + key
      + (e ? ('  ' + String(e.from && e.from.node) + '→' + String(e.to && e.to.node)
        + '  dir=' + String(e.dir) + kindText(e) + (e.label ? '  label=' + e.label : '')) : ''));
  },

  /** `edge-rm <项目> <边id>` 或 `edge-rm <项目> --from … --to …`：删一条边 */
  edgeRemove(ctx) {
    const project = ctx.projectName;
    const posKey = (ctx.args._ && ctx.args._[1] !== undefined) ? String(ctx.args._[1]) : '';
    const from = ctx.args.from === undefined ? '' : String(ctx.args.from);
    const to = ctx.args.to === undefined ? '' : String(ctx.args.to);
    const key = posKey || (from && to ? from + '→' + to : '');
    if (!project || !key) ctx.error(USAGE_RM);

    let removed = null;
    ctx.mutate((data) => {
      const res = edges.removeEdge(data.graph, key);
      if (!res.ok) ctx.error(res.reason);
      removed = res.removed;
      const kept = edges.stripEmptyGraph(res.graph);
      /* ⑤ 删空之后**不许残留空数组**：`edges` 键与 `graph` 键都按既有规则去掉 */
      if (kept === null) delete data.graph; else data.graph = kept;
      return data;
    });

    const left = edges.listEdges(ctx.read().data.graph).length;
    if (ctx.args.json) {
      ctx.outJson({ ok: true, project: project, removed: removed ? edgeOut(removed) : null, edgeCount: left,
        graphKeyKept: !!ctx.read().data.graph });
      return;
    }
    ctx.out('已删边：' + (removed ? edges.keyOf(removed) : key) + ' ｜ 现在共 ' + left + ' 条边'
      + (left === 0 ? '（`graph.edges` 已按规则去掉，不留空数组）' : ''));
  },

  /** `edge-list <项目> [--node <id>] [--json]`：列边（只读） */
  edgeList(ctx) {
    const project = ctx.projectName;
    if (!project) ctx.error('用法: edge-list <项目> [--node <节点id>] [--json]');
    const only = ctx.args.node === undefined ? '' : String(ctx.args.node);
    const g = ctx.read().data.graph;
    let list = edges.listEdges(g);
    if (only) list = list.filter((e) => (e.from && e.from.node === only) || (e.to && e.to.node === only));
    if (ctx.args.json) {
      ctx.outJson({ ok: true, project: project, filter: only || null, edgeCount: list.length, edges: list.map(edgeOut) });
      return;
    }
    ctx.out('边清单（项目 ' + project + (only ? ' · 只含节点 ' + only : '') + '）：' + list.length + ' 条');
    list.forEach((e) => {
      ctx.out('  ' + edges.keyOf(e) + '  ' + String(e.from && e.from.node) + '→' + String(e.to && e.to.node)
        + '  dir=' + String(e.dir) + kindText(e) + (e.label ? '  label=' + e.label : '') + (e.style ? '  style=' + e.style : ''));
    });
  }
};
