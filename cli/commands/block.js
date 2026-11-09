/* ============================================================
 * cli/commands/block.js —— 【节点"块"的写入口】形状（`shape`）与内嵌块（`embed`）
 * ------------------------------------------------------------
 * 要修的问题（本文件存在的唯一理由）：`shape` 与 `embed` 这两个字段，
 * **界面早就能造**（右键「矩形/菱形/圆角」、「插入分层块…」、「插入 Mermaid 块…」），
 * 而 CLI 一条入口都没有 ⇒ AI 只能看着别人造出来的块，自己造不了。
 * 这不是"少一条命令"，是**同一份数据能力对人开放、对 AI 关闭**。
 *
 * 两条命令（与界面菜单一一对应，语义逐字相同）：
 *   · `shape-set <项目> <id> --shape rect|diamond|round`   —— 界面「形状」菜单
 *   · `embed-set <项目> <id> --kind svg|mermaid|layered …` —— 界面「插入/编辑 <某>块…」菜单
 *
 * ## 口径只有一处（本文件**不**重写业务规则）
 *   · **取值表**：`src/schema.js` 的 `SHAPE_VALUES` / `EMBED_KINDS` / `EMBED_ITEM_KINDS`
 *     —— 契约侧那一份，写盘闸门判的就是它。这里**现取**，不抄字面量：
 *     抄一份就是"命令放行的东西闸门拒收"或反过来（本工程最贵的一类漂移）。
 *   · **形状/块的校验**：`src/schema.js` 的 `validateNode`（经 `ctx.mutate` 的写盘前校验跑）
 *     ⇒ 这里**再不写第二套**：参数层只判"能不能构造出来"（kind 认不认识、正文给没给），
 *     结构对不对交给闸门，两边报错不会打架。
 *   · **缺省尺寸**：唯一源是渲染层 `renderer/embed-block.js` 的 `DEFAULT_W`/`DEFAULT_H`
 *     （导出为 `MM.EMBED_DEFAULT_SIZE`）。`cli/` **不许** require `renderer/`（S1 单向依赖：
 *     renderer → main/scripts → cli → src）⇒ 下面这份 `DEFAULT_SIZE` 是**被迫的副本**，
 *     由 `tests/block-commands.test.js` 读渲染层源文本**逐字比对**钉住（漂了就红，
 *     不是靠注释提醒"记得同步"）。
 *
 * ## 三条与界面完全一致的"少写一个字节"纪律
 *   ① `shape: 'rect'` = **删键**（契约：缺省 rect 且缺省不写键；界面的 `setNodeShape` 也是删键）
 *      —— 于是 `shape-set --shape rect` 既是"设成矩形"也是"清除形状"，只有一条路；
 *   ② `embed.collapsed` **只在 true 时写键**（`--collapsed false` = 删键，不写 `false`），
 *      理由同上：`false` 与"没有这个键"必须逐字节相同；
 *   ③ 结果与盘上**逐字节相同** ⇒ `SKIP_WRITE`：不写盘、不记变更日志
 *      （空写入会让别的会话在 `changes` 里看到"有人动过这里"的假信号 —— 与 `link` / `edge-add` 同一口径）。
 *
 * ## 写盘走哪条路
 *   `ctx.mutate` ⇒ 版本闸门 / 并发重放 / 写盘前校验（`src/schema.js`）/ 一次原子写 /
 *   `--dry-run` 中央短路 / `.changes.jsonl` 追加 —— **一条都不另写**。
 *   本文件因此同时登记在 `cli/core.js` 的 `WRITE_COMMANDS` 与 `DRY_RUN_COMMANDS` 里。
 * ============================================================ */
'use strict';

const fs = require('fs');
const schema = require('../../src/schema.js');
const tree = require('../../src/tree-utils.js');
const { SKIP_WRITE } = require('../core.js');

/* 内嵌块缺省显示尺寸（逻辑画布像素）—— **唯一源在渲染层**，这里是 S1 单向依赖下的被迫副本，
 * 由 `tests/block-commands.test.js` 读 `renderer/embed-block.js` 的 `DEFAULT_W` / `DEFAULT_H`
 * 逐字比对（漂了就红）。别在别处再抄一份。 */
const DEFAULT_SIZE = Object.freeze({ w: 320, h: 200 });

const USAGE_SHAPE = '用法: shape-set <项目> <id> --shape rect|diamond|round [--dry-run] [--json]';
const USAGE_EMBED = '用法: embed-set <项目> <id> --kind svg|mermaid|layered '
  + '(svg/mermaid 用 --src <文本> | --src-file <文件>；layered 用 --layers <JSON> | --layers-file <文件>) '
  + '[--w <数>] [--h <数>] [--collapsed true|false] | --clear [--dry-run] [--json]';

/** 布尔开关（`true` / `false` / 裸写 = true）；别的值**响亮拒绝**（照 `--expanded` 的先例：
 *  "非 false 即 true"会把 `--collapsed=乱写` 静默落成 true，那是最难查的一类假生效）。 */
function boolFromArgs(ctx, key) {
  const v = ctx.args[key];
  if (v === undefined) return undefined;
  if (v === true || v === 'true') return true;
  if (v === false || v === 'false') return false;
  ctx.error('--' + key + ' 只能是 true 或 false（收到 ' + JSON.stringify(v)
    + '）；要给值就用 `--' + key + '=false`，裸写 `--' + key + '` 等于 true');
  return undefined;
}

/**
 * 读一份文本参数（`--src-file` / `--layers-file`）。
 * 为什么要有文件形态：SVG 片段与 Mermaid 图源都是**多行文本**，在 shell 里拼 `--src "…
 * 换行 …"` 既容易写坏引号、又会踩各平台的转义差异（本工程吃过"pwsh 里拼长表达式"的亏）。
 * 文件读不出来/空文件 ⇒ **点名拒绝**（不许把空串写进去 —— 那会得到一个"看起来有块、
 * 其实一片空白"的节点，`src/schema.js` 的 `embed.src` 判据也会拒，但那时报文里没有文件名）。
 */
function readTextArg(ctx, fileKey, label) {
  const p = ctx.args[fileKey];
  if (p === undefined) return null;
  const file = String(p);
  if (!file.trim()) ctx.error('--' + fileKey.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()) + ' 内容为空');
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    ctx.error('--' + fileKey.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()) + ' 读不到文件 ' + file
      + '：' + ((e && e.message) || e));
  }
  const text = String(raw).replace(/^\uFEFF/, '');
  if (!text.trim()) ctx.error(label + ' 文件是空的：' + file + '（空正文会让块画成一片空白）');
  return text;
}

/** 深比较（只用于"这次的结果与盘上是否逐字节相同"这一档：数据是纯 JSON，键序由构造保证） */
function sameJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 节点的人话标签（回显用；标题可能很长，截断只影响回显，不影响数据） */
function labelOf(node, id) {
  const t = String((node && node.topic) || '').trim();
  return t ? t + '（' + id + '）' : id;
}

module.exports = {
  /* ==========================================================================
   * shape-set —— 节点形状（`node.shape`）
   * --------------------------------------------------------------------------
   * 与界面右键菜单「矩形（缺省）/ 菱形 / 圆角」**同一个语义、同一条数据**：
   *   `rect` ⇒ **删键**（缺省档）；`diamond` / `round` ⇒ 写字面量。
   * 幂等：盘上已经是目标形状 ⇒ 报"未变化"、一个字节都不写（不产生空变更）。
   * ======================================================================== */
  shapeSet(ctx) {
    const project = ctx.projectName;
    const id = ctx.args._ && ctx.args._[1] !== undefined ? String(ctx.args._[1]) : '';
    const shape = ctx.args.shape === undefined ? '' : String(ctx.args.shape);
    if (!project || !id) ctx.error(USAGE_SHAPE);
    if (!shape) {
      ctx.error('缺少 --shape（只认 ' + schema.SHAPE_VALUES.join(' / ') + '；取 rect 即清除形状 —— '
        + 'rect 是缺省且缺省不写键）');
    }
    /* 取值表**现取** `src/schema.js`（契约侧那一份）：这里点名的取值与写盘闸门认的取值
     * 必须是同一份，否则会出现"命令说改了、闸门把它拒了"或"闸门认、命令不收" */
    if (schema.SHAPE_VALUES.indexOf(shape) < 0) {
      ctx.error('--shape 只认 ' + schema.SHAPE_VALUES.join(' / ') + '（收到 ' + JSON.stringify(ctx.args.shape)
        + '）。界面把不认识的形状**静默归成 rect** ⇒ 写进去就等于"看不见地失效"，所以这里当场拒');
    }

    /* 先探一次（只读）：节点在不在、盘上是不是已经是这个形状。
     * 幂等命中 ⇒ **不进 mutate**（零盘面动作，连一条空变更都不产生 —— 与 `edge-add` 同一口径）。 */
    const pre = ctx.read().data;
    const preNode = tree.find(pre.data, id);
    if (!preNode) ctx.error('节点不存在: ' + id);
    const before = preNode.shape === undefined ? 'rect' : String(preNode.shape);
    if (before === shape) {
      reportShape({ changed: false, before: before, topic: preNode.topic, node: preNode });
      return;
    }

    let applied = null;
    ctx.mutate((data) => {
      const node = tree.find(data.data, id);
      if (!node) ctx.error('节点不存在: ' + id);
      /* 并发时（别路刚删了这个节点）重放会再找到一次 ⇒ 找不到就**响亮拒绝**，
       * 绝不"反正没节点、当无事发生"（那会让一次没生效的改动报成功）。 */
      const was = node.shape === undefined ? 'rect' : String(node.shape);
      if (was === shape) { applied = { changed: false, before: was, topic: node.topic, node: node }; return SKIP_WRITE; }
      if (shape === 'rect') delete node.shape;
      else node.shape = shape;
      applied = { changed: true, before: was, topic: node.topic, node: node };
      return data;
    });

    reportShape(applied || { changed: false, before: before, topic: preNode.topic, node: preNode });

    /** 回显（`--json` 与文本档读同一份读数） */
    function reportShape(r) {
      const word = (v) => (v === 'rect' ? '矩形（缺省）' : (v === 'diamond' ? '菱形' : '圆角'));
      const payload = {
        ok: true,
        command: 'shape-set',
        project: project,
        id: id,
        shape: shape,
        before: r.before,
        changed: !!r.changed,
        note: r.changed ? '已写盘并进入变更账（`.changes.jsonl` 多一条 node:' + id + '）'
          : '盘上已经是这个形状 ⇒ 一个字节都没写（幂等）'
      };
      if (ctx.args.json) { ctx.outJson(payload); return; }
      if (!r.changed) {
        ctx.out('形状未变化：' + labelOf(r.node, id) + ' 仍是 ' + word(r.before) + ' —— 一个字节都没写（幂等）');
        return;
      }
      ctx.out('已设形状：' + labelOf(r.node, id) + '  ' + word(r.before) + ' → ' + word(shape)
        + '（变更账里会多一条 node:' + id + '）');
      if (shape === 'rect') {
        ctx.out('  （rect 是缺省 ⇒ 键已删除，不是写 `shape:"rect"`；盘上与"从没设过形状"逐字节相同）');
      }
    }
  },

  /* ==========================================================================
   * embed-set —— 节点内嵌块（`node.embed`）
   * --------------------------------------------------------------------------
   * 三档 `kind`（`src/schema.js` 的 `EMBED_KINDS`；渲染层真能画的就是这三档）：
   *   · `svg`     —— 正文 `src` = SVG 片段（渲染前白名单消毒、不执行 JS）；
   *   · `mermaid` —— 正文 `src` = Mermaid 图源（渲染层异步画；失败在块里显示原因）；
   *   · `layered` —— 正文 `layers` = `[{title, items:[{label, kind?}]}]`。
   * 一个节点**只有一个块**：再设一次就是**替换**（与界面"插入（替换现有 X 块）"同一语义，
   * 回显会点名被替换掉的 kind，不静默覆盖）。
   * `--clear` ⇒ 删掉 `embed` 键（与界面"去掉内嵌块"同一个写入口语义）。
   * ======================================================================== */
  embedSet(ctx) {
    const project = ctx.projectName;
    const id = ctx.args._ && ctx.args._[1] !== undefined ? String(ctx.args._[1]) : '';
    if (!project || !id) ctx.error(USAGE_EMBED);
    const clear = ctx.args.clear === true || ctx.args.clear === 'true';
    const kind = ctx.args.kind === undefined ? '' : String(ctx.args.kind);

    /* ---- 1) 参数层：只判"能不能构造出来"，结构对不对交给写盘闸门（不写第二套规则）---- */
    if (!clear) {
      if (!kind) ctx.error('缺少 --kind（只认 ' + schema.EMBED_KINDS.join(' / ') + '）—— 或者用 --clear 去掉块');
      if (schema.EMBED_KINDS.indexOf(kind) < 0) {
        ctx.error('--kind 只认 ' + schema.EMBED_KINDS.join(' / ') + '（收到 ' + JSON.stringify(ctx.args.kind)
          + '）。`html` 这一档**故意不放行**：渲染层画不了它，写进盘上就是"界面永远渲染失败"的块');
      }
      if (kind === 'layered') {
        if (ctx.args.src !== undefined || ctx.args.srcFile !== undefined) {
          ctx.error('layered 块的正文是 --layers，不收 --src / --src-file'
            + '（两样都给会让人以为"src 也画进去了"）');
        }
        if (ctx.args.chart !== undefined || ctx.args.data !== undefined || ctx.args.title !== undefined) {
          ctx.error('layered 块不收 --chart / --data / --title（那是 chart 块的正文与标题）');
        }
        if (ctx.args.layers !== undefined && ctx.args.layersFile !== undefined) {
          ctx.error('--layers 与 --layers-file 不能同时使用（内联 JSON / 文件，二选一）');
        }
        if (ctx.args.layers === undefined && ctx.args.layersFile === undefined) {
          ctx.error('layered 块必须给 --layers <JSON> 或 --layers-file <文件>（空块 = 写进去一块空白）');
        }
      } else if (kind === 'sandbox') {
        /* 沙箱 HTML 块（2026-11-06）：正文就是 HTML 文本 ⇒ 走 `--src` / `--src-file`
         *（与 svg/mermaid 同一条输入通道）。体积上限与外部引用禁令由写盘闸门判
         *（`src/schema.js` 的 EMBED_SANDBOX_LIMIT + 同一套正则），这里不抄第二份。 */
        if (ctx.args.chart !== undefined || ctx.args.data !== undefined || ctx.args.layers !== undefined
          || ctx.args.layersFile !== undefined) {
          ctx.error('sandbox 块的正文是 HTML（--src / --src-file），不收 --chart / --data / --layers');
        }
        if (ctx.args.src === undefined && ctx.args.srcFile === undefined) {
          ctx.error('sandbox 块必须给 --src <HTML> 或 --src-file <文件>');
        }
      } else if (kind === 'ui') {
        /* 交互组件块（2026-11-06）：正文是**一个声明对象**，走 `--data` 这条 JSON 通道
         *（不新开 flag；与 chart 的对象形态同一条路）。结构合法性由写盘闸门判。 */
        if (ctx.args.src !== undefined || ctx.args.srcFile !== undefined
          || ctx.args.layers !== undefined || ctx.args.layersFile !== undefined || ctx.args.chart !== undefined) {
          ctx.error('ui 块的正文是 --data <JSON 对象>，不收 --src / --src-file / --layers / --chart');
        }
        if (ctx.args.data === undefined) {
          ctx.error('ui 块必须给 --data <JSON 对象>（如 \'{"ui":"tabs","items":[{"id":"a","label":"甲","body":"…"}]}\'）');
        }
      } else if (kind === 'chart') {
        /* 图表块的正文是 `--chart <类型>` + `--data <JSON 数组>`（不是 --src / --layers） */
        if (ctx.args.src !== undefined || ctx.args.srcFile !== undefined
          || ctx.args.layers !== undefined || ctx.args.layersFile !== undefined) {
          ctx.error('chart 块的正文是 --chart + --data，不收 --src / --src-file / --layers / --layers-file');
        }
        if (ctx.args.chart === undefined) {
          ctx.error('chart 块必须给 --chart <类型>（只认 ' + schema.EMBED_CHARTS.join(' / ') + '）');
        }
        if (ctx.args.data === undefined) {
          ctx.error('chart 块必须给 --data <JSON 数组>（bar/line/area/pie: [{label,value}]；scatter: [{x,y}]）');
        }
      } else {
        if (ctx.args.layers !== undefined || ctx.args.layersFile !== undefined) {
          ctx.error(kind + ' 块的正文是 --src，不收 --layers / --layers-file（那是 layered 的正文）');
        }
        if (ctx.args.chart !== undefined || ctx.args.data !== undefined || ctx.args.title !== undefined) {
          ctx.error(kind + ' 块不收 --chart / --data / --title（那是 chart 块的正文与标题）');
        }
        if (ctx.args.src !== undefined && ctx.args.srcFile !== undefined) {
          ctx.error('--src 与 --src-file 不能同时使用（内联文本 / 文件，二选一）');
        }
        if (ctx.args.src === undefined && ctx.args.srcFile === undefined) {
          ctx.error(kind + ' 块必须给 --src <文本> 或 --src-file <文件> —— 没有正文的块写进去就是一片空白');
        }
      }
    } else if (kind || ctx.args.src !== undefined || ctx.args.srcFile !== undefined
      || ctx.args.layers !== undefined || ctx.args.layersFile !== undefined
      || ctx.args.chart !== undefined || ctx.args.data !== undefined || ctx.args.title !== undefined
      /* `--w` / `--h` / `--collapsed` 与 `--clear` 同时给 = **静默忽略**（尺寸/收纳态没有块可挂）
       * ⇒ 一并响亮拒绝：本工程最忌"看起来生效、其实没生效" */
      || ctx.args.w !== undefined || ctx.args.h !== undefined || ctx.args.collapsed !== undefined) {
      ctx.error('--clear 与 --kind/--src/--src-file/--layers/--layers-file/--chart/--data/--title/--w/--h/--collapsed 不能同时用'
        + '（一个是"去掉块"，另一组是"建块"：混在一起时后者会被静默忽略，那正是最危险的那种假生效）');
    }

    const collapsed = boolFromArgs(ctx, 'collapsed');
    /* 尺寸：**在进 mutate 之前解析**（`ctx.intOption` 的拒绝要发生在"开始写"之前，
     * 而不是夹在一个会被重放第二次的改动函数里）。没给的维度留 `undefined`，由 `plan()` 兜。 */
    const wArg = ctx.args.w === undefined ? undefined : ctx.intOption('w', { min: 1 });
    const hArg = ctx.args.h === undefined ? undefined : ctx.intOption('h', { min: 1 });

    /* ---- 2) 把 kind 的正文取出来（内联 or 文件；文件读不到/空 ⇒ 点名拒绝）---- */
    let src = null;
    let layers = null;
    let chart = null;
    let data = null;
    let uiData = null;
    let title = null;
    if (!clear) {
      if (kind === 'layered') {
        if (ctx.args.layersFile !== undefined) {
          const text = readTextArg(ctx, 'layersFile', '--layers-file');
          try { layers = JSON.parse(text); } catch (e) {
            ctx.error('--layers-file 不是合法 JSON：' + ((e && e.message) || e) + '（文件 ' + ctx.args.layersFile + '）');
          }
        } else {
          const raw = ctx.args.layers;
          if (typeof raw !== 'string') {
            ctx.error('--layers 要给 JSON 文本（如 \'[{"title":"接入层","items":[{"label":"STA"}]}]\'），'
              + '收到 ' + JSON.stringify(raw) + '；长文本建议写文件用 --layers-file');
          }
          try { layers = JSON.parse(raw); } catch (e) {
            ctx.error('--layers 不是合法 JSON：' + ((e && e.message) || e));
          }
        }
        if (!Array.isArray(layers)) ctx.error('--layers 必须是**数组**（每项 {title, items}）');
      } else if (kind === 'ui') {
        /* 交互组件块（2026-11-06）：正文是**一个声明对象**（ui/items/min/max/value/title），
         * 走 `--data` 这一条（与 chart 同一条 JSON 通道，不新开 flag）。
         * 安全面在这里不重新实现：结构合法性由 `src/schema.js` 的写盘闸门判，
         * 画不画得出来由 `renderer/embed-ui.js` 判 —— 两边都不执行任何脚本。 */
        if (ctx.args.src !== undefined || ctx.args.srcFile !== undefined
          || ctx.args.layers !== undefined || ctx.args.layersFile !== undefined || ctx.args.chart !== undefined) {
          ctx.error('ui 块的正文是 --data <JSON 对象>，不收 --src / --src-file / --layers / --chart');
        }
        if (typeof ctx.args.data !== 'string') {
          ctx.error('ui 块必须给 --data <JSON 对象>（如 \'{"ui":"tabs","items":[{"id":"a","label":"甲","body":"…"}]}\'），收到 '
            + JSON.stringify(ctx.args.data));
        }
        try { uiData = JSON.parse(ctx.args.data); } catch (e) {
          ctx.error('--data 不是合法 JSON：' + ((e && e.message) || e));
        }
        if (!uiData || typeof uiData !== 'object' || Array.isArray(uiData)) {
          ctx.error('ui 块的 --data 必须是**对象**（不是数组）：收到 ' + JSON.stringify(uiData).slice(0, 80));
        }
        if (ctx.args.title !== undefined) {
          if (typeof ctx.args.title !== 'string') ctx.error('--title 要给文本（可选）');
          title = ctx.args.title;
        }
      } else if (kind === 'chart') {
        /* 解析图表正文：类型封闭表 + data 必须是数组（元素形状交给写盘闸门判） */
        if (typeof ctx.args.chart !== 'string' || schema.EMBED_CHARTS.indexOf(ctx.args.chart) < 0) {
          ctx.error('--chart 只认 ' + schema.EMBED_CHARTS.join(' / ') + '（收到 ' + JSON.stringify(ctx.args.chart) + '）');
        }
        chart = ctx.args.chart;
        if (typeof ctx.args.data !== 'string') {
          ctx.error('--data 要给 JSON 文本（如 \'[{"label":"1月","value":98}]\'），收到 ' + JSON.stringify(ctx.args.data));
        }
        try { data = JSON.parse(ctx.args.data); } catch (e) {
          ctx.error('--data 不是合法 JSON：' + ((e && e.message) || e));
        }
        /* 2026-11-06：radar / gauge / sankey 的正文**不是点数组**，而是一个形状对象
         *（radar: {axes,series} · gauge: {min,max,value} · sankey: {nodes,links}）。
         * 老的五种图仍然只收数组 —— 两边都收会让"这串 JSON 到底画什么"变成靠猜。 */
        const OBJ_CHARTS = ['radar', 'gauge', 'sankey', 'ui'];
        if (OBJ_CHARTS.indexOf(chart) >= 0) {
          if (!data || typeof data !== 'object' || Array.isArray(data)) {
            ctx.error('--chart ' + chart + ' 的 --data 要给**对象**（'
              + (chart === 'radar' ? '{"axes":["轴1","轴2"],"series":[{"name":"甲","values":[1,2]}]}'
                : chart === 'gauge' ? '{"min":0,"max":100,"value":70,"label":"完成率"}'
                : '{"nodes":[{"id":"a"},{"id":"b"}],"links":[{"source":"a","target":"b","value":3}]}')
              + '），收到 ' + JSON.stringify(data).slice(0, 80));
          }
        } else if (!Array.isArray(data)) {
          ctx.error('--data 必须是**数组**（每个元素一个数据点）；只有 radar/gauge/sankey 收对象');
        }
        if (ctx.args.title !== undefined) {
          if (typeof ctx.args.title !== 'string') ctx.error('--title 要给文本（图表标题）');
          title = ctx.args.title;
        }
      } else if (ctx.args.srcFile !== undefined) {
        src = readTextArg(ctx, 'srcFile', '--src-file');
      } else {
        const raw = ctx.args.src;
        if (typeof raw !== 'string') {
          ctx.error('--src 要给文本（收到 ' + JSON.stringify(raw) + '）；多行文本建议写文件用 --src-file');
        }
        if (!raw.trim()) ctx.error('--src 内容为空（空正文会让块画成一片空白）');
        src = raw;
      }
    }

    /* ---- 3) 先探一次（只读）：节点在不在 / 盘上现在是什么块（幂等与"替换了谁"都靠它）---- */
    const pre = ctx.read().data;
    const preNode = tree.find(pre.data, id);
    if (!preNode) ctx.error('节点不存在: ' + id);
    const preEmbed = (preNode.embed && typeof preNode.embed === 'object' && !Array.isArray(preNode.embed))
      ? preNode.embed : null;

    /** 目标 `embed`（`null` = 删除这个键）。**纯函数**：只看参数 + 盘上现有值 ⇒ dry-run 与真跑同一个结果。 */
    function plan(existing) {
      if (clear) return null;
      const prev = existing && typeof existing === 'object' && !Array.isArray(existing) ? existing : null;
      const next = { kind: kind };
      if (kind === 'layered') next.layers = layers;
      else if (kind === 'chart') {
        next.chart = chart;
        if (Array.isArray(data)) {
          next.data = data;
        } else {
          /* 形状对象：**逐个键平移到 embed 顶层**（契约就是顶层字段，渲染层与写盘闸门都按顶层读）。
           * 挡住会破坏身份/包围盒的键：kind/chart/w/h/collapsed 由本函数自己写。 */
          Object.keys(data).forEach((k) => {
            if (k === 'kind' || k === 'chart' || k === 'w' || k === 'h' || k === 'collapsed') return;
            next[k] = data[k];
          });
        }
        if (title !== null && title !== '') next.title = title;
      } else if (kind === 'ui') {
        /* 声明对象的键**平移到 embed 顶层**（契约就是顶层：ui / items / min / max / value / title）；
         * kind/w/h/collapsed 由本函数自己写，别让声明把它们改掉。 */
        Object.keys(uiData || {}).forEach((k) => {
          if (k === 'kind' || k === 'w' || k === 'h' || k === 'collapsed') return;
          next[k] = uiData[k];
        });
        if (title !== null && title !== '') next.title = title;
      } else if (kind === 'sandbox') next.html = String(src || '');
      else next.src = src;
      /* w/h：调用方给哪个用哪个，没给的**沿用盘上那一个**（改图源不该顺手把尺寸改回缺省），
       * 盘上也没有（或换了个 kind）才落回 DEFAULT_SIZE。 */
      const prevOk = prev && prev.w !== undefined && prev.h !== undefined;
      next.w = wArg === undefined ? (prevOk ? prev.w : DEFAULT_SIZE.w) : wArg;
      next.h = hArg === undefined ? (prevOk ? prev.h : DEFAULT_SIZE.h) : hArg;
      /* collapsed：**只在 true 时写键**（契约）。没给这个开关 ⇒ 沿用盘上的收纳态
       * （换正文不该把"收成一行摘要"这个人的选择悄悄抹掉）。 */
      const keepCollapsed = collapsed === undefined ? (prev && prev.collapsed === true) : collapsed;
      if (keepCollapsed === true) next.collapsed = true;
      return next;
    }

    /* ---- 4) 幂等：目标与盘上逐字节相同 ⇒ 不写盘（含"本来就没块 + --clear"）---- */
    if (sameJson(plan(preEmbed), preEmbed)) {
      reportEmbed({ changed: false, embed: preEmbed, topic: preNode.topic });
      return;
    }

    let applied = null;
    ctx.mutate((data) => {
      const node = tree.find(data.data, id);
      if (!node) ctx.error('节点不存在: ' + id);
      const cur = (node.embed && typeof node.embed === 'object' && !Array.isArray(node.embed)) ? node.embed : null;
      const next = plan(cur);
      if (sameJson(next, cur)) { applied = { changed: false, embed: cur, topic: node.topic }; return SKIP_WRITE; }
      if (next === null) delete node.embed;
      else node.embed = next;
      applied = { changed: true, embed: next, topic: node.topic, replaced: cur ? cur.kind : null };
      return data;
    });

    reportEmbed(applied || { changed: false, embed: preEmbed, topic: preNode.topic });

    /** 回显：`--json` 与文本档读同一份读数 */
    function reportEmbed(r) {
      const kindOf = (e) => (e && e.kind ? String(e.kind) : '');
      const payload = {
        ok: true,
        command: 'embed-set',
        project: project,
        id: id,
        changed: !!r.changed,
        cleared: clear,
        kind: clear ? null : kind,
        before: preEmbed ? kindOf(preEmbed) : null,
        embed: r.embed || null,
        note: r.changed ? ('已写盘并进入变更账（`.changes.jsonl` 多一条 node:' + id + '）'
          + (r.replaced && !clear && r.replaced !== kind ? '；替换掉了原来的 ' + r.replaced + ' 块' : ''))
          : '盘上已经是这个样子 ⇒ 一个字节都没写（幂等）'
      };
      if (ctx.args.json) { ctx.outJson(payload); return; }
      if (!r.changed) {
        ctx.out((clear ? '本来就没有内嵌块：' : '内嵌块未变化：') + labelOf({ topic: r.topic }, id)
          + ' —— 一个字节都没写（幂等）');
        return;
      }
      if (clear) {
        ctx.out('已去掉内嵌块：' + labelOf({ topic: r.topic }, id) + '（`embed` 键已删除；变更账里会多一条 node:'
          + id + '）');
        return;
      }
      const e = r.embed || {};
      ctx.out('已设内嵌块：' + labelOf({ topic: r.topic }, id) + '  ' + e.kind + '  ' + e.w + '×' + e.h
        + (e.collapsed === true ? '  收纳态（一行摘要）' : '')
        + (r.replaced && r.replaced !== kind ? '  ｜ 替换掉了原来的 ' + r.replaced + ' 块' : '')
        + '（变更账里会多一条 node:' + id + '）');
      if (e.kind === 'layered') {
        const n = Array.isArray(e.layers) ? e.layers.length : 0;
        const items = Array.isArray(e.layers) ? e.layers.reduce((s, l) => s + ((l && l.items) || []).length, 0) : 0;
        ctx.out('  分层块：' + n + ' 层 / ' + items + ' 条（上限由渲染层判：超了块里会显示渲染失败，不静默截断）');
      }
      if (e.kind === 'mermaid') {
        ctx.out('  盘上尺寸是**契约尺寸**；Mermaid 块渲染完成后渲染层会按实际图尺寸只改一次画布尺寸（不改数据）');
      }
      if (e.kind === 'chart') {
        /* 读数按图型说人话：点图说"多少个点"，三种新图说各自的规模（轴/系列/节点/连线） */
        let shape;
        if (Array.isArray(e.data)) shape = e.data.length + ' 个数据点';
        else if (e.chart === 'radar') shape = (e.axes || []).length + ' 条轴 / ' + (e.series || []).length + ' 组系列';
        else if (e.chart === 'gauge') shape = '量程 ' + e.min + '…' + e.max + '，值 ' + e.value;
        else if (e.chart === 'sankey') shape = (e.nodes || []).length + ' 个节点 / ' + (e.links || []).length + ' 条连线';
        else shape = '形状不明';
        ctx.out('  图表块：' + e.chart + ' / ' + shape
          + '（上限与坏数据由渲染层判：超了块里显示渲染失败，不静默截断）');
      }
    }
  }
};
