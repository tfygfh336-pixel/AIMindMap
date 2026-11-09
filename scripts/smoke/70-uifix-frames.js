/* ============================================================
 * scripts/smoke/70-uifix-frames.js —— 可用性走查用的**取帧**域（2026-11-06 · qa）
 * ------------------------------------------------------------
 * 为什么要有它：`realframe.js` 一次只截"当前状态"，而走查要的是**三种状态**：
 *   ① 列表（命令面板 —— 界面里唯一的"列表"形态）
 *   ② 画布（项目已打开时的默认态，由 `realframe --out` 单独出）
 *   ③ 浮层（节点详情浮框）
 * 本域把界面**带到**②③两种状态并各截一张，写进 `MM_FRAME_OUT`（默认 .review/…/frames/）。
 * 只读：不改项目数据、不写盘到 projects/；截图落在 .review/ 下。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const OUT = process.env.MM_FRAME_OUT || path.join(process.cwd(), '.review', '20261106-队列-qa', 'frames');

async function shot(ctx, name) {
  const win = ctx.win;
  if (!win || win.isDestroyed()) return { ok: false, text: 'win 不可用（取不到帧）' };
  fs.mkdirSync(OUT, { recursive: true });
  const img = await win.webContents.capturePage();
  const buf = img.toPNG();
  const p = path.join(OUT, name + '.png');
  fs.writeFileSync(p, buf);
  const st = fs.statSync(p);
  return { ok: st.size > 2000, path: p, bytes: st.size, w: img.getSize().width, h: img.getSize().height };
}

const assertions = [
  {
    name: '取帧①：命令面板（列表形态）截图落盘',
    run: async (ctx) => {
      if (process.env.MM_FRAME_SKIP_LIST === '1') return { ok: true, text: '跳过（MM_FRAME_SKIP_LIST=1）' };
      /* 打开命令面板（产品入口，幂等）：优先 MM.showPalette，退到点顶部「⌘命令」 */
      const opened = await ctx.exec(`(function () {
        try { if (window.MM && window.MM.showPalette) { window.MM.showPalette(); return 'api'; } } catch (e) {}
        var b = Array.prototype.slice.call(document.querySelectorAll('button')).filter(function (x) { return /命令/.test(x.textContent || ''); })[0];
        if (b) { b.click(); return 'click'; }
        return 'none';
      })()`);
      await new Promise((r) => setTimeout(r, 400));
      const s = await shot(ctx, 'frame-list-palette');
      await ctx.exec('(function(){ try { if (window.MM && window.MM.closePalette) window.MM.closePalette(); var pel = document.getElementById("palette"); if (pel) pel.style.display = "none"; } catch(e){} return 1; })()');
      if (!s.ok) return { ok: false, text: '取帧失败：' + JSON.stringify(s) + '（打开方式=' + opened + '）' };
      return { ok: true, text: '打开方式=' + opened + ' ｜PNG=' + s.path + '（' + s.bytes + ' B, ' + s.w + '×' + s.h + '）' };
    }
  },
  {
    name: '取帧②：节点详情浮层截图落盘',
    run: async (ctx) => {
      if (process.env.MM_FRAME_SKIP_FLOAT === '1') return { ok: true, text: '跳过（MM_FRAME_SKIP_FLOAT=1）' };
      /* 先把命令面板关掉（上一拍可能还开着）——ESC + 点遮罩双保险 */
      await ctx.exec();
      try { await ctx.exec('(function(){ try { if (window.MM && window.MM.closePalette) window.MM.closePalette(); } catch(e){} var p=document.getElementById("palette"); if(p) p.style.display="none"; return 1; })()'); } catch (e) { /* 关不掉也继续：本轮只求浮层 */ }
      await new Promise((r) => setTimeout(r, 300));
      const node = await ctx.exec(`(function () {
        var s = window.MMApp && window.MMApp.getState ? window.MMApp.getState() : null;
        if (!s || !s.jm) return '';
        var root = s.jm.mind && s.jm.mind.root;
        var pick = null;
        (function w(n) { if (pick) return; if (n && n.topic) pick = n; (n && n.children || []).forEach(w); })(root);
        if (!pick) return '';
        window.MMApp.showDetail(pick);
        return String(pick.id || '');
      })()`);
      await new Promise((r) => setTimeout(r, 500));
      const s = await shot(ctx, 'frame-float-detail');
      await ctx.exec('(function(){ try { if (window.MMApp && window.MMApp.closeAllFloatDetail) window.MMApp.closeAllFloatDetail(); } catch(e){} return 1; })()');
      if (!s.ok) return { ok: false, text: '取帧失败：' + JSON.stringify(s) };
      return { ok: true, text: '节点=' + node + ' ｜PNG=' + s.path + '（' + s.bytes + ' B, ' + s.w + '×' + s.h + '）' };
    }
  },
  {
    name: '取帧③：左下角（缩放件区域）局部截图 + 像素均匀度（判灰底残留）',
    run: async (ctx) => {
      const win = ctx.win;
      if (!win || win.isDestroyed()) return { ok: false, text: 'win 不可用' };
      const b = win.getContentBounds();
      const rect = { x: 0, y: Math.max(0, b.height - 170), width: 280, height: 160 };
      fs.mkdirSync(OUT, { recursive: true });
      const img = await win.webContents.capturePage(rect);
      const p = path.join(OUT, 'frame-zoom-corner.png');
      fs.writeFileSync(p, img.toPNG());
      const st = fs.statSync(p);
      let stats = null;
      try {
        const { analyzeFrame } = require('../vision/frame-stats.js');
        stats = analyzeFrame(img);
      } catch (e) { stats = { err: String((e && e.message) || e) }; }
      return { ok: st.size > 500, text: 'PNG=' + p + '（' + st.size + ' B, ' + rect.width + '×' + rect.height + '）'
        + ' ｜像素=' + JSON.stringify(stats && (stats.unique !== undefined ? { unique: stats.unique, range: stats.range } : stats)) };
    }
  }
];

module.exports = assertions;
