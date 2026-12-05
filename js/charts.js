// charts.js — tiny zero-dependency SVG chart renderers.
// Each returns an SVG string. Designed for small multi-series dashboards.

const NS = 'http://www.w3.org/2000/svg';
const W = 560, H = 240, P = { t: 20, r: 20, b: 44, l: 44 };

function scaleX(i, n) {
  const inner = W - P.l - P.r;
  return n <= 1 ? P.l + inner / 2 : P.l + (i / (n - 1)) * inner;
}
function scaleY(v, min, max) {
  const inner = H - P.t - P.b;
  if (max === min) return P.t + inner / 2;
  return P.t + inner - ((v - min) / (max - min)) * inner;
}

function axes(min, max, labels, { yFmt = (v) => v, title = '' } = {}) {
  const inner = H - P.t - P.b;
  let g = '';
  // y grid + labels (5 ticks)
  for (let k = 0; k <= 4; k++) {
    const v = min + ((max - min) * k) / 4;
    const y = P.t + inner - (inner * k) / 4;
    g += `<line x1="${P.l}" y1="${y}" x2="${W - P.r}" y2="${y}" class="grid"/>`;
    g += `<text x="${P.l - 6}" y="${y + 4}" class="ytick">${yFmt(v)}</text>`;
  }
  // x labels (thin out if many)
  const step = Math.ceil(labels.length / 7) || 1;
  labels.forEach((lab, i) => {
    if (i % step !== 0 && i !== labels.length - 1) return;
    const x = scaleX(i, labels.length);
    g += `<text x="${x}" y="${H - P.b + 16}" class="xtick">${lab}</text>`;
  });
  const titleEl = title ? `<text x="${W / 2}" y="12" class="chart-title">${title}</text>` : '';
  return titleEl + g;
}

function svgWrap(inner) {
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" xmlns="${NS}">${inner}</svg>`;
}

function path(points) {
  if (!points.length) return '';
  return 'M' + points.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L ');
}

function emptyChart(msg) {
  return svgWrap(`<text x="${W / 2}" y="${H / 2}" class="empty">${msg || 'No data yet'}</text>`);
}

/* 1. ROM progression vs 100% baseline */
export function romChart(series) {
  // series: [{ label, pct }]
  if (!series.length) return emptyChart('No ROM data yet');
  const labels = series.map((s) => s.label);
  const min = 0, max = 100;
  const pts = series.map((s, i) => ({ x: scaleX(i, series.length), y: scaleY(s.pct, min, max) }));
  const baselineY = scaleY(100, min, max);
  const sixtyY = scaleY(60, min, max);
  const dots = pts.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="3" class="dot-blue"/>`).join('');
  return svgWrap(
    axes(min, max, labels, { yFmt: (v) => v.toFixed(0) + '%', title: 'ROM Progression (% of baseline)' }) +
    `<line x1="${P.l}" y1="${baselineY}" x2="${W - P.r}" y2="${baselineY}" class="baseline"/>` +
    `<text x="${W - P.r}" y="${baselineY - 4}" class="ann">100% baseline</text>` +
    `<line x1="${P.l}" y1="${sixtyY}" x2="${W - P.r}" y2="${sixtyY}" class="threshold"/>` +
    `<text x="${W - P.r}" y="${sixtyY - 4}" class="ann red">60% alert</text>` +
    `<path d="${path(pts)}" class="line-blue"/>` + dots
  );
}

/* 2a. sRPE training load — bar chart (one bar per day) */
export function srpeChart(series) {
  // series: [{ label, srpe }]
  const data = series.filter((s) => s.srpe != null);
  if (!data.length) return emptyChart('No session RPE data yet');
  const labels = data.map((s) => s.label);
  const min = 0, max = 10;
  const inner = H - P.t - P.b;
  const bw = Math.max(6, ((W - P.l - P.r) / data.length) * 0.5);
  let bars = '';
  data.forEach((s, i) => {
    const x = scaleX(i, data.length);
    const y = scaleY(s.srpe, min, max);
    bars += `<rect x="${x - bw / 2}" y="${y}" width="${bw}" height="${P.t + inner - y}" class="bar-srpe"/>`;
  });
  return svgWrap(
    axes(min, max, labels, { yFmt: (v) => v.toFixed(0), title: 'Session RPE per Day (1–10)' }) + bars
  );
}

/* 2b. Pain progression — line chart (NPRS per day) */
export function painChart(series) {
  // series: [{ label, pain }]
  const data = series.filter((s) => s.pain != null);
  if (!data.length) return emptyChart('No pain data yet');
  const labels = data.map((s) => s.label);
  const min = 0, max = 10;
  const pts = data.map((s, i) => ({ x: scaleX(i, data.length), y: scaleY(s.pain, min, max) }));
  const dots = pts.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="3" class="dot-red"/>`).join('');
  return svgWrap(
    axes(min, max, labels, { yFmt: (v) => v.toFixed(0), title: 'Pain Progression — NPRS per Day (0–10)' }) +
    `<path d="${path(pts)}" class="line-red"/>` + dots
  );
}

/* 3. Hydration & weight loss — pre/post bars + fluid loss % line */
export function hydrationChart(series) {
  // series: [{ label, pre, post, lossPct }]
  if (!series.length) return emptyChart('No weight data yet');
  const labels = series.map((s) => s.label);
  const weights = series.flatMap((s) => [s.pre, s.post]).filter((v) => v != null);
  const wMin = Math.floor(Math.min(...weights) - 1);
  const wMax = Math.ceil(Math.max(...weights) + 1);
  const inner = H - P.t - P.b;
  const bw = Math.max(5, ((W - P.l - P.r) / series.length) * 0.3);
  let bars = '';
  series.forEach((s, i) => {
    const x = scaleX(i, series.length);
    if (s.pre != null) {
      const y = scaleY(s.pre, wMin, wMax);
      bars += `<rect x="${x - bw - 1}" y="${y}" width="${bw}" height="${P.t + inner - y}" class="bar-pre"/>`;
    }
    if (s.post != null) {
      const y = scaleY(s.post, wMin, wMax);
      bars += `<rect x="${x + 1}" y="${y}" width="${bw}" height="${P.t + inner - y}" class="bar-post"/>`;
    }
  });
  return svgWrap(
    axes(wMin, wMax, labels, { yFmt: (v) => v.toFixed(1), title: 'Pre (dark) vs Post (light) Body Mass (kg)' }) +
    bars
  );
}

/* 4. Sleep progression — line chart of hours slept per day, with a 6h guide */
export function sleepChart(series) {
  // series: [{ label, hours }]
  if (!series.length) return emptyChart('No sleep data yet');
  const labels = series.map((s) => s.label);
  const min = 0;
  const max = Math.max(11, Math.ceil(Math.max(...series.map((s) => s.hours ?? 0))));
  const pts = series.map((s, i) => ({ x: scaleX(i, series.length), y: scaleY(s.hours ?? 0, min, max), hours: s.hours }));
  const lowY = scaleY(7, min, max);
  const highY = scaleY(10, min, max);
  // dots: within the 7–10h band = green, below 7 = yellow, above 10 = red
  const dots = pts.map((p) => {
    const cls = p.hours == null ? 'green' : p.hours > 10 ? 'red' : p.hours < 7 ? 'yellow' : 'green';
    return `<circle cx="${p.x}" cy="${p.y}" r="3" class="dot-${cls}"/>`;
  }).join('');
  return svgWrap(
    axes(min, max, labels, { yFmt: (v) => v.toFixed(0) + 'h', title: 'Overnight Sleep per Night (hours)' }) +
    `<line x1="${P.l}" y1="${highY}" x2="${W - P.r}" y2="${highY}" class="threshold"/>` +
    `<text x="${W - P.r}" y="${highY - 4}" class="ann red">10h</text>` +
    `<line x1="${P.l}" y1="${lowY}" x2="${W - P.r}" y2="${lowY}" class="threshold"/>` +
    `<text x="${W - P.r}" y="${lowY - 4}" class="ann red">7h</text>` +
    `<path d="${path(pts)}" class="line-green"/>` + dots
  );
}

/* 5. Nutrition & fueling overview — workload bars + fueled/under markers */
export function nutritionChart(series) {
  // series: [{ label, workload, fueled }]
  if (!series.length) return emptyChart('No session/nutrition data yet');
  const labels = series.map((s) => s.label);
  const max = Math.max(10, ...series.map((s) => s.workload ?? 0));
  const min = 0;
  const inner = H - P.t - P.b;
  const bw = Math.max(6, ((W - P.l - P.r) / series.length) * 0.5);
  let bars = '';
  series.forEach((s, i) => {
    const x = scaleX(i, series.length);
    const y = scaleY(s.workload ?? 0, min, max);
    bars += `<rect x="${x - bw / 2}" y="${y}" width="${bw}" height="${P.t + inner - y}" class="${s.fueled ? 'bar-fueled' : 'bar-underfuel'}"/>`;
    bars += `<text x="${x}" y="${y - 4}" class="barlabel">${s.fueled ? '✓' : '✕'}</text>`;
  });
  return svgWrap(
    axes(min, max, labels, { yFmt: (v) => v.toFixed(0), title: 'Session Workload (sRPE×min) · ✓ fueled / ✕ under-fueled' }) +
    bars
  );
}

/* ======================= Psychological charts ======================= */

// Horizontal profile chart used by RESTQ & POMS. `rows` = [{ label, value, cls }].
// `min`/`max` set the value axis; `mid` draws an optional reference line.
function profileBars(rows, { min, max, title, unit = '', mid = null } = {}) {
  if (!rows.length) return emptyChart('No data yet');
  const PL = 150, PR = 24, PT = 26, PB = 20;
  const rowH = 22, gap = 8;
  const h = PT + PB + rows.length * (rowH + gap);
  const innerW = W - PL - PR;
  const sx = (v) => PL + ((v - min) / (max - min)) * innerW;
  let g = title ? `<text x="${W / 2}" y="14" class="chart-title">${title}</text>` : '';
  // axis ticks
  for (let k = 0; k <= 4; k++) {
    const v = min + ((max - min) * k) / 4;
    const x = sx(v);
    g += `<line x1="${x}" y1="${PT}" x2="${x}" y2="${h - PB}" class="grid"/>`;
    g += `<text x="${x}" y="${h - PB + 14}" class="xtick">${v.toFixed(unit === '%' ? 0 : 1)}${unit}</text>`;
  }
  if (mid != null) {
    const mx = sx(mid);
    g += `<line x1="${mx}" y1="${PT}" x2="${mx}" y2="${h - PB}" class="threshold"/>`;
  }
  rows.forEach((r, i) => {
    const y = PT + i * (rowH + gap);
    const bw = r.value == null ? 0 : Math.max(0, sx(r.value) - PL);
    g += `<text x="${PL - 8}" y="${y + rowH / 2 + 4}" class="row-label">${r.label}</text>`;
    g += `<rect x="${PL}" y="${y}" width="${innerW}" height="${rowH}" class="track"/>`;
    g += `<rect x="${PL}" y="${y}" width="${bw}" height="${rowH}" class="bar-${r.cls || 'blue'}"/>`;
    if (r.value != null) g += `<text x="${PL + bw + 6}" y="${y + rowH / 2 + 4}" class="bar-val">${r.value.toFixed(1)}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${h}" class="chart" xmlns="${NS}">${g}</svg>`;
}

// RESTQ-Sport profile: every scale as a bar, coloured by stress (red) vs
// recovery (green). Scale 0–6.
export function restqProfileChart(score) {
  if (!score || !score.scales) return emptyChart('No RESTQ data yet');
  const rows = score.scales.map((s) => ({
    label: s.name,
    value: s.score,
    cls: s.group === 'stress' ? 'red' : 'green',
  }));
  return profileBars(rows, { min: 0, max: 6, title: 'RESTQ-Sport Profile — Stress (red) vs Recovery (green)', mid: 3 });
}

// RESTQ stress vs recovery index trend over time. series = [{ label, stress, recovery }].
export function restqBalanceChart(series) {
  if (!series.length) return emptyChart('No RESTQ data yet');
  const labels = series.map((s) => s.label);
  const min = 0, max = 6;
  const sPts = series.map((s, i) => ({ x: scaleX(i, series.length), y: scaleY(s.stress ?? 0, min, max) }));
  const rPts = series.map((s, i) => ({ x: scaleX(i, series.length), y: scaleY(s.recovery ?? 0, min, max) }));
  const sDots = sPts.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="3" class="dot-red"/>`).join('');
  const rDots = rPts.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="3" class="dot-green"/>`).join('');
  return svgWrap(
    axes(min, max, labels, { yFmt: (v) => v.toFixed(0), title: 'RESTQ Trend — Stress (red) vs Recovery (green)' }) +
    `<path d="${path(sPts)}" class="line-red"/>` + sDots +
    `<path d="${path(rPts)}" class="line-green"/>` + rDots
  );
}

// POMS mood profile (latest): subscales as bars. Score = subscale sum (0–12
// for a 3-item short form). Vigour drawn green, negative moods red.
export function pomsProfileChart(score) {
  if (!score || !score.subscales) return emptyChart('No POMS data yet');
  const max = Math.max(12, ...score.subscales.map((s) => s.score ?? 0));
  const rows = score.subscales.map((s) => ({
    label: s.name,
    value: s.score,
    cls: s.polarity === 'positive' ? 'green' : 'red',
  }));
  return profileBars(rows, { min: 0, max, title: 'POMS Mood Profile — Vigour (green) vs negative moods (red)' });
}

// POMS Total Mood Disturbance trend. series = [{ label, tmd }]. Lower = better.
export function pomsTmdChart(series) {
  if (!series.length) return emptyChart('No POMS data yet');
  const labels = series.map((s) => s.label);
  const vals = series.map((s) => s.tmd ?? 100);
  const min = Math.min(80, Math.floor(Math.min(...vals) - 5));
  const max = Math.max(120, Math.ceil(Math.max(...vals) + 5));
  const pts = series.map((s, i) => ({ x: scaleX(i, series.length), y: scaleY(s.tmd ?? 100, min, max) }));
  const baseY = scaleY(100, min, max);
  const dots = pts.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="3" class="dot-blue"/>`).join('');
  return svgWrap(
    axes(min, max, labels, { yFmt: (v) => v.toFixed(0), title: 'POMS Total Mood Disturbance (lower is better)' }) +
    `<line x1="${P.l}" y1="${baseY}" x2="${W - P.r}" y2="${baseY}" class="baseline"/>` +
    `<text x="${W - P.r}" y="${baseY - 4}" class="ann">neutral 100</text>` +
    `<path d="${path(pts)}" class="line-blue"/>` + dots
  );
}

// TSCI confidence trend (mean 1–9). series = [{ label, score }].
export function tsciChart(series) {
  if (!series.length) return emptyChart('No confidence data yet');
  const labels = series.map((s) => s.label);
  const min = 1, max = 9;
  const pts = series.map((s, i) => ({ x: scaleX(i, series.length), y: scaleY(s.score ?? 1, min, max) }));
  const midY = scaleY(5, min, max);
  const dots = pts.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="3" class="dot-green"/>`).join('');
  return svgWrap(
    axes(min, max, labels, { yFmt: (v) => v.toFixed(0), title: 'TSCI Sport-Confidence (1–9, higher is better)' }) +
    `<line x1="${P.l}" y1="${midY}" x2="${W - P.r}" y2="${midY}" class="threshold"/>` +
    `<text x="${W - P.r}" y="${midY - 4}" class="ann">midpoint 5</text>` +
    `<path d="${path(pts)}" class="line-green"/>` + dots
  );
}

// SMS-II motivation profile (latest): 6 subscales, self-determined → amotivation.
// score 1–7.
export function smsProfileChart(score) {
  if (!score || !score.subscales) return emptyChart('No motivation data yet');
  const rows = score.subscales.map((s) => ({
    label: s.name,
    value: s.score,
    cls: s.raiWeight > 0 ? 'green' : 'red',
  }));
  return profileBars(rows, { min: 1, max: 7, title: 'SMS-II Motivation Profile — autonomous (green) vs controlled (red)', mid: 4 });
}

// SMS-II Relative Autonomy Index trend. series = [{ label, rai }]. Higher = more
// self-determined motivation.
export function smsRaiChart(series) {
  if (!series.length) return emptyChart('No motivation data yet');
  const labels = series.map((s) => s.label);
  const vals = series.map((s) => s.rai ?? 0);
  const bound = Math.max(10, Math.ceil(Math.max(...vals.map(Math.abs)) + 2));
  const min = -bound, max = bound;
  const pts = series.map((s, i) => ({ x: scaleX(i, series.length), y: scaleY(s.rai ?? 0, min, max) }));
  const zeroY = scaleY(0, min, max);
  const dots = pts.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="3" class="dot-blue"/>`).join('');
  return svgWrap(
    axes(min, max, labels, { yFmt: (v) => v.toFixed(0), title: 'SMS-II Relative Autonomy Index (higher is better)' }) +
    `<line x1="${P.l}" y1="${zeroY}" x2="${W - P.r}" y2="${zeroY}" class="baseline"/>` +
    `<path d="${path(pts)}" class="line-blue"/>` + dots
  );
}

/* Weekly trend line — generic line chart for one questionnaire total score.
 * series = [{ label, value }]; opts = { title, min, max, unit, ref, refLabel, good }.
 * `ref` draws a dashed reference line; `good` ('up'|'down') just informs the title.
 */
export function weeklyTrendChart(series, opts = {}) {
  const data = series.filter((s) => s.value != null);
  if (!data.length) return emptyChart(opts.emptyMsg || 'No data yet');
  const labels = data.map((s) => s.label);
  const unit = opts.unit || '';
  let min = opts.min, max = opts.max;
  if (min == null || max == null) {
    const vals = data.map((s) => s.value);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const pad = (hi - lo) * 0.15 || 1;
    if (min == null) min = Math.floor(lo - pad);
    if (max == null) max = Math.ceil(hi + pad);
  }
  const pts = data.map((s, i) => ({ x: scaleX(i, data.length), y: scaleY(s.value, min, max), v: s.value }));
  const dots = pts.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="3.5" class="dot-blue"/>`).join('');
  const valueLabels = pts.map((p) => `<text x="${p.x}" y="${p.y - 7}" class="barlabel">${p.v.toFixed(unit === '%' ? 0 : 1)}</text>`).join('');
  let refEls = '';
  if (opts.ref != null) {
    const ry = scaleY(opts.ref, min, max);
    refEls = `<line x1="${P.l}" y1="${ry}" x2="${W - P.r}" y2="${ry}" class="baseline"/>` +
      (opts.refLabel ? `<text x="${W - P.r}" y="${ry - 4}" class="ann">${opts.refLabel}</text>` : '');
  }
  return svgWrap(
    axes(min, max, labels, { yFmt: (v) => v.toFixed(unit === '%' ? 0 : 0) + unit, title: opts.title || 'Weekly trend' }) +
    refEls + `<path d="${path(pts)}" class="line-blue"/>` + dots + valueLabels
  );
}

/* ---- History (weekly) charts for the athlete Daily-Log History modals ---- */

// Weekly hydration intake (L/day) as a red line with a flat goal reference line.
export function hydrationWeekChart(series, goalMl) {
  if (!series.length) return emptyChart('No hydration data yet');
  const labels = series.map((s) => s.label);
  const goalL = (goalMl || 0) / 1000;
  const vals = series.map((s) => (s.ml || 0) / 1000);
  const min = 0;
  const max = Math.max(4, Math.ceil(Math.max(goalL, ...vals)));
  const pts = series.map((s, i) => ({ x: scaleX(i, series.length), y: scaleY((s.ml || 0) / 1000, min, max) }));
  const goalY = scaleY(goalL, min, max);
  const dots = pts.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="3" class="dot-red"/>`).join('');
  return svgWrap(
    axes(min, max, labels, { yFmt: (v) => v.toFixed(1), title: 'Weekly Intake (L/day)' }) +
    `<line x1="${P.l}" y1="${goalY}" x2="${W - P.r}" y2="${goalY}" class="goal-line"/>` +
    `<text x="${W - P.r}" y="${goalY - 4}" class="ann">${goalL.toFixed(1)} L goal</text>` +
    `<path d="${path(pts)}" class="line-red"/>` + dots
  );
}


// Weekly body-mass (kg) as a red line.
// opts.labelLast → annotate the final point with its value (e.g. "72.4kg").
// opts.title     → override/clear the chart title.
export function bodyMassWeekChart(series, opts = {}) {
  const data = series.filter((s) => s.kg != null);
  if (!data.length) return emptyChart('No body-mass data yet');
  const labels = data.map((s) => s.label);
  const kgs = data.map((s) => s.kg);
  const min = Math.floor(Math.min(...kgs) - 1);
  const max = Math.ceil(Math.max(...kgs) + 1);
  const pts = data.map((s, i) => ({ x: scaleX(i, data.length), y: scaleY(s.kg, min, max) }));
  const dots = pts.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="3" class="dot-red"/>`).join('');
  // Optional value label floating beside the last point (matches the sketch).
  let lastLabel = '';
  if (opts.labelLast && pts.length) {
    const last = pts[pts.length - 1];
    const lastKg = kgs[kgs.length - 1];
    const anchorRight = last.x > W - P.r - 70; // flip to the left near the edge
    lastLabel =
      `<text x="${anchorRight ? last.x - 8 : last.x + 8}" y="${last.y - 8}" ` +
      `class="pt-label" text-anchor="${anchorRight ? 'end' : 'start'}">${lastKg.toFixed(1)}kg</text>`;
  }
  const title = 'title' in opts ? opts.title : 'Body Mass (kg)';
  return svgWrap(
    axes(min, max, labels, { yFmt: (v) => v.toFixed(1) + 'kg', title }) +
    `<path d="${path(pts)}" class="line-red"/>` + dots + lastLabel
  );
}

// Weekly calories: logged kcal as bars, with the (training-load) target drawn
// as a dashed line that can vary per day. series: [{ label, logged, target }].
export function calorieWeekChart(series) {
  if (!series.length) return emptyChart('No calorie data yet');
  const labels = series.map((s) => s.label);
  const vals = series.flatMap((s) => [s.logged || 0, s.target || 0]);
  const min = 0;
  const max = Math.max(1000, Math.ceil(Math.max(...vals) / 500) * 500);
  const inner = H - P.t - P.b;
  const bw = Math.max(6, ((W - P.l - P.r) / series.length) * 0.45);
  let bars = '';
  series.forEach((s, i) => {
    const x = scaleX(i, series.length);
    const y = scaleY(s.logged || 0, min, max);
    bars += `<rect x="${x - bw / 2}" y="${y}" width="${bw}" height="${P.t + inner - y}" class="bar-kcal"/>`;
  });
  // Target drawn as a connected dashed line across the days.
  const tPts = series.map((s, i) => ({ x: scaleX(i, series.length), y: scaleY(s.target || 0, min, max) }));
  const tDots = tPts.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="2.5" class="dot-blue"/>`).join('');
  return svgWrap(
    axes(min, max, labels, { yFmt: (v) => (v / 1000).toFixed(1) + 'k', title: 'Calories — logged (bars) vs target (line)' }) +
    bars +
    `<path d="${path(tPts)}" class="line-blue dashed"/>` + tDots
  );
}


/* ===================== Body map (pain diagram) ========================= */
// A simple front/back human silhouette in a 100×220 viewBox. Regions are
// highlighted/clickable. Used by both the athlete picker and the coach view.
//
//   regions   : BODY_REGIONS entries to draw (filtered to this view).
//   opts.heat : { [regionKey]: 0..10 } pain level → red glow intensity.
//   opts.selected : a region key to outline as "selected" (picker mode).
//   opts.clickable: if true, each region blob gets data-region for click wiring.
// A plain WHITE human body (no face) in the 100×220 coordinate space, built
// from simple filled shapes so it always renders cleanly. `view` only tweaks
// the light muscle-definition lines (chest/abs on front, spine on back).
function muscularBody(view) {
  const body = `
    <!-- head + neck -->
    <circle cx="50" cy="14" r="9" class="bm-body"/>
    <rect x="46" y="21" width="8" height="6" class="bm-body"/>
    <!-- shoulders + torso (tapered) -->
    <path class="bm-body" d="M34 29 Q50 25 66 29 L63 66 Q50 70 37 66 Z"/>
    <!-- hips/pelvis -->
    <path class="bm-body" d="M37 64 L63 64 L61 84 Q50 88 39 84 Z"/>
    <!-- left arm: one continuous shape (shoulder -> upper arm -> forearm) -->
    <path class="bm-body" d="M34 30 Q29 31 28 37 L25 62 Q24 76 23 88 Q23 91 26 91 Q29 91 29 88 L31 63 L33 40 Q33 34 36 32 Z"/>
    <!-- right arm: mirror of the left -->
    <path class="bm-body" d="M66 30 Q71 31 72 37 L75 62 Q76 76 77 88 Q77 91 74 91 Q71 91 71 88 L69 63 L67 40 Q67 34 64 32 Z"/>
    <!-- hands -->
    <circle cx="25" cy="92" r="3.2" class="bm-body"/>
    <circle cx="75" cy="92" r="3.2" class="bm-body"/>
    <!-- thighs -->
    <rect x="40" y="84" width="9" height="56" rx="4.5" class="bm-body"/>
    <rect x="51" y="84" width="9" height="56" rx="4.5" class="bm-body"/>
    <!-- calves -->
    <rect x="41" y="138" width="8" height="62" rx="4" class="bm-body"/>
    <rect x="51" y="138" width="8" height="62" rx="4" class="bm-body"/>
    <!-- feet -->
    <rect x="39" y="200" width="9" height="8" rx="3" class="bm-body"/>
    <rect x="52" y="200" width="9" height="8" rx="3" class="bm-body"/>`;
  const def = view === 'back'
    ? `<line class="bm-def" x1="50" y1="30" x2="50" y2="84"/>
       <path class="bm-def" d="M41 38 Q50 43 59 38"/>`
    : `<path class="bm-def" d="M41 40 Q50 47 59 40"/>
       <line class="bm-def" x1="50" y1="48" x2="50" y2="82"/>
       <path class="bm-def" d="M44 58 L56 58 M44 67 L56 67 M45 76 L55 76"/>`;
  return body + def;
}

export function bodyMap(regions, opts = {}) {
  const heat = opts.heat || {};
  const injured = opts.injured || {}; // { regionKey: true } → solid red injury marker
  const selected = opts.selected || null;
  const clickable = !!opts.clickable;
  const view = opts.view || 'front';

  // Red glow for a pain level 0..10; a distinct SOLID red marker for an injury.
  const blobs = regions.map((r) => {
    const lvl = heat[r.key];
    const painted = lvl != null && lvl > 0;
    const isInjured = !!injured[r.key];
    const opacity = painted ? Math.min(0.85, 0.25 + (lvl / 10) * 0.6) : 0;
    const sel = r.key === selected;
    const cls = `bm-region${painted ? ' hot' : ''}${isInjured ? ' injured' : ''}${sel ? ' sel' : ''}${clickable ? ' clickable' : ''}`;
    const tip = `${r.name}${isInjured ? ' — injury reported' : ''}${lvl != null ? ` · pain ${lvl}/10` : ''}`;
    // Pain glow underneath; an injured area gets a bold filled red marker +
    // outer ring on top so it stands out as an injury, not just soreness.
    const glow = painted
      ? `<ellipse cx="${r.cx}" cy="${r.cy}" rx="${r.rx + 4}" ry="${r.ry + 4}" fill="#ff3b30" opacity="${opacity}"/>`
      : '';
    const injuryMark = isInjured
      ? `<ellipse cx="${r.cx}" cy="${r.cy}" rx="${r.rx + 5}" ry="${r.ry + 5}" class="bm-injury-ring"/>`
        + `<ellipse cx="${r.cx}" cy="${r.cy}" rx="${r.rx}" ry="${r.ry}" class="bm-injury-fill"/>`
      : '';
    // data-tip drives a fast custom tooltip (wired in the controllers).
    return glow + injuryMark + `<ellipse cx="${r.cx}" cy="${r.cy}" rx="${r.rx}" ry="${r.ry}" class="${cls}" `
      + `${clickable ? `data-region="${r.key}"` : ''} data-tip="${tip.replace(/"/g, '&quot;')}"></ellipse>`;
  }).join('');

  return `<svg viewBox="0 0 100 220" class="bodymap" xmlns="http://www.w3.org/2000/svg">
    ${muscularBody(view)}
    ${blobs}
  </svg>`;
}

// Pain trend for ONE region over time. Shows how long an issue has been going
// on. series: [{ label, pain }] (0–10).
export function regionPainChart(series) {
  const data = (series || []).filter((s) => s.pain != null);
  if (!data.length) return emptyChart('No pain history for this area yet');
  const labels = data.map((s) => s.label);
  const min = 0, max = 10;
  const pts = data.map((s, i) => ({ x: scaleX(i, data.length), y: scaleY(s.pain, min, max) }));
  const dots = pts.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="3" class="dot-red"/>`).join('');
  return svgWrap(
    axes(min, max, labels, { yFmt: (v) => v.toFixed(0), title: 'Pain over time at this area (0–10)' }) +
    `<path d="${path(pts)}" class="line-red"/>` + dots
  );
}
