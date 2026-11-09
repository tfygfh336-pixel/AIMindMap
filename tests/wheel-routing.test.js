/* 滚轮归属判定（卡 tmw589wkx）：四行语义 + 到边判定都要有单测。
 * 被测的是 renderer/wheel-routing.js 这对**纯判定**（不摸 DOM）。 */
'use strict';
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const file = path.join(__dirname, '..', 'renderer', 'wheel-routing.js');
global.self = global.self || {};
new Function('self', fs.readFileSync(file, 'utf8'))(global.self);
const route = (o) => global.self.MM.wheelRouteOf(o);

const container = { name: 'container' };
function block(o) {
  return Object.assign({
    classList: { contains: (c) => c === 'mm-embed-block' },
    parentElement: container
  }, o);
}

it('① 可滚动块内、往下还有余量 ⇒ scroll（不缩放）', () => {
  const b = block({ scrollTop: 100, clientHeight: 160, scrollHeight: 900, parentElement: container });
  expect(route({ ctrlKey: false, deltaY: 120, target: b, container })).toBe('scroll');
});

it('② 可滚动块内、已到底再往下 ⇒ swallow（不穿透缩放）', () => {
  const b = block({ scrollTop: 740, clientHeight: 160, scrollHeight: 900, parentElement: container });
  expect(route({ ctrlKey: false, deltaY: 120, target: b, container })).toBe('swallow');
});

it('②b 反向：已在顶部再往上 ⇒ swallow', () => {
  const b = block({ scrollTop: 0, clientHeight: 160, scrollHeight: 900, parentElement: container });
  expect(route({ ctrlKey: false, deltaY: -120, target: b, container })).toBe('swallow');
});

it('②c 反向：不在顶部往上 ⇒ scroll', () => {
  const b = block({ scrollTop: 200, clientHeight: 160, scrollHeight: 900, parentElement: container });
  expect(route({ ctrlKey: false, deltaY: -120, target: b, container })).toBe('scroll');
});

it('③ 不可滚动块内 ⇒ zoom', () => {
  const b = block({ scrollTop: 0, clientHeight: 160, scrollHeight: 160, parentElement: container });
  expect(route({ ctrlKey: false, deltaY: 120, target: b, container })).toBe('zoom');
});

it('④ Ctrl+滚轮：块内也始终 zoom', () => {
  const b = block({ scrollTop: 100, clientHeight: 160, scrollHeight: 900, parentElement: container });
  expect(route({ ctrlKey: true, deltaY: 120, target: b, container })).toBe('zoom');
});

it('⑤ 普通画布（不在块里）⇒ zoom', () => {
  const canvas = { classList: { contains: () => false }, parentElement: container };
  expect(route({ ctrlKey: false, deltaY: 120, target: canvas, container })).toBe('zoom');
});

it('判别力：把"到边"判成还能滚 ⇒ 单测会红（证明 ①/② 不是同一个分支）', () => {
  const b = block({ scrollTop: 740, clientHeight: 160, scrollHeight: 900, parentElement: container });
  expect(route({ ctrlKey: false, deltaY: 120, target: b, container })).not.toBe('scroll');
});
