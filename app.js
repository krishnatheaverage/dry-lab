/* app.js - the lab itself: navigation, the eight modules, the charts and the tutor. */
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

  /* The course is eight lessons grouped into four units. MODULES is the running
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
    if (!next) {
      el.innerHTML = '<a class="btn primary big" href="#capstone">Back to the capstone' +
        icon('right') + '</a>' +
        '<span style="align-self:center;color:var(--muted);font-size:14px">' +
        'All eight lessons are marked done.</span>';
      return;
    }
    el.innerHTML = '<a class="btn primary big" href="#' + next.id + '">' +
      (d ? 'Continue with lesson ' + (idx(next.id) + 1) : 'Start lesson 1') +
      icon('right') + '</a>' +
      '<span style="align-self:center;color:var(--muted);font-size:14px">' +
      (d ? d + ' of 8 done, about ' + fmtMins(left) + ' left'
         : 'No sign-up required. Everything runs in this tab.') + '</span>';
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

  function paint() {
    buildRail(); buildHome(); updateCta(); updateMeters(); updateDone(); markCurrent();
  }

  /* The breadcrumb, the lesson meta line and the footer are the same shape on
     every lesson, so they are built once from MODULES instead of being written
     out eight times in the page. */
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
      if (window.Members) window.Members.setProgress(Object.keys(visited).length);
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
    if (window.Members) window.Members.init();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
