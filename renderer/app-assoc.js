/* ============================================================
 * AI MindMap — 「关联笔记」二级页面（app-assoc.js）
 * ------------------------------------------------------------
 * 这是一个**关联（N 元实体）的页面**，不是节点详情：
 *   · 只能从节点详情的「相关知识点」区进入（它不是节点、不在树里、命令面板也搜不到）
 *   · 界面与节点详情**完全一致**（复用同一个浮动详情框组件）→ 拖动 / 四边四角改大小 /
 *     📌 小锁 / 🖥 大锁 / 多框并存 / 随导图缩放，全部与节点详情相同
 *   · 内容 = 作者专门写的「这些节点之间是什么关系」的笔记
 *
 * 版式复用详情框模板的既有区块，语义映射如下：
 *   .fd-title            「关联笔记：<标题>」
 *   .fd-tags             成员数徽标（N 方）
 *   .fd-detail-content   笔记正文（HTML；空则提示尚未写）
 *   .fd-images-content   固定为空（关联没有图片）
 *   .fd-assoc            固定为空（不在此页再列关联入口，避免自指）
 *   .fd-related          **成员列表**：这一页涉及哪些节点，点击即跳过去看那个节点
 *   .fd-files-content    操作区：编辑笔记
 * 边界：定位/锁定/拖动由 app-detail.js 与 app-detail-drag.js 负责；本文件只管内容。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});

  // 跨模块转发（**必须写显式形参**：箭头函数没有自己的 arguments）
  const fdQ = (box, sel) => MM.fdQ(box, sel);
  const escHtml = (s) => MM.escHtml(s);
  const setStatus = (text, isErr) => MM.setStatus(text, isErr);
  const jumpToNode = (id) => MM.jumpToNode(id);
  const positionFdBox = (box) => MM.positionFdBox(box);
  const getState = () => MM.getState();

  /** 成员的可读标签：优先已解析的 topic，回退 项目/id */
  function labelOf(m) {
    return m.topic || (m.project + '/' + m.id);
  }

  /* ================= assoc 的内存同步：**唯一一份实现** =================
   * 界面保存写回的是**内存里**的那份 assoc（`serializeTree` 的 `out.assoc`），而 assoc 的作者
   * 一直是 AI/CLI ⇒ 磁盘上随时可能有界面没见过的笔记。所以规则是：
   *   ① **必须按 id 合并**，**不能整体替换** —— 详情框调的是 `assoc-list --node <当前节点>`，
   *      返回的 raw 只是**该节点所属的子集**；早先整份替换过一次子集 ⇒ 用户随后一点保存
   *      就把其他所有关联笔记从磁盘上删掉了（实测：6 篇 → 打开一次详情后剩 2 篇）；
   *   ② 空清单**不动内存**（"读不到"与"读到了空的"不能混为一谈）。
   * 这条纪律的落点只有本函数：详情框、编辑保存、新建三处都走它。
   * @returns 合并进去的条数（0 = 没动内存）
   */
  function syncAssocRaw(list) {
    const st = getState();
    if (!st || !Array.isArray(list) || !list.length) return 0;
    if (!Array.isArray(st.assoc)) st.assoc = [];
    let n = 0;
    list.forEach((fresh) => {
      if (!fresh || !fresh.id) return;
      const i = st.assoc.findIndex((a) => a && a.id === fresh.id);
      if (i >= 0) st.assoc[i] = fresh; else st.assoc.push(fresh);
      n++;
    });
    return n;
  }
  MM.syncAssocRaw = syncAssocRaw;

  /** 在关联视图的编辑条里**新建**一篇关联笔记（成员由那个表单给，中心节点已预置）。
   *  写操作经 IPC → CLI `assoc-add`（成员数 ≥2、成员存在性、id 规范全在 CLI 侧判定）；
   *  写完**回读**并同步内存（见 syncAssocRaw），再把**视图**那一份（含成员标题与
   *  `effectiveTitle`）取回来 —— 调用方可以直接拿它开二级页面。 */
  async function assocAddFromView(project, centerId, members, title, noteMd) {
    if (!project || !window.desktop || !window.desktop.app || !window.desktop.app.assocAdd) {
      return { ok: false, text: '拿不到 assocAdd 通道（preload 没暴露？）' };
    }
    let r;
    try { r = await window.desktop.app.assocAdd(project, members, title, noteMd); }
    catch (err) { return { ok: false, text: (err && err.message) || String(err) }; }
    if (!r || !r.ok) return { ok: false, text: (r && r.text) || '未知错误' };
    const merged = syncAssocRaw(r.raw);          // 磁盘已由 CLI 写好 ⇒ 内存必须跟上
    const id = (r.created && r.created.id) || null;
    let item = null;
    if (id) {
      try {
        const res = await window.desktop.app.assoc(project, centerId);
        item = ((res && res.items) || []).find((a) => a && a.id === id) || null;
      } catch (err) { /* 取视图失败不影响"已写入磁盘"这个事实（调用方会如实报告） */ }
    }
    return { ok: true, text: String(r.text || ''), id: id, item: item, merged: merged, readBack: !!r.raw };
  }
  MM.assocAddFromView = assocAddFromView;

  /** 渲染关联页面（box.kind === 'assoc'） */
  function renderAssocPage(box, assoc, anchorNode) {
    const st = getState();
    const selfProject = (st && st.project && st.project.name) || '';
    const members = Array.isArray(assoc.members) ? assoc.members : [];
    const title = assoc.effectiveTitle || assoc.title || ('关联 ' + assoc.id);

    fdQ(box, '.fd-title').textContent = '关联笔记：' + title;

    // 成员数徽标（复用 tags 区）
    const tc = fdQ(box, '.fd-tags');
    tc.innerHTML = '<span class="tag-chip">' + members.length + ' 方关联</span>'
      + '<span class="tag-chip" title="关联 id（CLI 里用它引用）">' + escHtml(assoc.id) + '</span>';

    // 笔记正文（与节点 detail 同约定：HTML）
    const dc = fdQ(box, '.fd-detail-content');
    const note = assoc.note || '';
    /* ⚠️ 与节点 `detail` **同一条消毒**（同一个注入面：`note` 也是 HTML 契约，见
     *   `docs/DATA-FORMAT.md` §2.6）：`MM.Sanitize.inject` 只在**真的动了字节**时才换串
     *   ⇒ 干净笔记的注入字节与加消毒之前逐字节相同 ✓。 */
    const noteBox = document.createElement('div');
    noteBox.className = 'assoc-note';
    /* ⚠️ `assetBase` 与节点 `detail` 同一条口径（`T-096`）：正文里手写的相对 `<img src>`
     *   与图片区走**同一个** `rendererUrlOf`；不传 ⇒ 回落 `../projects/…`。空串照传（由算式回落）。 */
    if (note.trim() && MM.Sanitize) {
      MM.Sanitize.inject(noteBox, note, { project: (st && st.project) || null, assetBase: (st && st.assetBase) || '' });
    } else {
      noteBox.innerHTML = note;
    }
    if (note.trim()) {
      dc.innerHTML = '';
      dc.appendChild(noteBox);
    } else {
      dc.innerHTML = '<span class="placeholder">这篇关联笔记还没有内容。点下方「编辑笔记」写入，'
        + '或用 CLI：<code>assoc-edit ' + escHtml(selfProject) + ' ' + escHtml(assoc.id)
        + ' --note-md "…"</code></span>';
    }

    // 关联没有图片（图片栏已删；容器不再是模板的一部分 ⇒ 空值保护）
    const imgBar = fdQ(box, '.fd-images-content');
    if (imgBar) imgBar.innerHTML = '';

    // 不在此页再列"关联入口"（避免自指）
    fdQ(box, '.fd-assoc').innerHTML = '';

    // 成员列表（这一页涉及哪些节点）
    const rl = fdQ(box, '.fd-related');
    let html = '<div class="bl-title">关联的节点（' + members.length + '）</div>';
    members.forEach((m) => {      const isAnchor = anchorNode && m.project === selfProject && m.id === anchorNode.id;
      const ext = m.project && m.project !== selfProject;
      html += '<div class="bl-item" data-node="' + escHtml(m.id) + '" data-project="' + escHtml(m.project) + '"'
        + ' title="' + (ext ? '在项目 ' + escHtml(m.project) + ' 中打开该节点' : '打开该节点详情') + '">'
        + '<span class="bl-dir">' + (isAnchor ? '◎' : '·') + '</span>'
        + escHtml(labelOf(m))
        + (ext ? ' <span class="bl-caption">[' + escHtml(m.project) + ']</span>' : '')
        + (isAnchor ? ' <span class="bl-caption">— 当前节点</span>' : '')
        + '</div>';
    });
    rl.innerHTML = html;
    /* 锚点区（R7）：这篇笔记**从哪儿点得进来**（`anchors[]`）——
     *   · `members` = 讲哪几件事（≥2）；`anchors` = 入口（≥1）；两者不互相派生；
     *   · **失效锚点也照列**（坏引用态 + `title` 给 `anchorState` 的 hint）：绝不静默隐藏，
     *     否则"正文被改写"会表现成"这篇笔记的锚点凭空消失"。
     *   · 状态**只显示**：判据是 CLI 侧 `relations.anchorState` 算好放进视图的，渲染层不重算。 */
    const ans = Array.isArray(assoc.anchors) ? assoc.anchors : [];
    if (ans.length) {
      let ah = '<div class="bl-title">锚点（从哪儿点得进来 · ' + ans.length + '）</div>';
      ans.forEach((an) => {
        const bad = an.state && an.state !== 'ok';
        ah += '<div class="bl-item' + (bad ? ' is-dangling' : '') + '"'
          + ' title="' + escHtml(bad ? (an.hint || '锚点已失效') : '这条锚点有效') + '">'
          + '<span class="bl-dir">⚓</span>' + escHtml(an.label || '')
          + (bad ? ' <span class="bl-caption">⚠ ' + escHtml(String(an.state)) + '</span>' : '')
          + '</div>';
      });
      html += ah;
      rl.innerHTML = html;
    }
    /* 来源清单（**画布版专用**，卡 tmwbqqsob）：这幅画引用了哪些节点 / 哪些文件路径 ——
     * 数据是 CLI 建这篇笔记时从那个独立画布项目算出来的一次快照（`canvas.sources` + `at`）。
     * 为什么快照：渲染层读不到**别的项目**的盘；快照会过期，所以把时间也列出来。
     * 节点行**复用上面那条唯一跳转**（`data-node` + `data-project` ⇒ followNodeRef）；
     * 文件行走 `MM.openByChain`（与正文里的相对/本机路径**同一个出口**）。 */
    const cv = (assoc.kind === 'canvas' && assoc.canvas) ? assoc.canvas : null;
    if (cv) {
      const srcs = Array.isArray(cv.sources) ? cv.sources : [];
      const nNode = srcs.filter((s) => s.type === 'node').length;
      let sh = '<div class="bl-title assoc-canvas-title">来源清单（画布项目 ' + escHtml(cv.project || '') + ' · '
        + srcs.length + ' 条：节点 ' + nNode + ' / 文件 ' + (srcs.length - nNode) + '）</div>';
      srcs.forEach((s, i) => {
        const isNode = s.type === 'node';
        sh += '<div class="bl-item assoc-source" data-si="' + i + '" data-type="' + escHtml(s.type) + '"'
          + (isNode ? ' data-node="' + escHtml(s.id) + '" data-project="' + escHtml(s.project) + '"' : '')
          + ' title="' + (isNode ? '跳到这个节点' : '打开这个文件') + '">'
          + '<span class="bl-dir">' + (isNode ? '🧩' : '📎') + '</span>'
          + escHtml(s.label || (isNode ? s.id : s.path))
          + ' <span class="bl-caption">' + escHtml(isNode ? (s.project + '/' + s.id) : s.path) + '</span>'
          + '</div>';
      });
      if (cv.at) sh += '<div class="bl-caption assoc-canvas-at">来源快照：' + escHtml(cv.at) + '（画布改过之后重新生成这份笔记的来源）</div>';
      rl.innerHTML += sh;
      rl.querySelectorAll('.assoc-source[data-type="file"]').forEach((row) => {
        row.addEventListener('click', () => {
          const s = srcs[Number(row.getAttribute('data-si'))];
          if (!s) return;
          const raw = String(s.path || '');
          const isAbs = /^[a-zA-Z]:[\\/]/.test(raw) || /^\\\\/.test(raw);
          if (MM.openByChain) { MM.openByChain({ kind: isAbs ? 'localPath' : 'inline', raw: raw }); return; }
          /* 【tmwcxz3n6 · A 类清理】界面**不许出现内部文件名**（老板 2026-11-12 拍板）：
           * 「打开模块没加载」+ 原始路径进控制台；用户只看到一句能懂的话。
           * 这里不纯静默 —— 它是"点了来源行没反应"的路径，纯静默就是静默失效。 */
          try { console.warn('[打开出口] 打开模块没加载（单文件调试？）：' + raw); } catch (e) { /* 忽略 */ }
          setStatus('这个链接打不开：打开功能没就绪（可重开应用再试）', true);
        });
      });
    }

    rl.querySelectorAll('.bl-item[data-node]').forEach((item) => {
      item.addEventListener('click', () => {
        const p = item.dataset.project;
        const nid = item.dataset.node;
        /* ⚠️ 这一跳**只有一个实现**：`MM.followNodeRef`（`renderer/app-actions.js`）——
         *   同项目 ⇒ 选中 + 展开祖先链 + **把目标带进视野**（视野外时点一下才有反应），**不切项目**；
         *   跨项目 ⇒ 既有 `switchProject`。
         *   这里原先手抄了一份"同项目就 selectNode"、**没有**滚到目标 ⇒ 目标在视野外时点了就像没反应；
         *   同一段还在 `app-media.js` 抄了一份（三份各漂一格）⇒ `R7-0` 收成一处 ✓ */
        if (MM.followNodeRef) { MM.followNodeRef(p, nid); return; }
        // 兜底：只有渲染层没加载 app-actions.js 时才可能走到这里（正常绝不发生）
        setStatus('界面没有 followNodeRef，跳不过去：' + nid, true);
      });
    });
    // 操作区：编辑笔记（写操作走 CLI，见 app-assoc 的 saveAssocNote）
    const fc = fdQ(box, '.fd-files-content');
    fc.innerHTML = '<div class="assoc-actions">'
      + '<button class="assoc-edit-btn">编辑笔记</button>'
      + '<span class="fd-hint">写操作经 CLI（校验闸门 + 原子写）；保存后本页与磁盘一致。</span>'
      + '</div>';
    const btn = fc.querySelector('.assoc-edit-btn');
    if (btn) btn.addEventListener('click', () => openAssocEditor(assoc, box));

    positionFdBox(box);
  }

  /** 在「相关知识点」区渲染关联入口（这是进入二级页面的**唯一**入口）
   *  ＋「展示关联节点」按钮（功能 2）：**恒常渲染** —— 一个节点可能没有关联笔记但**有链接**
   *  （那种情况一样能展示关联节点），所以按钮不能挂在"有关联笔记"这个条件里 ✗
   *  （契约：`.assoc-entry` 的条数语义**不变**，冒烟断言数的是它 ✓ 按钮是另一个类名） */
  /** 圆形「关联节点」按钮：**每次详情渲染都刷新一遍** ✓（用户 2026-10-08 第二批：
   *  「出现一次就消失了」「应该固定每次和节点详情一起刷新并绑定在节点详情框左边」「没有关联节点的也要有」）。
   *  与关联数据**无关** ⇒ 不放在 assoc 查询回调里（那正是「消失」与「无关联就没有」的真因 ✗）。 */
  function refreshRelShowBtn(boxEl, node) {
    if (!boxEl) return null;
    // ⚠️ 圆钮**不是**框的子元素：框是 overflow:hidden，而圆钮必须落在框外左侧 ⇒ 放框里会被**裁掉**
    //    （实测：getBoundingClientRect 报"在框外可见"、断言全绿，可 elementFromPoint 点不到、
    //     真帧里 0 像素。见 .review/20261009-圆钮工具栏绑定/probe-clip.js 与 shots/）。
    //    它挂在**与框同级**的卫星浮层里，用 data-fd-box 与框一一对应 ⇒ 框一消失就由
    //    MM.dropFdSatellites 收掉（同生命周期 ✓），位置由 MM.layoutRelShowBtn 从框的 frame 算出 ✓。
    const layer = MM.fdSatLayer ? MM.fdSatLayer() : null;
    if (!layer) return null;
    const boxId = (boxEl.dataset && boxEl.dataset.boxId) || '';
    let btn = boxId ? layer.querySelector('.rel-show-btn[data-fd-box="' + boxId + '"]') : null;
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rel-show-btn rel-show-btn-round';
      if (boxId) btn.setAttribute('data-fd-box', boxId);
      layer.appendChild(btn);
    }
    btn.setAttribute('data-rel-node', node && node.id ? node.id : '');
    btn.innerHTML = '<span class="rsb-icon">🔗</span>';
    btn.title = '关联节点：在导图上高亮它的关联节点、缩放至刚好框住并画出关系虚线；再点一次或 Esc 退出';
    btn.setAttribute('aria-label', '关联节点（高亮展示）');
    btn.classList.toggle('is-on', !!(MM.isRelatedActive && MM.isRelatedActive()));
    // ⚠️ 点击处理**必须在这里绑**（跟着圆钮一起 ✓）：旧版绑在 renderAssocEntries 里，
    //    那要等 assoc IPC 回来（几百 ms ✗）⇒ 打开节点后立刻点圆钮 = 什么都没发生 ✓（探针实测 ✗）
    if (!btn.__relBound) {
      btn.__relBound = true;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const id2 = btn.getAttribute('data-rel-node');
        // 再点一次 = 退出（按钮就是开关；Esc 也退 ✓）
        if (MM.isRelatedActive && MM.isRelatedActive()) {
          MM.clearRelated();
          MM.setStatus('已退出关联节点展示');
        } else if (id2) {
          MM.showRelated(id2);
        }
        /* 【tmwkt9bzm-4】状态灯要在**进入动作真的完成之后**再刷：`showRelated` 是异步的，
         * 点完当下读 isRelatedActive() 还是 false ⇒ 圆钮不亮（用户以为没进去/没退出来）。 */
        const paint = () => {
          const on = !!(MM.isRelatedActive && MM.isRelatedActive());
          (MM.fdSatLayer ? MM.fdSatLayer() : document).querySelectorAll('.rel-show-btn')
            .forEach((b) => { b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
        };
        paint();
        setTimeout(paint, 120);
        setTimeout(paint, 600);
      });
    }
    // 位置**不再"新建时定一次"**（那正是"浮动/滞后"的来源 ✗）：每次 MM.syncFdSatellites 都按框的
    // 当前几何重算一次，与框同一批事件 ⇒ 开框、切节点、拖动、缩放、上锁全都跟上 ✓
    if (MM.syncFdSatellites) MM.syncFdSatellites();
    return btn;
  }

  /** 取某个框的那颗圆钮（圆钮在卫星浮层里，不在框里 ⇒ 选择器必须经它；冒烟与内部都走这里） */
  function fdRelShowBtnOf(boxEl) {
    const layer = MM.fdSatLayer ? MM.fdSatLayer() : null;
    const boxId = boxEl && boxEl.dataset ? boxEl.dataset.boxId : '';
    if (!layer || !boxId) return null;
    return layer.querySelector('.rel-show-btn[data-fd-box="' + boxId + '"]');
  }
  MM.fdRelShowBtnOf = fdRelShowBtnOf;

  /** **反向**查：这颗圆钮属于哪个框。
   *  为什么必须有它：圆钮搬出框之后 `btn.closest('.float-detail')` **永远是 null** ⇒
   *  "圆钮在框外、不遮框"这类断言会**静默判错**（实测：25-域的 ① 因此假红）。
   *  它与 fdRelShowBtnOf 是一对（同一份「框 ↔ 圆钮」映射，只是方向相反）✓ */
  function fdBoxOfSatellite(btn) {
    const boxId = btn && btn.dataset ? btn.dataset.fdBox : '';
    if (!boxId) return null;
    const boxes = document.querySelectorAll('.float-detail');
    for (let i = 0; i < boxes.length; i++) {
      if (boxes[i].dataset && boxes[i].dataset.boxId === boxId) return boxes[i];
    }
    return null;
  }
  MM.fdBoxOfSatellite = fdBoxOfSatellite;

  /** **圆钮落位的唯一实现**（只由 MM.syncFdSatellites 调用；别在别处再算一遍 ✗）。
   *  全部由**框的几何**推导（frame 见 app-detail.js 的 fdBoxFrame，坐标系 = 卫星浮层 = 面板）：
   *    · 默认贴框**左缘外侧**（用户："浮在节点详情左边"✓）—— x − 54·s；
   *    · 面板左缘空间不够 ⇒ **镜像到右缘外侧** x + w + 54·s；
   *    · 两侧都挤（框本身贴着面板边）⇒ 夹到框内左缘 x + 4·s —— 宁可轻微压住框边，
   *      也不能跑出可视区被面板裁掉（"看不见 = 没有" ✓）；
   *    · 尺寸随框同比例缩放（transform: scale(s)，与 .float-detail 同一机制）；
   *    · plan.round === false ⇒ 收起，不留残影 ✓。
   *  返回档位 'left'|'right'|'clamp'|'off'，同时写进 data-place（断言与排查都读它 ✓ 不静默）。 */
  function layoutRelShowBtn(layer, frames, view) {
    const out = [];
    (frames || []).forEach((f) => {
      const boxId = f.box && f.box.el && f.box.el.dataset ? f.box.el.dataset.boxId : '';
      const btn = boxId ? layer.querySelector('.rel-show-btn[data-fd-box="' + boxId + '"]') : null;
      if (!btn) return;
      if (!f.plan.round || !f.frame) {
        btn.style.display = 'none';
        btn.setAttribute('data-place', 'off');
        const secOff = secondaryBtnOf(layer, boxId);
        secOff.style.display = 'none';
        secOff.setAttribute('data-place', 'off');
        out.push('off');
        return;
      }
      const fr = f.frame;
      const s = fr.s || 1;
      const viewW = (view ? view.w : 0) || 0;
      const bw = 44 * s;                     // 圆钮的显示宽度（CSS 44px + transform: scale(s)）
      const roomLeft = fr.x;
      const roomRight = viewW - (fr.x + fr.w);
      const need = 60 * s;                   // 44·s 的钮 + 余量（旧版是固定 60；随框缩放后按比例取更合理 ✓）
      let mode = 'left';
      let left = fr.x - 54 * s;
      if (roomLeft < need) { mode = 'right'; left = fr.x + fr.w + 54 * s; }
      if (roomLeft < need && roomRight < need) {
        // 两侧都挤（框本身贴着面板边，甚至**比面板还宽**）⇒ 贴框内左缘，但**必须夹进面板**：
        // 框自己可以在视野外（follow 语义允许），圆钮不行 —— 跑出面板就被 overflow 裁掉 = 看不见 ✗
        mode = 'clamp';
        left = Math.max(4, Math.min(fr.x + 4 * s, viewW - bw - 4));
      }
      btn.style.display = 'flex';
      // ⚠️ 尺寸**只缩一次**：CSS 里是 44×44，这里用 transform: scale(s) 放大到 44·s
      //    （与 .float-detail 同一机制）。**绝不能同时**把 width 写成 44*s —— 那会变成 s² 倍的尺寸 ✗
      btn.style.transform = s === 1 ? '' : 'scale(' + s + ')';
      btn.style.left = Math.round(left) + 'px';
      btn.style.top = Math.round(Math.max(4, Math.min(fr.y + 14 * s, (view ? view.h : 0) - bw - 4))) + 'px';
      btn.style.width = '44px';
      btn.style.height = '44px';
      btn.classList.toggle('is-right', mode === 'right');
      btn.setAttribute('data-place', mode);
      /* 【tmwbiwry5】二级关联入口跟圆钮**同列、正下方**（右镜像时自动跟着；下方放不下就翻上方）。 */
      const sec = secondaryBtnOf(layer, boxId);
      const roundTop = Math.round(Math.max(4, Math.min(fr.y + 14 * s, (view ? view.h : 0) - bw - 4)));
      /* 【tmwc90rhv】与圆钮**同尺寸圆形**、**正下方 7px**、水平中心对齐（圆钮与它都 44·s 宽 ⇒ left 相同即中心对齐） */
      const secH = 44 * s;
      const gap = 7 * s;
      let secTop = roundTop + 44 * s + gap;
      const viewH = (view ? view.h : 0) || 0;
      if (viewH && secTop + secH > viewH - 4) secTop = Math.max(4, roundTop - gap - secH);   // 下方放不下 ⇒ 翻上方
      sec.style.display = 'flex';
      sec.style.transform = s === 1 ? '' : 'scale(' + s + ')';
      sec.style.left = Math.round(left) + 'px';
      sec.style.width = '44px';
      sec.style.height = '44px';
      sec.style.top = Math.round(secTop) + 'px';
      sec.setAttribute('data-place', mode);
      sec.classList.toggle('is-right', mode === 'right');
      out.push(mode);
    });
    return out;
  }
  /* 【tmwbiwry5】二级关联入口 = 圆钮**正下方**那颗（老板纠正：不是工具栏那个）。
   *  · 同列：left 完全跟圆钮一致（圆钮镜像到右侧时它跟着走 ✓）；
   *  · 正下方：top = 圆钮 top + 圆钮高（44·s）+ 间距 8·s；下方没地方就翻到圆钮**上方**（不放出去）；
   *  · 圆钮收起（data-place=off）⇒ 它一起隐藏；
   *  · 生命周期与圆钮同一层：挂在卫星浮层里、带 data-fd-box，框一关就被 dropFdSatellites 收掉。 */
  function secondaryBtnOf(layer, boxId) {
    let b = boxId ? layer.querySelector('.rel-secondary-btn[data-fd-box="' + boxId + '"]') : null;
    if (!b) {
      b = document.createElement('button');
      b.type = 'button';
      b.className = 'rel-secondary-btn rel-secondary-round';
      /* 【tmwc90rhv】样式**内联**写死：style.css 靠后的规则在这台机器上实测不进样式表
       * （同 app.js 里"本工程 style.css 尾部追加的规则实测不进样式表"那条教训）⇒
       * 圆钮这一层的外观（圆形/44×44/dashed accent/surface 底）必须自己带，不能指望外部 CSS。 */
      b.style.cssText = 'position:absolute;display:none;align-items:center;justify-content:center;'
        + 'width:44px;height:44px;padding:0;margin:0;border-radius:50%;'
        + 'border:1px dashed var(--accent-border,#9bb4ff);background:var(--surface,#fff);'
        + 'color:var(--accent,#2f6fed);box-shadow:0 2px 10px var(--accent2-a18,rgba(47,111,237,.18));'
        + 'transform-origin:top left;cursor:pointer;z-index:60;';
      if (boxId) b.setAttribute('data-fd-box', boxId);
      /* 【tmwc90rhv】自绘 SVG（**不用 emoji**）：外虚线环（"候选/未确认"）+ 体内两个层级小方框（"两级"）。
       * 与圆钮同一套：44×44、圆形、dashed accent 边、surface 底 —— 只是图案不同。 */
      b.innerHTML = '<svg class="rsb-svg" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">'
        + '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-dasharray="3 2.4"/>'
        + '<rect x="7" y="6.5" width="10" height="4.4" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.2"/>'
        + '<rect x="7" y="13.1" width="10" height="4.4" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.2"/>'
        + '</svg>';
      b.title = '二级关联：自动关联候选（虚线，可调阈值）—— 只在关联视图里出现';
      b.addEventListener('click', (e) => {
        e.preventDefault();
        if (window.MM && MM.secondaryView && MM.secondaryView.setTier) {
          const on = document.body.classList.contains('mm-secondary-mode');
          MM.secondaryView.setTier(on ? 'assoc' : 'secondary');
        }
      });
      layer.appendChild(b);
    }
    return b;
  }

  MM.layoutRelShowBtn = layoutRelShowBtn;

  /** 框没了 ⇒ 属于它的圆钮立刻收干净（由 app-detail.js 的 closeFdBox 调；同生命周期 ✓） */
  function dropFdSatellites(boxId) {
    const layer = MM.fdSatLayer ? MM.fdSatLayer() : null;
    if (!layer || !boxId) return 0;
    let n = 0;
    Array.prototype.slice.call(layer.querySelectorAll('[data-fd-box="' + boxId + '"]'))
      .forEach((el) => { el.remove(); n++; });
    return n;
  }
  MM.dropFdSatellites = dropFdSatellites;
  MM.refreshRelShowBtn = refreshRelShowBtn;

  function renderAssocEntries(el, res, node) {
    const items = (res && res.items) || [];
    // ⑦「展示关联节点」按钮：用户反馈"应该再明显再大一点，让它**独立出现在节点详情框的左侧**"✓
    // 位置（贴左缘外侧 / 左边没空间时镜像到右缘外侧）由 MM.placeRelShowBtn 用**实测矩形**决定 ✓：
    // 绝不放进框内（会遮住详情内容 ✗ 用户 2026-10-08 第二批明确）。
    // 圆钮由 refreshRelShowBtn() 负责（每次详情渲染都调 ✓，且与关联数据无关 ✓）；这里只管关联笔记列表 ✓
    let html = '';
    if (items.length) {
      html += '<div class="bl-title">关联笔记（' + items.length + '）</div>';
      items.forEach((a, i) => {
        const title = a.effectiveTitle || a.title || a.id;
        /* 画布版（卡 tmwbqqsob）：**同一个列表**里出现，但换色 + 换图标 —— 老板要的是
         * "一眼能分开"，不是第二个列表。`data-kind` 让判据能机械量到（不靠看图）。 */
        const isCanvas = a.kind === 'canvas';
        html += '<div class="assoc-entry' + (isCanvas ? ' is-canvas' : '') + '" data-i="' + i + '"'
          + ' data-kind="' + (isCanvas ? 'canvas' : 'note') + '"'
          + ' title="' + (isCanvas ? '打开画布版（小窗画布）' : '打开这篇关联笔记（介绍这些节点之间的关系）') + '">'
          + '<span class="ae-icon">' + (isCanvas ? '🖼' : '📝') + '</span>'
          + '<span class="ae-title">' + escHtml(title) + '</span>'
          + '<span class="bl-caption">' + (a.members || []).length + ' 方'
          + (isCanvas ? ' · 画布' : (a.hasNote ? '' : ' · 尚未写')) + '</span>'
          + '</div>';
      });
    }
    el.innerHTML = html;
    el.querySelectorAll('.assoc-entry').forEach((row) => {
      row.addEventListener('click', (e) => {
        e.preventDefault();
        const a = items[Number(row.getAttribute('data-i'))];
        if (!a) return;
        /* 画布版 ⇒ 打开**小窗画布**（不是浮层里的一段文字，也不是普通笔记页）。
         * 宿主由 `tmwbqqng5` 提供（`MM.openCanvasProject(项目名)`）；宿主没就绪时
         * `openCanvasAssoc` 会**如实说**并退到笔记页（来源清单仍可点），不假装打开了画布。 */
        if (a.kind === 'canvas') { openCanvasAssoc(a, node); return; }
        MM.showAssocPage(a, node);
      });
    });
    // （点击处理与位置都在 refreshRelShowBtn / layoutRelShowBtn 里：跟着圆钮走 ⇒ 不必等 assoc 数据 ✓）
  }

  /* ================= 编辑笔记 =================
   * 复用编辑对话框的交互习惯（标题 + 正文 + 取消/保存），但写入走 CLI：
   * 渲染层不直接改盘，也不自己拼 HTML —— Markdown→HTML 的转换在 CLI 侧（--note-md）。
   */
  let editing = null;   // { assoc, box }

  function openAssocEditor(assoc, box) {
    editing = { assoc: assoc, box: box };
    const dlg = document.getElementById('assoc-dialog');
    if (!dlg) return;
    document.getElementById('assoc-title').value = assoc.title || '';
    document.getElementById('assoc-note').value = noteToEditable(assoc.note || '');
    dlg.style.display = 'flex';
    const t = document.getElementById('assoc-title');
    if (t) t.focus();
  }

  function closeAssocEditor() {
    editing = null;
    const dlg = document.getElementById('assoc-dialog');
    if (dlg) dlg.style.display = 'none';
  }

  /** 把已存的 HTML 笔记转成可编辑文本。
   *  存储是 HTML，但人写的时候更想要纯文本/Markdown —— 用 HTML→Markdown 还原
   *  （src/convert.js 已在页面加载，与导出 md 用的是同一个转换，行为一致）。 */
  function noteToEditable(html) {
    if (!html) return '';
    try {
      if (window.MMConvert && window.MMConvert.htmlToMarkdown) {
        return window.MMConvert.htmlToMarkdown(html) || '';
      }
    } catch (e) { /* 转换失败就退化为原样给用户看 */ }
    return String(html);
  }

  /** 保存：经 IPC → CLI `assoc-edit`（校验闸门 + 原子写），成功后同步内存并重绘本页 */
  async function saveAssocEditor() {
    if (!editing) return;
    const st = getState();
    if (!st || !st.project) {
      /* 【C 类改禁用】没有项目时保存按钮直接灰掉并给原因。 */
      var __sb = document.getElementById('assoc-ok');
      if (__sb) { __sb.disabled = true; __sb.title = '先打开一个项目'; }
      return;
    }
    const title = document.getElementById('assoc-title').value.trim();
    const noteMd = document.getElementById('assoc-note').value;
    const id = editing.assoc.id;
    const box = editing.box;
    try {
      const r = await window.desktop.app.assocEdit(st.project.name, id, title, noteMd);
      if (!r || !r.ok) { setStatus('保存关联笔记失败：' + ((r && r.text) || '未知错误'), true); return; }
      // **同步内存**（与"补链接"同一原则）：磁盘已由 CLI 写好，内存必须跟上，
      // 否则之后任何一次界面保存都会把刚写的笔记覆盖掉。
      // 用 CLI 回读的那份为准（它带 HTML 形式与解析后的成员标题），避免自己拼。
      const fresh = r.assoc;
      if (fresh) syncAssocRaw([fresh]);
      closeAssocEditor();
      setStatus('关联笔记已保存');
      // 重绘本页（用回读到的数据）
      if (box && box.el && box.el.parentElement) {
        const cur = fresh || (st.assoc || []).find((a) => a && a.id === id) || editing.assoc;
        box.assoc = cur;
        renderAssocPage(box, cur, box.node);
      }
      // 刷新锚定节点详情里的入口（可能从"尚未写"变成已写）
      if (box && box.node && MM.refreshNodeDetailBox) MM.refreshNodeDetailBox(box.node.id);
    } catch (err) {
      setStatus('保存关联笔记失败：' + ((err && err.message) || err), true);
    }
  }

  /** 绑定编辑对话框（只绑一次） */
  let bound = false;
  function bindAssocDialog() {
    const dlg = document.getElementById('assoc-dialog');
    if (!dlg || bound) return;
    bound = true;
    const ok = document.getElementById('assoc-ok');
    const cancel = document.getElementById('assoc-cancel');
    if (ok) ok.addEventListener('click', () => { saveAssocEditor(); });
    if (cancel) cancel.addEventListener('click', closeAssocEditor);
    dlg.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); closeAssocEditor(); }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveAssocEditor(); }
    });
  }

  /**
   * 打开**画布版关联笔记**（卡 tmwbqqsob）：点开要进的是**小窗画布**，不是浮层里的一段文字。
   *
   * 宿主契约（与 `tmwbqqng5` 配套）：`MM.openCanvasProject(项目名)` —— 它在主画布页里
   * 用一个独立窗口/面板承载那个**真实的画布项目**。判据只看返回值：`false`/抛错 = 没开成。
   * 宿主没就绪时**如实说**（不假装打开了画布），并退到这篇笔记页 —— 来源清单在那里仍可点，
   * 至少不会让人对着一个"点了没反应"的入口。
   */
  function openCanvasAssoc(a, anchorNode) {
    const proj = (a && a.canvas && a.canvas.project) || '';
    if (!proj) { /* 已删红字（tmwcwt6vv）：内部契约问题不该给用户看 */ return false; }
    if (typeof MM.openCanvasProject === 'function') {
      let ok = false;
      try { ok = MM.openCanvasProject(proj) !== false; }
      catch (e) { setStatus('打开小窗画布失败：' + ((e && e.message) || e), true); ok = false; }
      if (ok) return true;
    }
    setStatus('小窗宿主未就绪；先打开这篇笔记页：' + proj, true);
    MM.showAssocPage(a, anchorNode);
    return false;
  }

  MM.renderAssocPage = renderAssocPage;
  MM.renderAssocEntries = renderAssocEntries;
  MM.openCanvasAssoc = openCanvasAssoc;
  MM.openAssocEditor = openAssocEditor;
  MM.closeAssocEditor = closeAssocEditor;
  MM.saveAssocEditor = saveAssocEditor;
  MM.bindAssocDialog = bindAssocDialog;
})();
