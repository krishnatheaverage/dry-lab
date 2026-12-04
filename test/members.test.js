/* Drives members.js against a stubbed fetch, so the recovery ladder is tested
   without writing a single row to the live Supabase project. */
'use strict';

global.window = global;
global.localStorage = {
  _d: {},
  getItem: function (k) { return Object.prototype.hasOwnProperty.call(this._d, k) ? this._d[k] : null; },
  setItem: function (k, v) { this._d[k] = String(v); },
  removeItem: function (k) { delete this._d[k]; }
};
global.DRYLAB_SUPABASE = { url: 'https://example.supabase.co', anonKey: 'sb_publishable_test' };

var CHEMLAB = require('path').join(__dirname, '..');
require(CHEMLAB + '/members.js');
var M = global.Members;

var calls;
function stub(plan) {
  calls = [];
  plan.forEach(function (p) { if (p.left === undefined) p.left = p.many ? Infinity : 1; });
  global.fetch = function (url, opts) {
    var auth = (opts && opts.headers && opts.headers.Authorization) || '';
    var token = auth.replace('Bearer ', '');
    var path = String(url).replace(/^https?:\/\/[^/]+/, '');
    calls.push({ path: path, token: token, body: opts && opts.body });
    for (var i = 0; i < plan.length; i++) {
      var p = plan[i];
      if (p.left <= 0) continue;
      if (path.indexOf(p.match) < 0) continue;
      if (p.token !== undefined && p.token !== token) continue;
      p.left--;
      return Promise.resolve({
        ok: p.status >= 200 && p.status < 300,
        status: p.status,
        json: function () { return Promise.resolve(p.body || {}); }
      });
    }
    return Promise.resolve({ ok: false, status: 599, json: function () { return Promise.resolve({}); } });
  };
}

function reset(mem, store) {
  M.active = true;
  M.userId = mem.userId;
  M.token = mem.token;
  M.refresh = mem.refresh;
  M.pending = null;
  M.renewed = !!mem.renewed;
  M.email = mem.email || null;
  M.lists = null;
  M.sentLists = null;
  M.expired = null;
  M.ready = null;
  M.onRemote = null;
  M.onChange = null;
  localStorage._d = {};
  if (store) localStorage.setItem('drylab-member', JSON.stringify(store));
}

function stored() {
  var raw = localStorage.getItem('drylab-member');
  return raw ? JSON.parse(raw) : null;
}

function paths() { return calls.map(function (c) { return c.path.split('?')[0]; }); }
function count(sub) {
  return calls.filter(function (c) { return c.path.indexOf(sub) >= 0; }).length;
}

var fails = 0;
function check(name, got, want) {
  var ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? '  ok   ' : '  FAIL ') + name +
    (ok ? '' : '\n         got  ' + JSON.stringify(got) + '\n         want ' + JSON.stringify(want)));
}

var SESSION2 = { user: { id: 'U1' }, access_token: 'T2', refresh_token: 'R2' };
var NEWUSER = { user: { id: 'U2' }, access_token: 'T3', refresh_token: 'R3' };

function main() {
  var t = Promise.resolve();

  /* 1. The ordinary case: the hour-old access token is refused, one refresh
        fixes it, and no new user is created. */
  t = t.then(function () {
    console.log('\n1. expired access token, refresh works');
    reset({ userId: 'U1', token: 'T1', refresh: 'R1' },
          { userId: 'U1', token: 'T1', refresh: 'R1' });
    stub([
      { match: '/rest/v1/members', token: 'T1', status: 401 },
      { match: '/auth/v1/token', status: 200, body: SESSION2 },
      { match: '/rest/v1/members', token: 'T2', status: 201 }
    ]);
    return M.setProgress(5).then(function () {
      check('request sequence', paths(),
        ['/rest/v1/members', '/auth/v1/token', '/rest/v1/members']);
      check('no new anonymous user', count('/auth/v1/signup'), 0);
      check('token in memory rotated', M.token, 'T2');
      check('refresh token saved', stored().refresh, 'R2');
      check('renewed flag not set', stored().renewed, 0);
    });
  });

  /* 2. The race this fix is about, caught early: another tab already rotated the
        session, so the good token is in localStorage and no refresh is spent. */
  t = t.then(function () {
    console.log('\n2. another tab already rotated the session');
    reset({ userId: 'U1', token: 'T1', refresh: 'R1' },
          { userId: 'U1', token: 'T9', refresh: 'R9' });
    stub([
      { match: '/rest/v1/members', token: 'T1', status: 401 },
      { match: '/rest/v1/members', token: 'T9', status: 201 }
    ]);
    return M.setProgress(6).then(function () {
      check('request sequence', paths(), ['/rest/v1/members', '/rest/v1/members']);
      check('no refresh token spent', count('/auth/v1/token'), 0);
      check('no new anonymous user', count('/auth/v1/signup'), 0);
      check('adopted the stored token', M.token, 'T9');
    });
  });

  /* 3. The stuck browser: the refresh token was already spent, so the session is
        dead for good and only a new anonymous user can write. */
  t = t.then(function () {
    console.log('\n3. refresh refused, so the session is spent');
    reset({ userId: 'U1', token: 'T1', refresh: 'R1' },
          { userId: 'U1', token: 'T1', refresh: 'R1' });
    stub([
      { match: '/rest/v1/members', token: 'T1', status: 401 },
      { match: '/auth/v1/token', status: 400 },
      { match: '/auth/v1/signup', status: 200, body: NEWUSER },
      { match: '/rest/v1/members', token: 'T3', status: 201 }
    ]);
    return M.setProgress(7).then(function () {
      check('request sequence', paths(),
        ['/rest/v1/members', '/auth/v1/token', '/auth/v1/signup', '/rest/v1/members']);
      check('writes as the new user', M.userId, 'U2');
      check('new session saved', [stored().userId, stored().refresh], ['U2', 'R3']);
      check('renewed flag persisted', stored().renewed, 1);
      check('progress reached the table', JSON.parse(calls[3].body).modules_done, 7);
    });
  });

  /* 4. The cap: a browser that has already signed in again does not do it twice,
        because each one is another row in a table that counts people. */
  t = t.then(function () {
    console.log('\n4. the one-renewal cap holds');
    reset({ userId: 'U2', token: 'T3', refresh: 'R3', renewed: true },
          { userId: 'U2', token: 'T3', refresh: 'R3', renewed: 1 });
    stub([
      { match: '/rest/v1/members', token: 'T3', status: 401 },
      { match: '/auth/v1/token', status: 400 },
      { match: '/auth/v1/signup', status: 200, body: NEWUSER }
    ]);
    return M.setProgress(8).then(function () {
      check('request sequence', paths(), ['/rest/v1/members', '/auth/v1/token']);
      check('no second anonymous user', count('/auth/v1/signup'), 0);
      check('user id unchanged', M.userId, 'U2');
    });
  });

  /* 5. Two writes in flight at once must not spend two refresh tokens, which is
        the thing that created the dead sessions in the first place. */
  t = t.then(function () {
    console.log('\n5. concurrent writes spend one refresh token');
    reset({ userId: 'U1', token: 'T1', refresh: 'R1' },
          { userId: 'U1', token: 'T1', refresh: 'R1' });
    stub([
      { match: '/rest/v1/members', token: 'T1', status: 401, many: true },
      { match: '/auth/v1/token', status: 200, body: SESSION2 },
      { match: '/rest/v1/members', token: 'T2', status: 201, many: true }
    ]);
    return Promise.all([M.setProgress(3), M.setProgress(4)]).then(function () {
      check('exactly one refresh', count('/auth/v1/token'), 1);
      check('no new anonymous user', count('/auth/v1/signup'), 0);
      check('both writes landed', count('/rest/v1/members'), 4);
    });
  });

  /* 6. A failure that is not an expired token must not burn the one renewal. */
  t = t.then(function () {
    console.log('\n6. a 403 is not treated as a dead session');
    reset({ userId: 'U1', token: 'T1', refresh: 'R1' },
          { userId: 'U1', token: 'T1', refresh: 'R1' });
    stub([
      { match: '/rest/v1/members', token: 'T1', status: 403 },
      { match: '/auth/v1/signup', status: 200, body: NEWUSER }
    ]);
    return M.setProgress(9).then(function () {
      check('request sequence', paths(), ['/rest/v1/members']);
      check('no refresh', count('/auth/v1/token'), 0);
      check('no new anonymous user', count('/auth/v1/signup'), 0);
      check('renewal still available', M.renewed, false);
    });
  });

  /* 7. Two writes racing while the refresh is refused must sign in again ONCE.
        Two sign-ups here would mean two extra rows for one browser. */
  t = t.then(function () {
    console.log('\n7. racing writes with a dead refresh sign in again once');
    reset({ userId: 'U1', token: 'T1', refresh: 'R1' },
          { userId: 'U1', token: 'T1', refresh: 'R1' });
    stub([
      { match: '/rest/v1/members', token: 'T1', status: 401, many: true },
      { match: '/auth/v1/token', status: 400, many: true },
      { match: '/auth/v1/signup', status: 200, body: NEWUSER, many: true },
      { match: '/rest/v1/members', token: 'T3', status: 201, many: true }
    ]);
    return Promise.all([M.setProgress(3), M.setProgress(4)]).then(function () {
      check('exactly one anonymous sign-up', count('/auth/v1/signup'), 1);
      check('exactly one refresh attempt', count('/auth/v1/token'), 1);
      check('writes as the new user', M.userId, 'U2');
      check('renewal recorded once', stored().renewed, 1);
    });
  });

  /* 8. Blank keys must still do nothing at all, which is how the lab runs with
        tracking off. */
  t = t.then(function () {
    console.log('\n8. blank keys do nothing');
    var keep = global.DRYLAB_SUPABASE;
    global.DRYLAB_SUPABASE = { url: '', anonKey: '' };
    reset({ userId: 'U1', token: 'T1', refresh: 'R1' }, null);
    stub([{ match: '/', status: 201, many: true }]);
    return M.setProgress(4).then(function () {
      check('no requests at all', calls.length, 0);
      global.DRYLAB_SUPABASE = keep;
    });
  });

  var LISTS = { visited: ['smiles', 'descriptors'], done: ['smiles'] };
  var ACCOUNT = { user: { id: 'A1', email: 'kid@school.org' }, access_token: 'TA',
                  refresh_token: 'RA' };

  /* 9. Making an account turns the anonymous member into it: same id, same row,
        and from then on the lesson lists go up with the number. */
  t = t.then(function () {
    console.log('\n9. sign-up upgrades the anonymous member in place');
    reset({ userId: 'U1', token: 'T1', refresh: 'R1' },
          { userId: 'U1', token: 'T1', refresh: 'R1' });
    stub([
      { match: '/rest/v1/members', token: 'T1', status: 201, many: true },
      { match: '/auth/v1/user', token: 'T1', status: 200, many: true,
        body: { id: 'U1', email: 'kid@school.org' } }
    ]);
    return M.setProgress(2, LISTS).then(function () {
      check('anonymous write carries no lists', JSON.parse(calls[0].body),
        { user_id: 'U1', modules_done: 2 });
      return M.signUp('  Kid@School.org ', 'secret1');
    }).then(function () {
      var puts = calls.filter(function (c) { return c.path === '/auth/v1/user'; });
      check('email first, then the password', puts.map(function (c) { return JSON.parse(c.body); }),
        [{ email: 'kid@school.org' }, { password: 'secret1' }]);
      check('no new user created', count('/auth/v1/signup'), 0);
      check('same member id', M.userId, 'U1');
      check('email kept with the session', stored().email, 'kid@school.org');
      var last = JSON.parse(calls[calls.length - 1].body);
      check('account write carries the lists', last,
        { user_id: 'U1', modules_done: 2, visited: ['descriptors', 'smiles'], done: ['smiles'] });
    });
  });

  /* 10. A taken email is reported to the student and changes nothing. */
  t = t.then(function () {
    console.log('\n10. sign-up with an email that already has an account');
    reset({ userId: 'U1', token: 'T1', refresh: 'R1' },
          { userId: 'U1', token: 'T1', refresh: 'R1' });
    stub([{ match: '/auth/v1/user', status: 422,
            body: { code: 422, error_code: 'email_exists', msg: 'Email address already registered' } }]);
    return M.signUp('kid@school.org', 'secret1').then(function () {
      check('rejected', 'resolved', 'rejected');
    }, function (e) {
      check('message for the student', e.message, 'That email already has an account. Log in instead.');
      check('code kept so the page can switch to log in', e.code, 'email_exists');
      check('still anonymous', M.email, null);
    });
  });

  /* 11. Logging in on a second computer deletes that computer's anonymous row,
         then pulls the account's lessons down for the page to merge. */
  t = t.then(function () {
    console.log('\n11. log-in drops the anonymous row and pulls the account');
    reset({ userId: 'U1', token: 'T1', refresh: 'R1' },
          { userId: 'U1', token: 'T1', refresh: 'R1' });
    var got = null;
    M.onRemote = function (r) { got = r; };
    stub([
      { match: '/auth/v1/token?grant_type=password', status: 200, body: ACCOUNT },
      { match: '/rest/v1/members?user_id=eq.U1', token: 'T1', status: 204 },
      { match: '/rest/v1/members?select=', token: 'TA', status: 200,
        body: [{ visited: ['docking', 'smiles'], done: ['docking'] }] }
    ]);
    return M.signIn('kid@school.org', 'secret1').then(function () {
      check('request sequence', paths(),
        ['/auth/v1/token', '/rest/v1/members', '/rest/v1/members']);
      check('deleted with the anonymous token', calls[1].token, 'T1');
      check('now the account', [M.userId, M.email], ['A1', 'kid@school.org']);
      check('account lessons handed to the page', got,
        { visited: ['docking', 'smiles'], done: ['docking'] });
      check('session saved', [stored().userId, stored().email], ['A1', 'kid@school.org']);
    });
  });

  /* 12. Wrong password: a plain message, and the anonymous member is untouched. */
  t = t.then(function () {
    console.log('\n12. log-in with the wrong password');
    reset({ userId: 'U1', token: 'T1', refresh: 'R1' },
          { userId: 'U1', token: 'T1', refresh: 'R1' });
    stub([{ match: '/auth/v1/token', status: 400,
            body: { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' } }]);
    return M.signIn('kid@school.org', 'nope').then(function () {
      check('rejected', 'resolved', 'rejected');
    }, function (e) {
      check('message for the student', e.message, 'That email and password do not match an account.');
      check('anonymous row not deleted', count('/rest/v1/members'), 0);
      check('still the anonymous member', M.userId, 'U1');
    });
  });

  /* 13. An account whose refresh is refused must never fall through to a new
         anonymous sign-in. That would log the student out without telling them
         and start a second row for them. */
  t = t.then(function () {
    console.log('\n13. a dead account login asks for the password again');
    reset({ userId: 'A1', token: 'TA', refresh: 'RA', email: 'kid@school.org' },
          { userId: 'A1', token: 'TA', refresh: 'RA', email: 'kid@school.org' });
    stub([
      { match: '/rest/v1/members', status: 401, many: true },
      { match: '/auth/v1/token', status: 400 },
      { match: '/auth/v1/signup', status: 200, body: NEWUSER }
    ]);
    return M.setProgress(4, LISTS).then(function () {
      check('no anonymous sign-up', count('/auth/v1/signup'), 0);
      check('logged out', [M.email, M.active], [null, false]);
      check('email offered back for the log-in form', M.expired, 'kid@school.org');
      check('stored session forgotten', stored(), null);
    });
  });

  /* 14. Logging out revokes the login on the server and forgets it here. */
  t = t.then(function () {
    console.log('\n14. log-out');
    reset({ userId: 'A1', token: 'TA', refresh: 'RA', email: 'kid@school.org' },
          { userId: 'A1', token: 'TA', refresh: 'RA', email: 'kid@school.org' });
    stub([{ match: '/auth/v1/logout', token: 'TA', status: 204 }]);
    M.signOut();
    return Promise.resolve().then(function () {
      check('revoked with the account token', paths(), ['/auth/v1/logout']);
      check('forgotten', [stored(), M.userId, M.email], [null, null, null]);
    });
  });

  return t.then(function () {
    console.log(fails ? '\n' + fails + ' FAILED' : '\nall checks passed');
    process.exit(fails ? 1 : 0);
  });
}

main();
