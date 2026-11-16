'use strict';
/* ============================================================
 * scripts/silent-fixture.js —— **静默测试夹具**（全团队唯一合法的"起界面做测试"方式）
 * ------------------------------------------------------------
 * ## 它是什么
 * 一条命令 / 一个函数，把"起实例 → 注入输入 → 取证 → 退出"做完，全程：
 *   · **窗口从不显示**（BrowserWindow `show:false`，走 `--headless-control` 分支）
 *   · **不抢焦点**（从不调用 SetForegroundWindow / ShowWindow / focus()）
 *   · **不进任务栏**（没有可见顶层窗口 ⇒ Windows 不给任务栏按钮）
 *   · **不动真实鼠标键盘**（不发 mouse_event；输入走 CDP `Input.dispatchMouseEvent` /
 *     `dispatchKeyEvent`，在 Chromium 自己的输入管线里跑：命中测试、hover、指针捕获、
 *     拖拽阈值、修饰键一律照真机走，只是**不经过操作系统**）
 *   · **截图不抓屏幕**（用 CDP `Page.captureScreenshot` 拍**本进程的这一页**，
 *     不是 CopyFromScreen 全屏抓，老板屏幕上什么都不会被拍到）
 *   硬约束（本文件**自带机械自检**，见 `--self-check`）：
 *     源码里不出现 SetForegroundWindow / ShowWindow / mouse_event / CopyFromScreen，
 *     也不出现整屏截图调用。
 *
 * ## 为什么不是"把老板的窗口当对象"
 * 每次 launch 都自建 **独立 userData + 独立端口**，进程退出即回收（按 pid 精确杀，不按镜像名）。
 * 老板正在用的实例（他自己的 userData / 端口）**永远不是本夹具的目标**。
 *
 * ## 为什么不是"真鼠标更真"
 * 真机差异只有一类：**依赖操作系统消息序列**的路径（IME 组合、系统级全局快捷键、
 * 拖到窗口外、以及跨越 OS 窗口的拖放）。这些在静默夹具里拿不到 —— 见 `LIMITS`。
 * 其余的点击/拖动/滚轮/按键（含 Chromium 命中测试与指针捕获）两边同一条管线。
 *
 * ## 用法（三种）
 * ```js
 * const fx = require('./scripts/silent-fixture.js');
 * const app = await fx.launch({ project: 'AI产品经理' });      // 起实例（不显示）
 * await app.click('#project-select');                           // 点（选择器）
 * await app.clickAt(420, 300);                                  // 点（坐标，走命中测试）
 * await app.drag(420, 300, 520, 380);                           // 拖（按下→多步移动→抬起）
 * await app.key('Escape');                                      // 按键
 * await app.type('hello');                                      // 打字（按键序列）
 * const png = await app.screenshot();                           // 只拍这一页
 * const val = await app.eval('MM.state.project.name');          // 读页面状态
 * await app.close();                                            // 收（pid 精确回收）
 * ```
 * 命令行：
 *   node scripts/silent-fixture.js --self-test        # 自检：静默性 + 输入保真度
 *   node scripts/silent-fixture.js --self-check       # 只查源码里的禁用 API（不跑实例）
 *   node scripts/silent-fixture.js --project <名> --exec '<js>'   # 一次性求值
 *
 * ## 覆盖不了什么（必须知道的边界）
 *   · IME / 中文输入法组合过程（要真 OS 输入法）
 *   · 系统级全局快捷键（如 Win+D / 剪贴板管理器）
 *   · 把窗口拖到另一个 OS 窗口上的跨窗口拖放
 *   · 真实 GPU 合成 / 显示器色彩相关的像素级判据（离屏窗口的合成后端与可见窗口可能不同）
 *   · "老板屏幕上真的看得见"这类可见性验收 ⇒ 用 realframe.js 另出真帧，别用本夹具冒充
 */
const { spawn, execSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');

/** 本夹具承诺不碰的 OS 级 API（--self-check 会机械核对源码里没有它们） */
const FORBIDDEN = ['SetForegroundWindow', 'ShowWindow', 'mouse_event', 'CopyFromScreen', 'GetCursorPos', 'keybd_event'];

const LIMITS = [
  'IME / 输入法组合过程（需要真 OS 输入法）',
  '系统级全局快捷键（Win+D、剪贴板管理器等）',
  '跨 OS 窗口的拖放（把内容拖到别的应用）',
  '真实 GPU 合成 / 显示器色彩相关的像素判据（离屏窗口合成后端可能与可见窗口不同）',
  '"老板屏幕上确实看得见"的可见性验收（那类用 scripts/realframe.js 出真帧，不冒充）'
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* 退出兜底：异常/未捕获中断时也要把占用的 profile 槽解锁（否则下一轮会误以为被占） */
const __heldSlots = [];
function releaseAllHeld() { while (__heldSlots.length) { try { releaseProfile(__heldSlots.pop()); } catch (e) {} } }
process.on('exit', releaseAllHeld);
process.on('SIGINT', () => { releaseAllHeld(); process.exit(130); });
process.on('uncaughtException', (e) => { releaseAllHeld(); console.error(e); process.exit(1); });

/**
 * 找一个**真的空闲**的端口（不能只掷随机数：端口被占时 Electron 会照样起窗口，
 * 但 DevTools 端口用不上 ⇒ 夹具会误报"实例没起来"）。
 * 做法：用 net 试着 bind，bind 成功即空闲，然后立刻释放给 Electron 用。
 */
function freePort(start) {
  const net = require('net');
  const base = start || (9700 + Math.floor(Math.random() * 200));
  for (let p = base; p < base + 200; p++) {
    try {
      const srv = net.createServer();
      srv.listen(p, '127.0.0.1');
      srv.close();
      return p;
    } catch (e) { /* 被占，试下一个 */ }
  }
  return base;
}

function httpGet(url) {
  return new Promise((res, rej) => {
    const req = http.get(url, { timeout: 4000 }, (r) => {
      let s = '';
      r.on('data', (d) => (s += d));
      r.on('end', () => { try { res(JSON.parse(s)); } catch (e) { rej(e); } });
    });
    req.on('error', rej);
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
  });
}

/** 源码自检：本文件里不许出现那些 OS 级 API（注释里提到名字不算 —— 只查可调用的形态） */
function selfCheckSource(file) {
  const src = fs.readFileSync(file || __filename, 'utf8');
  const hits = [];
  FORBIDDEN.forEach((name) => {
    /* 允许出现在"禁用清单"字符串与注释里；只抓 `Name(` 形式的调用 */
    const re = new RegExp(name + '\\s*\\(', 'g');
    let m;
    while ((m = re.exec(src))) {
      const line = src.slice(0, m.index).split('\n').length;
      const lineText = src.split('\n')[line - 1] || '';
      if (/^\s*(\*|\/\/)/.test(lineText)) continue;      // 注释里提到名字：放过
      hits.push({ api: name, line: line, text: lineText.trim().slice(0, 80) });
    }
  });
  return { ok: hits.length === 0, hits: hits, checked: FORBIDDEN };
}

/* ---------- CDP 会话 ---------- */
function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pend = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(typeof e.data === 'string' ? e.data : e.data.toString());
    if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
  });
  const ready = new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const send = (method, params) => new Promise((res, rej) => {
    const i = ++id;
    pend.set(i, { res, rej });
    ws.send(JSON.stringify({ id: i, method, params }));
    setTimeout(() => { if (pend.has(i)) { pend.delete(i); rej(new Error('cdp timeout ' + method)); } }, 120000);
  });
  return { send, ready, close: () => { try { ws.close(); } catch (e) {} } };
}


/* ========== 卡 tmwiqw3rd：静默 profile 的**复用与自清理** ==========
 * 背景：原来每次 launch 都新建 `aimm-ud-silent-<ts>` ⇒ 一天攒了 67 个 profile，
 * 而每个 profile **首次启动**还要从旧 home 迁 613MB/11469 文件（又慢又占盘）。
 * 现在的口径：
 *   · **默认复用一份工作 profile**（`D:/.user_skills/aimm-ud-silent-work`），
 *     第一次跑时它自己迁移一次，之后**每轮只清可变部分**（缓存/会话/锁），不再拷贝；
 *   · 并发跑（同一份 profile 被占）时自动用 `-2 / -3`… 槽位（最多 4 个），**不再每次新建**；
 *   · `close()` 与**异常/退出**路径都走 `releaseProfile()`：解锁 + 清可变部分；
 *   · 只有显式 `{keepUserData:true}`（或 `{freshProfile:true}`）才保留/新建独立目录，
 *     且都会把路径打印出来，方便排查；
 *   · 所有日志/截图产物**不放 userData 里**，集中到 `<仓库>/.review/_silent-artifacts/`。
 */
const PROFILE_BASE = path.join('D:/', '.user_skills', 'aimm-ud-silent-work');
const ARTIFACT_DIR = path.join(ROOT, '.review', '_silent-artifacts');
/** 每轮都要清掉的"可变部分"（缓存/会话/锁/崩溃产物）——模板（dsh-home/配置）保留 */
const PROFILE_VOLATILE = ['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache',
  'ShaderCache', 'GrShaderCache', 'GraphiteDawnCache', 'Local Storage', 'Session Storage', 'Service Worker',
  'Network Persistent State', 'TransportSecurity', 'Trust Tokens', 'Cookies', 'Cookies-journal',
  'SingletonLock', 'SingletonCookie', 'SingletonSocket', 'lockfile', 'blob_storage', 'Crashpad', 'crashpad',
  'logs', 'LOG', 'LOG.old'];

function ensureArtifactDir() {
  try { fs.mkdirSync(ARTIFACT_DIR, { recursive: true }); } catch (e) { /* 建不出来就别写 */ }
  return ARTIFACT_DIR;
}

/** 清掉一个 profile 的可变部分（模板部分保留 ⇒ 下一轮不用再迁 613MB） */
function cleanVolatile(ud) {
  let removed = 0;
  for (const name of PROFILE_VOLATILE) {
    const p = path.join(ud, name);
    try {
      if (fs.existsSync(p)) { fs.rmSync(p, { recursive: true, force: true }); removed++; }
    } catch (e) { /* 被占用就留到下一轮 */ }
  }
  return removed;
}

/**
 * 拿一个 profile 槽位：优先复用工作 profile；被占用则顺延到 -2/-3/-4。
 * 用 `.lock` 目录做互斥（mkdir 是原子的），避免两个进程共用同一 userData 触发单实例锁。
 */
function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/** 锁是不是"陈旧"的：owner 进程已不在，或锁超过 30 分钟 */
function staleLockTakeover(lock) {
  try {
    const ownerFile = path.join(lock, 'owner.json');
    let owner = null;
    try { owner = JSON.parse(fs.readFileSync(ownerFile, 'utf8')); } catch (e) { owner = null; }
    if (!owner || !owner.pid) return true;                       // 没有 owner 记录 ⇒ 陈旧
    if (Date.now() - (owner.at || 0) > 30 * 60 * 1000) return true;
    return !pidAlive(Number(owner.pid));
  } catch (e) { return false; }
}

function acquireProfile(slotMax) {
  const max = slotMax || 4;
  let lastErr = null;
  for (let i = 1; i <= max; i++) {
    const ud = i === 1 ? PROFILE_BASE : PROFILE_BASE + '-' + i;
    const lock = ud + '.lock';
    try {
      fs.mkdirSync(lock);                  // 原子占用；已存在 ⇒ 这个槽被别人用着
    } catch (e) {
      if (staleLockTakeover(lock)) {        // 陈旧锁 ⇒ 接管，不让一次强杀把槽位永久占死
        try { fs.rmSync(lock, { recursive: true, force: true }); fs.mkdirSync(lock); lastErr = null; }
        catch (e2) { lastErr = e2; continue; }
      } else {
        continue;
      }
    }
    try { fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, at: Date.now() })); } catch (e) {}
    fs.mkdirSync(ud, { recursive: true });
    cleanVolatile(ud);                      // 上一轮的可变部分先清掉
    return { dir: ud, lock: lock, slot: i };
  }
  throw new Error('静默 profile 槽位全被占用（' + max + ' 个）—— 有别的测试还在跑，稍后重试' + (lastErr ? '：' + lastErr.message : ''));
}

function releaseProfile(p) {
  if (!p) return;
  try { cleanVolatile(p.dir); } catch (e) { /* 清不动不影响解锁 */ }
  try { fs.rmdirSync(p.lock); } catch (e) { /* 已经没了 */ }
}

function killTree(pid) {
  try { execSync('taskkill /PID ' + pid + ' /T /F', { stdio: 'ignore', timeout: 20000 }); } catch (e) { /* 已退出 */ }
}

/**
 * 兜底清扫：按**本次 userData 路径**精确匹配进程（不是按镜像名），把漏网的子孙收掉。
 * 为什么需要：`taskkill /T` 偶尔拿不到全部子孙（GPU/utility 子进程会重挂）；
 * 而"按镜像名杀 electron.exe"会连老板正在用的实例一起杀掉 —— 那是绝对禁止的。
 */
function killByUserData(ud) {
  const tag = String(ud).split(/[\\/]/).pop();
  try {
    const ps = `@(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'electron.exe' -and $_.CommandLine -like '*${tag}*' }) | ForEach-Object { $_.ProcessId }`;
    const out = execSync(`powershell -NoProfile -Command "${ps}"`, { encoding: 'utf8', timeout: 25000 }).trim();
    const pidsOut = out.split(/\s+/).filter(Boolean);
    pidsOut.forEach((pid) => {
      try { execSync('taskkill /PID ' + pid + ' /T /F', { stdio: 'ignore', timeout: 15000 }); } catch (e) { /* 已退出 */ }
    });
    return pidsOut.length;
  } catch (e) { return -1; }
}

function procsMatching(pat) {
  try {
    /* 不用 `-Filter "Name='electron.exe'"`：那串引号经 `-Command` 转义后会被 PowerShell 拒
     * （实测 InvalidArgument）。改成全表 + Where-Object 筛 CommandLine，稳且只在收尾跑一次。 */
    const ps = `@(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'electron.exe' -and $_.CommandLine -like '*${pat}*' }).Count`;
    const out = execSync(`powershell -NoProfile -Command "${ps}"`, { encoding: 'utf8', timeout: 25000 }).trim();
    return Number(out) || 0;
  } catch (e) { return -1; }
}

/**
 * 起一个**不显示**的实例并连上它的渲染页。
 * @param {object} opts
 *   - project?: 启动时预选的项目（写进该实例自己的 dsh-sidebar-prefs.json，只影响这个临时 profile）
 *   - port?: CDP 端口（默认随机 9700–9899）
 *   - userData?: 临时 userData 目录（默认 D:/.user_skills/aimm-ud-silent-<ts>）
 *   - timeoutMs?: 等窗口就绪的上限（默认 45s）
 *   - keepUserData?: true = 跑完不删（默认删）
 */
async function launch(opts) {
  const o = opts || {};
  const port = o.port || freePort();
  /* keepUserData=true 或 freshProfile=true ⇒ 显式要一个独立目录（排查用，跑完**不删**）
   * 其余情况（默认）⇒ 复用工作 profile：不新建目录、不再迁 613MB */
  let slot = null;
  let ud;
  if (o.userData) {
    ud = o.userData;
    fs.mkdirSync(ud, { recursive: true });
  } else if (o.keepUserData || o.freshProfile) {
    ud = path.join('D:/', '.user_skills', 'aimm-ud-silent-' + Date.now());
    fs.mkdirSync(ud, { recursive: true });
  } else {
    slot = acquireProfile(o.slots);
    __heldSlots.push(slot);
    ud = slot.dir;
  }
  if (o.project) {
    try {
      fs.writeFileSync(path.join(ud, 'dsh-sidebar-prefs.json'),
        JSON.stringify({ width: 390, lastProject: o.project }, null, 2));
    } catch (e) { /* 预选失败不影响启动 */ }
  }
  const env = Object.assign({}, process.env);
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'NO_PROXY', 'no_proxy']) delete env[k];

  ensureArtifactDir();
  const logPath = path.join(ARTIFACT_DIR, 'silent-' + path.basename(ud) + '-' + Date.now() + '.log');
  const out = fs.openSync(logPath, 'w');
  const child = spawn(path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe'),
    ['.', '--no-sandbox', '--headless-control', '--remote-debugging-port=' + port, '--user-data-dir=' + ud],
    { cwd: ROOT, env, stdio: ['ignore', out, out], detached: true });
  child.unref();

  let page = null;
  const deadline = Date.now() + (o.timeoutMs || 45000);
  while (Date.now() < deadline && !page) {
    try {
      const list = await httpGet(`http://127.0.0.1:${port}/json/list`);
      page = (list || []).find((t) => /renderer\/index\.html/.test(t.url || ''));
    } catch (e) { /* 还没起来 */ }
    if (!page) await sleep(800);
  }
  if (!page) {
    killTree(child.pid);
    if (slot) releaseProfile(slot);                       /* 复用槽：解锁即可，目录保留 */
    else if (!o.keepUserData) { try { fs.rmSync(ud, { recursive: true, force: true }); } catch (e) {} }
    throw new Error('静默实例没起来（日志：' + logPath + '）');
  }
  const c = connect(page.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await c.send('Page.enable');

  /* 等页面脚本就绪（不依赖具体业务对象） */
  try { for (let i = 0; i < 40; i++) { if (await c.send('Runtime.evaluate', { expression: '!!window.__mindReady', returnByValue: true }).then(r => r.result && r.result.value)) break; await sleep(250); } } catch (e) {}
  for (let i = 0; i < 40; i++) {
    const r = await c.send('Runtime.evaluate', { expression: 'document.readyState === "complete" && !!document.body && document.body.innerHTML.length > 0', returnByValue: true });
    if (r.result && r.result.value) break;
    await sleep(500);
  }

  const api = {
    pid: child.pid,
    port: port,
    userData: ud,
    logPath: logPath,
    /** 求值（返回可序列化值） */
    async eval(js) {
      const r = await c.send('Runtime.evaluate', { expression: js, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error('eval 抛错：' + JSON.stringify(r.exceptionDetails).slice(0, 300));
      return r.result ? r.result.value : undefined;
    },
    /** 等一个表达式为真 */
    async waitFor(expr, timeoutMs) {
      const end = Date.now() + (timeoutMs || 10000);
      while (Date.now() < end) {
        if (await api.eval('!!(' + expr + ')')) return true;
        await sleep(100);
      }
      throw new Error('waitFor 超时：' + expr);
    },
    /** 把选择器解析成中心点坐标（不改页面、不走 OS 光标） */
    async pointOf(selector) {
      const p = await api.eval(`(function(){ var el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null; var r = el.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      if (!p) throw new Error('找不到元素：' + selector);
      return p;
    },
    /** 在坐标上点一下（CDP 真输入管线：命中测试 / hover / 指针捕获都照真机走） */
    async clickAt(x, y, opts2) {
      const o2 = opts2 || {};
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x, y: y, button: 'none', buttons: 0 });
      await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x, y: y, button: o2.button || 'left', buttons: 1, clickCount: 1 });
      await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x, y: y, button: o2.button || 'left', buttons: 0, clickCount: 1 });
      return true;
    },
    /** 按选择器点 */
    async click(selector, opts2) {
      const p = await api.pointOf(selector);
      await api.clickAt(p.x, p.y, opts2);
      return p;
    },
    /** 拖动：按下 → 若干步移动 → 抬起（步数是真机手势的近似；steps 越大越像人手） */
    async drag(x1, y1, x2, y2, opts2) {
      const o2 = opts2 || {};
      const steps = o2.steps || 12;
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1, y: y1, button: 'none', buttons: 0 });
      await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', buttons: 1, clickCount: 1 });
      for (let i = 1; i <= steps; i++) {
        const x = Math.round(x1 + (x2 - x1) * i / steps);
        const y = Math.round(y1 + (y2 - y1) * i / steps);
        await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x, y: y, button: 'left', buttons: 1 });
        if (o2.stepDelayMs) await sleep(o2.stepDelayMs);
      }
      await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', buttons: 0, clickCount: 1 });
      return true;
    },
    /** 滚轮 */
    async wheel(x, y, deltaY) {
      await c.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: x, y: y, deltaX: 0, deltaY: deltaY });
      return true;
    },
    /** 按键：'Escape' / 'Enter' / 'Tab'，或单字符 */
    async key(name, opts2) {
      const o2 = opts2 || {};
      const map = { Escape: 27, Enter: 13, Tab: 9, Backspace: 8, Delete: 46, ' ': 32, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39 };
      const code = map[name] || (name.length === 1 ? name.toUpperCase().charCodeAt(0) : 0);
      const text = name.length === 1 ? name : (name === 'Enter' ? '\r' : undefined);
      await c.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', windowsVirtualKeyCode: code, key: name, text: text, unmodifiedText: text, modifiers: o2.modifiers || 0 });
      await c.send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: code, key: name, modifiers: o2.modifiers || 0 });
      return true;
    },
    /** 打字：逐字符按键（走输入管线；非 IME） */
    async type(text) {
      for (const ch of String(text)) await api.key(ch);
      return true;
    },
    /** 只拍**本进程这一页**（不是全屏抓屏） */
    async screenshot(opts2) {
      /* 隐藏窗口没有可合成表面时 CDP 拍不到 ⇒ 抛一个**可识别**的错误，
       * 调用方改用 shotViaExport()（主进程 capturePage，实测能在隐藏窗口上出真帧）。 */
      const race = (p) => Promise.race([p, new Promise((res, rej) => setTimeout(() => rej(new Error('cdp timeout Page.captureScreenshot')), (opts2 && opts2.timeoutMs) || 6000))]);
      const r = await race(c.send('Page.captureScreenshot', Object.assign({ format: 'png' }, opts2 || {})));
      return Buffer.from(r.data, 'base64');
    },
    /** 收：按 pid 精确回收（/T 连子进程），并按口径处理 userData（见下） */
    async close() {
      c.close();
      killTree(child.pid);
      await sleep(1500);
      killByUserData(ud);
      await sleep(1500);   /* 等 taskkill /T 真收完，否则残留计数会误报 */
      /* 【卡 tmwiqw3rd】三种收尾口径：
       *   · 复用槽（默认）⇒ **只解锁 + 清可变部分**，目录留给下一轮（不再产生新目录）；
       *   · keepUserData / freshProfile ⇒ **保留**（排查用），路径已在返回值里给出；
       *   · 调用方自指定 userData 但没说要留 ⇒ 整个删掉。 */
      if (slot) releaseProfile(slot);
      else if (!o.keepUserData) { try { fs.rmSync(ud, { recursive: true, force: true }); } catch (e) { /* 占用则留待下次 */ } }
      return {
        pid: child.pid,
        leftoverProcs: procsMatching(ud.split(/[\\/]/).pop()),
        profile: ud,
        profileKept: !!(o.keepUserData || o.freshProfile || o.userData || slot)
      };
    },
    /* 供自检用：读 CDP 侧的真实输入能力 */
    _cdp: c
  };
  return api;
}

/**
 * 静默截图（隐藏窗口专用的那条路）：起一个 `--export-window` 隐藏实例，由**主进程 capturePage**
 * 拍本页并合成侧栏，写到 outPng，然后自己退出。
 * 为什么需要它：隐藏窗口没有可合成表面，CDP `Page.captureScreenshot` 拍不到（实测 cdp timeout）；
 * 主进程 `capturePage` 可以。实测耗时 90–120s（主进程要重试等侧栏 view 建出来）⇒
 * 快照类证据用它，**交互断言优先用 eval**（快、稳）。
 */
function shotViaExport(outPng, opts) {
  const o = opts || {};
  const ud = o.userData || path.join('D:/', '.user_skills', 'aimm-ud-shot-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  const env = Object.assign({}, process.env);
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'NO_PROXY', 'no_proxy']) delete env[k];
  const t0 = Date.now();
  const r = require('child_process').spawnSync(path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe'),
    ['.', '--no-sandbox', '--export-window', outPng, '--user-data-dir=' + ud],
    { cwd: ROOT, env, encoding: 'utf8', timeout: o.timeoutMs || 150000, maxBuffer: 8 * 1024 * 1024 });
  const bytes = fs.existsSync(outPng) ? fs.statSync(outPng).size : 0;
  if (!o.keepUserData) { try { fs.rmSync(ud, { recursive: true, force: true }); } catch (e) { /* 占用则留 */ } }
  return { png: outPng, bytes: bytes, ms: Date.now() - t0, exit: r.status };
}

/** 取当前前台窗口标题（只读，用于证明"没抢焦点"；绝不 SetForegroundWindow） */
function foregroundTitle() {
  try {
    const ps = 'Add-Type -AssemblyName System.Windows.Forms; $h=[System.Windows.Forms.Form]::ActiveForm; ' +
      'Add-Type -Name W -Namespace N -MemberDefinition \'[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);\'; ' +
      '$w=[N.W]::GetForegroundWindow(); $sb=New-Object System.Text.StringBuilder 512; [void][N.W]::GetWindowText($w,$sb,512); $sb.ToString()';
    return execSync(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`, { encoding: 'utf8', timeout: 20000 }).trim();
  } catch (e) { return '(读不到：' + String(e.message).slice(0, 40) + ')'; }
}

/** 我的实例是不是"没有可见窗口/不在任务栏"：看主窗口句柄是否为 0 */
function mainWindowHandle(pid) {
  try {
    const out = execSync(`powershell -NoProfile -Command "(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).MainWindowHandle"`, { encoding: 'utf8', timeout: 15000 }).trim();
    return Number(out) || 0;
  } catch (e) { return -1; }
}

module.exports = { launch, shotViaExport, selfCheckSource, foregroundTitle, mainWindowHandle, procsMatching, LIMITS, FORBIDDEN, ROOT };

/* ---------------- CLI ---------------- */
if (require.main === module) {
  const argv = process.argv.slice(2);
  const argOf = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };

  (async () => {
    if (argv.includes('--self-check')) {
      const r = selfCheckSource();
      console.log(JSON.stringify({ ok: r.ok, hits: r.hits, checked: r.checked }, null, 1));
      process.exit(r.ok ? 0 : 1);
    }
    if (argv.includes('--self-test')) {
      const before = foregroundTitle();
      const app = await launch({ project: 'AI产品经理' });
      const winHandle = mainWindowHandle(app.pid);
      const t0 = Date.now();
      const dom = await app.eval('document.querySelectorAll("jmnode").length');
      const info = await app.eval('({ project: MMApp.getState().project.name, ua: navigator.userAgent.indexOf("Electron") >= 0 })');
      /* 输入保真：点第一个节点 ⇒ 浮详情可见且文本非空 */
      const box = await app.pointOf('jmnode');
      await app.clickAt(box.x, box.y);
      let detail = null;
      try { detail = await app.waitFor('(function(){ var el=document.querySelector(".float-detail"); return el && el.style.display !== "none" && el.offsetParent !== null; })()', 6000); } catch (e) { detail = false; }
      const detailText = await app.eval('(function(){ var el=document.querySelector(".float-detail"); return el? (el.innerText||"").replace(/\\s+/g," ").slice(0,60): null; })()');
      let shotBytes = 0, shotErr = null;
      try { shotBytes = (await app.screenshot()).length; } catch (e) { shotErr = String(e.message).slice(0, 60); }
      const after = foregroundTitle();
      const closed = await app.close();
      const src = selfCheckSource();
      console.log(JSON.stringify({
        静默性: {
          前台窗口_测试前: before,
          前台窗口_测试后: after,
          前台窗口未被抢: before === after,
          主窗口句柄: winHandle,
          不在任务栏且无可见窗口: winHandle === 0,
          源码无禁用API: src.ok,
          禁用API命中: src.hits,
          退出后残留进程: closed.leftoverProcs
        },
        输入保真: { 点击后浮详情可见: detail, 浮详情文本前60字: detailText, CDP截图字节: shotBytes, CDP截图失败原因: shotErr },
        读数: { 项目: info && info.project, 画布节点数: dom, 起实例到可求值毫秒: Date.now() - t0 },
        覆盖不了: LIMITS
      }, null, 1));
      process.exit(0);
    }
    const project = argOf('project', 'AI产品经理');
    const js = argOf('exec', 'document.title');
    const app = await launch({ project: project });
    const val = await app.eval(js);
    await app.close();
    console.log(JSON.stringify({ project: project, result: val }));
    process.exit(0);
  })().catch((e) => { console.log('失败：' + e.message); process.exit(1); });
}
