// Beeps and spoken announcements in Spanish or English. Phrases recorded with `npm run voices`
// are played from audio/; anything else (a driver's name with no recording) uses the browser's voice.
import { PhraseQueue } from './phrase-queue.js';
import { PHRASES, VOICE_LANG, clipKey } from './phrases.js';

// 4 = a command that cannot wait (stop, go): cuts in on anything, and big news it cut off is said
// again afterwards; 3 = big news, said at once, cutting in on anything less important; 2 = waits its
// turn for a few seconds; 1 and 0 = small talk, said only when the voice is free and has been quiet
// for a while.
const PRIORITY = {
  go: 4,
  redLight: 4,
  greenLight: 4,
  winner: 3,
  timeUp: 3,
  hidden: 3,
  safetyCar: 3,
  starLaps: 3,
  rain: 3,
  sun: 3,
  boxDouble: 3,
  boxSlow: 3,
  boxFuel: 3,
  ranRedLight: 2,
  tooFast: 2,
  skid: 2,
  tyresRain: 2,
  tyresDry: 2,
  lowFuel: 2,
  noFuel: 2,
  refuel: 2,
  ready: 2,
  finished: 2,
  record: 2,
  jumpStart: 2,
  jumpStartPenalty: 2,
  lastLap: 2,
  personalBest: 1,
  newLeader: 1,
  bestLap: 0,
};
// How long a waiting phrase of each priority stays worth saying. On a short circuit a lap takes
// a few seconds, so news gets old fast.
const FRESH_MS = [0, 0, 3000, 10000, 0];
// How long the voice must have been quiet before it says a phrase of each priority.
const QUIET_MS = [6000, 3000, 0, 0, 0];
// Silence between two phrases, so they do not run into each other.
const PAUSE_MS = 450;
// How loud a sound effect is when it leads into a phrase, next to the voice.
const LEAD_VOLUME = 0.5;

export class Announcer {
  constructor() {
    this.lang = 'es';
    this.audio = null;
    this.queue = new PhraseQueue();
    this.current = null; // { item, token, stop } of what is being said
    this.rest = null; // timer of the pause after a phrase
    this.lastEnd = -Infinity; // when the voice last stopped talking
    this.manifest = {};
    this.clips = new Map(); // file -> { buffer, offset, gain }
    this.effects = new Set(); // sound effects playing now
  }

  // Must be called from a user gesture so the browser allows sound.
  unlock() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!this.audio && Ctx) this.audio = new Ctx();
    if (this.audio && this.audio.state === 'suspended') this.audio.resume();
  }

  setLanguage(lang) {
    this.lang = lang;
    this.preload();
  }

  // Reads the list of recorded phrases. Without it everything is said by the browser's voice.
  async loadClips(url = 'audio/voices.json') {
    try {
      // Always ask the server: a list kept from before would not know the newest recordings.
      const response = await fetch(url, { cache: 'no-cache' });
      if (!response.ok) return;
      this.manifest = await response.json();
      this.clipBase = url.slice(0, url.lastIndexOf('/') + 1);
      await this.preload();
    } catch {
      this.manifest = {};
    }
  }

  // Fetches and decodes the sound effects and the clips of the current language,
  // so they play without delay.
  async preload() {
    const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const entries = [
      ...Object.values(this.manifest[this.lang]?.clips ?? {}),
      ...Object.values(this.manifest.sfx ?? {}),
    ];
    if (!Offline || entries.length === 0) return;
    // An offline context decodes without the user gesture a normal one needs.
    const decoder = new Offline(1, 1, 44100);
    await Promise.all(
      entries.map(async ({ file }) => {
        if (this.clips.has(file)) return;
        try {
          const data = await (await fetch(this.clipBase + file, { cache: 'no-cache' })).arrayBuffer();
          const buffer = await decoder.decodeAudioData(data);
          this.clips.set(file, { buffer, ...measure(buffer) });
        } catch {
          // A missing or broken clip falls back to the browser's voice.
        }
      }),
    );
  }

  beep(frequency = 440, durationMs = 200, volume = 0.25) {
    if (!this.audio) return;
    const osc = this.audio.createOscillator();
    const gain = this.audio.createGain();
    const end = this.audio.currentTime + durationMs / 1000;
    osc.frequency.value = frequency;
    gain.gain.setValueAtTime(volume, this.audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, end);
    osc.connect(gain).connect(this.audio.destination);
    osc.start();
    osc.stop(end);
  }

  effect(name) {
    return this.audio ? this.clips.get(this.manifest.sfx?.[name]?.file) : undefined;
  }

  // Has this sound effect been recorded (and loaded)?
  hasEffect(name) {
    return Boolean(this.effect(name));
  }

  // Plays a recorded sound effect ('fireworks', 'pit'), if there is one. It does not wait for the voice.
  // Returns whether there was one to play.
  play(name, volume = 0.6) {
    const clip = this.effect(name);
    if (!clip) return false;
    const source = this.audio.createBufferSource();
    const gain = this.audio.createGain();
    source.buffer = clip.buffer;
    gain.gain.value = clip.gain * volume;
    source.connect(gain).connect(this.audio.destination);
    source.onended = () => this.effects.delete(source);
    this.effects.add(source);
    source.start(0, clip.offset);
    return true;
  }

  stopEffects() {
    for (const source of this.effects) source.stop();
    this.effects.clear();
  }

  // effect: a recorded sound effect that leads into the phrase (a siren, thunder). It is played first
  // and the phrase follows, so the one does not drown the other.
  say(key, name, { effect } = {}) {
    const phrase = PHRASES[this.lang]?.[key];
    if (!phrase) return;
    const file = this.manifest[this.lang]?.clips?.[clipKey(key, phrase.length ? name : '')]?.file;
    const clip = this.audio ? this.clips.get(file) : undefined;
    if (!clip && !('speechSynthesis' in window)) return;
    const item = { text: phrase(name), clip, lead: this.effect(effect), priority: PRIORITY[key] ?? 1 };
    const now = performance.now();
    if (item.priority === 4) {
      // A command is said now. Big news it cuts off or keeps waiting still matters: it comes after.
      const cutOff = this.current?.item.priority === 3 ? this.current.item : null;
      this.queue.keep(3);
      this.stopCurrent();
      if (cutOff) this.queue.add({ ...cutOff, lead: undefined, expires: now + FRESH_MS[3] });
      this.speak(item);
    } else if (item.priority === 3 && (!this.current || this.current.item.priority < 3)) {
      // Big news is said now: whatever was being said or waiting is old news.
      this.queue.clear();
      this.stopCurrent();
      this.speak(item);
    } else if (this.current || this.rest) {
      // Busy: important phrases wait their turn, small talk is dropped.
      if (item.priority >= 2) this.queue.add({ ...item, expires: now + FRESH_MS[item.priority] });
    } else if (now - this.lastEnd >= QUIET_MS[item.priority]) {
      this.speak(item);
    }
  }

  speak(item) {
    const token = {};
    clearTimeout(this.rest);
    this.rest = null;
    const done = () => {
      // Something that was cut off reports back late; by then somebody else may be talking.
      if (this.current?.token !== token) return;
      this.current = null;
      this.lastEnd = performance.now();
      this.rest = setTimeout(() => {
        this.rest = null;
        const next = this.queue.next(performance.now());
        if (next) this.speak(next);
      }, PAUSE_MS);
    };
    // Plays a clip and calls `then` once when it is over.
    const playClip = (clip, volume, then) => {
      const source = this.audio.createBufferSource();
      const gain = this.audio.createGain();
      source.buffer = clip.buffer;
      gain.gain.value = clip.gain * volume;
      source.connect(gain).connect(this.audio.destination);
      source.onended = then;
      // If the browser has paused the sound output the clip never ends; do not let that block the rest.
      setTimeout(then, (clip.buffer.duration + 1) * 1000);
      source.start(0, clip.offset);
      this.current = { item, token, stop: () => source.stop() };
    };
    const voice = () => {
      if (item.clip) {
        playClip(item.clip, 1, done);
      } else {
        const utterance = new SpeechSynthesisUtterance(item.text);
        utterance.lang = VOICE_LANG[this.lang];
        utterance.rate = 1.1;
        utterance.onend = done;
        utterance.onerror = done;
        // Some browsers never report the end (for example with no voice installed).
        setTimeout(done, 2000 + item.text.length * 120);
        this.current = { item, token, stop: () => window.speechSynthesis.cancel() };
        window.speechSynthesis.speak(utterance);
      }
    };
    if (item.lead) {
      let led = false;
      playClip(item.lead, LEAD_VOLUME, () => {
        // Cut off during the sound effect: then the phrase is not said either.
        if (led || this.current?.token !== token) return;
        led = true;
        voice();
      });
    } else {
      voice();
    }
  }

  stopCurrent() {
    const stop = this.current?.stop;
    if (this.current) this.lastEnd = performance.now();
    this.current = null;
    clearTimeout(this.rest);
    this.rest = null;
    stop?.();
  }

  silence() {
    this.queue.clear();
    this.stopCurrent();
    window.speechSynthesis?.cancel();
  }
}

// Where the voice starts (recordings begin with a little silence) and how much to
// amplify so that every clip is about as loud as the others.
function measure(buffer) {
  const samples = buffer.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  let first = 0;
  while (first < samples.length && Math.abs(samples[first]) < peak * 0.05) first++;
  return {
    offset: Math.max(0, first / buffer.sampleRate - 0.02),
    gain: peak > 0 ? Math.min(3, 0.9 / peak) : 1,
  };
}
