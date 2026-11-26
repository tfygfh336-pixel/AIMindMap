'use strict';
/**
 * probe-scope-float.js —— 三档作用域下「圆钮 / 栏」的显示规则自证（tmwt1ye5c）。
 *
 *   node scripts/probe-scope-float.js
 *
 * 四条读数：
 *   ① app 档：圆钮在主窗 rect 内；主窗最小化 ⇒ 圆钮消失；恢复 ⇒ 回来
 *   ② global 档：圆钮能拖出应用窗口；点击后栏出现在圆钮旁边（给 rect 与相对偏移）
 *   ③ 两档下栏是同一个窗口、同一套 UI（同一 URL + 同几条样式读数）
 *   ④ 栏默认置顶（WS_EX_TOPMOST）
 *
 * 不注入键鼠：拖动/点击走 CDP 调圆钮自己页面的 window.floatBtn.*；最小化用 Win32 对我们自己的窗口做。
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
  if (out.result && out.result.result) return out.result.result.value;
  return out.timeout ? 'CDP_TIMEOUT' : undefined;
}

async function cdpCall(page, method, params) {
  if (!page) return null;
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  const out = await new Promise((res) => {
    ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id === 1) res(m); });
    ws.send(JSON.stringify({ id: 1, method, params: params || {} }));
    setTimeout(() => res({ timeout: true }), 8000);
  });
  try { ws.close(); } catch (e) { }
  return out && out.result ? out.result : null;
}
async function windowBoundsOf(page) {
  const r = await cdpCall(page, "Browser.getWindowForTarget", { targetId: page.id });
  return r && r.bounds ? { x: Math.round(r.bounds.left), y: Math.round(r.bounds.top), w: Math.round(r.bounds.width), h: Math.round(r.bounds.height), topmost: true } : null;
}
/* 栏的真实几何：读应用自己那行日志（它打印的就是 setBounds 之后的值），再用枚举窗口核对 */
function lastBarFromLog(logPath) {
  try {
    const txt = fs.readFileSync(logPath, "utf8");
    const m = [...txt.matchAll(/圆钮点击 ⇒ 栏在圆钮旁：按钮 (\{[^}]*\}) ⇒ 栏 (\{[^}]*\})（scope=(\w+)/g)];
    if (!m.length) return null;
    const last = m[m.length - 1];
    return { btn: JSON.parse(last[1]), bar: JSON.parse(last[2]), scope: last[3] };
  } catch (e) { return null; }
}
const WIN_PS = (pid) => `Add-Type -Namespace SW -Name U -MemberDefinition '
[DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, System.IntPtr l);
public delegate bool EnumWindowsProc(System.IntPtr h, System.IntPtr l);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint pid);
[DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr h, out RECT r);
[DllImport("user32.dll", EntryPoint="GetWindowLongPtr")] public static extern System.IntPtr GetWindowLongPtr(System.IntPtr h, int i);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h);
public struct RECT { public int L, T, R, B; }
';
$o = New-Object System.Collections.ArrayList;
[SW.U]::EnumWindows({ param($h, $l)
  $p = 0; [void][SW.U]::GetWindowThreadProcessId($h, [ref]$p)
  if ($p -eq ${pid}) {
    $r = New-Object SW.U+RECT; [void][SW.U]::GetWindowRect($h, [ref]$r)
    $ex = [SW.U]::GetWindowLongPtr($h, -20).ToInt64()
    [void]$o.Add(("{0}|{1}|{2}|{3}|{4}|{5}|{6}" -f $h.ToInt64(), $r.L, $r.T, ($r.R-$r.L), ($r.B-$r.T), [SW.U]::IsWindowVisible($h), $ex))
  }
  return $true
}, [System.IntPtr]::Zero) | Out-Null;
$o -join ';'`;

function windowsOf(pid) {
  const s = PS(WIN_PS(pid)) || '';
  if (!s) return [];
  return s.split(';').filter(Boolean).map((row) => {
    const [hwnd, x, y, w, h, visible, ex] = row.split('|');
    return { hwnd: Number(hwnd), x: +x, y: +y, w: +w, h: +h, visible: visible === 'True', ex: Number(ex), topmost: (Number(ex) & 0x8) !== 0 };
  });
}

function rectOf(hwnd) {
  if (!hwnd) return null;
  const s = PS(`Add-Type -Namespace HR -Name U -MemberDefinition '
[DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr h, out RECT r);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h);
public struct RECT { public int L, T, R, B; }
'; $r = New-Object HR.U+RECT; [void][HR.U]::GetWindowRect([System.IntPtr]${hwnd}, [ref]$r); "{0}|{1}|{2}|{3}|{4}" -f $r.L, $r.T, ($r.R-$r.L), ($r.B-$r.T), [HR.U]::IsWindowVisible([System.IntPtr]${hwnd})`) || '';
  const a = s.split('|');
  if (a.length < 5) return null;
  return { x: +a[0], y: +a[1], w: +a[2], h: +a[3], visible: a[4] === 'True' };
}

const isFloat = (v) => v.visible && v.w === v.h && v.w >= 40 && v.w <= 120;
const inside = (r, outer) => !!(r && outer) && r.x >= outer.x && r.y >= outer.y && r.x + r.w <= outer.x + outer.w && r.y + r.h <= outer.y + outer.h;

async function setScope(app, v) {
  return await app.eval("(async function(){ return JSON.stringify(await window.desktop.mini.setScope('" + v + "')); })()");
}

(async () => {
  const app = await fx.launch({ project: 'AI产品经理', timeoutMs: 180000 });
  const store = path.join(app.userData, 'float-button.json');
  try { fs.writeFileSync(store, JSON.stringify({ x: 700, y: 300 }, null, 2)); } catch (e) { }
  await sleep(16000);

  const mainHwnd = fx.mainWindowHandle(app.pid);
  /* 主窗：优先用画布页面（renderer/index.html）所属窗口的 CDP bounds；取不到再退回枚举最大窗口 */
  const tg0 = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const mainPage0 = (tg0 || []).find((t) => /renderer\/index\.html/.test(String(t.url || '')));
  const mainRect = (await windowBoundsOf(mainPage0)) || (function () { const ws0 = windowsOf(app.pid).filter((v) => !isFloat(v)); return ws0.sort((a, b) => (b.w * b.h) - (a.w * a.h))[0]; })();
  const targets = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const btnPage = (targets || []).find((t) => String(t.url || '').includes('float-button.html'));
  if (!btnPage) { console.log('❌ 没有圆钮页面'); await app.close(); return; }
  console.log('主窗 =', JSON.stringify(mainRect), ' hwnd =', mainHwnd);

  /* 把主窗缩到 600x400，这样才能真正对照 app/global 两档的夹取范围 */
  const mainH2 = mainRect && mainRect.hwnd ? mainRect.hwnd : 0;
  if (mainH2) {
    PS("Add-Type -Namespace MV -Name U -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool SetWindowPos(System.IntPtr h, System.IntPtr a, int x, int y, int cx, int cy, uint f);'; [void][MV.U]::SetWindowPos([System.IntPtr]" + mainH2 + ", [System.IntPtr]::Zero, 100, 100, 600, 400, 0x14); 'ok'");
    await sleep(1200);
    console.log('缩小主窗后 =', JSON.stringify(rectOf(mainH2)));
  }

  /* ---------- ② global ---------- */
  await setScope(app, 'global');
  await sleep(2500);
  let ws = windowsOf(app.pid);
  let btn = ws.find(isFloat);
  const g0 = btn ? [btn.x, btn.y] : null;
  await cdpEval(btnPage, "window.floatBtn.dragBy(-520,260); 'ok'");
  await sleep(900);
  ws = windowsOf(app.pid); btn = ws.find(isFloat);
  const g1 = btn ? [btn.x, btn.y] : null;
  console.log('② global 拖动：', JSON.stringify(g0), '→', JSON.stringify(g1), ' 拖出应用 =', btn && mainRect ? !inside(btn, mainRect) : 'n/a');

  await cdpEval(btnPage, "window.floatBtn.click(); 'ok'");
  await sleep(2500);
  ws = windowsOf(app.pid);
  btn = ws.find(isFloat);
  const tgB = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const barPageNow = (tgB || []).find((t) => String(t.url || '').includes('mini-tool.html'));
  const barG = (await windowBoundsOf(barPageNow)) || ws.filter((v) => v.visible && !isFloat(v) && v.hwnd !== mainHwnd && v.w >= 200).sort((a, b) => a.w - b.w)[0];
  const rel = (barG && btn) ? { dx: barG.x - btn.x, dy: barG.y - btn.y, above: barG.y + barG.h <= btn.y } : null;
  const lg = lastBarFromLog(app.logPath);
  if (lg) console.log('   （产品自报几何）按钮', JSON.stringify(lg.btn), '⇒ 栏', JSON.stringify(lg.bar), ' scope=', lg.scope);
  console.log('   global 栏：圆钮', JSON.stringify([btn.x, btn.y, btn.w]), ' 栏', JSON.stringify([barG.x, barG.y, barG.w, barG.h]), ' 相对 =', JSON.stringify(rel));
  console.log('④ 栏置顶 =', barG ? barG.topmost : 'n/a');

  let tg = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const barPageG = (tg || []).find((t) => String(t.url || '').includes('mini-tool.html'));
  const styleG = await cdpEval(barPageG, "JSON.stringify({ page: location.pathname.split('/').pop(), bg: getComputedStyle(document.body).backgroundColor, color: getComputedStyle(document.body).color, font: getComputedStyle(document.body).fontFamily.slice(0, 24) })");

  /* ---------- ① app ---------- */
  await setScope(app, 'app');
  await sleep(3000);
  ws = windowsOf(app.pid);
  btn = ws.find(isFloat);
  console.log('① app：主窗', JSON.stringify(mainRect), ' 圆钮', btn ? JSON.stringify([btn.x, btn.y, btn.w]) : null, ' 在主窗内 =', btn ? inside(btn, mainRect) : 'n/a');

  if (mainHwnd) {
    PS(`Add-Type -Namespace MZ -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int c);'; [void][MZ.U]::ShowWindow([System.IntPtr]${mainHwnd}, 6); 'ok'`);
    await sleep(1600);
    console.log('   主窗最小化后圆钮可见 =', !!(windowsOf(app.pid).find(isFloat)), '（false 才对）');
    PS(`Add-Type -Namespace MZ2 -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int c);'; [void][MZ2.U]::ShowWindow([System.IntPtr]${mainHwnd}, 9); 'ok'`);
    await sleep(1600);
    console.log('   主窗恢复后圆钮可见 =', !!(windowsOf(app.pid).find(isFloat)));
  }

  await cdpEval(btnPage, "window.floatBtn.click(); 'ok'");
  await sleep(2500);
  ws = windowsOf(app.pid);
  const tgA = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const barPageA0 = (tgA || []).find((t) => String(t.url || '').includes('mini-tool.html'));
  const barA = (await windowBoundsOf(barPageA0)) || ws.filter((v) => v.visible && !isFloat(v) && v.hwnd !== mainHwnd && v.w >= 200).sort((a, b) => a.w - b.w)[0];
  console.log('   app 栏 =', barA ? JSON.stringify([barA.x, barA.y, barA.w, barA.h]) : 'null', ' 置顶 =', barA ? barA.topmost : 'n/a');

  const tg2 = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const barPageA = (tg2 || []).find((t) => String(t.url || '').includes('mini-tool.html'));
  const styleA = await cdpEval(barPageA, "JSON.stringify({ page: location.pathname.split('/').pop(), bg: getComputedStyle(document.body).backgroundColor, color: getComputedStyle(document.body).color, font: getComputedStyle(document.body).fontFamily.slice(0, 24) })");
  console.log('③ 两档栏：global =', styleG);
  console.log('            app    =', styleA);
  console.log('            同一套 UI =', String(styleG) === String(styleA));

  await app.close();
  await sleep(2000);
  console.log('收尾：退出后窗口数 =', windowsOf(app.pid).length);
})().catch((e) => { console.log('FATAL ' + ((e && e.message) || e)); process.exit(1); });
