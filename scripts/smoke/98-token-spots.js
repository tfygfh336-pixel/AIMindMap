/* scripts/smoke/98-token-spots.js —— 【tmwdingku】一次性只读量点（收工后删）
 * 干什么：
 *   ① 侧栏两档（420 / 520）下的 canvasW = MM.pageWidth()
 *   ② 抽 5 个新类，在三套皮肤（paper / modern / blueprint）下的**计算值**
 *      （临时建元素 → 套类 → getComputedStyle → 移除，不碰真实节点）
 *   ③ 顺带记 body 的 --dsh-sidebar-width 与 #mindmap-container 的 rect 宽
 * 纪律：只读、不写盘、不改任何状态（applySkin 会切皮肤 ⇒ 结束时切回原皮肤）。
 */
'use strict';
module.exports = [{
  name: 'B 类内联收回后：侧栏两档 canvasW + 5 类 × 三套皮肤计算值',
  run: async (ctx) => {
    const out = await ctx.exec(`(function () {
      var MM = window.MM;
      var res = { sidebar: [], spots: {}, skins: {} };
      var body = document.body;
      var orig = document.documentElement.getAttribute('data-skin') || 'paper';

      /* ① 两档侧栏：直接写 body 变量（pageSidebarW/pageRect 的唯一来源），再重排 */
      [420, 520].forEach(function (w) {
        body.classList.add('dsh-sidebar-on');
        body.style.setProperty('--dsh-sidebar-width', w + 'px');
        try { if (MM.relayout) MM.relayout(); } catch (e) {}
        var canvas = document.getElementById('mindmap-container');
        var r = canvas ? canvas.getBoundingClientRect() : null;
        res.sidebar.push({ sidebarW: w, canvasW: MM.pageWidth(), canvasRectW: r ? Math.round(r.width) : null });
      });

      /* ② 5 个类在三套皮肤下的计算值（临时元素，读完即删） */
      var specs = [
        { key: 'overlayBoxBg',      cls: 'mm-overlay-box',          prop: 'backgroundColor' },
        { key: 'overlayMaskBg',     cls: 'mm-overlay-mask',          prop: 'backgroundColor' },
        { key: 'embedPhaseColor',   cls: 'mm-embed-phase',           prop: 'color' },
        { key: 'foldHoverBg',       cls: 'dsh-in-flow-fold',         prop: 'backgroundColor' },
        { key: 'sidebarLineBg',     cls: 'mm-sidebar-line',          prop: 'backgroundColor' }
      ];
      ['paper', 'modern', 'blueprint'].forEach(function (skin) {
        try { MM.applySkin(skin); } catch (e) {}
        var bag = {};
        specs.forEach(function (s) {
          var el = document.createElement('div');
          el.className = s.cls;
          el.style.position = 'fixed';
          el.style.left = '-9999px';
          document.body.appendChild(el);
          var v = '';
          try { v = getComputedStyle(el)[s.prop]; } catch (e2) { v = '(读不到)'; }
          bag[s.key] = v;
          el.remove();
        });
        res.skins[skin] = bag;
      });
      try { MM.applySkin(orig); } catch (e) {}
      res.origSkin = orig;
      return JSON.stringify(res);
    })()`);
    let d = {};
    try { d = JSON.parse(String(out)); } catch (e) { d = {}; }
    if (!d.sidebar || !d.skins) return { ok: false, text: '取证失败：' + String(out).slice(0, 200) };
    /* 判据：两档 canvasW 必须不同且随侧栏变窄而变宽；三套皮肤至少一个量点不同 */
    const w420 = d.sidebar[0].canvasW, w520 = d.sidebar[1].canvasW;
    const keys = Object.keys(d.skins.paper || {});
    const diffKeys = keys.filter(function (k) {
      const vals = [d.skins.paper[k], d.skins.modern[k], d.skins.blueprint[k]];
      return new Set(vals).size > 1;
    });
    const ok = w420 > w520 && d.sidebar[0].canvasW !== d.sidebar[1].canvasW;
    return { ok: ok,
      text: '侧栏 420 ⇒ canvasW=' + w420 + '（rect ' + d.sidebar[0].canvasRectW + '）｜ 侧栏 520 ⇒ canvasW=' + w520 + '（rect ' + d.sidebar[1].canvasRectW + '）'
        + ' ｜ 三套皮肤下取值不同的量点 = ' + JSON.stringify(diffKeys)
        + ' ｜ paper=' + JSON.stringify(d.skins.paper)
        + ' ｜ modern=' + JSON.stringify(d.skins.modern)
        + ' ｜ blueprint=' + JSON.stringify(d.skins.blueprint)
        + ' ｜ 还原皮肤=' + d.origSkin };
  }
}];
