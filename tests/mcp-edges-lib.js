/**
 * tests/mcp-edges-lib.js —— 「5 个新 MCP 工具」的**纯逻辑判据**（单测与自检共用同一份，不抄两遍）
 *
 * 为什么单独一个文件而不是塞进 `.test.js`：本机能跑的环境**跑不了 vitest**（`vite` 要 `exec` 抓输出 ⇒
 * `spawnSync … EPERM`，台账 `T-059` ①），所以判据本体必须能被 `node` 直接 require 后调用；
 * `.test.js` 只做"把它跑一遍并断言"的壳。两份实现会漂 —— 所以判据只写在这里。
 *
 * 判据四组：
 *  ① 在列：5 个工具都在 `TOOLS` 里，**名字唯一**；
 *  ② schema：`required` 与 `cli/commands/edges.js` 的 USAGE 对齐（缺一个必填字段 = AI 调不动）；
 *  ③ dry_run 接线：两条写命令都映射到 CLI 且该 CLI 真的认 `--dry-run`（`DRY_RUN_COMMANDS`）——
 *     这条是"不写盘"的**机械前提**，能进程内跑；真正的"少一个字节都没写"由 `.test.js` 在能 spawn 的环境跑；
 *  ④ 反向判别力：从内存副本里删掉一条 `TOOLS` 条目 ⇒ ① 必须红（证明这套判据不是恒绿）。
 */
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

/** 期望：工具名 ⇒ 必填字段（照 `cli/commands/edges.js` 的 `USAGE_*` 与各命令真正需要的参数）。
 *  `edge_rm` 只需要 `project`（另两种定位方式是"或"关系，不能都设成必填）。 */
const EXPECT = {
  edge_add: ['project', 'from', 'to'],
  edge_rm: ['project'],
  edge_list: ['project'],
  recent: ['project', 'since'],
  alias_list: []
};

/** 写类 ⟹ 必须挂 `dry_run` 且 CLI 认 `--dry-run` 的两条 */
const WRITE_TOOLS = { edge_add: 'edge-add', edge_rm: 'edge-rm' };

function mcp() {
  return require(path.join(ROOT, 'scripts', 'mcp-server.js'));
}

function toolNames() {
  return mcp().TOOLS.map((t) => t.name);
}

function findTool(name) {
  return mcp().TOOLS.find((t) => t.name === name) || null;
}

/** ① 在列 + 唯一 */
function checkPresence() {
  const problems = [];
  const names = toolNames();
  Object.keys(EXPECT).forEach((n) => {
    if (names.indexOf(n) < 0) problems.push('缺少工具 `' + n + '`');
  });
  const dup = names.filter((n, i) => names.indexOf(n) !== i);
  if (dup.length) problems.push('工具名重复：' + dup.join('、'));
  return problems;
}

/** ② schema 必填字段 */
function checkSchemas() {
  const problems = [];
  Object.keys(EXPECT).forEach((name) => {
    const t = findTool(name);
    if (!t) return;                                        // ① 已经报过，不重复报
    const req = (t.inputSchema && t.inputSchema.required) || [];
    EXPECT[name].forEach((f) => {
      if (req.indexOf(f) < 0) problems.push('`' + name + '` 的 required 里缺 `' + f + '`（现在：' + JSON.stringify(req) + '）');
    });
    const props = (t.inputSchema && t.inputSchema.properties) || {};
    if (req.length && !Object.keys(props).length) problems.push('`' + name + '` 有 required 却没有 properties');
  });
  return problems;
}

/** ③ dry_run 接线（机械前提：schema 挂了 dry_run ⇒ 工具映射到 CLI ⇒ CLI 认 --dry-run） */
function checkDryRunWiring() {
  const problems = [];
  const M = mcp();
  const core = require(path.join(ROOT, 'cli', 'core.js'));
  const dry = core.DRY_RUN_COMMANDS || [];
  Object.keys(WRITE_TOOLS).forEach((tool) => {
    const t = findTool(tool);
    if (!t) return;
    const props = (t.inputSchema && t.inputSchema.properties) || {};
    if (!props.dry_run) problems.push('`' + tool + '` 没挂 `dry_run` 参数（写类工具必须有）');
    const cmd = (M.DRY_RUN_TOOL_CMD || {})[tool];
    if (cmd !== WRITE_TOOLS[tool]) {
      problems.push('`' + tool + '` 在 DRY_RUN_TOOL_CMD 里应映射到 `' + WRITE_TOOLS[tool] + '`，实际：' + JSON.stringify(cmd));
      return;
    }
    if (dry.indexOf(cmd) < 0) problems.push('CLI `' + cmd + '` 不在 `DRY_RUN_COMMANDS` 里 ⇒ `--dry-run` 会被当成未知参数');
  });
  return problems;
}

/** ④ 反向判别力：删掉一条 ⇒ ① 必红。**只改内存**（`TOOLS` 是数组，splice 后由 finally 还原）。 */
function withToolRemoved(name, fn) {
  const TOOLS = mcp().TOOLS;
  const i = TOOLS.findIndex((t) => t.name === name);
  if (i < 0) throw new Error('TOOLS 里没有 `' + name + '`，这条反向用例测不了');
  const saved = TOOLS[i];
  TOOLS.splice(i, 1);
  try {
    return fn();
  } finally {
    TOOLS.splice(i, 0, saved);
  }
}

/** 汇总：返回 `{ problems, groups }`，`groups` 里是逐组的读数（给人看的一行一条） */
function runAll() {
  const groups = [
    ['① 在列 / 唯一', checkPresence()],
    ['② schema 必填字段', checkSchemas()],
    ['③ dry_run 接线', checkDryRunWiring()]
  ];
  const problems = groups.reduce((acc, g) => acc.concat(g[1]), []);
  return { problems, groups };
}

module.exports = {
  ROOT, EXPECT, WRITE_TOOLS, mcp, toolNames, findTool,
  checkPresence, checkSchemas, checkDryRunWiring, withToolRemoved, runAll
};
