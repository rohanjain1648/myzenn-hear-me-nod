// A cue is something the head or face DID. The app never says what it meant.
export const CUES = ['smile', 'nod', 'shake', 'wobble', 'brow', 'breath'] as const;
export type Cue = (typeof CUES)[number];
export type TickCue = 'nod' | 'shake' | 'wobble';
export type HoldCue = 'smile' | 'brow';

/** Three to start with. A 2024 study with blind and low-vision people found five at once too many. */
export const DEFAULT_CUES: Cue[] = ['smile', 'nod', 'shake'];

export const CUE_INFO: Record<Cue, { label: string; sound: string }> = {
  smile: { label: 'Smile', sound: 'Two rising notes, then a warm hum for as long as you smile' },
  nod: { label: 'Nod', sound: 'One soft, low knock for each dip of your head' },
  shake: { label: 'Head shake', sound: 'Dry taps that jump from side to side' },
  wobble: { label: 'Head wobble', sound: 'A wavering note, for the side-to-side tilt common in India' },
  brow: { label: 'Raised eyebrows', sound: 'A quick upward slide' },
  breath: { label: 'Quiet presence', sound: 'In silences, a faint sound that follows your breathing' },
};

export type CueEvent =
  | { kind: 'tick'; cue: TickCue; t: number }
  | { kind: 'hold'; cue: HoldCue; on: boolean; t: number };

export const isCue = (x: unknown): x is Cue => CUES.includes(x as Cue);
