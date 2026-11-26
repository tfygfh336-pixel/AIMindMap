'use strict';
/**
 * probe-bubble-scope.js —— 新口径四项（tmwx73t7v）
 * ① app 档划词出气泡（可见性 + 按钮清单），与 global 一致
 * ② 「解释」= 开栏+自动发；「问一问」= 开栏不发
 * ③ 底部工具条降为一个入口（DOM）
 * ④ app 档圆钮夹在窗口内（rect 对照）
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
      setTimeout(() => res({ timeout: true }), 9000);
    });
    try { ws.close(); } catch (e) { }
    return out.result && out.result.result ? out.result.result.value : undefined;
  } catch (e) { return 'WS_ERR'; }
}
function allWins(pid) {
  const cmd = ["Add-Type -Namespace AW -Name U -MemberDefinition '",
    '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();',
    '[DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, System.IntPtr l);',
    'public delegate bool EnumWindowsProc(System.IntPtr h, System.IntPtr l);',
    '[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint pid);',
    '[DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr h, out RECT r);',
    'public struct RECT { public int L, T, R, B; }',
    "'; [void][AW.U]::SetProcessDPIAware();",
    '$o = New-Object System.Collections.ArrayList;',
    '[AW.U]::EnumWindows({ param($h, $l) $p = 0; [void][AW.U]::GetWindowThreadProcessId($h, [ref]$p);',
    ' if ($p -eq ' + Number(pid) + ') { $r = New-Object AW.U+RECT; [void][AW.U]::GetWindowRect($h, [ref]$r);',
    ' [void]$o.Add(("{0}|{1}|{2}|{3}|{4}" -f $r.L, $r.T, ($r.R-$r.L), ($r.B-$r.T))) }',
    ' return $true }, [System.IntPtr]::Zero) | Out-Null;',
    '$o -join ";"'].join(' ');
  const out = String(PS(cmd)) || '';
  return out ? out.split(';').filter(Boolean).map((r) => { const a = r.split('|'); return { x: +a[0], y: +a[1], w: +a[2], h: +a[3] }; }) : [];
}
function rectOf(hwnd) {
  if (!hwnd) return null;
  const cmd = ["Add-Type -Namespace RC3 -Name U -MemberDefinition '",
    '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();',
    '[DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr h, out RECT r);',
    'public struct RECT { public int L, T, R, B; }',
    "'; [void][RC3.U]::SetProcessDPIAware();",
    '$r = New-Object RC3.U+RECT; [void][RC3.U]::GetWindowRect([System.IntPtr]' + Number(hwnd) + ', [ref]$r);',
    '("{0}|{1}|{2}|{3}" -f $r.L, $r.T, ($r.R-$r.L), ($r.B-$r.T))'].join(' ');
  const a = String(PS(cmd)).split('|');
  return a.length >= 4 ? { x: +a[0], y: +a[1], w: +a[2], h: +a[3] } : null;
}
const BUBBLE_BTNS = "JSON.stringify(Array.prototype.map.call(document.querySelectorAll('.askp-bbtn'), function(b){ return (b.textContent||'').trim(); }))";
(async () => {
  const app = await fx.launch({ project: 'AI产品经理', timeoutMs: 180000 });
  await sleep(16000);
  const tg0 = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const mainPage = (tg0 || []).find((t) => /renderer\/index\.html/.test(String(t.url || '')));
  const st = async () => { const v = await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.state()); })()"); try { return JSON.parse(v); } catch (e) { return null; } };

  /* ③ 底部工具条：先选中一个节点让工具条出现 */
  await cdpEval(mainPage, "(function(){ try { var jm = MM.state.jm; var ids = Object.keys(jm.mind.nodes); MM.showNodeToolbar ? MM.showNodeToolbar(ids[1]) : null; return 'ok'; } catch(e){ return 'ERR:'+e.message; } })()");
  await sleep(600);
  console.log('③ 底部工具条按钮 =', await cdpEval(mainPage, "JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#mm-node-toolbar .mm-tb-btn'), function(b){ return (b.textContent||'').trim()+':'+(b.getAttribute('data-act')||''); }))"));

  /* ① global 档划词 → 气泡 */
  await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.setScope('global')); })()");
  await sleep(800);
  await cdpEval(mainPage, "(async function(){ try { return JSON.stringify(await window.desktop.mini.context({ brief: '测试划词', label: '测试' })); } catch(e){ return 'ERR:'+e.message; } })()");
  await sleep(2200);
  let tg = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  let barPage = (tg || []).find((t) => String(t.url || '').includes('mini-tool.html'));
  const g1 = { visible: (await st())?.visible, btns: await cdpEval(barPage, BUBBLE_BTNS) };
  console.log('① global 档：气泡 visible =', g1.visible, ' 按钮 =', g1.btns);

  /* ① app 档划词 → 气泡（同一套） */
  await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.setScope('app')); })()");
  await sleep(1000);
  await cdpEval(mainPage, "(async function(){ try { return JSON.stringify(await window.desktop.mini.hide()); } catch(e){ return 'ERR'; } })()");
  await sleep(600);
  await cdpEval(mainPage, "(async function(){ try { return JSON.stringify(await window.desktop.mini.context({ brief: '测试划词2', label: '测试2' })); } catch(e){ return 'ERR:'+e.message; } })()");
  await sleep(2400);
  tg = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  barPage = (tg || []).find((t) => String(t.url || '').includes('mini-tool.html'));
  const a1 = { visible: (await st())?.visible, btns: await cdpEval(barPage, BUBBLE_BTNS) };
  console.log('   app 档：气泡 visible =', a1.visible, ' 按钮 =', a1.btns, ' 与 global 一致 =', String(g1.btns) === String(a1.btns));

  /* ④ app 档圆钮夹在窗口内 */
  const s1 = await st();
  const btnR = rectOf(s1 && s1.floatHwnd);
  const mainState = JSON.parse(await cdpEval(mainPage, "(async function(){ try { return JSON.stringify(await window.desktop.__testMainState()); } catch(e){ return '{}'; } })()") || '{}');
  const mb = mainState.bounds || null;
  const mainR = mb ? { x: mb.x, y: mb.y, w: mb.width, h: mb.height } : null;
  console.log('④ app 档：圆钮 rect =', JSON.stringify(btnR), ' 主窗 rect =', JSON.stringify(mainR));

  /* ② 解释 / 问一问 */
  const entriesLen = (pg) => cdpEval(pg, "(function(){ var el=document.querySelector('#panel'); var a=el&&el.__askPanel; return String(a&&a.entries?a.entries.length:-1); })()");
  const entriesQ = (pg) => cdpEval(pg, "(function(){ var el=document.querySelector('#panel'); var a=el&&el.__askPanel; return String(a&&a.entries&&a.entries.length?a.entries[0].q:'').slice(0,80); })()");
  await cdpEval(barPage, "(function(){ var b=document.querySelector('[data-act=\\\"bubble-ask\\\"]'); if(b) b.click(); return 'ok'; })()");
  await sleep(1500);
  const afterAsk = await entriesLen(barPage);
  console.log('② 问一问：entries =', afterAsk, '（应为 0）');

  await cdpEval(barPage, "(function(){ var el=document.querySelector('#panel'); var p=el&&el.__askPanel; if(p){ p.setStage('bubble'); } return 'ok'; })()");
  await sleep(900);
  const tg2 = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const barPage2 = (tg2 || []).find((t) => String(t.url || '').includes('mini-tool.html'));
  await cdpEval(barPage2, "(function(){ var b=document.querySelector('[data-act=\\\"bubble-explain\\\"]'); if(b) b.click(); return 'ok'; })()");
  await sleep(4000);
  const afterExplain = await entriesLen(barPage2);
  const firstMsg = await entriesQ(barPage2);
  console.log('② 解释：消息条数 =', afterExplain, ' 首条 =', JSON.stringify(firstMsg));

  await app.close();
})().catch((e) => { console.log('FATAL ' + ((e && e.message) || e)); process.exit(1); });
