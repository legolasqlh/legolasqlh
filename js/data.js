/* RigDeck — domain data
   Independent implementation. Connection types, gear records and demo plans are
   authored for this project; no third-party assets, text or artwork are copied.
   Library taxonomy follows the A/V production workflow (sources -> processing ->
   distribution -> audio -> power), records are our own. */

(function (global) {
  'use strict';

  /* ------------------------------------------------------------------ *
   * Connection types
   * [label, short, colour, bidirectional]
   * Bidirectional types (USB / Ethernet / Fibre …) carry signal both ways:
   * they may start a cable from either side and show no direction arrow.
   * ------------------------------------------------------------------ */

  const TYPE_ROWS = [
    ['sdi', 'SDI', 'SDI', '#22c55e', false],
    ['hdmi', 'HDMI', 'HDMI', '#4c8dff', false],
    ['dp', 'DisplayPort', 'DP', '#a78bfa', false],
    ['dvi', 'DVI', 'DVI', '#818cf8', false],
    ['vga', 'VGA', 'VGA', '#64748b', false],
    ['composite', 'Composite', 'CVBS', '#facc15', false],
    ['usb', 'USB', 'USB', '#ec4899', true],
    ['usbc', 'USB-C', 'USB-C', '#f472b6', true],
    ['tb', 'Thunderbolt', 'TB', '#c084fc', true],
    ['eth', 'Ethernet', 'Eth', '#8b5cf6', true],
    ['fibre', 'Fibre', 'LC', '#06b6d4', true],
    ['ndi', 'NDI', 'NDI', '#2dd4bf', true],
    ['dante', 'Dante', 'Dante', '#0d9488', true],
    ['xlr', 'XLR', 'XLR', '#f59e0b', false],
    ['trs', 'TRS / Jack', 'TRS', '#fbbf24', false],
    ['xlrjack', 'XLR / Jack', 'X/J', '#fb7185', false],
    ['rca', 'RCA / Phono', 'RCA', '#fcd34d', false],
    ['speakon', 'Speakon', 'SPK', '#f97316', false],
    ['bnc', 'BNC / Ref', 'BNC', '#94a3b8', false],
    ['aes', 'AES/EBU', 'AES', '#d97706', false],
    ['adat', 'ADAT', 'ADAT', '#fb923c', false],
    ['madi', 'MADI', 'MADI', '#e879f9', false],
    ['dmx', 'DMX', 'DMX', '#10b981', false],
    ['midi', 'MIDI', 'MIDI', '#d946ef', false],
    ['gpio', 'GPIO / Tally', 'GPIO', '#a3e635', false],
    ['toslink', 'TOSLINK', 'TOS', '#38bdf8', false],
    ['wireless', 'Wireless', 'RF', '#eab308', false],
    ['firewire', 'FireWire', 'FW', '#b91c1c', true],
    ['lightning', 'Lightning', 'LT', '#9333ea', true],
    ['smpte', 'SMPTE', 'SMPTE', '#0e7490', false],
    ['custom1', 'Custom 1', 'C1', '#7c8798', false],
    ['custom2', 'Custom 2', 'C2', '#5b8def', false],
    ['custom3', 'Custom 3', 'C3', '#22b8cf', false],
    ['custom4', 'Custom 4', 'C4', '#20c997', false],
    ['custom5', 'Custom 5', 'C5', '#9775fa', false],
    ['unknown', 'Unknown', '?', '#6b7280', false],
    ['ac', 'Mains AC', 'AC', '#ef4444', false],
    ['dc', 'DC Power', 'DC', '#f87171', false]
  ];

  const SIGNALS = {};
  const SIGNAL_KEYS = [];
  TYPE_ROWS.forEach(function (r) {
    SIGNALS[r[0]] = { label: r[1], short: r[2], color: r[3], bidirectional: r[4] };
    SIGNAL_KEYS.push(r[0]);
  });

  function typeInfo(k) { return SIGNALS[k] || SIGNALS.sdi; }

  /* Signal compatibility: a combined XLR/Jack connector accepts either a
     plain XLR or a plain 1/4" jack lead, and vice-versa. Everything else
     only connects to its own type. */
  const COMPAT = {
    xlrjack: ['xlr', 'trs'],
    xlr: ['xlrjack'],
    trs: ['xlrjack']
  };
  function compatible(a, b) {
    if (a === b) return true;
    const list = COMPAT[a];
    return !!(list && list.indexOf(b) >= 0);
  }

  /* ------------------------------------------------------------------ *
   * Canvas palette — shared by on-screen rendering and SVG export so the
   * exported image always matches the active theme.
   * ------------------------------------------------------------------ */
  const PALETTES = {
    dark: {
      bg: '#0b0f14', nodeFill: '#16202b', nodeStroke: '#2b3b4d',
      nodeTitle: '#e6edf3', nodeSub: '#5e7183', portLabel: '#8fa1b3',
      portRing: '#0b0f14', labelBg: '#0b0f14', badge: '#41556a',
      faint: '#8fa1b3', grid: '#1e2a36', shadow: 'rgba(0,0,0,0.55)', accent: '#35d0ba'
    },
    light: {
      bg: '#eef2f7', nodeFill: '#ffffff', nodeStroke: '#cbd6e2',
      nodeTitle: '#16202b', nodeSub: '#64748b', portLabel: '#46586c',
      portRing: '#ffffff', labelBg: '#ffffff', badge: '#94a3b8',
      faint: '#64748b', grid: '#cdd8e4', shadow: 'rgba(30,45,63,0.28)', accent: '#0f9c8c'
    }
  };
  let CURRENT_THEME = 'dark';
  function palette() { return PALETTES[CURRENT_THEME] || PALETTES.dark; }
  function getTheme() { return CURRENT_THEME; }
  function setTheme(name) { CURRENT_THEME = PALETTES[name] ? name : 'dark'; }

  /* ------------------------------------------------------------------ *
   * Gear library — community catalogue imported from 器材接口总表.xlsx
   * (js/library-data.js, generated). Entry format:
   *     [name, maker, inSpec, outSpec, hits]
   * Port names keep the source wording; signal types were derived by
   * keyword mapping at import time. Weight / RU are unknown for community
   * entries and default to 0. Watts is filled from js/power-data.js ONLY
   * when a manufacturer specification could be verified online; every
   * other entry stays `null` (kind 'unknown') and is editable in the
   * inspector. `hits` is how often the item appeared in the source
   * community plans (popularity).
   * ------------------------------------------------------------------ */

  const EQ = global.RDEQ || [];

  const CATEGORY_COLOR = {
    camera: '#4c8dff', lens: '#6366f1', switcher: '#22c55e',
    'video router': '#0ea5e9', converter: '#06b6d4', distributor: '#0891b2',
    monitor: '#a78bfa', recorder: '#8b5cf6', streaming: '#2dd4bf',
    projector: '#c084fc', 'signal generator': '#a3e635',
    audio: '#f59e0b', mic: '#d97706', wireless: '#fbbf24', comms: '#14b8a6',
    network: '#8b5cf6', 'patch panel': '#38bdf8', computer: '#f472b6',
    laptop: '#e879f9', pcie: '#f472b6', controller: '#fb7185',
    lighting: '#eab308', power: '#ef4444', venue: '#94a3b8', other: '#94a3b8'
  };

  /* zh display labels; English rendering goes through RDLang.t(). */
  const CAT_LABEL = {
    camera: '摄像机', lens: '镜头', switcher: '切换台',
    'video router': '视频矩阵', converter: '信号转换', distributor: '分配器',
    monitor: '监视器', recorder: '录像机', streaming: '流媒体',
    projector: '投影', 'signal generator': '信号发生器',
    audio: '音频', mic: '麦克风', wireless: '无线设备', comms: '通话',
    network: '网络', 'patch panel': '跳线盘', computer: '电脑',
    laptop: '笔记本', pcie: 'PCIe 卡', controller: '控制器',
    lighting: '灯光', power: '电源', venue: '场馆设施', other: '其他'
  };

  const CATEGORY_ORDER = [
    'camera', 'lens', 'switcher', 'video router', 'converter', 'distributor',
    'monitor', 'recorder', 'streaming', 'projector', 'signal generator',
    'audio', 'mic', 'wireless', 'comms', 'network', 'patch panel',
    'computer', 'laptop', 'pcie', 'controller', 'lighting', 'power', 'venue', 'other'
  ].filter(function (k) {
    return EQ.some(function (g) { return g.g === k; });
  });

  function parsePorts(spec) {
    const out = [];
    if (!spec) return out;
    let dir = 'out';
    spec.split(';').forEach(function (chunk) {
      chunk = chunk.trim();
      if (!chunk) return;
      const m = chunk.match(/^([oi]):(.*)$/);
      if (m) { dir = m[1] === 'o' ? 'out' : 'in'; chunk = m[2].trim(); }
      const bits = chunk.split('|');
      const name = (bits[0] || '').trim();
      const type = (bits[1] || 'sdi').trim();
      if (!name) return;
      out.push({ n: name, s: SIGNALS[type] ? type : 'sdi', d: dir });
    });
    return out;
  }

  const LIBRARY = CATEGORY_ORDER.map(function (cat) {
    const src = EQ.filter(function (g) { return g.g === cat; })[0];
    if (!src) return null;
    const color = CATEGORY_COLOR[cat] || '#8fa1b3';
    return {
      group: cat,
      label: CAT_LABEL[cat] || cat,
      color: color,
      items: src.items.map(function (r, idx) {
        /* V1.72 / V1.77: published manufacturer spec, a clearly-labelled
           reference estimate (V1.77 also handles a category-level fallback),
           or null + 'unknown' for passive accessories. Every value stays
           editable in the inspector / equipment list. */
        const pw = global.RDPower ? global.RDPower.lookup(r[0], r[1], cat) : null;
        return {
          gid: cat + '/' + idx,
          name: r[0],
          maker: r[1],
          weight: 0, ru: 0,
          watts: pw ? pw.watts : null,
          powerSource: pw
            ? { kind: pw.kind, url: pw.url, note: pw.note, model: pw.model }
            : { kind: 'unknown', url: '', note: '' },
          hits: r[4] || 1,
          color: color,
          cat: cat,
          category: CAT_LABEL[cat] || cat,
          ports: parsePorts(r[2]).concat(parsePorts(r[3]))
        };
      })
    };
  }).filter(Boolean);

  const GEAR_INDEX = {};   /* first (most popular) entry wins on duplicate names */
  const GEAR_BY_ID = {};
  LIBRARY.forEach(function (g) {
    g.items.forEach(function (it) {
      if (!GEAR_INDEX[it.name]) GEAR_INDEX[it.name] = it;
      GEAR_BY_ID[it.gid] = it;
    });
  });

  /* Coverage report for the power-data audit: how many of the 10401
     community entries have a published manufacturer spec, how many carry a
     reference estimate, and how many stay unknown (passive accessories). */
  function powerStats() {
    let total = 0, verified = 0, estimated = 0, unknown = 0, sheet = 0;
    const byModel = {};
    LIBRARY.forEach(function (g) {
      g.items.forEach(function (it) {
        total++;
        const ps = it.powerSource;
        const kind = ps && ps.kind;
        if (kind === 'datasheet') {
          verified++;
          const k = ps.model || '?';
          byModel[k] = (byModel[k] || 0) + 1;
        } else if (kind === 'equipment_sheet') {
          sheet++;
          const k = ps.model || '?';
          byModel[k] = (byModel[k] || 0) + 1;
        } else if (kind === 'category_estimate') estimated++;
        else unknown++;
      });
    });
    return { total: total, verified: verified, sheet: sheet, estimated: estimated, unknown: unknown, byModel: byModel };
  }

  function findGear(name) { return GEAR_INDEX[name] || null; }
  function findGearById(gid) { return GEAR_BY_ID[gid] || null; }

  function allGear() {
    const out = [];
    LIBRARY.forEach(function (g) { g.items.forEach(function (it) { out.push(it); }); });
    return out;
  }

  /* ------------------------------------------------------------------ *
   * Wiring suggestions — when a cable is dropped on empty canvas we offer
   * the gear a real engineer would reach for next. `dir` is the port
   * direction the *new* device has to offer (an output port needs a device
   * with an input, and vice-versa). `pins` are name patterns that float to
   * the top of the list, in order.
   * ------------------------------------------------------------------ */
  const AUDIO_SIGS = ['xlr', 'trs', 'xlrjack', 'rca', 'aes', 'speakon', 'adat', 'madi', 'dante', 'wireless'];

  const RECO_RULES = [
    /* V1.79: converters join the usual source/sink picks so a Teranex AV is
       reachable from the regular recommendation list as well as the pinned
       "smart match" section rendered by ui.js. */
    { sigs: ['sdi'], dir: 'out', cats: ['camera', 'converter'],
      pins: [/Teranex AV$/i, /FX3/i, /FX6/i, /URSA/i, /C400/i, /C300/i] },
    { sigs: ['sdi'], dir: 'in', cats: ['switcher', 'converter'],
      pins: [/Teranex AV$/i, /ATEM.*4K/i, /4 M\/E.*4K/i, /2 M\/E.*4K/i, /ATEM/i, /Blackmagic/i] },
    { sigs: ['hdmi'], dir: 'out', cats: ['computer', 'laptop'],
      pins: [/MacBook/i, /Mac Studio/i, /BMD/i] },
    { sigs: ['hdmi'], dir: 'in', cats: ['projector', 'monitor'],
      pins: [/Epson/i, /Barco/i, /Smartview/i] },
    { sigs: ['eth', 'fibre', 'ndi'], dir: 'in', cats: ['network'],
      pins: [/Netgear/i, /Cisco/i, /Switch/i] },
    { sigs: ['eth', 'fibre', 'ndi'], dir: 'out', cats: ['camera', 'computer'],
      pins: [/PTZ/i, /MacBook/i] },
    { sigs: ['usb', 'usbc', 'tb'], dir: 'in', cats: ['computer', 'laptop'],
      pins: [/MacBook/i, /Mac/i] },
    { sigs: ['ac', 'dc'], dir: 'in', cats: ['power'],
      pins: [/Powercube/i, /Distro/i] },
    { sigs: ['dmx'], dir: 'out', cats: ['lighting'],
      pins: [/Jolt/i, /Moving/i] }
  ];

  /* sig = the cable's signal, needDir = port direction the new gear must have */
  function recoPlan(sig, needDir) {
    for (let i = 0; i < RECO_RULES.length; i++) {
      const r = RECO_RULES[i];
      if (r.sigs.indexOf(sig) >= 0 && r.dir === needDir) {
        return { cats: r.cats, pins: r.pins, audio: false };
      }
    }
    if (AUDIO_SIGS.indexOf(sig) >= 0) {
      return needDir === 'out'
        ? { cats: ['mic', 'wireless', 'audio', 'converter'], pins: [/Teranex AV$/i, /Teranex 2D$/i, /D21/i, /SM58/i], audio: true }
        : { cats: ['audio', 'converter'], pins: [/Teranex AV$/i, /Teranex 2D$/i, /DM3/i, /QL5/i], audio: true };
    }
    return { cats: [], pins: [], audio: false };
  }

  /* ------------------------------------------------------------------ *
   * V1.79 — auto-associated models. Unlike `pins` (which only float items
   * already inside a suggested category), these are explicit model picks
   * always surfaced at the top of the "cable dropped on empty canvas"
   * picker. Teranex AV is the canonical SDI/XLR/JACK format converter: it
   * has SDI / XLR / RCA / HDMI / FIBRE inputs and SDI / HDMI / FIBRE
   * outputs. When the needed direction has no matching port we flag it as
   * place-only and let ui.js offer a connectable Teranex sibling instead.
   * ------------------------------------------------------------------ */
  const RECO_MODELS = [
    {
      gid: 'converter/836', label: 'Teranex AV',
      sigs: ['sdi', 'hdmi', 'xlr', 'trs', 'xlrjack', 'rca', 'fibre', 'eth'],
      dirs: ['in', 'out']
    }
  ];

  function recoModels(sig, needDir) {
    const out = [];
    for (let i = 0; i < RECO_MODELS.length; i++) {
      const m = RECO_MODELS[i];
      if (m.sigs.indexOf(sig) < 0 || m.dirs.indexOf(needDir) < 0) continue;
      const g = findGearById(m.gid);
      if (!g) continue;
      const ports = g.ports.filter(p => p.d === needDir && compatible(sig, p.s));
      out.push({
        gid: m.gid, name: m.label || g.name, maker: g.maker, cat: g.cat,
        gear: g, ports: ports, connectable: ports.length > 0
      });
    }
    return out;
  }

  /* ------------------------------------------------------------------ *
   * Plan seeds
   * Layout model: inputs on the left edge, outputs on the right edge, so
   * signal flows left -> right. Items are declared per column and stacked
   * top-down; [col, '~', gap] inserts vertical breathing room.
   * ------------------------------------------------------------------ */

  function uid() { return Math.random().toString(36).slice(2, 10); }

  const COL_X = 64;
  const COL_PITCH = 300;
  const TOP = 60;
  const ROW_GAP = 56;
  const HEAD_H = 38;
  const ROW_H = 18;
  /* Bumped whenever the demo plans are re-laid out, so a browser that cached an
     older copy of a demo plan re-seeds it instead of showing stale geometry. */
  const SEED_REV = 4;

  function labelWidth(name) {
    const s = String(name || '');
    return Math.max(30, Math.min(104, s.length * 4.9 + 10));
  }

  /* Mirrors the runtime geometry in store.js — used only to place seed items. */
  function estSize(tpl) {
    const ins = tpl.ports.filter(function (p) { return p.d === 'in'; });
    const outs = tpl.ports.filter(function (p) { return p.d === 'out'; });
    const rows = Math.max(ins.length, outs.length, 1);
    let widest = 0;
    for (let i = 0; i < rows; i++) {
      const a = ins[i] ? labelWidth(ins[i].n) : 0;
      const b = outs[i] ? labelWidth(outs[i].n) : 0;
      widest = Math.max(widest, a + b);
    }
    return {
      w: Math.max(196, Math.min(360, widest + 46)),
      h: HEAD_H + rows * ROW_H + 12
    };
  }

  function buildPlan(spec) {
    const items = [];
    const geo = {};
    const byLabel = {};
    const cursor = {};

    spec.items.forEach(function (row) {
      const col = Number(row[0]) || 0;
      if (row[1] === '~') {                       /* spacer */
        cursor[col] = (cursor[col] == null ? TOP : cursor[col]) + Number(row[2] || 0);
        return;
      }
      const tpl = findGear(row[1]);
      if (!tpl) { console.warn('missing gear', row[1]); return; }
      const size = estSize(tpl);
      const y = cursor[col] == null ? TOP : cursor[col];
      cursor[col] = y + size.h + ROW_GAP;

      const it = {
        id: uid(),
        name: tpl.name,
        maker: tpl.maker,
        category: tpl.category,
        cat: tpl.cat || '',
        color: tpl.color,
        weight: tpl.weight,
        ru: tpl.ru,
        watts: tpl.watts,
        x: COL_X + col * COL_PITCH,
        y: y,
        label: row[2] || '',
        jobId: '',
        notes: '',
        ports: tpl.ports.map(function (p) { return { id: uid(), name: p.n, signal: p.s, dir: p.d, note: '' }; })
      };
      items.push(it);
      geo[it.label || it.name] = { x: it.x, y: it.y, w: size.w, h: size.h };
      byLabel[it.label || it.name] = it;
    });

    const cables = [];
    const used = {};   /* itemId -> Set(portId), so fallback picks a free port */
    function freePort(item, name, dir, sig) {
      const take = (p) => {
        const set = used[item.id] || (used[item.id] = new Set());
        if (set.has(p.id)) return null;
        set.add(p.id);
        return p;
      };
      let p = item.ports.find(x => x.name === name && x.dir === dir) || item.ports.find(x => x.name === name);
      if (p) return take(p);
      /* name drifted between catalogue revisions → match by direction + signal */
      p = item.ports.find(x => x.dir === dir && compatible(x.signal, sig));
      return p ? take(p) : null;
    }
    (spec.wires || []).forEach(function (w) {
      const a = byLabel[w[0]], b = byLabel[w[2]];
      if (!a || !b) { console.warn('missing endpoint', w[0], w[2]); return; }
      const pa = freePort(a, w[1], 'out', w[4] || 'sdi');
      const pb = freePort(b, w[3], 'in', w[4] || 'sdi');
      if (!pa || !pb) { console.warn('missing port', w[0], w[1], w[2], w[3]); return; }
      cables.push({
        id: uid(),
        from: { itemId: a.id, portId: pa.id },
        to: { itemId: b.id, portId: pb.id },
        signal: pa.signal,
        length: w[5] || 5,
        label: '',
        lane: 0,
        notes: ''
      });
    });

    function zoneBox(labels, pad) {
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      labels.forEach(function (l) {
        const g = geo[l];
        if (!g) return;
        x1 = Math.min(x1, g.x); y1 = Math.min(y1, g.y);
        x2 = Math.max(x2, g.x + g.w); y2 = Math.max(y2, g.y + g.h);
      });
      if (!isFinite(x1)) return null;
      pad = pad == null ? 22 : pad;
      return {
        x: Math.round(x1 - pad), y: Math.round(y1 - pad),
        w: Math.round(x2 - x1 + pad * 2), h: Math.round(y2 - y1 + pad * 2)
      };
    }

    const zones = [];
    (spec.zones || []).forEach(function (z) {
      const box = zoneBox(z.items || [], z.pad);
      if (box) zones.push({ id: uid(), x: box.x, y: box.y, w: box.w, h: box.h, label: z.title, color: z.color || '#22c55e' });
    });

    /* free-text note goes under the diagram */
    const labels = [];
    if (spec.note) {
      let x1 = Infinity, y2 = -Infinity;
      Object.keys(geo).forEach(function (k) {
        x1 = Math.min(x1, geo[k].x);
        y2 = Math.max(y2, geo[k].y + geo[k].h);
      });
      labels.push({ id: uid(), x: isFinite(x1) ? x1 : 64, y: y2 + 54, text: spec.note, size: 13, color: '#8fa1b3' });
    }

    return {
      id: spec.id || uid(),
      name: spec.name,
      jobId: spec.jobId || '',
      client: spec.client || '',
      venue: spec.venue || '',
      status: spec.status || 'active',
      eventDate: spec.eventDate || '',
      rigDate: spec.rigDate || '',
      orientation: spec.orientation || 'lr',
      layoutRev: 2,
      seedRev: SEED_REV,
      notes: spec.notes || '',
      canvas: { w: 1600, h: 1000 },
      items: items,
      cables: cables,
      zones: zones,
      labels: labels,
      checks: {},
      createdAt: Date.now() - (spec.ageDays || 0) * 86400000,
      updatedAt: Date.now() - (spec.ageDays || 0) * 86400000
    };
  }

  /* 1 — two-camera livestream built from community-library gear */
  const P1 = buildPlan({
    id: 'seed-livestream',
    name: 'Main hall — 2-cam livestream',
    jobId: 'JOB-2418',
    client: 'Northwind Events',
    venue: 'Main hall, level 2',
    status: 'active',
    eventDate: '2026-11-18',
    rigDate: '2026-11-17',
    ageDays: 2,
    items: [
      [0, 'PTZ-NDI-X12', 'CAM 1 PTZ'],
      [0, 'Saber 4K+ 12Z', 'CAM 2'],
      [0, 'Dual ULXD G50', 'RF'],
      [1, '~', 300],
      [1, 'YAMAHA DM3S', 'AUDIO'],
      [2, '~', 300],
      [2, 'Mini Converter - Audio to SDI', 'A-EMBED'],
      [3, 'ATEM Television Studio HD8', 'VISION'],
      [4, '~', 120],
      [4, 'HyperDeck Studio HD Plus FIC', 'REC'],
      [4, 'Blackmagic Smartview 4K 17"', 'MULTIVIEW']
    ],
    wires: [
      ['CAM 1 PTZ', 'SDI 1', 'VISION', 'SDI 1', 'sdi', 30],
      ['CAM 2', 'SDI 1', 'VISION', 'SDI 2', 'sdi', 25],
      ['RF', 'XLR 1', 'AUDIO', 'XLR/JACK 1', 'xlr', 10],
      ['AUDIO', 'JACK 1', 'A-EMBED', 'JACK 1', 'trs', 8],
      ['A-EMBED', 'SDI 1', 'VISION', 'SDI 3', 'sdi', 5],
      ['VISION', 'SDI 1', 'REC', 'SDI 1', 'sdi', 3],
      ['VISION', 'SDI 2', 'MULTIVIEW', 'SDI 1', 'sdi', 5]
    ],
    zones: [
      { items: ['CAM 1 PTZ', 'CAM 2', 'RF'], title: 'STAGE', color: '#22c55e' },
      { items: ['VISION', 'REC', 'MULTIVIEW', 'AUDIO', 'A-EMBED'], title: 'CONTROL', color: '#4c8dff' }
    ],
    note: '2 × camera + RF mics · audio embeds into SDI · record program'
  });

  /* 2 — corporate keynote: playback laptop to projection + PA */
  const P2 = buildPlan({
    id: 'seed-keynote',
    name: 'Corporate keynote — projection',
    jobId: 'JOB-2422',
    client: 'Acme Ltd',
    venue: 'Auditorium B',
    status: 'upcoming',
    eventDate: '2026-12-02',
    rigDate: '2026-12-01',
    ageDays: 0,
    items: [
      [0, '3XS VENGEANCE 15.6" LAPTOP', 'PLAYBACK'],
      [1, '~', 200],
      [1, 'Epson EB-PQ2220B', 'PROJECTOR'],
      [1, 'Speaker M1 Active Mk2', 'PA'],
      [2, '~', 200],
      [2, '16 port netgear', 'NETWORK']
    ],
    wires: [
      ['PLAYBACK', 'HDMI 1', 'PROJECTOR', 'HDMI 1', 'hdmi', 20],
      ['PLAYBACK', 'MINIJACK 1', 'PA', 'JACK 1', 'trs', 10],
      ['PLAYBACK', 'ETHERNET 1', 'NETWORK', 'ETHERNET 1', 'eth', 5]
    ],
    zones: [{ items: ['PROJECTOR', 'PA'], title: 'STAGE', color: '#22c55e' }],
    note: 'Keynote playback · HDMI to projector · stereo mini-jack to PA'
  });

  /* 3 — festival lighting: DMX chain from power distro */
  const P3 = buildPlan({
    id: 'seed-lighting',
    name: 'Festival stage — lighting rig',
    jobId: 'JOB-2409',
    client: 'Riverfest',
    venue: 'Outdoor main stage',
    status: 'past',
    eventDate: '2026-09-12',
    rigDate: '2026-09-11',
    ageDays: 40,
    items: [
      [0, 'Powercube', 'POWER'],
      [1, '~', 200],
      [1, 'Jolt Panel FX', 'FIXTURE 1'],
      [1, 'Jolt Panel FX', 'FIXTURE 2'],
      [1, 'Jolt Panel FX', 'FIXTURE 3']
    ],
    wires: [
      ['POWER', 'DMX 1', 'FIXTURE 1', 'DMX 1', 'dmx', 30],
      ['FIXTURE 1', 'DMX 1', 'FIXTURE 2', 'DMX 1', 'dmx', 5],
      ['FIXTURE 2', 'DMX 1', 'FIXTURE 3', 'DMX 1', 'dmx', 5]
    ],
    zones: [{ items: ['FIXTURE 1', 'FIXTURE 2', 'FIXTURE 3'], title: 'TRUSS', color: '#eab308' }],
    note: 'DMX daisy-chain from distro · 3 × strobe panel'
  });

  /* 4 — studio podcast: RF mics into console and PA */
  const P4 = buildPlan({
    id: 'seed-podcast',
    name: 'Studio podcast rig',
    client: 'Internal',
    venue: 'Studio 1',
    status: 'archived',
    eventDate: '2026-08-30',
    ageDays: 70,
    items: [
      [0, 'Dual ULXD G50', 'RF'],
      [1, '~', 220],
      [1, 'DLive DM32', 'AUDIO'],
      [2, '~', 220],
      [2, 'Speaker M1 Active Mk2', 'PA']
    ],
    wires: [
      ['RF', 'XLR 1', 'AUDIO', 'XLR 1', 'xlr', 5],
      ['RF', 'XLR 2', 'AUDIO', 'XLR 2', 'xlr', 5],
      ['AUDIO', 'XLR 1', 'PA', 'XLR 1', 'xlr', 10]
    ],
    zones: [{ items: ['AUDIO', 'PA'], title: 'BOOTH', color: '#f59e0b' }],
    note: '2ch wireless handheld · console monitor out'
  });

  const SEED_PLANS = [P1, P2, P3, P4];

  const CABLE_LENGTHS = [1, 2, 3, 5, 10, 15, 20, 25, 30, 50, 100];

  global.RDData = {
    SIGNALS: SIGNALS,
    SIGNAL_KEYS: SIGNAL_KEYS,
    typeInfo: typeInfo,
    compatible: compatible,
    COMPAT: COMPAT,
    palette: palette,
    getTheme: getTheme,
    setTheme: setTheme,
    LIBRARY: LIBRARY,
    CATEGORY_ORDER: CATEGORY_ORDER,
    CAT_LABEL: CAT_LABEL,
    allGear: allGear,
    powerStats: powerStats,
    findGear: findGear,
    findGearById: findGearById,
    recoPlan: recoPlan,
    recoModels: recoModels,
    AUDIO_SIGS: AUDIO_SIGS,
    CABLE_LENGTHS: CABLE_LENGTHS,
    SEED_PLANS: SEED_PLANS,
    SEED_REV: SEED_REV,
    uid: uid
  };
})(window);
