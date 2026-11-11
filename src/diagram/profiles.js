/* ============================================================
 * src/diagram/profiles.js — **剖面（profile）的纯逻辑那一半**（MS4 的数据侧）
 * ------------------------------------------------------------
 * 它只回答四个问题（不碰 renderer、不碰 DOM、零 I/O、零时钟、零随机）：
 *   ① 某个剖面**开哪些能力**（✓）/ 支持但默认关（○）/ 根本不出现（✗）；
 *   ② 某个控件（带 `cap` 声明）在这个剖面里**出不出**（`controlsFor`）；
 *   ③ 同一条能力在这个剖面里的**取值收窄**（§4.2；本批落地的是六种形状 ⇒ `shapesFor` / `narrowShape`）；
 *   ④ 这份表**自己有没有毛病**（`profileIssues`：complex 零 ✗ / 【必备】全 ✓ / ✓∩✗ = ∅）。
 *
 * ⚠️ 这份矩阵**不是**本文件自创：它是 `docs/DIAGRAM-MODES.md` §3.2 那张表的**逐格抄本**
 *   （一次性从文档生成）。抄本的**权威仍然是文档**：`tests/diagram-profiles.test.js` 每次跑
 *   都会重新解析文档 §3.2 与本表**逐格对拍**（少一行 / 多一行 / 拼错 / 格子翻面 ⇒ 红）。
 *   它防的就是"代码里的剖面与设计稿里的剖面慢慢不是同一件事"。
 *
 * 记号：`✓` 支持且默认开 · `○` 支持但默认关（开启条件在文档 §3.5）· `✗` 不出现（理由在 §3.3）。
 * 每条能力的字符串 = 按 `PROFILES` 顺序的 5 个记号（`complex` 在最前）。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMDiagramProfiles = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** 五个剖面（顺序即矩阵列序；改序 = 改所有格子的含义，别改） */
  const PROFILES = Object.freeze(['complex', 'mindmap', 'path', 'logic', 'module']);
  /* 【T-072】**展示字段**：某个剖面出不出现在**选择器**里（`primary` = 进；`hidden` = 撤入口、能力全保留）。
   * 为什么放数据侧而不是在 renderer 里写白名单数组：剖面轴**只许按数据判** —— `renderer/` 里出现剖面名字面量
   * 会被既有判据判红（"剖面名字面量 === 0"）。放这里，`renderer/app.js` 只写 `selectorOf(p) === 'primary'`，
   * 一个剖面名都不认识 ✓
   * **未登记/未知 id 一律 `hidden`**（不抛错：旧档归一可能读到历史值，抛错会把人卡在启动异常上）。
   * 将来新增剖面**必须显式登记**，否则默认不可见 ⇒ 判据⑤会红并提示"请决定它是否进选择器"。
   * ⚠️ 与能力矩阵无关：`expandProfile` / `controlsFor` / `supports` / `markOf` 一字不动，本表只影响"入口"。 */
  const SELECTOR = Object.freeze({ complex: 'primary', mindmap: 'primary' });
  /** 该剖面是否进选择器：**只认 `primary`**；未登记、未知、非字符串一律 `hidden`（不猜、不抛） */
  function selectorOf(profile) {
    const k = (typeof profile === 'string') ? profile : String(profile === undefined || profile === null ? '' : profile);
    return SELECTOR[k] === 'primary' ? 'primary' : 'hidden';
  }
  /** 三种记号（封闭集合：出现第四种记号 ⇒ `profileIssues` 判红） */
  const MARKS = Object.freeze(['\u2713', '\u25cb', '\u2717']);
  const ENABLED = MARKS[0];
  const OPTIONAL = MARKS[1];
  const REJECTED = MARKS[2];

  /** 【必备】四条（`C-F1-05` / `C-F4-04` / `C-F5-04` / `C-I-04`）：它们在**任何**剖面都必须 ✓ */
  const REQUIRED = Object.freeze(['C-F1-05', 'C-F4-04', 'C-F5-04', 'C-I-04']);

  /* ==================================================================
   * §4.2 取值收窄（本文件的第二件事，与"开哪些能力"是**两条轴**）
   * ==================================================================
   * 设计原文（`docs/DIAGRAM-MODES.md` §4.2）：`logic` 只给 `rect` / `round` / `diamond`
   * （环节 / 起止 / 判断），其余三型不给。
   *
   * ⚠️ 三条口径（改之前先读，否则会把"收窄"做成"关能力"或"静默接受"）：
   *   ① **收窄 ≠ 关能力**：`C-F1-01` 在 `logic` 列是 ✓（六种形状的**几何能力**在），
   *      收窄的是**可用取值**。所以这里不许把 `logic` 的形状能力判 ✗（那是改矩阵，属设计批）。
   *   ② **降级必须逐条点名**：降级的形状会在图上**换一种画法** ⇒ 报告里必须有
   *      `{id, from, to}` 原值，否则"悄悄换了个形状"就是本工程四次同型事故的第 N 次。
   *   ③ **收窄表按剖面给全**（不是只给 `logic` 一格）：`complex` / `module` 六型全给
   *      （§4.2 只收窄 `logic`；`module` 没有收窄的设计依据 ⇒ 不收，**不许替用户发明规则**）；
   *      `mindmap` / `path` 是**空集** —— 这两档把 `C-F1-01` 判 ✗（§3.2），
   *      形状这条能力在它们那里**不出现**，那不是"收窄"，所以内核遇到它们要**拒绝**（见 `narrowShape`）。
   * ------------------------------------------------------------------ */

  /** 七种形状的**全集**（顺序 = `schema.SHAPES` 的次序；判据会逐字对拍） */
  const ALL_SHAPES = Object.freeze(['rect', 'round', 'diamond', 'pill', 'cylinder', 'row', 'circle']);

  /** 剖面 → **允许的画法形状**（§4.2） */
  const SHAPES_BY_PROFILE = Object.freeze({
    complex: ALL_SHAPES,
    logic: Object.freeze(['rect', 'round', 'diamond']),
    module: ALL_SHAPES,
    mindmap: Object.freeze([]),
    path: Object.freeze([])
  });

  /** 降级映射：不在允许集里的型 ⇒ 降到**语义最近且该剖面允许**的那一型。
   *  每条都能说清为什么（不是随手挑一个）：
   *   · `cylinder`（汇总 / 数据源）⇒ `round`：`logic` 里它扮演的是"起止"，
   *     而 §4.2 把 `round` 定为"起止"；柱体在逻辑链路里没有承载（没有"存储"这个语义）。
   *   · `row`（条目行卡）⇒ `rect`：`logic` 的 `rect` 是"环节"；条目层在 `logic` 列是 ✗
   *     （`C-I-01`…`C-I-03`），所以行卡本来就该退回普通环节框。
   *   · `pill`（带标签）⇒ `round`：标签在 `logic` 列是 ✗（`C-I-02`），`pill` 的圆角在 `round` 上还在。
   *   · `circle`（圆）⇒ `round`：`logic` 不收窄圆；语义最近的是起止那档圆角框（形状不会变陌生）。 */
  const SHAPE_FALLBACK = Object.freeze({ cylinder: 'round', row: 'rect', pill: 'round', circle: 'round' });

  const SHAPE_POLICIES = Object.freeze(['report', 'degrade', 'reject']);

  /** 矩阵（逐格抄自 `docs/DIAGRAM-MODES.md` §3.2；顺序 = 文档 §2 的行序） */
  const MATRIX_ROWS = Object.freeze([
  ['C-F1-01', '✓✗✗✓✓'],
  ['C-F1-02', '✓✗✓✓✓'],
  ['C-F1-03', '✓✓✓✓✓'],
  ['C-F1-04', '✓✗✗✗✓'],
  ['C-F1-05', '✓✓✓✓✓'],
  ['C-F2-01', '✓✗✗○✓'],
  ['C-F2-02', '✓✗✗○✓'],
  ['C-F2-03', '✓✗✗○✓'],
  ['C-F2-04', '✓✗✗✗✓'],
  ['C-F2-05', '✓✗✗✗✓'],
  ['C-F2-06', '✓✗✗✗✓'],
  ['C-F3-01', '✓✗✗✓✓'],
  ['C-F3-02', '✓✗✗✓✓'],
  ['C-F3-03', '✓✗✗✓✓'],
  ['C-F3-04', '✓✗✗○○'],
  ['C-F3-05', '✓✗✗○○'],
  ['C-F3-06', '✓✗✗✓✓'],
  ['C-F3-07', '✓✗✗✓✓'],
  ['C-F3-08', '✓✗✗✓✓'],
  ['C-F3-09', '✓✗✗✓✓'],
  ['C-F3-10', '✓✗✗✓✗'],
  ['C-F3-11', '✓✗✗✓○'],
  ['C-F3-12', '✓✗✗✓✓'],
  ['C-F3-13', '✓✗✗✓✓'],
  ['C-F3-14', '✓✗✗✓✓'],
  ['C-F3-15', '✓✗✗✓✓'],
  ['C-F3-16', '✓✗✗✓✓'],
  ['C-F3-17', '✓✗✗○○'],
  ['C-F3-18', '✓✗✗✓✓'],
  ['C-F3-19', '✓✗✗✓✓'],
  ['C-F4-01', '✓✗✗✓✓'],
  ['C-F4-02', '✓✓✓✓✓'],
  ['C-F4-03', '✓✓✓✓✓'],
  ['C-F4-04', '✓✓✓✓✓'],
  ['C-F4-05', '✓✗✗○✓'],
  ['C-F4-06', '✓✗✗○✓'],
  ['C-F4-07', '✓✗✗○✓'],
  ['C-F4-08', '✓✓✓✗✗'],
  ['C-F4-09', '○✗✗✗✗'],
  ['C-F4-10', '✓✓✓✗✗'],
  ['C-F5-01', '✓✗✓✓✓'],
  ['C-F5-02', '✓✗✓✓✓'],
  ['C-F5-03', '✓✓✓✓✓'],
  ['C-F5-04', '✓✓✓✓✓'],
  ['C-F6-01', '✓✗✗○✓'],
  ['C-F6-02', '✓✓✓✓✓'],
  ['C-F6-03', '✓✓✓✓✓'],
  ['C-F6-04', '✓✓✓✓✓'],
  ['C-F7-01', '✓✓✓✓✓'],
  ['C-F7-02', '✓✗○✓✓'],
  ['C-F7-03', '✓✗✗✓✓'],
  ['C-F7-04', '✓○✓✓✓'],
  ['C-F7-05', '✓✓✓✗✗'],
  ['C-F8-01', '✓✓✓✓✓'],
  ['C-F8-02', '✓○○✓✓'],
  ['C-F8-03', '○✗✗○✓'],
  ['C-F8-04', '✓✓○✓✓'],
  ['C-F9-01', '✓✓✓✓✓'],
  ['C-F9-02', '✓✓✓✓✓'],
  ['C-F9-03', '○○○○○'],
  ['C-I-01', '✓✗✓✗✗'],
  ['C-I-02', '✓✗○✗✗'],
  ['C-I-03', '✓✗✓✗✗'],
  ['C-I-04', '✓✓✓✓✓'],
  ['C-A-01', '✓✗✗✓○'],
  ['C-A-02', '✓✗✗✓✓'],
  ['C-A-03', '✓✗✗✓✓'],
  ['C-A-04', '✓✗✗✓✓'],
  ['C-A-05', '✓✗✗✓✓'],
  ['C-A-06', '✓✗✗✓✓'],
  ['C-A-07', '○○✗○○'],
  ['C-G-01', '✓✓✓✓✓'],
  ['C-G-02', '✓○○○○'],
  ['C-G-03', '✓○○○○'],
  ['C-G-04', '✓○○○○'],
  ['C-G-05', '✓✓✓✓✓']
  ]);

  const ROW_BY_ID = new Map(MATRIX_ROWS.map((r) => [r[0], r[1]]));

  /** 稳定规则码（错误按码判，不按文案判） */
  const PROFILE_ERRORS = Object.freeze(['E_PROFILE_UNKNOWN', 'E_PROFILE_CAP', 'E_PROFILE_DATA']);

  class ProfileError extends Error {
    constructor(code, message, detail) {
      super(message);
      this.name = 'ProfileError';
      this.code = code;
      this.detail = detail || {};
    }
  }

  function isStr(v) { return typeof v === 'string' && v.length > 0; }

  /** 剖面标识符校验（未知剖面**报错**，不静默当成 complex） */
  function assertProfile(profile) {
    if (PROFILES.indexOf(profile) >= 0) return profile;
    throw new ProfileError('E_PROFILE_UNKNOWN',
      '未知剖面 ' + JSON.stringify(profile) + '：合法取值是 ' + PROFILES.join(' / ')
      + ' —— 未知剖面**不静默当成 complex**（那会让"写错了"看起来像"全开"）',
      { object: { profile: profile }, allowed: PROFILES.slice() });
  }

  /** 某条能力在某剖面里的记号（未知能力 ⇒ undefined；判据会把它当"设计外"） */
  function markOf(profile, capId) {
    assertProfile(profile);
    const row = ROW_BY_ID.get(capId);
    if (row === undefined) return undefined;
    return row[PROFILES.indexOf(profile)];
  }

  /**
   * **剖面 → 能力集合**（本批的核心纯函数）。
   *
   * @param {string} profile `complex|mindmap|path|logic|module`
   * @returns {{profile:string, all:string[], enabled:string[], optional:string[], rejected:string[]}}
   *   `all` = 设计稿里的全部能力（顺序 = 文档 §2 行序）；其余三组按同一顺序过滤
   */
  function expandProfile(profile) {
    assertProfile(profile);
    const idx = PROFILES.indexOf(profile);
    const all = [];
    const enabled = [];
    const optional = [];
    const rejected = [];
    MATRIX_ROWS.forEach((row) => {
      const id = row[0];
      const mark = row[1][idx];
      all.push(id);
      if (mark === ENABLED) enabled.push(id);
      else if (mark === OPTIONAL) optional.push(id);
      else rejected.push(id);
    });
    return { profile: profile, all: all, enabled: enabled, optional: optional, rejected: rejected };
  }

  /** 某剖面是否**能出现**这条能力（✓ 或 ○）；✗ / 未知能力 ⇒ false */
  function supports(profile, capId) {
    const m = markOf(profile, capId);
    return m === ENABLED || m === OPTIONAL;
  }

  /**
   * 某剖面**允许的画法形状**（§4.2 的取值收窄；顺序 = `ALL_SHAPES` 的相对序）。
   * @param {string} profile
   * @returns {string[]}  `mindmap` / `path` ⇒ `[]`（这两档根本没有形状这条能力）
   */
  function shapesFor(profile) {
    assertProfile(profile);
    return SHAPES_BY_PROFILE[profile].slice();
  }

  /**
   * **单个形状**按剖面收窄（纯函数；判据直接喂一个越界的型就能验，不必起渲染）。
   *
   * @param {string} profile
   * @param {string|undefined} type 数据里的 `nodes[].type`（缺省 = `rect`，与渲染侧的缺省一致）
   * @returns {{from:string, to:(string|null), allowed:string[], narrowed:boolean,
   *            rejected:boolean, policy?:string, why?:string}}
   *   `rejected:true` ⇒ 这个剖面**不该有形状**（`C-F1-01` 判 ✗）⇒ 内核要**响亮拒绝**，不是降级。
   */
  function narrowShape(profile, type) {
    assertProfile(profile);
    const allowed = SHAPES_BY_PROFILE[profile];
    const from = type === undefined ? 'rect' : type;
    if (ALL_SHAPES.indexOf(from) < 0) {
      // 非法型由 `schema.SHAPES` 那一层判（这里不重复判，也不猜）；原样交回去
      return { from: from, to: from, allowed: allowed.slice(), narrowed: false, rejected: false };
    }
    if (!allowed.length) {
      return {
        from: from, to: null, allowed: [], narrowed: false, rejected: true,
        why: '剖面 ' + profile + ' 把 `C-F1-01`（六形状几何）判 ✗ ⇒ 形状这条能力在它那里**不出现**：'
          + '这不是"取值收窄"，所以不降级 —— 要么换剖面，要么把这份数据交给树渲染器'
      };
    }
    if (allowed.indexOf(from) >= 0) {
      return { from: from, to: from, allowed: allowed.slice(), narrowed: false, rejected: false };
    }
    const to = SHAPE_FALLBACK[from];
    const target = (to && allowed.indexOf(to) >= 0) ? to : allowed[0];
    return {
      from: from, to: target, allowed: allowed.slice(), narrowed: true, rejected: false,
      why: '剖面 ' + profile + ' 的允许形状是 ' + allowed.join(' / ') + '（设计 §4.2），'
        + '`' + from + '` 不在其中 ⇒ 降到 `' + target + '`（语义最近且允许的那一型）'
    };
  }

  /**
   * **控件面契约**（`docs/DIAGRAM-MODES.md` §4.3 第 1/2 条）：
   *   · 每个控件**必须**声明 `cap`（它是哪条能力）—— 没声明 ⇒ 报错（没有归属的控件一定会漏）；
   *   · 控件集合由剖面**生成**（filter 一次），不许在 N 处写 `if (mode === …)`。
   *
   * ⚠️ 本函数只给**纯逻辑结果**（哪些控件该出现）。"切到某个剖面后 `[data-cap]` 集合
   *    **双向相等**"这条判据只能在 renderer 里验（那里的 DOM 才存在）——
   *    那是另一个批的活，本批把断言写成 **renderer 侧 TODO**（见 `.review/20261061/读数.md`）。
   *
   * @param {string} profile
   * @param {Array<{id:string, cap:string}>} controls
   * @returns {{profile:string, shown:Array, hidden:Array}} 按**输入顺序**给（顺序也是确定性的）
   */
  function controlsFor(profile, controls) {
    assertProfile(profile);
    const list = Array.isArray(controls) ? controls : [];
    const shown = [];
    const hidden = [];
    list.forEach((c, i) => {
      const at = 'controls[' + i + ']';
      if (!c || typeof c !== 'object') {
        throw new ProfileError('E_PROFILE_CAP', at + ' 必须是对象 {id, cap}', { object: { index: i } });
      }
      if (!isStr(c.id)) {
        throw new ProfileError('E_PROFILE_CAP', at + '.id 必须是非空字符串', { object: { index: i } });
      }
      if (!isStr(c.cap)) {
        throw new ProfileError('E_PROFILE_CAP',
          at + '（' + c.id + '）没有声明 `cap`：控件必须说清自己属于哪条能力，否则它不受剖面管、一定会漏',
          { object: { control: c.id }, fixes: ['补 cap: "C-…"'] });
      }
      if (ROW_BY_ID.get(c.cap) === undefined) {
        throw new ProfileError('E_PROFILE_CAP',
          at + '（' + c.id + '）声明的 cap = ' + JSON.stringify(c.cap) + ' 不在能力目录里 —— '
          + '这会让"剖面管不到它"看起来像"这条能力不需要"',
          { object: { control: c.id, cap: c.cap }, cap: c.cap, known: MATRIX_ROWS.length });
      }
      (supports(profile, c.cap) ? shown : hidden).push({ id: c.id, cap: c.cap });
    });
    return { profile: profile, shown: shown, hidden: hidden };
  }

  /**
   * 这份表**自己**的三条不变量（与文档 §3.4 的不变量①②一一对应；③的理由/条件在文档里）：
   *   ① `complex` 列零 ✗（= D1「支持全部功能」的可判形式）；
   *   ② 【必备】四条在**每个**剖面都是 ✓；
   *   ③ 每个窄剖面的 `rejected` 非空（"窄"这件事必须能在数据上看得见），
   *      且 ✓∩✗ = ∅（同一格不能既开又关 —— 这一条由"一格只有一个记号"天然成立，仍显式判一遍）。
   * @returns {{ok:boolean, problems:string[], counts:object}}
   */
  function profileIssues() {
    const problems = [];
    const counts = {};
    // 形状：每条能力的字符串长度必须 = 剖面数，且每个记号都合法
    MATRIX_ROWS.forEach((row) => {
      if (typeof row[1] !== 'string' || row[1].length !== PROFILES.length) {
        problems.push('E_PROFILE_DATA: ' + row[0] + ' 的记号串长度 ≠ ' + PROFILES.length);
        return;
      }
      for (let i = 0; i < row[1].length; i++) {
        if (MARKS.indexOf(row[1][i]) < 0) {
          problems.push('E_PROFILE_DATA: ' + row[0] + ' 在第 ' + i + ' 列出现了非法记号 ' + JSON.stringify(row[1][i]));
        }
      }
    });
    // ① complex 零 ✗
    const cx = expandProfile('complex');
    counts.complex = { enabled: cx.enabled.length, optional: cx.optional.length, rejected: cx.rejected.length };
    if (cx.rejected.length) {
      problems.push('E_PROFILE_DATA: complex 列出现了 ' + cx.rejected.length + ' 个 ✗（'
        + cx.rejected.join('/') + '）—— 全开剖面不许关任何能力');
    }
    // ② 【必备】全 ✓
    REQUIRED.forEach((cap) => {
      PROFILES.forEach((p) => {
        if (markOf(p, cap) !== ENABLED) {
          problems.push('E_PROFILE_DATA: 【必备】能力 ' + cap + ' 在剖面 ' + p + ' 里不是 ✓');
        }
      });
    });
    // ③ 窄剖面拒绝集非空 + 交集为空
    PROFILES.forEach((p) => {
      const e = expandProfile(p);
      counts[p] = { enabled: e.enabled.length, optional: e.optional.length, rejected: e.rejected.length };
      if (p !== 'complex' && e.rejected.length === 0) {
        problems.push('E_PROFILE_DATA: 窄剖面 ' + p + ' 的拒绝集为空 —— "窄"这件事在数据上看不见');
      }
      const overlap = e.enabled.filter((id) => e.rejected.indexOf(id) >= 0);
      if (overlap.length) problems.push('E_PROFILE_DATA: 剖面 ' + p + ' 同时"展开"与"拒绝"了 ' + overlap.join('/'));
    });
    return { ok: problems.length === 0, problems: problems, counts: counts };
  }

  /** 全部能力编号（顺序 = 文档 §2 行序） */
  function allCapabilities() { return MATRIX_ROWS.map((r) => r[0]); }

  /** 能力条数（设计稿的"条数不写在正文"⇒ 以本表为准；文档侧由测试对拍） */
  function capabilityCount() { return MATRIX_ROWS.length; }

  return {
    PROFILES: PROFILES,
    MARKS: MARKS,
    ENABLED: ENABLED,
    OPTIONAL: OPTIONAL,
    REJECTED: REJECTED,
    REQUIRED: REQUIRED,
    MATRIX_ROWS: MATRIX_ROWS,
    PROFILE_ERRORS: PROFILE_ERRORS,
    ProfileError: ProfileError,
    markOf: markOf,
    supports: supports,
    expandProfile: expandProfile,
    controlsFor: controlsFor,
    profileIssues: profileIssues,
    allCapabilities: allCapabilities,
    capabilityCount: capabilityCount,
    // ---- 【T-072】选择器可见性（**展示字段**，与能力矩阵无关）----
    SELECTOR: SELECTOR,
    selectorOf: selectorOf,
    // ---- §4.2 取值收窄（形状）----
    ALL_SHAPES: ALL_SHAPES,
    SHAPES_BY_PROFILE: SHAPES_BY_PROFILE,
    SHAPE_FALLBACK: SHAPE_FALLBACK,
    SHAPE_POLICIES: SHAPE_POLICIES,
    shapesFor: shapesFor,
    narrowShape: narrowShape
  };
});
