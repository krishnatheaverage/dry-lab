/* md.js - molecular dynamics. Newton's second law, applied to every atom, with
   the forces coming from mech.js.

   The whole method is three lines of arithmetic repeated a few thousand times:
   move each atom a little along its velocity, work out the new force on it, and
   change its velocity a little. That is velocity Verlet (Swope et al., J. Chem.
   Phys. 76, 637, 1982), and it is the algorithm almost every molecular dynamics
   program in the world still uses, because it conserves energy over long runs in
   a way that simpler schemes do not.

   Units are the ones chemists quote: energies in kcal/mol, distances in
   angstroms, masses in atomic mass units, time in femtoseconds. Those four do
   not form a consistent set on their own, so one conversion factor appears:

     a [A/fs^2] = 4.184e-4 * F [kcal/mol/A] / m [amu]

   which comes from 1 kcal/mol = 6.9477e-21 J per molecule and nothing else. */
(function (global) {
  'use strict';

  var ACC = 4.184e-4;            // kcal/mol/A over amu, into A/fs^2
  var KB = 0.0019872041;         // Boltzmann's constant in kcal/mol per kelvin

  function mulberry(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* Two uniform numbers in, one normal number out (Box and Muller, 1958). The
     speeds of atoms in a gas at a given temperature are normally distributed in
     each direction, so this is how a run gets its starting velocities. */
  function normal(rng) {
    var u = Math.max(rng(), 1e-12), v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  function masses(sys) {
    return sys.atoms.map(function (a) { return Mech.mass(a.el); });
  }

  /* Kinetic energy in kcal/mol, from velocities in angstroms per femtosecond. */
  function kinetic(m, vel) {
    var s = 0;
    for (var i = 0; i < vel.length; i++) {
      s += m[i] * (vel[i][0] * vel[i][0] + vel[i][1] * vel[i][1] + vel[i][2] * vel[i][2]);
    }
    return 0.5 * s / ACC;
  }

  /* Temperature from kinetic energy, by equipartition: every degree of freedom
     holds kT/2 on average. Three degrees go to the whole molecule drifting and
     three to it tumbling, and neither is heat, so both are taken out of the
     count. A diatomic has only two rotations, which is why the formula checks. */
  function degreesOfFreedom(n) {
    if (n <= 1) return 3;
    if (n === 2) return 3 * n - 5;
    return 3 * n - 6;
  }

  function temperature(m, vel) {
    var dof = degreesOfFreedom(vel.length);
    return 2 * kinetic(m, vel) / (dof * KB);
  }

  /* Take out the overall drift, so the molecule stays put and the reported
     temperature is not inflated by the whole thing sailing across the screen. */
  function removeDrift(m, vel) {
    var px = 0, py = 0, pz = 0, M = 0;
    for (var i = 0; i < vel.length; i++) {
      px += m[i] * vel[i][0]; py += m[i] * vel[i][1]; pz += m[i] * vel[i][2]; M += m[i];
    }
    for (i = 0; i < vel.length; i++) {
      vel[i][0] -= px / M; vel[i][1] -= py / M; vel[i][2] -= pz / M;
    }
  }

  function scaleTo(m, vel, target) {
    removeDrift(m, vel);
    var now = temperature(m, vel);
    if (now < 1e-9) return;
    var f = Math.sqrt(target / now);
    for (var i = 0; i < vel.length; i++) {
      vel[i][0] *= f; vel[i][1] *= f; vel[i][2] *= f;
    }
  }

  /* A starting state: the minimised structure, and velocities drawn from the
     Maxwell-Boltzmann distribution at the requested temperature. */
  function start(sys, opts) {
    opts = opts || {};
    var T = opts.temperature === undefined ? 300 : opts.temperature;
    var rng = opts.rng || mulberry(opts.seed || 20261204);
    var m = masses(sys);
    var vel = sys.atoms.map(function (a, i) {
      var s = Math.sqrt(KB * T * ACC / m[i]);
      return [normal(rng) * s, normal(rng) * s, normal(rng) * s];
    });
    if (T > 0) scaleTo(m, vel, T); else vel = vel.map(function () { return [0, 0, 0]; });
    var pos = (opts.pos || sys.pos).map(function (p) { return p.slice(); });
    var g = pos.map(function () { return [0, 0, 0]; });
    var pot = Mech.energy(sys, pos, g);
    return { pos: pos, vel: vel, grad: g, m: m, pot: pot, t: 0, target: T, rng: rng,
             thermostat: opts.thermostat === undefined ? 'langevin' : opts.thermostat,
             gamma: opts.gamma === undefined ? 0.01 : opts.gamma };
  }

  /* Two ways of holding a molecule at a temperature, and they are not
     interchangeable.

     Rescaling (Berendsen) multiplies every velocity by one number, nudging the
     total kinetic energy towards the target. It is cheap and it looks right on a
     temperature plot. However, it heats whichever motions already hold most of
     the kinetic energy, which in a molecule with hydrogens means the bond
     stretches, and a slow coordinate like a torsion can stay cold for tens of
     picoseconds. Butane run this way sat in the anti conformer for 30
     picoseconds at 700 K without once reaching gauche.

     The stochastic (Langevin) thermostat instead gives every atom a drag and a
     random kick whose sizes are tied together by the fluctuation-dissipation
     relation. That pair samples the Boltzmann distribution for every coordinate,
     fast ones and slow ones alike. The update below is the exact solution of the
     Ornstein-Uhlenbeck equation over one step, so it stays correct even when the
     coupling is strong. */
  function thermostat(st, dt) {
    if (st.thermostat === false || st.target <= 0) return;
    var i;
    if (st.thermostat === 'langevin') {
      var c1 = Math.exp(-st.gamma * dt);
      var pre = Math.sqrt(1 - c1 * c1);
      for (i = 0; i < st.vel.length; i++) {
        var c2 = pre * Math.sqrt(KB * st.target * ACC / st.m[i]);
        for (var c = 0; c < 3; c++) st.vel[i][c] = c1 * st.vel[i][c] + c2 * normal(st.rng);
      }
      return;
    }
    var now = temperature(st.m, st.vel);
    if (now <= 1e-9) return;
    var tau = st.tau || 100;
    var lam = Math.sqrt(1 + (dt / tau) * (st.target / now - 1));
    for (i = 0; i < st.vel.length; i++) {
      st.vel[i][0] *= lam; st.vel[i][1] *= lam; st.vel[i][2] *= lam;
    }
  }

  /* One velocity Verlet step. The half-step velocity update either side of the
     position update is what makes the scheme time-reversible, and a
     time-reversible integrator cannot drift in energy the way a naive one does. */
  function step(sys, st, dt) {
    var n = st.pos.length, i, c;
    for (i = 0; i < n; i++) {
      var k = ACC / st.m[i];
      for (c = 0; c < 3; c++) {
        st.vel[i][c] -= 0.5 * dt * k * st.grad[i][c];        // force is minus the gradient
        st.pos[i][c] += dt * st.vel[i][c];
      }
    }
    st.pot = Mech.energy(sys, st.pos, st.grad);
    for (i = 0; i < n; i++) {
      var k2 = ACC / st.m[i];
      for (c = 0; c < 3; c++) st.vel[i][c] -= 0.5 * dt * k2 * st.grad[i][c];
    }
    st.t += dt;
    return st;
  }

  /* Run for a while, recording what happened. A thermostat nudges the velocities
     towards the target temperature by a fraction of the gap each step (Berendsen
     et al., J. Chem. Phys. 81, 3684, 1984). Switching it off is how a student
     sees whether the integrator is conserving energy, because with it on the
     thermostat is quietly adding and removing energy the whole time. */
  function run(sys, st, steps, opts) {
    opts = opts || {};
    var dt = opts.dt || 0.5;                  // femtoseconds
    var every = opts.every || 1;
    var tau = opts.tau || 100;                // thermostat time constant, fs
    var trace = { t: [], pot: [], kin: [], tot: [], temp: [] };
    st.tau = tau;
    for (var s = 0; s < steps; s++) {
      step(sys, st, dt);
      thermostat(st, dt);
      if (s % every === 0 || s === steps - 1) {
        var kin = kinetic(st.m, st.vel);
        trace.t.push(st.t);
        trace.pot.push(st.pot.total);
        trace.kin.push(kin);
        trace.tot.push(st.pot.total + kin);
        trace.temp.push(temperature(st.m, st.vel));
      }
    }
    return trace;
  }

  /* How much does a measurement wander once the run has settled? This is what a
     dynamics run is actually for: not one structure, but the spread of the
     structures a molecule visits at a given temperature. */
  function track(sys, st, steps, measure, opts) {
    opts = opts || {};
    var dt = opts.dt || 0.5, warm = opts.warmup || 0;
    var out = [];
    st.tau = opts.tau || 100;
    for (var s = 0; s < warm; s++) { step(sys, st, dt); thermostat(st, dt); }
    st.tau = opts.tau || 100;
    for (s = 0; s < steps; s++) {
      step(sys, st, dt);
      thermostat(st, dt);
      out.push(measure(st.pos, st));
    }
    return out;
  }

  function mean(xs) { return xs.reduce(function (a, b) { return a + b; }, 0) / xs.length; }
  function sd(xs) {
    var mu = mean(xs);
    return Math.sqrt(xs.reduce(function (a, b) { return a + (b - mu) * (b - mu); }, 0) / Math.max(1, xs.length - 1));
  }

  var api = {
    start: start, step: step, run: run, track: track, thermostat: thermostat,
    kinetic: kinetic, temperature: temperature, scaleTo: scaleTo, removeDrift: removeDrift,
    degreesOfFreedom: degreesOfFreedom, masses: masses,
    mean: mean, sd: sd, mulberry: mulberry, normal: normal,
    ACC: ACC, KB: KB
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.MD = api;
})(typeof window !== 'undefined' ? window : globalThis);
