/* tutor.js - an opt-in panel that asks the tutor about the simulation on screen.

   Nothing is sent until the student presses Ask. The text sent is the open
   simulation's name and its visible text, plus the chat messages in this panel.
   The panel stays hidden while TUTOR_URL is empty. */
(function () {
  'use strict';

  var TUTOR_URL = '';                         // set to the deployed /api/tutor URL
  var CONSENT = 'drylab-tutor-consent';
  if (!TUTOR_URL) return;

  var history = [];
  var panel, log, box, sendBtn, consent;

  function openSim() {
    var on = document.querySelector('.module.on');
    if (!on || on.id === 'home') return null;
    var title = (document.querySelector('.module.on h2') || {}).textContent || on.id;
    return { id: on.id, title: title.trim(), text: on.innerText.slice(0, 4000) };
  }

  function add(role, text) {
    var p = document.createElement('p');
    p.className = 'tutor-' + role;
    p.textContent = text;
    log.appendChild(p);
    log.scrollTop = log.scrollHeight;
  }

  function ask() {
    var q = box.value.trim();
    if (!q) return;
    var sim = openSim();
    if (!sim) { add('note', 'Open a simulation first.'); return; }
    box.value = '';
    add('user', q);
    history.push({ role: 'user', content: q });
    sendBtn.disabled = true;
    fetch(TUTOR_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ simulation: sim.title, screen: sim.text, messages: history })
    })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        if (!res.ok) { add('note', res.j.error || 'The tutor is unavailable.'); history.pop(); return; }
        history.push({ role: 'assistant', content: res.j.reply });
        add('assistant', res.j.reply);
      })
      .catch(function () { add('note', 'The tutor is unavailable right now.'); history.pop(); })
      .then(function () { sendBtn.disabled = false; });
  }

  function build() {
    panel = document.createElement('aside');
    panel.id = 'tutor';
    panel.innerHTML =
      '<div class="tutor-consent" id="tutor-consent">' +
      '<p>The tutor sends your question and the text of the open simulation to an AI ' +
      'service (Anthropic) to get an answer. Nothing is stored by this site.</p>' +
      '<button type="button" id="tutor-yes">Turn on the tutor</button></div>' +
      '<div class="tutor-body" hidden><div class="tutor-log"></div>' +
      '<textarea rows="2" placeholder="Ask about this simulation"></textarea>' +
      '<button type="button" class="tutor-send">Ask</button></div>';
    document.body.appendChild(panel);
    log = panel.querySelector('.tutor-log');
    box = panel.querySelector('textarea');
    sendBtn = panel.querySelector('.tutor-send');
    consent = panel.querySelector('#tutor-consent');
    if (localStorage.getItem(CONSENT) === 'yes') show();
    panel.querySelector('#tutor-yes').addEventListener('click', function () {
      localStorage.setItem(CONSENT, 'yes');
      show();
    });
    sendBtn.addEventListener('click', ask);
    box.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); }
    });
  }

  function show() {
    consent.hidden = true;
    panel.querySelector('.tutor-body').hidden = false;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();
})();
