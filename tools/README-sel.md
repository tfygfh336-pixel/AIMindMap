# 系统级划词：新线（koffi，进程内）与旧线（PowerShell helper，已废弃）

## 新线（当前唯一维护的实现）

`tools/probe-selection.js` —— 直接用仓库自带的 `vendor/dsh/app/node_modules/koffi` 调 COM：

```
node tools/probe-selection.js            # 读前台窗口
node tools/probe-selection.js --hwnd N   # 读指定窗口（夹具/自证用）
```

输出：

```json
{"text":"…","rect":{"left":216,"top":215,"right":356,"bottom":236},"ms":20,"hwnd":363206390,"route":"uia","len":20}
```

失败时输出 `{"error":"<步骤>","slot":<vtable 槽位>,"hr":<HRESULT>}`，用来定位崩在哪一步。

已验：

- **离屏 RichEdit8 夹具（真选区）**：`{"text":"Offscreen RichEdit8 ","len":20,"rect":{216,215,356,236},"ms":20}` —— 与 `EM_SETSEL 0..20` 对得上；
- 全程不注入键鼠、不抢前台（只读 UIA）。

已知卡点（如实）：

- **真应用（Edge/豆包）那条还没通**：`IUIAutomationElement::FindFirst/FindAll` 在本机恒返回 `E_FAIL (0x80004005)`（槽位 5/6），
  所以"窗口 → 子树里找 TextPattern"这一步走不了；`ElementFromPoint`（槽位 7）路径已写但还没接进主流程。
- 这条路上踩到的坑：`IUIAutomationTextPattern::GetSelection` 返回的是 **IUIAutomationTextRangeArray***（不是 SAFEARRAY，那是 .NET 的形状）；
  `IUIAutomationTextRange::GetText` 返回 **BSTR**，用 `koffi.decode(p, 'str16')` 会崩，必须 `SysStringLen` + `decode(p,'uint16',n)`。

## 旧线（已废弃，仅存档）

`tools/archive/` 下的这些**不再维护**，保留只为回溯：

- `sel-hook.ps1` / `UiaHook.cs` / `SelHookMain.cs` / `spawn-helper.ps1` —— PowerShell 宿主 + C# 低层鼠标钩子那套；
- `Diag.cs` / `Wake.cs` —— 诊断与 WM_GETOBJECT 试验；
- `FixtureRich8.cs`、`FixtureEdit.cs`（对应 exe 里 `fixture-rich8.exe` 仍在 `tools/` 供自证用）、`PointTest.cs` / `EnvTest.cs` / `JobTest.cs` —— 曾经的一次性探针。

为什么换线：PowerShell 宿主那一套要吃 BOM/Temp/拉起上下文三个环境坑，且要跨进程；
koffi 直接在应用进程里调 COM，链路短、可一条命令复跑。

## 现场读数（2026-11-23 15:xx）

| 目标 | 结果 |
|---|---|
| 离屏 RichEdit8（真选区 20 字符） | ✅ `{"text":"Offscreen RichEdit8 ","len":20,"rect":{216,215,356,236},"ms":30,"route":"uia"}` |
| Edge 窗口（`--hwnd 171245968`） | ❌ `{"error":"FindAll","slot":6,"hr":-2147467259}`（E_FAIL） |
| 豆包窗口（`--hwnd 310249936`） | ❌ 同上 |

诊断过程（用 `PS_TRACE=1` 可复现每一步）：

```
[trace] element ok
[trace] tryPattern(win) hr=0
[trace] cursor=1071,603
[trace] ElementFromPoint hr=0          ← 光标下的元素拿到了
[trace] pattern at point hr=0          ← 但 GetCurrentPattern 返回空指针
[trace] CreateTrueCondition hr=0
[trace] FindFirst hr=-2147467259       ← E_FAIL
[trace] FindAll  hr=-2147467259        ← E_FAIL
```

⇒ 现在卡在两处：
1. `IUIAutomationElement::FindFirst/FindAll`（槽位 5/6）恒 `E_FAIL`，所以"窗口 → 子树找 TextPattern"走不通；
2. `ElementFromPoint`（槽位 7）能拿到元素，但对它 `GetCurrentPattern(10014)` 返回 `hr=0` 且**指针为空**——
   需要再往上走祖先（要用 `CreateTreeWalker`（槽位 13）+ `GetParentElement`）才能碰到真正带 TextPattern 的节点。

下一步就是把 (2) 的祖先遍历接上；夹具那条（窗口本身即文档）已经能出 `{text, rect}`。

## FindAll/FindFirst 的 E_FAIL 已经缩到"条件对象"上（2026-11-23 17:xx）

对照实验（`.mm-runtime/findall-test.js`，同一个 hwnd=41823428）：

```
hwnd=41823428 element=ok condHr=0 cond=ok
FindAll(NULL cond) scope=1 ⇒ hr=-2147467261   (0x80004003 E_POINTER —— 符合预期：UIA 不接受 NULL 条件)
FindAll(NULL cond) scope=2 ⇒ hr=-2147467261
FindAll(NULL cond) scope=4 ⇒ hr=-2147467261
FindAll scope=1 ⇒ hr=-2147467259              (0x80004005 E_FAIL)
FindAll scope=2 ⇒ hr=-2147467259
FindAll scope=4 ⇒ hr=-2147467259
FindFirst scope=1/2/4 ⇒ hr=-2147467259
```

判读：

- **传 NULL 条件**得到 `E_POINTER`，说明 `FindAll/FindFirst` 的调用形式、参数个数、槽位（5/6）都是对的；
- **换成 `CreateTrueCondition` 拿到的条件**就 `E_FAIL`，三种 scope 全一样 ⇒ 问题在**条件对象本身**（不是 scope、不是元素）。

也就是说：`CreateTrueCondition`（槽 15）虽然返回 `hr=0`，但拿到的指针在 `FindAll` 里不被认——要么槽位取错、要么这个指针其实不是 `IUIAutomationCondition`。

下一步要做的两个探针：

1. 对 `cond` 调 `IUnknown::AddRef/Release`（槽 1/2），看是否返回合理引用计数 —— 能区分"指针有效"和"指针瞎"；
2. 用 `CreatePropertyCondition`（槽 17）+ `IsTextPatternAvailable(30144)=VARIANT_TRUE` 建条件再 `FindAll`。
   （这个调用目前**在我们这边会崩**：koffi 传 VARIANT 的两种写法（alloc 内存 / `koffi.struct`）都在进入该槽位时**段错误**，
   说明 VARIANT 的内存布局/对齐还没对，得按 `koffi.union` 重写。）

## 找到了：`CreateTrueCondition` 的槽位是 **17**，不是 15

经验定位（对 `RootElement` 逐个槽位建条件再 `FindAll(Descendants)`）：

```
slot 14 的条件 ⇒ FindAll hr=-2147467259
slot 15 的条件 ⇒ FindAll hr=-2147467259
slot 16 的条件 ⇒ FindAll hr=-2147467259
slot 17 的条件 ⇒ FindAll hr=0  ⇒ 节点数=5554     ← 真·CreateTrueCondition
slot 18 的条件 ⇒ FindAll hr=0  ⇒ 节点数=5554
slot 19 的条件 ⇒ FindAll hr=0  ⇒ 节点数=5416
slot 20 的条件 ⇒ FindAll hr=-2147467259
```

⇒ 之前所有 `E_FAIL` 都是**槽位错**造成的（`CreateTrueCondition` 我按 15 取，实际 17）。
条件对象本身是好的：`AddRef => 2`、`Release => 1`。

改完之后：

- `RootElement.FindAll(Descendants)` ⇒ `hr=0`，**5554 个节点**；
- 对 Edge 窗口：`scope=2 (Children)` ⇒ `hr=0`，返回 2 个子节点（都不带 TextPattern，符合预期：文档在更深层）；
- 对 Edge 窗口：`scope=4 (Descendants)` ⇒ **进程段错误**（树太大 + 逐个 `GetCurrentPattern` 命中失效元素）。

所以下一步不是再猜槽位，而是**缩小扫描面**：用属性条件（`IsTextPatternAvailable=30144`）建 `FindAll`，
或者用 TreeWalker 从 `ElementFromPoint` 往上爬 —— 都要先把 **VARIANT 的传参**弄对（现在 `CreatePropertyCondition` 一进就崩）。

## 修好了：koffi 类型名重复 + 槽位 17 + BFS（2026-11-23 23:xx）

三处修完，**顶层窗口**那条也通了：

1. **koffi 类型名全局唯一**：`koffi.proto()` 同名再注册会抛 ⇒ 生成的函数名后挂自增序号（`Slot6_FindAll_12`）。
2. **`CreateTrueCondition` 是槽 17**（不是 15）—— 逐槽位实测：14/15/16 ⇒ E_FAIL、**17 ⇒ hr=0 5554 节点**。
3. **子树搜索改 BFS**：每层只用 `scope=2 (Children)`，不再一次拉 `Descendants`（大树会崩）。

读数：

```
# 夹具：控件句柄（窗口自己就是文本元素）
{"text":"Offscreen RichEdit8 ","rect":{"left":216,"top":215,"right":356,"bottom":236},"ms":23,"len":20,"level":0}

# 夹具：顶层窗口句柄（走 BFS，2 个节点就找到）
{"text":"Offscreen RichEdit8 ","rect":{"left":216,"top":215,"right":356,"bottom":236},"ms":28,"len":20,"level":1,"nodesSeen":2,"tpFound":1}

# msedge（171245968）：能走到 TextPattern，但当前没有选区
{"text":"","rect":null,"ms":52,"len":0,"nodesSeen":41,"tpFound":3,"ranges":3}

# 豆包（613230746）：顶层窗口确实没有文本元素（与 PowerShell 基线的 nodes=3 / withTP=0 一致）
{"text":"","rect":null,"ms":31,"len":0,"nodesSeen":4,"tpFound":0,"ranges":0}
```

⇒ **"顶层窗口 → 子树找 TextPattern" 这条路已经通了**（夹具 level=1 命中）；
msedge 的 `tpFound=3 / ranges=3` 说明元素到达且拿到了选区对象，只是当时没有非空文本。
豆包要按基线说的从**子窗口**或 `FromPoint` 往下走。

## 真实应用那条正例：有个边界冲突要请老板定

现在做到的程度：

```
msedge 171245968 ⇒ {"text":"","rect":null,"ms":52,"len":0,"nodesSeen":41,"tpFound":3,"ranges":3}
豆包  613230746 ⇒ {"text":"","rect":null,"ms":31,"len":0,"nodesSeen":4,"tpFound":0}
```

`PS_RANGES=1` 逐 range 看，msedge 那 3 个 range 都是 `textLen=0`（**折叠光标，不是选区**）——
也就是说：**元素到达了、TextPattern 拿到了，但机器上当前没有真实选区**。

要在这两个应用上造出"正例"，只能二选一：

1. **老板/同事真人在 Edge 或豆包里划一下**（符合"不改选区"的边界）；
2. 我们用 `IUIAutomationTextRange::Select()` **替它建选区** —— 技术上可行，但那会**改动那个应用的选区**，
   与老板写的边界「不许影响被选中的应用（不抢焦点、不改选区、不注入输入）」**直接冲突**。

所以 `--select N` 只作为**显式开关**留在工具里（不会默认跑），等老板点头再用；
不点头的话，真实应用那条正例只能等一次真人划词。

## `--select` 的边界 + 我们自己窗口那条正例（2026-11-24 01:xx）

按 @assistant 的口径：**`--select` 只许作用在我们自己的窗口**（目标 pid == `--own-pid`），第三方一律拒绝。
已实现并在读数里验证：

```
$ node tools/probe-selection.js --hwnd 171245968 --select 12
{"error":"select-refused","why":"target pid 18028 is not ours; refusing to change a third-party selection","hwnd":171245968,"pid":18028}
```

（msedge 的 pid 18028 ≠ 我们的，直接拒绝。）

### 我们自己窗口的情况（如实）

```
$ node tools/probe-selection.js --hwnd <我们的主窗口 836570414>
{"text":"","rect":null,"ms":35,"len":0,"nodesSeen":11,"tpFound":1,"ranges":0}
```

⇒ 我们自己的 Electron 窗口**能拿到 TextPattern**（`tpFound=1`），但当前 `ranges=0`（没有选区）。

用 `--select` 给它造选区时**崩了**：

```
$ node tools/probe-selection.js --hwnd 836570414 --own-pid 47144 --select 10
exit=139   ← Segmentation fault
```

崩点定位到 **`IUIAutomationTextPattern::get_DocumentRange`（槽 4）**：
夹具那种 RichEdit 窗口走的是"窗口自己就是文本元素"的分支，压根没进这一句，所以之前没暴露；
Chromium 的 TextPattern 提供器上这句直接段错误。

`ITextRange::Select` 的槽位是 16（实测：对已有 range 调 `Select()` 返回 hr=0），这个没问题；
问题在拿 DocumentRange 那一步。

### 所以现在的正例状态

| 目标 | 状态 |
|---|---|
| 离屏 RichEdit8 夹具（真选区） | ✅ `{"text":"Offscreen RichEdit8 ","rect":{216,215,356,236},"len":20}` |
| 我们自己的窗口 | ⚠️ 能到 TextPattern（tpFound=1），但没有选区；`--select` 在槽 4 崩 |
| 第三方（Edge/豆包） | ⏸ 等自然划词（`--select` 被明确拒绝） |

## 槽位修正 + "我们自己窗口"这条正例的真实结论（2026-11-24 02:xx）

按 @assistant：`get_DocumentRange` 是**槽 7**（我之前按 4 调，实际打到 `RangeFromChild`，参数少传就崩）。

改完不再崩，读数如下（`PS_TRACE=1`）：

```
[trace] --select 目标 pid=70772 ownPid=70772     ← 边界放行（是我们自己的 pid）
[trace] docTextLen=1                             ← 我们自己窗口的"文档"只有 1 个字符
[trace] Select 前 ranges 数组=ok
[trace] DocumentRange+Select hr=0
[trace] bfs 结束：seen=11
{"text":"","rect":null,"ms":40,"len":0,"nodesSeen":11,"tpFound":1,"ranges":0}
```

⇒ **`Select()` 调成功了（hr=0），但选出来是空的**，因为**我们自己 Electron 窗口的无障碍"文档"里几乎没有文本**（`docTextLen=1`）：
详情框那些内容是自定义 div 渲染的，Chromium 的 UIA 文档没有把它们变成可选的文本流。

所以"我们自己窗口"这条正例**在当前版本做不出来**，不是绑定问题，是**我们窗口自己没暴露文本**。

结论：
- 夹具（RichEdit8，真选区）⇒ ✅ 正例稳定；
- 我们自己窗口 ⇒ ❌ 没有可读文本（`docTextLen=1`），`--select` 即使成功也选不出东西；
- 第三方 ⇒ ⏸ 等自然划词。

要让我们自己窗口也能当正例，得先让详情内容在无障碍树里成为**文本**（比如用 `contenteditable` / 真实 `input`/`textarea` 承载那段文字，或给容器加正确的 a11y 角色），这是产品侧改动，不在本卡范围。

## FindAll 回来了：128 / 11，与 PowerShell 基线一致（2026-11-24 03:xx）

按 @assistant 的建议回头再试 `FindAll(Descendants, TrueCondition)`——**这回对了**：

```
cond hr= 0 cond= ok
FindAll scope=2 hr=0 len=2
FindAll scope=4 hr=0 len=128
  其中带 TextPattern = 11          ← 与 PowerShell 基线（128 节点 / 11 个带 TP）**完全一致**
```

⇒ 当初的 `E_FAIL` 确实只是 `CreateTrueCondition` 槽位错（15→17）；
我之前的 BFS 只走到 **41 节点 / 3 个 TP**，是**遍历不全**（逐层 Children 会漏掉没有 Children 关系的节点），不是数量截断。

现在 probe 改成 **FindAll(Descendants) 为主路径**，BFS 留作兜底：

```
msedge 171245968 ⇒ {"text":"","rect":null,"len":0,"nodesSeen":128,"tpFound":11,"ranges":0,"via":"findall"}
夹具·顶层窗口    ⇒ {"text":"Offscreen RichEdit8 ","len":20,"level":2,"index":0,"nodesSeen":1,"tpFound":1}
夹具·控件句柄    ⇒ {"text":"Offscreen RichEdit8 ","len":20,"level":0}
```

msedge 仍然 `len:0`：那 11 个 TextPattern 元素当前都是折叠光标（老板已确认不是 bug），等真人划词。
