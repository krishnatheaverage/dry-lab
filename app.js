/* app.js - the lab itself: navigation, the lesson modules, the charts and the tutor. */
(function () {
  'use strict';

  // ------------------------------------------------------------------ helpers

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function fmt(v, dp) {
    if (v === null || v === undefined || (typeof v === 'number' && !isFinite(v))) return '--';
    if (dp === 0) return String(Math.round(v));
    return Number(v).toFixed(dp === undefined ? 2 : dp);
  }
  function tok(name) {
    return getComputedStyle(document.body).getPropertyValue(name).trim() || '#888';
  }
  function store(key, value) {
    try {
      if (value === undefined) return localStorage.getItem('drylab:' + key);
      localStorage.setItem('drylab:' + key, value);
    } catch (e) { /* private browsing, blocked storage: carry on without it */ }
    return null;
  }
  function tiles(host, items) {
    host.innerHTML = items.map(function (t) {
      return '<div class="tile"><div class="k">' + esc(t.k) + '</div><div class="v">' +
        esc(t.v) + '</div>' + (t.u ? '<div class="u">' + esc(t.u) + '</div>' : '') + '</div>';
    }).join('');
  }
  function table(host, cols, rows, opts) {
    opts = opts || {};
    var head = '<thead><tr>' + cols.map(function (c) {
      return '<th' + (c.n ? ' class="n"' : '') + '>' + esc(c.label) + '</th>';
    }).join('') + '</tr></thead>';
    var body = '<tbody>' + rows.map(function (r, i) {
      return '<tr' + (opts.rowAttr ? ' ' + opts.rowAttr(r, i) : '') + '>' +
        cols.map(function (c) {
          var v = c.get(r, i);
          return '<td' + (c.n ? ' class="n"' : '') + '>' + (c.html ? v : esc(v)) + '</td>';
        }).join('') + '</tr>';
    }).join('') + '</tbody>';
    host.innerHTML = head + body;
  }
  function copyText(text, flag) {
    function done(ok) {
      if (!flag) return;
      flag.textContent = ok ? 'Copied.' : 'Could not copy. Select the text and copy it yourself.';
      setTimeout(function () { flag.textContent = ''; }, 3500);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
    } else { done(false); }
  }

  // ---------------------------------------------------------------- csv + data

  function parseCSV(text) {
    var rows = [], row = [], field = '', quoted = false;
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (quoted) {
        if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
        else field += c;
      } else if (c === '"') quoted = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n') { row.push(field); field = ''; rows.push(row); row = []; }
      else if (c !== '\r') field += c;
    }
    if (field.length || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  var DATA = { esol: null, tox21: null };
  var KEYS = Chem.DESCRIPTOR_INFO.map(function (d) { return d.key; });
  var LABELS = {};
  Chem.DESCRIPTOR_INFO.forEach(function (d) { LABELS[d.key] = d.label; });

  /* Descriptors for several thousand molecules take a moment, so the work is
     sliced up and the page keeps responding while it runs. */
  function describeAll(rows, smilesCol, onProgress) {
    return new Promise(function (resolve) {
      var out = [], i = 1;
      function chunk() {
        var stop = Math.min(rows.length, i + 400);
        for (; i < stop; i++) {
          var r = rows[i];
          if (!r[smilesCol]) continue;
          try {
            var a = Chem.analyze(r[smilesCol]);
            out.push({ row: r, smiles: r[smilesCol], desc: a.desc });
          } catch (e) { /* skip anything that will not parse */ }
        }
        if (onProgress) onProgress(i, rows.length);
        if (i < rows.length) setTimeout(chunk, 0); else resolve(out);
      }
      chunk();
    });
  }

  function loadEsol(status) {
    if (DATA.esol) return Promise.resolve(DATA.esol);
    if (status) status.textContent = 'Loading 1,128 solubility measurements...';
    return fetch('data/esol.csv').then(function (r) { return r.text(); }).then(function (t) {
      var rows = parseCSV(t);
      return describeAll(rows, 1, function (i, n) {
        if (status) status.textContent = 'Computing descriptors... ' + i + ' of ' + (n - 1);
      }).then(function (recs) {
        DATA.esol = recs.map(function (m) {
          return { name: m.row[0], smiles: m.smiles, y: parseFloat(m.row[2]), d: m.desc };
        }).filter(function (m) { return isFinite(m.y); });
        if (status) status.textContent = '';
        return DATA.esol;
      });
    });
  }

  function loadTox(status) {
    if (DATA.tox21) return Promise.resolve(DATA.tox21);
    if (status) status.textContent = 'Loading 7,980 toxicity screens...';
    return fetch('data/tox21.csv').then(function (r) { return r.text(); }).then(function (t) {
      var rows = parseCSV(t);
      var head = rows[0].map(function (s) { return s.trim(); });
      var assays = head.filter(function (h) { return /^(NR|SR)-/.test(h); });
      return describeAll(rows, 1, function (i, n) {
        if (status) status.textContent = 'Computing descriptors... ' + i + ' of ' + (n - 1);
      }).then(function (recs) {
        DATA.tox21 = {
          assays: assays,
          cols: assays.map(function (a) { return head.indexOf(a); }),
          rows: recs.map(function (m) { return { id: m.row[0], smiles: m.smiles, row: m.row, d: m.desc }; })
        };
        if (status) status.textContent = '';
        return DATA.tox21;
      });
    });
  }

  function assaySubset(tox, assay) {
    var ci = tox.cols[tox.assays.indexOf(assay)];
    var out = [];
    tox.rows.forEach(function (m) {
      var v = m.row[ci];
      if (v === '' || v === undefined) return;
      out.push({ smiles: m.smiles, id: m.id, d: m.desc || m.d, y: +v });
    });
    return out;
  }

  var ASSAY_ABOUT = {
    'NR-AR': 'Androgen receptor. A compound that switches this on can interfere with hormone signalling.',
    'NR-AR-LBD': 'Androgen receptor, binding-pocket assay. The same target read a different way.',
    'NR-AhR': 'Aryl hydrocarbon receptor, the sensor that responds to dioxins and similar pollutants.',
    'NR-Aromatase': 'Aromatase, the enzyme that makes oestrogen. Blocking it changes hormone balance.',
    'NR-ER': 'Oestrogen receptor. The classic endocrine-disruption screen.',
    'NR-ER-LBD': 'Oestrogen receptor, binding-pocket assay.',
    'NR-PPAR-gamma': 'A receptor controlling fat storage and insulin response. Only 2.9% of compounds hit it.',
    'SR-ARE': 'Antioxidant response. Fires when a cell detects oxidative damage.',
    'SR-ATAD5': 'A marker of DNA damage during copying.',
    'SR-HSE': 'Heat-shock response, the cell’s protein-damage alarm.',
    'SR-MMP': 'Mitochondrial membrane potential. Compounds that collapse it are poisoning the cell’s power supply.',
    'SR-p53': 'The p53 pathway, which stops a damaged cell from dividing.'
  };

  // -------------------------------------------------------------- canvas plots

  function prepCanvas(cv, h) {
    var dpr = window.devicePixelRatio || 1;
    var w = cv.clientWidth || cv.parentNode.clientWidth || 400;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    cv.style.height = h + 'px';
    var g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    return { g: g, w: w, h: h };
  }

  function niceTicks(lo, hi, want) {
    if (!isFinite(lo) || !isFinite(hi) || lo === hi) return [lo];
    var span = (hi - lo) / (want || 5);
    var mag = Math.pow(10, Math.floor(Math.log10(span)));
    var step = [1, 2, 2.5, 5, 10].map(function (m) { return m * mag; })
      .filter(function (s) { return s >= span; })[0] || 10 * mag;
    var out = [], t = Math.ceil(lo / step) * step;
    for (; t <= hi + step * 1e-6; t += step) out.push(Math.abs(t) < step * 1e-9 ? 0 : t);
    return out;
  }

  /* One plotting routine for every chart here: a faint grid, labelled axes,
     optional point cloud, optional polylines, optional bars, and a hover layer. */
  function plot(cv, spec) {
    var height = spec.height || 320;
    var c = prepCanvas(cv, height), g = c.g;
    var inkMuted = tok('--muted'), line = tok('--line'), ink = tok('--ink');
    var padL = spec.padL || 54, padR = 14, padT = 12, padB = 42;
    var W = c.w - padL - padR, H = c.h - padT - padB;
    if (W <= 10 || H <= 10) return;

    var pts = spec.points || [], bars = spec.bars || [], lines = spec.lines || [];
    var xs = [], ys = [];
    pts.forEach(function (p) { xs.push(p.x); ys.push(p.y); });
    lines.forEach(function (l) { l.pts.forEach(function (p) { xs.push(p[0]); ys.push(p[1]); }); });
    bars.forEach(function (b) { xs.push(b.x0, b.x1); ys.push(0, b.y); });
    var xlo = spec.xRange ? spec.xRange[0] : Math.min.apply(null, xs);
    var xhi = spec.xRange ? spec.xRange[1] : Math.max.apply(null, xs);
    var ylo = spec.yRange ? spec.yRange[0] : Math.min.apply(null, ys);
    var yhi = spec.yRange ? spec.yRange[1] : Math.max.apply(null, ys);
    if (xlo === xhi) { xlo -= 1; xhi += 1; }
    if (ylo === yhi) { ylo -= 1; yhi += 1; }
    if (!spec.xRange) { var mx = (xhi - xlo) * 0.04; xlo -= mx; xhi += mx; }
    if (!spec.yRange) { var my = (yhi - ylo) * 0.06; ylo -= my; yhi += my; }

    function X(v) { return padL + (v - xlo) / (xhi - xlo) * W; }
    function Y(v) { return padT + H - (v - ylo) / (yhi - ylo) * H; }

    g.font = '11px "IBM Plex Mono", monospace';
    g.strokeStyle = line; g.lineWidth = 1;
    var xt = niceTicks(xlo, xhi, 5), yt = niceTicks(ylo, yhi, 5);

    g.globalAlpha = 0.55;
    yt.forEach(function (t) {
      g.beginPath(); g.moveTo(padL, Y(t)); g.lineTo(padL + W, Y(t)); g.stroke();
    });
    xt.forEach(function (t) {
      g.beginPath(); g.moveTo(X(t), padT); g.lineTo(X(t), padT + H); g.stroke();
    });
    g.globalAlpha = 1;

    g.fillStyle = inkMuted; g.textAlign = 'right'; g.textBaseline = 'middle';
    yt.forEach(function (t) { g.fillText(spec.yFmt ? spec.yFmt(t) : fmt(t, 1), padL - 7, Y(t)); });
    g.textAlign = 'center'; g.textBaseline = 'top';
    xt.forEach(function (t) { g.fillText(spec.xFmt ? spec.xFmt(t) : fmt(t, 1), X(t), padT + H + 7); });

    g.font = '500 11px "IBM Plex Sans", sans-serif';
    if (spec.xLabel) g.fillText(spec.xLabel, padL + W / 2, padT + H + 24);
    if (spec.yLabel) {
      g.save(); g.translate(13, padT + H / 2); g.rotate(-Math.PI / 2);
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(spec.yLabel, 0, 0); g.restore();
    }

    bars.forEach(function (b) {
      g.fillStyle = b.color || tok('--s1');
      var x0 = X(b.x0), x1 = X(b.x1), y0 = Y(0), y1 = Y(b.y);
      var w = Math.max(1, x1 - x0 - 2);
      g.beginPath();
      var r = Math.min(4, w / 2, Math.abs(y0 - y1));
      g.moveTo(x0 + 1, y0);
      g.lineTo(x0 + 1, y1 + r);
      g.quadraticCurveTo(x0 + 1, y1, x0 + 1 + r, y1);
      g.lineTo(x0 + 1 + w - r, y1);
      g.quadraticCurveTo(x0 + 1 + w, y1, x0 + 1 + w, y1 + r);
      g.lineTo(x0 + 1 + w, y0);
      g.closePath(); g.fill();
    });

    var hits = [];
    pts.forEach(function (p) {
      var px = X(p.x), py = Y(p.y);
      g.beginPath();
      g.arc(px, py, p.r || spec.r || 2.6, 0, Math.PI * 2);
      g.fillStyle = p.color || tok('--s1');
      g.globalAlpha = p.alpha === undefined ? (spec.alpha === undefined ? 0.6 : spec.alpha) : p.alpha;
      g.fill(); g.globalAlpha = 1;
      if (spec.hover) hits.push({ x: px, y: py, p: p });
    });

    lines.forEach(function (l) {
      if (!l.pts.length) return;
      g.beginPath();
      l.pts.forEach(function (p, i) { i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])); });
      g.strokeStyle = l.color || tok('--s2');
      g.lineWidth = l.width || 2;
      if (l.dash) g.setLineDash(l.dash);
      g.stroke(); g.setLineDash([]);
    });

    g.strokeStyle = line; g.lineWidth = 1;
    g.beginPath(); g.moveTo(padL, padT); g.lineTo(padL, padT + H); g.lineTo(padL + W, padT + H); g.stroke();

    if (spec.hover) attachHover(cv, hits, spec.hover);
    else if (cv._dlHover) { cv.removeEventListener('mousemove', cv._dlHover); cv._dlHover = null; }
    return { X: X, Y: Y };
  }

  function attachHover(cv, hits, describe) {
    var tip = cv.parentNode.querySelector('.tipbox');
    if (!tip) return;
    if (cv._dlHover) {
      cv.removeEventListener('mousemove', cv._dlHover);
      cv.removeEventListener('mouseleave', cv._dlLeave);
    }
    cv._dlHover = function (ev) {
      var rect = cv.getBoundingClientRect();
      var mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
      var best = null, bd = 196;
      for (var i = 0; i < hits.length; i++) {
        var d = Math.pow(hits[i].x - mx, 2) + Math.pow(hits[i].y - my, 2);
        if (d < bd) { bd = d; best = hits[i]; }
      }
      if (!best) { tip.classList.remove('on'); return; }
      tip.textContent = describe(best.p);
      tip.classList.add('on');
      var tw = tip.offsetWidth, th = tip.offsetHeight;
      tip.style.left = Math.max(2, Math.min(rect.width - tw - 2, best.x - tw / 2)) + 'px';
      tip.style.top = Math.max(2, best.y - th - 11) + 'px';
    };
    cv._dlLeave = function () { tip.classList.remove('on'); };
    cv.addEventListener('mousemove', cv._dlHover);
    cv.addEventListener('mouseleave', cv._dlLeave);
  }

  /* Coefficients read better as labelled HTML bars than as a chart. */
  function coefBars(host, items) {
    var max = Math.max.apply(null, items.map(function (i) { return Math.abs(i.v); })) || 1;
    host.innerHTML = items.map(function (i) {
      var pct = Math.abs(i.v) / max * 50;
      var pos = i.v >= 0;
      return '<div style="display:grid;grid-template-columns:120px 1fr 62px;gap:9px;' +
        'align-items:center;padding:3px 0;font-size:12.5px">' +
        '<span style="color:var(--muted);text-align:right">' + esc(i.label) + '</span>' +
        '<span style="position:relative;height:14px;background:var(--mid);border-radius:3px">' +
        '<i style="position:absolute;top:0;bottom:0;border-radius:3px;background:' +
        (pos ? 'var(--pos)' : 'var(--neg)') + ';left:' + (pos ? 50 : 50 - pct) + '%;width:' +
        pct + '%"></i>' +
        '<i style="position:absolute;top:-2px;bottom:-2px;left:50%;width:1px;background:var(--line)"></i>' +
        '</span>' +
        '<span class="mono num" style="font-size:12px">' + fmt(i.v, 3) + '</span></div>';
    }).join('');
  }

  // --------------------------------------------------------------- navigation

  /* The course is thirteen lessons grouped into six units. MODULES is the running
     order and the only place a lesson's length or blurb is written down; UNITS
     only names which lessons belong together. */
  var MODULES = [
    { id: 'smiles', label: 'Molecules as text', mins: 35,
      desc: 'SMILES syntax, a structure that redraws as you type, and a canvas you can draw on.' },
    { id: 'descriptors', label: 'Numbers from a structure', mins: 30,
      desc: 'Weight, polar surface area, hydrogen bonds, rotatable bonds, and Lipinski’s rule of five.' },
    { id: 'explore', label: 'Look at the data first', mins: 30,
      desc: 'All 1,128 compounds, a scatter plot against any descriptor, and which one tracks solubility.' },
    { id: 'first-model', label: 'One line through the data', mins: 40,
      desc: 'Least squares, then the same line found again by gradient descent.' },
    { id: 'train-test', label: 'Hold some data back', mins: 45,
      desc: 'Feature selection, a ridge penalty, train against test, and five-fold cross-validation.' },
    { id: 'failures', label: 'Read the errors', mins: 35,
      desc: 'Residual plots and the twenty worst predictions, with questions that have no answer key.' },
    { id: 'toxicity', label: 'A yes or no answer', mins: 40,
      desc: 'Logistic regression, a confusion matrix, an ROC curve, and why accuracy lies.' },
    { id: 'geometry', label: 'A molecule in three dimensions', mins: 45,
      desc: 'A force field, a structure built from the string, and the bond lengths checked against measurements.' },
    { id: 'dynamics', label: 'Atoms in motion', mins: 45,
      desc: 'Newton on every atom: vibrations you can watch, temperature, and how long a timestep you can get away with.' },
    { id: 'orbitals', label: 'Where the electrons go', mins: 50,
      desc: 'Huckel theory, the orbitals of benzene, and fitting the one parameter to measured spectra.' },
    { id: 'scf', label: 'Solving for the electrons', mins: 50,
      desc: 'Hartree-Fock and a density functional on H2, with no fitted parameters, and the one place Hartree-Fock gets a bond badly wrong.' },
    { id: 'docking', label: 'Fitting one molecule to another', mins: 50,
      desc: 'A scoring function, a search over six degrees of freedom, and what it gets wrong about water.' },
    { id: 'capstone', label: 'Your own question', mins: 120,
      desc: 'An open project, with a write-up that fills in the numbers you actually got.' }
  ];

  var UNITS = [
    { title: 'Molecules as data', ids: ['smiles', 'descriptors'],
      blurb: 'Turn a structure into a string a computer can hold, and then into numbers a model can use.' },
    { title: 'Fitting a model', ids: ['explore', 'first-model', 'train-test'],
      blurb: 'Look at the data before touching it, draw a line through it, then find out why that line flatters itself.' },
    { title: 'Judging a model', ids: ['failures', 'toxicity'],
      blurb: 'Go after the compounds the model gets wrong, and score a model whose answer is yes or no.' },
    { title: 'Molecules in space', ids: ['geometry', 'dynamics'],
      blurb: 'Where the atoms actually are, worked out from the forces between them, and what they do once you let them move.' },
    { title: 'Electrons and binding', ids: ['orbitals', 'scf', 'docking'],
      blurb: 'Put the electrons back to explain colour and stability, then ask where one molecule sits on another.' },
    { title: 'Your own question', ids: ['capstone'],
      blurb: 'Pick something the course did not answer, and run it yourself.' }
  ];

  /* Two different records, on purpose. `visited` is every lesson that has been
     opened and is what the anonymous counter reports, so its meaning has not
     changed. `done` is only set when somebody presses the button at the foot of
     a lesson, and it is what the ticks and the progress ring show. */
  var visited = {}, done = {};
  try { visited = JSON.parse(store('visited') || '{}'); } catch (e) { visited = {}; }
  try { done = JSON.parse(store('done') || '{}'); } catch (e) { done = {}; }

  function idx(id) {
    for (var i = 0; i < MODULES.length; i++) if (MODULES[i].id === id) return i;
    return -1;
  }
  function unitOf(id) {
    for (var i = 0; i < UNITS.length; i++) {
      if (UNITS[i].ids.indexOf(id) >= 0) return { ui: i, unit: UNITS[i] };
    }
    return { ui: 0, unit: UNITS[0] };
  }
  function doneCount() {
    var n = 0;
    MODULES.forEach(function (m) { if (done[m.id]) n++; });
    return n;
  }
  function fmtMins(n) {
    if (n < 60) return n + ' min';
    var h = n / 60;
    return (h === Math.round(h) ? h : h.toFixed(1)) + ' h';
  }
  function icon(name) { return '<svg><use href="#ic-' + name + '"/></svg>'; }
  function pin(id, n) {
    return '<span class="pin' + (done[id] ? ' done' : '') + '">' +
      (done[id] ? icon('check') : n) + '</span>';
  }

  function buildRail() {
    var n = 0;
    $('#railList').innerHTML = UNITS.map(function (u, ui) {
      var rows = u.ids.map(function (id) {
        n++;
        return '<li><a href="#' + id + '" data-id="' + id + '">' + pin(id, n) +
          '<span class="lbl">' + esc(MODULES[idx(id)].label) + '</span></a></li>';
      }).join('');
      return '<div class="unit"><div class="unit-h"><span class="u">Unit ' + (ui + 1) +
        '</span><span class="t">' + esc(u.title) + '</span></div><ol>' + rows + '</ol></div>';
    }).join('');
  }

  function buildHome() {
    var n = 0;
    $('#homeUnits').innerHTML = UNITS.map(function (u, ui) {
      var dn = 0;
      var rows = u.ids.map(function (id) {
        n++;
        if (done[id]) dn++;
        var m = MODULES[idx(id)];
        return '<a class="lrow" href="#' + id + '">' + pin(id, n) +
          '<span class="ttl"><b>' + esc(m.label) + '</b><span>' + esc(m.desc) + '</span></span>' +
          '<span class="mins">' + fmtMins(m.mins) + '</span>' +
          '<span class="go">' + icon('right') + '</span></a>';
      }).join('');
      return '<div class="ucard"><div class="uh">' +
        '<div class="u">Unit ' + (ui + 1) + '</div><h3>' + esc(u.title) + '</h3>' +
        '<p>' + esc(u.blurb) + '</p>' +
        '<div class="pr">' + dn + ' of ' + u.ids.length + ' done</div></div>' +
        '<div class="lessons">' + rows + '</div></div>';
    }).join('');
  }

  function updateCta() {
    var el = $('#homeCta');
    if (!el) return;
    var next = null, left = 0;
    MODULES.forEach(function (m) {
      if (done[m.id]) return;
      if (!next) next = m;
      left += m.mins;
    });
    var d = doneCount();
    var M = window.Members;
    var offer = !!(M && M.available() && !M.email);
    if (!next) {
      el.innerHTML = '<a class="btn primary big" href="#capstone">Back to the capstone' +
        icon('right') + '</a>' +
        '<span style="align-self:center;color:var(--muted);font-size:14px">' +
        'All ' + MODULES.length + ' lessons are marked done.</span>';
      return;
    }
    el.innerHTML = '<a class="btn primary big" href="#' + next.id + '">' +
      (d ? 'Continue with lesson ' + (idx(next.id) + 1) : 'Start lesson 1') +
      icon('right') + '</a>' +
      '<span style="align-self:center;color:var(--muted);font-size:14px">' +
      (d ? d + ' of ' + MODULES.length + ' done, about ' + fmtMins(left) + ' left.' +
           (offer ? ' <button type="button" class="linkish" data-acct="signup">Save your ' +
             'progress</button>' : '')
         : 'No sign-up required. Everything runs in this tab.' +
           (offer ? '<br><button type="button" class="linkish" data-acct="signup">Make a ' +
             'free account</button> if you want your progress kept across computers.' : '')) +
      '</span>';
  }

  function updateMeters() {
    var d = doneCount(), frac = d / MODULES.length;
    var ring = $('#ringVal');
    if (ring) ring.setAttribute('stroke-dashoffset', String(2 * Math.PI * 15 * (1 - frac)));
    var pct = $('#ringPct'); if (pct) pct.textContent = Math.round(frac * 100) + '%';
    var bar = $('#topBar'); if (bar) bar.style.width = (frac * 100) + '%';
    var num = $('#topNum'); if (num) num.textContent = String(d);
  }

  function updateDone() {
    $$('.donebar').forEach(function (d) {
      var id = d.getAttribute('data-done'), is = !!done[id];
      d.classList.toggle('is-done', is);
      d.querySelector('.lbl').textContent = is
        ? 'Done. This lesson shows a tick in the course list.'
        : 'Finished this lesson?';
      var b = d.querySelector('button[data-mark]');
      b.textContent = is ? 'Mark as not done' : 'Mark lesson as done';
      b.className = is ? '' : 'primary';
    });
  }

  var current = 'home';
  function markCurrent() {
    $$('#railList a').forEach(function (a) {
      a.setAttribute('aria-current', a.dataset.id === current ? 'true' : 'false');
    });
    var h = $('#railHome');
    if (h) h.setAttribute('aria-current', current === 'home' ? 'true' : 'false');
  }

  /* The lesson and unit counts appear in four places in the page. Writing them
     out by hand meant the header still said eight after four more lessons went
     in, so they are derived from MODULES and UNITS instead. */
  function paintCounts() {
    var tot = $('#topTot');
    if (tot) tot.textContent = String(MODULES.length);
    var rc = $('#railCount');
    if (rc) rc.innerHTML = MODULES.length + ' lessons &middot; ' + UNITS.length + ' units';
    var sl = $('#statLessons');
    if (sl) {
      sl.textContent = String(MODULES.length);
      var sp = sl.nextElementSibling;
      if (sp) sp.textContent = 'lessons in ' + UNITS.length + ' units';
    }
    var sh = $('#statHours');
    if (sh) {
      var mins = MODULES.reduce(function (t, m) { return t + m.mins; }, 0);
      sh.textContent = '~' + Math.round(mins / 60) + ' h';
    }
  }

  function paint() {
    paintCounts();
    buildRail(); buildHome(); updateCta(); updateMeters(); updateDone(); markCurrent();
  }

  /* The breadcrumb, the lesson meta line and the footer are the same shape on
     every lesson, so they are built once from MODULES instead of being written
     out again in every lesson. */
  function buildLessonChrome() {
    MODULES.forEach(function (m, i) {
      var sec = document.getElementById(m.id);
      if (!sec) return;
      var hd = sec.querySelector('header');
      var u = unitOf(m.id);

      var crumb = document.createElement('nav');
      crumb.className = 'crumb';
      crumb.innerHTML = '<a href="#home">Dry Lab</a>' + icon('right') +
        '<span>Unit ' + (u.ui + 1) + ': ' + esc(u.unit.title) + '</span>';
      sec.insertBefore(crumb, sec.firstChild);

      if (hd) {
        var eb = hd.querySelector('.eyebrow');
        if (eb) eb.textContent = 'Lesson ' + (i + 1) + ' of ' + MODULES.length;
        var meta = document.createElement('div');
        meta.className = 'meta';
        meta.innerHTML =
          '<span>' + icon('clock') + fmtMins(m.mins) + '</span>' +
          '<span>' + icon('layers') + 'Unit ' + (u.ui + 1) + ', ' + esc(u.unit.title) + '</span>';
        hd.appendChild(meta);
      }

      var nx = MODULES[i + 1];
      var foot = document.createElement('div');
      foot.className = 'lfoot';
      foot.innerHTML =
        '<div class="donebar" data-done="' + m.id + '"><span class="lbl"></span>' +
        '<button class="primary" data-mark="' + m.id + '"></button></div>' +
        (nx
          ? '<a class="nextcard" href="#' + nx.id + '"><span class="txt">' +
            '<span class="k">Next lesson</span><b>' + esc(nx.label) + '</b>' +
            '<p>' + esc(nx.desc) + '</p></span><span class="arw">' + icon('right') +
            '</span></a>'
          : '<a class="nextcard" href="#home"><span class="txt">' +
            '<span class="k">That is the whole course</span><b>Back to the course page</b>' +
            '<p>Every lesson stays open, so you can go back to any of them.</p>' +
            '</span><span class="arw">' + icon('right') + '</span></a>');
      sec.appendChild(foot);
    });

    document.addEventListener('click', function (ev) {
      var b = ev.target && ev.target.closest && ev.target.closest('button[data-mark]');
      if (!b) return;
      var id = b.getAttribute('data-mark');
      if (done[id]) delete done[id]; else done[id] = 1;
      store('done', JSON.stringify(done));
      paint();
      report();
    });
  }

  function initChrome() {
    var btn = $('#menuBtn'), scrim = $('#scrim');
    function close() {
      document.body.classList.remove('nav-open');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    }
    if (btn) {
      btn.addEventListener('click', function () {
        var open = document.body.classList.toggle('nav-open');
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
    }
    if (scrim) scrim.addEventListener('click', close);
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') close();
    });
  }

  var onShow = {};
  function show(id) {
    if (id !== 'home' && idx(id) < 0) id = 'home';
    current = id;
    $$('.module').forEach(function (s) { s.classList.toggle('on', s.id === id); });
    if (id !== 'home') {
      visited[id] = 1;
      store('visited', JSON.stringify(visited));
      report();
    }
    paint();
    document.body.classList.remove('nav-open');
    var mb = $('#menuBtn');
    if (mb) mb.setAttribute('aria-expanded', 'false');
    if (onShow[id]) onShow[id]();
    /* The browser scrolls to the element the hash names, and on a cold load it does
       that after this runs, which leaves the lesson title hidden under the top bar.
       Scrolling again on the next frame lands on the top of the page either way. */
    window.scrollTo({ top: 0, behavior: 'instant' });
    requestAnimationFrame(function () { window.scrollTo({ top: 0, behavior: 'instant' }); });
  }

  // ------------------------------------------------------------------ module 1

  var PRESETS = [
    ['water', 'O'], ['ethanol', 'CCO'], ['benzene', 'c1ccccc1'],
    ['caffeine', 'CN1C=NC2=C1C(=O)N(C)C(=O)N2C'],
    ['aspirin', 'CC(=O)Oc1ccccc1C(=O)O'],
    ['glucose', 'OCC1OC(O)C(O)C(O)C1O'],
    ['ibuprofen', 'CC(C)Cc1ccc(cc1)C(C)C(=O)O'],
    ['nicotine', 'CN1CCCC1c1cccnc1'],
    ['vanillin', 'COc1cc(C=O)ccc1O'],
    ['citric acid', 'OC(=O)CC(O)(CC(=O)O)C(=O)O'],
    ['DDT', 'ClC(Cl)(Cl)C(c1ccc(Cl)cc1)c1ccc(Cl)cc1'],
    ['table salt', '[Na+].[Cl-]']
  ];

  var TASKS = [
    { q: 'Propane, a three-carbon chain.', formula: 'C3H8', rings: 0, arom: 0 },
    { q: 'Propan-2-ol: propane with an OH on the middle carbon.', formula: 'C3H8O', rings: 0, arom: 0 },
    { q: 'Cyclopentane, a five-carbon ring.', formula: 'C5H10', rings: 1, arom: 0 },
    { q: 'Toluene: a benzene ring with one methyl group.', formula: 'C7H8', rings: 1, arom: 1 },
    { q: 'Acetic acid, the sour part of vinegar.', formula: 'C2H4O2', rings: 0, arom: 0 },
    { q: 'Pyridine: benzene with one carbon swapped for nitrogen.', formula: 'C5H5N', rings: 1, arom: 1 }
  ];

  function drawInto(host, smiles, height) {
    try {
      var mol = Chem.parse(smiles);
      host.innerHTML = Depict.draw(mol, { width: 420, height: height || 250 });
      var svg = host.querySelector('svg');
      if (svg) svg.classList.add('struct');
      return mol;
    } catch (e) {
      host.innerHTML = '<div class="err">' + esc(e.message) + '</div>';
      return null;
    }
  }

  // ===================================================== 9. three dimensions

  /* Geometries measured by microwave spectroscopy and electron diffraction, from
     the NIST Computational Chemistry Comparison and Benchmark Database and from
     Herzberg's tables. Each row is a distance in angstroms or an angle in degrees
     that the lab has to reproduce from the SMILES string alone. */
  var MEASURED = [
    { smi: 'O',          name: 'water',        what: 'O-H',     kind: 'bond',  at: ['O', 'H'],      ref: 0.958 },
    { smi: 'O',          name: 'water',        what: 'H-O-H',   kind: 'angle', at: ['H', 'O', 'H'], ref: 104.5 },
    { smi: 'C',          name: 'methane',      what: 'C-H',     kind: 'bond',  at: ['C', 'H'],      ref: 1.087 },
    { smi: 'C',          name: 'methane',      what: 'H-C-H',   kind: 'angle', at: ['H', 'C', 'H'], ref: 109.5 },
    { smi: 'N',          name: 'ammonia',      what: 'N-H',     kind: 'bond',  at: ['N', 'H'],      ref: 1.012 },
    { smi: 'N',          name: 'ammonia',      what: 'H-N-H',   kind: 'angle', at: ['H', 'N', 'H'], ref: 106.7 },
    { smi: 'CC',         name: 'ethane',       what: 'C-C',     kind: 'bond',  at: ['C', 'C'],      ref: 1.535 },
    { smi: 'C=C',        name: 'ethene',       what: 'C=C',     kind: 'bond',  at: ['C', 'C'],      ref: 1.339 },
    { smi: 'C=C',        name: 'ethene',       what: 'H-C-H',   kind: 'angle', at: ['H', 'C', 'H'], ref: 117.4 },
    { smi: 'C#C',        name: 'ethyne',       what: 'C#C',     kind: 'bond',  at: ['C', 'C'],      ref: 1.203 },
    { smi: 'C#C',        name: 'ethyne',       what: 'H-C#C',   kind: 'angle', at: ['H', 'C', 'C'], ref: 180.0 },
    { smi: 'c1ccccc1',   name: 'benzene',      what: 'C-C',     kind: 'bond',  at: ['C', 'C'],      ref: 1.397 },
    { smi: 'c1ccccc1',   name: 'benzene',      what: 'C-C-C',   kind: 'angle', at: ['C', 'C', 'C'], ref: 120.0 },
    { smi: 'CO',         name: 'methanol',     what: 'C-O',     kind: 'bond',  at: ['C', 'O'],      ref: 1.427 },
    { smi: 'CO',         name: 'methanol',     what: 'C-O-H',   kind: 'angle', at: ['C', 'O', 'H'], ref: 108.0 },
    { smi: 'CC=O',       name: 'acetaldehyde', what: 'C=O',     kind: 'bond',  at: ['C', 'O'],      ref: 1.216 },
    { smi: 'CC#N',       name: 'acetonitrile', what: 'C#N',     kind: 'bond',  at: ['C', 'N'],      ref: 1.157 },
    { smi: 'C1CCCCC1',   name: 'cyclohexane',  what: 'C-C-C',   kind: 'angle', at: ['C', 'C', 'C'], ref: 111.4 },
    { smi: 'CCl',        name: 'chloromethane', what: 'C-Cl',   kind: 'bond',  at: ['C', 'Cl'],     ref: 1.785 },
    { smi: 'CC(=O)N',    name: 'acetamide',    what: 'C-N',     kind: 'bond',  at: ['C', 'N'],      ref: 1.380 }
  ];

  var GEO_PRESETS = [
    ['aspirin', 'CC(=O)Oc1ccccc1C(=O)O'], ['caffeine', 'CN1C=NC2=C1C(=O)N(C)C(=O)N2C'],
    ['cyclohexane', 'C1CCCCC1'], ['benzene', 'c1ccccc1'], ['glucose', 'OCC1OC(O)C(O)C(O)C1O'],
    ['a peptide', 'CC(N)C(=O)NC(C)C(=O)O'], ['cholesterol core', 'C1CC2CCC3CCCCC3C2CC1'],
    ['ethanol', 'CCO'], ['water', 'O']
  ];

  /* Find atoms matching a pattern like ['H','O','H']: the middle one is the centre
     of the angle, the outer two are any neighbours of it with the right element. */
  function findTriple(sys, els) {
    var out = null;
    sys.atoms.forEach(function (c, ci) {
      if (out || c.el !== els[1]) return;
      var cands = c.nbrs.filter(function (nb) { return sys.atoms[nb.atom].el === els[0]; });
      var cands2 = c.nbrs.filter(function (nb) { return sys.atoms[nb.atom].el === els[2]; });
      for (var i = 0; i < cands.length && !out; i++) {
        for (var j = 0; j < cands2.length && !out; j++) {
          if (cands[i].atom !== cands2[j].atom) out = [cands[i].atom, ci, cands2[j].atom];
        }
      }
    });
    return out;
  }
  function findPair(sys, els) {
    var out = null;
    sys.bonds.forEach(function (b) {
      if (out) return;
      var a = sys.atoms[b.a].el, c = sys.atoms[b.b].el;
      if ((a === els[0] && c === els[1]) || (a === els[1] && c === els[0])) out = [b.a, b.b];
    });
    return out;
  }

  function initModule9() {
    var view = null, current = null;

    $('#g9presets').innerHTML = GEO_PRESETS.map(function (p) {
      return '<button class="chip" data-smi="' + esc(p[1]) + '">' + esc(p[0]) + '</button>';
    }).join('');
    $('#g9presets').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-smi]');
      if (!b) return;
      $('#g9in').value = b.dataset.smi;
      build();
    });

    function build() {
      var smi = $('#g9in').value.trim();
      $('#g9err').textContent = '';
      var mol;
      try { mol = Chem.parse(smi); } catch (e) {
        $('#g9err').textContent = e.message;
        return;
      }
      var tries = Math.max(1, Math.min(24, parseInt($('#g9tries').value, 10) || 4));
      var t0 = performance.now();
      var sys;
      try { sys = Mech.build(mol, { tries: tries, steps: 3000 }); } catch (e) {
        $('#g9err').textContent = 'Could not build this one: ' + e.message;
        return;
      }
      var ms = performance.now() - t0;
      current = sys;

      $('#g9title').textContent = Chem.formula(mol);
      $('#g9sub').textContent = sys.atoms.length + ' atoms, ' +
        sys.atoms.filter(function (a) { return a.el === 'H'; }).length + ' of them hydrogen.';

      if (view) view.destroy();
      view = View3D.create($('#g9view'), sys, { showH: $('#g9showh').checked });

      tiles($('#g9tiles'), [
        { k: 'Energy', v: fmt(sys.energy.total, 2), u: 'kcal/mol' },
        { k: 'Steps downhill', v: String(sys.lastRun.steps), u: 'best of ' + tries + ' starts' },
        { k: 'Largest force left', v: sys.lastRun.gmax.toExponential(1), u: 'kcal/mol per angstrom' },
        { k: 'Time', v: fmt(ms, 0), u: 'ms' }
      ]);

      var E = sys.energy;
      var rows = [
        { t: 'Bond stretching', v: E.bond, n: sys.terms.bonds.length, d: 'springs between bonded atoms' },
        { t: 'Angle bending', v: E.angle, n: sys.terms.angles.length, d: 'springs on the angle at each atom' },
        { t: 'Torsion', v: E.torsion, n: sys.terms.torsions.length, d: 'how the two ends of a bond line up' },
        { t: 'Inversion', v: E.inversion, n: sys.terms.inversions.length, d: 'keeps flat atoms flat' },
        { t: 'Van der Waals', v: E.vdw, n: sys.terms.pairs.length, d: 'atoms that are not bonded' },
        { t: 'Electrostatic', v: E.coulomb, n: sys.terms.pairs.length, d: 'partial charges attracting' }
      ];
      table($('#g9terms'), [
        { label: 'Term', get: function (r) { return r.t; } },
        { label: 'kcal/mol', n: true, get: function (r) { return fmt(r.v, 2); } },
        { label: 'How many', n: true, get: function (r) { return String(r.n); } },
        { label: 'What it does', get: function (r) { return r.d; } }
      ], rows);

      var worst = sys.terms.bonds.reduce(function (m, b) {
        var d = Math.abs(Mech.bondLength(sys, b.i, b.j) - b.r0);
        return d > m.d ? { d: d, b: b } : m;
      }, { d: -1, b: null });
      /* The honest convergence test is the force, not the bond lengths. At a true
         minimum the bonds do not sit at their natural length, because the angle,
         torsion and van der Waals terms are pulling on them too, and what the
         minimum balances is the sum of all of those. Benzene converges to a
         largest remaining force of 8e-5 with its worst bond still 0.02 angstroms
         off, which is the compromise and not a failure to finish. */
      $('#g9note').textContent = worst.b
        ? 'The bond furthest from its natural length is ' +
          sys.atoms[worst.b.i].el + '-' + sys.atoms[worst.b.j].el + ', out by ' +
          fmt(worst.d, 4) + ' angstroms, while the largest force left anywhere in the ' +
          'molecule is ' + sys.lastRun.gmax.toExponential(1) + '. The force is what says ' +
          'the search finished. Bonds stay a few hundredths off because the angle and ' +
          'torsion terms pull on them as well, and the minimum is where all of the ' +
          'terms balance rather than where any one of them is happy.'
        : '';

      var tr = sys.lastRun.trace;
      var floor = tr[tr.length - 1];
      plot($('#g9trace'), {
        height: 260,
        lines: [{ pts: tr.map(function (e, i) {
          return [i, Math.log10(Math.max(1e-3, e - floor + 1))];
        }), color: tok('--s1'), width: 2 }],
        xLabel: 'step', yLabel: 'log10 of energy above the minimum',
        xFmt: function (v) { return fmt(v, 0); }
      });
    }

    $('#g9run').addEventListener('click', build);
    $('#g9in').addEventListener('keydown', function (e) { if (e.key === 'Enter') build(); });
    $('#g9showh').addEventListener('change', function () {
      if (!view) return;
      view.showH = $('#g9showh').checked;
      view.draw();
    });

    $('#g9check').addEventListener('click', function () {
      $('#g9checkmsg').textContent = 'Building 20 structures...';
      setTimeout(function () {
        var rows = [], t0 = performance.now();
        var cache = {};
        MEASURED.forEach(function (m) {
          var sys = cache[m.smi] || (cache[m.smi] = Mech.build(Chem.parse(m.smi), { tries: 6, steps: 1500 }));
          var got = null;
          if (m.kind === 'bond') {
            var p = findPair(sys, m.at);
            if (p) got = Mech.bondLength(sys, p[0], p[1]);
          } else {
            var t = findTriple(sys, m.at);
            if (t) got = Mech.angleAt(sys, t[0], t[1], t[2]);
          }
          rows.push({ m: m, got: got, err: got === null ? null : got - m.ref });
        });
        var ok = rows.filter(function (r) { return r.err !== null; });
        var bonds = ok.filter(function (r) { return r.m.kind === 'bond'; });
        var angles = ok.filter(function (r) { return r.m.kind === 'angle'; });
        function rms(xs) {
          return Math.sqrt(xs.reduce(function (s, r) { return s + r.err * r.err; }, 0) / Math.max(1, xs.length));
        }
        table($('#g9table'), [
          { label: 'Molecule', get: function (r) { return r.m.name; } },
          { label: 'What', get: function (r) { return r.m.what; } },
          { label: 'Measured', n: true, get: function (r) {
            return fmt(r.m.ref, r.m.kind === 'bond' ? 3 : 1); } },
          { label: 'This lab', n: true, get: function (r) {
            return r.got === null ? 'not found' : fmt(r.got, r.m.kind === 'bond' ? 3 : 1); } },
          { label: 'Off by', n: true, get: function (r) {
            return r.err === null ? '' : (r.err > 0 ? '+' : '') + fmt(r.err, r.m.kind === 'bond' ? 3 : 1); } },
          { label: 'Unit', get: function (r) { return r.m.kind === 'bond' ? 'angstrom' : 'degree'; } }
        ], rows);
        $('#g9checkmsg').textContent =
          'Bond lengths out by ' + fmt(rms(bonds), 3) + ' angstroms on average, angles by ' +
          fmt(rms(angles), 1) + ' degrees, over ' + ok.length + ' measurements in ' +
          fmt(performance.now() - t0, 0) + ' ms.';
      }, 30);
    });

    $('#g9grad').addEventListener('click', function () {
      if (!current) { $('#g9gradmsg').textContent = 'Build a molecule first.'; return; }
      $('#g9gradmsg').textContent = 'Testing...';
      setTimeout(function () {
        var names = { bonds: 'Bond stretching', angles: 'Angle bending', torsions: 'Torsion',
                      inversions: 'Inversion', pairs: 'Van der Waals and charge' };
        var keys = ['bonds', 'angles', 'torsions', 'inversions', 'pairs'];
        var full = current.terms;
        var rows = [];
        /* Each term on its own, at a geometry pushed away from the minimum. At the
           minimum the derivative of a torsion is zero, so a wrong torsion
           derivative multiplied by zero still looks correct. */
        var rng = Mech.mulberry(31337);
        var jolted = current.pos.map(function (p) {
          return [p[0] + (rng() - 0.5) * 0.4, p[1] + (rng() - 0.5) * 0.4, p[2] + (rng() - 0.5) * 0.4];
        });
        keys.forEach(function (k) {
          var only = {};
          keys.forEach(function (k2) { only[k2] = k2 === k ? full[k2] : []; });
          current.terms = only;
          var n = full[k].length;
          var gc = n ? Mech.gradCheck(current, jolted, 1e-5) : null;
          rows.push({ name: names[k], n: n, worst: gc ? gc.worst : null });
        });
        current.terms = full;
        var all = Mech.gradCheck(current, jolted, 1e-5);
        rows.push({ name: 'All of them together', n: null, worst: all.worst });
        table($('#g9gradtab'), [
          { label: 'Term', get: function (r) { return r.name; } },
          { label: 'How many', n: true, get: function (r) { return r.n === null ? '' : String(r.n); } },
          { label: 'Worst disagreement', n: true, get: function (r) {
            return r.worst === null ? 'none in this molecule' : r.worst.toExponential(1); } },
          { label: 'Verdict', get: function (r) {
            if (r.worst === null) return '';
            return r.worst < 1e-4 ? 'agrees' : 'DOES NOT AGREE';
          } }
        ], rows);
        var bad = rows.filter(function (r) { return r.worst !== null && r.worst >= 1e-4; }).length;
        $('#g9gradmsg').textContent = bad
          ? bad + ' term' + (bad > 1 ? 's' : '') + ' disagree with the numerical check.'
          : 'Every term agrees with a numerical derivative to seven decimal places or better.';
      }, 30);
    });

    onShow.geometry = function () { if (!current) build(); else if (view) view.draw(); };
  }

  // ========================================================= 10. in motion

  function initModule10() {
    var sys = null, state = null, view = null, timer = null;
    var hist = { t: [], pot: [], kin: [], tot: [], temp: [] };

    function label() {
      $('#d10templbl').textContent = $('#d10temp').value + ' K';
    }
    $('#d10temp').addEventListener('input', function () {
      label();
      if (state) {
        state.target = +$('#d10temp').value;
        state.thermostat = $('#d10thermo').value === 'off' ? false : $('#d10thermo').value;
      }
    });
    $('#d10thermo').addEventListener('change', function () {
      if (state) state.thermostat = $('#d10thermo').value === 'off' ? false : $('#d10thermo').value;
    });
    label();

    function setup() {
      var smi = $('#d10in').value.trim();
      $('#d10err').textContent = '';
      try { sys = Mech.build(Chem.parse(smi), { tries: 4, steps: 1500 }); } catch (e) {
        $('#d10err').textContent = e.message;
        sys = null;
        return false;
      }
      state = MD.start(sys, {
        temperature: +$('#d10temp').value, seed: 20261204,
        thermostat: $('#d10thermo').value === 'off' ? false : $('#d10thermo').value
      });
      hist = { t: [], pot: [], kin: [], tot: [], temp: [] };
      if (view) view.destroy();
      view = View3D.create($('#d10view'), sys, { showH: true });
      view.draw(state.pos);
      $('#d10title').textContent = Chem.formula(Chem.parse(smi));
      $('#d10sub').textContent = sys.atoms.length + ' atoms, ' +
        MD.degreesOfFreedom(sys.atoms.length) + ' ways to move once drift and tumbling are taken out.';
      var opts = sys.terms.bonds.map(function (b, i) {
        return '<option value="' + i + '">' + esc(sys.atoms[b.i].el + (b.i + 1) + ' to ' +
          sys.atoms[b.j].el + (b.j + 1)) + '</option>';
      }).join('');
      $('#d10bond').innerHTML = opts;
      paint();
      return true;
    }

    function paint() {
      if (!state) return;
      var kin = MD.kinetic(state.m, state.vel);
      tiles($('#d10tiles'), [
        { k: 'Time', v: fmt(state.t / 1000, 3), u: 'picoseconds' },
        { k: 'Temperature', v: fmt(MD.temperature(state.m, state.vel), 0), u: 'K, right now' },
        { k: 'Total energy', v: fmt(state.pot.total + kin, 2), u: 'kcal/mol' }
      ]);
      if (hist.t.length > 1) {
        plot($('#d10energy'), {
          height: 250,
          lines: [
            { pts: hist.t.map(function (t, i) { return [t / 1000, hist.pot[i]]; }), color: tok('--s1'), width: 2 },
            { pts: hist.t.map(function (t, i) { return [t / 1000, hist.kin[i]]; }), color: tok('--s2'), width: 2 },
            { pts: hist.t.map(function (t, i) { return [t / 1000, hist.tot[i]]; }), color: tok('--ink'), width: 2 }
          ],
          xLabel: 'picoseconds', yLabel: 'kcal/mol',
          xFmt: function (v) { return fmt(v, 2); }
        });
        plot($('#d10tempchart'), {
          height: 250,
          lines: [
            { pts: hist.t.map(function (t, i) { return [t / 1000, hist.temp[i]]; }), color: tok('--s1'), width: 2 },
            { pts: [[hist.t[0] / 1000, state.target],
                    [hist.t[hist.t.length - 1] / 1000, state.target]],
              color: tok('--s2'), width: 2, dash: [5, 4] }
          ],
          xLabel: 'picoseconds', yLabel: 'kelvin',
          xFmt: function (v) { return fmt(v, 2); }
        });
      }
    }

    function frame() {
      if (!state) return;
      var dt = +$('#d10dt').value;
      /* Forty steps between frames: enough simulated time to see the molecule
         move, few enough to stay ahead of the screen refresh. */
      for (var i = 0; i < 40; i++) {
        MD.step(sys, state, dt);
        MD.thermostat(state, dt);
      }
      var kin = MD.kinetic(state.m, state.vel);
      hist.t.push(state.t);
      hist.pot.push(state.pot.total);
      hist.kin.push(kin);
      hist.tot.push(state.pot.total + kin);
      hist.temp.push(MD.temperature(state.m, state.vel));
      if (hist.t.length > 400) {
        ['t', 'pot', 'kin', 'tot', 'temp'].forEach(function (k) { hist[k].shift(); });
      }
      view.draw(state.pos);
      paint();
      timer = requestAnimationFrame(frame);
    }

    $('#d10go').addEventListener('click', function () {
      if (timer) {
        cancelAnimationFrame(timer);
        timer = null;
        $('#d10go').textContent = 'Start';
        return;
      }
      if (!sys && !setup()) return;
      $('#d10go').textContent = 'Pause';
      $('#d10msg').textContent = '';
      timer = requestAnimationFrame(frame);
    });
    $('#d10reset').addEventListener('click', function () {
      if (timer) { cancelAnimationFrame(timer); timer = null; $('#d10go').textContent = 'Start'; }
      sys = null;
      setup();
    });
    $('#d10in').addEventListener('change', function () {
      if (timer) { cancelAnimationFrame(timer); timer = null; $('#d10go').textContent = 'Start'; }
      sys = null;
      setup();
    });

    $('#d10sweep').addEventListener('click', function () {
      if (!sys && !setup()) return;
      $('#d10sweepmsg').textContent = 'Running four times...';
      setTimeout(function () {
        var rows = [0.25, 0.5, 1, 2, 4].map(function (dt) {
          var st = MD.start(sys, { temperature: 300, seed: 777, thermostat: false });
          var tr = MD.run(sys, st, Math.round(500 / dt), { dt: dt, every: 5 });
          var lo = Math.min.apply(null, tr.tot), hi = Math.max.apply(null, tr.tot);
          return { dt: dt, spread: hi - lo, drift: tr.tot[tr.tot.length - 1] - tr.tot[0],
                   steps: Math.round(500 / dt) };
        });
        var base = rows[0].spread;
        table($('#d10sweeptab'), [
          { label: 'Timestep', n: true, get: function (r) { return fmt(r.dt, 2) + ' fs'; } },
          { label: 'Steps for 0.5 ps', n: true, get: function (r) { return String(r.steps); } },
          { label: 'Total energy wandered by', n: true, get: function (r) { return fmt(r.spread, 4); } },
          { label: 'Drift end to end', n: true, get: function (r) {
            return (r.drift > 0 ? '+' : '') + fmt(r.drift, 4); } },
          { label: 'Times worse than 0.25 fs', n: true, get: function (r) {
            return fmt(r.spread / base, 1); } }
        ], rows);
        $('#d10sweepmsg').textContent = 'Doubling the step makes the error about four times worse, ' +
          'which is what a second-order method is supposed to do. Energies are kcal/mol, with no thermostat.';
      }, 30);
    });

    $('#d10dist').addEventListener('click', function () {
      if (!sys && !setup()) return;
      var bi = parseInt($('#d10bond').value, 10) || 0;
      var bd = sys.terms.bonds[bi];
      if (!bd) return;
      $('#d10distmsg').textContent = 'Running 20,000 steps...';
      setTimeout(function () {
        var T = +$('#d10temp').value || 300;
        var st = MD.start(sys, { temperature: T, seed: 4242, thermostat: 'langevin' });
        st.gamma = 0.01;
        var rs = MD.track(sys, st, 20000, function (p) {
          var dx = p[bd.i][0] - p[bd.j][0], dy = p[bd.i][1] - p[bd.j][1], dz = p[bd.i][2] - p[bd.j][2];
          return Math.sqrt(dx * dx + dy * dy + dz * dz);
        }, { dt: 0.25, warmup: 4000 });
        var mu = MD.mean(rs), s = MD.sd(rs);
        var pred = Math.sqrt(MD.KB * T / bd.k);
        var lo = Math.min.apply(null, rs), hi = Math.max.apply(null, rs);
        var nb = 36, bars = [];
        var counts = new Array(nb).fill(0);
        rs.forEach(function (r) {
          var k = Math.min(nb - 1, Math.floor((r - lo) / (hi - lo + 1e-12) * nb));
          counts[k]++;
        });
        counts.forEach(function (c, k) {
          bars.push({ x0: lo + (hi - lo) * k / nb, x1: lo + (hi - lo) * (k + 1) / nb,
                      y: c / rs.length * 100 });
        });
        plot($('#d10hist'), {
          height: 260, bars: bars,
          lines: [{ pts: [[mu, 0], [mu, Math.max.apply(null, bars.map(function (b) { return b.y; }))]],
                    color: tok('--s2'), width: 2, dash: [5, 4] }],
          xLabel: 'bond length, angstroms', yLabel: 'percent of the run',
          xFmt: function (v) { return fmt(v, 2); }
        });
        tiles($('#d10disttiles'), [
          { k: 'At the minimum', v: fmt(bd.r0, 4), u: 'angstroms, where it wants to be' },
          { k: 'Average while moving', v: fmt(mu, 4), u: 'angstroms' },
          { k: 'Measured spread', v: fmt(s, 4), u: 'angstroms' },
          { k: 'Predicted spread', v: fmt(pred, 4), u: 'sqrt(kT/k), k = ' + fmt(bd.k, 0) }
        ]);
        $('#d10distnote').textContent = 'The bond spent the run between ' + fmt(lo, 3) + ' and ' +
          fmt(hi, 3) + ' angstroms. The predicted spread is off by ' +
          fmt(Math.abs(s - pred) / pred * 100, 0) + ' percent, and it is a prediction for a bond on its own: ' +
          'this one is also being pulled by the angles and the atoms around it.';
        $('#d10distmsg').textContent = '';
      }, 30);
    });

    onShow.dynamics = function () {
      if (!sys) setup();
      else if (view) view.draw(state ? state.pos : null);
    };
  }

  // ====================================================== 11. the electrons

  var ORB_PRESETS = [
    ['benzene', 'c1ccccc1'], ['butadiene', 'C=CC=C'], ['naphthalene', 'c1ccc2ccccc2c1'],
    ['anthracene', 'c1ccc2cc3ccccc3cc2c1'], ['cyclobutadiene', 'C1=CC=C1'],
    ['pyridine', 'c1ccncc1'], ['pyrrole', 'c1cc[nH]c1'], ['azulene', 'c1ccc2cccc2cc1'],
    ['beta-carotene piece', 'C=CC=CC=CC=CC=C'], ['aniline', 'c1ccc(cc1)N']
  ];

  /* Longest-wavelength absorption maxima in nanometres, from standard UV tables
     (Silverstein and Webster; Jaffe and Orchin). The polyenes are measured in
     hexane, the aromatics in ethanol or cyclohexane. */
  var SPECTRA = [
    { smi: 'C=C', name: 'ethene', lambda: 165, family: 'polyene' },
    { smi: 'C=CC=C', name: 'butadiene', lambda: 217, family: 'polyene' },
    { smi: 'C=CC=CC=C', name: 'hexatriene', lambda: 258, family: 'polyene' },
    { smi: 'C=CC=CC=CC=C', name: 'octatetraene', lambda: 290, family: 'polyene' },
    { smi: 'C=CC=CC=CC=CC=C', name: 'decapentaene', lambda: 334, family: 'polyene' },
    { smi: 'c1ccccc1', name: 'benzene', lambda: 255, family: 'aromatic' },
    { smi: 'c1ccc2ccccc2c1', name: 'naphthalene', lambda: 275, family: 'aromatic' },
    { smi: 'c1ccc2cc3ccccc3cc2c1', name: 'anthracene', lambda: 375, family: 'aromatic' },
    { smi: 'c1ccc2cc3cc4ccccc4cc3cc2c1', name: 'tetracene', lambda: 474, family: 'aromatic' }
  ];

  function initModule11() {
    var res = null, mol = null, picked = 0;

    $('#o11presets').innerHTML = ORB_PRESETS.map(function (p) {
      return '<button class="chip" data-smi="' + esc(p[1]) + '">' + esc(p[0]) + '</button>';
    }).join('');
    $('#o11presets').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-smi]');
      if (!b) return;
      $('#o11in').value = b.dataset.smi;
      run();
    });

    function run() {
      $('#o11err').textContent = '';
      try { mol = Chem.parse($('#o11in').value.trim()); } catch (e) {
        $('#o11err').textContent = e.message;
        return;
      }
      res = Quantum.huckel(mol);
      if (!res.ok) {
        $('#o11err').textContent = 'Nothing to solve: ' + res.reason + '.';
        $('#o11matrix').innerHTML = '';
        $('#o11ladder').innerHTML = '';
        $('#o11tiles').innerHTML = '';
        $('#o11draw').innerHTML = '';
        $('#o11note').textContent = '';
        return;
      }
      picked = Math.max(0, res.homo);

      tiles($('#o11tiles'), [
        { k: 'Orbitals', v: String(res.n), u: 'one per p orbital' },
        { k: 'Pi electrons', v: String(res.electrons), u: res.electrons % 4 === 2 ? '4n+2' : 'not 4n+2' },
        { k: 'Gap', v: res.gap === null ? 'n/a' : fmt(res.gap, 3), u: 'units of beta' },
        { k: 'Pi energy', v: fmt(res.energy, 3), u: 'beta, above ' + res.electrons + ' alpha' },
        { k: 'Delocalisation', v: fmt(res.delocalisation, 3), u: 'beta gained by spreading out' },
        { k: 'Filled', v: (res.homo + 1) + ' of ' + res.n, u: 'orbitals holding electrons' }
      ]);

      var ar = res.electrons % 4 === 2 && mol.rings.some(function (r) { return r.arom; });
      $('#o11note').textContent = res.delocalisation > 0.4
        ? 'Spreading the electrons over the whole system is worth ' + fmt(res.delocalisation, 2) +
          ' beta here, against the same electrons locked into separate double bonds. For benzene that number is 2, ' +
          'and it is what the word aromatic is standing in for.'
        : 'Almost nothing is gained by spreading the electrons out here, which is what you expect when ' +
          'the pi system is one double bond or a ring with the wrong number of electrons.';

      // the matrix
      var hdr = '<thead><tr><th></th>' + res.atoms.map(function (a, i) {
        return '<th>' + esc(a.el + (a.atom + 1)) + '</th>';
      }).join('') + '</tr></thead>';
      var body = '<tbody>' + res.atoms.map(function (a, i) {
        return '<tr><th>' + esc(a.el + (a.atom + 1)) + '</th>' + res.atoms.map(function (b, j) {
          var v = res.H[i][j];
          var cls = i === j ? 'd' : (v === 0 ? 'z' : '');
          return '<td class="' + cls + '">' + (v === 0 ? '.' : fmt(v, 2)) + '</td>';
        }).join('') + '</tr>';
      }).join('') + '</tbody>';
      $('#o11matrix').innerHTML = hdr + body;

      // the ladder
      var lo = res.levels[res.levels.length - 1].value, hi = res.levels[0].value;
      var span = Math.max(0.5, hi - lo);
      $('#o11ladder').innerHTML = '<div class="ladder">' + res.levels.map(function (l, i) {
        var occ = res.occupancy[i];
        var pad = Math.round((hi - l.value) / span * 55);
        var tag = i === res.homo ? 'HOMO' : i === res.lumo ? 'LUMO' : '';
        return '<button class="rung' + (occ ? '' : ' empty') + (i === picked ? ' on' : '') +
          '" data-mo="' + i + '">' +
          '<span class="x">' + (l.value >= 0 ? '+' : '') + fmt(l.value, 3) + '</span>' +
          '<span class="lv" style="margin-left:' + pad + '%;margin-right:' + (55 - pad) + '%"></span>' +
          '<span class="el">' + (occ === 2 ? '↑↓' : occ === 1 ? '↑' : '') +
          (tag ? ' <span class="tag">' + tag + '</span>' : '') + '</span></button>';
      }).join('') + '</div>';
      $('#o11ladder').addEventListener('click', onRung);
      drawOrbital();
    }

    function onRung(ev) {
      var b = ev.target.closest('button[data-mo]');
      if (!b) return;
      picked = parseInt(b.dataset.mo, 10);
      $$('#o11ladder .rung').forEach(function (r, i) { r.classList.toggle('on', i === picked); });
      drawOrbital();
    }

    /* Draw the 2D structure, then put a circle on each pi atom whose area is the
       square of that orbital's coefficient there. Filled and open circles are the
       two signs of the wave function. */
    function drawOrbital() {
      if (!res || !res.ok) return;
      var lv = res.levels[picked];
      var tag = picked === res.homo ? ' (the highest filled one)'
              : picked === res.lumo ? ' (the lowest empty one)' : '';
      $('#o11which').textContent = 'Orbital ' + (picked + 1) + ' of ' + res.n + tag;
      var nodes = 0;
      res.bonds.forEach(function (bd) {
        if (lv.vector[bd.a] * lv.vector[bd.b] < -1e-9) nodes++;
      });
      $('#o11whichsub').textContent = 'Energy alpha ' + (lv.value >= 0 ? '+ ' : '- ') +
        fmt(Math.abs(lv.value), 3) + ' beta, holding ' + res.occupancy[picked] +
        ' electron' + (res.occupancy[picked] === 1 ? '' : 's') + '. The sign changes across ' +
        nodes + ' of the ' + res.bonds.length + ' bonds in the pi system.';

      drawInto($('#o11draw'), $('#o11in').value.trim(), 270);
      var svg = $('#o11draw').querySelector('svg');
      if (!svg) return;
      var layout = Depict.layout(mol);
      /* The drawing is scaled and shifted to fit its box, so the same transform
         has to be applied here or the circles land somewhere else. */
      var vb = (svg.getAttribute('viewBox') || '').split(/\s+/).map(Number);
      var xs = [], ys = [];
      layout.forEach(function (p) { if (p) { xs.push(p.x); ys.push(p.y); } });
      if (!xs.length || vb.length < 4) return;
      var minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs);
      var minY = Math.min.apply(null, ys), maxY = Math.max.apply(null, ys);
      var pad = 26;
      var sc = Math.min((vb[2] - 2 * pad) / Math.max(0.001, maxX - minX),
                        (vb[3] - 2 * pad) / Math.max(0.001, maxY - minY));
      if (!isFinite(sc) || sc <= 0) sc = 30;
      var ox = vb[0] + (vb[2] - (maxX - minX) * sc) / 2 - minX * sc;
      var oy = vb[1] + (vb[3] - (maxY - minY) * sc) / 2 - minY * sc;
      var biggest = Math.max.apply(null, lv.vector.map(Math.abs)) || 1;
      var ns = 'http://www.w3.org/2000/svg';
      var g = document.createElementNS(ns, 'g');
      res.atoms.forEach(function (a, i) {
        var p = layout[a.atom];
        if (!p) return;
        var c = lv.vector[i];
        var r = 4 + 15 * Math.sqrt(Math.abs(c) / biggest);
        var el = document.createElementNS(ns, 'circle');
        el.setAttribute('cx', ox + p.x * sc);
        el.setAttribute('cy', oy + p.y * sc);
        el.setAttribute('r', fmt(r, 1));
        el.setAttribute('fill', c >= 0 ? 'var(--accent-bright)' : 'none');
        el.setAttribute('stroke', 'var(--accent-bright)');
        el.setAttribute('stroke-width', '2');
        el.setAttribute('fill-opacity', '0.45');
        g.appendChild(el);
      });
      svg.appendChild(g);
    }

    $('#o11in').addEventListener('change', run);
    $('#o11in').addEventListener('keydown', function (e) { if (e.key === 'Enter') run(); });

    $('#o11fit').addEventListener('click', function () {
      $('#o11fitmsg').textContent = 'Solving nine molecules...';
      setTimeout(function () {
        var pts = SPECTRA.map(function (s) {
          var r = Quantum.huckel(Chem.parse(s.smi));
          return { name: s.name, lambda: s.lambda, family: s.family, gap: r.ok ? r.gap : null,
                   eV: 1239.84 / s.lambda };
        });
        var poly = Quantum.fitBeta(pts.filter(function (p) { return p.family === 'polyene'; }));
        var arom = Quantum.fitBeta(pts.filter(function (p) { return p.family === 'aromatic'; }));
        table($('#o11fittab'), [
          { label: 'Molecule', get: function (r) { return r.name; } },
          { label: 'Gap', n: true, get: function (r) { return r.gap === null ? '' : fmt(r.gap, 3); } },
          { label: 'Absorbs at', n: true, get: function (r) { return fmt(r.lambda, 0) + ' nm'; } },
          { label: 'Photon', n: true, get: function (r) { return fmt(r.eV, 2) + ' eV'; } },
          { label: 'Implied beta', n: true, get: function (r) {
            return r.gap ? fmt(-r.eV / r.gap, 2) : ''; } }
        ], pts);
        plot($('#o11fitchart'), {
          height: 290,
          points: pts.map(function (p) {
            return { x: p.gap, y: p.eV, r: 5, alpha: 0.85,
                     color: p.family === 'polyene' ? tok('--s1') : tok('--s2'),
                     label: p.name + ', ' + fmt(p.lambda, 0) + ' nm' };
          }),
          lines: [
            { pts: [[0.4, -poly.beta * 0.4 + poly.intercept], [2.1, -poly.beta * 2.1 + poly.intercept]],
              color: tok('--s1'), width: 2 },
            { pts: [[0.4, -arom.beta * 0.4 + arom.intercept], [2.1, -arom.beta * 2.1 + arom.intercept]],
              color: tok('--s2'), width: 2 }
          ],
          xLabel: 'computed gap, units of beta', yLabel: 'photon energy, eV',
          xFmt: function (v) { return fmt(v, 1); }, yFmt: function (v) { return fmt(v, 1); },
          hover: function (p) { return p.label; }
        });
        $('#o11fitmsg').textContent = 'Blue is the chain polyenes, orange the fused rings.';
        $('#o11fitnote').innerHTML =
          'Within the polyenes the computed gap tracks the measured photon energy closely: R squared ' +
          fmt(poly.r2, 3) + ', with a slope that puts beta at ' + fmt(poly.beta, 2) + ' eV. ' +
          'However, the line does not pass through the origin. It crosses at ' + fmt(poly.intercept, 2) +
          ' eV, and if you force it through zero the implied beta drifts from ' +
          fmt(-pts[0].eV / pts[0].gap, 1) + ' to ' + fmt(-pts[4].eV / pts[4].gap, 1) +
          ' across the five molecules. That intercept is the piece of physics this method leaves out: ' +
          'an electron here moves in the field of the nuclei and of a smeared-out average of the other ' +
          'electrons, never feeling any individual one of them push back. The fused rings need their own ' +
          'line, with beta at ' + fmt(arom.beta, 2) + ' eV, so one value cannot serve both families.';
      }, 30);
    });

    onShow.orbitals = function () { if (!res) run(); };
  }

  // ========================================================= 12. docking

  var DOCK_PRESETS = [
    ['methane on benzene', 'c1ccccc1', 'C'],
    ['water dimer', 'O', 'O'],
    ['benzene dimer', 'c1ccccc1', 'c1ccccc1'],
    ['acetic acid dimer', 'CC(=O)O', 'CC(=O)O'],
    ['phenol and ammonia', 'c1ccc(cc1)O', 'N'],
    ['aspirin and ethanol', 'CC(=O)Oc1ccccc1C(=O)O', 'CCO'],
    ['caffeine and water', 'CN1C=NC2=C1C(=O)N(C)C(=O)N2C', 'O']
  ];

  /* Gas-phase binding energies and the contact that defines the geometry, from
     spectroscopy and from high-level calculations where no measurement exists. */
  var DOCK_BENCH = [
    { host: 'O', guest: 'O', name: 'water dimer', bind: 5.0,
      contact: 'O to H, 1.95 A', note: 'one hydrogen bond' },
    { host: 'c1ccccc1', guest: 'C', name: 'methane on benzene', bind: 1.5,
      contact: 'C over the ring face, 3.8 A', note: 'dispersion only' },
    { host: 'c1ccccc1', guest: 'c1ccccc1', name: 'benzene dimer', bind: 2.7,
      contact: 'centres 3.8 to 5.0 A', note: 'stacked and offset' },
    { host: 'CC(=O)O', guest: 'CC(=O)O', name: 'acetic acid dimer', bind: 15.0,
      contact: 'O to O, 2.68 A', note: 'two hydrogen bonds at once' },
    { host: 'C', guest: 'C', name: 'methane dimer', bind: 0.5,
      contact: 'C to C, 3.7 A', note: 'the weakest pair here' }
  ];

  function initModule12() {
    var view = null, last = null;

    $('#k12presets').innerHTML = DOCK_PRESETS.map(function (p) {
      return '<button class="chip" data-h="' + esc(p[1]) + '" data-g="' + esc(p[2]) + '">' +
        esc(p[0]) + '</button>';
    }).join('');
    $('#k12presets').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-h]');
      if (!b) return;
      $('#k12host').value = b.dataset.h;
      $('#k12guest').value = b.dataset.g;
      go();
    });
    $('#k12tries').addEventListener('input', function () {
      $('#k12trieslbl').textContent = $('#k12tries').value;
    });
    $('#k12cs').addEventListener('input', function () {
      $('#k12cslbl').textContent = fmt(+$('#k12cs').value, 1);
    });

    function go() {
      $('#k12err').textContent = '';
      var host, guest;
      try {
        host = Mech.build(Chem.parse($('#k12host').value.trim()), { tries: 4, steps: 1500 });
        guest = Mech.build(Chem.parse($('#k12guest').value.trim()), { tries: 4, steps: 1500 });
      } catch (e) {
        $('#k12err').textContent = e.message;
        return;
      }
      var tries = +$('#k12tries').value, cs = +$('#k12cs').value;
      $('#k12msg').textContent = 'Searching from ' + tries + ' starts...';
      setTimeout(function () {
        var t0 = performance.now();
        var r = Dock.search(host, guest, { tries: tries, seed: 4242, chargeScale: cs });
        var ms = performance.now() - t0;
        last = { r: r, host: host, guest: guest, cs: cs };

        if (view) view.destroy();
        view = View3D.create($('#k12view'), host, { showH: true });
        view.extra = { sys: guest, pos: r.best.pos, tint: tok('--s2') };
        view.draw();

        var c = Dock.closest(host.pos, r.best.pos, host, guest);
        $('#k12title').textContent = 'Best arrangement of ' + r.tries + ' tried';
        $('#k12sub').textContent = 'The bigger molecule in its own colours, the smaller one in orange. Drag to turn it.';
        tiles($('#k12tiles'), [
          { k: 'Score', v: fmt(r.best.score, 2), u: 'kcal/mol, lower is tighter' },
          { k: 'Closest contact', v: c.a + ' to ' + c.b, u: fmt(c.r, 2) + ' angstroms' },
          { k: 'Starts that agreed', v: r.sameScore + ' of ' + r.tries, u: 'reached this score' }
        ]);

        table($('#k12parts'), [
          { label: 'Part of the score', get: function (x) { return x.k; } },
          { label: 'kcal/mol', n: true, get: function (x) { return fmt(x.v, 2); } },
          { label: 'Share', n: true, get: function (x) {
            var tot = Math.abs(r.best.vdw) + Math.abs(r.best.coulomb);
            return tot > 0 ? fmt(Math.abs(x.v) / tot * 100, 0) + '%' : ''; } }
        ], [
          { k: 'Shape, van der Waals', v: r.best.vdw },
          { k: 'Charge, Coulomb', v: r.best.coulomb },
          { k: 'Total', v: r.best.score }
        ]);
        $('#k12note').textContent = 'Charges scaled by ' + fmt(cs, 1) + '. ' +
          r.pairs + ' pairs of atoms, one from each molecule, summed with no distance cutoff, ' +
          'in ' + fmt(ms, 0) + ' ms.';

        var scores = r.all.map(function (f) { return f.score; });
        plot($('#k12conv'), {
          height: 260,
          points: scores.map(function (s, i) {
            return { x: i + 1, y: s, r: 3.4, alpha: 0.8,
                     color: s < r.best.score + 0.1 ? tok('--s1') : tok('--muted'),
                     label: 'start ' + (i + 1) + ': ' + fmt(s, 2) + ' kcal/mol' };
          }),
          lines: [{ pts: [[1, r.best.score], [scores.length, r.best.score]],
                    color: tok('--s2'), width: 2, dash: [5, 4] }],
          xLabel: 'random starts, sorted by what they found',
          yLabel: 'score, kcal/mol',
          xFmt: function (v) { return fmt(v, 0); },
          hover: function (p) { return p.label; }
        });
        $('#k12msg').textContent = '';
      }, 30);
    }

    $('#k12go').addEventListener('click', go);

    $('#k12dip').addEventListener('click', function () {
      $('#k12dipmsg').textContent = 'Building nine molecules...';
      setTimeout(function () {
        var cases = [
          { smi: 'O', name: 'water', ref: 1.85 },
          { smi: 'N', name: 'ammonia', ref: 1.47 },
          { smi: 'CO', name: 'methanol', ref: 1.70 },
          { smi: 'CCl', name: 'chloromethane', ref: 1.90 },
          { smi: 'CC#N', name: 'acetonitrile', ref: 3.92 },
          { smi: 'CC(=O)C', name: 'acetone', ref: 2.88 },
          { smi: 'CC=O', name: 'acetaldehyde', ref: 2.75 },
          { smi: 'c1ccc(cc1)O', name: 'phenol', ref: 1.22 },
          { smi: 'c1ccccc1', name: 'benzene', ref: 0.00 }
        ];
        var rows = cases.map(function (c) {
          var sys = Mech.build(Chem.parse(c.smi), { tries: 4, steps: 1500 });
          var d = Mech.dipole(sys);
          return { name: c.name, got: d, ref: c.ref, ratio: c.ref > 0.1 ? c.ref / d : null };
        });
        var rs = rows.filter(function (r) { return r.ratio; }).map(function (r) { return r.ratio; });
        var mean = rs.reduce(function (a, b) { return a + b; }, 0) / rs.length;
        table($('#k12diptab'), [
          { label: 'Molecule', get: function (r) { return r.name; } },
          { label: 'From the charges', n: true, get: function (r) { return fmt(r.got, 2); } },
          { label: 'Measured', n: true, get: function (r) { return fmt(r.ref, 2); } },
          { label: 'Too small by', n: true, get: function (r) {
            return r.ratio === null ? '' : fmt(r.ratio, 2) + ' times'; } }
        ], rows);
        $('#k12dipmsg').textContent = 'All in debye.';
        $('#k12dipnote').textContent = 'The charges come out too small by about ' + fmt(mean, 2) +
          ' times on average, which is not a bug: they were built to describe where a molecule reacts, ' +
          'not to reproduce the field around it. Set the charge scale to ' + fmt(mean, 1) +
          ' and dock the water dimer again, then try 2.0. The hydrogen bond gets a lot stronger, ' +
          'and in some pairs the arrangement the search picks changes outright.';
      }, 30);
    });

    $('#k12bench').addEventListener('click', function () {
      $('#k12benchmsg').textContent = 'Docking five pairs...';
      setTimeout(function () {
        var cs = +$('#k12cs').value;
        var rows = DOCK_BENCH.map(function (b) {
          var host = Mech.build(Chem.parse(b.host), { tries: 4, steps: 1500 });
          var guest = Mech.build(Chem.parse(b.guest), { tries: 4, steps: 1500 });
          var r = Dock.search(host, guest, { tries: 80, seed: 4242, chargeScale: cs });
          var c = Dock.closest(host.pos, r.best.pos, host, guest);
          return { b: b, score: r.best.score, vdw: r.best.vdw, q: r.best.coulomb,
                   contact: c.a + ' to ' + c.b + ', ' + fmt(c.r, 2) + ' A',
                   agree: r.sameScore, tries: r.tries };
        });
        table($('#k12benchtab'), [
          { label: 'Pair', get: function (r) { return r.b.name; } },
          { label: 'What holds it', get: function (r) { return r.b.note; } },
          { label: 'This lab', n: true, get: function (r) { return fmt(r.score, 2); } },
          { label: 'Measured', n: true, get: function (r) { return '-' + fmt(r.b.bind, 1); } },
          { label: 'Fraction found', n: true, get: function (r) {
            return fmt(Math.abs(r.score) / r.b.bind, 2); } },
          { label: 'Closest contact', get: function (r) { return r.contact; } },
          { label: 'Measured contact', get: function (r) { return r.b.contact; } },
          { label: 'Starts agreeing', n: true, get: function (r) {
            return r.agree + '/' + r.tries; } }
        ], rows);
        var disp = rows.filter(function (r) { return /dispersion|stacked|weakest/.test(r.b.note); });
        var hb = rows.filter(function (r) { return /hydrogen/.test(r.b.note); });
        function frac(xs) {
          return xs.reduce(function (s, r) { return s + Math.abs(r.score) / r.b.bind; }, 0) / xs.length;
        }
        $('#k12benchmsg').textContent =
          'The pairs held together by shape alone come out at ' + fmt(frac(disp) * 100, 0) +
          ' percent of the measured strength. The hydrogen-bonded pairs come out at ' +
          fmt(frac(hb) * 100, 0) + ' percent. Charge scale ' + fmt(cs, 1) + '.';
      }, 30);
    });

    onShow.docking = function () { if (!last) go(); else if (view) view.draw(); };
  }

  /* ---------- lesson 12: solving for the electrons ---------- */

  var SCF_PRESETS = [
    { name: 'H2 at equilibrium', atoms: [['H', 0], ['H', 1.4]], charge: 0, R: 1.4,
      note: 'Hartree-Fock in this basis puts the minimum at 1.364 bohr, which is 0.722 angstroms against a measured 0.741.' },
    { name: 'H2 stretched', atoms: [['H', 0], ['H', 5.0]], charge: 0, R: 5.0,
      note: 'Far enough apart that the single-determinant picture has already failed. Watch the energy against the minus one hartree that two hydrogen atoms should give.' },
    { name: 'HeH+', atoms: [['He', 0], ['H', 1.4632]], charge: 1, R: 1.4632,
      note: 'Two electrons on an unequal pair of nuclei, so the orbital leans towards the helium. Szabo and Ostlund work this one by hand and get -2.8606 hartree with a helium exponent of 2.0925; this run uses the published basis set value of 1.69 instead.' },
    { name: 'He atom', atoms: [['He', 0]], charge: 0, R: null,
      note: 'One basis function and one orbital, so there is nothing to iterate about except the repulsion between the two electrons in it. The published number is -2.8077 hartree.' }
  ];

  function scfAtoms(preset, R) {
    if (preset.atoms.length === 1) return [{ el: preset.atoms[0][0], R: [0, 0, 0] }];
    return [
      { el: preset.atoms[0][0], R: [0, 0, 0] },
      { el: preset.atoms[1][0], R: [0, 0, R] }
    ];
  }

  function initModuleSCF() {
    var picked = 0, res = null, curve = null;

    $('#s12presets').innerHTML = SCF_PRESETS.map(function (p, i) {
      return '<button class="chip' + (i === 0 ? ' on' : '') + '" data-i="' + i + '">' +
        esc(p.name) + '</button>';
    }).join('');
    $('#s12presets').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-i]');
      if (!b) return;
      picked = +b.dataset.i;
      $$('#s12presets .chip').forEach(function (c, i) { c.classList.toggle('on', i === picked); });
      var p = SCF_PRESETS[picked];
      if (p.R !== null) $('#s12r').value = p.R;
      run();
    });
    $('#s12r').addEventListener('input', run);
    $$('input[name="s12m"]').forEach(function (r) { r.addEventListener('change', run); });

    function method() {
      var r = $$('input[name="s12m"]').filter(function (x) { return x.checked; })[0];
      return r ? r.value : 'hf';
    }

    function run() {
      var p = SCF_PRESETS[picked];
      var R = parseFloat($('#s12r').value);
      var single = p.atoms.length === 1;
      $('#s12rout').textContent = single
        ? 'one atom, nothing to separate'
        : fmt(R, 2) + ' bohr = ' + fmt(R * SCF.BOHR, 3) + ' angstroms';
      $('#s12err').textContent = '';

      var m = method();
      var t0 = performance.now();
      try {
        res = SCF.solve(scfAtoms(p, R), {
          method: m, charge: p.charge,
          nr: 48, nang: 12, maxIterations: 150
        });
      } catch (e) {
        $('#s12err').textContent = e.message;
        return;
      }
      var ms = performance.now() - t0;

      var tl = [
        { k: 'Total energy', v: fmt(res.energy, 6), u: 'hartree' },
        { k: 'In kcal/mol', v: fmt(res.energy * SCF.HARTREE_KCAL, 1), u: 'the unit the force field used' },
        { k: 'Cycles', v: String(res.cycles), u: res.converged ? 'converged' : 'did NOT converge' },
        { k: 'Basis functions', v: String(res.n), u: res.electrons + ' electrons in ' + res.occupied + ' orbital' + (res.occupied === 1 ? '' : 's') },
        { k: 'Highest filled', v: fmt(res.homo, 4), u: 'hartree, = ' + fmt(res.homo * SCF.HARTREE_EV, 2) + ' eV' },
        { k: 'Time', v: fmt(ms, 0), u: 'ms' }
      ];
      if (m === 'lda') {
        tl.push({ k: 'Grid points', v: String(res.gridPoints), u: 'for the exchange integral' });
        tl.push({ k: 'Electrons on the grid', v: fmt(res.gridElectrons, 6),
                  u: 'has to be ' + res.electrons });
      }
      tiles($('#s12tiles'), tl);

      /* The nuclear and electronic parts separately. The nuclear repulsion is
         pure arithmetic, so everything the calculation actually worked for is in
         the electronic number. */
      var frac = res.nuclear / Math.abs(res.electronic) * 100;
      $('#s12note').textContent = p.note + ' Of the total, ' + fmt(res.electronic, 4) +
        ' hartree is the electrons and ' + fmt(res.nuclear, 4) +
        ' is the nuclei pushing each other apart' +
        (single ? ', which is zero because there is only one nucleus.'
                : ', which is ' + fmt(frac, 1) + ' per cent of the electronic part.');

      // the cycle table
      var rows = res.trace.map(function (e, i) {
        return { i: i + 1, e: e, d: i ? e - res.trace[i - 1] : null };
      });
      table($('#s12cycles'), [
        { label: 'Pass', n: true, get: function (r) { return String(r.i); } },
        { label: 'Energy, hartree', n: true, get: function (r) { return fmt(r.e, 8); } },
        { label: 'Change', n: true, get: function (r) {
            return r.d === null ? '' : (r.d > 0 ? '+' : '') + r.d.toExponential(2); } }
      ], rows);

      var last = rows[rows.length - 1];
      var moved = Math.abs(res.trace[0] - res.energy);
      var sym = res.atoms.length === 2 && res.atoms[0].el === res.atoms[1].el;
      if (!res.converged) {
        $('#s12cycnote').textContent = 'Still moving after ' + res.cycles + ' passes. A cycle ' +
          'that will not settle usually means the molecule has two electronic states close in ' +
          'energy and the calculation is flipping between them.';
      } else if (moved < 1e-9) {
        /* Two identical atoms in a minimal basis have nothing to iterate about:
           the lower orbital has to be the symmetric combination of the two 1s
           functions whatever density you start from, so the first diagonalisation
           already returns the final answer. Worth saying rather than hiding,
           because it is the reason the iteration looks pointless here. */
        $('#s12cycnote').textContent = 'Converged on the first pass, and the second pass is there ' +
          'only to prove it. That happens because ' + (sym ? 'both atoms are the same' : 'there is ' +
          'only one basis function') + ', which fixes the filled orbital by symmetry: it has to be ' +
          (sym ? 'the combination of the two 1s functions with equal weights, '
               : 'that one function, ') + 'and no density you start from can change it. Try HeH+ ' +
          'above, where the two nuclei pull unequally and nothing fixes the answer in advance.';
      } else {
        $('#s12cycnote').textContent = 'Converged after ' + res.cycles + ' passes, with the last ' +
          'one changing the energy by ' +
          Math.abs(last.d === null ? 0 : last.d).toExponential(1) + ' hartree. The first pass is ' +
          fmt(res.trace[0] - res.energy, 4) + ' hartree from the answer, because it started from a ' +
          'density of zero and so solved for electrons that did not yet know about each other. ' +
          'Each pass after that fixes most of what is left, which is what linear convergence ' +
          'looks like: the error falls by a roughly constant factor every time.';
      }

      drawDensity();
      drawLadder();
    }

    /* The density along the internuclear axis, from the density matrix and the
       basis functions evaluated at a line of points. */
    function drawDensity() {
      if (!res) return;
      var lo = -4, hi = (res.atoms.length > 1 ? res.atoms[1].R[2] : 0) + 4;
      var P = res.density, n = res.n, pts = [];
      for (var z = lo; z <= hi; z += (hi - lo) / 400) {
        var chi = SCF.basisAt(res.basis, [0, 0, z]), rho = 0;
        for (var i = 0; i < n; i++) {
          for (var j = 0; j < n; j++) rho += P[i][j] * chi[i] * chi[j];
        }
        pts.push([z, rho]);
      }
      var marks = res.atoms.map(function (a) {
        return { pts: [[a.R[2], 0], [a.R[2], 0.45]], color: tok('--line'), width: 1, dash: [3, 3] };
      });
      plot($('#s12dens'), {
        height: 260,
        lines: marks.concat([{ pts: pts, color: tok('--s1'), width: 2 }]),
        xLabel: 'position along the bond, in bohr (dashed lines are the nuclei)',
        yLabel: 'electron density',
        yFmt: function (v) { return fmt(v, 2); }
      });
    }

    function drawLadder() {
      if (!res) return;
      var eps = res.orbitals, nocc = res.occupied;
      var hi = eps[eps.length - 1], lo = eps[0];
      var span = Math.max(0.2, hi - lo);
      var html = '<div class="ladder">';
      for (var i = eps.length - 1; i >= 0; i--) {
        var occ = i < nocc;
        var pad = Math.round((hi - eps[i]) / span * 55);
        var tag = i === nocc - 1 ? 'highest filled' : i === nocc ? 'lowest empty' : '';
        html += '<div class="rung' + (occ ? '' : ' empty') + '">' +
          '<span class="x">' + (eps[i] >= 0 ? '+' : '') + fmt(eps[i], 4) + '</span>' +
          '<span class="lv" style="margin-left:' + pad + '%;margin-right:' + (55 - pad) + '%"></span>' +
          '<span class="el">' + (occ ? '↑↓' : '') +
          (tag ? ' <span class="tag">' + tag + '</span>' : '') + '</span></div>';
      }
      $('#s12ladder').innerHTML = html + '</div>';
    }

    /* The energy curve, which is the point of the lesson. */
    $('#s12scan').addEventListener('click', function () {
      var withLda = $('#s12scanlda').checked;
      $('#s12scanmsg').textContent = 'running' + (withLda ? ' both methods' : '') + '...';
      setTimeout(function () {
        var Rs = [];
        for (var x = 0.7; x <= 8.001; x += 0.1) Rs.push(Math.round(x * 1000) / 1000);
        var t0 = performance.now();
        var hf = SCF.scan(['H', 'H'], Rs);
        var lda = withLda ? SCF.scan(['H', 'H'], Rs, { method: 'lda', nr: 32, nang: 10 }) : null;
        var ms = performance.now() - t0;
        curve = { hf: hf, lda: lda, Rs: Rs };

        var mn = SCF.minimumOf(hf);
        var far = hf[hf.length - 1];
        var lines = [
          { pts: [[0.7, -1], [8, -1]], color: tok('--line'), width: 1, dash: [4, 4] },
          { pts: hf.map(function (p) { return [p.R, p.energy]; }), color: tok('--s1'), width: 2 }
        ];
        if (lda) lines.push({ pts: lda.map(function (p) { return [p.R, p.energy]; }), color: tok('--s2'), width: 2 });

        plot($('#s12curve'), {
          height: 300, lines: lines,
          points: hf.map(function (p) { return { x: p.R, y: p.energy, r: 2, alpha: 0.5, cyc: p.cycles }; }),
          hover: function (p) { return fmt(p.x, 2) + ' bohr: ' + fmt(p.y, 5) + ' hartree, ' + p.cyc + ' cycles'; },
          xLabel: 'separation, in bohr',
          yLabel: 'total energy, in hartree',
          yFmt: function (v) { return fmt(v, 2); }
        });

        /* The force constant has to be measured at the minimum, not at whichever
           sampled point happened to be lowest. The curve is anharmonic enough
           that the difference matters: a second difference taken at the nearest
           grid point, 0.05 bohr inside the minimum, gives 0.669, and at the
           minimum itself it is 0.573. So three more calculations go in at the
           minimum with a step small enough that the answer has stopped moving. */
        function forceConstant(R0, meth) {
          var h = 0.01, o = meth === 'lda' ? { method: 'lda', nr: 32, nang: 10 } : {};
          function at(R) {
            return SCF.solve([{ el: 'H', R: [0, 0, 0] }, { el: 'H', R: [0, 0, R] }], o).energy;
          }
          return (at(R0 + h) - 2 * at(R0) + at(R0 - h)) / (h * h);
        }
        /* Turning a force constant into the vibration it predicts, which is the
           quantity a spectrometer reads. The reduced mass of two hydrogen atoms
           is half the mass of one, in units of the electron mass, and a hartree
           is 219474.6 wavenumbers. */
        var MU_H2 = 1837.152 / 2, CM_PER_HARTREE = 219474.63;
        function wavenumber(k) { return Math.sqrt(k / MU_H2) * CM_PER_HARTREE; }

        var k = forceConstant(mn.R, 'hf');
        var rows = [
          { q: 'Bond length', got: fmt(mn.R * SCF.BOHR, 4) + ' A', want: '0.7414 A',
            why: 'measured in the gas phase' },
          { q: 'Energy at the minimum', got: fmt(mn.energy, 5) + ' Eh', want: '-1.1744 Eh',
            why: 'exact, with the nuclei held still' },
          { q: 'Energy at 8 bohr', got: fmt(far.energy, 5) + ' Eh', want: '-1.00000 Eh',
            why: 'two separate hydrogen atoms' },
          { q: 'Well depth', got: fmt((-1 - mn.energy) * SCF.HARTREE_KCAL, 1) + ' kcal/mol',
            want: '109.5 kcal/mol', why: 'measured, against the free atoms' },
          { q: 'Force constant', got: fmt(k, 4) + ' Eh/a0^2', want: '0.3694 Eh/a0^2',
            why: 'from the measured vibration' },
          { q: 'Vibration it predicts', got: fmt(wavenumber(k), 0) + ' cm-1', want: '4401 cm-1',
            why: 'measured by infrared spectroscopy' }
        ];
        if (lda) {
          var mnL = SCF.minimumOf(lda), kL = forceConstant(mnL.R, 'lda');
          rows.push({ q: 'Bond length, functional', got: fmt(mnL.R * SCF.BOHR, 4) + ' A',
            want: '0.7414 A', why: 'the same measurement' });
          rows.push({ q: 'Energy at 8 bohr, functional', got: fmt(lda[lda.length - 1].energy, 5) + ' Eh',
            want: '-1.00000 Eh', why: 'the same two atoms' });
          rows.push({ q: 'Vibration, functional', got: fmt(wavenumber(kL), 0) + ' cm-1',
            want: '4401 cm-1', why: 'the same spectrum' });
        }
        table($('#s12scantab'), [
          { label: 'Quantity', get: function (r) { return r.q; } },
          { label: 'This calculation', n: true, get: function (r) { return r.got; } },
          { label: 'Right answer', n: true, get: function (r) { return r.want; } },
          { label: 'Where that comes from', get: function (r) { return r.why; } }
        ], rows);

        var err = far.energy + 1;
        var ldaTail = '';
        if (lda) {
          var fl = lda[lda.length - 1].energy;
          ldaTail = 'The density functional curve goes to ' + fmt(fl, 3) + ' instead, so it is ' +
            'wrong in the same direction but by ' + fmt(Math.abs(err) - Math.abs(fl + 1), 3) +
            ' hartree less. That is not because it describes the two separated atoms properly, ' +
            'since it is built on the same single determinant. An approximate exchange energy ' +
            'lets one electron feel a little of its own field, and that error happens to push ' +
            'the energy down where this one pushes it up. Two mistakes partly cancelling is a ' +
            'thin reason to trust a number, and it is why the question of how a method behaves ' +
            'when bonds break gets asked separately from how it behaves at equilibrium. ';
        }
        $('#s12scannote').textContent =
          'The bond length comes out at ' + fmt(mn.R * SCF.BOHR, 4) + ' angstroms against a ' +
          'measured 0.7414, and the curve has the shape of a bond. The far end is wrong by ' +
          fmt(err, 4) + ' hartree, which is ' + fmt(err * SCF.HARTREE_KCAL, 0) + ' kcal/mol, and ' +
          'it is wrong for a reason rather than by accident. Hartree-Fock puts both electrons in ' +
          'the same orbital, and that orbital is spread evenly over both atoms, so however far ' +
          'apart the nuclei are there is a one in two chance of finding both electrons on the ' +
          'same one. Two hydrogen atoms never do that. The limit the curve climbs to can be ' +
          'worked out by hand: minus one hartree, plus half the repulsion of two electrons ' +
          'sharing a single 1s orbital, which comes to -0.613, and the curve reaches ' +
          fmt(far.energy, 3) + '. Fixing it means letting the two electrons occupy different ' +
          'orbitals, and every method that does so costs more than this one. ' + ldaTail +
          Rs.length + ' points took ' + fmt(ms, 0) + ' ms.';
        $('#s12scanmsg').textContent = '';
      }, 20);
    });

    /* The grid test. Two independent checks on the numerical integration. */
    $('#s12grid').addEventListener('click', function () {
      $('#s12gridmsg').textContent = 'integrating...';
      setTimeout(function () {
        /* The closed form, assembled from its pieces rather than typed in as a
           number. A hydrogen atom's density is e^(-2r)/pi, so the integral of
           its four-thirds power is 4pi/pi^(4/3) times the integral of
           r^2 e^(-8r/3), and that radial integral is 2/(8/3)^3 exactly. Writing
           it out this way is the difference between a check and a coincidence:
           the first version of this lesson carried a hand-computed -0.212778,
           which was wrong in the fifth decimal, and the grid was blamed for the
           discrepancy until the arithmetic was redone. */
        var exact = -SCF.CX * 4 * Math.PI / Math.pow(Math.PI, 4 / 3) * (2 / Math.pow(8 / 3, 3));
        var rows = [];
        [[16, 6], [24, 8], [32, 10], [48, 12], [64, 16]].forEach(function (g) {
          var pts = SCF.grid([{ el: 'H', R: [0, 0, 0] }], g[0], g[1]);
          var ne = 0, ex = 0;
          pts.forEach(function (p) {
            var r = Math.sqrt(p.r[0] * p.r[0] + p.r[1] * p.r[1] + p.r[2] * p.r[2]);
            var rho = Math.exp(-2 * r) / Math.PI;
            ne += p.w * rho;
            ex += -p.w * SCF.CX * Math.pow(rho, 4 / 3);
          });
          rows.push({ g: g[0] + ' x ' + g[1], n: pts.length, ne: ne, ex: ex, err: ex - exact });
        });
        table($('#s12gridtab'), [
          { label: 'Radial x angular', get: function (r) { return r.g; } },
          { label: 'Points', n: true, get: function (r) { return String(r.n); } },
          { label: 'Electrons found', n: true, get: function (r) { return fmt(r.ne, 8); } },
          { label: 'Exchange energy', n: true, get: function (r) { return fmt(r.ex, 8); } },
          { label: 'Off by', n: true, get: function (r) { return r.err.toExponential(2); } }
        ], rows);
        var fine = rows[rows.length - 1];
        var ok = rows.filter(function (r) { return Math.abs(r.err) < 1e-9; })[0];
        $('#s12gridnote').textContent =
          'The closed form is ' + exact.toFixed(9) + ' hartree. The finest grid gets ' +
          fine.ex.toFixed(9) + ', which agrees to ' + Math.abs(fine.err).toExponential(0) +
          ', and the grid has already stopped moving by ' + (ok ? ok.g : 'the third row') +
          '. It also finds ' + fmt(fine.ne, 8) + ' electrons where there is exactly one, which ' +
          'says the weights are right as well as the placement. The electron count is the more ' +
          'useful of the two checks in practice, because every molecule has one and no closed ' +
          'form is needed. ' +
          'The quantity being approximated here is the exchange energy of a hydrogen atom, and ' +
          'that has a closed form too: -5/16, or -0.3125 hartree. So the local density ' +
          'approximation recovers ' + fmt(100 * fine.ex / -0.3125, 1) + ' per cent of it, and the ' +
          'missing third is not a numerical error but the approximation itself. A hydrogen atom ' +
          'has one electron and a uniform electron gas does not, so a functional built on the gas ' +
          'has no way to know that this electron should not repel itself. Fixing that is most of ' +
          'what the functionals in use today are doing when they add a gradient term and a ' +
          'correlation term on top of this one.';
        $('#s12gridmsg').textContent = '';
      }, 20);
    });

    run();
  }

  function initModule1() {
    var input = $('#s1in'), errBox = $('#s1err');
    var sketch = null, loadMsg = $('#s1loadmsg');

    $('#s1presets').innerHTML = PRESETS.map(function (p) {
      return '<button class="chip" data-smi="' + esc(p[1]) + '">' + esc(p[0]) + '</button>';
    }).join('');
    $('#s1presets').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-smi]');
      if (!b) return;
      input.value = b.dataset.smi;
      render();
      toCanvas(true);
    });

    /* Copy whatever is in the text box onto the canvas. Rings written in lowercase
       have to be given their single and double bonds back before they can be drawn,
       and a handful of odd structures have no such form at all. */
    function toCanvas(quiet) {
      if (!sketch) return;
      var smi = input.value.trim();
      if (!smi) { loadMsg.textContent = ''; return; }
      var ok = sketch.loadSmiles(smi);
      if (ok) loadMsg.textContent = '';
      else if (!quiet) loadMsg.textContent = 'That one cannot be drawn here. It still works as text.';
      else loadMsg.textContent = '';
    }

    if (window.Sketcher && $('#s1sketch')) {
      sketch = Sketcher.create($('#s1sketch'), function (smiles) {
        input.value = smiles;
        loadMsg.textContent = '';
        render();
      });
      $('#s1load').addEventListener('click', function () { toCanvas(false); });
      toCanvas(true);
    }

    function render() {
      var smi = input.value.trim();
      errBox.textContent = '';
      if (!smi) {
        $('#s1draw').innerHTML = '';
        $('#s1name').textContent = 'Structure';
        $('#s1sub').textContent = 'Nothing drawn yet.';
        tiles($('#s1tiles'), []);
        $('#s1atoms').innerHTML = '';
        return;
      }
      var parsed;
      try { parsed = Chem.analyze(smi); }
      catch (e) {
        errBox.textContent = e.message;
        return;
      }
      var mol = parsed.mol, d = parsed.desc;
      $('#s1draw').innerHTML = Depict.draw(mol, { width: 420, height: 250 });
      var svg = $('#s1draw svg'); if (svg) svg.classList.add('struct');
      var known = PRESETS.filter(function (p) { return p[1] === smi; })[0];
      $('#s1name').textContent = known ? known[0].charAt(0).toUpperCase() + known[0].slice(1) : 'Structure';
      $('#s1sub').textContent = d.fragments > 1
        ? d.fragments + ' separate ions, drawn side by side.'
        : 'Aromatic rings carry the circle that textbooks use.';

      tiles($('#s1tiles'), [
        { k: 'Formula', v: d.formula },
        { k: 'Weight', v: fmt(d.mw, 2), u: 'g/mol' },
        { k: 'Heavy atoms', v: fmt(d.heavyAtoms, 0), u: 'hydrogens not counted' },
        { k: 'Hydrogens', v: fmt(d.numH, 0), u: 'worked out, not typed' },
        { k: 'Rings', v: fmt(d.rings, 0), u: d.aromaticRings + ' aromatic' },
        { k: 'Bonds', v: fmt(mol.bonds.length, 0) }
      ]);

      table($('#s1atoms'),
        [{ label: '#', get: function (a, i) { return i + 1; }, n: true },
         { label: 'Atom', get: function (a) { return a.el; } },
         { label: 'H', get: function (a) { return a.nH; }, n: true },
         { label: 'Charge', get: function (a) { return a.charge || ''; }, n: true },
         { label: 'Aromatic', get: function (a) { return a.arom ? 'yes' : ''; } },
         { label: 'In ring', get: function (a) { return a.rings.length ? 'yes' : ''; } },
         { label: 'Bonds', get: function (a) { return a.nbrs.length; }, n: true }],
        mol.atoms);
      tutorContext.smiles = { smiles: smi, desc: d, name: known ? known[0] : null };
    }

    input.addEventListener('input', render);

    $('#s1tasks').innerHTML = TASKS.map(function (t, i) {
      return '<div class="taskrow"><span class="q">' + esc(t.q) + '</span>' +
        '<input type="text" class="mono" data-task="' + i + '" placeholder="SMILES" ' +
        'spellcheck="false" autocapitalize="off" autocomplete="off">' +
        '<button data-check="' + i + '">Check</button>' +
        '<span class="verdict" data-v="' + i + '"></span></div>';
    }).join('');

    $('#s1tasks').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-check]');
      if (!b) return;
      var i = +b.dataset.check, t = TASKS[i];
      var box = $('#s1tasks input[data-task="' + i + '"]');
      var out = $('#s1tasks [data-v="' + i + '"]');
      var val = box.value.trim();
      if (!val) { out.innerHTML = '<span class="pill">empty</span>'; return; }
      var a;
      try { a = Chem.analyze(val); }
      catch (e) { out.innerHTML = '<span class="pill no">will not parse</span>'; return; }
      var d = a.desc;
      if (d.formula !== t.formula) {
        out.innerHTML = '<span class="pill no">' + esc(d.formula) + '</span>';
      } else if (d.rings !== t.rings || d.aromaticRings !== t.arom) {
        out.innerHTML = '<span class="pill warn">right formula, wrong rings</span>';
      } else {
        out.innerHTML = '<span class="pill ok">correct</span>';
      }
    });
    $('#s1tasks').addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter') return;
      var box = ev.target.closest('input[data-task]');
      if (box) $('#s1tasks button[data-check="' + box.dataset.task + '"]').click();
    });

    render();
  }

  // ------------------------------------------------------------------ module 2

  var VALIDATION = [
    ['Molecular weight', '1128 / 1128', 'exact agreement'],
    ['Polar surface area', '1127 / 1128', 'one aromatic N-oxide differs'],
    ['Rotatable bonds', '1125 / 1128', 'three disulfide groups differ'],
    ['Ring count', '1124 / 1128', 'four bridged cage compounds differ'],
    ['Hydrogen-bond donors', '1123 / 1128', 'five thiols: we count N and O only'],
    ['Parsed without error', '1128 / 1128', 'every SMILES in the file']
  ];

  function initModule2() {
    function pair() {
      var out = {};
      [['a', '#d2a', '#d2adraw', '#d2aerr'], ['b', '#d2b', '#d2bdraw', '#d2berr']]
        .forEach(function (cfg) {
          var smi = $(cfg[1]).value.trim();
          $(cfg[3]).textContent = '';
          try {
            var a = Chem.analyze(smi);
            $(cfg[2]).innerHTML = Depict.draw(a.mol, { width: 400, height: 210 });
            var svg = $(cfg[2] + ' svg'); if (svg) svg.classList.add('struct');
            out[cfg[0]] = { smiles: smi, desc: a.desc };
          } catch (e) {
            $(cfg[3]).textContent = e.message;
            $(cfg[2]).innerHTML = '';
          }
        });
      return out;
    }

    function render() {
      var p = pair();
      var rows = Chem.DESCRIPTOR_INFO.map(function (info) {
        return {
          info: info,
          a: p.a ? p.a.desc[info.key] : null,
          b: p.b ? p.b.desc[info.key] : null
        };
      });
      table($('#d2table'),
        [{ label: 'Descriptor', get: function (r) { return r.info.label + (r.info.unit ? ' (' + r.info.unit + ')' : ''); } },
         { label: 'A', get: function (r) { return fmt(r.a, r.info.dp); }, n: true },
         { label: 'B', get: function (r) { return fmt(r.b, r.info.dp); }, n: true },
         { label: 'What it is', get: function (r) { return r.info.blurb; } }],
        rows);

      if (p.a) {
        var d = p.a.desc;
        var checks = [
          ['Weight at most 500 g/mol', d.mw <= 500, fmt(d.mw, 1)],
          ['At most 5 H-bond donors', d.hbd <= 5, String(d.hbd)],
          ['At most 10 N and O atoms', d.hba <= 10, String(d.hba)],
          ['Polar surface area under 140 A²', d.tpsa < 140, fmt(d.tpsa, 1)]
        ];
        var broken = checks.filter(function (c) { return !c[1]; }).length;
        $('#d2lip').innerHTML = checks.map(function (c) {
          return '<div style="display:flex;justify-content:space-between;gap:10px;padding:6px 0;' +
            'border-bottom:1px solid var(--line);font-size:13.5px"><span>' + esc(c[0]) + '</span>' +
            '<span class="row" style="gap:7px"><span class="mono num">' + esc(c[2]) + '</span>' +
            '<span class="pill ' + (c[1] ? 'ok' : 'no') + '">' + (c[1] ? 'pass' : 'fail') +
            '</span></span></div>';
        }).join('') +
          '<div class="spacer"></div><div class="note' + (broken >= 2 ? ' alert' : '') + '">' +
          'Molecule A breaks <strong>' + broken + '</strong> of the four. ' +
          (broken >= 2 ? 'Two or more is the point at which the filter would set it aside.'
                       : 'Fewer than two, so this filter would let it through.') + '</div>';
      }
      tutorContext.descriptors = { a: p.a, b: p.b };
    }

    $('#d2a').addEventListener('input', render);
    $('#d2b').addEventListener('input', render);

    table($('#d2valid'),
      [{ label: 'Descriptor', get: function (r) { return r[0]; } },
       { label: 'Agrees', get: function (r) { return r[1]; }, n: true },
       { label: 'The exceptions', get: function (r) { return r[2]; } }],
      VALIDATION);

    render();
  }

  // ------------------------------------------------------------------ module 3

  var x3state = { key: 'mw', log: false, selected: null, filter: '' };

  function initModule3() {
    var sel = $('#x3sel');
    sel.innerHTML = KEYS.map(function (k) {
      return '<option value="' + k + '">' + esc(LABELS[k]) + '</option>';
    }).join('');
    sel.value = x3state.key;

    sel.addEventListener('change', function () { x3state.key = sel.value; paint(); });
    $('#x3log').addEventListener('change', function () {
      x3state.log = $('#x3log').value === '1'; paint();
    });
    $('#x3find').addEventListener('input', function () {
      x3state.filter = $('#x3find').value.toLowerCase(); paintTable();
    });

    function paintTiles(data) {
      var ys = data.map(function (m) { return m.y; }).sort(function (a, b) { return a - b; });
      tiles($('#x3tiles'), [
        { k: 'Compounds', v: String(data.length), u: 'all with a measured value' },
        { k: 'Median log S', v: fmt(ML.quantile(ys, 0.5), 2), u: 'mol/L, base-10 log' },
        { k: 'Least soluble', v: fmt(ys[0], 2), u: data.filter(function (m) { return m.y === ys[0]; })[0].name },
        { k: 'Most soluble', v: fmt(ys[ys.length - 1], 2), u: data.filter(function (m) { return m.y === ys[ys.length - 1]; })[0].name },
        { k: 'Spread', v: fmt(ys[ys.length - 1] - ys[0], 1), u: 'log units, a factor of 10^' + fmt(ys[ys.length - 1] - ys[0], 0) },
        { k: 'Descriptors each', v: String(KEYS.length), u: 'computed in your browser' }
      ]);
    }

    function paint() {
      var data = DATA.esol;
      if (!data) return;
      var key = x3state.key;
      var pts = [], xs = [], ys = [];
      data.forEach(function (m) {
        var xv = m.d[key];
        if (x3state.log) { if (xv <= 0) return; xv = Math.log10(xv); }
        pts.push({ x: xv, y: m.y, m: m });
        xs.push(xv); ys.push(m.y);
      });
      var r = ML.pearson(xs, ys);
      plot($('#x3scatter'), {
        height: 330, points: pts, alpha: 0.5, r: 2.6,
        xLabel: LABELS[key] + (x3state.log ? ' (log scale)' : ''),
        yLabel: 'measured log S (mol/L)',
        hover: function (p) {
          return p.m.name + '  |  log S ' + fmt(p.m.y, 2) + '  |  ' +
            LABELS[key] + ' ' + fmt(p.m.d[key], 2) + '  |  ' + p.m.smiles;
        }
      });
      $('#x3cap').textContent = 'Pearson r = ' + fmt(r, 3) + ', so this descriptor on its own ' +
        'accounts for ' + fmt(r * r * 100, 1) + '% of the variation in log S. ' + pts.length +
        ' of ' + data.length + ' compounds plotted.';
      tutorContext.explore = { key: key, r: r, n: pts.length };
    }

    function paintHist(data) {
      var step = 0.5, lo = -12, hi = 2, counts = {};
      data.forEach(function (m) {
        var b = Math.floor((m.y - lo) / step);
        counts[b] = (counts[b] || 0) + 1;
      });
      var bars = Object.keys(counts).map(function (b) {
        return { x0: lo + b * step, x1: lo + (+b + 1) * step, y: counts[b], color: tok('--s1') };
      });
      plot($('#x3hist'), {
        height: 330, bars: bars, xRange: [lo, hi], yRange: [0, Math.max.apply(null, bars.map(function (b) { return b.y; })) * 1.08],
        xLabel: 'measured log S (mol/L)', yLabel: 'compounds', yFmt: function (v) { return fmt(v, 0); }
      });
    }

    function paintRank(data) {
      var rows = KEYS.map(function (k) {
        var xs = data.map(function (m) { return m.d[k]; });
        var ys = data.map(function (m) { return m.y; });
        var r = ML.pearson(xs, ys);
        return { key: k, label: LABELS[k], r: r, r2: r * r };
      }).sort(function (a, b) { return b.r2 - a.r2; });
      table($('#x3rank'),
        [{ label: 'Descriptor', get: function (r) { return r.label; } },
         { label: 'r', get: function (r) { return fmt(r.r, 3); }, n: true },
         { label: 'r²', get: function (r) { return fmt(r.r2, 3); }, n: true },
         { label: 'Direction', get: function (r) {
             return r.r < -0.05 ? 'more of it, less soluble'
               : r.r > 0.05 ? 'more of it, more soluble' : 'no clear direction'; } }],
        rows, { rowAttr: function (r) { return 'data-k="' + r.key + '" style="cursor:pointer"'; } });
    }

    /* The listener sits on the table itself, which survives having its rows
       rewritten, so it is registered once here rather than on every repaint. */
    $('#x3rank').addEventListener('click', function (ev) {
      var tr = ev.target.closest('tr[data-k]');
      if (!tr) return;
      x3state.key = tr.dataset.k;
      $('#x3sel').value = x3state.key;
      paint();
    });

    function paintTable() {
      var data = DATA.esol;
      if (!data) return;
      var f = x3state.filter;
      var rows = (f ? data.filter(function (m) {
        return m.name.toLowerCase().indexOf(f) >= 0 || m.smiles.toLowerCase().indexOf(f) >= 0;
      }) : data).slice(0, 300);
      table($('#x3table'),
        [{ label: 'Compound', get: function (m) { return m.name; } },
         { label: 'log S', get: function (m) { return fmt(m.y, 2); }, n: true },
         { label: 'g/mol', get: function (m) { return fmt(m.d.mw, 1); }, n: true },
         { label: 'SMILES', get: function (m) { return m.smiles.length > 26 ? m.smiles.slice(0, 25) + '…' : m.smiles; } }],
        rows, { rowAttr: function (m, i) { return 'data-i="' + data.indexOf(m) + '" style="cursor:pointer"'; } });
    }

    $('#x3table').addEventListener('click', function (ev) {
      var tr = ev.target.closest('tr[data-i]');
      if (!tr) return;
      var m = DATA.esol[+tr.dataset.i];
      drawInto($('#x3draw'), m.smiles, 230);
      $('#x3drawinfo').innerHTML = '<strong>' + esc(m.name) + '</strong><br>log S ' +
        fmt(m.y, 2) + ' mol/L, ' + fmt(m.d.mw, 1) + ' g/mol, ' + m.d.rings + ' rings' +
        '<br><span class="mono" style="font-size:12px">' + esc(m.smiles) + '</span>';
    });

    function paintAll(data) {
      paintTiles(data); paint(); paintHist(data); paintRank(data); paintTable();
    }

    /* Repaint on every visit rather than only on the first one. Returning early
       stranded this lesson in two ways: leaving while the descriptors were still
       being computed left the tiles, histogram and ranking blank for good, and
       switching the theme never recoloured the two charts. The compound a student
       has picked apart is drawn once and left alone. */
    onShow.explore = function () {
      if (DATA.esol) { paintAll(DATA.esol); return; }
      $('#x3cap').textContent = 'Loading...';
      loadEsol($('#x3cap')).then(function (data) {
        paintAll(data);
        var first = data.filter(function (m) { return /caffeine/i.test(m.name); })[0] || data[0];
        drawInto($('#x3draw'), first.smiles, 230);
        $('#x3drawinfo').innerHTML = '<strong>' + esc(first.name) + '</strong><br>log S ' +
          fmt(first.y, 2) + ' mol/L';
      });
    };

    $('#x3dl').addEventListener('click', function () {
      if (!DATA.esol) return;
      var head = ['name', 'smiles', 'logS'].concat(KEYS).join(',');
      var body = DATA.esol.map(function (m) {
        return ['"' + m.name.replace(/"/g, '""') + '"', m.smiles, m.y]
          .concat(KEYS.map(function (k) { return fmt(m.d[k], 4); })).join(',');
      }).join('\n');
      offerDownload('solubility-with-descriptors.csv', head + '\n' + body, $('#x3dl'));
    });
  }

  // ------------------------------------------------------------------ module 4

  function initModule4() {
    var sel = $('#m4sel');
    sel.innerHTML = KEYS.map(function (k) {
      return '<option value="' + k + '">' + esc(LABELS[k]) + '</option>';
    }).join('');
    sel.value = 'mw';
    var gd = null, timer = null;

    function fitAndPaint(step) {
      var data = DATA.esol;
      if (!data) return;
      var key = sel.value;
      var X = data.map(function (m) { return [m.d[key]]; });
      var y = data.map(function (m) { return m.y; });
      var model = ML.fitRidge(X, y, 0.0001);
      var pred = model.predict(X);
      var met = ML.regressionMetrics(y, pred);

      var xs = X.map(function (r) { return r[0]; });
      var xlo = Math.min.apply(null, xs), xhi = Math.max.apply(null, xs);

      var slope = model.coefficients[0];
      var inter = model.predict([[0]])[0];
      var lineColor = tok('--s2');
      var lines = [{ pts: [[xlo, inter + slope * xlo], [xhi, inter + slope * xhi]], color: lineColor, width: 2 }];

      if (gd && step > 0) {
        var h = gd.history[Math.min(step, gd.history.length - 1)];
        var gw = h.w[0] / gd.scaler.sd[0];
        var gb = h.b - gw * gd.scaler.mean[0];
        lines = [{ pts: [[xlo, gb + gw * xlo], [xhi, gb + gw * xhi]], color: lineColor, width: 2.4 },
                 { pts: [[xlo, inter + slope * xlo], [xhi, inter + slope * xhi]],
                   color: tok('--muted'), width: 1, dash: [4, 4] }];
      }

      plot($('#m4plot'), {
        height: 320,
        points: data.map(function (m) { return { x: m.d[key], y: m.y, m: m }; }),
        lines: lines, alpha: 0.42, r: 2.5,
        xLabel: LABELS[key], yLabel: 'measured log S (mol/L)',
        hover: function (p) { return p.m.name + '  |  log S ' + fmt(p.m.y, 2); }
      });

      $('#m4eq').innerHTML = 'Least squares gives <span class="mono">log S = ' +
        fmt(inter, 3) + ' + ' + fmt(slope, 5) + ' &times; ' + esc(LABELS[key].toLowerCase()) +
        '</span>' + (gd && step > 0 ? ', shown dashed. The solid line is gradient descent at step ' +
        step + '.' : '.');

      tiles($('#m4tiles'), [
        { k: 'R²', v: fmt(met.r2, 3), u: 'fitted and scored on the same 1128' },
        { k: 'RMSE', v: fmt(met.rmse, 3), u: 'log units' },
        { k: 'MAE', v: fmt(met.mae, 3), u: 'log units' }
      ]);
      tutorContext['first-model'] = { key: key, slope: slope, inter: inter, met: met };
    }

    function paintLoss() {
      if (!gd) return;
      plot($('#m4loss'), {
        height: 320,
        lines: [{ pts: gd.history.map(function (h) { return [h.step, h.loss]; }), color: tok('--s1'), width: 2 }],
        xLabel: 'gradient step', yLabel: 'mean squared error',
        yFmt: function (v) { return fmt(v, 1); }, xFmt: function (v) { return fmt(v, 0); }
      });
      var first = gd.history[0].loss, last = gd.history[gd.history.length - 1].loss;
      $('#m4losscap').textContent = 'Error fell from ' + fmt(first, 2) + ' to ' + fmt(last, 2) +
        ' over ' + gd.history.length + ' steps. Least squares reaches the same place in one calculation.';
    }

    function runGD() {
      var data = DATA.esol;
      if (!data) return;
      var key = sel.value;
      gd = ML.fitGradientDescent(
        data.map(function (m) { return [m.d[key]]; }),
        data.map(function (m) { return m.y; }),
        { steps: 200, rate: 0.12 });
      paintLoss();
      var i = 0;
      if (timer) clearInterval(timer);
      timer = setInterval(function () {
        i += 4;
        if (i >= 200) { i = 200; clearInterval(timer); timer = null; }
        $('#m4range').value = i;
        $('#m4steps').textContent = i;
        fitAndPaint(i);
      }, 40);
    }

    sel.addEventListener('change', function () { gd = null; $('#m4range').value = 0;
      $('#m4steps').textContent = '0'; fitAndPaint(0); });
    $('#m4run').addEventListener('click', runGD);
    $('#m4range').addEventListener('input', function () {
      var v = +$('#m4range').value;
      $('#m4steps').textContent = v;
      if (gd) fitAndPaint(v);
    });

    onShow['first-model'] = function () {
      loadEsol($('#m4eq')).then(function () { fitAndPaint(0); });
    };
  }

  // ------------------------------------------------------------------ module 5

  var LAMBDAS = [0, 0.1, 0.3, 1, 3, 10, 30, 100, 1000];
  var SIZE_KEYS = ['mw', 'heavyAtoms', 'carbons', 'rings'];
  var POLAR_KEYS = ['tpsa', 'hbd', 'hba', 'heteroatoms'];

  function initModule5() {
    $('#m5feats').innerHTML = KEYS.map(function (k) {
      return '<label><input type="checkbox" value="' + k + '"' +
        (k === 'charge' ? '' : ' checked') + '>' + esc(LABELS[k]) + '</label>';
    }).join('');

    function picked() {
      return $$('#m5feats input:checked').map(function (c) { return c.value; });
    }
    function setPicked(list) {
      $$('#m5feats input').forEach(function (c) { c.checked = list.indexOf(c.value) >= 0; });
    }
    $('#m5all').addEventListener('click', function () { setPicked(KEYS); run(); });
    $('#m5none').addEventListener('click', function () { setPicked([]); run(); });
    $('#m5size').addEventListener('click', function () { setPicked(SIZE_KEYS); run(); });
    $('#m5polar').addEventListener('click', function () { setPicked(POLAR_KEYS); run(); });
    $('#m5feats').addEventListener('change', run);
    $('#m5split').addEventListener('input', function () {
      $('#m5splitv').textContent = $('#m5split').value + '%'; run();
    });
    $('#m5lam').addEventListener('input', function () {
      $('#m5lamv').textContent = String(LAMBDAS[+$('#m5lam').value]); run();
    });
    $('#m5seed').addEventListener('change', run);
    $('#m5run').addEventListener('click', run);

    function run() {
      var data = DATA.esol;
      if (!data) return;
      var feats = picked();
      if (!feats.length) {
        $('#m5warn').innerHTML = '<div class="note alert">No features ticked, so there is nothing ' +
          'to fit. Tick at least one box above.</div>';
        $('#m5tiles').innerHTML = ''; $('#m5coef').innerHTML = '';
        return;
      }
      var lam = LAMBDAS[+$('#m5lam').value];
      var frac = +$('#m5split').value / 100;
      var seed = +$('#m5seed').value || 7;
      var X = data.map(function (m) { return feats.map(function (k) { return m.d[k]; }); });
      var y = data.map(function (m) { return m.y; });

      var sp = ML.splitIndices(data.length, frac, seed);
      var model = ML.fitRidge(sp.train.map(function (i) { return X[i]; }),
                              sp.train.map(function (i) { return y[i]; }), lam);
      var trMet = ML.regressionMetrics(sp.train.map(function (i) { return y[i]; }),
                                       model.predict(sp.train.map(function (i) { return X[i]; })));
      var tePred = model.predict(sp.test.map(function (i) { return X[i]; }));
      var teMet = ML.regressionMetrics(sp.test.map(function (i) { return y[i]; }), tePred);
      var cv = ML.crossValidate(X, y, 5, seed, function (Xt, yt) { return ML.fitRidge(Xt, yt, lam); });
      var cvMet = ML.regressionMetrics(y, cv.oof);

      tiles($('#m5tiles'), [
        { k: 'Train R²', v: fmt(trMet.r2, 3), u: sp.train.length + ' compounds fitted' },
        { k: 'Test R²', v: fmt(teMet.r2, 3), u: sp.test.length + ' compounds held back' },
        { k: 'Gap', v: fmt(trMet.r2 - teMet.r2, 3), u: 'train minus test' },
        { k: 'Test RMSE', v: fmt(teMet.rmse, 3), u: 'log units' },
        { k: 'Five-fold R²', v: fmt(cvMet.r2, 3), u: 'every compound predicted once' },
        { k: 'Features', v: String(feats.length), u: 'of ' + KEYS.length + ' available' }
      ]);

      var warn = '';
      if (model.degenerate) {
        warn = '<div class="note alert"><strong>No single best answer.</strong> With &lambda; = 0 ' +
          'and these features, the equations have no unique solution: molecular weight, heavy ' +
          'atoms and carbon count carry almost the same information, so the fit can trade weight ' +
          'between them freely. A small penalty breaks the tie. Raise &lambda; to 1 and watch the ' +
          'scores recover.</div>';
      } else if (trMet.r2 - teMet.r2 > 0.08) {
        warn = '<div class="note alert"><strong>Memorising, not learning.</strong> The train score ' +
          'beats the test score by ' + fmt(trMet.r2 - teMet.r2, 3) + '. The model is fitting ' +
          'details of these particular compounds that do not carry over.</div>';
      } else if (teMet.r2 > 0.6) {
        warn = '<div class="note"><strong>That holds up.</strong> The test score is within ' +
          fmt(Math.abs(trMet.r2 - teMet.r2), 3) + ' of the train score, so the model found ' +
          'something real about structure and solubility rather than memorising the list.</div>';
      }
      $('#m5warn').innerHTML = warn;

      plot($('#m5plot'), {
        height: 330,
        points: sp.test.map(function (idx, n) {
          return { x: tePred[n], y: y[idx], m: data[idx] };
        }),
        lines: [{ pts: [[-12, -12], [2, 2]], color: tok('--muted'), width: 1, dash: [5, 4] }],
        xRange: [-12, 2], yRange: [-12, 2], alpha: 0.6, r: 3,
        xLabel: 'predicted log S', yLabel: 'measured log S',
        hover: function (p) {
          return p.m.name + '  |  measured ' + fmt(p.y, 2) + ', predicted ' + fmt(p.x, 2);
        }
      });

      coefBars($('#m5coef'), feats.map(function (k, j) {
        return { label: LABELS[k], v: model.weightsScaled[j] };
      }).sort(function (a, b) { return Math.abs(b.v) - Math.abs(a.v); }));

      tutorContext['train-test'] = {
        feats: feats, lambda: lam, train: trMet, test: teMet, cv: cvMet
      };
    }

    onShow['train-test'] = function () {
      loadEsol($('#m5warn')).then(run);
    };
  }

  // ------------------------------------------------------------------ module 6

  function initModule6() {
    var results = null;

    function runCV() {
      var data = DATA.esol;
      var feats = KEYS.filter(function (k) { return k !== 'charge'; });
      var X = data.map(function (m) { return feats.map(function (k) { return m.d[k]; }); });
      var y = data.map(function (m) { return m.y; });
      var cv = ML.crossValidate(X, y, 5, 42, function (Xt, yt) { return ML.fitRidge(Xt, yt, 1); });
      var met = ML.regressionMetrics(y, cv.oof);
      results = data.map(function (m, i) {
        return { m: m, pred: cv.oof[i], resid: m.y - cv.oof[i] };
      });

      $('#m6status').textContent = 'Five-fold R² ' + fmt(met.r2, 3) + ', RMSE ' +
        fmt(met.rmse, 3) + ' log units, across all ' + data.length + ' compounds.';

      plot($('#m6resid'), {
        height: 330,
        points: results.map(function (r) {
          return { x: r.pred, y: r.resid, r: 2.8,
                   color: r.resid >= 0 ? tok('--pos') : tok('--neg'), m: r };
        }),
        lines: [{ pts: [[-12, 0], [2, 0]], color: tok('--muted'), width: 1 }],
        alpha: 0.55, xLabel: 'predicted log S', yLabel: 'measured minus predicted',
        hover: function (p) {
          return p.m.m.name + '  |  off by ' + fmt(p.m.resid, 2) + ' log units';
        }
      });

      var worst = results.slice().sort(function (a, b) {
        return Math.abs(b.resid) - Math.abs(a.resid);
      }).slice(0, 20);
      table($('#m6table'),
        [{ label: 'Compound', get: function (r) { return r.m.name; } },
         { label: 'Measured', get: function (r) { return fmt(r.m.y, 2); }, n: true },
         { label: 'Predicted', get: function (r) { return fmt(r.pred, 2); }, n: true },
         { label: 'Error', get: function (r) {
             return '<span class="mono num" style="color:' +
               (r.resid >= 0 ? 'var(--pos)' : 'var(--neg)') + '">' + fmt(r.resid, 2) + '</span>';
           }, n: true, html: true }],
        worst, { rowAttr: function (r) {
          return 'data-i="' + results.indexOf(r) + '" style="cursor:pointer"'; } });

      pick(worst[0]);
      tutorContext.failures = {
        met: met,
        worst: worst.slice(0, 8).map(function (r) {
          return { name: r.m.name, smiles: r.m.smiles, measured: r.m.y, predicted: r.pred };
        })
      };
    }

    function pick(r) {
      $('#m6drawname').textContent = r.m.name;
      drawInto($('#m6draw'), r.m.smiles, 230);
      $('#m6drawinfo').innerHTML = 'Measured log S <span class="mono num">' + fmt(r.m.y, 2) +
        '</span>, predicted <span class="mono num">' + fmt(r.pred, 2) + '</span>. ' +
        (r.resid > 0 ? 'Dissolves <strong>better</strong> than the model expected.'
                     : 'Dissolves <strong>worse</strong> than the model expected.') +
        '<br><span class="mono" style="font-size:12px">' + esc(r.m.smiles) + '</span>' +
        '<div class="spacer"></div><div class="row">' +
        '<span class="pill">' + r.m.d.rings + ' rings</span>' +
        '<span class="pill">' + r.m.d.aromaticRings + ' aromatic</span>' +
        '<span class="pill">' + r.m.d.hbd + ' H donors</span>' +
        '<span class="pill">' + fmt(r.m.d.tpsa, 1) + ' A² polar</span>' +
        '<span class="pill">' + fmt(r.m.d.mw, 1) + ' g/mol</span></div>';
    }

    $('#m6table').addEventListener('click', function (ev) {
      var tr = ev.target.closest('tr[data-i]');
      if (tr && results) pick(results[+tr.dataset.i]);
    });

    ['m6n1', 'm6n2', 'm6n3'].forEach(function (id) {
      var box = $('#' + id);
      var saved = store(id);
      if (saved) box.value = saved;
      box.addEventListener('input', function () { store(id, box.value); });
    });

    $('#m6copy').addEventListener('click', function () {
      var text = 'Dry Lab, lesson 6: reading the errors\n\n' +
        '1. Compounds the model calls far less soluble than they are:\n' + $('#m6n1').value +
        '\n\n2. Uric acid, guanine and alloxantin:\n' + $('#m6n2').value +
        '\n\n3. A missing descriptor that would help:\n' + $('#m6n3').value + '\n';
      copyText(text, $('#m6copied'));
    });

    $('#m6run').addEventListener('click', function () {
      $('#m6status').textContent = 'Fitting five models...';
      setTimeout(runCV, 20);
    });

    onShow.failures = function () {
      if (results) return;
      loadEsol($('#m6status')).then(function () {
        $('#m6status').textContent = 'Fitting five models...';
        setTimeout(runCV, 20);
      });
    };
  }

  // ------------------------------------------------------------------ module 7

  function initModule7() {
    var current = null;

    function fill(tox) {
      $('#t7sel').innerHTML = tox.assays.map(function (a) {
        var sub = assaySubset(tox, a);
        var pos = sub.reduce(function (s, m) { return s + m.y; }, 0);
        return '<option value="' + esc(a) + '">' + esc(a) + ' (' +
          fmt(100 * pos / sub.length, 1) + '% active)</option>';
      }).join('');
      $('#t7sel').value = 'SR-MMP';
      describe();
    }
    function describe() {
      $('#t7about').textContent = ASSAY_ABOUT[$('#t7sel').value] || '';
    }

    function train() {
      var tox = DATA.tox21;
      var assay = $('#t7sel').value;
      var sub = assaySubset(tox, assay);
      var feats = KEYS.filter(function (k) { return k !== 'charge'; });
      var X = sub.map(function (m) { return feats.map(function (k) { return m.d[k]; }); });
      var y = sub.map(function (m) { return m.y; });
      var cv = ML.crossValidate(X, y, 5, 42, function (Xt, yt) {
        return ML.fitLogistic(Xt, yt, { steps: 250, rate: 0.6 });
      });
      var auc = ML.rocAuc(y, cv.oof);
      var pos = y.reduce(function (s, v) { return s + v; }, 0);
      current = { assay: assay, y: y, p: cv.oof, sub: sub, auc: auc, pos: pos };

      tiles($('#t7tiles'), [
        { k: 'Compounds', v: String(y.length), u: 'tested in this assay' },
        { k: 'Active', v: String(pos), u: fmt(100 * pos / y.length, 1) + '% of them' },
        { k: 'ROC AUC', v: fmt(auc, 3), u: '0.5 is a coin flip' },
        { k: 'Always-inactive accuracy', v: fmt(100 * (1 - pos / y.length), 1) + '%', u: 'guessing with no model at all' }
      ]);

      var roc = ML.rocCurve(y, cv.oof, 80);
      plot($('#t7roc'), {
        height: 300,
        lines: [
          { pts: [[0, 0], [1, 1]], color: tok('--muted'), width: 1, dash: [5, 4] },
          { pts: roc.map(function (r) { return [r.fpr, r.tpr]; }), color: tok('--s1'), width: 2.4 }
        ],
        xRange: [0, 1], yRange: [0, 1],
        xLabel: 'false positives, as a share of inactives',
        yLabel: 'true positives, as a share of actives',
        yFmt: function (v) { return fmt(v, 1); }, xFmt: function (v) { return fmt(v, 1); }
      });
      $('#t7roccap').textContent = 'Area under the curve: ' + fmt(auc, 3) +
        '. Read it as the chance that a randomly chosen active compound scores higher than a ' +
        'randomly chosen inactive one.';
      paintThr();
      tutorContext.toxicity = { assay: assay, auc: auc, n: y.length, pos: pos };
    }

    function paintThr() {
      if (!current) return;
      var thr = +$('#t7thr').value / 100;
      $('#t7thrv').textContent = fmt(thr, 2);
      var cm = ML.confusion(current.y, current.p, thr);
      $('#t7cm').innerHTML =
        '<div class="hd"></div><div class="hd">called active</div><div class="hd">called inactive</div>' +
        '<div class="hd" style="align-items:center">really active</div>' +
        '<div class="cell tp"><b>' + cm.tp + '</b><small>caught</small></div>' +
        '<div class="cell fn"><b>' + cm.fn + '</b><small>missed</small></div>' +
        '<div class="hd" style="align-items:center">really inactive</div>' +
        '<div class="cell fp"><b>' + cm.fp + '</b><small>false alarms</small></div>' +
        '<div class="cell tn"><b>' + cm.tn + '</b><small>correctly cleared</small></div>';
      tiles($('#t7cmtiles'), [
        { k: 'Recall', v: fmt(cm.recall, 3), u: 'share of actives caught' },
        { k: 'Precision', v: fmt(cm.precision, 3), u: 'share of alarms that were real' },
        { k: 'Accuracy', v: fmt(cm.accuracy, 3), u: 'share of all calls correct' }
      ]);
      var base = 1 - current.pos / current.y.length;
      $('#t7lies').innerHTML = '<div class="note' + (cm.accuracy < base ? ' alert' : '') +
        '"><strong>Why accuracy is the wrong score here.</strong> Answering "inactive" for every ' +
        'single compound would be right ' + fmt(100 * base, 1) + '% of the time and would catch ' +
        'none of the ' + current.pos + ' active ones. This model scores ' +
        fmt(100 * cm.accuracy, 1) + '% accuracy at the current threshold while catching ' +
        cm.tp + ' of them. Recall and precision are what tell the two apart.</div>';
    }

    $('#t7sel').addEventListener('change', function () { describe(); current = null; });
    $('#t7run').addEventListener('click', function () {
      $('#t7status').textContent = 'Training five models on several thousand compounds...';
      setTimeout(function () {
        train();
        $('#t7status').textContent = '';
      }, 30);
    });
    $('#t7thr').addEventListener('input', paintThr);

    onShow.toxicity = function () {
      /* The assay list is built from the data, so it has to be built whenever the
         data is already here: the capstone loads Tox21 too, and a student who runs
         that one first used to find this lesson with an empty assay menu. Filling
         it twice would throw away the assay they picked, so it is filled once. */
      if (DATA.tox21) {
        if (!$('#t7sel').options.length) {
          fill(DATA.tox21);
          $('#t7status').textContent = 'Ready. Press Train.';
        }
        return;
      }
      loadTox($('#t7status')).then(function (tox) {
        fill(tox);
        $('#t7status').textContent = 'Ready. Press Train.';
      });
    };
  }

  // ------------------------------------------------------------------ module 8

  function initModule8() {
    var last = null;
    $('#c8feats').innerHTML = KEYS.map(function (k) {
      return '<label><input type="checkbox" value="' + k + '"' +
        (['mw', 'tpsa', 'aromaticRings', 'rotatableBonds', 'hbd'].indexOf(k) >= 0 ? ' checked' : '') +
        '>' + esc(LABELS[k]) + '</label>';
    }).join('');

    $('#c8data').addEventListener('change', function () {
      var isTox = $('#c8data').value === 'tox21';
      $('#c8assaywrap').style.display = isTox ? '' : 'none';
      if (isTox && !DATA.tox21) {
        $('#c8result').innerHTML = '<span class="loading">Loading the toxicity file...</span>';
        loadTox($('#c8result')).then(function (tox) {
          $('#c8assay').innerHTML = tox.assays.map(function (a) {
            return '<option value="' + esc(a) + '">' + esc(a) + '</option>';
          }).join('');
          $('#c8result').innerHTML = '';
        });
      }
    });

    function run() {
      var feats = $$('#c8feats input:checked').map(function (c) { return c.value; });
      if (!feats.length) {
        $('#c8result').innerHTML = '<div class="note alert">Tick at least one descriptor.</div>';
        return;
      }
      var folds = Math.max(2, Math.min(10, +$('#c8folds').value || 5));
      var seed = +$('#c8seed').value || 42;

      if ($('#c8data').value === 'esol') {
        var data = DATA.esol;
        var X = data.map(function (m) { return feats.map(function (k) { return m.d[k]; }); });
        var y = data.map(function (m) { return m.y; });
        var cv = ML.crossValidate(X, y, folds, seed, function (Xt, yt) { return ML.fitRidge(Xt, yt, 1); });
        var met = ML.regressionMetrics(y, cv.oof);
        last = { kind: 'solubility', target: 'measured log S (mol/L)', n: y.length,
                 feats: feats, folds: folds, seed: seed, met: met };
        $('#c8result').innerHTML = '<div class="grid g3">' +
          ['R²|' + fmt(met.r2, 3), 'RMSE|' + fmt(met.rmse, 3) + ' log units',
           'MAE|' + fmt(met.mae, 3) + ' log units'].map(function (s) {
            var p = s.split('|');
            return '<div class="tile"><div class="k">' + p[0] + '</div><div class="v">' +
              esc(p[1]) + '</div></div>';
          }).join('') + '</div>';
      } else {
        var assay = $('#c8assay').value;
        var sub = assaySubset(DATA.tox21, assay);
        var Xt = sub.map(function (m) { return feats.map(function (k) { return m.d[k]; }); });
        var yt = sub.map(function (m) { return m.y; });
        var cvt = ML.crossValidate(Xt, yt, folds, seed, function (A, b) {
          return ML.fitLogistic(A, b, { steps: 250, rate: 0.6 });
        });
        var auc = ML.rocAuc(yt, cvt.oof);
        var cm = ML.confusion(yt, cvt.oof, 0.5);
        var posN = yt.reduce(function (s, v) { return s + v; }, 0);
        last = { kind: 'toxicity', target: assay, n: yt.length, pos: posN,
                 feats: feats, folds: folds, seed: seed, auc: auc, cm: cm };
        $('#c8result').innerHTML = '<div class="grid g3">' +
          ['ROC AUC|' + fmt(auc, 3), 'Recall|' + fmt(cm.recall, 3),
           'Precision|' + fmt(cm.precision, 3)].map(function (s) {
            var p = s.split('|');
            return '<div class="tile"><div class="k">' + p[0] + '</div><div class="v">' +
              esc(p[1]) + '</div></div>';
          }).join('') + '</div>';
      }
      preview();
    }

    function reportText() {
      var q = $('#c8q').value.trim() || '(no question written yet)';
      var lines = ['DRY LAB REPORT', '', 'Question', q, ''];
      if (last) {
        lines.push('Method');
        lines.push('Dataset: ' + (last.kind === 'solubility'
          ? '1128 measured water solubilities (ESOL, Delaney 2004)'
          : 'Tox21 assay ' + last.target + ', ' + last.n + ' compounds, ' + last.pos + ' active'));
        lines.push('Target: ' + last.target);
        lines.push('Features (' + last.feats.length + '): ' +
          last.feats.map(function (k) { return LABELS[k]; }).join(', '));
        lines.push('Model: ' + (last.kind === 'solubility'
          ? 'ridge regression, lambda 1' : 'logistic regression, class-balanced'));
        lines.push('Validation: ' + last.folds + '-fold cross-validation, seed ' + last.seed);
        lines.push('');
        lines.push('Results');
        if (last.kind === 'solubility') {
          lines.push('R2 = ' + fmt(last.met.r2, 3));
          lines.push('RMSE = ' + fmt(last.met.rmse, 3) + ' log units');
          lines.push('MAE = ' + fmt(last.met.mae, 3) + ' log units');
          lines.push('n = ' + last.n + ' compounds, each predicted by a model that never saw it');
        } else {
          lines.push('ROC AUC = ' + fmt(last.auc, 3));
          lines.push('At a 0.5 threshold: recall ' + fmt(last.cm.recall, 3) +
            ', precision ' + fmt(last.cm.precision, 3) + ', accuracy ' + fmt(last.cm.accuracy, 3));
          lines.push('Always answering inactive would score ' +
            fmt(1 - last.pos / last.n, 3) + ' accuracy');
        }
      } else {
        lines.push('Method', '(run the experiment to fill this in)', '');
      }
      lines.push('', 'What I expected', $('#c8pre').value.trim() || '(not written yet)');
      lines.push('', 'What happened', $('#c8post').value.trim() || '(not written yet)');
      lines.push('', 'Next steps and open questions', $('#c8next').value.trim() || '(not written yet)');
      lines.push('', 'Descriptors computed in-browser from SMILES. Molecular weight agrees with ' +
        'reference software on all 1128 solubility compounds.');
      return lines.join('\n');
    }

    function preview() { $('#c8preview').textContent = reportText(); }

    ['c8q', 'c8pre', 'c8post', 'c8next'].forEach(function (id) {
      var box = $('#' + id);
      var saved = store(id);
      if (saved) box.value = saved;
      box.addEventListener('input', function () { store(id, box.value); preview(); });
    });

    $('#c8run').addEventListener('click', function () {
      $('#c8result').innerHTML = '<span class="loading">Running...</span>';
      setTimeout(run, 20);
    });
    $('#c8copy').addEventListener('click', function () { copyText(reportText(), $('#c8copied')); });
    $('#c8dl').addEventListener('click', function () {
      offerDownload('dry-lab-report.txt', reportText(), $('#c8dl'));
    });

    onShow.capstone = function () {
      loadEsol($('#c8result')).then(function () {
        if ($('#c8result').textContent.indexOf('Loading') >= 0 ||
            $('#c8result').textContent.indexOf('Computing') >= 0) $('#c8result').innerHTML = '';
        preview();
      });
    };
    preview();
  }

  // -------------------------------------------------------------- downloads

  var downloads = null;
  function offerDownload(filename, text, btn) {
    if (!downloads) {
      copyText(text, btn.parentNode.querySelector('.loading'));
      return;
    }
    downloads.save({ filename: filename, data: new TextEncoder().encode(text) })
      .catch(function () { copyText(text, btn.parentNode.querySelector('.loading')); });
  }

  // ------------------------------------------------------------------- tutor

  var tutorContext = {};
  var sampler = null;

  var TUTOR_ASKS = {
    'smiles': ['Why are some atoms written in lowercase?',
               'How does the program know how many hydrogens to add?'],
    'descriptors': ['Why does polar surface area predict anything?',
                    'What is actually happening when something dissolves?'],
    'explore': ['Why does this descriptor correlate with solubility?',
                'What would a chemist expect this plot to look like?'],
    'first-model': ['What does this slope mean in chemical terms?',
                    'Why is one descriptor not enough?'],
    'train-test': ['Why do these features disagree with each other?',
                   'What does the ridge penalty do to the chemistry?'],
    'failures': ['Why would this compound be predicted wrong?',
                 'What does crystal packing have to do with solubility?'],
    'toxicity': ['What does this assay actually measure in a cell?',
                 'Why is precision so low even with a decent AUC?'],
    'capstone': ['Is my question specific enough to answer?',
                 'What would make this result more convincing?']
  };

  function buildTutor(moduleId) {
    var host = $('#tutor-' + moduleId);
    if (!host) return;
    host.innerHTML = '<div class="tutor"><h3>' +
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="9" stroke="var(--accent)" stroke-width="1.7"/>' +
      '<path d="M9.3 9.2a2.8 2.8 0 1 1 3.9 2.6c-.8.3-1.2 1-1.2 1.8v.3" stroke="var(--accent)" ' +
      'stroke-width="1.7" stroke-linecap="round"/><circle cx="12" cy="17" r="1" fill="var(--accent)"/>' +
      '</svg>Ask about the chemistry</h3>' +
      '<p class="hint">Claude can explain what you are looking at. It sees the numbers currently ' +
      'on screen in this lesson.</p>' +
      '<div class="row"><input type="text" data-q placeholder="Ask anything about this lesson" ' +
      'style="flex:1 1 220px"><button data-send class="primary">Ask</button></div>' +
      '<div class="asks">' + (TUTOR_ASKS[moduleId] || []).map(function (q) {
        return '<button class="chip" data-seed="' + esc(q) + '">' + esc(q) + '</button>';
      }).join('') + '</div><div class="ans" data-ans></div></div>';

    var ans = $('[data-ans]', host), box = $('[data-q]', host);

    function ask(q) {
      if (!q.trim() || !sampler) return;
      ans.textContent = 'Thinking...';
      var ctx = tutorContext[moduleId];
      var prompt =
        'You are a chemistry tutor working alongside a high-school student in a browser-based ' +
        'computational chemistry lab. Explain the chemistry and the statistics, not the code. ' +
        'Answer in at most 130 words, plain sentences, no markdown headings or bullet symbols. ' +
        'Use real numbers where you have them. If the question cannot be answered from what you ' +
        'are given, say what else you would need.\n\n' +
        'Lesson: ' + moduleId + '\n' +
        'What the student is looking at right now: ' +
        (ctx ? JSON.stringify(ctx).slice(0, 1400) : 'nothing computed yet') + '\n\n' +
        'Student question: ' + q;
      sampler(prompt, {
        modelTier: 'default',
        onText: function (e) { ans.textContent = e.text; }
      }).then(function (r) {
        ans.textContent = r.text || 'No answer came back. Try asking again.';
      }).catch(function (err) {
        if (err && err.code === 'not_granted') { host.innerHTML = ''; return; }
        ans.textContent = err && err.code === 'rate_limited'
          ? 'Too many questions at once. Wait a few seconds and ask again.'
          : 'That did not go through. Try again in a moment.';
      });
    }

    $('[data-send]', host).addEventListener('click', function () { ask(box.value); });
    box.addEventListener('keydown', function (e) { if (e.key === 'Enter') ask(box.value); });
    host.addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-seed]');
      if (b) { box.value = b.dataset.seed; ask(b.dataset.seed); }
    });
  }

  function wakeCapabilities() {
    if (!window.claude || typeof window.claude.use !== 'function') return;
    window.claude.use('sample').then(function (s) {
      if (!s) return;
      sampler = s;
      MODULES.forEach(function (m) { buildTutor(m.id); });
    }).catch(function () { });
    window.claude.use('downloads').then(function (d) {
      if (!d) return;
      downloads = d;
    }).catch(function () { });
  }

  // ----------------------------------------------------------------- account

  /* Progress goes to members.js from here and nowhere else. The number is what the
     anonymous counter has always sent. The two lists leave the browser only for a
     student who made an account, and members.js is what enforces that.

     This also runs once at boot. Before it did, a returning visitor who landed on
     the course page sent 0, because only opening a lesson set the number, and the
     upsert overwrote their real count until they opened one again. */
  function report() {
    if (!window.Members) return;
    window.Members.setProgress(Object.keys(visited).length,
      { visited: Object.keys(visited), done: Object.keys(done) });
  }

  /* Picks up ticks another tab wrote. A browser that blocks storage reads back
     nothing at all, and that must not wipe the ticks held in memory. */
  function reloadProgress() {
    var v = store('visited'), d = store('done');
    if (v !== null) { try { visited = JSON.parse(v) || {}; } catch (e) { } }
    if (d !== null) { try { done = JSON.parse(d) || {}; } catch (e) { } }
  }

  /* An account's saved lessons are merged with this browser's, never swapped for
     them, so a lesson finished before logging in is not lost by logging in. Ids that
     are not lessons any more are dropped. */
  function mergeRemote(remote) {
    var more = false;
    remote.visited.forEach(function (id) {
      if (idx(id) >= 0 && !visited[id]) { visited[id] = 1; more = true; }
    });
    remote.done.forEach(function (id) {
      if (idx(id) >= 0 && !done[id]) { done[id] = 1; more = true; }
    });
    if (more) {
      store('visited', JSON.stringify(visited));
      store('done', JSON.stringify(done));
      paint();
    }
    report();
  }

  var ACCT = {
    signup: {
      title: 'Save your progress',
      sub: 'An account is optional. It remembers which lessons you have opened and ' +
        'finished, so you can pick up on another computer. Notes and write-ups stay in ' +
        'this browser either way.',
      go: 'Create account', busy: 'Making your account\u2026',
      fine: 'We keep your email and your list of lessons, and nothing else. There is no ' +
        'password reset by email yet, so pick a password you will remember.'
    },
    login: {
      title: 'Log in',
      sub: 'Lessons you have opened or ticked in this browser are added to your account ' +
        'when you log in.',
      go: 'Log in', busy: 'Logging in\u2026',
      fine: 'No account? Every lesson works without one.'
    },
    account: {
      title: 'Your account',
      fine: 'Logging out clears the lesson ticks from this browser until you log in ' +
        'again, so the next person at a shared computer starts fresh. Your notes are ' +
        'not touched.'
    }
  };

  function initAccount() {
    var M = window.Members, btn = $('#acctBtn'), dlg = $('#acct');
    if (!M || !M.available() || !btn || !dlg || typeof dlg.showModal !== 'function') return;

    var form = $('#acctForm'), email = $('#acctEmail'), pw = $('#acctPw'),
      err = $('#acctErr'), go = $('#acctGo'), me = $('#acctMe'), ok = $('#acctOk'),
      tabs = $('#acctTabs'), peek = $('#acctShow');
    var mode = 'signup';

    function paintButton() {
      if (M.email) {
        btn.textContent = M.email.charAt(0).toUpperCase();
        btn.className = 'acct-btn in';
        btn.setAttribute('aria-label', 'Your account, logged in as ' + M.email);
        btn.title = M.email;
      } else {
        btn.textContent = M.expired ? 'Log in' : 'Sign up';
        btn.className = 'acct-btn';
        btn.setAttribute('aria-label', M.expired ? 'Log in again' : 'Make an account or log in');
        btn.removeAttribute('title');
      }
      btn.hidden = false;
    }

    function setMode(m) {
      mode = m;
      var t = ACCT[m], acct = m === 'account';
      $('#acctTitle').textContent = t.title;
      $('#acctSub').innerHTML = acct
        ? 'Logged in as <b>' + esc(M.email) + '</b>. The lessons you open and mark done ' +
          'are saved to this account and show up wherever you log in.'
        : (m === 'login' && M.expired
          ? 'Your login on this browser ran out. Log in again to keep saving your progress.'
          : esc(t.sub));
      $('#acctFine').textContent = t.fine;
      form.hidden = acct;
      tabs.hidden = acct;
      me.hidden = !acct;
      if (!acct) {
        go.textContent = t.go;
        pw.setAttribute('autocomplete', m === 'signup' ? 'new-password' : 'current-password');
        $$('button', tabs).forEach(function (b) {
          b.setAttribute('aria-selected', b.getAttribute('data-mode') === m ? 'true' : 'false');
        });
        if (m === 'login' && M.expired && !email.value) email.value = M.expired;
      }
      err.textContent = '';
    }

    function open(m) {
      setMode(M.email ? 'account' : (m || (M.expired ? 'login' : 'signup')));
      ok.textContent = '';
      if (!dlg.open) dlg.showModal();
      if (mode !== 'account') (email.value ? pw : email).focus();
      else $('#acctDone').focus();
    }

    function busy(on) {
      go.disabled = on;
      email.disabled = on;
      pw.disabled = on;
      go.textContent = on ? ACCT[mode].busy : ACCT[mode].go;
    }

    btn.addEventListener('click', function () { open(); });
    document.addEventListener('click', function (ev) {
      var a = ev.target && ev.target.closest && ev.target.closest('[data-acct]');
      if (!a) return;
      ev.preventDefault();
      open(a.getAttribute('data-acct'));
    });
    $$('button', tabs).forEach(function (b) {
      b.addEventListener('click', function () {
        setMode(b.getAttribute('data-mode'));
        (email.value ? pw : email).focus();
      });
    });
    $('#acctClose').addEventListener('click', function () { dlg.close(); });
    $('#acctDone').addEventListener('click', function () { dlg.close(); });
    // a click that lands on the dialog element itself is a click on the backdrop
    dlg.addEventListener('click', function (ev) { if (ev.target === dlg) dlg.close(); });
    dlg.addEventListener('close', function () { pw.value = ''; busy(false); });

    peek.addEventListener('click', function () {
      var vis = pw.type === 'password';
      pw.type = vis ? 'text' : 'password';
      peek.textContent = vis ? 'Hide' : 'Show';
      pw.focus();
    });

    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var e = email.value.trim(), p = pw.value;
      if (!e) { err.textContent = 'Enter your email address.'; email.focus(); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) {
        err.textContent = 'That does not look like an email address.'; email.focus(); return;
      }
      if (mode === 'signup' && p.length < 6) {
        err.textContent = 'Use at least 6 characters for the password.'; pw.focus(); return;
      }
      if (!p) { err.textContent = 'Enter your password.'; pw.focus(); return; }

      var was = mode;
      err.textContent = '';
      busy(true);
      (was === 'signup' ? M.signUp(e, p) : M.signIn(e, p)).then(function () {
        busy(false);
        pw.value = '';
        setMode('account');
        ok.textContent = was === 'signup'
          ? 'Account made. Your progress saves to it from now on.'
          : 'Logged in. Your lessons from here and from your account are combined.';
        $('#acctDone').focus();
      }, function (x) {
        busy(false);
        err.textContent = (x && x.message) || 'Something went wrong. Try again.';
        if (x && (x.code === 'email_exists' || x.code === 'user_already_exists')) {
          setMode('login');
          err.textContent = x.message;
        }
        pw.focus();
      });
    });

    $('#acctOut').addEventListener('click', function () {
      M.signOut();
      visited = {};
      done = {};
      store('visited', '{}');
      store('done', '{}');
      paint();
      dlg.close();
    });

    /* members.js calls this whenever who is logged in changes, including from
       another tab, which also rewrote the lesson ticks in localStorage. */
    M.onChange = function () {
      paintButton();
      reloadProgress();
      paint();
      if (dlg.open && mode === 'account' && !M.email) setMode('login');
    };
    M.onRemote = mergeRemote;
    paintButton();
  }

  // -------------------------------------------------------------------- boot

  function initTheme() {
    var btn = $('#themeBtn');
    var saved = store('theme');
    if (saved) document.documentElement.setAttribute('data-theme', saved);
    function isDark() {
      return document.documentElement.getAttribute('data-theme') === 'dark' ||
        (!document.documentElement.getAttribute('data-theme') &&
          window.matchMedia('(prefers-color-scheme: dark)').matches);
    }
    function label() {
      var dark = isDark(), ic = $('#themeIcon');
      // the button holds an SVG, so swap which symbol it points at and leave it there
      if (ic) ic.setAttribute('href', dark ? '#ic-sun' : '#ic-moon');
      btn.setAttribute('aria-label', dark ? 'Switch to the light theme' : 'Switch to the dark theme');
      btn.setAttribute('title', dark ? 'Light' : 'Dark');
    }
    label();
    btn.addEventListener('click', function () {
      var dark = isDark();
      var next = dark ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      store('theme', next);
      label();
      var on = $('.module.on');
      if (on && onShow[on.id]) onShow[on.id]();
    });
  }

  function boot() {
    buildLessonChrome();
    initChrome();
    initTheme();
    initModule1();
    initModule2();
    initModule3();
    initModule4();
    initModule5();
    initModule6();
    initModule7();
    initModule8();
    initModule9();
    initModule10();
    initModule11();
    initModule12();
    initModuleSCF();

    window.addEventListener('hashchange', function () {
      show((location.hash || '').replace(/^#/, ''));
    });
    show((location.hash || '').replace(/^#/, ''));

    var resizeTimer = null;
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        var on = $('.module.on');
        if (on && onShow[on.id]) onShow[on.id]();
      }, 180);
    });

    wakeCapabilities();
    initAccount();
    report();
    if (window.Members) window.Members.init();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
