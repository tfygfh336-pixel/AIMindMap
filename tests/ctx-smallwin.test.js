/* tests/ctx-smallwin.test.js — 右键「在小窗画布中打开」的判据（卡 tmwc90xvz）
 * ------------------------------------------------------------
 * 这个 bug 的根因是**判据读错了东西**：原来读 `MM.openCanvasProject`（渲染层全局，**根本不存在**），
 * 而真宿主在**主进程**（`main-mini-tool.js` 的 `mini:open-canvas` ⇒ `desktop.mini.openCanvas`）。
 * 这里的判据把"读哪个"钉死：
 *   ① 有 `desktop.mini.openCanvas` ⇒ **可用**（可点，点了现开小窗，不要求"窗口已存在"）；
 *   ② 有 `MM.openCanvasProject`（别的会话接的桥）⇒ 也可用，且**优先**用它；
 *   ③ 两者都没有 ⇒ 不可用，且 `disabledReason` 要**告诉用户怎么办**（不是"未就绪"了事）。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = path.join(ROOT, 'renderer', 'contextmenu.js');

function load(win) {
  const doc = {
    addEventListener() {}, getElementById: () => null, querySelector: () => null,
    querySelectorAll: () => [], createElement: () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, setAttribute() {}, appendChild() {}, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] }),
    body: { appendChild() {}, classList: { add() {}, remove() {} } }
  };
  const sb = { window: win, document: doc, console, setTimeout, clearTimeout, navigator: {} };
  sb.window.document = doc;
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(FILE, 'utf8'), sb, { filename: 'contextmenu.js' });
  return sb.window.MM;
}

describe('小窗能力探针（smallWinHost）', () => {
  it('只有主进程 IPC（desktop.mini.openCanvas）⇒ 可用（这就是老板那台的真实情况）', () => {
    const calls = [];
    const MM = load({
      MM: {},
      MMApp: { getState: () => ({ project: { name: 'comnet' } }), setStatus() {} },
      desktop: { mini: { openCanvas: (p) => { calls.push(p); return Promise.resolve({ ok: true }); } } },
      addEventListener() {}
    });
    expect(MM.smallWinHostReady()).toBe(true);
  });

  it('只有渲染层桥（MM.openCanvasProject）⇒ 也可用', () => {
    const MM = load({ MM: { openCanvasProject: () => true }, MMApp: { getState: () => ({ project: { name: 'x' } }), setStatus() {} }, addEventListener() {} });
    expect(MM.smallWinHostReady()).toBe(true);
  });

  it('两条通道都没有 ⇒ 不可用（这时才该灰）', () => {
    const MM = load({ MM: {}, MMApp: { getState: () => ({ project: { name: 'x' } }), setStatus() {} }, addEventListener() {} });
    expect(MM.smallWinHostReady()).toBe(false);
  });
});

describe('判据不再看"窗口是否已存在"', () => {
  it('源码里那一项不再读 MM.openCanvasProject 作唯一条件，且灰项原因给人操作', () => {
    const src = fs.readFileSync(FILE, 'utf8');
    const start = src.indexOf("label: '在小窗画布中打开'");
    const block = src.slice(start, start + 700);
    expect(block).toContain('smallWinHost()');
    expect(block).toContain('disabledReason');
    expect(block).toContain('换完整版');           // 告诉用户怎么办
    expect(block).not.toContain("typeof (window.MM && window.MM.openCanvasProject) !== 'function'");
  });
});
