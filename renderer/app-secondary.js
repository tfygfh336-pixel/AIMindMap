/* ============================================================
 * renderer/app-secondary.js —— 【tmwaorbjb】二级关联视图（未被人工确认的自动关联）
 *
 * 纪律（老板定的口径）：
 *   1. **默认关闭**：`enable()` 打开才画；关掉 ⇒ 一条都不画（画面与从前逐字节一致）。
 *   2. **阈值默认 ≥15**，可调；低分不画。
 *   3. **虚线 + 明显不同于一级**的颜色/透明度；一级边在 canvas 上（我们**不碰**），
 *      二级画在**独立 SVG 层**（`.mm-secondary-layer`）—— 这也是"一级边没被改动"的结构保证。
 *   4. 每条候选可见：**分数 + 依据类型（标签/关键词/结构）+ 依据原文**（悬停浮层；点线打开详情）。
 *   5. **忽略这一对**：写 `.mm-runtime/secondary/ignored-<project>.json`（运行时目录，**不进项目数据**）。
 *   6. 点线 ⇒ 用 `MM.aiView.focusNode()` 依次把两端带进视野（复用已有实现）。
 *
 * 数据来源：`desktop.app.secondaryCandidates(project)`（主进程只读 `<ROOT>/.mm-runtime/secondary/<project>.json`）。
 * ============================================================ */
(function () {
  'use strict';
  if (typeof window === 'undefined') return;
  const MM = window.MM = window.MM || {};

  const DEFAULT_THRESHOLD = 15;
  const state = {
    enabled: false, threshold: DEFAULT_THRESHOLD,
    pairs: [], ignored: new Set(), meta: null,
    drawn: 0, loadedFor: null, layer: null, tip: null
  };

  const KEY = (p) => String(p.a.id) + '|' + String(p.b.id);
  const SIGNAL_CN = { tag: '标签', kw: '关键词', struct: '结构' };

  function projectName() {
    try {
      const st = (window.MMApp && window.MMApp.getState) ? window.MMApp.getState() : null;
      return (st && st.project && st.project.name) || '';
    } catch (e) { return ''; }
  }

  function layer() {
    if (state.layer && state.layer.parentElement) return state.layer;
    const host = document.getElementById('jsmind_container');
    if (!host) return null;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'mm-secondary-layer');
    svg.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;'
      + 'pointer-events:none;z-index:3;overflow:visible;';
    host.appendChild(svg);
    state.layer = svg;
    return svg;
  }

  /* 节点中心（屏幕坐标），两个都在视口附近才画 */
  function nodeRect(id) {
    const el = document.querySelector('jmnode[nodeid="' + id + '"]');
    if (!el) return null;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return null;
    const r = el.getBoundingClientRect();
    if (r.width < 2) return null;
    return r;
  }

  function clear() {
    const svg = state.layer;
    if (svg) while (svg.firstChild) svg.removeChild(svg.firstChild);
    hideTip();
    state.drawn = 0;
  }

  function hideTip() {
    if (state.tip && state.tip.parentElement) state.tip.parentElement.removeChild(state.tip);
    state.tip = null;
  }

  function showTip(pair, x, y) {
    hideTip();
    const tip = document.createElement('div');
    tip.className = 'mm-secondary-tip';
    const ev = (pair.evidence || []).map((e) => '<li>' + escapeHtml(e) + '</li>').join('');
    tip.innerHTML = '<div class="st-head">二级关联 · ' + pair.score + ' 分 · '
      + (SIGNAL_CN[pair.mainSignal] || pair.mainSignal) + '</div>'
      + '<div class="st-pair">' + escapeHtml(pair.a.topic) + ' × ' + escapeHtml(pair.b.topic) + '</div>'
      + (ev ? '<ul class="st-ev">' + ev + '</ul>' : '<div class="st-ev">（无依据原文）</div>')
      + '<button class="st-ignore" type="button">忽略这一对</button>';
    tip.style.cssText = 'position:fixed;z-index:99;max-width:420px;background:#fffdf5;color:#3a2f10;'
      + 'border:1px solid #e0b74a;border-radius:8px;padding:8px 10px;font-size:12px;line-height:1.5;'
      + 'box-shadow:0 6px 24px rgba(0,0,0,.18);';
    tip.style.left = Math.min(x + 12, window.innerWidth - 440) + 'px';
    tip.style.top = Math.min(y + 12, window.innerHeight - 180) + 'px';
    tip.querySelector('.st-ignore').addEventListener('click', (e) => {
      e.stopPropagation();
      ignorePair(pair);
    });
    document.body.appendChild(tip);
    state.tip = tip;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /* 画：只画"两端都可见 + 分数达阈值 + 未被忽略"的 */
  function draw() {
    clear();
    if (!state.enabled) return 0;
    const svg = layer();
    if (!svg) return 0;
    const host = document.getElementById('jsmind_container');
    const hr = host.getBoundingClientRect();
    const pr = (document.getElementById('mindmap-container') || host).getBoundingClientRect();
    let n = 0;
    const frag = document.createDocumentFragment();
    state.pairs.forEach((p) => {
      if (Number(p.score) < state.threshold) return;
      if (state.ignored.has(KEY(p))) return;
      const ra = nodeRect(p.a.id);
      const rb = nodeRect(p.b.id);
      if (!ra || !rb) return;
      const ax = ra.left + ra.width / 2 - hr.left;
      const ay = ra.top + ra.height / 2 - hr.top;
      const bx = rb.left + rb.width / 2 - hr.left;
      const by = rb.top + rb.height / 2 - hr.top;
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', ax); line.setAttribute('y1', ay);
      line.setAttribute('x2', bx); line.setAttribute('y2', by);
      line.setAttribute('class', 'mm-secondary-edge');
      line.setAttribute('stroke', '#c98a00');
      line.setAttribute('stroke-width', '1.6');
      line.setAttribute('stroke-dasharray', '7 5');
      line.setAttribute('stroke-opacity', '0.75');
      line.style.pointerEvents = 'stroke';
      line.style.cursor = 'pointer';
      line.addEventListener('mouseenter', (e) => showTip(p, e.clientX, e.clientY));
      line.addEventListener('mousemove', (e) => { if (state.tip) { state.tip.style.left = Math.min(e.clientX + 12, window.innerWidth - 440) + 'px'; state.tip.style.top = Math.min(e.clientY + 12, window.innerHeight - 180) + 'px'; } });
      line.addEventListener('mouseleave', hideTip);
      line.addEventListener('click', (e) => {
        e.stopPropagation();
        if (MM.aiView && MM.aiView.focusNode) {
          MM.aiView.focusNode(p.a.id, { markMs: 8000 });
          setTimeout(() => { if (MM.aiView && MM.aiView.focusNode) MM.aiView.focusNode(p.b.id, { markMs: 8000 }); }, 350);
        }
      });
      frag.appendChild(line);
      n += 1;
    });
    svg.appendChild(frag);
    // 层级：贴着容器左上角，随滚动/缩放由 getBoundingClientRect 现算 ⇒ 每次 relayout 重画
    svg.style.left = '0px'; svg.style.top = '0px';
    svg.setAttribute('width', Math.round(pr.width));
    svg.setAttribute('height', Math.round(pr.height));
    state.drawn = n;
    return n;
  }

  async function load(force) {
    const pn = projectName();
    if (!pn) return { ok: false, reason: 'no-project' };
    if (!force && state.loadedFor === pn) return { ok: true, pairs: state.pairs.length, cached: true };
    const api = window.desktop && window.desktop.app;
    if (!api || !api.secondaryCandidates) return { ok: false, reason: 'no-ipc' };
    const res = await api.secondaryCandidates(pn);
    state.pairs = (res && res.pairs) || [];
    state.meta = (res && res.meta) || null;
    try {
      const ig = await api.secondaryIgnored(pn);
      state.ignored = new Set((ig && ig.ignored) || []);
    } catch (e) { state.ignored = new Set(); }
    state.loadedFor = pn;
    return { ok: !!(res && res.ok), pairs: state.pairs.length, ignored: state.ignored.size };
  }

  async function ignorePair(pair) {
    const pn = projectName();
    const key = KEY(pair);
    state.ignored.add(key);
    try {
      const api = window.desktop && window.desktop.app;
      if (api && api.secondaryIgnore) {
        const r = await api.secondaryIgnore(pn, key);
        if (r && r.ok) state.ignored = new Set(r.ignored || []);
      }
    } catch (e) { /* 写不进去也先本地忽略 */ }
    hideTip();
    draw();
    syncButton();
    return { ok: true, ignored: state.ignored.size };
  }

  function syncButton() {
    const btn = document.getElementById('mm-secondary-toggle');
    if (btn) {
      btn.classList.toggle('on', state.enabled);
      btn.textContent = state.enabled ? ('二级关联 · ' + state.drawn) : '二级关联';
      btn.title = state.enabled
        ? ('二级关联：已画 ' + state.drawn + ' 条（阈值 ≥' + state.threshold + '，已忽略 ' + state.ignored.size + ' 对）')
        : '二级关联：关闭（点一下打开；只画未被确认的自动关联，虚线）';
    }
    const thr = document.getElementById('mm-secondary-threshold');
    if (thr && document.activeElement !== thr) thr.value = String(state.threshold);
  }

  const api = {
    async state() {
      return { enabled: state.enabled, threshold: state.threshold, drawn: state.drawn,
        pairsLoaded: state.pairs.length, ignored: state.ignored.size,
        project: projectName(), meta: state.meta };
    },
    async enable(on) {
      await load(true);
      state.enabled = on !== false;
      const n = state.enabled ? draw() : (clear(), 0);
      syncButton();
      return await api.state();
    },
    async disable() { return api.enable(false); },
    async toggle() { return api.enable(!state.enabled); },
    async setThreshold(v) {
      const n = Number(v);
      if (isFinite(n) && n >= 0) state.threshold = n;
      if (state.enabled) draw();
      syncButton();
      return await api.state();
    },
    async reload() {
      await load(true);
      if (state.enabled) draw();
      syncButton();
      return await api.state();
    },
    async ignore(aId, bId) {
      const pair = state.pairs.filter((p) => (p.a.id === aId && p.b.id === bId)
        || (p.a.id === bId && p.b.id === aId))[0];
      if (!pair) return { ok: false, reason: 'pair-not-found' };
      return ignorePair(pair);
    },
    async sample(n) {
      const lim = Math.max(1, Math.min(20, n || 3));
      const list = state.pairs.filter((p) => Number(p.score) >= state.threshold
        && !state.ignored.has(KEY(p)))
        .sort((x, y) => y.score - x.score).slice(0, lim)
        .map((p) => ({ a: p.a, b: p.b, score: p.score,
          mainSignal: p.mainSignal, mainSignalCn: SIGNAL_CN[p.mainSignal] || p.mainSignal,
          evidence: p.evidence }));
      return { threshold: state.threshold, samples: list };
    },
    redraw: draw,
    _draw: draw
  };
  MM.secondaryView = api;

  /* 重排/缩放后重画（不动既有钩子：只在 `view.relayout` 之外叠加自己的——用 MutationObserver 太贵，
   * 这里挂到 `MM.lazyInstallHooks` 之后设置的那个 relayout 包装之外，包一层） */
  function hookRelayout() {
    let jm = null;
    try { const st = (window.MMApp && window.MMApp.getState) ? window.MMApp.getState() : null; jm = st && st.jm; } catch (e) { jm = null; }
    const vw = jm && jm.view;
    if (!vw || typeof vw.relayout !== 'function' || vw.__secondaryHooked) return false;
    vw.__secondaryHooked = true;
    const orig = vw.relayout;
    vw.relayout = function () {
      const r = orig.apply(vw, arguments);
      try { if (state.enabled) draw(); } catch (e) { /* 画不出不影响重排 */ }
      return r;
    };
    return true;
  }
  MM.secondaryHookRelayout = hookRelayout;

  /* 工具栏按钮（index.html 里那颗）绑定 */
  document.addEventListener('DOMContentLoaded', () => {
    const btn = document.getElementById('mm-secondary-toggle');
    if (btn) btn.addEventListener('click', () => { api.toggle(); });
    const thr = document.getElementById('mm-secondary-threshold');
    if (thr) {
      thr.addEventListener('change', () => api.setThreshold(thr.value));
      thr.addEventListener('keydown', (e) => { if (e.key === 'Enter') api.setThreshold(thr.value); });
    }
    const ign = document.getElementById('mm-secondary-ignored');
    if (ign) ign.addEventListener('click', () => {
      const pn = projectName();
      const api2 = window.desktop && window.desktop.app;
      if (api2 && api2.secondaryIgnored) api2.secondaryIgnored(pn).then((r) => {
        alert('已忽略 ' + (((r && r.ignored) || []).length) + ' 对\n' + ((r && r.ignored) || []).join('\n'));
      });
    });
  });
})();
