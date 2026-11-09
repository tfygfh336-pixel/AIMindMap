/* ============================================================
 * tests/cull-plan-5k.test.js —— 「大图只加载可见部分」的**纯函数读数**（卡 tmw503qph #3）
 * ------------------------------------------------------------
 * 起不了 Electron 也能判"挂载数是不是只跟可见数同阶"：
 * `renderer/viewport-cull.js` 里 `planCull(items, win, always)` 是**零 DOM 的纯函数**，
 * 它返回的 `mount[]` 就是"该挂哪些 id"。这里把真函数抠出来，喂一棵 5k 的合成树 + 一个视口窗口，
 * 数 mount / culled / inWindow —— 与老板给的基线（5k：可见 715 / 挂载 23）同一口径的量。
 * 像素级读数仍由冒烟域 67 给（需 Electron）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'renderer', 'viewport-cull.js'), 'utf8');

function pick(name) {
  const start = SRC.indexOf('  function ' + name + '(');
  expect(start).toBeGreaterThan(0);
  const end = SRC.indexOf('\n  }\n', start);
  expect(end).toBeGreaterThan(start);
  return SRC.slice(start, end + 4);
}
function build() {
  const code = [pick('rectHits'), pick('viewportWindow'), pick('planCull')].join('\n');
  const factory = new Function('var ROOT_ID = \'root\';' + code + '\n    return { planCull: planCull, viewportWindow: viewportWindow, rectHits: rectHits };');
  return factory();
}

/** 合成 5k 夹具：每分支 1 父 + 6 子（与域 67 的 makeFixture 同形），竖向排布 */
function items5k(n) {
  const items = [];
  items.push({ id: 'root', visible: true, vbox: { left: 0, top: 0, w: 120, h: 40 } });
  let y = 80;
  for (let i = 0; i < n; i++) {
    items.push({ id: 'c' + i, visible: true, vbox: { left: 200, top: y, w: 120, h: 40 } });
    for (let j = 0; j < 6; j++) {
      items.push({ id: 'n' + i + '_' + j, visible: true, vbox: { left: 400 + j * 40, top: y + j * 20, w: 100, h: 30 } });
    }
    y += 200;
  }
  return items;
}

describe('视口裁剪：5k 大图只挂可见（纯函数真跑）', () => {
  it('5k 节点：mount 只 = 窗口内 + root，culled 占绝大多数（比值与基线同阶）', () => {
    const { planCull, viewportWindow } = build();
    const items = items5k(714);
    const total = items.length;
    expect(total).toBe(1 + 714 * 7);
    /* 视口 1200×800、无平移缩放 ⇒ 逻辑窗口 = 屏幕窗口 */
    const win = viewportWindow({ width: 1200, height: 800 }, { x: 0, y: 0, s: 1 }, 0.15);
    const r = planCull(items, win, null, {});
    expect(r.mount.length).toBeLessThan(total * 0.02);      // 挂载数 < 总数 2%
    expect(r.culled.length).toBe(total - r.mount.length);
    expect(r.mount.indexOf('root')).toBe(0);                // 容器根永远挂
    /* 判据与域 67 ② 同一条：挂载/窗口内 ≤ 1.5 */
    const ratio = r.inWindow ? r.mount.length / r.inWindow : 99;
    expect(ratio).toBeLessThanOrEqual(1.5);
  });

  it('窗口外的一律不挂；窗口内的一个不漏（正确性：不是"少挂"换来的快）', () => {
    const { planCull, viewportWindow, rectHits } = build();
    const items = items5k(60);
    const win = viewportWindow({ width: 1200, height: 800 }, { x: 0, y: 0, s: 1 }, 0);
    const r = planCull(items, win, null, {});
    const mounted = new Set(r.mount);
    items.forEach((it) => {
      const inWin = it.id === 'root' || rectHits(it.vbox, win);
      if (inWin) expect(mounted.has(it.id)).toBe(true);      // 可见的必须挂上
      if (!inWin) expect(mounted.has(it.id)).toBe(false);    // 不可见的必须没挂
    });
  });
});
