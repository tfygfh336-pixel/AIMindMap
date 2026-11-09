/* ============================================================
 * tests/dsh-embedded-overrides.test.js —— 内置 DSH「本地覆盖」渲染器单测（vitest）
 * ------------------------------------------------------------
 * 为什么必须有这一条：台账 A3 那次"手工改 `cordis.patch.yml`"之所以成为**唯一不可复现**的
 * 数据侧改动，就是因为**没有任何东西会去核「现网值 == 我声明的值」** ✗。渲染器正是那个
 * "可重放"机制 —— 它一坏，本地覆盖就重新退化成"没人知道曾经改过什么"。
 * 所以这里锁三件事：
 *   ① 真能改对（值落到正确条目、正确位置）；
 *   ② **连跑两次 sha256 不变**（幂等）—— 否则每跑一次就写下一个 diff，把"现状"变成噪声；
 *   ③ 白名单外 / 取值不一致时**非 0 退出**（判不了或不该做，都不许静默放过）。
 *
 * ⚠️ 全部在 `os.tmpdir()` 的**假 dsh-home** 上跑：真实的 `%APPDATA%\AI MindMap` 是用户
 * **正在用**的实例，测试写坏它的 patch 文件 = 侧栏起不来 ✗。故每个用例都显式传
 * `--home <临时目录>`，脚本里没有任何一步会回落到默认 home ✓。
 * ============================================================ */
import { describe, it, expect, beforeEach, afterEach, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { makeTmp, cleanupAll } from './_tmp-cleanup.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts', 'dsh-embedded-overrides.js');
/** 内置 DSH 运行包（动 preset 声明时要读它自带的 presets/*.patch.yml 当参照物） */
const RUNTIME = path.join(ROOT, 'vendor', 'dsh');
const require_ = (await import('node:module')).createRequire(import.meta.url);
const ov = require_(SCRIPT);

/** DSH 的 `!!js` 是自定义标签：中性化成普通标量后 js-yaml 才能验证"结构是否合法" ✓ */
const neutralizeJsTag = (text) => text.replace(/!!js /g, '');

/** 运行包自带的某个内置 preset 的 plugins 行 id 序列（当"不许手抄漂移"的参照物） */
function builtinPluginIds(cloneFrom) {
  const f = path.join(RUNTIME, 'app', 'node_modules', '@deepseek-ai', 'dsh-web-app', 'presets', cloneFrom + '.patch.yml');
  const doc = yaml.load(neutralizeJsTag(fs.readFileSync(f, 'utf8')));
  const row = doc.flatMap((d) => (d && d.insert) || []).find((r) => r && String(r.id || '').startsWith('preset-'));
  return row.config.plugins.map((p) => p.id);
}

/** 内置 preset 里 `persona` 插件**除 prefix 之外**的配置（换运行包会变：0.1.7 有 suffix，0.2.1 没有）。
 *  期望值一律从这里**现读**，不写死 —— 写死就是在测试里存第二份运行包事实（下次升级必红）。 */
function builtinPersonaExtras(cloneFrom) {
  const f = path.join(RUNTIME, 'app', 'node_modules', '@deepseek-ai', 'dsh-web-app', 'presets', cloneFrom + '.patch.yml');
  const doc = yaml.load(neutralizeJsTag(fs.readFileSync(f, 'utf8')));
  const row = doc.flatMap((d) => (d && d.insert) || []).find((r) => r && String(r.id || '').startsWith('preset-'));
  const persona = row.config.plugins.filter((p) => p.id === 'persona')[0];
  const out = Object.assign({}, persona.config);
  delete out.prefix;
  return out;
}

let home = null;
let patch = null;

/** 假 patch 文件：条目形状照抄真实的 `profiles/web/cordis.patch.yml`（一个 YAML 数组，
 *  条目 = `- id: <id>` + `config:` + 若干键；含一个**折行**的 rulesFile 值 ✓）。 */
const fixtureLines = () => [
  '# 假 patch（照抄真实文件结构：顶层 YAML 数组 + id 定位）',
  '- id: permission-rules',
  '  config:',
  "    rulesFile: 'C:\\Users\\someone\\AppData\\Roaming\\AI",
  "      MindMap\\dsh-home\\profiles\\web\\config\\rules.yaml'",
  '    badFilePolicy: fail',
  '',
  '- id: permission',
  '  config:',
  '    presets:',
  '      read-only:',
  '        sandbox: read-only',
  '    defaultPreset: full-access-review',
  '',
  '- id: agent-default-model',
  '  config:',
  '    provider: deepseek-official',
  '    model: deepseek-flash',
  '    reasoningEffort: high',
  ''
];

const writeOverrides = (obj) => fs.writeFileSync(path.join(home, '.embedded-overrides.json'), JSON.stringify(obj, null, 2), 'utf8');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readPatch = () => fs.readFileSync(patch, 'utf8');

/** 跑脚本；返回 { status, out } —— **不抛异常**（非 0 退出本身是被断言的观测值 ✓）
 *  2026-10-30 进程内化：原来是 `spawnSync(process.execPath, [SCRIPT, ...args, '--home', home])`，
 *  每个用例一次 node 冷启动（实测 523 ms/次，真活儿仅 ~90 ms；全量并行下值 1–2 s）。
 *  现在走脚本的**进程内入口** `ov.main(argv)` ⇒ 与从前同一个 `{ status, out }` 契约，
 *  断言仍然只认「退出码 + 报文文本」（没有换成"返回值形状" ✓）；
 *  `out` 口径也不变：stdout 在前、stderr 在后，两段各自原样带换行 ✓ */
function run(...args) {
  const r = ov.main([...args, '--home', home]);
  if (typeof r.code !== 'number') throw new Error('main() 没返回退出码（进程内化改造坏了）：' + JSON.stringify(r));
  return { status: r.code, out: r.out };
}

/* ⚠️ 本文件里的用例**不再 spawn 子进程**（2026-10-30 进程内化）：从前每次 `spawnSync(node, [SCRIPT…])`
 * 都是一次 node 冷启动，全量并行时值 1–2 s ⇒ 该文件占 G3 的 54.2 s，而单跑只要 15.1 s（3.6× 争抢放大）。
 * 现在统一走 `run()` → 脚本的 `main(argv)`；判据仍是"退出码 + 报文文本" ✓
 * 本文件**仍然不自写超时**：全工程的超时口径只有一处 —— `vitest.config.mjs`（按"套件里最贵的用例"定）。
 * 性能由链上的 `npm run verify` 预算管（那才是该管速度的地方），单测只管"对不对" ✓ */

beforeEach(() => {
  // `<tmp>/dsh-home` 的形状要与真实实例一致：patch 在 profiles/web 下
  // 建目录走 `tests/_tmp-cleanup.js` 的 `makeTmp`（**创建即登记**；每用例一个，收尾在 `afterAll`）。
  home = makeTmp('mm-embedded-ov-');
  fs.mkdirSync(path.join(home, 'profiles', 'web'), { recursive: true });
  patch = path.join(home, 'profiles', 'web', 'cordis.patch.yml');
  fs.writeFileSync(patch, fixtureLines().join('\n'), 'utf8');
});

/* 收尾**不在这里**：删盘唯一入口是下面的 `afterAll(cleanupAll)`（`afterEach` 只清引用）。
 * 旧实现是 `afterEach` 里 `rmSync(home)`——它只删"当前那个变量"，且把失败吞成静默。 */
afterEach(() => { home = null; });

/* 收尾**只此一处**：删掉所有登记过的假 dsh-home（本文件每个用例一个）。形态见 `tests/_tmp-cleanup.js`。 */
afterAll(cleanupAll);

describe('render：把陈述式 overrides 渲染进 patch', () => {
  it('值落到 correct 条目，check 随后退出 0', () => {
    writeOverrides({ 'permission.defaultPreset': 'workspace-write' });
    const r = run('render');
    expect(r.status).toBe(0);
    expect(readPatch()).toContain('    defaultPreset: workspace-write');
    expect(readPatch()).not.toContain('defaultPreset: full-access-review');
    // 只改该改的那一行：别的条目原样不动
    expect(readPatch()).toContain('    reasoningEffort: high');

    const c = run('check');
    expect(c.status).toBe(0);
    expect(c.out).toContain('permission.defaultPreset = workspace-write');
  });

  it('yamlScalar：安全字符集内**不加引号**，含反斜杠的路径**必须加**（否则 YAML 里 \\ 有歧义）', () => {
    writeOverrides({ 'agent-default-model.provider': 'turing/gpt-6-astra' });
    expect(run('render').status).toBe(0);
    expect(readPatch()).toContain('    provider: turing/gpt-6-astra');        // `[A-Za-z0-9._-/]` 全部命中 ⇒ 裸写
    expect(readPatch()).not.toContain("provider: 'turing");                  // 加引号也能解析，但会让幂等比对多一层噪声

    writeOverrides({ 'permission-rules.rulesFile': 'C:\\rules.yaml' });
    expect(run('render').status).toBe(0);
    expect(readPatch()).toContain("    rulesFile: 'C:\\rules.yaml'");         // 含 `\` ⇒ 必须引
  });

  it('折行值被换成一行，**续行残留要删掉**（真实 rulesFile 就是折行写的）', () => {
    writeOverrides({ 'permission-rules.rulesFile': 'D:\\new\\rules.yaml' });
    expect(run('render').status).toBe(0);
    const t = readPatch();
    expect(t).toContain("    rulesFile: 'D:\\new\\rules.yaml'");
    expect(t).not.toContain('MindMap\\dsh-home');               // 旧的续行必须没了
    expect(t.match(/rulesFile:/g)).toHaveLength(1);             // 也不能变成两行
    expect(run('check').status).toBe(0);
  });
});

describe('幂等：连跑两次文件 sha256 不变', () => {
  it('第二次 render 不写盘、不产生新备份，且打印"无需改动"', () => {
    writeOverrides({ 'permission.defaultPreset': 'workspace-write' });
    expect(run('render').status).toBe(0);
    const first = sha(patch);
    const baksAfterFirst = fs.readdirSync(path.dirname(patch)).filter((f) => f.includes('.bak-')).length;

    const r2 = run('render');
    expect(r2.status).toBe(0);
    expect(sha(patch)).toBe(first);
    expect(r2.out).toContain('无需改动');
    expect(fs.readdirSync(path.dirname(patch)).filter((f) => f.includes('.bak-')).length).toBe(baksAfterFirst);
  });

  it('--dry-run 只报告不写盘（现网与 overrides 不一致时文件哈希不变）', () => {
    writeOverrides({ 'permission.defaultPreset': 'workspace-write' });
    const before = sha(patch);
    const r = run('render', '--dry-run');
    expect(r.status).toBe(0);
    expect(r.out).toContain('[dry-run]');
    expect(sha(patch)).toBe(before);
    expect(fs.readdirSync(path.dirname(patch)).filter((f) => f.includes('.bak-'))).toHaveLength(0);
  });
});

describe('白名单外 / 结构不合法 ⇒ 非 0 退出（不许猜、不许静默）', () => {
  it('白名单外的条目 id', () => {
    writeOverrides({ 'ui-theme.preference': 'dark' });
    const r = run('render');
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/不支持的 patch 条目 id/);
  });

  it('白名单条目里不允许改的键（presets 是 permission 的合法键，但不在支持范围）', () => {
    writeOverrides({ 'permission.presets': 'x' });
    const r = run('render');
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/条目不支持改这个键/);
  });

  it('键不是 "<id>.<键路径>" 形式', () => {
    writeOverrides({ permission: 'x' });
    expect(run('render').status).not.toBe(0);
  });

  it('patch 里没有这个条目（不凭空新增 ✗）', () => {
    writeOverrides({ 'auto-review.maxReviewsPerTurn': 60 });
    const r = run('render');
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/patch 里没有条目/);
  });

  it('overrides 不是合法 JSON', () => {
    fs.writeFileSync(path.join(home, '.embedded-overrides.json'), '{ 坏 ', 'utf8');
    expect(run('render').status).not.toBe(0);
  });
});

describe('check：不一致必须非 0（它是自检第 6 项的真值来源）', () => {
  it('现网 != overrides ⇒ 非 0，且报出"期望 / 实际"两侧', () => {
    writeOverrides({ 'permission.defaultPreset': 'workspace-write' });
    const r = run('check');                                   // 还没 render，文件里仍是 full-access-review
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/期望 workspace-write，实际 full-access-review/);
  });

  it('overrides 为空 ⇒ 退出 0，但明说"没有本地覆盖要核对"（不是静默绿）', () => {
    const r = run('check');
    expect(r.status).toBe(0);
    expect(r.out).toContain('没有本地覆盖要核对');
  });

  it('patch 文件缺失 ⇒ 非 0（判不了，不是通过 ✗）', () => {
    writeOverrides({ 'permission.defaultPreset': 'workspace-write' });
    fs.rmSync(patch);
    expect(run('check').status).not.toBe(0);
  });
});

/* ============================================================================
 * ② agent preset 声明（2026-10-08 新增：aimindmap 模式）
 * 需求背景见 .review/20261008-DSH深度集成调研/07-功能6-DSH模式与人设.md：
 * 「模式」= `@deepseek-ai/dsh-agent-preset` 的一条**声明**，plugins 是该模式 agent 的
 * 全部能力（人设/工具/技能/plan-mode/压缩/委派）。**清单从运行包自带的 preset 生成，
 * 不手抄进本仓库** —— 手抄一份就是又一份会随内置 DSH 升级漂移的副本（台账 R8 那类）。
 * ========================================================================= */
describe('preset 生成：清单必须与运行包自带的逐行对齐（不手抄 ⇒ 不漂移）', () => {
  it('结构：insert 一条 preset 行，id/name/config 齐备，plugins 与 standard 同序同 id', () => {
    const block = ov.buildPresetBlock('aimindmap', { cloneFrom: 'standard' });
    const doc = yaml.load(neutralizeJsTag(block.join('\n')));
    const row = doc[0].insert[0];
    expect(row.id).toBe('preset-aimindmap');
    expect(row.name).toBe('@deepseek-ai/dsh-agent-preset');
    expect(row.config.id).toBe('aimindmap');
    expect(typeof row.config.order).toBe('number');
    expect(row.config.plugins.map((p) => p.id)).toEqual(builtinPluginIds('standard'));
    expect(row.config.plugins.length).toBeGreaterThan(15);   // "能干活"的 agent 不会只有几条
  });

  /* 【2026-11-05 升级 0.2.1-rc.5】原来这条断言是 `persona.config.suffix` 里含 `{{cwd}}`
   * —— 那是 **0.1.7-rc.2 的事**：上游在 0.2.x 把 persona 的 `suffix: Your working directory is {{cwd}}.`
   * 删掉了（diff 见 `docs/DSH-EMBEDDED.md` 的升级条目）。
   * ⚠️ 硬编码成"期望没有 suffix"同样是第二份真值（下次上游加回来又红一次）⇒ 现在**从运行包现读**
   * 内置 persona 的配置，期望值 = 「内置那份逐键（除 prefix）+ 我们的 prefix」。
   * 于是这条判据守的东西**不随运行包版本漂**：它守的是"我们只改 prefix，别的键一个都不动"。 */
  it('人设进了 persona.prefix（不是空壳），且**只改 prefix**：内置 preset 在 persona 上的其它键（旧版有 suffix）原样保留', () => {
    const doc = yaml.load(neutralizeJsTag(ov.buildPresetBlock('aimindmap', { cloneFrom: 'standard' }).join('\n')));
    const persona = doc[0].insert[0].config.plugins.find((p) => p.id === 'persona');
    expect(persona.name).toBe('@deepseek-ai/dsh-persona');
    expect(persona.config.prefix).toBe(ov.PRESETS.aimindmap.persona);
    expect(persona.config.prefix.length).toBeGreaterThan(80);
    const want = Object.assign({}, builtinPersonaExtras('standard'), { prefix: ov.PRESETS.aimindmap.persona });
    expect(persona.config).toEqual(want);
  });

  it('幂等：applyPresetBlocks 连应用两次只留一个块，且在文件末尾', () => {
    const base = fixtureLines();
    const ovd = { $presets: { aimindmap: { cloneFrom: 'standard' } } };
    const once = ov.applyPresetBlocks(base.slice(), ovd).lines;
    const twice = ov.applyPresetBlocks(once.slice(), ovd).lines;
    expect(twice.filter((l) => l.trim() === ov.BANNER_BEGIN).length).toBe(1);
    expect(twice.join('\n')).toBe(once.join('\n'));
    expect(twice[twice.length - 2].trim()).toBe(ov.BANNER_END);
  });

  it('没声明 $presets ⇒ 不留痕（不生成空块）', () => {
    const base = fixtureLines();
    expect(ov.applyPresetBlocks(base.slice(), {}).lines.join('\n')).toBe(base.join('\n'));
  });

  it('makeDefault: true ⇒ 额外覆盖注册表那一行（按 id 覆盖，config 只有 default 一个键）', () => {
    const block = ov.buildPresetBlock('aimindmap', { cloneFrom: 'standard', makeDefault: true });
    const doc = yaml.load(neutralizeJsTag(block.join('\n')));
    const registry = doc.find((d) => d && d.id === 'agent-preset-registry');
    expect(registry).toBeTruthy();
    expect(registry.config).toEqual({ default: 'aimindmap' });   // 整份 config（该行只有这一个键）
    // 声明本体也在同一个块里 ⇒ 一次 render 原子地"加模式 + 设默认" ✓
    expect(doc.some((d) => d && d.insert && d.insert[0].id === 'preset-aimindmap')).toBe(true);
  });

  it('不给 makeDefault ⇒ **不碰**注册表（别顺手改别人的默认模式）', () => {
    const doc = yaml.load(neutralizeJsTag(ov.buildPresetBlock('aimindmap', { cloneFrom: 'standard' }).join('\n')));
    expect(doc.some((d) => d && d.id === 'agent-preset-registry')).toBe(false);
  });

  it('makeDefault 必须是布尔（白名单纪律：不许猜、不许"真值字符串")', () => {
    expect(() => ov.validate({ $presets: { aimindmap: { cloneFrom: 'standard', makeDefault: 'true' } } })).toThrow();
    expect(() => ov.validate({ $presets: { aimindmap: { cloneFrom: 'standard', makeDefault: true } } })).not.toThrow();
  });
});

describe('preset 生成：CLI 端到端（临时 home）', () => {
  it('render → 幂等 → check 全绿；生成物是合法 YAML、且备份已产生', () => {
    writeOverrides({ $presets: { aimindmap: { cloneFrom: 'standard' } } });
    const r1 = run('render', '--runtime', RUNTIME);
    expect(r1.status).toBe(0);
    expect(r1.out).toContain('$presets: aimindmap');
    const text = readPatch();
    expect(() => yaml.load(neutralizeJsTag(text))).not.toThrow();
    expect(fs.readdirSync(path.dirname(patch)).some((f) => f.includes('.bak-'))).toBe(true);

    const r2 = run('render', '--runtime', RUNTIME);
    expect(r2.status).toBe(0);
    expect(r2.out).toContain('无需改动');
    expect(sha(patch)).toBe(crypto.createHash('sha256').update(fs.readFileSync(patch)).digest('hex'));
    expect(readPatch()).toBe(text);

    const c = run('check', '--runtime', RUNTIME);
    expect(c.status).toBe(0);
    expect(c.out).toContain('生成块与当前内置 preset 逐行一致');
    expect(c.out).toContain('aimindmap ← standard');
  });

  it('**多模式**：所有 preset 共用一个生成区，check 仍然全绿（回归：旧形态"每 preset 各一个横幅"会让第二个模式必红 ✗）', () => {
    writeOverrides({ $presets: {
      aimindmap: { cloneFrom: 'standard', makeDefault: true },
      iterate: { cloneFrom: 'standard', order: 10 },
    } });
    const r = run('render', '--runtime', RUNTIME);
    expect(r.status).toBe(0);
    expect(r.out).toContain('$presets: aimindmap, iterate');

    const text = readPatch();
    // 判据①：**恰好一个**生成区（BEGIN/END 各一次）——旧形态这里是 2
    expect(text.split(ov.BANNER_BEGIN).length - 1).toBe(1);
    expect(text.split(ov.BANNER_END).length - 1).toBe(1);
    // 判据②：两个模式的声明都在，且注册表默认仍只指 aimindmap（iterate 没写 makeDefault）
    expect(text).toContain('- id: preset-aimindmap');
    expect(text).toContain('- id: preset-iterate');
    expect(text).toContain('default: aimindmap');
    // 判据③：YAML 仍然合法
    expect(() => yaml.load(neutralizeJsTag(text))).not.toThrow();
    // 判据④：check 全绿（含 iterate —— 这一条就是当年会红的那个）
    const c = run('check', '--runtime', RUNTIME);
    expect(c.status).toBe(0);
    expect(c.out).toContain('aimindmap ← standard, iterate ← standard');
    // 判据⑤：幂等（连跑两次字节相同）
    const again = run('render', '--runtime', RUNTIME);
    expect(again.status).toBe(0);
    expect(again.out).toContain('无需改动');
    expect(readPatch()).toBe(text);
  });

  it('check 抓得到"生成块被手改"（不是只看文件在不在）', () => {
    writeOverrides({ $presets: { aimindmap: { cloneFrom: 'standard' } } });
    expect(run('render', '--runtime', RUNTIME).status).toBe(0);
    fs.writeFileSync(patch, readPatch().replace('aimindmap 模式', '被手改了'), 'utf8');
    const c = run('check', '--runtime', RUNTIME);
    expect(c.status).not.toBe(0);
    expect(c.out).toContain('✗ $presets');
  });

  it('运行包路径给错 ⇒ 响亮失败（不静默生成一个空清单的模式）', () => {
    writeOverrides({ $presets: { aimindmap: { cloneFrom: 'standard' } } });
    const r = run('render', '--runtime', path.join(os.tmpdir(), 'no-such-runtime'));
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('运行包里没有内置 preset');
  });

  it('$presets 里不认识的 id / 缺 cloneFrom ⇒ 非 0（白名单之外不许猜）', () => {
    writeOverrides({ $presets: { whatever: { cloneFrom: 'standard' } } });
    expect(run('render', '--runtime', RUNTIME).status).not.toBe(0);
    writeOverrides({ $presets: { aimindmap: {} } });
    expect(run('render', '--runtime', RUNTIME).status).not.toBe(0);
  });
});

describe('require 守卫：脚本可被单测加载而不执行 CLI', () => {
  it('require() 只导出函数，不打印用法、不退出', () => {
    expect(typeof ov.buildPresetBlock).toBe('function');
    expect(typeof ov.applyPresetBlocks).toBe('function');
    expect(Object.keys(ov.PRESETS)).toContain('aimindmap');
    expect(ov.BANNER_BEGIN).toContain('生成物');
    /* ── 以上四条是原判据（一字未改）；以下是 2026-10-30 进程内化时**加强**的两条 ──
     * ① 脚本有**进程内入口** `main(argv) ⇒ { code, out }`（退出码是返回值，不是 process.exit 的副作用）；
     * ② 真调一次：结果全在返回值里，**一个字节都不许落到真正的 stdout**（"打印"只属于 CLI 分支）✓ */
    expect(typeof ov.main).toBe('function');
    const saved = [];
    const realWrite = process.stdout.write;
    process.stdout.write = function patched(chunk) { saved.push(String(chunk)); return true; };
    let r;
    try { r = ov.main([]); }               // 无参数 ⇒ 用法 + 退出码 1（与 CLI 分支同一语义）
    finally { process.stdout.write = realWrite; }
    expect(r.code).toBe(1);
    expect(r.out).toContain('用法：node scripts/dsh-embedded-overrides.js');
    expect(saved).toEqual([]);             // 不写真正的 stdout ⇒ 进程内调用与 CLI 分支彻底分开
  });
});
