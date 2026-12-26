import { describe, expect, it } from 'vitest';
import { facePoints, GESTURES, REST, type Pose } from '@/sense/sources/faceModel';
import type { CueEvent } from './cues';
import { CueDetector, restFrom, withSmile } from './detector';
import { extract } from './features';

/** Repeatable random numbers, so a failure fails every time. */
const seeded = (n: number) => () => (n = (n * 48271) % 2147483647) / 2147483647;
const FPS = 30;

/** 2.5 s of rest, then `move`, then 1.2 s of rest. */
function play(move: (s: number) => Partial<Pose>, secs: number, o: { talking?: boolean; noise?: number; base?: Partial<Pose>; seed?: number } = {}) {
  const events: CueEvent[] = [];
  const d = new CueDetector((e) => events.push(e));
  const rand = seeded(o.seed ?? 7);
  for (let i = 0; i < (3.7 + secs) * FPS; i++) {
    const s = i / FPS - 2.5;
    const pose = { ...REST, ...o.base, ...(s >= 0 && s <= secs ? move(s) : {}) };
    d.push(extract(facePoints(pose, o.noise ?? 0.8, rand), 1000 + (i * 1000) / FPS)!, 0, o.talking);
  }
  return events.map((x) => (x.kind === 'hold' ? `${x.cue}:${x.on}` : x.cue));
}

describe('gestures', () => {
  it('gives one knock for each dip of a nod', () => expect(play(GESTURES.nod.at, 1)).toEqual(['nod', 'nod']));
  it('hears a shake only as a shake', () => expect(new Set(play(GESTURES.shake.at, 1.05))).toEqual(new Set(['shake'])));
  it('hears a wobble only as a wobble', () => expect(new Set(play(GESTURES.wobble.at, 1.2))).toEqual(new Set(['wobble'])));
  it.each([{ scale: 0.6 }, { scale: 1.6 }, { dx: 1, dy: 0.4 }, { roll: 0.15 }])('works from another position: %o', (base) => {
    expect(play(GESTURES.nod.at, 1, { base })).toEqual(['nod', 'nod']);
    const tilted = (s: number) => GESTURES.shake.at(s);
    expect(new Set(play(tilted, 1.05, { base }))).toEqual(new Set(['shake']));
  });
});

describe('things that are not cues', () => {
  const hold = (s: number, move: number, stay: number, amount: number) =>
    amount * Math.max(0, Math.min(1, s / move, 1 - (s - move - stay) / move));
  it('stays quiet on 40 noisy resting faces', () => {
    for (let seed = 1; seed <= 40; seed++) expect(play(() => ({}), 4, { seed, noise: 1.2 })).toEqual([]);
  });
  it('ignores a look down at the keyboard', () => expect(play((s) => ({ pitch: hold(s, 0.3, 1.2, 0.3) }), 1.8)).toEqual([]));
  it('ignores one glance to the side', () => expect(play((s) => ({ yaw: hold(s, 0.25, 0.3, 0.4) }), 0.8)).toEqual([]));
  it('ignores the whole body bobbing', () => expect(play((s) => ({ dy: 0.12 * Math.sin(Math.PI * 4 * s) }), 1.5)).toEqual([]));
  it('ignores leaning in', () => expect(play((s) => ({ scale: 1 + 0.4 * Math.min(1, s) }), 1.5)).toEqual([]));
  it('asks for a bigger movement while talking', () => {
    const small = (s: number) => ({ pitch: 0.085 * Math.sin(Math.PI * 2 * s) ** 2 });
    expect(play(small, 1)).toContain('nod');
    expect(play(small, 1, { talking: true })).toEqual([]);
  });
});

describe('held cues', () => {
  it('starts and ends a smile once', () => expect(play(() => ({ smile: 1 }), 2)).toEqual(['smile:true', 'smile:false']));
  it('starts and ends raised eyebrows once', () => expect(play(() => ({ brow: 1 }), 1.2)).toEqual(['brow:true', 'brow:false']));
  it('ends the smile when the face is lost', () => {
    const events: CueEvent[] = [];
    const d = new CueDetector((e) => events.push(e));
    for (let i = 0; i < 150; i++) d.push(extract(facePoints({ ...REST, smile: i > 75 ? 1 : 0 }), i * 33)!);
    d.lost(5000);
    expect(events.map((e) => e.kind === 'hold' && e.on)).toEqual([true, false]);
  });
});

describe('learning a smile', () => {
  const frames = (smile: number) => Array.from({ length: 30 }, (_, i) => extract(facePoints({ ...REST, smile }), i * 33)!);
  const rest = restFrom(frames(0), [5]);
  it('refuses a "smile" that matches the resting face', () => expect(withSmile(rest, frames(0), [5])).toBeNull());
  it('detects a small smile even when the SDK score did not react to it', () => {
    const events: CueEvent[] = [];
    const d = new CueDetector((e) => events.push(e));
    d.calibrate(withSmile(rest, frames(0.5), [5])!);
    for (let i = 0; i < 60; i++) d.push(extract(facePoints({ ...REST, smile: 0.5 }), i * 33)!, 5);
    expect(events).toMatchObject([{ cue: 'smile', on: true }]);
  });
});
