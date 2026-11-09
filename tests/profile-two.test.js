/**
 * tests/profile-two.test.js —— 【20261106 A · 一块画布】「界面已无切换剖面（模式）入口」的判据
 *
 * 背景（老板原话）：「A，然后快速推进真正的渲染做出来」—— 不要"切换模式"，要"一块画布"。
 * 于是上一版这份文件守的东西（"下拉里**恰好两个**剖面"）**整条作废**：现在守的是**反过来的事**——
 * 界面上**一个切换入口都不许有**。
 *
 * 五条判据（编号与交付单一一对应）：
 *   ① `renderer/index.html` 里那两个 id 的字符串 **0 次**（连括号、注释里都不许留）；
 *   ② `renderer/app.js` 里没有"按字段过滤选择器"的逻辑（`selectorOf` **0 次**）、
 *      也没有剖面名字面量（**0 处**）；
 *   ③ `MM.setCapProfile` 这个**内部 API 仍在**（冒烟与测试还在用；只是界面上没有入口）；
 *   ④ 能力矩阵 `src/diagram/profiles.js` **一个字节都没动**（与改动前的 sha256 基线逐字节相等）；
 *   ⑤ **反向判别力**：把下拉"注入"到 index.html 的**内存副本**里 ⇒ 判据①必红。
 *      （只在字符串上自测，**不写盘**——文件本体仍是干净的，测试自己也复核这一点。）
 *
 * 为什么第 ④ 条用 sha256 而不是"读几个函数名"：能力矩阵是**设计稿的抄本**，改一格就是改产品定义，
 * 靠"函数还在"判不出来（把整张表换掉函数签名也还在）。哈希是这里唯一能机械判"一行没动"的东西。
 *
 * ⚠️ 这份文件里出现的剖面名（`complex` 等）是**判据自己的清单**，不在 `renderer/` 里 —— 判据②扫的是
 * 渲染层源码，不是本文件（本文件在 `tests/`）。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const INDEX = read('renderer/index.html');
const APP = read('renderer/app.js');
const CORE = read('renderer/app-core.js');
const PROFS = read('src/diagram/profiles.js');
const P = require('../src/diagram/profiles.js');

/** 改动前（2026-11-06，本次动手之前）记下的基线：能力矩阵文件必须是这**一整串字节**。 */
const BASELINE_SHA256 = 'a86bf5ebc13986b853d8ee5fc0eed55aa0482dc1d21404924573c11f8ee2456f';
const BASELINE_BYTES = 20088;

/** 被撤除的两个界面 id（判据①扫的字符串；本文件里写它是判据的**清单**，不是界面代码） */
const KILLED_IDS = ['profile-select', 'profile-switch-full'];

/** 判据① 的实现：给一段 HTML 文本，返回它里面**残留的切换入口 id**
 *  —— 抽成函数是为了第 ⑤ 条能拿"注入了下拉的副本"喂同一个实现（判别力自测）。 */
const switchIdsOf = (html) => KILLED_IDS.filter((id) => String(html).includes(id));

/** 判据② 的实现：给一段 JS 文本，返回它里面出现的剖面名字面量（引号/反引号包裹的才算） */
const PROFILE_NAMES = ['complex', 'mindmap', 'logic', 'module', 'path'];
const profileLiteralsOf = (js) => {
  const hits = [];
  PROFILE_NAMES.forEach((n) => {
    const re = new RegExp('[\'"`]' + n + '[\'"`]', 'g');
    const m = String(js).match(re);
    if (m) m.forEach(() => hits.push(n));
  });
  return hits;
};

/** 判据② 的另一半：给一段 JS 文本，返回 `selectorOf` 出现的次数（选择器过滤的接线） */
const selectorUsesIn = (js) => (String(js).match(/selectorOf/g) || []).length;

describe('【20261106 A】界面已无「切换剖面」入口', () => {
  it('① renderer/index.html 里两个切换 id 出现 0 次（连包裹/说明一起撤干净）', () => {
    expect(switchIdsOf(INDEX), '这些 id 还留在 index.html 里：' + switchIdsOf(INDEX).join(' / ')).toEqual([]);
    // 撤掉选择器之后，那一行剩下的"外壳"也不许留着：标签文字与 `<select` 都不该再有
    expect(/id="profile-label"/.test(INDEX), '「剖面」那个标签 span 是下拉的说明文字，必须一起撤').toBe(false);
    const bar = (INDEX.match(/<div id="profile-bar">[\s\S]*?<\/div>/) || [''])[0];
    expect(bar === '', '页脚这条 profile-bar 本身必须还在（控件面挂这里，不是把整条端掉）').toBe(false);
    expect(/<select\b/.test(bar), 'profile-bar 里不该再有 <select>（唯一那个就是被撤的剖面下拉）').toBe(false);
    expect(/<button\b/.test(bar), 'profile-bar 里不该再有 <button>（唯一那个就是被撤的「切到全开剖面」）').toBe(false);
    // 但**控件面挂载点与那一行提示必须在**（不是把整条 bar 端掉：能力矩阵生成的控件要挂在这里）
    expect(/id="cap-bar"/.test(INDEX), '控件挂载点 #cap-bar 必须还在（applyCapSurface 往这里 append）').toBe(true);
    expect(/id="profile-note-text"/.test(INDEX), '提示文字容器必须还在（§6.5 判据①读它）').toBe(true);
  });

  it('② renderer/app.js 里没有选择器过滤逻辑，也没有剖面名字面量（各 0 处）', () => {
    const filtered = selectorUsesIn(APP);
    expect(filtered, 'app.js 里还有 ' + filtered + ' 处 selectorOf（选择器过滤的接线应随下拉一起撤）').toBe(0);
    const lits = profileLiteralsOf(APP);
    expect(lits, 'app.js 出现了这些剖面名字面量：' + Array.from(new Set(lits)).join(', ')).toEqual([]);
    // 下拉的选项生成/change 接线也必须没影（撤了控件却留着接线 = 死代码 + 假入口）
    expect(/createElement\(\s*'option'\s*\)/.test(APP), 'app.js 不该再生成 <option>（下拉唯一的选项来源）').toBe(false);
    KILLED_IDS.forEach((id) => {
      expect(APP.includes(id), 'app.js 里仍提到被撤的界面 id：' + id).toBe(false);
    });
    // 启动归一那一段的整体特征：不该再有"归一到某个可见档并告知"的文案
    expect(/已归一到|已撤下/.test(APP), '启动"旧档归一 + 告知"应随入口一起撤掉').toBe(false);
  });

  it('③ MM.setCapProfile 这个内部 API 仍在（界面无入口 ≠ 删掉能力）', () => {
    expect(/MM\.setCapProfile\s*=\s*function/.test(CORE), 'app-core.js 必须仍导出 MM.setCapProfile').toBe(true);
    expect(/MM\.applyCapSurface\s*=\s*applyCapSurface/.test(CORE), 'applyCapSurface 仍是唯一落地实现').toBe(true);
    expect(/setCapProfile:\s*\(p\)\s*=>\s*MM\.setCapProfile\(p\)/.test(APP), 'app.js 的调试/测试转发口必须仍在').toBe(true);
    // 【2026-11-10 口径变化】默认档**回到树档**（升级前后一致的体验）。上一轮曾改成"零 ✗ 的那一档"，
    // 但那是一次产品级默认视图变更 —— 冒烟域 01 等按"树"写的判据会整片变红 ⇒ 已回退，
    // "默认视图换成图"独立成 `T-090`、与判据同批做。这里改判两件事：
    //   ① 缺省档按**性质**算（`capDrawsGraph`），不写死剖面名；
    //   ② **不许**在 defaultCapProfile 里再算一遍"零 ✗"（那是 `fullProfile()` 的唯一实现）。
    expect(/function defaultCapProfile\(\)[\s\S]{0,600}?!capDrawsGraph\(/.test(CORE),
      'defaultCapProfile 必须按 capDrawsGraph 这个性质挑树档，不许写死剖面名').toBe(true);
    expect(/function defaultCapProfile\(\)[\s\S]{0,600}?rejected\.length/.test(CORE),
      'defaultCapProfile 不许自己再算一遍"零 ✗"（那是 fullProfile() 的唯一实现）').toBe(false);
    const full = P.PROFILES.filter((p) => P.expandProfile(p).rejected.length === 0);
    expect(full.length, 'PROFILES 里必须恰好有一个零 ✗ 的全开档（`T-090` 之后要用它做默认视图）').toBe(1);
    expect(P.supports(full[0], 'C-F3-01'), '全开档必须支持 C-F3-01（"图"这件事的最小单元）⇒ 它才是"能画图的那一档"').toBe(true);
  });

  it('④ 能力矩阵 src/diagram/profiles.js 逐字节未改（sha256 = 改动前基线）', () => {
    const sha = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'src/diagram/profiles.js'))).digest('hex');
    expect(Buffer.byteLength(PROFS, 'utf8'), '字节数也得一致（哈希对不上时先看这个数，能立刻分清是改内容还是改换行）').toBe(BASELINE_BYTES);
    expect(sha, 'PROFILES / SELECTOR / expandProfile / controlsFor 一行都不许动').toBe(BASELINE_SHA256);
    // 矩阵的四个出口仍在（撤的是界面，不是数据侧的契约）
    expect(typeof P.expandProfile).toBe('function');
    expect(typeof P.controlsFor).toBe('function');
    expect(typeof P.selectorOf).toBe('function');
    expect(P.PROFILES.length).toBe(5);
  });

  it('⑤ 反向判别力：把下拉注入 index.html 的内存副本 ⇒ 判据①必红（且不写盘）', () => {
    const anchor = '<span id="cap-bar"></span>';
    expect(INDEX.includes(anchor), '注入锚点必须存在于真文件里（否则下一条断言是假绿）').toBe(true);
    const broken = INDEX.replace(anchor, '<select id="profile-select"></select>' + anchor);
    expect(broken === INDEX, '注入必须真的改变了文本').toBe(false);
    expect(switchIdsOf(broken), '注入了下拉的副本必须被同一实现判红').toEqual(['profile-select']);
    expect(switchIdsOf(INDEX), '真文件仍然是干净的').toEqual([]);
    // 测试**没有**写盘：磁盘上的 index.html 与本文件读到的内容一致
    expect(fs.readFileSync(path.join(ROOT, 'renderer/index.html'), 'utf8')).toBe(INDEX);

    // 判据② 的判据同样要能变红（否则"0 处"可能只是正则写坏了）
    expect(profileLiteralsOf("const x = 'mindmap';").length, '喂一个剖面名字面量 ⇒ 判据②必须命中').toBe(1);
    expect(profileLiteralsOf('const x = window.MMDiagramProfiles;').length, '纯代码名不算字面量').toBe(0);
    expect(selectorUsesIn('P.selectorOf(p)'), '喂一处 selectorOf ⇒ 判据②必须命中').toBe(1);
    expect(selectorUsesIn(APP), '真文件里仍是 0 处').toBe(0);
  });
});
