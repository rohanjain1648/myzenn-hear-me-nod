// Runs the detector on the live session and shares what it finds.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSettings, updateSettings } from '@/privacy/settings';
import { engine, useSenseState } from '@/sense/session';
import type { Cue, CueEvent } from './cues';
import { CueDetector, restFrom, withSmile, type Calibration } from './detector';
import { extract, type Features } from './features';
import { STILL, type FacePose } from './NodFace';
import type { SoundName } from './people';
import { heardAs, makePlan, median, score, type Ask, type Row, type Trial } from './proof';
import { cleanName, newKey, Room } from './relay';
import { Sounds } from './sounds';

export interface Listener { id: string; name: string; at: number; roundTrip: number | null }
export type Learn = { step: 'idle' } | { step: 'rest' | 'smile' } | { step: 'done' } | { step: 'failed'; why: string };
export type Check =
  | { step: 'idle' }
  | { step: 'ready' | 'act'; index: number; total: number; ask: Ask }
  | { step: 'done'; rows: Row[]; delayMs: number | null };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const soundFor = (e: CueEvent): SoundName | null =>
  e.kind === 'tick' ? e.cue : e.cue === 'smile' ? (e.on ? 'smileOn' : 'smileOff') : e.on ? 'browOn' : null;

export function useNod() {
  const s = useSenseState();
  const { nodCues, nodName } = useSettings();
  const live = s.phase === 'running';
  const [last, setLast] = useState<{ cue: Cue; at: number; count: number } | null>(null);
  const [delay, setDelay] = useState<number | null>(null);
  const [seen, setSeen] = useState(false);
  const [learn, setLearn] = useState<Learn>({ step: 'idle' });
  const [check, setCheck] = useState<Check>({ step: 'idle' });
  const [monitor, setMonitorState] = useState(false);
  const [room, setRoom] = useState<Room | null>(null);
  const [relays, setRelays] = useState(0);
  const [paused, setPaused] = useState(false);
  const [listeners, setListeners] = useState<Listener[]>([]);

  // Values the camera callback needs without being rebuilt.
  const now = useRef({ cues: nodCues, room, paused, sounds: null as Sounds | null, smile: false, brow: false, lastFace: 0, talking: false });
  now.current.cues = nodCues;
  now.current.room = room;
  now.current.paused = paused;
  now.current.talking = s.talking;
  const capture = useRef<{ f: Features; happy: number }[] | null>(null);
  const trial = useRef<{ heard: string[] } | null>(null);
  const testing = useRef(false);
  const delays = useRef<number[]>([]);
  const sentAt = useRef(new Map<number, number>());

  const detector = useMemo(
    () =>
      new CueDetector((e) => {
        const n = now.current;
        if (e.kind === 'hold') n[e.cue] = e.on;
        if (e.kind === 'tick' || e.on) {
          delays.current.push(Date.now() - n.lastFace);
          if (delays.current.length > 40) delays.current.shift();
          setDelay(median(delays.current));
        }
        if (testing.current) {
          const h = heardAs(e);
          if (h) trial.current?.heard.push(h);
          return;
        }
        if (!n.cues.includes(e.cue)) return;
        if (e.kind === 'tick' || e.on) setLast((l) => ({ cue: e.cue, at: Date.now(), count: l?.cue === e.cue && Date.now() - l.at < 1200 ? l.count + 1 : 1 }));
        const sound = soundFor(e);
        if (sound) n.sounds?.play(sound, 'me');
        if (!n.paused) n.room?.send(e.kind === 'tick' ? { k: 'tick', cue: e.cue } : { k: 'hold', cue: e.cue, on: e.on });
      }),
    [],
  );

  useEffect(
    () =>
      engine.onFace((frame) => {
        const f = extract(frame.points, frame.tUs / 1000);
        if (!f) return;
        now.current.lastFace = f.t;
        const st = engine.getState();
        const happy = st.expression?.scores.happy ?? 0;
        capture.current?.push({ f, happy });
        detector.push(f, happy, st.talking);
      }),
    [detector],
  );

  // Is the camera still seeing a face?
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => {
      const ok = Date.now() - now.current.lastFace < 1200;
      if (!ok) detector.lost(Date.now());
      setSeen(ok);
    }, 300);
    return () => clearInterval(timer);
  }, [live, detector]);

  const state = useCallback(() => {
    const n = now.current;
    // Nothing is shared while paused, during the self-check or while learning a smile.
    const share = (c: Cue) => n.cues.includes(c) && !n.paused && !testing.current;
    return {
      k: 'state' as const, paused: n.paused, talking: n.talking, sharing: n.cues,
      seen: Date.now() - n.lastFace < 1200,
      smile: share('smile') && n.smile,
      brow: share('brow') && n.brow,
    };
  }, []);

  // Regular state messages, plus one at once when something changes.
  useEffect(() => {
    if (!room) return;
    const send = () => {
      sentAt.current.set(room.send(state()), performance.now());
      if (sentAt.current.size > 30) sentAt.current.delete(sentAt.current.keys().next().value!);
      setListeners((l) => (l.some((x) => Date.now() - x.at > 10_000) ? l.filter((x) => Date.now() - x.at <= 10_000) : l));
    };
    send();
    const timer = setInterval(send, 2000);
    return () => clearInterval(timer);
  }, [room, state, paused, seen, s.talking, nodCues]);

  // Quiet presence: where the breath is right now, from 0 to 1, five times a second.
  const shareBreath = nodCues.includes('breath');
  useEffect(() => {
    if (!live || !shareBreath) return;
    const timer = setInterval(() => {
      const n = now.current;
      const chest = engine.getChest(8000).map((p) => p.v);
      const quiet = n.talking || n.paused || testing.current || chest.length < 60 || Date.now() - n.lastFace > 1200;
      if (quiet) { n.sounds?.breath('me', null); return; }
      const lo = Math.min(...chest), hi = Math.max(...chest);
      const v = hi > lo ? Math.round(((chest[chest.length - 1] - lo) / (hi - lo)) * 100) / 100 : 0;
      n.sounds?.breath('me', v);
      n.room?.send({ k: 'breath', v });
    }, 200);
    return () => { clearInterval(timer); now.current.sounds?.breath('me', null); };
  }, [live, shareBreath]);

  const setMonitor = (on: boolean) => {
    now.current.sounds?.close();
    now.current.sounds = on ? new Sounds() : null;
    now.current.sounds?.seat(['me']);
    void now.current.sounds?.unlock();
    setMonitorState(on);
  };

  /** Makes a new room, or joins an existing one when given its key. */
  const share = (existing: string | null) => {
    if (now.current.room) return;
    const r: Room = new Room(existing ?? newKey(), cleanName(nodName) || 'Your friend', 'face', {
      relays: setRelays,
      message: (m) => {
        if (m.role !== 'listener') return;
        if (m.body.k === 'bye') { setListeners((l) => l.filter((x) => x.id !== m.from)); return; }
        const sent = m.body.k === 'ack' && m.body.to === r.id ? sentAt.current.get(m.body.n) : undefined;
        const roundTrip = sent === undefined ? null : performance.now() - sent;
        setListeners((l) => {
          const old = l.find((x) => x.id === m.from);
          const next = { id: m.from, name: m.name, at: Date.now(), roundTrip: roundTrip ?? old?.roundTrip ?? null };
          return old ? l.map((x) => (x.id === m.from ? next : x)) : [...l, next];
        });
      },
    });
    setPaused(false);
    setRoom(r);
    void r.connect().catch(() => setRelays(0));
  };

  const stopSharing = useCallback(() => {
    void now.current.room?.close();
    now.current.room = null;
    setRoom(null);
    setListeners([]);
    setRelays(0);
  }, []);

  // Stopping the camera, or leaving this page, always ends sharing too.
  useEffect(() => engine.onSessionEnd(stopSharing), [stopSharing]);
  useEffect(() => () => { stopSharing(); now.current.sounds?.close(); void engine.stop(); }, [stopSharing]);

  const record = async (ms: number) => {
    capture.current = [];
    await wait(ms);
    const got = capture.current ?? [];
    capture.current = null;
    return got;
  };

  const learnSmile = async () => {
    testing.current = true;
    try {
      setLearn({ step: 'rest' });
      await wait(1200);
      const rest = await record(2000);
      setLearn({ step: 'smile' });
      await wait(1000);
      const smile = await record(2000);
      if (rest.length < 20 || smile.length < 20) { setLearn({ step: 'failed', why: "The camera lost your face. Check the light and that you're in the picture, then try again." }); return; }
      const cal: Calibration | null = withSmile(restFrom(rest.map((x) => x.f), rest.map((x) => x.happy)), smile.map((x) => x.f), smile.map((x) => x.happy));
      if (!cal) { setLearn({ step: 'failed', why: 'That smile looked almost the same as your resting face. Try again with a bigger one.' }); return; }
      detector.calibrate(cal);
      setLearn({ step: 'done' });
    } finally {
      testing.current = false;
    }
  };

  const runCheck = async () => {
    const plan = makePlan();
    const trials: Trial[] = [];
    delays.current = [];
    testing.current = true;
    try {
      for (const [index, ask] of plan.entries()) {
        setCheck({ step: 'ready', index, total: plan.length, ask });
        await wait(1500);
        // Let the last smile end first, so it is not counted twice.
        for (let i = 0; i < 20 && now.current.smile; i++) await wait(100);
        trial.current = { heard: [] };
        setCheck({ step: 'act', index, total: plan.length, ask });
        await wait(3000);
        if (engine.getState().phase !== 'running') { setCheck({ step: 'idle' }); return; }
        trials.push({ ask, heard: trial.current.heard });
        trial.current = null;
      }
      setCheck({ step: 'done', rows: score(trials), delayMs: median(delays.current) });
    } finally {
      testing.current = false;
      trial.current = null;
    }
  };

  const pose = useCallback((): FacePose => {
    const f = detector.latest;
    const c = detector.calibration;
    if (!f) return { ...STILL, seen: false };
    // The self-view is mirrored, so mirror the drawing as well.
    return {
      yaw: Math.max(-1, Math.min(1, -f.yaw * 2.6)), pitch: Math.max(-1, Math.min(1, (f.pitch - 0.42) * 3)), roll: -f.roll,
      smile: detector.smileScore, brow: c ? Math.max(0, Math.min(1.4, (f.brow / c.restBrow - 1) * 4)) : 0, seen: true,
    };
  }, [detector]);

  const toggleCue = (cue: Cue) => updateSettings({ nodCues: nodCues.includes(cue) ? nodCues.filter((c) => c !== cue) : [...nodCues, cue] });

  return {
    s, live, cues: nodCues, name: nodName, toggleCue, setName: (v: string) => updateSettings({ nodName: v }),
    last, delay, seen, pose, learn, learnSmile, check, runCheck, closeCheck: () => setCheck({ step: 'idle' }),
    monitor, setMonitor, room, relays, share, stopSharing, paused, setPaused, listeners,
  };
}
