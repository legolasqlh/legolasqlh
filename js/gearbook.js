/* Archer Digram — Excel gear book for the "＋ 设备" menu.
 *
 * Maps the portable local gear library (RDGearLib schema v2) to a flat,
 * human-editable spreadsheet, and produces a reference workbook that
 * documents every column.  Port counts are DERIVED and read-only on import;
 * the "输入接口 / 输出接口" model×quantity strings are the authoritative
 * input, because the app stores individual port objects.
 */
(function (global) {
  'use strict';

  const R = global.RD;
  const D = global.RDData;
  const t = global.RDLang ? global.RDLang.t : (s) => s;

  const HEADERS = [
    '品牌', '类型', '设备名称', '输入接口', '输入型号种类数', '输入接口总数',
    '输出接口', '输出型号种类数', '输出接口总数', '功耗(W)', '租赁价(¥/天)', '采购价(¥)', '备注'
  ];

  const FIELDS = [
    ['品牌', '品牌 / 厂商', 'Sony', '建议', '留空则记为「自定义」'],
    ['类型', '设备类别（用于清单分组）', '摄像机', '建议', '可写任意中文分类'],
    ['设备名称', '型号 / 名称', 'HDC-2500', '必填', '同名同品牌同类型会去重覆盖'],
    ['输入接口', '输入型号 × 数量，多个用分号隔开', 'SDI×4; HDMI×2', '建议', '导入时据此逐个生成端口，是最权威的接口列'],
    ['输入型号种类数', '输入侧不同型号的数量', '2', '自动', '由「输入接口」派生，导出时生成，导入时忽略'],
    ['输入接口总数', '输入侧端口总个数', '6', '自动', '由「输入接口」派生，导出时生成，导入时忽略'],
    ['输出接口', '输出型号 × 数量，多个用分号隔开', 'SDI×2', '建议', '导入时据此逐个生成端口'],
    ['输出型号种类数', '输出侧不同型号的数量', '1', '自动', '派生列，导入时忽略'],
    ['输出接口总数', '输出侧端口总个数', '2', '自动', '派生列，导入时忽略'],
    ['功耗(W)', '整机功耗（瓦）', '84', '可留空', '留空即标「未知」，可在检查器中随时补填'],
    ['租赁价(¥/天)', '预计租赁费用', '800', '可留空', '付费版清单导出中带出'],
    ['采购价(¥)', '采购费用', '128000', '可留空', '付费版清单导出中带出'],
    ['备注', '任意已知信息', '需配 12V 电源', '可留空', '会写入器材记录，可在检查器编辑']
  ];

  const ALIAS = {
    '品牌': ['品牌', 'maker', 'manufacturer', 'brand', '厂商', '厂家'],
    '类型': ['类型', 'category', 'cat', '分类', '类别', '设备类型'],
    '设备名称': ['设备名称', '名称', 'name', 'gear', 'model', '型号', '设备', 'devicename'],
    '输入接口': ['输入接口', '输入接口型号×数量', 'inputs', 'input', 'inports', '输入', '输入型号'],
    '输入型号种类数': ['输入型号种类数', 'intypes', '输入种类'],
    '输入接口总数': ['输入接口总数', 'inports_total', 'inporttotal', '输入总数'],
    '输出接口': ['输出接口', '输出接口型号×数量', 'outputs', 'output', 'outports', '输出', '输出型号'],
    '输出型号种类数': ['输出型号种类数', 'outtypes', '输出种类'],
    '输出接口总数': ['输出接口总数', 'outports_total', 'outporttotal', '输出总数'],
    '功耗(W)': ['功耗(w)', '功耗', 'watts', 'power', 'power_w', '功耗w', '功率'],
    '租赁价(¥/天)': ['租赁价(¥/天)', '租赁价', 'rental', 'rentalprice', 'rental_price_cny', '租赁费用'],
    '采购价(¥)': ['采购价(¥)', '采购价', 'purchase', 'purchaseprice', 'purchase_price_cny', '采购费用'],
    '备注': ['备注', 'notes', 'note', 'remark', '说明']
  };

  function norm(s) {
    return String(s == null ? '' : s).trim().toLowerCase()
      .replace(/[\s\u3000]/g, '')
      .replace(/[（）()]/g, '')
      .replace(/[¥￥]/g, '¥')
      .replace(/[×xX＊*]/g, 'x');
  }

  function signalMap() {
    const map = new Map();
    (D.SIGNAL_KEYS || []).forEach(function (k) {
      const s = D.SIGNALS[k] || {};
      const label = String(s.label || k);
      map.set(norm(k), k);
      map.set(norm(label), k);
      map.set(norm(s.short || ''), k);
    });
    return map;
  }

  function sigLabel(code) {
    const s = D.SIGNALS[code];
    return s ? String(s.label || code) : String(code || 'SDI');
  }

  function portSpec(rec, dir) {
    const by = new Map();
    (rec.ports || []).forEach(function (p) {
      if (p.d !== dir) return;
      const k = p.s || 'sdi';
      by.set(k, (by.get(k) || 0) + 1);
    });
    return [...by.entries()].map(([k, n]) => sigLabel(k) + '×' + n).join('; ');
  }

  function parsePortSpec(text, dir) {
    const map = signalMap();
    const out = [];
    String(text || '').split(/[;；,，\n|]+/).forEach(function (tok) {
      const raw = tok.trim();
      if (!raw) return;
      const m = /^(.*?)\s*(?:[×xX*]\s*)?(\d+)?\s*$/.exec(raw);
      let label = (m && m[1] ? m[1] : raw).trim().replace(/[×xX*\s]+$/, '');
      const n = Math.max(1, Math.min(64, Number(m && m[2]) || 1));
      const code = map.get(norm(label)) || map.get(norm(label).replace(/\d+$/, '')) || 'sdi';
      const shown = sigLabel(code);
      const side = dir === 'out' ? 'Out' : 'In';
      for (let i = 1; i <= n; i++) out.push({ n: shown + ' ' + side + ' ' + (out.length + 1), s: code, d: dir });
    });
    return out;
  }

  function rowOf(rec) {
    const st = global.RDGearLib ? global.RDGearLib.statsOf(rec) : {
      inTypes: 0, inPortTotal: 0, outTypes: 0, outPortTotal: 0
    };
    return [
      rec.maker || '', rec.category || '', rec.name || '',
      portSpec(rec, 'in'), st.inTypes, st.inPortTotal,
      portSpec(rec, 'out'), st.outTypes, st.outPortTotal,
      rec.watts == null ? '' : rec.watts,
      rec.rentalPrice == null ? '' : rec.rentalPrice,
      rec.purchasePrice == null ? '' : rec.purchasePrice,
      rec.notes || ''
    ];
  }

  function exportRows() {
    const all = global.RDGearLib ? global.RDGearLib.all() : [];
    return all.map(rowOf);
  }

  function headerIndex(row) {
    const idx = {};
    row.forEach(function (h, i) {
      const n = norm(h);
      if (!n) return;
      Object.keys(ALIAS).forEach(function (key) {
        if (idx[key] !== undefined) return;
        if (ALIAS[key].some(a => norm(a) === n)) idx[key] = i;
      });
    });
    return idx;
  }

  function cell(row, idx, key) {
    const i = idx[key];
    return i === undefined ? '' : String(row[i] == null ? '' : row[i]).trim();
  }

  function numOrNull(s) {
    if (s === '') return null;
    const n = Number(s);
    return isFinite(n) ? n : null;
  }

  function importRows(rows, mode) {
    if (!Array.isArray(rows) || !rows.length) throw new Error('工作表为空');
    let hi = -1, idx = null;
    for (let i = 0; i < Math.min(5, rows.length); i++) {
      const candidate = headerIndex(rows[i]);
      if (candidate['设备名称'] !== undefined || candidate['品牌'] !== undefined) { hi = i; idx = candidate; break; }
    }
    if (hi < 0) {
      /* no header: assume our own column order */
      hi = -1;
      idx = {};
      HEADERS.forEach((h, i) => { idx[h] = i; });
    }
    const recs = [];
    for (let r = hi + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      if (!row.some(v => String(v == null ? '' : v).trim())) continue;
      const name = cell(row, idx, '设备名称');
      if (!name || /^示例|^example/i.test(name)) continue;
      const inSpec = cell(row, idx, '输入接口');
      const outSpec = cell(row, idx, '输出接口');
      let ports = parsePortSpec(inSpec, 'in').concat(parsePortSpec(outSpec, 'out'));
      if (!ports.length) {
        /* spreadsheet only carried the derived count columns: rebuild generic ports */
        const ni = Number(cell(row, idx, '输入接口总数')) || 0;
        const no = Number(cell(row, idx, '输出接口总数')) || 0;
        for (let i = 1; i <= Math.min(64, ni); i++) ports.push({ n: 'In ' + i, s: 'sdi', d: 'in' });
        for (let i = 1; i <= Math.min(64, no); i++) ports.push({ n: 'Out ' + i, s: 'sdi', d: 'out' });
      }
      if (!ports.length) ports.push({ n: 'In 1', s: 'sdi', d: 'in' });
      recs.push({
        name: name,
        maker: cell(row, idx, '品牌'),
        category: cell(row, idx, '类型') || '我的器材',
        cat: 'other',
        ports: ports,
        watts: numOrNull(cell(row, idx, '功耗(W)')),
        rentalPrice: numOrNull(cell(row, idx, '租赁价(¥/天)')),
        purchasePrice: numOrNull(cell(row, idx, '采购价(¥)')),
        notes: cell(row, idx, '备注')
      });
    }
    if (!recs.length) throw new Error('没有读到有效设备行（表头需包含「设备名称」）');
    return global.RDGearLib.importText(JSON.stringify({ schemaVersion: 2, items: recs }), mode || 'merge');
  }

  /* ---------------- reference workbook (template + field guide + codes) --- */

  function signalRows() {
    const out = [['型号代码', '显示名称', '是否双向', '说明']];
    (D.SIGNAL_KEYS || []).forEach(function (k) {
      const s = D.SIGNALS[k] || {};
      out.push([k, String(s.label || k), s.bidirectional ? '双向' : '单向',
        '在「输入接口 / 输出接口」列写：' + String(s.label || k) + '×数量']);
    });
    return out;
  }

  function referenceSheets() {
    const template = [
      HEADERS.slice(),
      ['Sony', '摄像机', 'HDC-2500', 'SDI×2; XLR×1', 2, 3, 'SDI×4', 1, 4, 84, 800, 128000, '需 12V 电源'],
      ['Blackmagic', '切换台', 'ATEM Mini Pro', 'HDMI×4', 1, 4, 'HDMI×2', 1, 2, 30, 120, 2400, '含多画面输出']
    ];
    const guide = [['列名', '含义', '示例', '是否必填', '导入说明']].concat(
      FIELDS.map(f => [f[0], f[1], f[2], f[3], f[4]])
    );
    const codes = signalRows();
    const howto = [
      ['使用说明', ''],
      ['1', '在「设备表模板」中按行填写设备，另存为 .xlsx。'],
      ['2', '顶栏「＋ 设备 ▾」→「导入 Excel 设备表…」选择该文件。'],
      ['3', '导入后设备进入「我的器材」，可直接拖到画布；同名记录按较新者覆盖。'],
      ['4', '「输入接口 / 输出接口」写「型号×数量」，多个型号用分号隔开。'],
      ['5', '四个数量列为导出时自动派生，导入时会被忽略，可留空。'],
      ['6', '功耗留空=未知（仍可在检查器补填）；租赁价 / 采购价在付费版清单导出中带出。'],
      ['7', '「接口型号对照」列出全部可用型号代码与显示名称。']
    ];
    return [
      { name: '设备表模板', rows: template },
      { name: '字段说明', rows: guide },
      { name: '接口型号对照', rows: codes },
      { name: '使用说明', rows: howto }
    ];
  }

  function saveXlsx(sheets, filename) {
    const blob = global.RDXlsx.writeBlob(sheets);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function exportLibrary() {
    const rows = exportRows();
    saveXlsx([{ name: '我的器材', rows: [HEADERS.slice()].concat(rows) }], 'Archer-设备表.xlsx');
    return rows.length;
  }

  function downloadReference() {
    saveXlsx(referenceSheets(), 'Archer-设备表参考表.xlsx');
    return true;
  }

  async function readFile(file) {
    const buf = await file.arrayBuffer();
    const sheets = await global.RDXlsx.read(new Uint8Array(buf));
    if (!sheets.length) throw new Error('工作簿里没有工作表');
    /* prefer the sheet whose header looks like our gear table */
    let chosen = sheets[0];
    for (const s of sheets) {
      const idx = headerIndex(s.rows[0] || []);
      if (idx['设备名称'] !== undefined) { chosen = s; break; }
    }
    return chosen.rows;
  }

  global.RDGearBook = {
    HEADERS: HEADERS,
    FIELDS: FIELDS,
    rowOf: rowOf,
    exportRows: exportRows,
    importRows: importRows,
    referenceSheets: referenceSheets,
    signalRows: signalRows,
    saveXlsx: saveXlsx,
    exportLibrary: exportLibrary,
    downloadReference: downloadReference,
    readFile: readFile
  };
})(typeof window !== 'undefined' ? window : globalThis);
