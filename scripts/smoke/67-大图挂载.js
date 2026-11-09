/* scripts/smoke/66-大图挂载.js —— 「建元素数量」与「可见数」同阶（只读探针，F-017/性能）
 * 老板问的那三个数：**打开耗时 / 建元素数 / 可见数**。判据用比值，不信绝对值（机器不同）。
 * 夹具自己在沙箱里生成（不碰真实 projects/**）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const PROJ = 'zz-smoke-66-big';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function sandboxRoot() {
  const d = process.env.AI_MINDMAP_PROJECTS_DIR;
  if (!d || !/smoke/i.test(d)) throw new Error('域 66 需要冒烟沙箱 projects 目录');
  return d;
}
/** 生成一棵 N 子节点的大图（每子 6 个孩子 ⇒ 总节点 ≈ N*7） */
function makeFixture(n, name) {
  const P = name || PROJ;
  const dir = path.join(sandboxRoot(), P);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 60 });
  fs.mkdirSync(dir, { recursive: true });
  const kids = [];
  for (let i = 0; i < n; i++) {
    const grand = [];
    for (let j = 0; j < 6; j++) grand.push({ id: 'n' + i + '_' + j, topic: '子 ' + i + '.' + j, children: [] });
    kids.push({ id: 'c' + i, topic: '分支 ' + i, children: grand });
  }
  const data = { meta: { name: P, author: 'smoke-66', version: '0.0.0', formatVersion: 2 },
    format: 'node_tree', data: { id: 'root', topic: '大图夹具', expanded: true, children: kids } };
  fs.writeFileSync(path.join(dir, P + '.json'), JSON.stringify(data) + '\n', 'utf8');
  return 1 + n + n * 6;
}
function dropFixture(name) { const P=name||PROJ; try { fs.rmSync(path.join(sandboxRoot(), P), { recursive: true, force: true, maxRetries: 2, retryDelay: 60 }); } catch (e) { /* 忽略 */ } }

const STATE_JS = `(function () {
  var st = window.MMApp.getState(); var ad = window.MM.adapter;
  var root = ad.getRoot(st.jm);
  var model = 0, visible = 0;
  (function walk(n) { if (!n) return; model += 1; (n.children || []).forEach(walk); })(root);
  /* 可见数：从模型算（根 + 祖先链都展开的节点），与 viewport-cull 的口径一致 */
  (function walk(n, anc) { if (!n) return; if (anc) visible += 1; (n.children || []).forEach(function (c) { walk(c, anc && n.expanded !== false); }); })(root, true);
  var mounted = document.querySelectorAll('jmnode[nodeid]').length;
  var rep = (window.MM && typeof window.MM.openViewReport === 'function') ? window.MM.openViewReport() : null;
  return JSON.stringify({ ok: true, model: model, visible: visible, mounted: mounted, report: rep });
})()`;

const assertions = [
  {
    name: '大图挂载 ① 现状读数：模型节点数 / 展开节点数 / 屏上 jmnode 数 / 打开耗时（1500 节点夹具）',
    run: async (ctx) => {
      const total = makeFixture(214);                      // 214*(1+6)+1 ≈ 1500
      const t0 = Date.now();
      const opened = await ctx.exec(`(async function () { try { await Promise.resolve(window.MMApp.openProject(${JSON.stringify(PROJ)})); return 'ok'; } catch (e) { return 'err:' + ((e && e.message) || e); } })()`);
      const ms = Date.now() - t0;
      await sleep(400);
      const raw = await ctx.exec(STATE_JS);
      let s = {}; try { s = JSON.parse(String(raw)); } catch (e) { s = { ok: false }; }
      dropFixture();
      const ratio = s.visible ? +(s.mounted / s.visible).toFixed(2) : -1;
      return { ok: true, text: 'open=' + opened + ' 夹具节点=' + total + ' 模型=' + s.model + ' 可见=' + s.visible
        + ' 屏上jmnode=' + s.mounted + ' **建/可见=' + ratio + '** 打开耗时=' + ms + 'ms' };
    }
  },
  {
    name: '大图挂载 ② 判据：屏上 jmnode 数不得显著多于展开节点数（比值 ≤ 1.5，超了就是"全量建元素"）',
    run: async (ctx) => {
      const raw = await ctx.exec(STATE_JS);
      let s = {}; try { s = JSON.parse(String(raw)); } catch (e) { s = { ok: false }; }
      if (!s.ok) return { ok: false, text: '读不到状态' };
      const ratio = s.visible ? s.mounted / s.visible : 99;
      return { ok: ratio <= 1.5, text: '屏上=' + s.mounted + ' 可见=' + s.visible + ' 比值=' + ratio.toFixed(2)
        + '（上限 1.5；>1.5 说明仍在一次性建全量元素）' };
    }
  },
  {
    name: '大图挂载 ③ 前后对照：关掉视口裁剪（旧行为）再打开 ⇒ 比值 / 打开耗时',
    run: async (ctx) => {
      makeFixture(214);
      await ctx.exec('(function(){ window.MM.setViewportCulling(false); return 1; })()');
      const t0 = Date.now();
      await ctx.exec(`(async function(){ await Promise.resolve(window.MMApp.openProject(${JSON.stringify(PROJ)})); return 1; })()`);
      const ms = Date.now() - t0;
      await sleep(500);
      let a = {}; try { a = JSON.parse(String(await ctx.exec(STATE_JS))); } catch (e) { a = {}; }
      await ctx.exec('(function(){ window.MM.setViewportCulling(true); return 1; })()');
      await sleep(400);
      let b = {}; try { b = JSON.parse(String(await ctx.exec(STATE_JS))); } catch (e) { b = {}; }
      dropFixture();
      const rOff = a.visible ? +(a.mounted / a.visible).toFixed(2) : -1;
      const rOn = b.visible ? +(b.mounted / b.visible).toFixed(2) : -1;
      return { ok: true, text: '【裁剪关·旧行为】屏上=' + a.mounted + ' 可见=' + a.visible + ' 比值=' + rOff + ' 打开=' + ms + 'ms'
        + ' ⟶ 【裁剪开·现在】屏上=' + b.mounted + ' 可见=' + b.visible + ' 比值=' + rOn };
    }
  },
  {
    name: '大图挂载 ④ 3 千 / 5 千节点：挂载数 / 总节点数 / 打开耗时（按需挂载读数）',
    run: async (ctx) => {
      const out = [];
      /* 每分支 1 个父 + 6 个子 ⇒ 428*7+1≈3000 / 714*7+1≈5000 */
      for (const pair of [['3千', 428], ['5千', 714]]) {
        const tag = pair[0], n = pair[1];
        const nm = PROJ + '-' + tag; const total = makeFixture(n, nm);
        const t0 = Date.now();
        await ctx.exec('(async function(){ await Promise.resolve(window.MMApp.openProject(' + JSON.stringify(nm) + ')); return 1; })()');
        const ms = Date.now() - t0;
        await sleep(500);
        let st = {}; try { st = JSON.parse(String(await ctx.exec(STATE_JS))); } catch (e) { st = {}; }
        out.push(tag + ': 总=' + total + ' 挂载=' + st.mounted + ' 可见=' + st.visible + ' 打开=' + ms + 'ms');
        dropFixture(nm);
      }
      return { ok: true, text: out.join(' ｜ ') };
    }
  },
  {
    name: 'cap-bar 空态：不占位、无底色/边框（放大缩小按钮已删后的残留清掉）',
    run: async (ctx) => {
      const raw = await ctx.exec(`(function () {
        var el = document.getElementById('cap-bar');
        if (!el) return JSON.stringify({ ok: false, why: '没有 #cap-bar' });
        var cs = getComputedStyle(el), r = el.getBoundingClientRect();
        return JSON.stringify({ ok: true, kids: el.children.length, display: cs.display,
          bg: cs.backgroundColor, bw: cs.borderTopWidth, w: Math.round(r.width), h: Math.round(r.height),
          canvasW: Math.round(document.getElementById('mindmap-container').getBoundingClientRect().width) });
      })()`);
      let d = {}; try { d = JSON.parse(String(raw)); } catch (e) { d = {}; }
      if (!d.ok) return { ok: false, text: '读不到 #cap-bar：' + String(raw).slice(0, 160) };
      const transparent = d.bg === 'rgba(0, 0, 0, 0)' || d.bg === 'transparent';
      const noBorder = Number(String(d.bw).replace('px', '')) === 0;
      const noSpace = d.kids === 0 ? (d.display === 'none' || (d.w === 0 && d.h === 0)) : true;
      return { ok: transparent && noBorder && noSpace,
        text: '子元素=' + d.kids + ' display=' + d.display + ' 背景=' + d.bg + ' 边框=' + d.bw
          + ' rect=' + d.w + 'x' + d.h + ' 画布宽=' + d.canvasW };
    }
  },
  {
    name: '侧栏浮按钮已删除：DOM 里不存在（tmw8qhzxv：DSH 自带 ➖/✕，我们这对重复且点了没反应）',
    run: async (ctx) => {
      const raw = await ctx.exec(`(function () {
        var fb = document.getElementById('dsh-side-float');
        var zone = document.getElementById('dsh-side-float-zone');
        var loose = document.querySelectorAll('[id^="dsh-side-float"]').length;
        var sb = parseFloat(getComputedStyle(document.body).getPropertyValue('--dsh-sidebar-width')) || 0;
        var cw = Math.round(document.getElementById('mindmap-container').getBoundingClientRect().width);
        return JSON.stringify({ fb: !!fb, zone: !!zone, loose: loose, sidebarW: sb, canvasW: cw, vw: window.innerWidth });
      })()`);
      let d = {}; try { d = JSON.parse(String(raw)); } catch (e) { d = {}; }
      const ok = d.fb === false && d.zone === false && d.loose === 0;
      return { ok: ok, text: '浮条DOM=' + d.fb + ' 热区DOM=' + d.zone + ' 同前缀元素=' + d.loose
        + '（三项都应为 false/false/0）｜ 侧栏宽=' + d.sidebarW + 'px 画布宽=' + d.canvasW + 'px 视口=' + d.vw };
    }
  },
  {
    name: '节点工具条 ①：选中节点后出现、三按钮、data-dir 有值、且不与节点文字矩形相交',
    run: async (ctx) => {
      const raw = await ctx.exec(`(function () {
        var st = window.MMApp.getState(); var ad = window.MM.adapter;
        var root = ad.getRoot(st.jm);
        var el = document.querySelector('jmnode[nodeid]');
        if (!root || !el) return JSON.stringify({ ok: false, why: '没有可选的节点' });
        var id = el.getAttribute('nodeid');
        var node = ad.getNode(st.jm, id);
        if (window.MM.showDetail) window.MM.showDetail(node);
        var tb = document.getElementById('mm-node-toolbar');
        if (!tb) return JSON.stringify({ ok: false, why: '没有 #mm-node-toolbar（show 没跑或模块没加载）' });
        var tr = tb.getBoundingClientRect();
        var nr = el.getBoundingClientRect();
        var textEl = el.querySelector('.jmnodes-text, span, div') || el;
        var xr = textEl.getBoundingClientRect();
        function hit(a, b) { return !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top); }
        return JSON.stringify({ ok: true, display: getComputedStyle(tb).display, dir: tb.getAttribute('data-dir'),
          btns: Array.prototype.map.call(tb.querySelectorAll('button'), function (b) { return b.textContent; }),
          tbRect: { x: Math.round(tr.left), y: Math.round(tr.top), w: Math.round(tr.width), h: Math.round(tr.height) },
          nodeRect: { x: Math.round(nr.left), y: Math.round(nr.top), w: Math.round(nr.width), h: Math.round(nr.height) },
          hitsText: hit(tr, xr), hitsNode: hit(tr, nr) });
      })()`);
      let d = {}; try { d = JSON.parse(String(raw)); } catch (e) { d = {}; }
      if (!d.ok) return { ok: false, text: d.why || String(raw).slice(0, 200) };
      /* 验收口径是"**不遮挡节点文字**"：所以判据只看 hitsText；hitsNode 仍然打出来当读数，
       * 但**不作通过条件**（工具条贴边压在节点盒上是常见形态，压住文字才是问题）。
       * 三按钮名以**现场**为准（既有实现带 emoji：💡 解释 / 💬 问问AI / ⇥ 侧栏）⇒ 用包含匹配。 */
      const hasThree = d.btns.length === 3;
      const named = d.btns.some((x) => String(x).indexOf('解释') >= 0) && d.btns.some((x) => String(x).indexOf('问问') >= 0);
      const ok = d.display !== 'none' && hasThree && named && !!d.dir && d.dir !== 'n/a' && !d.hitsText;
      return { ok: ok, text: 'display=' + d.display + ' data-dir=' + d.dir + ' 按钮=' + JSON.stringify(d.btns)
        + ' 工具条rect=' + JSON.stringify(d.tbRect) + ' 节点rect=' + JSON.stringify(d.nodeRect)
        + ' 压文字=' + d.hitsText + ' 压节点=' + d.hitsNode };
    }
  }
];
module.exports = assertions;
