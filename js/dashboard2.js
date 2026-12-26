// dashboard.js — Coach DASHBOARD (output only, read-only).
// Tabs:
//   🫀 Physiological  → sub-tabs: Daily · Training · Injury
//   🧠 Psychological  → RESTQ / POMS / TSCI / SMS-II scored results & charts
// Reads from the same localStorage the Athlete Input app writes to.
import {
  getAthletes, checkinsForAthlete, mentalLogsForAthlete,
  formatHoursMinutes, formatSgt, sgtDay, sgtWeek, sgtNow,
  hydrationMlForDay, hydrationGoalMl, getHydrationForDay, lastBodyMass,
  calorieTargetInfo, getNutritionToday, nutritionKcalToday, calorieWeekSeries,
  getNutritionForDay, nutritionKcalForDay,
  BODY_REGIONS, bodyRegion, regionLabel, isHeadRegion,
  massGoalStatus, getMassGoal, MASS_GOALS,
  getOverride, exportData, importData, pullState, startSync, isShared, resolveBackend, activeBackend,
} from './store.js?v=80';
import { evaluateAthlete, readinessTier, evaluateReadinessStatus, tierMeta } from './alerts.js?v=80';
import {
  srpeChart, sleepChart, hydrationWeekChart, bodyMassWeekChart,
  calorieWeekChart, bodyMap, regionPainChart,
  restqProfileChart, restqBalanceChart, pomsProfileChart, pomsTmdChart,
  tsciChart, smsProfileChart, smsRaiChart, weeklyTrendChart,
} from './charts.js?v=80';
import {
  QUESTIONNAIRES, scoreRestq, scorePoms, scoreTsci, scoreSms,
} from './psych.js?v=80';

const root = document.getElementById('app');
// tab: 'physio' | 'psych' ; physioSub: 'daily' | 'training' | 'pain'
let state = {
  tab: 'physio', physioSub: 'daily',
  // Weekly Trends: category (psych | physio) + a per-metric sub-tab for each.
  trendsCat: 'psych', trendsSub: 'all', trendsPhysioSub: 'all',
  selectedAthlete: null, rosterFilter: 'All', selectedMentalLog: null,
  // Pain view: which body side is shown on the coach body map.
  painView: 'front',
};

function athleteById(id) { return getAthletes().find((a) => a.id === id); }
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

// Fast, visible tooltip for body-map regions (no slow native <title>).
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

// A simple read-only modal (click-outside / Esc to close).
function modal(title, bodyHtml) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal history-modal" role="dialog" aria-label="${esc(title)}">
      <div class="modal-head"><h2>${title}</h2><button class="modal-close" aria-label="Close">✕</button></div>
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

const TIER_BY_NAME = {
  Cleared: { tier: 'Cleared', icon: '🟢', cls: 'green' },
  Modified: { tier: 'Modified', icon: '🟡', cls: 'yellow' },
  Restricted: { tier: 'Restricted', icon: '🔴', cls: 'red' },
};
function effectiveTier(athlete, checkins) {
  const auto = readinessTier(checkins);
  const ov = getOverride(athlete.id);
  if (ov && ov.tier) return { ...(TIER_BY_NAME[ov.tier] || auto), overridden: true, note: ov.note };
  return { ...auto, overridden: false };
}

/* --------------------------------- Shell --------------------------------- */
function render() {
  const athletes = getAthletes();
  if (!state.selectedAthlete && athletes.length) state.selectedAthlete = athletes[0].id;

  root.innerHTML = `
    <header class="topbar">
      <div class="brand">
        <span class="logo">🥊</span>
        <div>
          <h1>Eastside FC</h1>
          <p>Coach Dashboard <span class="ro-badge">read-only</span></p>
        </div>
      </div>
      <nav class="tabs">
        <button class="tab ${state.tab === 'physio' ? 'active' : ''}" data-tab="physio">🫀 Physiological</button>
        <button class="tab ${state.tab === 'psych' ? 'active' : ''}" data-tab="psych">🧠 Psychological</button>
        <button class="tab ${state.tab === 'trends' ? 'active' : ''}" data-tab="trends">📈 Weekly Trends</button>
      </nav>
      <div class="coach-pick">
        <span class="coach-pick-label">Athlete</span>
        <select id="coach-athlete-select" title="Choose an athlete">${rosterOptions(athletes)}</select>
      </div>
      <div class="tz">${syncBadge()}</div>
      <div class="data-actions">
        <a class="ghost" href="index.html" title="Open the athlete Daily Log">✍️ Athlete Log →</a>
      </div>
    </header>
    <main>
      <div class="detail" id="coach-detail">${detail()}</div>
    </main>
  `;

  bindShell();
}

function bindShell() {
  root.querySelectorAll('.tab').forEach((b) =>
    b.addEventListener('click', () => { state.tab = b.dataset.tab; render(); }));

  const pick = root.querySelector('#coach-athlete-select');
  if (pick) pick.addEventListener('change', () => { state.selectedAthlete = pick.value; state.selectedMentalLog = null; render(); });

  root.querySelectorAll('[data-sub]').forEach((b) =>
    b.addEventListener('click', () => { state.physioSub = b.dataset.sub; render(); }));

  // Pain body-map: Front/Back toggle + click a region/chip for details.
  root.querySelectorAll('[data-painview]').forEach((b) =>
    b.addEventListener('click', () => { state.painView = b.dataset.painview; render(); }));
  const a = athleteById(state.selectedAthlete);
  if (a) {
    const checkins = checkinsForAthlete(a.id);
    root.querySelectorAll('[data-painregion]').forEach((el) =>
      el.addEventListener('click', () => openRegionDetail(a, checkins, el.dataset.painregion)));
    root.querySelectorAll('.bodymap [data-region]').forEach((el) =>
      el.addEventListener('click', () => openRegionDetail(a, checkins, el.dataset.region)));
    root.querySelectorAll('[data-coachhist]').forEach((b) =>
      b.addEventListener('click', () => openCoachHistory(b.dataset.coachhist, a)));
  }
  bindBodyMapTips(root); // fast hover labels on the coach body map

  root.querySelectorAll('[data-tsub]').forEach((b) =>
    b.addEventListener('click', () => { state.trendsSub = b.dataset.tsub; render(); }));

  root.querySelectorAll('[data-tcat]').forEach((b) =>
    b.addEventListener('click', () => { state.trendsCat = b.dataset.tcat; render(); }));

  root.querySelectorAll('[data-tpsub]').forEach((b) =>
    b.addEventListener('click', () => { state.trendsPhysioSub = b.dataset.tpsub; render(); }));

  root.querySelectorAll('[data-mlog]').forEach((r) =>
    r.addEventListener('click', () => { state.selectedMentalLog = r.dataset.mlog; render(); }));

}

/* -------------------------------- Roster -------------------------------- */
// The roster is now a dropdown beside the name in the header. Each option
// shows the athlete + their current readiness tier.
function rosterOptions(athletes) {
  if (!athletes.length) return '<option>No athletes</option>';
  if (!state.selectedAthlete) state.selectedAthlete = athletes[0].id;
  return athletes.map((a) => {
    const sel = a.id === state.selectedAthlete ? 'selected' : '';
    return `<option value="${a.id}" ${sel}>${esc(a.name)}</option>`;
  }).join('');
}

/* -------------------------------- Detail -------------------------------- */
function detail() {
  const athletes = getAthletes();
  const a = athleteById(state.selectedAthlete) || athletes[0];
  if (!a) return '<p class="muted">No athletes yet. Add athletes in the Input app.</p>';
  const checkins = checkinsForAthlete(a.id);

  const head = `
    <div class="detail-head">
      <h2>${esc(a.name)} <span class="detail-meta">· ${[a.combatType, a.gender, a.age != null ? a.age + 'y' : null, a.currentWeight != null ? a.currentWeight + ' kg' : null].filter(Boolean).map(esc).join(' · ')}</span></h2>
    </div>`;

  if (state.tab === 'psych') return head + psychPanel(a);
  if (state.tab === 'trends') return head + trendsPanel(a);
  return head + physioPanel(a, checkins);
}

/* --------------------------- Physiological tab --------------------------- */
function physioPanel(a, checkins) {
  const subBar = `
    <div class="subtabs">
      <button class="subtab ${state.physioSub === 'daily' ? 'active' : ''}" data-sub="daily">📅 Daily</button>
      <button class="subtab ${state.physioSub === 'training' ? 'active' : ''}" data-sub="training">🔥 Training</button>
      <button class="subtab ${state.physioSub === 'pain' ? 'active' : ''}" data-sub="pain">🤕 Injury</button>
    </div>`;
  const panel = state.physioSub === 'training' ? trainingPanel(a, checkins)
    : state.physioSub === 'pain' ? painPanel(a, checkins)
    : dailyPanel(a, checkins);
  return subBar + panel;
}

// A reusable "aspect" block: a heading + a log table. Charts now live in the
// Coach Insights "History" modal, so the main view is tables only.
function aspectSection(title, tableHtml) {
  return `<section class="panel">
    <h3>${title}</h3>
    ${tableHtml}
  </section>`;
}

// Per-SGT-day grouping + averaging (for day-over-day charts).
function groupByDay(checkins) {
  const map = new Map();
  for (const c of checkins) {
    const day = c.sgtDay || sgtDay(c.timestampUtc);
    if (!map.has(day)) map.set(day, []);
    map.get(day).push(c);
  }
  return [...map.entries()].sort((x, y) => (x[0] < y[0] ? -1 : 1)).map(([day, items]) => ({ day, label: day.slice(5), items }));
}
function avg(items, pick) {
  const vals = items.map(pick).filter((v) => v != null);
  return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
}

/* ------------------- Coach interpretation helpers ----------------------- */
// Hydration: hydrated the day BEFORE? + today's % of goal.
function hydrationInsight(a) {
  const todayKey = sgtNow().date;
  const yKey = sgtDay(new Date(Date.now() - 86400000).toISOString());
  const goal = hydrationGoalMl(a, 0).total; // baseline goal (no exercise bonus)
  const yMl = hydrationMlForDay(a.id, yKey);
  const tMl = hydrationMlForDay(a.id, todayKey);
  const yPct = goal > 0 ? Math.round((yMl / goal) * 100) : 0;
  const tPct = goal > 0 ? Math.round((tMl / goal) * 100) : 0;
  const rec = getHydrationForDay(a.id, todayKey);   // today's fluid-timing ticks
  // The MAIN figure is TODAY's hydration (goal-met language, never "dehydrated").
  const met = tMl >= goal;
  const status = met ? 'Goal met' : (tPct >= 70 ? 'Near goal' : 'Below goal');
  const cls = met ? 'green' : (tPct >= 70 ? 'yellow' : 'red');
  return {
    status, cls,
    yPct, tPct,
    today: `${tMl} / ${goal} ml — ${tPct}% of goal`,
    yesterday: `${yMl} / ${goal} ml (${yPct}%)`,
    yLabel: yKey.slice(5).replace('-', '/'),
    fluidPre: rec.fluidPre, fluidDuring: rec.fluidDuring,
  };
}

// Fluid-intake guideline evaluation for the most recent training session that
// has a logged start/end clock (from the athlete's Training log). Two checks:
//   • Pre-exercise : 5–10 ml fluid per kg body weight, 2–3 h before training.
//   • During       : 150–250 ml every 15–20 min while training.
// Fluid is bucketed from the hydration store's per-tap timestamps (entries[].utc)
// into the pre-window [start−3h, start−2h] and the during-window [start, end].
// Returns null when no training session with a start/end clock exists.
function fluidGuidelineInsight(a, checkins) {
  // Most recent check-in that has both a training window AND some session time.
  const sessions = checkins.filter((c) => c.train_start && c.train_end);
  if (!sessions.length) return null;
  const s = sessions[sessions.length - 1];
  const dayKey = s.sgtDay || sgtDay(s.timestampUtc); // SGT calendar day of the session

  // Convert an SGT wall-clock "HH:MM" on that day to a UTC instant (ms).
  const sgtToUtcMs = (hhmm) => Date.parse(`${dayKey}T${hhmm}:00+08:00`);
  const startMs = sgtToUtcMs(s.train_start);
  const endMs = sgtToUtcMs(s.train_end);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) return null;
  const durationMins = Math.round((endMs - startMs) / 60000);

  // Body weight for the per-kg pre-exercise target (freshest logged, else profile).
  const weightKg = lastBodyMass(a.id) ?? (a.currentWeight != null ? Number(a.currentWeight) : null);

  // All hydration taps logged on the session's SGT day, with UTC timestamps.
  const taps = getHydrationForDay(a.id, dayKey).entries || [];
  const mlInWindow = (fromMs, toMs) => taps.reduce((sum, t) => {
    const ms = Date.parse(t.utc);
    return (!Number.isNaN(ms) && ms >= fromMs && ms < toMs) ? sum + (t.ml || 0) : sum;
  }, 0);

  // --- Pre-exercise: 5–10 ml/kg, 2–3 h before start ---
  let pre = null;
  if (weightKg) {
    const preMl = mlInWindow(startMs - 3 * 3600000, startMs - 2 * 3600000);
    const lo = Math.round(weightKg * 5);   // 5 ml/kg lower bound
    const hi = Math.round(weightKg * 10);  // 10 ml/kg upper bound
    const ok = preMl >= lo;
    pre = {
      ok,
      status: ok ? 'Hydrated' : 'Underhydrated',
      cls: ok ? 'green' : 'red',
      detail: `${preMl} ml in the 2–3 h before training · target ${lo}–${hi} ml (5–10 ml/kg × ${weightKg} kg)`,
    };
  } else {
    pre = { ok: null, status: 'No weight', cls: 'muted',
      detail: 'Log a body mass to evaluate the 5–10 ml/kg pre-exercise target.' };
  }

  // --- During-exercise: 150–250 ml per 15–20 min ---
  const duringMl = mlInWindow(startMs, endMs);
  // Expected band across the whole session, from the per-interval guideline.
  const lo = Math.round((durationMins / 20) * 150); // conservative lower bound
  const hi = Math.round((durationMins / 15) * 250); // upper bound
  const okD = duringMl >= lo;
  const during = {
    ok: okD,
    status: okD ? 'Hydrated' : 'Underhydrated',
    cls: okD ? 'green' : 'red',
    detail: `${duringMl} ml during a ${formatHoursMinutes(durationMins)} session · target ${lo}–${hi} ml (150–250 ml / 15–20 min)`,
  };

  return {
    window: `${s.train_start}–${s.train_end}`,
    dayLabel: dayKey.slice(5).replace('-', '/'),
    pre, during,
  };
}

// Sleep interpretation from the most recent overnight sleep.
function sleepInsight(checkins) {
  const nights = checkins.filter((c) => c.sleep_type !== 'Nap' && c.sleep_hours != null);
  if (!nights.length) return null;
  const h = nights[nights.length - 1].sleep_hours;
  const prev = nights.length > 1 ? nights[nights.length - 2].sleep_hours : null;
  let out;
  if (h >= 9) out = { label: 'Excellent sleep', cls: 'green-dark', hours: h };
  else if (h >= 7) out = { label: 'Sufficient sleep', cls: 'green', hours: h };
  else out = { label: 'Underslept', cls: 'red', hours: h };
  out.prev = prev;
  return out;
}

// Body mass: current + previous (with dates) + change + on-track-to-goal.
function bodyMassInsight(checkins, athlete) {
  const list = checkins.filter((c) => c.body_mass_kg != null);
  if (!list.length) return null;
  const latest = list[list.length - 1];
  const prev = list.length > 1 ? list[list.length - 2] : null;
  // Trend over up to the last 5 recordings
  const recent = list.slice(-5).map((c) => c.body_mass_kg);
  const spread = Math.max(...recent) - Math.min(...recent);
  const delta = prev ? latest.body_mass_kg - prev.body_mass_kg : null;
  const goal = recent.length >= 2 ? recent[0] : null; // naive: earliest in window as a reference

  let insight;
  if (recent.length < 2) {
    insight = 'Only one recording so far — more data needed to spot a trend.';
  } else if (spread <= 1.0) {
    insight = "Athlete's body mass has been maintained properly over the last few recordings.";
  } else if (delta != null && Math.abs(delta) >= 1.5) {
    insight = "Athlete's body mass is noticeably different compared to previous weeks — worth reviewing load & nutrition.";
  } else if (delta != null && delta < 0) {
    insight = 'Athlete is trending down and is on track toward a lower target body mass.';
  } else {
    insight = "Athlete's body mass is drifting slightly compared to previous weeks.";
  }
  const diffPct = (prev && prev.body_mass_kg) ? (delta / prev.body_mass_kg) * 100 : null;
  // On-track-to-goal using the athlete's own body-mass goal (gain/lose/maintain).
  const goalKey = athlete ? getMassGoal(athlete) : 'maintain';
  const goalLabel = (MASS_GOALS[goalKey] && MASS_GOALS[goalKey].label) || goalKey;
  const gs = athlete ? massGoalStatus(athlete) : null; // { onTrack, label, detail, cls }
  return {
    currentKg: latest.body_mass_kg, currentDate: formatSgt(latest.timestampUtc),
    prevKg: prev ? prev.body_mass_kg : null, prevDate: prev ? formatSgt(prev.timestampUtc) : null,
    delta, diffPct, insight,
    goalLabel,
    goalOnTrack: gs ? gs.onTrack : null,
    goalStatus: gs ? gs.label : null,
    goalCls: gs ? gs.cls : 'muted',
  };
}

// Classify a day's intake vs its target into a descriptive band:
//   Aggressive deficit → Deficit → Approaching goal → On goal →
//   Over goal → Large surplus. Returns { label, cls }.
function calorieBand(logged, target) {
  if (!target) return { label: 'No target', cls: 'muted' };
  if (!logged) return { label: 'Nothing logged', cls: 'muted' };
  const diff = logged - target;
  const pct = Math.round((logged / target) * 100);
  // Within ±100 kcal of the goal counts as essentially on target → "Slight off target".
  if (Math.abs(diff) <= 100) return { label: `Slight off target (${pct}%)`, cls: 'green' };
  if (diff <= -600) return { label: `Aggressive deficit (${pct}%)`, cls: 'red' };
  if (diff <= -250) return { label: `Normal deficit (${pct}%)`, cls: 'yellow' };
  if (diff < -100) return { label: `Approaching goal (${pct}%)`, cls: 'yellow' };
  if (diff < 500) return { label: `Over goal (${pct}%)`, cls: 'yellow' };
  return { label: `Large surplus (${pct}%)`, cls: 'red' };
}

// Nutrition for a specific SGT day: the training-load day type + recommended
// range, the effective target (custom override or recommended), logged kcal,
// and the descriptive band. Read-only.
function nutritionForDay(a, dayKey) {
  const info = calorieTargetInfo(a, dayKey);
  const rec = getNutritionForDay(a.id, dayKey);
  const logged = nutritionKcalForDay(a.id, dayKey);
  const target = rec.target != null ? rec.target : info.recommended;
  const custom = rec.target != null && rec.target !== info.recommended;
  const dayCls = info.dayType === 'heavy' ? 'red' : info.dayType === 'mixed' ? 'yellow' : 'green';
  const rangeTxt = info.rangeLo != null
    ? `${info.rangeLo.toLocaleString('en-US')}–${info.rangeHi.toLocaleString('en-US')} kcal (${info.lo}–${info.hi} kcal/kg)`
    : `${info.lo}–${info.hi} kcal/kg — no body weight on file`;
  const band = calorieBand(logged, target);
  return {
    dayType: info.dayType, dayLabel: info.label, dayCls,
    recommended: info.recommended, target, custom, logged, rangeTxt,
    balLabel: band.label, balCls: band.cls, items: rec.foods.length,
    mealNames: rec.foods.map((f) => f.note).filter(Boolean),
  };
}

// Today's + yesterday's nutrition for the Coach Insights nutrition row.
function nutritionInsight(a) {
  const todayKey = sgtNow().date;
  const yKey = sgtDay(new Date(Date.now() - 86400000).toISOString());
  return {
    today: nutritionForDay(a, todayKey),
    yesterday: nutritionForDay(a, yKey),
    yLabel: yKey.slice(5).replace('-', '/'),
  };
}

// The big combined interpretation box for the Daily sub-tab.
function dailyInsightBox(a, checkins) {
  const hyd = hydrationInsight(a);
  const slp = sleepInsight(checkins);
  const bm = bodyMassInsight(checkins, a);
  const nut = nutritionInsight(a);
  const kcal = (n) => Math.round(n).toLocaleString('en-US');

  const todayKey = sgtNow().date;
  const goalMl = hydrationGoalMl(a, 0).total;
  const todayMl = hydrationMlForDay(a.id, todayKey);
  const hydRec = getHydrationForDay(a.id, todayKey);

  // ---- a status "chip" helper for the right column of each card ----
  // st: 'ok' (green ✅) | 'watch' (amber ⚠️) | 'bad' (red)
  const statusBlock = (st, title, text) => {
    const icon = st === 'ok' ? '✅' : st === 'watch' ? '⚠️' : '🔴';
    return `<div class="ci-right">
      <div class="ci-status ${st}">${icon} ${title}</div>
      <p class="ci-text">${text}</p>
    </div>`;
  };
  const bar = (pct, cls) => `<div class="ci-bar"><div class="ci-bar-fill ${cls}" style="width:${Math.max(0, Math.min(100, pct))}%"></div></div>`;

  /* ---------------- Review-flag banner ---------------- */
  const chips = [];
  let flags = 0;
  // Sleep chip
  if (slp) {
    const sOk = slp.hours >= 7;
    if (!sOk) flags++;
    chips.push(`<span class="ci-chip ${sOk ? '' : 'warn'}">Sleep: ${slp.hours} h (${sOk ? 'Optimal' : 'Low'})</span>`);
  }
  // Hydration chip
  const hMet = todayMl >= goalMl;
  if (!hMet) flags++;
  chips.push(`<span class="ci-chip ${hMet ? '' : 'warn'}">Hydration ${hMet ? 'Met' : 'Below'} (${todayMl.toLocaleString('en-US')} ml)</span>`);
  // Nutrition chip
  const nOnGoal = nut.today.balCls === 'green';
  if (nut.today.logged && !nOnGoal) flags++;
  chips.push(`<span class="ci-chip ${nut.today.logged ? (nOnGoal ? '' : 'warn') : 'warn'}">Nutrition: ${kcal(nut.today.logged)} kcal (${nut.today.logged ? (nOnGoal ? 'Target met' : 'Off target') : 'None'})</span>`);
  // Body-mass chip
  if (bm) {
    const bmWatch = bm.delta != null && Math.abs(bm.delta) >= 1.0;
    if (bmWatch) flags++;
    chips.push(`<span class="ci-chip ${bmWatch ? 'warn' : ''}">${bmWatch ? '⚠️ ' : ''}Body Mass: ${bm.delta != null ? (bm.delta > 0 ? '+' : '') + bm.delta.toFixed(1) + ' kg' : bm.currentKg + ' kg'}${bmWatch ? ' (Monitor)' : ''}</span>`);
  }
  const banner = `<div class="ci-banner">
    <div class="ci-banner-head">✅ ALL METRICS LOGGED: ${flags} review flag${flags === 1 ? '' : 's'}</div>
    <div class="ci-chips">${chips.join('')}</div>
  </div>`;

  /* ---------------- Hydration card ---------------- */
  const hPct = goalMl > 0 ? Math.round((todayMl / goalMl) * 100) : 0;
  const hSt = hMet ? 'ok' : (hPct >= 70 ? 'watch' : 'bad');
  const wkg = lastBodyMass(a.id) ?? (a.currentWeight != null ? Number(a.currentWeight) : null);
  const preTarget = wkg ? `~${Math.round(wkg * 5)}–${Math.round(wkg * 10)} ml` : '~5–10 ml/kg';
  const hText = hMet
    ? `<strong>FULLY HYDRATED.</strong> Pre- and during-training fluids ${hydRec.fluidPre && hydRec.fluidDuring ? 'both logged' : 'partly logged'}; daily goal reached.`
    : `<strong>UNDER TARGET.</strong> ${hPct}% of the daily goal so far — encourage topping up fluids.`;
  const hydCard = `
    <section class="ci-card">
      <div class="ci-card-head">💧 Hydration</div>
      <div class="ci-card-body">
        <div class="ci-left">
          <div class="ci-big blue">${todayMl.toLocaleString('en-US')} / ${goalMl.toLocaleString('en-US')} <span class="ci-unit">ml</span> <span class="ci-pill">${hPct}% of goal</span></div>
          ${bar(hPct, hMet ? 'green' : 'blue')}
          <div class="ci-sub">Today: ${hydRec.taps} bottle${hydRec.taps === 1 ? '' : 's'} logged · ${hMet ? 'Goal reached' : 'Below goal'}</div>
          <div class="ci-tags">
            <span class="ci-tag ${hydRec.fluidPre ? '' : 'bad'}">Fluid pre-session: ${hydRec.fluidPre ? '✓ ' + preTarget : '✗'}</span>
            <span class="ci-tag ${hydRec.fluidDuring ? '' : 'bad'}">Fluid during-session: ${hydRec.fluidDuring ? '✓ 150–250 ml' : '✗'}</span>
          </div>
          <div class="ci-train-status ${hydRec.fluidPre && hydRec.fluidDuring ? 'ok' : 'bad'}">${hydRec.fluidPre && hydRec.fluidDuring ? '✓ Hydrated for training' : '✗ Not hydrated for training'}</div>
          <div class="ci-sub">Yesterday (${esc(hyd.yLabel)}): ${esc(hyd.yesterday)}</div>
        </div>
        ${statusBlock(hSt, `TARGET ${hMet ? 'MET' : 'MISSED'} (${hPct}%)`, hText)}
      </div>
    </section>`;

  /* ---------------- Sleep card ---------------- */
  const sleepCard = slp ? (() => {
    const sOk = slp.hours >= 7;
    const st = slp.hours >= 9 ? 'ok' : sOk ? 'ok' : 'watch';
    const pct = Math.round((slp.hours / 10) * 100);
    const text = sOk
      ? `<strong>ADEQUATE RECOVERY.</strong> Baseline recovery met — ready for standard training load.`
      : `<strong>SHORT SLEEP.</strong> Below the 7 h floor — monitor fatigue and consider easing load.`;
    return `
    <section class="ci-card">
      <div class="ci-card-head">😴 Sleep</div>
      <div class="ci-card-body">
        <div class="ci-left">
          <div class="ci-big green">${slp.hours} <span class="ci-unit">h</span></div>
          ${bar(pct, sOk ? 'green' : 'yellow')}
          <div class="ci-sub">Ref: 8–10 h · Target: 9–10 h for peak recovery</div>
          ${slp.prev != null ? `<div class="ci-sub">Previous: ${slp.prev} h</div>` : ''}
        </div>
        ${statusBlock(st, `${slp.hours >= 9 ? 'EXCELLENT' : sOk ? 'OPTIMAL' : 'LOW'} (${slp.hours} h)`, text)}
      </div>
    </section>`;
  })() : `<section class="ci-card"><div class="ci-card-head">😴 Sleep</div><p class="muted" style="padding:0 18px 16px">No sleep logged.</p></section>`;

  /* ---------------- Body Mass card ---------------- */
  const bmCard = bm ? (() => {
    const watch = bm.delta != null && Math.abs(bm.delta) >= 1.0;
    const st = watch ? 'watch' : 'ok';
    const deltaStr = bm.delta != null ? `${bm.delta > 0 ? '+' : ''}${bm.delta.toFixed(1)} kg` : '—';
    const pctLine = bm.diffPct != null ? `${bm.diffPct > 0 ? '+' : ''}${bm.diffPct.toFixed(1)}%` : '';
    const text = watch
      ? `<strong>MONITOR CUT:</strong> ${pctLine} shift vs the previous weigh-in. Keep within safe weight-cut limits; watch hydration and the evening meal.`
      : `<strong>STABLE.</strong> ${bm.goalStatus || 'Weight holding steady'} (goal: ${esc(bm.goalLabel)}).`;
    return `
    <section class="ci-card">
      <div class="ci-card-head">⚖️ Body Mass</div>
      <div class="ci-card-body">
        <div class="ci-left">
          <div class="ci-big">${bm.currentKg} <span class="ci-unit">kg</span></div>
          ${bar(60, watch ? 'yellow' : 'green')}
          <div class="ci-sub">Previous: ${bm.prevKg != null ? bm.prevKg + ' kg' : '—'} (${deltaStr}${pctLine ? ' / ' + pctLine : ''})</div>
          <div class="ci-sub">Goal: ${esc(bm.goalLabel)} · ${esc(bm.goalStatus || '—')}</div>
        </div>
        ${statusBlock(st, `${deltaStr} (${watch ? 'WATCH' : 'OK'})`, text)}
      </div>
    </section>`;
  })() : `<section class="ci-card"><div class="ci-card-head">⚖️ Body Mass</div><p class="muted" style="padding:0 18px 16px">No weight logged.</p></section>`;

  /* ---------------- Nutrition card ---------------- */
  const nd = nut.today;
  const nMet = nd.balCls === 'green';
  const nPct = nd.target ? Math.round((nd.logged / nd.target) * 100) : 0;
  const nSt = !nd.logged ? 'watch' : nMet ? 'ok' : 'watch';
  const nText = !nd.logged
    ? `<strong>NOTHING LOGGED.</strong> No meals recorded today (target ${kcal(nd.target)} kcal).`
    : nMet
      ? `<strong>FUEL MATCHED.</strong> Intake is in line with today's ${esc(nd.dayLabel).toLowerCase()} target.`
      : `<strong>${nd.logged > nd.target ? 'ABOVE' : 'BELOW'} TARGET.</strong> ${esc(nd.balLabel)} — review portions against the ${esc(nd.dayLabel).toLowerCase()} target.`;
  const nutCard = `
    <section class="ci-card">
      <div class="ci-card-head">🍽️ Nutrition</div>
      <div class="ci-card-body">
        <div class="ci-left">
          <div class="ci-big yellow">${kcal(nd.logged)} / ${kcal(nd.target)} <span class="ci-unit">kcal</span> ${nMet ? '<span class="ci-pill">Target Met</span>' : ''}</div>
          ${bar(nPct, nMet ? 'green' : 'yellow')}
          <div class="ci-sub">${nd.mealNames.length ? 'Logged: ' + esc(nd.mealNames.join(', ')) : 'No meals logged yet'}</div>
          ${(() => {
            const ny = nut.yesterday;
            if (!ny.logged) return `<div class="ci-sub">Yesterday (${esc(nut.yLabel)}): no meals logged</div>`;
            const under = ny.target && (ny.logged - ny.target) < -100; // meaningfully below goal
            const fuelLabel = under ? 'Under-fuelling' : 'Fuelled adequately';
            const fuelCls = under ? 'bad' : 'ok';
            return `<div class="ci-sub">Yesterday (${esc(nut.yLabel)}): ${kcal(ny.logged)} / ${kcal(ny.target)} kcal · ${esc(ny.balLabel)}</div>
            <div class="ci-train-status ${fuelCls}">${under ? '✗ ' : '✓ '}${fuelLabel}</div>`;
          })()}
        </div>
        ${statusBlock(nSt, `FUELING ${nMet ? 'MET' : (nd.logged ? 'OFF' : 'PENDING')} (${kcal(nd.logged)} kcal)`, nText)}
      </div>
    </section>`;

  return `
  <section class="ci-box">
    <div class="ci-head">
      <h2>🧠 Coach Insights</h2>
      <div class="ci-head-right">
        <span class="ci-athlete">Athlete: ${esc(a.name)}${a.combatType ? ' · ' + esc(a.combatType) : ''}</span>
        <button type="button" class="hist-link ci-hist" data-coachhist="all">📈 History</button>
      </div>
    </div>
    ${banner}
    ${hydCard}
    ${sleepCard}
    ${bmCard}
    ${nutCard}
  </section>`;
}

/* ---- Daily sub-tab: body mass, sleep, hydration, nutrition ---- */
function dailyPanel(a, checkins) {
  if (!checkins.length) return `${dailyInsightBox(a, checkins)}<section class="panel"><p class="muted">No daily data yet for this athlete.</p></section>`;
  // The main view shows ONLY the interpretation cards. All charts + log tables
  // live in the History modal (opened from the Coach Insights header).
  return dailyInsightBox(a, checkins);
}

// Weekly calorie log table (logged vs target vs balance) for the coach.
function calorieLogTable(series) {
  const logged = series.filter((d) => d.logged > 0);
  if (!logged.length) return '<p class="muted">No calories logged in the last 7 days.</p>';
  const kcal = (n) => Math.round(n).toLocaleString('en-US');
  const rows = series.slice().reverse().map((d) => {
    const diff = d.logged - d.target;
    const cls = d.logged === 0 ? '' : Math.abs(diff) <= 150 ? 'cell-up' : diff < 0 ? 'cell-yellow' : 'cell-red';
    return `<tr><td>${esc(d.label)}</td><td>${d.logged ? kcal(d.logged) + ' kcal' : '—'}</td>
      <td>${kcal(d.target)} kcal</td>
      <td class="${cls}">${d.logged ? (diff > 0 ? '+' : '') + kcal(diff) + ' kcal' : '—'}</td></tr>`;
  }).join('');
  return `<div class="table-wrap"><table class="data-table"><thead><tr><th>Day</th><th>Logged</th><th>Target</th><th>Balance</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

// 7 SGT days ending today (for hydration weekly series).
function last7Days() {
  const out = [];
  const now = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400000);
    const key = sgtDay(d.toISOString());
    out.push({ key, label: key.slice(5) });
  }
  return out;
}

// Coach "History" modal — opens the full weekly chart + log table for one
// aspect (mirrors the athlete app's History links).
function openCoachHistory(kind, a) {
  const checkins = checkinsForAthlete(a.id);
  const days = groupByDay(checkins);
  let title = '', body = '';
  if (kind === 'all') {
    // All four weekly charts in one History modal (the charts moved here from
    // the main view).
    const goalMl = hydrationGoalMl(a, 0).total;
    const last7 = last7Days().map((d) => ({ label: d.label, ml: hydrationMlForDay(a.id, d.key) }));
    const calSeries = calorieWeekSeries(a);
    const bmSeries = days.map((d) => ({ label: d.label, kg: avg(d.items, (c) => c.body_mass_kg) })).filter((d) => d.kg != null);
    const sleepSeries = days.map((d) => ({ label: d.label, hours: avg(d.items.filter((c) => c.sleep_type !== 'Nap'), (c) => c.sleep_hours) })).filter((d) => d.hours != null);
    title = '📈 History';
    body = `
      <h3 class="hist-h3">💧 Hydration</h3><div class="hist-chart">${hydrationWeekChart(last7, goalMl)}</div>${hydrationLogTable(a)}
      <h3 class="hist-h3">🍽️ Nutrition</h3><div class="hist-chart">${calorieWeekChart(calSeries)}</div>${calorieLogTable(calSeries)}
      <h3 class="hist-h3">⚖️ Body Mass</h3><div class="hist-chart">${bodyMassWeekChart(bmSeries)}</div>${bodyMassLogTable(checkins)}
      <h3 class="hist-h3">😴 Sleep</h3><div class="hist-chart">${sleepChart(sleepSeries)}</div>${sleepLogTable(checkins)}`;
  } else if (kind === 'hydration') {
    const goalMl = hydrationGoalMl(a, 0).total;
    const last7 = last7Days().map((d) => ({ label: d.label, ml: hydrationMlForDay(a.id, d.key) }));
    title = '💧 Hydration history';
    body = `<div class="hist-chart">${hydrationWeekChart(last7, goalMl)}</div>${hydrationLogTable(a)}`;
  } else if (kind === 'nutrition') {
    const calSeries = calorieWeekSeries(a);
    title = '🍽️ Nutrition history';
    body = `<div class="hist-chart">${calorieWeekChart(calSeries)}</div>${calorieLogTable(calSeries)}`;
  } else if (kind === 'bodymass') {
    const bmSeries = days.map((d) => ({ label: d.label, kg: avg(d.items, (c) => c.body_mass_kg) })).filter((d) => d.kg != null);
    title = '⚖️ Body Mass history';
    body = `<div class="hist-chart">${bodyMassWeekChart(bmSeries)}</div>${bodyMassLogTable(checkins)}`;
  } else if (kind === 'sleep') {
    const sleepSeries = days.map((d) => ({ label: d.label, hours: avg(d.items.filter((c) => c.sleep_type !== 'Nap'), (c) => c.sleep_hours) })).filter((d) => d.hours != null);
    title = '😴 Sleep history';
    body = `<div class="hist-chart">${sleepChart(sleepSeries)}</div>${sleepLogTable(checkins)}`;
  } else { return; }
  modal(`${title} <span class="muted small">· ${esc(a.name)}</span>`, body);
}

function hydrationLogTable(a) {
  const goalMl = hydrationGoalMl(a, 0).total;
  const rows = last7Days().slice().reverse().map((d) => {
    const ml = hydrationMlForDay(a.id, d.key);
    const pct = goalMl > 0 ? Math.round((ml / goalMl) * 100) : 0;
    const ok = ml >= goalMl;
    const label = ok ? 'Goal met' : (pct >= 70 ? 'Near goal' : 'Below goal');
    const cls = ok ? 'green' : (pct >= 70 ? 'yellow' : 'red');
    return `<tr><td>${esc(d.label)}</td><td>${(ml / 1000).toFixed(1)} L</td><td>${pct}%</td>
      <td><span class="tier ${cls}">${label}</span></td></tr>`;
  }).join('');
  return `<div class="table-wrap"><table class="data-table"><thead><tr><th>Day</th><th>Intake</th><th>% of goal</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function sleepLogTable(checkins) {
  const nights = checkins.filter((c) => c.sleep_type !== 'Nap' && c.sleep_hours != null).slice().reverse();
  if (!nights.length) return '<p class="muted">No overnight sleep logged yet.</p>';
  const rows = nights.map((c) => {
    const h = c.sleep_hours;
    const tier = h >= 9 ? ['green-dark', 'Excellent'] : h >= 7 ? ['green', 'Sufficient'] : ['red', 'Underslept'];
    return `<tr><td>${esc(formatSgt(c.timestampUtc))}</td><td>${c.sleep_start && c.sleep_end ? esc(c.sleep_start + '–' + c.sleep_end) : '—'}</td>
      <td>${c.sleep_minutes != null ? formatHoursMinutes(c.sleep_minutes) : h + ' h'}</td><td><span class="tier ${tier[0]}">${tier[1]}</span></td></tr>`;
  }).join('');
  return `<div class="table-wrap"><table class="data-table"><thead><tr><th>Time (SGT)</th><th>Window</th><th>Duration</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

// Log-table helpers (shared, no <section> wrapper — used inside aspectSection).
function bodyMassLogTable(checkins) {
  const list = checkins.filter((c) => c.body_mass_kg != null).slice().reverse();
  if (!list.length) return '<p class="muted">No body-mass recordings yet.</p>';
  const rows = list.map((c, i) => {
    const prev = list[i + 1];
    const delta = prev && prev.body_mass_kg != null ? c.body_mass_kg - prev.body_mass_kg : null;
    const pct = (delta != null && prev.body_mass_kg) ? (delta / prev.body_mass_kg) * 100 : null;
    const deltaStr = delta == null ? '—' : `${delta > 0 ? '+' : ''}${delta.toFixed(1)} kg${pct != null ? ` (${pct > 0 ? '+' : ''}${pct.toFixed(1)}%)` : ''}`;
    return `<tr><td>${esc(formatSgt(c.timestampUtc))}</td><td>${c.body_mass_kg} kg</td><td class="${delta != null && delta < 0 ? 'cell-down' : delta > 0 ? 'cell-up' : ''}">${deltaStr}</td></tr>`;
  }).join('');
  return `<div class="table-wrap"><table class="data-table"><thead><tr><th>Time (SGT)</th><th>Body mass</th><th>Δ vs prev (kg / %)</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

/* ======================= Pain & Injury monitoring ======================= */
// Symptom severity buckets (used only for the training recommendation).
const EXTREME_SYMPTOMS = ['Sharp / sudden pain during movement', 'Localised joint swelling', 'Head knock with dizziness / confusion'];
const SLIGHT_SYMPTOMS = ['General dull muscle tightness / stiffness / fatigue', 'Visible instability'];

// All pain reports for an athlete (anything that located or scored pain).
function painReports(checkins) {
  return checkins.filter((c) => c.pain_region || c.pain_location || c.pain_rest != null || c.pain_move != null || c.pain_score != null || (c.pain_symptoms && c.pain_symptoms.length));
}
// The pain level for a report: the worst of rest/movement, else the legacy score.
function painLevelOf(c) {
  if (c.pain_rest != null || c.pain_move != null) return Math.max(c.pain_rest ?? 0, c.pain_move ?? 0);
  return c.pain_score ?? null;
}

// Per-region "latest" summary + a heat map { regionKey: level } for the body
// map. Only the most RECENT report per region counts for the heat.
function painByRegion(checkins) {
  const reports = painReports(checkins).filter((c) => c.pain_region);
  const byRegion = new Map();
  for (const c of reports) {
    const prev = byRegion.get(c.pain_region);
    if (!prev || new Date(c.timestampUtc) > new Date(prev.timestampUtc)) byRegion.set(c.pain_region, c);
  }
  const heat = {};
  const injured = {}; // { regionKey: true } when the latest report is flagged an injury
  for (const [key, c] of byRegion) {
    const lvl = painLevelOf(c); if (lvl != null) heat[key] = lvl;
    if (isInjuryReport(c)) injured[key] = true;
  }
  return { byRegion, heat, injured };
}

// A report counts as an INJURY (not just pain) when the athlete filled an
// injury-report field: a New/Recurring/Ongoing status, or when/how it happened.
function isInjuryReport(c) {
  return !!(c && (c.injury_status || c.injury_when));
}

// Change-over-time for a region: compares the latest level to the previous
// report, and to ~1 week ago. Returns a plain-language sentence or null.
function painChangeNote(checkins, regionKey) {
  const reports = painReports(checkins).filter((c) => c.pain_region === regionKey && painLevelOf(c) != null)
    .sort((x, y) => new Date(x.timestampUtc) - new Date(y.timestampUtc));
  if (reports.length < 2) return null;
  const latest = reports[reports.length - 1];
  const prev = reports[reports.length - 2];
  const lvlNow = painLevelOf(latest), lvlPrev = painLevelOf(prev);
  const diff = lvlNow - lvlPrev;
  const dir = diff < 0 ? 'decreased' : diff > 0 ? 'increased' : 'stayed the same';
  const sinceDays = Math.max(1, Math.round((new Date(latest.timestampUtc) - new Date(prev.timestampUtc)) / 86400000));
  const whenTxt = sinceDays === 1 ? 'since the day before' : `over the past ${sinceDays} days`;
  const cls = diff < 0 ? 'green' : diff > 0 ? 'red' : 'yellow';
  const txt = diff === 0
    ? `Pain has stayed at ${lvlNow}/10 ${whenTxt}.`
    : `Pain ${dir} from ${lvlPrev} to ${lvlNow} /10 ${whenTxt}.`;
  return { txt, cls, diff };
}

// Coach interpretation of the athlete's CURRENT pain/injury picture.
function painInsight(checkins) {
  const reports = painReports(checkins);
  if (!reports.length) return null;
  const latest = reports[reports.length - 1];
  const symptoms = latest.pain_symptoms || [];
  const level = painLevelOf(latest);

  // Head-injury flag — the most dangerous. Trips on a head/neck region OR the
  // head-knock symptom.
  const headSymptom = symptoms.some((s) => /head knock/i.test(s));
  const headRegion = reports.some((c) => isHeadRegion(c.pain_region));
  const headFlag = headSymptom || isHeadRegion(latest.pain_region) || headRegion;

  // Distinct SGT days with any pain report (how long it's been monitored).
  const painDays = new Set(reports.map((c) => c.sgtDay || sgtDay(c.timestampUtc))).size;

  // Training recommendation from symptoms + pain level (NOT an injury claim).
  const hasExtreme = symptoms.some((s) => EXTREME_SYMPTOMS.includes(s));
  const hasSlight = symptoms.some((s) => SLIGHT_SYMPTOMS.includes(s));
  let recommendation, recCls;
  if (headFlag) { recommendation = 'Do not train — assess head/neck first'; recCls = 'red'; }
  else if (hasExtreme || (level != null && level >= 7)) { recommendation = 'Rest / unable to train'; recCls = 'red'; }
  else if (hasSlight || (level != null && level >= 4)) { recommendation = 'Modify — light training only'; recCls = 'yellow'; }
  else { recommendation = 'No limiting symptoms — monitor'; recCls = 'green'; }

  // Pain descriptor from the worst of rest/movement.
  let painLabel, painCls;
  if (level == null) { painLabel = 'No pain rated'; painCls = ''; }
  else if (level >= 7) { painLabel = 'Severe pain'; painCls = 'red'; }
  else if (level >= 4) { painLabel = 'Moderate pain'; painCls = 'yellow'; }
  else if (level >= 1) { painLabel = 'Mild pain'; painCls = 'yellow'; }
  else { painLabel = 'No pain'; painCls = 'green'; }

  return {
    latest, symptoms, level, painLabel, painCls, recommendation, recCls, headFlag, painDays,
    regionName: latest.pain_region ? regionLabel(latest.pain_region) : (latest.pain_location || null),
    rest: latest.pain_rest, move: latest.pain_move,
    at: formatSgt(latest.timestampUtc),
    change: latest.pain_region ? painChangeNote(checkins, latest.pain_region) : null,
  };
}

/* ---- Pain & Injury sub-tab (coach) ---- */
function painPanel(a, checkins) {
  const p = painInsight(checkins);
  if (!p) return `<section class="insight-box"><h2>🤕 Injury</h2><p class="muted">No pain or injury reported yet.</p></section>`;

  const { heat, byRegion, injured } = painByRegion(checkins);
  const view = state.painView;
  const regions = BODY_REGIONS.filter((r) => r.view === view);

  // Which regions currently hurt (most-recent per region), newest first.
  const activeRegions = [...byRegion.values()].sort((x, y) => new Date(y.timestampUtc) - new Date(x.timestampUtc));

  // Injured areas = latest report flagged an injury. These get the red marker
  // on the map AND a dedicated "click here for more" callout.
  const injuredRegions = activeRegions.filter((c) => injured[c.pain_region]);

  const headBanner = p.headFlag
    ? `<div class="pain-head-warning">⚠️ <strong>Head / neck involvement flagged.</strong> Head injuries are the most dangerous — do not clear for training until a head/neck assessment is done.</div>`
    : '';

  // A callout box listing each injured area with a link into its full details.
  const injuryCallout = injuredRegions.length
    ? `<div class="injury-callout">
        <div class="injury-callout-head">🩹 ${injuredRegions.length} injured area${injuredRegions.length === 1 ? '' : 's'} reported</div>
        <ul class="injury-callout-list">
          ${injuredRegions.map((c) => {
            const lvl = painLevelOf(c);
            const status = c.injury_status ? ` · ${esc(c.injury_status)}` : '';
            return `<li>
              <span class="injury-callout-area">${esc(regionLabel(c.pain_region))}${lvl != null ? ` <span class="muted small">(pain ${lvl}/10)</span>` : ''}${status ? `<span class="muted small">${status}</span>` : ''}</span>
              <button type="button" class="injury-more-link" data-painregion="${esc(c.pain_region)}">Click here for more →</button>
            </li>`;
          }).join('')}
        </ul>
      </div>`
    : '';

  const row = (title, inner) => `<div class="insight-row"><div class="insight-k">${title}</div><div class="insight-v">${inner}</div></div>`;
  const levelTxt = p.level != null ? `<span class="muted small">· ${p.level}/10</span>` : '';

  // Clickable region chips below the map (injured ones carry a marker + class).
  const regionChips = activeRegions.length
    ? activeRegions.map((c) => {
        const lvl = painLevelOf(c);
        const cls = lvl >= 7 ? 'red' : lvl >= 4 ? 'yellow' : 'green';
        const inj = injured[c.pain_region];
        return `<button type="button" class="region-chip${inj ? ' injured' : ''}" data-painregion="${esc(c.pain_region)}">${inj ? '🩹 ' : ''}${esc(regionLabel(c.pain_region))} <span class="tier ${cls}">${lvl}/10</span></button>`;
      }).join('')
    : '<span class="muted small">No located pain yet.</span>';

  return `
    ${headBanner}
    <section class="insight-box pain-box">
      <h2>🤕 Injury <span class="muted small">· tap a highlighted area for details</span></h2>
      ${injuryCallout}
      <div class="pain-map-coach">
        <div class="pain-map">
          <div class="bm-toggle">
            <button type="button" class="bm-view-btn ${view === 'front' ? 'active' : ''}" data-painview="front">Front</button>
            <button type="button" class="bm-view-btn ${view === 'back' ? 'active' : ''}" data-painview="back">Back</button>
          </div>
          ${bodyMap(regions, { view, heat, injured, clickable: true })}
          <div class="region-chips">${regionChips}</div>
        </div>
        <div class="pain-readout">
          ${row('Current pain', `<span class="tier ${p.painCls}">${esc(p.painLabel)}</span> ${levelTxt}${p.regionName ? `<div class="muted small">Area: ${esc(p.regionName)}</div>` : ''}`)}
          ${row('Recommendation', `<span class="tier ${p.recCls}">${esc(p.recommendation)}</span>`)}
          ${row('Symptoms', p.symptoms.length ? p.symptoms.map((s) => `<span class="pill">${esc(s)}</span>`).join(' ') : '<span class="muted">none reported</span>')}
          ${p.change ? row('Trend', `<span class="tier ${p.change.cls}">${esc(p.change.txt)}</span>`) : ''}
          ${row('Monitoring', `<strong>${p.painDays}</strong> day${p.painDays === 1 ? '' : 's'} with a pain report`)}
          <div class="muted small insight-foot">Latest report: ${esc(p.at)}</div>
        </div>
      </div>
    </section>`;
}

// Region detail modal (coach): injury questionnaire answers + a pain-over-time
// chart for THIS body region. Opened by clicking a highlighted area/chip.
function openRegionDetail(a, checkins, regionKey) {
  const region = bodyRegion(regionKey);
  const reports = painReports(checkins).filter((c) => c.pain_region === regionKey)
    .sort((x, y) => new Date(x.timestampUtc) - new Date(y.timestampUtc));
  if (!reports.length) return;
  const latest = reports[reports.length - 1];
  const series = reports.map((c) => ({ label: sgtDay(c.timestampUtc).slice(5), pain: painLevelOf(c) }));
  const firstDay = sgtDay(reports[0].timestampUtc);
  const change = painChangeNote(checkins, regionKey);
  const head = isHeadRegion(regionKey);

  const logRows = reports.slice().reverse().map((c) => {
    const lvl = painLevelOf(c);
    return `<tr>
      <td>${esc(formatSgt(c.timestampUtc))}</td>
      <td class="${(lvl ?? 0) >= 6 ? 'cell-red' : ''}">${lvl ?? '—'}</td>
      <td>${c.injury_status ? `<span class="pill">${esc(c.injury_status)}</span>` : '—'}</td>
      <td>${esc(c.injury_when || '—')}</td>
      <td>${esc(c.pain_description || '—')}</td></tr>`;
  }).join('');

  const body = `
    ${head ? `<div class="pain-head-warning">⚠️ Head / neck region — treat as high priority.</div>` : ''}
    <div class="hist-summary">
      <div class="hist-stat"><span class="hist-stat-k">Reports</span><span class="hist-stat-v">${reports.length}</span></div>
      <div class="hist-stat"><span class="hist-stat-k">First reported</span><span class="hist-stat-v">${esc(firstDay)}</span></div>
      <div class="hist-stat"><span class="hist-stat-k">Latest pain</span><span class="hist-stat-v accent">${painLevelOf(latest) ?? '—'}/10</span></div>
      <div class="hist-stat"><span class="hist-stat-k">Status</span><span class="hist-stat-v">${esc(latest.injury_status || '—')}</span></div>
    </div>
    ${change ? `<p class="pain-change ${change.cls}">${esc(change.txt)}</p>` : ''}
    <h3 class="hist-h3">How long it's been going on</h3>
    <div class="hist-chart">${regionPainChart(series)}</div>
    <h3 class="hist-h3">Injury report (athlete-reported)</h3>
    <div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Pain</th><th>Status</th><th>When</th><th>How it happened / remarks</th></tr></thead><tbody>${logRows}</tbody></table></div>`;

  modal(`${region ? esc(region.name) : 'Area'} — injury`, body);
}

// AI-style interpretation of how hard the most recent training was for the athlete.
function trainingInsight(checkins) {
  const sessions = checkins.filter((c) => c.srpe != null || c.duration_mins != null || c.intensity_level);
  if (!sessions.length) return null;
  const c = sessions[sessions.length - 1];
  const srpe = c.srpe, dur = c.duration_mins, load = c.workload, type = c.intensity_level;

  // Difficulty bucket from sRPE (session RPE 1–10).
  let difficulty, dCls;
  if (srpe == null) { difficulty = 'Not rated'; dCls = ''; }
  else if (srpe >= 9) { difficulty = 'Maximal / very hard'; dCls = 'red'; }
  else if (srpe >= 7) { difficulty = 'Hard'; dCls = 'red'; }
  else if (srpe >= 5) { difficulty = 'Moderate'; dCls = 'yellow'; }
  else if (srpe >= 3) { difficulty = 'Light'; dCls = 'green'; }
  else { difficulty = 'Very easy / recovery'; dCls = 'green'; }

  // A plain-language description combining type, RPE, duration and workload,
  // benchmarked against the athlete's own recent average workload.
  const recentLoads = sessions.map((s) => s.workload).filter((v) => v != null);
  const avgLoad = recentLoads.length ? recentLoads.reduce((s, v) => s + v, 0) / recentLoads.length : null;
  let vsAvg = '';
  if (load != null && avgLoad) {
    const ratio = load / avgLoad;
    vsAvg = ratio >= 1.3 ? 'Above usual load' : ratio <= 0.7 ? 'Below usual load' : 'Normal load';
  }
  const parts = [];
  if (type) parts.push(type);
  if (dur != null) parts.push(`${dur} min`);
  if (srpe != null) parts.push(`RPE ${srpe}`);
  const describe = parts.length ? parts.join(' · ') : 'Session logged';

  // Short, punchy interpretation (a few words, not a paragraph).
  const narrative = srpe == null
    ? 'No RPE — difficulty unknown.'
    : `${difficulty}.${vsAvg ? ' ' + vsAvg + '.' : ''}`;

  return { difficulty, dCls, describe, narrative, at: formatSgt(c.timestampUtc) };
}

function trainingInsightBox(checkins) {
  const t = trainingInsight(checkins);
  if (!t) return `<section class="insight-box"><h2>🔥 Training Load</h2><p class="muted">No training sessions logged yet.</p></section>`;
  const row = (title, inner) => `<div class="insight-row"><div class="insight-k">${title}</div><div class="insight-v">${inner}</div></div>`;
  return `
  <section class="insight-box">
    <h2>🔥 Training Load</h2>
    ${row('Difficulty', `<span class="tier ${t.dCls}">${esc(t.difficulty)}</span>`)}
    ${row('Session', `<strong>${esc(t.describe)}</strong>`)}
    ${row('Interpretation', `<div class="insight-ai">💡 ${esc(t.narrative)}</div>`)}
    <div class="muted small insight-foot">Latest session: ${esc(t.at)}</div>
  </section>`;
}

/* ---- Training sub-tab: training load ---- */
function trainingPanel(a, checkins) {
  if (!checkins.length) return `${trainingInsightBox(checkins)}<section class="panel"><p class="muted">No training data yet for this athlete.</p></section>`;
  const days = groupByDay(checkins);
  const srpeSeries = days.map((d) => ({ label: d.label, srpe: avg(d.items, (c) => c.srpe) })).filter((d) => d.srpe != null);

  const rawRows = checkins.filter((c) => c.srpe != null || c.intensity_level || c.duration_mins != null)
    .slice().reverse().map((c) => `<tr>
        <td>${esc(formatSgt(c.timestampUtc))}</td>
        <td>${esc(c.intensity_level || '—')}</td>
        <td>${c.srpe ?? '—'}</td>
        <td>${c.duration_mins ?? '—'}</td>
        <td>${c.workload ?? '—'}</td>
      </tr>`).join('');

  return `
    ${trainingInsightBox(checkins)}
    <div class="charts">
      <div class="chart-card">${srpeChart(srpeSeries)}</div>
    </div>
    <section class="panel"><h3>Training sessions</h3>
      <div class="table-wrap"><table class="data-table"><thead><tr>
        <th>SGT</th><th>Intensity</th><th>sRPE</th><th>Dur</th><th>Workload</th>
      </tr></thead><tbody>${rawRows || '<tr><td colspan="5" class="muted">No training data</td></tr>'}</tbody></table></div>
    </section>`;
}

/* ---------------------------- Weekly Trends tab -------------------------- */
// Top level: choose a category (Psychological / Physiological); each category
// then has its own per-metric sub-tabs. Everything is trended per ISO week.
function trendsPanel(a) {
  const catBar = `
    <div class="subtabs cat-tabs">
      <button class="subtab ${state.trendsCat === 'psych' ? 'active' : ''}" data-tcat="psych">🧠 Psychological</button>
      <button class="subtab ${state.trendsCat === 'physio' ? 'active' : ''}" data-tcat="physio">🫀 Physiological</button>
    </div>`;
  const body = state.trendsCat === 'physio' ? physioTrends(a) : psychTrends(a);
  return catBar + body;
}

// --- Psychological weekly trends (per questionnaire total score) ---
function psychTrends(a) {
  const logs = mentalLogsForAthlete(a.id);
  if (!logs.length) return '<section class="panel"><p class="muted">No psychological (mental log) data yet for this athlete, so there are no weekly trends to show. Athletes complete these in the Mental log of the Input app.</p></section>';

  // Group submissions by ISO week (SGT-anchored), preserving chronological order.
  const weeks = new Map(); // key -> { key, label, start, logs: [] }
  for (const m of logs) {
    const w = sgtWeek(m.timestampUtc);
    if (!weeks.has(w.key)) weeks.set(w.key, { ...w, logs: [] });
    weeks.get(w.key).logs.push(m);
  }
  const weekList = [...weeks.values()].sort((x, y) => (x.key < y.key ? -1 : 1));

  // Average of a per-log score across a week's submissions (ignoring missing).
  const weekAvg = (wk, scoreFn) => {
    const vals = wk.logs.map(scoreFn).filter((v) => v != null);
    return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
  };

  // Per-questionnaire total-score extractor from a single mental-log record.
  const totals = {
    restq: (m) => { const s = m.responses && m.responses.restq ? scoreRestq(m.responses.restq) : null; return s ? s.recoveryStressBalance : null; },
    poms: (m) => { const s = m.responses && m.responses.poms ? scorePoms(m.responses.poms) : null; return s ? s.tmd : null; },
    tsci: (m) => { const s = m.responses && m.responses.tsci ? scoreTsci(m.responses.tsci) : null; return s ? s.score : null; },
    sms: (m) => { const s = m.responses && m.responses.sms ? scoreSms(m.responses.sms) : null; return s ? s.rai : null; },
  };

  const mkSeries = (fn) => weekList.map((wk) => ({ label: wk.label, value: weekAvg(wk, fn) }));

  // One descriptor per questionnaire: how to build its chart + table cell.
  const QS = [
    { key: 'restq', sub: 'stress', label: '🔋 Stress (RESTQ)', fn: totals.restq, dp: 1, signed: true,
      opts: { title: 'RESTQ total — Recovery − Stress (higher is better)', min: -6, max: 6, ref: 0, refLabel: 'balanced', emptyMsg: 'No RESTQ submissions yet' } },
    { key: 'poms', sub: 'mood', label: '🎭 Mood (POMS)', fn: totals.poms, dp: 0, signed: false,
      opts: { title: 'POMS total — Mood Disturbance (lower is better)', ref: 100, refLabel: 'neutral 100', emptyMsg: 'No POMS submissions yet' } },
    { key: 'tsci', sub: 'confidence', label: '💪 Confidence (TSCI)', fn: totals.tsci, dp: 1, signed: false,
      opts: { title: 'TSCI total — Sport-Confidence (1–9, higher is better)', min: 1, max: 9, ref: 5, refLabel: 'midpoint 5', emptyMsg: 'No TSCI submissions yet' } },
    { key: 'sms', sub: 'motivation', label: '🚀 Motivation (SMS-II)', fn: totals.sms, dp: 1, signed: true,
      opts: { title: 'SMS-II total — Relative Autonomy Index (higher is better)', ref: 0, refLabel: '0', emptyMsg: 'No SMS-II submissions yet' } },
  ];

  // Psychology sub-tabs: All, then one per questionnaire.
  const subs = [{ sub: 'all', label: '📊 All' }, ...QS.map((q) => ({ sub: q.sub, label: q.label }))];
  const subBar = `<div class="subtabs">${subs.map((s) =>
    `<button class="subtab ${state.trendsSub === s.sub ? 'active' : ''}" data-tsub="${s.sub}">${s.label}</button>`).join('')}</div>`;

  const fmt = (v, dp, signed) => (v == null ? '—' : (signed && v > 0 ? '+' : '') + v.toFixed(dp));
  const chartCard = (q) => `<div class="chart-card">${weeklyTrendChart(mkSeries(q.fn), q.opts)}</div>`;

  const totalsTable = (list) => `
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>Week</th><th>#</th>${list.map((q) => `<th title="${esc(q.opts.title)}">${esc(q.label.replace(/^[^ ]+ /, ''))}</th>`).join('')}</tr></thead>
      <tbody>${weekList.slice().reverse().map((wk) => `
        <tr><td>${esc(wk.label)} <span class="muted small">(wk of ${esc(wk.start)})</span></td>
        <td>${wk.logs.length}</td>
        ${list.map((q) => `<td>${fmt(weekAvg(wk, q.fn), q.dp, q.signed)}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div>`;

  let body;
  if (state.trendsSub === 'all') {
    body = `
      <div class="charts">${QS.map(chartCard).join('')}</div>
      <section class="panel"><h3>📈 Weekly totals — ${esc(a.name)}</h3>${totalsTable(QS)}</section>`;
  } else {
    const q = QS.find((x) => x.sub === state.trendsSub);
    body = `
      <div class="charts">${chartCard(q)}</div>
      <section class="panel"><h3>📈 ${esc(q.label)} — weekly totals · ${esc(a.name)}</h3>${totalsTable([q])}</section>`;
  }

  return `
    <div class="muted small view-hint">Weekly trend of each questionnaire's <strong>total score</strong> (${weekList.length} week${weekList.length === 1 ? '' : 's'} with data). A week with multiple submissions is averaged.</div>
    ${subBar}
    ${body}`;
}

// --- Physiological weekly trends (key metrics averaged per ISO week) ---
function physioTrends(a) {
  const checkins = checkinsForAthlete(a.id);
  if (!checkins.length) return '<section class="panel"><p class="muted">No physiological data yet for this athlete, so there are no weekly trends to show. Athletes log these in the Daily &amp; Training logs of the Input app.</p></section>';

  // Group check-ins by ISO week (SGT-anchored).
  const weeks = new Map();
  for (const c of checkins) {
    const w = sgtWeek(c.timestampUtc);
    if (!weeks.has(w.key)) weeks.set(w.key, { ...w, items: [] });
    weeks.get(w.key).items.push(c);
  }
  const weekList = [...weeks.values()].sort((x, y) => (x.key < y.key ? -1 : 1));

  // Weekly average of a per-check-in field (ignoring missing values).
  const weekAvg = (wk, pick) => {
    const vals = wk.items.map(pick).filter((v) => v != null);
    return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
  };

  // Weekly hydration % of goal: average, across the 7 days of that ISO week, of
  // each day's intake as a % of the athlete's baseline daily goal. Hydration is
  // stored per-day (not per check-in), so it has its own week-value function.
  const goalMl = hydrationGoalMl(a, 0).total;
  const weekHydrationPct = (wk) => {
    if (goalMl <= 0) return null;
    const start = new Date(wk.start + 'T00:00:00Z');
    let sum = 0, n = 0;
    for (let i = 0; i < 7; i++) {
      const d = new Date(start.getTime() + i * 86400000);
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
      const ml = hydrationMlForDay(a.id, key);
      if (ml > 0) { sum += (ml / goalMl) * 100; n += 1; }
    }
    return n ? sum / n : null;
  };

  // One descriptor per physiological metric: how to pull its value + chart it.
  // Most use `pick` (per-check-in); hydration uses `weekValue` (per-week).
  const MS = [
    { sub: 'pain', label: '🤕 Pain (NPRS)', pick: (c) => c.pain_score, dp: 1,
      opts: { title: 'Pain — NPRS 0–10 (lower is better)', min: 0, max: 10, ref: 3, refLabel: 'watch ≥3', emptyMsg: 'No pain data yet' } },
    { sub: 'load', label: '🔥 Workload', pick: (c) => c.workload, dp: 0,
      opts: { title: 'Training workload — sRPE × min (per session)', emptyMsg: 'No training-load data yet' } },
    { sub: 'sleep', label: '😴 Sleep (h)', pick: (c) => (c.sleep_type !== 'Nap' ? c.sleep_hours : null), dp: 1,
      opts: { title: 'Overnight sleep — hours (7–10 h recommended)', min: 0, max: 12, ref: 7, refLabel: '7 h', emptyMsg: 'No sleep data yet' } },
    { sub: 'mass', label: '⚖️ Body mass', pick: (c) => c.body_mass_kg, dp: 1,
      opts: { title: 'Body mass — kg', emptyMsg: 'No body-mass data yet' } },
    { sub: 'hydration', label: '💧 Hydration %', weekValue: weekHydrationPct, dp: 0, unit: '%',
      opts: { title: 'Hydration — % of daily goal (100% = goal met)', min: 0, max: 150, ref: 100, refLabel: '100% goal', unit: '%', emptyMsg: 'No hydration data yet' } },
  ];

  // Value for a week, from either a per-check-in pick or a per-week function.
  const metricValue = (wk, m) => (m.weekValue ? m.weekValue(wk) : weekAvg(wk, m.pick));

  const subs = [{ sub: 'all', label: '📊 All' }, ...MS.map((m) => ({ sub: m.sub, label: m.label }))];
  const subBar = `<div class="subtabs">${subs.map((s) =>
    `<button class="subtab ${state.trendsPhysioSub === s.sub ? 'active' : ''}" data-tpsub="${s.sub}">${s.label}</button>`).join('')}</div>`;

  const mkSeries = (m) => weekList.map((wk) => ({ label: wk.label, value: metricValue(wk, m) }));
  const chartCard = (m) => `<div class="chart-card">${weeklyTrendChart(mkSeries(m), m.opts)}</div>`;
  const fmt = (v, dp) => (v == null ? '—' : v.toFixed(dp));

  const totalsTable = (list) => `
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>Week</th><th>#</th>${list.map((m) => `<th title="${esc(m.opts.title)}">${esc(m.label.replace(/^[^ ]+ /, ''))}</th>`).join('')}</tr></thead>
      <tbody>${weekList.slice().reverse().map((wk) => `
        <tr><td>${esc(wk.label)} <span class="muted small">(wk of ${esc(wk.start)})</span></td>
        <td>${wk.items.length}</td>
        ${list.map((m) => { const v = metricValue(wk, m); return `<td>${fmt(v, m.dp)}${m.unit === '%' && v != null ? '%' : ''}</td>`; }).join('')}</tr>`).join('')}
      </tbody></table></div>`;

  let body;
  if (state.trendsPhysioSub === 'all') {
    body = `
      <div class="charts">${MS.map(chartCard).join('')}</div>
      <section class="panel"><h3>📈 Physiological weekly averages — ${esc(a.name)}</h3>${totalsTable(MS)}</section>`;
  } else {
    const m = MS.find((x) => x.sub === state.trendsPhysioSub) || MS[0];
    body = `
      <div class="charts">${chartCard(m)}</div>
      <section class="panel"><h3>📈 ${esc(m.label)} — weekly averages · ${esc(a.name)}</h3>${totalsTable([m])}</section>`;
  }

  return `
    <div class="muted small view-hint">Weekly average of each physiological metric (${weekList.length} week${weekList.length === 1 ? '' : 's'} with data). Multiple logs in a week are averaged.</div>
    ${subBar}
    ${body}`;
}

/* ---------------------------- Psychological tab --------------------------- */
function psychPanel(a) {
  const logs = mentalLogsForAthlete(a.id);
  if (!logs.length) return '<section class="panel"><p class="muted">No psychological (mental log) data yet for this athlete. Athletes complete these in the Mental log of the Input app.</p></section>';

  // The submission currently being viewed: the one the coach picked from the
  // history table, else the most recent.
  const selected = logs.find((m) => m.id === state.selectedMentalLog) || logs[logs.length - 1];
  const isLatest = selected === logs[logs.length - 1];

  // Scored results for the viewed submission
  const restq = selected.responses && selected.responses.restq ? scoreRestq(selected.responses.restq) : null;
  const poms = selected.responses && selected.responses.poms ? scorePoms(selected.responses.poms) : null;
  const tsci = selected.responses && selected.responses.tsci ? scoreTsci(selected.responses.tsci) : null;
  const sms = selected.responses && selected.responses.sms ? scoreSms(selected.responses.sms) : null;

  // Trend series across all logs
  const restqTrend = logs.map((m) => { const s = m.responses && m.responses.restq ? scoreRestq(m.responses.restq) : null; return s ? { label: (m.sgtDay || sgtDay(m.timestampUtc)).slice(5), stress: s.stressIndex, recovery: s.recoveryIndex } : null; }).filter(Boolean);
  const tmdTrend = logs.map((m) => { const s = m.responses && m.responses.poms ? scorePoms(m.responses.poms) : null; return s ? { label: (m.sgtDay || sgtDay(m.timestampUtc)).slice(5), tmd: s.tmd } : null; }).filter(Boolean);
  const tsciTrend = logs.map((m) => { const s = m.responses && m.responses.tsci ? scoreTsci(m.responses.tsci) : null; return s ? { label: (m.sgtDay || sgtDay(m.timestampUtc)).slice(5), score: s.score } : null; }).filter(Boolean);
  const raiTrend = logs.map((m) => { const s = m.responses && m.responses.sms ? scoreSms(m.responses.sms) : null; return s ? { label: (m.sgtDay || sgtDay(m.timestampUtc)).slice(5), rai: s.rai } : null; }).filter(Boolean);

  const headline = `
    <div class="psych-summary">
      <div class="psych-kpi ${tsci && tsci.score != null ? '' : 'empty'}">
        <span class="kpi-label">💪 Confidence (TSCI)</span>
        <span class="kpi-value">${tsci && tsci.score != null ? tsci.score.toFixed(1) + ' / 9' : '—'}</span>
        <span class="kpi-sub">${tsci && tsci.band ? tsci.band : 'no data'}</span>
      </div>
      <div class="psych-kpi ${poms && poms.tmd != null ? '' : 'empty'}">
        <span class="kpi-label">🎭 Mood (POMS TMD)</span>
        <span class="kpi-value">${poms && poms.tmd != null ? poms.tmd.toFixed(0) : '—'}</span>
        <span class="kpi-sub">lower is better (neutral 100)</span>
      </div>
      <div class="psych-kpi ${restq && restq.recoveryStressBalance != null ? '' : 'empty'}">
        <span class="kpi-label">🔋 Stress/Recovery (RESTQ)</span>
        <span class="kpi-value">${restq && restq.recoveryStressBalance != null ? (restq.recoveryStressBalance > 0 ? '+' : '') + restq.recoveryStressBalance.toFixed(1) : '—'}</span>
        <span class="kpi-sub">recovery − stress (higher is better)</span>
      </div>
      <div class="psych-kpi ${sms && sms.rai != null ? '' : 'empty'}">
        <span class="kpi-label">🚀 Motivation (SMS-II RAI)</span>
        <span class="kpi-value">${sms && sms.rai != null ? (sms.rai > 0 ? '+' : '') + sms.rai.toFixed(1) : '—'}</span>
        <span class="kpi-sub">autonomy index (higher is better)</span>
      </div>
    </div>`;

  const sections = [
    { q: 'restq', title: '🔋 Stress — RESTQ-Sport', profile: restq ? restqProfileChart(restq) : null, trend: restqTrend.length ? restqBalanceChart(restqTrend) : null },
    { q: 'poms', title: '🎭 Mood — Profile of Mood States', profile: poms ? pomsProfileChart(poms) : null, trend: tmdTrend.length ? pomsTmdChart(tmdTrend) : null },
    { q: 'tsci', title: '💪 Confidence — Vealey TSCI', profile: null, trend: tsciTrend.length ? tsciChart(tsciTrend) : null },
    { q: 'sms', title: '🚀 Motivation — SMS-II', profile: sms ? smsProfileChart(sms) : null, trend: raiTrend.length ? smsRaiChart(raiTrend) : null },
  ].map((s) => {
    const charts = [s.profile, s.trend].filter(Boolean);
    return `<section class="panel">
      <h3>${s.title} <span class="muted small">· viewing: ${esc(formatSgt(selected.timestampUtc))}${isLatest ? ' (latest)' : ''}</span></h3>
      ${charts.length ? `<div class="charts">${charts.map((c) => `<div class="chart-card">${c}</div>`).join('')}</div>`
        : '<p class="muted">No submissions for this questionnaire yet.</p>'}
    </section>`;
  }).join('');

  // Clickable history — pick any past submission to view its scored results.
  const historyRows = logs.slice().reverse().map((m) => {
    const done = Object.keys(QUESTIONNAIRES).filter((k) => m.responses && m.responses[k] && Object.keys(m.responses[k]).length);
    const sel = m.id === selected.id;
    return `<tr class="history-row ${sel ? 'sel' : ''}" data-mlog="${m.id}" title="View this submission's results">
      <td>${esc(formatSgt(m.timestampUtc))}${sel ? ' <span class="pill ok">viewing</span>' : ''}</td>
      <td>${done.map((k) => `<span class="pill">${QUESTIONNAIRES[k].shortTitle}</span>`).join(' ') || '—'}</td></tr>`;
  }).join('');

  return `
    <div class="muted small view-hint">Viewing submission from <strong>${esc(formatSgt(selected.timestampUtc))}</strong>${isLatest ? ' (latest)' : ''} — click any row in the history below to look back at an earlier date/time.</div>
    ${headline}
    ${sections}
    <section class="panel"><h3>🕒 Mental log history <span class="muted small">· ${logs.length} submission${logs.length === 1 ? '' : 's'} · click a row to view</span></h3>
      <div class="table-wrap"><table class="data-table" style="max-width:640px">
        <thead><tr><th>Time (SGT)</th><th>Questionnaires</th></tr></thead><tbody>${historyRows}</tbody></table></div>
    </section>`;
}

/* ------------------------------ Bootstrap ------------------------------- */
async function boot() {
  // Paint immediately from the local cache. If the first render throws, show a
  // visible message instead of a blank page.
  try {
    render();
  } catch (e) {
    if (root) {
      root.innerHTML = `<div style="max-width:640px;margin:40px auto;padding:20px;font-family:system-ui,sans-serif;color:#e8eef4;background:#141b23;border:1px solid #27313c;border-radius:12px">
        <h2 style="margin:0 0 8px">Something went wrong loading the dashboard</h2>
        <p style="color:#8b9aab">${esc(e && e.message || e)}</p>
        <button onclick="location.reload()" style="background:#ff6b35;color:#fff;border:0;border-radius:8px;padding:10px 18px;font-weight:700;cursor:pointer">Reload</button>
      </div>`;
    }
    console.error('Initial render failed:', e);
    return;
  }
  // Connect to the backend in the background; never block/blank the UI.
  try {
    await resolveBackend();
    render(); // reflect the resolved sync badge
    if (isShared()) {
      pullState().then((changed) => { if (changed) render(); }).catch(() => {});
      startSync(render);
    }
  } catch (e) { console.warn('Backend unavailable — using local data only:', e && e.message); }
}

window.addEventListener('error', (ev) => {
  const el = document.getElementById('app');
  if (el && !el.querySelector('header, .coach-grid, .panel, .detail-head')) {
    el.innerHTML = `<div style="max-width:640px;margin:40px auto;padding:20px;font-family:system-ui,sans-serif;color:#e8eef4;background:#141b23;border:1px solid #27313c;border-radius:12px">
      <h2 style="margin:0 0 8px">Couldn't start the dashboard</h2>
      <p style="color:#8b9aab">${(ev && ev.message) || 'Script error'} — try a hard refresh (Ctrl/Cmd+Shift+R).</p>
      <button onclick="location.reload()" style="background:#ff6b35;color:#fff;border:0;border-radius:8px;padding:10px 18px;font-weight:700;cursor:pointer">Reload</button>
    </div>`;
  }
});

boot();
