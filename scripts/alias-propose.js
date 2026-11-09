/* scripts/alias-propose.js —— 【别名生产流程化】从数据生成"别名候选表"（可重复执行、确定性）
 *
 * 用法：node scripts/alias-propose.js comnet [--top 25] [--json]
 *   需要 `AI_MINDMAP_PROJECTS_DIR` 指向项目根（与其它 CLI 同一约定）。
 *
 * 流程（三步，全部可复跑）：
 *   ① 概念来源：`contents <项目> --json` 的 `items[]`（每条带 name/count/nodes/tags）；
 *   ② 实测命中：对每个候选词跑 `search <项目> <词> --no-heat --json`（**只读**，不碰热度日志），记 hitCount；
 *   ③ 出表：每条给 `建议加/不加` + `依据` + `实测条数`。
 *
 * **确定性**：排序 = (count desc, name asc, key asc)；不含时间戳/绝对路径/随机量
 *   ⇒ 同一项目跑两次**逐字节相同**（判据：`.review/20261110-别名扩展/verify-propose.js`）。
 *
 * 建议规则（写死在这里，判据直接钉它）：
 *   · `不加`：中文分节名（`工具用法`/`参考文献`/`实现说明：`）、纯英文短词（≤2 字符或全大写字代码词）、
 *     名字里带 `(`/`)`/`.` 的代码符号、`count` 极高但只落在 1 个节点（= 某个文件里的重复词，不是概念）；
 *   · `加`：其余 —— 但 `ref` 里给出"该词在库内实测 N 条 + 落在 M 个节点"，人来最终决定。
 */
'use strict';

const path = require('path');
const core = require('../cli/core.js');
const { invokeSync } = require('../cli/main.js');

/** 中文分节名（这些不是"主题"，加进别名只会把一堆命令页拉进来） */
const SECTION_WORDS = ['工具用法', '参考文献', '实现说明：', '目录', '前言', '附录', '小结'];
/** 纯代码符号/英文短词 */
const CODEY = /^[A-Za-z0-9_.\-()\/]{1,12}$/;

function classify(item) {
  const name = String(item.name || '');
  const count = Number(item.count) || 0;
  const nodes = Number(item.nodes) || 0;
  if (!name) return { suggest: '不加', why: '空名字' };
  if (SECTION_WORDS.some((w) => name.indexOf(w) >= 0)) return { suggest: '不加', why: '中文分节名（不是主题；加了会把整节命令页拉进来）' };
  if (/[()]/.test(name) && CODEY.test(name)) return { suggest: '不加', why: '代码符号（函数/宏名），用户不会那样问' };
  if (CODEY.test(name) && name.length <= 4) return { suggest: '不加', why: '过短的英文符号（歧义大）' };
  if (count >= 50 && nodes <= 1) return { suggest: '不加', why: '高 count 但只落在 1 个节点 ⇒ 某个文件里的重复词，不是概念' };
  return { suggest: '加', why: '概念名，可能被用户用别的说法问到（最终由人决定）' };
}

module.exports = {
  /** 纯函数：给定 contents items + 实测条数表 ⇒ 候选行（排序固定 ⇒ 确定性） */
  propose(items, hitOf) {
    const rows = (items || []).map((it) => {
      const c = classify(it);
      const hits = (hitOf && hitOf.has(it.name)) ? hitOf.get(it.name) : null;
      return {
        term: String(it.name),
        count: Number(it.count) || 0,
        nodes: Number(it.nodes) || 0,
        hits: hits,
        suggest: c.suggest,
        why: c.why,
        ref: 'contents count=' + (Number(it.count) || 0) + ' · 落点 ' + (Number(it.nodes) || 0) + ' 个节点'
          + (hits === null ? ' · 实测未跑' : ' · 实测 ' + hits + ' 条')
      };
    });
    rows.sort((a, b) => (b.count - a.count) || (a.term < b.term ? -1 : a.term > b.term ? 1 : 0));
    return rows;
  },

  /** 命令行入口（`node scripts/alias-propose.js <项目> [--top N] [--json]`） */
  main(argv) {
    const args = Array.isArray(argv) ? argv.slice() : [];
    const project = args.filter((a) => a && a[0] !== '-')[0];
    if (!project) {
      console.error('用法: node scripts/alias-propose.js <项目> [--top 25] [--json]');
      process.exit(2);
    }
    const topIdx = args.indexOf('--top');
    const top = topIdx >= 0 ? Math.max(1, parseInt(args[topIdx + 1], 10) || 25) : 25;
    const asJson = args.indexOf('--json') >= 0;

    const c = invokeSync(['contents', project, '--json']);
    if (c.code !== 0) { console.error(String(c.stdout || c.stderr)); process.exit(1); }
    const items = (JSON.parse(String(c.stdout).trim()).items || []);

    /* 先按 count 取前 top*3 个概念去实测（够用且快），再取前 top 出行 */
    const seed = items.slice().sort((a, b) => (b.count - a.count) || (a.name < b.name ? -1 : 1)).slice(0, top * 3);
    const hitOf = new Map();
    seed.forEach((it) => {
      const r = invokeSync(['search', project, it.name, '--no-heat', '--json', '--limit', '1']);
      let n = null;
      try { n = JSON.parse(String(r.stdout).trim()).hitCount; } catch (e) { n = r.code === 0 ? 0 : -1; }
      hitOf.set(it.name, n);
    });

    const rows = module.exports.propose(seed, hitOf).slice(0, top);
    if (asJson) {
      /* 【文档引用出口】`total`/`suggestAdd`/`suggestSkip` 三个计数（`docs/BACKLOG.md` 的 F-033 要指过来），
       * 其余字段与顺序**一个字节都不变**（供文档稳定引用）。 */
      const counts = {
        total: rows.length,
        suggestAdd: rows.filter((r) => r.suggest === '加').length,
        suggestSkip: rows.filter((r) => r.suggest === '不加').length
      };
      process.stdout.write(JSON.stringify({ project: project, top: top, counts: counts, rows: rows }, null, 2) + '\n');
      return;
    }
    const out = [];
    out.push('别名候选表 · 项目 ' + project + ' · 前 ' + rows.length + ' 个概念（按 count 降序/同 count 按名字升序）');
    out.push('| # | 库内词 | count | 落点节点 | 实测条数 | 建议 | 依据 |');
    out.push('|---|---|---|---|---|---|---|');
    rows.forEach((r, i) => {
      out.push('| ' + (i + 1) + ' | `' + r.term + '` | ' + r.count + ' | ' + r.nodes + ' | '
        + (r.hits === null ? '—' : r.hits) + ' | ' + r.suggest + ' | ' + r.ref + ' · ' + r.why + ' |');
    });
    process.stdout.write(out.join('\n') + '\n');
  }
};

if (require.main === module) module.exports.main(process.argv.slice(2));
