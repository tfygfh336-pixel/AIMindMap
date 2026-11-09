/* ============================================================
 * scripts/smoke/75-node-toolbar.js —— 悬浮工具条 + 解释浮窗（卡 tmw7wep5i）
 * ------------------------------------------------------------
 * 判四件事（全真帧）：
 *   ① **root 不进工具条**：`MM.showNodeToolbar(rootId)` 后，唯一读数出口 `MM.nodeToolbarState().targets`
 *      里**不含 root**（root 是整张图，不是"某个节点"）；没有别的框时工具条不可见。
 *   ①b **非 root 出现**：三个按钮齐全（解释 / 问问AI / 关闭），且工具条可见。
 *   ② **不遮挡**：读工具条与节点框的 `getBoundingClientRect`，断言**不相交**（坐标原文进读数）。
 *   ③ **同一个通道**：点「解释」→ `app:ask-last` 记到 `kind=explain`；点「问问AI」→ 输入问题并发送
 *      → 记到 `kind=ask`（同一个 `desktop.app.ask`，只是 kind 不同）。
 *   ④ **关闭**：点「✕ 关闭」⇒ `nodeToolbarState().visible === false`。
 *
 * 截图：`.review/20261108-悬浮工具条/toolbar.png`、`askbox.png`。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const OUT = path.join(process.cwd(), '.review', '20261108-悬浮工具条');

/** 两个矩形是否相交（轴对齐；接触不算） */
function intersects(a, b) {
  return !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
}

const assertions = [
  {
    name: '工具条 ①②③④：root 不进 targets / 三按钮 / 不遮挡 / 解释与问问AI 同通道 / 关闭',
    run: async (ctx) => {
      fs.mkdirSync(OUT, { recursive: true });
      /* 前置：关掉别的域留下的详情框 + 复位视图（否则工具条会挂在别人的节点上，坐标也不在视口里） */
      await ctx.exec('(function(){ try { MM.closeAllFloatDetail && MM.closeAllFloatDetail(); } catch(e){} try { MM.resetView && MM.resetView(); } catch(e){} return 1; })()');
      const bad = [];

      /* 取 root 与非 root 节点 */
      const ids = JSON.parse(String(await ctx.exec(`(function () {
        var jm = MM.state && MM.state.jm;
        var root = jm && MM.adapter.getRoot(jm);
        var all = Array.prototype.map.call(document.querySelectorAll('jmnode[nodeid]'), function (n) { return n.getAttribute('nodeid'); });
        var nonRoot = all.filter(function (x) { return x !== (root && root.id); });
        return JSON.stringify({ rootId: root && root.id, nonRoot: nonRoot.slice(0, 3), all: all.length });
      })()`)));
      if (!ids.rootId || !ids.nonRoot.length) return { ok: false, text: '取不到 root/非 root 节点：' + JSON.stringify(ids) };

      /* ① root 不进 targets */
      const onRoot = JSON.parse(String(await ctx.exec(`(function () {
        MM.showNodeToolbar(${JSON.stringify(ids.rootId)});
        var st = MM.nodeToolbarState ? MM.nodeToolbarState() : null;
        var bar = document.querySelector('[data-role="node-toolbar"]');
        return JSON.stringify({ state: st, targets: st ? st.targets : null,
          visible: !!(bar && bar.style.display !== 'none' && bar.getBoundingClientRect().width > 0) });
      })()`)));
      const rootInTargets = !!(onRoot.targets && onRoot.targets.indexOf(ids.rootId) >= 0);
      if (rootInTargets) bad.push('root 进了工具条 targets（不许）');
      const otherTarget = !!(onRoot.targets && onRoot.targets.length);
      if (!otherTarget && onRoot.visible) bad.push('root 上工具条可见（不许）');

      /* ①b 非 root：三个按钮 + 可见 */
      const onNode = JSON.parse(String(await ctx.exec(`(function () {
        MM.showNodeToolbar(${JSON.stringify(ids.nonRoot[0])});
        var bar = document.querySelector('[data-role="node-toolbar"]');
        if (!bar) return JSON.stringify({ ok: false });
        var acts = Array.prototype.map.call(bar.querySelectorAll('.mm-tb-btn'), function (b) { return b.getAttribute('data-act'); });
        return JSON.stringify({ ok: true, acts: acts, display: bar.style.display, bar: bar.getBoundingClientRect().toJSON() });
      })()`)));
      if (!onNode.ok || onNode.display === 'none') bad.push('非 root 节点上工具条没出现');
      ['explain', 'ask', 'close'].forEach((a) => {
        if (onNode.ok && (onNode.acts || []).indexOf(a) < 0) bad.push('工具条缺按钮：' + a);
      });

      /* ② 不遮挡 */
      const occl = JSON.parse(String(await ctx.exec(`(function () {
        var st = MM.nodeToolbarState ? MM.nodeToolbarState() : null;
        var id = (st && st.targets && st.targets[0]) || ${JSON.stringify(ids.nonRoot[0])};
        var node = document.querySelector('jmnode[nodeid="' + id + '"]');
        var bar = document.querySelector('[data-role="node-toolbar"]');
        if (!node || !bar) return JSON.stringify({ ok: false });
        /* 真判据：elementFromPoint 命中测试（浏览器回答"这一点上是哪个元素"⇒ 抓得住裁切与遮挡）。
         * 只看几何相交对遮挡是**盲的**，可见性判据门禁（V1）会因此判红。 */
        var hits = Array.prototype.map.call(bar.querySelectorAll('.mm-tb-btn'), function (b) {
          var r = b.getBoundingClientRect();
          if (!r.width || !r.height) return { act: b.getAttribute('data-act'), hit: false, why: '零尺寸' };
          var el = document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
          var inside = !!el && (el === b || b.contains(el) || (el.closest && el.closest('[data-role="node-toolbar"]') === bar));
          return { act: b.getAttribute('data-act'), hit: inside, hitTag: el ? (el.tagName + '.' + (el.className || '')) : null };
        });
        return JSON.stringify({ ok: true, node: node.getBoundingClientRect().toJSON(), bar: bar.getBoundingClientRect().toJSON(), hits: hits });
      })()`)));
      if (!occl.ok) bad.push('读不到矩形');
      else {
        if (intersects(occl.bar, occl.node)) bad.push('工具条与节点框相交：bar=' + JSON.stringify(occl.bar));
        (occl.hits || []).forEach((h) => {
          if (!h.hit) bad.push('按钮拿不到点击（elementFromPoint 未命中：' + h.act + ' 命中到 ' + h.hitTag + '）');
        });
      }

      /* 截图 1 */
      try {
        if (ctx.win && !ctx.win.isDestroyed()) {
          fs.writeFileSync(path.join(OUT, 'toolbar.png'), (await ctx.win.webContents.capturePage()).toPNG());
        }
      } catch (e) { /* 忽略 */ }

      /* ③ explain */
      const ex = JSON.parse(String(await ctx.exec(`(function () {
        var bar = document.querySelector('[data-role="node-toolbar"]');
        var b = bar && bar.querySelector('[data-act="explain"]');
        if (!b) return JSON.stringify({ ok: false });
        b.click();
        return new Promise(function (r) { setTimeout(function () {
          var boxes = Array.prototype.filter.call(document.querySelectorAll('.fd-ask-box'), function (x) { return x.style.display !== 'none'; });
          r(JSON.stringify({ ok: true, boxes: boxes.length }));
        }, 500); });
      })()`)));
      const exCall = JSON.parse(String(await ctx.exec('window.desktop.app.askLast().then(function (r) { return JSON.stringify(r); })')));
      if (!ex.ok || ex.boxes < 1) bad.push('点「解释」后没有浮窗');
      if (!(exCall && exCall.call && exCall.call.kind === 'explain')) bad.push('解释调用 kind≠explain：' + JSON.stringify(exCall));

      await new Promise((r) => setTimeout(r, 400));
      try {
        if (ctx.win && !ctx.win.isDestroyed()) {
          fs.writeFileSync(path.join(OUT, 'askbox.png'), (await ctx.win.webContents.capturePage()).toPNG());
        }
      } catch (e) { /* 忽略 */ }

      /* ③b ask（输入问题并发送，才真正触发一次 ask 调用） */
      const askRes = JSON.parse(String(await ctx.exec(`(function () {
        MM.showNodeToolbar(${JSON.stringify(ids.nonRoot[0])});
        var bar = document.querySelector('[data-role="node-toolbar"]');
        var b = bar && bar.querySelector('[data-act="ask"]');
        if (!b) return JSON.stringify({ ok: false });
        b.click();
        return new Promise(function (r) { setTimeout(function () {
          var inp = document.querySelector('.fd-ask-box .ask-input');
          if (!inp) { r(JSON.stringify({ ok: false, why: 'no input' })); return; }
          inp.value = '这条链路的瓶颈在哪？';
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));
          setTimeout(function () { r(JSON.stringify({ ok: true })); }, 600);
        }, 500); });
      })()`)));
      const askCall = JSON.parse(String(await ctx.exec('window.desktop.app.askLast().then(function (r) { return JSON.stringify(r); })')));
      if (!askRes.ok) bad.push('点不到「问问AI」或没有输入框：' + JSON.stringify(askRes));
      if (!(askCall && askCall.call && askCall.call.kind === 'ask')) bad.push('问问AI 调用 kind≠ask：' + JSON.stringify(askCall));

      /* ④b ESC 关浮窗 */
      const esc = JSON.parse(String(await ctx.exec(`(function () {
        MM.showNodeToolbar(${JSON.stringify(ids.nonRoot[0])});
        var bar = document.querySelector('[data-role="node-toolbar"]');
        var b = bar && bar.querySelector('[data-act="explain"]');
        if (b) b.click();
        return new Promise(function (r) {
          setTimeout(function () {
            var before = MM.askBoxes ? MM.askBoxes().length : 0;
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            setTimeout(function () {
              var after = MM.askBoxes ? MM.askBoxes().length : 0;
              r(JSON.stringify({ before: before, after: after }));
            }, 200);
          }, 500);
        });
      })()`)));
      if (!(esc.before > 0 && esc.after === 0)) bad.push('ESC 没有关掉 AI 浮窗：' + JSON.stringify(esc));

      /* ④ 关闭 */
      const closed = JSON.parse(String(await ctx.exec(`(function () {
        MM.showNodeToolbar(${JSON.stringify(ids.nonRoot[0])});
        var bar = document.querySelector('[data-role="node-toolbar"]');
        var b = bar && bar.querySelector('[data-act="close"]');
        if (!b) return JSON.stringify({ ok: false, why: 'no close button' });
        b.click();
        var st = MM.nodeToolbarState ? MM.nodeToolbarState() : null;
        return JSON.stringify({ ok: true, visible: st ? st.visible : null });
      })()`)));
      if (!closed.ok || closed.visible) bad.push('「关闭」没有把工具条关掉：' + JSON.stringify(closed));

      return {
        ok: bad.length === 0,
        text: (bad.length ? ('不达标：' + bad.join(' · ')) + ' ｜ ' : '') +
          'root=' + ids.rootId + '→targets=' + JSON.stringify(onRoot.targets) +
          ' ｜ 非root=' + ids.nonRoot[0] + ' 按钮=' + JSON.stringify(onNode.acts) +
          ' ｜ 遮挡 bar=' + JSON.stringify(occl.bar) + ' node=' + JSON.stringify(occl.node) +
          ' 相交=' + (occl.ok ? intersects(occl.bar, occl.node) : 'n/a') +
          ' ｜ explain=' + JSON.stringify(exCall && exCall.call) +
          ' ｜ ask=' + JSON.stringify(askCall && askCall.call) +
          ' ｜ 关闭后 visible=' + closed.visible
      };
    }
  }
];

module.exports = assertions;
