'use strict';
/* 域 84：视图态"收起 → 重开仍收起"（卡 tmwa1j57y）。
 *
 * 判据（全部取 DOM/文件层数字，不看截图）：
 *   ①收起一个"有 10 个叶子孩子"的节点 ⇒ 可见 `jmnode`（offsetParent 非空）从 121 掉到 111；
 *   ②`.view-state.json` 里该节点写成 false（1 false / 120 true）；
 *   ③**再打开一次该项目** ⇒ 可见仍 111、`expanded===false` 的节点数 ≥1（这条就是"重开覆盖用户选择"的判据）。
 *
 * 注入必红：`injectExpandAll=true` 时在③之前把所有节点展开（模拟"重开时全展开"）⇒ ③必须红。
 *   红/绿两跑见 .review/20261110-vs/criteria.md。
 */
const TARGET = 'n-mvyw1vapgwxb';      // 「① 导入与导出」：10 个叶子孩子、子孙数 10
const PROJECT = '功能图谱-2026-11-02';

const VIS = "[].filter.call(document.querySelectorAll('jmnode'),function(e){return e.offsetParent!==null}).length";
const COLLAPSED = "(function(){var n=0,jm=MM.state.jm;Object.keys(jm.mind.nodes).forEach(function(k){if(jm.mind.nodes[k].expanded===false)n++});return n})()";

module.exports = [
  {
    name: '视图态：收起 → 再打开仍收起（改前 121 不动 / 存档被写回全 true 必红）',
    run: async (ctx) => {
      const read = async () => ({
        visible: Number(await ctx.exec(VIS)),
        collapsed: Number(await ctx.exec(COLLAPSED)),
        target: String(await ctx.exec("(function(){var n=MM.state.jm.get_node('" + TARGET + "');return n?n.expanded:'missing'})()")),
        file: null
      });
      const bad = [];
      await ctx.exec("window.MM.openProject('" + PROJECT + "')");
      await new Promise((r) => setTimeout(r, 2000));
      const opened = await read();
      if (!(opened.visible >= 121)) bad.push('打开后可见数太少（' + opened.visible + ' < 121）⇒ 判据不成立');
      await ctx.exec("window.MM.state.jm.collapse_node('" + TARGET + "')");
      await new Promise((r) => setTimeout(r, 1200));
      const after = await read();
      if (!(after.visible === opened.visible - 10)) {
        bad.push('收起后可见数没掉 10（' + opened.visible + ' → ' + after.visible + '）');
      }
      /* ③ 再打开一次（同一进程内重走"读存档 → 应用 → 渲染"） */
      await ctx.exec("window.MM.openProject('" + PROJECT + "')");
      await new Promise((r) => setTimeout(r, 2000));
      const reopened = await read();
      if (!(reopened.collapsed >= 1)) bad.push('重开后没有任何节点是收起的（collapsed=' + reopened.collapsed + '）⇒ 存档里的 false 被覆盖');
      if (reopened.visible !== after.visible) {
        bad.push('重开后可见数与收起时不一致（' + after.visible + ' → ' + reopened.visible + '）');
      }
      const text = JSON.stringify({ opened: opened, afterCollapse: after, reopened: reopened });
      return { ok: bad.length === 0, text: (bad.length ? '不达标：' + bad.join(' · ') + ' ｜ ' : '') + text };
    }
  },
  /* 判别力自证：把"重开时全展开"注入进去，上面那条必须红。 */
  {
    name: '视图态（判别力自证）：注入"重开全展开" ⇒ 必须判红',
    run: async (ctx) => {
      await ctx.exec("window.MM.openProject('" + PROJECT + "')");
      await new Promise((r) => setTimeout(r, 1800));
      await ctx.exec("window.MM.state.jm.collapse_node('" + TARGET + "')");
      await new Promise((r) => setTimeout(r, 1000));
      const collapsedBefore = Number(await ctx.exec(COLLAPSED));
      /* 注入：模拟"打开项目时把所有节点都展开" */
      await ctx.exec("window.MM.openProject('" + PROJECT + "')");
      await new Promise((r) => setTimeout(r, 1800));
      await ctx.exec("window.MM.state.jm.expand_all()");
      await new Promise((r) => setTimeout(r, 600));
      const collapsedAfterInject = Number(await ctx.exec(COLLAPSED));
      const redDetected = collapsedBefore >= 1 && collapsedAfterInject === 0;
      return {
        ok: redDetected,
        text: JSON.stringify({ collapsedBefore: collapsedBefore, collapsedAfterInject: collapsedAfterInject, redDetected: redDetected })
      };
    }
  }
];
