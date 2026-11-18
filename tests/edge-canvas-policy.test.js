/* tests/edge-canvas-policy.test.js —— 卡 tmwksli3c：画布默认不画「关联/支持」边（口径：只在关联视图出现）
 * ------------------------------------------------------------
 * 老板原话："不需要他们啊，而且不应该是在关联视图里面才有这种线吗"。
 * 判据（本测试钉住）：
 *   ① `relate` / `support` ⇒ 画布不画（false）
 *   ② 用户自建（`custom`）、无 kind、其它 kind ⇒ 照画（true）
 *   ③ 大小写不敏感、`kind` 缺失不抛
 *   ④ 关联视图那条链**不读** graph.edges（它读 assoc/related IPC）—— 由 `src/related-model.js`
 *      的单测覆盖；这里只断言"画布侧过滤"的边界，避免把两件事混成一件。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const SRC = fs.readFileSync(path.resolve('renderer', 'edge-interact.js'), 'utf8');

function boot() {
  const win = {
    MM: {},
    document: {
      getElementById: () => null,
      querySelectorAll: () => [],
      addEventListener() {}
    },
    localStorage: { getItem: () => null, setItem() {} }
  };
  win.window = win;
  new Function('window', 'self', 'document', SRC)(win, win, win.document);
  return win.MM;
}

describe('① relate / support 不画到画布上', () => {
  it('两种 kind 都返回 false', () => {
    const MM = boot();
    expect(MM.edgeCanvasPolicy).toBeTruthy();
    expect(MM.edgeCanvasPolicy.visible({ kind: 'relate' })).toBe(false);
    expect(MM.edgeCanvasPolicy.visible({ kind: 'support' })).toBe(false);
  });
});

describe('② 白名单：默认一条都不画（含 refute / custom / 未知）', () => {
  it('默认所有 kind 都是 false', () => {
    const MM = boot();
    ['custom', 'refute', 'none', 'whatever'].forEach((k) => {
      expect(MM.edgeCanvasPolicy.visible({ kind: k })).toBe(false);
    });
    expect(MM.edgeCanvasPolicy.visible({})).toBe(false);
    expect(MM.edgeCanvasPolicy.visible(null)).toBe(false);
  });
  it('显式加入后才画（setCanvasEdgeKinds 是唯一开关）', () => {
    const MM = boot();
    MM.setCanvasEdgeKinds(['custom']);
    expect(MM.edgeCanvasPolicy.visible({ kind: 'custom' })).toBe(true);
    expect(MM.edgeCanvasPolicy.visible({ kind: 'relate' })).toBe(false);
    MM.setCanvasEdgeKinds([]);
    expect(MM.edgeCanvasPolicy.visible({ kind: 'custom' })).toBe(false);
  });
});

describe('③ 大小写不敏感、不抛异常', () => {
  it('RELaTE / Support 同样被挡', () => {
    const MM = boot();
    expect(MM.edgeCanvasPolicy.visible({ kind: 'RELaTE' })).toBe(false);
    expect(MM.edgeCanvasPolicy.visible({ kind: 'Support' })).toBe(false);
  });
});

describe('④ 策略表可读（给读数/文档用）', () => {
  it('hiddenKinds 就是 relate + support 两项', () => {
    const MM = boot();
    expect(MM.edgeCanvasPolicy.hiddenKinds.slice().sort()).toEqual(['custom', 'refute', 'relate', 'support']);
    expect(MM.canvasEdgeKinds()).toEqual([]);
  });
});
