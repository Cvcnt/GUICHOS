const { app, BrowserWindow, ipcMain, dialog, Menu, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { FileStore, FILE } = require('./store-file');
const Core = require('./renderer/core');

app.commandLine.appendSwitch('lang', 'pt-BR');
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

/* ---------- configuração local (por computador) ---------- */
const cfgPath = () => path.join(app.getPath('userData'), 'config.json');
function readCfg() { try { return JSON.parse(fs.readFileSync(cfgPath(), 'utf8')); } catch (_) { return {}; } }
function writeCfg(c) { fs.mkdirSync(path.dirname(cfgPath()), { recursive: true }); fs.writeFileSync(cfgPath(), JSON.stringify(c, null, 2)); }
let cfg;
const defaultDir = () => path.join(app.getPath('documents'), 'Controle de Guinchos');

let store = null, storeErr = null, win = null;
function broadcast(ch, payload) { for (const w of BrowserWindow.getAllWindows()) w.webContents.send(ch, payload); }

function openStore() {
  if (store) store.unwatch();
  store = null; storeErr = null;
  try {
    store = new FileStore(cfg.dataDir, { onChange: snap => broadcast('store:changed', snap) });
    store.ensureMember(cfg.uid, os.userInfo().username.toUpperCase());
    store.watch();
  } catch (e) { storeErr = e.message || String(e); store = null; }
}

function session() {
  if (!store) return { error: storeErr || 'Dados indisponíveis.', dataDir: cfg.dataDir };
  const snap = store.snapshot();
  return { uid: cfg.uid, papel: snap.membros[cfg.uid]?.papel || 'leitor', dataDir: cfg.dataDir, version: app.getVersion(), ...snap };
}

/* ---------- IPC ---------- */
function handle(ch, fn) {
  ipcMain.handle(ch, async (_e, ...args) => {
    try {
      if (!store) throw Object.assign(new Error(storeErr || 'Dados indisponíveis.'), { code: 'sem_dados' });
      return { ok: true, v: await fn(...args) };
    } catch (e) { return { ok: false, code: e.code || 'erro', msg: e.message, cur: e.cur }; }
  });
}
const now = () => new Date().toISOString();
const sanitize = doc => {
  const o = { data: String(doc.data || ''), tipo: Core.TIPOS.includes(doc.tipo) ? doc.tipo : '' };
  for (const k of Core.TXT) o[k] = String(doc[k] || '').toUpperCase().slice(0, 200);
  for (const k of Core.NUM) o[k] = typeof doc[k] === 'number' && isFinite(doc[k]) && doc[k] >= 0 ? doc[k] : null;
  o.conf = {}; for (const [k] of Core.CONF) o.conf[k] = !!(doc.conf || {})[k];
  return o;
};

ipcMain.handle('session', () => session());
handle('get', id => store.get(id));
handle('create', doc => {
  const t = now();
  return store.create(cfg.uid, { ...sanitize(doc), criadoEm: t, criadoPor: cfg.uid, atualizadoEm: t, atualizadoPor: cfg.uid, excluido: false, hist: Core.histPush(null, 'criou', cfg.uid, '', t) });
});
handle('save', (id, doc, expectStamp, force) => {
  const r = sanitize(doc);
  return store.update(cfg.uid, id, cur => {
    const stamp = cur.atualizadoEm || cur.criadoEm || null;
    if (!force && stamp !== expectStamp) throw Object.assign(new Error('Alterado por outra pessoa'), { code: 'conflito', cur });
    const t = now();
    return { ...r, atualizadoEm: t, atualizadoPor: cfg.uid, hist: Core.histPush(cur, 'editou', cfg.uid, Core.diff(cur, r), t) };
  });
});
handle('toggleConf', (id, k) => {
  const lab = (Core.CONF.find(c => c[0] === k) || [])[1];
  if (!lab) throw new Error('Confirmação inválida');
  return store.update(cfg.uid, id, cur => {
    const v = !(cur.conf || {})[k];
    return { conf: { [k]: v }, atualizadoEm: now(), atualizadoPor: cfg.uid, hist: Core.histPush(cur, v ? 'confirmou' : 'desmarcou', cfg.uid, lab) };
  });
});
handle('trash', id => store.update(cfg.uid, id, cur => ({ excluido: true, excluidoEm: now(), excluidoPor: cfg.uid, hist: Core.histPush(cur, 'excluiu', cfg.uid) })));
handle('restore', id => store.update(cfg.uid, id, cur => ({ excluido: false, atualizadoEm: now(), atualizadoPor: cfg.uid, hist: Core.histPush(cur, 'restaurou', cfg.uid) })));
handle('remove', id => store.remove(cfg.uid, id));
handle('importMany', docs => {
  const t = now();
  return store.createMany(cfg.uid, docs.map(d => ({ ...sanitize(d), criadoEm: t, criadoPor: cfg.uid, atualizadoEm: t, atualizadoPor: cfg.uid, excluido: false, hist: Core.histPush(null, 'criou', cfg.uid, 'importado do app antigo', t) })));
});
handle('setMember', (alvo, patch) => store.setMember(cfg.uid, alvo, patch));

ipcMain.handle('saveFile', async (e, { filename, data }) => {
  const ext = path.extname(filename).slice(1);
  const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), {
    defaultPath: path.join(app.getPath('downloads'), filename),
    filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
  });
  if (r.canceled || !r.filePath) return { ok: false, code: 'declined' };
  try {
    fs.writeFileSync(r.filePath, typeof data === 'string' ? data : Buffer.from(data));
    return { ok: true, path: r.filePath };
  } catch (err) { return { ok: false, code: 'erro', msg: err.message }; }
});
ipcMain.handle('showInFolder', (_e, p) => { shell.showItemInFolder(p); });

/* ---------- pasta de dados ---------- */
async function chooseDataDir() {
  const r = await dialog.showOpenDialog(win, {
    title: 'Escolher pasta de dados', defaultPath: cfg.dataDir,
    properties: ['openDirectory', 'createDirectory'],
    message: 'Para vários computadores usarem os mesmos dados, escolha uma pasta compartilhada da rede (ou do OneDrive/Google Drive).'
  });
  if (r.canceled || !r.filePaths[0]) return;
  const dir = r.filePaths[0];
  if (path.resolve(dir) === path.resolve(cfg.dataDir)) return;
  const destFile = path.join(dir, FILE), srcFile = path.join(cfg.dataDir, FILE);
  if (!fs.existsSync(destFile) && fs.existsSync(srcFile)) {
    const c = await dialog.showMessageBox(win, {
      type: 'question', buttons: ['Copiar meus dados para lá', 'Começar vazio nessa pasta', 'Cancelar'], defaultId: 0, cancelId: 2,
      title: 'Pasta de dados', message: 'Essa pasta ainda não tem dados.', detail: 'Deseja copiar os atendimentos atuais para a nova pasta?'
    });
    if (c.response === 2) return;
    if (c.response === 0) fs.copyFileSync(srcFile, destFile);
  } else if (fs.existsSync(destFile)) {
    const c = await dialog.showMessageBox(win, {
      type: 'info', buttons: ['Usar essa pasta', 'Cancelar'], defaultId: 0, cancelId: 1,
      title: 'Pasta de dados', message: 'Essa pasta já tem atendimentos.', detail: 'O app passará a usar os dados que estão lá. Os dados da pasta antiga não são apagados.'
    });
    if (c.response === 1) return;
  }
  cfg.dataDir = dir; writeCfg(cfg);
  openStore();
  broadcast('session:reload', null);
}

function buildMenu() {
  const isDev = !app.isPackaged;
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Arquivo', submenu: [
      { label: 'Escolher pasta de dados…', click: chooseDataDir },
      { label: 'Abrir pasta de dados', click: () => shell.openPath(cfg.dataDir) },
      { type: 'separator' },
      { label: 'Fazer backup agora', click: () => {
        if (!store) return;
        try { const p = store.backupNow(); if (p) shell.showItemInFolder(p); else dialog.showMessageBox(win, { message: 'Ainda não há dados para copiar.' }); }
        catch (e) { dialog.showErrorBox('Backup', e.message); }
      } },
      { label: 'Abrir pasta de backups', click: () => { const d = path.join(cfg.dataDir, 'backups'); fs.mkdirSync(d, { recursive: true }); shell.openPath(d); } },
      { type: 'separator' },
      { label: 'Sair', role: 'quit' }
    ] },
    { label: 'Usuários', submenu: [{ label: 'Gerenciar usuários e meu nome…', click: () => broadcast('menu:users', null) }] },
    { label: 'Exibir', submenu: [
      { label: 'Recarregar', role: 'reload' }, { type: 'separator' },
      { label: 'Aumentar zoom', role: 'zoomIn' }, { label: 'Diminuir zoom', role: 'zoomOut' }, { label: 'Zoom normal', role: 'resetZoom' },
      { type: 'separator' }, { label: 'Tela cheia', role: 'togglefullscreen' },
      ...(isDev ? [{ role: 'toggleDevTools' }] : [])
    ] },
    { label: 'Ajuda', submenu: [{ label: 'Sobre', click: () => dialog.showMessageBox(win, {
      title: 'Sobre', message: `Controle de Guinchos ${app.getVersion()}`,
      detail: `Dados em: ${cfg.dataDir}\nBackups diários em: ${path.join(cfg.dataDir, 'backups')}`
    }) }] }
  ]));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360, height: 900, minWidth: 380, minHeight: 500, show: false,
    backgroundColor: '#f4f3ee', title: 'Controle de Guinchos',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  });
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => {
  cfg = readCfg();
  let changed = false;
  if (!cfg.uid) { cfg.uid = crypto.randomUUID(); changed = true; }
  if (!cfg.dataDir) { cfg.dataDir = process.env.GUINCHOS_DATA_DIR || defaultDir(); changed = true; }
  if (changed) writeCfg(cfg);
  openStore();
  buildMenu();
  createWindow();
});
app.on('window-all-closed', () => app.quit());
