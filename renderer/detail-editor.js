/* ============================================================
 * renderer/detail-editor.js —— 节点详情富文本编辑页（卡 tmwbkbv3g）
 * ------------------------------------------------------------
 * 形态选择：**弹一个编辑页（覆盖在主窗口上的全屏面板）**，不是"把详情框就地变可编辑"。
 * 理由（写进 report）：①详情框是浮层、可拖可钉，就地 contenteditable 会与拖动/选中/卫星条抢事件；
 * ②编辑需要**左右分栏**（源码 / 实时预览），浮层太窄塞不下；③编辑页是一次性会话，关掉即回到只读，
 * 不改变"正文只有一个渲染点（app-detail-content.js）"这条铁律 —— 预览复用同一条消毒+渲染链。
 *
 * 能力：
 *   · 插图：主进程 `app:detail-image-import` 选图 → 落 `projects/<项目>/assets/` → 正文写 `assets/<文件名>`
 *   · 折叠：插入 `<details><summary>…</summary>` 模板（白名单本来就放行 details/summary）
 *   · Mermaid：插入 ```mermaid 围栏；预览由既有 `MM.mdEnhance` 懒加载并渲染
 *   · 复杂结构：插入 `aimm://` 站内链接（点击由既有 app-md 分支交给浮层/小窗）
 * 安全：预览**必须**经 `MM.Sanitize.inject`（白名单唯一来源 `src/html-whitelist.js`），本文件不做第二套规则。
 * ============================================================ */
'use strict';
(function () {
  const MM = (window.MM = window.MM || {});
  let box = null, ta = null, pv = null, hint = null;

  const CSS = `
  #detail-editor{position:fixed;inset:0;z-index:9000;display:none;background:rgba(20,24,32,.55)}
  #detail-editor[data-open="1"]{display:flex;align-items:stretch;justify-content:center;padding:24px}
  #detail-editor .de-panel{display:flex;flex-direction:column;width:min(1200px,96vw);background:var(--surface);border:1px solid var(--rule);border-radius:10px;overflow:hidden}
  #detail-editor .de-head{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--rule)}
  #detail-editor .de-head b{font:inherit;font-weight:700}
  #detail-editor .de-tools{display:flex;gap:6px;padding:6px 12px;border-bottom:1px solid var(--rule);flex-wrap:wrap}
  #detail-editor .de-tools button{font:inherit;font-size:12px;padding:3px 8px;border:1px solid var(--control);border-radius:6px;background:var(--surface);cursor:pointer}
  #detail-editor .de-body{display:flex;gap:0;flex:1 1 auto;min-height:0}
  #detail-editor textarea{flex:1 1 50%;min-width:0;border:0;border-right:1px solid var(--rule);padding:12px;font:13px/1.6 ui-monospace,Consolas,monospace;resize:none;outline:none;background:var(--surface);color:var(--ink)}
  #detail-editor .de-preview{flex:1 1 50%;min-width:0;overflow:auto;padding:12px;background:var(--sunken,var(--surface))}
  #detail-editor .de-hint{padding:4px 12px;font-size:12px;color:var(--ink-2);border-top:1px solid var(--rule);min-height:22px}
  #detail-editor .de-preview img{max-width:100%;height:auto}
  `;

  function state() { try { return (window.MMApp && window.MMApp.getState && window.MMApp.getState()) || {}; } catch (e) { return {}; } }
  function projectName() { const s = state(); return (s.project && s.project.name) || (MM.state && MM.state.project && MM.state.project.name) || ''; }
  function assetBase() { const s = state(); return s.assetBase || (MM.state && MM.state.assetBase) || ''; }
  function curNode() {
    try {
      const st = (window.MMApp && window.MMApp.getState && window.MMApp.getState()) || {};
      const jm = st.jm || (MM.state && MM.state.jm);
      /* 选中态的**唯一**来源是 state.selectedNode（app-core 的字段名），不另猜 selection/selectedId */
      const sn = st.selectedNode || null;
      const id = (sn && (sn.id || sn.topic && sn.id)) || (typeof sn === 'string' ? sn : null);
      if (!jm || !id) return null;
      return MM.adapter ? MM.adapter.getNode(jm, id) : null;
    } catch (e) { return null; }
  }

  function ensure() {
    if (box) return box;
    const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
    box = document.createElement('div'); box.id = 'detail-editor'; box.setAttribute('data-open', '0');
    box.innerHTML = `
      <div class="de-panel">
        <div class="de-head"><b>编辑详情</b><span class="de-chip" data-de-title="1"></span>
          <span style="margin-left:auto"></span>
          <button type="button" data-de="cancel">取消</button>
          <button type="button" data-de="save" style="font-weight:700">保存</button></div>
        <div class="de-tools">
          <button type="button" data-de="img">插入图片…</button>
          <button type="button" data-de="fold">插入折叠块</button>
          <button type="button" data-de="mermaid">插入 Mermaid</button>
          <button type="button" data-de="link">插入「复杂结构→小窗」链接</button>
          <span style="width:8px"></span>
          <button type="button" data-de="mmv-tree">插入结构树</button>
          <button type="button" data-de="mmv-layers">插入分层块</button>
          <button type="button" data-de="mmv-flow">插入逻辑链</button>
          <button type="button" data-de="mmv-sketch">插入草图</button>
        </div>
        <div class="de-body"><textarea spellcheck="false" data-de="src"></textarea><div class="de-preview" data-de="preview"></div></div>
        <div class="de-hint" data-de="hint"></div>
      </div>`;
    document.body.appendChild(box);
    ta = box.querySelector('[data-de="src"]');
    pv = box.querySelector('[data-de="preview"]');
    hint = box.querySelector('[data-de="hint"]');
    ta.addEventListener('input', () => renderPreview());
    box.addEventListener('click', (e) => {
      const k = e.target && e.target.closest && e.target.closest('[data-de]');
      if (!k) return;
      const act = k.getAttribute('data-de');
      if (act === 'cancel') return close();
      if (act === 'save') return save();
      if (act === 'img') return insertImage();
      if (act === 'fold') return insertText('<details><summary>点开看细节</summary>\n\n这里放内容（可含 <b>标签</b>、表格、图片）\n\n</details>\n');
      if (act === 'mermaid') return insertText('<pre data-lang="mermaid"><code class="language-mermaid">graph TD\n  A[开始] --> B{判断}\n  B -->|是| C[走这条]\n  B -->|否| D[走那条]</code></pre>\n');
      if (act === 'mmv-tree') return insertMmv('tree');
      if (act === 'mmv-layers') return insertMmv('layers');
      if (act === 'mmv-flow') return insertMmv('flow');
      if (act === 'mmv-sketch') return insertMmv('sketch');
      if (act === 'link') return insertText('[复杂结构（点开小窗）](aimm://' + encodeURIComponent(projectName()) + '/' + encodeURIComponent((curNode() && curNode().id) || 'root') + ')\n');
    });
    return box;
  }

  function insertText(text) {
    if (!ta) return;
    const s = ta.selectionStart || 0, e = ta.selectionEnd || 0;
    const v = ta.value;
    ta.value = v.slice(0, s) + text + v.slice(e);
    ta.selectionStart = ta.selectionEnd = s + text.length;
    ta.focus(); renderPreview();
  }

  async function insertImage() {
    const p = projectName();
    if (!p) return say('没有打开的项目，插图无处可落');
    const api = window.desktop && window.desktop.app;
    if (!api || typeof api.detailImageImport !== 'function') return say('这个版本没有选图通道（缺 preload detailImageImport）');
    say('正在选图…');
    const r = await api.detailImageImport(p, (curNode() && curNode().id) || '');
    if (!r || r.ok === false) return say(r && r.canceled ? '已取消选图' : ('插图失败：' + ((r && r.reason) || '未知原因')));
    insertText('![' + (r.relPath.split('/').pop() || 'image') + '](' + r.relPath + ')\n');
    say('已插入 ' + r.relPath + '（' + r.bytes + ' B）');
  }

  const MMV_TEMPLATES = {
    tree: JSON.stringify({ kind: 'tree', root: { label: '我的结构树', children: [{ label: '分支一' }, { label: '分支二', children: [{ label: '孙节点' }] }] } }, null, 2),
    layers: JSON.stringify({ kind: 'layers', layers: [{ title: '第一层', items: [{ label: '块 A' }, { label: '块 B' }] }, { title: '第二层', items: [{ label: '块 C' }] }] }, null, 2),
    flow: JSON.stringify({ kind: 'flow', steps: [{ label: '第一步' }, { label: '第二步' }, { label: '第三步' }] }, null, 2),
    sketch: JSON.stringify({ kind: 'sketch', items: [
      { id: 'a', label: '起点', x: 20, y: 20, w: 110, h: 40 },
      { id: 'b', label: '中间', x: 200, y: 20, w: 110, h: 40 },
      { id: 'c', label: '终点', x: 110, y: 110, w: 110, h: 40 }
    ], arrows: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c', label: '然后' }] }, null, 2)
  };

  /** 插入一个 mm-visual 块：正文里就是**纯文本围栏**（可再编辑，不改 schema）。 */
  function insertMmv(kind) {
    const body = MMV_TEMPLATES[kind] || MMV_TEMPLATES.tree;
    const fence = '<pre data-lang="mm-visual"><code class="language-mm-visual">' + body + '</code></pre>\n';
    insertText(fence);
    say('已插入「' + kind + '」块（正文里是 mm-visual 围栏，可再编辑；拖方框会写回坐标）');
  }

  /** 把正文里第 n 个 mm-visual 围栏的内容替换成 body（sketch 拖动后写回用）。 */
  function replaceNthMmv(n, body) {
    if (!ta) return false;
    const re = /<pre data-lang="mm-visual"><code class="language-mm-visual">([\s\S]*?)<\/code><\/pre>/g;
    let i = -1, m, out = '', last = 0;
    while ((m = re.exec(ta.value))) {
      i += 1;
      if (i !== n) continue;
      out = ta.value.slice(0, m.index) + '<pre data-lang="mm-visual"><code class="language-mm-visual">' + body + '</code></pre>' + ta.value.slice(m.index + m[0].length);
      break;
    }
    if (i < n) return false;
    ta.value = out;
    renderPreview();
    return true;
  }

  function say(t) { if (hint) hint.textContent = String(t || ''); }

  function renderPreview() {
    if (!pv) return;
    const src = ta ? ta.value : '';
    /* 预览容器要对上**既有增强器的入参形状**：MM.mdEnhance(box) 会在 box.el 里找 .fd-detail-content。
     * 不另写一套 mermaid/代码块/链接增强 —— 复用它（同一个实现、同一份 vendor）。 */
    let dc = pv.querySelector('.fd-detail-content');
    if (!dc) { dc = document.createElement('div'); dc.className = 'fd-detail-content'; pv.appendChild(dc); }
    try {
      if (MM.Sanitize && MM.Sanitize.inject) MM.Sanitize.inject(dc, src, { project: projectName(), assetBase: assetBase() });
      else dc.textContent = src;
      try {
        if (MM.imageLinkOf) {
          Array.prototype.slice.call(dc.querySelectorAll('img')).forEach(function (im) {
            var raw = im.getAttribute('src') || '';
            if (!raw || /^(https?:|file:|data:)/i.test(raw)) return;
            var link = MM.imageLinkOf(state().project, raw);
            if (link && link.ok) im.setAttribute('src', link.url);
            else im.setAttribute('data-de-img-error', (link && link.reason) || '不可用');
          });
        }
      } catch (e) { }
      if (MM.mdEnhance) MM.mdEnhance({ el: pv, node: curNode() });
      /* mm-visual：四种块走**同一份渲染器**（vendor/mm-visual/client.js）。 */
      if (MM.mmvLoad) {
        MM.mmvLoad().then(function () {
          if (!MM.mmvEnhance) return;
          const n = MM.mmvEnhance(dc);
          Array.prototype.slice.call(dc.querySelectorAll('.mmv-card')).forEach(function (card, idx) {
            card._mmvOnChange = function (text) { replaceNthMmv(idx, text); say('草图坐标已写回正文：' + text.replace(/\s+/g, ' ').slice(0, 80) + '…'); };
          });
          if (n) say('已渲染 ' + n + ' 个 mm-visual 块');
        }).catch(function (e) { say('mm-visual 渲染器加载失败：' + ((e && e.message) || e)); });
      }
    } catch (e) { dc.textContent = '预览失败：' + ((e && e.message) || e); }
  }

  function open() {
    ensure();
    const node = curNode();
    if (!node) return false;
    box.setAttribute('data-open', '1');
    const chip = box.querySelector('[data-de-title="1"]');
    if (chip) chip.textContent = '｜' + (node.topic || node.id || '');
    ta.value = (node.data && node.data.detail) || '';
    renderPreview();
    say('');
    ta.focus();
    MM.detailEditorOpen = true;
    return true;
  }

  function close() {
    if (!box) return;
    box.setAttribute('data-open', '0');
    MM.detailEditorOpen = false;
  }

  function save() {
    const node = curNode();
    if (!node) return close();
    const html = ta.value;
    node.data = node.data || {};
    if (html.trim()) node.data.detail = html; else delete node.data.detail;
    try { if (MM.recordHistory) MM.recordHistory(); } catch (e) { }
    try { if (MM.save) MM.save(); } catch (e) { }
    try { if (MM.embedSyncBlocks) MM.embedSyncBlocks((window.MMApp.getState() || {}).jm); } catch (e) { }
    close();
  }

  try { if (window.desktop && window.desktop.onOpenDetailEditor) window.desktop.onOpenDetailEditor(open); } catch (e) { }

  MM.openDetailEditor = open;
  MM.detailEditorClose = close;
  MM.detailEditorPreview = renderPreview;
})(typeof window !== 'undefined' ? window : this);
