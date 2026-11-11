/* renderer/mini-mode.js —— 【tmwbqqng5】小窗（画布模式）的**唯一**模式判定与存储隔离。
 * 设计：页面用 `?mini=1&project=<name>` 启动；`mini-mode.js` 在**所有其它脚本之前**被引入，
 *      于是"我是谁"只有一处定义（`window.MM_MINI`），主窗路径里不散落 `if (mini)`。
 * 存储隔离：本工程有 9 处 localStorage 读写（小地图开合、面板宽度等）。小窗把它们改成
 *      带 `mm-mini:` 前缀的独立命名空间 —— 用**替身 storage 对象**实现，业务代码一行不用改。
 *      主窗拿到的就是真正的 localStorage，行为逐字节不变。 */
(function () {
  'use strict';
  var q = new URLSearchParams(location.search || '');
  var isMini = q.get('mini') === '1';
  var project = q.get('project') || null;
  window.MM_MINI = { on: isMini, project: project, ns: isMini ? 'mm-mini:' : '' };
  if (!isMini) return;   // 主窗：接下来一行都不执行，行为与从前逐字相同

  /* ---- 存储隔离：包一层带前缀的 storage 替身（只覆盖用到的四个方法） ---- */
  function wrap(store, ns) {
    return {
      getItem: function (k) { try { return store.getItem(ns + k); } catch (e) { return null; } },
      setItem: function (k, v) { try { store.setItem(ns + k, v); } catch (e) { /* 无痕模式 */ } },
      removeItem: function (k) { try { store.removeItem(ns + k); } catch (e) { /* 忽略 */ } },
      clear: function () { /* 小窗**不许**清整库（那会连主窗的偏好一起清掉） */ },
      key: function () { return null; },
      get length() { return 0; }
    };
  }
  /* ⚠️ 顺序要紧：**先把真 storage 抓下来**，再覆盖 window.localStorage。
   * 反过来的话 getter 里的 `window.__mmRealLS` 取到的是**包装器自己** ⇒ 读到的永远是 null
   * （实测：mini 侧 isoProbe=null、main 侧 main-value —— 隔离看起来"生效"其实是全坏）。 */
  var realLS = null;
  try { realLS = window.localStorage; } catch (e) { realLS = null; }
  window.__mmRealLS = realLS;
  try {
    Object.defineProperty(window, 'localStorage', { configurable: true, get: function () { return wrap(window.__mmRealLS, 'mm-mini:'); } });
  } catch (e) { console.warn('[mini] localStorage 隔离失败', e); }
  document.documentElement.setAttribute('data-mm-mini', '1');

  /* 【tmwbxri7l】并入主画布：小窗**不自己写盘**，只把两个项目名与父节点交给主进程，
   * 写盘由 CLI `apply --ops-file` 一次事务完成（失败整份拒绝、盘上零改动）。
   * 参数：{ targetProject, parentId } —— targetProject 是**主窗当前项目**，由调用方给。 */
  /* 主进程复用同一个画布小窗时会发 `mini:switch-project`；不订阅就是"图标点了没反应"（实测缺口）。 */
  try {
    if (window.desktop && window.desktop.mini && window.desktop.mini.onSwitchProject) {
      window.desktop.mini.onSwitchProject(function (name) { if (name) window.location.search = '?mini=1&project=' + encodeURIComponent(name); });
    }
  } catch (e) { }

  window.MM_MINI.mergeInto = function (opts) {
    var api = window.desktop && window.desktop.mini;
    if (!api || typeof api.mergeInto !== 'function') return Promise.resolve({ ok: false, reason: '这一版没有 mini:merge-into 通道' });
    return api.mergeInto(Object.assign({ sourceProject: project }, opts || {}));
  };
})();
