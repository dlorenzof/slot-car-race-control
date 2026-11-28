# Slot Car Race Control

Turn a laptop or phone camera into race control for a slot-car track. It counts laps for two lanes and
runs the race: start lights, lap times, a spoken announcer (Spanish or English), records and games.

**[Try it in your browser](https://dlorenzof.github.io/slot-car-race-control/)**

- **No hardware.** No sensors, wiring or soldering: only a camera pointed at the track.
- **Any brand.** It only looks at the picture, so it should work with sets such as Carrera GO, Scalextric
  and others (see [Which sets](#which-sets)).
- **Nothing to install.** A static web page with no dependencies and no build step.
- **Made to play with small children.** Big numbers, colours, sound and voice rather than text, and a head
  start so a child can beat a grown-up.
- **More than a lap counter.** Three games, and extras to switch on: red light, fuel and pit stops, safety
  car, star laps, rain and tyres, a surprise box, a photo finish.
- **Private.** The camera picture is worked on in your browser and never leaves it. Records stay in the
  browser too. No accounts, nothing uploaded.

So far it has been checked with simulated cameras only, not yet on a real track (see [Status](#status)).

## Which sets

It should work with any analog two-lane set, where each car keeps to its own lane, whatever the brand and
scale: for example Carrera GO, Carrera Evolution, Scalextric, SCX, Ninco, AFX or Auto World. Digital sets
where cars change lanes are not supported, as each zone watches one lane.

It was written for a small 1:43 home circuit and none of these sets has been tested yet. If you try it on
yours, an issue saying how it went is very welcome.

This project is not affiliated with, sponsored by or endorsed by any of these brands. Their names are
trademarks of their owners and appear here only to say which sets it is meant for.

## Run

The quickest way is the [online version](https://dlorenzof.github.io/slot-car-race-control/): open it in
Chrome or Safari and allow camera access.

To run your own copy (needed to play recorded announcer clips, see [Announcer voice](#announcer-voice)):

```sh
git clone https://github.com/dlorenzof/slot-car-race-control.git
cd slot-car-race-control
npm start            # python3 scripts/serve.py: port 8137 (override: PORT=9000 npm start)
```

Then open <http://localhost:8137>. A copy of your own has to be served from `localhost` or an `https`
address; browsers block the camera and ES modules on `file://` pages.

The server tells the browser not to keep copies of the files, so a reload always shows the newest page.
(A plain `python3 -m http.server` does not, and a reload can then mix new files with old ones.)

```sh
npm test             # node --test: all the logic that does not need a browser
```

## Set up the track

1. Point a camera down at a straight piece of track. The laptop camera works (tilt the lid, or raise the
   laptop on books); **Camera** lets you pick another one, such as a phone held above the track
   (Continuity Camera). Even, steady light works best.
2. Click **Draw lane 1 zone** and drag a box over lane 1's slot; repeat for lane 2. Make each box about two
   cars long. Drag a box to move it, a corner to resize it, ✕ to delete it.
3. Drive a car through and watch the line under the picture:
   `Lane 1: now 3% · peak 47% · needs 22% · counted 12`. **Peak** is the most the zone changed in the last few
   seconds and has to reach **needs** for a car to count. Move **Sensitivity** until every pass counts and
   nothing counts by itself. `ignored 2 (hand or bump)` at the end says what was thrown out, and why.
4. Start the cars **behind** the zones, not in them.

Things that help when it miscounts:

- **Slow camera.** The frame rate is shown; under 24 fps a warning appears. Add light or make the zones
  longer.
- **Light changes.** When most of the picture changes at once, nothing is counted and "light changes
  ignored" goes up. **Lock exposure** (shown only for cameras that allow it) stops the camera adjusting
  itself.
- **Hands and bumps.** With **🛡 Ignore hands and bumps** ticked (it is, unless you untick it):
  - Two dashed boxes sit beside the lanes, where no car drives. While something changes them, such as an
    arm reaching for a car or the track being pushed, nothing counts and nobody gets fuel. They turn yellow
    while they do that.
  - Both zones changing at the same moment and staying changed is the track or the camera being moved, not
    two cars.
  - Thin lines are a track that was only nudged; a car is a blob.

  The boxes need both zones side by side on the same piece of track. A hand the colour of the floor is hard
  to see. If real laps go missing while the boxes are yellow, something is moving in them (a shadow, a
  sleeve): move the camera or untick the box.
- **The other car, and hands that still get through.** Click **Learn car 1 colour** and drive that car
  through its zone. From then on only that colour counts in that zone. It tells colours apart, not white
  from silver or black.
- **A wrong lap.** `Shift`+`1` / `Shift`+`2` (or **−1** on the driver's card) takes back the last crossing,
  even the one that won the race.
- **Tuning without the track.** **Record clip** saves up to a minute of what the camera sees.
  **Replay a clip** plays a saved file through the same detection and says how many crossings it counted,
  so you can change the zones and sensitivity and play it again. `clips/` is ignored by git if you want to
  keep them here.

## Play

| Game | How it ends |
|---|---|
| **Race** | First to the number of laps wins. The other driver has 20 s to finish. |
| **Most laps** | Most laps when the minutes run out wins. |
| **Beat your best** | No end: drive laps against your own record until you press Finish. |

- **Start** (or `Space`): five red lights, a random pause, green. A race can have up to 999 laps.
- The winner gets fireworks and their name across the screen; a click or `Esc` ends them.
- **Finish** ends the race now and ranks by laps. **Reset** throws the race away.
- Untick a driver to race alone.
- **Head start** gives a driver laps before the start, so a child can beat a grown-up.
- The leader gets a 👑, the winner a 🥇, and 🏆 counts the races won today.
- **Lap times.** The big number on each card is the last lap: green when it is the driver's best of this
  race, purple when it is their best ever on this track. Under it, the gap to their best lap of the race
  before it (green = faster, orange = slower), then the last five laps with their numbers, the fastest of
  the race in colour. **Pace** is the middle time of the last 5 laps, so one crash does not spoil it.
- Keys `1` / `2` (or **+1**) count a crossing by hand. Hand-counted laps never go into the records.
- **Race stats** under the cards say how steady each driver is, with the better value in green:
  - **Typical lap**: the middle lap. A crash does not move it.
  - **Slow laps (p90)**: nine laps out of ten were faster than this.
  - **Steadiness**: slow laps minus the typical lap. Small means regular.
  - **Offs**: laps half as long again as the typical lap or longer, and the time lost in them.
  - **Best 10 in a row**, **Longest clean run** (laps without an off), and the typical lap of the
    **1st half → 2nd**.

  Laps counted by hand and laps the race itself slowed down (red light, safety car, pit stop) are left
  out. Every race in the **Races** list keeps its stats: 📊 opens them, so two races can be compared.
- **More settings**: voice language, shortest lap that counts, and whether a jump start costs a lap.
- **Track records** keeps each driver's best lap per track layout. Pick or add a layout next to the title;
  ✕ deletes a lap and the driver's next best takes its place.
- Keep the page in front while racing: a hidden page gets almost no camera frames. If it gets hidden, the
  page warns you.

### Extras

Tick boxes under the Start button, each on or off by itself, also in the middle of a race. Red light,
safety car and star laps take turns: one of those that are ticked comes about every 20 laps of the car in
front (**🎲 Event every** in **More settings**), never two at once.

- 🚦 **Red light.** About every 20 laps of the car in front, the lights go red for a few seconds and the
  announcer shouts it. Crossing the line on red costs a lap; the first second is forgiven. The pumps are
  off too (⛔ on the gauges): a car already standing on the line may stay, but gets no fuel until green,
  and driving onto the line to refuel costs the lap like any other crossing. Green again and off you go.
- ⛽ **Fuel.** A tank lasts 20 laps and each driver has a gauge. To refuel, **stop the car on the line**
  (inside its zone): the gauge fills while the car stands still and is full after 3 seconds; leaving
  earlier keeps what went in. The announcer warns with 3 laps left; with an empty tank laps do not count.
  Clicking the gauge fills it by hand.

- 🚓 **Safety car.** A siren, a yellow page, and for 20 to 28 seconds everybody has to drive slowly; it
  beeps softly until it is over. Each card shows the quickest lap allowed (a third slower than the slowest
  driver's typical lap); a quicker lap costs a lap. The lap that was already under way when the siren went
  does not count against you.
- ⭐ **Star laps.** For 9 to 13 seconds every lap counts double. Go fast, but an off now costs double.
- 🌧️ **Rain.** Now and then it rains, shown next to the lights, and every car's tyres (☀️ or 🌧️ on its
  card) have to match the weather. On the wrong tyres the car skids: every third lap does not count. To
  change tyres, stop on the line for 2 seconds; fuel goes in at the same time. A shower lasts 3 to 12 laps
  and nobody knows how many. When the sun is back, rain tyres are the wrong ones. The announcer says what
  to do when the weather changes and when a car skids, and says so when the new tyres are on.
  The sums: a stop costs about a lap, and changing tyres means two stops, one into the rain and one out
  of it. Staying out costs one lap in three, so 1 lap in a short shower and 4 in a long one. Stop or risk?
- 🎁 **Surprise box.** Whoever is 3 laps behind gets help, and again each time they lose 3 more: double
  laps for them for 10 seconds, a slow zone for the leader for 10 seconds, or a full tank if theirs is
  half empty.

The laps a tank lasts can be changed in **More settings** (⛽ Tank). On red the pit is closed for tyres too.
- 📸 **Photo finish** (on unless you untick it). The camera picture of the winner crossing the line, with
  name and time, appears under the drivers; **save** downloads it, for example to print.

## Announcer voice

The announcer says one thing at a time, with a short pause in between. A command (go, red light, green)
cuts in on anything, and what it cut off is said again afterwards. Big news (the winner, safety car, rain,
a surprise box) is said at once, after its sound effect so the one does not drown the other; other news waits a few seconds at most; small talk (fastest lap, new leader) is
only said when the voice has been quiet for a while. So on a short circuit it says less, not later.

Out of the box the announcer speaks with the browser's own voice and the sound effects are beeps. For a
livelier announcer, record the phrases with [ElevenLabs](https://elevenlabs.io) (the defaults are the voices
Leónidas for Spanish and Charlie for English):

```sh
npm run voices -- Ana José          # records only what is missing
```

That records the phrases without a name, every phrase with each name given, and the sound effects, into
`audio/`; the page then plays them without any key. A driver with a name that was not recorded still gets
the recorded "ready", "go" and "time", and the browser's voice for phrases with the name.

`audio/` is not in this repository and git ignores it: the clips say your drivers' names, and what you may
do with them depends on your ElevenLabs plan (clips made on the free plan are for non-commercial use and
have to be credited to elevenlabs.io when published), so everyone records their own.

Recording needs `ELEVENLABS_API_KEY` in `.env.local` (copy `.env.example`; git ignores it). To change the voice:

```sh
npm run voices -- --samples         # one phrase in each Spanish voice of the account -> audio/samples/
```

Listen, put the one you like in `.env.local` as `ELEVENLABS_VOICE_ES=Charlie`, and run `npm run voices`
again; it redoes that language (about 800 characters of credit). After changing a phrase in
`src/phrases.js`, run `npm run voices` too.

The same command records the sound effects (fireworks, pit stop, siren, star jingle, thunder, surprise
box), described in words at the top of `scripts/make-voices.mjs`. An effect that is not recorded is
replaced by a few beeps.

## How it works

| File | Role |
|---|---|
| `src/detector.js` | `ZoneDetector`: background subtraction per zone; counts a car that went through or stopped, ignores a parked car leaving, hands, bumps and thin lines; optional colour check |
| `src/zones.js` | Zone geometry: hit test, move, resize, guard strips |
| `src/race.js` | `Race`: state machine, game modes, head start, penalties, standings, taking back a lap |
| `src/records.js` | Best laps per driver, wins per day |
| `src/stats.js` | How steady a driver was: typical lap, p90, offs, best ten in a row |
| `src/director.js` | Which event comes when: red light, safety car, star laps, rain, surprise box |
| `src/pace.js` | Lap times on the cards: gap to the best lap, pace, last laps |
| `src/fireworks.js` | The fireworks as numbers: rockets and sparks; `app.js` draws them |
| `src/phrase-queue.js` | Which phrase the announcer says next when several are waiting |
| `src/phrases.js` | The announcer's phrases, `es` / `en` |
| `src/announcer.js` | Beeps and phrases: plays the recorded clips, or the browser's voice when there is none |
| `scripts/make-voices.mjs`, `audio/` | Records the phrases with ElevenLabs; the clips and their list (`voices.json`) |
| `src/app.js` | Camera, clips, zone editing, countdown lights, rendering, `localStorage` |

A crossing counts once the car is through the zone, or has stopped in it, and is timed from the moment it
entered. So the beep comes as the car leaves the zone, and the lap times stay exact.

Rules: the first crossing after the lights go out starts that lane's lap clock; each later crossing is a
lap; crossings closer together than the shortest lap (1.5 s unless changed) are ignored; crossing during
the countdown is a jump start (a warning, or one lap less if set).

## Status

Checked in headless Chrome with its fake camera and with a drawn track (moving coloured boxes): counting,
light changes, parked cars, colours, all three games, records, clips, a hand reaching in, a nudged and a
pushed track, fuel under a red light, safety car, star laps, rain and tyres, surprise box, race stats.
**Not yet tried on a real track and camera.** The timings of the extras were balanced for a small circuit
(a lap of about 3 s). Expect to tune `ZoneDetector`'s defaults
(`src/detector.js`), the sensitivity mapping and the whole-picture light check in `src/app.js`.

## Next steps

- Try it on a real track; record a clip and tune with it.
- Full-screen "TV" view with big numbers for small children; engine/crowd sounds.
- Page text in Spanish, lane colours that match the cars, keep the screen awake.
- Two thresholds so a car hovering at the edge of a zone cannot flicker; warn when zones overlap.
- Championship across several races, with points (wins per day, a race list and stats per race already
  exist).
- Print a podium certificate or race ticket after each race.
- More games like the extras: a target lap to hit, a puncture.
- Detect cars by colour so one zone across both lanes is enough (each zone can already check its car's
  colour).
- Try the new extras on the real track and tune them: how slow the safety car is (`SLOW_FACTOR` in
  `src/race.js`), how long showers last (`RAIN_LAPS` in `src/director.js`), how long events last (top of
  `src/app.js`).

## Licence

[MIT](LICENSE).
