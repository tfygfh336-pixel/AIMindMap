/* preload-mini.js —— 【tmwbhtoqr】全局小窗的桥：**只**暴露三件事
 *   ① ask：复用同一条 AI 通道（主进程 `app:ask` = cli ask = dsh headless，和内置对话同一套能力）
 *   ② selection：读剪贴板当前文本（取词，不注入别的进程）
 *   ③ 窗口：收起/展开、隐藏、状态
 * 不开 nodeIntegration、不把 ipcRenderer 整个丢给页面。 */
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mini', {
  /* 与内置侧栏同一个调用：kind = 'explain' | 'ask'，question 可选 */
  ask: (projectName, nodeId, opts) => ipcRenderer.invoke('app:ask', projectName, nodeId, opts || {}),
  selection: () => ipcRenderer.invoke('mini:selection'),
  state: () => ipcRenderer.invoke('mini:state'),
  collapse: (next) => ipcRenderer.invoke('mini:toggle-collapse', next),
  hide: () => ipcRenderer.invoke('mini:hide'),
  /* 当前项目名（用于让检索落在正确的项目上）：复用既有只读 IPC */
  projects: () => ipcRenderer.invoke('project:list'),
});
