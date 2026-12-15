# Mote

An eighty-second film that is not a video. It is one unbroken shot, drawn live in your browser: dust drifting in a sunbeam, a long fall towards a single speck, and the speck turns out to be the Earth, lit the way it really is at the minute you are watching.

![The sun rising over the limb of the Earth, from the film](stills/sunrise.jpg)

**Watch it: <https://mote.iappstores.com/>** (any browser with WebGL 2; sound on, full screen if you can).

| | | |
|:-:|:-:|:-:|
| ![Dust in a shaft of sunlight](stills/dust.jpg) | ![City lights on the night side](stills/night.jpg) | ![The day side from orbit](stills/day.jpg) |

## What happens

1. A dark room and a blade of sun, with dust in it.
2. The camera picks one mote and falls towards it. It never cuts.
3. The mote is the Earth. You arrive over its night side, and the shot is steered to pass over your part of the world.
4. The sun comes up over the limb.
5. The day side, then the long way back out, until the planet is a speck among specks again.
6. Carl Sagan's line, from *Pale Blue Dot*: "…a mote of dust suspended in a sunbeam."

## What is real in it

- **The light.** The sun's position is worked out for the current date and time, so the terminator, the season and which cities are in the dark are right for the minute you press Begin. The button at the end replays the film at the time of your next sunrise.
- **Where you are.** The planet is turned so the camera's ground track crosses your region, which is marked "Near you" with your local time. The region is a guess from your clock's time zone, made in the page. It is not sent anywhere, and there is no location prompt.
- **The Earth.** Surface colour, elevation and city lights are NASA imagery. The clouds are one still map, not today's weather.
- **The air.** The atmosphere is not a blue rim painted on. Each pixel integrates single scattering (Rayleigh, Mie and ozone) along its view ray, which is where the thin blue line, the red of the sunrise and the planet's shadow in its own air come from.

What is invented: the room, the dust, the camera and the scale. In the room's units the Earth is a tenth of a millimetre across.

## Achievements

Things the film does that were worth the trouble. None of these are awards; they are what the code manages.

- **No video, no audio file, no library, no build step.** About 89 KB of hand-written JavaScript and GLSL (31 KB gzipped) draws every frame and computes every note. The only other files are five maps of the Earth (3.2 MB) and four font files (0.3 MB).
- **One camera move, no cuts.** The shot runs from 8,400 planet radii away to a third of a radius above the surface and back: in the room's units, from 42 cm to 0.017 mm, a factor of about 25,000.
- **The right light for the minute you watch.** The sun's position comes from the clock, so the terminator, the season and the cities in darkness are correct, and the shot is steered over your part of the world.
- **Air that is computed, not painted.** Every pixel of sky integrates 20 samples of Rayleigh, Mie and ozone scattering, which is where the blue limb and the red sunrise come from.
- **110,000 motes.** Dust, and later stars, are instanced sprites in a 16-bit HDR pipeline with bloom, a six-bladed flare, film-style tone mapping and grain.
- **A score with no samples.** 84 seconds of stereo music are synthesised in a worker before the film starts.
- **A film you can scrub and re-render.** The whole thing is a function of time, so it seeks instantly and the included recorder exports it frame-exactly; the 1080p video was made that way.
- **It talks to no one.** The film makes no third-party requests and has no trackers. Your location is never asked for or sent.

## How it is made

There is no video file, no audio file, no 3D library and no build step: about 89 KB of hand-written JavaScript and GLSL (31 KB gzipped), five maps of the Earth (3.2 MB) and four font files.

| File | What is in it |
|---|---|
| `film.js` | The shot, as a pure function of time: keyframed distance, angle, lens, exposure and focus. Also the astronomy (where the sun is now) and the guess at where you are. Because the camera is a function and not a simulation, the film can be scrubbed. |
| `shaders.js` | All the GLSL. One full-screen pass draws the room's light shafts, the planet and its atmosphere; 110,000 instanced sprites (60,000 on phones) are the dust and, later, the stars; then bloom and a lens pass (falloff, a little chromatic aberration, flare, tone mapping, grain). |
| `engine.js` | The WebGL 2 plumbing: half-float render targets, the bloom chain, map loading. |
| `synth.js` | The score. Every sample is computed (oscillators, filters, a reverb, levelling) into one 84-second buffer in a worker before the film starts. |
| `score.js` | Plays that buffer in time with the picture, including when you scrub. |
| `index.html` | The page: title card, player bar, captions, end card. |
| `fonts/` | Newsreader and DM Mono, Latin subset, served with the page so it needs no font service. |
| `maps/` | Day colour, cloud opacity, city lights, elevation, and a distance field of the coastline (it keeps the shores sharp when the camera is close). |

The scale change is the trick the film rests on. The planet's radius is 0.05 mm in room units, so the camera really does travel from 42 cm away to 0.017 mm above the surface in one move. While the planet is smaller than a pixel it is drawn as one more glinting mote; once it is larger it is drawn as a planet.

## Run it yourself

It is a static site. Serve the folder with anything and open it:

```sh
python3 -m http.server 8000
# then open http://localhost:8000/
```

Opening `index.html` straight from disk will not work, because browsers do not let WebGL read images from `file://`.

## Make a video of your own place and time

`tools/record.js` asks the page for each frame in turn and saves it, so the video is the same picture as the site, lit for any minute and steered over any place you choose.

```sh
npm i playwright && npx playwright install chromium
python3 -m http.server 8000 &
node tools/record.js --out frames --date 2026-12-14T14:30:00Z --lat 22.5 --lon 79
node tools/score-wav.js score.wav
ffmpeg -framerate 30 -i frames/f%05d.png -i score.wav \
       -vf "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p" \
       -colorspace bt709 -color_primaries bt709 -color_trc bt709 \
       -c:v libx264 -crf 18 -preset slow -c:a aac -b:a 256k -movflags +faststart mote.mp4
```

It renders in software by default, which works on a machine without a GPU but is slow: the 2,508 frames of a 1920×1080 video took about half an hour on four cores, with four processes sharing the frames (`--part 0/4` to `--part 3/4`).

## Hosting

The copy at mote.iappstores.com is these files in a Cloudflare R2 bucket; `tools/deploy-r2.py` uploads them. Cloudflare adds its own cookieless page-view beacon and bot check to pages on that domain. A copy you host yourself has neither.

## Licence

The code is under the [MIT licence](LICENSE). The maps are derived from NASA and Natural Earth imagery, which is free to reuse with credit; the fonts are under the SIL Open Font License. The closing line belongs to Carl Sagan's estate and is quoted, not licensed.

## Credits

- Earth surface colour, elevation and water mask: NASA Blue Marble, by way of the example images in [three-globe](https://github.com/vasturiano/three-globe).
- City lights: NASA night-lights imagery, as bundled with the [earth-visualization](https://www.npmjs.com/package/earth-visualization) package.
- Clouds: Tom Patterson's [Natural Earth III](https://www.shadedrelief.com/natural3/), from the copy in [webgl-earth](https://github.com/turban/webgl-earth) by Bjørn Sandvik.
- Coastlines: [Natural Earth](https://www.naturalearthdata.com/) 1:50m land, from [world-atlas](https://github.com/topojson/world-atlas).
- Type: [Newsreader](https://github.com/productiontype/Newsreader) and [DM Mono](https://github.com/googlefonts/dm-mono), both under the SIL Open Font License (texts in `fonts/`).
- The atmosphere uses Christian Schüler's approximation of the Chapman function, and the tone curve is Krzysztof Narkowicz's fit of the ACES curve.
- The closing line is from Carl Sagan, *Pale Blue Dot* (1994).
- The idea that a film could be a web page came from [First Song](https://github.com/gokayfem/first-song) by gokayfem.

Written with Claude Code.
