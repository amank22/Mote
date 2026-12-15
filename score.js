'use strict';
// Plays the score. The notes are synthesised in a worker (synth.js) into one buffer before the film starts,
// which is what lets the sound be scrubbed with the picture.
const SCORE = (() => {
  const AC = window.AudioContext || window.webkitAudioContext;
  let ctx = null, gain = null, pcm = null, buf = null, src = null, muted = false;

  function compose() {
    return new Promise((resolve, reject) => {
      let w = null, started = false, settled = false;
      const onMain = () => {                     // no worker here: do the sums on the page instead
        if (settled) return;
        settled = true; if (w) w.terminate();
        const s = document.createElement('script');
        s.src = 'synth.js';
        s.onload = () => setTimeout(() => { try { pcm = window.SYNTH.render(); resolve(); } catch (e) { reject(e); } }, 30);
        s.onerror = () => reject(Error('score did not load'));
        document.head.appendChild(s);
      };
      if (!AC) return reject(Error('no audio'));
      try { w = new Worker('synth.js'); } catch (e) { return onMain(); }
      w.onmessage = (e) => {
        if (e.data === 'started') { started = true; return; }
        if (settled) return;
        settled = true; pcm = e.data; w.terminate(); resolve();
      };
      w.onerror = onMain;
      w.postMessage('go');
      setTimeout(() => { if (!started) onMain(); }, 8000);   // a worker that never answers is a worker that never ran
    });
  }
  // The score is mostly low notes, which the small speakers of a phone or laptop cannot move. So the output gets
  // what a mastering desk would give it: harmonics made from the bass (the ear rebuilds the low note from them),
  // a lift above 700 Hz, and a limiter so none of that clips. `out` is where a source connects.
  function chain(c, dest) {
    const out = c.createGain(), lift = c.createBiquadFilter(), lim = c.createDynamicsCompressor();
    lift.type = 'highshelf'; lift.frequency.value = 700; lift.gain.value = 5;
    lim.threshold.value = -4; lim.knee.value = 4; lim.ratio.value = 12; lim.attack.value = .004; lim.release.value = .2;
    const lo = c.createBiquadFilter(), bend = c.createWaveShaper(), hi = c.createBiquadFilter(), hi2 = c.createBiquadFilter(), amt = c.createGain();
    lo.type = 'lowpass'; lo.frequency.value = 240;
    const curve = new Float32Array(2049);
    for (let i = 0; i < 2049; i++) { const x = i / 1024 - 1; curve[i] = Math.tanh(5 * x) * .8 + Math.abs(Math.tanh(4 * x)) * .25; }
    bend.curve = curve; bend.oversample = '4x';
    hi.type = hi2.type = 'highpass'; hi.frequency.value = hi2.frequency.value = 260;
    amt.gain.value = .55;
    out.connect(lift); lift.connect(lim);
    out.connect(lo); lo.connect(bend); bend.connect(hi); hi.connect(hi2); hi2.connect(amt); amt.connect(lim);
    const trim = c.createGain(); trim.gain.value = .88;
    lim.connect(trim); trim.connect(dest);
    return out;
  }
  // iPhones send Web Audio to the ringer channel, so the silent switch mutes it. Asking for the playback session
  // (and, on older systems, keeping a silent <audio> element playing) moves it to the media channel.
  let hush = null;
  function mediaChannel() {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
    try {
      if (!hush) {
        hush = new Audio('data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACA' + 'gICA'.repeat(266) + 'gA==');
        hush.loop = true; hush.setAttribute('playsinline', ''); hush.preload = 'auto';
      }
      const q = hush.play(); if (q && q.catch) q.catch(() => {});
    } catch (e) {}
  }
  function unlock() {                            // must be called from a click
    if (!AC) return;
    mediaChannel();
    try {
      if (!ctx) { ctx = new AC(); gain = ctx.createGain(); gain.gain.value = muted ? 0 : 1; gain.connect(ctx.destination); gain = Object.assign(gain, { input: chain(ctx, gain) }); }
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
      if (pcm && !buf) {
        buf = ctx.createBuffer(2, pcm.left.length, pcm.sr);
        buf.getChannelData(0).set(pcm.left); buf.getChannelData(1).set(pcm.right);
      }
    } catch (e) { ctx = null; buf = null; }
  }
  function stop() { if (src) { try { src.stop(); } catch (e) {} try { src.disconnect(); } catch (e) {} src = null; } }
  function play(at) {
    stop();
    if (!ctx || !buf || at >= buf.duration - .05) return;
    try { src = ctx.createBufferSource(); src.buffer = buf; src.connect(gain.input); src.start(0, Math.max(0, at)); } catch (e) { src = null; }
  }
  function setMuted(m) { muted = m; if (gain) gain.gain.setTargetAtTime(m ? 0 : 1, ctx.currentTime, .03); }
  return { chain, get pcm() { return pcm; }, compose, unlock, play, stop, setMuted, get muted() { return muted; }, get ready() { return !!pcm; }, get sounding() { return !!(ctx && buf && ctx.state === 'running'); } };
})();
