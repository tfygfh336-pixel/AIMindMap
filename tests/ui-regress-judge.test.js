/* ============================================================
 * tests/ui-regress-judge.test.js —— 三个 UI 回归判据的两向判别力（卡 tmw9g8osd）
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const J = require('../scripts/ui-regress-judge.js');

describe('② 节点 +/- ：jmexpander 可见数必须 > 0', () => {
  it('反例：折叠件被藏/没画（0 个）⇒ FAIL', () => {
    const r = J.judgeExpanders({ expandersVisible: 0 });
    expect(r.ok).toBe(false);
    expect(r.text).toContain('没有 +');
  });
  it('正例：有 12 个可见折叠件 ⇒ PASS', () => {
    expect(J.judgeExpanders({ expandersVisible: 12 }).ok).toBe(true);
  });
  it('读不到 ⇒ 不许算通过', () => {
    expect(J.judgeExpanders({}).ok).toBe(false);
  });
});

describe('③ 展开状态恢复：expanded=true 的后代必须可见', () => {
  const kids = { a: ['a1', 'a2'], a1: ['a1x'] };
  it('正例：重开后后代都在可见集里 ⇒ PASS', () => {
    const r = J.judgeExpandRestore({ expandedIds: ['a', 'a1'], visibleIds: ['a', 'a1', 'a2', 'a1x'], childrenOf: kids });
    expect(r.ok).toBe(true);
  });
  it('反例：只展开 1 层（后代没恢复）⇒ FAIL 且点名', () => {
    const r = J.judgeExpandRestore({ expandedIds: ['a', 'a1'], visibleIds: ['a', 'a1'], childrenOf: kids });
    expect(r.ok).toBe(false);
    expect(r.text).toContain('展开后后代不可见');
  });
  it('样本为空（没有 expanded 节点）⇒ 不许当通过', () => {
    expect(J.judgeExpandRestore({ expandedIds: [], visibleIds: [], childrenOf: {} }).ok).toBe(false);
  });
});

describe('④ 边层绘制：有 graph.edges ⇒ data-routes 非空', () => {
  it('反例：有 3 条边但 data-routes 空 ⇒ FAIL', () => {
    const r = J.judgeEdgeLayer({ graphEdges: 3, dataRoutes: '[]' });
    expect(r.ok).toBe(false);
    expect(r.text).toContain('边层没画');
  });
  it('正例：3 条边、routes 3 条 ⇒ PASS', () => {
    expect(J.judgeEdgeLayer({ graphEdges: 3, dataRoutes: JSON.stringify([{ a: 1 }, { a: 2 }, { a: 3 }]) }).ok).toBe(true);
  });
  it('项目没有边 ⇒ 记"不适用"，不算通过也不算失败', () => {
    const r = J.judgeEdgeLayer({ graphEdges: 0, dataRoutes: '' });
    expect(r.notApplicable).toBe(true);
  });
});
