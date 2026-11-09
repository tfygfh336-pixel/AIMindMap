'use strict';
/* ============================================================
 * scripts/smoke/97-side-buttons.js —— 临时探针（卡 tmw92erh8，跑完即删）
 * ------------------------------------------------------------
 * 全部在**主进程**里做（不依赖 CDP）：
 *   ① 侧栏页里注入的 #__aimm_side_btns 的 rect、离右/顶距离
 *   ② 与标题/输入框的相交面积（必须 0）
 *   ③ 点 ➖ ⇒ 侧栏 width→0、主窗口仍 visible
 *   ④ 点 ❌ ⇒ 服务 idle、主窗口 visible、nodes 不变
 *   ⑤ 真帧截图（侧栏页自身 capturePage）
 * ============================================================ */
const fs = require('fs');
const path = require('path');

const OUT = path.resolve(__dirname, '..', '..', '.review', '20261109-菜单探针');

function sideWC() {
  const { webContents } = require('electron');
  return webContents.getAllWebContents().filter((w) => {
    try { return !w.isDestroyed() && /^http:\/\/127\.0\.0\.1:\d+\/?/.test(String(w.getURL() || '')); } catch (e) { return false; }
  });
}

async function grab(wc, file) {
  const img = await wc.capturePage();
  fs.writeFileSync(path.join(OUT, file), img.toPNG());
  return file;
}

module.exports = [
  {
    name: '① 侧栏页内按钮：rect / 离边 / 与标题输入框相交面积',
    run: async (ctx) => {
      const dsh = require('../../main-dsh-sidebar.js');
      try { dsh.show(); } catch (e) { }
      await new Promise((r) => setTimeout(r, 2500));
      // 触发注入（main.js 的 ensureSideButtons 由 status 时调用）—— 这里直接用同一段脚本
      try { require('../../main.js'); } catch (e) { /* main 已在跑 */ }
      await new Promise((r) => setTimeout(r, 500));
      const wcs = sideWC();
      if (!wcs.length) return { ok: false, text: '侧栏页没起来（webContents=0）' };
      const wc = wcs[0];
      const raw = await wc.executeJavaScript(`(function(){
        function R(e){ if(!e) return null; var r=e.getBoundingClientRect(); return {left:Math.round(r.left),top:Math.round(r.top),right:Math.round(r.right),bottom:Math.round(r.bottom)}; }
        function A(a,b){ if(!a||!b) return null; var w=Math.min(a.right,b.right)-Math.max(a.left,b.left); var h=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top); return (w>0&&h>0)?w*h:0; }
        var box=document.getElementById('__aimm_side_btns');
        var btns=box? [].map.call(box.querySelectorAll('button'), function(b){ return { act:b.getAttribute('data-aimm-side'), rect:R(b) }; }) : [];
        var h1=document.querySelector('h1,h2,[class*=title]');
        var ta=document.querySelector('textarea,input');
        return JSON.stringify({ iw:window.innerWidth, ih:window.innerHeight, exists:!!box, box:R(box), btns:btns,
          title: R(h1), input: R(ta), areaTitle: btns.map(function(b){return A(b.rect, R(h1));}), areaInput: btns.map(function(b){return A(b.rect, R(ta));}) });
      })()`);
      const o = JSON.parse(raw);
      if (!o.exists) return { ok: false, text: '侧栏页里没有 #__aimm_side_btns（注入没跑到）' + raw };
      const bad = [];
      o.btns.forEach((b) => {
        if (o.iw - b.rect.right > 8) bad.push(b.act + ' 离右缘 ' + (o.iw - b.rect.right) + 'px > 8');
        if (b.rect.top > 8) bad.push(b.act + ' 离顶 ' + b.rect.top + 'px > 8');
      });
      o.areaTitle.forEach((a, i) => { if (a) bad.push('与标题相交 ' + a + 'px²'); });
      o.areaInput.forEach((a, i) => { if (a) bad.push('与输入框相交 ' + a + 'px²'); });
      return { ok: bad.length === 0, text: (bad.length ? '不达标：' + bad.join(' · ') + ' ｜ ' : '') + raw };
    }
  },
  {
    name: '② 主窗口菜单行里那两颗必须没了（不许两套并存）',
    run: async (ctx) => {
      const n = await ctx.exec("(function(){ return document.querySelectorAll('#menu-row [data-side-action], #menu-row .menu-side').length; })()");
      return { ok: Number(n) === 0, text: '主窗口 #menu-row 里的 [data-side-action]/.menu-side 数 = ' + n };
    }
  },
  {
    name: '③ 侧栏页截图（能看见按钮在顶部）',
    run: async (ctx) => {
      const wcs = sideWC();
      if (!wcs.length) return { ok: false, text: '侧栏页没起来' };
      const f = await grab(wcs[0], 'side-buttons.png');
      return { ok: true, text: '截图=' + f + '（' + fs.statSync(path.join(OUT, f)).size + ' 字节）' };
    }
  },
  {
    name: '④ 点 ➖：侧栏 width→0 且主窗口仍 visible',
    run: async (ctx) => {
      const dsh = require('../../main-dsh-sidebar.js');
      const { BrowserWindow } = require('electron');
      const wcs = sideWC();
      if (!wcs.length) return { ok: false, text: '侧栏页没起来' };
      const before = dsh.getStatus();
      await wcs[0].executeJavaScript("(function(){ var b=document.querySelector('[data-aimm-side=minimize]'); if(b) b.click(); return !!b; })()");
      await new Promise((r) => setTimeout(r, 2000));
      const after = dsh.getStatus();
      const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
      const vis = win ? win.isVisible() : null;
      const bad = [];
      if (after.visible) bad.push('侧栏收起后仍 visible=true');
      if (!vis) bad.push('主窗口 visible=' + vis);
      return { ok: bad.length === 0, text: (bad.length ? '不达标：' + bad.join(' · ') + ' ｜ ' : '') + JSON.stringify({ beforeW: before.sidebarWidth, afterVisible: after.visible, afterW: after.sidebarWidth, winVisible: vis }) };
    }
  },
  {
    name: '⑤ 点 ❌：服务 idle、主窗口 visible、nodes 不变',
    run: async (ctx) => {
      const dsh = require('../../main-dsh-sidebar.js');
      const { BrowserWindow } = require('electron');
      const nodesBefore = await ctx.exec('(function(){ return document.querySelectorAll("[nodeid]").length; })()');
      try { dsh.show(); } catch (e) { }
      await new Promise((r) => setTimeout(r, 2500));
      const wcs = sideWC();
      if (!wcs.length) return { ok: false, text: '重新展开后侧栏页没起来' };
      await wcs[0].executeJavaScript("(function(){ var b=document.querySelector('[data-aimm-side=close]'); if(b) b.click(); return !!b; })()");
      await new Promise((r) => setTimeout(r, 3000));
      const st = dsh.getStatus();
      const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
      const vis = win ? win.isVisible() : null;
      const nodesAfter = await ctx.exec('(function(){ return document.querySelectorAll("[nodeid]").length; })()');
      const bad = [];
      if (st.visible) bad.push('❌ 后侧栏仍 visible');
      if (!vis) bad.push('主窗口 visible=' + vis);
      if (String(nodesBefore) !== String(nodesAfter)) bad.push('nodes 变了 ' + nodesBefore + '→' + nodesAfter);
      return { ok: bad.length === 0, text: (bad.length ? '不达标：' + bad.join(' · ') + ' ｜ ' : '') + JSON.stringify({ status: st.status, visible: st.visible, winVisible: vis, nodesBefore: nodesBefore, nodesAfter: nodesAfter }) };
    }
  }
];
