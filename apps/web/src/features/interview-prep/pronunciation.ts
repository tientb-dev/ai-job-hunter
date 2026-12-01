import { useEffect, useSyncExternalStore } from 'react';

/** CMU dictionary: lowercase word → ARPAbet ("HH AH0 L OW1"). */
export type Dictionary = Readonly<Record<string, string>>;
export interface Segment {
  kind: 'ipa' | 'unknown' | 'text';
  text: string;
}

const VOWELS: Record<string, string> = {
  AA: 'ɑ',
  AE: 'æ',
  AO: 'ɔ',
  AW: 'aʊ',
  AY: 'aɪ',
  EH: 'ɛ',
  EY: 'eɪ',
  IH: 'ɪ',
  IY: 'i',
  OW: 'oʊ',
  OY: 'ɔɪ',
  UH: 'ʊ',
  UW: 'u',
};
const CONSONANTS: Record<string, string> = {
  B: 'b',
  CH: 'tʃ',
  D: 'd',
  DH: 'ð',
  F: 'f',
  G: 'ɡ',
  HH: 'h',
  JH: 'dʒ',
  K: 'k',
  L: 'l',
  M: 'm',
  N: 'n',
  NG: 'ŋ',
  P: 'p',
  R: 'ɹ',
  S: 's',
  SH: 'ʃ',
  T: 't',
  TH: 'θ',
  V: 'v',
  W: 'w',
  Y: 'j',
  Z: 'z',
  ZH: 'ʒ',
};
// Clusters that may start an English syllable; a stress mark goes before the
// longest one that ends the consonants between two vowels (maximal onset).
const ONSETS = new Set([
  'P L',
  'P R',
  'P Y',
  'B L',
  'B R',
  'B Y',
  'T R',
  'T W',
  'D R',
  'D W',
  'K L',
  'K R',
  'K W',
  'K Y',
  'G L',
  'G R',
  'G W',
  'F L',
  'F R',
  'F Y',
  'TH R',
  'SH R',
  'S P',
  'S T',
  'S K',
  'S M',
  'S N',
  'S L',
  'S W',
  'S F',
  'V Y',
  'M Y',
  'N Y',
  'HH Y',
  'S P L',
  'S P R',
  'S T R',
  'S K R',
  'S K W',
  'S K Y',
  'S P Y',
]);
const onset = (cluster: string[]) =>
  cluster.length === 1 ? cluster[0] !== 'NG' : ONSETS.has(cluster.join(' '));

/** One ARPAbet pronunciation → American IPA; stress marks only with 2+ syllables. */
export function arpabetToIpa(arpabet: string): string {
  const phones = arpabet
    .trim()
    .split(/\s+/u)
    .map((p) => {
      const m = /^([A-Z]+)([012])?$/u.exec(p);
      if (!m) throw new Error(`Unknown ARPAbet phone: ${p}`);
      return { base: m[1]!, stress: m[2] };
    });
  const out = phones.map(({ base, stress }) => {
    if (base === 'AH') return stress === '0' ? 'ə' : 'ʌ';
    if (base === 'ER') return stress === '0' ? 'ɚ' : 'ɝ';
    const ipa = VOWELS[base] ?? CONSONANTS[base];
    if (!ipa) throw new Error(`Unknown ARPAbet phone: ${base}`);
    return ipa;
  });
  const vowels = phones.flatMap((p, i) => (p.stress ? [i] : []));
  if (vowels.length < 2) return out.join('');
  let prev = -1;
  for (const v of vowels) {
    const stress = phones[v]!.stress;
    if (stress === '1' || stress === '2') {
      let start = prev + 1;
      if (prev >= 0)
        while (start < v && !onset(phones.slice(start, v).map((p) => p.base)))
          start += 1;
      out[start] = (stress === '1' ? 'ˈ' : 'ˌ') + out[start];
    }
    prev = v;
  }
  return out.join('');
}

const LETTERS: Record<string, string> = {
  A: 'eɪ',
  C: 'si',
  D: 'di',
  E: 'i',
  H: 'eɪtʃ',
  I: 'aɪ',
  J: 'dʒeɪ',
  K: 'keɪ',
  L: 'ɛl',
  M: 'ɛm',
  O: 'oʊ',
  P: 'pi',
  Q: 'kju',
  R: 'ɑɹ',
  S: 'ɛs',
  T: 'ti',
  U: 'ju',
  V: 'vi',
  W: 'dʌbəlju',
  X: 'ɛks',
};
/** Spelled letter by letter. Explicit on purpose: other capitalised words are not. */
const INITIALISMS = [
  'API',
  'AWS',
  'CEO',
  'CI',
  'CSS',
  'CTO',
  'CV',
  'HR',
  'HTML',
  'IT',
  'JD',
  'KPI',
  'QA',
  'UI',
  'UX',
];
const spell = (word: string) =>
  [...word]
    .map((l, i, all) => (i === all.length - 1 ? 'ˈ' : 'ˌ') + LETTERS[l])
    .join('');

const WORD = /[A-Za-z0-9]+(?:'[A-Za-z]+)*/gu;

function word(token: string, dictionary: Dictionary): string | null {
  if (INITIALISMS.includes(token)) return spell(token);
  // "APIs", "CVs": the letter name ends in a vowel, so the plural is /z/.
  if (token.endsWith('s') && INITIALISMS.includes(token.slice(0, -1)))
    return `${spell(token.slice(0, -1))}z`;
  const entry = dictionary[token.toLowerCase()];
  return entry ? arpabetToIpa(entry) : null;
}

/** Splits English text into IPA words, unknown words (kept as written) and the text between. */
export function transcribe(text: string, dictionary: Dictionary): Segment[] {
  const source = text.replace(/[’‘]/gu, "'");
  const segments: Segment[] = [];
  const push = (kind: Segment['kind'], value: string) => {
    const last = segments[segments.length - 1];
    if (last?.kind === kind && kind !== 'unknown') last.text += value;
    else if (value) segments.push({ kind, text: value });
  };
  let at = 0;
  for (const match of source.matchAll(WORD)) {
    push('text', text.slice(at, match.index));
    const ipa = word(match[0], dictionary);
    // Unknown words keep the original spelling (and original apostrophes).
    push(
      ipa === null ? 'unknown' : 'ipa',
      ipa ?? text.slice(match.index, match.index + match[0].length),
    );
    at = match.index + match[0].length;
  }
  push('text', text.slice(at));
  return segments;
}

// ------------------------------------------------- shared preference + lazy load
const STORAGE_KEY = 'ajh.interviewPronunciation';
type Status = 'idle' | 'loading' | 'ready' | 'error';
interface State {
  enabled: boolean;
  status: Status;
  dictionary: Dictionary | null;
}

function stored(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
}

/** Swappable for tests; the dictionary is its own chunk, fetched on first use only. */
export const dictionaryLoader = {
  load: async (): Promise<Dictionary> =>
    (await import('cmu-pronouncing-dictionary')).dictionary,
};

let state: State = { enabled: stored(), status: 'idle', dictionary: null };
const listeners = new Set<() => void>();
const update = (next: Partial<State>) => {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
};

function ensureLoaded() {
  if (state.status === 'loading' || state.status === 'ready') return;
  update({ status: 'loading' });
  dictionaryLoader.load().then(
    (dictionary) => update({ status: 'ready', dictionary }),
    () => update({ status: 'error' }),
  );
}

export function setPronunciationEnabled(enabled: boolean) {
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off');
  } catch {
    // Not persisted; the choice still applies for this page load.
  }
  update({ enabled });
  if (enabled) ensureLoaded();
}

/** Retry after a failed load; the toggle stays on. */
export const retryPronunciation = ensureLoaded;

/** Test-only: forget the loaded dictionary and re-read the stored preference. */
export function resetPronunciationForTests() {
  state = { enabled: stored(), status: 'idle', dictionary: null };
  listeners.forEach((l) => l());
}

export function usePronunciation(): State {
  const snapshot = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
  // A stored "on" from an earlier visit loads the dictionary on first use.
  useEffect(() => {
    if (snapshot.enabled && snapshot.status === 'idle') ensureLoaded();
  }, [snapshot.enabled, snapshot.status]);
  return snapshot;
}
