'use strict';
/* src/mini-drop.js —— 【tmwmxjltg】"把节点/详情框拖进悬浮 AI 工具栏"的**纯判定层**。
 *
 * 为什么单独抽出来：投放这条链有三段（主进程轮询拿指针 / 判定落点 / 取内容推给小窗），
 * 其中**只有"该不该投、投的是什么 id"这段是纯逻辑**，可以脱离 Electron 单测；
 * 主进程那段只做 IO（executeJavaScript 取文字、webContents.send 推给小窗）。
 *
 * 三件事：
 *   ① decideMiniDrop —— 指针在不在小窗上 + 这批能不能投 ⇒ 'attach' | 'cancel' | 'none'
 *   ② stripFdPrefix  —— 详情框上报的是合成 id（`fdbox:node:<id>` / `fdbox:assoc:<id>`），剥成真 id
 *   ③ briefFromNode  —— 节点 → 给 AI 的引用文本（标题 + 正文纯文本，截断）
 */

/** 合成 id 前缀（与 `renderer/app-detail-drag.js` 的 FD_DROP_PREFIX 同一个值，改了要一起改） */
const FD_PREFIX = 'fdbox:';

/** `fdbox:node:<id>` / `fdbox:assoc:<id>` → `<id>`；不是合成 id 就原样返回。 */
function stripFdPrefix(raw) {
  const s = String(raw == null ? '' : raw);
  if (s.indexOf(FD_PREFIX) !== 0) return s;
  const parts = s.split(':');
  return parts.slice(2).join(':');
}

/** 指针是否落在矩形内（屏幕坐标；矩形来自 `BrowserWindow.getBounds()`） */
function pointInRect(pt, rect) {
  if (!pt || !rect) return false;
  return pt.x >= rect.x && pt.x <= rect.x + rect.width
    && pt.y >= rect.y && pt.y <= rect.y + rect.height;
}

/**
 * 这次松手该做什么。
 * @param {{pt?:{x:number,y:number}, miniBounds?:object|null, ids?:string[], droppable?:boolean}} ctx
 * @returns {{action:'attach'|'cancel'|'none', nodeId?:string, reason?:string}}
 *   attach = 真的投给小窗（附 nodeId）
 *   cancel = 这次拖拽本来就不能投（例如单选拖给 DSH 的规格），要通知渲染层还原偏移
 *   none   = 指针根本不在小窗上（这条路径不归它管，别抢别人的终点）
 */
function decideMiniDrop(ctx) {
  const c = ctx || {};
  const ids = Array.isArray(c.ids) ? c.ids : [];
  if (!ids.length) return { action: 'none', reason: 'no-ids' };
  if (!pointInRect(c.pt, c.miniBounds)) return { action: 'none', reason: 'point-not-over-mini' };
  if (c.droppable === false) return { action: 'cancel', reason: 'not-droppable', nodeId: stripFdPrefix(ids[0]) };
  return { action: 'attach', nodeId: stripFdPrefix(ids[0]) };
}

/** 节点 → 引用文本。detail 可能是 HTML（去标签、压空白、截断），没有正文就只给标题。 */
function briefFromNode(node, opts) {
  const o = opts || {};
  const cap = typeof o.cap === 'number' ? o.cap : 1500;
  const topic = String((node && node.topic) || (node && node.id) || '');
  const rawDetail = (node && ((node.data && node.data.detail) || node.detail)) || '';
  const txt = String(rawDetail).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, cap);
  return {
    label: topic,
    brief: '【引用节点】' + topic + (txt ? ('\n' + txt) : '')
  };
}

/** 小窗把引用并进提问：引用在前、问题在后（空问题就只有引用）。 */
function mergeQuestion(brief, question) {
  const b = String(brief == null ? '' : brief).trim();
  const q = String(question == null ? '' : question).trim();
  if (!b) return q;
  if (!q) return b;
  return b + '\n\n问题：' + q;
}

module.exports = {
  FD_PREFIX: FD_PREFIX, stripFdPrefix: stripFdPrefix, pointInRect: pointInRect,
  decideMiniDrop: decideMiniDrop, briefFromNode: briefFromNode, mergeQuestion: mergeQuestion
};
