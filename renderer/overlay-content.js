/* ============================================================
 * renderer/overlay-content.js —— 浮层的**内容分派器**：一个入口，按 kind 决定画什么
 * ------------------------------------------------------------
 * 为什么有这一层（老板 2026-11-11 口径）：浮层不只用来显示"DSH 想画进画布的东西"，
 * 它还要能承载**一份独立内容** —— 典型场景就是「节点详情里一个链接，点开是浮层，
 * 浮层里是一份独立笔记」。
 *
 * ## 分工（写清在这，免得下一个人再发明第四种入口）
 *   · **轻内容 → 浮层**（本文件）：看一眼就走、不需要拖动/缩放/长时间停留在前面的东西。
 *     四种 kind：`subtree`（节点子树）· `project`（整个项目概览）· `note`（独立笔记 = 关联笔记实体）
 *     · `visual`（mm-visual 块，四种 tree/layers/flow/sketch）。
 *   · **重内容 → 独立小窗**（`renderer/draft-map.html` + `draft-map.js`）：要拖动、要长时间看、
 *     要和人来回改的（草稿图、大块可视化）。判据不是"内容长短"，而是**是否需要持续操作**。
 *   · 正文里仍然可以**静态**展示（svg/图片），但"要操作"的一律走上面两条。
 *
 * ## 三条硬口径
 *   ① **一个入口**：`MM.openInOverlay(kind, id, opts)`。加一种内容 = 加一个 kind 分支 +
 *      在 `KINDS` 里登记，**不许**再新写一套 `overlayXxx.open()`。
 *   ② **内容由 id 决定**：`subtree`/`visual` 的 id 是节点 id，`note` 是关联笔记 id，
 *      `project` 是项目名（不给 = 当前项目）。调用方只说"要看谁"。
 *   ③ **不写盘**：只读 `MM.getState()` 的内存数据；`projects/` 一个字节不动。
 *
 * 与既有 kind 的关系（**不改它们**）：`ref`（站内链接那个小文本框）、`sandbox`、`mm-embed`
 * 各有自己的订阅者，本文件不接管、不改写；本文件只认上表四种。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});

  /** 本文件负责的 kind（顺序即下拉/文档里的顺序） */
  const KINDS = ['subtree', 'project', 'note', 'visual'];
  const MAX_ROWS = 200;                 // 子树/项目的行数上限（超出如实标 truncated，不静默截断）

  const bodyOf = () => {
    const root = document.querySelector('.mm-overlay');
    return root ? root.querySelector('.mm-overlay-body') : null;
  };
  const st = () => (MM.getState ? MM.getState() : null);
  const projectName = () => {
    const s = st();
    return (s && s.project && s.project.name) || '';
  };
  const nodeById = (id) => {
    const s = st();
    const jm = s && s.jm;
    const n = jm && jm.mind && jm.mind.nodes ? jm.mind.nodes[id] : null;
    return n || null;
  };
  const assocById = (id) => {
    const s = st();
    const list = (s && s.assoc) || [];
    return list.filter((x) => x && String(x.id) === String(id))[0] || null;
  };

  /** 深度优先展开一棵子树（含自己），最多 max 行 */
  function flatten(node, max) {
    const out = [];
    (function walk(n, depth) {
      if (!n || out.length >= max) return;
      out.push({ id: String(n.id), topic: String(n.topic || ''), depth: depth });
      const kids = (n.children || []);
      kids.forEach((c) => walk(c, depth + 1));
    })(node, 0);
    return out;
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = String(text);
    return e;
  }

  /* ---------------- 四种 kind 的渲染（每个只读内存数据） ---------------- */

  function renderSubtree(body, id) {
    const node = nodeById(id);
    if (!node) return { ok: false, reason: '节点不存在：' + id };
    const rows = flatten(node, MAX_ROWS);
    body.appendChild(el('h3', 'mm-oc-title', String(node.topic || id)));
    body.appendChild(el('div', 'mm-oc-sub', rows.length + ' 个节点（含自己）'));
    const list = el('div', 'mm-oc-list');
    rows.forEach((r) => {
      const row = el('button', 'mm-oc-row');
      row.type = 'button';
      row.setAttribute('data-mm-oc-node', r.id);
      row.setAttribute('data-mm-oc-depth', String(r.depth));
      row.style.paddingLeft = (8 + r.depth * 14) + 'px';
      row.textContent = r.topic || r.id;
      row.addEventListener('click', function () {
        if (MM.followNodeRef) MM.followNodeRef(projectName(), r.id);
        if (MM.overlayView && MM.overlayView.close) MM.overlayView.close();
      });
      list.appendChild(row);
    });
    body.appendChild(list);
    return { ok: true, title: String(node.topic || id), count: rows.length };
  }

  function renderProject(body, id) {
    const s = st();
    if (!s || !s.project) return { ok: false, reason: '没有打开的项目' };
    const name = id || projectName();
    const jm = s.jm;
    const roots = (jm && jm.mind && jm.mind.root && jm.mind.root.children) || [];
    let total = 0;
    (function w(n) { if (!n) return; total += 1; (n.children || []).forEach(w); })(jm && jm.mind ? jm.mind.root : null);
    body.appendChild(el('h3', 'mm-oc-title', name));
    body.appendChild(el('div', 'mm-oc-sub', '共 ' + total + ' 个节点 · ' + roots.length + ' 个顶层主题'));
    const list = el('div', 'mm-oc-list');
    roots.slice(0, MAX_ROWS).forEach((t) => {
      let n = 0;
      (function w(x) { if (!x) return; n += 1; (x.children || []).forEach(w); })(t);
      const row = el('button', 'mm-oc-row');
      row.type = 'button';
      row.setAttribute('data-mm-oc-node', String(t.id));
      row.textContent = String(t.topic || t.id) + '  ·  ' + n + ' 个节点';
      row.addEventListener('click', function () {
        if (MM.followNodeRef) MM.followNodeRef(projectName(), String(t.id));
        if (MM.overlayView && MM.overlayView.close) MM.overlayView.close();
      });
      list.appendChild(row);
    });
    body.appendChild(list);
    if (roots.length > MAX_ROWS) body.appendChild(el('div', 'mm-oc-sub', '（truncated：只列前 ' + MAX_ROWS + ' 个顶层主题）'));
    return { ok: true, title: name, count: total };
  }

  function renderNote(body, id) {
    const a = assocById(id);
    if (!a) return { ok: false, reason: '本项目的关联笔记里没有 ' + id };
    body.appendChild(el('h3', 'mm-oc-title', String(a.title || id)));
    const note = String(a.note || '');
    const box = el('div', 'mm-oc-note');
    if (note.trim() && MM.Sanitize && MM.Sanitize.inject) {
      /* 与节点 detail **同一条消毒**（同一个注入面：note 也是 HTML 契约） */
      MM.Sanitize.inject(box, note, { project: (st() && st().project) || null, assetBase: (st() && st().assetBase) || '' });
    } else {
      box.textContent = note;
    }
    body.appendChild(box);
    return { ok: true, title: String(a.title || id), count: (a.members || []).length };
  }

  function renderVisual(body, id, payload) {
    const p = payload || {};
    const src = p.src != null ? String(p.src) : '';
    const parse = MM.mmvParse || (MM.mmvLoad && null);
    const render = MM.mmvRender;
    if (!parse || !render) return { ok: false, reason: 'mm-visual 渲染核心没加载（renderer/mm-visual-block.js）' };
    let parsed = p.spec || null;
    if (parsed && parsed.ok === undefined) {
      /* 调用方可能直接给一份 spec（`{kind,title,steps|items|layers}`，没有 `ok` 字段）——
       * 有 kind 就当作可渲染；`ok:false` 明确表示"解析过、画不出来"，那个不许救。 */
      parsed = parsed.kind ? Object.assign({ ok: true }, parsed) : parsed;
    }
    if (!parsed) {
      try { parsed = parse(src); } catch (e) { return { ok: false, reason: '解析失败：' + ((e && e.message) || e) }; }
    }
    if (!parsed || !parsed.ok) return { ok: false, reason: '这块画不出来：' + ((parsed && parsed.reason) || '未知') };
    let out;
    try { out = render(parsed); } catch (e) { return { ok: false, reason: '渲染失败：' + ((e && e.message) || e) }; }
    const card = el('div', 'mmv-card');
    card.setAttribute('data-mmv', parsed.kind);
    card.setAttribute('data-mmv-w', String(out.width));
    card.setAttribute('data-mmv-h', String(out.height));
    card.innerHTML = out.svg;
    card._mmvSpec = parsed;
    const label = [parsed.kind, parsed.title].filter(Boolean).join(' · ') || String(id || '');
    body.appendChild(el('h3', 'mm-oc-title', label));
    body.appendChild(card);
    return { ok: true, title: label, count: (parsed.items || parsed.steps || parsed.layers || []).length };
  }

  /** 渲染（唯一实现）。`current` = 浮层 open 时的 `{kind,id,nodeId,payload}` */
  function render(current) {
    const body = bodyOf();
    if (!body) return { ok: false, reason: '浮层没建出来（overlay-view.js）' };
    clear();
    const c = current || {};
    const kind = String(c.kind || '');
    const id = c.id != null ? String(c.id) : (c.nodeId != null ? String(c.nodeId) : '');
    let r;
    if (kind === 'subtree') r = renderSubtree(body, id);
    else if (kind === 'project') r = renderProject(body, id);
    else if (kind === 'note') r = renderNote(body, id);
    else if (kind === 'visual') r = renderVisual(body, id, c.payload);
    else return { ok: false, reason: '这个浮层不管 kind=' + kind + '（管的只有：' + KINDS.join(' / ') + '）' };
    body.setAttribute('data-mm-oc', kind);
    body.setAttribute('data-mm-oc-ok', r.ok ? '1' : '0');
    body.setAttribute('data-mm-oc-title', r.title || '');
    body.setAttribute('data-mm-oc-count', String(r.count == null ? 0 : r.count));
    if (!r.ok) body.textContent = r.reason;             // 响亮报错，不白屏
    return r;
  }

  function clear() {
    const body = bodyOf();
    if (!body) return false;
    body.textContent = '';
    ['data-mm-oc', 'data-mm-oc-ok', 'data-mm-oc-title', 'data-mm-oc-count'].forEach(function (k) { body.removeAttribute(k); });
    return true;
  }

  /* ---------------- 唯一入口 ---------------- */
  /**
   * 在浮层里打开一份内容。
   * @param {string} kind    'subtree' | 'project' | 'note' | 'visual'
   * @param {string} id      看谁：节点 id / 关联笔记 id / 项目名（project 可省 = 当前项目）
   * @param {object} [opts]  给渲染分支的附加参数（`visual` 用 `{spec|src}`）
   * @returns {{ok:boolean, reason?:string, kind?:string}}
   */
  function openInOverlay(kind, id, opts) {
    const k = String(kind || '');
    if (KINDS.indexOf(k) < 0) {
      return { ok: false, reason: '不认识的 kind=' + k + '（只有：' + KINDS.join(' / ') + '）' };
    }
    const ov = MM.overlayView;
    if (!ov || typeof ov.open !== 'function') return { ok: false, reason: '浮层没接线（缺 MM.overlayView）' };
    if (!ov.__ocWired) wire();
    ov.open({
      id: id == null ? '' : String(id),
      nodeId: (k === 'subtree' || k === 'visual') ? id : null,
      kind: k,
      payload: opts || {}
    });
    return { ok: true, kind: k };
  }

  function wire() {
    const ov = MM.overlayView;
    if (!ov) return false;
    if (ov.__ocWired) return true;
    ov.__ocWired = true;
    if (!ov._onOpen) ov._onOpen = [];
    if (ov._onOpen.indexOf(render) < 0) ov._onOpen.push(render);
    if (!ov._onClose) ov._onClose = [];
    if (ov._onClose.indexOf(clear) < 0) ov._onClose.push(clear);
    return true;
  }

  wire();
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('DOMContentLoaded', wire);   // overlay-view 可能后加载
  }

  MM.overlayContent = { KINDS: KINDS, render: render, clear: clear, wire: wire, MAX_ROWS: MAX_ROWS };
  MM.openInOverlay = openInOverlay;
})();
