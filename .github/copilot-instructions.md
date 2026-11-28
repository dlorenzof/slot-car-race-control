# slot-car-race-control: context for Copilot

A static web page where a camera counts slot-car laps for two lanes, made to play with small children.
Read `README.md` first.

This repository is public. Keep real people's names and anything about the author's machine out of it.
Brand names appear only in the README and the repository description, as examples of sets, with the
"not affiliated" line in "Which sets": never in the project's name, the page or the code, and no logos. `audio/` (recorded announcer clips) and `.env.local` are git-ignored and must stay that way.
Every push to `main` goes live at <https://dlorenzof.github.io/slot-car-race-control/> (GitHub Pages serves
the repository root), so `main` has to work. The page must stay static and send nothing anywhere: the
README promises that the camera picture and the records never leave the browser.

## Where things stand

- Three games (race, most laps, beat your best), solo driving, head start, records per driver and track
  layout, race list, clip recording and replay for tuning. Winner fireworks, and extras behind tick boxes
  (red light, fuel with pit stops, safety car, star laps, rain, surprise box, photo finish).
- Verified: `npm test` passes; the page was driven in headless Chrome with its fake camera and with a drawn
  track (a canvas stream of moving coloured boxes).
- The announcer plays recordings from `audio/` when there are any (made with `npm run voices`, `es` + `en`,
  plus sound effects); without them it uses the browser's voice and beeps. A fresh clone has none.
- **Not verified**: the real track and camera, and how the announcer sounds. The first job is to try it for
  real, record a clip and tune detection (`ZoneDetector` defaults in `src/detector.js`; sensitivity mapping
  and the whole-picture light check `scene` in `src/app.js`).
- Next steps are listed at the end of `README.md`.

## Conventions

- Plain HTML/CSS/ES modules, no dependencies, no build step. Keep it that way unless there is a real need.
- Pure logic (no DOM) lives in its own module with `node --test` tests in `test/`; `src/app.js` is the only
  file that touches the DOM, camera and `localStorage`.
- `npm start` serves on **port 8137** (`PORT=9000 npm start` to override).
  It runs `scripts/serve.py`, which sends `Cache-Control: no-store`: with a plain `python3 -m http.server`
  the browser kept old copies of modules that had not changed for days, and new phrases went unsaid.
- The camera needs `http://localhost`, not `file://`.
- Announcer phrases live in `src/phrases.js` in Spanish (default) and English; add both when adding a
  phrase, then run `npm run voices` to record them (the script and `node --test` are the only things that
  need Node; the page stays static).
- The ElevenLabs key is in `.env.local`, which git ignores. Never commit it.
- UI for small children: big numbers, colours, sound and voice rather than text.
- New game ideas go in as an "extra": a tick box in the Extras row, rules in `src/race.js`. Extras that
  change the rules of the race start switched off.

## Decisions already made (change if asked)

- Default drivers "Red" and "Blue" (the lane colours), 10 laps, two lanes.
- First crossing after lights-out starts the lap clock; crossings under 1.5 s apart are ignored.
- A crossing during the countdown is a jump start: warning only by default; a setting makes it cost a lap.
- In a lap race the others get 20 s after the winner, then the race ends by itself.
- A car parked in a zone that then leaves is not a crossing, so cars start behind the zones.
- A crossing counts once the car is through the zone or has stopped in it, timed from when it entered.
  That is what lets hands, a moved track and thin lines be thrown out first (`src/detector.js`, guard strips
  in `src/zones.js`; the "Ignore hands and bumps" box switches it off).
- Records keep each driver's best laps per track layout; laps counted by hand (keys `1`/`2`) are left out.
- Detector timings are in milliseconds, never in frames.
- The real circuit is small: a lap takes under 3 s. Anything spoken has to cope with that (the announcer
  pauses between phrases and drops small talk when busy).
- Fuel extra: a tank lasts 20 laps and fills in 3 s of standing on the line. On red the pit is closed and
  driving onto the line to refuel costs the lap.
- Events are decided in `src/director.js`, counted in laps of the leader: red light, safety car and star
  laps take turns about every 20 laps, one at a time; rain and the surprise box run beside them. An extra
  that gives or takes laps does it through `marks` in `src/race.js`, so taking back a lap undoes it.
- Rain was balanced for laps of about 3 s: a tyre change is a 2 s stop (about a lap), it takes two of them
  (into the rain and out), and wrong tyres lose one lap in three during a shower of 3 to 12 laps.
- Race stats (`src/stats.js`) leave out laps counted by hand and laps the race slowed down. Fuel warnings
  wait a moment and are skipped if the car stopped to refuel.
