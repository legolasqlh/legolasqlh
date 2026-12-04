/* RigDeck — export: PNG, PDF, CSV, JSON project files */

(function (global) {
  'use strict';

  const R = global.RD;
  const D = global.RDData;
  const t = global.RDLang ? global.RDLang.t : (s) => s;
  const RR = global.RDRender;

  /* ---------- helpers ---------- */

  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function safeName(s) {
    return (s || 'plan').replace(/[^\w\u4e00-\u9fa5\- ]+/g, '').trim().replace(/\s+/g, '-') || 'plan';
  }

  /* Build a standalone SVG document of the current plan, without selection UI. */
  function wellFormed(svg) {
    try {
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
      return !doc.querySelector('parsererror');
    } catch (e) { return false; }
  }

  function exportSvgString(pad) {
    pad = pad == null ? 48 : pad;
    const saved = new Set(R.state.ui.sel);
    R.sel.clear();
    RR.renderCanvas();

    const b = R.bounds();
    const vb = { x: Math.round(b.x - pad), y: Math.round(b.y - pad), w: Math.round(b.w + pad * 2), h: Math.round(b.h + pad * 2) };

    const world = document.getElementById('world').cloneNode(true);
    world.removeAttribute('transform');
    world.removeAttribute('id');
    // drop transient overlay pieces
    world.querySelectorAll('[data-transient]').forEach(n => n.remove());

    let inner = world.outerHTML;
    let svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="' + vb.w + '" height="' + vb.h +
      '" viewBox="' + vb.x + ' ' + vb.y + ' ' + vb.w + ' ' + vb.h + '">' +
      '<rect x="' + vb.x + '" y="' + vb.y + '" width="' + vb.w + '" height="' + vb.h + '" fill="' + D.palette().bg + '"/>' +
      inner +
      '</svg>';

    /* Safety net: a malformed attribute (e.g. a double quote inside a
       font-family) makes the Image load fail silently and the export
       dies. Validate the document; on failure strip font-family
       attributes and try once more rather than losing the export. */
    if (!wellFormed(svg)) {
      world.querySelectorAll('[font-family]').forEach(n => n.removeAttribute('font-family'));
      svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="' + vb.w + '" height="' + vb.h +
        '" viewBox="' + vb.x + ' ' + vb.y + ' ' + vb.w + ' ' + vb.h + '">' +
        '<rect x="' + vb.x + '" y="' + vb.y + '" width="' + vb.w + '" height="' + vb.h + '" fill="' + D.palette().bg + '"/>' +
        world.outerHTML +
        '</svg>';
    }

    R.state.ui.sel = saved;
    RR.renderAll();
    return svg;
  }

  /* Ver1.26b: a Blob URL avoids the data-URL length limit on large plans. */
  function svgToCanvas(svgStr, scale, cb) {
    const img = new Image();
    let url;
    try { url = URL.createObjectURL(new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' })); }
    catch (e) { url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgStr); }
    let done = false;
    const finish = (c) => {
      if (done) return;
      done = true;
      try { if (url.indexOf('blob:') === 0) URL.revokeObjectURL(url); } catch (e) { console.warn('[Archer] ignored error', e); }
      cb(c);
    };
    img.onload = function () {
      try {
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        const ctx = c.getContext('2d');
        if (!ctx) throw new Error('no 2d context');
        ctx.fillStyle = D.palette().bg;
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        if (global.RDLicense && !global.RDLicense.isPro()) applyWatermark(ctx, c.width, c.height);
        finish(c);
      } catch (e) { console.warn('[Archer] SVG rasterisation failed', e); finish(null); }
    };
    img.onerror = function (e) { console.warn('[Archer] SVG image load failed', e); finish(null); };
    img.src = url;
  }

  function setBusy(on) {
    document.querySelectorAll('[data-act="png"],[data-act="pdf"]').forEach(function (b) {
      b.classList.toggle('busy', !!on);
      b.disabled = !!on;
    });
  }

  /* Last-resort fallback: keep the user's drawing instead of losing the
     export entirely when the browser refuses to rasterise the SVG. */
  function exportSvgFallback(svgStr, ext) {
    download(new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' }),
      safeName(R.state.plan.name) + '.svg');
    toast(t('位图导出失败，已改为导出 SVG 源文件'));
  }

  /* ---------- watermark (Free edition) ---------- */

  /* Brand watermark for unlicensed exports. Kept as a literal on purpose:
     it must read the same in every UI language. */
  const WATERMARK_TEXT = 'ArcherQin';

  function applyWatermark(ctx, w, h) {
    const text = WATERMARK_TEXT;
    ctx.save();
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = '#aebfd0';
    ctx.font = 'bold 30px ' + R.FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.translate(w / 2, h / 2);
    ctx.rotate(-Math.PI / 7);
    const stepX = Math.ceil(ctx.measureText(text).width) + 130;
    const stepY = 150;
    const reach = Math.ceil(Math.max(w, h));
    for (let y = -reach; y <= reach; y += stepY) {
      for (let x = -reach; x <= reach; x += stepX) {
        ctx.fillText(text, x, y);
      }
    }
    ctx.restore();
  }

  /* ---------- PNG ---------- */

  function exportPNG() {
    const svgStr = exportSvgString(48);
    setBusy(true);
    svgToCanvas(svgStr, 2, function (c) {
      if (!c) { setBusy(false); exportSvgFallback(svgStr, 'png'); return; }
      c.toBlob(function (blob) {
        setBusy(false);
        if (!blob) { exportSvgFallback(svgStr, 'png'); return; }
        download(blob, safeName(R.state.plan.name) + '.png');
        toast(t('PNG 已导出'));
      }, 'image/png');
    });
  }

  /* ---------- PDF (minimal writer, single page, JPEG image) ---------- */

  function exportPDF() {
    const svgStr = exportSvgString(48);
    setBusy(true);
    svgToCanvas(svgStr, 2, function (c) {
      if (!c) { setBusy(false); exportSvgFallback(svgStr, 'pdf'); return; }
      const dataUrl = c.toDataURL('image/jpeg', 0.92);
      const b64 = dataUrl.split(',')[1];
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

      const landscape = c.width >= c.height;
      const pw = landscape ? 842 : 595;
      const ph = landscape ? 595 : 842;
      const pdf = buildPdf(bytes, c.width, c.height, pw, ph, R.state.plan.name || 'Archer_Diagram plan');
      setBusy(false);
      download(new Blob([pdf], { type: 'application/pdf' }), safeName(R.state.plan.name) + '.pdf');
      toast(t('PDF 已导出'));
    });
  }

  function buildPdf(jpegBytes, iw, ih, pw, ph, title) {
    const enc = new TextEncoder();
    const chunks = [];
    let len = 0;
    const push = (v) => {
      const b = typeof v === 'string' ? enc.encode(v) : v;
      chunks.push(b); len += b.length;
    };

    const margin = 28;
    const scale = Math.min((pw - margin * 2) / iw, (ph - margin * 2) / ih);
    const dw = iw * scale, dh = ih * scale;
    const ox = (pw - dw) / 2, oy = (ph - dh) / 2;

    const offsets = [0];
    const startObj = (n) => { offsets[n] = len; push(n + ' 0 obj\n'); };
    const endObj = () => push('endobj\n');

    push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

    startObj(1);
    push('<< /Type /Catalog /Pages 2 0 R >>\n');
    endObj();

    startObj(2);
    push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>\n');
    endObj();

    startObj(3);
    push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + pw + ' ' + ph + '] ' +
      '/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\n');
    endObj();

    startObj(4);
    push('<< /Type /XObject /Subtype /Image /Width ' + iw + ' /Height ' + ih +
      ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpegBytes.length + ' >>\nstream\n');
    push(jpegBytes);
    push('\nendstream\n');
    endObj();

    const content = 'q\n' + dw.toFixed(2) + ' 0 0 ' + dh.toFixed(2) + ' ' + ox.toFixed(2) + ' ' + oy.toFixed(2) + ' cm\n/Im0 Do\nQ\n';
    startObj(5);
    push('<< /Length ' + enc.encode(content).length + ' >>\nstream\n' + content + 'endstream\n');
    endObj();

    startObj(6);
    const info = '<< /Title (' + String(title).replace(/[()\\]/g, '') + ') /Producer (Archer_Diagram) >>\n';
    push(info);
    endObj();

    const xrefStart = len;
    const count = 7;
    let xref = 'xref\n0 ' + count + '\n0000000000 65535 f \n';
    for (let i = 1; i < count; i++) {
      xref += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    }
    push(xref);
    push('trailer\n<< /Size ' + count + ' /Root 1 0 R /Info 6 0 R >>\nstartxref\n' + xrefStart + '\n%%EOF\n');

    const total = chunks.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
  }

  /* ---------- CSV ---------- */

  function csvCell(v) {
    const s = String(v == null ? '' : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCsv(header, rows) {
    return '\uFEFF' + [header].concat(rows).map(r => r.map(csvCell).join(',')).join('\r\n');
  }

  /* V1.74: one section of a multi-block CSV. The combined equipment list uses
     several sections with different headers; Excel/WPS opens them as one sheet. */
  function csvBlock(header, rows) {
    return [header].concat(rows).map(r => r.map(csvCell).join(',')).join('\r\n');
  }

  function exportPatchCsv() {
    const cols = (global.RDLicense && global.RDLicense.isPro()) ? R.listCols('patch') : [];
    const rows = R.patchRows().map(r => [
      r.from, r.fromPort, r.to, r.toPort, RDRender.sigLabel(r.signal), r.length, r.label,
      r.bidirectional ? 'bi' : 'uni'
    ].concat(cols.map(c => R.listVal('patch', 'patch-' + r.id, c))));
    const csv = toCsv([
      'from_device', 'from_port', 'to_device', 'to_port', 'cable_type', 'length_m', 'cable_label', 'direction'
    ].concat(cols), rows);
    download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), safeName(R.state.plan.name) + '-patchlist.csv');
    toast(t('Patch list CSV 已导出'));
  }

  function exportPackCsv() {
    const rows = [];
    const { gear, cables } = R.packRows();
    const cols = (global.RDLicense && global.RDLicense.isPro()) ? R.listCols('gear') : [];
    const extra = ['rental_price_cny', 'purchase_price_cny', 'notes',
      'in_types', 'in_ports', 'out_types', 'out_ports'];
    /* gear list custom values are keyed by category+name; map by name here */
    const bomKeys = {};
    R.bomRows().groups.forEach(g => g.rows.forEach(r => { bomKeys[r.name] = r.key; }));

    gear.forEach(g => rows.push([
      'gear', g.name, g.maker || '', g.qty, '', g.labels.join(' / '),
      g.weight * g.qty, g.ru * g.qty,
      g.wattsUnit == null ? 'unknown' : g.wattsUnit,
      (g.wattsUnit == null ? 0 : g.wattsUnit) * g.qty,
      (g.powerSource && g.powerSource.kind) || 'unknown',
      g.rentalPrice == null ? '' : g.rentalPrice,
      g.purchasePrice == null ? '' : g.purchasePrice,
      g.notes || '',
      g.portInfo ? g.portInfo.inTypes : '',
      g.portInfo ? g.portInfo.inPortTotal : '',
      g.portInfo ? g.portInfo.outTypes : '',
      g.portInfo ? g.portInfo.outPortTotal : ''
    ].concat(cols.map(c => R.listVal('gear', bomKeys[g.name] || g.name, c)))));
    /* cables are already merged by (type, length) in packRows() */
    cables.forEach(c => rows.push([
      'cable', RDRender.sigLabel(c.signal) + ' · ' + c.length + 'm', '',
      c.qty, c.total, '', '', '', '', '', ''
    ].concat(extra.map(() => ''), cols.map(() => ''))));
    const csv = toCsv([
      'kind', 'item', 'maker', 'qty', 'total_length_m', 'labels',
      'weight_kg', 'rack_u', 'watts_per_unit', 'watts_total', 'power_source'
    ].concat(extra, cols), rows);
    download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), safeName(R.state.plan.name) + '-packlist.csv');
    toast(t('Packlist CSV 已导出'));
  }

  /* ---------- V1.74: combined equipment + cable statistics list ---------- */

  /* Cable statistics are built once here and reused by both the combined
     equipment list and the standalone (legacy) cable schedule export. */
  function cableSummaryBlock(cs, withTotal) {
    const rows = cs.list.map(c => [
      RDRender.sigLabel(c.signal), c.qty, c.total, c.avg, c.max, c.min,
      c.bidirectional ? 'bi' : 'uni'
    ]);
    if (withTotal) rows.push(['TOTAL', cs.qty, cs.total, '', '', '', '']);
    return csvBlock(['cable_type', 'qty', 'total_m', 'avg_m', 'max_m', 'min_m', 'direction'], rows);
  }

  function cableMergedBlock(cs, withTotal) {
    /* Pro custom columns on the cable schedule ride along as extra columns. */
    const cols = (global.RDLicense && global.RDLicense.isPro()) ? R.listCols('cables') : [];
    const rows = cs.groups.map((g, i) => [
      i + 1, RDRender.sigLabel(g.signal), g.length, g.qty, g.total,
      g.bidirectional ? 'bi' : 'uni', g.labels.join(' / ')
    ].concat(cols.map(c => R.listVal('cables', g.key, c))));
    if (withTotal) rows.push(['', 'TOTAL', '', cs.qty, cs.total, '', '']
      .concat(cols.map(() => '')));
    return csvBlock(['no', 'cable_type', 'length_m', 'qty', 'total_m', 'direction', 'cable_labels']
      .concat(cols), rows);
  }

  function exportBomCsv() {
    const bom = R.bomRows();
    const cs = R.cableStats();
    if (!bom.qty && !cs.qty) { toast(t('计划里还没有器材')); return; }
    /* Pro custom columns (e.g. 预计租赁费用 / 采购费用) ride along as extra
       CSV columns; the Free tier never gets them. */
    const cols = (global.RDLicense && global.RDLicense.isPro()) ? R.listCols('gear') : [];
    const rows = [];
    bom.groups.forEach(g => {
      g.rows.forEach(r => rows.push([
        g.category, r.name, r.maker, r.qty, r.unitWeight, r.weight, r.ru,
        r.wattsUnit == null ? 'unknown' : r.wattsUnit,
        r.watts,
        (r.powerSource && r.powerSource.kind) || 'unknown',
        r.labels.join(' / '),
        r.rentalPrice == null ? '' : r.rentalPrice,
        r.purchasePrice == null ? '' : r.purchasePrice,
        r.notes || '',
        r.portInfo ? r.portInfo.inTypes : '',
        r.portInfo ? r.portInfo.inPortTotal : '',
        r.portInfo ? r.portInfo.outTypes : '',
        r.portInfo ? r.portInfo.outPortTotal : '',
        /* V1.77: make the power source human-readable and traceable —
           label plus the note / official URL used by the lookup. */
        (global.RDPower && r.powerSource)
          ? global.RDPower.sourceLabel(r.powerSource.kind) : '未知',
        (r.powerSource && (r.powerSource.note || r.powerSource.url))
          ? [r.powerSource.note, r.powerSource.url].filter(Boolean).join(' | ') : ''
      ].concat(cols.map(c => R.listVal('gear', r.key, c)))));
    });
    const totalRow = [
      '', 'TOTAL', '', bom.qty, '', bom.weight, bom.ru,
      '', Math.round(bom.watts), '', '', '', '', '', '', '', '', '', '', ''
    ];
    cols.forEach(c => {
      let sum = 0, any = false;
      bom.groups.forEach(g => g.rows.forEach(r => {
        const v = parseFloat(R.listVal('gear', r.key, c));
        if (isFinite(v)) { sum += v; any = true; }
      }));
      totalRow.push(any ? Math.round(sum * 100) / 100 : '');
    });
    rows.push(totalRow);

    /* One file, three sections: equipment detail + TOTAL, cable summary by
       type, and the merged (type + length) cable schedule. Blank lines and
       '#' title rows keep the sections readable inside Excel/WPS. */
    const csv = [
      toCsv([
        'category', 'gear', 'maker', 'qty', 'unit_weight_kg', 'total_weight_kg', 'rack_u',
        'watts_per_unit', 'watts_total', 'power_source', 'labels',
        'rental_price_cny', 'purchase_price_cny', 'notes',
        'in_types', 'in_ports', 'out_types', 'out_ports',
        'power_source_label', 'power_note'
      ].concat(cols), rows),
      '',
      csvCell('# ' + t('线材统计 · 按类型汇总')),
      cableSummaryBlock(cs, true),
      '',
      csvCell('# ' + t('线材统计 · 合并同类项（类型 + 长度）')),
      cableMergedBlock(cs, true)
    ].join('\r\n');
    download(new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      safeName(R.state.plan.name) + '-equipment-and-cable-list.csv');
    toast(t('设备与线材清单 CSV 已导出（{0} 件 / 线材 {1} 根 {2} m / 功耗 {3} W）',
      bom.qty, cs.qty, cs.total, Math.round(bom.watts)));
  }

  /* Kept as a compatibility entry point for automation / the hidden button:
     the visible Export menu now points to the combined list above. */
  function exportCableCsv() {
    const cs = R.cableStats();
    if (!cs.qty) { toast(t('还没有连线')); return; }
    const csv = '\uFEFF' + cableSummaryBlock(cs, false) + '\r\n\r\n' + cableMergedBlock(cs, false);
    download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), safeName(R.state.plan.name) + '-cable-schedule.csv');
    toast(t('线材清单 CSV 已导出（{0} 根 / {1} m）', cs.qty, cs.total));
  }

  /* ---------- JSON project ---------- */

  function exportJson() {
    const payload = { format: 'rigdeck.plan', version: 1, exportedAt: new Date().toISOString(), plan: R.state.plan };
    download(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
      safeName(R.state.plan.name) + '.json');
    toast(t('计划已保存为 JSON'));
  }

  function importJson(file) {
    if (file && file.size > 10 * 1024 * 1024) { toast(t('文件超过 10MB，无法导入')); return; }
    const fr = new FileReader();
    fr.onload = function () {
      try {
        /* Ver1.26b: reject prototype-polluting keys before any object is
           built, and cap entity counts so a hostile file cannot freeze UI. */
        const data = JSON.parse(fr.result, function (k, v) {
          if (/^(?:__proto__|constructor|prototype)$/i.test(k)) return undefined;
          return v;
        });
        const plan = data.plan || data;
        if (!plan || !Array.isArray(plan.items)) throw new Error('bad file');
        if (plan.items.length > 5000 || (plan.cables || []).length > 20000 ||
            (plan.labels || []).length > 5000 || (plan.underlays || []).length > 200) {
          toast(t('计划规模超出上限，无法导入'));
          return;
        }
        R.pushHistory();
        R.state.plan = R.normalize(plan);
        R.sel.clear();
        R.save();
        RR.renderAll();
        fitView();
        toast(t('计划已载入'));
      } catch (e) {
        console.warn('[Archer] JSON import failed', e);
        toast(t('无法解析该 JSON 文件'));
      }
    };
    fr.readAsText(file);
  }

  /* ---------- view helpers ---------- */

  function fitView() {
    const stage = document.getElementById('stage').getBoundingClientRect();
    const b = R.bounds();
    const pad = 60;
    const z = Math.min((stage.width - pad * 2) / b.w, (stage.height - pad * 2) / b.h, 2.2);
    const zoom = Math.max(0.15, z);
    R.state.ui.zoom = zoom;
    R.state.ui.panX = stage.width / 2 - (b.x + b.w / 2) * zoom;
    R.state.ui.panY = stage.height / 2 - (b.y + b.h / 2) * zoom;
    RR.renderCanvas();
  }

  let toastTimer = null;
  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
  }

  global.RDExport = {
    exportPNG, exportPDF, exportPatchCsv, exportPackCsv, exportBomCsv, exportCableCsv,
    exportJson, importJson, fitView, toast, exportSvgString, buildPdf
  };
})(window);
