/* scripts/smoke/83-toast-fade.js —— 【tmwdn47v7】状态浮层渐隐：先查"计时器是否被反复重置"
 * 快测（约 4s）：
 *   ① 触发一次 ⇒ 记 count / opacity
 *   ② 等 1.2s（无人操作）⇒ 再记 count：**若 count 自己变大 ⇒ 有别的代码在反复 setStatus**（计时器被重置）
 *   ③ 再等 2.4s（累计 3.6s）⇒ 记 opacity/display：应 <0.2 或 display:none
 */
'use strict';
module.exports = [{
  name: '状态浮层：计时器是否被重置 + 3.6s 是否已淡出',
  run: async (ctx) => {
    const snap = async () => {
      const r = await ctx.exec(`(function(){
        var s = window.MM_STATUS_TOAST && window.MM_STATUS_TOAST.state ? window.MM_STATUS_TOAST.state() : null;
        return JSON.stringify(s || { missing: true });
      })()`);
      try { return JSON.parse(String(r)); } catch (e) { return {}; }
    };
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    await ctx.exec("window.MM.setStatus('探针：渐隐检查', false)");
    await wait(200);
    const a = await snap();
    await wait(1200);
    const b = await snap();
    await wait(2400);
    const c = await snap();

    const cntGrew = Number(b.count) > Number(a.count);
    const faded = (!c.visible || Number(c.opacity) < 0.2);
    return { ok: faded && !cntGrew,
      text: '① 触发后 count=' + a.count + ' opacity=' + a.opacity + ' vis=' + a.visible
        + ' ｜ ② 1.4s 后 count=' + b.count + '（自己变大了？' + cntGrew + '）opacity=' + b.opacity
        + ' ｜ ③ 3.8s 后 opacity=' + c.opacity + ' vis=' + c.visible
        + ' ｜ lastShow/lastHide=' + JSON.stringify([c.lastShow, c.lastHide])
        + ' ⇒ 判读：' + (cntGrew ? '**有别的代码在反复 setStatus**（计时器被不断重置）' : '没有反复重置')
        + (faded ? '；3.8s 已淡出 ✓' : '；3.8s 仍未淡出 ✗') };
  }
}];
