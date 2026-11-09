#!/usr/bin/env node
/**
 * scripts/preflight.js —— **开工前自检**（卡 tmw4wnhtd）
 *
 * 串行跑两件体检，最后一行给结论：
 *   ① `scripts/doctor.js`   —— 代理 / 数据目录 / %APPDATA% / model listing / 服务端口（5 条）
 *   ② `scripts/team-patrol.js` —— 团队六类异常（空手 / 排队未开工 / 假绿 / 真阻塞 / 等人 / 系统错误）
 *   ③ 末行：`PREFLIGHT: OK` 或 `PREFLIGHT: FAIL(<原因>)`，**FAIL 时退出码非 0**
 *
 * 判定口径（**故意这么定，写在明面上**）：
 *   · **doctor 有任何 `[异常]` ⇒ FAIL**（这是硬门禁：环境不对，起来也是白起）
 *   · **patrol 的六类默认只当 WARN**（`WARN: 团队巡检命中 N 条…`），不计入 FAIL ——
 *     因为它常年会有几十条历史"假绿"（`op=done` 无报告留下的默认 note），
 *     拿它当 FAIL 会让这道门永远红，红久了就没人看，等于没有门禁。
 *   · 想要"团队异常也算红"时加 `--strict`。
 *
 * 用法：
 *   node scripts/preflight.js                      # 查本仓库 .appdata + ~/.dsh 的团队
 *   node scripts/preflight.js --home <DSH_HOME>    # 指定 DSH_HOME（团队数据在这儿）
 *   node scripts/preflight.js --strict             # patrol 有命中也算 FAIL
 *   node scripts/preflight.js --log <path>         # 追加写日志（launch-aimm.cmd 用）
 * 退出码：OK ⇒ 0；FAIL ⇒ 1。
 */
'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const o = { home: null, strict: false, log: null, quiet: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--strict') o.strict = true;
    else if (a === '--quiet') o.quiet = true;
    else if (a === '--home') o.home = argv[++i];
    else if (a === '--log') o.log = argv[++i];
    else if (a.startsWith('--home=')) o.home = a.slice(7);
    else if (a.startsWith('--log=')) o.log = a.slice(6);
  }
  return o;
}

const lines = [];
const say = (s) => { lines.push(s); if (!process.env.PREFLIGHT_SILENT) console.log(s); };

function run(script, args, env) {
  const r = spawnSync(process.execPath, [path.join(REPO, 'scripts', script)].concat(args), {
    encoding: 'utf8',
    env: env || process.env,
    timeout: 120000,
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

function main() {
  const args = parseArgs(process.argv);
  const dshHome = args.home || process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  const started = new Date().toISOString();

  say('==== 开工前自检 preflight ' + started + ' ====');

  /* ① doctor */
  say('--- ① 环境体检 doctor ---');
  const doc = run('doctor.js', []);
  say(doc.out.trim());
  const docBad = (doc.out.match(/\[异常\]/g) || []).length;

  /* ② patrol */
  say('');
  say('--- ② 团队巡检 team-patrol ---');
  const pat = run('team-patrol.js', ['--home', dshHome]);
  const patCountLine = (pat.out.match(/判定 (\d+) 条/) || [])[1];
  const patCount = patCountLine ? Number(patCountLine) : (pat.code === 1 ? -1 : 0);
  const patSummary = (pat.out.match(/^([①②③④⑤⑥].*)$/m) || [])[0] || '';
  // 逐类行（只留每类的行，不刷屏）
  const patLines = pat.out.split('\n').filter((l) => /^[①②③④⑤⑥].*｜/.test(l));
  say(patLines.length ? patLines.join('\n') : (pat.out.trim().split('\n').slice(-2).join('\n')));

  /* ③ 结论 */
  const reasons = [];
  if (docBad > 0) reasons.push('doctor 异常 ' + docBad + ' 条');
  if (args.strict && patCount !== 0) reasons.push('团队巡检命中 ' + (patCount < 0 ? '多条' : patCount) + ' 条');
  const ok = reasons.length === 0;
  say('');
  if (!ok) say('WARN: 团队巡检命中 ' + (patCount < 0 ? '多条' : patCount) + ' 条（默认只警告，不计入 FAIL）');
  say(ok ? 'PREFLIGHT: OK' : 'PREFLIGHT: FAIL(' + reasons.join(' / ') + ')');

  /* 日志：launch-aimm.cmd 传 --log */
  if (args.log) {
    try {
      fs.appendFileSync(args.log, lines.join('\n') + '\n', 'utf8');
    } catch (e) { /* 写不进去不影响结论 */ }
  }
  process.exit(ok ? 0 : 1);
}

main();
