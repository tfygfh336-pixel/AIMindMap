/* ============================================================
 * renderer/link-drag.js —— 【tmwcxz9zj】链接**长按可拖**：文件 / 网址 / aimm 站内链接
 * ------------------------------------------------------------
 * 老板原话（2026-11-12）：「长按各种链接，不仅是文件、网址，还有链接 aimindmap 的笔记的
 *   这些链接，鼠标长按他们之后都应该要可以拖动，拖动进侧边栏，效果和其他拖动一样有一个虚影。」
 *
 * 三条纪律：
 *   ① **不许改左键默认动作**：短按仍走原来的 href 分支（文件→预览/系统程序、URL→浏览器、
 *      aimm→画布浮层）。长按只在"真的拖起来了"之后才吃掉那一次 click。
 *   ② **虚影同源**：复用既有 ghost 通道 —— `MM.fdDragLook`（外观）+ `MM.fdArmSynthetic`
 *      （`desktop.dsh.selDragStart` ⇒ 主进程那一套 ghost view）。本文件**不画任何虚影**。
 *   ③ **松手不由本文件决定"送不送"**：落在侧栏内由既有 `sel-drop` 回执收（`fdDropToSidebar`
 *      ⇒ `armed.feed()`）；落在别处由本文件 `MM.fdDisarmSynthetic()` 撤销，不发。
 *
 * 长按判据：按住 **300ms** 且位移 < **6px** ⇒ 起势；松手前超过位移阈值 ⇒ 当成普通点击（放弃）。
 * 用**定时器**而不是 `dragstart`：触摸板/触控笔没有原生 dragstart（老板点名要触摸板能用）。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});

  /** 长按多久算"要拖"（ms）。250–350 是老板给的区间，取中值 300。 */
  const LONG_PRESS_MS = 300;
  /** 按住期间允许的手抖位移（px）：超过就当"这是在划词/移动指针"，放弃起势。 */
  const MOVE_SLOP = 6;
  /** 合成 id 前缀：与浮框拖动同一族（`fdbox:`），这样 `fdDropFromSidebarIds` 会认领它，
   *  不会掉进"节点投喂"那一路把一串假的 id 当节点发出去。 */
  const SYNTH_PREFIX = 'fdbox:link:';

  let press = null;      // { a, href, x, y, timer, synthetic, look, text, label }
  let suppressClick = false;

  const now = () => Date.now();

  /** 三类链接的判定（只看 href，不看文字）：aimm:// / http(s):// / 其余 = 文件路径。 */
  function kindOf(href) {
    const h = String(href || '').trim();
    if (/^aimm:\/\//i.test(h)) return 'aimm';
    if (/^https?:\/\//i.test(h)) return 'url';
    if (/^mailto:/i.test(h)) return 'url';
    return 'file';
  }

  /** 本机绝对路径：借 `src/path-chain.js` 的既有判据（**只读不修改**那支）。 */
  function absoluteOf(raw) {
    try {
      if (!window.MMPathChain || typeof window.MMPathChain.decide !== 'function') return '';
      const st = (MM.getState && MM.getState()) || (window.MMApp && MMApp.getState && MMApp.getState()) || {};
      const d = window.MMPathChain.decide({ kind: 'localPath', raw: raw, project: st.project || null });
      return (d && d.ok && d.abs) ? String(d.abs) : '';
    } catch (e) { return ''; }
  }

  function baseName(p) {
    const s = String(p || '').replace(/[?#].*$/, '');
    const parts = s.split(/[\\/]/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : s;
  }

  /** aimm://项目/节点id[#条目id] 的解析（渲染层的既有口径由 app-md 负责；这里只要三段）。 */
  function parseAimm(href) {
    const rest = String(href).replace(/^aimm:\/\//i, '');
    const hashAt = rest.indexOf('#');
    const pathPart = hashAt >= 0 ? rest.slice(0, hashAt) : rest;
    const entry = hashAt >= 0 ? decodeURIComponent(rest.slice(hashAt + 1)) : '';
    const seg = pathPart.split('/').filter(Boolean);
    /* `aimm://note/<assocId>` 是"独立笔记"，不是节点 —— 一样能拖，只是按笔记记 */
    if (seg[0] === 'note') return { project: '', node: '', assoc: decodeURIComponent(seg[1] || ''), entry: entry };
    return { project: decodeURIComponent(seg[0] || ''), node: decodeURIComponent(seg[1] || ''), assoc: '', entry: entry };
  }

  function topicOf(project, nodeId) {
    try {
      const st = (MM.getState && MM.getState()) || (window.MMApp && MMApp.getState && MMApp.getState()) || {};
      const cur = (st.project && st.project.name) || '';
      if (project && cur && project !== cur) return '';          // 跨项目不去读别处，留空
      const jm = st.jm;
      const n = (jm && MM.adapter && MM.adapter.getNode) ? MM.adapter.getNode(jm, nodeId) : null;
      return n ? String(n.topic || '') : '';
    } catch (e) { return ''; }
  }

  /** 送进对话的正文（老板定的三段格式，见卡面） */
  function textFor(kind, href) {
    if (kind === 'url') return String(href);
    if (kind === 'aimm') {
      const p = parseAimm(href);
      if (p.assoc) return '站内笔记：note/' + p.assoc + '\n关联笔记：' + p.assoc;
      const title = topicOf(p.project, p.node);
      return '站内笔记：' + (p.project || '?') + '/' + (p.node || '?')
        + '\n项目：' + (p.project || '?')
        + '\n节点：' + (p.node || '?')
        + (title ? '\n标题：' + title : '')
        + (p.entry ? '\n条目：' + p.entry : '');
    }
    const raw = String(href).replace(/^file:\/\//i, '');
    const abs = absoluteOf(raw) || (/^[a-zA-Z]:[\\/]|^\\\\/.test(raw) ? raw : '');
    const rel = (/^[a-zA-Z]:[\\/]|^\\\\/.test(raw)) ? (abs ? baseName(abs) : raw) : raw;
    return '文件：' + baseName(raw)
      + '\n相对路径：' + rel
      + (abs ? '\n绝对路径：' + abs : '\n绝对路径：（判据取不到：' + raw + '）');
  }

  function labelFor(kind, href) {
    if (kind === 'url') return '网址：' + String(href).slice(0, 60);
    if (kind === 'aimm') { const p = parseAimm(href); return '站内：' + (p.assoc ? ('note/' + p.assoc) : (p.project + '/' + p.node)); }
    return '文件：' + baseName(href);
  }

  /** 找一个"链接所在的详情框"（虚影尺寸取它，而不是链接本身那一行字）。 */
  function boxElOf(a) {
    return a.closest ? a.closest('.float-detail') : null;
  }

  function clearPress(keepSuppress) {
    if (!press) return;
    if (press.timer) clearTimeout(press.timer);
    press = null;
    if (!keepSuppress) suppressClick = false;
  }

  const DBG = [];   // 调试读数（判据可读：MM.linkDrag.debug()）
  function armFrom(a) {
    DBG.push({at:"armFrom", href: a && a.getAttribute ? a.getAttribute("href") : null, t: Date.now()});
    const href = a.getAttribute('href') || '';
    if (!href || href === '#') { clearPress(); return; }
    const kind = kindOf(href);
    const text = textFor(kind, href);
    const boxEl = boxElOf(a) || a;
    const look = (MM.fdDragLook) ? MM.fdDragLook({ el: boxEl }) : null;
    const synthetic = SYNTH_PREFIX + encodeURIComponent(href).slice(0, 120);
    const sent = (MM.fdArmSynthetic) ? MM.fdArmSynthetic(synthetic, look, function () {
      /* 松在侧栏 ⇒ 走既有 `prefill` 通道（与"节点送进侧栏"同一条，不新造通道） */
      const api = (window.desktop && window.desktop.dsh && window.desktop.dsh.prefill);
      if (!api) { /* 已删红字（A 类） */; return null; }
      MM.setStatus('正在把这枚链接送进侧栏…');
      return Promise.resolve(api(text)).then(function (r) {
        if (r && r.ok) MM.setStatus('已把链接送进侧栏输入框（' + (r.textLen || 0) + ' 字）—— 到右边按发送 ✓');
        else MM.setStatus('没送进侧边栏：' + ((r && r.reason) || '未知原因'), true);
        return r;
      }).catch(function (e) { MM.setStatus('没送进侧边栏：' + ((e && e.message) || e), true); return null; });
    }, labelFor(kind, href)) : null;
    DBG.push({at:"armed", sent: sent || null});
    if (!sent) { clearPress(); /* 已删红字（A 类） */; return; }
    press.synthetic = sent;
    press.text = text;
    press.kind = kind;
    suppressClick = true;                 // 只吃**这一次** click（拖起来了才算）
    if (MM.setStatus) MM.setStatus('已抓住「' + labelFor(kind, href) + '」—— 拖到右侧侧栏松手送进对话');
  }

  document.addEventListener('pointerdown', function (e) {
    if (e.button != null && e.button !== 0) return;      // 只认左键
    const t = e.target;
    const a = (t && t.closest) ? t.closest('a[href]') : null;
    if (!a) return;
    if (!boxElOf(a)) return;                            // 只接管**详情框/关联笔记框**里的链接
    clearPress();
    press = { a: a, href: a.getAttribute('href') || '', x: e.clientX, y: e.clientY, t0: now(), timer: 0, synthetic: null };
    press.timer = setTimeout(function () {
      if (!press) return;
      try { armFrom(press.a); } catch (err) { clearPress(); }
    }, LONG_PRESS_MS);
  }, true);

  document.addEventListener('pointermove', function (e) {
    if (!press) return;
    if (press.synthetic) return;                        // 已经起势：交给主进程的 ghost 跟手
    const dx = Math.abs(e.clientX - press.x), dy = Math.abs(e.clientY - press.y);
    if (dx > MOVE_SLOP || dy > MOVE_SLOP) clearPress();  // 手在划/移指针 ⇒ 不当长按
  }, true);

  document.addEventListener('pointerup', function (e) {
    if (!press) return;
    const armed = !!press.synthetic;
    clearPress(true);                                   // 保留 suppressClick（等下一次 click 判断）
    if (!armed) { suppressClick = false; return; }       // 没起势 ⇒ 什么都不做，click 照旧
    /* 起势后松手：先问"是不是松在侧栏上"（既有回执通道）；**不是就撤销、不发** */
    const pt = { x: e.clientX, y: e.clientY };
    let p = null;
    try { if (MM.requestSelDropVerdict) p = MM.requestSelDropVerdict(pt); } catch (err) { p = null; }
    const cancel = function () { if (MM.fdDisarmSynthetic) MM.fdDisarmSynthetic(); };
    if (!p || typeof p.then !== 'function') { cancel(); return; }
    Promise.resolve(p).then(function (v) {
      if (v && v.ok && v.hit) return;                   // 侧栏内：主进程的 sel-drop 会走 fdDropToSidebar ⇒ feed
      cancel();
      if (MM.setStatus) MM.setStatus('没落在侧栏上，这次拖动取消');
    }).catch(cancel);
  }, true);

  document.addEventListener('pointercancel', function () { clearPress(); if (MM.fdDisarmSynthetic) MM.fdDisarmSynthetic(); }, true);

  /* 起势后吞掉那一次 click（**只吞一次**）：短按根本走不到这里 ⇒ 默认动作逐字节不变 */
  document.addEventListener('click', function (e) {
    if (!suppressClick) return;
    suppressClick = false;
    const a = (e.target && e.target.closest) ? e.target.closest('a[href]') : null;
    if (!a) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  MM.linkDrag = {
    LONG_PRESS_MS: LONG_PRESS_MS, MOVE_SLOP: MOVE_SLOP, SYNTH_PREFIX: SYNTH_PREFIX,
    debug: function () { return DBG.slice(-10); },
    kindOf: kindOf, textFor: textFor, labelFor: labelFor, parseAimm: parseAimm,
    /** 判据可直接调：给一条 href 造出"送进对话的正文"（不依赖真长按） */
    textOf: function (href) { return textFor(kindOf(href), href); },
    state: function () { return { pressing: !!press, armed: !!(press && press.synthetic), suppressClick: suppressClick }; }
  };
})();
