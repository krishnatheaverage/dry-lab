/* members.js - counts how many people use the lab, and runs the optional account.

   Without an account, what leaves the browser is a random user id that Supabase
   generates and a single number for how many lessons have been opened. No name,
   no email, no written work, no notes, and no dates are sent from here.

   An account is optional and exists only if a student makes one. It adds an email
   and a password, which Supabase Auth holds and our table never sees, and two lists
   of lesson ids: the lessons opened and the lessons marked done. Those lists are
   what let progress follow a student to another computer. Notes and write-ups stay
   in the browser either way, and this file does not read them.

   Making an account does not make a second member. The anonymous member this
   browser already has is turned into the account, so the id and the row stay the
   same. Logging in on a second computer deletes that computer's anonymous row, so
   one student with an account is one row however many machines they use.

   Plain fetches do the whole job, so there is no library to download. Writing them
   out keeps the promise the rest of the lab makes, which is that nothing loads from
   a content delivery network.

   Counting failures are silent by design: if Supabase is unconfigured, asleep,
   blocked by a school network or refusing connections, the lab works normally.
   Account failures are not silent, because a student pressed a button and needs to
   know it did not work. */
(function (global) {
  'use strict';

  var STORE = 'drylab-member';
  var LIST_MAX = 40;   // the same bound supabase-setup.sql puts on the two list columns

  var Members = {
    active: false, userId: null, token: null, refresh: null, pending: null,
    renewed: false,
    email: null,       // set only while an account is logged in
    expired: null,     // the email of an account whose login ran out, to offer it back
    lists: null,       // { visited: [...], done: [...] }, uploaded only for an account
    sentLists: null,
    ready: null,       // init's promise, so a sign-up cannot race the anonymous sign-in
    onRemote: null,    // app.js: merge progress pulled down from the account
    onChange: null     // app.js: repaint the account button
  };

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
        userId: session.userId, token: session.token, refresh: session.refresh,
        email: Members.email || null,
        renewed: Members.renewed ? 1 : 0
      }));
    } catch (e) { }
  }

  function forget() {
    try { localStorage.removeItem(STORE); } catch (e) { }
  }

  function adopt(s) {
    Members.userId = s.userId;
    Members.token = s.token;
    Members.refresh = s.refresh;
    if (s.email !== undefined) Members.email = s.email || null;
  }

  function changed() {
    if (typeof Members.onChange === 'function') {
      try { Members.onChange(); } catch (e) { }
    }
  }

  function send(c, method, path, body, token, extra) {
    var headers = { apikey: c.key };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = 'Bearer ' + token;
    if (extra) Object.keys(extra).forEach(function (h) { headers[h] = extra[h]; });
    var opts = { method: method, headers: headers };
    if (body !== undefined) opts.body = JSON.stringify(body);
    return fetch(c.url + path, opts);
  }

  function post(url, key, path, body, token, extra) {
    return send({ url: url, key: key }, 'POST', path, body, token, extra);
  }

  /* Supabase gives an anonymous user an empty email, so a non-empty one is how an
     account is told apart from an anonymous member. */
  function sessionFrom(d) {
    if (!d || !d.user || !d.user.id || !d.access_token) throw new Error('no session');
    return { userId: d.user.id, token: d.access_token, refresh: d.refresh_token,
             email: d.user.email || null };
  }

  /* A sign-up with no email and no password is an anonymous one, which is why
     Authentication has to have anonymous sign-ins turned on. */
  function signUpAnonymously(c) {
    return post(c.url, c.key, '/auth/v1/signup', {}).then(function (r) {
      if (!r.ok) throw new Error('sign-in refused');
      return r.json();
    }).then(sessionFrom);
  }

  function refreshSession(c, refreshToken) {
    return post(c.url, c.key, '/auth/v1/token?grant_type=refresh_token',
      { refresh_token: refreshToken }).then(function (r) {
      if (!r.ok) throw new Error('refresh refused');
      return r.json();
    }).then(sessionFrom);
  }

  /* The lists go up only for an account. An anonymous member sends the one number
     it always has. */
  function rowFor(session, n) {
    var row = { user_id: session.userId, modules_done: n };
    if (Members.email && Members.lists) {
      row.visited = Members.lists.visited;
      row.done = Members.lists.done;
    }
    return row;
  }

  /* merge-duplicates turns the insert into an update when the row already exists,
     which is what makes this one row per member instead of one row per visit.
     return=minimal keeps the row from being read back, so no select is needed. */
  function upsert(c, session, n) {
    return post(c.url, c.key, '/rest/v1/members', rowFor(session, n), session.token,
      { Prefer: 'resolution=merge-duplicates,return=minimal' }
    ).then(function (r) {
      return { ok: r.ok, status: r.status };
    });
  }

  /* One refresh at a time, and the token is read back out of localStorage first,
     because another tab may have rotated it since this tab loaded. */
  var refreshing = null;

  function renewToken(c) {
    if (refreshing) return refreshing;
    var stored = load();
    var rt = (stored && stored.userId === Members.userId && stored.refresh) || Members.refresh;
    if (!rt) return Promise.reject(new Error('no refresh token'));
    refreshing = refreshSession(c, rt).then(function (s) {
      refreshing = null;
      adopt(s);
      save(s);
      return s;
    }, function (e) {
      refreshing = null;
      throw e;
    });
    return refreshing;
  }

  /* An account whose refresh token is refused has to log in again with its
     password. It must never fall through to a new anonymous sign-in, which would
     quietly log the student out and start a second row for them. */
  function endAccount() {
    Members.expired = Members.email;
    forget();
    Members.active = false;
    Members.userId = Members.token = Members.refresh = Members.email = null;
    Members.pending = null;
    Members.sentLists = null;
    changed();
  }

  /* An access token lasts an hour, so an expired one is the ordinary case here.
     Supabase lets a refresh token be spent only once, though, and two tabs or a
     reload while a refresh is in flight can both try to spend the same one. An
     earlier version gave up on the loser for good: the failure was swallowed
     here and init kept trusting the stored session, so that browser never
     reported again. The ladder is now the token in hand, then whatever another
     tab has stored since, then a refreshed one, and a new anonymous sign-in
     only as a last resort. */
  function write(n) {
    var c = cfg();
    if (!c || !Members.active || !Members.userId) return Promise.resolve();
    var inHand = { userId: Members.userId, token: Members.token, refresh: Members.refresh };

    return upsert(c, inHand, n).then(function (res) {
      if (res.ok) return;
      if (res.status !== 401) throw new Error('write refused with ' + res.status);
      var stored = load();
      if (stored && stored.token && stored.token !== inHand.token &&
          stored.userId === inHand.userId) {
        adopt(stored);
        return upsert(c, stored, n).then(function (r) {
          if (r.ok) return;
          return renewAndSend(c, n);
        });
      }
      return renewAndSend(c, n);
    }).catch(function () { });   // stay quiet: tracking is never worth a broken page
  }

  function renewAndSend(c, n) {
    return renewToken(c).then(function (s) {
      return upsert(c, s, n).then(function (r) {
        if (!r.ok) throw new Error('write refused after a refresh');
      });
    }, function () {
      if (Members.email) { endAccount(); throw new Error('account login expired'); }
      /* The refresh was refused, so the stored session is spent for good: an
         anonymous user has no password to sign in with a second time. A new
         anonymous user is the only way back, and it is also a new row in a table
         whose whole purpose is counting people, so one browser does this at most
         once and the flag goes to localStorage with the session. */
      if (Members.renewed) throw new Error('already signed in again once');
      Members.renewed = true;
      return signUpAnonymously(c).then(function (s) {
        adopt(s);
        save(s);
        return upsert(c, s, n);
      });
    });
  }

  /* The same ladder for the account's own requests, minus the last rung. A refusal
     here rejects with `auth` set, so the caller can tell a dead login from a
     network that is down. */
  function authed(c, method, path, body, extra) {
    var inHand = Members.token;
    return send(c, method, path, body, inHand, extra).then(function (r) {
      if (r.status !== 401) return r;
      var stored = load();
      var again = (stored && stored.token && stored.token !== inHand &&
                   stored.userId === Members.userId)
        ? (adopt(stored), send(c, method, path, body, stored.token, extra))
        : Promise.resolve(r);
      return again.then(function (r2) {
        if (r2.status !== 401) return r2;
        return renewToken(c).then(function (s) {
          return send(c, method, path, body, s.token, extra);
        }, function () {
          var e = new Error('login expired');
          e.auth = true;
          throw e;
        });
      });
    });
  }

  function clean(list) {
    var seen = {}, out = [];
    (Array.isArray(list) ? list : []).forEach(function (id) {
      id = String(id);
      if (!id || id.length > 40 || seen[id]) return;
      seen[id] = 1;
      out.push(id);
    });
    return out.sort().slice(0, LIST_MAX);
  }

  function listKey(l) {
    return l ? l.visited.join(',') + '|' + l.done.join(',') : '';
  }

  /* Fetch the account's saved lessons and hand them to the page, which merges
     them with what this browser already has and reports the union back up. */
  function pull(c) {
    return authed(c, 'GET', '/rest/v1/members?select=visited,done&user_id=eq.' +
      encodeURIComponent(Members.userId)).then(function (r) {
      if (!r.ok) throw new Error('read refused with ' + r.status);
      return r.json();
    }).then(function (rows) {
      var row = (rows && rows[0]) || {};
      var remote = { visited: clean(row.visited), done: clean(row.done) };
      Members.pending = null;           // whatever comes next must reach the table
      if (typeof Members.onRemote === 'function') Members.onRemote(remote);
      else return write(0);
    });
  }

  /* An anonymous row belongs to this browser, not to a person, so once the browser
     is logged in to an account that row would count the same student twice. Only
     its own session can delete it, which is what the delete policy allows. */
  function dropRow(c, old) {
    var path = '/rest/v1/members?user_id=eq.' + encodeURIComponent(old.userId);
    return send(c, 'DELETE', path, undefined, old.token).then(function (r) {
      if (r.status !== 401 || !old.refresh) return;
      return refreshSession(c, old.refresh).then(function (s) {
        return send(c, 'DELETE', path, undefined, s.token);
      });
    }).catch(function () { });
  }

  // ----------------------------------------------------------- account errors

  var SAYS = {
    off: 'Accounts are not available on this copy of the lab.',
    network: 'Could not reach the account server. Check your connection and try again.',
    unconfirmed: 'This account is waiting on a confirmation email, which the lab does ' +
      'not send yet. Ask whoever runs the lab to switch email confirmation off.',
    email_exists: 'That email already has an account. Log in instead.',
    user_already_exists: 'That email already has an account. Log in instead.',
    invalid_credentials: 'That email and password do not match an account.',
    email_address_invalid: 'That email address was not accepted. Check it for typos.',
    validation_failed: 'Check the email address and try again.',
    over_request_rate_limit: 'Too many tries in a row. Wait a minute and try again.',
    over_email_send_rate_limit: 'Too many tries in a row. Wait a minute and try again.',
    signup_disabled: 'New accounts are switched off at the moment.',
    email_provider_disabled: 'New accounts are switched off at the moment.',
    email_not_confirmed: 'This account was never confirmed. Ask whoever runs the lab.'
  };

  function failure(r, fallback) {
    return r.json().catch(function () { return null; }).then(function (d) {
      var code = d && (d.error_code || d.error);
      var msg = d && (d.msg || d.message || d.error_description);
      var e = new Error(SAYS[code] || msg || fallback);
      e.code = code || null;
      throw e;
    });
  }

  function offline(e) {
    if (e && e.code !== undefined) throw e;   // already a message for the student
    var n = new Error(SAYS.network);
    n.code = 'network';
    throw n;
  }

  function settled() {
    return Members.ready ? Members.ready.then(function () { }, function () { })
                         : Promise.resolve();
  }

  /* A new account that starts from nothing, used when there is no anonymous
     session to turn into one. */
  function fresh(c, email, password) {
    return send(c, 'POST', '/auth/v1/signup', { email: email, password: password })
      .then(function (r) {
        if (!r.ok) return failure(r, 'Could not make the account.');
        return r.json();
      }, offline).then(function (d) {
        if (!d || !d.access_token) throw new Error(SAYS.unconfirmed);
        var s = sessionFrom(d);
        adopt(s);
        Members.active = true;
        Members.renewed = false;
        save(s);
      });
  }

  // ------------------------------------------------------------------ public

  Members.available = function () { return !!cfg(); };

  Members.init = function () {
    var c = cfg();
    if (!c) return;                       // not configured: do nothing at all

    if (global.addEventListener) global.addEventListener('storage', fromOtherTab);

    var stored = load();
    Members.renewed = !!(stored && stored.renewed);
    var start = (stored && stored.userId && stored.token)
      ? Promise.resolve(stored)
      : signUpAnonymously(c).then(function (s) { save(s); return s; });

    Members.ready = start.then(function (s) {
      adopt(s);
      Members.active = true;
      changed();
      if (!Members.email) return write(Members.pending === null ? 0 : Members.pending);
      return pull(c).catch(function (e) {
        if (e && e.auth) endAccount();    // otherwise the network is down: try next visit
      });
    }).catch(function () {
      Members.active = false;             // stay quiet: tracking is never worth a broken page
    });
    return Members.ready;
  };

  /* Logging in or out in one tab changes who this browser is in every tab. Without
     this, a second tab would keep writing to the anonymous row that the login just
     deleted, and bring it back. */
  function fromOtherTab(ev) {
    if (ev.key !== STORE) return;
    var s = load();
    if (!s || !s.userId) {
      Members.active = false;
      Members.userId = Members.token = Members.refresh = Members.email = null;
    } else {
      adopt(s);
      Members.active = true;
    }
    Members.pending = null;
    Members.sentLists = null;
    changed();
    var c = cfg();
    if (c && Members.email) pull(c).catch(function () { });
  }

  /* Called whenever the lessons opened or marked done change. The bound on the
     number keeps a nonsense value out of the table, so it is a round number well
     above the course length. An earlier version clamped at 8, which was the lesson
     count at the time, and that quietly recorded everyone past lesson 8 as having
     opened exactly 8. The lists matter only to an account, so an anonymous member
     writes only when the number changes, as before. */
  Members.setProgress = function (n, lists) {
    n = Math.max(0, Math.min(99, n | 0));
    if (lists) Members.lists = { visited: clean(lists.visited), done: clean(lists.done) };
    var lk = Members.email ? listKey(Members.lists) : '';
    if (Members.pending === n && Members.sentLists === lk) return Promise.resolve();
    Members.pending = n;
    Members.sentLists = lk;
    return write(n);
  };

  /* Turns this browser's anonymous member into an account, keeping its id and its
     row. Email confirmation has to be off in Supabase, because the built-in mailer
     only delivers to the project's own team; with it on, the email is left pending
     and the account cannot log in anywhere else. */
  Members.signUp = function (email, password) {
    var c = cfg();
    if (!c) return Promise.reject(new Error(SAYS.off));
    email = String(email || '').trim().toLowerCase();

    return settled().then(function () {
      if (Members.email) throw new Error('You are already logged in as ' + Members.email + '.');
      if (!(Members.active && Members.userId)) return fresh(c, email, password);

      /* Two requests, in the order Supabase documents for turning an anonymous
         user into a permanent one: the email first, which stops the user being
         anonymous, and then the password, which an anonymous user may not set.
         If the second one fails, pressing the button again is safe, because
         sending the same email a second time changes nothing. */
      return authed(c, 'PUT', '/auth/v1/user', { email: email })
        .then(function (r) {
          if (!r.ok) return failure(r, 'Could not make the account.');
          return r.json().then(function (u) {
            if (!u || String(u.email || '').toLowerCase() !== email) {
              throw new Error(SAYS.unconfirmed);
            }
            return authed(c, 'PUT', '/auth/v1/user', { password: password });
          }).then(function (r2) {
            if (!r2.ok) return failure(r2, 'Could not set the password.');
            Members.email = email;
            save({ userId: Members.userId, token: Members.token, refresh: Members.refresh });
          });
        }, function (e) {
          if (e && e.auth) return fresh(c, email, password);   // the anonymous login is dead
          return offline(e);
        });
    }).then(function () {
      Members.expired = null;
      Members.sentLists = null;
      changed();
      write(Members.pending === null ? 0 : Members.pending);
    });
  };

  Members.signIn = function (email, password) {
    var c = cfg();
    if (!c) return Promise.reject(new Error(SAYS.off));
    email = String(email || '').trim().toLowerCase();

    return settled().then(function () {
      var old = (Members.active && Members.userId && !Members.email)
        ? { userId: Members.userId, token: Members.token, refresh: Members.refresh } : null;

      return send(c, 'POST', '/auth/v1/token?grant_type=password',
        { email: email, password: password }).then(function (r) {
        if (!r.ok) return failure(r, 'Could not log in.');
        return r.json();
      }, offline).then(function (d) {
        var s = sessionFrom(d);
        var drop = (old && old.userId !== s.userId) ? dropRow(c, old) : Promise.resolve();
        return drop.then(function () {
          adopt(s);
          Members.active = true;
          Members.renewed = false;
          Members.expired = null;
          save(s);
          changed();
          return pull(c).catch(function () { });   // the login worked; progress syncs next visit
        });
      });
    });
  };

  /* Revokes this browser's login and forgets it. The page clears its own lesson
     ticks, so the next person at a shared computer starts clean. */
  Members.signOut = function () {
    var c = cfg();
    if (c && Members.token && Members.email) {
      send(c, 'POST', '/auth/v1/logout?scope=local', undefined, Members.token)
        .catch(function () { });
    }
    forget();
    Members.active = false;
    Members.userId = Members.token = Members.refresh = Members.email = null;
    Members.pending = null;
    Members.sentLists = null;
    Members.renewed = false;
    Members.expired = null;
    changed();
  };

  global.Members = Members;
})(window);
