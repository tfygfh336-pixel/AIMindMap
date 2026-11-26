'use strict';
/* 悬浮圆钮的桥：只暴露三件事（拖、保存位置、点击打开面板） */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('floatBtn', {
  dragBy: (dx, dy) => ipcRenderer.send('float-btn:drag', { dx: Number(dx) || 0, dy: Number(dy) || 0 }),
  save: () => ipcRenderer.send('float-btn:save'),
  click: () => ipcRenderer.send('float-btn:click'),
  /* 【tmwsxagc6】圆钮跟随主题（与主窗/对话窗同一套值） */
  theme: () => ipcRenderer.invoke('float:theme'),
  onTheme: (cb) => { ipcRenderer.on('float:theme', (_e, p) => { try { cb(p || {}); } catch (e) { } }); }
});
