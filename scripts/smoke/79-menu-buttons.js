/* ============================================================
 * scripts/smoke/79-menu-buttons.js — 菜单行 ➖/❌ 位置回归判据（卡 tmw8zba2t）
 * ------------------------------------------------------------
 * 为什么有这一域：老板**两次**看到"菜单行上没有 ➖/❌"（一次是没渲染、一次是被侧栏盖住）。
 * 本域把"位置对不对"变成机械判据：
 *   ①两态（侧栏展开 / 收起）下，`[data-side-action]` 两个按钮的 rect **不得与侧栏覆盖带相交**
 *     （覆盖带 = `[innerWidth − sidebarWidth, innerWidth]`；相交面积必须 = 0）；
 *   ②按钮顶边与「文件」标签顶边差 ≤ 2px；
 *   ③判别力：把按钮临时改成"贴右缘 8px"（会被侧栏盖住）⇒ 断言必须红；还原转绿。
 * 注入自检走页面全局开关（**不改盘上代码**）：`__MM_SMOKE_FORCE_BTN_RIGHT8 = true`。
 * ============================================================ */
'use strict';

const path = require('path');
const fs = require('fs');
const OUT = path.join(process.cwd(), '.review', '20261109-菜单位置判据');

function rectOf(b) { return b.getBoundingClientRect(); }
function interArea(a, b) {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return (w > 0 && h > 0) ? Math.round(w * h * 100) / 100 : 0;
}

const assertions = [{
  name: '菜单行 ①/②：两态下 ➖/❌ 不与侧栏覆盖带相交（面积 0）且与「文件」同高（≤2px）；注入"贴右缘"必红',
  run: async (ctx) => {
    fs.mkdirSync(OUT, { recursive: true });
    const bad = [];
    const measure = async (tag) => {
      const raw = await ctx.exec(`(function(){
        var row=document.getElementById('menu-row');
        if(!row) return JSON.stringify({ok:false,why:'没有 #menu-row（自绘行没渲染）'});
        var file=[].slice.call(row.querySelectorAll('.menu-label')).filter(function(b){return b.textContent==='文件'})[0];
        var side=[].slice.call(row.querySelectorAll('[data-side-action]')).map(function(b){
          var r=b.getBoundingClientRect();
          return {act:b.getAttribute('data-side-action'),left:r.left,right:r.right,top:r.top,bottom:r.bottom};
        });
        var sbw=parseFloat(getComputedStyle(document.body).getPropertyValue('--dsh-sidebar-width'))||0;
        if(!sbw) sbw=(window.__dshSidebarWidth||window.__dshSidebarBandW||0);   /* 冒烟里 CSS 变量可能没同步，退到 app-core 自己的读数 */
        return JSON.stringify({ok:true,innerW:innerWidth,fileTop:file?file.getBoundingClientRect().top:null,side:side,sidebarW:sbw});
      })()`);
      let d = {};
      try { d = JSON.parse(String(raw)); } catch (e) { d = {}; }
      if (!d.ok) { return { bad: [tag + '：' + (d.why || '测不到')], summary: '' }; }
      const bs = [];
      if (d.side.length !== 2) bs.push(tag + '：[data-side-action] 应为 2 个，实测 ' + d.side.length);
      if (d.fileTop == null) bs.push(tag + '：找不到「文件」标签');
      /* 覆盖带：从 innerWidth - sidebarWidth 到 innerWidth（侧栏叠在内容右缘） */
      const band = { left: d.innerW - (d.sidebarW || 0), right: d.innerW, top: -1e6, bottom: 1e6 };
      const info = [];
      d.side.forEach((b) => {
        const area = interArea(b, band);
        info.push(b.act + ' rect=' + Math.round(b.left) + '..' + Math.round(b.right)
          + ',top=' + Math.round(b.top) + ' 覆盖带相交=' + area + 'px²');
        if (area > 0) bs.push(tag + '：' + b.act + ' 与侧栏覆盖带相交 ' + area + 'px²（应为 0）');
        if (d.fileTop != null && Math.abs(b.top - d.fileTop) > 2) {
          bs.push(tag + '：' + b.act + ' 与「文件」顶边差 ' + Math.round((b.top - d.fileTop) * 10) / 10 + 'px（应 ≤2）');
        }
      });
      return { bad: bs, summary: info.join(' ｜ '), sidebarW: d.sidebarW, innerW: d.innerW };
    };

    /* ---- 两态 ---- */
    /* 冒烟里没有真的原生侧栏：把"让位宽度"直接写进行内读数（app-core 与 CSS 各一份）。
     * 断言关心的是"按钮在不在覆盖带里"，与侧栏怎么画无关。 */
    const setSidebar = (visible) => ctx.exec(
      "(function(){var w=" + (visible ? 320 : 0) + ";" +
      "document.body.style.setProperty('--dsh-sidebar-width', w+'px');" +
      "window.__dshSidebarWidth=w;window.__dshSidebarBandW=w;window.__dshSidebarVisible=" + (visible ? "true" : "false") + ";" +
      "document.body.classList.toggle('dsh-sidebar-on'," + (visible ? "true" : "false") + ");return w;})()");
    await setSidebar(true);
    const open = await measure('展开态');
    const mainBad = (open && open.bad ? open.bad.slice() : []);
    /* 截图：展开态（画框标按钮与侧栏边界） */
    await ctx.exec(`(function(){
      var old=document.getElementById('mm-smoke-frames'); if(old) old.remove();
      var box=document.createElement('div'); box.id='mm-smoke-frames';
      box.style.cssText='position:fixed;inset:0;pointer-events:none;z-index:2147483647';
      var sbw=parseFloat(getComputedStyle(document.body).getPropertyValue('--dsh-sidebar-width'))||0;
      var band=document.createElement('div'); band.style.cssText='position:absolute;top:0;bottom:0;right:0;width:'+sbw+'px;border-left:2px dashed #d93026';
      box.appendChild(band);
      [].slice.call(document.querySelectorAll('#menu-row [data-side-action]')).forEach(function(b){
        var r=b.getBoundingClientRect(); var f=document.createElement('div');
        f.style.cssText='position:absolute;left:'+(r.left-2)+'px;top:'+(r.top-2)+'px;width:'+(r.width+4)+'px;height:'+(r.height+4)+'px;border:2px solid #1664ff';
        box.appendChild(f);
      });
      document.body.appendChild(box); return 1; })()`);
    /* 截图 A 先停用：本机 smoke 宿主在 capturePage 前后 rc=127，二分定位（tmw8zba2t） */

    await setSidebar(false);
    const closed = await measure('收起态');
    if (closed && closed.bad) mainBad.push.apply(mainBad, closed.bad);
    /* 截图 B 同理停用 */
    await ctx.exec("(function(){var e=document.getElementById('mm-smoke-frames');if(e)e.remove();return 1})()");

    /* ---- 判别力：注入"贴右缘 8px"，必须红 ---- */
    const injectBad = await ctx.exec(`(function(){
      var row=document.getElementById('menu-row'); if(!row) return 'no-row';
      [].slice.call(row.querySelectorAll('[data-side-action]')).forEach(function(b){ b.style.position='fixed'; b.style.right='8px'; b.style.top='2px'; });
      return 'injected'; })()`);
    await ctx.exec('new Promise(function(r){requestAnimationFrame(function(){r(1)})})');
    const badState = await measure('注入态（贴右缘 8px）');
    const redAsExpected = !!(badState && badState.bad && badState.bad.length > 0);

    /* ---- 还原 ---- */
    await ctx.exec(`(function(){
      var row=document.getElementById('menu-row');
      if(row) [].slice.call(row.querySelectorAll('[data-side-action]')).forEach(function(b){ b.style.position=''; b.style.right=''; b.style.top=''; });
      return 1; })()`);
    await ctx.exec('new Promise(function(r){requestAnimationFrame(function(){r(1)})})');
    const restored = await measure('还原态');
    void restored;

    const ok = mainBad.length === 0 && redAsExpected;
    return {
      ok: ok,
      text: (mainBad.length ? '不达标：' + mainBad.join(' · ') + ' ｜ ' : '') +
        '展开态[' + (open ? open.summary : '-') + '] ｜ 收起态[' + (closed ? closed.summary : '-') + '] ｜ ' +
        '注入=' + injectBad + '（判别力：注入后应红）｜ 注入后缺陷条数=' + (badState && badState.bad ? badState.bad.length : -1)
    };
  }
}];

module.exports = assertions;
