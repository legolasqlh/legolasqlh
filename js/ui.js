/* Archer Digram — interaction layer */

(function (global) {
  'use strict';

  const D = global.RDData;
  const R = global.RD;
  const RR = global.RDRender;
  const EX = global.RDExport;
  const LIC = global.RDLicense;
  const RT = global.RDRoute;
  const t = global.RDLang ? global.RDLang.t : (s) => s;

  const stage = document.getElementById('stage');
  const ui = R.state.ui;
  /* Ver1.28n: remember the last auto-layout mode ("full" / "preserve"). */
  try {
    const lm = localStorage.getItem('rd.layoutMode');
    if (lm === 'preserve' || lm === 'full') ui.layoutMode = lm;
  } catch (e) { /* ignore */ }

  let drag = null;          // active pointer gesture
  /* Ver1.25c: native dblclick is unreliable on nodes — pointerdown calls
     setPointerCapture + renderCanvas(), which rebuild the DOM so the browser
     never sees two clicks on the same element and drops the dblclick event.
     We detect a double tap directly from the dependable pointerdown stream. */
let lastNodeTap = null;   // { id, t, x, y } for double-tap detection
const NODE_TAP_MS = 400;
let lastRenameAt = 0;     // de-dup guard between double-tap and native dblclick
let lastZoneTap = null;   // Ver1.28b: double-tap on a zone → edit title + note
let lastZoneEditAt = 0;
  let pendingBefore = null; // history snapshot for inspector edits
  let bandEl = null;
  let spaceDown = false;
  let rafPending = false;
  let libDrag = null;

  const SNAP_PX = 26;       // magnet radius in screen pixels

  const HINTS = {
    get select() { return t('拖动器材移动 · 从<b>输出</b>端口拖到<b>输入</b>端口连线 · 选中线缆后可拖动折点上下左右微调'); },
    get cable() { return t('<b>拖拽</b>输出端口到输入端口连线，或依次点击两个端口 · Esc 取消'); },
    get zone() { return t('在空白处拖出区域 · 画好后拖动边框上的手柄可放大缩小'); },
    get text() { return t('点击空白处放置文字标签'); },
    get image() { return t('点击图片或图纸选中 · 拖动移动 · 拖动手柄调整大小 · 右侧调节亮度 / 对比度 / 透明度'); },
    get pan() { return t('空格 / 鼠标中键拖动画布 · 滚轮缩放'); },
    get marquee() { return t('在空白处拖出矩形框选设备，右下角自动显示总功耗 · Esc 返回选择'); }
  };

  /* ---------------- view helpers ---------------- */

  function toWorld(ev) {
    const r = stage.getBoundingClientRect();
    return {
      x: (ev.clientX - r.left - ui.panX) / ui.zoom,
      y: (ev.clientY - r.top - ui.panY) / ui.zoom
    };
  }

  function clampZoom(z) { return Math.min(3, Math.max(0.12, z)); }

  function zoomAt(factor, cx, cy) {
    const r = stage.getBoundingClientRect();
    const px = cx == null ? r.width / 2 : cx - r.left;
    const py = cy == null ? r.height / 2 : cy - r.top;
    const before = { x: (px - ui.panX) / ui.zoom, y: (py - ui.panY) / ui.zoom };
    ui.zoom = clampZoom(ui.zoom * factor);
    ui.panX = px - before.x * ui.zoom;
    ui.panY = py - before.y * ui.zoom;
    /* Ver1.26b: coalesce burst wheel events into one rAF render. */
    requestRender();
  }

  function requestRender() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(function () { rafPending = false; RR.renderCanvas(); });
  }

  function toast(msg) { EX.toast(msg); }

  /* ---------------- ports ---------------- */

  function portsNear(w, radiusPx) {
    const radius = (radiusPx == null ? SNAP_PX : radiusPx) / ui.zoom;
    const out = [];
    for (const it of R.state.plan.items) {
      for (const p of it.ports) {
        const pos = R.portPos(it, p);
        const d = Math.hypot(pos.x - w.x, pos.y - w.y);
        if (d <= radius) out.push({ itemId: it.id, portId: p.id, d: d, dir: p.dir, signal: p.signal, pos: pos });
      }
    }
    out.sort((a, b) => a.d - b.d);
    return out;
  }

  /* Nearest port that would actually accept the cable. Geometry first, then
     validation, so a busy plan does not run type checks for every port.
     Also reports the nearest *rejected* port so the user learns why. */
  function evaluateSnap(w, from) {
    if (!from) return { snap: null, reject: null, reason: '' };
    /* Ver1.26b: geometry + validation run regardless of the snap toggle, so
       a failed drop can explain *why* instead of silently doing nothing. */
    const near = portsNear(w, SNAP_PX * 1.4);
    let reject = null, reason = '', replaceSnap = null;
    for (const c of near) {
      const target = { itemId: c.itemId, portId: c.portId };
      if (c.itemId === from.itemId && c.portId === from.portId) continue;
      const res = R.checkConnect(from, target);
      if (res.ok && !res.replaces) {
        return { snap: ui.snapPorts ? target : null, reject: null,
                 reason: ui.snapPorts ? '' : '端口吸附已关闭' };
      }
      if (res.ok && res.replaces && !replaceSnap) replaceSnap = target;   /* occupied: usable, but a free port wins */
      if (!res.ok && !reject) { reject = target; reason = res.reason; }
    }
    if (replaceSnap) return { snap: ui.snapPorts ? replaceSnap : null, reject: null,
                              reason: ui.snapPorts ? '' : '端口吸附已关闭' };
    return { snap: null, reject: reject,
             reason: ui.snapPorts ? reason : (reason || '端口吸附已关闭') };
  }

  function bestSnapTarget(w, from) {
    return evaluateSnap(w, from).snap;
  }

  function startCable(itemId, portId) {
    ui.pendingCable = { itemId: itemId, portId: portId };
    const it = R.itemById(itemId);
    const p = it && R.portOf(it, portId);
    if (p) ui.cableSignal = p.signal;
    ui.snapCandidate = null;
    ui.rejectPort = null;
    RR.renderCanvas();
    RR.renderStatus();
  }

  /* A port hosts one cable. Grabbing an occupied port picks the existing
     cable up: it leaves the canvas and the gesture continues from its far
     end. If the gesture is cancelled without a new connection, the cable
     goes back exactly as it was. */
  function pickupCable(itemId, portId) {
    const occ = R.cablesAt(itemId, portId);
    if (!occ.length) return null;
    const old = occ[0];
    const grabbedFrom = old.from.itemId === itemId && old.from.portId === portId;
    const far = grabbedFrom ? old.to : old.from;
    R.pushHistory();
    R.state.plan.cables = R.state.plan.cables.filter(c => c.id !== old.id);
    R.save();
    ui.pickup = old;
    return far;
  }

  function restorePickup() {
    const old = ui.pickup;
    if (!old) return;
    ui.pickup = null;
    /* both ports should be free again, but never double-book a port */
    if (R.cablesAt(old.from.itemId, old.from.portId).length ||
        R.cablesAt(old.to.itemId, old.to.portId).length) return;
    R.state.plan.cables.push(old);
    R.save();
  }

  function cancelCableGesture() {
    ui.pendingCable = null;
    ui.snapCandidate = null;
    ui.rejectPort = null;
    restorePickup();
    RR.renderCanvas();
    RR.renderStatus();
  }

  function finishCable(target) {
    const from = ui.pendingCable;
    if (!from) return false;
    const res = R.connect(from, target);
    ui.pendingCable = null;
    ui.snapCandidate = null;
    ui.rejectPort = null;
    if (!res.ok) {
      restorePickup();
      toast(res.reason || t('这两个端口不能相连'));
      RR.renderCanvas();
      return false;
    }
    ui.pickup = null;                     /* the picked-up cable is replaced */
    if (res.replaced) toast(t('端口已被占用，已替换原有连线'));
    RR.renderAll();
    return true;
  }

  /* ---------------- cable dropped on empty canvas → recommend gear ---------------- */

  const recoModal = document.getElementById('recoModal');
  const recoList = document.getElementById('recoList');
  const recoHint = document.getElementById('recoHint');
  let recoState = null;    /* { from, sig, needDir, world } */

  function closeReco() {
    recoModal.classList.remove('open');
    recoState = null;
    restorePickup();   /* dismissed without placing → put the old cable back */
  }

  function openReco(from, world) {
    const it = R.itemById(from.itemId);
    const p = it && R.portOf(it, from.portId);
    if (!p) return;
    recoState = {
      from: { itemId: from.itemId, portId: from.portId },
      sig: p.signal,
      fromDir: p.dir,
      needDir: p.dir === 'out' ? 'in' : 'out',
      world: { x: world.x, y: world.y }
    };
    renderReco();
    recoModal.classList.add('open');
  }

  function renderReco() {
    const ctx = recoState;
    if (!ctx) return;
    const sigLabel = D.typeInfo(ctx.sig).label;
    const fromLabel = ctx.fromDir === 'out' ? t('输出端口') : t('输入端口');
    const plan = D.recoPlan(ctx.sig, ctx.needDir);

    /* group the catalogue once: every device that offers a port the cable
       could plug into, bucketed by category (loose leads are skipped — you
       would not "place a cable on the canvas" from here) */
    const all = D.allGear();
    const byCat = new Map();
    for (let i = 0; i < all.length; i++) {
      const g = all[i];
      if (/(cable|adaptor|adapter|lead)\b/i.test(g.name)) continue;
      let ok = false;
      for (let j = 0; j < g.ports.length; j++) {
        const pp = g.ports[j];
        if (pp.d === ctx.needDir && D.compatible(ctx.sig, pp.s)) { ok = true; break; }
      }
      if (!ok) continue;
      let c = byCat.get(g.cat);
      if (!c) { c = { cat: g.cat, label: g.category || g.cat, parts: [] }; byCat.set(g.cat, c); }
      c.parts.push(g);
    }

    const catName = plan.cats.map(k => t(D.CAT_LABEL[k] || k)).join(' / ');
    recoHint.innerHTML = t('从<b>{0}</b>出发，需要一个带<b>{1}</b>接口的设备。',
      fromLabel, sigLabel) +
      ' ' + t('画布上已有的设备排在最上面，点击即可直接连线。') +
      (catName ? ' ' + t('优先推荐：') + '<b>' + escAttr(catName) + '</b>' : '') +
      '<br>' + t('点击设备即可放置到画布并自动连线。') +
      ' ' + t('已自动联想 Teranex AV 等转换设备。');

    const head = (label, extra) =>
      '<div class="reco-cat-head"><span>' + (extra || '') + escAttr(t(label)) + '</span>' +
      '<span class="n">' + t('点击添加') + '</span></div>';

    const buttons = list => list.map(g =>
      '<button class="reco-item" data-gid="' + escAttr(g.gid) + '">' + escAttr(g.name) +
      (g.maker ? '<small>' + escAttr(g.maker) + '</small>' : '') + '</button>').join('');

    /* pinned + most-used picks from the suggested categories */
    const recCats = plan.cats.filter(k => byCat.has(k));
    let rec = [];
    recCats.forEach(k => { rec = rec.concat(byCat.get(k).parts); });
    rec.sort((a, b) => (b.hits || 0) - (a.hits || 0));
    const prestige = g => (/^copy of/i.test(g.name) ? 4 : 0) + (/generic/i.test(g.maker) ? 2 : 0);
    const pinned = [];
    (plan.pins || []).forEach(re => {
      const hits = rec.filter(g => pinned.indexOf(g) < 0 && re.test(g.maker + ' ' + g.name));
      hits.sort((a, b) => prestige(a) - prestige(b));
      hits.slice(0, 2).forEach(g => pinned.push(g));
    });
    const recList = pinned.concat(rec.filter(g => pinned.indexOf(g) < 0)).slice(0, 10);

    /* ---- V1.79: auto-associated models, pinned above everything else ----
       An engineer wiring SDI / XLR / JACK to nowhere almost always wants a
       format converter. Teranex AV is surfaced on every one of those cables;
       when it cannot accept the signal in the required direction we keep the
       card (place-only) and add real Teranex siblings that can finish the
       wire. Nothing here is hidden behind a category ranking. */
    const smart = D.recoModels ? D.recoModels(ctx.sig, ctx.needDir) : [];
    let smartBlock = '';
    if (smart.length) {
      const smartCards = smart.map(m => {
        const sub = m.connectable
          ? t('点击添加并连线')
          : t('无 {0} 输出口 · 仅放置', sigLabel);
        return '<button class="reco-item reco-smart-item' + (m.connectable ? '' : ' reco-partial') +
          '" data-gid="' + escAttr(m.gid) + '"' + (m.connectable ? '' : ' data-place-only="1"') + '>' +
          escAttr(t(m.name)) +
          (m.maker ? '<small>' + escAttr(m.maker) + '</small>' : '') +
          '<small>' + escAttr(sub) + '</small></button>';
      }).join('');
      let altHtml = '';
      if (smart.some(m => !m.connectable)) {
        const alts = D.allGear().filter(g =>
          /teranex/i.test(g.name) && g.cat === 'converter' &&
          g.ports.some(pp => pp.d === ctx.needDir && D.compatible(ctx.sig, pp.s)));
        alts.sort((a, b) => (b.hits || 0) - (a.hits || 0));
        const altList = alts.slice(0, 4);
        if (altList.length) {
          altHtml = '<div class="reco-alt"><span>' + escAttr(t('可连线的 Teranex 型号')) +
            '</span><div class="reco-items">' + buttons(altList) + '</div></div>';
        }
      }
      smartBlock = '<div class="reco-cat reco-smart"><div class="reco-cat-head">' +
        '<span><span class="reco-star">✦</span>' + escAttr(t('智能联想 · Teranex 系列')) + '</span>' +
        '<span class="n">' + escAttr(sigLabel + ' · ' + t(ctx.needDir === 'in' ? '输入端口' : '输出端口')) +
        '</span></div><div class="reco-items">' + smartCards + '</div>' + altHtml + '</div>';
    }

    let html = '';

    /* ---- top of the list: devices already on the canvas ----
       The engineer usually wants to wire into gear that is already there, so
       those float above the catalogue picks. Items with a *free* matching
       port come first (a fully-wired device would force a replacement). */
    const onCanvas = [];
    for (const it of R.state.plan.items) {
      if (it.id === ctx.from.itemId) continue;
      const cands = it.ports.filter(pp => pp.dir === ctx.needDir && D.compatible(ctx.sig, pp.signal));
      if (!cands.length) continue;
      const free = cands.some(pp => !R.cablesAt(it.id, pp.id).length);
      const wanted = plan.cats.indexOf(it.cat) >= 0;
      onCanvas.push({ it: it, free: free, wanted: wanted });
    }
    onCanvas.sort((a, b) =>
      (b.free - a.free) || (b.wanted - a.wanted) ||
      (a.it.name || '').localeCompare(b.it.name || ''));
    const canvasList = onCanvas.slice(0, 8);
    if (canvasList.length) {
      html += '<div class="reco-cat reco-canvas"><div class="reco-cat-head">' +
        '<span><span class="reco-star">◉</span>' + t('已在画布 · 点击直接连线') + '</span>' +
        '<span class="n">' + (canvasList.some(o => o.free) ? t('空闲端口') : t('点击替换')) + '</span></div>' +
        '<div class="reco-items">' + canvasList.map(o =>
          '<button class="reco-item" data-item="' + escAttr(o.it.id) + '">' + escAttr(o.it.name) +
          (o.it.label ? ' · ' + escAttr(o.it.label) : '') +
          (o.free ? '' : '<small>' + escAttr(t('端口已占用')) + '</small>') + '</button>').join('') +
        '</div></div>';
    }

    /* V1.79: smart Teranex picks sit above every catalogue suggestion, but
       below gear already on the canvas — wiring into existing devices is
       still the fastest path and keeps the V1.73 ordering contract. */
    html += smartBlock;

    if (recList.length) {
      html += '<div class="reco-cat reco-best"><div class="reco-cat-head">' +
        '<span><span class="reco-star">★</span>' + t('推荐设备') +
        (catName ? ' · ' + escAttr(catName) : '') + '</span>' +
        '<span class="n">' + t('点击添加') + '</span></div>' +
        '<div class="reco-items">' + buttons(recList) + '</div></div>';
    }

    /* everything else that would technically work, best-supported first */
    const rest = [...byCat.values()]
      .filter(c => recCats.indexOf(c.cat) < 0)
      .sort((a, b) => b.parts.length - a.parts.length)
      .slice(0, 6);
    rest.forEach(c => {
      const parts = c.parts.slice().sort((a, b) => (b.hits || 0) - (a.hits || 0)).slice(0, 5);
      html += '<div class="reco-cat">' + head(c.label, '') +
        '<div class="reco-items">' + buttons(parts) + '</div></div>';
    });

    recoList.innerHTML = html || '<div class="empty-note">' + t('没有找到带该接口的设备') + '</div>';
  }

  function placeRecommended(gid, placeOnly) {
    const ctx = recoState;
    const g = D.findGearById(gid);
    if (!ctx || !g) return;
    const port = g.ports.find(pp => pp.d === ctx.needDir && D.compatible(ctx.sig, pp.s));
    /* place-only is used by the V1.79 smart card when the pinned converter
       has no port in this direction — still put the device on the canvas. */
    if (!port && !placeOnly) return;
    const item = R.addItemFromTemplate(g, Math.round(ctx.world.x + 40), Math.round(ctx.world.y - 20));
    if (port) {
      const np = item.ports.find(pp => pp.dir === ctx.needDir && D.compatible(ctx.sig, pp.signal));
      if (np) R.connect(ctx.from, { itemId: item.id, portId: np.id });
    }
    closeReco();
    RR.renderAll();
    toast(port ? t('已添加 {0} 并连线', g.name) : t('已放置 {0}（无匹配端口，请手动连线）', g.name));
  }

  /* Wire the pending cable straight into a device that is already on the
     canvas (prefer a free port; a busy one is replaced, same as a normal drop). */
  function connectExisting(itemId) {
    const ctx = recoState;
    const it = R.itemById(itemId);
    if (!ctx || !it) { closeReco(); return; }
    const cands = it.ports.filter(pp => pp.dir === ctx.needDir && D.compatible(ctx.sig, pp.signal));
    if (!cands.length) { closeReco(); return; }
    const port = cands.find(pp => !R.cablesAt(it.id, pp.id).length) || cands[0];
    /* temporarily restore the pending gesture so finishCable() owns the
       bookkeeping (history, pickup, replacement toast, render) */
    ui.pendingCable = { itemId: ctx.from.itemId, portId: ctx.from.portId };
    recoState = null;
    recoModal.classList.remove('open');
    const ok = finishCable({ itemId: it.id, portId: port.id });
    if (ok) toast(t('已连线到画布上的 {0}', it.name || ''));
  }

  recoList.addEventListener('click', function (ev) {
    const btn = ev.target.closest('.reco-item');
    if (!btn) return;
    if (btn.dataset.item) { connectExisting(btn.dataset.item); return; }
    placeRecommended(btn.dataset.gid, btn.dataset.placeOnly === '1');
  });
  document.getElementById('recoClose').addEventListener('click', closeReco);
  recoModal.addEventListener('click', function (ev) { if (ev.target === recoModal) closeReco(); });

  /* ---------------- tools ---------------- */

  function setTool(t) {
    ui.tool = t;
    ui.pendingCable = null;
    ui.snapCandidate = null;
    ui.rejectPort = null;
    document.querySelectorAll('#toolset button').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
    document.querySelectorAll('#stageActions button[data-act]').forEach(b => {
      b.classList.toggle('armed', b.dataset.act === t);
    });
    stage.className = 'tool-' + t;
    document.getElementById('hint').innerHTML = HINTS[t] || '';
    RR.renderCanvas();
    RR.renderStatus();
  }

  /* ---------------- rubber band ---------------- */

  function showBand(a, b) {
    if (!bandEl) {
      bandEl = document.createElement('div');
      bandEl.style.cssText = 'position:absolute;border:1px solid #35d0ba;background:rgba(53,208,186,.10);pointer-events:none;border-radius:2px;z-index:5';
      stage.appendChild(bandEl);
    }
    const x1 = Math.min(a.x, b.x), y1 = Math.min(a.y, b.y);
    const x2 = Math.max(a.x, b.x), y2 = Math.max(a.y, b.y);
    bandEl.style.left = (x1 * ui.zoom + ui.panX) + 'px';
    bandEl.style.top = (y1 * ui.zoom + ui.panY) + 'px';
    bandEl.style.width = ((x2 - x1) * ui.zoom) + 'px';
    bandEl.style.height = ((y2 - y1) * ui.zoom) + 'px';
    bandEl.style.display = 'block';
  }

  function hideBand() { if (bandEl) bandEl.style.display = 'none'; }

  /* Ver1.28b: rubber-band hit test for a polyline — true when any segment
     crosses the rectangle, or any vertex lies inside it.
     Liang–Barsky style segment/AABB overlap is enough for selection. */
  function ptsHitRect(pts, x1, y1, x2, y2) {
    if (!pts || pts.length < 2) return false;
    const inside = (p) => p.x >= x1 && p.x <= x2 && p.y >= y1 && p.y <= y2;
    for (let i = 0; i < pts.length; i++) if (inside(pts[i])) return true;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const dx = b.x - a.x, dy = b.y - a.y;
      let t0 = 0, t1 = 1;
      const clip = (p, q) => {
        if (Math.abs(p) < 1e-9) return q >= 0;
        const r = q / p;
        if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
        else { if (r < t0) return false; if (r < t1) t1 = r; }
        return true;
      };
      if (!clip(-dx, a.x - x1) || !clip(dx, x2 - a.x) ||
          !clip(-dy, a.y - y1) || !clip(dy, y2 - a.y)) continue;
      if (t0 <= t1) return true;
    }
    return false;
  }

  /* ---------------- history helpers ---------------- */

  function beginEdit() { return JSON.stringify(R.state.plan); }

  function endEdit(before) {
    if (!before) return;
    if (before === JSON.stringify(R.state.plan)) return;
    R.state.undo.push(before);
    if (R.state.undo.length > 60) R.state.undo.shift();
    R.state.redo.length = 0;
    R.save();
  }

  /* ---------------- cable leg editing ---------------- */

  function clampNum(v, a, b) { return Math.max(a, Math.min(b, v)); }

  function legInfo(pts, i) {
    const p = pts[i], q = pts[i + 1];
    return { horiz: Math.abs(q.x - p.x) >= Math.abs(q.y - p.y) };
  }

  /* The leg closest to the click, preferring legs that are free to move
     (the two stub legs are pinned to their ports). */
  function nearestSeg(pts, w) {
    const n = pts.length;
    let best = -1, bd = Infinity, bestFree = -1, bfd = Infinity;
    for (let i = 0; i < n - 1; i++) {
      const p = pts[i], q = pts[i + 1];
      const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const t = clampNum(((w.x - p.x) * (q.x - p.x) + (w.y - p.y) * (q.y - p.y)) / (len * len), 0, 1);
      const d = Math.hypot(w.x - (p.x + (q.x - p.x) * t), w.y - (p.y + (q.y - p.y) * t));
      if (d < bd) { bd = d; best = i; }
      if (i >= 1 && i <= n - 3 && d < bfd) { bfd = d; bestFree = i; }
    }
    return bestFree >= 0 && bfd < 90 ? bestFree : best;
  }

  /* Drag one leg. Interior legs slide freely — dragging one across the next
     parallel leg absorbs that pocket (the two bends merge away), so a run can
     be reshaped end to end in a single stroke. A plain straight run (no
     interior leg) is pulled into a fold at the grabbed spot instead. */
  function applyBend(drag, w) {
    const c = R.state.plan.cables.find(x => x.id === drag.id);
    if (!c) return false;
    const base = drag.base;
    const n = base.length;
    const i = drag.seg;
    if (!(i >= 0) || i >= n - 1) return false;

    const p0 = base[i], q0 = base[i + 1];
    const horiz = Math.abs(q0.x - p0.x) >= Math.abs(q0.y - p0.y);
    const pts = base.map(o => ({ x: o.x, y: o.y }));

    /* --- terminal leg: pull a fold out of a straight run, centred where
       the user actually grabbed the line --- */
    if (i === 0 || i === n - 2) {
      const d = horiz ? (w.y - drag.start.y) : (w.x - drag.start.x);
      if (Math.abs(d) < 8) return false;
      const lo = horiz ? Math.min(p0.x, q0.x) : Math.min(p0.y, q0.y);
      const hi = horiz ? Math.max(p0.x, q0.x) : Math.max(p0.y, q0.y);
      const span = hi - lo;
      if (span < 90) return false;
      const at = clampNum(horiz ? w.x : w.y, lo + 26, hi - 26);
      const half = clampNum(Math.min(26, span / 4), 12, (span - 52) / 2);
      if (horiz) {
        const y2 = p0.y + d;
        pts.splice(i + 1, 0,
          { x: at - half, y: p0.y }, { x: at - half, y: y2 },
          { x: at + half, y: y2 }, { x: at + half, y: p0.y });
      } else {
        const x2 = p0.x + d;
        pts.splice(i + 1, 0,
          { x: p0.x, y: at - half }, { x: x2, y: at - half },
          { x: x2, y: at + half }, { x: p0.x, y: at + half });
      }
      return commitBend(c, pts);
    }

    /* --- interior leg: slide sideways; pockets it crosses are absorbed --- */
    const d = horiz ? (w.y - drag.start.y) : (w.x - drag.start.x);
    let val = (horiz ? p0.y : p0.x) + d;
    if (ui.snap) val = R.snap(val);
    let seg = i;
    let guard = 0;
    while (guard++ < 40) {
      const len = pts.length;
      const cur = horiz ? pts[seg].y : pts[seg].x;
      if (val > cur && seg + 3 <= len - 2) {
        /* next parallel leg ahead — absorb the pocket when crossed */
        const ahead = horiz ? pts[seg + 2].y : pts[seg + 2].x;
        if (val >= ahead - 1) {
          if (horiz) pts[seg + 1].x = pts[seg + 3].x; else pts[seg + 1].y = pts[seg + 3].y;
          pts.splice(seg + 2, 2);
          continue;
        }
      }
      if (val < cur && seg - 2 >= 1) {
        /* previous parallel leg behind — absorb on the way back */
        const behind = horiz ? pts[seg - 2].y : pts[seg - 2].x;
        if (val <= behind + 1) {
          if (horiz) pts[seg].x = pts[seg - 2].x; else pts[seg].y = pts[seg - 2].y;
          pts.splice(seg - 2, 2);
          seg -= 2;
          continue;
        }
      }
      break;
    }
    if (horiz) { pts[seg].y = val; pts[seg + 1].y = val; }
    else { pts[seg].x = val; pts[seg + 1].x = val; }
    return commitBend(c, pts);
  }

  function commitBend(c, pts) {
    const wp = pts.slice(1, -1).map(o => ({ x: Math.round(o.x * 10) / 10, y: Math.round(o.y * 10) / 10 }));
    c.wp = wp.length ? wp : null;
    /* Ver1.28n: a hand bend tags the cable manual so "preserve" layout keeps
       it; clearing the run (wp = null) releases the tag. */
    c.manual = !!c.wp;
    /* Ver1.28j: a drag can never eat either port's clearance — this keeps the
       interface legs square and free of the fold-back kink. */
    if (c.wp) R.enforcePortClearance(c);
    return true;
  }

  /* Ver1.28j: a grouped bundle shares ONE spine of waypoints (regroup writes
     the identical wp to every member). Members can render very differently —
     a collinear wire collapses to a straight 2-point run while its siblings
     fold out to the lane — so bending each member by the same raw segment
     index would diverge. Instead: bend the grabbed cable exactly like a
     single edit, then copy the resulting shared wp to every sibling. Each
     sibling re-derives its own port stubs from its own endpoints, so the
     matching nodes move together and the bundle stays overlapped. */
  function applyGroupBend(drag, w) {
    const members = R.cablesInGroup(drag.groupId)
      .filter(cc => cc && cc.from && cc.to);
    if (!members.length) return false;
    const lead = R.state.plan.cables.find(x => x.id === drag.id);
    if (!lead) return false;
    const base = drag.base || RR.cablePts(lead);
    if (!applyBend({
      id: drag.id, seg: drag.seg, base: base, start: drag.start
    }, w)) return false;
    const spine = lead.wp && lead.wp.length
      ? lead.wp.map(p => ({ x: p.x, y: p.y })) : null;
    if (spine) {
      members.forEach(cc => {
        cc.manual = true;
        if (cc.id === drag.id) return;
        cc.wp = spine.map(p => ({ x: p.x, y: p.y }));
      });
    }
    return true;
  }

  /* Nudge the selected leg from the keyboard (arrow keys). */
  function nudgeLeg(dx, dy) {
    const a = ui.activeSeg;
    if (!a) return false;
    const c = R.state.plan.cables.find(x => x.id === a.id);
    if (!c) return false;
    const pts = RR.cablePts(c);
    const n = pts ? pts.length : 0;
    if (!n || a.seg == null || a.seg < 1 || a.seg > n - 3) return false;
    const horiz = legInfo(pts, a.seg).horiz;
    const d = horiz ? dy : dx;
    if (!d) return true;
    const before = beginEdit();
    const dest = horiz ? { x: 0, y: d } : { x: d, y: 0 };
    /* Ver1.28j: keyboard nudge on a grouped cable moves the matching node
       on every group member, matching pointer-drag behaviour. */
    if (c.groupId && R.cablesInGroup(c.groupId).length >= 2) {
      applyGroupBend({
        groupId: c.groupId, id: c.id, seg: a.seg, base: pts, start: { x: 0, y: 0 }
      }, dest);
    } else {
      applyBend({ id: a.id, seg: a.seg, base: pts, start: { x: 0, y: 0 } }, dest);
    }
    endEdit(before);
    RR.renderCanvas();
    return true;
  }

  /* ---------------- pointer gestures ---------------- */

  /* V1.77: setPointerCapture throws NotFoundError when the pointer is no
     longer active (synthetic events, already-released pointers, some CEF
     hosts). Every gesture goes through this guarded wrapper so a stray
     pointerdown can never surface as an uncaught console error. */
  function capturePointer(ev) {
    try { stage.setPointerCapture(ev.pointerId); } catch (e) { console.warn('[Archer] ignored error', e); }
  }

  stage.addEventListener('pointerdown', function (ev) {
    /* V1.77 (from the V1.71fang branch): hold the middle mouse button to pan.
       The drag object is identical to the space-key pan path, so pointermove /
       pointerup handle it without any extra branching. */
    if (ev.button === 1) {
      ev.preventDefault();
      drag = { mode: 'pan', sx: ev.clientX, sy: ev.clientY, panX: ui.panX, panY: ui.panY };
      stage.classList.add('panning');
      capturePointer(ev);
      return;
    }
    if (ev.button === 2) return;
    /* V1.77: the four action tiles and the Options pop-up live inside #stage;
       clicking them must not start a rubber band or clear the selection. */
    if (ev.target.closest('#stageActions')) return;

    const portEl = ev.target.closest('.port');
    const nodeEl = ev.target.closest('.node');
    const handleEl = ev.target.closest('.cable-handle');
    const cableEl = ev.target.closest('.cable-hit');
    const zoneHandleEl = ev.target.closest('.zone-handle');
    const zoneEl = ev.target.closest('.zone');
    const labelEl = ev.target.closest('.flabel');
    const underHandleEl = ev.target.closest('.underlay-handle');
    const underlayEl = ev.target.closest('.underlay');
    const w = toWorld(ev);
    ui.cursor = w;

    hideCtx();

    if (ui.tool === 'pan' || spaceDown) {
      drag = { mode: 'pan', sx: ev.clientX, sy: ev.clientY, panX: ui.panX, panY: ui.panY };
      stage.classList.add('panning');
      capturePointer(ev);
      return;
    }

    /* ---- port: start, finish, or cancel a cable ---- */
    if (portEl) {
      const itemId = portEl.dataset.item;
      const portId = portEl.dataset.port;
      ev.preventDefault();
      capturePointer(ev);

      if (ui.pendingCable) {
        if (ui.pendingCable.itemId === itemId && ui.pendingCable.portId === portId) {
          cancelCableGesture();              // same port → cancel
          return;
        }
        finishCable({ itemId: itemId, portId: portId });
        return;
      }

      /* occupied port → pick the existing cable up and re-drag its far end */
      let startFrom = { itemId: itemId, portId: portId };
      if (R.cablesAt(itemId, portId).length) {
        const far = pickupCable(itemId, portId);
        if (far) {
          startFrom = { itemId: far.itemId, portId: far.portId };
          toast(t('已拿起原有连线：拖到新端口改接，或按 Esc 放回'));
        }
      }
      startCable(startFrom.itemId, startFrom.portId);
      drag = {
        mode: 'cable',
        from: startFrom,
        sx: ev.clientX, sy: ev.clientY, moved: false
      };
      return;
    }

    /* ---- cable: select, and drag a leg to fine-tune the run ---- */
    if (handleEl || cableEl) {
      const el = handleEl || cableEl;
      const id = el.dataset.id;
      const already = R.sel.has('cable', id);
      const merged = el.dataset.merged;
      const cableSelCount = R.sel.ofType('cable').length;

      /* Shift+click toggles one cable into/out of the multi-selection. */
      if (!handleEl && ev.shiftKey) {
        R.sel.toggle('cable', id);
        RR.renderAll();
        return;
      }

      /* Ver1.28b group-move: with 2+ cables already selected, dragging any
         one of them translates every selected cable's middle waypoints by
         the same delta. Port endpoints stay anchored — only c.wp changes. */
      if (!handleEl && already && cableSelCount >= 2) {
        const bases = R.sel.ofType('cable').map(cid => {
          const cc = R.state.plan.cables.find(x => x.id === cid);
          const pts = cc && RR.cablePts(cc);
          if (!pts || pts.length < 2) return null;
          /* A straight 2-point run has no middle waypoint; seed one at the
             midpoint so the group drag can bend and translate it. */
          const base = pts.length > 2 ? pts.slice(1, -1)
            : [{ x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 }];
          return { id: cid, base: base };
        }).filter(Boolean);
        if (bases.length) {
          drag = { mode: 'cable-group-move', start: w, moved: false, bases: bases, before: beginEdit() };
          capturePointer(ev);
          RR.renderAll();
          return;
        }
      }

      R.sel.set('cable', id);
      /* Clicking a merged bundle selects every cable it represents. */
      if (merged) merged.split(',').forEach(mid => { if (mid) R.sel.add('cable', mid); });
      if (handleEl || already) {
        const c = R.state.plan.cables.find(x => x.id === id);
        /* Ver1.28j: every handle of a grouped cable bends ONLY its own leg,
           so all displayed nodes can be dragged independently. Alt+drag is
           the explicit whole-bundle translation (1.28d behaviour), endpoints
           stay locked to their ports in both modes. */
        if (handleEl && c && c.groupId) {
          const members = R.cablesInGroup(c.groupId).filter(cc => cc && cc.from && cc.to);
          if (ev.altKey) {
            /* Alt: explicit whole-bundle translation (1.28d behaviour). */
            const bases = members.map(cc => {
              let base;
              /* Regrouped wires carry explicit waypoints (the shared lane). Move
                 those directly so the whole bundle keeps its tidy alignment.
                 Only fall back to the routed polyline for wires with no wp. */
              if (cc.wp && cc.wp.length) {
                base = cc.wp.map(q => ({ x: q.x, y: q.y }));
              } else {
                const pts = RR.cablePts(cc);
                if (!pts || pts.length < 2) return null;
                base = pts.length > 2 ? pts.slice(1, -1)
                  : [{ x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 }];
              }
              return { id: cc.id, base: base };
            }).filter(Boolean);
            if (bases.length) {
              /* show the whole bundle as selected so the group drag is obvious */
              members.forEach(cc => R.sel.add('cable', cc.id));
              drag = { mode: 'cable-group-move', start: w, moved: false, bases: bases, before: beginEdit() };
              capturePointer(ev);
              RR.renderAll();
              return;
            }
          } else if (members.length >= 2) {
            /* Ver1.28j (default): drag ONE node, every matching node on the
               group follows. Each member bends its own leg by the same delta,
               so the wires stay overlapped like a single editable line. */
            const seg = Number(handleEl.dataset.seg);
            members.forEach(cc => R.sel.add('cable', cc.id));
            ui.activeSeg = { id: id, seg: seg };
            drag = {
              mode: 'cable-group-bend', groupId: c.groupId, id: id, seg: seg,
              base: RR.cablePts(c), start: w, moved: false, before: beginEdit()
            };
            capturePointer(ev);
            RR.renderAll();
            return;
          }
        }
        const pts = c && RR.cablePts(c);
        if (pts && pts.length > 1) {
          const seg = handleEl ? Number(handleEl.dataset.seg) : nearestSeg(pts, w);
          ui.activeSeg = { id: id, seg: seg };
          drag = {
            mode: 'cable-bend', id: id, seg: seg,
            base: pts, start: w, moved: false, before: beginEdit()
          };
          capturePointer(ev);
        }
      }
      RR.renderAll();
      return;
    }

    /* ---- node: move (or double-tap → rename) ---- */
    if (nodeEl) {
      const id = nodeEl.dataset.id;

      /* Ver1.25c: detect a double-tap on the same node from pointerdown alone.
         Native dblclick never reaches us here (pointer capture + canvas rebuild
         destroy the click target), so this is the reliable rename trigger.
         A real drag moves the pointer well beyond the small threshold, so it
         is never mistaken for a double-tap. */
      const now = Date.now();
      const tap = lastNodeTap;
      const isDouble = tap && tap.id === id && (now - tap.t) <= NODE_TAP_MS &&
        Math.abs(ev.clientX - tap.x) < 8 && Math.abs(ev.clientY - tap.y) < 8;
      lastNodeTap = { id: id, t: now, x: ev.clientX, y: ev.clientY };
      if (isDouble) {
        lastNodeTap = null;
        /* Undo the move drag this press just set up / any pointer capture, so
           the following pointermove cannot shift the device while renaming. */
        drag = null;
        stage.classList.remove('panning');
        try { stage.releasePointerCapture(ev.pointerId); } catch (e) { console.warn('[Archer] ignored error', e); }
        R.sel.set('item', id);
        /* Defer past the pending mouseup/mousedown sequence: focusing the
           input synchronously here would lose focus to the canvas. */
        lastRenameAt = Date.now();
        setTimeout(function () {
          switchTab('inspector');
          beginNodeRename(id);
        }, 0);
        return;
      }

      const additive = ev.shiftKey;
      if (additive) R.sel.toggle('item', id);
      else if (!R.sel.has('item', id)) R.sel.set('item', id);

      const ids = R.sel.ofType('item');
      const moving = ids.map(iid => {
        const it = R.itemById(iid);
        return it ? { it, x: it.x, y: it.y } : null;
      }).filter(Boolean);

      drag = { mode: 'move', start: w, moving, before: beginEdit(), moved: false };
      capturePointer(ev);
      RR.renderPanels();
      RR.renderCanvas();
      return;
    }

    if (zoneHandleEl) {
      /* V1.78: drag one of the 8 handles to resize the frame in place. */
      const id = zoneHandleEl.dataset.id;
      const dir = zoneHandleEl.dataset.dir;
      R.sel.set('zone', id);
      const z = R.state.plan.zones.find(x => x.id === id);
      if (z) {
        drag = {
          mode: 'zone-resize', start: w, zone: z, dir: dir,
          ox: z.x, oy: z.y, ow: z.w, oh: z.h, before: beginEdit()
        };
        capturePointer(ev);
        return;
      }
    }

    if (zoneEl) {
      const id = zoneEl.dataset.id;
      /* Ver1.28b: same reliable double-tap pattern as nodes (native dblclick
         is destroyed by pointer capture + canvas rebuild). */
      const nowZ = Date.now();
      const ztap = lastZoneTap;
      const zDouble = ztap && ztap.id === id && (nowZ - ztap.t) <= NODE_TAP_MS &&
        Math.abs(ev.clientX - ztap.x) < 8 && Math.abs(ev.clientY - ztap.y) < 8;
      lastZoneTap = { id: id, t: nowZ, x: ev.clientX, y: ev.clientY };
      if (zDouble) {
        lastZoneTap = null;
        drag = null;
        stage.classList.remove('panning');
        try { stage.releasePointerCapture(ev.pointerId); } catch (e) { console.warn('[Archer] ignored error', e); }
        R.sel.set('zone', id);
        lastZoneEditAt = Date.now();
        setTimeout(function () { beginZoneEdit(id); }, 0);
        return;
      }
      R.sel.set('zone', id);
      const z = R.state.plan.zones.find(x => x.id === id);
      drag = { mode: 'zone-move', start: w, zone: z, ox: z.x, oy: z.y, before: beginEdit() };
      capturePointer(ev);
      RR.renderAll();
      return;
    }

    if (labelEl) {
      const id = labelEl.dataset.id;
      R.sel.set('label', id);
      const l = R.state.plan.labels.find(x => x.id === id);
      drag = { mode: 'label-move', start: w, label: l, ox: l.x, oy: l.y, before: beginEdit() };
      capturePointer(ev);
      RR.renderAll();
      return;
    }

    /* ---- Ver1.0 image tool: resize handles, then move the drawing ---- */
    if (underHandleEl || underlayEl) {
      const el = underHandleEl || underlayEl;
      const id = el.dataset.id;
      R.sel.set('underlay', id);
      const u = R.state.plan.underlays.find(x => x.id === id);
      if (u) {
        if (underHandleEl) {
          const dir = underHandleEl.dataset.dir;
          const box = R.underlayBox(u);
          drag = {
            mode: 'underlay-resize', start: w, u: u, dir: dir,
            ox: box.x, oy: box.y, ow: box.w, oh: box.h, before: beginEdit()
          };
        } else {
          drag = { mode: 'underlay-move', start: w, u: u, ox: u.x || 0, oy: u.y || 0, before: beginEdit() };
        }
        capturePointer(ev);
        RR.renderAll();
        return;
      }
    }

    /* ---- empty canvas ---- */
    if (ui.tool === 'zone') {
      drag = { mode: 'zone-draw', start: w, cur: w, before: beginEdit() };
      capturePointer(ev);
      return;
    }

    if (ui.tool === 'text') {
      R.pushHistory();
      const l = { id: R.uid(), x: R.snap(w.x), y: R.snap(w.y), text: 'New label', size: 14, color: '#8fa1b3' };
      R.state.plan.labels.push(l);
      R.sel.set('label', l.id);
      setTool('select');
      RR.renderAll();
      return;
    }

    if (ui.pendingCable) cancelCableGesture();
    if (!ev.shiftKey) R.sel.clear();
    drag = { mode: 'band', start: w, cur: w, additive: ev.shiftKey, base: new Set(ui.sel) };
    capturePointer(ev);
    showBand(w, w);
    RR.renderCanvas();
  });

  stage.addEventListener('pointermove', function (ev) {
    const w = toWorld(ev);
    ui.cursor = w;
    ui.pointer = { x: ev.clientX, y: ev.clientY };

    /* cable drawing — snap preview runs whether dragging or click-clicking */
    if (ui.pendingCable) {
      if (drag && drag.mode === 'cable') {
        if (Math.abs(ev.clientX - drag.sx) > 4 || Math.abs(ev.clientY - drag.sy) > 4) drag.moved = true;
      }
      const prev = ui.snapCandidate;
      const ev2 = evaluateSnap(w, ui.pendingCable);
      const next = ev2.snap;
      const changed = (prev && next) ? (prev.itemId !== next.itemId || prev.portId !== next.portId)
        : (!!prev !== !!next);
      if (changed) ui.snapCandidate = next;
      ui.rejectPort = next ? null : ev2.reject;
      requestRender();
      if (!drag) return;
    }

    if (!drag) {
      /* hover feedback on ports */
      const el = ev.target.closest && ev.target.closest('.port');
      const next = el ? { itemId: el.dataset.item, portId: el.dataset.port } : null;
      const cur = ui.hoverPort;
      const changed = (!!cur !== !!next) || (cur && next && (cur.itemId !== next.itemId || cur.portId !== next.portId));
      if (changed) { ui.hoverPort = next; requestRender(); }
      return;
    }

    if (drag.mode === 'pan') {
      ui.panX = drag.panX + (ev.clientX - drag.sx);
      ui.panY = drag.panY + (ev.clientY - drag.sy);
      requestRender();
      return;
    }

    if (drag.mode === 'cable') return;

    if (drag.mode === 'cable-bend') {
      if (applyBend(drag, w)) { drag.moved = true; requestRender(); }
      return;
    }

    /* Ver1.28j: one node drag bends the matching leg on every group member. */
    if (drag.mode === 'cable-group-bend') {
      if (applyGroupBend(drag, w)) { drag.moved = true; requestRender(); }
      return;
    }

    /* Ver1.28b: translate all selected cables' middle waypoints together.
       Each waypoint is rebuilt from its original + (dx,dy) so repeated moves
       never accumulate rounding drift. Endpoints stay on their ports. */
    if (drag.mode === 'cable-group-move') {
      const dx = w.x - drag.start.x, dy = w.y - drag.start.y;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) drag.moved = true;
      drag.bases.forEach(b => {
        const c = R.state.plan.cables.find(x => x.id === b.id);
        if (!c) return;
        const wp = b.base.map(p => ({ x: Math.round((p.x + dx) * 10) / 10, y: Math.round((p.y + dy) * 10) / 10 }));
        c.wp = wp.length ? wp : null;
        if (c.wp) R.enforcePortClearance(c);
      });
      requestRender();
      return;
    }

    if (drag.mode === 'move') {
      const dx = w.x - drag.start.x;
      const dy = w.y - drag.start.y;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) drag.moved = true;
      drag.moving.forEach(m => {
        m.it.x = R.snap(m.x + dx);
        m.it.y = R.snap(m.y + dy);
      });
      requestRender();
      return;
    }

    if (drag.mode === 'zone-move') {
      drag.zone.x = R.snap(drag.ox + (w.x - drag.start.x));
      drag.zone.y = R.snap(drag.oy + (w.y - drag.start.y));
      requestRender();
      return;
    }

    if (drag.mode === 'zone-resize') {
      /* V1.78: edges move one boundary, corners move two; keep a 40px
         minimum so the frame never collapses or inverts. */
      const MIN = 40;
      const dx = w.x - drag.start.x, dy = w.y - drag.start.y;
      const dir = drag.dir;
      let x = drag.ox, y = drag.oy, ww = drag.ow, hh = drag.oh;
      if (dir.indexOf('e') >= 0) ww = Math.max(MIN, drag.ow + dx);
      if (dir.indexOf('s') >= 0) hh = Math.max(MIN, drag.oh + dy);
      if (dir.indexOf('w') >= 0) {
        const nx = Math.min(drag.ox + drag.ow - MIN, drag.ox + dx);
        ww = drag.ow + (drag.ox - nx); x = nx;
      }
      if (dir.indexOf('n') >= 0) {
        const ny = Math.min(drag.oy + drag.oh - MIN, drag.oy + dy);
        hh = drag.oh + (drag.oy - ny); y = ny;
      }
      drag.zone.x = Math.round(R.snap(x));
      drag.zone.y = Math.round(R.snap(y));
      drag.zone.w = Math.round(R.snap(ww));
      drag.zone.h = Math.round(R.snap(hh));
      requestRender();
      RR.renderInspector();
      return;
    }

    if (drag.mode === 'label-move') {
      drag.label.x = R.snap(drag.ox + (w.x - drag.start.x));
      drag.label.y = R.snap(drag.oy + (w.y - drag.start.y));
      requestRender();
      return;
    }

    if (drag.mode === 'underlay-move') {
      drag.u.x = Math.round(R.snap(drag.ox + (w.x - drag.start.x)));
      drag.u.y = Math.round(R.snap(drag.oy + (w.y - drag.start.y)));
      requestRender();
      return;
    }

    if (drag.mode === 'underlay-resize') {
      /* Same 8-direction logic as zone-resize, but writes width/height for
         rasters and scale for DXF (whose intrinsic size is 800×600). */
      const MIN = 40;
      const dx = w.x - drag.start.x, dy = w.y - drag.start.y;
      const dir = drag.dir;
      let x = drag.ox, y = drag.oy, ww = drag.ow, hh = drag.oh;
      if (dir.indexOf('e') >= 0) ww = Math.max(MIN, drag.ow + dx);
      if (dir.indexOf('s') >= 0) hh = Math.max(MIN, drag.oh + dy);
      if (dir.indexOf('w') >= 0) {
        const nx = Math.min(drag.ox + drag.ow - MIN, drag.ox + dx);
        ww = drag.ow + (drag.ox - nx); x = nx;
      }
      if (dir.indexOf('n') >= 0) {
        const ny = Math.min(drag.oy + drag.oh - MIN, drag.oy + dy);
        hh = drag.oh + (drag.oy - ny); y = ny;
      }
      if (drag.u.kind === 'dxf') {
        drag.u.x = Math.round(x);
        drag.u.y = Math.round(y);
        const s = Math.max(0.05, Math.min(20, ww / (drag.u.width || 800)));
        drag.u.scale = Math.round(s * 1000) / 1000;
      } else {
        drag.u.x = Math.round(x);
        drag.u.y = Math.round(y);
        drag.u.width = Math.round(Math.max(MIN, ww));
        drag.u.height = Math.round(Math.max(MIN, hh));
      }
      requestRender();
      RR.renderInspector();
      return;
    }

    if (drag.mode === 'band') {
      drag.cur = w;
      showBand(drag.start, w);
      const x1 = Math.min(drag.start.x, w.x), x2 = Math.max(drag.start.x, w.x);
      const y1 = Math.min(drag.start.y, w.y), y2 = Math.max(drag.start.y, w.y);
      const next = new Set(drag.additive ? drag.base : []);
      R.state.plan.items.forEach(it => {
        const m = R.metrics(it);
        if (it.x < x2 && it.x + m.w > x1 && it.y < y2 && it.y + m.h > y1) next.add('item:' + it.id);
      });
      /* Ver1.28b: also rubber-band cables by their routed polyline. */
      if (R.state.ui.showCables) {
        R.state.plan.cables.forEach(c => {
          if (ptsHitRect(RR.cablePts(c), x1, y1, x2, y2)) next.add('cable:' + c.id);
        });
      }
      ui.sel = next;
      requestRender();
      RR.renderStatus();
      return;
    }

    if (drag.mode === 'zone-draw') {
      drag.cur = w;
      showBand(drag.start, w);
      return;
    }
  });

  stage.addEventListener('pointerup', function (ev) {
    if (!drag) return;
    const d = drag;
    drag = null;
    stage.classList.remove('panning');
    hideBand();

    if (d.mode === 'cable') {
      const from = ui.pendingCable;
      const target = ui.snapCandidate;
      if (target && from) {
        finishCable(target);
      } else if (!d.moved) {
        /* released without moving → stay in click-click mode */
        if (from) toast(t('已选中该端口，再点击一个可连接的端口完成连线'));
        } else {
          const ev2 = evaluateSnap(ui.cursor, from);
          const drop = { x: ui.cursor.x, y: ui.cursor.y };
          ui.pendingCable = null;
          ui.snapCandidate = null;
          ui.rejectPort = null;
          RR.renderCanvas();
          RR.renderStatus();
          if (ev2.reject) {
            restorePickup();
            toast(t('无法连接：') + ev2.reason);
          } else if (from) {
            /* released on empty canvas → suggest gear that would connect here;
               a picked-up cable is restored if the dialog is dismissed */
            openReco(from, drop);
          }
        }
      return;
    }

    if (d.mode === 'move' || d.mode === 'zone-move' || d.mode === 'zone-resize' || d.mode === 'label-move' || d.mode === 'cable-bend' ||
        d.mode === 'cable-group-move' || d.mode === 'cable-group-bend' ||
        d.mode === 'underlay-move' || d.mode === 'underlay-resize') {
      endEdit(d.before);
      RR.renderPanels();
    }

    if (d.mode === 'band') RR.renderPanels();

    if (d.mode === 'zone-draw') {
      const x = Math.min(d.start.x, d.cur.x), y = Math.min(d.start.y, d.cur.y);
      const w = Math.abs(d.cur.x - d.start.x), h = Math.abs(d.cur.y - d.start.y);
      if (w > 24 && h > 24) {
        R.state.plan.zones.push({
          id: R.uid(), x: Math.round(x), y: Math.round(y),
          w: Math.round(w), h: Math.round(h), label: 'ZONE', color: '#22c55e'
        });
        R.sel.set('zone', R.state.plan.zones[R.state.plan.zones.length - 1].id);
        endEdit(d.before);
        setTool('select');
        RR.renderAll();
      } else {
        RR.renderCanvas();
      }
      return;
    }

    if (d.mode === 'pan') RR.renderCanvas();
  });

  stage.addEventListener('dblclick', function (ev) {
    const cableEl = ev.target.closest('.cable-hit');
    if (cableEl) {
      R.deleteCable(cableEl.dataset.id);
      RR.renderAll();
      toast(t('已删除该线缆'));
      return;
    }
    const nodeEl = ev.target.closest('.node');
    if (nodeEl) {
      /* Ver1.25c: the pointerdown double-tap detector is the primary rename
         path (native dblclick is often dropped after pointer capture + canvas
         rebuild). Skip here if it just fired, to avoid opening the input twice;
         otherwise keep this as a fallback for hosts that do emit dblclick. */
      if (Date.now() - lastRenameAt < 800) return;
      R.sel.set('item', nodeEl.dataset.id);
      switchTab('inspector');
      RR.renderAll();
      beginNodeRename(nodeEl.dataset.id);
      return;
    }
    /* Ver1.28b: zone double-click fallback (pointerdown detector is primary). */
    const zoneEl2 = ev.target.closest('.zone');
    if (zoneEl2) {
      if (Date.now() - lastZoneEditAt < 800) return;
      R.sel.set('zone', zoneEl2.dataset.id);
      beginZoneEdit(zoneEl2.dataset.id);
    }
  });

  /* Ver1.25c in-place device rename: ALWAYS edits the LABEL ("label").
     An absolutely-positioned <input> is laid over the node's title on the
     stage; commit on Enter/blur, cancel on Esc. Keydown is swallowed so the
     global shortcuts never fire while typing. */
  let renameInput = null;
  function beginNodeRename(itemId) {
    const it = R.itemById(itemId);
    if (!it) return;
    if (renameInput) { try { renameInput.blur(); } catch (e) { console.warn('[Archer] ignored error', e); } }
    /* Ver1.25c: the double-tap editor edits the label. Prefill from the
       visible title (label || name) so what-you-see is what-you-edit: a device
       with no label shows its name, and editing installs that text as label. */
    const field = 'label';
    const initial = (it.label || it.name) || '';
    const nodeEl = stage.querySelector('.node[data-id="' + itemId + '"]');
    const rectEl = nodeEl && nodeEl.querySelector('rect');
    const sr = stage.getBoundingClientRect();
    let left, top, width;
    if (rectEl) {
      const br = rectEl.getBoundingClientRect();
      left = br.left - sr.left + 8;
      top = br.top - sr.top + 4;
      width = Math.max(96, br.width - 16);
    } else {
      left = Math.max(8, sr.width / 2 - 80);
      top = 12;
      width = 160;
    }
    const inp = document.createElement('input');
    inp.className = 'node-rename-input';
    inp.type = 'text';
    /* Ver1.25c: prefill from visible title; commit edits to label. */
    inp.value = initial;
    inp.setAttribute('data-i18n-title', '点击可重命名');
    inp.style.left = left + 'px';
    inp.style.top = top + 'px';
    inp.style.width = width + 'px';
    let settled = false;
    const finish = (commit) => {
      if (settled) return;
      settled = true;
      const val = inp.value;
      /* Compare against the prefilled title, not it.label: a label-less device
         prefilled from name must not gain a label on a no-op Enter. */
      if (commit && val !== initial) {
        R.pushHistory();
        it[field] = val;
        R.save();
        RR.renderAll();
      }
      if (renameInput === inp) renameInput = null;
      if (inp.parentNode) inp.parentNode.removeChild(inp);
    };
    inp.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    inp.addEventListener('blur', function () { finish(true); });
    stage.appendChild(inp);
    renameInput = inp;
    inp.focus();
    try { inp.select(); } catch (e) { console.warn('[Archer] ignored error', e); }
  }

  /* Ver1.28b: double-tap a background frame → edit its title and note in a
     small floating panel anchored to the zone on canvas. */
  let zoneEditPanel = null;
  function beginZoneEdit(zoneId) {
    const z = R.state.plan.zones.find(x => x.id === zoneId);
    if (!z) return;
    if (zoneEditPanel) { try { zoneEditPanel.done(false); } catch (e) { console.warn('[Archer] ignored error', e); } }
    const zoneEl = stage.querySelector('.zone[data-id="' + zoneId + '"] rect');
    const sr = stage.getBoundingClientRect();
    let left = Math.max(8, sr.width / 2 - 130), top = 12;
    if (zoneEl) {
      const br = zoneEl.getBoundingClientRect();
      left = Math.min(Math.max(8, br.left - sr.left + 8), Math.max(8, sr.width - 268));
      top = Math.max(8, br.top - sr.top + 6);
    }
    const panel = document.createElement('div');
    panel.className = 'zone-edit-panel';
    panel.style.left = left + 'px';
    panel.style.top = top + 'px';
    panel.innerHTML =
      '<label>' + t('标题') + '</label>' +
      '<input class="zet-title" type="text" value="' + RR.esc(z.label || '') + '" placeholder="ZONE">' +
      '<label>' + t('备注') + '</label>' +
      '<textarea class="zet-notes" rows="3" placeholder="' + t('此区域说明…') + '">' + RR.esc(z.notes || '') + '</textarea>' +
      '<div class="zet-actions"><button class="btn sm ghost zet-cancel">' + t('取消') + '</button>' +
      '<button class="btn sm zet-ok">' + t('保存') + '</button></div>';
    let settled = false;
    const done = (commit) => {
      if (settled) return;
      settled = true;
      const title = panel.querySelector('.zet-title').value.trim();
      const notes = panel.querySelector('.zet-notes').value;
      if (commit && (title !== (z.label || '') || notes !== (z.notes || ''))) {
        R.pushHistory();
        z.label = title || 'ZONE';
        z.notes = notes;
        R.save();
        RR.renderAll();
      }
      if (zoneEditPanel === panel) zoneEditPanel = null;
      if (panel.parentNode) panel.parentNode.removeChild(panel);
    };
    panel.done = done;
    panel.querySelector('.zet-ok').addEventListener('click', () => done(true));
    panel.querySelector('.zet-cancel').addEventListener('click', () => done(false));
    panel.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); done(true); }
      else if (e.key === 'Escape') { e.preventDefault(); done(false); }
    });
    stage.appendChild(panel);
    zoneEditPanel = panel;
    const titleInp = panel.querySelector('.zet-title');
    titleInp.focus();
    try { titleInp.select(); } catch (e) { console.warn('[Archer] ignored error', e); }
  }

  /* V1.77 (from V1.71fang): swallow the browser's middle-click autoscroll on
     the canvas so the middle button only ever means "pan". */
  stage.addEventListener('mousedown', function (ev) {
    if (ev.button === 1) ev.preventDefault();
  });
  stage.addEventListener('auxclick', function (ev) {
    if (ev.button === 1) ev.preventDefault();
  });

  stage.addEventListener('wheel', function (ev) {
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
    zoomAt(factor, ev.clientX, ev.clientY);
  }, { passive: false });

  /* Ver1.22: toggle the "preview effects" mode — every cable then shows the
     output→input flow animation at once. Session-only, no history/export. */
  function toggleFlowPreview() {
    R.state.ui.flowPreview = !R.state.ui.flowPreview;
    RR.renderAll();
    toast(t(R.state.ui.flowPreview
      ? '预览效果：所有线缆显示 output→input 粒子流光'
      : '已退出预览效果'));
  }

  /* Ver1.22: rows appended to every context menu so both commands are
     reachable no matter what the right-click landed on. */
  function ctxGlobalRows() {
    return [
      { label: t('自动布局'), act: () => autoLayout() },
      { label: R.state.ui.flowPreview ? t('退出预览效果') : t('预览效果'), act: toggleFlowPreview }
    ];
  }

  stage.addEventListener('contextmenu', function (ev) {
    ev.preventDefault();
    const nodeEl = ev.target.closest('.node');
    const cableEl = ev.target.closest('.cable-hit') || ev.target.closest('.cable-handle');
    if (nodeEl) {
      R.sel.set('item', nodeEl.dataset.id);
      RR.renderAll();
      openCtx(ev.clientX, ev.clientY, [
        { label: t('编辑器材'), act: () => { switchTab('inspector'); } },
        { label: t('复制一份'), act: () => duplicateSelection() },
        { label: t('删除'), act: () => { if (R.removeSelection()) RR.renderAll(); } }
      ].concat(ctxGlobalRows()));
    } else if (cableEl) {
      R.sel.set('cable', cableEl.dataset.id);
      RR.renderAll();
      openCtx(ev.clientX, ev.clientY, [
        { label: t('编辑线缆'), act: () => { switchTab('inspector'); } },
        { label: t('重置走线'), act: () => {
          const c = R.state.plan.cables.find(x => x.id === cableEl.dataset.id);
          if (c) { R.pushHistory(); c.wp = null; c.manual = false; R.save(); RR.renderAll(); }
        } },
        { label: t('删除线缆'), act: () => { R.deleteCable(cableEl.dataset.id); RR.renderAll(); } }
      ].concat(ctxGlobalRows()));
    } else {
      openCtx(ev.clientX, ev.clientY, [
        { label: t('添加器材…'), act: openGearModal },
        { label: t('适配视图'), act: () => EX.fitView() }
      ].concat(ctxGlobalRows()));
    }
  });

  /* ---------------- context menu ---------------- */

  const ctxEl = document.getElementById('ctxMenu');

  function openCtx(x, y, rows) {
    ctxEl.innerHTML = rows.map((r, i) => '<button data-i="' + i + '">' + r.label + '</button>').join('');
    ctxEl.style.left = x + 'px';
    ctxEl.style.top = y + 'px';
    ctxEl.classList.add('open');
    ctxEl._rows = rows;
  }

  function hideCtx() { ctxEl.classList.remove('open'); }

  ctxEl.addEventListener('click', function (ev) {
    const b = ev.target.closest('button');
    if (!b || !ctxEl._rows) return;
    const row = ctxEl._rows[Number(b.dataset.i)];
    hideCtx();
    if (row) row.act();
  });

  document.addEventListener('pointerdown', function (ev) {
    if (!ctxEl.contains(ev.target)) hideCtx();
  });

  /* ---------------- library panel ---------------- */

  const libSearch = document.getElementById('libSearch');
  const libScope = document.getElementById('libScope');
  const COLLAPSE_KEY = 'rigdeck.lib.collapsed';
  let collapsed = loadCollapsed();

  function loadCollapsed() {
    try {
      const raw = localStorage.getItem(COLLAPSE_KEY);
      if (raw) {
        const set = new Set(JSON.parse(raw));
        /* drop keys that no longer exist (library was replaced in V1.1) */
        const live = new Set(D.LIBRARY.map(g => g.group).concat(['我的器材']));
        let touched = false;
        [...set].forEach(k => { if (!live.has(k)) { set.delete(k); touched = true; } });
        if (touched) localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...set]));
        /* a huge catalogue must never start fully expanded — if no live key
           is expanded, collapse all community groups by default */
        const anyLive = [...set].some(k => live.has(k) && k !== '我的器材');
        if (!anyLive) D.LIBRARY.forEach(g => set.add(g.group));
        return set;
      }
    } catch (e) { console.warn('[Archer] ignored error', e); }
    /* first run: everything collapsed (community library is 12k items) */
    return new Set(D.LIBRARY.map(g => g.group));
  }

  function saveCollapsed() {
    try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...collapsed])); } catch (e) { console.warn('[Archer] ignored error', e); }
  }

  function gearMatches(g, q) {
    if (!q) return true;
    const hay = (g.name + ' ' + (g.maker || '') + ' ' + (g.category || '') + ' ' + (g.group || '')).toLowerCase();
    return q.split(/\s+/).filter(Boolean).every(t => hay.indexOf(t) >= 0);
  }

  const LIB_SEARCH_CAP = 400;   /* community library is huge — cap rendered matches */

  function libItemHtml(it) {
    const ins = it.ports.filter(p => p.d === 'in').length;
    const outs = it.ports.filter(p => p.d === 'out').length;
    return '<div class="lib-item" data-gid="' + RR.esc(it.gid || '') + '" data-name="' + RR.esc(it.name) + '" title="' + t('拖入画布，或单击添加') + '">' +
      '<i class="lib-swatch" style="background:' + it.color + '"></i>' +
      '<div style="flex:1;min-width:0"><div class="nm">' + RR.esc(it.name) + '</div>' +
      '<div class="sub">' + [RR.esc(it.maker || ''), (it.weight ? it.weight + 'kg' : ''), ins + 'in/' + outs + 'out']
        .filter(Boolean).join(' · ') + '</div></div></div>';
  }

  /* Body of a community group is rendered lazily (only when expanded) so the
     12k-item catalogue never hits the DOM in one shot. */
  function libGroupBody(g) {
    return '<div class="lib-body">' + g.items.map(libItemHtml).join('') + '</div>';
  }

  function renderLibrary() {
    const host = document.getElementById('library');
    const q = (libSearch.value || '').trim().toLowerCase();
    const scope = libScope.value;
    const mine = R.userGear();
    const parts = [];
    let shown = 0;
    let capped = false;

    if (scope !== 'mine') {
      D.LIBRARY.forEach(function (g) {
        if (capped) return;                    /* enough rendered already */
        if (q) {
          const items = g.items.filter(it => gearMatches(it, q));
          if (!items.length) return;
          shown += items.length;
          let slice = items;
          if (shown > LIB_SEARCH_CAP) {
            slice = items.slice(0, LIB_SEARCH_CAP - (shown - items.length));
            capped = true;
          }
          parts.push('<div class="lib-group" data-group="' + RR.esc(g.group) + '">' +
            '<h4 data-group="' + RR.esc(g.group) + '">' +
            '<i class="chev">▾</i>' + RR.esc(t(g.label || g.group)) +
            ' <em>' + items.length + '</em></h4>' +
            '<div class="lib-body">' + slice.map(libItemHtml).join('') + '</div></div>');
          if (capped) return;
        } else {
          /* unfiltered: header only when collapsed; body only when expanded */
          const isCollapsed = collapsed.has(g.group);
          shown += g.items.length;
          parts.push('<div class="lib-group' + (isCollapsed ? ' collapsed' : '') + '" data-group="' + RR.esc(g.group) + '">' +
            '<h4 data-group="' + RR.esc(g.group) + '">' +
            '<i class="chev">▾</i>' + RR.esc(t(g.label || g.group)) +
            ' <em>' + g.items.length + '</em></h4>' +
            (isCollapsed ? '<div class="lib-body"></div>' : libGroupBody(g)) +
            '</div>');
        }
      });
    }

    if (mine.length && scope !== 'all') {
      const items = mine.filter(it => gearMatches(it, q));
      shown += items.length;
      const ck = '我的器材';
      const isCollapsed = !q && collapsed.has(ck);
      parts.push('<div class="lib-group mine-group' + (isCollapsed ? ' collapsed' : '') + '">' +
        '<h4 data-group="' + ck + '"><i class="chev">▾</i>' + t(ck) +
        ' <em>' + items.length + '</em></h4><div class="lib-body">' +
        (items.length ? items.map(it =>
          '<div class="lib-item mine" data-mine="' + it.id + '" data-name="' + RR.esc(it.name) + '">' +
          '<i class="lib-swatch" style="background:' + (it.color || '#8fa1b3') + '"></i>' +
          '<div style="flex:1;min-width:0"><div class="nm">' + RR.esc(it.name) + '</div>' +
          '<div class="sub">' + RR.esc(it.maker || t('自建')) + '</div></div></div>').join('')
          : '<div class="lib-empty">' + t('还没有自建器材') + '</div>') +
        '</div></div>');
    }

    const keep = host.scrollTop;
    const meta = document.getElementById('libMeta');
    if (meta) {
      meta.textContent = q
        ? t('匹配 {0} 件', shown) + (capped ? t('（显示前 {0} 件）', LIB_SEARCH_CAP) : '')
        : t('{0} 类 · {1} 件器材', D.LIBRARY.length, D.allGear().length);
    }

    host.innerHTML = parts.length ? parts.join('')
      : '<div class="lib-empty">' + t('没有匹配的器材') + '</div>';
    host.scrollTop = keep;
  }

  document.getElementById('library').addEventListener('click', function (ev) {
    const h = ev.target.closest('h4[data-group]');
    if (!h) return;                      /* row clicks add via the pointer handler above */
    const g = h.dataset.group;
    if (collapsed.has(g)) collapsed.delete(g); else collapsed.add(g);
    saveCollapsed();
    /* toggle in place so the list keeps its scroll position */
    const box = h.closest('.lib-group');
    if (box) {
      box.classList.toggle('collapsed', collapsed.has(g));
      /* lazy fill: a community group's rows are only rendered on first expand */
      const body = box.querySelector('.lib-body');
      if (body && !collapsed.has(g) && !body.children.length) {
        const grp = D.LIBRARY.find(x => x.group === g);
        if (grp) body.innerHTML = grp.items.map(libItemHtml).join('');
      }
    }
  });

  document.getElementById('libToggleAll').addEventListener('click', function () {
    const groups = D.LIBRARY.map(g => g.group).concat(['我的器材']);
    const allCollapsed = groups.every(g => collapsed.has(g));
    if (allCollapsed) collapsed.clear();
    else groups.forEach(g => collapsed.add(g));
    saveCollapsed();
    renderLibrary();
    toast(t(allCollapsed ? '已展开全部分类' : '已收起全部分类'));
  });

  /* search + scope filter */
  let libTimer = 0;
  libSearch.addEventListener('input', function () {
    clearTimeout(libTimer);
    libTimer = setTimeout(renderLibrary, 110);
  });
  libSearch.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') { libSearch.value = ''; renderLibrary(); }
  });
  libScope.addEventListener('change', renderLibrary);

  function findTemplate(name, gid) {
    if (gid && D.findGearById) { const byId = D.findGearById(gid); if (byId) return byId; }
    for (const g of D.LIBRARY) for (const it of g.items) if (it.gid === gid) return it;
    for (const g of D.LIBRARY) for (const it of g.items) if (it.name === name) return it;
    const m = R.userGear().find(x => x.name === name);
    return m || null;
  }

  document.getElementById('library').addEventListener('pointerdown', function (ev) {
    const row = ev.target.closest('.lib-item');
    if (!row) return;
    const tpl = row.dataset.mine
      ? R.userGear().find(x => x.id === row.dataset.mine)
      : findTemplate(row.dataset.name, row.dataset.gid);
    if (!tpl) return;
    ev.preventDefault();

    const ghost = document.createElement('div');
    ghost.textContent = tpl.name;
    ghost.style.cssText = 'position:fixed;pointer-events:none;z-index:80;background:#16202b;border:1px solid #35d0ba;' +
      'color:#e6edf3;padding:5px 10px;border-radius:6px;font-size:12px;transform:translate(-50%,-50%)';
    document.body.appendChild(ghost);

    let moved = false;
    libDrag = { name: tpl.name, moved: false };

    const move = (e) => {
      if (!moved && (Math.abs(e.clientX - ev.clientX) > 4 || Math.abs(e.clientY - ev.clientY) > 4)) {
        moved = true;
        libDrag.moved = true;
      }
      ghost.style.left = e.clientX + 'px';
      ghost.style.top = e.clientY + 'px';
    };

    const up = (e) => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      ghost.remove();
      libDrag = null;
      const r = stage.getBoundingClientRect();
      const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      const w = toWorld(e);
      const at = inside
        ? { x: w.x - R.NODE_W / 2, y: w.y - 30 }
        : centerOfStage();
      /* Ver1.2: dropping onto a cable splices the device into the run.
         The cursor world point (w.x,w.y) is the drop centre. */
      addGearToPlan(tpl, at.x, at.y, inside ? { x: w.x, y: w.y } : null);
      void moved;
    };

    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    move(ev);
  });

  function centerOfStage() {
    const r = stage.getBoundingClientRect();
    const w = { x: (r.width / 2 - ui.panX) / ui.zoom, y: (r.height / 2 - ui.panY) / ui.zoom };
    const n = R.state.plan.items.length;
    return { x: w.x - R.NODE_W / 2 + (n % 5) * 18, y: w.y - 40 + (n % 5) * 14 };
  }

  function addGearToPlan(tpl, x, y, centre) {
    /* Ver1.2: dropping a device onto an existing cable splices it into the
       run (A→B becomes A→device→B). Falls back to a plain drop otherwise. */
    if (centre) {
      const res = R.insertOnCable(tpl, centre.x, centre.y);
      if (res.ok) {
        RR.renderAll();
        toast(t('设备已放入连线并自动连接：{0}', tpl.name));
        return res.item;
      }
    }
    R.addItemFromTemplate(tpl, x, y);
    RR.renderAll();
    toast(t('{0} 已加入计划', tpl.name));
  }

  /* ---------------- add gear modal ---------------- */

  const gearModal = document.getElementById('gearModal');
  const gmSearch = document.getElementById('gmSearch');
  const gmCat = document.getElementById('gmCat');

  function fillCats() {
    gmCat.innerHTML = '<option value="">' + t('全部分类') + '</option>';
    D.LIBRARY.forEach(g => {
      const o = document.createElement('option');
      o.value = g.group;
      o.textContent = t(g.label || g.group);
      gmCat.appendChild(o);
    });
  }
  fillCats();

  function gearCard(g, mine) {
    const ins = (g.ports || []).filter(p => (p.d || p.dir) === 'in').length;
    const outs = (g.ports || []).filter(p => (p.d || p.dir) === 'out').length;
    return '<div class="gear-card">' +
      '<i class="lib-swatch" style="background:' + (g.color || '#8fa1b3') + '"></i>' +
      '<div class="gc-main"><div class="gc-nm">' + RR.esc(g.name) + '</div>' +
      '<div class="gc-sub">' + [RR.esc(g.maker || ''), escAttr(t(g.category || '')), ins + 'in/' + outs + 'out',
        (g.weight ? g.weight + 'kg' : ''), (mine ? t('我的') : '')].filter(Boolean).join(' · ') + '</div></div>' +
      '<button class="gc-add" data-add="' + RR.esc(g.name) + '" data-gid="' + RR.esc(g.gid || '') + '" data-mine="' + (mine ? g.id : '') + '">Add</button>' +
      '</div>';
  }

  function escAttr(s) { return RR.esc(s); }

  function renderGearList() {
    const host = document.getElementById('gmList');
    const q = (gmSearch.value || '').trim().toLowerCase();
    const cat = gmCat.value;
    const searching = !!q;
    const parts = [];
    let total = 0;
    let capped = false;

    const section = (name, cards, key, allCount) => {
      const isCollapsed = !searching && collapsed.has(key);
      total += allCount != null ? allCount : cards.length;
      return '<section class="gm-group' + (isCollapsed ? ' collapsed' : '') + '">' +
        '<h4 data-gmgroup="' + RR.esc(key) + '"><i class="chev">▾</i>' + RR.esc(name) +
        ' <em>' + (allCount != null ? allCount : cards.length) + '</em></h4>' +
        '<div class="gm-cards">' + (isCollapsed ? '' : cards.join('')) + '</div></section>';
    };

    const mine = R.userGear().filter(g => !cat && gearMatches(g, q));
    if (mine.length) parts.push(section(t('我的器材'), mine.map(g => gearCard(g, true)), '我的器材'));

    D.LIBRARY.forEach(grp => {
      if (capped) return;
      if (cat && grp.group !== cat) return;
      if (searching) {
        const items = grp.items.filter(it => gearMatches(it, q));
        if (!items.length) return;
        let slice = items;
        if (total + items.length > LIB_SEARCH_CAP) {
          slice = items.slice(0, Math.max(0, LIB_SEARCH_CAP - total));
          capped = true;
        }
        parts.push(section(t(grp.label || grp.group), slice.map(it => gearCard(it, false)), grp.group, items.length));
      } else {
        /* unfiltered: only render cards for expanded groups (lazy) */
        const isCollapsed = collapsed.has(grp.group);
        parts.push(section(t(grp.label || grp.group),
          isCollapsed ? [] : grp.items.map(it => gearCard(it, false)), grp.group));
      }
    });

    if (capped) {
      parts.push('<div class="lib-empty">' + t('匹配结果过多，仅显示前 {0} 件，请用更精确的搜索词', LIB_SEARCH_CAP) + '</div>');
    }

    const keep = host.scrollTop;
    host.innerHTML = total ? parts.join('') : '<div class="lib-empty">' + t('没有匹配的器材') + '</div>';
    host.scrollTop = keep;
  }

  document.getElementById('gmList').addEventListener('click', function (ev) {
    const h = ev.target.closest('h4[data-gmgroup]');
    if (!h) return;
    const key = h.dataset.gmgroup;
    if (collapsed.has(key)) collapsed.delete(key); else collapsed.add(key);
    saveCollapsed();
    const box = h.closest('.gm-group');
    if (box) {
      box.classList.toggle('collapsed', collapsed.has(key));
      /* lazy fill: cards of a community group are rendered on first expand */
      const cards = box.querySelector('.gm-cards');
      if (cards && !collapsed.has(key) && !cards.children.length) {
        const grp = D.LIBRARY.find(x => x.group === key);
        if (grp) cards.innerHTML = grp.items.map(it => gearCard(it, false)).join('');
      }
    }
  });

  gearModal.addEventListener('click', function (ev) {
    const btn = ev.target.closest('[data-add]');
    if (!btn) return;
    const tpl = btn.dataset.mine
      ? R.userGear().find(x => x.id === btn.dataset.mine)
      : findTemplate(btn.dataset.add, btn.dataset.gid);
    if (!tpl) return;
    const at = centerOfStage();
    addGearToPlan(tpl, at.x, at.y);
  });

  gmSearch.addEventListener('input', renderGearList);
  gmCat.addEventListener('change', renderGearList);

  function openGearModal(tab) {
    gearModal.classList.add('open');
    const build = tab === 'build';
    document.getElementById('gmTabCommunity').classList.toggle('on', !build);
    document.getElementById('gmTabBuild').classList.toggle('on', build);
    document.getElementById('gmCommunity').hidden = build;
    document.getElementById('gmBuild').hidden = !build;
    renderGearList();
    renderBuilder();
    if (global.RDGearLib) builderStats();
    if (!build) gmSearch.focus();
  }

  document.getElementById('gmClose').addEventListener('click', () => gearModal.classList.remove('open'));
  gearModal.addEventListener('click', (ev) => { if (ev.target === gearModal) gearModal.classList.remove('open'); });

  document.getElementById('gmTabCommunity').addEventListener('click', function () {
    this.classList.add('on');
    document.getElementById('gmTabBuild').classList.remove('on');
    document.getElementById('gmCommunity').hidden = false;
    document.getElementById('gmBuild').hidden = true;
  });

  document.getElementById('gmTabBuild').addEventListener('click', function () {
    this.classList.add('on');
    document.getElementById('gmTabCommunity').classList.remove('on');
    document.getElementById('gmCommunity').hidden = true;
    document.getElementById('gmBuild').hidden = false;
    renderBuilder();
  });

  /* ---------------- gear builder ---------------- */

  const builder = {
    ins: [{ n: 'HDMI In 1', s: 'hdmi' }],
    outs: [{ n: 'HDMI Out 1', s: 'hdmi' }]
  };

  function bumpName(name) {
    const m = name.match(/^(.*?)(\d+)\s*$/);
    if (!m) return name + ' 2';
    return m[1] + (Number(m[2]) + 1);
  }

  function portRowHtml(p, i, kind) {
    return '<div class="port-row">' +
      '<input data-pb-name="' + kind + ':' + i + '" value="' + RR.esc(p.n) + '">' +
      '<select data-pb-type="' + kind + ':' + i + '">' +
      D.SIGNAL_KEYS.map(k => '<option value="' + k + '"' + (k === p.s ? ' selected' : '') + '>' +
        RR.sigLabel(k) + '</option>').join('') + '</select>' +
      '<button class="port-del" data-pb-del="' + kind + ':' + i + '">×</button>' +
      '</div>';
  }

  function renderBuilder() {
    document.getElementById('bIns').innerHTML = builder.ins.map((p, i) => portRowHtml(p, i, 'in')).join('');
    document.getElementById('bOuts').innerHTML = builder.outs.map((p, i) => portRowHtml(p, i, 'out')).join('');
    renderBuilderPreview();
  }

  function renderBuilderPreview() {
    const host = document.getElementById('bPreview');
    const name = document.getElementById('bName').value || 'New gear';
    const maker = document.getElementById('bMaker').value || '';
    const ins = builder.ins, outs = builder.outs;
    const w = 220, h = 108;
    const dots = [];
    ins.forEach((p, i) => {
      const x = 20 + i * ((w - 40) / Math.max(ins.length, 1));
      dots.push('<circle cx="' + x + '" cy="16" r="4" fill="' + RR.sigColor(p.s) + '"/>' +
        '<text x="' + x + '" y="30" text-anchor="middle" font-size="7.5" fill="#8fa1b3">' +
        RR.esc((p.n || '').slice(0, 9)) + '</text>');
    });
    outs.forEach((p, i) => {
      const x = 20 + i * ((w - 40) / Math.max(outs.length, 1));
      dots.push('<circle cx="' + x + '" cy="' + (h - 16) + '" r="4" fill="' + RR.sigColor(p.s) + '"/>' +
        '<text x="' + x + '" y="' + (h - 24) + '" text-anchor="middle" font-size="7.5" fill="#8fa1b3">' +
        RR.esc((p.n || '').slice(0, 9)) + '</text>');
    });
    host.innerHTML = '<svg width="' + (w + 20) + '" height="' + (h + 20) + '" viewBox="-10 -10 ' + (w + 20) + ' ' + (h + 20) + '">' +
      '<rect x="0" y="0" width="' + w + '" height="' + h + '" rx="9" fill="#16202b" stroke="#2b3b4d"/>' +
      '<rect x="0" y="6" width="3" height="' + (h - 12) + '" rx="1.5" fill="#35d0ba"/>' +
      '<text x="14" y="52" font-size="12" font-weight="600" fill="#e6edf3">' + RR.esc(name.slice(0, 24)) + '</text>' +
      '<text x="14" y="66" font-size="8.5" fill="#5e7183">' + RR.esc(maker.slice(0, 26)) + '</text>' +
      dots.join('') + '</svg>';
  }

  document.getElementById('gmBuild').addEventListener('input', function (ev) {
    const t = ev.target;
    if (t.dataset.pbName) {
      const [kind, i] = t.dataset.pbName.split(':');
      (kind === 'in' ? builder.ins : builder.outs)[Number(i)].n = t.value;
      renderBuilderPreview();
    }
    if (t.dataset.pbType) {
      const [kind, i] = t.dataset.pbType.split(':');
      (kind === 'in' ? builder.ins : builder.outs)[Number(i)].s = t.value;
      renderBuilderPreview();
    }
    if (t.id === 'bName' || t.id === 'bMaker') renderBuilderPreview();
  });

  document.getElementById('gmBuild').addEventListener('change', function (ev) {
    const t = ev.target;
    if (t.dataset.pbType) {
      const [kind, i] = t.dataset.pbType.split(':');
      (kind === 'in' ? builder.ins : builder.outs)[Number(i)].s = t.value;
      renderBuilderPreview();
    }
  });

  document.getElementById('gmBuild').addEventListener('click', function (ev) {
    const del = ev.target.closest('[data-pb-del]');
    if (del) {
      const [kind, i] = del.dataset.pbDel.split(':');
      const arr = kind === 'in' ? builder.ins : builder.outs;
      arr.splice(Number(i), 1);
      renderBuilder();
    }
  });

  document.getElementById('bAddIn').addEventListener('click', function () {
    const last = builder.ins[builder.ins.length - 1];
    builder.ins.push(last ? { n: bumpName(last.n), s: last.s } : { n: 'In 1', s: 'sdi' });
    renderBuilder();
  });

  document.getElementById('bAddOut').addEventListener('click', function () {
    const last = builder.outs[builder.outs.length - 1];
    builder.outs.push(last ? { n: bumpName(last.n), s: last.s } : { n: 'Out 1', s: 'sdi' });
    renderBuilder();
  });

  function collectBuilder() {
    const name = document.getElementById('bName').value.trim();
    if (!name) { toast(t('请填写器材名称')); return null; }
    const all = builder.ins.map(p => ({ n: p.n, s: p.s, d: 'in' }))
      .concat(builder.outs.map(p => ({ n: p.n, s: p.s, d: 'out' })));
    if (!all.length) { toast(t('至少添加一个端口')); return null; }
    const numOrNull = (id) => {
      const v = (document.getElementById(id) || {}).value;
      return (v === '' || v === undefined || v === null) ? null : (Number(v) || 0);
    };
    const rawWatts = (document.getElementById('bWatts') || {}).value;
    return {
      name: name,
      maker: document.getElementById('bMaker').value.trim() || t('自定义'),
      category: document.getElementById('bCat').value.trim() || '我的器材',
      weight: Number(document.getElementById('bWeight').value) || 0,
      ru: Number(document.getElementById('bRu') ? document.getElementById('bRu').value : 0) || 0,
      /* blank watts = "unknown, editable" — never invent a number */
      watts: (rawWatts === '' || rawWatts === undefined) ? null : Number(rawWatts),
      powerSource: (rawWatts === '' || rawWatts === undefined)
        ? { kind: 'unknown', url: '', note: '' }
        : { kind: 'user', url: '', note: '用户手动填写' },
      rentalPrice: numOrNull('bRental'),
      purchasePrice: numOrNull('bPurchase'),
      homepage: '',
      color: '#35d0ba',
      ports: all
    };
  }

  document.getElementById('bSave').addEventListener('click', function () {
    const tpl = collectBuilder();
    if (!tpl) return;
    global.RDGearLib.saveRecord(tpl);
    const at = centerOfStage();
    addGearToPlan(tpl, at.x, at.y);
    gearModal.classList.remove('open');
    renderLibrary();
  });

  document.getElementById('bSaveOnly').addEventListener('click', function () {
    const tpl = collectBuilder();
    if (!tpl) return;
    global.RDGearLib.saveRecord(tpl);   /* localStorage + portable JSON file */
    renderLibrary();
    toast(t('已保存到我的器材'));
  });

  /* ---------------- inspector bindings ---------------- */

  const inspector = document.getElementById('inspector');

  inspector.addEventListener('focusin', function () { pendingBefore = beginEdit(); });
  inspector.addEventListener('focusout', function () {
    if (pendingBefore) { endEdit(pendingBefore); pendingBefore = null; RR.renderStatus(); }
  });

  inspector.addEventListener('input', function (ev) {
    const t = ev.target;
    const plan = R.state.plan;
    const one = R.sel.parse()[0];

    if (t.dataset.plan) {
      const k = t.dataset.plan;
      plan[k] = t.value;
      if (k === 'name') document.getElementById('planName').value = t.value;
      if (k === 'status') R.setStatus(plan.id, t.value);
      R.save();
      return;
    }
    if (!one) return;

    /* V1.73: custom columns (NOTES1, NOTES2, ... or renamed) are edited here
       and immediately mirrored into the grouped list rows / CSV values. */
    if (t.dataset.itemcol) {
      R.setItemCol(one.id, t.dataset.itemcol, t.value);
      return;
    }

    if (t.dataset.item) {
      const it = R.itemById(one.id);
      if (!it) return;
      const k = t.dataset.item;
      if (k === 'watts') {
        /* empty = unknown (editable); a typed number is flagged as user data */
        if (t.value === '') {
          it.watts = null;
          it.powerSource = { kind: 'unknown', url: '', note: '' };
        } else {
          it.watts = Number(t.value) || 0;
          it.powerSource = { kind: 'user', url: '', note: '用户手动填写' };
        }
      } else if (k === 'rentalPrice' || k === 'purchasePrice') {
        it[k] = t.value === '' ? null : (Number(t.value) || 0);
      } else {
        it[k] = (k === 'weight' || k === 'ru') ? Number(t.value) : t.value;
      }
      R.save();
      RR.renderCanvas();
      /* Ver1.24: NEVER rebuild the inspector while typing — doing so
         replaces the focused <input> and the user can only type one
         character. Refresh the readouts only; the DOM already shows what
         was typed. For a name change, sync the label field's placeholder in
         place (no rebuild) so its hint tracks the new equipment name. */
      if (k === 'name') {
        const labelInput = inspector.querySelector('[data-item="label"]');
        if (labelInput) labelInput.placeholder = it.name;
      }
      RR.renderPack();
      RR.renderStatus();
      return;
    }
    if (t.dataset.cable) {
      const c = plan.cables.find(x => x.id === one.id);
      if (!c) return;
      c[t.dataset.cable] = t.dataset.cable === 'length' ? Number(t.value) : t.value;
      R.save();
      RR.renderCanvas();
      RR.renderPatch();
      RR.renderKey();
      return;
    }
    if (t.dataset.zone) {
      const z = plan.zones.find(x => x.id === one.id);
      if (!z) return;
      z[t.dataset.zone] = (t.dataset.zone === 'w' || t.dataset.zone === 'h') ? Number(t.value) : t.value;
      R.save();
      RR.renderCanvas();
      return;
    }
    if (t.dataset.label) {
      const l = plan.labels.find(x => x.id === one.id);
      if (!l) return;
      l[t.dataset.label] = (t.dataset.label === 'size') ? Number(t.value) : t.value;
      R.save();
      RR.renderCanvas();
      return;
    }
    /* Ver1.0: image / drawing adjustments (size + brightness + contrast). */
    if (t.dataset.underlay) {
      const u = plan.underlays.find(x => x.id === one.id);
      if (!u) return;
      const k = t.dataset.underlay;
      if (k === 'brightness' || k === 'contrast') {
        u[k] = Math.max(0, Math.min(200, Number(t.value) || 0));
        const val = inspector.querySelector('[data-underlay-val="' + k + '"]');
        if (val) val.textContent = u[k] + '%';
      } else if (k === 'opacity') {
        u.opacity = Math.max(0.05, Math.min(1, (Number(t.value) || 5) / 100));
        const val = inspector.querySelector('[data-underlay-val="opacity"]');
        if (val) val.textContent = Math.round(u.opacity * 100) + '%';
      } else if (k === 'width' || k === 'height') {
        u[k] = Math.max(40, Number(t.value) || 40);
        const ratioEl = inspector.querySelector('[data-underlay-ratio]');
        if (ratioEl && u.height) ratioEl.textContent = (Math.round(u.width / u.height * 100) / 100) + ' : 1';
      }
      R.save();
      RR.renderCanvas();
      return;
    }
    if (t.dataset.portName !== undefined && t.dataset.portName !== '') {
      const it = R.itemById(one.id);
      const p = it && R.portOf(it, t.dataset.portName);
      if (!p) return;
      p.name = t.value;
      R.save();
      RR.renderCanvas();
      RR.renderPatch();
      return;
    }
    if (t.dataset.portSignal) {
      const it = R.itemById(one.id);
      const p = it && R.portOf(it, t.dataset.portSignal);
      if (!p) return;
      p.signal = t.value;
      R.save();
      RR.renderCanvas();
      RR.renderPatch();
      return;
    }
    /* Ver1.28b: per-port manual note — reflected on canvas above the cable. */
    if (t.dataset.portNote) {
      const it = R.itemById(one.id);
      const p = it && R.portOf(it, t.dataset.portNote);
      if (!p) return;
      p.note = t.value;
      R.save();
      RR.renderCanvas();
      return;
    }
  });

  inspector.addEventListener('change', function (ev) {
    const t = ev.target;
    /* Ver1.28f: per-device toggle to hide the canvas port annotations. */
    if (t.dataset && t.dataset.itemToggle === 'hidePortNotes') {
      const one = R.sel.parse()[0];
      const it = one && R.itemById(one.id);
      if (it) { it.hidePortNotes = !!t.checked; R.save(); RR.renderCanvas(); }
      return;
    }
    if (t.dataset && t.dataset.item === 'watts') {
      /* refresh the source badge once the user finishes editing */
      RR.renderInspector();
    }
    if (t.dataset && t.dataset.portSignal) {
      const one = R.sel.parse()[0];
      const it = one && R.itemById(one.id);
      const p = it && R.portOf(it, t.dataset.portSignal);
      if (p) { p.signal = t.value; R.save(); RR.renderCanvas(); }
    }
    if (t.dataset && t.dataset.cable === 'signal') {
      const one = R.sel.parse()[0];
      const c = one && R.state.plan.cables.find(x => x.id === one.id);
      if (c) { c.signal = t.value; R.save(); RR.renderAll(); }
    }
  });

  inspector.addEventListener('click', function (ev) {
    /* Ver1.28b/g: toggle regroup / cancel-regroup for the selected cables. */
    const regroup = ev.target.closest('[data-regroup-cables]');
    if (regroup) {
      if (regroup.dataset.mode === 'ungroup') {
        const res = R.cancelRegroupForSelection();
        if (!res.ok) { toast(t('请先选择已编组的线缆')); return; }
        RR.renderAll();
        toast(t('已取消 {0} 根线的编组', res.count));
        return;
      }
      const gapEl = document.getElementById('regroupGap');
      const gap = gapEl ? Number(gapEl.value) : 0;
      const res = R.regroupSelectedCables(gap);
      if (!res.ok) {
        toast(t(res.reason === 'need-two' ? '请先框选至少 2 根线' : '所选线缆无法编组'));
        return;
      }
      RR.renderAll();
      toast(t('已编组 {0} 组共 {1} 根线', res.groups, res.count));
      return;
    }
    /* Ver1.21: alignment tools surfaced in the inspector on multi-select.
       Explicit command takes priority over auto-layout, affects selection only. */
    const al = ev.target.closest('[data-align]');
    if (al) {
      const res = R.alignSelected(al.dataset.align);
      if (!res.ok) {
        toast(t(res.reason === 'need-two' ? '请先框选至少 2 台设备' : '对齐命令无效'));
        return;
      }
      RR.renderAll();
      toast(t('已对齐 {0} 台设备', res.count));
      return;
    }
    const resetWire = ev.target.closest('[data-reset-wire]');
    if (resetWire) {
      const c = R.state.plan.cables.find(x => x.id === resetWire.dataset.resetWire);
      if (c) { R.pushHistory(); c.wp = null; c.manual = false; R.save(); RR.renderAll(); toast(t('已恢复自动走线')); }
      return;
    }

    const delCable = ev.target.closest('[data-del-cable]');
    if (delCable) {
      R.deleteCable(delCable.dataset.delCable);
      RR.renderAll();
      toast(t('已删除该线缆'));
      return;
    }

    /* Ver1.0: delete / reset the selected picture. */
    const delUnder = ev.target.closest('[data-del-underlay]');
    if (delUnder) {
      const id = delUnder.dataset.delUnderlay;
      R.pushHistory();
      R.removeUnderlay(id);
      R.sel.clear();
      RR.renderAll();
      toast(t('已删除图片'));
      return;
    }
    if (ev.target.closest('[data-underlay-reset]')) {
      const one = R.sel.parse()[0];
      const u = one && R.state.plan.underlays.find(x => x.id === one.id);
      if (u) {
        R.pushHistory();
        u.brightness = 100; u.contrast = 100; u.opacity = 0.45;
        R.save();
        RR.renderAll();
        toast(t('已重置图片调节'));
      }
      return;
    }

    const dirBtn = ev.target.closest('[data-port-dir]');
    if (dirBtn) {
      const one = R.sel.parse()[0];
      const it = one && R.itemById(one.id);
      if (!it) return;
      const p = R.portOf(it, dirBtn.dataset.portDir);
      if (!p) return;
      R.pushHistory();
      p.dir = p.dir === 'in' ? 'out' : 'in';
      R.save();
      RR.renderAll();
      return;
    }

    const del = ev.target.closest('[data-port-del]');
    if (del) {
      const one = R.sel.parse()[0];
      const it = one && R.itemById(one.id);
      if (!it) return;
      R.pushHistory();
      const pid = del.dataset.portDel;
      it.ports = it.ports.filter(p => p.id !== pid);
      R.state.plan.cables = R.state.plan.cables.filter(c => !(c.from.portId === pid || c.to.portId === pid));
      R.syncPortNotes();
      R.save();
      RR.renderAll();
      return;
    }

    if (ev.target.closest('[data-add-port]')) {
      const one = R.sel.parse()[0];
      const it = one && R.itemById(one.id);
      if (!it) return;
      R.pushHistory();
      const ins = it.ports.filter(p => p.dir === 'in').length;
      const outs = it.ports.filter(p => p.dir === 'out').length;
      const dir = outs <= ins ? 'out' : 'in';
      it.ports.push({
        id: R.uid(),
        name: (dir === 'in' ? 'IN ' : 'OUT ') + ((dir === 'in' ? ins : outs) + 1),
        signal: ui.cableSignal,
        dir: dir
      });
      R.save();
      RR.renderAll();
    }
  });

  /* ---------------- top bar ---------------- */

  document.getElementById('undo').addEventListener('click', function () {
    if (R.undo()) { RR.renderAll(); toast(t('已撤销')); }
  });
  document.getElementById('redo').addEventListener('click', function () {
    if (R.redo()) { RR.renderAll(); toast(t('已重做')); }
  });
  document.getElementById('zoomIn').addEventListener('click', function () { zoomAt(1.2); });
  document.getElementById('zoomOut').addEventListener('click', function () { zoomAt(1 / 1.2); });
  document.getElementById('zoomFit').addEventListener('click', function () { EX.fitView(); });

  /* ---------------- one-click auto layout ----------------
     Signal flows left → right: cameras and mics form the leftmost source
     column; processing gear is layered after them by cable topology —
     video devices on the top band, audio devices on the band below;
     vMix / streaming / encoder boxes are pinned to the rightmost column.
     Every gap between boxes is at least 8 grid points (64px) and never
     wider than half the visible stage. */

  const SRC_CATS = ['camera', 'mic', 'wireless'];
  const VIDEO_CATS = ['switcher', 'video router', 'converter', 'distributor',
    'monitor', 'recorder', 'projector', 'signal generator', 'camera', 'lens',
    'pcie', 'controller'];
  const AUDIO_CATS = ['audio', 'mic', 'wireless', 'comms'];

  function isStreamBox(it) {
    if (it.cat === 'streaming') return true;
    return /vmix|\bobs\b|stream|直播|推流|encod|编码/i.test((it.name || '') + ' ' + (it.maker || ''));
  }
  function laneOf(it) {
    if (isStreamBox(it)) return 'stream';
    if (AUDIO_CATS.indexOf(it.cat) >= 0) return 'audio';
    if (VIDEO_CATS.indexOf(it.cat) >= 0) return 'video';
    return 'infra';   /* network / power / lighting / venue / misc */
  }

  function autoLayout() {
    const plan = R.state.plan;
    if (!plan.items.length) { toast(t('画布为空，先放几个设备再布局')); return; }

    R.pushHistory();

    /* Ver1.28n: remember every device's position BEFORE the rearrangement so a
       "preserve manual" pass can translate hand-drawn runs with their gear. */
    const beforePos = new Map(plan.items.map(it => [it.id, { x: it.x, y: it.y }]));

    /* Ver1.28m: snapshot which devices sit inside each existing background
       frame (zone) and the frame's original padding, so the frames can ride
       along with their devices after the rearrangement instead of being
       left behind. This reuses the user's EXISTING frames/groups — the
       layout never invents new zones. */
    const zoneMembers = new Map();
    const zonePad = new Map();
    plan.zones.forEach(z => zoneMembers.set(z.id, []));
    plan.items.forEach(it => {
      const m = R.metrics(it);
      const cx = it.x + m.w / 2, cy = it.y + m.h / 2;
      plan.zones.forEach(z => {
        if (cx >= z.x && cx <= z.x + z.w && cy >= z.y && cy <= z.y + z.h) {
          zoneMembers.get(z.id).push(it.id);
        }
      });
    });
    plan.zones.forEach(z => {
      const ids = zoneMembers.get(z.id) || [];
      if (!ids.length) { zonePad.set(z.id, { l: 22, t: 22, r: 22, b: 22 }); return; }
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      ids.forEach(id => {
        const it = R.itemById(id); if (!it) return;
        const m = R.metrics(it);
        x1 = Math.min(x1, it.x); y1 = Math.min(y1, it.y);
        x2 = Math.max(x2, it.x + m.w); y2 = Math.max(y2, it.y + m.h);
      });
      zonePad.set(z.id, {
        l: Math.max(0, Math.round(x1 - z.x)), t: Math.max(0, Math.round(y1 - z.y)),
        r: Math.max(0, Math.round(z.x + z.w - x2)), b: Math.max(0, Math.round(z.y + z.h - y2))
      });
    });

    /* the requested arrangement is horizontal — switch tb plans over first */
    if (R.orientation() !== 'lr') { plan.orientation = 'lr'; RT.clear(); }

    /* --- 1. cable topology: u (output side) feeds v (input side) --- */
    const edges = [];
    for (const c of plan.cables) {
      const a = R.itemById(c.from.itemId), b = R.itemById(c.to.itemId);
      if (!a || !b || a === b) continue;
      const pa = R.portOf(a, c.from.portId), pb = R.portOf(b, c.to.portId);
      if (!pa || !pb) continue;
      edges.push(pa.dir === 'out' ? [a.id, b.id] : [b.id, a.id]);
    }

    /* --- 2. depth by longest path; sources stay pinned at column 0 --- */
    const depth = new Map();
    plan.items.forEach(it => depth.set(it.id, SRC_CATS.indexOf(it.cat) >= 0 ? 0 : 1));
    for (let round = 0; round <= plan.items.length + 1; round++) {
      let changed = false;
      for (const e of edges) {
        const d = depth.get(e[0]);
        if (d === undefined) continue;
        if (depth.get(e[1]) < d + 1) { depth.set(e[1], d + 1); changed = true; }
      }
      if (!changed) break;
    }
    let maxD = 0;
    plan.items.forEach(it => {
      let d = depth.get(it.id) || 0;
      if (SRC_CATS.indexOf(it.cat) >= 0) d = 0;           /* sources keep the left edge */
      if (isStreamBox(it)) d = 1e9;                        /* streaming pinned right */
      depth.set(it.id, d);
      if (d !== 1e9) maxD = Math.max(maxD, d);
    });
    plan.items.forEach(it => { if (depth.get(it.id) === 1e9) depth.set(it.id, maxD + 1); });

    /* --- 3. group into (column × lane) buckets --- */
    const stageW = document.getElementById('stage').clientWidth || 1280;
    const MAX_GAP = Math.max(128, Math.round(stageW / 2));   /* never wider than half a screen */
    const MIN_GAP = 64;                                       /* 8 grid points */
    const clampGap = v => Math.max(MIN_GAP, Math.min(MAX_GAP, Math.round(v / 8) * 8));

    const cols = [];
    plan.items.forEach(it => {
      const d = Math.min(depth.get(it.id) || 0, 12);
      const lane = laneOf(it);
      if (!cols[d]) cols[d] = { video: [], audio: [], infra: [], stream: [] };
      cols[d][lane].push(it);
    });
    for (let k = 0; k < cols.length; k++) {
      if (cols[k]) {
        cols[k].order = ['video', 'audio', 'infra', 'stream'].filter(l => cols[k][l].length);
      }
    }

    /* --- 4. column x positions: widest item per column + gap --- */
    const xs = [];
    let x = 64;
    for (let k = 0; k < cols.length; k++) {
      const col = cols[k];
      if (!col) { xs[k] = x; continue; }
      xs[k] = x;
      let w = 140;
      col.order.forEach(l => col[l].forEach(it => { w = Math.max(w, R.metrics(it).w); }));
      x += w + clampGap(112);
    }

    /* --- 5. vertical placement + crossing reduction --------------------
       The band scheme itself is unchanged: video on top, audio below it,
       infra below that, streaming on the right edge. What changes is the
       ORDER of the boxes inside each (column × lane) bucket. Boxes are
       stacked by the mean vertical centre of the boxes they are wired to in
       neighbouring columns (Sugiyama barycenter heuristic). Alternating
       forward/backward sweeps let both ends of every wire agree, which is
       what visibly untangles crossings — without moving anything to a new
       band or column, so the layout scheme stays the same. */
    const stackH = items => items.reduce((n, it) => n + R.metrics(it).h + clampGap(72), 0);
    const videoH = cols.reduce((h, col) => col && col.video.length ? Math.max(h, stackH(col.video)) : h, 0);
    const audioH = cols.reduce((h, col) => col && col.audio.length ? Math.max(h, stackH(col.audio)) : h, 0);
    const AUDIO_Y = 64 + videoH + clampGap(96);
    const INFRA_Y = AUDIO_Y + audioH + clampGap(96);

    /* global band offsets: video starts at the top edge, audio below the
       tallest video stack, infra below that; streaming owns the right edge */
    const laneY = (col, lane) => {
      if (lane === 'video') return 64;
      if (lane === 'audio') return AUDIO_Y;
      if (lane === 'infra') return INFRA_Y;
      const alone = !col.video.length && !col.audio.length && !col.infra.length;
      return alone ? 64 : INFRA_Y + clampGap(72);
    };

    /* place one left-aligned bucket and return the next free y */
    const placeBucket = (items, x, yStart) => {
      let y = yStart;
      items.forEach(it => {
        const m = R.metrics(it);
        it.x = R.snap(x);
        it.y = R.snap(y);
        y += m.h + clampGap(72);
      });
      return y;
    };
    const placeAll = () => cols.forEach((col, k) => {
      if (!col) return;
      col.order.forEach(lane => placeBucket(col[lane], xs[k], laneY(col, lane)));
    });
    const centre = it => it.y + R.metrics(it).h / 2;

    /* undirected neighbour list — only used to READ the current positions */
    const neighbours = new Map();
    plan.items.forEach(it => neighbours.set(it.id, new Set()));
    edges.forEach(e => {
      if (neighbours.has(e[0]) && neighbours.has(e[1])) {
        neighbours.get(e[0]).add(e[1]);
        neighbours.get(e[1]).add(e[0]);
      }
    });
    const colOf = new Map();
    cols.forEach((col, k) => {
      if (!col) return;
      col.order.forEach(lane => col[lane].forEach(it => colOf.set(it.id, k)));
    });

    placeAll();   /* baseline placement — identical to the previous scheme */

    /* 4 alternating sweeps are plenty at this diagram size. Forward sweeps
       align a bucket with its upstream neighbours; backward sweeps align it
       with downstream ones. Repeating lets both ends of a wire agree. */
    const colKeys = [];
    for (let k = 0; k < cols.length; k++) if (cols[k]) colKeys.push(k);
    for (let sweep = 0; sweep < 6; sweep++) {
      const forward = sweep % 2 === 0;
      const order = forward ? colKeys : colKeys.slice().reverse();
      for (const k of order) {
        const col = cols[k];
        for (const lane of col.order) {
          const bucket = col[lane];
          if (bucket.length < 2) continue;
          const bary = new Map(), original = new Map();
          bucket.forEach((it, i) => {
            original.set(it.id, i);
            let sum = 0, n = 0;
            neighbours.get(it.id).forEach(nid => {
              const nc = colOf.get(nid);
              /* only consult the side that has already been swept this round */
              if (nc === undefined || (forward ? nc >= k : nc <= k)) return;
              const nb = R.itemById(nid);
              if (nb) { sum += centre(nb); n++; }
            });
            bary.set(it.id, n ? sum / n : centre(it));
          });
          bucket.sort((a, b) =>
            (bary.get(a.id) - bary.get(b.id)) || (original.get(a.id) - original.get(b.id)));
          placeBucket(bucket, xs[k], laneY(col, lane));   /* keep centres fresh */
        }
      }
    }

    /* --- 6. Ver1.28m: ease existing background frames onto their devices.
       Devices have moved into their new columns/lanes above; each zone frame
       is now re-fitted around the very same devices it held before the
       layout, preserving its original padding and label. */
    /* fit frames largest-first so a smaller nested frame can dodge a bigger
       one; every frame keeps a uniform 24px minimum margin and 8px-snapped
       edges, so the whole set of zones reads as tidy panels. */
    const q8 = v => Math.round(v / 8) * 8;
    const frameOrder = plan.zones.slice().sort((a, b) =>
      (zoneMembers.get(b.id) || []).length - (zoneMembers.get(a.id) || []).length);
    const fitted = [];
    frameOrder.forEach(z => {
      const ids = (zoneMembers.get(z.id) || []).filter(id => R.itemById(id));
      if (!ids.length) return;                       /* empty frame: leave untouched */
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      ids.forEach(id => {
        const it = R.itemById(id), m = R.metrics(it);
        x1 = Math.min(x1, it.x); y1 = Math.min(y1, it.y);
        x2 = Math.max(x2, it.x + m.w); y2 = Math.max(y2, it.y + m.h);
      });
      const p0 = zonePad.get(z.id) || { l: 24, t: 24, r: 24, b: 24 };
      const pad = {
        l: Math.max(24, p0.l), t: Math.max(24, p0.t),
        r: Math.max(24, p0.r), b: Math.max(24, p0.b)
      };
      z.x = q8(x1 - pad.l);
      z.y = q8(y1 - pad.t);
      z.w = q8(x2 - x1 + pad.l + pad.r);
      z.h = q8(y2 - y1 + pad.t + pad.b);
      /* nudge down past any previously fitted frame it would overlap */
      for (let guard = 0; guard < 40; guard++) {
        const hit = fitted.find(f => !(z.x + z.w <= f.x || z.x >= f.x + f.w ||
                                       z.y + z.h <= f.y || z.y >= f.y + f.h));
        if (!hit) break;
        z.y = q8(hit.y + hit.h + 16);
      }
      fitted.push({ x: z.x, y: z.y, w: z.w, h: z.h });
    });

    /* --- 7. Ver1.28n: tidy runs against the new topology -------------------
       Two modes (options → 布局模式):
         full      an explicit "straighten everything" pass — hand waypoints
                   and bundle ids are dropped and every cable is re-routed.
         preserve  keep the runs the user bent by hand (c.manual), translated
                   with their gear, and re-route only the untouched cables.
       Auto cables route short-first so short links reserve clean lanes; each
       run is soft traffic for the next. Fan-in / fan-out groups of the same
       signal are then snapped onto evenly spaced 8px bundle lanes, so a set
       of parallel wires reads as one comb instead of a pile. */
    const mode = ui.layoutMode === 'preserve' ? 'preserve' : 'full';
    R.state.ui.showCables = true;
    RT.clear();

    const shiftOf = it => {
      const b = beforePos.get(it.id);
      return b ? { x: it.x - b.x, y: it.y - b.y } : { x: 0, y: 0 };
    };
    plan.cables.forEach(c => {
      if (mode === 'full') {
        c.wp = null; c.groupId = ''; c.regroupBackup = null; c.manual = false;
        return;
      }
      if (c.manual && c.wp && c.wp.length) {
        /* ride along with the gear: translate the hand-drawn run by the mean
           displacement of its two endpoints, then re-square it at the ports */
        const a = R.itemById(c.from.itemId), b = R.itemById(c.to.itemId);
        let dx = 0, dy = 0;
        if (a) { const s = shiftOf(a); dx += s.x / 2; dy += s.y / 2; }
        if (b) { const s = shiftOf(b); dx += s.x / 2; dy += s.y / 2; }
        c.wp = c.wp.map(p => ({ x: Math.round((p.x + dx) * 10) / 10, y: Math.round((p.y + dy) * 10) / 10 }));
        R.enforcePortClearance(c);
        return;
      }
      c.wp = null;                 /* not hand-edited → re-route */
    });

    const runLength = c => {
      const ep = R.endpointsOf(c);
      return ep ? Math.abs(ep.a.x - ep.b.x) + Math.abs(ep.a.y - ep.b.y) : Infinity;
    };
    const segCross = (p, q, s) => {
      const h1 = Math.abs(p.y - q.y) < 0.01, v2 = s.x1 === s.x2;
      if (h1 && v2) {
        const sy1 = Math.min(s.y1, s.y2), sy2 = Math.max(s.y1, s.y2);
        const xa = Math.min(p.x, q.x), xb = Math.max(p.x, q.x);
        return s.x1 > xa + 1 && s.x1 < xb - 1 && p.y > sy1 + 1 && p.y < sy2 - 1;
      }
      const v1 = Math.abs(p.x - q.x) < 0.01, h2 = s.y1 === s.y2;
      if (v1 && h2) {
        const sx1 = Math.min(s.x1, s.x2), sx2 = Math.max(s.x1, s.x2);
        const ya = Math.min(p.y, q.y), yb = Math.max(p.y, q.y);
        return s.y1 > ya + 1 && s.y1 < yb - 1 && p.x > sx1 + 1 && p.x < sx2 - 1;
      }
      return false;
    };

    /* (a) A* an orthogonal run for every auto cable, short links first, each
       run feeding the next as soft traffic. */
    const keptManual = c => mode === 'preserve' && c.manual && c.wp && c.wp.length;
    const ordered = plan.cables.filter(c => !keptManual(c))
      .sort((a, b) => runLength(a) - runLength(b));
    const traffic = [];
    const routes = new Map();        /* cableId -> final point list */
    ordered.forEach(c => {
      const ep = R.endpointsOf(c);
      if (!ep) return;
      const obs = RT.obstaclesFor(plan.items, [ep.itemA.id, ep.itemB.id]);
      const rt = RT.route(ep.a, ep.b, obs, traffic);
      const pts = rt && rt.pts ? rt.pts : null;
      if (!pts || pts.length < 2) return;
      routes.set(c.id, pts);
      for (let i = 2; i < pts.length - 2; i++) {
        traffic.push({ x1: pts[i - 1].x, y1: pts[i - 1].y, x2: pts[i].x, y2: pts[i].y });
      }
    });

    /* (b) bundle pass — fan-in / fan-out groups of the SAME signal onto evenly
       spaced lanes (the "comb"). A lane that would clip a device falls back to
       that cable's own A* run, so nothing is forced through gear. */
    const LANE = 8;                  /* one grid point between parallel wires */
    const bundleGroups = new Map();
    plan.cables.forEach(c => {
      if (!routes.has(c.id)) return;            /* hand-kept run stays as-is */
      const add = (key, side) => {
        let g = bundleGroups.get(key);
        if (!g) { g = { list: [], side: side }; bundleGroups.set(key, g); }
        g.list.push(c);
      };
      add('in:' + c.to.itemId + ':' + c.signal, 'b');
      add('out:' + c.from.itemId + ':' + c.signal, 'a');
    });
    const allObs = RT.obstaclesFor(plan.items, []);
    const bundled = new Set();
    let bundleGroupCount = 0;
    bundleGroups.forEach(g => {
      if (g.list.length < 2) return;
      const sideKey = g.side;                   /* shared endpoint ('a' | 'b') */
      const firstEp = R.endpointsOf(g.list[0]);
      if (!firstEp) return;
      const first = firstEp[sideKey];
      const list = g.list.filter(c => {
        const ep = R.endpointsOf(c);
        return ep && ep[sideKey].nx === first.nx && ep[sideKey].ny === first.ny;
      });
      if (list.length < 2) return;
      const verticalEdge = first.nx !== 0;      /* left/right edge → lanes vary in x */
      const coord = p => (verticalEdge ? p.y : p.x);
      list.sort((c1, c2) => coord(R.endpointsOf(c1)[sideKey]) - coord(R.endpointsOf(c2)[sideKey]));
      let mid = 0;
      list.forEach(c => {
        const ep = R.endpointsOf(c);
        const sa = verticalEdge ? ep.a.x + ep.a.nx * RT.STUB : ep.a.y + ep.a.ny * RT.STUB;
        const sb = verticalEdge ? ep.b.x + ep.b.nx * RT.STUB_IN : ep.b.y + ep.b.ny * RT.STUB_IN;
        mid += (sa + sb) / 2;
      });
      mid /= list.length;
      let done = 0;
      list.forEach((c, k) => {
        const ep = R.endpointsOf(c);
        const lane = mid + (k - (list.length - 1) / 2) * LANE;
        const pts = RT.combRoute(ep.a, ep.b, lane);
        if (!pts) return;
        let blocked = false;
        for (let s = 1; s < pts.length - 2 && !blocked; s++) {
          if (RT.segBlocked(pts[s], pts[s + 1], allObs)) blocked = true;
        }
        if (blocked) return;
        const packed = RT.withReceiverStub(RT.pack(pts), ep.b);
        routes.set(c.id, packed.pts);
        bundled.add(c.id);
        done++;
      });
      if (done >= 2) bundleGroupCount++;
    });

    /* (c) commit: write every routed run back as waypoints, then measure the
       quality (bends / length / crossings) of the final geometry. */
    const routeStats = { bends: 0, length: 0, crossings: 0 };
    const finalSegs = [];
    plan.cables.forEach(c => {
      const pts = routes.get(c.id);
      if (!pts) return;
      const wp = pts.slice(1, -1)
        .map(p => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 }));
      c.wp = wp.length ? wp : null;
      if (c.wp) R.enforcePortClearance(c);
      for (let i = 1; i < pts.length; i++) {
        routeStats.length += Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y);
      }
      routeStats.bends += Math.max(0, pts.length - 2);
      for (let i = 2; i < pts.length - 2; i++) {
        const p = { x: pts[i - 1].x, y: pts[i - 1].y }, q = { x: pts[i].x, y: pts[i].y };
        finalSegs.forEach(s => { if (segCross(p, q, s)) routeStats.crossings++; });
        finalSegs.push({ x1: p.x, y1: p.y, x2: q.x, y2: q.y });
      }
    });

    /* --- 8. Ver1.28n: machine-readable routing spec ------------------------
       Stored on the plan so the diagram carries its OWN verifiable wiring
       scheme. Every field is plain JSON (no functions / DOM), parseable by a
       script or an external tool; the renderer keeps using c.wp, which this
       spec mirrors exactly. Run R.routingSpec() to read it back. */
    const spec = {
      version: 2,
      generatedAt: Date.now(),
      mode: mode,
      orientation: R.orientation(),
      grid: 8,
      metrics: {
        deviceCount: plan.items.length,
        cableCount: plan.cables.length,
        zoneCount: plan.zones.length,
        bundleGroups: bundleGroupCount,
        bundledCables: bundled.size,
        bends: routeStats.bends,
        crossings: routeStats.crossings,
        totalLength: Math.round(routeStats.length)
      },
      frames: plan.zones.map(z => ({
        id: z.id, label: z.label || '', color: z.color || '',
        rect: { x: z.x, y: z.y, w: z.w, h: z.h },
        deviceIds: (zoneMembers.get(z.id) || []).filter(id => R.itemById(id))
      })),
      devices: plan.items.map(it => ({
        id: it.id, label: it.label || it.name || '',
        x: it.x, y: it.y, w: R.metrics(it).w, h: R.metrics(it).h
      })),
      cables: plan.cables.map(c => ({
        id: c.id,
        from: { itemId: c.from.itemId, portId: c.from.portId },
        to: { itemId: c.to.itemId, portId: c.to.portId },
        signal: c.signal,
        bundled: bundled.has(c.id),
        manual: !!c.manual,
        waypoints: (c.wp || []).map(p => ({ x: p.x, y: p.y }))
      }))
    };
    plan.routingSpec = spec;
    if (R.setRoutingSpec) R.setRoutingSpec(spec);

    R.save();
    RT.clear();
    RR.renderAll();
    EX.fitView();
    toast(t(mode === 'preserve'
      ? '已自动布局（保留手改）：保留手动走线，仅整理其余线缆'
      : '已自动布局（彻底整理）：信号源在左，线束自动成组对齐'));
  }

  document.getElementById('layoutBtn').addEventListener('click', autoLayout);

  document.getElementById('planName').addEventListener('input', function (ev) {
    R.state.plan.name = ev.target.value;
    R.save();
  });

  document.getElementById('toggleSnap').addEventListener('click', function () {
    ui.snap = !ui.snap;
    RR.renderStatus();
  });

  document.getElementById('togglePortSnap').addEventListener('click', function () {
    ui.snapPorts = !ui.snapPorts;
    RR.renderStatus();
    toast(t('端口吸附 ') + t(ui.snapPorts ? '已开启' : '已关闭'));
  });

  function toggleOrientation() {
    const plan = R.state.plan;
    plan.orientation = R.orientation() === 'tb' ? 'lr' : 'tb';
    R.pushHistory();
    R.save();
    RT.clear();
    RR.renderAll();
    EX.fitView();
    toast(t('布局：{0}', t(plan.orientation === 'tb' ? '输入在上 / 输出在下' : '输入在左 / 输出在右')));
  }

  document.getElementById('oriBtn').addEventListener('click', toggleOrientation);

  /* language switch — re-render every dynamic surface */
  const langSeg = document.getElementById('langSeg');
  function refreshLangBtn() {
    langSeg.querySelectorAll('button').forEach(b =>
      b.classList.toggle('on', b.dataset.lang === RDLang.lang));
  }
  langSeg.addEventListener('click', function (ev) {
    const b = ev.target.closest('button[data-lang]');
    if (b) RDLang.setLang(b.dataset.lang);
  });
  document.addEventListener('langchange', function () {
    refreshLangBtn();
    refreshThemeBtn();
    setTool(R.state.ui.tool);      /* refreshes the stage hint bubble */
    fillCats();
    renderLibrary();
    renderGearList();
    renderLicenseBtn();
    if (licModal.classList.contains('open')) renderLicenseModal();
    RR.renderAll();
    RR.renderBoard(boardFilter);
    if (document.getElementById('bom').classList.contains('open')) RR.renderBom(bomTab);
  });
  refreshLangBtn();

  function newBlankPlan(meta) {
    R.pushHistory();
    R.state.plan = R.newPlan(meta);
    R.sel.clear();
    R.save();
    document.getElementById('planName').value = R.state.plan.name;
    RT.clear();
    RR.renderAll();
    EX.fitView();
    toast(t('已新建计划'));
  }

  document.getElementById('newPlan').addEventListener('click', function () {
    newBlankPlan({ name: 'Untitled plan' });
  });

  /* plans dropdown */
  const plansBtn = document.getElementById('plansBtn');
  const plansMenu = document.getElementById('plansMenu');

  function renderPlansMenu() {
    const list = R.listPlans().sort((a, b) => b.updatedAt - a.updatedAt);
    const activeId = R.state.plan.id;
    const rows = list.slice(0, 12).map(p =>
      '<div class="plan-row' + (p.id === activeId ? ' on' : '') + '" data-open="' + p.id + '">' +
      '<span class="pn">' + RR.esc(p.name) + '</span>' +
      '<span class="meta">' + p.items + 'i/' + p.cables + 'c</span>' +
      '<button class="del" data-del="' + p.id + '" title="' + t('删除') + '">×</button></div>').join('');
    /* V1.73: two kinds of preset — the custom-column / NOTES schema, and a
       whole plan. Both are extracted from the current inspector state. */
    const box = R.presets();
    const presetRow = (kind, p) =>
      '<div class="preset-row"><span class="pn">' + (kind === 'plan' ? '▤ ' : '▦ ') + RR.esc(p.name) + '</span>' +
      '<button class="mini" data-apply="' + kind + '" data-preset="' + RR.esc(p.name) + '">' + t('套用') + '</button>' +
      '<button class="del" data-delpreset="' + kind + '" data-preset="' + RR.esc(p.name) + '" title="' + t('删除预设') + '">×</button></div>';
    const presetRows = box.cols.map(p => presetRow('cols', p)).join('') + box.plans.map(p => presetRow('plan', p)).join('');

    plansMenu.innerHTML = (rows || '<div style="padding:8px;color:var(--text-faint);font-size:12px">' + t('还没有已保存的计划') + '</div>') +
      '<hr><button data-act="board">' + t('打开项目列表…') + '</button><button data-act="new">' + t('新建空白计划') + '</button><button data-act="dup">' + t('复制当前计划') + '</button>' +
      '<hr><div class="preset-head">' + t('保存为预设') + '</div>' +
      '<div class="preset-save"><input id="presetName" placeholder="' + t('预设名称') + '" spellcheck="false">' +
      '<button data-act="savecols">' + t('保存栏位预设') + '</button>' +
      '<button data-act="saveplan">' + t('保存计划预设') + '</button></div>' +
      (presetRows || '<div class="preset-empty">' + t('还没有预设') + '</div>') +
      '<hr><div class="preset-head">' + t('预设库互通') + '</div>' +
      '<button data-act="exportxml">' + t('导出预设库 (.xml)') + '</button>' +
      '<button data-act="importxml">' + t('导入预设库 (.xml)') + '</button>';
  }

  plansBtn.addEventListener('click', function (ev) {
    ev.stopPropagation();
    renderPlansMenu();
    const r = plansBtn.getBoundingClientRect();
    plansMenu.style.left = Math.max(12, r.left - 120) + 'px';
    plansMenu.style.right = 'auto';
    plansMenu.classList.toggle('open');
  });

  plansMenu.addEventListener('click', function (ev) {
    ev.stopPropagation();

    /* ---- V1.73 presets ---- */
    const delPreset = ev.target.closest('[data-delpreset]');
    if (delPreset) {
      const kind = delPreset.dataset.delpreset;
      if (!confirm(t('确定删除该预设？删除后无法撤销。') + ' · ' + delPreset.dataset.preset)) return;
      if (R.deletePreset(kind, delPreset.dataset.preset)) {
        renderPlansMenu();
        toast(t('预设已删除') + ' · ' + delPreset.dataset.preset);
      }
      return;
    }
    const apply = ev.target.closest('[data-apply]');
    if (apply) {
      const kind = apply.dataset.apply, name = apply.dataset.preset;
      if (kind === 'cols') {
        if (!R.applyColumnPreset(name)) { toast(t('找不到该预设')); return; }
        RR.renderAll();
        if (document.getElementById('bom').classList.contains('open')) RR.renderBom(bomTab);
      } else {
        if (!confirm(t('套用计划预设会覆盖当前画布的全部设备、连线与底图，确定继续？（可用 Ctrl+Z 撤销）') + ' · ' + name)) return;
        const plan = R.applyPlanPreset(name);
        if (!plan) { toast(t('找不到该预设')); return; }
        document.getElementById('planName').value = plan.name;
        RT.clear();
        RR.renderAll();
        EX.fitView();
      }
      plansMenu.classList.remove('open');
      toast(t('已套用预设') + ' · ' + name);
      return;
    }
    const presetAct = ev.target.dataset.act;
    if (presetAct === 'savecols' || presetAct === 'saveplan') {
      const inp = document.getElementById('presetName');
      const name = inp ? inp.value.trim() : '';
      if (!name) { toast(t('请填写预设名称')); if (inp) inp.focus(); return; }
      const res = presetAct === 'savecols' ? R.saveColumnPreset(name) : R.savePlanPreset(name);
      if (!res.ok) { toast(t(res.reason === 'storage' ? '预设保存失败：本地存储不可用，请导出备份' : '请填写预设名称')); return; }
      renderPlansMenu();
      toast(t(presetAct === 'savecols' ? '已保存栏位预设' : '已保存计划预设') + ' · ' + name);
      return;
    }

    const delEl = ev.target.closest('[data-del]');
    if (delEl) {
      if (confirm(t('彻底删除该计划？此操作不可撤销。'))) {
        R.deletePlan(delEl.dataset.del);
        renderPlansMenu();
        RR.renderBoard(boardFilter);
        toast(t('计划已删除'));
      }
      return;
    }
    const openEl = ev.target.closest('[data-open]');
    if (openEl && openEl.dataset.open !== R.state.plan.id) {
      if (R.openPlan(openEl.dataset.open)) {
        R.sel.clear();
        document.getElementById('planName').value = R.state.plan.name;
        RT.clear();
        RR.renderAll();
        EX.fitView();
        plansMenu.classList.remove('open');
        toast(t('已打开：{0}', R.state.plan.name));
      }
      return;
    }
    const act = ev.target.dataset.act;
    if (act === 'exportxml') { plansMenu.classList.remove('open'); exportSyncXml(); return; }
    if (act === 'importxml') { plansMenu.classList.remove('open'); importSyncXml(); return; }
    if (act === 'new') { plansMenu.classList.remove('open'); newBlankPlan(); }
    if (act === 'board') { plansMenu.classList.remove('open'); openBoard(); }
    if (act === 'dup') {
      const copy = R.duplicatePlan(R.state.plan.id);
      if (copy) {
        R.state.plan = R.normalize(copy);
        R.sel.clear();
        R.save();
        document.getElementById('planName').value = R.state.plan.name;
        RT.clear();
        RR.renderAll();
        EX.fitView();
        plansMenu.classList.remove('open');
        toast(t('已复制计划'));
      }
    }
  });

  document.getElementById('addGear').addEventListener('click', function () { openGearModal('build'); });

  document.getElementById('cableType').addEventListener('change', function (ev) {
    ui.cableSignal = ev.target.value;
    RR.renderStatus();
  });

  /* stage action bar — V1.77: four fixed tiles (marquee / add image / options
     / add gear). The third tile owns a pop-up that collects every canvas
     option; the six original topbar buttons remain in the DOM (hidden) and
     are the single source of truth, so shortcuts and probes are unaffected. */
  document.getElementById('stageActions').addEventListener('click', function (ev) {
    const act = ev.target.closest('[data-act]');
    if (!act) return;
    const a = act.dataset.act;
    if (a === 'marquee') { setTool('marquee'); return; }
    if (a === 'add-image') { addUnderlayFromDisk(); return; }
    if (a === 'options') { toggleOptionsMenu(); return; }
    if (a === 'add-gear') { addBlankAtCenter(); return; }
  });

  const optionsMenu = document.getElementById('optionsMenu');
  const optionsBtn = document.getElementById('optionsBtn');
  const OPT_BTN = {
    snap: 'toggleSnap',
    layout: 'layoutBtn',
    portSnap: 'togglePortSnap',
    orientation: 'oriBtn',
    cables: 'toggleCables',
    theme: 'themeBtn'
  };

  function refreshOptionsMenu() {
    const menu = document.getElementById('optionsMenu');
    if (!menu) return;
    const on = t('开'), off = t('关');
    const state = {
      snap: ui.snap ? on : off,
      layout: '',
      layoutmode: ui.layoutMode === 'preserve' ? t('保留手改') : t('彻底整理'),
      portSnap: ui.snapPorts ? on : off,
      orientation: R.orientation() === 'tb' ? t('上下') : t('左右'),
      cables: R.state.ui.showCables ? on : off,
      mergeSameDir: R.state.ui.mergeSameDir ? on : off,
      theme: D.getTheme() === 'dark' ? t('暗色') : t('亮色')
    };
    menu.querySelectorAll('[data-optstate]').forEach(function (el) {
      el.textContent = state[el.dataset.optstate] || '';
    });
    /* Ver1.2: alignment needs ≥2 selected items */
    const canAlign = R.sel.ofType('item').length >= 2;
    menu.querySelectorAll('[data-align]').forEach(function (b) { b.disabled = !canAlign; });
  }

  function toggleOptionsMenu(force) {
    const open = typeof force === 'boolean' ? force : !optionsMenu.classList.contains('open');
    document.querySelectorAll('.menu').forEach(m => m.classList.remove('open'));
    if (open) { refreshOptionsMenu(); optionsMenu.classList.add('open'); }
    optionsBtn.classList.toggle('on', open);
  }

  optionsMenu.addEventListener('click', function (ev) {
    /* Ver1.2: alignment commands — explicit user intent takes priority over
       the auto-layout; they only affect the current item selection. */
    const al = ev.target.closest('[data-align]');
    if (al) {
      const res = R.alignSelected(al.dataset.align);
      if (!res.ok) {
        toast(t(res.reason === 'need-two' ? '请先框选至少 2 台设备' : '对齐命令无效'));
        return;
      }
      RR.renderAll();
      toast(t('已对齐 {0} 台设备', res.count));
      toggleOptionsMenu(false);
      return;
    }
    const row = ev.target.closest('[data-opt]');
    if (!row) return;
    /* Ver1.28b: visual-only cable merge has no topbar button — toggle inline. */
    if (row.dataset.opt === 'mergeSameDir') {
      R.state.ui.mergeSameDir = !R.state.ui.mergeSameDir;
      R.sel.clear();
      RR.renderCanvas();
      RR.renderStatus();
      toast(t('同向线缆合并显示') + ' ' + t(R.state.ui.mergeSameDir ? '已开启' : '已关闭'));
      refreshOptionsMenu();
      return;
    }
    /* Ver1.28n: layout mode is an inline two-state switch (no topbar button). */
    if (row.dataset.opt === 'layoutmode') {
      ui.layoutMode = ui.layoutMode === 'preserve' ? 'full' : 'preserve';
      try { localStorage.setItem('rd.layoutMode', ui.layoutMode); } catch (e) { /* ignore */ }
      toast(t('布局模式：') + t(ui.layoutMode === 'preserve' ? '保留手改' : '彻底整理'));
      refreshOptionsMenu();
      return;
    }
    const target = document.getElementById(OPT_BTN[row.dataset.opt]);
    if (target) target.click();
    /* toggle rows stay open so several switches can be flipped in a row;
       one-shot actions close the pop-up (and reveal the canvas again) */
    if (row.dataset.opt === 'layout' || row.dataset.opt === 'orientation' ||
        row.dataset.opt === 'theme') { toggleOptionsMenu(false); return; }
    refreshOptionsMenu();
  });

  document.addEventListener('pointerdown', function (ev) {
    if (optionsMenu.classList.contains('open') &&
        !optionsMenu.contains(ev.target) && !optionsBtn.contains(ev.target)) {
      toggleOptionsMenu(false);
    }
  }, true);

  /* ---------------- V1.71: canvas actions, underlays, local library ------ */

  function addBlankAtCenter() {
    const at = centerOfStage();
    const it = R.addBlankItem(at.x - 90, at.y - 30);
    setTool('select');
    RR.renderAll();
    toast(t('已新建空白设备，可在检查器中自定义接口'));
    return it;
  }

  /* V1.72: local images (one or several) from the native picker. */
  function addUnderlayFromDisk() {
    const at = centerOfStage();
    const input = document.getElementById('underlayFile');
    global.RDAssets.pickMany(input, at).then(function (recs) {
      if (!recs || !recs.length) return;
      recs.forEach(function (rec, i) {
        /* stagger multiple drawings so they do not stack pixel-perfect */
        if (i) { rec.x += i * 24; rec.y += i * 24; }
        R.addUnderlay(rec);
      });
      RR.renderAll();
      toast(t('已导入 {0} 张本地图片 / 图纸', recs.length));
    }).catch(function (e) { toast(String(e.message || e)); });
  }

  /* The V1.71 "Delete" stage button was removed in V1.72. Deletion is still
     available through the Del key and the right-click menu (both call
     R.removeSelection()), and underlays can be removed from the inspector. */

  /* topbar "+ Gear" menu */
  const newGearMenu = document.getElementById('newGearMenu');
  document.getElementById('newGearBtn').addEventListener('click', function (ev) {
    ev.stopPropagation();
    const open = newGearMenu.classList.contains('open');
    document.querySelectorAll('.menu').forEach(m => m.classList.remove('open'));
    if (!open) newGearMenu.classList.add('open');
  });
  newGearMenu.addEventListener('click', function (ev) {
    const btn = ev.target.closest('[data-newgear]');
    if (!btn) return;
    const k = btn.dataset.newgear;
    newGearMenu.classList.remove('open');
    if (k === 'blank') addBlankAtCenter();
    else if (k === 'build') openGearModal('build');
    else if (k === 'library') openGearModal();
    else if (k === 'openlib') {
      global.RDGearLib.openFromDisk(document.getElementById('libraryFile'), 'replace')
        .then(function (r) {
          if (!r) return;
          renderLibrary();
          toast(t('本地库已打开') + ' · ' + r.total + ' ' + t('件'));
        }).catch(function (e) { toast(String(e.message || e)); });
    } else if (k === 'importlib') {
      global.RDGearLib.openFromDisk(document.getElementById('libraryFile'), 'merge')
        .then(function (r) {
          if (!r) return;
          renderLibrary();
          toast(t('本地库已导入') + ' · +' + r.added);
        }).catch(function (e) { toast(String(e.message || e)); });
    } else if (k === 'exportlib') {
      global.RDGearLib.exportBackup().then(function () { toast(t('库文件已导出')); });
    } else if (k === 'libpath') {
      global.RDGearLib.setPath().then(function (dir) {
        if (!dir) return;
        toast(t('存储位置已更新') + ' · ' + dir);
      });
    } else if (k === 'importxlsx') {
      document.getElementById('gearXlsxFile').click();
    } else if (k === 'exportxlsx') {
      const n = global.RDGearBook.exportLibrary();
      toast(n ? t('Excel 设备表已导出（{0} 条）', n) : t('我的器材为空，已导出表头模板'));
    } else if (k === 'refxlsx') {
      global.RDGearBook.downloadReference();
      toast(t('参考表已生成'));
    }
  });

  /* V1.73: real .xlsx import (Excel / WPS / our own reference workbook). */
  document.getElementById('gearXlsxFile').addEventListener('change', function (ev) {
    const f = ev.target.files && ev.target.files[0];
    if (!f) return;
    global.RDGearBook.readFile(f).then(function (rows) {
      const r = global.RDGearBook.importRows(rows, 'merge');
      renderLibrary();
      toast(t('Excel 已导入（新增 {0} / 更新 {1} / 共 {2} 条）', r.added, r.updated, r.total));
    }).catch(function (e) { toast(String(e.message || e)); })
      .then(function () { ev.target.value = ''; });
  });

  /* V1.73: the "选项 ▾" dropdown was removed. Grid snap / port snap /
     orientation keep their dedicated topbar buttons; cable visibility now
     has one too, so no canvas option was lost. */
  document.getElementById('toggleCables').addEventListener('click', function () {
    R.state.ui.showCables = !R.state.ui.showCables;
    RR.renderCanvas();
    RR.renderStatus();
  });

  /* builder: batch port addition + derived "types / counts" readout */
  function builderStats() {
    if (!global.RDGearLib) return;
    /* builder rows have no dir field; tag each side before deriving counts */
    const ports = builder.ins.map(p => ({ n: p.n, s: p.s, d: 'in' }))
      .concat(builder.outs.map(p => ({ n: p.n, s: p.s, d: 'out' })));
    const st = global.RDGearLib.statsOf({ ports: ports });
    const host = document.getElementById('bStats');
    if (host) {
      host.textContent = t('输入 {0} 种 / {1} 口 · 输出 {2} 种 / {3} 口',
        st.inTypes, st.inPortTotal, st.outTypes, st.outPortTotal);
    }
  }
  function bulkAdd(kind) {
    const arr = kind === 'in' ? builder.ins : builder.outs;
    const el = document.getElementById(kind === 'in' ? 'bBulkIn' : 'bBulkOut');
    const n = Math.max(1, Math.min(64, Number(el && el.value) || 1));
    const last = arr[arr.length - 1];
    const sig = last ? last.s : 'sdi';
    const base = last ? last.n.replace(/\s*\d+$/, '') : (kind === 'in' ? 'In' : 'Out');
    for (let i = 0; i < n; i++) arr.push({ n: base + ' ' + (arr.length + 1), s: sig });
    renderBuilder();
    builderStats();
  }
  document.getElementById('bBulkAddIn').addEventListener('click', function () { bulkAdd('in'); });
  document.getElementById('bBulkAddOut').addEventListener('click', function () { bulkAdd('out'); });
  ['bAddIn', 'bAddOut'].forEach(function (id) {
    document.getElementById(id).addEventListener('click', function () { setTimeout(builderStats, 0); });
  });
  document.getElementById('gmBuild').addEventListener('click', function (ev) {
    if (ev.target.closest('[data-pb-del]')) setTimeout(builderStats, 0);
  });

  /* inspector: batch-add ports to a device on the canvas */
  document.getElementById('inspector').addEventListener('click', function (ev) {
    if (!ev.target.closest('#bulkAddPorts')) return;
    const one = R.sel.parse()[0];
    if (!one || one.type !== 'item') return;
    const dir = (document.getElementById('bulkDir') || {}).value || 'in';
    const sig = (document.getElementById('bulkSig') || {}).value || 'sdi';
    const n = Number((document.getElementById('bulkCount') || {}).value) || 1;
    const added = R.addPortsBulk(one.id, dir, sig, n);
    RR.renderAll();
    if (added) toast(t('已添加 {0} 个端口', added));
  });

  /* export menu */
  const menu = document.getElementById('exportMenu');
  document.getElementById('exportBtn').addEventListener('click', function (ev) {
    ev.stopPropagation();
    menu.classList.toggle('open');
  });
  document.addEventListener('click', function (ev) {
    menu.classList.remove('open');
    document.getElementById('plansMenu').classList.remove('open');
    newGearMenu.classList.remove('open');
  });
  menu.addEventListener('click', function (ev) {
    const act = ev.target.dataset.act;
    if (!act) return;
    menu.classList.remove('open');
    /* V1.73: list preview lives here now, free tier included */
    if (act === 'preview') { openBom('gear'); return; }
    /* 线材/设备清单类导出：免费版禁用 */
    if (act === 'patchcsv' || act === 'packcsv' || act === 'bomcsv' || act === 'cablecsv') {
      if (!gateListExport()) return;
    }
    if (act === 'png') EX.exportPNG();
    if (act === 'pdf') EX.exportPDF();
    if (act === 'patchcsv') EX.exportPatchCsv();
    if (act === 'packcsv') EX.exportPackCsv();
    if (act === 'bomcsv') EX.exportBomCsv();
    if (act === 'cablecsv') EX.exportCableCsv();
    if (act === 'json') EX.exportJson();
    if (act === 'load') document.getElementById('loadFile').click();
  });
  document.getElementById('loadFile').addEventListener('change', function (ev) {
    if (ev.target.files && ev.target.files[0]) EX.importJson(ev.target.files[0]);
    ev.target.value = '';
  });
  document.getElementById('patchCsv').addEventListener('click', function () {
    if (!gateListExport()) return;
    EX.exportPatchCsv();
  });

  /* tabs */
  function switchTab(tab) {
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    document.querySelectorAll('.tabpane').forEach(p => p.classList.toggle('on', p.id === 'pane-' + tab));
  }
  document.getElementById('tabs').addEventListener('click', function (ev) {
    const tab = ev.target.dataset.tab;
    if (tab) switchTab(tab);
  });

  /* packlist checks */
  document.getElementById('packList').addEventListener('change', function (ev) {
    const t = ev.target;
    if (!t.dataset.check) return;
    R.toggleCheck(t.dataset.check, t.dataset.key);
    RR.renderPack();
    RR.renderStatus();
  });

  /* tools */
  document.getElementById('toolset').addEventListener('click', function (ev) {
    const b = ev.target.closest('button[data-tool]');
    if (b) setTool(b.dataset.tool);
  });

  /* ---------------- project board ---------------- */

  const board = document.getElementById('board');
  let boardFilter = 'all';

  function openBoard() {
    board.classList.add('open');
    RR.renderBoard(boardFilter);
  }
  function closeBoard() { board.classList.remove('open'); }

  document.getElementById('boardBtn').addEventListener('click', openBoard);
  document.getElementById('boardClose').addEventListener('click', closeBoard);
  board.addEventListener('click', function (ev) {
    if (ev.target === board) closeBoard();
  });

  document.getElementById('boardTabs').addEventListener('click', function (ev) {
    const b = ev.target.closest('button[data-status]');
    if (!b) return;
    boardFilter = b.dataset.status;
    RR.renderBoard(boardFilter);
  });

  document.getElementById('boardNew').addEventListener('click', function () {
    const f = document.getElementById('newPlanForm');
    f.hidden = !f.hidden;
    if (!f.hidden) f.querySelector('[name=name]').focus();
  });

  document.getElementById('newPlanForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    const fd = new FormData(this);
    const name = String(fd.get('name') || '').trim();
    if (!name) return;
    newBlankPlan({
      name: name,
      client: String(fd.get('client') || ''),
      jobId: String(fd.get('jobId') || ''),
      status: String(fd.get('status') || 'active'),
      eventDate: String(fd.get('eventDate') || '')
    });
    this.reset();
    this.hidden = true;
    closeBoard();
    RR.renderBoard(boardFilter);
  });

  document.getElementById('boardGrid').addEventListener('click', function (ev) {
    const del = ev.target.closest('[data-del]');
    if (del) {
      ev.stopPropagation();
      if (confirm(t('彻底删除该计划？此操作不可撤销。'))) {
        R.deletePlan(del.dataset.del);
        RR.renderBoard(boardFilter);
        toast(t('计划已删除'));
      }
      return;
    }
    const card = ev.target.closest('[data-open]');
    if (card) {
      if (R.openPlan(card.dataset.open)) {
        R.sel.clear();
        document.getElementById('planName').value = R.state.plan.name;
        RT.clear();
        RR.renderAll();
        EX.fitView();
        closeBoard();
        toast(t('已打开：{0}', R.state.plan.name));
      }
    }
  });

  /* ---------------- bill of materials ---------------- */

  const bomEl = document.getElementById('bom');
  let bomTab = 'gear';

  function openBom(tab) {
    bomTab = tab || bomTab || 'gear';
    bomEl.classList.add('open');
    RR.renderBom(bomTab);
  }
  function closeBom() { bomEl.classList.remove('open'); }

  document.getElementById('bomBtn').addEventListener('click', function () { openBom('gear'); });
  document.getElementById('bomClose').addEventListener('click', closeBom);
  bomEl.addEventListener('click', function (ev) { if (ev.target === bomEl) closeBom(); });

  document.getElementById('bomTabs').addEventListener('click', function (ev) {
    const b = ev.target.closest('button[data-bom]');
    if (!b) return;
    bomTab = b.dataset.bom;
    RR.renderBom(bomTab);
  });

  document.getElementById('bomCsvGear').addEventListener('click', function () { if (!gateListExport()) return; EX.exportBomCsv(); });
  document.getElementById('bomCsvCable').addEventListener('click', function () { if (!gateListExport()) return; EX.exportCableCsv(); });
  document.getElementById('bomPrint').addEventListener('click', function () {
    if (!gateListExport()) return;
    RR.renderBom(bomTab);
    setTimeout(function () { window.print(); }, 80);
  });

  document.getElementById('keyBom').addEventListener('click', function () { openBom('cables'); });
  document.getElementById('packBom').addEventListener('click', function () { openBom('gear'); });

  /* ---- V1.72: editable cells + custom columns on EVERY schedule ---- */
  const bomBody = document.getElementById('bomBody');

  function commitNewCol(listId) {
    const inp = bomBody.querySelector('input.bom-new-col[data-list="' + listId + '"]');
    if (!inp) return;
    const res = R.addListCol(listId, inp.value);
    if (!res.ok) {
      if (res.reason === 'dup') EX.toast(t('栏位已存在'));
      else if (res.reason === 'empty') EX.toast(t('请填写栏位名称'));
      return;
    }
    RR.renderBom(bomTab);
    const next = bomBody.querySelector('input.bom-new-col[data-list="' + listId + '"]');
    if (next) next.focus();
  }

  bomBody.addEventListener('click', function (ev) {
    const del = ev.target.closest('[data-delcol]');
    if (del) {
      R.removeListCol(del.dataset.list || 'gear', del.dataset.delcol);
      RR.renderBom(bomTab);
      return;
    }
    const add = ev.target.closest('[data-addcol]');
    if (add) { commitNewCol(add.dataset.addcol); return; }
    const quick = ev.target.closest('[data-quickcol]');
    if (quick) {
      const res = R.addListCol(quick.dataset.list || 'gear', quick.dataset.quickcol);
      if (!res.ok && res.reason === 'dup') EX.toast(t('栏位已存在'));
      RR.renderBom(bomTab);
      return;
    }
    const notes = ev.target.closest('[data-addnotes]');
    if (notes) {
      const id = notes.dataset.addnotes;
      const res = R.addListCol(id, R.nextNotesName());
      if (!res.ok) EX.toast(t('栏位已存在'));
      RR.renderBom(bomTab);
      RR.renderInspector();
    }
  });
  bomBody.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && ev.target.matches && ev.target.matches('input.bom-new-col')) {
      ev.preventDefault();
      commitNewCol(ev.target.dataset.list || 'gear');
    }
  });
  bomBody.addEventListener('change', function (ev) {
    const inp = ev.target;
    if (!inp.matches) return;
    if (inp.matches('input.bom-col-name')) {
      const res = R.renameListCol(inp.dataset.list || 'gear', inp.dataset.col, inp.value);
      if (!res.ok) EX.toast(res.reason === 'dup' ? t('栏位已存在') : t('请填写栏位名称'));
      RR.renderBom(bomTab);
      RR.renderInspector();
      return;
    }
    if (inp.matches('input[data-editkey]')) {
      /* native cell -> device instance -> canvas / HUD / every CSV */
      R.setBomField(inp.dataset.editkey, inp.dataset.editfield, inp.value);
      RR.renderBom(bomTab);
      RR.renderCanvas();
      return;
    }
    if (inp.matches('input[data-customkey]')) {
      const listId = inp.dataset.list || 'gear';
      R.setListVal(listId, inp.dataset.customkey, inp.dataset.customcol, inp.value);
      /* refresh the footer sum without stealing focus from the cell */
      RR.renderBom(bomTab);
      const again = bomBody.querySelector('input[data-customkey="' + CSS.escape(inp.dataset.customkey) + '"][data-customcol="' + CSS.escape(inp.dataset.customcol) + '"]');
      if (again) { again.focus(); again.blur(); }
    }
  });

  /* ---------------- license / Pro ---------------- */

  function gateListExport() {
    if (LIC.isPro()) return true;
    EX.toast(t('免费版不能导出线材/设备清单，请升级 Pro'));
    openLicenseModal();
    return false;
  }

  const licModal = document.getElementById('licenseModal');
  const licBtn = document.getElementById('licenseBtn');
  const licKeyInput = document.getElementById('licKey');
  const licErr = document.getElementById('licErr');
  const licDeactivate = document.getElementById('licDeactivate');
  const licVipInput = document.getElementById('licVip');
  const licVipErr = document.getElementById('licVipErr');

  function renderLicenseBtn() {
    licBtn.textContent = LIC.isPro()
      ? (LIC.isVip() ? '★ ' + t('VIP 终身') : '★ ' + t('Pro 终身'))
      : t('免费版');
    licBtn.classList.toggle('pro', LIC.isPro());
  }

  function renderLicenseModal() {
    const pro = LIC.isPro();
    document.getElementById('licTitle').textContent =
      pro ? (LIC.isVip() ? t('VIP 终身') : t('Pro 终身')) : t('升级到 Pro');
    const st = document.getElementById('licStatus');
    if (pro) {
      const at = LIC.activatedAt() ? new Date(LIC.activatedAt()).toLocaleDateString() : '';
      st.innerHTML = '<span class="lic-badge pro">' + (LIC.isVip() ? 'VIP' : 'PRO') + '</span> ' +
        t('已激活 Pro，全部功能已解锁') + (at ? ' · ' + at : '');
    } else {
      st.innerHTML = '<span class="lic-badge free">FREE</span> ' + t('免费版不能导出线材/设备清单，请升级 Pro') +
        '<br><span style="font-size:11.5px">' + t('免费版导出的图会带有 ArcherQin 水印') + '</span>';
    }
    document.getElementById('licBuy').hidden = pro;
    document.getElementById('licVipBlock').hidden = pro;
    document.getElementById('licCodeBlock').hidden = true;   /* Ver1.1: reset code on reopen */
    document.getElementById('licPayCodeText').textContent = '';
    document.getElementById('licTicketErr').textContent = '';
    if (licXmlErr) licXmlErr.textContent = '';
    document.getElementById('licTicketText').value = LIC.exportTicket();
    licVipErr.textContent = '';
    licVipInput.value = '';
    licDeactivate.hidden = !pro;
    licErr.textContent = '';
    licKeyInput.value = '';
    const kb = document.getElementById('licKeyBlock');
    kb.hidden = !pro;
    if (pro) document.getElementById('licKeyText').textContent = LIC.key();
  }

  function openLicenseModal() {
    renderLicenseModal();
    licModal.classList.add('open');
  }
  function closeLicenseModal() { licModal.classList.remove('open'); }

  licBtn.addEventListener('click', openLicenseModal);
  document.getElementById('licClose').addEventListener('click', closeLicenseModal);
  licModal.addEventListener('click', function (ev) { if (ev.target === licModal) closeLicenseModal(); });
  licKeyInput.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') document.getElementById('licActivate').click();
  });
  const LIC_REASON = {
    empty: '请输入激活密钥',
    invalid: '密钥格式不正确，请检查后重试',
    unconfigured: '激活服务器未配置，请联系开发者或在 exe 旁放置 activation.json',
    network: '激活需要联网验证，请检查网络后重试（已激活设备可离线使用）',
    limit: '该密钥的激活名额已用尽，请换用其他密钥或联系开发者释放',
    unknown: '该密钥未登记（可能尚未售出），请确认后重试',
    nohwid: '设备标识缺失，无法激活'
  };
  document.getElementById('licActivate').addEventListener('click', function () {
    const btn = this;
    btn.disabled = true;
    LIC.activate(licKeyInput.value).then(function (res) {
      btn.disabled = false;
      if (!res.ok) {
        licErr.textContent = t(LIC_REASON[res.reason] || '密钥无效，请检查后重试');
        return;
      }
      renderLicenseModal();
      renderLicenseBtn();
      EX.toast(res.offline ? t('已沿用本地激活状态（联网后将自动复核）')
                          : t('已激活 Pro，全部功能已解锁'));
      if (!res.offline) setTimeout(closeLicenseModal, 1400);
    }).catch(function () {
      btn.disabled = false;
      licErr.textContent = t('激活过程出错，请稍后重试');
    });
  });
  licDeactivate.addEventListener('click', function () {
    LIC.deactivate().then(function () {
      renderLicenseModal();
      renderLicenseBtn();
      EX.toast(t('已退出 Pro 激活'));
    });
  });

  /* VIP 码：本地兑换，输入即解锁全功能 */
  function redeemVip() {
    const btn = document.getElementById('licVipBtn');
    btn.disabled = true;
    LIC.activateVip(licVipInput.value).then(function (res) {
      btn.disabled = false;
      if (!res.ok) {
        licVipErr.textContent = t(res.reason === 'vipEmpty' ? '请输入 VIP 码' : 'VIP 码不正确');
        return;
      }
      licVipErr.textContent = '';
      renderLicenseModal();
      renderLicenseBtn();
      RR.renderAll();
      EX.toast(t('已通过 VIP 码解锁全功能'));
      setTimeout(closeLicenseModal, 1200);
    }).catch(function () {
      btn.disabled = false;
      licVipErr.textContent = t('兑换过程出错，请稍后重试');
    });
  }
  document.getElementById('licVipBtn').addEventListener('click', redeemVip);
  licVipInput.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') redeemVip();
  });
  document.getElementById('licCopy').addEventListener('click', function () {
    copyText(LIC.key());
  });

  /* Ver1.26c: 授权票据互通 —— 一端导出，另一端导入即可获得相同授权。 */
  const licTicketText = document.getElementById('licTicketText');
  const licTicketErr = document.getElementById('licTicketErr');
  document.getElementById('licExportTicket').addEventListener('click', function () {
    const token = LIC.exportTicket();
    if (!token) { licTicketErr.textContent = t('当前没有可导出的授权票据，请先激活或兑换 VIP'); return; }
    licTicketText.value = token;
    copyText(token);
    licTicketErr.textContent = '';
    EX.toast(t('授权票据已复制到剪贴板，可粘贴到另一个版本导入'));
  });
  document.getElementById('licImportTicket').addEventListener('click', function () {
    const btn = this;
    btn.disabled = true;
    LIC.importTicket(licTicketText.value).then(function (res) {
      btn.disabled = false;
      if (!res.ok) {
        licTicketErr.textContent = t(res.reason === 'empty' ? '请先粘贴授权票据' : '授权票据无效');
        return;
      }
      licTicketErr.textContent = '';
      renderLicenseModal();
      renderLicenseBtn();
      RR.renderAll();
      EX.toast(res.vip ? t('已导入授权票据，VIP 已解锁') : t('已导入授权票据，Pro 已解锁'));
      setTimeout(closeLicenseModal, 1200);
    }).catch(function () {
      btn.disabled = false;
      licTicketErr.textContent = t('导入过程出错，请稍后重试');
    });
  });

  /* ---------- Ver1.27: XML 同步包（授权 + 预设库） ---------- */
  const SYNC = global.RDSync;
  const licXmlErr = document.getElementById('licXmlErr');
  const licXmlFile = document.getElementById('licXmlFile');

  function exportSyncXml() {
    if (!SYNC) { EX.toast(t('同步模块未加载')); return; }
    try {
      const xml = SYNC.buildXml({
        ticket: LIC.exportTicket(),
        presets: R.presets(),
        tier: LIC.tier()
      });
      const name = SYNC.downloadXml(xml);
      const box = R.presets();
      licXmlErr.textContent = '';
      EX.toast(t('已导出 XML 同步包：{0}（{1} 个栏位预设 / {2} 个计划预设）',
        name, box.cols.length, box.plans.length));
    } catch (e) {
      licXmlErr.textContent = t('导出失败：{0}', String(e && e.message || e));
    }
  }

  function importSyncXml() {
    if (!SYNC) { EX.toast(t('同步模块未加载')); return; }
    licXmlFile.value = '';
    licXmlFile.click();
  }

  licXmlFile.addEventListener('change', function () {
    const file = licXmlFile.files && licXmlFile.files[0];
    if (!file) return;
    licXmlErr.textContent = '';
    SYNC.readFile(file, function (res) {
      if (!res || !res.ok) {
        const MAP = {
          empty: '文件为空', tooLarge: '文件超过 10MB', notSyncFile: '不是 Archer 同步包 XML',
          noPresets: '缺少预设数据', badEncoding: '预设编码无效', badJson: '预设 JSON 无效',
          badShape: '预设结构不正确', integrity: '文件校验失败（可能被修改或截断）',
          readFailed: '读取文件失败'
        };
        licXmlErr.textContent = t(MAP[(res && res.reason) || 'invalid'] || '同步包无效');
        return;
      }
      const box = R.presets();
      const presRes = R.importPresets(res.presets, { overwrite: true });
      if (!presRes.ok) {
        licXmlErr.textContent = t('预设导入失败：本地存储不可用');
        return;
      }
      const after = R.presets();
      const licTask = res.ticket
        ? LIC.importTicket(res.ticket)
        : Promise.resolve({ ok: true, skipped: true });
      licTask.then(function (lr) {
        licXmlErr.textContent = '';
        renderLicenseModal();
        renderLicenseBtn();
        renderAbout();
        if (typeof renderPlansMenu === 'function') renderPlansMenu();
        RR.renderAll();
        const detail = '+' + (after.cols.length - box.cols.length) + '/' +
          (after.plans.length - box.plans.length);
        let msg = t('已导入 XML 同步包：栏位 {0} 个，计划 {1} 个（{2}）',
          after.cols.length, after.plans.length, detail);
        if (res.ticket) msg += lr.ok
          ? (lr.vip ? ' · ' + t('VIP 已解锁') : ' · ' + t('Pro 已解锁'))
          : ' · ' + t('票据无效，仅导入了预设');
        EX.toast(msg);
      }).catch(function () {
        licXmlErr.textContent = t('授权票据导入出错，预设已导入');
        renderPlansMenu();
        RR.renderAll();
      });
    });
  });

  document.getElementById('licExportXml').addEventListener('click', exportSyncXml);
  document.getElementById('licImportXml').addEventListener('click', importSyncXml);

  /* ---------- Ver1.27: 关于 / 咨询 ---------- */
  const ABOUT_KEY = 'archer.contact.v1';
  const aboutModal = document.getElementById('aboutModal');
  const aboutForm = document.getElementById('aboutForm');

  function readAbout() {
    try {
      const rec = JSON.parse(localStorage.getItem(ABOUT_KEY) || 'null');
      return (rec && typeof rec === 'object') ? rec : {};
    } catch (e) { return {}; }
  }
  function writeAbout(rec) {
    try { localStorage.setItem(ABOUT_KEY, JSON.stringify(rec)); return true; }
    catch (e) { return false; }
  }
  function renderAbout() {
    const pro = LIC.isPro();
    const badge = document.getElementById('aboutBadge');
    badge.textContent = LIC.isVip() ? 'VIP' : (pro ? 'PRO' : 'FREE');
    badge.className = 'lic-badge ' + (pro ? 'pro' : 'free');
    const rec = readAbout();
    document.getElementById('aboutName').value = rec.name || '';
    document.getElementById('aboutContact').value = rec.contact || '';
    document.getElementById('aboutEmailInput').value = rec.email || '';
    ['aboutName', 'aboutContact', 'aboutEmailInput'].forEach(function (id) {
      document.getElementById(id).disabled = !pro;
    });
    aboutForm.classList.toggle('locked', !pro);
    document.getElementById('aboutFreeNote').hidden = pro;
    document.getElementById('aboutErr').textContent = '';
  }
  function openAbout() { renderAbout(); aboutModal.classList.add('open'); }
  function closeAbout() { aboutModal.classList.remove('open'); }
  function aboutProfile() {
    const rec = readAbout();
    return {
      name: String(document.getElementById('aboutName').value || '').trim() || rec.name || '',
      contact: String(document.getElementById('aboutContact').value || '').trim() || rec.contact || '',
      email: String(document.getElementById('aboutEmailInput').value || '').trim() || rec.email || ''
    };
  }
  function aboutMessage() {
    const p = aboutProfile();
    const tier = LIC.isVip() ? 'VIP' : (LIC.isPro() ? 'Pro' : 'Free');
    return [
      t('Archer Diagram 咨询信息'),
      '---------------------------',
      t('版本') + ': Ver1.28j',
      t('授权') + ': ' + tier,
      t('姓名') + ': ' + (p.name || '-'),
      t('联系方式') + ': ' + (p.contact || '-'),
      t('邮箱') + ': ' + (p.email || '-'),
      t('付款验证码') + ': ' + (LIC.isPro() ? LIC.paymentCode() : '-')
    ].join('\n');
  }
  document.getElementById('aboutBtn').addEventListener('click', openAbout);
  document.getElementById('aboutClose').addEventListener('click', closeAbout);
  aboutModal.addEventListener('click', function (ev) { if (ev.target === aboutModal) closeAbout(); });
  document.getElementById('aboutCopyWechat').addEventListener('click', function () { copyText('legolasqlh'); });
  document.getElementById('aboutCopyEmail').addEventListener('click', function () { copyText('legolasqlh@gmail.com'); });
  document.getElementById('aboutSave').addEventListener('click', function () {
    if (!LIC.isPro()) { EX.toast(t('仅付费 / VIP 用户可保存联系资料')); return; }
    const p = aboutProfile();
    if (!p.name && !p.contact && !p.email) {
      document.getElementById('aboutErr').textContent = t('请至少填写一项资料');
      return;
    }
    document.getElementById('aboutErr').textContent = '';
    if (!writeAbout(p)) { document.getElementById('aboutErr').textContent = t('保存失败：本地存储不可用'); return; }
    EX.toast(t('联系资料已保存在本机'));
  });
  document.getElementById('aboutCopyMsg').addEventListener('click', function () {
    if (!LIC.isPro()) { EX.toast(t('仅付费 / VIP 用户可生成咨询信息')); return; }
    copyText(aboutMessage());
    EX.toast(t('咨询信息已复制，可粘贴到微信或邮件'));
  });
  document.getElementById('aboutMail').addEventListener('click', function () {
    if (!LIC.isPro()) { EX.toast(t('仅付费 / VIP 用户可发送咨询邮件')); return; }
    const body = aboutMessage();
    const href = 'mailto:legolasqlh@gmail.com?subject=' +
      encodeURIComponent(t('Archer Diagram 咨询')) + '&body=' + encodeURIComponent(body);
    const a = document.createElement('a');
    a.href = href;
    document.body.appendChild(a);
    a.click();
    a.remove();
  });

  /* Ver1.1: 付款成功后确认 → 生成 ArcherQin 验证码 + 联系电话 */
  function copyText(txt) {
    function fallback() {
      try {
        const ta = document.createElement('textarea');
        ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      } catch (e) { /* last resort: surface the text in a toast */ EX.toast(txt); }
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        /* writeText returns a promise that rejects when the document is not
           focused (e.g. headless / automation). Handle it instead of leaving
           an unhandled rejection. */
        const p = navigator.clipboard.writeText(txt);
        if (p && typeof p.catch === 'function') p.catch(fallback);
      } else fallback();
      EX.toast(t('已复制'));
    } catch (e) { fallback(); }
  }
  document.getElementById('licPaidConfirm').addEventListener('click', function () {
    const code = LIC.paymentCode();
    document.getElementById('licPayCodeText').textContent = code;
    document.getElementById('licCodeBlock').hidden = false;
    EX.toast(t('已生成 ArcherQin 验证码'));
  });
  document.getElementById('licPayCopy').addEventListener('click', function () {
    const code = document.getElementById('licPayCodeText').textContent;
    if (code) copyText(code);
  });

  /* ---------------- clipboard: Ctrl+C / Ctrl+V ---------------- */

  /* Canvas-internal clipboard. Text labels are the primary use case, but
     selected gear and zones ride along too, so Ctrl+C/V behaves like any
     diagram editor. Each successive paste steps another 24 px so copies
     never land exactly on top of each other. */
  let clipboard = null;
  /* Ver1.28d: maps source groupId → fresh groupId for one paste operation,
     shared across the multiple rebuildPastedCables calls (internal/external). */
  let pasteGroupMap = {};
  let pasteSerial = 0;

  function copySelection() {
    const plan = R.state.plan;
    const labels = R.sel.ofType('label').map(id => plan.labels.find(l => l.id === id)).filter(Boolean);
    const items = R.sel.ofType('item').map(id => R.itemById(id)).filter(Boolean);
    const zones = R.sel.ofType('zone').map(id => plan.zones.find(z => z.id === id)).filter(Boolean);
    if (!labels.length && !items.length && !zones.length) {
      toast(t('请先选中要复制的对象'));
      return false;
    }
    /* Ver1.28b: carry cables whose SOURCE (output) is one of the copied items.
       Preserving the group's internal wiring needs the port-id map built at
       paste time; cables leaving the group are offered for reconnection there. */
    const itemIdSet = new Set(items.map(i => i.id));
    const cables = plan.cables.filter(c => c && c.from && itemIdSet.has(c.from.itemId) && c.to)
      .map(c => JSON.parse(JSON.stringify(c)));
    clipboard = {
      labels: labels.map(l => JSON.parse(JSON.stringify(l))),
      items: items.map(i => JSON.parse(JSON.stringify(i))),
      zones: zones.map(z => JSON.parse(JSON.stringify(z))),
      cables: cables
    };
    pasteSerial = 0;
    /* a lone text label also goes to the OS clipboard as plain text */
    if (labels.length === 1 && !items.length && !zones.length &&
        navigator.clipboard && navigator.clipboard.writeText) {
      try {
        const p = navigator.clipboard.writeText(labels[0].text || '');
        if (p && p.catch) p.catch(() => {});
      } catch (e) { /* clipboard permission denied — internal copy still works */ }
    }
    toast(t('已复制到剪贴板'));
    return true;
  }

  /* Ver1.28b: rebuild cables from a pasted group using src→new id maps.
     `external` cables (destination device not part of the paste) are handled
     separately so we can ask the user what to do with their output side. */
  function rebuildPastedCables(plan, srcCables, itemMap, portMap, mode) {
    let made = 0, externalSkipped = 0;
    srcCables.forEach(src => {
      const newFromItem = itemMap[src.from.itemId];
      const newFromPort = portMap[src.from.portId];
      if (!newFromItem || !newFromPort) return;           // source not in group
      const dstInGroup = !!itemMap[src.to.itemId] && !!portMap[src.to.portId];
      let toItem = itemMap[src.to.itemId], toPort = portMap[src.to.portId];
      if (!dstInGroup) {
        /* Output leaves the pasted group → terminate it on the original
           target device. Ask mode: 'attach' = find another free input port of
           the same signal on that device; 'detach' = drop (custom wiring). */
        if (mode !== 'attach') { externalSkipped++; return; }
        const target = R.itemById(src.to.itemId);
        if (!target) { externalSkipped++; return; }
        const booked = new Set(plan.cables.map(c => c.to && c.to.itemId + ':' + c.to.portId));
        const free = (target.ports || []).find(p =>
          p.dir === 'in' && p.signal === src.signal && !booked.has(target.id + ':' + p.id));
        if (!free) { externalSkipped++; return; }
        toItem = target.id; toPort = free.id;
      }
      /* Ver1.28d: remap bundle id so pasted wires form their own group. Only
         remap when at least one sibling lands, otherwise a lone wire is ungrouped. */
      let newGroup = '';
      if (src.groupId) {
        if (!pasteGroupMap[src.groupId]) pasteGroupMap[src.groupId] = R.uid();
        newGroup = pasteGroupMap[src.groupId];
      }
      const c = {
        id: R.uid(),
        from: { itemId: newFromItem, portId: newFromPort },
        to: { itemId: toItem, portId: toPort },
        signal: src.signal || 'sdi',
        length: src.length == null ? 5 : src.length,
        label: src.label || '',
        lane: src.lane || 0,
        notes: src.notes || '',
        groupId: newGroup,
        wp: null   /* manual waypoints are in old world coords — drop them */
      };
      plan.cables.push(c);
      made++;
    });
    return { made: made, externalSkipped: externalSkipped };
  }

  function hasExternalCables(srcCables) {
    if (!srcCables || !srcCables.length) return false;
    const itemSet = new Set((clipboard.items || []).map(i => i.id));
    return srcCables.some(c => c && c.from && itemSet.has(c.from.itemId) && c.to && !itemSet.has(c.to.itemId));
  }

  function pasteClipboard() {
    if (!clipboard) { toast(t('剪贴板为空')); return false; }
    const plan = R.state.plan;
    pasteSerial += 1;
    const off = 24 * pasteSerial;
    const newSel = [];
    const itemMap = {}, portMap = {};
    pasteGroupMap = {};   /* Ver1.28d: fresh bundle ids for this paste */
    R.pushHistory();
    clipboard.labels.forEach(src => {
      const c = Object.assign({}, src, { id: R.uid(), x: src.x + off, y: src.y + off });
      plan.labels.push(c);
      newSel.push('label:' + c.id);
    });
    clipboard.items.forEach(src => {
      const c = JSON.parse(JSON.stringify(src));
      c.id = R.uid();
      c.x += off; c.y += off;
      c.ports = (c.ports || []).map(p => {
        const nid = R.uid();
        portMap[p.id] = nid;
        return { id: nid, name: p.name, signal: p.signal, dir: p.dir, note: p.note || '' };
      });
      itemMap[src.id] = c.id;
      /* Ver1.25: pasted copies get a "No.N" suffix on the label (canvas-visible).
         Same-type is decided by the equipment name, which stays untouched.
         Paste works on a detached snapshot, so the original on the canvas is
         not renamed here — an unnumbered same-type item counts as No.1. */
      const typeBase = R.copyTypeBase(src.name);
      const seq = R.labelCopyNums(typeBase, src.label, plan.items, true);
      const parsed = R.parseNoSuffix(src.label);
      c.label = R.formatNoSuffix(parsed.base || typeBase, seq.copyNo);
      plan.items.push(c);
      newSel.push('item:' + c.id);
    });
    clipboard.zones.forEach(src => {
      const c = Object.assign({}, src, { id: R.uid(), x: src.x + off, y: src.y + off });
      plan.zones.push(c);
      newSel.push('zone:' + c.id);
    });

    /* Ver1.28b: reconnect cables. Group-internal wiring is always restored;
       outputs leaving the group trigger a one-time choice. */
    let cableRes = { made: 0, externalSkipped: 0 };
    const cables = clipboard.cables || [];
    const external = hasExternalCables(cables);
    if (external) {
      const attach = confirm(t('复制的设备中有 output 已连线到组外终端设备。\n确定：改接到该设备其它空闲的同信号 input；\n取消：暂时不连接（稍后自定义连线）。'));
      const internalOnly = cables.filter(c => itemMap[c.to.itemId] && portMap[c.to.portId]);
      const externalOnly = cables.filter(c => !itemMap[c.to.itemId] || !portMap[c.to.portId]);
      cableRes = rebuildPastedCables(plan, internalOnly, itemMap, portMap, 'attach');
      if (attach) {
        const ext = rebuildPastedCables(plan, externalOnly, itemMap, portMap, 'attach');
        cableRes.made += ext.made;
        cableRes.externalSkipped += ext.externalSkipped;
      } else {
        cableRes.externalSkipped += externalOnly.length;
      }
    } else if (cables.length) {
      cableRes = rebuildPastedCables(plan, cables, itemMap, portMap, 'attach');
    }

    R.syncPortNotes();
    R.state.ui.sel = new Set(newSel);
    R.save();
    RR.renderAll();
    const base = t('已粘贴 {0} 个对象', newSel.length);
    toast(base + (cableRes.made ? ' · ' + t('含 {0} 根连线', cableRes.made) : '') +
      (cableRes.externalSkipped ? ' · ' + t('{0} 根输出未连接', cableRes.externalSkipped) : ''));
    return true;
  }

  /* Plain text pasted from outside becomes a new text label on the canvas.
     Internal object copies take precedence (handled by Ctrl+V above). */
  document.addEventListener('paste', function (ev) {
    const tag = (ev.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (document.querySelector('.overlay.open')) return;
    if (clipboard) return;
    const text = ev.clipboardData && ev.clipboardData.getData('text/plain');
    if (!text || !text.trim()) return;
    ev.preventDefault();
    const r = stage.getBoundingClientRect();
    const w = ui.cursor || { x: (r.width / 2 - ui.panX) / ui.zoom, y: (r.height / 2 - ui.panY) / ui.zoom };
    R.pushHistory();
    const l = {
      id: R.uid(), x: R.snap(w.x), y: R.snap(w.y),
      text: text.trim().slice(0, 300), size: 14, color: '#8fa1b3'
    };
    R.state.plan.labels.push(l);
    R.sel.clear();
    R.sel.set('label', l.id);
    R.save();
    RR.renderAll();
    toast(t('已粘贴为文本标签'));
  });

  /* ---------------- keyboard ---------------- */

  document.addEventListener('keydown', function (ev) {
    const tag = (ev.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
    /* Ver1.26b: an open dialog owns the keyboard. Without this guard,
       Delete / Ctrl+Z / arrow keys silently changed the canvas behind it. */
    const modalOpen = !!document.querySelector('.overlay.open');

    if (ev.code === 'Space' && !typing && !modalOpen) { spaceDown = true; stage.classList.add('panning'); }

    if (typing) {
      if (ev.key === 'Escape') ev.target.blur();
      return;
    }
    if (modalOpen && ev.key !== 'Escape') return;

    if (ev.key === 'Escape') {
      if (licModal.classList.contains('open')) { closeLicenseModal(); return; }
      if (recoModal.classList.contains('open')) { closeReco(); return; }
      if (bomEl.classList.contains('open')) { closeBom(); return; }
      if (gearModal.classList.contains('open')) { gearModal.classList.remove('open'); return; }
      if (board.classList.contains('open')) { closeBoard(); return; }
      if (ui.pendingCable) {
        cancelCableGesture();
      } else {
        restorePickup();
        R.sel.clear();
        RR.renderAll();
      }
      return;
    }

    const mod = ev.ctrlKey || ev.metaKey;
    if (mod && ev.key.toLowerCase() === 'z') {
      ev.preventDefault();
      if (ev.shiftKey ? R.redo() : R.undo()) RR.renderAll();
      return;
    }
    if (mod && ev.key.toLowerCase() === 'y') { ev.preventDefault(); if (R.redo()) RR.renderAll(); return; }
    if (mod && ev.key.toLowerCase() === 'd') { ev.preventDefault(); duplicateSelection(); return; }
    if (mod && ev.key.toLowerCase() === 's') { ev.preventDefault(); EX.exportJson(); return; }
    if (mod && ev.key.toLowerCase() === 'c') { ev.preventDefault(); copySelection(); return; }
    if (mod && ev.key.toLowerCase() === 'v') { ev.preventDefault(); pasteClipboard(); return; }
    if (mod && ev.key.toLowerCase() === 'a') {
      ev.preventDefault();
      R.state.ui.sel = new Set(R.state.plan.items.map(i => 'item:' + i.id));
      RR.renderAll();
      return;
    }

    /* Ver1.24: only Delete removes objects. Backspace is reserved for text
       editing (it reaches here only when nothing is focused); on the canvas
       it must never delete a device. */
    if (ev.key === 'Delete') {
      if (R.removeSelection()) RR.renderAll();
      return;
    }
    if (ev.key === 'Backspace') { return; }
    if (ev.key === 'f' || ev.key === 'F') { EX.fitView(); return; }
    if (ev.key === 'b' || ev.key === 'B') { openBom(bomTab); return; }
    if (ev.key === 'o' || ev.key === 'O') { toggleOrientation(); return; }
    if (ev.key === 'g' || ev.key === 'G') {
      ui.snap = !ui.snap;
      RR.renderStatus();
      return;
    }
    if (!ui.pendingCable && (ev.key === 'd' || ev.key === 'D')) {
      const cid = R.sel.ofType('cable')[0];
      if (cid) { R.deleteCable(cid); RR.renderAll(); toast(t('已删除该线缆')); return; }
    }
    if (!ui.pendingCable && (ev.key === 'l' || ev.key === 'L')) {
      const cid = R.sel.ofType('cable')[0];
      const c = cid && R.state.plan.cables.find(x => x.id === cid);
      if (c) {
        R.pushHistory();
        c.label = c.label ? '' : 'A-001';
        R.save();
        RR.renderAll();
        return;
      }
    }

    const map = { v: 'select', c: 'cable', z: 'zone', t: 'text', i: 'image', h: 'pan', m: 'marquee' };
    const t = map[ev.key.toLowerCase()];
    if (t) { setTool(t); return; }

    if (ev.key.startsWith('Arrow') && R.sel.count()) {
      ev.preventDefault();
      const step = ev.shiftKey ? 1 : 8;
      const dx = ev.key === 'ArrowLeft' ? -step : ev.key === 'ArrowRight' ? step : 0;
      const dy = ev.key === 'ArrowUp' ? -step : ev.key === 'ArrowDown' ? step : 0;
      const cables = R.sel.ofType('cable');
      if (!R.sel.ofType('item').length && cables.length === 1 &&
          ui.activeSeg && ui.activeSeg.id === cables[0] && nudgeLeg(dx, dy)) return;
      R.pushHistory();
      R.sel.ofType('item').forEach(id => {
        const it = R.itemById(id);
        if (it) { it.x += dx; it.y += dy; }
      });
      R.save();
      RR.renderCanvas();
    }
  });

  document.addEventListener('keyup', function (ev) {
    if (ev.code === 'Space') { spaceDown = false; stage.classList.remove('panning'); }
  });

  function duplicateSelection() {
    const ids = R.sel.ofType('item');
    if (!ids.length) return;
    const plan = R.state.plan;
    R.pushHistory();
    const newIds = [];
    const itemMap = {}, portMap = {};
    pasteGroupMap = {};   /* Ver1.28d: fresh bundle ids for this duplicate */
    ids.forEach(id => {
      const src = R.itemById(id);
      if (!src) return;
      const copy = JSON.parse(JSON.stringify(src));
      copy.id = R.uid();
      copy.x += 24; copy.y += 24;
      copy.ports = copy.ports.map(p => {
        const nid = R.uid();
        portMap[p.id] = nid;
        return { id: nid, name: p.name, signal: p.signal, dir: p.dir, note: p.note || '' };
      });
      itemMap[src.id] = copy.id;
      /* Ver1.25: same-type (same equipment name) copies get a "No.N" suffix
         written to the LABEL so it is visible on the canvas. The source gets
         No.1 if not yet numbered; the copy takes the next number. */
      const typeBase = R.copyTypeBase(src.name);
      const seq = R.labelCopyNums(typeBase, src.label, plan.items, false);
      const srcParsed = R.parseNoSuffix(src.label);
      const labelBase = srcParsed.base || typeBase;
      if (!srcParsed.n) {
        src.label = R.formatNoSuffix(labelBase, seq.srcNo);
      }
      copy.label = R.formatNoSuffix(labelBase, seq.copyNo);
      plan.items.push(copy);
      newIds.push(copy.id);
    });

    /* Ver1.28b: keep internal wiring; ask about outputs leaving the group. */
    const idSet = new Set(ids);
    const srcCables = plan.cables.filter(c => c && c.from && idSet.has(c.from.itemId) && c.to)
      .map(c => JSON.parse(JSON.stringify(c)));
    if (srcCables.length) {
      const internalOnly = srcCables.filter(c => itemMap[c.to.itemId] && portMap[c.to.portId]);
      const externalOnly = srcCables.filter(c => !itemMap[c.to.itemId] || !portMap[c.to.portId]);
      const res = rebuildPastedCables(plan, internalOnly, itemMap, portMap, 'attach');
      if (externalOnly.length) {
        const attach = confirm(t('复制的设备中有 output 已连线到组外终端设备。\n确定：改接到该设备其它空闲的同信号 input；\n取消：暂时不连接（稍后自定义连线）。'));
        if (attach) {
          const ext = rebuildPastedCables(plan, externalOnly, itemMap, portMap, 'attach');
          res.made += ext.made;
          res.externalSkipped += ext.externalSkipped;
        } else {
          res.externalSkipped += externalOnly.length;
        }
      }
      if (res.made) toast(t('同时复制了 {0} 根组内连线', res.made));
    }

    R.syncPortNotes();
    R.state.ui.sel = new Set(newIds.map(i => 'item:' + i));
    R.save();
    RR.renderAll();
    toast(t('已复制 {0} 个器材', newIds.length));
  }

  function renderCableTypeSelect() {
    const sel = document.getElementById('cableType');
    sel.innerHTML = D.SIGNAL_KEYS.map(k =>
      '<option value="' + k + '"' + (k === ui.cableSignal ? ' selected' : '') + '>' + D.SIGNALS[k].label + '</option>').join('');
  }

  /* ---------------- theme ---------------- */

  const THEME_KEY = 'rd-theme';

  function refreshThemeBtn() {
    const b = document.getElementById('themeBtn');
    if (!b) return;
    const dark = D.getTheme() === 'dark';
    b.textContent = (dark ? '🌙 ' : '☀️ ') + t(dark ? '暗色' : '亮色');
    refreshOptionsMenu();   /* V1.77: keep the Options pop-up state in sync */
  }

  function applyTheme(name, render) {
    document.documentElement.dataset.theme = name;
    D.setTheme(name);
    try { localStorage.setItem(THEME_KEY, name); } catch (e) { /* ignore */ }
    refreshThemeBtn();
    if (render) RR.renderAll();
  }

  document.getElementById('themeBtn').addEventListener('click', function () {
    applyTheme(D.getTheme() === 'dark' ? 'light' : 'dark', true);
  });

  /* ---------------- boot ---------------- */

  function boot() {
    var savedTheme = 'dark';
    try { savedTheme = localStorage.getItem(THEME_KEY) || 'dark'; } catch (e) { /* ignore */ }
    applyTheme(savedTheme, false);
    RDLang.apply(document);        /* static labels: topbar, overlays, statusbar */
    R.ensureSeed();
    if (!R.load()) {
      R.state.plan = R.newPlan({ name: 'Untitled plan' });
      R.save();
    }

    renderCableTypeSelect();
    renderLicenseBtn();
    renderLibrary();

    document.getElementById('planName').value = R.state.plan.name;
    setTool('select');
    RR.renderAll();
    RR.renderBoard('all');
    /* drawings live outside the plan JSON — restore their bytes, then redraw */
    if (global.RDAssets) {
      global.RDAssets.loadAll(R.underlays(), function () { RR.renderAll(); });
    }
    setTimeout(function () { EX.fitView(); }, 40);

    window.addEventListener('resize', function () { RR.renderCanvas(); });

    /* 机会性复核在线激活状态（服务器作废的密钥自动降级） */
    LIC.verifyOnLaunch().then(function () {
      if (!LIC.isPro()) { renderLicenseBtn(); }
    });
  }

  global.RDUi = { boot, setTool, zoomAt, renderLibrary, openGearModal, openBoard, toggleOrientation };
  boot();
})(window);
