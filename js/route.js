/* RigDeck — cable routing
   Orthogonal, obstacle-aware routing on a Hanan grid (candidate lines only at
   port stubs and inflated obstacle edges). Because every vertex sits exactly on
   a port coordinate, the result is *strictly* horizontal/vertical — no 1–2 px
   diagonal slivers, no staircase hooks. Bends are rounded later by pathD().

   This file is pure geometry: no DOM, no state writes. */

(function (global) {
  'use strict';

  const STUB = 24;       // straight run out of the SOURCE port before any bend
  /* Ver1.28i: the receiving end keeps twenty grid points (8px each) clear
     between its port and the first branch/bend. This applies to auto routes,
     manual routes and the grouped shared lane alike. */
  const STUB_IN = 160;   // 20 grid points × 8px, receiver side only
  const PAD = 11;        // obstacle inflation
  const TURN = 22;       // bend penalty, in world units — higher than 1.28h so
                         // the router prefers a clean 2-bend run over a jog
  const MIN_GAP = 6;     // candidate lines closer than this collapse into one
  const RAIL = 52;       // outer escape lane beyond every obstacle
  const EPS = 0.6;       // boundary tolerance for the blocking test
  /* Ver1.28m: traffic costs. A previously routed cable is never a hard
     obstacle (crossings can be unavoidable), but overlapping it is much
     worse than crossing it, and a near-parallel run gets a small nudge into
     an adjacent 8px lane so bundles form a tidy comb instead of a pile. */
  const SOFT_OVERLAP = 90;
  const SOFT_CROSS = 48;
  const SOFT_NEAR = 14;
  const SOFT_NEAR_D = 7;
  const SOFT_MAX = 160;  // cap candidate traffic segments for performance

  /* ---------------- small binary heap ---------------- */

  function Heap() { this.a = []; }
  Heap.prototype.push = function (node) {
    const a = this.a;
    a.push(node);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].f <= a[i].f) break;
      const t = a[p]; a[p] = a[i]; a[i] = t;
      i = p;
    }
  };
  Heap.prototype.pop = function () {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length && last) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l].f < a[m].f) m = l;
        if (r < a.length && a[r].f < a[m].f) m = r;
        if (m === i) break;
        const t = a[m]; a[m] = a[i]; a[i] = t;
        i = m;
      }
    }
    return top;
  };
  Heap.prototype.size = function () { return this.a.length; };

  /* ---------------- obstacles ---------------- */

  /* Items the cable touches are excluded so a cable may leave its own gear. */
  function obstaclesFor(items, skipIds) {
    const R = global.RD;
    const out = [];
    for (const it of items) {
      if (skipIds.indexOf(it.id) >= 0) continue;
      const m = R.metrics(it);
      out.push({
        x1: it.x - PAD, y1: it.y - PAD,
        x2: it.x + m.w + PAD, y2: it.y + m.h + PAD
      });
    }
    return out;
  }

  /* ---------------- routing ---------------- */

  function simple(a, b) {
    /* Fallback: leave along the normal, meet in the middle band. */
    const sa = { x: a.x + a.nx * STUB, y: a.y + a.ny * STUB };
    const sb = { x: b.x + b.nx * STUB_IN, y: b.y + b.ny * STUB_IN };
    if (a.nx !== 0) {
      const mx = (sa.x + sb.x) / 2;
      return [a, sa, { x: mx, y: sa.y }, { x: mx, y: sb.y }, sb, b];
    }
    const my = (sa.y + sb.y) / 2;
    return [a, sa, { x: sa.x, y: my }, { x: sb.x, y: my }, sb, b];
  }

  const DIX = [1, -1, 0, 0];
  const DIY = [0, 0, 1, -1];
  function dirIdx(nx, ny) { return nx > 0 ? 0 : nx < 0 ? 1 : ny > 0 ? 2 : 3; }

  /* Does an axis-aligned segment cut through any inflated obstacle? Lines that
     run exactly along an obstacle edge are allowed (that's the lane itself). */
  function hitH(y, x1, x2, obs) {
    const a = Math.min(x1, x2), b = Math.max(x1, x2);
    for (let k = 0; k < obs.length; k++) {
      const o = obs[k];
      if (y <= o.y1 + EPS || y >= o.y2 - EPS) continue;
      if (b <= o.x1 + EPS || a >= o.x2 - EPS) continue;
      return true;
    }
    return false;
  }
  function hitV(x, y1, y2, obs) {
    const a = Math.min(y1, y2), b = Math.max(y1, y2);
    for (let k = 0; k < obs.length; k++) {
      const o = obs[k];
      if (x <= o.x1 + EPS || x >= o.x2 - EPS) continue;
      if (b <= o.y1 + EPS || a >= o.y2 - EPS) continue;
      return true;
    }
    return false;
  }

  /* Ver1.28m: extra cost for an orthogonal edge that overlaps, crosses,
     or crowds an already-routed cable. Segments are axis-aligned. */
  function trafficH(y, x1, x2, soft) {
    let c = 0;
    const a = Math.min(x1, x2), b = Math.max(x1, x2);
    for (let k = 0; k < soft.length; k++) {
      const s = soft[k];
      if (s.y1 === s.y2) {
        const ov = Math.min(b, Math.max(s.x1, s.x2)) - Math.max(a, Math.min(s.x1, s.x2));
        if (ov <= 4) continue;
        const dy = Math.abs(y - s.y1);
        if (dy < 2) c += SOFT_OVERLAP;
        else if (dy < SOFT_NEAR_D) c += SOFT_NEAR;
      } else {
        const sx = s.x1, ya = Math.min(s.y1, s.y2), yb = Math.max(s.y1, s.y2);
        if (sx > a - 2 && sx < b + 2 && y > ya - 2 && y < yb + 2) c += SOFT_CROSS;
      }
    }
    return c;
  }
  function trafficV(x, y1, y2, soft) {
    let c = 0;
    const a = Math.min(y1, y2), b = Math.max(y1, y2);
    for (let k = 0; k < soft.length; k++) {
      const s = soft[k];
      if (s.x1 === s.x2) {
        const ov = Math.min(b, Math.max(s.y1, s.y2)) - Math.max(a, Math.min(s.y1, s.y2));
        if (ov <= 4) continue;
        const dx = Math.abs(x - s.x1);
        if (dx < 2) c += SOFT_OVERLAP;
        else if (dx < SOFT_NEAR_D) c += SOFT_NEAR;
      } else {
        const sy = s.y1, xa = Math.min(s.x1, s.x2), xb = Math.max(s.x1, s.x2);
        if (sy > a - 2 && sy < b + 2 && x > xa - 2 && x < xb + 2) c += SOFT_CROSS;
      }
    }
    return c;
  }

  /* Collapse near-duplicate candidate lines, but never drop a port anchor. */
  function dedupe(vals, anchors) {
    const sorted = vals.slice().sort(function (a, b) { return a - b; });
    const out = [];
    for (const v of sorted) {
      if (!out.length) { out.push(v); continue; }
      const prev = out[out.length - 1];
      if (v - prev < MIN_GAP) {
        const pAt = anchors.indexOf(prev) >= 0;
        const vAt = anchors.indexOf(v) >= 0;
        if (vAt && !pAt) out[out.length - 1] = v;
        continue;
      }
      out.push(v);
    }
    return out;
  }

  function near(list, v) {
    let best = -1, bd = Infinity;
    for (let i = 0; i < list.length; i++) {
      const d = Math.abs(list[i] - v);
      if (d < bd) { bd = d; best = i; }
    }
    return bd < 1.5 ? best : -1;
  }

  /* a, b: {x, y, nx, ny} — port anchor and outward normal.
     Returns {pts, bbox}. */
  /* Strictly inside (not just touching an edge)? */
  function strictIn(p, o) {
    return p.x > o.x1 + EPS && p.x < o.x2 - EPS &&
      p.y > o.y1 + EPS && p.y < o.y2 - EPS;
  }

  function route(a, b, obsIn, softIn) {
    const sa = { x: a.x + a.nx * STUB, y: a.y + a.ny * STUB };
    const sb = { x: b.x + b.nx * STUB_IN, y: b.y + b.ny * STUB_IN };
    /* Ver1.28m: only nearby traffic matters. Keeping the cap low avoids a
       combinatorial grid when a large plan has been routed already. */
    const bx1 = Math.min(sa.x, sb.x) - RAIL * 2, bx2 = Math.max(sa.x, sb.x) + RAIL * 2;
    const by1 = Math.min(sa.y, sb.y) - RAIL * 2, by2 = Math.max(sa.y, sb.y) + RAIL * 2;
    const soft = (softIn || []).filter(function (s) {
      if (!s) return false;
      const x1 = Math.min(s.x1, s.x2), x2 = Math.max(s.x1, s.x2);
      const y1 = Math.min(s.y1, s.y2), y2 = Math.max(s.y1, s.y2);
      return x2 >= bx1 && x1 <= bx2 && y2 >= by1 && y1 <= by2;
    }).slice(-SOFT_MAX);

    /* Port burial: dragging one box over another can leave a port — and its
       24px stub — strictly inside a foreign box. The router then has no
       legal move at all and falls back to a straight line that leaves
       backwards through the port (looks like the cable swapped to the
       opposite direction). A box the stub is *inside* can never be honoured
       anyway: the cable must cross it to reach its port. Drop those boxes
       so A* keeps a legal escape and the run still leaves along the normal.
       The stub never sits inside its own gear (24 > 11 inflation), so this
       only ever fires on foreign boxes. */
    const obs = obsIn.filter(function (o) { return !strictIn(sa, o) && !strictIn(sb, o); });

    if (Math.abs(sa.x - sb.x) < 0.5 && Math.abs(sa.y - sb.y) < 0.5) {
      return withReceiverStub(pack([{ x: a.x, y: a.y }, sa, sb, { x: b.x, y: b.y }]), b);
    }

    /* --- candidate lines: ports, obstacle edges, outer rails --- */
    const rawX = [sa.x, sb.x, (sa.x + sb.x) / 2];
    const rawY = [sa.y, sb.y, (sa.y + sb.y) / 2];
    let ox1 = Infinity, oy1 = Infinity, ox2 = -Infinity, oy2 = -Infinity;
    for (const o of obs) {
      rawX.push(o.x1, o.x2);
      rawY.push(o.y1, o.y2);
      if (o.x1 < ox1) ox1 = o.x1;
      if (o.y1 < oy1) oy1 = o.y1;
      if (o.x2 > ox2) ox2 = o.x2;
      if (o.y2 > oy2) oy2 = o.y2;
    }
    if (!isFinite(ox1)) {
      ox1 = Math.min(sa.x, sb.x); ox2 = Math.max(sa.x, sb.x);
      oy1 = Math.min(sa.y, sb.y); oy2 = Math.max(sa.y, sb.y);
    }
    rawX.push(ox1 - RAIL, ox2 + RAIL, Math.min(sa.x, sb.x) - RAIL, Math.max(sa.x, sb.x) + RAIL);
    rawY.push(oy1 - RAIL, oy2 + RAIL, Math.min(sa.y, sb.y) - RAIL, Math.max(sa.y, sb.y) + RAIL);
    /* Offer lanes just beside existing runs, so an avoided cable can settle
       into a clean parallel comb instead of taking a long outer detour. */
    soft.forEach(function (s) {
      if (s.y1 === s.y2) rawY.push(s.y1 - 8, s.y1 + 8);
      else rawX.push(s.x1 - 8, s.x1 + 8);
    });

    const X = dedupe(rawX, [sa.x, sb.x]);
    const Y = dedupe(rawY, [sa.y, sb.y]);
    const nx = X.length, ny = Y.length;
    if (nx < 2 || ny < 2 || nx * ny > 60000) return withReceiverStub(pack(simple(a, b)), b);

    const i0 = near(X, sa.x), j0 = near(Y, sa.y);
    const i1 = near(X, sb.x), j1 = near(Y, sb.y);
    if (i0 < 0 || j0 < 0 || i1 < 0 || j1 < 0) return withReceiverStub(pack(simple(a, b)), b);

    /* --- pre-compute blocked edges (only between adjacent lines) --- */
    const nE = nx * ny;
    const hb = new Uint8Array(nE);   /* (i,j) -> (i+1,j) */
    const vb = new Uint8Array(nE);   /* (i,j) -> (i,j+1) */
    const hp = new Float32Array(nE); /* Ver1.28m: traffic penalty on h edge */
    const vp = new Float32Array(nE);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const idx = j * nx + i;
        if (i + 1 < nx && hitH(Y[j], X[i], X[i + 1], obs)) hb[idx] = 1;
        if (j + 1 < ny && hitV(X[i], Y[j], Y[j + 1], obs)) vb[idx] = 1;
        if (soft.length) {
          if (i + 1 < nx) hp[idx] = trafficH(Y[j], X[i], X[i + 1], soft);
          if (j + 1 < ny) vp[idx] = trafficV(X[i], Y[j], Y[j + 1], soft);
        }
      }
    }

    const start = j0 * nx + i0;
    const goal = j1 * nx + i1;
    const dStart = dirIdx(a.nx, a.ny);
    const dGoal = dirIdx(-b.nx, -b.ny);

    const N4 = nE * 4;
    const gScore = new Float32Array(N4).fill(Infinity);
    const from = new Int32Array(N4).fill(-1);
    const closed = new Uint8Array(N4);
    const gx = i1, gy = j1;
    const hcost = function (i, j) { return Math.abs(X[i] - X[gx]) + Math.abs(Y[j] - Y[gy]); };

    const open = new Heap();
    const s0 = start * 4 + dStart;
    gScore[s0] = 0;
    open.push({ s: s0, f: hcost(i0, j0) });

    let best = -1, bestG = Infinity;
    const MAX_POP = 40000;
    let pops = 0;

    while (open.size()) {
      const cur = open.pop();
      const s = cur.s;
      if (closed[s]) continue;
      closed[s] = 1;
      if (++pops > MAX_POP) break;
      const idx = s >> 2, d = s & 3;
      if (idx === goal) { best = s; bestG = gScore[s]; break; }

      const i = idx % nx, j = (idx / nx) | 0;
      for (let nd = 0; nd < 4; nd++) {
        const ni = i + DIX[nd], nj = j + DIY[nd];
        if (ni < 0 || nj < 0 || ni >= nx || nj >= ny) continue;
        if (nd === 0 && hb[idx]) continue;
        if (nd === 1 && hb[j * nx + ni]) continue;
        if (nd === 2 && vb[idx]) continue;
        if (nd === 3 && vb[nj * nx + i]) continue;
        const nIdx = nj * nx + ni;
        const step = Math.abs(X[ni] - X[i]) + Math.abs(Y[nj] - Y[j]);
        let cost = gScore[s] + step;
        if (soft.length) {
          if (nd === 0) cost += hp[idx];
          else if (nd === 1) cost += hp[j * nx + ni];
          else if (nd === 2) cost += vp[idx];
          else if (nd === 3) cost += vp[nj * nx + i];
        }
        if (nd !== d) cost += TURN;
        if (nIdx === goal && nd !== dGoal) cost += TURN;
        const ns = nIdx * 4 + nd;
        if (cost < gScore[ns]) {
          gScore[ns] = cost;
          from[ns] = s;
          open.push({ s: ns, f: cost + hcost(ni, nj) });
        }
      }
    }

    if (best < 0) return withReceiverStub(pack(simple(a, b)), b);

    /* walk back */
    const cells = [];
    let s = best;
    while (s !== -1) {
      const idx = s >> 2;
      cells.push({ x: X[idx % nx], y: Y[(idx / nx) | 0] });
      if (idx === start) break;
      s = from[s];
    }
    cells.reverse();

    const pts = [{ x: a.x, y: a.y }];
    cells.forEach(function (p) {
      const prev = pts[pts.length - 1];
      if (Math.abs(prev.x - p.x) < 0.01 && Math.abs(prev.y - p.y) < 0.01) return;
      pts.push(p);
    });
    pts.push({ x: b.x, y: b.y });
    const clean = simplify(pts);
    centerJogs(clean, obs);
    return withReceiverStub(pack(clean), b);
  }

  /* A step of 10–20 px that lands right next to a port reads as a hook. Slide
     such a step to the middle of the run it belongs to (obstacles permitting)
     so the fold sits where the eye expects it. */
  function centerJogs(pts, obs) {
    if (!obs || !obs.length) return pts;
    for (let i = 1; i < pts.length - 2; i++) {
      const p = pts[i], q = pts[i + 1], n1 = pts[i - 1], n2 = pts[i + 2];
      const vert = Math.abs(q.x - p.x) < 0.01 && Math.abs(p.y - q.y) > 0.01;
      const horz = Math.abs(q.y - p.y) < 0.01 && Math.abs(p.x - q.x) > 0.01;
      if (!vert && !horz) continue;
      const len = vert ? Math.abs(q.y - p.y) : Math.abs(p.x - q.x);
      if (len > 46) continue;
      if (vert) {
        if (Math.abs(n1.y - p.y) > 0.01 || Math.abs(n2.y - q.y) > 0.01) continue;
        const from = n1.x, to = n2.x;
        if (Math.abs(to - from) < 90) continue;
        const dir = to > from ? 1 : -1;
        const cands = [(from + to) / 2, from + dir * 30, to - dir * 30];
        for (let c = 0; c < cands.length; c++) {
          if (Math.abs(cands[c] - from) < 26 || Math.abs(cands[c] - to) < 26) continue;
          const x = Math.round(cands[c]);
          if (hitV(x, p.y, q.y, obs) || hitH(p.y, from, x, obs) || hitH(q.y, x, to, obs)) continue;
          pts[i].x = x; pts[i + 1].x = x;
          break;
        }
      } else {
        if (Math.abs(n1.x - p.x) > 0.01 || Math.abs(n2.x - q.x) > 0.01) continue;
        const from = n1.y, to = n2.y;
        if (Math.abs(to - from) < 90) continue;
        const dir = to > from ? 1 : -1;
        const cands = [(from + to) / 2, from + dir * 30, to - dir * 30];
        for (let c = 0; c < cands.length; c++) {
          if (Math.abs(cands[c] - from) < 26 || Math.abs(cands[c] - to) < 26) continue;
          const y = Math.round(cands[c]);
          if (hitH(y, p.x, q.x, obs) || hitV(p.x, from, y, obs) || hitV(q.x, y, to, obs)) continue;
          pts[i].y = y; pts[i + 1].y = y;
          break;
        }
      }
    }
    return pts;
  }

  /* Collapse duplicate and collinear points; keep a clean Manhattan polyline. */
  function simplify(pts) {
    const out = [];
    for (const p of pts) {
      const last = out[out.length - 1];
      if (last && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.y - p.y) < 0.01) continue;
      out.push({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
    }
    if (out.length < 3) return out;
    const res = [out[0]];
    for (let i = 1; i < out.length - 1; i++) {
      const a = res[res.length - 1], b = out[i], c = out[i + 1];
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (Math.abs(cross) < 0.01) continue;   // collinear → drop b
      res.push(b);
    }
    res.push(out[out.length - 1]);
    return res;
  }

  /* Ver1.28i: strip the two kinds of *redundant* bend that survive plain
     collinear simplification:
       (1) a backtrack / U-turn — two parallel legs running in opposite
           directions with a tiny connector, which reads as a needless hook;
       (2) a micro-jog shorter than 6px between interior bends.
     The first and last points (the real port anchors) are never moved. */
  function tidy(pts) {
    let out = simplify(pts);
    if (out.length < 4) return out;
    for (let guard = 0; guard < 12; guard++) {
      let changed = false;
      for (let i = 1; i < out.length - 3; i++) {
        const a = out[i - 1], b = out[i], c = out[i + 1], d = out[i + 2], e = out[i + 3];
        /* horizontal backtrack: a—b →, b—c vertical, c—d ←, d—e vertical
           back onto a's line. Replace the whole hook by the shorter a—e. */
        if (Math.abs(b.y - a.y) < 0.01 && Math.abs(c.x - b.x) < 0.01 &&
            Math.abs(d.y - c.y) < 0.01 && Math.abs(e.x - d.x) < 0.01 &&
            (b.x - a.x) * (d.x - c.x) < 0) {
          const lo = Math.min(a.x, b.x), hi = Math.max(a.x, b.x);
          if (Math.abs(e.y - a.y) < 0.01 && e.x >= lo - 0.01 && e.x <= hi + 0.01) {
            out.splice(i, 4, { x: e.x, y: e.y });
            changed = true;
            break;
          }
        }
        /* vertical backtrack */
        if (Math.abs(b.x - a.x) < 0.01 && Math.abs(c.y - b.y) < 0.01 &&
            Math.abs(d.x - c.x) < 0.01 && Math.abs(e.y - d.y) < 0.01 &&
            (b.y - a.y) * (d.y - c.y) < 0) {
          const lo = Math.min(a.y, b.y), hi = Math.max(a.y, b.y);
          if (Math.abs(e.x - a.x) < 0.01 && e.y >= lo - 0.01 && e.y <= hi + 0.01) {
            out.splice(i, 4, { x: e.x, y: e.y });
            changed = true;
            break;
          }
        }
      }
      if (!changed) break;
      out = simplify(out);
    }
    /* Collapse sub-6px interior legs: q merges into p AND the next bend is
       shifted onto p's line, so the following run stays strictly orthogonal.
       Never touch the last point — it is a real port anchor. */
    for (let i = 2; i < out.length - 2; i++) {
      const p = out[i - 1], q = out[i], r = out[i + 1];
      const leg = Math.abs(q.x - p.x) + Math.abs(q.y - p.y);
      if (leg >= 6 || leg < 0.01) continue;
      if (Math.abs(q.y - p.y) < 0.01) { q.x = p.x; r.x = p.x; }
      else { q.y = p.y; r.y = p.y; }
    }
    return simplify(out);
  }

  function pack(pts) {
    const clean = tidy(pts);
    return bboxOf(clean);
  }

  function bboxOf(clean) {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    clean.forEach(function (p) {
      x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y);
      x2 = Math.max(x2, p.x); y2 = Math.max(y2, p.y);
    });
    return { pts: clean, bbox: { x1: x1, y1: y1, x2: x2, y2: y2 } };
  }

  /* Collinear simplification can drop the receiving stub when the last two
     legs share a row/column (very common on short runs). Re-insert it AFTER
     tidy so the 20-grid-point clearance survives rendering; returning through
     the stub is unavoidable when the two port stubs overlap, but the input
     leg itself must always stay square and full length. */
  function withReceiverStub(rt, b, minDist) {
    if (!rt || !rt.pts || rt.pts.length < 2 || !b) return rt;
    const min = minDist == null ? STUB_IN : minDist;
    const pts = rt.pts;
    const last = pts[pts.length - 1];
    if (Math.abs(last.x - b.x) > 0.01 || Math.abs(last.y - b.y) > 0.01) return rt;
    const q = pts[pts.length - 2];
    const d = b.nx !== 0 ? Math.abs(q.x - b.x) : Math.abs(q.y - b.y);
    if (d >= min - 0.5) return rt;
    const sb = { x: b.x + b.nx * min, y: b.y + b.ny * min };
    const out = pts.slice(0, -1);
    const prev = out[out.length - 1];
    if (!prev || Math.abs(prev.x - sb.x) > 0.01 || Math.abs(prev.y - sb.y) > 0.01) out.push(sb);
    out.push({ x: b.x, y: b.y });
    return bboxOf(out);
  }

  /* ---------------- manual routing (user-dragged) ---------------- */

  /* Ver1.28h: a bundle drag translates every waypoint — including the two
     that sit right in front of the ports. If the source-side waypoint is
     pushed back past its port, the first leg runs *into* the gear and then
     folds back; with the rounded corner that reads as a diagonal / kink at
     the interface. Keep each port-side waypoint at least one stub-length out
     along its own normal so the cable always leaves and enters squarely. */
  function clampFromPort(p, port, minDist) {
    if (!p || !port) return;
    if (port.nx !== 0) {
      const target = port.x + port.nx * minDist;
      if (port.nx > 0 && p.x < target) p.x = target;
      else if (port.nx < 0 && p.x > target) p.x = target;
    } else {
      const target = port.y + port.ny * minDist;
      if (port.ny > 0 && p.y < target) p.y = target;
      else if (port.ny < 0 && p.y > target) p.y = target;
    }
  }

  /* The stored polyline holds the points *between* the two port anchors —
     i.e. [stubA, …bends…, stubB]. Each hop is re-attached with a single
     orthogonal elbow so a manual run stays perfectly straight-legged even
     when its gear has been moved since the edit. Re-attachment is strict
     about port normals: the cable must LEAVE along a's normal and ENTER
     along b's normal, so dragging a box can never make the run look like
     it plugged into the opposite side of the gear. */
  function manRoute(a, b, wps) {
    const pts = [{ x: a.x, y: a.y }];
    let last = pts[0];
    let axis = a.nx !== 0 ? 'h' : 'v';
    /* Ver1.28h: route on a copy — rendering must never mutate stored wp,
       and snap the two port-adjacent bends back onto their normal stubs. */
    const raw = Array.isArray(wps) ? wps : (wps ? [wps] : []);
    const list = raw.filter(Boolean).map(p => ({ x: p.x, y: p.y }));
    if (list.length) {
      clampFromPort(list[0], a, STUB);
      clampFromPort(list[list.length - 1], b, STUB_IN);
    }
    let started = false;
    for (let k = 0; k < list.length; k++) {
      const p = list[k];
      if (!p) continue;
      if (!started) {
        started = true;
        /* first waypoint sits straight above/below the port (perpendicular
           to the normal): drop the stub first, then turn — otherwise the
           first leg would leave sideways through the gear */
        const perp = a.nx !== 0
          ? (Math.abs(p.x - a.x) <= 0.5 && Math.abs(p.y - a.y) > 0.5)
          : (Math.abs(p.y - a.y) <= 0.5 && Math.abs(p.x - a.x) > 0.5);
        if (perp) {
          const stub0 = { x: a.x + a.nx * STUB, y: a.y + a.ny * STUB };
          pts.push(stub0);
          last = stub0;
          axis = a.nx !== 0 ? 'v' : 'h';
        }
      }
      if (Math.abs(p.x - last.x) > 0.5 && Math.abs(p.y - last.y) > 0.5) {
        pts.push(axis === 'h' ? { x: p.x, y: last.y } : { x: last.x, y: p.y });
        last = pts[pts.length - 1];
        axis = axis === 'h' ? 'v' : 'h';
      }
      if (Math.abs(p.x - last.x) > 0.5) axis = 'h';
      else if (Math.abs(p.y - last.y) > 0.5) axis = 'v';
      pts.push({ x: p.x, y: p.y });
      last = pts[pts.length - 1];
    }
    /* re-attach to b along its port normal: swing out to the stub line,
       align with the port row/column, then run straight in */
    if (b.nx !== 0) {
      const col = b.x + b.nx * STUB_IN;
      if (Math.abs(last.y - b.y) > 0.5) {
        if (Math.abs(last.x - col) > 0.5) pts.push({ x: col, y: last.y });
        pts.push({ x: col, y: b.y });
      }
    } else {
      const row = b.y + b.ny * STUB_IN;
      if (Math.abs(last.x - b.x) > 0.5) {
        if (Math.abs(last.y - row) > 0.5) pts.push({ x: last.x, y: row });
        pts.push({ x: b.x, y: row });
      }
    }
    pts.push({ x: b.x, y: b.y });
    return withReceiverStub(pack(pts), b);
  }

  /* legacy name kept for callers from older builds */
  function viaRoute(a, b, wp) { return manRoute(a, b, [wp]); }

  /* ---------------- path string with rounded corners ---------------- */

  function fmt(p) { return p.x + ',' + p.y; }

  /* Every vertex is a true 90° bend, so a single radius reads correctly:
     straight legs stay straight and only the folds are rounded. */
  function pathD(pts, radius, endRadius) {
    const r = radius == null ? 9 : radius;
    const rEnd = endRadius == null ? r : endRadius;
    if (!pts || pts.length < 2) return '';
    let d = 'M' + fmt(pts[0]);
    if (pts.length === 2) return d + ' L' + fmt(pts[1]);
    for (let i = 1; i < pts.length - 1; i++) {
      const prev = pts[i - 1], p = pts[i], next = pts[i + 1];
      const ux = Math.sign(p.x - prev.x), uy = Math.sign(p.y - prev.y);
      const vx = Math.sign(next.x - p.x), vy = Math.sign(next.y - p.y);
      const lenIn = Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y);
      const lenOut = Math.abs(next.x - p.x) + Math.abs(next.y - p.y);
      const isEnd = (i === 1 || i === pts.length - 2);
      const rBase = isEnd ? rEnd : r;
      const rr = Math.max(0, Math.min(rBase, lenIn / 2, lenOut / 2));
      if (!rr) { d += ' L' + fmt(p); continue; }
      const q1 = { x: p.x - ux * rr, y: p.y - uy * rr };
      const q2 = { x: p.x + vx * rr, y: p.y + vy * rr };
      d += ' L' + fmt(q1) + ' Q' + fmt(p) + ' ' + fmt(q2);
    }
    return d + ' L' + fmt(pts[pts.length - 1]);
  }

  /* Point at fraction t of the total polyline length, plus the segment angle. */
  function pointAt(pts, t) {
    if (!pts || pts.length < 2) return { x: 0, y: 0, angle: 0 };
    let total = 0;
    const segs = [];
    for (let i = 1; i < pts.length; i++) {
      const dx = pts[i].x - pts[i - 1].x, dy = pts[i].y - pts[i - 1].y;
      const len = Math.hypot(dx, dy);
      if (len < 0.01) continue;
      segs.push({ a: pts[i - 1], b: pts[i], len: len });
      total += len;
    }
    if (!segs.length) return { x: pts[0].x, y: pts[0].y, angle: 0 };
    let want = total * Math.min(1, Math.max(0, t));
    for (const s of segs) {
      if (want <= s.len) {
        const k = s.len ? want / s.len : 0;
        return {
          x: s.a.x + (s.b.x - s.a.x) * k,
          y: s.a.y + (s.b.y - s.a.y) * k,
          angle: Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x) * 180 / Math.PI
        };
      }
      want -= s.len;
    }
    const last = segs[segs.length - 1];
    return {
      x: last.b.x, y: last.b.y,
      angle: Math.atan2(last.b.y - last.a.y, last.b.x - last.a.x) * 180 / Math.PI
    };
  }

  /* ---------------- cache ---------------- */

  const cache = new Map();
  const key = (a, b) => Math.round(a.x) + ',' + Math.round(a.y) + ',' + a.nx + ',' + a.ny + '>' +
    Math.round(b.x) + ',' + Math.round(b.y) + ',' + b.nx + ',' + b.ny;

  function get(a, b, obs, version) {
    const k = key(a, b) + '|' + version;
    let hit = cache.get(k);
    if (hit) return hit;
    hit = route(a, b, obs);
    /* Ver1.26b: LRU-style eviction instead of clearing the whole cache —
       a large drawing no longer recomputes 2000 routes on every new cable. */
    while (cache.size >= 2000) cache.delete(cache.keys().next().value);
    cache.set(k, hit);
    return hit;
  }

  /* Drop cached routes that pass through the given rectangle. */
  function invalidate(rect) {
    if (!rect) { cache.clear(); return; }
    for (const [k, v] of cache) {
      const b = v.bbox;
      if (!(b.x2 < rect.x1 || b.x1 > rect.x2 || b.y2 < rect.y1 || b.y1 > rect.y2)) cache.delete(k);
    }
  }

  function clear() { cache.clear(); }

  /* True when the axis-aligned segment p→q cuts through an inflated box. */
  function segBlocked(p, q, obs) {
    if (Math.abs(p.y - q.y) < 0.01) return hitH(p.y, p.x, q.x, obs);
    if (Math.abs(p.x - q.x) < 0.01) return hitV(p.x, p.y, q.y, obs);
    return true;   /* not axis-aligned: treat as blocked */
  }

  /* Ver1.28n: shared comb geometry for one bundle lane.
     a → stubA → lane → lane → stubB → b, strictly orthogonal. Lanes vary in x
     when the shared ports sit on a left/right edge, in y otherwise. Returns
     the RAW six-point list (caller validates, then packs it). */
  function combRoute(a, b, lane) {
    if (!a || !b) return null;
    const sa = { x: a.x + a.nx * STUB, y: a.y + a.ny * STUB };
    const sb = { x: b.x + b.nx * STUB_IN, y: b.y + b.ny * STUB_IN };
    if (a.nx !== 0) {
      return [{ x: a.x, y: a.y }, sa,
        { x: lane, y: sa.y }, { x: lane, y: sb.y }, sb, { x: b.x, y: b.y }];
    }
    return [{ x: a.x, y: a.y }, sa,
      { x: sa.x, y: lane }, { x: sb.x, y: lane }, sb, { x: b.x, y: b.y }];
  }

  global.RDRoute = {
    route: route, get: get, invalidate: invalidate, clear: clear,
    pathD: pathD, pointAt: pointAt, obstaclesFor: obstaclesFor,
    manRoute: manRoute, viaRoute: viaRoute, combRoute: combRoute,
    pack: pack, simplify: simplify, segBlocked: segBlocked, withReceiverStub: withReceiverStub,
    STUB: STUB, STUB_IN: STUB_IN, tidy: tidy
  };
})(window);
