/* ============================================================
 * tests/embed-ui-keyboard.test.js —— 交互块的**键盘**可达性（P2/M3）
 * ------------------------------------------------------------
 * 真帧抓到过的缺口：`embed-ui.js` 只挂了 click，页签/单选组**键盘完全走不了**
 * （不能 Tab 进去、←→ 不换页）。补的是 roving tabindex + 组内委托 keydown。
 * 这里用最小假 DOM 钉住语义（不依赖浏览器）：
 *   ① 页签组：只有当前选中项 tabindex=0，其它 -1；aria-selected 跟着走；
 *   ② ←/→/Home/End 换页并同步面板；③ 单选组同样；④ checkbox 不进 roving（保持默认 tabindex）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';

/* 极简假 DOM：够 render() 用（createElement / appendChild / addEventListener / querySelectorAll / classList / setAttribute） */
function makeDoc() {
  const created = [];
  function El(tag) {
    const attrs = {};
    const kids = [];
    const listeners = {};
    const classes = new Set();
    const el = {
      tagName: String(tag).toUpperCase(),
      __kids: kids,
      __listeners: listeners,
      textContent: '',
      tabIndex: undefined,
      type: '',
      value: '',
      min: '', max: '', step: '',
      className: '',
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c)
      },
      setAttribute: (k, v) => { attrs[k] = String(v); if (k === 'class') el.className = String(v); },
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      appendChild: (c) => { kids.push(c); return c; },
      addEventListener: (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); },
      dispatch: (t, ev) => { (listeners[t] || []).forEach((fn) => fn(ev)); },
      focus: () => { el.__focused = true; },
      querySelectorAll: (sel) => {
        const out = [];
        const want = String(sel).replace(/[\[\]]/g, '');
        (function walk(n) {
          (n.__kids || []).forEach((c) => {
            const [k, v] = want.split('=');
            if (c.getAttribute && c.getAttribute(k) !== null && (v === undefined || c.getAttribute(k) === v)) out.push(c);
            walk(c);
          });
        })(el);
        return out;
      },
      querySelector: (sel) => el.querySelectorAll(sel)[0] || null
    };
    created.push(el);
    return el;
  }
  return { createElement: El, __all: created };
}

async function load() {
  const src = await import('node:fs').then((fs) => fs.readFileSync('renderer/embed-ui.js', 'utf8'));
  const win = {};
  const doc = makeDoc();
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', 'self', src)(win, doc, win);
  return { UI: win.MMEmbedUI, doc };
}

const tabsModel = () => ({
  ok: true, ui: 'tabs', title: '',
  items: [{ id: 'a', label: '甲', body: 'A 页' }, { id: 'b', label: '乙', body: 'B 页' }, { id: 'c', label: '丙', body: 'C 页' }]
});

describe('交互块键盘可达性', () => {
  it('页签组：只有选中项 tabindex=0（roving），其余 -1', async () => {
    const { UI, doc } = await load();
    const el = UI.render(doc, UI.normalize(tabsModel()), {});
    const btns = el.querySelectorAll('[data-mm-ui-item]');
    expect(btns.length).toBe(3);
    expect(btns[0].tabIndex).toBe(0);
    expect(btns[1].tabIndex).toBe(-1);
    expect(btns[2].tabIndex).toBe(-1);
    expect(btns[0].getAttribute('aria-selected')).toBe('true');
    expect(btns[1].getAttribute('aria-selected')).toBe('false');
  });

  it('→ 换到下一页，并同步面板与 roving tabindex', async () => {
    const { UI, doc } = await load();
    const el = UI.render(doc, UI.normalize(tabsModel()), {});
    const list = el.querySelectorAll('[data-mm-ui-item]')[0].__parent || null;
    /* 组上委托：直接对第一个按钮派发 keydown 冒泡到组 */
    const btns = el.querySelectorAll('[data-mm-ui-item]');
    const group = el.__kids[0];                       // 第一个子节点就是 .mm-ui-items 组
    group.dispatch('keydown', { key: 'ArrowRight', target: btns[0], preventDefault: () => {} });
    const after = el.querySelectorAll('[data-mm-ui-item]');
    expect(after[1].getAttribute('data-mm-ui-on')).toBe('1');
    expect(after[1].tabIndex).toBe(0);
    expect(after[0].tabIndex).toBe(-1);
    const panes = el.querySelectorAll('[data-mm-ui-pane]');
    expect(panes[1].getAttribute('data-mm-ui-on')).toBe('1');
  });

  it('Home / End 跳到首尾', async () => {
    const { UI, doc } = await load();
    const el = UI.render(doc, UI.normalize(tabsModel()), {});
    const group = el.__kids[0];
    const btns = el.querySelectorAll('[data-mm-ui-item]');
    group.dispatch('keydown', { key: 'End', target: btns[0], preventDefault: () => {} });
    expect(el.querySelectorAll('[data-mm-ui-item]')[2].getAttribute('data-mm-ui-on')).toBe('1');
    group.dispatch('keydown', { key: 'Home', target: el.querySelectorAll('[data-mm-ui-item]')[2], preventDefault: () => {} });
    expect(el.querySelectorAll('[data-mm-ui-item]')[0].getAttribute('data-mm-ui-on')).toBe('1');
  });

  it('单选组也是 roving；勾选组不进 roving（每项都可 Tab 到）', async () => {
    const { UI, doc } = await load();
    const radio = UI.render(doc, UI.normalize({ ok: true, ui: 'radio', items: [{ id: 'a', label: '甲' }, { id: 'b', label: '乙' }] }), {});
    const rb = radio.querySelectorAll('[data-mm-ui-item]');
    expect(rb[0].tabIndex).toBe(0);
    expect(rb[1].tabIndex).toBe(-1);

    const cb = UI.render(doc, UI.normalize({ ok: true, ui: 'checkbox', items: [{ id: 'a', label: '甲' }, { id: 'b', label: '乙' }] }), {});
    const cbs = cb.querySelectorAll('[data-mm-ui-item]');
    expect(cbs[0].tabIndex).toBeUndefined();
    expect(cbs[1].tabIndex).toBeUndefined();
  });
});
