/* =================================================================
   Archer Diagram — XML 同步包（Ver1.27）
   -----------------------------------------------------------------
   把「授权票据」和「预设库」打包成一个本地 .xml 文件。该文件可：
     - 在网页版 / 本地版 / 直接双击打开的 HTML 版之间互相导入；
     - 让付费授权与预设（栏位预设 + 计划预设）一起同步；
     - 免费用户也能单独同步预设库（票据为空即可）。

   设计要点：
     - 票据是纯文本，直接写进 <ticket>，便于人工查看；
     - 预设是 JSON，用 base64url(UTF-8) 放进 <presets>，避免 XML 转义问题；
     - <integrity> 用 SHA-256 校验「票据 + 预设原文」，防止手滑或截断；
     - 所有算法复用 js/license-core.js，桌面版与网页版完全一致。
   ================================================================= */
(function (global) {
  'use strict';

  var LC = global.RDLicenseCore || null;
  var MAX_XML = 10 * 1024 * 1024; // 10 MB guard

  /* ---------- encoding helpers (fall back if core unavailable) ---------- */
  function utf8Bytes(str) {
    if (LC) return LC.utf8Bytes(str);
    return new Uint8Array(unescape(encodeURIComponent(String(str == null ? '' : str)))
      .split('').map(function (c) { return c.charCodeAt(0) & 255; }));
  }
  function utf8FromBytes(bytes) {
    if (LC) return LC.utf8FromBytes(bytes);
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return decodeURIComponent(escape(s));
  }
  function b64urlEncode(bytes) {
    if (LC) return LC.b64urlEncode(bytes);
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function b64urlDecode(str) {
    if (LC) return LC.b64urlDecode(str);
    var s = String(str).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var raw = atob(s);
    var out = [];
    for (var i = 0; i < raw.length; i++) out.push(raw.charCodeAt(i));
    return out;
  }
  function sha256hex(str) {
    if (LC) return LC.sha256hex(str);
    return ''; // integrity disabled only in the pathological no-core build
  }
  function xmlEscape(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }
  function xmlUnescape(s) {
    return String(s == null ? '' : s).replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  }
  function stamp() {
    try { return new Date().toISOString(); } catch (e) { return String(Date.now()); }
  }

  /* ---------- export ---------- */
  function buildXml(opts) {
    opts = opts || {};
    var ticket = String(opts.ticket || '');
    var presets = opts.presets || { cols: [], plans: [] };
    var cols = Array.isArray(presets.cols) ? presets.cols : [];
    var plans = Array.isArray(presets.plans) ? presets.plans : [];
    var presetsJson = JSON.stringify({ cols: cols, plans: plans });
    var packed = b64urlEncode(utf8Bytes(presetsJson));
    var tier = opts.tier || (ticket ? 'pro' : 'free');
    /* Integrity covers metadata too, so tampering with <tier> is rejected. */
    var integrity = sha256hex(tier + '\n' + ticket + '\n' + presetsJson);
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<ArcherSync version="1" app="Archer Diagram" exportedAt="' + xmlEscape(stamp()) + '">\n' +
      '  <license>\n' +
      '    <tier>' + xmlEscape(tier) + '</tier>\n' +
      '    <ticket>' + xmlEscape(ticket) + '</ticket>\n' +
      '  </license>\n' +
      '  <presets encoding="base64url-utf8-json" cols="' + cols.length + '" plans="' + plans.length + '">' +
      packed + '</presets>\n' +
      (integrity ? '  <integrity algo="SHA-256">' + integrity + '</integrity>\n' : '') +
      '</ArcherSync>\n';
  }

  function downloadXml(xml, filename) {
    var name = filename || ('ArcherQin-sync-' + new Date().toISOString().slice(0, 10) + '.xml');
    var blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ } }, 3000);
    return name;
  }

  /* ---------- import ---------- */
  function extract(text) {
    var doc = null;
    if (typeof DOMParser !== 'undefined') {
      try {
        var parsed = new DOMParser().parseFromString(text, 'application/xml');
        if (!parsed.getElementsByTagName('parsererror').length) doc = parsed;
      } catch (e) { doc = null; }
    }
    function node(tag) {
      if (doc) {
        var list = doc.getElementsByTagName(tag);
        return list.length ? list[0].textContent : '';
      }
      var m = String(text).match(new RegExp('<' + tag + '\\b[^>]*>([\\s\\S]*?)</' + tag + '>', 'i'));
      return m ? m[1] : '';
    }
    return {
      root: doc ? doc.getElementsByTagName('ArcherSync') : null,
      tier: node('tier').trim(),
      ticket: xmlUnescape(node('ticket')).trim(),
      presetsRaw: node('presets').replace(/\s+/g, ''),
      integrity: node('integrity').trim().toLowerCase(),
      cols: (function () {
        var m = String(text).match(/<presets\b[^>]*\bcols="(\d+)"/i);
        return m ? parseInt(m[1], 10) : -1;
      })(),
      plans: (function () {
        var m = String(text).match(/<presets\b[^>]*\bplans="(\d+)"/i);
        return m ? parseInt(m[1], 10) : -1;
      })()
    };
  }

  function parseXml(text) {
    var raw = String(text == null ? '' : text);
    if (!raw.trim()) return { ok: false, reason: 'empty' };
    if (raw.length > MAX_XML) return { ok: false, reason: 'tooLarge' };
    var x = extract(raw);
    if (x.root && !x.root.length) return { ok: false, reason: 'notSyncFile' };
    if (!x.root && !/<ArcherSync\b/i.test(raw)) return { ok: false, reason: 'notSyncFile' };
    if (!x.presetsRaw) return { ok: false, reason: 'noPresets' };

    var presetsJson;
    try { presetsJson = utf8FromBytes(b64urlDecode(x.presetsRaw)); }
    catch (e) { return { ok: false, reason: 'badEncoding' }; }
    var presets;
    try { presets = JSON.parse(presetsJson); }
    catch (e) { return { ok: false, reason: 'badJson' }; }
    if (!presets || !Array.isArray(presets.cols) || !Array.isArray(presets.plans))
      return { ok: false, reason: 'badShape' };

    if (x.integrity) {
      var tier = x.tier || (x.ticket ? 'pro' : 'free');
      var expect = sha256hex(tier + '\n' + x.ticket + '\n' + JSON.stringify(presets));
      if (!expect || expect.toLowerCase() !== x.integrity) return { ok: false, reason: 'integrity' };
    }
    if (x.cols >= 0 && x.cols !== presets.cols.length) return { ok: false, reason: 'integrity' };
    if (x.plans >= 0 && x.plans !== presets.plans.length) return { ok: false, reason: 'integrity' };

    return {
      ok: true,
      ticket: x.ticket,
      tier: x.tier || (x.ticket ? 'pro' : 'free'),
      presets: { cols: presets.cols, plans: presets.plans },
      stats: { cols: presets.cols.length, plans: presets.plans.length, hasTicket: !!x.ticket }
    };
  }

  /* Read a File object chosen by <input type="file">. */
  function readFile(file, done) {
    if (!file) { done({ ok: false, reason: 'empty' }); return; }
    if (file.size > MAX_XML) { done({ ok: false, reason: 'tooLarge' }); return; }
    var reader = new FileReader();
    reader.onload = function () { done(parseXml(reader.result)); };
    reader.onerror = function () { done({ ok: false, reason: 'readFailed' }); };
    reader.readAsText(file, 'utf-8');
  }

  global.RDSync = {
    MAX_XML: MAX_XML,
    buildXml: buildXml,
    downloadXml: downloadXml,
    parseXml: parseXml,
    readFile: readFile,
    xmlEscape: xmlEscape,
    xmlUnescape: xmlUnescape
  };
})(window);
