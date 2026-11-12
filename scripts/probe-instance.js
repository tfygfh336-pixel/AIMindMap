#!/usr/bin/env node
/* ============================================================
 * scripts/probe-instance.js —— 把"探针实例起不来"变成可复用、可自动化的一件事（卡 tmwe0wwia）
 * ------------------------------------------------------------
 * 今晚所有真机验证都卡在同一件事：实例起不来 / 一连就死。已记录的三种失败形态：
 *   · 只到 `DevTools listening`，但 `/json/list` 里**没有 file: target**
 *   · `/json/list` **ECONNRESET**（TCP 通、HTTP 不答）
 *   · 选大项目（comnet 5956 节点）后 **renderer 主线程被占满** ⇒ `Runtime.enable` 超时
 *
 * 本脚本把"起 + 等 + 连 + 切项目 + 收尾"固定成一条命令，并且**把失败点分类打印**：
 *   连接拒绝(ECONNREFUSED) / 连接被重置(ECONNRESET) / 无 file: target / Runtime.enable 超时 / switchProject 超时
 *
 * 用法：
 *   node scripts/probe-instance.js                          # 只起实例，等到 file: target
 *   node scripts/probe-instance.js --project=学习链路-7书     # 起好后切项目（带超时+重试）
 *   node scripts/probe-instance.js --project=comnet --timeout=90000 --retries=2
 *   可选：--port=9401  --user-data-dir=D:/tmp/xx  --keep（不删 userData）  --json
 *
 * 退出码：0 成功；1 起不来/超时；2 起来了但切项目失败
 * ⚠️ 不碰产品代码；userData 默认落 `D:/tmp/`（ASCII、不带 `!`），结束时删（--keep 除外）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const valOf = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
const flagVal = (name, d) => {
  const i = argv.findIndex((a) => a === name || a.startsWith(name + '='));
  if (i < 0) return d;
  const a = argv[i];
  if (a.includes('=')) return a.slice(a.indexOf('=') + 1);
  return argv[i + 1] || d;
};

const PORT = Number(flagVal('--port', 0)) || (9400 + Math.floor(Math.random() * 400));
const PROJECT = flagVal('--project', null);
const WAIT_MS = Number(flagVal('--timeout', 60000));         // 等 file: target 的上限
const EVAL_TIMEOUT = Number(flagVal('--eval-timeout', 20000)); // Runtime.enable / switchProject 上限
const RETRIES = Number(flagVal('--retries', 1));
const KEEP = has('--keep');
const JSON_OUT = has('--json');
const TS = Date.now();

/* userData 候选：D:/tmp 优先（ASCII、不带 `!`）；D:/tmp 建锁被拒时退到工程同级 ASCII 目录。
 * ⚠️ 2026-11-12 实测：`D:/tmp` 在部分会话里会让 Chromium 报
 *    `process_singleton_win.cc:318 Lock file can not be created: 拒绝访问 (0x5)` ⇒ 必须留退路。 */
/* 顺序有讲究：2026-11-13 实测 ** 对 electron 不可写**
 *   (，node 自己写得进、应用写不进 ⇒ ACL 差异)，
 *   所以把**已知可写**的  那档放第一， 只作备选（仍按卡里要求保留）。 */
const CANDIDATES = [
  flagVal('--user-data-dir', null),
  path.join(path.dirname(ROOT), 'aimm-probe-ud-' + TS),
  path.join('D:/tmp', 'probe-ud-' + TS),
].filter(Boolean);

const log = (...a) => { if (!JSON_OUT) console.log(...a); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 一次 /json/list 探测，把失败点分类 */
function listOnce(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: port, path: '/json/list', timeout: 2500 }, (res) => {
      let b = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (b += c));
      res.on('end', () => {
        let j = null;
        try { j = JSON.parse(b); } catch (e) { return resolve({ ok: false, why: 'json-parse' }); }
        const pages = (j || []).filter((t) => t.type === 'page');
        const fileTarget = pages.find((t) => /^file:/.test(t.url) && /renderer\/index\.html/.test(t.url)) || pages.find((t) => /^file:/.test(t.url));
        if (!fileTarget) return resolve({ ok: false, why: 'no-file-target', pages: pages.map((p) => String(p.url).slice(0, 60)) });
        resolve({ ok: true, target: fileTarget });
      });
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', (e) => resolve({ ok: false, why: e.code || String(e.message) }));
  });
}

function wsConnect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let id = 0;
    const pending = new Map();
    ws.addEventListener('message', (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    });
    ws.addEventListener('open', () => resolve({
      send(method, params) {
        const mid = ++id;
        return new Promise((res) => { pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params: params || {} })); });
      },
      close() { try { ws.close(); } catch (e) { /* ignore */ } }
    }));
    ws.addEventListener('error', (e) => reject(new Error('ws-error')));
  });
}

/** 带超时的 CDP 调用 */
function withTimeout(p, ms, why) {
  return Promise.race([p, sleep(ms).then(() => { throw new Error(why); })]);
}

async function evalIn(c, expr) {
  const r = await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result && r.result.exceptionDetails) throw new Error('eval-throw: ' + String(r.result.exceptionDetails.text).slice(0, 80));
  return r.result && r.result.result ? r.result.result.value : undefined;
}

(async () => {
  const t0 = Date.now();
  const attempts = [];
  let child = null;
  let ud = null;

  for (const candidate of CANDIDATES) {
    fs.mkdirSync(candidate, { recursive: true });
    log('▶ 起实例：userData=' + candidate + ' port=' + PORT);
    child = spawn(path.join(ROOT, 'node_modules/electron/dist/electron.exe'),
      ['.', '--no-sandbox', '--user-data-dir=' + candidate, '--remote-debugging-port=' + PORT],
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

    let lastLog = '';
    child.stdout.on('data', (d) => { lastLog += String(d); });
    child.stderr.on('data', (d) => { lastLog += String(d); });

    /* 轮询直到出现 file: target */
    let found = null;
    const deadline = Date.now() + WAIT_MS;
    let n = 0;
    while (Date.now() < deadline) {
      n++;
      const r = await listOnce(PORT);
      attempts.push({ n: n, at: Date.now() - t0, why: r.ok ? 'ok' : r.why, pages: r.pages });
      if (r.ok) { found = r; break; }
      if (r.why === 'no-file-target' && n > 3) {
        /* 有 page 但没有 file: target ⇒ 页面还没加载完，继续等，但记下来 */
      }
      if (child.exitCode !== null) { attempts.push({ n: n, at: Date.now() - t0, why: 'process-exited:' + child.exitCode }); break; }
      await sleep(700);
    }

    if (found) {
      ud = candidate;
      break;
    }
    /* 本次候选失败 ⇒ 杀掉重试下一个候选 */
    try { child.kill(); } catch (e) { /* ignore */ }
    const hint = /拒绝访问|Lock file/.test(lastLog) ? 'lock-denied'
      : (/已有实例在运行/.test(lastLog) ? 'existing-instance'
        : (/EPERM.*dsh-home/.test(lastLog) ? 'userdata-not-writable'
          : (/DevTools listening/.test(lastLog) ? 'devtools-listening-but-no-target' : 'no-devtools')));
    attempts.push({ n: n, at: Date.now() - t0, why: 'candidate-failed:' + hint });
    log('  ✗ 候选失败（' + hint + '）；换下一个 userData');
  }

  const bootMs = Date.now() - t0;
  if (!ud) {
    console.log('RESULT ' + JSON.stringify({ ok: false, stage: 'boot', port: PORT, bootMs: bootMs, attempts: attempts.slice(-12) }, null, 2));
    try { if (child) child.kill(); } catch (e) { /* ignore */ }
    process.exit(1);
  }

  const target = attempts.length && attempts[attempts.length - 1].pages ? null : null;
  const pageUrl = (attempts.filter((a) => a.why === 'ok').length, null);
  log('✔ file: target 出现（用时 ' + bootMs + 'ms，轮询 ' + attempts.filter((a) => a.why !== 'ok').length + ' 次失败后）');

  /* 连 CDP：Runtime.enable 带超时（大项目会在这里超时） */
  let c = null;
  let enableMs = null;
  try {
    const r = await listOnce(PORT);
    c = await wsConnect(r.target.webSocketDebuggerUrl);
    const t1 = Date.now();
    await withTimeout(c.send('Runtime.enable'), EVAL_TIMEOUT, 'Runtime.enable 超时（renderer 主线程被占满？）');
    enableMs = Date.now() - t1;
    log('✔ Runtime.enable ok（' + enableMs + 'ms）');
  } catch (e) {
    console.log('RESULT ' + JSON.stringify({ ok: false, stage: 'runtime-enable', port: PORT, bootMs: bootMs, why: String(e.message || e), attempts: attempts.slice(-8) }, null, 2));
    try { if (c) c.close(); } catch (x) { /* ignore */ }
    try { if (child) child.kill(); } catch (x) { /* ignore */ }
    if (!KEEP && ud) { try { fs.rmSync(ud, { recursive: true, force: true }); } catch (x) { /* ignore */ } }
    process.exit(1);
  }

  /* 【重要】等渲染层的脚本真正跑起来： 只说明 CDP 通了，
   * 此时  可能还没定义（实测：target 出现后立刻求值会拿到 ）⇒
   * 必须轮询到  再动手，否则把"还没加载"误记成"切项目失败"。 */
  let mmReady = false;
  const mmDeadline = Date.now() + Math.min(WAIT_MS, 30000);
  while (Date.now() < mmDeadline) {
    try { if ((await evalIn(c, 'typeof window.MM')) === 'object') { mmReady = true; break; } } catch (e) { /* 还没好 */ }
    await sleep(500);
  }
  log((mmReady ? '✔' : '✗') + ' MM 就绪（' + (Date.now() - t0) + 'ms）');

  /* 可选：切项目（带超时 + 重试） */
  let switchInfo = null;
  if (PROJECT) {
    let okSwitch = false;
    for (let a = 0; a <= RETRIES && !okSwitch; a++) {
      const t2 = Date.now();
      try {
        const res = await withTimeout(evalIn(c, `(async () => { try { const r = await MM.switchProject(${JSON.stringify(PROJECT)}); return JSON.stringify({ ok: true, r: r && (r.ok !== undefined ? r.ok : true), nodes: document.querySelectorAll('jmnode').length }); } catch (e) { return JSON.stringify({ ok: false, err: String(e && e.message || e) }); } })()`), EVAL_TIMEOUT, 'switchProject 超时（renderer 阻塞）');
        switchInfo = { project: PROJECT, try: a + 1, ms: Date.now() - t2, raw: res };
        okSwitch = true;
      } catch (e) {
        switchInfo = { project: PROJECT, try: a + 1, ms: Date.now() - t2, error: String(e.message || e) };
        await sleep(1500);
      }
    }
    if (!okSwitch) {
      console.log('RESULT ' + JSON.stringify({ ok: false, stage: 'switch-project', port: PORT, bootMs: bootMs, enableMs: enableMs, switch: switchInfo, attempts: attempts.slice(-6) }, null, 2));
      try { c.close(); } catch (e) { /* ignore */ }
      try { if (child) child.kill(); } catch (e) { /* ignore */ }
      if (!KEEP && ud) { try { fs.rmSync(ud, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
      process.exit(2);
    }
    log('✔ switchProject(' + PROJECT + ') ok（' + switchInfo.ms + 'ms，' + switchInfo.raw + '）');
  }

  /* 成功：读一条几何读数证明"这实例真能用" */
  let probe = null;
  try {
    probe = await withTimeout(evalIn(c, `JSON.stringify({ url: location.href, nodes: document.querySelectorAll('jmnode').length, w: innerWidth, h: innerHeight })`), EVAL_TIMEOUT, '读数超时');
  } catch (e) { probe = 'read-timeout: ' + String(e.message || e); }

  const out = { ok: true, port: PORT, bootMs: bootMs, enableMs: enableMs, switch: switchInfo, probe: probe, userData: ud, totalMs: Date.now() - t0 };
  console.log('PROBE_INSTANCE ' + JSON.stringify(out, null, 2));

  try { c.close(); } catch (e) { /* ignore */ }
  try { if (child) child.kill(); } catch (e) { /* ignore */ }
  if (!KEEP) { try { fs.rmSync(ud, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
  process.exit(0);
})().catch((e) => {
  console.log('RESULT ' + JSON.stringify({ ok: false, stage: 'unexpected', why: String((e && e.message) || e) }, null, 2));
  process.exit(1);
});
