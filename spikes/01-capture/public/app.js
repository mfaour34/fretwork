// Spike 1: capture from the LT25 (USB) and a microphone with speech processing off,
// record guided takes, analyse them and save WAVs + a JSON report via the local server.

const $ = (s) => document.querySelector(s);
const CONSTRAINTS = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
  voiceIsolation: false,
  channelCount: { ideal: 2 }
};

const TAKES = [
  { id: 'amp-silence', role: 'amp', secs: 5, title: 'Amp · silence',
    instr: 'Clean preset at your normal volume. Rest your hand on the strings so nothing rings. Stay quiet.' },
  { id: 'amp-clean', role: 'amp', secs: 12, title: 'Amp · clean preset, all effects off',
    instr: 'First set the amp\'s USB GAIN (amp Settings menu) so a hard strum reads about −12 dB on the meter. Then three times: pick the open low E, that is the THICKEST string (nearest your face), let it ring for one second, then stop it dead with your palm. Leave about 2½ seconds of silence after each.' },
  { id: 'amp-reverb', role: 'amp', secs: 12, title: 'Amp · a preset with lots of reverb or delay',
    instr: 'Switch to a preset with obvious reverb or delay, then do exactly the same: thickest string, ring one second, stop it with your palm, 2½ seconds silence, three times. The palm stop matters: it shows whether the reverb tail is in the USB signal.' },
  { id: 'mic-silence', role: 'mic', secs: 5, title: 'Microphone · silence',
    instr: 'Mic about 30 cm from the guitar (or from the amp speaker). Rest your hand on the strings. Stay quiet.' },
  { id: 'mic-guitar', role: 'mic', secs: 12, title: 'Microphone · low E notes',
    instr: 'Same as the clean amp take: pick the open low E (THICKEST string), ring one second, stop it with your palm, 2½ seconds silence, three times.' },
  { id: 'mic-held', role: 'mic', secs: 8, title: 'Microphone · one held note',
    instr: 'Wait until the red "Recording" appears, then pick the open A string (the SECOND-thickest string) once, firmly, and let it ring until it fades away. Don\'t touch anything else.' },
  { id: 'both-plucks', role: 'both', secs: 8, title: 'Amp and microphone together · 4 sharp plucks',
    instr: 'Clean amp preset, mic near the amp speaker. Play 4 short, sharp plucks about one second apart.' }
];

const state = { ctx: null, devices: [], open: [], results: {}, busy: false };

// ---------------------------------------------------------------- devices
$('#btnList').onclick = async () => {
  try {
    const tmp = await navigator.mediaDevices.getUserMedia({ audio: true });
    tmp.getTracks().forEach((t) => t.stop());
  } catch (e) {
    $('#listStatus').innerHTML = `<span class="bad">Microphone access was refused (${e.name}). Allow it in Chrome's address bar and try again.</span>`;
    return;
  }
  const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
  state.devices = all.map((d) => ({ id: d.deviceId, label: d.label || '(no name)', role: guessRole(d) }));
  const tbody = $('#devTable tbody');
  tbody.innerHTML = '';
  for (const d of state.devices) {
    const tr = document.createElement('tr');
    const virtual = d.id === 'default' || d.id === 'communications';
    tr.innerHTML = `<td><input type="checkbox" ${d.role !== 'none' && !virtual ? 'checked' : ''}></td>
      <td>${esc(d.label)}${virtual ? ' <span class="warn">(Windows alias, skip)</span>' : ''}</td>
      <td><select><option value="amp">Amp (USB)</option><option value="mic">Microphone</option><option value="none">Not used</option></select></td>`;
    tr.querySelector('select').value = virtual ? 'none' : d.role;
    tr.querySelector('select').onchange = (e) => (d.role = e.target.value);
    tr.querySelector('input').onchange = (e) => (d.use = e.target.checked);
    d.use = d.role !== 'none' && !virtual;
    if (virtual) d.role = 'none';
    tbody.appendChild(tr);
  }
  $('#devTable').hidden = false;
  $('#btnOpen').disabled = false;
  $('#listStatus').textContent = `${state.devices.length} audio inputs found.`;
};

function guessRole(d) {
  const l = d.label.toLowerCase();
  // The LT25 appears in Windows as "Internal AUX Jack (Mustang LT 25)".
  if (/mustang|fender|lt ?-?25/.test(l)) return 'amp';
  if (/usb audio codec/.test(l)) return 'amp';
  if (/steam streaming|virtual|voicemeeter|cable output/.test(l)) return 'none';
  if (/microphone|\bmic\b|array|realtek|headset|speakerphone|webcam|camera|brio/.test(l)) return 'mic';
  return 'none';
}

$('#btnOpen').onclick = async () => {
  $('#btnOpen').disabled = true;
  state.ctx = state.ctx || new AudioContext({ latencyHint: 0 });
  await state.ctx.audioWorklet.addModule('./capture-worklet.js');
  const sink = state.ctx.createGain();
  sink.gain.value = 0;
  sink.connect(state.ctx.destination);
  const list = $('#openList');
  list.innerHTML = '';
  for (const d of state.devices.filter((x) => x.use && x.role !== 'none')) {
    const box = document.createElement('div');
    box.className = 'take';
    list.appendChild(box);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: d.id }, ...CONSTRAINTS } });
      const track = stream.getAudioTracks()[0];
      const settings = track.getSettings();
      const caps = track.getCapabilities ? track.getCapabilities() : {};
      const channels = settings.channelCount || 1;
      const src = state.ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(state.ctx, 'capture', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
        channelCount: channels, channelCountMode: 'explicit', channelInterpretation: 'discrete'
      });
      src.connect(node);
      node.connect(sink);
      const dev = { ...d, stream, track, settings, caps, channels, node, chunks: null, startTime: null };
      const procOff = settings.echoCancellation === false && settings.noiseSuppression === false && settings.autoGainControl === false;
      box.innerHTML = `<header><h3>${esc(d.label)} · <span class="${d.role === 'amp' ? 'ok' : 'warn'}">${d.role === 'amp' ? 'Amp' : 'Microphone'}</span></h3>
        <div class="row"><div class="meter"><span></span></div><span class="db" style="width:70px">–∞ dB</span></div></header>
        <div class="result">Sample rate <b>${settings.sampleRate ?? '?'} Hz</b> · channels <b>${channels}</b> · speech processing <b class="${procOff ? 'ok' : 'bad'}">${procOff ? 'off' : 'NOT fully off'}</b>
        (echo ${settings.echoCancellation}, noise ${settings.noiseSuppression}, gain ${settings.autoGainControl}${'voiceIsolation' in settings ? ', voice isolation ' + settings.voiceIsolation : ''})</div>
        <details><summary style="cursor:pointer;color:var(--muted);margin-top:8px">All settings and capabilities</summary><pre>${esc(JSON.stringify({ settings, capabilities: caps }, null, 2))}</pre></details>`;
      const bar = box.querySelector('.meter');
      const dbText = box.querySelector('.db');
      node.port.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'meter') {
          const db = 20 * Math.log10(m.peak + 1e-9);
          bar.firstElementChild.style.width = Math.max(0, Math.min(100, ((db + 60) / 60) * 100)) + '%';
          bar.classList.toggle('clip', m.peak >= 0.99);
          dbText.textContent = (db < -99 ? '–∞' : db.toFixed(0)) + ' dB';
        } else if (m.type === 'data' && dev.chunks) {
          if (dev.startTime === null) dev.startTime = m.time;
          dev.chunks.push(m.chans);
        }
      };
      state.open.push(dev);
    } catch (e) {
      box.innerHTML = `<span class="bad">${esc(d.label)}: could not open (${e.name}: ${esc(e.message)})</span>`;
    }
  }
  const c = state.ctx;
  $('#ctxInfo').innerHTML = `Audio engine runs at <b>${c.sampleRate} Hz</b> · base latency ${(c.baseLatency * 1000).toFixed(1)} ms · output latency ${((c.outputLatency || 0) * 1000).toFixed(1)} ms`;
  $('#openSection').hidden = false;
  renderTakes();
  $('#takesSection').hidden = false;
  $('#questionsSection').hidden = false;
};

// ---------------------------------------------------------------- takes
function renderTakes() {
  const wrap = $('#takes');
  wrap.innerHTML = '';
  for (const t of TAKES) {
    const el = document.createElement('div');
    el.className = 'take';
    el.id = 'take-' + t.id;
    el.innerHTML = `<header><h3>${t.title}</h3><button>Record ${t.secs} s</button></header><p style="margin:8px 0 0">${t.instr}</p><div class="result"></div>`;
    el.querySelector('button').onclick = () => recordTake(t, el);
    wrap.appendChild(el);
  }
}

async function recordTake(take, el) {
  if (state.busy) return;
  const devs = state.open.filter((d) => (take.role === 'both' ? d.role === 'amp' || d.role === 'mic' : d.role === take.role));
  const out = el.querySelector('.result');
  if (take.role === 'both' && (!devs.some((d) => d.role === 'amp') || !devs.some((d) => d.role === 'mic'))) {
    out.innerHTML = '<span class="bad">Needs one amp input and one microphone input open.</span>';
    return;
  }
  if (!devs.length) { out.innerHTML = `<span class="bad">No ${take.role} input is open.</span>`; return; }
  state.busy = true;
  const btn = el.querySelector('button');
  btn.disabled = true;
  for (const n of [3, 2, 1]) { out.innerHTML = `<b class="warn">Get ready… ${n}</b>`; await sleep(800); }
  for (const d of devs) { d.chunks = []; d.startTime = null; d.node.port.postMessage({ cmd: 'rec', on: true }); }
  const t0 = performance.now();
  while (performance.now() - t0 < take.secs * 1000) {
    out.innerHTML = `<b class="ok">● Recording… ${Math.ceil(take.secs - (performance.now() - t0) / 1000)} s</b>`;
    await sleep(200);
  }
  for (const d of devs) d.node.port.postMessage({ cmd: 'rec', on: false });
  await sleep(200);
  out.innerHTML = 'Analysing and saving…';

  const sr = state.ctx.sampleRate;
  const perDev = [];
  for (const d of devs) {
    const chans = joinChunks(d.chunks, d.channels);
    d.chunks = null;
    const a = analyse(chans, sr, take.id);
    a.startTime = d.startTime;
    const file = `${take.id}--${d.role}.wav`;
    await save(file, encodeWav(chans, sr));
    perDev.push({ role: d.role, label: d.label, file, analysis: a });
  }
  const entry = { take: take.id, recordedAt: new Date().toISOString(), devices: perDev };
  if (take.id === 'both-plucks') entry.offset = pluckOffset(perDev, sr);
  state.results[take.id] = entry;
  out.innerHTML = describe(take, entry);
  for (const p of perDev) {
    const cv = document.createElement('canvas');
    out.appendChild(cv);
    drawEnvelope(cv, p.analysis, p.role);
  }
  btn.disabled = false;
  btn.textContent = 'Record again';
  state.busy = false;
}

// ---------------------------------------------------------------- analysis
function joinChunks(chunks, channels) {
  const len = chunks.reduce((s, c) => s + c[0].length, 0);
  const out = Array.from({ length: Math.max(1, channels) }, () => new Float32Array(len));
  let off = 0;
  for (const c of chunks) {
    for (let ch = 0; ch < out.length; ch++) out[ch].set(c[Math.min(ch, c.length - 1)], off);
    off += c[0].length;
  }
  return out;
}

function analyse(chans, sr, takeId) {
  const n = chans[0].length;
  const mono = new Float32Array(n);
  for (const c of chans) for (let i = 0; i < n; i++) mono[i] += c[i] / chans.length;
  let peak = 0, sum = 0, clips = 0;
  for (const c of chans) for (let i = 0; i < n; i++) { const v = Math.abs(c[i]); if (v > peak) peak = v; if (v >= 0.999) clips++; sum += c[i] * c[i]; }
  const res = {
    seconds: +(n / sr).toFixed(2), channels: chans.length,
    peakDb: db(peak), rmsDb: db(Math.sqrt(sum / (n * chans.length))), clippedSamples: clips
  };
  if (chans.length === 2) {
    let dot = 0, a2 = 0, b2 = 0, maxDiff = 0;
    for (let i = 0; i < n; i++) { const a = chans[0][i], b = chans[1][i]; dot += a * b; a2 += a * a; b2 += b * b; maxDiff = Math.max(maxDiff, Math.abs(a - b)); }
    res.stereo = { correlation: +(dot / Math.sqrt(a2 * b2 + 1e-20)).toFixed(3), leftMinusRightDb: +(10 * Math.log10((a2 + 1e-20) / (b2 + 1e-20))).toFixed(1), identical: maxDiff < 1e-6 };
  }
  const hop = 0.005, win = 0.02;
  const env = envelope(mono, sr, win, hop);
  res.env = env.map((v) => +v.toFixed(1));
  res.envHopMs = hop * 1000;
  const sorted = [...env].sort((a, b) => a - b);
  res.noiseFloorDb = +sorted[Math.floor(sorted.length * 0.1)].toFixed(1);
  const onsets = findOnsets(env, res.noiseFloorDb, hop);
  res.onsetsMs = onsets.map((i) => Math.round(i * hop * 1000));

  // Notes: pitch, low-E fundamental strength and how long each note takes to fall to the noise floor.
  res.notes = onsets.slice(0, 6).map((i, k) => {
    const start = Math.floor((i * hop + 0.15) * sr);
    const seg = mono.subarray(start, start + 4096);
    const hz = seg.length === 4096 ? pitchNsdf(seg, sr) : null;
    const note = { atMs: Math.round(i * hop * 1000), pitchHz: hz ? +hz.toFixed(1) : null, noteName: hz ? noteName(hz) : null };
    if (hz && seg.length === 4096) note.fundamentalVs2ndDb = +(goertzelDb(seg, sr, hz) - goertzelDb(seg, sr, 2 * hz)).toFixed(1);
    const end = k + 1 < onsets.length ? onsets[k + 1] : env.length;
    let pk = i; for (let j = i; j < Math.min(end, i + 60); j++) if (env[j] > env[pk]) pk = j;
    let j = pk; while (j < end && env[j] > res.noiseFloorDb + 6) j++;
    note.ringToNoiseMs = Math.round((j - pk) * hop * 1000);
    note.reachedNoise = j < end;
    return note;
  });

  if (takeId === 'mic-held' && onsets.length) res.decay = decayTest(env, onsets[0], res.noiseFloorDb, hop);
  return res;
}

function envelope(x, sr, winS, hopS) {
  const w = Math.floor(winS * sr), h = Math.floor(hopS * sr);
  const out = [];
  for (let s = 0; s + w <= x.length; s += h) {
    let sum = 0;
    for (let i = s; i < s + w; i++) sum += x[i] * x[i];
    out.push(db(Math.sqrt(sum / w)));
  }
  return out;
}

function findOnsets(env, floor, hop) {
  const lookback = Math.round(0.05 / hop), gap = Math.round(0.25 / hop);
  const res = [];
  let last = -gap;
  for (let i = lookback; i < env.length; i++) {
    let mn = Infinity;
    for (let j = i - lookback; j < i; j++) mn = Math.min(mn, env[j]);
    if (env[i] - mn > 10 && env[i] > floor + 12 && i - last >= gap) {
      let k = i; while (k > 0 && env[k - 1] < env[k] - 1 && env[k - 1] > mn + 3) k--;
      res.push(k); last = i;
    }
  }
  return res;
}

// Natural guitar decay falls smoothly. A gate shows as a sudden drop; auto gain as a flat start.
function decayTest(env, onset, floor, hop) {
  let pk = onset;
  for (let j = onset; j < Math.min(env.length, onset + 40); j++) if (env[j] > env[pk]) pk = j;
  const at = (s) => env[Math.min(env.length - 1, pk + Math.round(s / hop))];
  const slope1 = (at(1) - at(0.1)) / 0.9;
  const slope2 = (at(3) - at(1)) / 2;
  const w = Math.round(0.1 / hop);
  let maxDrop = 0, dropAtMs = null;
  for (let j = pk; j + w < env.length; j++) {
    if (env[j] < floor + 15) break;
    const d = env[j] - env[j + w];
    if (d > maxDrop) { maxDrop = d; dropAtMs = Math.round((j - pk) * hop * 1000); }
  }
  const t = (target) => { for (let j = pk; j < env.length; j++) if (env[j] <= env[pk] - target) return Math.round((j - pk) * hop * 1000); return null; };
  const gate = maxDrop > 20;
  const agc = slope1 > -1;
  return {
    peakDb: +env[pk].toFixed(1), slope0to1sDbPerS: +slope1.toFixed(1), slope1to3sDbPerS: +slope2.toFixed(1),
    msTo20dBDown: t(20), msTo40dBDown: t(40), biggestDropIn100msDb: +maxDrop.toFixed(1), biggestDropAtMs: dropAtMs,
    verdict: gate ? 'Sudden drop: something like a noise gate or noise suppression is active' : agc ? 'Level stays flat after the pluck: automatic gain may be active' : 'Smooth natural decay: no hidden processing seen'
  };
}

function pluckOffset(perDev, sr) {
  const amp = perDev.find((p) => p.role === 'amp'), mic = perDev.find((p) => p.role === 'mic');
  if (!amp || !mic) return null;
  const toAbs = (p) => p.analysis.onsetsMs.map((ms) => p.analysis.startTime * 1000 + ms);
  const a = toAbs(amp), m = toAbs(mic);
  const diffs = [];
  for (const t of a) {
    const near = m.reduce((best, x) => (Math.abs(x - t) < Math.abs(best - t) ? x : best), Infinity);
    if (Math.abs(near - t) < 200) diffs.push(near - t);
  }
  diffs.sort((x, y) => x - y);
  return { pairs: diffs.length, micMinusAmpMs: diffs.map((d) => +d.toFixed(1)), medianMs: diffs.length ? +diffs[Math.floor(diffs.length / 2)].toFixed(1) : null };
}

function pitchNsdf(x, sr) {
  const minLag = Math.floor(sr / 1200), maxLag = Math.floor(sr / 60);
  const nsdf = new Float32Array(maxLag + 2);
  for (let tau = minLag; tau <= maxLag + 1; tau++) {
    let acf = 0, m = 0;
    for (let i = 0; i + tau < x.length; i++) { acf += x[i] * x[i + tau]; m += x[i] * x[i] + x[i + tau] * x[i + tau]; }
    nsdf[tau] = m > 0 ? (2 * acf) / m : 0;
  }
  let gmax = 0;
  for (let t = minLag; t <= maxLag; t++) gmax = Math.max(gmax, nsdf[t]);
  if (gmax < 0.6) return null;
  let t = minLag;
  while (t <= maxLag && nsdf[t] > 0) t++; // skip the zero-lag lobe
  for (; t <= maxLag; t++) {
    if (nsdf[t] > nsdf[t - 1] && nsdf[t] >= nsdf[t + 1] && nsdf[t] >= 0.8 * gmax) {
      const a = nsdf[t - 1], b = nsdf[t], c = nsdf[t + 1];
      const shift = (a - c) / (2 * (a - 2 * b + c) || 1);
      return sr / (t + shift);
    }
  }
  return null;
}

function goertzelDb(x, sr, f) {
  const k = 2 * Math.cos((2 * Math.PI * f) / sr);
  let s1 = 0, s2 = 0;
  for (let i = 0; i < x.length; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (x.length - 1));
    const s = x[i] * w + k * s1 - s2; s2 = s1; s1 = s;
  }
  return 10 * Math.log10((s1 * s1 + s2 * s2 - k * s1 * s2) / (x.length * x.length) + 1e-20);
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function noteName(hz) {
  const m = 69 + 12 * Math.log2(hz / 440);
  const r = Math.round(m);
  const cents = Math.round((m - r) * 100);
  return `${NAMES[r % 12]}${Math.floor(r / 12) - 1} ${cents >= 0 ? '+' : ''}${cents}c`;
}
const db = (v) => +(20 * Math.log10(v + 1e-9)).toFixed(1);

// ---------------------------------------------------------------- output
function describe(take, entry) {
  const lines = [];
  for (const p of entry.devices) {
    const a = p.analysis;
    lines.push(`<b>${p.role === 'amp' ? 'Amp' : 'Mic'}</b> · saved <code>${p.file}</code> · ${a.seconds} s, ${a.channels} ch · peak ${a.peakDb} dB · noise floor ${a.noiseFloorDb} dB${a.clippedSamples ? ` · <span class="bad">${a.clippedSamples} clipped samples, turn USB gain down</span>` : ''}`);
    if (!take.id.endsWith('silence') && a.peakDb < -40) lines.push(`   <span class="bad">Very quiet (peak ${a.peakDb} dB). ${p.role === 'amp' ? 'Raise USB GAIN in the amp Settings menu' : 'Move the mic closer'} and record again.</span>`);
    if (a.stereo) lines.push(`   stereo: ${a.stereo.identical ? 'both channels identical (mono sent twice)' : `correlation ${a.stereo.correlation}, left vs right ${a.stereo.leftMinusRightDb} dB`}`);
    if (a.notes.length) lines.push('   notes: ' + a.notes.map((n) => `${n.noteName ?? 'no pitch'}${n.fundamentalVs2ndDb != null ? ` (fundamental ${n.fundamentalVs2ndDb > 0 ? '+' : ''}${n.fundamentalVs2ndDb} dB vs 2nd harmonic)` : ''}, rings ${n.ringToNoiseMs} ms`).join(' · '));
    if (a.decay) lines.push(`   decay: ${a.decay.slope0to1sDbPerS} dB/s then ${a.decay.slope1to3sDbPerS} dB/s, biggest 100 ms drop ${a.decay.biggestDropIn100msDb} dB → <b>${a.decay.verdict}</b>`);
  }
  if (take.id === 'amp-reverb' && state.results['amp-clean']) {
    const ring = (id) => median(state.results[id].devices[0].analysis.notes.map((n) => n.ringToNoiseMs));
    const c = ring('amp-clean'), r = ring('amp-reverb');
    const processed = r - c > 250;
    lines.push(`   <b>USB signal: ${processed ? '<span class="warn">PROCESSED</span> (the reverb is in the USB signal)' : '<span class="ok">looks DRY</span> (no reverb tail in the USB signal)'}</b>, clean notes ring ${c} ms, reverb notes ${r} ms after the peak.`);
  }
  if (entry.offset) lines.push(`   <b>Mic arrives ${entry.offset.medianMs} ms after the amp</b> (median of ${entry.offset.pairs} plucks: ${entry.offset.micMinusAmpMs.join(', ')} ms)`);
  return lines.join('\n');
}

function drawEnvelope(cv, a, role) {
  const w = (cv.width = cv.clientWidth * devicePixelRatio), h = (cv.height = 120 * devicePixelRatio);
  const g = cv.getContext('2d');
  const y = (v) => h - ((Math.max(-90, v) + 90) / 90) * h;
  g.strokeStyle = '#2A2F3B';
  for (const lvl of [-60, -30]) { g.beginPath(); g.moveTo(0, y(lvl)); g.lineTo(w, y(lvl)); g.stroke(); }
  g.strokeStyle = '#8A92A3'; g.setLineDash([4, 4]);
  g.beginPath(); g.moveTo(0, y(a.noiseFloorDb)); g.lineTo(w, y(a.noiseFloorDb)); g.stroke(); g.setLineDash([]);
  g.strokeStyle = role === 'amp' ? '#56D4E8' : '#F5B544'; g.lineWidth = 1.5 * devicePixelRatio;
  g.beginPath();
  a.env.forEach((v, i) => { const x = (i / a.env.length) * w; i ? g.lineTo(x, y(v)) : g.moveTo(x, y(v)); });
  g.stroke();
  g.fillStyle = '#FF7A90';
  for (const ms of a.onsetsMs) g.fillRect(((ms / a.envHopMs) / a.env.length) * w, 0, 2 * devicePixelRatio, h);
}

$('#btnReport').onclick = async () => {
  const report = {
    savedAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    audioContext: state.ctx ? { sampleRate: state.ctx.sampleRate, baseLatencyMs: state.ctx.baseLatency * 1000, outputLatencyMs: (state.ctx.outputLatency || 0) * 1000 } : null,
    requestedConstraints: CONSTRAINTS,
    inputs: state.open.map((d) => ({ label: d.label, role: d.role, settings: d.settings, capabilities: d.caps, constraintsApplied: d.track.getConstraints() })),
    answers: {
      ampSpeakerStaysOn: document.querySelector('input[name=speaker]:checked')?.value ?? null,
      ampIsPlaybackDevice: $('#qPlayback').value || null,
      notes: $('#qNotes').value
    },
    takes: Object.fromEntries(Object.entries(state.results).map(([k, v]) => [k, { ...v, devices: v.devices.map((d) => ({ ...d, analysis: { ...d.analysis, env: undefined } })) }]))
  };
  const json = new TextEncoder().encode(JSON.stringify(report, null, 2));
  await save('report.json', json);
  $('#reportStatus').innerHTML = `<span class="ok">Saved recordings/report.json (${Object.keys(state.results).length} of ${TAKES.length} takes).</span>`;
};

// ---------------------------------------------------------------- helpers
function encodeWav(chans, sr) {
  const n = chans[0].length, c = chans.length, bytes = n * c * 4;
  const buf = new ArrayBuffer(44 + bytes), v = new DataView(buf);
  const str = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + bytes, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 3, true); v.setUint16(22, c, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * c * 4, true); v.setUint16(32, c * 4, true); v.setUint16(34, 32, true);
  str(36, 'data'); v.setUint32(40, bytes, true);
  let o = 44;
  for (let i = 0; i < n; i++) for (let ch = 0; ch < c; ch++, o += 4) v.setFloat32(o, chans[ch][i], true);
  return new Uint8Array(buf);
}

async function save(name, bytes) {
  const r = await fetch('/save?name=' + encodeURIComponent(name), { method: 'POST', body: bytes });
  if (!r.ok) throw new Error('save failed: ' + r.status);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]); }
