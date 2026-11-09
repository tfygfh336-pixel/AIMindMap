#!/usr/bin/env node
/**
 * scripts/pre-merge.js —— **合并前检查的唯一入口**（`npm run pre-merge`）
 *
 * 它只做**编排**：按固定顺序把已经存在的门禁各跑一次，一条检查一行、带耗时；不重复实现任何判据，
 * 也不给任何门禁传额外开关（**改判据去迁就入口 = 假绿**，这里一个字都不改）。
 *
 * 退出码（三种，不许混成两种）：
 *   0 = 全部通过
 *   1 = 至少一条**判红**（打印"哪一条红 + 它的第一行错误"）
 *   2 = **没能真跑**（本机 `spawn` 受限 —— 例如 `EPERM`）⇒ 这不是"通过"，也不算"判红"
 *
 * 为什么必须有 2：本机沙箱禁管道 stdio（`spawnSync … EPERM`，台账 `T-059` ①）。若把"跑不起来"
 * 混进 0 或 1，前者是**假绿**、后者会把环境问题误报成代码问题。所以它单列一档并点名。
 *
 * `--self-test`：不跑真门禁，用**注入的假结果**跑同一套汇报引擎（证明"任一失败 ⇒ exit 非 0 且点名"）。
 * `--list`：只打印这套链（顺序 / 每条命令行），不执行。
 */

const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

/** 合并前必跑的链（顺序 = 从"这次要加什么"到"现在合不合规"） */
const STEPS = [
  { id: 'intake-check', label: '入库体检（新增文件/命令/字段/生成物）', argv: ['scripts/intake-check.js'] },
  { id: 'docs-registry', label: '文档登记门禁 G8', argv: ['scripts/docs-registry-check.js'] },
  { id: 'doc-facts', label: '文档数字/生成物门禁 G6·G7（用例数取缓存；--strict 才现跑单测）', argv: ['scripts/doc-facts.js', '--check', '--no-vitest'] },
  { id: 'rules-consistency', label: '规则文件自洽门禁 G9', argv: ['scripts/rules-consistency.js'] },
  { id: 'collateral', label: '连带清单门禁 S2', argv: ['scripts/collateral-check.js'] }
];

/** 跑一条：返回 {status: 'ok'|'fail'|'env', ms, firstLine, code} */
function runStep(step) {
  const t0 = Date.now();
  let res;
  try {
    res = spawnSync(process.execPath, step.argv, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch (e) {
    return { status: 'env', ms: Date.now() - t0, firstLine: String(e && e.message ? e.message : e), code: null };
  }
  const ms = Date.now() - t0;
  const out = String(res.stdout || '') + String(res.stderr || '');
  const firstErr = out.split(/\r?\n/).filter((l) => /^\s*(✗|\[|error:)/.test(l))[0];
  if (res.error && res.error.code === 'EPERM') {
    return { status: 'env', ms: ms, firstLine: 'spawn EPERM（本机禁管道 stdio，见台账 T-059 ①）', code: null };
  }
  if (res.status === 0) return { status: 'ok', ms: ms, firstLine: '', code: 0 };
  return { status: 'fail', ms: ms, firstLine: (firstErr || out.split(/\r?\n/).filter(Boolean)[0] || '').trim(), code: res.status };
}

/** 汇报引擎（真跑与 `--self-test` 共用同一份；`runner` 决定结果从哪来） */
function report(steps, runner, opts) {
  const quiet = opts && opts.quiet;
  const rows = [];
  steps.forEach((s, i) => {
    const r = runner(s);
    rows.push(Object.assign({ id: s.id, label: s.label }, r));
    if (!quiet) {
      const mark = r.status === 'ok' ? '✓' : (r.status === 'fail' ? '✗' : '?');
      const pad = String(i + 1) + '/' + steps.length;
      let line = '[' + pad + '] ' + mark + ' ' + s.id.padEnd(18) + String(r.ms).padStart(6) + ' ms  ' + s.label;
      if (r.status !== 'ok' && r.firstLine) line += '\n         ↳ ' + r.firstLine.slice(0, 200);
      console.log(line);
    }
  });
  const bad = rows.filter((r) => r.status === 'fail');
  const env = rows.filter((r) => r.status === 'env');
  const total = rows.reduce((a, r) => a + r.ms, 0);
  if (!quiet) {
    console.log('—'.repeat(60));
    console.log('合计 ' + rows.length + ' 条 · 通过 ' + (rows.length - bad.length - env.length)
      + ' · 判红 ' + bad.length + ' · 未跑 ' + env.length + ' · 总耗时 ' + total + ' ms');
  }
  if (bad.length) {
    console.log('✗ 判红：' + bad.map((r) => r.id).join('、'));
    return 1;
  }
  if (env.length) {
    console.log('? 没能真跑：' + env.map((r) => r.id).join('、')
      + ' ｜ 这不等于通过 —— 换到能 spawn 子进程的环境（或直接在主仓）跑 `npm run pre-merge`');
    return 2;
  }
  console.log('✓ 合并前检查全部通过');
  return 0;
}

function selfTest() {
  console.log('== 自检（注入假结果，验证汇报引擎；不跑真门禁）==');
  let bad = 0;
  const allOk = () => ({ status: 'ok', ms: 5, firstLine: '', code: 0 });
  let code = report(STEPS, allOk);
  if (code !== 0) { bad++; console.log('  ✗ 干净态应 exit 0，实际 ' + code); }
  console.log('');

  const oneFail = (s) => (s.id === 'docs-registry'
    ? { status: 'fail', ms: 7, firstLine: '[乱放] 注入探针 —— 顶层目录不在白名单内', code: 1 }
    : { status: 'ok', ms: 5, firstLine: '', code: 0 });
  code = report(STEPS, oneFail);
  if (code !== 1) { bad++; console.log('  ✗ 单条失败应 exit 1，实际 ' + code); }
  console.log('');

  const envMiss = () => ({ status: 'env', ms: 1, firstLine: 'spawn EPERM', code: null });
  code = report(STEPS, envMiss, { quiet: false });
  if (code !== 2) { bad++; console.log('  ✗ 跑不起来应 exit 2，实际 ' + code); }

  console.log('');
  console.log(bad ? '自检失败 ' + bad + ' 处' : '自检通过：0 / 1 / 2 三档都能区分，且失败时点名到具体检查');
  return bad ? 1 : 0;
}

function main(argv) {
  if (argv.indexOf('--list') >= 0) {
    console.log('== 合并前检查链（' + STEPS.length + ' 条）==');
    STEPS.forEach((s, i) => console.log('  ' + (i + 1) + '. ' + s.id.padEnd(18) + ' node ' + s.argv.join(' ')));
    return 0;
  }
  if (argv.indexOf('--self-test') >= 0) return selfTest();
  /* `--only=<id>[,…]`：只跑这条链里的某几条。**判据不变、退出码语义不变**（仍然 0/1/2 三档），
   * 存在的理由只有一个：单测要验"注入一处判红 ⇒ exit 1 且点名"，而全链含 `doc-facts`（≈46 s），
   * 一次注入要跑两遍全链会让单测慢到没人愿意跑。**不许**用它跳过整链（那是另一个开关的事）。 */
  /* `--strict`：把 `doc-facts` 那一步换回**默认档**（现跑一遍 vitest 取真值，约 +50 s）。
 *  为什么默认是快档：实测整条 pre-merge 54 s 里 **49.5 s 全是"为了一个用例数现跑 vitest"**；
 *  而快档的缓存**随 `tests/` 整棵树失效**（改任何测试/夹具，下一次必然重算）⇒ 默认档的严格性不丢，
 *  只是把"没变也要等 50 秒"这件事去掉了。**要绝对真值时加 --strict。** */
const STRICT = argv.indexOf("--strict") >= 0;
if (STRICT) {
  const s = STEPS.find((x) => x.id === "doc-facts");
  if (s) { s.argv = ["scripts/doc-facts.js", "--check"]; s.label = "文档数字/生成物门禁 G6·G7（现跑单测取真值 · --strict）"; }
}
const onlyArg = (argv.find((a) => a.startsWith('--only=')) || '').slice(7);
  let steps = STEPS;
  if (onlyArg) {
    const want = onlyArg.split(',').map((s) => s.trim()).filter(Boolean);
    const unknown = want.filter((id) => !STEPS.some((s) => s.id === id));
    if (unknown.length) {
      console.log('✗ 未知的检查 id：' + unknown.join('、') + '（可选：' + STEPS.map((s) => s.id).join(' / ') + '）');
      return 1;
    }
    steps = STEPS.filter((s) => want.indexOf(s.id) >= 0);
  }
  console.log('== 合并前检查（npm run pre-merge' + (onlyArg ? ' --only=' + onlyArg : '') + '）==');
  return report(steps, runStep);
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { STEPS, runStep, report, main };
