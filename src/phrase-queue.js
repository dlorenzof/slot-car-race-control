// Phrases waiting to be spoken. When laps come faster than the voice can talk, the most
// important fresh phrase goes next and the ones that got old are dropped.
export class PhraseQueue {
  constructor() {
    this.items = [];
  }

  // item: { text, priority, expires } with expires on the same clock as next(now).
  add(item) {
    this.items.push(item);
  }

  next(now) {
    this.items = this.items.filter((item) => item.expires > now);
    if (this.items.length === 0) return null;
    const best = this.items.reduce((a, b) => (b.priority > a.priority ? b : a));
    this.items.splice(this.items.indexOf(best), 1);
    return best;
  }

  clear() {
    this.items = [];
  }

  // Drops what is less important than `priority`.
  keep(priority) {
    this.items = this.items.filter((item) => item.priority >= priority);
  }
}
