/* members.js - counts how many people use the lab, and nothing else.

   What leaves the browser: a random user id that Supabase generates, and a single
   number between 0 and 8 for how many modules have been opened. No name, no email,
   no written work, no notes, and no dates are ever sent from here.

   Student work stays in the browser via localStorage, exactly as before. This file
   does not read it or upload it.

   Every failure here is silent by design. If Supabase is unconfigured, asleep,
   blocked by a school network or refusing connections, the lab works normally. */
(function (global) {
  'use strict';

  var SDK = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js';

  var Members = { active: false, client: null, userId: null, pending: null };

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src; s.async = true;
      s.onload = resolve;
      s.onerror = function () { reject(new Error('library blocked')); };
      document.head.appendChild(s);
    });
  }

  Members.init = function () {
    var cfg = global.DRYLAB_SUPABASE;
    if (!cfg || !cfg.url || !cfg.anonKey) return;   // not configured: do nothing at all

    loadScript(SDK).then(function () {
      if (!global.supabase || !global.supabase.createClient) throw new Error('no sdk');
      Members.client = global.supabase.createClient(cfg.url, cfg.anonKey, {
        auth: { persistSession: true, autoRefreshToken: true, storageKey: 'drylab-member' }
      });
      return Members.client.auth.getSession();
    }).then(function (res) {
      if (res && res.data && res.data.session) return res.data.session;
      return Members.client.auth.signInAnonymously().then(function (r) {
        if (r.error) throw r.error;
        return r.data.session;
      });
    }).then(function (session) {
      if (!session || !session.user) throw new Error('no session');
      Members.userId = session.user.id;
      Members.active = true;
      return write(Members.pending === null ? 0 : Members.pending);
    }).catch(function () {
      Members.active = false;   // stay quiet: tracking is never worth a broken page
    });
  };

  function write(n) {
    if (!Members.active || !Members.userId) return Promise.resolve();
    return Members.client
      .from('members')
      .upsert({ user_id: Members.userId, modules_done: n }, { onConflict: 'user_id' })
      .then(function () { }, function () { });
  }

  /* Called when the number of modules opened goes up. Sends one small number. */
  Members.setProgress = function (n) {
    n = Math.max(0, Math.min(8, n | 0));
    if (Members.pending === n) return;
    Members.pending = n;
    write(n);
  };

  global.Members = Members;
})(window);
