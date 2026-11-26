'use strict';
/**
 * probe-bar-ui.js —— 悬浮栏两个 UI 问题（tmwuj320i）
 *
 *   node scripts/probe-bar-ui.js
 *
 * ① 无引用时快捷指令行不渲染；有引用才出现（挂一条引用前后对照）
 * ② 置顶锁开：alwaysOnTop=true 且 WS_EX_TOPMOST；关：不是 TOPMOST
 * ③ 开关各一次，读数变化正确
 */
const path = require('path');
const fs = require('fs');
const http = require('http');
const { execFileSync } = require('child_process');
const fx = require(path.join(__dirname, '..', 'scripts', 'silent-fixture.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PS = (c) => String(execFileSync('powershell', ['-NoProfile', '-Command', c], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).trim();
const httpGet = (url) => new Promise((res, rej) => {
  http.get(url, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } }); }).on('error', rej);
});
async function cdpEval(page, expression) {
  if (!page) return 'no-page';
  try {
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
    const out = await new Promise((res) => {
      ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id === 1) res(m); });
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
      setTimeout(() => res({ timeout: true }), 8000);
    });
    try { ws.close(); } catch (e) { }
    return out.result && out.result.result ? out.result.result.value : (out.timeout ? 'CDP_TIMEOUT' : undefined);
  } catch (e) { return 'WS_ERR'; }
}
/* 栏窗口的 WS_EX_TOPMOST：从我们进程里按"栏形状"找 */
function barsTopmost(pid) {
  const s = PS(`Add-Type -Namespace BT -Name U -MemberDefinition '
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, System.IntPtr l);
public delegate bool EnumWindowsProc(System.IntPtr h, System.IntPtr l);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint pid);
[DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr h, out RECT r);
[DllImport("user32.dll", EntryPoint="GetWindowLongPtr")] public static extern System.IntPtr GetWindowLongPtr(System.IntPtr h, int i);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h);
public struct RECT { public int L, T, R, B; }
'; [void][BT.U]::SetProcessDPIAware();
$o = New-Object System.Collections.ArrayList;
[BT.U]::EnumWindows({ param($h, $l)
  $p = 0; [void][BT.U]::GetWindowThreadProcessId($h, [ref]$p)
  if ($p -eq ${pid}) {
    $r = New-Object BT.U+RECT; [void][BT.U]::GetWindowRect($h, [ref]$r)
    $w = $r.R - $r.L; $hh = $r.B - $r.T
    if ($w -ge 200 -and $hh -ge 30 -and $w -ne $hh -and [BT.U]::IsWindowVisible($h)) {
      $ex = [BT.U]::GetWindowLongPtr($h, -20).ToInt64()
      [void]$o.Add(("{0}|{1}|{2}|{3}|{4}" -f $h.ToInt64(), $r.L, $r.T, $w, $hh, (($ex -band 0x8) -ne 0)))
    }
  }
  return $true }, [System.IntPtr]::Zero) | Out-Null;
$o -join ';'`) || '';
  return s ? s.split(';').filter(Boolean).map((r) => { const a = r.split('|'); return { hwnd: +a[0], x: +a[1], y: +a[2], w: +a[3], h: +a[4], topmost: a[5] === 'True' }; }) : [];
}

/* 直接按 HWND 读扩展样式（比枚举窗口猜哪一扇更稳） */
function exOf(hwnd) {
  if (!hwnd) return { ex: 0, visible: false, topmost: false };
  const cmd = [
    "Add-Type -Namespace EXB -Name U -MemberDefinition '",
    '[DllImport("user32.dll")] public static extern System.IntPtr GetWindowLongPtr(System.IntPtr h, int i);',
    '[DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h);',
    "';",
    '$ex = [EXB.U]::GetWindowLongPtr([System.IntPtr]' + Number(hwnd) + ', -20).ToInt64();',
    '$v = [EXB.U]::IsWindowVisible([System.IntPtr]' + Number(hwnd) + ');',
    '("{0}|{1}" -f $ex, $v)'
  ].join(" ");
  const s2 = PS(cmd) || "";
  const a = String(s2).split("|");
  const ex = Number(a[0]) || 0;
  return { ex: ex, visible: a[1] === "True", topmost: (ex & 0x8) !== 0 };
}

function lastBarRect(logPath) {
  try {
    const t = fs.readFileSync(logPath, "utf8");
    const m = [...t.matchAll(/圆钮点击 ⇒ 栏最终几何：按钮 (\{[^}]*\}) ⇒ 栏 (\{[^}]*\})/g)];
    return m.length ? JSON.parse(m[m.length - 1][2]) : null;
  } catch (e) { return null; }
}

(async () => {
  const app = await fx.launch({ project: 'AI产品经理', timeoutMs: 180000 });
  await sleep(16000);
  let tg = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const btnPage = (tg || []).find((t) => String(t.url || '').includes('float-button.html'));
  const mainPage = (tg || []).find((t) => /renderer\/index\.html/.test(String(t.url || '')));
  if (!btnPage) { console.log('❌ 没有圆钮页面'); await app.close(); return; }

  /* 开栏 */
  await cdpEval(btnPage, "window.floatBtn.click(); 'ok'");
  await sleep(2600);
  tg = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  let barPage = (tg || []).find((t) => String(t.url || '').includes('mini-tool.html'));
  const has = async () => await cdpEval(barPage, "document.querySelectorAll('.askp-quick').length + '|' + document.querySelectorAll('.askp-quick [data-act=\"quick\"], .askp-quick [data-act=\"quick-add\"]').length");
  console.log('① 无引用时：.askp-quick 个数 | 其中的按钮数 =', await has());

  /* 挂一条引用（走面板自己的 setAttached，等价于划词/投放进来的那条） */
  const attached = await cdpEval(mainPage, "(async function(){ try { var p = window.desktop.mini; return 'n/a'; } catch(e){ return 'n/a'; } })()");
  const attachViaUi = await cdpEval(barPage, "(function(){ try { var el = document.querySelector('#panel'); var api = el && el.__askPanel; if (!api) return 'no-api'; api.setAttached({ brief: '测试引用', label: '测试' }); if (api.render) api.render(); return 'attached'; } catch(e){ return 'ERR:'+e.message; } })()");
  await sleep(800);
  console.log('   attach 调用 =', attachViaUi, ' ⇒ 现在 .askp-quick 个数 | 按钮数 =', await has());

  /* ② 置顶锁 */
  const pinOn = await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.setPin(true)); })()");
  await sleep(700);
  const stOn = JSON.parse(await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.state()); })()") || '{}');
  /* 先确保栏开着（前面的 attach/点击可能把它收起），再读 z 序 */
  const stBefore = JSON.parse(await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.state()); })()") || '{}');
  if (!stBefore.visible) { await cdpEval(btnPage, "window.floatBtn.click(); 'ok'"); await sleep(2000); }
  const br = lastBarRect(app.logPath);
  const pick = (list) => (br ? list.find((b) => Math.abs(b.x - br.x) <= 2 && Math.abs(b.y - br.y) <= 2) : null);
  const barsOn = barsTopmost(app.pid);
  const barOn = barsOn.find((b) => b.hwnd === stOn.hwnd) || pick(barsOn) || barsOn.filter((b) => b.w !== 1616)[0] || null;
  const exOn = exOf(stOn.hwnd);
  console.log('② 开锁：setPin =', pinOn, ' alwaysOnTop =', stOn.alwaysOnTop, ' 栏 hwnd =', stOn.hwnd, ' WS_EX =', JSON.stringify(exOn), ' 产品自报 rect =', JSON.stringify(br));

  const pinOff = await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.setPin(false)); })()");
  await sleep(700);
  const stOff = JSON.parse(await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.state()); })()") || '{}');
  const barsOff = barsTopmost(app.pid);
  const barOff = barsOff.find((b) => b.hwnd === stOff.hwnd) || pick(barsOff) || barsOff.filter((b) => b.w !== 1616)[0] || null;
  const exOff = exOf(stOff.hwnd);
  console.log('③ 关锁：setPin =', pinOff, ' alwaysOnTop =', stOff.alwaysOnTop, ' 栏 hwnd =', stOff.hwnd, ' WS_EX =', JSON.stringify(exOff));

  await app.close();
})().catch((e) => { console.log('FATAL ' + ((e && e.message) || e)); process.exit(1); });
