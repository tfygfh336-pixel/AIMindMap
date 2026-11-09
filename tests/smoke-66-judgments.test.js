/* ============================================================
 * tests/smoke-66-judgments.test.js —— 域 66（设备框 + 块参与布局）的**形状锁**
 * ------------------------------------------------------------
 * 它守的不是"这条断言跑绿了"，而是"这条断言还照原样存在"：
 *   · 把 ② 的判据从"量两个节点的真矩形"改成"读一个布尔"（那就再也抓不到'邻居被压'）；
 *   · 把 ③ 删掉（删块不撤足迹 = 节点永远"块那么大"的永态，谁也不会发现）；
 *   · 把 ④ 的"换项目再回来"删掉（`slots`/`id` 在序列化里被丢掉这种坏法**只有重开才现形**）。
 * 还有两条**踩过的坑**写成断言：
 *   · ② 判据**不能**用"中心距 ≥ 块高"（中心距天然 = 两半高之和 + vspace，比块高小是对的）；
 *   · 域号必须是 66（65 被「粘贴折叠」占了，撞号会让 `SMOKE_ONLY=65` 跑到别人的域上）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const FILE = path.resolve('scripts/smoke/66-device-box.js');
const CODE = fs.readFileSync(FILE, 'utf8');
const LIST = require(FILE);

describe('域 66 ①：四条断言都在，顺序稳定', () => {
  it('恰好 4 条，依次是"画出来 / 让位 / 删块撤回 / 落盘往返"', () => {
    expect(Array.isArray(LIST)).toBe(true);
    expect(LIST.length).toBe(4);
    expect(LIST[0].name).toContain('①设备框画出来');
    expect(LIST[1].name).toContain('②块参与布局');
    expect(LIST[2].name).toContain('③删掉块');
    expect(LIST[3].name).toContain('④落盘往返');
    LIST.forEach((a) => expect(typeof a.run).toBe('function'));
  });

  it('夹具自述与夹具本身一致：4 个节点、n1 带 3 层 × 2 条、每格 2 行小字', () => {
    const fx = LIST.fixture;
    expect(fx.name).toBe('zz-smoke-66-device-box');
    expect(fx.asserts).toBe(LIST.length);
    const d = fx.data();
    expect((d.data.children || []).length + 1).toBe(fx.nodes);
    const box = d.data.children.filter((c) => c.id === 'n1')[0];
    expect(box.embed.kind).toBe('layered');
    expect(box.embed.layers.length).toBe(3);
    box.embed.layers.forEach((L) => {
      expect(L.items.length).toBe(2);
      L.items.forEach((it) => expect((it.slots || []).length).toBe(2));
    });
  });
});

describe('域 66 ②：判据手段不许退化', () => {
  it('②量的是**两个节点的真矩形**（`getBoundingClientRect`），不是某个布尔读数', () => {
    expect(CODE).toContain('getBoundingClientRect');
    expect(CODE).toContain('n2.top < n1.bottom');
    expect(CODE).toContain('n1.h < BOX_H');
  });

  it('②的中心距判据**不得**写成"≥ 块高"（那个口径是错的，已踩过一次）', () => {
    expect(CODE).not.toMatch(/n2\.cy - n1\.cy\)?\s*>=\s*BOX_H/);
    expect(CODE).toContain('gap <= 100');
  });

  it('③删块走的是产品入口 `MM.setNodeEmbed(id, null)`，并量"删前/删后"两帧', () => {
    expect(CODE).toContain('setNodeEmbed("n1"');
    expect(CODE).toContain('after.n1 && after.n1.h <= 60');
    expect(CODE).toContain('删块后宿主高');
  });

  it('④真的保存 + 真的换项目重开 + 从盘上读 slots/别名', () => {
    expect(CODE).toContain('window.MMApp.save()');
    expect(CODE).toContain('openProject("comnet")');
    expect(CODE).toContain('fs.readFileSync(fixtureFile()');
    expect(CODE).toContain('l-device,l-port,l-role');
  });

  it('域号是 66（65 已被「粘贴折叠」占用 —— 撞号会让 SMOKE_ONLY=65 跑错域）', () => {
    expect(path.basename(FILE, '.js')).toBe('66-device-box');
    expect(LIST.fixture.name).toBe('zz-smoke-66-device-box');
    expect(fs.existsSync(path.resolve('scripts/smoke/65-粘贴折叠.js'))).toBe(true);
  });
});
