// Records the film frame by frame from the page itself (same shaders, same camera, same words),
// ready to be encoded into a video. Nothing here is special-cased: the page is asked for each frame in turn.
//
//   npm i playwright                      (once; then: npx playwright install chromium)
//   python3 -m http.server 8000           (in the repository root, in another terminal)
//   node tools/record.js --out frames --date 2026-12-14T14:30:00Z --lat 22.5 --lon 79
//   node tools/score-wav.js score.wav
//   ffmpeg -framerate 30 -i frames/f%05d.png -i score.wav \
//          -vf "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p" -colorspace bt709 -color_primaries bt709 -color_trc bt709 \
//          -c:v libx264 -crf 18 -preset slow -c:a aac -b:a 256k -movflags +faststart mote.mp4
//
// Options
//   --out DIR        where the PNG frames go (default: frames). Frames already there are kept, so a run can be resumed.
//   --date ISO       the minute the Earth is lit for (default: now)
//   --lat N --lon N  the place the shot flies over (default: 50, 8)
//   --size WxH       frame size (default: 1920x1080)
//   --fps N          frames per second (default: 30)
//   --len S          length in seconds; the film is 80 s, the rest is dust and the last line (default: 83.6)
//   --url URL        where the page is served (default: http://localhost:8000/)
//   --part k/K       render only frames whose number is k modulo K, to share the work between K processes
//   --gpu            let the browser use the machine's GPU instead of software rendering
'use strict';
const { chromium } = require('playwright');
const fs = require('fs');

const arg = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) continue;
  const next = process.argv[i + 1];
  arg[a.slice(2)] = next === undefined || next.startsWith('--') ? true : process.argv[++i];
}
const out = arg.out || 'frames', fps = Number(arg.fps || 30), LEN = Number(arg.len || 83.6);
const [W, H] = String(arg.size || '1920x1080').split('x').map(Number);
const [k, K] = String(arg.part || '0/1').split('/').map(Number);
const cfg = {
  date: arg.date ? new Date(arg.date).toISOString() : new Date().toISOString(),
  home: { lat: Number(arg.lat === undefined ? 50 : arg.lat), lon: Number(arg.lon === undefined ? 8 : arg.lon) },
  fadeOut0: LEN - 2.3, fadeOut1: LEN - .25,
};
const software = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ args: arg.gpu ? ['--ignore-gpu-blocklist'] : software });
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log('page error:', e.message));
  // the recorder asks for every frame itself, so the page's own loop must never run
  await page.addInitScript(() => { window.requestAnimationFrame = () => 0; });
  await page.goto(arg.url || 'http://localhost:8000/');
  await page.waitForFunction(() => window.__mote && window.__mote.ready, null, { timeout: 120000 });
  await page.evaluate(() => document.fonts.ready);

  const stamp = await page.evaluate(({ cfg, H }) => {
    const M = window.__mote, $ = (id) => document.getElementById(id);
    M.set(new Date(cfg.date), cfg.home);
    ENGINE.scale = 1;
    $('say').textContent = 'Earth, lit as it was at this minute.';
    const css = document.createElement('style');
    css.textContent = '#bar,#home,.premise,#card .row,#closing .after{display:none!important}' +
      '.col,.col.show,.col.gone{transition:none!important;visibility:visible!important}' +
      // a video is mostly watched small, in a feed, so the words are set larger than on the page
      `h1{font-size:${Math.round(H * .176)}px}` +
      `#meta{bottom:${Math.round(H * .118)}px} #meta .say{font-size:${Math.round(H * .046)}px;margin-bottom:${Math.round(H * .013)}px}` +
      `.label{font-size:${Math.round(H * .0195)}px;color:rgba(239,228,208,.8)}` +
      `blockquote{font-size:${Math.round(H * .078)}px} blockquote + .label{margin-top:${Math.round(H * .004)}px}`;
    document.head.appendChild(css);
    const ss = FILM.V.ss, DUR = FILM.DUR;
    const win = (t, a, b, i, o) => ss(a, a + i, t) * (1 - ss(b - o, b, t));
    window.__frame = (t) => {
      const over = Math.max(0, t - DUR), T = Math.min(t, DUR);
      // past the last second of the film the dust keeps drifting, as it does behind the page's end card
      const opt = over > 0 ? { tau0: 60 * (1 - Math.exp(-over / 60)), sway: over } : { tau0: 0, sway: 0 };
      const end = 1 - ss(cfg.fadeOut0, cfg.fadeOut1, t);
      ENGINE.draw(FILM.state(T, ENGINE.aspect, ENGINE.resY, opt), { fade: end });
      $('card').className = 'col'; $('card').style.opacity = (1 - ss(3.4, 5.0, t)).toFixed(3);            // the title, up from the first frame
      $('meta').style.opacity = win(T, 23, 30.5, 1.4, 1.4).toFixed(3);                                    // the date line
      $('closing').className = 'col'; $('closing').style.opacity = (ss(72.4, 74.2, t) * end).toFixed(3);  // the last line
      ENGINE.gl.finish();
    };
    return $('stamp').textContent;
  }, { cfg, H });
  console.log(`${W}x${H} at ${fps} fps, ${LEN} s, part ${k}/${K}. Earth lit for ${stamp}, over ${cfg.home.lat}, ${cfg.home.lon}`);

  const last = Math.round(LEN * fps) - 1, t0 = Date.now();
  let n = 0;
  for (let i = 0; i <= last; i++) {
    if (i % K !== k) continue;
    const f = `${out}/f${String(i).padStart(5, '0')}.png`;
    if (fs.existsSync(f) && fs.statSync(f).size > 1000) continue;
    await page.evaluate((t) => window.__frame(t), i / fps);
    fs.writeFileSync(f + '.tmp', await page.screenshot({ type: 'png' }));
    fs.renameSync(f + '.tmp', f);
    if (++n % 50 === 0) console.log(`frame ${i} of ${last}, ${((Date.now() - t0) / n / 1000).toFixed(2)} s a frame`);
  }
  console.log(`done: ${n} frames in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  await browser.close();
})();
