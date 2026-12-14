'use strict';
// The shot: one unbroken camera move, written as a pure function of time so it can be scrubbed.
const FILM = (() => {
  const RAD = Math.PI / 180, DEG = 180 / Math.PI, TAU = Math.PI * 2;
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  const norm = (a) => mul(a, 1 / (len(a) || 1));
  const lin = (a, x, b, y) => [a[0] * x + b[0] * y, a[1] * x + b[1] * y, a[2] * x + b[2] * y];
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const ss = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
  const V = { add, sub, mul, dot, cross, len, norm, lin, clamp, ss, RAD, DEG, TAU };

  // Monotone cubic through keyframes: no overshoot, velocity carried across keys.
  function curve(keys) {
    const n = keys.length, x = keys.map((k) => k[0]), y = keys.map((k) => k[1]), h = [], d = [], m = new Array(n).fill(0);
    for (let i = 0; i < n - 1; i++) { h[i] = x[i + 1] - x[i]; d[i] = (y[i + 1] - y[i]) / h[i]; }
    for (let i = 1; i < n - 1; i++) {
      if (d[i - 1] * d[i] > 0) { const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1]; m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]); }
    }
    return (t) => {
      if (t <= x[0]) return y[0];
      if (t >= x[n - 1]) return y[n - 1];
      let i = 0; while (t > x[i + 1]) i++;
      const s = (t - x[i]) / h[i], s2 = s * s, s3 = s2 * s;
      return (2 * s3 - 3 * s2 + 1) * y[i] + (s3 - 2 * s2 + s) * h[i] * m[i] + (-2 * s3 + 3 * s2) * y[i + 1] + (s3 - s2) * h[i] * m[i + 1];
    };
  }

  const DUR = 80;
  const RP = 5e-5;                                   // the mote is a tenth of a millimetre across
  const LOW = 1.34;                                  // closest pass, in radii
  const TH_SUNRISE = 180 - Math.asin(1 / LOW) * DEG; // where on that orbit the sun clears the limb
  const L = Math.log;
  const K = {
    logd: curve([[0, L(8400)], [7, L(7600)], [22, L(4.1)], [31, L(LOW)], [35.5, L(LOW)], [41, L(1.37)], [52, L(2.9)], [58, L(3.1)], [72, L(7600)], [80, L(8400)]]),
    theta: curve([[0, 143], [22, 143], [27, 152], [31.5, 140], [35.5, TH_SUNRISE], [39, TH_SUNRISE - 2.7], [41, 126.2], [52, 60], [58, 52], [66, 138], [70, 143], [80, 143]]),
    tilt: curve([[0, 0], [18, 0], [22, .3], [26.5, .3], [31.5, 1.07], [39, 1.07], [41, 1.0], [47, 0], [80, 0]]),
    fov: curve([[0, 10], [8, 10], [20.5, 31], [23, 34], [30, 34], [35, 25], [38.5, 25], [44, 34], [58, 34], [61, 32], [72, 10], [80, 10]]),
    loge: curve([[0, L(170)], [13, L(170)], [19, L(70)], [22, L(24)], [25, L(30)], [31, L(46)], [33, L(42)], [34.8, L(16)], [35.8, L(8)], [37, L(4.6)], [39, L(3.2)], [43, L(1.9)], [47, L(1.5)], [58, L(1.5)], [61, L(2.2)], [63, L(12)], [65, L(60)], [67, L(140)], [69, L(165)], [72, L(170)], [80, L(170)]]),
    space: curve([[0, 0], [15, 0], [20.5, 1], [61.5, 1], [66.5, 0], [80, 0]]),
    ap: curve([[0, .030], [9, .030], [15.5, .085], [19, .07], [22.3, 0], [61, 0], [64.5, .07], [68, .085], [74, .030], [80, .030]]),
    rate: curve([[0, 1], [11, 1], [20, .012], [62, .012], [70, 1], [80, 1]]),
  };
  // Dust keeps its own clock, which nearly stops while we are small.
  const TAUS = new Float64Array(DUR * 20 + 2);
  for (let i = 1; i < TAUS.length; i++) TAUS[i] = TAUS[i - 1] + K.rate((i - .5) / 20) / 20;
  const dustTime = (t) => { const x = clamp(t, 0, DUR) * 20, i = Math.min(Math.floor(x), TAUS.length - 2); return TAUS[i] + (TAUS[i + 1] - TAUS[i]) * (x - i); };

  // Room geometry. The camera starts in front of the mote; the sun is ahead of it, up and to the left.
  const c0 = norm([.24, .10, 1]);
  const f0 = mul(c0, -1), r0 = norm(cross(f0, [0, 1, 0])), u0 = cross(r0, f0);
  const sun = norm(add(mul(f0, Math.cos(37 * RAD)), mul(norm(lin(r0, -.74, u0, .67)), Math.sin(37 * RAD))));
  const e1 = sun, e2 = norm(sub(c0, mul(e1, dot(c0, e1)))), e3 = cross(e1, e2);   // the plane the camera flies in
  const bx = e2, by = e3;   // across the beam: along the camera's line through it, and across the frame

  // The hero mote and its neighbours all move by the same rule (mirrored in the vertex shader).
  const FLOW = [.0034, -.0021, .0015], HERO_R = [.37, .61, .5, .1];
  function where(base, r, tau) {
    const p = [0, 0, 0];
    const A = [r[0], r[1], r[2]], B = [r[1], r[2], r[3]], C = [r[2], r[0], r[1]], D = [r[3], r[0], r[1]];
    for (let i = 0; i < 3; i++) {
      p[i] = base[i] + FLOW[i] * tau + .012 * Math.sin(tau * (.25 + .4 * A[i]) + B[i] * 6.2832) + .004 * Math.sin(tau * (1.1 + 1.7 * C[i]) + D[i] * 6.2832);
      p[i] = ((p[i] + .65) % 1.3 + 1.3) % 1.3 - .65;
    }
    return p;
  }

  // ---- where the sun is right now, and roughly where you are
  function subsolar(date) {
    const d = (date.getTime() - Date.UTC(2000, 0, 1, 12)) / 864e5;
    const g = (357.529 + .98560028 * d) * RAD;
    const lam = (280.459 + .98564736 * d + 1.915 * Math.sin(g) + .020 * Math.sin(2 * g)) * RAD;
    const eps = (23.439 - 3.6e-7 * d) * RAD;
    const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)) * DEG;
    const dec = Math.asin(Math.sin(eps) * Math.sin(lam)) * DEG;
    const gmst = 280.46061837 + 360.98564736629 * d;
    return { lat: dec, lon: (((ra - gmst + 180) % 360) + 360) % 360 - 180 };
  }
  const ZONES = { 'Asia/Kolkata': [22.5, 79], 'Asia/Calcutta': [22.5, 79], 'Asia/Dubai': [24.5, 54.5], 'Asia/Karachi': [28, 68], 'Asia/Dhaka': [23.8, 90.3], 'Asia/Kathmandu': [27.7, 85.3], 'Asia/Colombo': [7.5, 80.7], 'Asia/Bangkok': [14.5, 101], 'Asia/Jakarta': [-6.5, 107], 'Asia/Ho_Chi_Minh': [14, 108], 'Asia/Saigon': [14, 108], 'Asia/Singapore': [1.3, 103.8], 'Asia/Kuala_Lumpur': [3.5, 102], 'Asia/Manila': [14, 121.5], 'Asia/Shanghai': [32, 112], 'Asia/Hong_Kong': [22.3, 114.2], 'Asia/Taipei': [24, 121], 'Asia/Tokyo': [36, 138.5], 'Asia/Seoul': [36.5, 127.8], 'Asia/Riyadh': [24, 45], 'Asia/Tehran': [33, 53], 'Asia/Jerusalem': [31.5, 35], 'Asia/Tashkent': [41, 66], 'Asia/Almaty': [47, 70], 'Europe/Istanbul': [39, 34], 'Europe/London': [53, -1.5], 'Europe/Dublin': [53.3, -8], 'Europe/Lisbon': [39.5, -8.5], 'Europe/Madrid': [40, -3.7], 'Europe/Paris': [47, 2.5], 'Europe/Brussels': [50.6, 4.6], 'Europe/Amsterdam': [52.2, 5.3], 'Europe/Berlin': [51, 10.3], 'Europe/Zurich': [46.8, 8.2], 'Europe/Rome': [42.8, 12.5], 'Europe/Vienna': [47.6, 14.2], 'Europe/Prague': [49.8, 15.4], 'Europe/Warsaw': [52, 19.3], 'Europe/Budapest': [47.2, 19.4], 'Europe/Stockholm': [60, 15.5], 'Europe/Oslo': [61, 9], 'Europe/Copenhagen': [56, 10], 'Europe/Helsinki': [62, 26], 'Europe/Athens': [39, 22.5], 'Europe/Bucharest': [46, 25], 'Europe/Kyiv': [49, 31.5], 'Europe/Kiev': [49, 31.5], 'Europe/Moscow': [56, 38], 'Africa/Cairo': [27, 30], 'Africa/Lagos': [9, 8], 'Africa/Nairobi': [.3, 37.8], 'Africa/Johannesburg': [-29, 25], 'Africa/Casablanca': [32, -6.5], 'Africa/Accra': [8, -1.2], 'Africa/Addis_Ababa': [9, 39.5], 'Africa/Algiers': [34, 3], 'America/New_York': [41, -76], 'America/Toronto': [45, -79], 'America/Chicago': [39, -91], 'America/Denver': [39.5, -106], 'America/Phoenix': [34, -112], 'America/Los_Angeles': [37, -120], 'America/Vancouver': [50, -122.5], 'America/Anchorage': [62, -150], 'Pacific/Honolulu': [20.8, -157], 'America/Mexico_City': [20, -100], 'America/Bogota': [4.5, -74], 'America/Lima': [-10, -76], 'America/Santiago': [-33.5, -70.7], 'America/Argentina/Buenos_Aires': [-35, -62], 'America/Buenos_Aires': [-35, -62], 'America/Sao_Paulo': [-20, -47], 'America/Caracas': [8, -66], 'America/Halifax': [45, -63], 'Australia/Sydney': [-33, 148], 'Australia/Melbourne': [-37, 145], 'Australia/Brisbane': [-25, 147], 'Australia/Perth': [-30, 118], 'Australia/Adelaide': [-33, 137], 'Pacific/Auckland': [-41, 174.5] };
  function guessHome(date) {
    let tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
    if (ZONES[tz]) return { lat: ZONES[tz][0], lon: ZONES[tz][1] };
    const lon = clamp(-date.getTimezoneOffset() / 4, -180, 180);
    const lat = { Europe: 50, Asia: 30, Africa: 5, America: 38, Australia: -28, Pacific: -15, Atlantic: 40, Indian: -10, Antarctica: -75 }[tz.split('/')[0]];
    return { lat: lat === undefined ? 30 : lat, lon };
  }
  const ecef = (lat, lon) => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.sin(lat * RAD), -Math.cos(lat * RAD) * Math.sin(lon * RAD)];
  // how high the sun stands over a place, in degrees, and the next time it comes up there
  function sunAlt(date, home) { const s = subsolar(date); return 90 - Math.acos(clamp(dot(ecef(s.lat, s.lon), ecef(home.lat, home.lon)), -1, 1)) * DEG; }
  function nextSunrise(date, home) {
    let prev = sunAlt(date, home);
    for (let m = 2; m <= 48 * 60; m += 2) {
      const d = new Date(date.getTime() + m * 6e4), a = sunAlt(d, home);
      if (prev < -.83 && a >= -.83) return d;
      prev = a;
    }
    return null;
  }

  // ---- per viewing: turn the planet so the camera's ground track passes over home
  let rot = null, northR = [0, 1, 0], psi = 0, homeR = [1, 0, 0], roll = null, info = {};
  function camAxes(t) {
    const d = Math.exp(K.logd(t)), th = K.theta(t) * RAD;
    const c = lin(e1, Math.cos(th), e2, Math.sin(th)), w = lin(e1, Math.sin(th), e2, -Math.cos(th));
    const a = K.tilt(t) * Math.asin(Math.min(1, 1 / d));
    return { d, th, c, w, a, f: norm(lin(c, -Math.cos(a), w, Math.sin(a))) };
  }
  // How much of the sun clears the planet, seen from the camera's place on its path at time t.
  function sunClear(t) {
    const { d, c } = camAxes(clamp(t, 0, DUR)), P = mul(c, d), tca = -dot(P, sun);
    return tca > 0 ? ss(-.0006, .0012, len(add(P, mul(sun, tca))) - 1) : 1;
  }
  // On the way in, the camera is moving so fast that the sun is covered in a twentieth of a second. Let it sink
  // instead: it starts to dim half a second before it goes, and is never brighter than it really is. A sunrise is
  // slow already, and is left alone.
  function sunEase(t) {
    const now = sunClear(t);
    if (now <= 0) return 1;
    let m = 0;
    for (let k = 0; k <= 32; k++) m += sunClear(t + .5 * k / 32);
    return Math.min(1, ss(0, 1, m / 33) / now);
  }
  function setup(date, home) {
    const ssp = subsolar(date);
    const S = ecef(ssp.lat, ssp.lon), Vh = ecef(home.lat, home.lon);
    psi = Math.acos(clamp(dot(S, Vh), -1, 1));
    let T = sub(Vh, mul(S, dot(S, Vh)));
    if (len(T) < 1e-3) T = sub([0, 1, 0], mul(S, S[1]));
    T = norm(T);
    const B = cross(S, T);
    // planet axes = S*(e1.x) + T*(e2.x) + B*(e3.x); stored column-major for GLSL
    rot = new Float32Array(9);
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) rot[j * 3 + i] = S[i] * e1[j] + T[i] * e2[j] + B[i] * e3[j];
    northR = [rot[1], rot[4], rot[7]];
    homeR = lin(e1, Math.cos(psi), e2, Math.sin(psi));
    // roll: room-up in the room, radial-up while skimming the limb, north-up over the day side
    const n = DUR * 20 + 1, A = new Float64Array(n), Nn = new Float64Array(n);
    const wrap = (x) => x - TAU * Math.round(x / TAU);
    const ang = (U, f, uref, prev) => {
      const p = sub(U, mul(f, dot(U, f)));
      if (len(p) < .12) return prev;
      const a = Math.atan2(dot(p, e3), dot(p, uref));
      return prev + wrap(a - prev);
    };
    for (let i = 0; i < n; i++) {
      const { f } = camAxes(i / 20), uref = norm(cross(e3, f));
      A[i] = ang([0, 1, 0], f, uref, i ? A[i - 1] : 0);
      Nn[i] = ang(northR, f, uref, i ? Nn[i - 1] : 0);
    }
    const radOff = TAU * Math.round(A[24 * 20] / TAU);
    const nOff = TAU * Math.round((radOff - Nn[44 * 20]) / TAU);
    const rOff = TAU * Math.round((Nn[61 * 20] + nOff - A[61 * 20]) / TAU);
    const R = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / 20, base = t < 50 ? A[i] : A[i] + rOff;
      const wN = ss(36, 40, t) * (1 - ss(58, 64, t)), wR = ss(.4, .9, K.tilt(t));
      let r = base + (Nn[i] + nOff - base) * wN;
      R[i] = r + (radOff - r) * wR;
    }
    roll = (t) => { const x = clamp(t, 0, DUR) * 20, i = Math.min(Math.floor(x), n - 2); return R[i] + (R[i + 1] - R[i]) * (x - i); };
    // when does the camera pass closest to home?
    let best = 1e9, tHome = 45;
    for (let t = 23; t <= 57; t += .1) {
      const { c, d } = camAxes(t), a = Math.acos(clamp(dot(c, homeR), -1, 1));
      const seen = a < Math.acos(1 / d) - .12 ? a : a + 10;
      if (seen < best) { best = seen; tHome = t; }
    }
    // and when is home best placed in the frame? Not at that moment: the camera is above it then, looking ahead.
    let bestS = 1e9, tMark = -1;
    for (let t = 22.6; t <= 58; t += .1) {
      const h = state(t, 16 / 9, 540).home;
      if (!h.on || Math.abs(h.x) > .8 || Math.abs(h.y) > .74) continue;
      const sc = h.x * h.x + h.y * h.y + .5 * (1 - h.facing);
      if (sc < bestS) { bestS = sc; tMark = t; }
    }
    info = { date, home, ssp, psi: psi * DEG, tHome, tMark, day: psi * DEG < 90 };
    return info;
  }

  // ---- everything the renderer needs for one instant
  function state(t, aspect, resY, o) {
    o = o || {};
    t = clamp(t, 0, DUR);
    const ts = t + (o.sway || 0);          // the hands keep moving before the film starts and after it ends
    const sp = K.space(t);
    let { d, c, w, a, f } = camAxes(t);
    let P = mul(c, d);
    // a little life in the operator's hands while we are still in the room
    const hand = 1 - sp;
    const uref0 = norm(cross(e3, f));
    P = add(P, mul(lin(e3, Math.sin(ts * .23 + 1.1), uref0, .6 * Math.sin(ts * .17)), d * .012 * hand));
    // aim from where the hand has actually put the camera, so the mote does not shift in the frame when the tilt begins
    const cs = norm(P), ws = norm(sub(w, mul(cs, dot(w, cs))));
    f = norm(lin(cs, -Math.cos(a), ws, Math.sin(a)));
    const uref = norm(cross(e3, f)), ro = roll(t);
    let up = lin(uref, Math.cos(ro), e3, Math.sin(ro));
    let rt = norm(cross(f, up));
    f = norm(add(f, lin(rt, hand * (.0016 * Math.sin(ts * .71) + .0008 * Math.sin(ts * 1.93 + 1)), up, hand * (.0013 * Math.sin(ts * .89 + 2) + .0007 * Math.sin(ts * 2.3)))));
    rt = norm(cross(f, up)); up = cross(rt, f);
    const fov = K.fov(t) * RAD;
    const lens = 1 / Math.tan(fov / 2) * Math.min(1, aspect / 1.45);
    const tau = dustTime(t) + (o.tau0 || 0);
    const hero = where([0, 0, 0], HERO_R, tau);
    const camRel = mul(P, RP);
    const zh = len(camRel);
    const focus = zh + (.30 - zh) * Math.max(1 - ss(2.5, 7.5, t), ss(74.5, 79.6, t));
    const ap = K.ap(t);
    const heroCoc = ap * Math.abs(zh - focus) / zh * resY;
    const E = Math.exp(K.loge(t));
    // the sun through the lens
    const sz = dot(sun, f), dist = len(P);
    const sunScr = [dot(sun, rt) * lens / Math.max(sz, 1e-3), dot(sun, up) * lens / Math.max(sz, 1e-3), sz];
    const tca = -dot(P, sun);
    let sunCol = [1, 1, 1];
    if (tca > 0) {
      const ht = len(add(P, mul(sun, tca))) - 1;
      const col = Math.exp(-Math.max(ht, 0) / .002) * Math.sqrt(TAU * .002), hz = Math.exp(-Math.max(ht, 0) / .0006) * Math.sqrt(TAU * .0006);
      const v = ss(-.0006, .0012, ht);
      sunCol = [23.2 + 7, 54 + 20, 132 + 1].map((b) => v * Math.exp(-b * col - 121 * hz));
    }
    const off = Math.max(Math.abs(sunScr[0]) / aspect, Math.abs(sunScr[1])), sunDim = sunEase(t);
    const fl = (1 - ss(.9, 1.5, off)) * sp * (.25 + .75 * ss(1.2, 30, E)) * (sz > 0 ? 1 : 0);
    // home, on screen
    const hr = sub(homeR, P), hz2 = dot(hr, f);
    const facing = dot(homeR, sub(P, homeR)) / len(sub(P, homeR));
    const home = { x: dot(hr, rt) * lens / hz2 / aspect, y: dot(hr, up) * lens / hz2, facing, on: hz2 > 0 && facing > .12 };
    return {
      t, P, f, rt, up, lens, tau, hero, camRel, camRoom: add(hero, camRel), focus, ap, heroCoc, E, space: sp,
      dap: [0, 0, tau],
      px: 2 / (lens * resY), sunScr, sunCol: sunCol.map((x) => x * fl * sunDim), sunDim, home, dist,
    };
  }

  return { V, DUR, RP, K, sun, bx, by, e1, e2, e3, where, HERO_R, dustTime, subsolar, guessHome, sunAlt, nextSunrise, setup, state, curve, get rot() { return rot; }, get info() { return info; }, get north() { return northR; } };
})();
