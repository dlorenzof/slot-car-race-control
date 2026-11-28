// Lap times on the driver cards: how the last lap compares, the pace, and the last few laps.
// laps: lap times in milliseconds, oldest first.
const PACE_LAPS = 5;
const LAPS_SHOWN = 5;

// Last lap minus the best lap before it: negative = faster. null until there are two laps.
export function lapDelta(laps) {
  if (laps.length < 2) return null;
  return laps.at(-1) - Math.min(...laps.slice(0, -1));
}

// The middle time of the last few laps, so one crash does not spoil it.
export function pace(laps, count = PACE_LAPS) {
  const recent = laps.slice(-count).sort((a, b) => a - b);
  if (recent.length === 0) return null;
  const middle = Math.floor(recent.length / 2);
  return recent.length % 2 ? recent[middle] : (recent[middle - 1] + recent[middle]) / 2;
}

// The last few laps for the card, oldest first: [{ lap, ms, fastest }], lap counted from 1.
// fastest marks the best lap of the whole race, when it is one of them.
export function recentLaps(laps, count = LAPS_SHOWN) {
  const first = Math.max(0, laps.length - count);
  const best = laps.indexOf(Math.min(...laps));
  return laps.slice(first).map((ms, i) => ({ lap: first + i + 1, ms, fastest: first + i === best }));
}

export function formatDelta(ms) {
  if (ms === null || ms === undefined) return '';
  const hundredths = Math.round(ms / 10);
  return `${hundredths < 0 ? '−' : '+'}${(Math.abs(hundredths) / 100).toFixed(2)}`;
}
