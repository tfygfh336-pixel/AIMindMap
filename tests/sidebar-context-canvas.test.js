/**
 * tests/sidebar-context-canvas.test.js — 画布项目的**摘要档**（卡 tmwbpw2eq；入口按钮已于 2026-11-11 撤销）
 *
 * 【口径 2026-11-11】小窗 = `projects/` 下一个真实画布项目（`?mini=1&project=<name>`，宿主 `tmwbqqng5`）。
 * 整份项目不能把每个节点的正文都塞进对话 ⇒ 这里只产**摘要**：
 *   抬头（项目名 · 来源 + 总节点数 + 层数 + 根） + 层级分布（L0/L1/…） + 顶层主题清单 + 来源清单，
 *   上限 **40 个节点 / 3000 字**，超了写「已截断 N 个」。
 * 通道不在这里：接窗口时直接调 `MM.sendNodesToSidebar(ids)`（既有那条）。
 *
 * 三条用例 = 验收三档：**正常 / 空 / 超限**。
 */
import { describe, it, expect } from 'vitest';
import S from '../src/sidebar-context.js';

describe('buildCanvasProjectSidebarText：画布项目 → 摘要文本', () => {
  it('正常：抬头含项目名/来源/节点数/层数/根，给层级分布、顶层主题与来源清单', () => {
    const tree = {
      topic: '根主题',
      children: [
        { topic: '主题A', children: [{ topic: 'a1', children: [] }, { topic: 'a2', children: [] }] },
        { topic: '主题B', children: [{ topic: 'b1', children: [] }] }
      ]
    };
    const r = S.buildCanvasProjectSidebarText({ name: '演示项目', source: '小窗', sources: ['C:/x/报告.md'] }, tree);
    expect(r.total).toBe(6);
    expect(r.depth).toBe(3);
    expect(r.topics).toBe(2);
    expect(r.sources).toBe(1);
    expect(r.truncated).toBe(false);
    const lines = r.text.split('\n');
    expect(lines[0]).toBe('画布项目（演示项目 · 小窗）：6 个节点 · 3 层 · 根：根主题');
    expect(lines[1]).toBe('层级：L0=1 · L1=2 · L2=3');
    expect(r.text).toContain('来源：报告.md');
    expect(r.text).toContain('顶层主题（2）：');
    expect(r.text).toContain('- 主题A（2 个子节点）');
    expect(r.text).toContain('- 主题B（1 个子节点）');
    /* 护栏：不含 @、行首不为 / */
    lines.forEach((line) => {
      expect(line).not.toContain('@');
      expect(line.trimStart().startsWith('/')).toBe(false);
    });
  });

  it('空项目：空串 + 全 0（调用方据此响亮报"没有可送的内容"）', () => {
    const r = S.buildCanvasProjectSidebarText({ name: '空项目' }, { topic: '', children: [] });
    expect(r.text).toBe('');
    expect(r.total).toBe(0);
    expect(r.nodes).toBe(0);
    expect(S.buildCanvasProjectSidebarText('空项目', null).text).toBe('');
  });

  it('超限：40 个节点 / 3000 字两个上限都会触发，并写明"已截断 N 个"与整份总数', () => {
    /* 60 个顶层主题 ⇒ 节点数超 40 */
    const wide = { topic: '根', children: Array.from({ length: 60 }, (_, i) => ({ topic: '主题' + (i + 1), children: [] })) };
    const r = S.buildCanvasProjectSidebarText({ name: '宽项目' }, wide);
    expect(r.total).toBe(61);
    expect(r.truncated).toBe(true);
    expect(r.nodes).toBeLessThanOrEqual(S.CANVAS_MAX_NODES);
    expect(r.text).toContain('已截断');
    expect(r.text).toContain('整份共 61 个节点');
    expect(r.chars).toBeLessThanOrEqual(S.CANVAS_MAX_CHARS + 120);   // 截断说明那行之外不再增长

    /* 极长标题 ⇒ 字数上限触发 */
    const longTitle = '很长'.repeat(2000);
    const deep = { topic: '根', children: [{ topic: longTitle, children: [] }] };
    const d2 = S.buildCanvasProjectSidebarText({ name: '长标题' }, deep);
    expect(d2.truncated).toBe(true);
    expect(d2.chars).toBeLessThanOrEqual(S.CANVAS_MAX_CHARS + 120);
  });
});
