/* chem.js - a small, readable cheminformatics engine.
   Parses SMILES, finds rings, perceives aromaticity, counts descriptors.
   No dependencies, no WebAssembly. Everything here is meant to be read by a student.
   Descriptor definitions follow the usual literature ones so the numbers can be
   checked against RDKit: TPSA is Ertl et al. 2000, H-bond counts are Lipinski's. */
(function (global) {
  'use strict';

  var WEIGHTS = {
    H: 1.008, He: 4.0026, Li: 6.94, Be: 9.0122, B: 10.81, C: 12.011, N: 14.007,
    O: 15.999, F: 18.998, Ne: 20.18, Na: 22.99, Mg: 24.305, Al: 26.982, Si: 28.085,
    P: 30.974, S: 32.06, Cl: 35.45, Ar: 39.948, K: 39.098, Ca: 40.078, Sc: 44.956,
    Ti: 47.867, V: 50.942, Cr: 51.996, Mn: 54.938, Fe: 55.845, Co: 58.933,
    Ni: 58.693, Cu: 63.546, Zn: 65.38, Ga: 69.723, Ge: 72.63, As: 74.922,
    Se: 78.971, Br: 79.904, Kr: 83.798, Rb: 85.468, Sr: 87.62, Y: 88.906,
    Zr: 91.224, Nb: 92.906, Mo: 95.95, Tc: 98, Ru: 101.07, Rh: 102.91, Pd: 106.42,
    Ag: 107.87, Cd: 112.41, In: 114.82, Sn: 118.71, Sb: 121.76, Te: 127.6,
    I: 126.9, Xe: 131.29, Cs: 132.91, Ba: 137.33, La: 138.91, Ce: 140.12,
    Hf: 178.49, Ta: 180.95, W: 183.84, Re: 186.21, Os: 190.23, Ir: 192.22,
    Pt: 195.08, Au: 196.97, Hg: 200.59, Tl: 204.38, Pb: 207.2, Bi: 208.98,
    Th: 232.04, U: 238.03
  };

  /* Lowest valence that covers the bonds already drawn; the rest become hydrogens. */
  var VALENCE = {
    B: [3], C: [4], N: [3], O: [2], P: [3, 5], S: [2, 4, 6],
    F: [1], Cl: [1], Br: [1], I: [1], Si: [4], Se: [2, 4, 6], As: [3, 5], Te: [2]
  };

  var ORGANIC = { B: 1, C: 1, N: 1, O: 1, P: 1, S: 1, F: 1, Cl: 1, Br: 1, I: 1 };
  var AROMATIC_LOWER = { b: 'B', c: 'C', n: 'N', o: 'O', p: 'P', s: 'S', se: 'Se', as: 'As' };
  var HALOGENS = { F: 1, Cl: 1, Br: 1, I: 1 };

  function err(msg, pos) {
    var e = new Error(msg + (pos === undefined ? '' : ' at position ' + (pos + 1)));
    e.isChemError = true;
    return e;
  }

  // ---------------------------------------------------------------- parsing

  function parse(smiles) {
    var src = String(smiles == null ? '' : smiles).trim();
    if (!src) throw err('Nothing to parse. Type a SMILES string.');
    if (/\s/.test(src)) src = src.split(/\s+/)[0];

    var atoms = [], bonds = [];
    var ringOpen = {};     // ring-closure digit -> {atom, order, pos}
    var stack = [];        // branch points
    var prev = -1;
    var pending = null;    // bond symbol waiting for its second atom
    var i = 0;

    function addAtom(a) {
      a.index = atoms.length;
      a.nbrs = [];
      atoms.push(a);
      return a.index;
    }

    function bondOrderFor(symbol, a, b) {
      if (symbol === null) {
        if (atoms[a].writtenArom && atoms[b].writtenArom) return { order: 1, arom: true };
        return { order: 1, arom: false };
      }
      switch (symbol) {
        case '-': return { order: 1, arom: false };
        case '=': return { order: 2, arom: false };
        case '#': return { order: 3, arom: false };
        case '$': return { order: 4, arom: false };
        case ':': return { order: 1, arom: true };
        case '/': return { order: 1, arom: false, stereo: 1 };
        case '\\': return { order: 1, arom: false, stereo: -1 };
      }
      throw err('Unknown bond symbol "' + symbol + '"');
    }

    function connect(a, b, symbol, pos) {
      if (a === b) throw err('An atom cannot bond to itself', pos);
      for (var k = 0; k < bonds.length; k++) {
        if ((bonds[k].a === a && bonds[k].b === b) || (bonds[k].a === b && bonds[k].b === a)) {
          throw err('That bond is written twice', pos);
        }
      }
      var spec = bondOrderFor(symbol, a, b);
      var bd = {
        index: bonds.length, a: a, b: b,
        order: spec.order, arom: spec.arom, stereo: spec.stereo || 0, ring: false
      };
      bonds.push(bd);
      atoms[a].nbrs.push({ atom: b, bond: bd.index });
      atoms[b].nbrs.push({ atom: a, bond: bd.index });
      return bd;
    }

    function newAtom(el, writtenArom, charge, explicitH, isotope) {
      return {
        el: el, writtenArom: !!writtenArom, charge: charge || 0,
        explicitH: explicitH, isotope: isotope || 0,
        arom: !!writtenArom, nH: 0, bondSum: 0, rings: []
      };
    }

    while (i < src.length) {
      var c = src[i];

      if (c === '-' || c === '=' || c === '#' || c === '$' || c === ':' || c === '/' || c === '\\') {
        if (pending !== null) throw err('Two bond symbols in a row', i);
        pending = c; i++; continue;
      }
      if (c === '.') { prev = -1; pending = null; i++; continue; }
      if (c === '(') {
        if (prev < 0) throw err('A branch "(" needs an atom before it', i);
        stack.push(prev); i++; continue;
      }
      if (c === ')') {
        if (!stack.length) throw err('Unmatched ")"', i);
        prev = stack.pop(); i++; continue;
      }

      // ring-closure labels
      if (c >= '1' && c <= '9') { handleRing(parseInt(c, 10), i); i += 1; continue; }
      if (c === '%') {
        var two = src.substr(i + 1, 2);
        if (!/^\d\d$/.test(two)) throw err('"%" must be followed by two digits', i);
        handleRing(parseInt(two, 10), i); i += 3; continue;
      }

      // bracket atom
      if (c === '[') {
        var close = src.indexOf(']', i);
        if (close < 0) throw err('Unclosed "["', i);
        var body = src.slice(i + 1, close);
        var at = parseBracket(body, i);
        var idx = addAtom(at);
        if (prev >= 0) connect(prev, idx, pending, i);
        else if (pending !== null) throw err('A bond symbol with nothing before it', i);
        pending = null; prev = idx; i = close + 1; continue;
      }

      // two-letter organic atoms first
      var two2 = src.substr(i, 2);
      if (two2 === 'Cl' || two2 === 'Br') {
        var ix = addAtom(newAtom(two2, false, 0, null, 0));
        if (prev >= 0) connect(prev, ix, pending, i);
        pending = null; prev = ix; i += 2; continue;
      }
      if (two2 === 'se' || two2 === 'as') {
        var ixa = addAtom(newAtom(AROMATIC_LOWER[two2], true, 0, null, 0));
        if (prev >= 0) connect(prev, ixa, pending, i);
        pending = null; prev = ixa; i += 2; continue;
      }
      if (ORGANIC[c]) {
        var i1 = addAtom(newAtom(c, false, 0, null, 0));
        if (prev >= 0) connect(prev, i1, pending, i);
        pending = null; prev = i1; i += 1; continue;
      }
      if (AROMATIC_LOWER[c]) {
        var i2 = addAtom(newAtom(AROMATIC_LOWER[c], true, 0, null, 0));
        if (prev >= 0) connect(prev, i2, pending, i);
        pending = null; prev = i2; i += 1; continue;
      }
      if (c === '*') {
        var i3 = addAtom(newAtom('*', false, 0, 0, 0));
        if (prev >= 0) connect(prev, i3, pending, i);
        pending = null; prev = i3; i += 1; continue;
      }
      throw err('I do not understand the character "' + c + '"', i);
    }

    if (stack.length) throw err('Unmatched "(" - a branch was never closed');
    for (var r in ringOpen) {
      if (ringOpen[r]) throw err('Ring label ' + r + ' was opened but never closed');
    }
    if (!atoms.length) throw err('No atoms found');

    function handleRing(num, pos) {
      if (prev < 0) throw err('A ring label needs an atom before it', pos);
      if (ringOpen[num]) {
        var open = ringOpen[num];
        ringOpen[num] = null;
        var sym = pending !== null ? pending : open.order;
        var bd = connect(open.atom, prev, sym, pos);
        bd.ring = true;
        pending = null;
      } else {
        ringOpen[num] = { atom: prev, order: pending };
        pending = null;
      }
    }

    function parseBracket(body, pos) {
      var m = body.match(/^(\d+)?([A-Za-z][a-z]?|\*)(.*)$/);
      if (!m) throw err('Cannot read the atom "[' + body + ']"', pos);
      var isotope = m[1] ? parseInt(m[1], 10) : 0;
      var sym = m[2];
      var rest = m[3] || '';
      var writtenArom = false, el = sym;
      if (AROMATIC_LOWER[sym]) { writtenArom = true; el = AROMATIC_LOWER[sym]; }
      else if (sym !== '*' && !/^[A-Z][a-z]?$/.test(sym)) throw err('Unknown element "' + sym + '"', pos);

      rest = rest.replace(/@+(TH|AL|SP|TB|OH)?\d*/g, '');  // drop stereo
      rest = rest.replace(/:\d+$/, '');                     // drop atom class

      var nH = 0;
      var hm = rest.match(/H(\d+)?/);
      if (hm) { nH = hm[1] ? parseInt(hm[1], 10) : 1; rest = rest.replace(/H(\d+)?/, ''); }

      var charge = 0;
      var cm = rest.match(/([+-])(\d+)?/);
      if (cm) {
        var mult = rest.match(/^\++$/) ? rest.length : (rest.match(/^-+$/) ? rest.length : 0);
        if (mult) charge = (cm[1] === '+' ? 1 : -1) * mult;
        else charge = (cm[1] === '+' ? 1 : -1) * (cm[2] ? parseInt(cm[2], 10) : 1);
      }
      return newAtom(el, writtenArom, charge, nH, isotope);
    }

    var mol = { atoms: atoms, bonds: bonds, smiles: src };
    normalizeNitro(mol);
    finishValences(mol);
    findRings(mol);
    perceiveAromatic(mol);
    demoteStrayAromaticBonds(mol);
    return mol;
  }

  /* A nitro group is often written N(=O)=O, which gives nitrogen five bonds.
     Rewrite it as [N+](=O)[O-], the form the polar-surface-area table expects. */
  function normalizeNitro(mol) {
    mol.atoms.forEach(function (a) {
      if (a.el !== 'N' || a.charge !== 0 || a.nbrs.length !== 3) return;
      var dblO = a.nbrs.filter(function (nb) {
        var o = mol.atoms[nb.atom];
        return o.el === 'O' && o.nbrs.length === 1 && mol.bonds[nb.bond].order === 2;
      });
      if (dblO.length !== 2) return;
      a.charge = 1;
      var nb = dblO[1];
      mol.bonds[nb.bond].order = 1;
      mol.atoms[nb.atom].charge = -1;
    });
  }

  /* SMILES says a bond between two lowercase atoms is aromatic by default, so
     biphenyl written c1ccccc1c2ccccc2 looks fully aromatic. Any such bond that
     turns out not to lie inside an aromatic ring is really a single bond. */
  function demoteStrayAromaticBonds(mol) {
    mol.bonds.forEach(function (bd) {
      if (bd.arom && !bd.aromRing) { bd.arom = false; bd.order = Math.max(1, bd.order); }
    });
  }

  /* Hydrogens: atoms written in brackets say how many they have; organic-subset
     atoms get however many the lowest sufficient valence allows. Lowercase
     aromatic B/C/N/P spend one valence on the shared pi system. */
  function finishValences(mol) {
    mol.atoms.forEach(function (a) {
      var sum = 0, hasTriple = false;
      a.nbrs.forEach(function (nb) {
        var bd = mol.bonds[nb.bond];
        sum += bd.arom ? 1 : bd.order;
        if (bd.order === 3) hasTriple = true;
      });
      a.sigma = a.nbrs.length;
      a.hasTriple = hasTriple;
      a.bondSum = sum;
      if (a.writtenArom && (a.el === 'B' || a.el === 'C' || a.el === 'N' || a.el === 'P')) sum += 1;

      if (a.explicitH !== null && a.explicitH !== undefined) {
        a.nH = a.explicitH;
        return;
      }
      var vals = VALENCE[a.el];
      if (!vals) { a.nH = 0; return; }
      if ((a.el === 'N' || a.el === 'P') && a.charge === 1) vals = [4];
      else if ((a.el === 'N' || a.el === 'P') && a.charge === -1) vals = [2];
      else if ((a.el === 'O' || a.el === 'S') && a.charge === -1) vals = [1];
      else if ((a.el === 'O' || a.el === 'S') && a.charge === 1) vals = [3];
      else if (a.el === 'C' && a.charge !== 0) vals = [3];
      else if (a.el === 'B' && a.charge === -1) vals = [4];
      var target = null;
      for (var k = 0; k < vals.length; k++) { if (vals[k] >= sum) { target = vals[k]; break; } }
      if (target === null) target = vals[vals.length - 1];
      a.nH = Math.max(0, target - sum);
    });
  }

  // ------------------------------------------------------------------ rings

  function components(mol) {
    var seen = new Array(mol.atoms.length).fill(-1), n = 0;
    for (var s = 0; s < mol.atoms.length; s++) {
      if (seen[s] >= 0) continue;
      var q = [s]; seen[s] = n;
      while (q.length) {
        var v = q.pop();
        mol.atoms[v].nbrs.forEach(function (nb) {
          if (seen[nb.atom] < 0) { seen[nb.atom] = n; q.push(nb.atom); }
        });
      }
      n++;
    }
    mol.componentOf = seen;
    return n;
  }

  /* Ring bonds are the bonds that are not bridges. For each one we take the
     shortest cycle through it, then keep an independent set of those cycles
     (a cycle basis) so the ring count matches bonds - atoms + components. */
  function findRings(mol) {
    var nComp = components(mol);
    mol.ringCount = mol.bonds.length - mol.atoms.length + nComp;
    mol.rings = [];
    if (mol.ringCount <= 0) {
      mol.bonds.forEach(function (b) { b.ring = false; });
      return;
    }

    var disc = new Array(mol.atoms.length).fill(-1);
    var low = new Array(mol.atoms.length).fill(0);
    var timer = 0, isBridge = new Array(mol.bonds.length).fill(false);

    for (var root = 0; root < mol.atoms.length; root++) {
      if (disc[root] >= 0) continue;
      var stack = [{ v: root, parentBond: -1, k: 0 }];
      disc[root] = low[root] = timer++;
      while (stack.length) {
        var fr = stack[stack.length - 1];
        var nbrs = mol.atoms[fr.v].nbrs;
        if (fr.k < nbrs.length) {
          var nb = nbrs[fr.k++];
          if (nb.bond === fr.parentBond) continue;
          if (disc[nb.atom] < 0) {
            disc[nb.atom] = low[nb.atom] = timer++;
            stack.push({ v: nb.atom, parentBond: nb.bond, k: 0 });
          } else {
            low[fr.v] = Math.min(low[fr.v], disc[nb.atom]);
          }
        } else {
          stack.pop();
          if (stack.length) {
            var par = stack[stack.length - 1];
            low[par.v] = Math.min(low[par.v], low[fr.v]);
            if (low[fr.v] > disc[par.v]) isBridge[fr.parentBond] = true;
          }
        }
      }
    }
    mol.bonds.forEach(function (b, i) { b.ring = !isBridge[i]; });

    // shortest cycle through each ring bond
    var cands = [], seenKey = {};
    mol.bonds.forEach(function (bd) {
      if (!bd.ring) return;
      var path = shortestPath(mol, bd.a, bd.b, bd.index);
      if (!path) return;
      var key = path.slice().sort(function (x, y) { return x - y; }).join(',');
      if (seenKey[key]) return;
      seenKey[key] = true;
      cands.push(path);
    });
    cands.sort(function (p, q) { return p.length - q.length; });

    // keep independent cycles (Gaussian elimination over bond sets, mod 2)
    var basis = [], kept = [];
    for (var ci = 0; ci < cands.length && kept.length < mol.ringCount; ci++) {
      var vec = bondVector(mol, cands[ci]);
      var reduced = vec.slice();
      for (var bi = 0; bi < basis.length; bi++) {
        var pivot = basis[bi].pivot;
        if (reduced[pivot]) {
          for (var t = 0; t < reduced.length; t++) reduced[t] ^= basis[bi].vec[t];
        }
      }
      var p = reduced.indexOf(1);
      if (p < 0) continue;
      basis.push({ pivot: p, vec: reduced });
      kept.push(cands[ci]);
    }

    kept.forEach(function (path, n) {
      var ring = { atoms: path, size: path.length, arom: false, index: n, bonds: ringBondList(mol, path) };
      mol.rings.push(ring);
      path.forEach(function (ai) { mol.atoms[ai].rings.push(n); });
    });
  }

  function shortestPath(mol, from, to, banBond) {
    var prev = new Array(mol.atoms.length).fill(-1);
    var seen = new Array(mol.atoms.length).fill(false);
    var q = [from]; seen[from] = true;
    while (q.length) {
      var v = q.shift();
      if (v === to) break;
      for (var i = 0; i < mol.atoms[v].nbrs.length; i++) {
        var nb = mol.atoms[v].nbrs[i];
        if (nb.bond === banBond) continue;
        if (seen[nb.atom]) continue;
        seen[nb.atom] = true; prev[nb.atom] = v; q.push(nb.atom);
      }
    }
    if (!seen[to]) return null;
    var path = [to], cur = to;
    while (cur !== from) { cur = prev[cur]; if (cur < 0) return null; path.push(cur); }
    return path;
  }

  function ringBondList(mol, path) {
    var out = [];
    for (var i = 0; i < path.length; i++) {
      var a = path[i], b = path[(i + 1) % path.length];
      var bd = bondBetween(mol, a, b);
      if (bd) out.push(bd.index);
    }
    return out;
  }

  function bondBetween(mol, a, b) {
    var nbrs = mol.atoms[a].nbrs;
    for (var i = 0; i < nbrs.length; i++) if (nbrs[i].atom === b) return mol.bonds[nbrs[i].bond];
    return null;
  }

  function bondVector(mol, path) {
    var v = new Array(mol.bonds.length).fill(0);
    ringBondList(mol, path).forEach(function (bi) { v[bi] = 1; });
    return v;
  }

  // ------------------------------------------------------------ aromaticity

  /* Rings written in lowercase are aromatic already. For rings drawn with
     alternating single and double bonds we count pi electrons and apply
     Huckel's rule: a planar ring of 5 or 6 atoms with 6 pi electrons. */
  function perceiveAromatic(mol) {
    mol.rings.forEach(function (ring) {
      ring.arom = ring.atoms.every(function (ai) { return mol.atoms[ai].writtenArom; });
    });

    for (var pass = 0; pass < 4; pass++) {
      var changed = false;
      mol.rings.forEach(function (ring) {
        if (ring.arom || ring.size < 5 || ring.size > 6) return;
        var inRing = {};
        ring.atoms.forEach(function (ai) { inRing[ai] = true; });
        var pi = 0, ok = true;
        ring.atoms.forEach(function (ai) {
          if (!ok) return;
          var a = mol.atoms[ai];
          if (a.hasTriple) { ok = false; return; }
          var ringDouble = false, exoDouble = null;
          a.nbrs.forEach(function (nb) {
            var bd = mol.bonds[nb.bond];
            if (bd.order !== 2) return;
            if (inRing[nb.atom]) ringDouble = true;
            else exoDouble = mol.atoms[nb.atom];
          });
          if (ringDouble) { pi += 1; return; }
          if (exoDouble) { pi += 0; return; }        // C=O and friends donate none
          if ((a.el === 'N' || a.el === 'P') && a.charge === 0 && a.sigma + a.nH >= 3) { pi += 2; return; }
          if ((a.el === 'O' || a.el === 'S' || a.el === 'Se') && a.charge === 0) { pi += 2; return; }
          if (a.el === 'C' && a.charge === -1) { pi += 2; return; }
          if (a.el === 'N' && a.charge === 1 && a.sigma + a.nH >= 3) { pi += 2; return; }
          ok = false;
        });
        if (ok && pi === 6) { ring.arom = true; changed = true; }
      });
      if (!changed) break;
    }

    mol.atoms.forEach(function (a) { if (!a.writtenArom) a.arom = false; });
    mol.rings.forEach(function (ring) {
      if (!ring.arom) return;
      ring.atoms.forEach(function (ai) { mol.atoms[ai].arom = true; });
      ring.bonds.forEach(function (bi) { mol.bonds[bi].aromRing = true; });
    });
    mol.aromaticRingCount = mol.rings.filter(function (r) { return r.arom; }).length;
  }

  // ------------------------------------------------------------------- TPSA

  /* Topological polar surface area, Ertl, Rohde and Selzer, J. Med. Chem. 43 (2000)
     3714. Nitrogen and oxygen only, which is what most software reports by default. */
  function tpsaAtom(mol, a) {
    var h = a.nH, q = a.charge, deg = a.sigma;
    var inSmallRing = a.rings.some(function (ri) { return mol.rings[ri].size === 3; });
    var dbl = 0, trp = 0, aromBonds = 0, singleBonds = 0;
    a.nbrs.forEach(function (nb) {
      var bd = mol.bonds[nb.bond];
      if (bd.arom || bd.aromRing) aromBonds++;
      else if (bd.order === 2) dbl++;
      else if (bd.order === 3) trp++;
      else singleBonds++;
    });

    if (a.el === 'N') {
      if (a.arom) {
        if (q === 1) { if (h === 1) return 14.14; return deg === 3 ? 4.1 : 4.41; }
        if (h === 1) return 15.79;
        if (dbl === 1 && aromBonds === 2) return 8.39;
        if (deg === 3) return aromBonds === 3 ? 4.41 : 4.93;
        return 12.89;
      }
      if (q === 1) {
        if (h === 0) { if (trp === 1) return 4.36; if (dbl === 1) return 3.01; return 0.0; }
        if (h === 1) { if (dbl === 1) return 13.97; return 4.44; }
        if (h === 2) { if (dbl === 1) return 25.59; return 16.61; }
        return 27.64;
      }
      if (h === 0) {
        if (trp === 1) return dbl === 1 ? 13.6 : 23.79;
        if (dbl === 1) return deg === 3 ? 11.68 : 12.36;
        return inSmallRing ? 3.01 : 3.24;
      }
      if (h === 1) {
        if (dbl === 1) return 23.85;
        return inSmallRing ? 21.94 : 12.03;
      }
      if (h === 2) return 26.02;
      return 27.64;
    }

    if (a.el === 'O') {
      if (a.arom) return 13.14;
      if (q === -1) return 23.06;
      if (h === 1) return 20.23;
      if (dbl === 1) return 17.07;
      return inSmallRing ? 12.53 : 9.23;
    }
    return 0;
  }

  // ------------------------------------------------------------- descriptors

  /* Turning one of these ends does not change the shape of the molecule: a lone
     atom, or a symmetric cap such as CF3, CCl3, CBr3 or tert-butyl. */
  function blockedEnd(mol, a) {
    if (a.nbrs.length < 2) return true;
    if (a.el !== 'C') return false;
    var f = 0, cl = 0, br = 0, me = 0;
    a.nbrs.forEach(function (nb) {
      var o = mol.atoms[nb.atom];
      if (o.el === 'F') f++;
      else if (o.el === 'Cl') cl++;
      else if (o.el === 'Br') br++;
      else if (o.el === 'C' && o.nbrs.length === 1 && o.nH === 3) me++;
    });
    return f >= 3 || cl >= 3 || br >= 3 || me >= 3;
  }

  /* Amide, ester, carbamate and thioester bonds barely rotate, because the
     carbonyl and the lone pair share a pi system. */
  function amideLike(mol, bd) {
    for (var side = 0; side < 2; side++) {
      var c = mol.atoms[side ? bd.b : bd.a];
      var x = mol.atoms[side ? bd.a : bd.b];
      if (c.el !== 'C' || c.nbrs.length !== 3) continue;
      var carbonyl = c.nbrs.some(function (nb) {
        var o = mol.atoms[nb.atom];
        return mol.bonds[nb.bond].order === 2 && (o.el === 'N' || o.el === 'O' || o.el === 'S');
      });
      if (!carbonyl) continue;
      if ((x.el === 'N' || x.el === 'O' || x.el === 'S') && x.nbrs.length > 1) return true;
    }
    return false;
  }

  function descriptors(mol) {
    var atoms = mol.atoms, bonds = mol.bonds;
    var mw = 0, heavy = 0, nC = 0, nN = 0, nO = 0, nHal = 0, nH = 0;
    var aromAtoms = 0, csp3 = 0, charge = 0, tpsa = 0, hbd = 0, hetero = 0;

    atoms.forEach(function (a) {
      var w = WEIGHTS[a.el];
      mw += (w === undefined ? 0 : w) + a.nH * WEIGHTS.H;
      heavy++;
      nH += a.nH;
      charge += a.charge;
      if (a.arom) aromAtoms++;
      if (a.el === 'C') {
        nC++;
        var hasMultiple = a.nbrs.some(function (nb) { return mol.bonds[nb.bond].order >= 2; });
        if (!a.arom && !hasMultiple) csp3++;
      } else if (a.el === 'N') { nN++; hetero++; }
      else if (a.el === 'O') { nO++; hetero++; }
      else if (HALOGENS[a.el]) { nHal++; hetero++; }
      else if (a.el !== 'H') hetero++;

      if (a.el === 'N' || a.el === 'O') {
        tpsa += tpsaAtom(mol, a);
        if (a.nH > 0) hbd += 1;   // Lipinski counts donor atoms, not donor hydrogens
      }
    });

    var rot = 0;
    bonds.forEach(function (bd) {
      if (bd.ring || bd.arom || bd.aromRing) return;
      if (bd.order !== 1) return;
      var A = atoms[bd.a], B = atoms[bd.b];
      if (A.hasTriple || B.hasTriple) return;
      if (blockedEnd(mol, A) || blockedEnd(mol, B)) return;
      if (amideLike(mol, bd)) return;
      rot++;
    });

    return {
      formula: formula(mol),
      mw: mw,
      heavyAtoms: heavy,
      numH: nH,
      carbons: nC,
      nitrogens: nN,
      oxygens: nO,
      halogens: nHal,
      heteroatoms: hetero,
      rings: mol.ringCount,
      aromaticRings: mol.aromaticRingCount,
      aromaticFraction: heavy ? aromAtoms / heavy : 0,
      fractionCsp3: nC ? csp3 / nC : 0,
      rotatableBonds: rot,
      hbd: hbd,
      hba: nN + nO,
      tpsa: tpsa,
      charge: charge,
      fragments: new Set(mol.componentOf).size
    };
  }

  function formula(mol) {
    var counts = {}, hs = 0;
    mol.atoms.forEach(function (a) {
      counts[a.el] = (counts[a.el] || 0) + 1;
      hs += a.nH;
    });
    if (hs) counts.H = (counts.H || 0) + hs;
    var out = '';
    ['C', 'H'].forEach(function (el) {
      if (counts[el]) { out += el + (counts[el] > 1 ? counts[el] : ''); delete counts[el]; }
    });
    Object.keys(counts).sort().forEach(function (el) {
      out += el + (counts[el] > 1 ? counts[el] : '');
    });
    var q = mol.atoms.reduce(function (s, a) { return s + a.charge; }, 0);
    if (q) out += q > 0 ? '+'.repeat(Math.min(q, 3)) : '-'.repeat(Math.min(-q, 3));
    return out;
  }

  function analyze(smiles) {
    var mol = parse(smiles);
    return { mol: mol, desc: descriptors(mol) };
  }

  /* What each descriptor means, for the tables and tooltips in the app. */
  var DESCRIPTOR_INFO = [
    { key: 'mw', label: 'Molecular weight', unit: 'g/mol', dp: 2,
      blurb: 'Sum of atomic weights, hydrogens included.' },
    { key: 'heavyAtoms', label: 'Heavy atoms', unit: '', dp: 0,
      blurb: 'Every atom except hydrogen. A rough size measure.' },
    { key: 'carbons', label: 'Carbon atoms', unit: '', dp: 0,
      blurb: 'Carbon skeleton size. More carbon usually means less water-soluble.' },
    { key: 'heteroatoms', label: 'Heteroatoms', unit: '', dp: 0,
      blurb: 'Everything that is not carbon or hydrogen.' },
    { key: 'rings', label: 'Rings', unit: '', dp: 0,
      blurb: 'Bonds minus atoms plus fragments, the number of independent cycles.' },
    { key: 'aromaticRings', label: 'Aromatic rings', unit: '', dp: 0,
      blurb: 'Rings with 6 pi electrons in a flat cycle, benzene being the classic one.' },
    { key: 'aromaticFraction', label: 'Aromatic fraction', unit: '', dp: 3,
      blurb: 'Share of heavy atoms sitting in an aromatic ring. Flat molecules stack and resist dissolving.' },
    { key: 'fractionCsp3', label: 'Fraction sp3 carbon', unit: '', dp: 3,
      blurb: 'Share of carbons with only single bonds, a measure of three-dimensionality.' },
    { key: 'rotatableBonds', label: 'Rotatable bonds', unit: '', dp: 0,
      blurb: 'Single, non-ring bonds between two non-terminal atoms. Molecular flexibility.' },
    { key: 'hbd', label: 'H-bond donors', unit: '', dp: 0,
      blurb: 'Hydrogens attached to N or O, the ones that can be donated to water.' },
    { key: 'hba', label: 'H-bond acceptors', unit: '', dp: 0,
      blurb: 'Count of N and O atoms, which carry lone pairs water can grab.' },
    { key: 'tpsa', label: 'Polar surface area', unit: 'A^2', dp: 2,
      blurb: 'Surface area contributed by N and O, from a fragment table (Ertl 2000).' },
    { key: 'halogens', label: 'Halogens', unit: '', dp: 0,
      blurb: 'F, Cl, Br and I. Heavy and greasy; often bad news for solubility.' },
    { key: 'charge', label: 'Formal charge', unit: '', dp: 0,
      blurb: 'Net charge written in the structure. Ions dissolve far better than neutral molecules.' }
  ];

  var api = {
    parse: parse,
    analyze: analyze,
    descriptors: descriptors,
    formula: formula,
    bondBetween: bondBetween,
    DESCRIPTOR_INFO: DESCRIPTOR_INFO,
    WEIGHTS: WEIGHTS
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.Chem = api;
})(typeof window !== 'undefined' ? window : globalThis);
