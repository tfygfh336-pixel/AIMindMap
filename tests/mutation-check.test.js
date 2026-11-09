/* ============================================================
 * tests/mutation-check.test.js —— 变异体检入口的自检（2026-11-06）
 * 守三件事：①默认覆盖率 ≥3 个门禁 ②id 全部真实存在（对着 mutate-gates 的 GATES 校验）
 * ③id 拼错必须响亮（空名单/未知 id 不许静默跑成"0 条、退出码 0"）
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '..');
const { GATES } = require('../scripts/mutate-gates.js');

const ENTRY = path.join(ROOT, 'scripts', 'mutation-check.js');
const run = (args) => spawnSync(process.execPath, [ENTRY].concat(args), { cwd: ROOT, encoding: 'utf8' });

/** 默认覆盖的 id：从入口文件的 `DEFAULT_IDS` 现读，不在测试里再抄一份 */
const src = require('node:fs').readFileSync(ENTRY, 'utf8');
const defaultIds = (src.match(/const DEFAULT_IDS = \[([^\]]+)\]/) || [, ''])[1]
  .split(',').map((x) => x.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);

describe('变异体检入口（mutation-check）', () => {
  it('默认覆盖 ≥3 个门禁', () => {
    expect(defaultIds.length).toBeGreaterThanOrEqual(3);
  });

  it('默认 id 全部真实存在，且分属不同门禁代号', () => {
    const ids = GATES.map((g) => g.id);
    defaultIds.forEach((id) => expect(ids).toContain(id));
    const codes = defaultIds.map((id) => GATES.filter((g) => g.id === id)[0].code);
    expect(new Set(codes).size).toBe(defaultIds.length);   // 不许三条都是同一个门禁
  });

  it('--list 打印默认覆盖与在册全部（能看见码）', () => {
    const r = run(['--list']);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/默认覆盖 \d+ 个门禁/);
    defaultIds.forEach((id) => expect(r.stdout).toContain(id));
    GATES.map((g) => g.code).forEach((c) => expect(r.stdout).toContain(c));
  });

  it('未知 id ⇒ 响亮退出（exit 2），并列出在册 id', () => {
    const r = run(['--only=no-such-gate']);
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/未知门禁 id/);
    expect(r.stderr).toMatch(/rules-consistency/);
  });

  it('--only 为空 ⇒ 拒绝（不许"0 条变异体、退出码 0"被读成通过）', () => {
    const r = run(['--only=']);
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/不猜/);
  });
});
