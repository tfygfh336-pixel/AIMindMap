/* ============================================================
 * renderer/app-concepts.js —— 概念目录 · 后半（候选清单 + 逐条「建为节点 / 忽略」）
 * ------------------------------------------------------------
 * 卡片 tmwcejyyc。**这条面板的分工**：
 *   · 判定与写盘**一律在 CLI**（`concept-candidates` / `concept-promote`，经 main 的 IPC 转发）——
 *     渲染层不复制"什么算概念"的业务判断（分层铁律）；
 *   · 本文件只管：渲染清单、勾选、忽略（**只写本机 `localStorage`**）、恢复忽略、空态。
 *
 * 三条**刻意为之**的边界（都被卡片写死了）：
 *   ① **没有"全部建"**：只有「建已勾选的」；勾选**默认全空**（打开面板时清空）——
 *      往用户笔记里塞节点不可逆，必须逐条点头；
 *   ② 忽略只存本机：存档由 `src/concept-ignore.js` 负责（与单测同一份实现），**不写项目数据**；
 *   ③ 建完**立刻跳到新节点**（`MM.jumpToNode`），否则"建了但看不见"等于没建。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});

  const IGN_KEY = 'mm.conceptIgnore.v1';
  let rows = [];          // 当前清单（已过滤忽略）
  let ignored = [];       // 本机忽略清单
  let checked = new Set();// 勾选的**概念名**（默认空）
  let busy = false;
  let showIgnored = false;
  let showIdentifiers = false;   // 【tmwcf52t3】默认**关**：疑似代码标识符不显示（勾选后才全显示）

  const esc = (s) => String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const ign = () => window.MMConceptIgnore;
  const panel = () => document.getElementById('concepts-panel');

  function loadIgnored() {
    try { ignored = ign().parse(window.localStorage.getItem(IGN_KEY)); } catch (e) { ignored = []; }
    return ignored;
  }
  function saveIgnored(list) {
    ignored = list;
    try { window.localStorage.setItem(IGN_KEY, ign().serialize(list)); } catch (e) { /* 本机偏好写不进去只影响本机记忆，不阻断使用 */ }
  }

  function render() {
    const p = panel();
    if (!p) return;
    const body = p.querySelector('#concepts-body');
    const st = MM.getState && MM.getState();
    if (!st || !st.project) { body.innerHTML = '<div class="audit-empty">请先打开一个项目。</div>'; return; }
    if (!rows.length) {
      body.innerHTML = '<div class="audit-empty">' + (ignored.length
        ? '清单空了 —— 剩下的都被你「忽略」了（下方可恢复）。'
        : '没有候选：这个库里没有"被反复提到、却没有独立页面"的概念。') + '</div>' + ignoredBlock();
      bind(body);
      return;
    }
    const list = rows.map((r) => {
      const on = checked.has(r.name) ? ' checked' : '';
      return '<li data-name="' + esc(r.name) + '">'
        + '<label class="concept-pick"><input type="checkbox" data-check="' + esc(r.name) + '"' + on + '></label>'
        + '<span class="concept-name">' + esc(r.name) + '</span>'
        + (r.identifier ? '<span class="concept-tag">[疑似标识符]</span>' : '')
        + '<span class="concept-meta">提及 ' + esc(r.mentions) + ' ｜ 项目 ' + esc(r.projectsText) + '</span>'
        + '<button class="concept-build" data-build="' + esc(r.name) + '">建为节点</button>'
        + '<button class="concept-ignore" data-ignore="' + esc(r.name) + '">忽略</button>'
        + '</li>';
    }).join('');
    body.innerHTML = '<p class="audit-hint">概念类在前、组内按提及次数降序；「建为节点」= 建一个以该概念命名的节点，并把原来的提及处补成链接。'
      + '勾选默认全空，只能「建已勾选的」—— 没有"全部建"。</p>'
      + '<label class="concept-toggle"><input type="checkbox" id="concept-show-identifiers"'
      + (showIdentifiers ? ' checked' : '') + '> 显示疑似代码标识符（默认关）</label>'
      + '<ul class="audit-list concept-list">' + list + '</ul>'
      + '<div class="concept-actions"><button id="concept-build-checked"' + (checked.size ? '' : ' disabled')
      + '>建已勾选的（' + checked.size + '）</button></div>'
      + ignoredBlock();
    bind(body);
  }

  function ignoredBlock() {
    if (!ignored.length) return '';
    const items = ignored.map((n) => '<li data-ignored="' + esc(n) + '">' + esc(n)
      + ' <button class="concept-restore" data-restore="' + esc(n) + '">恢复</button></li>').join('');
    return '<details class="concept-ignored"' + (showIgnored ? ' open' : '') + '>'
      + '<summary>已忽略（' + ignored.length + '）— 点「恢复」让它回到清单</summary>'
      + '<ul class="audit-list">' + items + '</ul></details>';
  }

  function bind(body) {
    body.querySelectorAll('[data-check]').forEach((el) => {
      el.addEventListener('change', () => {
        const n = el.getAttribute('data-check');
        if (el.checked) checked.add(n); else checked.delete(n);
        render();
      });
    });
    body.querySelectorAll('[data-ignore]').forEach((el) => {
      el.addEventListener('click', () => {
        const n = el.getAttribute('data-ignore');
        saveIgnored(ign().add(ignored, n));
        checked.delete(n);
        rows = ign().filterOut(rows, [n]);       // 立即从清单消失（下次打开也从 --ignore 过滤掉）
        render();
        MM.setStatus && MM.setStatus('已忽略「' + n + '」（只记在本机，不改项目）');
      });
    });
    body.querySelectorAll('[data-restore]').forEach((el) => {
      el.addEventListener('click', async () => {
        const n = el.getAttribute('data-restore');
        saveIgnored(ign().remove(ignored, n));
        await openConcepts(true);
        MM.setStatus && MM.setStatus('已恢复「' + n + '」');
      });
    });
    body.querySelectorAll('[data-build]').forEach((el) => {
      el.addEventListener('click', () => buildOne(el.getAttribute('data-build')));
    });
    const tog = body.querySelector('#concept-show-identifiers');
    if (tog) tog.addEventListener('change', async () => { showIdentifiers = !!tog.checked; await openConcepts(true); });
    const all = body.querySelector('#concept-build-checked');
    if (all) all.addEventListener('click', () => buildChecked());
  }

  /** 建一条：CLI 写盘 → 跳过去 → 刷新清单（真失败了如实报，不假装成功） */
  async function buildOne(name) {
    if (busy) return;
    const st = MM.getState && MM.getState();
    if (!st || !st.project) return;
    busy = true;
    try {
      const r = await window.desktop.app.conceptPromote(st.project.name, name);
      if (!r || !r.ok) {
        MM.setStatus && MM.setStatus('建为节点失败：' + ((r && r.text) || '未知错误'), true);
        return;
      }
      const j = r.json || {};
      checked.delete(name);
      if (j.nodeId && MM.jumpToNode) MM.jumpToNode(j.nodeId);
      MM.setStatus && MM.setStatus('已建为节点「' + name + '」（补链接 ' + (j.linked || 0) + ' 条'
        + (j.alreadyLinked ? '，另 ' + j.alreadyLinked + ' 条早已连过' : '') + '）');
      await openConcepts(true);
    } finally { busy = false; }
  }

  /** 只建**已勾选的**（没有"全部"，勾选默认空 ⇒ 不点不建） */
  async function buildChecked() {
    if (busy || !checked.size) return;
    const names = Array.from(checked);
    busy = true;
    try {
      for (const n of names) {
        /* 逐条调用：一次一个概念（CLI 侧也拒绝批量），失败就停并如实报 —— 不吞错继续 */
        const r = await window.desktop.app.conceptPromote(MM.getState().project.name, n);
        if (!r || !r.ok) {
          MM.setStatus && MM.setStatus('建「' + n + '」失败：' + ((r && r.text) || '未知错误'), true);
          break;
        }
        checked.delete(n);
      }
      MM.setStatus && MM.setStatus('已按勾选建 ' + (names.length - checked.size) + ' 条（逐条经 CLI 写入）');
      await openConcepts(true);
    } finally { busy = false; }
  }

  async function openConcepts(keepChecked) {
    const p = panel();
    if (!p) return;
    const st = MM.getState && MM.getState();
    if (!st || !st.project) { MM.setStatus && MM.setStatus('请先打开一个项目', true); return; }
    p.style.display = 'flex';
    if (!keepChecked) checked = new Set();          // **每次打开都清空**（勾选默认全空）
    loadIgnored();
    const body = p.querySelector('#concepts-body');
    body.innerHTML = '<div class="audit-empty">正在读取候选…</div>';
    let data = null;
    try { data = await window.desktop.app.conceptCandidates(st.project.name, ignored, showIdentifiers); } catch (e) { data = null; }
    if (!data || !data.ok) {
      body.innerHTML = '<div class="audit-empty">读取失败：' + esc((data && data.text) || 'CLI 没有返回清单') + '</div>';
      return;
    }
    rows = ign().filterOut(data.items || [], ignored);
    render();
    MM.setStatus && MM.setStatus('概念目录：' + rows.length + ' 条候选'
      + (data.identifiers ? '（另有 ' + data.identifiers + ' 条疑似标识符' + (showIdentifiers ? '已显示' : '已隐藏') + '）' : ''));
  }

  function close() {
    const p = panel();
    if (p) p.style.display = 'none';
  }

  /* 关闭按钮：与审计面板同一种绑法（元素存在才绑，脚本先于 DOM 加载也不炸） */
  const closeBtn = document.getElementById('concepts-close');
  if (closeBtn) closeBtn.addEventListener('click', close);

  MM.openConcepts = openConcepts;
  MM.closeConcepts = close;
})();
