/* Archer Digram — rendering (SVG plan canvas + side panels + project board) */

(function (global) {
  'use strict';

  const D = global.RDData;
  const R = global.RD;
  const RT = global.RDRoute;
  const T = D.typeInfo;
  const PAL = () => D.palette();
  const t = global.RDLang ? global.RDLang.t : (s) => s;

  /* Ver1.26b: escape for BOTH text and attribute contexts. A single quote,
     backtick or newline inside an attribute was enough to break out of a
     double-quoted SVG attribute in an imported plan. */
  const escAttr = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
    .replace(/`/g, '&#96;').replace(/\r/g, '&#13;').replace(/\n/g, '&#10;');
  const esc = escAttr;

  /* Only plain #RRGGBB values are accepted for user-supplied colours. */
  const safeColor = (v, fallback) => {
    const s = String(v == null ? '' : v).trim();
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s : (fallback || '#4c8dff');
  };

  /* External links from imported files must be HTTPS. */
  const safeHref = (v) => {
    const s = String(v == null ? '' : v).trim();
    return /^https:\/\/[^\s"'<>]+$/i.test(s) ? s : '#';
  };

  const clip = (s, n) => {
    s = String(s || '');
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  };

  const sigColor = (k) => T(k).color;
  const sigLabel = (k) => T(k).label;
  const sigShort = (k) => T(k).short;

  function portKey(p) { return p.itemId + ':' + p.portId; }
  function samePort(a, b) { return !!a && !!b && a.itemId === b.itemId && a.portId === b.portId; }

  /* Ver1.28a: find the cable attached to a specific port and describe its
     peer. `from` is always the output side, `to` the input side (store.connect). */
  function cableAtPort(itemId, portId) {
    const cs = (R.state.plan && R.state.plan.cables) || [];
    for (let i = 0; i < cs.length; i++) {
      const c = cs[i];
      if (!c.from || !c.to) continue;
      if (c.from.itemId === itemId && c.from.portId === portId) return { cable: c, side: 'from' };
      if (c.to.itemId === itemId && c.to.portId === portId) return { cable: c, side: 'to' };
    }
    return null;
  }

  /* Ver1.28k: input ports show only the source, output ports only the
     receiver. Kept in sync with store.chainTextForPort (which owns p.note). */
  function portPeerText(it, p) {
    const cs = (R.state.plan && R.state.plan.cables) || [];
    const dev = d => clip(d.label || d.name || '', 9);
    const port = pp => pp && pp.name ? '/' + clip(pp.name, 6) : '';
    const links = [];
    for (let i = 0; i < cs.length && links.length < 2; i++) {
      const c = cs[i];
      if (!c.from || !c.to) continue;
      const touches = (c.from.itemId === it.id && c.from.portId === p.id) ||
        (c.to.itemId === it.id && c.to.portId === p.id);
      if (!touches) continue;
      const src = R.itemById(c.from.itemId), dst = R.itemById(c.to.itemId);
      if (!src || !dst) continue;
      const source = t('来源') + ' ' + dev(src) + port(R.portOf(src, c.from.portId));
      const receiver = t('接收') + ' ' + dev(dst) + port(R.portOf(dst, c.to.portId));
      if (p.dir === 'in') links.push(source);
      else if (p.dir === 'out') links.push(receiver);
      else links.push(source + ' → ' + receiver);
    }
    return links.join(' / ');
  }

  /* ---------------- cable geometry (memoised per frame) ---------------- */

  function inflate(it, pad) {
    const m = R.metrics(it);
    return { x1: it.x - pad, y1: it.y - pad, x2: it.x + m.w + pad, y2: it.y + m.h + pad };
  }

  function computeRoute(cable, ep) {
    /* A manual run wins — the user dragged these legs and expects them to
       stay put (obstacles are ignored so it goes exactly where placed). */
    if (cable.wp && (!Array.isArray(cable.wp) || cable.wp.length)) return RT.manRoute(ep.a, ep.b, cable.wp);
    /* Endpoints are obstacles too: a cable leaves along the port normal (the
       stub sits outside the 11px inflation), so a backward run has to walk
       around its own gear instead of cutting through it. */
    const ends = [ep.itemA.id, ep.itemB.id];
    const bx1 = Math.min(ep.a.x, ep.b.x) - 150, by1 = Math.min(ep.a.y, ep.b.y) - 150;
    const bx2 = Math.max(ep.a.x, ep.b.x) + 150, by2 = Math.max(ep.a.y, ep.b.y) + 150;
    const seen = new Set();
    let sig = '';
    const obs = [];
    for (const it of R.state.plan.items) {
      const isEnd = ends.indexOf(it.id) >= 0;
      const m = R.metrics(it);
      const inRange = !(it.x + m.w < bx1 || it.x > bx2 || it.y + m.h < by1 || it.y > by2);
      if (!inRange && !isEnd) continue;
      seen.add(it.id);
      obs.push(inflate(it, 11));
      sig += it.id + it.x + it.y + m.w + m.h;
    }
    const rt = RT.get(ep.a, ep.b, obs, sig);
    /* Second pass: a long detour can bulge far outside the endpoint bbox, and
       a box dragged onto that bulge would otherwise be invisible to the
       router. Anything sitting on (or near) the routed path joins the
       obstacle set and the cable is re-routed around it. */
    let extra = '';
    const ex = [];
    const m = 26;
    for (const it of R.state.plan.items) {
      if (seen.has(it.id)) continue;
      const b = inflate(it, 11);
      if (b.x2 < rt.bbox.x1 - m || b.x1 > rt.bbox.x2 + m ||
          b.y2 < rt.bbox.y1 - m || b.y1 > rt.bbox.y2 + m) continue;
      ex.push(b);
      extra += it.id + it.x + it.y;
    }
    if (!ex.length) return rt;
    return RT.get(ep.a, ep.b, obs.concat(ex), sig + '|' + extra);
  }

  /* Routes for the whole plan, computed once per render so fan-in / fan-out
     runs can be aligned into neat parallel lanes afterwards. */
  let frameRoutes = new Map();

  function buildRoutes(plan) {
    const map = new Map();
    for (const c of plan.cables) {
      const ep = R.endpointsOf(c);
      if (!ep) continue;
      map.set(c.id, { c: c, ep: ep, rt: computeRoute(c, ep), bundled: false });
    }
    applyBundling(map);
    return map;
  }

  function routeFor(cable, ep) {
    const e = frameRoutes.get(cable.id);
    if (e) return e.rt;
    return computeRoute(cable, ep);
  }

  /* ---------------- bus bundling ---------------- */

  const LANE = 12;   /* spacing between bundled parallel runs */

  /* Cables of the same signal landing on (or leaving) the same device get
     aligned onto evenly spaced lanes — the "comb" look of a dressed rack.
     Only auto-routed cables take part; anything blocking a lane sends just
     that cable back to its A* route. */
  function applyBundling(map) {
    const groups = new Map();
    for (const e of map.values()) {
      const c = e.c;
      if (c.wp && (!Array.isArray(c.wp) || c.wp.length)) continue;
      pushGroup(groups, 'in:' + c.to.itemId + ':' + c.signal, e, 'to');
      pushGroup(groups, 'out:' + c.from.itemId + ':' + c.signal, e, 'from');
    }
    for (const g of groups.values()) {
      if (g.list.length < 2) continue;
      bundleGroup(g);
    }
  }

  function pushGroup(groups, key, e, side) {
    let g = groups.get(key);
    if (!g) { g = { list: [], side: side }; groups.set(key, g); }
    g.list.push(e);
  }

  function bundleGroup(g) {
    /* common side: 'to' → the cables share ep.b (and its port normal) */
    const side = g.side === 'to' ? 'b' : 'a';
    const first = g.list[0].ep[side];
    const list = g.list.filter(e => {
      if (e.bundled) return false;
      const p = e.ep[side];
      return p.nx === first.nx && p.ny === first.ny;
    });
    if (list.length < 2) return;

    const verticalEdge = first.nx !== 0;   /* ports on a left/right edge → lanes vary in x */
    const coord = p => (verticalEdge ? p.y : p.x);
    list.sort((e1, e2) => coord(e1.ep[side]) - coord(e2.ep[side]));

    /* lane positions centred on the average stub-to-stub midpoint */
    let mid = 0;
    for (const e of list) {
      const sa = stubOf(e.ep.a, false), sb = stubOf(e.ep.b, true);
      mid += (verticalEdge ? (sa.x + sb.x) : (sa.y + sb.y)) / 2;
    }
    mid /= list.length;

    const obs = [];
    for (const it of R.state.plan.items) obs.push(inflate(it, 11));

    let used = 0;
    for (let k = 0; k < list.length; k++) {
      const e = list[k];
      const lane = mid + (k - (list.length - 1) / 2) * LANE;
      /* Corridor check: a lane must sit FORWARD of both port stubs. With the
         160px receiver clearance the stub-to-stub span can invert on short
         runs; accepting such a lane makes the shared run jog back to the
         receiver and tidy() drops the stub entirely. Those cables fall back
         to their A* route, which keeps the clearance. */
      {
        const a = e.ep.a, b = e.ep.b;
        if (verticalEdge) {
          const sa = stubOf(a, false).x, sb = stubOf(b, true).x;
          if (a.nx > 0 && lane < sa - 0.5) continue;
          if (a.nx < 0 && lane > sa + 0.5) continue;
          if (b.nx < 0 && lane > sb + 0.5) continue;
          if (b.nx > 0 && lane < sb - 0.5) continue;
        } else {
          const sa = stubOf(a, false).y, sb = stubOf(b, true).y;
          if (a.ny > 0 && lane < sa - 0.5) continue;
          if (a.ny < 0 && lane > sa + 0.5) continue;
          if (b.ny < 0 && lane > sb + 0.5) continue;
          if (b.ny > 0 && lane < sb - 0.5) continue;
        }
      }
      const pts = combPts(e.ep, lane, verticalEdge);
      if (!pts) continue;
      /* validate on the RAW point list (simplify would fold the 24px port
         stub into a long backward run and hide it from this loop): every
         segment except the two true stubs must stay clear of the gear.
         Anything blocked falls back to its A* route. */
      let blocked = false;
      for (let s = 1; s < pts.length - 2 && !blocked; s++) {
        if (RT.segBlocked(pts[s], pts[s + 1], obs)) blocked = true;
      }
      if (blocked) continue;
      e.rt = RT.withReceiverStub ? RT.withReceiverStub(RT.pack(pts), e.ep.b) : RT.pack(pts);
      e.bundled = true;
      used++;
    }
  }

  /* Ver1.28i: source keeps the 24px stub; receiver is held 20 grid points
     (160px) clear so bundling cannot pull a shared lane into the input port. */
  function stubOf(p, receiver) {
    const n = receiver ? ((RT.STUB_IN || 160)) : RT.STUB;
    return { x: p.x + p.nx * n, y: p.y + p.ny * n };
  }

  /* a → stubA → lane → lane → stubB → b, strictly orthogonal. Returns the
     RAW six-point list — the caller validates it before simplifying. */
  function combPts(ep, lane, verticalEdge) {
    const a = ep.a, b = ep.b;
    const sa = stubOf(a, false), sb = stubOf(b, true);
    const pts = verticalEdge
      ? [{ x: a.x, y: a.y }, sa, { x: lane, y: sa.y }, { x: lane, y: sb.y }, sb, { x: b.x, y: b.y }]
      : [{ x: a.x, y: a.y }, sa, { x: sa.x, y: lane }, { x: sb.x, y: lane }, sb, { x: b.x, y: b.y }];
    return pts;
  }

  /* ---------------- canvas ---------------- */

  function renderCanvas() {
    const svg = document.getElementById('canvas');
    const { plan, ui } = R.state;
    const tb = R.orientation() === 'tb';
    const parts = [];
    frameRoutes = buildRoutes(plan);

    parts.push('<g id="world" transform="translate(' + ui.panX + ',' + ui.panY + ') scale(' + ui.zoom + ')">');

    /* V1.71: background drawings — bottom-most layer, excluded from marquee
       selection. Ver1.0: when the dedicated "image" tool is active they become
       hit-testable so a drawing can be selected, moved and resized; brightness
       / contrast ride on a per-underlay SVG filter so PNG+PDF export keeps them. */
    const imgTool = ui.tool === 'image';
    const uFilters = [];
    (plan.underlays || []).forEach(u => {
      const b = (u.brightness == null ? 100 : u.brightness) / 100;
      const c = (u.contrast == null ? 100 : u.contrast) / 100;
      if (Math.abs(b - 1) < 1e-6 && Math.abs(c - 1) < 1e-6) return;
      const slope = Math.round(b * c * 100000) / 100000;
      const intercept = Math.round(b * 0.5 * (1 - c) * 100000) / 100000;
      const fn = n => '<feFunc' + n + ' type="linear" slope="' + slope + '" intercept="' + intercept + '"/>';
      uFilters.push('<filter id="uf-' + u.id + '" x="-2%" y="-2%" width="104%" height="104%">' +
        '<feComponentTransfer>' + fn('R') + fn('G') + fn('B') + '</feComponentTransfer></filter>');
    });
    /* Ver1.23: shared glow filter for particle flow dots (screen only — the
       particle layer is data-transient and stripped from exports). */
    const rdefs = uFilters.slice();
    rdefs.push('<filter id="rdParticleGlow" x="-300%" y="-300%" width="700%" height="700%">' +
      '<feGaussianBlur stdDeviation="2.4" result="b"/>' +
      '<feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>');
    /* Ver1.26: one clip per device, matching the INNER rounded frame. The
       colour accent is drawn through this clip so it follows the card's
       corners exactly instead of poking out past them. */
    const ACCENT_INSET = 1.2;
    for (const it of plan.items) {
      const m = R.metrics(it);
      rdefs.push('<clipPath id="na-' + it.id + '">' +
        '<rect x="' + (it.x + ACCENT_INSET) + '" y="' + (it.y + ACCENT_INSET) +
        '" width="' + (m.w - ACCENT_INSET * 2) + '" height="' + (m.h - ACCENT_INSET * 2) +
        '" rx="' + (9 - ACCENT_INSET) + '"/></clipPath>');
    }
    parts.push('<defs>' + rdefs.join('') + '</defs>');

    parts.push('<g id="underlays" pointer-events="none">');
    (plan.underlays || []).forEach(u => {
      const op = u.opacity == null ? 0.45 : u.opacity;
      const flt = (u.brightness != null && u.brightness !== 100) || (u.contrast != null && u.contrast !== 100)
        ? ' filter="url(#uf-' + u.id + ')"' : '';
      const hit = imgTool ? ' class="underlay" data-id="' + u.id + '" pointer-events="all"' : '';
      if (u.kind === 'dxf') {
        const inner = global.RDAssets ? RDAssets.svgFor(u) : '';
        parts.push('<g' + hit + ' transform="translate(' + (u.x || 0) + ',' + (u.y || 0) + ') scale(' + (u.scale || 1) +
          ')" opacity="' + op + '"' + flt + '>' + inner + '</g>');
      } else {
        const src = global.RDAssets ? RDAssets.dataUrl(u.assetId) : '';
        if (src) {
          parts.push('<image' + hit + ' href="' + src + '" x="' + (u.x || 0) + '" y="' + (u.y || 0) +
            '" width="' + (u.width || 800) + '" height="' + (u.height || 600) +
            '" opacity="' + op + '" preserveAspectRatio="none"' + flt + '/>');
        } else {
          parts.push('<rect' + hit + ' x="' + (u.x || 0) + '" y="' + (u.y || 0) + '" width="' + (u.width || 800) +
            '" height="' + (u.height || 600) + '" fill="none" stroke="#64748b" stroke-dasharray="8 6" opacity="' + op + '"' + flt + '/>');
        }
      }
      if (R.sel.has('underlay', u.id)) {
        const box = R.underlayBox(u);
        parts.push('<rect class="underlay-outline" x="' + box.x + '" y="' + box.y + '" width="' + box.w + '" height="' + box.h +
          '" fill="none" stroke="#35d0ba" stroke-width="2" stroke-dasharray="8 5" pointer-events="none"/>');
        const HS = 10, hf = HS / 2, x2 = box.x + box.w, y2 = box.y + box.h, mx = box.x + box.w / 2, my = box.y + box.h / 2;
        const H = [
          ['nw', box.x, box.y, 'nwse-resize'], ['n', mx, box.y, 'ns-resize'], ['ne', x2, box.y, 'nesw-resize'],
          ['e', x2, my, 'ew-resize'], ['se', x2, y2, 'nwse-resize'], ['s', mx, y2, 'ns-resize'],
          ['sw', box.x, y2, 'nesw-resize'], ['w', box.x, my, 'ew-resize']
        ];
        H.forEach(function (p) {
          parts.push('<rect class="underlay-handle" data-id="' + u.id + '" data-dir="' + p[0] + '" ' +
            'x="' + (p[1] - hf) + '" y="' + (p[2] - hf) + '" width="' + HS + '" height="' + HS + '" rx="2" ' +
            'fill="#ffffff" stroke="#35d0ba" stroke-width="1.6" ' +
            'style="cursor:' + p[3] + ';pointer-events:all"/>');
        });
      }
    });
    parts.push('</g>');

    /* zones */
    parts.push('<g id="zones">');
    for (const z of plan.zones) {
      const on = R.sel.has('zone', z.id);
      const col = z.color || '#22c55e';
      parts.push(
        '<g class="zone" data-id="' + z.id + '">' +
        '<rect x="' + z.x + '" y="' + z.y + '" width="' + z.w + '" height="' + z.h + '" rx="10" ' +
        'fill="' + col + '" fill-opacity="0.055" stroke="' + col +
        '" stroke-opacity="' + (on ? 0.95 : 0.38) + '" stroke-width="' + (on ? 2 : 1.2) + '" stroke-dasharray="7 5"/>' +
        '<text x="' + (z.x + 12) + '" y="' + (z.y + 20) + '" font-family="' + R.FONT +
        '" font-size="11" font-weight="700" letter-spacing="1.4" fill="' + col +
        '" fill-opacity="0.85">' + esc((z.label || 'ZONE').toUpperCase()) + '</text>');
      /* Ver1.28a: independent zone note, shown under the title on canvas. */
      if (z.notes && z.notes.trim()) {
        const lines = String(z.notes).replace(/\r/g, '').split('\n').slice(0, 4);
        lines.forEach((ln, i) => {
          parts.push('<text x="' + (z.x + 12) + '" y="' + (z.y + 35 + i * 13) + '" font-family="' + R.FONT +
            '" font-size="10" fill="' + PAL().portLabel + '" fill-opacity="0.85">' +
            esc(clip(ln, 48)) + '</text>');
        });
      }
      /* V1.78: selected zones expose 8 drag handles (4 corners + 4 edges)
         so the frame can be resized directly on canvas after drawing. */
      if (on) {
        const HS = 10, hf = HS / 2, x2 = z.x + z.w, y2 = z.y + z.h, mx = z.x + z.w / 2, my = z.y + z.h / 2;
        const H = [
          ['nw', z.x, z.y, 'nwse-resize'], ['n', mx, z.y, 'ns-resize'], ['ne', x2, z.y, 'nesw-resize'],
          ['e', x2, my, 'ew-resize'], ['se', x2, y2, 'nwse-resize'], ['s', mx, y2, 'ns-resize'],
          ['sw', z.x, y2, 'nesw-resize'], ['w', z.x, my, 'ew-resize']
        ];
        H.forEach(function (p) {
          parts.push('<rect class="zone-handle" data-id="' + z.id + '" data-dir="' + p[0] + '" ' +
            'x="' + (p[1] - hf) + '" y="' + (p[2] - hf) + '" width="' + HS + '" height="' + HS + '" rx="2" ' +
            'fill="#ffffff" stroke="' + col + '" stroke-width="1.6" ' +
            'style="cursor:' + p[3] + ';pointer-events:all"/>');
        });
      }
      parts.push('</g>');
    }
    parts.push('</g>');

    /* cables */
    if (ui.showCables) {
      parts.push('<g id="cables">');
      /* Ver1.28a: visual-only merge of same-direction cables. Group key is the
         device pair + signal; one representative path is drawn and the rest
         are hidden from the canvas. The pack/patch lists still count each
         cable individually — only this on-canvas markup is collapsed. */
      const mergeGroups = new Map();
      const mergeRep = new Map();   // cableId -> { ids: 'id,id,...', n }
      const mergeHidden = new Set();
      if (ui.mergeSameDir) {
        plan.cables.forEach(c => {
          if (!c.from || !c.to) return;
          const k = c.from.itemId + '>' + c.to.itemId + ':' + c.signal;
          let g = mergeGroups.get(k);
          if (!g) { g = []; mergeGroups.set(k, g); }
          g.push(c);
        });
        mergeGroups.forEach(g => {
          if (g.length < 2) return;
          const ids = g.map(c => c.id).join(',');
          g.forEach((c, i) => {
            if (i === 0) mergeRep.set(c.id, { ids: ids, n: g.length });
            else mergeHidden.add(c.id);
          });
        });
      }
      for (const c of plan.cables) {
        if (mergeHidden.has(c.id)) continue;
        const ep = R.endpointsOf(c);
        if (!ep) continue;
        const merged = mergeRep.get(c.id);
        const groupSelected = merged && merged.ids.split(',').some(id => R.sel.has('cable', id));
        const on = R.sel.has('cable', c.id) || !!groupSelected;
        const hot = ui.hoverCable === c.id;
        const rt = routeFor(c, ep);
        const d = RT.pathD(rt.pts);
        const col = sigColor(c.signal);
        const info = T(c.signal);

        if (on) {
          parts.push('<path d="' + d + '" fill="none" stroke="' + col +
            '" stroke-opacity="0.22" stroke-width="10" stroke-linecap="round"/>');
        }
        const mergedW = merged ? Math.min(5, 2 + merged.n * 0.5) : 0;
        parts.push('<path class="cable" data-id="' + c.id + '" d="' + d + '" fill="none" stroke="' + col +
          '" stroke-width="' + (on ? 2.8 : hot ? 2.5 : mergedW || 2) + '" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="' +
          (on || hot ? 1 : 0.92) + '"/>');

        /* Ver1.23: output→input PARTICLE flow. Path d runs from ep.a
           (cable.from = output) to ep.b (input). A train of glowing dots
           rides the path from output to input via SVG animateMotion; a soft
           dash rail underneath gives a comet-tail cue. Shown for the
           clicked/selected cable, or every cable in "preview effects" mode.
           The whole layer is data-transient so exports stay static/clean. */
        if (on || ui.flowPreview) {
          const bright = on && !ui.flowPreview;
          const pcol = bright ? '#ffffff' : col;
          parts.push('<g class="cable-particles" data-transient data-flow="' + c.id + '">');
          /* faint rail the particles glide along */
          parts.push('<path class="cable-particle-rail" d="' + d + '" fill="none" stroke="' + col +
            '" stroke-width="2.6" stroke-opacity="' + (bright ? 0.28 : 0.22) +
            '" stroke-linecap="round"/>');
          /* particle train — 4 dots, staggered starts, output→input */
          const DUR = 2.6, N = 4;
          for (let i = 0; i < N; i++) {
            const begin = (-(DUR / N) * i).toFixed(2);
            const r = (bright ? 3.6 : 3.1) - i * 0.35;
            parts.push('<circle class="cable-particle" r="' + r.toFixed(2) + '" fill="' + pcol +
              '" filter="url(#rdParticleGlow)" opacity="' + (bright ? 0.98 : 0.92) + '">' +
              '<animateMotion dur="' + DUR + 's" begin="' + begin + 's" repeatCount="indefinite" ' +
              'calcMode="linear" path="' + d + '"/></circle>');
          }
          parts.push('</g>');
        }

        /* direction arrow (omitted for bidirectional types) */
        if (!info.bidirectional) {
          const p = RT.pointAt(rt.pts, 0.58);
          parts.push('<path d="M-4.6,-3.4 L4.4,0 L-4.6,3.4 Z" fill="' + col +
            '" opacity="' + (on || hot ? 1 : 0.85) + '" transform="translate(' + p.x.toFixed(1) + ',' +
            p.y.toFixed(1) + ') rotate(' + p.angle.toFixed(0) + ')"/>');
        }

        if (c.label) {
          const p = RT.pointAt(rt.pts, 0.5);
          const w = Math.max(26, c.label.length * 6 + 10);
          parts.push('<rect x="' + (p.x - w / 2) + '" y="' + (p.y - 17) + '" width="' + w +
            '" height="15" rx="3" fill="' + PAL().labelBg + '" fill-opacity="0.92" stroke="' + col + '" stroke-opacity="0.35"/>' +
            '<text x="' + p.x + '" y="' + (p.y - 6) + '" text-anchor="middle" font-family="' + R.FONT +
            '" font-size="9.5" fill="' + col + '">' + esc(clip(c.label, 14)) + '</text>');
        }

        /* Ver1.28a: merged bundle badge + click selects the whole group. */
        if (merged) {
          const mp = RT.pointAt(rt.pts, 0.5);
          const bx = mp.x + 12, by = mp.y - 12;
          parts.push('<g style="pointer-events:none">' +
            '<rect x="' + bx.toFixed(1) + '" y="' + by.toFixed(1) + '" width="26" height="14" rx="7" ' +
            'fill="' + PAL().labelBg + '" stroke="' + col + '" stroke-opacity="0.55" stroke-width="0.8"/>' +
            '<text x="' + (bx + 13).toFixed(1) + '" y="' + (by + 10.5).toFixed(1) + '" text-anchor="middle" ' +
            'font-family="' + R.FONT + '" font-size="9" fill="' + col + '">×' + merged.n + '</text></g>');
        }
        parts.push('<path class="cable-hit" data-id="' + c.id + '" data-merged="' + (merged ? merged.ids : '') +
          '" d="' + d + '" fill="none" stroke="transparent" stroke-width="15" stroke-linecap="round"/>');
      }
      parts.push('</g>');
    }

    /* nodes */
    parts.push('<g id="nodes">');
    for (const it of plan.items) {
      const m = R.metrics(it);
      const on = R.sel.has('item', it.id);
      const col = safeColor(it.color, '#4c8dff');
      parts.push('<g class="node" data-id="' + escAttr(it.id) + '">');
      parts.push('<rect x="' + it.x + '" y="' + it.y + '" width="' + m.w + '" height="' + m.h +
        '" rx="9" fill="' + PAL().nodeFill + '" stroke="' + (on ? PAL().accent : PAL().nodeStroke) + '" stroke-width="' + (on ? 2 : 1) + '"/>');
      /* Ver1.26: colour accent hugs the rounded device frame. Clipped to the
         inner card outline, it no longer overhangs the corners. `is-selected`
         drives the slow breathing-light animation (see app.css). */
      const accentCls = 'node-accent' + (on ? ' is-selected' : '');
      const accentClip = ' clip-path="url(#na-' + it.id + ')"';
      if (tb) {
        parts.push('<rect class="' + accentCls + '" x="' + (it.x + ACCENT_INSET) + '" y="' + (it.y + ACCENT_INSET) +
          '" width="5" height="' + (m.h - ACCENT_INSET * 2) + '" fill="' + col + '"' + accentClip + '/>');
      } else {
        parts.push('<rect class="' + accentCls + '" x="' + (it.x + ACCENT_INSET) + '" y="' + (it.y + ACCENT_INSET) +
          '" width="' + (m.w - ACCENT_INSET * 2) + '" height="5" fill="' + col + '"' + accentClip + '/>');
      }

      const title = it.label || it.name;
      if (tb) {
        const titleChars = Math.max(6, Math.floor((m.w - 26) / 6.6));
        parts.push('<text x="' + (it.x + 12) + '" y="' + (it.y + 40) + '" font-family="' + R.FONT +
          '" font-size="12.5" font-weight="650" fill="' + PAL().nodeTitle + '">' + esc(clip(title, titleChars)) + '</text>');
        const sub = it.maker || it.name;
        if (sub) {
          const subChars = Math.max(8, Math.floor((m.w - 56) / 4.6));
          parts.push('<text x="' + (it.x + 12) + '" y="' + (it.y + 53) + '" font-family="' + R.FONT +
            '" font-size="9" fill="' + PAL().nodeSub + '">' + esc(clip(sub, subChars)) + '</text>');
        }
        if (it.jobId) {
          parts.push('<text x="' + (it.x + m.w - 9) + '" y="' + (it.y + 40) + '" text-anchor="end" font-family="' + R.FONT +
            '" font-size="8.5" fill="' + PAL().portLabel + '">' + esc(clip(it.jobId, 10)) + '</text>');
        }
      } else {
        parts.push('<text x="' + (it.x + 11) + '" y="' + (it.y + 20) + '" font-family="' + R.FONT +
          '" font-size="12" font-weight="650" fill="' + PAL().nodeTitle + '">' + esc(clip(title, 22)) + '</text>');
        const sub = it.label ? (it.maker || '') : (it.maker || '');
        if (sub) {
          parts.push('<text x="' + (it.x + 11) + '" y="' + (it.y + 33) + '" font-family="' + R.FONT +
            '" font-size="9" fill="' + PAL().nodeSub + '">' + esc(clip(sub, 18)) + '</text>');
        }
        if (it.jobId) {
          parts.push('<text x="' + (it.x + m.w - 9) + '" y="' + (it.y + 21) + '" text-anchor="end" font-family="' + R.FONT +
            '" font-size="8.5" fill="' + PAL().portLabel + '">' + esc(clip(it.jobId, 10)) + '</text>');
        }
      }

      /* ports */
      const drawPort = (p) => {
        const pos = R.portPos(it, p);
        const pk = { itemId: it.id, portId: p.id };
        const isSnap = samePort(ui.snapCandidate, pk);
        const isReject = samePort(ui.rejectPort, pk);
        const isHover = samePort(ui.hoverPort, pk);
        const isPending = samePort(ui.pendingCable, pk);
        const c2 = sigColor(p.signal);
        let s = '';
        if (isSnap) {
          s += '<circle cx="' + pos.x + '" cy="' + pos.y + '" r="11" fill="#35d0ba" fill-opacity="0.18"/>' +
            '<circle cx="' + pos.x + '" cy="' + pos.y + '" r="7.5" fill="none" stroke="#35d0ba" stroke-width="2"/>';
        } else if (isReject) {
          s += '<circle cx="' + pos.x + '" cy="' + pos.y + '" r="10" fill="#ef4444" fill-opacity="0.16"/>' +
            '<circle cx="' + pos.x + '" cy="' + pos.y + '" r="7.5" fill="none" stroke="#ef4444" stroke-width="2"/>';
        } else if (isPending) {
          s += '<circle cx="' + pos.x + '" cy="' + pos.y + '" r="7.5" fill="none" stroke="#35d0ba" stroke-width="1.6" stroke-dasharray="3 2"/>';
        } else if (isHover) {
          s += '<circle cx="' + pos.x + '" cy="' + pos.y + '" r="7" fill="none" stroke="' + c2 + '" stroke-opacity="0.75" stroke-width="1.4"/>';
        }
        s += '<circle cx="' + pos.x + '" cy="' + pos.y + '" r="4.2" fill="' + c2 + '" stroke="' + PAL().portRing + '" stroke-width="1.3"/>';
        /* enlarged, invisible hit target so ports are easy to grab */
        s += '<circle class="port" data-item="' + it.id + '" data-port="' + p.id + '" data-signal="' + p.signal +
          '" data-dir="' + p.dir + '" cx="' + pos.x + '" cy="' + pos.y + '" r="10" fill="transparent" ' +
          'style="cursor:crosshair;pointer-events:all"/>';
        return s;
      };

      const labelFor = (p, pos, anchor) => {
        if (tb) {
          const ty = p.dir === 'in' ? it.y + 15 : it.y + m.h - 6;
          return '<text x="' + pos.x + '" y="' + ty + '" text-anchor="middle" font-family="' + R.FONT +
            '" font-size="8.5" fill="' + PAL().portLabel + '">' + esc(clip(p.name, 14)) + '</text>';
        }
        const ty = pos.y + 3.2;
        const tx = p.dir === 'in' ? it.x + 11 : it.x + m.w - 11;
        return '<text x="' + tx + '" y="' + ty + '" text-anchor="' + (p.dir === 'in' ? 'start' : 'end') +
          '" font-family="' + R.FONT + '" font-size="9" fill="' + PAL().portLabel + '">' + esc(clip(p.name, 13)) + '</text>';
      };

      /* Ver1.28f: the note itself is auto-generated as the source→receiver
         chain (and stays editable). Drawn as an annotation above the wire at
         this port; hidden per-device via hidePortNotes. Exported with the SVG. */
      const drawPortNote = (p, pos) => {
        if (it.hidePortNotes) return '';
        const noteText = (p.note || '').trim();
        if (!noteText) return '';
        const txt = noteText;
        const fs = 8.6;
        /* Ver1.28e: full source→receiver chain is longer than the old peer
           label; widen the cap so the auto text never spills past the box. */
        const tw = Math.min(360, txt.length * fs * 0.56 + 8);
        const isIn = p.dir === 'in';
        let ax, ay, anchor;
        if (tb) {
          ax = pos.x;
          ay = isIn ? pos.y - 9 : pos.y + 18;
          anchor = 'middle';
        } else {
          /* lr: input wire leaves to the left, output to the right */
          ax = pos.x + (isIn ? -13 : 13);
          ay = pos.y - 8;
          anchor = isIn ? 'end' : 'start';
        }
        const bx = anchor === 'end' ? ax - tw + 4 : (anchor === 'middle' ? ax - tw / 2 : ax - 4);
        const by = ay - 9;
        return '<g class="port-note-tag" data-port-tag="' + p.id + '" style="pointer-events:none">' +
          '<rect x="' + bx.toFixed(1) + '" y="' + by.toFixed(1) + '" width="' + tw.toFixed(1) +
          '" height="12" rx="3" fill="' + PAL().labelBg + '" fill-opacity="0.82" ' +
          'stroke="' + PAL().nodeStroke + '" stroke-opacity="0.5" stroke-width="0.6"/>' +
          '<text x="' + ax.toFixed(1) + '" y="' + ay.toFixed(1) + '" text-anchor="' + anchor +
          '" font-family="' + R.FONT + '" font-size="' + fs + '" fill="' + PAL().portLabel + '">' +
          esc(txt) + '</text></g>';
      };

      m.ins.forEach(p => {
        const pos = R.portPos(it, p);
        parts.push(labelFor(p, pos, 'middle'));
        parts.push(drawPortNote(p, pos));
        parts.push(drawPort(p));
      });
      m.outs.forEach(p => {
        const pos = R.portPos(it, p);
        parts.push(labelFor(p, pos, 'middle'));
        parts.push(drawPortNote(p, pos));
        parts.push(drawPort(p));
      });

      /* weight / rack units badge */
      if (it.weight || it.ru) {
        const badge = (it.ru ? it.ru + 'U ' : '') + (it.weight ? it.weight + 'kg' : '');
        parts.push('<text x="' + (it.x + m.w - 9) + '" y="' + (tb ? it.y + 53 : it.y + 33) +
          '" text-anchor="end" font-family="' + R.FONT + '" font-size="8" fill="' + PAL().badge + '">' + esc(badge.trim()) + '</text>');
      }
      parts.push('</g>');
    }
    parts.push('</g>');

    /* free text labels */
    parts.push('<g id="labels">');
    for (const l of plan.labels) {
      const on = R.sel.has('label', l.id);
      parts.push('<g class="flabel" data-id="' + l.id + '">' +
        (on ? '<rect x="' + (l.x - 4) + '" y="' + (l.y - l.size - 3) + '" width="' + (l.text.length * l.size * 0.56 + 8) +
          '" height="' + (l.size * 1.5) + '" rx="4" fill="none" stroke="#35d0ba" stroke-dasharray="4 3"/>' : '') +
        '<text x="' + l.x + '" y="' + l.y + '" font-family="' + R.FONT + '" font-size="' + l.size +
        '" fill="' + (l.color || '#8fa1b3') + '">' + esc(l.text) + '</text></g>');
    }
    parts.push('</g>');

    /* selected-cable segment handles live above the nodes so they stay grabbable */
    parts.push('<g id="cableHandles">');
    for (const c of plan.cables) {
      if (!R.sel.has('cable', c.id)) continue;
      const ep = R.endpointsOf(c);
      if (!ep) continue;
      const rt = routeFor(c, ep);
      const pts = rt.pts;
      const n = pts.length;
      const col = sigColor(c.signal);

      /* one grip per draggable leg: the two stub legs are tied to their port,
         so only the legs in between (and, for a plain straight run, the run
         itself) can be pulled around. */
      const legs = [];
      for (let i = 0; i < n - 1; i++) {
        const p = pts[i], q = pts[i + 1];
        const len = Math.hypot(q.x - p.x, q.y - p.y);
        legs.push({ i: i, len: len, horiz: Math.abs(q.x - p.x) >= Math.abs(q.y - p.y) });
      }
      let use = legs.filter(l => l.i >= 1 && l.i <= n - 3 && l.len >= 22);
      if (!use.length) {
        let longest = null;
        legs.forEach(l => { if (!longest || l.len > longest.len) longest = l; });
        if (longest && longest.len >= 56) use = [longest];
      }

      use.forEach(l => {
        const p = pts[l.i], q = pts[l.i + 1];
        const cx = (p.x + q.x) / 2, cy = (p.y + q.y) / 2;
        parts.push('<g class="cable-handle" data-id="' + c.id + '" data-seg="' + l.i + '" ' +
          'transform="translate(' + cx.toFixed(1) + ',' + cy.toFixed(1) + ')" style="cursor:' +
          (l.horiz ? 'ns-resize' : 'ew-resize') + ';pointer-events:all">' +
          '<circle r="10" fill="transparent"/>' +
          (l.i === 0 || l.i === n - 2
            ? '<circle r="5.5" fill="' + PAL().nodeFill + '" stroke="' + col + '" stroke-width="2" stroke-dasharray="2.2 2"/>'
            : '<circle r="5.5" fill="' + PAL().nodeFill + '" stroke="' + col + '" stroke-width="2"/>') +
          '<path d="' + (l.horiz ? 'M-3,-3.6 L-3,3.6 M3,-3.6 L3,3.6' : 'M-3.6,-3 L3.6,-3 M-3.6,3 L3.6,3') +
          '" stroke="' + col + '" stroke-width="1.1" stroke-linecap="round" opacity="0.7"/>' +
          '</g>');
      });
    }
    parts.push('</g>');

    /* transient: cable being drawn, snapped to a port when one is near */
    if (ui.pendingCable) {
      const it = R.itemById(ui.pendingCable.itemId);
      const p = it && R.portOf(it, ui.pendingCable.portId);
      if (it && p) {
        const a = R.portPos(it, p);
        let target = { x: ui.cursor.x, y: ui.cursor.y, nx: 0, ny: 0 };
        if (ui.snapCandidate) {
          const ti = R.itemById(ui.snapCandidate.itemId);
          const tp = ti && R.portOf(ti, ui.snapCandidate.portId);
          if (ti && tp) {
            const pos = R.portPos(ti, tp);
            target = { x: pos.x, y: pos.y, nx: pos.nx, ny: pos.ny };
          }
        }
        if (ui.snapCandidate) {
          const rt2 = RT.route(a, { x: target.x, y: target.y, nx: -target.nx || 0, ny: -target.ny || 0 },
            RT.obstaclesFor([it, R.itemById(ui.snapCandidate.itemId)].filter(Boolean), []));
          const d2 = RT.pathD(rt2.pts, 6);
          parts.push('<path data-transient="1" d="' + d2 + '" fill="none" stroke="#35d0ba" stroke-width="2.2" stroke-opacity="0.95"/>');
        } else {
          const dx = Math.max(40, Math.abs(target.x - a.x) * 0.4);
          const d = 'M' + a.x + ',' + a.y + ' C' + (a.x + a.nx * dx) + ',' + (a.y + a.ny * dx) + ' ' +
            (target.x - target.nx * dx) + ',' + (target.y - target.ny * dx) + ' ' + target.x + ',' + target.y;
          parts.push('<path data-transient="1" d="' + d + '" fill="none" stroke="' + PAL().faint + '" stroke-width="1.8" stroke-dasharray="7 5" opacity="0.85"/>');
        }
      }
    }

    parts.push('</g>');
    svg.innerHTML = parts.join('');

    document.getElementById('stageEmpty').style.display = plan.items.length ? 'none' : 'flex';
    document.getElementById('zoomReadout').textContent = Math.round(ui.zoom * 100) + '%';
  }

  /* ---------------- inspector ---------------- */

  function signalOptions(cur) {
    return D.SIGNAL_KEYS.map(k => '<option value="' + k + '"' + (k === cur ? ' selected' : '') + '>' +
      sigLabel(k) + '</option>').join('');
  }

  function renderInspector() {
    const host = document.getElementById('inspector');
    const { plan } = R.state;
    const sel = R.sel.parse();

    if (sel.length === 0) {
      host.innerHTML =
        '<div class="rail-title" style="margin-top:0">' + t('项目') + '</div>' +
        '<div class="field"><label>' + t('计划名称') + '</label><input data-plan="name" value="' + esc(plan.name) + '"></div>' +
        '<div class="row2">' +
        '<div class="field"><label>' + t('项目编号') + '</label><input data-plan="jobId" value="' + esc(plan.jobId || '') + '" placeholder="JOB-2418"></div>' +
        '<div class="field"><label>' + t('状态') + '</label><select data-plan="status">' +
        ['active', 'upcoming', 'past', 'archived'].map(s =>
          '<option value="' + s + '"' + (plan.status === s ? ' selected' : '') + '>' +
          STATUS_LABEL[s] + '</option>').join('') + '</select></div>' +
        '</div>' +
        '<div class="field"><label>' + t('客户') + '</label><input data-plan="client" value="' + esc(plan.client || '') + '"></div>' +
        '<div class="field"><label>' + t('场地') + '</label><input data-plan="venue" value="' + esc(plan.venue || '') + '"></div>' +
        '<div class="row2">' +
        '<div class="field"><label>' + t('活动日期') + '</label><input data-plan="eventDate" type="date" value="' + esc(plan.eventDate || '') + '"></div>' +
        '<div class="field"><label>' + t('搭建日期') + '</label><input data-plan="rigDate" type="date" value="' + esc(plan.rigDate || '') + '"></div>' +
        '</div>' +
        '<div class="field"><label>' + t('备注') + '</label><textarea data-plan="notes" placeholder="Call times, access, contacts…">' + esc(plan.notes || '') + '</textarea></div>' +
        '<div class="empty-note">' + t('选中器材、线缆、区域或文字后，这里显示可编辑属性。') + '</div>' +
        '<div class="rail-title" style="margin-top:16px">' + t('快捷键') + '</div>' +
        '<div class="stat-list">' +
        t('V 选择 · C 连线 · Z 区域 · T 文字 · H 平移') + '<br>' +
        t('从输出端口<b>拖到</b>输入端口即可连线，靠近端口自动吸附') + '<br>' +
        t('G 网格吸附 · O 切换布局 · F 适配视图 · Del 删除') + '<br>' +
        t('Shift+点击 多选 · 空白拖拽 框选 · 滚轮 缩放') + '</div>';
      return;
    }

    if (sel.length > 1) {
      const items = sel.filter(s => s.type === 'item').length;
      const cables = sel.filter(s => s.type === 'cable').length;
      const w = sel.filter(s => s.type === 'item')
        .map(s => R.itemById(s.id)).filter(Boolean)
        .reduce((n, it) => n + (it.weight || 0), 0);
      const pw = R.selectionPower ? R.selectionPower() : { total: 0, unknown: 0, estimated: 0 };
      let multiHtml = '<div class="empty-note">' + t('已选中') + ' <b style="color:var(--accent)">' + sel.length +
        '</b>' + t(' 个对象') + '<br><span style="font-size:11px">' + t('{0} 个器材 · {1} 根线 · 合计 ', items, cables) +
        Math.round(w * 10) / 10 + ' kg</span><br>' +
        '<span style="font-size:11px;color:var(--accent)">' + t('总功耗 {0} W', Math.round(pw.total)) +
        (pw.unknown ? ' · ' + t('未知 {0} 台', pw.unknown) : '') +
        (pw.estimated ? ' · ' + t('含手填/估算 {0} 台', pw.estimated) : '') + '</span></div>';
      /* Ver1.21: surface alignment tools right here in the inspector as soon
         as ≥2 devices are box-selected — no need to open the options menu. */
      if (items >= 2) {
        const ALIGN = [
          ['left', '⇤', '左对齐'], ['hcenter', '↔', '水平居中'],
          ['right', '⇥', '右对齐'], ['top', '⇧', '上对齐'],
          ['vcenter', '↕', '垂直居中'], ['bottom', '⇩', '下对齐'],
          ['hdist', '⇹', '水平等距'], ['vdist', '⇳', '垂直等距']
        ];
        multiHtml += '<div class="rail-title" style="margin-top:12px">' + t('对齐与分布') + '</div>' +
          '<div class="align-grid" id="inspAlignGrid">' +
          ALIGN.map(a => '<button data-align="' + a[0] + '" title="' + t(a[2]) + '">' +
            a[1] + ' <span>' + t(a[2]) + '</span></button>').join('') +
          '</div>' +
          '<div class="empty-note" style="font-size:10.5px">' + t('间距 ≥ 4 个网格点') + '</div>';
      }
      /* Ver1.28i: group / ungroup the selected same-direction cables. */
      if (cables >= 2) {
        const selectedCables = sel.filter(s => s.type === 'cable')
          .map(s => R.state.plan.cables.find(c => c.id === s.id)).filter(Boolean);
        const hasRegroup = selectedCables.some(c => c.groupId || c.regroupBackup);
        multiHtml += '<div class="rail-title" style="margin-top:12px">' + t('线缆编组') + '</div>' +
          '<div class="empty-note" style="font-size:10.5px">' +
          (hasRegroup
            ? t('已编组：点击恢复原走线并解除编组；接收端分支保留 20 个网格点')
            : t('把框选的同向线编组为一条整齐走线；端点仍锁定设备，可撤销')) + '</div>' +
          '<div class="row2" style="align-items:end">' +
          '<div class="field"><label>' + t('线束间距 (px)') + '</label>' +
          '<input id="regroupGap" type="number" min="0" max="80" step="4" value="0"' +
          (hasRegroup ? ' disabled' : '') + '></div>' +
          '<button class="btn sm ghost" data-regroup-cables="1" data-mode="' +
          (hasRegroup ? 'ungroup' : 'group') + '" style="height:31px">' +
          t(hasRegroup ? '取消编组' : '编组') + '</button>' +
          '</div>' +
          '<div class="empty-note" style="font-size:10px">' +
          t(hasRegroup ? '恢复编组前的走线并解除整组绑定' : '0 = 完全重合；>0 = 等间距平行线束') + '</div>' +
          '<div class="empty-note" style="font-size:10px;color:var(--accent)">' +
          t('编组后拖动任一锚点，同组对应节点同步移动并保持重合；按住 Alt 整组平移（端点仍锁定设备）') + '</div>' +
          '<div class="empty-note" style="font-size:10px">' +
          t('端口接线保持正交顺滑，折点自动对齐端口法线短截，多余折点自动精简') + '</div>';
      }
      multiHtml += '<div class="empty-note" style="font-size:11px">' +
        (cables >= 2 ? t('编组后拖一节点，同组对应节点同步保持重合；Alt 整组平移，Del 删除')
                     : t('拖动可整体移动，Del 删除')) + '</div>';
      host.innerHTML = multiHtml;
      return;
    }

    const one = sel[0];
    if (one.type === 'item') {
      const it = R.itemById(one.id);
      if (!it) { host.innerHTML = ''; return; }
      const ports = it.ports.map(p => (
        '<div class="port-item">' +
        '<div class="port-row">' +
        '<button class="dir-btn' + (p.dir === 'in' ? ' in' : '') + '" data-port-dir="' + p.id + '" title="' + t('切换输入/输出') + '">' +
        (p.dir === 'in' ? 'IN' : 'OUT') + '</button>' +
        '<input data-port-name="' + p.id + '" value="' + esc(p.name) + '">' +
        '<select data-port-signal="' + p.id + '">' + signalOptions(p.signal) + '</select>' +
        '<button class="port-del" data-port-del="' + p.id + '" title="' + t('删除端口') + '">×</button>' +
        '</div>' +
        '<input class="port-note" data-port-note="' + p.id + '" value="' + esc(p.note || '') +
        '" placeholder="' + t('端口注释（输入显示来源 / 输出显示接收，可编辑）') + '">' +
        '</div>'
      )).join('');

      const insCount = it.ports.filter(p => p.dir === 'in').length;
      const outCount = it.ports.filter(p => p.dir === 'out').length;
      const counts = R.portCountsOf ? R.portCountsOf(it) : { inTypes: 0, inPortTotal: insCount, outTypes: 0, outPortTotal: outCount };
      const ps = it.powerSource || {};
      /* V1.73: every column added in the list preview is also editable in
         the inspector, under the exact name the user gave it (NOTES1...). */
      const extraCols = R.listCols ? R.listCols('gear') : [];
      const extraHtml = extraCols.length
        ? '<div class="rail-title" style="margin-top:12px">' + t('自定义栏位') +
          ' <span style="color:var(--text-faint);text-transform:none;letter-spacing:0;font-size:10px">' +
          t('与清单预览同步') + '</span></div>' +
          extraCols.map(c =>
            '<div class="field"><label>' + esc(c) + '</label>' +
            '<input data-itemcol="' + esc(c) + '" value="' + esc((it.listVals && it.listVals[c]) || '') +
            '" placeholder="' + t('点击可编辑') + '" spellcheck="false"></div>').join('')
        : '';
      const powerTag = ps.kind === 'datasheet'
        ? '<a href="' + safeHref(ps.url) + '" target="_blank" rel="noopener noreferrer" style="color:var(--accent);font-size:10px">' + t('官方规格 ↗') + '</a>'
        : (it.watts == null ? '<span style="color:var(--text-faint);font-size:10px">' + t('未知 · 可填写') + '</span>'
                            : '<span style="color:var(--text-faint);font-size:10px">' + t('手动填写') + '</span>');

      host.innerHTML =
        '<div class="field"><label>' + t('标签') + '</label><input data-item="label" value="' + esc(it.label || '') + '" placeholder="' + esc(it.name) + '"></div>' +
        '<div class="field"><label>' + t('器材') + '</label><input data-item="name" value="' + esc(it.name) + '"></div>' +
        '<div class="field"><label>' + t('品牌') + '</label><input data-item="maker" value="' + esc(it.maker || '') + '"></div>' +
        '<div class="row3">' +
        '<div class="field"><label>' + t('重量 kg') + '</label><input data-item="weight" type="number" step="0.1" min="0" value="' + (it.weight || 0) + '"></div>' +
        '<div class="field"><label>' + t('机柜 U') + '</label><input data-item="ru" type="number" step="1" min="0" value="' + (it.ru || 0) + '"></div>' +
        '<div class="field"><label>Watts ' + powerTag + '</label><input data-item="watts" type="number" step="1" min="0" placeholder="' + t('未知') + '" value="' + (it.watts == null ? '' : it.watts) + '"></div>' +
        '</div>' +
        '<div class="row2">' +
        '<div class="field"><label>' + t('租赁价 ¥/天') + '</label><input data-item="rentalPrice" type="number" step="1" min="0" placeholder="—" value="' + (it.rentalPrice == null ? '' : it.rentalPrice) + '"></div>' +
        '<div class="field"><label>' + t('采购价 ¥') + '</label><input data-item="purchasePrice" type="number" step="1" min="0" placeholder="—" value="' + (it.purchasePrice == null ? '' : it.purchasePrice) + '"></div>' +
        '</div>' +
        '<div class="field"><label>' + t('颜色') + '</label><input data-item="color" type="color" value="' + esc(it.color || '#4c8dff') + '" style="padding:2px;height:31px"></div>' +
        '<div class="field"><label>' + t('备注') + '</label><textarea data-item="notes" placeholder="' + t('位置、序列号…') + '">' + esc(it.notes || '') + '</textarea></div>' +
        extraHtml +
        '<div class="port-editor">' +
        '<div class="rail-title">' + t('接口') + ' <span style="color:var(--text-faint);text-transform:none;letter-spacing:0">' +
        t('输入 {0} 种 / {1} 口 · 输出 {2} 种 / {3} 口', counts.inTypes, counts.inPortTotal, counts.outTypes, counts.outPortTotal) + '</span>' +
        '<button class="btn sm ghost" data-add-port="1" style="padding:1px 7px">+ port</button></div>' +
        '<label class="field" style="display:flex;align-items:center;gap:7px;margin:0 0 8px;font-size:11px;cursor:pointer">' +
        '<input type="checkbox" data-item-toggle="hidePortNotes"' + (it.hidePortNotes ? ' checked' : '') +
        ' style="width:auto;margin:0">' + t('隐藏端口注释') + '</label>' +
        ports +
        '<div class="port-bulk" style="display:flex;gap:4px;margin-top:8px;align-items:center;flex-wrap:wrap">' +
        '<select id="bulkDir" style="flex:1;min-width:62px"><option value="in">' + t('输入') + '</option><option value="out">' + t('输出') + '</option></select>' +
        '<select id="bulkSig" style="flex:1;min-width:78px">' + signalOptions('sdi') + '</select>' +
        '<input id="bulkCount" type="number" min="1" max="64" value="4" style="width:52px" data-i18n-title="接口数量">' +
        '<button class="btn sm ghost" id="bulkAddPorts" style="padding:1px 7px">+ ' + t('批量') + '</button></div>' +
        '<div style="font-size:10.5px;color:var(--text-faint);margin-top:6px">' +
        (R.orientation() === 'tb' ? t('输入显示在器材上方，输出在下方') : t('输入在左侧，输出在右侧')) + '</div>' +
        '</div>';
      return;
    }

    if (one.type === 'cable') {
      const c = plan.cables.find(x => x.id === one.id);
      if (!c) { host.innerHTML = ''; return; }
      const rows = R.patchRows().find(r => r.id === c.id) || {};
      const info = T(c.signal);
      host.innerHTML =
        '<div class="empty-note" style="text-align:left;line-height:1.7">' +
        '<b style="color:var(--text)">' + esc(rows.from || '?') + '</b> · ' + esc(rows.fromPort || '') + '<br>' +
        '<span style="color:' + info.color + '">↓ ' + (info.bidirectional ? t('双向') : t('单向')) + '</span><br>' +
        '<b style="color:var(--text)">' + esc(rows.to || '?') + '</b> · ' + esc(rows.toPort || '') + '</div>' +
        '<div class="field"><label>' + t('线材类型') + '</label><select data-cable="signal">' + signalOptions(c.signal) + '</select></div>' +
        '<div class="row2">' +
        '<div class="field"><label>' + t('长度 (m)') + '</label><input data-cable="length" type="number" min="0" step="0.5" value="' + (c.length || 0) + '"></div>' +
        '<div class="field"><label>' + t('标签 / 线材编号') + '</label><input data-cable="label" value="' + esc(c.label || '') + '" placeholder="A-014"></div>' +
        '</div>' +
        '<div class="field"><label>' + t('备注') + '</label><textarea data-cable="notes">' + esc(c.notes || '') + '</textarea></div>' +
        '<div class="empty-note" style="text-align:left;line-height:1.6;margin:2px 0 8px">' +
        t('拖动手柄上下 / 左右调整走线，拖过相邻段可自动合并拐点；方向键 8px（Shift 1px）。') + '</div>' +
        (c.groupId || c.regroupBackup
          ? '<div class="empty-note" style="font-size:10px;color:var(--accent)">' +
            t('编组线束：拖动任一锚点，同组对应节点同步移动并保持重合；按住 Alt 整组平移。') + '</div>' +
            '<button class="btn sm ghost" data-regroup-cables="1" data-mode="ungroup" style="width:100%;margin-bottom:6px">' +
            t('取消编组') + '</button>'
          : '') +
        (c.wp && c.wp.length
          ? '<button class="btn sm ghost" data-reset-wire="' + c.id + '" style="width:100%;margin-bottom:6px">' + t('重置走线') + '</button>'
          : '') +
        '<button class="btn sm danger" data-del-cable="' + c.id + '" style="width:100%;margin-top:6px">' + t('删除这根线') + '</button>';
      return;
    }

    if (one.type === 'zone') {
      const z = plan.zones.find(x => x.id === one.id);
      if (!z) { host.innerHTML = ''; return; }
      host.innerHTML =
        '<div class="field"><label>' + t('区域标签') + '</label><input data-zone="label" value="' + esc(z.label || '') + '"></div>' +
        '<div class="field"><label>' + t('颜色') + '</label><input data-zone="color" type="color" value="' + esc(z.color || '#22c55e') + '" style="padding:2px;height:31px"></div>' +
        '<div class="row2">' +
        '<div class="field"><label>' + t('宽度') + '</label><input data-zone="w" type="number" value="' + z.w + '"></div>' +
        '<div class="field"><label>' + t('高度') + '</label><input data-zone="h" type="number" value="' + z.h + '"></div>' +
        '</div>';
      return;
    }

    if (one.type === 'label') {
      const l = plan.labels.find(x => x.id === one.id);
      if (!l) { host.innerHTML = ''; return; }
      host.innerHTML =
        '<div class="field"><label>' + t('文字') + '</label><textarea data-label="text">' + esc(l.text) + '</textarea></div>' +
        '<div class="row2">' +
        '<div class="field"><label>' + t('字号') + '</label><input data-label="size" type="number" min="8" max="64" value="' + l.size + '"></div>' +
        '<div class="field"><label>' + t('颜色') + '</label><input data-label="color" type="color" value="' + esc(l.color || '#8fa1b3') + '" style="padding:2px;height:31px"></div>' +
        '</div>';
      return;
    }

    /* Ver1.0: selected underlay (added picture / drawing). */
    if (one.type === 'underlay') {
      const u = plan.underlays.find(x => x.id === one.id);
      if (!u) { host.innerHTML = ''; return; }
      const bright = u.brightness == null ? 100 : u.brightness;
      const contrast = u.contrast == null ? 100 : u.contrast;
      const op = u.opacity == null ? 0.45 : u.opacity;
      const ratio = u.width && u.height ? (Math.round(u.width / u.height * 100) / 100) : 1.33;
      host.innerHTML =
        '<div class="empty-note" style="text-align:left;line-height:1.6;margin:0 0 8px">' +
        t('图片 / 图纸 · 可直接拖动手柄调整大小') + '</div>' +
        '<div class="field"><label>' + t('名称') + '</label>' +
        '<input value="' + esc(u.name || '') + '" disabled style="opacity:.7"></div>' +
        '<div class="row2">' +
        '<div class="field"><label>' + t('宽度') + '</label><input data-underlay="width" type="number" min="40" value="' + (u.width || 800) + '"></div>' +
        '<div class="field"><label>' + t('高度') + '</label><input data-underlay="height" type="number" min="40" value="' + (u.height || 600) + '"></div>' +
        '</div>' +
        '<div class="field"><label>' + t('宽高比') + ' <b data-underlay-ratio>' + ratio + ' : 1</b></label></div>' +
        '<div class="field"><label>' + t('亮度') + ' <b data-underlay-val="brightness">' + bright + '%</b></label>' +
        '<input data-underlay="brightness" type="range" min="0" max="200" step="5" value="' + bright +
        '" style="width:100%;padding:0;height:20px"></div>' +
        '<div class="field"><label>' + t('对比度') + ' <b data-underlay-val="contrast">' + contrast + '%</b></label>' +
        '<input data-underlay="contrast" type="range" min="0" max="200" step="5" value="' + contrast +
        '" style="width:100%;padding:0;height:20px"></div>' +
        '<div class="field"><label>' + t('透明度') + ' <b data-underlay-val="opacity">' + Math.round(op * 100) + '%</b></label>' +
        '<input data-underlay="opacity" type="range" min="5" max="100" step="1" value="' + Math.round(op * 100) +
        '" style="width:100%;padding:0;height:20px"></div>' +
        '<div class="row2" style="margin-top:8px">' +
        '<button class="btn sm ghost" data-underlay-reset="1" style="width:100%">' + t('重置调节') + '</button>' +
        '<button class="btn sm danger" data-del-underlay="' + u.id + '" style="width:100%">' + t('删除图片') + '</button>' +
        '</div>';
      return;
    }

    host.innerHTML = '';
  }

  /* ---------------- right-hand panels ---------------- */

  function renderPack() {
    const body = document.getElementById('packList');
    const { gear, cables, weights, ru, watts } = R.packRows();
    const prog = R.packProgress();
    document.getElementById('packCount').textContent = prog.done + ' / ' + prog.total;
    document.getElementById('packBar').style.width = prog.pct + '%';

    if (!gear.length && !cables.length) {
      body.innerHTML = '<div class="empty-note">' + t('计划里还没有器材') + '</div>';
      return;
    }

    let html = '<div class="stat-strip">' +
      '<div><b>' + Math.round(weights * 10) / 10 + '</b><span>kg</span></div>' +
      '<div><b>' + ru + '</b><span>rack U</span></div>' +
      '<div><b>' + Math.round(watts) + '</b><span>watts</span></div>' +
      '</div>';

    html += '<div class="rail-title" style="margin-top:6px">' + t('器材') + '</div>';
    html += gear.map(g => {
      const on = R.isChecked('gear', g.name);
      return '<label class="check-row' + (on ? ' done' : '') + '">' +
        '<input type="checkbox" data-check="gear" data-key="' + esc(g.name) + '"' + (on ? ' checked' : '') + '>' +
        '<span class="lbl">' + esc(g.name) +
        (g.labels.length ? ' <span style="color:var(--text-faint);font-size:11px">(' + esc(g.labels.join(', ')) + ')</span>' : '') +
        '</span><span class="qty">×' + g.qty + '</span></label>';
    }).join('');

    html += '<div class="rail-title" style="margin-top:14px">Cables</div>';
    html += cables.map(c => {
      const on = R.isChecked('cable', c.key);
      return '<label class="check-row' + (on ? ' done' : '') + '">' +
        '<input type="checkbox" data-check="cable" data-key="' + esc(c.key) + '"' + (on ? ' checked' : '') + '>' +
        '<span class="lbl"><i style="display:inline-block;width:8px;height:8px;border-radius:50%;background:' +
        sigColor(c.signal) + ';margin-right:6px"></i>' + sigLabel(c.signal) + ' · ' + c.length + 'm</span>' +
        '<span class="qty">×' + c.qty + (c.total ? ' · ' + c.total + 'm' : '') + '</span></label>';
    }).join('');

    body.innerHTML = html;
  }

  function renderPatch() {
    const rows = R.patchRows();
    const host = document.getElementById('patchList');
    if (!rows.length) { host.innerHTML = '<div class="empty-note">' + t('还没有连线') + '</div>'; return; }
    host.innerHTML = '<table class="grid"><thead><tr><th>From</th><th>To</th><th>Type</th><th>Len</th></tr></thead><tbody>' +
      rows.map(r =>
        '<tr><td><b style="color:var(--text)">' + esc(r.from) + '</b><br><span class="mono">' + esc(r.fromPort) + '</span></td>' +
        '<td><b style="color:var(--text)">' + esc(r.to) + '</b><br><span class="mono">' + esc(r.toPort) + '</span></td>' +
        '<td><span style="color:' + sigColor(r.signal) + '">' + sigLabel(r.signal) + '</span>' +
        (r.bidirectional ? ' <span style="color:var(--text-faint)">⇄</span>' : '') +
        (r.label ? '<br><span class="mono">' + esc(r.label) + '</span>' : '') + '</td>' +
        '<td class="mono">' + (r.length || '—') + '</td></tr>').join('') +
      '</tbody></table>';
  }

  function renderKey() {
    const used = new Set(R.state.plan.cables.map(c => c.signal));
    const host = document.getElementById('cableKey');
    host.innerHTML = used.size
      ? D.SIGNAL_KEYS.filter(k => used.has(k)).map(k =>
        '<span class="cable-chip" title="' + (T(k).bidirectional ? t('双向') : t('单向')) + '">' +
        '<i style="background:' + T(k).color + '"></i>' + T(k).label +
        (T(k).bidirectional ? '<em>⇄</em>' : '') + '</span>').join('')
      : '<div class="empty-note">' + t('连线后显示线材色卡') + '</div>';

    const rows = R.patchRows();
    const total = rows.reduce((n, r) => n + (Number(r.length) || 0), 0);
    document.getElementById('cableTotals').innerHTML =
      '<div style="display:flex;justify-content:space-between"><span>cables</span><b style="color:var(--text)">' + rows.length + '</b></div>' +
      '<div style="display:flex;justify-content:space-between"><span>total length</span><b style="color:var(--text)">' + total + ' m</b></div>' +
      '<div style="display:flex;justify-content:space-between"><span>types in use</span><b style="color:var(--text)">' + used.size + '</b></div>';
  }

  function renderStatus() {
    const p = R.state.plan;
    document.getElementById('stItems').textContent = p.items.length;
    document.getElementById('stCables').textContent = p.cables.length;
    const sel = R.sel.parse();
    document.getElementById('stSel').textContent = sel.length ? sel.length + t(' 个') : t('无');
    const TOOL_LABEL = {
      select: t('选择'), cable: t('连线'), zone: t('区域'), text: t('文字'),
      image: t('图片'), pan: t('平移'), marquee: t('框选')
    };
    document.getElementById('stTool').textContent = TOOL_LABEL[R.state.ui.tool] || R.state.ui.tool;
    document.getElementById('undo').disabled = !R.state.undo.length;
    document.getElementById('redo').disabled = !R.state.redo.length;
    document.getElementById('cableTypeName').textContent = sigLabel(R.state.ui.cableSignal);
    const typeSelect = document.getElementById('cableType');
    if (typeSelect && typeSelect.value !== R.state.ui.cableSignal) typeSelect.value = R.state.ui.cableSignal;
    const ob = document.getElementById('oriBtn');
    if (ob) ob.textContent = t(R.orientation() === 'tb' ? '布局: 上下' : '布局: 左右');
    const snapBtn = document.getElementById('toggleSnap');
    if (snapBtn) snapBtn.textContent = t(R.state.ui.snap ? '网格吸附: 开' : '网格吸附: 关');
    const psBtn = document.getElementById('togglePortSnap');
    if (psBtn) psBtn.textContent = t('端口吸附: ' + (R.state.ui.snapPorts ? '开' : '关'));
    const cbBtn = document.getElementById('toggleCables');
    if (cbBtn) cbBtn.textContent = t(R.state.ui.showCables ? '线缆: 开' : '线缆: 关');

    /* V1.71: marquee selection power HUD. Unknown watts are reported, never
       silently summed as zero; user-typed values are flagged. */
    const hud = document.getElementById('selPower');
    if (hud && R.selectionPower) {
      const pw = R.selectionPower();
      if (pw.count > 0) {
        hud.style.display = 'flex';
        hud.innerHTML = '<span>' + t('已选 {0} 台', pw.count) + '</span>' +
          '<b>' + t('总功耗 {0} W', Math.round(pw.total)) + '</b>' +
          (pw.unknown ? '<em>' + t('未知 {0} 台', pw.unknown) + '</em>' : '') +
          (pw.estimated ? '<em>' + t('含手填/估算 {0} 台', pw.estimated) + '</em>' : '');
      } else {
        hud.style.display = 'none';
      }
    }
  }

  function renderPanels() {
    renderInspector();
    renderPack();
    renderPatch();
    renderKey();
    renderStatus();
  }

  /* ---------------- bill of materials ---------------- */

  const BOM_TABS = { gear: '设备清单', cables: '线材统计', ports: '接口 / 端口', patch: '接线明细' };

  function statCard(value, unit, label) {
    return '<div class="bom-stat"><i class="v"><b>' + value + '</b><span>' + unit + '</span></i><em>' + label + '</em></div>';
  }

  /* V1.72 — every schedule is editable. The Pro-only bar lets the user add
     any known fact (rental / purchase price, homepage, notes...) as a column;
     those columns are carried into the matching CSV export. */
  /* V1.73: 官网主页 was removed; Notes is now a native editable column. */
  const KNOWN_COLS = ['租赁价 ¥/天', '采购价 ¥'];

  function customBar(id, cols, placeholder) {
    let h = '<div class="bom-custom-bar"><span class="dim">' + t('自定义栏位') + '：</span>';
    cols.forEach(c => {
      /* the chip label is an input, so NOTES1 can be renamed in place and the
         new name immediately becomes the inspector label + CSV header */
      h += '<span class="bom-col-chip">' +
        '<input class="bom-col-name" data-list="' + id + '" data-col="' + esc(c) +
        '" value="' + esc(c) + '" title="' + t('点击可重命名') + '" spellcheck="false">' +
        '<button class="bom-col-del" data-list="' + id + '" data-delcol="' + esc(c) +
        '" title="' + t('删除栏位') + '">×</button></span>';
    });
    h += '<input class="bom-new-col" data-list="' + id + '" placeholder="' + t(placeholder) + '" spellcheck="false">' +
      '<button class="btn sm ghost" data-addcol="' + id + '">' + t('添加栏位') + '</button>' +
      '<button class="btn sm ghost bom-quick bom-notes" data-addnotes="' + id + '">+' + t('NOTES') + '</button>';
    KNOWN_COLS.forEach(c => {
      h += '<button class="btn sm ghost bom-quick" data-quickcol="' + esc(c) + '" data-list="' + id + '">+' + esc(c) + '</button>';
    });
    return h + '</div>';
  }

  /* V1.73: however many columns the user adds, the table is squeezed into
     one page width (table-layout:fixed + smaller type/padding). No horizontal
     scrolling, no columns escaping the printed page. */
  function fitBom(body) {
    if (!body) return;
    let max = 0;
    const tables = body.querySelectorAll('table.bom-table');
    tables.forEach(tb => {
      const head = tb.querySelector('thead tr');
      const n = head ? head.children.length : 0;
      if (n > max) max = n;
      if (!n) return;
      /* a generated colgroup always sums to 100%: 20 extra user columns
         still fit one page width instead of scrolling off the sheet */
      const old = tb.querySelector('colgroup');
      if (old) old.remove();
      const weights = [];
      for (let i = 0; i < n; i++) weights.push(i === 0 ? 2.2 : 1);
      const sum = weights.reduce((a, b) => a + b, 0);
      const cg = document.createElement('colgroup');
      cg.innerHTML = weights.map(w => '<col style="width:' + (w * 100 / sum).toFixed(3) + '%">').join('');
      tb.insertBefore(cg, tb.firstChild);
    });
    const fs = Math.max(8, Math.min(11.5, 11.5 * 12 / Math.max(12, max)));
    const pad = Math.max(2, Math.round(6 - max * 0.12));
    body.style.setProperty('--bom-fs', fs.toFixed(2) + 'px');
    body.style.setProperty('--bom-pad', pad + 'px');
  }

  function editCell(rowKey, field, value, suffix) {
    return '<input class="bom-cell bom-edit" data-editkey="' + esc(rowKey) + '" data-editfield="' + field +
      '" value="' + esc(value == null ? '' : value) + '" spellcheck="false" title="' + t('点击可编辑') + '">' +
      (suffix ? ' <span class="dim small">' + suffix + '</span>' : '');
  }

  function listCell(id, rowKey, col) {
    return '<td><input class="bom-cell" data-list="' + id + '" data-customkey="' + esc(rowKey) +
      '" data-customcol="' + esc(col) + '" value="' + esc(R.listVal(id, rowKey, col)) + '" spellcheck="false"></td>';
  }

  function proCols(id) {
    return (global.RDLicense && global.RDLicense.isPro()) ? R.listCols(id) : [];
  }


  function renderBom(tab) {
    const tabKey = BOM_TABS[tab] ? tab : 'gear';
    const plan = R.state.plan;
    document.getElementById('bomPlanName').textContent = plan.name || 'Untitled plan';
    document.getElementById('bomPlanMeta').textContent = [
      plan.jobId, plan.client, plan.venue,
      plan.eventDate ? t('活动 ') + plan.eventDate : '',
      plan.rigDate ? t('装台 ') + plan.rigDate : ''
    ].filter(Boolean).join('  ·  ');

    document.querySelectorAll('#bomTabs button').forEach(b => b.classList.toggle('on', b.dataset.bom === tabKey));

    const bom = R.bomRows();
    const cs = R.cableStats();
    const ps = R.portStats();
    const totalPorts = ps.reduce((n, p) => n + p.total, 0);
    const usedPorts = ps.reduce((n, p) => n + p.connected, 0);

    document.getElementById('bomSummary').innerHTML =
      statCard(bom.qty, t('件'), t('设备总数')) +
      statCard(bom.kinds, t('种'), t('设备型号')) +
      statCard(bom.categories, t('类'), t('分类')) +
      /* community entries carry no weight / RU / watts — show a dash instead
         of a misleading zero */
      statCard(bom.weight || '—', bom.weight ? 'kg' : '', t('总重量')) +
      statCard(bom.ru || '—', bom.ru ? 'U' : '', t('机架空间')) +
      statCard(bom.watts ? Math.round(bom.watts) : '—', bom.watts ? 'W' : '', t('总功耗')) +
      statCard(cs.qty, t('根'), t('线缆数量')) +
      statCard(cs.total, 'm', t('线缆总长')) +
      statCard(cs.types, t('型'), t('线材种类')) +
      statCard(usedPorts + ' / ' + totalPorts, '', t('端口占用')) +
      ((bom.powerUnknown || bom.powerEstimated)
        ? '<div class="bom-power-note">' + t('功耗口径') + '：' +
          (bom.powerUnknown ? t('未知 {0} 台（未计入）', bom.powerUnknown) : '') +
          (bom.powerUnknown && bom.powerEstimated ? ' · ' : '') +
          (bom.powerEstimated ? t('含手填/估算 {0} 台（已计入）', bom.powerEstimated) : '') +
          '</div>' : '');

    const body = document.getElementById('bomBody');
    /* every render pass re-fits the table to one page width */
    const setBody = function (html) { body.innerHTML = html; fitBom(body); };

    if (tabKey === 'gear') {
      if (!bom.qty) { setBody('<div class="empty-note">' + t('计划里还没有器材') + '</div>'); return; }
      /* V1.73: Pro shows editable cells + a custom-column bar; Free keeps the
         read-only 10-column table (adds the inspector Notes column). */
      const pro = !!(global.RDLicense && global.RDLicense.isPro());
      const cols = pro ? R.listCols('gear') : [];
      const colSpan = 10 + cols.length;

      let html = pro ? customBar('gear', cols, '如：预计租赁费用、采购费用') : '';

      html += '<table class="grid bom-table bom-gear"><thead><tr>' +
        '<th>' + t('设备') + '</th><th>' + t('品牌') + '</th><th class="num">' + t('数量') + '</th><th class="num">' + t('单重') + '</th>' +
        '<th class="num">' + t('总重') + '</th><th class="num">U</th><th class="num">' + t('功耗/台') + '</th><th>' + t('功耗来源') + '</th><th>' + t('用途标签') + '</th><th>' + t('备注') + '</th>';
      cols.forEach(c => { html += '<th>' + esc(c) + '</th>'; });
      html += '</tr></thead><tbody>';
      bom.groups.forEach(g => {
        html += '<tr class="bom-cat"><td colspan="' + colSpan + '">' + esc(g.category) +
          '<em>' + (g.weight
            ? t('{0} 种 · {1} 件 · {2} kg', g.rows.length, g.qty, g.weight)
            : t('{0} 种 · {1} 件', g.rows.length, g.qty)) + '</em></td></tr>';
        g.rows.forEach(r => {
          html += '<tr>' +
            '<td><b>' + esc(r.name) + '</b></td>' +
            '<td class="dim">' + (pro ? editCell(r.key, 'maker', r.maker || '') : esc(r.maker || '—')) + '</td>' +
            '<td class="num strong">' + r.qty + '</td>' +
            '<td class="num dim">' + (r.unitWeight ? r.unitWeight + ' kg' : '—') + '</td>' +
            '<td class="num">' + (r.weight ? r.weight + ' kg' : '—') + '</td>' +
            '<td class="num dim">' + (r.ru ? r.ru : '—') + '</td>' +
            '<td class="num dim">' + (pro
              ? editCell(r.key, 'watts', r.wattsUnit == null ? '' : r.wattsUnit, 'W')
              : (r.wattsUnit == null ? t('未知') : r.wattsUnit + ' W')) + '</td>' +
            '<td class="dim small">' + (global.RDPower ? t(global.RDPower.sourceLabel(r.powerSource && r.powerSource.kind)) : '—') +
              (r.powerUnknown ? ' <span style="color:#f59e0b">(' + r.powerUnknown + ')</span>' : '') + '</td>' +
            '<td class="dim small">' + (pro
              ? editCell(r.key, 'label', r.labels.join(', '))
              : esc(r.labels.join(', ') || '—')) + '</td>' +
            '<td class="dim small">' + (pro
              ? editCell(r.key, 'notes', r.notes || '')
              : esc(r.notes || '—')) + '</td>';
          cols.forEach(c => { html += listCell('gear', r.key, c); });
          html += '</tr>';
        });
      });
      html += '</tbody><tfoot><tr><td colspan="2">' + t('合计') + '</td>' +
        '<td class="num">' + bom.qty + '</td><td class="num">—</td>' +
        '<td class="num">' + (bom.weight ? bom.weight + ' kg' : '—') + '</td>' +
        '<td class="num">' + (bom.ru ? bom.ru : '—') + '</td>' +
        '<td class="num">' + (bom.watts ? Math.round(bom.watts) + ' W' : '—') + '</td><td class="dim small">' +
        (bom.powerUnknown ? t('未知 {0} 台', bom.powerUnknown) : '') + '</td><td></td><td></td>';
      cols.forEach(c => {
        /* numeric-looking values are summed in the footer */
        let sum = 0, any = false;
        bom.groups.forEach(g => g.rows.forEach(r => {
          const v = parseFloat(R.listVal('gear', r.key, c));
          if (isFinite(v)) { sum += v; any = true; }
        }));
        html += '<td class="num dim">' + (any ? Math.round(sum * 100) / 100 : '') + '</td>';
      });
      html += '</tr></tfoot></table>';
      setBody(html);
      return;
    }

    if (tabKey === 'cables') {
      const pro = !!(global.RDLicense && global.RDLicense.isPro());
      const cols = pro ? R.listCols('cables') : [];
      const bar = pro ? customBar('cables', cols, '如：线材品牌、盘号') : '';
      if (!cs.qty) { setBody(bar + '<div class="empty-note">' + t('还没有连线，先从左栏器材的输出端口拖到输入端口') + '</div>'); return; }
      let html = bar + '<div class="bom-cols">';
      html += '<div><div class="bom-sub">' + t('按线材类型统计') + '</div><table class="grid bom-table bom-cable-sum"><thead><tr>' +
        '<th>' + t('类型') + '</th><th class="num">' + t('数量') + '</th><th class="num">' + t('总长') + '</th><th class="num">' + t('平均') + '</th>' +
        '<th class="num">' + t('最长') + '</th><th class="num">' + t('最短') + '</th><th>' + t('方向') + '</th></tr></thead><tbody>';
      cs.list.forEach(c => {
        html += '<tr>' +
          '<td><i class="dot" style="background:' + sigColor(c.signal) + '"></i><b>' + sigLabel(c.signal) + '</b></td>' +
          '<td class="num strong">' + c.qty + '</td>' +
          '<td class="num">' + c.total + ' m</td>' +
          '<td class="num dim">' + c.avg + ' m</td>' +
          '<td class="num dim">' + c.max + ' m</td>' +
          '<td class="num dim">' + c.min + ' m</td>' +
          '<td class="dim small">' + (c.bidirectional ? t('双向 ⇄') : t('单向 →')) + '</td>' +
          '</tr>';
      });
      html += '</tbody><tfoot><tr><td>' + t('合计') + '</td><td class="num">' + cs.qty + '</td>' +
        '<td class="num">' + cs.total + ' m</td><td class="num">—</td><td class="num">—</td>' +
        '<td class="num">—</td><td></td></tr></tfoot></table>' +
        '<div class="bom-foot-note">' + t('建议按 +10% 余量备线：约 {0} m', Math.ceil(cs.total * 1.1)) + '</div></div>';

      html += '<div><div class="bom-sub">' + t('合并同类项') + '</div><table class="grid bom-table bom-cable-detail"><thead><tr>' +
        '<th>#</th><th>' + t('类型') + '</th><th class="num">' + t('单根长度') + '</th><th class="num">' + t('数量') + '</th>' +
        '<th class="num">' + t('合计长度') + '</th><th>' + t('标签') + '</th>' +
        cols.map(c => '<th>' + esc(c) + '</th>').join('') +
        '</tr></thead><tbody>';
      cs.groups.forEach((g, i) => {
        html += '<tr>' +
          '<td class="num dim">' + (i + 1) + '</td>' +
          '<td><i class="dot" style="background:' + sigColor(g.signal) + '"></i><b>' + sigLabel(g.signal) + '</b></td>' +
          '<td class="num">' + g.length + ' m</td>' +
          '<td class="num strong">' + g.qty + '</td>' +
          '<td class="num">' + g.total + ' m</td>' +
          '<td class="mono dim small">' + esc(g.labels.join(' / ') || '—') + '</td>';
        cols.forEach(c => { html += listCell('cables', g.key, c); });
        html += '</tr>';
      });
      html += '</tbody></table></div></div>';
      setBody(html);
      return;
    }

    /* V1.72: the EFP / patch schedule is editable in the same way */
    if (tabKey === 'patch') {
      const rows = R.patchRows();
      const pro = !!(global.RDLicense && global.RDLicense.isPro());
      const cols = pro ? R.listCols('patch') : [];
      const bar = pro ? customBar('patch', cols, '如：端口号、备注') : '';
      if (!rows.length) { setBody(bar + '<div class="empty-note">' + t('还没有连线') + '</div>'); return; }
      let html = bar + '<table class="grid bom-table bom-patch"><thead><tr>' +
        '<th>' + t('从设备') + '</th><th>' + t('输出端口') + '</th>' +
        '<th>' + t('到设备') + '</th><th>' + t('输入端口') + '</th>' +
        '<th>' + t('线材') + '</th><th class="num">' + t('长度') + '</th>' +
        '<th>' + t('标签') + '</th><th>' + t('方向') + '</th>' +
        cols.map(c => '<th>' + esc(c) + '</th>').join('') +
        '</tr></thead><tbody>';
      rows.forEach(r => {
        const key = 'patch-' + r.id;
        html += '<tr>' +
          '<td><b>' + esc(r.from) + '</b></td>' +
          '<td class="mono dim small">' + esc(r.fromPort) + '</td>' +
          '<td><b>' + esc(r.to) + '</b></td>' +
          '<td class="mono dim small">' + esc(r.toPort) + '</td>' +
          '<td>' + esc(sigLabel(r.signal)) + '</td>' +
          '<td class="num">' + r.length + ' m</td>' +
          '<td class="dim small">' + esc(r.label || '—') + '</td>' +
          '<td class="dim small">' + (r.bidirectional ? t('双向 ⇄') : t('单向 →')) + '</td>';
        cols.forEach(c => { html += listCell('patch', key, c); });
        html += '</tr>';
      });
      html += '</tbody></table>';
      setBody(html);
      return;
    }

    /* ports */
    const pro = !!(global.RDLicense && global.RDLicense.isPro());
    const cols = pro ? R.listCols('ports') : [];
    const bar = pro ? customBar('ports', cols, '如：机柜位置、备注') : '';
    if (!ps.length) { setBody(bar + '<div class="empty-note">' + t('计划里还没有器材') + '</div>'); return; }
    let html = bar + '<table class="grid bom-table bom-ports"><thead><tr>' +
      '<th>' + t('设备') + '</th><th>' + t('分类') + '</th><th class="num">' + t('接口') + '</th><th class="num">' + t('已接') + '</th>' +
      '<th class="num">' + t('空输入') + '</th><th class="num">' + t('空输出') + '</th><th>' + t('未接端口') + '</th>' +
      cols.map(c => '<th>' + esc(c) + '</th>').join('') +
      '</tr></thead><tbody>';
    ps.forEach(p => {
      const free = p.ports.filter(x => !x.connected).map(x => x.name);
      html += '<tr>' +
        '<td><b>' + esc(p.label) + '</b><br><span class="dim small">' + esc(p.name) + '</span></td>' +
        '<td class="dim small">' + esc(p.category || '—') + '</td>' +
        '<td class="num">' + p.total + '</td>' +
        '<td class="num">' + p.connected + '</td>' +
        '<td class="num dim">' + p.freeIn + '</td>' +
        '<td class="num dim">' + p.freeOut + '</td>' +
        '<td class="dim small">' + esc(free.length ? clip(free.join(', '), 60) : t('全部已接')) + '</td>';
      cols.forEach(c => { html += listCell('ports', 'ports-' + p.name + '|' + p.label, c); });
      html += '</tr>';
    });
    html += '</tbody><tfoot><tr><td colspan="2">' + t('合计') + '</td><td class="num">' + totalPorts + '</td>' +
      '<td class="num">' + usedPorts + '</td><td class="num">' +
      ps.reduce((n, p) => n + p.freeIn, 0) + '</td><td class="num">' +
      ps.reduce((n, p) => n + p.freeOut, 0) + '</td><td></td>' +
      cols.map(() => '<td></td>').join('') + '</tr></tfoot></table>';
    setBody(html);
  }

  /* ---------------- project board ---------------- */

  const STATUS_LABEL = {
    get active() { return t('进行中'); },
    get upcoming() { return t('待开始'); },
    get past() { return t('已完成'); },
    get archived() { return t('已归档'); }
  };
  const STATUS_COLOR = { active: '#35d0ba', upcoming: '#4c8dff', past: '#8fa1b3', archived: '#5e7183' };

  function renderBoard(filter) {
    const host = document.getElementById('boardGrid');
    if (!host) return;
    const list = R.listPlans().slice();
    const f = filter || 'all';
    const rows = list
      .filter(p => f === 'all' || p.status === f)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

    const LABELS = {
      all: t('全部'), active: t('进行中'), upcoming: t('待开始'),
      past: t('已完成'), archived: t('已归档')
    };
    document.querySelectorAll('#boardTabs button').forEach(b => {
      const st = b.dataset.status;
      const n = st === 'all' ? list.length : list.filter(p => p.status === st).length;
      b.classList.toggle('on', st === f);
      b.innerHTML = (LABELS[st] || st) + ' <em>' + n + '</em>';
    });

    if (!rows.length) {
      host.innerHTML = '<div class="empty-note" style="grid-column:1/-1">' + t('这个分类下还没有项目') + '</div>';
      return;
    }

    host.innerHTML = rows.map(p => {
      const col = STATUS_COLOR[p.status] || '#8fa1b3';
      const date = p.eventDate ? new Date(p.eventDate + 'T00:00:00')
        .toLocaleDateString(global.RDLang && global.RDLang.lang === 'en' ? 'en-US'
          : (global.RDLang && global.RDLang.lang === 'zh-TW' ? 'zh-TW' : 'zh-CN'), { month: 'short', day: 'numeric' }) : '—';
      return '<button class="plan-card" data-open="' + p.id + '">' +
        '<div class="pc-top"><span class="pc-status" style="color:' + col + ';border-color:' + col + '">' +
        (STATUS_LABEL[p.status] || p.status) + '</span>' +
        (p.jobId ? '<span class="pc-job">' + esc(p.jobId) + '</span>' : '') + '</div>' +
        '<div class="pc-name">' + esc(p.name) + '</div>' +
        '<div class="pc-client">' + esc(p.client || t('内部项目')) + '</div>' +
        '<div class="pc-foot"><span>' + p.items + ' items · ' + p.cables + ' cables</span><span>' + date + '</span></div>' +
        '<span class="pc-del" data-del="' + p.id + '" title="' + t('删除') + '">×</span>' +
        '</button>';
    }).join('');
  }

  function renderAll() {
    renderCanvas();
    renderPanels();
  }

  /* Current polyline of a cable (auto or manual) — used by the drag editor. */
  function cablePts(cable) {
    const ep = R.endpointsOf(cable);
    if (!ep) return null;
    return routeFor(cable, ep).pts.map(p => ({ x: p.x, y: p.y }));
  }

  global.RDRender = {
    renderAll, renderCanvas, renderPanels, renderInspector, renderPack,
    renderPatch, renderKey, renderStatus, renderBoard, renderBom,
    cablePts,
    sigColor, sigLabel, sigShort, pathD: RT.pathD, esc, clip,
    STATUS_LABEL, STATUS_COLOR, BOM_TABS
  };
})(window);
