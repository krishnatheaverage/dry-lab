/* members.js - counts how many people use the lab, and nothing else.

   What leaves the browser: a random user id that Supabase generates, and a single
   number for how many modules have been opened. No name, no email, no written
   work, no notes, and no dates are ever sent from here.

   Student work stays in the browser in localStorage, exactly as before. This file
   does not read it or upload it.

   Two requests do the whole job, so there is no library to download: one anonymous
   sign-up to get an id and a token, and one upsert of that single number. Writing
   them out keeps the promise the rest of the lab makes, which is that nothing loads
   from a content delivery network.

   Every failure here is silent by design. If Supabase is unconfigured, asleep,
   blocked by a school network or refusing connections, the lab works normally. */
(function (global) {
  'use strict';

  var STORE = 'drylab-member';

  var Members = { active: false, userId: null, token: null, refresh: null, pending: null };

  function cfg() {
    var c = global.DRYLAB_SUPABASE;
    if (!c || !c.url || !c.anonKey) return null;
    return { url: String(c.url).replace(/\/+$/, ''), key: c.anonKey };
  }

  function load() {
    try { return JSON.parse(localStorage.getItem(STORE)) || null; } catch (e) { return null; }
  }

  function save(session) {
    try {
      localStorage.setItem(STORE, JSON.stringify({
        userId: session.userId, token: session.token, refresh: session.refresh
      }));
    } catch (e) { }
  }

  function post(url, key, path, body, token, extra) {
    var headers = { apikey: key, 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (extra) Object.keys(extra).forEach(function (h) { headers[h] = extra[h]; });
    return fetch(url + path, {
      method: 'POST', headers: headers, body: JSON.stringify(body)
    });
  }

  /* A sign-up with no email and no password is an anonymous one, which is why
     Authentication has to have anonymous sign-ins turned on. */
  function signUpAnonymously(c) {
    return post(c.url, c.key, '/auth/v1/signup', {}).then(function (r) {
      if (!r.ok) throw new Error('sign-in refused');
      return r.json();
    }).then(function (d) {
      if (!d || !d.user || !d.user.id || !d.access_token) throw new Error('no session');
      return { userId: d.user.id, token: d.access_token, refresh: d.refresh_token };
    });
  }

  function refreshSession(c, refreshToken) {
    return post(c.url, c.key, '/auth/v1/token?grant_type=refresh_token',
      { refresh_token: refreshToken }).then(function (r) {
      if (!r.ok) throw new Error('refresh refused');
      return r.json();
    }).then(function (d) {
      if (!d || !d.user || !d.access_token) throw new Error('no session');
      return { userId: d.user.id, token: d.access_token, refresh: d.refresh_token };
    });
  }

  /* merge-duplicates turns the insert into an update when the row already exists,
     which is what makes this one row per member instead of one row per visit.
     return=minimal keeps the row from being read back, so no select is needed. */
  function upsert(c, session, n) {
    return post(c.url, c.key, '/rest/v1/members',
      { user_id: session.userId, modules_done: n }, session.token,
      { Prefer: 'resolution=merge-duplicates,return=minimal' }
    ).then(function (r) {
      return { ok: r.ok, status: r.status };
    });
  }

  function write(n) {
    var c = cfg();
    if (!c || !Members.active || !Members.userId) return Promise.resolve();
    var session = { userId: Members.userId, token: Members.token, refresh: Members.refresh };
    return upsert(c, session, n).then(function (res) {
      if (res.ok) return;
      // an expired token is the ordinary case here, so take one new one and retry
      if (res.status !== 401 || !Members.refresh) throw new Error('write refused');
      return refreshSession(c, Members.refresh).then(function (s) {
        Members.token = s.token;
        Members.refresh = s.refresh;
        save(s);
        return upsert(c, s, n);
      });
    }).catch(function () { });
  }

  Members.init = function () {
    var c = cfg();
    if (!c) return;                       // not configured: do nothing at all

    var stored = load();
    var start = (stored && stored.userId && stored.token)
      ? Promise.resolve(stored)
      : signUpAnonymously(c).then(function (s) { save(s); return s; });

    start.then(function (s) {
      Members.userId = s.userId;
      Members.token = s.token;
      Members.refresh = s.refresh;
      Members.active = true;
      return write(Members.pending === null ? 0 : Members.pending);
    }).catch(function () {
      Members.active = false;             // stay quiet: tracking is never worth a broken page
    });
  };

  /* Called when the number of modules opened goes up. Sends one small number.
     The bound is here to keep a nonsense value out of the table, so it is a
     round number well above the course length. An earlier version clamped at 8,
     which was the lesson count at the time, and that quietly recorded everyone
     past lesson 8 as having opened exactly 8. */
  Members.setProgress = function (n) {
    n = Math.max(0, Math.min(99, n | 0));
    if (Members.pending === n) return;
    Members.pending = n;
    write(n);
  };

  global.Members = Members;
})(window);
