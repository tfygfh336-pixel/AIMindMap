/* renderer/ask-panel.js —— 悬浮 AI 栏的**唯一实现**（卡 tmwn8agbk）
 * ------------------------------------------------------------
 * 两个**宿主**，一份代码：
 *   · 宿主 A「内置」：应用页面里（renderer/app-ask.js 的问答弹窗）
 *   · 宿主 B「全局」：应用外的独立小窗（renderer/mini-tool.html）
 * 宿主只能提供"窗口形态"与"把话送到哪"（`host.ask` / `host.status` / `host.onCollapse`），
 * **会话、模型、档位、引用、投放、消息流、文案一律在这个文件里**，两边不许再各写一份。
 *
 * 复用 `renderer/ask-controls.js`（模型/档位/新建会话那一行）—— 它是本面板的一颗零件。
 *
 * 用法：
 *   const panel = MMAskPanel.mount(el, {
 *     kind: 'inline' | 'window',
 *     ask: (opts) => Promise<{ok, text, sessionId, ms, stub, trace, error}>,  // 宿主把问题送出去的唯一口子
 *     status: (text, isErr) => void,          // 状态提示去处（宿主自己决定显示在哪）
 *     onCollapse: (() => void) | null,        // 只有 window 宿主有"收起"
 *     extraEntryHtml: (entry, i) => string,   // 宿主专属的附加按钮（如"写入详情/星评"），可为空
 *     sidebar: { label, onClick },            // 「跳转到侧边栏打开」，可为空
 *     initialEntries: [],
 *   });
 *   panel.send('问一下');  panel.explain();  panel.newSession();  panel.state;
 */
(function () {
  'use strict';
  window.MM = window.MM || {};
  var API = (window.MMAskPanel = window.MMAskPanel || {});

  /* 文案**只有这一份**（老板反复遇到的"一处改了另一处没改"就是文案分叉造成的） */
  API.COPY = {
    hint: '这个会话会一直保留，接着问就行；点 ＋ 才开新会话。',
    placeholder: '问一句…（Enter 发送）',
    explainTitle: '解释选中的内容',
    askTitle: '问一下',
    newSessionTitle: '新建会话',
    collapseTitle: '收起 / 展开',
    send: '发送',
    thinking: '思考中…',
    emptyAnswer: '（空回答）',
    noQuestion: '先选中/复制一段文字，或在上面输入问题。'
  };

  var CSS_ID = 'ask-panel-css';
  var CSS = ''
    + '.askp{display:flex;flex-direction:column;gap:0;min-width:0}'
    + '.askp-head{display:flex;align-items:center;gap:4px;min-width:0}'
    + '.askp-title{flex:1 1 auto;min-width:0;font-size:12px;color:var(--ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
    + '.askp-icon{flex:0 0 auto;width:24px;min-width:24px;height:24px;padding:0;display:inline-flex;align-items:center;'
    + 'justify-content:center;border:1px solid transparent;border-radius:var(--r-control,6px);background:transparent;'
    + 'color:var(--ink-3);cursor:pointer;font-size:13px;line-height:1}'
    + '.askp-icon:hover{background:var(--hover,#eef2ff);border-color:var(--control,#d5d9e0);color:var(--ink,#1f2430)}'
    + '.askp-hint{margin:2px 0 4px;font-size:11px;color:var(--ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
    + '.askp-log{display:flex;flex-direction:column;gap:6px;margin:4px 0}'
    + '.askp-entry{font-size:12px;line-height:1.5}'
    + '.askp-q{color:var(--ink-3)}'
    + '.askp-a{white-space:pre-wrap;color:var(--ink,#1f2430)}'
    + '.askp-err{color:#b42318}'
    + '.askp-attach{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--ink-3);margin:2px 0 4px;'
    + 'white-space:nowrap;overflow:hidden}'
    + '.askp-inputrow{display:flex;align-items:center;gap:6px;margin-top:4px}'
    + '.askp-input{flex:1 1 auto;min-width:0;height:30px;border:1px solid var(--control,#d5d9e0);'
    + 'border-radius:var(--r-control,6px);padding:0 8px;font-size:13px;outline:none}'
    + '.askp-input:focus{border-color:var(--accent,#2f6fdb)}'
    + '.askp-send{flex:0 0 auto;height:30px;padding:0 10px;border:1px solid var(--accent,#2f6fdb);'
    + 'border-radius:var(--r-control,6px);background:var(--surface,#fff);color:var(--accent,#2f6fdb);cursor:pointer;font-size:12px}'
    + '.askp-send[disabled]{opacity:.5;cursor:default}'
    + '.askp-side{flex:0 0 auto;width:24px;min-width:24px;height:30px;padding:0;border:1px solid var(--control,#d5d9e0);'
    + 'border-radius:var(--r-control,6px);background:transparent;color:var(--ink-3);cursor:pointer}'
    + '.askp-meta{margin-top:4px;font-size:11px;color:var(--ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}';

  function injectCss(doc) {
    try {
      if (!doc || doc.getElementById(CSS_ID)) return;
      var s = doc.createElement('style');
      s.id = CSS_ID; s.textContent = CSS;
      (doc.head || doc.documentElement).appendChild(s);
    } catch (e) { }
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  /** 挂一份完整的悬浮 AI 栏（两个宿主都走这里） */
  API.mount = function (el, host) {
    if (!el) return null;
    var h = host || {};
    var doc = el.ownerDocument || document;
    injectCss(doc);
    if (el.__askPanel) { el.__askPanel.host = h; el.__askPanel.render(); return el.__askPanel; }

    var st = {
      host: h,
      kind: h.kind === 'window' ? 'window' : 'inline',
      /* 【tmwn8agbk】bare：只渲染"控件 + 输入 + 发送"这一块。
       * 内置宿主的对话弹窗有自己的标题/消息流（Markdown、星评、写入按钮），
       * 但它与全局小窗**共用**这一份输入区（含会话/模型/档位/发送语义）。 */
      bare: !!h.bare,
      sessionId: '',
      sessionTurns: 0,
      effort: '',
      attached: null,          // { brief: '…', label: '…' } —— 投放进来的引用
      /* 【tmwn8agbk】externalLog：消息流由宿主托管（内置宿主已有 st.log 与星评/写入按钮），
       * 面板只负责渲染 ⇒ 两个宿主的"输入/控件/会话"是同一份，消息流渲染也走同一段代码。 */
      entries: Array.isArray(h.initialEntries) ? h.initialEntries.slice() : [],
      externalLog: typeof h.getEntries === 'function',
      busy: false
    };

    var root = doc.createElement('div');
    root.className = 'askp askp-' + st.kind;
    el.appendChild(root);

    st.render = function () {
      var parts = [];
      if (!st.bare) {
      /* ① 标题行：只有 window 宿主（内嵌宿主由它自己的窗口框架提供标题） */
      if (st.kind === 'window') {
        parts.push('<div class="askp-head">'
          + '<span class="askp-title" title="AI MindMap 悬浮 AI 栏">AI MindMap</span>'
          + '<button type="button" class="askp-icon" data-act="explain" title="' + API.COPY.explainTitle + '" aria-label="解释">💡</button>'
          + '<button type="button" class="askp-icon" data-act="ask" title="' + API.COPY.askTitle + '" aria-label="问一下">💬</button>'
          + '<button type="button" class="askp-icon" data-act="new" title="' + API.COPY.newSessionTitle + '" aria-label="新建会话">＋</button>'
          + '<button type="button" class="askp-icon" data-act="collapse" title="' + API.COPY.collapseTitle + '" aria-label="收起或展开">▾</button>'
          + '</div>');
      }
      /* ② 文案（一份） */
      parts.push('<div class="askp-hint">' + esc(API.COPY.hint) + '</div>');
      /* ③ 会话 + 状态行 */
      parts.push('<div class="askp-session">' + (st.sessionId
        ? ('会话：' + esc(st.sessionId.replace(/^session-/, '').slice(0, 8)) + '…（已 ' + st.sessionTurns + ' 问）')
        : '会话：新建中（下一条提问开始）') + '</div>');
      }
      /* ④ 控件行（模型 / 档位 / 新建会话）—— 复用 ask-controls.js 那一份 */
      parts.push('<div class="askp-controls"></div>');
      /* ⑤ 引用（投放） —— bare 宿主自己管引用 */
      if (!st.bare && st.attached) {
        parts.push('<div class="askp-attach"><span>📎 ' + esc(st.attached.label || '已引用内容') + '</span>'
          + '<button type="button" class="askp-icon" data-act="unattach" title="取消引用" aria-label="取消引用">✕</button></div>');
      }
      /* ⑥ 消息流（两个宿主同一套渲染；宿主可挂自己的附加按钮） */
      /* bare 宿主跳过标题/文案/会话行，但**消息流仍由面板渲染**（宿主提供条目与富 HTML） */
      var list = (st.bare && !st.externalLog) ? [] : (st.externalLog ? (h.getEntries() || []) : st.entries);
      if (list.length) {
        parts.push('<div class="askp-log">' + list.map(function (e, i) {
          /* 【tmwn8agbk·阶段2】宿主可以给"整条富渲染"（内置宿主的 Markdown + 星评 + 写入按钮）；
           * 面板仍然是唯一统筹消息流的地方（顺序、空态、pending 语义都在这）。 */
          if (typeof h.renderEntryHtml === 'function') {
            try { var rich = h.renderEntryHtml(e, i); if (rich != null) return '<div class="askp-entry" data-i="' + i + '">' + rich + '</div>'; } catch (err) { }
          }
          var one = '';
          if (e.q) one += '<div class="askp-q">你：' + esc(e.q) + '</div>';
          if (e.pending) one += '<div class="askp-a">' + esc(API.COPY.thinking) + '</div>';
          else if (e.err) one += '<div class="askp-err">（失败）' + esc(e.err) + '</div>';
          else if (e.a) one += '<div class="askp-a">' + esc(e.a) + '</div>';
          if (typeof h.extraEntryHtml === 'function') {
            try { one += h.extraEntryHtml(e, i) || ''; } catch (err) { }
          }
          return '<div class="askp-entry" data-i="' + i + '">' + one + '</div>';
        }).join('') + '</div>');
      }
      /* ⑦ 输入 + 发送 + （宿主的）跳侧栏 */
      parts.push('<div class="askp-inputrow">'
        + '<input class="askp-input" type="text" placeholder="' + esc(API.COPY.placeholder) + '">'
        + '<button type="button" class="askp-send"' + (st.busy ? ' disabled' : '') + '>' + esc(API.COPY.send) + '</button>'
        + (h.sidebar ? '<button type="button" class="askp-side" data-act="sidebar" title="'
          + esc(h.sidebar.label || '跳转到侧边栏打开') + '" aria-label="跳转到侧边栏打开">⇥</button>' : '')
        + '</div>');
      parts.push('<div class="askp-meta"></div>');
      root.innerHTML = parts.join('');

      /* 控件行：挂共享控件（它会自己去问 DSH 要模型/档位） */
      var ctlSlot = root.querySelector('.askp-controls');
      if (ctlSlot && window.MMAskControls && window.MMAskControls.mount) {
        /* 每次 render 都会重建 DOM ⇒ **必须重挂**（只挂第一次会让重渲染后的新槽位是空的） */
        st.ctl = window.MMAskControls.mount(ctlSlot, {
          onNewSession: function () { st.newSession(); },
          onEffort: function (v) { st.effort = v; }
        });
        st.ctl.setSession(st.sessionId);
        if (st.effort) st.ctl.state.effort = st.effort;
      }
      wire();
      /* 【tmwn8agbk】宿主可在这里补挂自己的动作（内置宿主的"写入详情/星评"按钮） */
      if (typeof h.onAfterRender === 'function') { try { h.onAfterRender(st); } catch (e) { } }
    };

    function q(sel) { return root.querySelector(sel); }
    function input() { return q('.askp-input'); }

    function wire() {
      var i = input();
      if (i) {
        i.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); st.send(); }
          else e.stopPropagation();
        });
      }
      Array.prototype.forEach.call(root.querySelectorAll('[data-act]'), function (b) {
        b.addEventListener('click', function (e) {
          e.preventDefault(); e.stopPropagation();
          var a = b.getAttribute('data-act');
          if (a === 'ask') st.send();
          else if (a === 'explain') st.explain();
          else if (a === 'new') st.newSession();
          else if (a === 'unattach') { st.attached = null; st.render(); }
          else if (a === 'collapse') { if (typeof h.onCollapse === 'function') h.onCollapse(); }
          else if (a === 'sidebar') { if (h.sidebar && typeof h.sidebar.onClick === 'function') h.sidebar.onClick(); }
        });
      });
      var sb = q('.askp-send');
      if (sb) sb.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); st.send(); });
    }

    st.status = function (text, isErr) {
      var m = q('.askp-meta');
      if (m) { m.textContent = String(text || ''); m.style.color = isErr ? '#b42318' : ''; }
      if (typeof h.status === 'function') { try { h.status(text, isErr); } catch (e) { } }
    };

    st.newSession = function () {
      st.sessionId = ''; st.sessionTurns = 0;
      if (st.ctl) { try { st.ctl.newSession(); } catch (e) { } }
      st.render();
      st.status('已新建会话：下一条提问会开一个新会话');
    };

    st.setAttached = function (a) { st.attached = a || null; st.render(); };

    /** 发一条（kind='ask'|'explain'）：把"怎么送出去"交给宿主，其余逻辑都在这里 */
    st.run = function (kind, typed) {
      var text = String(typed == null ? ((input() && input().value) || '') : typed).trim();
      var question = st.attached
        ? (st.attached.brief + (text ? ('\n\n问题：' + text) : ''))
        : text;
      if (!question) { st.status(API.COPY.noQuestion, true); return Promise.resolve(null); }
      if (st.busy) return Promise.resolve(null);
      st.busy = true;
      var entry = { q: question, pending: true, kind: kind };
      st.entries.push(entry);
      if (input()) input().value = '';
      st.render();
      var opts = {
        kind: kind, question: question,
        effort: (st.ctl && st.ctl.state && st.ctl.state.effort) || st.effort || undefined,
        session: st.sessionId || undefined
      };
      return Promise.resolve(h.ask ? h.ask(opts) : null).then(function (r) {
        st.busy = false;
        entry.pending = false;
        if (r && r.ok) {
          entry.a = r.text || API.COPY.emptyAnswer;
          entry.ms = r.ms; entry.stub = !!r.stub;
          if (r.trace && typeof r.trace === 'object') entry.trace = r.trace;
          if (r.sessionId) { st.sessionId = String(r.sessionId); st.sessionTurns += 1; }
        } else {
          entry.err = (r && (r.error || r.text)) || '未知错误';
        }
        st.render();
        return r;
      }).catch(function (err) {
        st.busy = false; entry.pending = false;
        entry.err = String((err && err.message) || err);
        st.render();
        return null;
      });
    };

    st.send = function (typed) { return st.run('ask', typed); };
    st.explain = function (typed) { return st.run('explain', typed); };

    st.destroy = function () { try { root.remove(); } catch (e) { } el.__askPanel = null; };
    el.__askPanel = st;
    st.render();
    return st;
  };
})();
