/* tests/timeline-created.test.js —— 【F-025】`timeline --created`（按"第一次出现"求创建时间）
 *
 * 口径：`--created` 把节点时间的来源从**最后一次**（touched）换成**第一次**（created），
 * 同一份 `.changes.jsonl`、同一个键解析（`changes.nodeIdOfKey`）。
 *
 * ⚠️ **已知未落地的一条（如实登记，不许假装）**：歧义②"导入时就存在的节点 ⇒ 创建时刻 = 导入那一刻"
 *    **还没实现**：`import-project` 那次写盘的日志里**不写** `node:<id>` 键（实测：只有 children/origin 一类），
 *    所以"第一次出现"求不出导入节点的创建时刻 ⇒ 它落到 `unknown`（`importedAt` 字段仍如实给出 origin.at）。
 *    对应的那条用例是 `it.skip`（**不是**改成"期望 unknown"—— 那是把缺陷钉成契约）。
 */
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-f025-sbx-'));
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-f025-src-'));
process.env.AI_MINDMAP_PROJECTS_DIR = SANDBOX;
const { invokeSync } = require('../cli/main.js');
const core = require('../cli/core.js');
if (path.resolve(core.PROJECTS_DIR) !== path.resolve(SANDBOX)) throw new Error('项目根重定向未生效');

const run = (argv) => invokeSync(argv);
const projDir = (n) => path.join(SANDBOX, n);
const jOf = (argv) => JSON.parse(run(argv).stdout.trim());
const logOf = (n) => fs.readFileSync(path.join(projDir(n), '.changes.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const topicOf = (j, t) => j.rows.filter((r) => r.topic === t)[0];

afterAll(() => {
  try { fs.rmSync(SANDBOX, { recursive: true, force: true }); } catch (e) {}
  try { fs.rmSync(WORK, { recursive: true, force: true }); } catch (e) {}
});

function seed(name) {
  expect(run(['init', name]).code).toBe(0);
  ['甲', '乙', '丙'].forEach((t) => expect(run(['add', name, 'root', '--topic', t]).code).toBe(0));
  return logOf(name);
}

describe('【F-025】`--created`：基本口径与两档可分辨', () => {
  it('mode/basis 只增字段；抬头说"创建时间线…不是最后改过"；与 touched 的 mode 不同', () => {
    seed('c-basic');
    const j = jOf(['timeline', 'c-basic', '--created', '--json']);
    expect(j.mode).toBe('created');
    expect(j.basis).toContain('第一次');
    expect(j.summary.withTime).toBeGreaterThan(0);
    const txt = run(['timeline', 'c-basic', '--created']).stdout;
    expect(txt.split('\n')[0]).toContain('创建时间线');
    expect(txt.split('\n')[0]).toContain('不是最后改过');
    expect(jOf(['timeline', 'c-basic', '--json']).mode).toBe('touched');
  });

  it('**边界**：界 = 乙的创建 at ⇒ 乙"含"（at === 界）；界挪 1ms ⇒ 乙被排除（非恒真）', () => {
    const log = seed('c-edge');
    const atB = log[2].at;                               // 乙那次写盘 = 乙的创建
    const j1 = jOf(['timeline', 'c-edge', '--created', '--since', atB, '--json']);
    expect(topicOf(j1, '乙'), '边界那条必须含').toBeTruthy();
    expect(topicOf(j1, '乙').at).toBe(atB);
    const plus1 = new Date(Date.parse(atB) + 1).toISOString();
    const j2 = jOf(['timeline', 'c-edge', '--created', '--since', plus1, '--json']);
    expect(topicOf(j2, '乙'), '界挪 1ms ⇒ 乙 不再算窗口内').toBeUndefined();
    expect(j2.summary.excludedOld).toBeGreaterThan(j1.summary.excludedOld);
  });
});

describe('【F-025】歧义①：日志截断 / 无日志 ⇒ unknown，不许说"没有新增"', () => {
  it('删掉 `.changes.jsonl` ⇒ 全部 unknown，抬头说"没有创建记录"而不是"没有新增"', () => {
    seed('c-nolog');
    fs.rmSync(path.join(projDir('c-nolog'), '.changes.jsonl'), { force: true });
    const j = jOf(['timeline', 'c-nolog', '--created', '--json']);
    expect(j.summary.withTime).toBe(0);
    expect(j.summary.unknown).toBe(j.summary.nodes);
    expect(j.rows.every((r) => r.atSource === 'unknown')).toBe(true);
    const txt = run(['timeline', 'c-nolog', '--created']).stdout;
    expect(txt).toContain('日志里没有创建记录');
    expect(txt).toContain('时间未知');
    expect(txt).not.toContain('（没有节点）');            // 不许把"未知"说成"没有"
  });

  it('日志被截断成只剩最后 1 条 ⇒ 早先创建的节点掉进 unknown（不是 0 条）', () => {
    const log = seed('c-trunc');
    fs.writeFileSync(path.join(projDir('c-trunc'), '.changes.jsonl'), JSON.stringify(log[log.length - 1]) + '\n', 'utf8');
    const j = jOf(['timeline', 'c-trunc', '--created', '--json']);
    expect(j.summary.withTime, '只剩最后 1 条 ⇒ 有创建记录的节点数 ≤ 那一行里的 node 键数').toBeLessThan(j.summary.nodes);
    expect(j.summary.unknown, '掉出窗口的必须计成 unknown').toBe(j.summary.nodes - j.summary.withTime);
  });
});

describe('【F-025】歧义③ + "两个口径真的不同"', () => {
  it('② 导入时就存在的节点 ⇒ `atSource === "import"`、`at === origin.at`、**不是 unknown**', () => {
    const md = path.join(WORK, 'imp.md');
    fs.writeFileSync(md, '# 导入甲\n正文\n', 'utf8');
    expect(run(['import-project', 'c-imp', md]).code).toBe(0);
    const j = jOf(['timeline', 'c-imp', '--created', '--json']);
    const row = j.rows.filter((r) => r.topic === '导入甲' && r.atSource === 'import')[0];
    expect(row, '导入的节点必须在 rows 里').toBeTruthy();
    expect(row.atSource, '导入节点走 import 档（日志里没有它的创建 rev）').toBe('import');
    expect(row.at, '值取 origin.at').toBe(row.importedAt);
    expect(j.summary.imported, 'summary 里有 import 档计数').toBeGreaterThan(0);
    expect(run(['timeline', 'c-imp', '--created']).stdout, '报文一眼看懂').toContain('导入时');
    const data = JSON.parse(fs.readFileSync(path.join(projDir('c-imp'), 'c-imp.json'), 'utf8')).data;
    /* ⚠️ 踩坑（2026-11-02 实测）：`import-project` 的 root 与顶层主题**同名**（都叫"导入甲"），
     * 而**带 `origin` 的是 root 本身** ⇒ 只遍历 `children` 永远取不到它（第一版就死在这，
     * 报文 `Cannot read properties of undefined (reading 'at')`）。故：**根也算上，且只认带 origin 的那个**。 */
    let node = null;
    (function w(n) { if (n.topic === '导入甲' && n.origin) node = n; (n.children || []).forEach(w); })(data);
    expect(node, '必须找到带 origin 的导入节点（root 与顶层主题同名，不能按 topic 取第一个）').toBeTruthy();
    expect(row.at).toBe(node.origin.at);
  });

  it('反向：导入之后**又手动改过** ⇒ `--created` 仍报 import，`timeline` 报改动时刻', () => {
    const md = path.join(WORK, 'imp2.md');
    fs.writeFileSync(md, '# 导入乙\n正文\n', 'utf8');
    expect(run(['import-project', 'c-imp2', md]).code).toBe(0);
    const data = JSON.parse(fs.readFileSync(path.join(projDir('c-imp2'), 'c-imp2.json'), 'utf8')).data;
    let id = null; let originAt = null;
    // 同上：根也算上，只认带 origin 的那个（root 与顶层主题同名）
    (function w(n) { if (n.topic === '导入乙' && n.origin) { id = n.id; originAt = n.origin.at; } (n.children || []).forEach(w); })(data);
    expect(id, '必须找到带 origin 的导入节点').toBeTruthy();
    expect(run(['edit', 'c-imp2', id, '--detail', '<p>导入之后改的</p>']).code).toBe(0);
    const editedAt = logOf('c-imp2').slice(-1)[0].at;
    const created = jOf(['timeline', 'c-imp2', '--created', '--json']).rows.filter((r) => r.nodeId === id)[0];
    const touched = jOf(['timeline', 'c-imp2', '--json']).rows.filter((r) => r.nodeId === id)[0];
    expect(created.atSource, '创建没变 ⇒ 仍是 import 档').toBe('import');
    expect(created.at, 'created：仍是导入那一刻').toBe(originAt);
    expect(touched.at, 'touched：最后一次改动时刻').toBe(editedAt);
    expect(touched.at === created.at, '两个口径对同一节点给出不同答案').toBe(false);
  });

  it('③ 被改过的老节点：touched 算"最近改过"，created 仍是**很久以前**（两边窗口不同）', () => {
    seed('c-mix');
    const idOf = (() => {
      const data = JSON.parse(fs.readFileSync(path.join(projDir('c-mix'), 'c-mix.json'), 'utf8')).data;
      let id = null;
      (function w(n) { (n.children || []).forEach((c) => { if (c.topic === '甲') id = c.id; w(c); }); })(data);
      return id;
    })();
    expect(run(['edit', 'c-mix', idOf, '--detail', '<p>改过</p>']).code).toBe(0);
    const log = logOf('c-mix');                        // ← 改过之后**重新读**（不能用编辑前那份）
    const boundary = log[log.length - 1].at;           // 最后一次写盘（= 甲 的"改过"时刻）
    const touched = jOf(['timeline', 'c-mix', '--json']);
    const created = jOf(['timeline', 'c-mix', '--created', '--json']);
    const aT = topicOf(touched, '甲');
    const aC = topicOf(created, '甲');
    expect(aT.at, 'touched：甲 = 最后一次改').toBe(boundary);
    expect(aC.at, 'created：甲 = 第一次出现（更早）').not.toBe(boundary);
    expect(Date.parse(aC.at)).toBeLessThan(Date.parse(boundary));
    // 同一个界：touched 命中甲，created 不命中 ⇒ **两个口径确实不同**（不是同一份数据换标签）
    expect(topicOf(jOf(['timeline', 'c-mix', '--since', boundary, '--json']), '甲')).toBeTruthy();
    expect(topicOf(jOf(['timeline', 'c-mix', '--created', '--since', boundary, '--json']), '甲')).toBeUndefined();
  });
});
