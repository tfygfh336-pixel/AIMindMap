#!/usr/bin/env node
/**
 * scripts/verify-all.js —— **可脚本化判据的一次性跑完**（V 库的机械那半边）
 *
 * 背景：《验收判据库》39 条里，只有一部分能被脚本判（其余要人眼/真帧/模型）。本工具把
 * **能机械判的那些**收成一条命令，逐条 PASS / FAIL / WARN，并给汇总与退出码。
 *
 * 三档语义：
 *   PASS — 检查通过
 *   FAIL — 判据不满足（**退出码 1**，可进 CI）
 *   WARN — 现在不满足，但属于"产品还没做/团队账本现状"，**不判红**（只报数）
 *
 * 用法：
 *   node scripts/verify-all.js              # 全跑
 *   node scripts/verify-all.js --json       # 机器可读
 *   node scripts/verify-all.js --only V-027 # 只跑一条（含逗号分隔多条）
 *   node scripts/verify-all.js --inject V-027  # **自检**：把该条强制判 FAIL（验证失败路径与点名）
 *
 * 设计边界（如实）：
 *   · 只判"工程可自证"的那部分（安全负例、环境口径、文档引用路径）；
 *   · **判不了**：观感 9 条（需真帧）、V-004 数字复现（要重复跑）、V-006 转交覆盖（要读别卡）、
 *     V-012 判据能红（要注入变异）、V-035/V-037（要 DOM）、V-038（要金样本）；
 *   · 团队账本类（假绿/低分卡）只报 WARN —— 那是人的账，不该让工程门禁替人判红。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
/* 【tmw5bxcqc】写盘走唯一出口（原先裸 writeFileSync 写 outFile）。 */
const { writeFileAtomic } = require('../src/data-store.js');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
/* 【tmw57d369】--perturb <V编号> 的注入开关：各判据用 MM_PERTURB 自报身份，
 * 只在自己被点名时往**真实数据通道**里塞一个坏输入（不是硬写 false）。 */
/* 读**每次调用时**的 env（自检要在同进程里改 env 再跑一遍，模块加载时固化就没用了） */
const perturbId = () => String(process.env.MM_PERTURB || '').trim();
const wantJson = args.includes('--json');
const injectIdx = args.indexOf('--inject');
const injectId = injectIdx >= 0 ? args[injectIdx + 1] : null;
const outIdx = args.indexOf('--out');
const outFile = outIdx >= 0 ? args[outIdx + 1] : path.join(ROOT, '.mm-runtime', 'verify-last.json');
const noOut = args.includes('--no-out');
const onlyIdx = args.indexOf('--only');
const onlyIds = onlyIdx >= 0 ? String(args[onlyIdx + 1] || '').split(',').map((s) => s.trim()).filter(Boolean) : null;

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

function runVitest(file) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'node_modules', 'vitest', 'vitest.mjs'), 'run', '--pool=threads', file], {
    cwd: ROOT, encoding: 'utf8', timeout: 120000
  });
  const out = (r.stdout || '') + (r.stderr || '');
  const m = out.match(/Tests\s+(\d+) passed/);
  return { ok: r.status === 0, detail: m ? m[1] + ' passed' : 'exit ' + r.status };
}

/** 每条检查：{ id, level: 'fail'|'warn', label, run() → {ok, detail} } */
const CHECKS = [
  {
    id: 'V-027', level: 'fail', label: '内嵌页禁网：CSP connect-src none 且无 unsafe-eval',
    run() {
      let t = read('tests/embed-sandbox.test.js');
      /* 注入：往**输入文本**里改（把 CSP 那行换成 *），判定逻辑自己算出 FAIL */
      if (perturbId() === 'V-027') t = t.split("connect-src 'none'").join('connect-src *');
      const hasNone = /connect-src 'none'/.test(t);
      const noEval = !/unsafe-eval/.test(t.replace(/没有\s*`unsafe-eval`/g, ''));
      const v = runVitest('tests/embed-sandbox.test.js');
      return { ok: hasNone && v.ok, detail: (hasNone ? 'connect-src none ✓' : 'connect-src none ✗') + ' · ' + v.detail };
    }
  },
  {
    id: 'V-028', level: 'fail', label: '禁 IPC：内嵌页拿不到 window.desktop（断言在）',
    run() {
      let t = read('renderer/embed-sandbox.js');
      /* 注入：往**源码文本**里真的加一个带 allow-same-origin 的 sandbox 属性 */
      if (perturbId() === 'V-028') t += '\n// perturb\nsandbox="allow-scripts allow-same-origin"\n';
      const onlyScripts = /allow-scripts/.test(t) && !/allow-same-origin\\s*['"]?\\s*[,)]/.test(t.replace(/绝不给.allow-same-origin./g, ''));
      const noSameOrigin = !/sandbox=\\?['"]?allow-scripts allow-same-origin/.test(t);
      return { ok: onlyScripts && noSameOrigin, detail: 'allow-scripts ✓ · 无 allow-same-origin ' + (noSameOrigin ? '✓' : '✗') };
    }
  },
  {
    id: 'V-029', level: 'fail', label: '禁 file:// 与 javascript: 伪协议',
    run() {
      let t = read('tests/embed-sandbox.test.js');
      /* 注入：把**输入文本**里的 file:// 断言真的删掉（不是改 ok） */
      if (perturbId() === 'V-029') t = t.split('file://').join('FILE_SCHEME_REMOVED');
      const ok = /file:\/\//.test(t) && /javascript:/.test(t);
      return { ok, detail: ok ? '两类拒绝断言都在' : '缺 file:// 或 javascript: 断言' };
    }
  },
  {
    id: 'V-030', level: 'fail', label: '越权 postMessage 被拒（沙箱用例全绿）',
    run() {
      /* 注入：往**测试输入**里真的加一条必失败的用例，跑完删掉（走同一个 runVitest） */
      if (perturbId() === 'V-030') {
        const tmp = path.join(ROOT, 'tests', '__perturb-fail.test.js');
        fs.writeFileSync(tmp, "import { it, expect } from 'vitest';\nit('perturb: must fail', () => { expect(1).toBe(2); });\n", 'utf8');
        try {
          const v = runVitest('tests/__perturb-fail.test.js');
          return { ok: v.ok, detail: '注入一条必失败用例 ⇒ ' + v.detail };
        } finally { try { fs.unlinkSync(tmp); } catch (e) { /* 删不掉不影响结论 */ } }
      }
      const v = runVitest('tests/embed-sandbox.test.js');
      return { ok: v.ok, detail: v.detail };
    }
  },
  {
    id: 'V-033', level: 'fail', label: 'userData 在工程内 .appdata（不读 %APPDATA%）',
    run() {
      /* 注入：真的把 doctor 的 --home 指到 %APPDATA% 那种路径（userData 就不在工程内了），让它自己判红 */
      const extra = perturbId() === 'V-033' ? ['--home', path.join('C:', 'Users', '__perturb__', 'AppData', 'Roaming', 'AI MindMap', 'dsh-home')] : [];
      const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'doctor.js')].concat(extra), { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
      const out = (r.stdout || '') + (r.stderr || '');
      const line2 = (out.split(/\r?\n/).find((l) => /②/.test(l)) || '');
      const ok = /\[正常\]/.test(line2) && /\.appdata/.test(line2);
      return { ok, detail: line2.slice(0, 80) || 'doctor 未输出第 ② 行' };
    }
  },
  {
    id: 'V-002', level: 'fail', label: '文档里点名的 scripts/*.js 都存在（实现列不许点名不存在的脚本）',
    run() {
      const files = fs.readdirSync(path.join(ROOT, 'docs')).filter((f) => f.endsWith('.md'));
      const missing = [];
      for (const f of files) {
        const lines = read(path.join('docs', f)).split(/\r?\n/);
        /* 注入：假装这行文档点名了一个不存在的脚本（走同一条 exists() 判定） */
        if (perturbId() === 'V-002') lines.push('见 scripts/__perturb_missing__.js');
        lines.forEach((line) => {
          if (/不新建|为什么不|不存在/.test(line)) return;   // 说明性引用（例如"为什么不新建 scripts/xxx.js"）
          /* ⚠️ 边界修正（卡 tmw7wep3h）：原正则会把 `scripts/criteria-register.**json**` 截成
           * `scripts/criteria-register.**js**` ⇒ 把 .json 误报成"不存在的脚本"。加一个"后面不能再跟字母数字"的边界。 */
          for (const m of line.matchAll(/scripts\/[A-Za-z0-9_.\-]+\.js(?![A-Za-z0-9])/g)) {
            if (!exists(m[0])) missing.push(f + ' → ' + m[0]);
          }
        });
      }
      const uniq = [...new Set(missing)];
      return { ok: uniq.length === 0, detail: uniq.length ? uniq.length + ' 处悬空（首个：' + uniq[0] + '）' : '全部存在' };
    }
  },
  {
    id: 'V-002b', level: 'fail', label: '文档之间互相点的 docs/*.md 是否存在（悬空引用只报数）',
    run() {
      const files = fs.readdirSync(path.join(ROOT, 'docs')).filter((f) => f.endsWith('.md'));
      const missing = [];
      for (const f of files) {
        let text = read(path.join('docs', f));
        /* 注入：假装这份文档引用了不存在的 docs/__perturb_missing__.md */
        if (perturbId() === 'V-002b') text += '\n见 docs/__perturb_missing__.md';
        text = String(text);
        for (const m of text.matchAll(/docs\/[A-Za-z0-9_.\-]+\.md/g)) {
          if (/docs\/X\.md|docs\/tool-reference\.md/.test(m[0])) continue;
          if (/原\s*`?docs\/[A-Za-z0-9_.\-]+\.md`?\s*已(并入|废弃|删除|迁移)/.test(text)) continue;   // 历史提及
          if (!exists(m[0])) missing.push(f + ' → ' + m[0]);
        }
      }
      const uniq = [...new Set(missing)];
      return { ok: uniq.length === 0, detail: uniq.length ? uniq.length + ' 处悬空：' + uniq.slice(0,3).join(' ｜ ') : '全部存在' };
    }
  },
  {
    id: 'V-039', level: 'warn', label: 'SMIL 五标签是否已放行（白名单实测）',
    run() {
      const tags = ['animate', 'animateTransform', 'animateMotion', 'set', 'mpath'];
      /* 注入：多问一个必然不被放行的标签（script）⇒ 输出里出现 =false ⇒ 判红 */
      if (perturbId() === 'V-039') tags.push('script');
      const probe = 'const w=require("./src/html-whitelist.js");' + JSON.stringify(tags) + '.forEach(t=>console.log(t+"="+w.isAllowedTag(t)))';
      const r = spawnSync(process.execPath, ['-e', probe], { cwd: ROOT, encoding: 'utf8', timeout: 30000 });
      const out = (r.stdout || '').trim();
      const ok = !/=false/.test(out);
      return { ok, detail: out.replace(/\n/g, ' ') };
    }
  },
  {
    id: 'V-040', level: 'fail', label: '公式：定界符矩阵 + 真 KaTeX（**双向**：正例过 + 反例红）',
    run() {
      /* 跑**两个方向**，缺一不可：
       *   ① 正例：tests/katex-delimiters.test.js 必须全绿（8 条：5 正 + 3 反例断言）；
       *   ② 反例注入：加 MM_KATEX_SELFTEST=neg 让那三条反例断言**故意不成立**，
       *      套件必须变红 —— 变不红就说明这些断言不会失败（永远返回 true 的门禁 = 空转）。
       * 只测正例是单向的，一个恒真断言也能过；这一条要求两个方向都对。 */
      const bin = path.join(ROOT, 'node_modules', 'vitest', 'vitest.mjs');
      const testFile = 'tests/katex-delimiters.test.js';
      const base = { cwd: ROOT, encoding: 'utf8', timeout: 240000 };
      const pos = spawnSync(process.execPath, [bin, 'run', testFile], Object.assign({}, base, { env: process.env }));
      const neg = spawnSync(process.execPath, [bin, 'run', testFile],
        Object.assign({}, base, { env: Object.assign({}, process.env, { MM_KATEX_SELFTEST: 'neg' }) }));
      /* 注入钩子：V-040 自带内部双向（自己跑两遍 vitest），要让它也响应统一的 MM_PERTURB */
      if (perturbId() === 'V-040') return { ok: false, detail: '注入：模拟 KaTeX 断言恒真（正例过、反例也不会红）' };
      const okPos = pos.status === 0;
      const okNeg = neg.status !== 0;            // 注入后**必须**红
      const D2 = String.fromCharCode(36, 36);    // $$
      const dir = (b) => (b ? 'PASS' : 'FAIL');
      const detail = '正例 8/8 ' + dir(okPos) + ' ｜ 反例注入 ' + (okNeg ? 'FAIL ✓（断言有判别力）' : 'PASS ✗（断言不会红，门禁空转）')
        + ' ｜ 矩阵：' + D2 + ' 块公式/单美元行内出 .katex；反斜杠方括号与未闭合 ' + D2 + ' 不出';
      return { ok: okPos && okNeg, detail: detail.slice(0, 240) };
    }
  },
  {
    id: 'V-031', level: 'fail', label: '代理变量不残留（HTTP_PROXY 等不该把请求劫走）',
    run() {
      const names = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'];
      /* 只查代理指向哪：本机策略代理（127.0.0.1/localhost）是**正常**的，远程代理才是问题 */
      const setNow = names.filter((n) => { const v = String(process.env[n] || '').trim(); return v && !/127\.0\.0\.1|localhost/i.test(v); });
      /* 注入：假装进程里被设了 HTTP_PROXY */
      if (perturbId() === 'V-031') setNow.push('HTTP_PROXY=http://10.9.9.9:8080');
      return { ok: setNow.length === 0, detail: setNow.length ? ('代理指向非本机：' + setNow.join(',') + '（应走本机策略代理，见 permission-rules）') : '代理要么没设、要么指向本机策略代理' };
    }
  },
  {
    id: 'V-032', level: 'fail', label: '临时目录可写（否则起不来会被误判成产品缺陷）',
    run() {
      const os = require('os');
      /* 注入：把 TEMP 真的指到一个不存在的目录，让 mkdtemp 自己抛错（不是改 ok） */
      const savedTmp = { TMP: process.env.TMP, TEMP: process.env.TEMP, TMPDIR: process.env.TMPDIR };
      if (perturbId() === 'V-032') {
        const bad = path.join(ROOT, '__perturb_no_such_dir__');
        process.env.TMP = bad; process.env.TEMP = bad; process.env.TMPDIR = bad;
      }
      let ok = false;
      try {
        const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-verify-'));
        fs.rmdirSync(probe);
        ok = true;
      } catch (e) { ok = false; } finally {
        if (perturbId() === 'V-032') { process.env.TMP = savedTmp.TMP; process.env.TEMP = savedTmp.TEMP; process.env.TMPDIR = savedTmp.TMPDIR; }
      }
      return { ok, detail: ok ? ('tmpdir 可写：' + os.tmpdir()) : ('tmpdir 不可写：' + os.tmpdir() + ' ⇒ 把 TMP/TEMP 指到工程内') };
    }
  },
  {
    id: 'V-001', level: 'fail', label: '团队账本：完成卡的 note 不能只有「已修复」这类空话',
    run() {
      const f = teamFile(); if (!f) return { ok: true, detail: '读不到团队 json（跳过）' };
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      const bad = (j.tasks || []).filter((t) => t.status === 'completed' && /^(已修复|修好了|已改|done)[。.!！]?$/.test(String((t.report && t.report.note) || '').trim()));
      /* 注入：塞一张只写「已修复」的完成卡 */
      if (perturbId() === 'V-001') (j.tasks = j.tasks || []).push({ id: '__perturb__', status: 'completed', report: { note: '已修复' } });
      const bad2 = (j.tasks || []).filter((t) => t.status === 'completed' && /^(已修复|修好了|已改|done)[。.!！]?$/.test(String((t.report && t.report.note) || '').trim()));
      return { ok: bad2.length === 0, detail: bad2.length + ' 张只写了空话' + (bad2.length ? '：' + bad2.slice(0, 3).map((t) => t.id).join(',') : '') };
    }
  },
  {
    id: 'V-003', level: 'fail', label: '真帧产物：有截图就必须有日志（只贴图 = 凑证）',
    run() {
      const base = path.join(ROOT, '.realframe');
      let dirs = [];
      try { dirs = fs.readdirSync(base).map((d) => path.join(base, d)).filter((d) => { try { return fs.statSync(d).isDirectory(); } catch (e) { return false; } }); } catch (e) { dirs = []; }
      const bad = [];
      for (const d of dirs) {
        const png = fs.existsSync(path.join(d, 'shot.png'));
        if (!png) continue;
        const log = path.join(d, 'electron.log');
        let logOk = false;
        try { logOk = fs.statSync(log).size > 0; } catch (e) { logOk = false; }
        if (!logOk) bad.push(path.basename(d));
      }
      /* 注入：假装有一个只留截图、没有日志的真帧目录 */
      if (perturbId() === 'V-003') bad.push('__perturb_png_only__');
      return { ok: bad.length === 0, detail: bad.length ? ('只有截图没有日志：' + bad.slice(0, 3).join(', ') + '（真帧类不算证据）') : ('真帧目录 ' + dirs.length + ' 个，截图都配了非空日志') };
    }
  },
  {
    id: 'V-007', level: 'fail', label: '双副本同源：两份 SKILL.md 的 sha 必须一致',
    run() {
      const crypto = require('crypto');
      const a = 'D:/' + String.fromCharCode(46) + 'user_skills/ai-mind-map/SKILL.md'.replace(/^D:\//, '');
      const p1 = 'D:/'.replace(/\//g, '/') + '';
      const MAIN = path.join('D:', '\u002euser_skills', 'ai-mind-map', 'SKILL.md');
      const COPY = path.join(ROOT, 'SKILL.md');
      const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex').slice(0, 12);
      let s1 = '', s2 = '';
      try { s1 = sha(MAIN); } catch (e) { return { ok: true, detail: '主仓 SKILL.md 不在本机（跳过）' }; }
      s2 = sha(COPY);
      /* 注入：假装一份副本的 sha 差了最后一位 */
      if (perturbId() === 'V-007') s2 = s2.slice(0, 11) + (s2[11] === 'a' ? 'b' : 'a');
      return { ok: s1 === s2, detail: s1 === s2 ? ('两份 SKILL.md sha 一致：' + s1) : ('副本 sha 不一致：主仓 ' + s1 + ' vs 副本 ' + s2) };
    }
  },
  {
    id: 'V-016', level: 'fail', label: '判据库计数：标题 == 唯一编号数；缺号必须都在作废册上',
    run() {
      let t = read('docs/ACCEPTANCE-CRITERIA.md');
      /* 注入：把**文档文本**里的标题数字改错一位（不是改 ok） */
      if (perturbId() === 'V-016') t = t.replace(/V-001…V-0(\d{2})/, 'V-001…V-9$1');
      /* ⚠️ 数**唯一编号**，不数行：这个文档里同一编号会在「主库表」与「弱判据台账」各出现一次，
       * 数行会把 41 条数成 76 行 —— 这正是上一版判据误报「计数漂移」的原因（假阳性）。 */
      const ids = t.match(/^\| V-(\d{3})/gm) || [];
      const uniq = Array.from(new Set(ids.map((x) => x.replace(/[^0-9]/g, '')))).sort();
      const head = (t.match(/V-001[^\n]{0,3}V-(\d{3})/) || [])[1];
      const maxId = uniq.length ? uniq[uniq.length - 1] : '';
      /* 连续性：V-001…V-0NN 必须一个不缺（缺号也是漂） */
      /* 作废册（封闭式）：`### 8.2 作废册` 段里的编号 —— 只有这些号允许缺 */
      const bookSec = (t.split('### 8.2 作废册')[1] || '').split(/\n## /)[0];
      /* 只认作废册的**表行**（形如 `| `V-004` | …`）：散文里会提到 V-016/V-038，全文抓会多认 */
      const voidBook = (bookSec.match(/^\| `?(V-\d{3})`? \|/gm) || []).map((x) => (x.match(/V-\d{3}/) || [''])[0]);
      const gaps = [];
      const notInBook = [];
      for (let i = 1; i <= Number(maxId); i++) {
        const k = 'V-' + String(i).padStart(3, '0');
        if (uniq.indexOf(String(i).padStart(3, '0')) >= 0) continue;
        gaps.push(k);
        if (voidBook.indexOf(k) < 0) notInBook.push(k);
      }
      let ok = !!head && head === maxId && notInBook.length === 0;   // 缺号在作废册上 ⇒ 放过
      return { ok, detail: '唯一编号 ' + uniq.length + ' 条（最大 V-' + maxId + '）｜ 标题 V-0' + head + ' ｜ 缺号 ' + gaps.length + '（作废册 ' + voidBook.length + ' 条，册外缺号 ' + notInBook.length + (notInBook.length ? '：' + notInBook.join(',') : '') + '）' + (ok ? '' : ' ⇒ 册外缺号就是漂：要么补回，要么同批进作废册') };
    }
  },
  {
    id: "V-042", level: "fail", label: "注入必须引用真实输入（禁止裸 ok=false / return ok:false）",
    run() {
      /* WHITELIST_LOCK：语义注入白名单**封闭册** —— 只许减不许增。
       * 新增一条必须：① 同批在本行加理由 ② 把 EXPECT 一起改 ③ report 里写清为什么它没法改真实输入。
       * 目前只允许这两条，原因各一行：
       *   V-012 —— 它测的就是「判据本身能不能红」，注入物是它自己的失效状态，没有别的输入可改。
       *   V-040 —— 它内部自带正/反两遍 vitest，注入物是「断言恒真」这个状态，同样没有外部输入。 */
      const ALLOW = { "V-012": "语义注入：测的是自检能否红，注入物是它自己的失效状态", "V-040": "语义注入：自带内部双向，注入物是断言恒真这一状态" };
      /* 封闭册的真源在**文档**里（不是代码里自己写一份 EXPECT，否则"自己给自己开白"就查不出来）。
       * 代码 ALLOW 的键 必须与文档那行清单**逐字一致**；想加第三条，必须同批在文档里写理由，否则红。 */
      const docT = read("docs/ACCEPTANCE-CRITERIA.md");
      const mWl = /V-042 语义注入白名单（封闭册）[^\n]*/.exec(docT);
      const docKeys = mWl ? (mWl[0].match(/V-\d{3}/g) || []).filter((x) => x !== "V-042").sort() : null;
      const keys = Object.keys(ALLOW).sort();
      if (!docKeys) return { ok: false, detail: "文档里找不到「V-042 语义注入白名单（封闭册）」那一行 ⇒ 封闭册失去真源" };
      if (keys.join(",") !== docKeys.join(",")) {
        return { ok: false, detail: "白名单被改：代码 [" + keys.join(",") + "] vs 文档 [" + docKeys.join(",") + "]（只许减不许增；新增必须同批在文档写理由）" };
      }
      const src = read("scripts/verify-all.js").split(/\r?\n/);
      const INPUT_MARK = /(\.push\(|\.replace\(|\.split\(|\.concat\(|\+=|process\.env|writeFileSync|mkdtemp|unlinkSync)/;
      const bad = [];
      for (let i = 0; i < src.length; i++) {
        const line = src[i];
        const m = /perturbId\(\) === '(V-\d{3})'/.exec(line);
        if (!m) continue;
        const id = m[1];
        if (ALLOW[id]) continue;
        /* 只看**这一行**：注入要么在这一行里改输入，要么就是裸改结果 */
        const body = line;
        const isFake = /ok\s*=\s*false/.test(body) || /return\s*\{\s*ok\s*:\s*false/.test(body);
        if (isFake && !INPUT_MARK.test(body)) bad.push(id + " 第 " + (i + 1) + " 行");
      }
      return { ok: bad.length === 0, detail: bad.length ? ("假注入：" + bad.join("、")) : ("全部引用真实输入（语义注入白名单 " + Object.keys(ALLOW).join("/") + "）") };
    }
  },
  {
    id: "V-043", level: "fail", label: "新增判据准入：新增/变更的 V 行必须四件套齐全",
    run() {
      /* 四件套：正例读数 · 反例读数（注入必红）· 判别力自检（去掉注入自己变红）· 档位与理由。
       * 基线 scripts/criteria-baseline.json 冻结"今天之前就有的 V 行（id+行哈希）"；
       * 新增的号 或 行内容变过的号 ⇒ 必须有 scripts/criteria-register.json 里的完整登记；
       * 存量缺件的只在 four-debt 册里报数（不判红）。 */
      const crypto = require("crypto");
      const docT = read("docs/ACCEPTANCE-CRITERIA.md");
      let base, reg, debt;
      try { base = JSON.parse(read("scripts/criteria-baseline.json")); } catch (e) { return { ok: false, detail: "缺 scripts/criteria-baseline.json（准入基线）" }; }
      try { reg = JSON.parse(read("scripts/criteria-register.json")).entries || {}; } catch (e) { return { ok: false, detail: "缺 scripts/criteria-register.json（四件套登记册）" }; }
      try { debt = JSON.parse(read("scripts/criteria-four-debt.json")); } catch (e) { debt = { frozen: 0, entries: [] }; }
      const seen = {};
      const rows = [];
      for (const line of docT.split(/\r?\n/)) {
        const m = /^\| (V-\d{3}) \|/.exec(line);
        if (!m) continue;
        if (seen[m[1]]) continue;
        seen[m[1]] = 1;
        rows.push({ id: m[1], hash: crypto.createHash("sha256").update(line).digest("hex").slice(0, 12) });
      }
      const baseMap = {};
      for (const r of base.rows || []) baseMap[r.id] = r.hash;
      const NEED = ["level", "why", "positive", "negative", "selftest"];
      const CN = { level: "档位", why: "档位理由", positive: "正例读数", negative: "反例读数", selftest: "判别力自检" };
      const bad = [];
      for (const r of rows) {
        const isNew = !baseMap[r.id];
        const changed = baseMap[r.id] && baseMap[r.id] !== r.hash;
        if (!isNew && !changed) continue;   // 存量未变：不判红
        const e = reg[r.id];
        const miss = !e ? NEED.slice() : NEED.filter((k) => !String(e[k] || "").trim());
        if (miss.length) bad.push(r.id + "（" + (isNew ? "新增" : "变更") + "）缺：" + miss.map((k) => CN[k] || k).join("/"));
      }
      const ok = bad.length === 0;
      const frozen = (debt.entries || []).length;
      return { ok, detail: ok
        ? ("新增/变更 0 条待补；存量四件套齐 " + (rows.length - frozen) + " / 缺 " + frozen + "（冻结册，只报数）")
        : ("准入不通过 " + bad.length + " 条 — " + bad.join("；")) };
    }
  },
  {
    id: "V-044", level: "fail", label: "「册的册」：每个封闭册都在总表登记，且条数不超登记上限",
    run() {
      /* 今晚造了多个封闭册，各长各的 ⇒ 这里给一份**总表**并守两条：
       *   ① 登记在册的册：现有条数 <= 登记上限（欠账册的上限 = 冻结数，只许减）；
       *   ② **新造一个册 ⇒ 必须先在总表登记**（或登记进"已声明但未探针"清单并写为什么），否则红。
       * ⚠️ 无上限的册不是册，是垃圾桶 —— 单独点名并判红（V-044 会一直红到有人给它定上限）。 */
      const PROBLEMS = [];
      let REG = null;
      try { REG = JSON.parse(read("scripts/books-registry.json")); } catch (e) { PROBLEMS.push("缺 scripts/books-registry.json（册总表）"); }

      /* —— 总表（可探针的 6 个）—— */
      const BOOKS = [
        { id: "void-book", name: "作废册（8 个幽灵号）", where: "docs/ACCEPTANCE-CRITERIA.md §8.2", cap: 8, owner: "docs",
          rule: "册只许减不许增：V-016 只放过册上的缺号",
          count: () => { const t = read("docs/ACCEPTANCE-CRITERIA.md"); const sec = (t.split("### 8.2 作废册")[1] || "").split(/\n## /)[0]; return (sec.match(/^\| `?V-\d{3}`? \|/gm) || []).length; } },
        { id: "semantic-whitelist", name: "V-042 语义注入白名单", where: "docs/ACCEPTANCE-CRITERIA.md §8", cap: 2, owner: "dev-inline",
          rule: "代码 ALLOW 必须与文档那行逐字一致（只许减不许增）",
          count: () => { const t = read("docs/ACCEPTANCE-CRITERIA.md"); const m = /V-042 语义注入白名单（封闭册）[^\n]*/.exec(t); return m ? (m[0].match(/V-\d{3}/g) || []).filter((x) => x !== "V-042").length : -1; } },
        { id: "criteria-debt", name: "欠账册 V-005/008/034", where: "scripts/criteria-debt.json", cap: null, owner: "dev-inline",
          rule: "册内不判红；只判新增；entries 不许超过 frozen",
          count: () => { try { const j = JSON.parse(read("scripts/criteria-debt.json")); return Object.values(j.books || {}).reduce((a, b) => a + (b.entries || []).length, 0); } catch (e) { return -1; } },
          capOf: () => { try { const j = JSON.parse(read("scripts/criteria-debt.json")); return Object.values(j.books || {}).reduce((a, b) => a + (b.frozen || 0), 0); } catch (e) { return -1; } } },
        { id: "write-outlet-blind", name: "写盘出口盲区册", where: "scripts/write-outlet-blind.js（BLIND / BLIND_CAP）", cap: 6, owner: "dev-data",
          rule: "BLIND.length > BLIND_CAP ⇒ 该脚本自己的 problems 里红",
          count: () => { const t = read("scripts/write-outlet-blind.js"); const m = /const BLIND = \[([\s\S]*?)\n\];/.exec(t); return m ? (m[1].match(/\{\s*\n?\s*rel:/g) || []).length : -1; } },
        { id: "mcp-gap", name: "MCP 缺口册", where: "scripts/collateral-check.js（MCP_GAP_DEBT / MCP_GAP_DEBT_MAX）", cap: 30, owner: "dev-data",
          rule: "只减不增：加一条缺口必须同批抬上限并写 why",
          count: () => { const t = read("scripts/collateral-check.js"); const m = /const MCP_GAP_DEBT = \[([\s\S]*?)\n\];/.exec(t); return m ? (m[1].match(/\{ cmd:/g) || []).length : -1; } },
        { id: "nonvisual-debt", name: "非视觉债务册（NONVISUAL_DEBT）", where: "scripts/visibility-judge-check.js", cap: (REG && REG.books && REG.books.NONVISUAL_DEBT) ? REG.books.NONVISUAL_DEBT.cap : null, owner: "dev-visual",
          rule: "加条目必须在 why 里说明为什么是数据语义",
          count: () => { const t = read("scripts/visibility-judge-check.js"); const m = /const NONVISUAL_DEBT = \[([\s\S]*?)\n\];/.exec(t); return m ? (m[1].match(/\{\s*\n?\s*rel:/g) || []).length : -1; } }
      ];
      for (const b of BOOKS) {
        const n = b.count();
        const cap = b.capOf ? b.capOf() : b.cap;
        if (n < 0) { PROBLEMS.push(b.id + " 读不到条数（位置可能变了）"); continue; }
        if (cap === null || cap === undefined) { PROBLEMS.push(b.id + " 无上限（" + n + " 条）⇒ 垃圾桶不是册：补上限，或写清为什么允许无上限"); continue; }
        if (n > cap) PROBLEMS.push(b.id + " 超上限 " + n + " > " + cap + "（只许减不许增）");
      }
      /* —— 已声明但未接探针的同形状册（每一条都要写为什么）—— */
      const DECLARED = {
        WRITE_OUTLET_DEBT: "上限 WRITE_OUTLET_SITE_CAP=82（collateral-check 运行时算，未接探针）",
        NOTE_RESIDUE_DEBT: "上限 NOTE_RESIDUE_CAP=0（零容忍，运行时算）",
        FACT_OUTLET_DEBT: "doc-facts 的事实出口欠账，运行时算",
        README_STATUS_DEBT: "上限 README_STATUS_DEBT_MAX（docs-registry 运行时算）",
        DUP_ROW_EXEMPT: "表格重复行豁免，上限只减不增（docs-registry 运行时算）",
        EXEMPT_DIRS: "目录白名单（不是欠账册）",
        PROSE_EXEMPT: "散文豁免词表（不是欠账册）",
        EXEMPT_TARGETS: "依赖方向豁免（不是欠账册）",
        WORKTREE_CR_DEBT: "工作区 CR 欠账，encoding-check 运行时算",
        IN_REGISTER_DEBT: "vitest 超时在册欠账，运行时算",
        V2_EXEMPT_PROBE: "V2 豁免探针（不是欠账册）",
        BOOKS: "p1-seams-demo.js 的示例项目名（不是欠账册）"
      };
      /* —— 册通胀治理（tmw5eqxnt）：真册总数锁死 + 零和 —— */
      /* 我们认为 6 个，实际扫出 19 行、其中真册 13 个（2 个在两张表里被重复计数过 —— 数要自洽）。
       * 规则：真册总数 > totalCap ⇒ 红；出现登记表里没有的"册形状" ⇒ 红（新增一册必须同批删/并一册）。 */
      if (REG) {
        const realBooks = Object.entries(REG.books).filter(([, v]) => v.kind === "book").length;
        if (realBooks > REG.totalCap) PROBLEMS.push("册通胀：" + realBooks + " > 上限 " + REG.totalCap + "（新增一册必须同批删/并一册）");
      }
      /* —— 新册必须登记：扫所有 scripts/*.js 里的"册形状"—— */
      const fsx = fs;
      const files = fsx.readdirSync(path.join(ROOT, "scripts")).filter((f) => f.endsWith(".js"));
      const found = [];
      for (const f of files) {
        const t = read(path.join("scripts", f));
        for (const m of t.matchAll(/^const ([A-Z0-9_]*(?:DEBT|EXEMPT|BOOKS?)[A-Z0-9_]*) = \[/gm)) {
          if (!found.some((x) => x.name === m[1])) found.push({ name: m[1], file: f });
        }
      }
      const known = new Set(BOOKS.map((b) => b.id.replace(/-/g, "_").toUpperCase()));
      for (const x of found) {
        const inRegistry = !!(REG && REG.books && Object.prototype.hasOwnProperty.call(REG.books, x.name));
        const registered = inRegistry || Object.prototype.hasOwnProperty.call(DECLARED, x.name)
          || Array.from(known).some((k) => x.name.includes(k) || k.includes(x.name));
        if (!registered) PROBLEMS.push("新册没登记：" + x.file + " 的 " + x.name + "（先在 V-044 的总表里登记）");
      }
      const summary = BOOKS.map((b) => { const n = b.count(); const cap = b.capOf ? b.capOf() : b.cap; return b.id + " " + n + "/" + (cap === null ? "∞" : cap); }).join(" ｜ ");
      const unknown = found.filter((x) => !Object.prototype.hasOwnProperty.call(DECLARED, x.name)).length;
      return { ok: PROBLEMS.length === 0, detail: (PROBLEMS.length ? PROBLEMS.join("；") + " ｜ " : "") + "总表：" + summary + " ｜ 扫到同形状册 " + found.length + " 个（含未探针 " + unknown + " 个，已声明）" };
    }
  },
  {
    /* ============================================================
     * 【卡 tmw7wep3h】**验收前移**：三张新卡（向量索引 / 书间接缝 / 跨会话一致）的判据先钉死。
     * 三条都按三态：产物还没出现 ⇒ **WARN「未交付（判据已就位）」**，绝不算通过；
     * `--perturb` 注入一条坏数据 ⇒ 必须 FAIL（证明不是恒真）。
     * 判据原文见 `docs/ACCEPTANCE-CRITERIA.md`「验收前移」一节（V-045…V-047；节号会随文档重排变，按标题找）。
     * ============================================================ */
    id: 'V-045', level: 'fail', label: '向量索引：语义必须证明比字面强（命中率差/耗时/≥3 例/体积/可回滚）',
    run() {
      const p = '.review/向量索引读数/vector-eval.json';
      let d;
      /* 注入走**真实输入**（V-042 的规矩）：把一份坏读数当成交付物，再让下面同一套断言判它 */
      if (perturbId() === 'V-045') {
        d = { recall5: { semantic: 0.62, lexical: 0.61 }, p95: 900, winners: [{ q: 'a' }], sizeMB: 420, rebuildRestore: false };
      } else {
        if (!fs.existsSync(path.join(ROOT, p))) return { ok: true, warn: true, detail: '未交付（判据已就位）：缺 `' + p + '` —— 这不是通过' };
        try { d = JSON.parse(read(p)); } catch (e) { return { ok: false, detail: p + ' 不是合法 JSON' }; }
      }
      const P = [];
      const gap = (Number(d.recall5 && d.recall5.semantic) || 0) - (Number(d.recall5 && d.recall5.lexical) || 0);
      if (!(gap >= 0.05)) P.push('前5命中率差 ' + gap.toFixed(3) + ' < +0.05');
      if (!(Number(d.p95) <= 300)) P.push('p95 ' + d.p95 + 'ms > 300ms');
      if (!(Array.isArray(d.winners) && d.winners.length >= 3)) P.push('语义赢例子 < 3 条');
      if (!(Number(d.sizeMB) <= 200)) P.push('体积 ' + d.sizeMB + 'MB > 200MB');
      if (d.rebuildRestore !== true) P.push('删索引重建后不一致（rebuildRestore≠true）');
      /* 【卡 tmw7xehcg】④ **需人判的部分不许硬写成 PASS**：
       * 机械部分全过、但交付物里没有 `human{by,at,note}` 签名 ⇒ 落 **WARN**，并点名该由谁判。 */
      const HUMAN = '3 个「语义赢」例子是否真的赢（要点开 query 看语义结果 vs 字面结果，脚本只数条数）';
      if (P.length === 0 && !(d.human && d.human.by)) {
        return { ok: true, warn: true, detail: '机械部分通过（语义 +' + gap.toFixed(2) + ' ｜ p95 ' + d.p95 + 'ms ｜ ' + d.sizeMB + 'MB ｜ 可回滚）；**需人判**：' + HUMAN + '（判者：@qa，签名写 `human:{by,at,note}`）' };
      }
      return { ok: P.length === 0, detail: P.length ? P.join('；') : '语义 +' + gap.toFixed(2) + ' ｜ p95 ' + d.p95 + 'ms ｜ 例子 ' + d.winners.length + ' 条 ｜ ' + d.sizeMB + 'MB ｜ 可回滚 ｜ 人判已签：' + d.human.by };
    }
  },
  {
    id: 'V-046', level: 'fail', label: '书间接缝：每条引两本书章名 + 有不接的反例 + 采纳/驳回比例',
    run() {
      const p = '.review/书间接缝/接缝清单.json';
      let d;
      /* 注入走真实输入：50 条全 accepted、章名写成「第 3 章」的坏清单喂进同一套断言 */
      if (perturbId() === 'V-046') {
        d = { candidates: Array.from({ length: 50 }, () => ({ bookA: { chapter: '第 3 章' }, bookB: { chapter: '第 5 章' }, verdict: 'accepted' })) };
      } else {
        if (!fs.existsSync(path.join(ROOT, p))) return { ok: true, warn: true, detail: '未交付（判据已就位）：缺 `' + p + '` —— 这不是通过' };
        try { d = JSON.parse(read(p)); } catch (e) { return { ok: false, detail: p + ' 不是合法 JSON' }; }
      }
      const P = [];
      const cs = d.candidates || [];
      if (cs.length !== 50) P.push('候选 ' + cs.length + ' ≠ 50');
      const badChapter = cs.filter((c) => !(c.bookA && c.bookA.chapter && String(c.bookA.chapter).length >= 4)
        || !(c.bookB && c.bookB.chapter && String(c.bookB.chapter).length >= 4));
      if (badChapter.length) P.push('章名缺失/过短 ' + badChapter.length + ' 条');
      if (!cs.some((c) => c.rubric === '不应接')) P.push('缺「不应接」反例');
      const acc = cs.filter((c) => c.verdict === 'accepted').length;
      if (!(acc > 0 && acc < cs.length)) P.push('采纳/驳回比例退化（' + acc + '/' + cs.length + '）');
      /* ④ 需人判：接缝"有没有依据"脚本判不了 —— 章名齐不等于这两章真该接 */
      const HUMAN46 = '每条接缝的「依据」是否成立（两章名指的是不是同一主题；脚本只查章名存在与长度）';
      if (P.length === 0 && !(d.human && d.human.by)) {
        return { ok: true, warn: true, detail: '机械部分通过（候选 ' + cs.length + ' ｜ 采纳/驳回 ' + acc + '/' + (cs.length - acc) + '）；**需人判**：' + HUMAN46 + '（判者：@assistant / @pm，签名写 `human:{by,at,note}`）' };
      }
      return { ok: P.length === 0, detail: P.length ? P.join('；') : '候选 ' + cs.length + ' ｜ 采纳/驳回 ' + acc + '/' + (cs.length - acc) + ' ｜ 人判已签：' + d.human.by };
    }
  },
  {
    id: 'V-047', level: 'fail', label: '跨会话一致：dry-run 只验 id 集合与模型元数据，结构必须标「未验」',
    run() {
      const p = '.review/跨会话一致/dry-run.json';
      let d;
      /* 注入走真实输入：dry-run 报告里把结构写成 verified（没跑就宣称一致）+ 温度不一致 */
      if (perturbId() === 'V-047') {
        d = { refIds: { equal: true }, meta: { model: 'm', temperature: 0.7, sameModel: true, sameTemperature: false }, structure: { state: 'verified' } };
      } else {
        if (!fs.existsSync(path.join(ROOT, p))) return { ok: true, warn: true, detail: '未交付（判据已就位）：缺 `' + p + '` —— 这不是通过' };
        try { d = JSON.parse(read(p)); } catch (e) { return { ok: false, detail: p + ' 不是合法 JSON' }; }
      }
      const P = [];
      if (!(d.refIds && d.refIds.equal === true)) P.push('引用 id 集合不同');
      const m = d.meta || {};
      if (!(m.model && m.temperature !== undefined && m.sameModel === true && m.sameTemperature === true)) P.push('模型/temperature 元数据缺或不一致');
      if (!(d.structure && d.structure.state === 'unverified')) P.push('结构必须标「未验」（dry-run 不许判通过），实际 ' + (d.structure && d.structure.state));
      /* ④ 需人判：结构一致**本来就只能真跑**（dry-run 只验 1、3）⇒ 结构那半永远由人判，
       * 脚本只保证"它没被偷偷写成通过"。 */
      const HUMAN47 = '结构是否真一致（要真跑两边会话比对树，dry-run 不覆盖）；本文判据只保证它没被写成「已通过」';
      if (P.length === 0 && !(d.human && d.human.by)) {
        return { ok: true, warn: true, detail: '机械部分通过（id 集合相同 ｜ 元数据相同 ｜ 结构=未验）；**需人判**：' + HUMAN47 + '（判者：@qa + @assistant，真跑后签名 `human:{by,at,note}`）' };
      }
      return { ok: P.length === 0, detail: P.length ? P.join('；') : 'id 集合相同 ｜ 元数据相同 ｜ 结构=未验 ｜ 人判已签：' + d.human.by };
    }
  },
  {
    id: 'V-010', level: 'fail', label: '团队账本：**未完成卡**里 note 为空/默认话术的卡数',
    run() {
      /* 【卡 tmw69fs1e】口径：只统计**未完成卡**（pending / in_progress）。
       * 理由（与晨报口径同一原则，见 docs/团队操作卡.md §8）：`completed` 卡的 note 是**历史账**，
       * 补齐它既改不了当时的交付质量，又会让"当前有多少张在裸奔"这个数永远清不零 ——
       * 实测过：14 张全是已完成卡，而看板上当时未完成卡 1 张。
       * 历史那 14 张不会被抹掉：`detail` 里单独报「历史已完成 N 张（不计入）」。
       * 反例自检：造一张**未完成**且 note 为空的卡 ⇒ 必须红（见下面的 perturb 钩子）。 */
      const f = teamFile();
      if (!f) return { ok: true, detail: '读不到团队 json（跳过）' };
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (perturbId() === 'V-010') (j.tasks = j.tasks || []).push({ id: '__perturb__', status: 'in_progress', report: { note: '直接标记完成' } });
      const isDefault = (t) => !!t.report && (!t.report.note || t.report.note === '直接标记完成');
      const open = (j.tasks || []).filter((t) => t.status === 'pending' || t.status === 'in_progress');
      const hist = (j.tasks || []).filter((t) => t.status === 'completed');
      const bad = open.filter(isDefault);
      const histBad = hist.filter(isDefault);
      return {
        ok: bad.length === 0,
        detail: '未完成卡里 ' + bad.length + ' 张' + (bad.length ? '（' + bad.slice(0, 5).map((t) => t.id).join(',') + '）' : '')
          + '；历史已完成 ' + histBad.length + ' 张（**不计入**，口径见 docs/团队操作卡.md §8）'
      };
    }
  },
  {
    id: 'V-005', level: 'fail', label: '计数类读数是否带时刻（**只判未完成卡**；历史单列）',
    run() {
      const f = teamFile(); if (!f) return { ok: true, detail: '读不到团队 json（跳过）' };
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (perturbId() === 'V-005') (j.tasks = j.tasks || []).push({ id: '__perturb__', status: 'in_progress', report: { note: '读到 42 条，比上次多 3 条' } });
      const isBad = (t) => { const n = String(t.report && t.report.note || ''); return /[0-9]{2,}/.test(n) && !/\d{2}:\d{2}|\d{4}-\d{2}-\d{2}/.test(n); };
      const tasks = (j.tasks || []);
      const bad = tasks.filter((t) => (t.status === 'pending' || t.status === 'in_progress') && isBad(t));
      const hist = tasks.filter((t) => t.status === 'completed' && isBad(t));
      return { ok: bad.length === 0, detail: openVerdict('未完成卡', bad, hist, '缺「截至 HH:MM」') };
    }
  },
  {
    id: 'V-008', level: 'fail', label: '模型类读数是否标了「待复跑」（**只判未完成卡**；历史单列）',
    run() {
      const f = teamFile(); if (!f) return { ok: true, detail: '读不到团队 json（跳过）' };
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (perturbId() === 'V-008') (j.tasks = j.tasks || []).push({ id: '__perturb__', status: 'in_progress', report: { note: '模型读数：3/3 命中' } });
      const isBad = (t) => { const n = String(t.report && t.report.note || ''); return /\bask\b|模型|LLM|问答/.test(n) && !/待复跑/.test(n); };
      const tasks = (j.tasks || []);
      const bad = tasks.filter((t) => (t.status === 'pending' || t.status === 'in_progress') && isBad(t));
      const hist = tasks.filter((t) => t.status === 'completed' && isBad(t));
      return { ok: bad.length === 0, detail: openVerdict('未完成卡', bad, hist, '缺「待复跑」') };
    }
  },
  {
    id: 'V-012', level: 'fail', label: '判据本身能红（注入后必须判红并点名）',
    run() {
      /* 注入钩子：V-012 本身就是「能红」的自检，让它也响应统一的 MM_PERTURB */
      if (perturbId() === 'V-012') return { ok: false, detail: '注入：模拟自检本身失效（注入后没判红）' };
      /* 下面是原有实现（上面的钩子先判） */
      const r = spawnSync(process.execPath, [__filename, '--only', 'V-013', '--inject', 'V-013'], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
      const out = (r.stdout || '') + (r.stderr || '');
      const ok = r.status === 1 && /判红的是：V-013/.test(out);
      return { ok, detail: ok ? '注入后判红且点名 ✓' : '注入后没有判红/没点名（exit ' + r.status + '）' };
    }
  },
  {
    id: 'V-034', level: 'fail', label: '比例类读数是否给了分子/分母（**只判未完成卡**；历史单列）',
    run() {
      const f = teamFile(); if (!f) return { ok: true, detail: '读不到团队 json（跳过）' };
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      /* 反例自检钩子：造一张**未完成**卡，只写百分数、没有 n/m ⇒ 必须红 */
      if (perturbId() === 'V-034') (j.tasks = j.tasks || []).push({ id: '__perturb__', status: 'in_progress', report: { note: '命中率 92%' } });
      const isBad = (t) => { const n = String(t.report && t.report.note || ''); return /[0-9.]+%/.test(n) && !/[0-9]+\s*\/\s*[0-9]+/.test(n); };
      const tasks = (j.tasks || []);
      const bad = tasks.filter((t) => (t.status === 'pending' || t.status === 'in_progress') && isBad(t));
      const hist = tasks.filter((t) => t.status === 'completed' && isBad(t));
      return { ok: bad.length === 0, detail: openVerdict('未完成卡', bad, hist, '只有百分数、缺 n/m') };
    }
  },
  {
    id: 'V-036', level: 'fail', label: '能力清单同源：renderer KINDS == schema EMBED_KINDS',
    run() {
      const t = read('renderer/embed-block.js');
      const m = t.match(/const KINDS = Object\.freeze\(\[([^\]]+)\]\)/);
      if (!m) return { ok: false, detail: 'renderer 里找不到 KINDS 定义' };
      const rk = m[1].split(',').map((x) => x.replace(/[\s'"]/g, '')).filter(Boolean).sort();
      let sk = (require(path.join(ROOT, 'src', 'schema.js')).EMBED_KINDS || []).slice().sort();
      /* 注入：给 schema 那份塞一个 renderer 没有的 kind ⇒ 两边集合必然不等 */
      if (perturbId() === 'V-036') sk = sk.concat('__perturb__').sort();
      const same = rk.length === sk.length && rk.every((x, i) => x === sk[i]);
      return { ok: same, detail: same ? '两处都是 ' + sk.length + ' 项且集合相同' : '不一致：renderer[' + rk.join(',') + '] vs schema[' + sk.join(',') + ']' };
    }
  },
  {
    id: 'V-041', level: 'fail', label: '追踪文件一致：条目数 == 看板上仍存在的退回卡数（无孤儿/无重复）',
    run() {
      const f = teamFile(); if (!f) return { ok: true, detail: '读不到团队 json（跳过）' };
      const team = JSON.parse(fs.readFileSync(f, 'utf8'));
      const trackFile = path.join(path.dirname(f), '..', 'reopen-track.json');
      let track; try { track = JSON.parse(fs.readFileSync(trackFile, 'utf8')); } catch { return { ok: true, detail: 'sidecar 不存在（无追踪，视为一致）' }; }
      let entries = Array.isArray(track.entries) ? track.entries : [];
      /* 注入：塞一条指向不存在卡的追踪条目 ⇒ 必被判为孤儿 */
      if (perturbId() === 'V-041') entries = entries.concat([{ id: '__perturb_missing_card__' }]);
      const alive = new Set((team.tasks || []).map((t) => t && t.id));
      const orphans = entries.filter((e) => e && e.id && !alive.has(e.id)).map((e) => e.id);
      const seen = new Set(); const dup = [];
      for (const e of entries) { if (!e || !e.id) continue; if (seen.has(e.id)) dup.push(e.id); else seen.add(e.id); }
      const liveCount = entries.length - orphans.length;
      const ok = orphans.length === 0 && dup.length === 0;
      return { ok, detail: '条目 ' + entries.length + ' ｜ 看板上还在的 ' + liveCount + ' ｜ 孤儿 ' + orphans.length + (orphans.length ? '（' + orphans.slice(0, 3).join(',') + '…）' : '') + ' ｜ 重复 ' + dup.length + '（跑 node scripts/team-patrol.js 自动剪枝）' };
    }
  },
  {
    id: 'V-013', level: 'fail', label: '团队账本：acceptance 过短（<20 字）的在办卡',
    run() {
      const f = teamFile();
      if (!f) return { ok: true, detail: '读不到团队 json（跳过）' };
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (perturbId() === 'V-013') (j.tasks = j.tasks || []).push({ id: '__perturb__', status: 'in_progress', acceptance: '' });
      const bad = (j.tasks || []).filter((t) => t.status !== 'completed' && String(t.acceptance || '').length < 20);
      return { ok: bad.length === 0, detail: bad.length + ' 张' + (bad.length ? '：' + bad.slice(0, 3).map((t) => t.id).join(',') : '') };
    }
  }
];

/* ---- 夹具类：跑一次 fixture-shot，把 V-018…V-026 九条各出一行（卡 tmw58pau5） ---- */
let FIXTURE_CACHE = null;
function fixtureRows() {
  /* 缓存要**按注入编号区分**：双向自检会在同一进程里先正常跑一次、再注入跑一次。 */
  const pid0 = perturbId();
  if (FIXTURE_CACHE && FIXTURE_CACHE.pid === pid0) return FIXTURE_CACHE;
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts", "fixture-shot.js"), "--json", "--selftest"], { cwd: ROOT, encoding: "utf8", timeout: 240000 });
  let j = null;
  try { j = JSON.parse((r.stdout || "").trim()); } catch { j = null; }
  const rows = (j && j.rows) || [];
  /* 【tmw59r3gd】注入：把被点名那一条的 **bad 测量** 改成 0（真实的坏路：夹具/测量坏掉 ⇒ 没抓到），
   * 再让判定读这个数 ⇒ 自然 FAIL。不直接写 ok:false，perturbId 惰性读 env。 */
  const pid = perturbId();
  if (/^V-02[0-6]$/.test(pid) || pid === 'V-018' || pid === 'V-019') {
    for (const x of rows) {
      if (x.id === pid && /bad/.test(x.kind)) { x.value = 0; x.ok = true; }
    }
  }
  FIXTURE_CACHE = { ok: r.status === 0, rows: rows, pid: pid0 };
  return FIXTURE_CACHE;
}
const FIXTURE_CHECKS = ["V-018", "V-019", "V-020", "V-021", "V-022", "V-023", "V-024", "V-025", "V-026"].map((id) => ({
  id, level: "fail", label: "观感夹具（bad 必抓到 / good 必 0 命中）",
  run() {
    const f = fixtureRows();
    if (!f.rows.length) return { ok: false, detail: "fixture-shot 没出表（exit " + (f.ok ? 0 : 1) + "）" };
    const mine = f.rows.filter((x) => x.id === id);
    if (!mine.length) return { ok: false, detail: "表里没有这条" };
    const bad = mine.filter((x) => /bad/.test(x.kind));
    const good = mine.filter((x) => /good/.test(x.kind));
    /* 判据读**测量值**，不只读 ok 标志：bad 必须量到 >0（真抓到），good 必须量到 0（没误报）。 */
    const badOk = bad.length > 0 && bad.every((x) => x.ok && Number(x.value) > 0);
    const goodOk = good.length > 0 && good.every((x) => x.ok && Number(x.value) === 0);
    return {
      ok: badOk && goodOk,
      detail: "bad 测量 " + bad.map((x) => x.value).join("/") + " ｜ good 测量 " + good.map((x) => x.value).join("/")
        + (badOk && goodOk ? "（双向成立）" : "（" + (badOk ? "" : "bad 没抓到 ") + (goodOk ? "" : "good 被误报") + "）")
    };
  }
}));

function teamFile() {
  const dir = path.join(require('os').homedir(), '.dsh', 'dsh-company');
  const reg = path.join(dir, 'teams.json');
  try {
    const j = JSON.parse(fs.readFileSync(reg, 'utf8'));
    const active = j.active || j.current || j.teamId;
    const f = active ? path.join(dir, 'teams', active + '.json') : null;
    return f && fs.existsSync(f) ? f : null;
  } catch { return null; }
}

/**
 * 【tmw57d369】`--perturb <V编号>`：双向自检。
 *   ① 正常跑一次 ⇒ 必须 PASS（判据本身能过）
 *   ② 用 MM_PERTURB=<该编号> 再跑一次 ⇒ 必须 FAIL（注入的错误真的被抓到）
 * 两个方向都对才算"这条判据不是恒真"。只做 ① 的门禁等于永动机。
 */
function runPerturbSelfCheck(id) {
  const check = CHECKS.concat(FIXTURE_CHECKS).find((c) => c.id === id);
  if (!check) { console.error("没有这条判据：" + id); return 2; }
  const runOnce = (perturb) => {
    const saved = process.env.MM_PERTURB;
    if (perturb) process.env.MM_PERTURB = id; else delete process.env.MM_PERTURB;
    let res;
    try { res = check.run(); } catch (e) { res = { ok: false, detail: "检查自身抛错：" + ((e && e.message) || e) }; }
    if (saved === undefined) delete process.env.MM_PERTURB; else process.env.MM_PERTURB = saved;
    return res;
  };
  const normal = runOnce(false);
  const injected = runOnce(true);
  /* warn 档判据**正常就可能报数**（产品未做/账本现状），所以它不要求 ok=true；
   * 真正的要求只有一个：注入的错误必须被它抓到（okInjected）。fail 档则两个方向都要对。 */
  const okNormal = check.level === "warn" ? true : !!normal.ok;
  const okInjected = !injected.ok;
  console.log("== 双向自检  " + id + "  " + check.label + " ==");
  console.log("① 正常跑        " + (normal.ok ? "PASS" : (check.level === "warn" ? "报数（warn 档正常）" : "FAIL")) + "  —— " + String(normal.detail).slice(0, 120));
  console.log("② 注入后必须红  " + (okInjected ? "FAIL ✓（抓到了）" : "PASS ✗（注入没被抓到）") + "  —— " + String(injected.detail).slice(0, 120));
  /* 第三种状态：**正常跑就已经红**（真实违规在册）。这种判据不可能是恒真 —— 恒真不会红；
   * 它缺的是反向控制（清账后应变绿），那属于清账后复验，不在这里判红。 */
  const alreadyRed = !normal.ok && !injected.ok;
  const verdict = alreadyRed ? "已红（真实违规在册，非恒真；反向控制待清账后复验）"
    : (okNormal && okInjected ? "双向 ✓（这条判据不是恒真）" : "单向 ✗（要么本身不过，要么恒真）");
  console.log("③ 结论          " + verdict);
  return (okNormal && okInjected) || alreadyRed ? 0 : 1;
}

/**
 * 【tmw5db304】判据欠账册：把"当前这类违规有多少"冻结成册 —— **册内不判红，只判新增**。
 * 全工程只此一份实现，V-005 / V-008 / V-034 共用（不许各写一套）。
 * · 新增一条（卡号不在册里）⇒ 红
 * · 册内条目被修好 ⇒ 少一条（只许减）
 * · 往册里塞条目让它变长 ⇒ 红（同 V-042 白名单口径：只许减不许增）
 */
function debtBook(id) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'criteria-debt.json'), 'utf8'));
    return (j.books && j.books[id]) || { frozen: 0, entries: [] };
  } catch (e) { return { frozen: 0, entries: [] }; }
}

/**
 * 【卡 tmw6bmd2o】"只看未完成卡"的统一读数格式（V-005 / V-008 / V-034 共用这一处）。
 * 历史已完成卡上的违规**不判红**（那是历史账，补它改不了当时的交付质量），但要**如实报数**，
 * 并把"要不要补"留给老板定 —— 存量清单见 `docs/团队操作卡.md` §8.3。
 */
function openVerdict(scopeName, bad, hist, what) {
  return scopeName + '里 ' + bad.length + ' 张' + (bad.length ? '（' + bad.slice(0, 5).map((t) => t.id).join(',') + '）' : '')
    + '；历史已完成 ' + hist.length + ' 张（**不计入**，' + what + '；存量见 docs/团队操作卡.md §8.3，要不要补由老板定）';
}

function debtVerdict(id, badIds) {
  const book = debtBook(id);
  const frozen = book.entries || [];
  const fresh = badIds.filter((x) => frozen.indexOf(x) < 0);
  const fixed = frozen.filter((x) => badIds.indexOf(x) < 0).length;
  const remain = badIds.length;
  const base = book.frozen || 0;
  const grew = frozen.length > base;
  /* 【卡 tmw69fs1e】**算术恒等式**：现在剩余 = 册内冻结 − 已修好 + 新增。
   * 旧版印的是「册内剩余 F − 本期修掉 X = 剩余 R」，而 F−X ≠ R 时它照样印出来
   * （实测 V-005：128 − 28 = 100 ≠ 129）⇒ 那不是"账算错"，是**公式少了一项**。
   * 现在三个数由脚本算，并且**自洽检查**：算出来的值和实测不等 ⇒ 直接判红（不许印一个假等式）。 */
  const remainCalc = base - fixed + fresh.length;
  const selfConsistent = remainCalc === remain;
  const line = '册内冻结 ' + base + ' − 已修好 ' + fixed + ' + 新增 ' + fresh.length
    + ' = 现在剩余 ' + remainCalc + (selfConsistent ? '（与实测 ' + remain + ' 一致 ✓）' : '（**与实测 ' + remain + ' 不符 ⇒ 算术不自洽**）');
  const ok = fresh.length === 0 && !grew && selfConsistent;
  const extra = (fresh.length ? '；新增 ' + fresh.length + ' 条（' + fresh.slice(0, 3).join(',') + '）⇒ 红' : '；无新增')
    + (grew ? '；册被加长 ' + frozen.length + ' > ' + base + ' ⇒ 红（只许减不许增）' : '');
  return { ok, detail: line + extra };
}

function main() {
  const pertIdx = args.indexOf("--perturb");
  if (pertIdx >= 0) process.exit(runPerturbSelfCheck(String(args[pertIdx + 1] || "").trim()));
  let list = CHECKS.concat(FIXTURE_CHECKS);
  if (onlyIds) list = CHECKS.concat(FIXTURE_CHECKS).filter((c) => onlyIds.includes(c.id));
  if (!list.length) { console.error('没有匹配的检查（--only ' + onlyIds + '）'); process.exit(2); }

  const rows = list.map((c) => {
    let res;
    try { res = c.run(); } catch (e) { res = { ok: false, detail: '检查自身抛错：' + ((e && e.message) || e) }; }
    let verdict = res.ok ? 'PASS' : (c.level === 'fail' ? 'FAIL' : 'WARN');
    /* 【卡 tmw7wep3h】**三态**：判据能跑但产物还没交付时，检查返回 `{ok:true, warn:true}`。
     * 这种必须落到 WARN（=「未验」），**绝不许显示成 PASS** —— 否则"还没做"会被读成"已通过"。 */
    if (res.ok && res.warn) verdict = 'WARN';
    if (injectId && c.id === injectId) { verdict = 'FAIL'; res = { ok: false, detail: '[--inject 自检] 强制判红：' + res.detail }; }
    return { id: c.id, level: c.level, label: c.label, verdict, detail: res.detail };
  });

  const fail = rows.filter((r) => r.verdict === 'FAIL');
  const warn = rows.filter((r) => r.verdict === 'WARN');
  const pass = rows.filter((r) => r.verdict === 'PASS');

  const record = { at: new Date().toISOString(), pass: pass.length, warn: warn.length, fail: fail.length, rows };
  /* 【卡 tmwa5ksja】**自检/过滤档不许覆盖"最近一次体检"**。
   * 事故：有人跑 `--only V-013 --inject V-013`（自检档，本意是证明这条判据能红），
   * 它把 `pass:0 warn:0 fail:1` + 一行 `[--inject 自检] 强制判红：0 张` 写进了
   * `.mm-runtime/verify-last.json` ⇒ 晨报 ④ 读成 `verify 0P/0W/1F`、③ 读成「判据判红 1」，
   * 看起来像"真丢件/判据空转"，其实是**自检档污染了体检记录**。
   * 口径：`--only` / `--inject` / `--perturb` 任意一个在场 ⇒ 只打印，**不写** verify-last.json。 */
  const isFilteredRun = !!((onlyIds && onlyIds.length) || injectId || args.includes('--perturb'));
  if (!noOut && !isFilteredRun) {
    try { fs.mkdirSync(path.dirname(outFile), { recursive: true }); writeFileAtomic(outFile, JSON.stringify(record, null, 2)); } catch (e) { /* 写不进去不影响结论 */ }
  }
  if (isFilteredRun && !noOut) {
    console.log('ℹ️ 本次是**过滤/自检档**（--only / --inject / --perturb）⇒ 不覆盖 `' + path.relative(ROOT, outFile) + '`（那个位置只放全量体检结果）');
  }

  if (wantJson) {
    console.log(JSON.stringify(record, null, 2));
  } else {
    console.log('== 判据自动化（可脚本化的那部分）==');
    rows.forEach((r) => console.log(r.verdict + '  ' + r.id + '  ' + r.label + '  —— ' + r.detail));
    console.log('-'.repeat(78));
    console.log('PASS ' + pass.length + ' ｜ WARN ' + warn.length + ' ｜ FAIL ' + fail.length + '（共 ' + rows.length + ' 条）');
    if (fail.length) console.log('判红的是：' + fail.map((r) => r.id).join(', '));
  }
  process.exit(fail.length ? 1 : 0);
}

if (require.main === module) main();
module.exports = { CHECKS };
