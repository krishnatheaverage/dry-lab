/* dock.js - fitting one molecule against another.

   Docking asks a question with a very large answer space: given two molecules,
   where does the smaller one sit on the larger one, and how tightly? A drug
   company asks it a few million times a week. The arithmetic is the same
   arithmetic as the force field, restricted to pairs of atoms that belong to
   different molecules, because the two are being moved as rigid bodies and
   nothing inside either one changes.

   The score is van der Waals plus Coulomb between the two molecules. That leaves
   out the thing that matters most in water, which is what the water molecules do
   when the two surfaces meet, so the numbers here are gas-phase interaction
   energies and not binding free energies. The lesson says so and then checks the
   geometries, which this does get right: the water dimer comes out with the
   hydrogen pointing at the oxygen, and the benzene dimer comes out stacked and
   offset rather than face to face. */
(function (global) {
  'use strict';

  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function norm(a) { return Math.sqrt(dot(a, a)); }

  var COULOMB = 332.0637;

  function centroid(pos) {
    var c = [0, 0, 0];
    pos.forEach(function (p) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; });
    return scale(c, 1 / pos.length);
  }

  /* A rotation from three angles, applied about the x, then y, then z axis. Three
     numbers are enough to reach any orientation, which is what lets a pose be
     described by six numbers in all: three to say where and three to say which
     way up. */
  function rotation(ax, ay, az) {
    var ca = Math.cos(ax), sa = Math.sin(ax);
    var cb = Math.cos(ay), sb = Math.sin(ay);
    var cc = Math.cos(az), sc = Math.sin(az);
    return [
      [cc * cb, cc * sb * sa - sc * ca, cc * sb * ca + sc * sa],
      [sc * cb, sc * sb * sa + cc * ca, sc * sb * ca - cc * sa],
      [-sb,     cb * sa,                cb * ca]
    ];
  }

  function applyPose(base, origin, pose) {
    var R = rotation(pose[3], pose[4], pose[5]);
    return base.map(function (p) {
      var q = sub(p, origin);
      return [
        R[0][0] * q[0] + R[0][1] * q[1] + R[0][2] * q[2] + origin[0] + pose[0],
        R[1][0] * q[0] + R[1][1] * q[1] + R[1][2] * q[2] + origin[1] + pose[1],
        R[2][0] * q[0] + R[2][1] * q[1] + R[2][2] * q[2] + origin[2] + pose[2]
      ];
    });
  }

  /* The pair parameters between the two molecules, worked out once. Everything
     inside each molecule is left out: those atoms never move relative to each
     other, so their energy is a constant that would only obscure the answer. */
  function prepare(host, guest, chargeScale) {
    var cs = chargeScale === undefined ? 1 : chargeScale;
    var pairs = [];
    host.atoms.forEach(function (ha, i) {
      guest.atoms.forEach(function (ga, j) {
        pairs.push({
          i: i, j: j,
          x: Math.sqrt(ha.par.x * ga.par.x),
          D: Math.sqrt(ha.par.D * ga.par.D),
          qq: COULOMB * cs * cs * (ha.q || 0) * (ga.q || 0)
        });
      });
    });
    return pairs;
  }

  /* The interaction energy of one pose, split so the lesson can show which part
     is doing the work: shape, or charge.

     Every pair is counted, with no distance cutoff. Cutting the van der Waals
     term off far away is harmless, because it dies as the sixth power of the
     distance, but doing the same to the Coulomb term is not. Each molecule here
     carries no net charge, so its contributions are supposed to cancel at long
     range; a cutoff that passes through the middle of a molecule keeps some of
     those charges and discards others, and what is left behind does not cancel.
     With a 15 angstrom cutoff the search put two water molecules 15 angstroms
     apart and scored it at -3.85 kcal/mol, which is an artefact of the cutoff and
     nothing else. These molecules are small enough that summing every pair costs
     nothing. */
  function score(pairs, hostPos, guestPos) {
    var vdw = 0, coulomb = 0, clash = 0;
    for (var k = 0; k < pairs.length; k++) {
      var p = pairs[k];
      var a = hostPos[p.i], b = guestPos[p.j];
      var dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
      var r = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (r < 1e-6) return { vdw: 1e9, coulomb: 0, total: 1e9, clash: 1 };
      var q6 = Math.pow(p.x / r, 6);
      vdw += p.D * (q6 * q6 - 2 * q6);
      if (p.qq) coulomb += p.qq / r;
      if (r < 0.75 * p.x) clash++;
    }
    return { vdw: vdw, coulomb: coulomb, total: vdw + coulomb, clash: clash };
  }

  function mulberry(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* Nelder and Mead's simplex (Comput. J. 7, 308, 1965): keep seven poses, throw
     away the worst one, and try its reflection through the other six. It needs no
     derivatives, which matters here because a pose is a mixture of distances and
     angles and there is no natural way to compare a gradient in one with a
     gradient in the other. */
  function polish(fn, start, stepT, stepR, iters) {
    var n = 6;
    var pts = [start.slice()];
    for (var i = 0; i < n; i++) {
      var p = start.slice();
      p[i] += (i < 3 ? stepT : stepR);
      pts.push(p);
    }
    var vals = pts.map(fn);
    for (var it = 0; it < (iters || 300); it++) {
      var ord = pts.map(function (_, k) { return k; })
                   .sort(function (a, b) { return vals[a] - vals[b]; });
      var best = ord[0], worst = ord[n], second = ord[n - 1];
      var mid = new Array(n).fill(0);
      for (i = 0; i < n; i++) {
        for (var k2 = 0; k2 < n; k2++) mid[k2] += pts[ord[i]][k2] / n;
      }
      var refl = mid.map(function (m, c) { return m + (m - pts[worst][c]); });
      var fr = fn(refl);
      if (fr < vals[second]) {
        if (fr < vals[best]) {
          var ext = mid.map(function (m, c) { return m + 2 * (m - pts[worst][c]); });
          var fe = fn(ext);
          if (fe < fr) { pts[worst] = ext; vals[worst] = fe; continue; }
        }
        pts[worst] = refl; vals[worst] = fr; continue;
      }
      var con = mid.map(function (m, c) { return m + 0.5 * (pts[worst][c] - m); });
      var fc = fn(con);
      if (fc < vals[worst]) { pts[worst] = con; vals[worst] = fc; continue; }
      // nothing worked: shrink everything towards the best point
      for (i = 0; i <= n; i++) {
        if (ord[i] === best) continue;
        pts[ord[i]] = pts[ord[i]].map(function (v, c) { return pts[best][c] + 0.5 * (v - pts[best][c]); });
        vals[ord[i]] = fn(pts[ord[i]]);
      }
    }
    var bi = 0;
    for (i = 1; i <= n; i++) if (vals[i] < vals[bi]) bi = i;
    return { pose: pts[bi], value: vals[bi] };
  }

  /* Search for the best pose. Random starting poses on a sphere around the host,
     each one polished downhill, and the best kept. This is how docking programs
     work: the scoring function is cheap and the search is the hard part, so you
     throw many starts at it rather than trusting one.

     Returns every pose found, sorted, so the lesson can show how often the search
     lands on the right answer and how often it does not. */
  function search(host, guest, opts) {
    opts = opts || {};
    var tries = opts.tries || 60;
    var rng = opts.rng || mulberry(opts.seed || 90210);
    var pairs = prepare(host, guest, opts.chargeScale);
    var hostPos = opts.hostPos || host.pos;
    var guestBase = guest.pos.map(function (p) { return p.slice(); });
    var gc = centroid(guestBase);
    var hc = centroid(hostPos);

    /* How far out to start: the host's radius plus the guest's, plus a little, so
       a starting pose is always outside and has to come in. */
    function radius(pos, c) {
      var r = 0;
      pos.forEach(function (p) { r = Math.max(r, norm(sub(p, c))); });
      return r;
    }
    var reach = radius(hostPos, hc) + radius(guestBase, gc) + 2.5;

    function at(pose) {
      return score(pairs, hostPos, applyPose(guestBase, gc, pose)).total;
    }

    var found = [];
    for (var t = 0; t < tries; t++) {
      // a random direction, uniform over the sphere, at a random distance in
      var u = 2 * rng() - 1, phi = 2 * Math.PI * rng();
      var s = Math.sqrt(1 - u * u);
      var d = 0.45 * reach + 0.55 * reach * rng();
      var start = [
        hc[0] + d * s * Math.cos(phi) - gc[0],
        hc[1] + d * s * Math.sin(phi) - gc[1],
        hc[2] + d * u - gc[2],
        2 * Math.PI * rng(), Math.acos(2 * rng() - 1), 2 * Math.PI * rng()
      ];
      var r1 = polish(at, start, 1.2, 0.5, opts.iters || 260);
      var r2 = polish(at, r1.pose, 0.25, 0.12, opts.iters || 260);
      var pos = applyPose(guestBase, gc, r2.pose);
      var sc = score(pairs, hostPos, pos);
      found.push({ pose: r2.pose, pos: pos, score: sc.total, vdw: sc.vdw, coulomb: sc.coulomb, clash: sc.clash });
    }
    found.sort(function (a, b) { return a.score - b.score; });

    /* Two poses count as the same answer if every guest atom is within a
       threshold of where the other pose puts it. This is the root-mean-square
       deviation that every docking paper reports. */
    var top = found[0];
    var distinct = [];
    found.forEach(function (f) {
      var same = distinct.some(function (d) { return rmsd(d.pos, f.pos) < (opts.sameAs || 1.0); });
      if (!same) distinct.push(f);
    });
    /* Benzene has twelve ways of sitting in the same place, so counting poses by
       how far their atoms moved says the search disagreed with itself when it did
       not. Counting how many starts reached the same energy is the honest
       measure of whether the search converged. */
    return {
      best: top, all: found, distinct: distinct,
      agree: found.filter(function (f) { return rmsd(f.pos, top.pos) < (opts.sameAs || 1.0); }).length,
      sameScore: found.filter(function (f) { return f.score < top.score + 0.1; }).length,
      tries: tries, pairs: pairs.length
    };
  }

  function rmsd(a, b) {
    var s = 0;
    for (var i = 0; i < a.length; i++) {
      var dx = a[i][0] - b[i][0], dy = a[i][1] - b[i][1], dz = a[i][2] - b[i][2];
      s += dx * dx + dy * dy + dz * dz;
    }
    return Math.sqrt(s / a.length);
  }

  /* The shortest distance between any atom of one molecule and any of the other,
     and which two atoms they are. For a hydrogen bond this is the hydrogen and
     the atom it is pointing at, which is the measurement that says whether the
     pose is chemically sensible. */
  function closest(hostPos, guestPos, host, guest) {
    var best = { r: Infinity };
    hostPos.forEach(function (a, i) {
      guestPos.forEach(function (b, j) {
        var r = norm(sub(a, b));
        if (r < best.r) best = { r: r, i: i, j: j, a: host.atoms[i].el, b: guest.atoms[j].el };
      });
    });
    return best;
  }

  var api = { search: search, score: score, prepare: prepare, applyPose: applyPose,
              rotation: rotation, centroid: centroid, rmsd: rmsd, closest: closest,
              polish: polish, mulberry: mulberry };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.Dock = api;
})(typeof window !== 'undefined' ? window : globalThis);
