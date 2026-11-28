// Decides what happens during a race, and when: the events that come and go (red light, safety car,
// star laps), the weather, and the surprise box for whoever is far behind. Everything is counted in
// laps of the leader, so a long race gets its events sprinkled all the way through.
// It only decides; app.js makes the events happen and tells it when one is over.
export const WINDOWS = ['redLight', 'safetyCar', 'star'];
const WINDOW_GAP = [0.75, 1.25]; // laps between two events, as a share of `every`
const FIRST_RAIN = [1, 2.5]; // ... before the first rain
const DRY_SPELL = [2, 4]; // ... between two showers
// How many laps a shower lasts. Nobody knows which, and that is the gamble: on the wrong tyres every
// third lap is lost, so staying out costs 1 to 4 laps, while changing tyres and changing back costs
// two stops of about a lap each.
export const RAIN_LAPS = [3, 12];
export const BOX_GAP = 3; // laps lost to the leader that earn a surprise box
const BOX_REST = 5; // laps of the leader before the next box at the earliest
const QUIET_LAPS = 2; // laps between a change of weather and a new event, so each is heard

export class Director {
  constructor({ every = 20, random = Math.random } = {}) {
    this.every = every;
    this.random = random;
    this.busy = false; // an event is on, so no other may start
    this.windowAt = null; // leader's lap at which the next event starts
    this.rainGame = false; // the rain extra was on at the last lap
    this.raining = false;
    this.rainAt = null;
    this.sunAt = null;
    this.boxAt = 0; // no surprise box before this lap of the leader
    this.quietUntil = 0; // no event or box before this lap of the leader
    this.calmUntil = 0; // no change of weather before this lap of the leader
    this.boxLane = null; // who was last behind ...
    this.boxGap = 0; // ... and by how much when they last got a box, or less if they caught up since
  }

  between([low, high]) {
    return low + this.random() * (high - low);
  }

  laps(range) {
    return Math.max(1, Math.round(this.between(range) * this.every));
  }

  pick(list) {
    return list[Math.min(list.length - 1, Math.floor(this.random() * list.length))];
  }

  // Call after every lap.
  //   leaderLaps: laps the car in front has driven
  //   enabled: { redLight, safetyCar, star, rain, box }, the extras that are switched on right now
  //   trailing: { lane, gap, lowFuel } for the last driver, or null when racing alone
  // Returns what should happen now: [{ type: 'redLight' | 'safetyCar' | 'star' }, { type: 'rain' },
  // { type: 'sun', reset }, { type: 'box', lane, gift: 'double' | 'slow' | 'fuel' }].
  check({ leaderLaps, enabled, trailing = null }) {
    const actions = this.weather(leaderLaps, enabled);
    const windows = WINDOWS.filter((kind) => enabled[kind]);

    // A box is for laps lost: three behind earns one, and the next comes after losing three more.
    if (trailing && (trailing.lane !== this.boxLane || trailing.gap < this.boxGap)) {
      this.boxGap = trailing.lane === this.boxLane ? trailing.gap : 0;
      this.boxLane = trailing.lane;
    }
    const boxDue = enabled.box && trailing && trailing.gap >= this.boxGap + BOX_GAP && leaderLaps >= this.boxAt;

    if (windows.length === 0) this.windowAt = null;
    else if (this.windowAt === null) this.windowAt = leaderLaps + this.laps(WINDOW_GAP);
    // One thing at a time, and not as the weather changes: each gets its own announcement.
    if (actions.length > 0) this.quietUntil = leaderLaps + QUIET_LAPS;
    if (this.busy || leaderLaps < this.quietUntil) return actions;

    if (boxDue || (this.windowAt !== null && leaderLaps >= this.windowAt)) this.calmUntil = leaderLaps + QUIET_LAPS + 1;
    if (boxDue) {
      const gift = this.pick(['double', 'slow', ...(trailing.lowFuel ? ['fuel'] : [])]);
      this.boxGap = trailing.gap;
      this.boxAt = leaderLaps + BOX_REST;
      this.busy = gift !== 'fuel'; // a full tank is over at once
      actions.push({ type: 'box', lane: trailing.lane, gift });
    } else if (this.windowAt !== null && leaderLaps >= this.windowAt) {
      this.busy = true;
      this.windowAt = null;
      actions.push({ type: this.pick(windows) });
    }
    return actions;
  }

  // Rain and sun, on their own clock beside the events.
  weather(leaderLaps, enabled) {
    const actions = [];
    if (!enabled.rain) {
      // Switched off: the sun comes out and everybody is back on dry tyres, whatever they had on.
      if (this.rainGame) actions.push({ type: 'sun', reset: true });
      this.raining = false;
      this.rainAt = null;
    } else if (leaderLaps < this.calmUntil) {
      // An event has just started: the weather waits a moment.
    } else if (this.raining) {
      if (leaderLaps >= this.sunAt) {
        this.raining = false;
        this.rainAt = leaderLaps + this.laps(DRY_SPELL);
        actions.push({ type: 'sun', reset: false });
      }
    } else if (this.rainAt === null) {
      this.rainAt = leaderLaps + this.laps(FIRST_RAIN);
    } else if (leaderLaps >= this.rainAt) {
      this.raining = true;
      this.sunAt = leaderLaps + Math.round(this.between(RAIN_LAPS));
      actions.push({ type: 'rain' });
    }
    this.rainGame = enabled.rain;
    return actions;
  }

  // The event that was on is over: the next one comes some laps from now.
  windowOver(leaderLaps) {
    this.busy = false;
    this.windowAt = leaderLaps + this.laps(WINDOW_GAP);
  }

  // The gift from a surprise box is used up. Boxes do not put off the other events.
  boxOver() {
    this.busy = false;
  }
}
