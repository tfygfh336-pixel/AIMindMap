/* ============================================================
 * src/concept-ignore.js —— 「概念目录」的**本机忽略清单**（纯逻辑，零 I/O）
 * ------------------------------------------------------------
 * 卡片 tmwcejyyc：概念目录的后半 = 逐条「建为节点 / 忽略」，**不许全自动批量建**。
 * 忽略清单只存**本机偏好**（浏览器 `localStorage` 的一串 JSON），**不写项目数据** ——
 * 换一台机器/换一个人，清单不该跟着项目走。
 *
 * 口径（唯一一处）：
 *   · 存的是**概念名字符串数组**（不是 id：概念名来自标题去章节号，跨项目同名即同一个概念）；
 *   · 比较用**大小写折叠 + 去首尾空白**（与 `src/mentions.js` 的 `key` 同一口径），存的时候保留原名；
 *   · 去重、按插入顺序稳定（不是字典序 —— 恢复忽略时按原顺序更容易对上心理模型）；
 *   · 读不懂的存档（不是数组 / 元素不是字符串）⇒ **当空清单**，不抛、不崩（本机偏好坏了不该让人用不了）。
 *
 * 为什么单独成模块：渲染层（`<script>`）与 node 单测要**共用同一份**判定，
 * 放渲染层里就 require 不到、也就没法单测（与 `sidebar-context.js` 同一条理由）。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMConceptIgnore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MAX_ITEMS = 500;          // 护栏：本机偏好不该长成数据库

  function keyOf(name) { return String(name === undefined || name === null ? '' : name).trim().toLowerCase(); }

  /** 存档字符串 ⇒ 名字数组（读不懂 ⇒ 空数组；去重按折叠键，保留首次出现的原名） */
  function parse(raw) {
    let arr;
    try { arr = JSON.parse(String(raw === undefined || raw === null || raw === '' ? '[]' : raw)); } catch (e) { return []; }
    if (!Array.isArray(arr)) return [];
    const seen = new Set();
    const out = [];
    arr.forEach((x) => {
      if (typeof x !== 'string') return;
      const name = x.trim();
      if (!name) return;
      const k = keyOf(name);
      if (seen.has(k)) return;
      seen.add(k);
      out.push(name);
    });
    return out.slice(0, MAX_ITEMS);
  }

  /** 名字数组 ⇒ 存档字符串（**两跑同字节**：没有时间戳、顺序稳定） */
  function serialize(list) {
    return JSON.stringify(parse(JSON.stringify(Array.isArray(list) ? list : [])));
  }

  function has(list, name) {
    const k = keyOf(name);
    return (Array.isArray(list) ? list : []).some((x) => keyOf(x) === k);
  }

  /** 加一条（已存在 ⇒ 原样返回，**幂等**）；返回新数组 */
  function add(list, name) {
    const cur = Array.isArray(list) ? list.slice() : [];
    if (has(cur, name)) return cur;
    const name2 = String(name === undefined || name === null ? '' : name).trim();
    if (!name2) return cur;
    return cur.concat([name2]).slice(0, MAX_ITEMS);
  }

  /** 去掉一条（不存在 ⇒ 原样返回，幂等）；返回新数组 */
  function remove(list, name) {
    const k = keyOf(name);
    return (Array.isArray(list) ? list : []).filter((x) => keyOf(x) !== k);
  }

  /** 从候选里过滤掉已忽略的（候选形状 = `{name, ...}`；名字缺失的条目**原样保留**，不误伤） */
  function filterOut(items, list) {
    const arr = Array.isArray(items) ? items : [];
    if (!Array.isArray(list) || !list.length) return arr.slice();
    return arr.filter((it) => !has(list, it && it.name));
  }

  return { MAX_ITEMS: MAX_ITEMS, keyOf: keyOf, parse: parse, serialize: serialize, has: has, add: add, remove: remove, filterOut: filterOut };
});
