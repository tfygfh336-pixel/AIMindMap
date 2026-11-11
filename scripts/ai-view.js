/* AI 视角/面板操作的一行入口（走 CDP 调渲染层的 MM.aiView，不新增 IPC、不写盘）。
 *
 * 用法：
 *   node scripts/ai-view.js <port> <project> state
 *   node scripts/ai-view.js <port> <project> focus      <nodeId>
 *   node scripts/ai-view.js <port> <project> detail     <nodeId>
 *   node scripts/ai-view.js <port> <project> assoc      <assocId|-> <anchorNodeId>
 *   node scripts/ai-view.js <port> <project> preview    <nodeId> [rel]
 *
 * 例：
 *   node scripts/ai-view.js 9482 comnet focus md-root
 *   node scripts/ai-view.js 9482 comnet detail md-root
 *
 * 输出：一行 JSON（可直接被 AI 读）。成功 ok=true；用户正忙时 deferred=true（不打断，稍后再试）。
 */
'use strict';
const http = require('http');

const PORT = Number(process.argv[2] || 9482);
const PROJECT = process.argv[3] || 'comnet';
const ACTION = String(process.argv[4] || 'state');
const A1 = process.argv[5] || '';
const A2 = process.argv[6] || '';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (p) => new Promise((res, rej) => { http.get({ host: '127.0.0.1', port: PORT, path: p, timeout: 5000 }, (x) => { let d = ''; x.on('data', (c) => (d += c)); x.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej); });
const conn = (u) => new Promise((res, rej) => { const w = new WebSocket(u); w.onopen = () => res(w); w.onerror = () => rej(new Error('ws')); });
const send = (ws, m, p, ms) => new Promise((res) => {
  const id = Math.floor(Math.random() * 1e6);
  const to = setTimeout(() => res(null), ms || 30000);
  const h = (x) => { const z = JSON.parse(x.data); if (z.id !== id) return; clearTimeout(to); ws.removeEventListener('message', h); res(z); };
  ws.addEventListener('message', h);
  ws.send(JSON.stringify({ id, method: m, params: p || {} }));
});
const ev = async (ws, e, ms) => {
  const r = await send(ws, 'Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }, ms || 30000);
  if (!r || !r.result) return 'TIMEOUT';
  if (r.result.exceptionDetails) return 'EXC:' + String(r.result.exceptionDetails.text || '').slice(0, 300);
  return r.result.result ? String(r.result.result.value) : 'undefined';
};

const CALL = {
  state: 'window.MM.aiView.state()',
  focus: 'window.MM.aiView.focusNode(' + JSON.stringify(A1) + ')',
  detail: 'window.MM.aiView.openDetail(' + JSON.stringify(A1) + ')',
  assoc: 'window.MM.aiView.openAssoc(' + JSON.stringify(A1 === '-' ? '' : A1) + ', ' + JSON.stringify(A2 || '') + ')',
  preview: 'window.MM.aiView.openFilePreview(' + JSON.stringify(A1) + ', ' + JSON.stringify(A2 || '') + ')'
};

(async () => {
  if (!CALL[ACTION]) { console.log(JSON.stringify({ ok: false, reason: 'unknown-action', actions: Object.keys(CALL) })); process.exit(2); }
  const l = await get('/json');
  const t = l.filter((x) => /renderer\/index\.html/.test(x.url || ''))[0];
  if (!t) { console.log(JSON.stringify({ ok: false, reason: 'no-window', hint: 'node .review/20261110-dblclick/launch-vis.js ' + PORT })); process.exit(3); }
  const ws = await conn(t.webSocketDebuggerUrl);
  for (let i = 0; i < 90; i++) { if ((await ev(ws, '!!(window.MM && window.MM.aiView)', 6000)) === 'true') break; await sleep(1000); }
  const cur = await ev(ws, 'JSON.stringify({project:(window.MMApp.getState().project||{}).name||""})', 10000);
  let curProject = '';
  try { curProject = JSON.parse(cur).project || ''; } catch (e) { curProject = ''; }
  if (curProject !== PROJECT) {
    await ev(ws, '(async function(){ try { return String(await window.MMApp.openProject(' + JSON.stringify(PROJECT) + ')); } catch (e) { return "ERR:" + e.message; } })()', 180000);
    await sleep(2400);
  }
  const raw = await ev(ws, 'Promise.resolve(' + CALL[ACTION] + ').then((r) => JSON.stringify(r))', 60000);
  let out;
  try { out = JSON.parse(raw); } catch (e) { out = { ok: false, reason: 'bad-result', raw: String(raw).slice(0, 300) }; }
  console.log(JSON.stringify(out));
  process.exit(out && out.ok !== false ? 0 : 1);
})().catch((e) => { console.log(JSON.stringify({ ok: false, reason: 'runner-error', error: String((e && e.message) || e) })); process.exit(1); });
