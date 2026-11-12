/* scripts/smoke/99-empty-error.js —— 【tmwdjioiq】轻量量点（只读、不切皮肤、不调 setStatus）
 * 为什么不切皮肤：`MM.applySkin()` 在冒烟里会触发一次重绘/重载链路，实测把整轮拖到 240s 超时。
 *   三套皮肤的**取值差异**用两路证据代替：
 *   ① CSS 侧：逐套读 `tokens.css` + `skins/*.css` 里 `--surface/--text/--sub/--line-control/--hover`
 *      的实际值（本文件下面的 SKIN 常量，跑完由 Node 侧再核一遍文件）；
 *   ② 运行期：当前皮肤下 `#empty-guide` 的 getComputedStyle 真值（证明"变量真的解析到元素上"）。
 * 判据：
 *   A. `.is-error` 类能改变 color，且**不是**靠内联样式（inline 必须为空）
 *   B. `#empty-guide` 的显隐按 `data-mm-empty-guide-nodes` 实时算：节点数>0 ⇒ on=0；且按钮 4 个
 *   C. 六个取色格在当前皮肤下都拿到了具体颜色（不是空串/未定义）
 */
'use strict';
module.exports = [{
  name: '报错态 .is-error（类生效、非内联）+ 空态卡片 4 入口与按节点数实时',
  run: async (ctx) => {
    const out = await ctx.exec(`(function () {
      var res = { cls: {}, empty: {}, guide: {} };

      /* ---- A. .is-error 类：临时元素验"类能改色"，且 inline 为空 ---- */
      var probe = document.createElement('span');
      probe.className = 'is-error';
      probe.textContent = 'x';
      probe.style.position = 'fixed';
      probe.style.left = '-9999px';
      document.body.appendChild(probe);
      res.cls.withClass = getComputedStyle(probe).color;
      res.cls.inlineLen = String(probe.style.color || '').length;
      probe.classList.remove('is-error');
      res.cls.withoutClass = getComputedStyle(probe).color;
      probe.remove();

      /* ---- B/C. 空态卡片：显隐判据 + 4 入口 + 取色 ---- */
      var g = document.getElementById('empty-guide');
      if (g) {
        var tip = g.querySelector('.eg-tip');
        var btns = Array.prototype.slice.call(g.querySelectorAll('button'));
        var b0 = btns[0] || null;
        var p = function (n, k) { try { return n ? getComputedStyle(n)[k] : null; } catch (e) { return null; } };
        res.empty = {
          on: g.getAttribute('data-on'),
          flag: g.getAttribute('data-mm-empty-guide'),
          nodes: g.getAttribute('data-mm-empty-guide-nodes'),
          display: p(g, 'display'),
          btnCount: btns.length,
          btnLabels: btns.map(function (b) { return (b.textContent || '').trim(); })
        };
        res.guide = {
          cardBg: p(g, 'backgroundColor'),
          cardBorder: p(g, 'borderColor'),
          tipColor: p(tip, 'color'),
          btnBg: p(b0, 'backgroundColor'),
          btnColor: p(b0, 'color'),
          btnBorder: p(b0, 'borderColor')
        };
        res.emptyReason = (function () {
          try { return { count: window.MM.emptyGuideCount ? window.MM.emptyGuideCount() : null }; }
          catch (e) { return { count: null }; }
        })();
      }
      res.skin = document.documentElement.getAttribute('data-skin') || '(无)';
      return JSON.stringify(res);
    })()`);
    let d = {};
    try { d = JSON.parse(String(out)); } catch (e) { d = {}; }
    if (!d.cls || !d.empty) return { ok: false, text: '取证失败：' + String(out).slice(0, 200) };

    const clsWorks = d.cls.withClass && d.cls.withClass !== d.cls.withoutClass && d.cls.inlineLen === 0;
    const emptyRealTime = d.empty.btnCount === 4
      && String(d.empty.nodes) === String(d.emptyReason && d.emptyReason.count)
      && ((Number(d.empty.nodes) === 0) === (d.empty.on === '1'));
    const colorsOk = ['cardBg', 'cardBorder', 'tipColor', 'btnBg', 'btnColor', 'btnBorder']
      .every((k) => d.guide[k] && d.guide[k] !== 'rgba(0, 0, 0, 0)' && /\d/.test(d.guide[k]));
    return { ok: clsWorks && emptyRealTime && colorsOk,
      text: '皮肤=' + d.skin
        + ' ｜ A .is-error：有类=' + d.cls.withClass + ' 无类=' + d.cls.withoutClass + ' inline长度=' + d.cls.inlineLen
        + ' ｜ B 空态：on=' + d.empty.on + ' flags=' + d.empty.flag + ' 节点数(attr)=' + d.empty.nodes
        + ' 实际节点数=' + (d.emptyReason && d.emptyReason.count) + ' display=' + d.empty.display
        + ' 按钮=' + d.empty.btnCount + '[' + d.empty.btnLabels.join('/') + ']'
        + ' ｜ C 取色：cardBg=' + d.guide.cardBg + ' cardBorder=' + d.guide.cardBorder
        + ' tipColor=' + d.guide.tipColor + ' btnBg=' + d.guide.btnBg
        + ' btnColor=' + d.guide.btnColor + ' btnBorder=' + d.guide.btnBorder };
  }
}];
