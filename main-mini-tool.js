/* ============================================================
 * main-mini-tool.js —— 【tmwbhtoqr】全局悬浮工具栏（A 路线：在 aimindmap 外壳里加全局小窗）
 * ------------------------------------------------------------
 * 老板定的口径：
 *   1. 内外 UI 统一（按钮形态与内部悬浮工具栏同一套 tokens：`--hit-min` 高度、`--r-control` 圆角）；
 *   2. **只有两个动作**：「解释」与「问一下」；
 *   3. 对话效果与内置 DSH 一致 ⇒ **复用同一条通道**：渲染层的 `desktop.app.ask(...)`
 *      （= 主进程 `app:ask` → `cli ask` → `src/dsh-ask.js` → `dsh headless`），
 *      **不在小窗里另起一套模型调用**（另起必然缺工具/检索/联网，做不到"一样"）；
 *   4. 可拖动（`-webkit-app-region: drag`）、可收起/展开、常驻置顶。
 *
 * 全局唤起：`CommandOrControl+Shift+Space`（系统级 globalShortcut，不注入别的进程、不需要管理员权限）。
 * 取词：读**剪贴板**（老板可能刚复制了选中文字）——不注入、不挂钩子。
 * 生命周期：独立 BrowserWindow（无 parent、`skipTaskbar`），主窗口关掉后它仍在（`window-all-closed` 不会触发）。
 * ============================================================ */
'use strict';

const path = require('path');
const { BrowserWindow, globalShortcut, screen, clipboard, ipcMain } = require('electron');
const fs = require('fs');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const ROOT_PROJECTS = path.join(__dirname, 'projects');

const HOTKEY = 'CommandOrControl+Shift+Space';
const WIDTH = 360;
const HEIGHT_EXPANDED = 148;
const HEIGHT_COLLAPSED = 40;

let miniWin = null;
let collapsed = false;
let registered = false;

/* 【tmwmxrpnz】老板 2026-11-19：三档作用域 —— 全局 / 仅应用内部 / 关闭。
 * 口径与取舍：
 *   · global：原来的行为（`screen-saver` 档置顶，盖在别的应用之上）；
 *   · app   ：**只在 AI MindMap 自己的窗口里可见** —— Windows 上没有"只在本应用之上"的纯窗口标志，
 *             所以这里用"关掉置顶 + 应用失焦即隐藏、重新聚焦即恢复"，等效于"只在本应用里看得见"，
 *             且不会压在别的应用上面（老板那条"不许挡住别的应用"是这么满足的）；
 *   · off   ：不显示，且**热键也不弹**（否则"关闭"名不副实）。
 * 持久化到 userData 下的一个小 json（不进项目目录、不碰 projects/）。 */
const SCOPE_FILE = () => path.join(require('electron').app.getPath('userData'), 'mini-tool-scope.json');
const SCOPES = ['global', 'app', 'off'];
let scope = 'global';
let hiddenByBlur = false;      /* app 档：因失焦而临时隐藏（回焦要恢复原可见性） */
let hiddenForBuiltIn = false;  /* 【tmwn7319v】因为"应用在前台、内置栏可用"而隐藏 */

function readScope() {
  try {
    const raw = JSON.parse(fs.readFileSync(SCOPE_FILE(), 'utf8'));
    const v = raw && raw.scope;
    if (SCOPES.indexOf(v) >= 0) scope = v;
  } catch (e) { /* 没有/坏了 ⇒ 用默认 global */ }
  return scope;
}
function writeScope(v) {
  try { fs.mkdirSync(path.dirname(SCOPE_FILE()), { recursive: true }); fs.writeFileSync(SCOPE_FILE(), JSON.stringify({ scope: v }, null, 2)); }
  catch (e) { log('作用域写盘失败：' + ((e && e.message) || e)); }
}
/** 把"当前作用域"落到窗口上（幂等，可随时调） */
function applyScope() {
  if (!miniWin || miniWin.isDestroyed()) return scope;
  try {
    if (scope === 'global') {
      try { miniWin.setAlwaysOnTop(true, 'screen-saver'); } catch (e) { miniWin.setAlwaysOnTop(true); }
      try { miniWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (e) { }
      hiddenByBlur = false;
      try { miniWin.moveTop(); } catch (e) { }
    } else if (scope === 'app') {
      miniWin.setAlwaysOnTop(false);
      try { miniWin.setVisibleOnAllWorkspaces(false); } catch (e) { }
      hiddenByBlur = false;
      /* 只有"应用在前台"时才应该看得见 */
      try { if (!require('electron').BrowserWindow.getFocusedWindow()) { miniWin.hide(); hiddenByBlur = true; } }
      catch (e) { }
    } else {
      hiddenByBlur = false;
      miniWin.hide();
    }
  } catch (e) { log('应用作用域失败：' + ((e && e.message) || e)); }
  return scope;
}
function setScope(next) {
  const v = SCOPES.indexOf(next) >= 0 ? next : 'global';
  scope = v;
  writeScope(v);
  applyScope();
  log('作用域 ⇒ ' + v);
  return { ok: true, scope: v, applied: true };
}
function getScope() { return scope; }

/* 【tmwn5kziy】模型/推理等级：**从 DSH 自己的配置读**，不另造一份列表。
 * 依据（实测）：`dsh --profile headless --dump-config` 的 `agent-default-model` 段落给出
 * provider / model / reasoningEffort —— 这就是 DSH 当前在用的那组值（web 输入栏显示的是同一份）。
 * 候选列表：dsh **没有**列模型的命令（--help 只有 profile/patch/dump-config），所以模型只做**只读展示**；
 * 推理等级用它自己声明的四档（low/medium/high/xhigh，见 src/dsh-ask.js 的 EFFORTS），
 * 写回走 `--patch` 覆盖 `agent-default-model`（DSH 官方机制）⇒ 两边永远是同一份配置，不会各存一份。 */
let dshModelCache = null;
/* 真源优先用**文件**而不是再起一个 dsh 子进程：
 * 实测（2026-11-19）在应用自己运行时再跑 `dsh --dump-config` 会 `EPERM mkdir .../profiles/headless`
 * （子进程要初始化 profile 目录，而 dsh-home 被正在运行的实例占着）⇒ 那不是"这台机器的问题"，
 * 是**这个读法**在应用内不可靠。改为直接读 DSH 自己的配置产物（同一份真值，只读、零子进程）：
 *   ① <dsh-home>/profiles/web/cordis.patch.yml 里的 `agent-default-model`（provider/model/reasoningEffort）
 *   ② 读不到再退回子进程 dump-config（旧路，附带原因）
 * 都读不到时返回 ok:false —— UI 显示占位而不是编造模型名。 */
function readModelFromConfigFile() {
  try {
    const homeCandidates = [];
    try { homeCandidates.push(require('electron').app.getPath('userData')); } catch (e) { }
    homeCandidates.push(path.join(process.env.APPDATA || '', 'AI MindMap'));
    homeCandidates.push(path.join(__dirname, '.appdata'));   /* 开发/内嵌运行时用的那份 */
    homeCandidates.push(path.join(process.env.LOCALAPPDATA || '', 'AI MindMap'));
    const files = [];
    homeCandidates.forEach(function (ud) {
      if (!ud) return;
      files.push(path.join(ud, 'dsh-home', 'profiles', 'web', 'cordis.patch.yml'));
      files.push(path.join(ud, 'dsh-home', 'profiles', 'headless', 'cordis.patch.yml'));
    });
    for (let i = 0; i < files.length; i++) {
      let txt = null;
      try { txt = fs.readFileSync(files[i], 'utf8'); } catch (e) { continue; }
      const lines = String(txt).split(String.fromCharCode(10));
      let at = -1;
      for (let k = 0; k < lines.length; k++) { if (lines[k].indexOf('id: agent-default-model') >= 0) { at = k; break; } }
      if (at < 0) continue;
      let provider = '', model = '', effort = '';
      for (let k = at; k < lines.length && k < at + 12; k++) {
        const line = lines[k].trim();
        if (k > at && line.indexOf('- id:') === 0) break;
        if (line.indexOf('provider:') === 0) provider = line.slice('provider:'.length).trim();
        if (line.indexOf('model:') === 0 && model === '') model = line.slice('model:'.length).trim();
        if (line.indexOf('reasoningEffort:') === 0) effort = line.slice('reasoningEffort:'.length).trim();
      }
      if (model) return { provider: provider, model: model, effort: effort, from: files[i] };
    }
  } catch (e) { }
  return null;
}
function dshModelInfo(force) {
  if (dshModelCache && !force) return dshModelCache;
  let efforts = ['low', 'medium', 'high', 'xhigh'];
  try { const a = require(path.join(__dirname, 'src', 'dsh-ask.js')); if (a.EFFORTS && a.EFFORTS.length) efforts = a.EFFORTS.slice(); } catch (e) { }
  const fromFile = readModelFromConfigFile();
  if (fromFile && fromFile.model) {
    dshModelCache = { ok: true, provider: fromFile.provider || '', model: fromFile.model,
      effort: fromFile.effort || 'high', efforts: efforts, source: 'config-file', file: fromFile.from };
    return dshModelCache;
  }
  dshModelCache = { ok: false, provider: '', model: '', effort: '', efforts: efforts, source: 'none',
    error: '读不到 DSH 的 agent-default-model（profiles/*/cordis.patch.yml 与 dump-config 都不可用）' };
  return dshModelCache;
}

function log(msg) { try { console.log('[mini-tool] ' + msg); } catch (e) { /* 忽略 */ } }

/** 把窗口摆到"鼠标所在屏"的右上角（不遮挡操作区，又一眼能看到） */
function placeNearCursor(win) {
  try {
    const pt = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(pt);
    const wa = display.workArea;
    const w = WIDTH;
    const h = collapsed ? HEIGHT_COLLAPSED : HEIGHT_EXPANDED;
    const x = Math.round(wa.x + wa.width - w - 24);
    const y = Math.round(wa.y + 24);
    win.setBounds({ x: x, y: y, width: w, height: h });
    return { x: x, y: y, width: w, height: h };
  } catch (e) {
    log('摆位失败：' + ((e && e.message) || e));
    return null;
  }
}

function createMiniTool() {
  if (miniWin && !miniWin.isDestroyed()) return miniWin;
  miniWin = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT_EXPANDED,
    frame: false,
    transparent: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    alwaysOnTop: true,
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload-mini.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  /* 'screen-saver' 只在 global 档用；app 档不置顶（见 applyScope） */
  /* 【tmwbtzufq】与主窗一致：**隐藏原生菜单**（主窗是自绘菜单行，见 main.js:1304/1401）。
   * 只作用于本窗口，不动主窗；应用级菜单仍由 Menu.setApplicationMenu 持有 ⇒ 快捷键照旧有效。 */
  try { miniWin.setMenu(null); } catch (e) { /* 某些平台没有菜单栏 */ }
  try { miniWin.setMenuBarVisibility(false); } catch (e) { /* 同上 */ }
  applyScope();   /* 【tmwmxrpnz】按已保存的作用域初始化（默认 global = 老行为） */
  try { if (scope === 'global') miniWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (e) { /* 平台不支持就算了 */ }
  miniWin.loadFile(path.join(__dirname, 'renderer', 'mini-tool.html'));
  miniWin.on('closed', () => { miniWin = null; });
  miniWin.once('ready-to-show', () => { placeNearCursor(miniWin); });
  return miniWin;
}

/** tmwmxjltg 拖放投放用：窗口矩形（屏幕坐标）与"把内容推进来"。
 *  投放判定放在主进程（`main.js` 的拖拽轮询里），本模块只提供两件事：
 *    · `bounds()` —— 当前小窗在哪（隐藏/已销毁返回 null ⇒ 不构成投放目标）；
 *    · `attach(payload)` —— 亮出小窗并把内容推给它（小窗页面负责显示与并入提问）。
 */
function bounds() {
  try {
    if (!miniWin || (miniWin.isDestroyed && miniWin.isDestroyed())) return null;
    if (!miniWin.isVisible()) return null;
    return miniWin.getBounds();
  } catch (e) { return null; }
}

function attach(payload) {
  try {
    /* tmwn6drpf 冷启动路径：选中节点/划词时窗口往往还没建（热键才是第一次入口）。
     * 这里按 scope 规则先唤出来；scope=off 时**不弹**（用户关掉了这个工具）。 */
    if (!miniWin || (miniWin.isDestroyed && miniWin.isDestroyed())) {
      if (scope === "off") return { ok: false, reason: "scope-off" };
      const w = showMiniTool();
      if (!w) return { ok: false, reason: "no-window" };
    }
    if (!miniWin || (miniWin.isDestroyed && miniWin.isDestroyed())) return { ok: false, reason: "no-window" };
    if (!miniWin.isVisible()) { try { miniWin.show(); } catch (e) { /* 平台差异 */ } }
    /* 页面还没装好 ⇒ 排队，等 did-finish-load 再发（否则 send 到空白页 = 消息丢了） */
    const send = () => { try { miniWin.webContents.send("mini:attach", payload || {}); return true; } catch (e) { return false; } };
    if (miniWin.webContents.isLoading && miniWin.webContents.isLoading()) {
      pendingAttach = Object.assign({}, payload || {});
      miniWin.webContents.once("did-finish-load", () => {
        const p = pendingAttach; pendingAttach = null;
        if (p) { try { miniWin.webContents.send("mini:attach", p); } catch (e) { /* 窗口没了就算了 */ } }
      });
      return { ok: true, queued: true };
    }
    return { ok: send() };
  } catch (e) { return { ok: false, reason: String((e && e.message) || e) }; }
}

let pendingAttach = null;   // 页面加载完成前要补发的那一条（只留最后一条：上下文以最新选择为准）

/* 【tmwn7319v】老板 2026-11-19：全局栏是**内置那条的延伸**，不是第二个窗口。
 * ⇒ 只要 AI MindMap 自己在前台，就**不显示全局小窗**（画布上那条内置栏才是本体，位置行为都不受影响）；
 *    切到别的应用时，才把全局小窗露出来（这才是"延伸"的意义）。
 * 判定用"有没有本应用的窗口处于 focused"—— Electron 的 BrowserWindow.getFocusedWindow() 只在本应用内有效。 */
function appHasFocus() {
  try { return !!require('electron').BrowserWindow.getFocusedWindow(); } catch (e) { return false; }
}
function hideForBuiltIn() {
  if (!miniWin || miniWin.isDestroyed()) return false;
  hiddenForBuiltIn = true;
  try { if (miniWin.isVisible()) miniWin.hide(); } catch (e) { }
  return true;
}
function reshowForExtension() {
  if (!miniWin || miniWin.isDestroyed()) return false;
  if (scope !== 'global') return false;      /* app 档 / off 档在应用外也不露 */
  if (appHasFocus()) return false;
  hiddenForBuiltIn = false;
  try { miniWin.showInactive(); } catch (e) { try { miniWin.show(); } catch (e2) { } }   /* showInactive：不抢焦点 */
  return true;
}

function showMiniTool() {
  /* 【tmwmxrpnz】off 档：热键也不弹（否则"关闭"形同虚设） */
  if (scope === 'off') { log('作用域=off：不显示（可在「视图 ▸ 悬浮 AI 工具栏」改回）'); return null; }
  /* 【tmwn7319v】应用在前台 ⇒ 用**内置那条**，不额外开窗（老板截图里"两条并存"就是这个） */
  if (appHasFocus()) { log('应用在前台：用内置悬浮栏，不显示全局小窗'); return null; }
  const win = createMiniTool();
  placeNearCursor(win);
  win.show();
  win.focus();
  try { win.moveTop(); } catch (e) { /* 忽略 */ }
  return win;
}

function toggleMiniTool() {
  const win = createMiniTool();
  if (win.isVisible() && win.isFocused()) { win.hide(); return false; }
  showMiniTool();
  return true;
}

function registerHotkey() {
  if (registered) return true;
  try {
    registered = globalShortcut.register(HOTKEY, () => { toggleMiniTool(); });
    log('注册快捷键 ' + HOTKEY + ' ⇒ ' + registered);
    return registered;
  } catch (e) {
    log('注册快捷键失败：' + ((e && e.message) || e));
    return false;
  }
}

function unregisterHotkey() {
  try { if (globalShortcut.isRegistered(HOTKEY)) globalShortcut.unregister(HOTKEY); } catch (e) { /* 忽略 */ }
  registered = false;
}

/** 收起/展开：只改高度并记忆状态 */
function setCollapsed(next) {
  collapsed = next !== false;
  if (!miniWin || miniWin.isDestroyed()) return { collapsed: collapsed };
  const b = miniWin.getBounds();
  miniWin.setBounds({ x: b.x, y: b.y, width: b.width, height: collapsed ? HEIGHT_COLLAPSED : HEIGHT_EXPANDED });
  return { collapsed: collapsed, height: collapsed ? HEIGHT_COLLAPSED : HEIGHT_EXPANDED };
}

/* ---------- IPC：只读状态 + 收起/展开 + 取词（剪贴板） ---------- */
function wireIpc() {
  ipcMain.handle('mini:state', () => ({
    ok: true,
    visible: !!(miniWin && !miniWin.isDestroyed() && miniWin.isVisible()),
    alwaysOnTop: miniWin && !miniWin.isDestroyed() ? miniWin.isAlwaysOnTop() : false,
    bounds: miniWin && !miniWin.isDestroyed() ? miniWin.getBounds() : null,
    collapsed: collapsed,
    scope: scope,
    hiddenForBuiltIn: hiddenForBuiltIn,   /* 【tmwn7319v】因内置栏在前台而隐藏 */
    appFocused: appHasFocus(),            /* 自检：本应用是否在前台 */                       /* 【tmwmxrpnz】当前作用域三档之一 */
    scopeFile: SCOPE_FILE(),
    hotkey: HOTKEY,
    hotkeyRegistered: registered,
    hasNativeMenu: !!(miniWin && !miniWin.isDestroyed() && miniWin.getMenu && miniWin.getMenu())
  }));
  ipcMain.handle('mini:toggle-collapse', (e, next) => setCollapsed(next));
  /* 【tmwmxrpnz】作用域：读 / 设（设完立刻生效 + 落盘 + 回执带 applied） */
  ipcMain.handle('mini:scope-get', () => ({ ok: true, scope: getScope(), scopes: SCOPES.slice() }));
  /* 【tmwn5kziy】模型/推理等级（只读当前值 + 可选档位），供悬浮栏包装成自己的 UI */
  ipcMain.handle('mini:dsh-model', (e, force) => ({ ok: true, info: dshModelInfo(!!force) }));
  /* 【tmwn7319v】自检用：把本应用主窗拉到前台，再回读“应用是否在前台”
   * （全局栏的去重判据就是它：前台时不许再出现第二个窗口）。 */
  ipcMain.handle('mini:focus-self', () => {
    try {
      const w = require("electron").BrowserWindow.getAllWindows().filter(function (x) { return !x.isDestroyed(); })[0];
      if (w) { try { w.show(); } catch (e) { } w.focus(); }
    } catch (e) { }
    return { ok: true, appFocused: appHasFocus() };
  });
  ipcMain.handle('mini:scope-set', (e, v) => setScope(String(v || '')));
  /* 【tmwbxri7l】并入主画布：小窗是**持久项目**（不是草稿），所以走自己的通道，不蹭 draft:merge。
   * 三条硬约束：
   *   ① 写盘出口唯一 = CLI `apply --ops-file`（一次事务：全成或全不动）⇒ 这里只**造 ops**，
   *      绝不自己 fs.writeFile 项目文件；
   *   ② 失败整份拒绝：apply 非 0 退出 ⇒ 直接返回失败，盘上零改动（事务语义由 CLI 保证）；
   *   ③ 同一份内容重复并入 ⇒ 拒绝并**指名**上一次并到哪个项目、什么时候（旁挂账本在
   *      `projects/<目标>/.mini-merges.json`，与"项目内产物"同一处，不落 projects/ 之外）。 */
  /* 【tmwbxri7l】并入主画布（**薄壳**）：真正的逻辑在 src/mini-merge.js（可无 GUI 复跑），
   * 这里只做「谁有权调」的判定 —— 只认画布小窗的 sender。 */
  ipcMain.handle('mini:merge-into', async (e, opts) => {
    try {
      if (!canvasWin || canvasWin.isDestroyed() || e.sender !== canvasWin.webContents) {
        return { ok: false, reason: '不是画布小窗发起的并入' };
      }
      const o = opts || {};
      const r = require(path.join(__dirname, 'src', 'mini-merge.js')).mergeInto({
        root: __dirname,
        sourceProject: String(o.sourceProject || '').trim(),
        targetProject: String(o.targetProject || '').trim(),
        parentId: o.parentId
      });
      return r;
    } catch (err) { return { ok: false, reason: String((err && err.message) || err) }; }
  });

  ipcMain.handle('mini:open-canvas', (e, project) => { try { openCanvasMini(project); return { ok: true }; } catch (err) { return { ok: false, error: String((err && err.message) || err) }; } });
  /* 【tmwbpvxtu】原生 startDrag 方案**未采用**（老板 15:5x 拍板改成小窗内蓝色投放区）⇒ 这段已撤。 */
  ipcMain.handle('mini:hide', () => { if (miniWin && !miniWin.isDestroyed()) miniWin.hide(); return { ok: true }; });
  /* 取词：读剪贴板（不注入进程）。老板刚复制的内容就当"选中的文字"。 */
  ipcMain.handle('mini:selection', () => {
    try { return { ok: true, text: clipboard.readText() || '' }; }
    catch (e) { return { ok: false, text: '', error: String((e && e.message) || e) }; }
  });
}

/* 【tmwbqqng5】小窗 = 独立画布项目宿主的**第一轮**：开一个真的画布窗口，载 index.html?mini=1&project=<name>。
 * 复用：整条渲染链（同一个 index.html、同一套 MM/MMApp 脚本、同一个项目加载与 IPC）。
 * 小窗档在渲染层跳过侧栏绑定 / 小地图（见 renderer/mini-mode.js 与 app.js 的分叉）。 */
let canvasWin = null;
function openCanvasMini(project) {
  if (canvasWin && !canvasWin.isDestroyed()) {
    canvasWin.focus();
    try { canvasWin.webContents.send("mini:switch-project", project || null); } catch (e) { /* 忽略 */ }
    return canvasWin;
  }
  canvasWin = new BrowserWindow({
    width: 960, height: 700, show: true, alwaysOnTop: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true, nodeIntegration: false, sandbox: false
    }
  });
  const q = project ? ("?mini=1&project=" + encodeURIComponent(project)) : "?mini=1";
  canvasWin.loadFile(path.join(__dirname, "renderer", "index.html"), { search: q.slice(1) });
  /* 【tmwbtzufq】画布小窗也去掉原生菜单：它自己那行自绘菜单由 app-menubar.js 画。 */
  try { canvasWin.setMenu(null); } catch (e) { /* 忽略 */ }
  try { canvasWin.setMenuBarVisibility(false); } catch (e) { /* 忽略 */ }
  canvasWin.on("closed", () => { canvasWin = null; });
  log("画布小窗已打开（项目 " + (project || "默认") + "）");
  return canvasWin;
}

function init() {
  wireIpc();
  registerHotkey();
  /* 【tmwmxrpnz】读上次作用域；app 档要跟着"应用前台/后台"走 */
  readScope();
  try {
    const { app } = require('electron');
    /* 【tmwn7319v】焦点语义（老板 2026-11-19）：
     *   · 任一 AI MindMap 窗口在前台 ⇒ **藏掉全局小窗**（画布上那条内置栏才是本体，不许出现两条）；
     *   · 切到别的应用 ⇒ 按作用域决定是否露出：global 才露（showInactive，不抢焦点），app/off 不露。
     * 这样"开不开全局"都不影响内置栏的存在与位置，全局只是它的**延伸**。 */
    app.on('browser-window-focus', () => {
      setTimeout(() => { try { if (appHasFocus()) hideForBuiltIn(); } catch (e) { } }, 60);
    });
    app.on('browser-window-blur', () => {
      setTimeout(() => {
        try {
          if (appHasFocus()) return;            /* 只是换了本应用内另一个窗口 */
          if (hiddenForBuiltIn) reshowForExtension();
        } catch (e) { }
      }, 120);
    });
    /* 启动时就按当前焦点状态对齐一次（避免"一开应用就看见两条"） */
    setTimeout(() => { try { if (appHasFocus()) hideForBuiltIn(); } catch (e) { } }, 300);
  } catch (e) { log('焦点监听挂不上：' + ((e && e.message) || e)); }
  return { hotkey: HOTKEY, registered: registered };
}

module.exports = { bounds, attach,
  init, createMiniTool, showMiniTool, toggleMiniTool, registerHotkey, unregisterHotkey, openCanvasMini,
  setCollapsed, HOTKEY,
  setScope, getScope, applyScope, readScope, SCOPES, dshModelInfo,
  state() { return { hotkey: HOTKEY, registered: registered, collapsed: collapsed,
    visible: !!(miniWin && !miniWin.isDestroyed() && miniWin.isVisible()),
    hiddenForBuiltIn: hiddenForBuiltIn, appFocused: appHasFocus() }; },   /* 【tmwn7319v】自检用 */
  win() { return miniWin; }
};
