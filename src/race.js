// Race state machine. Times are milliseconds from any monotonic clock (performance.now()).
// A lap is the time between two crossings of the same lane's zone; the first crossing
// after the lights go out only starts that lane's lap clock.
//
// Modes: 'laps' (first to the target wins), 'timed' (most laps before the time runs out),
// 'practice' (no end; runs until stopped).
import { median } from './stats.js';

// Slow zone: a lap has to take at least this many times the slowest driver's typical lap.
const SLOW_FACTOR = 1.35;

export class Race {
  constructor({
    drivers, // one name per lane; null = that lane does not take part
    mode = 'laps',
    laps = 10,
    durationMs = 60000,
    minLapMs = 1500,
    handicaps = [], // laps credited to each lane at the start
    jumpStartPenaltyLaps = 0,
    graceMs = 20000, // 'laps' mode: how long the others may keep racing after the winner
    fuelLaps = 0, // laps a full tank lasts; 0 = no fuel game
    refuelMs = 3000, // how long the car has to stand on the line for a full tank
    redGraceMs = 1000, // time to react to a red light before a crossing is punished
    tyreMs = 2000, // rain game: how long the car has to stand on the line to change tyres
    skidEvery = 3, // rain game: on the wrong tyres every so-manyth lap does not count
  }) {
    this.mode = mode;
    this.targetLaps = laps;
    this.durationMs = durationMs;
    this.minLapMs = minLapMs;
    this.jumpStartPenaltyLaps = jumpStartPenaltyLaps;
    this.graceMs = graceMs;
    this.fuelLaps = fuelLaps;
    this.refuelMs = refuelMs;
    this.redGraceMs = redGraceMs;
    this.tyreMs = tyreMs;
    this.skidEvery = skidEvery;
    this.redSince = null; // when the red light came on, while it is on
    this.weather = 'dry'; // 'dry' | 'rain'
    this.state = 'idle'; // idle | countdown | racing | finished
    this.goTime = null;
    this.endTime = null;
    this.endReason = null; // complete | timeout | timeUp | stopped
    this.fastest = null; // { lane, ms }: fastest lap of the race
    this.leader = null; // lane index, once somebody has crossed and there is somebody to lead
    this.lanes = drivers.map((name, i) => {
      const bonus = Math.max(0, Math.floor(Number(handicaps[i]) || 0));
      return {
        name,
        racing: name !== null && name !== undefined,
        laps: [],
        manual: [], // per crossing: was it entered by hand?
        marks: [], // per crossing: laps it won (+) or lost (-): red light, too fast, skid, star lap
        extra: 0, // the sum of the marks
        held: [], // per lap: was the driver held up by the race (red light, slow zone, pit stop)?
        heldNow: false, // ... for the lap being driven
        fuel: fuelLaps,
        tyres: 'dry', // rain game: 'dry' | 'rain'
        tyreChange: 0, // ... milliseconds stood on the line towards new tyres
        wrongLaps: 0, // ... laps driven on the wrong tyres since the weather or the tyres changed
        doubleUntil: -Infinity, // star laps: crossings before this time count double
        slowSince: null, // slow zone: when it began for this lane ...
        slowUntil: -Infinity, // ... when it ends ...
        slowLapMs: null, // ... and the quickest lap allowed in it
        lastCross: null,
        bestMs: null,
        totalMs: null,
        finishTime: null,
        position: null,
        jumpStart: false,
        bonus: mode === 'laps' ? Math.min(bonus, laps - 1) : bonus,
        penalty: 0,
      };
    });
  }

  // Laps on the scoreboard: driven laps plus head start minus the jump start penalty, plus or minus
  // what the extras gave and took.
  lapCount(laneIndex) {
    const lane = this.lanes[laneIndex];
    return lane.laps.length + lane.bonus - lane.penalty + lane.extra;
  }

  // Lap times that say how the driver drives: not entered by hand, not held up by the race.
  freeLaps(laneIndex) {
    const lane = this.lanes[laneIndex];
    return lane.laps.filter((_, i) => !lane.manual[i] && !lane.manual[i + 1] && !lane.held[i]);
  }

  startCountdown() {
    if (this.state === 'idle') this.state = 'countdown';
  }

  go(now) {
    if (this.state !== 'countdown') return;
    this.state = 'racing';
    this.goTime = now;
  }

  // Returns an event describing what the crossing meant, or null if it was ignored.
  crossing(laneIndex, now, { manual = false } = {}) {
    const lane = this.lanes[laneIndex];
    if (!lane?.racing) return null;

    if (this.state === 'countdown') {
      if (lane.jumpStart) return null;
      lane.jumpStart = true;
      lane.penalty = this.jumpStartPenaltyLaps;
      return { type: 'jumpStart', lane: laneIndex, penaltyLaps: lane.penalty };
    }
    // The clock may have run out since the last tick (a hidden page ticks slowly).
    if (this.state === 'racing') this.tick(now);
    if (this.state !== 'racing' || lane.finishTime !== null) return null;

    const firstCrossing = lane.lastCross === null;
    const lapMs = firstCrossing ? null : now - lane.lastCross;
    if (!firstCrossing && lapMs < this.minLapMs) return null;

    // Crossing the line on red costs a lap, whatever else the crossing means.
    const ranRedLight = this.redSince !== null && now - this.redSince >= this.redGraceMs;
    let mark = ranRedLight ? -1 : 0;
    const flagged = (event) => (ranRedLight ? { ...event, ranRedLight } : event);

    if (firstCrossing) {
      lane.lastCross = now;
      lane.manual.push(manual);
      lane.marks.push(mark);
      lane.extra += mark;
      lane.heldNow = this.heldUp(lane, now);
      this.rank();
      return flagged({ type: 'start', lane: laneIndex });
    }

    if (this.fuelLaps > 0 && lane.fuel <= 0) {
      // An empty tank: the lap does not count. The car has to stop on the line to refuel.
      lane.lastCross = now;
      lane.manual[lane.manual.length - 1] = manual;
      lane.marks[lane.marks.length - 1] += mark;
      lane.extra += mark;
      this.rank();
      return flagged({ type: 'noFuel', lane: laneIndex });
    }

    // Slow zone: a lap driven inside it from start to end must not be quicker than allowed.
    const tooFast = now < lane.slowUntil && lane.lastCross >= lane.slowSince && lapMs < lane.slowLapMs;
    // Star laps: every lap that ends in them counts double.
    const double = now < lane.doubleUntil;
    // Rain game: on the wrong tyres the car skids, and every few laps one does not count.
    let skid = false;
    if (lane.tyres !== this.weather) {
      lane.wrongLaps++;
      skid = lane.wrongLaps % this.skidEvery === 0;
    }
    mark += (double ? 1 : 0) - (tooFast ? 1 : 0) - (skid ? 1 : 0);

    const lapManual = manual || lane.manual.at(-1);
    lane.lastCross = now;
    lane.manual.push(manual);
    lane.marks.push(mark);
    lane.extra += mark;
    lane.held.push(lane.heldNow);
    lane.heldNow = this.heldUp(lane, now);
    lane.laps.push(lapMs);
    if (this.fuelLaps > 0) lane.fuel = Math.max(0, lane.fuel - 1);
    const best = lane.bestMs === null || lapMs < lane.bestMs;
    if (best) lane.bestMs = lapMs;
    // "fastest" means it beat a lap somebody had already set, so the first lap of the race is not news.
    const fastest = this.fastest !== null && lapMs < this.fastest.ms;
    if (this.fastest === null || fastest) this.fastest = { lane: laneIndex, ms: lapMs };

    const event = {
      type: 'lap',
      lane: laneIndex,
      lap: this.lapCount(laneIndex),
      lapMs,
      best,
      fastest,
      manual: lapManual,
      leadChange: false,
    };
    if (ranRedLight) event.ranRedLight = true;
    if (tooFast) event.tooFast = true;
    if (double) event.double = true;
    if (skid) event.skid = true;
    if (this.fuelLaps > 0) event.fuel = lane.fuel;

    if (this.mode === 'laps' && event.lap >= this.targetLaps) {
      lane.finishTime = now;
      lane.totalMs = now - this.goTime;
      event.type = 'finish';
      event.totalMs = lane.totalMs;
    }

    const leaderBefore = this.leader;
    this.rank();
    event.leadChange = leaderBefore !== null && this.leader === laneIndex && leaderBefore !== laneIndex;

    if (event.type === 'finish') {
      if (this.lanes.every((other) => !other.racing || other.finishTime !== null)) this.end(now, 'complete');
      event.position = lane.position;
    }
    return event;
  }

  // Undo the last crossing of a lane (a false detection): the lap it closed never happened.
  removeLap(laneIndex) {
    const lane = this.lanes[laneIndex];
    if (!lane?.racing || this.goTime === null) return null;

    if (lane.laps.length === 0) {
      if (lane.lastCross === null || this.state !== 'racing') return null;
      lane.lastCross = null;
      lane.manual.pop();
      lane.extra -= lane.marks.pop();
      this.rank();
      return { type: 'removed', lane: laneIndex, lapMs: null };
    }

    const lapMs = lane.laps.pop();
    lane.manual.pop();
    lane.extra -= lane.marks.pop();
    lane.held.pop();
    if (lane.tyres !== this.weather && lane.wrongLaps > 0) lane.wrongLaps--;
    if (this.fuelLaps > 0) lane.fuel = Math.min(this.fuelLaps, lane.fuel + 1);
    lane.lastCross -= lapMs;
    lane.bestMs = lane.laps.length ? Math.min(...lane.laps) : null;
    lane.finishTime = null;
    lane.totalMs = null;
    this.fastest = null;
    this.lanes.forEach((other, i) => {
      for (const ms of other.laps) if (this.fastest === null || ms < this.fastest.ms) this.fastest = { lane: i, ms };
    });
    // A race that ended because everybody finished is on again; one that was stopped stays stopped.
    if (this.state === 'finished' && this.endReason === 'complete') {
      this.state = 'racing';
      this.endTime = null;
      this.endReason = null;
    }
    this.rank();
    return { type: 'removed', lane: laneIndex, lapMs };
  }

  // Red light game: while it is red, crossing the line (after a moment to react) costs a lap,
  // and the pumps are off: nobody gets fuel until it is green again.
  setRedLight(now) {
    if (this.state !== 'racing') return false;
    this.redSince = now;
    for (const lane of this.lanes) lane.heldNow = true;
    return true;
  }

  clearRedLight() {
    this.redSince = null;
  }

  // Fuel game: the car has been standing on the line for `ms` more milliseconds. The tank fills
  // steadily and is full after refuelMs. Returns { type: 'refuel', fuel, full }, or null if nothing went in.
  refuel(laneIndex, ms) {
    const lane = this.lanes[laneIndex];
    if (!lane?.racing || this.state !== 'racing' || lane.finishTime !== null) return null;
    if (this.redSince !== null) return null;
    if (this.fuelLaps === 0 || lane.fuel >= this.fuelLaps || !(ms > 0)) return null;
    lane.fuel = Math.min(this.fuelLaps, lane.fuel + (ms / this.refuelMs) * this.fuelLaps);
    lane.heldNow = true;
    return { type: 'refuel', lane: laneIndex, fuel: lane.fuel, full: lane.fuel === this.fuelLaps };
  }

  // Is the race itself slowing this driver down right now?
  heldUp(lane, now) {
    return this.redSince !== null || now < lane.slowUntil;
  }

  lanesOr(lanes) {
    return (lanes ?? this.lanes.map((_, i) => i)).map((i) => this.lanes[i]).filter((lane) => lane?.racing);
  }

  // Slow zone (safety car): for `ms`, a lap of these lanes (all of them unless given) that starts and
  // ends inside it and is quicker than `lapMs` costs a lap. Unless given, lapMs comes from the race so
  // far. Returns lapMs, or null when no race is on.
  startSlow(now, ms, { lanes, lapMs = this.slowLap() } = {}) {
    if (this.state !== 'racing') return null;
    for (const lane of this.lanesOr(lanes)) {
      Object.assign(lane, { slowSince: now, slowUntil: now + ms, slowLapMs: lapMs, heldNow: true });
    }
    return lapMs;
  }

  // The quickest lap allowed in a slow zone: a good deal slower than the slowest driver usually laps.
  slowLap() {
    const typical = this.lanes.map((_, i) => median(this.freeLaps(i))).filter((ms) => ms !== null);
    const slowest = typical.length ? Math.max(...typical) : this.minLapMs * 2;
    return Math.max(this.minLapMs * 1.5, Math.round((slowest * SLOW_FACTOR) / 100) * 100);
  }

  // The quickest lap this lane may drive right now, or null outside a slow zone.
  slowLimit(laneIndex, now) {
    const lane = this.lanes[laneIndex];
    return this.state === 'racing' && lane.racing && now < lane.slowUntil ? lane.slowLapMs : null;
  }

  // Star laps: for `ms`, every lap these lanes (all of them unless given) finish counts double.
  startDouble(now, ms, { lanes } = {}) {
    if (this.state !== 'racing') return false;
    for (const lane of this.lanesOr(lanes)) lane.doubleUntil = now + ms;
    return true;
  }

  isDouble(laneIndex, now) {
    const lane = this.lanes[laneIndex];
    return this.state === 'racing' && lane.racing && now < lane.doubleUntil;
  }

  // Rain game: 'rain' or 'dry'. Everybody whose tyres do not match the weather skids until they
  // change them. resetTyres puts the right tyres on every car at once (the game was switched off).
  setWeather(weather, { resetTyres = false } = {}) {
    this.weather = weather;
    for (const lane of this.lanes) {
      lane.wrongLaps = 0;
      lane.tyreChange = 0;
      if (resetTyres) lane.tyres = weather;
    }
  }

  wrongTyres(laneIndex) {
    const lane = this.lanes[laneIndex];
    return lane.racing && lane.tyres !== this.weather;
  }

  // Rain game: the car has been standing on the line for `ms` more milliseconds. After tyreMs in all it
  // has the tyres for the weather. Not on red: the pit is closed. Returns { type: 'tyres', tyres, share
  // (0..1 of the change done), done }, or null if there is nothing to change.
  changeTyres(laneIndex, ms) {
    const lane = this.lanes[laneIndex];
    if (!lane?.racing || this.state !== 'racing' || lane.finishTime !== null) return null;
    if (this.redSince !== null || lane.tyres === this.weather || !(ms > 0)) return null;
    lane.tyreChange += ms;
    lane.heldNow = true;
    const done = lane.tyreChange >= this.tyreMs;
    if (done) Object.assign(lane, { tyres: this.weather, tyreChange: 0, wrongLaps: 0 });
    return { type: 'tyres', lane: laneIndex, tyres: lane.tyres, share: done ? 1 : lane.tyreChange / this.tyreMs, done };
  }

  // Call regularly while racing. Returns { type: 'timeUp' | 'timeout' } when the clock ends the race.
  tick(now) {
    if (this.state !== 'racing') return null;
    if (this.mode === 'timed' && now - this.goTime >= this.durationMs) {
      this.end(this.goTime + this.durationMs, 'timeUp');
      return { type: 'timeUp' };
    }
    if (this.mode === 'laps') {
      const firstFinish = Math.min(...this.lanes.map((lane) => lane.finishTime ?? Infinity));
      if (now - firstFinish >= this.graceMs) {
        this.end(now, 'timeout');
        return { type: 'timeout' };
      }
    }
    return null;
  }

  // End the race by hand. Returns true if there was a race to end.
  stop(now) {
    if (this.state !== 'countdown' && this.state !== 'racing') return false;
    this.end(now, 'stopped');
    return true;
  }

  end(now, reason) {
    this.redSince = null;
    for (const lane of this.lanes) Object.assign(lane, { doubleUntil: -Infinity, slowUntil: -Infinity });
    this.state = 'finished';
    this.endTime = now;
    this.endReason = reason;
    this.rank();
  }

  // Lane indexes from first to last: finishers in finishing order, then by laps,
  // then by who reached that lap first.
  standings() {
    return this.lanes
      .map((_, i) => i)
      .filter((i) => this.lanes[i].racing)
      .sort((a, b) => {
        const laneA = this.lanes[a];
        const laneB = this.lanes[b];
        if ((laneA.finishTime === null) !== (laneB.finishTime === null)) return laneA.finishTime === null ? 1 : -1;
        if (laneA.finishTime !== null) return laneA.finishTime - laneB.finishTime || a - b;
        return (
          this.lapCount(b) - this.lapCount(a) ||
          (laneA.lastCross ?? Infinity) - (laneB.lastCross ?? Infinity) ||
          a - b
        );
      });
  }

  rank() {
    const order = this.standings();
    const over = this.state === 'finished';
    for (const lane of this.lanes) lane.position = null;
    order.forEach((laneIndex, place) => {
      const lane = this.lanes[laneIndex];
      if (over || lane.finishTime !== null) lane.position = place + 1;
    });
    this.leader = order.length > 1 && this.lanes[order[0]].lastCross !== null ? order[0] : null;
  }

  // Lane index of the winner once the race is over; null when there is nobody to beat or nobody drove a lap.
  get winner() {
    if (this.state !== 'finished' || this.mode === 'practice') return null;
    const order = this.standings();
    if (order.length < 2 || this.lanes[order[0]].laps.length === 0) return null;
    return order[0];
  }
}

export function formatMs(ms) {
  if (ms === null || ms === undefined) return '–';
  const totalSeconds = Math.max(0, ms) / 1000;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = (totalSeconds - minutes * 60).toFixed(2).padStart(5, '0');
  return minutes > 0 ? `${minutes}:${seconds}` : seconds;
}
