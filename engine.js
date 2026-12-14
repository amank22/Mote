'use strict';
// WebGL 2 renderer: scene pass, dust pass, bloom chain, lens pass.
const ENGINE = (() => {
  const canvas = document.getElementById('c');
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
  if (!gl) return { ok: false, why: 'This film needs WebGL 2.' };
  const hdr = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  gl.getExtension('OES_texture_float_linear');
  const coarse = matchMedia('(pointer: coarse)').matches;

  function program(vs, fs, name) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(name + ': ' + gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(name + ': ' + gl.getProgramInfoLog(p));
    const u = {};
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
      const nm = gl.getActiveUniform(p, i).name.replace('[0]', '');
      u[nm] = gl.getUniformLocation(p, nm);
    }
    return { p, u };
  }
  let P;
  try {
    P = {
      scene: program(SH.quad, SH.scene, 'scene'), mote: program(SH.moteV, SH.moteF, 'mote'),
      down: program(SH.quad, SH.down, 'down'), up: program(SH.quad, SH.up, 'up'), post: program(SH.quad, SH.post, 'post'),
    };
  } catch (e) { console.error(e); return { ok: false, why: 'The shaders did not compile on this device.', error: String(e) }; }

  // ---- textures
  function tex(unit, w, h, internal, format, type, data, mips, wrapS) {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (data && data.width) gl.texImage2D(gl.TEXTURE_2D, 0, internal, format, type, data);
    else gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapS || gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (mips) gl.generateMipmap(gl.TEXTURE_2D);
    return t;
  }
  // unit 0: noise. R is white noise; G is the same field shifted by (37,17), which makes one fetch a 3D lattice.
  {
    const n = 256, r = new Uint8Array(n * n), d = new Uint8Array(n * n * 2);
    let s = 1234567;
    for (let i = 0; i < n * n; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; r[i] = s >>> 24; }
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { d[(y * n + x) * 2] = r[y * n + x]; d[(y * n + x) * 2 + 1] = r[((y + 17) & 255) * n + ((x + 37) & 255)]; }
    tex(0, n, n, gl.RG8, gl.RG, gl.UNSIGNED_BYTE, d, false, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  }
  // units 1..5: the maps. One grey pixel each until the real ones arrive.
  const MAPS = [['day', gl.RGB8, gl.RGB], ['clouds', gl.R8, gl.RED], ['lights', gl.R8, gl.RED], ['coast', gl.R8, gl.RED], ['elev', gl.R8, gl.RED]];
  MAPS.forEach((m, i) => tex(1 + i, 1, 1, m[1], m[2], gl.UNSIGNED_BYTE, new Uint8Array(m[2] === gl.RGB ? [20, 40, 80] : [i === 3 ? 0 : 0])));
  const maxTex = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), coarse ? 2048 : 4096);
  function loadMaps(onProgress) {
    let done = 0;
    return Promise.all(MAPS.map((m, i) => new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => {
        let src = im;
        if (im.width > maxTex) { const cv = document.createElement('canvas'); cv.width = maxTex; cv.height = maxTex / 2; cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height); src = cv; }
        tex(1 + i, 0, 0, m[1], m[2], gl.UNSIGNED_BYTE, src, true, gl.REPEAT);
        onProgress && onProgress(++done / MAPS.length);
        res();
      };
      im.onerror = () => rej(Error('map ' + m[0]));
      im.src = 'maps/' + m[0] + (m[0] === 'coast' ? '.png' : '.jpg');
    })));
  }

  // ---- dust
  const NM = coarse ? 60000 : 110000;
  const motes = new Float32Array(NM * 8);
  {
    let s = 987654321;
    const rnd = () => { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    for (let i = 0; i < NM; i++) {
      let p = [(rnd() - .5) * 1.3, (rnd() - .5) * 1.3, (rnd() - .5) * 1.3];
      const l = Math.hypot(p[0], p[1], p[2]);
      if (l < .035) p = p.map((x) => x * .035 / Math.max(l, 1e-4));
      const u = rnd();
      motes.set([p[0], p[1], p[2], 9e-6 * (1 + 5.5 * u * u * u), rnd(), rnd(), rnd(), rnd()], i * 8);
    }
    motes.set([0, 0, 0, FILM.RP, ...FILM.HERO_R], 0);
  }
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, motes, gl.STATIC_DRAW);
  for (let i = 0; i < 2; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16); gl.vertexAttribDivisor(i, 1); }
  gl.bindVertexArray(null);

  // ---- targets
  const NB = 7;
  let W = 0, H = 0, scene = null, down = [], up = [], scale = coarse ? .6 : .85;
  function target(w, h) {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + 7); gl.bindTexture(gl.TEXTURE_2D, t);
    if (hdr) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { t, f, w, h };
  }
  function free(x) { if (x) { gl.deleteTexture(x.t); gl.deleteFramebuffer(x.f); } }
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let cw = Math.round(canvas.clientWidth * dpr), ch = Math.round(canvas.clientHeight * dpr);
    const cap = 2560 / Math.max(cw, 1);
    if (cap < 1) { cw = Math.round(cw * cap); ch = Math.round(ch * cap); }
    cw = Math.max(cw, 2); ch = Math.max(ch, 2);
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    let k = scale * Math.min(1, 1200 / ch);
    const w = Math.max(16, Math.round(cw * k)), h = Math.max(16, Math.round(ch * k));
    if (w === W && h === H) return;
    W = w; H = h;
    free(scene); down.forEach(free); up.forEach(free);
    scene = target(W, H); down = []; up = [];
    for (let i = 0; i < NB; i++) {
      const a = Math.max(2, W >> (i + 1)), b = Math.max(2, H >> (i + 1));
      down.push(target(a, b)); up.push(target(a, b));
    }
  }

  let frame = 0;
  function draw(st, opt) {
    opt = opt || {};
    resize();
    frame++;
    const aspect = W / H, glint = 1 + 17 * FILM.V.ss(300, 2500, st.dist);
    // The mote is drawn as a speck of dust while it is out of focus or smaller than a pixel, and as a planet after that.
    const rhoPx = Math.asin(Math.min(1, 1 / st.dist)) * st.lens * H / 2;
    const asMote = Math.max(FILM.V.ss(1, 3, st.heroCoc), 1 - FILM.V.ss(1.0, 2.2, rhoPx));
    // scene
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.f); gl.viewport(0, 0, W, H); gl.disable(gl.BLEND);
    let u = P.scene.u; gl.useProgram(P.scene.p);
    gl.uniform2f(u.uRes, W, H);
    gl.uniform3fv(u.uRt, st.rt); gl.uniform3fv(u.uUp, st.up); gl.uniform3fv(u.uFw, st.f);
    gl.uniform3fv(u.uCamP, st.P); gl.uniform3fv(u.uCamRoom, st.camRoom); gl.uniform3fv(u.uSun, FILM.sun);
    gl.uniform3fv(u.uBeamC, st.hero); gl.uniform3fv(u.uBx, FILM.bx); gl.uniform3fv(u.uBy, FILM.by);
    gl.uniformMatrix3fv(u.uRot, false, FILM.rot);
    gl.uniform1f(u.uLens, st.lens); gl.uniform1f(u.uPx, 2 / (st.lens * H)); gl.uniform1f(u.uExp, st.E);
    gl.uniform1f(u.uRoom, 1 - st.space); gl.uniform1f(u.uHeroVis, 1 - asMote);
    gl.uniform1f(u.uTime, st.t); gl.uniform1f(u.uFrame, frame);
    gl.uniform3fv(u.uDap, st.dap); gl.uniform1f(u.uGlow, 1 - FILM.V.ss(1.7, 3, st.dist)); gl.uniform1f(u.uGlint, glint);
    gl.uniform1f(u.uSunDim, st.sunDim === undefined ? 1 : st.sunDim);
    ['uNoise', 'uDay', 'uClouds', 'uLights', 'uCoast', 'uElev'].forEach((n, i) => gl.uniform1i(u[n], i));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // dust
    u = P.mote.u; gl.useProgram(P.mote.p);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    gl.uniform3fv(u.uHero, st.hero); gl.uniform3fv(u.uCamRel, st.camRel);
    gl.uniform3fv(u.uRt, st.rt); gl.uniform3fv(u.uUp, st.up); gl.uniform3fv(u.uFw, st.f); gl.uniform3fv(u.uSun, FILM.sun);
    gl.uniform3fv(u.uBeamC, st.hero); gl.uniform3fv(u.uBx, FILM.bx); gl.uniform3fv(u.uBy, FILM.by);
    gl.uniform1f(u.uTau, st.tau); gl.uniform1f(u.uLens, st.lens); gl.uniform1f(u.uAspect, aspect); gl.uniform1f(u.uResY, H);
    gl.uniform1f(u.uFocus, st.focus); gl.uniform1f(u.uAp, st.ap); gl.uniform1f(u.uSpace, st.space); gl.uniform1f(u.uExp, st.E);
    gl.uniform1f(u.uRp, FILM.RP); gl.uniform1f(u.uHeroMote, asMote);
    gl.uniform3fv(u.uDap, st.dap); gl.uniform1f(u.uGlint, glint);
    gl.bindVertexArray(vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, NM);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    // bloom
    gl.useProgram(P.down.p); u = P.down.u; gl.uniform1i(u.uTex, 7); gl.activeTexture(gl.TEXTURE0 + 7);
    let src = scene;
    for (let i = 0; i < NB; i++) {
      const dst = down[i];
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.f); gl.viewport(0, 0, dst.w, dst.h);
      gl.bindTexture(gl.TEXTURE_2D, src.t);
      gl.uniform2f(u.uTexel, 1 / src.w, 1 / src.h); gl.uniform2f(u.uInv, 1 / dst.w, 1 / dst.h); gl.uniform1f(u.uClamp, i === 0 ? 24 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      src = dst;
    }
    gl.useProgram(P.up.p); u = P.up.u; gl.uniform1i(u.uTex, 7); gl.uniform1i(u.uBase, 6);
    src = down[NB - 1];
    for (let i = NB - 2; i >= 0; i--) {
      const dst = up[i];
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.f); gl.viewport(0, 0, dst.w, dst.h);
      gl.activeTexture(gl.TEXTURE0 + 6); gl.bindTexture(gl.TEXTURE_2D, down[i].t);
      gl.activeTexture(gl.TEXTURE0 + 7); gl.bindTexture(gl.TEXTURE_2D, src.t);
      gl.uniform2f(u.uTexel, 1 / src.w, 1 / src.h); gl.uniform2f(u.uInv, 1 / dst.w, 1 / dst.h); gl.uniform1f(u.uWeight, 1.12);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      src = dst;
    }
    // lens
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(P.post.p); u = P.post.u;
    gl.activeTexture(gl.TEXTURE0 + 6); gl.bindTexture(gl.TEXTURE_2D, scene.t);
    gl.activeTexture(gl.TEXTURE0 + 7); gl.bindTexture(gl.TEXTURE_2D, up[0].t);
    gl.uniform1i(u.uScene, 6); gl.uniform1i(u.uBloom, 7);
    gl.uniform2f(u.uRes, canvas.width, canvas.height); gl.uniform1f(u.uTime, st.t + frame * .013);
    gl.uniform1f(u.uFade, opt.fade === undefined ? 1 : opt.fade); gl.uniform1f(u.uBloomK, .04);
    gl.uniform3f(u.uSunScr, st.sunScr[0], st.sunScr[1], st.sunScr[2]); gl.uniform3fv(u.uSunCol, st.sunCol);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  return {
    ok: true, gl, canvas, draw, loadMaps, NM, hdr, coarse,
    get size() { return [W, H]; }, get aspect() { resize(); return W / H; }, get resY() { resize(); return H; },
    get scale() { return scale; }, set scale(v) { scale = v; },
  };
})();
