/* ============================================================
 * renderer/empty-guide.js —— 空项目引导（卡 tmwc320ny，U6）
 * ------------------------------------------------------------
 * 判据只有一条：**当前画布的"内容节点数" == 0**（不算 root）。
 *   · 有节点 ⇒ 元素 display:none（**任何情况下都不许出现**）；
 *   · 删光 ⇒ 按判据它必须**重新出现**（不是一次性标志）。
 * 三个入口都走**既有实现**，不新写解析/不复制项目：
 *   ① 导入 Markdown ⇒ `MM.importMarkdown()`（→ MMEditor.pickAndImportMd，同一入口）
 *   ② 新建节点     ⇒ `MMApp.addNode('root')`（编辑器同一个"加子节点"）
 *   ③ 看示例       ⇒ `MMApp.openProject('画布能力演示-20261106')`（**打开既有的**，不复制）
 * 刷新点：renderMind 之后、addNode/openProject 之后、以及窗口 resize（布局无关，但便宜）。
 * ============================================================ */
'use strict';
(function () {
  const MM = (window.MM = window.MM || {});
  const DEMO = '画布能力演示-20261106';
  let el = null;

  const CSS = `
  #empty-guide { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
    z-index: 40; display: none; flex-direction: column; align-items: center; gap: 10px;
    padding: 18px 22px; border: 1px solid var(--control); border-radius: var(--r-card, 12px);
    background: var(--surface); box-shadow: var(--shadow-float, 0 8px 30px var(--ink-a18)); }
  #empty-guide[data-on="1"] { display: flex; }
  #empty-guide .eg-tip { font-size: 13px; color: var(--ink-2); }
  #empty-guide .eg-row { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; }
  #empty-guide button { font: inherit; font-size: var(--fs-control, 13px); padding: 6px 12px; cursor: pointer;
    border: 1px solid var(--control); border-radius: var(--r-chip, 8px); background: var(--surface); color: var(--ink); }
  #empty-guide button:hover { background: var(--hover); }
  `;

  function state() { try { return (window.MMApp && MMApp.getState && MMApp.getState()) || {}; } catch (e) { return {}; } }
  /** 内容节点数 = jsMind 平表键数 − 1（root）。没有树 ⇒ 0（= 空）。 */
  function contentCount() {
    try {
      const jm = state().jm;
      const n = jm && jm.mind && jm.mind.nodes ? Object.keys(jm.mind.nodes).length : 0;
      return Math.max(0, n - 1);
    } catch (e) { return 0; }
  }

  function ensure() {
    if (el) return el;
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    el = document.createElement('div');
    el.id = 'empty-guide';
    el.innerHTML = `
      <div class="eg-tip">这个画布还是空的</div>
      <div class="eg-row">
        <button type="button" data-eg="import">导入 Markdown</button>
        <!-- 【tmwd5pne5】第四个入口：**绑定文件夹**。它做的是"绑定工作区"（主进程选目录 + fs.watch 持续同步），
             不是一次性导入 —— 所以文案叫"绑定"不叫"导入"。复用 MM.bindWorkspace，不新写实现。 -->
        <button type="button" data-eg="folder">绑定文件夹</button>
        <button type="button" data-eg="new">新建节点</button>
        <button type="button" data-eg="demo">看示例</button>
      </div>`;
    const host = document.getElementById('mindmap-container') || document.body;
    host.appendChild(el);
    el.addEventListener('click', (e) => {
      const b = e.target && e.target.closest && e.target.closest('[data-eg]');
      if (!b) return;
      const act = b.getAttribute('data-eg');
      if (act === 'import') { try { MM.importMarkdown && MM.importMarkdown(); } catch (err) { } return; }
      if (act === 'folder') {
        /* 复用既有绑定入口（= 工具菜单那条，同一个 MM.bindWorkspace）；取消不算错误，不报红字。 */
        try { MM.bindWorkspace && MM.bindWorkspace(); } catch (err) { /* 用户取消/失败都不弹红字 */ }
        return;
      }
      if (act === 'new') { try { window.MMApp && MMApp.addNode('root'); } catch (err) { } refresh(); return; }
      if (act === 'demo') { try { window.MMApp && MMApp.openProject(DEMO); } catch (err) { } setTimeout(refresh, 800); return; }
    });
    return el;
  }

  /** 唯一显隐判据（给判据读 data-mm-empty-guide + display） */
  function refresh() {
    const box = ensure();
    const n = contentCount();
    const on = n === 0;
    box.setAttribute('data-on', on ? '1' : '0');
    box.setAttribute('data-mm-empty-guide', on ? '1' : '0');
    box.setAttribute('data-mm-empty-guide-nodes', String(n));
    box.style.display = on ? 'flex' : 'none';
    return on;
  }

  function install() {
    /* renderMind 之后刷新（打开项目/撤销/外部改盘都走它） */
    if (MM.renderMind && !MM.renderMind.__egWrapped) {
      const inner = MM.renderMind;
      const wrapped = function (data, opts) {
        const r = inner.apply(this, arguments);
        try { refresh(); } catch (e) { }
        return r;
      };
      wrapped.__egWrapped = true;
      MM.renderMind = wrapped;
    }
    /* addNode / openProject 之后刷新（新建节点、看示例） */
    ['addNode', 'importMarkdown'].forEach((k) => {
      if (window.MMApp && typeof MMApp[k] === 'function' && !MMApp[k].__egWrapped) {
        const inner = MMApp[k];
        const wrapped = function () {
          const r = inner.apply(this, arguments);
          setTimeout(() => { try { refresh(); } catch (e) { } }, 300);
          return r;
        };
        wrapped.__egWrapped = true;
        MMApp[k] = wrapped;
      }
    });
    refresh();
  }

  MM.emptyGuideRefresh = refresh;
  MM.emptyGuideCount = contentCount;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install);
  else install();
})(typeof window !== 'undefined' ? window : this);
