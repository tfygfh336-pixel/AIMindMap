/* ============================================================
 * renderer/import-ai.js —— 【tmwd5a2p3】「用 AI 描述要导入什么…」悬浮对话
 * ------------------------------------------------------------
 * 老板原话（2026-11-12 14:1x）：「那把那个导入改成这样，在最上面的"文件"里面的"导入"栏里加一个选项，
 *   打开的是一个悬浮AI对话，就和那个之前做的悬浮AI划词工具栏UI一样，但是专门用来向AI描述导入什么内容。」
 *
 * 三段式（**绝不自动执行**）：
 *   ① 你描述 → ② AI 只给"建议走哪一种" → ③ 界面把建议映射成 1–3 个按钮，**你点哪个才执行哪个**。
 *
 * 复用（一件新东西都不写）：
 *   · 外观：直接复用 `.mm-sel-ai` 那一族的类（同一套圆角/阴影/字号），只加宽度变体 `.mm-import-ai`；
 *   · 问答：`desktop.app.ask(项目, null, {kind:'ask', question})` —— 与底部消息栏**同一条**一次性问答通道；
 *   · 执行：`MM.importMarkdown()` / `MM.bindWorkspace()` / `MM.importIntoMap({kind:'dir'})` —— 三个既有入口。
 *
 * 认不出 kind ⇒ **只显示文字 + 一句「没判断出导入方式，你直接挑一个」**，不瞎猜（不许默认选一个替你跑）。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});

  const BAR_ID = 'mm-import-ai';
  const PLACEHOLDER = '描述要导入什么：文件路径、文件夹、还是某个 Markdown？';

  /** 三种导入方式（label ≤8 字的要求只约束**菜单项**；这些按钮沿用既有功能的叫法） */
  const ACTIONS = [
    { kind: 'md', label: '导入 Markdown…', run: () => { if (MM.importMarkdown) MM.importMarkdown(); } },
    { kind: 'dir', label: '绑定文件夹…', run: () => { if (MM.bindWorkspace) MM.bindWorkspace(); } },
    { kind: 'project', label: '导入项目…', run: () => { if (MM.importIntoMap) MM.importIntoMap({ kind: 'dir' }); } }
  ];

  /** AI 回答 → 建议的 kind 列表（**只读关键词，不做语义猜测**；认不出就空数组） */
  function kindsOf(answer) {
    const a = String(answer || '');
    if (!a) return [];
    const hit = [];
    /* 顺序即优先级：先看"文件夹/绑定"，再看"整库/项目"，最后才是单个 md 文件 */
    if (/绑定|文件夹|目录|workspace|bind/i.test(a)) hit.push('dir');
    if (/新项目|整库|整个仓库|导入项目|import\s*dir/i.test(a)) hit.push('project');
    if (/\.md\b|markdown|Markdown 文件|单文件|多选/i.test(a)) hit.push('md');
    /* 去重保序 */
    return hit.filter((k, i) => hit.indexOf(k) === i);
  }

  let bar = null;
  let state = { busy: false, answer: '', kinds: [] };

  function ensureBar() {
    if (bar && bar.parentNode) return bar;
    bar = document.createElement('div');
    bar.id = BAR_ID;
    /* 与划词条**同一族**：mm-sel-ai 提供圆角/边框/阴影/字号；mm-import-ai 只加宽度与纵向布局 */
    bar.className = 'mm-sel-ai mm-import-ai';
    bar.style.display = 'none';
    bar.innerHTML =
      '<div class="mm-ia-row">'
      + '<input type="text" class="mm-ia-input" autocomplete="off" placeholder="' + PLACEHOLDER + '">'
      + '<button type="button" class="mm-ia-send" data-act="send" title="发送（Enter）">发送</button>'
      + '<button type="button" class="mm-ia-close" data-act="close" title="关闭（Esc）">✕</button>'
      + '</div>'
      + '<div class="mm-ia-body" style="display:none"></div>';
    document.body.appendChild(bar);

    bar.addEventListener('mousedown', (e) => { e.preventDefault(); });   // 点按钮不吃焦点
    bar.addEventListener('click', (e) => {
      const btn = e.target.closest ? e.target.closest('button[data-act]') : null;
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      const act = btn.getAttribute('data-act');
      if (act === 'close') return close();
      if (act === 'send') return submit();
      const one = ACTIONS.find((a) => a.kind === act);
      if (one) { close(); one.run(); }
    });
    const input = bar.querySelector('.mm-ia-input');
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); }
      if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    return bar;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function renderBody() {
    if (!bar) return;
    const body = bar.querySelector('.mm-ia-body');
    if (!state.answer && !state.busy) { body.style.display = 'none'; body.innerHTML = ''; return; }
    body.style.display = 'block';
    const btns = state.kinds.length
      ? '<div class="mm-ia-actions">' + state.kinds.map((k) => {
        const one = ACTIONS.find((a) => a.kind === k);
        return one ? '<button type="button" data-act="' + k + '">' + esc(one.label) + '</button>' : '';
      }).join('') + '</div>'
      : (state.answer && !state.busy ? '<div class="mm-ia-hint">没判断出导入方式，你直接挑一个：</div>'
        + '<div class="mm-ia-actions">' + ACTIONS.map((a) => '<button type="button" data-act="' + a.kind + '">' + esc(a.label) + '</button>').join('') + '</div>'
        : '');
    body.innerHTML =
      (state.busy
        ? '<div class="mm-ia-ans mm-ia-busy">正在问 AI…（只给建议，不会自己动手）</div>'
        : '<div class="mm-ia-ans">' + esc(state.answer).replace(/\n/g, '<br>') + '</div>')
      + btns;
  }

  function place() {
    ensureBar().style.display = 'flex';   // 位置由 CSS 决定（见 index.html 的 .mm-import-ai）
  }

  function submit() {
    if (!bar) return;
    const input = bar.querySelector('.mm-ia-input');
    const q = String(input.value || '').trim();
    if (!q || state.busy) return;
    const st = (MM.getState && MM.getState()) || {};
    const project = (st.project && st.project.name) || '';
    const api = window.desktop && window.desktop.app && window.desktop.app.ask;
    if (!api) {
      state.answer = '没有一次性问答通道（desktop.app.ask 不在）——这条功能依赖内置 AI。';
      state.kinds = [];
      renderBody();
      return;
    }
    /* 情境随问题一起给：当前项目 + 三种可用的导入方式。**只描述可选方式，不替用户决定** */
    const question = '我想导入一些内容。我的描述：' + q + '\n'
      + '当前项目：' + (project || '（还没打开项目）') + '\n'
      + '这个工具的导入方式只有三种：\n'
      + '1) 导入 Markdown 文件（单个/多个 .md，导到当前节点下）\n'
      + '2) 绑定文件夹（把一个目录绑定成工作区，供后续读写）\n'
      + '3) 导入文件夹成新项目（整库导入，生成新项目）\n'
      + '请先用一句话说「建议走哪一种」，再用不超过 5 行说明理由与注意事项。不要执行任何操作。';
    state = { busy: true, answer: '', kinds: [] };
    renderBody();
    place();
    Promise.resolve(api(project, null, { kind: 'ask', question: question, effort: 'medium' }))
      .then((r) => {
        state.busy = false;
        if (r && r.ok) {
          state.answer = String(r.text || '').trim() || '（AI 没有给出内容）';
          state.kinds = kindsOf(state.answer);
        } else {
          state.answer = '没问到答案：' + ((r && r.error) || '未知原因');
          state.kinds = [];
        }
        renderBody();
        place();
      })
      .catch((e) => {
        state.busy = false;
        state.answer = '没问到答案：' + ((e && e.message) || e);
        state.kinds = [];
        renderBody();
        place();
      });
  }

  function open() {
    const b = ensureBar();
    state = { busy: false, answer: '', kinds: [] };
    renderBody();
    b.style.display = 'flex';
    place();
    try { b.querySelector('.mm-ia-input').focus(); } catch (e) { /* 忽略 */ }
    return b;
  }

  function close() {
    if (!bar) return;
    bar.style.display = 'none';
    state = { busy: false, answer: '', kinds: [] };
    const body = bar.querySelector('.mm-ia-body');
    if (body) { body.style.display = 'none'; body.innerHTML = ''; }
    const input = bar.querySelector('.mm-ia-input');
    if (input) input.value = '';
  }

  /* Esc 全局关闭（只在开着时生效，不吃别处的 Esc） */
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!bar || bar.style.display === 'none') return;
    e.preventDefault();
    close();
  }, true);

  window.addEventListener('resize', () => { if (bar && bar.style.display !== 'none') place(); });

  MM.openImportAI = open;
  MM.closeImportAI = close;
  MM.importAI = {
    PLACEHOLDER: PLACEHOLDER,
    ACTIONS: ACTIONS.map((a) => ({ kind: a.kind, label: a.label })),
    kindsOf: kindsOf,
    isOpen: function () { return !!(bar && bar.style.display !== 'none'); },
    /** 判据用：不开真问也能验证"回答 → 按钮"的映射 */
    renderFor: function (answer) {
      state = { busy: false, answer: String(answer || ''), kinds: kindsOf(answer) };
      if (!MM.importAI.isOpen()) open();
      state.answer = String(answer || '');
      state.kinds = kindsOf(answer);
      renderBody();
      place();
      return { kinds: state.kinds, buttons: ACTIONS.filter((a) => state.kinds.includes(a.kind)).map((a) => a.label) };
    }
  };
})();
