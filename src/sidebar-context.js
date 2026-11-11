/* ============================================================
 * src/sidebar-context.js — ⑨ 把"选中了哪些节点"编成**投喂单位**（每个节点一行 `项目/标题`）
 * ------------------------------------------------------------
 * 为什么单独一个 src 模块（而不是写在 renderer/app-ask.js 里 ✗）：
 *   · renderer/*.js 是 IIFE，**在 node 里没法 require** ⇒ 那段文本拼装逻辑**无法单测** ✗；
 *   · 放 src/ 就同时被"渲染层（script 标签）"和"node 单测"拿到 ⇒ **一份实现、两处用** ✓。
 * 纯函数：不碰 DOM、不读全局 ⇒ 输入输出都能钉死 ✓。
 * ⚠️ 这里的文本**只送给侧栏输入框**，不代替用户发送 ✓（见 renderer 侧调用点）。
 *
 * ── 2026-10-39 改口径（用户原话，逐字）─────────────────────────────────────────
 *   「拖过去两个节点直接弹这么多。不可以直接在对话栏里显示两个"节点链接"吗？
 *     就好像 cursor 里面把文件拖进对话里一样」
 * ⇒ 旧实现（抬头句 + 编号 + 路径 + 标签 + 正文各 600 字 + 结尾模板句）**整段作废**。
 *   现在**每个节点只产出一样东西**：一行 —— 无抬头、无编号、无正文、无结尾句。
 *
 * ── 2026-10-40 改口径：**`@` 是那个输入框自己的触发符，所以文案里一个 `@` 都不留** ──────
 *   真机现象（用户截图，逐字）：拖 2 个节点进内置 DSH 的对话栏，框里变成
 *     `@book-80211-guide/@book-80211-guide/ 全书概览与使用说明`
 *     `@book-80211-guide/ 第一章 无线网络导论 @book-80211-guide/全书概览与使用说明`
 *     `@book-80211-guide/ 第一章 无线网络导论全书概览与使用说明 @book-80211-guide/第一章 无线网络导论`
 *   —— 前缀重复、两标题粘成一行、整段叠三遍。
 *   而**文案本身是对的**（`node -e` 直调本函数 ⇒ 56 字 / 2 行，逐字正确）
 *   ⇒ 问题不在拼装，在于**那段文本的形状**：`@名字/` 正好是 composer 的引用触发形状。
 *
 *   ★ 这条不是猜的，`vendor/dsh` **只读**源码里能读到判据
 *     （`vendor/dsh/app/node_modules/@deepseek-ai/dsh-client-ui-conversation/lib/client.js`，
 *      包版本 0.1.7-rc.2；行号是一次性取证，别当长期契约）：
 *       · 第 12632 行 `const TEXT_REF_RE = /(^|\s)([/@])([\w-]+)/g;`
 *       · 第 12633 行 `const FOLDER_REF_RE = /(^|\s)(@(?:"[^"\n]*\/|[^\s"]+\/))/g;`
 *       · 第 12749 `registerTextRefDecoration(...)` 把命中的区间替换成 `TextRefNode`
 *         （第 12688 行；`isTextEntity()===true` ⇒ 原子、不与相邻文本合并的**实体节点**）。
 *     ⇒ `@book-80211-guide/` 在"行首或空白之后"**正好命中 FOLDER_REF_RE**
 *       ⇒ composer 会把它当引用实体去改造（视觉上描边/成块），而我们在框外**读不回**那层改造。
 *     ⇒ 去掉 `@` 之后：`book-80211-guide/全书概览与使用说明` 里那个 `/` **前面是字母不是空白/行首**
 *       ⇒ `TEXT_REF_RE` 不命中；没有 `@` ⇒ `FOLDER_REF_RE` 也不命中
 *       ⇒ **文案对 composer 变成纯正文，一个字都不会被改写** ✓（这才是本批真正的修法）
 *   ⚠️ 反向约束（**护栏**）：`/` 也是触发符（占位文字：「/ 调用指令」）⇒
 *      **行首也不许是 `/`**，`@` 更是一个都不许有。单测里那条"逐行不含 @、不以 / 开头"就是护栏，
 *      谁把 `@` 加回来它就立刻红 ✓。
 *
 * ── ⚠️ 这**不是** chip（别把短文字写成 chip 已实现）──────────────────────────────
 *   DSH 的 `@` 引用是 Lexical 的 `ReferenceChipNode`（原子 decorator），只能由
 *   **已注册的 `inputTriggers` source** 经 `slash/input-insert-reference` 事件插入；
 *   页面侧（`executeJavaScript`）拿不到 cordis 根 ctx，本仓也没有给内置实例投客户端插件。
 *   ⇒ 这里产出的是**纯文本**：目标框不会给它描边、不会给它删除按钮、提交时也不会被
 *     `serializeReference` 处理。详见 `.review/20261040-@触发与换行/` 与 CHANGELOG。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMSidebarContext = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** 单行引用的字符上限（标题极端长时截断；**引用必须是一行** —— 换行会把一个单位劈成两个） */
  const REF_MAX = 200;

  /** composer 的触发符：`@`（引用）与 `/`（指令）。两者都是"行首或空白之后"才触发
   *  （见文件头引的 TEXT_REF_RE / FOLDER_REF_RE）⇒ 拼装时**行首一律不许出现**，`@` 干脆一个不留。 */
  const TRIGGER_CHARS = '@/';

  /** 把标题压成"一行"：连续空白（含换行/制表）折成单个空格；空标题给占位词。
   *  `@` 一律删掉（它是触发符，不是内容）—— 删完是空的就走占位词 ✓ */
  function oneLine(topic) {
    const t = String(topic == null ? '' : topic)
      .replace(/\s+/g, ' ')
      .replace(/@/g, '')
      .trim();
    return t || '(无标题)';
  }

  /** 一行"投喂单位"是否安全：**不含 `@`** 且 **不以 `/` 或 `@` 开头**。
   *  为什么把它导出来：单测要用它做**判别力证明**（"把 `@` 加回去 ⇒ 这个判据必须红"），
   *  而不是在断言里手抄一遍判定规则（手抄＝第二份副本，规则一改就漂 ✗）。 */
  function isSafeUnit(line) {
    const t = String(line == null ? '' : line);
    if (t.indexOf('@') >= 0) return false;                       // @ 一个都不许有
    return TRIGGER_CHARS.indexOf(t.charAt(0)) < 0;               // 行首不许是触发符
  }

  /**
   * @param {string} projectName 项目名（进 `<项目>/` 那一段；缺省 ⇒ 只输出 `<标题>`）
   * @param {Array<{topic?:string}>} nodes 选中的节点（其余字段一律**不再**进文本）
   * @returns {string} 每个节点一行 `<项目>/<标题>`；没有节点 ⇒ 空串（**由调用方报"没有内容"**）
   */
  function buildSidebarText(projectName, nodes) {
    const list = Array.isArray(nodes) ? nodes.filter(Boolean) : [];
    if (!list.length) return '';          // 空 ⇒ 空串：`prefillComposer` 自己会报"没有要送过去的内容"
    const proj = String(projectName == null ? '' : projectName).replace(/@/g, '').trim();
    const head = proj ? (proj + '/') : '';
    return list.map((n) => {
      let line = head + oneLine(n && n.topic);
      /* 行首护栏：项目名为空且标题以 `/`（或上面漏网的 `@`）开头时，第一步就不让它站在触发位上 */
      if (!isSafeUnit(line)) line = line.replace(/^[@/]+/, '');
      if (!line) line = '(无标题)';
      /* 截断**只截标题段**：`<项目>/` 一定留着（否则那一行就不再像一个引用单位了） */
      if (line.length <= REF_MAX) return line;
      return line.slice(0, REF_MAX - 1) + '…';
    }).join('\n');
  }

  /**
   * **关联笔记**（`assoc`）也走同一条投喂口径：一行一个单位 `项目/标题（关联笔记）`。
   * 为什么单独一个函数而不是复用 `buildSidebarText`：节点与关联笔记的**单位含义**不同
   *   （一个是"节点"，一个是"多方的关联实体"）—— 同一个函数里塞两种语义，下一次改其中一种
   *   就会连累另一种（本工程反复治的"一件事两处表达"）。
   * 护栏与节点那一路**逐条相同**（不吃 `@`、行首不吃触发符、单行、截断）：复用 `oneLine` +
   *   `isSafeUnit`，不另写一份。
   * @param {string} projectName 项目名（进 `<项目>/` 那一段；缺省 ⇒ 只输出标题段）
   * @param {{id?:string,title?:string,effectiveTitle?:string,members?:Array}} assoc 关联笔记
   * @returns {string} 一行；没有可读标题也没有 id ⇒ 空串（由调用方报"没有内容"）
   */
  function buildAssocSidebarText(projectName, assoc) {
    const a = assoc && typeof assoc === 'object' ? assoc : null;
    if (!a) return '';
    /* `oneLine('')` 会给占位词「(无标题)」⇒ 这里必须**先判空**再走它，否则"只有 id"的关联笔记
     * 会被写成「(无标题)（关联笔记）」、把 id 兜底那条路彻底遮掉（单测② 就是这条的判据）。 */
    const rawTitle = String(a.effectiveTitle || a.title || '').trim();
    const title = rawTitle ? oneLine(rawTitle) : '';
    const id = String(a.id == null ? '' : a.id).replace(/@/g, '').trim();
    if (!title && !id) return '';
    const proj = String(projectName == null ? '' : projectName).replace(/@/g, '').trim();
    let line = (proj ? (proj + '/') : '') + (title || id) + '（关联笔记）';
    if (!isSafeUnit(line)) line = line.replace(/^[@/]+/, '');
    if (!line) line = '(无标题)';
    if (line.length <= REF_MAX) return line;
    return line.slice(0, REF_MAX - 1) + '…';
  }

  /* ---------------- 画布项目的**摘要档**（卡 tmwbpw2eq；那个按钮已于 2026-11-11 撤销） ----------------
   * ⚠️"把摘要送进侧栏"的按钮**已按老板要求撤掉**：它的渲染层文件整份删除（`renderer/` 下那个
   *   小窗专用脚本，文件名见 git 历史）+ `index.html` 的 `<script>` 一起删。**这个纯函数保留** ——
   *   它现在只被 `buildDraftSidebarText` 用（草稿树那条链），删掉会把草稿窗的摘要一起弄没。
   * 【2026-11-11 口径·第二版】小窗 = `projects/` 下一个真实画布项目（`?mini=1&project=<name>`，
   *   宿主由 `tmwbqqng5` 做）。**整份项目不能把每个节点的正文都塞进对话** ⇒ 这里只产**摘要**：
   *     · 抬头：项目名 · 来源 + 总节点数 + 层数；
   *     · 层级分布：每层各几个节点（`L0 1 · L1 5 · L2 19`）；
   *     · 顶层主题清单：一行一个顶层主题（带子节点数）；
   *     · 来源清单：项目若带 `sources`，列出来（最多 8 条）；
   *   上限：**40 个节点 / 3000 字**，超了写「已截断 N 个」，不悄悄丢。
   *   复用同一套裁剪：标题走 `oneLine`（折一行、去 `@`），行首只可能是空白或 `-`（不站触发位）。
   *   ⚠️ 通道**不在本文件**：接窗口时直接调 `MM.sendNodesToSidebar(ids)`（既有那条），本文件只拼文本。 */
  const CANVAS_MAX_NODES = 40;    // 摘要里最多列多少个节点（顶层主题 + 计入上限）
  const CANVAS_MAX_CHARS = 3000;  // 整段文本的字数上限（超了按行截断）
  const CANVAS_MAX_SOURCES = 8;   // 来源清单最多列几条

  /**
   * @param {{name?:string, source?:string, sources?:Array<string>}|string} project 画布项目
   * @param {object|Array} tree 项目树（`{topic, children}` / `{data:{topic,children}}` / 数组）
   * @returns {{text:string, nodes:number, total:number, depth:number, truncated:boolean, dropped:number,
   *            topics:number, sources:number, chars:number}}
   */
  function buildCanvasProjectSidebarText(project, tree) {
    const p = (project && typeof project === 'object') ? project : { name: project };
    const projName = String(p && p.name != null ? p.name : '').replace(/@/g, '').trim();
    const source = String(p && p.source != null ? p.source : '').replace(/@/g, '').trim();
    const sources = (Array.isArray(p && p.sources) ? p.sources : [])
      .map((s) => String(s == null ? '' : s).replace(/@/g, '').trim()).filter(Boolean);
    const rootNode = (tree && !Array.isArray(tree) && tree.data && typeof tree.data === 'object')
      ? tree.data : tree;                                  // 宽容：吃 {data:{...}} 也吃裸树
    const isArr = Array.isArray(rootNode);
    const roots = isArr ? rootNode.filter(Boolean) : (rootNode && typeof rootNode === 'object' ? [rootNode] : []);
    const empty = { text: '', nodes: 0, total: 0, depth: 0, truncated: false, dropped: 0, topics: 0, sources: 0, chars: 0 };
    if (!roots.length) return empty;

    /* 统计：总节点数 / 最大深度 / 每层节点数 */
    let total = 0, maxDepth = 0;
    const perDepth = {};
    const count = function (n, depth) {
      if (!n || typeof n !== 'object') return;
      total++;
      if (depth > maxDepth) maxDepth = depth;
      perDepth[depth] = (perDepth[depth] || 0) + 1;
      (Array.isArray(n.children) ? n.children : []).forEach((k) => count(k, depth + 1));
    };
    if (isArr) roots.forEach((r) => count(r, 0));
    else count(roots[0], 0);

    /* 空壳：一个根、没标题、没孩子 ⇒ "没有可送的内容"（调用方据此响亮报错） */
    if (!isArr && total === 1) {
      const only = roots[0];
      const hasTitle = String((only && only.topic) || '').replace(/@/g, '').trim() !== '';
      const hasKids = Array.isArray(only.children) && only.children.length > 0;
      if (!hasTitle && !hasKids) return empty;
    }

    /* 顶层主题清单（摘要的主体）：一行一个顶层主题 + 它的子节点数 */
    const topTopics = (isArr ? roots : (roots[0].children || [])).filter((x) => x && typeof x === 'object');
    const rootLine = (!isArr && roots[0] && String(roots[0].topic || '').replace(/@/g, '').trim())
      ? oneLine(roots[0].topic) : '';
    const lines = [];
    let listed = 0, dropped = 0;
    topTopics.forEach((t) => {
      if (listed >= CANVAS_MAX_NODES) { dropped++; return; }
      const kids = Array.isArray(t.children) ? t.children.length : 0;
      lines.push('- ' + oneLine(t.topic) + (kids ? '（' + kids + ' 个子节点）' : ''));
      listed++;
    });

    const depthText = Object.keys(perDepth).sort((a, b) => Number(a) - Number(b))
      .map((d) => 'L' + d + '=' + perDepth[d]).join(' · ');
    const who = [projName, source].filter(Boolean).join(' · ');
    const head = '画布项目' + (who ? '（' + who + '）' : '') + '：' + total + ' 个节点 · ' + (maxDepth + 1) + ' 层'
      + (rootLine ? ' · 根：' + rootLine : '');

    /* 来源清单：项目带 sources 才说（最多 8 条，多的用"等 N 个文件"收尾） */
    let srcLine = '';
    if (sources.length) {
      const shown = sources.slice(0, CANVAS_MAX_SOURCES).map((s) => {
        const base = s.split(/[\\/]/).pop();
        return oneLine(base || s);
      });
      srcLine = '\n来源：' + shown.join(' / ') + (sources.length > CANVAS_MAX_SOURCES
        ? ' 等 ' + sources.length + ' 个文件' : '');
    }

    let text = head + '\n层级：' + depthText + (srcLine ? '\n' + srcLine.slice(1) : '')
      + (lines.length ? '\n顶层主题（' + lines.length + '）：\n' + lines.join('\n') : '');

    /* 字数上限：超了按行丢尾部，并记下丢了几行 */
    let truncated = dropped > 0;
    if (text.length > CANVAS_MAX_CHARS) {
      const kept = [];
      let len = head.length;
      for (const line of text.split('\n')) {
        if (len + line.length + 1 > CANVAS_MAX_CHARS) break;
        kept.push(line);
        len += line.length + 1;
      }
      text = kept.join('\n');
      truncated = true;
    }
    if (truncated) {
      const miss = Math.max(0, total - listed) + dropped;
      text += '\n（已截断' + (miss ? ' ' + miss + ' 个' : '') + '：上限 ' + CANVAS_MAX_NODES + ' 个节点 / '
        + CANVAS_MAX_CHARS + ' 字；整份共 ' + total + ' 个节点）';
    }
    return {
      text: text, nodes: listed, total: total, depth: maxDepth + 1,
      truncated: truncated, dropped: dropped, topics: topTopics.length,
      sources: sources.length, chars: text.length
    };
  }

  /** 【过渡别名】旧 `draft-map` 草稿窗那条接线还调着它（宿主将由 `tmwbqqng5` 换成画布项目）。
   *  行为与上面逐字相同，只是抬头写「草稿树」。宿主切换完成后这个别名即可删除。 */
  function buildDraftSidebarText(projectName, tree) {
    return buildCanvasProjectSidebarText({ name: projectName, source: '草稿树' }, tree);
  }

  return {
    buildSidebarText, buildAssocSidebarText,
    buildCanvasProjectSidebarText, buildDraftSidebarText,
    isSafeUnit, oneLine, REF_MAX, TRIGGER_CHARS,
    CANVAS_MAX_NODES, CANVAS_MAX_CHARS, CANVAS_MAX_SOURCES
  };
}));
