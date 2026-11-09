/* ============================================================
 * 一次性问答的**通道层**判据（卡 tmw51hcmo，`cli/commands/dsh-ask.js`）
 * ------------------------------------------------------------
 * 这一层是被四次实测失败逼出来的，所以判据也按那四件事写信：
 *   ① userDataPath 可从 `--user-data` / env / 工程内 `.appdata` 解析（不再退回旧 APPDATA）；
 *   ② provider 路由补丁能生成（凭据只写**变量名**，不写值）；
 *   ③ 凭据解析：只认 `refs:` 段，**对外只报路径与存在性**（值不出现）；
 *   ④ 四类失败各映射到「层 + 一句人话 + 一条复现命令」，不甩栈。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const C = require('../cli/commands/dsh-ask.js');

describe('通道 · 凭据只报路径与存在性', () => {
  it('describeCredentialFile 只说"存在/不存在"，**不出现值**', () => {
    const tmp = path.join(os.tmpdir(), 'mm-creds-probe-' + process.pid + '.yaml');
    fs.writeFileSync(tmp, 'version: 1\nrefs:\n  TURING_API_KEY: sk-SECRET-VALUE\n', 'utf8');
    const s = C.describeCredentialFile(tmp);
    expect(s).toContain('存在');
    expect(s).not.toContain('sk-SECRET-VALUE');
    fs.unlinkSync(tmp);
    const s2 = C.describeCredentialFile(tmp);
    expect(s2).toContain('不存在');
  });

  it('readCredentialRefs 只读 refs 段（不把别的键当凭据）', () => {
    const tmp = path.join(os.tmpdir(), 'mm-creds-probe2-' + process.pid + '.yaml');
    fs.writeFileSync(tmp, [
      'version: 1',
      'records:',
      '  client-connection/browser-session:',
      '    kind: grant',
      'refs:',
      '  DEEPSEEK_API_KEY: sk-a',
      '  TURING_API_KEY: sk-b',
      'other: 1',
      ''
    ].join('\n'), 'utf8');
    const r = C.readCredentialRefs(tmp);
    expect(r.ok).toBe(true);
    expect(Object.keys(r.refs).sort()).toEqual(['DEEPSEEK_API_KEY', 'TURING_API_KEY']);
    expect(r.refs.TURING_API_KEY).toBe('sk-b');
    fs.unlinkSync(tmp);
  });
});

describe('通道 · provider 路由补丁', () => {
  it('生成的补丁里有 agent-default-model 与 llm-pi-ai 两段，且**只有变量名没有值**', () => {
    const y = C.buildProviderPatch({ provider: 'turing', model: 'deepseek-v4.1-flash',
      apiKeyEnv: 'TURING_API_KEY', baseURL: 'https://example.invalid/v1' });
    expect(y).toContain('- id: agent-default-model');
    expect(y).toContain('provider: turing');
    expect(y).toContain('model: deepseek-v4.1-flash');
    expect(y).toContain('- id: llm-pi-ai');
    expect(y).toContain('apiKeyEnv: TURING_API_KEY');
    expect(y).toContain('baseURL: https://example.invalid/v1');
    expect(y).not.toMatch(/sk-[A-Za-z0-9]/);          // 不许夹带任何看起来像密钥的东西
  });

  it('没给 effort 就不写 reasoningEffort（模型没声明该档时写了会被拒：实测 UNSUPPORTED_REASONING_EFFORT）', () => {
    const y = C.buildProviderPatch({ provider: 'turing', model: 'm', apiKeyEnv: 'K' });
    expect(y).not.toContain('reasoningEffort');
    const y2 = C.buildProviderPatch({ provider: 'turing', model: 'm', apiKeyEnv: 'K', effort: 'high' });
    expect(y2).toContain('reasoningEffort: high');
  });

  it('provider/model 不全就抛错（不生成半个补丁）', () => {
    expect(() => C.buildProviderPatch({ provider: 'turing' })).toThrow();
  });
});

describe('通道 · 四类失败各给人话 + 复现命令', () => {
  const info = { home: 'H', userDataPath: 'U', credSource: '凭据文件 X（存在） 的 refs.K（未找到）', apiKeyEnv: 'K' };

  it('userDataPath EPERM', () => {
    const h = C.explainAskFailure("Error: EPERM: operation not permitted, mkdir 'C:\\x\\profiles\\headless'", info);
    expect(h.layer).toContain('home');
    expect(h.repro).toContain('--user-data');
  });

  it('TEMP EPERM', () => {
    const h = C.explainAskFailure("Error: EPERM: operation not permitted, mkdtemp 'C:\\t\\x'", info);
    expect(h.layer).toContain('TEMP');
    expect(h.repro).toContain('TMP=');
  });

  it('没有供应商路由', () => {
    const h = C.explainAskFailure('dsh: MISSING_CREDENTIAL: llm-deepseek: no API key for provider route "deepseek-official"', info);
    expect(h.layer).toContain('路由');
  });

  it('路由有了但凭据没解析到 ⇒ 结论里带**凭据来源**（只有路径与存在性）', () => {
    const h = C.explainAskFailure('dsh: MISSING_CREDENTIAL: llm-pi-ai: no credential for provider route "turing"; its profile resolves TURING_API_KEY', info);
    expect(h.layer).toContain('凭据');
    expect(h.line).toContain('凭据文件 X');
    expect(h.repro).toContain('--api-key-env K');
  });

  it('思考强度不支持', () => {
    const h = C.explainAskFailure('dsh: UNSUPPORTED_REASONING_EFFORT: provider "turing" model "m" does not support reasoning effort "medium"', info);
    expect(h.layer).toContain('思考强度');
  });

  it('判别力：四类不会串（每条只命中自己的层）', () => {
    const mk = (m) => C.explainAskFailure(m, info).layer;
    expect(mk('EPERM mkdir x')).not.toBe(mk('EPERM mkdtemp x'));
    expect(mk('no API key for provider route "x"')).not.toBe(mk('no credential for provider route "x"'));
  });
});

describe('通道 · 临时目录', () => {
  it('返回一个真的能 mkdtemp 的目录（优先工程内）', () => {
    const r = C.writableTmpRoot(process.cwd());
    expect(r.dir).toBeTruthy();
    const p = fs.mkdtempSync(path.join(r.dir, 'probe-'));
    expect(fs.existsSync(p)).toBe(true);
    fs.rmdirSync(p);
  });
});

describe('通道 · 把 SKILL.md 的触发判据喂进提示词（headless 不加载技能）', () => {
  it('从 SKILL.md 抠出「触发判据」一节（到下一个同级/更高级标题为止）', () => {
    const tmp = path.join(os.tmpdir(), 'mm-skill-probe-' + process.pid + '.md');
    fs.writeFileSync(tmp, [
      '# 标题', '', '## 前一段', '不该被抠出来', '',
      '### 触发判据：什么时候必须画', '- 机制 ⇒ flow', '- 对比 ⇒ tree', '',
      '#### 子标题仍在本文内', '- 步骤 ⇒ flow', '',
      '## 导航', '也不该被抠出来', ''
    ].join('\n'), 'utf8');
    const b = C.skillRulesBlock(tmp);
    expect(b).toContain('机制 ⇒ flow');
    expect(b).toContain('子标题仍在本文内');
    expect(b).not.toContain('不该被抠出来');
    fs.unlinkSync(tmp);
  });

  it('没有这一节 ⇒ 空串（行为同从前，不塞空标题）', () => {
    const tmp = path.join(os.tmpdir(), 'mm-skill-probe2-' + process.pid + '.md');
    fs.writeFileSync(tmp, '# 只有标题\n正文\n', 'utf8');
    expect(C.skillRulesBlock(tmp)).toBe('');
    fs.unlinkSync(tmp);
    expect(C.skillRulesBlock(path.join(os.tmpdir(), 'definitely-missing-' + process.pid + '.md'))).toBe('');
  });

  it('拼进提示词是**幂等**的（第二条命令不会把判据叠两遍）', () => {
    const p0 = '提示词正文';
    const p1 = C.appendSkillRules(p0, '判据甲');
    expect(p1).toContain('[输出形态判据');
    expect(p1).toContain('判据甲');
    expect(C.appendSkillRules(p1, '判据甲')).toBe(p1);
    expect(C.appendSkillRules(p0, '')).toBe(p0);
  });
});
