/* depict.js - turn a parsed molecule into a 2D skeletal drawing.
   Rings go down as regular polygons, fused rings are reflected across the bond
   they share, chains zig-zag at 120 degrees, then a short relaxation pass pushes
   apart anything that landed on top of something else. */
(function (global) {
  'use strict';

  var BOND = 1.0;

  /* Element colours come from the page's theme tokens so the drawing stays
     readable on both a light and a dark background. */
  var ELEMENT_COLOR = {
    O: 'var(--el-o)', N: 'var(--el-n)', S: 'var(--el-s)', Se: 'var(--el-s)',
    P: 'var(--el-p)',
    F: 'var(--el-hal)', Cl: 'var(--el-hal)', Br: 'var(--el-hal)', I: 'var(--el-hal)',
    Na: 'var(--el-metal)', K: 'var(--el-metal)', Ca: 'var(--el-metal)',
    Mg: 'var(--el-metal)', Li: 'var(--el-metal)', Zn: 'var(--el-metal)',
    Si: 'var(--el-other)', B: 'var(--el-other)', As: 'var(--el-other)',
    Sn: 'var(--el-metal)', Hg: 'var(--el-metal)', Cu: 'var(--el-metal)'
  };

  function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y }; }
  function add(a, b) { return { x: a.x + b.x, y: a.y + b.y }; }
  function mul(a, k) { return { x: a.x * k, y: a.y * k }; }
  function len(a) { return Math.sqrt(a.x * a.x + a.y * a.y); }
  function norm(a) { var l = len(a) || 1; return { x: a.x / l, y: a.y / l }; }
  function perp(a) { return { x: -a.y, y: a.x }; }

  // ------------------------------------------------------------- coordinates

  function layout(mol) {
    var n = mol.atoms.length;
    var pos = new Array(n).fill(null);

    var systems = ringSystems(mol);
    systems.forEach(function (sys) { placeRingSystem(mol, sys, pos); });

    // grow the chains outward from whatever is already on the page
    var comps = {};
    mol.componentOf.forEach(function (c, i) { (comps[c] = comps[c] || []).push(i); });

    Object.keys(comps).forEach(function (c) {
      var atomsIn = comps[c];
      if (!atomsIn.some(function (i) { return pos[i]; })) {
        pos[atomsIn[0]] = { x: 0, y: 0 };
      }
      growChains(mol, atomsIn, pos);
    });

    relax(mol, pos);
    separateComponents(mol, comps, pos);
    return pos;
  }

  /* Rings that share atoms belong to one rigid system and must be placed together. */
  function ringSystems(mol) {
    var rings = mol.rings, used = new Array(rings.length).fill(false), out = [];
    for (var i = 0; i < rings.length; i++) {
      if (used[i]) continue;
      var group = [i]; used[i] = true;
      var grew = true;
      while (grew) {
        grew = false;
        for (var j = 0; j < rings.length; j++) {
          if (used[j]) continue;
          var shares = group.some(function (g) {
            return rings[j].atoms.some(function (a) { return rings[g].atoms.indexOf(a) >= 0; });
          });
          if (shares) { used[j] = true; group.push(j); grew = true; }
        }
      }
      out.push(group);
    }
    return out;
  }

  function placeRingSystem(mol, group, pos) {
    var rings = group.map(function (gi) { return mol.rings[gi]; });
    rings.sort(function (a, b) { return b.size - a.size; });

    var placed = [];
    polygon(rings[0], pos, { x: 0, y: 0 }, -Math.PI / 2);
    placed.push(rings[0]);

    var pending = rings.slice(1), guard = 0;
    while (pending.length && guard++ < 200) {
      var progress = false;
      for (var i = 0; i < pending.length; i++) {
        var ring = pending[i];
        var known = ring.atoms.filter(function (a) { return pos[a]; });
        if (known.length < 2) continue;
        if (placeFused(mol, ring, pos)) {
          placed.push(ring);
          pending.splice(i, 1);
          progress = true;
          break;
        }
      }
      if (!progress) break;
    }
    // anything left (unusual cage systems) gets a rough ring and leans on relax()
    pending.forEach(function (ring) {
      var anchor = ring.atoms.find(function (a) { return pos[a]; });
      var centre = anchor ? add(pos[anchor], { x: BOND, y: BOND }) : { x: 0, y: 0 };
      polygon(ring, pos, centre, 0, true);
    });
  }

  function polygon(ring, pos, centre, startAngle, onlyMissing) {
    var k = ring.size;
    var r = BOND / (2 * Math.sin(Math.PI / k));
    ring.atoms.forEach(function (ai, idx) {
      if (onlyMissing && pos[ai]) return;
      var ang = startAngle + 2 * Math.PI * idx / k;
      pos[ai] = { x: centre.x + r * Math.cos(ang), y: centre.y + r * Math.sin(ang) };
    });
  }

  /* Reflect the new ring across the bond it shares with a ring already placed. */
  function placeFused(mol, ring, pos) {
    var k = ring.size;
    var idxKnown = [];
    ring.atoms.forEach(function (a, i) { if (pos[a]) idxKnown.push(i); });
    if (idxKnown.length < 2) return false;

    // find two known atoms that are adjacent in this ring
    var pair = null;
    for (var t = 0; t < idxKnown.length; t++) {
      var i1 = idxKnown[t];
      var i2 = (i1 + 1) % k;
      if (pos[ring.atoms[i2]]) { pair = [i1, i2]; break; }
    }
    if (!pair) return false;

    var a = ring.atoms[pair[0]], b = ring.atoms[pair[1]];
    var pa = pos[a], pb = pos[b];
    var mid = mul(add(pa, pb), 0.5);
    var u = norm(sub(pb, pa));
    var nrm = perp(u);

    // push the new centre away from the atoms that are already drawn
    var others = [];
    mol.atoms.forEach(function (_, i) { if (pos[i] && ring.atoms.indexOf(i) < 0) others.push(pos[i]); });
    var side = 1;
    if (others.length) {
      var cx = 0, cy = 0;
      others.forEach(function (p) { cx += p.x; cy += p.y; });
      var away = sub(mid, { x: cx / others.length, y: cy / others.length });
      side = (away.x * nrm.x + away.y * nrm.y) >= 0 ? 1 : -1;
    }
    var apothem = len(sub(pb, pa)) / (2 * Math.tan(Math.PI / k));
    var centre = add(mid, mul(nrm, side * apothem));

    var r = len(sub(pa, centre));
    var angA = Math.atan2(pa.y - centre.y, pa.x - centre.x);
    var angB = Math.atan2(pb.y - centre.y, pb.x - centre.x);
    var step = angB - angA;
    while (step > Math.PI) step -= 2 * Math.PI;
    while (step < -Math.PI) step += 2 * Math.PI;
    var dir = step >= 0 ? 1 : -1;
    var delta = dir * 2 * Math.PI / k;

    for (var s = 1; s < k; s++) {
      var ai = ring.atoms[(pair[0] + s) % k];
      if (pos[ai]) continue;
      var ang = angA + delta * s;
      pos[ai] = { x: centre.x + r * Math.cos(ang), y: centre.y + r * Math.sin(ang) };
    }
    return true;
  }

  /* Breadth-first walk placing each new atom 120 degrees off the bond it came in on. */
  function growChains(mol, atomList, pos) {
    var queue = atomList.filter(function (i) { return pos[i]; });
    if (!queue.length) return;
    var flip = {};
    var guard = 0;

    while (queue.length && guard++ < 20000) {
      var v = queue.shift();
      var pv = pos[v];
      var placedDirs = [];
      mol.atoms[v].nbrs.forEach(function (nb) {
        if (pos[nb.atom]) placedDirs.push(norm(sub(pos[nb.atom], pv)));
      });

      var todo = mol.atoms[v].nbrs.filter(function (nb) { return !pos[nb.atom]; });
      if (!todo.length) continue;

      // reference direction: away from everything already attached
      var ref;
      if (placedDirs.length) {
        var sx = 0, sy = 0;
        placedDirs.forEach(function (d) { sx += d.x; sy += d.y; });
        ref = (Math.abs(sx) < 1e-9 && Math.abs(sy) < 1e-9)
          ? perp(placedDirs[0])
          : norm({ x: -sx, y: -sy });
      } else {
        ref = { x: 1, y: 0 };
      }

      var linear = mol.atoms[v].hasTriple;
      var spread = linear ? 0 : (todo.length === 1 ? 0 : 2 * Math.PI / 3);
      var baseAngle = Math.atan2(ref.y, ref.x);
      if (placedDirs.length === 1 && todo.length === 1 && !linear) {
        flip[v] = !flip[mol.atoms[v].nbrs[0].atom];
        baseAngle = Math.atan2(placedDirs[0].y, placedDirs[0].x) +
                    (flip[v] ? 1 : -1) * 2 * Math.PI / 3;
      }

      todo.forEach(function (nb, i) {
        var offset = todo.length === 1 ? 0 : (i - (todo.length - 1) / 2) * spread;
        var ang = baseAngle + offset;
        pos[nb.atom] = { x: pv.x + BOND * Math.cos(ang), y: pv.y + BOND * Math.sin(ang) };
        flip[nb.atom] = !flip[v];
        queue.push(nb.atom);
      });
    }
  }

  /* Short spring relaxation: bonds want to be one unit long, everything else
     wants to stay apart. Enough to clean up overlaps without scrambling rings. */
  function relax(mol, pos) {
    var n = mol.atoms.length;
    var ringAtom = new Array(n).fill(false);
    mol.rings.forEach(function (r) { r.atoms.forEach(function (a) { ringAtom[a] = true; }); });
    var bonded = {};
    mol.bonds.forEach(function (bd) { bonded[bd.a + ':' + bd.b] = bonded[bd.b + ':' + bd.a] = true; });

    /* Atoms in a plain fused system are already where they belong, so they are
       held still. Bridged cages never fit a flat polygon, so they get to move. */
    var bridged = new Array(n).fill(false);
    mol.rings.forEach(function (r, ri) {
      mol.rings.forEach(function (s, si) {
        if (si <= ri) return;
        var shared = r.atoms.filter(function (a) { return s.atoms.indexOf(a) >= 0; });
        if (shared.length > 2) {
          r.atoms.concat(s.atoms).forEach(function (a) { bridged[a] = true; });
        }
      });
    });

    for (var iter = 0; iter < 160; iter++) {
      var fx = new Array(n).fill(0), fy = new Array(n).fill(0);

      mol.bonds.forEach(function (bd) {
        var d = sub(pos[bd.b], pos[bd.a]);
        var l = len(d) || 0.001;
        var f = (l - BOND) * 0.25;
        var u = mul(d, 1 / l);
        fx[bd.a] += u.x * f; fy[bd.a] += u.y * f;
        fx[bd.b] -= u.x * f; fy[bd.b] -= u.y * f;
      });

      for (var i = 0; i < n; i++) {
        for (var j = i + 1; j < n; j++) {
          var d2 = sub(pos[j], pos[i]);
          var l2 = len(d2);
          if (l2 > 1.3 || l2 < 1e-9) continue;
          if (bonded[i + ':' + j]) continue;
          var push = (1.3 - l2) * 0.26;
          var u2 = mul(d2, 1 / l2);
          fx[i] -= u2.x * push; fy[i] -= u2.y * push;
          fx[j] += u2.x * push; fy[j] += u2.y * push;
        }
      }

      for (i = 0; i < n; i++) {
        var damp = (ringAtom[i] && !bridged[i]) ? 0.2 : 1;
        pos[i].x += fx[i] * damp;
        pos[i].y += fy[i] * damp;
      }
    }
  }

  /* Salts and other multi-fragment entries get laid side by side. */
  function separateComponents(mol, comps, pos) {
    var keys = Object.keys(comps);
    if (keys.length < 2) return;
    var cursor = 0;
    keys.forEach(function (c) {
      var list = comps[c];
      var minX = Infinity, maxX = -Infinity, cy = 0;
      list.forEach(function (i) {
        minX = Math.min(minX, pos[i].x); maxX = Math.max(maxX, pos[i].x); cy += pos[i].y;
      });
      cy /= list.length;
      var shift = cursor - minX;
      list.forEach(function (i) { pos[i].x += shift; pos[i].y -= cy; });
      cursor += (maxX - minX) + 1.8;
    });
  }

  // ----------------------------------------------------------------- drawing

  function labelFor(mol, atom) {
    if (atom.el === 'C' && atom.charge === 0 && atom.nbrs.length > 0) return null;
    var text = atom.el === '*' ? '*' : atom.el;
    return { text: text, nH: atom.nH, charge: atom.charge };
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function draw(mol, opts) {
    opts = opts || {};
    var width = opts.width || 420, height = opts.height || 300;
    var pos = opts.positions || layout(mol);
    var n = mol.atoms.length;

    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (var i = 0; i < n; i++) {
      minX = Math.min(minX, pos[i].x); maxX = Math.max(maxX, pos[i].x);
      minY = Math.min(minY, pos[i].y); maxY = Math.max(maxY, pos[i].y);
    }
    var spanX = Math.max(0.9, maxX - minX), spanY = Math.max(0.9, maxY - minY);
    var pad = 26;
    var scale = Math.min((width - 2 * pad) / spanX, (height - 2 * pad) / spanY);
    scale = Math.min(scale, opts.maxScale || 46);
    var offX = (width - spanX * scale) / 2 - minX * scale;
    var offY = (height - spanY * scale) / 2 - minY * scale;

    function X(i) { return pos[i].x * scale + offX; }
    function Y(i) { return pos[i].y * scale + offY; }

    var labels = mol.atoms.map(function (a) { return labelFor(mol, a); });
    var parts = [];
    var stroke = opts.stroke || 'var(--ink)';
    var lw = Math.max(1.25, scale * 0.038);
    var gap = scale * 0.11;

    // bonds
    mol.bonds.forEach(function (bd) {
      var ax = X(bd.a), ay = Y(bd.a), bx = X(bd.b), by = Y(bd.b);
      var u = norm({ x: bx - ax, y: by - ay });
      var trimA = labels[bd.a] ? scale * 0.30 : 0;
      var trimB = labels[bd.b] ? scale * 0.30 : 0;
      var x1 = ax + u.x * trimA, y1 = ay + u.y * trimA;
      var x2 = bx - u.x * trimB, y2 = by - u.y * trimB;
      var p = perp(u);
      var aromatic = bd.arom || bd.aromRing;
      var order = aromatic ? 1 : bd.order;

      function line(dx, dy, shrink, dash) {
        var sx = x1 + (x2 - x1) * shrink, sy = y1 + (y2 - y1) * shrink;
        var ex = x2 - (x2 - x1) * shrink, ey = y2 - (y2 - y1) * shrink;
        parts.push('<line x1="' + (sx + dx).toFixed(1) + '" y1="' + (sy + dy).toFixed(1) +
          '" x2="' + (ex + dx).toFixed(1) + '" y2="' + (ey + dy).toFixed(1) +
          '" stroke="' + stroke + '" stroke-width="' + lw.toFixed(2) +
          '" stroke-linecap="round"' + (dash ? ' stroke-dasharray="' + dash + '"' : '') + ' />');
      }

      if (order >= 2 && !aromatic) {
        var ringOf = mol.rings.find(function (r) { return r.bonds.indexOf(bd.index) >= 0; });
        if (order === 2 && ringOf) {
          var cx = 0, cy = 0;
          ringOf.atoms.forEach(function (ai) { cx += X(ai); cy += Y(ai); });
          cx /= ringOf.size; cy /= ringOf.size;
          var mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
          var sign = ((cx - mx) * p.x + (cy - my) * p.y) >= 0 ? 1 : -1;
          line(0, 0, 0);
          line(p.x * gap * 1.5 * sign, p.y * gap * 1.5 * sign, 0.18);
        } else if (order === 2) {
          line(p.x * gap, p.y * gap, 0);
          line(-p.x * gap, -p.y * gap, 0);
        } else {
          line(0, 0, 0);
          line(p.x * gap * 1.6, p.y * gap * 1.6, 0.1);
          line(-p.x * gap * 1.6, -p.y * gap * 1.6, 0.1);
        }
      } else {
        line(0, 0, 0);
      }
    });

    // a circle inside each aromatic ring, the way textbooks draw benzene
    mol.rings.forEach(function (ring) {
      if (!ring.arom) return;
      var cx = 0, cy = 0;
      ring.atoms.forEach(function (ai) { cx += X(ai); cy += Y(ai); });
      cx /= ring.size; cy /= ring.size;
      var rr = 0;
      ring.atoms.forEach(function (ai) {
        rr += Math.sqrt(Math.pow(X(ai) - cx, 2) + Math.pow(Y(ai) - cy, 2));
      });
      rr = (rr / ring.size) * 0.56;
      parts.push('<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="' + rr.toFixed(1) +
        '" fill="none" stroke="' + stroke + '" stroke-width="' + (lw * 0.85).toFixed(2) +
        '" opacity="0.5" />');
    });

    // atom labels
    var fs = Math.max(10, scale * 0.42);
    mol.atoms.forEach(function (a, i) {
      var lab = labels[i];
      if (!lab) return;
      var colour = ELEMENT_COLOR[a.el] || stroke;
      var x = X(i), y = Y(i);

      // put the hydrogens on whichever side is emptier
      var sx = 0;
      a.nbrs.forEach(function (nb) { sx += X(nb.atom) - x; });
      var hRight = sx <= 0;

      var main = esc(lab.text);
      var hText = lab.nH > 0 ? 'H' + (lab.nH > 1 ? lab.nH : '') : '';
      var qText = lab.charge ? (Math.abs(lab.charge) > 1 ? Math.abs(lab.charge) : '') +
        (lab.charge > 0 ? '+' : '–') : '';

      parts.push('<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' +
        (fs * 0.62).toFixed(1) + '" fill="var(--panel)" />');

      var body = '';
      if (hText && !hRight) body += '<tspan>' + hText + '</tspan>';
      body += '<tspan>' + main + '</tspan>';
      if (hText && hRight) body += '<tspan>' + hText + '</tspan>';
      if (qText) body += '<tspan dy="' + (-fs * 0.42).toFixed(1) + '" font-size="' +
        (fs * 0.68).toFixed(1) + '">' + qText + '</tspan>';

      parts.push('<text x="' + x.toFixed(1) + '" y="' + y.toFixed(1) +
        '" font-size="' + fs.toFixed(1) + '" fill="' + colour +
        '" text-anchor="middle" dominant-baseline="central"' +
        ' font-family="var(--mono)" font-weight="600">' + body + '</text>');
    });

    return '<svg viewBox="0 0 ' + width + ' ' + height + '" width="100%" height="' + height +
      '" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Structure of ' +
      esc(mol.smiles) + '">' + parts.join('') + '</svg>';
  }

  var api = { layout: layout, draw: draw, ELEMENT_COLOR: ELEMENT_COLOR };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.Depict = api;
})(typeof window !== 'undefined' ? window : globalThis);
