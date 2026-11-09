/**
 * tests/images-position.test.js —— 图片自由位置 P1 的判据（2026-11-05，`tmw387669`）
 *
 * 老板拍板的口径（B 方案 · 只做 P1）：
 *   ① 只做 `x/y`，**百分比 0–100**（相对 `.fd-images-content`）；
 *   ② 只做拖动，不做尺寸；
 *   ③ 老数据无 `x/y` ⇒ 保持流式列表（"有 x/y 的进自由区，没有的留在下面"）；
 *   ④ 导出**显式降级**（html 按 (y,x) 排序 + 一句说明；不许静默丢字段）；
 *   ⑤ 判据五条：合法/非法契约、框宽变化相对位置不变、老项目一像素不挪、导出降级、拖动写回。
 *
 * 为什么一半是"读源码"：渲染层是 IIFE + jsdom 无排版（`offsetWidth` 恒 0），
 * 真帧那一条归冒烟；这里钉的是"结构契约"——两区混排、百分比、写回通道、导出排序。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

const SCHEMA = require('../src/schema.js');
const EXPORT = require('../src/export-html.js');
const DETAIL = strip(read('renderer/app-detail-content.js'));
const CSS = read('renderer/style.css');
const EXPORT_SRC = strip(read('src/export-html.js'));
const SCHEMA_SRC = strip(read('src/schema.js'));

const errsOf = (images) => {
  const errs = [];
  SCHEMA.validateNode({ id: 'a', topic: 'x', children: [], images }, (m) => errs.push(m));
  return errs;
};

describe('图片自由位置 P1 · ①契约（x/y 百分比，成对、0–100）', () => {
  it('合法 x/y（0–100 的数）⇒ 不报错', () => {
    expect(errsOf([{ file: 'assets/a.png', caption: 'c', x: 10, y: 20 }])).toEqual([]);
    expect(errsOf([{ file: 'assets/a.png', caption: 'c', x: 0, y: 100 }])).toEqual([]);
  });

  it('只写一个 ⇒ 响亮拒绝并点名成对', () => {
    const e = errsOf([{ file: 'assets/a.png', caption: 'c', x: 10 }]);
    expect(e.length).toBe(1);
    expect(e[0]).toContain('x/y 必须成对出现');
  });

  it('越界 / 非数字 ⇒ 拒绝并点名是哪个键、收到什么', () => {
    const e1 = errsOf([{ file: 'assets/a.png', caption: 'c', x: 10, y: 120 }]);
    expect(e1[0]).toContain('images[0].y 必须是 0–100 的数字');
    const e2 = errsOf([{ file: 'assets/a.png', caption: 'c', x: '10', y: 20 }]);
    expect(e2[0]).toContain('images[0].x 必须是 0–100 的数字');
  });

  it('老数据（无 x/y）⇒ 契约照旧通过（缺省 = 不写这两个键）', () => {
    expect(errsOf([{ file: 'assets/a.png', caption: 'c' }])).toEqual([]);
  });
});

describe('图片自由位置 P1 · ②框宽 380→560 相对位置不变（百分比，不是 px）', () => {
  it('渲染层写的是 left/top 百分比，且没有 px 坐标', () => {
    expect(DETAIL).toMatch(/style="left:' \+ clampPct\(img\.x\) \+ '%;top:' \+ clampPct\(img\.y\) \+ '%"/);
    expect(DETAIL).not.toMatch(/left:\s*'?\s*\+?\s*Math\.round\(img\.x\)\s*\+\s*'px/);
  });

  it('自由区高度用 aspect-ratio 锁死（y% 的含义不随框宽变）', () => {
    expect(CSS).toMatch(/\.fd-img-free\s*\{[^}]*aspect-ratio:\s*4\s*\/\s*3/);
    expect(CSS).toMatch(/\.fd-img-free[^}]*position:\s*relative/);
  });

  it('拖动以"区间矩形"为分母现算百分比（不读框宽常量）', () => {
    expect(DETAIL).toMatch(/\(\(e\.clientX - zr\.left\) \/ zr\.width\) \* 100/);
    expect(DETAIL).toMatch(/\(\(e\.clientY - zr\.top\) \/ zr\.height\) \* 100/);
  });
});

describe('图片自由位置 P1 · ③老项目一个像素都不挪（两区混排）', () => {
  it('渲染层按"有没有 x/y"分流，且流式分支保持原 `.img-block`（无 is-free）', () => {
    expect(DETAIL).toMatch(/imgHasPos/);
    expect(DETAIL).toMatch(/\(imgHasPos\(img\) \? freeIdx : flowIdx\)\.push\(i\)/);
    expect(DETAIL).toMatch(/const cls = 'img-block' \+ \(free \? ' is-free' : ''\)/);
  });

  it('没有坐标的节点：导出模型里 imgPos=false，图片顺序与原数组逐项相同', () => {
    const data = {
      meta: { name: 'p' },
      data: { id: 'root', topic: 'r', children: [], images: [
        { file: 'assets/b.png', caption: 'b' },
        { file: 'assets/a.png', caption: 'a' },
      ] },
    };
    const m = EXPORT.buildModel(data, {});
    expect(m.nodes[0].imgPos).toBe(false);
    expect(m.nodes[0].images.map((i) => i.file)).toEqual(['assets/b.png', 'assets/a.png']);
    expect(Object.keys(m.nodes[0].images[0]).sort()).toEqual(['caption', 'file', 'source']);
  });
});

describe('图片自由位置 P1 · ④导出显式降级（排序 + 说明，不静默丢）', () => {
  it('sortImages：有坐标按 (y,x) 排；没有坐标的保持原相对顺序排在其后', () => {
    const out = EXPORT.sortImages([
      { file: 'no1' },
      { file: 'p2', x: 50, y: 10 },
      { file: 'p1', x: 10, y: 10 },
      { file: 'no2' },
      { file: 'p3', x: 0, y: 30 },
    ]);
    expect(out.map((i) => i.file)).toEqual(['p1', 'p2', 'p3', 'no1', 'no2']);
  });

  it('buildModel：有坐标的节点 imgPos=true 且 images 已排序', () => {
    const data = {
      meta: { name: 'p' },
      data: { id: 'root', topic: 'r', children: [], images: [
        { file: 'down.png', caption: 'd', x: 10, y: 80 },
        { file: 'up.png', caption: 'u', x: 10, y: 10 },
      ] },
    };
    const m = EXPORT.buildModel(data, {});
    expect(m.nodes[0].imgPos).toBe(true);
    expect(m.nodes[0].images.map((i) => i.file)).toEqual(['up.png', 'down.png']);
  });

  it('静态页里有那句降级说明（只在真有坐标时出现）', () => {
    expect(EXPORT_SRC).toMatch(/本页按坐标顺序/);
    expect(EXPORT_SRC).toMatch(/只在应用内的详情框里生效/);
    expect(EXPORT_SRC).toMatch(/if\(n\.imgPos\)/);
  });

  it('导出白名单仍只带 file/caption/source（坐标不外泄，但有排序 + 说明）', () => {
    expect(EXPORT_SRC).toMatch(/file: i\.file, caption: i\.caption \|\| '', source: i\.source \|\| ''/);
  });
});

describe('图片自由位置 P1 · ⑤拖动写回（同一条保存通道，且"没移动不写"）', () => {
  it('写回走 node.data.images（与「移除该图」同一条），并提示保存生效', () => {
    expect(DETAIL).toMatch(/arr\[idx\] = Object\.assign\(\{\}, arr\[idx\], \{ x: Number\(blk\.dataset\.x\), y: Number\(blk\.dataset\.y\) \}\)/);
    expect(DETAIL).toMatch(/d\.images = arr;/);
    expect(DETAIL).toMatch(/图片位置已改，点击保存生效/);
  });

  it('只是点一下（没移动）⇒ 直接 return，不写数据（灯箱双击照旧）', () => {
    expect(DETAIL).toMatch(/if \(!moved\) return;/);
  });

  it('契约侧：x/y 的值域与渲染层 clamp 一致（0–100）', () => {
    expect(SCHEMA_SRC).toMatch(/0–100 的数字/);
    expect(DETAIL).toMatch(/Math\.max\(0, Math\.min\(100, /);
  });
});
