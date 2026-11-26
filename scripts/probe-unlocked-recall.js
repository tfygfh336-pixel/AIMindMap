'use strict';
/**
 * probe-unlocked-recall.js —— 解锁状态下点圆钮能重新呼出（tmwwxerz8）
 *
 *   node scripts/probe-unlocked-recall.js
 *
 * ① 解锁（🔒 关）点圆钮 ⇒ 栏可见且 alwaysOnTop=false
 * ② 点别处（测试缝模拟）⇒ 栏隐藏
 * ③ 再点圆钮 ⇒ 栏重新出现（rect + visible），pinned 仍为 false
 * ④ 再点别处 ⇒ 又隐藏
 */
const path = require('path');
const fs = require('fs');
const http = require('http');
const { execFileSync } = require('child_process');
const fx = require(path.join(__dirname, '..', 'scripts', 'silent-fixture.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PS = (c) => String(execFileSync('powershell', ['-NoProfile', '-Command', c], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).trim();
const httpGet = (url) => new Promise((res, rej) => { http.get(url, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } }); }).on('error', rej); });
async function cdpEval(page, expression) {
  if (!page) return 'no-page';
  try {
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
    const out = await new Promise((res) => {
      ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id === 1) res(m); });
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
      setTimeout(() => res({ timeout: true }), 6000);
    });
    try { ws.close(); } catch (e) { }
    return out.result && out.result.result ? out.result.result.value : undefined;
  } catch (e) { return 'WS_ERR'; }
}
function rectOf(hwnd) {
  if (!hwnd) return null;
  const cmd = ["Add-Type -Namespace RC2 -Name U -MemberDefinition '",
    '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();',
    '[DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr h, out RECT r);',
    '[DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h);',
    "[DllImport(\"user32.dll\")] public static extern System.IntPtr GetWindowLongPtr(System.IntPtr h, int i);",
    'public struct RECT { public int L, T, R, B; }',
    "'; [void][RC2.U]::SetProcessDPIAware();",
    '$r = New-Object RC2.U+RECT; [void][RC2.U]::GetWindowRect([System.IntPtr]' + Number(hwnd) + ', [ref]$r);',
    '$ex = [RC2.U]::GetWindowLongPtr([System.IntPtr]' + Number(hwnd) + ', -20).ToInt64();',
    '("{0}|{1}|{2}|{3}|{4}|{5}" -f $r.L, $r.T, ($r.R-$r.L), ($r.B-$r.T), [RC2.U]::IsWindowVisible([System.IntPtr]' + Number(hwnd) + '), $ex)'].join(' ');
  const a = String(PS(cmd)).split('|');
  if (a.length < 6) return null;
  return { x: +a[0], y: +a[1], w: +a[2], h: +a[3], visible: a[4] === 'True', ex: +a[5], topmost: ((+a[5]) & 0x8) !== 0 };
}
(async () => {
  const app = await fx.launch({ project: 'AI产品经理', timeoutMs: 180000 });
  await sleep(16000);
  let tg = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const btnPage = (tg || []).find((t) => String(t.url || '').includes('float-button.html'));
  const mainPage = (tg || []).find((t) => /renderer\/index\.html/.test(String(t.url || '')));
  const st = async () => { const v = await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.state()); })()"); try { return JSON.parse(v); } catch (e) { return null; } };
  const pin = async () => { const v = await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.pinGet()); })()"); try { return JSON.parse(v); } catch (e) { return null; } };

  /* 先解锁 */
  await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.setPin(false)); })()");
  await sleep(400);

  /* ① 点圆钮 ⇒ 可见 + 不置顶 */
  await cdpEval(btnPage, "window.floatBtn.click(); 'ok'");
  await sleep(2400);
  let s1 = await st();
  console.log('① 解锁点圆钮：visible =', s1 && s1.visible, ' alwaysOnTop =', s1 && s1.alwaysOnTop, ' rect =', JSON.stringify(rectOf(s1 && s1.hwnd)));

  /* ② 点别处 ⇒ 隐藏 */
  await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.state()); })()");
  const barPage = (await httpGet('http://127.0.0.1:' + app.port + '/json/list') || []).find((t) => String(t.url || '').includes('mini-tool.html'));
  const out2 = await cdpEval(barPage, "(async function(){ try { return JSON.stringify(await window.mini.__testOutside()); } catch(e) { return 'ERR:'+e.message; } })()");
  console.log('   ② 触发 =', out2);
  await sleep(900);
  console.log('② 点别处后：visible =', (await st())?.visible);

  /* ③ 再点圆钮 ⇒ 重新出现，pinned 仍 false */
  await cdpEval(btnPage, "window.floatBtn.click(); 'ok'");
  await sleep(2400);
  const s3 = await st();
  console.log('③ 再点圆钮：visible =', s3 && s3.visible, ' rect =', JSON.stringify(rectOf(s3 && s3.hwnd)), ' pinGet =', JSON.stringify(await pin()));

  /* ④ 再点别处 ⇒ 又隐藏 */
  const barPage3 = (await httpGet('http://127.0.0.1:' + app.port + '/json/list') || []).find((t) => String(t.url || '').includes('mini-tool.html'));
  const out3 = await cdpEval(barPage3, "(async function(){ try { return JSON.stringify(await window.mini.__testOutside()); } catch(e) { return 'ERR:'+e.message; } })()");
  console.log('   ④ 触发 =', out3, ' barPage3 =', barPage3 ? 'ok' : 'null');
  await sleep(1500);
  console.log('④ 再点别处：visible =', (await st())?.visible);

  /* ⑤ 锁开着时点圆钮也要能呼到前台 */
  await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.setPin(true)); })()");
  await sleep(400);
  await cdpEval(btnPage, "window.floatBtn.click(); 'ok'");
  await sleep(2400);
  const s5 = await st();
  console.log('⑤ 锁定点圆钮：visible =', s5 && s5.visible, ' alwaysOnTop =', s5 && s5.alwaysOnTop, ' rect =', JSON.stringify(rectOf(s5 && s5.hwnd)), ' pinGet =', JSON.stringify(await pin()));

  await app.close();
})().catch((e) => { console.log('FATAL ' + ((e && e.message) || e)); process.exit(1); });
