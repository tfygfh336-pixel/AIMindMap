/* tests/file-link-menu.test.js — 正文文件链接的右键三项（卡 tmwcxz3n6）
 * ------------------------------------------------------------
 * 守四件事：
 *   ① **三项文案就是老板原话**：打开 / 打开方式 / 用文件资源管理器打开（不加括号解释）；
 *   ② **三条都走同一条链**：`MM.openByChain({kind, raw, mode})` ⇒ `src/path-chain.js` 的
 *      `decide` + `openPlan` ⇒ 主进程 `execOpenPlan`（不新写第二套"打开"）；
 *   ③ **路径判据只有一处**：本文件用**真的** `src/path-chain.js` 跑 `openPlan`，逐档看 `via`
 *      （default→editor / system→openPath / openAs→openAs+spawn rundll32 / reveal→showItemInFolder）；
 *   ④ **只给文件链接**：相对路径 / 本机绝对路径才出这三项；`http(s)`、`aimm://` 不出。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const pathChain = require('../src/path-chain.js');

const TARGET = path.join(ROOT, 'projects', 'comnet', 'attachments', 'x.md').replace(/\\/g, '/');

describe('① 三项文案与触发点', () => {
  it('app-md.js 里给正文 <a> 绑了 contextmenu，且三个 label 就是原文', () => {
    const src = read('renderer/app-md.js');
    expect(src).toContain("addEventListener('contextmenu'");
    expect(src).toContain("label: '打开'");
    expect(src).toContain("label: '打开方式'");
    expect(src).toContain("label: '用文件资源管理器打开'");
  });

  it('三项各自递的 mode：default / openAs / reveal', () => {
    const src = read('renderer/app-md.js');
    const seg = src.slice(src.indexOf("label: '打开'"), src.indexOf("label: '用文件资源管理器打开'") + 400);
    expect(seg).toContain("'default'");
    expect(seg).toContain("'openAs'");
    expect(seg).toContain("'reveal'");
  });
});

describe('②③ 判据只有一处：真跑 src/path-chain.js 的 openPlan', () => {
  it('openAs ⇒ via=openAs 且真的 spawn rundll32（args 原文）', () => {
    const p = pathChain.openPlan('openAs', TARGET, false);
    expect(p.via).toBe('openAs');
    expect(p.spawn.file).toMatch(/rundll32/i);
    expect(p.spawn.args[0]).toBe('shell32.dll,OpenAs_RunDLL');
    expect(p.spawn.args[1]).toBe(TARGET);
  });

  it('reveal ⇒ via=reveal 且 showItemInFolder=true', () => {
    const p = pathChain.openPlan('reveal', TARGET, false);
    expect(p.via).toBe('reveal');
    expect(p.showItemInFolder).toBe(true);
  });

  it('system ⇒ via=openPath（交系统关联程序）', () => {
    const p = pathChain.openPlan('system', TARGET, false);
    expect(p.via).toBe('openPath');
    expect(p.openPath).toBe(true);
  });

  it('default ⇒ .md 走 editor（应用内预览那一档）', () => {
    const p = pathChain.openPlan('default', TARGET, false);
    expect(p.via).toBe('editor');
  });

  it('渲染层不写第二套判据：app-md 只调 openByChain，不自己 decide', () => {
    const src = read('renderer/app-md.js');
    const i = src.indexOf('function openLinkWithMode');
    const seg = src.slice(i, i + 900);
    expect(seg).toContain('MM.openByChain');
    expect(seg).not.toContain('MMPathChain.decide');
  });
});

describe('④ 只给文件链接（URL / aimm 不出这三项）', () => {
  it('白名单分类：相对路径 / 盘符路径 是文件链接；http 与 aimm 不是', () => {
    const W = require('../src/html-whitelist.js');
    const cls = (h) => W.classifyUrl(h, 'a');
    expect(cls('attachments/x.md').kind).toBe('relative');
    expect(cls('D:/x/y.txt').kind).toBe('drivepath');
    const http = cls('https://example.com/a');
    expect(http.ok && http.kind === 'scheme').toBe(true);
    const aimm = cls('aimm://comnet/n-1');
    expect(aimm.ok && aimm.scheme === 'aimm').toBe(true);
    /* 判据与菜单里的 if 同形：kind 不是 relative/drivepath ⇒ 不出菜单 */
    const isFileLink = (c) => !!(c.ok && (c.kind === 'relative' || c.kind === 'drivepath'));
    expect(isFileLink(cls('attachments/x.md'))).toBe(true);
    expect(isFileLink(cls('https://example.com/a'))).toBe(false);
    expect(isFileLink(cls('aimm://comnet/n-1'))).toBe(false);
  });
});

describe('⑤ 失败如实（不静默、不降级）', () => {
  it('openAs/reveal 的 via 与预期不符时，app-md 会响亮报（不是当成"打开了一次"）', () => {
    const src = read('renderer/app-md.js');
    const i = src.indexOf('function openLinkWithMode');
    const seg = src.slice(i, i + 1200);
    expect(seg).toContain('没生效');
    expect(seg).toContain('via');
  });

  it('主进程对不存在的文件有明示文案（文件不在了）', () => {
    expect(read('main.js')).toContain('文件不在了');
  });
});
