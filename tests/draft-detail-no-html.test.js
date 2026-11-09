/**
 * tests/draft-detail-no-html.test.js —— 【#10 正文消毒：本工程里为什么"该做的是钉住不变量"】
 *
 * 背景（2026-11-05）：对照清单里我把「小窗正文消毒」列为唯一的高危缺口，并建议给小窗加
 * `src/html-whitelist.js` + `renderer/sanitize.js`。**动手前先读代码，结论反过来**：
 * 草稿窗**根本没有把 `detail` 当 HTML 注入的面** ——
 *   · `renderer/editor.js:84` 正文那一格是 `<textarea id="edit-detail">`，赋值走 `.value`（`:169`）；
 *   · `renderer/draft-map.js:529` 的 jsMind 配置写死 `support_html: false`（topic 是纯文本）；
 *   · `renderer/draft-map.js` 里 `innerHTML` 只有两处，且都是 `= ''`（清空 `<select>`）；
 *   · 唯一内容级注入点是 `renderer/app-md.js:166`（mermaid 画出的 svg），而那是**两窗共用**的
 *     `embed-block.js` 路径，块侧另有 `sanitizeSvg`（`renderer/embed-block.js:503`）。
 *
 * ⇒ 给没有注入面的页面加消毒器，只是"有消毒器"的装饰；而把消毒作用到**数据**上会改写用户
 *    `detail` 的字节 —— 那是本工程明令禁止的（消毒只在注入那一步、不改数据）。
 * ⇒ 真正该做的是：**把这个不变量钉住**，将来谁给草稿窗加"正文预览"，这条就会红，逼他同批上消毒。
 *
 * 五条判据（①③④ 是"现在的事实"，②⑤ 是"未来的门"）：
 *   ① 草稿页没有把 detail 写进 `innerHTML` 的语句；
 *   ② **将来若出现**这种注入 ⇒ 草稿页必须同时加载 `sanitize.js`（否则红）；
 *   ③ detail 的编辑面是 textarea（`.value`），不是 HTML 容器；
 *   ④ jsMind 的 `support_html: false` 仍在（topic 不当 HTML 画）；
 *   ⑤ 判别力：把注入语句塞进内存副本 ⇒ ① 当场变红（证明这套检查不是空转）。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

const DRAFT_JS = strip(read('renderer/draft-map.js'));
const EDITOR_JS = strip(read('renderer/editor.js'));
const DRAFT_HTML = read('renderer/draft-map.html');

/** ① 判据本体：草稿页里有没有"把 detail 塞进 innerHTML/insertAdjacentHTML"的语句。
 *  只认**真的把 detail 当 HTML 画**这一种形态（清空 `= ''`、模板常量不算）。 */
function draftInjectsDetailAsHtml(src) {
  const lines = src.split('\n');
  return lines.some((l) => /innerHTML|insertAdjacentHTML|outerHTML/.test(l)
    && /detail/i.test(l)
    && !/=\s*''\s*;?$/.test(l.trim()));      // `sel.innerHTML = ''` 是清空，不是注入
}

/** ② 未来的门：一旦有注入 ⇒ 页面必须加载 sanitize.js（与主窗同一个入口）。 */
function injectionMustShipSanitizer(injects, html) {
  return !injects || /sanitize\.js/.test(html);
}

describe('#10 小窗正文：不变量（不注入 detail ⇒ 不需要消毒）', () => {
  it('① 草稿页没有把 detail 写进 innerHTML 的语句', () => {
    expect(draftInjectsDetailAsHtml(DRAFT_JS)).toBe(false);
    expect(draftInjectsDetailAsHtml(EDITOR_JS)).toBe(false);
  });

  it('② 将来若加了 detail 注入 ⇒ 必须同时加载 sanitize.js（门已装好，现在是"没触发"）', () => {
    const injects = draftInjectsDetailAsHtml(DRAFT_JS) || draftInjectsDetailAsHtml(EDITOR_JS);
    expect(injectionMustShipSanitizer(injects, DRAFT_HTML)).toBe(true);
    expect(injects).toBe(false);             // 现在没触发（如果哪天变 true，上面那条会逼你上消毒）
  });

  it('③ detail 的编辑面是 textarea（走 .value），不是 HTML 容器', () => {
    expect(EDITOR_JS).toMatch(/<textarea id="edit-detail"/);
    expect(EDITOR_JS).toMatch(/\$\('#edit-detail'\)\.value = node\.detail/);
    expect(EDITOR_JS).not.toMatch(/\$\('#edit-detail'\)\.innerHTML/);
  });

  it('④ jsMind 的 support_html: false 仍在（topic 不当 HTML 画）', () => {
    expect(DRAFT_JS).toMatch(/support_html:\s*false/);
  });

  it('⑤ 判别力：把注入语句塞进内存副本 ⇒ ① 当场变红（同时 ② 会要求消毒器）', () => {
    const broken = DRAFT_JS.replace('support_html: false,',
      'support_html: false,\n    __probe: (function(){ document.getElementById("x").innerHTML = node.data.detail; })');
    expect(broken).not.toBe(DRAFT_JS);       // 注入真的发生了
    expect(draftInjectsDetailAsHtml(broken)).toBe(true);
    expect(injectionMustShipSanitizer(true, DRAFT_HTML)).toBe(false);  // 没消毒器 ⇒ 红
  });
});
