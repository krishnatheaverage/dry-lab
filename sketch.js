/* sketch.js - a click-to-draw structure editor.

   The editor keeps its own small graph of atoms and bonds and writes it out as
   SMILES. That string is the only thing that leaves this file, so a drawn molecule
   and a typed one go down exactly the same path afterwards: Chem.parse reads it,
   Chem.descriptors measures it, Depict.draw redraws it.

   The valence table below is copied from chem.js on purpose. The two have to agree
   about how many hydrogens an atom carries, or the bracket atoms this file writes
   would come back from the parser with a different hydrogen count than the one shown
   on the canvas. */
(function (global) {
  'use strict';

  var BOND_LEN = 46;        // px between two bonded atoms
  var HIT_ATOM = 15;        // px, how close a click counts as hitting an atom
  var HIT_BOND = 9;         // px, perpendicular distance to a bond
  var DRAG_MIN = 9;         // px of movement before a click becomes a drag

  var ORGANIC = { B: 1, C: 1, N: 1, O: 1, P: 1, S: 1, F: 1, Cl: 1, Br: 1, I: 1 };

  var VALENCE = {
    B: [3], C: [4], N: [3], O: [2], P: [3, 5], S: [2, 4, 6],
    F: [1], Cl: [1], Br: [1], I: [1], Si: [4], Se: [2, 4, 6]
  };

  var ELEMENT_VAR = {
    O: '--el-o', N: '--el-n', S: '--el-s', Se: '--el-s', P: '--el-p',
    F: '--el-hal', Cl: '--el-hal', Br: '--el-hal', I: '--el-hal',
    B: '--el-other', Si: '--el-other'
  };

  var HALOGEN = { F: 1, Cl: 1, Br: 1, I: 1 };

  function pickValence(vals, bondSum) {
    for (var k = 0; k < vals.length; k++) {
      if (vals[k] >= bondSum) return vals[k];
    }
    return vals[vals.length - 1];
  }

  /* How many hydrogens an atom carries. For neutral atoms this is the rule chem.js
     uses in finishValences. A charge moves the target valence by one in the
     direction the element allows, which covers the ions a student can draw here:
     ammonium, a carboxylate oxygen, a chloride. */
  function implicitH(el, charge, bondSum) {
    var vals = VALENCE[el];
    if (!vals) return 0;
    if (charge !== 0) {
      var base;
      if (el === 'C' || el === 'Si') base = 4 - Math.abs(charge);
      else if (el === 'B') base = 3 - charge;
      else if (el === 'N' || el === 'P') base = 3 + charge;
      else if (el === 'O' || el === 'S' || el === 'Se') base = 2 + charge;
      else if (HALOGEN[el]) base = 1 + charge;
      else return 0;
      return Math.max(0, base - bondSum);
    }
    return Math.max(0, pickValence(vals, bondSum) - bondSum);
  }

  /* What chem.js will work out for a lowercase aromatic atom written bare, with no
     brackets. Where this disagrees with the drawing, the writer spells the atom out
     in brackets instead, so pyrrole comes back as [nH] and not n. */
  function aromaticBareH(el, charge, sumCountingAromaticAsSingle) {
    var vals = VALENCE[el];
    if (!vals) return 0;
    var sum = sumCountingAromaticAsSingle;
    if (el === 'B' || el === 'C' || el === 'N' || el === 'P') sum += 1;
    if ((el === 'N' || el === 'P') && charge === 1) vals = [4];
    else if ((el === 'N' || el === 'P') && charge === -1) vals = [2];
    else if ((el === 'O' || el === 'S') && charge === -1) vals = [1];
    else if ((el === 'O' || el === 'S') && charge === 1) vals = [3];
    else if (el === 'C' && charge !== 0) vals = [3];
    else if (el === 'B' && charge === -1) vals = [4];
    return Math.max(0, pickValence(vals, sum) - sum);
  }

  function maxValence(el, charge) {
    var vals = VALENCE[el];
    if (!vals) return 99;
    if (charge === 0) return vals[vals.length - 1];
    if (el === 'C' || el === 'Si') return 4 - Math.abs(charge);
    if (el === 'B') return 3 - charge;
    if (el === 'N' || el === 'P') return (el === 'P' && charge > 0) ? 5 : 3 + charge;
    if (el === 'O' || el === 'S' || el === 'Se') {
      return (el !== 'O' && charge > 0) ? vals[vals.length - 1] : 2 + charge;
    }
    if (HALOGEN[el]) return 1 + charge;
    return vals[vals.length - 1];
  }

  // ------------------------------------------------------------ graph helpers

  function emptyGraph() { return { atoms: [], bonds: [] }; }

  function cloneGraph(g) {
    return {
      atoms: g.atoms.map(function (a) { return { el: a.el, charge: a.charge, x: a.x, y: a.y }; }),
      bonds: g.bonds.map(function (b) { return { a: b.a, b: b.b, order: b.order }; })
    };
  }

  function neighbourList(g) {
    var nb = g.atoms.map(function () { return []; });
    g.bonds.forEach(function (bd, k) {
      nb[bd.a].push({ atom: bd.b, bond: k });
      nb[bd.b].push({ atom: bd.a, bond: k });
    });
    return nb;
  }

  function bondSumAt(g, i) {
    var s = 0;
    g.bonds.forEach(function (bd) {
      if (bd.a === i || bd.b === i) s += bd.order;
    });
    return s;
  }

  function findBond(g, a, b) {
    for (var k = 0; k < g.bonds.length; k++) {
      var bd = g.bonds[k];
      if ((bd.a === a && bd.b === b) || (bd.a === b && bd.b === a)) return k;
    }
    return -1;
  }

  // --------------------------------------------------------- the SMILES writer

  var AROMATIC_LOWER = { B: 'b', C: 'c', N: 'n', O: 'o', P: 'p', S: 's', Se: 'se', As: 'as' };

  /* Every cycle of six atoms or fewer, found as the shortest way back to the start
     of each bond. Enough for the rings a student will draw, and the only sizes the
     aromaticity test below accepts anyway. */
  function smallRings(g) {
    var adj = neighbourList(g);
    var seen = {}, rings = [];
    g.bonds.forEach(function (bd, k) {
      var dist = {}, prev = {}, queue = [bd.a];
      dist[bd.a] = 0; prev[bd.a] = -1;
      while (queue.length) {
        var v = queue.shift();
        if (dist[v] >= 6) continue;
        adj[v].forEach(function (e) {
          if (e.bond === k) return;
          if (dist[e.atom] !== undefined) return;
          dist[e.atom] = dist[v] + 1;
          prev[e.atom] = v;
          queue.push(e.atom);
        });
      }
      if (dist[bd.b] === undefined) return;
      var size = dist[bd.b] + 1;
      if (size < 3 || size > 6) return;
      var cycle = [], cur = bd.b;
      while (cur !== -1) { cycle.push(cur); cur = prev[cur]; }
      var id = cycle.slice().sort(function (x, y) { return x - y; }).join(',');
      if (!seen[id]) { seen[id] = true; rings.push(cycle); }
    });
    return rings;
  }

  /* Huckel's rule on a drawn Kekule structure: six pi electrons round a five or six
     membered ring. This follows chem.js's own test, with one difference that matters
     for fused systems. A double bond leaving the ring counts for nothing when it ends
     on something like an oxygen, but it still counts one when it ends on an atom in
     another ring, because that is the shared bond of a fused aromatic such as
     naphthalene, which chem.js alone reads as non-aromatic. */
  function aromaticRings(g) {
    var rings = smallRings(g);
    var adj = neighbourList(g);
    var bondInRing = g.bonds.map(function () { return false; });
    rings.forEach(function (r) {
      for (var k = 0; k < r.length; k++) {
        var bi = findBond(g, r[k], r[(k + 1) % r.length]);
        if (bi >= 0) bondInRing[bi] = true;
      }
    });

    var out = [];
    rings.forEach(function (ring) {
      if (ring.length < 5 || ring.length > 6) return;
      var inRing = {};
      ring.forEach(function (i) { inRing[i] = true; });
      var pi = 0, ok = true;
      ring.forEach(function (i) {
        if (!ok) return;
        var a = g.atoms[i], q = a.charge || 0;
        var ringDouble = false, exoBond = -1, triple = false;
        adj[i].forEach(function (e) {
          var ord = g.bonds[e.bond].order;
          if (ord === 3) triple = true;
          if (ord !== 2) return;
          if (inRing[e.atom]) ringDouble = true;
          else exoBond = e.bond;
        });
        if (triple) { ok = false; return; }
        if (ringDouble) { pi += 1; return; }
        // the shared bond of a fused system lies on another ring and still counts;
        // a double bond hanging off the ring, like C=O, counts for nothing
        if (exoBond >= 0) { pi += bondInRing[exoBond] ? 1 : 0; return; }
        var sigma = adj[i].length;
        var nH = implicitH(a.el, q, bondSumAt(g, i));
        if ((a.el === 'N' || a.el === 'P') && q === 0 && sigma + nH >= 3) { pi += 2; return; }
        if ((a.el === 'O' || a.el === 'S' || a.el === 'Se') && q === 0) { pi += 2; return; }
        if (a.el === 'C' && q === -1) { pi += 2; return; }
        if (a.el === 'N' && q === 1 && sigma + nH >= 3) { pi += 2; return; }
        ok = false;
      });
      if (ok && pi === 6) out.push(ring);
    });
    return out;
  }

  /* Which atoms sit in an aromatic ring, and which bonds run round one. A bond
     joining two aromatic rings, as in biphenyl, is not itself aromatic. */
  function aromaticFlags(g) {
    var rings = aromaticRings(g);
    var atomArom = g.atoms.map(function () { return false; });
    var bondArom = g.bonds.map(function () { return false; });
    rings.forEach(function (ring) {
      ring.forEach(function (i) { atomArom[i] = true; });
      for (var k = 0; k < ring.length; k++) {
        var bi = findBond(g, ring[k], ring[(k + 1) % ring.length]);
        if (bi >= 0) bondArom[bi] = true;
      }
    });
    return { atom: atomArom, bond: bondArom };
  }

  function chargeSuffix(q) {
    if (q > 0) return q === 1 ? '+' : '+' + q;
    if (q < 0) return q === -1 ? '-' : '-' + (-q);
    return '';
  }

  function atomToken(g, i, flags) {
    var a = g.atoms[i], q = a.charge || 0;
    var kekuleSum = bondSumAt(g, i);
    var trueH = implicitH(a.el, q, kekuleSum);

    if (flags.atom[i] && AROMATIC_LOWER[a.el]) {
      var lower = AROMATIC_LOWER[a.el];
      var singleSum = 0;
      g.bonds.forEach(function (bd, k) {
        if (bd.a !== i && bd.b !== i) return;
        singleSum += flags.bond[k] ? 1 : bd.order;
      });
      if (q === 0 && aromaticBareH(a.el, q, singleSum) === trueH) return lower;
      return '[' + lower + (trueH === 1 ? 'H' : trueH > 1 ? 'H' + trueH : '') + chargeSuffix(q) + ']';
    }

    if (ORGANIC[a.el] === 1 && q === 0) return a.el;
    return '[' + a.el + (trueH === 1 ? 'H' : trueH > 1 ? 'H' + trueH : '') + chargeSuffix(q) + ']';
  }

  function bondSymbol(g, k, flags) {
    if (flags.bond[k]) return '';                 // inside an aromatic ring
    var bd = g.bonds[k];
    if (bd.order === 2) return '=';
    if (bd.order === 3) return '#';
    // two aromatic atoms joined by a plain single bond, as in biphenyl, need to say so
    if (flags.atom[bd.a] && flags.atom[bd.b]) return '-';
    return '';
  }

  /* Depth-first walk. Tree edges become plain adjacency or branches in brackets,
     and the edges that close a cycle become a matching pair of digits. */
  function toSmiles(g) {
    var n = g.atoms.length;
    if (!n) return '';

    var flags = aromaticFlags(g);
    var adj = neighbourList(g);
    var parentBond = new Array(n).fill(-1);
    var visited = new Array(n).fill(false);
    var isRingBond = {};
    var ringAt = [];
    var i;
    for (i = 0; i < n; i++) ringAt.push([]);

    // Pass one: decide which bonds are tree edges and which close a ring.
    function classify(root) {
      var stack = [{ v: root, k: 0 }];
      visited[root] = true;
      while (stack.length) {
        var top = stack[stack.length - 1];
        if (top.k >= adj[top.v].length) { stack.pop(); continue; }
        var e = adj[top.v][top.k++];
        if (e.bond === parentBond[top.v]) continue;
        if (!visited[e.atom]) {
          visited[e.atom] = true;
          parentBond[e.atom] = e.bond;
          stack.push({ v: e.atom, k: 0 });
        } else if (!isRingBond[e.bond]) {
          isRingBond[e.bond] = true;
          ringAt[top.v].push(e.bond);
          ringAt[e.atom].push(e.bond);
        }
      }
    }

    // Pass two: write it out, handing digits to ring bonds as they come up.
    var openDigit = {};
    var digitTaken = {};

    function digitFor(bondIndex) {
      if (openDigit[bondIndex] !== undefined) {
        var d = openDigit[bondIndex];
        delete openDigit[bondIndex];
        delete digitTaken[d];
        return { digit: d, opening: false };
      }
      var k = 1;
      while (digitTaken[k]) k++;
      digitTaken[k] = true;
      openDigit[bondIndex] = k;
      return { digit: k, opening: true };
    }

    var out = [];

    function write(v, fromBond) {
      out.push(atomToken(g, v, flags));
      ringAt[v].forEach(function (bi) {
        var r = digitFor(bi);
        var label = r.digit > 9 ? '%' + r.digit : String(r.digit);
        out.push((r.opening ? bondSymbol(g, bi, flags) : '') + label);
      });
      var kids = adj[v].filter(function (e) {
        return e.bond !== fromBond && !isRingBond[e.bond] && parentBond[e.atom] === e.bond;
      });
      kids.forEach(function (e, idx) {
        var last = idx === kids.length - 1;
        if (!last) out.push('(');
        out.push(bondSymbol(g, e.bond, flags));
        write(e.atom, e.bond);
        if (!last) out.push(')');
      });
    }

    // A disconnected drawing is several fragments joined by full stops.
    var pieces = [];
    var done = new Array(n).fill(false);
    for (i = 0; i < n; i++) {
      if (done[i]) continue;
      // collect this fragment, then start from its least connected atom
      var members = [], queue = [i], seen = {};
      seen[i] = true;
      while (queue.length) {
        var v = queue.shift();
        members.push(v);
        adj[v].forEach(function (e) {
          if (!seen[e.atom]) { seen[e.atom] = true; queue.push(e.atom); }
        });
      }
      members.forEach(function (m) { done[m] = true; });
      var root = members[0];
      members.forEach(function (m) {
        if (adj[m].length < adj[root].length) root = m;
      });
      // the spanning tree has to be rooted where we start writing
      parentBond = new Array(n).fill(-1);
      visited = new Array(n).fill(false);
      isRingBond = {};
      for (var z = 0; z < n; z++) ringAt[z] = [];
      members.forEach(function (m) { visited[m] = false; });
      classify(root);
      out = [];
      write(root, -1);
      pieces.push(out.join(''));
    }
    return pieces.join('.');
  }

  /* A ring written in lowercase carries no single or double bonds, so to draw it we
     have to put them back. Every aromatic atom that is short one bond takes exactly
     one double bond, which is a perfect matching on the aromatic bonds. Molecules at
     this size are small enough to search exhaustively, and the search fails only on
     rings that have no Kekule form at all. */
  function kekulize(mol) {
    var PI_BASE = { B: 3, C: 4, N: 3, P: 3 };
    var needs = mol.atoms.map(function (a) {
      var base = PI_BASE[a.el];
      if (!a.writtenArom || base === undefined) return false;
      var q = a.charge || 0;
      if (a.el === 'C') base -= Math.abs(q);
      else if (a.el === 'B') base -= q;
      else base += q;
      // a ring atom takes a double bond only if it still has a slot free, so the
      // carbonyl carbon of a lowercase c(=O) and the N-H of a pyrrole both opt out
      return base - a.bondSum - a.nH >= 1;
    });

    var aromAt = mol.atoms.map(function () { return []; });
    mol.bonds.forEach(function (bd, k) {
      if (!bd.arom) return;
      aromAt[bd.a].push({ bond: k, other: bd.b });
      aromAt[bd.b].push({ bond: k, other: bd.a });
    });

    var fixed = {};                       // bond index -> 2
    var taken = mol.atoms.map(function () { return false; });

    function search() {
      var pick = -1, options = null;
      for (var i = 0; i < mol.atoms.length; i++) {
        if (!needs[i] || taken[i]) continue;
        var cand = aromAt[i].filter(function (e) { return needs[e.other] && !taken[e.other]; });
        if (!cand.length) return false;
        if (pick < 0 || cand.length < options.length) { pick = i; options = cand; }
      }
      if (pick < 0) return true;
      for (var k = 0; k < options.length; k++) {
        var e = options[k];
        fixed[e.bond] = 2;
        taken[pick] = true;
        taken[e.other] = true;
        if (search()) return true;
        delete fixed[e.bond];
        taken[pick] = false;
        taken[e.other] = false;
      }
      return false;
    }

    if (!search()) return null;
    return mol.bonds.map(function (bd, k) {
      if (!bd.arom) return bd.order;
      return fixed[k] === 2 ? 2 : 1;
    });
  }

  /* Anything the student has drawn that no real molecule could be. */
  function valenceProblems(g) {
    var bad = [];
    g.atoms.forEach(function (a, i) {
      var sum = bondSumAt(g, i);
      var max = maxValence(a.el, a.charge || 0);
      if (sum > max) {
        bad.push(a.el + ' has ' + sum + ' bonds, and the most it can take is ' + max);
      }
    });
    return bad;
  }

  // ------------------------------------------------------------- the editor UI

  var PALETTE = ['C', 'N', 'O', 'S', 'P', 'F', 'Cl', 'Br', 'I'];

  var TOOL_HELP = {
    atom: 'Click empty space to drop an atom. Drag from an atom to grow a chain. Click an atom to change what it is.',
    bond: 'Drag between two atoms to bond them. Click a bond to change its order. Click an atom to add one more carbon.',
    ring: 'Click empty space for a free ring, an atom to hang the ring off it, or a bond to fuse the ring on.',
    charge: 'Click an atom to change its charge.',
    erase: 'Click an atom or a bond to delete it.'
  };

  function Sketcher(host, onChange) {
    this.host = host;
    this.onChange = onChange || function () { };
    this.g = emptyGraph();
    this.undoStack = [];
    this.tool = { kind: 'atom', el: 'C' };
    this.drag = null;
    this.hover = null;
    this.themeKey = '';
    this.colors = {};
    this.build();
  }

  Sketcher.prototype.build = function () {
    var self = this;
    var elButtons = PALETTE.map(function (el) {
      return '<button type="button" class="sk-btn' + (el === 'C' ? ' on' : '') +
        '" data-el="' + el + '">' + el + '</button>';
    }).join('');

    this.host.innerHTML =
      '<div class="sk">' +
        '<div class="sk-tools">' +
          '<div class="sk-group" role="group" aria-label="Atoms">' + elButtons + '</div>' +
          '<div class="sk-group" role="group" aria-label="Bonds">' +
            '<button type="button" class="sk-btn" data-bond="1" title="Single bond">&#8212;</button>' +
            '<button type="button" class="sk-btn" data-bond="2" title="Double bond">&#61;</button>' +
            '<button type="button" class="sk-btn" data-bond="3" title="Triple bond">&#8801;</button>' +
          '</div>' +
          '<div class="sk-group" role="group" aria-label="Rings">' +
            '<button type="button" class="sk-btn" data-ring="6" data-arom="1">benzene</button>' +
            '<button type="button" class="sk-btn" data-ring="6">6-ring</button>' +
            '<button type="button" class="sk-btn" data-ring="5">5-ring</button>' +
          '</div>' +
          '<div class="sk-group" role="group" aria-label="Charge and erase">' +
            '<button type="button" class="sk-btn" data-op="plus" title="Add a positive charge">+</button>' +
            '<button type="button" class="sk-btn" data-op="minus" title="Add a negative charge">&#8722;</button>' +
            '<button type="button" class="sk-btn" data-op="erase">erase</button>' +
          '</div>' +
          '<div class="sk-group sk-right" role="group" aria-label="Undo and clear">' +
            '<button type="button" class="sk-btn sk-plain" data-act="undo">undo</button>' +
            '<button type="button" class="sk-btn sk-plain" data-act="clear">clear</button>' +
          '</div>' +
        '</div>' +
        '<canvas class="sk-canvas" tabindex="0" aria-label="Drawing area"></canvas>' +
        '<div class="sk-foot"><span class="sk-help"></span><span class="sk-warn"></span></div>' +
      '</div>';

    this.canvas = this.host.querySelector('.sk-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.helpBox = this.host.querySelector('.sk-help');
    this.warnBox = this.host.querySelector('.sk-warn');

    this.host.querySelector('.sk-tools').addEventListener('click', function (ev) {
      var b = ev.target.closest('button');
      if (!b) return;
      if (b.dataset.act === 'undo') { self.undo(); return; }
      if (b.dataset.act === 'clear') { self.push(); self.g = emptyGraph(); self.changed(); return; }
      if (b.dataset.el) self.tool = { kind: 'atom', el: b.dataset.el };
      else if (b.dataset.bond) self.tool = { kind: 'bond', order: +b.dataset.bond };
      else if (b.dataset.ring) self.tool = { kind: 'ring', size: +b.dataset.ring, arom: b.dataset.arom === '1' };
      else if (b.dataset.op === 'plus') self.tool = { kind: 'charge', delta: 1 };
      else if (b.dataset.op === 'minus') self.tool = { kind: 'charge', delta: -1 };
      else if (b.dataset.op === 'erase') self.tool = { kind: 'erase' };
      self.syncTools();
    });

    this.canvas.addEventListener('pointerdown', function (e) { self.onDown(e); });
    this.canvas.addEventListener('pointermove', function (e) { self.onMove(e); });
    this.canvas.addEventListener('pointerup', function (e) { self.onUp(e); });
    this.canvas.addEventListener('pointercancel', function () { self.drag = null; self.draw(); });
    this.canvas.addEventListener('pointerleave', function () { self.hover = null; self.draw(); });

    this.canvas.addEventListener('keydown', function (e) { self.onKey(e); });

    if (global.ResizeObserver) {
      this.ro = new ResizeObserver(function () { self.draw(); });
      this.ro.observe(this.canvas);
    } else {
      global.addEventListener('resize', function () { self.draw(); });
    }

    this.syncTools();
    this.draw();
  };

  Sketcher.prototype.syncTools = function () {
    var t = this.tool;
    this.host.querySelectorAll('.sk-btn').forEach(function (b) { b.classList.remove('on'); });
    var sel = null;
    if (t.kind === 'atom') sel = '[data-el="' + t.el + '"]';
    else if (t.kind === 'bond') sel = '[data-bond="' + t.order + '"]';
    else if (t.kind === 'ring') sel = '[data-ring="' + t.size + '"]' + (t.arom ? '[data-arom]' : ':not([data-arom])');
    else if (t.kind === 'charge') sel = '[data-op="' + (t.delta > 0 ? 'plus' : 'minus') + '"]';
    else if (t.kind === 'erase') sel = '[data-op="erase"]';
    var btn = sel && this.host.querySelector('.sk-tools ' + sel);
    if (btn) btn.classList.add('on');
    this.helpBox.textContent = TOOL_HELP[t.kind] || '';
  };

  Sketcher.prototype.onKey = function (e) {
    if (e.metaKey || e.ctrlKey) {
      if (e.key === 'z') { e.preventDefault(); this.undo(); }
      return;
    }
    var map = { c: 'C', n: 'N', o: 'O', s: 'S', p: 'P', f: 'F', l: 'Cl', b: 'Br', i: 'I' };
    var k = e.key.toLowerCase();
    if (map[k]) { this.tool = { kind: 'atom', el: map[k] }; this.syncTools(); e.preventDefault(); }
    else if (k === '1' || k === '2' || k === '3') { this.tool = { kind: 'bond', order: +k }; this.syncTools(); e.preventDefault(); }
    else if (k === '6') { this.tool = { kind: 'ring', size: 6, arom: true }; this.syncTools(); e.preventDefault(); }
    else if (k === 'backspace' || k === 'delete') { this.tool = { kind: 'erase' }; this.syncTools(); e.preventDefault(); }
  };

  // ------------------------------------------------------------- state changes

  Sketcher.prototype.push = function () {
    this.undoStack.push(cloneGraph(this.g));
    if (this.undoStack.length > 50) this.undoStack.shift();
  };

  Sketcher.prototype.undo = function () {
    if (!this.undoStack.length) return;
    this.g = this.undoStack.pop();
    this.changed();
  };

  Sketcher.prototype.changed = function () {
    this.draw();
    var smiles = toSmiles(this.g);
    var problems = valenceProblems(this.g);
    this.warnBox.textContent = problems.length ? problems[0] : '';
    this.onChange(smiles, problems);
  };

  /* Replace the drawing with whatever a SMILES string says, so the canvas can
     follow a preset button or a string the student typed. Laid out by depict.js,
     the same geometry the read-only picture uses. */
  Sketcher.prototype.loadSmiles = function (smiles) {
    var mol;
    try { mol = global.Chem.parse(smiles); } catch (e) { return false; }
    var orders = kekulize(mol);
    if (!orders) return false;
    var pts;
    try { pts = global.Depict.layout(mol); } catch (e) { return false; }

    var xs = pts.map(function (p) { return p.x; });
    var ys = pts.map(function (p) { return p.y; });
    var minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs);
    var minY = Math.min.apply(null, ys), maxY = Math.max.apply(null, ys);
    var w = this.canvas.clientWidth || 520, h = this.canvas.clientHeight || 300;
    var spanX = maxX - minX, spanY = maxY - minY;
    var scale = BOND_LEN;
    if (spanX > 0 || spanY > 0) {
      var fitX = spanX > 0 ? (w - 70) / spanX : Infinity;
      var fitY = spanY > 0 ? (h - 70) / spanY : Infinity;
      scale = Math.max(22, Math.min(BOND_LEN, fitX, fitY));
    }
    var cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;

    var g = emptyGraph();
    mol.atoms.forEach(function (a, i) {
      g.atoms.push({
        el: a.el, charge: a.charge || 0,
        x: w / 2 + (pts[i].x - cx) * scale,
        y: h / 2 + (pts[i].y - cy) * scale
      });
    });
    mol.bonds.forEach(function (bd, k) {
      g.bonds.push({ a: bd.a, b: bd.b, order: orders[k] });
    });
    this.push();
    this.g = g;
    this.draw();
    this.warnBox.textContent = '';
    return true;
  };

  Sketcher.prototype.isEmpty = function () { return this.g.atoms.length === 0; };

  // ------------------------------------------------------------- hit testing

  Sketcher.prototype.point = function (ev) {
    var r = this.canvas.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  };

  Sketcher.prototype.atomAt = function (p) {
    var best = -1, bestD = HIT_ATOM;
    this.g.atoms.forEach(function (a, i) {
      var d = Math.hypot(a.x - p.x, a.y - p.y);
      if (d < bestD) { bestD = d; best = i; }
    });
    return best;
  };

  Sketcher.prototype.bondAt = function (p) {
    var g = this.g, best = -1, bestD = HIT_BOND;
    g.bonds.forEach(function (bd, k) {
      var A = g.atoms[bd.a], B = g.atoms[bd.b];
      var vx = B.x - A.x, vy = B.y - A.y;
      var len2 = vx * vx + vy * vy;
      if (!len2) return;
      var t = ((p.x - A.x) * vx + (p.y - A.y) * vy) / len2;
      if (t < 0.15 || t > 0.85) return;          // the ends belong to the atoms
      var d = Math.abs((p.x - A.x) * vy - (p.y - A.y) * vx) / Math.sqrt(len2);
      if (d < bestD) { bestD = d; best = k; }
    });
    return best;
  };

  Sketcher.prototype.neighbours = function (i) {
    var out = [];
    this.g.bonds.forEach(function (bd) {
      if (bd.a === i) out.push(bd.b);
      else if (bd.b === i) out.push(bd.a);
    });
    return out;
  };

  /* The emptiest direction out of an atom, so a new bond does not land on top of
     an old one. A lone atom points up and to the right, and a chain zig-zags. */
  Sketcher.prototype.freeAngle = function (i) {
    var self = this, a = this.g.atoms[i];
    var angs = this.neighbours(i).map(function (j) {
      return Math.atan2(self.g.atoms[j].y - a.y, self.g.atoms[j].x - a.x);
    });
    if (!angs.length) return -Math.PI / 6;
    if (angs.length === 1) {
      var c1 = angs[0] + 2 * Math.PI / 3, c2 = angs[0] - 2 * Math.PI / 3;
      return Math.sin(c1) < Math.sin(c2) ? c1 : c2;
    }
    var best = 0, bestGap = -1;
    for (var k = 0; k < 24; k++) {
      var th = k * Math.PI / 12, gap = Infinity;
      angs.forEach(function (x) {
        var d = Math.abs(Math.atan2(Math.sin(th - x), Math.cos(th - x)));
        if (d < gap) gap = d;
      });
      if (gap > bestGap) { bestGap = gap; best = th; }
    }
    return best;
  };

  // ------------------------------------------------------------ edit operations

  Sketcher.prototype.addAtom = function (el, x, y) {
    this.g.atoms.push({ el: el, charge: 0, x: x, y: y });
    return this.g.atoms.length - 1;
  };

  Sketcher.prototype.addBond = function (a, b, order) {
    if (a === b) return;
    var k = findBond(this.g, a, b);
    if (k >= 0) { this.g.bonds[k].order = order; return; }
    this.g.bonds.push({ a: a, b: b, order: order });
  };

  Sketcher.prototype.removeAtom = function (i) {
    var g = this.g;
    g.bonds = g.bonds.filter(function (bd) { return bd.a !== i && bd.b !== i; });
    g.bonds.forEach(function (bd) {
      if (bd.a > i) bd.a--;
      if (bd.b > i) bd.b--;
    });
    g.atoms.splice(i, 1);
  };

  Sketcher.prototype.placeRing = function (size, arom, opts) {
    var g = this.g, i;
    var side = BOND_LEN;
    var R = side / (2 * Math.sin(Math.PI / size));

    if (opts.onBond >= 0) {
      // Fuse across an existing bond: its two atoms become the first two vertices.
      var bd = g.bonds[opts.onBond];
      var A = g.atoms[bd.a], B = g.atoms[bd.b];
      var mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
      var dx = B.x - A.x, dy = B.y - A.y;
      var len = Math.hypot(dx, dy) || 1;
      var apo = (len / 2) / Math.tan(Math.PI / size);
      var px = -dy / len, py = dx / len;
      // push the new ring away from the atoms already drawn
      var cxAll = 0, cyAll = 0;
      g.atoms.forEach(function (a) { cxAll += a.x; cyAll += a.y; });
      cxAll /= g.atoms.length; cyAll /= g.atoms.length;
      var sign = ((mx - cxAll) * px + (my - cyAll) * py) >= 0 ? 1 : -1;
      var cx = mx + px * apo * sign, cy = my + py * apo * sign;
      var Rb = Math.hypot(A.x - cx, A.y - cy);
      var ang0 = Math.atan2(A.y - cy, A.x - cx);
      var ang1 = Math.atan2(B.y - cy, B.x - cx);
      var step = Math.atan2(Math.sin(ang1 - ang0), Math.cos(ang1 - ang0));

      var chain = [bd.a, bd.b];
      for (i = 2; i < size; i++) {
        var th = ang0 + step * i;
        chain.push(this.addAtom('C', cx + Rb * Math.cos(th), cy + Rb * Math.sin(th)));
      }
      var startOrder = arom ? (bd.order === 2 ? 1 : 2) : 1;
      for (i = 1; i < size; i++) {
        var ord = arom ? (((i - 1) % 2 === 0) ? startOrder : (startOrder === 2 ? 1 : 2)) : 1;
        this.addBond(chain[i], chain[(i + 1) % size], ord);
      }
      return;
    }

    var verts = [];
    if (opts.onAtom >= 0) {
      // Hang the ring off an atom, which becomes one of its vertices.
      var a0 = g.atoms[opts.onAtom];
      var dir = this.freeAngle(opts.onAtom);
      var ccx = a0.x + R * Math.cos(dir), ccy = a0.y + R * Math.sin(dir);
      var base = Math.atan2(a0.y - ccy, a0.x - ccx);
      verts.push(opts.onAtom);
      for (i = 1; i < size; i++) {
        var t2 = base + 2 * Math.PI * i / size;
        verts.push(this.addAtom('C', ccx + R * Math.cos(t2), ccy + R * Math.sin(t2)));
      }
    } else {
      for (i = 0; i < size; i++) {
        var t3 = -Math.PI / 2 + 2 * Math.PI * i / size;
        verts.push(this.addAtom('C', opts.x + R * Math.cos(t3), opts.y + R * Math.sin(t3)));
      }
    }
    for (i = 0; i < size; i++) {
      var order = arom ? (i % 2 === 0 ? 2 : 1) : 1;
      this.addBond(verts[i], verts[(i + 1) % size], order);
    }
  };

  // ---------------------------------------------------------- pointer handling

  Sketcher.prototype.onDown = function (ev) {
    ev.preventDefault();
    this.canvas.focus();
    // capture keeps a drag alive if the pointer leaves the canvas; losing it is not
    // worth dropping the edit over
    try { this.canvas.setPointerCapture(ev.pointerId); } catch (err) { }
    var p = this.point(ev);
    var ai = this.atomAt(p), bi = ai < 0 ? this.bondAt(p) : -1;
    var t = this.tool;

    if (t.kind === 'erase') {
      if (ai >= 0) { this.push(); this.removeAtom(ai); this.changed(); }
      else if (bi >= 0) { this.push(); this.g.bonds.splice(bi, 1); this.changed(); }
      return;
    }

    if (t.kind === 'charge') {
      if (ai >= 0) {
        this.push();
        var a = this.g.atoms[ai];
        a.charge = Math.max(-3, Math.min(3, (a.charge || 0) + t.delta));
        this.changed();
      }
      return;
    }

    if (t.kind === 'ring') {
      this.push();
      this.placeRing(t.size, t.arom, { onAtom: ai, onBond: bi, x: p.x, y: p.y });
      this.changed();
      return;
    }

    if (ai >= 0) {
      this.drag = { from: ai, x: p.x, y: p.y, startX: p.x, startY: p.y, moved: false };
      this.draw();
      return;
    }

    if (bi >= 0 && t.kind === 'bond') {
      this.push();
      var bond = this.g.bonds[bi];
      bond.order = bond.order === t.order ? (t.order === 1 ? 2 : 1) : t.order;
      this.changed();
      return;
    }

    // empty space
    this.push();
    if (t.kind === 'bond') {
      var n1 = this.addAtom('C', p.x - BOND_LEN / 2, p.y);
      var n2 = this.addAtom('C', p.x + BOND_LEN / 2, p.y);
      this.addBond(n1, n2, t.order);
    } else {
      this.addAtom(t.el, p.x, p.y);
    }
    this.changed();
  };

  Sketcher.prototype.onMove = function (ev) {
    var p = this.point(ev);
    if (this.drag) {
      if (Math.hypot(p.x - this.drag.x, p.y - this.drag.y) > DRAG_MIN) this.drag.moved = true;
      this.drag.x = p.x; this.drag.y = p.y;
      this.draw();
      return;
    }
    var ai = this.atomAt(p);
    var next = ai >= 0 ? { kind: 'atom', i: ai } : null;
    if (!next) {
      var bi = this.bondAt(p);
      if (bi >= 0) next = { kind: 'bond', i: bi };
    }
    var same = (!next && !this.hover) ||
      (next && this.hover && next.kind === this.hover.kind && next.i === this.hover.i);
    this.hover = next;
    if (!same) this.draw();
  };

  Sketcher.prototype.onUp = function (ev) {
    if (!this.drag) return;
    var d = this.drag;
    this.drag = null;
    var p = this.point(ev);
    var t = this.tool;
    var order = t.kind === 'bond' ? t.order : 1;

    // measure against where the press landed, since a quick drag can arrive with no
    // move events in between
    var moved = d.moved || Math.hypot(p.x - d.startX, p.y - d.startY) > DRAG_MIN;

    if (!moved) {
      this.push();
      if (t.kind === 'atom') {
        this.g.atoms[d.from].el = t.el;
      } else {
        var th = this.freeAngle(d.from);
        var src = this.g.atoms[d.from];
        var ni = this.addAtom('C', src.x + BOND_LEN * Math.cos(th), src.y + BOND_LEN * Math.sin(th));
        this.addBond(d.from, ni, order);
      }
      this.changed();
      return;
    }

    var target = this.atomAt(p);
    this.push();
    if (target >= 0 && target !== d.from) {
      this.addBond(d.from, target, order);
    } else {
      var a = this.g.atoms[d.from];
      var raw = Math.atan2(p.y - a.y, p.x - a.x);
      var snapped = Math.round(raw / (Math.PI / 6)) * (Math.PI / 6);
      var el = t.kind === 'atom' ? t.el : 'C';
      var nj = this.addAtom(el, a.x + BOND_LEN * Math.cos(snapped), a.y + BOND_LEN * Math.sin(snapped));
      this.addBond(d.from, nj, order);
    }
    this.changed();
  };

  // ------------------------------------------------------------------ drawing

  Sketcher.prototype.readColors = function () {
    var key = (document.documentElement.dataset.theme || '') + '|' +
      (global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches ? 'd' : 'l');
    if (key === this.themeKey) return;
    this.themeKey = key;
    var cs = getComputedStyle(document.documentElement);
    var c = {};
    ['--ink', '--muted', '--line', '--panel', '--accent-bright', '--accent-soft',
     '--el-o', '--el-n', '--el-s', '--el-p', '--el-hal', '--el-other'].forEach(function (v) {
      c[v] = cs.getPropertyValue(v).trim() || '#000';
    });
    this.colors = c;
  };

  Sketcher.prototype.colorFor = function (el) {
    var v = ELEMENT_VAR[el];
    return v ? this.colors[v] : this.colors['--ink'];
  };

  Sketcher.prototype.labelFor = function (i) {
    var a = this.g.atoms[i];
    var deg = this.neighbours(i).length;
    if (a.el === 'C' && !a.charge && deg > 0) return null;
    var h = implicitH(a.el, a.charge || 0, bondSumAt(this.g, i));
    var text = a.el;
    if (h === 1) text += 'H';
    else if (h > 1) text += 'H' + h;
    var q = a.charge || 0;
    var sup = q === 0 ? '' : (Math.abs(q) > 1 ? Math.abs(q) : '') + (q > 0 ? '+' : '−');
    return { text: text, sup: sup };
  };

  Sketcher.prototype.draw = function () {
    this.readColors();
    var canvas = this.canvas, ctx = this.ctx, g = this.g, self = this;
    var dpr = global.devicePixelRatio || 1;
    var w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (!g.atoms.length && !this.drag) {
      ctx.fillStyle = this.colors['--muted'];
      ctx.font = '13px ' + (getComputedStyle(document.body).getPropertyValue('--body') || 'sans-serif');
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Click anywhere to start. Pick benzene and click once for a ring.', w / 2, h / 2);
      return;
    }

    var labels = g.atoms.map(function (a, i) { return self.labelFor(i); });
    var gapFor = function (i) { return labels[i] ? 13 : 0; };

    // bonds
    ctx.lineCap = 'round';
    g.bonds.forEach(function (bd, k) {
      var A = g.atoms[bd.a], B = g.atoms[bd.b];
      var dx = B.x - A.x, dy = B.y - A.y;
      var len = Math.hypot(dx, dy) || 1;
      var ux = dx / len, uy = dy / len;
      var ga = gapFor(bd.a), gb = gapFor(bd.b);
      var x1 = A.x + ux * ga, y1 = A.y + uy * ga;
      var x2 = B.x - ux * gb, y2 = B.y - uy * gb;
      var px = -uy, py = ux;

      var hot = self.hover && self.hover.kind === 'bond' && self.hover.i === k;
      ctx.strokeStyle = hot ? self.colors['--accent-bright'] : self.colors['--ink'];
      ctx.lineWidth = hot ? 2.6 : 1.9;

      function line(off) {
        ctx.beginPath();
        ctx.moveTo(x1 + px * off, y1 + py * off);
        ctx.lineTo(x2 + px * off, y2 + py * off);
        ctx.stroke();
      }

      if (bd.order === 1) { line(0); return; }
      if (bd.order === 3) { line(0); line(3.4); line(-3.4); return; }

      // a double bond sits inside the ring when there is a ring to sit in
      var others = [];
      self.neighbours(bd.a).forEach(function (j) { if (j !== bd.b) others.push(g.atoms[j]); });
      self.neighbours(bd.b).forEach(function (j) { if (j !== bd.a) others.push(g.atoms[j]); });
      if (!others.length) { line(2.2); line(-2.2); return; }
      var mx = 0, my = 0;
      others.forEach(function (o) { mx += o.x; my += o.y; });
      mx /= others.length; my /= others.length;
      var side = ((mx - A.x) * px + (my - A.y) * py) >= 0 ? 1 : -1;
      line(0);
      ctx.beginPath();
      var inset = 0.16;
      var sx1 = x1 + (x2 - x1) * inset + px * 4 * side;
      var sy1 = y1 + (y2 - y1) * inset + py * 4 * side;
      var sx2 = x2 - (x2 - x1) * inset + px * 4 * side;
      var sy2 = y2 - (y2 - y1) * inset + py * 4 * side;
      ctx.moveTo(sx1, sy1); ctx.lineTo(sx2, sy2); ctx.stroke();
    });

    // the bond being dragged out
    if (this.drag && this.drag.moved) {
      var src = g.atoms[this.drag.from];
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = this.colors['--accent-bright'];
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(src.x, src.y);
      ctx.lineTo(this.drag.x, this.drag.y);
      ctx.stroke();
      ctx.restore();
    }

    // atoms
    var bodyFont = getComputedStyle(document.body).getPropertyValue('--body') || 'sans-serif';
    g.atoms.forEach(function (a, i) {
      var lab = labels[i];
      var hot = self.hover && self.hover.kind === 'atom' && self.hover.i === i;
      var dragFrom = self.drag && self.drag.from === i;

      if (hot || dragFrom) {
        ctx.beginPath();
        ctx.arc(a.x, a.y, 13, 0, Math.PI * 2);
        ctx.fillStyle = self.colors['--accent-soft'];
        ctx.fill();
      }

      if (!lab) {
        if (hot || dragFrom) {
          ctx.beginPath();
          ctx.arc(a.x, a.y, 2.6, 0, Math.PI * 2);
          ctx.fillStyle = self.colors['--accent-bright'];
          ctx.fill();
        }
        return;
      }

      ctx.font = '600 15px ' + bodyFont;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var wText = ctx.measureText(lab.text).width;
      ctx.fillStyle = self.colors['--panel'];
      ctx.beginPath();
      ctx.arc(a.x, a.y, Math.max(11, wText / 2 + 3), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = self.colorFor(a.el);
      ctx.fillText(lab.text, a.x, a.y);
      if (lab.sup) {
        ctx.font = '600 10px ' + bodyFont;
        ctx.textAlign = 'left';
        ctx.fillText(lab.sup, a.x + wText / 2 + 1, a.y - 7);
      }
    });
  };

  global.Sketcher = {
    create: function (host, onChange) { return new Sketcher(host, onChange); },
    toSmiles: toSmiles,
    kekulize: kekulize,
    implicitH: implicitH
  };
})(typeof window !== 'undefined' ? window : globalThis);
