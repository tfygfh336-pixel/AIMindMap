/* 侧栏折叠把手：可点 + 位置跟随折叠态 + 不抢点击（卡 tmw8nz6gy 的**继任判据**）
 *
 * 【tmwncza51】为什么换锚点：
 *   原判据钉的是 `renderer/app-core.js` 里 `#dsh-side-float` 那段（浮动 ➖/❌ + 透明热区 zone3）。
 *   那段实现已被 `4ecbf10`「一批收口：菜单行自绘 + 侧栏按钮方案A」整段替换 —— 现在侧栏把手是
 *   `renderer/dsh-in-flow.js` 的 `#dsh-in-flow-fold`，落位唯一实现是 `placeHandle()`。
 *   （`git log -S "dsh-side-float" -- renderer/app-core.js` 只剩 4ecbf10 这一条 ⇒ 代码里已无该符号。）
 *   ⇒ 源码级判据必须跟着**当前实现**走，否则测的是一段不存在的代码（段为空 ⇒ 永远红）。
 *   判据的**意图**没变，仍是这三条：
 *     ① 把手自身接收指针（不靠一层透明热区放行，也不许 pointer-events:none）；
 *     ② 位置随折叠态换：折叠 ⇒ 贴画布右缘垂直居中；展开 ⇒ 贴侧栏列左缘；
 *     ③ 不抢点击：旁边的拖宽手柄只占 2px 命中带；把手 z-index 取 640（低于菜单那一档）。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (rel) => fs.readFileSync(path.resolve(rel), 'utf8').replace(/\r\n/g, '\n');
const SRC = read(path.join('renderer', 'dsh-in-flow.js'));

/** `[a, b)` 之间那一段；定位失败返回 ''（让判据红，绝不静默跳过） */
function between(src, aMark, bMark) {
  const a = src.indexOf(aMark);
  if (a < 0) return '';
  const b = src.indexOf(bMark, a + aMark.length);
  if (b < 0) return '';
  return src.slice(a, b);
}

const place = between(SRC, 'function placeHandle(', 'function applyCollapsed(');

describe('侧栏折叠把手：可点 + 位置 + 不抢点击', () => {
  it('① 把手自身接收指针（有 cursor:pointer，且没有 pointer-events:none）', () => {
    expect(place.length, '找不到 placeHandle 那一段').toBeGreaterThan(200);
    expect(place).toContain('cursor:pointer');
    expect(place).not.toMatch(/pointer-events\s*:\s*none/);
  });

  it('② 折叠 ⇒ 贴画布右缘垂直居中；展开 ⇒ 贴侧栏列左缘', () => {
    expect(place, '折叠态必须贴右缘').toContain('right:6px');
    expect(place, '折叠态必须垂直居中').toContain('top:50%');
    expect(place, '折叠态必须用 translateY 居中').toContain('transform:translateY(-50%)');
    expect(place, '展开态必须贴列左缘').toContain('left:-9px');
    /* 折叠挂 body、展开挂列——两种父节点由这里决定，别处不许再摆一次 */
    expect(place).toContain('document.body.appendChild(foldBtn)');
    expect(place).toContain('col.appendChild(foldBtn)');
  });

  it('③ 不抢点击：拖宽手柄只占 2px 命中带；把手 z-index 取 640', () => {
    const grip = between(SRC, 'grip = document.createElement', 'col.appendChild(el)');
    expect(grip.length, '找不到拖宽手柄那一段').toBeGreaterThan(100);
    expect(grip, '手柄命中带必须收窄到 2px（否则折叠按钮会被擦到）').toContain('width:2px');
    expect(place, '把手层级取 640（高于画布、低于菜单）').toContain('z-index:640');
  });
});
