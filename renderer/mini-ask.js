/* renderer/mini-ask.js — 小窗「带去问」（卡 tmwbpw2eq）
 * ============================================================
 * 小窗 = `projects/` 里的**真实画布项目**（`?mini=1&project=<name>`，宿主 `tmwbqqng5`）。
 * 这个文件只做一件事：在**小窗模式**里加一个「带去问」按钮，把当前项目的**摘要**送进右侧对话输入框。
 *
 * 三条复用（不另造第二套）：
 *   · 文本：`src/sidebar-context.js` 的 `buildCanvasProjectSidebarText`（纯函数，node 里能单测）；
 *   · 通道：`desktop.dsh.prefill`（与 `MM.sendAssocToSidebar` / `MM.sendNodesToSidebar` 同一条）；
 *   · 状态：`MM.setStatus`（与主窗同一条播报）。
 * 纪律：**不代替用户发送**（只投喂输入框）；空内容**响亮**报错，不静默送空串；
 *      先查 `dsh.status()` 再送，并加 8 秒超时 —— 旧草稿窗实测过"Promise 永不落地、状态栏永远停在正在送…"。
 * 主窗一行都不执行：`MM_MINI.on` 为假时本文件立刻 return（行为与从前逐字相同）。
 */
(function () {
  'use strict';
  const root = window;
  const MINI = root.MM_MINI || {};
  if (!MINI.on) return;                      // ★ 主窗路径：以下都不执行

  const OUT = 8000;                          // 通道超时（毫秒）
  let btn = null, lastAction = '';

  function $(id) { return document.getElementById(id); }
  function say(text, bad) {
    lastAction = text;
    if (root.MM && root.MM.setStatus) root.MM.setStatus(text, !!bad);
  }
  function projectName() {
    try {
      const st = (root.MMApp && root.MMApp.getState) ? root.MMApp.getState() : (root.MM && root.MM.getState ? root.MM.getState() : null);
      if (st && st.project && st.project.name) return st.project.name;
    } catch (e) { /* 忽略 */ }
    return MINI.project || '';
  }
  /** 当前项目的树（与主窗同一条序列化出口；拿不到就退回 jsMind 的节点树） */
  function projectTree() {
    try { if (root.MM && root.MM.serializeTree) return root.MM.serializeTree(); } catch (e) { /* 忽略 */ }
    try {
      const st = root.MM && root.MM.getState ? root.MM.getState() : null;
      const mind = st && st.jm && st.jm.mind;
      if (mind) {
        const conv = (n) => ({ topic: String(n.topic || ''), children: (n.children || []).map(conv) });
        return conv(mind.root);
      }
    } catch (e) { /* 忽略 */ }
    return null;
  }

  function preview() {
    const S = root.MMSidebarContext;
    if (!S || !S.buildCanvasProjectSidebarText) return null;
    return S.buildCanvasProjectSidebarText({ name: projectName(), source: '小窗' }, projectTree());
  }

  function send() {
    const built = preview();
    if (!built || !built.text) {
      say('这个画布项目没有可送的内容（先加一个节点再试）', true);
      return Promise.resolve(null);
    }
    const d = root.desktop && root.desktop.dsh ? root.desktop.dsh : null;
    const prefill = d && d.prefill;
    if (!prefill) { say('这个版本没有侧栏通道（送不进去）', true); return Promise.resolve(null); }
    try {
      const st = d.status ? d.status() : null;
      if (st && st.status && st.status !== 'running') {
        say('侧栏还没起来（当前 ' + st.status + '）：先打开右侧对话，再点「带去问」', true);
        return Promise.resolve(null);
      }
    } catch (e) { /* 拿不到状态就照常试一次 */ }
    say('正在把画布项目送进侧栏…');
    const timeout = new Promise((res) => setTimeout(() => res({ ok: false, reason: '侧栏 8 秒没有回应（可能服务半死）' }), OUT));
    return Promise.race([Promise.resolve(prefill(built.text)), timeout]).then((r) => {
      if (r && r.ok) {
        say('已把画布项目送进侧栏输入框（' + built.total + ' 个节点 / ' + (r.textLen || built.chars) + ' 字'
          + (built.truncated ? '，已按上限截断' : '') + '）—— 到右边按发送 ✓');
      } else {
        say('没送进侧边栏：' + ((r && r.reason) || '未知原因'), true);
      }
      return r;
    }).catch((e) => { say('没送进侧边栏：' + ((e && e.message) || e), true); return null; });
  }

  function mount() {
    if (btn) return btn;
    const host = $('toolbar') || document.body;
    btn = document.createElement('button');
    btn.id = 'btn-ask-mini';
    btn.type = 'button';
    btn.textContent = '带去问';
    btn.title = '把这棵画布项目的摘要送进右侧对话输入框（不会替你发送）';
    btn.setAttribute('data-role', 'mini-ask');
    btn.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); send(); });
    host.appendChild(btn);
    return btn;
  }

  root.MM_MINI_ASK = {
    mount: mount,
    preview: preview,
    send: send,
    metrics: function () {
      const b = btn || null;
      const r = b ? b.getBoundingClientRect() : null;
      const built = preview();
      return {
        mounted: !!b,
        rect: r ? { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) } : null,
        project: projectName(),
        previewNull: !built,
        nodes: built ? built.nodes : 0,
        total: built ? built.total : 0,
        chars: built ? built.chars : 0,
        truncated: built ? built.truncated : false,
        lastAction: lastAction
      };
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
