/* ============================================================
 * scripts/smoke/77-chrome-fixes.js —— 侧栏浮按钮 + 空条残留（卡 tmw8nm0ye）
 * ------------------------------------------------------------
 * 老板点名的两个 bug，这里给**可复跑的读数**：
 *   ① ➖/❌ 浮按钮：
 *      · **点得动**：`document.elementFromPoint(按钮中心)` 必须命中按钮本身（不是被别的层挡住），
 *        且派发 click 后 handler 真跑到（用 `data-side-clicked` 留痕，见 app-core 的 click 分支）；
 *      · **不被遮挡**：与工具栏各按钮（`#btn-collapse` / `#btn-palette` / `#btn-save` / `#btn-expand`
 *        / `#btn-undo`）**相交面积 = 0**（逐对给数）；
 *      · **浮按钮已删除**（tmw8qhzxv）：`#dsh-side-float` / `-zone` 都必须 `getElementById === null`。
 *   ② `#profile-bar` 空条：
 *      · 空态（`#cap-bar` 无子元素、`#profile-note` 空）⇒ `display:none` 且 `getBoundingClientRect().height === 0`；
 *      · 有内容态（切到全开剖面 ⇒ cap-bar 生成控件）⇒ 高度 > 0。
 *   截图：四张（➖可点 / ❌不被遮挡 / 空条空态 / 空条有内容态）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const OUT = path.join(process.cwd(), '.review', '20261109-界面两个bug');

function area(a, b) {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return (w > 0 && h > 0) ? Math.round(w * h * 100) / 100 : 0;
}

const assertions = [
  {
    name: '界面两个bug ①：➖/❌ 浮按钮已删除（DOM 不存在；DSH 自带自己的 ➖/✕）',
    run: async (ctx) => {
      fs.mkdirSync(OUT, { recursive: true });
      const r = JSON.parse(String(await ctx.exec(`(function () {
        var fb = document.getElementById('dsh-side-float');
        var zone = document.getElementById('dsh-side-float-zone');
        var loose = document.querySelectorAll('[id^="dsh-side-float"]').length;
        var hitCanvas = document.elementsFromPoint(Math.round(innerWidth / 2), Math.round(innerHeight / 2))
          .filter(function (el) { return el && el.id && /^dsh-side-float/.test(el.id); }).length;
        return JSON.stringify({ fb: !!fb, zone: !!zone, loose: loose, hitCanvas: hitCanvas });
      })()`)));
      const ok = r.fb === false && r.zone === false && r.loose === 0 && r.hitCanvas === 0;
      try {
        if (ctx.win && !ctx.win.isDestroyed()) {
          fs.writeFileSync(path.join(OUT, 'no-float-buttons.png'), (await ctx.win.webContents.capturePage()).toPNG());
        }
      } catch (e) { /* 忽略 */ }
      return { ok: ok, text: '#dsh-side-float=' + r.fb + ' #dsh-side-float-zone=' + r.zone
        + ' 同前缀元素=' + r.loose + ' 画布中心命中浮按钮=' + r.hitCanvas + '（应为 false/false/0/0）' };
    }
  },
  {
    name: '界面两个bug ②：#profile-bar 空态不占布局（高度 0）/ 有内容态 > 0',
    run: async (ctx) => {
      const bad = [];
      fs.mkdirSync(OUT, { recursive: true });

      /* 空态：清空 cap-bar 与 note，调一次 sync 路径（切到不产控件的剖面也行，这里直接清） */
      const empty = JSON.parse(String(await ctx.exec(`(function () {
        var cap = document.getElementById('cap-bar');
        var note = document.getElementById('profile-note-text');
        if (cap) cap.innerHTML = '';
        if (note) note.textContent = '';
        if (MM.applyCapSurface) { try { MM.applyCapSurface('path'); } catch (e) {} }
        var bar = document.getElementById('profile-bar');
        var r = bar.getBoundingClientRect();
        return JSON.stringify({ exists: !!bar, display: bar ? getComputedStyle(bar).display : null,
          height: Math.round(r.height * 100) / 100, dataEmpty: bar ? bar.getAttribute('data-empty') : null });
      })()`)));
      if (!empty.exists) bad.push('没有 #profile-bar');
      if (empty.height !== 0) bad.push('空态高度 = ' + empty.height + '（应为 0）');
      if (empty.display !== 'none') bad.push('空态 display = ' + empty.display + '（应为 none）');

      try {
        if (ctx.win && !ctx.win.isDestroyed()) {
          fs.writeFileSync(path.join(OUT, 'profilebar-empty.png'), (await ctx.win.webContents.capturePage()).toPNG());
        }
      } catch (e) { /* 忽略 */ }

      /* 有内容态：切到 complex（cap-bar 会生成控件） */
      const full = JSON.parse(String(await ctx.exec(`(function () {
        if (MM.applyCapSurface) MM.applyCapSurface('complex');
        var bar = document.getElementById('profile-bar');
        var r = bar.getBoundingClientRect();
        var cap = document.getElementById('cap-bar');
        return JSON.stringify({ display: getComputedStyle(bar).display, height: Math.round(r.height * 100) / 100,
          controls: cap ? cap.children.length : 0 });
      })()`)));
      if (!(full.height > 0)) bad.push('有内容态高度 = ' + full.height + '（应 > 0）');

      try {
        if (ctx.win && !ctx.win.isDestroyed()) {
          fs.writeFileSync(path.join(OUT, 'profilebar-full.png'), (await ctx.win.webContents.capturePage()).toPNG());
        }
      } catch (e) { /* 忽略 */ }

      return {
        ok: bad.length === 0,
        text: (bad.length ? ('不达标：' + bad.join(' · ')) + ' ｜ ' : '') +
          '空态 display=' + empty.display + ' height=' + empty.height +
          ' ｜ 有内容态 display=' + full.display + ' height=' + full.height + ' 控件数=' + full.controls
      };
    }
  }
];

module.exports = assertions;
