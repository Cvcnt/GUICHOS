const { contextBridge, ipcRenderer } = require('electron');

const call = (ch, ...a) => ipcRenderer.invoke(ch, ...a);
const on = (ch, cb) => { const f = (_e, p) => cb(p); ipcRenderer.on(ch, f); return () => ipcRenderer.removeListener(ch, f); };

contextBridge.exposeInMainWorld('api', {
  session: () => call('session'),
  get: id => call('get', id),
  create: doc => call('create', doc),
  save: (id, doc, expectStamp, force) => call('save', id, doc, expectStamp, force),
  toggleConf: (id, k) => call('toggleConf', id, k),
  trash: id => call('trash', id),
  restore: id => call('restore', id),
  remove: id => call('remove', id),
  importMany: docs => call('importMany', docs),
  setMember: (id, patch) => call('setMember', id, patch),
  saveFile: (filename, data) => call('saveFile', { filename, data }),
  showInFolder: p => call('showInFolder', p),
  onChange: cb => on('store:changed', cb),
  onReload: cb => on('session:reload', cb),
  onMenuUsers: cb => on('menu:users', cb)
});
