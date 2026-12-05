'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (ch, ...a) =>
  ipcRenderer.invoke(ch, ...a).then(r => { if (!r.ok) throw new Error(r.error); return r.data; });

const names = ['status', 'unlock', 'lock', 'list', 'get', 'addItem', 'updateItem', 'removeItem',
  'addFolder', 'deleteFolder', 'pickFiles', 'importPaths', 'exportItem', 'changePassword',
  'twofaBegin', 'twofaConfirm', 'twofaDisable', 'recover', 'setSettings', 'copy',   'twofaBegin', 'twofaConfirm', 'twofaDisable', 'recover', 'setSettings', 'copy', 'qrMode'];

const api = {};
for (const n of names) api[n] = (...a) => call(n, ...a);
api.pathFor = f => webUtils.getPathForFile(f);

contextBridge.exposeInMainWorld('vault', api);
