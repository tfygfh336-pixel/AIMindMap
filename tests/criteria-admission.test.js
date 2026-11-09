/* ============================================================
 * 判据准入的四件套不变量（卡 tmw5dnv3v · 双跑器版）
 * ------------------------------------------------------------
 * 这条测试守的是「准入机制本身没坏」：
 *   · 基线/登记册/冻结册 三个文件都在，且 **齐 + 缺 == 库里的唯一编号数**
 *   · 登记册里每条字段齐全（档位/理由/正例/反例/自检），不许有空串
 *   · 判据 V-043 真的在 verify-all 里（否则"准入"是一句空话）
 *
 * 双跑器：主仓用 `node --test`，副本用 `npx vitest run` —— 同一份文件两边都能跑。
 *   判定：`node --test` 在子进程里设 NODE_TEST_CONTEXT；vitest 不设。
 *   断言用本文件自带的 must/eq（不依赖 expect），两边行为逐字一致。
 * ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

/* 极简断言（两个跑器共用，抛错即失败） */
const must = (cond, msg) => { if (!cond) throw new Error(msg); };
const eq = (a, b, msg) => must(a === b, msg + '：期望 ' + b + '，实际 ' + a);

const base = readJson('scripts/criteria-baseline.json');
const reg = readJson('scripts/criteria-register.json');
const debt = readJson('scripts/criteria-four-debt.json');
const doc = fs.readFileSync(path.join(ROOT, 'docs', 'ACCEPTANCE-CRITERIA.md'), 'utf8');
const ids = [...new Set((doc.match(/^\| (V-\d{3}) \|/gm) || []).map((x) => (/V-\d{3}/.exec(x) || [''])[0]))];
const verifySrc = fs.readFileSync(path.join(ROOT, 'scripts', 'verify-all.js'), 'utf8');

const CHECKS = [
  ['基线冻结的 V 行数与库里唯一编号数一致', () => {
    eq(ids.length, 47, '库里唯一编号数');
    eq(base.rows.length, ids.length, '基线行数');
  }],
  ['四件套齐 + 缺 == 47（数字自洽，不许漏号）', () => {
    const withAll = Object.keys(reg.entries).filter((id) => ids.includes(id)).length;
    const missing = debt.entries.length;
    eq(withAll + missing, ids.length, '齐+缺');
  }],
  ['登记册每条字段齐全且非空（档位/理由/正例/反例/自检）', () => {
    for (const [id, e] of Object.entries(reg.entries)) {
      for (const k of ['level', 'why', 'positive', 'negative', 'selftest']) {
        must(String(e[k] || '').trim() !== '', id + ' 缺 ' + k);
      }
      must(['fail', 'warn'].includes(e.level), id + ' 的档位只能是 fail/warn，实际 ' + e.level);
    }
  }],
  ['V-043 真的在 verify-all 里（准入不是一句空话）', () => {
    must(verifySrc.includes('id: "V-043"'), 'verify-all.js 里找不到 V-043');
  }]
];

if (process.env.NODE_TEST_CONTEXT) {
  const { test } = await import('node:test');
  for (const [name, fn] of CHECKS) test(name, () => fn());
} else {
  const { describe, it } = await import('vitest');
  describe('判据准入：四件套不变量', () => {
    for (const [name, fn] of CHECKS) it(name, () => fn());
  });
}
