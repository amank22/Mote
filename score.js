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
  function unlock() {                            // must be called from a click
    if (!AC) return;
    try {
      if (!ctx) { ctx = new AC(); gain = ctx.createGain(); gain.gain.value = muted ? 0 : 1; gain.connect(ctx.destination); }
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
    try { src = ctx.createBufferSource(); src.buffer = buf; src.connect(gain); src.start(0, Math.max(0, at)); } catch (e) { src = null; }
  }
  function setMuted(m) { muted = m; if (gain) gain.gain.setTargetAtTime(m ? 0 : 1, ctx.currentTime, .03); }
  return { compose, unlock, play, stop, setMuted, get muted() { return muted; }, get ready() { return !!pcm; }, get sounding() { return !!(ctx && buf && ctx.state === 'running'); } };
})();
