/**
 * tests/link-why.test.js —— 【tmw4la2zp】`link-why`（链接"为什么"的覆盖度 + 实验基线）
 *
 * 守三件事：
 *   ① 计数口径：覆盖率 / 缺理由 / 短到像标签 / "为什么型"占比（**粗判据，只报数不判好坏**）；
 *   ② 端到端：真库跑得出读数（当前 1091 条链接 100% 带 caption），且**不写盘**；
 *   ③ 只读登记：不进 WRITE_COMMANDS / DRY_RUN_COMMANDS，MCP `link_why` 不挂 dry_run。
 */
import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/* 沙箱：模块顶层、早于 cli/main.js */
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-link-why-'));
process.env.AI_MINDMAP_PROJECTS_DIR = SANDBOX;

const { invokeSync } = require('../cli/main.js');
const core = require('../cli/core.js');
const linkWhy = require('../src/link-why.js');
const mcp = require('../scripts/mcp-server.js');

if (path.resolve(core.PROJECTS_DIR) !== path.resolve(SANDBOX)) {
  throw new Error('项目根重定向未生效：PROJECTS_DIR=' + core.PROJECTS_DIR + ' 期望=' + SANDBOX);
}

function run(argv) {
  const r = invokeSync(argv);
  return { code: r.code, out: String(r.stdout || '') + String(r.stderr || '') };
}
const json = (r) => { try { return JSON.parse(r.out); } catch (e) { return null; } };

describe('A 纯函数：口径', () => {
  it('A1 覆盖率 / 缺理由 / 短到像标签 / 为什么型，各按各的定义算', () => {
    const s = linkWhy.summarize({
      links: ['对照：两套方案是同一问题的两条路', '', '补充：零拷贝', '因为 WEP 有缺陷所以重做'],
      assoc: ['为什么把三者放一起：同一条链路', '']
    });
    expect(s.links.total).toBe(4);
    expect(s.links.captioned).toBe(3);
    expect(s.links.missing).toBe(1);
    expect(s.links.coveragePct).toBe(75);
    expect(s.links.whyLike).toBe(2);               // "对照：" 与 "因为…所以…" 各一条
    expect(s.links.tooShort).toBe(1);              // "补充：零拷贝" 6 字 < 8
    expect(s.assoc.total).toBe(2);
    expect(s.assoc.noted).toBe(1);
    expect(s.needsAttention).toBe(1 + 1);          // 缺理由 1 + 太短 1
  });

  it('A2 空样本 ⇒ 百分比是 null（不除零、也不假装 0%）', () => {
    const s = linkWhy.summarize({ links: [], assoc: [] });
    expect(s.links.coveragePct).toBe(null);
    expect(s.links.whyPct).toBe(null);
    expect(s.assoc.coveragePct).toBe(null);
  });

  it('A3 `isWhyLike` 是**粗判据**：认解释词，也认"对照"这类简短有力的写法', () => {
    expect(linkWhy.isWhyLike('对照：Mesh 组网与无线回程')).toBe(true);
    expect(linkWhy.isWhyLike('前提：先有 WEP 的缺陷')).toBe(true);
    expect(linkWhy.isWhyLike('补充：零拷贝')).toBe(false);
  });
});

describe('B 端到端：真读盘 + 零写盘', () => {
  const PA = 'lw-a';
  const PB = 'lw-b';
  function seed() {
    fs.rmSync(path.join(SANDBOX, PA), { recursive: true, force: true });
    fs.rmSync(path.join(SANDBOX, PB), { recursive: true, force: true });
    expect(run(['init', PA, '--title', 'A']).code).toBe(0);
    expect(run(['init', PB, '--title', 'B']).code).toBe(0);
    expect(run(['add', PA, 'root', '--id', 'a1', '--topic', '甲']).code).toBe(0);
    expect(run(['add', PB, 'root', '--id', 'b1', '--topic', '乙']).code).toBe(0);
    /* 一条**带理由**的、一条**只有标签**的 —— 覆盖率与"为什么型"都该各算各的 */
    expect(run(['link', PA, 'a1', '--to', PB, '--id', 'b1', '--caption', '对照：乙是同一问题的另一条路']).code).toBe(0);
    expect(run(['link', PB, 'b1', '--to', PA, '--id', 'a1', '--caption', '补充']).code).toBe(0);
  }
  seed();

  it('B1 读得出覆盖率与"为什么型"占比，且跑前跑后 sha 不变（只读）', () => {
    const file = path.join(SANDBOX, PA, PA + '.json');
    const sha = () => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    const before = sha();
    const r = json(run(['link-why', '--json']));
    expect(r, '必须给合法 JSON').toBeTruthy();
    expect(r.ok).toBe(true);
    expect(r.total.links.total).toBe(2);
    expect(r.total.links.captioned).toBe(2);
    expect(r.total.links.coveragePct).toBe(100);
    expect(r.total.links.whyLike).toBe(1);           // 只有"对照：…"那条
    expect(r.total.links.whyPct).toBe(50);
    expect(r.total.links.tooShort).toBe(1);          // "补充" 2 字
    expect(r.baseline.capturedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    /* 口径必须跟着数一起给：同样的命令点不点名项目，whyPct 差得很远（实测 comnet 40.7% vs 全库 17.5%） */
    expect(typeof r.baseline.scope).toBe('string');
    expect(r.baseline.scope).toContain('项目');
    expect(sha()).toBe(before);
  });

  it('B2 点名的项目不存在 ⇒ 响亮拒绝并点名（不静默跑全库）', () => {
    const r = run(['link-why', 'zzz-不存在的项目']);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('点名的项目不在库里');
  });
});

describe('B3 `--ask`：每一条连出边一句反问（不需要模型）', () => {
  it('B3a 纯函数：三档判定 ok / tooShort / missing，且问句里带目标标题', () => {
    const r = linkWhy.promptsOf([
      { project: 'p', id: 'a', topic: '甲', targetProject: 'q', targetId: 'b', targetTopic: '乙', caption: '对照：乙是同一问题的另一条路' },
      { project: 'p', id: 'a', topic: '甲', targetProject: 'q', targetId: 'c', targetTopic: '丙', caption: '补充' },
      { project: 'p', id: 'd', topic: '丁', targetProject: 'q', targetId: 'e', targetTopic: '戊', caption: '' }
    ]);
    expect(r.links).toBe(3);
    expect(r.asked).toBe(2);                       // 有连出边的**节点**数（去重）
    expect(r.unanswered).toBe(2);                  // 过短 1 + 空缺 1
    expect(r.rows.map((x) => x.verdict)).toEqual(['ok', 'tooShort', 'missing']);
    expect(r.rows[0].question).toContain('乙');
  });

  it('B3b 端到端：`--ask` 打得出"问得出来 / 答不上来"两个读数，且 JSON 里 rows 是全量', () => {
    const t = run(['link-why', '--ask']);
    expect(t.code).toBe(0);
    expect(t.out).toContain('问得出来');
    expect(t.out).toContain('答不上来');
    expect(t.out).toContain('我当初为什么这么连');
    const j = json(run(['link-why', '--ask', '--json']));
    expect(j.ask).toBeTruthy();
    expect(j.ask.asked).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(j.ask.rows)).toBe(true);
    expect(j.ask.links).toBe(j.total.links.total);  // 边数必须与覆盖率那栏同一个数
  });
});
describe('C 登记口径', () => {
  it('C1 不是写命令；MCP `link_why` 在册且不挂 dry_run', () => {
    expect(core.WRITE_COMMANDS).not.toContain('link-why');
    expect(core.DRY_RUN_COMMANDS).not.toContain('link-why');
    const t = mcp.TOOLS.filter((x) => x.name === 'link_why')[0];
    expect(t).toBeTruthy();
    expect(t.inputSchema.properties.dry_run).toBeUndefined();
  });
});
