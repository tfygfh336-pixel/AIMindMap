/* renderer/ask-entry.js —— 一条问答记录的**唯一渲染实现**（卡 tmwn8agbk 阶段 2）
 * ------------------------------------------------------------
 * 为什么单独拎出来：同一条回答要在**两个宿主**里长得一模一样
 *   · 内置问答弹窗（renderer/app-ask.js）
 *   · 全局悬浮小窗（renderer/ask-panel.js）
 * 之前是各写一份（弹窗有 Markdown/星评/写入按钮，小窗只有纯文本）⇒ UI 必然分叉。
 *
 * 谁提供什么：
 *   · 本文件：**一条记录长什么样**（问 / 答 / 依据回执 / 星评 / 写入按钮）—— 纯函数，无副作用
 *   · 宿主：Markdown 渲染器（`md`）、能不能落盘（`canApply`）、点击回调（`onApply` / `onStar`）
 * 交互绑定不在本文件（宿主渲染后自己绑；本文件只出 HTML）。
 */
(function () {
  'use strict';
  var API = (window.MMAskEntry = window.MMAskEntry || {});

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  /** 依据回执（trace）—— 只在真有 trace 时出现，老回包/桩/失败 ⇒ 空串 */
  function traceHtml(trace, topicOf, escFn) {
    var e = escFn || esc;
    if (!trace || typeof trace !== 'object') return '';
    var searches = Array.isArray(trace.searches) ? trace.searches : [];
    var kws = Array.isArray(trace.keywords) ? trace.keywords : [];
    var hits = Array.isArray(trace.hitIds) ? trace.hitIds : [];
    var fed = Array.isArray(trace.fed) ? trace.fed : [];
    if (!searches.length) {
      return '<div class="ask-trace"><span class="ask-trace-tag">依据</span>'
        + '这次没有检索（只用了提示词里的情境 —— "没查"与"查了 0 条"是两件事）</div>';
    }
    var s = '<div class="ask-trace"><span class="ask-trace-tag">依据</span>'
      + '查了 ' + searches.length + ' 次'
      + (kws.length ? '（关键词 ' + kws.slice(0, 6).map(e).join('、') + (kws.length > 6 ? ' …' : '') + '）' : '（纯标签）')
      + '｜命中 ' + hits.length + ' 个节点｜喂给模型 ' + fed.length + ' 个</div>';
    if (hits.length) {
      var shown = hits.slice(0, 20);
      s += '<details class="ask-trace-more"><summary>看命中的 ' + hits.length + ' 个节点</summary><ul>'
        + shown.map(function (id) {
          var t = (typeof topicOf === 'function') ? topicOf(id) : id;
          return '<li>' + e(t === id ? id : (t + '（' + id + '）')) + '</li>';
        }).join('')
        + (hits.length > shown.length ? '<li>…还有 ' + (hits.length - shown.length) + ' 个</li>' : '')
        + '</ul></details>';
    }
    return s;
  }

  /** 五星（点星即刻记下） */
  function starsHtml(entry, i) {
    var cur = (entry && entry.stars) || 0;
    var s = '<span class="ask-stars" role="group" aria-label="给这条回答打分" data-star-index="' + i + '">';
    for (var n = 1; n <= 5; n++) {
      s += '<button type="button" class="ask-star' + (cur >= n ? ' on' : '')
        + '" data-star="' + n + '" aria-label="' + n + ' 星"'
        + ' title="' + n + ' 星（' + (n <= 3 ? '不满意/一般' : '满意')
        + '；点星即刻记下，随后可补一句具体反馈）">★</button>';
    }
    return s + '</span>';
  }

  /**
   * 一条记录的完整 HTML。
   * @param {{q?:string,a?:string,pending?:boolean,err?:string,trace?:object,stub?:boolean,stars?:number}} e
   * @param {number} i
   * @param {{md?:Function, canApply?:boolean, disableWhy?:string}} o
   */
  /* Markdown 渲染器**在这里决定**（不许两个宿主各传一个，那样又分叉了）：
   * 页面有 MM.mdBlock 就用完整渲染；独立小窗没有，就用下面这个"最小兜底"（粗体/行内代码/换行/列表）。
   * 两份形状一致，只是兜底不认标题与表格。 */
  function fallbackMd(t) {
    var s = esc(t);
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/^\s*[-*]\s+(.*)$/gm, '<li>$1</li>');
    s = s.replace(/(<li>[\s\S]*?<\/li>)+/g, function (m) { return '<ul>' + m + '</ul>'; });
    s = s.replace(/\n/g, '<br>');
    return s;
  }
  function resolveMd(hostMd) {
    if (typeof hostMd === 'function') return hostMd;
    if (window.MM && typeof window.MM.mdBlock === 'function') return window.MM.mdBlock;
    return fallbackMd;
  }

  API.entryHtml = function (e, i, o) {
    var opt = o || {};
    var md = resolveMd(opt.md);
    var s = '';
    if (e.q) s += '<div class="ask-item ask-q"><span class="ask-who">你</span>' + md(e.q) + '</div>';
    if (e.pending) s += '<div class="ask-item ask-a ask-pending"><span class="ask-who">AI</span>正在生成…</div>';
    else if (e.a) s += '<div class="ask-item ask-a"><span class="ask-who">AI</span>' + md(e.a) + '</div>';
    if (e.err) s += '<div class="ask-item ask-err"><span class="ask-who">!</span>' + esc(e.err) + '</div>';
    if (e.a && !e.pending && !e.err && e.trace) s += traceHtml(e.trace, opt.topicOf, opt.esc);
    if (e.stub) s += '<div class="ask-stub">（冒烟桩：未调用模型，仅验证链路）</div>';
    if (e.a && !e.pending && !e.err) {
      var dis = opt.canApply ? '' : ' disabled';
      var why = opt.canApply ? '' : (' title="' + esc(opt.disableWhy || '先选一个节点再问') + '"');
      s += '<div class="ask-acts" data-act-index="' + i + '">'
        + '<button type="button" class="ask-act ask-act-detail" data-act="detail"' + dis
        + ' title="把这条回答追加到本节点详情末尾（带来源标记与时间；写盘走 CLI，写后回读）">📥 写入本节点详情</button>'
        + '<button type="button" class="ask-act ask-act-child" data-act="child"' + dis + why
        + ' title="用这条回答在本节点下新建一个子节点（标题取首行，详情放全文）">🌱 新建子节点</button>'
        + starsHtml(e, i)
        + '</div>';
    }
    return s;
  };
})();
