#!/usr/bin/env python3
"""Upload the site to a Cloudflare R2 bucket that is served on a custom domain.

  CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... python3 tools/deploy-r2.py [bucket]

Only the files the page needs are uploaded. Maps, fonts and the link-preview image are
marked no-transform so the CDN serves the exact bytes (image optimisers would otherwise
recompress the elevation and coastline maps). R2 has no index document, so the domain also
needs one rewrite rule: path "/" to "/index.html".
"""
import json, os, sys, urllib.error, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ACCOUNT = os.environ["CLOUDFLARE_ACCOUNT_ID"]
TOKEN = os.environ["CLOUDFLARE_API_TOKEN"]
BUCKET = sys.argv[1] if len(sys.argv) > 1 else "mote"

LIVE = "public, max-age=300, must-revalidate"          # page and code: pick up a fix within minutes
FIXED = "public, max-age=604800, no-transform"         # maps, fonts, preview image: a week, byte-exact
TYPES = {".html": ("text/html; charset=utf-8", LIVE), ".js": ("text/javascript; charset=utf-8", LIVE),
         ".jpg": ("image/jpeg", FIXED), ".png": ("image/png", FIXED), ".woff2": ("font/woff2", FIXED)}
FILES = ["index.html", "shaders.js", "film.js", "engine.js", "score.js", "synth.js", "stills/card.jpg"]
for folder in ("maps", "fonts"):
    FILES += sorted(f"{folder}/{n}" for n in os.listdir(os.path.join(ROOT, folder)) if os.path.splitext(n)[1] in TYPES)

failed = 0
for key in FILES:
    ctype, cache = TYPES[os.path.splitext(key)[1]]
    with open(os.path.join(ROOT, key), "rb") as f:
        body = f.read()
    url = f"https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/r2/buckets/{BUCKET}/objects/{urllib.parse.quote(key)}"
    req = urllib.request.Request(url, data=body, method="PUT", headers={
        "Authorization": f"Bearer {TOKEN}", "Content-Type": ctype, "Cache-Control": cache, "User-Agent": "mote-deploy"})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            ok = json.loads(r.read()).get("success")
    except urllib.error.HTTPError as e:
        ok = False
        print("  ", e.code, e.read().decode(errors="replace")[:200])
    failed += not ok
    print(("ok   " if ok else "FAIL ") + f"{key:28s} {len(body):9d}  {ctype}")
print(f"{len(FILES) - failed} of {len(FILES)} uploaded to {BUCKET}")
sys.exit(1 if failed else 0)
