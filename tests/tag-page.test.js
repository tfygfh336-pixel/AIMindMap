/**
 * tests/tag-page.test.js —— 【F-010 后半】`tag-page`（标签自动汇总页）的判据
 *
 * 守的三件事（与任务书一一对应）：
 *   ① 给定标签能出一页，**四样齐**：项目名 / 节点标题 / 时间 / 来源（路径 + 节点 id）；
 *   ② **派生视图**：跑前跑后项目文件 sha256 相同；不改 tags、不新增节点、不落任何文件；
 *   ③ **数与 `tags` 对得上**：主清单只认节点级 tags ⇒ 同一标签，`tags` 报的节点数 == 这一页的 total；
 *      条目级 `items[].tags` 另算一栏，不混进主清单。
 *
 * 分组：A 纯函数（排序/统计/空标签）B 端到端（真 CLI + 临时库）C 登记口径（只读 + MCP）
 */
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/* ---- 沙箱：模块顶层、早于 cli/main.js ---- */
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-tag-page-'));
process.env.AI_MINDMAP_PROJECTS_DIR = SANDBOX;

const { invokeSync } = require('../cli/main.js');
const core = require('../cli/core.js');
const tagPage = require('../src/tag-page.js');
const mcp = require('../scripts/mcp-server.js');

if (path.resolve(core.PROJECTS_DIR) !== path.resolve(SANDBOX)) {
  throw new Error('项目根重定向未生效：PROJECTS_DIR=' + core.PROJECTS_DIR + ' 期望=' + SANDBOX);
}

afterAll(() => { try { fs.rmSync(SANDBOX, { recursive: true, force: true }); } catch (e) { /* 清理失败不影响结论 */ } });

function run(argv) {
  const r = invokeSync(argv);
  return { code: r.code, out: String(r.stdout || '') + String(r.stderr || '') };
}
const json = (r) => { try { return JSON.parse(r.out); } catch (e) { return null; } };
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

/* ============================================================================
 * A 纯函数
 * ========================================================================== */
describe('A 纯函数：排序 / 统计 / 空标签', () => {
  const rows = [
    { project: 'b', id: 'n3', topic: '丙', path: ['根', '主题B'], at: null, tags: ['t'] },
    { project: 'a', id: 'n2', topic: '乙', path: ['根', '主题A'], at: '2026-11-03T00:00:00Z', tags: ['t', 'u'] },
    { project: 'a', id: 'n1', topic: '甲', path: ['根', '主题A'], at: '2026-11-01T00:00:00Z', tags: ['t', 'v'] }
  ];

  it('A1 排序是**全序**：时间降序（无时间排最后）→ 项目名 → 节点 id；打乱输入顺序结果不变', () => {
    const a = tagPage.buildPage({ tag: 't', rows: rows, coTagsOf: (r) => r.tags.filter((x) => x !== 't') });
    const b = tagPage.buildPage({ tag: 't', rows: rows.slice().reverse(), coTagsOf: (r) => r.tags.filter((x) => x !== 't') });
    expect(a.rows.map((r) => r.id)).toEqual(['n2', 'n1', 'n3']);
    expect(b.rows.map((r) => r.id)).toEqual(['n2', 'n1', 'n3']);
  });

  it('A2 统计：项目分布 / 时间跨度（无日志的节点不进跨度）/ 父主题 / 同现标签', () => {
    const p = tagPage.buildPage({ tag: 't', rows: rows, coTagsOf: (r) => r.tags.filter((x) => x !== 't') });
    expect(p.total).toBe(3);
    expect(p.projectCount).toBe(2);
    expect(p.projects[0]).toEqual({ project: 'a', nodes: 2 });
    expect(p.span.firstAt).toBe('2026-11-01T00:00:00Z');
    expect(p.span.lastAt).toBe('2026-11-03T00:00:00Z');
    expect(p.span.dated).toBe(2);                      // n3 没有日志 ⇒ 不算进跨度
    expect(p.parents[0]).toEqual({ parent: '主题A', nodes: 2 });
    expect(p.coTags.map((c) => c.tag).sort()).toEqual(['u', 'v']);
  });

  it('A3 空标签 ⇒ 空页（total 0、不编时间、不编项目）', () => {
    const p = tagPage.buildPage({ tag: 'nope', rows: [], coTagsOf: () => [] });
    expect(p.total).toBe(0);
    expect(p.projects).toEqual([]);
    expect(p.span.firstAt).toBe(null);
    expect(p.span.lastAt).toBe(null);
  });
});

/* ============================================================================
 * B 端到端
 * ========================================================================== */
describe('B 端到端：四样齐 + 派生视图（零写盘）+ 与 tags 数对得上', () => {
  const PA = path.join(SANDBOX, 'tp-a');
  const PB = path.join(SANDBOX, 'tp-b');

  function seed() {
    fs.rmSync(PA, { recursive: true, force: true });
    fs.rmSync(PB, { recursive: true, force: true });
    expect(run(['init', 'tp-a', '--title', 'A']).code).toBe(0);
    expect(run(['init', 'tp-b', '--title', 'B']).code).toBe(0);
    expect(run(['add', 'tp-a', 'root', '--id', 't1', '--topic', '主题一']).code).toBe(0);
    expect(run(['add', 'tp-a', 't1', '--id', 'a1', '--topic', '甲笔记']).code).toBe(0);
    expect(run(['add', 'tp-a', 'root', '--id', 'a2', '--topic', '乙笔记']).code).toBe(0);
    expect(run(['add', 'tp-b', 'root', '--id', 'b1', '--topic', '丙笔记']).code).toBe(0);
    expect(run(['edit', 'tp-a', 'a1', '--tags', '共享,甲独有']).code).toBe(0);
    expect(run(['edit', 'tp-a', 'a2', '--tags', '共享']).code).toBe(0);
    expect(run(['edit', 'tp-b', 'b1', '--tags', '共享']).code).toBe(0);
  }
  seed();

  it('B1 一页里四样齐：项目名 / 节点标题 / 时间 / 来源（路径 + 节点 id）', () => {
    const r = json(run(['tag-page', '共享', '--json']));
    expect(r).toBeTruthy();
    expect(r.ok).toBe(true);
    expect(r.total).toBe(3);
    expect(r.projectCount).toBe(2);
    const row = r.rows.filter((x) => x.id === 'a1')[0];
    expect(row.project).toBe('tp-a');
    expect(row.topic).toBe('甲笔记');
    expect(row.path.join(' › ')).toBe('A › 主题一');            // 来源 = 路径
    expect('at' in row).toBe(true);                              // 时间字段必须在（可空，但不许缺）
    /* 文本档也要能一眼看出清单 */
    const t = run(['tag-page', '共享']);
    expect(t.code).toBe(0);
    expect(t.out).toContain('带这个标签的节点（3 / 3');
    expect(t.out).toMatch(/来源：.*（节点 a1）/);
  });

  it('B2 **数与 `tags` 对得上**：同一标签，`tags` 报的节点数 == 这一页的 total', () => {
    const tagsJson = json(run(['tags', '--json']));
    const page = json(run(['tag-page', '共享', '--json']));
    const fromTags = tagsJson.tags.filter((t) => t.tag === '共享')[0];
    expect(fromTags.nodes).toBe(page.total);
    expect(page.total).toBe(3);
  });

  it('B3 **派生视图**：跑前跑后项目文件 sha256 不变、不新增文件', () => {
    const files = [path.join(PA, 'tp-a.json'), path.join(PB, 'tp-b.json')];
    const before = files.map(sha);
    const listBefore = fs.readdirSync(PA).sort().join('|');
    expect(run(['tag-page', '共享']).code).toBe(0);
    expect(run(['tag-page', '共享', '--json']).code).toBe(0);
    expect(files.map(sha)).toEqual(before);
    expect(fs.readdirSync(PA).sort().join('|')).toBe(listBefore);   // 没多出任何文件
  });

  it('B4 库里没有这个标签 ⇒ 明确的零结果 + 相近词（用同一套字面谓词）', () => {
    const r = run(['tag-page', '共享xx']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('库里没有这个标签');
    expect(r.out).toContain('明确的零结果');
    expect(r.out).toContain('共享');       // 相近词把「共享」列出来了
  });

  it('B5 缺标签参数 ⇒ 响亮拒绝（拒绝里给用法）', () => {
    const r = run(['tag-page']);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('用法');
  });

  it('B6 关键词 ≠ 标签：给一个不是标签的词（如 `802.11`）⇒ 零结果 + 如实报"它在**标题**里出现几次"', () => {
    /* 夹具里造一个标题含 `802.11` 的节点（但**不加**这个标签） */
    expect(run(['add', 'tp-a', 'root', '--id', 'kw1', '--topic', '802.11 帧的结构']).code).toBe(0);
    const r = run(['tag-page', '802.11']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('库里没有这个标签');
    expect(r.out).toContain('在**节点标题**里出现');
    expect(r.out).toContain('802.11 帧的结构');            // 给它看一条实例
    /* 反例：那个词确实不是一个标签（`tags` 清单里没有它）—— 两处口径一致 */
    const tagsJson = json(run(['tags', '--json']));
    expect(tagsJson.tags.map((t) => t.tag)).not.toContain('802.11');
  });
});

/* ============================================================================
 * C 登记口径
 * ========================================================================== */
describe('C 登记：只读命令 + MCP 工具', () => {
  it('C1 不是写命令；MCP `tag_page` 在册、必填 tag、不挂 dry_run', () => {
    expect(core.WRITE_COMMANDS).not.toContain('tag-page');
    expect(core.DRY_RUN_COMMANDS).not.toContain('tag-page');
    const t = mcp.TOOLS.filter((x) => x.name === 'tag_page')[0];
    expect(t).toBeTruthy();
    expect(t.inputSchema.required).toEqual(['tag']);
    expect(t.inputSchema.properties.dry_run).toBeUndefined();
  });
});
