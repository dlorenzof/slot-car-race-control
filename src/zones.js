// Geometry for the detection zones. Zones and points are fractions of the picture (0..1).
export const MIN_ZONE = 0.02;

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function rectFromPoints(a, b) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

// What is under the point: { lane, handle } with handle 'nw' | 'ne' | 'sw' | 'se' (a corner) or 'move'.
// reach = how close to a corner counts, as { x, y } fractions.
export function hitTest(zones, point, reach) {
  for (let lane = zones.length - 1; lane >= 0; lane--) {
    const zone = zones[lane];
    if (!zone) continue;
    for (const handle of ['nw', 'ne', 'sw', 'se']) {
      const cornerX = handle.includes('w') ? zone.x : zone.x + zone.w;
      const cornerY = handle.includes('n') ? zone.y : zone.y + zone.h;
      if (Math.abs(point.x - cornerX) <= reach.x && Math.abs(point.y - cornerY) <= reach.y) return { lane, handle };
    }
  }
  for (let lane = zones.length - 1; lane >= 0; lane--) {
    const zone = zones[lane];
    if (!zone) continue;
    const inside =
      point.x >= zone.x && point.x <= zone.x + zone.w && point.y >= zone.y && point.y <= zone.y + zone.h;
    if (inside) return { lane, handle: 'move' };
  }
  return null;
}

// The zone after dragging one of its handles from one point to another, kept inside the picture.
export function dragZone(zone, handle, from, to) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (handle === 'move') {
    return { ...zone, x: clamp(zone.x + dx, 0, 1 - zone.w), y: clamp(zone.y + dy, 0, 1 - zone.h) };
  }
  let left = zone.x;
  let right = zone.x + zone.w;
  let top = zone.y;
  let bottom = zone.y + zone.h;
  if (handle.includes('w')) left = clamp(left + dx, 0, right - MIN_ZONE);
  else right = clamp(right + dx, left + MIN_ZONE, 1);
  if (handle.includes('n')) top = clamp(top + dy, 0, bottom - MIN_ZONE);
  else bottom = clamp(bottom + dy, top + MIN_ZONE, 1);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

// Guard strips: a box on each side of the track, just outside the lanes, where no car ever drives.
// A hand reaching for the line or a track that got pushed changes them; a passing car does not.
// The lanes lie side by side across the track, so two zones tell which way it runs; one zone is taken
// to be longer along the track. Returns [] when that is not clear. aspect = picture width / height.
export function guardStrips(zones, aspect = 4 / 3) {
  const drawn = zones.filter(Boolean);
  if (drawn.length === 0) return [];
  const centre = (zone) => ({ x: zone.x + zone.w / 2, y: zone.y + zone.h / 2 });
  let horizontal; // the track runs left-right in the picture
  if (drawn.length === 1) {
    const [width, height] = [drawn[0].w * aspect, drawn[0].h];
    if (Math.max(width, height) < 1.2 * Math.min(width, height)) return [];
    horizontal = width > height;
  } else {
    const [a, b] = drawn.map(centre);
    horizontal = Math.abs(a.y - b.y) > Math.abs(a.x - b.x) * aspect;
  }
  // From here on in track terms: `from`..`to` along the track, `low`..`high` across it.
  const lanes = drawn.map((zone) =>
    horizontal
      ? { from: zone.x, to: zone.x + zone.w, low: zone.y, high: zone.y + zone.h }
      : { from: zone.y, to: zone.y + zone.h, low: zone.x, high: zone.x + zone.w },
  );
  const middle = (lane) => (lane.low + lane.high) / 2;
  const from = Math.max(...lanes.map((lane) => lane.from));
  const to = Math.min(...lanes.map((lane) => lane.to));
  // Zones that are not next to each other along the track: no telling where the lanes go.
  if (to - from < MIN_ZONE) return [];
  const spacing = lanes.length === 2 ? Math.abs(middle(lanes[0]) - middle(lanes[1])) : lanes[0].high - lanes[0].low;
  // A car is about as wide as its lane, even where the zone was drawn narrower.
  const low = Math.min(...lanes.map((lane) => Math.min(lane.low, middle(lane) - spacing / 2)));
  const high = Math.max(...lanes.map((lane) => Math.max(lane.high, middle(lane) + spacing / 2)));
  const gap = spacing * 0.1;
  const thick = spacing * 0.5;
  return [
    [low - gap - thick, low - gap],
    [high + gap, high + gap + thick],
  ]
    .map(([start, end]) => [clamp(start, 0, 1), clamp(end, 0, 1)])
    .filter(([start, end]) => end - start >= thick / 2)
    .map(([start, end]) =>
      horizontal ? { x: from, y: start, w: to - from, h: end - start } : { x: start, y: from, w: end - start, h: to - from },
    );
}
