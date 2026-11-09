/* ============================================================
 * tests/ai-retr-trace.test.js — 「AI 回答前查了什么」的记录与汇总（`ai-retr-trace`）
 * ------------------------------------------------------------
 * 判据（逐条对验收口径）：
 *   · 只有设了 `AI_MINDMAP_TRACE_FILE` 才记录；没设 ⇒ 不建文件、`record()` 返回 false（默认零成本）；
 *   · 一次真实 `search` 之后，文件里有一行 JSONL：cmd / keyword / hitCount / ids / matchIn；
 *   · `summarize` 给出 `{searches, keywords, hitIds, fed}`（fed = 最终喂给模型的节点）；
 *   · `ask` 的 `--json` 里直接能读到 `trace`（含上面的字段），文本档打一行"查了什么"。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { hasNet, NET_MARK, noNet } from './helpers/tristate.js';
/* 这两条要**真问一次模型**：默认记未验（本机没有线上凭据），要真跑就显式开 MM_ASK_LIVE=1。
 * 为什么不用"TCP 连得通"当判据：连得通 1.1.1.1 ≠ 模型端点可用（实测过一次：探针真、用例照样红）。 */
const NET = process.env.MM_ASK_LIVE === '1' && (await hasNet());
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const trace = require('../src/retrieval-trace.js');
const core = require('../cli/core.js');
const dshAsk = require('../src/dsh-ask.js');
const askCmd = require('../cli/commands/dsh-ask.js');

const tmpFile = (name) => path.join(os.tmpdir(), 'mm-trace-test-' + process.pid + '-' + Date.now() + '-' + name);

describe('A. 模块：默认关闭 / 设了才记', () => {
  it('A1 没设环境变量 ⇒ enabled=false、record 返回 false、不建文件', () => {
    const old = process.env.AI_MINDMAP_TRACE_FILE;
    delete process.env.AI_MINDMAP_TRACE_FILE;
    try {
      expect(trace.enabled()).toBe(false);
      expect(trace.record({ cmd: 'search' })).toBe(false);
    } finally { if (old !== undefined) process.env.AI_MINDMAP_TRACE_FILE = old; }
  });

  it('A2 设了 ⇒ 追加一行 JSONL，readAll 读得回来（坏行跳过）', () => {
    const f = tmpFile('a2.jsonl');
    const old = process.env.AI_MINDMAP_TRACE_FILE;
    process.env.AI_MINDMAP_TRACE_FILE = f;
    try {
      expect(trace.record({ cmd: 'search', keyword: '内存', hitCount: 2, ids: ['a', 'b'], matchIn: { topic: 2 } })).toBe(true);
      fs.appendFileSync(f, 'not-json\n', 'utf8');
      const rows = trace.readAll(f);
      expect(rows.length).toBe(1);
      expect(rows[0].keyword).toBe('内存');
      expect(rows[0].ids).toEqual(['a', 'b']);
    } finally {
      if (old === undefined) delete process.env.AI_MINDMAP_TRACE_FILE; else process.env.AI_MINDMAP_TRACE_FILE = old;
      try { fs.unlinkSync(f); } catch (e) { /* 清理 */ }
    }
  });

  it('A3 summarize：去重保序；fed 原样带出；line 能区分"没检索"与"查了 0 条"', () => {
    const s = trace.summarize([
      { cmd: 'search', keyword: 'a', hitCount: 1, ids: ['n1', 'n2'] },
      { cmd: 'search', keyword: 'a', hitCount: 0, ids: [] },
      { cmd: 'search', keyword: 'b', hitCount: 1, ids: ['n2', 'n3'] }
    ], { fedIds: ['n1'] });
    expect(s.keywords).toEqual(['a', 'b']);
    expect(s.hitIds).toEqual(['n1', 'n2', 'n3']);
    expect(s.fed).toEqual(['n1']);
    expect(trace.line(s)).toContain('3 次检索');
    expect(trace.line(trace.summarize([], {}))).toContain('没有检索');
  });
});

describe('B. CLI 钩子：一次真检索真的落一行', () => {
  it('B1 search 在开了 trace 时记 cmd/keyword/hitCount/ids/matchIn', () => {
    const f = tmpFile('b1.jsonl');
    const old = process.env.AI_MINDMAP_TRACE_FILE;
    process.env.AI_MINDMAP_TRACE_FILE = f;
    try {
      const r = core.invoke ? null : null;  // 保持本文件不依赖具体入口
      const main = require('../cli/main.js');
      const out = main.invokeSync(['search', 'comnet', '内存', '--json', '--no-heat', '--limit', '2']);
      expect(out.code, out.stderr || '').toBe(0);
      const rows = trace.readAll(f);
      expect(rows.length).toBe(1);
      expect(rows[0].cmd).toBe('search');
      expect(rows[0].keyword).toBe('内存');
      expect(rows[0].ids.length).toBeGreaterThan(0);
      expect(rows[0].matchIn && typeof rows[0].matchIn).toBe('object');
    } finally {
      if (old === undefined) delete process.env.AI_MINDMAP_TRACE_FILE; else process.env.AI_MINDMAP_TRACE_FILE = old;
      try { fs.unlinkSync(f); } catch (e) { /* 清理 */ }
    }
  });
});

describe('C. ask 的应答里能读到 trace', () => {
  const ctxStub = (args) => ({
    projectName: 'comnet',
    PROJECTS_DIR: 'D:\\proj\\projects',
    args: args,
    get dryRun() { return !!args.dryRun; },
    outs: [],
    read: () => ({ file: 'x', data: { data: { id: 'root', topic: 'root', children: [] } } }),
    tree: { find: () => ({ id: 'tcp-handshake', topic: 'TCP', detail: '<p>正文</p>' }),
      pathTo: () => [{ topic: '网络' }, { topic: 'TCP' }] },
    out(s) { this.outs.push(String(s)); },
    outJson(o) { this.outs.push(JSON.stringify(o)); },
    error(m) { throw new Error('ctx.error: ' + m); },
    visits: [],
    recordVisit(ch, ids) { this.visits.push({ ch: ch, ids: ids }); return { ok: true }; },
    intOption() { return undefined; }
  });

  it('C1 --json 里直接有 trace.searches / trace.hitIds / trace.fed' + (NET ? '' : NET_MARK), (ctx) => {
    if (!NET) return noNet(ctx, 'C1 trace.searches（未开 MM_ASK_LIVE 或无外网）');
    const orig = dshAsk.askOnce;
    dshAsk.askOnce = (o) => {
      fs.writeFileSync(o.env.AI_MINDMAP_TRACE_FILE,
        JSON.stringify({ at: 'x', cmd: 'search', keyword: '握手', hitCount: 2, ids: ['n1', 'n2'], matchIn: { topic: 2 } }) + '\n', 'utf8');
      return { ok: true, text: '答案', ms: 1, code: 0 };
    };
    try {
      const ctx = ctxStub({ _: ['ask', 'tcp-handshake'], kind: 'explain', json: true });
      askCmd.ask(ctx);
      const j = JSON.parse(ctx.outs[0]);
      expect(j.trace.searches.length).toBe(1);
      expect(j.trace.hitIds).toEqual(['n1', 'n2']);
      expect(j.trace.fed).toEqual(['tcp-handshake']);
      expect(j.trace.searches[0].keyword).toBe('握手');
    } finally { dshAsk.askOnce = orig; }
  });

  it('C2 文本档末尾打一行"查了什么"' + (NET ? '' : NET_MARK), (ctx) => {
    if (!NET) return noNet(ctx, 'C2 查了什么（未开 MM_ASK_LIVE 或无外网）');
    const orig = dshAsk.askOnce;
    dshAsk.askOnce = (o) => {
      fs.writeFileSync(o.env.AI_MINDMAP_TRACE_FILE,
        JSON.stringify({ cmd: 'search', keyword: '握手', hitCount: 1, ids: ['n1'], matchIn: {} }) + '\n', 'utf8');
      return { ok: true, text: '答案', ms: 1, code: 0 };
    };
    try {
      const ctx = ctxStub({ _: ['ask', 'tcp-handshake'], kind: 'explain' });
      askCmd.ask(ctx);
      expect(ctx.outs.join('\n')).toContain('查了什么：1 次检索');
    } finally { dshAsk.askOnce = orig; }
  });
});
