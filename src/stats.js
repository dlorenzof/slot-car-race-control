// How steady a driver was: numbers made from the lap times of one race, in milliseconds.

// A lap this many times the typical lap, or slower, is an "off": the car left the track or stopped.
const OFF_FACTOR = 1.5;
const STREAK = 10;

// The value below which `share` (0..1) of the values lie; null when there are none.
export function percentile(values, share) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (sorted.length - 1) * share;
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  return sorted[low] + (sorted[high] - sorted[low]) * (rank - low);
}

export const median = (values) => percentile(values, 0.5);

// laps: lap times, oldest first. Returns
//   laps: how many
//   typical: the middle lap, which a crash does not move
//   p90: nine laps out of ten were faster than this
//   spread: p90 minus typical; small means regular
//   offs, offMs: laps that were offs, and the time lost in them compared with typical laps
//   bestTen: the best average of ten laps in a row (null with fewer laps)
//   cleanRun: the most laps in a row without an off
//   firstHalf, secondHalf: typical lap of each half of the race (null with fewer than four laps)
export function raceStats(laps) {
  const typical = median(laps);
  const p90 = percentile(laps, 0.9);
  const isOff = (ms) => ms >= typical * OFF_FACTOR;
  let cleanRun = 0;
  let run = 0;
  let offs = 0;
  let offMs = 0;
  for (const ms of laps) {
    if (isOff(ms)) {
      offs++;
      offMs += ms - typical;
      run = 0;
    } else {
      run++;
      cleanRun = Math.max(cleanRun, run);
    }
  }
  let bestTen = null;
  let sum = 0;
  laps.forEach((ms, i) => {
    sum += ms - (i >= STREAK ? laps[i - STREAK] : 0);
    if (i >= STREAK - 1 && (bestTen === null || sum / STREAK < bestTen)) bestTen = sum / STREAK;
  });
  const half = Math.floor(laps.length / 2);
  const halves = laps.length >= 4;
  return {
    laps: laps.length,
    typical,
    p90,
    spread: typical === null ? null : p90 - typical,
    offs,
    offMs,
    bestTen,
    cleanRun,
    firstHalf: halves ? median(laps.slice(0, half)) : null,
    secondHalf: halves ? median(laps.slice(half)) : null,
  };
}
