// Cloud Function: parseSchedule
// ---------------------------------------------------------------------------
// Reads a PHOTO of a weekly training schedule and returns structured blocks the
// Input app can drop straight into the timetable. The Gemini API key lives ONLY
// here, on the server, as a Firebase secret — it is NEVER shipped to the
// browser. The public client (js/api.js) just POSTs the image to this URL.
//
// Request  (POST JSON):
//   { image: "data:image/jpeg;base64,...",   // the photo, as a data URL
//     days:  ["Mon","Tue",...],              // optional allowed day labels
//     slots: ["06:00","06:30",...] }         // optional allowed HH:MM slots
//
// Response (JSON):
//   { blocks: [ { day:"Mon", startTime:"18:00", endTime:"19:30",
//                 label:"Boxing" }, ... ] }
//
// Deploy + set the key: see functions/README.md.
// ---------------------------------------------------------------------------

const { onRequest } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const { GoogleGenerativeAI } = require('@google/generative-ai');

// The Gemini API key, stored as a Firebase secret (NOT in code, NOT in the
// client). Set it once with:  firebase functions:secrets:set GEMINI_API_KEY
const GEMINI_API_KEY = defineSecret('GEMINI_API_KEY');

const DEFAULT_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// Build the default 30-min slot list (06:00–22:00) to constrain the model.
function defaultSlots() {
  const out = [];
  for (let h = 6; h <= 22; h++) {
    out.push(`${String(h).padStart(2, '0')}:00`);
    if (h !== 22) out.push(`${String(h).padStart(2, '0')}:30`);
  }
  return out;
}

// Snap an arbitrary "H:MM"/"HH:MM"/"6pm" string to the nearest allowed slot.
function normaliseTime(raw, slots) {
  if (!raw) return null;
  let s = String(raw).trim().toLowerCase();
  let pm = /pm/.test(s), am = /am/.test(s);
  s = s.replace(/[^0-9:]/g, '');
  let [h, m] = s.split(':');
  h = parseInt(h, 10);
  m = m != null && m !== '' ? parseInt(m, 10) : 0;
  if (Number.isNaN(h)) return null;
  if (pm && h < 12) h += 12;
  if (am && h === 12) h = 0;
  // Round minutes to the nearest 30.
  m = m >= 45 ? (h++, 0) : m >= 15 ? 30 : 0;
  const hhmm = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  return slots.includes(hhmm) ? hhmm : null;
}

function normaliseDay(raw, days) {
  if (!raw) return null;
  const s = String(raw).trim().slice(0, 3).toLowerCase();
  return days.find((d) => d.toLowerCase() === s) || null;
}

exports.parseSchedule = onRequest(
  { secrets: [GEMINI_API_KEY], cors: true, memory: '512MiB', timeoutSeconds: 60 },
  async (req, res) => {
    if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
    if (req.method !== 'POST') { res.status(405).json({ error: 'Use POST.' }); return; }

    try {
      const body = req.body || {};
      const image = body.image;
      if (!image || typeof image !== 'string' || !image.startsWith('data:')) {
        res.status(400).json({ error: 'Send an { image } data URL.' });
        return;
      }
      const days = Array.isArray(body.days) && body.days.length ? body.days : DEFAULT_DAYS;
      const slots = Array.isArray(body.slots) && body.slots.length ? body.slots : defaultSlots();

      // Split "data:<mime>;base64,<data>".
      const m = image.match(/^data:([^;]+);base64,(.+)$/s);
      if (!m) { res.status(400).json({ error: 'The image must be a base64 data URL.' }); return; }
      const mimeType = m[1];
      const base64 = m[2];

      const genAI = new GoogleGenerativeAI(GEMINI_API_KEY.value());
      // Fast, multimodal, generally-available model. Swap to another Gemini
      // model name here if you prefer (e.g. 'gemini-2.0-flash-lite' for lower
      // cost, or a newer flash model as they ship).
      const model = genAI.getGenerativeModel({ model: 'gemini-2.0-flash' });

      const prompt = [
        'You are reading a photo of a weekly training schedule for an athlete.',
        'Extract every scheduled activity as a JSON array of blocks.',
        'Each block must be an object with exactly these keys:',
        '  "day": one of ' + JSON.stringify(days) + ' (3-letter day).',
        '  "startTime": "HH:MM" in 24h on a 30-minute boundary.',
        '  "endTime":   "HH:MM" in 24h on a 30-minute boundary (end of the block).',
        '  "label": a short name of the activity exactly as written (e.g. "Boxing", "Run", "Rest", "Gym").',
        'Times must fall within ' + slots[0] + ' to ' + slots[slots.length - 1] + '.',
        'If the photo shows a single-day schedule, still set "day" for each row.',
        'Return ONLY the JSON array. No prose, no code fences.',
      ].join('\n');

      const result = await model.generateContent([
        { text: prompt },
        { inlineData: { mimeType, data: base64 } },
      ]);
      let text = result.response.text().trim();
      // Strip accidental code fences.
      text = text.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();

      let parsed;
      try { parsed = JSON.parse(text); }
      catch { res.status(422).json({ error: 'Could not read a schedule from that photo.' }); return; }
      if (!Array.isArray(parsed)) parsed = parsed.blocks || [];

      // Normalise + validate every block against the allowed days/slots.
      const blocks = [];
      for (const b of parsed) {
        const day = normaliseDay(b.day, days);
        const startTime = normaliseTime(b.startTime || b.start, slots);
        let endTime = normaliseTime(b.endTime || b.end, slots);
        const label = (b.label || b.activity || '').toString().trim().slice(0, 40);
        if (!day || !startTime || !label) continue;
        if (!endTime || endTime <= startTime) {
          // default to a single 30-min block
          const i = slots.indexOf(startTime);
          endTime = slots[i + 1] || startTime;
        }
        blocks.push({ day, startTime, endTime, label });
      }

      res.status(200).json({ blocks });
    } catch (err) {
      console.error('parseSchedule error:', err);
      res.status(500).json({ error: 'The schedule reader failed. Please try again.' });
    }
  }
);
