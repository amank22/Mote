'use strict';
// All GLSL for the film. Units: inside planet() one unit is one planet radius; the room is in metres.
const SH = {};

SH.quad = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2. - 1., 0., 1.); }`;

// ---------------------------------------------------------------- the room, the air, the planet
SH.scene = `#version 300 es
precision highp float;
precision highp sampler2D;
out vec4 o;

uniform vec2 uRes;
uniform vec3 uRt, uUp, uFw;        // camera basis, room axes
uniform vec3 uCamP;                // camera position in planet radii, from the planet's centre
uniform vec3 uCamRoom;             // camera position in metres
uniform vec3 uSun;                 // direction to the sun, which is also where the beam comes from
uniform float uSunDim;             // the sun sinking, just before the planet covers it
uniform vec3 uBeamC, uBx, uBy;     // the window's beam: a point on its axis and two cross axes
uniform mat3 uRot;                 // room axes -> the planet's own axes
uniform float uLens, uPx, uExp, uRoom, uHeroVis, uTime, uFrame;
uniform vec3 uDap;                 // z: the dust's own clock, which sways the light
uniform float uGlow, uGlint;
uniform sampler2D uNoise, uDay, uClouds, uLights, uCoast, uElev;

const float PI = 3.14159265;
const float HR = .0020;            // Rayleigh scale height (radii); a little taller than life so the limb reads
const float HM = .0006;            // haze scale height
const float RA = 1.017;            // top of the air worth integrating
const float CH = .0016;            // cloud deck height
const vec3 BR = vec3(23.2, 54.0, 132.0);    // Rayleigh scattering per radius: vertical optical depth .046/.108/.264
const vec3 BO = vec3(7.0, 20.0, 1.0);       // ozone, riding the same column: the blue of twilight
const float BM = 110.;                      // haze
const float HAZE = .0011;                   // how much the room's air scatters

float noise(vec3 x){
  vec3 p = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
  vec2 uv = p.xy + vec2(37., 17.) * p.z + f.xy;
  vec2 rg = textureLod(uNoise, (uv + .5) / 256., 0.).rg;
  return mix(rg.x, rg.y, f.z);
}
float fbm3(vec3 p){ return .5 * noise(p) + .25 * noise(p * 2.03 + 7.1) + .125 * noise(p * 4.01 + 13.7); }

// ---- air
// Schuler's approximation to the Chapman function: the slant column of an exponential atmosphere.
float chap(float X, float h, float c){
  float q = sqrt(X + h);
  if (c >= 0.) return q / (q * c + 1.) * exp(-h);
  float x0 = max(sqrt(1. - c * c) * (X + h), X);
  return 2. * sqrt(x0) * exp(X - x0) - q / (1. - q * c) * exp(-h);
}
vec2 column(float h, float c){ return vec2(HR * chap(1. / HR, h / HR, c), HM * chap(1. / HM, h / HM, c)); }
float sunVis(float h, float c){ return c >= 0. ? 1. : smoothstep(.9992, 1.0014, (1. + h) * sqrt(1. - c * c)); }
vec3 extinct(vec2 col){ return exp(-(BR + BO) * col.x - BM * 1.1 * col.y); }

// ---- Earth
vec2 equi(vec3 e){ return vec2(atan(-e.z, e.x) * (.5 / PI) + .5, .5 - asin(clamp(e.y, -1., 1.)) / PI); }
float lodOf(sampler2D t, float fp){ return max(0., log2(fp * float(textureSize(t, 0).x) * (.5 / PI))); }

float cloudAt(vec3 e, float fp){
  float c = textureLod(uClouds, equi(e), lodOf(uClouds, fp)).r;   // stored as a square root
  c = smoothstep(.15, 1., c);
  float d = smoothstep(.0045, .0009, fp);
  if (d > 0.) c += (fbm3(e * 230.) - .44) * 1.1 * d * smoothstep(0., .2, c) * (1. - c);
  return clamp(c, 0., 1.);
}

vec3 earth(vec3 n, vec3 v, float fp, out float ca){
  vec3 e = uRot * n, s = uRot * uSun, ve = uRot * v;
  float ndl = dot(e, s);
  vec3 ts = s - e * ndl; float sl = max(length(ts), 1e-4); ts /= sl;
  vec2 uv = equi(e);

  // clouds: opacity from the map, relief from how fast they thicken toward the sun
  float c0 = cloudAt(e, fp);
  float dl = max(fp * 2.5, .0038);
  float g = .0046 * (cloudAt(normalize(e + ts * dl), fp) - c0) / dl;
  float nlc = (ndl - g * sl) / sqrt(1. + g * g);
  ca = 1. - exp(-3. * c0);
  vec3 amb = vec3(.17, .31, .58) * .105 * smoothstep(-.14, .3, ndl) + vec3(.00007, .00011, .00020);
  vec3 Tc = extinct(column(CH, ndl)) * sunVis(CH, ndl);
  vec3 Lc = mix(vec3(.80, .85, .92), vec3(.97), c0) * (Tc * max(nlc, 0.) * mix(.8, 1., c0) + amb * 1.35);
  // storms: thick cloud on the night side flickers from inside
  vec3 cp = e * 24., ci = floor(cp);
  vec2 hh = textureLod(uNoise, (ci.xy + vec2(37., 17.) * ci.z + .5) / 256., 0.).rg;
  float fph = fract(uTime * (.09 + .21 * hh.y) + hh.x * 31.);
  float fl = step(.78, hh.x) * smoothstep(0., .01, fph) * smoothstep(.09, .02, fph) * (.55 + .45 * sin(fph * 520.));
  vec3 fd = fract(cp) - .5 - .5 * (vec3(hh, hh.x * 7.) - floor(vec3(hh, hh.x * 7.)) - .5);
  Lc += vec3(.55, .66, 1.) * fl * exp(-dot(fd, fd) * 22.) * smoothstep(.3, .7, c0) * smoothstep(-.02, -.2, ndl) * .03;

  // ground
  vec3 alb = pow(textureLod(uDay, uv, lodOf(uDay, fp)).rgb, vec3(2.2));
  float aa = clamp(fp * float(textureSize(uCoast, 0).x) * (.5 / PI) / 12., .012, .5);
  float land = smoothstep(.5 - aa, .5 + aa, textureLod(uCoast, uv, lodOf(uCoast, fp)).r);
  float le = lodOf(uElev, fp), de = 1.2 / 2048., cl = max(sqrt(1. - e.y * e.y), .06);
  float h0 = textureLod(uElev, uv, le).r;
  float hE = textureLod(uElev, uv + vec2(de / cl, 0.), le).r, hN = textureLod(uElev, uv - vec2(0., 2. * de), le).r;
  vec3 east = normalize(cross(vec3(0., 1., 0.), e)), north = cross(e, east);
  vec3 nb = normalize(e - land * .024 * ((hE - h0) * east + (hN - h0) * north) / (2. * PI * de));
  float lam = max(dot(nb, s), 0.) * smoothstep(-.03, .06, ndl);
  vec3 Tg = extinct(column(0., ndl)) * sunVis(0., ndl);
  float sh = ndl > 0. ? cloudAt(normalize(e + ts * (CH * sl / max(ndl, .09))), fp) : 0.;
  float lit = 1. - .85 * smoothstep(.04, .65, sh);
  vec3 sea = mix(vec3(.0045, .019, .050), alb * .5, .5);
  vec3 Lg = mix(sea, alb * 1.05, land) * (Tg * lam * lit + amb);

  // the sun's track on the water
  vec3 hv = normalize(s + ve);
  float ndh = max(dot(e, hv), 0.), ndv = max(dot(e, ve), .02), nl = max(ndl, 0.);
  float al = .16 + .10 * noise(e * 21.), a2 = al * al;
  float dd = ndh * ndh * (a2 - 1.) + 1.;
  float D = a2 / (PI * dd * dd);
  float F = .02 + .98 * pow(1. - max(dot(hv, ve), 0.), 5.);
  float Vs = .5 / (nl * sqrt(ndv * ndv * (1. - a2) + a2) + ndv * sqrt(nl * nl * (1. - a2) + a2) + 1e-4);
  Lg += Tg * (1. - land) * lit * PI * D * F * Vs * nl;

  // cities
  float li = textureLod(uLights, uv, lodOf(uLights, fp)).r;
  float grain = mix(1., .3 + 2.6 * noise(e * 2300.) * noise(e * 5200. + 9.), smoothstep(.0014, .0003, fp));
  Lg += mix(vec3(1., .64, .30), vec3(1., .84, .62), li) * li * li * grain * .085 * smoothstep(.03, -.15, ndl);
  return mix(Lg, Lc, ca);
}

const vec3 SUN = vec3(1., .96, .90) * 2.4e4;

vec3 planet(vec3 ro, vec3 rd, float dither){
  // Far away the planet is smaller than a pixel. Draw it 1.6 px across and dimmer, so it never flickers.
  float infl = max(1., 1.6 * uPx / asin(min(1. / length(ro), 1.)));
  ro /= infl;
  float gain = uGlint / (infl * infl);        // from across the room it glints like the rest of the dust
  float b = dot(ro, rd);
  vec3 m = ro - rd * b;                 // closest point of the ray to the centre: stable at any distance
  float q2 = dot(m, m);
  float mu = dot(rd, uSun);
  float sunA = mu > 0. ? asin(min(length(cross(rd, uSun)), 1.)) : PI;
  vec3 disc = SUN * uSunDim * smoothstep(.00465 + uPx, .00465 - uPx, sunA) * (1. - .45 * smoothstep(0., .00465, sunA));
  if (q2 > RA * RA || (b > 0. && dot(ro, ro) > RA * RA)) return disc * gain;
  float sA = sqrt(RA * RA - q2);
  float t0 = max(-b - sA, 0.), t1 = -b + sA;
  bool hit = q2 < 1. && b < 0.;
  float tg = hit ? -b - sqrt(1. - q2) : 0.;
  if (hit) t1 = tg;

  const int NS = 20;
  float ds = (t1 - t0) / float(NS);
  float pr = (3. / (16. * PI)) * (1. + mu * mu);
  float pm = (3. / (8. * PI)) * (.4224 * (1. + mu * mu)) / (2.5776 * pow(1.5776 - 1.52 * mu, 1.5));
  vec2 od = vec2(0.); vec3 I = vec3(0.);
  for (int i = 0; i < NS; i++){
    vec3 p = ro + rd * (t0 + (float(i) + dither) * ds);
    float r = length(p), h = max(r - 1., 0.);
    vec2 dn = exp(-h / vec2(HR, HM)) * ds;
    float c = dot(p, uSun) / r;
    float vis = sunVis(h, c);
    if (vis > 0.) I += vis * extinct(column(h, c) + od + .5 * dn) * (BR * pr * dn.x * 1.3 + BM * pm * dn.y);
    od += dn;
  }
  I *= PI;
  vec3 T = extinct(od);
  vec3 col;
  if (hit){
    vec3 n = normalize(ro + rd * tg);
    float fp = uPx * tg / max(dot(n, -rd), .12);
    float ca;
    vec3 L = earth(n, -rd, fp, ca);
    col = L * mix(T, pow(T, vec3(.45)), ca) + I * mix(1., .55, ca);
  } else col = I + T * disc;
  // airglow: a shell of faint green light some ninety kilometres up, only ever seen edge-on
  float glow = sqrt(max(1.0158 * 1.0158 - q2, 0.)) - sqrt(max(1.0140 * 1.0140 - q2, 0.));
  col += vec3(.42, 1., .30) * glow * .019 * (hit ? vec3(1.) : 1. + T) * uGlow;
  return col * gain;
}

// ---- the room, far out of focus behind the dust
float sbox(float x, float w, float s){ return smoothstep(-w - s, -w + s, x) * (1. - smoothstep(w - s, w + s, x)); }
float beam(vec3 p){
  // The light comes through a gap and through leaves: a band of thin sheets that sway, seen almost edge-on.
  // uBeamC rides with the mote, so one sheet always holds it.
  vec3 d = p - uBeamC; float a = dot(d, uBx), b = dot(d, uBy), t = uDap.z;
  float w1 = 1.9 * (sin(a * 7. + .31 * t) - sin(.31 * t));
  float w2 = 1.3 * (sin(a * 13. - .23 * t + 2.) - sin(2. - .23 * t));
  float s1 = .5 + .5 * cos(b * 290. + w1), s2 = .5 + .5 * cos(b * 113. + w2);
  float sheets = smoothstep(.12, .88, s1) * (.3 + .7 * s2);
  return sbox(b + .010, .046, .014) * sbox(a, .30, .07) * (.05 + .95 * sheets);
}
vec3 room(vec3 rd, float dither){
  vec3 oc = uCamRoom - uBeamC;
  vec2 o2 = vec2(dot(oc, uBx), dot(oc, uBy)), d2 = vec2(dot(rd, uBx), dot(rd, uBy));
  vec2 inv = vec2(d2.x < 0. ? -1. : 1., d2.y < 0. ? -1. : 1.) / max(abs(d2), vec2(1e-5));
  vec2 ta = (vec2(-.39, -.074) - o2) * inv, tb = (vec2(.39, .054) - o2) * inv;
  float t0 = max(max(min(ta.x, tb.x), min(ta.y, tb.y)), 0.), t1 = min(min(max(ta.x, tb.x), max(ta.y, tb.y)), 3.2);
  float acc = 0.;
  if (t1 > t0){
    float ds = (t1 - t0) / 20.;
    for (int i = 0; i < 20; i++){
      vec3 p = uCamRoom + rd * (t0 + (float(i) + dither) * ds);
      acc += beam(p) * (.4 + 1.2 * noise(p * 6. + vec3(0., uDap.z * .04, 0.)));
    }
    acc *= ds;
  }
  float mu = dot(rd, uSun);
  float ph = .64 / (4. * PI * pow(1.36 - 1.2 * mu, 1.5));
  vec3 col = vec3(1., .76, .48) * acc * ph * PI * HAZE;
  col += vec3(.000010, .000010, .000013);
  col += vec3(.00015, .00010, .00006) * pow(max(mu, 0.), 6.);
  col += vec3(.00004, .000026, .000014) * pow(max(dot(rd, normalize(vec3(.5, -.75, -.4))), 0.), 3.);
  col += vec3(.000012, .000018, .000030) * pow(max(dot(rd, normalize(vec3(-.8, .1, -.5))), 0.), 2.);
  return col;
}

void main(){
  vec2 q = (gl_FragCoord.xy * 2. - uRes) / uRes.y;
  vec3 rd = normalize(uFw * uLens + uRt * q.x + uUp * q.y);
  float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy + mod(uFrame, 64.) * vec2(5.588, 3.412), vec2(.06711056, .00583715))));
  vec3 col = vec3(0.);
  if (uRoom > .001) col += room(rd, dither) * uRoom;
  if (uHeroVis > .001) col += planet(uCamP, rd, dither) * uHeroVis;
  o = vec4(min(col * uExp, vec3(3000.)), 1.);
}`;

// ---------------------------------------------------------------- dust, which is also the stars
SH.moteV = `#version 300 es
precision highp float;
layout(location = 0) in vec4 aPos;    // xyz: rest position in the room (m), w: radius (m)
layout(location = 1) in vec4 aRnd;
uniform vec3 uHero, uCamRel, uRt, uUp, uFw, uSun, uBeamC, uBx, uBy, uDap;
uniform float uTau, uLens, uAspect, uResY, uFocus, uAp, uSpace, uExp, uRp, uHeroMote, uGlint;
out vec2 vq; out vec3 vCol; out float vR; out vec2 vS;
const vec3 BOX = vec3(1.3);
float sbox(float x, float w, float s){ return smoothstep(-w - s, -w + s, x) * (1. - smoothstep(w - s, w + s, x)); }
float beam(vec3 p){
  // The light comes through a gap and through leaves: a band of thin sheets that sway, seen almost edge-on.
  // uBeamC rides with the mote, so one sheet always holds it.
  vec3 d = p - uBeamC; float a = dot(d, uBx), b = dot(d, uBy), t = uDap.z;
  float w1 = 1.9 * (sin(a * 7. + .31 * t) - sin(.31 * t));
  float w2 = 1.3 * (sin(a * 13. - .23 * t + 2.) - sin(2. - .23 * t));
  float s1 = .5 + .5 * cos(b * 290. + w1), s2 = .5 + .5 * cos(b * 113. + w2);
  float sheets = smoothstep(.12, .88, s1) * (.3 + .7 * s2);
  return sbox(b + .010, .046, .014) * sbox(a, .30, .07) * (.05 + .95 * sheets);
}
vec3 where(vec3 base, vec4 r, float tau){
  vec3 p = base + vec3(.0034, -.0021, .0015) * tau;
  p += .012 * sin(tau * (.25 + .4 * r.xyz) + r.yzw * 6.2832) + .004 * sin(tau * (1.1 + 1.7 * r.zxy) + r.wxy * 6.2832);
  return mod(p + BOX * .5, BOX) - BOX * .5;
}
void main(){
  vec2 corner = vec2(gl_VertexID & 1, (gl_VertexID >> 1) & 1) * 2. - 1.;
  vec3 P = where(aPos.xyz, aRnd, uTau);
  vec3 rel = (P - uHero) - uCamRel;
  float z = dot(rel, uFw);
  bool hero = gl_InstanceID == 0;
  float pxr = uResY * .5;
  vec2 s = vec2(dot(rel, uRt), dot(rel, uUp)) * uLens / max(z, 1e-6);
  float rho = aPos.w * uLens / max(z, 1e-6) * pxr;
  float coc = uAp * abs(z - uFocus) / max(z, 1e-6) * uResY;
  float R = min(sqrt(coc * coc + rho * rho + .72), uResY * .2);
  // in the room: a sunlit speck. in space: a star, whose brightness no longer depends on the beam.
  float glint = step(.62, aRnd.w) * 5. * pow(max(sin(uTau * (1.3 + 4. * aRnd.x) + aRnd.y * 40.), 0.), 24.);
  float lum = (.9 + 4.5 * aRnd.z * aRnd.z);
  float fRoom = 3. * lum * rho * rho * (beam(P) + .0025) * (1. + glint);
  float u = fract(aRnd.x * 7.13 + aRnd.w * 3.71);
  float fStar = .00026 / pow(u + .0004, .92);
  float flux = mix(fRoom, fStar, uSpace);
  vec3 tint = mix(mix(vec3(1., .72, .40), vec3(1., .92, .76), aRnd.y), mix(vec3(1., .80, .62), vec3(.72, .83, 1.), smoothstep(.15, .85, aRnd.y)), uSpace);
  if (hero){ flux = .11 * rho * rho * uHeroMote * uGlint; tint = vec3(.62, .78, 1.); }
  float I = flux / pow(R * R, mix(1., .66, uSpace)) * uExp;
  I = min(I, mix(80., 1.1, smoothstep(3., 12., R)) * mix(1., .55, smoothstep(16., 50., R)));   // a big soft disc stays translucent
  // hidden behind the planet?
  vec3 pc = -uCamRel; float lr = length(rel); vec3 dr = rel / max(lr, 1e-9);
  float tca = dot(pc, dr);
  float occ = (tca > 0. && lr > tca && !hero) ? smoothstep(uRp, uRp * 1.011, sqrt(max(dot(pc, pc) - tca * tca, 0.))) : 1.;
  I *= occ;
  float ext = R + 1.5;
  vq = corner * ext / R; vR = R; vS = s; vCol = tint * I;
  bool cull = z < .0025 || I < .0015 || abs(s.x) > uAspect + ext / pxr || abs(s.y) > 1. + ext / pxr;
  gl_Position = cull ? vec4(2., 2., 2., 1.) : vec4((s + corner * ext / pxr) * vec2(1. / uAspect, 1.), 0., 1.);
}`;

SH.moteF = `#version 300 es
precision highp float;
in vec2 vq; in vec3 vCol; in float vR; in vec2 vS;
out vec4 o;
void main(){
  float r = length(vq);
  // sharp: a soft point. blurred: a disc with a faint bright edge, squeezed toward the frame's corners.
  float pt = exp(-r * r * 1.9) * 1.9;
  float disc = smoothstep(1., 1. - 1.6 / vR, r) * (.78 + .42 * smoothstep(.55, 1., r));
  float cat = smoothstep(1.02, 1.02 - 2. / vR, length(vq + vS * .34));
  float a = mix(pt, disc * mix(1., cat, smoothstep(6., 16., vR)), smoothstep(1.4, 3.5, vR));
  o = vec4(vCol * a / 3.14159, 1.);
}`;

// ---------------------------------------------------------------- lens
SH.down = `#version 300 es
precision highp float;
uniform sampler2D uTex; uniform vec2 uTexel, uInv; uniform float uClamp;
out vec4 o;
void main(){
  vec2 uv = gl_FragCoord.xy * uInv;
  vec3 s = texture(uTex, uv).rgb * 4.;
  s += texture(uTex, uv + uTexel * vec2(-1., -1.)).rgb + texture(uTex, uv + uTexel * vec2(1., -1.)).rgb;
  s += texture(uTex, uv + uTexel * vec2(-1., 1.)).rgb + texture(uTex, uv + uTexel * vec2(1., 1.)).rgb;
  s *= .125;
  if (uClamp > 0.){ float l = max(s.r, max(s.g, s.b)); s *= min(1., uClamp / max(l, 1e-4)); }
  o = vec4(s, 1.);
}`;

SH.up = `#version 300 es
precision highp float;
uniform sampler2D uTex, uBase; uniform vec2 uTexel, uInv; uniform float uWeight;
out vec4 o;
void main(){
  vec2 uv = gl_FragCoord.xy * uInv, t = uTexel;
  vec3 s = texture(uTex, uv).rgb * 4.;
  s += (texture(uTex, uv + t * vec2(-1., 0.)).rgb + texture(uTex, uv + t * vec2(1., 0.)).rgb + texture(uTex, uv + t * vec2(0., -1.)).rgb + texture(uTex, uv + t * vec2(0., 1.)).rgb) * 2.;
  s += texture(uTex, uv + t * vec2(-1., -1.)).rgb + texture(uTex, uv + t * vec2(1., -1.)).rgb + texture(uTex, uv + t * vec2(-1., 1.)).rgb + texture(uTex, uv + t * vec2(1., 1.)).rgb;
  o = vec4(texture(uBase, uv).rgb + s * (uWeight / 16.), 1.);
}`;

SH.post = `#version 300 es
precision highp float;
uniform sampler2D uScene, uBloom;
uniform vec2 uRes;
uniform float uTime, uFade, uBloomK;
uniform vec3 uSunScr;      // sun on screen (x scaled by aspect), z > 0 when in front of the lens
uniform vec3 uSunCol;      // what is left of its light after the air
out vec4 o;
float hash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 flare(vec2 q){
  vec2 d = q - uSunScr.xy; float r = length(d) + 1e-4;
  float an = atan(d.y, d.x);
  vec3 c = vec3(0.);
  c += vec3(1., .93, .84) * .014 / (r * r + .0009);                          // glare
  c += vec3(1., .86, .70) * .008 / (r + .05);                                // veil
  float s6 = pow(abs(cos(an * 3. + .35)), 150.), s6b = pow(abs(cos(an * 3. + 1.4)), 260.);
  float fall = exp(-r * 1.5) / (r * r * .8 + r * .10 + .002);
  c += vec3(1., .95, .88) * (s6 * .012 + s6b * .004) * fall * (.8 + .2 * sin(r * 70. + an * 5.));   // blades of the iris
  c += vec3(.35, .55, 1.) * .008 * exp(-abs(d.y) * 120.) / (abs(d.x) * 1.6 + .06);   // the streak a cine lens leaves
  // ghosts, strung along the line through the centre of the frame
  vec2 ax = -uSunScr.xy;
  for (int i = 0; i < 5; i++){
    float k = float(i) * .42 - .28, sz = .035 + .05 * fract(float(i) * .618 + .2);
    float g = smoothstep(sz, sz * .72, length(q - ax * k)) * (.6 + .4 * smoothstep(sz * .5, sz, length(q - ax * k)));
    c += g * mix(vec3(.25, .65, .55), vec3(.95, .55, .25), fract(float(i) * .37)) * .012;
  }
  float halo = length(q - ax * .9);
  c += vec3(.5, .35, .8) * .006 * smoothstep(.02, 0., abs(halo - .52));
  return c * uSunCol * step(0., uSunScr.z);
}
void main(){
  vec2 uv = gl_FragCoord.xy / uRes, c = uv - .5;
  vec2 q = (gl_FragCoord.xy * 2. - uRes) / uRes.y;
  float r2 = dot(q, q);
  vec2 ca = c * r2 * .0007;
  vec3 col = vec3(texture(uScene, uv + ca).r, texture(uScene, uv).g, texture(uScene, uv - ca).b);
  vec3 bl = texture(uBloom, uv).rgb;
  col += bl * uBloomK;
  col += flare(q);
  col *= 1. / pow(1. + r2 * .16, 2.);                       // natural falloff of a lens
  float l = dot(col, vec3(.2126, .7152, .0722));
  col = mix(col, vec3(l), smoothstep(3., 60., l) * .7);     // the brightest things burn to white
  col = (col * (2.51 * col + .03)) / (col * (2.43 * col + .59) + .14);
  col = pow(clamp(col, 0., 1.), vec3(1. / 2.2));
  col = mix(col, col * col * (3. - 2. * col), .12);
  col *= vec3(1.0, .995, 1.012);
  float n = hash(gl_FragCoord.xy + fract(uTime * 7.3) * 311.) - .5;
  col += n * (.030 - .016 * dot(col, vec3(.33)));
  o = vec4(col * uFade, 1.);
}`;
