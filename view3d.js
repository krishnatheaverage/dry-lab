/* view3d.js - drawing a molecule in three dimensions on a canvas.

   No WebGL and no library. Atoms are spheres drawn as filled circles and bonds
   are drawn as tapered strips, both sorted back to front so the near ones cover
   the far ones. That is enough to read a structure, and it runs fast enough to
   animate a dynamics trajectory while the forces are being computed in the same
   thread.

   Drag to turn the molecule, scroll to come closer. */
(function (global) {
  'use strict';

  var COLOR = {
    H: '#e8edf2', C: '#454f58', N: '#2f6fd0', O: '#d4453c', S: '#c9a227',
    P: '#d2791f', F: '#4aa564', Cl: '#4aa564', Br: '#9c5a2b', I: '#7a4fa3',
    Se: '#c9a227', B: '#c98f8f', Si: '#9aa3ab', Na: '#7a4fa3', K: '#7a4fa3'
  };
  var RADIUS = {
    H: 0.30, C: 0.45, N: 0.44, O: 0.42, S: 0.55, P: 0.55, F: 0.38,
    Cl: 0.52, Br: 0.58, I: 0.64, Se: 0.57, B: 0.47, Si: 0.57, Na: 0.6, K: 0.7
  };

  function colorOf(el) { return COLOR[el] || '#8a949d'; }
  function radiusOf(el) { return RADIUS[el] || 0.45; }

  function matMul(a, b) {
    var m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (var i = 0; i < 3; i++) {
      for (var j = 0; j < 3; j++) {
        for (var k = 0; k < 3; k++) m[i][j] += a[i][k] * b[k][j];
      }
    }
    return m;
  }

  function rotX(t) {
    var c = Math.cos(t), s = Math.sin(t);
    return [[1, 0, 0], [0, c, -s], [0, s, c]];
  }
  function rotY(t) {
    var c = Math.cos(t), s = Math.sin(t);
    return [[c, 0, s], [0, 1, 0], [-s, 0, c]];
  }

  function create(canvas, sys, opts) {
    opts = opts || {};
    var view = {
      canvas: canvas, sys: sys, pos: sys.pos,
      rot: matMul(rotX(-0.35), rotY(0.5)),
      zoom: opts.zoom || 1, showH: opts.showH !== false,
      labels: opts.labels || null,          // per-atom text, e.g. a partial charge
      highlight: opts.highlight || null,    // per-atom 0..1, drawn as a halo
      extra: null                           // a second molecule, for docking
    };

    var drag = null;
    function down(e) {
      drag = { x: e.clientX === undefined ? e.touches[0].clientX : e.clientX,
               y: e.clientY === undefined ? e.touches[0].clientY : e.clientY };
      e.preventDefault();
    }
    function move(e) {
      if (!drag) return;
      var x = e.clientX === undefined ? e.touches[0].clientX : e.clientX;
      var y = e.clientY === undefined ? e.touches[0].clientY : e.clientY;
      view.rot = matMul(matMul(rotY((x - drag.x) * 0.01), rotX((y - drag.y) * 0.01)), view.rot);
      drag = { x: x, y: y };
      draw(view);
      e.preventDefault();
    }
    function up() { drag = null; }

    canvas.addEventListener('mousedown', down);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    canvas.addEventListener('touchstart', down, { passive: false });
    canvas.addEventListener('touchmove', move, { passive: false });
    canvas.addEventListener('touchend', up);
    canvas.addEventListener('wheel', function (e) {
      view.zoom *= e.deltaY > 0 ? 0.92 : 1.08;
      view.zoom = Math.max(0.3, Math.min(4, view.zoom));
      draw(view);
      e.preventDefault();
    }, { passive: false });

    view.draw = function (pos) { if (pos) view.pos = pos; draw(view); };
    view.destroy = function () {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    draw(view);
    return view;
  }

  /* Project, sort, draw. The scale is worked out from the molecule's own size so
     a water molecule and a steroid both fill the frame. */
  function draw(view) {
    var cv = view.canvas, ctx = cv.getContext('2d');
    var dpr = window.devicePixelRatio || 1;
    var w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    var groups = [{ sys: view.sys, pos: view.pos, tint: null }];
    if (view.extra) groups.push(view.extra);

    // centre and scale over everything on screen
    var all = [];
    groups.forEach(function (g) {
      g.sys.atoms.forEach(function (a, i) {
        if (!view.showH && a.el === 'H') return;
        all.push(g.pos[i]);
      });
    });
    if (!all.length) return;
    var c = [0, 0, 0];
    all.forEach(function (p) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; });
    c = [c[0] / all.length, c[1] / all.length, c[2] / all.length];
    var span = 1;
    all.forEach(function (p) {
      span = Math.max(span, Math.abs(p[0] - c[0]), Math.abs(p[1] - c[1]), Math.abs(p[2] - c[2]));
    });
    var scale = view.zoom * Math.min(w, h) / (2.6 * (span + 1.2));
    var R = view.rot;

    function project(p) {
      var x = p[0] - c[0], y = p[1] - c[1], z = p[2] - c[2];
      var rx = R[0][0] * x + R[0][1] * y + R[0][2] * z;
      var ry = R[1][0] * x + R[1][1] * y + R[1][2] * z;
      var rz = R[2][0] * x + R[2][1] * y + R[2][2] * z;
      return { x: w / 2 + rx * scale, y: h / 2 - ry * scale, z: rz };
    }

    /* Everything to draw, with a depth, then painted far to near. A bond is cut
       in half so each half can be painted with its own atom's depth, which is
       what makes a bond disappear correctly behind an atom in front of it. */
    var items = [];
    groups.forEach(function (g, gi) {
      var pr = g.pos.map(project);
      g.sys.bonds.forEach(function (bd) {
        var A = g.sys.atoms[bd.a], B = g.sys.atoms[bd.b];
        if (!view.showH && (A.el === 'H' || B.el === 'H')) return;
        var pa = pr[bd.a], pb = pr[bd.b];
        var mid = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2, z: (pa.z + pb.z) / 2 };
        items.push({ kind: 'bond', z: (pa.z + mid.z) / 2, a: pa, b: mid,
                     color: g.tint || colorOf(A.el), order: bd.order });
        items.push({ kind: 'bond', z: (pb.z + mid.z) / 2, a: pb, b: mid,
                     color: g.tint || colorOf(B.el), order: bd.order });
      });
      g.sys.atoms.forEach(function (a, i) {
        if (!view.showH && a.el === 'H') return;
        items.push({ kind: 'atom', z: pr[i].z, p: pr[i], el: a.el,
                     color: g.tint || colorOf(a.el),
                     r: radiusOf(a.el) * scale * 0.55,
                     label: (gi === 0 && view.labels) ? view.labels[i] : null,
                     glow: (gi === 0 && view.highlight) ? view.highlight[i] : 0 });
      });
    });
    items.sort(function (x, y) { return x.z - y.z; });

    var bondW = Math.max(2, scale * 0.11);
    items.forEach(function (it) {
      if (it.kind === 'bond') {
        ctx.strokeStyle = it.color;
        ctx.lineWidth = bondW;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(it.a.x, it.a.y);
        ctx.lineTo(it.b.x, it.b.y);
        ctx.stroke();
        return;
      }
      if (it.glow) {
        ctx.beginPath();
        ctx.arc(it.p.x, it.p.y, it.r * (1.6 + 0.9 * it.glow), 0, 2 * Math.PI);
        ctx.fillStyle = 'rgba(17,145,124,' + (0.10 + 0.30 * it.glow).toFixed(3) + ')';
        ctx.fill();
      }
      /* A light from the upper left, faked with an off-centre gradient. Without
         it a molecule reads as a flat cluster of discs and the depth is lost. */
      var gr = ctx.createRadialGradient(it.p.x - it.r * 0.35, it.p.y - it.r * 0.35, it.r * 0.1,
                                        it.p.x, it.p.y, it.r);
      gr.addColorStop(0, mix(it.color, '#ffffff', 0.45));
      gr.addColorStop(1, it.color);
      ctx.beginPath();
      ctx.arc(it.p.x, it.p.y, it.r, 0, 2 * Math.PI);
      ctx.fillStyle = gr;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(0,0,0,0.18)';
      ctx.stroke();
      if (it.label) {
        ctx.fillStyle = '#0e1a21';
        ctx.font = '600 ' + Math.max(9, Math.round(scale * 0.22)) + 'px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(it.label, it.p.x, it.p.y - it.r - 3);
      }
    });
  }

  function mix(a, b, t) {
    function hex(s) {
      return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
    }
    var x = hex(a), y = hex(b);
    return 'rgb(' + Math.round(x[0] + (y[0] - x[0]) * t) + ',' +
                    Math.round(x[1] + (y[1] - x[1]) * t) + ',' +
                    Math.round(x[2] + (y[2] - x[2]) * t) + ')';
  }

  var api = { create: create, colorOf: colorOf, radiusOf: radiusOf, COLOR: COLOR };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.View3D = api;
})(typeof window !== 'undefined' ? window : globalThis);
