/* ============================================================
 * scripts/cold-start-judge.js —— **冷启动四条件**的纯判据（卡 tmw94dvz8）
 * ------------------------------------------------------------
 * 事故：`tmw90mtv8` 删了两个按钮，`wireUI()` 里仍绑事件 ⇒ `null.addEventListener` 抛 TypeError
 * ⇒ **初始化中断** ⇒ 项目下拉空 / 树空 / 画布全白。冒烟域 71 走 `MM.expandAll()`，
 * 不经过 `wireUI()` ⇒ 全绿 ⇒ **判据盲区**。
 *
 * 判据（不点任何东西 = 冷启动态）：
 *   a) `#project-select` 的 option 数 > 1
 *   b) 画布上节点数 > 0（真实选择器 `jmnode`）
 *   c) `#status-text` 文本非空
 *   d) 页面 error 事件数 = 0
 * 四个条件**全满足**才算过；任何一个不满足 ⇒ 红，并点名是哪条（不写"页面有问题"这种废话）。
 *
 * 这个模块是**唯一实现**：域 80 的断言调它（真页面读数），单测用夹具调它（两向判别力）。
 * ============================================================ */
'use strict';

/**
 * @param {{options?:number, nodes?:number, statusText?:string|null, errors?:number|null}} r
 * @returns {{ok:boolean, fails:string[], text:string}}
 */
function judge(r) {
  const x = r || {};
  const fails = [];
  const options = Number(x.options);
  const nodes = Number(x.nodes);
  const statusText = x.statusText == null ? '' : String(x.statusText).trim();
  const errors = x.errors == null ? null : Number(x.errors);

  if (!(options > 1)) fails.push('a) #project-select 的 option 数 = ' + (Number.isFinite(options) ? options : '读不到') + '（要 > 1）');
  if (!(nodes > 0)) fails.push('b) 画布 jmnode 数 = ' + (Number.isFinite(nodes) ? nodes : '读不到') + '（要 > 0）');
  if (!(statusText.length > 0)) fails.push('c) #status-text 是空的（初始化没跑完或没写状态）');
  if (!(errors === 0)) fails.push('d) 页面 error 事件数 = ' + (errors == null ? '读不到' : errors) + '（要 0）');

  return {
    ok: fails.length === 0,
    fails: fails,
    text: fails.length ? fails.join('；') : 'options=' + options + ' ｜ jmnode=' + nodes + ' ｜ status 非空 ｜ error 0'
  };
}

module.exports = { judge };
