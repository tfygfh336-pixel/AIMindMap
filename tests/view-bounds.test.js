/* 缩放/平移边界（卡 tmw58opkh）：纯数学断言。
 * 真帧/手感读数在 .review/20261107-缩放边界/。 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
global.self = global.self || {};
new Function('self', fs.readFileSync(path.join(__dirname, '..', 'renderer', 'view-bounds.js'), 'utf8'))(global.self);
const VB = global.self.MM.viewBounds;

describe('① 缩放夹取 0.1–4.0', () => {
  it('下界：连续缩小停在 0.1（不弹窗、不越界）', () => {
    let v = { s: 1, x: 0, y: 0 };
    for (let i = 0; i < 60; i++) v = VB.zoomAt(v, 400, 300, 0.5);
    expect(v.s).toBe(0.1);
  });
  it('上界：连续放大停在 4.0', () => {
    let v = { s: 1, x: 0, y: 0 };
    for (let i = 0; i < 60; i++) v = VB.zoomAt(v, 400, 300, 2);
    expect(v.s).toBe(4);
  });
  it('非法值回落：NaN/负数 ⇒ 至少是 0.1，不会变成负缩放', () => {
    expect(VB.clampScale(NaN)).toBe(1);
    expect(VB.clampScale(-3)).toBe(0.1);
  });
});

describe('② 缩放到光标：世界点屏幕坐标不变', () => {
  it('放大 1.7 倍：锚点世界点位移 ≤ 0.0001px', () => {
    const v = { s: 1, x: 40, y: -20 };
    const px = 320, py = 180;
    const wx = (px - v.x) / v.s, wy = (py - v.y) / v.s;
    const v2 = VB.zoomAt(v, px, py, 1.7);
    const a = VB.toScreen(v, wx, wy), b = VB.toScreen(v2, wx, wy);
    expect(Math.abs(a.x - b.x)).toBeLessThan(0.0001);
    expect(Math.abs(a.y - b.y)).toBeLessThan(0.0001);
  });
  it('缩小 0.6 倍：同一锚点也不动', () => {
    const v = { s: 1.4, x: -90, y: 35 };
    const px = 640, py = 500;
    const wx = (px - v.x) / v.s, wy = (py - v.y) / v.s;
    const v2 = VB.zoomAt(v, px, py, 0.6);
    const a = VB.toScreen(v, wx, wy), b = VB.toScreen(v2, wx, wy);
    expect(Math.abs(a.x - b.x)).toBeLessThan(0.0001);
    expect(Math.abs(a.y - b.y)).toBeLessThan(0.0001);
  });
});

describe('④ 平移边界：内容至少保留 50% 视口', () => {
  const bbox = { x: 0, y: 0, w: 1000, h: 600 };
  const vw = 800, vh = 600;
  it('往右拖出界 ⇒ 夹回（内容左边缘不超过视口 50% 位置）', () => {
    const c = VB.clampTranslate({ s: 1, x: 5000, y: 0 }, bbox, vw, vh);
    const left = bbox.x * 1 + c.x;
    expect(left).toBeLessThanOrEqual(vw - vw * 0.5 + 0.001);
    expect(c.clampedX).toBe(true);
  });
  it('往下拖出界 ⇒ 夹回（内容上边缘不超过视口 50% 位置）', () => {
    const c = VB.clampTranslate({ s: 1, x: 0, y: 5000 }, bbox, vw, vh);
    const top = bbox.y * 1 + c.y;
    expect(top).toBeLessThanOrEqual(vh - vh * 0.5 + 0.001);
    expect(c.clampedY).toBe(true);
  });
  it('界内不动：x=0 时 clampedX=false', () => {
    const c = VB.clampTranslate({ s: 1, x: 0, y: 0 }, bbox, vw, vh);
    expect(c.clampedX).toBe(false);
    expect(c.clampedY).toBe(false);
  });
  it('内容比视口小 ⇒ 中心留在中间带（不会拖丢）', () => {
    const small = { x: 0, y: 0, w: 200, h: 100 };
    const c = VB.clampTranslate({ s: 1, x: 100000, y: 100000 }, small, vw, vh);
    const cx = small.x + small.w / 2 + c.x, cy = small.y + small.h / 2 + c.y;
    expect(cx).toBeGreaterThanOrEqual(vw * 0.25 - 1);
    expect(cx).toBeLessThanOrEqual(vw * 0.75 + 1);
    expect(cy).toBeGreaterThanOrEqual(vh * 0.25 - 1);
    expect(cy).toBeLessThanOrEqual(vh * 0.75 + 1);
  });
});
