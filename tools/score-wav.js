// Writes the film's score as a 16-bit stereo WAV, computed by the same synthesiser the page uses (synth.js).
//   node tools/score-wav.js score.wav [seconds]
'use strict';
const fs = require('fs'), path = require('path');
const { sr, left, right } = require(path.join(__dirname, '..', 'synth.js')).render();
const file = process.argv[2] || 'score.wav', LEN = Number(process.argv[3] || 83.6);
const n = Math.min(left.length, Math.round(LEN * sr));
const buf = Buffer.alloc(44 + n * 4);
buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16);
buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 4, 28);
buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 4, 40);
let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
for (let i = 0; i < n; i++) {
  const tail = Math.min(1, (n - 1 - i) / (sr * .02));                          // a 20 ms ramp at the very end
  [left, right].forEach((a, c) => {
    const v = Math.max(-1, Math.min(1, a[i] * tail)) * 32767 + rnd() - rnd();   // triangular dither
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v))), 44 + i * 4 + c * 2);
  });
}
fs.writeFileSync(file, buf);
console.log(`${file}: ${(n / sr).toFixed(2)} s, ${sr} Hz stereo`);
