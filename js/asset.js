/* RigDeck — background drawings (underlays).
 *
 * Raster files (jpg/png/webp/bmp) are stored as data: URLs in an in-memory
 * cache and mirrored to disk through the Electron IPC bridge. The plan JSON
 * only keeps an assetId, so a 20 MB drawing never hits the ~5 MB
 * localStorage quota. DXF files are parsed into SVG primitives (LINE /
 * LWPOLYLINE / CIRCLE / ARC / TEXT) and cached the same way.
 *
 * In a plain browser (headless CDP probes) there is no IPC; we fall back to
 * <input type=file> + FileReader and localStorage for small assets.
 */
(function (global) {
  'use strict';

  const FS = global.archerFS || null;
  const KEY = 'rigdeck.asset.v1.';
  const mem = new Map();       /* assetId -> data URL (raster) or DXF text */
  const dxfCache = new Map();  /* assetId -> SVG inner markup */

  function uid() { return Math.random().toString(36).slice(2, 11); }
  function dataUrl(id) { return mem.get(id) || ''; }
  function svgFor(u) { return u && dxfCache.get(u.assetId) || ''; }

  function hasIpc() { return !!(FS && FS.readAsset && FS.writeAsset); }

  function persist(id, payload) {
    if (hasIpc()) {
      return Promise.resolve(FS.writeAsset(id, payload)).catch(function () { return false; });
    }
    try { localStorage.setItem(KEY + id, payload); return Promise.resolve(true); }
    catch (e) { return Promise.resolve(false); }
  }

  function restore(id) {
    if (mem.has(id)) return Promise.resolve(true);
    if (hasIpc()) {
      return Promise.resolve(FS.readAsset(id)).then(function (txt) {
        if (!txt) return false;
        mem.set(id, txt);
        if (/^\s*0\s*[\r\n]+SECTION/i.test(txt)) dxfCache.set(id, parseDxf(txt));
        return true;
      }).catch(function () { return false; });
    }
    try {
      const txt = localStorage.getItem(KEY + id);
      if (!txt) return Promise.resolve(false);
      mem.set(id, txt);
      if (/^\s*0\s*[\r\n]+SECTION/i.test(txt)) dxfCache.set(id, parseDxf(txt));
      return Promise.resolve(true);
    } catch (e) { return Promise.resolve(false); }
  }

  /* Reload every asset referenced by the current plan, then redraw once. */
  function loadAll(list, done) {
    const ids = (list || []).map(u => u.assetId).filter(Boolean);
    Promise.all(ids.map(restore)).then(function () { if (done) done(); });
  }

  /* ---------------- ASCII DXF -> SVG ---------------- */

  function num(v) { const n = Number(v); return isFinite(n) ? n : 0; }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }
  const STROKE = '#9fb3c8';

  function parseDxf(text) {
    const lines = String(text).split(/\r?\n/);
    const pairs = [];
    for (let i = 0; i + 1 < lines.length; i += 2) {
      const code = lines[i].trim();
      if (!/^\d+$/.test(code)) continue;
      pairs.push([Number(code), lines[i + 1].trim()]);
    }

    const out = [];
    let section = '', inEntities = false;
    let cur = null;

    function flush() {
      if (!cur) return;
      const g = cur;
      if (g.type === 'LINE') {
        out.push('<line x1="' + num(g.x1) + '" y1="' + num(g.y1) + '" x2="' + num(g.x2) +
          '" y2="' + num(g.y2) + '" stroke="' + STROKE + '" stroke-width="1"/>');
      } else if (g.type === 'CIRCLE') {
        out.push('<circle cx="' + num(g.x) + '" cy="' + num(g.y) + '" r="' + num(g.r) +
          '" fill="none" stroke="' + STROKE + '" stroke-width="1"/>');
      } else if (g.type === 'ARC') {
        const a1 = num(g.a1) * Math.PI / 180, a2 = num(g.a2) * Math.PI / 180;
        const r = num(g.r);
        let sweep = a2 - a1;
        while (sweep < 0) sweep += Math.PI * 2;
        if (sweep < 1e-6) sweep = Math.PI * 2;
        const x1 = num(g.x) + r * Math.cos(a1), y1 = num(g.y) + r * Math.sin(a1);
        const x2 = num(g.x) + r * Math.cos(a1 + sweep), y2 = num(g.y) + r * Math.sin(a1 + sweep);
        out.push('<path d="M' + x1.toFixed(2) + ',' + y1.toFixed(2) + ' A' + r + ',' + r + ' 0 ' +
          (sweep > Math.PI ? 1 : 0) + ' 1 ' + x2.toFixed(2) + ',' + y2.toFixed(2) +
          '" fill="none" stroke="' + STROKE + '" stroke-width="1"/>');
      } else if (g.type === 'LWPOLYLINE') {
        if (g.pts.length > 1) {
          let d = 'M' + g.pts.map(p => p.x.toFixed(2) + ',' + p.y.toFixed(2)).join(' L');
          if (g.closed) d += ' Z';
          out.push('<path d="' + d + '" fill="none" stroke="' + STROKE + '" stroke-width="1"/>');
        }
      } else if (g.type === 'TEXT') {
        out.push('<text x="' + num(g.x) + '" y="' + num(g.y) + '" fill="' + STROKE +
          '" font-size="' + (num(g.h) || 10) + '" transform="scale(1,-1) translate(0,' + (-2 * num(g.y)) + ')">' +
          esc(g.text) + '</text>');
      }
      cur = null;
    }

    let pendingX = null;
    for (let i = 0; i < pairs.length; i++) {
      const code = pairs[i][0], v = pairs[i][1];
      if (code === 0) {
        flush();
        if (v === 'SECTION') {
          const nxt = pairs[i + 1];
          section = (nxt && nxt[0] === 2) ? nxt[1] : '';
          inEntities = section === 'ENTITIES';
          continue;
        }
        if (v === 'ENDSEC') { inEntities = false; section = ''; continue; }
        if (!inEntities) continue;
        if (v === 'LINE' || v === 'CIRCLE' || v === 'ARC' || v === 'LWPOLYLINE' || v === 'TEXT') {
          cur = { type: v, pts: [], closed: false };
          pendingX = null;
        }
        continue;
      }
      if (!inEntities || !cur) continue;
      if (cur.type === 'LINE') {
        if (code === 10) cur.x1 = num(v);
        else if (code === 20) cur.y1 = num(v);
        else if (code === 11) cur.x2 = num(v);
        else if (code === 21) cur.y2 = num(v);
      } else if (cur.type === 'CIRCLE' || cur.type === 'ARC') {
        if (code === 10) cur.x = num(v);
        else if (code === 20) cur.y = num(v);
        else if (code === 40) cur.r = num(v);
        else if (code === 50) cur.a1 = num(v);
        else if (code === 51) cur.a2 = num(v);
      } else if (cur.type === 'LWPOLYLINE') {
        if (code === 10) pendingX = num(v);
        else if (code === 20 && pendingX !== null) { cur.pts.push({ x: pendingX, y: num(v) }); pendingX = null; }
        else if (code === 70) cur.closed = !!(num(v) & 1);
      } else if (cur.type === 'TEXT') {
        if (code === 10) cur.x = num(v);
        else if (code === 20) cur.y = num(v);
        else if (code === 40) cur.h = num(v);
        else if (code === 1) cur.text = v;
      }
    }
    flush();
    /* DXF is Y-up; SVG is Y-down. Flip the whole drawing about the X axis. */
    return '<g transform="scale(1,-1)">' + out.join('') + '</g>';
  }

  /* ---------------- file ingestion ---------------- */

  function isDxf(name) { return /\.dxf$/i.test(name || ''); }

  function imageSize(dataUrl) {
    return new Promise(function (resolve) {
      const img = new Image();
      img.onload = function () { resolve({ w: img.naturalWidth || 1200, h: img.naturalHeight || 800 }); };
      img.onerror = function () { resolve({ w: 1200, h: 800 }); };
      img.src = dataUrl;
    });
  }

  /* Reads a File (browser) or the result of the native picker, caches it and
     returns plan-ready underlay metadata. `at` is the world coordinate where
     the drawing should land (usually the centre of the visible canvas). */
  function addFile(file, at) {
    const name = file.name || 'drawing';
    if (/\.dwg$/i.test(name)) {
      return Promise.reject(new Error('DWG 为二进制格式，请先在 CAD 软件中另存为 DXF 后添加'));
    }
    const id = uid();
    const dxf = isDxf(name);
    return new Promise(function (resolve, reject) {
      const fr = new FileReader();
      fr.onerror = function () { reject(new Error('文件读取失败')); };
      fr.onload = function () {
        const payload = String(fr.result || '');
        mem.set(id, payload);
        if (dxf) {
          dxfCache.set(id, parseDxf(payload));
          persist(id, payload);
          resolve({
            name: name, kind: 'dxf', assetId: id,
            x: Math.round((at && at.x) || 0), y: Math.round((at && at.y) || 0),
            width: 800, height: 600, scale: 1, opacity: 0.45,
            sourcePath: file.path || name
          });
        } else {
          imageSize(payload).then(function (sz) {
            const maxW = 1600, maxH = 1200;
            const k = Math.min(1, maxW / sz.w, maxH / sz.h);
            const w = Math.round(sz.w * k), h = Math.round(sz.h * k);
            persist(id, payload);
            resolve({
              name: name, kind: 'image', assetId: id,
              x: Math.round((at && at.x) || 0) - Math.round(w / 2),
              y: Math.round((at && at.y) || 0) - Math.round(h / 2),
              width: w, height: h, scale: 1, opacity: 0.45,
              sourcePath: file.path || name
            });
          });
        }
      };
      if (dxf) fr.readAsText(file); else fr.readAsDataURL(file);
    });
  }

  /* Native picker item -> plan-ready underlay record. */
  function nativeRecord(r, at) {
    if (!r || r.error || !r.dataUrl) return Promise.resolve(null);
    const id = uid();
    const name = r.name || 'drawing';
    const dxf = isDxf(name);
    mem.set(id, r.dataUrl);
    if (dxf) {
      dxfCache.set(id, parseDxf(r.dataUrl));
      persist(id, r.dataUrl);
      return Promise.resolve({
        name: name, kind: 'dxf', assetId: id,
        x: Math.round((at && at.x) || 0), y: Math.round((at && at.y) || 0),
        width: 800, height: 600, scale: 1, opacity: 0.45,
        sourcePath: r.path || name
      });
    }
    return imageSize(r.dataUrl).then(function (sz) {
      const k = Math.min(1, 1600 / sz.w, 1200 / sz.h);
      const w = Math.round(sz.w * k), h = Math.round(sz.h * k);
      persist(id, r.dataUrl);
      return {
        name: name, kind: 'image', assetId: id,
        x: Math.round((at && at.x) || 0) - Math.round(w / 2),
        y: Math.round((at && at.y) || 0) - Math.round(h / 2),
        width: w, height: h, scale: 1, opacity: 0.45,
        sourcePath: r.path || name
      };
    });
  }

  /* Browser fallback: hidden <input type=file multiple> + FileReader. */
  function pickFiles(inputEl, at) {
    return new Promise(function (resolve, reject) {
      if (!inputEl) { reject(new Error('没有可用的文件选择器')); return; }
      inputEl.value = '';
      inputEl.onchange = function () {
        const files = Array.prototype.slice.call(inputEl.files || []);
        if (!files.length) { resolve([]); return; }
        Promise.all(files.map(f => addFile(f, at))).then(resolve, reject);
      };
      inputEl.click();
    });
  }

  /* Single-file picker, kept for compatibility with older callers. */
  function pick(inputEl, at) {
    if (hasIpc() && FS.pickImage) {
      return Promise.resolve(FS.pickImage((global.RDLang && global.RDLang.lang) || 'zh')).then(function (r) {
        if (!r || r.canceled || r.error) {
          if (r && r.error) throw new Error(r.error);
          return null;
        }
        return nativeRecord(r, at);
      });
    }
    return pickFiles(inputEl, at).then(a => a[0] || null);
  }

  /* V1.72: import one or several LOCAL images in one pick. Electron uses the
     native multi-select dialog; plain browsers use <input multiple>. */
  function pickMany(inputEl, at) {
    if (hasIpc() && FS.pickImage) {
      return Promise.resolve(FS.pickImage((global.RDLang && global.RDLang.lang) || 'zh')).then(function (r) {
        if (!r || r.canceled) return [];
        if (r.error && !Array.isArray(r.files)) throw new Error(r.error);
        const list = Array.isArray(r.files) ? r.files : [r];
        return Promise.all(list.map(x => nativeRecord(x, at))).then(a => a.filter(Boolean));
      });
    }
    return pickFiles(inputEl, at);
  }

  global.RDAssets = {
    dataUrl: dataUrl,
    svgFor: svgFor,
    pick: pick,
    pickMany: pickMany,
    addFile: addFile,
    loadAll: loadAll,
    parseDxf: parseDxf,
    hasIpc: hasIpc,
    size: function () { return mem.size; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
