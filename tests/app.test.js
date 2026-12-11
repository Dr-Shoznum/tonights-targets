// Tests for Tonight's Targets. They drive the real index.html in headless Chromium,
// with every outside request stubbed, so they run offline and never touch a real service.
//
//   cd tests && npm install && npx playwright install chromium && npm test
//   npm run update-golden   # after a DELIBERATE change to the results, re-record golden.json
//
// Test location: central Sydney (a public place). Never put a user's own coordinates in here.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, "..");
const GOLDEN = path.join(__dirname, "golden.json");
const SYD = { lat: -33.87, lon: 151.21, tz: "Australia/Sydney" };
const MIME = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png" };

let server, base, browser;

before(async () => {
  server = http.createServer((req, res) => {
    const u = decodeURIComponent(req.url.split("?")[0]);
    const f = path.join(ROOT, u === "/" ? "index.html" : u);
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": MIME[path.extname(f)] || "application/octet-stream" });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

// Today's date in Sydney (YYYY-MM-DD), plus n days. The cloud tests use it:
// the fake forecast below follows the real clock, so a fixed night stops
// being covered a couple of days later and those tests go stale.
function sydDate(n = 0) { return new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(new Date(Date.now() + n * 86400000)); }

// A fake hourly cloud forecast: clear (0%) on even hours, 100% on odd hours.
function forecastFor(url) {
  const now = Math.floor(Date.now() / 3600000) * 3600, t = [], c = [];
  for (let i = -48; i < 24 * 17; i++) { const s = now + i * 3600; t.push(s); c.push((s / 3600) % 2 === 0 ? 0 : 100); }
  return { hourly: { time: t, cloud_cover: c, cloud_cover_low: c, cloud_cover_mid: c, cloud_cover_high: c } };
}

// Opens the page. settings: what is in localStorage first (null = a first visit).
async function open({ settings = SYD, date = null, viewport = { width: 1280, height: 900 }, context = {}, listOpen = true } = {}) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true, serviceWorkers: "block", ...context });
  const page = await ctx.newPage();
  const errors = [], outside = [];
  page.on("pageerror", e => errors.push(e.message));
  await ctx.route("**/*", route => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    outside.push(u);
    if (u.includes("api.open-meteo.com")) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(forecastFor(u)) });
    return route.abort();
  });
  if (settings) await ctx.addInitScript(s => { if (!localStorage.getItem("astroTargets.v1")) localStorage.setItem("astroTargets.v1", s); }, JSON.stringify(settings));
  // List options is folded on load; most tests work inside it, so it is opened for them, reloads included (listOpen: false keeps it as a user finds it)
  if (listOpen) await ctx.addInitScript(() => document.addEventListener("DOMContentLoaded", () => document.querySelector("#listOpts")?.classList.add("open")));
  await page.goto(base);
  await page.waitForFunction(() => typeof run === "function");
  if (date) await setDate(page, date);
  return { page, ctx, errors, outside };
}
async function setDate(page, d) { await page.fill("#date", d); await page.dispatchEvent("#date", "change"); await page.waitForTimeout(150); }
async function openSettings(page) { await page.click("#openSettings"); await page.waitForTimeout(150); await unfold(page); }
// Settings sections are folded behind chevrons; tests that work inside them open them all at once
const unfold = page => page.evaluate(() => document.querySelectorAll("#settingsView fieldset.fold").forEach(f => f.classList.add("open")));
const ev = (page, fn, arg) => page.evaluate(fn, arg);

// ---------------------------------------------------------------- astronomy

test("Sun: declination at the 2026 equinox and solstices", async () => {
  const { page, ctx } = await open();
  const dec = await ev(page, () => [Date.UTC(2026, 2, 20, 14, 46), Date.UTC(2026, 5, 21, 8, 24), Date.UTC(2026, 11, 21, 20, 50)].map(ms => sunPos(jdOf(ms)).dec));
  assert.ok(Math.abs(dec[0]) < 0.05, `March equinox dec ${dec[0]}`);
  assert.ok(Math.abs(dec[1] - 23.436) < 0.05, `June solstice dec ${dec[1]}`);
  assert.ok(Math.abs(dec[2] + 23.436) < 0.05, `December solstice dec ${dec[2]}`);
  await ctx.close();
});

test("Moon phases land on the 2026 eclipses (within 20 min)", async () => {
  const { page, ctx } = await open();
  // eclipses happen at new / full moon; times are the published UTC new / full moon instants
  const cases = [["new moon", Date.UTC(2026, 1, 17, 12, 1)], ["full moon", Date.UTC(2026, 2, 3, 11, 38)],
                 ["new moon", Date.UTC(2026, 7, 12, 17, 37)], ["full moon", Date.UTC(2026, 7, 28, 4, 18)]];
  for (const [name, ms] of cases) {
    const got = await ev(page, ([n, m]) => moonPhases(m - 3 * 86400000, 4).find(p => p.name === n).ms, [name, ms]);
    assert.ok(Math.abs(got - ms) < 20 * 60000, `${name} ${new Date(ms).toISOString()}: off by ${((got - ms) / 60000).toFixed(1)} min`);
  }
  await ctx.close();
});

test("Night: sunset index is where the sun crosses -0.833°, darkness inside the night", async () => {
  const { page, ctx } = await open({ date: "2026-12-06" });
  const n = await ev(page, () => ({ ss: N.ss, ds: N.ds, de: N.de, a: N.sunAlt[N.ss - 1], b: N.sunAlt[N.ss], dsA: N.sunAlt[N.ds], tw: S.twilight }));
  assert.ok(n.a >= -0.833 && n.b < -0.833, "sunset crossing");
  assert.ok(n.ss < n.ds && n.ds < n.de, "sunset, then dark start, then dark end");
  assert.ok(n.dsA < n.tw, "dark starts below the twilight angle");
  await ctx.close();
});

// true sunset there is about 18:11 UTC; the app works in 5-minute steps and reports the first step after it
test("Sunset on the equator at the equinox is about 18:11 UTC (5-minute steps)", async () => {
  const { page, ctx } = await open({ settings: { lat: 0, lon: 0, tz: "UTC" }, date: "2026-03-20" });
  const ss = await ev(page, () => new Date(N.t[N.ss]).toISOString().slice(11, 16));
  const m = +ss.slice(0, 2) * 60 + +ss.slice(3);
  assert.ok(m >= 18 * 60 + 8 && m <= 18 * 60 + 16, `sunset ${ss}`);
  await ctx.close();
});

test("Sunset and dark are shown to the minute: exact 18:11 UTC at the equinox, and they move night to night", async () => {
  const { page, ctx } = await open({ settings: { lat: 0, lon: 0, tz: "UTC" }, date: "2026-03-20" });
  const ss = await ev(page, () => new Date(N.ssT).toISOString().slice(11, 16));
  const m = +ss.slice(0, 2) * 60 + +ss.slice(3);
  assert.ok(m >= 18 * 60 + 9 && m <= 18 * 60 + 13, `exact sunset ${ss}`);
  await ctx.close();
  // Sydney in early December: sunset gets about a minute later each night, which 5-minute steps could not show
  const s = await open({ date: "2026-12-06" }), seen = [];
  for (let i = 0; i < 4; i++) {
    seen.push(await ev(s.page, () => document.querySelector("#summary").textContent.match(/Sunset (\d\d:\d\d) · Dark (\d\d:\d\d)/).slice(1).join(" ")));
    await s.page.click("#next"); await s.page.waitForTimeout(200);
  }
  const bar = await ev(s.page, () => [document.querySelector(".cloudScale").textContent, fmtMin(N.ssT), !!document.querySelector("#prev")]);
  await s.ctx.close();
  assert.equal(new Set(seen.map(x => x.split(" ")[0])).size, 4, `sunset should change each night: ${seen}`);
  assert.ok(bar[0].includes(bar[1]), `the bar's sunset label is the exact time ${bar[1]}`);
  assert.equal(bar[2], false, "no previous-night button (Tonight goes back)");
});

test("Moon line is short: 'Next: … in N days'", async () => {
  const { page, ctx } = await open({ date: "2026-12-20" });
  const line = await ev(page, () => moonPhaseLine());
  assert.match(line, /^Next: (first quarter|full moon|last quarter|new moon) (tonight|tomorrow|in \d+ days)( · new moon (tonight|tomorrow|in \d+ days))?$/);
  await ctx.close();
});

// ---------------------------------------------------------------- scopes, cameras, best pairing

test("Trains are every scope × owned camera (4 × 1 = 4, 3 × 2 = 6)", async () => {
  const { page, ctx } = await open();
  assert.equal(await ev(page, () => rigs().length), 4 * 1);
  const six = await ev(page, () => {
    S.trains = [{ name: "A", fl: 250, ap: 50 }, { name: "B", fl: 1000, ap: 200 }, { name: "C", fl: 2000, ap: 200 }];
    S.myCams = [S.cameras[0].name, S.cameras.find(c => c.name.startsWith("Full-frame")).name];
    return rigs().map(t => t.name + "|" + t.cam);
  });
  assert.equal(six.length, 6);
  assert.equal(new Set(six).size, 6);
  await ctx.close();
});

test("Best pairing = the largest fill that still fits; otherwise the widest (mosaic)", async () => {
  const { page, ctx } = await open({ date: "2026-12-06" });
  const bad = await ev(page, () => {
    S.trains = [{ name: "A", fl: 250, ap: 50 }, { name: "B", fl: 1000, ap: 200 }, { name: "C", fl: 2000, ap: 200 }];
    S.myCams = [S.cameras[0].name, S.cameras.find(c => c.name.startsWith("Full-frame")).name];
    run();
    const out = [];
    for (const r of results) {
      if (r.best < 0) continue;
      const fit = r.fits.map((f, i) => f ? i : -1).filter(i => i >= 0);
      if (fit.length) { const m = Math.max(...fit.map(i => r.fills[i])); if (!r.fits[r.best] || r.fills[r.best] < m - 1e-9) out.push(r.o[0]); }
      else { const w = Math.max(...TR.map(t => fov(t).w)); if (!r.mosaic || fov(TR[r.best]).w < w - 1e-9) out.push(r.o[0] + " (mosaic)"); }
    }
    return out;
  });
  assert.deepEqual(bad, []);
  await ctx.close();
});

test("My cameras: add, pick to edit, enter my own, remove", async () => {
  const { page, ctx, errors } = await open();
  await openSettings(page);
  await page.selectOption("#camAdd", "ZWO ASI533MC Pro");
  assert.deepEqual(await ev(page, () => [S.myCams, S.camName, rigs().length]), [["ZWO ASI2600MC Duo / Pro", "ZWO ASI533MC Pro"], "ZWO ASI533MC Pro", 8]);
  await page.click("#myCams .camBox:nth-child(1) .camRow b");
  assert.equal(await ev(page, () => S.camName), "ZWO ASI2600MC Duo / Pro");
  page.on("dialog", d => d.type() === "prompt" ? d.accept("My Astro Cam") : d.accept());
  await page.selectOption("#camAdd", "+new"); await page.waitForTimeout(300);
  assert.deepEqual(await ev(page, () => [S.myCams.length, S.camName, S.cameras.some(c => c.name === "My Astro Cam")]), [3, "My Astro Cam", true]);
  await page.fill("[data-k=rn]", "1.2"); await page.dispatchEvent("[data-k=rn]", "change");
  assert.equal(await ev(page, () => S.cameras.find(c => c.name === "My Astro Cam").rn), 1.2, "details change your own camera");
  assert.equal(await ev(page, () => S.cameras.find(c => c.name === "ZWO ASI2600MC Duo / Pro").rn), 1.5, "and no other");
  page.removeAllListeners("dialog"); page.on("dialog", d => d.type() === "prompt" ? d.accept("Second Cam") : d.accept());
  const pos = await ev(page, () => ["#camAdd", "#camOwn", "#myCams"].map(q => document.querySelector(q).getBoundingClientRect().top));
  assert.ok(pos[0] < pos[2] && pos[1] < pos[2], "adding a camera is at the top of My cameras, above the list");
  await page.click("#camOwn"); await page.waitForTimeout(300);
  assert.deepEqual(await ev(page, () => [S.myCams.length, S.camName]), [4, "Second Cam"], "the visible button adds your own camera too");
  await page.click("#myCams .camBox:nth-child(4) .camRow button"); await page.waitForTimeout(200);
  await page.click("#myCams .camBox:nth-child(2) .camRow button"); await page.waitForTimeout(200);
  assert.deepEqual(await ev(page, () => S.myCams), ["ZWO ASI2600MC Duo / Pro", "My Astro Cam"]);
  assert.ok(await ev(page, () => S.cameras.some(c => c.name === "ZWO ASI533MC Pro")), "removed from mine, still in the list");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Older settings (camera stored per train) migrate to My cameras", async () => {
  const { page, ctx } = await open({ settings: { ...SYD, trains: [{ name: "X", fl: 400, ap: 80, cam: "ZWO ASI533MC Pro" }, { name: "Y", fl: 800, ap: 150, cam: "ZWO ASI533MC Pro" }] } });
  // (the app also adds its Canon 50 mm lens once to settings saved before that lens existed)
  const s = await ev(page, () => ({ my: S.myCams, cams: S.trains.filter(t => t.cam).length, names: S.trains.map(t => t.name), n: rigs().length, saved: JSON.parse(localStorage.getItem("astroTargets.v1")).myCams }));
  assert.deepEqual(s.my, ["ZWO ASI533MC Pro"]);
  assert.deepEqual(s.saved, ["ZWO ASI533MC Pro"]);
  assert.equal(s.cams, 0);
  assert.ok(s.names.includes("X") && s.names.includes("Y"));
  assert.equal(s.n, s.names.length);
  await ctx.close();
});

test("Camera presets: names unique, sane values, grouped by maker", async () => {
  const { page, ctx } = await open();
  const p = await ev(page, () => ({ list: CAMERA_PRESETS, brands: CAMERA_PRESETS.map(c => brandOf(c.name)) }));
  assert.equal(new Set(p.list.map(c => c.name)).size, p.list.length, "unique names");
  for (const c of p.list) for (const k of ["sensorW", "sensorH", "px", "rn", "eadu"]) assert.ok(c[k] > 0 && c[k] < 100, `${c.name} ${k}`);
  for (const [i, c] of p.list.entries()) if (/^(ZWO|Player One|ToupTek|QHY|Altair|Svbony|Atik|Moravian|FLI|Starlight Xpress|SBIG|QSI|Mallincam|Meade|Canon|Nikon|Sony|Fujifilm|Pentax)/.test(c.name)) assert.ok(p.brands[i], `${c.name} has a maker group`);
  const html = await ev(page, () => groupedOptions(CAMERA_PRESETS.concat([{ name: "My own cam" }]), c => `<option>${c.name}</option>`));
  const groups = [...html.matchAll(/<optgroup label="([^"]+)">(.*?)<\/optgroup>/g)].map(m => [m[1], [...m[2].matchAll(/<option>([^<]*)</g)].map(o => o[1])]);
  const az = a => [...a].sort((x, y) => x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" }));
  assert.deepEqual(groups.slice(0, -1).map(g => g[0]), az(groups.slice(0, -1).map(g => g[0])), "makers A-Z");
  assert.equal(groups.at(-1)[0], "Your cameras", "your own cameras last");
  for (const [b, names] of groups) assert.deepEqual(names, az(names), `${b} cameras A-Z`);
  assert.ok(p.list.some(c => c.name === "SBIG STF-8300M") && p.list.some(c => c.name === "SBIG STF-8300C"), "SBIG STF-8300 M and C");
  assert.ok(p.list.filter(c => c.name.startsWith("SBIG")).every((c, i) => p.brands[p.list.indexOf(c)] === "SBIG"), "SBIG group");
  await ctx.close();
});

test("A camera list saved before the SBIG and other-maker presets gets them added, keeping the user's own edits", async () => {
  const old = { ...SYD, presetsV: 2, cameras: [{ name: "ZWO ASI2600MC Duo / Pro", sensorW: 23.5, sensorH: 15.7, px: 3.76, rn: 9.9, eadu: 0.25 }] };
  const { page, ctx } = await open({ settings: old });
  const r = await ev(page, () => ({ v: S.presetsV, names: S.cameras.map(c => c.name), rn: S.cameras[0].rn }));
  assert.equal(r.v, 5);
  assert.ok(r.names.includes("SBIG STF-8300M") && r.names.includes("Player One Poseidon-C Pro (IMX571)"));
  assert.equal(r.rn, 9.9, "an edited camera keeps its values");
  await ctx.close();
});

test("Names with quotes and < are shown as text, not markup", async () => {
  const { page, ctx, errors } = await open({ settings: { ...SYD, trains: [{ name: 'My "Big" <b>scope</b>', fl: 50, ap: 12.5 }] }, date: "2026-12-06" });
  const html = await ev(page, () => document.querySelector("#rows").innerHTML + document.querySelector("#cards").innerHTML);
  assert.ok(!html.includes("<b>scope</b>"), "name not injected as HTML");
  assert.deepEqual(errors, []);
  await ctx.close();
});

// ---------------------------------------------------------------- sub length, filter, count

test("Sub length = smallest nice value at or above swamp·rn²/(sky·filter·dimmest colour), clamped", async () => {
  const { page, ctx } = await open();
  const bad = await ev(page, () => {
    const out = [];
    for (const filt of ["Colour camera: no filter / UV-IR cut", "Mono: luminance"])
    for (const f of [1, 0.6, 0.07, 0.03, 3]) for (const V of [17, 19, 21, 22]) for (const t of rigs()) {
      S.filter = filt; S.filterF = f; S.minSub = 5; S.maxSub = 1200;
      const dim = filt.startsWith("Mono") ? 1 : 0.75;
      const raw = Math.min(Math.max(S.swamp * camOf(t).rn ** 2 / (skyRate(t, V) * f * dim), S.minSub), S.maxSub);
      let want = NICE.find(n => n >= raw - 1e-9);
      if (want === undefined || want > S.maxSub) want = NICE.filter(n => n <= S.maxSub).pop() ?? NICE[0];
      want = Math.max(want, S.minSub);
      if (subFor(t, V) !== want) out.push([f, V, t.name, subFor(t, V), want]);
    }
    return out;
  });
  assert.deepEqual(bad, []);
  await ctx.close();
});

test("A rounded sub never falls short of the minimum that swamps read noise", async () => {
  const { page, ctx } = await open();
  const bad = await ev(page, () => {
    const out = []; S.minSub = 5; S.maxSub = 1200; S.filterF = 1;
    for (let V = 18; V <= 22; V += 0.1) for (const t of rigs()) {
      const raw = S.swamp * camOf(t).rn ** 2 / (skyRate(t, V) * dimF());
      const s = subFor(t, V);
      if (raw <= S.maxSub && s < raw - 1e-9) out.push([t.name, +V.toFixed(1), s, +raw.toFixed(1)]);
    }
    return out;
  });
  assert.deepEqual(bad, []);
  await ctx.close();
});

test("The Sky column is the darkest sky in the window, and the sub is worked out from it", async () => {
  const { page, ctx } = await open({ date: "2026-12-06" });
  const bad = await ev(page, () => {
    const out = [];
    for (const r of results.filter(r => r.best >= 0 && r.mid >= 0)) {
      const { p, pts } = track(r.o);
      const win = []; for (let i = 0; i < pts.length; i++) if (pts[i].ok && (fWest.checked || pts[i].ha < 0)) win.push(i);
      let darkest = -99;
      for (const i of win) darkest = Math.max(darkest, skyMag(pts[i].alt, N.mAlt[i], angSep(p.ra, p.dec, N.mRa[i], N.mDec[i]), N.mPhase[i], S.sqm));
      const atMid = skyMag(pts[r.mid].alt, N.mAlt[r.mid], angSep(p.ra, p.dec, N.mRa[r.mid], N.mDec[r.mid]), N.mPhase[r.mid], S.sqm);
      if (Math.abs(r.skyV - darkest) > 1e-9 || r.skyV < atMid - 1e-9 || r.subs[r.best] !== subFor(TR[r.best], r.skyV)) out.push(r.o[0]);
    }
    return out;
  });
  assert.deepEqual(bad, []);
  await ctx.close();
});

test("A colour camera's sub allows for its dimmest colour (0.75 of the raw median)", async () => {
  const { page, ctx } = await open();
  const r = await ev(page, () => {
    S.minSub = 1; S.maxSub = 1200; S.filterF = 1; const t = rigs()[0];
    // Exact ratio before rounding to a nice value: compare the unrounded formula's inputs.
    S.filter = "Colour camera: no filter / UV-IR cut"; const c = dimF();
    S.filter = "Mono: red, green or blue"; const m = dimF();
    S.filter = "Other"; const o = dimF();
    return { c, m, o };
  });
  assert.deepEqual(r, { c: 0.75, m: 1, o: 0.75 });
  await ctx.close();
});

test("A darker filter never shortens a sub; longest-sub cap holds", async () => {
  const { page, ctx } = await open();
  const r = await ev(page, () => {
    S.minSub = 5; S.maxSub = 300; const t = rigs()[2], out = [];
    let last = 0;
    for (const f of [3, 1, 0.6, 0.15, 0.07, 0.05, 0.03]) { S.filterF = f; const s = subFor(t, 20.5); out.push(s >= last && s <= 300); last = s; }
    return out;
  });
  assert.ok(r.every(Boolean), JSON.stringify(r));
  await ctx.close();
});

test("Filter: main-page and Settings dropdowns are one setting, and it persists", async () => {
  const { page, ctx } = await open({ date: "2026-12-06" });
  await page.evaluate(() => { S.maxSub = 1200; run(); });
  const before = await ev(page, () => results.find(r => r.subs.length).subs[0]);
  await page.selectOption("#qFilter", String(await ev(page, () => FILTERS.findIndex(f => f[1] === 0.07))));
  const s = await ev(page, () => ({ f: S.filterF, sel: document.querySelector("#filterSel").value, q: document.querySelector("#qFilter").value, note: document.querySelector("#filterNote").textContent, sub: results.find(r => r.subs.length).subs[0] }));
  assert.equal(s.f, 0.07);
  assert.equal(s.sel, s.q);
  assert.match(s.note, /0\.07/);
  assert.ok(s.sub > before, `sub ${before} → ${s.sub}`);
  await openSettings(page);
  await page.fill("#filterF", "0.2"); await page.dispatchEvent("#filterF", "change");
  assert.deepEqual(await ev(page, () => [S.filter, S.filterF, document.querySelector("#qFilter").value]), ["Other", 0.2, "-1"]);
  await page.reload(); await page.waitForFunction(() => typeof run === "function");
  assert.equal(await ev(page, () => S.filterF), 0.2);
  await ctx.close();
});

test("Filter factor outside 0.005–3 is refused", async () => {
  const { page, ctx } = await open();
  await openSettings(page);
  page.once("dialog", d => d.accept());
  await page.fill("#filterF", "7"); await page.dispatchEvent("#filterF", "change");
  assert.equal(await ev(page, () => S.filterF ?? 1), 1);
  await ctx.close();
});

test("Sub count = time up ÷ (sub + gap)", async () => {
  const { page, ctx } = await open({ date: "2026-12-06" });
  const bad = await ev(page, () => {
    const out = [];
    for (const gap of [0, 5, 30]) { S.gapSub = gap;
      for (const west of [true, false]) { fWest.checked = west;
        for (const r of results.filter(r => r.subs.length)) {
          const h = west ? r.totH : r.eastH, want = Math.floor(h * 3600 / (r.subs[r.best] + gap));
          if (nSubs(r) !== want) out.push([r.o[0], gap, west, nSubs(r), want]); } } }
    return out;
  });
  assert.deepEqual(bad, []);
  await ctx.close();
});

test("Cards show count × sub, the up window and the flip (transit) time", async () => {
  const { page, ctx } = await open({ date: "2026-12-06", viewport: { width: 375, height: 800 } });
  const txt = await ev(page, () => document.querySelector("#cards .tcard .tc2").textContent);
  assert.match(txt, /^\d+ × \d+ s · up \d\d:\d\d–\d\d:\d\d( · flip \d\d:\d\d)?$/);
  await ctx.close();
});

// ---------------------------------------------------------------- location and privacy

test("No location: the app asks, shows no targets, and makes no outside request", async () => {
  const { page, ctx, outside } = await open({ settings: null });
  await page.waitForTimeout(500);
  assert.ok(await page.isVisible("#needLoc"));
  assert.ok(!(await page.isVisible("#rows tr")));
  assert.deepEqual(outside, []);
  await ctx.close();
});

test("The page never asks for the phone's location, through a whole first visit", async () => {
  for (const settings of [SYD, null]) {
    const ctx = await browser.newContext({ serviceWorkers: "block" });
    await ctx.addInitScript(() => { window.__geoCalls = 0; const g = navigator.geolocation;
      for (const f of ["getCurrentPosition", "watchPosition"]) { const o = g[f].bind(g); g[f] = (...a) => { window.__geoCalls++; return o(...a); }; } });
    await ctx.route("**/*", r => r.request().url().startsWith(base) ? r.continue() : r.abort());
    if (settings) await ctx.addInitScript(s => localStorage.setItem("astroTargets.v1", s), JSON.stringify(settings));
    const page = await ctx.newPage();
    await page.goto(base); await page.waitForFunction(() => typeof run === "function"); await page.waitForTimeout(800);
    if (settings) { await setDate(page, "2026-12-07"); await openSettings(page); }
    else { await page.click("#needManual"); await page.waitForTimeout(200); }
    await page.fill("#coordV", "-34.59, 150.60"); await page.dispatchEvent("#coordV", "change"); await page.waitForTimeout(300);
    for (const b of await page.$$("button")) if (await b.isVisible() && /(my|use|current|phone).{0,4}location|locate/i.test(await b.textContent())) assert.fail(`a button still offers the location: ${await b.textContent()}`);
    assert.equal(await page.evaluate(() => window.__geoCalls), 0, settings ? "with a location" : "first visit");
    assert.equal(await page.evaluate(() => document.documentElement.outerHTML.includes("geolocation")), false, "no location code in the page");
    await ctx.close();
  }
});

test("Coordinates: every common way of writing them is read right, and bad ones are refused", async () => {
  const { page, ctx, errors } = await open({ settings: null });
  const ok = {
    "-34.5912, 150.6013": [-34.5912, 150.6013], "-34.5912,150.6013": [-34.5912, 150.6013], "−34.5912, 150.6013": [-34.5912, 150.6013],
    "34.59 S 150.60 E": [-34.59, 150.6], "34.59S, 150.60E": [-34.59, 150.6], "S 34.59 E 150.60": [-34.59, 150.6], "150.60 E, 34.59 S": [-34.59, 150.6],
    "34°35'28.3\"S 150°36'04.7\"E": [-34.5912, 150.6013], "34° 35.47' S, 150° 36.08' E": [-34.5912, 150.6013],
    "-34,5912; 150,6013": [-34.5912, 150.6013], "-34,5912 150,6013": [-34.5912, 150.6013],
    "https://www.google.com/maps/@-34.5912,150.6013,15z": [-34.5912, 150.6013], "https://maps.google.com/?q=-34.5912,150.6013": [-34.5912, 150.6013],
    "Lat: -34.5912 Long: 150.6013": [-34.5912, 150.6013], "40.7128, -74.0060": [40.7128, -74.006], "51.5 N 0.12 W": [51.5, -0.12],
    "34.59, 150.60": [34.59, 150.6],   // no sign, no letter: north, and the screen says so (below)
  };
  const bad = { "34.59": "count", "95, 10": "lat", "10, 200": "lon", "34.59 S 150.60 S": "letters", "abc": "junk", "-34.5912, 150.6013, 12": "count", "34°75'S 150°E": "minutes", "": "empty" };
  const got = await ev(page, cs => Object.fromEntries(cs.map(c => [c, parseCoords(c)])), [...Object.keys(ok), ...Object.keys(bad)]);
  for (const [c, [la, lo]] of Object.entries(ok)) assert.deepEqual(got[c], { lat: la, lon: lo }, c);
  for (const [c, e] of Object.entries(bad)) assert.deepEqual(got[c], { err: e }, c);
  // typed into the box: it says how it read them before anything is saved, and a refusal names the problem and changes nothing
  await page.click("#needManual"); await page.waitForTimeout(200);
  assert.equal(await ev(page, () => document.activeElement.id), "coordV", "Enter coordinates puts the cursor in the box");
  await page.fill("#coordV", "34.59, 150.60");
  assert.equal(await page.textContent("#coordRead"), "Read as 34.59° N, 150.6° E.");
  await page.fill("#coordV", "95, 10"); await page.dispatchEvent("#coordV", "change");
  assert.match(await page.textContent("#locErr"), /Latitude must be between -90 and 90/);
  assert.equal(await ev(page, () => S.lat), null, "nothing saved");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Typed coordinates then a Name keeps it under that name, with no pop-up", async () => {
  const { page, ctx } = await open();
  await openSettings(page);
  await page.selectOption("#locEdit", "new");
  await page.fill("#coordV", "-35.2809, 149.13"); await page.press("#coordV", "Enter");
  assert.match(await ev(page, () => document.querySelector("#locHint").textContent), /Not saved/);
  const dialogs = []; page.on("dialog", d => { dialogs.push(d.type()); d.dismiss(); });
  assert.equal(await page.isVisible("#locNameV"), true, "the Name box is there for an unsaved location");
  await page.fill("#locNameV", "Canberra"); await page.press("#locNameV", "Enter");
  assert.deepEqual(dialogs, [], "no pop-up");
  assert.deepEqual(await ev(page, () => [S.locName, S.locations.map(l => [l.name, l.lat, l.lon])]), ["Canberra", [["Canberra", -35.2809, 149.13]]]);
  assert.match(await page.textContent("#locNow"), /Canberra · 35\.2809° S, 149\.13° E/);
  await ctx.close();
});

test("Manual entry sets the location (first visit: Enter coordinates, paste)", async () => {
  const { page, ctx } = await open({ settings: null });
  await page.click("#needManual"); await page.waitForTimeout(200);
  await page.fill("#coordV", "-33.87, 151.21"); await page.dispatchEvent("#coordV", "change");
  assert.deepEqual(await ev(page, () => [S.lat, S.lon]), [-33.87, 151.21]);
  assert.equal(await page.inputValue("#coordV"), "-33.87, 151.21");
  await ctx.close();
});

test("Locations: edit a saved one in place, add a new one, delete", async () => {
  const locs = [{ name: "Sydney", lat: -33.87, lon: 151.21, tz: "Australia/Sydney", sqm: 19, horizon: [0, 0, 0, 0, 0, 0, 0, 0] },
                { name: "Dark site", lat: -34, lon: 150, tz: "Australia/Sydney", sqm: 21.5, horizon: [0, 0, 0, 0, 0, 0, 0, 0] }];
  const { page, ctx, errors } = await open({ settings: { ...SYD, locName: "Sydney", locations: locs } });
  const prompts = []; page.on("dialog", d => { if (d.type() === "prompt") prompts.push(d.message()); d.accept(); });
  await openSettings(page);
  await page.selectOption("#locEdit", "1");
  assert.deepEqual(await ev(page, () => [S.locName, S.sqm]), ["Dark site", 21.5]);
  await page.fill("#coordV", "-34.10, 150"); await page.dispatchEvent("#coordV", "change");
  await page.fill("[data-k=sqm]", "21.8"); await page.dispatchEvent("[data-k=sqm]", "change");
  await page.fill("#locNameV", "Dark site 2"); await page.dispatchEvent("#locNameV", "change");
  assert.deepEqual(await ev(page, () => S.locations.map(l => [l.name, l.lat, l.sqm])), [["Sydney", -33.87, 19], ["Dark site 2", -34.1, 21.8]]);
  await page.fill("#locNameV", "Sydney"); await page.dispatchEvent("#locNameV", "change");
  assert.equal(await ev(page, () => S.locName), "Dark site 2", "a duplicate name is refused");
  await page.selectOption("#locEdit", "new");
  assert.deepEqual(await ev(page, () => [document.activeElement.id, document.querySelector("#locNameV").value]), ["locNameV", ""], "+ New location puts the cursor in an empty Name box");
  await page.fill("#coordV", "-35.5, 150"); await page.dispatchEvent("#coordV", "change");
  assert.deepEqual(await ev(page, () => [S.lat, S.locations.length, S.locations[1].lat]), [-35.5, 2, -34.1], "a new location leaves the saved ones alone");
  await page.fill("#locNameV", "Sydney"); await page.dispatchEvent("#locNameV", "change");
  assert.equal(await ev(page, () => S.locations.length), 2, "a taken name does not save it");
  await page.fill("#locNameV", "Test site"); await page.dispatchEvent("#locNameV", "change");
  assert.deepEqual(await ev(page, () => [S.locName, S.locations.map(l => [l.name, l.lat])]), ["Test site", [["Sydney", -33.87], ["Dark site 2", -34.1], ["Test site", -35.5]]]);
  assert.deepEqual(prompts, [], "named in the Name box, no pop-up");
  await page.click("#locDel");
  assert.deepEqual(await ev(page, () => [S.locName, S.locations.map(l => l.name)]), ["Sydney", ["Sydney", "Dark site 2"]]);
  await page.reload(); await page.waitForFunction(() => typeof run === "function");
  assert.deepEqual(await ev(page, () => S.locations.map(l => [l.name, l.lat])), [["Sydney", -33.87], ["Dark site 2", -34.1]]);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Calibrate sky saves the SQM into the selected location (kept after switching, so it is in the export)", async () => {
  const locs = [{ name: "Sydney", lat: -33.87, lon: 151.21, tz: "Australia/Sydney", sqm: 19, horizon: [0, 0, 0, 0, 0, 0, 0, 0] },
                { name: "Dark site", lat: -34, lon: 150, tz: "Australia/Sydney", sqm: 21, horizon: [0, 0, 0, 0, 0, 0, 0, 0] }];
  const { page, ctx, errors } = await open({ settings: { ...SYD, locName: "Sydney", locations: locs } });
  await openSettings(page);
  await page.selectOption("#locEdit", "1");
  const sqm = await ev(page, () => { const set = (id, v) => document.querySelector(id).value = v;
    set("#calExp", "60"); set("#calBg", "660"); set("#calBias", "500"); set("#calAlt", "80");
    document.querySelector("#calGo").click(); return S.sqm; });
  assert.ok(sqm !== 21 && sqm > 15 && sqm < 23, "calibration changed the SQM: " + sqm);
  assert.equal(await ev(page, () => S.locations[1].sqm), sqm, "saved into Dark site");
  await page.selectOption("#locEdit", "0"); await page.selectOption("#locEdit", "1");
  assert.equal(await ev(page, () => S.sqm), sqm, "still there after switching away and back");
  assert.equal(await ev(page, () => S.locations[0].sqm), 19, "Sydney untouched");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Each location keeps its own calibration numbers and SQM (switching never carries one site's numbers to another)", async () => {
  const H = [0, 0, 0, 0, 0, 0, 0, 0];
  const locs = [{ name: "Site A", lat: -34, lon: 149, tz: "Australia/Sydney", sqm: 21, horizon: H },
                { name: "Site B", lat: -33.87, lon: 151.21, tz: "Australia/Sydney", sqm: 20, horizon: H }];
  const { page, ctx, errors } = await open({ settings: { ...SYD, locName: "Site A", locations: locs, cal: { calTrain: "0", calExp: "30", calBg: "999", calBias: "500", calAlt: "45" } } });
  await openSettings(page);
  const box = () => ev(page, () => ["calExp", "calBg", "calBias", "calAlt"].map(id => document.querySelector("#" + id).value));
  assert.deepEqual(await box(), ["30", "999", "500", "45"], "1.0.12's single set moves to the selected location");
  const calibrate = vals => page.evaluate(vals => { ["calExp", "calBg", "calBias", "calAlt"].forEach((id, i) => { const el = document.querySelector("#" + id); el.value = vals[i]; el.dispatchEvent(new Event("change")); });
    document.querySelector("#calGo").click(); return S.sqm; }, vals);
  const a = await calibrate(["60", "660", "500", "80"]);
  await page.selectOption("#locEdit", "1");
  assert.deepEqual(await box(), ["120", "", "", "60"], "Site B starts with empty boxes, not Site A's");
  assert.equal(await ev(page, () => S.sqm), 20);
  const b = await calibrate(["120", "900", "500", "70"]);
  await page.selectOption("#locEdit", "0");
  assert.deepEqual(await box(), ["60", "660", "500", "80"], "Site A's numbers are still Site A's");
  assert.deepEqual(await ev(page, () => [S.sqm, S.locations.map(l => l.sqm), S.cal]), [a, [a, b], undefined]);
  await page.selectOption("#locEdit", "1");
  assert.deepEqual(await box(), ["120", "900", "500", "70"]);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Cloud forecast: only rounded coordinates are sent, and the bar is drawn", async () => {
  const { page, ctx, outside } = await open({ settings: { ...SYD, lat: -33.87654, lon: 151.20987 } });
  await page.waitForSelector("#clouds .cloudRow", { timeout: 5000 });
  const om = outside.filter(u => u.includes("open-meteo"));
  assert.ok(om.length >= 1);
  for (const u of om) { assert.match(u, /latitude=-33\.88&longitude=151\.21&/); assert.ok(!u.includes("87654") && !u.includes("20987")); }
  assert.deepEqual(outside.filter(u => !u.includes("open-meteo") && !u.includes("hips2fits")), []);
  await ctx.close();
});

test("Cloud bar: starts at sunset, labels sunset / session start / end, no stripes or extra words", async () => {
  const { page, ctx } = await open({ date: "2026-12-06", viewport: { width: 375, height: 800 } });
  await page.waitForSelector("#clouds .cloudScale", { timeout: 5000 });
  const c = await ev(page, () => ({ twi: document.querySelectorAll("#clouds .twi").length, sunset: N.ss < N.ds, scale: document.querySelector("#clouds .cloudScale").textContent, zones: document.querySelectorAll(".cloudZones").length }));
  assert.equal(c.twi, 0, "no stripes");
  assert.ok(c.sunset);
  assert.match(c.scale, /sunset/);
  assert.match(c.scale, /session start/);
  assert.match(c.scale, /session end/);
  assert.equal(c.zones, 0);
  await ctx.close();
});

test("Cloud bar: each hour coloured clear / partly / cloudy, explained behind ⓘ; hour marks on both bars", async () => {
  const { page, ctx, errors } = await open({ date: sydDate() });
  await page.waitForSelector("#clouds .cloudBar i.cc", { timeout: 5000 });
  const c = await ev(page, () => ({
    cells: [...document.querySelectorAll("#clouds .cloudBar:not(.moonBar) i")].map(i => [+i.title.match(/: (\d+)%/)[1], i.className]),
    key: !!document.querySelector("#clouds .ccKey"),
    cols: ["good", "warn", "bad"].map(k => getComputedStyle(document.querySelector("#clouds .cloudBar i.cc." + k) || document.body).backgroundColor),
    ticks: [...document.querySelectorAll("#clouds .cloudBar")].map(b => [...b.querySelectorAll(".hrTick")].map(s => s.style.left)),
    hours: [...document.querySelectorAll("#clouds .cloudScale span:not(.keep)")].map(s => s.style.left)
  }));
  assert.ok(c.cells.length > 0);
  for (const [v, cls] of c.cells) assert.equal(cls, "cc " + (v < 20 ? "good" : v < 50 ? "warn" : "bad"), `${v}% coloured ${cls}`);
  assert.equal(c.key, false, "no key beside the line");
  assert.match(await page.textContent("#cloudNote"), /green clear \(under 20%\), amber partly \(20–49%\), red cloudy \(50% or more\)/);
  assert.equal(c.ticks.length, 2, "cloud bar and moon bar");
  assert.ok(c.ticks[0].length > 3, "an hour mark per whole hour");
  assert.deepEqual(c.ticks[0], c.ticks[1], "the marks line up on both bars");
  assert.deepEqual(c.ticks[0], c.hours, "and with the hour labels");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Cloud line: the clear spells in the dark and how many whole dark hours they cover", async () => {
  // the stub forecast alternates 0% and 100% hour by hour, so the dark has several one-hour clear spells
  const { page, ctx, errors } = await open({ date: sydDate() });
  await page.waitForSelector("#cloudLine", { timeout: 5000 });
  const t = await page.textContent("#cloudLine");
  assert.match(t, /^☁ Clear (\d\d:\d\d–\d\d:\d\d)(, \d\d:\d\d–\d\d:\d\d)+ · \d+ of \d+ dark hours$/);
  assert.doesNotMatch(t, /average|\d\.\d|now/, "no average, no decimals, no 'now'");
  const want = await ev(page, () => [Math.round((N.t[N.de] - N.t[N.ds]) / 3600000)]);
  assert.match(t, new RegExp(` of ${want[0]} dark hours$`));
  // a fully cloudy night says so
  await ev(page, () => { CL.c = CL.c.map(() => 90); renderClouds(); });
  assert.equal(await page.textContent("#cloudLine"), "☁ No clear hour in the dark");
  // one clear spell across midnight joins into one
  await ev(page, () => { CL.c = CL.t.map(s => { const h = +fmtTime(s * 1000).slice(0, 2); return h === 23 || h === 0 || h === 1 ? 5 : 90; }); renderClouds(); });
  assert.match(await page.textContent("#cloudLine"), /^☁ Clear 22:30–01:30 · 3 of \d+ dark hours$/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Each scope sits in a box outlined like the cameras", async () => {
  const { page, ctx } = await open({});
  const b = await ev(page, () => {
    const s = document.querySelector("#settings") || document.querySelector("#trainInputs").closest("section"); s.hidden = false; s.style.display = "block"; document.querySelectorAll("#settingsView fieldset.fold").forEach(f => f.classList.add("open")); buildSettings();
    const st = e => { const c = getComputedStyle(e); return [c.borderTopColor, c.borderTopWidth, c.borderRadius]; };
    return { rows: [...document.querySelectorAll("#trainInputs .trainRow, #smartInputs .trainRow")].map(st), cam: st(document.querySelector("#myCams .camBox")) };
  });
  assert.ok(b.rows.length >= 1);
  for (const r of b.rows) assert.deepEqual(r, b.cam);
  await ctx.close();
});

test("My cameras: every camera looks the same (no dot, no highlight); tapping one makes it the one in use", async () => {
  const { page, ctx } = await open({ settings: { ...SYD } });
  await ev(page, () => { const s = document.querySelector("#myCams").closest("section"); s.hidden = false; s.style.display = "block"; document.querySelectorAll("#settingsView fieldset.fold").forEach(f => f.classList.add("open"));
    S.myCams = [S.cameras[0].name, "ZWO ASI533MC Pro"]; buildSettings(); });
  const look = () => ev(page, () => [...document.querySelectorAll("#myCams .camBox")].map(l => { const c = getComputedStyle(l); return [c.borderTopColor, c.backgroundColor, l.querySelector("input").getBoundingClientRect().width <= 1]; }));
  const a = await look();
  assert.equal(a.length, 2);
  assert.deepEqual(a[0], a[1], "both rows look the same");
  assert.ok(a[0][2], "no radio dot");
  await page.click("#myCams .camBox:nth-child(2) .camRow b");
  assert.equal(await ev(page, () => S.camName), "ZWO ASI533MC Pro");
  assert.equal(await ev(page, () => document.querySelector("#myCams #camDetails")), null, "a listed camera shows no details");
  const b = await look();
  assert.deepEqual(b[0], b[1], "still the same after tapping");
  await ctx.close();
});

test("Camera details show only for a camera you entered yourself, open, inside its box", async () => {
  const { page, ctx, errors } = await open({ settings: { ...SYD } });
  await openSettings(page);
  const where = () => ev(page, () => { const d = document.querySelector("#camDetails"); if (!d) return { inBox: null, shown: false }; const box = d.closest(".camBox");
    return { inBox: box ? box.querySelector(".camRow b").textContent : null, shown: d.isConnected && d.getBoundingClientRect().height > 0 }; });
  assert.deepEqual(await where(), { inBox: null, shown: false }, "a listed camera shows no details");
  page.on("dialog", d => d.type() === "prompt" ? d.accept("Home Built Cam") : d.accept());
  await page.click("#camOwn"); await page.waitForTimeout(300);
  assert.deepEqual(await where(), { inBox: "Home Built Cam", shown: true }, "your own camera's details, open in its box");
  await page.fill("[data-k=px]", "4.5"); await page.dispatchEvent("[data-k=px]", "change");
  assert.equal(await ev(page, () => S.cameras.find(c => c.name === "Home Built Cam").px), 4.5);
  await page.click("#myCams .camBox:nth-child(1) .camRow b");
  assert.deepEqual(await where(), { inBox: null, shown: false }, "gone again for the listed camera");
  await page.click("#myCams .camBox:nth-child(2) .camRow b");
  assert.equal((await where()).inBox, "Home Built Cam");
  assert.equal(await ev(page, () => document.querySelector("[data-k=px]").value), "4.5", "showing that camera's values");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("The list explanation opens from the ⓘ on the List options heading, even while it is folded", async () => {
  const { page, ctx } = await open({ settings: { ...SYD }, listOpen: false });
  const st = () => ev(page, () => { const d = document.querySelector("#howTo"), b = document.querySelector("#howToBtn");
    return { open: d.open, shown: d.getBoundingClientRect().height > 0, nextToFrame: b.parentElement.id === "loHead" && b.getBoundingClientRect().height > 0,
      text: d.textContent, legendsOutside: [...document.querySelectorAll(".legend")].filter(l => !d.contains(l)).length }; });
  const a = await st();
  assert.equal(a.open, false); assert.equal(a.shown, false, "hidden until asked");
  assert.ok(a.nextToFrame, "the ⓘ is on the List options heading, and visible while folded");
  assert.match(a.text, /Moon: \d+% lit · (first quarter|full moon|last quarter|new moon)/, "the Moon's next phases are in the help");
  assert.match(a.text, /frames it largest/); assert.equal(a.legendsOutside, 0);
  await page.click("#howToBtn");
  const b = await st(); assert.equal(b.open, true); assert.equal(b.shown, true);
  await page.click("#howToBtn");
  assert.equal((await st()).shown, false);
  await ctx.close();
});

test("Smart telescopes: each pairs only with its own built-in main camera", async () => {
  const { page, ctx, errors } = await open({ settings: { ...SYD } });
  const tbl = await ev(page, () => SMART.map(m => [m.name, m.fl, m.ap, !!SMART_CAMS[m.cam]]));
  assert.deepEqual(tbl, [["DWARF mini", 150, 30, true], ["DWARF Draco", 340, 90, true], ["Seestar S30", 150, 30, true],
    ["Seestar S30 Pro", 160, 30, true], ["Seestar S50", 250, 50, true], ["Seestar S50 Pro", 260, 50, true]]);
  await ev(page, () => { const s = document.querySelector("#trainInputs").closest("section"); s.hidden = false; s.style.display = "block"; document.querySelectorAll("#settingsView fieldset.fold").forEach(f => f.classList.add("open"));
    S.myCams = [S.cameras[0].name, "ZWO ASI533MC Pro"]; buildSettings(); });
  const before = await ev(page, () => rigs().length);
  await page.selectOption("#smartAdd", "Seestar S50");
  const r = await ev(page, () => {
    const all = rigs(), mine = all.filter(x => x.name === "Seestar S50"), t = mine[0];
    return { added: all.length - 0, mine: mine.map(x => x.cam), px: +pixScale(t).toFixed(2), fov: [+fov(t).w.toFixed(2), +fov(t).h.toFixed(2)],
      builtInElsewhere: all.some(x => x.name !== "Seestar S50" && /^Built-in/.test(x.cam)), rows: document.querySelectorAll("#smartInputs .trainRow").length,
      rowText: [...document.querySelectorAll("#smartInputs .trainRow")].pop().textContent, inScopes: [...document.querySelectorAll("#trainInputs .trainRow")].some(r => /Smart telescope/.test(r.textContent)), section: document.querySelector("#smartInputs").closest("fieldset").previousElementSibling.querySelector("legend .fT").textContent, sub: subFor(t, 20) };
  });
  assert.equal(r.added, before + 1, "one new pairing, not one per camera");
  assert.deepEqual(r.mine, ["Built-in Sony IMX462"]);
  assert.equal(r.px, 2.39); assert.deepEqual(r.fov, [1.28, 0.72]);
  assert.equal(r.builtInElsewhere, false, "the built-in camera is never paired with other scopes");
  assert.match(r.rowText, /Smart telescope: 250 mm, 50 mm aperture, f\/5\.0/);
  assert.equal(r.inScopes, false, "not listed under My scopes / lenses");
  assert.equal(r.section, "My cameras", "its own section, right under My cameras");
  assert.ok(r.sub > 0);
  await page.reload(); await page.waitForFunction(() => typeof run === "function");
  assert.deepEqual(await ev(page, () => S.trains.filter(t => t.smart).map(t => t.smart)), ["Seestar S50"], "kept after reload");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("'Best smart telescope' in the Scope + camera list: only with one, ranks only smart telescopes", async () => {
  const { page, ctx, errors } = await open({ date: "2026-12-06", settings: { ...SYD } });
  await page.waitForFunction(() => results && results.length);
  const has = () => ev(page, () => [...document.querySelectorAll("#qRig option")].some(o => o.value === "smart"));
  assert.equal(await has(), false, "not offered with no smart telescope");
  await ev(page, () => { S.trains.push({ name: "DWARF mini", fl: 150, ap: 30, smart: "DWARF mini" }); save(); run(); });
  assert.equal(await has(), true);
  const badges = () => ev(page, () => [...document.querySelectorAll("#cards .badge.combo, #rows .badge.combo")].map(b => b.firstChild.textContent));
  const off = await badges();
  await page.selectOption("#qRig", "smart");
  const on = await ev(page, () => ({ tr: TR.map(t => t.cam), saved: S.rigPick }));
  assert.deepEqual(on.tr, ["Built-in Sony IMX662"]); assert.equal(on.saved, "smart");
  const b = await badges();
  assert.ok(b.length > 0, "targets listed for the mini");
  assert.ok(b.every(x => x === "DWARF mini"), "every target on the mini");
  await page.selectOption("#qRig", "");
  assert.deepEqual(await badges(), off, "back to the normal ranking");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Settings saved with the old 'Smart telescope only' tick box open on 'Best smart telescope'", async () => {
  const { page, ctx } = await open({ date: "2026-12-06", settings: { ...SYD, smartOnly: true, trains: [{ name: "Askar 200 f/4", fl: 200, ap: 50 }, { name: "DWARF mini", fl: 150, ap: 30, smart: "DWARF mini", eq: true }] } });
  await page.waitForFunction(() => results && results.length);
  assert.deepEqual(await ev(page, () => [S.rigPick, "smartOnly" in S, $("#qRig").value, TR.map(t => t.name)]), ["smart", false, "smart", ["DWARF mini"]]);
  await ctx.close();
});

test("Smart telescopes: sub length never longer than the unit allows, in EQ or alt-az mode", async () => {
  const { page, ctx } = await open({ date: "2026-12-06", settings: { ...SYD, maxSub: 600, minSub: 5 } });
  const r = await ev(page, () => {
    const lim = Object.fromEntries(SMART.map(m => [m.name, [m.maxExp, m.altazExp]]));
    S.swamp = 1e6; // a huge swamp factor wants very long subs
    const subs = eq => { S.trains = SMART.map(m => ({ name: m.name, fl: m.fl, ap: m.ap, smart: m.name, eq })); return rigs().map(t => [t.name, subFor(t, 21)]); };
    const eq = subs(true), az = subs(false);
    S.minSub = 600; const floor = subs(false);
    return { lim, eq, az, floor };
  });
  assert.deepEqual(r.lim, { "DWARF mini": [180, 15], "DWARF Draco": [300, 300], "Seestar S30": [60, 10], "Seestar S30 Pro": [60, 10], "Seestar S50": [60, 10], "Seestar S50 Pro": [60, 10] });
  for (const [n, sub] of r.eq) assert.equal(sub, r.lim[n][0], `${n} EQ capped at ${r.lim[n][0]} s`);
  for (const [n, sub] of r.az) assert.equal(sub, r.lim[n][1], `${n} alt-az capped at ${r.lim[n][1]} s`);
  for (const [n, sub] of r.floor) assert.equal(sub, r.lim[n][1], `${n}: a minimum sub above the limit still gives the limit`);
  await ctx.close();
});

test("Smart telescope EQ tick box: new ones start alt-az, ticking switches the limit; older ones keep EQ", async () => {
  const { page, ctx } = await open({ settings: { ...SYD, trains: [{ name: "Askar 200 f/4", fl: 200, ap: 50 }, { name: "DWARF mini", fl: 150, ap: 30, smart: "DWARF mini" }] } });
  assert.equal(await ev(page, () => S.trains.find(t => t.smart === "DWARF mini").eq), true, "added before the tick box: stays EQ");
  await ev(page, () => { const s = document.querySelector("#trainInputs").closest("section"); s.hidden = false; s.style.display = "block"; document.querySelectorAll("#settingsView fieldset.fold").forEach(f => f.classList.add("open")); buildSettings(); });
  await page.selectOption("#smartAdd", "Seestar S50");
  const row = () => ev(page, () => { const r = [...document.querySelectorAll("#smartInputs .trainRow")].pop(); return { eq: r.querySelector(".eqMode").checked, text: r.textContent.replace(/\s+/g, " "), max: rigs().find(t => t.name === "Seestar S50").maxExp }; });
  let r = await row();
  assert.equal(r.eq, false); assert.equal(r.max, 10); assert.match(r.text, /Longest sub: 10 s in alt-az mode/);
  await page.check("#smartInputs .trainRow:last-of-type .eqMode");
  r = await row();
  assert.equal(r.eq, true); assert.equal(r.max, 60); assert.match(r.text, /Longest sub: 60 s in EQ mode/);
  await page.reload(); await page.waitForFunction(() => typeof run === "function");
  assert.equal(await ev(page, () => S.trains.find(t => t.smart === "Seestar S50").eq), true, "kept after reload");
  await ctx.close();
});

test("Main-page EQ mode tick box: only while a smart telescope is chosen, sets every smart telescope", async () => {
  const { page, ctx } = await open({ date: "2026-12-06", settings: { ...SYD } });
  const st = () => ev(page, () => { const b = document.querySelector("#smartEq"), l = document.querySelector("#smartEqL");
    return { shown: l.getBoundingClientRect().width > 0, next: l.previousElementSibling && !/qRig/.test(l.previousElementSibling.innerHTML) ? l.previousElementSibling.id : null, on: b.checked, part: b.indeterminate,
      eq: S.trains.filter(t => t.smart).map(t => t.eq), max: rigs().filter(t => t.maxExp).map(t => t.maxExp) }; });
  assert.equal((await st()).shown, false, "hidden with no smart telescope");
  await ev(page, () => { S.trains.push({ name: "DWARF mini", fl: 150, ap: 30, smart: "DWARF mini", eq: false }, { name: "Seestar S50", fl: 250, ap: 50, smart: "Seestar S50", eq: true }); save(); run(); });
  assert.equal((await st()).shown, false, "hidden with Best for each target");
  await page.selectOption("#qRig", "smart");
  let r = await st();
  assert.equal(r.shown, true); assert.equal(r.next, null); assert.equal(r.part, true, "mixed: part-ticked");
  await page.click("#smartEq");
  r = await st(); assert.deepEqual(r.eq, [true, true]); assert.deepEqual(r.max, [180, 60]); assert.equal(r.on, true);
  await page.click("#smartEq");
  r = await st(); assert.deepEqual(r.eq, [false, false]); assert.deepEqual(r.max, [15, 10]); assert.equal(r.on, false);
  await page.selectOption("#qRig", await ev(page, () => rigKey(rigs().find(t => t.name === "Seestar S50"))));
  assert.equal((await st()).shown, true, "shown for one smart telescope too");
  await page.selectOption("#qRig", await ev(page, () => rigKey(rigs().find(t => t.name === "Askar 200 f/4"))));
  assert.equal((await st()).shown, false, "gone for an ordinary scope");
  await ctx.close();
});

test("Pack up at: windows stop at the pack-up time and only targets reaching n subs are listed", async () => {
  const { page, ctx, errors } = await open({ date: "2026-12-06", settings: { ...SYD } });
  await page.waitForFunction(() => results && results.length);
  const snap = () => ev(page, () => ({ n: document.querySelectorAll("#rows tr").length, pack: PACK,
    rows: [...document.querySelectorAll("#rows tr")].map(tr => results.find(r => r.o[0] === tr.dataset.id)).map(r => ({ id: r.o[0], end: r.aEnd ?? -1, subs: nSubs(r) })) }));
  const before = await snap();
  assert.equal(before.pack, -1);
  assert.equal(await ev(page, () => document.querySelector("#packNL").getBoundingClientRect().width > 0), false, "sub count hidden while imaging all night");
  const opts = await ev(page, () => [...document.querySelectorAll("#packSel option")].map(o => o.textContent));
  assert.equal(opts[0], "Image all night"); assert.equal(opts[1], "at 20:00"); assert.equal(opts[opts.length - 1], "at 05:00");
  await page.selectOption("#packSel", "23:00");
  assert.equal(await ev(page, () => document.querySelector("#packNL").getBoundingClientRect().width > 0), true, "sub count shown once a time is chosen");
  await page.fill("#packN", "100"); await page.dispatchEvent("#packN", "change");
  const after = await snap();
  const packTime = await ev(page, () => fmtTime(N.t[PACK]));
  assert.equal(packTime, "23:00", "pack-up step lands on 23:00");
  assert.ok(after.n > 0 && after.n < before.n, `fewer targets (${after.n} of ${before.n})`);
  for (const r of after.rows) { assert.ok(r.end < after.pack, `${r.id} window ends before pack-up`); assert.ok(r.subs >= 100, `${r.id} has ${r.subs} subs`); }
  const okIdx = await ev(page, () => { const r = results.find(x => x.aEnd != null); return track(r.o).pts.findIndex((q, i) => q.ok && i >= PACK); });
  assert.equal(okIdx, -1, "nothing counts after pack-up");
  await page.reload(); await page.waitForFunction(() => results && results.length);
  await setDate(page, "2026-12-06"); // a reload goes back to today; compare the same night
  assert.deepEqual(await ev(page, () => [S.packOn, S.packAt, S.packN, $("#packSel").value, $("#packN").value]), [true, "23:00", 100, "23:00", "100"]);
  await page.selectOption("#packSel", "");
  assert.equal((await snap()).n, before.n, "unticked: back to the whole night");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Pack up at a time after dark ends, or a time past midnight, still works", async () => {
  const { page, ctx } = await open({ date: "2026-12-06", settings: { ...SYD, packOn: true, packAt: "01:30", packN: 1 } });
  await page.waitForFunction(() => results && results.length);
  assert.equal(await ev(page, () => fmtTime(N.t[PACK])), "01:30");
  await ev(page, () => { S.packAt = "11:00"; run(); });
  assert.equal(await ev(page, () => PACK > N.de), true, "a morning pack-up is after dark ends: the whole night counts");
  await ctx.close();
});

test("Main-page Scope + camera dropdown: best per target, or plan the night on one pairing", async () => {
  const { page, ctx, errors } = await open({ date: "2026-12-06", settings: { ...SYD } });
  await page.waitForFunction(() => results && results.length);
  const opts = await ev(page, () => [...document.querySelectorAll("#qRig option")].map(o => o.textContent));
  assert.equal(opts[0], "Best for each target");
  assert.equal(opts.length, 1 + (await ev(page, () => rigs().length)), "one option per pairing");
  const badges = () => ev(page, () => [...document.querySelectorAll("#rows .badge.combo")].map(b => b.firstChild.textContent));
  const best = await badges();
  assert.ok(new Set(best).size > 1, "best-per-target uses several scopes");
  const key = await ev(page, () => rigKey(rigs().find(t => t.name === "Askar 200 f/4")));
  await page.selectOption("#qRig", key);
  const one = await badges();
  assert.ok(one.length > 0 && one.every(b => b === "Askar 200 f/4"), "every target on the chosen pairing");
  assert.equal(await ev(page, () => TR.length), 1);
  await page.reload(); await page.waitForFunction(() => results && results.length);
  await setDate(page, "2026-12-06"); // a reload goes back to today; compare the same night
  assert.equal(await ev(page, () => $("#qRig").value), key, "remembered");
  await ev(page, () => { S.trains.push({ name: "DWARF mini", fl: 150, ap: 30, smart: "DWARF mini", eq: true }); save(); run(); });
  const opts2 = await ev(page, () => [...document.querySelectorAll("#qRig option")].map(o => o.textContent));
  assert.deepEqual(opts2.slice(0, 2), ["Best for each target", "Best smart telescope"]);
  assert.equal(opts2[opts2.length - 1], "DWARF mini + built-in camera");
  await page.selectOption("#qRig", "");
  assert.deepEqual(await badges(), best, "same badges as before");
  assert.ok((await ev(page, () => TR.length)) > 1, "back to best for each target");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("The list is never searched: Find a target only looks things up, the app still suggests", async () => {
  const { page, ctx, errors } = await open({ date: "2026-12-06", settings: { ...SYD } });
  await page.waitForFunction(() => results && results.length);
  assert.equal(await ev(page, () => document.querySelectorAll("input[type=search]").length), 1, "only Find a target");
  const rows = () => ev(page, () => [...document.querySelectorAll("#rows tr")].map(tr => tr.dataset.id).join());
  const before = await rows();
  assert.ok(before.length > 0);
  await page.fill("#find", "Lagoon");
  assert.equal(await rows(), before, "typing in Find leaves tonight's list as it is");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Pack up time saved off the half-hour grid is kept as a choice", async () => {
  const { page, ctx } = await open({ date: "2026-12-06", settings: { ...SYD, packOn: true, packAt: "23:15", packN: 5 } });
  await page.waitForFunction(() => results && results.length);
  assert.deepEqual(await ev(page, () => [$("#packSel").value, fmtTime(N.t[PACK])]), ["23:15", "23:15"]);
  await ctx.close();
});

test("Settings has a Troubleshooting section with the Firefox keep-data steps", async () => {
  const { page, ctx, errors } = await open({});
  const t = await ev(page, () => { const f = document.querySelector("#trouble"); return f && { legend: f.querySelector("legend .fT").textContent, n: f.querySelectorAll("details").length, text: f.textContent.replace(/\s+/g, " ") }; });
  assert.ok(t, "Troubleshooting fieldset exists");
  assert.equal(t.legend, "Troubleshooting");
  assert.equal(t.n, 3);   // the "Use my location is blocked" entry went with GPS
  assert.match(t.text, /This app uses your mobile data/);
  assert.match(t.text, /History → Choose what you want Firefox to remember → Manage Exceptions/);
  assert.match(t.text, /https:\/\/dr-shoznum\.github\.io/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Moon bar: white exactly while the Moon is up, one short line above it", async () => {
  const { page, ctx, errors } = await open({ date: "2026-12-20" });
  await page.waitForSelector("#clouds .moonBar", { timeout: 5000 });
  const m = await ev(page, () => {
    const i0 = N.ss < N.ds ? N.ss : N.ds, len = N.t[N.de] - N.t[i0];
    let upMs = 0; for (let i = i0; i < N.de; i++) if (N.mAlt[i] > 0) upMs += N.t[i + 1] - N.t[i];
    const segs = [...document.querySelectorAll("#clouds .moonBar b")].reduce((s, b) => s + parseFloat(b.style.width), 0);
    return { want: upMs / len * 100, got: segs, lbl: document.querySelector("#clouds .barLbl").textContent.trim(), moonRow: !!document.querySelector(".moonRow") };
  });
  assert.ok(Math.abs(m.want - m.got) < 2, `moon up ${m.want.toFixed(1)}% of the bar, drawn ${m.got.toFixed(1)}%`);
  assert.match(m.lbl, /^Moon \d+%$/, "just the Moon's percentage; its phases are behind ⓘ");
  assert.equal(m.moonRow, false, "the old moon block is gone");
  // no down/up key beside it: the ⓘ text says what the bar's colours mean
  assert.equal(await ev(page, () => !!document.querySelector("#clouds .ccKey .mDown")), false, "no Moon key");
  assert.match(await page.textContent("#moonNote"), /light while the Moon is up, grey while it is down/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("A 'now' mark sits on both bars at the current time, tonight only", async () => {
  const ctx = await browser.newContext({ serviceWorkers: "block" });
  await ctx.addInitScript(s => localStorage.setItem("astroTargets.v1", s), JSON.stringify(SYD));
  await ctx.route("**/*", r => { const u = r.request().url(); if (u.startsWith(base)) return r.continue();
    if (u.includes("open-meteo")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(forecastFor(u)) }); return r.abort(); });
  const page = await ctx.newPage(); const errors = []; page.on("pageerror", e => errors.push(e.message));
  await page.clock.install({ time: new Date(sydDate() + "T12:30:00Z") });   // 23:30 tonight in Sydney
  await page.goto(base); await page.waitForFunction(() => typeof run === "function");
  await page.waitForSelector("#clouds .cloudBar", { timeout: 5000 });
  const m = await page.evaluate(() => { const i0 = N.ss < N.ds ? N.ss : N.ds, want = (Date.now() - N.t[i0]) / (N.t[N.de] - N.t[i0]) * 100;
    return { n: document.querySelectorAll("#clouds .nowMk").length, lbl: !!document.querySelector("#clouds .csNow"), want, got: [...document.querySelectorAll("#clouds .nowMk")].map(e => parseFloat(e.style.left)) }; });
  assert.equal(m.n, 2, "on the cloud bar and the Moon bar");
  assert.ok(m.lbl, "'now' on the time scale");
  for (const g of m.got) assert.ok(Math.abs(g - m.want) < 0.1);
  await setDate(page, sydDate(3));
  assert.equal(await page.evaluate(() => document.querySelectorAll("#clouds .nowMk").length), 0, "not on another night");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Source holds no personal email", async () => {
  const src = fs.readdirSync(ROOT).filter(f => /\.(html|js|md|webmanifest)$/.test(f)).map(f => fs.readFileSync(path.join(ROOT, f), "utf8")).join("\n");
  assert.ok(!/@gmail\.com/.test(src), "no personal email");
});

// ---------------------------------------------------------------- settings file, reset, red mode

test("Export then Import on a fresh device restores everything", async () => {
  const a = await open();
  await a.page.evaluate(() => { S.trains.push({ name: "Test 1000", fl: 1000, ap: 200 }); S.filter = "Other"; S.filterF = 0.2; S.gapSub = 9; S.horizon = [1, 2, 3, 4, 5, 6, 7, 8]; save(); });
  await openSettings(a.page);
  const [dl] = await Promise.all([a.page.waitForEvent("download"), a.page.click("#exportS")]);
  const file = path.join(require("node:os").tmpdir(), `tt-settings-${process.pid}.json`);
  await dl.saveAs(file);
  assert.equal(dl.suggestedFilename(), "tonights-targets-settings.json");
  const want = await ev(a.page, () => JSON.stringify(S));
  await a.ctx.close();

  const b = await open({ settings: null });
  b.page.on("dialog", d => d.accept());
  await b.page.setInputFiles("#importFile", file);
  await b.page.waitForFunction(() => S.lat != null, null, { timeout: 5000 });
  const got = await ev(b.page, () => JSON.stringify(S));
  assert.deepEqual(JSON.parse(got), JSON.parse(want));
  assert.deepEqual(b.errors, []);
  fs.unlinkSync(file);
  await b.ctx.close();
});

test("First visit: Load settings file restores an export in one tap, with no question", async () => {
  const a = await open();
  await a.page.evaluate(() => { S.locations = [{ name: "Robertson", lat: -34.59, lon: 150.6, tz: "Australia/Sydney", sqm: 21.3, horizon: [5, 6, 7, 8, 9, 10, 11, 12] }]; S.locName = "Robertson"; S.lat = -34.59; S.lon = 150.6; S.horizon = [5, 6, 7, 8, 9, 10, 11, 12]; save(); });
  await openSettings(a.page);
  const [dl] = await Promise.all([a.page.waitForEvent("download"), a.page.click("#exportS")]);
  const file = path.join(require("node:os").tmpdir(), `tt-first-${process.pid}.json`);
  await dl.saveAs(file);
  const want = await ev(a.page, () => JSON.stringify(S));
  await a.ctx.close();

  const b = await open({ settings: null });
  const asked = []; b.page.on("dialog", d => { asked.push(d.message()); d.accept(); });
  assert.ok(await b.page.isVisible("#needImport"), "the button is on the first-visit screen");
  const [fc] = await Promise.all([b.page.waitForEvent("filechooser"), b.page.click("#needImport")]);
  await fc.setFiles(file);
  await b.page.waitForFunction(() => S.locName === "Robertson", null, { timeout: 5000 });
  assert.deepEqual(JSON.parse(await ev(b.page, () => JSON.stringify(S))), JSON.parse(want));
  assert.ok(!(await b.page.isVisible("#needLoc")), "the first-visit screen is gone");
  assert.deepEqual(asked, [], "nothing to replace, so no question");
  assert.deepEqual(b.errors, []);
  fs.unlinkSync(file);
  await b.ctx.close();
});

test("Phone Settings: every section has a green border and nothing sticks out of it (long camera and filter names included)", async () => {
  for (const width of [360, 390, 430]) {
    const { page, ctx, errors } = await open({ viewport: { width, height: 844 }, context: { isMobile: true, hasTouch: true } });
    await openSettings(page);
    const r = await ev(page, () => {
      document.querySelectorAll("#settingsView details").forEach(d => d.open = true);
      const good = getComputedStyle(document.documentElement).getPropertyValue("--good").trim(), probe = document.createElement("i");
      probe.style.color = good; document.body.append(probe); const green = getComputedStyle(probe).color; probe.remove();
      const top = [...document.querySelectorAll("#settingsView fieldset")].filter(f => !f.parentElement.closest("fieldset")), out = [];
      for (const f of top) { const fr = f.getBoundingClientRect(), cs = getComputedStyle(f), inner = fr.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight);
        for (const e of f.querySelectorAll("input,select,button,textarea,label")) if (e.offsetParent && e.getBoundingClientRect().right > inner + 0.5) out.push(`${f.querySelector("legend").textContent}: ${e.id || e.tagName}`); }
      return { n: top.length, green, borders: top.map(f => getComputedStyle(f).borderTopColor), widths: top.map(f => getComputedStyle(f).borderTopWidth), out, page: document.documentElement.scrollWidth, sel: ["#camAdd", "#filterSel"].map(s => document.querySelector(s).options.length) };
    });
    assert.ok(r.n >= 8, "every settings section");
    assert.ok(r.sel.every(k => k > 5), "the long camera and filter lists are filled");
    r.borders.forEach(b => assert.equal(b, r.green, `${width}px: green border`));
    r.widths.forEach(w => assert.equal(w, "1px", `${width}px: a thin 1 px border`));
    assert.deepEqual(r.out, [], `${width}px: nothing wider than its section`);
    assert.ok(r.page <= width, `${width}px: page ${r.page}`);
    // Night mode: the same borders go red with everything else
    const red = await ev(page, () => { document.documentElement.setAttribute("data-red", ""); return getComputedStyle(document.querySelector("#settingsView fieldset")).borderTopColor; });
    assert.equal(red, "rgb(255, 80, 80)");
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test("Settings: each section's help is hidden behind an ⓘ inside the section, and tapping it shows and hides that section's help only", async () => {
  const { page, ctx, errors } = await open({ viewport: { width: 390, height: 844 }, context: { isMobile: true, hasTouch: true } });
  await openSettings(page);
  const st = () => ev(page, () => [...document.querySelectorAll("#settingsView fieldset")].filter(f => f.querySelector(".help")).map(f => ({
    name: f.querySelector("legend .fT").textContent, btn: !!f.querySelector(":scope > .helpBar .infoBtn") && !f.querySelector("legend .infoBtn"),
    shown: [...f.querySelectorAll(".help")].filter(h => h.getBoundingClientRect().height > 0).length, n: f.querySelectorAll(".help").length })));
  let s = await st();
  assert.ok(s.length >= 7, "sections with help");
  for (const x of s) { assert.ok(x.btn, `${x.name} has an ⓘ`); assert.equal(x.shown, 0, `${x.name}: help hidden at first`); }
  assert.ok(await page.isVisible("#coordRead") && await page.isVisible("#locNow"), "live status lines stay visible");
  await page.click("#settingsView fieldset:has(#coordV) .helpBar .infoBtn");
  s = await st();
  assert.equal(s[0].shown, s[0].n, "Location's help shown");
  assert.ok(s.slice(1).every(x => x.shown === 0), "other sections stay folded");
  assert.match(await page.textContent("#settingsView fieldset:has(#coordV)"), /long-press your site/);
  assert.equal(await page.getAttribute("#settingsView fieldset:has(#coordV) .helpBar .infoBtn", "aria-expanded"), "true");
  await page.click("#settingsView fieldset:has(#coordV) .helpBar .infoBtn");
  assert.equal((await st())[0].shown, 0, "tapped again: hidden");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Settings sections fold behind chevrons: all closed on opening, one open at a time, a summary when closed, Location open on a first visit", async () => {
  const locs = [{ name: "Robertson", lat: -34.5912, lon: 150.6013, tz: "Australia/Sydney", sqm: 21.3, horizon: [10, 15, 25, 5, 0, 0, 8, 12] }];
  const { page, ctx, errors } = await open({ viewport: { width: 390, height: 844 }, context: { isMobile: true, hasTouch: true },
    settings: { ...SYD, lat: -34.5912, lon: 150.6013, locName: "Robertson", locations: locs, horizon: [10, 15, 25, 5, 0, 0, 8, 12] } });
  await page.click("#openSettings"); await page.waitForTimeout(200);    // the real button, not the test helper that unfolds
  const st = () => ev(page, () => [...document.querySelectorAll("#settingsView fieldset.fold")].map(f => ({ name: f.querySelector(".fT").textContent, open: f.classList.contains("open"),
    sum: f.querySelector(".fS").textContent, visible: [...f.querySelectorAll("input,select,button")].filter(e => !e.closest("legend") && e.getBoundingClientRect().height > 0).length })));
  let s = await st();
  assert.ok(s.length >= 10, "every section folds");
  for (const x of s) { assert.equal(x.open, false, `${x.name} closed`); assert.equal(x.visible, 0, `${x.name}: nothing to touch while closed`); assert.ok(x.sum.length > 0, `${x.name} has a summary`); }
  const sum = n => s.find(x => x.name.startsWith(n)).sum;
  assert.equal(sum("Location"), "Robertson · 34.5912° S, 150.6013° E");
  assert.equal(sum("Horizon"), "highest 25° (E) · minimum 20°");
  // open Horizon: its sliders appear; then My cameras: Horizon closes again
  await page.click("fieldset:has(#horizonInputs) .foldBtn");
  s = await st(); assert.deepEqual(s.filter(x => x.open).map(x => x.name), ["Horizon (obstructed up to this altitude °)"]);
  assert.ok(s.find(x => x.open).visible >= 16, "sliders and boxes shown");
  await page.click("fieldset:has(#myCams) .foldBtn");
  s = await st(); assert.deepEqual(s.filter(x => x.open).map(x => x.name), ["My cameras"], "one open at a time");
  // a change shows in the summary as soon as it is saved
  await page.click("fieldset:has(#horizonInputs) .foldBtn");
  await page.fill("#horizonInputs label:nth-child(4) input[type=number]", "30"); await page.dispatchEvent("#horizonInputs label:nth-child(4) input[type=number]", "change");
  await page.click("fieldset:has(#horizonInputs) .foldBtn");
  s = await st(); assert.equal(sum("Horizon"), "highest 30° (SE) · minimum 20°"); assert.equal(s.filter(x => x.open).length, 0, "tapping the heading again closes it");
  // leaving and coming back: everything closed again
  await page.click("fieldset:has(#myCams) .foldBtn"); await page.click("#back"); await page.waitForTimeout(150); await page.click("#openSettings"); await page.waitForTimeout(150);
  assert.equal((await st()).filter(x => x.open).length, 0);
  assert.deepEqual(errors, []);
  await ctx.close();
  // first visit: Location is open, and Enter coordinates lands in its box
  const b = await open({ settings: null, viewport: { width: 390, height: 844 } });
  await b.page.click("#needManual"); await b.page.waitForTimeout(300);
  assert.deepEqual(await ev(b.page, () => [...document.querySelectorAll("#settingsView fieldset.open .fT")].map(x => x.textContent)), ["Location"]);
  assert.equal(await ev(b.page, () => document.activeElement.id), "coordV");
  await b.ctx.close();
});

test("Phone Settings: Buy me a coffee and Back to targets share one row, same height and width", async () => {
  for (const width of [360, 390, 430]) {
    const { page, ctx, errors } = await open({ viewport: { width, height: 844 }, context: { isMobile: true, hasTouch: true } });
    await openSettings(page);
    const r = await ev(page, () => ["#donate", "#back"].map(s => { const b = document.querySelector(s).getBoundingClientRect(); return { top: b.top, h: b.height, w: b.width, hidden: document.querySelector(s).hidden }; }));
    if (r[0].hidden) { await ctx.close(); continue; }
    assert.ok(Math.abs(r[0].top - r[1].top) < 1, `${width}px: one row (${r[0].top} vs ${r[1].top})`);
    assert.ok(Math.abs(r[0].h - r[1].h) < 1, `${width}px: same height`);
    assert.ok(Math.abs(r[0].w - r[1].w) < 1, `${width}px: same width`);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test("Import refuses a file that isn't ours, and fixes a bad time zone", async () => {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "tt-"));
  const junk = path.join(dir, "junk.json"), badTz = path.join(dir, "tz.json");
  fs.writeFileSync(junk, JSON.stringify({ hello: 1 }));
  fs.writeFileSync(badTz, JSON.stringify({ app: "tonights-targets", v: 1, settings: { ...SYD, tz: "Mars/Olympus", trains: [{ name: "A", fl: 200, ap: 50 }] } }));
  const { page, ctx } = await open();
  const msgs = []; page.on("dialog", d => { msgs.push(d.message()); d.accept(); });
  await page.setInputFiles("#importFile", junk); await page.waitForTimeout(300);
  assert.match(msgs[0], /isn't a settings file/);
  assert.equal(await ev(page, () => S.trains.length), 4, "nothing replaced");
  await page.setInputFiles("#importFile", badTz);
  await page.waitForFunction(() => S.trains.some(t => t.name === "A"), null, { timeout: 5000 });
  assert.notEqual(await ev(page, () => S.tz), "Mars/Olympus");
  fs.rmSync(dir, { recursive: true });
  await ctx.close();
});

test("Reset asks first, then clears the location and restores defaults", async () => {
  const { page, ctx, errors } = await open({ settings: { ...SYD, gapSub: 20, filterF: 0.07 } });
  await openSettings(page);
  page.once("dialog", d => d.dismiss());
  await page.click("#reset"); await page.waitForTimeout(200);
  assert.equal(await ev(page, () => S.lat), SYD.lat, "cancel keeps everything");
  const msg = []; page.once("dialog", d => { msg.push(d.message()); d.accept(); });
  await page.click("#reset"); await page.waitForTimeout(500);
  assert.match(msg[0], /location/);
  const s = await ev(page, () => ({ lat: S.lat, gap: S.gapSub, f: filterF(), cams: S.cameras.length, my: S.myCams }));
  assert.equal(s.lat, null);
  assert.equal(s.gap, 5);
  assert.equal(s.f, 1);
  assert.ok(s.cams > 30);
  assert.equal(s.my.length, 1);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("A filter factor saved without a filter name does not break the page", async () => {
  const { page, ctx, errors } = await open({ settings: { ...SYD, filterF: 0.07 }, date: "2026-12-06" });
  assert.match(await ev(page, () => document.querySelector("#filterNote").textContent), /own factor, ×0\.07/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Asks the browser to keep its data, once there is a location (never before)", async () => {
  for (const [settings, want] of [[SYD, 1], [null, 0]]) {
    const ctx = await browser.newContext({ serviceWorkers: "block" });
    await ctx.addInitScript(() => { window.__persist = 0; const st = navigator.storage;
      st.persisted = () => Promise.resolve(false); st.persist = () => { window.__persist++; return Promise.resolve(true); }; });
    await ctx.route("**/*", r => r.request().url().startsWith(base) ? r.continue() : r.abort());
    if (settings) await ctx.addInitScript(s => localStorage.setItem("astroTargets.v1", s), JSON.stringify(settings));
    const page = await ctx.newPage(); const errors = []; page.on("pageerror", e => errors.push(e.message));
    await page.goto(base); await page.waitForFunction(() => typeof run === "function"); await page.waitForTimeout(300);
    await page.evaluate(() => { save(); save(); });
    assert.equal(await page.evaluate(() => window.__persist), want, settings ? "with a location" : "first visit");
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

// ---------------------------------------------------------------- horizon measuring

test("Camera aim from device orientation: level north/east/west, tilted up", async () => {
  const { page, ctx } = await open();
  const r = await ev(page, () => [[0, 90, 0], [270, 90, 0], [90, 90, 0], [0, 120, 0], [0, 60, 0], [45, 100, 0]].map(([a, b, g]) => camAim(a, b, g)).map(o => [Math.round(o.az) % 360, Math.round(o.alt) + 0]));
  assert.deepEqual(r, [[0, 0], [90, 0], [270, 0], [0, 30], [0, -30], [315, 10]]);
  await ctx.close();
});

// angles that point the camera at azimuth az, altitude alt (phone upright, no roll)
const aim = (az, alt) => ({ alpha: (360 - az) % 360, beta: 90 + alt, gamma: 0 });

test("Horizon sweep with a compass fills the sliders with the highest point per direction", async () => {
  const { page, ctx, errors } = await open({ context: { permissions: [] } });
  page.on("dialog", d => d.accept());
  await openSettings(page);
  await page.click("#hzOpen");
  const send = (type, o, extra = {}) => page.evaluate(([t, o, x]) => dispatchEvent(new DeviceOrientationEvent(t, { ...o, absolute: t === "deviceorientationabsolute", ...x })), [type, o, extra]);
  await send("deviceorientationabsolute", aim(0, 10));
  assert.equal(await page.textContent("#hzGo"), "Start");
  await page.click("#hzGo");
  // tree line: direction k (N, NE, …) peaks at 5k+3°, lower in between; the plain (non-compass) event must be ignored
  for (let az = 0; az < 360; az += 3) {
    const k = Math.round(az / 45) % 8, d = Math.abs(((az - k * 45 + 540) % 360) - 180);
    const alt = 5 * k + 3 - d * 0.1;   // d: degrees from that direction's centre
    await send("deviceorientationabsolute", aim(az, alt));
    await send("deviceorientation", { alpha: 123, beta: 170, gamma: 0 });
  }
  assert.equal(await page.textContent("#hzGo"), "Done");
  await page.click("#hzGo"); await page.waitForTimeout(200);
  assert.deepEqual(await ev(page, () => S.horizon), [3, 8, 13, 18, 23, 28, 33, 38]);
  assert.ok(await page.isHidden("#hzm"));
  const sliders = await ev(page, () => [...document.querySelectorAll("#horizonInputs input[type=number]")].map(i => +i.value));
  assert.deepEqual(sliders, [3, 8, 13, 18, 23, 28, 33, 38], "sliders show it, and stay editable");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("iPhone-style compass heading works too", async () => {
  const { page, ctx } = await open();
  page.on("dialog", d => d.accept());
  await openSettings(page);
  await page.click("#hzOpen");
  const send = (heading, alt) => page.evaluate(([h, alt]) => { const e = new DeviceOrientationEvent("deviceorientation", { alpha: 0, beta: 90 + alt, gamma: 0 }); Object.defineProperty(e, "webkitCompassHeading", { value: h }); dispatchEvent(e); }, [heading, alt]);
  await send(0, 5); await page.click("#hzGo");
  for (let h = 0; h < 360; h += 5) await send(h, h >= 160 && h <= 200 ? 25 : 5);
  await page.click("#hzGo"); await page.waitForTimeout(200);
  assert.deepEqual(await ev(page, () => S.horizon), [5, 5, 5, 5, 25, 5, 5, 5]);
  await ctx.close();
});

test("No compass: face each direction and tap Mark; Cancel changes nothing", async () => {
  const { page, ctx } = await open({ settings: { ...SYD, horizon: [1, 1, 1, 1, 1, 1, 1, 1] } });
  page.on("dialog", d => d.accept());
  await openSettings(page);
  await page.click("#hzOpen");
  await page.evaluate(() => dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 10, beta: 95, gamma: 0 })));
  await page.click("#hzCancel");
  assert.deepEqual(await ev(page, () => S.horizon), [1, 1, 1, 1, 1, 1, 1, 1]);
  await page.click("#hzOpen");
  await page.evaluate(() => dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 10, beta: 95, gamma: 0 })));
  await page.waitForTimeout(2800);
  assert.equal(await page.textContent("#hzGo"), "Mark N");
  for (let k = 0; k < 8; k++) {
    await page.evaluate(alt => dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 10, beta: 90 + alt, gamma: 0 })), k * 2);
    await page.click("#hzGo");
  }
  assert.equal(await page.textContent("#hzGo"), "Use these");
  await page.click("#hzGo"); await page.waitForTimeout(200);
  assert.deepEqual(await ev(page, () => S.horizon), [0, 2, 4, 6, 8, 10, 12, 14]);
  await ctx.close();
});

test("A measured horizon is saved to the location being edited", async () => {
  const locs = [{ name: "Sydney", lat: -33.87, lon: 151.21, tz: "Australia/Sydney", sqm: 19, horizon: [0, 0, 0, 0, 0, 0, 0, 0] }];
  const { page, ctx } = await open({ settings: { ...SYD, locName: "Sydney", locations: locs } });
  page.on("dialog", d => d.accept());
  await openSettings(page);
  await page.click("#hzOpen");
  const send = (az, alt) => page.evaluate(o => dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", { ...o, absolute: true })), aim(az, alt));
  await send(0, 12); await page.click("#hzGo");
  for (let az = 0; az < 360; az += 10) await send(az, 12);
  await page.click("#hzGo"); await page.waitForTimeout(200);
  assert.deepEqual(await ev(page, () => S.locations[0].horizon), [12, 12, 12, 12, 12, 12, 12, 12]);
  await ctx.close();
});

test("Red mode is remembered", async () => {
  const { page, ctx } = await open();
  await page.click("#red");
  await page.reload(); await page.waitForFunction(() => typeof run === "function");
  assert.ok(await ev(page, () => document.documentElement.hasAttribute("data-red")));
  await ctx.close();
});

test("Calibration boxes, table sort and red mode are saved (so they go in the export too)", async () => {
  const { page, ctx, errors } = await open();
  await page.click("#red");
  await openSettings(page);
  await page.evaluate(() => { for (const [id, v] of [["calExp", "60"], ["calBg", "660"], ["calBias", "500"], ["calAlt", "80"]]) {
    const el = document.querySelector("#" + id); el.value = v; el.dispatchEvent(new Event("change")); } });
  await page.click("#back");
  const th = await ev(page, () => [...document.querySelectorAll("#head th")].find(t => t.dataset.k === "name") ? "name" : document.querySelector("#head th").dataset.k);
  await page.click(`#head th[data-k="${th}"]`);
  const before = await ev(page, () => [S.red, S.cal, S.sortKey, S.sortAsc]);
  assert.equal(before[0], true); assert.equal(before[1].calBg, "660"); assert.equal(before[2], th);
  await page.reload(); await page.waitForFunction(() => typeof run === "function");
  assert.ok(await ev(page, () => document.documentElement.hasAttribute("data-red")), "red mode kept");
  assert.deepEqual(await ev(page, () => [["calExp", "calBg", "calBias", "calAlt"].map(id => document.querySelector("#" + id).value), sortKey, sortAsc]),
    [["60", "660", "500", "80"], before[2], before[3]], "calibration boxes and sort kept");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Red mode saved by an older version (its own key) still opens red", async () => {
  const { page, ctx } = await open();
  await page.evaluate(() => localStorage.setItem("astroTargets.v1.red", "1"));
  await page.reload(); await page.waitForFunction(() => typeof run === "function");
  assert.ok(await ev(page, () => document.documentElement.hasAttribute("data-red") && S.red === true));
  await ctx.close();
});

test("West of meridian too: a tick box on the main page, saved, and it changes the list", async () => {
  const { page, ctx, errors } = await open({ date: "2026-12-06" });
  assert.equal(await ev(page, () => !!document.querySelector("#filterBar #fWest") && !document.querySelector("#settingsView #fWest")), true, "on the main bar, not in Settings");
  assert.equal(await page.isChecked("#fWest"), true, "ticked by default");
  const count = () => ev(page, () => document.querySelectorAll("#rows tr[data-id]").length);
  const on = await count();
  await page.click("#fWest"); await page.waitForTimeout(200);
  const off = await count();
  assert.ok(off < on, `unticked lists fewer (${off} < ${on})`);
  await page.reload(); await page.waitForFunction(() => typeof run === "function");
  assert.equal(await page.isChecked("#fWest"), false, "kept after a reload");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Phone: hidden filter-bar items stay hidden ('at least N subs' only with a pack-up time)", async () => {
  const { page, ctx } = await open({ viewport: { width: 375, height: 812 } });
  assert.equal(await page.isVisible("#packNL"), false, "Image all night: no sub count");
  const opt = await ev(page, () => [...document.querySelectorAll("#packSel option")].find(o => o.value).value);
  await page.selectOption("#packSel", opt); await page.waitForTimeout(150);
  assert.equal(await page.isVisible("#packNL"), true, "with a pack-up time: shown");
  await ctx.close();
});

test("No contact link or email in the app", async () => {
  const { page, ctx } = await open();
  await openSettings(page);
  assert.equal(await ev(page, () => document.querySelectorAll('a[href*="/issues"], a[href^="mailto:"], #suggest').length), 0);
  await ctx.close();
});

test("Every view renders with no script errors (desktop and phone, through the year)", async () => {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 375, height: 800 }]) {
    const { page, ctx, errors } = await open({ viewport });
    for (const d of ["2026-03-20", "2026-06-21", "2026-09-22", "2026-12-21"]) {
      await setDate(page, d);
      assert.ok(await ev(page, () => results.length > 100), `results on ${d}`);
    }
    await page.click(viewport.width > 500 ? "#rows tr" : "#cards .tcard");
    await page.waitForTimeout(200);
    assert.ok(await page.isVisible("#chartBox"));
    await openSettings(page);
    assert.ok(await page.isVisible("#settingsView"));
    assert.deepEqual(errors, [], `errors at ${viewport.width}px`);
    await ctx.close();
  }
});

test("Tapping a target shows its altitude chart with rise / flip / set", async () => {
  const { page, ctx, errors } = await open({ date: "2026-12-06" });
  await page.click('#rows tr[data-id="M42"]'); await page.waitForTimeout(300);
  const c = await ev(page, () => { const cv = document.querySelector("#chart"), d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data;
    let lit = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 1] > 150 && d[i] < 120) lit++;   // green curve pixels
    return { w: cv.width, lit, cap: document.querySelector("#altCap").textContent }; });
  assert.ok(c.w > 100, "canvas sized");
  assert.ok(c.lit > 50, "curve drawn");
  assert.match(c.cap, /Highest \d+°/);
  assert.match(c.cap, /Rises above your horizon \d\d:\d\d|Already up at sunset/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Where to look: every half hour of darkness, direction and height agree with the chart's track", async () => {
  const { page, ctx, errors } = await open({ date: "2026-12-06" });
  await page.click('#rows tr[data-id="M42"]'); await page.waitForTimeout(300);
  const r = await ev(page, () => {
    const o = CAT.find(c => c[0] === "M42"), { pts } = track(o);
    const cells = [...document.querySelectorAll("#lookRow .lk")].map(c => ({ t: c.children[0].textContent, dir: c.children[1].textContent, alt: +c.dataset.alt, az: c.dataset.az == null ? null : +c.dataset.az, fist: c.children[3].textContent, off: c.classList.contains("off") }));
    const times = lookTimes();
    // the 5-minute track interpolated to each half hour
    const ref = times.map(ms => { const i = N.t.findIndex(t => t > ms), f = (ms - N.t[i - 1]) / (N.t[i] - N.t[i - 1]); return pts[i - 1].alt * (1 - f) + pts[i].alt * f; });
    return { cells, times, ref, ds: N.dsT, de: N.deT, dir: cells.map(c => c.az == null ? null : dir16(c.az)) };
  });
  assert.ok(r.cells.length >= 10, `a strip through the night (${r.cells.length})`);
  r.cells.forEach(c => assert.match(c.t, /^\d\d:(00|30)$/, "on the half hour"));
  r.times.forEach((t, i) => { if (i) assert.equal(t - r.times[i - 1], 1800000); });
  assert.ok(r.times[0] >= r.ds - 60000 && r.times[0] - r.ds < 1800000, "starts at the first half hour of darkness");
  assert.ok(r.times.at(-1) <= r.de && r.de - r.times.at(-1) < 1800000, "ends at the last half hour of darkness");
  r.cells.forEach((c, i) => assert.ok(Math.abs(c.alt - r.ref[i]) < 0.3, `${c.t}: ${c.alt} vs track ${r.ref[i].toFixed(2)}`));
  r.cells.forEach((c, i) => { if (c.az != null) assert.equal(c.dir, r.dir[i]); });
  // Sydney: Orion's Nebula (dec -5.4°) rises in the east and crosses due north at 90 - |-33.87 + 5.39| = 61.5°
  const top = r.cells.reduce((m, c) => c.alt > m.alt ? c : m);
  assert.ok(Math.abs(top.alt - 61.5) < 1.5, `highest ${top.alt}`);
  assert.match(top.dir, /^(N|NNE|NNW)$/);
  assert.match(r.cells.find(c => c.alt > 0).dir, /^(E|ENE|ESE)$/);
  assert.match(top.fist, /^6(½)? fists$/);
  assert.deepEqual(errors, []);
  await ctx.close();
  // on a phone the strip scrolls sideways inside the chart box; it never widens the page
  const ph = await open({ date: "2026-12-06", viewport: { width: 390, height: 844 } });
  await ph.page.click('#cards .tcard[data-id="M42"]'); await ph.page.waitForTimeout(300);
  const w = await ev(ph.page, () => ({ page: document.documentElement.scrollWidth, box: document.querySelector("#altBox").getBoundingClientRect().right, row: document.querySelector("#lookRow").scrollWidth }));
  assert.ok(w.row > 390, "the strip is wider than the phone (so it must scroll)");
  assert.ok(w.page <= 390 && w.box <= 390, `page ${w.page}, chart box right edge ${w.box}`);
  assert.deepEqual(ph.errors, []);
  await ph.ctx.close();
});

test("A polar night with no darkness does not break the page", async () => {
  const { page, ctx, errors } = await open({ settings: { lat: 69.65, lon: 18.96, tz: "Europe/Oslo" }, date: "2026-06-21" });
  assert.equal(await ev(page, () => N.ds), -1);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Offline files listed in sw.js exist", () => {
  const sw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  const files = JSON.parse(sw.match(/FILES\s*=\s*(\[[^\]]*\])/)[1].replace(/'/g, '"'));
  for (const f of files) if (f !== "./") assert.ok(fs.existsSync(path.join(ROOT, f)), f);
  assert.match(sw, /CACHE = "tonights-targets-v\d+\.\d+\.\d+"/);
});

test("Northern skies: the big northern targets are listed (London, October)", async () => {
  const { page, ctx } = await open({ settings: { lat: 51.5, lon: -0.13, tz: "Europe/London" }, date: "2026-10-15" });
  await page.check("#fWest"); await page.dispatchEvent("#fWest", "change"); await page.waitForTimeout(200);
  const ids = await ev(page, () => [...document.querySelectorAll("#rows tr[data-id]")].map(r => r.dataset.id));
  await ctx.close();
  for (const id of ["M31", "NGC 7000", "IC 1805", "NGC 869/884", "IC 1396"]) assert.ok(ids.includes(id), `${id} not listed`);
});

test("Long focal length: small targets at 2000 mm, the tiniest once Hide targets smaller than is lowered", async () => {
  const { page, ctx } = await open({ settings: { lat: 51.5, lon: -0.13, tz: "Europe/London", trains: [{ name: "C8 f/10", fl: 2032, ap: 203 }] }, date: "2026-09-15" });
  await page.check("#fWest"); await page.dispatchEvent("#fWest", "change"); await page.waitForTimeout(200);
  const listed = () => ev(page, () => [...document.querySelectorAll("#rows tr[data-id]")].map(r => r.dataset.id));
  let ids = await listed();
  // Default Smallest target 15%: on a 40' wide frame anything 6' or bigger.
  for (const id of ["NGC 7635", "NGC 7023", "NGC 7331"]) assert.ok(ids.includes(id), `${id} not listed at 2000 mm`);
  assert.ok(!ids.includes("M57"), "M57 (1.4') should be under 15% of the frame");
  // Smallest target 0: the tiny ones too, framed best by the 2000 mm train.
  await page.fill("#fSmall", "0"); await page.dispatchEvent("#fSmall", "input"); await page.waitForTimeout(200);
  ids = await listed();
  const best = await ev(page, () => Object.fromEntries(results.map(r => [r.o[0], r.best >= 0 ? TR[r.best].name : null])));
  await ctx.close();
  for (const id of ["M57", "NGC 6543", "Stephan's Quintet", "NGC 7662"]) { assert.ok(ids.includes(id), `${id} not listed at 2000 mm`); assert.equal(best[id], "C8 f/10"); }
});

test("My scopes says the focal length includes any flattener or reducer", async () => {
  const { page, ctx } = await open(); await openSettings(page);
  const t = await page.textContent("body"); await ctx.close();
  assert.match(t, /including any flattener, reducer or Barlow/);
});

test("Title shows the version, the same one as the service worker cache; ? beside it opens the forecast credit and copyright", async () => {
  const { page, ctx, errors } = await open();
  const ver = await ev(page, () => document.querySelector("#appVer").textContent);
  const sw = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8").match(/tonights-targets-(v[\d.]+)"/)[1];
  assert.equal(ver, sw);
  assert.equal(await page.isVisible("#about"), false, "closed at first");
  assert.equal(await ev(page, () => [...document.querySelectorAll("#mainView > .foot, #mainView > p.foot")].length), 0, "nothing left at the bottom of the list");
  await page.click("#aboutBtn");
  assert.ok(await page.isVisible("#about"));
  const txt = await page.textContent("#about");
  assert.match(txt, /© 2026 Petar Milevski/);
  assert.match(txt, /Weather data by Open-Meteo\.com \(CC BY 4\.0\)/);
  assert.equal(await page.getAttribute("#about a", "href"), "https://open-meteo.com/");
  assert.equal(await page.getAttribute("#aboutBtn", "aria-expanded"), "true");
  await page.click("#aboutBtn");
  assert.equal(await page.isVisible("#about"), false, "tapped again: closed");
  // the sub-length explanation is behind the list's ⓘ, with its filter note
  assert.equal(await page.isVisible("#subLenNote"), false);
  await page.click("#howToBtn");
  assert.match(await page.textContent("#subLenNote"), /Sub length: the shortest exposure where sky noise swamps read noise/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

for (const width of [390, 1280]) test(`${width} px: List options is folded on load with a summary of what is set; the type buttons stay in view`, async () => {
  const { page, ctx, errors } = await open({ viewport: { width, height: 844 }, listOpen: false, context: width < 500 ? { isMobile: true, hasTouch: true } : {} });
  const vis = s => page.isVisible(s);
  assert.equal(await vis("#qRig"), false); assert.equal(await vis("#qFilter"), false); assert.equal(await vis("#fWest"), false);
  assert.ok(await vis(".chips button"), "type buttons stay visible");
  assert.equal(await ev(page, () => !!document.querySelector("#listOpts .chips")), false, "the type buttons are not inside List options");
  assert.match(await page.textContent("#loSum"), /^Best scope · Colour · all night · ≥ 15% · west too$/);
  assert.ok(await vis("#loSum"));
  await page.click("#loBtn");
  assert.ok(await vis("#qRig")); assert.ok(await vis("#qFilter"));
  assert.equal(await page.getAttribute("#loBtn", "aria-expanded"), "true");
  // the summary follows the settings
  await page.click("#fWest"); await page.fill("#fSmall", "30"); await page.dispatchEvent("#fSmall", "input"); await page.waitForTimeout(150);
  await page.click("#loBtn");
  assert.equal(await vis("#qRig"), false, "folds again");
  assert.match(await page.textContent("#loSum"), /≥ 30% · east only/);
  // the version stays on the title line
  assert.ok(await vis("#appVer"));
  // the night box: no down/up key, and on a phone only sunset, session start and end under the bar
  assert.equal(await ev(page, () => !!document.querySelector(".ccKey .mDown")), false);
  const hrs = await ev(page, () => [...document.querySelectorAll(".cloudScale span:not(.keep)")].filter(s => s.style.visibility !== "hidden").map(s => s.textContent));
  assert.ok(hrs.length >= 3, `hour labels shown: ${hrs}`);
  for (const h of hrs) assert.match(h, width < 500 ? /^([1-9]|1\d|2[0-3]|0):00$/ : /^\d\d:00$/, `hour label '${h}'`);
  assert.deepEqual(errors, []);
  await ctx.close();
});

for (const [width, h] of [[390, 36], [360, 36], [1280, 34]]) test(`${width} px: the Settings button says Settings, and Night, Settings and the Location box are the same height`, async () => {
  const { page, ctx } = await open({ viewport: { width, height: 844 }, context: width < 500 ? { isMobile: true, hasTouch: true } : {} });
  const r = await ev(page, () => ["#red", "#openSettings", "#locSel"].map(s => { const b = document.querySelector(s).getBoundingClientRect(); return { h: +b.height.toFixed(1), w: +b.width.toFixed(1), t: b.top }; }));
  assert.equal(await page.textContent("#openSettings"), "Settings");
  assert.ok(await page.isVisible("#openSettings"));
  r.forEach((x, i) => assert.equal(x.h, h, `${["Night", "Settings", "Location"][i]} ${x.h} px`));
  assert.equal(r[0].w, r[1].w, "Night and Settings the same width");
  assert.equal(r[0].t, r[1].t, "on one row");
  await ctx.close();
});

for (const width of [393, 340]) test(`Phone ${width} px: the List options controls line up, end at the box's inner right edge, and the slider gets a full-width row`, async () => {
  const { page, ctx } = await open({ settings: { ...SYD, packOn: true, packAt: "23:30" }, viewport: { width, height: 851 } });
  const m = await ev(page, () => {
    const r = s => document.querySelector(s).getBoundingClientRect();
    const card = r("#filterBar"); // inside the List options box, the controls fill its inner width
    return { phone: document.documentElement.classList.contains("phone"), over: document.documentElement.scrollWidth - innerWidth, card: card.right,
      rights: ["#qRig", "#qFilter", "#packSel", "#howToBtn", "#filterBar .slide"].map(s => r(s).right), slide: r("#filterBar .slide"), cardL: card.left, lefts: ["#qRig", "#qFilter", "#packSel", "#packN"].map(s => r(s).left) };
  });
  await ctx.close();
  assert.ok(m.phone, "phone layout");
  assert.ok(m.over <= 0, `page scrolls sideways by ${m.over}px`);
  for (const x of m.rights) assert.ok(Math.abs(x - m.card) <= 1, `control ends at ${x}, card at ${m.card}`);
  for (const x of m.lefts) assert.ok(Math.abs(x - m.lefts[0]) <= 1, `controls start at ${m.lefts}`);
  assert.ok(Math.abs(m.slide.left - m.cardL) <= 1 && m.slide.width > width * 0.8, `slider ${m.slide.left}..${m.slide.right} should span the card`);
});

test("Phone: the type buttons fill the width, three to a row, equal widths", async () => {
  const { page, ctx } = await open({ viewport: { width: 393, height: 851 } });
  const c = await ev(page, () => ({ card: document.querySelector("#today").getBoundingClientRect().right, left: document.querySelector("#red").getBoundingClientRect().left,
    b: [...document.querySelectorAll(".chips button")].map(e => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, w: r.width }; }) }));
  await ctx.close();
  assert.equal(c.b.length, 6);
  for (const x of c.b) assert.ok(Math.abs(x.w - c.b[0].w) <= 1, "equal widths");
  for (const row of [c.b.slice(0, 3), c.b.slice(3)]) {
    assert.ok(row.every(x => Math.abs(x.t - row[0].t) <= 1), "three to a row");
    assert.ok(Math.abs(row[0].l - c.left) <= 1 && Math.abs(row[2].r - c.card) <= 1, "row spans the full width");
  }
});

test("Phone: title and version on the top line; Night and Settings below, equal widths; Donate is in Settings", async () => {
  const { page, ctx } = await open({ viewport: { width: 393, height: 851 } });
  const b = await ev(page, () => Object.fromEntries(["#appTitle", "#appVer", "#red", "#openSettings", "#today", "#locSel"].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [s, { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width }]; })));
  const noBtn = !(await page.$("#locHere"));
  const donate = await ev(page, () => [!!document.querySelector("#settingsView #donate"), !document.querySelector("#mainView #donate")]);
  await ctx.close();
  const btn = ["#red", "#openSettings"].map(s => b[s]);
  for (const x of btn) { assert.ok(x.t >= b["#appTitle"].b - 1, "buttons below the title"); assert.ok(Math.abs(x.w - btn[0].w) <= 1, "equal widths"); assert.ok(Math.abs(x.t - btn[0].t) <= 1, "one row"); }
  assert.ok(Math.abs(b["#appVer"].r - b["#openSettings"].r) <= 1, "version at the right edge");
  assert.ok(Math.abs(btn[0].l - b["#appTitle"].l) <= 1, "row starts at the left edge");
  assert.deepEqual(donate, [true, true], "Donate is in Settings, not on the main page");
  assert.ok(noBtn, "no Location button on the main page (coordinates are entered in Settings)");
  assert.ok(Math.abs(b["#locSel"].l - btn[0].l) <= 1 && Math.abs(b["#locSel"].r - b["#today"].r) <= 1, "the location list spans the row");
  for (const x of btn) assert.ok(Math.abs(x.b - x.t - (b["#today"].b - b["#today"].t)) <= 1, "Night / Settings as tall as the other buttons");
});

test("The size filter is named plainly and explained in the ⓘ", async () => {
  const { page, ctx } = await open();
  const t = await ev(page, () => [document.querySelector("#fSmall").closest("label").textContent, document.querySelector("#howTo").textContent]);
  await ctx.close();
  assert.match(t[0], /Hide targets smaller than \(% of frame\)/);
  assert.match(t[1], /how big a target must look in your picture/);
});

test("Tonight: during the night it is the night in progress; after sunrise it is the coming night", async () => {
  const { page, ctx } = await open();
  const at = async iso => { await page.clock.setFixedTime(new Date(iso)); await page.click("#today"); return page.inputValue("#date"); };
  // Sydney, 8 December 2026: sunrise about 05:40 AEDT
  assert.equal(await at("2026-12-08T02:00:00+11:00"), "2026-12-07", "2 am: still last night");
  assert.equal(await at("2026-12-08T05:00:00+11:00"), "2026-12-07", "before sunrise: still last night");
  assert.equal(await at("2026-12-08T06:05:00+11:00"), "2026-12-08", "after sunrise: tonight");
  assert.equal(await at("2026-12-08T13:00:00+11:00"), "2026-12-08");
  assert.equal(await at("2026-12-08T23:30:00+11:00"), "2026-12-08");
  // forward with ▶, then Tonight comes back to the same night
  await page.click("#next"); await page.click("#next");
  assert.equal(await page.inputValue("#date"), "2026-12-10");
  assert.equal(await at("2026-12-08T06:05:00+11:00"), "2026-12-08");
  await ctx.close();
});

test("The arrow reads 'Next night ▶' on a computer and just ▶ on a phone", async () => {
  const wide = await open(); const t1 = await wide.page.innerText("#next"); await wide.ctx.close();
  const phone = await open({ viewport: { width: 393, height: 851 } }); const t2 = await phone.page.innerText("#next"); await phone.ctx.close();
  assert.equal(t1.trim(), "Next night ▶");
  assert.equal(t2.trim(), "▶");
});

// ---------------------------------------------------------------- find a target
test("Find a target: any target by name, number or nickname, saying why tonight's list hides it", async () => {
  const { page, ctx, errors } = await open({ date: "2026-12-06", settings: { ...SYD } });
  await page.waitForFunction(() => results && results.length);
  const find = async q => { await page.fill("#find", q); return ev(page, () => [...document.querySelectorAll("#findOut .fr")].map(d => ({ id: d.dataset.id, text: d.textContent.replace(/\s+/g, " ").trim() }))); };
  // the reason and the list are one rule: every target is in the list exactly when Find says so
  const agree = () => ev(page, () => { const listed = new Set([...document.querySelectorAll("#rows tr")].map(tr => tr.dataset.id));
    return results.filter(r => (whyHidden(r) === null) !== listed.has(r.o[0])).map(r => r.o[0]); });
  assert.deepEqual(await agree(), [], "default settings");
  // a nickname, punctuation and spaces ignored
  let m = await find("pincushion");
  assert.equal(m[0].id, "NGC 3532"); assert.match(m[0].text, /also called Pincushion Cluster/);
  m = await find("ngc3293"); assert.equal(m[0].id, "NGC 3293", "catalogue number without the space");
  m = await find("Rich Mans Jewel"); assert.equal(m[0].id, "NGC 3766");
  m = await find("m 42"); assert.equal(m[0].id, "M42", "exact match first");
  // too small: raise the size limit
  await page.fill("#fSmall", "90"); await page.dispatchEvent("#fSmall", "input"); await page.waitForTimeout(100);
  m = await find("IC 5148"); assert.match(m[0].text, /Too small: at most \d+% of the frame .*under your 90%/);
  assert.deepEqual(await agree(), [], "size limit 90%");
  await page.fill("#fSmall", "15"); await page.dispatchEvent("#fSmall", "input"); await page.waitForTimeout(100);
  // too big for every pairing
  m = await find("WF Core"); assert.match(m[0].text, /Too big to fit whole/);
  // type buttons
  await ev(page, () => { $("#fType").value = "gx"; render(); });
  m = await find("Lagoon"); assert.match(m[0].text, /Hidden by the type buttons: it's a nebula/);
  assert.deepEqual(await agree(), [], "galaxies only");
  await ev(page, () => { $("#fType").value = ""; render(); });
  // west of the meridian
  if (await ev(page, () => fWest.checked)) { await page.click("#fWest"); await page.waitForTimeout(100); }
  const westId = await ev(page, () => results.find(r => hiddenBy(r) === "east" && r.totH > 0 && !r.eastH)?.o[0]);
  assert.ok(westId, "some target is up only west of the meridian on this night");
  m = await find(westId); assert.match(m.find(x => x.id === westId).text, /Already west of the meridian.*West of meridian too/);
  assert.deepEqual(await agree(), [], "east only");
  // listed targets say so, and a hidden one still opens its framing and altitude
  const listedId = await ev(page, () => document.querySelector("#rows tr")?.dataset.id);
  m = await find(listedId); assert.match(m.find(x => x.id === listedId).text, /In tonight's list/);
  m = await find("WF Core"); await page.click("#findOut .fr");
  assert.equal(await ev(page, () => [getComputedStyle($("#chartBox")).display, selected]).then(x => x.join()), "block,WF Core");
  assert.match(await page.textContent("#chartTitle"), /Galactic core wide field/);
  // nothing found; Esc clears
  await page.fill("#find", "Kessel Run"); assert.match(await page.textContent("#findOut"), /No target called “Kessel Run”/);
  await page.press("#find", "Escape"); assert.equal(await page.textContent("#findOut"), "");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Find a target fits a phone and every nickname points at a real target", async () => {
  const { page, ctx, errors } = await open({ date: "2026-12-06", settings: { ...SYD }, viewport: { width: 390, height: 800 } });
  await page.waitForFunction(() => results && results.length);
  assert.deepEqual(await ev(page, () => Object.keys(ALIASES).filter(k => !CAT.some(o => o[0] === k))), []);
  await page.fill("#find", "nebula");
  const w = await ev(page, () => ({ doc: document.documentElement.scrollWidth, vw: innerWidth, rows: [...document.querySelectorAll("#findOut .fr")].map(d => d.getBoundingClientRect().right) }));
  assert.ok(w.doc <= w.vw, `no sideways scroll (${w.doc} > ${w.vw})`);
  assert.equal(w.rows.length, 8, "at most 8 shown"); w.rows.forEach(r => assert.ok(r <= w.vw));
  assert.match(await page.textContent("#findOut"), /more: type more of the name/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

// ---------------------------------------------------------------- golden results

test("Seeing links: meteoblue for the location, SkippySky's region, credited, nothing fetched until tapped", async () => {
  const { page, ctx, errors, outside } = await open();
  await page.waitForSelector("#seeLinks a");
  const links = await ev(page, () => [...document.querySelectorAll("#seeLinks a")].map(a => [a.textContent, a.href, a.target, a.rel]));
  assert.deepEqual(links, [
    ["meteoblue", "https://www.meteoblue.com/en/weather/outdoorsports/seeing/-33.87N151.21E", "_blank", "noopener"],
    ["SkippySky", "https://www.skippysky.com.au/Australia/", "_blank", "noopener"],
    ["BoM satellite", "https://reg.bom.gov.au/australia/satellite/", "_blank", "noopener"]]);
  assert.ok(!outside.some(u => /meteoblue|skippysky|bom\.gov/.test(u)), "the seeing sites are only linked, never fetched");
  // on its own line, first in the night summary, above Sunset
  assert.equal(await ev(page, () => { const s = document.querySelector("#summary"); return s.firstElementChild.id + "|" + s.firstElementChild.textContent.slice(0, 8) + "|" + /^Sunset/.test(s.children[1].textContent); }), "seeLinks|Seeing: |true");
  assert.equal(await ev(page, () => !!document.querySelector("#clouds #seeLinks")), false, "no longer in the cloud line");
  assert.doesNotMatch(await ev(page, () => document.querySelector("#summary").textContent), /SQM/, "sky SQM lives in Settings, not the night summary");
  const about = await ev(page, () => document.querySelector("#about").textContent);
  assert.match(about, /meteoblue/); assert.match(about, /SkippySky/); assert.match(about, /Open-Meteo/); assert.match(about, /Bureau of Meteorology/);
  const regions = await ev(page, () => [[51.5, -0.1], [40.7, -74.0], [-23.5, -46.6], [-41.3, 174.8], [35.7, 139.7]].map(([a, b]) => skippyRegion(a, b)));
  assert.deepEqual(regions, ["Europe", "NorthAmerica", "Brazil", null, null]);
  assert.equal(await ev(page, () => { const k = [S.lat, S.lon]; S.lat = 51.5; S.lon = -0.1; const h = seeingLinks(); [S.lat, S.lon] = k; return /bom\.gov/.test(h); }), false, "BoM satellite only for Australian locations");
  assert.equal(await ev(page, () => { S.lon = -74.006; return seeingLinks().match(/seeing\/([^"]+)/)[1]; }), "-33.87N-74.01E");
  // on a phone the cloud line and links stay inside the screen
  // (every link, inside its card, at two phone widths: all three links on one line ran past the card)
  for (const w of [375, 320]) {
    await page.setViewportSize({ width: w, height: 800 }); await page.waitForTimeout(300);
    const over = await ev(page, () => { const card = document.querySelector("#summary").getBoundingClientRect();
      return Math.max(...[...document.querySelectorAll("#seeLinks a")].map(a => a.getBoundingClientRect().right - card.right)); });
    assert.ok(over <= 0, `a link sticks out ${over}px past its card at ${w}px wide`);
  }
  assert.deepEqual(errors, []); await ctx.close();
});

test("Results match the recorded golden answers (Sydney, default setup)", async () => {
  const { page, ctx } = await open();
  const snap = {};
  for (const d of ["2026-03-20", "2026-06-21", "2026-12-06"]) {
    await setDate(page, d);
    snap[d] = await ev(page, () => results.filter(r => r.best >= 0).map(r =>
      [r.o[0], TR[r.best].name, r.subs[r.best] ?? null, +r.eastH.toFixed(2), +r.totH.toFixed(2), r.transit, r.mosaic]));
  }
  await ctx.close();
  if (process.env.UPDATE_GOLDEN || !fs.existsSync(GOLDEN)) { fs.writeFileSync(GOLDEN, JSON.stringify(snap, null, 0).replace(/\],\[/g, "],\n[")); return; }
  const want = JSON.parse(fs.readFileSync(GOLDEN, "utf8"));
  for (const d of Object.keys(want)) {
    const g = new Map(snap[d].map(r => [r[0], r])), diff = [];
    for (const r of want[d]) { const x = g.get(r[0]); if (JSON.stringify(x) !== JSON.stringify(r)) diff.push(`${r[0]}: was ${JSON.stringify(r)}, now ${JSON.stringify(x)}`); }
    if (snap[d].length !== want[d].length) diff.push(`count ${want[d].length} → ${snap[d].length}`);
    assert.deepEqual(diff, [], `${d} changed (if deliberate: npm run update-golden)`);
  }
});
