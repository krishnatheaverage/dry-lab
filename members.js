/* members.js - counts how many people use the lab.

   What leaves the browser is a random id that this file makes the first time the
   lab is opened, and a single number for how many lessons have been opened. No
   name, no email, no written work, no notes and no dates are sent from here, and
   there is no sign-in of any kind. Supabase Auth is not used, so nothing is ever
   written to its user table either.

   The id lives in this browser's storage. A student on two computers is two ids,
   and clearing browser storage starts a new one, so the count measures how much
   the lab is used, not how many people use it.

   The write goes to one database function, report_progress, defined in
   supabase-setup.sql. The page cannot read the members table at all, so nobody
   can list the ids from the browser, and changing someone else's row would mean
   guessing their random id.

   A plain fetch does the whole job, so there is no library to download. Writing it
   out keeps the promise the rest of the lab makes, which is that nothing loads from
   a content delivery network.

   Failures are silent by design: if Supabase is unconfigured, asleep, blocked by a
   school network or refusing connections, the lab works normally. */
(function (global) {
  'use strict';

  var STORE = 'drylab-member';
  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  var Members = { active: false, id: null, pending: null };

  function cfg() {
    var c = global.DRYLAB_SUPABASE;
    if (!c || !c.url || !c.anonKey) return null;
    return { url: String(c.url).replace(/\/+$/, ''), key: c.anonKey };
  }

  function load() {
    try { return JSON.parse(localStorage.getItem(STORE)) || null; } catch (e) { return null; }
  }

  function save(id) {
    try { localStorage.setItem(STORE, JSON.stringify({ id: id })); } catch (e) { }
  }

  /* A random version-4 id. Every browser that can open the lab over https has
     crypto.randomUUID; the fallback covers older ones that still have the random
     number source. With neither, the browser is simply not counted. */
  function newId() {
    var cr = global.crypto;
    if (cr && typeof cr.randomUUID === 'function') return cr.randomUUID();
    if (!cr || typeof cr.getRandomValues !== 'function') return null;
    var b = cr.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' +
      h.slice(16, 20) + '-' + h.slice(20);
  }

  /* An earlier version signed in to Supabase Auth and stored that user's id here,
     next to its tokens. The id is kept, so a returning browser keeps its row and the
     count does not grow; the tokens are dropped. */
  function storedId() {
    var s = load();
    var id = s && (s.id || s.userId);
    return (id && UUID.test(id)) ? id : null;
  }

  function write(n) {
    var c = cfg();
    if (!c || !Members.active || !Members.id) return Promise.resolve();
    return fetch(c.url + '/rest/v1/rpc/report_progress', {
      method: 'POST',
      headers: { apikey: c.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ member: Members.id, modules: n })
    }).then(function () { }, function () { });   // stay quiet: tracking is never worth a broken page
  }

  Members.init = function () {
    var c = cfg();
    if (!c) return Promise.resolve();     // not configured: do nothing at all

    var id = storedId();
    if (!id) {
      id = newId();
      if (!id) return Promise.resolve();
    }
    save(id);
    /* A browser that refuses storage would make a fresh id, and so a fresh row, on
       every page load. Reading the id back first means such a browser is left out
       of the count instead of counted over and over. */
    if (storedId() !== id) return Promise.resolve();

    Members.id = id;
    Members.active = true;
    return write(Members.pending === null ? 0 : Members.pending);
  };

  /* Called with the number of lessons opened. The bound keeps a nonsense value out
     of the table, so it is a round number well above the course length. An earlier
     version clamped at 8, the lesson count at the time, and that quietly recorded
     everyone past lesson 8 as having opened exactly 8. A write goes out only when
     the number changes. */
  Members.setProgress = function (n) {
    n = Math.max(0, Math.min(99, n | 0));
    if (Members.pending === n) return Promise.resolve();
    Members.pending = n;
    return write(n);
  };

  global.Members = Members;
})(window);
