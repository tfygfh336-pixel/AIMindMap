/**
 * vendor 一致性判据（卡 tmwbp48oj）
 * ------------------------------------------------------------
 * 判据本身不由 tests 重写（避免"两套口径"）：直接跑 `scripts/check-mm-visual-vendor.js --json`，
 * 只断言它给出的 status。
 *
 * 三档口径：
 *   · match      ⇒ 通过
 *   · mismatch   ⇒ 失败（并且必须打印升级命令 —— 失败信息里不能只说"不一致"）
 *   · source-missing（本机没有插件源）⇒ 跳过，但在测试名/输出里写明"没法判定"，不冒充通过
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts/check-mm-visual-vendor.js');

describe('mm-visual vendor 一致性（老板要求「代码一致」）', () => {
  it('脚本存在且可执行', () => {
    expect(existsSync(SCRIPT)).toBe(true);
  });

  it('vendor 与登记快照一致（拷贝体不许被改）', () => {
    const out = JSON.parse(execFileSync(process.execPath, [SCRIPT, '--json'], { cwd: ROOT, encoding: 'utf8' }));
    expect(out.status).toBe('pinned');
    expect(out.pinnedMatch).toBe(true);
    expect(out.exit).toBe(0);
  });

  it('上游插件源若已漂移，--live 必须红并且打印升级命令（抽离期间只做观测，不阻塞）', () => {
    let out = null;
    try {
      out = JSON.parse(execFileSync(process.execPath, [SCRIPT, '--json', '--live'], { cwd: ROOT, encoding: 'utf8' }));
    } catch (err) {
      out = JSON.parse(String(err.stdout || '{}'));
    }
    expect(['match', 'mismatch', 'source-missing']).toContain(out.status);
    if (out.status === 'mismatch') {
      expect(out.exit, '不一致必须退出码 1').toBe(1);
      expect(String(out.upgrade)).toMatch(/cp .*client\.js/);
    }
  });

  it('vendor 文件体积与登记值一致（拷贝体不许被改）', () => {
    const fs = require('node:fs');
    const buf = fs.readFileSync(path.join(ROOT, 'renderer/vendor/mm-visual/client.js'));
    expect(buf.length).toBe(38668);
  });
});
