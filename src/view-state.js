/* ============================================================
 * src/view-state.js — 「视图态」旁路文件（`.view-state.json`）的契约与纯逻辑
 * ------------------------------------------------------------
 * 为什么需要它（2026-11-05 · 老板口径）：
 *   「中键平移/缩放、折叠展开、拖动节点位置**不算编辑**（不弹未保存、不进撤销栈），
 *    但**必须被记住**、下次打开恢复；只有真改内容才算编辑。」
 *
 *   而现状是：判脏只有一处 —— `isDirty()` = `snapshot() !== lastSavedSnapshot`，
 *   `snapshot()` = `JSON.stringify(serializeTree())`，而 `serializeTree` 恰好把
 *   每个节点的 `expanded` 与 `meta.themeOffsets` / `meta.nodeOffsets` 一起序列化了
 *   ⇒ 折叠一下、拖一下就被判成"有未保存编辑"，于是：
 *     · 外部改盘被拒（`onProjectDiskChange` 见 dirty 就不覆盖人的编辑）；
 *     · 关导图页弹「保存后关闭 / 取消」；
 *     · 而那些视图结果**只有按保存才记得住**。
 *   ⇒ 把"视图态"从这个快照里拆出去，落到**项目目录内的旁路文件**：
 *     它随视图变化自动写（debounce），**不碰项目 JSON**、**不进撤销栈**、**不置脏**。
 *
 * 为什么是文件、且放在 `projects/<项目>/` 下（与 `.ui-state.json` 同一套理由）：
 *   · 主进程写、主进程读，**不新增第二条真源推导**（项目根怎么算与 CLI/数据层同一处）；
 *   · 点文件天然被 store.list / 资源扫描忽略（与 `.ui-state.json`、`.changes.jsonl` 同款）；
 *   · 崩溃/强杀也不丢（每次视图变化就落一次，而不是等"关窗那一刻"）。
 *
 * 与项目 JSON 的关系（**优先级规则，唯一一处**）：
 *   · 打开项目：旁路里有的键**覆盖**项目 JSON 的 `expanded` / `themeOffsets` / `nodeOffsets` /
 *     `meta.view`；旁路缺失或某个键缺失 ⇒ 用项目 JSON 那一份（现状兜底，老项目零影响）。
 *   · 外部改盘（旁路的 `baseVersion` ≠ 盘上版本）⇒ `expanded` / offsets **改用 JSON 重新播种**
 *     （AI 的 `expand-depth` / `node-offset` 才能生效），只保留 `view`（平移缩放——那是纯界面事实）。
 *   · 界面自己保存成功 ⇒ 把 `baseVersion` 推进到新版本（与 `selfWrittenVersion` 同一值空间）。
 *
 * 边界：这里只做**形状与数值校验**（纯函数），不碰 fs —— 读写分别由 main.js / 渲染层负责。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MMViewState = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FILE_NAME = '.view-state.json';
  const SCHEMA_VERSION = 1;

  /** 与渲染层缩放上下限一致（`renderMind` 的 `view.zoom`：0.15–4）；越界夹回，不拒整份文件 */
  const ZOOM_MIN = 0.15;
  const ZOOM_MAX = 4;

  /** 防御性上限：一份视图态不该比项目本身还大（正常 comnet 5429 节点 ≈ 90 KB） */
  const MAX_IDS = 60000;

  function statePath(pathMod, projectsDir, project) {
    return pathMod.join(projectsDir, project, FILE_NAME);
  }

  function num(v, dflt) {
    const n = Number(v);
    return Number.isFinite(n) ? n : dflt;
  }

  /** 平移缩放：三个数都必须是有限数；缩放夹到渲染层那对上下限 */
  function normalizeView(v) {
    const o = (v && typeof v === 'object') ? v : {};
    return {
      x: num(o.x, 0),
      y: num(o.y, 0),
      s: Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, num(o.s, 1)))
    };
  }

  /** `{id: {x, y}}` 形式的偏移表：只收 id 非空、x/y 都是有限数且非零的项 */
  function normalizeOffsets(map) {
    const out = {};
    if (!map || typeof map !== 'object') return out;
    let n = 0;
    for (const id of Object.keys(map)) {
      if (n >= MAX_IDS) break;
      if (!id) continue;
      const v = map[id];
      if (!v || typeof v !== 'object') continue;
      const x = num(v.x, NaN);
      const y = num(v.y, NaN);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x === 0 && y === 0) continue;          // 零偏移 = 没拖过 ⇒ 不写（与 serializeTree 同口径）
      out[id] = { x: x, y: y };
      n++;
    }
    return out;
  }

  /** `{id: bool}` 的展开表：只收布尔值（字符串 'true' 这类一律丢，不猜） */
  function normalizeExpanded(map) {
    const out = {};
    if (!map || typeof map !== 'object') return out;
    let n = 0;
    for (const id of Object.keys(map)) {
      if (n >= MAX_IDS) break;
      if (!id) continue;
      const v = map[id];
      if (typeof v !== 'boolean') continue;
      out[id] = v;
      n++;
    }
    return out;
  }

  /**
   * 构造要落盘的视图态（**字段名只有这里定义**）。
   * @param {{project?:string, view?:object, expanded?:object, themeOffsets?:object,
   *          nodeOffsets?:object, baseVersion?:string, updatedAt?:string}} opts
   */
  function buildState(opts) {
    const o = opts || {};
    return {
      schemaVersion: SCHEMA_VERSION,
      project: String(o.project || ''),
      view: normalizeView(o.view),
      expanded: normalizeExpanded(o.expanded),
      themeOffsets: normalizeOffsets(o.themeOffsets),
      nodeOffsets: normalizeOffsets(o.nodeOffsets),
      /* 写入时盘上那份项目文件的版本指纹（与写盘闸门 / `read --json` 同一值空间）。
       * 打开时拿它和盘上当前指纹比：不同 ⇒ 外部改过盘 ⇒ expanded/offsets 以 JSON 为准。 */
      baseVersion: String(o.baseVersion || ''),
      updatedAt: o.updatedAt || new Date().toISOString()
    };
  }

  function serializeState(state) {
    return JSON.stringify(buildState(state), null, 1) + '\n';
  }

  /** 解析盘上的内容；坏 JSON / 不是对象 → { ok:false, error }（不抛） */
  function parseState(text) {
    if (!text || typeof text !== 'string') return { ok: false, error: '内容为空' };
    let raw;
    try { raw = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) { return { ok: false, error: 'JSON 解析失败: ' + e.message }; }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: '不是对象' };
    return { ok: true, state: buildState(raw) };
  }

  /** 旁路是否**有实质内容**（只有 view 与空表 ⇒ 仍算有：平移缩放本来就是视图事实） */
  function hasContent(state) {
    if (!state) return false;
    const v = state.view || {};
    if (num(v.x, 0) !== 0 || num(v.y, 0) !== 0 || num(v.s, 1) !== 1) return true;
    if (state.expanded && Object.keys(state.expanded).length) return true;
    if (state.themeOffsets && Object.keys(state.themeOffsets).length) return true;
    if (state.nodeOffsets && Object.keys(state.nodeOffsets).length) return true;
    return false;
  }

  return {
    FILE_NAME, SCHEMA_VERSION, ZOOM_MIN, ZOOM_MAX, MAX_IDS,
    statePath, buildState, serializeState, parseState, hasContent,
    normalizeView, normalizeOffsets, normalizeExpanded
  };
});
