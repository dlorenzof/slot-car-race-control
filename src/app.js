import { ZoneDetector, colorDistance } from './detector.js';
import { Race, formatMs } from './race.js';
import { Announcer } from './announcer.js';
import { hitTest, dragZone, rectFromPoints, guardStrips, MIN_ZONE } from './zones.js';
import { addLap, removeLap, removeBest, bestOf, fromFlatList, winsFor, localDay } from './records.js';
import { Fireworks } from './fireworks.js';
import { lapDelta, pace, recentLaps, formatDelta } from './pace.js';
import { raceStats } from './stats.js';
import { Director } from './director.js';

const PROC_WIDTH = 320;
const PROC_HEIGHT = 240;
const SCENE_WIDTH = 32;
const SCENE_HEIGHT = 24;
const LANE_COLORS = ['#e63946', '#2a9df4'];
const STORAGE = {
  zones: 'crc.zones',
  colors: 'crc.colors',
  records: 'crc.records',
  history: 'crc.history',
  settings: 'crc.settings',
};
const DEFAULT_LAYOUT = 'Track 1';
const MAX_HISTORY = 200;
const HISTORY_SHOWN = 8;
const LOW_FPS = 24;
const PEAK_HOLD_MS = 3000;
const MAX_CLIP_MS = 60000;
const MEDALS = ['🥇', '🥈'];
const REFUEL_MS = 3000; // fuel game: how long the car stands on the line for a full tank
// After a crossing, how long to wait before talking about fuel: the car may be stopping to refuel.
const PIT_WAIT_MS = 1500;
const NO_FUEL_REPEAT_MS = 8000; // an empty tank is mentioned again at most this often
// Events come a moment after the lap that sets them off, so not always as the leader crosses the line.
const EVENT_DELAY_MS = [0, 2500];
const RED_HOLD_MS = [3000, 5500]; // how long a red light stays red
const SAFETY_MS = [20000, 28000]; // how long a safety car keeps everybody slow: five or six slow laps
const SAFETY_TICK_MS = 2500; // ... and how often it beeps meanwhile, so that it cannot be missed
const STAR_MS = [9000, 13000]; // how long star laps count double
const BOX_MS = 10000; // how long the gift from a surprise box lasts
const TYRES = { dry: '☀️', rain: '🌧️' };
// What to beep when a sound effect has not been recorded: [[frequency, milliseconds], ...].
const TUNES = {
  siren: [[620, 350], [470, 350], [620, 350], [470, 350]],
  star: [[660, 110], [880, 110], [1100, 110], [1320, 260]],
  thunder: [[90, 500], [70, 700]],
  box: [[523, 90], [659, 90], [784, 90], [1047, 260]],
};
// After something moved in a guard strip, the zones stay blocked this long: an arm is not always seen.
const GUARD_HOLD_MS = 300;
const IGNORED = { guard: 'hand or bump', moved: 'track moved', lines: 'thin lines', colour: 'colour' };

const $ = (selector) => document.querySelector(selector);
const video = $('#video');
const overlay = $('#overlay');
const overlayCtx = overlay.getContext('2d');
const procCtx = makeCanvas(PROC_WIDTH, PROC_HEIGHT);
const sceneCtx = makeCanvas(SCENE_WIDTH, SCENE_HEIGHT);
const lightsEl = $('#lights');
const lightEls = [...document.querySelectorAll('.light')];
const laneEls = [...document.querySelectorAll('.lane')];
const zoneButtons = [$('#zone-0'), $('#zone-1')];
const colorButtons = [$('#color-0'), $('#color-1')];

const announcer = new Announcer();
const detectors = [new ZoneDetector(), new ZoneDetector()];
// Watches a thumbnail of the whole picture. When most of it changes at once it is the light
// or the camera being moved, not a car, so the zones start over instead of counting.
const scene = new ZoneDetector({ pixelThreshold: 20, areaFraction: 0.5 });
// Watch the strips beside the lanes (guardStrips() in zones.js). An arm across a strip covers a fifth of it.
const guards = [0, 1].map(() => new ZoneDetector({ pixelThreshold: 30, areaFraction: 0.12 }));
const tuning = {
  counts: [0, 0],
  ignored: [0, 0],
  lastIgnored: [null, null],
  strips: [],
  blockedUntil: 0,
  peaks: [
    { value: 0, time: 0 },
    { value: 0, time: 0 },
  ],
  seenPass: [null, null],
  lightChanges: 0,
  frames: 0,
  lastFrame: performance.now(),
  since: performance.now(),
  fps: null,
  slowSeconds: 0,
};

// Zones are stored as fractions of the picture: { x, y, w, h } in 0..1.
let zones = load(STORAGE.zones, [null, null]);
let carColors = load(STORAGE.colors, [null, null]);
let recordBook = loadRecordBook(); // { [track name]: records }
let history = load(STORAGE.history, []);
let layout = DEFAULT_LAYOUT;
let race = null;
// Bookkeeping for the current race: { layout, lapIds, lapTones, hadRecord, historyId, over }.
let raceInfo = null;
let armedLane = null;
let learningLane = null;
let drag = null; // { kind: 'draw', lane, start, rect } | { kind: 'edit', lane, handle, start, zone }
let countdownTimers = [];
let stream = null;
let cameraId = '';
let clipUrl = null;
let recorder = null;
let recorderTimer = null;
let idCounter = 0;
let director = null; // decides which event comes when (director.js)
let eventTimer = null; // the event that is waiting to start or to end
let safetyTick = null; // the beeping while a safety car is out
let show = null; // the fireworks show that is running
let showFrame = 0;
const flashUntil = [0, 0];

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext('2d', { willReadFrequently: true });
}

function load(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function save(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function loadRecordBook() {
  const stored = load(STORAGE.records, {});
  return Array.isArray(stored) ? { [DEFAULT_LAYOUT]: fromFlatList(stored) } : stored;
}

const newId = () => `${Date.now()}-${++idCounter}`;

function numberFrom(selector, min, max, fallback) {
  const value = Number($(selector).value);
  return Number.isFinite(value) && $(selector).value !== '' ? Math.min(max, Math.max(min, value)) : fallback;
}

// ---------- settings ----------

function applySensitivity() {
  // Slider 1..10 -> fraction of the zone that must change: 0.42 (least sensitive) .. 0.06.
  const areaFraction = 0.46 - Number($('#sensitivity').value) * 0.04;
  for (const detector of detectors) detector.areaFraction = areaFraction;
}

function applyCarColors() {
  detectors.forEach((detector, lane) => {
    detector.targetColor = learningLane === lane ? null : carColors[lane];
    const color = carColors[lane];
    $(`#swatch-${lane}`).style.background = color ? `rgb(${color.join(',')})` : '';
    colorButtons[lane].textContent =
      learningLane === lane ? `Drive car ${lane + 1} through its zone…` : `Learn car ${lane + 1} colour`;
    colorButtons[lane].classList.toggle('armed', learningLane === lane);
  });
}

function applyMode() {
  const mode = $('#mode').value;
  $('#laps-label').hidden = mode !== 'laps';
  $('#minutes-label').hidden = mode !== 'timed';
}

function saveSettings() {
  save(STORAGE.settings, {
    mode: $('#mode').value,
    laps: $('#laps').value,
    minutes: $('#minutes').value,
    lang: $('#lang').value,
    sensitivity: $('#sensitivity').value,
    minLap: $('#min-lap').value,
    jumpPenalty: $('#jump-penalty').value,
    fuelLaps: $('#fuel-laps').value,
    redEvery: $('#red-every').value,
    exposureLock: $('#exposure-lock').checked,
    guard: $('#guard').checked,
    cameraId,
    layout,
    extras: {
      redLight: $('#extra-redlight').checked,
      fuel: $('#extra-fuel').checked,
      photo: $('#extra-photo').checked,
      safety: $('#extra-safety').checked,
      star: $('#extra-star').checked,
      rain: $('#extra-rain').checked,
      box: $('#extra-box').checked,
    },
    names: laneEls.map((el) => el.querySelector('.name').value),
    racing: laneEls.map((el) => el.querySelector('.racing').checked),
    handicaps: laneEls.map((el) => el.querySelector('.handicap').value),
  });
}

function restoreSettings() {
  const settings = load(STORAGE.settings, null) ?? {};
  const set = (selector, value) => {
    if (value !== undefined && value !== null) $(selector).value = value;
  };
  set('#mode', settings.mode);
  set('#laps', settings.laps);
  set('#minutes', settings.minutes);
  set('#lang', settings.lang);
  set('#sensitivity', settings.sensitivity);
  set('#min-lap', settings.minLap);
  set('#jump-penalty', settings.jumpPenalty);
  set('#fuel-laps', settings.fuelLaps);
  set('#red-every', settings.redEvery);
  $('#exposure-lock').checked = settings.exposureLock === true;
  $('#guard').checked = settings.guard !== false;
  cameraId = settings.cameraId ?? '';
  $('#extra-redlight').checked = settings.extras?.redLight === true;
  $('#extra-fuel').checked = settings.extras?.fuel === true;
  $('#extra-photo').checked = settings.extras?.photo !== false;
  $('#extra-safety').checked = settings.extras?.safety === true;
  $('#extra-star').checked = settings.extras?.star === true;
  $('#extra-rain').checked = settings.extras?.rain === true;
  $('#extra-box').checked = settings.extras?.box === true;
  layout = settings.layout || Object.keys(recordBook)[0] || DEFAULT_LAYOUT;
  laneEls.forEach((el, i) => {
    if (settings.names?.[i] !== undefined) el.querySelector('.name').value = settings.names[i];
    if (settings.handicaps?.[i] !== undefined) el.querySelector('.handicap').value = settings.handicaps[i];
    el.querySelector('.racing').checked = settings.racing?.[i] !== false;
  });
  if (!laneEls.some((el) => el.querySelector('.racing').checked)) laneEls[0].querySelector('.racing').checked = true;
  announcer.setLanguage($('#lang').value);
  applySensitivity();
  applyCarColors();
  applyMode();
}

// ---------- camera, clips ----------

function stopStream() {
  if (recorder) recorder.stop();
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
}

function showClipControls(playingClip) {
  $('#replay-clip').hidden = !playingClip;
  $('#back-to-camera').hidden = !playingClip;
  $('#record-clip').disabled = playingClip || !window.MediaRecorder;
}

function fitStage() {
  if (video.videoWidth) $('#stage').style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
}

async function startCamera() {
  const message = $('#camera-message');
  if (!navigator.mediaDevices?.getUserMedia) {
    message.textContent = 'Camera not available. Open this page from http://localhost, not as a file.';
    return;
  }
  stopStream();
  showClipControls(false);
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        ...(cameraId ? { deviceId: { exact: cameraId } } : {}),
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 60 },
      },
      audio: false,
    });
  } catch (error) {
    if (cameraId) {
      // The camera chosen last time is gone: fall back to the default one.
      cameraId = '';
      saveSettings();
      return startCamera();
    }
    message.textContent = `Could not open the camera (${error.name}). Allow camera access and reload.`;
    return;
  }
  video.removeAttribute('src');
  video.srcObject = stream;
  await video.play();
  fitStage();
  message.textContent = '';
  resetDetection();
  await listCameras();
  // Give auto-exposure a moment to find the right brightness before freezing it.
  setTimeout(applyExposureLock, $('#exposure-lock').checked ? 2000 : 0);
}

async function listCameras() {
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'videoinput');
  $('#camera').replaceChildren(
    new Option('Default camera', ''),
    ...devices.map((device, i) => new Option(device.label || `Camera ${i + 1}`, device.deviceId)),
  );
  $('#camera').value = devices.some((device) => device.deviceId === cameraId) ? cameraId : '';
}

// Stops the camera changing brightness and colour by itself, on cameras that allow it.
async function applyExposureLock() {
  const track = stream?.getVideoTracks()[0];
  const capabilities = track?.getCapabilities?.() ?? {};
  const canLock = (modes) => modes?.includes('manual') && modes?.includes('continuous');
  $('#exposure-lock-label').hidden = !canLock(capabilities.exposureMode);
  if (!canLock(capabilities.exposureMode)) return;
  const mode = $('#exposure-lock').checked ? 'manual' : 'continuous';
  const constraint = { exposureMode: mode };
  if (canLock(capabilities.whiteBalanceMode)) constraint.whiteBalanceMode = mode;
  try {
    await track.applyConstraints({ advanced: [constraint] });
  } catch {
    $('#exposure-lock').checked = false;
  }
}

// Records what the camera sees and downloads it, to replay later without the track.
function toggleRecording() {
  if (recorder) return recorder.stop();
  if (!stream || !window.MediaRecorder) return;
  const mimeType = ['video/webm;codecs=vp9', 'video/webm', 'video/mp4'].find((type) =>
    MediaRecorder.isTypeSupported(type),
  );
  const chunks = [];
  const active = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 5_000_000 });
  active.ondataavailable = (event) => event.data.size && chunks.push(event.data);
  active.onstop = () => {
    clearTimeout(recorderTimer);
    recorder = null;
    $('#record-clip').textContent = '⏺ Record clip';
    const blob = new Blob(chunks, { type: active.mimeType });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    const stamp = `${localDay(new Date())}-${new Date().toTimeString().slice(0, 8).replaceAll(':', '-')}`;
    link.download = `track-${stamp}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  };
  recorder = active;
  recorder.start();
  recorderTimer = setTimeout(() => recorder?.stop(), MAX_CLIP_MS);
  $('#record-clip').textContent = '⏹ Stop and save';
}

function playClip() {
  stopStream();
  video.srcObject = null;
  video.src = clipUrl;
  resetCounts();
  resetDetection();
  showClipControls(true);
  $('#camera-message').textContent = '';
  video.play().catch(() => ($('#camera-message').textContent = 'Could not play this clip.'));
}

function backToCamera() {
  URL.revokeObjectURL(clipUrl);
  clipUrl = null;
  startCamera();
}

function resetDetection() {
  scene.reset();
  for (const detector of [...detectors, ...guards]) detector.reset();
  tuning.blockedUntil = 0;
}

function resetCounts() {
  tuning.counts = [0, 0];
  tuning.ignored = [0, 0];
  tuning.lastIgnored = [null, null];
  tuning.lightChanges = 0;
  tuning.peaks = tuning.peaks.map(() => ({ value: 0, time: 0 }));
}

function scheduleFrame() {
  if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(onFrame);
  else requestAnimationFrame(onFrame);
}

function onFrame() {
  const now = performance.now();
  const frameMs = Math.min(200, now - tuning.lastFrame);
  tuning.lastFrame = now;
  tuning.frames++;
  sceneCtx.drawImage(video, 0, 0, SCENE_WIDTH, SCENE_HEIGHT);
  if (scene.update(sceneCtx.getImageData(0, 0, SCENE_WIDTH, SCENE_HEIGHT).data, now)) {
    tuning.lightChanges++;
    resetDetection();
  } else {
    procCtx.drawImage(video, 0, 0, PROC_WIDTH, PROC_HEIGHT);
    const guarding = $('#guard').checked;
    tuning.strips = guarding ? guardStrips(zones, PROC_WIDTH / PROC_HEIGHT) : [];
    tuning.strips.forEach((strip, i) => {
      guards[i].update(pixelsOf(strip).data, now);
      if (guards[i].active) tuning.blockedUntil = now + GUARD_HOLD_MS;
    });
    const blocked = now < tuning.blockedUntil;
    zones.forEach((zone, lane) => {
      // A zone being dragged sees the picture slide past, which would look like a car.
      if (!zone || (drag?.kind === 'edit' && drag.lane === lane)) return;
      const detector = detectors[lane];
      const image = pixelsOf(zone);
      const crossed = detector.update(image.data, now, {
        width: guarding ? image.width : 0,
        blocked,
        other: guarding ? detectors[1 - lane] : null,
      });

      const peak = tuning.peaks[lane];
      if (detector.level >= peak.value || now - peak.time > PEAK_HOLD_MS) {
        tuning.peaks[lane] = { value: detector.level, time: now };
      }
      if (detector.lastPass !== tuning.seenPass[lane]) {
        tuning.seenPass[lane] = detector.lastPass;
        if (detector.lastPass) passEnded(lane, detector.lastPass);
      }
      if (crossed) {
        tuning.counts[lane]++;
        handleCrossing(lane, detector.crossedAt);
      }
      if (detector.parked) pit(lane, frameMs);
      else if (raceInfo) raceInfo.pitting[lane] = false;
    });
  }
  drawOverlay(now);
  scheduleFrame();
}

// The pixels of a zone or guard strip in the small picture the detection works on.
function pixelsOf(rect) {
  const x = Math.round(rect.x * PROC_WIDTH);
  const y = Math.round(rect.y * PROC_HEIGHT);
  const w = Math.max(2, Math.round(rect.w * PROC_WIDTH));
  const h = Math.max(2, Math.round(rect.h * PROC_HEIGHT));
  return procCtx.getImageData(x, y, w, h);
}

// Something went through a zone and out again. If we are learning a car's colour, this was the car.
function passEnded(lane, pass) {
  if (pass.ignored) {
    tuning.ignored[lane]++;
    tuning.lastIgnored[lane] = pass.ignored;
  }
  if (learningLane !== lane || pass.settled || pass.ignored || !pass.color) return;
  carColors[lane] = pass.color.map(Math.round);
  save(STORAGE.colors, carColors);
  learningLane = null;
  applyCarColors();
}

function renderTuning() {
  const now = performance.now();
  const elapsed = now - tuning.since;
  if (elapsed >= 1000) {
    tuning.fps = (tuning.frames * 1000) / elapsed;
    tuning.frames = 0;
    tuning.since = now;
    const watching = !document.hidden && !video.paused && !video.ended;
    tuning.slowSeconds = watching && tuning.fps < LOW_FPS ? tuning.slowSeconds + 1 : 0;
    $('#fps').textContent = watching ? `${Math.round(tuning.fps)} fps` : '– fps';
    $('#fps').classList.toggle('low', tuning.slowSeconds >= 2);
    $('#fps-warning').hidden = tuning.slowSeconds < 2;
  }

  const percent = (fraction) => `${Math.round(fraction * 100)}%`;
  zones.forEach((zone, lane) => {
    const detector = detectors[lane];
    let text = '';
    if (zone) {
      text =
        `Lane ${lane + 1}: now ${percent(detector.level)} · peak ${percent(tuning.peaks[lane].value)}` +
        ` · needs ${percent(detector.areaFraction)} · counted ${tuning.counts[lane]}`;
      if (tuning.ignored[lane]) text += ` · ignored ${tuning.ignored[lane]} (${IGNORED[tuning.lastIgnored[lane]]})`;
      const passColor = detector.lastPass?.color;
      if (detector.targetColor && passColor) {
        const distance = colorDistance(passColor, detector.targetColor);
        text += ` · colour ${distance <= detector.colorTolerance ? '✓' : '✗'} ${distance.toFixed(2)}`;
      }
    }
    $(`#stat-${lane}`).textContent = text;
  });
  $('#light-changes').textContent = tuning.lightChanges ? `light changes ignored: ${tuning.lightChanges}` : '';
}

function drawOverlay(now) {
  const { clientWidth: width, clientHeight: height } = overlay;
  if (overlay.width !== width || overlay.height !== height) {
    overlay.width = width;
    overlay.height = height;
  }
  overlayCtx.clearRect(0, 0, width, height);
  overlayCtx.lineWidth = 3;
  overlayCtx.font = '14px system-ui';

  zones.forEach((zone, lane) => {
    if (!zone) return;
    const [x, y, w, h] = [zone.x * width, zone.y * height, zone.w * width, zone.h * height];
    overlayCtx.strokeStyle = LANE_COLORS[lane];
    overlayCtx.fillStyle = LANE_COLORS[lane];
    overlayCtx.globalAlpha = now < flashUntil[lane] ? 0.6 : 0.15;
    overlayCtx.fillRect(x, y, w, h);
    overlayCtx.globalAlpha = 1;
    overlayCtx.strokeRect(x, y, w, h);
    // Corner handles for resizing.
    for (const [cornerX, cornerY] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) {
      overlayCtx.fillRect(cornerX - 4, cornerY - 4, 8, 8);
    }
    const level = Math.round(detectors[lane].level * 100);
    const peak = Math.round(tuning.peaks[lane].value * 100);
    overlayCtx.fillText(`${lane + 1}: ${level}%  peak ${peak}%  ×${tuning.counts[lane]}`, x + 4, y - 8);
  });

  // Guard strips: dashed, yellow while they keep the zones from counting.
  overlayCtx.lineWidth = 1.5;
  overlayCtx.setLineDash([5, 4]);
  overlayCtx.strokeStyle = now < tuning.blockedUntil ? '#ffd23f' : 'rgb(255 255 255 / 55%)';
  tuning.strips.forEach((strip, i) => {
    const [x, y, w, h] = [strip.x * width, strip.y * height, strip.w * width, strip.h * height];
    if (guards[i].active) {
      overlayCtx.fillStyle = 'rgb(255 210 63 / 40%)';
      overlayCtx.fillRect(x, y, w, h);
    }
    overlayCtx.strokeRect(x, y, w, h);
  });
  overlayCtx.setLineDash([]);
  overlayCtx.lineWidth = 3;

  if (drag?.kind === 'draw') {
    const rect = drag.rect;
    overlayCtx.strokeStyle = LANE_COLORS[drag.lane];
    overlayCtx.setLineDash([6, 4]);
    overlayCtx.strokeRect(rect.x * width, rect.y * height, rect.w * width, rect.h * height);
    overlayCtx.setLineDash([]);
  }
}

// ---------- zones: draw, move, resize, delete ----------

function armZone(lane) {
  armedLane = armedLane === lane ? null : lane;
  zoneButtons.forEach((button, i) => button.classList.toggle('armed', i === armedLane));
  overlay.classList.toggle('drawing', armedLane !== null);
  overlay.style.cursor = '';
}

function setZone(lane, zone) {
  zones[lane] = zone;
  detectors[lane].reset();
  save(STORAGE.zones, zones);
}

function pointerFraction(event) {
  const rect = overlay.getBoundingClientRect();
  const clamp = (value) => Math.min(1, Math.max(0, value));
  return { x: clamp((event.clientX - rect.left) / rect.width), y: clamp((event.clientY - rect.top) / rect.height) };
}

function zoneUnder(point) {
  return hitTest(zones, point, { x: 10 / overlay.clientWidth, y: 10 / overlay.clientHeight });
}

overlay.addEventListener('pointerdown', (event) => {
  const point = pointerFraction(event);
  if (armedLane !== null) {
    drag = { kind: 'draw', lane: armedLane, start: point, rect: { ...point, w: 0, h: 0 } };
  } else {
    const hit = zoneUnder(point);
    if (!hit) return;
    drag = { kind: 'edit', ...hit, start: point, zone: zones[hit.lane] };
  }
  overlay.setPointerCapture(event.pointerId);
});

overlay.addEventListener('pointermove', (event) => {
  const point = pointerFraction(event);
  if (!drag) {
    if (armedLane !== null) return;
    const handle = zoneUnder(point)?.handle;
    const cursors = { move: 'move', nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize' };
    overlay.style.cursor = cursors[handle] ?? '';
  } else if (drag.kind === 'draw') {
    drag.rect = rectFromPoints(drag.start, point);
  } else {
    zones[drag.lane] = dragZone(drag.zone, drag.handle, drag.start, point);
  }
});

function endDrag() {
  if (!drag) return;
  if (drag.kind === 'draw') {
    if (drag.rect.w >= MIN_ZONE && drag.rect.h >= MIN_ZONE) setZone(drag.lane, drag.rect);
    armZone(armedLane);
  } else {
    setZone(drag.lane, zones[drag.lane]);
  }
  drag = null;
}

overlay.addEventListener('pointerup', endDrag);
overlay.addEventListener('pointercancel', endDrag);

// ---------- race ----------

const isRacing = (lane) => laneEls[lane].querySelector('.racing').checked;
const raceActive = () => race?.state === 'countdown' || race?.state === 'racing';
const trackRecords = (name = layout) => recordBook[name] ?? [];

function setTrackRecords(name, records) {
  recordBook[name] = records;
  save(STORAGE.records, recordBook);
  renderRecords();
}

function driverNames() {
  return laneEls.map((el, i) => el.querySelector('.name').value.trim() || `Lane ${i + 1}`);
}

function setLights(count, go = false) {
  lightsEl.classList.toggle('go', go);
  lightEls.forEach((light, i) => light.classList.toggle('on', i < count));
}

function clearCountdown() {
  countdownTimers.forEach(clearTimeout);
  countdownTimers = [];
}

function showNotice(text) {
  $('#notice').textContent = text;
  $('#notice').hidden = !text;
}

function startRace() {
  if (raceActive()) return;
  announcer.unlock();
  resetRace();
  showNotice('');
  const names = driverNames();
  race = new Race({
    drivers: names.map((name, lane) => (isRacing(lane) ? name : null)),
    mode: $('#mode').value,
    laps: Math.round(numberFrom('#laps', 1, 999, 10)),
    durationMs: numberFrom('#minutes', 0.5, 30, 1) * 60000,
    minLapMs: numberFrom('#min-lap', 0.5, 30, 1.5) * 1000,
    handicaps: laneEls.map((el) => el.querySelector('.handicap').value),
    jumpStartPenaltyLaps: Number($('#jump-penalty').value) || 0,
    fuelLaps: tankLaps(),
    refuelMs: REFUEL_MS,
  });
  raceInfo = {
    layout,
    lapIds: [[], []], // id of each lap in the records, null for laps that were not recorded
    lapTones: [[], []], // each lap's colour: 'record' (best ever on this track), 'best' (of this race), 'slower'
    hadRecord: names.map((name) => bestOf(trackRecords(), name) !== null),
    historyId: null,
    over: false,
    pitting: [false, false], // the car is standing on the line taking fuel or tyres
    lowFuelSaid: [false, false],
    noFuelSaidAt: [-Infinity, -Infinity],
  };
  director = new Director({ every: numberFrom('#red-every', 2, 200, 20) });
  race.startCountdown();
  renderLanes();
  announcer.say('ready');

  const lead = 2000;
  for (let i = 1; i <= 5; i++) {
    countdownTimers.push(
      setTimeout(() => {
        setLights(i);
        announcer.beep(440, 200);
      }, lead + (i - 1) * 1000),
    );
  }
  // Like the real thing: lights go out after a random pause.
  const lightsOut = lead + 4000 + 800 + Math.random() * 1700;
  countdownTimers.push(
    setTimeout(() => {
      setLights(5, true);
      announcer.beep(880, 700);
      announcer.say('go');
      race.go(performance.now());
      renderLanes();
      countdownTimers.push(setTimeout(() => setLights(0), 2000));
    }, lightsOut),
  );
}

function resetRace() {
  clearCountdown();
  endEvents();
  stopCelebration();
  announcer.silence();
  race = null;
  raceInfo = null;
  director = null;
  setLights(0);
  $('#photo-finish').hidden = true;
  renderLanes();
}

// ---------- extras: events, fuel, tyres, photo finish, fireworks ----------

const between = ([low, high]) => low + Math.random() * (high - low);
const tankLaps = () => ($('#extra-fuel').checked ? Math.round(numberFrom('#fuel-laps', 2, 200, 20)) : 0);
// With this many laps left in the tank the announcer warns and the gauge turns yellow.
const lowFuelAt = (fuelLaps) => Math.max(1, Math.min(3, Math.round(fuelLaps / 4)));
const leaderLaps = () => Math.max(...race.lanes.map((lane) => lane.laps.length));
// Once somebody has finished nothing new happens: the others are only bringing it home.
const eventsAllowed = () => race?.state === 'racing' && race.lanes.every((lane) => lane.finishTime === null);
// The tick boxes are read every lap, so an extra can be switched on or off in the middle of a race.
const extrasOn = () => ({
  redLight: $('#extra-redlight').checked,
  safetyCar: $('#extra-safety').checked,
  star: $('#extra-star').checked,
  rain: $('#extra-rain').checked,
  box: $('#extra-box').checked,
});

// Big news with its sound: the recorded effect leads into the phrase, or a few beeps when there is none.
function announce(effect, phrase, name) {
  if (!announcer.hasEffect(effect)) {
    let wait = 0;
    for (const [frequency, ms] of TUNES[effect]) {
      setTimeout(() => announcer.beep(frequency, ms), wait);
      wait += ms;
    }
  }
  announcer.say(phrase, name, { effect });
}

// Called after every lap: asks the director what happens now.
function direct() {
  if (!director || !eventsAllowed()) return;
  const order = race.standings();
  const last = order.at(-1);
  const trailing =
    order.length > 1
      ? {
          lane: last,
          gap: race.lapCount(order[0]) - race.lapCount(last),
          lowFuel: race.fuelLaps > 0 && race.lanes[last].fuel <= race.fuelLaps / 2,
        }
      : null;
  for (const action of director.check({ leaderLaps: leaderLaps(), enabled: extrasOn(), trailing })) {
    EVENTS[action.type](action);
  }
}

// An event that comes and goes: begins after `delayMs`, lasts `ms`, and then the director plans the next.
// A surprise box (box = true) does not put the next event off.
function runWindow(delayMs, ms, begin, finish, box = false) {
  const over = () => {
    eventTimer = null;
    if (box) director?.boxOver();
    else if (race?.state === 'racing') director?.windowOver(leaderLaps());
  };
  eventTimer = setTimeout(() => {
    if (!eventsAllowed()) return over();
    begin(performance.now(), ms);
    renderLanes();
    eventTimer = setTimeout(() => {
      finish();
      over();
      renderLanes();
    }, ms);
  }, delayMs);
}

const EVENTS = {
  // Everybody has to stop. Crossing the line on red costs a lap, and the pit is closed.
  redLight: () =>
    runWindow(
      between(EVENT_DELAY_MS),
      between(RED_HOLD_MS),
      (now) => {
        race.setRedLight(now);
        document.body.classList.add('red-light');
        setLights(5);
        announcer.beep(180, 600);
        announcer.say('redLight');
      },
      () => {
        race.clearRedLight();
        document.body.classList.remove('red-light');
        setLights(5, true);
        countdownTimers.push(setTimeout(() => setLights(0), 1500));
        announcer.beep(880, 400);
        announcer.say('greenLight');
      },
    ),
  // Everybody has to drive slowly: a lap quicker than the number on the cards costs a lap.
  safetyCar: () =>
    runWindow(
      between(EVENT_DELAY_MS),
      between(SAFETY_MS),
      (now, ms) => {
        race.startSlow(now, ms);
        document.body.classList.add('safety-car');
        announce('siren', 'safetyCar');
        safetyTick = setInterval(() => {
          announcer.beep(620, 140, 0.12);
          setTimeout(() => announcer.beep(470, 140, 0.12), 170);
        }, SAFETY_TICK_MS);
      },
      () => {
        clearInterval(safetyTick);
        document.body.classList.remove('safety-car');
        announcer.beep(880, 400);
        announcer.say('greenLight');
      },
    ),
  // Every lap counts double: go fast, but an off now costs double too.
  star: () =>
    runWindow(
      between(EVENT_DELAY_MS),
      between(STAR_MS),
      (now, ms) => {
        race.startDouble(now, ms);
        document.body.classList.add('star-laps');
        announce('star', 'starLaps');
      },
      () => {
        document.body.classList.remove('star-laps');
        announcer.beep(440, 300);
      },
    ),
  rain: () => {
    race.setWeather('rain');
    announce('thunder', 'rain');
    renderLanes();
  },
  // reset: the rain game was switched off, so everybody simply gets dry tyres back.
  sun: ({ reset }) => {
    race.setWeather('dry', { resetTyres: reset });
    if (!reset) {
      announcer.beep(990, 300);
      announcer.say('sun');
    }
    renderLanes();
  },
  // Help for whoever is far behind: double laps for them, a slow zone for the leader, or a full tank.
  box: ({ lane, gift }) => {
    const name = race.lanes[lane].name;
    const leader = race.standings()[0];
    if (gift === 'fuel') {
      race.refuel(lane, Infinity);
      raceInfo.lowFuelSaid[lane] = false;
      announce('box', 'boxFuel', name);
      renderFuel();
    } else if (gift === 'double') {
      runWindow(0, BOX_MS, (now, ms) => race.startDouble(now, ms, { lanes: [lane] }), () => {}, true);
      announce('box', 'boxDouble', name);
    } else {
      runWindow(0, BOX_MS, (now, ms) => race.startSlow(now, ms, { lanes: [leader] }), () => {}, true);
      announce('box', 'boxSlow', race.lanes[leader].name);
    }
  },
};

// Stops whatever event is on or waiting: the race is over or thrown away.
function endEvents() {
  clearTimeout(eventTimer);
  clearInterval(safetyTick);
  eventTimer = null;
  race?.clearRedLight();
  document.body.classList.remove('red-light', 'safety-car', 'star-laps');
  renderFuel();
}

// The car is standing on the line: fuel goes in, and tyres are changed if the weather asks for it.
function pit(lane, ms) {
  refuel(lane, ms);
  changeTyres(lane, ms);
}

// Rain game: the car has been standing on the line for another `ms` (Infinity = changed by hand).
function changeTyres(lane, ms) {
  const event = race?.changeTyres(lane, ms);
  if (!event) return;
  if (!raceInfo.pitting[lane]) {
    raceInfo.pitting[lane] = true;
    announcer.play('pit', 0.35);
  }
  if (event.done) {
    announcer.beep(1040, 200);
    announcer.say(event.tyres === 'rain' ? 'tyresRain' : 'tyresDry', race.lanes[lane].name);
  }
  renderTyres();
}

// Fuel game: the car has been standing on the line for another `ms` (Infinity = filled by hand).
function refuel(lane, ms) {
  const event = race?.refuel(lane, ms);
  if (!event) return;
  if (!raceInfo.pitting[lane]) {
    raceInfo.pitting[lane] = true;
    announcer.play('pit', 0.35);
  }
  if (event.full) announcer.say('refuel', race.lanes[lane].name);
  if (event.fuel > lowFuelAt(race.fuelLaps)) raceInfo.lowFuelSaid[lane] = false;
  renderFuel();
}

// Says a fuel warning a moment after the crossing, and only if the car did not stop to refuel:
// "out of fuel" is no news to somebody standing at the pump.
function warnAboutFuel(lane, key) {
  const startedIn = race;
  setTimeout(() => {
    if (race !== startedIn || race.state !== 'racing' || detectors[lane].parked) return;
    const fuel = race.lanes[lane].fuel;
    if (key === 'noFuel' ? fuel > 0 : fuel > lowFuelAt(race.fuelLaps)) return;
    if (key === 'noFuel') {
      if (performance.now() - raceInfo.noFuelSaidAt[lane] < NO_FUEL_REPEAT_MS) return;
      raceInfo.noFuelSaidAt[lane] = performance.now();
    }
    announcer.say(key, race.lanes[lane].name);
  }, PIT_WAIT_MS);
}

// Keeps the camera picture of the winner crossing the line, with name and time, to save or print.
function takePhoto(name, totalMs) {
  if (!video.videoWidth) return;
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(video, 0, 0);
  const bar = Math.round(canvas.height * 0.12);
  const middle = canvas.height - bar / 2;
  ctx.fillStyle = 'rgb(0 0 0 / 65%)';
  ctx.fillRect(0, canvas.height - bar, canvas.width, bar);
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.round(bar * 0.55)}px system-ui, sans-serif`;
  ctx.fillText(`🏁 ${name}  ${formatMs(totalMs)}`, bar * 0.3, middle);
  ctx.font = `${Math.round(bar * 0.35)}px system-ui, sans-serif`;
  ctx.textAlign = 'right';
  ctx.fillText(localDay(new Date()), canvas.width - bar * 0.3, middle);
  const url = canvas.toDataURL('image/jpeg', 0.9);
  $('#photo').src = url;
  $('#photo-save').href = url;
  $('#photo-save').download = `photo-finish-${localDay(new Date())}-${name}.jpg`;
  $('#photo-finish').hidden = false;
}

// Fireworks and the winner's name across the whole page, for a few seconds or until clicked.
function celebrate(lane) {
  const canvas = $('#fireworks');
  $('#winner-name').textContent = race.lanes[lane].name;
  $('#celebration').hidden = false;
  // Half resolution: sparks do not need more, and it leaves the computer free to watch the track.
  canvas.width = canvas.clientWidth / 2;
  canvas.height = canvas.clientHeight / 2;
  show = new Fireworks({ colors: [LANE_COLORS[lane], '#ffd23f', '#ffffff'], aspect: canvas.width / canvas.height });
  showFrame = performance.now();
  announcer.play('fireworks', 0.45);
  requestAnimationFrame(drawFireworks);
}

function drawFireworks(now) {
  if (!show) return;
  const canvas = $('#fireworks');
  const ctx = canvas.getContext('2d');
  const running = show.step(now - showFrame);
  showFrame = now;
  // Fade what was drawn before instead of wiping it: that leaves a short trail behind each spark.
  ctx.globalCompositeOperation = 'destination-out';
  ctx.globalAlpha = 0.25;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = 'lighter';
  const size = Math.max(2, canvas.height * 0.004);
  for (const spark of show.sparks) {
    ctx.globalAlpha = 1 - spark.age / spark.life;
    ctx.fillStyle = spark.color;
    ctx.beginPath();
    ctx.arc(spark.x * canvas.height, spark.y * canvas.height, size, 0, Math.PI * 2);
    ctx.fill();
  }
  if (running) requestAnimationFrame(drawFireworks);
  else stopCelebration();
}

function stopCelebration() {
  show = null;
  $('#celebration').hidden = true;
  announcer.stopEffects();
}

function finishRace() {
  if (race?.stop(performance.now())) afterRaceChange();
}

// now: when the car reached the line, which the camera only knows for sure a moment later.
function handleCrossing(lane, now, manual = false) {
  flashUntil[lane] = performance.now() + 250;
  if (!race) return;
  const event = race.crossing(lane, now, { manual });
  if (!event) {
    // The crossing itself did not count, but it may have found the time was up.
    if (race.state === 'finished' && !raceInfo.over) afterRaceChange();
    return;
  }
  const name = race.lanes[lane].name;

  laneEls[lane].classList.add('flash');
  setTimeout(() => laneEls[lane].classList.remove('flash'), 200);

  if (event.ranRedLight || event.tooFast || event.skid) announcer.beep(180, 500);
  if (event.double) announcer.beep(1320, 150);
  if (event.type === 'jumpStart') {
    announcer.beep(180, 500);
    announcer.say(event.penaltyLaps ? 'jumpStartPenalty' : 'jumpStart', name);
  } else if (event.type === 'start') {
    if (event.ranRedLight) announcer.say('ranRedLight', name);
  } else if (event.type === 'noFuel') {
    announcer.beep(180, 300);
    if (event.ranRedLight) announcer.say('ranRedLight', name);
    else warnAboutFuel(lane, 'noFuel');
  } else if (event.type === 'lap' || event.type === 'finish') {
    announcer.beep(event.best ? 1040 : 660, 120);
    // Laps entered by hand are not real lap times, so they stay out of the records.
    const achieved = event.manual ? {} : recordLap(lane, name, event.lapMs);
    if (event.manual) raceInfo.lapIds[lane].push(null);
    const record = achieved.personalBest || achieved.trackRecord;
    raceInfo.lapTones[lane].push(record ? 'record' : event.best ? 'best' : 'slower');

    if (event.type === 'finish') {
      const somebodyToBeat = race.lanes.filter((other) => other.racing).length > 1;
      announcer.say(event.position === 1 && somebodyToBeat ? 'winner' : 'finished', name);
      if (event.position === 1) {
        if ($('#extra-photo').checked) takePhoto(name, event.totalMs);
        celebrate(lane);
      }
    } else if (event.ranRedLight) {
      announcer.say('ranRedLight', name);
    } else if (event.tooFast) {
      announcer.say('tooFast', name);
    } else if (event.skid) {
      announcer.say('skid', name);
    } else if (achieved.trackRecord) {
      announcer.say('record', name);
    } else if (race.mode === 'laps' && event.lap === race.targetLaps - 1) {
      announcer.say('lastLap', name);
    } else if (achieved.personalBest && raceInfo.hadRecord[lane]) {
      announcer.say('personalBest', name);
    } else if (event.leadChange) {
      announcer.say('newLeader', name);
    } else if (event.fastest) {
      announcer.say('bestLap', name);
    }
    if (event.type === 'lap') {
      if (race.fuelLaps > 0 && event.fuel === 0) {
        warnAboutFuel(lane, 'noFuel');
      } else if (race.fuelLaps > 0 && event.fuel <= lowFuelAt(race.fuelLaps) && !raceInfo.lowFuelSaid[lane]) {
        raceInfo.lowFuelSaid[lane] = true;
        warnAboutFuel(lane, 'lowFuel');
      }
      direct();
    }
  }
  afterRaceChange();
}

function recordLap(lane, name, ms) {
  const id = newId();
  const result = addLap(trackRecords(raceInfo.layout), { name, ms, date: localDay(new Date()), id });
  raceInfo.lapIds[lane].push(id);
  setTrackRecords(raceInfo.layout, result.records);
  return result;
}

// Takes back the last crossing of a lane, for when the camera counted something that was not the car.
function removeLastLap(lane) {
  const removed = race?.removeLap(lane);
  if (!removed) return;
  // If that lap won the race, the party is off.
  stopCelebration();
  $('#photo-finish').hidden = true;
  if (removed.lapMs !== null) {
    const id = raceInfo.lapIds[lane].pop();
    raceInfo.lapTones[lane].pop();
    if (id) setTrackRecords(raceInfo.layout, removeLap(trackRecords(raceInfo.layout), id));
  }
  afterRaceChange();
}

// Call after anything changed the race: announces the end, keeps the history entry in step.
function afterRaceChange() {
  const over = race.state === 'finished';
  if (over && !raceInfo.over) {
    clearCountdown();
    endEvents();
    setLights(0);
    if (race.endReason === 'timeUp') {
      announcer.beep(880, 700);
      announcer.say('timeUp');
    }
    // A winner who completed the laps was already announced when crossing the line.
    const winner = race.winner;
    if (winner !== null && race.lanes[winner].finishTime === null) {
      announcer.say('winner', race.lanes[winner].name);
      celebrate(winner);
    }
  }
  raceInfo.over = over;

  if (raceInfo.historyId) history = history.filter((entry) => entry.id !== raceInfo.historyId);
  raceInfo.historyId = null;
  if (over && race.mode !== 'practice' && race.lanes.some((lane) => lane.laps.length > 0)) {
    const winner = race.winner;
    const date = new Date();
    raceInfo.historyId = newId();
    history.unshift({
      id: raceInfo.historyId,
      day: localDay(date),
      time: date.toTimeString().slice(0, 5),
      layout: raceInfo.layout,
      mode: race.mode,
      winner: winner === null ? null : race.lanes[winner].name,
      results: race.standings().map((lane) => ({
        name: race.lanes[lane].name,
        position: race.lanes[lane].position,
        laps: race.lapCount(lane),
        totalMs: race.lanes[lane].totalMs,
        bestMs: race.lanes[lane].bestMs,
        stats: raceStats(race.freeLaps(lane)),
      })),
    });
    history = history.slice(0, MAX_HISTORY);
  }
  save(STORAGE.history, history);
  renderHistory();
  renderLanes();
}

// ---------- rendering ----------

function renderFuel() {
  const fuelLaps = race ? race.fuelLaps : tankLaps();
  laneEls.forEach((el, i) => {
    const fuel = race ? race.lanes[i].fuel : fuelLaps;
    const gauge = el.querySelector('.fuel');
    // On red the pumps are off.
    const closed = Boolean(race) && race.redSince !== null;
    gauge.hidden = fuelLaps === 0;
    gauge.classList.toggle('closed', closed);
    gauge.querySelector('.fuel-icon').textContent = closed ? '⛔' : '⛽';
    gauge.classList.toggle('low', fuel > 0 && fuel <= lowFuelAt(fuelLaps));
    gauge.classList.toggle('empty', fuel <= 0);
    el.querySelector('.fuel-level').style.width = `${fuelLaps ? (fuel / fuelLaps) * 100 : 0}%`;
  });
}

// Rain game: each car's tyres, which have to match the weather shown next to the lights.
function renderTyres() {
  const shown = $('#extra-rain').checked || Boolean(race && race.lanes.some((_, i) => race.wrongTyres(i)));
  const raining = shown && race?.weather === 'rain';
  $('#weather').hidden = !shown;
  $('#weather').textContent = TYRES[raining ? 'rain' : 'dry'];
  document.body.classList.toggle('rain', raining);
  laneEls.forEach((el, i) => {
    const lane = race?.lanes[i];
    const gauge = el.querySelector('.tyres');
    const wrong = Boolean(race) && race.state === 'racing' && race.wrongTyres(i);
    gauge.hidden = !shown;
    gauge.classList.toggle('wrong', wrong);
    gauge.classList.toggle('closed', wrong && race.redSince !== null);
    // On the wrong tyres: the ones on the car, then the ones it needs.
    gauge.querySelector('.tyre-icon').textContent = `${TYRES[lane?.tyres ?? 'dry']}${wrong ? `➜${TYRES[race.weather]}` : ''}`;
    gauge.querySelector('.tyre-level').style.width = `${wrong ? (lane.tyreChange / race.tyreMs) * 100 : 100}%`;
  });
}

const STAT_ROWS = [
  {
    label: 'Typical lap',
    title: 'The middle lap: half were faster, half slower. A crash does not move it.',
    value: (stats) => stats.typical,
    show: (stats) => formatMs(stats.typical),
  },
  {
    label: 'Slow laps (p90)',
    title: 'Nine laps out of ten were faster than this.',
    value: (stats) => stats.p90,
    show: (stats) => formatMs(stats.p90),
  },
  {
    label: 'Steadiness',
    title: 'Slow laps minus the typical lap. Small means regular.',
    value: (stats) => stats.spread,
    show: (stats) => formatDelta(stats.spread) || '–',
  },
  {
    label: 'Offs',
    title: 'Laps half as long again as the typical lap, or longer, and the time lost in them.',
    value: (stats) => (stats.laps ? stats.offs : null),
    show: (stats) => (stats.laps ? `${stats.offs}${stats.offs ? ` · ${Math.round(stats.offMs / 1000)} s` : ''}` : '–'),
  },
  {
    label: 'Best 10 in a row',
    title: 'The best average of ten laps one after the other.',
    value: (stats) => stats.bestTen,
    show: (stats) => formatMs(stats.bestTen),
  },
  {
    label: 'Longest clean run',
    title: 'The most laps in a row without an off.',
    value: (stats) => (stats.laps ? -stats.cleanRun : null),
    show: (stats) => (stats.laps ? `${stats.cleanRun} ${stats.cleanRun === 1 ? 'lap' : 'laps'}` : '–'),
  },
  {
    label: '1st half → 2nd',
    title: 'The typical lap of each half of the race: getting faster or fading?',
    value: () => null,
    show: (stats) => (stats.firstHalf === null ? '–' : `${formatMs(stats.firstHalf)} → ${formatMs(stats.secondHalf)}`),
  },
];

// A table of how steady each driver was. columns: [{ name, stats }], stats as raceStats() makes them.
// In each row the best value is marked.
function statsTable(columns) {
  const table = document.createElement('table');
  table.className = 'stats';
  const cell = (tag, text, row) => {
    const el = document.createElement(tag);
    el.textContent = text;
    row.append(el);
    return el;
  };
  const head = table.insertRow();
  cell('th', `${columns[0].stats.laps ? 'Laps timed' : ''}`, head);
  for (const column of columns) cell('th', `${column.name} · ${column.stats.laps}`, head);
  for (const { label, title, value, show } of STAT_ROWS) {
    const row = table.insertRow();
    cell('th', label, row).title = title;
    const values = columns.map((column) => value(column.stats));
    const known = values.filter((entry) => entry !== null);
    const best = known.length > 1 && new Set(known).size > 1 ? Math.min(...known) : null;
    columns.forEach((column, i) => {
      cell('td', show(column.stats), row).classList.toggle('best-stat', best !== null && values[i] === best);
    });
  }
  return table;
}

function renderStats() {
  const columns = race
    ? race.lanes
        .map((lane, i) => ({ name: lane.name, stats: raceStats(race.freeLaps(i)), racing: lane.racing }))
        .filter((column) => column.racing)
    : [];
  const any = columns.some((column) => column.stats.laps > 0);
  $('#stats-panel').hidden = !any;
  if (any) $('#stats').replaceChildren(statsTable(columns));
}

function renderLanes() {
  const names = driverNames();
  const today = localDay(new Date());
  const racing = race?.state === 'racing';
  const now = performance.now();
  laneEls.forEach((el, i) => {
    const lane = race?.lanes[i];
    const takesPart = race ? lane.racing : isRacing(i);
    const double = Boolean(race?.isDouble(i, now));
    const slow = race?.slowLimit(i, now) ?? null;
    el.classList.toggle('off', !takesPart);
    el.classList.toggle('leading', racing && race.leader === i);
    el.classList.toggle('double', double);
    el.classList.toggle('slow', slow !== null);
    const handicap = Math.max(0, Math.floor(Number(el.querySelector('.handicap').value) || 0));
    el.querySelector('.laps-done').textContent = race ? race.lapCount(i) : handicap;
    el.querySelector('.laps-total').textContent = race ? race.targetLaps : $('#laps').value;
    el.querySelector('.laps-of').hidden = (race ? race.mode : $('#mode').value) !== 'laps';
    const laps = lane?.laps ?? [];
    const tones = raceInfo?.lapTones[i] ?? [];
    const delta = lapDelta(laps);
    el.querySelector('.last').textContent = formatMs(laps.at(-1));
    el.querySelector('.last').dataset.tone = tones.at(-1) ?? '';
    el.querySelector('.delta').textContent = formatDelta(delta);
    el.querySelector('.delta').classList.toggle('faster', delta < 0);
    el.querySelector('.delta').classList.toggle('slower', delta > 0);
    // Lap numbers go on from the head start, as on the scoreboard.
    const offset = lane?.bonus ?? 0;
    el.querySelector('.recent-laps').replaceChildren(
      ...recentLaps(laps).map((recent) => {
        const lapEl = document.createElement('span');
        const numberEl = document.createElement('small');
        numberEl.textContent = recent.lap + offset;
        lapEl.append(numberEl, formatMs(recent.ms));
        lapEl.classList.toggle('fastest', recent.fastest);
        lapEl.dataset.tone = tones[recent.lap - 1] ?? '';
        return lapEl;
      }),
    );
    el.querySelector('.best').textContent = formatMs(lane?.bestMs);
    el.querySelector('.pace').textContent = formatMs(pace(laps));
    el.querySelector('.total').textContent = formatMs(lane?.totalMs);
    el.querySelector('.to-beat').textContent = formatMs(bestOf(trackRecords(), lane?.name ?? names[i]));
    const wins = winsFor(history, today, lane?.name ?? names[i]);
    el.querySelector('.wins').textContent = wins ? `🏆${wins}` : '';
    const place = lane?.position ? MEDALS[lane.position - 1] ?? lane.position : racing && race.leader === i ? '👑' : '';
    // In a slow zone: the quickest lap allowed, in seconds.
    const effects = `${double ? '⭐×2' : ''}${slow === null ? '' : `🚓≥${(slow / 1000).toFixed(1)}`}`;
    el.querySelector('.position').textContent = `${place}${lane?.jumpStart ? '⚠️' : ''}${effects}`;
  });
  renderFuel();
  renderTyres();
  renderStats();
  $('#start').disabled = raceActive();
  $('#finish').disabled = !raceActive();
}

function listItem(text, onDelete, deleteTitle) {
  const item = document.createElement('li');
  item.textContent = text;
  const button = document.createElement('button');
  button.className = 'small';
  button.textContent = '✕';
  button.title = deleteTitle;
  button.addEventListener('click', onDelete);
  item.append(button);
  return item;
}

function renderRecords() {
  $('#records').replaceChildren(
    ...trackRecords().map((record) =>
      listItem(
        `${formatMs(record.laps[0].ms)}  ${record.name}  (${record.laps[0].date})`,
        () => {
          setTrackRecords(layout, removeBest(trackRecords(), record.name));
          renderLanes();
        },
        `Delete this lap; ${record.name}'s next best takes its place`,
      ),
    ),
  );
}

function renderLayouts() {
  const names = [...new Set([...Object.keys(recordBook), layout])];
  $('#layout').replaceChildren(...names.map((name) => new Option(name, name)));
  $('#layout').value = layout;
}

function renderHistory() {
  const severalTracks = new Set(history.map((entry) => entry.layout)).size > 1;
  $('#history').replaceChildren(
    ...history.slice(0, HISTORY_SHOWN).map((entry) => {
      const results = entry.results.map(
        (result) =>
          `${MEDALS[result.position - 1] ?? result.position} ${result.name} ` +
          (result.totalMs ? formatMs(result.totalMs) : `${result.laps} ${result.laps === 1 ? 'lap' : 'laps'}`) +
          (result.bestMs ? ` (best ${formatMs(result.bestMs)})` : ''),
      );
      const where = severalTracks ? ` · ${entry.layout}` : '';
      const item = listItem(
        `${entry.day.slice(5)} ${entry.time}${where} · ${results.join('  ')}`,
        () => {
          history = history.filter((other) => other.id !== entry.id);
          save(STORAGE.history, history);
          renderHistory();
          renderLanes();
        },
        'Delete this race',
      );
      // Races keep their stats, to open side by side and compare.
      const columns = entry.results.filter((result) => result.stats?.laps > 0);
      if (columns.length) {
        const button = document.createElement('button');
        button.className = 'small';
        button.textContent = '📊';
        button.title = 'Show or hide the stats of this race';
        button.addEventListener('click', () => {
          const open = item.querySelector('table');
          if (open) open.remove();
          else item.append(statsTable(columns));
        });
        item.querySelector('button').before(button);
      }
      return item;
    }),
  );
}

function clockText(now) {
  const timed = (race ? race.mode : $('#mode').value) === 'timed';
  const duration = race ? race.durationMs : numberFrom('#minutes', 0.5, 30, 1) * 60000;
  if (!race || race.goTime === null) return timed ? formatMs(duration) : '00.00';
  const elapsed = (race.endTime ?? now) - race.goTime;
  return formatMs(timed ? duration - elapsed : elapsed);
}

function tickClock() {
  const now = performance.now();
  // A car on the line as the time runs out still gets its lap: wait for the camera to make up its mind.
  const deciding = detectors.some((detector) => detector.active && now - detector.lastTime < 500);
  if (!deciding && race?.tick(now)) afterRaceChange();
  const text = clockText(now);
  if ($('#clock').textContent !== text) $('#clock').textContent = text;
  requestAnimationFrame(tickClock);
}

// ---------- wiring ----------

zoneButtons.forEach((button, lane) => button.addEventListener('click', () => armZone(lane)));
colorButtons.forEach((button, lane) =>
  button.addEventListener('click', () => {
    learningLane = learningLane === lane ? null : lane;
    applyCarColors();
  }),
);
[0, 1].forEach((lane) => {
  $(`#zone-clear-${lane}`).addEventListener('click', () => setZone(lane, null));
  $(`#color-clear-${lane}`).addEventListener('click', () => {
    carColors[lane] = null;
    save(STORAGE.colors, carColors);
    if (learningLane === lane) learningLane = null;
    applyCarColors();
  });
});

$('#start').addEventListener('click', startRace);
$('#finish').addEventListener('click', finishRace);
$('#reset').addEventListener('click', resetRace);
$('#notice').addEventListener('click', () => showNotice(''));
$('#celebration').addEventListener('click', stopCelebration);
$('#guard').addEventListener('change', saveSettings);
for (const selector of ['#extra-redlight', '#extra-fuel', '#extra-photo', '#extra-safety', '#extra-star', '#extra-rain', '#extra-box']) {
  $(selector).addEventListener('change', () => {
    saveSettings();
    renderLanes();
  });
}
$('#reset-counts').addEventListener('click', resetCounts);

$('#sensitivity').addEventListener('input', () => {
  applySensitivity();
  saveSettings();
});
$('#lang').addEventListener('change', () => {
  announcer.setLanguage($('#lang').value);
  saveSettings();
});
$('#mode').addEventListener('change', () => {
  applyMode();
  saveSettings();
  renderLanes();
});
for (const selector of ['#laps', '#minutes', '#min-lap', '#jump-penalty', '#fuel-laps', '#red-every']) {
  $(selector).addEventListener('change', () => {
    saveSettings();
    renderLanes();
  });
}

$('#camera').addEventListener('change', () => {
  cameraId = $('#camera').value;
  saveSettings();
  if (!clipUrl) startCamera();
});
$('#exposure-lock').addEventListener('change', () => {
  saveSettings();
  applyExposureLock();
});
navigator.mediaDevices?.addEventListener?.('devicechange', listCameras);

$('#record-clip').addEventListener('click', toggleRecording);
$('#load-clip').addEventListener('click', () => $('#clip-file').click());
$('#clip-file').addEventListener('change', () => {
  const file = $('#clip-file').files[0];
  $('#clip-file').value = '';
  if (!file) return;
  if (clipUrl) URL.revokeObjectURL(clipUrl);
  clipUrl = URL.createObjectURL(file);
  playClip();
});
$('#replay-clip').addEventListener('click', playClip);
$('#back-to-camera').addEventListener('click', backToCamera);
video.addEventListener('loadedmetadata', fitStage);
video.addEventListener('ended', () => {
  if (!clipUrl) return;
  $('#camera-message').textContent =
    `Clip finished. Counted: lane 1 = ${tuning.counts[0]}, lane 2 = ${tuning.counts[1]}.`;
});
video.addEventListener('error', () => {
  if (clipUrl) $('#camera-message').textContent = 'Could not play this clip.';
});

laneEls.forEach((el, lane) => {
  el.querySelector('.name').addEventListener('change', () => {
    saveSettings();
    renderLanes();
  });
  el.querySelector('.handicap').addEventListener('change', () => {
    saveSettings();
    renderLanes();
  });
  el.querySelector('.racing').addEventListener('change', (event) => {
    // Somebody has to race.
    if (!laneEls.some((other) => other.querySelector('.racing').checked)) event.target.checked = true;
    saveSettings();
    renderLanes();
  });
  el.querySelector('.lap-plus').addEventListener('click', () => handleCrossing(lane, performance.now(), true));
  el.querySelector('.lap-minus').addEventListener('click', () => removeLastLap(lane));
  el.querySelector('.fuel').addEventListener('click', () => {
    if (raceInfo) raceInfo.pitting[lane] = false;
    refuel(lane, Infinity);
  });
  el.querySelector('.tyres').addEventListener('click', () => {
    if (raceInfo) raceInfo.pitting[lane] = false;
    changeTyres(lane, Infinity);
  });
});

$('#layout').addEventListener('change', () => {
  layout = $('#layout').value;
  saveSettings();
  renderRecords();
  renderLanes();
});
$('#new-layout').addEventListener('click', () => {
  const name = prompt('Name of the new track layout:')?.trim();
  if (!name) return;
  layout = name;
  recordBook[layout] ??= [];
  save(STORAGE.records, recordBook);
  saveSettings();
  renderLayouts();
  renderRecords();
  renderLanes();
});
$('#clear-records').addEventListener('click', () => {
  setTrackRecords(layout, []);
  renderLanes();
});
$('#clear-history').addEventListener('click', () => {
  history = [];
  save(STORAGE.history, history);
  renderHistory();
  renderLanes();
});

document.addEventListener('keydown', (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.target.matches('input:not([type=checkbox]):not([type=range]), select')) return;
  const lane = ['Digit1', 'Digit2'].indexOf(event.code);
  if (lane >= 0) {
    if (event.shiftKey) removeLastLap(lane);
    else handleCrossing(lane, performance.now(), true);
  } else if (event.code === 'Space') {
    event.preventDefault();
    startRace();
  } else if (event.code === 'Escape') {
    stopCelebration();
  }
});

// Detection only runs while the page is in front: a hidden page gets almost no camera frames.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden || !raceActive()) return;
  if (race.state === 'countdown') {
    resetRace();
    showNotice('The start was cancelled because this page was hidden. Keep it in front during a race. (Click to close.)');
  } else {
    showNotice('This page was hidden during the race, so laps may have been missed. Keep it in front. (Click to close.)');
  }
  announcer.beep(180, 500);
  announcer.say('hidden');
});

restoreSettings();
showClipControls(false);
renderLayouts();
renderLanes();
renderRecords();
renderHistory();
tickClock();
setInterval(renderTuning, 250);
scheduleFrame();
announcer.loadClips();
startCamera();
