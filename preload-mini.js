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
  /* 【tmwn5kziy】模型/推理等级：取自内置 DSH 自己的配置（agent-default-model） */
  dshModel: (force) => ipcRenderer.invoke('mini:dsh-model', !!force),
  /* 【tmwnczk25】快捷指令与内置面板同一份 */
  /* 【tmwn8agbk·主题】小窗跟着主窗的明暗/皮肤（值只有一份，主进程给） */
  theme: () => ipcRenderer.invoke('app:mini-theme'),
  /* 【tmwobnow8】置顶锁定（只锁"在最上层"，不锁位置） */
  pinGet: () => ipcRenderer.invoke('mini:pin-get'),
  models: () => ipcRenderer.invoke('mini:models'),
  onResized: (cb) => { ipcRenderer.on('mini:resized', (_e, b) => { try { cb(b || {}); } catch (e) { } }); },
  setPin: (on) => ipcRenderer.invoke('mini:pin-set', on !== false),
  /* 【tmwoegmu8】两级切换（顺便调窗口高度） */
  setStage: (stage) => ipcRenderer.invoke('mini:stage', stage),
  /* 【tmwoegmu8】内置 DSH 的对话列表 + 「显示侧栏」的 hover 显隐 */
  sessionList: () => ipcRenderer.invoke('app:dsh-sessions'),
  sessionsShow: () => ipcRenderer.invoke('mini:sessions-show'),
  sessionsHide: () => ipcRenderer.invoke('mini:sessions-hide'),
  onTheme: (cb) => { ipcRenderer.on('mini:theme', (_e, p) => { try { cb(p || {}); } catch (e) { } }); },
  quickPrompts: () => ipcRenderer.invoke('app:quick-prompts'),
  setQuickPrompts: (items) => ipcRenderer.invoke('app:quick-prompts-set', items),
  collapse: (next) => ipcRenderer.invoke('mini:toggle-collapse', next),
  hide: () => ipcRenderer.invoke('mini:hide'),
  __testBlur: () => ipcRenderer.invoke('mini:__test-blur'),
  __testOutside: () => ipcRenderer.invoke('mini:__test-outside'),
  /* 当前项目名（用于让检索落在正确的项目上）：复用既有只读 IPC */
  projects: () => ipcRenderer.invoke('project:list'),
  /* tmwmxjltg 拖放投放：主进程把「拖进来的节点/详情框」推给本窗，本窗只负责显示与并入提问。 */
  onAttach: (cb) => {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('mini:attach', (_e, payload) => { try { cb(payload || {}); } catch (err) { /* 页面自己的错不炸主进程 */ } });
  },
  /* tmwmxjltg 松手上报：指针在小窗上松手时，主窗收不到 mouseup ⇒ 由本窗把「我这儿松手了」告诉主进程。 */
  reportRelease: () => ipcRenderer.send('mini:drop-release')
});
