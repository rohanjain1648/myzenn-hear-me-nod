import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/Button';
import { cn } from '@/lib/cn';
import { CUE_INFO } from '@/tools/hear-me-nod/cues';
import { NodFace, STILL, type FacePose } from '@/tools/hear-me-nod/NodFace';
import { People, type Effect, type Person, type SoundName } from '@/tools/hear-me-nod/people';
import { cleanName, keyFromLink, Room } from '@/tools/hear-me-nod/relay';
import { BUZZ, Sounds } from '@/tools/hear-me-nod/sounds';

type Mode = 'sounds' | 'both' | 'words';
const MODES: [Mode, string][] = [['sounds', 'Sounds only'], ['both', 'Sounds and words'], ['words', 'Words only (for braille displays)']];
const SAMPLES: [SoundName, string][] = [['nod', CUE_INFO.nod.label], ['shake', CUE_INFO.shake.label], ['smileOn', CUE_INFO.smile.label], ['wobble', CUE_INFO.wobble.label], ['browOn', CUE_INFO.brow.label], ['lost', "Camera can't see them"]];
const canBuzz = typeof navigator !== 'undefined' && 'vibrate' in navigator && /Android/i.test(navigator.userAgent);

/** Plays back a cue as movement of the drawn face, for listeners with some sight. */
function poseOf(p: Person): FacePose {
  const pose = { ...STILL, seen: p.seen && !p.paused, smile: p.smile ? 1 : 0, brow: p.brow ? 1 : 0 };
  const s = p.last ? (Date.now() - p.last.at) / 1000 : 9;
  if (s < 0.6) {
    const wave = Math.sin((s / 0.6) * Math.PI * 2) * (1 - s / 0.6);
    if (p.last!.cue === 'nod') pose.pitch = Math.abs(wave);
    if (p.last!.cue === 'shake') pose.yaw = wave;
    if (p.last!.cue === 'wobble') pose.roll = wave * 0.25;
  }
  return pose;
}

export function Listener() {
  const [link, setLink] = useState(() => (keyFromLink(location.href) ? location.href : ''));
  const [name, setName] = useState('');
  const [joined, setJoined] = useState(false);
  const [relays, setRelays] = useState(0);
  const [people, setPeople] = useState<Person[]>([]);
  const [words, setWords] = useState('');
  const [mode, setMode] = useState<Mode>('both');
  const [aloud, setAloud] = useState(false);
  const [buzz, setBuzz] = useState(canBuzz);
  const [volume, setVolume] = useState(0.8);
  const [problem, setProblem] = useState<string | null>(null);

  const sounds = useRef<Sounds | null>(null);
  const room = useRef<Room | null>(null);
  const set = useRef({ mode, aloud, buzz });
  set.current = { mode, aloud, buzz };

  const say = useCallback((text: string) => {
    // A screen reader stays silent when the same text is set twice, so make a repeat look new.
    setWords((w) => (w === text ? `${text}\u00a0` : text));
    if (set.current.aloud && 'speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.15;
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    }
  }, []);

  const known = useRef<People>();
  if (!known.current) {
    known.current = new People((e: Effect) => {
      const o = set.current;
      if ('say' in e) { if (e.important || o.mode !== 'sounds') say(e.say); return; }
      if (o.mode !== 'words') sounds.current?.play(e.sound, e.id);
      const pattern = BUZZ[e.sound];
      if (o.buzz && pattern) navigator.vibrate?.(pattern);
    });
  }

  const key = keyFromLink(link);
  const ask = useCallback(() => say(known.current!.describe(Date.now())), [say]);

  const join = () => {
    if (!key) { setProblem('That link is not complete. Ask your friend to copy it again.'); return; }
    if (!crypto.subtle) { setProblem('This page needs a secure (https) address to read the encrypted cues.'); return; }
    setProblem(null);
    sounds.current ??= new Sounds();
    void sounds.current.unlock();
    const r: Room = new Room(key, cleanName(name) || 'A listener', 'listener', {
      relays: setRelays,
      message: (m) => {
        const all = known.current!;
        const before = all.all.size;
        if (m.role === 'face' && m.body.k !== 'bye' && !all.all.has(m.from)) sounds.current?.seat([...all.all.keys(), m.from]);
        all.apply(m, Date.now());
        if (m.body.k === 'state') { r.send({ k: 'ack', to: m.from, n: m.n }); sounds.current?.talking(m.from, m.body.talking); }
        if (all.all.size !== before) sounds.current?.seat([...all.all.keys()]);
        // Breathing plays only when nobody at all is talking.
        const quiet = ![...all.all.values()].some((p) => p.talking);
        const p = all.all.get(m.from);
        if (p && (m.body.k === 'breath' || m.body.k === 'state')) {
          const on = quiet && p.seen && !p.paused && p.sharing.includes('breath') && set.current.mode !== 'words';
          if (m.body.k === 'breath' || !on) sounds.current?.breath(p.id, on ? p.breath : null);
        }
        if (m.body.k !== 'breath') setPeople([...all.all.values()].map((x) => ({ ...x })));
      },
    });
    room.current = r;
    setJoined(true);
    say('Listening. Waiting for your friend.');
    void r.connect().catch(() => setProblem('Could not connect. Check your internet and reload the page.'));
  };

  useEffect(() => {
    if (!joined) return;
    const beat = setInterval(() => {
      const all = known.current!;
      const before = all.all.size;
      all.tick(Date.now());
      if (all.all.size !== before) { sounds.current?.seat([...all.all.keys()]); setPeople([...all.all.values()].map((x) => ({ ...x }))); }
    }, 250);
    const hello = setInterval(() => room.current?.send({ k: 'hello' }), 4000);
    // Keep a phone from locking and cutting the sound.
    let lock: { release(): Promise<void> } | undefined;
    void (navigator as any).wakeLock?.request('screen').then((l: typeof lock) => (lock = l)).catch(() => {});
    const bye = () => void room.current?.close();
    window.addEventListener('pagehide', bye);
    return () => { clearInterval(beat); clearInterval(hello); void lock?.release(); window.removeEventListener('pagehide', bye); };
  }, [joined]);

  useEffect(() => {
    if (!joined) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target instanceof HTMLInputElement && e.target.type === 'text')) return;
      if (e.key.toLowerCase() === 'h') ask();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [joined, ask]);

  const sample = (s: SoundName) => {
    sounds.current ??= new Sounds();
    void sounds.current.unlock();
    sounds.current.play(s, 'sample');
    if (s === 'smileOn') setTimeout(() => sounds.current?.play('smileOff', 'sample'), 1800);
    if (buzz) navigator.vibrate?.(BUZZ[s] ?? 0);
  };

  const leave = () => {
    void room.current?.close();
    room.current = null;
    known.current!.all.clear();
    sounds.current?.seat([]);
    setPeople([]);
    setJoined(false);
  };

  return (
    <main className="mx-auto max-w-2xl px-5 py-10 text-lg leading-relaxed">
      <h1 className="text-4xl font-semibold tracking-tight">Hear Me Nod</h1>
      {!joined ? (
        <>
          <p className="mt-3 text-muted-foreground">Hear your friend smile, nod and shake their head while you talk. They share only these movements, never video.</p>
          <form className="mt-8 space-y-5" onSubmit={(e) => { e.preventDefault(); join(); }}>
            {!keyFromLink(location.href) && (
              <label className="block">
                Link from your friend
                <input type="text" value={link} onChange={(e) => setLink(e.target.value)} className="mt-2 h-14 w-full rounded-xl border border-white/30 bg-transparent px-4" />
              </label>
            )}
            <label className="block">
              Your name, so your friend knows who is listening
              <input type="text" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} className="mt-2 h-14 w-full rounded-xl border border-white/30 bg-transparent px-4" />
            </label>
            <Button type="submit" size="lg" className="w-full text-lg">Start listening</Button>
          </form>
        </>
      ) : (
        <>
          <p className="mt-3 text-muted-foreground">{relays ? 'Connected.' : 'Connecting...'} {people.length ? '' : 'Waiting for your friend to share.'}</p>
          {people.length > 0 && (
            <ul className={cn('mt-6 grid gap-4', people.length > 1 && 'grid-cols-2')}>
              {people.map((p) => (
                <li key={p.id} className="text-center">
                  <span aria-hidden><NodFace pose={() => poseOf(known.current!.all.get(p.id) ?? p)} label="" className="mx-auto w-full max-w-[220px]" /></span>
                  <span className="text-2xl font-medium">{p.name}</span>
                </li>
              ))}
            </ul>
          )}
          <Button size="lg" className="mt-6 h-20 w-full text-xl" onClick={ask}>How are they now? (H)</Button>
          <Button variant="outline" className="mt-3 w-full text-base" onClick={leave}>Stop listening</Button>
        </>
      )}
      {problem && <p role="alert" className="mt-4 text-amber-200">{problem}</p>}
      <p aria-live="polite" aria-atomic="true" className="mt-6 min-h-[2.5em] text-2xl font-medium text-smile">{words}</p>

      <h2 className="mt-8 text-2xl font-medium">How you hear it</h2>
      <fieldset className="mt-3">
        <legend className="sr-only">Sounds or words</legend>
        {MODES.map(([m, label]) => (
          <label key={m} className="flex min-h-12 cursor-pointer items-center gap-3">
            <input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m)} className="h-6 w-6 accent-[hsl(var(--primary))]" />
            {label}
          </label>
        ))}
      </fieldset>
      <label className="flex min-h-12 cursor-pointer items-center gap-3">
        <input type="checkbox" checked={aloud} onChange={(e) => setAloud(e.target.checked)} className="h-6 w-6 accent-[hsl(var(--primary))]" />
        Speak the words aloud (leave off if you use a screen reader)
      </label>
      {canBuzz && (
        <label className="flex min-h-12 cursor-pointer items-center gap-3">
          <input type="checkbox" checked={buzz} onChange={(e) => setBuzz(e.target.checked)} className="h-6 w-6 accent-[hsl(var(--primary))]" />
          Vibrate
        </label>
      )}
      <label className="mt-2 block">
        Volume
        <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => { setVolume(+e.target.value); sounds.current?.volume(+e.target.value); }} className="mt-2 block h-8 w-full accent-[hsl(var(--primary))]" />
      </label>

      <h2 className="mt-8 text-2xl font-medium">Learn the sounds</h2>
      <div className="mt-3 grid grid-cols-2 gap-3">
        {SAMPLES.map(([s, label]) => <Button key={s} variant="quiet" className="h-14 text-base" onClick={() => sample(s)}>{label}</Button>)}
      </div>
      <p className="mt-8 text-base text-muted-foreground">
        The sounds tell you what your friend's head and face did, not what they meant by it. If you're unsure, ask them. Cues are
        encrypted on the way to you and nothing is recorded.
      </p>
    </main>
  );
}
