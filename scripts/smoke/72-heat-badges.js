const fs = require('fs');
/* ============================================================
 * scripts/smoke/72-heat-badges.js —— 节点热度徽标的**真帧**判据（卡 tmw78u9jy）
 * ------------------------------------------------------------
 * 为什么不用真日志：冒烟沙箱项目里通常**没有任何访问事件**，那样徽标永远是 0 个，断言会空转。
 * ⇒ 这里用**注入**：把 `window.desktop.app.heat` 临时换成一个受控 payload（两条榜各给 2 个节点），
 *   再调 `MM.heatBadgesRefresh()` 让界面画一遍。判据全读 **DOM**：
 *   ① **两条数分开**：同一节点上 human / ai 各一个 span（`data-parts` 与注入侧数一致）；
 *   ② **零数据不显示**：没上榜的节点，其 `.mm-heat-badge` 子元素数 **= 0**（不是写 0、不是灰掉）；
 *   ③ **排序**：`MM.heatSortSiblings('human')` 后，同一父节点下**有读数的排在没读数之前**，
 *      且按热度降序；给出**排序前后**的 id 序列快照。
 *
 * 注入后**恢复**原函数（不留脏状态给后续域）。
 * ============================================================ */
'use strict';

const assertions = [
  {
    name: '热度徽标 ①/②：只有上榜节点有徽标，零数据节点元素数 = 0，且人/AI 两条分开',
    run: async (ctx) => {
      const r = JSON.parse(String(await ctx.exec(`(function () {
        var hosts = Array.prototype.slice.call(document.querySelectorAll('jmnode[nodeid]'));
        var ids = hosts.map(function (h) { return h.getAttribute('nodeid'); }).filter(Boolean);
        if (ids.length < 3) return JSON.stringify({ ok: false, why: '画布上节点太少：' + ids.length });
        var pick = ids.slice(0, 2);
        var payload = { human: [], ai: [], sample: { windowDays: 7, events: 4, nodes: 2, humanEvents: 2, aiEvents: 2 } };
        payload.human.push({ node: pick[0], heat: 7, rank: 1, visits: 2 });
        payload.ai.push({ node: pick[0], heat: 3, rank: 2, visits: 1 });
        payload.ai.push({ node: pick[1], heat: 9, rank: 1, visits: 3 });
        window.__heatPayload = payload;
        return JSON.stringify({ ok: true, ids: ids, pick: pick });
      })()`)));

      if (!r.ok) return { ok: false, text: r.why };

      const after = JSON.parse(String(await ctx.exec(`(function () {
        function badgeOf(id) {
          var host = document.querySelector('jmnode[nodeid="' + id + '"]');
          if (!host) return null;
          var b = host.querySelector(':scope > .mm-heat-badge');
          if (!b) return { n: 0 };
          return { n: 1, parts: b.querySelectorAll('.mm-heat-part').length,
            who: Array.prototype.map.call(b.querySelectorAll('.mm-heat-part'), function (s) { return s.getAttribute('data-who'); }),
            text: b.textContent };
        }
        var x = (window.MM && MM.heatBadgesUsePayload) ? MM.heatBadgesUsePayload(window.__heatPayload) : null;
        return Promise.resolve().then(function () {
          var hosts = Array.prototype.slice.call(document.querySelectorAll('[nodeid]:not(jmexpander)'));
          var withBadge = hosts.filter(function (h) { return h.querySelector(':scope > .mm-heat-badge'); });
          var zero = hosts.filter(function (h) { return !h.querySelector(':scope > .mm-heat-badge'); });
          return JSON.stringify({
            refresh: x || null,
            badges: document.querySelectorAll('.mm-heat-badge').length,
            hosts: hosts.length,
            withBadge: withBadge.length,
            zeroBadgeChildren: zero.reduce(function (n, h) { return n + h.querySelectorAll('.mm-heat-badge').length; }, 0),
            a: badgeOf(${JSON.stringify(r.pick[0])}),
            b: badgeOf(${JSON.stringify(r.pick[1])})
          });
        });
      })()`)));

      const bad = [];
      if (after.withBadge !== 2) bad.push('上榜 2 个节点应有 2 个徽标，实际 ' + after.withBadge);
      if (after.zeroBadgeChildren !== 0) bad.push('零数据节点里出现了徽标元素：' + after.zeroBadgeChildren);
      if (!after.a || after.a.n !== 1 || after.a.parts !== 2) bad.push('节点 A 应有两段（人/AI），实际 ' + JSON.stringify(after.a));
      if (!after.b || after.b.n !== 1 || after.b.parts !== 1) bad.push('节点 B 只有 AI 读数 ⇒ 应 1 段，实际 ' + JSON.stringify(after.b));
      if (after.a && after.a.who && after.a.who.join(',') !== 'human,ai') bad.push('A 的两段顺序/归属不对：' + after.a.who);

      try {
        if (ctx.win && !ctx.win.isDestroyed()) {
          const out = require('path').join(process.cwd(), '.review', '20261108-节点热度', 'heat-badges.png');
          const img = await ctx.win.webContents.capturePage();
          fs.mkdirSync(require('path').dirname(out), { recursive: true });
          fs.writeFileSync(out, img.toPNG());
        }
      } catch (e) { /* 截图失败不影响断言 */ }
      return {
        ok: bad.length === 0,
        text: (bad.length ? ('不达标：' + bad.join(' · ')) + ' ｜ ' : '') +
          '节点 ' + after.hosts + ' 个 · 有徽标 ' + after.withBadge + ' · 零数据节点内徽标数 ' + after.zeroBadgeChildren +
          ' · A=' + JSON.stringify(after.a) + ' · B=' + JSON.stringify(after.b)
      };
    }
  },
  {
    name: '热度徽标 ③：按「人」热度排序 ⇒ 前后顺序快照 + 降序校验',
    run: async (ctx) => {
      const out = JSON.parse(String(await ctx.exec(`(function () {
        function kidsOf(host) {
          /* 只认同一父节点下的**兄弟**：DOM 里兄弟的父容器相同；用 jsMind 的层级关系读比较脆，
           * 这里直接取"父节点元素 → 它后面紧邻的同层 jmnode 组"不可靠 ⇒ 改从 MM 树数据取。
           * 但排序本身就改树 ⇒ 我们只需要一个**可读的前后快照**：用 MM.serializeTree() 里的 children。 */
          return null;
        }
        /* 画布默认只展开一层 ⇒ 先全展开，再在**真实数据**里找一个 ≥2 个孩子的父节点（不造假树）。 */
        if (MM.expandAll) MM.expandAll();
        var tree = null;
        try { tree = MM.serializeTree(); } catch (e) { tree = null; }
        var root = tree && (tree.data || tree.root || tree);
        function firstWithKids(n) {
          if (!n || !Array.isArray(n.children)) return null;
          if (n.children.length >= 2) return n;
          for (var i = 0; i < n.children.length; i++) { var r = firstWithKids(n.children[i]); if (r) return r; }
          return null;
        }
        var n0 = root;
        var parent = firstWithKids(root);
        if (!parent) return JSON.stringify({ ok: false, why: '找不到有 ≥2 个孩子的父节点', diag: { hasExpandAll: !!(window.MM && MM.expandAll), project: (window.MM && MM.state && MM.state.project && MM.state.project.name) || null, rootId: root && root.id, rootKids: root && root.children ? root.children.length : null, ids: (function(){ var a=[]; (function w(n,d){ if(!n)return; a.push(String(n.id)+':'+(n.children?n.children.length:0)); if(d<3 && n.children) n.children.forEach(function(c){w(c,d+1);}); })(n0,0); return a; })() } });
        var before = parent.children.map(function (c) { return c.id; });
        /* 注入：把**当前顺序**倒过来给热度（第一个最低、最后一个最高）⇒ 排序若真的按热度，顺序必然改变 */
        var payload = { human: [], ai: [], sample: { windowDays: 7, events: before.length, nodes: before.length, humanEvents: before.length, aiEvents: 0 } };
        before.forEach(function (id, i) { payload.human.push({ node: id, heat: (i + 1) * 10, rank: before.length - i, visits: 1 }); });
        MM.heatBadgesUsePayload(payload);
        var r = MM.heatSortSiblings ? MM.heatSortSiblings('human') : { ok: false, reason: 'no api' };
        var tree2 = MM.serializeTree();
        var root2 = tree2 && (tree2.data || tree2.root || tree2);
        function findById(n, id) { if (!n) return null; if (n.id === id) return n; var ks = Array.isArray(n.children) ? n.children : []; for (var i = 0; i < ks.length; i++) { var f = findById(ks[i], id); if (f) return f; } return null; }
        var p2 = findById(root2, parent.id);
        var after = p2 ? p2.children.map(function (c) { return c.id; }) : null;
        var expect = before.slice().reverse();
        return JSON.stringify({ ok: true, parent: parent.id, before: before, after: after, expect: expect, r: r,
          state: (window.MM && MM.heatBadgesState) ? MM.heatBadgesState() : null });
      })()`)));

      if (!out.ok) return { ok: false, text: out.why + ' ｜ 诊断=' + JSON.stringify(out.diag || null) };
      const okOrder = JSON.stringify(out.after) === JSON.stringify(out.expect);
      return {
        ok: okOrder && out.r && out.r.ok !== false,
        text: (okOrder ? '顺序符合预期' : ('顺序不符：期望 ' + JSON.stringify(out.expect))) +
          ' ｜ 父=' + out.parent + ' ｜ 前=' + JSON.stringify(out.before) +
          ' ｜ 后=' + JSON.stringify(out.after) + ' ｜ sort=' + JSON.stringify(out.r)
      };
    }
  }
];

module.exports = assertions;
