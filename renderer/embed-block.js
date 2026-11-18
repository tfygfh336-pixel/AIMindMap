/* ============================================================
 * renderer/embed-block.js —— 节点上的「内嵌块」（embed block）：把片段画成**画布上的一个块**
 * ------------------------------------------------------------
 * 口径（老板 2026-11-05 拍板）：「内嵌的片段要能在图里被连线连起来」⇒ 它**不是**只读预览框，
 * 而是画布上一个有包围盒的块，边的端点要能挂在它身上。
 *
 * 本版支持**三种** `kind`（同一条链路，一个块元素、一套几何、一套锚点）：
 *   · `'svg'`     —— 片段本身就是一段 SVG（字符串，**过消毒**）；
 *   · `'layered'` —— **分层/容器图**（2026-11-08 加）：每层一个横条、层内若干小方块，全部由本文件
 *                    用 `createElementNS` **画出来**（不从字符串解析 ⇒ 天然不执行任何脚本，
 *                    标签一律 `textContent`，不碰 `innerHTML`）。
 *   · `'mermaid'` —— **块级 Mermaid**（2026-11-23 加，F-027 最后一块）：`src` 是 mermaid 图源，
 *                    画法**复用正文那一份**懒加载链（`MM.mdLoadMermaid`，`renderer/app-md.js` 的
 *                    `loadMermaid()`，本文件**不写第二份加载器**）。
 *                    ⚠️ 它是**异步**的，与上面两种"同步画完"不同，三条纪律：
 *                      ① 先画**占位**（块里明确写「渲染中…」，用契约里的默认尺寸，见 `DEFAULT_W/H`）；
 *                      ② 渲染完成才**按实际 SVG 尺寸改块尺寸**，且**只改一次**（`sizeUpdates`）；
 *                      ③ 失败 ⇒ 走既有的「渲染失败：原因」那条语义（**不许静默变空白**）。
 *   · `html` 仍是"这一版还不支持"（会显示失败原因，不静默）。
 *
 * 数据形状（`node.data.embed`，与 detail/tags/background 同一档"节点可选字段"）：
 *   { kind:'svg', src:'<svg …>…</svg>', w:320, h:200 }
 *   { kind:'layered', layers:[{ title:'接入层', items:[{label:'STA', kind:'box'}] }, …], w:480, h:260 }
 *   · `w`/`h` 是块的**显示尺寸**（逻辑画布像素，跟节点同一个坐标系）；缺省见 DEFAULT_W/H，夹取见 LIMITS。
 *   · `layered.layers` 的上限见 `LAYERED_LIMITS`（12 层 / 每层 40 个条目）：**超了就是渲染失败 + 原因**，
 *     不是"悄悄截断"（截断会让人以为自己写的第三十几层真的画上了）。
 *   · **缺省不写键**（没有 embed 的节点序列化后与旧文件逐字节相同）。
 *   · 块**不新开顶层 `blocks[]`**：块是这个节点的视觉替身，挂节点上 ⇒ 边的端点 id 不用新增
 *     （`edge-store` 的 `{from:{node},to:{node}}` 一个字节不用改）。
 *
 * 为什么块是 **jmnode 的绝对定位子元素**（而不是另一层，像边层那样）：
 *   · 位置自动跟随：jsMind 挪节点只改 jmnode 的 `left/top`（和树偏移的 `transform`），
 *     子元素跟着走 ⇒ **不需要"布局后重算块位置"**这套第二份坐标；
 *   · 命中测试自动可用：`document.elementFromPoint` 命中块 ⇒ `closest('[nodeid]')` 拿到宿主节点
 *     ⇒ "从别的节点拖一条线到块"走的是**既有那条手势**，一行不用改；
 *   · 盒子尺寸不变：绝对定位的子元素不参与 jmnode 的 `clientWidth/Height` ⇒ **布局算法不改**
 *     （代价：块比节点大时不会让邻居让位，收据会判 red —— 见 DESIGN.md「下一单」）。
 *
 * 四条纪律：
 *   ① **不执行 JS**：`<script>`/`on*=`/危险 scheme 一律剥掉，剥了什么**进返回值**（`strips[]`），
 *      不只打日志（判据要能断言；人眼那一份是 `console.warn`）；
 *   ② **不静默变空白**：解析失败 ⇒ 块里显示「渲染失败：原因」，宿主节点照旧能选中/能连线；
 *   ③ **幂等**：同一份 embed 不重复解析 SVG（比对 `data-embed-sig`），重复调用零 DOM 写；
 *   ④ **只画，不写盘**：本模块不改任何数据；写 `embed` 的唯一入口是 `app-core` 的 `setNodeEmbed`。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});

  /* ---------------- 常量（尺寸与锚点的口径都在这一处） ---------------- */

  /** 数据形状**允许**的 kind（校验用；不认识的 kind 会被当成"渲染失败"而不是静默忽略） */
  const ALL_KINDS = Object.freeze(['svg', 'mermaid', 'html', 'layered', 'chart', 'ui', 'sandbox', 'frame']);
  /** 本版**真的能画**的 kind（其余会在块里显示"这一版还不支持"）
   *  ⚠️ 与 `src/schema.js` 的 `EMBED_KINDS`（契约侧）**必须一致**：那边跟着"真能画"这一档走，
   *     多了就是"盘上合法、界面永远渲染失败"，少了就是"界面能画、写盘闸门当场拒"。 */
  const KINDS = Object.freeze(['svg', 'layered', 'mermaid', 'chart', 'ui', 'sandbox', 'frame']);
  const DEFAULT_W = 320;
  const DEFAULT_H = 200;
  const LIMITS = Object.freeze({ minW: 80, minH: 60, maxW: 2000, maxH: 1600 });
  /* 【tmw4vdq9h】四类块的**最小可用尺寸**（渲染下限，不是契约下限）：
   *   chart 240×160（两条轴 + 至少两根柱/两个点）；svg 120×90（任意比例，只要不是一条线）；
   *   layered 240×120（两层各一行）；ui 220×120（一行按钮 + 一块 tab 面板）。
   * 与 `LIMITS.minW/minH`（80×60，契约允许写到多小）分两层：契约是"能不能存"，
   * 这里是"画出来还能不能读"；小于它就**撑到这一档**并打 `data-mm-size-clamped=1`（数据不改）。 */
  const KIND_MIN = Object.freeze({
    chart: Object.freeze({ w: 240, h: 160 }),
    svg: Object.freeze({ w: 120, h: 90 }),
    layered: Object.freeze({ w: 240, h: 120 }),
    ui: Object.freeze({ w: 220, h: 120 })
  });
  function minSizeOf(kind) { return KIND_MIN[kind] || { w: LIMITS.minW, h: LIMITS.minH }; }
  /** 渲染尺寸的**唯一夹取函数**：小于该类的下限 ⇒ 撑到下限（数据 w/h 不动）。 */
  function clampSizeOf(kind, w, h) {
    const m = minSizeOf(kind);
    const cw = Number(w) > 0 ? Number(w) : DEFAULT_W;
    const ch = Number(h) > 0 ? Number(h) : DEFAULT_H;
    const clamped = cw < m.w || ch < m.h;
    return { w: Math.max(cw, m.w), h: Math.max(ch, m.h), clamped: clamped, min: m };
  }
  /* ---------------- 块本体：拖动 / 改尺寸（2026-11-24） ----------------
   * 三条口径（缺一条就变成"第二个详情框拖拽"或"两套几何"）：
   *   · **拖动不写盘、不新开偏移表**：拖的过程只改 DOM（块自己的 inline `transform`）；
   *     松手才把这一次的位移**一次**交给既有的树偏移推进实现（`MM.nudgeOffsetRoot`，
   *     `renderer/app-view.js` 的"唯一实现"）⇒ 偏移只活在 `treeOffsets` 那一处（序列化走
   *     `meta.themeOffsets` / `meta.nodeOffsets`），**不新增任何键**；
   *   · **尺寸才写数据，且只经 `MM.setNodeEmbed`**：过程只改 DOM（inline `width/height`），
   *     松手写一次 `w/h`；下限是**本档**的（120×80，比契约 `LIMITS.minW/minH` 更严 ⇒ 写进去必合法），
   *     上限仍用契约那一档；`layered` 的 12 层/40 条校验**与尺寸无关**（改尺寸不改校验）；
   *   · **收纳态不建把手**：44px 的摘要横条上改尺寸 = "改了看不见"，所以只给非收纳态建。
   * ⚠️ 与详情框那套（`renderer/app-detail-drag.js`）**只共用"指针 + 起势快照 + 全局收尾"这个思路**：
   *    锁 / 锚点 / 框池 / 四边四角 / `FD_MIN_W` 一个都不搬（那是框的语义，不是块的几何口径）。 */
  const GESTURE = Object.freeze({
    /** 按下后移动超过它才算"真的在拖"（与 `app-view.js` 的 `SEL_DRAG_THRESHOLD_PX` 同一个理由：
     *  没有它，**点一下**块就会被当成"移动 0px"并写一次数据 ✗） */
    dragThresholdPx: 4,
    /** 改尺寸下限（比契约 `LIMITS.minW/minH` 更严：120 > 80、80 > 60） */
    minW: 120, minH: 80,
    /** 右下角把手边长（落在块内 ⇒ 不靠 CSS，也就不必改 `style.css`） */
    handlePx: 14
  });
  const RESIZE_CLASS = 'mm-embed-resize';
  /* ---- `layered`（分层/容器图）的上限与版式常量 ----
   * 上限（**超了就是渲染失败**，见 layeredOf 的注释）：12 层、每层 40 个条目。
   * 版式常量解释（单位 = 逻辑画布像素，与 `embed.w/h` 同一坐标系）：
   *   · 画布宽度 = `embed.w`；高度由内容算出来 ⇒ 写进 SVG 的 viewBox，由 CSS 缩放到块的正文区
   *     （`.mm-embed-block-body > svg { max-width/max-height: 100% }` 已在 style.css 里）；
   *   · 每个 band（一层）= 上方一行标题 + 下面若干行条目；条目按固定最小宽排一行、排不下就换行。 */
  const LAYERED_LIMITS = Object.freeze({
    maxLayers: 12,
    maxItemsPerLayer: 40,
    /** 一个条目最多几行小字（多文字槽；超了就是渲染失败 + 原因，与层/条目上限同一档纪律） */
    maxSlotsPerItem: 3,
    /** 画布最小宽度：块被夹到 `LIMITS.minW=80` 时，layered 仍然要能排出版式（否则条目宽度算出来是负的） */
    minCanvasW: 160
  });
  /* 【2026-11-06 · 块参与布局】宿主节点要比块**大一圈**。
   *  块是居中绝对定位的子元素（`left/top:50%` + `translate(-50%,-50%)`），若宿主正好等于块尺寸，
   *  块就压着节点边框 ⇒ 选中/拖动的手感、接线的锚点都贴在块的边上（看着像"块就是节点"）。
   *  留 12px 呼吸位之后：宿主盒 ⊇ 块盒，jsMind 按宿主盒排邻居 ⇒ **邻居让位**（本批的主目标）。 */
  const FOOTPRINT_BREATH = 12;
  const LAYERED_STYLE = Object.freeze({
    pad: 10,           // band 内边距
    bandGap: 8,        // band 之间
    titleH: 16,        // 标题行高
    laneH: 22,         // 一行条目的高度
    slotH: 13,         // 多文字槽：每条小字占的高度（条目盒随之下长）
    slotFs: 10,        // 多文字槽的字号（比主标签小一档）
    laneGap: 6,        // 条目之间（横向）
    laneRowGap: 6,     // 条目行之间（纵向）
    minItemW: 56,      // 条目最小宽（低于它就换行，不硬挤）
    maxItemW: 160,     // 条目最大宽（一行只有 1 个条目时不要拉成一条长条）
    radius: 6          // band 圆角（= --r-control 那一档的语义）
  });
  /** 条目形状（**只影响画法**，不改几何）：box=小方块 / pill=胶囊 / diamond=菱形（内切，不超出条目盒） */
  const ITEM_KINDS = Object.freeze(['box', 'pill', 'diamond']);
  const SVG_NS = 'http://www.w3.org/2000/svg';
  /** 「收纳态」的高度（`embed.collapsed = true` 时块只占这一条摘要横条）。
   *  为什么是 44：块标题行 + 一行摘要 + 一个「展开」按钮，按 `--fs-meta`/`--fs-control` 排下来刚好；
   *  再矮点就点不到按钮（可点区下限 `--hit-min: 32px` 之外还要留边距）。 */
  const COLLAPSED_H = 44;
  /* ---------------- `kind:'mermaid'`（块级 Mermaid，2026-11-23） ----------------
   * 三条口径（都写在这里，别在画块的那段里再散落一份数字）：
   *   · `FRAME`：块 = 「标题行」+ α 正文。mermaid 的 SVG 是**内容**，块还要装标题行，
   *     所以"按实际渲染尺寸改块尺寸"= SVG 的自然尺寸 + 标题行高 + 一点内边距（`pad`）。
   *     这些是**盒子的口径**，不是图的尺寸 —— 图的尺寸**永远来自实际 SVG**（见 `mermaidBoxOfSvg`）。
   *   · `DEFAULT_SRC`：右键「插入 Mermaid 块…」给的最小可渲染示例（**唯一一份**：
   *     `renderer/contextmenu.js` 与 `renderer/app-ask.js` 都读这个出口，别各写一份字符串）。
   *   · `RENDER_ID_PREFIX`：每次 `mermaid.render(id, src)` 的 id 前缀（mermaid 要求全局唯一；
   *     与 `renderer/app-md.js` 的 `mm-mermaid-<seq>` 分开，免得两处抢同一个序号时撞 id）。 */
  const MERMAID = Object.freeze({
    FRAME: Object.freeze({ titleH: 26, pad: 4 }),
    DEFAULT_SRC: 'flowchart LR\nA-->B',
    RENDER_ID_PREFIX: 'mm-embed-mermaid-',
    /** 占位阶段块体里那句话（**判据读它**：证明"渲染中"是写出来的，不是空白） */
    PENDING_TEXT: '渲染中…'
  });
  /** 四个锚点的名字**照抄** `src/diagram/schema.js` 的 `PORTS`（n/e/s/w）。
   *  ⚠️ 全工程只许这一套名字：别再出现 T/R/B/L 第二套（那是 `edge-router.js` 内部的方向记号，
   *     不是对外契约；两者一一对应：n=T, e=R, s=B, w=L）。 */
  const PORTS = Object.freeze(['n', 'e', 's', 'w']);

  const HOST_CLASS = 'mm-embed-host';     // 贴在 jmnode 上（= 这个节点的视觉替身是块）
  const BLOCK_CLASS = 'mm-embed-block';
  const SIG_ATTR = 'data-embed-sig';
  /* SVG 里**整棵子树**要剥掉的元素（在共享表之外的那几个，理由是 SVG 特有的执行/嵌入面）：
   *   · `script`       —— 唯一能直接跑 JS 的；
   *   · `foreignObject`—— 里面可以塞任意 HTML（等于绕开本层的所有 SVG 规则）；
   *   · `handler`/`listener` —— SVG Tiny 的"事件处理器"元素（等效 on*）；
   * 共享表（`MMHtmlWhitelist.DROP_SUBTREE_TAGS`：style/iframe/object/embed/portal…）由下面拼进来，
   * **不在这里抄第二份**。 */
  const SVG_EXTRA_DROP = Object.freeze(['script', 'foreignObject', 'handler', 'listener']);

  /* ---------------- 读数（只供判据/调试，不参与业务） ---------------- */
  let lastSync = null;

  /* 条目命中索引：`{ [节点 id]: { svg, vw, vh, items:[{layer,item,label,kind,x,y,w,h}] } }`。
   * 由 `buildBlock` 在**画分层图的那一处**填充（盒坐标 = 画布/viewBox 空间），
   * 供 `MM.embedHitTest(x, y)` 做**只读**命中。为什么存在模块里而不是 DOM 上：
   * 判据与以后的功能都只需要"点在哪个条目上"，不需要把几何写进 DOM 属性（写进去还得解析回来）。 */
  const layeredIndex = Object.create(null);

  const num = (v, dft) => (typeof v === 'number' && isFinite(v) ? v : dft);

  /** 把各种入参统一成"那个 embed 对象"：节点 / node.data / embed 本身都接受 */
  function rawEmbedOf(x) {
    if (!x || typeof x !== 'object') return null;
    if (x.embed && typeof x.embed === 'object' && !Array.isArray(x.embed)) return x.embed;
    if (x.data && x.data.embed && typeof x.data.embed === 'object' && !Array.isArray(x.data.embed)) return x.data.embed;
    if (typeof x.kind === 'string') return x;                 // 直接给了 embed 本身
    return null;
  }

  /** 块的**显示尺寸**：`embed.w/h` 缺省/坏值 ⇒ 缺省值；再夹进 LIMITS。
   *  ⚠️ 这是**数据尺寸**（盘上那个 `w/h`）。眼睛看到的尺寸用 `renderSizeOf` —— 两者在
   *  「收纳态」（`collapsed:true`）下不同：数据里的高仍是大块的高，画出来只有一条摘要横条。 */
  function blockSizeOf(embed) {
    const raw = rawEmbedOf(embed) || {};
    const w = num(raw.w, DEFAULT_W);
    const h = num(raw.h, DEFAULT_H);
    return {
      w: Math.round(Math.min(LIMITS.maxW, Math.max(LIMITS.minW, w))),
      h: Math.round(Math.min(LIMITS.maxH, Math.max(LIMITS.minH, h)))
    };
  }

  /** 块的**渲染尺寸**（= 它在画布上真正占的盒子）。
   *  为什么必须与数据尺寸分开（三条，缺一条就出事故）：
   *   · **连线锚点**（`anchorsOf`）与**收据**都按"眼睛看到的盒子"算 —— 收纳态按数据里的高算，
   *     线会挂在一条看不见的边上、收据会在"其实没有块的地方"判穿块；
   *   · **视口裁剪**的窗口判定与虚拟几何也要用渲染尺寸，否则摘掉的块按大盒子算 ⇒ 挂/摘时机错；
   *   · 而**编辑框保存**必须写回**数据尺寸**（否则编辑一次就把大块的高永久改成 44）。
   *  所以：`blockSizeOf` = 数据尺寸（写盘用），`renderSizeOf` = 画出来多大（几何用）。
   *  `collapsed` 只认**严格 `true`**（`'true'`/`1` 一律当没折叠 ⇒ 不静默猜）。 */
  function renderSizeOf(x) {
    const raw = rawEmbedOf(x) || {};
    const s = blockSizeOf(raw);
    if (raw.collapsed !== true) {
      /* 【2026-11-24】用户拖过右下角把手 ⇒ **画出来的就是用户定的那个尺寸**（`w/h` 已写进数据）。
       * 为什么必须先判它：`mermaid` 块在异步渲染完成时会按 SVG 的自然尺寸改 DOM 尺寸 —— 若那条路
       * 优先，用户刚拖好的尺寸会在渲染完成的瞬间被打回原形（下面 applyRenderedSize 有同一道闸）。 */
      const u = userSizeOf(raw);
      if (u) return { w: u.w, h: u.h, collapsed: false };
      /* `mermaid` 块渲染完成后**块的实际尺寸来自那次渲染**（异步改过 DOM 的 inline 尺寸）⇒
       * 这里的几何读数要跟上，否则视口裁剪还在按数据尺寸算窗口（挂/摘时机与眼睛看到的不一致）。
       * `svg` / `layered` 没有这一档（它们同步画、尺寸就是数据给的）⇒ 行为逐项不变。 */
      if (raw.kind === 'mermaid') {
        const mid = measuredSizeOf(x);
        if (mid) return { w: mid.w, h: mid.h, collapsed: false };
      }
      return { w: s.w, h: s.h, collapsed: false };
    }
    return { w: s.w, h: Math.min(s.h, COLLAPSED_H), collapsed: true };
  }

  /* ================= 收纳态的摘要（长层名截断 + 全文 title） =================
   * 口径（本批 ②，两条判据都落在这里）：
   *   · 层名过长 ⇒ **截断 + 省略号**；**全文进 `title`**（悬停可读全，不必把块加宽）；
   *   · 计数（`3 层 · 6 条`）**永不截断** —— 它很短，且是"这个块里有多少东西"的唯一读数；
   *   · 预算 = 块宽 − 摘要内边距 − 「展开」按钮占位 ⇒ **按钮不会被文字挤掉**
   *     （挤掉就等于"折起来以后没法展开"，那是把抽屉锁上了）。
   * ⚠️ 只用**估算宽度**、绝不用 `getBoundingClientRect`：未排版的面板/桩里量出来是 0，
   *    按它截断会得到"摘要什么都不显示"（静默变空白的同一类事故）。 */
  const SUMMARY_SIDE = Object.freeze({
    fontPx: 12,     // = tokens.css 的 `--fs-meta`（摘要的字号档；改字号要同批改这里）
    padPx: 16,      // 左右内边距合计（CSS `.mm-embed-block-body-summary { padding: 0 8px }`）
    btnPx: 52,      // 「展开」按钮 + 它左侧间距的占位（CSS `.mm-embed-expand` 的 min-width + gap）
    minPx: 24       // 再窄也要给省略号留位置（块被夹到 `LIMITS.minW=80` 时）
  });

  /** 字符宽度模型（**全工程唯一**：中日韩 = 1 个字宽，其余 0.55）。
   *  SVG 标签的 `clipText` 与收纳态摘要都走它 —— 别在第二处再写一套系数。 */
  const CJK_CHAR_RE = /[\u2e80-\u9fff\uff00-\uffef\u3000-\u303f]/;
  function charWidthOf(ch, fontPx) {
    return CJK_CHAR_RE.test(ch) ? fontPx : fontPx * 0.55;
  }
  /** 一段文本的**估算宽度**（只读、零 DOM） */
  function textWidthOf(s, fontPx) {
    const f = num(fontPx, 12);
    let w = 0;
    for (const ch of String(s == null ? '' : s)) w += charWidthOf(ch, f);
    return w;
  }

  /** 收纳态的摘要（**唯一实现**）：`{full, shown, title, width, budget, clipped}`。
   *  `full` = 全文（进 `title`）；`shown` = 真正画出来的那串（截断过就以省略号结尾）；
   *  `width` = `shown` 的估算宽度；`budget` = 它被允许占的宽度。
   *  ⚠️ `kind:'mermaid'` 走 `mermaidSummaryOf`（下面）；`layered` 这条路径**一个字节没动**。 */
  function summaryOf(info, widthPx) {
    if (info && info.kind === 'mermaid') return mermaidSummaryOf(info, widthPx);
    if (info && info.kind === 'chart') return chartSummaryOf(info, widthPx);
    const cnt = (info && info.spec && info.spec.counts) || { layers: 0, items: 0 };
    const layers = (info && info.spec && Array.isArray(info.spec.layers)) ? info.spec.layers : [];
    const head = cnt.layers + ' 层 · ' + cnt.items + ' 条';
    const names = layers.length ? '（' + layers.map((L) => L.title).join(' / ') + '）' : '';
    const full = head + names;
    const budget = Math.max(SUMMARY_SIDE.minPx,
      Math.round(num(widthPx, DEFAULT_W) - SUMMARY_SIDE.padPx - SUMMARY_SIDE.btnPx));
    const wFull = textWidthOf(full, SUMMARY_SIDE.fontPx);
    if (wFull <= budget) {
      return { full: full, shown: full, title: full, width: wFull, budget: budget, clipped: false };
    }
    /* 先保住计数，再截层名；连计数都放不下（块极窄）⇒ 退化成截整串 —— 两种情况都**留省略号** */
    const wHead = textWidthOf(head, SUMMARY_SIDE.fontPx);
    const shown = (wHead + SUMMARY_SIDE.fontPx <= budget)
      ? head + clipText(names, budget - wHead - SUMMARY_SIDE.fontPx, SUMMARY_SIDE.fontPx)
      : clipText(full, budget, SUMMARY_SIDE.fontPx);
    return {
      full: full, shown: shown, title: full,
      width: textWidthOf(shown, SUMMARY_SIDE.fontPx), budget: budget, clipped: true
    };
  }

  /* ---------------- `kind:'mermaid'` 的收纳态摘要 ----------------
   * 口径（与 layered 同一条纪律，缺一条就"看不出这是什么"）：
   *   · 头段 `🔷 Mermaid · N 行` **永不截断** —— 它同时回答了"是什么"和"有多少"，
   *     是判据 ④ 要读的两样（`Mermaid` + 行数）；
   *   · 图源第一行（`flowchart LR` 这类图类型）**可以**被截断并进 `title`：它只是帮人认图，
   *     不是"这是什么"的唯一线索；
   *   · 行数按**非空行**数（空行没有语义，数进去读数就不可信）。 */
  function mermaidLineCount(src) {
    return String(src == null ? '' : src).split(/\r?\n/).filter((l) => l.trim()).length;
  }

  /** 图源第一行（图类型；没有就是空串） */
  function mermaidFirstLine(src) {
    return String(src == null ? '' : src).split(/\r?\n/).map((l) => l.trim()).find((l) => l) || '';
  }

  function mermaidSummaryOf(info, widthPx) {
    const src = (info && info.src) || '';
    const head = '🔷 Mermaid · ' + mermaidLineCount(src) + ' 行';
    const fl = mermaidFirstLine(src);
    const full = fl ? (head + '（' + fl + '）') : head;
    const budget = Math.max(SUMMARY_SIDE.minPx,
      Math.round(num(widthPx, DEFAULT_W) - SUMMARY_SIDE.padPx - SUMMARY_SIDE.btnPx));
    const wFull = textWidthOf(full, SUMMARY_SIDE.fontPx);
    if (wFull <= budget) {
      return { full: full, shown: full, title: full, width: wFull, budget: budget, clipped: false };
    }
    /* 头段是"是什么 + 有多少"，**必须留**；放不下它时才退化成截整串（块窄到 80px 那一档） */
    const wHead = textWidthOf(head, SUMMARY_SIDE.fontPx);
    const shown = (wHead + SUMMARY_SIDE.fontPx <= budget)
      ? head + clipText(full.slice(head.length), budget - wHead - SUMMARY_SIDE.fontPx, SUMMARY_SIDE.fontPx)
      : clipText(full, budget, SUMMARY_SIDE.fontPx);
    return {
      full: full, shown: shown, title: full,
      width: textWidthOf(shown, SUMMARY_SIDE.fontPx), budget: budget, clipped: true
    };
  }

  /* ---------------- `kind:'chart'` 的收纳态摘要 ----------------
   * 与 mermaid 同一条纪律：头段 `📊 柱状图 · N 点` 回答"是什么 + 有多少"，永不截断；
   * 标题（`embed.title`，可选）只帮人认图，放不下可以截断并进 `title`。 */
  const CHART_NAMES = Object.freeze({ bar: '柱状图', line: '折线图', area: '面积图', pie: '饼图', scatter: '散点图',
    radar: '雷达图', gauge: '仪表盘', sankey: '桑基图' });
  function chartSummaryOf(info, widthPx) {
    const spec = (info && info.spec) || {};
    /* 规模按图型换说法（点图 N 点 / radar N 轴 / gauge 值÷量程 / sankey N 连）；
     * 全从 spec 读 ⇒ 不碰 DOM、可单测。 */
    const size = Array.isArray(spec.data) ? (spec.data.length + ' 点')
      : (spec.chart === 'radar' ? ((spec.axes || []).length + ' 轴')
        : (spec.chart === 'gauge' ? (String(spec.value) + '/' + String(spec.max) + ' 量程')
          : (spec.chart === 'sankey' ? ((spec.links || []).length + ' 连') : '0 点')));
    const head = '📊 ' + (CHART_NAMES[spec.chart] || '图表') + ' · ' + size;
    const title = spec.title ? String(spec.title) : '';
    const full = title ? (head + '（' + title + '）') : head;
    const budget = Math.max(SUMMARY_SIDE.minPx,
      Math.round(num(widthPx, DEFAULT_W) - SUMMARY_SIDE.padPx - SUMMARY_SIDE.btnPx));
    const wFull = textWidthOf(full, SUMMARY_SIDE.fontPx);
    if (wFull <= budget) {
      return { full: full, shown: full, title: full, width: wFull, budget: budget, clipped: false };
    }
    const wHead = textWidthOf(head, SUMMARY_SIDE.fontPx);
    const shown = (wHead + SUMMARY_SIDE.fontPx <= budget)
      ? head + clipText(full.slice(head.length), budget - wHead - SUMMARY_SIDE.fontPx, SUMMARY_SIDE.fontPx)
      : clipText(full, budget, SUMMARY_SIDE.fontPx);
    return {
      full: full, shown: shown, title: full,
      width: textWidthOf(shown, SUMMARY_SIDE.fontPx), budget: budget, clipped: true
    };
  }

  /* ================= kind:'layered' 的**校验**（唯一一处） =================
   * 口径（老板 2026-11-08）：`{kind:'layered', w, h, layers:[{title, items:[{label, kind?}]}]}`
   *   —— 每层一个横条、层内若干小方块，**全部由本文件画**（不从字符串解析 ⇒ 不执行任何脚本）。
   * 判据（哪一条不满足 ⇒ `ok:false` + 那句原因，块里显示「渲染失败：原因」）：
   *   ① `layers` 是**非空**数组；
   *   ② 层数 ≤ 12（`LAYERED_LIMITS.maxLayers`）；
   *   ③ 每层是对象、**必须有非空 title**（条带没有名字＝读不出这层是什么）；
   *   ④ 每层 `items` 若给就必须是数组，条目数 ≤ 40；
   *   ⑤ 每个条目**必须有非空 label**（可以是字符串，也可以是 `{label,kind}`）。
   * ⚠️ 这是"截断"与"失败"的分界线：超限**不截断**（截断会让人以为自己写的第 13 层真画上了），
   *    而是整块报失败并把原因写进块里 —— 与既有的"失败可见"纪律同一条。 */

  /** 条目形状归一：不认识的 kind ⇒ 按 `box` 画 + **记一条 warning**（不把整块判失败）。
   *  为什么不失败：`kind` 只改画法（视觉）；一个 typo 不该让 40 个条目的块整个变成"渲染失败"。
   *  也不许静默：warning 进 `embedOf().spec.warnings`（可断言、可展示），并挂在块元素的 `data-embed-warn` 上。 */
  function itemKindOf(raw) {
    const k = (raw === undefined || raw === null) ? '' : String(raw).trim();
    if (!k) return { kind: 'box', unknown: '' };
    if (ITEM_KINDS.indexOf(k) >= 0) return { kind: k, unknown: '' };
    return { kind: 'box', unknown: k };
  }

  /** 框块的校验 + 归一（卡 tmw6sq5b9，**唯一实现**）。固定 3 行 × 2 列、每格短文本。
   *  返回 `{ok, reason, rows, cols, cells:[[text...]], strips}`；`cells` 是**已按行列铺好的二维表**，
   *  没填的格子是空串（这样渲染与对齐都只读一张表）。 */
  function frameOf(raw) {
    const out = { ok: false, reason: '', rows: 3, cols: 2, cells: [['', ''], ['', ''], ['', '']], strips: 0 };
    const r = raw || {};
    const rows = Number(r.rows === undefined ? 3 : r.rows);
    const cols = Number(r.cols === undefined ? 2 : r.cols);
    if (rows !== 3 || cols !== 2) {
      out.reason = '框块固定 3 行 × 2 列（收到 ' + rows + '×' + cols + '）';
      return out;
    }
    const list = Array.isArray(r.cells) ? r.cells : [];
    if (!list.length) { out.reason = '框块还没有内容：给它至少 1 格文本（3×2 共 6 格）'; return out; }
    let strips = 0;
    for (const c of list) {
      const rr = Number(c && c.r), cc = Number(c && c.c);
      if (!isFinite(rr) || !isFinite(cc) || rr < 0 || rr >= 3 || cc < 0 || cc >= 2) {
        out.reason = '格子坐标越界：(' + rr + ',' + cc + ')（只许 0–2 行 / 0–1 列）';
        return out;
      }
      let text = String(c.text === undefined || c.text === null ? '' : c.text);
      /* 框里只放**纯文本**：标签一律剥掉（`<img onerror>` 必须变成空/纯文本，不能当 HTML 用）。 */
      const cleaned = text.replace(/<[^>]*>/g, '');
      if (cleaned !== text) strips++;
      text = cleaned.replace(/\s+/g, ' ').trim();
      if (text.length > 40) { out.reason = '格子文本 ' + text.length + ' 字，超过单格上限 40'; return out; }
      out.cells[rr][cc] = text;
    }
    out.ok = true;
    out.strips = strips;
    return out;
  }

  /** 分层块的校验 + 归一（**唯一实现**）。永远返回一个对象，`ok:false` 时 `reason` 就是块里那句话。 */
  function layeredOf(raw) {
    const base = { ok: false, reason: '', layers: [], warnings: [], counts: { layers: 0, items: 0 } };
    const r = raw || {};
    const rawLayers = r.layers;
    if (!Array.isArray(rawLayers) || rawLayers.length === 0) {
      return Object.assign(base, { reason: 'layers 为空（至少要有一层）' });
    }
    if (rawLayers.length > LAYERED_LIMITS.maxLayers) {
      return Object.assign(base, { reason: '层数 ' + rawLayers.length + ' 超过上限 ' + LAYERED_LIMITS.maxLayers });
    }
    const layers = [];
    const warnings = [];
    let items = 0;
    for (let i = 0; i < rawLayers.length; i++) {
      const L = rawLayers[i];
      const at = '第 ' + (i + 1) + ' 层';
      if (!L || typeof L !== 'object' || Array.isArray(L)) {
        return Object.assign(base, { reason: at + '不是对象' });
      }
      const title = String(L.title == null ? '' : L.title).trim();
      if (!title) {
        return Object.assign(base, { reason: at + '没有标题（每一层都要有 title，否则条带读不出是什么）' });
      }
      /* 【2026-11-06 · 层别名】`id` 可选：这一层的**稳定名字**（改 title 不换身份）。
       * 收进 `layers[].id` 与 `data-layer-id`，并进内容签名 —— 改别名必须换块，否则画出来的还是旧的。 */
      const layerId = (L.id === undefined || L.id === null) ? '' : String(L.id).trim();
      const rawItems = (L.items === undefined || L.items === null) ? [] : L.items;
      if (!Array.isArray(rawItems)) {
        return Object.assign(base, { reason: at + '的 items 不是数组' });
      }
      if (rawItems.length > LAYERED_LIMITS.maxItemsPerLayer) {
        return Object.assign(base, {
          reason: at + '有 ' + rawItems.length + ' 个条目，超过上限 ' + LAYERED_LIMITS.maxItemsPerLayer
        });
      }
      const its = [];
      for (let j = 0; j < rawItems.length; j++) {
        const rawIt = rawItems[j];
        const o = (typeof rawIt === 'string') ? { label: rawIt }
          : ((rawIt && typeof rawIt === 'object' && !Array.isArray(rawIt)) ? rawIt : null);
        const label = o ? String(o.label == null ? '' : o.label).trim() : '';
        if (!label) {
          return Object.assign(base, { reason: at + '第 ' + (j + 1) + ' 个条目没有 label' });
        }
        const ik = itemKindOf(o ? o.kind : undefined);
        if (ik.unknown) {
          warnings.push({ layer: i + 1, item: j + 1, kind: ik.unknown, reason: '不认识的条目 kind ⇒ 按 box 画' });
        }
        /* 【2026-11-06 · 多文字槽】`slots`：一个格子里的额外几行小字（名称 / 型号 / 端口 那种）。
         * 校验与其它 layered 规则同一档：**不合法就失败并说明**，不静默丢内容。 */
        const rawSlots = (o && o.slots !== undefined && o.slots !== null) ? o.slots : [];
        const slots = [];
        if (!Array.isArray(rawSlots)) {
          return Object.assign(base, { reason: at + '第 ' + (j + 1) + ' 个条目的 slots 不是数组' });
        }
        if (rawSlots.length > LAYERED_LIMITS.maxSlotsPerItem) {
          return Object.assign(base, {
            reason: at + '第 ' + (j + 1) + ' 个条目有 ' + rawSlots.length + ' 行小字，超过上限 '
              + LAYERED_LIMITS.maxSlotsPerItem
          });
        }
        for (let k = 0; k < rawSlots.length; k++) {
          const sv = String(rawSlots[k] == null ? '' : rawSlots[k]).trim();
          if (!sv) {
            return Object.assign(base, { reason: at + '第 ' + (j + 1) + ' 个条目的第 ' + (k + 1) + ' 行小字为空' });
          }
          slots.push(sv);
        }
        its.push({ label: label, kind: ik.kind, slots: slots });
        items++;
      }
      layers.push({ id: layerId, title: title, items: its });
    }
    return { ok: true, reason: '', layers: layers, warnings: warnings, counts: { layers: layers.length, items: items } };
  }

  /** 分层块的**内容签名**（djb2）：内容变了必须换块。
   *  为什么不能只按 `kind|w|h` 做尺：层数/条目/标题都是块的内容 —— 只按尺寸做尺，
   *  改了 `layers` 之后块会**原地不变**（看起来像"改了没生效"，是这类模块最常见的静默 bug）。 */
  function layeredSig(layers) {
    let s = '';
    (layers || []).forEach((L) => {
      /* 层别名（`id`）与多文字槽（`slots`）**都要进签名**：改别名 / 加一行小字都是内容变化，
       * 不进签名的后果是"数据改了、块原地不变"（本工程反复治过的那种静默）。 */
      s += 'L' + (L.id || '') + '/' + L.title + '(' + L.items.map(
        (x) => x.kind + ':' + x.label + (x.slots && x.slots.length ? '[' + x.slots.join('|') + ']' : '')).join(',') + ')';
    });
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36) + ':' + s.length;
  }

  /**
   * 归一化 + 校验。**永远返回一个对象**（`present:false` = 这个节点没有 embed）。
   * @returns {{present:boolean, ok:boolean, kind:string, src:string, w:number, h:number,
   *            raw:object|null, reason:string, sig:string, spec:object|null}}
   *   `sig`  = 内容的便宜签名（`svg` ⇒ src；`layered` ⇒ 层/条目/标题）——`syncBlocks` 靠它判幂等；
   *   `spec` = `layered` 专用（`{layers, warnings, counts}`），其余 kind 为 null。
   */
  function embedOf(x) {
    const raw = rawEmbedOf(x);
    if (!raw) {
      return { present: false, ok: false, kind: '', src: '', w: DEFAULT_W, h: DEFAULT_H,
        collapsed: false, size: { w: DEFAULT_W, h: DEFAULT_H, collapsed: false },
        raw: null, reason: '', sig: '', spec: null };
    }
    const size = blockSizeOf(raw);
    const rsize = renderSizeOf(raw);
    const kind = typeof raw.kind === 'string' ? raw.kind.trim() : '';
    const src = typeof raw.src === 'string' ? raw.src : '';
    const base = { present: true, ok: false, kind: kind, src: src,
      w: size.w, h: size.h,                       // **数据尺寸**（写盘/编辑框用；一个字节没改语义）
      collapsed: rsize.collapsed, size: rsize,    // **渲染尺寸**（几何/收据/裁剪用）
      raw: raw, reason: '', sig: '', spec: null };
    if (!kind) return Object.assign(base, { reason: '缺少 kind（只认 ' + ALL_KINDS.join(' / ') + '）' });
    if (ALL_KINDS.indexOf(kind) < 0) return Object.assign(base, { reason: '不认识的 kind：' + JSON.stringify(kind) + '（只认 ' + ALL_KINDS.join(' / ') + '）' });
    if (KINDS.indexOf(kind) < 0) return Object.assign(base, { reason: '这一版还不支持 kind=' + kind + '（先支持 ' + KINDS.join(' / ') + '）' });
    /* `layered`：正文是 `layers`（不是 `src`）⇒ 走自己的校验，**不要求 src** */
    if (kind === 'layered') {
      const L = layeredOf(raw);
      return Object.assign(base, {
        ok: L.ok,
        reason: L.reason,
        sig: L.ok ? ('layered:' + layeredSig(L.layers)) : '',
        spec: { layers: L.layers, warnings: L.warnings, counts: L.counts }
      });
    }
    /* `mermaid`：正文同样是 `src`（**图源文本**，不是 SVG 片段）⇒ 校验只有"非空"一条；
     * 语法对不对由渲染那一步判（失败会在块里显示原因，**不静默**），这里不抄一份 mermaid 语法表
     * （那是 mermaid 自己的事，抄一份必然与库版本漂）。 */
    if (kind === 'mermaid') {
      const m = String(src || '');
      if (!m.trim()) return Object.assign(base, { reason: 'src 为空（Mermaid 块要有图源）' });
      return Object.assign(base, { ok: true, reason: '', sig: 'mermaid:' + m });
    }
    /* `ui`：声明式交互组件（2026-11-06）。校验与状态机在 `renderer/embed-ui.js`（唯一实现），
     * 这里只把 normalize 的结果带成 spec；**不执行脚本、不 innerHTML、不联网**。 */
    /* `sandbox`：自包含 HTML，渲进 <iframe sandbox>（口径＝安全评审 TM-4TXV3E 的 A 方案）。
     * 校验（体积上限 + 外部/本地引用）在 `renderer/embed-sandbox.js`，与写盘闸门同一套规则。 */
    if (kind === 'sandbox') {
      const SB = (typeof window !== 'undefined' && window.MMEmbedSandbox) ? window.MMEmbedSandbox : null;
      if (!SB) return Object.assign(base, { reason: '沙箱模块没加载（renderer/embed-sandbox.js）' });
      const nm = SB.normalize(raw);
      return Object.assign(base, {
        ok: nm.ok,
        reason: nm.reason,
        sig: nm.ok ? ('sandbox:' + nm.bytes + ':' + nm.html.length) : '',
        spec: nm.ok ? nm : null
      });
    }
    if (kind === 'ui') {
      const U = (typeof window !== 'undefined' && window.MMEmbedUI) ? window.MMEmbedUI : null;
      if (!U) return Object.assign(base, { reason: '交互模块没加载（renderer/embed-ui.js）' });
      const nm = U.normalize(raw);
      return Object.assign(base, {
        ok: nm.ok,
        reason: nm.reason,
        sig: nm.ok ? ('ui:' + nm.ui + ':' + JSON.stringify({ items: nm.items, min: nm.min, max: nm.max, value: nm.value })) : '',
        spec: nm.ok ? nm : null
      });
    }
    /* `frame`：三行两列的**框**（卡 tmw6sq5b9）—— 6 格短文本，可拖可缩放（复用既有手势），
     * 一键"对齐成表格"（等宽列 + 等高行，靠 `.mm-frame-aligned` 切 CSS）。
     * 数据只存文本与尺寸：`{kind:'frame', rows:3, cols:2, cells:[{r,c,text}], w, h}`。
     * 文本**一律剥标签**（框里是短文本，不是 HTML；`<img onerror>` 这类必须被剥掉而不是"显示出来"）。 */
    if (kind === 'frame') {
      const F = frameOf(raw);
      return Object.assign(base, {
        ok: F.ok,
        reason: F.reason,
        sig: F.ok ? ('frame:' + JSON.stringify(F.cells)) : '',
        spec: F.ok ? F : null
      });
    }
    /* `chart`：正文是 `chart` + `data`（不是 `src`）⇒ 走图表模块的解析与校验。
     * 校验不通过时 `ok:false` + 原因（块里显示"渲染失败：原因"，不画成空图）。 */
    if (kind === 'chart') {
      const C = (typeof window !== 'undefined' && window.MMChart) ? window.MMChart : null;
      if (!C) return Object.assign(base, { reason: '图表模块没加载（renderer/chart.js）' });
      const parsed = C.parse(raw);
      /* ⚠️ 2026-11-06：**不能只回传 {chart,title,data}** —— radar/gauge/sankey 的正文不在 data 里
       * （axes+series / min+max+value / nodes+links）。漏传 ⇒ 渲染层二次 parse 拿到"只有 chart"的 spec
       * ⇒ 块里显示"渲染失败：radar 需要 axes"，而盘上数据是好的（典型的"数据对、界面说错"）。 */
      let spec = null;
      if (parsed.ok) {
        spec = { chart: parsed.chart, title: parsed.title };
        if (parsed.chart === 'radar') { spec.axes = parsed.axes; spec.series = parsed.series; }
        else if (parsed.chart === 'gauge') {
          spec.min = parsed.gauge.min; spec.max = parsed.gauge.max;
          spec.value = parsed.gauge.value; spec.label = parsed.gauge.label;
        } else if (parsed.chart === 'sankey') { spec.nodes = parsed.sankey.nodes; spec.links = parsed.sankey.links; }
        else spec.data = parsed.data;
      }
      return Object.assign(base, {
        ok: parsed.ok,
        reason: parsed.reason,
        sig: parsed.ok ? ('chart:' + parsed.chart + ':' + parsed.title + ':' + JSON.stringify(spec)) : '',
        spec: spec
      });
    }
    if (!src.trim()) return Object.assign(base, { reason: 'src 为空' });
    /* 形状先判：`<svg>` 开闭不对/根本不是 svg ⇒ 在 info 层就判 error（别拖到绘制时才失败）。
     * sanitizeSvg 是函数声明（提升），这里可以先用；绘制时仍会再跑一次（幂等）。 */
    const early = sanitizeSvg(src);
    if (!early.ok) return Object.assign(base, { reason: early.reason || 'SVG 形状不对' });
    /* 【tmw5777fg】超限态：单块 SVG 正文 > 64 KB ⇒ 明确判"超限"（不再静默塞进 DOM 拖慢渲染）。 */
    const srcBytes = (typeof TextEncoder !== 'undefined') ? new TextEncoder().encode(src).length : src.length * 2;
    if (srcBytes > 64 * 1024) {
      return Object.assign(base, { reason: '内容 ' + Math.round(srcBytes / 1024) + ' KB，超过单块上限 64 KB' });
    }
    return Object.assign(base, { ok: true, reason: '', sig: 'svg:' + src });
  }

  /**
   * 四个锚点坐标（**唯一实现**）：块/节点盒子四条边的中点，名字用 `PORTS`。
   * 入参盒子的约定与 `renderReceipt` / `edge-router` **完全一致**：`{x,y,w,h}`，`x/y` 是**中心点**。
   * @returns {{n:number[], e:number[], s:number[], w:number[]}} 每个锚点 = `[x,y]`
   */
  function anchorsOf(box) {
    const b = box || {};
    const x = num(b.x, 0), y = num(b.y, 0);
    const hw = num(b.w, 0) / 2, hh = num(b.h, 0) / 2;
    return {
      n: [x, y - hh],
      e: [x + hw, y],
      s: [x, y + hh],
      w: [x - hw, y]
    };
  }

  /* ---------------- 消毒：SVG 片段（**不执行 JS**） ---------------- */
  /* 判据全部尽量借共享表（`src/html-whitelist.js` 是"什么危险"的唯一权威）：
   *   `isDropTag`  —— 共享的"整棵子树剥掉"表（style / iframe / object / embed / portal …）；
   *   `isEventAttr`—— `on*` **按前缀判**（枚举一定会漏掉新的事件名）；
   *   `classifyUrl`—— 危险 scheme（javascript: / vbscript: / blob: …）。
   * 本文件只补 SVG 特有的三个（见 SVG_EXTRA_DROP）与"块内不发网络请求"这一条。
   * @returns {{ok:boolean, svg:string, reason:string, strips:Array<{kind:string,count:number,reason:string}>, stripped:number}}
   */
  function sanitizeSvg(src) {
    const HL = window.MMHtmlWhitelist || null;
    const strips = [];
    const note = (kind, count, reason) => { if (count > 0) strips.push({ kind: kind, count: count, reason: reason }); };
    const done = (ok, svg, reason) => ({
      ok: ok, svg: svg, reason: reason || '', strips: strips,
      stripped: strips.reduce((a, s) => a + s.count, 0)
    });
    let s = String(src == null ? '' : src);

    /* ① 注释：注释里可以藏标签，逐标签扫描会被绕过（`<!- -<script>` 这类）⇒ 先整段删 */
    const cmt = (s.match(/<!--[\s\S]*?-->/g) || []).length;
    s = s.replace(/<!--[\s\S]*?-->/g, '');
    note('comment', cmt, '注释（可能藏着标签，逐标签扫描会被绕过）');

    /* ② DOCTYPE / ENTITY：实体展开与外部实体（XXE）都在这一档 */
    const dt = (s.match(/<!\s*(?:DOCTYPE|ENTITY)/gi) || []).length;
    s = s.replace(/<!\s*(?:DOCTYPE|ENTITY)[\s\S]*?>/gi, '');
    note('doctype', dt, 'DOCTYPE / ENTITY 声明');

    /* ③ 整棵子树剥掉：SVG 特有的 + 共享表的（**不抄第二份名单**）。
     * ⚠️ **必须把根 `svg` 从共享表里摘出来**：`DROP_SUBTREE_TAGS` 是给**HTML 片段**用的，那里
     *    内联 `<svg>` 被当作"不该出现的脚本宿主"整棵删掉；而我们这里处理的片段**本身就是** svg
     *    （它是块的正文）⇒ 根必须留，它**下面**的危险元素照样由同一张表 + `SVG_EXTRA_DROP` 剥掉。
     *    这不是"放宽口径"，是"根不算子树"——判据见 selftest S36/S37（剥掉 script 但保住 svg）。
     *    同理 `title`/`style` 仍按共享表剥（SVG 的 `<title>` 只是个 tooltip，剥了不丢语义数据）。 */
    const SVG_ROOT_KEEP = ['svg'];
    /* ⑧-b 受控 `@keyframes`（卡 tmw5049m9 第 2 条）：先把 `<style>` 抽出来，等 dropTags 跑完
     * 再把**消毒过**的样式放回去。口径（三条，缺一条就等于放了 CSS 注入面）：
     *   ① 整段只许是 `@keyframes 名字 { … }` 序列（别的规则一律不收，`@import` 自然进不来）；
     *   ② 关键帧选择器只许 `from` / `to` / `NN%`；
     *   ③ 声明只许值安全的动画属性（transform/opacity/fill/stroke/…），值里不许 `url(` / `expression(` / `@import`。
     * 放回去的是**重建后的字符串**，不是原文（原文可能夹带 `}` 逃逸）。 */
    const styleTokens = [];
    s = s.replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, function (all, css) {
      styleTokens.push(css);
      return '@@MMSTYLE' + (styleTokens.length - 1) + '@@';
    });
    const sanitizeKeyframes = function (css) {
      const out = [];
      const src = String(css || '').replace(/\/\*[\s\S]*?\*\//g, '');
      /* 手写花括号配对：`@keyframes x { from { … } to { … } }` 里有嵌套花括号，
       * 用非贪婪正则会在**第一个** `}` 就截断（把 from 的体当成整段）—— 这是一次真实踩坑。 */
      let i = 0;
      while (i < src.length) {
        const at = src.indexOf('@keyframes', i);
        if (at < 0) break;
        if (src.slice(i, at).trim().length) return { ok: false, css: '', reason: '样式里出现 @keyframes 之外的规则（含 @import）' };
        const rest = src.slice(at + '@keyframes'.length);
        const head = /^\s*([A-Za-z_][-\w]*)\s*\{/.exec(rest);
        if (!head) return { ok: false, css: '', reason: '关键帧名字不合法' };
        let j = at + '@keyframes'.length + head[0].length;
        let depth = 1;
        const bodyStart = j;
        while (j < src.length && depth > 0) {
          if (src[j] === '{') depth++;
          else if (src[j] === '}') depth--;
          j++;
        }
        if (depth !== 0) return { ok: false, css: '', reason: '关键帧花括号不配对' };
        const bodyRules = src.slice(bodyStart, j - 1);
        const frames = [];
        const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
        let r;
        let okBody = true;
        while ((r = ruleRe.exec(bodyRules))) {
          const sel = r[1].trim();
          if (!/^(from|to|\d{1,3}%)$/i.test(sel)) { okBody = false; break; }
          const decls = [];
          for (const d of r[2].split(';')) {
            const t = d.trim();
            if (!t) continue;
            const c = t.indexOf(':');
            if (c < 0) { okBody = false; break; }
            const prop = t.slice(0, c).trim().toLowerCase();
            const val = t.slice(c + 1).trim();
            const SAFE_PROP = /^(transform|transform-origin|opacity|fill|fill-opacity|stroke|stroke-width|stroke-opacity|r|x|y|cx|cy|offset-path|offset-distance)$/;
            if (!SAFE_PROP.test(prop)) { okBody = false; break; }
            if (/url\s*\(|expression\s*\(|@import/i.test(val)) { okBody = false; break; }
            decls.push(prop + ': ' + val);
          }
          if (!okBody) break;
          frames.push(sel + ' { ' + decls.join('; ') + ' }');
        }
        if (!okBody || !frames.length) return { ok: false, css: '', reason: '关键帧里有白名单外的选择器/属性/值' };
        out.push('@keyframes ' + head[1] + ' { ' + frames.join(' ') + ' }');
        i = j;
      }
      if (src.slice(i).trim().length) return { ok: false, css: '', reason: '样式里出现 @keyframes 之外的规则（含 @import）' };
      if (!out.length) return { ok: false, css: '', reason: '样式里没有可放行的 @keyframes' };
      return { ok: true, css: out.join('\n') };
    };
    /* ⑧-c **受限选择器**（2026-11-06 · P2/M2）：只放行 @keyframes 的话，块里没有任何地方能挂
     * `animation:` ⇒ CSS 动画等于跑不起来（真帧读数：`<style>` 整段被剥、computed animationName=none）。
     * 只认一种规则：`#id` / `.class` 选择器 + 只含 animation-* 声明，且
     *   · 值里禁 `url(` / `expression(` / `@import` / `<` `>`；
     *   · `animation` / `animation-name` 里的名字必须是**本段 @keyframes 里出现过的**；
     *   · 放回去的是**重建后的字符串**，不是原文。别的规则一律整段拒。 */
    const sanitizeMotionRules = function (css, kfNames) {
      const src = String(css || '').replace(/\/\*[\s\S]*?\*\//g, '');
      const RULE = /([#.][A-Za-z_][-\w]*)\s*\{([^{}]*)\}/g;
      const ANIM_PROPS = /^(animation|animation-name|animation-duration|animation-delay|animation-iteration-count|animation-direction|animation-fill-mode|animation-timing-function|animation-play-state)$/;
      const out = [];
      let m;
      let last = 0;
      while ((m = RULE.exec(src))) {
        if (src.slice(last, m.index).trim().length) return { ok: false, css: '', reason: '选择器规则之外还有别的东西' };
        const sel = m[1];
        const decls = [];
        for (const d of m[2].split(';')) {
          const t = d.trim();
          if (!t) continue;
          const c = t.indexOf(':');
          if (c < 0) return { ok: false, css: '', reason: '声明缺冒号' };
          const prop = t.slice(0, c).trim().toLowerCase();
          const val = t.slice(c + 1).trim();
          if (!ANIM_PROPS.test(prop)) return { ok: false, css: '', reason: '只许 animation-* 声明（收到 ' + prop + '）' };
          if (/url\s*\(|expression\s*\(|@import|[<>]/i.test(val)) return { ok: false, css: '', reason: '值里有危险片段' };
          if (prop === 'animation-name' || prop === 'animation') {
            const named = val.split(/\s+/).filter((x) => /^[A-Za-z_][-\w]*$/.test(x) && kfNames.indexOf(x) >= 0);
            if (!named.length) return { ok: false, css: '', reason: 'animation 引用的名字不在本段 @keyframes 里（' + val + '）' };
          }
          decls.push(prop + ': ' + val);
        }
        if (!decls.length) return { ok: false, css: '', reason: '空规则' };
        out.push(sel + ' { ' + decls.join('; ') + ' }');
        last = m.index + m[0].length;
      }
      if (src.slice(last).trim().length) return { ok: false, css: '', reason: '选择器规则之外还有别的东西' };
      if (!out.length) return { ok: false, css: '', reason: '没有可放行的选择器规则' };
      return { ok: true, css: out.join('\n') };
    };
    const styleKept = [];
    styleTokens.forEach(function (css, i) {
      let r = sanitizeKeyframes(css);
      if (!r.ok) {
        /* 纯 @keyframes 拒了 ⇒ 试"@keyframes + 受限选择器"：先消毒 @keyframes 段，再对剩下的跑选择器白名单 */
        const kfOnly = [];
        const rest = String(css || '').replace(/@keyframes\s+([A-Za-z_][-\w]*)\s*\{[\s\S]*?\}\s*\}/g, function (all) {
          const one = sanitizeKeyframes(all);
          if (one.ok) { kfOnly.push(one.css); return ''; }
          return all;
        });
        if (kfOnly.length) {
          const names = (kfOnly.join('\n').match(/@keyframes\s+([A-Za-z_][-\w]*)/g) || [])
            .map(function (x) { return x.replace(/@keyframes\s+/, ''); });
          const mv = sanitizeMotionRules(rest, names);
          if (mv.ok) r = { ok: true, css: kfOnly.join('\n') + '\n' + mv.css };
        }
      }
      if (r.ok) styleKept.push(r.css); else note('style:keyframes', 1, r.reason);
      s = s.replace('@@MMSTYLE' + i + '@@', '');
    });
    const dropTags = SVG_EXTRA_DROP.concat(
      (HL && Array.isArray(HL.DROP_SUBTREE_TAGS))
        ? HL.DROP_SUBTREE_TAGS.filter((t) => SVG_EXTRA_DROP.indexOf(t) < 0 && SVG_ROOT_KEEP.indexOf(t) < 0)
        : []
    );
    dropTags.forEach((tag) => {
      const pair = new RegExp('<' + tag + '\\b[\\s\\S]*?</' + tag + '\\s*>', 'gi');
      const self = new RegExp('<' + tag + '\\b[^>]*?/?>', 'gi');
      let n = 0;
      s = s.replace(pair, () => { n++; return ''; });
      s = s.replace(self, () => { n++; return ''; });          // 自闭合 / 没配对的残留
      note('tag:' + tag, n, '危险或不支持的元素（整棵子树剥掉）');
    });

    /* ④ 事件属性 `on*=`（含 `<svg onload=…>`）：**按前缀判**，不枚举 */
    const ev = s.match(/(^|[\s"'\/])on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi) || [];
    s = s.replace(/(^|[\s"'\/])on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '$1');
    note('attr:on*', ev.length, '事件属性（能跑 JS）');

    /* ⑤ 引用地址：`href` / `xlink:href` / `src`。危险 scheme 与**远程引用**都要剥
     *   （块内不发网络请求：一个文档片段不该在打开项目时去连外网）。 */
    let urlBad = 0;
    s = s.replace(/\b(href|xlink:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi, function (all, name, dq, sq, uq) {
      const val = dq !== undefined ? dq : (sq !== undefined ? sq : uq);
      const v = String(val == null ? '' : val).trim();
      let why = '';
      if (/^\s*javascript\s*:/i.test(v) || /^\s*vbscript\s*:/i.test(v) || /^\s*blob\s*:/i.test(v)) why = '危险 scheme';
      else if (/^data:/i.test(v) && !/^data:image\//i.test(v)) why = 'data: 但不是图片';
      else if (/^https?:\/\//i.test(v)) why = '远程引用（块内不发网络请求）';
      else if (HL && typeof HL.classifyUrl === 'function') {
        const r = HL.classifyUrl(v, 'img', 'render');
        if (r && r.ok === false) why = 'URL 判据拦下：' + (r.reason || r.code || '');
      }
      if (!why) return all;
      urlBad++;
      return name + '=""';
    });
    note('url', urlBad, '引用地址被剥（危险 scheme / 远程引用）');

    /* ⑥ `style` 里的 `expression(...)`（老 IE 的 CSS 表达式洞）：整段删掉，其余样式保留 */
    let styleBad = 0;
    s = s.replace(/style\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, function (all, dq, sq) {
      const v = String(dq !== undefined ? dq : sq);
      const cleaned = v.replace(/expression\s*\([^)]*\)/gi, '');
      if (cleaned === v) return all;
      styleBad++;
      return 'style="' + cleaned + '"';
    });
    note('style', styleBad, 'style 里的 expression()');

    /* ⑦ 任意属性里的 `url(...)` 指向危险 scheme（`fill="url(javascript:…)"` 这类侧门）。
     *    `url(#grad)` 这类**合法**的引用必须留（SVG 渐变全靠它）⇒ 只剥危险 scheme 那几个。 */
    let urlFnBad = 0;
    s = s.replace(/=\s*("([^"]*)"|'([^']*)')/g, function (all, q, dq, sq) {
      const v = String(dq !== undefined ? dq : sq);
      if (!/url\s*\(/i.test(v)) return all;
      const cleaned = v.replace(/url\(\s*['"]?\s*(?:javascript|vbscript|blob)\s*:[^)]*\)/gi, '');
      if (cleaned === v) return all;
      urlFnBad++;
      const quote = q.charAt(0);
      return '=' + quote + cleaned + quote;
    });
    note('url()', urlFnBad, '属性里的 url() 指向危险 scheme');

    /* ⑧ SMIL 放行（白名单）：只认这 5 个动画元素 + 每个元素上的最小属性集。
     *   为什么要有这一档：SVG 是"能跑 SMIL 动画"的宿主，`<animate>` 家族本身不跑 JS，但
     *   ① 未在白名单里的动画元素（`animateColor` / 未来新标签）没有任何理由放进来；
     *   ② 属性面同样要收：`onbegin` 已由 ④ 剥掉，但 `begin="foo.click"` 这类事件挂钩、
     *      以及自定义 `data-*` / 未知属性都只会扩大攻击面。放行集之外的**逐属性剥**，
     *      并在 `strips[]` 里逐项记账（`smil:tag:<名>` / `smil:attr:<名>`），不只打 console。 */
    const SMIL_TAGS = { animate: 1, animateTransform: 1, animateMotion: 1, set: 1, mpath: 1 };
    const SMIL_ATTR = {
      attributeName: 1, attributeType: 1, from: 1, to: 1, by: 1, values: 1,
      dur: 1, begin: 1, end: 1, repeatCount: 1, repeatDur: 1, restart: 1, min: 1, max: 1,
      fill: 1, calcMode: 1, keyTimes: 1, keySplines: 1, keyPoints: 1,
      additive: 1, accumulate: 1, path: 1, rotate: 1, origin: 1, type: 1,
      href: 1, 'xlink:href': 1
    };
    const smilTagBad = {};
    let smilUrlBad = 0;
    s = s.replace(/<(animate[A-Za-z]*|set|mpath)\b([^>]*?)(\/?)>/gi, function (all, name, attrs, selfClose) {
      if (!SMIL_TAGS[name]) {
        smilTagBad[name] = (smilTagBad[name] || 0) + 1;
        return '';
      }
      let attrBad = 0;
      const kept = String(attrs).replace(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/g, function (m, an, av) {
        if (SMIL_ATTR[an]) return m;
        attrBad++;
        return '';
      }).replace(/\s{2,}/g, ' ');
      /* 【tmw5asmk7】SMIL 也能"指向 URL"：`<animate attributeName="href" to="javascript:…">`、
       * 或 `to`/`values` 里带危险 scheme —— 白名单只保证"属性名合法"，**值**仍要过危险 scheme 检查
       * （实测：旧实现原样放行，输出里能搜到 javascript:）。命中就整元素剥掉并记账。 */
      const targetHref = /attributeName\s*=\s*["']\s*(?:xlink:)?href\s*["']/i.test(attrs);
      const danger = /(?:javascript|vbscript|data)\s*:/i.test(attrs);
      if (targetHref || danger) {
        smilUrlBad++;
        return '';
      }
      if (attrBad) note('smil:attr', attrBad, '动画元素上的非白名单属性（已逐项剥）');
      return '<' + name + kept + selfClose + '>';
    });
    Object.keys(smilTagBad).forEach(function (t) { note('smil:tag:' + t, smilTagBad[t], '不在 SMIL 白名单里的动画元素'); });
    note('smil:url', smilUrlBad, 'SMIL 指向 href 或带危险 scheme（整元素已剥）');

    /* ⑧-b 把放行的 @keyframes 放回 `<svg>` 末尾（**只放重建过的字符串**） */
    if (styleKept.length) {
      s = s.replace(/<\/svg\s*>/i, '<style>' + styleKept.join('\n') + '</style></svg>');
    }

    /* ⑦ 形状校验（**失败要能说清原因**，不许静默空白） */
    const body = s.trim();
    if (!/^<svg[\s>]/i.test(body)) return done(false, '', '不是 <svg> 开头的片段');
    if (!/<\/svg\s*>/i.test(body)) return done(false, '', '<svg> 没有闭合');

    if (strips.length) {
      try { console.warn('[embed] 内嵌 SVG 剥掉了：' + strips.map((x) => x.kind + '×' + x.count).join('、')); }
      catch (e) { /* 没有 console 也不影响判定 */ }
    }
    return done(true, body, '');
  }

  /* ---------------- 渲染 ---------------- */

  /** 便宜的签名（避免每次布局都重解析 SVG）：kind|w|h|内容签名的 djb2 散列 + 长度。
   *  `info.sig` 是**内容**（svg ⇒ src；layered ⇒ 层/条目/标题），`sigOf` 只负责把它们拼进一个短串。 */
  function sigOf(info) {
    const body = info.ok ? (info.sig || info.src || '') : (info.reason || '');
    /* `collapsed` **必须进签名**：它只改"画法/尺寸"、不改 layers，漏了它就会
     * "点了展开但块还是摘条"（签名没变 ⇒ syncBlocks 认为块没变、不重建）。 */
    const s = info.kind + '|' + info.w + '|' + info.h + '|' + (info.collapsed ? 'C' : 'E') + '|' + body;
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36) + ':' + s.length;
  }

  /* ================= kind:'mermaid' 的**异步**渲染（唯一实现） =================
   * 口径（2026-11-23，F-027 最后一块）：
   *   · **加载器不在这里**：`MM.mdLoadMermaid` 是 `renderer/app-md.js` 的 `loadMermaid()`（唯一实现，
   *     内含 `initialize({securityLevel:'strict', startOnLoad:false})`）。本文件只**调**它，
   *     一个字节的加载逻辑都不写第二份 —— 两处加载器必然会漂（安全档位/超时/路径各说各话）。
   *   · **一次渲染 = 一次记账**（`mermaidRuns[节点 id]`）：相位（pending/ok/fail）、块尺寸、
   *     改了几次尺寸（`sizeUpdates`，判据 ② 读它证明"只改一次"）、失败原因、源行数。
   *   · **结果只写进"还算数"的那个块**：块已被新签名替换 / 嵌入被删 / 节点没了 ⇒ 丢掉这次结果
   *     （否则会把一个已经摘掉的死元素改成"渲染成功"，而那一次渲染的代价白花、读数还骗人）。
   *   · **失败走既有语义**：`body` 写「渲染失败：原因」+ `data-embed-error="1"`（与 svg/layered 同一条），
   *     并且**不**把块变空白。 */
  let mermaidSeq = 0;
  const mermaidRuns = Object.create(null);
  /* 实测尺寸还有一份**按 embed 对象**的索引（`WeakMap`）：
   * 为什么需要两份（缺一份就有一处读不到）：
   *   · `renderSizeOf(node)` —— 拿到的是**节点**（有 id）⇒ 走 `mermaidRuns[id]`；
   *   · `renderer/viewport-cull.js` 的 `nodeBoxOf` 传的是 **`node.data.embed` 对象本身**
   *     （那边为了省校验、只读 `w/h`，刻意不传节点）⇒ 没有 id 可查。
   * 两份都指向**同一次渲染的结果**（都在 `applyRenderedSize` 那一处写），所以不会各说各话；
   * `WeakMap` 的键是那个 embed 对象 ⇒ 数据一换（`setNodeEmbed` 每次建新对象）旧条目自己就没用了，
   * 不需要"谁在什么时候清缓存"的记账。 */
  const measuredByEmbed = (typeof WeakMap === 'function') ? new WeakMap() : null;

  /* ================= 【2026-11-24】"这块的尺寸是用户定的"记账（改尺寸那条路） =================
   * 为什么需要一份**独立于 `mermaidRuns`** 的记账：用户拖右下角把手改完尺寸之后，数据 `w/h` 已经
   * 是用户要的尺寸，而 `mermaid` 的异步渲染会在完成时按 SVG 自然尺寸再改一次 DOM ⇒
   * **必须有一处**记得"这一块是用户定的尺寸"，否则"拖好 → 异步完成 → 打回原形"。
   *
   * 两份索引（与 `measuredByEmbed` 同一套"两份"的理由）：
   *   · `userSizedByEmbed`（`WeakMap`，键 = 那个 `embed` 对象）—— `renderSizeOf(node)` 与
   *     `viewport-cull` 的"只给 embed 对象"那条路都能读；对象一换（`setNodeEmbed` 每次建新对象）
   *     旧条目自己就没用了；
   *   · `userSizedById`（键 = 节点 id）—— 收纳态切换（`toggleEmbedCollapsed`）也会造新对象，
   *     只认对象就会在"收起再展开"之后把用户尺寸丢掉。**判据加一道交集**：
   *     只有"盘上 `w/h` 仍是记录下来的那个尺寸（且 `kind` 没变）"才算数 —— 这样
   *     "换了一个尺寸完全不同的块"时旧记录会**自己作废**（不会报出一个过时的尺寸）。 */
  const userSizedByEmbed = (typeof WeakMap === 'function') ? new WeakMap() : null;
  const userSizedById = Object.create(null);

  /** 这一份入参的节点 id（节点 / `node.data` / embed 都给得出空串） */
  function nodeIdOf(x) {
    if (!x || typeof x !== 'object') return '';
    return (x.id !== undefined && x.id !== null) ? String(x.id) : '';
  }

  /** 记下"用户用把手定过尺寸"（**唯一写入点**：`endBlockResize` 写完数据之后调一次） */
  function noteUserSize(nodeId, embedObj, w, h) {
    if (!(w > 0) || !(h > 0)) return;
    const rec = {
      w: Math.round(w), h: Math.round(h),
      kind: (embedObj && typeof embedObj.kind === 'string') ? embedObj.kind : ''
    };
    if (userSizedByEmbed && embedObj && typeof embedObj === 'object') {
      userSizedByEmbed.set(embedObj, { w: rec.w, h: rec.h });
    }
    if (nodeId) userSizedById[String(nodeId)] = rec;
  }

  /** 用户定过的尺寸（**只读**）：`{w,h}` / null。命中条件见上面那段注释。 */
  function userSizeOf(x) {
    const raw = rawEmbedOf(x);
    if (!raw) return null;
    if (userSizedByEmbed) {
      const m = userSizedByEmbed.get(raw);
      if (m && m.w > 0 && m.h > 0) return { w: m.w, h: m.h };
    }
    const id = nodeIdOf(x);
    if (!id) return null;
    const rec = userSizedById[id];
    if (!rec) return null;
    const sz = blockSizeOf(raw);
    if (rec.w !== sz.w || rec.h !== sz.h) { delete userSizedById[id]; return null; }  // 数据换了 ⇒ 旧记录作废
    if (rec.kind && raw.kind && rec.kind !== raw.kind) { delete userSizedById[id]; return null; }
    return { w: rec.w, h: rec.h };
  }

  /** 块元素是不是**还挂在它原处**（= 这次渲染还算数）。
   *  判据不看 `document`（视口裁剪会把宿主整棵子摘下来，那时块**仍然有效**，只是暂时不在文档里）：
   *  只看"它自己的父元素当前的块还是它"。 */
  function stillMounted(el) {
    if (!el || !el.parentNode) return false;
    const host = el.parentNode;
    if (!host.querySelector) return true;
    return host.querySelector('.' + BLOCK_CLASS) === el;
  }

  const clampPx = (v, lo, hi) => Math.round(Math.min(hi, Math.max(lo, v)));

  /** 从**实际渲染出来的 SVG** 里读自然尺寸（`{w,h}`；读不出 ⇒ 两个 0）。
   *  为什么按这个顺序读（mermaid 12.x 的产物形态，见 `renderer/vendor/MERMAID-INTERNALS.md`）：
   *    · `viewBox` 是**图的坐标系**（几乎总在，且与缩放无关）—— 首选；
   *    · `style="max-width: 471.5px"` 是 mermaid 算出来的"这张图想要多宽"—— 有它就用它，
   *      高度按 viewBox 的宽高比换算（否则一张横图会被压扁）；
   *    · `width/height` 属性最后兜底（mermaid 常写 `100%`，那就读不出数字 ⇒ 自然回落到 viewBox）。
   *  ⚠️ 属性名前面必须带"词边界"：`stroke-width="1"` 里的 `width` **不能**被当成根元素的宽。 */
  function svgNaturalSize(svg) {
    const s = String(svg == null ? '' : svg);
    /* ⚠️ **只解析根 `<svg …>` 这一个开标签**：整串里还有子元素的 `width="10"`（rect 之类），
     * 在整串上正则会把第一眼看到的那个当成根元素的宽 —— 那正是"块变成 10×10"的坏法（本批实测踩到）。 */
    const openTag = (/<svg\b[^>]*>/i.exec(s) || [''])[0];
    let vbW = 0, vbH = 0;
    const vb = /viewbox\s*=\s*["']\s*([-\d.]+)[\s,]+([-\d.]+)[\s,]+([-\d.]+)[\s,]+([-\d.]+)\s*["']/i.exec(openTag);
    if (vb) { vbW = Number(vb[3]); vbH = Number(vb[4]); }
    const attrNum = (name) => {
      const re = new RegExp('(?:^|[\\s"\'])' + name + '\\s*=\\s*["\']\\s*([\\d.]+)\\s*(?:px)?\\s*["\']', 'i');
      const m = re.exec(openTag);
      return m ? Number(m[1]) : 0;
    };
    let w = attrNum('width'), h = attrNum('height');
    const mw = /max-width\s*:\s*([\d.]+)\s*px/i.exec(openTag);
    if (mw && Number(mw[1]) > 0) {
      const want = Number(mw[1]);
      h = (vbW > 0 && vbH > 0) ? (want * vbH / vbW) : (h || want * 0.6);
      w = want;
    }
    if (!(w > 0) && vbW > 0) w = vbW;
    if (!(h > 0) && vbH > 0) h = vbH;
    return { w: (w > 0 ? w : 0), h: (h > 0 ? h : 0) };
  }

  /** 图的实际尺寸 ⇒ **块**的尺寸（图 + 标题行 + 内边距，再夹进 `LIMITS`）。
   *  读不出尺寸 ⇒ `null`（调用方保持契约默认尺寸，并把原因写进读数 —— 不静默改成 0）。 */
  function mermaidBoxOfSvg(svgText) {
    const nat = svgNaturalSize(svgText);
    if (!(nat.w > 0) || !(nat.h > 0)) return null;
    const F = MERMAID.FRAME;
    return {
      natural: nat,
      w: clampPx(nat.w + F.pad * 2, LIMITS.minW, LIMITS.maxW),
      h: clampPx(nat.h + F.titleH + F.pad * 2, LIMITS.minH, LIMITS.maxH)
    };
  }

  /** **按实际渲染结果改块尺寸**（唯一实现；**只改一次**）。
   *  @param {Element} el 块元素
   *  @param {object} rec 这条渲染记账（`mermaidRuns[节点 id]`）
   *  @param {string} svgText 渲染器吐出来的 SVG
   *  @param {object} [embedRaw] 盘上那个 `node.data.embed` 对象（给 `measuredByEmbed` 记一份，
   *         让"只读 `w/h` 那条路"—— `viewport-cull` 的 `nodeBoxOf` ——也读得到实测尺寸）
   *  @returns {object} 这条渲染记账（`sizeUpdates` 会是 1 或 0）
   *  ⚠️ 只改 **DOM 的 inline 尺寸**，不改数据：`embed.w/h` 是**盘上的契约尺寸**，
   *     渲染层没有写盘权（纪律④），也不能因为"打开一个项目"就把项目标脏。 */
  /* 【tmwkrlfbm】**块异步撑大之后必须重排一次**：jsMind 的树线画在 canvas 上，
   * 只在 layout()/relayout() 时重画；mermaid 是异步渲染，块撑大时没有任何 re-layout ⇒ 线头
   * 停在**旧的小盒子**上（老板："连线和它本体不匹配，连在了空处"）。
   * 这里用同一 tick 合并：多个块在同一帧完成也只重排一次。 */
  let embedRelayoutTimer = null;
  /* 【tmwlgpqxk】块尺寸的"兜底观察"：任何让块变大变小的事（异步渲染完成、主题重渲染、
   * 字体/图片落定、用户拖拽把手）都会触发 ⇒ 作废尺寸缓存 + 合并重排一次，树线跟着重画。
   * 用 ResizeObserver 而不是再撒一堆显式调用：块变尺寸的入口太多，漏一个就是一个"线连在空处"。 */
  let blockResizeObserver = null;
  /** 【tmwlgpqxk】把所有"块比节点盒大"的节点盒撑到块尺寸（绝对定位的块不会被 expand_size 量进父盒） */
  function syncHostToBlocks() {
    var jm = (MM.state && MM.state.jm) || null;
    if (!jm) return 0;
    var host = (jm.view && jm.view.e_panel) || document.getElementById('jsmind_container');
    if (!host || !host.querySelectorAll) return 0;
    var fixed = 0;
    var nodes = host.querySelectorAll('jmnode[nodeid]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var blk = el.querySelector ? el.querySelector('.mm-embed-block') : null;
      if (!blk) continue;
      var id = el.getAttribute('nodeid');
      var node = MM.adapter && MM.adapter.getNode ? MM.adapter.getNode(jm, id) : null;
      var v = node && node._data && node._data.view;
      if (!v) continue;
      var bw = blk.offsetWidth || 0, bh = blk.offsetHeight || 0;
      if (!bw || !bh) continue;
      var grew = false;
      if (bw > (v.width || 0) + 1) { v.width = bw; grew = true; }
      if (bh > (v.height || 0) + 1) { v.height = bh; grew = true; }
      if (grew) fixed += 1;
    }
    return fixed;
  }
  MM.syncHostToBlocks = syncHostToBlocks;
  function observeBlockSize(el) {
    if (!el || typeof ResizeObserver !== 'function') return;
    try {
      if (!blockResizeObserver) {
        blockResizeObserver = new ResizeObserver(function () {
          /* 回调里**只**作废缓存 + 合并重排：改尺寸会再触发 ResizeObserver ⇒ 自激（实测把 open 卡到 41s）。
           * 尺寸对齐统一由 embedSyncBlocks 末尾那次 syncHostToBlocks 收口。 */
          try { if (MM.invalidateNodeSizes) MM.invalidateNodeSizes(); } catch (e) { }
          scheduleEmbedRelayout();
        });
      }
      blockResizeObserver.observe(el);
    } catch (e) { /* 观察不上就退回既有显式路径 */ }
  }
  function scheduleEmbedRelayout() {
    if (embedRelayoutTimer) return;
    const run = function () {
      embedRelayoutTimer = null;
      try { if (MM.embedRequestLayout) MM.embedRequestLayout(); } catch (e) { /* 重排失败不影响块 */ }
    };
    embedRelayoutTimer = (typeof setTimeout === 'function') ? setTimeout(run, 0) : 0;
  }
  function applyRenderedSize(el, rec, svgText, embedRaw) {
    if (!el || !el.style) return rec;
    const box = mermaidBoxOfSvg(svgText);
    if (!box) {
      rec.natural = null;
      rec.sizedBy = 'data';
      if (!rec.reason) rec.reason = 'svg 里没有尺寸信息（viewBox / max-width / width+height 都没有）⇒ 块尺寸保持契约默认值';
      if (el.setAttribute) el.setAttribute('data-mm-embed-sizefrom', 'data');
      return rec;
    }
    rec.natural = box.natural;
    /* ★【2026-11-24】用户用右下角把手定过尺寸 ⇒ **一个字节都不改**（否则"拖好尺寸 → 异步渲染完成
     * → 被打回原形"，正是任务书第 3 条点名要防的那一种）。只把自然尺寸记进读数备用；
     * `sizeUpdates` 保持 0 —— 这一次确实**没有**写 DOM 尺寸，"改了几次"的读数不能撒谎。 */
    const userSize = userSizeOf(embedRaw);
    if (userSize) {
      rec.sizedBy = 'user';
      rec.w = userSize.w; rec.h = userSize.h;
      if (el.setAttribute) {
        el.setAttribute('data-mm-embed-sizefrom', 'user');
        el.setAttribute('data-mm-mermaid-size', userSize.w + 'x' + userSize.h);
      }
      return rec;
    }
    if (rec.sizeUpdates > 0) return rec;                 // ★ 只改一次（重复完成不再动 DOM）
    el.style.width = box.w + 'px';
    el.style.height = box.h + 'px';
    /* 【tmwkrlfbm】块把节点撑大之后，**节点尺寸缓存必须作废**： 现在读的是
     *  的缓存（只在 jsMind relayout 时失效），而块渲染完成不会触发 relayout ⇒
     * 边会按**旧的（小的）节点盒子**算端点 ⇒ 线头落在空处（老板报的 kn-ipv4 就是这条）。
     * 作废后，下面  的那次重路由就能量到新尺寸。 */
    try { if (MM.invalidateNodeSizes) MM.invalidateNodeSizes(); } catch (e) { /* 作废失败不影响渲染 */ }
    scheduleEmbedRelayout();   /* 块把节点撑大了 ⇒ 请 jsMind 重排一次（树线跟着重画） */
    rec.w = box.w; rec.h = box.h; rec.sizeUpdates = 1;
    rec.sizedBy = 'render';
    if (measuredByEmbed && embedRaw && typeof embedRaw === 'object') {
      measuredByEmbed.set(embedRaw, { w: box.w, h: box.h });
    }
    if (el.setAttribute) {
      el.setAttribute('data-mm-embed-sizefrom', 'render');
      el.setAttribute('data-mm-mermaid-size', box.w + 'x' + box.h);
    }
    return rec;
  }

  /** 块的**实测尺寸**（只读）：`{w,h}` / null。给 `renderSizeOf` 用（收纳态/未渲染时不算）。
   *  为什么要有它：异步改完尺寸以后，"画出来的盒子"和"数据尺寸"就不一样了 ——
   *  视口裁剪的虚拟几何读的是 `renderSizeOf`，不跟上的话裁剪窗口会按旧尺寸算（摘/挂时机错）。 */
  function measuredSizeOf(x) {
    const raw = rawEmbedOf(x);
    if (!raw) return null;
    /* ① 按 embed 对象（裁剪层传的就是这个对象）—— 与 ② 是同一次渲染写下的同一份数 */
    if (measuredByEmbed && measuredByEmbed.has(raw)) {
      const m = measuredByEmbed.get(raw);
      if (m && m.w > 0 && m.h > 0) return { w: m.w, h: m.h };
      return null;
    }
    /* ② 按节点 id（`renderSizeOf(node)` 这条路） */
    const id = (x && x.id !== undefined && x.id !== null) ? String(x.id) : '';
    const rec = id ? mermaidRuns[id] : null;
    if (!rec || rec.phase !== 'ok' || rec.sizeUpdates < 1) return null;
    if (!(rec.w > 0) || !(rec.h > 0)) return null;
    return { w: rec.w, h: rec.h };
  }

  /** 读数（只读）：`{ [节点 id]: {phase,w,h,natural,sizeUpdates,lines,reason,at} }` */
  function mermaidReadout() {
    const out = {};
    for (const id in mermaidRuns) {
      const r = mermaidRuns[id];
      out[id] = {
        phase: r.phase, w: r.w, h: r.h,
        natural: r.natural ? { w: r.natural.w, h: r.natural.h } : null,
        sizeUpdates: r.sizeUpdates, sizedBy: r.sizedBy || 'data',
        lines: r.lines, reason: r.reason, at: r.at
      };
    }
    return out;
  }

  /** 启动一次 mermaid 渲染（**块已经挂到宿主之后**调；异步，返回记账对象）。
   *  @param {object} node 宿主节点（只有 id 会被用到）
   *  @param {object} info `embedOf()` 的结果（`src` / `size`）
   *  @param {Element} el 块元素
   *  @param {Element} body 块体（渲染成功时 SVG 落到这里）
   */
  /* 【tmwkq1qul】**mermaid 渲染串行闸**：每个块的  都是 CPU 密集 + 强制排版，
   * comnet 有 5 个 mermaid 块，同时开工 ⇒ 主线程被按住十几秒（实测：渲染完成后页面仍无法响应 CDP），
   * 用户看到的就是「有块一直显示 渲染中…」。改成**一次只跑一个**，块与块之间让出一帧，
   * 于是第一块很快出图、后面的逐块补上（观感从卡住变成陆续出来）。 */
  var mermaidGate = Promise.resolve();
  const YIELD_MS = 24;

  function queueMermaid(node, info, el, body) {
    const id = (node && node.id !== undefined && node.id !== null) ? String(node.id) : '';
    const token = ++mermaidSeq;
    const rec = {
      phase: 'pending', w: info.size.w, h: info.size.h, natural: null,
      sizeUpdates: 0, sizedBy: 'data', reason: '', lines: mermaidLineCount(info.src), at: Date.now()
    };
    mermaidRuns[id] = rec;
    /* 主题重渲染要用到这一轮的入参与落点（只存引用，不复制数据） */
    rec.node = node; rec.info = info; rec.el = el; rec.body = body;
    const alive = () => (mermaidRuns[id] === rec && stillMounted(el));
    const fail = (why) => {
      const reason = String(why == null ? '' : why).split(/\r?\n/).map((x) => x.trim()).filter(Boolean)[0] || '未知原因';
      rec.phase = 'fail'; rec.reason = reason;
      if (body) {
        /* 与 svg/layered 的失败分支**同一句话、同一个类**（不许另造一种"失败长什么样"） */
        body.className = BLOCK_CLASS + '-body ' + BLOCK_CLASS + '-body-fail';
        body.innerHTML = '';
        body.textContent = '渲染失败：' + reason;
      }
      if (el) {
        if (el.setAttribute) {
          el.setAttribute('data-embed-error', '1');
          el.setAttribute('data-mm-mermaid', 'fail');
        }
        if (el.classList) el.classList.add(BLOCK_CLASS + '-fail');
      }
      return rec;
    };
    /* 入口缺失 / 图源超限 ⇒ 立刻可见地失败（**不静默**，也不去请求那 5MB） */
    const loader = (typeof MM.mdLoadMermaid === 'function') ? MM.mdLoadMermaid : null;
    if (!loader) return fail('mermaid 加载入口没载入（缺 MM.mdLoadMermaid）');
    const maxBytes = (MM.mdLimits && MM.mdLimits.maxSrcBytes) || 0;
    if (maxBytes > 0 && String(info.src).length > maxBytes) {
      return fail('图源超过 ' + Math.round(maxBytes / 1024) + ' KB 上限');
    }
    let p = null;
    try { p = loader(); } catch (e) { return fail((e && e.message) || String(e)); }
    let stale = false;
    /* 【tmwkq1qul】走串行闸：把这一块的整条渲染链挂到上一条之后 */
    const runOne = function () { return new Promise(function (res) { setTimeout(res, YIELD_MS); })
      .then(function () { return Promise.resolve(p); }).then(function (m) {
      if (!alive()) { stale = true; return null; }
      if (!m || typeof m.render !== 'function') throw new Error('MM.mdLoadMermaid 返回的对象没有 render()');
      /* 【F-027 体验补齐】浅/深主题跟随：每次渲染前把主题钉进 mermaid 的全局配置。
       * 为什么可以重复 initialize：它是**覆盖式**配置入口（strict 档位每次都重写，安全面不降）；
       * 主题的唯一来源是 `themeNow()`（data-theme > prefers-color-scheme > 亮），见下面那段注释。 */
      if (typeof m.initialize === 'function') {
        try { m.initialize({ startOnLoad: false, securityLevel: 'strict', theme: mermaidThemeName() }); } catch (e) { /* 旧版本没有 theme 也不挡渲染 */ }
      }
      /* mermaid 要求 id 全局唯一；与 app-md.js 的 `mm-mermaid-<seq>` 分开前缀，两处不会撞 */
      return m.render(MERMAID.RENDER_ID_PREFIX + token, String(info.src));
    }).then(function (res) {
      if (stale) return;
      if (!alive()) return;
      const svg = String((res && res.svg) || '');
      if (!svg.trim()) throw new Error('渲染器返回了空 svg');
      if (body) {
        body.className = BLOCK_CLASS + '-body';
        /* mermaid 的产物**直接注入**（与 `renderer/app-md.js` 的正文那条路同一档）：
         * 图源里的 HTML/点击回调由 `securityLevel:'strict'` 禁掉；**消毒管不到 mermaid 自己产出的 DOM**
         * （它一定会插 `<style>`，而 CSP 的 `style-src 'unsafe-inline'` 放行）——
         * 这条已知边界写在 `renderer/vendor/MERMAID-INTERNALS.md` §3，别在这里假装它不存在。 */
        body.innerHTML = svg;
        /* 让 SVG 铺满块体（`.mm-embed-block-body > svg` 已有 max-width/height:100%）：
         * 真 DOM 里 setAttribute 有效；假 DOM 的 innerHTML 只存串 ⇒ 取到 null 就跳过（不判失败）。 */
        const svgEl = (typeof body.querySelector === 'function') ? body.querySelector('svg') : null;
        if (svgEl && svgEl.setAttribute) {
          svgEl.setAttribute('width', '100%');
          svgEl.setAttribute('height', '100%');
        }
      }
      if (res && typeof res.bindFunctions === 'function') {
        try { res.bindFunctions(body); } catch (e) { /* 图内交互非必需（strict 档下本来就少） */ }
      }
      rec.phase = 'ok';
      if (el && el.__mmMermaid) { el.__mmMermaid.svg = svg; }
      if (el && el.setAttribute) el.setAttribute('data-mm-theme', themeNow());
      if (el) {
        if (el.removeAttribute) el.removeAttribute('data-embed-error');
        if (el.setAttribute) el.setAttribute('data-mm-mermaid', 'ok');
        if (el.classList) el.classList.remove(BLOCK_CLASS + '-fail');
      }
      applyRenderedSize(el, rec, svg, info.raw);
      /* 尺寸变了 ⇒ 连线/收据要按**新的**块几何重算一次（不重算 = 线挂在旧边上，收据也在看旧盒子）。
       * 走既有那条节流入口（`MM.edgeScheduleRoute`），不在这里自己算。 */
      if (typeof MM.edgeScheduleRoute === 'function') {
        try { MM.edgeScheduleRoute(0, 'embed-mermaid'); } catch (e) { /* 没有边层也不影响块 */ }
      }
    }); };   /* runOne 结束 */
    mermaidGate = mermaidGate.then(runOne, runOne).catch(function (err) {
      if (mermaidRuns[id] !== rec) return;
      if (!stillMounted(el)) return;
      fail((err && err.message) || String(err));
    });
    return rec;
  }

  /* ================= 【F-027 体验补齐】Mermaid 块的四件事 =================
   * ① 全屏 / 适应窗口（ESC 关闭 + 焦点归还）② 代码 ↔ 图切换 ③ 下载 SVG ④ 浅/深主题跟随。
   *
   * 口径：
   *   · **主题的唯一来源是 `themeNow()`**：显式 override > `<html data-theme>` > `prefers-color-scheme` > light。
   *     本应用现在只有亮色 token 表，所以"跟随"默认落在系统偏好；等主壳接入 `data-theme` 时，
   *     这里**一行都不用改**（MutationObserver 会重渲染）。重渲染走 `queueMermaid` 同一条路。
   *   · 全屏是**只读浮层**：它克隆 SVG，不动块里的那份；关闭时把焦点还给触发按钮（键盘可达）。
   *   · 下载把 SVG 字符串包成 Blob（`image/svg+xml`），文件名 = 节点标题清洗后的 `.svg`。
   *   · 工具条只建在**真渲染**的 mermaid 块上（pending/失败/收纳态不建）；它不参与拖块与选中。 */
  const THEME = { mode: 'auto' };          // 'auto' | 'light' | 'dark'
  let fsState = null;                      // 当前全屏浮层（同一时刻只允许一个）

  function htmlThemeAttr() {
    try {
      const d = (typeof document !== 'undefined') ? document.documentElement : null;
      const v = d && d.getAttribute ? d.getAttribute('data-theme') : null;
      return (v === 'dark' || v === 'light') ? v : '';
    } catch (e) { return ''; }
  }
  function osPrefersDark() {
    try {
      return !!(typeof window !== 'undefined' && window.matchMedia
        && window.matchMedia('(prefers-color-scheme: dark)').matches);
    } catch (e) { return false; }
  }
  function themeNow() {
    if (THEME.mode === 'light' || THEME.mode === 'dark') return THEME.mode;
    return htmlThemeAttr() || (osPrefersDark() ? 'dark' : 'light');
  }
  function mermaidThemeName() { return themeNow() === 'dark' ? 'dark' : 'default'; }

  /** 主题变了 ⇒ 把**已经 ok** 的 mermaid 块按同一份入参重渲染一次（pending/fail 不动）。 */
  function rerenderMermaidAll() {
    for (const id in mermaidRuns) {
      const r = mermaidRuns[id];
      if (!r || r.phase !== 'ok' || !r.el || !r.body || !r.info) continue;
      if (!stillMounted(r.el)) continue;
      try { queueMermaid(r.node || { id: id }, r.info, r.el, r.body); } catch (e) { /* 单块失败不挡其它块 */ }
    }
  }

  /** 把当前主题贴到**所有**块上（不止 mermaid）：深色 token 覆盖的作用域就是 `[data-mm-theme]`。 */
  function applyBlockThemes() {
    try {
      if (typeof document === 'undefined' || !document.querySelectorAll) return 0;
      const els = document.querySelectorAll('.mm-embed-block');
      const t = themeNow();
      for (let i = 0; i < els.length; i++) { if (els[i].setAttribute) els[i].setAttribute('data-mm-theme', t); }
      return els.length;
    } catch (e) { return 0; }
  }

  /** `prefers-reduced-motion` 时把块内 SVG 的 SMIL 停在**第一帧**（不是只暂停在当前帧）：
   *  CSS 的 `animation:none` 管不到 SMIL；`pauseAnimations()` 只停住，可能停在动画中途甚至空白帧。
   *  先 `setCurrentTime(0)` 再暂停 ⇒ 一定落在 `.begin=0` 的首帧，不会白。
   *  读数：`data-mm-smil="paused"` + `data-mm-smil-frame="0"`。 */
  function syncSmilMotion() {
    try {
      if (typeof document === 'undefined' || !document.querySelectorAll) return 0;
      const reduce = !!(typeof window !== 'undefined' && window.matchMedia
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      const svgs = document.querySelectorAll('.mm-embed-block-body svg');
      let n = 0;
      for (let i = 0; i < svgs.length; i++) {
        const svg = svgs[i];
        if (!svg || typeof svg.pauseAnimations !== 'function') continue;
        try {
          if (reduce) {
            if (typeof svg.setCurrentTime === 'function') { try { svg.setCurrentTime(0); } catch (e) { /* 老库不支持 */ } }
            svg.pauseAnimations();
            if (svg.setAttribute) svg.setAttribute('data-mm-smil-frame', '0');
          } else {
            svg.unpauseAnimations();
            if (svg.removeAttribute) svg.removeAttribute('data-mm-smil-frame');
          }
          if (svg.setAttribute) svg.setAttribute('data-mm-smil', reduce ? 'paused' : 'running');
          n++;
        } catch (e) { /* 单个 svg 不支持也不影响其它块 */ }
      }
      return n;
    } catch (e) { return 0; }
  }

  /** 导出用：把 SMIL 暂停在**当前帧**（不回 0），让 `capturePage` 拿到确定的一帧而不是"没画出来"。
   *  只读副作用：不改数据/尺寸；导出方截完再调 `MM.embedResumeSmil()` 恢复。 */
  function freezeSmilFrame() {
    try {
      if (typeof document === 'undefined' || !document.querySelectorAll) return 0;
      const svgs = document.querySelectorAll('.mm-embed-block-body svg');
      let n = 0;
      for (let i = 0; i < svgs.length; i++) {
        const svg = svgs[i];
        if (!svg || typeof svg.pauseAnimations !== 'function') continue;
        try {
          svg.pauseAnimations();
          if (svg.setAttribute) svg.setAttribute('data-mm-smil-shot', '1');
          n++;
        } catch (e) { /* 单个失败不影响其它块 */ }
      }
      return n;
    } catch (e) { return 0; }
  }
  function resumeSmilFrame() {
    try {
      if (typeof document === 'undefined' || !document.querySelectorAll) return 0;
      const reduce = !!(typeof window !== 'undefined' && window.matchMedia
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      if (reduce) return syncSmilMotion();          // 减少动效档：恢复 = 回到首帧并暂停
      const svgs = document.querySelectorAll('.mm-embed-block-body svg');
      let n = 0;
      for (let i = 0; i < svgs.length; i++) {
        const svg = svgs[i];
        if (!svg || typeof svg.unpauseAnimations !== 'function') continue;
        try {
          svg.unpauseAnimations();
          if (svg.removeAttribute) svg.removeAttribute('data-mm-smil-shot');
          n++;
        } catch (e) { /* 单个失败不影响其它块 */ }
      }
      return n;
    } catch (e) { return 0; }
  }

  let themeHooked = false;
  function hookThemeSignals() {
    if (themeHooked || typeof window === 'undefined') return;
    themeHooked = true;
    const reTheme = () => { applyBlockThemes(); rerenderMermaidAll(); syncSmilMotion(); };
    try {
      if (window.matchMedia) {
        const mq = window.matchMedia('(prefers-color-scheme: dark)');
        if (mq && typeof mq.addEventListener === 'function') {
          mq.addEventListener('change', () => { if (THEME.mode === 'auto' && !htmlThemeAttr()) reTheme(); });
        }
        const rm = window.matchMedia('(prefers-reduced-motion: reduce)');
        if (rm && typeof rm.addEventListener === 'function') rm.addEventListener('change', syncSmilMotion);
      }
    } catch (e) { /* 没有 matchMedia 就不跟随系统，不影响其它功能 */ }
    try {
      if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined' && document.documentElement) {
        new MutationObserver((list) => {
          for (const m of list) {
            if (m.type === 'attributes' && m.attributeName === 'data-theme') { reTheme(); return; }
          }
        }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
      }
    } catch (e) { /* 没有 MutationObserver 就只认显式 setEmbedTheme */ }
  }

  /** 只读：当前主题与四件事的状态（判据/调试用；不参与渲染）。 */
  function mermaidUiReadout() {
    let toolbars = 0, codeViews = 0, dark = 0, withSvg = 0;
    try {
      const els = (typeof document !== 'undefined') ? document.querySelectorAll('.mm-embed-block[data-mm-embed="mermaid"]') : [];
      for (let i = 0; i < els.length; i++) {
        const el = els[i];
        if (el.querySelector && el.querySelector('[data-mm-tools="mermaid"]')) toolbars++;
        if (el.getAttribute && el.getAttribute('data-mm-mermaid-view') === 'code') codeViews++;
        if (el.getAttribute && el.getAttribute('data-mm-theme') === 'dark') dark++;
        if (el.__mmMermaid && el.__mmMermaid.svg) withSvg++;
      }
    } catch (e) { /* 无 DOM 时给零读数 */ }
    return {
      theme: themeNow(), mode: THEME.mode,
      toolbars: toolbars, codeViews: codeViews, darkBlocks: dark, renderedBlocks: withSvg,
      fullscreen: !!(fsState && fsState.root)
    };
  }

  /** 切换「代码 ↔ 图」。代码视图是**同一个块体**里换成 `<pre><code>`，不动数据、不动尺寸。 */
  function toggleMermaidCode(el, body) {
    if (!el || !body) return { ok: false, reason: 'block-missing' };
    const st = el.__mmMermaid || (el.__mmMermaid = { src: '', svg: '' });
    const doc = el.ownerDocument || document;
    const btn = (el.querySelector && el.querySelector('[data-mm-act="code"]')) || null;
    if (el.getAttribute('data-mm-mermaid-view') === 'code') {
      body.textContent = '';
      if (st.svg) body.innerHTML = st.svg;
      el.setAttribute('data-mm-mermaid-view', 'diagram');
      if (btn) { btn.textContent = '码'; btn.setAttribute('title', '看 Mermaid 源码'); btn.setAttribute('aria-label', '看源码'); }
      return { ok: true, view: 'diagram' };
    }
    if (!st.svg) {
      if (MM.setStatus) MM.setStatus('图还没渲染好，稍等一下再看源码', true);
      return { ok: false, reason: 'not-rendered' };
    }
    body.textContent = '';
    const pre = doc.createElement('pre');
    pre.className = 'mm-embed-src';
    const code = doc.createElement('code');
    code.textContent = String(st.src || '');
    pre.appendChild(code);
    body.appendChild(pre);
    el.setAttribute('data-mm-mermaid-view', 'code');
    if (btn) { btn.textContent = '图'; btn.setAttribute('title', '看图'); btn.setAttribute('aria-label', '看图'); }
    return { ok: true, view: 'code' };
  }

  function safeFileName(s) {
    return String(s || 'mermaid').replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'mermaid';
  }

  /** 下载当前 SVG。 */
  function downloadSvgText(svgText, name) {
    const text = String(svgText || '');
    if (!text.trim()) return { ok: false, reason: 'empty-svg' };
    try {
      if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
        return { ok: false, reason: 'no-blob-support' };
      }
      const withNs = /<svg\b[^>]*\sxmlns=/i.test(text)
        ? text
        : text.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
      const blob = new Blob([withNs], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = safeFileName(name) + '.svg';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { try { URL.revokeObjectURL(url); a.remove(); } catch (e) { /* 已卸载 */ } }, 1500);
      return { ok: true, bytes: blob.size, file: a.download };
    } catch (e) { return { ok: false, reason: (e && e.message) || String(e) }; }
  }

  function mermaidSvgOf(el) { return (el && el.__mmMermaid && el.__mmMermaid.svg) || ''; }

  /** 打开全屏浮层（克隆 SVG，不搬块里的那份）。返回状态。 */
  function openMermaidFullscreen(el, svgText, title, trigger) {
    const text = String(svgText || '');
    if (!text.trim()) return { ok: false, reason: 'empty-svg' };
    if (typeof document === 'undefined' || !document.body) return { ok: false, reason: 'no-document' };
    closeMermaidFullscreen(false);
    const doc = document;
    const root = doc.createElement('div');
    root.className = 'mm-mermaid-fs';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'Mermaid 全屏');
    root.setAttribute('data-mm-mermaid-fs', '1');

    const bar = doc.createElement('div');
    bar.className = 'mm-mermaid-fs-bar';
    const cap = doc.createElement('span');
    cap.className = 'mm-mermaid-fs-title';
    cap.textContent = String(title || 'Mermaid');
    bar.appendChild(cap);
    const mkBtn = (act, label, textContent) => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'mm-mermaid-fs-btn';
      b.setAttribute('data-mm-fs-act', act);
      b.textContent = textContent;
      b.title = label;
      b.setAttribute('aria-label', label);
      bar.appendChild(b);
      return b;
    };
    const bFit = mkBtn('fit', '适应窗口', '适应');
    const bOne = mkBtn('one', '实际大小', '100%');
    const bIn = mkBtn('in', '放大', '＋');
    const bOut = mkBtn('out', '缩小', '－');
    const bDl = mkBtn('download', '下载 SVG', '下载');
    const bClose = mkBtn('close', '关闭（Esc）', '关闭');

    const stage = doc.createElement('div');
    stage.className = 'mm-mermaid-fs-stage';
    const holder = doc.createElement('div');
    holder.className = 'mm-mermaid-fs-svg';
    holder.innerHTML = text;
    stage.appendChild(holder);
    root.appendChild(bar);
    root.appendChild(stage);
    doc.body.appendChild(root);

    const svgEl = holder.querySelector ? holder.querySelector('svg') : null;
    const nat = svgNaturalSize(text);
    let scale = 1;
    const apply = () => {
      if (!svgEl || !svgEl.style) return;
      svgEl.style.width = Math.max(40, Math.round(nat.w * scale)) + 'px';
      svgEl.style.height = Math.max(30, Math.round(nat.h * scale)) + 'px';
      svgEl.style.maxWidth = 'none';
      const pct = root.querySelector ? root.querySelector('[data-mm-fs-pct]') : null;
      if (pct) pct.textContent = Math.round(scale * 100) + '%';
    };
    const fit = () => {
      const r = stage.getBoundingClientRect ? stage.getBoundingClientRect() : { width: 0, height: 0 };
      const availW = Math.max(120, (r.width || 0) - 64), availH = Math.max(120, (r.height || 0) - 64);
      scale = Math.min(availW / Math.max(1, nat.w), availH / Math.max(1, nat.h), 1);
      apply();
    };
    bFit.addEventListener('click', fit);
    bOne.addEventListener('click', () => { scale = 1; apply(); });
    bIn.addEventListener('click', () => { scale = Math.min(4, scale * 1.2); apply(); });
    bOut.addEventListener('click', () => { scale = Math.max(0.2, scale / 1.2); apply(); });
    bDl.addEventListener('click', () => { downloadSvgText(text, (el && el.__mmMermaid && el.__mmMermaid.title) || title); });
    bClose.addEventListener('click', () => closeMermaidFullscreen(true));
    root.addEventListener('mousedown', (e) => { if (e && e.target === root) closeMermaidFullscreen(true); });
    root.addEventListener('keydown', (e) => {
      const k = e && (e.key || e.code);
      if (k === 'Escape' || k === 'Esc') { if (e.stopPropagation) e.stopPropagation(); closeMermaidFullscreen(true); return; }
      if (k !== 'Tab') return;
      const focusables = [bFit, bOne, bIn, bOut, bDl, bClose];
      const i = focusables.indexOf(doc.activeElement);
      if (e.preventDefault) e.preventDefault();
      const next = focusables[(i + (e.shiftKey ? -1 : 1) + focusables.length) % focusables.length];
      if (next && next.focus) next.focus();
    });

    fsState = { root: root, el: el, prevFocus: trigger || doc.activeElement || bClose };
    try { bClose.focus(); } catch (e) { /* 无焦点实现也不挡 */ }
    setTimeout(fit, 0);
    return { ok: true, natural: nat, scale: scale };
  }

  function closeMermaidFullscreen(restoreFocus) {
    if (!fsState) return false;
    const st = fsState;
    fsState = null;
    try { if (st.root && st.root.parentNode) st.root.parentNode.removeChild(st.root); } catch (e) { /* 已摘 */ }
    if (restoreFocus) {
      const t = st.prevFocus || st.el;
      try { if (t && t.focus) t.focus(); } catch (e) { /* 元素已随块重建 */ }
    }
    return true;
  }

  /** 块内工具条（码·图 / 全屏 / 下载）。按钮的点击与按下都 `stopPropagation`：
   *  否则会被"拖块/选中"那两条手势当成块本体（拖一下按钮 = 把块拖走）。 */
  function buildMermaidTools(doc, el, body) {
    if (!doc || !doc.createElement || !el || !el.appendChild) return null;
    const tools = doc.createElement('div');
    tools.className = 'mm-embed-tools';
    tools.setAttribute('data-mm-tools', 'mermaid');
    const mk = (act, label, glyph) => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'mm-embed-tool';
      b.setAttribute('data-mm-act', act);
      b.setAttribute('title', label);
      b.setAttribute('aria-label', label);
      b.setAttribute('tabindex', '0');
      b.textContent = glyph;
      const stop = (e) => { if (e && e.stopPropagation) e.stopPropagation(); };
      b.addEventListener('mousedown', stop);
      b.addEventListener('click', (e) => {
        stop(e);
        if (act === 'code') { toggleMermaidCode(el, body); return; }
        if (act === 'full') {
          const r = openMermaidFullscreen(el, mermaidSvgOf(el), (el.__mmMermaid && el.__mmMermaid.title) || '', b);
          if (!r.ok && MM.setStatus) MM.setStatus('全屏打不开：' + (r.reason || '未知原因'), true);
          return;
        }
        if (act === 'download') {
          const r = downloadSvgText(mermaidSvgOf(el), (el.__mmMermaid && el.__mmMermaid.title) || 'mermaid');
          if (MM.setStatus) MM.setStatus(r.ok ? ('已导出 SVG（' + Math.round(r.bytes / 1024) + ' KB）') : ('导出失败：' + (r.reason || '未知原因')), !r.ok);
        }
      });
      tools.appendChild(b);
      return b;
    };
    mk('code', '看 Mermaid 源码', '码');
    mk('full', '全屏 / 适应窗口（Esc 关闭）', '⛶');
    mk('download', '下载 SVG', '↓');
    el.appendChild(tools);
    return tools;
  }

  hookThemeSignals();

  /* ================= kind:'layered' 的**版式**（纯计算，零 DOM） =================
   * 为什么把版式算成"虚拟画布 + viewBox"，而不是按块的像素硬算：
   *   · 块的高度是数据给的（`embed.h`），层数与条目数是内容给的 ⇒ 两者不匹配是常态
   *     （12 层塞进 200px 高的块）。硬算像素必然要么溢出、要么把字号压到看不见；
   *   · 改成"按内容算一张虚拟画布（宽 = `embed.w`，高按内容），再用 viewBox 等比缩放到块的正文区"
   *     ⇒ **永远完整可见、比例不变、字号跟着缩**，而且**零测量**（不需要 `getBoundingClientRect`，
   *     因此在桩里、在未排版的面板里都能算对）。
   *   · 副作用：块越高、字号越大（视口大 = 内容少）。这是可接受的，写进 README 的"已知行为"。 */
  function layeredLayout(info) {
    const layers = (info && info.spec && info.spec.layers) || [];
    const S = LAYERED_STYLE;
    const VW = Math.max(LAYERED_LIMITS.minCanvasW, num(info && info.w, DEFAULT_W));
    const innerW = VW - S.pad * 2;
    const bands = [];
    let y = 0;
    layers.forEach((L, i) => {
      const n = L.items.length;
      /* 一行放得下几个：按**最小条目宽**算；放不下就换行（不把条目压成一条线） */
      let perRow = n > 0 ? Math.max(1, Math.floor((innerW + S.laneGap) / (S.minItemW + S.laneGap))) : 0;
      if (n > 0) perRow = Math.min(perRow, n);
      const rows = n === 0 ? 0 : Math.ceil(n / perRow);
      /* 条目宽度：把这一行的可用宽度**均分**（再夹进 [minItemW, maxItemW]） */
      const itemW = rows === 0 ? 0
        : Math.max(S.minItemW, Math.min(S.maxItemW,
          Math.floor((innerW - (perRow - 1) * S.laneGap) / perRow)));
      /* 【2026-11-06 · 多文字槽】这一层里最多的那几行小字，决定**这一层每个条目盒的高度**：
       * `laneH`（主标签那一行）+ N × `slotH`。按层取最大值（同层条目不搞参差，视觉上成行成列）。 */
      const maxSlots = n === 0 ? 0 : L.items.reduce((m, x) => Math.max(m, (x.slots || []).length), 0);
      const itemBoxH = S.laneH + maxSlots * S.slotH;
      const bandH = S.pad * 2 + S.titleH + (rows ? S.laneGap + rows * itemBoxH + (rows - 1) * S.laneRowGap : 0);
      bands.push({ layer: L, index: i, y: y, h: bandH, perRow: perRow, rows: rows, itemW: itemW,
        maxSlots: maxSlots, itemBoxH: itemBoxH });
      y += bandH + S.bandGap;
    });
    const VH = Math.max(1, y - (bands.length ? S.bandGap : 0));
    return { VW: VW, VH: VH, bands: bands, style: S };
  }

  /** 文本按**估算宽度**截断（SVG 的 `<text>` 不换行，长标签会爬出条目框）：
   *  中日韩字符算 1 个字宽、其余算 0.55 —— 只要**不溢出**，精度不重要；
   *  完整文字挂在条目的 `<title>` 里（悬停可读全）。 */
  function clipText(s, maxPx, fontSize) {
    const str = String(s == null ? '' : s);
    if (!(maxPx > 0)) return '';
    let w = 0, out = '';
    for (const ch of str) {
      const cw = charWidthOf(ch, num(fontSize, 12));
      if (w + cw > maxPx) return out ? out + '…' : '…';
      out += ch; w += cw;
    }
    return out;
  }

  /** 一个条目：形状 + 居中标签 + 全文 `<title>`（悬停）。
   *  `diamond` 用**内切菱形**（顶点落在条目四条边的中点）—— 与 `render-receipt.js` 的菱形口径同源，
   *  视觉**不超出**条目盒 ⇒ 几何（块的包围盒）一个像素都不用改。 */
  function buildLayeredItem(doc, it, b, k, sink) {
    const S = LAYERED_STYLE;
    const row = Math.floor(k / b.perRow), col = k % b.perRow;
    const x = S.pad + col * (b.itemW + S.laneGap);
    /* 【多文字槽】条目盒高 = 这一层的 `itemBoxH`（主标签 + N 行小字）；行间距按同一个盒高算。 */
    const itemBoxH = b.itemBoxH || S.laneH;
    const y = b.y + S.pad + S.titleH + S.laneGap + row * (itemBoxH + S.laneRowGap);
    const w = b.itemW, h = itemBoxH;
    /* 命中测试用**画布坐标**的条目盒（与 `viewBox` 同一空间）—— 只读数据，不参与画法。
     * 收集点是这里（画条目的唯一地方）⇒ 命中盒与画出来的盒**不可能漂**。 */
    if (sink) sink.push({ layer: b.index, item: k, label: it.label, kind: it.kind, x: x, y: y, w: w, h: h });
    let shape;
    if (it.kind === 'diamond') {
      shape = doc.createElementNS(SVG_NS, 'polygon');
      shape.setAttribute('points', [
        (x + w / 2) + ',' + y, (x + w) + ',' + (y + h / 2),
        (x + w / 2) + ',' + (y + h), x + ',' + (y + h / 2)
      ].join(' '));
    } else {
      shape = doc.createElementNS(SVG_NS, 'rect');
      shape.setAttribute('x', String(x)); shape.setAttribute('y', String(y));
      shape.setAttribute('width', String(w)); shape.setAttribute('height', String(h));
      shape.setAttribute('rx', String(it.kind === 'pill' ? h / 2 : 3));
    }
    shape.setAttribute('data-item-index', String(k));
    shape.setAttribute('data-item-kind', it.kind);
    /* 色只认 tokens.css 的变量，且**必须走内联 style**（presentation attribute 不吃 `var()`） */
    shape.style.fill = 'var(--surface)';
    shape.style.stroke = 'var(--control)';
    shape.style.strokeWidth = '1';
    const tip = doc.createElementNS(SVG_NS, 'title');
    /* 全文（悬停可读；被截断的标签靠它）—— 有条目小字时把它们也并进去，否则悬停只能读到第一行 */
    tip.textContent = [it.label].concat(it.slots || []).join(' ｜ ');
    shape.appendChild(tip);

    const out = [shape];
    /* 【2026-11-06 · 多文字槽】主标签占**第一行**（盒子上半），小字按行往下排（更小一档字号）。
     * 没有小字时与从前**逐字相同**（主标签仍然落在盒子正中）—— 老数据的画法一个像素都不变。 */
    const slots = it.slots || [];
    const labelY = slots.length ? (y + S.laneH / 2 + 4) : (y + h / 2 + 4);
    const lb = doc.createElementNS(SVG_NS, 'text');
    lb.setAttribute('x', String(x + w / 2));
    lb.setAttribute('y', String(labelY));           // 基线：行中 + 半字高
    lb.setAttribute('text-anchor', 'middle');
    lb.setAttribute('data-role', 'embed-item-label');
    lb.style.fill = 'var(--ink-2)';
    lb.style.fontSize = 'var(--fs-meta)';
    lb.textContent = clipText(it.label, w - 8, 12);
    out.push(lb);
    slots.forEach((s, si) => {
      const st = doc.createElementNS(SVG_NS, 'text');
      st.setAttribute('x', String(x + w / 2));
      st.setAttribute('y', String(y + S.laneH + si * S.slotH + S.slotH / 2 + 3));
      st.setAttribute('text-anchor', 'middle');
      st.setAttribute('data-role', 'embed-item-slot');
      st.setAttribute('data-slot-index', String(si));
      st.style.fill = 'var(--ink-3)';
      st.style.fontSize = String(S.slotFs) + 'px';
      st.textContent = clipText(s, w - 8, S.slotFs);
      out.push(st);
    });
    return out;
  }

  /** 画一张分层图（**SVG 元素树**，不经 `innerHTML` ⇒ 标签里的 `<script>` 只会是文字）。
   *  结构与读数：`<svg data-role="embed-layered" data-layered-layers=N data-layered-items=M>`
   *  下面每层一个 `<g data-layer-index=i data-layer-items=k>`（band 底 + 标题 + 条目）。
   *  @param {Array} [sink] 条目盒的收集数组（命中测试用：画布坐标；**复用画条目那一处**，不会漂）
   *  @returns {Element} svg 元素 */
  function buildLayeredSvg(doc, info, sink) {
    const lay = layeredLayout(info);
    const S = lay.style;
    const svg = doc.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + lay.VW + ' ' + lay.VH);
    /* 宽高 100%：放大/缩小交给 preserveAspectRatio + viewBox，**不写死像素**（块多大就铺多大） */
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    svg.setAttribute('data-role', 'embed-layered');
    svg.setAttribute('data-layered-layers', String(lay.bands.length));
    svg.setAttribute('data-layered-items', String((info.spec && info.spec.counts) ? info.spec.counts.items : 0));
    /* 层标题的**读数**（判据与编辑框保存后都能直接读，不必反解析 `<text>`）：
     * `data-layered-titles` = 按层序用 `|` 连起来的层标题。 */
    if (info.spec && Array.isArray(info.spec.layers)) {
      svg.setAttribute('data-layered-titles', info.spec.layers.map((L) => L.title).join('|'));
    }
    if (info.spec && info.spec.warnings && info.spec.warnings.length) {
      svg.setAttribute('data-layered-warnings', String(info.spec.warnings.length));
    }
    lay.bands.forEach((b) => {
      const g = doc.createElementNS(SVG_NS, 'g');
      g.setAttribute('data-layer-index', String(b.index));
      g.setAttribute('data-layer-items', String(b.layer.items.length));
      /* 层别名（可选）：判据与将来的表格映射按它认层；没设就别挂空属性（缺省档零噪声）。 */
      if (b.layer.id) g.setAttribute('data-layer-id', String(b.layer.id));
      if (b.maxSlots) g.setAttribute('data-layer-slots', String(b.maxSlots));
      const band = doc.createElementNS(SVG_NS, 'rect');
      band.setAttribute('x', '0');
      band.setAttribute('y', String(b.y));
      band.setAttribute('width', String(lay.VW));
      band.setAttribute('height', String(b.h));
      band.setAttribute('rx', String(S.radius));
      band.style.fill = 'var(--panel)';
      band.style.stroke = 'var(--border)';
      band.style.strokeWidth = '1';
      g.appendChild(band);
      const title = doc.createElementNS(SVG_NS, 'text');
      title.setAttribute('x', String(S.pad));
      title.setAttribute('y', String(b.y + S.pad + S.titleH - 4));
      title.style.fill = 'var(--ink)';
      title.style.fontSize = 'var(--fs-meta)';
      title.style.fontWeight = '600';
      title.textContent = clipText(b.layer.title, lay.VW - S.pad * 2, 12);
      g.appendChild(title);
      b.layer.items.forEach((it, k) => {
        buildLayeredItem(doc, it, b, k, sink).forEach((n) => g.appendChild(n));
      });
      svg.appendChild(g);
    });
    return svg;
  }

  /** 块的三态（卡 tmw5777fg）：`empty` 无数据 / `error` 渲染失败 / `over` 超限。
   *  为什么要把"失败"拆成三类：只写「渲染失败：…」时，用户分不清是**没给数据**、**数据坏了**、
   *  还是**给多了**（三者的下一步动作完全不同：补数据 / 修内容 / 删一些）。 */
  function blockStateOf(info) {
    if (!info || info.present === false) return 'empty';
    if (info.ok) return 'ok';
    const r = String(info.reason || '');
    if (/上限|太多|太大|超出/.test(r)) return 'over';
    /* "没有 label/标题" 是**内容坏了**，不是"没数据"（下一步动作不同：修内容 vs 补数据） */
    if (/没有\s*(label|标题)|不认识的|格式/.test(r)) return 'error';
    if (/为空|非空数组|没有内容|至少|缺|收到\s*0|需要\s*\d/.test(r)) return 'empty';
    return 'error';
  }
  const STATE_NOUN = { chart: '这张图', svg: '这个动画', layered: '这个分层图', ui: '这组控件', mermaid: '这张流程图', sandbox: '这段 HTML' };
  /** 人话文案（三态各一句；带上原因里的数字/上限，别只说"渲染失败"）。 */
  function blockStateText(info, state) {
    const kind = (info && info.kind) || '';
    const noun = STATE_NOUN[kind] || '这块内容';
    const why = String((info && info.reason) || '').trim();
    /* empty 要说清"缺的是什么、缺多少"（点名形态：「这张图至少需要 1 组数据」）。
     * ⚠️ 数量词必须按**缺口来源**取，不能按块类型一律说"组数据"：
     *   radar 缺 axes 时数字是"轴"、sankey 缺 nodes 时是"节点"、gauge 缺 min/max 时是"个数" ——
     *   之前一律写"现在只有 0 组数据"，被 dev-embed 指出读起来像"连数据都没有"（其实 series 有 1 组）。 */
    if (state === 'empty') {
      const nums = why.match(/\d+/g) || [];
      const need = nums.length ? nums[nums.length - 1] : '1';
      const RULES = [
        [/axes|轴/i, '条轴'],
        [/nodes?|节点/i, '个节点'],
        [/min\s*\/\s*max|有限数/i, '个数值'],
        [/items?|条目|控件/i, kind === 'ui' ? '项控件' : '个条目'],
        [/layers?|层/i, '层'],
        [/data|数据点/i, '组数据']
      ];
      let unit = kind === 'chart' ? '组数据' : (kind === 'layered' ? '层' : (kind === 'ui' ? '项控件' : '段内容'));
      for (const [re, u] of RULES) { if (re.test(why)) { unit = u; break; } }
      const whyClean = why.split('（')[0].trim();
      return noun + '还缺 ' + need + ' ' + unit
        + (whyClean ? '：' + whyClean : '') + '（补上后会自动重画）';
    }
    if (state === 'over') return noun + '给多了，超出上限没法画：' + (why || '删掉一些再试');
    if (state === 'error') return noun + '没画出来：' + (why || '内容格式不对，改好会自动重画');
    return '';
  }

  /** 画「框」：3 行 × 2 列的可编辑格子 + 一个「对齐成表格」按钮（卡 tmw6sq5b9）。
   *  编辑落盘只经 `MM.setNodeEmbed`（唯一写入口）；本文件依旧"只管画不写盘"。
   *  @returns {Element} 框的根元素（`.mm-frame`） */
  function buildFrameDom(doc, node, info) {
    const spec = (info && info.spec) || { rows: 3, cols: 2, cells: [['', ''], ['', ''], ['', '']] };
    const wrap = doc.createElement('div');
    wrap.className = 'mm-frame';
    wrap.setAttribute('data-mm-frame', spec.rows + 'x' + spec.cols);
    const grid = doc.createElement('div');
    grid.className = 'mm-frame-grid';
    const collect = () => {
      const cells = [];
      const kids = grid.querySelectorAll('.mm-frame-cell');
      for (let i = 0; i < kids.length; i++) {
        const k = kids[i];
        cells.push({ r: Number(k.getAttribute('data-r')), c: Number(k.getAttribute('data-c')), text: String(k.textContent || '').slice(0, 40) });
      }
      return cells;
    };
    const persist = () => {
      const raw = (info && info.raw) || {};
      const next = { kind: 'frame', rows: spec.rows, cols: spec.cols, cells: collect() };
      if (raw.w !== undefined) next.w = raw.w;
      if (raw.h !== undefined) next.h = raw.h;
      if (typeof MM.setNodeEmbed === 'function') {
        const r = MM.setNodeEmbed(node && node.id, next);
        if (r && r.ok === false && MM.setStatus) MM.setStatus('框块保存失败：' + (r.reason || '未知原因'), true);
      }
    };
    for (let r = 0; r < spec.rows; r++) {
      for (let c = 0; c < spec.cols; c++) {
        const cell = doc.createElement('div');
        cell.className = 'mm-frame-cell';
        cell.setAttribute('contenteditable', 'true');
        cell.setAttribute('data-r', String(r));
        cell.setAttribute('data-c', String(c));
        cell.textContent = (spec.cells[r] && spec.cells[r][c]) || '';
        cell.addEventListener('blur', persist);
        cell.addEventListener('keydown', (e) => {
          if (e && (e.key === 'Enter' || e.key === 'Escape')) { e.preventDefault(); if (cell.blur) cell.blur(); }
        });
        grid.appendChild(cell);
      }
    }
    const bar = doc.createElement('div');
    bar.className = 'mm-frame-bar';
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'mm-frame-align';
    btn.setAttribute('data-mm-frame-align', '1');
    btn.textContent = '对齐成表格';
    btn.addEventListener('click', (e) => {
      if (e && e.stopPropagation) e.stopPropagation();
      const on = wrap.getAttribute('data-mm-frame-aligned') === '1';
      if (on) wrap.removeAttribute('data-mm-frame-aligned'); else wrap.setAttribute('data-mm-frame-aligned', '1');
    });
    bar.appendChild(btn);
    wrap.appendChild(grid);
    wrap.appendChild(bar);
    return wrap;
  }

  /** 建一个块元素（**不追加**，由 syncBlocks 决定挂到哪儿）。
   *  `ok:false` ⇒ 块里显示三态文案（**不许静默变空白**），并打 `data-embed-error` + `data-block-state`。
   *  @param {{ok:boolean, mode?:'svg'|'layered', svg?:string, stripped?:number, strips?:Array, reason?:string}} paint
   *         三种 kind 的"画法"在这里收口：`svg` 走消毒后的字符串，`layered` 走元素树；
   *         两者都失败时走同一句「渲染失败：原因」。 */
  function buildBlock(doc, node, info, paint) {
    const p = paint || {};
    const failed = !info.ok || !p.ok;
    const rawSize = info.size || { w: info.w, h: info.h, collapsed: false };
    /* 【tmw4vdq9h】四类块的**最小可用尺寸**：小于它就撑到最小值（只改渲染尺寸，不改盘上 w/h）。
     * 为什么是"撑到最小"而不是"显示提示"：块是画布上的几何实体，缩到 120×60 的图表连轴都画不全；
     * 撑到能读的下限 + 打 `data-mm-size-clamped=1`，既不丢用户的数据尺寸，也不让内容挤成一团。 */
    const CS = clampSizeOf(info.kind, rawSize.w, rawSize.h);
    const MIN = CS.min;
    const clamped = CS.clamped;
    const size = clamped ? Object.assign({}, rawSize, { w: CS.w, h: CS.h }) : rawSize;
    /* 条目命中索引与"这一次画出来的东西"必须同时成立：**先作废，再由画分层图那一支填回**。
     * 为什么要作废（本批 ③ 实测踩到）：收纳态 / 失败 / svg 都**没有条目**，若留着上一次的索引，
     * 在**已经折起来**的块上还能"命中条目" ⇒ 点块本体被当成"点条目"⇒ 选不中块（静默）。
     * 代价是零：`layeredIndex` 只是个只读命中缓存，作废后下一次画回来就补上。 */
    if (node && node.id !== undefined && node.id !== null) delete layeredIndex[String(node.id)];
    const el = doc.createElement('div');
    el.className = BLOCK_CLASS + (failed ? ' ' + BLOCK_CLASS + '-fail' : '')
      + (size.collapsed ? ' ' + BLOCK_CLASS + '-collapsed' : '');
    el.setAttribute('data-mm-embed', info.kind || '');
    /* 【tmw6x0ill】探针/判据按 `data-kind` 找块：与 `data-mm-embed` 同值，多给一个稳定锚点。 */
    el.setAttribute('data-kind', info.kind || '');
    /* 【tmw4vagkz】每个块随身带主题标记：深色档的 token 覆盖以它为作用域（见 tokens.css 末尾），
     * 于是同一页里"浅色块 + 深色块"能共存，换主题也只改这一个属性（不必重画块）。 */
    el.setAttribute('data-mm-theme', themeNow());
    /* 【tmw4vdq9h】最小规格的两个读数：`data-mm-min-size` 恒有（这一类的下限），
     * `data-mm-size-clamped=1` 只在这一块被撑大时出现（判据据此区分"本来就这么大"与"被撑大"）。 */
    el.setAttribute('data-mm-min-size', MIN.w + 'x' + MIN.h);
    if (clamped) el.setAttribute('data-mm-size-clamped', '1');
    el.setAttribute(SIG_ATTR, sigOf(info));
    /* 尺寸用**渲染尺寸**（收纳态 = 一条摘要横条）：块的包围盒就是这一份，
     * 连线锚点/收据/裁剪全都跟着它走（见 renderSizeOf 的注释）。 */
    el.style.width = size.w + 'px';
    el.style.height = size.h + 'px';
    if (size.collapsed) el.setAttribute('data-embed-collapsed', '1');

    const title = doc.createElement('div');
    title.className = BLOCK_CLASS + '-title';
    title.textContent = String((node && node.topic) || '') || '（无标题）';
    el.appendChild(title);

    const body = doc.createElement('div');
    body.className = BLOCK_CLASS + '-body';
    if (failed) {
      el.setAttribute('data-embed-error', '1');
      const state = blockStateOf(Object.assign({}, info, { ok: false, reason: info.reason || p.reason || '' }));
      body.setAttribute('data-block-state', state);       // empty / error / over（判据直接读它）
      el.setAttribute('data-block-state', state);
      body.classList.add(BLOCK_CLASS + '-body-fail');
      body.textContent = blockStateText(info, state);
    } else if (size.collapsed && (p.mode === 'layered' || p.mode === 'mermaid' || p.mode === 'chart')) {
      /* ---- 收纳态：一行摘要 + 一个可点的「展开」----
       * 为什么**不画**分层图：12 层塞进一个小块时字会小到看不见（见上一批 README 的风险⑥）；
       * 收纳态把"有多少东西"说清楚（`3 层 · 6 条`）+ 一键展开，是那个问题的**正解**。
       * 读数：`data-embed-collapsed="1"`（块元素上）、摘要文字在 `.mm-embed-summary` 里，
       *       `data-layered-*` 三个读数**照样给**（判据要能证明"摘/挂 + 折叠 都不改内容"）。
       * 【2026-11-23 块级 Mermaid】收纳态对 `mermaid` 同样成立（`🔷 Mermaid · N 行`）：
       *   它**不**去渲染（44px 的横条里没有图可看，白花一次 5MB 库的渲染）——
       *   展开时签名从 C 变 E ⇒ `syncBlocks` 重建块 ⇒ 那一次才真正去渲染。 */
      body.classList.add(BLOCK_CLASS + '-body-summary');
      const sum = doc.createElement('span');
      sum.className = 'mm-embed-summary';
      const cnt = (info.spec && info.spec.counts) || { layers: 0, items: 0 };
      /* 摘要文字：**长层名截断 + 省略号，全文进 `title`**（口径见 `summaryOf`）。
       * 两个读数（`data-embed-summary-width` / `-budget`）是给判据/调试用的"不溢出"证据：
       * 假 DOM 里量不出真宽度，所以把**估算值**和它被允许的上限一起交出来（省得判据自己复算一遍）。 */
      const sm = summaryOf(info, size.w);
      sum.textContent = sm.shown;
      /* ★ 全文进 **`title` 属性**（不是只写 JS 属性：判据、读屏、悬停读的都是这个属性；
       *   真 DOM 里 `el.title = x` 会反射成属性，但别让判据依赖那个反射） */
      sum.setAttribute('title', sm.title);
      sum.title = sm.title;
      sum.setAttribute('data-embed-summary-width', String(Math.round(sm.width)));
      sum.setAttribute('data-embed-summary-budget', String(sm.budget));
      if (sm.clipped) sum.setAttribute('data-embed-summary-clipped', '1');
      body.appendChild(sum);
      const more = doc.createElement('button');
      more.type = 'button';
      more.className = 'mm-embed-expand';
      more.textContent = '展开';
      more.title = (p.mode === 'mermaid')
        ? '展开这个 Mermaid 块（删掉 collapsed 键，不是写 false）'
        : '展开这个分层块（删掉 collapsed 键，不是写 false）';
      more.setAttribute('data-embed-expand', '1');
      /* **键盘可达**（本批 ② 的第二条）：显式 `tabindex="0"`（不靠 `<button>` 的隐式可聚焦 ——
       * 它在"元素没挂进文档 / 宿主被裁剪"等情形下不可靠），并且 **Enter / Space 都能展开**。
       * ⚠️ `keydown` 里必须 `preventDefault()`：真浏览器里 Enter/Space 在按钮上还有**默认激活**
       * （会再补一次 click）⇒ 不挡就是"展开又立刻收起"，看起来像"按键没反应"。
       * 数据仍然只经 `MM.toggleEmbedCollapsed` 写（纪律④：本模块只管画）。 */
      more.setAttribute('tabindex', '0');
      const expandNow = () => {
        if (typeof MM.toggleEmbedCollapsed === 'function') {
          const r = MM.toggleEmbedCollapsed(node && node.id, false);
          if (r && r.ok === false && MM.setStatus) MM.setStatus('展开失败：' + (r.reason || '未知原因'), true);
        } else if (MM.setStatus) {
          /* 已删红字 */;
        }
      };
      more.addEventListener('click', (e) => {
        if (e && e.stopPropagation) e.stopPropagation();
        expandNow();
      });
      more.addEventListener('keydown', (e) => {
        const k = (e && (e.key || e.code)) || '';
        if (k !== 'Enter' && k !== ' ' && k !== 'Spacebar' && k !== 'Space') return;
        if (e.preventDefault) e.preventDefault();     // 挡掉默认激活（否则键盘一次 = 展开再收起）
        if (e.stopPropagation) e.stopPropagation();
        expandNow();
      });
      body.appendChild(more);
      if (p.mode === 'layered') {
        /* 分层块的三个读数（**只有 layered 有**；mermaid 的读数见下面那一支） */
        el.setAttribute('data-layered-layers', String(cnt.layers));
        el.setAttribute('data-layered-items', String(cnt.items));
        if (info.spec && Array.isArray(info.spec.layers)) {
          el.setAttribute('data-layered-titles', info.spec.layers.map((L) => L.title).join('|'));
        }
      } else if (p.mode === 'chart') {
        el.setAttribute('data-mm-chart', 'collapsed');
        el.setAttribute('data-mm-chart-kind', String((info.spec && info.spec.chart) || ''));
        el.setAttribute('data-mm-chart-points', String((info.spec && info.spec.data && info.spec.data.length) || 0));
      } else {
        /* mermaid 的收纳态读数：行数（= 摘要里那个 N）+ 相位 `collapsed`（它**没渲染**，别读成 pending）*/
        el.setAttribute('data-mm-mermaid-lines', String(mermaidLineCount(info.src)));
        el.setAttribute('data-mm-mermaid', 'collapsed');
      }
    } else if (p.mode === 'frame') {
      /* 框：3×2 可编辑格子 + 对齐按钮（画法唯一实现在 buildFrameDom） */
      body.appendChild(buildFrameDom(doc, node, info));
      el.setAttribute('data-mm-frame', '3x2');
    } else if (p.mode === 'layered') {
      /* 元素树直接挂 → 不执行任何脚本（标签全部 textContent），也就不需要消毒那一道。
       * 画的同时把**条目盒**收集起来（命中测试的唯一数据源：与画法同一处产生，不会漂）。 */
      const sink = [];
      const svg = buildLayeredSvg(doc, info, sink);
      body.appendChild(svg);
      if (node && node.id != null) {
        layeredIndex[String(node.id)] = { svg: svg, vw: layeredLayout(info).VW, vh: layeredLayout(info).VH, items: sink };
      }
      if (info.spec && info.spec.warnings && info.spec.warnings.length) {
        el.setAttribute('data-embed-warn', String(info.spec.warnings.length));
        /* 人眼那一份：只打一次汇总（判据读 `embedStats().warnings`，不靠 console） */
        try {
          console.warn('[embed] 分层块：' + info.spec.warnings.map((x) => x.layer + '-' + x.item + ' kind=' + x.kind).join('、')
            + ' ⇒ 按 box 画');
        } catch (e) { /* 没有 console 不影响渲染 */ }
      }
    } else if (p.mode === 'chart') {
      /* 图表块：**同步**画（纯字符串几何，无引擎、无异步）。数据已在 embedOf 里校验过；
       * 这里只把渲染尺寸交给图表模块（标题行占掉约 30px ⇒ 正文区用 h-30）。 */
      const C = (typeof window !== 'undefined' && window.MMChart) ? window.MMChart : null;
      const spec = (info && info.spec) || { chart: '', data: [] };
      if (C) {
        /* 2026-11-06 可读性三件（**全部就地、只在内存**）：
         *   · tooltip：由 `MMChart.svg` 给每个图元塞 `<title>`（纯 SVG，不引库、不建浮层）；
         *   · 图例开关：点 `[data-legend]` 切换该系列/扇区的**可见性**，重画 SVG；
         *     隐藏集合挂在本块元素上（`el.__mmChartHidden`）—— 不写盘、刷新即回初值；
         *   · 刻度自适应：在 `MMChart` 的 `tickLabel` 里（0~1 与 0~10000 同一套代码读得懂）。 */
        let hidden = [];
        const draw = function () {
          /* 【tmw56vc3b 根因】这里以前是 `C.svg({ chart, title, data }, …)` —— **现场重建了一个窄对象**，
           * 把 radar 的 `axes/series`、gauge 的 `min/max/value`、sankey 的 `nodes/links` 全丢了
           * （它们本来就不在 `data` 里）⇒ 渲染层二次 parse 拿到"只有 chart"的 spec，块里永远显示
           * 「渲染失败：radar 需要 axes…」，而盘上数据是好的。`info.spec` 已经是 embedOf 校好的**完整**形状
           * （见 550-573 行那段同样的警告）⇒ 直接整份传，别再就地捏一个。 */
          body.innerHTML = C.svg(spec,
            { w: size.w, h: Math.max(120, size.h - 30) }, { hidden: hidden });
          /* 图例点击：只改内存里的 hidden，然后重画（**不触发 setNodeEmbed、不写盘**） */
          const svgEl = (typeof body.querySelector === 'function') ? body.querySelector('svg') : null;
          if (svgEl && svgEl.addEventListener) {
            svgEl.addEventListener('click', function (ev) {
              const t = ev && ev.target;
              const lg = t && t.closest ? t.closest('[data-legend]') : null;
              if (!lg) return;
              if (ev.preventDefault) ev.preventDefault();
              if (ev.stopPropagation) ev.stopPropagation();     // 别让画布把这次点击当成"选节点/拖动"
              const i = Number(lg.getAttribute('data-legend'));
              if (!isFinite(i)) return;
              const at = hidden.indexOf(i);
              if (at >= 0) hidden.splice(at, 1); else hidden.push(i);
              draw();
              el.setAttribute('data-mm-chart-hidden', String(hidden.length));
            });
          }
        };
        draw();
        el.__mmChartHidden = hidden;
        el.setAttribute('data-mm-chart', 'rendered');
        el.setAttribute('data-mm-chart-kind', String(spec.chart || ''));
        el.setAttribute('data-mm-chart-points', String((spec.data && spec.data.length) || 0));
      } else {
        body.textContent = '渲染失败：图表模块没加载（renderer/chart.js）';
        el.setAttribute('data-embed-error', '1');
      }
    } else if (p.mode === 'sandbox') {
      /* 沙箱 HTML 块（2026-11-06）：**`<iframe sandbox="allow-scripts">`**（opaque origin），
       * 拿不到 `window.desktop` / Node / `file://`；帧级 CSP 由 `buildSrcdoc` 写死在 srcdoc 里
       *（`connect-src 'none'` 禁网、**无 `unsafe-eval`**）。外框恒为 w×h，内容超出在帧内滚。
       * 失败（体积超限 / 外部引用）在块里写「渲染失败：原因」——**不白屏、不静默**。 */
      const SB = (typeof window !== 'undefined' && window.MMEmbedSandbox) ? window.MMEmbedSandbox : null;
      const spec = (info && info.spec) || null;
      if (!SB) {
        body.textContent = '渲染失败：沙箱模块没加载';
        el.setAttribute('data-embed-error', '1');
      } else if (!spec) {
        body.textContent = '渲染失败：' + (info.reason || '沙箱内容缺失');
        el.setAttribute('data-embed-error', '1');
      } else {
        const box = SB.render(doc, spec, {});
        body.appendChild(box);
        body.setAttribute('data-mm-sandbox-body', '1');
        el.setAttribute('data-mm-sandbox', '1');
        el.setAttribute('data-mm-sandbox-bytes', String(spec.bytes || 0));
        el.setAttribute('data-mm-sandbox-sandbox', SB.SANDBOX_ATTR);
      }
    } else if (p.mode === 'ui') {
      /* 交互组件块（2026-11-06）：**元素树**（createElement + textContent，零 innerHTML、零脚本执行）。
       * 交互状态只活在这个元素上（`el.__mmUi.state`）——不写盘、不联网、刷新即回初值（契约）。
       * 失败也走同一处：`MMEmbedUI.normalize` 已经给了 `reason`，块里写「渲染失败：原因」，不白屏。 */
      const U = (typeof window !== 'undefined' && window.MMEmbedUI) ? window.MMEmbedUI : null;
      const spec = (info && info.spec) || null;
      if (!U) {
        body.textContent = '渲染失败：交互模块没加载（renderer/embed-ui.js）';
        el.setAttribute('data-embed-error', '1');
      } else if (!spec) {
        body.textContent = '渲染失败：' + (info.reason || '交互组件的声明缺失');
        el.setAttribute('data-embed-error', '1');
      } else {
        const ui = U.render(doc, spec, {
          onChange: function (state) {
            /* 只做**只读回显**：把当前状态贴到属性上给人/判据看；不落盘、不通告外部。
             * 想持久化必须走"人点保存"那条既有路径，本块绝不自己写 projects/。 */
            el.setAttribute('data-mm-ui-active', Object.keys(state.active).filter(function (k) { return state.active[k]; }).join(','));
            el.setAttribute('data-mm-ui-value', String(state.value));
            el.setAttribute('data-mm-ui-clicks', String((Number(el.getAttribute('data-mm-ui-clicks')) || 0) + 1));
          }
        });
        body.appendChild(ui);
        el.setAttribute('data-mm-ui', String(spec.ui));
        el.setAttribute('data-mm-ui-ready', '1');
        el.setAttribute('data-mm-ui-clicks', '0');
        el.__mmUi = { model: spec, el: ui };
      }
    } else if (p.mode === 'mermaid') {
      /* ---- 【2026-11-23 块级 Mermaid】占位（**异步**渲染的"渲染中"那一档）----
       * 为什么必须有占位：mermaid 的渲染是 Promise（`MM.mdLoadMermaid()` → `m.render()`）。
       * 没有占位就是"块里空白几百毫秒" —— 用户看到的是"这个块坏了"，而不是"它正在画"。
       * 三条纪律（对应判据 ①–③）：
       *   ① 占位文字是**写出来的**（`data-mm-embed-phase="pending"` + 「渲染中…」），不是空白；
       *   ② 占位阶段尺寸用**契约默认值**（`info.size`，新块 = `DEFAULT_W/H`）⇒ 完成前**不抖动**；
       *   ③ 真正的渲染由 `queueMermaid` 在 `syncBlocks` 里**块已经挂到宿主之后**才启动 ——
       *      它要能判断"这次渲染还算不算数"（块已被替换 ⇒ 丢弃结果，别写进一个死元素）。
       * 收纳态不走这里（上面那一支已经画了一整条摘要横条）。 */
      const ph = doc.createElement('div');
      ph.className = 'mm-embed-pending';
      ph.setAttribute('data-mm-embed-phase', 'pending');
      ph.textContent = MERMAID.PENDING_TEXT;
      ph.style.fontSize = 'var(--fs-meta)';
      /* 内联→CSS：原给占位元素写内联文字色 ⇒ .mm-embed-phase（值 var(--ink-3)；卡 tmwdingku） */
      ph.classList.add('mm-embed-phase');
      body.appendChild(ph);
      el.setAttribute('data-mm-mermaid', 'pending');
      el.setAttribute('data-mm-mermaid-lines', String(mermaidLineCount(info.src)));
      /* 【F-027 体验补齐】块内工具条（码/图 · 全屏 · 下载）。只对**真渲染**的 mermaid 块建；
       * 绝对定位覆盖在标题行右侧 ⇒ 不改块包围盒；拖拽/选中判据里显式排除它。 */
      el.__mmMermaid = { src: String(info.src || ''), svg: '',
        nodeId: (node && node.id) || '', title: String((node && node.topic) || '') };
      buildMermaidTools(doc, el, body);
    } else {
      /* 只挂**过完消毒**的那份字符串（`sanitizeSvg` 已经把能跑 JS 的都剥了）。 */
      body.innerHTML = p.svg;
      el.setAttribute('data-embed-stripped', String(p.stripped || 0));
    }
    el.appendChild(body);
    /* 【tmwlgpqxk】观察这个块元素的尺寸变化（见 observeBlockSize 的说明） */
    observeBlockSize(el);
    /* ---- 【2026-11-24】右下角改尺寸把手（**收纳态不建**：44px 横条上改了看不见）----
     * 为什么位置/光标/外观全用 **inline style**（这工程里少见的写法）：
     * 本批边界不允许改 `renderer/style.css`，而块的几何口径只认"画出来的盒子" ——
     * 把手**不能**改盒子的 `width/height`/`border`（那会挪动锚点与收据），所以只画一条角上的斜纹。
     * 绝对定位的包含块 = 块自己（CSS 里 `.mm-embed-block` 已是 `position:absolute`）。 */
    if (!size.collapsed) {
      const hd = doc.createElement('div');
      hd.className = RESIZE_CLASS;
      hd.setAttribute('data-embed-resize', '1');
      hd.setAttribute('role', 'separator');
      hd.setAttribute('aria-label', '拖动改变块大小');
      hd.title = '拖动改变块大小';
      hd.style.position = 'absolute';
      hd.style.right = '0';
      hd.style.bottom = '0';
      hd.style.width = GESTURE.handlePx + 'px';
      hd.style.height = GESTURE.handlePx + 'px';
      hd.style.cursor = 'nwse-resize';
      /* 内联→CSS：原给缩放手柄写内联背景（135° 渐变）⇒ .mm-embed-resize-hd（卡 tmwdingku） */
      hd.classList.add('mm-embed-resize-hd');
      hd.style.borderBottomRightRadius = 'var(--r-card)';
      hd.addEventListener('mousedown', (e) => {
        if (e && e.button !== 0 && e.button !== undefined) return;
        if (e && e.preventDefault) e.preventDefault();
        if (e && e.stopPropagation) e.stopPropagation();   // 不吃进"拖块本体"
        beginBlockResize(node, el, e);
      });
      el.appendChild(hd);
    }
    /* 【本批 ③】点块本体 ⇒ 选中这个块（复用节点选中那一套状态，见 onBlockClick）。
     * 绑在**块元素自己**身上（而不是文档级委托）：块随宿主挂/摘、随签名重建，
     * 监听器跟着元素走，不需要"谁在什么时候补绑"的第二份记账。 */
    el.addEventListener('click', (e) => { onBlockClick(node, e); });
    /* 【2026-11-24】按在块本体的**空白处**（不是摘要 / 不是「展开」/ 不是条目 / 不是把手）⇒ 可拖。
     * ⚠️ mousedown **不** `preventDefault`：没过 4px 阈值时它仍是一次普通点击（开详情/选中照常）。 */
    el.addEventListener('mousedown', (e) => {
      if (e && e.button !== 0 && e.button !== undefined) return;
      if (isBlockChrome(e && e.target, e)) return;
      beginBlockDrag(node, el, e);
    });
    /* 【tmw4vagkz】块挂进 DOM 时把 SMIL 动画按 reduced-motion 的口径暂停/恢复（SVG 的
     * `<animate>` 不吃 CSS 的 animation:none，只能调 SVG 自己的 pauseAnimations）。 */
    syncSmilMotion();
    return el;
  }

  /* ================= 【本批 ③】块的选择（复用既有选区状态） =================
   * 口径（三条，缺一条就变成"第二套选中"）：
   *   ① **共用同一套状态**：选中记录在 `renderer/app-view.js` 的 `fdSelection/fdSelectionRaw`
   *      （画面上那圈虚线就是它），经 `MM.applySelection` 写 —— 本模块**不存任何选中状态**；
   *   ② **只读推导**：宿主上的 `data-selected` 与 `embedStats().selected` 都由"当前选区里
   *      哪些 id 身上有块"**算出来**（`selectedIdSet` + `embedOf().present`），一处实现、两个出口；
   *   ③ **点别处清除**不用本模块管：app-view 的"按下框外 ⇒ clearSelection"已经是那条路
   *      （选区变了它会回调 `MM.embedPaintSelection` 把记号刷掉）。 */

  /** 当前选中的 id 集合（**只读**既有选区读数）：`getSelectionRaw()`（"我点过谁"）
   *  **并上** `getSelection().ids`（树操作集）—— 与 `renderer/viewport-cull.js` 的 `alwaysIds`
   *  同一个并法（那边决定"谁常挂"，这边决定"谁带高亮"，两处**读同一个状态**所以不会漂）。 */
  function selectedIdSet() {
    const out = new Set();
    const add = (id) => { if (id !== undefined && id !== null && id !== '') out.add(String(id)); };
    try { (MM.getSelectionRaw ? (MM.getSelectionRaw() || []) : []).forEach(add); }
    catch (e) { /* 读数坏了不该让上色停摆 */ }
    try {
      const s = MM.getSelection ? MM.getSelection() : null;
      ((s && s.ids) || []).forEach(add);
    } catch (e) { /* 同上 */ }
    return out;
  }

  /** 选中的**块** id 列表（`embedStats().selected` 的唯一来源）。
   *  判据 = "这个被选中的节点身上**有 embed**"（`embedOf().present`，与画块同一份判定）。 */
  function selectedBlockIds() {
    const j = (MM.state && MM.state.jm) || null;
    const out = [];
    selectedIdSet().forEach((id) => {
      let node = null;
      try { node = (j && MM.adapter) ? MM.adapter.getNode(j, id) : null; } catch (e) { node = null; }
      if (node && embedOf(node).present) out.push(id);
    });
    return out;
  }

  /** 幂等贴/摘宿主的 `data-selected`（**只在这里写这个属性**）。`@returns {number} 改过 1 / 没改 0` */
  function markSel(el, on) {
    if (!el || !el.getAttribute) return 0;
    const cur = el.getAttribute('data-selected');
    if (on) {
      if (cur === '1') return 0;
      if (el.setAttribute) el.setAttribute('data-selected', '1');
      return 1;
    }
    if (cur === null || cur === undefined) return 0;
    if (el.removeAttribute) el.removeAttribute('data-selected');
    return 1;
  }

  /** 宿主身上是不是"有块"（读 `data-mm-embed`：`syncBlocks` 挂块的同一处写的，
   *  比每次 `querySelector('.mm-embed-block')` 便宜，且对**已摘下的**元素照样读得到）。 */
  function hostHasBlock(el) {
    return !!(el && el.getAttribute && (el.getAttribute('data-mm-embed') || '') !== '');
  }

  /** 「点块本体」的唯一判定与落点（③）。
   *  · **不算**"点块本体"的三类：摘要文字、`展开` 按钮、**画出来的条目**（`MM.embedHitTest` 命中）；
   *    ——条目是块里被画出来的对象，以后菜单/详情要挂在它们身上，这里先把口子留出来；
   *  · 条目判定走 `MM.embedHitTest`（块内命中的**唯一**只读实现），不在这里另写一套几何；
   *  · 选中走 `MM.selectEmbedBlock`（app-core：它再调 app-view 的 `applySelection`）。
   *    没有那个入口 ⇒ **不静默**：状态栏说一句（与「展开」按钮同一条纪律）。 */
  function onBlockClick(node, e) {
    const t = (e && e.target) || null;
    if (t && t.closest && (t.closest('.mm-embed-summary') || t.closest('.mm-embed-expand'))) return;
    if (MM.embedHitTest && e && typeof e.clientX === 'number' && typeof e.clientY === 'number') {
      let hit = null;
      try { hit = MM.embedHitTest(e.clientX, e.clientY); } catch (err) { hit = null; }
      if (hit) return;                        // 点在条目上 ⇒ 不当作"点了块本体"
    }
    const id = (node && node.id !== undefined && node.id !== null) ? String(node.id) : '';
    if (!id) return;
    if (typeof MM.selectEmbedBlock === 'function') {
      try {
        const r = MM.selectEmbedBlock(id);
        if (r && r.ok === false && MM.setStatus) MM.setStatus('选中块失败：' + (r.reason || '未知原因'), true);
      } catch (err) { /* 选中坏了不该拦点击 */ }
    } else if (MM.setStatus) {
      /* 已删红字 */;
    }
  }

  /* ================= 【2026-11-24】块本体：拖动 / 改尺寸（唯一的指针实现在这里） =================
   * 口径（三条，对应任务书 1 / 2 / 3 条）：
   *   ① **拖动不写盘**：拖动过程中只改块的 inline `transform`（纯 DOM，一个字节数据都不动）；
   *      松手才把这一次的**屏幕位移一次**交给 `MM.nudgeOffsetRoot` —— 那是树偏移推进的**唯一实现**
   *      （`renderer/app-view.js`），内部 `/fdView.s`、落到节点的 `transform`、并按既有链路通知
   *      连线/收据/裁剪重算。⇒ 缩放、平移之后位置自动仍然对（同一份几何），"还原视图"也能清掉它。
   *   ② **尺寸只经 `MM.setNodeEmbed`**：过程只改 DOM 的 `width/height`，松手写一次 `w/h`
   *      （唯一写盘口，白名单字段照旧）；下限用 `GESTURE.minW/minH`，上限用契约 `LIMITS`。
   *   ③ **收纳态不建把手**：`buildBlock` 只在非收纳态建（44px 横条上改尺寸 = 改了看不见）。
   *
   * 与画布既有手势的分工（**必须**，否则一次拖动被推两次）：`app-view.js` 的"直接拖节点"在
   * `MM.embedPressOwnsGesture(target)` 为真时**让位**（它的 mousedown 捕获阶段直接 return）。
   * ⚠️ 为什么"拖块"= 推**宿主节点**的树偏移，而不是新增一张块偏移表：块是节点的视觉替身，
   *    "它现在在哪儿"在这工程里只有 `treeOffsets` 这一处记账（内存）+ `meta.themeOffsets` /
   *    `meta.nodeOffsets`（盘上）。再开一张表 = 两份几何，必然与连线/收据/裁剪漂（本工程反复治的病）。
   *    代价：宿主节点的**子树**跟着走（那正是既有"拖子树根"的语义，不是新语义）。 */
  let blockDrag = null;
  let blockResize = null;
  let gestureSeq = 0;
  const lastGesture = { drag: null, resize: null, abort: null };
  /** 手势**写数据**的次数（只读读数）：`offsets` = 树偏移写了几次；`sizes` = `setNodeEmbed` 写了几次。
   *  判据 ①/③ 直接读它证明"过程 0 次、松手 1 次"（不必去猜实现细节）。 */
  const gestureWrites = { offsets: 0, sizes: 0 };
  let gestureBound = false;

  /** 当前画布缩放（`MM.getPanState().s` —— 与树偏移**同一份**视图几何，不另读一套） */
  function blockScale() {
    try {
      const p = MM.getPanState ? MM.getPanState() : null;
      if (p && typeof p.s === 'number' && p.s > 0) return p.s;
    } catch (e) { /* 拿不到就按 1：宁可位移小一点，也不要 NaN 把块甩飞 */ }
    return 1;
  }

  /** 宿主节点**自己**那一格树偏移（拖动起势的快照；没有 = 自动布局位置）。
   *  读的是 `app-view.js` 的既有读取口 `MM.ownOffsetOf`（= `ownOffsetFor`，不含祖先的），
   *  **不是** `MM.treeOffsetOf`（那是"到根这条路上的和"）—— 推偏移时 base 必须是同一格的起点，
   *  拿累计值当 base 会在"祖先也偏移过"时把祖先那一段吃掉。 */
  function ownOffsetSnapshot(nodeId) {
    let o = null;
    try { o = (MM.ownOffsetOf ? MM.ownOffsetOf(nodeId) : null); } catch (e) { o = null; }
    return (o && typeof o.x === 'number' && typeof o.y === 'number') ? { x: o.x, y: o.y } : { x: 0, y: 0 };
  }

  /** 按在这个位置上算不算"块内的装饰/控件"（= **不是**块本体）。
   *  · 摘要文字 / 「展开」按钮 / 改尺寸把手 ⇒ 是（它们各有各的语义，别被拖走）；
   *  · 块内**条目**（`MM.embedHitTest` 命中）⇒ 是（条目以后要挂菜单/详情，先把口子留出来）；
   *  · 其余（块体空白处 / 标题行）⇒ 不是 ⇒ 可以拖。
   *  与 `onBlockClick` 的"不算点块本体"那三类**同一套口径**（同一份排除逻辑，不各写一份）。 */
  function isBlockChrome(target, e) {
    if (target && target.closest && (target.closest('.' + RESIZE_CLASS)
      || target.closest('.mm-embed-summary') || target.closest('.mm-embed-expand')
      || target.closest('.mm-embed-tools'))) return true;
    if (e && MM.embedHitTest && typeof e.clientX === 'number' && typeof e.clientY === 'number') {
      let hit = null;
      try { hit = MM.embedHitTest(e.clientX, e.clientY); } catch (err) { hit = null; }
      if (hit) return true;
    }
    return false;
  }

  /** **视图层让位的唯一判据**：这次按下是不是"块的手势"（是 ⇒ `app-view.js` 不挂节点拖动）。
   *  · 落在 `.mm-embed-block` 里、且**不在**摘要/「展开」按钮上 ⇒ 是（空白处与把手都算 ⇒ 视图层必须让位，
   *    否则两边都推同一份树偏移 = 双倍位移）；
   *  · 摘要/「展开」**不接管** —— 它们与从前一样（按下去仍是"拖节点"），行为零变化。 */
  function embedPressOwnsGesture(target) {
    if (!target || !target.closest) return false;
    if (!target.closest('.' + BLOCK_CLASS)) return false;
    if (target.closest('.mm-embed-summary') || target.closest('.mm-embed-expand')
      || target.closest('.mm-embed-tools')) return false;
    return true;
  }

  /** 一次块手势收尾（块被重建 / 换了块 ⇒ 就地放弃，不写任何数据）。
   *  不静默：真拖过就报一句（和详情框"拖出窗口即收尾"同一条纪律）。 */
  function abortBlockGesture(why) {
    const d = blockDrag, r = blockResize;
    blockDrag = null;
    blockResize = null;
    if (d && d.el) {
      if (d.el.style) d.el.style.transform = '';
      if (d.el.classList) d.el.classList.remove(BLOCK_CLASS + '-dragging');
    }
    if (!d && !r) return false;
    lastGesture.abort = { kind: d ? 'drag' : 'resize', reason: String(why == null ? '' : why) };
    if (MM.setStatus && ((d && d.armed) || (r && r.armed))) {
      MM.setStatus('块手势已中止（' + (why || '?') + '）：位置/尺寸未改', true);
    }
    return true;
  }

  /** 起势：按在块本体的空白处（**不** preventDefault —— 没过阈值时还要让"点击开详情/选中"照常发生） */
  function beginBlockDrag(node, el, e) {
    const id = nodeIdOf(node);
    if (!id || !el || !e) return false;
    /* 显式拖动模式（右键「拖动树 / 拖动此子树 / 同级重排 / 重挂父」）优先：那一档在画布上本来就要用手势，
     * 块不再抢（否则同一份树偏移被两边各推一次 ⇒ 拖动中看着走两倍、松手又只剩一份）。
     * ⚠️ 这是"让位"而不是"禁用"：退出拖动模式后块照常可拖。 */
    try {
      if (MM.dragModeActive && MM.dragModeActive()) {
        if (MM.setStatus) MM.setStatus('拖动模式下由画布接管（退出拖动模式后可直接拖块）', false);
        return false;
      }
    } catch (err) { /* 读不到模式就按"没在拖动模式"处理（不因为一个读数坏掉就禁掉拖动） */ }
    /* 根节点的块：`treeOffsetFor` 从 root 的子节点起算（root 是容器，给它偏移没有意义）⇒
     * 拖了也不会动。**响亮说**，别做成"看着在拖、松手弹回去"（静默的同一类坏法）。 */
    let rootId = '';
    try {
      const jm = MM.state && MM.state.jm;
      const root = (jm && MM.adapter && MM.adapter.getRoot) ? MM.adapter.getRoot(jm) : null;
      rootId = (root && root.id !== undefined && root.id !== null) ? String(root.id) : '';
    } catch (err) { rootId = ''; }
    if (rootId && rootId === id) {
      if (MM.setStatus) MM.setStatus('根节点的块不能单独拖（树偏移从根的直接子节点起算）', true);
      return false;
    }
    blockResize = null;
    blockDrag = {
      nodeId: id, topic: String((node && node.topic) || ''), el: el,
      x0: e.clientX, y0: e.clientY,
      armed: false, dx: 0, dy: 0, dxScreen: 0, dyScreen: 0,
      base: ownOffsetSnapshot(id), seq: ++gestureSeq, at: Date.now()
    };
    bindBlockGestures();
    return true;
  }

  function moveBlockDrag(e) {
    const d = blockDrag;
    if (!d || !e) return false;
    if (!stillMounted(d.el)) { abortBlockGesture('块已被重建'); return false; }
    const dxS = (typeof e.clientX === 'number' ? e.clientX : 0) - d.x0;
    const dyS = (typeof e.clientY === 'number' ? e.clientY : 0) - d.y0;
    if (!d.armed) {
      /* 阈值以下：**什么都不做**（既不动 DOM、也不写数据）⇒ 阈值内的一次点击与从前逐项相同 */
      if (Math.abs(dxS) < GESTURE.dragThresholdPx && Math.abs(dyS) < GESTURE.dragThresholdPx) return false;
      d.armed = true;
      if (d.el.classList) d.el.classList.add(BLOCK_CLASS + '-dragging');
    }
    if (e.preventDefault) e.preventDefault();   // 真的在拖了才吞默认动作（文本选择等）
    const S = blockScale();
    d.dxScreen = dxS; d.dyScreen = dyS;
    d.dx = dxS / S; d.dy = dyS / S;
    /* 只改 DOM。**必须连带 CSS 那一段 `translate(-50%,-50%)`**（`.mm-embed-block` 靠它居中在宿主上）：
     * 只写自己那段位移 = 拖动一开始块就向右下跳半个块（假 DOM 里量不到，真机上一眼可见）。 */
    if (d.el.style) {
      d.el.style.transform = 'translate(-50%, -50%) translate('
        + (Math.round(d.dx * 10) / 10) + 'px,' + (Math.round(d.dy * 10) / 10) + 'px)';
    }
    return true;
  }

  /** 松手：**这一次拖动只写一处数据**（既有的树偏移），且把块的临时位移清掉（不叠两层）。 */
  function endBlockDrag() {
    const d = blockDrag;
    blockDrag = null;
    if (!d) return false;
    if (d.el && d.el.classList) d.el.classList.remove(BLOCK_CLASS + '-dragging');
    if (!d.armed) return false;            // 没过阈值 = 一次点击：DOM 没动过、数据一个字节不写
    let ok = false;
    if (typeof MM.nudgeOffsetRoot === 'function') {
      try {
        const o = MM.nudgeOffsetRoot(d.nodeId, d.base, d.dxScreen, d.dyScreen);
        ok = !!o;
        if (ok) gestureWrites.offsets += 1;   // ★ 松手这一下，偏移结构只被写这一次
      } catch (err) { ok = false; }
    }
    /* 偏移已由**宿主节点的 transform** 承担 ⇒ 块自己的临时位移必须清掉（叠两层 = 位移双倍） */
    if (d.el && d.el.style) d.el.style.transform = '';
    lastGesture.drag = {
      nodeId: d.nodeId, topic: d.topic,
      dx: Math.round(d.dx * 10) / 10, dy: Math.round(d.dy * 10) / 10,
      dxScreen: d.dxScreen, dyScreen: d.dyScreen, base: { x: d.base.x, y: d.base.y },
      ok: ok, at: Date.now()
    };
    if (MM.setStatus) {
      if (!ok) MM.setStatus('位置已复位：拖动没记进偏移', true);
      else {
        MM.setStatus('已移动块「' + (d.topic || d.nodeId) + '」：偏移记在树偏移里'
          + '（保存时随 meta.nodeOffsets / meta.themeOffsets 落盘，「还原视图」可清掉）');
      }
    }
    return ok;
  }

  /** 起势：按在右下角把手上（把手自己已 `stopPropagation`，不吃进块的拖动） */
  function beginBlockResize(node, el, e) {
    const id = nodeIdOf(node);
    const info = embedOf(node);
    if (!id || !el || !e || !info.present) return false;
    try {
      if (MM.dragModeActive && MM.dragModeActive()) {   // 同上：拖动模式下画布手势优先
        if (MM.setStatus) MM.setStatus('拖动模式下不给改尺寸（退出拖动模式后再改）', false);
        return false;
      }
    } catch (err) { /* 同 beginBlockDrag */ }
    if (info.collapsed) {   // 防御：收纳态**不建把手**（见 buildBlock），走到这里说明有第二处入口
      if (MM.setStatus) MM.setStatus('收纳态的块不给改尺寸（先展开再改）', true);
      return false;
    }
    const st = el.style || {};
    const w0 = Math.round(parseFloat(st.width) || info.size.w);
    const h0 = Math.round(parseFloat(st.height) || info.size.h);
    blockDrag = null;
    blockResize = {
      nodeId: id, topic: String((node && node.topic) || ''), node: node, el: el,
      x0: e.clientX, y0: e.clientY, w0: w0, h0: h0, w: w0, h: h0,
      armed: false, seq: ++gestureSeq, at: Date.now()
    };
    bindBlockGestures();
    return true;
  }

  function moveBlockResize(e) {
    const r = blockResize;
    if (!r || !e) return false;
    if (!stillMounted(r.el)) { abortBlockGesture('块已被重建'); return false; }
    const S = blockScale() || 1;
    const dx = ((typeof e.clientX === 'number' ? e.clientX : 0) - r.x0) / S;
    const dy = ((typeof e.clientY === 'number' ? e.clientY : 0) - r.y0) / S;
    if (!r.armed) {
      if (Math.abs(dx) < GESTURE.dragThresholdPx && Math.abs(dy) < GESTURE.dragThresholdPx) return false;
      r.armed = true;
    }
    if (e.preventDefault) e.preventDefault();
    /* 过程只改 DOM；夹取在这里做一次（下限 `GESTURE.minW/minH`，上限契约 `LIMITS`）⇒
     * 用户拖过头时看到的就是"到头了"，不是"松手才跳回来"。 */
    r.w = Math.max(GESTURE.minW, Math.min(LIMITS.maxW, Math.round(r.w0 + dx)));
    r.h = Math.max(GESTURE.minH, Math.min(LIMITS.maxH, Math.round(r.h0 + dy)));
    if (r.el.style) { r.el.style.width = r.w + 'px'; r.el.style.height = r.h + 'px'; }
    /* 【tmwkrlfbm】拖拽改尺寸同样要作废节点尺寸缓存（否则边仍按旧盒子算端点） */
    try { if (MM.invalidateNodeSizes) MM.invalidateNodeSizes(); } catch (e) { /* 作废失败不影响拖拽 */ }
    return true;
  }

  /** 松手：**这一次改尺寸只写一次数据**，且唯一通道是 `MM.setNodeEmbed`。
   *  写完立刻 `noteUserSize` ⇒ 后续 mermaid 异步渲染**不会**把用户定的尺寸覆盖掉。 */
  function endBlockResize() {
    const r = blockResize;
    blockResize = null;
    if (!r) return false;
    if (!r.armed) return false;
    if (!stillMounted(r.el)) { abortBlockGesture('块已被重建'); return false; }
    const w = Math.max(GESTURE.minW, Math.min(LIMITS.maxW, Math.round(r.w)));
    const h = Math.max(GESTURE.minH, Math.min(LIMITS.maxH, Math.round(r.h)));
    const node = r.node;
    const raw = node && node.data && node.data.embed;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      if (MM.setStatus) MM.setStatus('改尺寸失败：这个节点的块已经没了', true);
      return false;
    }
    if (typeof MM.setNodeEmbed !== 'function') {
      /* 已删红字（tmwcwt6vv）：缺内部入口 */;
      return false;
    }
    /* 保留原 embed 的其余字段（kind / src / layers / collapsed）—— `setNodeEmbed` 自己会白名单化，
     * 这里只负责"别把块的内容带走"（少带 `layers` 就等于把分层块写成空白）。 */
    const next = {};
    Object.keys(raw).forEach((k) => { next[k] = raw[k]; });
    next.w = w; next.h = h;
    let res = null;
    try { res = MM.setNodeEmbed(r.nodeId, next); } catch (err) { res = null; }
    const wrote = !!(res && res.wrote);
    if (wrote) {
      gestureWrites.sizes += 1;                     // ★ 松手这一下，`setNodeEmbed` 只成功写了这一次
      noteUserSize(r.nodeId, node.data.embed, w, h);
    }
    lastGesture.resize = { nodeId: r.nodeId, topic: r.topic, w: w, h: h, ok: wrote, at: Date.now() };
    if (MM.setStatus) {
      if (!wrote) MM.setStatus('改尺寸失败：' + ((res && res.reason) || '未知原因'), true);
      else MM.setStatus('块「' + (r.topic || r.nodeId) + '」尺寸改为 ' + w + '×' + h + '（记得保存）');
    }
    return wrote;
  }

  /** 全局指针绑定（**只绑一次**；与 `app-detail-drag.js` 的 `bindFdGlobalDrag` 同一条幂等纪律）。
   *  只在**有手势进行中**时才做事（`blockDrag/blockResize` 为 null ⇒ 立刻返回）⇒ 对既有交互零干扰。 */
  function bindBlockGestures() {
    if (gestureBound) return;
    gestureBound = true;
    document.addEventListener('mousemove', (e) => {
      if (blockResize) { moveBlockResize(e); return; }
      if (blockDrag) moveBlockDrag(e);
    });
    document.addEventListener('mouseup', () => {
      if (blockResize) endBlockResize();
      if (blockDrag) endBlockDrag();
    });
    /* 【tmw6x0ill】ESC 中止块手势：拖到一半按 ESC ⇒ **不写偏移**、块回原位。
     * 诊断前这里**没有任何 ESC 绑定**（探针实测：ESC 后偏移 80,40 照写、块留在新位置）。
     * 只在该手势真的进行中才拦，且不吞其它 ESC 用途。 */
    document.addEventListener('keydown', (e) => {
      const k = (e && (e.key || e.code)) || '';
      if (k !== 'Escape' && k !== 'Esc') return;
      if (!blockDrag && !blockResize) return;
      abortBlockGesture('按了 ESC');
      if (e.preventDefault) e.preventDefault();
      if (e.stopPropagation) e.stopPropagation();
    });
    /* 指针拖出软件窗口后浏览器可能不再派发 mousemove ⇒ 用 mouseout 兜底收尾（与详情框同一手法） */
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('mouseout', (e) => {
        if (e && e.relatedTarget) return;      // 仍是在窗口内元素间移动
        if (blockResize) endBlockResize();
        if (blockDrag) endBlockDrag();
      });
    }
  }

  /** 手势现状读数（**只读**；判据/调试用，不参与业务）：
   *  `{drag, resize, lastDrag, lastResize, lastAbort, writes:{offsets,sizes}, bound}` */
  function gestureReadout() {
    return {
      drag: blockDrag ? {
        nodeId: blockDrag.nodeId, armed: blockDrag.armed,
        dx: blockDrag.dx, dy: blockDrag.dy,
        dxScreen: blockDrag.dxScreen, dyScreen: blockDrag.dyScreen,
        base: { x: blockDrag.base.x, y: blockDrag.base.y }
      } : null,
      resize: blockResize ? {
        nodeId: blockResize.nodeId, armed: blockResize.armed,
        w: blockResize.w, h: blockResize.h, w0: blockResize.w0, h0: blockResize.h0
      } : null,
      lastDrag: lastGesture.drag, lastResize: lastGesture.resize,
      lastAbort: lastGesture.abort,
      writes: { offsets: gestureWrites.offsets, sizes: gestureWrites.sizes },
      bound: gestureBound
    };
  }

  /* ================= 【2026-11-25】同屏混排：对齐 / 等间距 / 一键成表 =================
   * 三个动作，**一条铁律**：结果只写进**既有**偏移记账（内存 `treeOffsets[id]` → 盘上
   * `meta.nodeOffsets` / `meta.themeOffsets`），推进只经 `MM.nudgeOffsetRoot`（`renderer/app-view.js`
   * 的"唯一实现"）—— 等价于"用户自己一个一个把块拖过去"，
   * **不是**新的布局字段（不写 `embed`、不写任何 `layout` / `x` / `y` 键、不新增坐标表）。
   *
   * 几何口径（**只有一处**：`blockBoxOf`，六个动作共用）：
   *   · 块的中心 == 宿主节点的中心（CSS：`.mm-embed-block` 是 `left/top:50%` + `translate(-50%,-50%)`，
   *     见 `renderer/style.css` 的那条规则）；
   *   · 宿主节点的盒子向**既有出口**要：`MM.nodeBorderRectOf(id)`（挂载中 ⇒ 真量；
   *     被视口裁剪摘掉 ⇒ 裁剪层用同一口径复算）——**不在这里另写一套 left/top**；
   *   · 块的尺寸向 `renderSizeOf` 要（**渲染尺寸**：收纳态更矮、`mermaid` 认异步渲染后的实测尺寸）。
   *     为什么必须按渲染尺寸而不是数据 `w/h`：否则收纳态 / 异步那一档会"对齐到看不见的边上"。
   *   · 所以本节所有读数是**逻辑画布坐标**（与 `treeOffsets` 同一空间）；写偏移时按 `blockScale()`
   *     换成屏幕位移交给 `nudgeOffsetRoot`（它内部 `/fdView.s`）⇒ 缩放/平移之后仍然对得上。
   *
   * 为什么"最外侧那块"当基准、而不是"第一个选中的"：框选的顺序是命中顺序、不是意图；
   * 而"最外侧"是眼睛能直接验证的那条（左对齐之后所有左边都落在最左那条上）。
   * 居中两档的基准取**选区包围盒的中线**（= 最外侧左/右、上/下两条边的中点）：
   * "取某一块的中心当基准"没有唯一解（取哪一块？），取中线与"最外侧"同一套说法，且整组不跑位。
   *
   * 选区顺序：**成表**按 `MM.getSelection().ids` 的顺序排（顺序即用户意图，不许自己重排）；
   * 等间距按**位置**排序（"首尾不动"只能是位置上最外的那一对，否则"中间"没有定义）。
   */

  /** 三个动作共用的常量（**单一来源**；菜单与判据别各抄一份数字） */
  const ARRANGE = Object.freeze({
    /** 成表的**格间距**（逻辑画布像素） */
    gap: 24,
    /** 对齐六种（名字即语义；`hcenter` = 水平方向居中 ⇒ 各块 cx 相等） */
    alignModes: Object.freeze(['left', 'right', 'top', 'bottom', 'hcenter', 'vcenter']),
    /** 等间距两条轴（`h` = 水平方向等距 ⇒ 左右间隙相等） */
    axes: Object.freeze(['h', 'v'])
  });
  /** 对齐方式的可读名（状态栏文案的**唯一来源**） */
  const ALIGN_LABEL = Object.freeze({
    left: '左对齐', right: '右对齐', top: '顶对齐',
    bottom: '底对齐', hcenter: '水平居中对齐', vcenter: '垂直居中对齐'
  });
  const AXIS_LABEL = Object.freeze({ h: '水平', v: '垂直' });
  /** 最近一次排布动作的读数（只读出口 `embedArrangeLast()`；不参与业务） */
  let lastArrange = null;

  const arrangeRound1 = (v) => Math.round(Number(v) * 10) / 10;

  /** 块在**逻辑画布坐标**里的盒子：中心 = 宿主节点中心，尺寸 = 渲染尺寸。
   *  量不到（节点不在当前树里 / 视图层没载入 / 尺寸为 0）⇒ `null`。
   *  ⚠️ 调用方**不许**把 null 当"跳过"：三个动作都会当场**响亮拒绝**（静默少排一块 = 结果不对但没人知道）。
   *  @returns {{id:string,left:number,top:number,right:number,bottom:number,cx:number,cy:number,w:number,h:number}|null} */
  function blockBoxOf(node) {
    const id = nodeIdOf(node);
    if (!id) return null;
    let nb = null;
    try { nb = (MM.nodeBorderRectOf ? MM.nodeBorderRectOf(id) : null); } catch (e) { nb = null; }
    if (!nb || !isFinite(nb.cx) || !isFinite(nb.cy)) return null;
    const s = renderSizeOf(node);
    const w = Number(s && s.w) || 0, h = Number(s && s.h) || 0;
    if (!(w > 0) || !(h > 0)) return null;
    const cx = Number(nb.cx), cy = Number(nb.cy);
    return {
      id: id,
      left: cx - w / 2, top: cy - h / 2,
      right: cx + w / 2, bottom: cy + h / 2,
      cx: cx, cy: cy, w: w, h: h
    };
  }

  /** 选区里的**块**，按 `MM.getSelection().ids` 的顺序（成表的行/列顺序就是它）。
   *  为什么不直接复用 `selectedBlockIds()`：那个是"先 raw 后 ids"的并集（上色用，顺序无所谓）；
   *  本节要的是**用户那次操作的顺序**，所以优先 `getSelection().ids`，raw 只补漏。
   *  两处共用同一份"这个节点有没有块"的判定（`embedOf().present`）⇒ 不会漂。 */
  function selectedBlocksInOrder() {
    const order = [];
    const push = (v) => {
      if (v === undefined || v === null || v === '') return;
      const s = String(v);
      if (order.indexOf(s) < 0) order.push(s);
    };
    try {
      const sel = MM.getSelection ? MM.getSelection() : null;
      ((sel && sel.ids) || []).forEach(push);
    } catch (e) { /* 读数坏了 ⇒ 还有 raw 那一支 */ }
    try { (MM.getSelectionRaw ? (MM.getSelectionRaw() || []) : []).forEach(push); } catch (e) { /* 同上 */ }
    const j = (MM.state && MM.state.jm) || null;
    const out = [];
    order.forEach((id) => {
      let node = null;
      try { node = (j && MM.adapter) ? MM.adapter.getNode(j, id) : null; } catch (e) { node = null; }
      if (node && embedOf(node).present) out.push({ id: id, node: node });
    });
    return out;
  }

  /** 拒绝（**唯一形状**：状态栏一句 + 返回值）—— 三个动作的所有边界都走它。
   *  为什么统一：分散着写就会出现"某个边界悄悄 return"（点了没反应 = 静默那类坏法）。 */
  function arrangeRefuse(kind, msg) {
    if (MM.setStatus) MM.setStatus(msg, true);
    lastArrange = { ok: false, kind: kind, reason: msg, count: 0, writes: 0, at: Date.now() };
    return { ok: false, kind: kind, reason: msg, count: 0, writes: 0 };
  }

  /** 收齐这一批要排的块（数量不够 / 量不到位置 / **有祖孙** ⇒ 拒绝并**说清缺什么**） */
  function arrangeBoxes(kind, need, actionLabel) {
    if (typeof MM.nudgeOffsetRoot !== 'function') {
      return { err: arrangeRefuse(kind, actionLabel + '没接线（缺 MM.nudgeOffsetRoot：树偏移推进的唯一实现）') };
    }
    const list = selectedBlocksInOrder();
    if (!list.length) {
      return { err: arrangeRefuse(kind, actionLabel + '：当前选区里一个块都没有（先点块选中，再回来用这一项）') };
    }
    if (list.length < need) {
      return { err: arrangeRefuse(kind, actionLabel + '要选中至少 ' + need + ' 个块（当前 ' + list.length + ' 个）') };
    }
    const boxes = [];
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const b = blockBoxOf(it.node);
      if (!b) {
        return {
          err: arrangeRefuse(kind, actionLabel + '：量不到块「' + (it.node.topic || it.id) + '」的位置'
            + '（节点不在当前树里，或视图层没载入 ⇒ 位置一个像素都没改）')
        };
      }
      b.nodeRef = it.node;      // 只给"排完之后自检"用（不写进任何读数）
      boxes.push(b);
    }
    /* **祖孙同选 ⇒ 拒绝**（不是"小心一点"，是这条模型根本表达不了）：
     * 树偏移是**按节点**记的，落 DOM 时是"沿祖先链求和"（`renderer/app-view.js` 的 `treeOffsetFor`）
     * ⇒ 移动祖先会**带着后代一起走**。于是"把父块和子块左对齐"必然一边对齐、另一边被拖歪，
     * 而屏幕上看不出是谁的错。宁可当场拒绝并说清怎么办（只选同一父下的块），
     * 也不要做成"看着排好了、其实没齐"（静默的同一类坏法）。 */
    const nested = nestedPairsIn(boxes);
    if (nested.length) {
      const pair = nested[0];
      return {
        err: arrangeRefuse(kind, actionLabel + '：选区里有祖孙关系（「' + pair[0] + '」是「' + pair[1] + '」的祖先）'
          + '⇒ 移动祖先会带着后代一起走，排不齐（这是树偏移的按节点语义，不是没实现）。'
          + '请只选同一父节点下的块，或把祖先单独挪开再排')
      };
    }
    return { boxes: boxes };
  }

  /** 选中的块里有没有"祖孙同选"（返回 `[[祖先id, 后代id], …]`；没有 ⇒ `[]`）。
   *  只看**选区内部**：祖先链上第一个命中的选中项就是那一对（更远的祖先由它自己那一对负责）。 */
  function nestedPairsIn(boxes) {
    const ids = Object.create(null);
    boxes.forEach((b) => { ids[b.id] = true; });
    const out = [];
    boxes.forEach((b) => {
      let n = b.nodeRef ? b.nodeRef.parent : null;
      while (n) {
        const pid = (n.id === undefined || n.id === null) ? '' : String(n.id);
        if (pid && ids[pid]) { out.push([pid, b.id]); break; }
        n = n.parent;
      }
    });
    return out;
  }

  /** 把一批目标盒子落进**既有偏移记账**：每个参与块**恰好一次** `nudgeOffsetRoot`
   *  （判据 ④ 直接数这个：写偏移的次数 == 参与块数）。
   *  `targetOf(box)` → `{left, top}`（逻辑画布坐标；**只认这两个**，宽高不改）。
   *  ⚠️ 零位移也照样写一次（基准那一块）：这样"写了几次"恒等于"参与了几块"，读数可断言；
   *     零偏移落进 `treeOffsets` 是 `{0,0}`，`collectOffsets` 会把零偏移当无偏移丢掉 ⇒ 盘上不多出键。
   *  @returns {{writes:number, missed:string[]}} */
  function applyBoxTargets(boxes, targetOf) {
    const scale = blockScale() || 1;
    let writes = 0;
    const missed = [];
    boxes.forEach((b) => {
      const t = targetOf(b) || { left: b.left, top: b.top };
      const dx = arrangeRound1(Number(t.left) - b.left);
      const dy = arrangeRound1(Number(t.top) - b.top);
      const base = ownOffsetSnapshot(b.id);        // 与拖块同一个起势快照口径（不含祖先那一段）
      let ok = false;
      try { ok = !!MM.nudgeOffsetRoot(b.id, base, dx * scale, dy * scale); } catch (e) { ok = false; }
      if (ok) writes++; else missed.push(b.id);
    });
    return { writes: writes, missed: missed };
  }

  /** 排完之后**自己量一遍**：结果的唯一验收口径（眼睛看到的就是块盒子）。
   *  为什么必须有这一层：偏移是"按节点"写的，而块盒子是"沿祖先链求和"算出来的 ——
   *  只要两者之间有任何一处不成立（选区被外部改过、视图层重排过、节点被重建），
   *  写进去的数字就会**看着对、量着不对**。这种事不许静默（本工程最贵的教训就是这一类）。
   *  @returns {Array} 没落到目标位置的块（`[]` = 自检通过） */
  function verifyArranged(boxes, targetOf, tol) {
    const t2 = (typeof tol === 'number' && tol > 0) ? tol : 1.5;
    const bad = [];
    boxes.forEach((b) => {
      const want = targetOf(b) || { left: b.left, top: b.top };
      const now = b.nodeRef ? blockBoxOf(b.nodeRef) : null;
      if (!now || Math.abs(now.left - want.left) > t2 || Math.abs(now.top - want.top) > t2) {
        bad.push({
          id: b.id,
          wantLeft: arrangeRound1(want.left), wantTop: arrangeRound1(want.top),
          gotLeft: now ? arrangeRound1(now.left) : null, gotTop: now ? arrangeRound1(now.top) : null
        });
      }
    });
    return bad;
  }

  /** 状态栏统一的糟糕前缀（没落进偏移 / 自检没过都在这里说；两样都空 ⇒ 空串） */
  function arrangeWarnPrefix(missed, mismatch) {
    let s = '';
    if (missed && missed.length) s += '（有 ' + missed.length + ' 个块没落进偏移）';
    if (mismatch && mismatch.length) {
      s += '（⚠️ 自检：' + mismatch.length + ' 个块没落到目标位置（容差 ±1.5px），'
        + '多半是选区里有祖孙节点、或视图层重新排过一次）';
    }
    return s;
  }

  /** **对齐**（选中 ≥2 个块）：以选区里**最外侧**那一块为基准，按**渲染尺寸**算。
   *  · `left/right/top/bottom` ⇒ 取最外侧的那条边（最小 left / 最大 right / 最小 top / 最大 bottom）；
   *  · `hcenter/vcenter`     ⇒ 取选区包围盒的中线（最外侧两条边的中点，理由见本节开头）；
   *  · **非对齐方向一个像素不动**（另一半坐标原样回填 ⇒ 位移是纯单向的）。
   *  @returns {{ok:boolean, kind:'align', mode:string, count:number, writes:number, reason?:string,
   *            edges:object, order:string[], targets:Array, missed:string[]}} */
  function alignBlocks(mode) {
    const m = String(mode === undefined || mode === null ? '' : mode);
    if (ARRANGE.alignModes.indexOf(m) < 0) {
      return arrangeRefuse('align', '对齐方式不认识：' + (m || '（空）')
        + '（只支持 ' + ARRANGE.alignModes.join('、') + '）');
    }
    const got = arrangeBoxes('align', 2, ALIGN_LABEL[m]);
    if (got.err) return got.err;
    const boxes = got.boxes;
    let minLeft = Infinity, maxRight = -Infinity, minTop = Infinity, maxBottom = -Infinity;
    boxes.forEach((b) => {
      minLeft = Math.min(minLeft, b.left); maxRight = Math.max(maxRight, b.right);
      minTop = Math.min(minTop, b.top); maxBottom = Math.max(maxBottom, b.bottom);
    });
    const midX = (minLeft + maxRight) / 2, midY = (minTop + maxBottom) / 2;
    const targetOf = (b) => {
      if (m === 'left') return { left: minLeft, top: b.top };
      if (m === 'right') return { left: maxRight - b.w, top: b.top };
      if (m === 'top') return { left: b.left, top: minTop };
      if (m === 'bottom') return { left: b.left, top: maxBottom - b.h };
      if (m === 'hcenter') return { left: midX - b.w / 2, top: b.top };
      return { left: b.left, top: midY - b.h / 2 };          // vcenter
    };
    const applied = applyBoxTargets(boxes, targetOf);
    const mismatch = verifyArranged(boxes, targetOf);
    const ok = applied.missed.length === 0 && mismatch.length === 0;
    const res = {
      ok: ok, kind: 'align', mode: m, label: ALIGN_LABEL[m],
      count: boxes.length, writes: applied.writes, missed: applied.missed, mismatch: mismatch,
      edges: {
        minLeft: arrangeRound1(minLeft), maxRight: arrangeRound1(maxRight),
        minTop: arrangeRound1(minTop), maxBottom: arrangeRound1(maxBottom),
        midX: arrangeRound1(midX), midY: arrangeRound1(midY)
      },
      order: boxes.map((b) => b.id),
      targets: boxes.map((b) => {
        const t = targetOf(b);
        return { id: b.id, left: arrangeRound1(t.left), top: arrangeRound1(t.top) };
      })
    };
    lastArrange = { ok: ok, kind: 'align', mode: m, count: res.count, writes: res.writes, mismatch: mismatch.length, at: Date.now() };
    if (MM.setStatus) {
      const edge = (m === 'left') ? '最左那一块的左边 x=' + res.edges.minLeft
        : (m === 'right') ? '最右那一块的右边 x=' + res.edges.maxRight
          : (m === 'top') ? '最高那一块的上边 y=' + res.edges.minTop
            : (m === 'bottom') ? '最低那一块的下边 y=' + res.edges.maxBottom
              : (m === 'hcenter') ? '选区中线 x=' + res.edges.midX
                : '选区中线 y=' + res.edges.midY;
      MM.setStatus(arrangeWarnPrefix(applied.missed, mismatch)
        + '已' + ALIGN_LABEL[m] + ' ' + boxes.length + ' 个块（基准 = ' + edge
        + '；只改画布偏移，保存时随 meta.nodeOffsets / meta.themeOffsets 落盘，「还原视图」可清掉）', !ok);
    }
    return res;
  }

  /** **等间距**（选中 ≥3 个块）：**首尾不动**，中间按等间距重新分配。
   *  · 排序按**位置**（不是选区顺序）：`h` 按 left、`v` 按 top，同值再按尺寸、再按 id（确定性）；
   *  · "间距"= **块与块之间的空档**（不是中心间距）：`gap = (首.left → 末.right 的跨度 - Σ尺寸) / (n-1)`；
   *    ⇒ 尺寸相同的三块时，中间那块的中心**正好落在首尾的中点**（判据 ② 的口径）；
   *  · 间隙算出来是负的（总宽超过首尾跨度）⇒ 照算（块会重叠），但状态栏**说出来**，不静默。
   *  @returns {{ok:boolean, kind:'distribute', axis:string, count:number, writes:number, gap:number,
   *            reason?:string, order:string[], targets:Array, missed:string[]}} */
  function distributeBlocks(axis) {
    const ax = String(axis === undefined || axis === null ? '' : axis);
    if (ARRANGE.axes.indexOf(ax) < 0) {
      return arrangeRefuse('distribute', '等间距方向不认识：' + (ax || '（空）') + '（只支持 h、v）');
    }
    const got = arrangeBoxes('distribute', 3, AXIS_LABEL[ax] + '等间距');
    if (got.err) return got.err;
    const boxes = got.boxes;
    const horiz = (ax === 'h');
    const startOf = (b) => (horiz ? b.left : b.top);
    const sizeOf = (b) => (horiz ? b.w : b.h);
    const endOf = (b) => (horiz ? b.right : b.bottom);
    const sorted = boxes.slice().sort((a, b) => (startOf(a) - startOf(b))
      || (sizeOf(a) - sizeOf(b)) || (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0)));
    const first = sorted[0], last = sorted[sorted.length - 1];
    const span = endOf(last) - startOf(first);
    const sum = sorted.reduce((n, b) => n + sizeOf(b), 0);
    const gap = (span - sum) / (sorted.length - 1);
    const targets = Object.create(null);
    let cursor = endOf(first) + gap;
    for (let i = 1; i < sorted.length - 1; i++) {
      const b = sorted[i];
      targets[b.id] = horiz ? { left: cursor, top: b.top } : { left: b.left, top: cursor };
      cursor += sizeOf(b) + gap;
    }
    /* 首尾**原样回填**（`targetOf` 拿到空 ⇒ 位移 0，仍然各写一次：次数 == 参与块数） */
    const targetOf = (b) => targets[b.id] || { left: b.left, top: b.top };
    const applied = applyBoxTargets(boxes, targetOf);
    const mismatch = verifyArranged(boxes, targetOf);
    const ok = applied.missed.length === 0 && mismatch.length === 0;
    const res = {
      ok: ok, kind: 'distribute', axis: ax, label: AXIS_LABEL[ax] + '等间距',
      count: boxes.length, writes: applied.writes, missed: applied.missed, mismatch: mismatch,
      gap: arrangeRound1(gap), order: sorted.map((b) => b.id),
      targets: sorted.map((b) => {
        const t = targetOf(b);
        return { id: b.id, left: arrangeRound1(t.left), top: arrangeRound1(t.top), fixed: !targets[b.id] };
      })
    };
    lastArrange = { ok: ok, kind: 'distribute', axis: ax, count: res.count, writes: res.writes, mismatch: mismatch.length, at: Date.now() };
    if (MM.setStatus) {
      MM.setStatus(arrangeWarnPrefix(applied.missed, mismatch)
        + '已' + AXIS_LABEL[ax] + '等间距 ' + boxes.length + ' 个块（首尾不动，间隙 = ' + res.gap + 'px'
        + (gap < 0 ? '；⚠️ 间隙是负的：选区里块的总' + (horiz ? '宽' : '高') + '超过首尾跨度 ⇒ 会重叠' : '')
        + '；只改画布偏移，保存时随 meta.nodeOffsets / meta.themeOffsets 落盘，「还原视图」可清掉）', !ok);
    }
    return res;
  }

  /** 一键成表的**列数**：优先"能整除就整除"，不能整除时 = `ceil(sqrt(n))`。
   *  · "能整除"只在 `[2, n-1]` 里找约数（1 列 / n 列都是一长条，不算"成表"）；
   *  · 多个约数里取最接近 `ceil(sqrt(n))` 的那个（距离相同取**列数大的**，版式更像表）；
   *  · 例：n=2 ⇒ 2、n=3 ⇒ 2（ceil(√3)）、n=4 ⇒ 2、n=5 ⇒ 3（质数无约数 ⇒ ceil(√5)）、
   *        n=6 ⇒ 3、n=8 ⇒ 4、n=9 ⇒ 3、n=12 ⇒ 4。
   *  判据 ③ 直接读 `MM.embedGridCols`，别在别处再写一份。 */
  function gridColsOf(n) {
    const total = Math.floor(Number(n) || 0);
    if (total < 1) return 0;
    const guess = Math.ceil(Math.sqrt(total));
    let best = 0;
    for (let c = 2; c <= total - 1; c++) {
      if (total % c !== 0) continue;
      const d = Math.abs(c - guess);
      const bd = best ? Math.abs(best - guess) : Infinity;
      if (!best || d < bd || (d === bd && c > best)) best = c;
    }
    return best || guess;
  }

  /** **一键成表**（选中 ≥2 个块）：排成行列网格。
   *  口径（逐条，缺一条就不是"表"）：
   *   · 列数 = `gridColsOf(n)`（能整除就整除；不能整除 = ceil(√n)，状态栏说明"按 √n 排"）；
   *   · 行数 = `ceil(n / 列数)`；
   *   · 单元格尺寸 = 选区里**所有块渲染尺寸的 max**（宽、高分别取）；格间距 = `ARRANGE.gap`（24px）；
   *   · **行/列顺序 = 选区顺序**（`getSelection().ids`），行优先（第 i 个 ⇒ 行 floor(i/列)、列 i%列）——
   *     顺序是用户的意图，不许自己按位置重排；
   *   · 整组原点 = 选区原包围盒的左上角（min left / min top）⇒ 排完不会整块飞走；
   *   · 块在格内**左上对齐**（表格语义：列/行边界由格决定，不随块尺寸抖）；
   *   · 排完在状态栏报一句可读结论（几行几列 + 每格最大尺寸 + 列数怎么来的）。
   *  @returns {{ok:boolean, kind:'grid', count:number, writes:number, cols:number, rows:number,
   *            cellW:number, cellH:number, gap:number, originX:number, originY:number,
   *            exact:boolean, order:string[], cells:Array, missed:string[], reason?:string}} */
  function gridBlocks() {
    const got = arrangeBoxes('grid', 2, '一键成表');
    if (got.err) return got.err;
    const boxes = got.boxes;                    // 顺序 = 选区顺序（**不重排**）
    const n = boxes.length;
    const cols = gridColsOf(n);
    const rows = Math.ceil(n / cols);
    let cellW = 0, cellH = 0, originX = Infinity, originY = Infinity;
    boxes.forEach((b) => {
      cellW = Math.max(cellW, b.w); cellH = Math.max(cellH, b.h);
      originX = Math.min(originX, b.left); originY = Math.min(originY, b.top);
    });
    const gap = ARRANGE.gap;
    const cells = boxes.map((b, i) => ({
      id: b.id,
      row: Math.floor(i / cols), col: i % cols,
      left: originX + (i % cols) * (cellW + gap),
      top: originY + Math.floor(i / cols) * (cellH + gap)
    }));
    const byId = Object.create(null);
    cells.forEach((c) => { byId[c.id] = c; });
    const cellTargetOf = (b) => byId[b.id] || { left: b.left, top: b.top };
    const applied = applyBoxTargets(boxes, cellTargetOf);
    const mismatch = verifyArranged(boxes, cellTargetOf);
    const ok = applied.missed.length === 0 && mismatch.length === 0;
    /* "列数怎么来的"必须说准：`n % cols === 0` 才是"整除"，否则是 √n 那一档 */
    const exact = (n % cols === 0) && cols > 1 && cols < n;
    const res = {
      ok: ok, kind: 'grid', count: n, writes: applied.writes, missed: applied.missed, mismatch: mismatch,
      cols: cols, rows: rows, cellW: cellW, cellH: cellH, gap: gap,
      originX: arrangeRound1(originX), originY: arrangeRound1(originY),
      exact: exact, order: cells.map((c) => c.id),
      cells: cells.map((c) => ({ id: c.id, row: c.row, col: c.col, left: arrangeRound1(c.left), top: arrangeRound1(c.top) }))
    };
    lastArrange = { ok: ok, kind: 'grid', count: n, writes: applied.writes, mismatch: mismatch.length, at: Date.now() };
    if (MM.setStatus) {
      MM.setStatus(arrangeWarnPrefix(applied.missed, mismatch)
        + '已排成 ' + cols + ' 列 × ' + rows + ' 行（' + n + ' 个块，每格最大尺寸 ' + cellW + '×' + cellH
        + '，格间距 ' + gap + 'px；'
        + (exact ? '列数 ' + cols + ' 能整除 ' + n : '列数按 √n 排（ceil(√' + n + ') = ' + cols + '）')
        + '；顺序 = 选区顺序；只改画布偏移，保存时随 meta.nodeOffsets / meta.themeOffsets 落盘）', !ok);
    }
    return res;
  }

  /** 把「选中」贴到宿主节点上（`data-selected="1"`）。
   *  调用点：① 选区一变（`app-view.js` 的 `applySelection` / `clearSelection` 各一条钩子）；
   *         ② `syncBlocks` 的末尾（块被重建/删掉之后，新宿主还没有这个记号）。
   *  幂等：没有变化就一个字节都不写（与 `applyShapeToEl` 同一条纪律）。
   *  @returns {number} 这次真的改过几个宿主 */
  function applySelectionMarks(jm) {
    const j = jm || (MM.state && MM.state.jm) || null;
    const host = (j && j.view && j.view.e_panel) || (typeof document !== 'undefined' ? document.getElementById('jsmind_container') : null);
    if (!host || !host.querySelectorAll) return 0;
    const want = selectedIdSet();
    let n = 0;
    hostTargets(j, host).forEach((t) => {
      if (!hostHasBlock(t.el)) return;        // 普通节点的选中呈现是既有的 `mm-sel-raw` 虚线，不是这个属性
      n += markSel(t.el, want.has(String(t.id)));
    });
    return n;
  }

  /** 宿主节点的**唯一遍历**（`syncBlocks` 与 `applySelectionMarks` 共用，别再写第二份）。
   *  先按 `jm.mind.nodes` 收（**含已被视口裁剪摘掉的元素**：摘掉的仍是一棵 DOM 子树，
   *  `querySelector` / `appendChild` 照常可用），再按 DOM 兜底两个缺口：
   *   ① 老库/老桩没有 `jm.mind.nodes` ⇒ 整个遍历走 DOM 那一支，行为与改动前逐项相同；
   *   ② 字典里有节点但拿不到 `_data.view.element` ⇒ 在这里补上（否则"数据里有、DOM 里也有"
   *      的节点会被**静默跳过**，本工程上一批自检夹具正是这种形状）。
   *  去重靠 `seen`：同一个节点不能数两次。
   *  @returns {Array<{id:string, node:object|null, el:Element}>} */
  function hostTargets(j, host) {
    const dict = (j && j.mind && j.mind.nodes) ? j.mind.nodes : null;
    const targets = [];
    const seen = Object.create(null);
    if (dict) {
      for (const nid in dict) {
        const n = dict[nid];
        const el = (n && n._data && n._data.view) ? n._data.view.element : null;
        if (!el) continue;
        seen[String(nid)] = true;
        targets.push({ id: String(nid), node: n, el: el });
      }
    }
    if (host && host.querySelectorAll) {
      host.querySelectorAll('jmnode[nodeid]').forEach((el) => {
        const id = el.getAttribute ? el.getAttribute('nodeid') : null;
        if (!id || seen[id]) return;
        seen[id] = true;
        let node = null;
        try { node = (j && MM.adapter) ? MM.adapter.getNode(j, id) : null; } catch (e) { node = null; }
        targets.push({ id: id, node: node, el: el });
      });
    }
    return targets;
  }

  /** 最近一次**被渲染**的那棵导图（`syncBlocks` 记；报告省略 `jm` 时的最准一档，见 `currentJm`） */
  let lastSyncJm = null;

  /**
   * 把当前树上所有带 `embed` 的节点同步成块（**幂等**：签名没变就不动 DOM）。
   * 调用点：`renderMind` 之后、每次布局之后（展开/折叠/增删）、`setNodeEmbed` 之后。
   * @param {object} [jm] 不传 ⇒ 用 `MM.state.jm`
   * @returns {{blocks:number, failed:number, removed:number, failures:Array, strips:Array,
   *            stripped:number, at:number}}
   */
  function syncBlocks(jm) {
    const j = jm || (MM.state && MM.state.jm) || null;
    /* ★ 记住"这些块是给哪棵树画的"——`blockOverlapReport()` 省略 `jm` 时的**最准那一档**
     * （主窗状态可能还没装好 / 正在换项目；这块一渲染就记下来，比任何时刻状态都可靠）。 */
    if (j) lastSyncJm = j;
    const host = (j && j.view && j.view.e_panel) || (typeof document !== 'undefined' ? document.getElementById('jsmind_container') : null);
    const out = { blocks: 0, failed: 0, removed: 0, failures: [], strips: [], stripped: 0, warnings: [], titles: {}, decisions: [], at: Date.now() };
    if (!host || !host.querySelectorAll || !MM.adapter) { lastSync = out; return out; }
    const doc = host.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc || !doc.createElement) { lastSync = out; return out; }

    /* 遍历**全部节点**，而不是"只遍历挂着的那些"（`host.querySelectorAll('jmnode[nodeid]')`）。
     * 为什么必须改（本批实测最容易坏的一条）：视口裁剪会把视口外的 `jmnode` 从 `jmnodes` 里摘下来，
     * 而 `embedStats()` 的读数（`blocks` / `failed` / `titles` / `warnings`）说的是**数据侧**的事实 ——
     * 它不该随"这个节点此刻在不在文档里"变化。摘掉的元素仍然是一棵 DOM 子树
     * （`querySelector` / `appendChild` 照常可用），所以"给摘掉的节点补块/数它的层"也安全：
     * 块是宿主的子元素，会跟着宿主一起挂回去（`renderer/viewport-cull.js` 的 `attachEl`）。
     * 兜底：拿不到 `jm.mind.nodes`（老桩/老库）⇒ 退回按 DOM 遍历，行为与从前逐项相同。
     * ⚠️ 这份遍历**只有一处实现**（`hostTargets`）：③ 的选中上色读的也是同一份，
     *    否则"哪些宿主算有块"会有两个口径（第二份必然漂）。 */
    const targets = hostTargets(j, host);
    /* 选中集合只取一次（每个宿主都去读一遍选区 = 5429 次数组拷贝） */
    const selSet = selectedIdSet();

    /* 【2026-11-06 · 块参与布局】把块的渲染尺寸写成**宿主节点的足迹**（`min-width/min-height`
     * + 库的缓存尺寸），最后统一重排一次。三条纪律：
     *   ① 只有**尺寸真的变了**才算脏（`setNodeFootprint` 返回布尔）⇒ 幂等，不抖动、不反复重排；
     *   ② 删块/删 embed 要走 `clearNodeFootprint` —— 否则节点永远保持"块那么大"（静默的永态）；
     *   ③ 重排只问 `MM.embedRequestLayout`（app-core 的**唯一重排出口**，带重入保护），
     *      本文件不直接调 `view.relayout()`（那会绕过 app-view 的锚点保持包装）。 */
    let footprintChanged = 0;
    const applyFootprint = (id, info) => {
      if (!MM.adapter || !MM.adapter.setNodeFootprint) return;
      const s = (info && info.size) || {};
      const w = Math.max(1, Math.round(Number(s.w) || 0));
      const h = Math.max(1, Math.round(Number(s.h) || 0));
      if (!w || !h) return;                                  // 量不到尺寸（异步还没好）⇒ 先不占位
      if (MM.adapter.setNodeFootprint(j, id, w + FOOTPRINT_BREATH, h + FOOTPRINT_BREATH)) footprintChanged++;
    };

    targets.forEach((t) => {
      const el = t.el;
      const id = t.id;
      const node = t.node;
      const info = embedOf(node);
      /* 【tmw56vc3b】块重建决策日志（**每块一行**，进 `out.decisions` 与 `embedStats().decisions`）：
       * 为什么要有它：`blocks/failed` 只给汇总数，看不出"这块这次到底重画没有、为什么不重画" ——
       * dev-visual 卡在"改完刷新还是旧内容"时，只能靠猜。决策是**每个块一个三选一**，可逐行读：
       *   reuse   复用现有块（签名一致）；why=failed-state 时表示"复用的是上一次那块的失败态"
       *   rebuild 重建块；why=signature-changed（有旧块但内容变了）/ element-missing（压根没块）
       *   skip    不该有块；why=no-embed（这个节点没有 embed）
       * ⚠️ 只读观测，不改变任何判定分支的顺序与条件。 */
      const decide = (action, why, extra) => {
        out.decisions.push(Object.assign({
          node: id,
          block: (info && info.kind) || '',
          action: action,
          why: why,
        }, extra || {}));
      };
      /* 块"算不算失败"以 **DOM 真相**为准（卡 tmw56vc3b ③ 的根因）：
       * chart 失败时 `renderer/chart.js` 只回一个 `data-chart-ok="0"` 的错误 SVG、**不打** `data-embed-error`
       * ⇒ 只看 `paint.ok` 会把 3 个真失败的图表块记成 failed=0（实测 fix9.log：failed=0 而屏上 3 块在报错）。 */
      const failMarkOf = (el2) => {
        if (!el2 || typeof el2.getAttribute !== 'function') return null;
        if (el2.getAttribute('data-embed-error')) return 'data-embed-error';
        if (typeof el2.querySelector === 'function' && el2.querySelector('[data-chart-ok="0"]')) return 'chart-ok=0';
        return null;
      };
      const bodyTextOf = (el2) => {
        try {
          const b = (typeof el2.querySelector === 'function') ? el2.querySelector('.' + BLOCK_CLASS + '-body') : null;
          return String((b && b.textContent) || '').trim().slice(0, 160);
        } catch (e) { return ''; }
      };
      /* 块不再是 mermaid（改了 kind / 删了块）⇒ 那条渲染记账立刻作废：
       * 否则 `embedStats().mermaid` 里会留一条"上一个块"的相位（读数说的是**现在**，不是历史）。 */
      if ((!info.present || info.kind !== 'mermaid') && mermaidRuns[id]) delete mermaidRuns[id];
      const cur = (el.querySelector && typeof el.querySelector === 'function') ? el.querySelector('.' + BLOCK_CLASS) : null;

      /* 没有 embed ⇒ 把可能残留的块摘掉，并把宿主记号清干净（这是"删掉 embed"那条路的唯一落点） */
      if (!info.present) {
        decide('skip', 'no-embed', { removed: cur ? 1 : 0 });
        if (cur && el.removeChild) { try { el.removeChild(cur); out.removed++; } catch (e) { /* 已经被摘掉 */ } }
        if (el.classList) el.classList.remove(HOST_CLASS);
        if (el.removeAttribute) el.removeAttribute('data-mm-embed');
        /* 块没了 ⇒ 足迹也要撤（节点回到文字大小，邻居回原位）。仅当它**曾有**足迹时才可能变脏。 */
        if (MM.adapter && MM.adapter.clearNodeFootprint && el.getAttribute && el.getAttribute('data-mm-footprint')) {
          if (MM.adapter.clearNodeFootprint(j, id)) footprintChanged++;
          el.removeAttribute('data-mm-footprint');
        }
        markSel(el, false);                                 // 没块了就不该带"块被选中"的记号
        if (layeredIndex[id]) delete layeredIndex[id];      // 命中索引跟着块一起作废（不留指向死元素的条目）
        return;
      }

      /* 幂等：同一份 embed（含"同样的失败原因"）⇒ 不重解析、不重写 DOM */
      const sig = sigOf(info);
      if (cur && cur.getAttribute && cur.getAttribute(SIG_ATTR) === sig) {
        out.blocks++;
        /* 复用这条路也把**决定**记下来（含"复用的是失败态"这种最容易看错的情况）：
         * `failed-state` 的判据来自 DOM（`data-embed-error` / `[data-chart-ok="0"]`），不看 `info.ok`。 */
        const fm = failMarkOf(cur);
        decide('reuse', fm ? 'failed-state' : 'signature-same', {
          sig: sig, sigAttr: String(cur.getAttribute(SIG_ATTR) || ''), failMark: fm,
        });
        markSel(el, selSet.has(id));                        // ③ 选中记号：块没重建也要是**对**的（幂等）
        if (cur.getAttribute('data-embed-error')) { out.failed++; out.failures.push({ id: id, reason: info.reason || '渲染失败' }); }
        else if (fm) {                                       // chart 的错误 SVG：数量与原因都要进读数
          out.failed++;
          out.failures.push({ id: id, reason: info.reason || bodyTextOf(cur) || '图表渲染失败' });
          /* 复用这条路也要把三态补齐（与重建分支同一口径）：重建时补过的 `data-block-state=error`
           * 会随块被复用而留下；但**块可能是更早的版本建的**（那时还没补），所以这里再兜一次，
           * 否则"第二次同步 → 状态属性消失 → 三态计数比 failed 少"这种漂移会静默发生。 */
          if (fm === 'chart-ok=0' && cur.setAttribute) cur.setAttribute('data-block-state', 'error');
        }
        /* 读数要**稳定**：块没重建也得把"按 box 画"的告警交出来，否则调用方读到的告警数会随
         * "这是第一次同步还是第 N 次"变化（同一份数据两次读数不同 = 不可用的读数）。 */
        if (info.spec && info.spec.warnings && info.spec.warnings.length) {
          info.spec.warnings.forEach((x) => out.warnings.push(Object.assign({ id: id }, x)));
        }
        /* 层标题读数同理：块没重建时也要读得到（编辑框保存后立刻读 `embedStats().titles[id]` 就是这一条） */
        if (info.spec && Array.isArray(info.spec.layers)) out.titles[id] = info.spec.layers.map((L) => L.title);
        /* 块没重建**也要**把足迹贴对：尺寸可能在块外被改（Mermaid 渲染完成按实际 SVG 改一次尺寸、
         * 用户拖把手改尺寸、编辑框换 w/h）—— 那几条路都不重建块，只改 `embed.w/h`。 */
        applyFootprint(id, info);
        if (el.setAttribute) el.setAttribute('data-mm-footprint', '1');
        return;
      }

      /* 四种情况在这里**收口**（别在 buildBlock 里再按 kind 分叉第二次）：
       *   · `svg`     ⇒ 消毒后的字符串（`sanitizeSvg`）；
       *   · `layered` ⇒ 元素树（本文件自己画，无字符串解析、无消毒必要）；
       *   · `mermaid` ⇒ **异步**：先只给"占位"（画法在 `queueMermaid`，块挂好之后才启动）；
       *   · 其余（含失败）⇒ 只有 `reason`，块里显示「渲染失败：原因」。 */
      let paint;
      if (!info.ok) {
        paint = { ok: false, reason: info.reason };
      } else if (info.kind === 'layered') {
        paint = { ok: true, mode: 'layered' };
      } else if (info.kind === 'frame') {
        paint = { ok: true, mode: 'frame' };
      } else if (info.kind === 'chart') {
        paint = { ok: true, mode: 'chart' };
      } else if (info.kind === 'ui') {
        paint = { ok: true, mode: 'ui' };
      } else if (info.kind === 'sandbox') {
        paint = { ok: true, mode: 'sandbox' };
      } else if (info.kind === 'mermaid') {
        paint = { ok: true, mode: 'mermaid' };
      } else {
        const s = sanitizeSvg(info.src);
        paint = { ok: s.ok, mode: 'svg', svg: s.svg, strips: s.strips, stripped: s.stripped, reason: s.reason };
      }
      const blockEl = buildBlock(doc, node, info, paint);
      /* 重建的决定 + **按 DOM 判失败**（chart 的错误 SVG 不打 data-embed-error，只看 paint.ok 会漏）。 */
      const rebuiltMark = failMarkOf(blockEl);
      decide('rebuild', cur ? 'signature-changed' : 'element-missing', {
        sig: sig, sigAttr: cur ? String(cur.getAttribute(SIG_ATTR) || '') : null, failMark: rebuiltMark,
      });
      if (cur && el.removeChild) { try { el.removeChild(cur); out.removed++; } catch (e) { /* 同上 */ } }
      el.appendChild(blockEl);
      /* 【2026-11-23】mermaid 的异步渲染**从这里**启动（不是 buildBlock 里）：
       * 此刻块已经挂到宿主上 ⇒ 完成时"这次渲染还算不算数"可以按 DOM 现读（见 stillMounted），
       * 不需要另存一份"我刚把块挂到哪个元素"的记账。收纳态**不渲染**（44px 里没有图可看）。 */
      if (paint.mode === 'mermaid' && !info.size.collapsed) {
        const bodyEl = (typeof blockEl.querySelector === 'function') ? blockEl.querySelector('.' + BLOCK_CLASS + '-body') : null;
        queueMermaid(node, info, blockEl, bodyEl);
      }
      if (el.classList) el.classList.add(HOST_CLASS);          // 宿主节点自己的圆角矩形/文字由 CSS 藏掉
      if (el.setAttribute) el.setAttribute('data-mm-embed', info.kind || '');
      /* 探针与判据按 data-kind 找块（tmw6x0ill）：与 data-mm-embed 同值，多给一个稳定锚点。 */
      if (el.setAttribute) el.setAttribute('data-kind', info.kind || '');
      /* 新挂的块：立刻把足迹贴上去（尺寸由 `info.size` 给 —— 与画出来的块**同一份**口径） */
      applyFootprint(id, info);
      if (el.setAttribute) el.setAttribute('data-mm-footprint', '1');
      markSel(el, selSet.has(id));                             // ③ 选中记号（新块的宿主也要立刻正确）
      out.blocks++;
      /* 失败计数以 **DOM 真相** 为准：`data-embed-error`（svg/layered/ui/sandbox/mermaid 三态）
       * 或 chart 的 `data-chart-ok="0"` 错误 SVG 都算。原因优先取 info.reason，其次读块内文本。 */
      if (rebuiltMark || !info.ok || !paint.ok) {
        out.failed++;
        out.failures.push({ id: id, reason: info.reason || paint.reason || bodyTextOf(blockEl) || '渲染失败', mark: rebuiltMark || null });
      }
      /* 【tmw5777fg + tmw56vc3b】chart 运行期失败只回 `data-chart-ok="0"` 的错误 SVG（没有
       * `data-embed-error`）⇒ 三态口径要**补成 error**，并补一句人话（原有错误 SVG 里只有原因）。
       * 这样 `[data-block-state]` 的计数与 `embedStats().failed` 对同一批块给出同一答案。 */
      if (rebuiltMark === 'chart-ok=0' && blockEl) {
        const failBody = blockEl.querySelector ? blockEl.querySelector('.' + BLOCK_CLASS + '-body') : null;
        if (blockEl.setAttribute) blockEl.setAttribute('data-block-state', 'error');
        if (failBody && failBody.setAttribute) {
          failBody.setAttribute('data-block-state', 'error');
          if (!failBody.querySelector || !failBody.querySelector('.mm-embed-state-note')) {
            const note = doc.createElement('div');
            note.className = 'mm-embed-state-note';
            note.setAttribute('data-block-state', 'error');
            note.textContent = blockStateText({ kind: info.kind, ok: false, reason: info.reason || bodyTextOf(blockEl) }, 'error');
            failBody.appendChild(note);
          }
        }
      }
      /* 分层块的"按 box 画"告警：进读数（可断言），不只 console */
      if (info.spec && info.spec.warnings && info.spec.warnings.length) {
        info.spec.warnings.forEach((x) => out.warnings.push(Object.assign({ id: id }, x)));
      }
      /* 分层块的**层标题读数**（`{ [nodeId]: ['接入层', …] }`）：编辑框保存后判据读它，
       * 不必去反解析 SVG 的 `<text>`（那是画法，这是数据）。 */
      if (info.spec && Array.isArray(info.spec.layers)) out.titles[id] = info.spec.layers.map((L) => L.title);
      if (paint.strips && paint.strips.length) {
        paint.strips.forEach((x) => out.strips.push(Object.assign({ id: id }, x)));
        out.stripped += paint.stripped;
      }
    });
    /* 【块参与布局】足迹变了 ⇒ 请 app-core 重排**一次**（幂等：没变就一次都不排）。
     * 为什么不在循环里排：每排一次要全量遍历节点（`_show()`），N 个带块节点就是 N 次全量重排；
     * 循环后统一排一次，得到的 DOM 与逐次排的最终态相同（同 `collapseBelowRoot` 那条等价性论证）。 */
    out.footprint = { blocks: out.blocks, changed: footprintChanged, relayout: false };
    if (footprintChanged && typeof MM.embedRequestLayout === 'function') {
      try { out.footprint.relayout = !!MM.embedRequestLayout(j); } catch (e) { out.footprint.relayout = false; }
    }
    lastSync = out;
    /* 【tmw4vagkz】块都已挂进 DOM ⇒ 统一按 reduced-motion 口径暂停/恢复 SVG 的 SMIL 动画
     * （放在循环后一次，理由与重排一致：只扫一遍文档）。 */
    try { out.smil = syncSmilMotion(); } catch (e) { out.smil = 0; }
    return out;
  }

  /** 读数（只读；不参与业务）：最近一次同步的块数、失败数、剥掉了什么、"按 box 画"的告警、
   *  **分层块的层标题**（`titles[节点 id] = [标题…]`），以及
   *  **③ 选中的块**（`selected` = 第一个被选中的块 id / `null`；`selectedIds` = 全部）。
   *  ⚠️ `selected` **不是**另存的一份状态：每次从既有选区（`getSelectionRaw` ∪ `getSelection`）
   *     现算 —— 第二份状态必然与虚线框/右键菜单/裁剪的 always-mount 漂（本工程反复治的病）。 */
  function stats() {
    const base = lastSync || { blocks: 0, failed: 0, removed: 0, failures: [], strips: [], stripped: 0, warnings: [], titles: {}, decisions: [], at: 0 };
    const sel = selectedBlockIds();
    /* `mermaid` 那一路的读数（相位 / 块尺寸 / 改了几次尺寸 / 失败原因 / 行数）：
     * 它是**异步**的，所以不能只靠 lastSync 的快照（同步那一刻最多读到 pending）。 */
    return Object.assign({}, base, { selected: sel.length ? sel[0] : null, selectedIds: sel, mermaid: mermaidReadout() });
  }

  /* ================= 【本批 ③】块内条目的**只读**命中测试 =================
   * `MM.embedHitTest(clientX, clientY)` → `{nodeId, layer, item, label, kind}` / `null`。
   *
   * 为什么要有它：块里的条目是**画出来的方块**（不是 DOM 元素），`elementFromPoint` 只能命中整个块。
   * "点到了哪个条目"这件事必须有**一处**只读入口，否则每个新功能（菜单、详情、连线起点）都会各量一套。
   *
   * 怎么算（**不测量、只换算**）：
   *   · 条目盒是 `buildLayeredItem` 画的时候顺手收下的（画布 / viewBox 坐标）；
   *   · SVG 的映射固定：`preserveAspectRatio="xMidYMid meet"` + `width/height:100%`
   *     ⇒ `scale = min(rect.w / vw, rect.h / vh)`，内容在元素里**居中**（两侧留白）；
   *   · 屏幕点 → 画布点 = `(x - rect.left - offX) / scale`，再逐条目比盒。
   *   ⚠️ 菱形（`kind:'diamond'`）按**菱形本身**判（`|dx|/(w/2) + |dy|/(h/2) ≤ 1`），
   *     不用它的外接矩形 —— 否则四个角上"点到空白"会命中，与"眼见为实"不符。
   *   ⚠️ 收纳态（`collapsed:true`）**没有条目**（只画摘要）⇒ 返回 `null`（不是"退化到层"）。
   *   ⚠️ 本函数**只读**：不选节点、不开详情、不改数据。调用方想做事自己做。
   * @returns {{nodeId:string, layer:number, item:number, label:string, kind:string}|null}
   */
  function embedHitTest(clientX, clientY) {
    const x = Number(clientX), y = Number(clientY);
    if (!isFinite(x) || !isFinite(y)) return null;
    for (const id in layeredIndex) {
      const rec = layeredIndex[id];
      const svg = rec && rec.svg;
      if (!svg || typeof svg.getBoundingClientRect !== 'function') continue;
      const r = svg.getBoundingClientRect();
      if (!r || !(r.width > 0) || !(r.height > 0)) continue;
      if (x < r.left || x > r.left + r.width || y < r.top || y > r.top + r.height) continue;
      const scale = Math.min(r.width / rec.vw, r.height / rec.vh);
      if (!(scale > 0)) continue;
      const offX = (r.width - rec.vw * scale) / 2;
      const offY = (r.height - rec.vh * scale) / 2;
      const cx = (x - r.left - offX) / scale;
      const cy = (y - r.top - offY) / scale;
      for (const it of rec.items) {
        const dx = Math.abs(cx - (it.x + it.w / 2)) / (it.w / 2 || 1);
        const dy = Math.abs(cy - (it.y + it.h / 2)) / (it.h / 2 || 1);
        const inside = (it.kind === 'diamond') ? (dx + dy <= 1) : (dx <= 1 && dy <= 1);
        if (inside) return { nodeId: id, layer: it.layer, item: it.item, label: it.label, kind: it.kind };
      }
    }
    return null;
  }

  /** 命中索引的**只读**快照（判据/调试用）：`{ [节点id]: { vw, vh, items:[{layer,item,label,kind,x,y,w,h}] } }`。
   *  不含元素引用（不把 DOM 递出去）；条目盒就是画出来的那一份（画布坐标）。 */
  function layeredIndexReadout() {
    const out = {};
    for (const id in layeredIndex) {
      const r = layeredIndex[id];
      out[id] = {
        vw: r.vw, vh: r.vh,
        items: (r.items || []).map((it) => ({
          layer: it.layer, item: it.item, label: it.label, kind: it.kind,
          x: it.x, y: it.y, w: it.w, h: it.h
        }))
      };
    }
    return out;
  }

  /* ================= 块的「不许叠」判定（2026-11-05） =================
   * 老板原话：「刚打开的时候这些块怎么叠在一起了，加一个**不能叠起来**的判定，
   *   除非打开的是二次窗口，比如节点详情这种、或者关联笔记之类的，这种允许叠」。
   *
   * 判据只有一条：**任意两块的外接矩形相交 ⇒ 叠**（边贴边不算，与 `renderReceipt` 的 `hit()` 同口径）。
   * 这条判据**只许加严**：为了让某个项目过而放宽（"差不多算贴边"、"小面积不算叠"）等于把判据删了。
   *
   * 例外（老板点名的"二次窗口"）为什么写成**显式白名单**而不是"看起来像浮层就跳过"：
   *   · 跳过条件一宽，判定就退化成恒绿（本工程最贵的那类亏：门禁在空转）；
   *   · 名单里每一项都必须能回答"为什么允许叠"，而且这个"为什么"要**跟着读数一起返回**
   *     （`allowed[].why`）—— 下一个人看读数就知道允许的边界在哪，不必去翻代码。
   *   · 名单的职责是**留痕**，不是参与判定：`ok` 只看**块与块**（见下）。
   *     所以"名单外的面压住块"不会让 `ok` 变 false —— 但也不会被记成"允许"，
   *     这正是要的区分度：**"根本没叠" / "叠了但那是允许的" / "两块自己叠了"** 三档可分辨。
   *
   * 空间：一律**屏幕坐标**（`getBoundingClientRect`），与域 60 的命中判定同一套；
   * 块矩形 = 宿主节点矩形中心 ± 渲染尺寸/2（块的 CSS 是绝对定位居中，见 embed-block.css）。
   * 视口裁剪/收纳/未挂载的节点量不到 ⇒ 记进 `skipped` / `skippedIds`（**不**静默当成"没叠"），
   * 并且把 `complete` 置 false —— 一份"一块都没量到"的报告**不许**被读成"证明没叠"。
   */
  const ALLOWED_SURFACES = Object.freeze([
    {
      sel: '.float-detail', kind: 'node-detail',
      why: '节点详情浮框 / 关联笔记页 / AI 浮窗（同一个容器：关联笔记走 app-assoc.js 的 renderAssocPage(box)，'
        + 'AI 浮窗 app-ask.js 复用同一个 .float-detail 组件）—— 它们都是**二次渲染面**：'
        + '按设计压在画布上、不透明、关掉即恢复；老板原话点名允许'
    },
    {
      sel: '#assoc-dialog', kind: 'assoc-dialog',
      why: '编辑关联笔记的模态框：同属老板点名的"关联笔记"那一类二次窗口，遮罩 + 弹窗，关掉即恢复'
    },
    {
      sel: '#file-preview', kind: 'file-preview',
      why: 'md/pdf 附件预览模态（整屏 overlay）：二次渲染面，只为"看这个文件"而开、关掉即恢复；'
        + '它不是画布上的一块，压住块不代表布局坏了'
    }
  ]);

  /** 本判定的**作用域**（老板点名的"二次窗口"里有一条**跨文档**的边界，必须写明，不许含糊）。
   *   · `document:'main-window'` —— 只量主窗 document 里的块与二次渲染面；
   *   · 草稿图窗（`renderer/draft-map.html`，独立 BrowserWindow）是**另一份 document**：
   *     它的块不在这里量、也不该在这里量（跨窗口读别人的 DOM 既脆又没必要）。
   *     ⇒ "不覆盖草稿窗"是**写明的边界**（草稿窗本身就是老板说的二次窗口，叠放允许），
   *       不是漏判 —— 别把它读成"判定少管了一类"。 */
  const SCOPE = Object.freeze({
    document: 'main-window',
    crossWindow: Object.freeze(['draft-map']),
    note: '草稿图窗（draft-map.html）是独立 BrowserWindow / 另一份 document ⇒ 本判定不跨窗口量；'
      + '它属于老板点名的"二次窗口"，叠放本身是允许的'
  });

  /** 两个矩形是否相交（边贴边**不算**，与 `renderReceipt` 的 `hit()` 同口径） */
  function rectsCross(a, b) {
    return !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
  }
  function crossArea(a, b) {
    const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    return (w > 0 && h > 0) ? Math.round(w * h) : 0;
  }
  function rectOf(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return null;
    const r = el.getBoundingClientRect();
    if (!r || !(r.width > 0) || !(r.height > 0)) return null;
    return { left: r.left, top: r.top, right: r.left + r.width, bottom: r.top + r.height };
  }

  /** 收口（**唯一一处**把"量到没量到"与"叠没叠"合成两个布尔）：
   *  · `complete` = 真的走到了遍历（`walked`）**且**没有量不到的块（`skipped === 0`）；
   *  · `ok`       = `complete && pairs.length === 0` —— **没证据就不许说"没叠"**（只许加严）。
   *  为什么 `ok` 必须并上 `complete`：旧式只判 `pairs` 时，"一个块都没量到"会给出 ok:true，
   *  而这正是 2026-11-05 真帧 `SMOKE_ONLY=60` 抓到的缺陷形态（`量到块数=0 … ok=true`）。
   *  ⚠️ 早退（没有画布 / 没有树）一律走 `finishReport(out, false)` ⇒ complete/ok 都是 false。 */
  function finishReport(out, walked) {
    out.complete = !!walked && out.skipped === 0;
    out.ok = out.complete && out.pairs.length === 0;
    return out;
  }

  /** 最近一次**被渲染（`syncBlocks`）或被测过（本报告）**的那棵导图。
   *
   *  为什么还要这一层（2026-11-05 第二轮真帧打回）：只靠 `MMApp.getState().jm` 仍然会在
   *  "状态还没装好 / 正在换项目 / 桩环境没有 MMApp" 时取到 null ⇒ 又变成一份空报告。
   *  而**块一定属于某一棵树**：`syncBlocks(jm)` 就是"这些块是给谁画的"那一刻 ⇒ 把它记下来，
   *  就是最准的那个来源。三条来源的优先级见 `currentJm()`，报告里用 `source` 字段如实报出来 ——
   *  下次红了，第一眼就能看到"它取的是哪棵树"（这正是 lead 点名要查的那件事）。 */
  /** 取"要量哪棵树"（**唯一一处**；返回 `{jm, source}`）。
   *  优先级：显式入参 → 主窗状态 → 最近一次渲染用的那棵。
   *  `source` 会原样进报告（`'arg' | 'state' | 'last-sync' | 'none'`），不让"取了哪棵树"变成猜的。 */
  function currentJm() {
    if (typeof window !== 'undefined' && window.MMApp && window.MMApp.getState) {
      try {
        const s = window.MMApp.getState();
        if (s && s.jm) return { jm: s.jm, source: 'state' };
      } catch (e) { /* 状态取不到 ⇒ 落到下一档（不抛） */ }
    }
    if (lastSyncJm) return { jm: lastSyncJm, source: 'last-sync' };
    return { jm: null, source: 'none' };
  }

  /**
   * 块重叠报告（**只读**，不改任何数据、不动 DOM）。
   * @param {object} [jm] jsMind 实例；省略时按 `currentJm()` 的三档取（状态 → 最近渲染用的那棵）
   * @returns {{ok:boolean, complete:boolean, source:string, pairs:Array, allowed:Array, blocks:number,
   *            skipped:number, skippedIds:string[], surfaces:Array}}
   *   · `source`   = **这次量的是哪棵树**（`'arg' | 'state' | 'last-sync' | 'none'`）——
   *     真帧红了先看它：`none` = 压根没拿到树（报告什么也没证明）；`last-sync` = 用渲染那一刻那棵。
   *   · `ok`       = **量全了、且块与块零相交**（`complete && pairs.length === 0`）。
   *     ⚠️ 这两个条件**必须同时成立**才叫 ok：只判 `pairs` 时，"一个块都没量到"会给出
   *     `ok:true` —— 那是"没看见"，不是"没叠"（2026-11-05 真帧抓到的正是这一条：
   *     `SMOKE_ONLY=60` 报 `量到块数=0 … ok=true`）。**判据只许加严** ⇒ 没证据就不许说没叠。
   *   · `complete` = 该量的都量到了（拿到了画布/树，且 `skipped === 0`）。
   *     `complete:false` 的三种来源都写清：没有画布/树 / 有块但量不到几何（`skippedIds`）/ 尺寸 0。
   *   · `skipped` / `skippedIds` = 有块但量不到几何的节点（视口裁剪摘掉 / 折叠 / 尺寸 0），逐个点名。
   */
  function blockOverlapReport(jm) {
    const out = {
      ok: true, complete: false, source: 'none', pairs: [], allowed: [],
      blocks: 0, skipped: 0, skippedIds: [], surfaces: []
    };
    const picked = jm ? { jm: jm, source: 'arg' } : currentJm();
    const j = picked.jm;
    out.source = picked.source;
    /* 量过一次就记住这棵树（下次省略 `jm`、而主窗状态又恰好取不到时，仍能量到同一棵） */
    if (j) lastSyncJm = j;
    /* 文档对象**显式取**：本模块没有模块级 `doc`（只有个别函数内部的局部变量）⇒ 只能自己拿，
       拿不到（无 DOM 环境）就返回空报告（`complete:false` / `ok:false`：这份报告什么也没证明），不抛。 */
    const d = (typeof document !== 'undefined' && document) ? document : null;
    const panel = (j && j.view && j.view.e_panel) || (d ? d.getElementById('jsmind_container') : null);
    if (!panel || typeof panel.querySelectorAll !== 'function') return finishReport(out, false);
    let root = null;
    /* `MM.adapter.getRoot(jm)` 是**要实参**的（`jm.get_node('root')`）⇒ 给它 null 会抛；
     * 抛了也不许把"抛"当成"没叠"：包起来，交给同一个收口（complete=false / ok=false）。 */
    try { root = (j && MM.adapter && MM.adapter.getRoot) ? MM.adapter.getRoot(j) : null; } catch (e) { root = null; }
    if (!root) return finishReport(out, false);

    const boxes = [];
    (function walk(n) {
      if (!n) return;
      const info = embedOf(n);
      if (info && info.present) {
        const id = String(n.id);
        const el = panel.querySelector('jmnode[nodeid="' + id + '"]');
        const r = rectOf(el);
        const s = renderSizeOf(n);
        const w = Number(s && s.w) || 0, h = Number(s && s.h) || 0;
        if (!r || !(w > 0) || !(h > 0)) { out.skipped += 1; out.skippedIds.push(id); }
        else {
          const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
          boxes.push({ id: id, kind: info.kind,
            left: cx - w / 2, top: cy - h / 2, right: cx + w / 2, bottom: cy + h / 2, w: w, h: h });
        }
      }
      (n.children || []).forEach(walk);
    })(root);

    out.blocks = boxes.length;
    for (let i = 0; i < boxes.length; i++) {
      for (let k = i + 1; k < boxes.length; k++) {
        if (!rectsCross(boxes[i], boxes[k])) continue;
        out.pairs.push({
          a: boxes[i].id, b: boxes[k].id,
          rectA: { left: boxes[i].left, top: boxes[i].top, right: boxes[i].right, bottom: boxes[i].bottom },
          rectB: { left: boxes[k].left, top: boxes[k].top, right: boxes[k].right, bottom: boxes[k].bottom },
          overlapArea: crossArea(boxes[i], boxes[k])
        });
      }
    }

    /* 白名单面：逐个选择器取**可见**元素，与块相交就记一条（带原因）—— 允许，但要留痕 */
    ALLOWED_SURFACES.forEach((spec) => {
      let els = [];
      try { els = d ? Array.prototype.slice.call(d.querySelectorAll(spec.sel)) : []; } catch (e) { els = []; }
      els.forEach((el) => {
        const r = rectOf(el);
        if (!r) return;                                  // 没显示 / 没几何 ⇒ 不算一层
        out.surfaces.push({ kind: spec.kind, rect: r });
        boxes.forEach((b) => {
          if (!rectsCross(b, r)) return;
          out.allowed.push({
            block: b.id, surface: spec.kind, why: spec.why, rect: r, overlapArea: crossArea(b, r)
          });
        });
      });
    });
    return finishReport(out, true);
  }

  MM.EMBED_KINDS = KINDS;                 // 本版**能画**的（'svg' / 'layered' / 'mermaid'）
  MM.EMBED_ALL_KINDS = ALL_KINDS;         // 数据形状**允许**的（契约那一档）
  MM.EMBED_ITEM_KINDS = ITEM_KINDS;       // layered 的条目形状（box / pill / diamond）
  MM.EMBED_LAYERED_LIMITS = LAYERED_LIMITS;   // 12 层 / 每层 40 条（判据别抄数字，读这里）
  MM.EMBED_LAYERED_STYLE = LAYERED_STYLE;     // 版式常量（判据复算版式时用）
  MM.EMBED_LIMITS = LIMITS;
  MM.EMBED_DEFAULT_SIZE = Object.freeze({ w: DEFAULT_W, h: DEFAULT_H });
  MM.EMBED_COLLAPSED_H = COLLAPSED_H;     // 收纳态那条摘要横条的高（判据别抄 44，读这里）
  MM.EMBED_SUMMARY_SIDE = SUMMARY_SIDE;   // 摘要截断的取宽口径（字号/内边距/按钮占位；判据复算时用它）
  MM.EMBED_PORTS = PORTS;                 // 四个锚点名字（= src/diagram/schema.js 的 PORTS）
  MM.EMBED_HOST_CLASS = HOST_CLASS;
  MM.EMBED_BLOCK_CLASS = BLOCK_CLASS;
  MM.embedOf = embedOf;
  MM.embedStateOf = blockStateOf;      // empty/error/over（三态口径唯一实现）
  MM.embedStateText = blockStateText;  // 三态的人话文案
  MM.embedBlockSizeOf = blockSizeOf;      // **数据尺寸**（写盘/编辑框）
  MM.embedRenderSizeOf = renderSizeOf;    // **渲染尺寸**（几何/收据/裁剪；收纳态更矮）
  MM.embedAnchorsOf = anchorsOf;
  MM.embedHitTest = embedHitTest;         // 块内条目的**只读**命中（`{nodeId,layer,item,label,kind}` / null）
  MM.embedLayeredIndex = layeredIndexReadout;   // 命中索引读数（不暴露元素）
  MM.embedSanitizeSvg = sanitizeSvg;      // 剥了什么 → 返回值里的 strips[]（可断言），不只 console
  /* —— `kind:'layered'` 的三个出口（校验 / 版式 / 画）——
   * 判据与"下一单接菜单/详情面板"都用它们；**别在别处再写第二套层版式**。 */
  MM.embedLayeredOf = layeredOf;          // 校验 + 归一（`{ok, reason, layers, warnings, counts}`）
  MM.embedLayeredLayout = layeredLayout;  // 版式（纯计算：band 的 y/h/perRow/itemW + 画布 VW/VH）
  MM.embedBuildLayeredSvg = buildLayeredSvg;   // 元素树（桩测也走这一个，见 .review/20261108-块内分层）
  /* 【tmwlgpqxk】对外入口套一层：块挂完**之后**收口一次尺寸对齐（见 syncHostToBlocks 的说明）。
   * 为什么包在导出点而不是改 syncBlocks 内部：syncBlocks 有多处 early return，包一层才保证
   * "每次同步结束后都收口"，且不动既有分支。 */
  MM.embedSyncBlocks = function (jmArg) {
    var rec = syncBlocks(jmArg);
    try { syncHostToBlocks(); } catch (e) { /* 收口失败不影响同步结果 */ }
    return rec;
  };
  /** 【tmw54bxps】**强制重建全部块**：清掉每个块的 `data-embed-sig` 再 sync 一次。
   *  用途：冷启动（尤其离屏导出窗口）里，首次建块可能早于数据/图表模块就绪，留下"渲染失败"的错帧；
   *  之后的 sync 因为签名相同/缺失会跳过重建 ⇒ 错帧永远留在图上。导出 capture 前调本函数即可刷掉。
   *  返回 `{cleared, sync}`：清了几个块的签名 + syncBlocks 的读数（便于断言"确实重建过"）。 */
  function refreshAllBlocks() {
    let cleared = 0;
    try {
      const doc = document;
      const els = doc.querySelectorAll('.' + BLOCK_CLASS);
      for (let i = 0; i < els.length; i++) {
        /* 只清签名 **不够**（实测：sync 报 failed:0，块体文本却仍是旧失败文案）⇒ 干脆把块元素摘掉，
         * 让 syncBlocks 走"不存在 ⇒ 新建"那条路。块是派生 DOM，摘了会立刻重建，不丢数据。 */
        if (els[i].removeAttribute) els[i].removeAttribute(SIG_ATTR);
        if (els[i].parentNode && els[i].parentNode.removeChild) els[i].parentNode.removeChild(els[i]);
        cleared++;
      }
    } catch (e) { /* 没有 DOM 时只返回 0 */ }
    const jm = (MM.state && MM.state.jm) || null;
    const r = (jm && typeof syncBlocks === 'function') ? syncBlocks(jm) : null;
    return { cleared: cleared, sync: r ? { blocks: r.blocks, failed: r.failed } : null };
  }
  MM.embedRefreshAll = refreshAllBlocks;
  MM.embedBuildBlock = buildBlock;         // 测试/截图：完整块（含拖拽/缩放手势）
  MM.embedBuildFrame = buildFrameDom;      // 框块的唯一画法（测试/截图复用同一实现）
  MM.embedFrameOf = frameOf;               // 框块的校验与归一（唯一实现）
  MM.embedStats = stats;
  /* —— 【本批 ③】块的选择：**只读推导 + 一处上色** ——
   * 选中状态本身在 `app-view.js`（fdSelection/fdSelectionRaw），这里一个字段都不存：
   *   · `embedSelectedIds()` —— 选中的**块** id（`embedStats().selected` 的唯一来源）；
   *   · `embedPaintSelection()` —— 把 `data-selected` 贴/摘到宿主上（幂等；选区一变就调它）。
   * ⚠️ 别在这里加"上一次选中是谁"的缓存：那是第二份状态，必然与虚线框漂。 */
  MM.embedSelectedIds = selectedBlockIds;
  MM.embedPaintSelection = applySelectionMarks;
  MM.embedSummaryOf = summaryOf;          // 摘要取宽的唯一实现（判据复算"不溢出"时也用它）
  /* —— 【2026-11-24】块本体：拖动 / 改尺寸 ——
   *   · `EMBED_GESTURE`           —— 拖动阈值 / 改尺寸下限 / 把手边长（**常量单源**，判据别抄数字）；
   *   · `EMBED_RESIZE_CLASS`      —— 把手的类名（判据/冒烟按它找元素，别写第二份字符串）；
   *   · `embedPressOwnsGesture`   —— 视图层（`app-view.js`）让位的**唯一判据**；
   *   · `embedGesture`            —— 只读读数：进行中的手势 + 最近一次拖/改 + **写数据的次数**
   *     （`writes.offsets` / `writes.sizes`：过程 0 次、松手 1 次，判据 ①/③ 直接读它）。 */
  MM.EMBED_GESTURE = GESTURE;
  MM.EMBED_RESIZE_CLASS = RESIZE_CLASS;
  MM.embedPressOwnsGesture = embedPressOwnsGesture;
  MM.embedGesture = gestureReadout;
  MM.embedUserSizeOf = userSizeOf;        // 只读：这块的尺寸是不是用户用把手定的（`{w,h}` / null）
  /* —— 【2026-11-25】同屏混排：对齐 / 等间距 / 一键成表 ——
   *  · 三个动作的**结果只写既有偏移**（`treeOffsets` → `meta.nodeOffsets` / `meta.themeOffsets`），
   *    推进只经 `MM.nudgeOffsetRoot`；**不写 `embed`、不写任何布局字段、不新增坐标表**；
   *  · `EMBED_ARRANGE` / `EMBED_ARRANGE_ALIGN_LABEL` —— 常量与文案单源（菜单/判据别抄数字与字串）；
   *  · `embedBlockBoxOf` —— 块的**逻辑盒子**（中心 = 宿主节点中心、尺寸 = 渲染尺寸），
   *    对齐/等距/成表的几何口径**唯一实现**（判据复算期望值也用它，别自己再拼一遍）；
   *  · `embedGridCols` —— 成表列数（纯函数，判据 ③ 读它）；
   *  · `embedArrangeLast` —— 最近一次动作的只读读数（判据/冒烟/调试用）。 */
  MM.EMBED_ARRANGE = ARRANGE;
  MM.EMBED_ARRANGE_ALIGN_LABEL = ALIGN_LABEL;
  MM.EMBED_ARRANGE_AXIS_LABEL = AXIS_LABEL;
  MM.embedBlockBoxOf = blockBoxOf;
  /* 块的「不许叠」判定（只读）：冒烟域直接调它做真帧断言。
   * 白名单也导出（判据要能核"允许叠的到底是哪几类、为什么"——名单本身也变成可断言的事实）。 */
  MM.blockOverlapReport = blockOverlapReport;
  MM.BLOCK_OVERLAP_ALLOWED = ALLOWED_SURFACES;
  MM.BLOCK_OVERLAP_SCOPE = SCOPE;      // 作用域（含"草稿窗是跨文档边界"）—— 也是可读、可断言的事实
  MM.embedAlignBlocks = alignBlocks;
  MM.embedDistributeBlocks = distributeBlocks;
  MM.embedGridBlocks = gridBlocks;
  MM.embedGridCols = gridColsOf;
  MM.embedSelectedBlocksInOrder = selectedBlocksInOrder;
  MM.embedArrangeLast = () => lastArrange;
  /* —— `kind:'mermaid'`（块级 Mermaid，2026-11-23）——
   * 加载器**不在这里**：`MM.mdLoadMermaid`（`renderer/app-md.js` 的 `loadMermaid()`）是唯一实现，
   * 本文件只调它。下面这几个出口是判据/菜单/编辑框要读的"那份口径"，别在别处再抄一份：
   *   · `EMBED_MERMAID`      —— `{FRAME, DEFAULT_SRC, RENDER_ID_PREFIX, PENDING_TEXT}` 常量单源；
   *   · `embedMermaidBoxOfSvg(svg)` —— 从**实际 SVG** 算块尺寸（判据 ② 复算期望值用它）；
   *   · `embedMermaidRuns()` —— 渲染记账读数（相位 / 尺寸 / `sizeUpdates` / 原因 / 行数）。 */
  MM.EMBED_MERMAID = MERMAID;
  MM.EMBED_MERMAID_DEFAULT_SRC = MERMAID.DEFAULT_SRC;   // 右键「插入 Mermaid 块…」用的最小示例（唯一一份）
  MM.embedMermaidBoxOfSvg = mermaidBoxOfSvg;
  MM.embedMermaidNaturalSizeOfSvg = svgNaturalSize;
  MM.embedMermaidLineCount = mermaidLineCount;
  MM.embedMermaidRuns = mermaidReadout;
  /* —— 【F-027 体验补齐】四件事的只读/控制出口 ——
   *   · `embedMermaidUi()`   —— 读：主题、工具条数、代码视图数、全屏是否开着；
   *   · `setEmbedTheme(mode)` —— 显式切 `auto|light|dark`（`auto` = data-theme > 系统偏好）；
   *   · `embedThemeNow()`     —— 当前生效主题（判据读它，别自己再推一遍）。 */
  MM.embedMermaidUi = mermaidUiReadout;
  MM.embedApplyTheme = applyBlockThemes;
  MM.embedMinSize = minSizeOf;
  MM.embedClampSize = clampSizeOf;
  MM.embedSyncSmil = syncSmilMotion;
  MM.embedFreezeSmil = freezeSmilFrame;      // 导出前：暂停在当前帧
  MM.embedResumeSmil = resumeSmilFrame;      // 导出后：恢复（reduced 档回到首帧）
  MM.embedThemeNow = themeNow;
  MM.setEmbedTheme = function (mode) {
    const m = String(mode || '');
    if (['auto', 'light', 'dark'].indexOf(m) < 0) return { ok: false, reason: 'unknown-mode' };
    THEME.mode = m;
    applyBlockThemes();
    rerenderMermaidAll();
    syncSmilMotion();
    return { ok: true, mode: m, theme: themeNow() };
  };
  MM.embedMermaidOpenFullscreen = function (nodeId) {
    const el = (typeof document !== 'undefined') ? document.querySelector('.mm-embed-block[data-mm-embed="mermaid"]') : null;
    return el ? openMermaidFullscreen(el, mermaidSvgOf(el), (el.__mmMermaid && el.__mmMermaid.title) || '') : { ok: false, reason: 'no-block' };
  };
  MM.embedMermaidCloseFullscreen = function () { return closeMermaidFullscreen(true); };
  MM.embedMermaidSvgOf = function (nodeId) { const el = (typeof document !== 'undefined') ? document.querySelector('.mm-embed-block[data-mm-embed="mermaid"]') : null; return el ? mermaidSvgOf(el) : ''; };
  MM.embedMermaidDownload = function (nodeId) { const el = (typeof document !== 'undefined') ? document.querySelector('.mm-embed-block[data-mm-embed="mermaid"]') : null; return el ? downloadSvgText(mermaidSvgOf(el), (el.__mmMermaid && el.__mmMermaid.title) || 'mermaid') : { ok: false, reason: 'no-block' }; };

  /* ------------------------------------------------------------------
   * P2 / M3（浮层这一半）：把**任意块**在浮层里打开 —— 图表 / ui / 沙箱 / svg / 分层
   * ------------------------------------------------------------------
   * 口径（与 overlay-view.js 的约定配套）：
   *   · 只有**一个**浮层根：再开另一个块是**换内容**，不是叠一层（overlay-view 已保证）；
   *   · 打开时把该块的内容画进 `.mm-overlay-body`：ui 块**重新 render**（克隆拿不到监听器），
   *     其它块用**克隆**（已是消毒后的 DOM，srcdoc 里带着帧级 CSP）；
   *   · 关闭（ESC / 点遮罩 / 再开别的 / close()）时走 `_onClose` 把 body 清空 ⇒ **销毁**，
   *     不留定时器与监听（判据：关掉后 `.mm-overlay-body` 的子节点数 = 0）。
   * ------------------------------------------------------------------ */
  function overlayBody() {
    if (typeof document === 'undefined' || !document.querySelector) return null;
    return document.querySelector('.mm-overlay-body');
  }
  function paintEmbedOverlay(cur) {
    if (!cur || cur.kind !== 'mm-embed') return;
    const body = overlayBody();
    if (!body) return;
    body.textContent = '';
    const p = cur.payload || {};
    const host = p.host || null;
    if (!host) return;
    const kind = host.getAttribute('data-mm-embed') || '';
    if (kind === 'ui') {
      /* ui 用**重新渲染**：cloneNode 不复制事件监听，克隆出来是死的 */
      const src = p.model;
      if (src && MMEmbedUI) {
        const el = MMEmbedUI.render(document, src, {});
        el.setAttribute('data-mm-overlay-ui', '1');
        body.appendChild(el);
      }
    } else {
      const bodyEl = host.querySelector('.mm-embed-block-body');
      if (bodyEl) {
        const clone = bodyEl.cloneNode(true);
        clone.setAttribute('data-mm-overlay-clone', '1');
        body.appendChild(clone);
      }
    }
    body.setAttribute('data-mm-overlay-kind', kind);
  }
  function clearEmbedOverlay() {
    const body = overlayBody();
    if (!body) return 0;
    const n = body.childNodes ? body.childNodes.length : 0;
    body.textContent = '';
    body.removeAttribute('data-mm-overlay-kind');
    return n;
  }
  /* 订阅是**懒**的： 在 index.html 里排在 embed-block.js **之后**
   * ⇒ 本文件加载时它还不存在。所以每次开浮层前补一次订阅（幂等）。 */
  function ensureOverlayHooks() {
    const ov = MM.overlayView;
    if (!ov) return false;
    if (Array.isArray(ov._onOpen) && ov._onOpen.indexOf(paintEmbedOverlay) < 0) ov._onOpen.push(paintEmbedOverlay);
    if (Array.isArray(ov._onClose) && ov._onClose.indexOf(clearEmbedOverlay) < 0) ov._onClose.push(clearEmbedOverlay);
    return true;
  }
  ensureOverlayHooks();
  /** 在浮层里打开某个节点的块（节点没有块 ⇒ 返回原因，不白屏） */
  MM.embedOpenFullscreen = function (nodeId) {
    if (typeof document === 'undefined' || !document.querySelector) return { ok: false, reason: 'no-dom' };
    const nodeEl = document.querySelector('jmnode[nodeid="' + String(nodeId).replace(/"/g, '') + '"]');
    const host = nodeEl ? nodeEl.querySelector('.mm-embed-block') : null;
    if (!host) return { ok: false, reason: '这个节点没有内嵌块' };
    if (!MM.overlayView || typeof MM.overlayView.open !== 'function') return { ok: false, reason: '浮层没接线（缺 MM.overlayView）' };
    ensureOverlayHooks();
    const kind = host.getAttribute('data-mm-embed') || '';
    MM.overlayView.open({
      nodeId: nodeId,
      kind: 'mm-embed',
      payload: { host: host, model: (host.__mmUi && host.__mmUi.model) || null, embedKind: kind }
    });
    return { ok: true, kind: kind };
  };
  MM.embedCloseFullscreen = function () {
    if (!MM.overlayView || typeof MM.overlayView.close !== 'function') return { ok: false, reason: 'no-overlay' };
    MM.overlayView.close();
    return { ok: true };
  };
})();
