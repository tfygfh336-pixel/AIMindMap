#!/usr/bin/env node
/* ============================================================
 * scripts/compare-golden.js —— 金样本比对（差异% + 差异区域 bbox + 阈值 FAIL）
 * ------------------------------------------------------------
 * 用法：
 *   node scripts/compare-golden.js <golden.png> <actual.png> [--threshold 2] [--json out.json]
 *   node scripts/compare-golden.js <golden.png> <actual.png> --perturb 3     # 自检：先改 3 像素再比
 * 口径：
 *   · 只支持 8-bit 非隔行 PNG（本仓 goldens 都是 Chrome/Electron 截的 RGBA，够用）；
 *   · 像素差 = 任一通道 |Δ| > tol（默认 8）⇒ 记一个差异像素；
 *   · diff% = 差异像素 / 总像素 × 100；> --threshold（默认 2%）⇒ exit 1；
 *   · 差异区域 = 所有差异像素的最小外接矩形；无差异时 bbox=null。
 * 依赖：只有 Node 内置 zlib（不引第三方图像库）。
 * ============================================================ */
'use strict';
const fs = require('fs');
const zlib = require('zlib');

function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('不是 PNG');
  let off = 8, w = 0, h = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.slice(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9]; interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 6 && colorType !== 2)) {
    throw new Error('只支持 8-bit 非隔行 RGB/RGBA PNG（收到 bitDepth=' + bitDepth + ' colorType=' + colorType + ' interlace=' + interlace + '）');
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * bpp;
  const out = Buffer.alloc(h * stride);
  let p = 0;
  for (let y = 0; y < h; y++) {
    const f = raw[p++];
    const line = raw.slice(p, p + stride); p += stride;
    const cur = out.slice(y * stride, (y + 1) * stride);
    const prev = y > 0 ? out.slice((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (f === 1) v = (v + a) & 255;
      else if (f === 2) v = (v + b) & 255;
      else if (f === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (f === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        v = (v + (pa <= pb && pa <= pc ? a : (pb <= pc ? b : c))) & 255;
      } else if (f !== 0) throw new Error('未知 PNG 过滤类型 ' + f);
      cur[x] = v;
    }
  }
  return { w, h, bpp, data: out };
}


/** 最近邻缩放到指定宽高（对齐用；不引入图像库）。 */
function resize(img, w, h) {
  const out = { w, h, bpp: img.bpp, data: Buffer.alloc(w * h * img.bpp) };
  for (let y = 0; y < h; y++) {
    const sy = Math.min(img.h - 1, Math.floor(y * img.h / h));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(img.w - 1, Math.floor(x * img.w / w));
      const si = (sy * img.w + sx) * img.bpp, di = (y * w + x) * img.bpp;
      for (let c = 0; c < img.bpp; c++) out.data[di + c] = img.data[si + c];
    }
  }
  return out;
}
/** 裁剪矩形（超界自动夹到图内）。 */
function crop(img, x, y, w, h) {
  const x0 = Math.max(0, Math.min(img.w - 1, x)), y0 = Math.max(0, Math.min(img.h - 1, y));
  const ww = Math.max(1, Math.min(w, img.w - x0)), hh = Math.max(1, Math.min(h, img.h - y0));
  const out = { w: ww, h: hh, bpp: img.bpp, data: Buffer.alloc(ww * hh * img.bpp) };
  for (let yy = 0; yy < hh; yy++) {
    img.data.copy(out.data, yy * ww * img.bpp, (y0 + yy) * img.w * img.bpp + x0 * img.bpp, (y0 + yy) * img.w * img.bpp + (x0 + ww) * img.bpp);
  }
  return out;
}

function diff(a, b, tol) {
  if (a.w !== b.w || a.h !== b.h) throw new Error('尺寸不同：' + a.w + '×' + a.h + ' vs ' + b.w + '×' + b.h);
  let n = 0, minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let y = 0; y < a.h; y++) {
    for (let x = 0; x < a.w; x++) {
      const i = (y * a.w + x) * a.bpp;
      let d = 0;
      for (let c = 0; c < Math.min(a.bpp, b.bpp); c++) d = Math.max(d, Math.abs(a.data[i + c] - b.data[i + c]));
      if (d > tol) {
        n++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  return { changed: n, total: a.w * a.h, pct: n / (a.w * a.h) * 100, bbox: n ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } : null };
}

/** 自检用：在副本上把 N 个像素改成纯红（模拟"3 像素变化"）。 */
function perturb(img, n) {
  const copy = { w: img.w, h: img.h, bpp: img.bpp, data: Buffer.from(img.data) };
  const pts = [];
  for (let k = 0; k < n; k++) {
    const x = 10 + k * 7, y = 10 + k * 5;
    const i = (y * img.w + x) * img.bpp;
    copy.data[i] = 255; copy.data[i + 1] = 0; copy.data[i + 2] = 0;
    pts.push({ x, y });
  }
  return { img: copy, pts };
}

(function main() {
  const argv = process.argv.slice(2);
  const files = argv.filter((a) => !a.startsWith('--'));
  const get = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const threshold = Number(get('--threshold', '2'));
  const tol = Number(get('--tol', '8'));
  const perturbN = Number(get('--perturb', '0')) || 0;
  const jsonAt = get('--json', null);
  const [aPath, bPath] = files;
  if (!aPath || !bPath) { console.error('用法: node scripts/compare-golden.js <golden.png> <actual.png> [--threshold 2] [--perturb 3] [--json out.json]'); process.exit(2); }
  let A = decodePng(fs.readFileSync(aPath));
  let B = decodePng(fs.readFileSync(bPath));
  const parseBox = (v) => { const n = String(v || '').split(',').map(Number); return n.length === 4 && n.every((x) => Number.isFinite(x)) ? n : null; };
  const boxA = parseBox(get('--crop-a', null));
  const boxB = parseBox(get('--crop-b', null));
  if (boxA) A = crop(A, boxA[0], boxA[1], boxA[2], boxA[3]);
  if (boxB) B = crop(B, boxB[0], boxB[1], boxB[2], boxB[3]);
  const rz = String(get('--resize', '') || '').split('x').map(Number);
  if (rz.length === 2 && rz.every((x) => x > 0)) { A = resize(A, rz[0], rz[1]); B = resize(B, rz[0], rz[1]); }
  let pts = null;
  if (perturbN > 0) { const r = perturb(A, perturbN); A = r.img; pts = r.pts; }
  const d = diff(A, B, tol);
  /* 两条都要过：像素数 ≤ allowPixels（默认 0）**且** diff% ≤ threshold。
   * 只看 2% 会放过"大图被改 3 像素"（1664×975 上只占 0.0002%）—— 自检要求必须 FAIL。 */
  const allowPixels = Number(get('--allow-pixels', '0'));
  const pass = d.changed <= allowPixels && d.pct <= threshold;
  const res = { golden: aPath, actual: bPath, threshold, allowPixels, tol, perturbed: pts, ...d, pass };
  console.log('golden=' + aPath);
  console.log('actual=' + bPath);
  if (pts) console.log('perturb 改动像素 = ' + JSON.stringify(pts));
  console.log('size=' + A.w + '×' + A.h + '  diff=' + d.changed + '/' + d.total + ' = ' + d.pct.toFixed(3) + '%  threshold=' + threshold + '%');
  console.log('bbox=' + (d.bbox ? JSON.stringify(d.bbox) : 'null'));
  console.log('RESULT ' + (pass ? 'PASS' : 'FAIL'));
  if (jsonAt) fs.writeFileSync(jsonAt, JSON.stringify(res, null, 2), 'utf8');
  process.exit(pass ? 0 : 1);
})();
