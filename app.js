'use strict';
/* Bulk Tracker: weight/waist trend, calories, and upper-day progressive overload.
   All data lives in localStorage on this device. Use Settings → Export for backups. */

const KEY = 'bulk-tracker.v1';
const $ = (s, r = document) => r.querySelector(s);
const uid = () => Math.random().toString(36).slice(2, 10);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = parseFloat(v); return isFinite(n) ? n : null; };
const r1 = x => Math.round(x * 10) / 10;
const r2 = x => Math.round(x * 100) / 100;
const sign = (x, d = 2) => (x > 0 ? '+' : x < 0 ? '−' : '±') + Math.abs(x).toFixed(d);

/* ---------- dates ---------- */
const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const todayStr = () => ymd(new Date());
const dayNum = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
const fromNum = n => { const d = new Date(n * 864e5); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0'); };
const fmtDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }); };
const fmtShort = n => { const s = fromNum(n); return +s.slice(5, 7) + '/' + +s.slice(8); };

/* ---------- default upper-day template ---------- */
// variant: [name, jump, heavy?]  heavy = optional strength mode {sets, reps}, e.g. bench 5×3
const DEFAULT_TEMPLATE = [
  { id: 'press', name: 'Press', repMin: 6, repMax: 10, variants: [['Incline DB Press', 5], ['Flat Bench Press', 5, { sets: 5, reps: 3 }]] },
  { id: 'row', name: 'Row', repMin: 6, repMax: 10, variants: [['T-Bar Row', 5], ['Seated DB Row', 5]] },
  { id: 'lateral', name: 'Lateral Raise', repMin: 12, repMax: 20, variants: [['Cable Lateral Raise', 2.5], ['DB Lateral Raise', 5]] },
  { id: 'fly', name: 'Fly', repMin: 6, repMax: 10, variants: [['DB Fly', 5], ['Pec Deck Fly', 10]] },
  { id: 'lat', name: 'Lat Pull', repMin: 6, repMax: 10, variants: [['Lat Pulldown', 5], ['1-Arm Iso-Lateral Row', 5]] },
  { id: 'curl', name: 'Curl', repMin: 8, repMax: 12, variants: [['Hammer Curl', 5], ['Incline DB Curl', 5], ['Cable Curl', 5], ['Preacher Curl', 5]] },
  { id: 'tri', name: 'Triceps', repMin: 10, repMax: 15, variants: [['DB Overhead Extension', 5], ['Cable Overhead Extension', 5], ['Triceps Pushdown', 5]] },
  { id: 'abs', name: 'Abs', repMin: 10, repMax: 20, variants: [['Decline Crunch', 5]] },
];

function fresh() {
  return {
    settings: { phase: 'bulk', goalRate: 0.5, cutRate: 1, waistWarn: 0.1, waistCrit: 0.2, calTarget: 3000, lastAdjust: null, waistCutoff: null, height: null, sex: 'm', measures: ['shoulders', 'chest', 'arms', 'quads', 'calves'] },
    days: {},       // 'YYYY-MM-DD': { weight, waist, neck, hip, cals:[{id,kcal,label}] }
    template: DEFAULT_TEMPLATE.map(s => ({
      id: s.id, name: s.name, repMin: s.repMin, repMax: s.repMax, last: null, lastN: 2,
      variants: s.variants.map(([name, inc, heavy], i) => ({ id: s.id + '-' + i, name, inc, heavy: heavy || null })),
    })),
    sessions: [],   // { id, date, t, ex:[{ slot, v, name, mode, sets:[{w,r,f}] }] }  mode: 'vol' | 'heavy'
    active: null, ver: 3,
  };
}
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.settings) { const f = fresh(); for (const k of ['days', 'template', 'sessions']) if (!s[k]) s[k] = f[k]; s.settings = { ...f.settings, ...s.settings }; migrate(s); return s; }
  } catch (e) { }
  return fresh();
}
function migrate(s) {
  if (s.ver >= 3) return;
  if (s.ver === 2) {
    // v3: isolation work gets higher rep ranges (only if still on the old 6–10 default)
    const v3 = { lateral: [12, 20], curl: [8, 12], tri: [10, 15] };
    for (const sl of s.template) if (v3[sl.id] && sl.repMin === 6 && sl.repMax === 10) [sl.repMin, sl.repMax] = v3[sl.id];
    s.ver = 3; return;
  }
  // v2: 6–10 rep ranges, bench heavy mode, DB fly, two-level waist alert
  if (s.settings.waistMax != null) { s.settings.waistWarn = s.settings.waistMax; delete s.settings.waistMax; }
  for (const sl of s.template) {
    const def = DEFAULT_TEMPLATE.find(d => d.id === sl.id); if (def) { sl.repMin = def.repMin; sl.repMax = def.repMax; }
    for (const v of sl.variants) {
      if (v.name === 'Flat Bench Press' && !v.heavy) v.heavy = { sets: 5, reps: 3 };
      if (v.name === 'Cable Fly') v.name = 'DB Fly';
    }
  }
  s.ver = 3;
}
let S = load();
const save = () => localStorage.setItem(KEY, JSON.stringify(S));

const ui = { tab: 'today', logDate: todayStr(), range: 90, progVar: null, editCal: null, editTarget: false, showMeas: false, measK: null };
const MEAS = { shoulders: 'Shoulders', chest: 'Chest', arms: 'Arms', quads: 'Quads', calves: 'Calves' };
const measOn = () => (S.settings.measures || []).filter(k => MEAS[k]);

/* ---------- math ---------- */
function slope(pts) { // least squares, y per x(day)
  const n = pts.length; if (n < 2) return null;
  const mx = pts.reduce((a, p) => a + p.x, 0) / n, my = pts.reduce((a, p) => a + p.y, 0) / n;
  let sxy = 0, sxx = 0;
  for (const p of pts) { sxy += (p.x - mx) * (p.y - my); sxx += (p.x - mx) ** 2; }
  return sxx ? sxy / sxx : null;
}
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const calTotal = d => (d && d.cals && d.cals.length) ? d.cals.reduce((a, c) => a + c.kcal, 0) : null;
function series(field) {
  return Object.keys(S.days).sort().filter(d => S.days[d][field] > 0).map(d => ({ d, x: dayNum(d), y: S.days[d][field] }));
}
function calSeries() {
  // Skipped days (forgot to log / partial log) are left out of every average and estimate
  return Object.keys(S.days).sort().filter(d => !S.days[d].skip).map(d => ({ d, x: dayNum(d), y: calTotal(S.days[d]) })).filter(p => p.y);
}
const inWin = (pts, a, b) => pts.filter(p => p.x > a && p.x <= b);

const PHASES = { bulk: 'Bulk', maintain: 'Maintain', cut: 'Cut' };
const round25 = x => Math.round(x / 25) * 25;
// Weekly weight-change goal (lb/wk) for a phase
const phaseGoal = (ph = S.settings.phase) => ph === 'cut' ? -S.settings.cutRate : ph === 'maintain' ? 0 : S.settings.goalRate;

/* Weight pace (lb/wk) from weekly AVERAGES, as a rolling 2-week window:
   pace = (this week's avg − avg two weeks ago) ÷ 2 = the mean of the last two week-to-week changes,
   so one water/carb-heavy week only counts half. Each week needs 4+ weigh-ins.
   With only 2 weeks of data it falls back to a single week-to-week change, flagged as early. */
function weeklyPace(t = dayNum(todayStr())) {
  const W = series('weight'), wk = k => inWin(W, t - 7 * (k + 1), t - 7 * k);
  const [w0, w1, w2] = [wk(0), wk(1), wk(2)];
  const A = a => avg(a.map(p => p.y));
  if (w0.length < 4 || w1.length < 4) return null;
  if (w2.length >= 4) return { weeks: 2, now: A(w0), mid: A(w1), from: A(w2), rate: (A(w0) - A(w2)) / 2 };
  return { weeks: 1, now: A(w0), from: A(w1), rate: A(w0) - A(w1) };
}

/* Maintenance estimate from the same 2 weeks: average calories eaten − what the weight change says you stored.
   Re-runs every day, but the auto-adjust card only asks you to act once a week. */
function energyEstimate() {
  const t = dayNum(todayStr()), pace = weeklyPace(t);
  if (!pace) return null;
  const c = inWin(calSeries(), t - 15, t - 1); // last 14 complete days
  if (c.length < 10) return null;
  const intake = avg(c.map(p => p.y));
  return { weeks: pace.weeks, rate: pace.rate, intake, tdee: intake - pace.rate * 500, calDays: c.length }; // 3500 kcal/lb ÷ 7 days
}

/* US Navy body-fat estimate (inches). Neck/hip change slowly, so the latest one on or before the waist date is used. */
function navyBF(waist, neck, hip) {
  const h = S.settings.height; if (!h || !waist || !neck) return null;
  const v = S.settings.sex === 'f'
    ? (hip ? 163.205 * Math.log10(waist + hip - neck) - 97.684 * Math.log10(h) - 78.387 : null)
    : (waist > neck ? 86.010 * Math.log10(waist - neck) - 70.041 * Math.log10(h) + 36.76 : null);
  return v == null || !isFinite(v) ? null : r1(v);
}
function bfSeries() {
  const N = series('neck'), H = series('hip'), out = [];
  for (const p of series('waist')) {
    const n = N.filter(q => q.x <= p.x).pop(), hp = H.filter(q => q.x <= p.x).pop();
    const v = navyBF(p.y, n && n.y, hp && hp.y);
    if (v != null) out.push({ d: p.d, x: p.x, y: v });
  }
  return out;
}

function stats() {
  const t = dayNum(todayStr()), g = phaseGoal();
  const W = series('weight'), Wa = series('waist'), C = calSeries();
  const o = { goal: g };

  // Weight: 7-day avg vs prior 7, and 14-day regression slope (lb/week)
  o.wAvg = avg(inWin(W, t - 7, t).map(p => p.y));
  o.wPrev = avg(inWin(W, t - 14, t - 7).map(p => p.y));
  // Weight pace: this week's avg vs last week's avg (needs 2 weeks of weigh-ins)
  o.pace = weeklyPace(t);
  o.wRate = o.pace ? o.pace.rate : null;
  o.weighDays = W.length ? t - W[0].x + 1 : 0;
  o.wLast = W.length ? W[W.length - 1] : null;
  const tol = Math.max(0.15, Math.abs(g) * 0.3);
  o.wTol = tol;
  o.wStatus = o.wRate == null ? 'na' : o.wRate > g + tol ? 'fast' : o.wRate < g - tol ? 'slow' : 'ok';

  // Waist: 28-day regression (in/week)
  const wa = inWin(Wa, t - 28, t);
  o.waistRate = (wa.length >= 3 && wa[wa.length - 1].x - wa[0].x >= 10) ? slope(wa) * 7 : null;
  o.waistLast = Wa.length ? Wa[Wa.length - 1] : null;
  // Hard cutoff: average of your last two waist readings (if within 14 days) so one sloppy tape reading can't trigger it
  const cutoff = S.settings.waistCutoff;
  if (cutoff && o.waistLast) {
    const prev = Wa.length > 1 && Wa[Wa.length - 1].x - Wa[Wa.length - 2].x <= 14 ? Wa[Wa.length - 2] : null;
    o.waistNow = r2(prev ? (o.waistLast.y + prev.y) / 2 : o.waistLast.y);
    o.waistCut = o.waistNow >= cutoff;
    o.waistNear = !o.waistCut && o.waistNow >= cutoff - 0.25;
  }
  o.waistLevel = o.waistRate == null ? 'na' : o.waistRate > S.settings.waistCrit ? 'crit' : o.waistRate > S.settings.waistWarn ? 'warn' : 'ok';

  // Calories: last 7 complete days (today excluded – it isn't finished)
  const c7 = inWin(C, t - 8, t - 1);
  o.cAvg = avg(c7.map(p => p.y)); o.cDays = c7.length;

  const BF = bfSeries();
  o.bf = BF.length ? BF[BF.length - 1] : null;
  o.bfPrev = o.bf ? BF.filter(p => p.x <= o.bf.x - 21).pop() : null;
  o.est = energyEstimate();
  if (o.est) {
    o.tdee = o.est.tdee;
    o.suggest = round25(o.tdee + g * 500);
    if (o.cAvg != null) o.paceAtAvg = (o.cAvg - o.tdee) * 7 / 3500;
  }
  return o;
}

/* Weekly auto-correct: target that would hit the phase goal, with a waist guard.
   Moves at most 300 kcal per adjustment so one noisy week can't swing it wildly. */
function autoAdjust(st) {
  const e = st.est; if (!e) return null;
  const ph = S.settings.phase, cur = S.settings.calTarget, waistGuard = ph !== 'cut';
  const waistCut = !waistGuard ? 0 : st.waistLevel === 'crit' ? -250 : st.waistLevel === 'warn' ? -100 : 0;
  const options = Object.keys(PHASES).map(k => ({ k, goal: phaseGoal(k), kcal: round25(e.tdee + phaseGoal(k) * 500 + (k === 'cut' ? 0 : waistCut)) }));
  const ideal = options.find(o => o.k === ph).kcal;
  const cap = e.weeks === 2 ? 300 : 150; // smaller steps while there's only 1 week-to-week change
  const step = Math.max(-cap, Math.min(cap, ideal - cur));
  const next = round25(cur + step);
  const why = [`Ate <b>${Math.round(e.intake)}</b> avg · weight <b>${sign(e.rate)} lb/wk</b> (goal ${sign(st.goal)})`];
  if (st.waistRate != null) why.push(`Waist <b>${sign(st.waistRate)} in/wk</b>${waistCut ? ` → ${waistCut} kcal waist guard` : ''}`);
  return { options, ideal, next, delta: next - cur, capped: step !== ideal - cur, cap, why, waistCut };
}

/* ---------- progressive overload ---------- */
const slotById = id => S.template.find(s => s.id === id);
const varById = (sl, id) => sl && sl.variants.find(v => v.id === id);
const e1rm = (w, r) => w * (1 + r / 30);
const modeOf = e => e.mode || 'vol';
// Past sessions for one variation (newest first). mode null = volume + heavy together.
// Find a variation by id in any slot
const varAny = vid => { for (const sl of S.template) { const v = sl.variants.find(x => x.id === vid); if (v) return v; } return null; };
// "Fresh start" (form change): sessions before the reset no longer count for targets, stalls or charts.
const afterReset = (v, date, t) => !v || !v.reset || date > v.reset.date || (date === v.reset.date && t >= v.reset.t);
function history(vid, mode, excludeId) {
  const v = varAny(vid);
  return S.sessions
    .filter(s => s.id !== excludeId)
    .map(s => ({ date: s.date, t: s.t, ex: s.ex.find(e => e.v === vid && (!mode || modeOf(e) === mode)) }))
    .filter(h => h.ex && h.ex.sets.length && afterReset(v, h.date, h.t))
    .sort((a, b) => b.date.localeCompare(a.date) || b.t - a.t)
    .map(h => ({ date: h.date, mode: modeOf(h.ex), sets: h.ex.sets }));
}
const fmtSet = s => `${s.w}×${s.r}${s.f ? 'F' : ''}`;

/* Targets are MINIMUMS ("hit at least this"), not predictions.
   Volume work: beat last time with more weight OR more reps on set 1; later sets at least match last time. */
function recommend(sl, v, n, mode, excludeId) {
  const h = history(v.id, mode, excludeId);
  const out = { notes: [], options: [], primary: null, last: null };
  if (!h.length && v.reset) { out.none = `Fresh start since ${fmtDate(v.reset.date)}. No targets today. Just log what you do with the new form, and next session builds from it.`; return out; }
  if (mode === 'heavy') return heavyRec(v, h, n, out);
  if (!h.length) { out.none = `No history for ${v.name} yet. Pick a weight you can take to failure for ${sl.repMin}–${sl.repMax} reps.`; return out; }
  const inc = v.inc || 5, last = h[0].sets, top = last[0];
  out.last = `Last (${fmtDate(h[0].date)}): ${last.map(fmtSet).join(', ')}`;
  // previous set i (sets beyond what you did last time = last set's reps − 1 per extra set)
  const prev = i => i < last.length ? last[i] : { w: last[last.length - 1].w, r: Math.max(1, last[last.length - 1].r - (i - last.length + 1)) };
  const build = (dw, firstReps) => Array.from({ length: n }, (_, i) => {
    const p = prev(i);
    return { w: Math.max(0, r2(p.w + dw)), r: i === 0 ? firstReps : Math.max(1, dw ? firstReps - (top.r - p.r) : p.r) };
  });
  const reps = { key: 'reps', title: 'More reps', why: 'same weight, beat set 1 by a rep', sets: build(0, top.r + 1) };
  const load = { key: 'load', title: 'More weight', why: `+${inc} lb, at least ${sl.repMin} reps`, sets: build(inc, sl.repMin) };

  if (top.r >= sl.repMax) {
    out.primary = 'load'; out.options.push(load, reps);
    out.notes.push(`You hit ${top.r} on set 1 (top of your ${sl.repMin}–${sl.repMax}). Go up in weight.`);
  } else if (top.r < sl.repMin) {
    const down = { key: 'reset', title: 'Drop weight', why: `−${inc} lb, back to ${sl.repMin}+ reps`, sets: build(-inc, sl.repMin) };
    out.primary = 'reset'; out.options.push(down, reps);
    out.notes.push(`Set 1 was only ${top.r} reps, under your ${sl.repMin} minimum.`);
  } else {
    out.primary = 'reps'; out.options.push(reps, load);
  }
  if (!top.f && top.r < sl.repMax) out.notes.push('Set 1 last time was not to failure. Take it all the way this time.');
  if (h.length >= 3) {
    const e = h.slice(0, 3).map(x => e1rm(x.sets[0].w, x.sets[0].r));
    if (e[2] > 0 && e[0] <= e[2] * 1.005) {
      const other = sl.variants.find(x => x.id !== v.id);
      out.notes.push(`No progress across your last 3 sessions.${other ? ` Consider rotating to ${other.name} for a few weeks.` : ''}`);
    }
  }
  return out;
}

/* Heavy day: straight sets (default 5×3) at one working weight.
   Working weight = the weight most of your sets used. Heavier one-offs (testing a max) are ignored for targets.
   All working sets hit the rep target → +jump. */
const heavyN = v => v.heavy.sets;
const workingWeight = sets => { const c = {}; for (const s of sets) c[s.w] = (c[s.w] || 0) + 1; return +Object.keys(c).sort((a, b) => c[b] - c[a] || b - a)[0]; };
function heavyRec(v, h, n, out) {
  const hr = v.heavy.reps, inc = v.inc || 5;
  const mk = (key, title, why, w) => ({ key, title, why, sets: Array.from({ length: n }, () => ({ w, r: hr })) });
  if (!h.length) { out.none = `No heavy-day history for ${v.name}. Pick a weight you can get for ${n}×${hr} with about a rep in the tank.`; return out; }
  const last = h[0].sets, w = workingWeight(last);
  const done = sets => { const ww = workingWeight(sets); return sets.filter(s => s.w === ww).every(s => s.r >= hr); };
  const tests = last.filter(s => s.w > w);
  out.last = `Last heavy (${fmtDate(h[0].date)}): ${last.map(fmtSet).join(', ')}`;
  const up = mk('load', 'More weight', `${n}×${hr} at +${inc}`, r2(w + inc));
  const same = mk('repeat', 'Same weight', `all ${n}×${hr}`, w);
  if (done(last)) {
    out.primary = 'load'; out.options.push(up, same);
    out.notes.push(`Every working set hit ${hr}+ at ${w}. Go to ${r2(w + inc)}.`);
  } else if (h[1] && workingWeight(h[1].sets) === w && !done(h[1].sets)) {
    const dw = Math.floor(w * 0.9 / inc) * inc;
    out.primary = 'reset'; out.options.push(mk('reset', 'Reset', '~10% down, build back up', dw), same);
    out.notes.push(`Missed reps at ${w} two heavy days in a row.`);
  } else {
    out.primary = 'repeat'; out.options.push(same, up);
    out.notes.push(`Missed some reps at ${w}. Get all ${n}×${hr} before adding weight.`);
  }
  if (tests.length) out.notes.push(`${tests.map(fmtSet).join(', ')} counted as a test set, not used for targets. Nice.`);
  return out;
}

/* ---------- session handling ---------- */
const hit = s => s.tr && s.r !== '' && s.r != null && num(s.r) >= s.tr && num(s.w) >= s.tw;
function fillFromRec(ex, keepReps) {
  const sl = slotById(ex.slot), v = varById(sl, ex.v);
  if (ex.mode === 'heavy' && !v.heavy) { ex.mode = 'vol'; ex.n = sl.lastN || 2; }
  const rec = recommend(sl, v, ex.n, ex.mode, S.active && S.active.editing);
  const o = rec.options.find(x => x.key === (ex.opt && rec.options.some(y => y.key === ex.opt) ? ex.opt : rec.primary));
  ex.opt = o ? o.key : null;
  const old = ex.sets || [];
  ex.sets = Array.from({ length: ex.n }, (_, i) => ({
    w: o ? o.sets[i].w : (old[i] ? old[i].w : ''),
    tw: o ? o.sets[i].w : null,
    tr: o ? o.sets[i].r : '',
    r: keepReps && old[i] ? old[i].r : '',
    f: keepReps && old[i] ? old[i].f : false,
  }));
  return ex;
}
function startSession() {
  S.active = {
    id: uid(), date: todayStr(), editing: null,
    ex: S.template.map(sl => {
      const vid = varById(sl, sl.last) ? sl.last : sl.variants[0].id, v = varById(sl, vid);
      const mode = v.heavy && sl.lastMode === 'heavy' ? 'heavy' : 'vol';
      return fillFromRec({ slot: sl.id, v: vid, mode, n: mode === 'heavy' ? heavyN(v) : sl.lastN || 2, sets: [], skip: false, opt: null });
    }),
  };
  save();
}
function editSession(id) {
  const s = S.sessions.find(x => x.id === id); if (!s) return;
  S.active = {
    id: uid(), date: s.date, editing: s.id,
    ex: S.template.map(sl => {
      const e = s.ex.find(x => x.slot === sl.id);
      if (!e || !varById(sl, e.v)) return fillFromRec({ slot: sl.id, v: sl.variants[0].id, mode: 'vol', n: 2, sets: [], skip: true, opt: null });
      return { slot: sl.id, v: e.v, mode: modeOf(e), n: e.sets.length, skip: false, opt: null, sets: e.sets.map(x => ({ w: x.w, r: x.r, f: x.f, tr: '', tw: null })) };
    }),
  };
  save();
}
function finishSession() {
  const a = S.active;
  const ex = a.ex.filter(e => !e.skip).map(e => {
    const sl = slotById(e.slot), v = varById(sl, e.v);
    const sets = e.sets.map(s => ({ w: num(s.w) ?? 0, r: num(s.r), f: !!s.f })).filter(s => s.r > 0);
    if (sets.length && sl) {
      sl.last = e.v; sl.lastMode = e.mode;
      if (e.mode !== 'heavy') sl.lastN = Math.min(3, Math.max(2, sets.length));
    }
    return { slot: e.slot, v: e.v, name: v ? v.name : '?', mode: e.mode || 'vol', sets };
  }).filter(e => e.sets.length);
  if (!ex.length) { alert('No sets with reps entered yet.'); return; }
  const rec = { id: a.editing || a.id, date: a.date, t: Date.now(), ex };
  S.sessions = S.sessions.filter(s => s.id !== rec.id);
  S.sessions.push(rec);
  S.active = null;
  save();
}

/* ---------- rendering ---------- */
const TITLES = { today: 'Today', lift: 'Upper Day', trends: 'Trends', settings: 'Settings' };
function render() {
  $('#title').textContent = TITLES[ui.tab];
  $('#sub').textContent = ui.tab === 'today' ? fmtDate(todayStr()) : ui.tab === 'lift' && S.active ? 'In progress' : '';
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === ui.tab));
  const m = $('#main');
  m.innerHTML = ({ today: renderToday, lift: renderLift, trends: renderTrends, settings: renderSettings })[ui.tab]();
  if (ui.tab === 'trends') drawTrends();
  if (ui.tab === 'lift' && !S.active) { drawProgress(); drawMax(); }
}

const pill = (cls, icon, text) => `<span class="pill ${cls}">${icon} ${esc(text)}</span>`;

// Calories for a cut: from maintenance estimate if we have one, else strip the surplus off the current target
const cutKcal = st => round25(st.tdee ? st.tdee - S.settings.cutRate * 500
  : S.settings.calTarget - ((S.settings.phase === 'bulk' ? S.settings.goalRate : 0) + S.settings.cutRate) * 500);

function alertsHtml(st) {
  let h = '';
  const co = S.settings.waistCutoff;
  if (st.waistCut && S.settings.phase !== 'cut') h += `<div class="alert crit hard"><b>🛑 Waist cutoff reached. Time to cut.</b>Your waist is at ${st.waistNow} in (cutoff ${co} in). Stop the bulk and cut back down before gaining more.
    <button class="btn primary full" data-act="use-phase" data-p="cut" data-k="${cutKcal(st)}">Switch to Cut · ${cutKcal(st)} kcal</button></div>`;
  else if (st.waistCut) h += `<div class="alert warn"><b>✂ Cutting: waist ${st.waistNow} in</b>Keep going until you're comfortably under your ${co} in cutoff.</div>`;
  else if (st.waistNear) h += `<div class="alert warn"><b>▲ Close to your waist cutoff</b>Waist ${st.waistNow} in, cutoff ${co} in. You're within a quarter inch.</div>`;
  if (st.waistLevel === 'crit') h += `<div class="alert crit"><b>⚠ Waist rising way too fast</b>Waist trend is ${sign(st.waistRate)} in/wk (alarm at ${S.settings.waistCrit}). You're gaining too much fat. Cut ~250 kcal/day now.</div>`;
  else if (st.waistLevel === 'warn') h += `<div class="alert warn"><b>▲ Waist creeping up</b>Waist trend is ${sign(st.waistRate)} in/wk (warning at ${S.settings.waistWarn}). Keep an eye on it, or trim ~100–150 kcal/day.</div>`;
  if (st.wStatus === 'fast') h += `<div class="alert warn"><b>▲ ${S.settings.phase === 'cut' ? 'Losing slower than planned' : 'Gaining faster than planned'}</b>Weight trend ${sign(st.wRate)} lb/wk vs goal ${sign(st.goal)} lb/wk. See Weekly auto-adjust below.</div>`;
  if (st.paceAtAvg != null && st.paceAtAvg > st.goal + st.wTol) h += `<div class="alert warn"><b>▲ Eating above your goal pace</b>Your 7-day average (${Math.round(st.cAvg)} kcal) projects ${sign(st.paceAtAvg)} lb/wk. Goal pace ≈ ${st.suggest} kcal.</div>`;
  return h;
}

function ring(frac, over) {
  const r = 52, c = 2 * Math.PI * r, p = Math.max(0, Math.min(1, frac));
  return `<svg viewBox="0 0 120 120" class="ring" aria-hidden="true">
    <circle cx="60" cy="60" r="${r}" class="ring-bg"/>
    <circle cx="60" cy="60" r="${r}" class="ring-fg ${over ? 'over' : ''}" stroke-dasharray="${(c * p).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 60 60)"/></svg>`;
}
// Most recent distinct labeled foods, for one-tap re-adding
function recentFoods(limit = 8) {
  const seen = new Map();
  for (const d of Object.keys(S.days).sort().reverse())
    for (const c of [...(S.days[d].cals || [])].reverse()) {
      const k = (c.label || '').trim().toLowerCase();
      if (k && !seen.has(k)) { seen.set(k, c); if (seen.size >= limit) return [...seen.values()]; }
    }
  return [...seen.values()];
}

function renderToday() {
  const ds = ui.logDate, d = S.days[ds] || {}, st = stats(), tgt = S.settings.calTarget;
  const tot = calTotal(d) || 0, over = tot > tgt;
  const isToday = ds === todayStr();
  const prevW = series('weight').filter(p => p.d < ds).pop();
  const dW = d.weight && prevW ? d.weight - prevW.y : null;

  const ph = S.settings.phase;
  const hiTxt = ph === 'cut' ? 'Losing too slow' : ph === 'maintain' ? 'Gaining' : 'Too fast';
  const loTxt = ph === 'cut' ? 'Losing too fast' : ph === 'maintain' ? 'Losing' : 'Too slow';
  const wPill = { ok: pill('good', '✓', 'On track'), fast: pill('warn', '▲', hiTxt), slow: pill('warn', '▼', loTxt), na: pill('na', '…', st.weighDays < 14 ? `Day ${st.weighDays} of 14` : 'Need 4+ weigh-ins/wk') }[st.wStatus];
  const waPill = st.waistCut ? pill('crit', '🛑', 'Cutoff') : { na: pill('na', '…', 'Need ~2 wks'), crit: pill('crit', '⚠', 'Too fast'), warn: pill('warn', '▲', 'Creeping'), ok: pill('good', '✓', 'OK') }[st.waistLevel];
  const cPill = st.cAvg == null ? pill('na', '…', 'No data') : st.cAvg > tgt + 150 ? pill('warn', '▲', `${Math.round(st.cAvg - tgt)} over`) : st.cAvg < tgt - 150 ? pill('warn', '▼', `${Math.round(tgt - st.cAvg)} under`) : pill('good', '✓', 'On target');

  const foods = recentFoods();
  const entries = (d.cals || []).map(c => ui.editCal === c.id
    ? `<li class="editing"><input id="ec-kcal" type="number" inputmode="numeric" value="${c.kcal}"><input id="ec-label" value="${esc(c.label)}" placeholder="Label">
        <button class="btn sm primary" data-act="save-cal" data-id="${c.id}">Save</button><button class="x" data-act="del-cal" data-id="${c.id}" aria-label="Delete">🗑</button></li>`
    : `<li data-act="edit-cal" data-id="${c.id}"><span>${esc(c.label || 'Entry')}</span><span class="kc">${c.kcal}</span></li>`).join('');

  return `${alertsHtml(st)}
  ${missedBanner()}
  <section class="card">
    <div class="card-h"><h2>${isToday ? 'Morning check-in' : 'Check-in'}</h2>
      <div class="date-nav"><button class="dn" data-act="day-step" data-d="-1" aria-label="Previous day">◀</button><input class="date-in" type="date" id="log-date" value="${ds}" max="${todayStr()}"><button class="dn" data-act="day-step" data-d="1" ${isToday ? 'disabled' : ''} aria-label="Next day">▶</button></div></div>
    ${isToday ? '' : `<div class="past-note">Editing a past day · <button class="linkbtn" data-act="goto-day" data-d="${todayStr()}">back to today</button></div>`}
    <label>Weight <span class="unit">lb</span><input id="in-weight" class="num-in" type="number" inputmode="decimal" step="0.1" value="${d.weight ?? ''}" placeholder="${st.wLast ? st.wLast.y : '—'}"></label>
    <div class="row" style="margin-top:10px">
      <label>Waist <span class="unit">in</span><input id="in-waist" class="num-in" type="number" inputmode="decimal" step="0.05" value="${d.waist ?? ''}" placeholder="${st.waistLast ? st.waistLast.y : '—'}"></label>
      <label>Neck <span class="unit">in</span><input id="in-neck" class="num-in" type="number" inputmode="decimal" step="0.05" value="${d.neck ?? ''}" placeholder="${series('neck').pop()?.y ?? '—'}"></label>
      ${S.settings.sex === 'f' ? `<label>Hip <span class="unit">in</span><input id="in-hip" class="num-in" type="number" inputmode="decimal" step="0.05" value="${d.hip ?? ''}" placeholder="${series('hip').pop()?.y ?? '—'}"></label>` : ''}
    </div>
    <div class="small muted" style="margin-top:6px">Waist and neck are optional. Measure once or twice a week.</div>
    ${dW != null ? `<div class="small muted" style="margin-top:6px">${sign(dW, 1)} lb vs previous weigh-in. Daily swings are normal, so watch the trend.</div>` : ''}
    <button class="btn primary full" data-act="save-checkin">${d.weight ? 'Update' : 'Save'}</button>
  </section>
  ${renderMeasCard(d)}

  <section class="card">
    ${d.skip ? `<div class="skipped-note">⊘ Skipped. Not counted in averages or auto-adjust. <button class="linkbtn" data-act="skip-day">Undo</button></div>` : ''}
    <div class="card-h"><h2>Calories${isToday ? '' : ' · ' + fmtDate(ds)}</h2>
      <button class="tgt-btn" data-act="edit-target">Target ${tgt} ✎</button></div>
    ${ui.editTarget ? `<form id="tgt-form" class="row tgt-form">
      <button type="button" class="btn sm" data-act="tgt-step" data-d="-100">−100</button>
      <input id="tgt-in" type="number" inputmode="numeric" value="${tgt}">
      <button type="button" class="btn sm" data-act="tgt-step" data-d="100">+100</button>
      <button class="btn sm primary shrink">Set</button></form>` : ''}
    <div class="cal-hero">
      <div class="ring-wrap">${ring(tot / tgt, over)}
        <div class="ring-c"><div class="ring-n">${Math.abs(tgt - tot)}</div><div class="ring-l">${over ? 'over' : 'left'}</div></div></div>
      <div class="cal-stats">
        <div><span class="k">Eaten</span><b>${tot}</b></div>
        <div><span class="k">Target</span><b>${tgt}</b></div>
        <div><span class="k">7-day avg</span><b>${st.cAvg == null ? '—' : Math.round(st.cAvg)}</b></div>
      </div>
    </div>
    <form id="cal-form" class="row add-row">
      <input id="cal-kcal" type="number" inputmode="numeric" placeholder="kcal" style="flex:0 0 96px">
      <input id="cal-label" placeholder="What did you eat?">
      <button class="btn primary shrink">Add</button>
    </form>
    <div class="quick">${[100, 250, 500].map(k => `<button class="chip" data-act="quick" data-k="${k}">+${k}</button>`).join('')}
      ${foods.map(f => `<button class="chip food" data-act="quick" data-k="${f.kcal}" data-l="${esc(f.label)}">${esc(f.label)} <span>${f.kcal}</span></button>`).join('')}</div>
    ${entries ? `<ul class="list entries">${entries}</ul><div class="small muted hint">Tap an entry to edit it.</div>` : ''}
    ${!isToday && !d.skip ? `<button class="btn full ghost" data-act="skip-day">Skip this day (forgot / partial log)</button>` : ''}
  </section>

  ${renderAdjust(st)}

  <h2 class="sec">This week · ${PHASES[S.settings.phase]}</h2>
  <div class="tiles">
    <div class="tile">
      <div class="k">Weight trend</div>
      <div class="v">${st.wRate == null ? '—' : sign(st.wRate) + '<small> lb/wk</small>'}</div>
      ${wPill}
      <div class="small muted">Goal ${sign(st.goal)} lb/wk · ${!st.pace ? `7-day avg ${st.wAvg ? r1(st.wAvg) : '—'}` : st.pace.weeks === 2 ? `wk avgs ${r1(st.pace.from)} → ${r1(st.pace.mid)} → ${r1(st.pace.now)}` : `wk avgs ${r1(st.pace.from)} → ${r1(st.pace.now)} (early, 1 wk)`}</div>
    </div>
    <div class="tile">
      <div class="k">Waist trend</div>
      <div class="v">${st.waistRate == null ? '—' : sign(st.waistRate) + '<small> in/wk</small>'}</div>
      ${waPill}
      <div class="small muted">Latest ${st.waistLast ? st.waistLast.y + ' in' : '—'}${S.settings.waistCutoff ? ` · cutoff ${S.settings.waistCutoff} in` : ''} · warn +${S.settings.waistWarn}, alarm +${S.settings.waistCrit}/wk</div>
    </div>
    <div class="tile wide">
      <div class="k">Est. body fat · Navy</div>
      ${st.bf ? `<div class="v">${st.bf.y}<small>%</small></div>
        <div class="small muted">${st.bfPrev ? `${sign(st.bf.y - st.bfPrev.y, 1)}% vs ${fmtDate(st.bfPrev.d)} · ` : ''}just for fun, ±3–4% accuracy</div>`
        : `<div class="small muted">${S.settings.height ? 'Log waist + neck to see it.' : 'Set your height in Settings, then log waist + neck.'}</div>`}
    </div>
    <div class="tile wide">
      <div class="k">Calories · 7-day avg</div>
      <div class="v">${st.cAvg == null ? '—' : Math.round(st.cAvg) + '<small> kcal</small>'}</div>
      ${cPill} <span class="small muted">${st.cDays}/7 days logged</span>
    </div>
  </div>`;
}

function lastMeasured() {
  const ds = measOn().map(k => series(k).pop()).filter(Boolean).map(p => p.d).sort();
  return ds.pop() || null;
}
function renderMeasCard(d) {
  const ks = measOn(); if (!ks.length) return '';
  const last = lastMeasured(), ago = last ? dayNum(todayStr()) - dayNum(last) : null;
  const status = last ? `Last ${fmtDate(last)} · ${ago}d ago` : 'Not measured yet';
  return `<section class="card">
    <button class="card-h toggle" data-act="toggle-meas"><h2>Measurements</h2>
      <span class="small ${ago != null && ago >= 14 ? 'due-txt' : 'muted'}">${status} ${ui.showMeas ? '▴' : '▾'}</span></button>
    ${ui.showMeas ? `<div class="meas-grid">${ks.map(k => `<label>${MEAS[k]} <span class="unit">in</span><input id="in-${k}" class="num-in" type="number" inputmode="decimal" step="0.05" value="${d[k] ?? ''}" placeholder="${series(k).pop()?.y ?? '—'}"></label>`).join('')}</div>
      <div class="small muted" style="margin-top:8px">Every 2–4 weeks: same time of day, same spot, tape snug but not tight. Arms flexed, quads mid-thigh.</div>
      <button class="btn primary full" data-act="save-meas">Save measurements</button>` : ''}
  </section>`;
}

// Past 7 days (since you started) with no calories logged and not skipped
function missedDays() {
  const logged = Object.keys(S.days).filter(k => calTotal(S.days[k]) || S.days[k].weight).sort();
  if (!logged.length) return [];
  const t = dayNum(todayStr()), first = dayNum(logged[0]), out = [];
  for (let i = 7; i >= 1; i--) {
    const x = t - i; if (x < first) continue;
    const d = S.days[fromNum(x)];
    if (!d || (!calTotal(d) && !d.skip)) out.push(fromNum(x));
  }
  return out;
}
function missedBanner() {
  const m = missedDays(); if (!m.length) return '';
  return `<div class="alert miss"><b>${m.length === 1 ? '1 day' : m.length + ' days'} without calories</b>
    Tap a day to fill it in, or skip so it doesn't throw off your averages.
    <div class="chips">${m.map(ds => `<button class="chip" data-act="goto-day" data-d="${ds}">${fmtDate(ds)}</button>`).join('')}
    <button class="chip skipall" data-act="skip-missed">Skip ${m.length === 1 ? 'it' : 'all'}</button></div></div>`;
}

function renderAdjust(st) {
  const a = autoAdjust(st), s = S.settings;
  const since = s.lastAdjust ? dayNum(todayStr()) - dayNum(s.lastAdjust) : null;
  const due = a && (since == null || since >= 7);
  if (!a) return `<section class="card adjust"><div class="card-h"><h2>Weekly auto-adjust</h2>${pill('na', '…', 'Collecting')}</div>
    <div class="progress"><div style="width:${Math.min(100, st.weighDays / 14 * 100)}%"></div></div>
    <div class="small muted">Day ${Math.min(st.weighDays, 14)} of 14. Weigh in most mornings (4+ per week) and log calories daily (10+ of 14 days). After 2 weeks it compares this week's average weight with last week's and your calories, then corrects your target once a week. Anything shorter is mostly water weight, so it won't guess.</div></section>`;
  const conf = st.est.weeks === 2 ? `rolling 2-week pace · ${st.est.calDays}/14 days of calories` : `early: only 1 week-to-week change, so smaller steps · ${st.est.calDays}/14 days of calories`;
  if (st.waistCut && s.phase !== 'cut') {
    const ck = cutKcal(st);
    return `<section class="card adjust due"><div class="card-h"><h2>Weekly auto-adjust</h2>${pill('crit', '🛑', 'Cutoff hit')}</div>
      <div class="verdict down">Switch to <b>Cut</b>: target <b>${s.calTarget} → ${ck}</b></div>
      <div class="why"><div>Waist <b>${st.waistNow} in</b> ≥ your <b>${s.waistCutoff} in</b> hard cutoff</div><div>Cut at ${sign(-s.cutRate)} lb/wk until you're back under it</div></div>
      <button class="btn primary full" data-act="use-phase" data-p="cut" data-k="${ck}">Switch to Cut</button></section>`;
  }
  const head = Math.abs(a.delta) < 50
    ? `<div class="verdict ok">✓ Stay at <b>${s.calTarget}</b>. You're on track.</div>`
    : `<div class="verdict ${a.delta > 0 ? 'up' : 'down'}">${a.delta > 0 ? '▲ Raise' : '▼ Lower'} target <b>${s.calTarget} → ${a.next}</b> <span>(${a.delta > 0 ? '+' : ''}${a.delta}/day)</span></div>
       ${a.capped ? `<div class="small muted">Full correction is ${a.ideal}; it moves at most ${a.cap} a week so one noisy week can't overcorrect.</div>` : ''}`;
  return `<section class="card adjust ${due ? 'due' : ''}">
    <div class="card-h"><h2>Weekly auto-adjust</h2>${due ? pill('crit', '●', 'Check-in due') : `<span class="small muted">next in ${7 - since}d</span>`}</div>
    ${head}
    <div class="why">${a.why.map(w => `<div>${w}</div>`).join('')}<div>Est. maintenance <b>${Math.round(st.tdee)}</b> kcal <span class="muted">· ${conf}</span></div></div>
    ${Math.abs(a.delta) >= 50 ? `<div class="row" style="margin-top:12px"><button class="btn primary" data-act="apply-adjust" data-k="${a.next}">Apply ${a.next}</button><button class="btn" data-act="keep-adjust">Keep ${s.calTarget}</button></div>`
      : `<button class="btn full" data-act="keep-adjust">Got it</button>`}
    <div class="phase-opts">${a.options.map(o => `<button class="phase-opt ${o.k === s.phase ? 'on' : ''}" data-act="use-phase" data-p="${o.k}" data-k="${o.kcal}">
      <span class="pk">${PHASES[o.k]}</span><span class="pv">${o.kcal}</span><span class="pg">${o.goal ? sign(o.goal, 2) + ' lb/wk' : 'hold'}</span></button>`).join('')}</div>
    <div class="small muted hint">Tap a phase to switch to it and use its calories.</div>
  </section>`;
}

/* Estimated 1RM for lifts with a heavy mode (bench): average of Epley + Brzycki, sets of 1–12 reps.
   Uses every set of that lift, heavy or volume day. */
const est1rm = (w, r) => !(w > 0) || !(r >= 1) || r > 12 ? null : r === 1 ? w : (w * (1 + r / 30) + w * 36 / (37 - r)) / 2;
function maxSeries(vid) {
  return history(vid, null).map(h => {
    let best = null;
    for (const st of h.sets) { const e = est1rm(st.w, st.r); if (e && (!best || e > best.e)) best = { e, st }; }
    return best && { d: h.date, x: dayNum(h.date), y: Math.round(best.e), st: best.st };
  }).filter(Boolean).reverse();
}
function renderMax() {
  const t = dayNum(todayStr());
  return S.template.flatMap(sl => sl.variants.filter(v => v.heavy).map(v => {
    const M = maxSeries(v.id); if (!M.length) return '';
    const bestIn = (a, b) => M.filter(p => p.x > a && p.x <= b).reduce((m, p) => !m || p.y > m.y ? p : m, null);
    const cur = bestIn(t - 42, t) || M[M.length - 1], prev = bestIn(cur.x - 84, cur.x - 42);
    return `<section class="card max-card">
      <div class="card-h"><h2>Est. ${esc(v.name.replace(/ press$/i, ''))} max</h2>${prev ? pill(cur.y >= prev.y ? 'good' : 'warn', cur.y >= prev.y ? '▲' : '▼', `${cur.y - prev.y >= 0 ? '+' : ''}${cur.y - prev.y} lb`) : ''}</div>
      <div class="max-v">${cur.y}<small> lb</small></div>
      <div class="small muted">From ${fmtSet(cur.st)} on ${fmtDate(cur.d)} · best set in the last 6 weeks</div>
      ${M.length > 1 ? `<div class="chart-wrap"><canvas id="ch-max-${v.id}" class="short"></canvas><div class="tip"></div></div>` : ''}
    </section>`;
  })).join('');
}
function drawMax() {
  for (const sl of S.template) for (const v of sl.variants) {
    const cv = document.getElementById('ch-max-' + v.id); if (!cv) continue;
    const M = maxSeries(v.id);
    drawChart(cv, { x0: M[0].x, x1: Math.max(M[M.length - 1].x, dayNum(todayStr())), fmtTip: x => x + ' lb',
      series: [{ type: 'line', pts: M, color: '#ff4d6d', tip: 'Est. max' }, { type: 'dots', pts: M, color: '#ff4d6d' }] });
  }
}

/* Read-only look at what the next upper day will recommend (same logic the workout uses). */
function previewRow(sl, v, mode) {
  const heavy = mode === 'heavy';
  const n = heavy ? heavyN(v) : sl.lastN || 2;
  const rec = recommend(sl, v, n, mode);
  const tgt = o => `${o.sets[0].w} × ${o.sets[0].r}${heavy ? '' : '+'}`;
  const main = rec.options.find(o => o.key === rec.primary), alt = rec.options.find(o => o.key !== rec.primary);
  return `<div class="pv-row">
    <div class="pv-l"><div class="pv-slot">${esc(sl.name)}</div><div class="pv-var">${esc(v.name)}${heavy ? ` · heavy ${n}×${v.heavy.reps}` : ` · ${n} sets`}</div></div>
    <div class="pv-tgt">${main ? `<b>${tgt(main)}</b><span>${esc(main.title)}${alt ? ` · or ${tgt(alt)}` : ''}</span>` : '<span>No history yet</span>'}</div>
  </div>`;
}
function renderPreview() {
  if (!S.sessions.length) return '';
  const rows = S.template.map(sl => {
    if (ui.previewAll) return sl.variants.flatMap(v => [previewRow(sl, v, 'vol'), ...(v.heavy ? [previewRow(sl, v, 'heavy')] : [])]).join('');
    const v = varById(sl, sl.last) || sl.variants[0];
    return previewRow(sl, v, v.heavy && sl.lastMode === 'heavy' ? 'heavy' : 'vol');
  }).join('');
  return `<section class="card">
    <div class="card-h"><h2>Next upper day</h2>
      <button class="tgt-btn" data-act="preview-all">${ui.previewAll ? 'Last used only' : 'All variations'}</button></div>
    <div class="small muted" style="margin-bottom:6px">Set 1 target: hit at least this. ${ui.previewAll ? '' : 'Shows the variation you used last time.'}</div>
    ${rows}
  </section>`;
}

function renderLift() {
  if (S.active) return renderSession();
  const sess = [...S.sessions].sort((a, b) => b.date.localeCompare(a.date) || b.t - a.t);
  const opts = S.template.map(sl => `<optgroup label="${esc(sl.name)}">${sl.variants.map(v => `<option value="${v.id}" ${ui.progVar === v.id ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</optgroup>`).join('');
  if (!ui.progVar) ui.progVar = S.template[0]?.variants[0]?.id;
  return `<section class="card">
    <h2>Upper day</h2>
    <p class="muted" style="margin:0 0 4px">${sess.length ? 'Last session: ' + fmtDate(sess[0].date) : 'No sessions yet.'}</p>
    <button class="btn primary full" data-act="start">Start upper day</button>
  </section>
  ${renderMax()}
  ${renderPreview()}
  <section class="card">
    <h2>Exercise progress</h2>
    <select id="prog-var">${opts}</select>
    <div class="chart-wrap"><canvas id="ch-e1rm"></canvas><div class="tip"></div></div>
    <div class="small muted">Top-set estimated 1RM (Epley). Up and to the right = progressive overload.</div>
    <div id="prog-list"></div>
  </section>
  <section class="card">
    <h2>Past sessions</h2>
    ${sess.length ? sess.slice(0, 30).map(s => `<div class="sess"><div class="h"><b>${fmtDate(s.date)}</b><span><button class="btn sm" data-act="edit-sess" data-id="${s.id}">Edit</button> <button class="btn sm danger" data-act="del-sess" data-id="${s.id}">Delete</button></span></div>
      ${s.ex.map(e => `<div class="l">${esc(e.name)}${e.mode === 'heavy' ? ' (heavy)' : ''}: ${e.sets.map(fmtSet).join(', ')}</div>`).join('')}</div>`).join('') : '<p class="muted">Nothing logged yet.</p>'}
  </section>`;
}

function renderSession() {
  const a = S.active;
  return `<section class="card">
    <div class="row"><div><h2 style="margin:0">${a.editing ? 'Editing session' : 'Upper day in progress'}</h2><div class="small muted">F = set taken to failure</div></div>
    <input class="shrink" style="width:150px;margin:0" type="date" id="sess-date" value="${a.date}"></div>
  </section>
  ${a.ex.map((e, i) => renderEx(e, i)).join('')}
  <button class="btn primary full" data-act="finish">${a.editing ? 'Save changes' : 'Finish workout'}</button>
  <button class="btn full danger" data-act="cancel">${a.editing ? 'Discard changes' : 'Cancel workout'}</button>`;
}

function renderEx(e, i) {
  const sl = slotById(e.slot); if (!sl) return '';
  if (!varById(sl, e.v)) { e.v = sl.variants[0].id; fillFromRec(e, false); }
  const v = varById(sl, e.v), heavy = e.mode === 'heavy';
  const rec = recommend(sl, v, e.n, e.mode, S.active.editing);
  const optHtml = o => {
    const f = o.sets[0];
    const rest = heavy ? `${o.sets.length} sets` : o.sets.length > 1 ? 'then ' + o.sets.slice(1).map(x => `${x.w}×${x.r}+`).join(', ') : '';
    return `<button class="opt ${e.opt === o.key ? 'on' : ''}" data-act="opt" data-i="${i}" data-k="${o.key}">
      <span class="tgt">${f.w} lb × ${f.r}${heavy ? '' : '+'}</span>${o.key === rec.primary ? '<span class="star">RECOMMENDED</span>' : ''}<br>
      <span class="muted">${esc(o.title)}: ${esc(o.why)}${rest ? ' · ' + rest : ''}</span></button>`;
  };
  return `<section class="card ex ${e.skip ? 'skipped' : ''}" data-i="${i}">
    <div class="ex-head"><div><div class="slot">${esc(sl.name)}</div><div class="small muted">${heavy ? `Heavy ${v.heavy.sets}×${v.heavy.reps} · straight sets` : `${sl.repMin}–${sl.repMax} reps to failure`}</div></div>
      <button class="btn sm" data-act="skip" data-i="${i}">${e.skip ? 'Include' : 'Skip'}</button></div>
    <div class="chips">${sl.variants.map(x => `<button class="chip ${x.id === e.v ? 'on' : ''}" data-act="variant" data-i="${i}" data-v="${x.id}">${esc(x.name)}</button>`).join('')}</div>
    ${v.heavy ? `<div class="seg" style="margin-right:8px">${[['vol', 'Volume'], ['heavy', 'Heavy']].map(([m, l]) => `<button class="${(e.mode || 'vol') === m ? 'on' : ''}" data-act="mode" data-i="${i}" data-m="${m}">${l}</button>`).join('')}</div>` : ''}
    ${heavy ? '' : `<div class="seg">${[2, 3].map(n => `<button class="${e.n === n ? 'on' : ''}" data-act="nsets" data-i="${i}" data-n="${n}">${n} sets</button>`).join('')}</div>`}
    <div class="rec">
      ${rec.none ? `<div class="muted">${esc(rec.none)}</div>` : `<div class="last">${esc(rec.last)}</div>
      <div class="k">${heavy ? 'Today' : 'Hit at least one of these'}</div>
      <div class="opts">${rec.options.map(optHtml).join('')}</div>
      ${rec.notes.map(n => `<div class="note">• ${esc(n)}</div>`).join('')}`}
    </div>
    ${v.reset ? `<div class="fresh">↺ Fresh start since ${fmtDate(v.reset.date)} · <button class="linkbtn" data-act="undo-reset" data-i="${i}">undo</button></div>`
      : `<button class="linkbtn fresh-btn" data-act="reset-var" data-i="${i}">↺ Changed form? Start fresh</button>`}
    <table class="sets"><tr><th></th><th>Weight</th><th>Reps</th><th>Fail</th><th></th></tr>
    ${e.sets.map((s, j) => `<tr>
      <td class="n">${j + 1}</td>
      <td><input type="number" inputmode="decimal" step="any" data-f="w" data-i="${i}" data-j="${j}" value="${s.w ?? ''}"></td>
      <td><input class="${hit(s) ? 'hit' : ''}" type="number" inputmode="numeric" data-f="r" data-i="${i}" data-j="${j}" value="${s.r ?? ''}" placeholder="${s.tr ? s.tr + (heavy ? '' : '+') : ''}"></td>
      <td><button class="fbtn ${s.f ? 'on' : ''}" data-act="fail" data-i="${i}" data-j="${j}">F</button></td>
      <td><button class="x" data-act="del-set" data-i="${i}" data-j="${j}">×</button></td></tr>`).join('')}
    </table>
    <button class="linkbtn" data-act="add-set" data-i="${i}">+ Add set</button>
  </section>`;
}

function renderTrends() {
  const rows = weeklyRows();
  return `<section class="card">
    <div class="seg">${[[30, '30d'], [90, '90d'], [365, '1y'], [0, 'All']].map(([d, l]) => `<button class="${ui.range === d ? 'on' : ''}" data-act="range" data-d="${d}">${l}</button>`).join('')}</div>
  </section>
  <section class="card"><h2>Weight (lb)</h2>
    <div class="chart-wrap"><canvas id="ch-weight"></canvas><div class="tip"></div></div>
    <div class="legend"><span><i class="dot" style="background:#ff4d6d88"></i>Daily</span><span><i style="background:#ff4d6d"></i>7-day avg</span><span><i class="dash"></i>Goal pace</span></div>
  </section>
  <section class="card"><h2>Waist (in)</h2>
    <div class="chart-wrap"><canvas id="ch-waist"></canvas><div class="tip"></div></div>
  </section>
  ${measOn().length ? (() => {
    const ks = measOn(); if (!ks.includes(ui.measK)) ui.measK = ks[0];
    const rowsM = ks.map(k => {
      const sr = series(k), l = sr[sr.length - 1]; if (!l) return `<tr><td>${MEAS[k]}</td><td>—</td><td>—</td><td>—</td></tr>`;
      const m1 = sr.filter(p => p.x <= l.x - 28).pop(), f = sr[0];
      return `<tr><td>${MEAS[k]}</td><td>${l.y}</td><td>${m1 ? sign(l.y - m1.y) : '—'}</td><td>${sr.length > 1 ? sign(l.y - f.y) : '—'}</td></tr>`;
    }).join('');
    return `<section class="card"><h2>Measurements (in)</h2>
      <div class="seg scroll">${ks.map(k => `<button class="${ui.measK === k ? 'on' : ''}" data-act="meas-k" data-k="${k}">${MEAS[k]}</button>`).join('')}</div>
      <div class="chart-wrap"><canvas id="ch-meas"></canvas><div class="tip"></div></div>
      <table class="wk" style="margin-top:10px"><tr><th>Part</th><th>Latest</th><th>~4 wk</th><th>Total</th></tr>${rowsM}</table>
    </section>`;
  })() : ''}
  <section class="card"><h2>Est. body fat (%)</h2>
    <div class="chart-wrap"><canvas id="ch-bf"></canvas><div class="tip"></div></div>
  </section>
  <section class="card"><h2>Calories (kcal)</h2>
    <div class="chart-wrap"><canvas id="ch-cal"></canvas><div class="tip"></div></div>
    <div class="legend"><span><i style="background:var(--cal)"></i>Daily total</span><span><i class="dash"></i>Target</span></div>
  </section>
  <section class="card"><h2>By week</h2>
    ${rows.length ? `<table class="wk"><tr><th>Week of</th><th>Avg wt</th><th>Δ</th><th>Waist</th><th>Avg kcal</th></tr>
    ${rows.map(r => `<tr><td>${fmtShort(r.x)}</td><td>${r.w ? r1(r.w) : '—'}</td><td>${r.dw != null ? sign(r.dw, 1) : '—'}</td><td>${r.wa ? r2(r.wa) : '—'}</td><td>${r.c ? Math.round(r.c) : '—'}</td></tr>`).join('')}</table>`
      : '<p class="muted">Log some days to see weekly averages.</p>'}
  </section>`;
}

function weeklyRows() {
  const weeks = {};
  for (const d of Object.keys(S.days)) {
    const x = dayNum(d), dow = (new Date(x * 864e5).getUTCDay() + 6) % 7, wk = x - dow; // Monday start
    (weeks[wk] ||= { x: wk, w: [], wa: [], c: [] });
    const day = S.days[d];
    if (day.weight) weeks[wk].w.push(day.weight);
    if (day.waist) weeks[wk].wa.push(day.waist);
    const c = day.skip ? null : calTotal(day); if (c) weeks[wk].c.push(c);
  }
  const rows = Object.values(weeks).sort((a, b) => a.x - b.x).map(w => ({ x: w.x, w: avg(w.w), wa: avg(w.wa), c: avg(w.c) }));
  rows.forEach((r, i) => { const p = rows[i - 1]; r.dw = p && p.w && r.w && r.x - p.x === 7 ? r.w - p.w : null; });
  return rows.reverse().slice(0, 16);
}

function renderSettings() {
  const s = S.settings;
  const presets = [[0.25, 'Lean +0.25'], [0.5, '+0.5'], [0.75, '+0.75'], [1, '+1.0']];
  const cutPresets = [[0.5, '−0.5'], [1, '−1.0'], [1.5, '−1.5']];
  return `<section class="card">
    <h2>Phase</h2>
    <div class="seg phase-seg">${Object.entries(PHASES).map(([k, l]) => `<button class="${s.phase === k ? 'on' : ''}" data-act="phase" data-p="${k}">${l}</button>`).join('')}</div>
    <h3>Bulk rate (gain per week)</h3>
    <div class="chips">${presets.map(([v, l]) => `<button class="chip ${s.goalRate === v ? 'on' : ''}" data-act="goal" data-v="${v}">${l} lb</button>`).join('')}</div>
    <label>Custom (lb/week)<input type="number" step="0.05" inputmode="decimal" data-set="goalRate" value="${s.goalRate}"></label>
    <div class="small muted" style="margin-top:6px">≈ ${Math.round(s.goalRate * 500)} kcal/day above maintenance.</div>
    <h3>Cut rate (loss per week)</h3>
    <div class="chips">${cutPresets.map(([v, l]) => `<button class="chip ${s.cutRate === v ? 'on' : ''}" data-act="cutgoal" data-v="${v}">${l} lb</button>`).join('')}</div>
    <div class="small muted">≈ ${Math.round(s.cutRate * 500)} kcal/day below maintenance.</div>
  </section>
  <section class="card">
    <h2>Body</h2>
    <div class="row">
      <label>Height (in)<input type="number" step="0.5" inputmode="decimal" data-set="height" value="${s.height ?? ''}" placeholder="e.g. 70"></label>
      <div><label>Navy formula</label><div class="seg" style="margin-top:5px">${[['m', 'Male'], ['f', 'Female']].map(([k, l]) => `<button class="${s.sex === k ? 'on' : ''}" data-act="sex" data-p="${k}">${l}</button>`).join('')}</div></div>
    </div>
    <div class="small muted" style="margin-top:6px">Used only for the body-fat estimate. The female formula also asks for hips.</div>
    <h3>Measurements to track</h3>
    <div class="chips">${Object.entries(MEAS).map(([k, l]) => `<button class="chip ${measOn().includes(k) ? 'on' : ''}" data-act="meas-toggle" data-k="${k}">${l}</button>`).join('')}</div>
  </section>
  <section class="card">
    <h2>Waist limits</h2>
    <div class="row">
      <label>Warning (in/wk)<input type="number" step="0.025" inputmode="decimal" data-set="waistWarn" value="${s.waistWarn}"></label>
      <label>Alarm (in/wk)<input type="number" step="0.025" inputmode="decimal" data-set="waistCrit" value="${s.waistCrit}"></label>
    </div>
    <div class="small muted" style="margin-top:6px">${s.waistWarn} in/wk ≈ ${r2(s.waistWarn * 4.33)} in/month · ${s.waistCrit} in/wk ≈ ${r2(s.waistCrit * 4.33)} in/month.</div>
    <h3>Hard cutoff</h3>
    <label>Waist size that means "time to cut" (in)<input type="number" step="0.25" inputmode="decimal" data-set="waistCutoff" data-nullable="1" value="${s.waistCutoff ?? ''}" placeholder="Off, e.g. 34"></label>
    <div class="small muted" style="margin-top:6px">Uses the average of your last two waist readings. Leave blank to turn it off.</div>
  </section>
  <section class="card">
    <h2>Calorie target</h2>
    <label>Daily kcal<input type="number" inputmode="numeric" data-set="calTarget" value="${s.calTarget}"></label>
  </section>
  <section class="card">
    <h2>Upper day exercises</h2>
    <div class="small muted">Rep range drives the overload logic: hit the top on set 1 and it tells you to add weight. "Jump" = smallest weight increase for that exercise (per dumbbell for DB moves).</div>
    ${S.template.map((sl, i) => `<div class="slotedit">
      <div class="row"><label>Slot<input data-slot="${i}" data-k="name" value="${esc(sl.name)}"></label>
        <label style="flex:0 0 70px">Min<input type="number" data-slot="${i}" data-k="repMin" value="${sl.repMin}"></label>
        <label style="flex:0 0 70px">Max<input type="number" data-slot="${i}" data-k="repMax" value="${sl.repMax}"></label></div>
      <div class="varrow small muted" style="margin-top:6px"><span>Variation</span><span>Jump</span><span></span></div>
      ${sl.variants.map((v, j) => `<div class="varrow"><input data-slot="${i}" data-var="${j}" data-k="name" value="${esc(v.name)}"><input type="number" step="any" data-slot="${i}" data-var="${j}" data-k="inc" value="${v.inc}"><button class="x" data-act="del-var" data-i="${i}" data-j="${j}">×</button></div>
      ${v.heavy ? `<div class="heavyrow small muted">Heavy mode <input type="number" data-slot="${i}" data-var="${j}" data-hk="sets" value="${v.heavy.sets}"> sets × <input type="number" data-slot="${i}" data-var="${j}" data-hk="reps" value="${v.heavy.reps}"> reps <button class="linkbtn" data-act="heavy" data-i="${i}" data-j="${j}">remove</button></div>`
        : `<button class="linkbtn small" style="margin:-4px 0 4px" data-act="heavy" data-i="${i}" data-j="${j}">+ heavy mode (e.g. 5×3)</button>`}
      ${v.reset ? `<div class="fresh small">↺ Fresh start since ${fmtDate(v.reset.date)} · <button class="linkbtn" data-act="undo-reset-s" data-i="${i}" data-j="${j}">undo</button></div>`
        : `<button class="linkbtn small" style="margin:-4px 0 4px 12px" data-act="reset-var-s" data-i="${i}" data-j="${j}">↺ fresh start</button>`}`).join('')}
      <button class="linkbtn" data-act="add-var" data-i="${i}">+ Add variation</button>
      <button class="linkbtn" style="color:var(--crit);float:right" data-act="del-slot" data-i="${i}">Remove slot</button>
    </div>`).join('')}
    <button class="btn full" data-act="add-slot">+ Add exercise slot</button>
  </section>
  <section class="card">
    <h2>Backup</h2>
    <div class="small muted">Data is stored only on this device. Export a backup now and then.</div>
    <div class="row" style="margin-top:8px"><button class="btn" data-act="export">Export</button><button class="btn" data-act="import">Import</button></div>
    <input type="file" id="import-file" accept="application/json" hidden>
    <button class="btn full danger" data-act="reset">Erase all data</button>
  </section>`;
}

/* ---------- charts (canvas, single y-axis each) ---------- */
function niceTicks(lo, hi, n = 4) {
  const span = hi - lo || 1, raw = span / n, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw);
  const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}
function drawChart(cv, cfg) {
  if (!cv) return;
  const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  cv.width = W * dpr; cv.height = H * dpr;
  const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const L = 42, R = 10, T = 10, B = 22, pw = W - L - R, ph = H - T - B;
  const ys = cfg.series.flatMap(s => s.pts.map(p => p.y));
  if (cfg.zero) ys.push(0);
  if (!ys.length || cfg.x1 < cfg.x0) {
    c.fillStyle = '#9aa3ad'; c.font = '13px sans-serif'; c.textAlign = 'center';
    c.fillText('No data yet', W / 2, H / 2); cv._chart = null; return;
  }
  let lo = Math.min(...ys), hi = Math.max(...ys);
  const pad = (hi - lo) * 0.1 || Math.max(1, Math.abs(hi) * 0.02);
  lo = cfg.zero ? 0 : lo - pad; hi += pad;
  const ticks = niceTicks(lo, hi);
  const x0 = cfg.x0, x1 = Math.max(cfg.x1, cfg.x0 + 1);
  const X = x => L + (x - x0) / (x1 - x0) * pw, Y = y => T + (1 - (y - lo) / (hi - lo)) * ph;
  const paint = hoverX => {
    c.clearRect(0, 0, W, H);
    c.font = '11px sans-serif'; c.fillStyle = '#9aa3ad'; c.strokeStyle = '#262a33'; c.lineWidth = 1;
    c.textAlign = 'right'; c.textBaseline = 'middle';
    for (const t of ticks) { const y = Math.round(Y(t)) + .5; c.beginPath(); c.moveTo(L, y); c.lineTo(W - R, y); c.stroke(); c.fillText(cfg.fmt ? cfg.fmt(t) : t, L - 6, y); }
    c.textAlign = 'center'; c.textBaseline = 'top';
    const nl = Math.min(4, Math.max(1, x1 - x0));
    for (let i = 0; i <= nl; i++) { const x = x0 + (x1 - x0) * i / nl; c.textAlign = i === 0 ? 'left' : i === nl ? 'right' : 'center'; c.fillText(fmtShort(Math.round(x)), X(x), H - B + 6); }
    for (const s of cfg.series) {
      c.strokeStyle = c.fillStyle = s.color; c.setLineDash(s.type === 'dash' ? [5, 4] : []);
      if (s.type === 'line' || s.type === 'dash') {
        c.lineWidth = 2; c.lineJoin = 'round'; c.beginPath();
        s.pts.forEach((p, i) => i ? c.lineTo(X(p.x), Y(p.y)) : c.moveTo(X(p.x), Y(p.y))); c.stroke();
        if (s.type === 'line' && s.pts.length === 1) { c.beginPath(); c.arc(X(s.pts[0].x), Y(s.pts[0].y), 4, 0, 7); c.fill(); }
      } else if (s.type === 'dots') {
        for (const p of s.pts) { c.beginPath(); c.arc(X(p.x), Y(p.y), 3.5, 0, 7); c.fill(); }
      } else if (s.type === 'bars') {
        const bw = Math.max(2, Math.min(14, pw / (x1 - x0 + 1) - 2));
        for (const p of s.pts) {
          const x = X(p.x) - bw / 2, y = Y(p.y), h = Y(0) - y, rr = Math.min(3, bw / 2, h);
          c.beginPath(); c.moveTo(x, y + h); c.lineTo(x, y + rr); c.quadraticCurveTo(x, y, x + rr, y); c.lineTo(x + bw - rr, y); c.quadraticCurveTo(x + bw, y, x + bw, y + rr); c.lineTo(x + bw, y + h); c.fill();
        }
      }
    }
    c.setLineDash([]);
    if (hoverX != null) {
      c.strokeStyle = '#9aa3ad'; c.lineWidth = 1; c.beginPath(); c.moveTo(X(hoverX) + .5, T); c.lineTo(X(hoverX) + .5, T + ph); c.stroke();
      for (const s of cfg.series) { const p = s.pts.find(q => q.x === hoverX); if (p && s.type !== 'bars') { c.fillStyle = s.color; c.strokeStyle = '#171a21'; c.lineWidth = 2; c.beginPath(); c.arc(X(p.x), Y(p.y), 5, 0, 7); c.fill(); c.stroke(); } }
    }
  };
  paint(null);
  const tip = cv.parentElement.querySelector('.tip');
  const move = ev => {
    const rect = cv.getBoundingClientRect(), px = ev.clientX - rect.left;
    const xs = [...new Set(cfg.series.filter(s => s.tip).flatMap(s => s.pts.map(p => p.x)))];
    if (!xs.length) return;
    const xv = x0 + (px - L) / pw * (x1 - x0);
    const hx = xs.reduce((a, b) => Math.abs(b - xv) < Math.abs(a - xv) ? b : a);
    paint(hx);
    const lines = cfg.series.filter(s => s.tip).map(s => { const p = s.pts.find(q => q.x === hx); return p ? `${s.tip}: <b>${cfg.fmtTip ? cfg.fmtTip(p.y) : p.y}</b>` : ''; }).filter(Boolean);
    tip.innerHTML = `<div class="muted">${fmtDate(fromNum(hx))}</div>${lines.join('<br>')}`;
    tip.style.display = 'block';
    const tx = X(hx); tip.style.left = Math.min(W - tip.offsetWidth, Math.max(0, tx - tip.offsetWidth / 2)) + 'px'; tip.style.top = '-8px';
  };
  const leave = () => { tip.style.display = 'none'; paint(null); };
  cv.onpointermove = move; cv.onpointerdown = move; cv.onpointerleave = leave; cv.onpointerup = e => { if (e.pointerType !== 'mouse') setTimeout(leave, 1500); };
}

function rangeStart(pts) {
  const t = dayNum(todayStr());
  const first = pts.length ? Math.min(...pts.map(p => p.x)) : t;
  return ui.range ? Math.max(first, t - ui.range) : first;
}
function trailingAvg(pts, days = 7) {
  return pts.map(p => ({ x: p.x, y: r2(avg(pts.filter(q => q.x > p.x - days && q.x <= p.x).map(q => q.y))) }));
}
function drawTrends() {
  const t = dayNum(todayStr());
  const W = series('weight'), Wa = series('waist'), C = calSeries();
  const all = [...W, ...Wa, ...C, ...measOn().flatMap(k => series(k))], x0 = rangeStart(all);
  const cut = pts => pts.filter(p => p.x >= x0);
  const wAvg = cut(trailingAvg(W));
  const goal = wAvg.length ? [{ x: wAvg[0].x, y: wAvg[0].y }, { x: t, y: r2(wAvg[0].y + phaseGoal() / 7 * (t - wAvg[0].x)) }] : [];
  drawChart($('#ch-weight'), { x0, x1: t, fmtTip: v => v + ' lb', series: [
    { type: 'dots', pts: cut(W), color: '#ff4d6d88', tip: 'Weight' },
    { type: 'line', pts: wAvg, color: '#ff4d6d', tip: '7-day avg' },
    { type: 'dash', pts: goal, color: '#9aa3ad' }] });
  drawChart($('#ch-waist'), { x0, x1: t, fmtTip: v => v + ' in', series: [
    { type: 'line', pts: cut(Wa), color: '#a78bfa', tip: 'Waist' },
    { type: 'dots', pts: cut(Wa), color: '#a78bfa' }] });
  if (ui.measK && $('#ch-meas')) {
    const M = cut(series(ui.measK));
    drawChart($('#ch-meas'), { x0, x1: t, fmtTip: v => v + ' in', series: [
      { type: 'line', pts: M, color: '#ff7a3d', tip: MEAS[ui.measK] }, { type: 'dots', pts: M, color: '#ff7a3d' }] });
  }
  const BF = cut(bfSeries());
  drawChart($('#ch-bf'), { x0, x1: t, fmtTip: v => v + '%', series: [
    { type: 'line', pts: BF, color: '#f0a35e', tip: 'Body fat' }, { type: 'dots', pts: BF, color: '#f0a35e' }] });
  drawChart($('#ch-cal'), { x0, x1: t, zero: true, fmtTip: v => v + ' kcal', series: [
    { type: 'bars', pts: cut(C), color: '#2bb3a3', tip: 'Calories' },
    { type: 'dash', pts: [{ x: x0, y: S.settings.calTarget }, { x: t, y: S.settings.calTarget }], color: '#9aa3ad' }] });
}
function drawProgress() {
  const sel = $('#prog-var'); if (!sel) return;
  ui.progVar = sel.value;
  const h = history(ui.progVar, null).reverse();
  const pts = h.map(x => ({ x: dayNum(x.date), y: r1(e1rm(x.sets[0].w, x.sets[0].r)) }));
  const t = dayNum(todayStr());
  drawChart($('#ch-e1rm'), { x0: pts.length ? pts[0].x : t, x1: Math.max(t, pts.length ? pts[pts.length - 1].x : t), fmtTip: v => v + ' e1RM',
    series: [{ type: 'line', pts, color: '#ff4d6d', tip: 'Top set' }, { type: 'dots', pts, color: '#ff4d6d' }] });
  $('#prog-list').innerHTML = h.slice().reverse().slice(0, 8).map(x => `<div class="sess l">${fmtDate(x.date)}${x.mode === 'heavy' ? ' (heavy)' : ''} — ${x.sets.map(fmtSet).join(', ')}</div>`).join('');
}

/* ---------- events ---------- */
document.querySelector('.tabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-tab]'); if (!b) return;
  ui.tab = b.dataset.tab; ui.editCal = null; ui.editTarget = false; if (ui.tab === 'today') ui.logDate = todayStr();
  render(); scrollTo(0, 0);
});

const main = $('#main');
main.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const act = b.dataset.act, i = +b.dataset.i, j = +b.dataset.j;
  const ex = S.active && S.active.ex[i];
  const day = () => (S.days[ui.logDate] ||= {});
  switch (act) {
    case 'save-checkin': {
      const d = day();
      for (const k of ['weight', 'waist', 'neck', 'hip']) {
        const el = $('#in-' + k); if (!el) continue;
        const v = num(el.value); if (v) d[k] = v; else delete d[k];
      }
      break;
    }
    case 'del-cal': { const d = day(); d.cals = d.cals.filter(c => c.id !== b.dataset.id); ui.editCal = null; break; }
    case 'edit-cal': ui.editCal = ui.editCal === b.dataset.id ? null : b.dataset.id; render(); $('#ec-kcal')?.focus(); return;
    case 'save-cal': {
      const c = day().cals.find(x => x.id === b.dataset.id), k = num($('#ec-kcal').value);
      if (c && k) { c.kcal = Math.round(k); c.label = $('#ec-label').value.trim(); }
      ui.editCal = null; break;
    }
    case 'quick': { const d = day(); (d.cals ||= []).push({ id: uid(), kcal: +b.dataset.k, label: b.dataset.l || '' }); break; }
    case 'edit-target': ui.editTarget = !ui.editTarget; render(); $('#tgt-in')?.focus(); return;
    case 'tgt-step': { const el = $('#tgt-in'); el.value = Math.max(0, (num(el.value) || 0) + +b.dataset.d); return; }
    case 'use-suggest': S.settings.calTarget = stats().suggest; break;
    case 'start': startSession(); break;
    case 'edit-sess': editSession(b.dataset.id); break;
    case 'del-sess': if (!confirm('Delete this session?')) return; S.sessions = S.sessions.filter(s => s.id !== b.dataset.id); break;
    case 'skip': ex.skip = !ex.skip; break;
    case 'variant': ex.v = b.dataset.v; ex.opt = null; fillFromRec(ex, false); break;
    case 'mode': { const sl = slotById(ex.slot), v = varById(sl, ex.v); ex.mode = b.dataset.m; ex.n = ex.mode === 'heavy' ? heavyN(v) : sl.lastN || 2; ex.opt = null; fillFromRec(ex, false); break; }
    case 'nsets': ex.n = +b.dataset.n; fillFromRec(ex, true); break;
    case 'opt': ex.opt = b.dataset.k; fillFromRec(ex, true); break;
    case 'fail': ex.sets[j].f = !ex.sets[j].f; break;
    case 'add-set': { const p = ex.sets[ex.sets.length - 1]; ex.sets.push({ w: p ? p.w : '', r: '', tr: '', tw: null, f: false }); ex.n = Math.max(ex.n, ex.sets.length); break; }
    case 'del-set': ex.sets.splice(j, 1); break;
    case 'finish': finishSession(); break;
    case 'cancel': if (!confirm(S.active.editing ? 'Discard changes?' : 'Cancel this workout? Entered sets will be lost.')) return; S.active = null; break;
    case 'range': ui.range = +b.dataset.d; break;
    case 'goal': S.settings.goalRate = +b.dataset.v; break;
    case 'cutgoal': S.settings.cutRate = +b.dataset.v; break;
    case 'phase': S.settings.phase = b.dataset.p; break;
    case 'sex': S.settings.sex = b.dataset.p; break;
    case 'day-step': { const x = dayNum(ui.logDate) + +b.dataset.d; if (x <= dayNum(todayStr())) ui.logDate = fromNum(x); ui.editCal = null; render(); return; }
    case 'goto-day': ui.logDate = b.dataset.d; ui.editCal = null; render(); scrollTo(0, 0); return;
    case 'skip-day': { const d = day(); if (d.skip) delete d.skip; else d.skip = true; break; }
    case 'skip-missed': for (const ds of missedDays()) (S.days[ds] ||= {}).skip = true; break;
    case 'toggle-meas': ui.showMeas = !ui.showMeas; render(); return;
    case 'save-meas': {
      const d = day();
      for (const k of measOn()) { const el = $('#in-' + k); if (!el) continue; const v = num(el.value); if (v) d[k] = v; else delete d[k]; }
      ui.showMeas = false; break;
    }
    case 'meas-toggle': { const k = b.dataset.k, m = S.settings.measures; S.settings.measures = m.includes(k) ? m.filter(x => x !== k) : Object.keys(MEAS).filter(x => x === k || m.includes(x)); break; }
    case 'meas-k': ui.measK = b.dataset.k; break;
    case 'preview-all': ui.previewAll = !ui.previewAll; break;
    case 'apply-adjust': S.settings.calTarget = +b.dataset.k; S.settings.lastAdjust = todayStr(); break;
    case 'keep-adjust': S.settings.lastAdjust = todayStr(); break;
    case 'use-phase': S.settings.phase = b.dataset.p; S.settings.calTarget = +b.dataset.k; S.settings.lastAdjust = todayStr(); break;
    case 'reset-var': case 'undo-reset': {
      const sl = slotById(ex.slot), v = varById(sl, ex.v);
      if (act === 'reset-var') {
        if (!confirm(`Fresh start for ${v.name}?\n\nOld sessions stay in your history but stop counting for targets and warnings. Today becomes the new baseline.`)) return;
        v.reset = { date: S.active.date, t: Date.now() - 1 };
      } else delete v.reset;
      ex.opt = null; fillFromRec(ex, true); break;
    }
    case 'reset-var-s': case 'undo-reset-s': {
      const v = S.template[i].variants[j];
      if (act === 'reset-var-s') {
        if (!confirm(`Fresh start for ${v.name}? Old sessions stop counting for targets; your next session becomes the baseline.`)) return;
        v.reset = { date: todayStr(), t: Date.now() };
      } else delete v.reset;
      break;
    }
    case 'heavy': { const v = S.template[i].variants[j]; v.heavy = v.heavy ? null : { sets: 5, reps: 3 }; break; }
    case 'add-var': S.template[i].variants.push({ id: uid(), name: 'New variation', inc: 5 }); break;
    case 'del-var': { const sl = S.template[i]; if (sl.variants.length < 2) return alert('A slot needs at least one variation.'); if (!confirm(`Remove ${sl.variants[j].name}? Its history stays in past sessions.`)) return; sl.variants.splice(j, 1); break; }
    case 'add-slot': S.template.push({ id: uid(), name: 'New exercise', repMin: 8, repMax: 12, last: null, lastN: 2, variants: [{ id: uid(), name: 'Variation', inc: 5 }] }); break;
    case 'del-slot': if (!confirm(`Remove the ${S.template[i].name} slot?`)) return; S.template.splice(i, 1); break;
    case 'export': {
      const blob = new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `bulk-backup-${todayStr()}.json`; a.click();
      return;
    }
    case 'import': $('#import-file').click(); return;
    case 'reset': if (!confirm('Erase ALL data on this device? Export first if unsure.')) return; S = fresh(); break;
    default: return;
  }
  save(); render();
});

main.addEventListener('submit', e => {
  if (e.target.id === 'tgt-form') {
    e.preventDefault();
    const v = num($('#tgt-in').value); if (v > 0) S.settings.calTarget = Math.round(v);
    ui.editTarget = false; save(); render(); return;
  }
  if (e.target.id !== 'cal-form') return;
  e.preventDefault();
  const k = num($('#cal-kcal').value); if (!k) return;
  const d = (S.days[ui.logDate] ||= {});
  (d.cals ||= []).push({ id: uid(), kcal: Math.round(k), label: $('#cal-label').value.trim() });
  save(); render(); $('#cal-kcal').focus();
});

main.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.f && S.active) { // set inputs: update without re-render so typing isn't interrupted
    const st = S.active.ex[+el.dataset.i].sets[+el.dataset.j];
    st[el.dataset.f] = el.value === '' ? '' : num(el.value);
    const ri = main.querySelector(`input[data-f="r"][data-i="${el.dataset.i}"][data-j="${el.dataset.j}"]`);
    if (ri) ri.classList.toggle('hit', !!hit(st));
    save();
  }
});

main.addEventListener('change', e => {
  const el = e.target;
  if (el.id === 'log-date') { ui.logDate = el.value || todayStr(); render(); return; }
  if (el.id === 'sess-date') { S.active.date = el.value || todayStr(); save(); return; }
  if (el.id === 'prog-var') { drawProgress(); return; }
  if (el.id === 'import-file') {
    const f = el.files[0]; if (!f) return;
    f.text().then(txt => {
      try { const d = JSON.parse(txt); if (!d.settings || !d.days) throw 0; if (!confirm('Replace all current data with this backup?')) return; S = d; save(); render(); }
      catch { alert('That file is not a valid backup.'); }
    });
    return;
  }
  if (el.dataset.set) { const v = num(el.value); if (v != null || el.dataset.nullable) { S.settings[el.dataset.set] = v; save(); render(); } return; }
  if (el.dataset.hk) { const v = S.template[+el.dataset.slot].variants[+el.dataset.var], n = num(el.value); if (n > 0) { v.heavy[el.dataset.hk] = Math.round(n); save(); } return; }
  if (el.dataset.slot != null) {
    const sl = S.template[+el.dataset.slot];
    const target = el.dataset.var != null ? sl.variants[+el.dataset.var] : sl;
    const k = el.dataset.k;
    target[k] = k === 'name' ? (el.value.trim() || target[k]) : (num(el.value) ?? target[k]);
    save();
  }
});

addEventListener('resize', () => { if (ui.tab === 'trends') drawTrends(); if (ui.tab === 'lift' && !S.active) { drawProgress(); drawMax(); } });
// New day while the app sat open in the background → jump the check-in to today.
let seenDay = todayStr();
document.addEventListener('visibilitychange', () => { if (!document.hidden && seenDay !== todayStr()) { seenDay = todayStr(); ui.logDate = seenDay; render(); } });

if (S.active) ui.tab = 'lift';
const h0 = location.hash.slice(1); if (TITLES[h0]) ui.tab = h0;
render();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
