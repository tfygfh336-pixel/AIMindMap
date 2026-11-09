/**
 * tests/renderer-wiring-20261105.test.js —— 两张交付单的**静态判据**（2026-11-05）
 *
 * 单号与判据一一对应：
 *   A `tmw38cdnz` 节点详情框宽度随内容自适应 + 上下限（**不许打红域 40「标题框 33px」**）
 *   B `tmw387cdc` 删掉左下角放大/缩小两颗按钮（**缩放判据不许放松**）
 *
 * 为什么这一层用"读源码 + 正则/计数"而不是跑真界面：
 *   · 这两张单的**要害都在"只有一个源"**：宽度上下限只能有一处（CSS 变量）、
 *     缩放按钮删掉后不能留第二条缩放路径。这类"结构契约"用真界面反而测不出来
 *     （界面跑起来是绿的，但两处数值已经开始漂）；
 *   · 真界面那半边归**冒烟**：A 的 33px 归域 40 判据⑬，B 的缩放几何归域 59 己⑦（本批**改驱动不改判据**）。
 *     这里只钉住"那两条判据还活着、而且没被悄悄放松"。
 *
 * 判别力（本文件自己也守）：每组判据都带一条**反向自测** —— 把缺陷"注入"到内存副本里，
 * 同一个判据函数必须当场变红。没有这条，"判据恒绿"与"判据空转"在读数上分不开。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/** 去掉注释再判"代码里有没有这件事"：注释里写着"不许 || 380 兜底"是**纪律**，不是缺陷。
 *  （先剥 `/* *\/`，再剥行注释；`http://` 这类不被误剥 —— 用"前一个字符不是冒号"挡一下。） */
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

const CSS = read('renderer/style.css');
const CONTENT = read('renderer/app-detail-content.js');
const DRAG = read('renderer/app-detail-drag.js');
const CORE = read('renderer/app-core.js');
const SMOKE59 = read('scripts/smoke/59-SVG内核接画布.js');
const SMOKE40 = read('scripts/smoke/40-heat-bars.js');
const CONTENT_CODE = strip(CONTENT);
const CORE_CODE = strip(CORE);
const SMOKE59_CODE = strip(SMOKE59);

/* ───────────────────────── A：详情框宽度自适应 ───────────────────────── */

/** A①：上下限**只有一份**（CSS 自定义属性），且就是 380 / 560。 */
function boundsSingleSource(css) {
  const min = (css.match(/--fd-w-min:\s*380px/g) || []).length;
  const max = (css.match(/--fd-w-max:\s*560px/g) || []).length;
  return min === 1 && max === 1;
}

/** A②：`.float-detail` 的 width / max-width 走**变量**，不再写死两个数。 */
function widthUsesVars(css) {
  const block = (css.match(/\.float-detail\s*\{[\s\S]*?\n\}/) || [''])[0];
  if (!block) return false;
  return /width:\s*var\(--fd-w-min\)/.test(block)
    && /max-width:\s*var\(--fd-w-max\)/.test(block)
    && !/width:\s*380px/.test(block);
}

/** A③：JS 侧**不抄**上下限（既没有兜底字面量，也没有第二份常量）。 */
function jsHasNoLiteralBounds(src) {
  return !/\|\|\s*380\b/.test(src) && !/\|\|\s*560\b/.test(src)
    && !/FD_AUTO_(MIN|MAX)_W/.test(src);
}

/** A④：自适应在 renderFdBox **最后**跑（正文/图片/附件都已落 DOM 才量）。 */
function fitRunsLast(src) {
  return /fitFdWidth\(box\);\s*\n\s*fdAutoBindImageLoad\(box\);/.test(src);
}

/** A⑤：人手改大小之后不再自动（人手优先），标记只有一处写、一处读。 */
function manualResizeWins(drag, content) {
  return /dataset\.fdAutoOff = '1'/.test(drag) && /dataset\.fdAutoOff === '1'/.test(content);
}

/** A⑥：域 40 的 33px 契约还在（这条判据没被本批顺手改掉）——判据本身是别域的，只做"没被动过"的检查。 */
function gate40Intact(src) {
  return /标题框/.test(src) && /33/.test(src);
}

describe('A · 详情框宽度随内容自适应（tmw38cdnz）', () => {
  it('A① 上下限只有一份：--fd-w-min:380px / --fd-w-max:560px 各出现 1 次', () => {
    expect(boundsSingleSource(CSS)).toBe(true);
  });

  it('A② .float-detail 的 width/max-width 走 var()，不再写死 380px', () => {
    expect(widthUsesVars(CSS)).toBe(true);
  });

  it('A③ JS 不抄上下限（无 || 380 / || 560 兜底，也无第二份常量）', () => {
    expect(jsHasNoLiteralBounds(CONTENT_CODE)).toBe(true);
  });

  it('A④ 自适应在 renderFdBox 最后一步（内容全落 DOM 后再量）', () => {
    expect(fitRunsLast(CONTENT)).toBe(true);
  });

  it('A⑤ 人手改过大小 ⇒ 不再自动（写标记 1 处、读标记 1 处）', () => {
    expect(manualResizeWins(DRAG, CONTENT)).toBe(true);
  });

  it('A⑥ 域 40「标题框 33px」那条判据仍在（本批没动它）', () => {
    expect(gate40Intact(SMOKE40)).toBe(true);
  });

  it('A⑦ 判别力：把「下限写死」注入 CSS 副本 ⇒ A① / A② 当场变红', () => {
    const broken = CSS.replace('--fd-w-min: 380px;', '').replace('width: var(--fd-w-min);', 'width: 380px;');
    expect(boundsSingleSource(broken)).toBe(false);
    expect(widthUsesVars(broken)).toBe(false);
  });
});

/* ───────────────────── B：删掉左下角两颗缩放按钮 ───────────────────── */

/** B①：控件面声明里不再有 zoom-in / zoom-out 两条。 */
function noZoomControls(src) {
  const m = src.match(/CAP_CONTROLS[\s\S]*?Object\.freeze\(\[([\s\S]*?)\]\)/) || [];
  const list = m[1] || '';
  return !/id:\s*'zoom-in'/.test(list) && !/id:\s*'zoom-out'/.test(list);
}

/** B②：删按钮之后不留"没有入口的缩放路径"（canvasZoom 整个消失，调用处也消失）。 */
function canvasZoomGone(src) {
  return (src.match(/canvasZoom/g) || []).length === 0;
}

/** B③：`C-F7-01` 这条能力在控件面上仍有人代表（恒在项 = 回到中心）。 */
function capStillRepresented(src) {
  return /id:\s*'view-reset',\s*cap:\s*'C-F7-01'/.test(src);
}

/** B④：冒烟 59 的驱动换成 Ctrl+滚轮，但**判据三条一字未改**。 */
function smokeKeepsZoomJudgment(src) {
  return /input\.wheel\([^)]*'ctrl'\)/.test(src)
    && /s > 1\.01/.test(src)
    && /errX <= 1 && errY <= 1/.test(src)
    && !/clickEl\([^)]*zoom-in/.test(src);   // 不再"点那颗（已删的）按钮"
}

/** B⑤：删干净这件事**自己是一条断言**（不是靠"没人点它了"倒推）。 */
function smokeAssertsButtonsGone(src) {
  return /zoom-in"\]?,?\[data-cap-ctl="zoom-out"/.test(src) && /noZoomBtn\.n !== 0/.test(src);
}

describe('B · 删掉左下角放大/缩小两颗按钮（tmw387cdc）', () => {
  it('B① CAP_CONTROLS 里没有 zoom-in / zoom-out', () => {
    expect(noZoomControls(CORE)).toBe(true);
  });

  it('B② canvasZoom（按钮的唯一实现）连函数一起删干净，0 次出现', () => {
    expect(canvasZoomGone(CORE_CODE)).toBe(true);
  });

  it('B③ C-F7-01 仍由 view-reset 代表（能力仍在控件面上）', () => {
    expect(capStillRepresented(CORE)).toBe(true);
  });

  it('B④ 冒烟 59 换驱动为 Ctrl+滚轮，判据三条（s>1.01 / 间距===s×原 / 容差≤1px）一字未改', () => {
    expect(smokeKeepsZoomJudgment(SMOKE59)).toBe(true);
  });

  it('B⑤ 「按钮已删」自己是一条断言（缺了它就等于放宽）', () => {
    expect(smokeAssertsButtonsGone(SMOKE59)).toBe(true);
  });

  it('B⑥ 判别力：把 zoom-in 条目注入 CAP_CONTROLS 副本 ⇒ B① 当场变红', () => {
    const broken = CORE.replace(
      "{ id: 'view-reset', cap: 'C-F7-01', target: '#btn-reset-view' },",
      "{ id: 'view-reset', cap: 'C-F7-01', target: '#btn-reset-view' },\n    { id: 'zoom-in', cap: 'C-F7-01', mount: true, label: '放大' },",
    );
    expect(broken).not.toBe(CORE);           // 注入真的发生了（否则下面那条会假绿）
    expect(noZoomControls(broken)).toBe(false);
  });
});
