/* api/tutor.js - a Vercel serverless function that answers questions about the
   simulation a student has open. The browser never sees the Anthropic key; it
   lives in the ANTHROPIC_API_KEY environment variable on Vercel.

   Limits, all enforced here:
   - Only requests from the lab's own origins are answered.
   - Each request is capped in size, and only the last few turns are sent.
   - A daily request ceiling (TUTOR_DAILY_LIMIT, default 200). The count lives in
     this instance's memory, so it is a soft ceiling: a cold start resets it. The
     hard spend cap belongs in the Anthropic console, set per workspace. */

const ORIGINS = ['https://drylabchem.com', 'https://www.drylabchem.com', 'http://localhost:8000'];
const MODEL = 'claude-haiku-5-5';
const DAILY_LIMIT = parseInt(process.env.TUTOR_DAILY_LIMIT || '200', 10);

let day = '';
let count = 0;

function allow() {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) { day = today; count = 0; }
  if (count >= DAILY_LIMIT) return false;
  count += 1;
  return true;
}

function clip(s, n) {
  return String(s || '').slice(0, n);
}

module.exports = async function handler(req, res) {
  const origin = req.headers.origin || '';
  if (ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!ORIGINS.includes(origin)) return res.status(403).json({ error: 'origin not allowed' });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: 'tutor not configured' });
  if (!allow()) return res.status(429).json({ error: 'The tutor has reached its daily limit. Try again tomorrow.' });

  const body = req.body || {};
  const simulation = clip(body.simulation, 80);
  const screen = clip(body.screen, 12000);
  const turns = (Array.isArray(body.messages) ? body.messages : [])
    .slice(-8)
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
    .map((m) => ({ role: m.role, content: clip(m.content, 1000) }))
    .filter((m) => m.content.length > 0);

  while (turns.length && turns[0].role !== 'user') turns.shift();
  if (turns.length === 0 || turns[turns.length - 1].role !== 'user') {
    return res.status(400).json({ error: 'send a user message last' });
  }

  const system = [
    'You are a tutor inside Dry Lab, a teaching site for computational chemistry.',
    'The student is using the simulation named below. The text under SCREEN is what',
    'is currently on their screen: inputs, outputs and labels. Explain what the',
    'numbers mean, point out likely mistakes in their setup, and suggest one next',
    'step. Keep answers under 150 words, in plain text without Markdown. Do not',
    'give numbers that are not on the screen as if you had seen them. Do not write full solutions to graded',
    'exercises; guide the student to them instead.',
    `SIMULATION: ${simulation || 'unknown'}`,
    `SCREEN:\n${screen || '(nothing captured)'}`
  ].join('\n');

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json'
      },
      // Thinking counts against max_tokens, so the budget leaves room for it on a
      // long screen; a small budget left no room for the answer. Thinking stays on
      // because answers without it got chemistry facts wrong.
      body: JSON.stringify({
        model: MODEL, max_tokens: 4000, thinking: { type: 'adaptive' },
        output_config: { effort: 'medium' }, system, messages: turns
      })
    });
    if (!r.ok) return res.status(502).json({ error: 'the tutor could not answer just now' });
    const data = await r.json();
    const text = (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
    if (!text.trim()) return res.status(502).json({ error: 'the tutor had no answer, try rewording' });
    return res.status(200).json({ reply: text });
  } catch (e) {
    return res.status(502).json({ error: 'the tutor could not answer just now' });
  }
};
