/**
 * tests/block-commands.test.js —— 块的两条写入口（`shape-set` / `embed-set`）的判据
 *
 * 守的那件事：`shape` 与 `embed` 这两个字段**界面早就能造**（右键菜单），CLI 一条入口都没有
 * ⇒ AI 只能看别人造的块、自己造不了。本文件钉住"补上的这条入口**与界面同一份语义**"，
 * 以及补上之后**没有把别的东西带歪**。
 *
 * 五组（每组对应一条会真的坏掉的地方）：
 *   A 常量同源：CLI 的缺省尺寸 == 渲染层 `renderer/embed-block.js` 的 `DEFAULT_W`/`DEFAULT_H`
 *     （`cli/` 不许 require `renderer/`（S1）⇒ 这份副本是**被迫**的，靠这条判据钉住；
 *      渲染层改了而 CLI 没改 ⇒ 这里必红，不是靠注释提醒"记得同步"）
 *   B 形状：`diamond` 写键、`rect` **删键**（不是写 `shape:"rect"`）、幂等不写盘、非法取值响亮拒绝
 *   C 内嵌块：三档 kind 都能造；`collapsed` **只在 true 时写键**；`--clear` 删键；替换时回显点名旧 kind
 *   D 写盘纪律：幂等 ⇒ `.changes.jsonl` **不多一条**；`--dry-run` 盘上逐字节零变化 + 报告清单
 *     == 真跑后日志那条 `changed`（同一个 `planWrite`）；结构非法由**写盘闸门**拒（不是命令自己判）
 *   E 读回：`get` / `read --json` 都能看到 `shape` / `embed`（写进去必须读得回来，否则改块只能盲写）
 *
 * 环境（与 tests/mcp-edges.test.js 同一套，踩过两个坑，这里照抄）：
 *   ① `AI_MINDMAP_PROJECTS_DIR` 必须在 **require `cli/main.js` 之前**设好（模块加载时读一次）；
 *   ② 写命令只收**项目名**，不收路径。
 */
import { describe, it, expect, afterAll } from 'vitest';
import { SLOW } from './helpers/tristate.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ---- 沙箱：模块顶层、早于任何 `cli/main.js` 的 require ---- */
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-block-cmd-'));
process.env.AI_MINDMAP_PROJECTS_DIR = SANDBOX;

const { invokeSync } = require('../cli/main.js');
const core = require('../cli/core.js');
const mcp = require('../scripts/mcp-server.js');

/* 重定向必须**当场**生效：否则夹具会建进真实 projects/。宁可在这里响亮地红。 */
if (path.resolve(core.PROJECTS_DIR) !== path.resolve(SANDBOX)) {
  throw new Error('项目根重定向未生效：PROJECTS_DIR=' + core.PROJECTS_DIR + ' 期望=' + SANDBOX
    + ' —— 本测试拒绝运行，以免写进真实 projects/');
}

const PROJ = 'zz-block-probe';
const projFile = path.join(SANDBOX, PROJ, PROJ + '.json');
const changeLog = path.join(SANDBOX, PROJ, '.changes.jsonl');

afterAll(() => {
  try { fs.rmSync(SANDBOX, { recursive: true, force: true }); } catch (e) { /* 清理失败不影响结论 */ }
});

/** 进程内跑一条命令（**不起子进程**：受限环境下管道 stdio 会 EPERM 假失败） */
function run(argv) {
  const r = invokeSync(argv);
  return { code: r.code, out: String(r.stdout || '') + String(r.stderr || '') };
}
/** 盘上项目 JSON 的原文（"一个字节都没写"这条要用它比） */
const rawProject = () => fs.readFileSync(projFile, 'utf8');
/** 变更日志条数（空写入/多余写入都靠它抓） */
function logLines() {
  if (!fs.existsSync(changeLog)) return 0;
  return fs.readFileSync(changeLog, 'utf8').split('\n').filter((l) => l.trim()).length;
}
/** 盘上某个节点的数据 */
function nodeData(id) {
  const data = JSON.parse(rawProject());
  const walk = (n) => {
    if (n.id === id) return n;
    for (const c of (n.children || [])) { const hit = walk(c); if (hit) return hit; }
    return null;
  };
  return walk(data.data);
}

/* 夹具：一个空项目 + 一个节点（每处用例自己重置到已知状态） */
function reset() {
  fs.rmSync(path.join(SANDBOX, PROJ), { recursive: true, force: true });
  expect(run(['init', PROJ, '--title', '块探针']).code).toBe(0);
  expect(run(['add', PROJ, 'root', '--id', 'n1', '--topic', '节点一']).code).toBe(0);
}
reset();

/* ============================================================================
 * A 常量同源：缺省尺寸的副本必须与渲染层那一份逐字一致
 * ========================================================================== */
describe('A 缺省尺寸同源（CLI 的副本 ⇄ 渲染层的唯一源）', () => {
  it('A1 `renderer/embed-block.js` 的 DEFAULT_W/DEFAULT_H == `embed-set` 缺省写进盘上的 w/h', () => {
    /* 读**渲染层源文本**（不是运行时）：`cli/` 不能 require `renderer/`（S1 单向依赖），
     * 所以只能这样钉 —— 这也是这条判据唯一诚实的做法。 */
    const src = fs.readFileSync(path.join(ROOT, 'renderer', 'embed-block.js'), 'utf8');
    const mw = /const\s+DEFAULT_W\s*=\s*(\d+)\s*;/.exec(src);
    const mh = /const\s+DEFAULT_H\s*=\s*(\d+)\s*;/.exec(src);
    expect(mw, '渲染层必须有 `const DEFAULT_W = <数>;`（缺省的唯一源）').toBeTruthy();
    expect(mh, '渲染层必须有 `const DEFAULT_H = <数>;`（缺省的唯一源）').toBeTruthy();

    reset();
    expect(run(['embed-set', PROJ, 'n1', '--kind', 'mermaid', '--src', 'flowchart LR\nA-->B']).code).toBe(0);
    const e = nodeData('n1').embed;
    expect(e.w, 'CLI 缺省宽必须等于渲染层 DEFAULT_W').toBe(Number(mw[1]));
    expect(e.h, 'CLI 缺省高必须等于渲染层 DEFAULT_H').toBe(Number(mh[1]));
  });
});

/* ============================================================================
 * B 形状
 * ========================================================================== */
describe('B `shape-set`：与界面同一个语义（rect = 删键）', () => {
  it('B1 `diamond` 写键；`rect` **删键**（不是写 `shape:"rect"`）', () => {
    reset();
    expect(run(['shape-set', PROJ, 'n1', '--shape', 'diamond']).code).toBe(0);
    expect(nodeData('n1').shape).toBe('diamond');

    expect(run(['shape-set', PROJ, 'n1', '--shape', 'rect']).code).toBe(0);
    /* 判据是**键在不在**，不是值等不等于 'rect'：契约与界面都要求"缺省不写键"
     * ⇒ 写一个 `shape:"rect"` 让每个节点都多一个字节，也是错的。 */
    expect(Object.prototype.hasOwnProperty.call(nodeData('n1'), 'shape')).toBe(false);

    /* round 也要能写（三档都验一遍，免得只通了 diamond） */
    expect(run(['shape-set', PROJ, 'n1', '--shape', 'round']).code).toBe(0);
    expect(nodeData('n1').shape).toBe('round');
  });

  it('B2 幂等：同一个形状再设一次 ⇒ 报「未变化」、盘上逐字节不变、变更日志不增条', () => {
    reset();
    expect(run(['shape-set', PROJ, 'n1', '--shape', 'diamond']).code).toBe(0);
    const before = rawProject();
    const n = logLines();
    const r = run(['shape-set', PROJ, 'n1', '--shape', 'diamond']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('未变化');
    expect(rawProject(), '幂等 ⇒ 一个字节都不写').toBe(before);
    expect(logLines(), '幂等 ⇒ 不产生空变更（那是"有人动过这里"的假信号）').toBe(n);
  });

  it('B3 非法取值**响亮拒绝**（exit 非 0）且一个字节都不写', () => {
    reset();
    const before = rawProject();
    const r = run(['shape-set', PROJ, 'n1', '--shape', 'star']);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('只认 rect / diamond / round / circle');   // 【tmwbq26ss】第 4 档圆
    expect(rawProject()).toBe(before);
    /* 节点不存在也要拒绝（不是"当无事发生"） */
    expect(run(['shape-set', PROJ, 'nope', '--shape', 'diamond']).code).not.toBe(0);
  });
});

/* ============================================================================
 * C 内嵌块
 * ========================================================================== */
describe('C `embed-set`：三档 kind + collapsed + clear（与界面同一份契约）', () => {
  it('C1 svg / mermaid：`src` + 缺省 w/h 写进去（`{kind,src,w,h}`，键序固定）', () => {
    reset();
    expect(run(['embed-set', PROJ, 'n1', '--kind', 'svg', '--src', '<svg xmlns="http://www.w3.org/2000/svg"/>']).code).toBe(0);
    let e = nodeData('n1').embed;
    expect(e).toEqual({ kind: 'svg', src: '<svg xmlns="http://www.w3.org/2000/svg"/>', w: 320, h: 200 });
    expect(Object.keys(e)).toEqual(['kind', 'src', 'w', 'h']);   // 键序也是契约（报告可逐字比对）

    /* 再设一次 mermaid ⇒ **替换**（一个节点只有一个块），回显要点名被替换的 kind */
    const r = run(['embed-set', PROJ, 'n1', '--kind', 'mermaid', '--src', 'flowchart LR\nA-->B']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('替换');
    expect(nodeData('n1').embed.kind).toBe('mermaid');
  });

  it('C2 layered：`layers` 结构原样写进去；超结构非法交给**写盘闸门**拒（命令不自己判第二套）', () => {
    reset();
    const layers = [{ title: '接入层', items: [{ label: 'STA' }, { label: 'AP', kind: 'pill' }] }, { title: '应用层', items: [{ label: '网关' }] }];
    expect(run(['embed-set', PROJ, 'n1', '--kind', 'layered', '--layers', JSON.stringify(layers), '--w', '480', '--h', '260']).code).toBe(0);
    const e = nodeData('n1').embed;
    expect(e.layers).toEqual(layers);
    expect([e.w, e.h]).toEqual([480, 260]);

    /* 空层名 ⇒ `src/schema.js` 的 `validateNode` 判红（写盘前校验）⇒ 整条命令失败、盘上不变 */
    const before = rawProject();
    const bad = run(['embed-set', PROJ, 'n1', '--kind', 'layered', '--layers', JSON.stringify([{ title: '' }])]);
    expect(bad.code).not.toBe(0);
    expect(bad.out).toContain('embed.layers[0].title');
    expect(rawProject()).toBe(before);
  });

  it('C3 `collapsed`：**只在 true 时写键**；`--collapsed false` = 删键（不写 false）', () => {
    reset();
    expect(run(['embed-set', PROJ, 'n1', '--kind', 'mermaid', '--src', 'graph LR;A-->B', '--collapsed']).code).toBe(0);
    expect(nodeData('n1').embed.collapsed).toBe(true);
    expect(run(['embed-set', PROJ, 'n1', '--kind', 'mermaid', '--src', 'graph LR;A-->B', '--collapsed', 'false']).code).toBe(0);
    expect(Object.prototype.hasOwnProperty.call(nodeData('n1').embed, 'collapsed')).toBe(false);
    /* 不给这个开关 ⇒ **沿用盘上现状**（换正文不该把"收成一行摘要"这个人的选择抹掉） */
    expect(run(['embed-set', PROJ, 'n1', '--kind', 'mermaid', '--src', 'graph LR;A-->B', '--collapsed']).code).toBe(0);
    expect(run(['embed-set', PROJ, 'n1', '--kind', 'mermaid', '--src', 'graph LR;A-->B;A-->C']).code).toBe(0);
    expect(nodeData('n1').embed.collapsed).toBe(true);
  });

  it('C4 尺寸与收纳态的**沿用**：只改 src 时 w/h 不被重置回缺省', () => {
    reset();
    expect(run(['embed-set', PROJ, 'n1', '--kind', 'mermaid', '--src', 'a', '--w', '700', '--h', '400']).code).toBe(0);
    expect(run(['embed-set', PROJ, 'n1', '--kind', 'mermaid', '--src', 'b']).code).toBe(0);
    expect([nodeData('n1').embed.w, nodeData('n1').embed.h]).toEqual([700, 400]);
  });

  it('C5 `--clear` 删键；本来就没有 ⇒ 幂等（不写盘）；与建块的参数混用 ⇒ 拒绝', () => {
    reset();
    expect(run(['embed-set', PROJ, 'n1', '--kind', 'svg', '--src', '<svg/>']).code).toBe(0);
    expect(run(['embed-set', PROJ, 'n1', '--clear']).code).toBe(0);
    expect(Object.prototype.hasOwnProperty.call(nodeData('n1'), 'embed')).toBe(false);

    const before = rawProject();
    const n = logLines();
    const again = run(['embed-set', PROJ, 'n1', '--clear']);
    expect(again.code).toBe(0);
    expect(again.out).toContain('本来就没有');
    expect(rawProject()).toBe(before);
    expect(logLines()).toBe(n);

    const mixed = run(['embed-set', PROJ, 'n1', '--clear', '--kind', 'svg', '--src', '<svg/>']);
    expect(mixed.code).not.toBe(0);
    expect(mixed.out).toContain('不能同时用');
  });

  it('C6 正文/组合错法逐条点名（空正文、layered 给 src、svg 给 layers、两种来源同时给）', () => {
    reset();
    expect(run(['embed-set', PROJ, 'n1', '--kind', 'svg']).code).not.toBe(0);
    expect(run(['embed-set', PROJ, 'n1', '--kind', 'svg', '--src', '   ']).code).not.toBe(0);
    expect(run(['embed-set', PROJ, 'n1', '--kind', 'layered', '--src', '<svg/>']).code).not.toBe(0);
    expect(run(['embed-set', PROJ, 'n1', '--kind', 'svg', '--layers', '[]']).code).not.toBe(0);
    /* html 是**故意**不放行的那一档：写进去就是"界面永远渲染失败"的块 */
    const html = run(['embed-set', PROJ, 'n1', '--kind', 'html', '--src', '<b>x</b>']);
    expect(html.code).not.toBe(0);
    expect(html.out).toContain('svg / mermaid / layered');
  });
});

/* ============================================================================
 * D 写盘纪律：dry-run / 幂等 / 变更账
 * ========================================================================== */
describe('D 写盘纪律（本工程对所有写命令的同一套硬口径）', () => {
  it('D1 `--dry-run`：盘上**逐字节零变化**，且报告清单 == 真跑后日志那条 `changed`', () => {
    reset();
    const before = rawProject();
    const nLog = logLines();
    const dry = run(['embed-set', PROJ, 'n1', '--kind', 'mermaid', '--src', 'flowchart LR\nA-->B', '--dry-run']);
    expect(dry.code).toBe(0);
    expect(dry.out).toContain('未写盘');
    expect(dry.out).toContain('node:n1');
    expect(rawProject(), 'dry-run 后项目文件必须零变化').toBe(before);
    expect(logLines(), 'dry-run 后变更日志必须不增条').toBe(nLog);

    const real = run(['embed-set', PROJ, 'n1', '--kind', 'mermaid', '--src', 'flowchart LR\nA-->B']);
    expect(real.code).toBe(0);
    const last = fs.readFileSync(changeLog, 'utf8').trim().split('\n').pop();
    const entry = JSON.parse(last);
    expect(entry.changed).toEqual(['node:n1']);   // 与 dry-run 报告里那份清单**逐字相同**（同一个 planWrite）
  });

  it('D2 `--dry-run` 也跑**写盘前校验**：结构非法时预览同样失败（"预览说能成、真跑被拒"是禁止的落差）', () => {
    reset();
    const dryBad = run(['embed-set', PROJ, 'n1', '--kind', 'layered', '--layers', '[{"title":""}]', '--dry-run']);
    expect(dryBad.code).not.toBe(0);
    expect(dryBad.out).toContain('embed.layers[0].title');
  });

  it('D3 两条命令都登记为**写命令**（`--idem` 认它们、`--dry-run` 认它们）', () => {
    ['shape-set', 'embed-set'].forEach((name) => {
      expect(core.WRITE_COMMANDS, name + ' 必须在 WRITE_COMMANDS 里（否则带 --idem 会被当成只读命令拒掉）').toContain(name);
      expect(core.DRY_RUN_COMMANDS, name + ' 必须在 DRY_RUN_COMMANDS 里（否则 --dry-run 会被拒）').toContain(name);
    });
    /* 端到端：真的带 `--idem` 跑一次（② 重复同一个键 ⇒ 命中幂等、不再执行） */
    reset();
    const key = 'block-probe-idem-1';
    const first = run(['shape-set', PROJ, 'n1', '--shape', 'diamond', '--idem', key]);
    expect(first.code).toBe(0);
    const second = run(['shape-set', PROJ, 'n1', '--shape', 'diamond', '--idem', key]);
    expect(second.code).toBe(0);
  });
});

/* ============================================================================
 * E 读回：写了必须读得回来（否则改一块只能盲写）
 * ========================================================================== */
describe('E 读回：`get` / `read --json` 都能看到 `shape` / `embed`', () => {
  it('E1 `get --json` 带 `shape` / `embed`；没有的节点**不产生噪音键**', () => {
    reset();
    let v = JSON.parse(run(['get', PROJ, 'n1', '--json']).out);
    expect(Object.prototype.hasOwnProperty.call(v, 'shape')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(v, 'embed')).toBe(false);

    expect(run(['shape-set', PROJ, 'n1', '--shape', 'diamond']).code).toBe(0);
    expect(run(['embed-set', PROJ, 'n1', '--kind', 'mermaid', '--src', 'graph LR;A-->B']).code).toBe(0);
    v = JSON.parse(run(['get', PROJ, 'n1', '--json']).out);
    expect(v.shape).toBe('diamond');
    expect(v.embed).toEqual({ kind: 'mermaid', src: 'graph LR;A-->B', w: 320, h: 200 });
  });

  it('E2 `read --json` 的节点行同样带出（`--skeleton` 最窄档才省）', () => {
    reset();
    expect(run(['shape-set', PROJ, 'n1', '--shape', 'round']).code).toBe(0);
    expect(run(['embed-set', PROJ, 'n1', '--kind', 'svg', '--src', '<svg/>']).code).toBe(0);
    const full = JSON.parse(run(['read', PROJ, '--json']).out);
    const row = full.nodes.filter((n) => n.id === 'n1')[0];
    expect(row.shape).toBe('round');
    expect(row.embed).toEqual({ kind: 'svg', src: '<svg/>', w: 320, h: 200 });

    const sk = JSON.parse(run(['read', PROJ, '--json', '--skeleton']).out);
    const skRow = sk.nodes.filter((n) => n.id === 'n1')[0];
    expect(Object.prototype.hasOwnProperty.call(skRow, 'shape'), 'skeleton 是最窄档 ⇒ 省掉').toBe(false);
    expect(Object.prototype.hasOwnProperty.call(skRow, 'embed'), 'skeleton 是最窄档 ⇒ 省掉').toBe(false);
  });
});

/* ============================================================================
 * F MCP 面：两条工具真的在、且真能转发（否则"AI 能造块"只对会开 shell 的 AI 成立）
 * ========================================================================== */
describe('F MCP 工具面（`set_shape` / `set_embed`）', () => {
  it('F1 两条工具在册、必填字段对、都挂了 `dry_run`', () => {
    const byName = (n) => mcp.TOOLS.filter((t) => t.name === n)[0];
    expect(byName('set_shape'), '`set_shape` 必须在 TOOLS 里').toBeTruthy();
    expect(byName('set_embed'), '`set_embed` 必须在 TOOLS 里').toBeTruthy();
    expect(byName('set_shape').inputSchema.required).toEqual(['project', 'id', 'shape']);
    expect(byName('set_embed').inputSchema.required).toEqual(['project', 'id']);
    /* `dry_run` 由 `DRY_RUN_TOOL_CMD` 那张表**注入**（它与转发出自同一张表 ⇒ 不会"schema 写了、转发漏了"） */
    expect(byName('set_shape').inputSchema.properties.dry_run).toBeTruthy();
    expect(byName('set_embed').inputSchema.properties.dry_run).toBeTruthy();
  });

  it('F2 真的转发：`set_embed` 建块 ⇒ 盘上真有那个块；`dry_run:true` ⇒ 一个字节都不写', SLOW, () => {
    reset();
    const dry = mcp.callTool('set_embed', { project: PROJ, id: 'n1', kind: 'mermaid', src: 'graph LR;A-->B', dry_run: true });
    expect(dry.ok, dry.text).toBe(true);
    expect(nodeData('n1').embed).toBeUndefined();

    const real = mcp.callTool('set_embed', { project: PROJ, id: 'n1', kind: 'mermaid', src: 'graph LR;A-->B' });
    expect(real.ok, real.text).toBe(true);
    expect(nodeData('n1').embed.kind).toBe('mermaid');

    const sh = mcp.callTool('set_shape', { project: PROJ, id: 'n1', shape: 'round' });
    expect(sh.ok, sh.text).toBe(true);
    expect(nodeData('n1').shape).toBe('round');
  });
});
