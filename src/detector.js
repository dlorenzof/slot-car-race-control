// Detects a car crossing a zone by comparing its pixels against a slowly-learned background.
// A crossing counts once it is clear what it was: when the zone is back to what it was (a car went
// through), or when the change stays still (a car stopped on the line). Either way it is timed from the
// moment the zone changed. A hand, a pushed track or thin lines are told apart on the way (see update()).
// All timings are milliseconds, so the behaviour does not depend on the camera frame rate.
export class ZoneDetector {
  constructor({
    pixelThreshold = 35,
    areaFraction = 0.15,
    learnMs = 500, // how fast the empty zone follows slow light drift
    settleMs = 400, // a changed zone that stays still this long becomes the new background
    stuckMs = 3000, // a changed zone that never settles becomes the background after this long
    stillFraction = 0.03, // "still" = fewer pixels than this changed since the previous frame
    colorTolerance = 0.3, // see colorDistance(); a blurred car drifts about 0.25 from its own colour
    blobShare = 0.15, // see solidShare(); a car is a blob, a nudged track is thin lines
    togetherMs = 200, // both zones changing this close together and staying changed: the track moved
  } = {}) {
    Object.assign(this, {
      pixelThreshold,
      areaFraction,
      learnMs,
      settleMs,
      stuckMs,
      stillFraction,
      colorTolerance,
      blobShare,
      togetherMs,
    });
    // [r, g, b] of the car that belongs to this zone; null counts anything.
    this.targetColor = null;
    this.reset();
  }

  reset() {
    this.background = null;
    this.previous = null;
    this.lastTime = null;
    this.active = false;
    this.occupied = false; // the background contains something parked in the zone
    this.level = 0;
    this.color = null; // mean colour of the changed pixels in the last frame
    // The last time the zone was active: { since, peak, color, counted, settled, ignored }.
    // ignored says why it did not count: 'guard' (blocked), 'moved' (both zones changed together and
    // stayed changed), 'lines' (not a blob), 'colour', or null.
    this.lastPass = null;
    this.crossedAt = null; // when the last crossing that counted entered the zone
    this.parked = false; // a car (of the right colour, if one was learned) is standing still in the zone
  }

  matches(color) {
    if (!this.targetColor) return true;
    return color !== null && colorDistance(color, this.targetColor) <= this.colorTolerance;
  }

  // rgba: pixel data of the zone (ImageData.data); now: time of the frame in ms.
  // width: pixels per row; without it the shape of the change is not checked.
  // blocked: something that is not a car is going on around the zone (see guardStrips() in zones.js);
  // whatever is in the zone meanwhile is not a crossing and not a parked car.
  // other: the other lane's detector, to notice the track being moved under both zones.
  // Returns true when a car crossing should be counted; crossedAt says when it entered the zone.
  update(rgba, now, { width = 0, blocked = false, other = null } = {}) {
    if (!this.background || this.background.length !== rgba.length) {
      this.reset();
      this.background = Float32Array.from(rgba);
      this.previous = Uint8ClampedArray.from(rgba);
      this.mask = new Uint8Array(rgba.length / 4);
      this.lastTime = now;
      return false;
    }
    const dt = Math.max(0, now - this.lastTime);
    this.lastTime = now;

    const bg = this.background;
    const prev = this.previous;
    const mask = this.mask;
    const limit = this.pixelThreshold * 3;
    const pixels = rgba.length / 4;
    let changed = 0;
    let moved = 0;
    let red = 0;
    let green = 0;
    let blue = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      mask[i >> 2] = 0;
      if (Math.abs(r - bg[i]) + Math.abs(g - bg[i + 1]) + Math.abs(b - bg[i + 2]) > limit) {
        mask[i >> 2] = 1;
        changed++;
        red += r;
        green += g;
        blue += b;
      }
      if (Math.abs(r - prev[i]) + Math.abs(g - prev[i + 1]) + Math.abs(b - prev[i + 2]) > limit) moved++;
    }
    prev.set(rgba);
    this.level = changed / pixels;
    this.color = changed ? [red / changed, green / changed, blue / changed] : null;
    const still = moved / pixels < this.stillFraction;

    let crossing = false;
    if (this.level >= this.areaFraction) {
      if (!this.active) {
        this.active = true;
        this.parked = false;
        this.activeSince = now;
        this.stillSince = now;
        // Something is parked here. If this change stays, that thing has left: nobody has stopped.
        this.leaving = this.occupied;
        this.counted = false;
        this.matched = false;
        this.blob = false;
        this.vetoed = false;
        this.moved = false;
        this.peak = 0;
        this.peakColor = null;
      } else if (!still) {
        this.stillSince = now;
      }
      if (this.level > this.peak) {
        this.peak = this.level;
        this.peakColor = this.color;
      }
      const blob = !width || solidShare(mask, width) >= this.blobShare;
      this.blob ||= blob;
      this.matched ||= blob && this.matches(this.color);
      if (blocked) this.vetoed = true;
      const settled = now - this.stillSince >= this.settleMs;
      if (settled || now - this.activeSince >= this.stuckMs) {
        // The change is staying, so this is the picture now: a car that stopped on the line,
        // unless something was parked here and left, or the track moved under both zones.
        this.background = Float32Array.from(rgba);
        this.moved = Boolean(other?.changedWith(this.activeSince, this.togetherMs));
        this.occupied = settled && !this.leaving && !this.moved;
        this.parked = this.occupied && this.matched && !this.vetoed;
        if (this.parked) crossing = this.count();
        this.endPass(true);
      }
    } else {
      if (this.active) {
        // The picture is back to what it was: whatever it was went through.
        if (this.matched && !this.vetoed) crossing = this.count();
        if (this.leaving) this.occupied = false;
        this.endPass(false);
      }
      const rate = 1 - Math.exp(-dt / this.learnMs);
      for (let i = 0; i < rgba.length; i++) bg[i] += (rgba[i] - bg[i]) * rate;
    }
    return crossing;
  }

  count() {
    this.counted = true;
    this.crossedAt = this.activeSince;
    return true;
  }

  // Did this zone change within `withinMs` of `time` and stay changed since?
  changedWith(time, withinMs) {
    const since = this.active ? this.activeSince : this.lastPass?.settled ? this.lastPass.since : null;
    return since !== null && Math.abs(since - time) <= withinMs;
  }

  endPass(settled) {
    this.active = false;
    let ignored = null;
    // Something parked that left is not a car that was missed.
    if (!this.counted && !(this.leaving && settled)) {
      ignored = this.vetoed ? 'guard' : this.moved ? 'moved' : !this.blob ? 'lines' : !this.matched ? 'colour' : null;
    }
    this.lastPass = {
      since: this.activeSince,
      peak: this.peak,
      color: this.peakColor,
      counted: this.counted,
      settled,
      ignored,
    };
  }
}

// Of the changed pixels (mask: 1 = changed, `width` per row), the share whose four neighbours changed
// too. A car is a blob, so most of it is solid. A track or camera that got nudged changes thin lines
// along every edge, and of those nothing is solid. The edge of the zone counts as changed.
export function solidShare(mask, width) {
  const height = mask.length / width;
  let changed = 0;
  let solid = 0;
  for (let y = 0, p = 0; y < height; y++) {
    for (let x = 0; x < width; x++, p++) {
      if (!mask[p]) continue;
      changed++;
      if (
        (x === 0 || mask[p - 1]) &&
        (x === width - 1 || mask[p + 1]) &&
        (y === 0 || mask[p - width]) &&
        (y === height - 1 || mask[p + width])
      ) {
        solid++;
      }
    }
  }
  return changed ? solid / changed : 0;
}

// Difference in hue between two [r, g, b] colours, ignoring brightness: 0 (same) .. 2.
// Brightness is ignored because motion blur and shadows darken a car without changing its colour.
export function colorDistance(a, b) {
  const sumA = a[0] + a[1] + a[2] || 1;
  const sumB = b[0] + b[1] + b[2] || 1;
  return Math.abs(a[0] / sumA - b[0] / sumB) + Math.abs(a[1] / sumA - b[1] / sumB) + Math.abs(a[2] / sumA - b[2] / sumB);
}
