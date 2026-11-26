/* 悬浮 AI 栏（全局小窗）：首开高度与底部贴底（卡 tmwt6928f）
 * 源码级钉住两条**口径**（真帧读数在 .review/tools/mini-layout-measure.js 的输出里）：
 *   ① 建窗高度 = **折叠高度**（页面首屏 body.collapsed ⇒ 两者必须一致，否则一打开就多出一截空白）
 *   ② 底部那组 UI（输入行）用 sticky 钉底 + 面板自己滚 ⇒ 任何高度下都贴住底边
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (rel) => fs.readFileSync(path.resolve(rel), 'utf8').replace(/\r\n/g, '\n');
const MAIN = read(path.join('main-mini-tool.js'));
const PANEL = read(path.join('renderer', 'ask-panel.js'));
const HOST = read(path.join('renderer', 'mini-tool.html'));

describe('① 首开高度 = 折叠高度（tmwt6928f）', () => {
  it('两个高度常量存在且折叠 < 展开', () => {
    const a = MAIN.match(/const HEIGHT_COLLAPSED = (\d+);/);
    const b = MAIN.match(/const HEIGHT_EXPANDED = (\d+);/);
    expect(a, '找不到 HEIGHT_COLLAPSED').toBeTruthy();
    expect(b, '找不到 HEIGHT_EXPANDED').toBeTruthy();
    expect(Number(a[1])).toBeLessThan(Number(b[1]));
  });

  it('BrowserWindow 建窗用的是 HEIGHT_COLLAPSED（不是展开高度）', () => {
    const create = MAIN.slice(MAIN.indexOf('miniWin = new BrowserWindow({'),
      MAIN.indexOf('webPreferences:', MAIN.indexOf('miniWin = new BrowserWindow({')));
    expect(create.length, '找不到建窗那一段').toBeGreaterThan(100);
    expect(create, '建窗高度必须是折叠高度').toMatch(/height:\s*HEIGHT_COLLAPSED/);
    expect(create, '建窗不许再用展开高度').not.toMatch(/height:\s*HEIGHT_EXPANDED/);
  });

  it('页面首屏就是折叠态（两处一致才叫"首开高度正确"）', () => {
    expect(HOST).toContain("document.body.classList.add('collapsed')");
  });
});

describe('② 拉高后底部 UI 贴底（tmwt6928f）', () => {
  it('输入行 sticky 钉底', () => {
    expect(PANEL).toContain('.askp-inputrow{position:sticky;bottom:0');
  });
  it('面板自己滚动（sticky 需要滚动上下文）', () => {
    expect(PANEL).toMatch(/\.askp\{display:flex;flex-direction:column;height:100%?;?min-height:0\}/);
    expect(HOST).toMatch(/#panel > \.askp \{[^}]*overflow:\s*auto/);
  });
});
