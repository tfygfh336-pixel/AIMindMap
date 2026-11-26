/* ============================================================
 * AI MindMap — 预加载脚本（contextBridge）
 * ------------------------------------------------------------
 * 向渲染层暴露安全的 window.desktop API（IPC 封装）：
 *   desktop.projects()                 → 项目列表
 *   desktop.project.read(name)         → { file, data }
 *   desktop.project.save(file, data)   → 写盘（CLI validate 闸门）
 *   desktop.project.peek(name)         → 只读探视：{ file, data, version, base, baseVersion }
 *                                        （不推进"界面读到哪一版"的记录 —— 见下方 project.peek 的注释）
 *   desktop.asset.import(...)          → 导入图片到 assets/
 *   desktop.asset.importFile(...)      → 导入附件到 attachments/（v0.16）
 *   desktop.app.readFile(abs)          → 读附件文本（md 预览）
 *   desktop.app.openFile(abs)          → 系统默认应用打开附件 / 本机文件夹（**唯一的打开出口**）：
 *                                        签名不变、也不新增平行通道。判据（`..` 逃逸、UNC / 设备路径、
 *                                        绝对 / 相对形态）**只有一处实现** = `src/path-chain.js`；
 *                                        主进程这一侧用的是它的 `kind:'system'`（只校验形状的出口档，
 *                                        因为 `localPath` 天然在工作区外）。失败返回 `{ok:false, err}`，
 *                                        错误串带上判据给的原因（调用方必须显示它，不许静默）
 *   desktop.app.exportMd(...)          → 导出 Markdown（v0.16 起为文件夹导出）
 *   desktop.app.related(...)           → 某节点的相关知识点（出边+入边）
 *   desktop.app.heat(name, nodeId)     → 热度读数（来自 `heat --json`：两条榜 + 窗口内样本量）——
 *                                        界面两条热度条**只**显示它给的数，自己不计算（第三件·A）
 *   desktop.app.visit(name, nodeId, ch) → 记一次人类访问（打开详情框）⇒ 访问日志追加一行；
 *                                        **不碰项目数据、不触发保存**（改热度条不写盘）
 *   desktop.app.audit(name)            → 关系审计（orphans + mentions 两清单）
 *   desktop.app.linkNodes(...)         → 补一条链接（写操作，走 CLI 闸门）
 *   desktop.app.unlinkNodes(...)       → 摘掉一条链接（写操作，走 CLI 闸门；入边可指定**来源所在项目**）
 *   desktop.app.moveNodeSibling(...)   → 【R2 期 3】同级重排：走既有 CLI `move --index`（唯一实现），
 *                                        写后回读父节点新的 `children` 顺序（null = 回读失败，不许假装同步 ✓）
 *   desktop.app.nodes(name)            → 扁平节点清单（命令面板与关联视图的"输入即搜"共用）
 *   desktop.app.assoc(name, nodeId?)   → 关联笔记（N 元关联实体）；给 nodeId 则只列该节点所属的
 *   desktop.app.assocAdd(...)          → 新建一篇关联笔记（写操作，走 CLI 闸门；回读原始实体 + 新条目）
 *   desktop.app.assocEdit(...)         → 保存关联笔记（写操作，走 CLI 闸门；回读最新形态）
 *   desktop.app.assocPrune(name, ids)  → 删节点前在**磁盘上**剪掉这些节点在关联/链接里的引用
 *                                        （写操作只经 CLI —— 见 main.js 里的说明）
 *   desktop.app.writeClipboard(text)   → 写**系统剪贴板**（**主进程实现，与窗口焦点无关**）：
 *                                        写后回读，返回 `{ ok, value, readback, matched }`。
 *                                        "复制 节点id#条目id"走的就是它（渲染层的浏览器通道
 *                                        在无焦点的隐藏窗口里被拒/自报成功却什么都没写 ✗）
 *   desktop.app.version()              → 版本号
 *   desktop.app.capProfile(name)       → **上报当前剖面**（单向下行 send，无回执）：
 *                                        主进程据此按能力置灰/恢复原生菜单里那几条
 *                                        （「展开全部 / 收起全部」）。切完剖面**立刻**发 ⇒
 *                                        菜单状态与剖面同一拍，没有"等一秒"的空窗
 *   desktop.app.ask(name, nodeId, opts) → 向内嵌 AI 问一个节点（功能 1 后端；opts={kind:'explain'|'ask',
 *                                        question}）。**异步**、实测 20+ 秒；冒烟/`MM_ASK_STUB=1` 时返回
 *                                        `stub:true` 的桩（绝不冒充真答案）。走 `cli ask` ⇒
 *                                        "AI 收到什么"只有一处定义
 *   desktop.app.askApply(name, nodeId, payload) → 把 AI 的回答**落进节点与详情**（A：问答记录 `qa`
 *                                        + detail 追加 + 可建子节点）。**写操作只经 CLI**（`ask-apply`：
 *                                        闸门 + 原子写 + 写后回读），返回回读到的 `qa/detail` 真值
 *   desktop.on(channel, cb)            → 订阅菜单事件
 * ============================================================ */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  /* 测试缝（主进程侧只在小烟囱/静默渠道放行） */
  __testHideMain: () => ipcRenderer.invoke('app:__test-hide-main'),
  __testMainState: () => ipcRenderer.invoke('app:__test-main-state'),
  projects: () => ipcRenderer.invoke('project:list'),
  /* 【tmwbhtoqr】全局悬浮小窗：只读状态 + 唤出（自测/冒烟用；用户路径走全局快捷键 Ctrl+Shift+Space） */
  mini: {
    state: () => ipcRenderer.invoke('mini:state'),
    show: () => ipcRenderer.invoke('mini:show'),
    toggle: () => ipcRenderer.invoke('mini:toggle'),
    hotkey: () => ipcRenderer.invoke('mini:hotkey-check'),
    /* 【tmwmxrpnz】悬浮 AI 工具栏的作用域：三档 global / app / off（立刻生效，无需重启） */
    scope: () => ipcRenderer.invoke('mini:scope-get'),
    models: () => ipcRenderer.invoke('mini:models'),
    setScope: (v) => ipcRenderer.invoke('mini:scope-set', v),
    /* 【tmwnbcq44】热键开关（可关；关掉后按了没有任何反应） */
    setHotkey: (on) => ipcRenderer.invoke('mini:hotkey-set', on !== false),
    /* 【tmwobnow8】置顶锁定（只锁"在最上层"，不锁位置） */
    pinGet: () => ipcRenderer.invoke('mini:pin-get'),
    setPin: (on) => ipcRenderer.invoke('mini:pin-set', on !== false),
    hotkeyGet: () => ipcRenderer.invoke('mini:hotkey-get'),
    focusSelf: () => ipcRenderer.invoke('mini:focus-self'),
    /* 【tmwnaj6kc】应用在前台按热键 ⇒ 主进程让内置那条接手（不是开第二个窗口） */
    onOpenInline: (cb) => { ipcRenderer.on('mini:open-inline', (_e, p) => { try { cb(p || {}); } catch (e) { } }); },
    openCanvas: (project) => ipcRenderer.invoke('mini:open-canvas', project || null),
    /* tmwn6drpf 选中节点 / 划词 ⇒ 把小窗唤起来并带上上下文（只发事件，不等待） */
    context: (payload) => ipcRenderer.send('mini:context', payload || {}),
    /* 【tmwbxri7l】并入主画布：只有画布小窗能调（主进程校验 sender） */
    mergeInto: (opts) => ipcRenderer.invoke('mini:merge-into', opts),
    /* 【tmwbxri7l】小窗切项目：主进程 openCanvasMini 复用窗口时发的就是这条（不订阅等于点了没反应） */
    onSwitchProject: (cb) => { ipcRenderer.on('mini:switch-project', (_e, name) => { try { cb(name || null); } catch (e) {} }); },
  },
  project: {
    read: (name) => ipcRenderer.invoke('project:read', name),
    /* 【tmwlhcc4w】分片打开：先拿前两层，其余子树随后经 `onChunk` 推送 */
    open: (name) => ipcRenderer.invoke('project:open', name),
    rest: (name) => ipcRenderer.invoke('project:rest', name),
    onChunk: (cb) => { ipcRenderer.on('project:chunk', (_e, p) => { try { cb(p); } catch (err) { /* 回调自身异常不外溢 */ } }); },
    onChunksDone: (cb) => { ipcRenderer.on('project:chunks-done', (_e, p) => { try { cb(p); } catch (err) { /* 同上 */ } }); },
    /* 【tmwlutd5e】跟踪目录有更新（主进程定时探测）⇒ 渲染层用既有的左下角提示条显示 */
    onFilesUpdated: (cb) => { ipcRenderer.on('app:files-updated', (_e, p) => { try { cb(p); } catch (err) { /* 忽略 */ } }); },
    save: (file, data, opts) => ipcRenderer.invoke('project:save', file, data, opts),
    watch: (absDir) => ipcRenderer.invoke('project:watch', absDir),
    /* 只读探视（v0.20）：在**有未保存编辑**时看看盘上现在是什么样（给「外部改动预览」取数据）。
     * ⚠️ 与 read 的区别就是它**没有副作用**：read 会把主进程的"界面读到哪一版"推进到盘上这一版
     * （保存闸门比的就是那个记录）—— 拿 read 去探视会让界面随后保存时**静默覆盖**外部改动 ✗。
     * 返回 `{ok, file, data, version, base, baseVersion}`：base/baseVersion 来自主进程那份记录，
     * 与保存闸门、与三方合并**同一份基线**。它只读文件，不写盘、不改任何记录。 */
    peek: (name) => ipcRenderer.invoke('project:peek', name),
    /* 视图态旁路（2026-11-05 · 卡 tmw386o43）：平移缩放 / 折叠 / 拖动位置**不算编辑**，
     * 但要被记住 ⇒ 落在 `projects/<项目>/.view-state.json`，**不碰项目 JSON**。
     * 读写都只是转发：形状校验与落盘全在主进程（`src/view-state.js` 一处），这里不加语义。
     * `write` 用 send（不阻塞渲染）；`read` 用 invoke（打开项目时要拿到结果再渲染）。 */
    /* 【tmw503qph #2】跨书接缝候选（只读；界面勾选面板用） */
  learnPathProposeSeams: (books) => ipcRenderer.invoke('learn-path:propose-seams', books),
  readViewState: (name) => ipcRenderer.invoke('project:read-view-state', name),
    writeViewState: (payload) => ipcRenderer.send('project:write-view-state', payload),
    /* 【tmwodou2j】主进程关窗前会要求渲染层 flush 一次视图态，然后再关 */
    onFlushViewState: (cb) => { const w = () => { try { cb(); } finally { ipcRenderer.send('project:flush-view-state-done'); } }; ipcRenderer.on('project:flush-view-state', w); return () => ipcRenderer.removeListener('project:flush-view-state', w); },
    flushViewStateDone: () => ipcRenderer.send('project:flush-view-state-done')
  },
  asset: {
    import: (projectName, nodeId, srcPath, caption, source, tags) =>
      ipcRenderer.invoke('asset:import', projectName, nodeId, srcPath, caption, source, tags),
    importFile: (projectName, nodeId, srcPath, caption, source) =>
      ipcRenderer.invoke('asset:import-file', projectName, nodeId, srcPath, caption, source)
  },
  app: {
    exportMd: (projectName, outFile) => ipcRenderer.invoke('app:export-md', projectName, outFile),
    exportMdDialog: (projectName) => ipcRenderer.invoke('app:export-md-dialog', projectName),
    importMd: (projectName, srcFile, parent) => ipcRenderer.invoke('app:import-md', projectName, srcFile, parent),
    readFile: (absPath) => ipcRenderer.invoke('app:read-file', absPath),
    /* 【T-093】项目资源基址：**无参数**、只回**一个字符串**（当前生效项目根的 `file://` 地址；
     * 非冒烟 = 仓库 `projects/`，冒烟 = 沙箱目录 —— 两态由主进程那一处决定，这里只转发）。
     * 为什么必须有这条：渲染侧 `<img src>` 原来拼的是相对 `renderer/index.html` 的
     * `../projects/…` ⇒ 永远落在仓库；而冒烟只把项目拷进沙箱、`AI_MINDMAP_PROJECTS_DIR`
     * 只对主进程/CLI 生效 ⇒ 渲染侧读不到，沙箱夹具里的图必裂。
     * ⚠️ 它**不接路径参数**：不要在这个通道上加"读某个文件/某个目录"的能力。 */
    assetBase: () => ipcRenderer.invoke('app:asset-base'),
    /* 【本批】`opts` 可选：`{ line, col, editor }` —— 要跳到第几行、用哪个编辑器（用户上次选的 id）。
     * ⚠️ **通道名一个字没变、也没新开第二条**（"出口唯一"是本工程的不变式）：只是同一个
     *    `app:open-file` **多收一个可选参数** —— 老调用方（只传路径）行为逐字不变 ✓。
     * 【外部链接出口批】`opts` 再多一个 `kind`（判据判出来的那一档）：`'externalUrl'` ⇒
     *    出口交**系统默认浏览器**，其余/缺省 ⇒ 交系统关联打开本机文件（= 改动前行为）。
     *    候选表不在这里 —— 主进程用 `src/path-chain.js` 的 `EXIT_KINDS` 过滤 ✓。
     * 返回值里新增 `editor` / `jumped` / `note` / `candidates`：**能不能跳行由主进程如实给**，
     * 渲染层只显示、不自己判断（`jumped:false` + `note` 就是"只能打开，没跳行"那种情形）。 */
    openFile: (absPath, opts) => ipcRenderer.invoke('app:open-file', absPath, opts),
    search: (projectName, keyword) => ipcRenderer.invoke('app:search', projectName, keyword),
    timeline: (projectName, days) => ipcRenderer.invoke('app:timeline', projectName, days),
    backlinks: (projectName, nodeId) => ipcRenderer.invoke('app:backlinks', projectName, nodeId),
    related: (projectName, nodeId) => ipcRenderer.invoke('app:related', projectName, nodeId),
    /* 热度条（第三件·A）。两条通道都**只展示 / 只记录**，与"正文只有一份"无关：
     *   heat(...)  → 读 `heat --json`（同一处口径；界面**绝不自己算**分位与名次）
     *   visit(...) → 记一次**人类访问**（裁决一：人只算"打开详情框"）⇒ 往**访问日志**追加一行。
     *                ⚠️ 它**不写项目数据**、不触发保存、不产生脏标记（用户只是看热度，不该留下任何写）。
     *                失败如实回报 `{ok:false, errors}`（渲染层显示可见提示，不静默）。 */
    heat: (projectName, nodeId) => ipcRenderer.invoke('app:heat', projectName, nodeId),
    visit: (projectName, nodeId, channel) => ipcRenderer.invoke('app:visit', projectName, nodeId, channel),
    audit: (projectName) => ipcRenderer.invoke('app:audit', projectName),
    /* 【tmwcejyyc】概念目录：候选清单（`ignoreList` = 本机忽略清单，渲染层从 localStorage 传来）
     * 与**逐条**建为节点。⚠️ 没有"建全部"：`conceptPromote` 只收**一个**概念名。 */
    conceptCandidates: (projectName, ignoreList, includeIdentifiers) => ipcRenderer.invoke('app:concept-candidates', projectName, ignoreList, includeIdentifiers),
    conceptPromote: (projectName, conceptName) => ipcRenderer.invoke('app:concept-promote', projectName, conceptName),
    linkNodes: (projectName, fromId, toProject, toId, caption) =>
      ipcRenderer.invoke('app:link-nodes', projectName, fromId, toProject, toId, caption),
    unlinkNodes: (projectName, fromId, toProject, toId) =>
      ipcRenderer.invoke('app:unlink-nodes', projectName, fromId, toProject, toId),
    /* 【R2 期 3 · e】同级重排：把"拖到第 k 位"接到**既有** CLI `move --index`（唯一实现）。
     * 语义：`index` = **移动完成后**在新父 `children` 里的下标（0 基）；渲染层负责 clamp、
     * CLI 负责契约校验（越界 ⇒ 响亮拒绝、盘上零改动）。返回 `{ok,text,children,…}`，
     * `children` = **写后回读**的父节点新顺序（null = 回读失败，界面不许假装同步成功 ✗）。 */
    moveNodeSibling: (projectName, nodeId, parentId, index) =>
      ipcRenderer.invoke('app:move-node-sibling', projectName, nodeId, parentId, index),
    /* 【R2 期 4 · f】重挂父的三道闸：
     *   reparentPreview(项目, 节点, 目标父) → 落位预览：跑在**演练副本**上（复用 W13 的
     *     makeRehearsalRoot + 既有 `apply --dry-run`）⇒ 用户项目零写入；拒绝带 CLI 具体理由。
     *   moveNodeParent(项目, 节点, 目标父)  → 写通道：先在**真实项目**上 `apply --dry-run` 预检
     *     （不过 ⇒ 一条都不写），过了才真写（move op → `tree.moveNode` 唯一实现），写后回读
     *     **整份项目数据**（`data`，null = 回读失败，界面不许假装同步 ✓）+ 新父 children 顺序。
     * 两条都**不做业务判定**（成环/存在性/越界全在 CLI 一处）；返回失败一律带原因，不静默 ✗。 */
    reparentPreview: (projectName, nodeId, newParentId) =>
      ipcRenderer.invoke('app:reparent-preview', projectName, nodeId, newParentId),
    moveNodeParent: (projectName, nodeId, newParentId) =>
      ipcRenderer.invoke('app:move-node-parent', projectName, nodeId, newParentId),
    nodes: (projectName) => ipcRenderer.invoke('app:nodes', projectName),
    ask: (projectName, nodeId, opts) => ipcRenderer.invoke('app:ask', projectName, nodeId, opts),
    /* 功能 1 的下半截（A）：把 AI 的回答**落进节点与详情**（写操作走 CLI `ask-apply` 闸门）。
     * payload = { answer, question?, model?, at?, asChild? }；返回 { ok, qa, detail, child, error? } ——
     * `qa/detail` 是**写后回读**的真值（渲染层据此同步内存，不靠猜）。 */
    askApply: (projectName, nodeId, payload) => ipcRenderer.invoke('app:ask-apply', projectName, nodeId, payload),
    // 功能 5a：把一个大文件导入成**新项目**（拖拽入口；菜单入口在主进程里直接调同一个实现）
    importDoc: (filePath) => ipcRenderer.invoke('app:import-doc', filePath),
    // Electron ≥32 起 `File.path` 已被移除 ⇒ 取拖拽文件的真实路径**只有** webUtils 这一条路
    //（这也是"必须从 preload 暴露"的原因：渲染层拿不到 webUtils ✓）
    pathForFile: (file) => {
      try { return require('electron').webUtils.getPathForFile(file); }
      catch (e) { return ''; }
    },
    assoc: (projectName, nodeId) => ipcRenderer.invoke('app:assoc', projectName, nodeId),
    /* 【tmwaorbjb】二级关联视图：候选与忽略清单都旁路（.mm-runtime/secondary/，不碰 projects/） */
    secondaryCandidates: (projectName) => ipcRenderer.invoke('app:secondary-candidates', projectName),
    secondaryIgnored: (projectName) => ipcRenderer.invoke('app:secondary-ignored-get', projectName),
    secondaryIgnore: (projectName, pairKey) => ipcRenderer.invoke('app:secondary-ignored-add', projectName, pairKey),
    // members: 本项目节点 id 数组（≥2 由 CLI 判定）；title / noteMd 可为空串（表示不写）
    assocAdd: (projectName, members, title, noteMd) =>
      ipcRenderer.invoke('app:assoc-add', projectName, members, title, noteMd),
    assocEdit: (projectName, assocId, title, noteMd) =>
      ipcRenderer.invoke('app:assoc-edit', projectName, assocId, title, noteMd),
    assocPrune: (projectName, ids) => ipcRenderer.invoke('app:pre-delete-cleanup', projectName, ids),
    /* 写**系统剪贴板**（主进程实现，**与窗口焦点无关**）：渲染层的 navigator.clipboard / execCommand
     * 在无焦点的隐藏窗口里"要么被拒、要么自报成功却没写进去"（实测）⇒ 复制走这一条。
     * 主进程写后会**回读**，返回 `{ ok, value, readback, matched }` —— `matched:false` = 回读到的
     * 不是这段文本（不算成功，别自报 ✓）；失败一律带 `error`，不静默 ✗。 */
    writeClipboard: (text) => ipcRenderer.invoke('app:clipboard-write', text),
    /* 【R4 界面侧】绑定工作区文件夹（**界面只做入口/状态/播报**；判定与写盘全在 CLI `bind-sync`）：
     *   bindPickDir()                 → 原生选目录对话框（`dialog.showOpenDialog({properties:['openDirectory']})`；
     *                                   `--smoke` 下改读脚本化答案，返回里带 `stub:true` 如实说明这一跳是桩）
     *   bindPreview(项目, 目录, 形态) → 绑定前预览：在**演练副本**上跑既有 `--dry-run`（用户项目零写入）
     *   bindApply(项目, 目录, 形态)   → 确认绑定（写绑定记录 + 立刻同步一次）
     *   bindCmd(项目, 动作)           → 暂停/继续/立即同步/解绑（动作 ∈ pause|resume|sync|unbind）
     * 四个入口**都不做同步判定**：各自打到 `bind-sync` 的一个既有开关上（见 main.js 的注释）。 */
    bindPickDir: () => ipcRenderer.invoke('app:bind-pick-dir'),
    bindPreview: (projectName, dir, opts) => ipcRenderer.invoke('app:bind-preview', projectName, dir, opts),
    bindApply: (projectName, dir, opts) => ipcRenderer.invoke('app:bind-apply', projectName, dir, opts),
    bindCmd: (projectName, action) => ipcRenderer.invoke('app:bind-cmd', projectName, action),
    /* 只读状态探针：引擎里唯一"只报告、不写盘"的读法是 `--dry-run`（CLI 的中央短路）——
     * 状态区的"上次同步 / 待确认删 K / 未转换 K"由它给，界面一个数都不自己算 ✓。 */
    bindProbe: (projectName) => ipcRenderer.invoke('app:bind-probe', projectName),
    /* 【W13】界面侧导入入口（**入口 + 预览 + 播报**三件事；判定与写盘全在 CLI 的两条既有命令上）：
     *   importPick(kind, opts)      → 原生对话框：kind='files' 多选 Markdown / kind='dir' 选一个文件夹。
     *                                 `opts.where` = 落点那句人话（写进对话框标题 ⇒ 选的时候就知道导到哪）。
     *                                 `--smoke` 下改读脚本化答案（返回里带 `stub:true`，如实说明这一跳是桩）。
     *   importPreview(项目, 计划)    → 导入前预览：在**演练副本**上跑既有 `--dry-run`（用户项目零写入）。
     *                                 计划 = {kind:'files', files:[…], parent} | {kind:'dir', dir, name, title}
     *   importApply(项目, 计划)      → 真导入：文件走 `import-md`（逐文件 ⇒ 一个坏文件拖不垮整批）、
     *                                 目录走 `import-dir`（**新建一个项目**并按既有路径打开它）。
     *                                 回执带"这次加了哪些节点"的键与人话名（播报面板点一行能跳过去）。
     * 三个入口都**不做导入判定**（判定在 CLI；读数形状的归一在 scripts/import-reading.js），界面只显示。 */
    importPick: (kind, opts) => ipcRenderer.invoke('app:import-pick', kind, opts),
    importPreview: (projectName, plan) => ipcRenderer.invoke('app:import-preview', projectName, plan),
    importApply: (projectName, plan) => ipcRenderer.invoke('app:import-apply', projectName, plan),
    version: () => ipcRenderer.invoke('app:version'),
    /* 【tmwnbvfj4】内部开发开关（默认关；只读布尔） */
    devFlags: () => ipcRenderer.invoke('app:dev-flags'),
    /* 【tmwoegmu8】内置 DSH 的对话列表（只读它自己的会话索引） */
    dshSessions: () => ipcRenderer.invoke('app:dsh-sessions'),
    /* 【tmwnczk25】划词快捷指令（两个宿主共用这一份） */
    quickPrompts: () => ipcRenderer.invoke('app:quick-prompts'),
    setQuickPrompts: (items) => ipcRenderer.invoke('app:quick-prompts-set', items),
    /* 【tmwn84d5c】模型/档位：取自内置 DSH（主进程读其配置文件），问答控件用 */
    dshModel: (force) => ipcRenderer.invoke('app:dsh-model', !!force),
    /* 【20261070】剖面 → 原生菜单的**唯一上报口**（IPC 面多出来的 key 就是这一个：`app:capProfile`）。
     * 三条纪律：
     *   ① **单向下行** `send`（不是 invoke）：主进程不需要回执，渲染层也不该等它 ——
     *      切剖面是"界面自己的事"，一条通知失败不该让切剖面失败；
     *   ② **事件驱动**：只有"剖面真的落地了"那一行才发（见 `renderer/app-core.js`
     *      的 `applyCapSurface` 末尾），没有定时器、没有轮询 —— 轮询会在"切完剖面"与
     *      "菜单变灰"之间留一拍，那一拍正好是从菜单绕过剖面限制的窗口；
     *   ③ 发的是**剖面标识符**本身：哪条能力属于哪个剖面只在 `src/diagram/profiles.js` 说，
     *      渲染层与主进程都不许各自再算一份"哪些菜单项该灰"。 */
    capProfile: (profile) => ipcRenderer.send('app:capProfile', profile),
    /* 【R6 五星评价 · 反馈库】两个**纯透传**（业务与路径判定全在主进程 ✗ 这里不做任何语义 ✗✓）：
     *  · feedbackAppend(record) → app:feedback-append：一条反馈记录只追加成 JSONL 的一行
     *    （记录走主进程的字段白名单；**不传、也不被采信任何路径** —— 路径由主进程独占推导 ✓）；
     *  · feedbackRead() → app:feedback-read：{ ok, text, missing }；
     *    missing=true = 本机还没有反馈文件（如实说 ✗ 不说"0 条"）。 */
    feedbackAppend: (record) => ipcRenderer.invoke('app:feedback-append', record),
    feedbackRead: () => ipcRenderer.invoke('app:feedback-read'),
    /* 界面状态上报（脏标记变化时推）：主进程写 projects/<项目>/.ui-state.json，
     * 侧栏 AI 用 `node cli/mm-cli.js ui-state --json` 读 —— 写前协调的可执行通道。 */
    uiState: (payload) => ipcRenderer.send('app:ui-state', payload)
  },
  on: (channel, cb) => {
    const wrap = (e, ...args) => cb(...args);
    ipcRenderer.on(channel, wrap);
    return () => ipcRenderer.removeListener(channel, wrap);
  },
  /* 项目文件被外部（侧栏 AI）修改的实时通知 */
  onProjectDiskChange: (cb) => {
    const wrap = (_e, filename) => cb(filename);
    ipcRenderer.on('project:disk-changed', wrap);
    return () => ipcRenderer.removeListener('project:disk-changed', wrap);
  },
  /* 【R4】工作区文件夹**自动同步**的报告（`why` = fs.watch / sweep）—— 变更播报与状态区吃它。
   * 与 onProjectDiskChange 的分工：那条管"盘上变了 ⇒ 界面该重读"（既有判定，一个字没改）；
   * 这一条只是**多带一份 CLI 的读数**（本次 +N 改 M / 待确认删 K / 未转换 K），
   * 界面据此显示，并允许"点开看这次自动加进来的是哪些节点"。 */
  onBindSynced: (cb) => {
    const wrap = (_e, payload) => cb(payload);
    ipcRenderer.on('app:bind-synced', wrap);
    return () => ipcRenderer.removeListener('app:bind-synced', wrap);
  },
  /* DSH 侧边栏：状态查询、布局事件、toggle 与拖宽（token/URL 永不进渲染层） */
  minimapState: (v) => ipcRenderer.invoke('app:minimap-state', !!v),
  onMinimapVisible: (cb) => { ipcRenderer.on('app:minimap-visible', (_e, v) => { try { cb(!!v); } catch (e) {} }); },
  detailImageImport: (project, nodeId, srcPath) => ipcRenderer.invoke('app:detail-image-import', project, nodeId, srcPath),
  onOpenDetailEditor: (cb) => { ipcRenderer.on('app:open-detail-editor', () => { try { cb(); } catch (e) {} }); },
  menu: {
    model: () => ipcRenderer.invoke('app:menu-model'),
    /* 【tmwmxrtd8】只读自检：当前**实际在用**的应用菜单里三组 radio 的勾选态 */
    checked: () => ipcRenderer.invoke('app:menu-checked'),
    popup: (index, x, y) => ipcRenderer.invoke('app:menu-popup', index, x, y),
    /* 【tmwc31odl】快捷键速查页的数据（从主进程那份菜单模板导出，页面不手抄表） */
    accelerators: () => ipcRenderer.invoke('app:accelerators'),
    /* 【tmwc31s2m · P1-2】命令面板「菜单那一半」：条目**从主进程菜单读**（同源，页面不手写第二份），
     * 点击回主进程触发**同一条 click**（与点菜单逐字相同）。 */
    items: () => ipcRenderer.invoke('app:menu-items'),
    invoke: (key) => ipcRenderer.invoke('app:menu-invoke', key)
  },
  /* 【tmw90mtv8】把当前主题模式回写给主进程：让「视图」菜单三个 radio 的 checked 反映真值 */
  themeSync: (mode) => ipcRenderer.invoke('app:theme-sync', mode),
  /* 【tmwde1ahz】把当前 skin 回写给主进程 ⇒「视图 ▸ 皮肤」的勾选态跟着变 */
  skinSync: (skin) => ipcRenderer.invoke('app:skin-sync', skin),
  /* 【tmwdeo32p】标题栏 overlay 是否启用（渲染层据此给 body 打 class） */
  onTitlebarOverlay: (cb) => ipcRenderer.on('app:titlebar-overlay', (_e, p) => { try { cb(p); } catch (e) { } }),
  /* 【tmwdeo32p · 第二轮】自绘标题栏的三键（frameless 下没有系统按钮，不给就关不了窗） */
  winState: () => ipcRenderer.invoke('app:win-state'),
  winMinimize: () => ipcRenderer.invoke('app:win-minimize'),
  /* 测试缝（主进程侧只在小烟囱/静默渠道放行） */
  __testHideMain: () => ipcRenderer.invoke('app:__test-hide-main'),
  __testMainState: () => ipcRenderer.invoke('app:__test-main-state'),
  winToggleMax: () => ipcRenderer.invoke('app:win-toggle-max'),
  winClose: () => ipcRenderer.invoke('app:win-close'),
  dsh: {
    status: () => ipcRenderer.invoke('dsh-sidebar:status'),
    // ⑩ 把一段对话预填进侧栏输入框（返回 {ok, reason} ✓ 失败不静默 ✗）
    prefill: (text) => ipcRenderer.invoke('dsh-sidebar:prefill', text),
    toggle: () => ipcRenderer.send('dsh-sidebar:toggle'),
    /* 【tmwcx52u8】第 4 个停靠面板的可见入口（选项栏那颗按钮）——与菜单 Ctrl+Shift+D 同一条开关实现 */
    toggleDock: () => ipcRenderer.send('dsh-sidebar:toggle-dock'),
    /* 【tmwd3cwr3 · A 二期】侧栏进 flex 布局流：问开关/url + 代发到 guest（webview 对象只在渲染层） */
    inFlow: () => ipcRenderer.invoke('dsh-sidebar:in-flow'),
    /* 【tmwd57aqx】inFlow 下 DOM 手柄拖完写偏好：与旧路径同一个宽度来源 */
    setWidth: (w, opts) => ipcRenderer.invoke('dsh-sidebar:set-width', w, opts),
    /* 【tmwd5gw3n】折叠（不等于关闭）：与菜单共用主进程那条实现 */
    toggleCollapse: () => ipcRenderer.invoke('dsh-sidebar:toggle-collapse'),
    /* 【tmwd7ak8e】把 AI MindMap 当前 skin/theme 推给主进程 ⇒ 它立刻重注入内置 DSH（不等页面重载） */
    themeChanged: (skin, theme) => ipcRenderer.send('dsh-sidebar:theme-changed', { skin: skin, theme: theme }),
    guestSend: (channel, payload) => ipcRenderer.invoke('dsh-sidebar:guest-send', channel, payload),
    /* 【2026-11-06】只暴露这两个（显式通道名，不做任意转发） */
    minimize: () => ipcRenderer.invoke('dsh-sidebar:minimize'),
    close: () => ipcRenderer.invoke('dsh-sidebar:close'),
    /* P7 真·跨视图拖放：选区拖拽的**起点/终点**上报 ✓（坐标跟踪与落点判定在主进程 ——
     * 侧栏是原生 WebContentsView，指针进它的矩形后渲染层收不到 mouseup ✗）。
     * ⚠️ 与上面的 beginDrag/endDrag **不是一套**：那两个是"拖宽侧栏"用的 ✓ 别混用 ✗。
     * 【2026-10-33 批3】起点多带一个可选参数 `subject = {kind,count,label,toDsh}`（虚影文字与
     * "这一批能不能投给 DSH"要它）。**它只是第二个实参**：key 集合一字未改（域 11 的逐字断言守着），
     * 且旧的单参调用照旧能用（主进程侧 subject 为 null ⇒ 与从前逐项相同 ✓）。 */
    selDragStart: (ids, subject) => ipcRenderer.send('dsh-sidebar:sel-drag-start', ids, subject),
    selDragEnd: (pt) => ipcRenderer.invoke('dsh-sidebar:sel-drag-end', pt),
    /* 测试缝（tmwn4igk0）：只在 --smoke / --headless-control 下有效，生产返回 smoke-only */
    selDragProbe: (o) => ipcRenderer.invoke('dsh-sidebar:sel-drag-probe', o || {}),
    /* tmwn73vhq 松手桥：侧栏 webview 里松手时宿主页收不到 mouseup ⇒ 由 guest 报上来（只报事件，判定在主进程） */
    guestRelease: () => ipcRenderer.send('dsh-sidebar:guest-release'),
    /* tmwnfbux5 拖动状态：投放提示区（画布右缘）的显隐只由它驱动 */
    onDragState: (cb) => { ipcRenderer.on('dsh-sidebar:drag-state', (_e, on) => { try { cb(!!on); } catch (err) { /* 页面自己的错不炸主进程 */ } }); },
    probeGuest: () => ipcRenderer.invoke('dsh-sidebar:probe-guest'),
    /* 跨视图兜底：主进程判出"光标停在侧栏上很久 ⇒ 就是在这儿松手"，把 ids 发回来 ⇒ 渲染层负责投喂 ✓ */
    onSelDrop: (cb) => {
      const wrap = (_e, ids) => cb(ids);
      ipcRenderer.on('dsh-sidebar:sel-drop', wrap);
      return () => ipcRenderer.removeListener('dsh-sidebar:sel-drop', wrap);
    },
    beginDrag: () => ipcRenderer.send('dsh-sidebar:drag-start'),
    endDrag: () => ipcRenderer.send('dsh-sidebar:drag-end'),
    isDshOnly: () => ipcRenderer.invoke('dsh-sidebar:dsh-only'),
    /* 导图页**真关**（v0.19 语义）：把这一页从内存里卸掉（主窗口导航到 renderer/map-closed.html）。
     * ⚠️ 这条 IPC 的契约是"**已经问过用户、并且保存完了**"：调用方（渲染层）必须先拦未保存编辑
     * （「保存后关闭 / 取消」，复用既有脏标记 + 保存路径 + 冲突保护），保存成功才调它。
     * 返回结构化结果 { ok, reason } —— 失败不静默 ✗（P19 起：不再有"只隐藏"的那条路） */
    closeMapPage: () => ipcRenderer.invoke('dsh-sidebar:close-map-page'),
    /* 重开：**重新加载**导图页 + 还原停靠宽度 + 回到上次的项目。
     * 三个入口共用它：占位页上的按钮 / 菜单「重新加载思维导图页」/ 侧栏控制栏的「⤢」 */
    openMapPage: () => ipcRenderer.invoke('dsh-sidebar:open-map-page'),
    /* 页面 boot 时问一次"我该打开哪个项目"：只有"重开"会武装它 ⇒
     * 正常启动返回 null（仍按原样打开 projects[0]，启动行为不变 ✓） */
    bootProject: () => ipcRenderer.invoke('dsh-sidebar:boot-project')
  },
  /* 草稿图窗口（功能代号 `DM` · 台账 `W11`）：**只给草稿页用**的一小套接口。
   * 四条边界：
   *   ① 草稿树的权威副本在**主进程内存**里（关窗即弃）；这里只能"取一份用于显示"，
   *      没有任何"保存草稿到盘"的方法 —— 那个方向根本不该存在（台账硬要求：不落盘）；
   *   ② `merge` 的落点**必须由人给**（`parent` 由页面里的下拉框选出），
   *      本接口不接受"让 AI 自己挑落点"；
   *   ③ 全部返回 `{ok, reason?}` 形状 —— 失败带原因，不许出现"点了没反应"；
   *   ④ 【`W11 a–e` 的 `b`】`update` 是**唯一**的"页面把改过的树交回主进程"的通道：
   *      人在草稿窗里编辑（改标题/正文、加、删、移）之后，主进程那份权威副本必须跟着变，
   *      否则「并入」与「导出」用的还是旧树 —— 那就是**界面说谎**。仍然**不落盘**。 */
  draft: {
    /** 取本窗的草稿（`{ok, id, fp, source, tree, stats, dropped}`） */
    get: () => ipcRenderer.invoke('draft:get'),
    /** 按内容报尺寸：`{w,h}` ⇒ 主进程钳制到屏幕工作区后 setContentSize，回 `{ok,w,h,clamped}` */
    fit: (size) => ipcRenderer.invoke('draft:fit', size),
    /** 落点候选（主图里可选的父节点；`{ok, project, items:[{id,topic,depth}]}`） */
    candidates: () => ipcRenderer.invoke('draft:candidates'),
    /** 并入：`{parent}` ⇒ 经 CLI `apply` 一次原子写 + 回读；重复并入被幂等拒绝并指名 */
    merge: (opts) => ipcRenderer.invoke('draft:merge', opts),
    /** 导出：`'md' | 'json'` ⇒ 弹保存对话框后写盘（复用 `src/draft-map.js` 的序列化） */
    exportAs: (kind) => ipcRenderer.invoke('draft:export', kind),
    /** 编辑之后把整棵树交回主进程（形状 = `{topic, detail?, children?}`）⇒ `{ok, fp, stats}`。
     *  主进程会重跑 `normalize`（形状/上限），并按新内容**重算指纹**。**不写盘**。 */
    update: (tree) => ipcRenderer.invoke('draft:update', tree),
    /** 丢弃 / 关窗（草稿随窗口一起没了） */
    close: () => ipcRenderer.invoke('draft:close'),
    /** 同一张窗被"更新到"（a–e 的 d）时主进程推一次新内容 */
    onUpdate: (cb) => {
      const wrap = (_e, payload) => cb(payload);
      ipcRenderer.on('draft:updated', wrap);
      return () => ipcRenderer.removeListener('draft:updated', wrap);
    }
  }
});
