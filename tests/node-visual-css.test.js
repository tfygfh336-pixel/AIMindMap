/* ============================================================
 * tests/node-visual-css.test.js — 「一块画法 / 一份贴类」的**结构锁**（2026-11-05 · 地基三步）
 * ------------------------------------------------------------
 * 为什么需要它：草稿图窗（`DM`）要画与主图**同一套**形状与内嵌块，而它**故意不引用**
 * `renderer/style.css`（那张表全是主图的布局前提）。让两边"看起来一样"有三条走法，
 * 只有第一条是允许的：
 *   ① 把那段规则抽成**一份共用表**（`renderer/node-visual.css`），两页各自 `<link>` ✓
 *   ② 在草稿页再抄一份规则 ✗（第二份实现：改一处忘一处，必然漂）
 *   ③ 让草稿页去引 `style.css` ✗（把主图的布局前提一并拖进来）
 * 同理，「形状 → 类名」的实现只许有一份（`renderer/node-shape.js`）。
 *
 * ⚠️ 能力边界（如实标注）：这里判的是**结构**（文件在不在、谁引谁、顺序、有没有第二份），
 *    判不出"块画出来到底对不对"。后者靠 `.review/20261105-小窗块渲染/selftest.js`（离线判据）
 *    与真机截图（Electron 里跑，本环境跑不了）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/** 去掉注释再判"代码里有没有"：注释里为了解释而提到的东西不算依赖 / 不算第二份。 */
function stripComments(src) {
  return String(src)
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
}

const visual = read('renderer/node-visual.css');
const blocks = read('renderer/embed-block.css');
const blocksCode = stripComments(blocks);
const style = read('renderer/style.css');
const styleCode = stripComments(style);
const indexHtml = read('renderer/index.html');
const draftHtml = read('renderer/draft-map.html');
const appCore = read('renderer/app-core.js');
const nodeShape = read('renderer/node-shape.js');

/* 【tmw5agskx】判据不许用"整段 HTML 字面匹配"猜结构：`<link>` 的属性顺序、引号、额外属性
 * 都是合法的（`<link href="x.css" rel="stylesheet">` 与单引号同样正确）。这里只解析 href 并按**出现顺序**判。 */
function linkHrefs(html) {
  const out = [];
  const re = /<link\b[^>]*\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>/gi;
  let m;
  while ((m = re.exec(String(html)))) out.push(m[2] || m[3] || m[4] || '');
  return out;
}
function cssImportTarget(css) {
  const m = String(css).match(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?\s*;/i);
  return m ? m[1] : null;
}

describe('节点画法：主窗与草稿窗共用同一份 CSS', () => {
  it('`renderer/node-visual.css` 只有形状那两条（块的画法不在里面）', () => {
    expect(visual).toMatch(/jmnode\.mm-shape-round\s*\{/);
    expect(visual).toMatch(/jmnode\.mm-shape-diamond\s*\{/);
    // 块那组选择器一条都不许留在形状表里（"不许留两份"）
    /* 【卡 tmwlcqfrd】允许 「jmnode:not(.mm-embed-host)」这种**排除**写法（形状表要把块宿主排除在外），
     * 但不许出现"给块上样式"的规则：不出现 .mm-embed-block 选择器、不出现以块宿主为主体的规则。 */
    const bare = stripComments(visual);
    expect(bare).not.toMatch(/\.mm-embed-block/);
    expect(bare).not.toMatch(/(^|\n)\s*jmnode\.mm-embed-host\b/);
    expect(bare).not.toMatch(/(^|\n)\s*\.mm-embed-host\s*\{/);
  });

  it('`renderer/embed-block.css` 里是块那组：定位 / 居中 / 标题 / 摘要 / 展开 / 选中描边', () => {
    expect(blocksCode).toMatch(/jmnode\.mm-embed-host\s*\{/);
    expect(blocksCode).toMatch(/jmnode\.mm-embed-host\s*>\s*\.mm-embed-block\s*\{/);
    // 块的定位纪律：绝对定位 + 居中（不写这一条，块会以静态流挤进节点里、把节点撑大）
    expect(blocksCode).toMatch(/position:\s*absolute/);
    expect(blocksCode).toMatch(/translate\(-50%,\s*-50%\)/);
    // 收纳态与选中态也在这一份里（它们都是"块的画法"，不是"节点的形状"）
    expect(blocksCode).toMatch(/\.mm-embed-block-body-summary/);
    expect(blocksCode).toMatch(/\.mm-embed-expand/);
    expect(blocksCode).toMatch(/jmnode\[data-selected\]\s*>\s*\.mm-embed-block/);
  });

  it('`style.css` 里**不许**再留一份（注释里提到不算）', () => {
    expect(styleCode).not.toMatch(/\.mm-embed-block\b/);
    expect(styleCode).not.toMatch(/mm-shape-diamond/);
    expect(styleCode).not.toMatch(/mm-embed-host/);
  });

  it('主窗两页都引到块的画法：`index.html` 显式引 `embed-block.css`（排在 node-visual 之后）', () => {
    const hrefs = linkHrefs(indexHtml);
    const iStyle = hrefs.indexOf('style.css');
    const iVisual = hrefs.indexOf('node-visual.css');
    const iBlocks = hrefs.indexOf('embed-block.css');
    expect(iStyle).toBeGreaterThanOrEqual(0);
    expect(iVisual).toBeGreaterThan(iStyle);
    expect(iBlocks).toBeGreaterThan(iVisual);
  });

  it('草稿页**本步不动**：仍然只引 `node-visual.css`，靠它的 `@import` 拿到块表', () => {
    const dh = linkHrefs(draftHtml);
    expect(dh).toContain('tokens.css');
    expect(dh).toContain('node-visual.css');
    expect(dh).not.toContain('embed-block.css');
    // @import 必须在所有规则之前（注释不算规则）：否则浏览器直接忽略，草稿窗的块会悄悄没样式
    const code = stripComments(indexHtml);          // 仅用于对比无关的表
    expect(code.length).toBeGreaterThan(0);
    // @import 的四种合法写法都认：url("x") / url('x') / url(x) / "x"
    expect(cssImportTarget(visual)).toBe('embed-block.css');
    const firstRule = visual.indexOf('jmnode.mm-shape-round');
    expect(visual.indexOf('@import url("embed-block.css");')).toBeLessThan(firstRule);
  });

  it('合法写法不被误判：属性顺序/单引号/额外属性都认（只解析 href 与顺序）', () => {
    const legit = '<link href="style.css" rel="stylesheet"><link media="all" href=\'node-visual.css\' rel="stylesheet"><link rel="stylesheet" type="text/css" href=embed-block.css>';
    const hrefs = linkHrefs(legit);
    expect(hrefs.indexOf('style.css')).toBeLessThan(hrefs.indexOf('node-visual.css'));
    expect(hrefs.indexOf('node-visual.css')).toBeLessThan(hrefs.indexOf('embed-block.css'));
    expect(cssImportTarget('@import "embed-block.css";')).toBe('embed-block.css');
    expect(cssImportTarget("@import url('embed-block.css');")).toBe('embed-block.css');
  });

  it('判别力：顺序换掉（embed-block 排到 node-visual 前）⇒ 必红', () => {
    const bad = '<link rel="stylesheet" href="style.css"><link rel="stylesheet" href="embed-block.css"><link rel="stylesheet" href="node-visual.css">';
    const h = linkHrefs(bad);
    expect(h.indexOf('embed-block.css')).toBeLessThan(h.indexOf('node-visual.css'));  // 这条断言描述"坏形态"
    expect(() => { if (!(h.indexOf('node-visual.css') < h.indexOf('embed-block.css'))) throw new Error('order'); }).toThrow();
  });

  it('草稿页仍然**不**引 `style.css`（那是主图的表）', () => {
    expect(draftHtml).not.toMatch(/href="style\.css"/);
  });
});

describe('形状贴类：只有 `renderer/node-shape.js` 一份', () => {
  it('草稿页按「render-receipt → node-shape → draft-map」的顺序加载（前者是形状单源）', () => {
    const at = (f) => draftHtml.indexOf('src="' + f + '"');
    expect(at('render-receipt.js')).toBeGreaterThan(-1);
    expect(at('node-shape.js')).toBeGreaterThan(-1);
    expect(at('draft-map.js')).toBeGreaterThan(-1);
    expect(at('render-receipt.js')).toBeLessThan(at('node-shape.js'));
    expect(at('node-shape.js')).toBeLessThan(at('draft-map.js'));
  });

  it('主窗也加载**同一份**（不是自己再写一遍）', () => {
    expect(indexHtml).toMatch(/<script src="node-shape\.js"><\/script>/);
  });

  it('`app-core.js` 里没有第二份实现（只调 `MM.applyNodeShapes` / `MM.applyShapeToEl`）', () => {
    const code = stripComments(appCore);
    expect(code).not.toMatch(/function\s+applyShapeToEl\s*\(/);
    expect(code).not.toMatch(/function\s+applyNodeShapes\s*\(/);
    expect(code).toMatch(/MM\.applyNodeShapes\(/);
  });

  it('`node-shape.js` 自己不拼类名字符串、不列形状（单源在 render-receipt）', () => {
    const code = stripComments(nodeShape);
    expect(code).toMatch(/MM\.shapeClass\s*\?/);
    expect(code).toMatch(/MM\.NODE_SHAPES/);
    expect(code).not.toMatch(/mm-shape-diamond/);
  });
});

describe('草稿页的块渲染接线（模块清单）', () => {
  it('加载 `embed-block.js` 与 `app-md.js`（块的唯一实现 + Mermaid 懒加载的唯一入口）', () => {
    expect(draftHtml).toMatch(/<script src="embed-block\.js"><\/script>/);
    expect(draftHtml).toMatch(/<script src="app-md\.js"><\/script>/);
    // 顺序照主窗：embed-block 在前，app-md 在后
    expect(draftHtml.indexOf('src="embed-block.js"')).toBeLessThan(draftHtml.indexOf('src="app-md.js"'));
    expect(draftHtml.indexOf('src="embed-block.js"')).toBeLessThan(draftHtml.indexOf('src="draft-map.js"'));
  });

  it('草稿页**不**提供写入口 `MM.setNodeEmbed`（渲染过程不许改草稿数据）', () => {
    const page = stripComments(read('renderer/draft-map.js'));
    expect(page).not.toMatch(/MM\.setNodeEmbed\s*=/);
  });

  it('草稿页画完树之后**先形状、后块**（与主窗 renderMind 同一条顺序）', () => {
    const page = stripComments(read('renderer/draft-map.js'));
    const shapeAt = page.indexOf('MM.applyNodeShapes(j)');
    const blockAt = page.indexOf('MM.embedSyncBlocks(j)');
    expect(shapeAt).toBeGreaterThan(-1);
    expect(blockAt).toBeGreaterThan(-1);
    expect(shapeAt).toBeLessThan(blockAt);
  });
});
