#!/usr/bin/env node
/* ============================================================
 * scripts/check-block-looks.js —— 观感门禁（12 条逐块 PASS/FAIL + 测量值）
 * ------------------------------------------------------------
 * 与 `check-block-look.js`（标尺，只报命中）的区别：
 *   · 本脚本是**门禁**：每个块 × 每条规则都给 PASS/FAIL **与测量值**，不是只打命中；
 *   · 用**真实渲染**测量（Chrome headless 打开页面，块由真实渲染模块画出来，量 DOM/计算样式），
 *     不做任何"按数据估算"；退出码：有任一 FAIL ⇒ 1。
 *
 * 用法：
 *   node scripts/check-block-looks.js --project 展示-新块能力
 *   node scripts/check-block-looks.js --url "file:///…/.review/20261107-块观感标尺/bad.html"
 *   … [--json out.json]
 *
 * 12 条：chart c1 不溢出 / c2 不重叠 / c3 对比度≥4.5
 *        svg   s1 首帧可见 / s2 动画不出块 / s3 不抖
 *        layered l1 / l2 / l3 同 chart
 *        ui    u1 命中区≥32 / u2 文字不撑出 / u3 对比度≥4.5
 * ============================================================ */
'use strict';
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
/* 【tmw5bxcqc】写盘走唯一出口（原先两处裸 writeFileSync：临时页 / JSON 输出）。 */
const { writeFileAtomic } = require('../src/data-store.js');
const ROOT = path.resolve(__dirname, '..');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const PAGE_FN = `(async () => { try {
  const TOL = 2, MIN_HIT = 32, MIN_CONTRAST = 4.5;
  const parseColor = (s) => {
    const m = String(s || '').match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    const p = m[1].split(',').map(parseFloat);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const ratio = (a, b) => { const la = lum(a), lb = lum(b), hi = Math.max(la, lb), lo = Math.min(la, lb); return (hi + 0.05) / (lo + 0.05); };
  const bgOf = (el) => {
    let n = el;
    while (n && n.nodeType === 1) {
      const c = parseColor(getComputedStyle(n).backgroundColor);
      if (c && c.a > 0.95) return c;
      n = n.parentElement;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  };
  const fgOf = (el) => {
    const cs = getComputedStyle(el);
    const isSvg = (el.namespaceURI === 'http://www.w3.org/2000/svg') || !!el.ownerSVGElement;
    let c = isSvg ? parseColor(cs.fill && cs.fill !== 'none' ? cs.fill : null) : null;
    if (!c || c.a === 0) c = parseColor(cs.color) || { r: 0, g: 0, b: 0, a: 1 };
    return c;
  };
  const svgBgOf = (textEl, body) => {
    const tr = textEl.getBoundingClientRect();
    const cx = tr.left + tr.width / 2, cy = tr.top + tr.height / 2;
    let best = null;
    for (const sh of body.querySelectorAll('rect, circle, ellipse, polygon, path')) {
      const r = sh.getBoundingClientRect();
      if (cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) continue;
      const fill = parseColor(getComputedStyle(sh).fill);
      if (fill && fill.a > 0) best = fill;
    }
    return best || bgOf(body);
  };
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom }; };
  const outPx = (a, box) => Math.max(0, box.x - a.x, box.y - a.y, a.r - box.r, a.b - box.b);
  const overlapArea = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.y, b.y));
  const textEls = (body) => Array.prototype.filter.call(body.querySelectorAll('text'), (t) => {
    const r = t.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5 && String(t.textContent || '').trim().length > 0;
  });

  const rows = [];
  const blocks = Array.prototype.slice.call(document.querySelectorAll('.mm-embed-block'));
  for (const [idx, b] of blocks.entries()) {
    const kind = b.getAttribute('data-mm-embed');
    const body = b.querySelector('.mm-embed-block-body');
    if (!body) return;
    const bodyBox = rectOf(body);
    const add = (rule, pass, measured) => rows.push({ block: idx + 1, kind, rule, pass: !!pass, measured });
    const textRules = (prefix) => {
      const ts = textEls(body);
      let maxOut = 0, maxOv = 0, minC = Infinity, minTxt = '';
      ts.forEach((t) => {
        maxOut = Math.max(maxOut, outPx(rectOf(t), bodyBox));
        const c = ratio(fgOf(t), svgBgOf(t, body));
        if (c < minC) { minC = c; minTxt = String(t.textContent).slice(0, 12); }
      });
      for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) maxOv = Math.max(maxOv, overlapArea(rectOf(ts[i]), rectOf(ts[j])));
      add(prefix + '1 文字不溢出', maxOut <= TOL, 'maxOverflow=' + maxOut.toFixed(1) + 'px（容差 ' + TOL + '）');
      add(prefix + '2 文字不重叠', maxOv <= 4, 'maxOverlap=' + maxOv.toFixed(1) + 'px²（容差 4）');
      add(prefix + '3 对比度≥4.5', minC >= MIN_CONTRAST, 'minContrast=' + (minC === Infinity ? 'n/a' : minC.toFixed(2)) + ':1' + (minTxt ? '（"' + minTxt + '"）' : ''));
    };
    if (kind === 'chart') textRules('c');
    if (kind === 'layered') textRules('l');
    if (kind === 'svg') {
      const svg = body.querySelector('svg');
      const animated = svg ? Array.prototype.slice.call(svg.querySelectorAll('animate, animateTransform, animateMotion')) : [];
      const targets = animated.map((a) => a.parentElement).filter(Boolean);
      const visible = targets.filter((t) => { const r = rectOf(t); return r.w > 1 && r.h > 1 && parseFloat(getComputedStyle(t).opacity || '1') > 0.05; });
      add('s1 首帧可见', visible.length > 0, 'visibleTargets=' + visible.length + '/' + targets.length);
      let maxOut = 0;
      targets.forEach((t) => { maxOut = Math.max(maxOut, outPx(rectOf(t), bodyBox)); });
      add('s2 动画不出块', maxOut <= TOL, 'maxOutOfBlock=' + maxOut.toFixed(1) + 'px');
      let back = 0, jump = 0;
      if (targets.length) {
        const xs = [];
        for (let k = 0; k < 12; k++) { await new Promise((r) => requestAnimationFrame(r)); xs.push(rectOf(targets[0]).x); }
        for (let k = 1; k < xs.length; k++) { const d = xs[k] - xs[k - 1]; if (d < -1.5) back++; if (Math.abs(d) > 12) jump++; }
      }
      add('s3 动画不抖', back <= 2 && jump === 0, 'back=' + back + ' jump=' + jump + '（12 帧）');
    }
    if (kind === 'ui') {
      const hits = body.querySelectorAll('[data-mm-ui-item], button, input, [role="slider"]');
      let minHit = Infinity, over = 0, minC = Infinity;
      hits.forEach((el) => {
        const r = rectOf(el);
        minHit = Math.min(minHit, r.w, r.h);
        if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) over++;
        minC = Math.min(minC, ratio(fgOf(el), bgOf(el)));
      });
      add('u1 命中区≥32', minHit >= MIN_HIT, 'minHit=' + (minHit === Infinity ? 'n/a' : Math.round(minHit)) + 'px（≥' + MIN_HIT + '）');
      add('u2 文字不撑出', over === 0, 'overflowing=' + over);
      add('u3 对比度≥4.5', minC >= MIN_CONTRAST, 'minContrast=' + (minC === Infinity ? 'n/a' : minC.toFixed(2)) + ':1');
    }
  }
  return { blocks: blocks.length, rows };
} catch (e) { return { blocks: -1, rows: [], error: String((e && e.stack) || e) }; }
})()`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function list(port) {
  return new Promise((res, rej) => {
    const req = http.get('http://127.0.0.1:' + port + '/json/list', { timeout: 2000 }, (r) => {
      let s = ''; r.on('data', (d) => s += d); r.on('end', () => { try { res(JSON.parse(s)); } catch (e) { rej(e); } });
    });
    req.on('error', rej); req.on('timeout', () => req.destroy(new Error('timeout')));
  });
}

/** 用项目 JSON 生成一个"真块"页面（真实渲染模块画块；数据同源）。 */
function pageForProject(name) {
  const dir = path.join(ROOT, 'projects', name);
  const file = path.join(dir, name + '.json');
  if (!fs.existsSync(file)) throw new Error('项目不存在: ' + file);
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  const R = (p) => 'file:///' + path.join(ROOT, 'renderer', p).replace(/\\/g, '/');
  const html = '<!doctype html><meta charset="utf-8"><title>looks</title>'
    + '<link rel="stylesheet" href="' + R('tokens.css') + '">'
    + '<link rel="stylesheet" href="' + R('embed-block.css') + '">'
    + '<script src="' + R('chart.js') + '"></script><script>window.MM={};</script>'
    + '<script src="' + R('embed-ui.js') + '"></script>'
    + '<script src="' + R('embed-block.js') + '"></script>'
    + '<style>body{margin:0;padding:20px;background:var(--ground);font-family:system-ui,sans-serif}'
    + '.mm-embed-block{position:relative!important;margin:0 0 16px}</style>'
    + '<div id="host"></div>'
    + '<script>const DATA=' + JSON.stringify(doc.data) + ';(async()=>{'
    + 'const walk=(n)=>{const e=n.embed;if(e){const b=document.createElement("div");b.className="mm-embed-block";'
    + 'b.setAttribute("data-mm-embed",e.kind);b.setAttribute("data-mm-theme","light");'
    + 'b.style.width=(e.w||320)+"px";b.style.height=(e.h||200)+"px";'
    + 'const t=document.createElement("div");t.className="mm-embed-block-title";t.textContent=String(n.topic||"");'
    + 'const body=document.createElement("div");body.className="mm-embed-block-body";'
    + 'if(e.kind==="chart")body.innerHTML=MMChart.svg(e,{w:e.w||320,h:Math.max(60,(e.h||200)-30)});'
    + 'else if(e.kind==="svg")body.innerHTML=e.src||"";'
    + 'else if(e.kind==="layered")body.appendChild(MM.embedBuildLayeredSvg(document,{kind:"layered",spec:MM.embedLayeredOf(e),w:e.w||320,h:e.h||200},[]));'
    + 'else if(e.kind==="ui")body.appendChild(MMEmbedUI.render(document,MMEmbedUI.normalize(e),{}));'
    + 'b.appendChild(t);b.appendChild(body);document.getElementById("host").appendChild(b);}'
    + '(n.children||[]).forEach(walk)};walk(DATA);'
    + 'await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));})();'
    + '</script>';
  const tmp = path.join(os.tmpdir(), 'aimm-looks-' + process.pid + '.html');
  writeFileAtomic(tmp, html);
  console.error('PAGE', tmp);
  return 'file:///' + tmp.replace(/\\/g, '/');
}

async function checkPage(url, idx) {
  const port = 9800 + idx;
  const dir = path.join(os.tmpdir(), 'aimm-lookgate-' + process.pid + '-' + idx);
  const child = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
    '--window-size=1500,900', '--user-data-dir=' + dir, '--remote-debugging-port=' + port, url], { stdio: 'ignore' });
  try {
    let page = null;
    for (let i = 0; i < 60; i++) {
      try { const ps = await list(port); page = (ps || []).find((t) => t.type === 'page'); if (page) break; } catch (e) {}
      await sleep(250);
    }
    if (!page) throw new Error('打不开页面: ' + url);
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('ws timeout')), 8000); ws.onopen = () => { clearTimeout(t); res(); }; ws.onerror = () => rej(new Error('ws err')); });
    let id = 0; const pend = new Map();
    ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
    const send = (method, params) => new Promise((res, rej) => {
      const myId = ++id; const t = setTimeout(() => rej(new Error(method + ' timeout')), 30000);
      pend.set(myId, (m) => { clearTimeout(t); m.error ? rej(new Error(m.error.message)) : res(m.result); });
      ws.send(JSON.stringify({ id: myId, method, params: params || {} }));
    });
    await send('Runtime.enable');
    await sleep(1000);
    const r = await send('Runtime.evaluate', { expression: PAGE_FN, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('页面内判据抛错: ' + JSON.stringify(r.exceptionDetails.text));
    if (r.result.value && r.result.value.error) throw new Error('页面内错误: ' + r.result.value.error.slice(0, 300));
    ws.close();
    return r.result.value;
  } finally {
    try { child.kill('SIGKILL'); } catch (e) {}
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
  }
}

(async () => {
  const argv = process.argv.slice(2);
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const project = get('--project');
  const url = get('--url');
  const jsonAt = get('--json');
  const pages = [];
  if (project) pages.push({ label: 'project:' + project, url: pageForProject(project) });
  if (url) pages.push({ label: url, url: url });
  if (!pages.length) {
    pages.push({ label: 'project:展示-新块能力', url: pageForProject('展示-新块能力') });
  }
  const report = { pages: [], fail: 0, pass: 0 };
  for (let i = 0; i < pages.length; i++) {
    const r = await checkPage(pages[i].url, i);
    console.log('== ' + pages[i].label + '  blocks=' + r.blocks);
    (r.rows || []).forEach((x) => {
      console.log('  ' + (x.pass ? 'PASS' : 'FAIL') + '  ' + x.kind + '#' + x.block + '  ' + x.rule + '  ' + x.measured);
      x.pass ? report.pass++ : report.fail++;
    });
    report.pages.push({ label: pages[i].label, blocks: r.blocks, rows: r.rows });
  }
  console.log('TOTAL PASS=' + report.pass + ' FAIL=' + report.fail);
  if (jsonAt) writeFileAtomic(jsonAt, JSON.stringify(report, null, 2));
  process.exit(report.fail ? 1 : 0);
})().catch((e) => { console.error('ERR', e.message); process.exit(2); });
