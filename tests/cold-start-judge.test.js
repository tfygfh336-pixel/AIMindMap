/* ============================================================
 * tests/cold-start-judge.test.js —— 冷启动四条件的两向判别力（卡 tmw94dvz8）
 * 守的盲区：wireUI() 里给已删除的按钮绑事件 ⇒ 初始化中断 ⇒ 下拉空/树空/画布白，
 * 而冒烟域 71 走 MM.expandAll() 不经过 wireUI ⇒ 一直绿。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { judge } = require('../scripts/cold-start-judge.js');
const orphan = require('../scripts/orphan-selectors.js');

describe('冷启动四条件：全满足才算过', () => {
  it('正例：options 3 / jmnode 12 / status 有字 / error 0 ⇒ PASS', () => {
    const r = judge({ options: 3, nodes: 12, statusText: '已加载：comnet', errors: 0 });
    expect(r.ok).toBe(true);
    expect(r.fails).toEqual([]);
  });

  it('反例（今晚的白板）：options 0 / nodes 0 / status 空 / error 1 ⇒ FAIL 且四条都点名', () => {
    const r = judge({ options: 0, nodes: 0, statusText: '', errors: 1 });
    expect(r.ok).toBe(false);
    expect(r.fails.length).toBe(4);
    expect(r.text).toContain('#project-select');
    expect(r.text).toContain('jmnode');
  });

  it('边界：options 只有 1 项（只剩"（无项目）"占位）⇒ FAIL', () => {
    expect(judge({ options: 1, nodes: 5, statusText: 'ok', errors: 0 }).ok).toBe(false);
  });

  it('边界：jmnode 0（画布全白但下拉正常）⇒ FAIL', () => {
    const r = judge({ options: 5, nodes: 0, statusText: 'ok', errors: 0 });
    expect(r.ok).toBe(false);
    expect(r.text).toContain('画布 jmnode');
  });

  it('读不到（errors = -1，钩子没装上）⇒ 不许算通过', () => {
    expect(judge({ options: 3, nodes: 8, statusText: 'ok', errors: -1 }).ok).toBe(false);
  });
});

describe('孤儿选择器：按 id 取元素必须真的存在', () => {
  it('真仓现跑：没有"没兜底"的孤儿', () => {
    const r = orphan.run();
    expect(r.risky).toEqual([]);
    expect(r.refs).toBeGreaterThan(100);
  });

  it('反例：给已删除的 `#btn-expand` 绑事件 ⇒ 必须被报成孤儿（没兜底）', () => {
    const src = "document.getElementById('btn-not-exist-xyz').addEventListener('click', () => {});";
    const refs = orphan.jsIdRefs(src);
    expect(refs.length).toBe(1);
    expect(refs[0].id).toBe('btn-not-exist-xyz');
    expect(refs[0].fallback).toBe(false);
  });

  it('正例：同名取元素但带兜底 ⇒ 不报 risky', () => {
    const src = "const b = document.getElementById('btn-not-exist-xyz');\nif (b) b.addEventListener('click', () => {});";
    const refs = orphan.jsIdRefs(src);
    expect(refs[0].fallback).toBe(true);
  });
});
