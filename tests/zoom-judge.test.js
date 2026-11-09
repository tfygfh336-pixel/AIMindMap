/* ============================================================
 * tests/zoom-judge.test.js —— 判据自己的单测（含**反例**：摘掉 transform 必须红）
 * ------------------------------------------------------------
 * 背景：域 01「zoom 只落在视图层」这条判据换过三版（读 style 字符串 / 量包围盒 / 读 fdViewState），
 * 每版都因为"判据藏在冒烟域字符串里、没法被单测证明"而重犯同一类错（读到空串就假红，
 * 或干脆放宽成"没有 scale 层也算过"）。现在判据是纯函数 `scripts/smoke/zoom-judge.js`，
 * 这里钉住它的**判别力**：正常必过、四种坏值必红，尤其是"transform 被摘掉"这一条 ——
 * 那是本次真回归的形态，判据不许对它放行。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { judgeZoom } = require('../scripts/smoke/zoom-judge.js');

/** 正常态：scale(3) 落在两层、没滚动、还原后居中 */
const good = () => ({
  zoom: 3,
  scaledCount: 2,
  layers: [
    { from: 'canvas.jsmind', tf: 'translate(-458.5px, -685px) scale(3)' },
    { from: 'jmnodes', tf: 'translate(-458.5px, -685px) scale(3)' }
  ],
  scrollLeft: 0,
  scrollTop: 0,
  centered: true
});

describe('zoom 判据：正常态', () => {
  it('两层都带 scale(3)、scroll=0、居中 ⇒ 过', () => {
    const r = judgeZoom(good());
    expect(r.ok).toBe(true);
    expect(r.why).toBe('');
  });
});

describe('zoom 判据：反例（一律必红，不许放宽）', () => {
  it('**摘掉 transform**（真回归的形态）⇒ 红，且点名"没有任何视图层带 scale(3)"', () => {
    const bad = goodeleted();
    const r = judgeZoom(bad);
    expect(r.ok).toBe(false);
    expect(r.why).toContain('没有任何视图层带 scale(3)');
  });

  it('层还在但 tf 是空串（赋值被浏览器丢弃）⇒ 红', () => {
    const bad = good();
    bad.scaledCount = 0;
    bad.layers = [{ from: 'canvas.jsmind', tf: '' }, { from: 'jmnodes', tf: '' }];
    const r = judgeZoom(bad);
    expect(r.ok).toBe(false);
    expect(r.why).toContain('(空)');
  });

  it('zoom 不是 3 ⇒ 红', () => {
    const bad = good();
    bad.zoom = 2;
    const r = judgeZoom(bad);
    expect(r.ok).toBe(false);
    expect(r.why).toContain('期望 3');
  });

  it('缩放退化成滚动（scroll≠0）⇒ 红', () => {
    const bad = good();
    bad.scrollLeft = 12;
    const r = judgeZoom(bad);
    expect(r.ok).toBe(false);
    expect(r.why).toContain('退化成滚动');
  });

  it('还原视图后根节点没居中 ⇒ 红', () => {
    const bad = good();
    bad.centered = false;
    const r = judgeZoom(bad);
    expect(r.ok).toBe(false);
    expect(r.why).toContain('没有回到面板中心');
  });

  it('空输入 / 全 undefined ⇒ 红（读不到就是没证据，不默认通过）', () => {
    expect(judgeZoom().ok).toBe(false);
    expect(judgeZoom({}).ok).toBe(false);
  });
});

/** 「摘掉 transform」的构造：层仍在白名单里，但没人带 scale(3) */
function goodeleted() {
  const o = good();
  o.scaledCount = 0;
  o.layers = [
    { from: 'canvas.jsmind', tf: '(空)' },
    { from: 'jmnodes', tf: '(空)' }
  ];
  return o;
}

/* 【2026-11-07 补强】取样容器不是 overflow:hidden ⇒ 必红。
 * 理由：`scroll=0` 这一格在 overflow:hidden 的容器上**恒真**（永远滚不动），
 * 单看它就等于没判 —— 必须同时钉住"容器不许是可滚动的那种"。 */
describe('zoom 判据：滚动容器不许退化成可滚动', () => {
  it('容器 overflow-y=auto ⇒ 红', () => {
    const bad = {
      zoom: 3, scaledCount: 2,
      layers: [{ from: 'canvas.jsmind', tf: 'scale(3)' }, { from: 'jmnodes', tf: 'scale(3)' }],
      scrollLeft: 0, scrollTop: 0, centered: true, overflowY: 'auto'
    };
    const r = judgeZoom(bad);
    expect(r.ok).toBe(false);
    expect(r.why).toContain('overflow-y=auto');
  });

  it('容器 overflow-y=hidden（真实形态）⇒ 过', () => {
    const good = {
      zoom: 3, scaledCount: 2,
      layers: [{ from: 'canvas.jsmind', tf: 'scale(3)' }, { from: 'jmnodes', tf: 'scale(3)' }],
      scrollLeft: 0, scrollTop: 0, centered: true, overflowY: 'hidden'
    };
    expect(judgeZoom(good).ok).toBe(true);
  });
});
