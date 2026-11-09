/* ============================================================
 * scripts/write-outlet-blind.js —— 写盘出口的**盲区册**（卡 tmw5dlt6t）
 * ------------------------------------------------------------
 * 为什么需要一本"盲区册"：判定 ④ 会点名"裸写目标判不了 + 该文件提得到受管资产名"的调用点。
 * 这些点**判不了就是判不了**（第一实参是函数返回值/形参/运行时拼出来的路径）。
 * 之前的处理只有两条路：① 悄悄跳过（= 假绿）；② 一律判红（= 每加一处就红，最后大家去
 * 整文件豁免，豁免面反而更宽）。本册给出第三条路：**显式登记为盲区**——
 *   · 进册的：**不计入通过**、单独一行 `盲区 N 处` 打出来；
 *   · 没进册的：仍然红（"它可能在写受管资产，你至少得说一句它写的是什么"）；
 *   · 册有 **cap**：只许减不许增（新增一处必须先把旧的核实/修掉）。
 * 每条必须带三样：`why`（为什么判不了）、`verified`（人工核实它到写到哪）、`fix`（本卡选的修法）。
 * ============================================================ */
'use strict';

/** 上限：只许减不许增（新增一处盲区必须同批销账或修掉） */
const BLIND_CAP = 6;

/**
 * @typedef {{rel:string, sig:string, why:string, verified:string, fix:'parse'|'whitelist'|'unknown'}} BlindEntry
 * sig = 判定 ④ 打印的那个"第一实参签名"（`normSig()` 的结果，如 `verifyCounterPath()`）。
 */
const BLIND = [
  {
    rel: 'cli/commands/dsh-ask.js',
    sig: 'verifyCounterPath()',
    why: '第一实参是**函数返回值**，且该函数在多处被改写/桩替换（测试里换实现）⇒ 静态求值不可靠',
    verified: '人工核实：写的是 `<userData>/ask-verify-counter.json`（用户数据目录，非受管资产）',
    fix: 'whitelist'
  },
  {
    rel: 'cli/commands/dsh-ask.js',
    sig: 'patchFile',
    why: '第一实参是**函数形参**（`patchFile` 由调用方传入，跨文件才知道）',
    verified: '人工核实：写的是 DSH 侧的 patch 文件（`<dshHome>/…patch.yml`），非本仓受管资产',
    fix: 'whitelist'
  },
  {
    rel: 'scripts/check-block-looks.js',
    sig: 'tmp',
    why: '第一实参是 `mkdtemp` 出来的**临时目录 join 结果**（运行时才知道）',
    verified: '人工核实：写的是 `os.tmpdir()` 下的临时快照，非受管资产',
    fix: 'whitelist'
  },
  {
    rel: 'scripts/check-block-looks.js',
    sig: 'jsonAt',
    why: '第一实参由 `path.join(dir, name)` 组合，`dir` 来自命令行 ⇒ 运行时才知道',
    verified: '人工核实：写的是同一 `os.tmpdir()` 临时目录里的快照，非受管资产',
    fix: 'whitelist'
  },
  {
    rel: 'scripts/search-bench.js',
    sig: 'outFile',
    why: '第一实参 `outFile` 来自 argv（`--out`）⇒ 运行时才知道',
    verified: '人工核实：写的是基准测试的报告输出文件，非受管资产',
    fix: 'whitelist'
  },
  {
    rel: 'scripts/verify-all.js',
    sig: 'outFile',
    why: '第一实参 `outFile` 来自 argv（`--json-out`）⇒ 运行时才知道',
    verified: '人工核实：写的是 verify 汇总 JSON 的输出文件，非受管资产',
    fix: 'whitelist'
  }
];

/** 归一化签名（与 collateral-check 的 normSig 同口径：去掉空白与换行） */
function norm(sig) { return String(sig || '').replace(/\s+/g, ''); }

/** 这一处是否已在盲区册里 */
function isBlind(rel, sig) {
  const r = String(rel || '').replace(/\\/g, '/');
  const s = norm(sig);
  return BLIND.some((e) => e.rel === r && norm(e.sig) === s);
}

/** 册与 cap 的自检：超过上限、或缺 why/verified/fix ⇒ 返回问题（供门禁调用） */
function audit() {
  const problems = [];
  if (BLIND.length > BLIND_CAP) problems.push('盲区册超上限：' + BLIND.length + ' > ' + BLIND_CAP + '（只许减不许增）');
  BLIND.forEach((e, i) => {
    if (!e.rel || !e.sig) problems.push('第 ' + (i + 1) + ' 条缺 rel/sig');
    if (!e.why) problems.push(e.rel + ' ' + e.sig + '：缺 why（为什么判不了）');
    if (!e.verified) problems.push(e.rel + ' ' + e.sig + '：缺 verified（人工核实结论）');
    if (!['parse', 'whitelist', 'unknown'].includes(e.fix)) problems.push(e.rel + ' ' + e.sig + '：fix 取值非法');
  });
  return problems;
}

module.exports = { BLIND, BLIND_CAP, isBlind, audit };

/* ============================================================
 * 【卡 tmw5e2gm3】判不了的**分类器**：185 处不许消失
 * ------------------------------------------------------------
 * 上一版只登记了 6 条"提得到受管资产名"的 suspect，输出写 `盲区 0` ——
 * 但同一行还写着 `判不了 185`，两个数对不上（1 + 11 + 185 = 197，185 无处可去）。
 * 本段把 185 按**目标表达式的形状**归类，每类给条数与证据口径；
 * 归不了类的（`other`）**直接判红**（"判不了又说不清它像什么"，比消失更糟）。
 * ============================================================ */

/** 类别定义：顺序即匹配顺序（先具体后笼统） */
const BLIND_CATEGORIES = [
  { id: 'tmp', label: '临时目录/快照（tmpdir/mkdtemp/变量名 tmp*）',
    test: (s) => /tmpdir|mkdtemp|^tmp|tmpRoot|^snap|snapshot/i.test(s) },
  { id: 'argv', label: '来自命令行参数（argv/opts/参数对象）',
    test: (s) => /process\.argv|^argv|^opts\.|^options\.|\.argv\b/i.test(s) },
  { id: 'userdata', label: '用户数据目录（dshHome/userData/context）',
    test: (s) => /dshHome|userData|userdata|app\.getPath/i.test(s) },
  { id: 'call', label: '函数返回值（静态求值不可靠）',
    test: (s) => /\)\s*$/.test(s) && /^[A-Za-z_$][\w$]*\(/.test(s) },
  { id: 'member', label: '对象成员（跨作用域传入）',
    test: (s) => /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)+$/.test(s) },
  { id: 'param', label: '裸标识符（函数形参/局部变量）',
    test: (s) => /^[A-Za-z_$][\w$]*$/.test(s) },
  { id: 'join', label: '路径拼接（path.join/resolve 的实参不可求值）',
    test: (s) => /^path\.(join|resolve)\(/i.test(s) },
  { id: 'other', label: '**未归类**（必须清掉：说不清它像什么）', test: () => true }
];

/** 给一条判不了的签名归类 */
function classify(sig) {
  const s = norm(sig);
  for (const c of BLIND_CATEGORIES) if (c.test(s)) return c.id;
  return 'other';
}

/** 统计各类条数（入参是 unresolved 的 sig 列表） */
function tally(sigs) {
  const out = {};
  (sigs || []).forEach((s) => { const k = classify(s); out[k] = (out[k] || 0) + 1; });
  return out;
}

module.exports.classify = classify;
module.exports.tally = tally;
module.exports.BLIND_CATEGORIES = BLIND_CATEGORIES;
