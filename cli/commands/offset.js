/* ============================================================
 * cli/commands/offset.js —— 【树偏移的 CLI 写入口】`node-offset`
 * ------------------------------------------------------------
 * 要修的问题：节点被拖到哪里（`meta.themeOffsets` / `meta.nodeOffsets`）**只有界面能写**
 * —— 侧栏 AI 会说"把这个节点挪到右边"，却没有任何命令能落这件事。
 *
 * ## 口径（与渲染层同一套，不重写规则）
 *   · **键域**：root 的直接子节点 ⇒ `meta.themeOffsets`；更深的节点 ⇒ `meta.nodeOffsets`。
 *     判据的唯一实现在 `src/schema.js` 的 `offsetTableOf()`（本文件只调用它）。
 *   · **形状与上下界**：`{x, y}` 有限整数、|分量| ≤ `OFFSET_LIMIT`（同一处 `src/schema.js`）。
 *   · **零偏移 = 无偏移**：`{x:0,y:0}` ⇒ **删键**；表因此变空 ⇒ **连表键一起删**
 *     （与 `renderer/app-core.js` 的 `serializeTree` 同一口径：非空才写 ⇒ 没动过的项目逐字节不变）。
 *   · **坐标是整数**：界面写回也是 `Math.round`（同一档）。
 *
 * ## 写盘
 *   `ctx.mutate` ⇒ 版本闸门 / 并发重放 / 写盘前校验（`src/schema.js` 的 `validateOffsetMap`）/
 *   一次原子写 / `--dry-run` 中央短路 / `.changes.jsonl` 追加 —— 一条都不另写。
 *   ⇒ 本命令同时登记在 `cli/core.js` 的 `WRITE_COMMANDS` 与 `DRY_RUN_COMMANDS`。
 * ============================================================ */
'use strict';

const schema = require('../../src/schema.js');
const tree = require('../../src/tree-utils.js');
const { SKIP_WRITE } = require('../core.js');

const USAGE = '用法: node-offset <项目> <id> (--x <n> [--y <n>] | --clear) [--json]';

/** 取一个偏移分量（整数、±OFFSET_LIMIT；**没给 = undefined**，由调用方决定"沿用还是归零"） */
function partOf(ctx, key) {
  const raw = ctx.args[key];
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n)) {
    ctx.error('--' + key + ' 必须是整数（收到 ' + JSON.stringify(raw) + '）；负值请写成 `--' + key + '=-40`'
      + '（以 - 开头的值在本工程的解析器里会被当成选项）');
  }
  if (Math.abs(n) > schema.OFFSET_LIMIT) {
    ctx.error('--' + key + ' 超出允许范围（±' + schema.OFFSET_LIMIT + '，收到 ' + n
      + '）—— 这是"明显异常数据"的护栏：自动布局是千像素级，更大的值会把内容推到视口外再也找不回来');
  }
  return n;
}

/** 读一张表里的某一项（缺 ⇒ null；形状坏 ⇒ 交给写盘闸门判红，不在这里替它收拾） */
function pick(map, id) {
  const v = map && typeof map === 'object' ? map[id] : undefined;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  return { x: Number(v.x) || 0, y: Number(v.y) || 0 };
}

module.exports = {
  /* ==========================================================================
   * `node-offset <项目> <id> (--x <n> [--y <n>] | --clear)`
   * --------------------------------------------------------------------------
   * 语义：
   *   · `--x/--y` 给几维就改几维，**没给的维度沿用盘上现值**（只想右移就 `--x 120`，y 不动）；
   *   · `--clear` = 回到自动布局（= 写零 ⇒ 删键）；
   *   · 结果与盘上逐字节相同 ⇒ `SKIP_WRITE`（不写盘、不记空变更）。
   * ======================================================================== */
  nodeOffset(ctx) {
    const project = ctx.projectName;
    const id = ctx.args._ && ctx.args._[1] !== undefined ? String(ctx.args._[1]) : '';
    if (!project || !id) ctx.error(USAGE);
    if (id === 'root') {
      ctx.error('root 没有偏移：偏移只作用于**子树根**（root 的直接子节点落 meta.themeOffsets，'
        + '更深的节点落 meta.nodeOffsets）—— 要挪整张图请用界面的平移，那不是数据');
    }

    const clear = ctx.args.clear === true || ctx.args.clear === 'true';
    const xIn = partOf(ctx, 'x');
    const yIn = partOf(ctx, 'y');
    if (clear && (xIn !== undefined || yIn !== undefined)) {
      ctx.error('--clear 与 --x/--y 不能同时用（一个是"回到自动布局"，另一个是"给一个位置"）');
    }
    if (!clear && xIn === undefined && yIn === undefined) {
      ctx.error('缺少 --x / --y（至少给一维），或用 --clear 回到自动布局');
    }

    /* 先探一次（只读）：节点在不在、归哪张表、盘上现在是多少 —— 幂等与"改前/改后"都靠它 */
    const pre = ctx.read().data;
    const preNode = tree.find(pre.data, id);
    if (!preNode) ctx.error('节点不存在: ' + id);
    const table = schema.offsetTableOf(pre.data, id);
    const preMeta = pre.meta || {};
    const before = pick(preMeta[table], id);

    /** 目标偏移（纯函数：只看参数 + 盘上现值 ⇒ dry-run 与真跑同一个结果） */
    function plan(cur) {
      if (clear) return null;
      const base = cur || { x: 0, y: 0 };
      return {
        x: Math.round(xIn === undefined ? base.x : xIn),
        y: Math.round(yIn === undefined ? base.y : yIn)
      };
    }
    /** 零偏移 = 无偏移（契约）⇒ plan 的 {0,0} 要折成 null（删键） */
    const normalize = (p) => (p && (p.x !== 0 || p.y !== 0) ? p : null);
    const same = (a, b) => (a === null && b === null) || (a !== null && b !== null && a.x === b.x && a.y === b.y);

    if (same(normalize(plan(before)), before)) {
      report({ changed: false, before, after: before });
      return;
    }

    let applied = null;
    ctx.mutate((data) => {
      const node = tree.find(data.data, id);
      if (!node) ctx.error('节点不存在: ' + id);      // 并发期间别路把它删了 ⇒ 响亮拒绝，不当无事发生
      data.meta = data.meta || {};
      const tbl = schema.offsetTableOf(data.data, id);
      const map = data.meta[tbl] && typeof data.meta[tbl] === 'object' ? data.meta[tbl] : {};
      const cur = pick(map, id);
      const next = normalize(plan(cur));
      if (same(next, cur)) { applied = { changed: false, before: cur, after: cur }; return SKIP_WRITE; }
      if (next === null) delete map[id];
      else map[id] = next;
      /* 表空 ⇒ **连表键一起删**（`serializeTree` 同一口径：非空才写） */
      if (Object.keys(map).length) data.meta[tbl] = map;
      else delete data.meta[tbl];
      applied = { changed: true, before: cur, after: next, table: tbl };
      return data;
    });

    report(applied || { changed: false, before, after: before });

    /** 回显（`--json` 与文本档读同一份读数） */
    function report(r) {
      const fmt = (p) => (p ? '(' + p.x + ', ' + p.y + ')' : '自动布局');
      const payload = {
        ok: true,
        command: 'node-offset',
        project: project,
        id: id,
        table: typeof table === 'string' ? table : undefined,
        // 键名固定：给的是**数据键名**（meta.<table>.<id>），不写绝对路径一类不可移植的东西
        before: r.before || null,
        offset: r.after || null,
        changed: !!r.changed,
        note: !r.changed
          ? '盘上已经是这个样子 ⇒ 一个字节都没写（幂等）'
          : (r.after ? '已写盘并进入变更账（`.changes.jsonl` 的 changed 是 ["meta"] —— 偏移属于 meta，不是节点字段）'
            : '已回到自动布局（零偏移 = 删键；表空则连表键一起删），并进入变更账')
      };
      if (ctx.args.json) { ctx.outJson(payload); return; }
      const label = String((preNode && preNode.topic) || id) + '（' + id + '）';
      if (!r.changed) {
        ctx.out('偏移未变化：' + label + ' 仍是 ' + fmt(r.before) + '（' + table + '）—— 一个字节都没写（幂等）');
        return;
      }
      ctx.out('已移动：' + label + '  ' + fmt(r.before) + ' → ' + fmt(r.after)
        + '（' + (r.after ? '写入 meta.' + (r.table || table) : '删掉 meta.' + (r.table || table) + ' 里的这一条')
        + '；变更账记的是 "meta" —— 偏移属于 meta，不是节点字段）');
      if (!r.after) ctx.out('  （零偏移 = 无偏移 ⇒ 键已删除，不是写 `{x:0,y:0}`）');
    }
  }
};
