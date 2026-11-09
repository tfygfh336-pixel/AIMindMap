/**
 * tests/node-offset.test.js —— `node-offset`（树偏移的 CLI 写入口）的判据
 *
 * 守的那件事：节点被拖到哪里（`meta.themeOffsets` / `meta.nodeOffsets`）**只有界面能写**
 * ⇒ 侧栏 AI 说"把这个节点挪到右边"，此前没有任何命令能落这件事。本文件钉住"补上的这条入口
 * 与界面**同一份口径**"，以及补上之后没把别的东西带歪。
 *
 * 六组（每组对应一处真会坏的地方）：
 *   A **键域**：root 的直接子节点 ⇒ themeOffsets；更深的节点 ⇒ nodeOffsets（与 `schema.offsetTableOf` 同源）
 *   B **零偏移 = 无偏移**：`{0,0}` ⇒ 删键；表因此变空 ⇒ 连表键一起删（老项目逐字节不变）
 *   C **幂等**：同一目标再设一次 ⇒ 报「未变化」、盘上零变化、变更日志不增条
 *   D **dry-run**：盘上零变化，且报告清单 == 真跑后日志那条 `changed`（`["meta"]`）
 *   E **拒绝**：root / 缺参数 / 超限 / 非整数 / `--clear` 与 `--x` 同给
 *   F **MCP 面**：`set_node_offset` 在册、挂 dry_run、真能转发
 *
 * 环境（与 tests/block-commands.test.js 同一套，踩过两个坑）：
 *   ① `AI_MINDMAP_PROJECTS_DIR` 必须在 **require `cli/main.js` 之前**设好；
 *   ② 写命令只收**项目名**，不收路径。
 */
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/* ---- 沙箱：模块顶层、早于任何 `cli/main.js` 的 require ---- */
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-node-offset-'));
process.env.AI_MINDMAP_PROJECTS_DIR = SANDBOX;

const { invokeSync } = require('../cli/main.js');
const core = require('../cli/core.js');
const schema = require('../src/schema.js');
const mcp = require('../scripts/mcp-server.js');

if (path.resolve(core.PROJECTS_DIR) !== path.resolve(SANDBOX)) {
  throw new Error('项目根重定向未生效：PROJECTS_DIR=' + core.PROJECTS_DIR + ' 期望=' + SANDBOX);
}

const PROJ = 'zz-offset';
const projFile = path.join(SANDBOX, PROJ, PROJ + '.json');
const changeLog = path.join(SANDBOX, PROJ, '.changes.jsonl');

afterAll(() => { try { fs.rmSync(SANDBOX, { recursive: true, force: true }); } catch (e) { /* 清理失败不影响结论 */ } });

function run(argv) {
  const r = invokeSync(argv);
  return { code: r.code, out: String(r.stdout || '') + String(r.stderr || '') };
}
const rawProject = () => fs.readFileSync(projFile, 'utf8');
function logLines() {
  if (!fs.existsSync(changeLog)) return 0;
  return fs.readFileSync(changeLog, 'utf8').split('\n').filter((l) => l.trim()).length;
}
const metaOf = () => JSON.parse(rawProject()).meta;

/* 夹具：顶层主题 t1 + 它下面的 n1 + 更深的 n1a */
function reset() {
  fs.rmSync(path.join(SANDBOX, PROJ), { recursive: true, force: true });
  expect(run(['init', PROJ, '--title', '偏移探针']).code).toBe(0);
  expect(run(['add', PROJ, 'root', '--id', 't1', '--topic', '顶层主题']).code).toBe(0);
  expect(run(['add', PROJ, 't1', '--id', 'n1', '--topic', '子节点']).code).toBe(0);
  expect(run(['add', PROJ, 'n1', '--id', 'n1a', '--topic', '孙节点']).code).toBe(0);
}
reset();

/* ============================================================================
 * A 键域（两张表的分工与契约同源）
 * ========================================================================== */
describe('A 键域：顶层主题 ⇒ themeOffsets；更深的节点 ⇒ nodeOffsets', () => {
  it('A1 两条命令各落一张表，且与 `schema.offsetTableOf` 的判定一致', () => {
    reset();
    expect(run(['node-offset', PROJ, 't1', '--x', '120']).code).toBe(0);
    expect(run(['node-offset', PROJ, 'n1', '--x', '40', '--y=-30']).code).toBe(0);
    const m = metaOf();
    expect(m.themeOffsets).toEqual({ t1: { x: 120, y: 0 } });
    expect(m.nodeOffsets).toEqual({ n1: { x: 40, y: -30 } });
    /* 判据本体在 schema（一处实现）：命令写进哪张表必须与它同一答案 */
    const data = JSON.parse(rawProject());
    expect(schema.offsetTableOf(data.data, 't1')).toBe('themeOffsets');
    expect(schema.offsetTableOf(data.data, 'n1')).toBe('nodeOffsets');
    expect(schema.offsetTableOf(data.data, 'n1a')).toBe('nodeOffsets');
  });

  it('A2 只给一维 ⇒ 另一维沿用盘上现值（不必先读再写全）', () => {
    reset();
    expect(run(['node-offset', PROJ, 'n1', '--x', '40', '--y=-30']).code).toBe(0);
    expect(run(['node-offset', PROJ, 'n1', '--y', '10']).code).toBe(0);
    expect(metaOf().nodeOffsets.n1).toEqual({ x: 40, y: 10 });
  });
});

/* ============================================================================
 * B 零偏移 = 无偏移
 * ========================================================================== */
describe('B 零偏移 = 无偏移（与 serializeTree 同一口径：非空才写）', () => {
  it('B1 归零 ⇒ 删键；表因此变空 ⇒ 连表键一起删（项目里不残留 `{x:0,y:0}` 也不残留空表）', () => {
    reset();
    const pristine = rawProject();                        // 没动过偏移的项目原文
    expect(run(['node-offset', PROJ, 'n1', '--x', '5']).code).toBe(0);
    expect(metaOf().nodeOffsets).toEqual({ n1: { x: 5, y: 0 } });
    expect(run(['node-offset', PROJ, 'n1', '--x', '0']).code).toBe(0);
    const m = metaOf();
    expect(Object.prototype.hasOwnProperty.call(m, 'nodeOffsets'), '表空 ⇒ 键要删掉').toBe(false);
    expect(rawProject(), '回到"从没偏移过"的形态（与改动前的原文逐字节相同）').toBe(pristine);
  });

  it('B2 `--clear` 与"归零"是同一件事；本来就没有 ⇒ 幂等（不写盘、不记日志）', () => {
    reset();
    expect(run(['node-offset', PROJ, 't1', '--x', '9']).code).toBe(0);
    expect(run(['node-offset', PROJ, 't1', '--clear']).code).toBe(0);
    expect(Object.prototype.hasOwnProperty.call(metaOf(), 'themeOffsets')).toBe(false);

    const before = rawProject();
    const n = logLines();
    const r = run(['node-offset', PROJ, 't1', '--clear']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('未变化');
    expect(rawProject()).toBe(before);
    expect(logLines()).toBe(n);
  });
});

/* ============================================================================
 * C 幂等
 * ========================================================================== */
describe('C 幂等：同一目标再设一次 ⇒ 不写盘、不记空变更', () => {
  it('C1 报「未变化」且 sha 与日志条数都不变', () => {
    reset();
    expect(run(['node-offset', PROJ, 'n1', '--x', '40']).code).toBe(0);
    const before = rawProject();
    const n = logLines();
    const r = run(['node-offset', PROJ, 'n1', '--x', '40', '--y', '0']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('未变化');
    expect(rawProject()).toBe(before);
    expect(logLines()).toBe(n);
  });
});

/* ============================================================================
 * D dry-run
 * ========================================================================== */
describe('D `--dry-run`：零写盘，且报告清单 == 真跑后日志那条 changed', () => {
  it('D1 预览不写盘、报 1 个对象；真跑后日志的 changed 是 ["meta"]（偏移属 meta，不是节点字段）', () => {
    reset();
    const before = rawProject();
    const n = logLines();
    const dry = run(['node-offset', PROJ, 'n1', '--x', '77', '--dry-run']);
    expect(dry.code).toBe(0);
    expect(dry.out).toContain('未写盘');
    expect(dry.out).toContain('1 个对象');
    expect(rawProject()).toBe(before);
    expect(logLines()).toBe(n);

    expect(run(['node-offset', PROJ, 'n1', '--x', '77']).code).toBe(0);
    const entry = JSON.parse(fs.readFileSync(changeLog, 'utf8').trim().split('\n').pop());
    expect(entry.changed).toEqual(['meta']);
  });
});

/* ============================================================================
 * E 拒绝
 * ========================================================================== */
describe('E 拒绝：每条都点名原因（不静默、不半做）', () => {
  it('E1 root 没有偏移 / 缺参数 / 超限 / 非整数 / --clear 与 --x 同给', () => {
    reset();
    const pristine = rawProject();
    const cases = [
      [['node-offset', PROJ, 'root', '--x', '10'], 'root 没有偏移'],
      [['node-offset', PROJ, 'n1'], '缺少 --x / --y'],
      [['node-offset', PROJ, 'n1', '--x', String(schema.OFFSET_LIMIT + 1)], '超出允许范围'],
      [['node-offset', PROJ, 'n1', '--x', '1.5'], '必须是整数'],
      [['node-offset', PROJ, 'n1', '--clear', '--x', '10'], '不能同时用']
    ];
    cases.forEach(([argv, needle]) => {
      const r = run(argv);
      expect(r.code, argv.join(' ') + ' 应当被拒').not.toBe(0);
      expect(r.out, argv.join(' ') + ' 的报文').toContain(needle);
    });
    expect(rawProject(), '全部被拒 ⇒ 一个字节都没写').toBe(pristine);
  });

  it('E2 节点不存在 ⇒ 点名拒绝（不是"当无事发生"）', () => {
    reset();
    const r = run(['node-offset', PROJ, 'nope', '--x', '10']);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('节点不存在');
  });
});

/* ============================================================================
 * F MCP 面
 * ========================================================================== */
describe('F MCP：`set_node_offset` 在册、挂 dry_run、真能转发', () => {
  it('F1 工具在册、必填 project/id、挂了 dry_run', () => {
    const t = mcp.TOOLS.filter((x) => x.name === 'set_node_offset')[0];
    expect(t, '`set_node_offset` 必须在 TOOLS 里').toBeTruthy();
    expect(t.inputSchema.required).toEqual(['project', 'id']);
    expect(t.inputSchema.properties.dry_run).toBeTruthy();
    expect(mcp.DRY_RUN_TOOL_CMD.set_node_offset).toBe('node-offset');
  });

  it('F2 真转发：负数走等号形态也能落盘；`dry_run:true` 一个字节都不写', () => {
    reset();
    const dry = mcp.callTool('set_node_offset', { project: PROJ, id: 'n1', x: -40, y: 25, dry_run: true });
    expect(dry.ok, dry.text).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(metaOf(), 'nodeOffsets')).toBe(false);

    const real = mcp.callTool('set_node_offset', { project: PROJ, id: 'n1', x: -40, y: 25 });
    expect(real.ok, real.text).toBe(true);
    expect(metaOf().nodeOffsets.n1).toEqual({ x: -40, y: 25 });

    const cleared = mcp.callTool('set_node_offset', { project: PROJ, id: 'n1', clear: true });
    expect(cleared.ok, cleared.text).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(metaOf(), 'nodeOffsets')).toBe(false);
  });
});

/* ============================================================================
 * G 登记口径
 * ========================================================================== */
describe('G 登记：写命令 + dry-run 两份清单都要有它', () => {
  it('G1 不在清单里 ⇒ 带 --idem 会被当成只读、带 --dry-run 会被当成"不写盘"', () => {
    expect(core.WRITE_COMMANDS).toContain('node-offset');
    expect(core.DRY_RUN_COMMANDS).toContain('node-offset');
  });
});
