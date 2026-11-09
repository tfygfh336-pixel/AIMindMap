/**
 * tests/tag-overbroad.test.js —— 【tmw4mnl8e】`tags --overbroad`（过泛标签**候选**清单）
 *
 * 守四件事：
 *   A **判据只有两条**：绝对量（用了 ≥ min 个节点）**或**相对量（占带标签节点 ≥ share）；
 *     每条候选带 `reasons`（凭什么入表），且 **null 的 `inVocab` 不许被折成 false**（"未核对"≠"不在词表"）。
 *   B **它只是候选**：输出字段叫 `candidates`、命令**不改任何数据**（跑前跑后 sha 不变）。
 *   C 端到端：`tags --overbroad` 的文本与 JSON 都能给出清单；`--min` 能改门槛。
 *   D 登记口径：`tags` 仍是只读命令（不在 WRITE/DRY_RUN 清单），`--overbroad` 是纯布尔。
 */
import { describe, it, expect, afterAll } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-tag-overbroad-'));
process.env.AI_MINDMAP_PROJECTS_DIR = SANDBOX;

const { invokeSync } = require('../cli/main.js');
const core = require('../cli/core.js');
const tagOverbroad = require('../src/tag-overbroad.js');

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
 * A 纯函数：两条门槛 + 理由 + null 语义
 * ========================================================================== */
describe('A 纯函数：判据只有两条', () => {
  const tags = [
    { tag: '大而空', nodes: 50, projects: [{ project: 'p1', nodes: 50 }], inVocab: false },
    { tag: '占比高', nodes: 3, projects: [{ project: 'p1', nodes: 3 }], inVocab: null },
    { tag: '小', nodes: 2, projects: [{ project: 'p1', nodes: 2 }], inVocab: true }
  ];

  it('A1 绝对量命中 / 相对量命中 / 都不命中 —— 三条各按各的走', () => {
    /* minShare 设 0.25：这样"占比高"(3/10=30%) 命中、"小"(2/10=20%) 落榜 —— 两条门槛各证一次 */
    const r = tagOverbroad.candidatesOf({ tags: tags, taggedNodes: 10, minNodes: 40, minShare: 0.25 });
    const byTag = new Map(r.candidates.map((c) => [c.tag, c]));
    expect(byTag.has('大而空')).toBe(true);            // nodes 50 ≥ 40
    expect(byTag.get('大而空').reasons.join()).toContain('用了 50 个节点');
    expect(byTag.has('占比高')).toBe(true);            // 3/10 = 30% ≥ 25%
    expect(byTag.get('占比高').reasons.join()).toContain('占带标签节点 30%');
    expect(byTag.has('小')).toBe(false);               // 2 个节点、2/10 = 20% < 25% ⇒ 两条都不中
  });

  it('A2 `inVocab: null` 原样保留（"未核对"不许变成"不在词表"）', () => {
    const r = tagOverbroad.candidatesOf({ tags: tags, taggedNodes: 10, minNodes: 1, minShare: 1 });
    const row = r.candidates.filter((c) => c.tag === '占比高')[0];
    expect(row.inVocab).toBe(null);
    const big = r.candidates.filter((c) => c.tag === '大而空')[0];
    expect(big.inVocab).toBe(false);
  });

  it('A3 排序是全序（节点数降序 → 标签码点），两跑相同', () => {
    const a = tagOverbroad.candidatesOf({ tags: tags, taggedNodes: 10, minNodes: 1, minShare: 1 });
    const b = tagOverbroad.candidatesOf({ tags: tags.slice().reverse(), taggedNodes: 10, minNodes: 1, minShare: 1 });
    expect(a.candidates.map((x) => x.tag)).toEqual(b.candidates.map((x) => x.tag));
    expect(a.candidates[0].tag).toBe('大而空');
  });

  it('A4 分母为 0 ⇒ 不除零、只按绝对量判', () => {
    const r = tagOverbroad.candidatesOf({ tags: [{ tag: 'x', nodes: 50, projects: [] }], taggedNodes: 0, minNodes: 40 });
    expect(r.candidates.length).toBe(1);
    expect(r.candidates[0].share).toBe(0);
  });
});

/* ============================================================================
 * B/C 端到端
 * ========================================================================== */
describe('B/C 端到端：清单能出、且不改数据', () => {
  const P = 'ob-a';
  function seed() {
    fs.rmSync(path.join(SANDBOX, P), { recursive: true, force: true });
    expect(run(['init', P, '--title', 'A']).code).toBe(0);
    /* 20 个节点打同一个标签 + 2 个打细标签 */
    for (let i = 1; i <= 20; i++) {
      expect(run(['add', P, 'root', '--id', 'n' + i, '--topic', '节点 ' + i]).code).toBe(0);
      expect(run(['edit', P, 'n' + i, '--tags', i <= 18 ? '过泛的' : '细的']).code).toBe(0);
    }
  }
  seed();

  it('B1 文本档给得出清单（含"凭什么入表"与"只是候选"的边界说明）', () => {
    const r = run(['tags', P, '--overbroad', '--min', '10']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('过泛标签**候选**');
    expect(r.out).toContain('过泛的：18 个节点');
    expect(r.out).toContain('凭什么入表');
    expect(r.out).toContain('这是**候选**，不是判决');
  });

  it('B2 JSON 里挂 `overbroad.candidates`，门槛可被 `--min` 改', () => {
    const hi = json(run(['tags', P, '--overbroad', '--min', '100', '--json']));
    expect(hi).toBeTruthy();
    expect(hi.overbroad).toBeTruthy();
    expect(hi.overbroad.minNodes).toBe(100);
    /* 绝对量抬到 100 ⇒ "用了够多节点"这条不成立；但**相对量**那条仍然命中（18/20 = 90% ≥ 15%）
     * ⇒ 清单里还有 1 条，理由里只剩"占比"那一条。这正是"两条门槛取或"的可读证据。 */
    expect(hi.overbroad.candidates.length).toBe(1);
    expect(hi.overbroad.candidates[0].reasons.join()).toContain('占带标签节点');
    expect(hi.overbroad.candidates[0].reasons.join()).not.toContain('用了');

    const lo = json(run(['tags', P, '--overbroad', '--min', '10', '--json']));
    expect(lo.overbroad.candidates.map((c) => c.tag)).toContain('过泛的');
    expect(lo.overbroad.candidates[0].nodes).toBe(18);
    expect(lo.overbroad.candidates[0].projects).toBe(1);
  });

  it('B3 **不改数据**：跑前跑后项目文件 sha256 相同', () => {
    const file = path.join(SANDBOX, P, P + '.json');
    const before = sha(file);
    expect(run(['tags', P, '--overbroad']).code).toBe(0);
    expect(run(['tags', P, '--overbroad', '--json']).code).toBe(0);
    expect(sha(file)).toBe(before);
  });

  it('C1 `--overbroad` 是纯布尔：带 `=` 一律拒绝', () => {
    const r = run(['tags', P, '--overbroad=1']);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('纯布尔');
  });

  it('C2 `--min` 非法值 ⇒ 响亮拒绝', () => {
    const r = run(['tags', P, '--overbroad', '--min', 'abc']);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('--min');
  });
});

describe('D 登记口径', () => {
  it('D1 `tags` 仍是只读命令（不在 WRITE_COMMANDS / DRY_RUN_COMMANDS）', () => {
    expect(core.WRITE_COMMANDS).not.toContain('tags');
    expect(core.DRY_RUN_COMMANDS).not.toContain('tags');
  });

  it('D2 `tags --help` 打得出 `--overbroad` 与 `--min`（选项声明是唯一处）', () => {
    const r = run(['tags', '--help']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('--overbroad');
    expect(r.out).toContain('--min');
  });
});
