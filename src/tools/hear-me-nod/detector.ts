// Face movement -> cues.
//
// Nods, shakes and wobbles are found the same way: split the movement into
// swings between turning points and look for quick back-and-forth swings. A slow
// look down at the keyboard is not a nod (the swing takes too long), and moving
// your whole body is not a nod (the nose does not move relative to the eyes).
import type { CueEvent, TickCue } from './cues';
import type { Features } from './features';

export const TUNING = {
  nod: 0.055, nodTurn: 0.02, shake: 0.075, wobble: 0.075,
  maxSwingMs: 600, chainGapMs: 700, talkingFactor: 1.7,
  smileOn: 0.55, smileOff: 0.3, smileOnMs: 200, smileOffMs: 350,
  browOn: 1.17, browOff: 1.08, browMs: 180,
};

interface Swing { start: number; end: number }

/** Splits a signal into swings. A swing counts once the signal has turned back by `threshold`. */
class SwingTracker {
  private lo = { t: 0, v: Infinity };
  private hi = { t: 0, v: -Infinity };
  private dir: 0 | 1 | -1 = 0;

  push(t: number, v: number, threshold: number): Swing | null {
    // Forget old turning points, so slow drift never adds up to a swing.
    if (this.dir !== 1 && t - this.lo.t > 900) { this.lo = { t, v }; if (this.dir) this.settle(t, v); }
    if (this.dir !== -1 && t - this.hi.t > 900) { this.hi = { t, v }; if (this.dir) this.settle(t, v); }
    if (this.dir !== -1) {
      if (v > this.hi.v) this.hi = { t, v };
      if (this.hi.v - v >= threshold) { const s = { start: this.hi.t, end: t }; this.dir = -1; this.lo = { t, v }; return s; }
    }
    if (this.dir !== 1) {
      if (v < this.lo.v) this.lo = { t, v };
      if (v - this.lo.v >= threshold) { const s = { start: this.lo.t, end: t }; this.dir = 1; this.hi = { t, v }; return s; }
    }
    return null;
  }
  private settle(t: number, v: number) { this.dir = 0; this.lo = { t, v }; this.hi = { t, v }; }
  reset() { this.dir = 0; this.lo = { t: 0, v: Infinity }; this.hi = { t: 0, v: -Infinity }; }
}

export interface Calibration {
  restWidth: number; restLift: number; restBrow: number; restHappy: number;
  /** How much the mouth changes between this person's resting face and their smile. */
  smileDelta: number;
  /** How much the SDK's "happy" score changes between the two. */
  happyDelta: number;
}

const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0;
const range = (a: number[]) => Math.max(...a) - Math.min(...a);
const clamp = (x: number) => Math.max(0, Math.min(1.2, x));

export function restFrom(frames: Features[], happy: number[]): Calibration {
  return {
    restWidth: median(frames.map((f) => f.mouthWidth)),
    restLift: median(frames.map((f) => f.cornerLift)),
    restBrow: median(frames.map((f) => f.brow)),
    restHappy: median(happy),
    smileDelta: 0.13,
    happyDelta: 0,
  };
}

/** Learns one person's smile. Null when it is too close to their resting face to tell apart. */
export function withSmile(rest: Calibration, frames: Features[], happy: number[]): Calibration | null {
  const delta = median(frames.map((f) => f.mouthWidth - rest.restWidth + f.cornerLift - rest.restLift));
  if (delta < 0.035) return null;
  return { ...rest, smileDelta: delta, happyDelta: median(happy) - rest.restHappy };
}

interface Chain { count: number; last: number }

export class CueDetector {
  private cal: Calibration | null = null;
  private warm: { f: Features; happy: number }[] = [];
  private smooth: Features | null = null;
  private recent: Features[] = [];
  private tracker = { nod: new SwingTracker(), shake: new SwingTracker(), wobble: new SwingTracker() };
  private chains: Record<TickCue, Chain> = { nod: { count: 0, last: 0 }, shake: { count: 0, last: 0 }, wobble: { count: 0, last: 0 } };
  private held = { smile: false, brow: false };
  private since: { smile: number | null; brow: number | null } = { smile: null, brow: null };
  private lastMove = -Infinity;
  smileScore = 0;

  constructor(private emit: (e: CueEvent) => void) {}

  calibrate(c: Calibration) { this.cal = c; }
  get calibration() { return this.cal; }
  get latest() { return this.smooth; }

  /** The face went out of view: end held cues, so nobody hears a smile the camera cannot see. */
  lost(t: number) {
    for (const cue of ['smile', 'brow'] as const) {
      if (this.held[cue]) { this.held[cue] = false; this.emit({ kind: 'hold', cue, on: false, t }); }
      this.since[cue] = null;
      if (cue === 'smile') this.smileScore = 0;
    }
    for (const cue of ['nod', 'shake', 'wobble'] as const) { this.tracker[cue].reset(); this.chains[cue].count = 0; }
    this.smooth = null;
    this.recent = [];
  }

  /** `happy` is the SDK's happiness score (0-100) and `talking` its talking flag. */
  push(raw: Features, happy = 0, talking = false) {
    if (this.smooth && raw.t - this.smooth.t > 400) this.lost(raw.t);
    const f = this.filter(raw);
    this.recent.push(f);
    while (f.t - this.recent[0].t > 700) this.recent.shift();
    if (!this.cal) {
      this.warm.push({ f, happy });
      if (f.t - this.warm[0].f.t > 1500) this.cal = restFrom(this.warm.map((w) => w.f), this.warm.map((w) => w.happy));
    }
    this.moves(f, talking);
    if (this.cal) this.holds(f, this.cal, happy, talking);
  }

  private filter(x: Features): Features {
    const p = this.smooth;
    if (!p) return (this.smooth = x);
    const k = 1 - Math.exp(-(x.t - p.t) / 45);
    const out = { ...x };
    for (const key of ['yaw', 'pitch', 'bob', 'roll', 'mouthWidth', 'cornerLift', 'brow'] as const) out[key] = p[key] + (x[key] - p[key]) * k;
    return (this.smooth = out);
  }

  private moves(f: Features, talking: boolean) {
    // People move their heads while they speak, so ask for a bigger movement then.
    const k = talking ? TUNING.talkingFactor : 1;
    const height = (q: Features) => q.pitch + 0.5 * q.bob;
    const up = range(this.recent.map(height));
    const side = range(this.recent.map((q) => q.yaw));
    const tilt = range(this.recent.map((q) => q.roll));
    const turned = range(this.recent.map((q) => q.pitch)) >= TUNING.nodTurn;

    const nod = this.tracker.nod.push(f.t, height(f), TUNING.nod * k);
    if (nod) this.chain('nod', nod, 2, turned && up > side && up > tilt * 0.8);
    const shake = this.tracker.shake.push(f.t, f.yaw, TUNING.shake * k);
    if (shake) this.chain('shake', shake, 3, side > up * 0.8 && side > tilt * 0.8);
    const wobble = this.tracker.wobble.push(f.t, f.roll, TUNING.wobble * k);
    if (wobble) this.chain('wobble', wobble, 3, tilt > side && tilt > up * 0.8);
  }

  /**
   * Counts quick swings in a row. A nod needs two (down and up), so each dip
   * gives one knock. Shakes and wobbles need three, so one glance to the side
   * and back never counts.
   */
  private chain(cue: TickCue, s: Swing, need: number, dominant: boolean) {
    const c = this.chains[cue];
    const linked = s.end - s.start <= TUNING.maxSwingMs && s.end - c.last <= TUNING.chainGapMs;
    c.count = !dominant ? 0 : linked ? c.count + 1 : 1;
    c.last = s.end;
    if (c.count >= need && (c.count - need) % 2 === 0) {
      this.lastMove = s.end;
      this.emit({ kind: 'tick', cue, t: s.end });
    }
  }

  private holds(f: Features, c: Calibration, happy: number, talking: boolean) {
    const shape = (f.mouthWidth - c.restWidth + f.cornerLift - c.restLift) / c.smileDelta;
    // Use the SDK's happiness score only if calibration showed it reacts to this person's smile.
    const trust = c.happyDelta >= 25 ? 0.4 : 0;
    this.smileScore = clamp(shape) * (1 - trust) + (trust ? clamp((happy - c.restHappy) / c.happyDelta) * trust : 0);
    const wantSmile = this.held.smile ? this.smileScore > TUNING.smileOff : this.smileScore >= (talking ? 0.8 : TUNING.smileOn);
    this.hold('smile', wantSmile, f.t, wantSmile ? TUNING.smileOnMs : TUNING.smileOffMs);

    const ratio = f.brow / c.restBrow;
    // A nod also changes the eyebrow gap, so ignore it just after one.
    this.hold('brow', this.held.brow ? ratio > TUNING.browOff : ratio >= TUNING.browOn && f.t - this.lastMove > 500, f.t, TUNING.browMs);
  }

  private hold(cue: 'smile' | 'brow', want: boolean, t: number, ms: number) {
    if (want === this.held[cue]) { this.since[cue] = null; return; }
    this.since[cue] ??= t;
    if (t - this.since[cue]! < ms) return;
    this.held[cue] = want;
    this.since[cue] = null;
    this.emit({ kind: 'hold', cue, on: want, t });
  }
}
