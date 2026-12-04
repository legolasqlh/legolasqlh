/* RigDeck — state, geometry, persistence, derived data */

(function (global) {
  'use strict';

  const D = global.RDData;
  const T = D.typeInfo;

  const INDEX_KEY = 'rigdeck.plans.v2';
  const ACTIVE_KEY = 'rigdeck.active.v2';
  const GEAR_KEY = 'rigdeck.gear.v2';
  const planKey = (id) => 'rigdeck.plan.v2.' + id;

  const NODE_W = 196;   // left-to-right mode width
  const HEAD = 38;      // title band
  const ROW = 18;       // port row height (lr mode)
  const TB_H = 84;      // node height in top-to-bottom mode
  /* NOTE: single quotes on purpose — this string is spliced into SVG
     font-family="..." attributes (render.js). Double quotes here produce
     malformed XML once the canvas is serialized for PNG/PDF export,
     which broke every export whenever the canvas had any text on it. */
  const FONT = "Inter, 'Segoe UI', system-ui, sans-serif";

  const STATUSES = ['active', 'upcoming', 'past', 'archived'];

  /* Ver1.26b — import sanitisation. Every id is interpolated into SVG
     attributes, colours into fill/stroke and URLs into href; untrusted plan
     JSON must be reduced to a strict whitelist before it reaches render.js. */
  function uid() { return Math.random().toString(36).slice(2, 10); }
  function safeId(v) {
    const s = String(v == null ? '' : v);
    return /^[A-Za-z0-9_-]{1,64}$/.test(s) ? s : uid();
  }
  function safeColor(v, fb) {
    const s = String(v == null ? '' : v).trim();
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s : (fb || '#4c8dff');
  }
  function safeHref(v) {
    const s = String(v == null ? '' : v).trim();
    return /^https:\/\/[^\s"'<>]+$/i.test(s) ? s : '';
  }
  function cleanKey(k) { return !/^(?:__proto__|constructor|prototype)$/i.test(String(k)); }
  function cleanMap(m) {
    const out = {};
    if (!m || typeof m !== 'object' || Array.isArray(m)) return out;
    Object.keys(m).forEach(k => { if (cleanKey(k)) out[k] = m[k]; });
    return out;
  }

  const state = {
    plan: null,
    ui: {
      tool: 'select',
      cableSignal: 'sdi',
      zoom: 1,
      panX: 0,
      panY: 0,
      snap: true,            // grid snap while dragging items
      snapPorts: true,       // magnetic snap while drawing cables
      showCables: true,
      showLegend: true,
      layoutMode: 'full',    // Ver1.28n: 'full' = clean re-route all; 'preserve' = keep hand bends
      flowPreview: false,    // Ver1.22: preview mode — all cables show output→input flow
      mergeSameDir: false,   // Ver1.28a: visual-only merge of same-direction cables
      sel: new Set(),
      pendingCable: null,     // {itemId, portId} — first end of the cable being drawn
      snapCandidate: null,    // {itemId, portId} — port currently magnetised
      rejectPort: null,       // {itemId, portId} — nearest port that refused the cable
      hoverPort: null,        // {itemId, portId}
      hoverCable: null,
      cursor: { x: 0, y: 0 },
      pointer: { x: 0, y: 0 }
    },
    undo: [],
    redo: []
  };

  /* ---------------- geometry ---------------- */

  /* Inputs always sit on the left edge and outputs on the right edge; 'tb'
     (inputs on top) stays available as an alternate layout. */
  function orientation() { return state.plan && state.plan.orientation === 'tb' ? 'tb' : 'lr'; }

  /* Label width estimate (world units) — used to space ports so their names
     never overlap, instead of dropping them at even intervals. */
  function labelWidth(name) {
    const s = String(name || '');
    return Math.max(30, Math.min(104, s.length * 4.9 + 10));
  }

  /* Ver1.26b: metrics is called several times per port per frame. Cache the
     result per device; the key invalidates when ports or orientation change. */
  const metricsCache = new WeakMap();
  function metrics(item) {
    const key = orientation() + '|' + (item.ports || []).map(p =>
      (p.id || '') + ':' + (p.dir || '') + ':' + (p.name || '')).join('|');
    const hit = metricsCache.get(item);
    if (hit && hit.key === key) return hit.value;
    const value = computeMetrics(item);
    metricsCache.set(item, { key: key, value: value });
    return value;
  }

  function computeMetrics(item) {
    const ins = item.ports.filter(p => p.dir === 'in');
    const outs = item.ports.filter(p => p.dir === 'out');
    const insW = ins.reduce((n, p) => n + labelWidth(p.name), 0);
    const outsW = outs.reduce((n, p) => n + labelWidth(p.name), 0);
    if (orientation() === 'lr') {
      const rows = Math.max(ins.length, outs.length, 1);
      let widest = 0;
      for (let i = 0; i < rows; i++) {
        const a = ins[i] ? labelWidth(ins[i].name) : 0;
        const b = outs[i] ? labelWidth(outs[i].name) : 0;
        widest = Math.max(widest, a + b);
      }
      const w = Math.max(NODE_W, Math.min(360, widest + 46));
      return { w: w, h: HEAD + rows * ROW + 12, ins: ins, outs: outs };
    }
    const w = Math.max(140, Math.min(430, Math.max(insW, outsW) + 22));
    return { w: w, h: TB_H, ins: ins, outs: outs };
  }

  /* Port anchor + outward normal. Positions follow the label widths, so a
     port sits under its own name. */
  function portPos(item, port) {
    const m = metrics(item);
    const list = port.dir === 'in' ? m.ins : m.outs;
    const i = Math.max(0, list.findIndex(p => p.id === port.id));

    if (orientation() === 'lr') {
      return {
        x: port.dir === 'in' ? item.x : item.x + m.w,
        y: item.y + HEAD + i * ROW + ROW / 2,
        nx: port.dir === 'in' ? -1 : 1,
        ny: 0
      };
    }

    const total = list.reduce((n, p) => n + labelWidth(p.name), 0) || 1;
    const usable = m.w - 10;
    let acc = 5;
    let x = item.x + m.w / 2;
    for (let k = 0; k < list.length; k++) {
      const seg = labelWidth(list[k].name) / total * usable;
      if (k === i) { x = item.x + acc + seg / 2; break; }
      acc += seg;
    }
    return {
      x: Math.round(x),
      y: port.dir === 'in' ? item.y : item.y + m.h,
      nx: 0,
      ny: port.dir === 'in' ? -1 : 1
    };
  }

  function portOf(item, portId) {
    return (item && item.ports.find(p => p.id === portId)) || null;
  }

  function itemById(id) {
    return state.plan.items.find(i => i.id === id) || null;
  }

  function endpointsOf(cable) {
    if (!cable || !cable.from || !cable.to) return null;
    const a = itemById(cable.from.itemId);
    const b = itemById(cable.to.itemId);
    if (!a || !b) return null;
    const pa = portOf(a, cable.from.portId);
    const pb = portOf(b, cable.to.portId);
    if (!pa || !pb) return null;
    const ea = portPos(a, pa);
    const eb = portPos(b, pb);
    return { a: ea, b: eb, pa: pa, pb: pb, itemA: a, itemB: b };
  }

  function bounds() {
    const p = state.plan;
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    const push = (x, y, w, h) => {
      x1 = Math.min(x1, x); y1 = Math.min(y1, y);
      x2 = Math.max(x2, x + w); y2 = Math.max(y2, y + h);
    };
    p.items.forEach(i => { const m = metrics(i); push(i.x, i.y, m.w, m.h); });
    p.zones.forEach(z => push(z.x, z.y, z.w, z.h));
    p.labels.forEach(l => push(l.x, l.y, l.text.length * (l.size * .58), l.size * 1.4));
    /* background drawings belong to the exported / fitted view too */
    (p.underlays || []).forEach(u => push(u.x || 0, u.y || 0, u.width || 800, u.height || 600));
    if (!isFinite(x1)) return { x: 0, y: 0, w: p.canvas.w, h: p.canvas.h };
    return { x: x1, y: y1, w: Math.max(200, x2 - x1), h: Math.max(140, y2 - y1) };
  }

  function intersect(a, b) {
    return !(a.x2 <= b.x1 || a.x1 >= b.x2 || a.y2 <= b.y1 || a.y1 >= b.y2);
  }

  /* ---------------- selection ---------------- */

  const sel = {
    key: (type, id) => type + ':' + id,
    has(type, id) { return state.ui.sel.has(type + ':' + id); },
    set(type, id) { state.ui.sel = new Set([type + ':' + id]); },
    toggle(type, id) {
      const k = type + ':' + id;
      if (state.ui.sel.has(k)) state.ui.sel.delete(k); else state.ui.sel.add(k);
    },
    add(type, id) { state.ui.sel.add(type + ':' + id); },
    clear() { state.ui.sel = new Set(); },
    keys() { return [...state.ui.sel]; },
    parse() {
      return [...state.ui.sel].map(k => {
        const i = k.indexOf(':');
        return { type: k.slice(0, i), id: k.slice(i + 1) };
      });
    },
    ofType(type) { return this.parse().filter(s => s.type === type).map(s => s.id); },
    count() { return state.ui.sel.size; }
  };

  /* ---------------- history ---------------- */

  function snapshot() { return JSON.stringify(state.plan); }

  let saveTimer = null;
  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    /* Trailing debounce: pushHistory() followed by save() collapses into a
       single write instead of two full JSON.stringify passes. */
    saveTimer = setTimeout(function () { saveTimer = null; save(); }, 120);
  }

  function pushHistory() {
    state.undo.push(snapshot());
    if (state.undo.length > 60) state.undo.shift();
    state.redo.length = 0;
    scheduleSave();
  }

  function undo() {
    if (!state.undo.length) return false;
    state.redo.push(snapshot());
    state.plan = normalize(JSON.parse(state.undo.pop()));
    sel.clear();
    save();
    return true;
  }

  function redo() {
    if (!state.redo.length) return false;
    state.undo.push(snapshot());
    state.plan = normalize(JSON.parse(state.redo.pop()));
    sel.clear();
    save();
    return true;
  }

  /* ---------------- persistence ---------------- */

  /* Ver1.26b: storage writes must never fail silently. Return a boolean and
     surface the first failure to the UI so the user can export a backup
     instead of believing the plan was saved. */
  let saveWarned = false;
  function notifySaveFailure(what, err) {
    try { console.warn('[Archer] storage write failed (' + what + ')', err); } catch (e) { console.warn('[Archer] ignored error', e); }
    if (saveWarned) return;
    saveWarned = true;
    try {
      if (global.RDExport && global.RDExport.toast)
        global.RDExport.toast('保存失败：本地存储不可用或空间已满，请立即导出 JSON 备份');
    } catch (e) { console.warn('[Archer] ignored error', e); }
  }

  function save() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    if (!state.plan) return false;
    try {
      state.plan.updatedAt = Date.now();
      localStorage.setItem(planKey(state.plan.id), JSON.stringify(state.plan));
      localStorage.setItem(ACTIVE_KEY, state.plan.id);
      upsertIndex();
      saveWarned = false;
      return true;
    } catch (e) { notifySaveFailure('plan', e); return false; }
  }

  function indexEntry(plan) {
    return {
      id: plan.id,
      name: plan.name || 'Untitled plan',
      jobId: plan.jobId || '',
      client: plan.client || '',
      status: STATUSES.indexOf(plan.status) >= 0 ? plan.status : 'active',
      eventDate: plan.eventDate || '',
      rigDate: plan.rigDate || '',
      items: plan.items.length,
      cables: plan.cables.length,
      updatedAt: plan.updatedAt || Date.now(),
      createdAt: plan.createdAt || Date.now()
    };
  }

  function upsertIndex() {
    const list = listPlans();
    const rec = indexEntry(state.plan);
    const i = list.findIndex(p => p.id === rec.id);
    if (i >= 0) list[i] = rec; else list.push(rec);
    localStorage.setItem(INDEX_KEY, JSON.stringify(list));
  }

  function listPlans() {
    try { return JSON.parse(localStorage.getItem(INDEX_KEY) || '[]'); }
    catch (e) { return []; }
  }

  function writePlan(plan) {
    try { localStorage.setItem(planKey(plan.id), JSON.stringify(plan)); } catch (e) { console.warn('[Archer] ignored error', e); }
  }

  function ensureSeed() {
    if (listPlans().length) return false;
    const index = [];
    D.SEED_PLANS.forEach(p => {
      const plan = normalize(JSON.parse(JSON.stringify(p)));
      writePlan(plan);
      index.push(indexEntry(plan));
    });
    try {
      localStorage.setItem(INDEX_KEY, JSON.stringify(index));
      localStorage.setItem(ACTIVE_KEY, D.SEED_PLANS[0].id);
    } catch (e) { console.warn('[Archer] ignored error', e); }
    return true;
  }

  // A demo plan that was cached by an older build still carries top→bottom
  // coordinates. Re-seed it from the shipped definition so the left→right
  // geometry (and cable routing) matches the new default instead of collapsing
  // into a single vertical column. User-authored plans are never touched here.
  function reseedIfStale(raw, id) {
    const seed = (D.SEED_PLANS || []).find(p => p.id === id);
    if (!seed) return null;
    const parsed = JSON.parse(raw);
    const rev = D.SEED_REV || 2;
    if (parsed && parsed.seedRev === rev && parsed.layoutRev === 2) return null;
    return normalize(JSON.parse(JSON.stringify(seed)));
  }

  function load() {
    try {
      const active = localStorage.getItem(ACTIVE_KEY);
      if (active) {
        const raw = localStorage.getItem(planKey(active));
        if (raw) {
          const fresh = reseedIfStale(raw, active);
          state.plan = fresh || normalize(JSON.parse(raw));
          if (fresh) writePlan(fresh);
          return true;
        }
      }
      const list = listPlans();
      if (list.length) {
        const last = list[list.length - 1].id;
        const raw = localStorage.getItem(planKey(last));
        if (raw) {
          const fresh = reseedIfStale(raw, last);
          state.plan = fresh || normalize(JSON.parse(raw));
          if (fresh) writePlan(fresh);
          return true;
        }
      }
    } catch (e) { console.warn('[Archer] ignored error', e); }
    return false;
  }

  function openPlan(id) {
    try {
      const raw = localStorage.getItem(planKey(id));
      if (!raw) return false;
      state.plan = normalize(JSON.parse(raw));
      localStorage.setItem(ACTIVE_KEY, id);
      return true;
    } catch (e) { return false; }
  }

  function deletePlan(id) {
    try {
      localStorage.removeItem(planKey(id));
      localStorage.setItem(INDEX_KEY, JSON.stringify(listPlans().filter(p => p.id !== id)));
    } catch (e) { console.warn('[Archer] ignored error', e); }
  }

  function setStatus(id, status) {
    const list = listPlans();
    const rec = list.find(p => p.id === id);
    if (rec) { rec.status = status; rec.updatedAt = Date.now(); }
    try { localStorage.setItem(INDEX_KEY, JSON.stringify(list)); } catch (e) { console.warn('[Archer] ignored error', e); }
    if (state.plan && state.plan.id === id) { state.plan.status = status; save(); }
  }

  function normalize(plan) {
    plan = cleanMap(plan);
    plan.id = safeId(plan.id);
    plan.items = Array.isArray(plan.items) ? plan.items : [];
    plan.cables = Array.isArray(plan.cables) ? plan.cables : [];
    plan.zones = Array.isArray(plan.zones) ? plan.zones : [];
    plan.labels = Array.isArray(plan.labels) ? plan.labels : [];
    plan.checks = cleanMap(plan.checks);
    /* Ver1.28m: machine-readable routing spec is plain JSON produced by
       autoLayout. Keep it only if it is still a well-formed object; a stale
       or hand-edited value is dropped rather than crashing the renderer. */
    if (plan.routingSpec && typeof plan.routingSpec === 'object' &&
        Array.isArray(plan.routingSpec.cables)) {
      plan.routingSpec = cleanMap(plan.routingSpec);
    } else {
      delete plan.routingSpec;
    }
    /* Pro custom columns on the equipment list (e.g. 预计租赁费用 / 采购费用).
       customCols: ['预计租赁费用', ...]; customVals keyed by bom row key. */
    plan.customCols = Array.isArray(plan.customCols) ? plan.customCols.filter(c => typeof c === 'string' && c) : [];
    plan.customVals = cleanMap(plan.customVals);
    /* V1.72: every schedule (gear / cables / ports / patch / pack) may carry
       its own user-defined columns. Values ride along into the CSV exports. */
    plan.listCols = cleanMap(plan.listCols);
    plan.listVals = cleanMap(plan.listVals);
    Object.keys(plan.listVals).forEach(k => { plan.listVals[k] = cleanMap(plan.listVals[k]); });
    Object.keys(plan.customVals).forEach(k => { plan.customVals[k] = cleanMap(plan.customVals[k]); });
    /* Background drawings (plan only stores metadata + asset id; the bytes
       live on disk / in the asset cache, never in localStorage). */
    plan.underlays = Array.isArray(plan.underlays) ? plan.underlays : [];
    /* Ver1.0: image colour controls. Older plans lack these fields — default
       to 100% (neutral) so they render exactly as before. */
    plan.underlays.forEach(function (u) {
      u.id = safeId(u.id);
      if (u.brightness == null) u.brightness = 100;
      if (u.contrast == null) u.contrast = 100;
    });
    plan.zones.forEach(z => {
      z.id = safeId(z.id);
      /* Ver1.28a: zone title (label) + independent note shown on canvas. */
      if (z.label === undefined) z.label = 'ZONE';
      if (typeof z.notes !== 'string') z.notes = '';
    });
    plan.labels.forEach(l => { l.id = safeId(l.id); });
    plan.canvas = plan.canvas || { w: 1600, h: 1000 };
    // Layout revision 2 = "inputs on the left edge, outputs on the right edge".
    // Plans saved by older builds (no layoutRev) are migrated once so a returning
    // user immediately sees the left→right flow; after that the user's own
    // orientation toggle is respected and persisted.
    if (plan.layoutRev !== 2) {
      plan.orientation = 'lr';
      plan.layoutRev = 2;
    }
    plan.orientation = plan.orientation === 'tb' ? 'tb' : 'lr';
    plan.status = STATUSES.indexOf(plan.status) >= 0 ? plan.status : 'active';
    plan.createdAt = plan.createdAt || Date.now();
    plan.updatedAt = plan.updatedAt || Date.now();
    plan.items.forEach(it => {
      it.id = safeId(it.id);
      it.ports = Array.isArray(it.ports) ? it.ports : [];
      it.ports.forEach(p => {
        p.id = safeId(p.id);
        if (!p.dir) p.dir = 'in';
        if (!p.signal || !D.SIGNALS[p.signal]) p.signal = 'sdi';
        /* Ver1.28a: per-port note (shown above the cable at this port).
           Ver1.28f: the note is now auto-filled with the source→receiver
           chain and remains user-editable; hidePortNotes hides annotations. */
        if (typeof p.note !== 'string') p.note = '';
      });
      if (typeof it.hidePortNotes !== 'boolean') it.hidePortNotes = false;
      it.color = safeColor(it.color, '#4c8dff');
      it.homepage = safeHref(it.homepage);
      if (it.label === undefined) it.label = '';
      if (it.maker === undefined) it.maker = '';
      if (it.weight === undefined) it.weight = 0;
      /* V1.71: watts === null means "unknown, editable". Older plans stored
         0 for every community item (which was never a real measurement),
         so migrate those to unknown unless the user had typed a value. */
      if (!it.powerSource) {
        if (it.watts === undefined || it.watts === null || it.watts === 0 || it.watts === '') {
          it.watts = null;
          it.powerSource = { kind: 'unknown', url: '', note: '' };
        } else {
          it.powerSource = { kind: 'user', url: '', note: '用户手动填写' };
        }
      }
      if (it.rentalPrice === undefined) it.rentalPrice = null;
      if (it.purchasePrice === undefined) it.purchasePrice = null;
      if (it.homepage === undefined) it.homepage = '';
      if (it.notes === undefined) it.notes = '';
      /* V1.73: custom list columns (NOTES1, NOTES2, ...) live on the device
         itself, so the inspector, the preview and every CSV read one value. */
      it.listVals = cleanMap(it.listVals);
      if (it.powerSource && typeof it.powerSource === 'object') {
        it.powerSource.url = safeHref(it.powerSource.url);
      }
    });
    /* Migrate V1.72 customVals (keyed by category+name) onto the matching
       devices so older plans open with their NOTES values intact. */
    plan.items.forEach(it => {
      const key = (it.category || 'Uncategorised') + '\u0001' + it.name;
      const legacy = plan.customVals[key];
      if (!legacy) return;
      Object.keys(legacy).forEach(c => {
        if (cleanKey(c) && it.listVals[c] === undefined) it.listVals[c] = legacy[c];
      });
    });
    plan.cables.forEach(c => {
      c.id = safeId(c.id);
      if (c.from && typeof c.from === 'object') {
        c.from.itemId = safeId(c.from.itemId);
        c.from.portId = safeId(c.from.portId);
      }
      if (c.to && typeof c.to === 'object') {
        c.to.itemId = safeId(c.to.itemId);
        c.to.portId = safeId(c.to.portId);
      }
      if (c.lane === undefined) c.lane = 0;
      if (c.label === undefined) c.label = c.cableId || '';
      if (!D.SIGNALS[c.signal]) c.signal = 'sdi';
      /* manual routing polyline (world coords, between the two port stubs)
         or null for auto-routed. Older builds stored a single waypoint. */
      if (c.wp === undefined || c.wp === null) c.wp = null;
      else if (!Array.isArray(c.wp)) c.wp = [c.wp];
      if (Array.isArray(c.wp) && !c.wp.length) c.wp = null;
      /* Ver1.28d: persistent bundle id from "重组重合". */
      if (typeof c.groupId !== 'string') c.groupId = '';
      /* Ver1.28g: exact waypoints captured before the last regroup, so
         "取消重组" can restore the previous run instead of merely ungrouping. */
      const bk = c.regroupBackup;
      if (bk && typeof bk === 'object' && Object.prototype.hasOwnProperty.call(bk, 'wp')) {
        /* wp === null is meaningful: the cable was auto-routed before regroup. */
        if (bk.wp === null || bk.wp === undefined) {
          c.regroupBackup = { wp: null };
        } else if (Array.isArray(bk.wp)) {
          c.regroupBackup = {
            wp: bk.wp.filter(p => p && isFinite(p.x) && isFinite(p.y))
              .map(p => ({ x: p.x, y: p.y }))
          };
        } else {
          c.regroupBackup = null;
        }
      } else {
        c.regroupBackup = null;
      }
      /* Ver1.28n: a cable the user bent by hand is tagged manual so an
         auto-layout in "preserve" mode keeps it while re-routing the rest. */
      if (c.manual !== true) c.manual = false;
    });
    /* port uniqueness: legacy plans may double-book a port — keep the first
       cable that claims it and drop the rest */
    const booked = new Set();
    plan.cables = plan.cables.filter(c => {
      if (!c.from || !c.to) return false;
      const k1 = c.from.itemId + ':' + c.from.portId;
      const k2 = c.to.itemId + ':' + c.to.portId;
      if (booked.has(k1) || booked.has(k2)) return false;
      booked.add(k1); booked.add(k2);
      return true;
    });
    /* Ver1.28f: one-time migration — older plans stored a manual p.note and
       drew the source→receiver chain read-only. Generate the chain into the
       editable note once; later reloads keep whatever the user typed.
       Ver1.28k: second migration — replace the auto-generated full chain
       with the direction-specific short form (input = source, output =
       receiver), while leaving manual notes that do not look auto-generated. */
    if (plan.notesAutoRev !== 3) {
      if (plan.notesAutoRev === 2) {
        /* 1.28f–j notes already exist: rewrite only auto-generated chains. */
        plan.items.forEach(it => {
          (it.ports || []).forEach(p => {
            const oldChain = chainTextForPort(plan, it, p, true);
            const note = String(p.note || '');
            const looksAuto = note.indexOf('→') >= 0 &&
              /(来源|Source|來源)/i.test(note) && /(接收|Receiver)/i.test(note);
            if (oldChain && looksAuto) p.note = chainTextForPort(plan, it, p);
          });
        });
      } else {
        /* Pre-1.28f plan (including shipped seeds): generate notes for the
           first time, now directly in the direction-specific format. */
        syncPortNotes(plan);
      }
      plan.notesAutoRev = 3;
    }
    return plan;
  }

  /* ---- Ver1.28f/k: auto-generated, editable port notes ------------------
     Ver1.28f wrote "来源 <device/port> → 接收 <device/port>" on every port.
     Ver1.28k shows only the relevant end: an input port displays 来源,
     an output port displays 接收. The legacy full-chain form is still
     available via the `legacy` flag so old notes can be migrated safely.
     Notes stay stored in p.note and remain editable in the inspector. */
  function chainTextForPort(plan, it, p, legacy) {
    const t = global.RDLang ? global.RDLang.t : function (s) { return s; };
    const cs = (plan && plan.cables) || [];
    const clip = (s, n) => { const v = String(s || ''); return v.length > n ? v.slice(0, n - 1) + '…' : v; };
    const dev = d => clip(d.label || d.name || '', 9);
    const prt = pp => pp && pp.name ? '/' + clip(pp.name, 6) : '';
    const find = id => (plan && plan.items || []).find(x => x.id === id) || null;
    const port = (d, id) => (d && d.ports || []).find(x => x.id === id) || null;
    const links = [];
    for (let i = 0; i < cs.length && links.length < 2; i++) {
      const c = cs[i];
      if (!c.from || !c.to) continue;
      const touches = (c.from.itemId === it.id && c.from.portId === p.id) ||
        (c.to.itemId === it.id && c.to.portId === p.id);
      if (!touches) continue;
      const src = find(c.from.itemId), dst = find(c.to.itemId);
      if (!src || !dst) continue;
      const source = t('来源') + ' ' + dev(src) + prt(port(src, c.from.portId));
      const receiver = t('接收') + ' ' + dev(dst) + prt(port(dst, c.to.portId));
      if (legacy || !p.dir) links.push(source + ' → ' + receiver);
      else if (p.dir === 'in') links.push(source);
      else if (p.dir === 'out') links.push(receiver);
      else links.push(source + ' → ' + receiver);
    }
    return links.join(' / ');
  }

  /* Rewrite every port note from the current cable graph. Returns count. */
  function syncPortNotes(plan) {
    const pl = plan || state.plan;
    if (!pl) return 0;
    let n = 0;
    pl.items.forEach(it => {
      (it.ports || []).forEach(p => {
        const chain = chainTextForPort(pl, it, p);
        p.note = chain || '';
        if (chain) n++;
      });
    });
    return n;
  }

  function newPlan(meta) {
    meta = meta || {};
    return normalize({
      id: uid(),
      name: meta.name || 'Untitled plan',
      jobId: meta.jobId || '',
      client: meta.client || '',
      venue: meta.venue || '',
      status: meta.status || 'active',
      eventDate: meta.eventDate || '',
      rigDate: meta.rigDate || '',
      orientation: meta.orientation === 'tb' ? 'tb' : 'lr',
      layoutRev: 2,
      notes: '',
      canvas: { w: 1600, h: 1000 },
      items: [],
      cables: [],
      zones: [],
      labels: [],
      checks: {}
    });
  }

  function duplicatePlan(id) {
    try {
      const raw = localStorage.getItem(planKey(id));
      if (!raw) return null;
      const src = normalize(JSON.parse(raw));
      const copy = JSON.parse(JSON.stringify(src));
      copy.id = uid();
      copy.name = src.name + ' (copy)';
      copy.status = 'active';
      copy.createdAt = copy.updatedAt = Date.now();
      copy.checks = {};
      const itemMap = {}, portMap = {};
      copy.items.forEach(it => {
        const oldId = it.id;
        it.id = uid();
        itemMap[oldId] = it.id;
        it.ports.forEach(p => { const op = p.id; p.id = uid(); portMap[op] = p.id; });
      });
      copy.zones.forEach(z => { z.id = uid(); });
      copy.labels.forEach(l => { l.id = uid(); });
      /* Ver1.28d: remap bundle ids so the duplicated plan has its own groups. */
      const groupMap = {};
      copy.cables.forEach(c => {
        if (c.groupId && !groupMap[c.groupId]) groupMap[c.groupId] = uid();
      });
      copy.cables = copy.cables.map(c => ({
        id: uid(),
        from: { itemId: itemMap[c.from.itemId], portId: portMap[c.from.portId] },
        to: { itemId: itemMap[c.to.itemId], portId: portMap[c.to.portId] },
        signal: c.signal, length: c.length, label: c.label, lane: c.lane, notes: c.notes,
        groupId: c.groupId ? groupMap[c.groupId] : '',
        wp: c.wp && c.wp.length ? c.wp.map(p => ({ x: p.x, y: p.y })) : null,
        regroupBackup: c.regroupBackup
          ? { wp: Array.isArray(c.regroupBackup.wp)
              ? c.regroupBackup.wp.map(p => ({ x: p.x, y: p.y })) : null }
          : null
      })).filter(c => c.from.itemId && c.to.itemId && c.from.portId && c.to.portId);
      syncPortNotes(copy);
      writePlan(copy);
      const list = listPlans();
      list.push(indexEntry(copy));
      localStorage.setItem(INDEX_KEY, JSON.stringify(list));
      return copy;
    } catch (e) { return null; }
  }

  /* ---------------- user gear inventory ---------------- */

  function userGear() {
    try { return JSON.parse(localStorage.getItem(GEAR_KEY) || '[]'); }
    catch (e) { return []; }
  }

  function saveUserGear(list) {
    try { localStorage.setItem(GEAR_KEY, JSON.stringify(list)); } catch (e) { console.warn('[Archer] ignored error', e); }
  }

  function addUserGear(tpl) {
    const list = userGear();
    const rec = Object.assign({ id: uid(), mine: true }, tpl);
    list.push(rec);
    saveUserGear(list);
    return rec;
  }

  function updateUserGear(id, patch) {
    const list = userGear();
    const i = list.findIndex(g => g.id === id);
    if (i < 0) return false;
    list[i] = Object.assign({}, list[i], patch);
    saveUserGear(list);
    return true;
  }

  function deleteUserGear(id) {
    saveUserGear(userGear().filter(g => g.id !== id));
  }

  /* ---------------- derived: patch, pack, totals ---------------- */

  function labelOf(item) { return (item.label || item.name || '').trim() || item.name; }

  function patchRows() {
    const rows = [];
    for (const c of state.plan.cables) {
      const ep = endpointsOf(c);
      if (!ep) continue;
      rows.push({
        id: c.id,
        from: labelOf(ep.itemA),
        fromPort: ep.pa.name,
        to: labelOf(ep.itemB),
        toPort: ep.pb.name,
        signal: c.signal,
        length: c.length || 0,
        label: c.label || '',
        bidirectional: !!T(c.signal).bidirectional
      });
    }
    return rows;
  }

  /* Derived port counts for a gear record: distinct signal types + number of
     physical connectors on each side (the library's "型号种类 / 接口数量"). */
  function portCountsOf(it) {
    let ins = 0, outs = 0;
    const si = new Set(), so = new Set();
    (it.ports || []).forEach(p => {
      if (p.dir === 'out') { outs++; so.add(p.signal || 'unknown'); }
      else { ins++; si.add(p.signal || 'unknown'); }
    });
    return { inTypes: si.size, inPortTotal: ins, outTypes: so.size, outPortTotal: outs };
  }

  function packRows() {
    const gear = new Map();
    for (const it of state.plan.items) {
      const k = it.name;
      const cur = gear.get(k) || {
        name: it.name, maker: it.maker, qty: 0,
        weight: it.weight || 0, ru: it.ru || 0,
        wattsUnit: null, powerSource: { kind: 'unknown', url: '', note: '' },
        powerUnknown: 0, labels: [], notes: [],
        rentalPrice: it.rentalPrice == null ? null : it.rentalPrice,
        purchasePrice: it.purchasePrice == null ? null : it.purchasePrice,
        homepage: it.homepage || '',
        portInfo: portCountsOf(it)
      };
      cur.qty += 1;
      if (it.label) cur.labels.push(it.label);
      if (it.notes) cur.notes.push(it.notes);
      if (it.watts == null) cur.powerUnknown += 1;
      else if (cur.wattsUnit == null) {
        cur.wattsUnit = Number(it.watts) || 0;
        cur.powerSource = it.powerSource || { kind: 'user', url: '', note: '' };
      }
      gear.set(k, cur);
    }
    const cables = new Map();
    for (const c of state.plan.cables) {
      /* same signal AND same length => one line, quantity accumulates */
      const len = Number(c.length) || 0;
      const key = c.signal + '|' + len;
      const cur = cables.get(key) || { key: key, signal: c.signal, length: len, qty: 0, total: 0 };
      cur.qty += 1;
      cur.total = Math.round((cur.total + len) * 100) / 100;
      cables.set(key, cur);
    }
    const list = [...gear.values()].sort((a, b) => a.name.localeCompare(b.name));
    /* keep the historic g.watts semantics (per-unit draw) intact */
    list.forEach(g => {
      g.watts = g.wattsUnit == null ? 0 : g.wattsUnit;
      g.notes = [...new Set(g.notes || [])].join(' / ');
    });
    return {
      gear: list,
      cables: [...cables.values()].sort((a, b) => a.signal.localeCompare(b.signal) || a.length - b.length),
      weights: list.reduce((n, g) => n + (g.weight || 0) * g.qty, 0),
      ru: list.reduce((n, g) => n + (g.ru || 0) * g.qty, 0),
      watts: list.reduce((n, g) => n + (g.watts || 0) * g.qty, 0),
      powerUnknown: list.reduce((n, g) => n + (g.powerUnknown || 0), 0)
    };
  }

  /* ---------------- derived: bill of materials ---------------- */

  /* Equipment list grouped by category. One row per distinct gear name so a
     plan with six SM7Bs lists one line with qty 6. */
  function bomRows() {
    const groupMap = new Map();
    for (const it of state.plan.items) {
      const cat = it.category || 'Uncategorised';
      if (!groupMap.has(cat)) groupMap.set(cat, new Map());
      const bucket = groupMap.get(cat);
      const cur = bucket.get(it.name) || {
        name: it.name, maker: it.maker || '', qty: 0,
        weight: it.weight || 0, ru: it.ru || 0,
        wattsUnit: null, powerSource: { kind: 'unknown', url: '', note: '' },
        powerUnknown: 0, labels: [], notes: [],
        rentalPrice: it.rentalPrice == null ? null : it.rentalPrice,
        purchasePrice: it.purchasePrice == null ? null : it.purchasePrice,
        homepage: it.homepage || '',
        portInfo: portCountsOf(it)
      };
      cur.qty += 1;
      if (it.label) cur.labels.push(it.label);
      if (it.notes) cur.notes.push(it.notes);
      if (it.watts == null) cur.powerUnknown += 1;
      else if (cur.wattsUnit == null) {
        cur.wattsUnit = Number(it.watts) || 0;
        cur.powerSource = it.powerSource || { kind: 'user', url: '', note: '' };
      }
      bucket.set(it.name, cur);
    }

    const orderList = D.CATEGORY_ORDER || [];
    const rank = (c) => { const i = orderList.indexOf(c); return i < 0 ? 99 : i; };
    const cats = [...groupMap.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));

    const groups = cats.map(cat => {
      const rows = [...groupMap.get(cat).values()]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(r => ({
          key: cat + '\u0001' + r.name,
          name: r.name, maker: r.maker, qty: r.qty,
          unitWeight: r.weight, weight: Math.round(r.weight * r.qty * 100) / 100,
          ru: r.ru * r.qty,
          wattsUnit: r.wattsUnit,
          watts: (r.wattsUnit == null ? 0 : r.wattsUnit) * r.qty,
          powerSource: r.powerSource, powerUnknown: r.powerUnknown,
          rentalPrice: r.rentalPrice, purchasePrice: r.purchasePrice,
          homepage: r.homepage, portInfo: r.portInfo,
          labels: r.labels, notes: [...new Set(r.notes)].join(' / ')
        }));
      return {
        category: cat,
        rows: rows,
        qty: rows.reduce((n, r) => n + r.qty, 0),
        weight: Math.round(rows.reduce((n, r) => n + r.weight, 0) * 100) / 100,
        ru: rows.reduce((n, r) => n + r.ru, 0),
        watts: rows.reduce((n, r) => n + r.watts, 0)
      };
    });

    /* How many devices have no published figure, and how many totals rely
       on a value the user typed in (shown next to the summed watts). */
    let powerUnknown = 0, powerEstimated = 0;
    state.plan.items.forEach(it => {
      if (it.watts == null) powerUnknown++;
      else {
        const k = it.powerSource && it.powerSource.kind;
        if (k === 'user' || k === 'category_estimate') powerEstimated++;
      }
    });

    return {
      groups: groups,
      qty: groups.reduce((n, g) => n + g.qty, 0),
      kinds: groups.reduce((n, g) => n + g.rows.length, 0),
      categories: groups.length,
      weight: Math.round(groups.reduce((n, g) => n + g.weight, 0) * 100) / 100,
      ru: groups.reduce((n, g) => n + g.ru, 0),
      watts: groups.reduce((n, g) => n + g.watts, 0),
      powerUnknown: powerUnknown,
      powerEstimated: powerEstimated
    };
  }

  function portUsage() {
    const used = new Set();
    state.plan.cables.forEach(c => {
      used.add(c.from.itemId + ':' + c.from.portId);
      used.add(c.to.itemId + ':' + c.to.portId);
    });
    return used;
  }

  function portStats() {
    const used = portUsage();
    return state.plan.items.map(it => {
      const ports = it.ports.map(p => ({
        name: p.name, signal: p.signal, dir: p.dir, connected: used.has(it.id + ':' + p.id)
      }));
      return {
        id: it.id,
        label: labelOf(it),
        name: it.name,
        category: it.category || '',
        ports: ports,
        total: ports.length,
        connected: ports.filter(p => p.connected).length,
        freeIn: ports.filter(p => p.dir === 'in' && !p.connected).length,
        freeOut: ports.filter(p => p.dir === 'out' && !p.connected).length
      };
    }).sort((a, b) => (a.category || '').localeCompare(b.category || '') || a.label.localeCompare(b.label));
  }

  /* Group identical cables by (signal, length): two 20 m SDI runs become a
     single "SDI · 20 m × 2" procurement line. Used by the pack list, the
     cable schedule CSV and the BOM preview so all three agree. */
  function cableGroups(patch) {
    const rows = patch || patchRows();
    const byKey = new Map();
    rows.forEach(r => {
      const len = Number(r.length) || 0;
      const key = r.signal + '|' + len;
      const cur = byKey.get(key) || {
        key: key, signal: r.signal, length: len, qty: 0, total: 0,
        bidirectional: !!r.bidirectional, labels: []
      };
      cur.qty += 1;
      cur.total = Math.round((cur.total + len) * 100) / 100;
      if (r.label) cur.labels.push(r.label);
      byKey.set(key, cur);
    });
    return [...byKey.values()].sort((a, b) =>
      a.signal.localeCompare(b.signal) || a.length - b.length);
  }

  /* Cable statistics: one row per connection type, plus the flat patch rows. */
  function cableStats() {
    const rows = patchRows();
    const groups = cableGroups(rows);
    const bySignal = new Map();
    rows.forEach(r => {
      const len = Number(r.length) || 0;
      const cur = bySignal.get(r.signal) || {
        signal: r.signal, qty: 0, total: 0, max: 0, min: Infinity,
        bidirectional: !!r.bidirectional
      };
      cur.qty += 1;
      cur.total += len;
      cur.max = Math.max(cur.max, len);
      cur.min = Math.min(cur.min, len);
      bySignal.set(r.signal, cur);
    });
    const list = [...bySignal.values()].map(c => ({
      signal: c.signal,
      qty: c.qty,
      total: c.total,
      avg: c.qty ? Math.round(c.total / c.qty * 10) / 10 : 0,
      max: c.max,
      min: isFinite(c.min) ? c.min : 0,
      bidirectional: c.bidirectional
    })).sort((a, b) => b.qty - a.qty || a.signal.localeCompare(b.signal));

    const total = rows.reduce((n, r) => n + (Number(r.length) || 0), 0);
    return { rows: rows, list: list, groups: groups, qty: rows.length, total: total, types: list.length };
  }

  function checkKey(kind, key) { return kind + ':' + key; }  function isChecked(kind, key) { return !!state.plan.checks[checkKey(kind, key)]; }

  function toggleCheck(kind, key) {
    const k = checkKey(kind, key);
    if (state.plan.checks[k]) delete state.plan.checks[k];
    else state.plan.checks[k] = true;
    save();
  }

  function packProgress() {
    const { gear, cables } = packRows();
    const total = gear.length + cables.length;
    const done = gear.filter(g => isChecked('gear', g.name)).length
      + cables.filter(c => isChecked('cable', c.key)).length;
    return { done: done, total: total, pct: total ? Math.round(done / total * 100) : 0 };
  }

  /* ---------------- mutations ---------------- */

  /* Build an item object from a template WITHOUT touching history/selection.
     Shared by addItemFromTemplate and the Ver1.2 "insert on cable" path so a
     single user action produces exactly one undo step. */
  function makeItemFromTemplate(tpl, x, y) {
    return {
      id: uid(),
      name: tpl.name,
      maker: tpl.maker || '',
      category: tpl.category || '',
      cat: tpl.cat || '',
      color: tpl.color || '#4c8dff',
      weight: tpl.weight || 0,
      ru: tpl.ru || 0,
      /* null = unknown (editable in the inspector); a verified spec carries
         its source URL, a user-typed value is marked 'user'. */
      watts: (tpl.watts === undefined || tpl.watts === null || tpl.watts === '') ? null : Number(tpl.watts),
      powerSource: tpl.powerSource
        ? Object.assign({}, tpl.powerSource)
        : ((tpl.watts === undefined || tpl.watts === null || tpl.watts === '')
            ? { kind: 'unknown', url: '', note: '' }
            : { kind: 'user', url: '', note: '用户手动填写' }),
      rentalPrice: tpl.rentalPrice == null ? null : Number(tpl.rentalPrice),
      purchasePrice: tpl.purchasePrice == null ? null : Number(tpl.purchasePrice),
      homepage: tpl.homepage || '',
      x: snap(x), y: snap(y),
      label: '',
      jobId: '',
      notes: tpl.notes || '',
      listVals: {},
      ports: (tpl.ports || []).map(p => ({ id: uid(), name: p.n || p.name, signal: p.s || p.signal || 'sdi', dir: p.d || p.dir || 'in', note: p.note || '' }))
    };
  }

  function addItemFromTemplate(tpl, x, y) {
    pushHistory();
    const item = makeItemFromTemplate(tpl, x, y);
    state.plan.items.push(item);
    sel.set('item', item.id);
    save();
    return item;
  }

  function removeSelection() {
    const items = new Set(sel.ofType('item'));
    const cables = new Set(sel.ofType('cable'));
    const zones = new Set(sel.ofType('zone'));
    const labels = new Set(sel.ofType('label'));
    const unders = new Set(sel.ofType('underlay'));
    if (!items.size && !cables.size && !zones.size && !labels.size && !unders.size) return false;
    pushHistory();
    state.plan.items = state.plan.items.filter(i => !items.has(i.id));
    state.plan.cables = state.plan.cables.filter(c =>
      !cables.has(c.id) && !items.has(c.from.itemId) && !items.has(c.to.itemId));
    syncPortNotes();
    state.plan.zones = state.plan.zones.filter(z => !zones.has(z.id));
    state.plan.labels = state.plan.labels.filter(l => !labels.has(l.id));
    state.plan.underlays = state.plan.underlays.filter(u => !unders.has(u.id));
    sel.clear();
    save();
    return true;
  }

  function deleteCable(id) {
    pushHistory();
    state.plan.cables = state.plan.cables.filter(c => c.id !== id);
    syncPortNotes();
    sel.clear();
    save();
  }

  /* Every cable touching the given port (a port hosts at most one cable). */
  function cablesAt(itemId, portId) {
    return state.plan.cables.filter(c =>
      (c.from.itemId === itemId && c.from.portId === portId) ||
      (c.to.itemId === itemId && c.to.portId === portId));
  }

  /* Validation for a would-be cable. Returns {ok, reason, replaces}.
     Port uniqueness: connecting into an occupied port is allowed and
     *replaces* the cable(s) currently on either port. */
  function checkConnect(from, to) {
    const t = global.RDLang ? global.RDLang.t : function (s) { return s; };
    if (!from || !to) return { ok: false, reason: t('缺少端口') };
    if (from.itemId === to.itemId && from.portId === to.portId) return { ok: false, reason: t('不能连到同一个端口') };
    const ia = itemById(from.itemId), ib = itemById(to.itemId);
    const pa = portOf(ia, from.portId), pb = portOf(ib, to.portId);
    if (!pa || !pb) return { ok: false, reason: t('端口不存在') };
    if (pa.dir === pb.dir) {
      return { ok: false, reason: t(pa.dir === 'in' ? '两个端口都是输入，需要一个输出' : '两个端口都是输出，需要一个输入') };
    }
    if (!D.compatible(pa.signal, pb.signal)) {
      return { ok: false, reason: t('{0} 不能直连 {1}', T(pa.signal).label, T(pb.signal).label) };
    }
    const dup = state.plan.cables.some(c =>
      (c.from.itemId === from.itemId && c.from.portId === from.portId &&
        c.to.itemId === to.itemId && c.to.portId === to.portId) ||
      (c.to.itemId === from.itemId && c.to.portId === from.portId &&
        c.from.itemId === to.itemId && c.from.portId === to.portId));
    if (dup) return { ok: false, reason: t('这两个端口已经连过了') };
    const busy = cablesAt(from.itemId, from.portId).concat(cablesAt(to.itemId, to.portId));
    if (busy.length) {
      const ids = [];
      busy.forEach(c => { if (ids.indexOf(c.id) < 0) ids.push(c.id); });
      return { ok: true, replaces: ids };
    }
    return { ok: true };
  }

  /* Default cable run length: camera SDI tails are typically longer
     (camera → switcher / control room) — 20 m; everything else 5 m. */
  function defaultCableLength(fromItem, signal) {
    if (fromItem && signal === 'sdi' &&
        (fromItem.cat === 'camera' || fromItem.category === 'Cameras')) return 20;
    return 5;
  }

  function connect(from, to) {
    const check = checkConnect(from, to);
    if (!check.ok) return check;
    pushHistory();
    /* port uniqueness: drop whatever the two ports were wired to before */
    let replaced = 0;
    if (check.replaces && check.replaces.length) {
      const ids = new Set(check.replaces);
      const before = state.plan.cables.length;
      state.plan.cables = state.plan.cables.filter(c => !ids.has(c.id));
      replaced = before - state.plan.cables.length;
    }
    const ia = itemById(from.itemId);
    const pa = portOf(ia, from.portId);
    /* Always store the output side as `from` so cables keep a direction. */
    const reversed = pa.dir === 'in';
    const outItem = reversed ? itemById(to.itemId) : ia;
    const cable = {
      id: uid(),
      from: reversed ? { itemId: to.itemId, portId: to.portId } : { itemId: from.itemId, portId: from.portId },
      to: reversed ? { itemId: from.itemId, portId: from.portId } : { itemId: to.itemId, portId: to.portId },
      signal: pa.signal,
      length: defaultCableLength(outItem, pa.signal),
      label: '',
      lane: 0,
      notes: ''
    };
    state.plan.cables.push(cable);
    syncPortNotes();
    sel.set('cable', cable.id);
    save();
    return { ok: true, cable: cable, replaced: replaced };
  }

  /* ================= Ver1.2: splice a device into a cable ================= */

  function pointSegDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  /* Nearest cable whose rendered polyline passes within maxDist of (x,y). */
  function nearestCable(x, y, maxDist) {
    let best = null, bestD = Infinity;
    for (const c of state.plan.cables) {
      let pts = (global.RDRender && global.RDRender.cablePts) ? global.RDRender.cablePts(c) : null;
      if (!pts || pts.length < 2) {
        const ep = endpointsOf(c);
        if (ep) pts = [{ x: ep.a.x, y: ep.a.y }, { x: ep.b.x, y: ep.b.y }];
      }
      if (!pts) continue;
      let d = Infinity;
      for (let i = 1; i < pts.length; i++)
        d = Math.min(d, pointSegDist(x, y, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y));
      if (d < bestD) { bestD = d; best = c; }
    }
    return best && bestD <= maxDist ? best : null;
  }

  /* Nudge a drop position clear of every existing item (min 4 grid points = 32px). */
  function nudgeClear(pos) {
    const GAP = 32;
    for (let k = 0; k < 48; k++) {
      let hit = false;
      for (const it of state.plan.items) {
        const im = metrics(it);
        if (!(pos.x + pos.w + GAP <= it.x || pos.x >= it.x + im.w + GAP ||
              pos.y + pos.h + GAP <= it.y || pos.y >= it.y + im.h + GAP)) { hit = true; break; }
      }
      if (!hit) return;
      pos.x = snap(pos.x + 24);
      pos.y = snap(pos.y + 24);
    }
  }

  /* Drop tpl centred on (x,y): if a cable runs under the cursor and the device
     has ports compatible with that signal, splice it in: A→B becomes A→X→B.
     Returns {ok:false} otherwise so the caller falls back to a plain drop. */
  function insertOnCable(tpl, x, y) {
    const cable = nearestCable(x, y, 64);
    if (!cable) return { ok: false, reason: 'no-cable' };
    const ep = endpointsOf(cable);
    if (!ep) return { ok: false, reason: 'no-endpoints' };
    const sig = cable.signal;
    const ports = Array.isArray(tpl.ports) ? tpl.ports : [];
    let inIdx = -1, outIdx = -1;
    for (let i = 0; i < ports.length; i++) {
      const ps = ports[i].s || ports[i].signal || 'sdi';
      const pd = ports[i].d || ports[i].dir || 'in';
      if (pd === 'in' && inIdx < 0 && D.compatible(sig, ps)) inIdx = i;
      if (pd === 'out' && outIdx < 0 && D.compatible(sig, ps)) outIdx = i;
    }
    if (inIdx < 0 || outIdx < 0) return { ok: false, reason: 'no-port' };

    pushHistory();
    const probe = makeItemFromTemplate(tpl, 0, 0);
    const m = metrics(probe);
    const pos = { x: x - m.w / 2, y: y - m.h / 2, w: m.w, h: m.h };
    nudgeClear(pos);
    const item = makeItemFromTemplate(tpl, pos.x, pos.y);

    /* remove the old run and insert the two replacement legs */
    state.plan.cables = state.plan.cables.filter(c => c.id !== cable.id);
    state.plan.items.push(item);
    const mk = (from, to) => ({
      id: uid(), from: from, to: to, signal: sig,
      length: defaultCableLength(itemById(from.itemId), sig),
      label: '', lane: cable.lane || 0, notes: ''
    });
    const c1 = mk({ itemId: cable.from.itemId, portId: cable.from.portId },
                  { itemId: item.id, portId: item.ports[inIdx].id });
    const c2 = mk({ itemId: item.id, portId: item.ports[outIdx].id },
                  { itemId: cable.to.itemId, portId: cable.to.portId });
    state.plan.cables.push(c1, c2);
    syncPortNotes();
    sel.set('item', item.id);
    save();
    return { ok: true, item: item, cables: [c1, c2], replaced: cable.id, signal: sig };
  }

  /* ---- Ver1.2: alignment & equal distribution of a multi-selection ---- */
  const ALIGN_GAP = 32;   /* ≥ 4 grid points (8px each) between boxes */
  const gridUp = v => Math.ceil(v / 8) * 8;

  /* Spread boxes along one axis so none overlap and each keeps ≥ALIGN_GAP.
     Used on the axis PERPENDICULAR to an align command (aligning x stacks
     everything at one x, so we separate along y, and vice versa). */
  function spreadAxis(items, axis) {
    const sorted = items.slice().sort((a, b) => a[axis] - b[axis]);
    let edge = -Infinity;
    sorted.forEach(it => {
      const m = metrics(it);
      const size = axis === 'x' ? m.w : m.h;
      const want = edge === -Infinity ? it[axis] : gridUp(edge + ALIGN_GAP);
      if (it[axis] < want) it[axis] = want;
      edge = it[axis] + size;
    });
  }

  function distribute(items, axis) {
    const sorted = items.slice().sort((a, b) => a[axis] - b[axis]);
    const sized = sorted.map(it => {
      const m = metrics(it);
      return { it: it, size: axis === 'x' ? m.w : m.h };
    });
    if (sized.length < 2) return;
    const total = sized.reduce((n, b) => n + b.size, 0);
    const first = sized[0], last = sized[sized.length - 1];
    const span = (last.it[axis] + last.size) - first.it[axis];
    /* Equal gaps are the whole point of "distribute" — keep them exact rather
       than rounding each stop onto the grid (which makes gaps uneven). */
    let gap = (span - total) / (sized.length - 1);
    if (gap < ALIGN_GAP) gap = ALIGN_GAP;
    let cursor = first.it[axis];
    sized.forEach((b, i) => {
      if (i) b.it[axis] = cursor;
      cursor = b.it[axis] + b.size + gap;
    });
  }

  /* modes: left|hcenter|right|top|vcenter|bottom|hdist|vdist */
  /* Ver1.28c: geometric regroup of the box-selected cables. EVERY cable in
     the selection is regrouped — grouped only by run direction (horizontal /
     vertical), with no span-proximity clustering and no silent skipping of
     far-apart wires. Same-direction runs snap onto one shared lane so they
     overlap into a single tidy line (gap 0) or an evenly spaced parallel
     bundle (gap > 0). Only the middle waypoints (wp) are rewritten — each end
     stays locked to its own port, the whole change is undoable, and the cable
     / pack lists still count every wire. */
  function regroupSelectedCables(gap) {
    gap = Math.max(0, Math.min(80, Number(gap) || 0));
    const ids = sel.ofType('cable');
    if (ids.length < 2) return { ok: false, reason: 'need-two' };
    const cables = ids.map(id => state.plan.cables.find(c => c.id === id))
      .filter(c => c && c.from && c.to);
    if (cables.length < 2) return { ok: false, reason: 'need-two' };

    const RT = global.RDRoute || {};
    const STUB = RT.STUB || 24;
  /* Ver1.28i: receiver side is held twenty grid points (160px) clear of the
     shared lane so the branch never lands right at the input port. */
  const STUB_IN = RT.STUB_IN || 160;
    /* Classify each cable by its run direction only. Span is deliberately
       ignored: the user's box selection is the sole source of truth for which
       wires should line up. */
    const items = cables.map(c => {
      const ep = endpointsOf(c);
      if (!ep) return null;
      const horizontal = ep.a.nx !== 0;
      const cross = horizontal ? (ep.a.y + ep.b.y) / 2 : (ep.a.x + ep.b.x) / 2;
      return { c: c, ep: ep, horizontal: horizontal, cross: cross };
    }).filter(Boolean);
    if (items.length < 2) return { ok: false, reason: 'no-endpoints' };

    /* Group strictly by direction — two buckets at most. Every selected
       cable lands in one of them, so none is ever left out. */
    const groups = [
      { horizontal: true, list: [] },
      { horizontal: false, list: [] }
    ];
    items.forEach(it => groups[it.horizontal ? 0 : 1].list.push(it));

    const median = arr => {
      const s = arr.slice().sort((a, b) => a - b), m = s.length >> 1;
      return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
    };

    pushHistory();
    let changed = 0, usedGroups = 0;
    groups.forEach(g => {
      if (g.list.length < 2) return;
      usedGroups++;
      /* Ver1.28e: the shared lane sits halfway between the two connected
         devices. Use each cable's own endpoint midpoint (port positions,
         no device-box padding) and take the median across the group, so a
         bundle between one pair of devices lands exactly in their middle. */
      const mids = g.list.map(it => g.horizontal
        ? (it.ep.a.y + it.ep.b.y) / 2
        : (it.ep.a.x + it.ep.b.x) / 2);
      const centre = median(mids);
      /* Ver1.28d: one regroup action = one persistent bundle. Every cable in
         this direction group gets the same groupId so dragging any member's
         anchor later translates the whole bundle. */
      const groupId = uid();
      /* keep bundle order stable by current cross-axis position */
      g.list.sort((a, b) => a.cross - b.cross);
      const n = g.list.length;
      g.list.forEach((it, k) => {
        const lane = gap > 0 ? centre + (k - (n - 1) / 2) * gap : centre;
        const a = it.ep.a, b = it.ep.b;
        /* Ver1.28g: snapshot the exact pre-regroup run for "取消重组". */
        const before = it.c.wp && it.c.wp.length
          ? it.c.wp.map(p => ({ x: p.x, y: p.y })) : null;
        if (g.horizontal) {
          const sa = a.x + a.nx * STUB, sb = b.x + b.nx * STUB_IN;
          it.c.wp = [{ x: sa, y: lane }, { x: sb, y: lane }];
        } else {
          const sa = a.y + a.ny * STUB, sb = b.y + b.ny * STUB_IN;
          it.c.wp = [{ x: lane, y: sa }, { x: lane, y: sb }];
        }
        it.c.groupId = groupId;
        it.c.manual = true;
        it.c.regroupBackup = { wp: before };
        enforcePortClearance(it.c);
        changed++;
      });
    });
    if (!changed) return { ok: false, reason: 'no-groups', groups: 0, count: 0 };
    save();
    return { ok: true, groups: usedGroups, count: changed, gap: gap };
  }

  /* Clamp one or two waypoints beside a port onto that port's normal stub.
     The second point matters after a terminal-leg drag: it creates a fold
     whose inner corner can otherwise slip behind the port and render as a
     short backward leg. */
  function clampPortSide(cable, port, minDist, indices, forward) {
    const list = cable.wp;
    let changed = false;
    indices.forEach(i => {
      const p = list[i];
      if (!p) return;
      if (port.nx !== 0) {
        const target = port.x + port.nx * minDist;
        if (forward && port.nx > 0 && p.x < target) { p.x = target; changed = true; }
        if (forward && port.nx < 0 && p.x > target) { p.x = target; changed = true; }
        if (!forward && port.nx < 0 && p.x > target) { p.x = target; changed = true; }
        if (!forward && port.nx > 0 && p.x < target) { p.x = target; changed = true; }
      } else {
        const target = port.y + port.ny * minDist;
        if (forward && port.ny > 0 && p.y < target) { p.y = target; changed = true; }
        if (forward && port.ny < 0 && p.y > target) { p.y = target; changed = true; }
        if (!forward && port.ny < 0 && p.y > target) { p.y = target; changed = true; }
        if (!forward && port.ny > 0 && p.y < target) { p.y = target; changed = true; }
      }
    });
    return changed;
  }

  /* Ver1.28i: keep the last stored waypoint(s) at least STUB_IN (20 grid
     points) clear of the receiving port along its outward normal. */
  function enforceReceiverClearance(cable) {
    const MIN = (global.RDRoute && global.RDRoute.STUB_IN) || 160;
    const ep = endpointsOf(cable);
    if (!ep || !cable.wp || !cable.wp.length) return false;
    const n = cable.wp.length;
    const ids = n >= 4 ? [n - 1, n - 2] : [n - 1];
    return clampPortSide(cable, ep.b, MIN, ids, false);
  }

  /* Ver1.28i: source-side twin — the first two bends may never fold back
     into the gear after a drag or a group translation. */
  function enforceSourceClearance(cable) {
    const MIN = (global.RDRoute && global.RDRoute.STUB) || 24;
    const ep = endpointsOf(cable);
    if (!ep || !cable.wp || !cable.wp.length) return false;
    const ids = cable.wp.length >= 3 ? [0, 1] : [0];
    return clampPortSide(cable, ep.a, MIN, ids, true);
  }

  /* Ver1.28i: one call for every place that rewrites waypoints. After the
     port clearances are clamped, strip backtracks / micro-jogs from the stored
     bends as well so the run keeps as few corners as possible. */
  function enforcePortClearance(cable) {
    if (!cable || !cable.wp || !cable.wp.length) return false;
    const a = enforceSourceClearance(cable);
    const b = enforceReceiverClearance(cable);
    const RT = global.RDRoute || {};
    if (RT.tidy && cable.wp.length > 2) {
      const clean = RT.tidy(cable.wp);
      if (clean && clean.length !== cable.wp.length) {
        cable.wp = clean;
        return true;
      }
    }
    return a || b;
  }

  /* Ver1.28g: undo a regroup from the inspector. Selecting any member is
     enough — the whole bundle is restored to the exact waypoints captured
     before the last regroup and the persistent group binding is removed. */
  function cancelRegroupForSelection() {
    const ids = sel.ofType('cable');
    if (!ids.length) return { ok: false, reason: 'need-grouped' };
    const selected = ids.map(id => state.plan.cables.find(c => c.id === id))
      .filter(c => c && (c.groupId || c.regroupBackup));
    if (!selected.length) return { ok: false, reason: 'need-grouped' };
    const gids = new Set();
    selected.forEach(c => { if (c.groupId) gids.add(c.groupId); });
    const affected = state.plan.cables.filter(c =>
      (c.groupId && gids.has(c.groupId)) ||
      (selected.indexOf(c) >= 0 && (c.groupId || c.regroupBackup)));
    if (!affected.length) return { ok: false, reason: 'need-grouped' };
    pushHistory();
    affected.forEach(c => {
      const wp = c.regroupBackup && c.regroupBackup.wp;
      c.wp = wp && wp.length ? wp.map(p => ({ x: p.x, y: p.y })) : null;
      if (c.wp) enforcePortClearance(c);
      c.groupId = '';
      c.regroupBackup = null;
    });
    save();
    return { ok: true, count: affected.length };
  }

  /* Ver1.28d: all cables sharing a groupId form a persistent bundle. */
  function cablesInGroup(groupId) {
    if (!groupId) return [];
    return state.plan.cables.filter(c => c.groupId === groupId);
  }

  function alignSelected(mode) {
    const ids = sel.ofType('item');
    if (ids.length < 2) return { ok: false, reason: 'need-two' };
    const items = ids.map(itemById).filter(Boolean);
    const boxes = items.map(it => { const m = metrics(it); return { it: it, w: m.w, h: m.h }; });
    const minX = Math.min.apply(null, boxes.map(b => b.it.x));
    const maxX = Math.max.apply(null, boxes.map(b => b.it.x + b.w));
    const minY = Math.min.apply(null, boxes.map(b => b.it.y));
    const maxY = Math.max.apply(null, boxes.map(b => b.it.y + b.h));
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;

    pushHistory();
    if (mode === 'hdist') { distribute(items, 'x'); }
    else if (mode === 'vdist') { distribute(items, 'y'); }
    else {
      boxes.forEach(b => {
        if (mode === 'left') b.it.x = minX;
        else if (mode === 'hcenter') b.it.x = cx - b.w / 2;
        else if (mode === 'right') b.it.x = maxX - b.w;
        else if (mode === 'top') b.it.y = minY;
        else if (mode === 'vcenter') b.it.y = cy - b.h / 2;
        else if (mode === 'bottom') b.it.y = maxY - b.h;
      });
      if (['left', 'hcenter', 'right'].indexOf(mode) >= 0) spreadAxis(items, 'y');
      else if (['top', 'vcenter', 'bottom'].indexOf(mode) >= 0) spreadAxis(items, 'x');
      else return { ok: false, reason: 'unknown-mode' };
    }
    save();
    return { ok: true, count: items.length, mode: mode };
  }

  function snap(v) {
    return state.ui.snap ? Math.round(v / 8) * 8 : Math.round(v);
  }

  /* ---------- Pro: custom columns on the equipment list ---------- */

  function customCols() { return state.plan.customCols || []; }

  function addCustomCol(name) {
    name = String(name || '').trim();
    if (!name) return { ok: false, reason: 'empty' };
    const cols = state.plan.customCols;
    if (cols.indexOf(name) >= 0) return { ok: false, reason: 'dup' };
    pushHistory();
    cols.push(name);
    save();
    return { ok: true, name: name };
  }

  function removeCustomCol(name) {
    const cols = state.plan.customCols;
    const i = cols.indexOf(name);
    if (i < 0) return;
    pushHistory();
    cols.splice(i, 1);
    Object.keys(state.plan.customVals).forEach(k => { delete state.plan.customVals[k][name]; });
    save();
  }

  function setCustomVal(rowKey, col, val) {
    if (state.plan.customCols.indexOf(col) < 0) return;
    const vals = state.plan.customVals;
    if (!vals[rowKey]) vals[rowKey] = {};
    vals[rowKey][col] = String(val == null ? '' : val);
    save();
  }

  function customVal(rowKey, col) {
    const v = state.plan.customVals[rowKey];
    return v && v[col] != null ? v[col] : '';
  }

  /* ---------------- V1.72: editable lists on every exported schedule ----- */

  const LIST_IDS = ['gear', 'cables', 'ports', 'patch', 'pack'];

  function listId(id) { return LIST_IDS.indexOf(id) >= 0 ? id : 'gear'; }

  /* 'gear' keeps the V1.6 customCols/customVals storage so old plans and the
     existing probes stay compatible; other lists get their own buckets. */
  function listCols(id) {
    id = listId(id);
    if (id === 'gear') return customCols();
    const m = state.plan.listCols;
    if (!Array.isArray(m[id])) m[id] = [];
    return m[id];
  }

  function listVals(id) {
    id = listId(id);
    if (id === 'gear') return state.plan.customVals;
    const m = state.plan.listVals;
    if (!m[id] || typeof m[id] !== 'object') m[id] = {};
    return m[id];
  }

  function addListCol(id, name) {
    id = listId(id);
    if (id === 'gear') return addCustomCol(name);
    name = String(name || '').trim();
    if (!name) return { ok: false, reason: 'empty' };
    const cols = listCols(id);
    if (cols.indexOf(name) >= 0) return { ok: false, reason: 'dup' };
    pushHistory();
    cols.push(name);
    save();
    return { ok: true, name: name };
  }

  function removeListCol(id, name) {
    id = listId(id);
    if (id === 'gear') { removeCustomCol(name); return; }
    const cols = listCols(id), i = cols.indexOf(name);
    if (i < 0) return;
    pushHistory();
    cols.splice(i, 1);
    const vals = listVals(id);
    Object.keys(vals).forEach(k => { delete vals[k][name]; });
    save();
  }

  /* Row key for the equipment list is "category \u0001 name". */
  function matchingItems(rowKey) {
    const bits = String(rowKey).split('\u0001');
    if (bits.length < 2) return [];
    return state.plan.items.filter(it =>
      (it.category || 'Uncategorised') === bits[0] && it.name === bits[1]);
  }

  function setListVal(id, rowKey, col, val) {
    id = listId(id);
    if (id === 'gear') {
      if (state.plan.customCols.indexOf(col) < 0) return;
      const vals = state.plan.customVals;
      if (!vals[rowKey]) vals[rowKey] = {};
      vals[rowKey][col] = String(val == null ? '' : val);
      /* V1.73: mirror onto every matching device so the inspector shows
         exactly what the preview (and the CSV) shows. */
      matchingItems(rowKey).forEach(it => {
        it.listVals = it.listVals || {};
        it.listVals[col] = String(val == null ? '' : val);
      });
      pushHistory();
      save();
      return;
    }
    if (listCols(id).indexOf(col) < 0) return;
    const vals = listVals(id);
    if (!vals[rowKey]) vals[rowKey] = {};
    vals[rowKey][col] = String(val == null ? '' : val);
    save();
  }

  function listVal(id, rowKey, col) {
    id = listId(id);
    if (id === 'gear') {
      const items = matchingItems(rowKey);
      for (let i = 0; i < items.length; i++) {
        const lv = items[i].listVals;
        if (lv && lv[col] != null) return lv[col];
      }
      return customVal(rowKey, col);
    }
    const v = listVals(id)[rowKey];
    return v && v[col] != null ? v[col] : '';
  }

  /* Inspector -> list/CSV: one device's custom column value is written to
     both the device and the grouped BOM row. */
  function setItemCol(itemId, col, val) {
    const it = itemById(itemId);
    if (!it || state.plan.customCols.indexOf(col) < 0) return 0;
    it.listVals = it.listVals || {};
    it.listVals[col] = String(val == null ? '' : val);
    const rowKey = (it.category || 'Uncategorised') + '\u0001' + it.name;
    const vals = state.plan.customVals;
    if (!vals[rowKey]) vals[rowKey] = {};
    vals[rowKey][col] = String(val == null ? '' : val);
    pushHistory();
    save();
    return 1;
  }

  /* Rename a user column everywhere it is stored: header list, grouped
     values, and every device instance. */
  function renameListCol(id, oldName, newName) {
    id = listId(id);
    newName = String(newName || '').trim();
    if (!newName) return { ok: false, reason: 'empty' };
    const cols = listCols(id);
    const i = cols.indexOf(oldName);
    if (i < 0) return { ok: false, reason: 'missing' };
    if (newName === oldName) return { ok: true, name: newName };
    if (cols.indexOf(newName) >= 0) return { ok: false, reason: 'dup' };
    cols[i] = newName;
    function move(map) {
      Object.keys(map).forEach(k => {
        const row = map[k];
        if (row && Object.prototype.hasOwnProperty.call(row, oldName)) {
          row[newName] = row[oldName];
          delete row[oldName];
        }
      });
    }
    if (id === 'gear') {
      move(state.plan.customVals);
      state.plan.items.forEach(it => { if (it.listVals) move({ _: it.listVals }); });
    } else {
      move(listVals(id));
    }
    pushHistory();
    save();
    return { ok: true, name: newName };
  }

  /* NOTES1, NOTES2, ... — the next free name across every schedule. */
  function nextNotesName() {
    const used = new Set();
    LIST_IDS.forEach(id => listCols(id).forEach(c => used.add(String(c).toUpperCase())));
    let n = 1;
    while (used.has('NOTES' + n)) n++;
    return 'NOTES' + n;
  }

  /* ---------------- V1.73: presets ---------------- */

  const PRESET_KEY = 'archer.presets.v1';

  function presets() {
    let box = null;
    try { box = JSON.parse(localStorage.getItem(PRESET_KEY) || 'null'); } catch (e) { console.warn('[Archer] ignored error', e); }
    return {
      cols: box && Array.isArray(box.cols) ? box.cols : [],
      plans: box && Array.isArray(box.plans) ? box.plans : []
    };
  }

  function writePresets(box) {
    try {
      localStorage.setItem(PRESET_KEY, JSON.stringify(box));
      /* Read-back: some privacy modes accept the write but discard it. */
      if (!localStorage.getItem(PRESET_KEY)) throw new Error('readback empty');
      return true;
    } catch (e) { notifySaveFailure('presets', e); return false; }
  }

  /* "提取检查器内的所有新增项目": the full custom-column schema. */
  function columnSchema() {
    const out = {};
    LIST_IDS.forEach(id => { out[id] = listCols(id).slice(); });
    return out;
  }

  function saveColumnPreset(name) {
    name = String(name || '').trim();
    if (!name) return { ok: false, reason: 'empty' };
    const box = presets();
    const rec = { name: name, at: Date.now(), cols: columnSchema() };
    const i = box.cols.findIndex(p => p.name === name);
    if (i >= 0) box.cols[i] = rec; else box.cols.push(rec);
    if (!writePresets(box)) return { ok: false, reason: 'storage' };
    return { ok: true, name: name };
  }

  function savePlanPreset(name) {
    name = String(name || '').trim();
    if (!name) return { ok: false, reason: 'empty' };
    const box = presets();
    const rec = {
      name: name, at: Date.now(),
      plan: JSON.parse(JSON.stringify(state.plan))
    };
    const i = box.plans.findIndex(p => p.name === name);
    if (i >= 0) box.plans[i] = rec; else box.plans.push(rec);
    if (!writePresets(box)) return { ok: false, reason: 'storage' };
    return { ok: true, name: name };
  }

  function applyColumnPreset(name) {
    const hit = presets().cols.find(p => p.name === name);
    if (!hit) return false;
    pushHistory();
    Object.keys(hit.cols || {}).forEach(id => {
      const target = listCols(id);
      (hit.cols[id] || []).forEach(c => {
        if (c && target.indexOf(c) < 0) target.push(c);
      });
    });
    save();
    return true;
  }

  function applyPlanPreset(name) {
    const hit = presets().plans.find(p => p.name === name);
    if (!hit || !hit.plan) return null;
    const copy = JSON.parse(JSON.stringify(hit.plan));
    copy.id = uid();
    pushHistory();
    state.plan = normalize(copy);
    sel.clear();
    save();
    return state.plan;
  }

  function deletePreset(kind, name) {
    const box = presets();
    const key = kind === 'plan' ? 'plans' : 'cols';
    const before = box[key].length;
    box[key] = box[key].filter(p => p.name !== name);
    writePresets(box);
    return before !== box[key].length;
  }

  /* Ver1.27: merge presets imported from an XML sync bundle.
     Presets are matched by name; same-name entries are updated (never duplicated).
     Incoming plans go through normalize() and column schemas through a strict
     whitelist, so an untrusted bundle cannot inject arbitrary SVG attributes. */
  function sanitizePresetRec(kind, rec) {
    if (!rec || typeof rec !== 'object') return null;
    const name = String(rec.name || '').trim().slice(0, 80);
    if (!name) return null;
    const at = Number(rec.at) > 0 ? Number(rec.at) : Date.now();
    if (kind === 'plan') {
      if (!rec.plan || typeof rec.plan !== 'object') return null;
      let plan;
      try { plan = normalize(JSON.parse(JSON.stringify(rec.plan))); }
      catch (e) { return null; }
      return { name: name, at: at, plan: plan };
    }
    const cols = {};
    const src = rec.cols && typeof rec.cols === 'object' ? rec.cols : {};
    LIST_IDS.forEach(id => {
      const arr = Array.isArray(src[id]) ? src[id] : [];
      cols[id] = arr.filter(c => typeof c === 'string' && c.length <= 80).slice(0, 100);
    });
    return { name: name, at: at, cols: cols };
  }

  function importPresets(box, opts) {
    opts = opts || {};
    if (!box || typeof box !== 'object') return { ok: false, reason: 'invalid' };
    const target = presets();
    const stat = { addedCols: 0, addedPlans: 0, updatedCols: 0, updatedPlans: 0 };
    [['cols', 'cols'], ['plans', 'plan']].forEach(pair => {
      const listKey = pair[0], kind = pair[1];
      const incoming = Array.isArray(box[listKey]) ? box[listKey] : [];
      incoming.slice(0, 200).forEach(rec => {
        const item = sanitizePresetRec(kind, rec);
        if (!item) return;
        const i = target[listKey].findIndex(p => p && p.name === item.name);
        if (i >= 0) {
          if (opts.overwrite === false) return;
          target[listKey][i] = item;
          stat['updated' + (kind === 'plan' ? 'Plans' : 'Cols')]++;
        } else {
          target[listKey].push(item);
          stat['added' + (kind === 'plan' ? 'Plans' : 'Cols')]++;
        }
      });
    });
    if (!writePresets(target)) return { ok: false, reason: 'storage' };
    return { ok: true };
  }

  /* Editing a native cell in the equipment list writes straight back to every
     matching device instance, so the canvas, power HUD and all CSV exports
     immediately agree with what the user typed. */
  const BOM_EDIT_FIELDS = ['watts', 'rentalPrice', 'purchasePrice', 'weight', 'ru', 'maker', 'label', 'notes'];

  function setBomField(rowKey, field, val) {
    if (BOM_EDIT_FIELDS.indexOf(field) < 0) return 0;
    const bits = String(rowKey).split('\u0001');
    if (bits.length < 2) return 0;
    const cat = bits[0], name = bits[1];
    let n = 0;
    state.plan.items.forEach(it => {
      if (it.category !== cat || it.name !== name) return;
      if (field === 'watts') {
        if (String(val).trim() === '') {
          it.watts = null;
          it.powerSource = { kind: 'unknown', url: '', note: '' };
        } else {
          const w = Number(val);
          if (!isFinite(w)) return;
          it.watts = w;
          it.powerSource = { kind: 'user', url: '', note: '用户手动填写' };
        }
      } else if (field === 'rentalPrice' || field === 'purchasePrice') {
        it[field] = String(val).trim() === '' ? null : (Number(val) || 0);
      } else if (field === 'weight' || field === 'ru') {
        it[field] = Number(val) || 0;
      } else {
        it[field] = String(val == null ? '' : val);
      }
      n++;
    });
    if (n) { pushHistory(); save(); }
    return n;
  }

  /* ---------------- V1.71: selection power / blank gear / underlays ------- */

  /* Sum the watts of the selected devices. Unknown values are counted but
     never silently added as zero; values typed by the user (or estimates)
     are included in the sum but reported separately so the total can be
     judged. This is what the marquee HUD displays. */
  function selectionPower() {
    const ids = new Set(sel.ofType('item'));
    let count = 0, total = 0, unknown = 0, estimated = 0;
    state.plan.items.forEach(it => {
      if (!ids.has(it.id)) return;
      count++;
      if (it.watts == null) { unknown++; return; }
      total += Number(it.watts) || 0;
      const k = it.powerSource && it.powerSource.kind;
      if (k === 'user' || k === 'category_estimate') estimated++;
    });
    return {
      count: count, total: Math.round(total * 100) / 100,
      unknown: unknown, estimated: estimated
    };
  }

  /* A blank device box: no ports, unknown watts, fully editable. */
  function addBlankItem(x, y) {
    pushHistory();
    const it = {
      id: uid(), name: '新建设备', maker: '', category: '我的器材', cat: 'other',
      color: '#35d0ba', weight: 0, ru: 0,
      watts: null, powerSource: { kind: 'unknown', url: '', note: '' },
      rentalPrice: null, purchasePrice: null, homepage: '',
      x: snap(x), y: snap(y), label: '', jobId: '', notes: '', ports: []
    };
    state.plan.items.push(it);
    sel.set('item', it.id);
    save();
    return it;
  }

  /* Batch-add N connectors of one signal type to a device (the "型号 +
     数量" editing model of the custom gear library). */
  function addPortsBulk(itemId, dir, signal, count, baseName) {
    const it = itemById(itemId);
    if (!it || !D.SIGNALS[signal]) return 0;
    const n = Math.max(1, Math.min(64, Number(count) || 1));
    const d = dir === 'out' ? 'out' : 'in';
    pushHistory();
    for (let i = 0; i < n; i++) {
      const idx = it.ports.filter(p => p.dir === d).length + 1;
      it.ports.push({
        id: uid(),
        name: (baseName || (d === 'out' ? 'OUT' : 'IN')) + ' ' + idx,
        signal: signal, dir: d, note: ''
      });
    }
    save();
    return n;
  }

  function underlays() { return state.plan.underlays; }
  /* Ver1.0: on-canvas bbox of an underlay (DXF scales its intrinsic 800×600). */
  function underlayBox(u) {
    if (u.kind === 'dxf') {
      const s = u.scale == null ? 1 : u.scale;
      return { x: u.x || 0, y: u.y || 0, w: (u.width || 800) * s, h: (u.height || 600) * s };
    }
    return { x: u.x || 0, y: u.y || 0, w: u.width || 800, h: u.height || 600 };
  }
  function addUnderlay(u) {
    pushHistory();
    const rec = Object.assign({
      id: uid(), opacity: 0.45, brightness: 100, contrast: 100, locked: true,
      zIndex: state.plan.underlays.length
    }, u);
    state.plan.underlays.push(rec);
    save();
    return rec;
  }
  function removeUnderlay(id) {
    const before = state.plan.underlays.length;
    if (!state.plan.underlays.some(u => u.id === id)) return false;
    pushHistory();
    state.plan.underlays = state.plan.underlays.filter(u => u.id !== id);
    save();
    return true;
  }
  function updateUnderlay(id, patch) {
    const u = state.plan.underlays.find(x => x.id === id);
    if (!u) return false;
    Object.assign(u, patch);
    save();
    return true;
  }

  /* Ver1.24: derive the name for a copy of an item of the same type.
     Given a source name (which may already carry a trailing " N"), strip the
     numeric suffix to get the base type name, look across all items on the
     current plan for that same base, and return base + ' ' + (max + 1).
     The first copy of "Teranex AV" becomes "Teranex AV 2", the next "… 3".
     `excludeId` lets the caller skip the source itself when re-numbering. */
  function nextCopyName(sourceName, excludeId) {
    var raw = String(sourceName == null ? '' : sourceName);
    var m = raw.match(/^(.*?)\s+(\d+)\s*$/);
    var base = m ? m[1] : raw;
    var re = /^(.*?)\s+(\d+)\s*$/;
    var max = 1;
    (state.plan.items || []).forEach(function (it) {
      if (excludeId && it.id === excludeId) return;
      var nm = String(it.name == null ? '' : it.name);
      if (nm === base) {
        if (max < 1) max = 1;
        return;
      }
      var mm = re.exec(nm);
      if (mm && mm[1] === base) {
        var n = parseInt(mm[2], 10);
        if (!isNaN(n) && n > max) max = n;
      }
    });
    return base + ' ' + (max + 1);
  }

  /* Ver1.25: numbering is written to the LABEL (the canvas title), while
     "same type" is decided by the equipment name (model). Parse a trailing
     "No.N" suffix — case/space/dot insensitive — from a label. */
  function parseNoSuffix(label) {
    var raw = String(label == null ? '' : label);
    var m = raw.match(/^(.*?)\s+No\.?\s*(\d+)\s*$/i);
    return m ? { base: m[1], n: parseInt(m[2], 10) } : { base: raw, n: 0 };
  }
  function formatNoSuffix(base, n) {
    return String(base == null ? '' : base).replace(/\s+$/, '') + ' No.' + n;
  }
  /* Type identity for same-type detection: the equipment name with any
     trailing No.N stripped (defensive — names normally carry no suffix). */
  function copyTypeBase(name) { return parseNoSuffix(name).base; }

  /* Highest No.N currently used in the labels of items of one type. */
  function maxLabelNo(typeBase, items) {
    var max = 0;
    (items || state.plan.items || []).forEach(function (it) {
      if (copyTypeBase(it.name) !== typeBase) return;
      var p = parseNoSuffix(it.label);
      if (p.n > max) max = p.n;
    });
    return max;
  }

  /* Ver1.25 numbering for one duplicate.
     Duplicate mode: an unnumbered source is renamed to No.(max+1) and its
     copy takes No.(max+2); an already-numbered source is left as-is and the
     copy takes the next free No.(max+1). Items are pushed one by one so a
     multi-item copy keeps a continuous, collision-free sequence.
     Paste mode: the source is a detached snapshot (not on the plan) and is
     never renamed — an unnumbered same-type item on the canvas is treated as
     occupying No.1, so the first paste becomes No.2, then No.3, and so on. */
  function labelCopyNums(typeBase, srcLabel, items, pasteMode) {
    var all = items || state.plan.items || [];
    var max = maxLabelNo(typeBase, all);
    var p = parseNoSuffix(srcLabel);
    if (pasteMode) {
      var hasUnnumbered = all.some(function (it) {
        return copyTypeBase(it.name) === typeBase && parseNoSuffix(it.label).n === 0;
      });
      var floor = Math.max(max, hasUnnumbered ? 1 : 0);
      return { srcNo: p.n || floor || 1, copyNo: floor + 1 };
    }
    if (!p.n) return { srcNo: max + 1, copyNo: max + 2 };
    return { srcNo: p.n, copyNo: max + 1 };
  }

  global.RD = {
    state, sel, STATUSES,
    metrics, portPos, portOf, itemById, endpointsOf, bounds, intersect, orientation,
    pushHistory, undo, redo, save, load, newPlan, normalize, ensureSeed,
    listPlans, openPlan, deletePlan, duplicatePlan, setStatus, indexEntry,
    patchRows, packRows, isChecked, toggleCheck, packProgress, labelOf,
    bomRows, portStats, portUsage, cableStats, cableGroups,
    userGear, addUserGear, updateUserGear, deleteUserGear, saveUserGear,
    addItemFromTemplate, removeSelection, deleteCable, checkConnect, connect, cablesAt, snap, uid, nextCopyName,
    parseNoSuffix, formatNoSuffix, copyTypeBase, maxLabelNo, labelCopyNums,
    makeItemFromTemplate, nearestCable, insertOnCable, alignSelected, regroupSelectedCables, cancelRegroupForSelection, enforceReceiverClearance, enforceSourceClearance, enforcePortClearance, cablesInGroup, pointSegDist,
    chainTextForPort, syncPortNotes,
    /* Ver1.28m: machine-readable routing spec read/write */
    setRoutingSpec: function (spec) { if (state.plan) state.plan.routingSpec = spec; },
    routingSpec: function () { return state.plan && state.plan.routingSpec ? state.plan.routingSpec : null; },
    selectionPower, addBlankItem, addPortsBulk, portCountsOf,
    underlays, addUnderlay, removeUnderlay, updateUnderlay, underlayBox,
    customCols, addCustomCol, removeCustomCol, setCustomVal, customVal,
    listCols, listVals, addListCol, removeListCol, setListVal, listVal,
    setItemCol, renameListCol, nextNotesName, columnSchema,
    presets, saveColumnPreset, savePlanPreset, applyColumnPreset, applyPlanPreset, deletePreset, importPresets,
    setBomField, BOM_EDIT_FIELDS,
    NODE_W, HEAD, ROW, TB_H, FONT, INDEX_KEY
  };
})(window);
