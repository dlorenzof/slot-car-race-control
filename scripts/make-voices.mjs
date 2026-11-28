// Records the announcer's phrases and a few sound effects with ElevenLabs into audio/,
// so the page can play them.
//
//   npm run voices                     record what is missing: phrases without a name, sound effects,
//                                      and every phrase for the drivers recorded before
//   npm run voices -- Ana José         ... and for these drivers too (clips already made are kept)
//   npm run voices -- --force          record everything again (after changing the voice)
//   npm run voices -- --samples        one test phrase in every Spanish-speaking voice of the account,
//                                      to choose by ear (add --lang=en for English)
//
// Needs ELEVENLABS_API_KEY in .env.local (see .env.example). Uses no credits for clips that exist.
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PHRASES, clipKey } from '../src/phrases.js';

const API = 'https://api.elevenlabs.io';
const AUDIO_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'audio');
const MANIFEST = join(AUDIO_DIR, 'voices.json');
// The name said in the test phrases of --samples when none is given.
const SAMPLE_NAME = 'Ana';
// Voice ids or names from the ElevenLabs account, per language. Override in .env.local.
const DEFAULT_VOICES = { es: 'Leónidas', en: 'Charlie' };
// Said "before" each phrase (never recorded): sets the language and the mood of very short phrases.
const MOOD = {
  es: '¡Señoras y señores, qué carrera tan emocionante estamos viendo hoy!',
  en: 'Ladies and gentlemen, what an exciting race we are watching today!',
};
// Sound effects, described in words. Changing a description or length records it again.
const SOUNDS = {
  fireworks: {
    seconds: 8,
    text: 'Fireworks show: rockets whistle up and burst with loud pops and crackles while a small crowd cheers and applauds',
  },
  pit: { seconds: 2, text: 'Formula 1 pit stop: a pneumatic impact wrench spins twice, quick and loud' },
  siren: { seconds: 3, text: 'A police car siren wailing up and down, close and loud' },
  star: { seconds: 2, text: 'Video game power-up: a bright rising jingle with sparkling chimes' },
  thunder: { seconds: 3, text: 'A loud clap of thunder, then heavy rain starting to fall' },
  box: { seconds: 2, text: 'Video game item box: a quick ticking roulette that ends in a happy ding' },
};
// Lower stability and more style = more excited and less even.
const VOICE_SETTINGS = { stability: 0.4, similarity_boost: 0.8, style: 0.5, use_speaker_boost: true };

const args = process.argv.slice(2);
const force = args.includes('--force');
const samples = args.includes('--samples');
const sampleLang = args.find((arg) => arg.startsWith('--lang='))?.slice(7) ?? 'es';
const drivers = args.filter((arg) => !arg.startsWith('--')).map((name) => name.trim());
const apiKey = process.env.ELEVENLABS_API_KEY;
const model = process.env.ELEVENLABS_TTS_MODEL || 'eleven_multilingual_v2';

if (!apiKey) {
  console.error('ELEVENLABS_API_KEY is not set. Copy .env.example to .env.local and put the key there.');
  process.exit(1);
}

async function api(path, options = {}) {
  const response = await fetch(API + path, { ...options, headers: { 'xi-api-key': apiKey, ...options.headers } });
  if (!response.ok) {
    const raw = await response.text();
    let message = raw;
    try {
      const detail = JSON.parse(raw).detail;
      message = detail?.message ?? JSON.stringify(detail) ?? raw;
    } catch {
      // not JSON: show it as it came
    }
    throw new Error(`ElevenLabs ${response.status}: ${message}`);
  }
  return response;
}

async function speak(voiceId, text, lang) {
  const response = await api(`/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, model_id: model, voice_settings: VOICE_SETTINGS, previous_text: MOOD[lang] }),
  });
  return Buffer.from(await response.arrayBuffer());
}

const exists = (path) => access(path).then(() => true, () => false);
const slug = (text) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const accountVoices = (await (await api('/v2/voices?page_size=100')).json()).voices;

function findVoice(wanted) {
  const voice =
    accountVoices.find((candidate) => candidate.voice_id === wanted) ??
    accountVoices.find((candidate) => candidate.name.toLowerCase().startsWith(wanted.toLowerCase()));
  if (!voice) {
    const names = accountVoices.map((candidate) => candidate.name.split(' - ')[0]).join(', ');
    throw new Error(`No voice "${wanted}" in this ElevenLabs account. Voices: ${names}`);
  }
  return voice;
}

let spent = 0;

if (samples) {
  // The same phrase in every voice that speaks the language, in audio/samples/ (not kept in git).
  if (!PHRASES[sampleLang]) throw new Error(`No phrases for language "${sampleLang}".`);
  const text = PHRASES[sampleLang].winner(drivers[0] ?? SAMPLE_NAME);
  const speaksIt = (voice) => (voice.verified_languages ?? []).some((entry) => entry.language === sampleLang);
  await mkdir(join(AUDIO_DIR, 'samples'), { recursive: true });
  for (const voice of accountVoices.filter(speaksIt)) {
    const file = join(AUDIO_DIR, 'samples', `${sampleLang}-${slug(voice.name.split(' - ')[0])}.mp3`);
    if (await exists(file)) continue;
    await writeFile(file, await speak(voice.voice_id, text, sampleLang));
    spent += text.length;
    console.log(`sample  ${file}`);
  }
} else {
  const manifest = JSON.parse(await readFile(MANIFEST, 'utf8').catch(() => '{}'));
  for (const lang of Object.keys(PHRASES)) {
    const voice = findVoice(process.env[`ELEVENLABS_VOICE_${lang.toUpperCase()}`] || DEFAULT_VOICES[lang]);
    const entry = (manifest[lang] ??= { clips: {} });
    // Clips made with another voice or model are redone so the announcer stays one person.
    const sameVoice = entry.voiceId === voice.voice_id && entry.model === model;
    Object.assign(entry, { voice: voice.name, voiceId: voice.voice_id, model });
    // Drivers recorded earlier are kept up to date too, so a new phrase gets recorded for everybody.
    const known = Object.values(entry.clips).map((clip) => clip.name).filter(Boolean);
    const names = [...drivers, ...known].filter(
      (name, i, all) => all.findIndex((other) => clipKey('', other) === clipKey('', name)) === i,
    );
    await mkdir(join(AUDIO_DIR, lang), { recursive: true });

    for (const [phrase, build] of Object.entries(PHRASES[lang])) {
      for (const name of build.length ? names : ['']) {
        const key = clipKey(phrase, name);
        const text = build(name);
        const file = `${lang}/${slug(phrase)}${name ? `-${slug(name)}` : ''}.mp3`;
        const upToDate = sameVoice && entry.clips[key]?.text === text && (await exists(join(AUDIO_DIR, file)));
        if (upToDate && !force) continue;
        await writeFile(join(AUDIO_DIR, file), await speak(voice.voice_id, text, lang));
        entry.clips[key] = name ? { file, text, name } : { file, text };
        spent += text.length;
        console.log(`${lang}  ${voice.name.split(' - ')[0]}  ${text}`);
        await writeFile(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
      }
    }
  }

  manifest.sfx ??= {};
  await mkdir(join(AUDIO_DIR, 'sfx'), { recursive: true });
  for (const [name, { text, seconds }] of Object.entries(SOUNDS)) {
    const file = `sfx/${name}.mp3`;
    const known = manifest.sfx[name];
    const upToDate = known?.text === text && known?.seconds === seconds && (await exists(join(AUDIO_DIR, file)));
    if (upToDate && !force) continue;
    try {
      const response = await api('/v1/sound-generation?output_format=mp3_44100_128', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, duration_seconds: seconds, prompt_influence: 0.5 }),
      });
      await writeFile(join(AUDIO_DIR, file), Buffer.from(await response.arrayBuffer()));
      manifest.sfx[name] = { file, text, seconds };
      console.log(`sfx ${name}: ${text}`);
    } catch (error) {
      // The page works without sound effects, so carry on.
      console.warn(`sfx ${name} not recorded: ${error.message}`);
    }
  }
  await writeFile(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
}

const { character_count: used, character_limit: limit } = await (await api('/v1/user/subscription')).json();
console.log(`Done. ${spent} characters recorded now; the account has used ${used} of ${limit} this period.`);
