/* ============================================================
 * tests/ui-fix-judge.test.js —— 「浮层化后画布变宽」判据的三态自检（2026-11-06）
 * 守的是一条纪律：**读不到 railWidth 一律记未验证，绝不当通过**；落地后按 1032 判。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { judgeUifix, DEFAULT_MIN } = require('../scripts/smoke/ui-fix-judge.js');

describe('UI 三修① 判据：railWidth === 0 且 画布 ≥1032 才算过', () => {
  it('改前现状（rail=30、画布 1004）⇒ 未验证，并写出差 28px', () => {
    const r = judgeUifix({ canvasW: 1004, railWidth: 30 });
    expect(r.verdict).toBe('unverified');
    expect(r.ok).toBe(false);
    expect(r.gap).toBe(28);
    expect(r.why).toMatch(/差 28px/);
  });

  it('railWidth 读不到 ⇒ 未验证（**不许**当通过）', () => {
    expect(judgeUifix({ canvasW: 1034, railWidth: undefined }).verdict).toBe('unverified');
    expect(judgeUifix({ canvasW: 1034, railWidth: null }).verdict).toBe('unverified');
  });

  it('浮层化落地（rail=0、画布 1034）⇒ PASS', () => {
    const r = judgeUifix({ canvasW: 1034, railWidth: 0 });
    expect(r.verdict).toBe('pass');
    expect(r.ok).toBe(true);
    expect(r.gap).toBe(0);
  });

  it('浮层化落地但画布只到 1004 ⇒ FAIL（差 28px，要点名）', () => {
    const r = judgeUifix({ canvasW: 1004, railWidth: 0 });
    expect(r.verdict).toBe('fail');
    expect(r.why).toMatch(/差 28px/);
  });

  it('边界：正好 1032 ⇒ PASS；1031 ⇒ FAIL', () => {
    expect(judgeUifix({ canvasW: 1032, railWidth: 0 }).verdict).toBe('pass');
    expect(judgeUifix({ canvasW: 1031, railWidth: 0 }).verdict).toBe('fail');
  });

  it('可传自定义阈值（换窗口尺寸时用）', () => {
    expect(judgeUifix({ canvasW: 1100, railWidth: 0, minWidth: 1101 }).verdict).toBe('fail');
    expect(judgeUifix({ canvasW: 1101, railWidth: 0, minWidth: 1101 }).verdict).toBe('pass');
    expect(DEFAULT_MIN).toBe(1032);
  });
});
