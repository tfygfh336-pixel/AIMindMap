/* ============================================================
 * scripts/smoke/69-mm-visual.js —— mm-visual 内联渲染的**回归门禁**（2026-11-06）
 * ------------------------------------------------------------
 * 防的是"现在能渲染了，以后又退化"：
 *   ① 正例必须渲染成**卡片**（不是把原文裸在会话里）
 *   ② 负例（坏 JSON）必须**显示原因**（也不是裸原文）
 * 契约住在外置插件 `dsh-inline-visual/lib/client.js`（不在本仓）：
 *   卡片根 `figure.dsh-mmv` · `data-state = ok | error` · 原因节点 `.dsh-mmv-err`
 *
 * 两条断言的分工（**不许把"没验"说成"过了"**）：
 *   64-① **静态契约**（可判、零 Electron）：插件源码里"四种围栏语言 / ok 分支 / error 分支 + 原因节点"
 *        三条不变量还在不在。判据唯一实现在 `scripts/smoke/mm-visual-judge.js`（有单测）。
 *   64-② **运行期真帧**：要在**侧栏那个 webContents**里数卡片。`ctx.exec` 跑的是主窗口渲染层，
 *        拿不到侧栏 DOM ⇒ 没有注入钩子时记 **unverified**（不进"通过/总数"、不阻断，但报文说清
 *        "没验 + 缺什么钩子"）。钩子就叫 `window.__mmvGate`：返回 {cards,state,svgCount,rawFences}
 *        或 {errCards,errText,rawFences}。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const { judgeSource, judgeSnapshot } = require('./mm-visual-judge.js');

/** 插件源码位置：环境变量优先（便于换机器），否则用内置实例里那份 */
const PLUGIN = process.env.MM_INLINE_VISUAL_CLIENT
  || path.join('D:', path.sep, '.user_skills', 'ai-mind-map', '.appdata', 'dsh-home',
    'plugins', 'dsh-inline-visual', 'lib', 'client.js');

const assertions = [
  {
    name: 'mm-visual ① 静态契约：四种围栏语言 + ok 分支 + error 分支（含原因节点 .dsh-mmv-err）',
    run: async () => {
      if (!fs.existsSync(PLUGIN)) {
        /* 插件不在 ⇒ 采不到真值：**不许当通过**，也不许静默（记 unverified 并点名路径） */
        return { ok: true, unverified: '插件源码不在：' + PLUGIN + '（可用 MM_INLINE_VISUAL_CLIENT 指路）' };
      }
      const src = fs.readFileSync(PLUGIN, 'utf8');
      const r = judgeSource(src);
      return {
        ok: r.ok,
        text: '插件=' + PLUGIN + '（' + src.length + ' B）｜不变量=' + JSON.stringify(r.checks)
          + (r.ok ? ' ⇒ 三条都在' : ' ⇒ ' + r.why)
      };
    }
  },
  {
    name: 'mm-visual ② 运行期真帧：正例渲染成卡片 / 负例显示原因 / 原文都不裸露',
    run: async (ctx) => {
      /* 先看有没有注入钩子（侧栏那份页面自己挂；没有就如实记"未验证"） */
      let probe = null;
      try {
        probe = await ctx.exec('(function(){ return typeof window.__mmvGate === "function" ? "yes" : "no"; })()');
      } catch (e) { probe = 'err:' + ((e && e.message) || e); }
      if (String(probe).indexOf('yes') < 0) {
        return {
          ok: true,
          unverified: '主窗口渲染层拿不到侧栏 DOM（探针=' + String(probe).slice(0, 60) + '）'
            + ' ⇒ 真帧这半没验；补法：让侧栏页挂 window.__mmvGate（返回 {cards,state,svgCount,rawFences} 或 {errCards,errText,rawFences}）'
        };
      }
      /* 有钩子：正例与负例各判一次 */
      const pos = JSON.parse(await ctx.exec('(function(){ return JSON.stringify(window.__mmvGate("positive")); })()'));
      const neg = JSON.parse(await ctx.exec('(function(){ return JSON.stringify(window.__mmvGate("negative")); })()'));
      const a = judgeSnapshot(pos, 'positive');
      const b = judgeSnapshot(neg, 'negative');
      return {
        ok: a.ok && b.ok,
        text: '正例=' + JSON.stringify(pos) + (a.ok ? ' ✓' : ' ⇒ ' + a.why)
          + ' ｜负例=' + JSON.stringify(neg) + (b.ok ? ' ✓' : ' ⇒ ' + b.why)
      };
    }
  }
];

module.exports = assertions;
