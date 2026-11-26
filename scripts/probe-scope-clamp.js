'use strict';
/**
 * probe-scope-clamp.js —— 半屏主窗下对照"栏"的夹取范围（tmwt1ye5c ②的钳口）。
 *
 *   node scripts/probe-scope-clamp.js
 *
 * 做法：把主窗设成 800×600（DPI-aware 的 SetWindowPos），圆钮拖到主窗右下角，点它：
 *   · app 档 ⇒ 栏必须**整块**落在主窗矩形内（给四条边对照）
 *   · global 档 ⇒ 同样位置，栏允许超出主窗
 * 不注入键鼠：拖动/点击走 CDP 调圆钮页面的 window.floatBtn.*。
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
  if (!page) return 'no-page';
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const out = await new Promise((res) => {
    ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id === 1) res(m); });
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
    setTimeout(() => res({ timeout: true }), 8000);
  });
  try { ws.close(); } catch (e) { }
  return out.result && out.result.result ? out.result.result.value : (out.timeout ? 'CDP_TIMEOUT' : undefined);
}
/* 注意：先 SetProcessDPIAware，否则 SetWindowPos 的坐标会被 DPI 虚拟化放大 */
const RECT_PS = (hwnd) => `Add-Type -Namespace RC -Name U -MemberDefinition '
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr h, out RECT r);
[DllImport("user32.dll")] public static extern bool SetWindowPos(System.IntPtr h, System.IntPtr a, int x, int y, int cx, int cy, uint f);
public struct RECT { public int L, T, R, B; }
';
[void][RC.U]::SetProcessDPIAware();`;

function getRect(hwnd) {
  const s = PS(RECT_PS(hwnd) + ` $r = New-Object RC.U+RECT; [void][RC.U]::GetWindowRect([System.IntPtr]${hwnd}, [ref]$r); "{0}|{1}|{2}|{3}" -f $r.L, $r.T, ($r.R - $r.L), ($r.B - $r.T)`) || '';
  const a = s.split('|');
  return a.length >= 4 ? { x: +a[0], y: +a[1], w: +a[2], h: +a[3] } : null;
}
function setRect(hwnd, x, y, w, h) {
  return PS(RECT_PS(hwnd) + ` [void][RC.U]::SetWindowPos([System.IntPtr]${hwnd}, [System.IntPtr]::Zero, ${x}, ${y}, ${w}, ${h}, 0x14); 'ok'`);
}
function windowsOf(pid) {
  const s = PS(`Add-Type -Namespace LSW -Name U -MemberDefinition '
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, System.IntPtr l);
public delegate bool EnumWindowsProc(System.IntPtr h, System.IntPtr l);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint pid);
[DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr h, out RECT r);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h);
public struct RECT { public int L, T, R, B; }
';
[void][LSW.U]::SetProcessDPIAware();
$o = New-Object System.Collections.ArrayList;
[LSW.U]::EnumWindows({ param($h, $l)
  $p = 0; [void][LSW.U]::GetWindowThreadProcessId($h, [ref]$p)
  if ($p -eq ${pid}) { $r = New-Object LSW.U+RECT; [void][LSW.U]::GetWindowRect($h, [ref]$r)
    [void]$o.Add(("{0}|{1}|{2}|{3}|{4}" -f $h.ToInt64(), $r.L, $r.T, ($r.R-$r.L), ($r.B-$r.T))) }
  return $true }, [System.IntPtr]::Zero) | Out-Null;
$o -join ';'`) || '';
  return s ? s.split(';').filter(Boolean).map((row) => { const [hwnd, x, y, w, h] = row.split('|'); return { hwnd: Number(hwnd), x: +x, y: +y, w: +w, h: +h }; }) : [];
}
const isFloat = (v) => v.w === v.h && v.w >= 40 && v.w <= 120;
function lastLogLine(logPath) {
  try {
    const txt = fs.readFileSync(logPath, 'utf8');
    const m = [...txt.matchAll(/圆钮点击 ⇒ 栏在圆钮旁：按钮 (\{[^}]*\}) ⇒ 栏 (\{[^}]*\})（scope=(\w+)，主窗=(\{.*?\}|null)/g)];
    if (!m.length) return null;
    const last = m[m.length - 1];
    return { btn: JSON.parse(last[1]), bar: JSON.parse(last[2]), scope: last[3], main: last[4] === 'null' ? null : JSON.parse(last[4]) };
  } catch (e) { return null; }
}
const edges = (bar, main) => ({
  left: bar.x >= main.x, top: bar.y >= main.y,
  right: bar.x + bar.width <= main.x + main.width,
  bottom: bar.y + bar.height <= main.y + main.height,
  insideAll: bar.x >= main.x && bar.y >= main.y && bar.x + bar.width <= main.x + main.width && bar.y + bar.height <= main.y + main.height
});

(async () => {
  const app = await fx.launch({ project: 'AI产品经理', timeoutMs: 180000 });
  await sleep(16000);
  const targets = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const btnPage = (targets || []).find((t) => String(t.url || '').includes('float-button.html'));
  if (!btnPage) { console.log('❌ 没有圆钮页面'); await app.close(); return; }

  /* 主窗设成 800×600（放在 100,100） */
  const ws0 = windowsOf(app.pid);
  const float0 = ws0.find(isFloat);
  const mainW = ws0.filter((v) => !isFloat(v) && v.w > 300).sort((a, b) => (b.w * b.h) - (a.w * a.h))[0];
  if (!mainW) { console.log('❌ 找不到主窗'); await app.close(); return; }
  setRect(mainW.hwnd, 100, 100, 800, 600);
  await sleep(1200);
  const mainRect = getRect(mainW.hwnd);
  console.log('主窗（半屏）=', JSON.stringify(mainRect));

  /* 圆钮拖到主窗右下角 */
  const cur = windowsOf(app.pid).find(isFloat);
  const dx = (mainRect.x + mainRect.w - cur.w - 6) - cur.x;
  const dy = (mainRect.y + mainRect.h - cur.h - 6) - cur.y;
  await cdpEval(btnPage, `window.floatBtn.dragBy(${dx},${dy}); 'ok'`);
  await sleep(900);
  const btnAt = windowsOf(app.pid).find(isFloat);
  console.log('圆钮拖到主窗右下角 =', JSON.stringify(btnAt));

  /* app 档：栏必须整块在主窗内 */
  await app.eval("(async function(){ return JSON.stringify(await window.desktop.mini.setScope('app')); })()");
  await sleep(2000);
  const btn2 = windowsOf(app.pid).find(isFloat);
  await cdpEval(btnPage, "window.floatBtn.click(); 'ok'");
  await sleep(2500);
  const logA = lastLogLine(app.logPath);
  console.log('① app 档：按钮', JSON.stringify(logA && logA.btn), '⇒ 栏', JSON.stringify(logA && logA.bar), ' 主窗', JSON.stringify(logA && logA.main));
  if (logA && logA.bar && logA.main) console.log('   四边对照 =', JSON.stringify(edges(logA.bar, logA.main)));

  /* global 档：同位置允许超出主窗 */
  await app.eval("(async function(){ return JSON.stringify(await window.desktop.mini.setScope('global')); })()");
  await sleep(2000);
  await cdpEval(btnPage, "window.floatBtn.click(); 'ok'");
  await sleep(2500);
  const logG = lastLogLine(app.logPath);
  console.log('② global 档：按钮', JSON.stringify(logG && logG.btn), '⇒ 栏', JSON.stringify(logG && logG.bar), ' 主窗', JSON.stringify(logG && logG.main));
  if (logG && logG.bar && logG.main) console.log('   四边对照 =', JSON.stringify(edges(logG.bar, logG.main)), '（允许 false）');

  await app.close();
})().catch((e) => { console.log('FATAL ' + ((e && e.message) || e)); process.exit(1); });
