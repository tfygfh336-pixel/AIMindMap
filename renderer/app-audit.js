/* ============================================================
 * AI MindMap — 关系审计面板（app-audit.js）
 * ------------------------------------------------------------
 * 职责：把 CLI 的 `orphans` 与 `mentions` 两个审计能力呈现到界面上，
 *       并让 `mentions` 的发现**可一键补链接**（点击即写，走 CLI 闸门）。
 * 边界（本文件不负责）：
 *   · 判定逻辑一律在 CLI/sender —— 本文件只渲染与派发（分层铁律：渲染层不复制业务逻辑）
 *   · 命令面板（Ctrl+P）→ app-palette.js
 *   · 节点编辑与保存 → app-actions.js
 *
 * 为什么要把审计搬进界面：`orphans`/`mentions` 原先只有 CLI 有，
 * AI 能发现"该补哪条链接"而人却看不到 —— 规则在动作现场缺失等于没有（RULES M3）。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});

  // 跨模块转发（定义在别处的函数）。**必须写显式形参**：
  // 箭头函数没有自己的 `arguments`，`() => f.apply(null, arguments)` 会捕获外层 IIFE
  // 的空 arguments，等于"无参调用"（曾使状态栏静默失效；同类写法在 app-palette.js
  // 导致命令面板列表恒为空，由冒烟断言抓出）。
  const getState = () => MM.getState();
  const setStatus = (text, isErr) => MM.setStatus(text, isErr);
  const showDetail = (n) => MM.showDetail(n);

  let auditData = null;   // 最近一次审计结果（缓存，供重新渲染）

  function panel() { return document.getElementById('audit-panel'); }

  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function closeAudit() {
    const p = panel();
    if (!p) return;
    p.style.display = 'none';
  }

  /** 渲染一张清单（orphans 用；mentions 另有补链接按钮，故单独渲染） */
  function renderOrphans(list) {
    if (!list || !list.items) return '<div class="audit-empty">（无法读取孤立节点清单）</div>';
    if (!list.items.length) return '<div class="audit-empty">没有"有内容却无人引用"的节点 — 关系很完整。</div>';
    return '<ul class="audit-list">' + list.items.map((x) =>
      '<li data-node="' + esc(x.id) + '">'
      + '<span class="audit-id">' + esc(x.id) + '</span>'
      + '<span class="audit-topic">' + esc(x.topic) + '</span>'
      + (x.tags && x.tags.length ? '<span class="audit-tag">' + esc(x.tags.join(' ')) + '</span>' : '')
      + '</li>').join('') + '</ul>';
  }

  function renderMentions(list) {
    if (!list || !list.items) return '<div class="audit-empty">（无法读取未链接提及）</div>';
    if (!list.items.length) {
      return '<div class="audit-empty">没有发现"正文提到却没建链接"的地方。</div>'
        + (list.structuralSkipped
          ? '<div class="audit-note">另有 ' + list.structuralSkipped + ' 处因结构上已相邻（父子/祖孙）被跳过 —— 树已表达该关系。</div>'
          : '');
    }
    return '<ul class="audit-list">' + list.items.map((x) =>
      '<li>'
      + '<div class="audit-mention">'
      + '<button class="audit-link-btn" data-from="' + esc(x.from) + '" data-to="' + esc(x.to) + '"'
      + ' title="为这两点建立链接">补链接</button>'
      + '<span class="audit-pair"><b>' + esc(x.fromTopic) + '</b> 提到了 <b>' + esc(x.toTopic) + '</b></span>'
      + '</div>'
      + (x.snippet ? '<div class="audit-snippet">…' + esc(x.snippet) + '…</div>' : '')
      + '</li>').join('') + '</ul>'
      + (list.structuralSkipped
        ? '<div class="audit-note">另有 ' + list.structuralSkipped + ' 处因结构上已相邻（父子/祖孙）被跳过。</div>'
        : '');
  }

  function render() {
    const p = panel();
    if (!p) return;
    const d = auditData || {};
    const o = d.orphans;
    const m = d.mentions;
    p.querySelector('#audit-body').innerHTML =
      '<h3>无引用但有内容（' + (o && o.contentOrphans !== undefined ? o.contentOrphans : '?') + '）</h3>'
      + '<p class="audit-hint">这些节点有实质内容，却没有任何引用关系 —— 通常是漏挂了链接。</p>'
      + renderOrphans(o)
      + '<h3>正文提到却没建链接（' + (m && m.mentions !== undefined ? m.mentions : '?') + '）</h3>'
      + '<p class="audit-hint">点「补链接」即建立关系（写操作走 CLI 校验闸门 + 原子写）。</p>'
      + renderMentions(m);
  }

  async function openAudit() {
    const p = panel();
    if (!p) return;
    const st = getState();
    if (!st || !st.project) { setStatus('请先打开一个项目', true); return; }
    p.style.display = 'flex';
    p.querySelector('#audit-body').innerHTML = '<div class="audit-empty">正在分析…</div>';
    try {
      auditData = await window.desktop.app.audit(st.project.name);
    } catch (err) {
      auditData = null;
      p.querySelector('#audit-body').innerHTML = '<div class="audit-empty">分析失败：' + esc((err && err.message) || err) + '</div>';
      return;
    }
    render();
    setStatus('关系审计：完成');
  }

  /** 补链接：写操作只经 CLI（拿校验闸门 + 原子写）。
   *
   *  **不要在这里重新加载项目**（曾经这么做，是一个真实缺陷）：
   *  `openProject()` 会从磁盘重建内存树并**重置撤销栈**，而本工程的编辑
   *  （改节点、加节点…）只存在于内存中，要用户点「保存」才落盘
   *  （见 editor.js 的提示"节点已更新，点击保存生效"）。于是"补链接"会**静默丢弃
   *  用户未保存的编辑**、并清空本次会话的撤销历史。
   *
   *  现在改为**就地补链**：磁盘已经由 CLI 写好，这里只把同一条链接追加到内存节点上，
   *  使内存与磁盘一致 —— 这样后续 `save()`（serializeTree 读 `node.data.links`）
   *  不会把这个新链接覆盖掉。既不丢用户编辑，也不丢撤销栈。
   *
   *  注意：**不能**只刷新面板而不动内存 —— 那样用户在补链后一旦保存，
   *  反而会把自己刚补的链接从磁盘上抹掉（serializeTree 写的是内存树）。
   */
  async function addLinkFromAudit(fromId, toId) {
    const st = getState();
    if (!st || !st.project) return;
    const name = st.project.name;
    const caption = '由关系审计补链';
    try {
      const r = await window.desktop.app.linkNodes(name, fromId, name, toId, caption);
      if (!r || !r.ok) { setStatus('补链接失败：' + ((r && r.text) || '未知错误'), true); return; }

      // 同步到内存树（磁盘已由 CLI 写好）。
      // ⚠️ 实现只有一份：`MM.applyLinkToMemory`（定义在 app-related.js）—— 关联视图里的
      // 「添加链接 / 删链接」也要做同一件事，两处各写一遍必然分叉（那正是本工程禁止的"同一逻辑两处表达"）。
      // 它返回状态串而不是布尔：'other-project' / 'no-node' 与 'ok' 必须可区分（不静默）。
      const mem = MM.applyLinkToMemory
        ? MM.applyLinkToMemory({ project: name, fromId: fromId, toProject: name, toId: toId, caption: caption })
        : 'no-impl';
      if (mem !== 'ok') {
        // 面板里的清单可能已过期（例如节点被删/改名）。磁盘已写入，但界面无法反映，
        // 需如实告知并刷新清单，而不是假装成功。
        setStatus('链接已写入磁盘，但**内存未同步**（' + mem + '：' + fromId + '）—— 清单可能已过期，已刷新', true);
        await openAudit();
        return;
      }

      setStatus('已补链接：' + fromId + ' → ' + toId + '（已写入磁盘；如需撤销请用 CLI unlink）');
      // 刷新详情框里的「相关知识点」，让新链接立即可见
      const jm = st.jm;
      const node = MM.adapter.available(jm) ? MM.adapter.getNode(jm, fromId) : null;
      if (node && MM.showDetail && MM.adapter.available(jm) && MM.adapter.getSelected(jm) === node) showDetail(node);
      await openAudit();
    } catch (err) {
      setStatus('补链接失败：' + ((err && err.message) || err), true);
    }
  }

  /** 面板内的点击派发（只绑一次，用事件委托 —— 内容会被重渲染） */
  let bound = false;
  function bindAudit() {
    const p = panel();
    if (!p) return;
    if (bound) return;          // 幂等：重复调用不叠加监听（与 bindContainerControls 同规矩）
    bound = true;
    const body = p.querySelector('#audit-body');
    body.addEventListener('click', (e) => {
      const t = e.target;
      if (t && t.classList && t.classList.contains('audit-link-btn')) {
        e.preventDefault();
        const f = t.getAttribute('data-from');
        const to = t.getAttribute('data-to');
        if (f && to) addLinkFromAudit(f, to);
        return;
      }
      const li = t && t.closest ? t.closest('li[data-node]') : null;
      if (li) {
        const st = getState();
        const jm = st && st.jm;
        if (jm) {
          const node = MM.adapter.getNode(jm, li.getAttribute('data-node'));
          if (node) {
            /* 【2026-11-05 修 · 选中=null】jsMind 的 `select_node` 对**不可见**节点是 no-op
             * （vendor：`layout.is_visible(e) && (mind.selected = e, ...)`）—— 而深节点在只展开根
             * 的默认视野里本来就不可见 ⇒ 本条断言的"选中"静默失效，详情框却照样弹出来（自相矛盾）。
             * 断言名是"**定位**并打开详情" ⇒ 先把祖先链展开（与 jumpToNode 同一个实现），再选中、
             * 再把它摆进视口。判据一个字没动：选中真的成立才算过。 */
            if (MM.expandAncestors) { try { MM.expandAncestors(jm, node.id); } catch (e) { /* 展开失败仍试选中 */ } }
            MM.adapter.selectNode(jm, node);
            showDetail(node);
            if (MM.centerOnNode) { try { MM.centerOnNode(node.id); } catch (e) { /* 摆不进视口不影响选中 */ } }
          }
        }
      }
    });
    const closeBtn = p.querySelector('#audit-close');
    if (closeBtn) closeBtn.addEventListener('click', closeAudit);
  }

  /* ================= 跨书接缝候选面板（tmw503qph #2 · 界面勾选） ================= 
   * 口径与 CLI 完全一致（都在 `src/learn-path.js` 一处算）：面板只做三件事 ——
   *  ① 拉候选（`desktop.learnPathProposeSeams(books)`，主进程走 `learn-path --propose-seams --json`，**只读**）；
   *  ② 让人勾（每条一行 `<input type=checkbox>` + id + 两本书 + 命中词）；
   *  ③ 把勾中的**变成可执行的落盘命令**（`link … --caption "前置：…"`）显示出来 ——
   *     写盘仍然由人跑那条命令（或由 CLI 的 `--seams` 预演），**面板不直接写**：
   *     这条把一个只读视图与一次写盘彻底分开，不给「点一下就把 AI 的意见写进书里」留口子。
   * 面板复用的是审计面板那套壳（`#audit-panel`）：同一个只读视图 + 事件委托的形状。 */
  async function openSeamsPanel(books) {
    const p = panel();
    if (!p) return { ok: false, reason: 没有审计面板的壳 };
    const body = p.querySelector('#audit-body');
    const title = p.querySelector('#audit-title') || p.querySelector('h3');
    p.style.display = 'flex';
    if (title) title.textContent = '跨书接缝候选（勾选后生成落盘命令）';
    if (body) body.innerHTML = '<p class="rele-empty">正在算候选…</p>';
    const api = window.desktop || {};
    if (typeof api.learnPathProposeSeams !== 'function') {
      if (body) body.innerHTML = '<p class="rele-empty">这个版本没有接缝通道（preload 未暴露 learnPathProposeSeams）</p>';
      return { ok: false, reason: 'no-ipc' };
    }
    const r = await api.learnPathProposeSeams(books || []);
    if (!r || !r.ok) {
      if (body) body.innerHTML = '<p class="rele-empty">候选算不出来：' + esc(String((r && r.error) || '未知')) + '</p>';
      return { ok: false, reason: (r && r.error) || 'failed' };
    }
    const all = [].concat((r.seams && r.seams.concept) || [], (r.seams && r.seams.specToImpl) || [], (r.seams && r.seams.prereq) || []);
    if (!all.length) {
      if (body) body.innerHTML = '<p class="rele-empty">这批书之间没有候选接缝（同概念/前置/规范→实现 三条都没命中）</p>';
      return { ok: true, count: 0 };
    }
    const rows = all.map((x) => '<li data-seam="' + esc(String(x.id)) + '">'
      + '<label style="display:flex;gap:8px;align-items:flex-start;cursor:pointer">'
      + '<input type="checkbox" class="seam-pick" data-id="' + esc(String(x.id)) + '">'
      + '<span><strong>' + esc(String(x.id)) + '</strong> · ' + esc(String(x.kind))
      + ' · ' + esc(String(x.from.project)) + ' → ' + esc(String(x.to.project))
      + '<br><span class="rele-meta">' + esc(String((x.evidence && x.evidence.term) || '')) + '</span></span>'
      + '</label></li>').join('');
    body.innerHTML = '<ul class="rele-list" id="seam-list">' + rows + '</ul>'
      + '<div style="margin-top:8px"><button id="seam-cmds" type="button">生成落盘命令（只给命令，不写盘）</button></div>'
      + '<pre id="seam-out" class="rele-meta" style="white-space:pre-wrap;margin-top:8px"></pre>';
    const btn = document.getElementById('seam-cmds');
    if (btn) btn.addEventListener('click', () => {
      const picked = Array.prototype.slice.call(document.querySelectorAll('.seam-pick'))
        .filter((el) => el.checked).map((el) => el.getAttribute('data-id'));
      const cmds = picked.map((id) => {
        const x = all.filter((y) => String(y.id) === id)[0];
        if (!x) return '# 找不到 ' + id;
        return 'node cli/mm-cli.js link ' + x.to.project + ' ' + x.to.id
          + ' --to ' + x.from.project + ' --id ' + x.from.id
          + ' --caption ' + JSON.stringify('前置：' + (x.from.topic || ''));
      });
      const out = document.getElementById('seam-out');
      if (out) out.textContent = cmds.length ? cmds.join('\n') : '（一条都没勾）';
    });
    return { ok: true, count: all.length };
  }

  /** 面板默认能看到的书单：当前项目属于 `book-*` 族时取全库同名族（拿不到就返回空数组，面板会如实说"至少要两本书"）。 */
  function seamBooks() {
    try {
      const names = (window.__mmProjectNames && window.__mmProjectNames.length) ? window.__mmProjectNames : [];
      return names.filter((n) => /^book-/.test(String(n)));
    } catch (e) { return []; }
  }
  MM.seamBooks = seamBooks;
  MM.openSeamsPanel = openSeamsPanel;
  MM.openAudit = openAudit;
  MM.closeAudit = closeAudit;
  MM.addLinkFromAudit = addLinkFromAudit;
  MM.bindAudit = bindAudit;
})();
