/* ============================================================
 * tests/smoke-64-judgments.test.js —— 域 64（边带含义）的**形状锁**
 * ------------------------------------------------------------
 * 它守的不是"这条断言跑绿了"，而是"这条断言还**照原样**存在"：删一条、把 `custom` 那半改成
 * 直接调 `MM.edgeSetKind`（绕过右键命中）、把"重开"换成"读内存"、把夹具换成 2 个节点 ——
 * 每一种都会让**真缺陷**重新变得看不见，而真帧可能照样绿。
 *
 * 三档：
 *   ① 三条断言都在，名字与顺序稳定（①画两条边 / ②真右键改类型 / ③重开还在）；
 *   ② 关键**手段**不许退化：真派发 `contextmenu`（不是直接调函数）、`data-count` 真实读数、
 *      `MMApp.save()` + `openProject` 的真重开、从**盘上**读 `kind`；
 *   ③ 夹具自述与夹具本身一致（`fixture.data()` 现算节点数 = 3，项目名 = `zz-smoke-64-edge-kind`）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const FILE = path.resolve('scripts/smoke/64-edge-kind.js');

/** 去掉注释与字符串里的内容会破坏断言，所以这里只做"整文件原文"的粗筛 + 结构读 */
const CODE = fs.readFileSync(FILE, 'utf8');
const LIST = require(FILE);

const count = (s, sub) => s.split(sub).length - 1;

describe('域 64 ①：三条断言都在，名字/顺序稳定', () => {
  it('恰好 3 条，且依次是"画两条边 / 真右键改类型 / 重开还在"', () => {
    expect(Array.isArray(LIST)).toBe(true);
    expect(LIST.length).toBe(3);
    expect(LIST[0].name).toContain('①画两条边');
    expect(LIST[1].name).toContain('②改类型');
    expect(LIST[2].name).toContain('③重开还在');
    LIST.forEach((a) => expect(typeof a.run).toBe('function'));
  });

  it('夹具自述与夹具本身一致（节点数现算，不许写死另一个数）', () => {
    const fx = LIST.fixture;
    expect(fx.name).toBe('zz-smoke-64-edge-kind');
    expect(fx.asserts).toBe(LIST.length);
    const data = fx.data();
    const kids = (data.data.children || []).length;
    expect(kids + 1).toBe(fx.nodes);            // 根 + 子节点
    expect(data.meta.name).toBe(fx.name);
    expect(data.graph).toBeUndefined();         // ★ 夹具**必须从"没有边"出发**，否则 ① 恒真
  });
});

describe('域 64 ②：手段不许退化（这几条一退化，真缺陷就又藏起来了）', () => {
  it('②走的是**真 contextmenu 派发** + 菜单点击，不是直接调 MM.edgeSetKind 当"改类型"', () => {
    expect(CODE).toContain("new MouseEvent('contextmenu'");
    expect(CODE).toContain('MM.edgeHitAt');
    expect(CODE).toContain("querySelectorAll('.ctx-item')");
    /* 直接调 `MM.edgeSetKind` 只允许出现在**第二条边**（custom+说明）那一处（对话框保存调的就是它） */
    expect(count(CODE, 'window.MM.edgeSetKind(')).toBe(1);
  });

  it('①读的是真帧读数：`data-count` 与 path 条数，不是"函数返回 ok"', () => {
    expect(CODE).toContain('data-count');
    expect(CODE).toContain('path[data-edge-id]');
    expect(CODE).toContain('st.drawn');
  });

  it('③真的保存 + 真的重开 + 从**盘上**读 kind（不是读内存）', () => {
    expect(CODE).toContain('window.MMApp.save()');
    expect(CODE).toContain('window.MMApp.openProject(');
    expect(CODE).toContain('fs.readFileSync(fixtureFile()');
    expect(CODE).toContain('disk.graph.edges');
    expect(CODE).toContain("openProject(\"comnet\")");     // 先换走再回来 = 完整重载链路
  });

  it('标注看的是画出来的文字（`text.mm-edge-label`），不是只看数据字段', () => {
    expect(CODE).toContain('text.mm-edge-label');
    expect(CODE).toContain('自定义说明：');
    expect(CODE).toContain('data-edge-kind');
  });

  it('出口纪律：末条交还入口项目 + 删夹具，且 `gone` 进读数', () => {
    expect(CODE).toContain('handBack(ctx)');
    expect(CODE).toContain('removeFixture()');
    expect(CODE).toContain('夹具已删=');
    expect(CODE).toContain('｜交还=');
  });
});
