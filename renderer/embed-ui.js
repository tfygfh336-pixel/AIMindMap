/* ============================================================
 * renderer/embed-ui.js —— **交互组件块**（`node.embed.kind:'ui'`）的声明式渲染
 * ------------------------------------------------------------
 * 这个模块存在的唯一理由：让块**能点**，同时**绝不执行任何脚本**。
 *
 * 三条边界（别越）：
 *   · **零脚本**：交互全部由声明式描述（`ui` + `items`）+ 原生 DOM 事件实现；
 *     从不 `innerHTML`、从不 `eval`、从不 `new Function` —— 标签一律 `textContent`。
 *   · **零网络**：不加载任何外部资源；图标用既有 token / 内联字符。
 *   · **零落盘**：勾选/切 tab/拖滑块**只在内存**（模块内 WeakMap），不写 `projects/`。
 *     刷新或重开项目即回到声明里的初值 —— 这是**契约**，不是缺陷。
 *
 * 支持的五种（封闭表，与 `src/schema.js` 的 `EMBED_UI` 同一套）：
 *   buttons  按钮组（点一下高亮/取消，多选）
 *   checkbox 勾选组（可多选）
 *   radio    单选组（选一个）
 *   slider   滑块（一个数 + 刻度）
 *   tabs     页签（切一块文字面板）
 *
 * 形状（`node.embed`）：
 *   { kind:'ui', ui:'tabs', title?, items:[{id,label,body?,checked?}], min?,max?,value?,step? , w,h }
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMEmbedUI = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const UIS = Object.freeze(['buttons', 'checkbox', 'radio', 'slider', 'tabs']);
  const LIMITS = Object.freeze({ maxItems: 12, maxLabel: 24, maxBody: 400, maxTitle: 60 });

  /** 只判"够不够画"（结构判据）；盘上那份由 `src/schema.js` 在同一套字段上判 */
  function normalize(spec) {
    const raw = (spec && typeof spec === 'object') ? spec : {};
    const ui = typeof raw.ui === 'string' ? raw.ui.trim() : '';
    const out = { ok: false, reason: '', ui: ui, title: '', items: [], min: 0, max: 100, value: 0, step: 1 };
    if (UIS.indexOf(ui) < 0) {
      out.reason = '不认识的交互组件 ' + JSON.stringify(ui) + '（只认 ' + UIS.join(' / ') + '）';
      return out;
    }
    out.title = typeof raw.title === 'string' ? String(raw.title).slice(0, LIMITS.maxTitle) : '';
    if (ui === 'slider') {
      const min = num(raw.min, 0), max = num(raw.max, 100), step = num(raw.step, 1);
      if (!(max > min)) { out.reason = 'slider 的 max 必须大于 min（收到 min=' + raw.min + ', max=' + raw.max + '）'; return out; }
      out.min = min; out.max = max; out.step = step > 0 ? step : 1;
      out.value = Math.min(out.max, Math.max(out.min, num(raw.value, min)));
      out.ok = true;
      return out;
    }
    const items = Array.isArray(raw.items) ? raw.items : null;
    if (!items || !items.length) { out.reason = ui + ' 需要 items（至少 1 项 {id,label}）'; return out; }
    if (items.length > LIMITS.maxItems) { out.reason = ui + ' 的 items 有 ' + items.length + ' 项，超过上限 ' + LIMITS.maxItems; return out; }
    const seen = Object.create(null);
    for (let i = 0; i < items.length; i++) {
      const it = items[i] && typeof items[i] === 'object' ? items[i] : {};
      const id = String(it.id === undefined ? '' : it.id).trim();
      if (!id) { out.reason = ui + '.items[' + i + '] 缺 id'; return out; }
      if (seen[id]) { out.reason = ui + ' 的 id 重复：' + JSON.stringify(id); return out; }
      seen[id] = true;
      const label = String(it.label === undefined ? id : it.label).slice(0, LIMITS.maxLabel);
      const body = it.body === undefined ? '' : String(it.body).slice(0, LIMITS.maxBody);
      out.items.push({ id: id, label: label || id, body: body, checked: it.checked === true });
    }
    if (ui === 'radio' || ui === 'tabs') {
      /* 单选/页签：`value` 指哪一项就是哪一项；没给就第一项（**声明里的初值**，不是记忆） */
      const want = String(raw.value === undefined ? '' : raw.value);
      out.value = seen[want] ? want : out.items[0].id;
    }
    out.ok = true;
    return out;
  }

  function num(v, dflt) {
    return (typeof v === 'number' && isFinite(v)) ? v : dflt;
  }

  /**
   * **纯状态机**：给定当前状态 + 一次动作，返回新状态（不改入参）。
   * 动作只有两种：`{type:'toggle', id}`（按钮/勾选）与 `{type:'select', id}`（单选/页签）、
   * `{type:'slide', value}`（滑块）。渲染层只负责把事件翻译成动作 —— 状态迁移**只有这一处**。
   */
  function reduce(model, state, action) {
    const s = state && typeof state === 'object' ? state : initState(model);
    const next = { active: Object.assign({}, s.active), value: s.value };
    if (!action || !model || !model.ok) return next;
    if (action.type === 'toggle') {
      if (model.ui === 'radio' || model.ui === 'tabs') return next;
      next.active[action.id] = !next.active[action.id];
    } else if (action.type === 'select') {
      if (model.ui === 'radio' || model.ui === 'tabs') next.value = String(action.id);
      else next.active[action.id] = !next.active[action.id];
    } else if (action.type === 'slide') {
      if (model.ui === 'slider') {
        const v = Number(action.value);
        if (isFinite(v)) next.value = Math.min(model.max, Math.max(model.min, v));
      }
    }
    return next;
  }

  function initState(model) {
    const active = Object.create(null);
    (model && model.items || []).forEach(function (it) { if (it.checked) active[it.id] = true; });
    return { active: active, value: (model && model.value) || '' };
  }

  /* ------------------------------------------------------------------
   * 渲染：**元素树**（`createElement` + `textContent`），零 innerHTML
   * ------------------------------------------------------------------ */
  function render(doc, model, opts) {
    const o = opts || {};
    const el = doc.createElement('div');
    el.className = 'mm-ui';
    el.setAttribute('data-mm-ui', model.ui);
    if (!model.ok) {
      el.setAttribute('data-mm-ui-error', '1');
      const err = doc.createElement('div');
      err.className = 'mm-ui-error';
      err.textContent = '渲染失败：' + model.reason;
      el.appendChild(err);
      return el;
    }
    let state = o.state || initState(model);   /* let：交互会推进它（只在这个元素上，不落盘） */
    if (model.title) {
      const t = doc.createElement('div');
      t.className = 'mm-ui-title';
      t.textContent = model.title;
      el.appendChild(t);
    }
    const onChange = (typeof o.onChange === 'function') ? o.onChange : function () {};

    const paint = function () {
      el.setAttribute('data-mm-ui-value', String(state.value === undefined ? '' : state.value));
      const on = Object.keys(state.active).filter(function (k) { return state.active[k]; });
      el.setAttribute('data-mm-ui-active', on.join(','));
      Array.prototype.forEach.call(el.querySelectorAll('[data-mm-ui-item]'), function (node) {
        const id = node.getAttribute('data-mm-ui-item');
        const active = (model.ui === 'radio' || model.ui === 'tabs') ? (String(state.value) === id) : !!state.active[id];
        node.setAttribute('aria-pressed', active ? 'true' : 'false');
        node.setAttribute('data-mm-ui-on', active ? '1' : '0');
        if (active) node.classList.add('is-active'); else node.classList.remove('is-active');
        /* 键盘可达性（P2/M3 的"键盘"）：页签/单选是**一组中只有一个 tabindex=0**
         * （roving tabindex：Tab 进来落在当前选中项上，再用 ←→ 在组内移动）。 */
        if (model.ui === 'tabs' || model.ui === 'radio') {
          node.tabIndex = active ? 0 : -1;
          if (model.ui === 'tabs') node.setAttribute('aria-selected', active ? 'true' : 'false');
        }
      });
    };

    if (model.ui === 'slider') {
      const row = doc.createElement('div');
      row.className = 'mm-ui-slider';
      const range = doc.createElement('input');
      range.type = 'range';
      range.min = String(model.min); range.max = String(model.max); range.step = String(model.step);
      range.value = String(state.value === '' ? model.value : state.value);
      range.setAttribute('data-mm-ui-range', '1');
      const out = doc.createElement('span');
      out.className = 'mm-ui-readout';
      out.textContent = String(range.value);
      range.addEventListener('input', function () {
        out.textContent = String(range.value);
        state = reduce(model, state, { type: 'slide', value: range.value });
        paint();
        onChange(state);
      });
      const ticks = doc.createElement('span');
      ticks.className = 'mm-ui-ticks';
      ticks.textContent = String(model.min) + ' — ' + String(model.max);
      row.appendChild(range); row.appendChild(out); row.appendChild(ticks);
      el.appendChild(row);
      paint();
      el.__mmUiState = state;
      return el;
    }

    const list = doc.createElement('div');
    list.className = 'mm-ui-items';
    const bodies = [];
    model.items.forEach(function (it) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'mm-ui-item';
      b.setAttribute('data-mm-ui-item', it.id);
      b.setAttribute('role', model.ui === 'tabs' ? 'tab' : (model.ui === 'radio' ? 'radio' : 'button'));
      b.textContent = it.label;
      b.addEventListener('click', function () {
        state = reduce(model, state, { type: (model.ui === 'radio' || model.ui === 'tabs') ? 'select' : 'toggle', id: it.id });
        paint(); syncBody();
        onChange(state);
      });
      list.appendChild(b);
      if (model.ui === 'tabs') {
        const pane = doc.createElement('div');
        pane.className = 'mm-ui-pane';
        pane.setAttribute('data-mm-ui-pane', it.id);
        pane.textContent = it.body || '（这一页没有正文）';
        bodies.push(pane);
      }
    });
    el.appendChild(list);

    /* 键盘（P2/M3 的"键盘"这一格）：页签/单选组支持 ←→ ↑↓ Home End ——
     * 事件用**组上委托**（不给每个按钮各挂一个监听，块销毁时随容器一起没）。
     * 按钮/勾选的 Enter/Space 是 `<button>` 原生行为，不重复实现。 */
    if (model.ui === 'tabs' || model.ui === 'radio') {
      list.addEventListener('keydown', function (ev) {
        const k = ev && ev.key;
        if (k !== 'ArrowRight' && k !== 'ArrowDown' && k !== 'ArrowLeft' && k !== 'ArrowUp'
          && k !== 'Home' && k !== 'End') return;
        const btns = Array.prototype.slice.call(el.querySelectorAll('[data-mm-ui-item]'));
        const i = btns.indexOf(ev.target);
        if (i < 0) return;
        /* ⚠️ 必须 stopPropagation：画布的键盘导航监听挂在 document 冒泡段（app-view.js:2838），
         * 而块就住在 jmnode 里 ⇒ 不挡住的话，按 ← → 会被当成"在画布上换节点"，页签永远不换。
         * （真帧读数：不挡时按 → 后仍停在在第一页） */
        if (ev.preventDefault) ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();
        let n = i;
        if (k === 'ArrowRight' || k === 'ArrowDown') n = (i + 1) % btns.length;
        else if (k === 'ArrowLeft' || k === 'ArrowUp') n = (i - 1 + btns.length) % btns.length;
        else if (k === 'Home') n = 0;
        else n = btns.length - 1;
        state = reduce(model, state, { type: 'select', id: btns[n].getAttribute('data-mm-ui-item') });
        paint(); syncBody(); onChange(state);
        if (btns[n] && btns[n].focus) { try { btns[n].focus(); } catch (e) { /* 不可聚焦也不影响选中 */ } }
      });
    }

    function syncBody() {
      bodies.forEach(function (pane) {
        const on = String(state.value) === pane.getAttribute('data-mm-ui-pane');
        pane.setAttribute('data-mm-ui-on', on ? '1' : '0');
        if (on) pane.classList.add('is-active'); else pane.classList.remove('is-active');
      });
    }
    if (bodies.length) {
      const box = doc.createElement('div');
      box.className = 'mm-ui-panes';
      bodies.forEach(function (p) { box.appendChild(p); });
      el.appendChild(box);
      syncBody();
    }
    paint();
    el.__mmUiState = state;
    return el;
  }

  return { UIS: UIS, LIMITS: LIMITS, normalize: normalize, reduce: reduce, initState: initState, render: render };
});
