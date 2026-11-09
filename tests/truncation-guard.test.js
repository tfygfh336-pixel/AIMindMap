/* ============================================================
 * tests/truncation-guard.test.js —— 截断防护的两向判别力（卡 tmw5d9r3q）
 * 守的是今晚真实事故：`scripts/collateral-check.js` 被写成 **4 字节 `utf8`**
 * （`node --check` 对这四个字符是**合法**的 ⇒ 编译不报错，没有任何门禁拦得住）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const guard = require('../scripts/truncation-guard.js');

describe('截断防护①：<200 B 或内容恰为 encoding 名 ⇒ 红', () => {
  it('反例：4 字节「utf8」⇒ 红（点名文件 + 字节数）', () => {
    const problems = guard.scanTruncated([{ rel: 'scripts/collateral-check.js', size: 4, text: 'utf8' }]);
    expect(problems.length).toBe(1);
    expect(problems[0].kind).toBe('encoding-as-content');
    expect(problems[0].msg).toMatch(/4 B/);
  });

  it('反例：小写/大写编码名都认（ascii / BASE64 / buffer）', () => {
    ['ascii', 'BASE64', 'buffer'].forEach((t) => {
      const p = guard.scanTruncated([{ rel: 'src/x.js', size: t.length, text: t }]);
      expect(p.length).toBe(1);
    });
  });

  it('反例：内容不是编码名、但只有 120 B ⇒ 仍红（截断）', () => {
    const p = guard.scanTruncated([{ rel: 'src/short.js', size: 120, text: 'x'.repeat(120) }]);
    expect(p.length).toBe(1);
    expect(p[0].kind).toBe('truncated');
    expect(p[0].msg).toMatch(/120 B/);
  });

  it('正例：正常的 1.6 KB 源码 ⇒ 不报（不误报）', () => {
    const p = guard.scanTruncated([{ rel: 'scripts/smoke/ui-fix-judge.js', size: 1600, text: 'x'.repeat(1600) }]);
    expect(p).toEqual([]);
  });

  it('边界：恰好 200 B ⇒ 不报；199 B ⇒ 报', () => {
    expect(guard.scanTruncated([{ rel: 'a.js', size: 200, text: 'y'.repeat(200) }])).toEqual([]);
    expect(guard.scanTruncated([{ rel: 'a.js', size: 199, text: 'y'.repeat(199) }]).length).toBe(1);
  });
});

describe('截断防护②：写盘调用形态（第二参是 encoding）', () => {
  it('反例：writeFileSync(p, "utf8") ⇒ 红，并给行号', () => {
    const src = "const p='a';\nfs.writeFileSync(p, 'utf8');\n";
    const p = guard.scanWriteCalls([{ rel: 'scripts/x.js', text: src }]);
    expect(p.length).toBe(1);
    expect(p[0].line).toBe(2);
    expect(p[0].msg).toMatch(/encoding/);
  });

  it('正例：writeFileSync(p, data, "utf8") ⇒ 不算（第三参才是 encoding）', () => {
    const src = "fs.writeFileSync(p, data, 'utf8');\n";
    expect(guard.scanWriteCalls([{ rel: 'scripts/x.js', text: src }])).toEqual([]);
  });

  it('正例：调用形态写在**字符串/注释**里 ⇒ 不算（否则 sync-guard 自己的说明会假红）', () => {
    const src = "const reason = '这正是 writeFileSync(p, \"utf8\") 事故的指纹';\n";
    expect(guard.scanWriteCalls([{ rel: 'scripts/x.js', text: src }])).toEqual([]);
  });
});

describe('端到端：真造一个 4 字节文件 ⇒ run() 必红（范围只含 .js）', () => {
  it('tmp/scripts/bad.js = "utf8" ⇒ 红；tmp/.gitignore（非 .js）⇒ 不参与', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trunc-guard-'));
    fs.mkdirSync(path.join(tmp, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'scripts', 'bad.js'), 'utf8', 'utf8');
    fs.writeFileSync(path.join(tmp, '.gitignore'), 'node_modules\n.review\n', 'utf8');
    const r = guard.run(tmp);
    expect(r.ok).toBe(false);
    expect(r.problems.some((p) => p.rel === 'scripts/bad.js')).toBe(true);
    expect(r.problems.some((p) => p.rel === '.gitignore')).toBe(false);
  });

  it('端到端正例：同一 tmp 把 bad.js 写成正常源码 ⇒ run() 绿', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trunc-guard-ok-'));
    fs.mkdirSync(path.join(tmp, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'scripts', 'good.js'), "'use strict';\n" + 'var x = 1;\n'.repeat(40) + 'module.exports = { x };\n', 'utf8');
    const r = guard.run(tmp);
    expect(r.ok).toBe(true);
    expect(r.problems).toEqual([]);
  });
});
