/* mech.js - molecules in three dimensions, and the force field that puts them there.

   Everything in this file is written out rather than imported, for the same reason
   the rest of the lab is: a student should be able to read the thing that produced
   the number. The force field is a cut-down UFF (Rappe et al., J. Am. Chem. Soc.
   114, 10024, 1992). Energies are in kcal/mol and distances in angstroms.

   Five terms, and each one answers a question a student can ask out loud:
     bonds      how far apart do two bonded atoms want to be
     angles     how wide does an atom open its arms
     torsions   how do the two ends of a bond line up as you spin one
     inversion  does a flat atom stay flat
     van der Waals  what stops two atoms that are not bonded from overlapping

   Gradients are analytical, not finite differences, because the molecular dynamics
   lesson needs forces on every step and a numerical gradient would be a hundred
   times slower. gradCheck() at the bottom compares the two, and the lesson runs it
   so the claim is tested in front of the student rather than asserted here. */
(function (global) {
  'use strict';

  // ------------------------------------------------------------- vector help

  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }
  function norm(a) { return Math.sqrt(dot(a, a)); }
  function dist(p, i, j) {
    var dx = p[i][0] - p[j][0], dy = p[i][1] - p[j][1], dz = p[i][2] - p[j][2];
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  // --------------------------------------------------------------- the table

  /* The UFF atom-type table (Rappe et al. 1992, Table 1). An atom's type is its
     element plus how many things it is holding, because a carbon with four
     neighbours and a carbon with three want different bond lengths and different
     angles. The columns are the bond radius r in angstroms, the preferred angle
     t in degrees, the van der Waals distance x where the pair is happiest (this
     is r_min, not the sigma where the energy crosses zero), the well depth D in
     kcal/mol, and the effective charge Z, which sets how stiff the springs are. */
  var UFF = {
    H:   { r: 0.354, t: 180.000, x: 2.886, D: 0.044, Z: 0.712 },
    B_3: { r: 0.838, t: 109.471, x: 4.083, D: 0.180, Z: 1.755 },
    B_2: { r: 0.828, t: 120.000, x: 4.083, D: 0.180, Z: 1.755 },
    C_3: { r: 0.757, t: 109.471, x: 3.851, D: 0.105, Z: 1.912 },
    C_R: { r: 0.729, t: 120.000, x: 3.851, D: 0.105, Z: 1.912 },
    C_2: { r: 0.732, t: 120.000, x: 3.851, D: 0.105, Z: 1.912 },
    C_1: { r: 0.706, t: 180.000, x: 3.851, D: 0.105, Z: 1.912 },
    N_3: { r: 0.700, t: 106.700, x: 3.660, D: 0.069, Z: 2.544 },
    N_R: { r: 0.699, t: 120.000, x: 3.660, D: 0.069, Z: 2.544 },
    N_2: { r: 0.685, t: 111.200, x: 3.660, D: 0.069, Z: 2.544 },
    N_1: { r: 0.656, t: 180.000, x: 3.660, D: 0.069, Z: 2.544 },
    O_3: { r: 0.658, t: 104.510, x: 3.500, D: 0.060, Z: 2.300 },
    O_R: { r: 0.680, t: 110.000, x: 3.500, D: 0.060, Z: 2.300 },
    O_2: { r: 0.634, t: 120.000, x: 3.500, D: 0.060, Z: 2.300 },
    O_1: { r: 0.639, t: 180.000, x: 3.500, D: 0.060, Z: 2.300 },
    F:   { r: 0.668, t: 180.000, x: 3.364, D: 0.050, Z: 1.735 },
    Si3: { r: 1.117, t: 109.471, x: 4.295, D: 0.402, Z: 2.323 },
    P_3: { r: 1.101, t:  93.800, x: 4.147, D: 0.305, Z: 2.863 },
    S_3: { r: 1.064, t:  92.100, x: 4.035, D: 0.274, Z: 2.703 },
    S_R: { r: 1.077, t:  92.200, x: 4.035, D: 0.274, Z: 2.703 },
    S_2: { r: 0.854, t: 120.000, x: 4.035, D: 0.274, Z: 2.703 },
    Cl:  { r: 1.044, t: 180.000, x: 3.947, D: 0.227, Z: 2.348 },
    Se3: { r: 1.190, t:  90.600, x: 4.205, D: 0.291, Z: 2.510 },
    Br:  { r: 1.192, t: 180.000, x: 4.189, D: 0.251, Z: 2.519 },
    I:   { r: 1.382, t: 180.000, x: 4.500, D: 0.339, Z: 2.670 },
    Na:  { r: 1.539, t: 180.000, x: 2.983, D: 0.030, Z: 1.081 },
    K_:  { r: 1.953, t: 180.000, x: 3.812, D: 0.035, Z: 1.165 }
  };

  /* Electronegativity on the scale Rappe and Goddard used for charge
     equilibration (J. Phys. Chem. 95, 3358, 1991). A bond between two atoms
     that pull on electrons unequally comes out shorter than the sum of their
     radii, and this is the number that correction is built from. */
  var CHI = {
    H: 4.528, B: 4.500, C: 5.343, N: 6.899, O: 8.741, F: 10.874, Si: 4.168,
    P: 5.463, S: 6.928, Cl: 8.564, Se: 6.428, Br: 7.790, I: 6.822,
    Na: 2.843, K: 2.421
  };

  /* Rotation barriers. V is the sp3 barrier for a single bond through this
     element (Rappe Table 4), U the sp2 constant used when both ends of the bond
     are flat. Oxygen's 0.018 is why a hydroxyl spins almost freely. */
  var TORS = {
    C:  { V: 2.119, U: 2.00 }, N:  { V: 0.450, U: 2.00 },
    O:  { V: 0.018, U: 2.00 }, Si: { V: 1.225, U: 1.25 },
    P:  { V: 2.400, U: 2.22 }, S:  { V: 0.484, U: 2.22 },
    Se: { V: 0.290, U: 0.70 }
  };

  var MASS = {
    H: 1.008, B: 10.81, C: 12.011, N: 14.007, O: 15.999, F: 18.998, Si: 28.085,
    P: 30.974, S: 32.06, Cl: 35.45, Se: 78.97, Br: 79.904, I: 126.90,
    Na: 22.990, K: 39.098
  };

  var LAMBDA = 0.1332;      // the bond-order shrink constant, UFF eq. 3
  var KCAL = 664.12;        // turns Z * Z / r^3 into kcal/mol per square angstrom

  /* The type an atom gets, from its element and how many neighbours it has.
     Aromatic carbons and nitrogens get the _R types, which have their own radii. */
  function typeOf(el, nbrs, arom, maxOrder) {
    if (el === 'H') return 'H';
    if (el === 'F') return 'F';
    if (el === 'Cl') return 'Cl';
    if (el === 'Br') return 'Br';
    if (el === 'I') return 'I';
    if (el === 'Na') return 'Na';
    if (el === 'K') return 'K_';
    if (el === 'Si') return 'Si3';
    if (el === 'Se') return 'Se3';
    var suffix = arom ? '_R' : maxOrder >= 3 ? '_1' : maxOrder > 1 ? '_2' : '_3';
    if (el === 'B') return arom || maxOrder > 1 ? 'B_2' : 'B_3';
    if (el === 'P') return 'P_3';
    if (el === 'S') return arom ? 'S_R' : maxOrder > 1 ? 'S_2' : 'S_3';
    if (UFF[el + suffix]) return el + suffix;
    return 'C_3';
  }

  function par(t) { return UFF[t] || UFF.C_3; }
  function chi(el) { return CHI[el] || 5.0; }
  function vdw(el) { var p = UFF[typeOf(el, 1, false, 1)]; return p ? { x: p.x, D: p.D } : { x: 3.8, D: 0.1 }; }
  function rcov(el) { var p = UFF[typeOf(el, 1, false, 1)]; return p ? p.r : 0.75; }
  function mass(el) { return MASS[el] || 12; }

  /* UFF's natural bond length, eq. 2 through 5: the two radii, shortened by the
     bond order, shortened again when the two atoms differ in electronegativity. */
  function naturalLength(ti, tj, eli, elj, order) {
    var ri = par(ti).r, rj = par(tj).r;
    var rBO = -LAMBDA * (ri + rj) * Math.log(order);
    var xi = chi(eli), xj = chi(elj);
    var dx = Math.sqrt(xi) - Math.sqrt(xj);
    var rEN = ri * rj * dx * dx / (xi * ri + xj * rj);
    return ri + rj + rBO - rEN;
  }

  // ------------------------------------------------- building a 3D molecule

  /* Hydrogens are implicit in SMILES and in the 2D drawing, but a force field
     needs them: without them a carbon has nothing to hold its tetrahedron open
     and the whole structure collapses flat. */
  function withHydrogens(mol) {
    var atoms = [], bonds = [];
    mol.atoms.forEach(function (a) {
      atoms.push({ el: a.el, charge: a.charge || 0, heavy: true, from: a.index,
                   arom: !!a.arom });
    });
    /* Benzene can be written c1ccccc1 or C1=CC=CC=C1, and the second form reaches
       us with alternating single and double bonds. Both are the same molecule, so
       every bond in a ring the parser called aromatic gets order 1.5. */
    mol.bonds.forEach(function (b) {
      bonds.push({ a: b.a, b: b.b, order: (b.arom || b.aromRing) ? 1.5 : b.order });
    });
    mol.atoms.forEach(function (a) {
      for (var k = 0; k < (a.nH || 0); k++) {
        atoms.push({ el: 'H', charge: 0, heavy: false, from: a.index, arom: false });
        bonds.push({ a: a.index, b: atoms.length - 1, order: 1 });
      }
    });
    return { atoms: atoms, bonds: bonds };
  }

  /* How many things an atom is holding decides the shape it wants. Four means a
     tetrahedron, three a flat triangle, two a straight line through the middle. */
  function assignGeometry(sys) {
    sys.atoms.forEach(function (a) { a.nbrs = []; a.maxOrder = 1; });
    sys.bonds.forEach(function (b, i) {
      sys.atoms[b.a].nbrs.push({ atom: b.b, bond: i });
      sys.atoms[b.b].nbrs.push({ atom: b.a, bond: i });
      sys.atoms[b.a].maxOrder = Math.max(sys.atoms[b.a].maxOrder, b.order);
      sys.atoms[b.b].maxOrder = Math.max(sys.atoms[b.b].maxOrder, b.order);
    });
    sys.atoms.forEach(function (a) {
      /* Two double bonds on one carbon, as in allene, also give a straight line
         through the middle, so that case is checked alongside the triple bond. */
      var twoDoubles = a.nbrs.length === 2 && a.maxOrder === 2 &&
        a.nbrs.every(function (nb) { return sys.bonds[nb.bond].order >= 2; });
      if (a.maxOrder >= 3 || twoDoubles) a.hyb = 'sp';
      else if (a.arom || a.maxOrder > 1) a.hyb = 'sp2';
      else a.hyb = 'sp3';

      a.type = typeOf(a.el, a.nbrs.length, a.arom, a.maxOrder);
      /* Gasteiger types an atom by its own bonds, so an acid's hydroxyl oxygen is
         sp3 to him even though the force field below will call it flat. Keeping
         the plain type here is what makes the charges match his published ones. */
      a.gastType = a.type;
      a.par = par(a.type);
      a.theta0 = a.par.t * Math.PI / 180;
      /* A terminal atom's table angle is 180, which means nothing, because an
         atom with one neighbour has no angle to open. Hydrogen and the halogens
         only ever appear as the outer atom of somebody else's angle. */
      if (a.hyb === 'sp') a.theta0 = Math.PI;
    });

    /* An amide nitrogen is flat. Its lone pair joins the carbonyl's pi system,
       which shortens the C-N bond to about 1.33 angstroms and is the reason a
       peptide backbone cannot rotate about it. The same thing happens to the
       oxygen of an ester and, less strongly, to a nitrogen or oxygen sitting on
       an aromatic ring. UFF handles this by having the user type such a nitrogen
       as N_R and give the bond an order of 1.41, so that is what we do here. */
    sys.atoms.forEach(function (a) {
      if (a.hyb !== 'sp3' || a.nbrs.length < 2) return;
      if (a.el !== 'N' && a.el !== 'O' && a.el !== 'S') return;
      var through = null, order = 0;
      a.nbrs.forEach(function (nb) {
        if (through) return;
        var p = sys.atoms[nb.atom], bd = sys.bonds[nb.bond];
        if (p.hyb !== 'sp2' || bd.order !== 1) return;
        var carbonyl = p.nbrs.some(function (n2) {
          var q = sys.atoms[n2.atom];
          return sys.bonds[n2.bond].order === 2 &&
            (q.el === 'O' || q.el === 'N' || q.el === 'S');
        });
        if (carbonyl) { through = nb; order = 1.41; }
        else if (p.arom) { through = nb; order = 1.2; }
      });
      if (!through) return;
      a.hyb = 'sp2';
      a.conjugated = true;
      a.type = typeOf(a.el, a.nbrs.length, true, a.maxOrder);
      a.par = par(a.type);
      a.theta0 = a.par.t * Math.PI / 180;
      sys.bonds[through.bond].order = order;
    });
    return sys;
  }

  /* Partial charges by the method of Gasteiger and Marsili (Tetrahedron 36, 3219,
     1980). Every atom has an electronegativity that rises as it takes on negative
     charge, charge flows along each bond from the atom that wants electrons less
     to the atom that wants them more, and the flow is damped by half on each pass
     so the whole thing settles. Six passes is what the original paper used.

     The three columns are the quadratic that gives an atom's electronegativity as
     a function of its charge, chi = a + b q + c q squared. */
  var GAST = {
    'H':    [ 7.17,  6.24, -0.56],
    'C_3':  [ 7.98,  9.18,  1.88], 'C_2': [ 8.79,  9.32,  1.51],
    'C_R':  [ 8.79,  9.32,  1.51], 'C_1': [10.39,  9.45,  0.73],
    'N_3':  [11.54, 10.82,  1.36], 'N_2': [12.87, 11.15,  0.85],
    'N_R':  [12.87, 11.15,  0.85], 'N_1': [15.68, 11.70, -0.27],
    'O_3':  [14.18, 12.92,  1.39], 'O_2': [17.07, 13.79,  0.47],
    'O_R':  [17.07, 13.79,  0.47], 'O_1': [17.07, 13.79,  0.47],
    'F':    [14.66, 13.85,  2.31], 'Cl':  [11.00,  9.69,  1.35],
    'Br':   [10.08,  8.47,  1.16], 'I':   [ 9.90,  7.96,  0.96],
    'S_3':  [10.14,  9.13,  1.38], 'S_2': [10.14,  9.13,  1.38],
    'S_R':  [10.14,  9.13,  1.38], 'Se3': [10.14,  9.13,  1.38],
    'P_3':  [ 8.90,  8.24,  0.96], 'Si3': [ 7.30,  6.57,  0.56],
    'B_3':  [ 6.00,  5.00,  0.50], 'B_2': [ 6.00,  5.00,  0.50],
    'Na':   [ 2.84,  2.00,  0.00], 'K_':  [ 2.42,  2.00,  0.00]
  };
  var COULOMB = 332.0637;   // turns e squared per angstrom into kcal/mol

  function gasteiger(sys) {
    var n = sys.atoms.length;
    var q = [], a = [], b = [], c = [], plus = [];
    for (var i = 0; i < n; i++) {
      var p = GAST[sys.atoms[i].gastType || sys.atoms[i].type] || GAST.C_3;
      a.push(p[0]); b.push(p[1]); c.push(p[2]);
      /* The denominator is the electronegativity the donor would have at a full
         positive charge. Hydrogen's is measured, not extrapolated, so it is
         written in rather than summed. */
      plus.push(sys.atoms[i].el === 'H' ? 20.02 : p[0] + p[1] + p[2]);
      q.push(sys.atoms[i].charge || 0);
    }
    var damp = 1;
    for (var pass = 0; pass < 6; pass++) {
      damp *= 0.5;
      var chi = [];
      for (i = 0; i < n; i++) chi.push(a[i] + b[i] * q[i] + c[i] * q[i] * q[i]);
      var dq = new Array(n).fill(0);
      sys.bonds.forEach(function (bd) {
        var hi = bd.a, lo = bd.b;
        if (chi[lo] > chi[hi]) { hi = bd.b; lo = bd.a; }
        /* The atom that wants electrons more takes them, so it goes negative.
           Getting this sign the wrong way round does not merely flip the answer:
           a carbon pushed positive becomes hungrier still, and the iteration runs
           away instead of settling. */
        var d = (chi[hi] - chi[lo]) / plus[lo] * damp;
        dq[hi] -= d; dq[lo] += d;
      });
      for (i = 0; i < n; i++) q[i] += dq[i];
    }
    sys.atoms.forEach(function (at, k) { at.q = q[k]; });
    return sys;
  }

  /* The lists the energy function walks. Working them out once, instead of on
     every one of the thousands of steps that follow, is most of why this is
     fast enough to animate. */
  function buildTerms(sys) {
    var n = sys.atoms.length;

    /* Bond springs. The stiffness is UFF eq. 6: the two effective charges over
       the cube of the length, so a short bond between heavy atoms is stiff and a
       long one between light atoms is soft, with nothing fitted by hand. */
    var bonds = sys.bonds.map(function (b) {
      var A = sys.atoms[b.a], B = sys.atoms[b.b];
      var r0 = naturalLength(A.type, B.type, A.el, B.el, b.order);
      var k = KCAL * A.par.Z * B.par.Z / (r0 * r0 * r0);
      return { i: b.a, j: b.b, r0: r0, k: k, order: b.order };
    });

    function r0Between(x, c) {
      var A = sys.atoms[x], B = sys.atoms[c];
      var o = 1;
      A.nbrs.forEach(function (nb) { if (nb.atom === c) o = sys.bonds[nb.bond].order; });
      return naturalLength(A.type, B.type, A.el, B.el, o);
    }

    /* Angle springs, UFF eq. 13. The stiffness depends on how far apart the two
       outer atoms would sit at the preferred angle, which is why an angle at a
       small atom resists bending more than the same angle at a large one. */
    var angles = [];
    sys.atoms.forEach(function (a, c) {
      if (a.nbrs.length < 2) return;
      for (var x = 0; x < a.nbrs.length; x++) {
        for (var y = x + 1; y < a.nbrs.length; y++) {
          var i = a.nbrs[x].atom, j = a.nbrs[y].atom;
          var rij = r0Between(i, c), rjk = r0Between(j, c);
          var ct = Math.cos(a.theta0), st2 = 1 - ct * ct;
          var rik2 = rij * rij + rjk * rjk - 2 * rij * rjk * ct;
          var rik = Math.sqrt(rik2);
          var beta = KCAL / (rij * rjk);
          var k = beta * (sys.atoms[i].par.Z * sys.atoms[j].par.Z / Math.pow(rik, 5)) *
                  rij * rjk * (3 * rij * rjk * st2 - rik2 * ct);
          angles.push({ i: i, c: c, j: j, t0: a.theta0, k: Math.max(k, 5),
                        linear: a.theta0 > 3.1 });
        }
      }
    });

    /* Every way of looking across a bond gets its own torsion, with the bond's
       whole barrier shared between them, which is what UFF does. Ethane has nine
       of them and a barrier of 2.1 kcal/mol, so each one carries 0.24.

       The periodicity n and the preferred angle come from what sits at the two
       ends. Two sp3 atoms repeat every 120 degrees and prefer staggered. Two
       flat atoms repeat every 180 and prefer to lie in one plane, which is what
       holds a benzene ring and an amide group flat. A flat atom against an sp3
       one barely cares, so n is 6 and the barrier is 1 kcal/mol. */
    var torsions = [];
    sys.bonds.forEach(function (b) {
      var A = sys.atoms[b.a], B = sys.atoms[b.b];
      if (A.nbrs.length < 2 || B.nbrs.length < 2) return;
      if (A.hyb === 'sp' || B.hyb === 'sp') return;
      var outA = A.nbrs.filter(function (nb) { return nb.atom !== b.b; });
      var outB = B.nbrs.filter(function (nb) { return nb.atom !== b.a; });
      if (!outA.length || !outB.length) return;

      var tA = TORS[A.el] || TORS.C, tB = TORS[B.el] || TORS.C;
      var n, V, sign;
      if (A.hyb === 'sp3' && B.hyb === 'sp3') {
        n = 3; V = Math.sqrt(tA.V * tB.V); sign = 1;        // cos(3 * 60) = -1
      } else if (A.hyb === 'sp2' && B.hyb === 'sp2') {
        n = 2; V = 5 * Math.sqrt(tA.U * tB.U) * (1 + 4.18 * Math.log(b.order)); sign = -1;
      } else {
        n = 6; V = 1.0; sign = -1;                          // cos(6 * 0) = 1
      }
      var each = V / (outA.length * outB.length);
      outA.forEach(function (na) {
        outB.forEach(function (nb) {
          torsions.push({ i: na.atom, j: b.a, k: b.b, l: nb.atom,
                          n: n, V: each, sign: sign });
        });
      });
    });

    /* Flat atoms must stay flat. The volume of the box spanned by the three
       neighbours is zero exactly when the four atoms lie in one plane, and its
       derivative is a cross product, which is why this shape was chosen. */
    var inversions = [];
    sys.atoms.forEach(function (a, c) {
      if (a.hyb === 'sp2' && a.nbrs.length === 3) {
        inversions.push({ c: c, a: a.nbrs[0].atom, b: a.nbrs[1].atom, d: a.nbrs[2].atom, k: 20 });
      }
    });

    /* Pairs close enough along the bonds to be governed by the terms above are
       left out of van der Waals, or the two would fight each other. */
    var near = [];
    for (var p = 0; p < n; p++) near.push({});
    sys.bonds.forEach(function (b) { near[b.a][b.b] = 1; near[b.b][b.a] = 1; });
    angles.forEach(function (a) { near[a.i][a.j] = 1; near[a.j][a.i] = 1; });
    var pairs = [];
    for (var i2 = 0; i2 < n; i2++) {
      for (var j2 = i2 + 1; j2 < n; j2++) {
        if (near[i2][j2]) continue;
        var vi = sys.atoms[i2].par, vj = sys.atoms[j2].par;
        pairs.push({ i: i2, j: j2, x: Math.sqrt(vi.x * vj.x), D: Math.sqrt(vi.D * vj.D),
                     qq: COULOMB * sys.atoms[i2].q * sys.atoms[j2].q });
      }
    }

    sys.terms = { bonds: bonds, angles: angles, torsions: torsions,
                  inversions: inversions, pairs: pairs };
    return sys;
  }

  // -------------------------------------------------------------- the energy

  /* Returns the total energy and, if g is given, adds the gradient into it.
     Keeping both in one pass means the minimiser and the dynamics never
     disagree about what the forces are. */
  function energy(sys, pos, g) {
    var T = sys.terms, E = { bond: 0, angle: 0, torsion: 0, inversion: 0, vdw: 0, coulomb: 0 };
    var i;
    if (g) for (i = 0; i < g.length; i++) { g[i][0] = 0; g[i][1] = 0; g[i][2] = 0; }

    // --- bonds: a spring, straight out of Hooke
    T.bonds.forEach(function (b) {
      var d = sub(pos[b.i], pos[b.j]), r = norm(d);
      if (r < 1e-9) return;
      var dr = r - b.r0;
      E.bond += 0.5 * b.k * dr * dr;
      if (g) {
        var f = b.k * dr / r;
        for (var c = 0; c < 3; c++) { g[b.i][c] += f * d[c]; g[b.j][c] -= f * d[c]; }
      }
    });

    /* --- angles. For a bent atom this is a spring on the angle itself. For a
       straight one it is a spring on the cosine, because at 180 degrees the
       derivative of the angle with respect to position is undefined and a
       nitrile or an alkyne would tear the gradient apart. Both forms agree to
       second order near the minimum, so the two never disagree about stiffness. */
    T.angles.forEach(function (a) {
      var u = sub(pos[a.i], pos[a.c]), v = sub(pos[a.j], pos[a.c]);
      var lu = norm(u), lv = norm(v);
      if (lu < 1e-9 || lv < 1e-9) return;
      var c = dot(u, v) / (lu * lv);
      c = Math.max(-1, Math.min(1, c));
      var pre;
      if (a.linear) {
        E.angle += a.k * (1 + c);
        pre = a.k;                                  // dE/dcos
      } else {
        var s = Math.max(Math.sqrt(1 - c * c), 1e-8);
        var dth = Math.acos(c) - a.t0;
        E.angle += 0.5 * a.k * dth * dth;
        pre = -a.k * dth / s;                       // dE/dcos, by the chain rule
      }
      if (g) {
        var gi = [], gj = [];
        for (var q = 0; q < 3; q++) {
          gi[q] = pre * (v[q] / (lu * lv) - c * u[q] / (lu * lu));
          gj[q] = pre * (u[q] / (lu * lv) - c * v[q] / (lv * lv));
          g[a.i][q] += gi[q];
          g[a.j][q] += gj[q];
          g[a.c][q] -= gi[q] + gj[q];
        }
      }
    });

    // --- torsions: the twist about a bond, from the angle between two planes
    T.torsions.forEach(function (t) {
      var b1 = sub(pos[t.j], pos[t.i]), b2 = sub(pos[t.k], pos[t.j]), b3 = sub(pos[t.l], pos[t.k]);
      var n1 = cross(b1, b2), n2 = cross(b2, b3);
      var l1 = norm(n1), l2 = norm(n2), lb2 = norm(b2);
      if (l1 < 1e-8 || l2 < 1e-8 || lb2 < 1e-8) return;
      var cosPhi = dot(n1, n2) / (l1 * l2);
      cosPhi = Math.max(-1, Math.min(1, cosPhi));
      var sinPhi = dot(cross(n1, n2), b2) / (l1 * l2 * lb2);
      var phi = Math.atan2(sinPhi, cosPhi);
      E.torsion += 0.5 * t.V * (1 + t.sign * Math.cos(t.n * phi));
      if (g) {
        var dEdphi = -0.5 * t.V * t.sign * t.n * Math.sin(t.n * phi);
        /* The four-centre derivative. The two end atoms move the angle most, and
           each of the two middle atoms takes a share of both end terms set by how
           far along the central bond its own bond projects. */
        var fi = scale(n1, -lb2 / (l1 * l1));
        var fl = scale(n2, lb2 / (l2 * l2));
        var c1 = -dot(b1, b2) / (lb2 * lb2), c2 = -dot(b3, b2) / (lb2 * lb2);
        var fj = add(scale(fi, c1 - 1), scale(fl, -c2));
        var fk = add(scale(fi, -c1), scale(fl, c2 - 1));
        for (var q2 = 0; q2 < 3; q2++) {
          g[t.i][q2] += dEdphi * fi[q2];
          g[t.j][q2] += dEdphi * fj[q2];
          g[t.k][q2] += dEdphi * fk[q2];
          g[t.l][q2] += dEdphi * fl[q2];
        }
      }
    });

    // --- inversion: zero when the central atom sits in its neighbours' plane
    T.inversions.forEach(function (iv) {
      var u = sub(pos[iv.a], pos[iv.c]), v = sub(pos[iv.b], pos[iv.c]), w = sub(pos[iv.d], pos[iv.c]);
      var cvw = cross(v, w), vol = dot(u, cvw);
      E.inversion += iv.k * vol * vol;
      if (g) {
        var pre2 = 2 * iv.k * vol;
        var ga = cvw, gb = cross(w, u), gd = cross(u, v);
        for (var q3 = 0; q3 < 3; q3++) {
          g[iv.a][q3] += pre2 * ga[q3];
          g[iv.b][q3] += pre2 * gb[q3];
          g[iv.d][q3] += pre2 * gd[q3];
          g[iv.c][q3] -= pre2 * (ga[q3] + gb[q3] + gd[q3]);
        }
      }
    });

    /* --- van der Waals, which attracts at a distance and refuses to overlap up
       close, and the plain Coulomb attraction between the partial charges, which
       is what holds a hydrogen bond together. Both run over the same pair list. */
    T.pairs.forEach(function (p) {
      var d2 = sub(pos[p.i], pos[p.j]), r2 = norm(d2);
      if (r2 < 1e-6 || r2 > 12) return;              // 12 A cutoff: beyond it the term is noise
      var q4 = p.x / r2, q6 = Math.pow(q4, 6), q12 = q6 * q6;
      E.vdw += p.D * (q12 - 2 * q6);
      var f2 = p.D * (-12 * q12 + 12 * q6) / (r2 * r2);
      if (p.qq) {
        E.coulomb += p.qq / r2;
        f2 += -p.qq / (r2 * r2 * r2);
      }
      if (g) {
        for (var c2 = 0; c2 < 3; c2++) { g[p.i][c2] += f2 * d2[c2]; g[p.j][c2] -= f2 * d2[c2]; }
      }
    });

    E.total = E.bond + E.angle + E.torsion + E.inversion + E.vdw + E.coulomb;
    return E;
  }

  // ------------------------------------------------------------ the minimiser

  /* Steepest descent with a backtracking step. Slower than conjugate gradient,
     and chosen anyway: a student can follow "walk downhill, and if you overshoot
     take a smaller step" without being told to trust anything. */
  function minimise(sys, pos, opts) {
    opts = opts || {};
    var maxSteps = opts.steps || 600, tol = opts.tol || 1e-4;
    /* No atom moves further than this in one step. Without the cap, a starting
       structure with two atoms almost on top of each other has a gradient around
       1e20, every trial step throws the molecule to the other side of the galaxy,
       the step size halves until it underflows, and the run ends after twenty-odd
       steps on a structure that is still nonsense. Capping the move instead of
       the step size is what makes a bad start recoverable. */
    var maxMove = opts.maxMove || 0.1;
    var n = pos.length;
    var g = pos.map(function () { return [0, 0, 0]; });
    var rest = opts.restrain || null;

    function total(p, grad) {
      var e = energy(sys, p, grad);
      if (rest) e.total += restrainTorsion(rest, p, grad);
      return e;
    }

    var E = total(pos, g);
    var trace = [E.total], steps = 0, stalls = 0, step = 0.01;
    /* Downhill is the obvious direction and it is a poor one: in a narrow valley
       the steepest direction points across the valley rather than along it, so the
       path zigzags and progress slows to nothing. Aspirin was still 6 kcal/mol
       above its minimum after eight thousand steps of plain steepest descent.
       Conjugate gradients keeps a memory of the last direction and mixes it in,
       which cancels most of the zigzag (Polak and Ribiere, 1969). */
    var dir = g.map(function (q) { return [-q[0], -q[1], -q[2]]; });
    var gg = dotAll(g, g);

    for (var it = 0; it < maxSteps; it++) {
      var gmax = 0;
      for (var i = 0; i < n; i++) gmax = Math.max(gmax, norm(g[i]));
      if (gmax < tol) break;

      var dmax = 0;
      for (i = 0; i < n; i++) dmax = Math.max(dmax, norm(dir[i]));
      if (dmax < 1e-14) break;
      var h = Math.min(step, maxMove / dmax);

      var trial = pos.map(function (p, k) {
        return [p[0] + h * dir[k][0], p[1] + h * dir[k][1], p[2] + h * dir[k][2]];
      });
      var E2 = total(trial, null);
      steps++;
      if (E2.total < E.total) {
        for (var j = 0; j < n; j++) {
          pos[j][0] = trial[j][0]; pos[j][1] = trial[j][1]; pos[j][2] = trial[j][2];
        }
        var gOld = g.map(function (q) { return q.slice(); });
        E = total(pos, g);
        var ggNew = dotAll(g, g);
        /* The Polak-Ribiere mixing factor, held at zero or above. Letting it go
           negative can send the search uphill. */
        var num = 0;
        for (i = 0; i < n; i++) {
          for (var c = 0; c < 3; c++) num += g[i][c] * (g[i][c] - gOld[i][c]);
        }
        var beta = gg > 1e-20 ? Math.max(0, num / gg) : 0;
        /* Restart along plain downhill every so often, and whenever the mixed
           direction stops pointing downhill at all. Both are standard, and
           without them the accumulated direction slowly goes stale. */
        if (steps % (3 * n + 20) === 0) beta = 0;
        for (i = 0; i < n; i++) {
          for (c = 0; c < 3; c++) dir[i][c] = -g[i][c] + beta * dir[i][c];
        }
        if (dotAll(dir, g) > 0) {
          for (i = 0; i < n; i++) {
            for (c = 0; c < 3; c++) dir[i][c] = -g[i][c];
          }
        }
        gg = ggNew;
        step = h * 1.5;
        stalls = 0;
      } else {
        step = h * 0.4;
        if (++stalls > 12) {
          /* The line search has given up on this direction. Go back to plain
             downhill before concluding that there is nowhere left to go. */
          var plain = true;
          for (i = 0; i < n && plain; i++) {
            for (c = 0; c < 3; c++) if (dir[i][c] !== -g[i][c]) { plain = false; break; }
          }
          if (plain) break;
          for (i = 0; i < n; i++) {
            for (c = 0; c < 3; c++) dir[i][c] = -g[i][c];
          }
          step = 0.01;
          stalls = 0;
        }
      }
      trace.push(E.total);
    }
    return { energy: E, steps: steps, trace: trace, gmax: maxGrad(g) };
  }

  function dotAll(a, b) {
    var s = 0;
    for (var i = 0; i < a.length; i++) {
      s += a[i][0] * b[i][0] + a[i][1] * b[i][1] + a[i][2] * b[i][2];
    }
    return s;
  }
  function maxGrad(g) {
    var m = 0;
    for (var i = 0; i < g.length; i++) m = Math.max(m, norm(g[i]));
    return m;
  }

  /* A spring on one torsion angle, used for a relaxed scan: hold the angle where
     we want it, let every other coordinate find its own minimum, and report the
     energy without this term. A rigid scan, which turns the bond and measures the
     energy of whatever that gives, puts butane's syn barrier near 22 kcal/mol
     against a measured 5, because the methyls are never allowed to lean away. */
  function restrainTorsion(rest, pos, g) {
    var i = rest.i, j = rest.j, k = rest.k, l = rest.l, K = rest.k0 || 500;
    var b1 = sub(pos[j], pos[i]), b2 = sub(pos[k], pos[j]), b3 = sub(pos[l], pos[k]);
    var n1 = cross(b1, b2), n2 = cross(b2, b3);
    var l1 = norm(n1), l2 = norm(n2), lb2 = norm(b2);
    if (l1 < 1e-8 || l2 < 1e-8 || lb2 < 1e-8) return 0;
    var cosPhi = Math.max(-1, Math.min(1, dot(n1, n2) / (l1 * l2)));
    var sinPhi = dot(cross(n1, n2), b2) / (l1 * l2 * lb2);
    var phi = Math.atan2(sinPhi, cosPhi);
    var d = phi - rest.phi0;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    if (g) {
      var dEdphi = K * d;
      var fi = scale(n1, -lb2 / (l1 * l1));
      var fl = scale(n2, lb2 / (l2 * l2));
      var c1 = -dot(b1, b2) / (lb2 * lb2), c2 = -dot(b3, b2) / (lb2 * lb2);
      var fj = add(scale(fi, c1 - 1), scale(fl, -c2));
      var fk = add(scale(fi, -c1), scale(fl, c2 - 1));
      for (var q = 0; q < 3; q++) {
        g[i][q] += dEdphi * fi[q]; g[j][q] += dEdphi * fj[q];
        g[k][q] += dEdphi * fk[q]; g[l][q] += dEdphi * fl[q];
      }
    }
    return 0.5 * K * d * d;
  }

  // --------------------------------------------------------- starting points

  /* A rough start, then the force field does the real work. Ring atoms keep the
     2D ring shape, which is already close to right, and everything else gets a
     small random push off the plane so the minimiser has a direction to fall in. */
  function seed(sys, mol, layout, rng) {
    rng = rng || Math.random;
    function pos0(idx) {
      if (layout && layout[idx]) return [layout[idx].x * 1.45, layout[idx].y * 1.45, 0];
      return [(rng() - 0.5) * 4, (rng() - 0.5) * 4, (rng() - 0.5) * 4];
    }
    var pos = sys.atoms.map(function (a) {
      if (a.heavy && layout && layout[a.from]) {
        var L = layout[a.from];
        return [L.x * 1.45, L.y * 1.45, (rng() - 0.5) * 0.6];
      }
      var host = pos0(a.from);
      var th = rng() * 2 * Math.PI, ph = Math.acos(2 * rng() - 1);
      return [host[0] + 1.1 * Math.sin(ph) * Math.cos(th),
              host[1] + 1.1 * Math.sin(ph) * Math.sin(th),
              host[2] + 1.1 * Math.cos(ph)];
    });

    /* Hydrogens went down in random directions, so some of them landed on top of
       another atom. Push every too-close pair apart before handing the structure
       to the minimiser: at a separation of 0.05 angstroms the van der Waals term
       is around 1e20 kcal/mol, and no amount of walking downhill recovers from a
       first step taken on a number like that. */
    for (var pass = 0; pass < 60; pass++) {
      var moved = false;
      for (var i = 0; i < pos.length; i++) {
        for (var j = i + 1; j < pos.length; j++) {
          var d = sub(pos[i], pos[j]), r = norm(d);
          if (r > 0.9) continue;
          if (r < 1e-6) { d = [rng() - 0.5, rng() - 0.5, rng() - 0.5]; r = norm(d) || 1; }
          var push = scale(d, 0.5 * (0.9 - r) / r);
          pos[i] = add(pos[i], push);
          pos[j] = sub(pos[j], push);
          moved = true;
        }
      }
      if (!moved) break;
    }
    return pos;
  }

  /* The whole pipeline, which is what the lesson calls: a SMILES string in,
     a minimised three-dimensional structure out. Several random starts, because
     steepest descent finds the nearest bottom and not the deepest one. */
  function build(mol, opts) {
    opts = opts || {};
    var sys = buildTerms(gasteiger(assignGeometry(withHydrogens(mol))));
    var layout = null;
    try { layout = global.Depict ? global.Depict.layout(mol) : null; } catch (e) { layout = null; }

    var tries = opts.tries || 4, best = null, seedN = opts.seed || 12345;
    for (var t = 0; t < tries; t++) {
      var rng = mulberry(seedN + t * 7919);
      var pos = seed(sys, mol, layout, rng);
      var res = minimise(sys, pos, { steps: opts.steps || 600 });
      if (!best || res.energy.total < best.energy.total) {
        best = { pos: pos, energy: res.energy, steps: res.steps, trace: res.trace, gmax: res.gmax };
      }
    }
    sys.pos = best.pos;
    sys.energy = best.energy;
    sys.lastRun = { steps: best.steps, trace: best.trace, gmax: best.gmax };
    return sys;
  }

  /* A seeded generator, so the same molecule gives the same structure twice and
     a student comparing two runs is comparing chemistry, not luck. */
  function mulberry(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ------------------------------------------------------------ measurements

  function bondLength(sys, i, j) { return dist(sys.pos, i, j); }

  /* The dipole moment in debye, from the partial charges and where the atoms are.
     This is the one number that says whether a set of charges is the right size,
     because a dipole moment can be measured and a partial charge cannot. */
  function dipole(sys, pos) {
    pos = pos || sys.pos;
    var d = [0, 0, 0];
    sys.atoms.forEach(function (a, i) {
      var q = (a.q || 0) * (sys.chargeScale || 1);
      d[0] += q * pos[i][0]; d[1] += q * pos[i][1]; d[2] += q * pos[i][2];
    });
    return norm(d) * 4.80320;            // electron-angstroms into debye
  }

  function angleAt(sys, i, c, j) {
    var u = sub(sys.pos[i], sys.pos[c]), v = sub(sys.pos[j], sys.pos[c]);
    var x = dot(u, v) / (norm(u) * norm(v));
    return Math.acos(Math.max(-1, Math.min(1, x))) * 180 / Math.PI;
  }

  function torsionAngle(pos, i, j, k, l) {
    var b1 = sub(pos[j], pos[i]), b2 = sub(pos[k], pos[j]), b3 = sub(pos[l], pos[k]);
    var n1 = cross(b1, b2), n2 = cross(b2, b3);
    var c = dot(n1, n2) / (norm(n1) * norm(n2));
    var s = dot(cross(n1, n2), b2) / (norm(n1) * norm(n2) * norm(b2));
    return Math.atan2(s, Math.max(-1, Math.min(1, c))) * 180 / Math.PI;
  }

  /* Rotate everything about the k-l bond by delta degrees, dragging whatever is
     attached to the far side. This is what the torsion lesson turns. */
  function setTorsion(sys, pos, j, k, deg) {
    var axis = sub(pos[k], pos[j]), la = norm(axis);
    if (la < 1e-8) return pos;
    axis = scale(axis, 1 / la);
    var moving = sideOf(sys, k, j);
    var th = deg * Math.PI / 180, c = Math.cos(th), s = Math.sin(th);
    moving.forEach(function (idx) {
      var p = sub(pos[idx], pos[j]);
      var rot = add(add(scale(p, c), scale(cross(axis, p), s)),
                    scale(axis, dot(axis, p) * (1 - c)));
      pos[idx] = add(rot, pos[j]);
    });
    return pos;
  }

  /* Everything reachable from `from` without crossing back through `blocked`. */
  function sideOf(sys, from, blocked) {
    var seen = {}, out = [], stack = [from];
    seen[blocked] = 1;
    while (stack.length) {
      var at = stack.pop();
      if (seen[at]) continue;
      seen[at] = 1;
      out.push(at);
      sys.atoms[at].nbrs.forEach(function (nb) { if (!seen[nb.atom]) stack.push(nb.atom); });
    }
    return out;
  }

  // -------------------------------------------------- is the gradient right

  /* Compare the analytical gradient against a central difference. The lesson
     runs this and prints the worst disagreement, so the claim that the forces
     are correct is something the student watches being tested. */
  function gradCheck(sys, pos, h) {
    h = h || 1e-5;
    var g = pos.map(function () { return [0, 0, 0]; });
    energy(sys, pos, g);
    var worst = 0, at = null;
    for (var i = 0; i < pos.length; i++) {
      for (var c = 0; c < 3; c++) {
        var keep = pos[i][c];
        pos[i][c] = keep + h; var up = energy(sys, pos, null).total;
        pos[i][c] = keep - h; var dn = energy(sys, pos, null).total;
        pos[i][c] = keep;
        var num = (up - dn) / (2 * h);
        var err = Math.abs(num - g[i][c]) / Math.max(1, Math.abs(num));
        if (err > worst) { worst = err; at = { atom: i, axis: c, numeric: num, analytic: g[i][c] }; }
      }
    }
    return { worst: worst, at: at };
  }

  var api = {
    build: build, energy: energy, minimise: minimise,
    withHydrogens: withHydrogens, assignGeometry: assignGeometry, buildTerms: buildTerms,
    gasteiger: gasteiger, naturalLength: naturalLength, typeOf: typeOf, par: par,
    bondLength: bondLength, angleAt: angleAt, torsionAngle: torsionAngle, dipole: dipole,
    setTorsion: setTorsion, sideOf: sideOf, gradCheck: gradCheck,
    mass: mass, vdw: vdw, rcov: rcov, mulberry: mulberry,
    vec: { sub: sub, add: add, scale: scale, dot: dot, cross: cross, norm: norm }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.Mech = api;
})(typeof window !== 'undefined' ? window : globalThis);
