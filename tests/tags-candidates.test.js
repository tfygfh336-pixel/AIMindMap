/* tests/tags-candidates.test.js —— 【F-009 后半·裁定②】`tags --candidates`：正文 `#词` 的**候选提示**
 *
 * 口径（裁定②，三条理由见 `.review/20261031-F009/README.md`）：
 *   · **只提示、不收编**：本功能**永远不写盘**、**没有** `--apply`（词表是治理对象，内容不许绕过它）；
 *   · 两组输出：(a) 词表**外**（真候选）· (b) 词表**内**但本项目 0 落点；
 *   · 计数：`count` = 出现次数（同节点重复算多次）；`nodeCount` = 出现于几个节点（去重）；
 *   · 边界：`contents` = 标题概念（可 --apply）；`mentions` = 正文提到**已有节点**却没连；
 *     本命令 = 正文 `#词` 与**受控词表**的差集 —— 三件事互不重叠。
 */
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-f009-sbx-'));
process.env.AI_MINDMAP_PROJECTS_DIR = SANDBOX;
const { invokeSync } = require('../cli/main.js');
const core = require('../cli/core.js');
const tc = require('../src/tag-candidates.js');
if (path.resolve(core.PROJECTS_DIR) !== path.resolve(SANDBOX)) throw new Error('项目根重定向未生效');

const run = (a) => invokeSync(a);
const P = 'f009';
const vocab = core.readTagVocabulary();
const VOCAB_TAG = vocab.items[0].tag;
const WILD = '野生概念甲乙';

const fp = (dir) => {
  const out = {};
  (function walk(d) {
    fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).forEach((e) => {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    });
  })(dir);
  return JSON.stringify(out);
};

afterAll(() => { try { fs.rmSync(SANDBOX, { recursive: true, force: true }); } catch (e) {} });

describe('【F-009】纯函数：抽取 / 剥离 / 分组', () => {
  it('先剥标签再抽：`style="#fff"`、实体、`<p>` 都不会被当成 `#词`', () => {
    expect(tc.hashtagsOf('<p style="color:#fff">见 #野生词</p>')).toEqual(['野生词']);
    expect(tc.hashtagsOf('<p>&nbsp;#甲乙&amp;丙</p>')).toEqual(['甲乙']);
    expect(tc.hashtagsOf('<p># 有空格的不算</p>')).toEqual([]);
  });

  it('计数口径：同节点两次 ⇒ count=2、nodeCount=1；跨节点 ⇒ nodeCount 增加', () => {
    const rows = tc.foldOccurrences([
      { tag: 'A词', nodeId: 'n1' }, { tag: 'a词', nodeId: 'n1' }, { tag: 'A词', nodeId: 'n2' }
    ]);
    expect(rows.length).toBe(1);
    expect(rows[0].count).toBe(3);
    expect(rows[0].nodeCount).toBe(2);
    expect(rows[0].nodes).toEqual(['n1', 'n2']);
  });

  it('分组：词表外进 outside；词表内且已用不进 outside；词表内未用进 insideUnused', () => {
    const out = tc.classify({ occurrences: [{ tag: '野生', nodeId: 'n1' }, { tag: '在表', nodeId: 'n1' }], nodes: 1 },
      ['在表', '未用'], ['在表']);
    expect(out.outside.map((x) => x.hashtag)).toEqual(['野生']);
    expect(out.insideUnused.map((x) => x.tag)).toEqual(['未用']);
  });
});

describe('【F-009】CLI：两组对、计数对、**零写入**、没有 --apply', () => {
  it('夹具 → (a) 只有词表外、(b) 点名词表内未用的那个；计数 3 次 / 2 个节点；盘上逐字节不变', () => {
    expect(run(['init', P]).code).toBe(0);
    expect(run(['add', P, 'root', '--topic', '甲']).code).toBe(0);
    expect(run(['add', P, 'root', '--topic', '乙']).code).toBe(0);
    const data = JSON.parse(fs.readFileSync(path.join(SANDBOX, P, P + '.json'), 'utf8')).data;
    const idOf = (t) => { let id = null; (function w(n) { (n.children || []).forEach((c) => { if (c.topic === t) id = c.id; w(c); }); })(data); return id; };
    expect(run(['edit', P, idOf('甲'), '--detail', '<p>#' + WILD + ' 一 #' + VOCAB_TAG + '</p><p>再说 #' + WILD + '</p>']).code).toBe(0);
    expect(run(['edit', P, idOf('乙'), '--detail', '<p>又见 #' + WILD + '</p>']).code).toBe(0);

    const before = fp(SANDBOX);
    const r = run(['tags', P, '--candidates', '--json']);
    expect(r.code, r.stdout).toBe(0);
    expect(fp(SANDBOX), '跑前跑后逐字节相同（含 .changes.jsonl）').toBe(before);

    const j = JSON.parse(r.stdout.trim()).candidates;
    const outside = j.outside.map((x) => x.hashtag);
    expect(outside).toContain(WILD);
    expect(outside).not.toContain(VOCAB_TAG);
    expect(j.insideUnused.map((x) => x.tag)).toContain(VOCAB_TAG);
    const wild = j.outside.filter((x) => x.hashtag === WILD)[0];
    expect(wild.count).toBe(3);
    expect(wild.nodeCount).toBe(2);
  });

  it('没有 `--apply` 这个口子；`--candidates` 必须点名项目；带 `=` 一律拒绝', () => {
    expect(run(['tags', P, '--candidates', '--apply']).code).toBe(1);
    expect(run(['tags', '--candidates']).code).toBe(1);
    expect(run(['tags', P, '--candidates=1']).code).toBe(1);
    expect(core.WRITE_COMMANDS).not.toContain('tags');
    expect(core.DRY_RUN_COMMANDS).not.toContain('tags');
  });
});
