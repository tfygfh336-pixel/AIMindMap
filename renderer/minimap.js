/* ============================================================
 * renderer/minimap.js —— 画布小地图（卡 tmw53z0zt）
 * ------------------------------------------------------------
 * 三件事，只做这三件：
 *   ① 右下角缩略图 + 视口框，可折叠/展开；**偏好存本机**（`localStorage['aimm.minimap']`），
 *      不进项目 JSON（换项目/导出都不带它）。
 *   ② 点/拖缩略图 ⇒ 主画布跳到对应世界坐标（走 `MM.setViewTransform` 这个**唯一**的视图入口）。
 *   ③ 数据只读既有布局：`jm.mind.nodes[*]._data.view` 的 `abs_x/abs_y/width/height`（与 app-core 同一个来源），
 *      不新建第二套坐标；5k 节点只在"树签名变了"时重画一次，平移/缩放只改视口框。
 *
 * 性能口径（判据在 `.review/20261107-minimap/`）：
 *   · 节点绘制 = 一次 `refreshTree()`（O(n)），不在每帧跑；
 *   · 平移/缩放 = 只重画视口框（O(1)），且 500ms 轮询只在面板打开时进行。
 * ============================================================ */
(function (root) {
  'use strict';
  const MM = root.MM = root.MM || {};
  const KEY = 'aimm.minimap';
  const W = 208, H = 150;
  const REDUCE = () => {
    try { return !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
  };

  let panel = null, canvas = null, ctx = null, boxEl = null;
  let open = true;
  let visible = true;      // 【tmw8uu9sv】整块显示与否（菜单开关）
  let scale = 1, offX = 0, offY = 0;         // 世界 → 画布
  let treeSig = '';
  let lastPan = '';
  let timer = null;

  /* 【tmw8uu9sv】同一个 key 升级成 JSON：{open, visible, xPct, yPct}
   * 兼容旧值：'0' ⇒ {open:false}；'1'/缺失 ⇒ 默认。**不新造 key**。 */
  const PREF_DEFAULT = { open: true, visible: true, xPct: null, yPct: null };
  function prefAll() {
    try {
      const raw = root.localStorage && root.localStorage.getItem(KEY);
      if (raw === '0') return Object.assign({}, PREF_DEFAULT, { open: false });
      if (raw === '1' || raw == null) return Object.assign({}, PREF_DEFAULT);
      const j = JSON.parse(raw) || {};
      return Object.assign({}, PREF_DEFAULT, j);
    } catch (e) { return Object.assign({}, PREF_DEFAULT); }
  }
  function prefSave(patch) {
    const next = Object.assign(prefAll(), patch || {});
    try { if (root.localStorage) root.localStorage.setItem(KEY, JSON.stringify(next)); } catch (e) { /* 无痕模式：本次生效即可 */ }
    return next;
  }

  function jmOf() { try { return (MM.state && MM.state.jm) || null; } catch (e) { return null; } }

  /** 读一次全树：返回 {minX,minY,maxX,maxY,nodes:[{x,y,w,h}]}（只读既有布局）。 */
  function treeOf(jm) {
    const out = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, nodes: [] };
    const map = (jm && jm.mind && jm.mind.nodes) || null;
    if (!map) return out;
    for (const id in map) {
      const n = map[id];
      const v = n && n._data && n._data.view;
      if (!v || v.abs_x === undefined) continue;
      const x = v.abs_x, y = v.abs_y, w = v.width || 1, h = v.height || 1;
      out.nodes.push({ x: x, y: y, w: w, h: h });
      if (x < out.minX) out.minX = x;
      if (y < out.minY) out.minY = y;
      if (x + w > out.maxX) out.maxX = x + w;
      if (y + h > out.maxY) out.maxY = y + h;
    }
    if (!out.nodes.length) { out.minX = out.minY = 0; out.maxX = out.maxY = 1; }
    return out;
  }

  function fit(tree) {
    const w = Math.max(1, tree.maxX - tree.minX), h = Math.max(1, tree.maxY - tree.minY);
    const pad = 6;
    scale = Math.min((W - pad * 2) / w, (H - pad * 2) / h);
    offX = pad + (W - pad * 2 - w * scale) / 2 - tree.minX * scale;
    offY = pad + (H - pad * 2 - h * scale) / 2 - tree.minY * scale;
  }

  function draw() {
    if (!ctx) return;
    const jm = jmOf();
    const tree = treeOf(jm);
    const sig = tree.nodes.length + ':' + Math.round(tree.minX) + ':' + Math.round(tree.minY) + ':' + Math.round(tree.maxX) + ':' + Math.round(tree.maxY);
    if (sig !== treeSig) {            // 树变了才重算映射
      treeSig = sig;
      fit(tree);
      paintTree(tree);
    }
    paintViewport();
  }

  function paintTree(tree) {
    ctx.clearRect(0, 0, W, H);
    ctx.clearRect(0, 0, W, H);
    /* 节点颜色取 token（Canvas 不继承 CSS） */
    try {
      const v = getComputedStyle(document.documentElement).getPropertyValue('--ink-3').trim();
      ctx.fillStyle = v || '#98a1ab';
    } catch (e) { ctx.fillStyle = '#98a1ab'; }
    for (let i = 0; i < tree.nodes.length; i++) {
      const n = tree.nodes[i];
      ctx.fillRect(n.x * scale + offX, n.y * scale + offY, Math.max(1, n.w * scale), Math.max(1, n.h * scale));
    }
  }

  function paintViewport() {
    if (!ctx) return;
    const px = (MM.getPanState && MM.getPanState()) || { s: 1, x: 0, y: 0 };
    const vw = W / px.s, vh = H / px.s;       // 视口在世界坐标里的尺寸（以面板像素近似）
    const x = (-px.x / px.s) * scale + offX;
    const y = (-px.y / px.s) * scale + offY;
    // 视口框先擦后画：直接整体重画（O(1)，只画框）
    if (lastPan && lastPan !== '') {
      // 重画节点（成本 O(n)）会拖慢 5k；用"快照层"避免：在 canvas 上用第二个离屏？这里改为整幅重绘仅当树变，
      // 视口框画在**上层 DOM** 上 —— 见 boxEl。
    }
    lastPan = px.s + ':' + Math.round(px.x) + ':' + Math.round(px.y);
    boxEl.style.left = x + 'px';
    boxEl.style.top = y + 'px';
    boxEl.style.width = Math.max(4, vw * scale) + 'px';
    boxEl.style.height = Math.max(4, vh * scale) + 'px';
  }

  /** 点/拖缩略图 ⇒ 把该世界坐标移到画布中心（唯一视图入口） */
  function jumpAt(clientX, clientY) {
    if (!canvas || !MM.setViewTransform) return false;
    const r = canvas.getBoundingClientRect();
    const wx = (clientX - r.left - offX) / scale;
    const wy = (clientY - r.top - offY) / scale;
    const px = MM.getPanState() || { s: 1, x: 0, y: 0 };
    const view = document.getElementById('mindmap-container') || canvas.ownerDocument.body;
    const cw = view.clientWidth || 800, ch = view.clientHeight || 600;
    MM.setViewTransform({ s: px.s, x: cw / 2 - wx * px.s, y: ch / 2 - wy * px.s });
    return true;
  }

  function mount(doc) {
    const d = doc || document;
    if (panel) return panel;
    const wrap = d.createElement('div');
    wrap.className = 'mm-minimap';
    wrap.setAttribute('data-mm-minimap', '1');
    const head = d.createElement('div');
    head.className = 'mm-minimap-head';
    const title = d.createElement('span');
    title.textContent = '小地图';
    const btn = d.createElement('button');
    btn.type = 'button';
    btn.className = 'mm-minimap-toggle';
    btn.textContent = '收起';
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      open = !open;
      prefSave({ open: open });
      wrap.setAttribute('data-mm-minimap-collapsed', open ? '0' : '1');
      btn.textContent = open ? '收起' : '展开';
    });
    /* 【tmw8uu9sv】② 标题条拖动：只改元素位置（transform/left/top），**不碰树** ⇒ 不触发重绘；
     * 松手存百分比（窗口缩放不跑偏），并夹在可视区内（不许拖丢）。 */
    (function () {
      const pref = prefAll();
      visible = pref.visible !== false;
      if (!visible) wrap.style.display = 'none';
      const applyPct = () => {
        const pr = prefAll();
        if (pr.xPct == null || pr.yPct == null) return;
        const vw = root.innerWidth || 0, vh = root.innerHeight || 0;
        wrap.style.left = Math.round(pr.xPct * (vw - wrap.offsetWidth)) + 'px';
        wrap.style.top = Math.round(pr.yPct * (vh - wrap.offsetHeight)) + 'px';
        wrap.style.right = 'auto'; wrap.style.bottom = 'auto';
      };
      head.addEventListener('mousedown', function (e) {
        if (e.button !== 0) return;
        if (e.target && e.target.closest && e.target.closest('.mm-minimap-toggle')) return;
        e.preventDefault();
        const r0 = wrap.getBoundingClientRect();
        const dx = e.clientX - r0.left, dy = e.clientY - r0.top;
        const move = (ev) => {
          const vw = root.innerWidth || 0, vh = root.innerHeight || 0;
          let x = ev.clientX - dx, y = ev.clientY - dy;
          x = Math.max(0, Math.min(x, vw - wrap.offsetWidth));
          y = Math.max(0, Math.min(y, vh - wrap.offsetHeight));
          wrap.style.left = Math.round(x) + 'px';
          wrap.style.top = Math.round(y) + 'px';
          wrap.style.right = 'auto'; wrap.style.bottom = 'auto';
        };
        const up = () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          const vw = root.innerWidth || 0, vh = root.innerHeight || 0;
          const rr = wrap.getBoundingClientRect();
          prefSave({ xPct: vw > wrap.offsetWidth ? rr.left / (vw - wrap.offsetWidth) : 0,
                     yPct: vh > wrap.offsetHeight ? rr.top / (vh - wrap.offsetHeight) : 0 });
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });
      applyPct();
      root.addEventListener('resize', applyPct);
      MM.minimapSetVisible = function (v) {
        visible = v !== false;
        prefSave({ visible: visible });
        wrap.style.display = visible ? '' : 'none';
        return visible;
      };
      MM.minimapVisible = function () { return visible; };
      try { if (root.desktop && root.desktop.minimapState) root.desktop.minimapState(visible); } catch (e) { }
      try { if (root.desktop && root.desktop.onMinimapVisible) root.desktop.onMinimapVisible(function (v) { MM.minimapSetVisible(v); }); } catch (e) { }
    })();
    head.appendChild(title); head.appendChild(btn);
    const stage = d.createElement('div');
    stage.className = 'mm-minimap-stage';
    const cv = d.createElement('canvas');
    cv.width = W; cv.height = H; cv.className = 'mm-minimap-canvas';
    const bx = d.createElement('div');
    bx.className = 'mm-minimap-view';
    stage.appendChild(cv); stage.appendChild(bx);
    wrap.appendChild(head); wrap.appendChild(stage);
    d.body.appendChild(wrap);
    panel = wrap; canvas = cv; ctx = cv.getContext('2d'); boxEl = bx;
    open = prefRead() !== '0';
    wrap.setAttribute('data-mm-minimap-collapsed', open ? '0' : '1');
    btn.textContent = open ? '收起' : '展开';

    let dragging = false;
    const onMove = (e) => { if (dragging) { jumpAt(e.clientX, e.clientY); } };
    cv.addEventListener('pointerdown', (e) => { dragging = true; try { cv.setPointerCapture(e.pointerId); } catch (err) {} jumpAt(e.clientX, e.clientY); });
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerup', () => { dragging = false; });
    cv.addEventListener('pointercancel', () => { dragging = false; });

    timer = setInterval(function () {
      if (!open) return;
      try { draw(); } catch (e) { /* 单次绘制失败不挡主流程 */ }
    }, 500);
    draw();
    return wrap;
  }

  MM.minimap = {
    KEY: KEY,
    mount: mount,
    refresh: draw,
    isOpen: function () { return open; },
    toggle: function (v) { if (panel) { open = v === undefined ? !open : !!v; prefWrite(open); panel.setAttribute('data-mm-minimap-collapsed', open ? '0' : '1'); } return open; },
    jumpAt: jumpAt,
    _treeOf: treeOf,
    _prefersReduced: REDUCE
  };
})(typeof self !== 'undefined' ? self : this);
