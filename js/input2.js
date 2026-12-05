// input.js — Athlete INPUT app controller.
// Three logs that mirror the dashboard tabs:
//   • Daily log     — body mass, sleep, hydration, nutrition
//   • Training log   — training load, pain & injury
//   • Mental log     — RESTQ / POMS / TSCI / SMS-II questionnaires
// Data is written to the same localStorage the Dashboard reads from.
import {
  getAthletes, addAthlete, updateAthlete, deleteAthlete, saveCheckin, saveMentalLog,
  checkinsForAthlete, mentalLogsForAthlete, lastBodyMass, hydrationMlForDay,
  sleepHoursBetween, sleepMinutesBetween, formatHoursMinutes, formatSgt, sgtDay, sgtWeek,
  getHydrationToday, addBottle, removeBottle, DEFAULT_BOTTLE_ML,
  hydrationGoalMl, exerciseMinutesToday,
  exportData, importData, pullState, startSync, isShared, resolveBackend, activeBackend,
  MASS_GOALS, getMassGoal, massGoalStatus,
  HPB_FOODS, maintenanceKcal, getNutritionToday, nutritionKcalToday, nutritionFoodKcalToday,
  addFoodItem, removeFoodItem, setCalorieTarget, setManualKcal,
  calorieTargetInfo, calorieWeekSeries,
  INTENSITY_LEVELS, PAIN_SYMPTOMS,
  BODY_REGIONS, PAIN_SIDES, INJURY_WHEN, INJURY_STATUS, bodyRegion, regionLabel,
  SCHEDULE_DAYS, SCHEDULE_SLOTS, scheduleWeekInfo, getScheduleWeek, setScheduleSlot, clearScheduleWeek,
  applyScheduleBlocks, parseScheduleImage, visionImportConfigured, setSchedulePhoto,
} from './store.js?v=53';
import { QUESTIONNAIRES, itemId } from './psych.js?v=53';
import { hydrationWeekChart, bodyMassWeekChart, sleepChart, calorieWeekChart, bodyMap, regionPainChart } from './charts.js?v=53';

const root = document.getElementById('app');
// section = top-level ('physio' | 'mental'); physioSub = 'daily' | 'training'
// nutri = transient UI state for the Nutrition card (not persisted):
//   show (food log + estimator visible), portion multiplier, selected HPB food.
let state = {
  section: 'physio', physioSub: 'daily', selectedAthlete: null,
  nutri: { show: true, portion: 1, selectedFood: 0, search: '', grams: null },
  // Pain picker (Training log): which body view is shown + the picked region.
  pain: { view: 'front', region: null },
  // Schedule: week offset from the current week (0 = this week, +1 = next…).
  // schedImport: transient photo-import UI (not persisted) —
  //   busy (parsing), error (message), preview (parsed blocks awaiting confirm).
  schedWeekOffset: 0,
  schedImport: { busy: false, error: null, preview: null },
};

function athleteById(id) { return getAthletes().find((a) => a.id === id); }
// A small badge showing whether cloud sync is active.
function syncBadge() {
  const b = activeBackend();
  if (b === 'firebase') return '<span class="sync-badge on">☁ Cloud sync on</span>';
  if (b === 'server') return '<span class="sync-badge on">🖧 LAN sync on</span>';
  return '<span class="sync-badge off">📴 This device only</span>';
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Fast, visible tooltip for body-map regions: a single floating element that
// shows the region name instantly on hover (no slow native <title> delay).
let _bmTipEl = null;
function bindBodyMapTips(scope) {
  if (!_bmTipEl) {
    _bmTipEl = document.createElement('div');
    _bmTipEl.className = 'bm-tip';
    document.body.appendChild(_bmTipEl);
  }
  const tip = _bmTipEl;
  (scope || root).querySelectorAll('.bodymap [data-tip]').forEach((el) => {
    el.addEventListener('mouseenter', () => { tip.textContent = el.getAttribute('data-tip'); tip.classList.add('show'); });
    el.addEventListener('mousemove', (e) => { tip.style.left = (e.clientX + 14) + 'px'; tip.style.top = (e.clientY - 8) + 'px'; });
    el.addEventListener('mouseleave', () => { tip.classList.remove('show'); });
  });
}

/* --------------------------------- Shell --------------------------------- */
function render() {
  const athletes = getAthletes();
  if (!state.selectedAthlete && athletes.length) state.selectedAthlete = athletes[0].id;
  const a = athleteById(state.selectedAthlete);

  const opts = athletes.map((x) =>
    `<option value="${x.id}" ${x.id === state.selectedAthlete ? 'selected' : ''}>${esc(x.name)}</option>`).join('');

  root.innerHTML = `
    <header class="topbar">
      <div class="brand">
        <span class="logo">🥊</span>
        <div>
          <h1>Eastside FC</h1>
          <p>Athlete Input</p>
        </div>
      </div>
      <nav class="tabs">
        <button class="tab ${state.section === 'physio' ? 'active' : ''}" data-section="physio">🫀 Physiological</button>
        <button class="tab ${state.section === 'schedule' ? 'active' : ''}" data-section="schedule">📅 Schedule</button>
        <button class="tab ${state.section === 'mental' ? 'active' : ''}" data-section="mental">🧠 Mental log</button>
      </nav>
      <div class="athlete-picker-top">
        <select id="athlete-select" title="Select athlete">${opts || '<option>No athletes</option>'}</select>
        <button class="ghost" id="add-athlete" title="Add a new athlete">+ New</button>
        ${a ? '<button class="danger" id="delete-athlete" title="Delete this athlete and all data">🗑</button>' : ''}
      </div>
      <div class="tz">🕒 SGT (UTC+8) · ${syncBadge()}</div>
      <div class="data-actions">
        <button class="ghost" id="export-data" title="Download all data as a file">⬇ Export</button>
        <button class="ghost" id="import-data" title="Load data from an exported file">⬆ Import</button>
        <input type="file" accept="application/json,.json" id="import-file" hidden>
        <a class="ghost" href="dashboard.html" title="Open the coach dashboard">📊 Dashboard →</a>
      </div>
    </header>
    <main>${!a ? '<section class="panel"><p class="muted">Add an athlete to start logging.</p></section>'
      : state.section === 'mental' ? mentalLog(a)
      : state.section === 'schedule' ? scheduleView(a, false)
      : physioSection(a)}</main>
  `;

  bindShell();
  if (!a) return;
  if (state.section === 'mental') { bindMental(a); return; }
  if (state.section === 'schedule') { bindSchedule(a); return; }
  // Physiological section
  if (state.physioSub === 'daily') bindDaily(a);
  else bindTraining(a);
}

// Physiological section = a Daily / Training sub-tab bar + the chosen log.
function physioSection(a) {
  const subBar = `
    <div class="subtabs">
      <button class="subtab ${state.physioSub === 'daily' ? 'active' : ''}" data-sub="daily">📅 Daily log</button>
      <button class="subtab ${state.physioSub === 'training' ? 'active' : ''}" data-sub="training">🔥 Training log</button>
    </div>`;
  return subBar + (state.physioSub === 'daily' ? dailyLog(a) : trainingLog(a));
}

function bindShell() {
  root.querySelectorAll('.tab').forEach((b) =>
    b.addEventListener('click', () => { state.section = b.dataset.section; render(); }));

  root.querySelectorAll('[data-sub]').forEach((b) =>
    b.addEventListener('click', () => { state.physioSub = b.dataset.sub; render(); }));

  const sel = root.querySelector('#athlete-select');
  if (sel) sel.addEventListener('change', () => { state.selectedAthlete = sel.value; render(); });

  const addBtn = root.querySelector('#add-athlete');
  if (addBtn) addBtn.addEventListener('click', () => {
    const name = prompt('Athlete name?');
    if (!name) return;
    let gender = prompt(`Gender for ${name}? (Male / Female)`, '');
    if (gender) { const g = gender.trim().toLowerCase(); gender = g.startsWith('m') ? 'Male' : g.startsWith('f') ? 'Female' : gender.trim(); }
    let combatType = prompt(`Type of combat for ${name}? (Boxing / Muay Thai)`, '');
    if (combatType) { const c = combatType.trim().toLowerCase(); combatType = c.startsWith('b') ? 'Boxing' : c.startsWith('m') ? 'Muay Thai' : combatType.trim(); }
    const currentWeight = prompt(`Current weight (kg) for ${name}?`, '');
    const age = prompt(`Age for ${name}?`, '');
    const a = addAthlete({ name, gender, combatType, currentWeight, age });
    state.selectedAthlete = a.id;
    render();
  });

  const deleteBtn = root.querySelector('#delete-athlete');
  if (deleteBtn) deleteBtn.addEventListener('click', () => {
    const a = athleteById(state.selectedAthlete);
    if (!a) return;
    if (!confirm(`Delete ${a.name}'s profile? This permanently removes all their data.`)) return;
    deleteAthlete(a.id);
    const remaining = getAthletes();
    state.selectedAthlete = remaining.length ? remaining[0].id : null;
    render();
  });

  const exportBtn = root.querySelector('#export-data');
  if (exportBtn) exportBtn.addEventListener('click', () => {
    const bundle = exportData();
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = `eastside-fc-data-${bundle.exportedAt.slice(0, 10)}.json`; link.click();
    URL.revokeObjectURL(url);
  });
  const importBtn = root.querySelector('#import-data');
  const importFile = root.querySelector('#import-file');
  if (importBtn && importFile) {
    importBtn.addEventListener('click', () => importFile.click());
    importFile.addEventListener('change', () => {
      const file = importFile.files && importFile.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        let bundle; try { bundle = JSON.parse(reader.result); } catch { alert('That file could not be read as JSON.'); return; }
        const merge = confirm('Import data.\n\nOK = MERGE (keep current data, add new)\nCancel = REPLACE (overwrite all data on this device)');
        try {
          const res = importData(bundle, merge ? 'merge' : 'replace');
          state.selectedAthlete = null;
          alert(`Import complete (${res.mode}): ${res.athletes} athlete(s), ${res.checkins} check-in(s).`);
          render();
        } catch (e) { alert('Import failed: ' + e.message); }
        finally { importFile.value = ''; }
      };
      reader.readAsText(file);
    });
  }
}

/* ============================== DAILY LOG =============================== */
function dailyLog(a) {
  const prevMass = lastBodyMass(a.id);
  // Body-mass slider: a NARROW window around the last weight makes dragging far
  // less sensitive (a fighter's weight only moves a few kg). ±8 kg, step 0.5.
  // The +/- buttons still give 0.1 precision, and typing accepts any value.
  const massCenter = prevMass != null ? prevMass : 70;
  const massSlideMin = Math.max(30, Math.round((massCenter - 8) * 2) / 2);
  const massSlideMax = Math.min(150, Math.round((massCenter + 8) * 2) / 2);
  return `
  <div class="daily-log">
    <div class="daily-log-head">
      <div>
        <h1 class="daily-title">Physiological <span class="daily-title-sub">· Daily log</span></h1>
        <p class="daily-sub">BOXING · TRAIN · RECOVER · REPEAT · ${esc(a.name)}</p>
      </div>
      <button class="save-log-btn primary" type="submit" form="daily-form">Save Log</button>
    </div>

    <form id="daily-form" class="dl-grid">

      ${hydrationCard(a)}

      ${nutritionCard(a)}

      <!-- Body Mass -->
      <section class="dl-card">
        <div class="dl-card-head"><h3>Body Mass</h3><a href="#" class="hist-link" data-history="bodymass">History</a></div>
        <div class="dl-field mass-field">
          <span class="dl-field-label">Current Weight (kg)</span>
          <div class="mass-readout">
            <input type="number" step="0.1" min="30" max="150" name="body_mass_kg" id="body-mass-input" class="mass-number" placeholder="e.g. 72.5">
            <span class="mass-unit">kg</span>
          </div>
          <input type="range" min="${massSlideMin}" max="${massSlideMax}" step="0.5" id="body-mass-slider" class="mass-slider" value="${massCenter}" aria-label="Body mass in kilograms">
          <div class="mass-slide-range"><span>${massSlideMin} kg</span><span>${massSlideMax} kg</span></div>
          <div class="mass-steppers">
            <button type="button" class="mass-step" data-massdelta="-0.5">−0.5</button>
            <button type="button" class="mass-step" data-massdelta="-0.1">−0.1</button>
            <button type="button" class="mass-step" data-massdelta="0.1">+0.1</button>
            <button type="button" class="mass-step" data-massdelta="0.5">+0.5</button>
          </div>
        </div>
        <div class="dl-field-static">
          <span class="dl-field-label">Previous Weight</span>
          <span class="dl-field-value" id="prev-weight">${prevMass != null ? prevMass + ' kg' : '—'}</span>
        </div>
        <div class="dl-change-row">
          <div class="dl-change"><span class="dl-field-label">Change</span><span class="dl-change-val" id="mass-change">—</span></div>
          <div class="dl-change"><span class="dl-field-label">% Change</span><span class="dl-change-val" id="mass-change-pct">—</span></div>
        </div>
      </section>

      <!-- Sleep -->
      <section class="dl-card">
        <div class="dl-card-head"><h3>Sleep</h3><a href="#" class="hist-link" data-history="sleep">History</a></div>
        <label class="dl-field">Type of sleep
          <select name="sleep_type"><option value="Overnight">Overnight sleep</option><option value="Nap">Nap</option></select>
        </label>
        <div class="dl-two">
          <label class="dl-field">Sleep Time<div class="time-row"><input type="time" name="sleep_start" id="sleep-start"><button type="button" class="ghost sleep-now" data-target="sleep-start">now</button></div></label>
          <label class="dl-field">Wake Up<div class="time-row"><input type="time" name="sleep_end" id="sleep-end"><button type="button" class="ghost sleep-now" data-target="sleep-end">now</button></div></label>
        </div>
        <div class="sleep-or"><span class="muted small">— or enter the amount directly —</span></div>
        <div class="dl-two">
          <label class="dl-field">Hours<input type="number" min="0" max="24" step="1" id="sleep-amt-h" placeholder="e.g. 7"></label>
          <label class="dl-field">Minutes<input type="number" min="0" max="59" step="1" id="sleep-amt-m" placeholder="e.g. 30"></label>
        </div>
        <div class="dl-total-row">
          <span class="dl-field-label">Total Hours</span>
          <span class="dl-total-value" id="sleep-hours-display">—</span>
        </div>
        <input type="hidden" name="sleep_hours" id="sleep-hours">
        <input type="hidden" name="sleep_minutes" id="sleep-minutes">
        <div class="dl-card-actions">
          <button type="button" class="ghost sleep-record-btn" id="sleep-record">😴 Record sleep</button>
          <span id="sleep-record-msg" class="save-msg"></span>
        </div>
      </section>

      <div class="form-actions dl-wide">
        <button type="submit" class="primary">Save daily log</button>
        <span id="save-msg" class="save-msg"></span>
      </div>
    </form>
  </div>`;
}

/* ============================= TRAINING LOG ============================= */
function trainingLog(a) {
  return `
  <div class="daily-log">
    <div class="daily-log-head">
      <div>
        <h1 class="daily-title">Physiological <span class="daily-title-sub">· Training log</span></h1>
        <p class="daily-sub">BOXING · TRAIN · RECOVER · REPEAT · ${esc(a.name)}</p>
      </div>
      <button class="save-log-btn primary" type="submit" form="training-form">Save Log</button>
    </div>

    <form id="training-form" class="dl-grid">
      <!-- Training Load + Pain nested under Training -->
      <section class="dl-card dl-wide">
        <div class="dl-card-head"><h3>Training Load &amp; Intensity</h3><a href="#" class="hist-link" data-history="training">History</a></div>
        <div class="dl-row-fields">
          <label class="dl-field">Training Type
            <select name="intensity_level"><option value="">—</option>${INTENSITY_LEVELS.map((l) => `<option>${l}</option>`).join('')}</select>
          </label>
          <label class="dl-field">RPE (1–10)
            <select name="srpe"><option value="">—</option>${Array.from({ length: 10 }, (_, i) => i + 1).map((n) => `<option value="${n}">${n}</option>`).join('')}</select>
          </label>
        </div>

        <div class="dl-row-fields">
          <label class="dl-field">Duration (min)<input type="number" min="0" step="5" name="duration_mins" id="duration-mins" placeholder="e.g. 60"></label>
        </div>
        <p class="muted small">Tip: set your start/end times in the <strong>📅 Schedule</strong> tab — the system uses that to know when you train.</p>

        ${painInjurySection()}
      </section>

      <div class="form-actions dl-wide">
        <button type="submit" class="primary">Save training log</button>
        <span id="save-msg" class="save-msg"></span>
      </div>
    </form>
  </div>`;
}

/* ----------------------- Pain & Injury (Training log) -------------------- */
// Two clearly separated parts:
//   • Pain monitoring — WHERE it hurts (stick-man body map) + a 0–10 pain scale.
//   • Injury report   — WHEN/HOW it happened + new/recurring/ongoing.
// We report exactly what the athlete marks (e.g. "wrist pain"); we never assume
// an injury from pain alone.
function painInjurySection() {
  const view = state.pain.view;
  const picked = state.pain.region ? bodyRegion(state.pain.region) : null;
  const regions = BODY_REGIONS.filter((r) => r.view === view);
  const scale = (name) => `
    <select name="${name}"><option value="">—</option>${Array.from({ length: 11 }, (_, i) => i)
      .map((n) => `<option value="${n}">${n}${n === 0 ? ' (none)' : n === 10 ? ' (worst)' : ''}</option>`).join('')}</select>`;

  return `
    <div class="dl-subsection pain-injury">
      <div class="dl-card-head"><h4>Pain monitoring</h4><a href="#" class="hist-link" data-history="pain">History</a></div>
      <p class="muted small">Tap where it hurts, then rate the pain. We record exactly what you mark — pain in an area is reported as pain, not assumed to be an injury.</p>

      <div class="pain-map-row">
        <div class="pain-map">
          <div class="bm-toggle">
            <button type="button" class="bm-view-btn ${view === 'front' ? 'active' : ''}" data-bmview="front">Front</button>
            <button type="button" class="bm-view-btn ${view === 'back' ? 'active' : ''}" data-bmview="back">Back</button>
          </div>
          ${bodyMap(regions, { view, selected: state.pain.region, clickable: true })}
        </div>

        <div class="pain-fields">
          <div class="dl-field-static">
            <span class="dl-field-label">Selected area</span>
            <span class="dl-field-value" id="pain-region-label">${picked ? esc(picked.name) : 'None — tap the body map'}</span>
          </div>
          <input type="hidden" name="pain_region" id="pain-region" value="${picked ? esc(picked.key) : ''}">
          <label class="dl-field">Side
            <select name="pain_side" id="pain-side">
              <option value="">—</option>
              ${PAIN_SIDES.map((s) => `<option ${picked && picked.side === s ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
          </label>
          <label class="dl-field">Pain scale (0–10)${scale('pain_rest')}</label>
          <label class="dl-field">Pain time period<input type="text" name="pain_period" placeholder="e.g. 3 days"></label>
          <div class="symptom-box">
            <span class="symptom-box-title">Symptoms <span class="muted small">(select any that apply)</span></span>
            <div class="option-row">${PAIN_SYMPTOMS.map((s) => `<label class="option-pill"><input type="checkbox" name="pain_symptom" value="${esc(s)}"><span>${esc(s)}</span></label>`).join('')}</div>
          </div>
        </div>
      </div>
    </div>

    <div class="dl-subsection pain-injury">
      <div class="dl-card-head"><h4>Injury report <span class="muted small">(optional)</span></h4></div>
      <p class="muted small">Only if you think this is an injury — context about how and when it happened.</p>
      <label class="dl-field">When did it happen?
        <select name="injury_when"><option value="">—</option>${INJURY_WHEN.map((w) => `<option>${w}</option>`).join('')}</select>
      </label>
      <label class="dl-field">Description / remarks <span class="muted small">(optional)</span>
        <textarea name="pain_description" rows="2" placeholder="Example: Pain in right wrist after repeated punching during sparring."></textarea>
      </label>
      <div class="dl-field">
        <span class="dl-field-label">Is this a new or existing issue?</span>
        <div class="tag-row injury-status-row">
          ${INJURY_STATUS.map((s) => `<label class="tag injury-status"><input type="radio" name="injury_status" value="${s}">${s}</label>`).join('')}
        </div>
      </div>
      <label class="dl-field">Actions to reduce pain <span class="muted small">(optional)</span><textarea name="pain_actions" rows="2"></textarea></label>
    </div>`;
}

/* =============================== SCHEDULE =============================== */
// Weekly training timetable: 7 days × 30-min slots. Athletes tap cells to mark
// training blocks; coaches see the same grid read-only. The system reads the
// first/last marked slot of a day to know when training starts and ends.
// Athletes label each block themselves (free text). To keep distinct
// activities visually separable, each label gets a stable colour picked from a
// small palette by hashing the (lower-cased) label text.
const SCHED_PALETTE = ['sch-c1', 'sch-c2', 'sch-c3', 'sch-c4', 'sch-c5', 'sch-c6'];
function schedLabelCls(label) {
  const s = String(label || '').trim().toLowerCase();
  if (!s) return SCHED_PALETTE[0];
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return SCHED_PALETTE[h % SCHED_PALETTE.length];
}

// Reads an image File, downscales it to fit within `maxDim` px (longest side)
// and returns a compressed JPEG data URL — keeps localStorage small so the
// photo syncs and persists cleanly. Resolves to a data URL string.
function downscaleImage(file, maxDim = 1600, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read failed'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('decode failed'));
      img.onload = () => {
        let { width, height } = img;
        if (Math.max(width, height) > maxDim) {
          const s = maxDim / Math.max(width, height);
          width = Math.round(width * s); height = Math.round(height * s);
        }
        try {
          const canvas = document.createElement('canvas');
          canvas.width = width; canvas.height = height;
          canvas.getContext('2d').drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        } catch (e) { reject(e); }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// Build the Monday-anchored week for the current offset.
function schedWeek() {
  const d = new Date(Date.now() + state.schedWeekOffset * 7 * 86400000);
  const info = scheduleWeekInfo(d); // { key, label, start (Mon YYYY-MM-DD) }
  const start = new Date(info.start + 'T00:00:00Z');
  const days = SCHEDULE_DAYS.map((name, i) => {
    const dt = new Date(start.getTime() + i * 86400000);
    return { name, date: `${String(dt.getUTCDate()).padStart(2, '0')}/${String(dt.getUTCMonth() + 1).padStart(2, '0')}` };
  });
  return { info, days };
}

function scheduleView(a, readOnly) {
  const { info, days } = schedWeek();
  const sched = getScheduleWeek(a.id, info.key);

  const headRow = `<tr><th class="sch-time-col">Time</th>${days.map((d) =>
    `<th><div>${d.name}</div><div class="muted small">${d.date}</div></th>`).join('')}</tr>`;

  const rows = SCHEDULE_SLOTS.map((time) => {
    const cells = days.map((d) => {
      const slot = sched.slots[`${d.name}|${time}`];
      const filled = !!slot;
      const cls = filled ? `sch-cell filled ${schedLabelCls(slot.label)}` : 'sch-cell';
      const attrs = readOnly ? '' : `data-schedday="${d.name}" data-schedtime="${time}"`;
      const title = filled ? ` title="${esc(slot.label)}"` : '';
      return `<td class="${cls}" ${attrs}${title}>${filled ? `<span class="sch-cell-lbl">${esc(slot.label)}</span>` : ''}</td>`;
    }).join('');
    const showTime = time.endsWith(':00');
    return `<tr><td class="sch-time-col ${showTime ? '' : 'half'}">${showTime ? time : ''}</td>${cells}</tr>`;
  }).join('');

  const nav = `
    <div class="sch-nav">
      <button type="button" class="ghost" data-schedweek="-1">← Prev</button>
      <strong>${info.label} · week of ${esc(info.start)}</strong>
      <button type="button" class="ghost" data-schedweek="1">Next →</button>
      ${state.schedWeekOffset !== 0 && !readOnly ? '<button type="button" class="ghost" data-schedweek="0">This week</button>' : ''}
    </div>`;

  const tools = readOnly ? '' : `
    <div class="sch-tools">
      <span class="muted small">Tap an empty slot to name what you're doing (e.g. Boxing, Run, Rest). Tap a filled slot to edit or clear it.</span>
      <div class="sch-tools-btns">
        <button type="button" class="ghost sch-photo" data-schedphoto="1">📷 ${sched.photo ? 'Change photo' : 'Add schedule photo'}</button>
        <input type="file" accept="image/*" id="sched-photo-file" hidden>
        <button type="button" class="ghost sch-clear" data-schedclear="1">Clear week</button>
      </div>
    </div>
    ${schedImportPanel()}`;

  // Reference photo the athlete attached for this week (shown to the coach too).
  const photoBlock = schedPhotoBlock(sched.photo, readOnly);

  return `
  <div class="daily-log">
    <div class="daily-log-head">
      <div>
        <h1 class="daily-title">Training Schedule</h1>
        <p class="daily-sub">BOXING · TRAIN · RECOVER · REPEAT · ${esc(a.name)}</p>
      </div>
    </div>
    ${nav}
    ${tools}
    ${photoBlock}
    <div class="sch-wrap">
      <table class="sch-table">${headRow}${rows}</table>
    </div>
    <p class="muted small">${readOnly ? 'Read-only view of the athlete’s schedule.' : 'Your coach can see this schedule and any photo you add. Add a photo of your schedule, then fill in the slots using it as a reference.'}</p>
  </div>`;
}

// Renders the attached reference photo (or nothing). On the athlete side a
// "Remove photo" button is shown; coaches get a read-only image. Clicking the
// image opens it full-size in a new tab.
function schedPhotoBlock(photo, readOnly) {
  if (!photo) return '';
  return `
    <div class="sch-photo-ref">
      <div class="sch-photo-ref-head">
        <span class="muted small">📷 Your schedule photo (reference)</span>
        ${readOnly ? '' : '<button type="button" class="link-btn" data-schedphotoremove="1">Remove photo</button>'}
      </div>
      <a href="${photo}" target="_blank" rel="noopener" title="Open full size">
        <img class="sch-photo-img" src="${photo}" alt="Schedule photo">
      </a>
    </div>`;
}

// The photo-import status/preview panel (busy spinner, error, or a confirmable
// preview of the blocks the reader found). Returns '' when idle.
function schedImportPanel() {
  const imp = state.schedImport;
  if (imp.busy) {
    return `<div class="sch-import"><p class="muted">📷 Reading your schedule photo… this can take a few seconds.</p></div>`;
  }
  if (imp.error) {
    return `<div class="sch-import err"><p>⚠️ ${esc(imp.error)}</p>
      <button type="button" class="ghost" data-schedimportclose="1">Dismiss</button></div>`;
  }
  if (imp.preview && imp.preview.length) {
    const rows = imp.preview.map((b, i) => `
      <tr>
        <td>${esc(b.day)}</td>
        <td>${esc(b.startTime)}${b.endTime ? '–' + esc(b.endTime) : ''}</td>
        <td>${esc(b.label)}</td>
        <td><button type="button" class="link-btn" data-schedimportdrop="${i}" title="Remove this block">✕</button></td>
      </tr>`).join('');
    return `<div class="sch-import">
      <p><strong>Found ${imp.preview.length} block(s).</strong> Check them, then apply. Nothing is saved until you press Apply.</p>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Day</th><th>Time</th><th>What</th><th></th></tr></thead>
        <tbody>${rows}</tbody></table></div>
      <label class="sch-import-replace"><input type="checkbox" id="sched-import-replace"> Replace everything in this week (otherwise merge)</label>
      <div class="sch-import-actions">
        <button type="button" class="primary" data-schedimportapply="1">Apply to this week</button>
        <button type="button" class="ghost" data-schedimportclose="1">Cancel</button>
      </div>
    </div>`;
  }
  if (imp.preview && imp.preview.length === 0) {
    return `<div class="sch-import err"><p>Couldn't find any schedule blocks in that photo. Try a clearer, straight-on picture.</p>
      <button type="button" class="ghost" data-schedimportclose="1">Dismiss</button></div>`;
  }
  return '';
}

function bindSchedule(a) {
  const { info } = schedWeek();
  // Week navigation.
  root.querySelectorAll('[data-schedweek]').forEach((b) => b.addEventListener('click', () => {
    const v = b.dataset.schedweek;
    state.schedWeekOffset = v === '0' ? 0 : state.schedWeekOffset + Number(v);
    render();
  }));
  // Tap a cell: empty → prompt for a label; filled → prompt to edit (empty clears).
  root.querySelectorAll('[data-schedday]').forEach((td) => td.addEventListener('click', () => {
    const day = td.dataset.schedday, time = td.dataset.schedtime;
    const cur = getScheduleWeek(a.id, info.key).slots[`${day}|${time}`];
    const label = prompt(
      cur ? `Edit this block (clear the text to remove it):` : `What are you doing ${day} at ${time}?`,
      cur ? cur.label : '');
    if (label === null) return; // cancelled
    setScheduleSlot(a.id, info.key, day, time, label.trim()); // '' clears
    render();
  }));
  // Clear week.
  const clr = root.querySelector('[data-schedclear]');
  if (clr) clr.addEventListener('click', () => {
    if (confirm('Clear the whole schedule for this week?')) { clearScheduleWeek(a.id, info.key); render(); }
  });

  // --- Add schedule photo ---
  // The athlete attaches a photo of their schedule. It's downscaled and stored
  // as a reference next to the grid (the coach sees it too). If the optional
  // AI reader is configured, we ALSO offer to auto-fill the timetable from it;
  // otherwise the photo is simply saved for manual entry (no backend needed).
  const photoBtn = root.querySelector('[data-schedphoto]');
  const photoFile = root.querySelector('#sched-photo-file');
  if (photoBtn && photoFile) {
    photoBtn.addEventListener('click', () => photoFile.click());
    photoFile.addEventListener('change', async () => {
      const file = photoFile.files && photoFile.files[0];
      if (!file) return;
      if (!/^image\//.test(file.type)) { alert('Please choose an image file.'); return; }
      state.schedImport = { busy: true, error: null, preview: null };
      render();
      let dataUrl;
      try {
        dataUrl = await downscaleImage(file, 1600, 0.82);
        setSchedulePhoto(a.id, info.key, dataUrl);
      } catch (e) {
        state.schedImport = { busy: false, error: 'Could not read that image. Try another photo.', preview: null };
        render();
        return;
      }
      // If the AI reader is set up, auto-fill the timetable from the saved
      // photo (the athlete then reviews the preview and presses Apply).
      if (visionImportConfigured()) {
        try {
          const blocks = await parseScheduleImage(file, { days: SCHEDULE_DAYS, slots: SCHEDULE_SLOTS });
          // preview may be an empty array → schedImportPanel shows the
          // "couldn't find any blocks" message; a non-empty array shows the
          // confirmable list. Either way the photo is already saved.
          state.schedImport = { busy: false, error: null, preview: blocks };
        } catch (e) {
          // Reading failed (network/function error). Keep the saved photo and
          // tell the athlete so they know to fill it in manually.
          state.schedImport = { busy: false, preview: null,
            error: `Saved your photo, but couldn't read it automatically (${e.message || 'reader error'}). You can still fill in the slots using the photo as a reference.` };
        }
      } else {
        state.schedImport = { busy: false, error: null, preview: null };
      }
      render();
    });
  }
  // Remove the attached photo.
  const photoRemove = root.querySelector('[data-schedphotoremove]');
  if (photoRemove) photoRemove.addEventListener('click', () => {
    if (confirm('Remove the schedule photo for this week?')) { setSchedulePhoto(a.id, info.key, null); render(); }
  });
  // Drop a single previewed block.
  root.querySelectorAll('[data-schedimportdrop]').forEach((b) => b.addEventListener('click', () => {
    const i = Number(b.dataset.schedimportdrop);
    if (state.schedImport.preview) {
      state.schedImport.preview = state.schedImport.preview.filter((_, idx) => idx !== i);
      render();
    }
  }));
  // Apply previewed blocks to the current week.
  const applyBtn = root.querySelector('[data-schedimportapply]');
  if (applyBtn) applyBtn.addEventListener('click', () => {
    const replace = !!root.querySelector('#sched-import-replace')?.checked;
    const n = applyScheduleBlocks(a.id, info.key, state.schedImport.preview || [], replace);
    state.schedImport = { busy: false, error: null, preview: null };
    render();
    alert(n > 0 ? `Added ${n} slot(s) to this week's schedule.` : 'Nothing was added (no recognisable blocks).');
  });
  // Close/cancel the import panel.
  const closeBtn = root.querySelector('[data-schedimportclose]');
  if (closeBtn) closeBtn.addEventListener('click', () => {
    state.schedImport = { busy: false, error: null, preview: null };
    render();
  });
}

/* ============================== MENTAL LOG ============================== */
function questionnaireBlock(q) {
  // A scale is "worded" when its options carry meaningful text (RESTQ, POMS);
  // numeric scales (TSCI 1–9, SMS-II 1–7) instead show end-anchors.
  const worded = q.scaleResponses.some((r) => r.label && r.label !== String(r.v));
  const scaleLegend = worded
    ? q.scaleResponses.map((r) => `${r.v} = ${r.label}`).join('  ·  ')
    : `${q.min} = ${q.anchors ? q.anchors.low : 'low'}  …  ${q.max} = ${q.anchors ? q.anchors.high : 'high'}`;
  let body = '';

  // Each response option shows BOTH the number and its word so the scale is
  // obvious at a glance (no hover needed). Numeric scales show the number with
  // the end-anchor words printed beneath the row.
  const renderItem = (label, id) => `
    <div class="q-item">
      <span class="q-text">${esc(label)}</span>
      <div class="q-answer">
        <div class="q-scale ${worded ? 'worded' : 'numeric'}">
          ${q.scaleResponses.map((r) => `
            <label class="q-opt" title="${esc(r.label)}">
              <input type="radio" name="${id}" value="${r.v}" required>
              <span class="q-opt-num">${r.v}</span>
              ${worded ? `<span class="q-opt-word">${esc(r.label)}</span>` : ''}
            </label>`).join('')}
        </div>
        ${worded ? '' : `<div class="q-anchors"><span>${esc(q.anchors ? q.anchors.low : 'low')}</span><span>${esc(q.anchors ? q.anchors.high : 'high')}</span></div>`}
      </div>
    </div>`;

  if (q.key === 'restq') {
    body = q.scales.map((sc) => `
      <div class="q-group">
        <h4 class="q-group-title ${sc.group === 'stress' ? 'stress' : 'recovery'}">${esc(sc.name)}
          <span class="pill ${sc.group === 'stress' ? 'warn' : 'ok'}">${sc.group}</span></h4>
        ${sc.items.map((t, i) => renderItem(t, itemId('restq', sc.key, i))).join('')}
      </div>`).join('');
  } else if (q.key === 'poms') {
    body = `<p class="q-prompt">Rate how you feel right now.</p>` + q.subscales.map((sub) => `
      <div class="q-group">
        <h4 class="q-group-title ${sub.polarity === 'positive' ? 'recovery' : 'stress'}">${esc(sub.name)}</h4>
        ${sub.items.map((t, i) => renderItem(t, itemId('poms', sub.key, i))).join('')}
      </div>`).join('');
  } else if (q.key === 'tsci') {
    body = `<p class="q-prompt">${esc(q.prompt)}</p>` +
      q.items.map((t, i) => renderItem(t, itemId('tsci', 'item', i))).join('');
  } else if (q.key === 'sms') {
    body = `<p class="q-prompt">${esc(q.prompt)}</p>` + q.subscales.map((sub) => `
      <div class="q-group">
        <h4 class="q-group-title ${sub.raiWeight > 0 ? 'recovery' : 'stress'}">${esc(sub.name)}</h4>
        ${sub.items.map((t, i) => renderItem(t, itemId('sms', sub.key, i))).join('')}
      </div>`).join('');
  }

  return `
    <details class="q-card" ${q.key === 'restq' ? 'open' : ''}>
      <summary><span class="q-title">${esc(q.title)}</span></summary>
      <div class="q-scale-legend"><span class="legend-tag">Scale</span> ${esc(scaleLegend)}</div>
      ${body}
    </details>`;
}

function mentalLog(a) {
  const prior = mentalLogsForAthlete(a.id);
  const priorRows = prior.slice().reverse().slice(0, 8).map((m) => {
    const done = Object.keys(QUESTIONNAIRES).filter((k) => m.responses && m.responses[k] && Object.keys(m.responses[k]).length);
    return `<tr><td>${esc(formatSgt(m.timestampUtc))}</td><td>${done.map((k) => `<span class="pill">${QUESTIONNAIRES[k].shortTitle}</span>`).join(' ') || '—'}</td></tr>`;
  }).join('');

  return `
  <section class="panel">
    <div class="panel-head"><h2>🧠 Mental log <span class="muted small">· ${esc(a.name)}</span></h2></div>
    <div class="sync-note">
      ℹ️ Answer any or all of the four questionnaires, then save. Each submission is auto-timestamped (SGT) and the coach dashboard shows the scored results.
      <br><span class="muted small">Note: item wording below is representative; replace with the official licensed instrument text before real use.</span>
    </div>
    <form id="mental-form">
      ${Object.values(QUESTIONNAIRES).map(questionnaireBlock).join('')}
      <div class="form-actions">
        <button type="submit" class="primary">Save mental log</button>
        <span id="save-msg" class="save-msg"></span>
      </div>
    </form>
  </section>

  <section class="panel">
    <h3>🕒 Recent mental logs</h3>
    ${prior.length ? `<div class="table-wrap"><table class="data-table" style="max-width:520px">
      <thead><tr><th>Time (SGT)</th><th>Questionnaires completed</th></tr></thead>
      <tbody>${priorRows}</tbody></table></div>` : '<p class="muted">No mental logs yet.</p>'}
  </section>`;
}

/* ---------------------------- Shared tables ----------------------------- */
function bodyMassLogTable(checkins) {
  const list = checkins.filter((c) => c.body_mass_kg != null).slice().reverse();
  if (!list.length) return '<p class="muted">No body-mass recordings yet.</p>';
  const rows = list.map((c, i) => {
    const prev = list[i + 1];
    const delta = prev && prev.body_mass_kg != null ? c.body_mass_kg - prev.body_mass_kg : null;
    const deltaStr = delta == null ? '—' : (delta === 0 ? '±0' : (delta > 0 ? '+' : '') + delta.toFixed(1)) + ' kg';
    return `<tr><td>${esc(formatSgt(c.timestampUtc))}</td><td>${c.body_mass_kg} kg</td><td class="${delta != null && delta < 0 ? 'cell-yellow' : ''}">${deltaStr}</td></tr>`;
  }).join('');
  return `<div class="table-wrap"><table class="data-table"><thead><tr><th>Time (SGT)</th><th>Body mass</th><th>Δ vs prev</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

/* --------------------------- Nutrition card ----------------------------- */
// kcal with a thousands separator, e.g. 2,000.
function kcalFmt(n) { return Math.round(Number(n) || 0).toLocaleString('en-US'); }

// A proximity colour for calories: muted/amber when far below the goal, turning
// GREENER as it approaches the goal, then RED once it goes over. Returns a CSS
// colour string. ratio = consumed / target.
function calorieColor(consumed, target) {
  if (!target) return 'var(--muted)';
  const ratio = consumed / target;
  if (ratio > 1) return 'var(--red)';            // over the goal → red
  // 0 → amber/orange, approaching 1 → green. Interpolate hue 35°(amber) → 140°(green).
  const t = Math.max(0, Math.min(1, ratio));
  const hue = Math.round(35 + t * (140 - 35));   // 35 (amber) … 140 (green)
  const light = 55;
  return `hsl(${hue} 70% ${light}%)`;
}

// Classify how today's logged kcal compares to the target, returning a label
// + colour class for the status pill.
function calorieBalance(logged, target) {
  if (!target) return { label: 'No target set', cls: 'muted', diff: null, pct: null };
  const diff = logged - target;                 // negative = deficit
  const pct = Math.round((logged / target) * 100);
  if (diff > 0) return { label: `Over goal (${pct}%)`, cls: 'red', diff, pct };
  if (diff >= -100) return { label: `On goal (${pct}%)`, cls: 'green', diff, pct };
  if (diff >= -500) return { label: `Approaching (${pct}%)`, cls: 'yellow', diff, pct };
  return { label: `Below goal (${pct}%)`, cls: 'yellow', diff, pct };
}

function nutritionCard(a) {
  const today = getNutritionToday(a.id);
  const foodTotal = nutritionFoodKcalToday(a.id);   // from the food log only
  const manual = today.manual || 0;                 // quick-entry (slider/number)
  const consumed = foodTotal + manual;              // TOTAL consumed = food + manual
  // Training-load-based recommended goal for today (boxer kcal/kg guidelines).
  const info = calorieTargetInfo(a);
  const recommended = info.recommended;
  // Athlete's own override wins; otherwise use the training-based recommendation.
  const target = today.target != null ? today.target : recommended;
  const usingOverride = today.target != null && today.target !== recommended;
  const bal = calorieBalance(consumed, target);
  const pctOfGoal = target ? Math.round((consumed / target) * 100) : 0;
  // Proximity colour for the slider: amber far below → green near goal → red over.
  const calColor = calorieColor(consumed, target);
  // Slider spans 0 → comfortably above the recommended range / what's consumed.
  const SLIDER_MAX = Math.max(4500, Math.ceil((Math.max(info.rangeHi || 0, consumed) + 1000) / 500) * 500);

  const { show, portion, selectedFood, search } = state.nutri;

  // Filtered SG food database (search by name). Keep original indices so the
  // picked item is stable regardless of the current filter.
  const q = (search || '').trim().toLowerCase();
  const filtered = HPB_FOODS.map((fd, i) => ({ fd, i }))
    .filter(({ fd }) => !q || fd.name.toLowerCase().includes(q));
  const sel = HPB_FOODS[selectedFood] || HPB_FOODS[0];
  // Weigh-by-gram foods scale from per100g; others use the portion multiplier.
  const byGram = sel.per100g != null;
  const grams = byGram ? (state.nutri.grams != null ? state.nutri.grams : (sel.grams || 100)) : null;
  const selKcal = byGram ? Math.round(sel.per100g * (grams / 100)) : Math.round(sel.kcal * portion);

  const foodRows = today.foods.length
    ? today.foods.slice().reverse().map((f) => `
      <div class="food-item">
        <div class="food-item-main">
          <div class="food-item-note">${esc(f.note)}</div>
          <div class="muted small">${esc(f.label.split(' ').slice(1).join(' '))}${f.portion && f.portion !== 1 ? ` · ${f.portion}x` : ''}</div>
        </div>
        <div class="food-item-kcal">${kcalFmt(f.kcal)} kcal</div>
        <button class="food-del" type="button" data-food-del="${esc(f.id)}" title="Remove">×</button>
      </div>`).join('')
    : '<p class="muted small">No food logged yet today.</p>';

  const foodButtons = filtered.length
    ? filtered.map(({ fd, i }) => {
        const amt = fd.per100g != null ? `${fd.per100g} /100g ⚖️` : `${fd.kcal} kcal`;
        const serv = fd.per100g != null ? '⚖️ weigh by grams' : (fd.serving || '');
        return `<button type="button" class="food-db-item ${i === selectedFood ? 'sel' : ''}" data-food-pick="${i}">
          <span class="food-db-name">${esc(fd.name)}</span>
          <span class="food-db-meta">${esc(amt)}${serv ? ` · ${esc(serv)}` : ''}</span>
        </button>`;
      }).join('')
    : '<p class="muted small">No foods match your search.</p>';

  const portionBtns = [0.5, 1, 1.5, 2].map((p) =>
    `<button type="button" class="portion-btn ${p === portion ? 'sel' : ''}" data-portion="${p}">${p}x</button>`).join('');

  // Day-type chip colour: light=green, mixed=yellow, heavy=red.
  const dayCls = info.dayType === 'heavy' ? 'red' : info.dayType === 'mixed' ? 'yellow' : 'green';
  const rangeTxt = info.rangeLo != null
    ? `${kcalFmt(info.rangeLo)}–${kcalFmt(info.rangeHi)} kcal (${info.lo}–${info.hi} kcal/kg × ${info.weight} kg)`
    : `${info.lo}–${info.hi} kcal/kg — add a body weight for an exact range`;

  return `
  <section class="dl-card dl-wide nutrition-card">
    <div class="dl-card-head"><h3>🍽️ Nutrition</h3><a href="#" class="hist-link" data-history="nutrition">History</a></div>

    <!-- Training-load day type + recommended range -->
    <div class="cal-daytype">
      <span class="tier ${dayCls}">${esc(info.label)}</span>
      <span class="muted small">Recommended: ${esc(rangeTxt)}</span>
    </div>

    <!-- Calories consumed panel -->
    <div class="cal-panel">
      <div class="cal-head">
        <div><span class="cal-big">${kcalFmt(consumed)}</span> <span class="cal-unit">kcal consumed</span></div>
        <div class="cal-balance">
          <span class="tier ${bal.cls}">${esc(bal.label)}</span>
          ${bal.diff != null ? `<div class="muted small">${bal.diff > 0 ? '+' : ''}${kcalFmt(bal.diff)} kcal vs goal</div>` : ''}
        </div>
      </div>

      <!-- Big, obvious GOAL display -->
      <div class="cal-goal-banner">
        <span class="cal-goal-banner-label">🎯 Daily goal</span>
        <span class="cal-goal-banner-value">${kcalFmt(target)}<span class="cal-goal-banner-unit"> kcal</span></span>
        ${usingOverride ? '<span class="tier small" style="background:rgba(78,161,255,.15);color:var(--blue)">custom</span>' : ''}
      </div>

      <!-- Simple % of goal — colour goes greener toward the goal, red over. -->
      <div class="cal-pct" style="color:${calorieColor(consumed, target)}">${pctOfGoal}% of goal</div>

      <!-- Total consumed = logged meals + quick-entry. Drag the slider or type
           a total; it can't go BELOW the logged-meal total, so it never
           subtracts meals. The slider colours amber→green→red by proximity. -->
      <label class="cal-slider-label" for="cal-slider">Total calories consumed <span class="muted small">(logged meals + quick-entry — drag or type to add)</span></label>
      <div class="cal-slider-row">
        <input type="range" class="cal-slider" id="cal-slider" min="0" max="${SLIDER_MAX}" step="100" value="${Math.min(SLIDER_MAX, consumed)}" data-food-floor="${foodTotal}" style="accent-color:${calColor}" aria-label="Total calories consumed">
        <input type="number" class="cal-manual-num" id="cal-manual-num" min="${foodTotal}" step="10" value="${consumed || ''}" placeholder="0" data-food-floor="${foodTotal}" aria-label="Total calories consumed">
        <span class="muted small">kcal</span>
      </div>
      <div class="cal-breakdown muted small">Logged meals: ${kcalFmt(foodTotal)} kcal${foodTotal > 0 ? ' (minimum — can’t go below this)' : ''} · Quick-entry: +${kcalFmt(manual)} kcal · <strong>Total: ${kcalFmt(consumed)} kcal</strong></div>

      <!-- Change the goal (editable), separate from consumed -->
      <div class="cal-target-row">
        <div class="cal-goal-edit">
          <label class="cal-goal-label" for="cal-target-num">Change goal</label>
          <input type="number" class="cal-target-num" id="cal-target-num" min="0" step="50" value="${target}" aria-label="Daily calorie goal">
          <span class="muted small">kcal</span>
          <button type="button" class="ghost cal-goal-reset" id="cal-goal-reset" title="Reset to the training-load recommendation">↺ Recommended</button>
        </div>
      </div>
    </div>

    <button type="button" class="ghost nutri-toggle" id="nutri-toggle">${show ? 'Hide' : 'Show'} Food Log &amp; HPB Estimator</button>

    ${show ? `
    <div class="nutri-cols">
      <!-- Daily Food Log -->
      <div class="nutri-col">
        <div class="nutri-col-head"><h4>Daily Food Log</h4><span class="muted small">${today.foods.length} item${today.foods.length === 1 ? '' : 's'} logged</span></div>
        <div class="food-add-row">
          <input type="text" id="food-note" placeholder="Meal note" class="food-note-input">
          <input type="number" id="food-kcal" placeholder="kcal" min="0" step="10" class="food-kcal-input">
          <button type="button" class="ghost" id="food-add">Add</button>
        </div>
        <div class="food-list">${foodRows}</div>
        <div class="food-sum-row">
          <span class="muted small">Food log sum: ${kcalFmt(foodTotal)} kcal</span>
        </div>
      </div>

      <!-- HPB Calorie Estimator -->
      <div class="nutri-col">
        <div class="nutri-col-head"><h4>HPB Calorie Estimator</h4><span class="muted small">SG Food Database</span></div>
        <input type="text" id="food-search" class="food-search" placeholder="🔍 Search foods (e.g. rice, chicken, laksa)" value="${esc(search || '')}">
        <div class="muted small">⚖️ items are weighed by grams; others use a portion multiplier.</div>
        <div class="food-db">${foodButtons}</div>
        ${byGram
          ? `<div class="portion-row grams-row">
               <label class="dl-field-label" for="food-grams">Weight (g)</label>
               <div class="grams-input">
                 <button type="button" class="portion-btn grams-step" data-grams-step="-25">−25</button>
                 <input type="number" id="food-grams" min="0" step="10" value="${grams}">
                 <button type="button" class="portion-btn grams-step" data-grams-step="25">+25</button>
                 <span class="muted small">g = ${kcalFmt(sel.per100g)}/100g</span>
               </div>
             </div>`
          : `<div class="portion-row"><span class="dl-field-label">Portion multiplier</span><div class="portion-btns">${portionBtns}</div></div>`}
        <div class="food-sel-preview">${esc(sel.name)} ${byGram ? `· ${grams} g` : `· ${portion}x${sel.serving ? ` (${esc(sel.serving)})` : ''}`} <strong>+${kcalFmt(selKcal)} kcal</strong></div>
        <button type="button" class="primary food-estimate-add" id="food-estimate-add">Add to Food Log</button>
      </div>
    </div>` : ''}
  </section>`;
}

/* --------------------------- Hydration card ----------------------------- */
function hydrationCard(a) {
  const bottleMl = a.bottleMl || DEFAULT_BOTTLE_ML;
  const g = hydrationGoalMl(a, exerciseMinutesToday(a.id));
  const goal = g.total;
  const today = getHydrationToday(a.id);
  const pct = goal > 0 ? Math.min(100, Math.round((today.ml / goal) * 100)) : 0;
  const barCls = pct >= 100 ? 'full' : pct >= 50 ? 'ok' : 'low';
  const litres = (n) => (n / 1000).toFixed(1) + ' L';
  return `
  <section class="dl-card">
    <div class="dl-card-head"><h3>Hydration</h3><a href="#" class="hist-link" data-history="hydration">History</a></div>
    <div class="hydration-bar"><div class="hydration-fill ${barCls}" style="width:${pct}%"></div></div>
    <div class="hydration-summary"><span class="muted small">Consumed / Goal</span><strong>${litres(today.ml)} / ${litres(goal)}</strong></div>
    <div class="hydration-controls">
      <label class="dl-field bottle-cap">Bottle Capacity<input type="number" id="bottle-ml" min="50" step="50" value="${bottleMl}"> <span class="muted small">ml</span></label>
      <button class="bottle-btn primary" id="bottle-add" type="button" title="Tap each time you finish a bottle (+${bottleMl} ml)">🍶 +1 bottle</button>
    </div>
    <div class="hydration-meta">
      <span>${today.taps} bottle${today.taps === 1 ? '' : 's'} today</span>
      <button class="link-del" id="bottle-remove" type="button" ${today.taps === 0 ? 'disabled' : ''}>undo last</button>
      ${today.ml >= goal ? '<span class="pill ok">🎯 Goal reached!</span>' : ''}
    </div>
  </section>`;
}

/* ------------------------------ History modals --------------------------- */
function historyModal(title, subtitle, bodyHtml) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal history-modal" role="dialog" aria-label="${esc(title)}">
      <div class="modal-head">
        <div><h2>${esc(title)}</h2><p class="daily-sub">${esc(subtitle)}</p></div>
        <button class="modal-close" aria-label="Close">✕</button>
      </div>
      ${bodyHtml}
    </div>`;
  const close = () => overlay.remove();
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  overlay.querySelector('.modal-close').addEventListener('click', close);
  document.addEventListener('keydown', function onEsc(e) {
    if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onEsc); }
  });
  document.body.appendChild(overlay);
}

function summaryCards(cards) {
  return `<div class="hist-summary">${cards.map((c) =>
    `<div class="hist-stat"><span class="hist-stat-k">${esc(c.k)}</span><span class="hist-stat-v ${c.cls || ''}">${c.v}</span></div>`).join('')}</div>`;
}

function last7Days() {
  const out = [];
  const now = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400000);
    const dd = sgtDay(d.toISOString());
    out.push({ key: dd, label: dd.slice(5), day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(dd + 'T00:00:00Z').getUTCDay()] });
  }
  return out;
}

function sleepLogTable(nights) {
  if (!nights.length) return '<p class="muted">No overnight sleep logged yet.</p>';
  const rows = nights.slice().reverse().map((c) => `<tr>
    <td>${esc(formatSgt(c.timestampUtc))}</td>
    <td>${c.sleep_start && c.sleep_end ? esc(c.sleep_start + '–' + c.sleep_end) : '—'}</td>
    <td>${c.sleep_minutes != null ? formatHoursMinutes(c.sleep_minutes) : (c.sleep_hours != null ? c.sleep_hours + ' h' : '—')}</td>
    <td>${c.sleep_hours > 10 ? '<span class="pill warn">over 10h</span>' : c.sleep_hours < 7 ? '<span class="pill warn">under 7h</span>' : '<span class="pill ok">7–10h ✓</span>'}</td>
  </tr>`).join('');
  return `<div class="table-wrap"><table class="data-table"><thead><tr><th>Time (SGT)</th><th>Window</th><th>Duration</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function napLogTable(checkins) {
  const list = checkins.filter((c) => c.sleep_type === 'Nap' && c.sleep_minutes != null).slice().reverse();
  if (!list.length) return '<p class="muted">No naps logged yet.</p>';
  const rows = list.map((c) => {
    const m = c.sleep_minutes;
    const note = m > 90 ? '<span class="cell-red">over 90m</span>' : m < 20 ? '<span class="cell-yellow">under 20m</span>' : '<span class="pill ok">20–90m ✓</span>';
    return `<tr><td>${esc(formatSgt(c.timestampUtc))}</td><td class="${m > 90 ? 'cell-red' : ''}">${formatHoursMinutes(m)}</td><td>${note}</td></tr>`;
  }).join('');
  return `<div class="table-wrap"><table class="data-table"><thead><tr><th>Time (SGT)</th><th>Duration</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function openHistory(kind, a) {
  const checkins = checkinsForAthlete(a.id);
  const sub = 'BOXING · TRACK · RECOVER · REPEAT';

  if (kind === 'hydration') {
    const days = last7Days();
    const series = days.map((d) => ({ label: d.label, day: d.day, ml: hydrationMlForDay(a.id, d.key) }));
    const goal = hydrationGoalMl(a, 0).total;
    const total = series.reduce((s, x) => s + x.ml, 0);
    const avgMl = series.length ? total / series.length : 0;
    const reached = series.filter((x) => x.ml >= goal).length;
    const body = `
      ${summaryCards([
        { k: 'Total Consumed', v: (total / 1000).toFixed(1) + ' L' },
        { k: 'Daily Goal', v: (goal / 1000).toFixed(1) + ' L', cls: 'accent' },
        { k: 'Avg Daily Intake', v: (avgMl / 1000).toFixed(2) + ' L' },
        { k: 'Goal Reached', v: reached + (reached === 1 ? ' Day' : ' Days'), cls: 'green' },
      ])}
      <div class="hist-chart">${hydrationWeekChart(series, goal)}</div>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Day</th><th>Consumed</th><th>Status</th></tr></thead>
        <tbody>${series.slice().reverse().map((x) => `<tr><td>${x.label}</td><td>${x.day}</td><td>${(x.ml / 1000).toFixed(1)} L</td>
          <td>${x.ml >= goal ? '<span class="pill ok">Goal reached</span>' : '<span class="pill warn">Under goal</span>'}</td></tr>`).join('')}</tbody></table></div>`;
    return historyModal('Hydration History', sub, body);
  }

  if (kind === 'sleep') {
    const nights = checkins.filter((c) => c.sleep_type !== 'Nap' && c.sleep_hours != null);
    const series = nights.slice(-7).map((c) => ({ label: sgtDay(c.timestampUtc).slice(5), hours: c.sleep_hours }));
    const avgH = nights.length ? Math.round(nights.reduce((s, c) => s + c.sleep_hours, 0) / nights.length * 10) / 10 : 0;
    const inBand = nights.filter((c) => c.sleep_hours >= 7 && c.sleep_hours <= 10).length;
    const body = `
      ${summaryCards([
        { k: 'Avg Overnight', v: avgH + ' h' },
        { k: 'Recommended', v: '7–10 h', cls: 'accent' },
        { k: 'Nights 7–10 h', v: inBand + (inBand === 1 ? ' night' : ' nights'), cls: 'green' },
        { k: 'Naps logged', v: checkins.filter((c) => c.sleep_type === 'Nap').length },
      ])}
      <div class="hist-chart">${sleepChart(series)}</div>
      <h3 class="hist-h3">Overnight sleep log</h3>${sleepLogTable(nights)}
      <h3 class="hist-h3">💤 Nap log</h3>${napLogTable(checkins)}`;
    return historyModal('Sleep History', sub, body);
  }

  if (kind === 'bodymass') return openBodyMass(a);

  if (kind === 'nutrition') {
    const series = calorieWeekSeries(a);
    const days = series.filter((d) => d.logged > 0);
    const avgLogged = days.length ? Math.round(days.reduce((s, d) => s + d.logged, 0) / days.length) : 0;
    const onTarget = series.filter((d) => d.logged > 0 && Math.abs(d.logged - d.target) <= 150).length;
    const info = calorieTargetInfo(a);
    const body = `
      ${summaryCards([
        { k: "Today's day type", v: esc(info.label.split(' / ')[0]), cls: 'accent' },
        { k: 'Recommended today', v: kcalFmt(info.recommended) + ' kcal', cls: 'green' },
        { k: 'Avg logged (7d)', v: avgLogged ? kcalFmt(avgLogged) + ' kcal' : '—' },
        { k: 'Days on target', v: onTarget + (onTarget === 1 ? ' day' : ' days') },
      ])}
      <div class="hist-chart">${calorieWeekChart(series)}</div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Date</th><th>Logged</th><th>Target</th><th>Balance</th></tr></thead>
        <tbody>${series.slice().reverse().map((d) => {
          const diff = d.logged - d.target;
          const cls = d.logged === 0 ? '' : Math.abs(diff) <= 150 ? 'cell-up' : diff < 0 ? 'cell-yellow' : 'cell-red';
          return `<tr><td>${esc(d.label)}</td><td>${d.logged ? kcalFmt(d.logged) + ' kcal' : '—'}</td>
            <td>${kcalFmt(d.target)} kcal</td>
            <td class="${cls}">${d.logged ? (diff > 0 ? '+' : '') + kcalFmt(diff) + ' kcal' : '—'}</td></tr>`;
        }).join('')}</tbody></table></div>`;
    return historyModal('Nutrition History', sub, body);
  }

  if (kind === 'training') {
    const list = checkins.filter((c) => c.intensity_level || c.srpe != null || c.duration_mins != null);

    // Weekly volume & frequency, grouped by ISO week (SGT).
    //   Frequency = sessions logged that week; Volume = sum of workload (sRPE×min).
    const weeks = new Map();
    list.forEach((c) => {
      const w = sgtWeek(c.timestampUtc);
      if (!weeks.has(w.key)) weeks.set(w.key, { key: w.key, start: w.start, sessions: 0, volume: 0, minutes: 0, rpeSum: 0, rpeN: 0 });
      const wk = weeks.get(w.key);
      wk.sessions += 1;
      if (c.workload != null) wk.volume += c.workload;
      if (c.duration_mins != null) wk.minutes += c.duration_mins;
      if (c.srpe != null) { wk.rpeSum += c.srpe; wk.rpeN += 1; }
    });
    const weekList = [...weeks.values()].sort((a, b) => (a.key < b.key ? 1 : -1)); // newest first
    const avgSessions = weekList.length ? weekList.reduce((s, w) => s + w.sessions, 0) / weekList.length : 0;
    const avgVolume = weekList.length ? weekList.reduce((s, w) => s + w.volume, 0) / weekList.length : 0;

    const weeklyTable = weekList.length ? `
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Week of</th><th>Frequency</th><th>Volume (sRPE×min)</th><th>Total minutes</th><th>Avg RPE</th></tr></thead>
        <tbody>${weekList.map((w) => `<tr>
          <td>${esc(w.start)}</td>
          <td>${w.sessions} session${w.sessions === 1 ? '' : 's'}</td>
          <td>${w.volume}</td>
          <td>${w.minutes} min</td>
          <td>${w.rpeN ? (w.rpeSum / w.rpeN).toFixed(1) : '—'}</td>
        </tr>`).join('')}</tbody></table></div>`
      : '<p class="muted">No sessions logged yet.</p>';

    const body = `
      ${summaryCards([
        { k: 'Weeks tracked', v: weekList.length },
        { k: 'Avg sessions / week', v: avgSessions.toFixed(1), cls: 'accent' },
        { k: 'Avg volume / week', v: Math.round(avgVolume) + ' (sRPE×min)' },
        { k: 'Total sessions', v: list.length, cls: 'green' },
      ])}
      <h3 class="hist-h3">Weekly Volume &amp; Frequency <span class="muted small">· per ISO week (SGT)</span></h3>
      ${weeklyTable}
      <h3 class="hist-h3">Session History <span class="muted small">· RPE 1–10</span></h3>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Training Type</th><th>RPE</th><th>Duration</th><th>Workload</th></tr></thead>
        <tbody>${list.length ? list.slice().reverse().map((c) => `<tr>
          <td>${esc(formatSgt(c.timestampUtc))}</td><td>${esc(c.intensity_level || '—')}</td><td>${c.srpe ?? '—'}</td>
          <td>${c.duration_mins != null ? c.duration_mins + ' min' : '—'}</td><td>${c.workload != null ? c.workload : '—'}</td></tr>`).join('')
          : '<tr><td colspan="5" class="muted">No sessions logged yet.</td></tr>'}</tbody></table></div>`;
    return historyModal('Training History', sub, body);
  }

  if (kind === 'pain') {
    const list = checkins.filter((c) => c.pain_region || c.pain_score != null || (c.pain_symptoms && c.pain_symptoms.length) || c.pain_location);
    const painOf = (c) => ((c.pain_rest != null || c.pain_move != null) ? Math.max(c.pain_rest ?? 0, c.pain_move ?? 0) : (c.pain_score ?? null));
    const body = `
      <h3 class="hist-h3">Pain &amp; Injury History</h3>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Area</th><th>Pain</th><th>Symptoms</th><th>Injury</th></tr></thead>
        <tbody>${list.length ? list.slice().reverse().map((c) => { const lvl = painOf(c); return `<tr>
          <td>${esc(formatSgt(c.timestampUtc))}</td>
          <td>${esc((c.pain_region ? regionLabel(c.pain_region) : c.pain_location) || '—')}</td>
          <td class="${(lvl ?? 0) >= 6 ? 'cell-red' : ''}">${lvl ?? '—'}</td>
          <td>${(c.pain_symptoms || []).map((s) => `<span class="pill">${esc(s)}</span>`).join(' ') || '—'}</td>
          <td>${c.injury_status ? `<span class="pill">${esc(c.injury_status)}</span>` : ''}${c.injury_when ? ` <span class="muted small">${esc(c.injury_when)}</span>` : (c.injury_status ? '' : '—')}</td></tr>`; }).join('')
          : '<tr><td colspan="5" class="muted">No pain entries yet.</td></tr>'}</tbody></table></div>`;
    return historyModal('Pain & Injury History', sub, body);
  }
}

/* ----------------------- Body Mass full view (sketch) -------------------- */
// A nicer-looking date like "Today · 6 Nov 2026" / "6 Nov 2026".
function prettyMassDate(utcIso) {
  const day = sgtDay(utcIso);                 // YYYY-MM-DD in SGT
  const [y, m, d] = day.split('-').map(Number);
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const text = `${d} ${MONTHS[m - 1]} ${y}`;
  const isToday = day === sgtDay(new Date().toISOString());
  return isToday ? `Today · ${text}` : text;
}

// Recent-records table with a goal-aware status per row (matches the sketch's
// "Goals" column: on track / maintained / etc.).
function bodyMassRecords(a, list) {
  if (!list.length) return '<p class="muted">No body-mass recordings yet.</p>';
  const goal = getMassGoal(a);
  const rows = list.slice().reverse().map((c, i, arr) => {
    const prev = arr[i + 1];                   // older record (list is newest-first here)
    const delta = prev && prev.body_mass_kg != null ? c.body_mass_kg - prev.body_mass_kg : null;
    let status, scls;
    if (delta == null) { status = 'First recording'; scls = 'muted'; }
    else if (goal === 'maintain') {
      const steady = Math.abs(delta) <= 0.5;
      status = steady ? 'On track' : (delta > 0 ? 'Weight up' : 'Weight down');
      scls = steady ? 'green' : 'yellow';
    } else if (goal === 'gain') {
      status = delta >= 0 ? 'On track' : 'Off track'; scls = delta >= 0 ? 'green' : 'yellow';
    } else { // lose
      status = delta <= 0 ? 'On track' : 'Off track'; scls = delta <= 0 ? 'green' : 'yellow';
    }
    return `<tr>
      <td>${esc(prettyMassDate(c.timestampUtc))}</td>
      <td>${c.body_mass_kg} kg</td>
      <td><span class="tier ${scls}">${status}</span></td></tr>`;
  }).join('');
  return `<div class="table-wrap"><table class="data-table">
    <thead><tr><th>Date</th><th>Body mass</th><th>Goal status</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

// The wireframe "Body Mass" screen, rendered inside the history modal.
function openBodyMass(a) {
  const list = checkinsForAthlete(a.id).filter((c) => c.body_mass_kg != null);
  const latest = list[list.length - 1] || null;
  const goalKey = getMassGoal(a);
  const status = massGoalStatus(a);
  const series = list.slice(-7).map((c) => ({ label: sgtDay(c.timestampUtc).slice(5), kg: c.body_mass_kg }));

  const goalOptions = Object.values(MASS_GOALS)
    .map((g) => `<option value="${g.key}" ${g.key === goalKey ? 'selected' : ''}>${g.label}</option>`).join('');

  const statusChip = status.onTrack === null
    ? `<span class="muted small">${esc(status.detail)}</span>`
    : `<div class="bm-goal-status ${status.cls}">
         <span class="bm-goal-eye">${status.onTrack ? '🎯' : '⚠️'}</span>
         <div><strong>${esc(status.label)}</strong><div class="muted small">${esc(status.detail)}</div></div>
       </div>`;

  const body = `
    <div class="bm-view">
      <p class="bm-intro">Track ${esc(a.name)}'s body mass and monitor progress over time.</p>

      <div class="bm-top">
        <section class="bm-card">
          <h4 class="bm-card-title">Latest Measurement</h4>
          ${latest
            ? `<div class="bm-latest-kg">${latest.body_mass_kg}<span class="bm-unit">kg</span></div>
               <div class="muted small">${esc(prettyMassDate(latest.timestampUtc))}</div>`
            : '<p class="muted">No measurement logged yet.</p>'}
        </section>

        <section class="bm-card">
          <h4 class="bm-card-title">Your Goal</h4>
          <label class="bm-goal-select">
            <select id="bm-goal">${goalOptions}</select>
          </label>
          ${statusChip}
        </section>
      </div>

      <section class="bm-card bm-trend">
        <h4 class="bm-card-title">📈 Body Mass Trend</h4>
        <div class="hist-chart">${bodyMassWeekChart(series, { labelLast: true, title: '' })}</div>
      </section>

      <section class="bm-card">
        <h4 class="bm-card-title">Recent Records</h4>
        ${bodyMassRecords(a, list)}
      </section>

      <button class="primary bm-log-btn" id="bm-log">+ Log Body Mass</button>
    </div>`;

  historyModal('Body Mass', 'BOXING · TRACK · RECOVER · REPEAT', body);

  // Wire up the goal selector (re-renders the modal) and the log button.
  const goalSel = document.getElementById('bm-goal');
  if (goalSel) goalSel.addEventListener('change', () => {
    updateAthlete(a.id, { massGoal: goalSel.value });
    const prev = document.querySelector('.modal-overlay');
    if (prev) prev.remove();
    openBodyMass({ ...a, massGoal: goalSel.value });
  });
  const logBtn = document.getElementById('bm-log');
  if (logBtn) logBtn.addEventListener('click', () => {
    const overlay = document.querySelector('.modal-overlay');
    if (overlay) overlay.remove();
    const input = root.querySelector('#body-mass-input');
    if (input) { input.focus(); input.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  });
}

/* ------------------------------- Bindings ------------------------------- */
function bindHydration(a) {
  const bottleMlInput = root.querySelector('#bottle-ml');
  if (bottleMlInput) bottleMlInput.addEventListener('change', () => {
    updateAthlete(a.id, { bottleMl: Math.max(50, Number(bottleMlInput.value) || DEFAULT_BOTTLE_ML) });
    render();
  });
  const addBottleBtn = root.querySelector('#bottle-add');
  if (addBottleBtn) addBottleBtn.addEventListener('click', () => { addBottle(a.id, (a && a.bottleMl) || DEFAULT_BOTTLE_ML); render(); });
  const removeBottleBtn = root.querySelector('#bottle-remove');
  if (removeBottleBtn) removeBottleBtn.addEventListener('click', () => { removeBottle(a.id); render(); });
}

function bindNutrition(a) {
  // Show / hide the food log + estimator.
  const toggle = root.querySelector('#nutri-toggle');
  if (toggle) toggle.addEventListener('click', () => { state.nutri.show = !state.nutri.show; render(); });

  // Total-consumed slider + number box. The value = TOTAL consumed (logged
  // meals + quick-entry). It can't drop below the food-log floor, and the
  // quick-entry portion = max(0, value − foodFloor) — so logged meals always
  // count and can never be subtracted.
  const slider = root.querySelector('#cal-slider');
  const manualNum = root.querySelector('#cal-manual-num');
  if (slider && manualNum) {
    const floor = Number(slider.dataset.foodFloor) || 0;
    const clamp = (v) => Math.max(floor, Number(v) || 0);     // never below logged meals
    slider.addEventListener('input', () => {
      if (Number(slider.value) < floor) slider.value = floor; // can't drag under the floor
      manualNum.value = slider.value;
    });
    slider.addEventListener('change', () => { setManualKcal(a.id, clamp(slider.value) - floor); render(); });
    manualNum.addEventListener('change', () => { setManualKcal(a.id, clamp(manualNum.value) - floor); render(); });
  } else if (manualNum) {
    const floor = Number(manualNum.dataset.foodFloor) || 0;
    manualNum.addEventListener('change', () => { setManualKcal(a.id, Math.max(floor, Number(manualNum.value) || 0) - floor); render(); });
  }

  // Editable calorie GOAL: type any target directly.
  const targetNum = root.querySelector('#cal-target-num');
  if (targetNum) targetNum.addEventListener('change', () => {
    setCalorieTarget(a.id, Math.max(0, Number(targetNum.value) || 0));
    render();
  });
  // Reset the goal to the training-load recommendation.
  const goalReset = root.querySelector('#cal-goal-reset');
  if (goalReset) goalReset.addEventListener('click', () => {
    setCalorieTarget(a.id, calorieTargetInfo(a).recommended); render();
  });

  // Manual food add (note + kcal) to the food log.
  const addBtn = root.querySelector('#food-add');
  if (addBtn) addBtn.addEventListener('click', () => {
    const note = root.querySelector('#food-note');
    const kcal = root.querySelector('#food-kcal');
    const cal = Number(kcal && kcal.value);
    if (!cal || cal <= 0) { alert('Enter a calorie amount (kcal) for the food.'); return; }
    addFoodItem(a.id, (note && note.value) || 'Food item', cal, 1);
    render();
  });

  // Remove a logged food item.
  root.querySelectorAll('[data-food-del]').forEach((b) =>
    b.addEventListener('click', () => { removeFoodItem(a.id, b.dataset.foodDel); render(); }));

  // SG food database search. Re-render on each keystroke, then restore focus +
  // caret to the search box so typing is uninterrupted.
  const searchBox = root.querySelector('#food-search');
  if (searchBox) searchBox.addEventListener('input', () => {
    const caret = searchBox.selectionStart;
    state.nutri.search = searchBox.value;
    render();
    const again = root.querySelector('#food-search');
    if (again) { again.focus(); try { again.setSelectionRange(caret, caret); } catch { /* noop */ } }
  });

  // HPB estimator: pick a food (selection stored by original index). Reset the
  // grams box to the food's default so each pick starts clean.
  root.querySelectorAll('[data-food-pick]').forEach((b) =>
    b.addEventListener('click', () => {
      state.nutri.selectedFood = Number(b.dataset.foodPick);
      state.nutri.grams = null; // re-defaults from the food in the card
      render();
    }));

  // Portion multiplier (0.5 / 1 / 1.5 / 2) — for fixed-serving foods.
  root.querySelectorAll('[data-portion]').forEach((b) =>
    b.addEventListener('click', () => { state.nutri.portion = Number(b.dataset.portion); render(); }));

  // Grams input — for weigh-by-gram raw ingredients. Live caret-preserving.
  const gramsBox = root.querySelector('#food-grams');
  if (gramsBox) gramsBox.addEventListener('input', () => {
    const caret = gramsBox.selectionStart;
    state.nutri.grams = Math.max(0, Number(gramsBox.value) || 0);
    render();
    const again = root.querySelector('#food-grams');
    if (again) { again.focus(); try { again.setSelectionRange(caret, caret); } catch { /* noop */ } }
  });
  // ±25 g stepper buttons next to the grams box.
  root.querySelectorAll('[data-grams-step]').forEach((b) => b.addEventListener('click', () => {
    const sel = HPB_FOODS[state.nutri.selectedFood] || HPB_FOODS[0];
    const cur = state.nutri.grams != null ? state.nutri.grams : (sel.grams || 100);
    state.nutri.grams = Math.max(0, cur + Number(b.dataset.gramsStep || 0));
    render();
  }));

  // "Add to Food Log": log the selected food. Weigh-by-gram foods are scaled
  // from per100g and noted with the gram amount; others use the portion.
  const estAdd = root.querySelector('#food-estimate-add');
  if (estAdd) estAdd.addEventListener('click', () => {
    const sel = HPB_FOODS[state.nutri.selectedFood] || HPB_FOODS[0];
    if (sel.per100g != null) {
      const g = state.nutri.grams != null ? state.nutri.grams : (sel.grams || 100);
      const cal = Math.round(sel.per100g * (g / 100));
      addFoodItem(a.id, `${sel.name} (${g} g)`, cal, 1);
    } else {
      addFoodItem(a.id, sel.name, sel.kcal, state.nutri.portion);
    }
    render();
  });
}

function flashSaved(form, text) {
  const msg = form.querySelector('#save-msg');
  if (msg) { msg.textContent = text; msg.classList.add('show'); }
  setTimeout(render, 900);
}

function bindDaily(a) {
  bindHydration(a);
  bindNutrition(a);

  // Sleep tracker — two ways to enter: (a) Sleep Time + Wake Up, or
  // (b) type the amount directly in the Hours/Minutes boxes.
  const sleepStart = root.querySelector('#sleep-start');
  const sleepEnd = root.querySelector('#sleep-end');
  const sleepHours = root.querySelector('#sleep-hours');
  const sleepMinutes = root.querySelector('#sleep-minutes');
  const sleepAmtH = root.querySelector('#sleep-amt-h');
  const sleepAmtM = root.querySelector('#sleep-amt-m');
  const sleepDisp = root.querySelector('#sleep-hours-display');

  // Total minutes from whichever input is used. The direct amount (if the
  // athlete typed any hours/minutes) takes priority; otherwise start/end times.
  function currentSleepMins() {
    const h = sleepAmtH && sleepAmtH.value !== '' ? Number(sleepAmtH.value) : null;
    const m = sleepAmtM && sleepAmtM.value !== '' ? Number(sleepAmtM.value) : null;
    if (h != null || m != null) {
      const total = (Number(h) || 0) * 60 + (Number(m) || 0);
      return total > 0 ? total : null;
    }
    return sleepMinutesBetween(sleepStart && sleepStart.value, sleepEnd && sleepEnd.value);
  }
  function recalcSleep() {
    const mins = currentSleepMins();
    if (mins != null) {
      sleepHours.value = Math.round((mins / 60) * 10) / 10;
      sleepMinutes.value = mins;
      sleepDisp.textContent = formatHoursMinutes(mins);
      sleepDisp.classList.toggle('short', mins < 360);
    } else { sleepHours.value = ''; sleepMinutes.value = ''; sleepDisp.textContent = '—'; sleepDisp.classList.remove('short'); }
  }
  root.querySelectorAll('.sleep-now').forEach((b) => b.addEventListener('click', () => {
    const target = root.querySelector('#' + b.dataset.target);
    const now = new Date();
    target.value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    // Switching to time-based entry clears any typed amount.
    if (sleepAmtH) sleepAmtH.value = ''; if (sleepAmtM) sleepAmtM.value = '';
    recalcSleep();
  }));
  if (sleepStart) sleepStart.addEventListener('change', () => { if (sleepAmtH) sleepAmtH.value=''; if (sleepAmtM) sleepAmtM.value=''; recalcSleep(); });
  if (sleepEnd) sleepEnd.addEventListener('change', () => { if (sleepAmtH) sleepAmtH.value=''; if (sleepAmtM) sleepAmtM.value=''; recalcSleep(); });
  // Typing an amount clears the start/end times (the two methods are exclusive).
  [sleepAmtH, sleepAmtM].forEach((el) => el && el.addEventListener('input', () => {
    if (sleepStart) sleepStart.value = ''; if (sleepEnd) sleepEnd.value = '';
    recalcSleep();
  }));

  // "Record sleep" button — log just the sleep (no need to fill the whole
  // daily form). Accepts either entry method.
  const sleepRecordBtn = root.querySelector('#sleep-record');
  if (sleepRecordBtn) sleepRecordBtn.addEventListener('click', () => {
    recalcSleep();
    const sleepType = root.querySelector('[name="sleep_type"]');
    const mins = currentSleepMins();
    if (mins == null) { alert('Enter an amount of sleep (Hours/Minutes), or a Sleep Time and Wake Up time.'); return; }
    const amountOnly = (sleepAmtH && sleepAmtH.value !== '') || (sleepAmtM && sleepAmtM.value !== '');
    saveCheckin({
      athleteId: a.id,
      sleep_type: (sleepType && sleepType.value) || 'Overnight',
      sleep_hours: Math.round((mins / 60) * 10) / 10,
      sleep_minutes: Number(mins),
      sleep_start: amountOnly ? null : ((sleepStart && sleepStart.value) || null),
      sleep_end: amountOnly ? null : ((sleepEnd && sleepEnd.value) || null),
    }, a);
    const msg = root.querySelector('#sleep-record-msg');
    if (msg) { msg.textContent = `✓ Sleep recorded (${formatHoursMinutes(mins)})`; msg.classList.add('show'); }
    setTimeout(render, 900);
  });

  // Body Mass: live change vs previous recorded weight
  const bodyMassInput = root.querySelector('#body-mass-input');
  if (bodyMassInput) {
    const prev = lastBodyMass(a.id);
    const slider = root.querySelector('#body-mass-slider');
    const changeEl = root.querySelector('#mass-change');
    const pctEl = root.querySelector('#mass-change-pct');
    const MIN = 30, MAX = 150;
    const clamp = (v) => Math.min(MAX, Math.max(MIN, v));
    // Round to 0.1 to avoid floating-point drift from the +/- buttons.
    const round1 = (v) => Math.round(v * 10) / 10;

    // Recompute the change / % change readout from the current number value.
    const recalc = () => {
      const cur = bodyMassInput.value !== '' ? Number(bodyMassInput.value) : null;
      if (cur == null || Number.isNaN(cur) || prev == null) {
        changeEl.textContent = '—'; pctEl.textContent = '—';
        changeEl.className = 'dl-change-val'; pctEl.className = 'dl-change-val';
        return;
      }
      const d = Math.round((cur - prev) * 10) / 10;
      const pct = Math.round((d / prev) * 1000) / 10;
      const sign = d > 0 ? '+' : '';
      changeEl.textContent = `${sign}${d} kg`;
      pctEl.textContent = `${sign}${pct}%`;
      const cls = 'dl-change-val ' + (d > 0 ? 'up' : d < 0 ? 'down' : '');
      changeEl.className = cls; pctEl.className = cls;
    };

    // Push a value into both the number box and the slider, then recompute.
    const setValue = (v) => {
      const val = round1(clamp(v));
      bodyMassInput.value = val;
      if (slider) slider.value = val;
      recalc();
    };

    // Typing in the number box moves the slider (only when it's a real number).
    bodyMassInput.addEventListener('input', () => {
      const v = bodyMassInput.value;
      if (v !== '' && !Number.isNaN(Number(v)) && slider) slider.value = clamp(Number(v));
      recalc();
    });
    // Dragging the slider updates the number box.
    if (slider) slider.addEventListener('input', () => { bodyMassInput.value = round1(Number(slider.value)); recalc(); });

    // +/- stepper buttons. If nothing is entered yet, start from the slider's
    // current position (seeded to the previous weight) before stepping.
    root.querySelectorAll('[data-massdelta]').forEach((btn) => btn.addEventListener('click', () => {
      const delta = Number(btn.dataset.massdelta);
      const base = bodyMassInput.value !== '' && !Number.isNaN(Number(bodyMassInput.value))
        ? Number(bodyMassInput.value)
        : (slider ? Number(slider.value) : (prev != null ? prev : 70));
      setValue(base + delta);
    }));
  }

  // History links
  root.querySelectorAll('[data-history]').forEach((lnk) =>
    lnk.addEventListener('click', (e) => { e.preventDefault(); openHistory(lnk.dataset.history, a); }));

  const form = root.querySelector('#daily-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const num = (k) => (f.get(k) !== '' && f.get(k) != null ? Number(f.get(k)) : null);
    const str = (k) => (f.get(k) ? String(f.get(k)).trim() : '');
    saveCheckin({
      athleteId: a.id,
      body_mass_kg: num('body_mass_kg'),
      sleep_type: str('sleep_type') || null, sleep_hours: num('sleep_hours'), sleep_minutes: num('sleep_minutes'),
      sleep_start: str('sleep_start') || null, sleep_end: str('sleep_end') || null,
    }, a);
    flashSaved(form, '✓ Daily log saved (SGT)');
  });
}

function bindTraining(a) {
  // Body-map view toggle (Front / Back).
  root.querySelectorAll('[data-bmview]').forEach((b) => b.addEventListener('click', () => {
    state.pain.view = b.dataset.bmview; render();
  }));
  bindBodyMapTips(root); // fast hover labels
  // Tap a region on the body map to select it.
  root.querySelectorAll('.bodymap [data-region]').forEach((el) => el.addEventListener('click', () => {
    state.pain.region = el.dataset.region;
    const r = bodyRegion(el.dataset.region);
    const regionInput = root.querySelector('#pain-region');
    const regionLabelEl = root.querySelector('#pain-region-label');
    const sideSel = root.querySelector('#pain-side');
    if (regionInput) regionInput.value = r ? r.key : '';
    if (regionLabelEl) regionLabelEl.textContent = r ? r.name : 'None';
    if (sideSel && r && r.side) sideSel.value = r.side; // prefill side for L/R regions
    // Re-highlight the selected blob without losing other field values.
    root.querySelectorAll('.bodymap .bm-region').forEach((n) => n.classList.remove('sel'));
    el.classList.add('sel');
  }));

  // History links
  root.querySelectorAll('[data-history]').forEach((lnk) =>
    lnk.addEventListener('click', (e) => { e.preventDefault(); openHistory(lnk.dataset.history, a); }));

  const form = root.querySelector('#training-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const num = (k) => (f.get(k) !== '' && f.get(k) != null ? Number(f.get(k)) : null);
    const str = (k) => (f.get(k) ? String(f.get(k)).trim() : '');
    saveCheckin({
      athleteId: a.id,
      srpe: num('srpe'), intensity_level: str('intensity_level') || null, duration_mins: num('duration_mins'),
      // Pain monitoring — single 0–10 pain scale (stored as pain_score and
      // mirrored to pain_rest for the dashboard/region trend readers).
      pain_region: str('pain_region') || null, pain_side: str('pain_side') || null,
      pain_score: num('pain_rest'), pain_rest: num('pain_rest'),
      pain_symptoms: f.getAll('pain_symptom'), pain_period: str('pain_period') || null,
      // Injury report
      injury_when: str('injury_when') || null, injury_status: str('injury_status') || null,
      pain_description: str('pain_description') || null, pain_actions: str('pain_actions') || null,
    }, a);
    state.pain.region = null; // reset picker after save
    flashSaved(form, '✓ Training log saved (SGT)');
  });
}

function bindMental(a) {
  const form = root.querySelector('#mental-form');
  if (!form) return;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const responses = {};
    for (const [key, raw] of f.entries()) {
      const qKey = key.split('_')[0]; // restq / poms / tsci / sms
      if (!QUESTIONNAIRES[qKey]) continue;
      (responses[qKey] = responses[qKey] || {})[key] = Number(raw);
    }
    const answered = Object.keys(responses).length;
    if (!answered) { alert('Answer at least one questionnaire before saving.'); return; }
    saveMentalLog({ athleteId: a.id, responses });
    flashSaved(form, `✓ Mental log saved — ${answered} questionnaire(s)`);
  });
}

/* ------------------------------ Bootstrap ------------------------------- */
// Avoid re-rendering (which would discard half-filled form inputs) while the
// user is mid-entry; only live-refresh when nothing is focused.
function liveRefresh() {
  const active = document.activeElement;
  const typing = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT');
  if (!typing) render();
}

async function boot() {
  // Paint immediately from the local cache so the page never waits on the
  // network. If the first render throws, show a visible message instead of a
  // blank page (a silent throw here is what causes a "can't see anything").
  try {
    render();
  } catch (e) {
    if (root) {
      root.innerHTML = `<div style="max-width:640px;margin:40px auto;padding:20px;font-family:system-ui,sans-serif;color:#e8eef4;background:#141b23;border:1px solid #27313c;border-radius:12px">
        <h2 style="margin:0 0 8px">Something went wrong loading the app</h2>
        <p style="color:#8b9aab">${esc(e && e.message || e)}</p>
        <button onclick="location.reload()" style="background:#ff6b35;color:#fff;border:0;border-radius:8px;padding:10px 18px;font-weight:700;cursor:pointer">Reload</button>
      </div>`;
    }
    console.error('Initial render failed:', e);
    return; // don't continue to the network layer on a broken render
  }
  // Connect to the shared backend in the BACKGROUND. Never let a slow/failed
  // Firebase load block or blank the already-painted UI.
  try {
    await resolveBackend();
    render(); // re-render so the sync badge reflects the resolved backend
    if (isShared()) {
      pullState().then((changed) => { if (changed) render(); }).catch(() => {});
      startSync(liveRefresh);
    }
  } catch (e) { console.warn('Backend unavailable — using local data only:', e && e.message); }
}

// Surface any uncaught load-time error visibly instead of a white screen.
window.addEventListener('error', (ev) => {
  const el = document.getElementById('app');
  if (el && !el.querySelector('header, .daily-log, .panel, div')) {
    el.innerHTML = `<div style="max-width:640px;margin:40px auto;padding:20px;font-family:system-ui,sans-serif;color:#e8eef4;background:#141b23;border:1px solid #27313c;border-radius:12px">
      <h2 style="margin:0 0 8px">Couldn't start the app</h2>
      <p style="color:#8b9aab">${(ev && ev.message) || 'Script error'} — try a hard refresh (Ctrl/Cmd+Shift+R).</p>
      <button onclick="location.reload()" style="background:#ff6b35;color:#fff;border:0;border-radius:8px;padding:10px 18px;font-weight:700;cursor:pointer">Reload</button>
    </div>`;
  }
});

boot();
