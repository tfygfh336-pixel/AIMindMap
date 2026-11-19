'use strict';
/* 纯函数单测：拖进悬浮 AI 工具栏的判定（src/mini-drop.js） */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { decideMiniDrop, stripFdPrefix, pointInRect, briefFromNode, mergeQuestion } = require('../src/mini-drop.js');

const MINI = { x: 100, y: 100, width: 360, height: 148 };

describe('mini-drop 判定', () => {
  it('合成 id 剥前缀：fdbox:node:abc → abc，普通 id 原样', () => {
    expect(stripFdPrefix('fdbox:node:abc')).toBe('abc');
    expect(stripFdPrefix('fdbox:assoc:a:b')).toBe('a:b');
    expect(stripFdPrefix('node-1')).toBe('node-1');
  });

  it('指针在矩形内/外（含边界）', () => {
    expect(pointInRect({ x: 100, y: 100 }, MINI)).toBe(true);
    expect(pointInRect({ x: 460, y: 248 }, MINI)).toBe(true);
    expect(pointInRect({ x: 99, y: 100 }, MINI)).toBe(false);
    expect(pointInRect({ x: 461, y: 100 }, MINI)).toBe(false);
    expect(pointInRect(null, MINI)).toBe(false);
  });

  it('不在小窗上 ⇒ none（不抢别人的终点）', () => {
    expect(decideMiniDrop({ pt: { x: 10, y: 10 }, miniBounds: MINI, ids: ['a'] }).action).toBe('none');
  });

  it('在小窗上且可投 ⇒ attach，并给出剥过前缀的 nodeId', () => {
    const r = decideMiniDrop({ pt: { x: 200, y: 150 }, miniBounds: MINI, ids: ['fdbox:node:c1-v10'], droppable: true });
    expect(r.action).toBe('attach');
    expect(r.nodeId).toBe('c1-v10');
  });

  it('在小窗上但不可投 ⇒ cancel（要通知渲染层还原偏移）', () => {
    const r = decideMiniDrop({ pt: { x: 200, y: 150 }, miniBounds: MINI, ids: ['x'], droppable: false });
    expect(r.action).toBe('cancel');
  });

  it('没有 id ⇒ none', () => {
    expect(decideMiniDrop({ pt: { x: 200, y: 150 }, miniBounds: MINI, ids: [] }).action).toBe('none');
  });
});

describe('mini-drop 内容', () => {
  it('正文 HTML 去标签 + 压空白 + 截断', () => {
    const b = briefFromNode({ topic: '标题', data: { detail: '<p>第一段</p>\n<p>第二段</p>' } });
    expect(b.label).toBe('标题');
    expect(b.brief).toContain('【引用节点】标题');
    expect(b.brief).toContain('第一段 第二段');
    expect(b.brief.indexOf('<')).toBe(-1);
  });

  it('没有正文 ⇒ 只给标题（不许变成空串）', () => {
    expect(briefFromNode({ topic: 'T' }).brief).toBe('【引用节点】T');
  });

  it('超长正文截断到 cap', () => {
    const long = 'x'.repeat(5000);
    const b = briefFromNode({ topic: 'T', detail: long }, { cap: 100 });
    expect(b.brief.length).toBeLessThan(140);
  });

  it('并进提问：引用在前、问题在后；空问题只给引用', () => {
    expect(mergeQuestion('【引用】A', '为什么')).toBe('【引用】A\n\n问题：为什么');
    expect(mergeQuestion('【引用】A', '')).toBe('【引用】A');
    expect(mergeQuestion('', '为什么')).toBe('为什么');
  });
});
