// Track records, race history and wins. Pure data in, pure data out; app.js does the storing.
//
// records: [{ name, laps: [{ ms, date, id }] }], one entry per driver, fastest driver first.
// A few laps are kept per driver so that deleting a wrong best lap brings back the one before.
const LAPS_KEPT = 5;

const key = (name) => name.trim().toLowerCase();
const byBest = (a, b) => a.laps[0].ms - b.laps[0].ms;

export function bestOf(records, name) {
  return records.find((record) => key(record.name) === key(name))?.laps[0].ms ?? null;
}

// lap: { name, ms, date, id }. Returns the new list plus what the lap achieved.
export function addLap(records, { name, ms, date, id }) {
  const previousBest = bestOf(records, name);
  const trackRecord = records.length > 0 && ms < records[0].laps[0].ms;
  const personalBest = previousBest !== null && ms < previousBest;
  const others = records.filter((record) => key(record.name) !== key(name));
  const own = records.find((record) => key(record.name) === key(name))?.laps ?? [];
  const laps = [...own, { ms, date, id }].sort((a, b) => a.ms - b.ms).slice(0, LAPS_KEPT);
  return { records: [...others, { name, laps }].sort(byBest), personalBest, trackRecord };
}

// Remove one lap by id (it was a false detection). Unknown ids change nothing.
export function removeLap(records, id) {
  return records
    .map((record) => ({ ...record, laps: record.laps.filter((lap) => lap.id !== id) }))
    .filter((record) => record.laps.length > 0)
    .sort(byBest);
}

// Remove a driver's best lap; their next best takes its place.
export function removeBest(records, name) {
  const record = records.find((entry) => key(entry.name) === key(name));
  return record ? removeLap(records, record.laps[0].id) : records;
}

// Earlier versions stored a flat top-ten list of { name, ms, date }.
export function fromFlatList(list) {
  return list.reduce(
    (records, lap, i) => (lap?.name && lap.ms > 0 ? addLap(records, { ...lap, id: `old-${i}` }).records : records),
    [],
  );
}

// history: [{ id, day, winner, ... }]. Returns [{ name, wins }] for races won on that day.
export function winsOn(history, day) {
  const wins = new Map();
  for (const entry of history) {
    if (entry.day !== day || !entry.winner) continue;
    const tally = wins.get(key(entry.winner)) ?? { name: entry.winner, wins: 0 };
    tally.wins++;
    wins.set(key(entry.winner), tally);
  }
  return [...wins.values()];
}

export function winsFor(history, day, name) {
  return winsOn(history, day).find((tally) => key(tally.name) === key(name))?.wins ?? 0;
}

// Local calendar day as YYYY-MM-DD.
export function localDay(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
