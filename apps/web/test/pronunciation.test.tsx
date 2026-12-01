import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, test, vi } from 'vitest';
import { setLocale } from '../src/app/i18n';
import {
  arpabetToIpa,
  dictionaryLoader,
  resetPronunciationForTests,
  transcribe,
  type Dictionary,
} from '../src/features/interview-prep/pronunciation';
import {
  pickVoice,
  voiceLabel,
  resetSpeechForTests,
  splitSentences,
} from '../src/features/interview-prep/speech';
import { SessionSummary } from '../src/features/interview-prep/SessionSummary';
import type { MockSession } from '../src/features/interview-prep/mock-interview-api';
import { act, fireEvent, render, screen, waitFor } from './render';

// Synthetic entries in CMU format; the real dictionary is never loaded here.
const DICT: Dictionary = {
  tell: 'T EH1 L',
  me: 'M IY1',
  about: 'AH0 B AW1 T',
  yourself: 'Y ER0 S EH1 L F',
  i: 'AY1',
  "don't": 'D OW1 N T',
  "it's": 'IH1 T S',
  ready: 'R EH1 D IY0',
  extra: 'EH1 K S T R AH0',
  understand: 'AH2 N D ER0 S T AE1 N D',
  the: 'DH AH0',
  and: 'AH0 N D',
  it: 'IH1 T',
  in: 'IH0 N',
};
const ipa = (text: string) =>
  transcribe(text, DICT)
    .map((s) => (s.kind === 'unknown' ? `[${s.text}]` : s.text))
    .join('');

beforeEach(() => {
  resetPronunciationForTests();
  resetSpeechForTests();
});

test('converts ARPAbet to American IPA with stress before the syllable onset', () => {
  expect(arpabetToIpa('AH0 B AW1 T')).toBe('əˈbaʊt');
  expect(arpabetToIpa('AH2 N D ER0 S T AE1 N D')).toBe('ˌʌndɚˈstænd');
  // Maximal legal onset: "str" starts the second syllable.
  expect(arpabetToIpa('IH0 N S T R AH1 K SH AH0 N')).toBe('ɪnˈstɹʌkʃən');
  expect(arpabetToIpa('EH1 K S T R AH0')).toBe('ˈɛkstɹə');
  // One syllable: no stress mark; stressed vs unstressed AH/ER differ.
  expect(arpabetToIpa('M IY1')).toBe('mi');
  expect(arpabetToIpa('B ER1 D')).toBe('bɝd');
  expect(arpabetToIpa('B AH1 T')).toBe('bʌt');
  expect(() => arpabetToIpa('XX1')).toThrow();
});

test('keeps punctuation, spacing, contractions and line breaks', () => {
  expect(ipa('Tell me about yourself.')).toBe('tɛl mi əˈbaʊt jɚˈsɛlf.');
  expect(ipa("I don’t — it's ready!\nAnd the extra")).toBe(
    'aɪ doʊnt — ɪts ˈɹɛdi!\nənd ðə ˈɛkstɹə',
  );
});

test('keeps unknown words and numbers as written', () => {
  expect(ipa('Kubernetes and Node.js in 2024')).toBe(
    '[Kubernetes] ənd [Node].[js] ɪn [2024]',
  );
  expect(transcribe('Kubernetes', DICT)).toEqual([
    { kind: 'unknown', text: 'Kubernetes' },
  ]);
});

test('spells only the listed initialisms letter by letter', () => {
  expect(ipa('API, HTML/CSS, HR, CV, JD')).toBe(
    'ˌeɪˌpiˈaɪ, ˌeɪtʃˌtiˌɛmˈɛl/ˌsiˌɛsˈɛs, ˌeɪtʃˈɑɹ, ˌsiˈvi, ˌdʒeɪˈdi',
  );
  expect(ipa('APIs')).toBe('ˌeɪˌpiˈaɪz');
  // Lowercase "it" is the word; other capitals are not spelled out.
  expect(ipa('IT it')).toBe('ˌaɪˈti ɪt');
  expect(ipa('TELL NASA')).toBe('tɛl [NASA]');
});

// ------------------------------------------------------------ components
const session = (): MockSession => ({
  id: '00000000-0000-4000-8000-000000000001',
  source: 'curated',
  jobId: null,
  status: 'completed',
  currentIndex: 1,
  version: 1,
  items: [
    {
      questionId: 'hr-intro-01',
      questionText: 'Tell me about yourself.',
      answer: 'Synthetic answer.',
      feedback: {
        mode: 'express',
        questionId: 'hr-intro-01',
        answersQuestion: null,
        mainIssue: 'Câu trả lời ngắn.',
        corrections: [],
        suggestion: "I don't understand Kubernetes.",
        suggestionWithheld: null,
        followUpQuestions: [],
        phrases: [],
        technicalNote: null,
        cvCheck: { status: 'unavailable', notices: [] },
      },
      skipped: false,
    },
  ],
  summary: {
    total: 1,
    answered: 1,
    skipped: 0,
    unanswered: 0,
    withFeedback: 1,
  },
});
const renderSummary = () =>
  render(
    <MemoryRouter>
      <SessionSummary
        session={session()}
        pending={false}
        onNew={() => {}}
        onDelete={() => {}}
      />
    </MemoryRouter>,
  );
const toggle = () =>
  screen.getByRole('switch', { name: 'Show pronunciation (IPA)' });

test('off by default: no dictionary load and no IPA', () => {
  const load = vi.spyOn(dictionaryLoader, 'load');
  renderSummary();
  expect(toggle()).not.toBeChecked();
  expect(screen.queryAllByTestId('ipa')).toHaveLength(0);
  expect(load).not.toHaveBeenCalled();
});

test('saved session results show IPA below English text only, loading once', async () => {
  const load = vi.spyOn(dictionaryLoader, 'load').mockResolvedValue(DICT);
  renderSummary();
  fireEvent.click(toggle());
  expect(screen.getByRole('status')).toHaveTextContent(
    'Loading pronunciation dictionary…',
  );
  await waitFor(() => expect(screen.getAllByTestId('ipa')).toHaveLength(2));
  const [question, suggestion] = screen.getAllByTestId('ipa');
  expect(question).toHaveTextContent('tɛl mi əˈbaʊt jɚˈsɛlf.');
  expect(suggestion).toHaveTextContent('aɪ doʊnt ˌʌndɚˈstænd Kubernetes.');
  expect(suggestion!.querySelector('[data-unknown]')).toHaveTextContent(
    'Kubernetes',
  );
  // The Vietnamese feedback line gets no IPA.
  expect(
    screen.getByText('Câu trả lời ngắn.').parentElement,
  ).not.toContainElement(question!);
  expect(localStorage.getItem('ajh.interviewPronunciation')).toBe('on');
  fireEvent.click(toggle());
  expect(screen.queryAllByTestId('ipa')).toHaveLength(0);
  fireEvent.click(toggle());
  expect(screen.getAllByTestId('ipa')).toHaveLength(2);
  expect(load).toHaveBeenCalledTimes(1);
});

test('remembers the preference across reloads', async () => {
  localStorage.setItem('ajh.interviewPronunciation', 'on');
  resetPronunciationForTests();
  vi.spyOn(dictionaryLoader, 'load').mockResolvedValue(DICT);
  renderSummary();
  expect(toggle()).toBeChecked();
  await waitFor(() => expect(screen.getAllByTestId('ipa')).toHaveLength(2));
});

test('a failed load is recoverable and keeps the screen usable', async () => {
  const load = vi
    .spyOn(dictionaryLoader, 'load')
    .mockRejectedValueOnce(new Error('chunk failed'))
    .mockResolvedValueOnce(DICT);
  renderSummary();
  fireEvent.click(toggle());
  expect(
    await screen.findByText(
      'Pronunciation could not be loaded. You can keep practising without it.',
    ),
  ).toBeInTheDocument();
  expect(screen.getByText('Tell me about yourself.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(screen.getAllByTestId('ipa')).toHaveLength(2));
  expect(load).toHaveBeenCalledTimes(2);
});

test('the control is localized in Vietnamese', () => {
  setLocale('vi-VN');
  renderSummary();
  expect(
    screen.getByRole('switch', { name: 'Hiện phiên âm (IPA)' }),
  ).toBeInTheDocument();
});

// ------------------------------------------------------------ sentences
test('splits sentences without changing the text', () => {
  const text =
    'I met Dr. Smith at 9 a.m. today. We used Node.js, e.g. for APIs, and it cost $1.50!  "Really?" she asked...\nNew line J. Doe works at Acme Inc. in the U.S. Done';
  const parts = splitSentences(text);
  expect(parts.join('')).toBe(text);
  expect(parts.map((p) => p.trim())).toEqual([
    'I met Dr. Smith at 9 a.m. today.',
    'We used Node.js, e.g. for APIs, and it cost $1.50!',
    '"Really?" she asked...',
    'New line J. Doe works at Acme Inc. in the U.S. Done',
  ]);
  expect(splitSentences('')).toEqual([]);
});

test('IPA appears under each English sentence of a suggestion', async () => {
  vi.spyOn(dictionaryLoader, 'load').mockResolvedValue(DICT);
  const s = session();
  s.items[0]!.feedback!.suggestion = "I don't understand. Tell me about it!";
  render(
    <MemoryRouter>
      <SessionSummary
        session={s}
        pending={false}
        onNew={() => {}}
        onDelete={() => {}}
      />
    </MemoryRouter>,
  );
  fireEvent.click(toggle());
  await waitFor(() => expect(screen.getAllByTestId('ipa')).toHaveLength(3));
  const lines = screen.getAllByTestId('ipa').map((e) => e.textContent);
  expect(lines.slice(1)).toEqual([
    '/aɪ doʊnt ˌʌndɚˈstænd./',
    '/tɛl mi əˈbaʊt ɪt!/',
  ]);
  // Each IPA line directly follows its own English sentence.
  const second = screen.getByText('Tell me about it!');
  expect(second.nextElementSibling).toHaveTextContent('/tɛl mi əˈbaʊt ɪt!/');
});

// ------------------------------------------------------------ speech
class FakeUtterance {
  lang = '';
  voice: unknown = null;
  rate = 1;
  onend: (() => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  constructor(readonly text: string) {}
}
const voices = [
  { lang: 'en-GB', name: 'UK' },
  { lang: 'en_US', name: 'US' },
];
function stubSpeech(list: unknown[] = voices) {
  const spoken: FakeUtterance[] = [];
  const synth = {
    speak: vi.fn((u: FakeUtterance) => spoken.push(u)),
    cancel: vi.fn(),
    getVoices: vi.fn(() => list),
  };
  vi.stubGlobal('speechSynthesis', synth);
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  act(() => resetSpeechForTests());
  return { synth, spoken };
}
const listenButtons = () => screen.getAllByRole('button', { name: 'Listen' });

test('plays per sentence with an American voice and the chosen speed, without loading IPA', () => {
  const load = vi.spyOn(dictionaryLoader, 'load');
  const { spoken } = stubSpeech();
  const s = session();
  s.items[0]!.feedback!.suggestion = "I don't understand. Tell me about it!";
  render(
    <MemoryRouter>
      <SessionSummary
        session={s}
        pending={false}
        onNew={() => {}}
        onDelete={() => {}}
      />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: '0.75×' }));
  expect(localStorage.getItem('ajh.speechRate')).toBe('0.75');
  fireEvent.click(listenButtons()[1]!);
  expect(spoken.map((u) => u.text)).toEqual([
    "I don't understand.",
    'Tell me about it!',
  ]);
  expect(spoken.every((u) => u.lang === 'en-US' && u.rate === 0.75)).toBe(true);
  expect((spoken[0]!.voice as { name: string }).name).toBe('US');
  expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
  act(() => spoken[1]!.onend!());
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  expect(load).not.toHaveBeenCalled();
});

test('never overlaps: a new Listen or Stop cancels the current speech', () => {
  const { synth, spoken } = stubSpeech();
  renderSummary();
  fireEvent.click(listenButtons()[0]!);
  fireEvent.click(listenButtons()[0]!); // the other control (first is now Stop)
  expect(synth.cancel).toHaveBeenCalledTimes(2);
  expect(screen.getAllByRole('button', { name: 'Stop' })).toHaveLength(1);
  // A late end event from the cancelled run is ignored.
  act(() => spoken[0]!.onend!());
  expect(screen.getAllByRole('button', { name: 'Stop' })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  expect(synth.cancel).toHaveBeenCalledTimes(3);
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
});

test('leaving the screen stops playback', () => {
  const { synth } = stubSpeech();
  const view = renderSummary();
  fireEvent.click(listenButtons()[0]!);
  const before = synth.cancel.mock.calls.length;
  view.unmount();
  expect(synth.cancel.mock.calls.length).toBe(before + 1);
});

test('reports a missing English voice and playback errors', () => {
  const { spoken } = stubSpeech([{ lang: 'vi-VN', name: 'VN' }]);
  renderSummary();
  fireEvent.click(listenButtons()[0]!);
  expect(spoken).toHaveLength(0);
  expect(screen.getByRole('alert')).toHaveTextContent(
    'No English voice is available on this device.',
  );
  const ok = stubSpeech();
  fireEvent.click(listenButtons()[0]!);
  act(() => ok.spoken[0]!.onerror!({ error: 'synthesis-failed' }));
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Audio could not be played. Try again.',
  );
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
});

test('unsupported browsers hide Listen and the speed control', () => {
  resetSpeechForTests(); // jsdom has no speechSynthesis
  renderSummary();
  expect(screen.queryByRole('button', { name: 'Listen' })).toBeNull();
  expect(screen.queryByRole('group', { name: 'Listening speed' })).toBeNull();
  expect(
    screen.getByText('Listening is not available in this browser.'),
  ).toBeInTheDocument();
});

test('each IPA sentence has one pair of / delimiters glued to its edge words', async () => {
  vi.spyOn(dictionaryLoader, 'load').mockResolvedValue(DICT);
  const s = session();
  // Unknown words at both edges, an internal slash and a lone word.
  s.items[0]!.questionText = 'Kubernetes and HTML/CSS in 2024';
  s.items[0]!.feedback!.suggestion = 'Ready!';
  render(
    <MemoryRouter>
      <SessionSummary
        session={s}
        pending={false}
        onNew={() => {}}
        onDelete={() => {}}
      />
    </MemoryRouter>,
  );
  fireEvent.click(toggle());
  await waitFor(() => expect(screen.getAllByTestId('ipa')).toHaveLength(2));
  const [question, suggestion] = screen.getAllByTestId('ipa');
  expect(question!.textContent).toBe(
    '/Kubernetes ənd ˌeɪtʃˌtiˌɛmˈɛl/ˌsiˌɛsˈɛs ɪn 2024/',
  );
  expect(suggestion!.textContent).toBe('/ˈɹɛdi!/');
  for (const line of [question!, suggestion!]) {
    const first = line.firstElementChild as HTMLElement;
    const last = line.lastElementChild as HTMLElement;
    // No standalone delimiter: each / shares a no-wrap span with a word.
    expect(first.textContent!.startsWith('/')).toBe(true);
    expect(first.textContent!.length).toBeGreaterThan(1);
    expect(last.textContent!.endsWith('/')).toBe(true);
    expect(last.textContent!.length).toBeGreaterThan(1);
    expect(first).toHaveStyle({ whiteSpace: 'nowrap' });
    expect(last).toHaveStyle({ whiteSpace: 'nowrap' });
    // Only unknown words are italic, never the delimiters or the line.
    expect(line.tagName).not.toBe('I');
    line
      .querySelectorAll('i')
      .forEach((i) => expect(i.textContent).not.toContain('/'));
  }
  expect(
    [...question!.querySelectorAll('i')].map((i) => i.textContent),
  ).toEqual(['Kubernetes', '2024']);
});

test('changing speed during playback restarts the same text at the new rate', () => {
  const { synth, spoken } = stubSpeech();
  const s = session();
  s.items[0]!.feedback!.suggestion = "I don't understand. Tell me about it!";
  render(
    <MemoryRouter>
      <SessionSummary
        session={s}
        pending={false}
        onNew={() => {}}
        onDelete={() => {}}
      />
    </MemoryRouter>,
  );
  // Idle: a speed change only stores the preference.
  fireEvent.click(screen.getByRole('button', { name: '0.75×' }));
  expect(spoken).toHaveLength(0);
  fireEvent.click(listenButtons()[1]!);
  expect(spoken.map((u) => u.rate)).toEqual([0.75, 0.75]);
  const cancels = synth.cancel.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: '1.25×' }));
  expect(synth.cancel.mock.calls.length).toBe(cancels + 1);
  expect(spoken.slice(2).map((u) => [u.text, u.rate])).toEqual([
    ["I don't understand.", 1.25],
    ['Tell me about it!', 1.25],
  ]);
  expect(screen.getAllByRole('button', { name: 'Stop' })).toHaveLength(1);
  expect(localStorage.getItem('ajh.speechRate')).toBe('1.25');
  // The cancelled first run cannot end the restarted one.
  act(() => spoken[1]!.onend!());
  expect(screen.getAllByRole('button', { name: 'Stop' })).toHaveLength(1);
  act(() => spoken[3]!.onend!());
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  // After the end, a speed change does not replay.
  fireEvent.click(screen.getByRole('button', { name: '1×' }));
  expect(spoken).toHaveLength(4);
});

// ------------------------------------------------------------ voices
const v = (name: string, lang: string, localService = true) =>
  ({
    name,
    lang,
    localService,
    voiceURI: `uri:${name}`,
  }) as SpeechSynthesisVoice;
const DAVID = v('Microsoft David - English (United States)', 'en-US');
const GOOGLE_US = v('Google US English', 'en-US', false);
const GOOGLE_UK = v('Google UK English Female', 'en-GB', false);
const VN = v('Microsoft An', 'vi-VN');

test('voice order: saved, Google US English, another en-US, then any English', () => {
  const all = [VN, GOOGLE_UK, DAVID, GOOGLE_US];
  expect(pickVoice(all)).toBe(GOOGLE_US);
  expect(pickVoice(all, 'uri:Google UK English Female')).toBe(GOOGLE_UK);
  // A saved voice missing on this device, or a non-English one, falls back.
  expect(pickVoice(all, 'uri:gone')).toBe(GOOGLE_US);
  expect(pickVoice(all, 'uri:Microsoft An')).toBe(GOOGLE_US);
  expect(pickVoice([VN, GOOGLE_UK, DAVID])).toBe(DAVID);
  expect(pickVoice([VN, GOOGLE_UK])).toBe(GOOGLE_UK);
  expect(pickVoice([VN])).toBeNull();
});

function stubVoices(initial: SpeechSynthesisVoice[]) {
  let list = initial;
  let onChange: (() => void) | null = null;
  const spoken: FakeUtterance[] = [];
  const synth = {
    speak: vi.fn((u: FakeUtterance) => spoken.push(u)),
    cancel: vi.fn(),
    getVoices: vi.fn(() => list),
    addEventListener: vi.fn((_: string, f: () => void) => (onChange = f)),
  };
  vi.stubGlobal('speechSynthesis', synth);
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  act(() => resetSpeechForTests());
  return {
    spoken,
    load: (next: SpeechSynthesisVoice[]) => {
      list = next;
      act(() => onChange!());
    },
  };
}
const voiceSelect = () => screen.getByRole('combobox', { name: 'Voice' });

test('voices that load later appear; Google US English is the default', () => {
  const { load } = stubVoices([]);
  renderSummary();
  expect(screen.queryByRole('combobox', { name: 'Voice' })).toBeNull();
  load([VN, DAVID, GOOGLE_US, GOOGLE_UK]);
  // The field shows only the short name.
  expect(voiceSelect().textContent).toBe('Google US English');
  expect(
    screen.getByText(
      'Online voice: your browser may send the text to its speech service to read it aloud.',
    ),
  ).toBeInTheDocument();
  fireEvent.mouseDown(voiceSelect());
  const options = screen.getAllByRole('option').map((o) => o.textContent);
  // English voices only; local voices carry no "online" tag.
  expect(options).toEqual([
    'Microsoft David (US) Local',
    'Google US English Online',
    'Google UK Female Online',
  ]);
});

test('a chosen voice is used, saved across reloads, and falls back when missing', () => {
  const { spoken } = stubVoices([DAVID, GOOGLE_US]);
  const view = renderSummary();
  fireEvent.mouseDown(voiceSelect());
  fireEvent.click(
    screen.getByRole('option', { name: 'Microsoft David (US) Local' }),
  );
  expect(localStorage.getItem('ajh.speechVoice')).toBe(
    'uri:Microsoft David - English (United States)',
  );
  // Local voice: no network note.
  expect(screen.queryByText(/^Online voice/u)).toBeNull();
  fireEvent.click(listenButtons()[0]!);
  expect(spoken[0]!.voice).toBe(DAVID);
  view.unmount();

  // Reload: the saved voice is still chosen.
  stubVoices([GOOGLE_US, DAVID]);
  const again = renderSummary();
  expect(voiceSelect().textContent).toBe('Microsoft David (US)');
  again.unmount();

  // Another device without that voice: fall back, keep the saved choice.
  const other = stubVoices([GOOGLE_UK, GOOGLE_US]);
  renderSummary();
  expect(voiceSelect()).toHaveTextContent('Google US English');
  fireEvent.click(listenButtons()[0]!);
  expect(other.spoken[0]!.voice).toBe(GOOGLE_US);
  expect(localStorage.getItem('ajh.speechVoice')).toBe(
    'uri:Microsoft David - English (United States)',
  );
});

test('changing voice during playback restarts with the new voice', () => {
  const { spoken } = stubVoices([GOOGLE_US, DAVID]);
  renderSummary();
  fireEvent.click(listenButtons()[0]!);
  expect(spoken.at(-1)!.voice).toBe(GOOGLE_US);
  fireEvent.mouseDown(voiceSelect());
  fireEvent.click(
    screen.getByRole('option', { name: 'Microsoft David (US) Local' }),
  );
  expect(spoken.at(-1)!.voice).toBe(DAVID);
  expect(spoken.at(-1)!.text).toBe(spoken[0]!.text);
  expect(screen.getAllByRole('button', { name: 'Stop' })).toHaveLength(1);
});

test('voice labels are short, distinct and display-only', () => {
  const cases: [string, string, string][] = [
    ['Google US English', 'en-US', 'Google US English'],
    ['Google UK English Female', 'en-GB', 'Google UK Female'],
    ['Google UK English Male', 'en-GB', 'Google UK Male'],
    [
      'Microsoft David - English (United States)',
      'en-US',
      'Microsoft David (US)',
    ],
    [
      'Microsoft Zira - English (United States)',
      'en-US',
      'Microsoft Zira (US)',
    ],
    [
      'Microsoft Mark - English (United States)',
      'en-US',
      'Microsoft Mark (US)',
    ],
    [
      'Microsoft Ava Online (Natural) - English (United States)',
      'en-US',
      'Microsoft Ava Online (Natural) (US)',
    ],
    [
      'Microsoft Hazel - English (Great Britain)',
      'en_GB',
      'Microsoft Hazel (GB)',
    ],
    // Unfamiliar names: kept, with the region only when nothing hints at it.
    ['Samantha', 'en-US', 'Samantha (US)'],
    ['Karen', 'en-AU', 'Karen (AU)'],
    ['English (America)+Andy', 'en-US', 'English (America)+Andy'],
    ['eSpeak Voice', 'en', 'eSpeak Voice'],
  ];
  for (const [name, lang, label] of cases)
    expect(voiceLabel(name, lang), name).toBe(label);
});

test('labels never replace identifiers; duplicate labels show full names', () => {
  const twins = [
    v('Microsoft David - English (United States)', 'en-US'),
    { ...v('Microsoft David', 'en-US'), voiceURI: 'uri:other-david' },
  ] as SpeechSynthesisVoice[];
  const { spoken } = stubVoices([...twins, GOOGLE_US]);
  renderSummary();
  fireEvent.mouseDown(voiceSelect());
  expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
    'Microsoft David - English (United States) Local',
    // Both would be "Microsoft David (US)": full names keep them distinct.
    'Microsoft David Local',
    'Google US English Online',
  ]);
  fireEvent.click(
    screen.getByRole('option', { name: 'Microsoft David Local' }),
  );
  // The saved key is the voiceURI, not the label.
  expect(localStorage.getItem('ajh.speechVoice')).toBe('uri:other-david');
  fireEvent.click(listenButtons()[0]!);
  expect(spoken.at(-1)!.voice).toBe(twins[1]);
});
