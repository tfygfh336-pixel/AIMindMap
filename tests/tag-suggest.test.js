/**
 * tests/tag-suggest.test.js —— 【F-011 第一步】`tag-suggest`（打标签时给历史建议）的判据
 *
 * 守的三件事：
 *   ① **候选池只来自历史**：词表（`docs/TAGS.md` §4）只标 `inVocab`，**不往池子里加词**；
 *   ② **命中是字面**：exact > prefix > substring > subsequence，子序列复用 `src/palette-rank.js`
 *      （与命令面板/`search` 同一个谓词）—— 不写第二套"像不像"；
 *   ③ **零命中是明确的零结果**：如实说"库里没有相近的历史标签"，不拿词表凑数。
 *
 * 分组：
 *   A 纯函数（命中四档 / 排序全序 / 排除已有 / 空草稿）
 *   B 端到端（真 CLI + 临时库：池子只有历史标签、证据两样、`--node` 排除、负例原文）
 *   C 登记口径（只读命令、MCP 工具在册且**不**挂 dry_run）
 */
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/* ---- 沙箱：模块顶层、早于 `cli/main.js` 的 require ---- */
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-tag-suggest-'));
process.env.AI_MINDMAP_PROJECTS_DIR = SANDBOX;

const { invokeSync } = require('../cli/main.js');
const core = require('../cli/core.js');
const tagSuggest = require('../src/tag-suggest.js');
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

/* ============================================================================
 * A 纯函数：命中与排序（不碰盘）
 * ========================================================================== */
describe('A 纯函数：命中四档 + 全序排序', () => {
  const pool = [
    { tag: '无线', nodes: 45, projects: 1, inProject: 45, lastAt: '2026-11-03T00:00:00Z', inVocab: false },
    { tag: '无线安全', nodes: 38, projects: 4, inProject: 19, lastAt: '2026-11-03T00:00:00Z', inVocab: true },
    { tag: '无线物理层', nodes: 32, projects: 3, inProject: 16, lastAt: '2026-11-01T00:00:00Z', inVocab: true },
    { tag: '物理内存分配', nodes: 40, projects: 4, inProject: 20, lastAt: '2026-10-19T00:00:00Z', inVocab: true },
    { tag: '安全', nodes: 40, projects: 1, inProject: 40, lastAt: '2026-11-05T00:00:00Z', inVocab: true }
  ];

  it('A1 四档都认得：exact / prefix / substring / subsequence —— 且档位优先级就是返回值里的顺序', () => {
    expect(tagSuggest.matchOf('无线', '无线').kind).toBe('exact');
    expect(tagSuggest.matchOf('无线', '无线安全').kind).toBe('prefix');
    expect(tagSuggest.matchOf('内存', '物理内存分配').kind).toBe('substring');
    /* 子序列：非连续也能命中（与命令面板同一个谓词） */
    expect(tagSuggest.matchOf('无安', '无线安全').kind).toBe('subsequence');
    expect(tagSuggest.matchOf('zzz绝不存在zzz', '无线安全')).toBe(null);
  });

  it('A2 排序 = 档位 → （子序列分数）→ 节点数降序 → 最近使用 → 标签名（**全序**，两跑逐字节相同）', () => {
    const r1 = tagSuggest.suggest({ draft: '无线', candidates: pool });
    const r2 = tagSuggest.suggest({ draft: '无线', candidates: pool.slice().reverse() });   // 打乱输入顺序
    expect(r1.matches.map((m) => m.tag)).toEqual(r2.matches.map((m) => m.tag));
    expect(r1.matches[0].tag).toBe('无线');                  // exact 永远第一
    expect(r1.matches[1].tag).toBe('无线安全');              // 同为 prefix，节点数 38 > 32
    expect(r1.matches[2].tag).toBe('无线物理层');
  });

  it('A3 `exclude` 命中的标签进 `excluded`（不混进建议）—— 界面据此说"这个已经有"', () => {
    const r = tagSuggest.suggest({ draft: '无线', candidates: pool, exclude: ['无线安全'] });
    expect(r.matches.map((m) => m.tag)).toEqual(['无线', '无线物理层']);
    expect(r.excluded.map((m) => m.tag)).toEqual(['无线安全']);
  });

  it('A4 空草稿 ⇒ 空结果（不把词表当建议倒给调用方）', () => {
    const r = tagSuggest.suggest({ draft: '   ', candidates: pool });
    expect(r.matches).toEqual([]);
    expect(r.considered).toBe(0);
  });
});

/* ============================================================================
 * B 端到端：真 CLI + 临时库
 * ========================================================================== */
describe('B 端到端：池子只来自历史 + 两样证据 + 负例原文', () => {
  /** 三个项目的小库：标签故意做成"有近义词、也有一个只出现在别处"的形状 */
  function seed() {
    fs.rmSync(path.join(SANDBOX, 'sg-a'), { recursive: true, force: true });
    fs.rmSync(path.join(SANDBOX, 'sg-b'), { recursive: true, force: true });
    expect(run(['init', 'sg-a', '--title', 'A']).code).toBe(0);
    expect(run(['init', 'sg-b', '--title', 'B']).code).toBe(0);
    /* add 不收 --tags（未知选项会被响亮拒绝）⇒ 标签走 edit --tags，与真实用法一致 */
    expect(run(['add', 'sg-a', 'root', '--id', 'a1', '--topic', '甲']).code).toBe(0);
    expect(run(['add', 'sg-a', 'root', '--id', 'a2', '--topic', '乙']).code).toBe(0);
    expect(run(['add', 'sg-b', 'root', '--id', 'b1', '--topic', '丙']).code).toBe(0);
    expect(run(['edit', 'sg-a', 'a1', '--tags', '无线,无线安全']).code).toBe(0);
    expect(run(['edit', 'sg-a', 'a2', '--tags', '无线安全']).code).toBe(0);
    expect(run(['edit', 'sg-b', 'b1', '--tags', '无线优化']).code).toBe(0);
  }
  seed();

  it('B1 建议带两样证据（节点数 + 最近使用），且跨项目计数正确', () => {
    const r = json(run(['tag-suggest', 'sg-a', '无线', '--json']));
    expect(r, '必须给合法 JSON').toBeTruthy();
    expect(r.ok).toBe(true);
    const byTag = new Map(r.suggestions.map((s) => [s.tag, s]));
    expect(byTag.get('无线安全').nodes).toBe(2);
    expect(byTag.get('无线安全').projects).toBe(1);        // 只出现在 sg-a
    expect(byTag.get('无线安全').inProject).toBe(2);
    expect(byTag.get('无线优化').projects).toBe(1);        // 只出现在 sg-b
    expect(byTag.get('无线优化').inProject).toBe(0);       // 本项目没有
    expect(byTag.get('无线').nodes).toBe(1);
    /* 证据字段必须真的存在（"没给理由的建议"等于没给） */
    r.suggestions.forEach((s) => {
      expect(typeof s.nodes).toBe('number');
      expect(s.lastAt === null || typeof s.lastAt === 'string').toBe(true);
    });
  });

  it('B2 `--node` 把该节点已有的标签排除，并单列', () => {
    const r = json(run(['tag-suggest', 'sg-a', '无线', '--node', 'a1', '--json']));
    expect(r.suggestions.map((s) => s.tag)).not.toContain('无线安全');   // a1 已有「无线安全」
    expect(r.excludedAlreadyOnNode).toContain('无线安全');
  });

  it('B3 负例：库里没有相近词 ⇒ **明确的零结果**（原文里说清"零命中"与扫了多少），不拿词表凑数', () => {
    const r = run(['tag-suggest', 'sg-a', 'zzz绝不相近zzz']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('库里没有相近的历史标签');
    expect(r.out).toContain('零命中');
    expect(r.out).toMatch(/扫了 \d+ 个项目 \/ \d+ 个节点/);
    /* 关键否定判据：不许退化成"把词表里的词倒出来" */
    expect(r.out).not.toMatch(/建议 \d+ 条/);
  });

  it('B4 池子**只来自历史**：词表里有、但库里没人用过的词不会出现在建议里', () => {
    const v = core.readTagVocabulary();
    if (!v.ok) return;                                     // 词表读不到 ⇒ 这条判据无从谈起（别假装通过）
    const used = new Set(['无线', '无线安全', '无线优化']);
    const vocabUnused = v.items.map((it) => it.tag).filter((t) => !used.has(t) && t.indexOf('无线') === 0);
    if (!vocabUnused.length) return;                       // 词表里恰好没有同前缀的词 ⇒ 这条没有判别力
    const r = json(run(['tag-suggest', 'sg-a', '无线', '--json', '--limit', '50']));
    const tags = r.suggestions.map((s) => s.tag);
    vocabUnused.forEach((t) => expect(tags, '词表里有但没用过的词不许进建议: ' + t).not.toContain(t));
    expect(r.vocabNotUsed, '顺带给出"词表里有多少没被用过"这个参考读数').toBeGreaterThan(0);
  });

  it('B5 空草稿 / 节点不存在 ⇒ 响亮拒绝', () => {
    const empty = run(['tag-suggest', 'sg-a', '']);
    expect(empty.code).not.toBe(0);
    expect(empty.out).toContain('草稿词为空');
    const noNode = run(['tag-suggest', 'sg-a', '无线', '--node', 'nope']);
    expect(noNode.code).not.toBe(0);
    expect(noNode.out).toContain('节点不存在');
  });
});

/* ============================================================================
 * C 登记口径
 * ========================================================================== */
describe('C 登记：只读命令 + MCP 工具', () => {
  it('C1 `tag-suggest` **不是**写命令（不进 WRITE_COMMANDS / DRY_RUN_COMMANDS）', () => {
    expect(core.WRITE_COMMANDS).not.toContain('tag-suggest');
    expect(core.DRY_RUN_COMMANDS).not.toContain('tag-suggest');
  });

  it('C2 MCP `suggest_tags` 在册、必填 project/draft、**不**挂 dry_run（它不写盘）', () => {
    const t = mcp.TOOLS.filter((x) => x.name === 'suggest_tags')[0];
    expect(t, '`suggest_tags` 必须在 TOOLS 里').toBeTruthy();
    expect(t.inputSchema.required).toEqual(['project', 'draft']);
    expect(t.inputSchema.properties.dry_run).toBeUndefined();
    expect(mcp.DRY_RUN_TOOL_CMD.suggest_tags).toBeUndefined();
  });
});
