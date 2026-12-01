import { useSyncExternalStore } from 'react';

const ABBREVIATIONS = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'sr',
  'jr',
  'st',
  'vs',
  'etc',
  'e.g',
  'i.e',
  'inc',
  'ltd',
  'co',
  'corp',
  'no',
  'approx',
  'dept',
  'u.s',
  'a.m',
  'p.m',
  'fig',
  'jan',
  'feb',
  'mar',
  'apr',
  'jun',
  'jul',
  'aug',
  'sep',
  'sept',
  'oct',
  'nov',
  'dec',
]);

/**
 * English sentences as slices of `text`; joined they equal `text`, so the
 * original wording and spacing are never changed. Ends at . ! ? (plus closing
 * quotes/brackets) followed by whitespace, or at a line break. Known
 * abbreviations and single initials ("J. Smith") do not end a sentence.
 */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  const end = /[.!?]+["'”’)\]]*\s+|\n+/gu;
  for (const m of text.matchAll(end)) {
    const cut = m.index + m[0].length;
    // "Really?" she asked: a lowercase continuation is the same sentence.
    if (!m[0].includes('\n') && /^\p{Ll}/u.test(text.slice(cut))) continue;
    if (m[0].startsWith('.') && !m[0].startsWith('..')) {
      const word = /([A-Za-z.]+)$/u.exec(text.slice(start, m.index))?.[1];
      const key = word?.toLowerCase();
      if (key && (ABBREVIATIONS.has(key) || /^[A-Z]$/u.test(word!))) continue;
    }
    out.push(text.slice(start, cut));
    start = cut;
  }
  if (start < text.length) out.push(text.slice(start));
  return out.filter((s) => s.trim());
}

// ------------------------------------------------------------ speech store
export const RATES = [0.75, 1, 1.25] as const;
export type Rate = (typeof RATES)[number];
export type SpeechError = 'NO_VOICE' | 'FAILED';
interface State {
  supported: boolean;
  /** The Listen control currently playing, if any. */
  speakingId: string | null;
  error: { id: string; code: SpeechError } | null;
  rate: Rate;
  /** English voices the browser lists now (empty until they load). */
  voices: VoiceOption[];
  /** The voice Listen will use: saved choice if listed, else the default order. */
  voiceId: string | null;
}
export interface VoiceOption {
  /** voiceURI (or name): the only identifier saved or compared. */
  id: string;
  name: string;
  /** Display only: a shorter form of `name`. */
  label: string;
  lang: string;
  /** false: an online voice; the browser may send the text to its provider. */
  local: boolean;
}
const RATE_KEY = 'ajh.speechRate';
const VOICE_KEY = 'ajh.speechVoice';
const synth = () =>
  typeof window !== 'undefined' && 'speechSynthesis' in window
    ? window.speechSynthesis
    : null;
const storedRate = (): Rate => {
  try {
    const v = Number(localStorage.getItem(RATE_KEY));
    return (RATES as readonly number[]).includes(v) ? (v as Rate) : 1;
  } catch {
    return 1;
  }
};

const storedVoice = () => {
  try {
    return localStorage.getItem(VOICE_KEY);
  } catch {
    return null;
  }
};
const initial = (): State => ({
  supported: !!synth() && typeof SpeechSynthesisUtterance !== 'undefined',
  speakingId: null,
  error: null,
  rate: storedRate(),
  voices: [],
  voiceId: null,
});
let state = initial();
const listeners = new Set<() => void>();
const update = (next: Partial<State>) => {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
};
// Each speak() bumps this, so callbacks from a cancelled run are ignored.
let run = 0;
// What is playing now, so a speed change can restart it.
let current: { id: string; text: string } | null = null;

const lang = (v: SpeechSynthesisVoice) =>
  v.lang.replace('_', '-').toLowerCase();
const voiceId = (v: SpeechSynthesisVoice) => v.voiceURI || v.name;
const english = (voices: readonly SpeechSynthesisVoice[]) =>
  voices.filter((v) => lang(v).startsWith('en'));

/**
 * The saved voice if listed; else Google US English (in real-browser tests it
 * followed the rate far better than the Windows voices and matches the US IPA);
 * else another en-US voice; else any English voice; null if none is listed.
 */
export function pickVoice(
  voices: readonly SpeechSynthesisVoice[],
  saved: string | null = null,
): SpeechSynthesisVoice | null {
  const en = english(voices);
  return (
    en.find((v) => saved !== null && voiceId(v) === saved) ??
    en.find((v) => /^google us english$/iu.test(v.name.trim())) ??
    en.find((v) => lang(v) === 'en-us') ??
    en[0] ??
    null
  );
}

/**
 * Short display name. "Microsoft David - English (United States)" becomes
 * "Microsoft David (US)" and "Google UK English Female" becomes "Google UK
 * Female". A name without an accent hint gets its region ("Samantha (US)").
 */
export function voiceLabel(name: string, lang: string): string {
  const region = /^[a-z]{2,3}[-_]([a-z]{2})\b/iu.exec(lang)?.[1]?.toUpperCase();
  const trimmed = name.trim();
  const google = /^Google (\S+) English (.+)$/u.exec(trimmed);
  if (google) return `Google ${google[1]} ${google[2]}`;
  const localized = /^(.+?) - English(?: \(.+\))?$/u.exec(trimmed);
  if (localized) return region ? `${localized[1]} (${region})` : localized[1]!;
  const hinted =
    /\b(English|US|UK|AU|CA|IN|IE|NZ|ZA)\b|\(/u.test(trimmed) || !region;
  return hinted ? trimmed : `${trimmed} (${region})`;
}
// Two voices with the same short label show their full names instead.
const withLabels = (options: VoiceOption[]) =>
  options.map((o) =>
    options.some((x) => x !== o && x.label === o.label)
      ? { ...o, label: o.name }
      : o,
  );

/** Re-reads the browser's voices; they often arrive after page load. */
function refreshVoices() {
  const all = synth()?.getVoices() ?? [];
  const chosen = pickVoice(all, storedVoice());
  update({
    voices: withLabels(
      english(all).map((v) => ({
        id: voiceId(v),
        name: v.name,
        label: voiceLabel(v.name, v.lang),
        lang: v.lang.replace('_', '-'),
        local: v.localService,
      })),
    ),
    voiceId: chosen ? voiceId(chosen) : null,
  });
}

/** Read at cleanup time: a stale render value could stop another control. */
export const speakingIdNow = () => state.speakingId;

export function stopSpeech() {
  run += 1;
  current = null;
  synth()?.cancel();
  if (state.speakingId) update({ speakingId: null });
}

/** Speaks `text` for control `id`, replacing anything already playing. */
export function speak(id: string, text: string) {
  const s = synth();
  if (!s || !state.supported) return;
  stopSpeech();
  const voices = s.getVoices();
  const voice = pickVoice(voices, storedVoice());
  // An empty list means voices are still loading; let the browser choose.
  if (voices.length && !voice)
    return update({ error: { id, code: 'NO_VOICE' } });
  const mine = run;
  current = { id, text };
  // One utterance per sentence: Chrome may stop long utterances silently.
  const parts = splitSentences(text).map((p) => p.trim());
  update({ speakingId: id, error: null });
  parts.forEach((part, i) => {
    const u = new SpeechSynthesisUtterance(part);
    u.lang = 'en-US';
    if (voice) u.voice = voice;
    u.rate = state.rate;
    if (i === parts.length - 1)
      u.onend = () => {
        if (mine !== run) return;
        current = null;
        update({ speakingId: null });
      };
    u.onerror = (e) => {
      if (mine !== run || e.error === 'interrupted' || e.error === 'canceled')
        return;
      run += 1;
      current = null;
      s.cancel();
      update({ speakingId: null, error: { id, code: 'FAILED' } });
    };
    s.speak(u);
  });
}

export function setSpeechRate(rate: Rate) {
  try {
    localStorage.setItem(RATE_KEY, String(rate));
  } catch {
    // Not persisted; applies for this page load.
  }
  update({ rate });
  // Queued utterances keep the rate they were created with, so a change
  // during playback restarts the same text at the new speed.
  if (current) speak(current.id, current.text);
}

/** Saves the user's voice; a saved voice missing on this device falls back. */
export function setSpeechVoice(id: string) {
  try {
    localStorage.setItem(VOICE_KEY, id);
  } catch {
    // Not persisted; applies for this page load.
  }
  refreshVoices();
  if (current) speak(current.id, current.text);
}

function listenForVoices() {
  const s = synth();
  if (!s) return;
  s.addEventListener?.('voiceschanged', refreshVoices);
  refreshVoices();
}

/** Test-only: re-detect support and voices, and reset playback. */
export function resetSpeechForTests() {
  run += 1;
  current = null;
  state = initial();
  listenForVoices();
  listeners.forEach((l) => l());
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', stopSpeech);
  listenForVoices();
}

export function useSpeech(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}
