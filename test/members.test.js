/* Drives members.js against a stubbed fetch, so the counter is tested without
   writing a single row to the live Supabase project.

   Run with: node test/members.test.js */
'use strict';

var store = {
  _d: {}, refuse: false,
  getItem: function (k) { return Object.prototype.hasOwnProperty.call(this._d, k) ? this._d[k] : null; },
  setItem: function (k, v) { if (this.refuse) throw new Error('quota'); this._d[k] = String(v); },
  removeItem: function (k) { delete this._d[k]; }
};
global.window = global;
global.localStorage = store;
global.DRYLAB_SUPABASE = { url: 'https://example.supabase.co/', anonKey: 'sb_publishable_test' };

var CHEMLAB = require('path').join(__dirname, '..');
require(CHEMLAB + '/members.js');
var M = global.Members;
var realCrypto = global.crypto;

var UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
var OLD = '0b6f4c1e-2a3d-4e5f-8a9b-1c2d3e4f5a6b';

var calls, down;
global.fetch = function (url, opts) {
  calls.push({ url: String(url), headers: opts.headers, body: JSON.parse(opts.body) });
  if (down) return Promise.reject(new TypeError('Failed to fetch'));
  return Promise.resolve({ ok: true, status: 204 });
};

function reset(saved) {
  M.active = false;
  M.id = null;
  M.pending = null;
  calls = [];
  down = false;
  store._d = {};
  store.refuse = false;
  global.DRYLAB_SUPABASE = { url: 'https://example.supabase.co/', anonKey: 'sb_publishable_test' };
  if (saved !== undefined) store._d['drylab-member'] = JSON.stringify(saved);
}

function saved() {
  var raw = store._d['drylab-member'];
  return raw ? JSON.parse(raw) : null;
}

var fails = 0;
function check(name, got, want) {
  var ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? '  ok   ' : '  FAIL ') + name +
    (ok ? '' : '\n         got  ' + JSON.stringify(got) + '\n         want ' + JSON.stringify(want)));
}

function scenario(title, fn) {
  return function () { console.log(title); return Promise.resolve().then(fn); };
}

var scenarios = [

  scenario('1. no Supabase config: nothing is sent or stored', function () {
    reset();
    global.DRYLAB_SUPABASE = { url: '', anonKey: '' };
    return M.init().then(function () {
      return M.setProgress(4);
    }).then(function () {
      check('no request', calls.length, 0);
      check('nothing stored', saved(), null);
      check('inactive', M.active, false);
    });
  }),

  scenario('2. first visit: a random id, one write, no sign-in', function () {
    reset();
    return M.init().then(function () {
      var id = saved() && saved().id;
      check('stored id is a v4 uuid', UUID4.test(id), true);
      check('only the id is stored', Object.keys(saved()), ['id']);
      check('one request', calls.length, 1);
      check('goes to the function', calls[0].url,
        'https://example.supabase.co/rest/v1/rpc/report_progress');
      check('body', calls[0].body, { member: id, modules: 0 });
      check('publishable key sent', calls[0].headers.apikey, 'sb_publishable_test');
      check('no Authorization header', calls[0].headers.Authorization, undefined);
      check('nothing goes to auth', calls.filter(function (c) {
        return c.url.indexOf('/auth/') >= 0;
      }).length, 0);
    });
  }),

  scenario('3. progress set before init is the number init sends', function () {
    reset();
    return M.setProgress(3).then(function () {
      check('nothing sent before init', calls.length, 0);
      return M.init();
    }).then(function () {
      check('one write', calls.length, 1);
      check('carries the 3', calls[0].body.modules, 3);
    });
  }),

  scenario('4. a returning browser keeps its id', function () {
    reset({ id: OLD });
    return M.init().then(function () {
      check('same id stored', saved(), { id: OLD });
      check('same id sent', calls[0].body.member, OLD);
    });
  }),

  scenario('5. a browser from the Supabase Auth version keeps its row', function () {
    reset({ userId: OLD, token: 'eyJ.old.token', refresh: 'r1', email: null, renewed: 1 });
    return M.init().then(function () {
      check('old user id reused', calls[0].body.member, OLD);
      check('tokens dropped from storage', saved(), { id: OLD });
    });
  }),

  scenario('6. a garbled stored id is replaced', function () {
    reset({ id: 'not-an-id' });
    return M.init().then(function () {
      var id = saved().id;
      check('new id is a v4 uuid', UUID4.test(id), true);
      check('new id sent', calls[0].body.member, id);
    });
  }),

  scenario('7. a browser that refuses storage is not counted', function () {
    reset();
    store.refuse = true;
    return M.init().then(function () {
      return M.setProgress(5);
    }).then(function () {
      check('no request', calls.length, 0);
      check('inactive', M.active, false);
    });
  }),

  scenario('8. the number is bounded and sent only when it changes', function () {
    reset({ id: OLD });
    return M.init().then(function () {
      return M.setProgress(2);
    }).then(function () {
      return M.setProgress(2);
    }).then(function () {
      return M.setProgress(150);
    }).then(function () {
      return M.setProgress(-3);
    }).then(function () {
      check('modules sent', calls.map(function (c) { return c.body.modules; }), [0, 2, 99, 0]);
    });
  }),

  scenario('9. a network failure stays quiet', function () {
    reset({ id: OLD });
    down = true;
    return M.init().then(function () {
      return M.setProgress(6);
    }).then(function () {
      check('both writes attempted', calls.length, 2);
      check('still active', M.active, true);
    });
  }),

  scenario('10. without randomUUID the fallback still makes a v4 id', function () {
    reset();
    Object.defineProperty(global, 'crypto', {
      configurable: true, writable: true,
      value: { getRandomValues: function (a) { return realCrypto.getRandomValues(a); } }
    });
    return M.init().then(function () {
      check('fallback id is a v4 uuid', UUID4.test(saved().id), true);
    }).then(function () {
      Object.defineProperty(global, 'crypto', { configurable: true, writable: true, value: realCrypto });
    });
  }),

  scenario('11. with no random source at all, nothing is sent', function () {
    reset();
    Object.defineProperty(global, 'crypto', { configurable: true, writable: true, value: undefined });
    return M.init().then(function () {
      check('no request', calls.length, 0);
      check('nothing stored', saved(), null);
    }).then(function () {
      Object.defineProperty(global, 'crypto', { configurable: true, writable: true, value: realCrypto });
    });
  })
];

scenarios.reduce(function (p, s) { return p.then(s); }, Promise.resolve()).then(function () {
  console.log(fails ? fails + ' check(s) FAILED' : 'all checks passed');
  process.exit(fails ? 1 : 0);
}, function (e) {
  console.error(e);
  process.exit(1);
});
