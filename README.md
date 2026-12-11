# Tonight's Targets

A single-page astrophotography target planner. Open `index.html` in a browser; there is nothing to install and it works offline (only the framing pictures need the internet).

For a chosen night and location it lists the deep-sky targets that are east of the meridian, in the order they become available, and for each one:

- **Best train**: you list the scopes/lenses and cameras you own, and every pairing of the two is an imaging train (3 scopes and 2 cameras make 6). For each target the app names the pairing that frames it largest while it still fits whole. With one camera that is simply your longest focal length that fits. Smart telescopes (DWARF mini, DWARF Draco, Seestar S30, S30 Pro, S50, S50 Pro) are added in their own **Smart telescopes** section of Settings, under My cameras; each is paired only with its own built-in main camera, never with your other scopes or cameras (the wide-angle camera is not used). Each smart telescope has an **EQ mode** tick box (on a wedge, polar aligned), and its sub lengths never go past the longest exposure it allows in that mode: Seestars 10 s alt-az / 60 s EQ, DWARF mini 15 s / 180 s, Draco 300 s either way (it rotates its sensor against field rotation). A smart telescope rarely beats a longer scope, so choose **Best smart telescope** in the main page's **Scope + camera** list to rank tonight's targets on your smart telescopes alone. While a smart telescope is chosen there, an **EQ mode** box beside it switches them between alt-az and EQ at once.
- **Sub length**: the shortest exposure where sky noise swamps read noise, so longer subs add almost nothing. For a colour camera it is worked out for the dimmest colour, which gets less sky than the raw sub's median (about 0.75 of it, measured on dark-site ASI2600MC subs), so its subs are about a third longer than a mono camera's. The result is rounded **up** to the next usual length (…, 30, 45, 60, 90, 120, 150, 180 s, …), since rounding down would give a sub too short to swamp the read noise; it never goes past your longest sub.
- **Scope + camera** (main page): **Best for each target** names the best pairing per target; pick one pairing instead to plan the night around that rig only.
- **Pack up**: no observatory? Pick the time you stop from the **Pack up** list (half-hour steps, or **Image all night**) and the fewest subs you want. Every target's window then ends at that time, and only targets that reach that many subs on their best scope + camera between dark and pack-up are listed.
- **East window, transit and total hours**: when it clears your horizon in astronomical dark, and when it crosses the meridian.
- **Moon distance** at the middle of its window, and **sky brightness** at its darkest in the window (usually where the target is highest): one sub length is used all night, and that is where the sub has to be longest.
- **Cloud bar**: the forecast hour by hour from sunset to the end of the dark, green clear, amber partly, red cloudy (the colours are explained behind **ⓘ**). Above it, one line gives the clear spells in the dark and how many whole dark hours they cover (*Clear 22:30–02:30 · 4 of 6 dark hours*), or *No clear hour in the dark*. Thin marks at each whole hour run through the cloud and moon bars, from Open-Meteo, up to 16 days ahead. Beside it, **Seeing: meteoblue · SkippySky** links open those sites' seeing forecasts in a new tab: meteoblue's astronomy seeing page for your location, and SkippySky's regional map (Australia, Europe, North America or Brazil, when your location is in one).
- **Moon bar** on the same time scale: grey while the Moon is down, white while it is up, with its phase; the next quarter is behind **ⓘ**. Under the bars: sunset, session start, session end and each whole hour (without the leading zero on a phone: 23:00, 0:00, 1:00…). A mark on both bars shows the time now.

Click a target to see a sky-survey picture of exactly what each train frames. Below it, its altitude through the night, and **Where to look**: on every half hour of darkness, which way to face (16 compass points, true north) and how high it is, in degrees and in fists held at arm's length (one fist is about 10°). The compass direction is also written on the altitude curve at each hour.

## Using it

Open it at **https://dr-shoznum.github.io/tonights-targets/**.

**On your phone:** open that address in Firefox or Chrome and choose **Add to Home screen** (or **Install app**). It then opens full-screen from its own icon and works offline; only the framing pictures need signal. Updates arrive on their own the next time it opens with signal.

**On a computer**, you can also open the downloaded `index.html` directly (`firefox index.html`). Phone browsers don't run a downloaded file properly, so use the address above there.

The first time, the app asks where you are imaging from: tap **Enter coordinates** and paste or type your site's coordinates. The easiest way is Google Maps: long-press the spot and copy the numbers it shows (e.g. `-34.5912, 150.6013`). `34.59 S 150.60 E`, degrees-minutes-seconds and a Google Maps link work too, and the app shows how it read them before saving. That is the only way a location is set; there is no built-in one, and the app never asks for your phone's location. Then, in **Settings**, save it by name and set your horizon, **My scopes / lenses**, **My cameras** and any **Smart telescopes**.

- **Next night ▶ / Tonight** (or the date box) pick the night (Tonight is the night in progress until sunrise, then the coming night); everything is recalculated for that date, so targets follow the seasons.
- **List options**: Scope + camera, Filter, Pack up, *Hide targets smaller than* and *West of meridian too* sit in one box, folded on load behind a chevron with a one-line summary of what is set (e.g. *Best scope · Colour · all night · ≥ 15% · west too*), so they can't be bumped by accident. Its **ⓘ** opens *How to read this list*, the Moon's next phases and the sub-length explanation. The type buttons stay above it, always in view.
- **Filters**: type buttons (Nebulae, Galaxies, Clusters, Wide fields…) and *Hide targets smaller than* (% of the frame width: a target is listed only if it spans at least that much of the frame on one of your pairings) and *West of meridian too* (tick to also list targets already past their highest point) on the main page; *Brighter than mag* and *East of meridian for at least* (hours) in **Settings → Target list**. Clicking a column heading sorts by it; clicking *Best train · sub* groups targets by train.
- **Find a target** (under List options): type a name, catalogue number (`ngc3293` works) or nickname (*Pincushion*, *Rich Man's Jewel Box*) to find any target in the catalogue, whatever the list shows. Each one says *In tonight's list* or why it isn't (too small or too big for your gear, fainter than your limit, not up east of the meridian, the type buttons, pack-up) and which setting to change. Tap it to see its framing and altitude. It never filters the list; Esc clears it.
- **Settings** opens its own page. Each section is folded behind a chevron, showing a one-line summary of what is set in it; tap its heading to open it (one at a time), so nothing in it can be moved by accident, and tap **ⓘ** inside a section for help with it. The sections: location (paste or type the coordinates; pick a saved location to edit or rename it; + New location, then type its name, to add one; Delete this location to remove it), horizon obstructions in 8 directions (set by hand, or **📐 Measure with phone camera**: sweep the camera along the tree line all the way round and the compass and tilt sensors fill the sliders in; the picture never leaves the phone), My scopes / lenses (focal length as you image with it, including any flattener, reducer or Barlow), My cameras (from a list of ZWO, ToupTek, QHY, Canon, Nikon and Sony models, or your own details), and sub-length limits.
- **Night mode** turns everything dim red to keep your night vision.

## Privacy

The app never asks for your phone's location: you type the coordinates of the places you image from. Those, and all other settings, are kept in the browser's local storage on your own device, and nowhere else. The app is a static page with no server, no accounts, no cookies and no analytics: it never sends your location or settings to its website or to GitHub. The only outside requests are listed under *How it works* below. **Measure with phone camera** uses the camera and motion sensors only while it is open, to show the view and read which way the phone points; no picture is taken, kept or sent.

To use the same settings on another phone or tablet, tap **Settings → Export settings** to save them to a file, then **Import settings** on the other device. If the browser has wiped your settings, the app opens on its first-visit screen: tap **Load settings file** there to bring everything back from your export. The file stays wherever you put it; the app uploads nothing. It holds everything you set: your saved locations (each with its own sky brightness and horizon), scopes, cameras, filter, the main-page filters, the table's sort order, Night mode and the numbers last typed into the sky calibration for each location. It holds your location, so share it only where you'd share that. Keep an export as a backup: a browser set to clear site data when it closes, or private browsing, deletes your settings (allow this site in the browser's privacy settings to keep them; in Firefox: **Settings → Privacy & Security → History → Choose what you want Firefox to remember → Manage Exceptions**, add the site, **Allow**, **Save changes**. The Cookies and Site Data exceptions are not the list Firefox checks when it closes), and Safari on iPhone / iPad deletes them after 7 days unused unless the app is on the Home Screen. Where the browser allows it without a pop-up, the app asks it to keep its data. Step-by-step fixes for each browser are under **Settings → Troubleshooting** in the app. The app uses a little mobile data away from Wi-Fi (the forecast, about 2–10 KB every 30 minutes, and about 60–70 KB per framing picture); a night's use is well under 1 MB.

## Getting accurate sub lengths

Sub lengths depend on your sky brightness (SQM) and your camera's read noise at your gain. Both defaults are estimates. The best fix is **Settings → Calibrate sky from a real sub**: enter one moonless sub's background median and your bias median, and the page sets your SQM from your real data. The SQM is saved to the location selected in Settings, so calibrate each site once, with any scope; every scope you use there shares that sky.

**Filters.** Set **Settings → Filter** to the type you image through (colour camera or mono; broadband, dual-band or narrowband; 3, 5, 7 nm or wider). A filter that blocks more sky needs longer subs, so the sub length is divided by how much sky it lets through (a 7 nm filter passes about 0.07 of the sky, giving subs about 14× longer). Type your own factor to override. Narrowband subs run long, so raise **Longest sub** if your mount guides that long. Calibrate from a sub taken through the same filter.

## How it works

- Sun, Moon, precession and sky position use standard low-precision formulae (good to a few arcminutes).
- Sky brightness follows Krisciunas & Schaefer (1991): your SQM, brightened for airmass and for the Moon's phase and distance.
- The catalogue is about 245 hand-picked imaging targets for both hemispheres: Milky Way wide fields for short lenses up to small planetary nebulae and galaxies for focal lengths around 2000 mm. Positions are checked against SIMBAD; sizes are approximate.
- Very small targets (M57, the Cat's Eye) are hidden by the default *Hide targets smaller than* 15% of the frame even at 2000 mm. Lower it to see them.
- Framing pictures come from the CDS hips2fits service (DSS2 colour, or the Mellinger all-sky survey for wide fields), north up and east left. Only the target's coordinates and frame size are sent.
- The cloud forecast comes from [Open-Meteo](https://open-meteo.com/) (free, no account; weather data CC BY 4.0). Only your location's coordinates, rounded to 0.01°, are sent.
- The seeing links go to [meteoblue](https://www.meteoblue.com/) (astronomy seeing, © meteoblue AG) and [SkippySky](https://www.skippysky.com.au/) (regional maps by Andrew Cool, free for personal use). They are plain links: nothing is fetched from either site unless you tap one. The meteoblue link carries your coordinates rounded to 0.01°; the SkippySky link carries none.

Sub lengths, framing and the best-train choice use each pairing's own camera. Camera presets hold typical read-noise and conversion figures; check them against your camera maker's gain chart.

## Tests

`tests/app.test.js` drives the real page in headless Chromium with every outside request stubbed (no real forecast, no real location). It checks the version in the title matches the cache version in `sw.js`, the astronomy (sun at the 2026 equinox and solstices, moon phases against the 2026 eclipses, sunset), the scope × camera pairings and best choice, smart telescopes pairing only with their built-in camera, northern targets for a northern location, small targets at 2000 mm, sub length, filter and sub count, the pack-up time cutting each window and the minimum sub count, the cloud bar colours and the Moon bar, location privacy (nothing sent before a location is set, only rounded coordinates to the forecast), Export / Import, Reset, the phone layout lining up, Find a target (nicknames, the reason a target is hidden agreeing with the list under several settings, never filtering the list), and that every view renders without errors. `tests/golden.json` records the default setup's answers for three dates, so an accidental change to the results fails.

```
cd tests
npm install
npx playwright install chromium
npm test
npm run update-golden   # only after a deliberate change to the results
```

GitHub runs them on every push (Actions → Tests).

## Copyright

© 2026 Petar Milevski. All rights reserved. The app is free to use at its website, but the code, text and images may not be copied, modified or republished without permission. See [LICENSE](LICENSE).

## Support

If you find it useful, **☕ Buy me a coffee · $5** at the top of the app's Settings opens PayPal with A$5 filled in (you can change the amount there).
