/* tutor.js - an opt-in panel that asks the tutor about the simulation on screen.

   Nothing is sent until the student presses Ask. What is sent is the open
   simulation's name, its visible text and control settings, and the chat messages
   in this panel. Text typed into note and write-up boxes is not collected.
   The panel is not built while TUTOR_URL is empty. */
(function () {
  'use strict';

  var TUTOR_URL = 'https://dry-lab-tutor.vercel.app/api/tutor';
  var CONSENT = 'drylab-tutor-consent';
  if (!TUTOR_URL) return;

  var history = [];
  var panel, log, box, sendBtn, consent;

  function openSim() {
    var on = document.querySelector('.module.on');
    if (!on || on.id === 'home') return null;
    var title = (document.querySelector('.module.on h2') || {}).textContent || on.id;
    var settings = Array.prototype.map.call(
      on.querySelectorAll('select, input[type=range], input[type=number]'),
      function (c) {
        var name = c.getAttribute('aria-label') ||
          (c.labels && c.labels[0] && c.labels[0].textContent) || c.id || c.type;
        var value = c.tagName === 'SELECT' && c.selectedOptions[0] ?
          c.selectedOptions[0].textContent : c.value;
        return name.trim().replace(/\s+/g, ' ').slice(0, 60) + ' = ' + value;
      }).join('\n');
    /* Anything marked data-private repeats the student's own writing (the
       write-up preview), so it is hidden while the screen is read. */
    var hidden = Array.prototype.map.call(on.querySelectorAll('[data-private]'), function (el) {
      var was = el.style.display;
      el.style.display = 'none';
      return [el, was];
    });
    var shown = on.innerText;
    hidden.forEach(function (h) { h[0].style.display = h[1]; });
    var text = (settings ? 'CURRENT SETTINGS\n' + settings + '\n\n' : '') + shown;
    return { id: on.id, title: title.trim(), text: text.slice(0, 12000) };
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
      '<button type="button" class="tutor-toggle" aria-expanded="false">Tutor</button>' +
      '<div class="tutor-box" hidden>' +
      '<div class="tutor-consent" id="tutor-consent">' +
      '<p>The tutor sends your question and the text of the open simulation to an AI ' +
      'service (Anthropic) to get an answer. Nothing is stored by this site.</p>' +
      '<button type="button" id="tutor-yes">Turn on the tutor</button></div>' +
      '<div class="tutor-body" hidden><div class="tutor-log"></div>' +
      '<textarea rows="2" placeholder="Ask about this simulation"></textarea>' +
      '<button type="button" class="tutor-send">Ask</button></div></div>';
    document.body.appendChild(panel);
    log = panel.querySelector('.tutor-log');
    box = panel.querySelector('textarea');
    sendBtn = panel.querySelector('.tutor-send');
    consent = panel.querySelector('#tutor-consent');
    var toggle = panel.querySelector('.tutor-toggle');
    toggle.addEventListener('click', function () {
      var wrap = panel.querySelector('.tutor-box');
      wrap.hidden = !wrap.hidden;
      toggle.setAttribute('aria-expanded', String(!wrap.hidden));
      toggle.textContent = wrap.hidden ? 'Tutor' : 'Close tutor';
    });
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
