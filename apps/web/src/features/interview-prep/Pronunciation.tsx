import {
  Alert,
  Box,
  Button,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  type TypographyProps,
} from '@mui/material';
import { Fragment, useEffect, useId, type ReactNode } from 'react';
import { tr } from '../../app/i18n';
import { PlayIcon, StopIcon } from '../../components/icons';
import {
  retryPronunciation,
  setPronunciationEnabled,
  transcribe,
  usePronunciation,
  type Dictionary,
} from './pronunciation';
import {
  RATES,
  setSpeechRate,
  setSpeechVoice,
  speak,
  speakingIdNow,
  splitSentences,
  stopSpeech,
  useSpeech,
  type Rate,
} from './speech';

/** The one pronunciation control for a screen: IPA switch, listening speed and voice. */
export function PronunciationToggle() {
  const { enabled, status } = usePronunciation();
  const { supported, rate, voices, voiceId } = useSpeech();
  const voice = voices.find((v) => v.id === voiceId);
  return (
    <Stack spacing={0.5} sx={{ alignItems: 'flex-start' }}>
      <Stack
        direction="row"
        sx={{
          flexWrap: 'wrap',
          alignItems: 'center',
          columnGap: 2,
          rowGap: 1,
          // Long voice names must ellipsize, not widen the page.
          maxWidth: '100%',
        }}
      >
        <FormControlLabel
          control={
            <Switch
              checked={enabled}
              onChange={(_e, on) => setPronunciationEnabled(on)}
            />
          }
          label={tr('Show pronunciation (IPA)')}
        />
        {supported && (
          <ToggleButtonGroup
            size="small"
            exclusive
            value={rate}
            onChange={(_e, v: Rate | null) => v && setSpeechRate(v)}
            aria-label={tr('Listening speed')}
          >
            {RATES.map((r) => (
              <ToggleButton
                key={r}
                value={r}
                sx={{ textTransform: 'none', minWidth: 44, minHeight: 36 }}
              >
                {r}×
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
        )}
        {supported && voice && (
          <TextField
            select
            size="small"
            label={tr('Voice')}
            value={voice.id}
            onChange={(e) => setSpeechVoice(e.target.value)}
            slotProps={{
              select: {
                renderValue: (id) =>
                  voices.find((v) => v.id === id)?.label ?? '',
              },
            }}
            sx={{ minWidth: 0, width: { xs: '100%', sm: 260 } }}
          >
            {voices.map((v) => (
              <MenuItem
                key={v.id}
                value={v.id}
                // Long labels wrap on narrow screens; the tag never shrinks.
                sx={{
                  justifyContent: 'space-between',
                  gap: 2,
                  whiteSpace: 'normal',
                }}
              >
                <Box component="span" sx={{ minWidth: 0 }}>
                  {v.label}
                </Box>{' '}
                <Typography
                  component="span"
                  variant="caption"
                  sx={{ color: 'text.secondary', flexShrink: 0 }}
                >
                  {v.local ? tr('Local') : tr('Online')}
                </Typography>
              </MenuItem>
            ))}
          </TextField>
        )}
      </Stack>
      {supported && voice && !voice.local && (
        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
          {tr(
            'Online voice: your browser may send the text to its speech service to read it aloud.',
          )}
        </Typography>
      )}
      {!supported && (
        <Typography variant="caption" color="text.secondary">
          {tr('Listening is not available in this browser.')}
        </Typography>
      )}
      {enabled && status === 'loading' && (
        <Typography variant="body2" color="text.secondary" role="status">
          {tr('Loading pronunciation dictionary…')}
        </Typography>
      )}
      {enabled && status === 'error' && (
        <Alert
          severity="warning"
          action={
            <Button color="inherit" size="small" onClick={retryPronunciation}>
              {tr('Retry')}
            </Button>
          }
        >
          {tr(
            'Pronunciation could not be loaded. You can keep practising without it.',
          )}
        </Alert>
      )}
      {enabled && status === 'ready' && (
        <Typography variant="caption" color="text.secondary">
          {tr(
            'American English pronunciation from a dictionary, word by word, for reference. Words in italics have no entry.',
          )}
        </Typography>
      )}
    </Stack>
  );
}

/** Play/Stop for one English text. Playback stops if the text changes or leaves the screen. */
export function Listen({ text }: { text: string }) {
  const id = useId();
  const { supported, speakingId, error } = useSpeech();
  const playing = speakingId === id;
  useEffect(
    () => () => {
      if (speakingIdNow() === id) stopSpeech();
    },
    [id, text],
  );
  if (!supported || !text.trim()) return null;
  return (
    <Stack
      direction="row"
      sx={{ alignItems: 'center', flexWrap: 'wrap', columnGap: 1 }}
    >
      <Button
        size="small"
        variant="text"
        startIcon={playing ? <StopIcon /> : <PlayIcon />}
        onClick={() => (playing ? stopSpeech() : speak(id, text))}
        aria-pressed={playing}
        sx={{ minHeight: 36 }}
      >
        {playing ? tr('Stop') : tr('Listen')}
      </Button>
      {error?.id === id && (
        <Typography variant="caption" color="error" role="alert">
          {error.code === 'NO_VOICE'
            ? tr('No English voice is available on this device.')
            : tr('Audio could not be played. Try again.')}
        </Typography>
      )}
    </Stack>
  );
}

function IpaLine({
  text,
  dictionary,
}: {
  text: string;
  dictionary: Dictionary;
}) {
  return (
    <Typography
      variant="body2"
      lang="en-US-fonipa"
      aria-label={tr('Pronunciation (IPA)')}
      data-testid="ipa"
      // sx, not the color prop: the prop does not apply in this MUI version.
      sx={{ color: 'text.secondary', overflowWrap: 'anywhere', mt: 0.25 }}
    >
      {transcribe(text.trim(), dictionary).map((s, i, all) => {
        const node =
          s.kind === 'unknown' ? (
            <Box component="i" lang="en" data-unknown="">
              {s.text}
            </Box>
          ) : (
            s.text
          );
        const open = i === 0 ? '/' : '';
        const close = i === all.length - 1 ? '/' : '';
        // IPA words never break inside (browsers may break before ˈ/ˌ), and
        // each / stays on the line of its neighbouring word.
        return s.kind === 'ipa' || open || close ? (
          <Box component="span" key={i} sx={{ whiteSpace: 'nowrap' }}>
            {open}
            {node}
            {close}
          </Box>
        ) : (
          <Fragment key={i}>{node}</Fragment>
        );
      })}
    </Typography>
  );
}

/** IPA lines, one per sentence, for English shown just above (a heading). */
export function Ipa({ text }: { text: string }) {
  const { enabled, status, dictionary } = usePronunciation();
  if (!enabled || status !== 'ready' || !dictionary || !text.trim())
    return null;
  return (
    <Box sx={{ mt: 0.5 }}>
      {splitSentences(text).map((s, i) => (
        <IpaLine key={i} text={s} dictionary={dictionary} />
      ))}
    </Box>
  );
}

/**
 * English body text. With pronunciation on, each sentence is followed by its
 * IPA line; the sentences are slices of the original text, never rewritten.
 */
export function EnglishText({
  text,
  lead,
  ...props
}: { text: string; lead?: ReactNode } & TypographyProps) {
  const { enabled, status, dictionary } = usePronunciation();
  if (!enabled || status !== 'ready' || !dictionary)
    return (
      <Typography lang="en" {...props}>
        {lead}
        {text}
      </Typography>
    );
  return (
    <Stack spacing={1} lang="en">
      {splitSentences(text).map((s, i) => (
        <Box key={i}>
          <Typography {...props}>
            {i === 0 && lead}
            {s.trim()}
          </Typography>
          <IpaLine text={s} dictionary={dictionary} />
        </Box>
      ))}
    </Stack>
  );
}
