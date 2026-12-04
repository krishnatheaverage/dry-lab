/* scf.js - solving for the electrons themselves.

   Everything else on this site treats a molecule as balls and springs, with the
   electrons hidden inside parameters that somebody fitted to experiment. This
   file does not. It writes down the electronic Hamiltonian, expands the orbitals
   in a basis of Gaussian functions, and solves for them. There is no parameter
   here that was fitted to a measurement: the only inputs are the nuclear charges,
   the positions, and the basis set.

   Two methods, both self-consistent. Hartree-Fock treats the electron-electron
   repulsion exactly within a single-determinant wavefunction. Local density
   exchange, which is where density functional theory began, replaces the exchange
   part with a function of the local density alone and integrates it on a grid.

   The integrals over Gaussian functions are the closed forms in Szabo and
   Ostlund, Modern Quantum Chemistry, Appendix A. They hold for s-type functions,
   which is what limits this file to hydrogen and helium: a basis for carbon needs
   p functions, and those bring in a recursion that is a great deal longer than
   anything here. Hydrogen and helium are enough to watch an SCF cycle converge
   and to find out where Hartree-Fock breaks.

   Energies are in hartree (1 hartree = 627.5095 kcal/mol = 27.2114 eV) and
   distances in bohr (1 bohr = 0.529177 angstrom), because that is the unit system
   the formulas are written in. */
(function (global) {
  'use strict';

  var BOHR = 0.5291772109;        // angstrom per bohr
  var HARTREE_KCAL = 627.5094741;
  var HARTREE_EV = 27.21138602;

  /* STO-3G: each atomic 1s orbital is three Gaussians fitted to a Slater
     function, from Hehre, Stewart and Pople, J. Chem. Phys. 51, 2657 (1969).
     The exponents below are for a Slater exponent of 1, and get scaled by the
     square of the atom's own zeta. */
  var STO3G = {
    exps: [0.109818, 0.405771, 2.227660],
    coefs: [0.444635, 0.535328, 0.154329]
  };
  /* The Slater exponent each element's 1s function is fitted to. These are the
     values the published STO-3G basis uses, so the exponents below reproduce the
     tabulated ones exactly: scaling 2.22766 by 1.69 squared gives 6.36242, which
     is the helium exponent in the basis set library. Szabo and Ostlund's worked
     HeH+ example instead re-optimises helium to 2.0925 for that one molecule, and
     opts.zeta is how a lesson reproduces their number. */
  var ZETA = { H: 1.24, He: 1.69 };
  var ZNUC = { H: 1, He: 2 };

  /* The error function, from its positive-term series. Written this way there is
     no cancellation anywhere, so the result is good to the last few bits for any
     argument that matters here. */
  function erf(x) {
    if (x < 0) return -erf(-x);
    if (x > 6) return 1;
    var x2 = x * x, term = 1, sum = 1;
    for (var n = 1; n < 200; n++) {
      term *= 2 * x2 / (2 * n + 1);
      sum += term;
      if (term < 1e-18 * sum) break;
    }
    return 2 * x / Math.sqrt(Math.PI) * Math.exp(-x2) * sum;
  }

  /* The Boys function of order zero, which is where every two-electron integral
     over s functions ends up. Near zero the closed form divides zero by zero, so
     the series is used there instead. */
  function F0(t) {
    if (t < 1e-8) return 1 - t / 3;
    return 0.5 * Math.sqrt(Math.PI / t) * erf(Math.sqrt(t));
  }

  function d2(A, B) {
    var x = A[0] - B[0], y = A[1] - B[1], z = A[2] - B[2];
    return x * x + y * y + z * z;
  }
  function gaussProduct(a, A, b, B) {
    var p = a + b;
    return [(a * A[0] + b * B[0]) / p, (a * A[1] + b * B[1]) / p, (a * A[2] + b * B[2]) / p];
  }

  /* The four integrals over normalised primitive s Gaussians. */
  function normS(a) { return Math.pow(2 * a / Math.PI, 0.75); }

  function sPrim(a, A, b, B) {
    var p = a + b;
    return Math.pow(Math.PI / p, 1.5) * Math.exp(-a * b / p * d2(A, B));
  }
  function tPrim(a, A, b, B) {
    var p = a + b, ab = a * b / p;
    return ab * (3 - 2 * ab * d2(A, B)) * sPrim(a, A, b, B);
  }
  function vPrim(a, A, b, B, C, Z) {
    var p = a + b, P = gaussProduct(a, A, b, B);
    return -2 * Math.PI * Z / p * Math.exp(-a * b / p * d2(A, B)) * F0(p * d2(P, C));
  }
  function eePrim(a, A, b, B, c, C, d, D) {
    var p = a + b, q = c + d;
    var P = gaussProduct(a, A, b, B), Q = gaussProduct(c, C, d, D);
    return 2 * Math.pow(Math.PI, 2.5) / (p * q * Math.sqrt(p + q)) *
      Math.exp(-a * b / p * d2(A, B) - c * d / q * d2(C, D)) *
      F0(p * q / (p + q) * d2(P, Q));
  }

  /* A basis function here is a contraction: three primitives with fixed
     coefficients that move together as one function. Contracting over them turns
     each primitive formula above into the integral the SCF actually needs. */
  function contract2(f, u, v) {
    var s = 0;
    for (var i = 0; i < u.a.length; i++) {
      for (var j = 0; j < v.a.length; j++) {
        s += u.d[i] * v.d[j] * f(u.a[i], u.R, v.a[j], v.R);
      }
    }
    return s;
  }

  function basisFor(atoms, zetaOverride) {
    return atoms.map(function (at) {
      var z = (zetaOverride && zetaOverride[at.el]) || ZETA[at.el];
      if (!z) throw new Error('no s-only basis for ' + at.el + ' (this solver does H and He)');
      var sc = z * z;
      var a = STO3G.exps.map(function (e) { return e * sc; });
      return {
        el: at.el, R: at.R,
        a: a,
        d: STO3G.coefs.map(function (c, k) { return c * normS(a[k]); })
      };
    });
  }

  /* S, the core Hamiltonian, and the two-electron integrals. The two-electron
     list is the expensive one: it has n^4 entries, which for the molecules here
     means 625 of them at worst, and it is built once and reused every iteration
     of the SCF. That reuse is the whole reason the cycle is fast. */
  function integrals(atoms, zetaOverride) {
    var bs = basisFor(atoms, zetaOverride), n = bs.length;
    var S = zeros(n, n), H = zeros(n, n);
    var i, j, k, l;
    for (i = 0; i < n; i++) {
      for (j = 0; j <= i; j++) {
        S[i][j] = S[j][i] = contract2(sPrim, bs[i], bs[j]);
        var h = contract2(tPrim, bs[i], bs[j]);
        atoms.forEach(function (c) {
          h += contract2(function (a, A, b, B) {
            return vPrim(a, A, b, B, c.R, ZNUC[c.el]);
          }, bs[i], bs[j]);
        });
        H[i][j] = H[j][i] = h;
      }
    }
    var ee = new Float64Array(n * n * n * n);
    for (i = 0; i < n; i++) {
      for (j = 0; j < n; j++) {
        for (k = 0; k < n; k++) {
          for (l = 0; l < n; l++) {
            var idx = ((i * n + j) * n + k) * n + l;
            if (ee[idx]) continue;
            var v = 0;
            var u = bs[i], w = bs[j], x = bs[k], y = bs[l];
            for (var p = 0; p < u.a.length; p++) {
              for (var q = 0; q < w.a.length; q++) {
                for (var r = 0; r < x.a.length; r++) {
                  for (var s = 0; s < y.a.length; s++) {
                    v += u.d[p] * w.d[q] * x.d[r] * y.d[s] *
                         eePrim(u.a[p], u.R, w.a[q], w.R, x.a[r], x.R, y.a[s], y.R);
                  }
                }
              }
            }
            ee[idx] = v;
          }
        }
      }
    }
    var enuc = 0;
    for (i = 0; i < atoms.length; i++) {
      for (j = 0; j < i; j++) {
        enuc += ZNUC[atoms[i].el] * ZNUC[atoms[j].el] / Math.sqrt(d2(atoms[i].R, atoms[j].R));
      }
    }
    return { S: S, H: H, ee: ee, n: n, basis: bs, enuc: enuc };
  }

  function zeros(r, c) {
    var m = [];
    for (var i = 0; i < r; i++) m.push(new Array(c).fill(0));
    return m;
  }
  function matMul(A, B) {
    var n = A.length, m = B[0].length, k2 = B.length, C = zeros(n, m);
    for (var i = 0; i < n; i++) {
      for (var k = 0; k < k2; k++) {
        if (!A[i][k]) continue;
        for (var j = 0; j < m; j++) C[i][j] += A[i][k] * B[k][j];
      }
    }
    return C;
  }
  function transpose(A) {
    var n = A.length, m = A[0].length, T = zeros(m, n);
    for (var i = 0; i < n; i++) for (var j = 0; j < m; j++) T[j][i] = A[i][j];
    return T;
  }

  /* Jacobi rotations for a symmetric eigenproblem, the same routine the Huckel
     lesson uses. Returns eigenvalues ascending with their vectors in columns. */
  function eigh(Ain) {
    var n = Ain.length, A = Ain.map(function (r) { return r.slice(); });
    var V = zeros(n, n);
    for (var i = 0; i < n; i++) V[i][i] = 1;
    for (var sweep = 0; sweep < 100; sweep++) {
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
    var ord = [];
    for (i = 0; i < n; i++) ord.push(i);
    ord.sort(function (a, b) { return A[a][a] - A[b][b]; });
    var vals = ord.map(function (k) { return A[k][k]; });
    var vecs = zeros(n, n);
    for (i = 0; i < n; i++) for (var c2 = 0; c2 < n; c2++) vecs[i][c2] = V[i][ord[c2]];
    return { vals: vals, vecs: vecs };
  }

  /* S to the power minus one half. The basis functions are not orthogonal, so the
     Fock equation is a generalised eigenproblem; this matrix turns it into an
     ordinary one. */
  function orthogonaliser(S) {
    var e = eigh(S), n = S.length;
    var X = zeros(n, n);
    for (var i = 0; i < n; i++) {
      for (var j = 0; j < n; j++) {
        var s = 0;
        for (var k = 0; k < n; k++) s += e.vecs[i][k] * e.vecs[j][k] / Math.sqrt(e.vals[k]);
        X[i][j] = s;
      }
    }
    return X;
  }

  /* ---- the numerical grid, for the density functional ----

     Hartree-Fock needs no grid: its exchange is a sum over the two-electron
     integrals that were computed in closed form. A density functional is not an
     integral over pairs of basis functions, it is an integral of a nonlinear
     function of the density, and nothing about it is analytic. So it is done the
     way every DFT program does it, by evaluating the density at a few thousand
     points and adding up.

     Points are placed around each nucleus: Gauss-Legendre in the radius after
     Becke's transform (J. Chem. Phys. 88, 2547, 1988), and a product rule in the
     two angles. Where two atoms' point clouds overlap, Becke's fuzzy cell weights
     divide the space between them so nothing is counted twice. The test that this
     works is the number of electrons: integrating the density has to give back
     exactly the number that went in. */
  function grid(atoms, nr, nang) {
    nr = nr || 48; nang = nang || 12;
    var xr = gaussLegendre(nr);
    var xt = gaussLegendre(nang);
    var pts = [];
    atoms.forEach(function (at, ia) {
      var rm = at.el === 'H' ? 1.0 : 0.7;      // Becke's size parameter, in bohr
      for (var i = 0; i < nr; i++) {
        // x in (-1,1) to r in (0,inf): r = rm (1+x)/(1-x)
        var x = xr.x[i], om = 1 - x;
        var r = rm * (1 + x) / om;
        var drdx = 2 * rm / (om * om);
        var wr = xr.w[i] * drdx * r * r;
        for (var j = 0; j < nang; j++) {
          var ct = xt.x[j], st = Math.sqrt(1 - ct * ct), wt = xt.w[j];
          for (var k = 0; k < 2 * nang; k++) {
            var ph = Math.PI * k / nang, wp = Math.PI / nang;
            pts.push({
              r: [at.R[0] + r * st * Math.cos(ph),
                  at.R[1] + r * st * Math.sin(ph),
                  at.R[2] + r * ct],
              w: wr * wt * wp, owner: ia
            });
          }
        }
      }
    });
    if (atoms.length > 1) {
      pts.forEach(function (p) { p.w *= beckeWeight(p.r, p.owner, atoms); });
    }
    return pts;
  }

  /* Becke's cell function: a smooth switch that is 1 deep inside one atom's
     region and 0 inside another's, so the weights of all the atoms add to 1
     everywhere. */
  function beckeWeight(r, owner, atoms) {
    var n = atoms.length, P = new Array(n).fill(1);
    var dist = atoms.map(function (a) { return Math.sqrt(d2(r, a.R)); });
    for (var i = 0; i < n; i++) {
      for (var j = 0; j < n; j++) {
        if (i === j) continue;
        var Rij = Math.sqrt(d2(atoms[i].R, atoms[j].R));
        var mu = (dist[i] - dist[j]) / Rij;
        var f = mu;
        for (var k = 0; k < 3; k++) f = 1.5 * f - 0.5 * f * f * f;   // Becke's f3
        P[i] *= 0.5 * (1 - f);
      }
    }
    var tot = P.reduce(function (a, b) { return a + b; }, 0);
    return tot > 0 ? P[owner] / tot : 0;
  }

  /* Gauss-Legendre nodes and weights by Newton's method on the Legendre
     polynomial, with its three-term recurrence. */
  function gaussLegendre(n) {
    var x = new Array(n), w = new Array(n);
    for (var i = 0; i < n; i++) {
      var z = Math.cos(Math.PI * (i + 0.75) / (n + 0.5)), pp = 0;
      for (var it = 0; it < 100; it++) {
        var p0 = 1, p1 = z;
        for (var k = 2; k <= n; k++) {
          var p2 = ((2 * k - 1) * z * p1 - (k - 1) * p0) / k;
          p0 = p1; p1 = p2;
        }
        pp = n * (z * p1 - p0) / (z * z - 1);
        var dz = p1 / pp;
        z -= dz;
        if (Math.abs(dz) < 1e-15) break;
      }
      x[i] = z;
      w[i] = 2 / ((1 - z * z) * pp * pp);
    }
    return { x: x, w: w };
  }

  function basisAt(bs, r) {
    return bs.map(function (u) {
      var s = 0, dd = d2(r, u.R);
      for (var i = 0; i < u.a.length; i++) s += u.d[i] * Math.exp(-u.a[i] * dd);
      return s;
    });
  }

  /* Dirac's exchange energy density, which is what the uniform electron gas
     gives: e_x = -Cx rho^(4/3), with Cx = (3/4)(3/pi)^(1/3). Its functional
     derivative is the potential that goes into the Fock matrix. There is no
     correlation term here, so this is exchange-only LDA, the method Slater
     introduced in 1951 and the ancestor of every functional in use now. */
  var CX = 0.75 * Math.pow(3 / Math.PI, 1 / 3);

  function ldaExchange(pts, vals, P) {
    var n = P.length, ex = 0, V = zeros(n, n), ne = 0;
    for (var g = 0; g < pts.length; g++) {
      var chi = vals[g], rho = 0;
      for (var i = 0; i < n; i++) {
        for (var j = 0; j < n; j++) rho += P[i][j] * chi[i] * chi[j];
      }
      if (rho < 1e-14) continue;
      var w = pts[g].w;
      ne += w * rho;
      ex += -w * CX * Math.pow(rho, 4 / 3);
      var vx = -(4 / 3) * CX * Math.pow(rho, 1 / 3);
      for (i = 0; i < n; i++) {
        var t = w * vx * chi[i];
        for (var j2 = 0; j2 < n; j2++) V[i][j2] += t * chi[j2];
      }
    }
    return { ex: ex, V: V, electrons: ne };
  }

  /* ---- the self-consistent field ----

     The orbitals depend on the average field of all the electrons, and that field
     depends on the orbitals. So guess, solve, rebuild the field, solve again, and
     keep going until nothing changes. Each pass is a 'cycle'. The number of them
     is the headline of the lesson: a closed-shell molecule near its equilibrium
     takes a handful, and a stretched one takes many more or never converges at
     all, which is the first sign that the single-determinant picture is failing.

     method 'hf' uses exact exchange from the two-electron integrals.
     method 'lda' replaces it with the density functional above. */
  function solve(atoms, opts) {
    opts = opts || {};
    var method = opts.method || 'hf';
    var nelec = opts.electrons !== undefined ? opts.electrons :
                atoms.reduce(function (s, a) { return s + ZNUC[a.el]; }, 0) - (opts.charge || 0);
    if (nelec % 2) throw new Error('this solver does closed shells only, and ' + nelec + ' is odd');
    var nocc = nelec / 2;

    var I = integrals(atoms, opts.zeta), n = I.n;
    if (nocc > n) throw new Error(nelec + ' electrons will not fit in ' + n + ' orbitals');
    var X = orthogonaliser(I.S), Xt = transpose(X);

    var pts = null, vals = null;
    if (method === 'lda') {
      pts = grid(atoms, opts.nr, opts.nang);
      vals = pts.map(function (p) { return basisAt(I.basis, p.r); });
    }

    /* The Fock matrix of a given density, and the energy of that same density.
       Both are needed for every pass, and keeping them in one function is what
       lets the energy be reported for the density a pass produced rather than
       for the one it started from. Szabo and Ostlund's pseudocode reports the
       energy of the incoming density instead, which is cheaper by one Fock build
       and shifts the whole convergence trace back by one pass: its first entry
       is then the nuclear repulsion on its own, because the density starts at
       zero and a zero density has no energy. */
    function fockOf(P) {
      var F = zeros(n, n), i, j, k, l, xi = null;
      for (i = 0; i < n; i++) {
        for (j = 0; j < n; j++) {
          var g = 0;
          for (k = 0; k < n; k++) {
            for (l = 0; l < n; l++) g += P[k][l] * I.ee[((i * n + j) * n + l) * n + k];
          }
          F[i][j] = I.H[i][j] + g;
        }
      }
      if (method === 'hf') {
        for (i = 0; i < n; i++) {
          for (j = 0; j < n; j++) {
            var x = 0;
            for (k = 0; k < n; k++) {
              for (l = 0; l < n; l++) x += P[k][l] * I.ee[((i * n + k) * n + l) * n + j];
            }
            F[i][j] -= 0.5 * x;
          }
        }
      } else {
        xi = ldaExchange(pts, vals, P);
        for (i = 0; i < n; i++) for (j = 0; j < n; j++) F[i][j] += xi.V[i][j];
      }
      return { F: F, x: xi };
    }

    /* Hartree-Fock gets the energy from the half-sum of the core and Fock
       matrices, which double-counts the two-electron part exactly once and so
       corrects for it. With a functional that identity does not hold, because the
       exchange potential is not the derivative of a bilinear form, so the pieces
       are added up separately. */
    function energyOf(P, F, xi) {
      var i, j, k, l, E2;
      if (method === 'hf') {
        E2 = 0;
        for (i = 0; i < n; i++) for (j = 0; j < n; j++) E2 += 0.5 * P[i][j] * (I.H[i][j] + F[i][j]);
        return E2;
      }
      var ecore = 0, ej = 0;
      for (i = 0; i < n; i++) {
        for (j = 0; j < n; j++) {
          ecore += P[i][j] * I.H[i][j];
          for (k = 0; k < n; k++) {
            for (l = 0; l < n; l++) {
              ej += 0.5 * P[i][j] * P[k][l] * I.ee[((i * n + j) * n + l) * n + k];
            }
          }
        }
      }
      return ecore + ej + xi.ex;
    }

    function densityOf(C) {
      var Pn = zeros(n, n);
      for (var i = 0; i < n; i++) {
        for (var j = 0; j < n; j++) {
          var s = 0;
          for (var a = 0; a < nocc; a++) s += C[i][a] * C[j][a];
          Pn[i][j] = 2 * s;
        }
      }
      return Pn;
    }

    var P = zeros(n, n);                 // the density matrix, started at zero
    var trace = [], E = 0, last = 0, C = null, eps = null, conv = false;
    var maxIt = opts.maxIterations || 100;
    var tol = opts.tolerance || 1e-9;
    var mix = opts.mix === undefined ? 0 : opts.mix;
    var xinfo = null;

    for (var it = 0; it < maxIt; it++) {
      var fk = fockOf(P);
      var Fp = matMul(Xt, matMul(fk.F, X));
      var e = eigh(Fp);
      eps = e.vals;
      C = matMul(X, e.vecs);
      var Pnew = densityOf(C);

      var dP = 0;
      for (var i = 0; i < n; i++) {
        for (var j = 0; j < n; j++) dP = Math.max(dP, Math.abs(Pnew[i][j] - P[i][j]));
      }
      for (i = 0; i < n; i++) {
        for (j = 0; j < n; j++) P[i][j] = mix * P[i][j] + (1 - mix) * Pnew[i][j];
      }

      // the energy of the density this pass produced, which needs its own Fock build
      var fk2 = fockOf(P);
      xinfo = fk2.x;
      E = energyOf(P, fk2.F, fk2.x);
      trace.push(E + I.enuc);

      if (it > 0 && dP < tol && Math.abs(E - last) < tol) { conv = true; break; }
      last = E;
    }

    var homo = eps[nocc - 1], lumo = nocc < n ? eps[nocc] : null;
    return {
      method: method, atoms: atoms, basis: I.basis, n: n, electrons: nelec, occupied: nocc,
      energy: E + I.enuc, electronic: E, nuclear: I.enuc,
      cycles: trace.length, converged: conv, trace: trace,
      orbitals: eps, coefs: C, density: P, homo: homo, lumo: lumo,
      gap: lumo === null ? null : lumo - homo,
      S: I.S, H: I.H, fockLast: null,
      gridPoints: pts ? pts.length : 0,
      gridElectrons: xinfo ? xinfo.electrons : null,
      exchange: xinfo ? xinfo.ex : null
    };
  }

  /* An energy curve: the same molecule solved at a list of separations. This is
     what a quantum chemistry program spends its time on, and it is where the
     method's character shows. Hartree-Fock puts the minimum of H2 close to the
     measured bond length and then rises to the wrong number as the atoms separate,
     because one determinant cannot describe two atoms each keeping one electron. */
  function scan(el2, distances, opts) {
    opts = opts || {};
    return distances.map(function (R) {
      var atoms = [
        { el: el2[0], R: [0, 0, 0] },
        { el: el2[1], R: [0, 0, R] }
      ];
      var out;
      try { out = solve(atoms, opts); } catch (e) { return { R: R, error: e.message }; }
      return {
        R: R, energy: out.energy, cycles: out.cycles, converged: out.converged,
        homo: out.homo, lumo: out.lumo
      };
    });
  }

  /* A quadratic through the three lowest points of a scan, which gives the
     minimum and the curvature at it. The curvature is the force constant, and the
     force constant is what the balls-and-springs force field everywhere else on
     this site takes as a fitted parameter. */
  function minimumOf(curve) {
    var pts = curve.filter(function (p) { return p.energy !== undefined; });
    if (pts.length < 3) return null;
    var best = 0;
    pts.forEach(function (p, i) { if (p.energy < pts[best].energy) best = i; });
    if (best === 0 || best === pts.length - 1) return { edge: true, R: pts[best].R, energy: pts[best].energy };
    var a = pts[best - 1], b = pts[best], c = pts[best + 1];
    var d1 = (c.energy - a.energy) / (c.R - a.R);
    var d2v = 2 * ((c.energy - b.energy) / (c.R - b.R) - (b.energy - a.energy) / (b.R - a.R)) / (c.R - a.R);
    var R = b.R - d1 / d2v;
    var E = b.energy + d1 * (R - b.R) + 0.5 * d2v * (R - b.R) * (R - b.R);
    return { R: R, energy: E, curvature: d2v, edge: false };
  }

  var api = {
    solve: solve, scan: scan, minimumOf: minimumOf,
    integrals: integrals, grid: grid, basisFor: basisFor, basisAt: basisAt,
    eigh: eigh, erf: erf, F0: F0, gaussLegendre: gaussLegendre,
    BOHR: BOHR, HARTREE_KCAL: HARTREE_KCAL, HARTREE_EV: HARTREE_EV, CX: CX,
    ZNUC: ZNUC, ZETA: ZETA
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.SCF = api;
})(typeof window !== 'undefined' ? window : globalThis);
