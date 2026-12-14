'use strict';
// The score, as arithmetic. Every sample is computed here: oscillators, filters, the hall, the levelling.
// Runs in a worker in the page (and under Node, for testing). Nothing is recorded.
(function (root) {
  const SR = 44100, LEN = 84, N = SR * LEN;                    // the film runs 80 s; the rest is the hall ringing out
  const TAU = Math.PI * 2;
  const SIN_N = 8192, SIN = new Float32Array(SIN_N + 1);
  for (let i = 0; i <= SIN_N; i++) SIN[i] = Math.sin(i / SIN_N * TAU);
  // sine of a phase measured in cycles
  function sin1(ph) { ph -= Math.floor(ph); const x = ph * SIN_N, i = x | 0; return SIN[i] + (SIN[i + 1] - SIN[i]) * (x - i); }
  // the correction that keeps a sawtooth's edge from folding back as noise
  function blep(p, dt) {
    if (p < dt) { const x = p / dt; return x + x - x * x - 1; }
    if (p > 1 - dt) { const x = (p - 1) / dt; return x * x + x + x + 1; }
    return 0;
  }

  function render() {
    const dL = new Float32Array(N), dR = new Float32Array(N), sL = new Float32Array(N), sR = new Float32Array(N);
    let seed = 90210;
    const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return (seed >>> 8) / 16777216; };
    const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
    const panG = (p) => { const a = (Math.min(1, Math.max(-1, p)) + 1) * Math.PI / 4; return [Math.cos(a), Math.sin(a)]; };

    // ---- instruments
    // a slow string-like pad: two detuned saws and a triangle behind a filter that opens and closes
    function pad(m, t0, t1, g, o) {
      o = o || {};
      const a = o.a === undefined ? 2.6 : o.a, r = o.r === undefined ? 3.6 : o.r, f0 = o.f0 || 420, f1 = o.f1 || 1500;
      const hold = Math.max(t1, t0 + a), end = hold + r, f = hz(m), peak = o.peak || hold;
      const pg = panG(o.pan === undefined ? (rnd() - .5) * .7 : o.pan), gl = pg[0], gr = pg[1];
      const i0 = Math.max(0, Math.floor(t0 * SR)), i1 = Math.min(N, Math.floor(end * SR));
      const d1 = f * Math.pow(2, (-9 + (rnd() - .5) * 4) / 1200) / SR, d2 = f * Math.pow(2, (8 + (rnd() - .5) * 4) / 1200) / SR, d3 = f / SR;
      let p1 = rnd(), p2 = rnd(), p3 = rnd();
      const lfoF = (.09 + .11 * rnd()) * TAU / SR, lfoP = rnd() * TAU;
      let y1 = 0, y2 = 0, k = 0, env = 0, tgt = 0;
      for (let i = i0; i < i1; i++) {
        if (((i - i0) & 15) === 0) {
          const t = i / SR;
          let fc = t < peak ? f0 + (f1 - f0) * (t - t0) / (peak - t0) : f1 + (f0 - f1) * (t - peak) / (end - peak);
          fc += f0 * .22 * Math.sin(lfoP + lfoF * (i - i0));
          k = 1 - Math.exp(-TAU * Math.max(fc, 40) / SR);
          tgt = t < t0 + a ? g * (t - t0) / a : t < hold ? g : g * (end - t) / r;
        }
        env += (tgt - env) * .12;
        p1 += d1; if (p1 >= 1) p1 -= 1;
        p2 += d2; if (p2 >= 1) p2 -= 1;
        p3 += d3; if (p3 >= 1) p3 -= 1;
        const s = (2 * p1 - 1 - blep(p1, d1)) * .42 + (2 * p2 - 1 - blep(p2, d2)) * .42 + (4 * Math.abs(p3 - .5) - 1) * .8;
        y1 += k * (s - y1); y2 += k * (y1 - y2);
        const v = y2 * env, l = v * gl, rr = v * gr;
        dL[i] += l * .62; dR[i] += rr * .62; sL[i] += l * .7; sR[i] += rr * .7;
      }
    }
    // a struck tone: one sine bent by another, whose bend dies away faster than the note
    function bell(m, t, g, o) {
      o = o || {};
      const dec = o.dec || 3.4, ratio = o.ratio || 3.01, idx = o.idx === undefined ? 1.3 : o.idx, f = hz(m), att = o.att || .006;
      const pg = panG(o.pan === undefined ? (rnd() - .5) * 1.2 : o.pan);
      const dG = o.dry === undefined ? .5 : o.dry, wG = o.wet === undefined ? .95 : o.wet;
      const gdl = pg[0] * dG, gdr = pg[1] * dG, gwl = pg[0] * wG, gwr = pg[1] * wG;
      const i0 = Math.max(0, Math.floor(t * SR)), i1 = Math.min(N, Math.floor((t + dec) * SR)), ia = Math.max(1, Math.floor(att * SR));
      const dc = f / SR, dm = f * ratio / SR;
      let pc = 0, pm = 0, beta = idx / ratio / TAU, env = 0;
      const bFloor = beta * .015, bK = Math.exp(-Math.log(1 / .015) / (dec * .45 * SR)), eK = Math.exp(-Math.log(1 / .0008) / ((dec - att) * SR));
      for (let i = i0; i < i1; i++) {
        const n = i - i0;
        env = n < ia ? g * n / ia : env * eK;
        if (n === ia) env = g;
        if (beta > bFloor) beta *= bK;
        pc += dc; if (pc >= 1) pc -= 1;
        pm += dm; if (pm >= 1) pm -= 1;
        let x = pm * SIN_N, j = x | 0;
        const mo = SIN[j] + (SIN[j + 1] - SIN[j]) * (x - j);
        let ph = pc + beta * mo; ph -= Math.floor(ph);
        x = ph * SIN_N; j = x | 0;
        const v = (SIN[j] + (SIN[j + 1] - SIN[j]) * (x - j)) * env;
        dL[i] += v * gdl; dR[i] += v * gdr; sL[i] += v * gwl; sR[i] += v * gwr;
      }
    }
    const glass = (m, t, g, pan) => bell(m, t, g, { dec: 2.6, ratio: 2.76, idx: .5, pan, dry: .35, wet: 1.1 });
    const keys = (m, t, g, pan) => { bell(m, t, g, { dec: 4.2, ratio: 1, idx: .9, pan, dry: .6, wet: .9 }); bell(m - 12, t, g * .35, { dec: 3.2, ratio: 2, idx: .3, pan, dry: .6, wet: .6 }); };
    function sub(m, t0, t1, g, a, r) {
      a = a === undefined ? 1.6 : a; r = r === undefined ? 3 : r;
      const hold = Math.max(t1, t0 + a), end = hold + r, d = hz(m) / SR;
      const i0 = Math.max(0, Math.floor(t0 * SR)), i1 = Math.min(N, Math.floor(end * SR));
      let p = 0;
      for (let i = i0; i < i1; i++) {
        const t = i / SR, env = t < t0 + a ? g * (t - t0) / a : t < hold ? g : g * (end - t) / r;
        p += d; if (p >= 1) p -= 1;
        const x = p * SIN_N, j = x | 0, v = (SIN[j] + (SIN[j + 1] - SIN[j]) * (x - j)) * env * .44;
        dL[i] += v; dR[i] += v; sL[i] += v * .12; sR[i] += v * .12;
      }
    }
    function boom(t, g) {
      const i0 = Math.floor(t * SR), i1 = Math.min(N, Math.floor((t + 4.3) * SR)), ia = Math.floor(.03 * SR);
      const eK = Math.exp(-Math.log(1000) / (4.17 * SR));
      let p = 0, env = 0;
      for (let i = i0; i < i1; i++) {
        const n = i - i0, tt = n / SR;
        env = n < ia ? g * n / ia : env * eK;
        if (n === ia) env = g;
        const f = tt < 1.3 ? 92 * Math.pow(37 / 92, tt / 1.3) : 37;
        p += f / SR; if (p >= 1) p -= 1;
        const v = sin1(p) * env * .7071;
        dL[i] += v; dR[i] += v; sL[i] += v * .35; sR[i] += v * .35;
      }
    }
    // filtered air: pts is a list of [time, level]; the filter glides from fA to fB
    function air(pts, fA, fB, o) {
      o = o || {};
      const low = o.type === 'lowpass', q = o.q || .7, dG = (o.dry === undefined ? .7 : o.dry) * .7071, wG = (o.wet === undefined ? .7 : o.wet) * .7071;
      const t0 = pts[0][0], t1 = pts[pts.length - 1][0];
      const i0 = Math.max(0, Math.floor(t0 * SR)), i1 = Math.min(N, Math.floor(t1 * SR));
      let b0 = 0, b1 = 0, b2 = 0, a1 = 0, a2 = 0, x1 = 0, x2 = 0, y1 = 0, y2 = 0, seg = 0, ns = (seed ^ 0x5bd1e995) | 0;
      for (let i = i0; i < i1; i++) {
        const t = i / SR;
        if (((i - i0) & 63) === 0) {
          const fc = fA * Math.pow(fB / fA, (t - t0) / (t1 - t0)), w = TAU * fc / SR, cs = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
          if (low) { b0 = (1 - cs) / 2 / a0; b1 = (1 - cs) / a0; b2 = b0; } else { b0 = al / a0; b1 = 0; b2 = -al / a0; }
          a1 = -2 * cs / a0; a2 = (1 - al) / a0;
        }
        while (seg < pts.length - 2 && t >= pts[seg + 1][0]) seg++;
        const pa = pts[seg], pb = pts[seg + 1], env = pa[1] + (pb[1] - pa[1]) * (t - pa[0]) / (pb[0] - pa[0]);
        ns = (Math.imul(ns, 1664525) + 1013904223) | 0;
        const x = ns / 2147483648;
        const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1; x1 = x; y2 = y1; y1 = y;
        const v = y * env;
        dL[i] += v * dG; dR[i] += v * dG; sL[i] += v * wG; sR[i] += v * wG;
      }
      seed = (seed + 7919) | 0;
    }
    const chord = (notes, t0, t1, g, o) => notes.forEach((m, i) => pad(m, t0, t1, g * (i === 0 ? 1.15 : 1), o));

    // ---- the piece, in D
    // 0–9 s: a quiet room. Glints of dust are single notes of glass.
    air([[0, 0], [.8, .11], [12, .11], [18, 0]], 220, 260, { type: 'lowpass', q: .8, dry: 1, wet: .1 });
    pad(38, 1.0, 21.4, .066, { a: 5, r: 1.4, f0: 200, f1: 560, pan: -.15 });
    pad(45, 2.6, 21.4, .050, { a: 6, r: 1.4, f0: 230, f1: 680, pan: .2 });
    [[1.7, 81, .095], [3.3, 90, .075], [4.6, 86, .080], [6.0, 88, .070], [7.2, 93, .060], [8.1, 78, .080], [9.3, 86, .066], [10.3, 83, .064],
      [11.4, 90, .050], [12.3, 81, .055], [13.1, 88, .052], [13.8, 93, .048], [14.5, 86, .055], [15.1, 90, .052], [15.7, 83, .055], [16.2, 93, .050],
      [16.7, 88, .055], [17.2, 95, .048], [17.6, 90, .055], [18.0, 98, .045], [18.4, 93, .055], [18.8, 97, .045], [19.15, 98, .050], [19.5, 102, .040],
      [19.8, 100, .042], [20.1, 105, .034], [20.4, 102, .036], [20.7, 107, .028]].forEach((n, i) => glass(n[1], n[0], n[2], (i % 2 ? .55 : -.55) * (.4 + .6 * rnd())));
    // 9–22 s: falling into the mote. The chord gathers a note at a time and the air rises.
    pad(50, 9, 21.4, .058, { a: 5, r: 1.3, f0: 300, f1: 1200 });
    pad(57, 11, 21.4, .050, { a: 5, r: 1.3, f0: 320, f1: 1500 });
    pad(64, 13.4, 21.4, .046, { a: 4.6, r: 1.2, f0: 380, f1: 1900 });
    pad(66, 15.4, 21.4, .046, { a: 4.2, r: 1.2, f0: 420, f1: 2300 });
    pad(69, 17.4, 21.4, .042, { a: 3.4, r: 1.1, f0: 480, f1: 2800 });
    pad(74, 19.0, 21.4, .036, { a: 2.3, r: 1.0, f0: 600, f1: 3400 });
    sub(26, 12, 21.2, .13, 7, 1.0);
    air([[14.5, 0], [21.2, .085], [21.85, .12], [22.05, 0]], 240, 5600, { q: .9 });
    // 22 s: arrival. One low stroke, then night: B minor, then G.
    boom(22.0, .42);
    sub(35, 22.2, 26.4, .16, 1.4, 2.4);
    chord([47, 54, 57, 62, 73], 22.1, 26.3, .046, { a: 2.2, r: 3, f0: 230, f1: 950 });
    bell(59, 22.08, .10, { dec: 6.5, ratio: 2, idx: .8, pan: 0 });
    glass(78, 23.5, .040, .3); glass(86, 25.0, .030, -.4);
    sub(31, 26.6, 31.0, .16, 1.6, 2.2);
    chord([43, 50, 54, 59, 69], 26.5, 30.9, .046, { a: 2.4, r: 2.8, f0: 230, f1: 1000 });
    glass(83, 27.3, .038, -.25); glass(78, 28.9, .034, .35); glass(74, 30.2, .034, -.1);
    [[23.9, 93], [24.6, 98], [26.0, 90], [27.9, 95], [29.4, 100], [30.7, 93]].forEach((n) => glass(n[1], n[0], .016, (rnd() - .5) * 1.6));
    // 31–35.5 s: the horizon. A held A that wants to fall to D.
    sub(33, 31.1, 35.3, .17, 1.8, .7);
    chord([45, 52, 57, 59, 64], 31.0, 35.35, .060, { a: 4.2, r: .9, f0: 320, f1: 3000, peak: 35.3 });
    pad(62, 31.0, 33.6, .050, { a: 2.2, r: 1.2, f0: 400, f1: 1800 });
    pad(61, 33.5, 35.35, .056, { a: 1.6, r: .9, f0: 500, f1: 2600 });
    pad(76, 33.2, 35.35, .034, { a: 2.0, r: .8, f0: 700, f1: 3800 });
    air([[32.4, 0], [35.0, .10], [35.42, .15], [35.6, 0]], 320, 7200, { q: .9 });
    // 35.5 s: the sun clears the limb. D major, everything open.
    sub(26, 35.45, 41.2, .20, .6, 3.2);
    chord([38, 45, 50, 54, 57, 62, 66, 69], 35.45, 41.0, .058, { a: 1.7, r: 3.6, f0: 650, f1: 4400, peak: 38.4 });
    chord([74, 78, 81], 35.9, 40.8, .028, { a: 3, r: 3.4, f0: 900, f1: 5200 });
    air([[35.4, 0], [35.9, .05], [39.5, 0]], 5200, 9000, { q: .6, wet: 1 });
    [[35.50, 62, .100], [35.82, 69, .092], [36.14, 74, .090], [36.46, 78, .086], [36.78, 81, .080], [37.10, 86, .074], [37.50, 90, .060], [38.00, 93, .050],
      [38.80, 88, .050], [39.60, 86, .048], [40.30, 81, .044]].forEach((n, i) => keys(n[1], n[0], n[2], i % 2 ? .3 : -.3));
    // 41–58 s: daylight, and the only tune in the film. D, B minor, G, A.
    const B = 1.0625;
    [
      { t: 41.00, bass: 26, pad: [50, 54, 57, 62, 66], tune: [[0, 78], [1.5, 81], [2.5, 86]], arp: [62, 69, 66, 69] },
      { t: 45.25, bass: 35, pad: [47, 54, 57, 62, 66], tune: [[0, 85], [1, 83], [2.5, 78]], arp: [59, 66, 62, 66] },
      { t: 49.50, bass: 31, pad: [43, 50, 55, 59, 66], tune: [[0, 79], [1.5, 83], [2.5, 86]], arp: [59, 67, 62, 67] },
      { t: 53.75, bass: 33, pad: [45, 52, 57, 61, 64], tune: [[0, 88], [1.5, 85], [2.5, 81]], arp: [57, 64, 61, 64] },
    ].forEach((b) => {
      sub(b.bass, b.t, b.t + 4 * B - .5, .17, .5, 1.6);
      chord(b.pad, b.t - .25, b.t + 4 * B - .6, .050, { a: 1.4, r: 2.6, f0: 480, f1: 2300 });
      b.tune.forEach((n, i) => keys(n[1], b.t + n[0] * B, .105 - .008 * i, i % 2 ? .22 : -.22));
      for (let i = 0; i < 8; i++) glass(b.arp[i % 4] + 12, b.t + i * B / 2, i % 2 ? .016 : .022, i % 2 ? .6 : -.6);
    });
    // 58–72 s: leaving. The same notes, fewer each bar.
    sub(31, 58.0, 61.8, .15, .6, 1.8); chord([43, 50, 55, 59, 66], 57.8, 61.7, .046, { a: 1.5, r: 2.8, f0: 440, f1: 1900 });
    sub(30, 62.25, 66.0, .13, .7, 1.8); chord([42, 50, 57, 62], 62.0, 65.9, .044, { a: 1.6, r: 2.8, f0: 400, f1: 1600 });
    sub(28, 66.5, 69.6, .12, .7, 1.8); chord([40, 47, 50, 55, 59], 66.2, 69.5, .040, { a: 1.6, r: 2.8, f0: 360, f1: 1300 });
    sub(33, 70.0, 72.0, .10, .7, 1.6); chord([45, 50, 52, 55], 69.8, 72.0, .036, { a: 1.4, r: 2.4, f0: 320, f1: 1100 });
    [[58.0, 86, .095], [60.1, 83, .085], [62.25, 81, .080], [64.4, 78, .072], [66.5, 79, .066], [68.6, 76, .058], [70.0, 74, .052]].forEach((n, i) => keys(n[1], n[0], n[2], i % 2 ? .25 : -.25));
    air([[61, 0], [65, .035], [71, 0]], 4200, 320, { q: .7 });
    // 72–80 s: the room again, and the first notes again.
    sub(26, 72.4, 76.5, .09, 1.2, 4);
    chord([38, 45, 50, 54, 64], 72.3, 76.5, .040, { a: 2.2, r: 5.5, f0: 240, f1: 900 });
    keys(78, 72.5, .050, -.1); keys(74, 72.5, .040, .1);
    air([[64, 0], [70, .11], [79.5, .11], [83, 0]], 260, 220, { type: 'lowpass', q: .8, dry: 1, wet: .1 });
    [[73.9, 81, .055], [75.3, 90, .046], [76.6, 86, .042], [77.8, 93, .032], [78.9, 98, .020]].forEach((n, i) => glass(n[1], n[0], n[2], i % 2 ? .5 : -.5));

    // ---- the hall: three smearing stages, then eight delay lines feeding one another
    {
      const AP = [[142, 107], [379, 331], [233, 277]];
      const apL = AP.map((d) => ({ b: new Float32Array(d[0]), i: 0 })), apR = AP.map((d) => ({ b: new Float32Array(d[1]), i: 0 }));
      const D = [1487, 1871, 2311, 2687, 3109, 3539, 3907, 4409], RT = 4.4;
      const ln = D.map((d) => new Float32Array(d)), pos = new Int32Array(8), fb = D.map((d) => Math.pow(10, -3 * d / (SR * RT)));
      const lp = new Float64Array(8), v = new Float64Array(8), damp = .30, h = 1 / Math.sqrt(8), wet = .40;
      for (let i = 0; i < N; i++) {
        let l = sL[i], r = sR[i];
        for (let k = 0; k < 3; k++) {
          let a = apL[k], z = a.b[a.i], y = z - .6 * l; a.b[a.i] = l + .6 * y; if (++a.i === a.b.length) a.i = 0; l = y;
          a = apR[k]; z = a.b[a.i]; y = z - .6 * r; a.b[a.i] = r + .6 * y; if (++a.i === a.b.length) a.i = 0; r = y;
        }
        for (let k = 0; k < 8; k++) { const z = ln[k][pos[k]]; lp[k] += (1 - damp) * (z - lp[k]); v[k] = lp[k] * fb[k]; }
        // each line hears all the others: a Hadamard mix, done as three rounds of sums and differences
        let a0 = v[0] + v[1], a1 = v[0] - v[1], a2 = v[2] + v[3], a3 = v[2] - v[3], a4 = v[4] + v[5], a5 = v[4] - v[5], a6 = v[6] + v[7], a7 = v[6] - v[7];
        const b0 = a0 + a2, b1 = a1 + a3, b2 = a0 - a2, b3 = a1 - a3, b4 = a4 + a6, b5 = a5 + a7, b6 = a4 - a6, b7 = a5 - a7;
        const m0 = (b0 + b4) * h, m1 = (b1 + b5) * h, m2 = (b2 + b6) * h, m3 = (b3 + b7) * h, m4 = (b0 - b4) * h, m5 = (b1 - b5) * h, m6 = (b2 - b6) * h, m7 = (b3 - b7) * h;
        ln[0][pos[0]] = m0 + l; ln[1][pos[1]] = m1 + r; ln[2][pos[2]] = m2 + l; ln[3][pos[3]] = m3 + r;
        ln[4][pos[4]] = m4 - l; ln[5][pos[5]] = m5 - r; ln[6][pos[6]] = m6 + l; ln[7][pos[7]] = m7 - r;
        for (let k = 0; k < 8; k++) if (++pos[k] === D[k]) pos[k] = 0;
        dL[i] += (v[0] - v[2] + v[4] - v[6] + v[1] * .5 - v[5] * .5) * wet;
        dR[i] += (v[1] - v[3] + v[5] - v[7] + v[0] * .5 - v[4] * .5) * wet;
      }
    }

    // ---- levelling: loud passages are eased down a little, then the whole piece is brought up to full scale
    {
      const thr = .16, ratio = 2.2, atk = Math.exp(-1 / (.03 * SR)), rel = Math.exp(-1 / (.45 * SR));
      let e = 0, peak = 0;
      for (let i = 0; i < N; i++) {
        const t = i / SR, x = Math.max(Math.abs(dL[i]), Math.abs(dR[i]));
        e = x > e ? x + (e - x) * atk : x + (e - x) * rel;
        let g = e > thr ? Math.pow(e / thr, 1 / ratio - 1) : 1;
        if (t > 80.5) g *= Math.max(0, 1 - (t - 80.5) / 3.1);
        if (t < .05) g *= t / .05;
        dL[i] *= g; dR[i] *= g;
        const p = Math.max(Math.abs(dL[i]), Math.abs(dR[i])); if (p > peak) peak = p;
      }
      const k = peak > 1e-6 ? .89 / peak : 1;
      for (let i = 0; i < N; i++) { dL[i] *= k; dR[i] *= k; }
    }
    return { sr: SR, left: dL, right: dR };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { render };
  else if (typeof WorkerGlobalScope !== 'undefined' && root instanceof WorkerGlobalScope) {
    root.onmessage = () => { root.postMessage('started'); const r = render(); root.postMessage(r, [r.left.buffer, r.right.buffer]); };
  } else root.SYNTH = { render };
})(typeof self !== 'undefined' ? self : this);
