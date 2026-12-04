/* Archer Digram — tiny, dependency-free XLSX (OOXML) codec.
 *
 * Why this exists: the app has no bundler and no npm libraries in the
 * renderer, but "＋ 设备" must import / export a REAL .xlsx workbook that
 * Excel and WPS open without a repair prompt.  A minimal SpreadsheetML
 * package is enough: inline strings (no sharedStrings table), one styles.xml
 * with a bold header style, and a ZIP container with STORED (uncompressed)
 * entries.  Reading accepts both STORED and DEFLATED entries so workbooks
 * saved by Excel round-trip too.
 */
(function (global) {
  'use strict';

  const TE = new TextEncoder();
  const TD = new TextDecoder('utf-8');

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
      /* XML 1.0 forbids most C0 control characters */
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  }

  /* ---------------- ZIP ---------------- */

  const CRC_TABLE = (function () {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(u8) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  const u16 = v => [v & 255, (v >>> 8) & 255];
  const u32 = v => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  const xmlHead = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

  function zip(files) {
    const body = [], central = [];
    let offset = 0, cdSize = 0;
    files.forEach(function (f) {
      const name = TE.encode(f.name);
      const data = typeof f.data === 'string' ? TE.encode(f.data) : f.data;
      const crc = crc32(data);
      const local = Uint8Array.from([].concat(
        [0x50, 0x4B, 0x03, 0x04], u16(20), u16(0), u16(0), u16(0), u16(0),
        u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0)
      ));
      body.push(local, name, data);
      const ch = Uint8Array.from([].concat(
        [0x50, 0x4B, 0x01, 0x02], u16(20), u16(20), u16(0), u16(0), u16(0), u16(0),
        u32(crc), u32(data.length), u32(data.length),
        u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset)
      ));
      central.push(ch, name);
      offset += local.length + name.length + data.length;
      cdSize += ch.length + name.length;
    });
    const eocd = Uint8Array.from([].concat(
      [0x50, 0x4B, 0x05, 0x06], u16(0), u16(0), u16(files.length), u16(files.length),
      u32(cdSize), u32(offset), u16(0)
    ));
    const all = body.concat(central, [eocd]);
    let total = 0;
    all.forEach(a => { total += a.length; });
    const out = new Uint8Array(total);
    let p = 0;
    all.forEach(a => { out.set(a, p); p += a.length; });
    return out;
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('当前环境不支持 deflate-raw，请把 Excel 另存为 CSV 后再试');
    }
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }

  /* ---------------- SpreadsheetML ---------------- */

  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const PKG_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';

  function safeSheetName(s, i) {
    return String(s || ('Sheet' + (i + 1)))
      .replace(/[\\\/\?\*\[\]:]/g, '').slice(0, 31) || ('Sheet' + (i + 1));
  }

  function colName(n) {
    let s = '';
    n += 1;
    while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }

  function colIndex(letters) {
    let n = 0;
    for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
    return n - 1;
  }

  function cellXml(ref, value, header) {
    const style = header ? ' s="1"' : '';
    if (!header && typeof value === 'number' && isFinite(value)) {
      return '<c r="' + ref + '"' + style + '><v>' + value + '</v></c>';
    }
    const s = String(value == null ? '' : value);
    const keep = /^\s|\s$/.test(s) ? ' xml:space="preserve"' : '';
    return '<c r="' + ref + '" t="inlineStr"' + style + '><is><t' + keep + '>' + esc(s) + '</t></is></c>';
  }

  function sheetXml(rows) {
    let width = 0;
    rows.forEach(r => { if (r.length > width) width = r.length; });
    const widths = [];
    for (let c = 0; c < width; c++) {
      let w = 10;
      rows.forEach(r => {
        const v = String(r[c] == null ? '' : r[c]);
        /* CJK glyphs are roughly two cells wide */
        const len = v.replace(/[^\u0000-\u00ff]/g, 'xx').length;
        if (len + 2 > w) w = Math.min(42, len + 2);
      });
      widths.push('<col min="' + (c + 1) + '" max="' + (c + 1) + '" width="' + w + '" customWidth="1"/>');
    }
    const body = rows.map(function (r, ri) {
      const cells = [];
      for (let c = 0; c < r.length; c++) cells.push(cellXml(colName(c) + (ri + 1), r[c], ri === 0));
      return '<row r="' + (ri + 1) + '">' + cells.join('') + '</row>';
    }).join('');
    return xmlHead +
      '<worksheet xmlns="' + NS + '">' +
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
      '<sheetFormatPr defaultRowHeight="15"/>' +
      (widths.length ? '<cols>' + widths.join('') + '</cols>' : '') +
      '<sheetData>' + body + '</sheetData>' +
      '</worksheet>';
  }

  const STYLES = xmlHead +
    '<styleSheet xmlns="' + NS + '">' +
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FF1F6B74"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>';

  function contentTypes(n) {
    let s = xmlHead + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>';
    for (let i = 1; i <= n; i++) {
      s += '<Override PartName="/xl/worksheets/sheet' + i + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
    }
    return s + '</Types>';
  }

  function workbookXml(sheets) {
    return xmlHead + '<workbook xmlns="' + NS + '" xmlns:r="' + REL_NS + '"><sheets>' +
      sheets.map((s, i) => '<sheet name="' + esc(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') +
      '</sheets></workbook>';
  }

  function workbookRels(n) {
    let s = xmlHead + '<Relationships xmlns="' + PKG_NS + '">';
    for (let i = 1; i <= n; i++) {
      s += '<Relationship Id="rId' + i + '" Type="' + REL_NS + '/worksheet" Target="worksheets/sheet' + i + '.xml"/>';
    }
    return s + '<Relationship Id="rId' + (n + 1) + '" Type="' + REL_NS + '/styles" Target="styles.xml"/></Relationships>';
  }

  const ROOT_RELS = xmlHead + '<Relationships xmlns="' + PKG_NS + '">' +
    '<Relationship Id="rId1" Type="' + REL_NS + '/officeDocument" Target="xl/workbook.xml"/></Relationships>';

  /* sheets: [{ name, rows: [[...], ...] }], first row of each sheet = header */
  function write(sheets) {
    const list = (sheets || []).filter(Boolean).map(function (s, i) {
      return {
        name: safeSheetName(s.name, i),
        rows: (s.rows || []).map(r => (r || []).map(v => (v == null ? '' : v)))
      };
    });
    if (!list.length) list.push({ name: 'Sheet1', rows: [['']] });
    const files = [
      { name: '[Content_Types].xml', data: contentTypes(list.length) },
      { name: '_rels/.rels', data: ROOT_RELS },
      { name: 'xl/workbook.xml', data: workbookXml(list) },
      { name: 'xl/_rels/workbook.xml.rels', data: workbookRels(list.length) },
      { name: 'xl/styles.xml', data: STYLES }
    ];
    list.forEach(function (s, i) {
      files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: sheetXml(s.rows) });
    });
    return zip(files);
  }

  function writeBlob(sheets) {
    return new Blob([write(sheets)], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
  }

  /* ---------------- reading ---------------- */

  function parseShared(xml) {
    if (!xml) return [];
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    return Array.from(doc.getElementsByTagName('si')).map(function (si) {
      return Array.from(si.getElementsByTagName('t')).map(n => n.textContent).join('');
    });
  }

  function parseSheet(xml, shared) {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const rows = [];
    Array.from(doc.getElementsByTagName('row')).forEach(function (rowEl) {
      const arr = [];
      Array.from(rowEl.getElementsByTagName('c')).forEach(function (c) {
        const ref = c.getAttribute('r') || '';
        const m = /^([A-Z]+)/.exec(ref);
        const idx = m ? colIndex(m[1]) : arr.length;
        const type = c.getAttribute('t');
        let val = '';
        if (type === 'inlineStr') {
          const is = c.getElementsByTagName('is')[0];
          val = is ? Array.from(is.getElementsByTagName('t')).map(n => n.textContent).join('') : '';
        } else {
          const v = c.getElementsByTagName('v')[0];
          val = v ? v.textContent : '';
          if (type === 's') val = shared[Number(val)] || '';
        }
        while (arr.length < idx) arr.push('');
        arr[idx] = val;
      });
      rows.push(arr);
    });
    return rows;
  }

  /* Returns [{ name, rows }]. Async because DEFLATE is stream-based. */
  async function read(buffer) {
    const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const V = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    const from = Math.max(0, u8.length - 65558);
    for (let i = u8.length - 22; i >= from; i--) {
      if (V.getUint32(i, true) === 0x06054B50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('不是有效的 xlsx 文件（找不到 ZIP 结尾）');
    const count = V.getUint16(eocd + 10, true);
    let p = V.getUint32(eocd + 16, true);
    const parts = {};
    for (let n = 0; n < count; n++) {
      if (p + 46 > u8.length || V.getUint32(p, true) !== 0x02014B50) break;
      const method = V.getUint16(p + 10, true);
      const csize = V.getUint32(p + 20, true);
      const fnLen = V.getUint16(p + 28, true);
      const exLen = V.getUint16(p + 30, true);
      const cmLen = V.getUint16(p + 32, true);
      const lo = V.getUint32(p + 42, true);
      const name = TD.decode(u8.subarray(p + 46, p + 46 + fnLen));
      if (/^xl\/(worksheets\/sheet\d+\.xml|sharedStrings\.xml|workbook\.xml|_rels\/workbook\.xml\.rels)$/.test(name)) {
        const lfLen = V.getUint16(lo + 26, true);
        const leLen = V.getUint16(lo + 28, true);
        const start = lo + 30 + lfLen + leLen;
        const raw = u8.subarray(start, start + csize);
        let data;
        if (method === 0) data = raw;
        else if (method === 8) data = await inflateRaw(raw);
        else throw new Error('不支持的 xlsx 压缩方式（method ' + method + '）');
        parts[name] = TD.decode(data);
      }
      p += 46 + fnLen + exLen + cmLen;
    }
    if (!parts['xl/workbook.xml']) throw new Error('xlsx 缺少 workbook.xml');

    const wb = new DOMParser().parseFromString(parts['xl/workbook.xml'], 'application/xml');
    const rels = {};
    if (parts['xl/_rels/workbook.xml.rels']) {
      const rd = new DOMParser().parseFromString(parts['xl/_rels/workbook.xml.rels'], 'application/xml');
      Array.from(rd.getElementsByTagName('Relationship')).forEach(function (r) {
        rels[r.getAttribute('Id')] = r.getAttribute('Target');
      });
    }
    const shared = parseShared(parts['xl/sharedStrings.xml']);
    const out = [];
    Array.from(wb.getElementsByTagName('sheet')).forEach(function (s, i) {
      let target = rels[s.getAttribute('r:id')] || ('worksheets/sheet' + (i + 1) + '.xml');
      target = target.charAt(0) === '/' ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
      const xml = parts[target] || parts['xl/worksheets/sheet' + (i + 1) + '.xml'];
      out.push({
        name: s.getAttribute('name') || ('Sheet' + (i + 1)),
        rows: xml ? parseSheet(xml, shared) : []
      });
    });
    return out;
  }

  global.RDXlsx = {
    write: write,
    writeBlob: writeBlob,
    read: read,
    colName: colName,
    /* exposed for the electron/asar probes */
    _crc32: crc32
  };
})(typeof window !== 'undefined' ? window : globalThis);
