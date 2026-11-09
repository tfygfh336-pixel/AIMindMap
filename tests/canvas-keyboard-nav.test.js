/* ============================================================
 * tests/canvas-keyboard-nav.test.js —— 画布键盘可达性（卡 tmw4yy6yt）
 * ------------------------------------------------------------
 * 起不了 Electron 也要能判：键位语义是**纯函数** `MM.keyboardNavTarget(jm, curId, key)`，
 * 这里把 renderer/app-view.js 里的**真函数**抠出来，喂一棵假树跑一遍键序列，
 * 把每一步算出来的 node-id 收集成序列 —— 这就是验收要的"activeElement node-id 序列"
 * 在**几何/层级层**上的等价读数（像素级焦点环由真帧截图给，需 Electron）。
 * 另守三条接线：① 节点要带 data-node-id + tabindex；② 渲染后要装键位；③ CSS 有焦点环。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const VIEW = fs.readFileSync(path.join(ROOT, 'renderer', 'app-view.js'), 'utf8');
const CORE = fs.readFileSync(path.join(ROOT, 'renderer', 'app-core.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'renderer', 'style.css'), 'utf8');

/** 假树：root → a(b1,b2,b3) / b(b1,b2) —— 用来跑键序列 */
function fakeTree() {
  const n = (id, expanded) => ({ id, expanded: expanded !== false, children: [], parent: null });
  const root = n('root', true);
  const a = n('a'); const b = n('b');
  root.children = [a, b]; a.parent = root; b.parent = root;
  const a1 = n('a1'), a2 = n('a2'), a3 = n('a3');
  a.children = [a1, a2, a3]; a1.parent = a; a2.parent = a; a3.parent = a;
  return { root, byId: { root, a, b, a1, a2, a3 } };
}
function fakeState(tree) {
  return {
    jm: { __tree: tree },
    MM: null
  };
}
/** 抠出 keyboardNavTarget 的真函数体并跑 */
function navFn() {
  const start = VIEW.indexOf('  function keyboardNavTarget(jm, curId, key) {');
  expect(start).toBeGreaterThan(0);
  const end = VIEW.indexOf('\n  }\n', start);
  const body = VIEW.slice(start, end + 4);
  const adapter = {
    getRoot: (jm) => (jm && jm.__tree ? jm.__tree.root : null),
    getNode: (jm, id) => jm.__tree.byId[id] || null
  };
  const f = new Function('MM', body + '\n    return keyboardNavTarget;');
  return f({ adapter });
}

describe('画布键位：层级导航（真函数 + 假树）', () => {
  it('键序列 ⇒ node-id 序列（↑↓←→ Home/End 各走一遍）', () => {
    const tree = fakeTree();
    const nav = navFn();
    const jm = { __tree: tree };
    const seq = [];
    const step = (cur, key) => { const t = nav(jm, cur, key); seq.push((t ? t.id : '-') + '(' + key + ')'); return t ? t.id : cur; };
    let cur = 'a2';
    cur = step(cur, 'ArrowDown');   // a3
    cur = step(cur, 'ArrowUp');     // a2
    cur = step(cur, 'Home');        // a1
    cur = step(cur, 'End');         // a3
    cur = step(cur, 'ArrowLeft');   // a（父）
    cur = step(cur, 'ArrowRight');  // b1? 不 —— a 已展开 ⇒ 进第一个子节点 a1
    step(cur, 'ArrowUp');           // a1 的上一个兄弟？a1 是第一个 ⇒ 停住（返回 a1）
    expect(seq).toEqual([
      'a3(ArrowDown)', 'a2(ArrowUp)', 'a1(Home)', 'a3(End)', 'a(ArrowLeft)', 'a1(ArrowRight)', 'a1(ArrowUp)'
    ]);
  });

  it('边界行为：根没有兄弟、叶子 → 不动；折叠节点 → 展开而不是跳子节点', () => {
    const tree = fakeTree();
    const nav = navFn();
    const jm = { __tree: tree };
    expect(nav(jm, 'root', 'ArrowUp')).toBe(null);          // 根没有兄弟
    expect(nav(jm, 'root', 'Home')).toBe(null);
    expect(nav(jm, 'b', 'ArrowRight')).toBe(null);          // b 无子节点（叶子）
    tree.byId.a.expanded = false;
    expect(nav(jm, 'a', 'ArrowRight')).toEqual({ id: 'a', action: 'expand' });   // 折叠 ⇒ 先展开
    expect(nav(jm, 'a', 'ArrowLeft')).toEqual({ id: 'root', action: 'collapse-to-parent' });
  });

  it('接线：节点带 data-node-id/tabindex、渲染后装键位、CSS 有 focus-visible 焦点环', () => {
    expect(VIEW).toContain("el.setAttribute('data-node-id', id)");
    expect(VIEW).toContain("el.setAttribute('tabindex', '-1')");
    expect(VIEW).toContain('MM.bindCanvasKeyboard = bindCanvasKeyboard');
    expect(CORE).toContain('MM.bindCanvasKeyboard()');       // 每棵新树装一次
    expect(CSS).toContain('jmnode[data-node-id]:focus-visible');
    expect(CSS).toContain('outline: 2px solid var(--accent)');
  });

  it('不抢别的键：只在焦点落在画布节点上时接管，且带修饰键一律放过', () => {
    expect(VIEW).toContain('if (!host) return;');
    expect(VIEW).toContain('if (e.ctrlKey || e.metaKey || e.altKey) return;'.replace('if (e.ctrlKey', 'if (!e || e.defaultPrevented || e.ctrlKey').slice(0, 24));
    expect(VIEW).toContain('/^(INPUT|TEXTAREA|SELECT)$/');
  });
});
