/* renderer/ask-controls.js —— 「问答控件」的唯一实现（卡 tmwn84d5c）
 * ------------------------------------------------------------
 * 为什么要有这个文件：同一组控件（**模型 / 推理档位 / 新建会话**）原来在
 *   · 内置「AI 问答」弹窗（renderer/app-ask.js）
 *   · 全局悬浮小窗（renderer/mini-tool.html）
 * 各写一份 ⇒ 老板每提一次要求就得改两处，且必然漏一处（本次就是漏了弹窗那份）。
 * 这里做成**一份 DOM + 一份取数逻辑**，两处都 `MMAskControls.mount(...)`。
 *
 * 取数口径（与 mini-tool 完全一致，不许另编）：
 *   · 应用主窗：`desktop.app.dshModel()` → 主进程读 DSH 的 `agent-default-model`
 *   · 悬浮小窗：`window.mini.dshModel()`
 * 拿不到就**不显示假值**（显示"DSH 还没初始化"），且档位仍可用 DSH 声明的四档。
 *
 * 用法：
 *   const ctl = MMAskControls.mount(el, {
 *     onNewSession: () => {...},            // 点 ＋ 时回调（清会话由调用方做）
 *     onEffort: (v) => {...}                // 换档位时回调
 *   });
 *   ctl.state → { model, provider, effort, sessionId }
 *   ctl.setSession(id) / ctl.newSession() / ctl.refresh()
 */
(function () {
  'use strict';
  var MM = (window.MM = window.MM || {});
  var API = (window.MMAskControls = window.MMAskControls || {});

  var clss = 'askctl';
  var css = ''
    + '.' + clss + '{display:flex;align-items:center;gap:6px;min-width:0;font-size:11px;color:var(--ink-3);white-space:nowrap;margin:2px 0 6px}'
    + '.' + clss + ' .askctl-model{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}'
    + '.' + clss + ' .askctl-effort{flex:0 0 auto;font:inherit;font-size:11px;height:20px;padding:0 2px;'
    + 'border:1px solid var(--control);border-radius:var(--r-control);background:var(--surface);color:var(--ink)}'
    + '.' + clss + ' .askctl-new{flex:0 0 auto;width:22px;min-width:22px;height:22px;padding:0;display:inline-flex;'
    + 'align-items:center;justify-content:center;border:1px solid var(--control);border-radius:var(--r-control);'
    + 'background:transparent;color:var(--ink-3);cursor:pointer;font-size:13px;line-height:1}'
    + '.' + clss + ' .askctl-new:hover{background:var(--hover,#eef2ff);color:var(--ink)}'
    + '.' + clss + ' .askctl-sess{flex:0 0 auto;color:var(--ink-3);font-size:11px}';

  function injectCss(doc) {
    try {
      if (!doc || doc.getElementById('askctl-css')) return;
      var s = doc.createElement('style');
      s.id = 'askctl-css';
      s.textContent = css;
      (doc.head || doc.documentElement).appendChild(s);
    } catch (e) { /* 无 head 的桩 */ }
  }

  function modelApi() {
    try {
      if (window.desktop && window.desktop.app && window.desktop.app.dshModel) return window.desktop.app.dshModel;
      if (window.mini && window.mini.dshModel) return window.mini.dshModel;
    } catch (e) { }
    return null;
  }

  /** 在一个容器里挂上"模型 / 推理 / 新建会话"这一行（幂等：重复调用复用同一份 DOM） */
  API.mount = function (el, opts) {
    if (!el) return null;
    var o = opts || {};
    var doc = el.ownerDocument || document;
    injectCss(doc);
    if (el.__askctl) { el.__askctl.opts = o; return el.__askctl; }

    var row = doc.createElement('div');
    row.className = clss;
    row.innerHTML =
      '<select class="askctl-model askctl-model-sel" title="选择模型（来自内置 DSH 的真实模型列表）"><option value="">模型读取中…</option></select>'
      + '<span class="askctl-sess"></span>'
      + '<select class="askctl-effort" title="推理等级（取自内置 DSH 声明）"></select>'
      ;   /* askctl-new-removed：只保留顶部那一个「新建会话」入口 */
    el.appendChild(row);

    var st = {
      model: '', provider: '', effort: '', efforts: [], sessionId: '',
      opts: o,
      setSession: function (id) {
        st.sessionId = String(id || '');
        var s = row.querySelector('.askctl-sess');
        if (s) s.textContent = st.sessionId ? ('· ' + st.sessionId.replace(/^session-/, '').slice(0, 6)) : '';
      },
      newSession: function () {
        st.setSession('');
        if (typeof o.onNewSession === 'function') { try { o.onNewSession(); } catch (e) { } }
      },
      refresh: function () {
        /* ② 真模型列表 */
        try {
          if (window.mini && window.mini.models) {
            Promise.resolve(window.mini.models()).then(function (r) {
              var sel = row.querySelector('.askctl-model-sel');
              if (!sel || !r || !r.models) return;
              var cur = r.current || '';
              sel.innerHTML = (r.models.length ? r.models.map(function (id) {
                return '<option value="' + String(id).replace(/"/g, '&quot;') + '">' + String(id).replace(/</g, '&lt;') + '</option>';
              }).join('') : '<option value="">（读不到模型列表）</option>');
              if (cur && r.models.indexOf(cur) >= 0) sel.value = cur;
              sel.title = '模型（内置 DSH 真实列表，共 ' + r.models.length + ' 项）';
            }).catch(function () { });
          }
        } catch (e) { }
        var fn = modelApi();
        if (!fn) return Promise.resolve(st);
        return Promise.resolve(fn()).then(function (r) {
          var info = (r && r.info) || r || {};
          st.model = info.model || ''; st.provider = info.provider || '';
          st.effort = info.effort || st.effort || 'high';
          st.efforts = (info.efforts && info.efforts.length) ? info.efforts : ['low', 'medium', 'high', 'xhigh'];
          var nm = row.querySelector('.askctl-model');
          if (nm && nm.tagName === 'SELECT') {
            /* 选项由真列表负责；这里只保证当前模型在选项里 */
            var has = false;
            for (var oi = 0; oi < nm.options.length; oi++) { if (nm.options[oi].value === st.model) { has = true; break; } }
            if (st.model && !has) { var op = row.ownerDocument.createElement('option'); op.value = st.model; op.textContent = st.model; nm.appendChild(op); }
            if (st.model) nm.value = st.model;
            nm.title = '模型（内置 DSH 真实列表' + (st.model ? '，当前 ' + st.model : '') + '）';
          } else if (nm) {
            nm.textContent = st.model || 'DSH 还没初始化';
            nm.title = st.model ? ('模型：' + st.model + (st.provider ? '（' + st.provider + '）' : '') + ' —— 取自内置 DSH')
              : '读不到 DSH 的 agent-default-model：开一次侧栏后再看';
          }
          var sel = row.querySelector('.askctl-effort');
          if (sel) {
            sel.innerHTML = st.efforts.map(function (v) { return '<option value="' + v + '">' + v + '</option>'; }).join('');
            if (st.efforts.indexOf(st.effort) >= 0) sel.value = st.effort;
          }
          return st;
        }).catch(function () { return st; });
      }
    };
    el.__askctl = st;
    st.refresh();

    var sel2 = row.querySelector('.askctl-effort');
    if (sel2) sel2.addEventListener('change', function () {
      st.effort = sel2.value;
      if (typeof o.onEffort === 'function') { try { o.onEffort(st.effort); } catch (e) { } }
    });

    return st;
  };
})();
