/* renderer/icons-mount.js —— 【tmwdgnh79】把 HTML 里的 `<i class="mm-ico" data-icon="…">` 挂成矢量图标。
 *
 * 为什么需要它：`index.html` 是静态文件，写不进 `MM.icon(...)` 调用；而按钮里那枚 emoji 是
 * **文字节点**（有的还跟着文案，如「🔍 用搜索看」）。所以约定成：
 *   HTML 里留 `<i class="mm-ico" data-icon="close"></i>`，本文件在 DOM 就绪后逐个填
 *   `MM.icon(name)` 的输出（`icons.js` 决定画成什么、按当前皮肤出哪套线宽）。
 *
 * 两条纪律：
 *   ① **认不出的名字不替换**：`MM.icon()` 返回空串时**保持原样**（emoji 还在），
 *      并把缺的名字收集到 `MM.iconMissing`，绝不"换个近似的图标糊上去"；
 *   ② **幂等**：已经填过（有子节点）就跳过，重复调用不会叠两层。
 */
(function () {
  'use strict';
  var MM = window.MM || (window.MM = {});
  MM.iconMissing = MM.iconMissing || [];

  function mount(root) {
    var scope = root || document;
    var slots = scope.querySelectorAll('i.mm-ico[data-icon]');
    for (var i = 0; i < slots.length; i++) {
      var el = slots[i];
      if (el.firstChild) continue;                       // 幂等：填过就不再填
      var name = el.getAttribute('data-icon');
      var size = Number(el.getAttribute('data-size')) || 16;
      var svg = (MM.icon ? MM.icon(name, size) : '') || '';
      if (!svg) {                                        // 没有这个图标 ⇒ 保持原样 + 记账
        if (MM.iconMissing.indexOf(name) < 0) MM.iconMissing.push(name);
        el.setAttribute('data-icon-missing', name);
        continue;
      }
      el.innerHTML = svg;
      el.removeAttribute('data-icon-missing');
    }
    /* <template> 里的图标也要挂：querySelectorAll 不会钻进 template.content，
     * 而详情框（.fd-close）就是模板克隆出来的 —— 不补这一手，克隆出来的按钮永远空着。 */
    var tpls = (root || document).querySelectorAll ? (root || document).querySelectorAll('template') : [];
    for (var t = 0; t < tpls.length; t++) {
      if (tpls[t].content) mount(tpls[t].content);
    }
    return slots.length;
  }

  MM.mountIcons = mount;

  function boot() { try { mount(document); } catch (e) { /* 图标挂了不许拖垮启动 */ } }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  /* 皮肤切换后重画：图标是内联 SVG（stroke-width 由皮肤定），不重画就一直是旧皮肤的线宽 */
  window.addEventListener('mm-skin-change', function () {
    var slots = document.querySelectorAll('i.mm-ico[data-icon]');
    for (var i = 0; i < slots.length; i++) slots[i].innerHTML = '';
    boot();
  });
})();
