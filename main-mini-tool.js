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
/* 【tmwuhpvpu】展开态默认高度：148 → 320（老板要"展开态默认高度调高"） */
const HEIGHT_EXPANDED = 320;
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
/* 划词线总开关：老板 2026-11-23 拍板"先停、别删代码" ⇒ 默认 false。
 * 真要重开：改成 true，并确认 tools/sel-hook.ps1 已从 archive 还原。 */
const SEL_HOOK_ENABLED = false;

let scope = 'global';
let pinned = true;            /* 【tmwobnow8】"锁定在最上层"开关（只影响置顶，不影响位置/拖动） */
let hotkeyEnabled = true;     /* 【tmwnbcq44】热键总开关（与作用域一起存盘；关掉后 globalShortcut 直接注销） */
let hiddenByBlur = false;      /* app 档：因失焦而临时隐藏（回焦要恢复原可见性） */
/* tmwn84hdr：这次显示是不是"选中/划词/投放"这类**显式上下文**唤起的。
 * 显式上下文优先于"应用在前台就隐藏"那条去重规则（那条本来是为了避免两条栏并存）。 */
let shownByContext = false;      /* tmwn84hdr：显式上下文（选中/划词/投放）唤起的窗口 */
let hiddenForBuiltIn = false;  /* 【tmwn7319v】因为"应用在前台、内置栏可用"而隐藏 */

function readScope() {
  try {
    const raw = JSON.parse(fs.readFileSync(SCOPE_FILE(), 'utf8'));
    const v = raw && raw.scope;
    if (SCOPES.indexOf(v) >= 0) scope = v;
    /* 【tmwnbcq44】热键开关与作用域存同一份 json（一个偏好文件，不新增） */
    if (raw && typeof raw.hotkeyEnabled === 'boolean') hotkeyEnabled = raw.hotkeyEnabled;
    if (raw && typeof raw.pinned === 'boolean') pinned = raw.pinned;
  } catch (e) { /* 没有/坏了 ⇒ 用默认 global / 热键开 */ }
  /* tmwoeur5v：档位决定系统选中钩子开不开（global 才开；app/off 停掉） */
  try { if (SEL_HOOK_ENABLED) { if (scope === 'global') startUiaHook(); else stopUiaHook(); } } catch (e) { /* 忽略 */ }
  return scope;
}
function writeScope(v) {
  try {
    fs.mkdirSync(path.dirname(SCOPE_FILE()), { recursive: true });
    fs.writeFileSync(SCOPE_FILE(), JSON.stringify({ scope: v, hotkeyEnabled: hotkeyEnabled, pinned: pinned }, null, 2));
  } catch (e) { log('作用域写盘失败：' + ((e && e.message) || e)); }
}
/** 把"当前作用域"落到窗口上（幂等，可随时调） */
function applyScope() {
  /* 悬浮圆钮跟随档位：off 档不显示；其它档确保存在 */
  try {
    if (scope === "off") { if (floatWin && !floatWin.isDestroyed()) { saveFloatPos(); floatWin.hide(); } }
    else { const w = createFloatButton(); if (w && !w.isVisible()) { try { w.showInactive(); } catch (e) { } } }
  } catch (e) { log("悬浮钮跟随档位失败：" + ((e && e.message) || e)); }
  /* tmwoeur5v-gate：档位一变就开/停系统选中事件源（app/off 必须立刻停 —— 不靠下次启动生效） */
  try { if (scope === 'global') startUiaHook(); else stopUiaHook(); } catch (e) { /* 忽略 */ }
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
  syncHotkey();        /* 【tmwnbcq44】app 档 ⇒ 注销全局热键；global 档 ⇒ 按总开关恢复 */
  syncClipboardWatch();/* 只留 global 档在轮询剪贴板（关掉热键/内部档时不许后台空转） */
  log('作用域 ⇒ ' + v);
  return { ok: true, scope: v, applied: true };
}
function getScope() { return scope; }

/** 【tmwobnow8】锁定按钮 = **置顶开关**（老板明确：不锁位置，位置仍可拖）。
 *  global 档：pinned 决定 setAlwaysOnTop；app/off 档窗口本来就不显示，这里只记状态。 */
function applyPin() {
  if (!miniWin || miniWin.isDestroyed()) return pinned;
  try {
    if (pinned) {
      try { miniWin.setAlwaysOnTop(true, 'screen-saver'); } catch (e) { miniWin.setAlwaysOnTop(true); }
      /* 【assistant 补 2026-11-24】只设 TOPMOST 标记不够：窗口已被别人盖住时，标记不会把它顶回最上。
       * 开锁时必须 moveTop()，否则"锁定了还是被盖住"（老板实测：置顶锁失效）。 */
      try { miniWin.moveTop(); } catch (e) { /* 个别平台没有 */ }
    }
    else miniWin.setAlwaysOnTop(false);
  } catch (e) { log('设置置顶失败：' + ((e && e.message) || e)); }
  return pinned;
}
/* 强制把置顶重新落到窗口上（透明窗先设后显会丢 TOPMOST） */
function reinforceTopmost() {
  if (!miniWin || miniWin.isDestroyed()) return;
  try {
    if (pinned) {
      try { miniWin.setAlwaysOnTop(false); } catch (e) { }
      try { miniWin.setAlwaysOnTop(true, "screen-saver"); } catch (e) { try { miniWin.setAlwaysOnTop(true); } catch (e2) { } }
      try { miniWin.moveTop(); } catch (e) { }
    } else {
      try { miniWin.setAlwaysOnTop(false); } catch (e) { }
    }
  } catch (e) { log("reinforceTopmost 失败：" + ((e && e.message) || e)); }
}

function setPin(on) {
  pinned = on !== false;
  writeScope(scope);
  applyPin();
  log('置顶锁定 ⇒ ' + (pinned ? '开' : '关'));
  return { ok: true, pinned: pinned };
}
function getPin() { return pinned; }
/** 【tmwnbcq44】热键总开关（菜单/自检都走它；关掉后 globalShortcut 直接注销，按了不会有任何反应） */
function setHotkeyEnabled(on) {
  hotkeyEnabled = on !== false;
  writeScope(scope);
  syncHotkey();
  syncClipboardWatch();     /* 关掉热键 ⇒ 剪贴板监听一起停（不许后台空转） */
  log('热键开关 ⇒ ' + (hotkeyEnabled ? '开' : '关'));
  return { ok: true, hotkeyEnabled: hotkeyEnabled, registered: registered, hotkey: HOTKEY };
}
function getHotkeyEnabled() { return hotkeyEnabled; }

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
/* 【tmwx6i6au·②】真实模型列表：读 dsh-home 的 cordis.patch.yml 里 llm-pi-ai.providers.*.models */
function readModelsFromConfigFile() {
  try {
    const cands = [];
    try { cands.push(require("electron").app.getPath("userData")); } catch (e) { }
    cands.push(path.join(process.env.APPDATA || "", "AI MindMap"));
    cands.push(path.join(__dirname, ".appdata"));
    const out = [];
    for (const ud of cands) {
      if (!ud) continue;
      for (const prof of ["web", "headless"]) {
        const f = path.join(ud, "dsh-home", "profiles", prof, "cordis.patch.yml");
        let txt = null;
        try { txt = fs.readFileSync(f, "utf8"); } catch (e) { continue; }
        const lines = String(txt).split("\n");
        let inModels = false, modelIndent = -1;
        for (const raw of lines) {
          const line = raw.replace(/\s+$/, "");
          const indent = line.length - line.replace(/^\s+/, "").length;
          if (/^\s*models:\s*$/.test(line)) { inModels = true; modelIndent = indent; continue; }
          if (inModels) {
            if (!line.trim()) continue;
            if (indent <= modelIndent) { inModels = false; continue; }
            const mm = line.match(/^\s*-\s*id:\s*(.+)$/);
            if (mm) { const id = mm[1].trim(); if (id && out.indexOf(id) < 0) out.push(id); }
          }
        }
        if (out.length) return out;
      }
    }
    return out;
  } catch (e) { return []; }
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
/* 【tmwobnow8】老板 2026-11-20：划词之后栏要出现在**被划词那段文字的上方**，
 * 不再是"固定在右上角"。做法：以光标为锚，把窗口**底边**放在光标上方 10px（= 压着选区上方），
 * 水平居中于光标；上面放不下 ⇒ 翻到光标下方（既有避让口径保留）；左右撞边则夹进工作区。 */
function placeNearCursor(win) {
  try {
    const pt = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(pt);
    const wa = display.workArea;
    const b = (win && win.getBounds) ? win.getBounds() : { width: WIDTH, height: collapsed ? HEIGHT_COLLAPSED : HEIGHT_EXPANDED };
    const w = Math.max(240, Math.min(b.width || WIDTH, wa.width - 16));
    const h = Math.max(36, Math.min(b.height || HEIGHT_EXPANDED, Math.floor(wa.height * 0.9)));
    const GAP = 10;
    let x = Math.round(pt.x - w / 2);
    let y = Math.round(pt.y - h - GAP);           /* 首选：光标上方 */
    if (y < wa.y + 4) y = Math.round(pt.y + GAP);  /* 上面不够 ⇒ 翻到下方 */
    x = Math.max(wa.x + 4, Math.min(x, wa.x + wa.width - w - 4));
    y = Math.max(wa.y + 4, Math.min(y, wa.y + wa.height - h - 4));
    win.setBounds({ x: x, y: y, width: w, height: h });
    return { x: x, y: y, width: w, height: h };
  } catch (e) {
    log('摆位失败：' + ((e && e.message) || e));
    return null;
  }
}

/** 把窗口摆到**选区矩形**上方（rect 是 UIA 的屏幕坐标，只有 left/top/right/bottom）。
 *  为什么不用光标：选区可能不是以光标为中心（拖选时手会偏），按选区居中更稳。
 *  没有 rect 时退回 placeNearCursor。 */
function placeNearRect(win, rect) {
  try {
    if (!win || !rect) return placeNearCursor(win);
    const l = Number(rect.left), t = Number(rect.top), r = Number(rect.right);
    if (!Number.isFinite(l) || !Number.isFinite(t) || !Number.isFinite(r) || r <= l) return placeNearCursor(win);
    const bottom = Number(rect.bottom);
    const selBottom = Number.isFinite(bottom) && bottom > t ? bottom : t;
    const cx = Math.round((l + r) / 2);
    const pt = { x: cx, y: Math.min(t, selBottom) };
    const display = screen.getDisplayNearestPoint(pt);
    const wa = display.workArea;
    const b = win.getBounds ? win.getBounds() : { width: WIDTH, height: HEIGHT_EXPANDED };
    const w = Math.max(240, Math.min(b.width || WIDTH, wa.width - 16));
    const h = Math.max(36, Math.min(b.height || HEIGHT_EXPANDED, Math.floor(wa.height * 0.9)));
    const GAP = 10;
    let x = Math.round(cx - w / 2);
    let y = Math.round(t - h - GAP);
    if (y < wa.y + 4) y = Math.round(selBottom + GAP);
    x = Math.max(wa.x + 4, Math.min(x, wa.x + wa.width - w - 4));
    y = Math.max(wa.y + 4, Math.min(y, wa.y + wa.height - h - 4));
    win.setBounds({ x: x, y: y, width: w, height: h });
    log("[uia] 栏定位到选区 rect=" + JSON.stringify({ left: l, top: t, right: r, bottom: bottom }) + " ⇒ " + x + "," + y);
    return { x: x, y: y, width: w, height: h };
  } catch (e) {
    log("按选区摆位失败：" + ((e && e.message) || e));
    return placeNearCursor(win);
  }
}

/* ---------------- 全局悬浮圆钮 ---------------- */
let floatWin = null;
let barFromButton = false;
let barFromButtonNote = 0;
/* bubble = 划词气泡（不置顶、失焦即收）；dialog = 对话窗 */
let curStage = "dialog";
/* 【tmwsxagc6】窗口比圆大一圈（74 装 42 的圆）：给外阴影留出空间。
 * 之前窗口与圆同尺寸 ⇒ 阴影被窗口边界裁成一块方形，正是"圆外一块方形底衬"。 */
const FLOAT_SIZE = 74;
const FLOAT_BTN = 42;

/** 【tmwsxagc6】把主窗当前的明暗/皮肤推给圆钮（由 main.js 在主题同步时调用） */
function pushThemeToFloat() {
  try {
    if (!floatWin || floatWin.isDestroyed()) return false;
    const v = (typeof themeProvider === 'function') ? themeProvider() : null;
    if (!v) return false;
    floatWin.webContents.send('float:theme', v);
    return true;
  } catch (e) { return false; }
}
let themeProvider = null;
/** main.js 注入：返回 { theme, skin }（唯一真源在 main 的 currentSkin/titleThemeResolved） */
function setThemeProvider(fn) { themeProvider = (typeof fn === 'function') ? fn : null; return true; }

function floatStoreFile() {
  try { return require("path").join(require("electron").app.getPath("userData"), "float-button.json"); } catch (e) { return null; }
}
function loadFloatPos() {
  try {
    const f = floatStoreFile();
    if (!f) return null;
    const raw = JSON.parse(require("fs").readFileSync(f, "utf8"));
    if (raw && Number.isFinite(raw.x) && Number.isFinite(raw.y)) return { x: raw.x, y: raw.y };
  } catch (e) { /* 首次运行没有文件 */ }
  return null;
}
function saveFloatPos() {
  try {
    if (!floatWin || floatWin.isDestroyed()) return;
    const b = floatWin.getBounds();
    const f = floatStoreFile();
    if (f) require("fs").writeFileSync(f, JSON.stringify({ x: b.x, y: b.y }, null, 2));
    log("悬浮钮保存位置: " + b.x + "," + b.y);
  } catch (e) { log("悬浮钮位置保存失败：" + ((e && e.message) || e)); }
}
function clampToWorkArea(x, y) {
  try {
    const pt = { x: Math.round(x), y: Math.round(y) };
    /* 【assistant 补 2026-11-24】位置记忆可能存着**负坐标**（副屏在主屏左边，如 -1600..0）。
     * getDisplayNearestPoint 会认为"副屏"是最近的那块，于是把窗口**恢复到一个用户看不见的地方**
     *（实测 .appdata/float-button.json = {x:-362,y:192} ⇒ 圆钮开在主屏左边外面）。
     * 判据：让窗口**至少 70% 落在某块屏的工作区内**才算可见；否则回落到主屏居中右下。 */
    const S = require("electron").screen;
    const size = FLOAT_SIZE + 8;
    const inSomeWorkArea = S.getAllDisplays().some(function (d) {
      const w = d.workArea;
      const overlapX = Math.max(0, Math.min(pt.x + size, w.x + w.width) - Math.max(pt.x, w.x));
      const overlapY = Math.max(0, Math.min(pt.y + size, w.y + w.height) - Math.max(pt.y, w.y));
      return overlapX * overlapY >= size * size * 0.7;
    });
    if (!inSomeWorkArea) {
      const wa0 = S.getPrimaryDisplay().workArea;
      return { x: wa0.x + wa0.width - size - 24, y: wa0.y + Math.round(wa0.height * 0.35) };
    }
    const wa = S.getDisplayNearestPoint(pt).workArea;
    const nx = Math.max(wa.x + 4, Math.min(pt.x, wa.x + wa.width - FLOAT_SIZE - 4));
    const ny = Math.max(wa.y + 4, Math.min(pt.y, wa.y + wa.height - FLOAT_SIZE - 4));
    return { x: nx, y: ny };
  } catch (e) { return { x: Math.round(x), y: Math.round(y) }; }
}

/* 主窗（画布）：排除圆钮/小窗/会话列表这几个我们自己的辅助窗 */
function mainAppWindow() {
  try {
    const all = require("electron").BrowserWindow.getAllWindows();
    const cand = all.filter(function (w) { return w && !w.isDestroyed() && w !== floatWin && w !== miniWin && w !== listWin; });
    return cand.sort(function (a, b) { const A = a.getBounds(), B = b.getBounds(); return (B.width * B.height) - (A.width * A.height); })[0] || null;
  } catch (e) { return null; }
}
function mainAppRect() {
  const w = mainAppWindow();
  if (!w) return null;
  try { return w.getBounds(); } catch (e) { return null; }
}
/* 圆钮拖动/落位的夹取：app 档夹在主窗里，global 档夹在屏幕工作区内 */
function clampFloat(x, y) {
  if (scope === "app") {
    const r = mainAppRect();
    if (r) {
      const nx = Math.max(r.x, Math.min(Math.round(x), r.x + r.width - FLOAT_SIZE));
      const ny = Math.max(r.y, Math.min(Math.round(y), r.y + r.height - FLOAT_SIZE));
      return { x: nx, y: ny };
    }
  }
  return clampToWorkArea(x, y);
}
function createFloatButton() {
  if (floatWin && !floatWin.isDestroyed()) return floatWin;
  if (scope === "off") { log("悬浮钮：off 档不显示"); return null; }
  const Electron = require("electron");
  /* 启动落点必须在主屏工作区内（老板口径：x/y 不得为负） */
  const primaryWA = (function () { try { return require("electron").screen.getPrimaryDisplay().workArea; } catch (e) { return { x: 0, y: 0, width: 1600, height: 860 }; } })();
  const defaultPos = { x: primaryWA.x + primaryWA.width - FLOAT_SIZE - 40, y: primaryWA.y + 120 };
  const savedPos = loadFloatPos();
  const pos = (savedPos && savedPos.x >= 0 && savedPos.y >= 0) ? savedPos : defaultPos;
  let at = clampToWorkArea(pos.x, pos.y);
  if (at.x < 0 || at.y < 0) {
    at = {
      x: Math.max(primaryWA.x, Math.min(defaultPos.x, primaryWA.x + primaryWA.width - FLOAT_SIZE - 4)),
      y: Math.max(primaryWA.y, Math.min(defaultPos.y, primaryWA.y + primaryWA.height - FLOAT_SIZE - 4))
    };
  }
  floatWin = new Electron.BrowserWindow({
    width: FLOAT_SIZE, height: FLOAT_SIZE,
    x: at.x, y: at.y,
    frame: false, transparent: true, resizable: false, movable: false,
    skipTaskbar: true, alwaysOnTop: true, focusable: false, hasShadow: false,
    show: false,
    webPreferences: { preload: require("path").join(__dirname, "preload-float.js"), contextIsolation: true, nodeIntegration: false, sandbox: false }
  });
  try { floatWin.setAlwaysOnTop(true, "screen-saver"); } catch (e) { /* 老平台 */ }
  try { floatWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (e) { /* 忽略 */ }
  try { floatWin.setFocusable(false); } catch (e) { /* 关键：点它不抢前台焦点 */ }
  floatWin.loadFile(require("path").join(__dirname, "renderer", "float-button.html"));
  /* 【tmwsxagc6】圆钮也跟主题：值只有一份（与对话窗同一个 push 出口） */
  floatWin.webContents.on('did-finish-load', () => { try { pushThemeToFloat(); } catch (e) { } });
  floatWin.once("ready-to-show", () => {
    /* 启动落点已校正：把实际落点写回，避免下次又拿负数位置重算 */
    try { if (savedPos && (savedPos.x !== at.x || savedPos.y !== at.y)) { const f0 = floatStoreFile(); if (f0) require("fs").writeFileSync(f0, JSON.stringify({ x: at.x, y: at.y }, null, 2)); log("圆钮启动落点已校正 " + JSON.stringify(savedPos) + " ⇒ " + at.x + "," + at.y); } } catch (e) { }
    try { if (scope === "app") { const r = mainAppRect(); if (r) { const at2 = clampFloat(at.x, at.y); floatWin.setBounds({ x: at2.x, y: at2.y, width: FLOAT_SIZE, height: FLOAT_SIZE }); log("app 档：圆钮夹进主窗 " + JSON.stringify(r) + " ⇒ " + at2.x + "," + at2.y); } } } catch (e) { }
    try { floatWin.showInactive(); } catch (e) { }
    try { log("悬浮圆钮 bounds=" + JSON.stringify(floatWin.getBounds())); } catch (e) { }
    log("悬浮圆钮已显示 @" + at.x + "," + at.y); });
  floatWin.on("closed", () => { floatWin = null; });
  /* app 档：主窗最小化 ⇒ 圆钮消失；恢复 ⇒ 回来（global 档不受影响） */
  try {
    const mw = mainAppWindow();
    if (mw && mw.on) {
      mw.on("minimize", () => { if (scope === "app" && floatWin && !floatWin.isDestroyed()) { floatWin.hide(); log("主窗最小化 ⇒ 圆钮隐藏（app 档）"); } });
      mw.on("restore", () => { if (scope === "app" && floatWin && !floatWin.isDestroyed()) { floatWin.showInactive(); log("主窗恢复 ⇒ 圆钮回来（app 档）"); } });
    }
  } catch (e) { log("圆钮跟随主窗失败：" + ((e && e.message) || e)); }
  return floatWin;
}

function destroyFloatButton() {
  try { if (floatWin && !floatWin.isDestroyed()) { saveFloatPos(); floatWin.destroy(); } } catch (e) { /* 忽略 */ }
  floatWin = null;
}

function wireFloatButtonIpc() {
  log("悬浮钮 IPC 已装配（drag/save/click）");
  const Electron = require("electron");
  Electron.ipcMain.on("float-btn:drag", (ev, d) => {
    if (!floatWin || floatWin.isDestroyed()) return;
    const b = floatWin.getBounds();
    const at = clampFloat(b.x + (d && d.dx || 0), b.y + (d && d.dy || 0));
    floatWin.setBounds({ x: at.x, y: at.y, width: FLOAT_SIZE, height: FLOAT_SIZE });
  });
  Electron.ipcMain.on("float-btn:save", () => saveFloatPos());
  Electron.ipcMain.on("float-btn:click", () => {
    log("悬浮圆钮被点击 ⇒ 打开 AI 栏（摆在圆钮旁，不抢焦点）");
    try { showBarNearButton("float-button"); } catch (e) { log("悬浮钮：开栏失败 " + ((e && e.message) || e)); }
  });
}

function createMiniTool(opts) {
  const forButton = !!(opts && opts.forButton);
  const fromSelection = !!(opts && opts.fromSelection);   /* 划词气泡路径：app 档也允许造窗 */
  /* 【tmwnbk4pu】硬约束落在**唯一的造窗函数**上：app 档任何路径都造不出独立小窗
   * （热键/划词/投放/上下文唤起都会经过这里；在每个调用点各写一遍必然漏一条）。 */
  if (scope === 'app' && !forButton && !fromSelection) { log('作用域=app：拒绝创建独立小窗（请用内置悬浮栏）'); return null; }
  if (miniWin && !miniWin.isDestroyed()) return miniWin;
  /* 【tmwt6928f】TMWT6928F：建窗就用**折叠高度** —— 页面首屏是 `body.collapsed`（折叠态），
   * 原来建窗写死 148（展开高度）⇒ 一打开就比内容高一截，老板看到"首次打开高度错"。 */
  miniWin = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT_COLLAPSED,
    frame: false,
    /* 【tmwnebw71】老板：圆角外面露出一块矩形背景 ⇒ 窗口必须**透明**，
     * 否则体那圈 border-radius 外面的部分会被窗口底色填成方块。
     * 代价与补偿：Windows 上透明窗口不做系统阴影，所以下面显式给 Windows 的阴影留位置
     * （hasShadow 仍置 true：能画就画，不能画也不影响圆角） */
    transparent: true,
    resizable: true,              /* 【tmwobnow8】手动拖大小；内部布局随宽度/高度自适应 */
    minWidth: 280,
    minHeight: 40,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    alwaysOnTop: true,
    /* 【tmwnebw71】透明窗**不要**再设 backgroundColor：实测 transparent:true + 颜色会把窗口退回不透明，
     * 圆角外又变回一块矩形（正是老板看到的那块）。不设 = 完全交给页面画。 */
    hasShadow: true,                /* 失焦阴影：能保留就保留 */
    roundedCorners: true,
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
  applyPin();     /* 【tmwobnow8】按保存的置顶锁初始化 */
  try { if (scope === 'global') miniWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (e) { /* 平台不支持就算了 */ }
  miniWin.loadFile(path.join(__dirname, 'renderer', 'mini-tool.html'));
  /* 【tmwobnow8】"默认不常驻"：global 档**失焦就收起**（划词弹出来 → 点别处自动消失）。
   * 【assistant 改 2026-11-25】老板明确：**置顶锁 = 别让它被点走**。
   * 原实现"锁只管 z 序、不管留不留"⇒ 锁上了点别处栏照样消失（老板实测报障）。
   * 现在改成：**锁上（pinned=true）⇒ 失焦不收起**；只有没锁时才按原逻辑收起。 */
  miniWin.on('blur', () => {
    try {
      if (scope !== 'global') return;
      if (!miniWin || miniWin.isDestroyed()) return;
      /* ② 气泡阶段：失焦即收，**无视置顶锁**（老板：气泡不许因为 pinned 挂着） */
      if (curStage === 'bubble') { if (miniWin.isVisible()) { miniWin.hide(); barFromButton = false; log('气泡失焦 ⇒ 立刻收起（无视置顶锁）'); } return; }
      if (pinned) { log('失焦 ⇒ 保持显示（已锁定）'); return; }
      if (miniWin.isVisible()) { miniWin.hide(); barFromButton = false; log('失焦 ⇒ 收起（划词时再出现）'); }
    } catch (e) { }
  });
  /* 列表与栏同进退：栏一藏，列表立刻收 */
  miniWin.on('hide', () => { try { if (listWin && !listWin.isDestroyed() && listWin.isVisible()) { listWin.hide(); log('栏已隐藏 ⇒ 对话列表一起收'); } } catch (e) { } });
  miniWin.on('closed', () => { miniWin = null; });
  miniWin.once('ready-to-show', () => { placeNearCursor(miniWin); });
  /* 【tmwobnow8】手动拖大小：把新尺寸告诉页面，让内部布局跟着重排（今天修过"改高后 UI 不重排"） */
  miniWin.on('resized', () => {
    try { const b = miniWin.getBounds(); miniWin.webContents.send('mini:resized', b); } catch (e) { }
  });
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

/* 【tmwoegmu8】两级高度：一级气泡只装一行两个按钮；二级对话窗用既有展开高度。 */
const HEIGHT_BUBBLE = 52;

/* ---------------- 气泡"点外面就收"的看门狗 ---------------- */
let bubbleWatchTimer = null;
let bubbleShownAt = 0;
let fgAtShow = 0;
let u32key = null;
let u32cursor = null;
let u32fg = null;
function u32keyOf(vk) {
  try {
    if (!u32key) {
      const koffi = require("./vendor/dsh/app/node_modules/koffi");
      u32key = koffi.load("user32.dll").func("short __stdcall GetAsyncKeyState(int vk)");
    }
    return u32key(vk) & 0xFFFF;
  } catch (e) { return 0; }
}
function ptInBar() {
  try {
    if (!u32cursor) {
      const koffi = require("./vendor/dsh/app/node_modules/koffi");
      const POINT = koffi.struct("POINT", { x: "int32", y: "int32" });
      u32cursor = { fn: koffi.load("user32.dll").func("bool __stdcall GetCursorPos(_Out_ POINT *p)"), POINT: POINT };
    }
    const pt = { x: 0, y: 0 };
    u32cursor.fn(pt);
    const b = miniWin.getBounds();
    return pt.x >= b.x && pt.x <= b.x + b.width && pt.y >= b.y && pt.y <= b.y + b.height;
  } catch (e) { return false; }
}
function fgHwndOf() {
  try {
    if (!u32fg) {
      const koffi = require("./vendor/dsh/app/node_modules/koffi");
      const user32 = koffi.load("user32.dll");
      u32fg = user32.func("void * __stdcall GetForegroundWindow()");
    }
    return Number(koffiAddr(u32fg()));
  } catch (e) { return 0; }
}
function koffiAddr(p) { try { const koffi = require("./vendor/dsh/app/node_modules/koffi"); return koffi.address(p); } catch (e) { return 0; } }
function barHwndNum() {
  try { const b = miniWin.getNativeWindowHandle(); return b.length >= 8 ? Number(b.readBigUInt64LE(0)) : Number(b.readUInt32LE(0)); } catch (e) { return 0; }
}
function stopBubbleWatch() { if (bubbleWatchTimer) { clearInterval(bubbleWatchTimer); bubbleWatchTimer = null; } }
function startBubbleWatch() {
  stopBubbleWatch();
  bubbleShownAt = Date.now();
  fgAtShow = fgHwndOf();
  bubbleWatchTimer = setInterval(function () {
    try {
      if (!miniWin || miniWin.isDestroyed() || !miniWin.isVisible()) return stopBubbleWatch();
      if (curStage !== "bubble" && pinned) return stopBubbleWatch();   /* 对话窗且已锁定 ⇒ 不看了 */
      const down = (u32keyOf(0x01) & 0x8000) !== 0;
      const fgNow = fgHwndOf();
      const fgChanged = !!fgAtShow && !!fgNow && fgNow !== fgAtShow;
      if ((down || fgChanged) && Date.now() - bubbleShownAt > 350 && !ptInBar()) {
        miniWin.hide(); barFromButton = false; stopBubbleWatch();
        log("气泡：检测到鼠标按下 ⇒ 立刻收起（无视置顶锁）");
      }
    } catch (e) { stopBubbleWatch(); }
  }, 120);
}
function setStageSize(stage) {
  if (!miniWin || miniWin.isDestroyed()) return null;
  curStage = (stage === 'bubble') ? 'bubble' : 'dialog';
  /* ① 气泡阶段不真置顶（哪怕 pinned 开着）；回到对话窗按 pinned 恢复 */
  try {
    if (curStage === 'bubble') { miniWin.setAlwaysOnTop(false); startBubbleWatch(); log('气泡阶段 ⇒ alwaysOnTop=false（临时条，不做真置顶）'); }
    else { stopBubbleWatch(); applyPin(); reinforceTopmost(); log('对话窗阶段 ⇒ 置顶按 pinned=' + pinned); }
  } catch (e) { }
  const b = miniWin.getBounds();
  const h = stage === 'bubble' ? HEIGHT_BUBBLE : Math.max(HEIGHT_EXPANDED, Math.min(b.height || HEIGHT_EXPANDED, 640));
  const next = { x: b.x, y: b.y, width: b.width, height: h };
  /* 气泡贴光标上方，但高度变了 ⇒ 保持"底边不动"，视觉上不跳 */
  if (stage === 'bubble') next.y = b.y + (b.height - h);
  try { miniWin.setBounds(next); } catch (e) { }
  return next;
}

/* 【tmwoegmu8】「显示侧栏」= 鼠标悬浮时在**对话窗外部**（左侧）弹出内置 DSH 的对话列表。
 * 为什么另开一个小窗而不是画进对话窗：老板明确"列表不要显示在对话窗口内"，
 * 而一个窗口内的浮层一旦超出边界就被裁掉 ⇒ 只能用一个贴边的小窗（不改对话窗自身的尺寸）。 */
let listWin = null;
function showSessionList(anchor) {
  try {
    const b = (anchor && anchor.getBounds) ? anchor.getBounds() : (miniWin ? miniWin.getBounds() : null);
    const wa = screen.getDisplayNearestPoint({ x: b ? b.x : 0, y: b ? b.y : 0 }).workArea;
    const W = 260, H = 320;
    if (!listWin || listWin.isDestroyed()) {
      listWin = new BrowserWindow({
        width: W, height: H, frame: false, transparent: true, resizable: false, movable: false,
        skipTaskbar: true, show: false, alwaysOnTop: true, focusable: false, hasShadow: true,
        webPreferences: { preload: path.join(__dirname, 'preload-mini.js'), contextIsolation: true, nodeIntegration: false, sandbox: false }
      });
      try { listWin.setMenu(null); } catch (e) { }
      listWin.loadFile(path.join(__dirname, 'renderer', 'dsh-session-list.html'));
      listWin.on('closed', () => { listWin = null; });
      listWin.once('ready-to-show', () => { try { listWin.showInactive(); } catch (e) { } });
    }
    /* 贴在对话窗**左外侧**（放不下就右侧），顶边与对话窗对齐 */
    let x = b ? (b.x - W - 8) : 100;
    if (x < wa.x + 4) x = b ? Math.min(wa.x + wa.width - W - 4, b.x + b.width + 8) : 100;
    const y = Math.max(wa.y + 4, Math.min(b ? b.y : 100, wa.y + wa.height - H - 4));
    if (listWin && !listWin.isDestroyed()) {
      listWin.setBounds({ x: Math.round(x), y: Math.round(y), width: W, height: H });
      try { if (!listWin.isVisible()) listWin.showInactive(); } catch (e) { }
    }
    return { ok: true, bounds: { x: Math.round(x), y: Math.round(y), width: W, height: H } };
  } catch (e) { log('对话列表弹出失败：' + ((e && e.message) || e)); return { ok: false, error: String((e && e.message) || e) }; }
}
function hideSessionList() {
  try { if (listWin && !listWin.isDestroyed() && listWin.isVisible()) listWin.hide(); } catch (e) { }
  return true;
}

function attach(payload) {
  try {
    shownByContext = true;   /* 最先置真：别让"应用在前台就藏栏"在建窗与显窗之间吃掉它 */
    /* tmwn6drpf 冷启动路径：选中节点/划词时窗口往往还没建（热键才是第一次入口）。
     * 这里按 scope 规则先唤出来；scope=off 时**不弹**（用户关掉了这个工具）。 */
    if (!miniWin || (miniWin.isDestroyed && miniWin.isDestroyed())) {
      if (scope === "off") return { ok: false, reason: "scope-off" };
      /* 划词/选中冷启动：app 档也要出气泡 ⇒ fromSelection 建窗，且不看 appHasFocus */
      let w = null;
      try {
        const win0 = createMiniTool({ fromSelection: true });
        if (win0) {
          try { placeNearCursor(win0); } catch (e) { }
          try { win0.showInactive(); } catch (e) { try { win0.show(); } catch (e2) { } }
          w = win0;
        }
      } catch (e) { }
      if (!w) w = showMiniTool();
      if (!w) return { ok: false, reason: "no-window" };
    }
    if (!miniWin || (miniWin.isDestroyed && miniWin.isDestroyed())) return { ok: false, reason: "no-window" };
    shownByContext = true;   // 显式上下文（选中/划词/投放）⇒ 不许被"应用在前台就隐藏"吃掉
    try { if (!miniWin.isVisible()) miniWin.showInactive(); } catch (e) { try { miniWin.show(); } catch (e2) { /* 平台差异 */ } }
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
  try {
    const f = require("electron").BrowserWindow.getFocusedWindow();
    if (!f) return false;
    /* 小窗是"全局延伸栏"，它自己有焦点不等于"应用在前台"——否则栏会把自己隐藏掉（实测 bug） */
    if (miniWin && !miniWin.isDestroyed() && f.id === miniWin.id) return false;
    return true;
  } catch (e) { return false; }
}
function hideForBuiltIn() {
  if (!miniWin || miniWin.isDestroyed()) return false;
  /* 显式上下文唤起的窗口不藏：用户刚选中的东西就得看得见 */
  if (shownByContext) return false;
  hiddenForBuiltIn = true;
  try { if (miniWin.isVisible()) miniWin.hide(); } catch (e) { }
  return true;
}
function reshowForExtension() {
  if (!miniWin || miniWin.isDestroyed()) return false;
  shownByContext = false;   // 延伸模式：回到"去重"口径
  if (scope !== 'global') return false;      /* app 档 / off 档在应用外也不露 */
  if (appHasFocus()) return false;
  hiddenForBuiltIn = false;
  try { miniWin.showInactive(); } catch (e) { try { miniWin.show(); } catch (e2) { } }   /* showInactive：不抢焦点 */
  return true;
}

/* tmwn84hdr 全局划词的落地那一半：剪贴板监听。
 *  老板要的是"在别的应用里划词也弹"。真正的"选中"只有系统级鼠标钩子/无障碍 API 才看得见，
 *  本工程不装那类全局钩子（那会牵扯权限与稳定性）⇒ 退一步：**剪贴板一变**（Ctrl+C / 右键复制）
 *  且**应用不在前台**、作用域是 global 时，把这段文字作为上下文推给小窗（showInactive，不抢焦点）。
 *  限制（如实写）：只是"划词不复制"时它看不见 —— 那需要全局钩子，是另一个决定。 */
let clipWatchTimer = null;
/** 读剪贴板：**这个 Electron 里 readText() 可能返回 Promise**（实测），所以两种都要吃。 */
function readClipText() {
  try {
    const v = clipboard.readText();
    return (v && typeof v.then === "function") ? v : Promise.resolve(String(v == null ? "" : v));
  } catch (e) { return Promise.resolve(""); }
}
let clipLastText = "";
let clipInited = false;   // 第一拍读到的值当基线，之后才比较变化（避免初始化竞态）
/** 【tmwnbcq44】按作用域启停监听：只有 global 档才轮询剪贴板。
 *  理由（老板要求）：关掉热键 / 选"仅应用内部"时，后台**不许**还在读剪贴板。 */
function syncClipboardWatch() {
  const want = scope === 'global' && hotkeyEnabled === true;
  if (want) { startClipboardWatch(); return true; }
  if (clipWatchTimer) {
    try { clearInterval(clipWatchTimer); } catch (e) { }
    clipWatchTimer = null;
    clipInited = false;       /* 下次（回到 global）重新取基线，避免拿旧值当"刚变化" */
    log('剪贴板监听已停止（作用域=' + scope + '）');
  }
  return false;
}

/** tmwoeur5v：系统级"选中文字"事件源（Windows / UIA）。
 *  为什么不是轮询：UIA 的 TextSelectionChanged 是**事件驱动**的（`tools/sel-hook.ps1` 里订阅），
 *  常驻的是一个 `Application::Run()` 消息泵进程，空闲时 CPU ≈ 0。
 *  隐私：只把文字交给 `attach()`（内存里），**不写盘、不打日志、不进统计**。
 *  档位：只有 `global` 起这个子进程；`app`/`off` 连同它一起停（语义与外部划词一致）。 */
let uiaProc = null;
let uiaLast = "";
/* helper 报过 ready 的 pid 集合（停的时候逐个杀，防历史遗留） */
const uiaPids = new Set();
function stopUiaHook() {
  if (!SEL_HOOK_ENABLED) return;
  /* Shell.Application 拉起时 uiaProc 是短命的 spawner，杀它杀不到真正的 helper ⇒
   * helper 自己把 pid 写进 sel-hook.pid，这里按 pid 精确停掉（否则 app/off 档还留着它 == 越界）。 */
  try {
    const pidFile = require("path").join(require("electron").app.getPath("userData"), "tmp-uia", "sel-hook.pid");
    const hp = parseInt(require("fs").readFileSync(pidFile, "utf8").trim(), 10);
    if (hp > 0) { process.kill(hp); log("[uia] 已停 helper pid=" + hp); }
    try { require("fs").unlinkSync(pidFile); } catch (e) { /* 已删 */ }
  } catch (e) { /* 没有 pid 文件 = 没在跑 */ }
  /* 停旗：helper 每 500ms 看一眼，看到就自己退出（进程枚举在受限上下文里看不见外部进程） */
  try {
    if (scope !== "global") {
      const flag = require("path").join(require("electron").app.getPath("userData"), "tmp-uia", "sel-hook.stop");
      require("fs").writeFileSync(flag, String(Date.now()));
      log("[uia] 已写停旗（helper 会自己退出）");
    }
  } catch (e) { /* 写不了就靠 pid 文件 */ }

  /* 兜底：按 outFile 全杀（连历史遗留一起清），保证 app/off 档真的 0 个 */
  try {
    const stoppedOutFile = require("path").join(require("electron").app.getPath("userData"), "tmp-uia", "sel-hook.out");
    killHelpersFor(stoppedOutFile);
  } catch (e) { /* userData 取不到就跳过 */ }
  for (const pid of uiaPids) { try { process.kill(pid); log("[uia] 已停 helper pid=" + pid); } catch (e) { /* 已退 */ } }
  uiaPids.clear();
  if (!uiaProc) return;
  try { uiaProc.kill(); } catch (e) { /* 已经退了 */ }
  uiaProc = null;
  /* 钩子停了就把无障碍支持关回去（不做无谓的性能让价） */
  try { const _app = require("electron").app; if (_app && typeof _app.setAccessibilitySupportEnabled === "function") _app.setAccessibilitySupportEnabled(false); } catch (e) { /* 忽略 */ }
}
/* tmwoeur5v：helper 的输出通道。为什么不是 stdout：`cmd /c start /b` 起出来的子进程在 `cmd` 退出后
 * stdout 管道就被关掉（实测进程随之消失），而**文件通道**不受影响；同时它也让 app 侧只读不写。 */
let uiaTail = { pos: 0 };
function startFileTail(file) {
  uiaTail = { pos: 0 };
  let _tickN = 0;
  const tick = () => {
    _tickN++;
    if (_tickN % 20 === 0) log("[uia] tail tick#" + _tickN);
    /* 不按 uiaProc 门控：cmd 拉起器会先退出、helper 还在跑，按进程句柄门控会永久停读 */
    try {
      const st = fs.statSync(file);
      /* 文件被重新建过（size 比读指针小）⇒ 指针归零，否则永远读不到后续行 */
      if (st.size < uiaTail.pos) { uiaTail.pos = 0; log("[uia] 输出文件被截断 ⇒ 读指针归零"); }
      if (st.size <= uiaTail.pos) return;
      const fd = fs.openSync(file, "r");
      const len = st.size - uiaTail.pos;
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, uiaTail.pos);
      fs.closeSync(fd);
      uiaTail.pos = st.size;
      log("[uia] tail 读到 " + len + " 字节");
      String(buf).split("\n").forEach((line) => { if (line.trim()) handleUiaLine(line.trim()); });
    } catch (e) { /* 文件还没建 */ }
  };
  if (uiaTail.timer) clearInterval(uiaTail.timer);
  uiaTail.timer = setInterval(tick, 300);
  if (uiaTail.timer.unref) uiaTail.timer.unref();
}

function handleUiaLine(line) {
  let msg = null;
  try { msg = JSON.parse(line); } catch (e) { return; }
  if (!msg) return;
  if (msg.t === 'already-running' || msg.t === 'mutex-stale') { log('[uia] ' + line); return; }
  if (msg.t === 'env' || msg.t === 'ready') { log('[uia] ' + line); if (msg.t === 'ready' && msg.pid) uiaPids.add(Number(msg.pid)); return; }
  if (msg.t === 'gesture') {
    /* 菜单先弹、取词后做：手势一落就先把栏亮出来（内容等 sel 到了再补） */
    try { attach({ label: '正在读取选中内容…', brief: '', from: 'uia-gesture' }); } catch (e) { /* 忽略 */ }
    log('[uia] 手势落下 ⇒ 先亮栏');
    return;
  }
  if (msg.t === 'skip') { log('[uia] 钩子收到松手（没读到选区）'); return; }
  if (msg.t !== 'sel') return;
  const text = String(msg.text || "").replace(/\s+/g, " ").trim().slice(0, 800);
  log("[uia] 收到选区 " + text.length + " 字（内容不入日志）");
  /* 去重键要带 rect：同一段文字在不同位置被选中是两次不同的事件（之前只比文字，会把第二次吞掉） */
  const rk = msg.rect ? (msg.rect.left + "," + msg.rect.top) : "-";
  const key = text + "|" + rk;
  if (text.length < 2) return;
  if (key === uiaLast) { log("[uia] 同选区重复 ⇒ 忽略（不再写第二遍）"); return; }
  uiaLast = key;
  if (scope !== "global") return;          // 档位：只有全局档响应外部选中
  try { attach({ label: "系统选中 · " + text.slice(0, 20),
    brief: "【系统级选中（任意应用，没有节点来源）】\n" + text, from: "uia" }); } catch (e) { /* 忽略 */ }
  /* attach 之后窗口才存在 ⇒ 摆位放这里（否则 miniWin 还是 null） */
  /* 延后一点再摆位：attach 之后窗口还有一次"按光标摆"的异步步骤，早摆会被它盖掉 */
  try { if (msg.rect) setTimeout(function(){ try { if (miniWin && !miniWin.isDestroyed()) placeNearRect(miniWin, msg.rect); } catch (e) { /* 忽略 */ } }, 150); } catch (e) { /* 忽略 */ }
}

/** 杀掉"命令行里带 sel-hook.ps1 且带这个 outFile"的 helper（历史遗留 + 兜底停止都走它）。
 *  注意 -like 的参数必须整体加括号：`-like "*" + x + "*"` 在 PowerShell 里会被解析成 (-like "*") + x + "*"。 */
function killHelpersFor(outFile) {
  if (!outFile) return;
  try {
    const dir = require("path").dirname(outFile);
    const spec = require("path").join(dir, "kill-spec.txt");
    require("fs").writeFileSync(spec, outFile);
    /* 用 -File 跑一段临时脚本：命令里不拼引号，稳定得多 */
    const killer = require("path").join(dir, "kill-helpers.ps1");
    const psBody = [
      "$all = @(Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\")",
      "Write-Output (\"TOTAL=\" + $all.Count)",
      "$ids = $all | Where-Object { $_.CommandLine -like '*sel-hook.ps1*' } | ForEach-Object { $_.ProcessId }",
      "Write-Output (\"IDS=\" + ($ids -join ','))"
    ].join("\n");
    require("fs").writeFileSync(killer, psBody, { encoding: "utf8" });
    const child = require("child_process").spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", killer], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let buf = "";
    child.stdout.on("data", (d) => { buf += String(d); });
    child.stderr.on("data", (d) => { log("[uia] 清理脚本报错：" + String(d).slice(0, 120)); });
    child.on("close", () => {
      const total = (buf.match(/TOTAL=(\d+)/) || [])[1] || "?";
      const idStr = (buf.match(/IDS=([0-9,]*)/) || [])[1] || "";
      const ids = idStr.split(",").map((x) => parseInt(x, 10)).filter((n) => n > 0);
      log("[uia] 兜底清理：powershell 总数=" + total + " 命中=" + ids.length + " " + JSON.stringify(ids));
      for (const id of ids) { try { process.kill(id); log("[uia] 已停历史 helper pid=" + id); } catch (e) { log("[uia] 停 " + id + " 失败：" + e.message); } }
    });
  } catch (e) { log("[uia] 清理异常：" + ((e && e.message) || e)); }
}

function startUiaHook() {
  if (!SEL_HOOK_ENABLED) return;
  log("[uia] 尝试启动（scope=" + scope + " platform=" + process.platform + "）");
  /* 闸门放在函数内部：不管谁调，app/off 档都不许起 helper（之前只在 applyScope 里判，别处调就漏） */
  /* 以**落盘的档位**为准：内存里的 scope 可能还在旧值上（切档瞬间被别处再调一次就漏） */
  try {
    const raw = JSON.parse(fs.readFileSync(SCOPE_FILE(), "utf8"));
    if (raw && raw.scope && raw.scope !== "global") { log("[uia] 落盘的档位=" + raw.scope + "，不起 helper"); return; }
  } catch (e) { /* 没文件就用内存值 */ }
  if (scope !== "global") { log("[uia] 非 global 档（" + scope + "），不起 helper"); return; }
  if (uiaProc || process.platform !== "win32") { log("[uia] 跳过（已有进程或非 win32）"); return; }
  try { const _app = require("electron").app; if (_app && typeof _app.setAccessibilitySupportEnabled === "function") { _app.setAccessibilitySupportEnabled(true); } } catch (e) { /* 忽略 */ }
  try {
    const path = require("path");
    const exe = path.join(__dirname, "tools", "sel-hook.ps1");
    const dir = path.join(require("electron").app.getPath("userData"), "tmp-uia");
    try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { /* 已存在 */ }
    const outFile = path.join(dir, "sel-hook.out");
    try { require("fs").unlinkSync(path.join(dir, "sel-hook.stop")); } catch (e) { /* 没有停旗 */ }
    killHelpersFor(outFile);

    /* 单实例守卫：pid 文件里的 helper 还活着就不再拉第二个 */
    try {
      const hp = parseInt(fs.readFileSync(path.join(dir, "sel-hook.pid"), "utf8").trim(), 10);
      if (hp > 0) {
        const alive = require("child_process").spawnSync("powershell", ["-NoProfile", "-Command", "(Get-Process -Id " + hp + " -ErrorAction SilentlyContinue) -ne $null"], { encoding: "utf8" });
        if (String(alive.stdout || "").trim().toLowerCase() === "true") { log("[uia] 已有 helper 在跑 pid=" + hp + "，不再拉起"); return; }
      }
    } catch (e) { /* 没有 pid 文件 */ }
    /* 只在文件不存在时创建：每次启动都清空会把正在写的行冲掉（实测导致 tail 反复重置） */
    try { fs.writeFileSync(outFile, "", { flag: "a" }); } catch (e) { /* 写不动就换 stdout */ }
    const env = Object.assign({}, process.env, { TEMP: dir, TMP: dir, MM_PARENT_PID: String(process.pid), MM_OUT_FILE: outFile });
    /* 起法：Shell.Application 代拉（app 进程里 WMI Create 被拒；这条不抢前台、不新开窗口） */
    const spawner = require("path").join(__dirname, "tools", "spawn-helper.ps1");
    uiaProc = require("child_process").spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", spawner, "-Exe", exe, "-OutFile", outFile, "-ParentPid", String(process.pid)], {
      windowsHide: true, stdio: ["ignore", "pipe", "pipe"], detached: false });
    uiaProc.stdout.on("data", (d) => log("[uia] spawner 输出 " + String(d).trim().slice(0, 200)));
    uiaProc.stderr.on("data", (d) => log("[uia] spawner 错误 " + String(d).trim().slice(0, 200)));
    uiaProc.on("exit", () => { uiaProc = null; log("[uia] 拉起器退出（下次仍可重新拉起）"); });
    startFileTail(outFile);
  } catch (e) { uiaProc = null; log("[uia] 启动失败：" + ((e && e.message) || e)); }
}
function startClipboardWatch() {
  if (clipWatchTimer) return;
  /* 基线由第一拍决定（不在这里抢先读：异步读会与"用户刚复制"竞态） */
  log("剪贴板监听已启动（间隔 800ms，作用域=" + scope + "）");
  clipWatchTimer = setInterval(function () {
    readClipText().then(function (t) {
      if (!clipInited) { clipLastText = t; clipInited = true; return; }


      if (!t) return;
      if (t === clipLastText) return;
      clipLastText = t;
      log("剪贴板变化: " + t.slice(0, 20) + " ｜appHasFocus=" + appHasFocus() + " ｜scope=" + scope);
      if (scope !== "global") return;          // app/off 档：应用外不露
      if (appHasFocus()) {
        log("剪贴板变了但应用在前台 ⇒ 交给内置那条（不重复弹）");
        return;
      }
      const text = t.replace(/\s+/g, " ").trim().slice(0, 800);
      if (text.length < 2) return;
      log("全局划词（剪贴板变化）⇒ 唤起延伸栏: " + text.slice(0, 24));
      /* tmwnaj2c8：**全局划词不伪造来源**（老板 16:3x：内部要带节点，全局没有）。
       * 这里显式写"来自其它应用、没有节点来源"，让小窗与提示词都看得出来这不是某个节点的内容。 */
      attach({ label: "全局划词 · " + text.slice(0, 20),
        brief: "【全局划词（来自其它应用，没有节点来源）】\n" + text,
        from: "clipboard" });
    }).catch(function () { /* 单次读失败不影响下一拍 */ });
  }, 800);
  if (clipWatchTimer.unref) clipWatchTimer.unref();
}

/* 圆钮点击专用：开小窗但**不抢焦点**（showInactive）。等价于 showMiniTool 去掉 show/focus。 */
/* 点击圆钮 ⇒ 用**同一个**小窗（同一套 UI）摆在圆钮旁边，并置顶 */
function showBarNearButton(reason) {
  /* 再点一次 = 关（只关"圆钮自己开的"那扇；划词/热键开的栏不受影响） */
  if (barFromButton && miniWin && !miniWin.isDestroyed() && miniWin.isVisible()) {
    try { miniWin.hide(); } catch (e) { }
    barFromButton = false;
    log("圆钮再点一次 ⇒ 栏已收起");
    return null;
  }
  const win = createMiniTool({ forButton: true });
  if (!win) { log("圆钮点击：小窗造不出来（scope=" + scope + "）"); return null; }
  const b = (floatWin && !floatWin.isDestroyed()) ? floatWin.getBounds() : null;
  if (b) {
    try {
      /* 栏贴着圆钮：优先放上方 8px，水平对齐圆钮中心；上方空间不够就放下方 */
      const bb = win.getBounds();
      const gap = 8;
      let bx = Math.round(b.x + b.width / 2 - bb.width / 2);
      let by = Math.round(b.y - bb.height - gap);
      const wa0 = require("electron").screen.getDisplayNearestPoint({ x: b.x, y: b.y }).workArea;
      /* 【tmwt1ye5c · assistant 补】app 档"只在应用内部"：栏的可用区域 = 屏幕工作区 ∩ 主窗矩形。
       * 之前只夹工作区 ⇒ 主窗小于屏幕时，app 档的栏会摆到应用窗口外面去（违反档位口径）。 */
      let wa = wa0;
      if (scope === "app") {
        try {
          /* 本模块没有 main 引用 ⇒ 从窗口列表里挑主窗（排除圆钮与这个小窗自身） */
          const _all = require("electron").BrowserWindow.getAllWindows().filter(function (w) {
            return w && !w.isDestroyed() && w !== floatWin && w !== win;
          });
          const mw = _all.length ? _all[0].getBounds() : null;
          if (mw) {
            const ix = Math.max(wa0.x, mw.x), iy = Math.max(wa0.y, mw.y);
            const ir = Math.min(wa0.x + wa0.width, mw.x + mw.width);
            const ib = Math.min(wa0.y + wa0.height, mw.y + mw.height);
            if (ir - ix >= bb.width && ib - iy >= bb.height) { wa = { x: ix, y: iy, width: ir - ix, height: ib - iy }; }
            else { wa = { x: ix, y: iy, width: Math.max(bb.width, ir - ix), height: Math.max(bb.height, ib - iy) }; }
          }
        } catch (e) { /* 拿不到主窗就退回工作区 */ }
      }
      if (by < wa.y + 4) by = Math.round(b.y + b.height + gap);
      bx = Math.max(wa.x + 4, Math.min(bx, wa.x + wa.width - bb.width - 4));
      by = Math.max(wa.y + 4, Math.min(by, wa.y + wa.height - bb.height - 4));
      win.setBounds({ x: bx, y: by, width: bb.width, height: bb.height });
    } catch (e) { try { placeNearRect(win, { left: b.x, top: b.y, right: b.x + b.width, bottom: b.y + b.height }); } catch (e2) { } }
  }
  else { try { placeNearCursor(win); } catch (e) { } }
  barFromButton = true;
  /* 【tmwuhpvpu】从圆钮打开的栏：默认**展开**（不是 40 的折叠态），高度用调高后的 HEIGHT_EXPANDED */
  try {
    const cur = win.getBounds();
    const wa2 = require("electron").screen.getDisplayNearestPoint({ x: cur.x, y: cur.y }).workArea;
    let h2 = HEIGHT_EXPANDED;
    if (cur.y + h2 > wa2.y + wa2.height - 4) { h2 = Math.max(60, wa2.y + wa2.height - 4 - cur.y); }
    /* 高度变了要重摆：优先贴按钮上方 8px，放不下摆下方，横向仍居中对齐按钮 */
    const fb = (floatWin && !floatWin.isDestroyed()) ? floatWin.getBounds() : null;
    let ny = cur.y;
    if (fb) {
      ny = fb.y - h2 - 8;
      if (ny < wa2.y + 4) ny = fb.y + fb.height + 8;
      const nx = Math.round(fb.x + fb.width / 2 - cur.width / 2);
      cur.x = Math.max(wa2.x + 4, Math.min(nx, wa2.x + wa2.width - cur.width - 4));
      if (ny + h2 > wa2.y + wa2.height - 4) ny = Math.max(wa2.y + 4, wa2.y + wa2.height - 4 - h2);
      if (ny < wa2.y + 4) ny = wa2.y + 4;
    }
    win.setBounds({ x: cur.x, y: ny, width: cur.width, height: h2 });
    /* 【assistant 改 2026-11-25】圆钮打开的是**对话窗**，不是划词气泡。
     * ⚠️ 不能用 window.mini.setStage：那只是"通知主进程调高度"的 IPC，**不改页面 UI**；
     * 页面 UI 的唯一入口是 mini-tool.html 里 `window.MMAskPanel.mount()` 返回的 panel。
     * 之前这里调错对象 ⇒ 页面一直停在 'bubble'（实测圆钮点开只剩「解释/问一问」+ 一片白）。 */
    win.webContents.executeJavaScript("document.body.classList.remove('collapsed'); true").catch(function () { });
    win.webContents.executeJavaScript(
      "try{ var el=document.getElementById('panel'); var p=el&&el.__askPanel; if(p&&typeof p.setStage==='function'){ p.setStage('dialog'); } }catch(e){}; true"
    ).catch(function () { });
    curStage = 'dialog';
    log("圆钮开栏 ⇒ 默认展开：高度=" + h2 + "（HEIGHT_EXPANDED=" + HEIGHT_EXPANDED + "），stage=dialog");
  } catch (e) { log("圆钮开栏展开失败：" + ((e && e.message) || e)); }
  /* 按 pinned 走：锁开才置顶（关着就别抢 z 序，让用户能把它盖住） */
  try {
    if (pinned) { try { win.setAlwaysOnTop(true, "floating"); } catch (e) { win.setAlwaysOnTop(true); } }
    else { win.setAlwaysOnTop(false); }
  } catch (e) { }
  try { win.showInactive(); } catch (e) { try { win.show(); } catch (e2) { } }
  try { win.moveTop(); } catch (e) { }
  try { reinforceTopmost(); } catch (e) { }
  try { if (!pinned) startBubbleWatch(); } catch (e) { }
  try { const bbF = win.getBounds(); const fbF = (floatWin && !floatWin.isDestroyed()) ? floatWin.getBounds() : null; log("圆钮点击 ⇒ 栏最终几何：按钮 " + JSON.stringify(fbF) + " ⇒ 栏 " + JSON.stringify(bbF) + "（pinned=" + pinned + "）"); } catch (e) { }
  try { const bb = win.getBounds(); const mr2 = mainAppRect(); log("圆钮点击 ⇒ 栏在圆钮旁：按钮 " + JSON.stringify(b) + " ⇒ 栏 " + JSON.stringify(bb) + "（scope=" + scope + "，主窗=" + JSON.stringify(mr2) + "，reason=" + (reason || "") + "）"); } catch (e) { }
  return win;
}
function showMiniToolInactive(reason) {
  if (scope === "off") { log("作用域=off：圆钮点击不弹小窗"); return null; }
  const win = createMiniTool();
  if (!win) return null;
  try { placeNearRect ? placeNearRect(win, { left: 0, top: 0, right: 0, bottom: 0 }) : placeNearCursor(win); } catch (e) { try { placeNearCursor(win); } catch (e2) { } }
  try { win.showInactive(); } catch (e) { try { win.show(); } catch (e2) { } }
  try { win.moveTop(); } catch (e) { }
  log("圆钮点击 ⇒ 小窗已弹出（showInactive，不抢焦点，reason=" + (reason || "") + "）");
  return win;
}
function showMiniTool() {
  /* 【tmwmxrpnz】off 档：热键也不弹（否则"关闭"形同虚设） */
  if (scope === 'off') { log('作用域=off：不显示（可在「视图 ▸ 悬浮 AI 工具栏」改回）'); return null; }
  /* 【tmwn7319v】应用在前台 ⇒ 用**内置那条**，不额外开窗（老板截图里"两条并存"就是这个） */
  if (appHasFocus()) { log('应用在前台：用内置悬浮栏，不显示全局小窗'); return null; }
  const win = createMiniTool();
  if (!win) return null;      /* 【tmwnbk4pu】app 档：造不出来就不往下走（不抛异常、不静默弹别的） */
  placeNearCursor(win);
  win.show();
  win.focus();
  try { win.moveTop(); } catch (e) { /* 忽略 */ }
  return win;
}

/* 【tmwnaj6kc】三档都要有**确定的行为**（老板 2026-11-19 问的"只开内部会怎么样"）：
 *   global：应用外 = 全局小窗；应用内 = 内置那条（页面里的画布工具条，不是第二个窗口）
 *   app   ：只用内置那条；全局小窗从不出现
 *   off   ：热键不产生任何悬浮栏（画布工具条仍随选中出现，那是画布功能，不归本档管）
 * ⇒ 应用在前台时热键**交给渲染层的内置那条**（发 mini:open-inline 通知页面），不留"按了没反应"的死角。 */
function openInlineBar(reason) {
  try {
    const wins = require("electron").BrowserWindow.getAllWindows().filter(function (w) { return !w.isDestroyed(); });
    const target = require("electron").BrowserWindow.getFocusedWindow() || wins[0];
    if (!target) return false;
    target.webContents.send("mini:open-inline", { reason: String(reason || "hotkey"), scope: scope });
    return true;
  } catch (e) { log("打开内置悬浮栏失败：" + ((e && e.message) || e)); return false; }
}

function toggleMiniTool() {
  /* 【tmwnbk4pu】总开关关掉 ⇒ **三档下热键都不响应**（不弹、不开窗、不唤面板） */
  if (hotkeyEnabled !== true) { log('热键总开关=关：不响应'); return false; }
  if (scope === "off") { log("作用域=off：热键不显示（可在视图 ▸ 悬浮 AI 工具栏改回）"); return false; }
  /* 【tmwnbk4pu】方案 B：**仅应用内部**档，热键只唤出内置面板，永不创建独立小窗 */
  if (scope === "app") {
    const r = openInlineBar("hotkey-app-scope");
    log("作用域=app：只唤出内置悬浮栏 ⇒ " + r + "（不创建独立小窗）");
    return r;
  }
  /* 全局档：应用在前台用内置那条（去重），切出去才用独立小窗 */
  if (appHasFocus()) {
    const r = openInlineBar("hotkey");
    log("应用在前台：交给内置悬浮栏 ⇒ " + r);
    return r;
  }
  const win = createMiniTool();
  if (!win) return false;
  if (win.isVisible() && win.isFocused()) { win.hide(); return false; }
  showMiniTool();
  return true;
}

/* 【tmwnbk4pu】老板拍板**方案 B**（2026-11-19 17:0x）：热键在 app 档**保留可用**，
 * 只是作用变成"唤出应用内那条面板"；总开关只管响不响应，档位只管唤出谁：
 *   global ⇒ 应用内=内置面板 / 应用外=独立小窗
 *   app    ⇒ 一律内置面板（**永不创建小窗**）
 *   off    ⇒ 热键不响应（不注册）
 * （A 方案"app 档注销热键"已按老板要求改回，别再加回去。） */
function hotkeyShouldBeActive() { return hotkeyEnabled === true && (scope === 'global' || scope === 'app'); }

/** 按当前偏好对齐热键注册状态（幂等；开关/作用域变化都调它） */
function syncHotkey() {
  try {
    if (hotkeyShouldBeActive()) {
      if (globalShortcut.isRegistered(HOTKEY)) { registered = true; return true; }
      registered = globalShortcut.register(HOTKEY, () => { toggleMiniTool(); });
      log('注册快捷键 ' + HOTKEY + ' ⇒ ' + registered);
      return registered;
    }
    if (globalShortcut.isRegistered(HOTKEY)) globalShortcut.unregister(HOTKEY);
    registered = false;
    log('快捷键已注销（' + (hotkeyEnabled ? '作用域=' + scope : '热键开关=关') + '）');
    return false;
  } catch (e) { log('同步快捷键失败：' + ((e && e.message) || e)); registered = false; return false; }
}

function registerHotkey() {
  return syncHotkey();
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
    listVisible: !!(listWin && !listWin.isDestroyed() && listWin.isVisible()),  /* 对话列表小窗是否可见（自证用） */
    floatHwnd: (function () { try { if (!floatWin || floatWin.isDestroyed()) return 0; const b = floatWin.getNativeWindowHandle(); return b.length >= 8 ? Number(b.readBigUInt64LE(0)) : Number(b.readUInt32LE(0)); } catch (e) { return 0; } })(),
    /* 栏窗口的真实 HWND（Windows 上 getNativeWindowHandle 给的是小端 8 字节） */
    hwnd: (function () { try { if (!miniWin || miniWin.isDestroyed()) return 0; const b = miniWin.getNativeWindowHandle(); return b.length >= 8 ? Number(b.readBigUInt64LE(0)) : Number(b.readUInt32LE(0)); } catch (e) { return 0; } })(),
    ok: true,
    visible: !!(miniWin && !miniWin.isDestroyed() && miniWin.isVisible()),
    winCreated: !!(miniWin && !miniWin.isDestroyed()),   /* 【tmwnbk4pu】自检：独立小窗到底有没有被造出来 */
    windowBg: (miniWin && !miniWin.isDestroyed() && miniWin.getBackgroundColor) ? miniWin.getBackgroundColor() : null,
    cursor: (function(){ try { return screen.getCursorScreenPoint(); } catch (e) { return null; } })(),   /* 【tmwobnow8】自检：唤位是相对光标算的 */   /* 【tmwnebw71】自检：窗口底色是不是全透明 */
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
  /* 【tmwnaj6kc】与热键**同一条实现**（自检/菜单都走这里，避免"热键一条、程序另一条"分叉） */
  ipcMain.handle('mini:toggle', () => {
    try { return { ok: true, shown: toggleMiniTool(), state: module.exports.state() }; }
    catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  });
  /* 【tmwmxrpnz】作用域：读 / 设（设完立刻生效 + 落盘 + 回执带 applied） */
  ipcMain.handle('mini:models', () => {
    const list = readModelsFromConfigFile();
    return { ok: list.length > 0, models: list, count: list.length, current: (dshModelInfo() || {}).model || '' };
  });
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
  /* 【tmwnbcq44】热键开关：设置入口（菜单/程序）都走这条 */
  ipcMain.handle('mini:hotkey-set', (e, on) => setHotkeyEnabled(on !== false));
  /* 【tmwobnow8】置顶锁定（只锁"在最上层"，不锁位置） */
  ipcMain.handle('mini:pin-set', (e, on) => setPin(on !== false));
  /* 测试缝（静默/冒烟才放行）：模拟"点到窗口外"——让栏失焦 */
  ipcMain.handle('mini:__test-outside', () => {
    if (process.argv.indexOf('--headless-control') < 0 && process.argv.indexOf('--smoke') < 0) return { ok: false, reason: 'smoke-only' };
    try {
      const before = !!(miniWin && !miniWin.isDestroyed() && miniWin.isVisible());
      if (miniWin && !miniWin.isDestroyed()) { miniWin.hide(); barFromButton = false; }
      stopBubbleWatch();
      log('测试缝：模拟"点窗口外" ⇒ 气泡收起（before=' + before + '）');
      return { ok: true, before: before, after: !!(miniWin && !miniWin.isDestroyed() && miniWin.isVisible()) };
    } catch (e) { return { ok: false, reason: String((e && e.message) || e) }; }
  });
  ipcMain.handle('mini:__test-blur', () => {
    if (process.argv.indexOf('--headless-control') < 0 && process.argv.indexOf('--smoke') < 0) return { ok: false, reason: 'smoke-only' };
    try { if (miniWin && !miniWin.isDestroyed()) miniWin.blur(); return { ok: true, stage: curStage }; } catch (e) { return { ok: false, reason: String((e && e.message) || e) }; }
  });
  /* 【tmwoegmu8】页面请求切换两级（bubble=划词气泡 / dialog=对话窗）时顺便调窗口高度 */
  ipcMain.handle('mini:stage', (e, stage) => ({ ok: true, bounds: setStageSize(String(stage || '')) }));
  /* 【tmwoegmu8】「显示侧栏」：hover 出、移开收（列表在对话窗外部的小窗里） */
  ipcMain.handle('mini:sessions-show', () => showSessionList(miniWin));
  ipcMain.handle('mini:sessions-hide', () => ({ ok: hideSessionList() }));
  /* 【tmwsxagc6】圆钮自己起来时拉一次当前主题（新窗口拿不到之前的广播） */
  ipcMain.handle('float:theme', () => {
    try { return (typeof themeProvider === 'function' ? themeProvider() : null) || { theme: 'light', skin: 'paper' }; }
    catch (e) { return { theme: 'light', skin: 'paper' }; }
  });
  ipcMain.handle('mini:pin-get', () => ({ ok: true, pinned: pinned, alwaysOnTop: !!(miniWin && !miniWin.isDestroyed() && miniWin.isAlwaysOnTop()) }));
  ipcMain.handle('mini:hotkey-get', () => ({ ok: true, hotkeyEnabled: hotkeyEnabled, registered: registered,
    hotkey: HOTKEY, scope: scope, clipWatching: !!clipWatchTimer }));   /* clipWatching 是自检读数 */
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
  ipcMain.handle('mini:hide', () => { shownByContext = false; barFromButton = false; if (miniWin && !miniWin.isDestroyed()) miniWin.hide(); return { ok: true }; });
  /* 取词：读剪贴板（不注入进程）。老板刚复制的内容就当"选中的文字"。 */
  ipcMain.handle('mini:selection', async () => {
    try { const v = clipboard.readText(); const t = (v && typeof v.then === 'function') ? await v : v; return { ok: true, text: String(t == null ? '' : t) }; }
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
  /* tmwoeur5v-quit：应用退出时**必须**把 UIA 监听子进程带走（实测：不带走会留孤儿进程，
   * 那是应用关了还在读系统选区的状态，隐私上说不过去）。 */
  try { const appM = require("electron").app; if (appM && appM.on) { appM.on("will-quit", stopUiaHook); appM.on("before-quit", stopUiaHook); } } catch (e) { /* 忽略 */ }
  wireIpc();
  /* 全局悬浮圆钮：装 IPC、建窗、退出时销毁（老板 2026-11-23 新方向） */
  try { wireFloatButtonIpc(); } catch (e) { log("悬浮钮 IPC 装配失败：" + ((e && e.message) || e)); }
  try { createFloatButton(); } catch (e) { log("悬浮钮创建失败：" + ((e && e.message) || e)); }
  try { const appM = require("electron").app; if (appM && appM.on) appM.on("will-quit", destroyFloatButton); } catch (e) { /* 忽略 */ }
  /* 【tmwm hk 顺序】**先读偏好，再决定注册热键与开监听**（原来先注册后读 ⇒ 存的是 app 档，
   * 启动那一瞬热键还是注册着的、剪贴板还在轮询，与"仅应用内部"自相矛盾）。
   * 【tmwmxrpnz】读上次作用域；app 档要跟着"应用前台/后台"走 */
  readScope();
  registerHotkey();            /* 受 hotkeyEnabled + scope 两个条件约束 */
  /* tmwn84hdr：全局划词（剪贴板变化）监听 —— 只在 global 档且热键开关开着时跑 */
  try { syncClipboardWatch(); } catch (e) { /* 装不上只是少一条触发 */ }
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
  setHotkeyEnabled, getHotkeyEnabled, syncHotkey, syncClipboardWatch, hotkeyShouldBeActive,
  setPin, getPin, applyPin, showSessionList, hideSessionList, pushThemeToFloat, setThemeProvider,
  state() { return { hotkey: HOTKEY, registered: registered, collapsed: collapsed,
    visible: !!(miniWin && !miniWin.isDestroyed() && miniWin.isVisible()),
    hiddenForBuiltIn: hiddenForBuiltIn, appFocused: appHasFocus() }; },   /* 【tmwn7319v】自检用 */
  win() { return miniWin; }
};
