/* ============================================================
 * tests/search-semantic.test.js — `semantic`（词法向量）路由的判据
 * ------------------------------------------------------------
 * 这一路 2026-11-05 落地，钉五条**可观察**性质：
 *   ① 默认档不变：不给 `--recall` / `--mode semantic` ⇒ 命中与从前逐条相同（0 条也不许凭空多）；
 *   ② 候选生成真的发生：查询一条字面命中都没有时，`--recall semantic` 也能接回候选；
 *   ③ 命中形状不变：仍是契约 §3.4 的 12 键，`matchIn = 'semantic'`；
 *   ④ **不许盖过字面**：字面与语义同权重时，字面命中仍排前（RRF：w≤1 时字面前 k+2s 名不被挤掉）；
 *   ⑤ `--explain` 如实报引擎（`engine: 'lexical'`，不是模型）与门槛（`topN`）。
 * ⚠️ 不测"意思"：SB-09 那类零词法重叠的查询，这一路**应该**接不回来（那是模型那一半的事）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import itemIndex from '../src/item-index.js';
import paletteRank from '../src/palette-rank.js';

const ROOT = {
  id: 'root', topic: '根', children: [
    { id: 'n-lit', topic: '四处校验在启动链上的分布', children: [] },
    { id: 'n-sign', topic: '签名验证流程', children: [] },
    { id: 'n-far', topic: '伙伴系统', children: [] }
  ]
};

/** 直接调纯逻辑（不落盘）：与 CLI/MCP 同一条 `searchItems`。 */
const run = (keyword, extra) => itemIndex.searchItems(ROOT, Object.assign({ keyword: keyword, noHeat: true }, extra || {}));

const KEYS = ['id', 'topic', 'nodeId', 'nodeTopic', 'itemId', 'type', 'itemized', 'matchIn',
  'snippet', 'src', 'verified', 'score'];

describe('A. 默认档不变', () => {
  it('A1 不给 --recall：换说法查询仍然 0 命中（与从前的字面口径一致）', () => {
    const r = run('链上四道校验');
    expect(r.ok).toBe(true);
    expect(r.hits).toEqual([]);
    expect(r.hitCount).toBe(0);
  });

  it('A2 给了别的 --mode 但不给 --recall：不生成候选（不偷偷加）', () => {
    const r = run('链上四道校验', { mode: 'balanced' });
    expect(r.ok).toBe(true);
    expect(r.hits).toEqual([]);
  });

  it('A3 --mode semantic **隐含**点名自己的候选来源（否则这一档结构上什么都不会发生）', () => {
    const r = run('链上四道校验', { mode: 'semantic' });
    expect(r.ok).toBe(true);
    expect(r.hits.map((h) => h.nodeId)).toContain('n-lit');
    const rec = itemIndex.searchItems(ROOT, { keyword: '链上四道校验', mode: 'semantic', explain: true });
    expect(rec.explain.recall.asked, '隐含也要如实写在 --explain 里').toEqual(['semantic']);
  });
});

describe('B. 候选生成', () => {
  it('B1 --recall semantic：字面 0 命中的查询也能接回目标（matchIn = semantic）', () => {
    const r = run('链上四道校验', { mode: 'semantic', recall: 'semantic' });
    expect(r.ok).toBe(true);
    const ids = r.hits.map((h) => h.nodeId);
    expect(ids).toContain('n-lit');
    const hit = r.hits.filter((h) => h.nodeId === 'n-lit')[0];
    expect(hit.matchIn).toBe('semantic');
    expect(hit.itemized).toBe(false);
    expect(hit.itemId).toBe(null);
  });

  it('B2 命中仍是契约那 12 键的子集（生成候选不带 snippet/src，与 near 同口径）', () => {
    const r = run('链上四道校验', { mode: 'semantic', recall: 'semantic' });
    Object.keys(r.hits[0]).forEach((k) => expect(KEYS, '多出来的键就是加键').toContain(k));
    expect(Object.keys(r.hits[0])).not.toContain('snippet');
    expect(Object.keys(r.hits[0])).not.toContain('src');
  });

  it('B3 一个词项都不共享的查询：这一路也接不回（不假装懂意思）', () => {
    const r = run('电压不稳', { mode: 'semantic', recall: 'semantic' });
    expect(r.ok).toBe(true);
    expect(r.hits.map((h) => h.nodeId)).not.toContain('n-far');
    expect(r.hits.map((h) => h.nodeId)).not.toContain('n-lit');
  });
});

describe('C. 不许盖过字面（老板红线）', () => {
  it('C1 同权重（text=1, semantic=1）时，字面命中排在语义候选之前', () => {
    /* 查询 `四处` 是 n-lit 标题的**连续子串** ⇒ 字面命中；n-far 与它无公共词项 ⇒ 只是语义候选？
     * 不，n-far 无共享词项 ⇒ 不进候选。这里用两个都进候选的节点对拍：
     * n-lit 字面命中 + 语义候选；n-sign 只有语义候选（共享 `验证`？没有）。
     * ⇒ 用 `四处` 时只有 n-lit 命中，判据退化为"顺序不变"。改用带共享词项的查询。 */
    const r = run('校验', { weights: 'text=1,semantic=1', recall: 'semantic' });
    expect(r.ok).toBe(true);
    expect(r.hits.length).toBeGreaterThan(0);
    /* 字面命中（n-lit / n-sign 的标题里有"校验"？n-lit 有，n-sign 没有）必须第一 */
    expect(r.hits[0].nodeId).toBe('n-lit');
    expect(r.hits[0].matchIn).toBe('topic');
  });

  it('C2 语义候选的权重 **≤** 字面：MODES 里除 semantic 档外都给它 0', () => {
    Object.keys(paletteRank.MODES).forEach((m) => {
      const w = paletteRank.MODES[m];
      if (m === 'semantic') return;
      expect(Number(w.semantic), m + ' 档不该给语义权重').toBe(0);
    });
    expect(paletteRank.MODES.semantic.semantic).toBeGreaterThan(paletteRank.MODES.semantic.text);
  });
});

describe('D. --explain 如实报引擎与门槛', () => {
  it('D1 semantic 的 engine=lexical、门槛=topN，且逐路读数里看得见它接回了几条', () => {
    const r = run('链上四道校验', { mode: 'semantic', recall: 'semantic', explain: true });
    const ex = r.explain;
    const sem = ex.routes.filter((x) => x.id === 'semantic')[0];
    expect(sem.installed).toBe(true);
    expect(sem.engine, '词法引擎不许自称模型').toBe('lexical');
    expect(Number(sem.weight)).toBeGreaterThan(0);
    expect(sem.ranked).toBeGreaterThan(0);
    const rec = ex.recall.routes.filter((x) => x.id === 'semantic')[0];
    expect(rec.topN, '门槛从路由表现取').toBe(paletteRank.ROUTES.filter((x) => x.id === 'semantic')[0].topN);
    expect(rec.added).toBeGreaterThan(0);
    expect(rec.boundText).toContain('前');
  });
});
