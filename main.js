// RigDeck desktop shell (Electron). The renderer is plain HTML/CSS/JS:
// no bundler, no native modules, so the same files also run in a browser.
const { app, BrowserWindow, shell, Menu, ipcMain, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
/* Ver1.26c: desktop and plain-HTML builds share one licence core, so a ticket
   signed by either build verifies in the other. No duplicate secrets/algos. */
const LC = require('./js/license-core.js');

const isDev = !app.isPackaged;

/* ---------------- Ver1.26c: security boundary ---------------- */
/* Every IPC call must come from this app's own renderer, never from a
   loaded remote page or an injected script. */
function assertSender(e) {
  try {
    const from = new URL(e.senderFrame.url);
    const expected = pathToFileURL(path.join(__dirname, 'index.html')).href;
    if (from.protocol !== 'file:' || from.href !== expected) throw new Error('unexpected sender');
  } catch (err) {
    console.warn('[Archer] rejected IPC sender', e && e.senderFrame && e.senderFrame.url);
    throw new Error('IPC sender rejected');
  }
}

function langData(lang) {
  const table = {
    zh: {
      image: '导入本地图片 / 图纸', library: '打开本地器材库',
      folder: '选择本地库的存储位置', imgFilter: '图片 / 图纸', libFilter: 'Archer 器材库',
      dwg: 'DWG 为二进制格式，请先另存为 DXF 后添加'
    },
    'zh-TW': {
      image: '匯入本機圖片 / 圖紙', library: '開啟本機器材庫',
      folder: '選擇本機庫的儲存位置', imgFilter: '圖片 / 圖紙', libFilter: 'Archer 器材庫',
      dwg: 'DWG 為二進位格式，請先另存為 DXF 後新增'
    },
    en: {
      image: 'Import local images / drawings', library: 'Open local gear library',
      folder: 'Choose library storage folder', imgFilter: 'Images / drawings', libFilter: 'Archer gear library',
      dwg: 'DWG is binary — please save it as DXF first'
    }
  };
  return table[lang] || table.zh;
}

/* Ver1.26c: all ticket/VIP logic lives in js/license-core.js, shared with
   the plain-HTML build so a ticket from either build verifies in the other.
   Local aliases keep the IPC handlers below readable. */
const VIP_SALT = LC.VIP_SALT;
const VIP_DIGESTS = new Set(LC.VIP_DIGESTS);
const TICKET_TTL = LC.TICKET_TTL;
const signTicket = LC.signTicket;
const verifyTicket = LC.verifyTicket;
const keyChecksum = LC.keyChecksum;

function createWindow() {
  const win = new BrowserWindow({
    width: 1500,
    height: 940,
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: '#0b0f14',
    title: 'Archer_Diagram Ver1.28n',
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'index.html'));

  // keep the app single-origin: anything external opens in the default browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (ev, url) => {
    if (!url.startsWith('file://')) {
      ev.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    }
  });

  if (isDev) win.webContents.openDevTools({ mode: 'detach' });

  return win;
}

/* ---------------- V1.71: local drawings + portable gear library ---------- */

function assetsDir() {
  const d = path.join(app.getPath('userData'), 'assets');
  try { fs.mkdirSync(d, { recursive: true }); } catch (e) { console.warn('[Archer] ignored error', e); }
  return d;
}

function pathConfig() { return path.join(app.getPath('userData'), 'library-path.json'); }

/* Library writes stay inside our own userData folder. A renderer must not be
   able to redirect them to an arbitrary path on disk. */
function safeLibraryDir(dir) {
  const root = path.resolve(app.getPath('userData'));
  const abs = path.resolve(String(dir || ''));
  const rel = path.relative(root, abs);
  if (!abs || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null;
  return abs;
}

function libraryPath() {
  try {
    const cfg = pathConfig();
    if (fs.existsSync(cfg)) {
      const j = JSON.parse(fs.readFileSync(cfg, 'utf8'));
      if (j && j.dir) {
        const dir = safeLibraryDir(j.dir);
        if (dir) return path.join(dir, 'gear-library.json');
      }
    }
  } catch (e) { console.warn('[Archer] library path config unreadable', e); }
  return path.join(app.getPath('userData'), 'gear-library.json');
}

function readText(p) {
  try { return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : ''; }
  catch (e) { return ''; }
}

/* V1.73: the "Add image" button accepts any common local raster format,
   several files at once, and DXF drawings. MIME is mapped explicitly so
   svg / tiff / avif do not end up as a bogus "image/svg" data URL. */
const IMAGE_MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
  webp: 'image/webp', bmp: 'image/bmp', gif: 'image/gif',
  tif: 'image/tiff', tiff: 'image/tiff', svg: 'image/svg+xml', avif: 'image/avif'
};

function readPickerFile(p, lang) {
  const name = path.basename(p);
  if (/\.dwg$/i.test(name)) {
    return { name: name, path: p, error: langData(lang).dwg };
  }
  try {
    if (/\.dxf$/i.test(name)) return { name: name, path: p, dataUrl: fs.readFileSync(p, 'utf8') };
    const ext = path.extname(p).slice(1).toLowerCase();
    const mime = IMAGE_MIME[ext] || ('image/' + (ext || 'png'));
    return { name: name, path: p, dataUrl: 'data:' + mime + ';base64,' + fs.readFileSync(p).toString('base64') };
  } catch (e) { return { name: name, path: p, error: String(e.message || e) }; }
}

function registerFileIpc() {
  ipcMain.handle('fs:pick-image', async (e, lang) => {
    assertSender(e);
    const L = langData(lang);
    const r = await dialog.showOpenDialog({
      title: L.image,
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: L.imgFilter, extensions: [
        'jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif', 'tif', 'tiff', 'svg', 'avif', 'dxf', 'dwg'
      ] }]
    });
    if (r.canceled || !r.filePaths.length) return { canceled: true };
    const files = r.filePaths.map(p => readPickerFile(p, lang));
    const first = files[0];
    /* single-file callers (legacy pick) read the top-level fields */
    return {
      files: files,
      name: first.name, path: first.path,
      dataUrl: first.dataUrl, error: first.error
    };
  });

  ipcMain.handle('fs:pick-library', async (e, lang) => {
    assertSender(e);
    const L = langData(lang);
    const r = await dialog.showOpenDialog({
      title: L.library,
      properties: ['openFile'],
      filters: [{ name: L.libFilter, extensions: ['json'] }]
    });
    if (r.canceled || !r.filePaths.length) return { canceled: true };
    const p = r.filePaths[0];
    return { name: path.basename(p), path: p, text: readText(p) };
  });

  ipcMain.handle('fs:choose-folder', async (e, lang) => {
    assertSender(e);
    const r = await dialog.showOpenDialog({
      title: langData(lang).folder,
      defaultPath: app.getPath('userData'),
      properties: ['openDirectory', 'createDirectory']
    });
    return (r.canceled || !r.filePaths.length) ? null : r.filePaths[0];
  });

  ipcMain.handle('fs:get-library-path', (e) => { assertSender(e); return libraryPath(); });
  ipcMain.handle('fs:set-library-path', (e, dir) => {
    assertSender(e);
    const safe = safeLibraryDir(dir);
    if (!safe) { console.warn('[Archer] refused out-of-scope library path'); return false; }
    try {
      fs.mkdirSync(safe, { recursive: true });
      fs.writeFileSync(pathConfig(), JSON.stringify({ dir: safe }), 'utf8');
      return true;
    } catch (err) { console.warn('[Archer] library path write failed', err); return false; }
  });

  ipcMain.handle('fs:write-asset', (e, id, payload) => {
    assertSender(e);
    const safe = String(id).replace(/[^a-z0-9]/gi, '').slice(0, 64);
    if (!safe || String(payload).length > 40 * 1024 * 1024) return false;
    try {
      fs.writeFileSync(path.join(assetsDir(), safe + '.txt'), String(payload), 'utf8');
      return true;
    } catch (err) { console.warn('[Archer] asset write failed', err); return false; }
  });
  ipcMain.handle('fs:read-asset', (e, id) => {
    assertSender(e);
    const safe = String(id).replace(/[^a-z0-9]/gi, '').slice(0, 64);
    return safe ? readText(path.join(assetsDir(), safe + '.txt')) : '';
  });

  ipcMain.handle('fs:write-library', (e, text) => {
    assertSender(e);
    if (String(text).length > 40 * 1024 * 1024) return false;
    try {
      const p = libraryPath();
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, String(text), 'utf8');
      return true;
    } catch (err) { console.warn('[Archer] library write failed', err); return false; }
  });
  ipcMain.handle('fs:read-library', (e) => { assertSender(e); return readText(libraryPath()); });
}

/* Config and licensing live in the main process: the renderer can only read
   the result, never the signing secret or the vendor-code digest. */
function registerSystemIpc() {
  ipcMain.handle('config:get', (e) => {
    assertSender(e);
    let activationUrl = '';
    const candidates = [
      path.join(path.dirname(process.execPath), 'activation.json'),
      path.join(app.getPath('userData'), 'activation.json')
    ];
    if (process.resourcesPath) candidates.push(path.join(path.dirname(process.resourcesPath), 'activation.json'));
    for (const p of candidates) {
      try {
        if (fs.existsSync(p)) {
          const j = JSON.parse(fs.readFileSync(p, 'utf8'));
          if (j && j.url) { activationUrl = String(j.url).replace(/\/+$/, ''); break; }
        }
      } catch (err) { console.warn('[Archer] activation config unreadable', err); }
    }
    return { activationUrl, packaged: app.isPackaged, dev: isDev };
  });

  ipcMain.handle('license:verify', (e, ticket) => { assertSender(e); return verifyTicket(ticket); });

  ipcMain.handle('license:issue', (e, opts) => {
    assertSender(e);
    const o = opts || {};
    const now = Number(o.serverTime) > 1000000000000 ? Number(o.serverTime) : Date.now();
    if (o.vip) {
      if (!LC.isVipCode(o.vipCode)) return null;
      /* VIP is lifetime: exp=0 means never expires in the shared core. */
      return signTicket({ tier: 'pro', vip: true, key: 'VIP', iat: now, exp: 0 });
    }
    const m = String(o.key || '').match(/^ARCHER-PRO-([A-Z2-9]{8})-([A-Z2-9]{4})$/);
    if (!m || keyChecksum(m[1]) !== m[2]) return null;
    return signTicket({ tier: 'pro', vip: false, key: o.key, iat: now, exp: now + TICKET_TTL });
  });
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  registerFileIpc();
  registerSystemIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
