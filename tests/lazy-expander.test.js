/* ============================================================
 * tests/lazy-expander.test.js — 懒建树边界节点的展开钮判据（vitest）
 *
 * 回归来源（卡 tmwmx6cgg · 2026-11-19）：comnet「课程笔记」下同层的
 * md-m1…md-m5 五个节点，界面上"有的有 ⊕、有的没有、有的点了没反应"。
 * 真因不是数据缺失（五个都有 16/27/46/13/6 个子节点），而是**两条口径不一致**：
 *   · 挂上 jsMind 时照抄了数据里的 `expanded`（五个里 4 个是 true）；
 *   · 但它们的子树还在 `pendingSubtrees` 里 ⇒ 画面上一个孩子都没有。
 * 于是那 4 个节点"按钮写着 +、数据说已展开"⇒ 第一次点走**收起**分支、画面零变化。
 * 本文件把判据钉死，并用 comnet 的真实形状做对照读数。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import * as rule from '../src/lazy-expander.js';

/** comnet 的真实形状：同层 5 个节点，各自带一串孩子（数字取自盘上数据） */
function comnetLayer() {
  return [
    { id: 'md-m1', topic: 'M1', expanded: true, children: new Array(16).fill(0).map((_, i) => ({ id: 'm1-' + i })) },
    { id: 'md-m2', topic: 'M2', expanded: true, children: new Array(27).fill(0).map((_, i) => ({ id: 'm2-' + i })) },
    { id: 'md-m3', topic: 'M3', expanded: true, children: new Array(46).fill(0).map((_, i) => ({ id: 'm3-' + i })) },
    { id: 'md-m4', topic: 'M4', expanded: false, children: new Array(13).fill(0).map((_, i) => ({ id: 'm4-' + i })) },
    { id: 'md-m5', topic: 'M5', expanded: true, children: new Array(6).fill(0).map((_, i) => ({ id: 'm5-' + i })) }
  ];
}

describe('lazy-expander', () => {
  it('有孩子 ⇒ 子树留 pending ⇒ 挂上来时必须是收起的', () => {
    const kids = comnetLayer();
    kids.forEach((k) => {
      expect(rule.defersSubtree(k)).toBe(true);
      expect(rule.mountedExpanded(k)).toBe(false);   // 哪怕数据里写 expanded:true
    });
  });

  it('叶子/整棵子树一起挂 ⇒ 照抄数据（缺省算展开）', () => {
    expect(rule.mountedExpanded({ id: 'leaf', expanded: true })).toBe(true);
    expect(rule.mountedExpanded({ id: 'leaf' })).toBe(true);              // 缺省 = true（与库的 !!a 同口径）
    expect(rule.mountedExpanded({ id: 'leaf', expanded: false })).toBe(false);
    expect(rule.mountedExpanded({ id: 'x', children: [] })).toBe(true);   // 空数组 = 没有孩子
  });

  it('要不要显示展开钮：有真实孩子 或 有还没挂上来的子树', () => {
    expect(rule.shouldShowExpander(3, false)).toBe(true);    // 普通节点
    expect(rule.shouldShowExpander(0, true)).toBe(true);     // 边界节点（本次回归的主角）
    expect(rule.shouldShowExpander(0, false)).toBe(false);   // 真叶子：不该有钮
    expect(rule.shouldShowExpander(2, true)).toBe(true);
  });

  it('钮上的字：展开是 U+2212 减号、收起是加号（与库的 char 档逐字一致）', () => {
    expect(rule.expanderText(true)).toBe('\u2212');
    expect(rule.expanderText(false)).toBe('+');
  });

  /* ===== 对照读数：同一层 5 个节点，两种口径分别给什么 ===== */
  it('comnet 同层 5 个节点：旧口径 4 个第一次点击会落进"收起"，新口径 5 个都是"展开"', () => {
    const kids = comnetLayer();

    /* 旧口径 = 挂载时照抄数据里的 expanded */
    const oldMounted = kids.map((k) => k.expanded !== false);
    const oldFirstClick = oldMounted.map((expanded) => (expanded ? 'collapse(画面零变化)' : 'expand'));
    expect(oldMounted.filter(Boolean).length).toBe(4);                      // 4 个带 true
    expect(oldFirstClick.filter((x) => x.startsWith('collapse')).length).toBe(4);

    /* 新口径 = 子树留在 pending ⇒ 收起 */
    const newMounted = kids.map((k) => rule.mountedExpanded(k));
    const newFirstClick = newMounted.map((expanded) => (expanded ? 'collapse' : 'expand'));
    expect(newMounted.every((e) => e === false)).toBe(true);
    expect(newFirstClick.every((x) => x === 'expand')).toBe(true);          // 5/5 第一次点击就是展开

    /* 而且 5/5 都该有钮（旧补丁下按钮是否出现取决于"这一轮有没有走到补丁"） */
    expect(kids.every((k) => rule.shouldShowExpander(0, true))).toBe(true);
    expect(kids.map((k) => rule.expanderText(false))).toEqual(['+', '+', '+', '+', '+']);
  });
});
