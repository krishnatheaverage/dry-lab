/* quantum.js - where the electrons go.

   Huckel molecular orbital theory (Huckel, Z. Physik 70, 204, 1931), which is the
   simplest calculation that still gets real chemistry right. It looks only at the
   pi system: the p orbitals sticking out of each face of a flat molecule, the ones
   that make benzene unusually stable and that absorb the light which gives dyes
   their colour.

   The whole method is one matrix. Put the energy of an electron sitting on atom r
   on the diagonal, put the energy gained by an electron spreading between
   neighbours r and s off the diagonal, and find the eigenvalues. Those are the
   orbital energies, and the eigenvectors say how much of each orbital sits on
   each atom.

   Energies come out as E = alpha + x beta, where alpha is the energy of an
   electron on an isolated carbon p orbital and beta is the energy of sharing one
   between two neighbours. Both are negative. Nothing here fixes their size: the
   theory gives the numbers x, and beta has to be fitted to measurements, which the
   lesson does against absorption spectra. */
(function (global) {
  'use strict';

  /* Heteroatom parameters on Streitwieser's scale ("Molecular Orbital Theory for
     Organic Chemists", 1961). An atom that holds its electrons more tightly than
     carbon gets a positive h, which lowers its diagonal by h times beta. The two
     entries for nitrogen and oxygen are the whole trick: a pyridine nitrogen puts
     one electron into the pi system and keeps its lone pair in the plane, while a
     pyrrole nitrogen donates both, and they behave quite differently. */
  var HETERO = {
    'C':  { h: 0.0, e: 1 },
    'N1': { h: 0.5, e: 1 },        // one pi electron, as in pyridine
    'N2': { h: 1.5, e: 2 },        // both electrons donated, as in pyrrole or an amine
    'O1': { h: 1.0, e: 1 },        // a carbonyl oxygen
    'O2': { h: 2.0, e: 2 },        // an ether, an alcohol, furan
    'S2': { h: 1.0, e: 2 },
    'F':  { h: 3.0, e: 2 },
    'Cl': { h: 2.0, e: 2 },
    'Br': { h: 1.5, e: 2 },
    'I':  { h: 1.0, e: 2 },
    'B':  { h: -1.0, e: 0 }
  };

  /* The off-diagonal scale for a bond between two different elements. A carbon
     pair is the unit by definition. */
  function kFor(a, b) {
    var pair = [a.kind[0], b.kind[0]].sort().join('');
    if (pair === 'CC') return 1.0;
    if (pair === 'CN') return a.kind === 'N2' || b.kind === 'N2' ? 0.8 : 1.0;
    if (pair === 'CO') return a.kind === 'O2' || b.kind === 'O2' ? 0.8 : 1.0;
    if (pair === 'CS') return 0.7;
    if (pair === 'CF') return 0.7;
    if (pair === 'CC' ) return 1.0;
    if (pair.indexOf('l') >= 0) return 0.4;       // chlorine
    if (pair.indexOf('B') >= 0 && pair.indexOf('r') >= 0) return 0.3;
    return 0.8;
  }

  /* Which atoms are in the pi system, and what each one brings to it. An atom
     qualifies if it has a p orbital pointing out of the molecular plane: that
     means a double or aromatic bond, or a lone pair on an atom next to one. */
  function piSystem(mol) {
    var n = mol.atoms.length;
    var inPi = new Array(n).fill(null);

    mol.atoms.forEach(function (a, i) {
      var maxOrder = 1, arom = !!a.arom;
      a.nbrs.forEach(function (nb) {
        var bd = mol.bonds[nb.bond];
        if (bd.arom || bd.aromRing) arom = true;
        maxOrder = Math.max(maxOrder, bd.order);
      });
      var unsaturated = arom || maxOrder >= 2;
      var kind = null;
      if (a.el === 'C') kind = unsaturated ? 'C' : null;
      else if (a.el === 'N') kind = arom ? (a.sigma + a.nH >= 3 ? 'N2' : 'N1')
                                 : maxOrder >= 2 ? 'N1' : null;
      else if (a.el === 'O') kind = maxOrder >= 2 ? 'O1' : (arom ? 'O2' : null);
      else if (a.el === 'S') kind = arom ? 'S2' : maxOrder >= 2 ? 'O1' : null;
      if (kind) inPi[i] = kind;
    });

    /* A lone pair next to a double bond joins in. This is why aniline's nitrogen
       and phenol's oxygen belong to the ring's pi system even though neither has
       a double bond of its own, and it is the reason both are so much more
       reactive than benzene. */
    mol.atoms.forEach(function (a, i) {
      if (inPi[i]) return;
      if (a.el !== 'N' && a.el !== 'O' && a.el !== 'S' || a.charge > 0) return;
      var next = a.nbrs.some(function (nb) { return inPi[nb.atom]; });
      if (next) inPi[i] = a.el === 'N' ? 'N2' : a.el === 'O' ? 'O2' : 'S2';
    });

    var idx = [], map = new Array(n).fill(-1);
    for (var i = 0; i < n; i++) {
      if (inPi[i]) { map[i] = idx.length; idx.push({ atom: i, kind: inPi[i], el: mol.atoms[i].el }); }
    }
    var bonds = [];
    mol.bonds.forEach(function (bd) {
      if (map[bd.a] < 0 || map[bd.b] < 0) return;
      bonds.push({ a: map[bd.a], b: map[bd.b], order: bd.order, arom: !!(bd.arom || bd.aromRing) });
    });
    return { atoms: idx, bonds: bonds, map: map };
  }

  /* Eigenvalues and eigenvectors of a real symmetric matrix, by Jacobi rotations
     (Jacobi, 1846). Each rotation zeroes the largest off-diagonal element and
     makes the others a little smaller; repeat until what is left is diagonal. It
     is slower than the algorithms a library would use and it is twenty lines, so
     the whole calculation stays readable end to end. */
  function jacobi(Ain, maxSweeps) {
    var n = Ain.length;
    var A = Ain.map(function (row) { return row.slice(); });
    var V = [];
    for (var i = 0; i < n; i++) {
      V.push(new Array(n).fill(0));
      V[i][i] = 1;
    }
    for (var sweep = 0; sweep < (maxSweeps || 100); sweep++) {
      var off = 0;
      for (i = 0; i < n; i++) for (var j = i + 1; j < n; j++) off += A[i][j] * A[i][j];
      if (off < 1e-22) break;
      for (var p = 0; p < n - 1; p++) {
        for (var q = p + 1; q < n; q++) {
          if (Math.abs(A[p][q]) < 1e-18) continue;
          var theta = 0.5 * Math.atan2(2 * A[p][q], A[q][q] - A[p][p]);
          var c = Math.cos(theta), s = Math.sin(theta);
          for (var k = 0; k < n; k++) {
            var akp = A[k][p], akq = A[k][q];
            A[k][p] = c * akp - s * akq;
            A[k][q] = s * akp + c * akq;
          }
          for (k = 0; k < n; k++) {
            var apk = A[p][k], aqk = A[q][k];
            A[p][k] = c * apk - s * aqk;
            A[q][k] = s * apk + c * aqk;
          }
          for (k = 0; k < n; k++) {
            var vkp = V[k][p], vkq = V[k][q];
            V[k][p] = c * vkp - s * vkq;
            V[k][q] = s * vkp + c * vkq;
          }
        }
      }
    }
    var out = [];
    for (i = 0; i < n; i++) {
      out.push({ value: A[i][i], vector: V.map(function (row) { return row[i]; }) });
    }
    /* Highest x first, because beta is negative and x = 2 is therefore the lowest
       orbital in energy. Sorting by energy rather than by x would read backwards
       against every textbook picture. */
    out.sort(function (a, b) { return b.value - a.value; });
    return out;
  }

  /* The calculation. Returns the orbital levels as x in E = alpha + x beta, the
     coefficients, how the electrons fill up, the gap, and the quantities that
     tell you about bonding: pi electron density on each atom and bond order on
     each bond. */
  function huckel(mol) {
    var pi = piSystem(mol);
    var n = pi.atoms.length;
    if (n < 2) return { ok: false, reason: n ? 'only one atom has a p orbital in the plane' : 'no pi system: every atom is saturated', atoms: pi.atoms, bonds: pi.bonds };

    var H = [];
    for (var i = 0; i < n; i++) H.push(new Array(n).fill(0));
    for (i = 0; i < n; i++) H[i][i] = HETERO[pi.atoms[i].kind].h;
    pi.bonds.forEach(function (bd) {
      var k = kFor(pi.atoms[bd.a], pi.atoms[bd.b]);
      H[bd.a][bd.b] = k; H[bd.b][bd.a] = k;
    });

    /* The matrix holds h on the diagonal and k off it, in units of beta, so a
       diagonalisation gives x directly. Because beta is negative, the eigenvector
       with the largest x is the orbital lowest in energy. */
    var levels = jacobi(H);

    var electrons = 0;
    pi.atoms.forEach(function (a) { electrons += HETERO[a.kind].e; });
    mol.atoms.forEach(function (a, ai) { if (pi.map[ai] >= 0) electrons -= (a.charge || 0); });
    electrons = Math.max(0, Math.min(electrons, 2 * n));

    var occ = [], left = electrons;
    for (i = 0; i < n; i++) { var take = Math.min(2, left); occ.push(take); left -= take; }

    var energy = 0;
    for (i = 0; i < n; i++) energy += occ[i] * levels[i].value;   // in units of beta, plus electrons * alpha

    var filled = occ.filter(function (o) { return o > 0; }).length;
    var homo = filled ? filled - 1 : -1;
    var lumo = filled < n ? filled : -1;
    /* The gap is a difference of x values. Since beta is negative, subtracting the
       other way round would make it negative. */
    var gap = (homo >= 0 && lumo >= 0) ? levels[homo].value - levels[lumo].value : null;

    var density = new Array(n).fill(0);
    for (i = 0; i < n; i++) {
      if (!occ[i]) continue;
      for (var r = 0; r < n; r++) density[r] += occ[i] * levels[i].vector[r] * levels[i].vector[r];
    }
    var order = pi.bonds.map(function (bd) {
      var p = 0;
      for (var m = 0; m < n; m++) {
        if (!occ[m]) continue;
        p += occ[m] * levels[m].vector[bd.a] * levels[m].vector[bd.b];
      }
      return { a: bd.a, b: bd.b, order: p };
    });

    /* How much the molecule gains by letting its electrons spread out, against
       the same electrons locked into separate double bonds. One isolated double
       bond holds two electrons at alpha + beta, so the comparison is 2 beta for
       each pair. For benzene this comes out at 2 beta, which is the number the
       word aromatic is standing in for. */
    var pairs = Math.floor(electrons / 2);
    var localised = 2 * pairs;
    return {
      ok: true, n: n, atoms: pi.atoms, bonds: pi.bonds, map: pi.map, H: H,
      levels: levels, occupancy: occ, electrons: electrons,
      energy: energy, homo: homo, lumo: lumo, gap: gap,
      density: density, bondOrder: order,
      delocalisation: energy - localised
    };
  }

  /* Fit beta against measured absorption. The lowest electronic transition lifts
     an electron from the HOMO to the LUMO, so the photon it absorbs should carry
     the gap times beta, and plotting the measured photon energy against the
     computed gap is the only way a theory with no numbers in it ever acquires
     any.

     Two fits come back, and the difference between them is the point. Through
     the origin, beta is whatever makes the line pass through zero, and it comes
     out different for every molecule. With an intercept, the slope is a far
     better straight line, and the intercept is the energy Huckel theory never
     had: an electron does not move in the field of the nuclei alone, it also
     pushes against the other electrons, and that term is simply absent from the
     matrix. */
  function fitBeta(points) {
    var use = points.filter(function (p) { return p.gap && p.lambda; });
    var n = use.length;
    if (n < 2) return null;
    var xs = use.map(function (p) { return p.gap; });
    var ys = use.map(function (p) { return 1239.84 / p.lambda; });   // nm to eV
    var mx = 0, my = 0, i;
    for (i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; }
    mx /= n; my /= n;
    var sxy = 0, sxx = 0, syy = 0, oxy = 0, oxx = 0;
    for (i = 0; i < n; i++) {
      sxy += (xs[i] - mx) * (ys[i] - my);
      sxx += (xs[i] - mx) * (xs[i] - mx);
      syy += (ys[i] - my) * (ys[i] - my);
      oxy += xs[i] * ys[i];
      oxx += xs[i] * xs[i];
    }
    var slope = sxx > 0 ? sxy / sxx : 0;
    var r = (sxx > 0 && syy > 0) ? sxy / Math.sqrt(sxx * syy) : 0;
    return {
      beta: -slope, intercept: my - slope * mx, r2: r * r, n: n,
      betaThroughZero: oxx > 0 ? -oxy / oxx : null,
      perMolecule: use.map(function (p) { return { name: p.name, beta: -(1239.84 / p.lambda) / p.gap }; })
    };
  }

  var api = { huckel: huckel, piSystem: piSystem, jacobi: jacobi, fitBeta: fitBeta, HETERO: HETERO };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.Quantum = api;
})(typeof window !== 'undefined' ? window : globalThis);
