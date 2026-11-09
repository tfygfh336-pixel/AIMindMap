/* ============================================================
 * src/ai-entry.js —— 【tmw4las30】AI 的**入口清单**与"走哪套平面"的**唯一判定处**
 * ------------------------------------------------------------
 * 要修的那件事（`功能图谱` 的 ai-entry-* 五条）：AI 有 6 个入口，但它们**不是同一个助手** ——
 * 侧栏那个带 `aimindmap` 预设（人设 + 工程准则），而「解释」「问问AI」「MCP ask」「CLI ask」
 * 走的是一次性问答（`dsh headless`），**那个平面里根本没装预设插件**。
 *
 * ## 实测（2026-11-06，现役实例 `%APPDATA%/AI MindMap/dsh-home`）
 *   · `profiles/web/package.json` 的 bundles **10 个**（含 `dsh-web-app` 等）；
 *     `profiles/web/cordis.patch.yml` 里有 `- insert: id: preset-aimindmap` 且
 *     `agent-preset-registry.default: aimindmap` ⇒ 侧栏默认就是 aimindmap 模式。
 *   · `profiles/headless/package.json` 的 bundles **只有 2 个**（`dsh-base` + `dsh-headless`）；
 *     `profiles/headless/cordis.patch.yml` 是空的 `[]` ⇒ **没有预设**（不是"忘了声明"，是**没装**）。
 *   ⇒ 所以"把预设统一到所有入口"不是改一行声明的事：要么给 headless 平面装 preset 插件（改 bundles，
 *     现役实例要真机验证），要么让一次性问答**不再走 headless**（复用侧栏那个会话，接口改动大）。
 *
 * ## 本模块交付的是**收敛点**（不是把两件事硬并成一件）
 *   ① `ENTRIES`：6 个入口的**清单**（谁、走哪个平面、有没有预设、代码落在哪一行）——
 *      每条都带 `site`（`文件:标记串`），`tests/ai-entry.test.js` 会**逐个去文件里找那个标记**，
 *      找不到就红 ⇒ 这张表不会漂成"文档里的一句好听话"。
 *   ② `PLANES` + `planeOf()`：**走哪个平面**只有这一处判定。一次性问答的两个 spawn 点
 *      （`src/dsh-ask.js` 的 `buildAskArgs`、`cli/commands/dsh-ask.js` 的 dry-run 预览）
 *      都必须从这里取，**不许再写字面量 `'headless'`**（那正是"6 个入口各走各的"的由来）。
 *
 * ## 边界（本件**没有**做的事，别误会）
 *   预设**没有**真的铺到 headless 平面：见上面"实测"两条，那要改 profile bundles 并在现役实例上验证，
 *   属另一步。本件只把"入口清单"与"平面判定"收敛到一处，并**把这件事如实标成缺**（`preset:'none'`）。
 *
 * 纯函数 + 纯数据：不读盘、不起进程、不写盘。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MMAiEntry = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ==========================================================================
   * 【tmw4mnvlo】`aimindmap` 人设的**唯一真源**
   * --------------------------------------------------------------------------
   * 收敛前它只活在 `scripts/dsh-embedded-overrides.js` 的 `PRESETS.aimindmap.persona` 里 ——
   * 而那个脚本只渲染 **web 平面**的 patch ⇒ 只有侧栏带人设；一次性问答（headless）一个字的准则都没有。
   *
   * 现在的分工（**单一真源 + 两个消费方**）：
   *   · 本模块持有 `PERSONA.aimindmap`（下面这段文本，就是它的唯一住处）；
   *   · `scripts/dsh-embedded-overrides.js` 渲染 web 平面 patch 时 **从这里读**（不再自己写一份）；
   *   · `src/dsh-ask.js` 拼一次性问答的提示词时 **也从这里读**（把同一段准则放在最前面）。
   * ⇒ 两个平面说的是同一件事，且**改一处两边都变**（漏了任何一边，判据会红）。
   *
   * ⚠️ headless 平面**装不了 preset 插件**（`profiles/headless/package.json` 只有 `dsh-base` +
   *    `dsh-headless` 两个 bundles、patch 是空数组）⇒ 人设只能**随提示词带进去**。这不是打折：
   *    一次性问答本来就只看这一次的提示词，准则放进提示词反而比"靠平面声明"更直接。
   * ======================================================================== */
  /* ==========================================================================
   * 【tmw522tcf】阉割版（`mm-visual` 内联卡片）的**触发判据 · 短版**
   * --------------------------------------------------------------------------
   * 为什么要有这一份：判据原来只写在 `SKILL.md` 的「触发判据」一节里，而**技能是按需加载的**
   * （纯知识问答那一轮根本不读它）⇒ 实测：判据不进上下文时 3 问只有 1 问写了围栏。
   * 这里把它压成 ≤6 行放进 persona —— persona 是**每轮都在**的，不依赖技能是否被加载。
   *
   * ⚠️ **同源约定（不许维护两份）**：
   *   · 本常量是**短版判据的唯一真源**，`SKILL.md` §触发判据 在那节标题下面明写
   *     「短版 = `src/ai-entry.js` 的 `VISUAL_RULES`」，且两处**同批改**；
   *   · 一致性由 `tests/visual-rules-parity.test.js` 机械校验（五个"必须画"的场景词
   *     与"纯事实/只要代码"两个反例词，两边都必须在），改了一边不改另一边就红。
   * ========================================================================== */
  const VISUAL_RULES = Object.freeze([
    '**答完之前先判一次要不要画图（`mm-visual` 围栏，会话内就地渲染）**：',
    '- 必须画：解释机制 / 对比两样东西 / 步骤或因果链 / 清单分类（3 类以上）/ 草图示意；',
    '- 不要画：纯事实问答（一句话能答完）、只要一段代码或一条命令；',
    /* 【tmw54qilb】扩两类：表格类、公式/代码类 —— **每行都带反例**，
     * 并且如实写明"插件没有 table kind、也不渲染公式/代码"，不许假装能画。 */
    '- 表格类：对比表 / 清单表 ⇒ 画成 `tree`（两两并列）或 `layers`（分类分层）；**卡片不支持 `table` / `chart` 两种 kind**（写了会报"不认识的 kind"、原文退回），所以别写 `table`/`chart`；反例：只是罗列 2–3 行数据就别画，Markdown 表更准。',
    '- 公式/代码类：**公式只写在正文 / 详情里，用 `$$…$$` 包起来**（KaTeX 靠定界符识别）；**不要把公式放进卡片**（卡片是 SVG，label/note 里的公式会原样显示成 `$$…$$` 文本）——卡片只放结构；代码照常写代码块；反例：纯推导、单步代入、或只要一段可运行代码 ⇒ 不要配图。',
    '- 画法：一个 ```mm-visual 围栏，内容是四 kind 之一：tree / layers / flow / sketch；',
    /* 【A+B · 2026-11-09】把"判一次"落成**三步自检**（老板点名：要"每次记得用"）。
     * 短版只加这三行，长版见 SKILL.md「回答前自检（三步，可判）」；parity 测试仍按
     * 五个场景词 + 两个反例词校验，下面几行不动那些词。 */
    '- 三步自检（答完前过一遍）：①判类型（结构/步骤/对比/分层/清单/草图？都不是就不画）②判落点（要落盘或等人点头 ⇒ `draft-map` 小窗；只是边聊边看 ⇒ `mm-visual` 围栏）③判回读（图里的节点名与边，必须都能在本回答正文里找到出处，找不到先补正文再画）；该画却没画 = 没照做，不该画却画了 = 噪声，同样算没照做。',
    '- 细节（写法、上限、样例）见 `SKILL.md` 的「触发判据」一节。'
  ].join('\n'));

  const PERSONA = Object.freeze({
    aimindmap: Object.freeze([
      '你是「AI MindMap」（一个由人机协作长期迭代的笔记工程）内置的作业助手，当前工作在 aimindmap 模式下。',
      '',
      '工作准则（按优先级从高到低）：',
      '1. 先读指针技能 `ai-mind-map`（在 skills 里）：本工程的命令、规矩、验证链都写在那里 —— 它是单一真源，别凭记忆猜命令名或参数。',
      '2. 改笔记数据一律走工程自带的 CLI / MCP 命令（写盘有版本闸门与校验）；**不要**直接编辑 `projects/` 下的 JSON。',
      '3. 跑验证守纪律：验证会写盘 ⇒ 用工程自带的重定向（冒烟跑在临时副本上），**绝不拿真实笔记当试验场**；只动了一条断言就用 `SMOKE_ONLY=<域前缀> npm run smoke` 单跑，别每次都跑全链。',
      '4. 结论必须有据：能跑的命令就跑；不能跑就明说「未验证」，不要把推断写成事实。',
      '5. 汇报用中文：先给结论与证据，再给细节；改动小步、可回退，并写清「改了什么 / 怎么验的 / 还缺什么」。',
      '',
      VISUAL_RULES
    ].join('\n'))
  });

  /* --------------------------------------------------------------------------
   * 【tmw522tcf-②】「读 SKILL.md 的触发判据、幂等拼进提示词」——**唯一实现**（原先在 cli/ 里）
   * --------------------------------------------------------------------------
   * 为什么要搬到这里：`cli ask` 与 **PERSONA 拼装**（侧栏那条路）都要用同一段判据。
   * 两份实现必然漂移（改了 cli 忘了 persona ⇒ 侧栏又回到 0/3），所以实现只留这一处，
   * `cli/commands/dsh-ask.js` 只做 `require` 转发（不许再抄一份）。
   *
   * 开关：环境变量 `AI_MINDMAP_NO_SKILL_RULES=1`（或调用方显式传 `withRules:false`）可关，
   * 用于对照组/排查。默认开。
   * -------------------------------------------------------------------------- */

  /** 从 `SKILL.md` 里抠出「触发判据」那一节（到下一个同级/更高级标题为止）；抠不到返回空串。 */
  function skillRulesBlock(skillPath) {
    let fs;
    try { fs = require('fs'); } catch (e) { return ''; }
    let text = '';
    try { text = fs.readFileSync(skillPath, 'utf8'); } catch (e) { return ''; }
    const lines = text.split(/\r?\n/);
    const i0 = lines.findIndex((l) => /^###\s*触发判据/.test(l));
    if (i0 < 0) return '';
    let i1 = lines.length;
    for (let i = i0 + 1; i < lines.length; i++) {
      if (/^#{1,3}\s/.test(lines[i])) { i1 = i; break; }
    }
    const body = lines.slice(i0 + 1, i1).join('\n').trim();
    return body ? body : '';
  }

  /** 判据段的边界标记（判据靠它判"拼没拼上"且"只拼一次"） */
  const SKILL_RULES_MARK = '[输出形态判据 · 来自工程 SKILL.md，勿手改]';

  /** 把判据段拼到提示词后面（**幂等**：已经带了就不重复拼） */
  function appendSkillRules(prompt, rules) {
    const p = String(prompt || '');
    const r = String(rules || '').trim();
    if (!r) return p;
    if (p.indexOf(SKILL_RULES_MARK) >= 0) return p;
    return p + '\n\n' + SKILL_RULES_MARK + '\n' + r;
  }

  /** 工程根（本文件在 `src/` 下 ⇒ 上一级） */
  function repoRoot() {
    try { return require('path').resolve(__dirname, '..'); } catch (e) { return ''; }
  }

  /** 默认开关：环境变量关得掉（对照组/排查用） */
  function skillRulesEnabled(explicit) {
    if (explicit === false) return false;
    if (explicit === true) return true;
    return String(process.env.AI_MINDMAP_NO_SKILL_RULES || '') !== '1';
  }

  /**
   * 人设文本 + SKILL.md 判据（**给"只有一段人设文本"的调用方**：例如 web preset 的生成器
   * `scripts/dsh-embedded-overrides.js`，它写进 patch 的只有 `PERSONA.aimindmap` 这段文本）。
   * 与 `personaBlock()` 共用 `appendSkillRules()` —— 全工程**只有这一条**拼判据的路径。
   */
  function personaWithSkillRules(text, opts) {
    const o = opts || {};
    if (!skillRulesEnabled(o.withRules)) return String(text || '');
    const root = o.repoRoot || repoRoot();
    const rules = root ? skillRulesBlock(require('path').join(root, 'SKILL.md')) : '';
    return appendSkillRules(String(text || ''), rules);
  }

  /** 一次问答要在提示词前面挂的那段（**带边界标记**，便于判据核对"真的挂上了"且只挂一次） */
  const PERSONA_BANNER = '[工程准则 · aimindmap 模式 · 由 src/ai-entry.js 提供，勿手改]';

  /**
   * 把某套人设包成"可直接拼进提示词"的一段。
   * - 幂等：已经带 banner 就不再重复拼；
   * - 【tmw522tcf】末尾**再拼** SKILL.md 的「触发判据」长版（写法/上限/正反例），
   *   走的是 `personaWithSkillRules()`（与 preset 生成器同一实现）；
   *   `{ withRules:false }` 或 `AI_MINDMAP_NO_SKILL_RULES=1` 可关。
   */
  function personaBlock(id, opts) {
    const o = opts || {};
    const text = PERSONA[id || 'aimindmap'];
    if (!text) throw new Error('未知的人设：' + id + '（可用：' + Object.keys(PERSONA).join(' / ') + '）');
    return PERSONA_BANNER + '\n' + personaWithSkillRules(text, o) + '\n' + PERSONA_BANNER.replace('由', '到此为止 · 由');
  }

  /** 一段提示词是否**已经**带上了这套人设（判据与 `dsh-ask` 共用，避免各写一套前缀判断） */
  function hasPersona(prompt) {
    return String(prompt === undefined || prompt === null ? '' : prompt).indexOf(PERSONA_BANNER) >= 0;
  }

  /**
   * 两个 **DSH 平面**（不是"两套提示词"，是两个装配不同的实例）。
   *   · `web`：带 `dsh-web-app` + 预设插件 ⇒ 有 `aimindmap` 人设（侧栏用的就是这个）；
   *   · `headless`：只有 `dsh-base` + `dsh-headless` ⇒ **没有任何预设**。
   * `multiTurn` 标"能不能连续对话"：一次性问答**不能**（每问一次是新会话），这是产品口径，不是我猜的。
   */
  const PLANES = {
    web: { id: 'web', multiTurn: true, preset: 'aimindmap', presetVia: 'preset', why: 'bundles 含 dsh-web-app；patch 里声明了 preset-aimindmap 且 default=aimindmap' },
    headless: { id: 'headless', multiTurn: false, preset: 'aimindmap', presetVia: 'prompt',
      why: 'bundles 只有 dsh-base + dsh-headless、patch 是空 [] ⇒ 装不了预设插件；人设改由 src/dsh-ask.js 在提示词最前面挂（同一份 PERSONA.aimindmap，banner 可核对）' }
  };

  /** **走哪个平面**：本工程只有两类用法 ⇒ 判定收敛在这里（别再在调用点写字面量） */
  const USES = Object.freeze({
    /** 多轮对话（侧栏、小窗里"接着聊"）：只有 web 平面能续上下文 */
    'multi-turn': 'web',
    /** 一次性问答（解释 / 问问AI / MCP ask / CLI ask）：一个提示词换一段回答 */
    'one-shot': 'headless'
  });

  /** @param {string} use `multi-turn` | `one-shot`；未知值**抛错**（不静默退回默认平面） */
  function planeOf(use) {
    const id = USES[use];
    if (!id) throw new Error('未知的 AI 入口用法：' + use + '（可用：' + Object.keys(USES).join(' / ') + '）');
    return PLANES[id];
  }

  /**
   * **6 个入口**（每条带 `site`：`文件` + `标记串`，判据会去文件里找标记，找不到就红）。
   * `preset` 是**实测值**：`aimindmap` = 真的带人设；`null` = 该平面没有预设。
   */
  const ENTRIES = Object.freeze([
    {
      id: 'sidebar', label: '侧栏对话（多轮）', use: 'multi-turn', plane: 'web', preset: 'aimindmap',
      site: { file: 'scripts/dsh-embedded-overrides.js', marker: "path.join(home, 'profiles', 'web', 'cordis.patch.yml')" },
      note: '唯一带人设的入口；侧栏里那个会话就是内置 DSH 的 web 平面'
    },
    {
      id: 'explain', label: '「解释」按钮（一次性）', use: 'one-shot', plane: 'headless', preset: 'aimindmap',
      site: { file: 'renderer/app-ask.js', marker: "kind: act === 'explain' ? 'explain' : 'ask'" },
      note: 'IPC `app:ask` kind=explain → `cli ask` → dsh headless'
    },
    {
      id: 'ask-button', label: '「问问AI」按钮（一次性）', use: 'one-shot', plane: 'headless', preset: 'aimindmap',
      site: { file: 'renderer/app-ask.js', marker: "'💬 问问AI'" },
      note: '与「解释」**同一条通道**，只是 kind 从 explain 换成 ask'
    },
    {
      id: 'composer', label: '消息栏 / 项目级提问（一次性）', use: 'one-shot', plane: 'headless', preset: 'aimindmap',
      site: { file: 'main.js', marker: '消息栏那条入口是' },
      note: '同一个 IPC 不给 nodeId ⇒ 项目级提问；仍是一次性问答'
    },
    {
      id: 'mcp-ask', label: 'MCP `ask` 工具（外部 AI 调）', use: 'one-shot', plane: 'headless', preset: 'aimindmap',
      site: { file: 'scripts/mcp-server.js', marker: "case 'ask':" },
      note: '外部/侧栏 AI 通过 MCP 调本工程的 ask —— 与 CLI ask 同一条通道'
    },
    {
      id: 'cli-ask', label: 'CLI `ask`（人与脚本）', use: 'one-shot', plane: 'headless', preset: 'aimindmap',
      site: { file: 'cli/commands/dsh-ask.js', marker: 'buildAskArgs(' },
      note: '最终都要落到 `src/dsh-ask.js` 的 `buildAskArgs` —— 那一个函数是**所有一次性问答的出口**'
    }
  ]);

  /** 入口清单 + 每个入口的平面实况（给读数用；两跑逐字节相同） */
  function table() {
    return ENTRIES.map((e) => {
      const p = PLANES[e.plane];
      return {
        id: e.id, label: e.label, use: e.use, plane: e.plane,
        multiTurn: p.multiTurn, preset: p.preset, presetVia: p.presetVia || null,
        /* 同一套人设、两种到达方式：web 靠**平面声明**，headless 靠**随提示词带进去** */
        presetNote: p.preset ? ('有（' + p.preset + ' · ' + (p.presetVia === 'prompt' ? '随提示词' : '平面声明') + '）') : '无',
        note: e.note
      };
    });
  }

  /** 汇总：几个入口带人设、几个不带（一句话读数） */
  function summary() {
    const t = table();
    const withPreset = t.filter((x) => x.preset).length;
    return { entries: t.length, withPreset: withPreset, withoutPreset: t.length - withPreset, planes: Object.keys(PLANES) };
  }

  return { PLANES, USES, ENTRIES, planeOf, table, summary, PERSONA, VISUAL_RULES, PERSONA_BANNER, personaBlock, personaWithSkillRules, skillRulesBlock, appendSkillRules, SKILL_RULES_MARK, skillRulesEnabled, hasPersona };
});
