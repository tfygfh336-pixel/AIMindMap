/* ============================================================
 * scripts/smoke/mm-visual-judge.js —— `mm-visual` 内联渲染的**判据唯一实现**（纯函数）
 * ------------------------------------------------------------
 * 为什么要它：`mm-visual` 围栏现在能渲染成卡片了，要**防它退化**：
 *   ① 正例必须渲染成**卡片**（不是把原文裸在消息里）
 *   ② 负例（坏 JSON）必须**显示原因**（也不是裸原文）
 * 这两条只能靠"DOM 契约"判：卡片根是 `figure.dsh-mmv`，`data-state` 是 `ok|error`，
 * 错误原因在 `.dsh-mmv-err`。契约住在外置插件 `dsh-inline-visual/lib/client.js`（不在本仓），
 * 所以本模块判两样东西：
 *   · `judgeSource(text)`  —— **静态**：插件源码里三条不变量还在不在（零 Electron，防"分支被删了没人发现"）；
 *   · `judgeSnapshot(snap)` —— **运行期**：页面快照里卡片数/状态/错误原因/原文是否裸露。
 * 纯函数、零 I/O ⇒ 可单测、可注入坏值（见 tests/mm-visual-gate.test.js）。
 * ============================================================ */
'use strict';

/** 四种围栏语言（插件 LANGS 的镜像；判据里只读、不复制第二份实现，见 judgeSource 的第 ① 条） */
const LANGS = ['mm-visual', 'mmv', 'mm-card', 'mm-draft'];

/**
 * 静态判据：插件源码里三条不变量。
 * @param {string} src `dsh-inline-visual/lib/client.js` 的全文
 * @returns {{ok:boolean, why:string, checks:object}}
 */
function judgeSource(src) {
  const s = String(src || '');
  const hasLangs = LANGS.every((l) => s.indexOf('"' + l + '"') >= 0 || s.indexOf("'" + l + "'") >= 0);
  const hasOkPath = /dataset\.state\s*=\s*["']ok["']/.test(s);
  const hasErrPath = /dataset\.state\s*=\s*["']error["']/.test(s);
  const hasErrNode = /dsh-mmv-err/.test(s);
  const hasCardRoot = /dsh-mmv/.test(s) && /createElement\(\s*["']figure["']\s*\)|dsh-mmv["']/.test(s);
  /* 2026-11-06 加严："退化回裸文本"的两种形状也要静态可判 ——
   * ① 原始代码块必须被藏（插件用 [data-mmv-hidden] 隐藏外层 .md-code-block）；
   * ② 卡片必须真的插进消息流（insertBefore(...)）。 */
  const hasHideRaw = /data-mmv-hidden/.test(s);
  const hasInsertCard = /insertBefore\(/.test(s);

  const checks = { hasLangs, hasOkPath, hasErrPath, hasErrNode, hasCardRoot, hasHideRaw, hasInsertCard };
  const bad = Object.keys(checks).filter((k) => !checks[k]);
  return {
    ok: bad.length === 0,
    why: bad.length ? ('插件源码缺不变量：' + bad.join('、')) : '',
    checks
  };
}

/**
 * 运行期判据：一张快照。
 * @param {object} snap
 * @param {number} snap.cards             `figure.dsh-mmv` 的元素数
 * @param {string} snap.state            正例那张卡的 `data-state`
 * @param {number} snap.errCards          带 `data-state="error"` 的卡数（负例场景）
 * @param {string} snap.errText           `.dsh-mmv-err` 的文本（负例场景）
 * @param {number} snap.rawFences         仍然裸露在消息里的原文围栏数（`pre code.language-mm-visual` 等）
 * @param {number} [snap.svgCount]        正例卡 `.dsh-mmv-body svg` 数
 * @param {string} [scene]                'positive' | 'negative'
 */
function judgeSnapshot(snap, scene) {
  const s = snap || {};
  const mode = scene || 'positive';
  const raw = Number(s.rawFences || 0);
  if (mode === 'positive') {
    const cards = Number(s.cards || 0);
    const svg = Number(s.svgCount == null ? 1 : s.svgCount);
    const ok = cards === 1 && String(s.state) === 'ok' && svg >= 1 && raw === 0;
    return {
      ok: ok,
      why: ok ? '' : ('正例不合格：卡片数=' + cards + '（期望 1）· state=' + JSON.stringify(s.state)
        + '（期望 "ok"）· 卡内 svg=' + svg + '（期望 ≥1）· 裸露原文=' + raw + '（期望 0）'),
      checks: { cards: cards === 1, state: String(s.state) === 'ok', svg: svg >= 1, noRaw: raw === 0 }
    };
  }
  const errCards = Number(s.errCards || 0);
  const errText = String(s.errText || '');
  const ok = errCards === 1 && errText.length > 0 && raw === 0;
  return {
    ok: ok,
    why: ok ? '' : ('负例不合格：错误卡数=' + errCards + '（期望 1）· 原因文本=' + JSON.stringify(errText.slice(0, 40))
      + '（不能为空）· 裸露原文=' + raw + '（期望 0）'),
    checks: { errCards: errCards === 1, hasReason: errText.length > 0, noRaw: raw === 0 }
  };
}

/* ============================================================
 * 口径修正（2026-11-06 ·《链接口径修正》）：两档不同判，别拿安全判据判装饰件
 * ------------------------------------------------------------
 * ① **详情里的 https 链接**：点它交系统浏览器 = **允许**，不要求"被拒"；
 *    只有**内嵌 HTML 内部**才一律禁网（connect-src none / 外部 URL 拒）。
 * ② **装饰/操作件**（复制按钮、hover 才出现的工具）：它们是"操作"不是"内容"，
 *    不参与禁网/沙箱判据；只判"点了有没有反馈"。
 * ============================================================ */

/**
 * 链接口径：同一个 href，放进不同宿主结论不同。
 * @param {string} href
 * @param {string} ctx  'detail'（详情正文/卡片外层）| 'embedded'（iframe 内嵌 HTML）
 * @returns {{ok:boolean, verdict:string, why:string}}
 */
function judgeLinkPolicy(href, ctx) {
  const h = String(href || '').trim();
  const where = String(ctx || 'detail');
  const isHttp = /^https?:///i.test(h);
  const isDangerous = /^(javascript|data|vbscript|file):/i.test(h);
  if (isDangerous) {
    return { ok: false, verdict: 'reject', why: '危险协议一律拒：' + h.slice(0, 24) };
  }
  if (where === 'embedded') {
    return isHttp
      ? { ok: false, verdict: 'reject', why: '内嵌 HTML 内部禁网 ⇒ https 链接也必须被拒（原因要可见）' }
      : { ok: true, verdict: 'allow', why: '' };
  }
  /* detail 档 */
  return isHttp
    ? { ok: true, verdict: 'handoff', why: '' }          // 交系统浏览器 = 允许
    : { ok: true, verdict: 'allow', why: '' };
}

/**
 * 装饰/操作件豁免：只判"点了有没有反馈"，不套禁网/沙箱判据。
 * @param {object} el {tag, role, href, src}
 * @param {boolean} clickChanged 点击后 DOM 是否真的变了
 */
function judgeDecor(el, clickChanged) {
  const e = el || {};
  const isOperable = e.role === 'button' || e.role === 'switch' || e.tag === 'button';
  const hasNet = !!(e.href || e.src);
  if (!isOperable) return { ok: false, exempt: false, why: '不是装饰/操作件（role/tag 不匹配）⇒ 按内容判' };
  if (hasNet) return { ok: false, exempt: false, why: '带 href/src ⇒ 按链接口径判，不走装饰件豁免' };
  return {
    ok: clickChanged === true,
    exempt: true,
    why: clickChanged === true ? '' : '操作件点了没有反馈（判据只看这一条）'
  };
}

module.exports = { judgeSource, judgeSnapshot, LANGS };

module.exports.judgeLinkPolicy = judgeLinkPolicy;
module.exports.judgeDecor = judgeDecor;
