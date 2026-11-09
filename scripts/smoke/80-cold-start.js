/* ============================================================
 * scripts/smoke/80-cold-start.js —— 冒烟域 80：**冷启动不能是白板**（卡 tmw94dvz8）
 * ------------------------------------------------------------
 * 守的盲区：`wireUI()` 里给已删除的按钮绑事件 ⇒ `null.addEventListener` 抛 TypeError
 * ⇒ 初始化中断 ⇒ 项目下拉空 / 树空 / 画布全白。域 71 走 `MM.expandAll()` 不经过 wireUI，所以它是绿的。
 *
 * 本域三条断言：
 *   ① 冷启动四条件（真页面读数 + `scripts/cold-start-judge.js` 判）：options>1 / jmnode>0 / status 非空 / error=0
 *   ② 读不到条件时**不许算过**：四个读数必须都拿到（`errors === -1` 说明探针没装上 ⇒ 判红）
 *   ③ 孤儿选择器静态扫描（`scripts/orphan-selectors.js`）：没兜底的孤儿必须 0 处
 * ============================================================ */
'use strict';

const path = require('path');
const judgeMod = require(path.join(__dirname, '..', 'cold-start-judge.js'));
const orphan = require(path.join(__dirname, '..', 'orphan-selectors.js'));

const READ_EXPR = `(() => {
  const sel = document.getElementById('project-select');
  const st = document.getElementById('status-text');
  return {
    options: sel ? sel.options.length : -1,
    nodes: document.querySelectorAll('jmnode').length,
    statusText: st ? String(st.textContent || '').trim() : '',
    errors: (typeof window.__coldErrors === 'number') ? window.__coldErrors : -1
  };
})()`;

const assertions = [
  {
    name: '域80 · 冷启动（不点任何东西）：项目下拉 >1 项 / 画布有节点 / 状态非空 / 无 error',
    run: async (ctx) => {
      let r;
      try { r = await ctx.exec(READ_EXPR); } catch (e) { return { ok: false, text: '读不到渲染层：' + ((e && e.message) || e) }; }
      const v = judgeMod.judge(r);
      return { ok: v.ok, text: v.text };
    }
  },
  {
    name: '域80 · 读数必须真拿到（errors = -1 说明 error 钩子没装上 ⇒ 不许当通过）',
    run: async (ctx) => {
      let r;
      try { r = await ctx.exec(READ_EXPR); } catch (e) { return { ok: false, text: '读不到渲染层：' + ((e && e.message) || e) }; }
      const missing = [];
      if (!(Number(r.options) >= 0)) missing.push('options');
      if (!(Number(r.nodes) >= 0)) missing.push('nodes');
      if (r.statusText === undefined || r.statusText === null) missing.push('statusText');
      if (Number(r.errors) !== -1 && Number(r.errors) >= 0) { /* 有值 */ }
      if (Number(r.errors) === -1) missing.push('errors（钩子没装上）');
      return { ok: missing.length === 0, text: missing.length ? '没读到的读数：' + missing.join(',') : '四个读数都拿到了' };
    }
  },
  {
    name: '域80 · 孤儿选择器：代码引用的 id 必须真的存在（没兜底的孤儿 0 处）',
    run: async () => {
      const r = orphan.run();
      const list = r.risky.map((o) => o.rel + ':' + o.line + ' → #' + o.id);
      return {
        ok: r.ok,
        text: 'html id ' + r.ids + ' ｜ 动态建出 ' + r.dyn + ' ｜ 代码引用 ' + r.refs + ' 处 ｜ 孤儿 ' + r.orphans.length
          + '（没兜底 ' + r.risky.length + '）' + (list.length ? ' ⇒ ' + list.join(' / ') : '')
      };
    }
  }
];

module.exports = assertions;
