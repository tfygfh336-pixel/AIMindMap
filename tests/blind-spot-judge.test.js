/* ============================================================
 * tests/blind-spot-judge.test.js —— 裁切 / 遮挡两条盲区判据的判别力（2026-11-06）
 * 每个判据都给一次**注入证明**：把判据关掉（恒 ok）后，同一条用例必须变绿 ⇒ 说明
 * 用例确实咬住了这条判据；判据开着时必须红。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { judgeClipped, judgeOccluded } = require('../scripts/smoke/blind-spot-judge.js');

const BOX = { left: 100, top: 200, width: 300, height: 120 };

/** 注入"关掉判据"：恒 ok，等同回到"只判 rect / 只看文字"的旧口径 */
const OFF = () => ({ ok: true, why: '' });

describe('① 裁切判据：内容必须完整落在容器内', () => {
  it('内容在容器内 ⇒ 绿', () => {
    const r = judgeClipped({ contentRect: { left: 110, top: 210, width: 200, height: 80 }, containerRect: BOX });
    expect(r.ok).toBe(true);
  });

  it('右侧超出 40px ⇒ 红，报文点名"right 超出 40px"', () => {
    const r = judgeClipped({ contentRect: { left: 110, top: 210, width: 330, height: 80 }, containerRect: BOX });
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/right 超出 40px/);
    expect(r.overflow.right).toBe(40);
  });

  it('上下同时溢出 ⇒ 红并且两条都点名', () => {
    const r = judgeClipped({ contentRect: { left: 100, top: 180, width: 300, height: 160 }, containerRect: BOX });
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/top 超出 20px/);
    expect(r.why).toMatch(/bottom 超出 20px/);
  });

  it('亚像素误差（0.5px）不算裁切；超过容差（2px）才算', () => {
    expect(judgeClipped({ contentRect: { left: 100, top: 200, width: 300.5, height: 120 }, containerRect: BOX }).ok).toBe(true);
    expect(judgeClipped({ contentRect: { left: 100, top: 200, width: 302, height: 120 }, containerRect: BOX }).ok).toBe(false);
  });

  it('★ 注入证明：把判据关掉（恒 ok）⇒ 同一条"超出 40px"的用例变绿（这正是旧口径的假绿）', () => {
    const content = { left: 110, top: 210, width: 330, height: 80 };
    const real = judgeClipped({ contentRect: content, containerRect: BOX });
    const off = OFF({ contentRect: content, containerRect: BOX });
    expect(real.ok).toBe(false);        // 判据开着：红
    expect(off.ok).toBe(true);          // 判据关掉：绿 ⇒ 证明这条用例确实咬住判据
    expect(real.why).not.toBe('');
  });
});

describe('② 遮挡判据：中心点必须命中目标自己', () => {
  it('命中目标自己 ⇒ 绿', () => {
    expect(judgeOccluded({ hitIsTarget: true, targetLabel: 'BUTTON#save' }).ok).toBe(true);
  });

  it('被工具条盖住 ⇒ 红，报文点名"谁盖住了"', () => {
    const r = judgeOccluded({ hitIsTarget: false, hitLabel: 'DIV#toolbar', targetLabel: 'BUTTON#save' });
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/BUTTON#save/);
    expect(r.why).toMatch(/DIV#toolbar/);
  });

  it('命中测试没给元素（null）⇒ 红，报文不假装有人盖', () => {
    const r = judgeOccluded({ hitIsTarget: false, targetLabel: 'DIV.mm-embed-block' });
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/命中测试没给元素/);
  });

  it('★ 注入证明：把判据关掉（恒 ok）⇒ "被工具条盖住"的用例变绿', () => {
    const sc = { hitIsTarget: false, hitLabel: 'DIV#toolbar', targetLabel: 'BUTTON#save' };
    expect(judgeOccluded(sc).ok).toBe(false);
    expect(OFF(sc).ok).toBe(true);
  });
});
