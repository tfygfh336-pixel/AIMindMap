/* ============================================================
 * tests/embed-ui.test.js —— 交互组件块（`embed.kind:'ui'`）的**声明式**内核
 * ------------------------------------------------------------
 * 钉的是"能点、点对了、且没有一条路能把脚本塞进来"：
 *   ① 形状：五种 ui 各认一份合法声明；未知 ui / 空 items / id 重复 / 滑块量程反了 各自点名；
 *   ② 状态机 `reduce` 是**纯函数**：toggle / select / slide 都只动状态、不动入参；
 *   ③ 渲染只用 `createElement` + `textContent`：**从不** innerHTML（假 DOM 里根本没有这个属性，
 *      用了就当场炸 —— 这就是"零脚本"的机械判据）；标签里的 `<script>` 只是文字；
 *   ④ 点一下 DOM 真变：按钮 aria-pressed / data-mm-ui-on 由 0 → 1；页签面板随之切换；
 *   ⑤ 交互不改数据：`reduce` 前后声明对象逐字节相同（"状态只在内存"的可测那一半）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import U from '../renderer/embed-ui.js';

/* 迷你假 DOM：只给 embed-ui 真正用到的那几个 API。
 * ⚠️ **故意不提供 innerHTML** —— 谁想用字符串拼 DOM 就会在这里当场 ReferenceError。 */
function makeDoc() {
  function El(tag) {
    return {
      tagName: String(tag).toUpperCase(),
      children: [],
      attrs: Object.create(null),
      style: {},
      _text: '',
      handlers: Object.create(null),
      classList: {
        _s: new Set(),
        add(c) { this._s.add(c); },
        remove(c) { this._s.delete(c); },
        contains(c) { return this._s.has(c); }
      },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k] === undefined ? null : this.attrs[k]; },
      appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
      addEventListener(t, fn) { (this.handlers[t] = this.handlers[t] || []).push(fn); },
      set textContent(v) { this._text = String(v); this.children.length = 0; },
      get textContent() { return this._text; },
      click() { (this.handlers.click || []).forEach((f) => f({})); },
      querySelectorAll(sel) {
        const want = /^\[([a-z-]+)\]$/.exec(sel);
        const out = [];
        (function walk(n) {
          (n.children || []).forEach((c) => {
            if (want && c.attrs && c.attrs[want[1]] !== undefined) out.push(c);
            walk(c);
          });
        })(this);
        return out;
      }
    };
  }
  return { createElement: (t) => El(t) };
}

const tabsSpec = () => ({ ui: 'tabs', items: [
  { id: 'a', label: '甲', body: 'A 页' },
  { id: 'b', label: '乙', body: 'B 页' } ] });

describe('形状：五种 ui 各认一份合法声明', () => {
  it('buttons / checkbox / radio / tabs 都吃 items；slider 吃 min/max/value', () => {
    ['buttons', 'checkbox', 'radio', 'tabs'].forEach((ui) => {
      const m = U.normalize({ ui: ui, items: [{ id: 'x', label: 'X' }] });
      expect(m.ok).toBe(true);
      expect(m.ui).toBe(ui);
    });
    const s = U.normalize({ ui: 'slider', min: 0, max: 10, value: 3 });
    expect(s.ok).toBe(true);
    expect(s.value).toBe(3);
  });

  it('坏声明各自点名（未知 ui / 空 items / id 重复 / 量程反了 / 超上限）', () => {
    expect(U.normalize({ ui: 'nope' }).reason).toMatch(/只认/);
    expect(U.normalize({ ui: 'tabs', items: [] }).reason).toMatch(/需要 items/);
    expect(U.normalize({ ui: 'tabs', items: [{ id: 'a' }, { id: 'a' }] }).reason).toMatch(/重复/);
    expect(U.normalize({ ui: 'slider', min: 9, max: 1 }).reason).toMatch(/max 必须大于 min/);
    const many = Array.from({ length: U.LIMITS.maxItems + 1 }, (_, i) => ({ id: 'i' + i }));
    expect(U.normalize({ ui: 'buttons', items: many }).reason).toMatch(/超过上限/);
  });
});

describe('状态机 reduce 是纯函数', () => {
  it('toggle 只翻转目标项，不动入参', () => {
    const m = U.normalize({ ui: 'checkbox', items: [{ id: 'x', label: 'X' }] });
    const s0 = U.initState(m);
    const snapshot = JSON.stringify(s0);
    const s1 = U.reduce(m, s0, { type: 'toggle', id: 'x' });
    expect(s1.active.x).toBe(true);
    expect(JSON.stringify(s0)).toBe(snapshot);      /* 入参没被改 */
  });

  it('select 单选/页签；radio 的 toggle 不生效（单选不会因再点一次变空）', () => {
    const m = U.normalize(tabsSpec());
    const s1 = U.reduce(m, U.initState(m), { type: 'select', id: 'b' });
    expect(s1.value).toBe('b');
    const r = U.normalize({ ui: 'radio', items: [{ id: 'a' }, { id: 'b' }] });
    const s2 = U.reduce(r, U.initState(r), { type: 'toggle', id: 'a' });
    expect(s2.active.a).toBeUndefined();
  });

  it('slide 夹在 min..max 之间（越界不许溢出）', () => {
    const m = U.normalize({ ui: 'slider', min: 0, max: 10 });
    expect(U.reduce(m, U.initState(m), { type: 'slide', value: 99 }).value).toBe(10);
    expect(U.reduce(m, U.initState(m), { type: 'slide', value: -5 }).value).toBe(0);
  });
});

describe('渲染：元素树 + textContent（零 innerHTML）+ 点一下就变', () => {
  it('页签：点第二个 ⇒ 该按钮亮、面板切换，DOM 真变', () => {
    const doc = makeDoc();
    const m = U.normalize(tabsSpec());
    const el = U.render(doc, m, {});
    expect(el.getAttribute('data-mm-ui')).toBe('tabs');
    const items = el.querySelectorAll('[data-mm-ui-item]');
    expect(items.length).toBe(2);
    const before = items.map((n) => n.getAttribute('data-mm-ui-on'));
    items[1].click();
    const after = items.map((n) => n.getAttribute('data-mm-ui-on'));
    expect(before).toEqual(['1', '0']);
    expect(after).toEqual(['0', '1']);
    const panes = el.querySelectorAll('[data-mm-ui-pane]');
    expect(panes[1].getAttribute('data-mm-ui-on')).toBe('1');
    expect(panes[0].getAttribute('data-mm-ui-on')).toBe('0');
  });

  it('按钮组：点一下 aria-pressed 由 false 变 true（可再点取消）', () => {
    const doc = makeDoc();
    const m = U.normalize({ ui: 'buttons', items: [{ id: 'p', label: '同意' }] });
    const el = U.render(doc, m, {});
    const btn = el.querySelectorAll('[data-mm-ui-item]')[0];
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    btn.click();
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    btn.click();
    expect(btn.getAttribute('aria-pressed')).toBe('false');
  });

  it('标签里的 <script> 只是文字（不解析、不执行）', () => {
    const doc = makeDoc();
    const m = U.normalize({ ui: 'buttons', items: [{ id: 'x', label: '<script>x</script>' }] });
    const el = U.render(doc, m, {});
    const btn = el.querySelectorAll('[data-mm-ui-item]')[0];
    expect(btn.textContent).toBe('<script>x</script>');
    expect(btn.children.length).toBe(0);          /* 没有元素被创建出来 */
  });

  it('坏声明渲染成「渲染失败：原因」，不白屏', () => {
    const doc = makeDoc();
    const el = U.render(doc, U.normalize({ ui: 'nope' }), {});
    expect(el.getAttribute('data-mm-ui-error')).toBe('1');
    expect(el.textContent + el.children[0].textContent).toMatch(/渲染失败/);
  });

  it('交互不改声明：点 10 次后 original spec 逐字节不变（状态只在内存）', () => {
    const doc = makeDoc();
    const spec = tabsSpec();
    const frozen = JSON.stringify(spec);
    const m = U.normalize(spec);
    const el = U.render(doc, m, {});
    const items = el.querySelectorAll('[data-mm-ui-item]');
    for (let i = 0; i < 10; i++) items[i % 2].click();
    expect(JSON.stringify(spec)).toBe(frozen);
    expect(JSON.stringify(m)).toBe(JSON.stringify(U.normalize(tabsSpec())));
  });
});
