/**
 * tests/mcp-edges.test.js —— 5 个新 MCP 工具（`edge_add` / `edge_rm` / `edge_list` / `recent` / `alias_list`）的判据
 *
 * ⚠️ 本文件是 **ESM**：主仓 vitest 读 CommonJS 里的 `require('vitest')` 会直接报
 *    "Vitest cannot be imported in a CommonJS module"（实测），所以这里用 `import`。
 *
 * 四组 + 一条环境相关：
 *  ① 在列 + 名字唯一
 *  ② schema 必填字段与 CLI 的 USAGE 对齐
 *  ③ 两条写命令挂 `dry_run`、映射到 CLI、且该 CLI 真认 `--dry-run`
 *  ④ 反向判别力：从内存副本里删掉一条 `TOOLS` 条目 ⇒ ① 必红（不是恒绿）
 *  ⑤ `edge_add --dry_run` **逐字节不写盘** + 对照（不带 `dry_run` 必须真写）
 *
 * ⑤ 曾经红过，根因两条（**都不是判据要放宽**，判据一个字没动，只修夹具与接线）：
 *   a) `edge-add` 只收**项目名**，不收绝对路径 —— 第一版夹具把 `path.join(tmp, 'x.json')` 当 project 传进去，
 *      CLI 直接 `error: 非法项目名: C:\…` ⇒ 拒绝当然不写盘 ⇒ "对照"那一半哈希不变（这就是当天那条红）。
 *      实测原文：`{"code":1,"stdout":"error: 非法项目名: C:\\Users\\…\\zz-probe.json\n"}`。
 *   b) `AI_MINDMAP_PROJECTS_DIR` 必须在 **require `cli/main.js` 之前**设好（它在模块加载时读一次）⇒
 *      否则命令去仓内 `projects/` 找项目：`{"code":1,"stdout":"error: 项目不存在: zz-mcp-edges\n"}`。
 *      所以下面在**模块顶层**（`describe` 之前）就把沙箱指好，并**当场自证重定向生效**
 *      （照 `tests/apply-assoc-ops.test.js` 的老办法）。
 *
 * 判据本体在 `tests/mcp-edges-lib.js`（本文件只做"跑一遍并断言"的壳），这样受限环境（本机 vitest 起不来）
 * 也能用 `node .review/20261110-入库体检/mcp-self-check.js` 拿到同一份结论，不抄第二遍。
 */
import { describe, it, expect, afterAll } from 'vitest';
import { SLOW } from './helpers/tristate.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import lib from './mcp-edges-lib.js';

const require = createRequire(import.meta.url);
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

/* ---- 沙箱：必须在任何 `cli/main.js` 被 require 之前设好（模块顶层，早于 `it` 执行）---- */
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-mcp-edges-'));
const PROJ = 'zz-mcp-edges';
process.env.AI_MINDMAP_PROJECTS_DIR = SANDBOX;
fs.mkdirSync(path.join(SANDBOX, PROJ), { recursive: true });
const PROJ_FILE = path.join(SANDBOX, PROJ, PROJ + '.json');
fs.writeFileSync(PROJ_FILE, JSON.stringify({
  meta: { name: PROJ, author: '', version: '0.0.0', formatVersion: 2 },
  format: 'node_tree',
  data: {
    id: 'root', topic: '根',
    children: [
      { id: 'a', topic: '甲', children: [] },
      { id: 'b', topic: '乙', children: [] }
    ]
  }
}, null, 2) + '\n', 'utf8');

/** `callTool` 的返回是 `{ ok, text }`（`runCli` 的出口形态，**不是** CLI 的 JSON 本身：
 *  `edge_add` 的派发没有追加 `--json`，所以 `text` 是人读的文案）。这里只取文本，判据用**文案关键句 + 哈希**两条独立证据。 */
function textOf(out) {
  if (out && typeof out === 'object') return String(out.text == null ? '' : out.text);
  return String(out == null ? '' : out);
}

describe('MCP 工具面 · 5 个新工具（边 / 回顾 / 别名）', () => {
  it('① 五个工具都在 TOOLS 里，且工具名唯一', () => {
    const names = lib.toolNames();
    ['edge_add', 'edge_rm', 'edge_list', 'recent', 'alias_list'].forEach((n) => expect(names).toContain(n));
    expect(new Set(names).size).toBe(names.length);        // 重名 = AI 侧无法区分
    expect(lib.checkPresence()).toEqual([]);
  });

  it('② schema 必填字段对得上（缺一个必填，AI 就调不动）', () => {
    expect(lib.checkSchemas()).toEqual([]);
    const t = lib.findTool('edge_add');
    const saved = t.inputSchema.required;
    t.inputSchema.required = [];
    try {
      expect(lib.checkSchemas().length).toBeGreaterThan(0);  // 反向：清空 required ⇒ 这条必须红
    } finally {
      t.inputSchema.required = saved;
    }
  });

  it('③ 两条写命令挂 dry_run，且 CLI 真的认 --dry-run', () => {
    expect(lib.checkDryRunWiring()).toEqual([]);
  });

  it('④ 反向判别力：删掉一条 TOOLS 条目 ⇒ ① 必红', () => {
    expect(lib.checkPresence()).toEqual([]);
    const got = lib.withToolRemoved('edge_list', () => lib.checkPresence());
    expect(got.join('\n')).toContain('edge_list');         // 点名缺的是哪一条
    expect(lib.checkPresence()).toEqual([]);               // 还原后回到干净（内存改动不外溢）
  });

  describe('⑤ edge_add --dry_run 不写盘（沙箱项目）', () => {
    it('沙箱重定向生效（否则"没写盘"可能只是因为找不到项目）', () => {
      const core = require('../cli/core.js');
      expect(path.resolve(core.PROJECTS_DIR)).toBe(path.resolve(SANDBOX));
      expect(fs.existsSync(PROJ_FILE)).toBe(true);
    });

    it('dry_run:true ⇒ 盘上逐字节不变；去掉 dry_run ⇒ 真的写了（对照）', SLOW, () => {
      const M = lib.mcp();
      // 顺序很重要：**先 dry-run**（此时项目里还没有这条边），再真写
      const before = sha(PROJ_FILE);
      const dry = M.callTool('edge_add', { project: PROJ, from: 'a', to: 'b', dry_run: true });
      expect(dry.ok).toBe(true);                           // 命令本身跑通了（不是被拒绝）
      // 文案证据：CLI 自己说"一个字节都没写" —— 与哈希证据相互独立，任一条单独成立都不够
      expect(textOf(dry)).toMatch(/dry-run 未写盘/);
      expect(sha(PROJ_FILE)).toBe(before);                 // 核心断言：一个字节都没变

      // 对照：不带 dry_run 必须真的改动（否则"不变"可能只是因为命令根本没跑 / 被拒绝）
      const real = M.callTool('edge_add', { project: PROJ, from: 'a', to: 'b' });
      expect(real.ok).toBe(true);
      expect(textOf(real)).toMatch(/已加边：a→b/);          // 真的加了这条边
      expect(textOf(real)).not.toMatch(/dry-run/);
      expect(sha(PROJ_FILE)).not.toBe(before);             // 盘上真的变了
    });
  });

  afterAll(() => {
    try { fs.rmSync(SANDBOX, { recursive: true, force: true }); } catch (e) { /* 收尾失败不影响判据 */ }
  });
});
