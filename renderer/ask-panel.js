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
    /* 【tmwnczk25】划词引用的头与快捷指令默认值（与主进程 quick-prompts.json 的默认一致） */
    /* 【tmwndm2a0】引用条不再有"已引用你选中的内容"这行前缀：只靠左侧强调条 + 引号图标表达"这是引用" */
    quoteIcon: '“”',
    quickDefault: ['解释一下', '详细展开'],
    quickAdd: '新增快捷指令',
    quickEmpty: '还没有快捷指令：点 ＋ 加一条',
    /* 【tmwoegmu8】一级（划词气泡）：**只有这两个**按钮 */
    bubbleExplain: '解释',
    bubbleAsk: '问一问',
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
    + '.askp-log{display:flex;flex-direction:column;gap:6px;margin:4px 0}'
    + '.askp-entry{font-size:12px;line-height:1.5}'
    + '.askp-q{color:var(--ink-3)}'
    + '.askp-a{white-space:pre-wrap;color:var(--ink,#1f2430)}'
    + '.askp-err{color:#b42318}'
    + '.askp-attach{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--ink-3);margin:2px 0 4px;'
    + 'white-space:nowrap;overflow:hidden}'
    /* 【tmwx6p3fn】气泡按钮的样式已搬到 renderer/ask-entry.css（内外共用一份，这里不再写副本） */
    + '.askp-quote{border:1px solid var(--control,#d5d9e0);border-left:3px solid var(--accent,#2f6fdb);'
    + 'border-radius:var(--r-control,6px);background:rgba(47,111,219,.05);padding:4px 6px;margin:0 0 4px}'
    + '.askp-quote-head{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--ink-3);white-space:nowrap;min-width:0}'
    + '.askp-qicon{flex:0 0 auto;color:var(--accent,#2f6fdb);font-size:12px;line-height:1}'
    + '.askp-quote-head .askp-q-in{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
    + '.askp-quote-head .askp-qbtn{height:18px;padding:0 6px;font-size:10px;flex:0 0 auto}'
    + '.askp-quote-body{margin-top:2px;font-size:12px;line-height:1.45;color:var(--ink,#1f2430);white-space:pre-wrap;'
    + 'display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}'
    + '.askp-quote.is-open .askp-quote-body{-webkit-line-clamp:unset;overflow:auto;max-height:40vh}'
    + '.askp-quick{display:flex;align-items:center;gap:4px;flex-wrap:wrap;margin:0 0 4px}'
    + '.askp-qbtn{font-size:11px;height:22px;padding:0 8px;border:1px solid var(--control,#d5d9e0);'
    + 'border-radius:999px;background:var(--surface,#fff);color:var(--ink,#1f2430);cursor:pointer;white-space:nowrap}'
    + '.askp-qbtn:hover{border-color:var(--accent,#2f6fdb);color:var(--accent,#2f6fdb)}'
    + '.askp-qadd{width:22px;height:22px;padding:0;border:1px dashed var(--control,#d5d9e0);border-radius:999px;'
    + 'background:transparent;color:var(--ink-3);cursor:pointer;font-size:13px;line-height:1}'
    + '.askp-qeditor{display:none;gap:4px;align-items:center;margin:0 0 4px}'
    + '.askp-qeditor.is-open{display:flex}'
    + '.askp-qeditor input{flex:1 1 auto;min-width:0;height:24px;font-size:12px;padding:0 6px;'
    + 'border:1px solid var(--control,#d5d9e0);border-radius:var(--r-control,6px)}'
    + '.askp-qeditor button{height:24px;font-size:11px;padding:0 8px;border-radius:var(--r-control,6px);'
    + 'border:1px solid var(--control,#d5d9e0);background:var(--surface,#fff);cursor:pointer}'
    + '.askp-inputrow{display:flex;align-items:center;gap:6px;margin-top:4px}'
    /* 【tmwt6928f】TMWT6928F_FLEX：拉高窗口后**底部 UI 必须贴底**。
     * 做法：面板本身纵向 flex；消息流吃剩余高度（min-height:0 才能正常收缩）；
     * 输入行 flex 固定、margin-top:auto 兜住"没有消息流时也贴底"。 */
    + '.askp{display:flex;flex-direction:column;height:100%;min-height:0}'
    + '.askp-log{flex:1 1 auto;min-height:0;overflow:auto}'
    + '.askp-inputrow{flex:0 0 auto;margin-top:auto}'
    /* 【tmwt6928f】TMWT6928F_STICKY：窗口再矮，输入行也要贴在底边（内容在它上面滚）。 */
    + '.askp-inputrow{position:sticky;bottom:0;z-index:2;background:var(--surface,#fff);'
    + 'padding:4px 0 2px}'
    + '.askp-quote,.askp-quick,.askp-qeditor{flex:0 0 auto}'
    + '.askp-head,.askp-session,.askp-controls{flex:0 0 auto}'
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
      attached: h.initialAttached || null,   // 【tmwnczk25】引用内容（划词/投放），宿主开框时可带进来
      quoteOpen: false,        // 【tmwnczk25】引用条是否展开
      quicks: (API.COPY.quickDefault || []).slice(),   // 快捷指令（之后从主进程那一份覆盖）
      pinned: h.pinned !== false,                      // 【tmwobnow8】是否锁定在最上层（只影响置顶）
      /* 【tmwoegmu8】两级：bubble=划词气泡（只有解释/问一问）；dialog=真正的对话窗 */
      stage: h.initialStage === 'bubble' ? 'bubble' : 'dialog',
      sessionsOpen: false,
      toggleSessions: function () {
        st.sessionsOpen = !st.sessionsOpen;
        if (typeof h.onSessionsToggle === 'function') { try { h.onSessionsToggle(st.sessionsOpen); } catch (e) { } }
        else if (typeof h.onSessionsHover === 'function') { try { h.onSessionsHover(st.sessionsOpen); } catch (e) { } }
        st.render();
      },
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
      /* 【tmwoegmu8】一级：划词后**只出两个按钮**，不要一上来就展开整个对话窗 */
      if (st.stage === 'bubble') {
        root.innerHTML = '<div class="askp-bubble">'
          + '<button type="button" class="askp-bbtn is-primary" data-act="bubble-explain" title="直接让它解释这段内容">'
          + esc(API.COPY.bubbleExplain) + '</button>'
          + '<button type="button" class="askp-bbtn" data-act="bubble-ask" title="展开对话窗（引用这段内容）">'
          + esc(API.COPY.bubbleAsk) + '</button>'
          + '</div>';
        wire();
        if (typeof h.onStage === 'function') { try { h.onStage('bubble'); } catch (e) { } }
        return;
      }
      if (!st.bare) {
      /* ① 标题行：只有 window 宿主（内嵌宿主由它自己的窗口框架提供标题） */
      if (st.kind === 'window') {
        parts.push('<div class="askp-head">'
          + '<span class="askp-title" title="AI MindMap 悬浮 AI 栏">AI MindMap</span>'
          + '<button type="button" class="askp-icon" data-act="new" title="' + API.COPY.newSessionTitle + '" aria-label="新建会话">＋</button>'
          /* 【tmwoegmu8】「显示侧栏」：**悬浮**就显示内置 DSH 的对话列表（列表在对话窗外部，另开一扇贴边小窗） */
          /* 【tmww2um9i·①】点一下开、再点一下关（不再靠 hover） */
          + '<button type="button" class="askp-icon" data-act="sessions" data-open="' + (st.sessionsOpen ? '1' : '0') + '" title="显示/关闭对话列表" aria-label="显示或关闭对话列表">☰</button>'
          /* 【tmwobnow8】锁定 = **置顶**（不锁位置：位置仍可拖）。图标随状态变 */
          + '<button type="button" class="askp-icon" data-act="pin" data-pinned="' + (st.pinned ? '1' : '0') + '"'
          + ' title="' + (st.pinned ? '已锁定在最上层（点一下取消）' : '锁定在最上层') + '" aria-label="锁定在最上层">'
          + (st.pinned ? '🔒' : '🔓') + '</button>'
          /* 【tmwudrdw6】显式关闭入口：点了就收起这扇栏（不是收起内容，是隐藏窗口） */
          + '<button type="button" class="askp-icon" data-act="close" title="关闭（Esc 也可以）" aria-label="关闭">✕</button>'
          + '</div>');
      }
      /* ② 【tmwndm2a0】说明文案**整坨删掉**（老板：不需要"这个会话会一直保留"那一整坨）。
       * 删的是文字，不是功能：会话仍保留、引用仍生效。这里不留占位，免得空一块把输入框压下去。 */
      /* ③ 会话 + 状态行 */
      parts.push('<div class="askp-session">' + (st.sessionId
        ? ('会话：' + esc(st.sessionId.replace(/^session-/, '').slice(0, 8)) + '…（已 ' + st.sessionTurns + ' 问）')
        : '会话：新建中（下一条提问开始）') + '</div>');
      }
      /* ④ 控件行（模型 / 档位 / 新建会话）—— 复用 ask-controls.js 那一份 */
      parts.push('<div class="askp-controls"></div>');
      /* ⑤ 【tmwnczk25】引用条：划词/投放进来的内容显示在**输入框上方**（长了折成 3 行，点一下展开） */
      if (st.attached) {
        parts.push('<div class="askp-quote' + (st.quoteOpen ? ' is-open' : '') + '">'
          + '<div class="askp-quote-head">'
          + '<span class="askp-qicon" aria-hidden="true" title="引用">' + esc(API.COPY.quoteIcon) + '</span>'
          /* 【tmwndm2a0】引用条不再有前缀文字，也不重复一遍正文首行（原来那行和下面那段是同一句） */
          + '<span class="askp-q-in" style="flex:1 1 auto"></span>'
          + '<button type="button" class="askp-qbtn" data-act="quote-toggle">' + (st.quoteOpen ? '收起' : '展开') + '</button>'
          + '<button type="button" class="askp-qbtn" data-act="unattach" title="取消引用">✕</button>'
          + '</div>'
          + '<div class="askp-quote-body">' + esc(st.attached.brief || st.attached.label || '') + '</div>'
          + '</div>');
      }
      /* ⑥ 【tmwnczk25】快捷指令一排：**点了就发**（带引用一起发），右边 ＋ 可新增/删除；存主进程那一份 */
      /* 【tmwuj320i·①】无引用时不渲染（老板 2026-11-24 定：**哪里都别显示** —— 悬浮栏与画布内嵌框
       * 一律只在有引用时出这一行，不再按宿主区分）。 */
      if (st.attached) {
        parts.push('<div class="askp-quick">'
          + (st.quicks && st.quicks.length
            ? st.quicks.map(function (q, i) {
                return '<button type="button" class="askp-qbtn" data-act="quick" data-i="' + i + '" title="点一下就用这句发出去">' + esc(q) + '</button>';
              }).join('')
            : '<span class="askp-qbtn" style="border-style:dashed">' + esc(API.COPY.quickEmpty) + '</span>')
          + '<button type="button" class="askp-qadd" data-act="quick-add" title="' + esc(API.COPY.quickAdd) + '" aria-label="' + esc(API.COPY.quickAdd) + '">＋</button>'
          + '</div>'
          + '<div class="askp-qeditor">'
          + '<input class="askp-qedit-input" type="text" placeholder="新快捷指令…（Enter 保存）">'
          + '<button type="button" data-act="quick-save">保存</button>'
          + '<button type="button" data-act="quick-del">删最后一条</button>'
          + '</div>');
      }
      /* ⑥ 消息流（两个宿主同一套渲染；宿主可挂自己的附加按钮） */
      /* bare 宿主跳过标题/文案/会话行，但**消息流仍由面板渲染**（宿主提供条目与富 HTML） */
      var list = (st.bare && !st.externalLog) ? [] : (st.externalLog ? (h.getEntries() || []) : st.entries);
      if (list.length) {
        parts.push('<div class="askp-log">' + list.map(function (e, i) {
          /* 【tmwn8agbk·阶段2】一条记录长什么样 = **MMAskEntry.entryHtml**（与内置宿主同一份实现）：
           * Markdown / 依据回执 / 星评 /「写入详情·新建子节点」都在那里；这里只传渲染器与权限。
           * 宿主仍可用 renderEntryHtml 覆盖（目前没人覆盖，留着做扩展点）。 */
          if (window.MMAskEntry && window.MMAskEntry.entryHtml) {
            return '<div class="askp-entry" data-i="' + i + '">'
              + window.MMAskEntry.entryHtml(e, i, {
                  md: h.md, canApply: !!h.canApply, disableWhy: h.disableWhy,
                  topicOf: h.topicOf, esc: h.esc
                })
              + '</div>';
          }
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
          else if (a === 'close') {
            if (typeof h.onClose === 'function') { try { h.onClose(); } catch (err) { } }
            else if (typeof h.onCollapse === 'function') { try { h.onCollapse(); } catch (err) { } }
          }
          else if (a === 'unattach') { st.attached = null; st.quoteOpen = false; st.render(); }
          else if (a === 'quote-toggle') { st.quoteOpen = !st.quoteOpen; st.render(); }
          else if (a === 'pin') {
            st.pinned = !st.pinned;
            st.render();
            if (typeof h.onPin === 'function') { try { h.onPin(st.pinned); } catch (err) { } }
          }
          else if (a === 'quick') {
            var qi = Number(b.getAttribute('data-i'));
            var text = (st.quicks || [])[qi];
            if (text) st.send(text);          /* 点了就发（与"发送"同一条路，带引用一起走） */
          }
          else if (a === 'sessions') {
            /* 点一下开、再点一下关 */
            if (typeof st.toggleSessions === 'function') { try { st.toggleSessions(); } catch (err) { } }
          }
          else if (a === 'bubble-explain') {
            /* 一键直达：切到对话态**立刻发**，不需要再点一次；引用随提问走 */
            st.stage = 'dialog';
            st.render();
            if (typeof h.onStage === 'function') { try { h.onStage('dialog'); } catch (e) { } }
            st.explain();
          }
          else if (a === 'bubble-ask') {
            st.stage = 'dialog';
            st.render();
            if (typeof h.onStage === 'function') { try { h.onStage('dialog'); } catch (e) { } }
            setTimeout(function () { var i = q('.askp-input'); if (i) i.focus(); }, 30);
          }
          else if (a === 'quick-add') { var ed = q('.askp-qeditor'); if (ed) { ed.classList.toggle('is-open'); var inp = q('.askp-qedit-input'); if (inp) inp.focus(); } }
          else if (a === 'quick-save') { st.saveQuick((q('.askp-qedit-input') || {}).value); }
          else if (a === 'quick-del') { st.removeQuick(); }
          else if (a === 'collapse') { if (typeof h.onCollapse === 'function') h.onCollapse(); }
          else if (a === 'sidebar') { if (h.sidebar && typeof h.sidebar.onClick === 'function') h.sidebar.onClick(); }
        });
      });
      var qe = q('.askp-qedit-input');
      if (qe) {
        qe.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); st.saveQuick(qe.value); }
          else if (e.key === 'Escape') { e.stopPropagation(); var ed = q('.askp-qeditor'); if (ed) ed.classList.remove('is-open'); }
          else e.stopPropagation();
        });
      }
      /* 【tmwoegmu8】「显示侧栏」用 **hover** 触发（老板口径：不是点击），移开则收起 */
      /* 对话列表入口：只走 data-act="sessions" 的点击开关（不再 hover 自动开合） */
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
    /** 【tmwoegmu8】外部切换两级（划词 ⇒ bubble；宿主也可能直接开 dialog） */
    st.setStage = function (s2) {
      st.stage = (s2 === 'bubble') ? 'bubble' : 'dialog';
      st.render();
      if (typeof h.onStage === 'function') { try { h.onStage(st.stage); } catch (e) { } }
    };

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

    /* 【tmwnczk25】快捷指令的**唯一存储**：主进程 app:quick-prompts(_set)（<userData>/quick-prompts.json），
     * 两个宿主读同一份 ⇒ 加一条两处都在，不会各存一份。 */
    function quickApi() {
      try {
        if (window.desktop && window.desktop.app && window.desktop.app.quickPrompts) {
          return { get: window.desktop.app.quickPrompts, set: window.desktop.app.setQuickPrompts };
        }
        if (window.mini && window.mini.quickPrompts) {
          return { get: window.mini.quickPrompts, set: window.mini.setQuickPrompts };
        }
      } catch (e) { }
      return null;
    }
    st.loadQuick = function () {
      var api = quickApi();
      if (!api) return Promise.resolve(st.quicks);
      return Promise.resolve(api.get()).then(function (r) {
        if (r && Array.isArray(r.items) && r.items.length) { st.quicks = r.items.slice(); st.render(); }
        return st.quicks;
      }).catch(function () { return st.quicks; });
    };
    st.saveQuick = function (text) {
      var v = String(text || '').trim();
      if (!v) return false;
      st.quicks = (st.quicks || []).concat([v]).slice(0, 20);
      st.render();
      var api = quickApi();
      if (api) { try { api.set(st.quicks); } catch (e) { } }
      st.status('已新增快捷指令：' + v);
      return true;
    };
    st.removeQuick = function (i) {
      var idx = (i == null) ? (st.quicks || []).length - 1 : Number(i);
      if (idx < 0 || idx >= (st.quicks || []).length) return false;
      var removed = st.quicks[idx];
      st.quicks = st.quicks.filter(function (_, k) { return k !== idx; });
      st.render();
      var api = quickApi();
      if (api) { try { api.set(st.quicks); } catch (e) { } }
      st.status('已删除快捷指令：' + removed);
      return true;
    };

    st.send = function (typed) { return st.run('ask', typed); };
    st.explain = function (typed) { return st.run('explain', typed); };

    st.destroy = function () { try { root.remove(); } catch (e) { } el.__askPanel = null; };
    el.__askPanel = st;
    st.render();
    if (st.loadQuick) { try { st.loadQuick(); } catch (e) { } }   /* 【tmwnczk25】首屏读一次持久化的快捷指令 */
    return st;
  };
})();
