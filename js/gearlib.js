/* RigDeck — local custom gear library (schema v2).
 *
 * The renderer's working set stays RD.userGear() (localStorage), so the
 * existing library panel keeps working. This module adds a real, portable
 * JSON library file: it can live in a user-chosen folder, be opened from
 * disk, imported (merged or replaced), or exported as a backup.
 *
 * Record fields (the "模式" requested by the user):
 *   maker 品牌 / category 类型 / name 设备名称
 *   inTypes 输入接口型号种类数 / inPortCounts 每种型号的接口数量
 *   outTypes / outPortCounts (output side)
 *   watts 功耗 / rentalPrice 租赁价 / purchasePrice 采购价 / homepage 官网主页
 * The four port counts are DERIVED from `ports`, never stored twice.
 */
(function (global) {
  'use strict';

  const R = global.RD;
  const FS = global.archerFS || null;
  const PATH_KEY = 'rigdeck.libraryPath.v2';
  const FILE_KEY = 'rigdeck.libraryFile.v2';
  const SCHEMA = 2;

  function hasIpc() { return !!(FS && FS.writeLibrary); }
  function uid() { return Math.random().toString(36).slice(2, 11); }

  function portList(raw) {
    return (raw || []).map(function (p) {
      return {
        n: String(p.n || p.name || 'Port'),
        s: String(p.s || p.signal || 'sdi'),
        d: (p.d || p.dir) === 'out' ? 'out' : 'in'
      };
    });
  }

  function statsOf(rec) {
    function side(dir) {
      const by = new Map();
      rec.ports.forEach(function (p) {
        if (p.d !== dir) return;
        by.set(p.s, (by.get(p.s) || 0) + 1);
      });
      const counts = [...by.entries()].map(([k, v]) => ({ signal: k, count: v }));
      return { types: counts.length, counts: counts, total: counts.reduce((n, c) => n + c.count, 0) };
    }
    const i = side('in'), o = side('out');
    return {
      inTypes: i.types, inPortCounts: i.counts, inPortTotal: i.total,
      outTypes: o.types, outPortCounts: o.counts, outPortTotal: o.total
    };
  }

  /* Anything read from disk is normalised before it reaches the app. */
  function normalize(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const watts = (src.watts === undefined || src.watts === null || src.watts === '')
      ? null : (Number(src.watts) || 0);
    return {
      id: String(src.id || uid()),
      schemaVersion: SCHEMA,
      name: String(src.name || '未命名设备').slice(0, 160),
      maker: String(src.maker || '').slice(0, 120),
      category: String(src.category || src.cat || '我的器材').slice(0, 120),
      cat: String(src.cat || src.category || 'other'),
      ports: portList(src.ports),
      watts: watts,
      powerSource: src.powerSource && typeof src.powerSource === 'object'
        ? { kind: String(src.powerSource.kind || 'unknown'),
            url: String(src.powerSource.url || ''),
            note: String(src.powerSource.note || ''),
            model: String(src.powerSource.model || '') }
        : (watts == null ? { kind: 'unknown', url: '', note: '' }
                         : { kind: 'user', url: '', note: '用户手动填写' }),
      weight: Number(src.weight) || 0,
      ru: Number(src.ru) || 0,
      color: String(src.color || '#35d0ba'),
      rentalPrice: (src.rentalPrice === undefined || src.rentalPrice === null || src.rentalPrice === '')
        ? null : Number(src.rentalPrice),
      purchasePrice: (src.purchasePrice === undefined || src.purchasePrice === null || src.purchasePrice === '')
        ? null : Number(src.purchasePrice),
      homepage: String(src.homepage || ''),
      notes: String(src.notes || ''),
      origin: String(src.origin || 'mine'),
      updatedAt: Number(src.updatedAt) || Date.now()
    };
  }

  function toTpl(rec) {
    return {
      id: rec.id, name: rec.name, maker: rec.maker,
      category: rec.category, cat: rec.cat,
      ports: rec.ports.map(p => ({ n: p.n, s: p.s, d: p.d })),
      watts: rec.watts, powerSource: rec.powerSource,
      weight: rec.weight, ru: rec.ru, color: rec.color,
      rentalPrice: rec.rentalPrice, purchasePrice: rec.purchasePrice,
      homepage: rec.homepage, notes: rec.notes, mine: true
    };
  }

  function all() { return (R.userGear() || []).map(normalize); }

  function file() {
    return {
      schemaVersion: SCHEMA,
      name: '我的器材库',
      exportedAt: Date.now(),
      items: all()
    };
  }
  function fileText() { return JSON.stringify(file(), null, 2); }

  function dedupeKey(rec) {
    return (rec.maker + '|' + rec.name + '|' + rec.category).toLowerCase();
  }

  /* Import a library JSON string. mode: 'merge' (default, keep newer record
     on conflict) or 'replace'. Returns { added, updated, total }. */
  function importText(text, mode) {
    let parsed;
    try { parsed = JSON.parse(text); }
    catch (e) { throw new Error('文件不是有效的 JSON'); }
    const items = Array.isArray(parsed) ? parsed : (parsed && parsed.items);
    if (!Array.isArray(items)) throw new Error('库文件缺少 items 数组');

    const incoming = items.map(normalize);
    const current = mode === 'replace' ? [] : all();
    const byKey = new Map(current.map(r => [dedupeKey(r), r]));
    let added = 0, updated = 0;
    incoming.forEach(function (r) {
      const k = dedupeKey(r);
      const old = byKey.get(k);
      if (!old) { byKey.set(k, r); added++; }
      else if ((r.updatedAt || 0) >= (old.updatedAt || 0)) { byKey.set(k, r); updated++; }
    });
    const list = [...byKey.values()];
    R.saveUserGear(list.map(toTpl));
    saveFile();
    return { added: added, updated: updated, total: list.length };
  }

  /* ---------------- disk / fallback persistence ---------------- */

  function saveFile() {
    const txt = fileText();
    if (hasIpc()) return Promise.resolve(FS.writeLibrary(txt)).catch(function () { return false; });
    try { localStorage.setItem(FILE_KEY, txt); } catch (e) { /* quota */ }
    return Promise.resolve(true);
  }

  function getPath() {
    if (hasIpc() && FS.getLibraryPath) {
      return Promise.resolve(FS.getLibraryPath()).then(function (p) { return p || ''; });
    }
    return Promise.resolve(localStorage.getItem(PATH_KEY) || '');
  }

  function setPath() {
    if (hasIpc() && FS.chooseFolder) {
      return Promise.resolve(FS.chooseFolder((global.RDLang && global.RDLang.lang) || 'zh')).then(function (dir) {
        if (!dir) return null;
        return Promise.resolve(FS.setLibraryPath(dir))
          .then(function () { saveFile(); return dir; });
      });
    }
    /* Browser fallback: ask for a folder name and remember it. */
    const dir = global.prompt('本地库存储位置（文件夹名称）', localStorage.getItem(PATH_KEY) || '我的器材库');
    if (!dir) return Promise.resolve(null);
    try { localStorage.setItem(PATH_KEY, dir); } catch (e) { console.warn('[Archer] ignored error', e); }
    saveFile();
    return Promise.resolve(dir);
  }

  /* Open a library file chosen from disk and load it as the working set. */
  function openFromDisk(inputEl, mode) {
    if (hasIpc() && FS.pickLibrary) {
      return Promise.resolve(FS.pickLibrary((global.RDLang && global.RDLang.lang) || 'zh')).then(function (r) {
        if (!r || !r.text) return null;
        return importText(r.text, mode || 'replace');
      });
    }
    return new Promise(function (resolve, reject) {
      if (!inputEl) { reject(new Error('没有可用的文件选择器')); return; }
      inputEl.value = '';
      inputEl.onchange = function () {
        const f = inputEl.files && inputEl.files[0];
        if (!f) { resolve(null); return; }
        const fr = new FileReader();
        fr.onload = function () {
          try { resolve(importText(String(fr.result), mode || 'merge')); }
          catch (e) { reject(e); }
        };
        fr.onerror = function () { reject(new Error('读取失败')); };
        fr.readAsText(f);
      };
      inputEl.click();
    });
  }

  function exportBackup() {
    const txt = fileText();
    const blob = new Blob([txt], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'archer-gear-library.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    return Promise.resolve(true);
  }

  /* Save one newly-built record into the working set + disk file. */
  function saveRecord(tpl) {
    const rec2 = normalize(tpl);
    rec2.updatedAt = Date.now();
    R.addUserGear(toTpl(rec2));
    saveFile();
    return rec2;
  }

  global.RDGearLib = {
    SCHEMA: SCHEMA,
    normalize: normalize,
    statsOf: statsOf,
    toTpl: toTpl,
    all: all,
    file: file,
    fileText: fileText,
    importText: importText,
    saveRecord: saveRecord,
    saveFile: saveFile,
    getPath: getPath,
    setPath: setPath,
    openFromDisk: openFromDisk,
    exportBackup: exportBackup,
    hasIpc: hasIpc
  };
})(typeof window !== 'undefined' ? window : globalThis);
