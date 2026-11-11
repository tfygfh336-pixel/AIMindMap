/* tests/ctx-paste.test.js — 右键「粘贴」（卡 tmwc7cnn4）的判据
 * ------------------------------------------------------------
 * 守四件事：
 *   ① **按行建子节点**：剪贴板两行 ⇒ 两次 addNode，topic 逐行照搬；
 *   ② **落点**：有选中 ⇒ 挂到选中节点下；没选中 ⇒ 挂 root；
 *   ③ **取不到就明说**：空剪贴板 ⇒ `setStatus('没有可粘贴的内容', true)`，且**一个节点都不建**；
 *   ④ **不做假灰项**：`粘贴` 这条不带 `disabled`（剪贴板状态在弹菜单那一拍读不到）。
 * 做法：最小 DOM 桩 + `vm` 加载 `renderer/contextmenu.js`（与工程既有渲染层单测同一套）。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = path.join(ROOT, 'renderer', 'contextmenu.js');

function makeEnv(opts) {
  const o = opts || {};
  const calls = [];
  const jm = { nodes: {} };
  const MM = {
    adapter: {
      getNode: (j, id) => ({ id: id, topic: id === 'root' ? '根' : ('N-' + id) }),
      addNode: (j, parent, id, topic) => { calls.push({ kind: 'add', parent: parent, id: id, topic: topic }); return true; },
      selectNode: () => {}
    },
    getSelection: () => ({ ids: o.selected || [] }),
    setStatus: (t, bad) => { calls.push({ kind: 'status', text: t, bad: !!bad }); },
    recordHistory: () => { calls.push({ kind: 'hist' }); },
    centerOnNode: (id) => { calls.push({ kind: 'center', id: id }); }
  };
  const els = {};
  const mkEl = () => ({
    style: {}, className: '', id: '', _html: '',
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {}, appendChild() {}, addEventListener() {},
    querySelector: () => null, querySelectorAll: () => [],
    set innerHTML(v) { this._html = String(v); }, get innerHTML() { return this._html; }
  });
  const doc = {
    addEventListener() {}, getElementById: () => null, querySelector: () => null,
    querySelectorAll: () => [], createElement: () => mkEl(),
    body: { appendChild() {}, classList: { add() {}, remove() {} } }
  };
  const sb = {
    window: { MM: MM, MMApp: { getState: () => ({ jm: jm }), setStatus: MM.setStatus }, addEventListener() {} },
    document: doc, console,
    navigator: { clipboard: { readText: () => Promise.resolve(o.text) } },
    setTimeout
  };
  sb.window.document = doc;
  sb.window.navigator = sb.navigator;
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(FILE, 'utf8'), sb, { filename: 'contextmenu.js' });
  return { MM: sb.window.MM, calls, jm };
}

describe('① 按行建子节点 + ② 落点', () => {
  it('两行文本 ⇒ 建两个子节点，topic 逐行照搬，挂在 root（没有选中）', async () => {
    const env = makeEnv({ text: '第一行\n第二行' });
    const r = await env.MM.pasteTextIntoSelection();
    expect(r.ok).toBe(true);
    expect(r.added).toBe(2);
    const adds = env.calls.filter((c) => c.kind === 'add');
    expect(adds.length).toBe(2);
    expect(adds.map((c) => c.topic)).toEqual(['第一行', '第二行']);
    expect(adds.map((c) => c.parent)).toEqual(['root', 'root']);
    expect(env.calls.some((c) => c.kind === 'hist')).toBe(true);          // 撤销栈先压一次
    expect(env.calls.filter((c) => c.kind === 'center').length).toBe(1);  // 居中到最后一个新节点
  });

  it('有选中 ⇒ 挂到选中节点下（不是 root）', async () => {
    const env = makeEnv({ text: '只有一行', selected: ['n-abc'] });
    const r = await env.MM.pasteTextIntoSelection();
    expect(r.ok).toBe(true);
    const adds = env.calls.filter((c) => c.kind === 'add');
    expect(adds.length).toBe(1);
    expect(adds[0].parent).toBe('n-abc');
  });

  it('空行 / 只有空白 ⇒ 忽略空行，不建空节点', async () => {
    const env = makeEnv({ text: '甲\n\n   \n乙' });
    const r = await env.MM.pasteTextIntoSelection();
    expect(r.added).toBe(2);
    expect(env.calls.filter((c) => c.kind === 'add').map((c) => c.topic)).toEqual(['甲', '乙']);
  });
});

describe('③ 取不到就明说（不许静默）', () => {
  it('空剪贴板 ⇒ 一句「没有可粘贴的内容」+ 一个节点都不建', async () => {
    const env = makeEnv({ text: '' });
    const r = await env.MM.pasteTextIntoSelection();
    expect(r.ok).toBe(false);
    expect(env.calls.filter((c) => c.kind === 'add').length).toBe(0);
    const st = env.calls.filter((c) => c.kind === 'status');
    expect(st.length).toBe(1);
    expect(st[0].text).toBe('没有可粘贴的内容');
    expect(st[0].bad).toBe(true);
  });

  it('剪贴板只有空白 ⇒ 同样是「没有可粘贴的内容」', async () => {
    const env = makeEnv({ text: '   \n\t\n' });
    const r = await env.MM.pasteTextIntoSelection();
    expect(r.ok).toBe(false);
    expect(env.calls.filter((c) => c.kind === 'add').length).toBe(0);
  });
});

describe('④ 不做假灰项 + 入口在「画布空白」那套', () => {
  it('`粘贴` 项不带 disabled（剪贴板状态弹菜单时读不到 ⇒ 不假装判据）', () => {
    const src = fs.readFileSync(FILE, 'utf8');
    const line = src.split('\n').filter((l) => l.includes("label: '粘贴'"))[0] || '';
    expect(line).toContain('label: \'粘贴\'');
    expect(line).not.toContain('disabled');
  });

  it('空白右键菜单里有「粘贴」，且它属于 blank 上下文（不是节点/多选/边）', () => {
    const src = fs.readFileSync(FILE, 'utf8');
    const bg = src.slice(src.indexOf('function backgroundMenu'), src.indexOf('function backgroundMenu') + 900);
    expect(bg).toContain("label: '粘贴'");
    const ctxs = src.slice(src.indexOf('const CONTEXTS'), src.indexOf('const CONTEXTS') + 900);
    expect(ctxs).toContain("id: 'blank'");
  });
});
