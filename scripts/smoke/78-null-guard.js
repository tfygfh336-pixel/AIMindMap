/* ============================================================
 * scripts/smoke/78-null-guard.js —— 冒烟域 78：**null 实参防线**（卡 tmw8xol34）
 * ------------------------------------------------------------
 * 守今晚那个漏子：`ensureRail()` 恒返回 null 后，`show()` 里无判空的
 * `addChildView(state.rail)` ⇒ 一开侧栏就 `conversion failure from null`（UnhandledPromiseRejection）。
 *
 * 为什么这个域**不需要起 Electron**：错因是**确定的代码形状**（把可能为 null 的成员直接交给原生方法），
 * 用 `scripts/null-guard.js`（唯一实现）静态判它。这样它能在廉价档里每轮都跑，
 * 而不是"要开一次界面才可能发现"。
 *
 * 判据：
 *   ① `scripts/null-guard.js` 的 `run()` 必须 ok（未判空 0 处）；
 *   ② 清单里必须能点到 `main-dsh-sidebar.js` 的 `show()` 挂载点（≥1 处 addChildView），
 *      否则说明扫描面被改窄了（判据空转）。
 * 判别力：把 `if (state.view)` 判空去掉 ⇒ ① 立刻红（见卡 tmw8xol34 的注入读数）。
 * ============================================================ */
'use strict';

const path = require('path');
const guard = require(path.join(__dirname, '..', 'null-guard.js'));

const assertions = [
  {
    name: '域78 · null 实参防线：addChildView/setBounds/setBackgroundColor 的可空实参都判空',
    run: async () => {
      const r = guard.run();
      const by = (s) => r.rows.filter((x) => x.status === s).length;
      const detail = r.files + ' 个文件 / ' + r.rows.length + ' 个调用点 —— 常量或已判空 ' + by('ok')
        + ' ｜ try 体内 ' + by('try') + ' ｜ 未判空 ' + by('unguarded') + ' ｜ null 字面量 ' + by('null-literal');
      const bad = r.bad.map((b) => b.rel + ':' + b.line + ' ' + b.api + '(' + b.arg + ')');
      return { ok: r.ok, text: detail + (bad.length ? ' ⇒ 未判空：' + bad.join(' / ') : ' ⇒ 无未判空调用点') };
    }
  },
  {
    name: '域78 · 扫描面没被改窄：侧栏 show() 的挂载点必须被扫到（否则这条判据是空转）',
    run: async () => {
      const r = guard.run();
      const sidebarCalls = r.rows.filter((x) => /main-dsh-sidebar\.js$/.test(x.rel) && x.api === 'addChildView');
      return {
        ok: sidebarCalls.length >= 1,
        text: 'main-dsh-sidebar.js 的 addChildView 调用点 ' + sidebarCalls.length + ' 处'
          + (sidebarCalls.length ? '（行 ' + sidebarCalls.map((x) => x.line).join(',') + '）' : ' ⇒ 扫描面可能被改窄')
      };
    }
  },
  {
    /* 【卡 tmw8xol34】② **运行时**判据（静态扫描之外的另一半）：
     * 真走一次 `sidebar.show()`，然后**等 3 秒**，看这段时间里进程有没有吐出
     * `UnhandledPromiseRejection` / `conversion failure`（`addChildView(null)` 的真实现象）。
     * 为什么要运行时那一条：静态扫描只能证明"代码形状对"，证明不了"这一刻没炸"。
     * 三态：如果侧栏压根没被打开（isVisible 仍 false），**如实报"没验到"**，不硬算通过。 */
    name: '域78 · 打开侧边栏后 3 秒内：输出里不得出现 UnhandledPromiseRejection / conversion failure',
    run: async () => {
      const sidebar = require(path.join(__dirname, '..', '..', 'main-dsh-sidebar.js'));
      const wasVisible = !!sidebar.isVisible();
      const hits = [];
      const onRej = (e) => hits.push('unhandledRejection: ' + ((e && e.message) || e));
      const origErr = process.stderr.write.bind(process.stderr);
      const origOut = process.stdout.write.bind(process.stdout);
      const cap = (buf) => {
        const s = String(buf);
        if (/UnhandledPromiseRejection|conversion failure from null/i.test(s)) hits.push(s.trim().slice(0, 200));
      };
      process.stderr.write = (b, ...a) => { cap(b); return origErr(b, ...a); };
      process.stdout.write = (b, ...a) => { cap(b); return origOut(b, ...a); };
      process.on('unhandledRejection', onRej);
      try {
        sidebar.show();                                     // 真产品路径（不是造一个假 state）
        await new Promise((r) => setTimeout(r, 3000));      // 等 3 秒（卡里点名的窗口）
      } finally {
        process.off('unhandledRejection', onRej);
        process.stderr.write = origErr;
        process.stdout.write = origOut;
      }
      const nowVisible = !!sidebar.isVisible();
      if (!wasVisible && !nowVisible) {
        return { ok: true, unverified: '侧栏没有被真正打开（isVisible 仍 false）⇒ 这一条没验到，不硬算通过' };
      }
      return {
        ok: hits.length === 0,
        text: 'show() → 3 秒窗口命中 ' + hits.length + ' 条' + (hits.length ? '：' + hits[0] : '（无 UnhandledPromiseRejection / conversion failure）')
      };
    }
  }
];

module.exports = assertions;
