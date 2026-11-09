/* ============================================================
 * tests/embed-overlay-wiring.test.js —— **静态接线锁**（P2/M3 的两处真帧修复）
 * ------------------------------------------------------------
 * 这两处都不是"写错了会崩"，而是"删了/改了会**静默失效**"，所以钉成静态判据：
 *   ① 浮层入口：`MM.embedOpenFullscreen` / `MM.embedCloseFullscreen` 必须存在，
 *      且 `_onClose` 订阅必须在 `overlayView.close()` 里被调用 ——
 *      否则关掉浮层只是 display:none，**内容还活着**（定时器/iframe 都不销毁）。
 *   ② 键盘抢夺：交互块的 keydown 里必须有 `stopPropagation()` ——
 *      画布的键盘导航监听挂在 document 冒泡段（app-view.js），块住在 jmnode 里，
 *      不挡的话按 ←→ 会被当成"换节点"，页签永远不换（真帧实测）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (p) => fs.readFileSync(path.resolve(p), 'utf8');
const EMBED = read('renderer/embed-block.js');
const OVERLAY = read('renderer/overlay-view.js');
const UI = read('renderer/embed-ui.js');
const MENU = read('renderer/contextmenu.js');

describe('浮层入口接线（P2/M3）', () => {
  it('embed-block 暴露了打开/关闭浮层的唯一入口', () => {
    expect(EMBED).toContain('MM.embedOpenFullscreen');
    expect(EMBED).toContain('MM.embedCloseFullscreen');
  });

  it('打开时走 MM.overlayView.open，并带 mm-embed 这个 kind', () => {
    expect(EMBED).toMatch(/MM\.overlayView\.open\(\{[\s\S]{0,200}kind:\s*'mm-embed'/);
  });

  it('overlayView.close() 里真的调了 _onClose 订阅者（关闭即销毁）', () => {
    const at = OVERLAY.indexOf('function close(');
    expect(at).toBeGreaterThan(-1);
    const body = OVERLAY.slice(at, at + 900);
    expect(body).toContain('_onClose');
    expect(body).toMatch(/_onClose[\s\S]{0,80}forEach/);
  });

  it('订阅是懒的（overlay-view.js 在 index.html 里排在 embed-block 之后）', () => {
    expect(EMBED).toContain('ensureOverlayHooks');
  });

  it('右键菜单里有「在浮层里打开块…」这一项', () => {
    expect(MENU).toContain('在浮层里打开块');
    expect(MENU).toContain('fullscreenBlockItem');
  });
});

describe('交互块键盘不画布抢键（P2/M3）', () => {
  it('keydown 处理器里同时 preventDefault 与 stopPropagation', () => {
    const at = UI.indexOf("addEventListener('keydown'");
    expect(at).toBeGreaterThan(-1);
    const body = UI.slice(at, at + 1200);
    expect(body).toContain('preventDefault');
    expect(body).toContain('stopPropagation');
  });

  it('页签/单选是 roving tabindex（选中项 0、其余 -1）', () => {
    expect(UI).toMatch(/node\.tabIndex = active \? 0 : -1/);
  });
});

/* ============================================================
 * 【同一类缺陷的第二次】块图表的**字段完整性**（2026-11-06/07 两次栽在同一处）
 * ------------------------------------------------------------
 * ① `MM.setNodeEmbed` 的白名单只带 src/layers ⇒ chart 的 chart/data 被悄悄丢掉；
 * ② `buildBlock` 的 chart 分支只传 `{chart,title,data}` ⇒ radar/gauge/sankey 的
 *    axes+series / min+max+value / nodes+links 被丢掉，块里报"渲染失败"，而盘上数据是好的。
 * 两次都是"**数据对、界面说错**"，且都只在一个中间层重建了一个窄对象。
 * 这条判据守的就是那两个重建点：**不许再出现窄对象**。
 * ============================================================ */
describe('块图表：中间层不许把 spec 重建窄对象（两次同类缺陷）', () => {
  it('embedOf 的 chart 分支把三型正文都带上了', () => {
    expect(EMBED).toContain('spec.axes = parsed.axes');
    expect(EMBED).toContain('spec.series = parsed.series');
    expect(EMBED).toMatch(/spec\.min = parsed\.gauge\.min/);
    expect(EMBED).toContain('spec.nodes = parsed.sankey.nodes');
    expect(EMBED).toContain('spec.links = parsed.sankey.links');
  });

  it('绘制时用的是 spec 本身，不是现场重建的 {chart,title,data}', () => {
    const at = EMBED.indexOf('body.innerHTML = C.svg(');
    expect(at).toBeGreaterThan(-1);
    const call = EMBED.slice(at, at + 120);
    expect(call).toMatch(/C\.svg\(spec\b/);
    expect(call).not.toMatch(/\{\s*chart\s*:/);
  });

  it('setNodeEmbed 的字段白名单按 kind 各自带正文（不是只有 src/layers）', () => {
    const CORE = fs.readFileSync(path.resolve('renderer/app-core.js'), 'utf8');
    expect(CORE).toContain('KIND_FIELDS');
    expect(CORE).toMatch(/chart:\s*\[[^\]]*'chart'[^\]]*'data'/);
    expect(CORE).toMatch(/ui:\s*\[[^\]]*'ui'[^\]]*'items'/);
    expect(CORE).toMatch(/sandbox:\s*\[[^\]]*'html'/);
  });
});
