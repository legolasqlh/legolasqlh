// Preload (Ver1.26b): sandbox is ON. No fs/path access here — configuration
// and license verification are main-process responsibilities. The renderer
// receives only read-only bridges through contextBridge.
const { contextBridge, ipcRenderer } = require('electron');

function expose(name, api) {
  try { contextBridge.exposeInMainWorld(name, api); }
  catch (e) { console.warn('[Archer] expose failed for ' + name, e); }
}

// `get()` is async: license.js picks up the URL on boot and falls back to the
// plain-browser globals when this bridge is absent (CDP probes).
expose('archerConfig', {
  get: () => ipcRenderer.invoke('config:get')
});
expose('archerLicense', {
  verify: (ticket) => ipcRenderer.invoke('license:verify', ticket),
  issue: (opts) => ipcRenderer.invoke('license:issue', opts)
});

/* Local drawings and portable gear libraries. Every call crosses a
   sender-checked IPC boundary in main.js; `lang` selects dialog wording. */
expose('archerFS', {
  has: true,
  pickImage: (lang) => ipcRenderer.invoke('fs:pick-image', lang),
  pickLibrary: (lang) => ipcRenderer.invoke('fs:pick-library', lang),
  chooseFolder: (lang) => ipcRenderer.invoke('fs:choose-folder', lang),
  readAsset: (id) => ipcRenderer.invoke('fs:read-asset', id),
  writeAsset: (id, payload) => ipcRenderer.invoke('fs:write-asset', id, payload),
  readLibrary: () => ipcRenderer.invoke('fs:read-library'),
  writeLibrary: (text) => ipcRenderer.invoke('fs:write-library', text),
  getLibraryPath: () => ipcRenderer.invoke('fs:get-library-path'),
  setLibraryPath: (dir) => ipcRenderer.invoke('fs:set-library-path', dir)
});
