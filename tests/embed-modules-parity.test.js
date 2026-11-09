/* ============================================================
 * tests/embed-modules-parity.test.js —— **两个页面必须加载同一套块模块**（2026-11-06）
 * ------------------------------------------------------------
 * 真帧抓到过的真缺陷：主窗 `index.html` 加载了 `embed-ui.js` / `embed-sandbox.js`，
 * 而**草稿窗 `draft-map.html` 没加载** ⇒ 同一份数据，主窗能画、草稿窗显示
 * 「渲染失败：交互模块没加载（renderer/embed-ui.js）」。
 * 这类"两个页面各写一份加载清单"的漂移，靠人记不住 ⇒ 钉成静态判据：
 *   ① 四个块模块在两个页面里**都在**，且都排在 `embed-block.js` **之前**；
 *   ② `draft-map.html` 不许出现主窗没有的块模块（避免反向漂移）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (p) => fs.readFileSync(path.resolve(p), 'utf8');
const INDEX = read('renderer/index.html');
const DRAFT = read('renderer/draft-map.html');

const BLOCK_MODULES = ['chart.js', 'embed-ui.js', 'embed-sandbox.js', 'embed-block.js'];

const orderOf = (html, file) => {
  const i = html.indexOf('<script src="' + file + '"></script>');
  return i < 0 ? -1 : i;
};

describe('两个页面的块模块加载清单必须一致', () => {
  it.each(BLOCK_MODULES)('%s 在两个页面里都存在', (file) => {
    expect(orderOf(INDEX, file)).toBeGreaterThan(-1);
    expect(orderOf(DRAFT, file)).toBeGreaterThan(-1);
  });

  it.each(['chart.js', 'embed-ui.js', 'embed-sandbox.js'])('%s 必须排在 embed-block.js 之前（两页都是）', (file) => {
    const iBlock = orderOf(INDEX, 'embed-block.js');
    const dBlock = orderOf(DRAFT, 'embed-block.js');
    expect(orderOf(INDEX, file)).toBeLessThan(iBlock);
    expect(orderOf(DRAFT, file)).toBeLessThan(dBlock);
  });

  it('草稿窗没有多出主窗不认识的块模块', () => {
    const blocks = [...DRAFT.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
    blocks.forEach((f) => {
      if (!/^embed-|^chart\.js$/.test(f)) return;
      expect(INDEX).toContain('<script src="' + f + '"></script>');
    });
  });
});

/* ============================================================
 * 【P2/M4 钉住】reduced-motion 的**CSS 兜底**不许被删
 * ------------------------------------------------------------
 * 块里的动效有两条停法：SMIL 由 `embed-block.js:syncSmilMotion()` 停；
 * CSS 动画（受控 @keyframes）靠 `embed-block.css` 的这条 `@media` 兜底 ——
 * 脚本没跑到时它是唯一的保险。删掉它，用户开了「减少动态效果」块里照样在动。
 * ============================================================ */
describe('reduced-motion 的 CSS 兜底', () => {
  const css = fs.readFileSync(path.resolve('renderer/embed-block.css'), 'utf8');

  it('样式表里有 prefers-reduced-motion 媒体查询', () => {
    expect(css).toContain('prefers-reduced-motion: reduce');
  });

  it('这条查询里把块内 animation / transition 都关掉', () => {
    const at = css.indexOf('prefers-reduced-motion: reduce');
    const tail = css.slice(at, at + 800);
    expect(tail).toContain('animation: none');
    expect(tail).toContain('transition: none');
  });
});
