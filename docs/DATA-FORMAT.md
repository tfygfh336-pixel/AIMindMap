# 数据格式（DATA-FORMAT）

<!-- registry（本块是 §5 登记表的**数据源**；改完跑 `npm run docs:registry` 重新生成表）
层: 契约
作用: 数据契约：全部字段、版本演进与兼容承诺
不该写: 命令用法、架构理由
更新方式: 改 schema 必同步
-->

> 作用：**数据契约** —— 本工程笔记文件的全部字段、约束与版本演进承诺。
> 边界：不写命令用法（见 `docs/CLI.md`）、不写架构理由（见 `docs/ARCHITECTURE.md`）。
> 适用范围：`projects/<name>/<name>.json`。
> 校验实现：`src/schema.js`（CLI `validate` 闸门 / 渲染层保存闸门共用）。
> 契约目标：**任何第三方工具（或另一个 AI）只读本文档就能写出正确的解析器与生成器。**
>
> **v3（条目层）见 `docs/ITEM-MODEL.md`** —— 节点级 `items[]`（真源）与 `detailMode`、
> 条目形状、`items` ↔ `detail` 的派生关系、v2→v3 迁移口径全部冻结在那一份，本文档不重复。

## 1. 总体结构

```json
{
  "meta": {
    "name": "项目显示名",
    "author": "",
    "version": "<写入时的应用版本，见 package.json>",
    "formatVersion": 2,
    "rootMode": "themes"
  },
  "format": "node_tree",
  "data": { "id": "root", "topic": "根标题", "expanded": true, "children": [] },
  "assoc": [
    { "id": "a-xxx", "title": "两者之间是什么关系", "members": [
      { "project": "本项目", "id": "node-a" }, { "project": "本项目", "id": "node-b" }
    ], "note": "<p>关联知识（HTML，同 detail 约定）</p>" }
  ]
}
```

`assoc` 是**项目级可选集合**（与 `data` 平级，**不在节点树里**），见 §2.6。

`bindings` 也是**项目级可选集合**（同上：与 `data` 平级、**不在节点树里**），见 §1.5。

`graph` 是**项目级可选对象**（同上：与 `data` 平级、**不在节点树里**；缺省 = 无附加结构），见 §1.6。

### 1.5 bindings：工作区文件夹绑定（可选；缺省 = 未绑定）

> 一句话：**这个项目盯着本机的哪个文件夹**，以及"同步进来时按什么规则转"。
> 用户视角：挑一个文件夹绑定给某个项目 ⇒ 之后那个文件夹里的内容（新增/修改）会被**定时或有变化时**
> 同步进思维导图（**零 token**：纯本地文件事件 + 字符串处理，不经 LLM）。

```json
{
  "bindings": [
    {
      "id": "wb-1",
      "dir": "D:\\notes\\网络笔记",
      "mode": "flat",
      "include": ["*.md"],
      "ignore": ["node_modules", ".git", ".review"],
      "deletions": "propose-only",
      "debounceMs": 800,
      "status": "watching",
      "lastSyncAt": "2026-10-13T12:03:44.101Z"
    }
  ]
}
```

| 字段 | 必填 | 说明 |
|------|------|------|
| id | ✓ | 绑定 id（小写字母/数字/连字符）。**项目内必须唯一** —— 旁路快照按它分文件（见下） |
| dir | ✓ | 本机目录的**绝对路径**。它是本文档「禁止绝对路径」的**明文例外**（与节点 `localPath` 同档，见 §2.5）：绑定天生是机器本地的事实，没有可移植含义。**只校验形状**（非空/无换行/≤500 字符），**不校验目录在不在、读不读得了** —— 那是环境问题，不是数据问题 |
| mode | - | `flat`（缺省）= 目录里的文件**平铺**挂到根节点下；`mirror` = 目录结构与文件夹**同构**（每一级子目录一个容器节点，规则同 `import-dir`）。取别的值**判红** |
| include | - | 文件名/路径通配数组（`*.md` / `assets/*` / `note.md`，大小写不敏感、按路径或文件名匹配）。**缺省 = 全收**（默认范围由绑定自动导入的扩展名集合决定：`.md/.txt/.docx/.pdf`） |
| ignore | - | 忽略通配数组（**按路径段**匹配，`node_modules` 既挡根下那个也挡嵌套的）。`cli` 建绑定时缺省给 `node_modules` / `.git` / `.review` 三项。注意：隐藏项（`.` 开头）、符号链接、依赖目录本来就会被导入走查规则跳过（与 `import-dir` 同一套判据） |
| deletions | ✓ | **只能**是 `"propose-only"`：盘上的文件被删/改名时，**树里的节点一个都不动**，只产出一条"待确认"提议（改名 = 新增 + 提议删旧）。**任何"自动删节点"的取值都判红** —— 工程铁律是"不许删除"，删除的认定只能由人做 |
| debounceMs | - | 文件事件合并窗口（毫秒，50–60000；缺省 800）。一次保存会触发多个文件系统事件，防抖把它们合成一批 |
| status | - | `watching`（缺省，守护中）/ `paused`（人按了暂停）/ `blocked`（本轮被挡住，如界面有未保存编辑；`note` 会写清原因）。缺省 = `watching` ⇒ **老数据不需要这个键** |
| note | - | 一句人话（为什么是 `blocked` 之类）。仅用于回显，不参与任何判定 |
| lastSyncAt | - | 上次成功同步的时刻（ISO 字符串）。**只有真的改过树才写**；它是"上次同步是什么时候"的唯一出处 |

**扫描快照不进这里**（这是本契约最要紧的一条规矩）："每个文件的 mtime/大小/指纹、对应的节点 id、
待确认提议、未转换清单"都在**旁路文件** `<name>/.bindings.json` 里（见 §5）。
理由：快照**每扫一次就会变** ⇒ 放进项目 JSON 等于守护进程每隔几秒就把用户数据搅脏一次 ✗。
它是**可再生的**：删掉它之后，同步会从树里各文件节点的 `origin`（§2.8）重建"哪个文件对应哪个节点"，
**不会重复建节点**。

> **典型来源**：CLI `bind-sync`（建绑定 / 同步一次 / 暂停 / 继续 / 解绑）。
> 写入方**只**经那一条命令改这个数组，别的手改方式没有校验保护（见 §3）。

| 字段 | 必填 | 说明 |
|------|------|------|
| meta.name | ✓ | 项目显示名（界面/导出用） |
| meta.author | - | 作者（**保留字段**：契约里有它、当前**没有任何写入入口** —— 四条建项目的路都只写空串；解析方必须容忍空串与缺省两种形状（导出侧等价）。**有值时**导出站点会显示「作者」一段。见 §2.1 的 `background` 行：那是同一档「仅契约、不校验」的字段） |
| meta.version | - | **写入时的应用版本**，仅供追溯；解析方**不应**据此判断格式（格式看 `formatVersion`） |
| meta.formatVersion | ✓ | 数据格式版本：**`2` 与 `3` 都合法**（`2` = v2 数据；`3` = 已迁到条目层，见 `docs/ITEM-MODEL.md`；缺省视为合法）。两个值**都必须接受** —— 只认一个就把"迁移回退"的路堵死（回退 = 恢复那份 `formatVersion: 2` 的备份）。v1 从未存在过，**没有** v1 迁移分支；判据在 `src/schema.js` |
| meta.rootMode | - | `"themes"` 时启用**主题模式**：根节点被当作容器（隐藏其方框与连线），各顶层子节点互相独立。缺省 = 单中心模式 |
| meta.layout | - | **主题左右分侧**：`{ "left": [主题id], "right": [主题id] }`（`left`/`right` 可各自缺省）。由 CLI `theme-layout <项目> --left a,b --right c,d` 写入，界面保存不丢；id 必须是**顶层主题**的 id。缺省 = 全部按树序排布。校验见 `src/schema.js`（`meta.layout` 必须是对象、两侧必须是数组、元素必须合法 id） |
| meta.themeOffsets | - | **顶层主题的拖拽偏移**：`{ "<顶层主题id>": { "x": 数, "y": 数 } }`。界面上「框选 → 拖动所选（整棵所属树）」的结果**就存在这里**（此前只活在渲染层，保存即丢 —— 用户报的"移动无法保存"）。坐标为**逻辑画布像素**、**相对该主题的自动布局位置**（不是绝对坐标：增删节点不会让旧偏移失效）。**只写非零项**；缺省 = 全部按自动布局。它只影响**呈现**，不改父子关系、不改分侧（分侧仍看 `meta.layout`）。校验见 `src/schema.js`（必须是对象、键是合法**顶层主题**id、值是 `{x,y}` 有限数字且绝对值 ≤ 20000） |
| meta.nodeOffsets | - | **节点/子树级的手工位置**：`{ "<子树根id>": { "x": 数, "y": 数 } }`（R2 期 1，2026-10-14 新增）。界面上「右键节点 → 拖动此子树」的结果**存在这里**；语义与 `meta.themeOffsets` **逐条相同**（逻辑画布像素、相对该根的自动布局位置、只写非零项、只影响呈现、不改父子关系），差别**只在键域**：`themeOffsets` 记**顶层主题**（root 的直接子节点），`nodeOffsets` 记**更深的节点 / 子树根**。同一 id 只住在**一个**键里（由渲染层按遍历现树分桶写回，见 `renderer/app-view.js` 的 `collectOffsets`）。**边界（写清免得误用）**：① 渲染时是**累加**的 —— 一个节点的屏幕位置 = 自动布局 + 它到根这条路上所有偏移根的和（深层子树与它所在主题的手工位置互不吞掉）；② **缺省 = 未偏移** ⇒ 老项目**零迁移**、`formatVersion` **不升**、`serializeTree()` 在没拖过时**一个键都不写**（与旧文件逐字节相同）；③ 校验与 `themeOffsets` **共用一处实现与同一张取值表**（`src/schema.js` 的 `validateOffsetMap` / `OFFSET_LIMIT`：对象、键合法 id、值 `{x,y}` 有限数字、绝对值 ≤ 20000） |
| meta.view | - | **视野（平移 + 缩放）的兜底副本**：`{ "x": 数, "y": 数, "s": 数 }`（卡 `tmw386o43`，2026-11-05 新增）。三种动作 —— 中键平移/滚轮缩放、折叠展开、拖动节点位置 —— 按老板口径**不算编辑**（不弹未保存、不进撤销栈），它们的**界面真源是旁路文件** `projects/<项目>/.view-state.json`（契约与校验在 `src/view-state.js`：`{view, expanded, themeOffsets, nodeOffsets, baseVersion}`，读的时候旁路优先、缺失/坏文件退回本文件）。`meta.view` 只是"换台机器 / 旁路被删"时的兜底，**只在非初始档时写**（`x=0 && y=0 && s=1` ⇒ 不写这个键，缺省档逐字节不变），`s` 的取值区间与渲染层缩放一致（0.15–4）。旁路的 `baseVersion` ≠ 盘上版本 ⇒ 判定"外部改过盘"：展开态与偏移**以本文件为准**重新播种（`expand-depth` / `node-offset` 由 CLI 写在本文件里，必须能生效），只保留 `view` |
| format | ✓ | 固定 `"node_tree"` |
| data | ✓ | 根节点（id 固定 `root`） |
| assoc | - | **关联笔记**（N 元关联实体）集合，与 `data` 平级、**不属于节点树**。缺省 = 该项目没有任何关联（合法）。见 §2.6 |
| bindings | - | **工作区文件夹绑定**（R4）集合，与 `data` 平级、**不属于节点树**。**缺省 = 未绑定**（合法，且老项目不写这个键时语义与从前**完全一致**）。见 §1.5 |
| graph | - | **图附加层**（层带 / 容器 / 边 / 注释 / 方向 / 网格 / `pinned`），与 `data` 平级、**不属于节点树**。**缺省 = 无附加结构**（合法，老项目零迁移、`formatVersion` 不升）。见 §1.6 |


### 1.6 graph：图附加层（可选；缺省 = 无附加结构）

> 一句话：**同一份项目能被"窄模式"（思维导图）与"全模式"（复杂结构图）同时打开**，靠的就是这一层 ——
> 层带 / 容器 / 边 / 注释这些"图才有的东西"放在这里，**节点字段一个都不加**
> （理由与实测证据见 `docs/DIAGRAM-MODES.md` §6：节点上多出来的键会被界面整树保存**静默抹掉**）。

```json
{
  "graph": {
    "version": 1,
    "profile": "complex",
    "direction": "LR",
    "grid": 8,
    "layers": [{ "id": "l-core", "label": "Core", "labelSide": "top", "rect": [0, 0, 600, 300],
                 "fill": "#eef4fb", "watermark": { "text": "CORE", "rotate": -90, "opacity": 0.3 } }],
    "containers": [{ "id": "c-box", "label": "盒子", "rect": [10, 10, 200, 80],
                     "layout": "stack", "children": ["n-a"], "padding": 12, "gap": 8 }],
    "edges": [{ "id": "e-ab", "from": { "node": "n-a", "port": "e" }, "to": { "node": "n-b", "port": "w" },
                "route": "straight", "style": "dashed", "color": "blue",
                "arrow": { "start": true, "end": true }, "label": "状态" }],
    "annotations": [{ "text": "一句注释", "at": [12, 40], "style": "note-blue" }],
    "pinned": ["n-a"]
  }
}
```

| 字段 | 必填 | 说明 |
|------|------|------|
| version | - | `graph` **自己的**版本号，当前只有 `1`。**不是** `meta.formatVersion`（后者是 v2/v3 的分界，动它会让另一半数据连读都读不了） |
| profile | - | 这份图默认用哪个剖面打开：`complex` / `mindmap` / `path` / `logic` / `module`（缺省 = `complex`）。它只是**默认值**，人可以切 |
| direction | - | 主方向 `LR` / `TB`（缺省 = `LR`）。MS1 的渲染内核**只保存不布局**（自动布局是 MS2） |
| grid | - | 吸附网格（1–256，缺省 8）。MS1 用它定水印的搜索步长；MS2 用它定**布线格点**（折点坐标是它的整数倍）与端口落点 |
| gap | - | **布局可选字段**（MS2）：`{ node, rank }` 两个数——层内节点间距（0–400，缺省 24）与层间距（0–800，缺省 48）。只影响自动布局（`renderAuto`）的排布，**不影响数据的其它部分**；缺省值写在 `src/diagram/tokens.js`（`NODE_GAP_DEFAULT` / `RANK_GAP_DEFAULT`）。未知子字段判**红** |
| layers | - | 层带（**背景分区**，画在节点之下）：`id`（唯一）/ `label` / `labelSide`（`left` 竖排 = 缺省，`top` 横排）/ `rect`（`[x,y,w,h]`，宽高 > 0）/ `fill` / `watermark`（`{text, rotate, opacity}`，`opacity` 在 0–1）。层带之间**不许重叠**；水印必须落在**留白区**（与任何节点/容器零相交），放不下就**报错**而不是叠上去 |
| containers | - | 容器框：`id`（唯一）/ `label` / `rect` / `layout`（**必填**：`stack` 或 `free`）/ `children`（节点 id 数组，非空、不重复）/ `padding` / `gap`。`stack` 的高度**由子项算出**（子项高之和 + padding×2 + gap×(n−1)），`free` 的子项坐标就是声明值、容器高取子项包围盒 + padding |
| edges | - | 边：`id`（唯一）/ `from` 与 `to`（`{node, port}`，`port` ∈ `n/e/s/w`，可省 = 自动选代价最小的端口）/ `route` / `style`（`solid`/`dashed`/`dotted`）/ `color`（十个语义类 token 之一，如 `link`/`security`，或字面色值 `#rrggbb`；**未知语义类 ⇒ 报错**，不静默退化成默认色）/ `arrow`（`{start, end}` **两端独立布尔**）/ `label` / `kind`（**边的语义类型**，见下一行）。**`route` 的取值**：`straight` / `orthogonal` / `curve` 三档**都合法且都已实现**（`straight` = 缺省；`curve` 的控制点由两端端口法向导出，可从产物的 `data-c1`/`data-c2` 复算）。三档之外的取值是**数据非法**（`E_GRAPH`，报错文案列出这三个）；"规范里有、这批没实现"那一档由渲染层守门（`E_ROUTE_UNSUPPORTED`）—— **任何情况下都不会被静默画成直线** |
| edges[].kind | - | **边的语义类型**（2026-11-06，卡 `tmw4f0pv6`）：`support` 支持 / `refute` 反驳 / `relate` 关联 / `custom` 自定义说明。**缺省不写这个键** ⇒ 老数据逐字节不变、`formatVersion` 不升。`custom` 的说明文字放**同一个边的 `label`** 上（不新开第二个文本字段）；界面把类型画在线段中点（`custom` 显示「自定义说明：<label>」）。闭集：四档之外的取值 `validate` **判红并列出合法值**（`src/diagram/schema.js` 的 `EDGE_KINDS`；取值与中文名的唯一源是 `src/edges.js` 的 `KINDS`/`KIND_LABELS`，界面侧同一份由 `renderer/edge-store.js` 导出）。⚠️ 与「学习路径」的 `kind` **同名但作用域不交**：那是 `src/learn-path.js` 的**分析产物**字段（`spine`/`explicit`…），从不落进 `graph.edges` |
| annotations | - | 文字注释（画在**最上层**）：`text` / `at`（`[x,y]`）/ `style`（样式 token）/ `id`（可选） |
| pinned | - | 重排时**不许覆盖其偏移**的节点 id（偏移本身仍在 `meta.nodeOffsets`；设计 §6.3） |

**四条落地纪律**（判据在 `src/schema.js` + `src/diagram/schema.js`，两处共用**同一份**形状校验）：

1. **引用只按 id**：`containers[].children[]` / `edges[].from.node` / `edges[].to.node` / `pinned[]` 指向不存在的节点 ⇒ `validate` **判红并点名**（与 `links[]` 的悬挂检测同型）。
2. **未知键分两档**：`graph` **内部**的未知字段 ⇒ **错误**（它是新造的一层、盘上零存量，判红零成本；坏形态正是"写了个没人渲染的键"）；**顶层**与**节点上的**未知键 ⇒ **警告**（`validate --json` 的 `warnings[]` 里看得见，`ok` 不变 —— 老数据里可能有别人的历史键，判红会让昨天合法的项目今天不可写）。
3. **窄模式保存不许抹掉整张图**：GUI 保存（`project:save`）在载荷**没带** `graph` 键时会**从磁盘取回**（唯一实现 = `src/data-store.js` 的 `prepareSavePayload`；据此实现的是 `main.js` 的 `project:save`）。载荷**带了** `graph`（全模式）就以载荷为准。
4. **z-order 固定**（渲染内核逐字实现）：`layers` → `containers` → `nodes` → `edges` → `edgeLabels` → `annotations`（逐字清单的唯一实现是 `src/diagram/render-svg.js` 的 `Z_ORDER`，别在别处再写一份）。
5. **数值上限只挡"明显异常数据"**：`rect` 分量绝对值、宽高、`grid`、`container.padding` / `container.gap`、`gap.node` / `gap.rank`，以及**逐类条数**（`layers` / `containers` / `edges` / `annotations` / `pinned`）都有上界，**超限判红而不是截断**（静默截断 = 内容悄悄少了）。取值不写在这里（F2：易腐数字不抄第二份）—— 真值是 `src/diagram/schema.js` 导出的 `LIMITS`，`node -e "console.log(require('./src/diagram/schema.js').LIMITS)"` 现场取。

> **MS1 没做的 / MS2 与后续批次补上的**，写在这里免得被读成"已支持"：MS1 只做手写坐标（节点带 `rect`）→ SVG；
> **MS2 补上**自动布局（`C-F4-01`…`04`：去环 / 分层 / 层内排序 / 坐标）与正交布线（`C-F3-06`、
> `C-F3-14`…`19`：A\* / 通道 lane / 交叉 overpass / 边标签避让），并补了框内自动换行（`C-F1-03`）。
> 触发方式：`renderAuto(doc)`（节点**不必带 `rect`**）或在 `render()` 里传 `routing:"orthogonal"`。
> **2026-10-26 又补**（`docs/DIAGRAM-MODES.md` §7.5 有状态表）：曲线路由（`route:"curve"`，控制点可复算）·
> 直连边的 overpass（`render(doc, {overpass:true})`，**缺省关**以保住 MS1 的逐字节基线）·
> 浅/深两套主题 token（`render(doc, {theme:"dark"})`，导出内联、0 外链）· 副轴居中与 `pinned` 重叠避免。
> 仍未做：交互（缩放/平移/悬停/高亮，属 `renderer/**`）、**PNG/PDF 导出（仓里没有光栅器，已登记为缺口）**、接界面。
> **布局类字段只有 `gap` 一个**（不新增节点字段：坐标 = 自动布局 ⊕ `meta.nodeOffsets`，`pinned` 只表达"别覆盖"）。
> 渲染内核的输入是**一份手写坐标的图文档**（`{ graph, nodes: [{ id, type, rect, title, subtitle, badge }] }`），
> 项目里的节点树**不带** `rect`：坐标 = 自动布局 ⊕ `meta.nodeOffsets`（设计 §6.3）。

## 2. 节点

```json
{
  "id": "my-node",
  "topic": "示例节点",
  "expanded": true,
  "detail": "这里是节点的详情（HTML）：\n1. ...",
  "tags": ["网络", "传输层"],
  "background": "#fff8e1",
  "images": [
    { "file": "assets/demo.png", "caption": "示意图：图里有什么、重点看什么", "source": "出处（可选）", "tags": ["示例"] }
  ],
  "files": [
    { "file": "attachments/notes.md", "caption": "完整笔记：何时引用、里面有什么", "source": "出处（可选）" }
  ],
  "links": [
    { "project": "other-project", "id": "some-node", "caption": "相关说明" }
  ],
  "qa": [
    { "q": "三次握手为什么是三次？", "a": "因为要同步双方的初始序号…", "at": "2026-10-10T12:00:00.000Z", "model": "deepseek-v4" }
  ],
  "origin": {
    "kind": "import",
    "src": "docs/notes/ch1.md",
    "sha256": "e39b89760f493677bd55a0c3c60789e0637cc80171372ed78e87311869ccf558",
    "at": "2026-10-10T04:07:00.727Z",
    "tool": "import-project"
  },
  "children": []
}
```

### 2.1 字段规则

| 字段 | 必填 | 类型 | 规则 |
|------|------|------|------|
| id | ✓ | string | 小写字母/数字/连字符（`^[a-z0-9][a-z0-9-]*$`），全树唯一，根为 `root` |
| topic | ✓ | string | 节点标题（非空）。可含**行内 Markdown**（`**加粗**`、`` `代码` ``）——界面渲染时转成 `<strong>`/`<code>`，**数据里仍是原文**（不写回 HTML，见下） |
| expanded | - | bool | 默认 true；false 表示收起 |
| detail | - | string | **HTML 片段**（见 §2.5）。渲染层以 `innerHTML` 注入，故必须写 HTML 标签才会呈现格式 |
| tags | - | array | 字符串数组；**每项必须是非空字符串**。用于分类与 `search --tag` |
| background | - | string | 节点底色。**无写入入口、无校验、无读出口**（`get` / `read` / 界面都不显示它）。保留它**只为一件事**：界面整树保存与节点复制都不许把它抹掉（两条写回路径见 `renderer/app-core.js` 与 `cli/commands/edit.js`）。**这不是给将来的功能留位**，是「我们容忍未知字段」的一条实例；未登记在节点字段表里的字段则**会**在界面保存／复制时被抹掉 —— 宽容面就到这里为止 |
| images | - | array | 图片引用列表；**每项 file + caption 必填** |
| files | - | array | 附件引用列表；**每项 file + caption 必填** |
| links | - | array | 跨项目链接；**每项 project + id 必填** |
| localPath | - | string | **本机绝对路径 —— 文件或目录**（目录 `E:\markdown\M1`；文件 `E:\markdown\M1\index.m3u8`）。**同一字段两种形态都合法**，是文件还是目录**不写进数据**：打开的那一刻用 `statSync` 现判（见下方说明） |
| qa | - | array | 「AI 问答记录」；**每项 `a`/`at` 必填**（`q` 可为空串、`model` 可选）。见 §2.7 |
| origin | - | object | 「来源指纹」：这棵树/这棵子树是从哪一份文档、哪一次导入来的（`kind`/`src`/`sha256`/`at` 必填、`tool` 可选）。见 §2.8 |
| shape | - | string | 节点**形状**，取值 `rect` / `diamond` / `round`。**缺省 `rect`，且缺省不写键** —— 界面整树保存只在非 `rect` 时写它（`renderer/app-core.js` 的 `serializeTree`），故"保存一次就多出 `shape:"rect"`"不会发生；写 `rect` 与不写**语义完全相同**（= 没设过形状）。取值表与几何口径见 `renderer/render-receipt.js`（`SHAPES`），契约侧校验见 `src/schema.js`（`SHAPE_VALUES`）。**未知取值判红**（界面会把不认识的形状静默归成 `rect` ⇒ 不判红就没人知道它没生效） |
| embed | - | object | 节点**内嵌块**：`{kind, src?, w, h, layers?, chart?, data?}`。`kind` 必填，**本版支持 `'svg'` / `'mermaid'` / `'layered'` / `'chart'` / `'ui'` / `'sandbox'`**（`html` 写进来即非法：这一版画不了）。`w`/`h` 必填且**必须是正数**（块的显示尺寸，逻辑画布像素，跟节点同一坐标系）。**无 `embed` 时不写这个键**（缺省档逐字节不变）；块**不新开** `blocks[]` 之类顶层结构 —— 它是这个节点的视觉替身 | 界面侧：`w`/`h` 也可能由**块右下角把手**在松手时经唯一写入口写入（最小 120×80）；块的**位置偏移不属于 `embed`**，它记在 `meta.nodeOffsets` / `meta.themeOffsets`（既有树偏移表，同一格只写一处）。
| ↳ `kind:'svg'` | - | - | `src` 是 SVG 片段（渲染前按白名单消毒、不执行 JS，见 `renderer/embed-block.js` 头注释）；**不需要** `layers` |
| ↳ `kind:'mermaid'` | - | - | `src` 是 **Mermaid 图源文本**（如 `flowchart LR\nA-->B`），必填且非空；渲染器复用正文那套懒加载（`MM.mdLoadMermaid` → 内置 `mermaid@12.2.0`，`securityLevel:'strict'`）。**块内渲染是异步的**：先显「渲染中…」占位、完成后**按实际 SVG 尺寸改块的画布尺寸，只改一次**；失败 ⇒ 块里写「渲染失败：原因」（不静默）。盘上的 `w`/`h` 仍是**契约尺寸**（渲染层无写盘权）⇒ 打开项目时块可能跳一次尺寸；收纳态**不渲染**（不触发那个图源库的加载）。**不需要** `layers` |
| ↳ `kind:'layered'` | - | - | `layers` 必填、非空数组，**每项** `{id?, title, items:[{label, slots?, kind?}]}`：`title` 必填（层名，写进块里的横条）；**`id` 可选 = 层别名**（小写字母/数字/连字符；给这一层一个**稳定名字**，改 `title` 不换身份 —— 2026-11-06 卡 `tmw4la6jz`；缺省不写键 ⇒ 老数据逐字节不变）；`items[].label` 必填（条目文字，过长按估算宽度截断、全文进 `<title>`）；**`items[].slots` 可选 = 多文字槽**（1–3 行非空字符串，格子里主标签下面的几行小字 —— "设备框"里 型号/端口 那种；条目盒高随行数长；超限 ⇒ 渲染失败 + 原因）；`items[].kind` 可选 ∈ `{box(缺省), pill, diamond}`，**只改画法、不改块包围盒**（菱形内切在条目盒里）。上限 **12 层 / 每层 40 条 / 每格 3 行小字**，超限 ⇒ **渲染失败并写明原因**（不截断、不画半成品）；**不需要** `src`。块的四锚点 `n/e/s/w` 落在块的边上，可被连线连到、参与收据判定。**块参与布局**：块的渲染尺寸会写成宿主节点的足迹（`min-width/min-height`）并触发一次重排 ⇒ 邻居为块让位（2026-11-06） |
| ↳ `kind:'ui'` | - | - | **交互组件块**（2026-11-06）：`ui` 必填 ∈ `{buttons, checkbox, radio, slider, tabs}`；`buttons/checkbox/radio/tabs` 要 `items:[{id,label,body?,checked?}]`（≤12 项、id 唯一、label ≤24 字），`tabs` 的 `body` 是该页正文、`radio/tabs` 用 `value:<某项 id>` 声明初值；`slider` 要 `min`/`max`（`max>min`）+ 可选 `value/step/label`，不吃 `items`。**安全面是硬约束**：交互由声明 + 原生 DOM 事件实现，**从不 innerHTML / eval / 执行脚本**（标签一律 `textContent`）；**禁网**（零外部资源）；**交互状态只在内存**（勾选/切页/拖滑块**不写盘**，刷新回声明初值）；块外框恒为 `w×h`，内容超出在**块内滚动**（不撑破画布）；坏声明 ⇒「渲染失败：原因」，不白屏。渲染与状态机的唯一实现在 `renderer/embed-ui.js` |
| ↳ `kind:'sandbox'` | - | - | **沙箱 HTML 块**（2026-11-06，口径＝安全评审 TM-4TXV3E 的 A 方案）：`html` 必填（自包含 HTML 字符串），渲染进 `<iframe sandbox="allow-scripts">`（**opaque origin**：拿不到 `window.desktop` / Node / `file://`）。帧级 CSP：`default-src none` + `connect-src none`（**禁网**）+ `script-src/style-src unsafe-inline`（控件要能跑，但**无 unsafe-eval**；脚本在 opaque origin 里跑，不触宿主 IPC）；**页面级 CSP 不动**。写盘前闸门判：非空、**体积 ≤ 65536 字节**（UTF-8 按字节，超了不写不截断）、禁外部与本地引用（`<script src=`、`<iframe`、`<object>/<embed>`、`javascript:`、`file://`、`http(s)://`）—— 命中即拒并给原因。外框恒为 `w×h`，内容超出**在帧内滚**；渲染失败 ⇒ 块里写「渲染失败：原因」。唯一实现在 `renderer/embed-sandbox.js`。⚠️ **写入口还没有**：`embed-set --kind` 只收 `svg\|mermaid\|layered\|chart\|ui` 五档 ⇒ 今天只能手写 JSON 过写盘闸门；判据 = `npx vitest run tests/embed-sandbox.test.js`（13 passed，钉住四条边界） |
| ↳ `kind:'chart'` | - | - | 数据图表：`chart` 必填 ∈ `{bar, line, area, pie, scatter, radar, gauge, sankey}`；点图（前五种）`data` 必填且非空数组 —— `bar/line/area/pie` 每项 `{label?（≤24 字，超了截断）, value（有限数，饼图不许为负）}`，`scatter` 每项 `{x, y（都是有限数）, label?}`；`title` 可选（≤60 字）。**上限 40 个数据点**，超限或坏数据 ⇒ **渲染失败并写明原因**（不截断、不画成空图）；**不需要** `src`/`layers`。**2026-11-06 新增三种（原生 SVG 自绘，不引 ECharts、不执行脚本）**：`radar` 要 `axes:[轴名…]`（2–12 条）+ `series:[{name?, values:[数…]}]`（每组 `values` 与轴**等长**，≤4 组）；`gauge` 要 `min`/`max`（`max>min`）+ `value`（超出量程**夹住画并明说超出**）+ 可选 `label`；`sankey` 要 `nodes:[{id,label?}]`（≤20，id 唯一）+ `links:[{source,target,value>0}]`（≤40，端点必须在 nodes 里、禁自环；**有环由渲染层拒绝**并写明原因）。几何与 SVG 的唯一实现在 `renderer/chart.js`（纯函数、零第三方引擎、调色板走 token），契约侧只判结构（`src/schema.js`） |
| ↳ `collapsed` | - | boolean | **可选**，`layered` / `mermaid` / `chart` 用：`true` ⇒ 块只显示一条摘要（分层块为「N 层 · M 条（层名 / 层名）」、Mermaid 为「🔷 Mermaid · N 行（图类型）」、图表为「📊 柱状图 · N 点（标题）」——均 +「展开」），**渲染高 = min(h, 44)**，数据里的 `w`/`h` 不变；点「展开」= **删这个键**（不写 `false`）。**缺省不写键**（未折叠时 `embed` 逐字节等于手写基准）。注意：任何要按块画外框的地方必须用**渲染尺寸**（`MM.embedRenderSizeOf`），不能用 `embed.h` |
| children | - | array | 子节点（递归同构） |

> **`localPath` 是本格式里唯一的绝对路径**（与 §5「禁止绝对路径」的关系，别混淆）：
> 那条禁令针对的是**资源引用**（`images[].file` / `files[].file`）—— 它们要能在别的机器上解析，
> 所以只允许 `assets/`、`attachments/` 下的相对路径。而 `localPath` 是**本机快捷方式**：
> 它天生就是"**这台机器上的那个目录/文件**"，没有可移植的含义。
> 因此它**只校验形状**（非空 / 无换行 / ≤500 字符），**不校验存在性** —— 存在性依赖运行环境
> （盘没挂载、目录还没建都正常），把它做成校验条件会让"换台机器打开就连 `validate` 都红"。
> 换机器/换盘后本字段可能失效：**点开会明确报错，不会静默没反应**。
> 设置用 `add`/`edit` 的 `--local-path`，清除用 `--clear-local-path`（界面上的「取消链接」走的就是这条既有写通道）。
>
> **界面上的打开语义**（用户 2026-10-31 定；实现在 `src/path-chain.js` 的 `OPEN_MODES` +
> `main.js` 的 `execOpenPlan` + `renderer/contextmenu.js` 的 `localPathItems`）：
> - **左键点那条链接** ⇒ 交**系统默认程序**：有默认关联就直接打开（**不打扰用户**）；
>   没有默认关联时 **Windows 自己弹「打开方式」选择栏**（`shell.openPath` 的原生行为）——
>   界面**不自己查默认关联**（那既是重复实现 Windows，也查不准）。
> - **右键那条链接或那个节点** ⇒ **恰好四项**（顺序即下面这个）：
>   ① 打开（= 左键那一个动作，**同一个函数**）② 打开方式（系统「打开方式」选择栏）·
>   ③ 在文件资源管理器中打开（文件 ⇒ 在资源管理器里**选中**它；目录 ⇒ 打开那个目录）·
>   ④ 取消链接（清掉本字段并保存）。
>   ⚠️ 这是**闭集**：不加第五项（用户原话"只需要"这四个）。
> - **文件还是目录**在**打开的那一刻**用 `statSync` 现判，**不写进数据** ——
>   写进去就成了"点过一次之后才有的、会随时间过期的字段"（与"不校验存在性"同一条理由）。
>   探不到（不存在 / 盘没挂 / 没权限）⇒ **响亮报"文件不在了"**（带系统错误码），不静默。
>
> **谁是它的写入方**：`import-dir`（整库导入）给**每一个它建出来的节点**都挂一条 ——
> 目录节点 → 那个目录；文档节点 → 那份文档；**视频入口节点 → 那份 `.m3u8` 播放列表**。
> 这就是"**通过链接指向文件**"那条口径的落点：内容该进树的进树（文档标题/详情），
> 原文件只留一条路径，**不内嵌二进制、不拷贝进项目**（见 §2.9 的视频目录一节）。
> ⚠️ 路径超过 500 字符时**不挂**该字段（挂上去会让整次写盘被 schema 拒掉 = 一份超长路径毁掉整个导入），
> 并在导入报告里如实报出被跳过的条数。

> **images 与 files 的区别**：`images` 是**图片**，界面中可直接预览/灯箱放大，文件存 `assets/`；
> `files` 是**任意附件**（md/pdf/zip…），文件存 `attachments/`：**md 在应用内联渲染预览、
> pdf 内嵌预览**（Chromium PDF viewer），其余类型交系统默认应用打开
> —— 见 `renderer/app-media.js` 的 `openFilePreview`。
> 两者都**必须**有 `caption` —— AI 读笔记时凭 caption 判断内容与是否引用，没有 caption 的
> 附件等于不可发现。

### 2.2 images 项

```json
{ "file": "assets/abc.png", "caption": "图里有什么、重点看什么", "source": "出处（可选）", "tags": ["标签1"] }
```

- `file`：相对 `projects/<name>/` 的路径（规范为 `assets/<文件名>`）。
- `caption`：**必填**。AI 阅读笔记时凭 caption 理解图片内容、决定是否引用。
- `source`：可选出处（文档名/页码/链接）。
- `tags`：可选标签数组。

> ✅ **`import-md` / `import-project` 会把 md 里的图片/附件引用真的搬进项目**（W19，2026-10-12）：
> 能解析到源文件（按 `md 同目录 → md 同目录同名文件 → 当前工作目录` 的顺序找，绝对路径直接用）⇒ 文件被
> **复制进** `projects/<项目>/assets|attachments/`（命名与图片格式规则与 `add-image` 同一条），
> `images[].file` / `files[].file` 写**项目内相对路径**；引用本来就指向项目内有效文件（如 export-md 的往返）
> ⇒ 原样保留、不重复复制。**解析不到 ⇒ 拒绝整份导入**并逐条点名（哪个节点 / 哪一条引用 / 原样路径 /
> 按序试过哪些路径），拒绝是干净的（判据在复制与写入之前：不建目录、不写盘）—— 出路见报文
> （把文件放到 md 同目录的 `assets/` 下、或先 `add-image`/`add-file` 再导、或把它改成远程链接/删掉）。
> **非本地引用**（`https:` / `data:` 等 scheme）**不复制、也不挂进 `images/files`**（`file` 只装项目内相对路径），
> 那一行按**正文**并入该节点 `detail` —— 内容不丢、`stats` 不被污染；`images/files` 里也不会再出现
> `data:` 占位图（从博客/编辑器导出的 Markdown 常夹带 **1×1 透明 GIF**，实测量级可到一篇笔记 128 处）；
> 不想留那些行就删 `detail` 里对应的一行（不再是"用 `remove-image` 清坏引用"那套）。

### 2.3 files 项

```json
{ "file": "attachments/abc.md", "caption": "该附件是什么、何时引用", "source": "出处（可选）" }
```

- `file`：相对 `projects/<name>/` 的路径（规范为 `attachments/<文件名>`）。
- `caption`：**必填**。说明该附件的内容与用途。
- `source`：可选出处。
- 通过 `add-file` / `remove-file` / `files` 命令维护。

### 2.4 detail 的语义：**HTML，不是 Markdown**

> ⚠️ **本节纠正一处长期存在的文档错误。** 旧版本文档称 detail 为"Markdown 语义、
> 渲染层转 HTML 展示"，**与实现不符**，曾误导 AI 写入 Markdown 从而渲染成字面量。

**实现事实（三重证据）**：

1. `renderer/app-detail-content.js` 渲染详情时执行 `dc.innerHTML = detail` —— 直接按 HTML 注入，无任何转换；
2. `renderer/editor.js` 保存时原样取编辑框文本，不做转换；
3. 全文搜索（`src/query.js` 的 `searchNodes`，`cli/commands/project.js` 的 `search` 只做转发）
   需**先剥掉 HTML 标签**（`convert.stripHtml`）再匹配 detail —— 反证存储值含标签。

**实测**：`comnet` 的含 detail 节点，**绝大多数为 HTML**（`<h3>/<p>/<b>/<ul>/<table>`），
Markdown 语法占比 **0%**。

> ⚠️ **这里原先写死了一个数（"133 个含 detail 节点"），已删 —— 它是错的，而且天生会漂。**
> 取证与更正见**该设计稿的同批只读核查记录**（工作产物，在 `.review/` 下那个**日期 + "设计核查"**的目录里，
> 报告与清单都在其中）—— 它的批次编号、条目编号（`A7` / `D1-1`）**只在这个版本库之外的工作目录里有效**，
> 所以**不把它们抄进这里** ✗。
> **正确读数现算，不许抄**：`node scripts/detail-census.js comnet`（脚本 `--json` 给机器读），
> 它打印的就是本节要的那个数；同一口径下它还会告诉你"含白名单标签 / 不含"各多少 ——
> **那 2~3 个"不含"的样本是"渲染期探测"规则的真值边界**（见 §2.4.1 末段）。
>
> **为什么写死的数一定错**：`projects/comnet/comnet.json` **会被并发会话改写** ⇒ 同一份文件在同一时刻就是**两个真值**
> （工作区那份 vs git `HEAD` 那份 —— 差了几百个节点）。所以这里**连"当前是多少"也不写**：
> 任何"写死一个数"的判据与叙述都会**因他人并发写而假红/假绿** ✗。要知道现在的数，**跑上面那条命令**。

**所以**：

| 场景 | 该写什么 |
|------|---------|
| 直接写 `--detail` | **HTML**，如 `--detail "<h3>标题</h3><ul><li>要点</li></ul>"` |
| `import-md` 导入 Markdown 文件 | 写 **Markdown**；导入时自动转换为 HTML 存储 |
| `--detail-md`（`add`/`edit` 的选项） | 写 **Markdown**；命令内转换为 HTML 存储 |
| `export-md` 导出 | 输出 **Markdown**（HTML → Markdown 转换） |

> **`import-md` 导入代码的两条硬规则**（2026-09-29 修完围栏缺陷后固化，都有单元测试守着）：
> 1. **围栏代码块是数据，不是结构**：` ``` ` … ` ``` ` 之间的内容一律原样进 detail，不参与标题/列表/表格/强调解析。
>    修复前它会被空行切断、`#include` 被当成 `<h1>`（实测一篇笔记 47 个块只有 8 个完整）——属静默损坏。
> 2. **标题层级要连续**：`src/markdown.js` 遇到层级跳跃会插一个 `（层级N）` 占位节点兜底
>    （源文件 `H2` 直接跳到 `H4` 时就会出现）。想让某个标题成为**目标父节点的直接子节点**，
>    在待导入的 md 里就用**一个 `#`（H1）** —— 因为导入时"层级差"是相对给定的父节点算的。
> 3. 已知的**唯一**文本归一化：每行行尾空白被去掉（`replace(/\s+$/, '')`），于是代码块里
>    "只由空格组成的行"会变成空行 —— 渲染等价，但逐字节 diff 时要知道这一点。
| 附件 `.md` 预览 | 按 Markdown 渲染（那是文件预览，与节点 detail 无关） |

**Markdown 只存在于"导入/导出边界"**，不是存储格式。转换由 `src/convert.js`
（`markdownToHtml` / `htmlToMarkdown`）与 `src/markdown.js` 承担。

> **写 HTML 时注意**：`markdownToHtml` 会把**裸 HTML 标签转义**（防注入）。因此走 Markdown
> 路径（`--detail-md` / `import-md`）时不要在 Markdown 里混写 HTML 标签，否则标签会显示为字面量。
> 反之，直接写 `--detail` 时内容是 HTML，不会被转义——**两条路径不要混用**。

#### 2.4.1 渲染层的契约：**HTML 优先**（2026-10-14 钉死）

**契约（一句话）**：`detail` 落盘时是 **HTML**，渲染层就**按 HTML 注入**它 ——
正文的**唯一**渲染点是 `renderer/app-detail-content.js` 里的 `dc.innerHTML = detail`，
**不做任何转换**（不解析、不重排、不转义）。

**为什么要把这条写死**（不是风格问题，是"会不会砸掉用户既有内容"）：

| 若有人把这一行改成 | 后果 | 证据 |
|---|---|---|
| 一律走 `markdownToHtml`（`src/convert.js`） | 它**先整体转义再套行内语法** ⇒ 既有 HTML 节点的标签会**显示成一堆字面量**（`<h3>`、`</p>`…） | `src/convert.js` 文件头自述；§2.4 的三重证据 |
| 靠"看起来像 Markdown"**猜**路径 | 猜测规则一改，同一份数据渲染出两种样子（§2.4 已警告"两条路径不要混用"） | 上面那条 ⚠️ |

**实测基线**：真实项目 `comnet` 的含 `detail` 节点**绝大多数是 HTML、Markdown 占比 0%**
（= 本节上面的读数）⇒ 把它改走 Markdown 路径 = **一次性砸掉这些节点的呈现**。
**规模现算，不许抄数**：`node scripts/detail-census.js comnet`（**这条判据不许把数写死** —— 见上面那条 ⚠️）。

**两条机械守卫**（都不是靠人读文档）：

1. **结构断言**（`tests/detail-html-contract.test.js`）：`renderer/app-detail-content.js`
   里**零** `markdownToHtml` / `mdBlock` / `mdInline` 调用（剥注释后按实现形状扫），
   且"把 `detail` 注入 `innerHTML`"那一跳必须在；注入一次违规源码 ⇒ 断言**必红**。
2. **冒烟真帧判据**（`scripts/smoke/47-detail-html-links.js`）：造一个 HTML `detail` 夹具渲染进真窗口
   ⇒ ① 真帧里那个 `<h3>` 位置命中它自己且有墨；② **画出来的文字里不含字面标签**
   （`<h3` / `</h3` / `<b>` 这类串一个都不许出现在正文可见文本里）。

**两条路径怎么选**（详情渲染的**后续批**，不在本条；设计稿见
`.review/20261014-节点详情Markdown渲染/设计.md` §①）：有 `items[]` ⇒ `renderDetail(items)`（真源）；
`detailMode:'rich'` ⇒ HTML；其余按**渲染期探测**（只看白名单内的标签，不是"含 `<` 就算 HTML"）
显式二选一 —— **显式选择**，不许猜 ✗。

#### 2.4.3 注入面：**白名单消毒**（详情渲染批起；HTML 优先契约**不变**，前面加了一道消毒）

`dc.innerHTML = detail` 这一跳**仍然是正文的唯一渲染点**；详情渲染批在它前面加了一层的**唯一**消毒：

- **表**（唯一一份）：`src/html-whitelist.js` —— 三个消费者共用：`renderer/sanitize.js`（消毒）、
  `scripts/detail-census.js`（语料读数）、`src/convert.js` 的行内链接/图片（URL scheme 那一档）。
- **档位**（用户 2026-10-16 拍板的 A 档）：允许 `details/summary`、`table`、`img`、`a` 与常用排版标签；
  **禁** `style` / `on*` / `script` / `iframe` / `svg` / `form` / `meta` / `base` / `object` / `embed` / `template`。
- **默认档逐字节不变**：消毒**只在真的动了字节**时才换掉注入串（`changed === false` ⇒ 注入原始 `detail`）
  ⇒ "无链接、无图源、无锚点"的节点渲染结果与加消毒之前**逐字节相同**（判据在 `scripts/smoke/52-详情渲染.js`）。
- **两个 CSP 真空档**（消毒必须自己顶住，见 `renderer/index.html` 的 CSP 与 `renderer/sanitize.js` 文件头）：
  ① `style-src 'self' 'unsafe-inline'` **放行** `<style>` 与 `style=` ⇒ 表里显式拒；
  ② 页面**没声明** `frame-src` ⇒ 按回落链 `frame-src → child-src → default-src` 吃 `default-src … data:`
  ⇒ `iframe src="data:text/html,…"` 这类**框架类**元素显式拒。另有 CSP 管不到的两处：`<meta http-equiv=refresh>`
  与 `<base href>` ⇒ 也在表里。
- **图片的 URL 档**（用户 2026-10-16 裁决）：`https:` / `file:` / `data:` / 工程内相对路径**放行**；
  明文 `http:` 拦下并给**可见占位**（现代引擎多把它当混合内容拦掉，默认就是坏图不如说清楚）。
  ⚠️ 这条**推翻了设计稿 §⑫-5.2(b)** 当初"收敛到 file:/data:"的处置 —— 理由：那条据以成立的
  "离线优先 / 内容不出本机"**从来不是本工程的规矩**（`docs/` 零命中；`src/**` 里零 http 请求），
  而 `renderer/index.html:5` 的 CSP `img-src` **本来就不放行 `https:`**（技术限制，不是策略选择）。
  本次只放宽 `img-src` 这一档：`script-src` / `style-src` / `default-src` / `frame-src` **一律不动**。

#### 2.4.2 正文里链接的**两条约定**（2026-10-14 定）

用户在正文里能看到两类可点链接，**长得必须不一样**（否则"点一下会去哪"没有约定可言）：

| 类别 | 样子 | 谁定 | 落点 |
|---|---|---|---|
| **可打开一篇笔记的链接** | **琥珀色、无下划线**（悬停才给下划线） | 本工程约定 | 类 `.fd-notelink`；色值**单源**在 `renderer/style.css` 的 `--note-link-ink` |
| **普通链接**（URL / 资料） | **浏览器默认**：UA 蓝 + **常驻**下划线 | **浏览器**（本工程不给裸 `a` 定样式 ⇒ 保持默认） | `renderer/style.css` 里没有 `a` / `a:` 选择器（有断言守着） |

**正文里"点一下会发生什么"（详情渲染批三类，判据都在 `scripts/smoke/52-详情渲染.js`）**

| 正文里写成 | 点开发生什么 | 判据与出口 |
|---|---|---|
| 工程内**相对路径**（如 `assets/x.txt`） | 用系统默认程序打开 | 判据 = `src/path-chain.js` 的 **`kind:'inline'`**（详情渲染批的正文路径档）；出口 = 既有 IPC `app:open-file`（**不新造通道**） |
| 本机**绝对路径**（如 `E:\x\y.txt`） | 同上 | 同一判据模块的 `kind:'localPath'`（**只校验形状**：它天然在项目外） |
| **站内链接** `aimm://<项目>/<节点id>[#<条目id>]` | 同项目 ⇒ 选中 + 展开祖先链 + **把目标带进视野**（不切项目）；跨项目 ⇒ 切项目；带 `#条目` ⇒ 额外高亮那一条；**并且同一下点击再开一次节点浮层**（B+C 步3：浮层收到的就是这次点击的目标；浮层只开容器/遮罩/焦点，**内容归步2 的沙箱块**） | 唯一实现 `MM.followNodeRef`（`renderer/app-actions.js`）+ `MM.fdSelectItem`；浮层 `MM.overlayView.open({nodeId,kind:'ref'})`（`renderer/overlay-view.js`，**一个应用只一个根**：连开是换内容不是叠层）；接线判据 `tests/aimm-overlay.test.js` + 真帧 `scripts/smoke/52-详情渲染.js` |
| **站内链接失效**（目标节点/项目读不到） | 链接**点击前就**带 `.is-dangling`（灰）+ `title` 给原因（"目标节点不在当前树里 / 目标项目读不到 / 节点不存在"）；点它 ⇒ 状态栏点名该原因，**不开浮层**（不拿空框假装打开） | 坏引用态 `renderer/app-md.js#markRefStates`；点击分支同一处 `MM.mdFollowAim`（判据 `tests/aimm-overlay.test.js` 的"失效目标"两条） |
| **站内链接（笔记形态）** `aimm://note/<assocId>` | 打开那篇**关联笔记**（与正文里 `assoc.anchors[]` 命中走同一个浮窗，不新开窗口） | 解析与白名单同 `src/html-whitelist.js`（`aimm://` 的**唯一**解析处）；渲染层入口 `renderer/app-md.js` 的 `aimm://note/` 分支 |
| **笔记锚点**（`assoc.anchors[]` 声明的关键词） | 用**同一个浮窗**打开那篇笔记（`createFdBox()`，不是新窗口） | 锚点声明在**笔记侧**；正文 `detail` **逐字节不动**（匹配的是渲染后的 DOM 文本节点，跳过 `code`/`pre`/`a` 与属性值） |
| `http(s)` 链接 | **交系统默认浏览器打开**（`shell.openExternal`；主窗口 URL 不变，应用不会变成浏览器） | 判据 = `src/path-chain.js` 的 **`kind:'externalUrl'`**（`new URL()` 解析 → 协议白名单只放 `http:`/`https:` → 拒带凭据；其余 scheme 与畸形串 reject）；出口 = **同一条** IPC `app:open-file`（`opts.kind` 分流，**不新造通道**） |
| 其他 scheme（`mailto:` 等） | **不导航**：同一判据判成 reject ⇒ 拦下并在状态栏点名 URL 与该档的 `reason` | 绝不静默跳走（也绝不把渲染进程导航成浏览器）；`reason` 文案单源 = `src/path-chain.js` 的 `REASONS` |
| 被拦下的地址（`javascript:` / `data:` 链接 / `..` 逃逸 / 明文 http 图） | 链接变灰+删除线（`title` 给原因）；图片变**可见占位** | 判据同 `src/html-whitelist.js` 的 URL 档与 `src/path-chain.js` |

> ⚠️ **落盘仍是 `links[]`**：`aimm://` 只是**渲染层的文本 → 引用**的一种写法，
> **不是第二套引用存储**（悬浮链接、`links[]`、`assoc` 仍是唯一事实源）。

- 约定色的选择依据（对比度 / 与已占用的橙簇的色相差）见
  `.review/20261014-节点详情Markdown渲染/设计.md` §⑪-4；**本工程没有深色主题 ⇒ 只做一态**，
  不发明深色值。
- **点击站内链接**（同项目 / 跨项目）只有一个实现：`MM.followNodeRef(project, id)`
  （`renderer/app-actions.js`）—— **同项目** ⇒ 选中 + 展开祖先链 + **滚到目标节点**（已在视口内则不动视野），
  **不切项目**；**跨项目** ⇒ 既有 `switchProject`。历史事故与理由见
  `.review/20261014-节点详情Markdown渲染/设计.md` §⓪-0.4（`comnet` 同项目链接曾**全是死链**；
  当时那个"47 条"是个**错数** —— 现算 `node scripts/detail-census.js comnet` 的 `linksSameProject`，
  2026-10-16 实测是 **119 条且全部同项目**（`linksCrossProject` = 0）。

> **前导正文（第一个标题**之前**的正文）落在哪** —— 三条导入路（`import-project` / `import-md` /
> `import-dir`）都**不丢**它，落点由"目标节点有没有 `items`"决定：没有 `items` ⇒ **前置进 `detail`**
> （`前导 + '\n' + 原 detail`）；有 `items` ⇒ 作为**首条条目**插进 `items[0]`，`detail` 随之按
> `renderDetail(items)` 重建（`items` 是真源、`detail` 是派生缓存，见
> `docs/ITEM-MODEL.md` §2 的三档表）。**规则与三条落地纪律的全文只有一处**：
> `docs/ITEM-MODEL.md` §2.1（给将来新增加导入入口的流照抄，别在导入命令里另写一套）。

### 2.5 links 项

```json
{ "project": "other-project", "id": "some-node", "caption": "说明（可选）" }
```

- `project`：目标项目目录名（`projects/<project>/`）。
- `id`：目标节点 id。
- 校验（悬挂链接检测）：validate 会检查 `(project, id)` 是否真实存在；
  目标项目文件不存在或目标节点不存在 → 报错。
- 注意：`links` 是**跨项目**引用；**同项目内**节点的引用关系由 `relations.js` 按
  `links` 反查得到（`backlinks` / `related`），不需要额外字段。
- **`caption` 的「前置」约定（`LP` 学习链路的唯一方向来源之一，2026-10-20 立）**：
  `caption` **以 `前置：` / `前置:` / `prereq:` 开头** ⇒ 这条边是一条**有向的前置声明**
  （"目标节点应当在当前节点**之前**学"）。`learn-path` 只认这个**前缀**（不认正文里出现
  "前置"两个字 —— 否则"这里的前置知识见第 2 章"会被误当成边）。
  - **为什么需要它**：`LP` 的"顺序"只有两种**权威**来源 —— ① 书的 `children` 顺序（章序），
    ② **人显式标注的前置**。其它信号（术语共现、`links` 的"互为补充"）都是**无向**的，
    硬当方向就是编造顺序。这条约定就是 ② 的入口，**不新增字段、不升 `formatVersion`**。
  - **当前真数据 0 条**（2026-10-20 实测：7 本书之间的 12 条边 caption 全是"互为补充/对照"）。
    没有它 `learn-path` 照样能跑（那些边按"无向相关"消费），只是**书与书之间没有权威方向**。
  - ⚠️ 写成前置就必须**真的**是前置：两条互相标「前置：」的边会让图**成环**，而
    `learn-path` 遇到环是**响亮拒绝并逐条点名环上的边**（不是丢掉一条凑合排完）。
- **`caption` 的「出自」约定（`SC` 经验来源链的唯一方向来源，2026-10-20 立）**：
  `caption` **以 `出自：` 开头** ⇒ 这条边是一条**有向的出处声明**（「目标 = 本节点的出处/依据」，
  类型的定义只有一处：`docs/TAGS.md` §11）。**只认这个前缀**（不认正文里出现"出处"两个字）——
  与上面「前置」用**同一条**判据（`indexOf(prefix) === 0`）。
  - **方向（唯一答案，与「前置」那句同构）**：`出自：` 写在**下游（后来）**的节点上，它的
    `links[]` 目标才是**上游（来源）**。写作 `A --出自:--> B` 读作「A 出自 B」⇒ 从 A 沿箭头走是
    **溯源**（越来越原始），沿入边走是**反查**（谁把我当出处）。
  - **谁消费它**：`source-chain <项目> <节点id> [--json] [--depth N] [--reverse]`（判据唯一实现 =
    `src/source-chain.js`）。`backlinks` / `related` **不做类型区分**（它们把 `caption` 原样透传）
    ⇒ "这条边是出处还是对照"只有 `source-chain` 答得出来，这是它存在的唯一理由。
  - ⚠️ **成环**：A、B 各写一条就是 `A→B` 与 `B→A` 两条边（`links` 是逐条声明的有向边），三跳同理。
    `source-chain` **遇环响亮拒绝并逐条点名环上的边**（每条都给 caption 与完整路径），
    **一条边都不丢、也不替你挑一条断掉** —— 出路是把其中一条改成不带类型前缀的自由文本。
  - ⚠️ **它判不了"这条内容真的来自那本书"**：机器只能读到"作者声明了这条边"，声明与事实是否一致是
    **内容真伪**，判不了（`src/source-chain.js` 文件头把这条写在能力边界里，别在别处承诺能校验）。
    真正能机核的是**条目级出处**（`items[].src` 指向的文件/行/引文还在不在，见 `docs/ITEM-MODEL.md`）。
  - ⚠️ `出自:`（半角冒号）、`出自 ：` 这类写法**不算**出处边（§11 规则 1 的前缀判据），但
    `source-chain` 会把它们列进 `nearMiss` —— 这类写法会让一条出处声明**静默失效**。
  - **当前真数据**（2026-10-20 实测）：`出自：` **1 条**；另有 **560 条** `来源：`（由 `learn-path`
    生成的显示说明，**不在** §11 的 5 种里）⇒ `source-chain` **有意不认它**（认了等于在代码里给词表
    加第 6 种写法，而词表是文档），只把它如实报进 `otherPrefixes`。

### 2.6 assoc 项（「关联笔记」= N 元关联实体）

```json
{
  "id": "a-lz3k7q",
  "title": "三次握手与可靠传输的关系",
  "members": [
    { "project": "comnet", "id": "tcp-handshake" },
    { "project": "comnet", "id": "tcp-reliable" }
  ],
  "note": "<p><strong>先建连</strong>，再在其上做可靠传输。</p>"
}
```

| 字段 | 必填 | 类型 | 规则 |
|------|------|------|------|
| id | ✓ | string | 与节点 id 同一套规范（`^[a-z0-9][a-z0-9-]*$`），**在 `assoc` 集合内唯一**。生成器用 `a-` 前缀（`a-` + 时间戳 base36 + 随机后缀），便于与节点 id 区分 |
| title | - | string | 这篇关联的标题。缺省时界面/CLI 用成员主题拼接出「有效标题」（`A ↔ B`）——那只是**视图派生值**，不落盘 |
| members | ✓ | array | 成员列表：**至少 2 个**且**不可重复**（同一 `project` + `id` 出现两次即报错）。每项含 `project`（项目目录名）+ `id`（节点 id），两者都必填。<br>⚠️ 与 `anchors` 的关系是「**二选一必填**」：`members ≥ 2` **或** `anchors ≥ 1`（见下） |
| anchors | - | array | **锚点**（详情渲染批，用户 2026-10-16 拍板）：这篇笔记**从哪儿点得进来**。每项 = `{project?, id?}` + **恰好一种**锚点：`{tag:'工具'}`（标签锚点，不要求 project/id）/ `{project,id,text:'三次握手'}`（片段锚点）/ `{project,id,item:'摘要-2'}`（条目锚点）。**恰好一种**、`text` 非空、`tag` 非空、不接受未知键 |
| note | - | string | 关联正文。**HTML**，与节点 `detail` 同约定（见 §2.5）；Markdown 只出现在命令行边界（`assoc-add`/`assoc-edit` 的 `--note-md`，命令内转 HTML 后存储） |
| kind | - | string | **种类**（卡 `tmwbqqsob`，2026-11-11）：只有 `note` / `canvas` 两个值。**缺省 = 普通笔记**（不写这个键 ⇒ 旧数据一个字节都不变）。`canvas` = **画布版关联笔记**：它在**同一个关联笔记列表**里出现（老板口径"一样是类似于关联笔记的 UI 去打开"），但换色，且点开进的是**小窗画布**（`tmwbqqng5` 的独立画布项目），不是普通笔记页 |
| canvas | - | object | **只有 `kind:'canvas'` 时才有**，且此时**必填**（有 `canvas` 却没 `kind` 也判红）。三个键：`project`（必填，指向那个独立画布项目 = `projects/<名>` 的目录名）/ `sources`（来源清单，见下）/ `at`（ISO 时间，说明这是**哪一刻算出来的快照**）。未知键判红 |
| canvas.sources[] | - | array | 来源清单的每一条：`{type:'node', project, id, label?}` 或 `{type:'file', path, label?}`。**创建时从那个画布项目算一次快照**（节点 `links[]` / `files[]` / `localPath` 三类），因为渲染层读不到别的项目的盘；快照会过期，所以带 `at`。点节点行 ⇒ `followNodeRef` 跳节点，点文件行 ⇒ `openByChain` 开文件。未知键 / 未知 `type` 判红 |

> ⚠️ **命名冲突（同名不同物，别混）**：`assoc[].anchors` 是**笔记锚点**；
> `src/schema.js` 里还有一个 `anchors`（`{decl, ret}`）= **源码扫描的位置锚点**（`cloneNode` 字段表分析的返回值）。
> 两者靠各自定义点的一行交叉注释区分，不是同一件事。
> **终裁（2026-10-18 · 收尾批）：留名 + 交叉注释，不改名。** 理由：两者**分属不同层**
> （契约里的持久化字段 vs 源码扫描函数的**内部返回值**，后者从不落盘、也不出 `src/schema.js`），
> 同名带来的成本只是"读到时多一次确认"，而全仓改名要连带 `src/schema.js`、其调用方、契约与测试，
> 属 R5 的一轮连带改动。改名的收益是"少一个同名"，成本是**一次跨层连带 + 一次数据/契约的措辞迁移** ⇒
> 不值。**判据（万一将来要重开这个话题）**：只有当两者**同时**出现在同一个函数的入参/出参上、
> 或其中一方要进 `projects/**` 落盘时，才按"必须区分"处理。

**`members` 与 `anchors` 的分工（一句话，别互相派生）**

`members` = **这篇笔记讲的是哪几件事**（≥2，两两相关）；`anchors` = **从哪儿点得进来**（≥1，单向指针）。
两者**不是同一件事**，因此**不互相派生**；合法性判据是「`members ≥ 2` **或** `anchors ≥ 1`」
（用户原话要的"**只和**一个节点详情里的一段话甚至一个关键词关联"在旧判据下**写不出来**）。
这是**单调放松**（"或"）⇒ 既有数据的 `assoc` 全部仍合法，**零迁移**。

> ⭐ **锚点不是边**（设计决定，两处**不改代码**）：`src/item-index.js` 的图距离与
> `src/related-model.js` 的关系栏**都只吃 `members`**，`anchors` **不参与**。
> 理由：`links` 与 `members` 是**两两相关**的语义，锚点是**单向**的；
> 让锚点进图距离会让"锚得越多、两个节点看起来越近"，把检索与结构两种距离混成一个数。

**锚点失效怎么判、怎么修（三段，一段都不许静默）**

| 失效情形 | 判据（唯一实现） | 谁报 | 修法 |
|---|---|---|---|
| 节点被删 / 条目被删 / 项目读不出来 | `relations.refState`（**既有**，锚点复用同一份） | G2 既有档 | `remove --clean-assoc` / `assoc-prune`（既有） |
| **标签被去掉**（没有节点再带它） | `relations.anchorState` → `no-tag`（**新词**；集合成员查询，强判据） | `validate --anchors` · `assoc-prune [--dry-run]` · 界面坏引用态 | 给节点加回标签，或 `assoc-edit --anchor` / `--clear-anchors` |
| **正文被改写**（关键词已不在） | `relations.anchorState` → `bad-anchor`（**新词**；正文纯文本匹配，弱判据） | 同上 | 改锚点文本或去掉锚点；**`assoc-prune` 只报不剪**（见下） |

> ⚠️ **默认 `validate` 不判锚点**（这是实现批实测逼出来的口径，别改回去）：`validate` 同时是**写盘闸门**，
> 而 `bad-anchor` / `no-tag` 是**弱判据** —— 若默认算错，"改写正文里那句话"或"去掉一个标签"这两件正常事
> 会让整个项目**变成只读**（实测形态：`edit <项目> <节点> --detail …` 直接被闸门拒）。
> ⇒ 默认档只判硬悬挂；`validate --anchors` 显式判锚点（点名 + 给修法）。
>
> **`assoc-prune` 对锚点只报不剪**：它的既有语义是"剪掉**确认不存在**的成员"（目标没了）；
> 而"关键词匹配不到"通常是**正文被改写**（目标还在、只是那段话变了），剪掉可能让一篇笔记**再无锚点**
> ⇒ 两档不同，不许顺手剪。`--dry-run` 与真跑报的是同一份锚点报告。

**CLI 里的锚点语法**（`assoc-add` / `assoc-edit` 的 `--anchor`，**可重复给多条**）：

```
--anchor "#tag:工具"                        # 标签锚点（不写项目 ⇒ 在当前项目里判）
--anchor "comnet/tcp-handshake#text:三次握手" # 片段/关键词锚点
--anchor "comnet/tcp-handshake#item:摘要-2"   # 条目锚点（与 members[].item 等价）
```

⚠️ 锚点在**写入时就要成立**（目标节点在、关键词当下能匹配、标签当下有人带）——
这两档正是 G2 会判红的那两档，允许写进去只会得到"命令说成功、随后 validate 判红"的**假成功**。

**与 `links` 的分工（这是本集合存在的唯一理由）**

`links` 是**逐条声明的有向边**：图结构上它完全能表达三角关系与两两互指，
所以"图论上能不能表达"不是问题所在。`links` 表达不了的是
**「把若干节点的关联当成一个对象」** —— 而"介绍二者/多者之间关联知识"的笔记
需要的恰恰是这个对象：

| 挂在某条 `links` 边上 | 独立实体 `assoc` |
|----------------------|-----------------|
| 标题只能写成边的两端，**第三个成员在标题里消失** | 标题属于整篇关联，N 个成员平等 |
| 边上只有 `caption` 一个**受支持**的说明字段：N 个成员、正文、独立生命周期都放不下。<br>（2026-10-12 之前，重复 `link` 还会**静默抹掉**边上的 `caption`/`note` —— 那是**数据丢失**，已修，见 `CHANGELOG.md` `[Unreleased]` 的 K8 条；修完仍然只解决"别弄坏"，没解决"表达不了"） | 关联有独立 id 与独立生命周期，改 `links` 不影响它 |
| `unlink` 会让笔记**陪葬** | 成员由 `--members` 单独维护，与 `unlink` 无关 |

> 三条都是**实测结论**，不是推测；回归断言见 `scripts/cli-integration.js` 的
> 「关联笔记」段与 `scripts/smoke/10-assoc.js`。

**N 元的实际含义**：成员可跨项目（`项目/节点id`，如 `comnet/dns`），
且从**任一成员**都能查到同一篇关联（`assoc-list --node <id>`），
界面里也从任一成员的「相关知识点」区进入同一个二级页面。

**校验**（`src/schema.js` + `src/assoc.js`，`validate` / `validate-all` 都会报）：

1. **结构**：`assoc` 必须是数组；每项 id 非空且合规范、`title`/`note` 是字符串、
   `members` 是数组且 ≥2 个、成员每项有 `project`+`id`、同一集合内 id 不重复、
   同一关联内成员不重复（结构问题由 `assoc.validateAll` 报）。
2. **悬挂关联成员**：成员指向的节点必须**真实存在**，检测与**悬挂链接同一处逻辑**。
   判定真值分两种：**本项目**成员以**即将落盘的那份 data** 为准（不是磁盘 —— 读盘会把
   "刚删掉的节点"算成还在，闸门因此慢一步漏判）；**跨项目**成员只能读盘（磁盘是唯一真值）。
   目标项目不存在 / 目标节点不存在 / 项目文件不可读，三种都报错。
   `assoc-add` / `assoc-edit --members` 在写入前也会逐个检查成员存在，**不让你造出悬挂关联**。
3. **删节点会留下悬挂成员吗**：会 —— 所以 **CLI** 的 `remove <项目> <id>` 在发现被删（子）树
   被关联引用时**拒绝执行**并给出两条路（因为一旦写下去，该项目**所有**写命令都会被闸门挡住）：
   `remove <项目> <id> --clean-assoc`（删节点并同步剪掉这些关联里的该成员，
   剪完不足 2 个成员的关联整篇删除）或 `assoc-prune <项目> --nodes <id>`（先摘引用再单独删节点）。
   **界面**的删除走同一条规约：先弹确认列出影响面，再经 IPC `app:pre-delete-cleanup` 让 **CLI 在磁盘上**
   用 `links-prune` + `assoc-prune` 剪干净，**成功后才删节点**（清理失败就不删）。
   清理完渲染层还把**内存树**里指向被删节点的链接一并摘掉，否则 `save()` 会把悬挂链接写回磁盘（实测）。
4. **链接也会悬空（同项目，或别的项目删了节点）**：`remove` 同样会对同项目入边链接拒绝执行，
   需 `--clean-links`；而"**别的项目**把目标节点删掉"这种情况本项目无从预防，只能事后修 ——
   用 **`links-prune <项目> [--nodes a,b] [--dry-run]`**（默认只删**确认不存在**的目标，
   目标项目读不出来时只警告、不猜）。没有它，被判红的本项目**无法自救**（界面上没有删链接的入口）。
   更一般地，**`assoc-prune <项目> [--nodes a,b] [--dry-run]`** 可清理已存在的悬挂成员：
   默认只剪**确认不存在**的成员，项目读不出来（损坏/权限）的成员单独列出警告而**不当作悬空**；
   全清空时 `assoc` 键一并去掉（与 `assoc-remove` 同一约定）。

**归属（重要）**：`assoc` 的**批量作者仍是 AI/CLI**（跨项目、脚本化、成批生成都走 CLI），
但界面**已有创建入口**：关联视图顶部的「关联信息」编辑条 →「📝 新建关联笔记」
（成员用小标签列出、中心节点预置、≥2 个成员）—— 写操作仍是 CLI `assoc-add`，
渲染层不直接改盘、也不自己拼 HTML。
**二级页面**本身仍然**只能从节点详情的「相关知识点」区进入**（它不是节点、不在树里、命令面板也搜不到），
页内可**编辑标题与正文**，走的是 CLI `assoc-edit`。
因为**节点树由渲染层拥有、而 assoc 由 CLI 拥有**，保存链路上有两道保护：

- 渲染层 `serializeTree` 会把内存里的 `state.assoc` **原样带出**（漏掉即"保存就抹掉"）；
- 主进程 `project:save` 若发现渲染层没带 `assoc`，会**从磁盘现有文件取回**，不用空值覆盖
  —— 防止 AI 刚写的笔记被一次界面保存清掉。

**向后兼容**：`assoc` 是 `formatVersion` 2 内**只增不改**的顶层可选集合 ——
缺失即"没有关联"（合法）；旧文件**不需要迁移**，`formatVersion` 仍为 2。
全部删空时 `assoc-remove` 会把 `assoc` 键**整个去掉**（不留空数组噪音，与旧格式完全一致）。
`export-json` / `import-json`（aimap v1）同样携带 `assoc`（仅非空时写入，旧包形状不变），
故"无损备份/迁移"路径不会丢关联笔记。

### 2.7 qa 项（「AI 问答记录」）

```json
{ "q": "三次握手为什么是三次？", "a": "因为要同步双方的初始序号…", "at": "2026-10-10T12:00:00.000Z", "model": "deepseek-v4" }
```

| 字段 | 必填 | 类型 | 规则 |
|------|------|------|------|
| q | ✓（可为空串） | string | 提问原文。**允许空串** —— "解释这个节点"本来就没有提问文本，用真值判定会把这种合法问答误杀 |
| a | ✓ | string | 回答原文，**必须非空**（一条没有回答的记录毫无意义，而且它会让"AI 产出是不是落进去了"永远为真 —— 本工程最忌的假绿） |
| at | ✓ | string | ISO 时间（非空字符串），由**调用方**给 ⇒ 界面上显示的时间就是落盘时间（同一件事不要两个时间） |
| model | - | string | 产出这条回答的模型名。**取不到就不写** —— 编一个模型名比没有更坏（后人会以为那是真的） |

- **它回答什么**：「这个节点的这一段结论是哪一次 AI 交流得来的」。卖点 5 点名的字段。
- **是可选字段，不升 `formatVersion`**：缺失即"从没被 AI 问过"（合法），旧文件**不需要迁移**。
- **写入走 `ask-apply`**（见 `docs/CLI.md`）：一次调用里**同时**追加 `qa` 记录与 `detail` 末尾那一段
  （带 `🤖 AI 问答` 来源标记与时间）。**追加，不覆盖** —— 问答是流水，第二次写入抹掉第一次
  就是把 AI 产出变成"只有最后一次"。完全相同的条目（q/a/at 三项一致）视为重复 ⇒ 幂等不追加。
- **读得到**：`get --json`（总是带出，不受 `--detail` 影响）与 MCP 的 `get_node` 都能读到它；
  `read` 视图在 **brief 档也带**（它是"这段结论是哪次交流得来的"，属导航信息；真嫌大就上 `skeleton`）。
- 文本形状（`detail` 里那段 HTML 长什么样、子节点标题怎么从回答派生）只有一处实现：`src/qa.js`。

**向后兼容**：`qa` 与 `tags`/`links`/`localPath` 同一档 —— 只增不改的**节点级可选数组**，
`formatVersion` 仍为 2；`validate` 只校验**形状**（上面的四条），不校验内容。

### 2.8 origin 项（「来源指纹」）

```json
{ "kind": "import", "src": "docs/notes/ch1.md", "sha256": "e39b8976…（64 位十六进制）", "at": "2026-10-10T04:07:00.727Z", "tool": "import-project" }
```

| 字段 | 必填 | 类型 | 规则 |
|------|------|------|------|
| kind | ✓ | string | 来源类型。当前**只有** `"import"`（将来加别的来源时才扩展；写死具体值而不是"任意字符串"，是为了让消费者能穷举） |
| src | ✓ | string | 来源引用：**相对工程根**的 POSIX 路径（如 `docs/notes/ch1.md`）；跨盘时退回绝对路径；将来支持 URL 时就是 URL。**仅供追溯**，不参与任何路径安全判定 |
| sha256 | ✓ | string | **64 位小写十六进制** = 规范化后**提纲文本**的 sha256（见下"指纹算的是什么"） |
| at | ✓ | string | ISO 时间（非空）。由调用方给 ⇒ 就是这次导入发生的时刻 |
| tool | - | string | 哪条命令写的（`import-project` / `import-md` / `import-dir`）。取不到就不写 —— 编一个比没有更坏 |

- **它回答什么**：「这棵树（或这棵子树）是从哪一份文档、哪一次导入来的」——也就是
  **"这份文件我导过没有"**。
- **为什么必须有它**：节点 id 由 `Date.now()` + 随机数生成（`src/markdown.js` 的 `idGen`）
  ⇒ **同一份文档导入两次会得到两棵不相交的树**：内容一模一样，但每个节点的 id 都是新的。
  于是事后无法凭内容判断"这份导过了没有"，任何批量/整库导入都做不到**幂等**（再跑一遍只会又长一棵树）。
  `src` + `sha256` 是唯一能认出它的判据。
- **写在哪**：挂在**一次导入产生的那几棵子树的根**上，不是每个节点都抄一遍
  ⇒ 条数 ≈ 导入次数（不是节点数），文件不会膨胀：
  · `import-project`：挂在新项目的**根节点**（一次导入只留一个痕）；
  · `import-md`：挂在这次追加进去的**每个顶层子树根**（`#` 级标题那几棵）；
  · **`import-dir`（整库导入，批 5）：两档各留一条痕** —— 项目**根节点**写一份**目录清单指纹**
    （`src` = 源目录、`sha256` = 清单哈希 = 按相对路径排序的 `相对路径 sha256` 每行一条再取哈希），
    用来回答"**这个目录**导过没有"；**每个文件节点**再写一份自己的 `{src, sha256}`，
    用来回答"**这个文件**导过没有"（同一个文件被 `import-md`/`import-project` 导到别处也认得出）。
    清单用的是**相对源目录**的路径（不是 `origin.src` 那种含绝对位置的引用）：指纹要回答的是
    "这份目录内容变没变"，位置由 `src` 自己承担 ✓。两档的形状完全一样（同一套校验），
    且都只准经 `src/doc-import.js` 的 `makeOrigin` / `makeDirOrigin` 生成。
- **指纹算的是什么**：**规范化后的提纲文本**（CRLF/CR → LF、剥 BOM）的 sha256 ——
  不是原始文件字节。所以同一份内容存成 CRLF、或带 BOM，指纹**一样**（重导不会被误判成新内容 ✓），
  而**改一个字节就变** ✓。规范化与指纹只有一处实现：`src/doc-import.js` 的
  `normalizeOutline` / `outlineSha256` / `makeOrigin`（写入方不许自己拼 origin）。
- ⚠️ **同一个规范化必须同时喂给"建树用的正文"**（本轮修的一个静默数据丢失，2026-10-10）：
  `normalizeOutline` 原先只被 `import-project` 那条路调（在 `docToOutline` 里），而 `import-md`
  拿的是 `fs.readFileSync` 的**原文** ⇒ 同一份 BOM 文件经两条路得到**两棵不同的树**：
  带 BOM 的 `# 第一本书\n正文一\n\n# 第二本书\n正文二` 经 `import-md` 导入后**只剩「第二本书」**
  （第一个标题被当成正文吞掉，因为 `markdown.js` 的 `detectMode` 要求首行是 `#`），
  而去掉 BOM 的同一内容两个标题都在 ✓。现在 `import-md` 先 `normalizeOutline` 再建树与算指纹
  ⇒ **正文与指纹共用同一份规范化**（这正是上面那句"只有一处实现"的全部含义）。
- **体量闸门**（`describeOversizeSource`，与导入格式无关的**入参约束**）：单文件超过上限常量
  `MAX_SOURCE_MB` 时**响亮拒绝**并给三条出路（拆文件 / 转成压缩格式 / 只取需要的部分），
  **不读进内存**（整份读进来会把进程拖垮 ⇒ 那正是"命令莫名退出、什么都没打印"的成因 ✗）。
  该常量只有一份（`src/doc-import.js`），三条导入路（`import-project` / `import-md` / `import-dir`）共用同一个判据；
  **具体数值看常量本身**（文档不抄 —— 抄一份就是第二份会漂移的副本 ✗）。
  **`.pdf` 不吃这道闸**（2026-10-43）：pdf 的正文**不在本进程解析**（起子进程收提纲，
  边界是提纲缓冲上限 + 子进程超时那一对常量），所以"源文件多大"不是本进程的内存旋钮。
  实测（v0.19.0）：一份 83 MB 的 PDF 转换 2.5 s、本进程峰值 59 MB；旧行为是**先整份读进 Buffer** 只为嗅探格式头，
  然后被当时那 64 MB 闸门拒掉 —— 两头都不对。
  **整库导入没有"合计体量"上限了**（2026-10-43 更正）：那条线（`describeDirOversize`）原先把**单文件**的
  闸门值套在**整个目录**上，理由是"整棵树先在内存里建好" —— 但占内存的是**节点对象与详情文本**，
  与"目录合计 MB"不是一回事，两者也不成比例（用户那份课程目录原记 7.85 GB / 可导入面 168 MB / 约 450 个节点）。
  ⇒ 现在超过**单批线**（`MAX_IMPORT_BATCH_MB`）只**按顶层子树分批**（每批一行进度，`--json` 的 `batching`），
  **不是拒绝**。真正还存在的唯一拒绝线是**文件数**（`MAX_IMPORT_FILES_DEFAULT`，`--max-files` 覆盖，
  `describeTooManyFiles`）—— 它量的是"人还能不能核对结果"，**不是**内存界。
  ⚠️ 如实说清楚一条**没被解决**的边界：文档型目录（md/txt）的正文会进 `detail` ⇒ 那部分内容**真的**要在内存里，
  所以峰值随"文档正文总量"增长（v0.19.0 实测：同 1682 个节点、正文 92 MB → 461 MB，峰值 294 MB → 717 MB）。
  视频目录不受这条影响（播放列表的正文**不进树**，只留入口节点）：用户那份课程目录原记源 168 MB、实测峰值 87 MB
  （同样是 v0.19.0 的读数）。
  读数在 `.review/20261043-视频目录导入/out-rss.json` 与 `out-real.json`。
- **幂等闸门（写命令的行为，不是格式约束）**：`import-project` / `import-md` 在写盘**之前**
  比 `src` + `sha256`（`import-project` 与 `import-dir` 扫**全部项目**，`import-md` 扫**本项目**）：
  命中就**拒绝**并非 0 退出，报文里**指名**上一次导到哪个项目的哪个节点，并给出 `--force` 出口。
  **两个都要相同才算同一份**：只比 `sha256` 会把"两份内容恰好相同的不同文件"误判成重复；
  只比 `src` 则文件被改过就判不出来（而那正是最该拦住的情形）。
  `import-dir` 的粒度取舍：**整个目录重复导 ⇒ 整体拒绝**（推荐的那档 —— "重复导入不可察觉的污染"
  在这里是整棵树，按文件粒度放行会让人自己判断每一条，反而更容易漏）；同时**任一文件**命中文件级
  指纹也拒绝并逐条点名。判据只有一处实现（`originMatches`；全库查表用同一口径的 `originKey`）。
- **读得到**：`get --json`（**总是带出**，不受 `--detail` 影响）、`read --json`（`--brief` 带、
  `--skeleton` 省 —— 与 `localPath`/`qa` 同一档）、MCP 的 `get_node`；
  `stats` 报 `originNodes`（多少节点带来源）与 `originSources`（涉及几份**不同**来源）——
  同一份来源被 `--force` 导两次时节点数涨、来源数不涨，**一眼看得出那是重复导的**。
  ⚠️ **这条只对 `--force` 成立**：**同内容、换路径**（改名 / 拷一份）**不会**命中闸门（`src` 不同），
  它的痕迹是**节点数与来源数一起涨** —— 报告面**分不出**它与「两份真·不同来源」。
  要改这个口径（按内容去重 / 加一条提示）之前，先读 §2.8 上面那条取舍的理由。

**向后兼容**：`origin` 是**可选对象字段**，`formatVersion` 仍为 2，旧文件**不需要迁移**
（没有它 = "不是从文件导进来的"，合法）。`validate` 只校验**形状**（上面的五项），
**不重算哈希** —— 重算要把源文档读回来，而它可能早已不在本机/已被改过，
那会把"数据问题"变成"环境问题"（同 `localPath` 不校验存在性的理由）。

### 2.9 Obsidian 库直进（W12）的**落点契约** —— 不新增字段，只规定"什么变什么"

> **为什么写在这里**：W12 只规定"要接成关联、落 caption 或**等价字段**"，**没写死落到哪个字段**。
> 这里把它钉成契约（否则下一个人会另发明一套），并说明**为什么不需要新字段**。
> 一句话：**它就是既有 `links[]` / `tags` / `files[]` 三种字段的组合**，一个 `formatVersion` 都不升。

`import-dir --vault`（目录里有 `.obsidian/` 时**自动**打开；`--no-vault` 显式关掉）把一个 vault 转成：

| 源里的东西 | 落到哪 | 具体形状 |
|---|---|---|
| 目录 / 子目录 / `.md` 文件 | **既有节点树**（与 `import-dir` **同一条链**，逐字节同一套规则） | 子目录 = 容器节点、文件 = 文件节点（标题取文件名去扩展名），文档自己的标题在它下面 |
| `[[页]]` / `[[页\|别名]]` / `[[页#标题]]` | **`links[]`**（第 2.5 节那个字段，**不新增关系类型**） | `{ project: <本次导入的项目名>, id: <目标节点 id>, caption: "…" }`。带 `#标题` 时 `id` 指向**那篇笔记里对应的标题节点**（不是文件节点）；`caption` 记下"源笔记标题 + **原样写法**"（别名与片段都在里面）⇒ 满足第 2.5 节"链接必须有 caption"的既有要求 |
| `![[图.png]]` / `![[附件.pdf]]`（有扩展名） | **`files[]`**（走既有**资源行**语法 ⇒ 由 `resolveImportRefs` 落地，命名/格式闸门与 `add-image` 同一处） | 落成项目内文件 ⇒ `{file:"attachments/<新名>", caption:"…"}`；落不成 ⇒ **摘下来 + 按正文保留 + 逐条点名**（与第 2.2/2.3 节"不留悬空引用"同一条规矩） |
| `![[另一篇笔记]]`（无扩展名） | **`links[]`**（按链接处理）+ 报告里标 `embed-note` | 本批**不做** transclusion（正文不合并）—— **原文一字不动**，只在报告里逐条列出 |
| frontmatter `tags:` / `tag:` | **`node.tags`**（第 2.1 节那个字段，与 `--tags` 同一套机制） | 落在**那篇笔记的文件节点**上；`#` 前缀剥掉（`#工具` 与 `tags: [工具]` 是同一件事）；去重但保序 |
| frontmatter `aliases:` / `alias:` | **不落盘**（只做**候选名**） | `[[别名]]` 能解析到那篇笔记；别名本身进导入报告的 `aliases` 列表（把它写进节点会造出第二份"标题"，而改名是另一件事） |
| frontmatter 其它键（`created` / `title` …） | **不落盘** | 只在报告的 `frontmatter[].other` 里列出键名（不猜语义、不塞进任何字段） |
| `[[目标不存在的页]]` / 同名多篇 / 目标不在本批范围 | **什么都不写**，进报告 `dangling[]` / `ambiguous[]` | ⚠️ **绝不写悬空链接**：写一条指向不存在节点的 `links` 会让该项目**所有写命令**被悬挂检测挡住（第 3 节第 8 条）⇒ 那才是真的"导入即坏库" |

**为什么不去 `assoc`**：`assoc`（第 2.6 节）是"把若干节点的关联当成**一个对象**"时才有必要
（有自己的标题/正文/N 元）。`[[…]]` 是**逐条声明的有向边**，正是 `links[]` 的形状；
两处都表达同一件事会立刻产生"哪一份才是真值"的问题。**同一批内的链接**因此也走 `links[]` ——
"同一次导入里的链接接成关联"说的是**目标节点都在这一批里**（所以能直接算出 `id`），不是换一种实体。

**同项目 `links` 合法吗**：合法。第 2.5 节那句"`links` 是跨项目引用"描述的是它的**常见用途**，
而校验判据（`schema.validateProject(data, projectsRoot, selfProject)`）对**同项目**的
`(project, id)` 用的是"**即将落盘的那份 data**"当唯一真值 —— 所以刚建出来的节点当轮就认得，
`validate` 通过（这一条有单测与集成断言各一处钉着：`tests/vault.test.js` 的"与既有契约相容"组）。

**幂等**：走既有 `origin`（第 2.8 节）。⚠️ 两条导入的**指纹来源不同**：
`--no-vault` 那一路算的是**原始正文**，`--vault` 那一路算的是**剥掉 frontmatter、消化掉 wiki 语法之后**的正文
（`src/doc-import.js` 的 `applyVault` 把转换后的正文交给同一处 `makeOrigin`）——
同一个目录用两种模式各导一次，会被当成**两份不同的来源**（这是**对的**：落盘内容确实不同）。

**错误与报告**：`import-dir --json` 的 `vault` 段是**读数**（`files` / `linkTotal` / `linked` /
`headingLinks` / `aliasLinks` / `embedLinks` / `danglingTotal` / `taggedFiles` / `tags` / `aliases` /
`links[]` / `dangling[]` / `ambiguous[]` / `embedNotes[]` / `resourceUnresolved[]` / `notes[]`），
**没开 vault 时该段为 `null`**（默认档的报告与从前逐字节相同）。

### 2.10 视频目录（HLS）的**落点契约** —— 同样不新增字段

> **为什么写在这里**：用户把一个下载下来的**视频课程目录**整库导入时，目录里有 `.m3u8`（播放器要打开的
> 那个"链接"）、`index/*.ts`（分片）、`extk0/*.key`（解密密钥）。前者的价值是"**能打开这个视频**"，
> 后两者只对播放器有意义 —— 全导进来既不能读、又占 7 GB 的扫描账单。这条契约钉住"什么落哪里"。

| 源里的东西 | 落到哪 | 具体形状 |
|---|---|---|
| `.m3u8` / `.m3u`（播放列表） | **一个节点 + `node.localPath`**（第 2.1 节那个字段） | 节点标题 = 播放列表名去扩展名；若它在下载器建的 `<名字>.m3u8/` 包里且包里只有这一份播放列表，则**折叠**成父节点下的一个节点、标题取包名去 `.m3u8`（避免树上出现 `学习中心(学习中心)` 两层）。`localPath` = 本机**绝对路径** —— 点开交给系统默认程序 ✅ **不内嵌二进制、不拷贝进项目**（这就是"通过链接指向文件即可"那条要求的落点） |
| 播放列表的**事实** | **`node.detail`**（HTML，由**同一处** `markdownToHtml` 转出） | 分片数（`#EXTINF` 条数）、合计时长（秒累加）、是否带 `EXT-X-KEY`（加密）、以及"分片/密钥没有导入"这一句。⚠️ **不把播放列表原文塞进 detail**（它是播放器脚本，不是内容） |
| `index/*.ts`、`extk0/*.key`、`*.m3u8.bak`、以及"包里只剩分片的子目录" | **不落盘**，跳过原因 = **`video-part`**（单独一类，与"扩展名不支持"分开计数） | 判据**两侧都成立**才算：① 名字像分片（`.ts`/`.m4s`/`.aac`/`.vtt`/`.key`/`*.m3u8.bak`）**且** ② 在 HLS 包里（同目录有 `.m3u8`，或祖先目录名以 `.m3u8`/`.m3u` 结尾）。⇒ 工程里真的 `src/foo.ts` 只满足 ①，按原规则记"扩展名不支持"，**绝不会被当成视频分片吞掉** |
| 目录 / 其它文件 | 与普通整库导入**完全相同**（2.1 节）：目录 → 容器节点、文档 → 文件节点 + 标题子树 | 目录节点与文档节点的 `localPath` 同样指向真实路径（见 2.1 节的 `localPath` 说明） |

**可导入扩展名**：默认集合含 `.m3u8`（`--ext` 可覆盖；`.m3u` 可用 `--ext` 显式放开）。
**幂等**：视频节点也带 `origin`（`src` = 播放列表绝对路径、`sha256` = 播放列表内容指纹）⇒ 同一份播放列表
不会被导两次；整库级仍由第 2.8 节的**目录清单指纹**兜住。
**读数**：`import-dir --json` 的 `video` 段分三个数 —— `entries`（按入口导入的播放列表数）、
`parts`（按"没有意义"跳过的分片/密钥/索引条数）、`nodes`（树里落成的视频节点数），
外加 `localPathSkipped`（路径超长没挂 `localPath` 的节点数）。

## 3. 校验规则（schema.js）

1. 顶层必须有 meta/format/data。
2. format 必须为 `node_tree`。
3. 每个节点：id 规范 + 全树唯一；topic 非空；children 是数组。
4. detail 必须是字符串。
5. tags 必须是数组，且每项为非空字符串。
6. images 每项 file + caption 非空。
7. files 每项 file + caption 非空。
8. links 每项 project + id 非空；目标 (project,id) 存在（悬挂链接检测）。
9. `assoc`（缺省合法）必须是数组；每项 id 规范且集合内唯一、members 是数组且 ≥2 个不重复成员、
   成员每项 project + id 非空；每个成员指向的节点存在（**悬挂关联成员检测**，与悬挂链接同处逻辑；
   修好悬挂成员用 `assoc-prune`）。见 §2.6。
10. meta.formatVersion 为 `2` **或** `3`（缺省视为合法；**无 v1 迁移分支**）。见 §4。
11. 整树无环（**迭代式检测**，不用递归，避免深树爆栈）。
12. **detail 内容不做 HTML/Markdown 校验**：任何字符串都合法（含义见 §2.5）。
13. `qa`（缺省合法）必须是数组；每项 `a` 为非空字符串、`at` 为非空字符串（ISO 时间），
    `q` 若存在必须是字符串（**允许空串**）、`model` 若存在必须是字符串。见 §2.7。
14. `origin`（缺省合法）必须是对象；`kind` 必须为 `"import"`、`src` 为非空字符串、
    `sha256` 为 64 位小写十六进制、`at` 为非空字符串，`tool` 若存在必须是字符串。
    **不校验 src 指向的文件是否存在**（同 §2.1 的 localPath：那是环境问题）。见 §2.8。
15. **条目层三档**（`items` / `detailMode` / `detail`，缺省合法）：判定表与每条报错文案的唯一权威是
    `docs/ITEM-MODEL.md` §2，实现是 `src/schema.js` 的 `validateNode`（条目化节点那一段）。三条要能背下来：
    ① 有 `items`（**含空数组**）⇒ 它是真源，`detail` 必须**逐字节**等于 `renderDetail(items)`，且**禁止**同时出现
    `detailMode` 或 `qa[]`（两处表达必漂移）；② 无 `items` 且有 `detailMode:'rich'` ⇒ 整节点是富文本，不得出现 `items`；
    ③ 两者都没有 ⇒ v2 节点，语义与从前完全一致。**这是本契约里唯一"派生值也必须一致"的字段对**。
16. `graph`（缺省合法）：**形状**按 §1.6 逐字段判（唯一实现 = `src/diagram/schema.js` 的 `validateGraph`），
    **引用存在性**单独判（`validateGraphRefs`：`containers[].children[]` / `edges[].from/to.node` / `pinned[]`
    指向不存在的节点 ⇒ 判红并点名）。两者都由 `src/schema.js` 在整树 id 集合算好之后调用 ——
    **渲染内核与校验闸门用的是同一个函数**，所以"渲染能画、校验说非法"这种分叉不可能出现。
17. **未知键分两档**（这条决定"能不能拿 `validate` 当字段被支持的证明"）：
    · **顶层 / 节点上的未知键 ⇒ 警告**（`warnings[]`，`ok` 不变）。它们**不会**被判红（老数据里可能有别人的历史键，
      判红会让昨天合法的项目今天不可写），但**没有任何写盘路径会保留它们**。
    · **`graph` 内部的未知键 ⇒ 错误**（新造的一层、盘上零存量，判红零成本；坏形态正是"写了个没人渲染的键"）。
    · 判据怎么读：`validate --json` 的输出是 `{ok, errors, warnings}`，**`ok:true` 不等于"字段被支持"** ——
      必须同时看 `warnings[]` 是否为空。
18. **有一档"契约里有、形状不校验"要如实知道**：`expanded` 与 `background` 都在字段表里，但 `validateNode`
    不校验它们的类型（`"expanded": "yes"` 能过闸门）。别把 `validate` 当成这两者的防线 —— 它们是"能容忍"
    的字段，不是"被守护"的字段。谁真的需要形状判据，先按 §7 走一次契约变更。

## 4. 版本演进

| 版本 | 说明 | 兼容性 |
|------|------|--------|
| 2 | v2 格式（本文件全部内容；`assoc` / `bindings` / `graph` 都是它的**可选**扩展，任一缺省都合法） | 现行；`validate` 接受 |
| 3 | **v3 = 条目层**：节点可带 `items`（真源）+ 派生缓存 `detail`，`qa[]` 在条目化节点上退役 | 现行；`validate` **同时接受 2 与 3** —— 否则迁移回退（恢复那份 `formatVersion: 2` 的备份）走不通。契约全文见 `docs/ITEM-MODEL.md` |

> **纠正（保留，因为它防的是同一类误读）**：旧版本文档称"v1→v2 时 detail 由 HTML 改为 Markdown 语义、
> 旧数据读取时懒转换"。**代码里从来没有这段迁移**：没有 v1 分支、没有 `htmlToMarkdown` 懒转换，
> 且 detail 至今仍是 HTML（见 §2.5）。`convert.js` 的 HTML⇄Markdown 只服务于 `import-md`/`export-md`
> 与附件预览。⚠️ 这段文字原先写的是"`src/schema.js` 只校验 `formatVersion === 2`"—— 那句**已过期**
> （v3 落地后它同时接受 2 与 3）；留着旧说法会让下一个人以为"3 是不合法的"。

**兼容承诺**：
- **只增不改**。新增可选字段不递增 `formatVersion`——旧解析器忽略未知字段即可正常工作。
- **破坏性变更**（改字段语义、删字段、改必填性）必须递增 `formatVersion`，并在
  `src/schema.js` 加迁移分支、同步本文档与 `CHANGELOG.md`。
- `meta.version`（应用版本）**不是**格式版本，解析方不应据此判断格式。
- 字段顺序无意义；解析方不得依赖 JSON 键序。

## 5. 文件与目录约定

```
projects/
└── <name>/
    ├── <name>.json      # 项目数据（唯一真源）
    ├── assets/          # 图片文件（节点 images[].file 指向这里）
    ├── attachments/     # 附件文件（节点 files[].file 指向这里）
    └── .ui-state.json   # 运行时协调信号（「界面有未保存编辑」），不是数据；可随时删
                         # 键：schemaVersion / project / dirty / uiPid / updatedAt
                         #     + seenVersion / baseVersion（v0.20 增：两个**盘上版本指纹**，
                         #       与写盘闸门同一值空间 —— 读方拿项目文件当前指纹与它们比字符串，
                         #       即可判「界面所见落后盘上多少」；缺值一律空串，老文件不编版本）
    └── .changes.jsonl   # 变更日志（谁/何时/改了哪些对象，多路同时编辑的事前避让依据），不是数据；
                         # 由唯一写盘出口顺带产生、有界（最近 N 条）、不进 export-json；可随时删
    └── .snapshots/      # 版本快照（rev-<n>.json），不是数据；由 GUI 侧写（main.js / app-actions.js），可随时删
                         # 每份 ~132 B：一次写入前的旧版快照，用于回看/比对；**不参与** export-json
    └── .bindings.json   # 绑定工作区文件夹（§1.5）的**扫描快照**，不是数据；可随时删
                         # 键：schemaVersion / binding / dir / lastSyncAt /
                         #     files{相对路径 → {mtimeMs,size,sha256,format,nodeId,topic}} /
                         #     unconverted[]（转不了的文件，逐条点名）/ 
                         #     pendingDeletions[]（待确认的删除提议：rel/nodeId/topic/at）
```

- 项目名 = 目录名 = JSON 文件名（三处一致）。
- 图片只存 `assets/`、附件只存 `attachments/`，一律用相对路径引用；**禁止绝对路径**。
- 目录按需创建：无图片则无 `assets/`，无附件则无 `attachments/`（空目录不入库）。
- **数据目录里只应有上面这几项**。它是**用户数据目录**，不是工作区：脚本、分析稿、一次性
  工具**不要**放进来（实测曾有一个 26 KB 的 `build.js` 躺在里面、无人知道来历，且**没有任何门禁管**
  —— G8 刻意跳过 `projects/`）。`npm run check:docs` 会**列出**契约未声明的项提醒确认（不判红）。
  需要长期保留的脚本请移入 `.review/`（工作产物区）。
- 写盘一律走**原子写**（`src/data-store.js` 的 `writeFileAtomic`：同目录临时文件 → `fsync`
  → `rename`），保证中断不产生半截文件；解析时剥离 UTF-8 BOM。
- **路径穿越不在 `file` 字段的校验范围内**：`src/schema.js` 只要求 `file` 是**非空字符串**，
  `../` 之类的相对路径**能通过 `validate`**（实测：把 `files[0].file` 写成 `../../evil.md`，
  `validate` 仍报"校验通过"）。真正的拦截点在 `import-json` 解包资源时 ——
  `src/bundle.js` 的 `isSafeRelPath` 要求资源路径解析后仍在目标项目目录内部。
  即：`validate` **不做**此校验，别把它当成路径穿越的防线。

## 6. 导出语义（export-md）

- heading 格式：`#` 根 → `##` 一层 → `###` 二层……
- list 格式：缩进 + `- `。
- `--with-detail`：节点 detail 转为 `> 引用块` 跟在标题行后。
- 导入（import-md）为反向：heading 层级 → 节点树；非标题行并入最近标题节点的 detail。

> **不含 `assoc`**：`export-md` 导出的是**节点树**，`assoc` 是项目级集合、不在树里，故不进入
> Markdown 导出。需要连关联笔记一起迁移/备份请用 **`export-json`**（aimap v1，见 §2.6）。

## 7. 契约字段覆盖怎么自查（"这张表会不会漏"的判据）

> 这一节回答**④ 我怎么判断契约还全**。加字段的**动作步骤**在 `docs/EXTENSIONS.md` §4；这里只说判据与已登记缺口。

**判据只有一条命令**：`node scripts/docs-registry-check.js`（G8 的第 ⑪ 条）。它按两级判：

1. **清单 → 代码**：`scripts/docs-registry-check.js` 的 `SCHEMA_FIELDS` 是"哪些字段必须被契约覆盖"的**人工清单**
   （第二列 = `src/schema.js` 是否真的校验它；第三列 = 它该在哪份文档的**表行**里）。清单里标了"校验"却在
   `src/schema.js` 找不到 ⇒ 红（清单过期）。
2. **代码 → 清单**：`src/schema.js` 里出现的每一个 `node.<标识符>` 都必须在清单里，否则红 ——
   没有这条反向判据，"新字段只要不写进清单就完全不被检查"。
3. **契约位置**：只在**表行第一列**里找（`docs/DATA-FORMAT.md` 的项目级表 / §2.1 字段表 /
   `docs/ITEM-MODEL.md` §7 的冻结表），**散文里提到不算**（否则删掉表行仍然绿）。

**已登记的三处未覆盖**（同型缺口，闭合要动 `scripts/**`，本批只登记）：

> ⚠️ 下表第一列**故意不写成裸字段名**（`expanded` 写作 `expanded`（节点级）这种形态）：契约覆盖判据是
> "表格第一列逐字等于字段名"，而这张表是**缺口登记**、不是契约行 —— 写成裸名会让"补进清单后它自己满足自己"
> 变成一个假绿通道。

| 字段 | 现状 | 缺什么 |
|---|---|---|
| `expanded`（节点级必填档） | 在 `src/schema.js` 的 `NODE_FIELD_NAMES` 里（且是"每个节点都该有"那一档）、§2.1 有表行；但**不在** `SCHEMA_FIELDS`，源码里也从不出现 `node.expanded` | 反向判据扫不到它，且 `validateNode` **根本不校验它** ⇒ 删掉 §2.1 那一行不会红。闭合 = 清单补一条（要不要顺带加形状校验是**契约变更**，先查盘上有没有 `expanded` 非布尔的存量数据） |
| 顶层主题偏移（`meta.themeOffsets`） | 被 `src/schema.js` 的 `validateOffsetMap` 校验、§1 有表行 | 不在 `SCHEMA_FIELDS`（清单的 `meta.*` 只列了 name/author/version/formatVersion/rootMode/layout），而反向判据只扫 `node.<标识符>` ⇒ 删表行不会红 |
| 子树偏移（`meta.nodeOffsets`） | 同上（与 `themeOffsets` 共用同一个校验实现与同一张取值表） | 同上 |

⇒ 在清单补齐之前，**这三行的存在只靠人守**，不靠门禁。这是本契约当前**已知的**判别力缺口，
不是"应该已经覆盖"（口径：采不到真值/判不到就要说出来，不许假装判过）。
