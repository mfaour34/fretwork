// Spike 3 analysis: pure functions, shared by the page (browser) and the Node tests.
// Times are seconds unless a name ends in Ms.

const BS = String.fromCharCode(92); // backslash, kept out of string literals on purpose

/** alphaTex for an empty 4/4 song: the alphaTab metronome is the only sound. */
export function texForClicks(bpm, bars) {
  return [
    BS + 'title "Clock test"',
    BS + 'tempo ' + bpm,
    '.',
    BS + 'track "Click"',
    '  ' + BS + 'tuning (E4 B3 G3 D3 A2 E2)', // without a track property line, the parser reads the first rest as a track argument
    '  ' + Array(bars).fill('r.1').join(' | '),
    ''
  ].join('\n');
}

const db = (v) => 20 * Math.log10(v + 1e-12);

/** Peak level in dB for each 1 ms hop. */
export function envelopeDb(x, sr, hopMs = 1) {
  const h = Math.max(1, Math.round((hopMs / 1000) * sr));
  const n = Math.floor(x.length / h);
  const e = new Float32Array(n);
  for (let j = 0; j < n; j++) {
    let m = 0;
    for (let i = j * h, end = i + h; i < end; i++) { const a = x[i] < 0 ? -x[i] : x[i]; if (a > m) m = a; }
    e[j] = db(m);
  }
  return { e, h };
}

/**
 * Sharp attacks (plucks, clicks). Returns [{ t, peakDb }], t in seconds from the start of x.
 * A hop counts when it is well above the noise floor and well above the quietest level in the
 * 3-25 ms before it. The time is refined to the first sample above a quarter of the attack's peak.
 */
export function detectOnsets(x, sr, { aboveFloorDb = 12, riseDb = 10, refractoryMs = 120 } = {}) {
  const { e, h } = envelopeDb(x, sr, 1);
  const sorted = Float32Array.from(e).sort();
  const floor = sorted[Math.floor(sorted.length * 0.2)] ?? -120;
  const out = [];
  let last = -1e9;
  for (let i = 25; i < e.length - 30; i++) {
    if (i - last < refractoryMs) continue;
    if (e[i] < floor + aboveFloorDb) continue;
    let mn = Infinity;
    for (let j = i - 25; j <= i - 3; j++) if (e[j] < mn) mn = e[j];
    if (e[i] - mn < riseDb) continue;
    let peak = 0;
    for (let s = (i - 2) * h, end = (i + 30) * h; s < end; s++) { const a = Math.abs(x[s]); if (a > peak) peak = a; }
    if (db(peak) < floor + aboveFloorDb + 3) continue;
    const thr = peak * 0.25;
    let s = (i - 2) * h;
    while (s < (i + 30) * h && Math.abs(x[s]) < thr) s++;
    out.push({ t: s / sr, peakDb: db(peak) });
    last = i;
  }
  return { onsets: out, floorDb: floor };
}

/** Least squares y = a + b x, then once more without points beyond 3 robust SDs. */
export function fitLine(xs, ys) {
  const fit = (idx) => {
    const n = idx.length;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const i of idx) { sx += xs[i]; sy += ys[i]; sxx += xs[i] * xs[i]; sxy += xs[i] * ys[i]; }
    const b = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    const a = (sy - b * sx) / n;
    return { a, b };
  };
  let idx = xs.map((_, i) => i);
  let { a, b } = fit(idx);
  const res = idx.map((i) => ys[i] - (a + b * xs[i]));
  const rsd = robustSd(res);
  const keep = idx.filter((i, k) => Math.abs(res[k]) <= 3 * rsd + 1e-9);
  if (keep.length >= 3 && keep.length < idx.length) ({ a, b } = fit(keep));
  const finalRes = keep.map((i) => ys[i] - (a + b * xs[i]));
  return { a, b, n: xs.length, used: keep.length, residualSd: sd(finalRes), residualMax: Math.max(...finalRes.map(Math.abs)) };
}

export const mean = (v) => v.reduce((s, x) => s + x, 0) / (v.length || 1);
export const sd = (v) => { const m = mean(v); return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, v.length - 1)); };
export const median = (v) => { const s = [...v].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN; };
export const robustSd = (v) => { const m = median(v); return 1.4826 * median(v.map((x) => Math.abs(x - m))); };
const pct = (v, p) => { const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.round((p / 100) * (s.length - 1))))]; };

export function stats(ms) {
  if (!ms.length) return { n: 0 };
  return { n: ms.length, mean: mean(ms), sd: sd(ms), robustSd: robustSd(ms), median: median(ms), p5: pct(ms, 5), p95: pct(ms, 95), min: Math.min(...ms), max: Math.max(...ms) };
}

/**
 * Match onsets (clock seconds) to expected clicks (clock seconds). Each click gets at most one onset:
 * the one closest to the typical offset, within ±0.3 beat of it. `from` skips the listen-only clicks.
 */
export function matchToClicks(onsetTimes, clicks, { beatS, from = 0 }) {
  const nearest = onsetTimes.map((t) => {
    let k = 0, best = Infinity;
    // clicks are evenly spaced in practice, but search properly in case they are not
    let lo = 0, hi = clicks.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (clicks[mid] < t) lo = mid; else hi = mid; }
    for (const c of [lo - 1, lo, hi, hi + 1]) if (c >= 0 && c < clicks.length && Math.abs(t - clicks[c]) < best) { best = Math.abs(t - clicks[c]); k = c; }
    return { t, k, off: t - clicks[k] };
  });
  const playing = nearest.filter((m) => m.k >= from);
  if (!playing.length) return { matches: [], typicalMs: NaN, extra: 0 };
  // The typical offset can be up to half a beat either way; take the densest 0.2-beat window.
  const offs = playing.map((m) => m.off).sort((a, b) => a - b);
  let bestCount = 0, typical = offs[0];
  for (let i = 0, j = 0; i < offs.length; i++) {
    while (offs[j] < offs[i] - 0.1 * beatS) j++;
    if (i - j + 1 > bestCount) { bestCount = i - j + 1; typical = median(offs.slice(j, i + 1)); }
  }
  const byK = new Map();
  for (const m of playing) {
    if (Math.abs(m.off - typical) > 0.3 * beatS) continue;
    const prev = byK.get(m.k);
    if (!prev || Math.abs(m.off - typical) < Math.abs(prev.off - typical)) byK.set(m.k, m);
  }
  const matches = [...byK.values()].sort((a, b) => a.k - b.k);
  return { matches, typicalMs: typical * 1000, extra: playing.length - matches.length };
}

/** Slope of offset against time, in ms per minute. */
export function driftMsPerMin(matches, clicks) {
  if (matches.length < 3) return NaN;
  const f = fitLine(matches.map((m) => clicks[m.k] / 60), matches.map((m) => m.off * 1000));
  return f.b;
}

/**
 * Analyse one run.
 * run = { mode: 'alphatab' | 'own', bpm, nBeats, listenBeats, ctxClicks?: number[], positions?: [{ song (ms), ctx (s) }],
 *         inputs: [{ role, samples: Float32Array, sr, firstFrame }] }
 */
export function analyseRun(run) {
  const beatS = 60 / run.bpm;
  const result = { mode: run.mode, bpm: run.bpm, nBeats: run.nBeats, listenBeats: run.listenBeats, inputs: {} };
  let clicks;
  if (run.mode === 'own') {
    clicks = run.ctxClicks;
  } else {
    // Song position (ms) reported by alphaTab, against our capture clock (s) when the report arrived.
    const pts = run.positions.filter((p) => p.song > 300);
    if (pts.length < 10) return { ...result, error: 'Too few position reports from alphaTab (' + pts.length + ').' };
    const f = fitLine(pts.map((p) => p.song / 1000), pts.map((p) => p.ctx));
    // b = capture seconds per song second. alphaTabFastPpm > 0: the song clock runs ahead of the capture clock.
    result.alphaTabFit = { reports: f.n, used: f.used, residualSdMs: f.residualSd * 1000, residualMaxMs: f.residualMax * 1000, alphaTabFastPpm: (1 / f.b - 1) * 1e6 };
    clicks = Array.from({ length: run.nBeats }, (_, k) => f.a + f.b * k * beatS);
  }
  result.clickSpanS = clicks[clicks.length - 1] - clicks[0];
  const perK = {};
  for (const inp of run.inputs) {
    const { onsets, floorDb } = detectOnsets(inp.samples, inp.sr);
    const times = onsets.map((o) => inp.firstFrame / inp.sr + o.t);
    const listenEnd = run.listenBeats > 0 ? clicks[run.listenBeats] - 0.5 * beatS : -Infinity;
    const heardDuringListen = times.filter((t) => t < listenEnd && t > clicks[0] - 0.5 * beatS).length;
    const { matches, typicalMs, extra } = matchToClicks(times, clicks, { beatS, from: run.listenBeats });
    const offMs = matches.map((m) => m.off * 1000);
    const expected = run.nBeats - run.listenBeats;
    result.inputs[inp.role] = {
      floorDb, onsets: onsets.length, expected, matched: matches.length, extra,
      heardDuringListen, typicalMs, offsets: stats(offMs), driftMsPerMin: driftMsPerMin(matches, clicks),
      firstHalfMeanMs: mean(offMs.slice(0, offMs.length >> 1)), secondHalfMeanMs: mean(offMs.slice(offMs.length >> 1)),
      perBeat: matches.map((m) => [m.k, +(m.off * 1000).toFixed(2)])
    };
    perK[inp.role] = new Map(matches.map((m) => [m.k, m.off]));
  }
  if (perK.amp && perK.mic) {
    const d = [];
    for (const [k, a] of perK.amp) if (perK.mic.has(k)) d.push((perK.mic.get(k) - a) * 1000);
    result.micMinusAmp = stats(d);
  }
  return result;
}

/** Plain-language verdicts. Loopback (no player) measures the system; play-along adds the player's own timing. */
export function verdicts(r, kind) {
  const out = [];
  if (r.error) return [['bad', r.error]];
  if (r.alphaTabFit) {
    const f = r.alphaTabFit;
    // Reports come every ~10 ms (positionUpdateIntervalInMilliseconds), so ~3 ms scatter is expected and averages out in the fit.
    out.push([f.residualSdMs < 5 ? 'ok' : f.residualSdMs < 10 ? 'warn' : 'bad',
      `alphaTab position reports scatter by ${f.residualSdMs.toFixed(1)} ms around a straight line (${f.used}/${f.reports} reports used; about 3 ms is expected from its 10 ms reporting interval). Its song clock runs ${Math.abs(f.alphaTabFastPpm).toFixed(0)} ppm ${f.alphaTabFastPpm >= 0 ? 'fast' : 'slow'} against the capture clock (${(Math.abs(f.alphaTabFastPpm) * 0.06).toFixed(1)} ms per minute).`]);
  }
  for (const [role, s] of Object.entries(r.inputs)) {
    const name = role === 'amp' ? 'Amp (USB)' : 'Microphone';
    if (!s.matched) { out.push(['bad', `${name}: no matching ${kind === 'loopback' ? 'clicks' : 'plucks'} found (${s.onsets} onsets in total).`]); continue; }
    const o = s.offsets;
    const target = kind === 'loopback' ? 3 : role === 'amp' ? 10 : 20;
    const cls = o.sd <= target ? 'ok' : o.robustSd <= target ? 'warn' : 'bad';
    out.push([cls, `${name}: ${s.matched}/${s.expected} matched. Average delay ${o.mean.toFixed(1)} ms, spread (SD) ${o.sd.toFixed(1)} ms, robust spread ${o.robustSd.toFixed(1)} ms, target ${target} ms. Drift ${s.driftMsPerMin.toFixed(1)} ms per minute.`]);
    if (kind === 'play' && s.heardDuringListen >= 3)
      out.push(['warn', `${name}: picked up ${s.heardDuringListen} sounds during the listen-only bars. If you weren't playing, it is hearing the metronome; use headphones.`]);
  }
  if (r.micMinusAmp && r.micMinusAmp.n) {
    const m = r.micMinusAmp;
    out.push([m.sd < 5 ? 'ok' : 'warn', `Same plucks on both inputs: the mic is ${m.mean.toFixed(1)} ms behind USB, spread ${m.sd.toFixed(1)} ms (your own timing cancels out here).`]);
  }
  return out;
}
