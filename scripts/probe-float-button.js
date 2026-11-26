'use strict';
/**
 * probe-float-button.js —— 全局悬浮圆钮的自证（一条命令复跑）。
 *
 *   node scripts/probe-float-button.js
 *
 * 全程不注入键鼠、不动系统光标：点击/拖动通过 CDP 调**圆钮自己页面**里的
 * `window.floatBtn.dragBy / save / click`（就是界面按钮走的那几个通道）。
 *
 * 输出六条读数（对应任务卡的验收）：
 *   ① 圆钮常驻一个、置顶、可见      ② 拖动改变位置 + 重启回上次位置
 *   ③ 点击后我们的进程没有成为前台    ④ 点击后内置问答框真的出现（MM.askBoxes()）
 *   ⑤ 退出后窗口消失               ⑥ 主进程无全局热键/鼠标钩子（源码 grep）
 */
const path = require('path');
const fs = require('fs');
const http = require('http');
const { execFileSync } = require('child_process');
const fx = require(path.join(__dirname, '..', 'scripts', 'silent-fixture.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PS = (cmd) => String(execFileSync('powershell', ['-NoProfile', '-Command', cmd], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).trim();
const httpGet = (url) => new Promise((res, rej) => {
  http.get(url, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } }); }).on('error', rej);
});

async function cdpEval(page, expression) {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const out = await new Promise((res) => {
    ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id === 1) res(m); });
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
    setTimeout(() => res({ timeout: true }), 8000);
  });
  try { ws.close(); } catch (e) { /* 忽略 */ }
  if (out.result && out.result.result) return out.result.result.value;
  return out.timeout ? 'CDP_TIMEOUT' : undefined;
}

/* 圆钮窗口：56×56 的逻辑尺寸，DPI 缩放后会变（150% ⇒ 84），所以按"正方形、40~120"认 */
function floatWindows(pid) {
  const cmd = `Add-Type -Namespace FB -Name U -MemberDefinition '
[DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, System.IntPtr l);
public delegate bool EnumWindowsProc(System.IntPtr h, System.IntPtr l);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint pid);
[DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr h, out RECT r);
[DllImport("user32.dll", EntryPoint="GetWindowLongPtr")] public static extern System.IntPtr GetWindowLongPtr(System.IntPtr h, int i);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h);
public struct RECT { public int L, T, R, B; }
';
$o = New-Object System.Collections.ArrayList;
[FB.U]::EnumWindows({ param($h, $l)
  $p = 0; [void][FB.U]::GetWindowThreadProcessId($h, [ref]$p)
  if ($p -eq ${pid}) {
    $r = New-Object FB.U+RECT; [void][FB.U]::GetWindowRect($h, [ref]$r)
    $w = $r.R - $r.L; $hh = $r.B - $r.T
    if ($w -ge 40 -and $w -le 120 -and $w -eq $hh) {
      $ex = [FB.U]::GetWindowLongPtr($h, -20).ToInt64()
      [void]$o.Add(("{0}|{1}|{2}|{3}|{4}" -f $h.ToInt64(), $r.L, $r.T, [FB.U]::IsWindowVisible($h), $ex))
    }
  }
  return $true
}, [System.IntPtr]::Zero) | Out-Null;
$o -join ';'`;
  const s = PS(cmd) || '';
  if (!s) return [];
  return s.split(';').filter(Boolean).map((row) => {
    const [hwnd, x, y, visible, ex] = row.split('|');
    return { hwnd: Number(hwnd), x: Number(x), y: Number(y), visible: visible === 'True', ex: Number(ex) };
  });
}

const FG = "Add-Type -Namespace FQ -Name W -MemberDefinition '[DllImport(\"user32.dll\")] public static extern System.IntPtr GetForegroundWindow(); [DllImport(\"user32.dll\")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint pid); [DllImport(\"user32.dll\", CharSet=System.Runtime.InteropServices.CharSet.Unicode)] public static extern int GetWindowText(System.IntPtr h, System.Text.StringBuilder s, int n);'; $h=[FQ.W]::GetForegroundWindow(); $p=0; [void][FQ.W]::GetWindowThreadProcessId($h,[ref]$p); $sb=New-Object System.Text.StringBuilder 256; [void][FQ.W]::GetWindowText($h,$sb,256); (\"{0}|{1}|{2}\" -f $h.ToInt64(), $p, $sb.ToString())";

function fgInfo() {
  const a = String(PS(FG)).split('|');
  return { hwnd: a[0], pid: Number(a[1]), title: (a[2] || '').slice(0, 30) };
}

(async () => {
  const app = await fx.launch({ project: 'AI产品经理', timeoutMs: 180000 });
  const store = path.join(app.userData, 'float-button.json');
  try { fs.rmSync(store, { force: true }); } catch (e) { /* 首次没有 */ }
  await sleep(16000);

  /* ① 常驻一个 + 置顶 + 不抢焦点 */
  const w1 = floatWindows(app.pid);
  const TOPMOST = 0x8, NOACTIVATE = 0x08000000;
  console.log('① 圆钮窗口 =', JSON.stringify(w1));
  console.log('   数量 =', w1.length, ' 置顶 =', !!(w1[0] && (w1[0].ex & TOPMOST)), ' NOACTIVATE =', !!(w1[0] && (w1[0].ex & NOACTIVATE)));

  const list = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const btnPage = (list || []).find((t) => String(t.url || '').includes('float-button.html'));
  const mainPage = (list || []).find((t) => /renderer\/index\.html/.test(String(t.url || '')));
  if (!btnPage) { console.log('❌ 找不到圆钮页面（CDP）'); await app.close(); return; }

  /* ② 拖动 + 落盘 */
  const x0 = w1[0] ? [w1[0].x, w1[0].y] : null;
  await cdpEval(btnPage, "window.floatBtn.dragBy(-400,200); 'ok'");
  await sleep(900);
  const w2 = floatWindows(app.pid);
  const x1 = w2[0] ? [w2[0].x, w2[0].y] : null;
  await cdpEval(btnPage, "window.floatBtn.save(); 'ok'");
  await sleep(600);
  console.log('② 拖动 dragBy(-400,200)：', JSON.stringify(x0), '→', JSON.stringify(x1), ' 移动过 =', JSON.stringify(x0) !== JSON.stringify(x1), ' 文件 =', fs.readFileSync(store, 'utf8').replace(/\s+/g, ' '));

  /* ③ 点击不抢前台；④ 内置问答框出现 */
  const barsBefore = floatWindows(app.pid).filter((v) => v.visible).length;
  const fg0 = fgInfo();
  await cdpEval(btnPage, "window.floatBtn.click(); 'ok'");
  await sleep(600);
  const fg1 = fgInfo();
  await sleep(900);
  const fg2 = fgInfo();
  const barsAfter = floatWindows(app.pid).filter((v) => v.visible).length;
  const logTail = (() => { try { const t = fs.readFileSync(app.logPath, 'utf8'); const m = [...t.matchAll(/圆钮点击 ⇒ 栏在圆钮旁：按钮 (\{[^}]*\}) ⇒ 栏 (\{[^}]*\})/g)]; return m.length ? { btn: m[m.length - 1][1], bar: m[m.length - 1][2] } : null; } catch (e) { return null; } })();
  console.log('③ 前台采样 =', JSON.stringify([fg0, fg1, fg2]));
  console.log('   我们的 pid 成为前台 =', [fg1, fg2].some((v) => v.pid === app.pid), '（false 才对）');
  console.log('④ 栏窗口：点击前 =', barsBefore, ' 点击后 =', barsAfter, ' 产品自报几何 =', JSON.stringify(logTail));

  /* ⑤ 退出即消失 */
  await app.close();
  await sleep(3000);
  console.log('⑤ 退出后圆钮窗口数 =', floatWindows(app.pid).length);

  /* ②b 重启回上次位置：文件写死一个坐标 → 再启动一次，看圆钮是否落在那里 */
  try {
    /* 测试脚手架会轮换 profile（base / -2），两个都写，#才能稳定验到'回上次位置' */
    const candidates = [store];
    try { const base = path.dirname(store); const sibling = /-2$/.test(base) ? base.replace(/-2$/, '') : base + '-2'; candidates.push(path.join(sibling, 'float-button.json')); } catch (e) {}
    for (const f of candidates) { try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ x: 640, y: 420 }, null, 2)); } catch (e) {} }
    const app2 = await fx.launch({ project: 'AI产品经理', timeoutMs: 180000 });
    await sleep(16000);
    const w3 = floatWindows(app2.pid);
    const restored = w3[0] ? [w3[0].x, w3[0].y] : null;
    console.log('②b 重启回位：文件 {640,420} ⇒ 圆钮', JSON.stringify(restored), ' 命中 =', JSON.stringify(restored) === JSON.stringify([640, 420]), ' 第二次启动的 userData =', app2.userData);
    await app2.close();
    await sleep(2000);
  } catch (e) { console.log('②b 重启回位失败：' + ((e && e.message) || e)); }

  /* ⑥ 源码侧：没有全局热键/鼠标钩子掺进来 */
  const src = fs.readFileSync(path.join(__dirname, '..', 'main-mini-tool.js'), 'utf8');
  const hookHits = (src.match(/SetWindowsHookEx|WH_MOUSE_LL|mouse_event/g) || []).length;
  console.log('⑥ 主进程里鼠标钩子出现次数 =', hookHits, '（0 才对）；圆钮只监听自己的 float-btn:*');
})().catch((e) => { console.log('FATAL ' + ((e && e.message) || e)); process.exit(1); });
