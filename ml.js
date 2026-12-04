/* ml.js - the small amount of machine learning this lab needs, written out in full
   so a student can read every step: ridge regression by normal equations, logistic
   regression by gradient descent, and the metrics that go with each. */
(function (global) {
  'use strict';

  /* A seeded generator, so a split you share with a classmate is the same split. */
  function rng(seed) {
    var s = seed >>> 0;
    return function () {
      s += 0x6d2b79f5;
      var t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffled(n, seed) {
    var idx = [], r = rng(seed);
    for (var i = 0; i < n; i++) idx.push(i);
    for (var j = n - 1; j > 0; j--) {
      var k = Math.floor(r() * (j + 1));
      var tmp = idx[j]; idx[j] = idx[k]; idx[k] = tmp;
    }
    return idx;
  }

  function splitIndices(n, testFraction, seed) {
    var idx = shuffled(n, seed);
    var nTest = Math.max(1, Math.round(n * testFraction));
    return { test: idx.slice(0, nTest), train: idx.slice(nTest) };
  }

  function foldIndices(n, k, seed) {
    var idx = shuffled(n, seed), folds = [];
    for (var f = 0; f < k; f++) folds.push([]);
    idx.forEach(function (v, i) { folds[i % k].push(v); });
    return folds;
  }

  // ------------------------------------------------------- scaling and solving

  function standardizer(X) {
    var n = X.length, p = X[0].length;
    var mean = new Array(p).fill(0), sd = new Array(p).fill(0);
    for (var j = 0; j < p; j++) {
      for (var i = 0; i < n; i++) mean[j] += X[i][j];
      mean[j] /= n;
      for (i = 0; i < n; i++) sd[j] += Math.pow(X[i][j] - mean[j], 2);
      sd[j] = Math.sqrt(sd[j] / Math.max(1, n - 1)) || 1;
    }
    return {
      mean: mean, sd: sd,
      apply: function (rows) {
        return rows.map(function (r) {
          return r.map(function (v, j) { return (v - mean[j]) / sd[j]; });
        });
      }
    };
  }

  /* Gauss-Jordan with partial pivoting. Matrices here are at most ~15x15. */
  function solve(A, b) {
    var n = b.length;
    var M = A.map(function (row, i) { return row.slice().concat([b[i]]); });
    for (var c = 0; c < n; c++) {
      var piv = c;
      for (var r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      if (Math.abs(M[piv][c]) < 1e-12) return null;
      var t = M[c]; M[c] = M[piv]; M[piv] = t;
      var d = M[c][c];
      for (var j = c; j <= n; j++) M[c][j] /= d;
      for (r = 0; r < n; r++) {
        if (r === c) continue;
        var f = M[r][c];
        if (!f) continue;
        for (j = c; j <= n; j++) M[r][j] -= f * M[c][j];
      }
    }
    return M.map(function (row) { return row[n]; });
  }

  /* Ridge regression: minimise ||Xw - y||^2 + lambda*||w||^2.
     Features are standardised and the intercept is left unpenalised. */
  function fitRidge(X, y, lambda) {
    lambda = lambda || 0;
    var n = X.length, p = X[0].length;
    var sc = standardizer(X);
    var Z = sc.apply(X);
    var yMean = y.reduce(function (a, b) { return a + b; }, 0) / n;
    var yc = y.map(function (v) { return v - yMean; });

    var A = [], bv = [];
    for (var j = 0; j < p; j++) {
      A.push(new Array(p).fill(0));
      bv.push(0);
    }
    for (var i = 0; i < n; i++) {
      for (j = 0; j < p; j++) {
        bv[j] += Z[i][j] * yc[i];
        for (var k = j; k < p; k++) A[j][k] += Z[i][j] * Z[i][k];
      }
    }
    for (j = 0; j < p; j++) {
      for (k = 0; k < j; k++) A[j][k] = A[k][j];
      A[j][j] += lambda;
    }
    /* With no penalty and two features carrying the same information, X'X has no
       inverse and there is no single best answer. Say so instead of failing quietly. */
    var w = solve(A, bv), degenerate = false;
    if (!w) {
      degenerate = true;
      for (j = 0; j < p; j++) A[j][j] += 1e-6 * n;
      w = solve(A, bv) || new Array(p).fill(0);
    }

    return {
      kind: 'ridge',
      degenerate: degenerate,
      weightsScaled: w,
      intercept: yMean,
      scaler: sc,
      lambda: lambda,
      /* Coefficients in the original units, which is what students want to read. */
      coefficients: w.map(function (wj, j) { return wj / sc.sd[j]; }),
      predict: function (rows) {
        var Zr = sc.apply(rows);
        return Zr.map(function (z) {
          var s = yMean;
          for (var j = 0; j < p; j++) s += z[j] * w[j];
          return s;
        });
      }
    };
  }

  /* The same straight line found by repeated small steps downhill, so the
     optimisation module has something to animate. */
  function fitGradientDescent(X, y, opts) {
    opts = opts || {};
    var steps = opts.steps || 200, rate = opts.rate || 0.1;
    var n = X.length, p = X[0].length;
    var sc = standardizer(X);
    var Z = sc.apply(X);
    var w = new Array(p).fill(0), b = 0, history = [];

    for (var s = 0; s < steps; s++) {
      var gw = new Array(p).fill(0), gb = 0, loss = 0;
      for (var i = 0; i < n; i++) {
        var pred = b;
        for (var j = 0; j < p; j++) pred += w[j] * Z[i][j];
        var e = pred - y[i];
        loss += e * e;
        gb += e;
        for (j = 0; j < p; j++) gw[j] += e * Z[i][j];
      }
      loss /= n; gb = 2 * gb / n;
      for (j = 0; j < p; j++) gw[j] = 2 * gw[j] / n;
      history.push({ step: s, loss: loss, w: w.slice(), b: b });
      b -= rate * gb;
      for (j = 0; j < p; j++) w[j] -= rate * gw[j];
    }
    return {
      kind: 'gd', history: history, scaler: sc,
      coefficients: w.map(function (wj, j) { return wj / sc.sd[j]; }),
      predict: function (rows) {
        var Zr = sc.apply(rows);
        return Zr.map(function (z) {
          var acc = b;
          for (var j = 0; j < p; j++) acc += z[j] * w[j];
          return acc;
        });
      }
    };
  }

  /* Logistic regression for the toxicity module. Class weights matter here,
     because the active compounds are a small minority of the dataset. */
  function fitLogistic(X, y, opts) {
    opts = opts || {};
    var steps = opts.steps || 400, rate = opts.rate || 0.5, l2 = opts.l2 === undefined ? 0.01 : opts.l2;
    var n = X.length, p = X[0].length;
    var sc = standardizer(X);
    var Z = sc.apply(X);
    var nPos = y.reduce(function (a, v) { return a + (v ? 1 : 0); }, 0);
    var nNeg = n - nPos;
    var wPos = opts.balance === false ? 1 : (nPos ? n / (2 * nPos) : 1);
    var wNeg = opts.balance === false ? 1 : (nNeg ? n / (2 * nNeg) : 1);
    var w = new Array(p).fill(0), b = 0, history = [];

    for (var s = 0; s < steps; s++) {
      var gw = new Array(p).fill(0), gb = 0, loss = 0, wsum = 0;
      for (var i = 0; i < n; i++) {
        var z = b;
        for (var j = 0; j < p; j++) z += w[j] * Z[i][j];
        var pr = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
        var cw = y[i] ? wPos : wNeg;
        wsum += cw;
        loss += -cw * (y[i] ? Math.log(Math.max(1e-12, pr)) : Math.log(Math.max(1e-12, 1 - pr)));
        var e = cw * (pr - y[i]);
        gb += e;
        for (j = 0; j < p; j++) gw[j] += e * Z[i][j];
      }
      history.push({ step: s, loss: loss / wsum });
      b -= rate * gb / wsum;
      for (j = 0; j < p; j++) w[j] -= rate * (gw[j] / wsum + l2 * w[j]);
    }

    return {
      kind: 'logistic', scaler: sc, history: history,
      coefficients: w.map(function (wj, j) { return wj / sc.sd[j]; }),
      weightsScaled: w,
      predictProba: function (rows) {
        var Zr = sc.apply(rows);
        return Zr.map(function (zr) {
          var acc = b;
          for (var j = 0; j < p; j++) acc += zr[j] * w[j];
          return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, acc))));
        });
      }
    };
  }

  // ---------------------------------------------------------------- metrics

  function mean(a) { return a.reduce(function (x, y) { return x + y; }, 0) / a.length; }

  function regressionMetrics(yTrue, yPred) {
    var n = yTrue.length, m = mean(yTrue);
    var ssRes = 0, ssTot = 0, absSum = 0;
    for (var i = 0; i < n; i++) {
      var e = yTrue[i] - yPred[i];
      ssRes += e * e;
      absSum += Math.abs(e);
      ssTot += Math.pow(yTrue[i] - m, 2);
    }
    return {
      n: n,
      rmse: Math.sqrt(ssRes / n),
      mae: absSum / n,
      r2: ssTot > 0 ? 1 - ssRes / ssTot : 0,
      pearson: pearson(yTrue, yPred)
    };
  }

  function pearson(a, b) {
    var ma = mean(a), mb = mean(b), num = 0, da = 0, db = 0;
    for (var i = 0; i < a.length; i++) {
      num += (a[i] - ma) * (b[i] - mb);
      da += Math.pow(a[i] - ma, 2);
      db += Math.pow(b[i] - mb, 2);
    }
    return da && db ? num / Math.sqrt(da * db) : 0;
  }

  /* Area under the ROC curve, computed from ranks so ties are handled. */
  function rocAuc(yTrue, scores) {
    var pairs = yTrue.map(function (y, i) { return { y: y, s: scores[i] }; });
    pairs.sort(function (a, b) { return a.s - b.s; });
    var nPos = 0, nNeg = 0;
    pairs.forEach(function (p) { if (p.y) nPos++; else nNeg++; });
    if (!nPos || !nNeg) return NaN;
    var rankSum = 0, i = 0;
    while (i < pairs.length) {
      var j = i;
      while (j + 1 < pairs.length && pairs[j + 1].s === pairs[i].s) j++;
      var avgRank = (i + j) / 2 + 1;
      for (var k = i; k <= j; k++) if (pairs[k].y) rankSum += avgRank;
      i = j + 1;
    }
    return (rankSum - nPos * (nPos + 1) / 2) / (nPos * nNeg);
  }

  function rocCurve(yTrue, scores, points) {
    points = points || 60;
    var out = [];
    var lo = Math.min.apply(null, scores), hi = Math.max.apply(null, scores);
    for (var t = 0; t <= points; t++) {
      var thr = hi - (hi - lo) * t / points;
      var tp = 0, fp = 0, fn = 0, tn = 0;
      for (var i = 0; i < yTrue.length; i++) {
        var pos = scores[i] >= thr;
        if (yTrue[i]) { if (pos) tp++; else fn++; }
        else { if (pos) fp++; else tn++; }
      }
      out.push({
        threshold: thr,
        tpr: tp + fn ? tp / (tp + fn) : 0,
        fpr: fp + tn ? fp / (fp + tn) : 0
      });
    }
    return out;
  }

  function confusion(yTrue, scores, threshold) {
    var tp = 0, fp = 0, fn = 0, tn = 0;
    for (var i = 0; i < yTrue.length; i++) {
      var pos = scores[i] >= threshold;
      if (yTrue[i]) { if (pos) tp++; else fn++; }
      else { if (pos) fp++; else tn++; }
    }
    var prec = tp + fp ? tp / (tp + fp) : 0;
    var rec = tp + fn ? tp / (tp + fn) : 0;
    return {
      tp: tp, fp: fp, fn: fn, tn: tn,
      accuracy: (tp + tn) / Math.max(1, yTrue.length),
      precision: prec, recall: rec,
      f1: prec + rec ? 2 * prec * rec / (prec + rec) : 0,
      balanced: ((tp + fn ? tp / (tp + fn) : 0) + (tn + fp ? tn / (tn + fp) : 0)) / 2
    };
  }

  /* k-fold cross-validation. Returns the out-of-fold prediction for every row,
     which is what the error analysis module needs. */
  function crossValidate(X, y, k, seed, fitFn) {
    var folds = foldIndices(X.length, k, seed);
    var oof = new Array(X.length).fill(null);
    var perFold = [];
    folds.forEach(function (testIdx, fi) {
      var trainIdx = [];
      folds.forEach(function (f, j) { if (j !== fi) trainIdx = trainIdx.concat(f); });
      var model = fitFn(trainIdx.map(function (i) { return X[i]; }),
                        trainIdx.map(function (i) { return y[i]; }));
      var preds = model.predict
        ? model.predict(testIdx.map(function (i) { return X[i]; }))
        : model.predictProba(testIdx.map(function (i) { return X[i]; }));
      testIdx.forEach(function (ti, n) { oof[ti] = preds[n]; });
      perFold.push({ fold: fi, n: testIdx.length });
    });
    return { oof: oof, folds: perFold };
  }

  function quantile(sorted, q) {
    if (!sorted.length) return NaN;
    var pos = (sorted.length - 1) * q, base = Math.floor(pos), rest = pos - base;
    return sorted[base + 1] !== undefined
      ? sorted[base] + rest * (sorted[base + 1] - sorted[base])
      : sorted[base];
  }

  var api = {
    rng: rng, shuffled: shuffled, splitIndices: splitIndices, foldIndices: foldIndices,
    standardizer: standardizer, solve: solve,
    fitRidge: fitRidge, fitGradientDescent: fitGradientDescent, fitLogistic: fitLogistic,
    regressionMetrics: regressionMetrics, pearson: pearson,
    rocAuc: rocAuc, rocCurve: rocCurve, confusion: confusion,
    crossValidate: crossValidate, mean: mean, quantile: quantile
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.ML = api;
})(typeof window !== 'undefined' ? window : globalThis);
