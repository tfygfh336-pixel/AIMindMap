/* ============================================================
 * renderer/mm-visual-block.js —— 详情里的「自己额外画」四种块（卡 tmwbp48oj）
 * ------------------------------------------------------------
 * 纪律：**画法只有一份**。
 *   渲染器 = `renderer/vendor/mm-visual/client.js`，**逐字节拷自**
 *   `D:\.user_skills\dsh-inline-visual\lib\client.js`（MIT，v0.1.0，sha256 06d1199e471052d0…）。
 *   本文件只做三件事：①给那份客户端补一个最小 `__ModuleLoader__` 壳把它装起来；
 *   ②把正文里的 `mm-visual` 代码块换成卡片；③给 sketch 加一层**拖动/连箭头**的外壳
 *   （拖动只改 JSON 里的 x/y，不改渲染器）。
 *
 * 为什么拷而不是外链：MindMap 运行时不保证 dsh-inline-visual 插件目录存在；
 * 拷贝能保证"同一份实现"可控且可审计（升级时用同一条 cp 覆盖 + 对 sha）。
 * 上游升级动作写在 `renderer/vendor/mm-visual/README.md`。
 * ============================================================ */
'use strict';
(function () {
  const MM = (window.MM = window.MM || {});
  let loading = null;

  /** 最小模块装载器：上游 client.js 结尾会调 `__ModuleLoader__.load({id,factory})`。
   *  我们只需要它执行副作用（暴露 `window.__dshInlineVisual`），factory 收下不用。 */
  function ensureLoader() {
    if (window.__ModuleLoader__ && window.__ModuleLoader__.load) return;
    const fakes = [];
    window.__ModuleLoader__ = { load: function (m) { try { if (m && typeof m.factory === 'function') fakes.push(m.factory()); } catch (e) { } }, list: function () { return fakes; } };
  }

  function load() {
    if (window.__dshInlineVisual && window.__dshInlineVisual.renderSpec) return Promise.resolve(window.__dshInlineVisual);
    if (loading) return loading;
    ensureLoader();
    loading = new Promise(function (res, rej) {
      const s = document.createElement('script');
      s.src = 'vendor/mm-visual/client.js';
      s.onload = function () { res(window.__dshInlineVisual || null); };
      s.onerror = function () { loading = null; rej(new Error('vendor/mm-visual/client.js 加载失败')); };
      document.head.appendChild(s);
    });
    return loading;
  }

  /** 一份 spec → {svg,width,height}（渲染器原样返回，不二次加工） */
  function render(spec) {
    const api = window.__dshInlineVisual;
    if (!api || !api.renderSpec) throw new Error('渲染器未加载');
    return api.renderSpec(spec);
  }

  function parse(text) {
    const api = window.__dshInlineVisual;
    if (!api || !api.parseCard) throw new Error('渲染器未加载');
    return api.parseCard(text);
  }

  /** 把容器里所有 `pre[data-lang="mm-visual"]` 换成卡片。返回渲染成功的块数。 */
  function enhance(container) {
    if (!container) return 0;
    const blocks = Array.prototype.slice.call(container.querySelectorAll('pre[data-lang="mm-visual"], pre[data-lang="mmv"]'));
    if (!blocks.length) return 0;
    let n = 0;
    blocks.forEach(function (pre) {
      const code = pre.querySelector('code') || pre;
      const src = String(code.textContent || '');
      const parsed = parse(src);
      const card = document.createElement('div');
      card.className = 'mmv-card';
      card.setAttribute('data-mmv', parsed.ok ? parsed.kind : 'error');
      card.setAttribute('data-mmv-src', src);
      card.setAttribute('data-mmv-index', String(n));
      if (!parsed.ok) {
        card.textContent = '这块画不出来：' + parsed.reason;
        card.className = 'mmv-card is-error';
        pre.parentNode.replaceChild(card, pre);
        return;
      }
      try {
        const out = render(parsed);
        card.innerHTML = out.svg;
        card.setAttribute('data-mmv-w', String(out.width));
        card.setAttribute('data-mmv-h', String(out.height));
        card._mmvSpec = parsed;
        if (parsed.kind === 'sketch') makeSketchInteractive(card, parsed, src, pre);
        pre.parentNode.replaceChild(card, pre);
        n += 1;
      } catch (e) {
        card.textContent = '渲染失败：' + ((e && e.message) || e);
        card.className = 'mmv-card is-error';
        pre.parentNode.replaceChild(card, pre);
      }
    });
    return n;
  }

  /* ---------------- sketch：拖动摆位 + 连箭头（只改 JSON 文本） ---------------- */

  /** 把 spec 的 boxes 写回 JSON 文本（保留 arrows/kind/title 等其它字段） */
  function specToText(spec) {
    const out = { kind: 'sketch' };
    if (spec.title) out.title = spec.title;
    out.items = spec.boxes.map(function (b) { return { id: b.id, label: b.label, x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) }; });
    out.arrows = (spec.arrows || []).map(function (a) { return a.label ? { from: a.from, to: a.to, label: a.label } : { from: a.from, to: a.to }; });
    return JSON.stringify(out, null, 2);
  }

  /** 让一张已渲染的 sketch 卡可拖：所有方框加绝对定位的透明抓手上（坐标与 SVG 同尺度）。 */
  function makeSketchInteractive(card, spec, srcText, pre) {
    const svg = card.querySelector('svg');
    if (!svg) return;
    const w = Number(card.getAttribute('data-mmv-w')) || svg.viewBox.baseVal.width || 560;
    const h = Number(card.getAttribute('data-mmv-h')) || svg.viewBox.baseVal.height || 200;
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', String(h));
    card.style.position = 'relative';
    const layer = document.createElement('div');
    layer.className = 'mmv-hit';
    layer.style.cssText = 'position:absolute;left:0;top:0;right:0;bottom:0';
    card.appendChild(layer);

    const scale = function () { return (svg.getBoundingClientRect().width || w) / w; };
    let drag = null;
    spec.boxes.forEach(function (box) {
      const hit = document.createElement('div');
      hit.setAttribute('data-mmv-box', box.id);
      hit.title = box.label + '（拖动改位置）';
      hit.style.cssText = 'position:absolute;cursor:move;background:transparent;border:1px dashed transparent';
      const place = function () {
        const k = scale();
        hit.style.left = (box.x * k) + 'px'; hit.style.top = (box.y * k) + 'px';
        hit.style.width = (box.w * k) + 'px'; hit.style.height = (box.h * k) + 'px';
      };
      place();
      hit.addEventListener('pointerdown', function (ev) {
        ev.preventDefault();
        const k = scale();
        drag = { box: box, hit: hit, k: k, sx: ev.clientX, sy: ev.clientY, ox: box.x, oy: box.y };
        hit.setPointerCapture && hit.setPointerCapture(ev.pointerId);
      });
      hit.addEventListener('pointermove', function (ev) {
        if (!drag || drag.box !== box) return;
        box.x = Math.round(drag.ox + (ev.clientX - drag.sx) / drag.k);
        box.y = Math.round(drag.oy + (ev.clientY - drag.sy) / drag.k);
        place();
      });
      const end = function () {
        if (!drag || drag.box !== box) return;
        drag = null;
        /* 写回正文 JSON（真源是文本，不是内存） —— 交给宿主回调 */
        if (typeof card._mmvOnChange === 'function') card._mmvOnChange(specToText(spec));
      };
      hit.addEventListener('pointerup', end);
      hit.addEventListener('pointercancel', end);
      layer.appendChild(hit);
    });
    // 缩放窗口时重排抓手
    window.addEventListener('resize', function () { Array.prototype.slice.call(layer.children).forEach(function (el) { const b = spec.boxes.find(function (x) { return x.id === el.getAttribute('data-mmv-box'); }); if (b) { const k = scale(); el.style.left = (b.x * k) + 'px'; el.style.top = (b.y * k) + 'px'; } }); });
  }

  MM.mmvLoad = load;
  MM.mmvEnhance = enhance;
  MM.mmvParse = parse;
  MM.mmvRender = render;
  MM.mmvSpecToText = specToText;
})(typeof window !== 'undefined' ? window : this);
