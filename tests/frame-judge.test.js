/* ============================================================
 * tests/frame-judge.test.js —— 真帧判据的判别力（2026-11-06 假证据案例的回归锁）
 * 三个"曾经会绿"的形态，必须红：① 全空白（412 B）② 裁错区域 ③ 图形成不了（bar 无柱 / pie 无扇）
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { judgeFrame } = require('../scripts/vision/frame-judge.js');

const TARGET = { left: 100, top: 200, width: 320, height: 200 };

describe('真帧判据：裁到目标 + 成形（不许只看"文件在 + 墨迹比"）', () => {
  it('正常一帧 ⇒ 绿（矩形对得上、柱数 3）', () => {
    const r = judgeFrame({ shotRect: TARGET, targetRect: TARGET, counts: { bar: 3 }, inkRatio: 0.05 });
    expect(r.ok).toBe(true);
    expect(r.why).toBe('');
    expect(r.checks.inkRatio).toBe(0.05);      // 只回报，不参与判定
  });

  it('① 全空白（412 B 那种）⇒ 红：图形元素计数为 0', () => {
    const r = judgeFrame({ shotRect: TARGET, targetRect: TARGET, counts: { shape: 0 }, inkRatio: 0 });
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/图形元素没成形/);
    expect(r.why).toMatch(/shape=0/);
  });

  it('② 裁错区域（05/08/09 裁同一片）⇒ 红：点名两个矩形', () => {
    const shot = { left: 100, top: 200, width: 320, height: 120 };   // 高度裁短了（节点压盖）
    const r = judgeFrame({ shotRect: shot, targetRect: TARGET, counts: { bar: 3 }, inkRatio: 0.06 });
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/不是目标节点/);
    expect(r.why).toMatch(/320/);             // 两个矩形都进了报文
  });

  it('③ bar 无柱 / pie 无扇 ⇒ 红：缺哪一类、差几件要点名', () => {
    const r = judgeFrame({ shotRect: TARGET, targetRect: TARGET, counts: { bar: 0, sector: 0 }, inkRatio: 0.08 });
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/bar=0/);
    expect(r.why).toMatch(/sector=0/);
  });

  it('墨迹比再高也不能单独定阳（计数没给 ⇒ 红）', () => {
    const r = judgeFrame({ shotRect: TARGET, targetRect: TARGET, counts: {}, inkRatio: 0.6 });
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/计数一项都没给/);
  });

  it('容差：±2px 内算对得上，±3px 判红', () => {
    const near = { left: 102, top: 200, width: 320, height: 200 };
    expect(judgeFrame({ shotRect: near, targetRect: TARGET, counts: { bar: 1 } }).ok).toBe(true);
    const far = { left: 103, top: 200, width: 320, height: 200 };
    expect(judgeFrame({ shotRect: far, targetRect: TARGET, counts: { bar: 1 } }).ok).toBe(false);
    expect(judgeFrame({ shotRect: far, targetRect: TARGET, counts: { bar: 1 }, tol: 3 }).ok).toBe(true);
  });
});
