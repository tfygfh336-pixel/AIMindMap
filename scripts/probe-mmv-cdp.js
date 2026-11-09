#!/usr/bin/env node
/* ============================================================
 * scripts/probe-mmv-cdp.js —— 用 CDP 在**侧栏页**里验证 mm-visual 渲染（只读，不写数据）
 * ------------------------------------------------------------
 * 为什么需要它：`ctx.exec` 跑在主窗口渲染层，拿不到侧栏（独立 WebContentsView）的 DOM。
 * 本探针用 **CDP**（Electron `--remote-debugging-port`）连到侧栏页，在**那个页面里**注入
 * 两段围栏（正例 / 坏 JSON），再按"**注入前的卡片数**"取**新增的那一张**来判：
 *   正例 ⇒ data-state=ok、卡内有 svg、原文**不可见**（原文块被 [data-mmv-hidden] 藏起来）
 *   负例 ⇒ data-state=error、`.dsh-mmv-err` 有原因文本、原文仍不可见
 * ⚠️ 坑（都踩过）：卡片是插在代码块**兄弟**位置（不在注入的容器里）；必须用**增量**取新卡，
 *    否则会读到上一轮留下的卡；"原文可见"要排除被 [data-mmv-hidden] 隐藏的那些。
 *
 * 用法：
 *   electron . --no-sandbox --remote-debugging-port=9333 --user-data-dir="<带插件 dsh-home 的 userData>"
 *   node scripts/probe-mmv-cdp.js --port=9333
 * 输出 JSON；退出码 0 = 探针跑通（不代表判据通过，判定看字段）。
 * ============================================================ */
'use strict';

const PORT = Number((process.argv.find((a) => a.startsWith('--port=')) || '--port=9333').slice(7)) || 9333;
const NONCE = String(Date.now()).slice(-6);   // 每轮唯一：插件按内容去重/缓存，重复 payload 不会再画一张
 const POS = JSON.stringify({ kind: 'flow', steps: [{ label: '解析-' + NONCE, note: 'A' }, { label: '渲染', note: 'B' }] });
const NEG = '{ "kind": "bad-' + NONCE + '", "steps": [ ';

async function listTargets() {
  const r = await fetch('http://127.0.0.1:' + PORT + '/json/list');
  return r.json();
}

function evalIn(ws, expression, id) {
  return new Promise((resolve, reject) => {
    const onMsg = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id !== id) return;
      ws.removeEventListener('message', onMsg);
      if (m.error) return reject(new Error(JSON.stringify(m.error)));
      if (m.result && m.result.exceptionDetails) {
        const d = m.result.exceptionDetails.exception && m.result.exceptionDetails.exception.description;
        return reject(new Error('页面抛错：' + String(d || '').slice(0, 200)));
      }
      const res = m.result && m.result.result;
      resolve(res && 'value' in res ? res.value : res);
    };
    ws.addEventListener('message', onMsg);
    ws.send(JSON.stringify({ id: id, method: 'Runtime.evaluate', params: { expression: expression, returnByValue: true, awaitPromise: true } }));
  });
}

const INJECT = (payload) => `(function(){
  var old = document.getElementById('zz-mmv-probe'); if (old) old.remove();
  var host = document.createElement('div'); host.id = 'zz-mmv-probe'; host.className = 'md-code-block';
  var pre = document.createElement('pre'); pre.className = 'md-code-block-pre';
  var code = document.createElement('code'); code.className = 'language-mm-visual';
  code.textContent = ${JSON.stringify(payload)};
  pre.appendChild(code); host.appendChild(pre); document.body.appendChild(host);
  return document.querySelectorAll('figure.dsh-mmv').length;
})()`;

const COUNT = `(function(){ return document.querySelectorAll('figure.dsh-mmv').length; })()`;

const READ = `(function(base){
  var all = Array.prototype.slice.call(document.querySelectorAll('figure.dsh-mmv'));
  var fresh = all.slice(Number(base) || 0);
  var card = fresh[fresh.length - 1] || null;
  var err = card ? card.querySelector('.dsh-mmv-err') : null;
  var raws = Array.prototype.slice.call(document.querySelectorAll('pre > code.language-mm-visual'));
  var visibleRaw = raws.filter(function (c) {
    var p = c;
    while (p) { if (p.hasAttribute && p.hasAttribute('data-mmv-hidden')) return false; p = p.parentElement; }
    return true;
  }).length;
  return JSON.stringify({
    newCards: fresh.length,
    state: card ? String(card.dataset.state || '') : '',
    kind: card ? String(card.dataset.kind || '') : '',
    svgCount: card ? card.querySelectorAll('svg').length : 0,
    errText: err ? String(err.textContent || '').slice(0, 90) : '',
    rawVisible: visibleRaw
  });
})`;

const CLEAN = `(function(base){
  var o = document.getElementById('zz-mmv-probe'); if (o) o.remove();
  var all = Array.prototype.slice.call(document.querySelectorAll('figure.dsh-mmv'));
  all.slice(Number(base) || 0).forEach(function (c) { c.remove(); });
  return true;
})`;

(async () => {
  const targets = await listTargets();
  const page = targets.filter((t) => t.type === 'page' && /127\.0\.0\.1:\d+/.test(t.url))[0]
    || targets.filter((t) => t.type === 'page')[0];
  if (!page) { console.error('✗ 没有可用 page target'); process.exit(2); }
  console.log('[cdp] 目标 = ' + page.title + ' ' + page.url);

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  let id = 0;
  const send = (expr) => evalIn(ws, expr, ++id);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const plugin = await send('(function(){ return document.documentElement.innerHTML.indexOf("dsh-mmv") >= 0; })()');
  console.log('[cdp] 插件特征出现 = ' + plugin);

  const base = Number(await send(COUNT)) || 0;

  await send(INJECT(POS));
  await sleep(1200);
  const positive = JSON.parse(await send(READ + '(' + base + ')'));
  await send(CLEAN + '(' + base + ')');
  await sleep(300);

  await send(INJECT(NEG));
  await sleep(1200);
  const negative = JSON.parse(await send(READ + '(' + base + ')'));
  await send(CLEAN + '(' + base + ')');

  console.log(JSON.stringify({ plugin: plugin, baseCards: base, positive: positive, negative: negative }, null, 2));
  ws.close();
  process.exit(0);
})().catch((e) => { console.error('✗ 探针失败：' + (e && e.message)); process.exit(1); });
