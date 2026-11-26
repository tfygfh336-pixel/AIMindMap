'use strict';
/**
 * probe-bar-toggle.js —— 圆钮开关 + 栏的显式关闭（tmwudrdw6）
 *
 *   node scripts/probe-bar-toggle.js
 *
 * ① 点圆钮 ⇒ 栏出现（圆钮 rect + 栏 rect）
 * ② 再点圆钮 ⇒ 栏消失（栏 visible=false）
 * ③ 栏上的 ✕ ⇒ 栏收起（点击前后 visible）
 * ④ 关/再开时圆钮位置与主窗 rect 不变
 *
 * 不注入键鼠：点击走 CDP 调圆钮页面里的 window.floatBtn.click()，✕ 走 CDP 点页面里那个按钮。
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
  if (!page) return undefined;
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const out = await new Promise((res) => {
    ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id === 1) res(m); });
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
    setTimeout(() => res({ timeout: true }), 8000);
  });
  try { ws.close(); } catch (e) { }
  return out.result && out.result.result ? out.result.result.value : undefined;
}
function wins(pid) {
  const s = PS(`Add-Type -Namespace TB2 -Name U -MemberDefinition '
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, System.IntPtr l);
public delegate bool EnumWindowsProc(System.IntPtr h, System.IntPtr l);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint pid);
[DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr h, out RECT r);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h);
public struct RECT { public int L, T, R, B; }
'; [void][TB2.U]::SetProcessDPIAware();
$o = New-Object System.Collections.ArrayList;
[TB2.U]::EnumWindows({ param($h, $l)
  $p = 0; [void][TB2.U]::GetWindowThreadProcessId($h, [ref]$p)
  if ($p -eq ${pid}) { $r = New-Object TB2.U+RECT; [void][TB2.U]::GetWindowRect($h, [ref]$r)
    [void]$o.Add(("{0}|{1}|{2}|{3}|{4}|{5}" -f $h.ToInt64(), $r.L, $r.T, ($r.R-$r.L), ($r.B-$r.T), [TB2.U]::IsWindowVisible($h))) }
  return $true }, [System.IntPtr]::Zero) | Out-Null;
$o -join ';'`) || '';
  return s ? s.split(';').filter(Boolean).map((row) => { const [hwnd, x, y, w, h, v] = row.split('|'); return { hwnd: +hwnd, x: +x, y: +y, w: +w, h: +h, visible: v === 'True' }; }) : [];
}
const isFloat = (v) => v.visible && v.w === v.h && v.w >= 40 && v.w <= 120;
/* 主窗：宽度 ≥ 1200 的最大那扇（避开 1200×624 的副窗与栏窗） */
const isMain = (v) => v.w >= 1200;
function fgInfo() {
  const PSFG = [
    "Add-Type -Namespace FGB -Name W -MemberDefinition '",
    "[DllImport(\"user32.dll\")] public static extern System.IntPtr GetForegroundWindow();",
    "[DllImport(\"user32.dll\")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint pid);",
    "'; $h=[FGB.W]::GetForegroundWindow(); $p=0; [void][FGB.W]::GetWindowThreadProcessId($h,[ref]$p);",
    " (\"{0}|{1}\" -f $h.ToInt64(), $p)"
  ].join("");
  const a = String(PS(PSFG)).split("|");
  return { hwnd: a[0], pid: Number(a[1]) };
}

function lastBarFromLog(logPath) {
  try {
    const txt = fs.readFileSync(logPath, 'utf8');
    const m = [...txt.matchAll(/圆钮点击 ⇒ 栏在圆钮旁：按钮 (\{[^}]*\}) ⇒ 栏 (\{[^}]*\})/g)];
    if (!m.length) return null;
    return { btn: JSON.parse(m[m.length - 1][1]), bar: JSON.parse(m[m.length - 1][2]) };
  } catch (e) { return null; }
}

(async () => {
  const app = await fx.launch({ project: 'AI产品经理', timeoutMs: 180000 });
  await sleep(16000);
  let tg = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const btnPage = (tg || []).find((t) => String(t.url || '').includes('float-button.html'));
  const mainPage = (tg || []).find((t) => /renderer\/index\.html/.test(String(t.url || '')));
  if (!btnPage) { console.log('❌ 没有圆钮页面'); await app.close(); return; }

  const st = async () => { const v = await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.state()); })()"); try { return JSON.parse(v); } catch (e) { return null; } };
  const geo = () => { const all = wins(app.pid); return { float: all.find(isFloat) || null, main: all.filter(isMain).sort((a, b) => (b.w * b.h) - (a.w * a.h))[0] || null }; };

  const g0 = geo();
  const f0 = g0.float ? [g0.float.x, g0.float.y, g0.float.w] : null;
  const m0 = g0.main ? [g0.main.x, g0.main.y, g0.main.w, g0.main.h] : null;
  console.log('初始：圆钮', JSON.stringify(f0), ' 栏可见 =', (await st())?.visible, ' 主窗 =', JSON.stringify(m0));

  /* ① 点一次 ⇒ 开 */
  const fgBefore = fgInfo();
  await cdpEval(btnPage, "window.floatBtn.click(); 'ok'");
  await sleep(2200);
  const fgAfter = fgInfo();
  const s1 = await st();

  console.log('   前台：', JSON.stringify(fgBefore), '⇒', JSON.stringify(fgAfter), ' 我们成为前台 =', fgAfter.pid === app.pid);
  const lg1 = lastBarFromLog(app.logPath);
  const g1 = geo();
  console.log('① 点击后：栏 visible =', s1 && s1.visible, ' 栏 rect(产品自报) =', JSON.stringify(lg1 && lg1.bar), ' 圆钮 =', JSON.stringify(g1.float ? [g1.float.x, g1.float.y, g1.float.w] : null));

  /* ② 再点一次 ⇒ 关 */
  await cdpEval(btnPage, "window.floatBtn.click(); 'ok'");
  await sleep(2500);
  const s2 = await st();
  console.log('② 再点一次：栏 visible =', s2 && s2.visible, '（false 才对）');

  /* ③ 再开一次，然后点栏里的 ✕ */
  await cdpEval(btnPage, "window.floatBtn.click(); 'ok'");
  await sleep(2200);
  const before3 = (await st())?.visible;
  tg = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const barPage = (tg || []).find((t) => String(t.url || '').includes('mini-tool.html'));
  const hasClose = await cdpEval(barPage, "String(!!document.querySelector('[data-act=\"close\"]'))");
  const clicked = await cdpEval(barPage, "(function(){ var b=document.querySelector('[data-act=\"close\"]'); if(!b) return 'no-btn'; b.click(); return 'clicked'; })()");
  await sleep(1500);
  const after3 = (await st())?.visible;
  console.log('③ 栏上有 ✕ =', hasClose, ' 已点 =', clicked, ' 点击前 visible =', before3, ' 点击后 visible =', after3);

  /* ④ 圆钮 / 主窗 rect 有没有被影响 */
  const g2 = geo();
  const f1 = g2.float ? [g2.float.x, g2.float.y, g2.float.w] : null;
  const m1 = g2.main ? [g2.main.x, g2.main.y, g2.main.w, g2.main.h] : null;
  console.log('④ 圆钮 前', JSON.stringify(f0), '⇒ 后', JSON.stringify(f1), ' 一致 =', JSON.stringify(f0) === JSON.stringify(f1));
  console.log('   主窗 前', JSON.stringify(m0), '⇒ 后', JSON.stringify(m1), ' 一致 =', JSON.stringify(m0) === JSON.stringify(m1));

  await app.close();
})().catch((e) => { console.log('FATAL ' + ((e && e.message) || e)); process.exit(1); });
