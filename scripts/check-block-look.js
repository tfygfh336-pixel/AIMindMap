#!/usr/bin/env node
/* ============================================================
 * scripts/check-block-look.js —— 新块观感标尺（12 条可机械检查）
 * ------------------------------------------------------------
 * 用法：
 *   node scripts/check-block-look.js <url> [url2 ...] [--json out.json] [--reduced]
 * 口径：
 *   · 对页面上每个 `.mm-embed-block` 按 `data-mm-embed` 分类，各跑 3 条；
 *   · 全部是 DOM 测量 / 计算样式（不需要看图，也不需要模型）；
 *   · 有命中 ⇒ 退出码 1（可插进门禁），并把命中项逐条打印。
 * 判据（12 条）：
 *   chart    c1 文字溢出块体  c2 文字两两重叠  c3 文字对比度 < 4.5
 *   svg      s1 首帧无可见图形  s2 动画越界（当前帧出块）  s3 动画抖动（12 帧回退/跳跃）
 *   layered  l1 文字溢出块体  l2 文字两两重叠  l3 文字对比度 < 4.5
 *   ui       u1 命中区 < 32px  u2 文字溢出控件  u3 文字对比度 < 4.5
 * ============================================================ */
'use strict';
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const PAGE_FN = `(async () => {
  const TOL = 2;                 // 溢出/重叠容差（px / px²）
  const MIN_HIT = 32;            // 命中区下限（与 tokens --hit-min 同值）
  const MIN_CONTRAST = 4.5;

  const parseColor = (s) => {
    const m = String(s || '').match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    const p = m[1].split(',').map((x) => parseFloat(x));
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const blend = (fg, bg) => ({
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1
  });
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const ratio = (a, b) => { const la = lum(a), lb = lum(b); const hi = Math.max(la, lb), lo = Math.min(la, lb); return (hi + 0.05) / (lo + 0.05); };

  const svgBgOf = (textEl, body) => {
    const tr = textEl.getBoundingClientRect();
    const cx = tr.left + tr.width / 2, cy = tr.top + tr.height / 2;
    let best = null;
    const shapes = body.querySelectorAll('rect, circle, ellipse, polygon, path');
    for (const sh of shapes) {
      const r = sh.getBoundingClientRect();
      if (cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) continue;
      const fill = parseColor(getComputedStyle(sh).fill);
      if (!fill || fill.a === 0) continue;
      best = fill;                       // DOM 后面的 = 画在上面的
    }
    return best || bgOf(body);
  };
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
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom }; };
  const inside = (a, box, tol) => a.x >= box.x - tol && a.y >= box.y - tol && a.r <= box.r + tol && a.b <= box.b + tol;
  const overlapArea = (a, b) => {
    const w = Math.min(a.r, b.r) - Math.max(a.x, b.x);
    const h = Math.min(a.b, b.b) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? w * h : 0;
  };
  const textEls = (body) => Array.prototype.filter.call(body.querySelectorAll('text'), (t) => {
    const r = t.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5 && String(t.textContent || '').trim().length > 0;
  });

  const out = [];
  const blocks = Array.prototype.slice.call(document.querySelectorAll('.mm-embed-block'));
  for (const b of blocks) {
    const kind = b.getAttribute('data-mm-embed');
    const body = b.querySelector('.mm-embed-block-body');
    if (!body) continue;
    const box = rectOf(b);
    const bodyBox = rectOf(body);
    const hit = (rule, detail) => out.push({ id: b.getAttribute('data-mm-id') || '', kind, rule, detail });
    const checkText = (tag) => {
      const ts = textEls(body);
      ts.forEach((t) => {
        const a = rectOf(t);
        if (!inside(a, bodyBox, TOL)) hit(tag + '1', '文字溢出块体: "' + String(t.textContent).slice(0, 18) + '" ' + JSON.stringify(a));
      });
      for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) {
        const area = overlapArea(rectOf(ts[i]), rectOf(ts[j]));
        if (area > 4) hit(tag + '2', '文字重叠 ' + area.toFixed(1) + 'px²: "' + String(ts[i].textContent).slice(0, 12) + '" × "' + String(ts[j].textContent).slice(0, 12) + '"');
      }
      ts.forEach((t) => {
        const r = ratio(fgOf(t), svgBgOf(t, body));
        if (r < MIN_CONTRAST) hit(tag + '3', '对比度 ' + r.toFixed(2) + ':1 < 4.5: "' + String(t.textContent).slice(0, 18) + '"');
      });
    };
    if (kind === 'chart') checkText('c');
    if (kind === 'layered') checkText('l');
    if (kind === 'svg') {
      const svg = body.querySelector('svg');
      const animated = svg ? Array.prototype.slice.call(svg.querySelectorAll('animate, animateTransform, animateMotion')) : [];
      const targets = animated.map((a) => a.parentElement).filter(Boolean);
      const visible = (el) => { const r = rectOf(el); return r.w > 1 && r.h > 1 && parseFloat(getComputedStyle(el).opacity || '1') > 0.05; };
      if (!svg || !targets.length || !targets.some(visible)) hit('s1', '首帧无可见图形');
      targets.forEach((t) => { if (!inside(rectOf(t), bodyBox, TOL)) hit('s2', '动画元素出块: ' + JSON.stringify(rectOf(t))); });
      if (targets.length) {
        const xs = [];
        for (let k = 0; k < 12; k++) { await new Promise((r) => requestAnimationFrame(r)); xs.push(rectOf(targets[0]).x); }
        let back = 0, jump = 0;
        for (let k = 1; k < xs.length; k++) {
          const d = xs[k] - xs[k - 1];
          if (d < -1.5) back++;
          if (Math.abs(d) > 12) jump++;
        }
        if (back > 2 || jump > 0) hit('s3', '动画抖动: 回退 ' + back + ' 次 / 跳跃 ' + jump + ' 次（12 帧）');
      }
    }
    if (kind === 'ui') {
      const hits = body.querySelectorAll('[data-mm-ui-item], button, input, [role="slider"]');
      hits.forEach((el) => {
        const r = rectOf(el);
        if (Math.min(r.w, r.h) < MIN_HIT) hit('u1', '命中区 ' + Math.round(r.w) + '×' + Math.round(r.h) + ' < ' + MIN_HIT);
        if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) hit('u2', '文字溢出控件: "' + String(el.textContent).slice(0, 14) + '"');
        const c = ratio(fgOf(el), bgOf(el));
        if (c < MIN_CONTRAST) hit('u3', '对比度 ' + c.toFixed(2) + ':1 < 4.5: "' + String(el.textContent).slice(0, 14) + '"');
      });
    }
  }
  return { blocks: blocks.length, hits: out };
})()`;

function list(port) {
  return new Promise((res, rej) => {
    const req = http.get('http://127.0.0.1:' + port + '/json/list', { timeout: 2000 }, (r) => {
      let s = ''; r.on('data', (d) => s += d); r.on('end', () => { try { res(JSON.parse(s)); } catch (e) { rej(e); } });
    });
    req.on('error', rej); req.on('timeout', () => req.destroy(new Error('timeout')));
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function checkUrl(url, idx, reduced) {
  const port = 9700 + idx;
  const dir = path.join(require('os').tmpdir(), 'aimm-look-' + process.pid + '-' + idx);
  const child = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
    '--window-size=1500,900', '--user-data-dir=' + dir, '--remote-debugging-port=' + port]
    .concat(reduced ? ['--force-prefers-reduced-motion'] : []).concat([url]), { stdio: 'ignore' });
  try {
    let page = null;
    for (let i = 0; i < 50; i++) {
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
    await sleep(900);
    const r = await send('Runtime.evaluate', { expression: PAGE_FN, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('页面内判据抛错: ' + JSON.stringify(r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
    ws.close();
    return r.result.value;
  } finally {
    try { child.kill('SIGKILL'); } catch (e) {}
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
  }
}

(async () => {
  const argv = process.argv.slice(2);
  const urls = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) { if (argv[i] === '--json') i++; continue; }
    urls.push(argv[i]);
  }
  const jsonAt = (() => { const i = argv.indexOf('--json'); return i >= 0 ? argv[i + 1] : null; })();
  const reduced = argv.indexOf('--reduced') >= 0;
  if (!urls.length) { console.error('用法: node scripts/check-block-look.js <url> [url2 ...] [--json out] [--reduced]'); process.exit(2); }
  const all = [];
  for (let i = 0; i < urls.length; i++) {
    const r = await checkUrl(urls[i], i, reduced);
    const hits = r.hits || [];
    console.log('[' + (i + 1) + '/' + urls.length + '] ' + urls[i] + '  blocks=' + r.blocks + '  hits=' + hits.length);
    hits.forEach((h) => console.log('   ✗ ' + h.kind + ' ' + h.rule + '  ' + h.detail));
    all.push({ url: urls[i], blocks: r.blocks, hits });
  }
  const total = all.reduce((n, x) => n + x.hits.length, 0);
  if (jsonAt) fs.writeFileSync(jsonAt, JSON.stringify({ reduced, pages: all, total }, null, 2), 'utf8');
  console.log('TOTAL hits=' + total + (jsonAt ? '  → ' + jsonAt : ''));
  process.exit(total ? 1 : 0);
})().catch((e) => { console.error('ERR', e.message); process.exit(2); });
