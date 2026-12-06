// Spike 3: does alphaTab's playback clock line up with our capture clock, steadily enough to score timing?
// 1. Speaker test: the mic hears the metronome from the speakers (system only, no player).
// 2. Play along: amp + mic record the player's strums against the metronome.
// Every run is analysed in the page (analysis.js) and saved as WAVs + JSON through the local server.
import * as alphaTab from '/alphatab/alphaTab.mjs';
import { texForClicks, analyseRun, verdicts } from './analysis.js';

const $ = (s) => document.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const CONSTRAINTS = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, voiceIsolation: false, channelCount: { ideal: 1 } };

const state = { ctx: null, devices: [], open: [], busy: false, stop: null, beatNow: null, listenBeats: 0, endBeat: 0 };

// ------------------------------------------------------------------ alphaTab
const api = new alphaTab.AlphaTabApi($('#score'), {
  core: { fontDirectory: '/alphatab/font/', logLevel: alphaTab.LogLevel.Warning },
  display: { scale: 0.6, layoutMode: alphaTab.LayoutMode.Horizontal },
  player: {
    playerMode: alphaTab.PlayerMode.EnabledSynthesizer,
    soundFont: '/alphatab/soundfont/sonivox.sf2',
    enableCursor: false,
    scrollMode: alphaTab.ScrollMode.Off
  }
});
let soundFontReady = false;
api.soundFontLoaded.on(() => { soundFontReady = true; updateButtons(); });
api.error.on((e) => { console.error(e); $('#playStatus').innerHTML = `<span class="bad">alphaTab error: ${esc(e.message || e)}</span>`; });
api.tex(texForClicks(80, 2));

// Note: alphaTab replays the last value of an event to a new listener straight away (inside .on()),
// so every listener here ignores calls that arrive before it is "armed".
function loadClickSong(bpm, bars) {
  return new Promise((resolve, reject) => {
    let armed = false, settled = false, off = null;
    const timer = setTimeout(() => { settled = true; off?.(); reject(new Error('alphaTab did not load the click song in 15 s')); }, 15000);
    off = api.midiLoaded.on(() => {
      if (!armed || settled) return;
      settled = true; clearTimeout(timer); setTimeout(() => off?.()); resolve();
    });
    armed = true;
    api.tex(texForClicks(bpm, bars));
  });
}
async function waitReadyForPlayback() {
  for (let i = 0; i < 200 && !api.isReadyForPlayback; i++) await sleep(100);
  if (!api.isReadyForPlayback) throw new Error('alphaTab player not ready after 20 s');
}

// ------------------------------------------------------------------ inputs
function guessRole(d) {
  const l = d.label.toLowerCase();
  if (/mustang|fender|lt ?-?25/.test(l)) return 'amp';
  if (/steam streaming|virtual|voicemeeter|cable output/.test(l)) return 'none';
  if (/microphone|\bmic\b|array|realtek|headset|speakerphone|webcam|camera|brio/.test(l)) return 'mic';
  return 'none';
}

$('#btnList').onclick = async () => {
  try {
    const tmp = await navigator.mediaDevices.getUserMedia({ audio: true });
    tmp.getTracks().forEach((t) => t.stop());
  } catch (e) {
    $('#listStatus').innerHTML = `<span class="bad">Microphone access was refused (${e.name}). Allow it in Chrome's address bar and try again.</span>`;
    return;
  }
  const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications');
  state.devices = all.map((d) => ({ id: d.deviceId, label: d.label || '(no name)', role: guessRole(d) }));
  // At most one amp and one mic.
  for (const role of ['amp', 'mic']) state.devices.filter((d) => d.role === role).slice(1).forEach((d) => (d.role = 'none'));
  const tbody = $('#devTable tbody');
  tbody.innerHTML = '';
  for (const d of state.devices) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td><input type="checkbox" ${d.role !== 'none' ? 'checked' : ''}></td><td>${esc(d.label)}</td>
      <td><select><option value="amp">Amp (USB)</option><option value="mic">Microphone</option><option value="none">Not used</option></select></td>`;
    tr.querySelector('select').value = d.role;
    tr.querySelector('select').onchange = (e) => (d.role = e.target.value);
    d.use = d.role !== 'none';
    tr.querySelector('input').onchange = (e) => (d.use = e.target.checked);
    tbody.appendChild(tr);
  }
  $('#devTable').hidden = false;
  $('#btnOpen').disabled = false;
  const amp = state.devices.some((d) => d.role === 'amp');
  $('#listStatus').innerHTML = `${state.devices.length} inputs found.` + (amp ? '' : ' <span class="warn">No amp found: is "Internal AUX Jack (Mustang LT 25)" enabled in Windows sound settings?</span>');
};

$('#btnOpen').onclick = async () => {
  const chosen = state.devices.filter((d) => d.use && d.role !== 'none');
  for (const role of ['amp', 'mic']) if (chosen.filter((d) => d.role === role).length > 1) {
    $('#listStatus').innerHTML = `<span class="bad">Choose only one ${role === 'amp' ? 'amp' : 'microphone'}.</span>`;
    return;
  }
  $('#btnOpen').disabled = true;
  state.ctx = state.ctx || new AudioContext({ latencyHint: 0 });
  await state.ctx.audioWorklet.addModule('./capture-worklet.js');
  const sink = state.ctx.createGain();
  sink.gain.value = 0;
  sink.connect(state.ctx.destination);
  const list = $('#openList');
  list.innerHTML = '';
  for (const d of chosen) {
    const box = document.createElement('div');
    box.className = 'card';
    list.appendChild(box);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: d.id }, ...CONSTRAINTS } });
      const track = stream.getAudioTracks()[0];
      const settings = track.getSettings();
      const src = state.ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(state.ctx, 'capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      src.connect(node);
      node.connect(sink);
      const dev = { role: d.role, label: d.label, settings, node, chunks: null, firstFrame: null, nextFrame: null, gaps: 0 };
      const procOff = settings.echoCancellation === false && settings.noiseSuppression === false && settings.autoGainControl === false;
      box.innerHTML = `<header><h3>${esc(d.label)} · <span class="${d.role === 'amp' ? 'ok' : 'warn'}">${d.role === 'amp' ? 'Amp' : 'Microphone'}</span></h3>
        <div class="row"><div class="meter"><span></span></div><span class="db" style="width:70px">–∞ dB</span></div></header>
        <p style="margin:8px 0 0">${settings.sampleRate ?? '?'} Hz · speech processing <b class="${procOff ? 'ok' : 'bad'}">${procOff ? 'off' : 'NOT fully off'}</b></p>`;
      const bar = box.querySelector('.meter'), dbText = box.querySelector('.db');
      node.port.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'meter') {
          const v = 20 * Math.log10(m.peak + 1e-9);
          bar.firstElementChild.style.width = Math.max(0, Math.min(100, ((v + 60) / 60) * 100)) + '%';
          bar.classList.toggle('clip', m.peak >= 0.99);
          dbText.textContent = (v < -99 ? '–∞' : v.toFixed(0)) + ' dB';
        } else if (m.type === 'data' && dev.chunks) {
          if (dev.firstFrame === null) { dev.firstFrame = m.frame; dev.nextFrame = m.frame; }
          if (m.frame !== dev.nextFrame) {
            dev.gaps++;
            if (m.frame > dev.nextFrame) dev.chunks.push(new Float32Array(m.frame - dev.nextFrame)); // keep the timeline
          }
          dev.chunks.push(m.samples);
          dev.nextFrame = m.frame + m.samples.length;
        }
      };
      state.open.push(dev);
    } catch (err) {
      box.innerHTML = `<h3>${esc(d.label)}</h3><p class="bad">Could not open: ${esc(err.name)} ${esc(err.message)}</p>`;
    }
  }
  const c = state.ctx;
  $('#ctxInfo').innerHTML = `Capture clock: AudioContext at <b>${c.sampleRate} Hz</b>, base latency ${(c.baseLatency * 1000).toFixed(1)} ms, output latency ${((c.outputLatency || 0) * 1000).toFixed(1)} ms.
    alphaTab ${esc(alphaTab.meta?.version ?? '1.9.0')} plays through Windows' default output device.`;
  updateButtons();
};

function updateButtons() {
  const hasMic = state.open.some((d) => d.role === 'mic');
  const ready = state.open.length > 0 && soundFontReady && !state.busy;
  $('#btnLoop').disabled = !(ready && hasMic);
  $('#btnPlay').disabled = !ready;
  $('#btnStop').disabled = !state.busy;
  if (state.open.length && !hasMic) $('#loopStatus').innerHTML = '<span class="warn">Needs a microphone.</span>';
  if (state.open.length && !soundFontReady) $('#playStatus').textContent = 'Loading the metronome sounds…';
  else if (!state.busy && $('#playStatus').textContent.startsWith('Loading')) $('#playStatus').textContent = '';
}

// ------------------------------------------------------------------ recording
function startRec(devs) {
  for (const d of devs) {
    d.chunks = []; d.firstFrame = null; d.nextFrame = null; d.gaps = 0;
    d.node.port.postMessage({ cmd: 'rec', on: true });
  }
}
async function stopRec(devs) {
  for (const d of devs) d.node.port.postMessage({ cmd: 'rec', on: false });
  await sleep(150);
  return devs.map((d) => {
    const n = d.chunks.reduce((s, c) => s + c.length, 0);
    const samples = new Float32Array(n);
    let o = 0;
    for (const c of d.chunks) { samples.set(c, o); o += c.length; }
    d.chunks = null;
    return { role: d.role, label: d.label, settings: d.settings, samples, sr: state.ctx.sampleRate, firstFrame: d.firstFrame ?? 0, gaps: d.gaps };
  });
}

// ------------------------------------------------------------------ runs
async function runAlphaTab({ bpm, beats, listenBeats, devs }) {
  const bars = Math.ceil(beats / 4);
  const beatMs = 60000 / bpm;
  await loadClickSong(bpm, bars);
  await waitReadyForPlayback();
  api.countInVolume = 0;
  api.metronomeVolume = 1;
  api.masterVolume = 1;
  const positions = [];
  let playing = false, lastSong = 0, lastPerf = 0;
  let finish;
  const done = new Promise((r) => (finish = r));
  const offPos = api.playerPositionChanged.on((e) => {
    if (!playing || e.isSeek) return;
    positions.push({ song: e.currentTime, ctx: state.ctx.currentTime, perf: performance.now() });
    lastSong = e.currentTime; lastPerf = performance.now();
    if (e.currentTime >= e.endTime - 5) finish('end');
  });
  const offFin = api.playerFinished.on(() => { if (playing && positions.length > 5) finish('end'); });
  state.stop = () => finish('stopped');
  state.listenBeats = listenBeats;
  state.endBeat = bars * 4;
  state.beatNow = () => (playing && lastPerf ? (lastSong + performance.now() - lastPerf) / beatMs : null);
  startRec(devs);
  await sleep(200);
  playing = true;
  api.play();
  const how = await done;
  playing = false;
  api.stop();
  offPos(); offFin();
  await sleep(900); // let the last click and its echo arrive
  const inputs = await stopRec(devs);
  const nBeats = how === 'end' ? bars * 4 : Math.min(bars * 4, Math.floor(lastSong / beatMs) + 1);
  return { mode: 'alphatab', bpm, nBeats, listenBeats, positions, inputs, stoppedEarly: how !== 'end' };
}

async function runOwn({ bpm, beats, listenBeats, devs }) {
  const ctx = state.ctx, beat = 60 / bpm;
  const nAll = Math.ceil(beats / 4) * 4;
  startRec(devs);
  await sleep(200);
  const out = ctx.createGain();
  out.gain.value = 0.7;
  out.connect(ctx.destination);
  const t0 = ctx.currentTime + 0.5;
  const clicks = [];
  for (let k = 0; k < nAll; k++) {
    const t = t0 + k * beat;
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.frequency.value = k % 4 === 0 ? 2000 : 1500;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1, t + 0.0005);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
    osc.connect(g).connect(out);
    osc.start(t);
    osc.stop(t + 0.04);
    clicks.push(t);
  }
  let finish;
  const done = new Promise((r) => (finish = r));
  state.stop = () => finish('stopped');
  state.listenBeats = listenBeats;
  state.endBeat = nAll;
  state.beatNow = () => (ctx.currentTime - t0) / beat;
  const end = clicks[nAll - 1] + 0.9;
  const poll = setInterval(() => { if (ctx.currentTime >= end) finish('end'); }, 50);
  const how = await done;
  clearInterval(poll);
  const stopAt = ctx.currentTime;
  out.disconnect();
  if (how !== 'end') await sleep(900);
  const inputs = await stopRec(devs);
  const nBeats = how === 'end' ? nAll : clicks.filter((t) => t < stopAt).length;
  return { mode: 'own', bpm, nBeats, listenBeats, ctxClicks: clicks.slice(0, nBeats), inputs, stoppedEarly: how !== 'end' };
}

// Beat display while a run is going.
function tick() {
  const stage = $('#stage');
  const b = state.busy && state.beatNow ? state.beatNow() : null;
  if (b !== null && b > -1) {
    stage.classList.add('on');
    const k = Math.floor(b), frac = b - k;
    document.querySelectorAll('.dots span').forEach((s, i) => s.classList.toggle('on', k >= 0 && i === ((k % 4) + 4) % 4 && frac < 0.18));
    if (state.kind === 'loop') { $('#stageBig').textContent = 'Stay quiet'; $('#stageSub').textContent = 'The microphone is listening to the speakers.'; }
    else if (k < state.listenBeats) { $('#stageBig').textContent = 'Listen'; $('#stageSub').textContent = `Start strumming on the next bar (${state.listenBeats - k} clicks).`; }
    else { $('#stageBig').textContent = 'Play'; $('#stageSub').textContent = `One short muted strum on every click · ${Math.max(0, Math.ceil(((state.endBeat - b) * 60) / Number($('#selBpm').value)))} s left`; }
  } else if (!state.busy) stage.classList.remove('on');
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

// ------------------------------------------------------------------ buttons
$('#btnStop').onclick = () => state.stop && state.stop();

$('#btnLoop').onclick = async () => {
  const devs = state.open.filter((d) => d.role === 'mic');
  await guarded('#loopStatus', 'loop', async (status) => {
    const bpm = 80, beats = 40;
    status('alphaTab metronome, 30 seconds…');
    const a = await runAlphaTab({ bpm, beats, listenBeats: 0, devs });
    await finishRun('loop-alphatab', 'Speaker test · alphaTab metronome', a, 'loopback');
    if (a.stoppedEarly) return;
    status('Our own metronome, 30 seconds…');
    await sleep(800);
    const o = await runOwn({ bpm, beats, listenBeats: 0, devs });
    await finishRun('loop-own', 'Speaker test · our own metronome', o, 'loopback');
  });
};

$('#btnPlay').onclick = async () => {
  const bpm = Number($('#selBpm').value), secs = Number($('#selLen').value), mode = $('#selMet').value;
  const listenBeats = 8, beats = listenBeats + Math.round((secs * bpm) / 60);
  await guarded('#playStatus', 'play', async (status) => {
    status('Starting…');
    const run = mode === 'own' ? await runOwn({ bpm, beats, listenBeats, devs: state.open }) : await runAlphaTab({ bpm, beats, listenBeats, devs: state.open });
    await finishRun(`play-${mode}-${bpm}`, `Play along · ${mode === 'own' ? 'our own' : 'alphaTab'} metronome · ${bpm} bpm`, run, 'play');
  });
};

// Handle for debugging from the console.
window.spike = { api, state, runAlphaTab, runOwn, analyseRun, finishRun };

async function guarded(statusSel, kind, fn) {
  if (state.busy) return;
  state.busy = true; state.kind = kind; updateButtons();
  const status = (t) => ($(statusSel).textContent = t);
  try { await fn(status); status('Done. Results below.'); }
  catch (e) { console.error(e); $(statusSel).innerHTML = `<span class="bad">${esc(e.message)}</span>`; }
  finally { state.busy = false; state.beatNow = null; state.stop = null; updateButtons(); }
}

// ------------------------------------------------------------------ results and saving
async function finishRun(id, title, run, kind) {
  // Save first, so a take is never lost to an analysis or drawing error.
  let r = null, analysisError = null;
  try { r = analyseRun(run); } catch (e) { console.error(e); analysisError = String(e.stack || e); }
  const card = document.createElement('div');
  card.className = 'card';
  $('#noResults').hidden = true;
  $('#results').prepend(card);
  card.innerHTML = `<header><h3>${esc(title)}${run.stoppedEarly ? ' <span class="warn">(stopped early)</span>' : ''}</h3><span class="save" style="color:var(--muted);font-size:13px">Saving…</span></header><div class="body"></div>`;
  const files = [];
  try {
    for (const inp of run.inputs) {
      const file = `${id}--${inp.role}.wav`;
      await save(file, encodeWav(inp.samples, inp.sr));
      files.push(file);
    }
    const c = state.ctx;
    const report = {
      id, title, kind, savedAt: new Date().toISOString(), userAgent: navigator.userAgent,
      capture: { sampleRate: c.sampleRate, baseLatency: c.baseLatency, outputLatency: c.outputLatency },
      run: { ...run, inputs: run.inputs.map(({ samples, ...rest }) => ({ ...rest, file: `${id}--${rest.role}.wav`, seconds: samples.length / rest.sr })) },
      analysis: r, analysisError
    };
    await save(`${id}.json`, new TextEncoder().encode(JSON.stringify(report, null, 1)));
    files.push(`${id}.json`);
    card.querySelector('.save').textContent = 'Saved: ' + files.join(', ');
  } catch (e) {
    card.querySelector('.save').innerHTML = `<span class="bad">Saving failed: ${esc(e.message)}. Is the server still running?</span>`;
  }
  const body = card.querySelector('.body');
  if (!r) { body.innerHTML = `<p class="bad">The analysis failed: ${esc(analysisError)}</p>`; return; }
  try {
    const f = (v) => (Number.isFinite(v) ? v.toFixed(1) : '–');
    const rows = Object.entries(r.inputs).map(([role, s]) => {
      const o = s.offsets;
      return `<tr><td>${role === 'amp' ? 'Amp (USB)' : 'Microphone'}</td><td>${s.matched}/${s.expected}</td><td>${f(o.mean)}</td><td><b>${f(o.sd)}</b></td><td>${f(o.robustSd)}</td><td>${f(o.p5)} to ${f(o.p95)}</td><td>${f(s.driftMsPerMin)}</td></tr>`;
    }).join('');
    const gaps = run.inputs.filter((i) => i.gaps).map((i) => `${i.role}: ${i.gaps}`).join(', ');
    body.innerHTML = `<ul class="verdicts">${verdicts(r, kind).map(([c, t]) => `<li class="${c}">${esc(t)}</li>`).join('')}</ul>
    ${gaps ? `<p class="bad">Audio blocks went missing during recording (${esc(gaps)}). Close other programs and run it again.</p>` : ''}
    <table style="margin-top:10px"><thead><tr><th>Input</th><th>Matched</th><th>Average delay ms</th><th>Spread (SD) ms</th><th>Robust spread ms</th><th>5th to 95th %ile ms</th><th>Drift ms/min</th></tr></thead><tbody>${rows}</tbody></table>
    <canvas></canvas>
    <p style="font-size:13px;margin-top:6px">Each dot is one click or strum: how late it arrived (up is later), across the run. Cyan is the amp, amber the microphone.</p>`;
    plot(body.querySelector('canvas'), r);
  } catch (e) {
    console.error(e);
    body.insertAdjacentHTML('beforeend', `<p class="bad">Showing the result failed: ${esc(e.message)}. The recordings are saved.</p>`);
  }
}

function plot(canvas, r) {
  const W = (canvas.width = canvas.clientWidth * devicePixelRatio), H = (canvas.height = canvas.clientHeight * devicePixelRatio);
  const g = canvas.getContext('2d');
  const all = Object.values(r.inputs).flatMap((s) => s.perBeat.map((p) => p[1]));
  if (!all.length) return;
  const mid = all.sort((a, b) => a - b)[all.length >> 1];
  const lo = Math.min(...all, mid - 30), hi = Math.max(...all, mid + 30);
  const y = (v) => H - 14 * devicePixelRatio - ((v - lo) / (hi - lo || 1)) * (H - 28 * devicePixelRatio);
  const x = (k) => 10 + (k / Math.max(1, r.nBeats - 1)) * (W - 20);
  g.fillStyle = '#A6ADBB';
  g.font = `${11 * devicePixelRatio}px system-ui`;
  g.fillText(`${hi.toFixed(0)} ms`, 6, 14 * devicePixelRatio);
  g.fillText(`${lo.toFixed(0)} ms`, 6, H - 4);
  for (const [role, s] of Object.entries(r.inputs)) {
    g.fillStyle = role === 'amp' ? '#56D4E8' : '#F5B544';
    for (const [k, v] of s.perBeat) { g.beginPath(); g.arc(x(k), y(v), 2.5 * devicePixelRatio, 0, 7); g.fill(); }
  }
}

function encodeWav(x, sr) {
  const bytes = x.length * 4, buf = new ArrayBuffer(44 + bytes), v = new DataView(buf);
  const str = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + bytes, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 3, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 32, true);
  str(36, 'data'); v.setUint32(40, bytes, true);
  new Float32Array(buf, 44).set(x);
  return new Uint8Array(buf);
}

async function save(name, bytes) {
  const r = await fetch('/save?name=' + encodeURIComponent(name), { method: 'POST', body: bytes });
  if (!r.ok) throw new Error('save failed: ' + r.status);
}
