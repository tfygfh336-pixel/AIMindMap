/**
 * 卡 tmw7we92e ③：敏感判据的 4 个自检用例。
 *   假凭据 2 个 ⇒ 必须标红；计数器 2 个 ⇒ **不得**标红。
 * 判据是 `scripts/backup-dryrun.js` 导出的 `scanRealCredential` / `classifyCredentialPath`
 * —— 单测直接打这两个函数，不是另写一份"看起来像"的副本。
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const lib = require('../scripts/backup-dryrun.js');

describe('敏感判据：真凭据必须红', () => {
  it('U1 假 sk- 钥（内容面）⇒ 必须标红', () => {
    const txt = 'const key = "sk-' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6";\n';
    expect(lib.scanRealCredential(txt)).toMatch(/sk-/);
  });

  it('U2 id_test 私钥文件（文件名面）⇒ 必须标红', () => {
    expect(lib.classifyCredentialPath('deploy/id_test')).toMatch(/SSH 私钥/);
    expect(lib.classifyCredentialPath('keys/server.pem')).toMatch(/私钥\/密钥文件/);
    expect(lib.classifyCredentialPath('.appdata/dsh-home/.credentials.yaml')).toMatch(/DSH 凭据文件/);
  });
});

describe('敏感判据：计数器不许红（这正是之前 909 条误报的来源）', () => {
  it('U3 `tokens: 0` 这类计数器 ⇒ 不得标红', () => {
    const txt = 'const st = { tokens: 0, inputTokens: 0, outputTokens: 0, window: 0 };\n';
    expect(lib.scanRealCredential(txt)).toBeNull();
  });

  it('U4 `tokens: Number(...)` / `maxTokens` ⇒ 不得标红', () => {
    const txt = [
      'const n = Number(u.tokens) || 0;',
      'out.tokens = out.inputTokens || (Number(u.totalTokens) || 0);',
      'const conf = { maxTokens: 4096, window: 200000 };',
    ].join('\n');
    expect(lib.scanRealCredential(txt)).toBeNull();
  });
});

describe('目录面：整目录禁止备份，但只算 1 条', () => {
  it('U5 .appdata / .mm-runtime / .realframe / node_modules 归目录面', () => {
    expect(lib.classifyNeverDir('.appdata/dsh-home/x.json')).toMatch(/内置实例数据目录/);
    expect(lib.classifyNeverDir('.mm-runtime/smoke-1/a.txt')).toMatch(/冒烟沙箱/);
    expect(lib.classifyNeverDir('node_modules/foo/index.js')).toMatch(/依赖/);
    expect(lib.classifyNeverDir('src/index.js')).toBeNull();
  });

  it('U6 32+ 位随机串赋给 api_key ⇒ 仍算真凭据（别为了降噪把它一起放过）', () => {
    const txt = 'api_key: "' + 'Zx9'.repeat(12) + '"\n';
    expect(lib.scanRealCredential(txt)).toMatch(/32\+ 位随机串|硬编码凭据/);
  });
});
