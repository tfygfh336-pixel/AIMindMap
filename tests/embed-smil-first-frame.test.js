/* ============================================================
 * tests/embed-smil-first-frame.test.js —— SVG 动画块的「首帧兜底 + 导出冻结」判据
 * ------------------------------------------------------------
 * 卡 `tmw4yybqz`。三条判据，各有各的坏法：
 *   ① `prefers-reduced-motion` 时只 `pauseAnimations()`、不 `setCurrentTime(0)` ⇒ 可能停在**动画中途**
 *      （甚至空白帧）—— "降级成静态"变成了"降级成白块"。
 *   ② 导出前不冻结 ⇒ `capturePage` 可能拿到"还没画出来"的一帧（空白）。
 *   ③ 冻结后不恢复（或恢复时没按 reduced 档回到首帧）⇒ 用户看到动画永远停住。
 *
 * 这里用**假 window/document 装 IIFE**（与 tests/embed-layered-slots.test.js 同一套取法），
 * 真的 SMIL 渲染由 Chrome 真帧（.review/20261107-SVG首帧/）验；本文件只钉**调用序与读数**。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const SRC = fs.readFileSync(path.resolve('renderer', 'embed-block.js'), 'utf8');

function makeSvg() {
  const calls = [];
  const attrs = {};
  const svg = {
    calls, attrs,
    pauseAnimations() { calls.push('pause'); },
    unpauseAnimations() { calls.push('unpause'); },
    setCurrentTime(t) { calls.push('time:' + t); },
    setAttribute(k, v) { attrs[k] = String(v); },
    removeAttribute(k) { delete attrs[k]; }
  };
  return svg;
}

function boot(reduce) {
  const svg = makeSvg();
  const doc = {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: (sel) => (String(sel).indexOf('svg') >= 0 ? [svg] : []),
    createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, addEventListener() {} }),
    createElementNS: () => ({ style: {}, setAttribute() {}, appendChild() {}, addEventListener() {} }),
    body: { appendChild() {} },
    documentElement: { getAttribute: () => null }
  };
  const win = {
    MM: {},
    document: doc,
    matchMedia: (q) => ({ matches: reduce && /reduced-motion/.test(q), addEventListener() {} })
  };
  win.window = win;
  new Function('window', 'document', SRC)(win, doc);
  return { MM: win.MM, svg };
}

describe('SVG 动画块：首帧兜底与导出冻结', () => {
  it('reduced-motion：先 setCurrentTime(0) 再 pause，并写 data-mm-smil-frame=0', () => {
    const { MM, svg } = boot(true);
    const n = MM.embedSyncSmil();
    expect(n).toBe(1);
    expect(svg.calls).toEqual(['time:0', 'pause']);       // 顺序是判据：先回 0 再停
    expect(svg.attrs['data-mm-smil']).toBe('paused');
    expect(svg.attrs['data-mm-smil-frame']).toBe('0');
  });

  it('正常档：恢复播放并摘掉"首帧"标记', () => {
    const { MM, svg } = boot(false);
    svg.attrs['data-mm-smil-frame'] = '0';
    MM.embedSyncSmil();
    expect(svg.calls).toEqual(['unpause']);
    expect(svg.attrs['data-mm-smil']).toBe('running');
    expect('data-mm-smil-frame' in svg.attrs).toBe(false);
  });

  it('导出冻结：只 pause（保持在当前帧），不回 0，并打 data-mm-smil-shot=1', () => {
    const { MM, svg } = boot(false);
    const n = MM.embedFreezeSmil();
    expect(n).toBe(1);
    expect(svg.calls).toEqual(['pause']);                 // 不能出现 time:0（那会把画面拉回首帧）
    expect(svg.attrs['data-mm-smil-shot']).toBe('1');
  });

  it('导出后恢复：正常档 unpause；reduced 档回到首帧并暂停', () => {
    const normal = boot(false);
    normal.svg.attrs['data-mm-smil-shot'] = '1';
    normal.MM.embedResumeSmil();
    expect(normal.svg.calls).toEqual(['unpause']);
    expect('data-mm-smil-shot' in normal.svg.attrs).toBe(false);

    const reduced = boot(true);
    reduced.MM.embedResumeSmil();
    expect(reduced.svg.calls).toEqual(['time:0', 'pause']);
    expect(reduced.svg.attrs['data-mm-smil-frame']).toBe('0');
  });
});
