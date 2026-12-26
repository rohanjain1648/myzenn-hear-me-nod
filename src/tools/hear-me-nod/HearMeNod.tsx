import { useEffect, useState } from 'react';
import { Copy, Ear, Link2, Pause, Play, X } from 'lucide-react';
import { Button } from '@/components/Button';
import { CameraRail } from '@/components/CameraRail';
import { Notice, SessionNotices } from '@/components/Notice';
import { StartGate } from '@/components/StartGate';
import { cn } from '@/lib/cn';
import { simulator, useAppConfig } from '@/sense/session';
import type { Held } from '@/sense/sources/simulated';
import { CUE_INFO, CUES, DEFAULT_CUES } from './cues';
import { NodFace } from './NodFace';
import { ASK_TEXT, toMarkdown } from './proof';
import { keyFromLink } from './relay';
import { useNod } from './useNod';

type Nod = ReturnType<typeof useNod>;
const LOCAL_LISTENER = 'http://localhost:4174/listen.html';

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [result, setResult] = useState<string | null>(null);
  useEffect(() => {
    if (!result) return;
    const t = setTimeout(() => setResult(null), 2500);
    return () => clearTimeout(t);
  }, [result]);
  return (
    <Button size="sm" onClick={() => void copy(text).then((ok) => setResult(ok ? 'Copied' : 'Could not copy'))}>
      <Copy className="h-4 w-4" aria-hidden />
      <span aria-live="polite">{result ?? label}</span>
    </Button>
  );
}

function CuePicker({ nod }: { nod: Nod }) {
  return (
    <fieldset>
      <legend className="font-medium">What your friend will hear</legend>
      <div className="mt-2 divide-y divide-white/5">
        {CUES.map((cue) => (
          <label key={cue} className="flex cursor-pointer items-start gap-3 py-2.5">
            <input type="checkbox" checked={nod.cues.includes(cue)} onChange={() => nod.toggleCue(cue)} className="mt-1 h-4 w-4 shrink-0 accent-[hsl(var(--primary))]" />
            <span className="text-sm leading-relaxed">
              <span className="font-medium">{CUE_INFO[cue].label}</span>
              <span className="block text-muted-foreground">{CUE_INFO[cue].sound}</span>
            </span>
          </label>
        ))}
      </div>
      {nod.cues.length > DEFAULT_CUES.length && (
        <p className="mt-2 text-sm text-muted-foreground">More than three sounds can be a lot to follow. Ask your friend which ones they want.</p>
      )}
    </fieldset>
  );
}

function Sharing({ nod }: { nod: Nod }) {
  const config = useAppConfig();
  const [invite, setInvite] = useState('');
  const page = config?.listenUrl ?? LOCAL_LISTENER;
  const joinKey = keyFromLink(invite);
  const badInvite = invite.trim() !== '' && !joinKey;
  if (!nod.room) {
    return (
      <section className="rounded-2xl border border-white/10 p-5">
        <h2 className="text-lg font-medium">Nobody can hear you yet</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          Sharing makes a private link. Your friend opens it on a phone or computer and hears your cues live. Only the cues you
          ticked are sent, never video.
        </p>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="text-sm">
            <span className="mb-1.5 block text-muted-foreground">Your name, as your friend will hear it</span>
            <input value={nod.name} maxLength={30} onChange={(e) => nod.setName(e.target.value)} className="h-11 w-56 rounded-xl border border-white/15 bg-transparent px-3" />
          </label>
          <Button onClick={() => nod.share(joinKey)} disabled={!nod.name.trim() || !nod.cues.length || badInvite}>
            <Link2 className="h-4 w-4" aria-hidden />
            {joinKey ? 'Join and share' : 'Start sharing'}
          </Button>
        </div>
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer text-muted-foreground">Joining a room someone else started?</summary>
          <label className="mt-3 block">
            <span className="mb-1.5 block text-muted-foreground">Paste their link. Listeners hear each person from a different side.</span>
            <input value={invite} onChange={(e) => setInvite(e.target.value)} aria-invalid={badInvite} className="h-11 w-full rounded-xl border border-white/15 bg-transparent px-3" />
          </label>
          {badInvite && <p role="alert" className="mt-2 text-amber-200">That link is not complete. Copy it again.</p>}
        </details>
      </section>
    );
  }
  const link = `${page}#k=${nod.room.key}`;
  const status = nod.paused
    ? 'Sharing is paused'
    : !nod.relays
      ? 'Connecting...'
      : nod.listeners.length
        ? `${nod.listeners.map((l) => l.name).join(', ')} can hear you`
        : 'Ready. Send the link to your friend';
  return (
    <section className="rounded-2xl border border-white/10 p-5">
      <h2 className="text-lg font-medium">{status}</h2>
      <p className="sr-only" role="status">{status}</p>
      <p className="mt-2 break-all rounded-lg bg-black/30 px-3 py-2 font-mono text-xs text-muted-foreground">{link}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <CopyButton text={link} label="Copy link" />
        <Button size="sm" variant="quiet" onClick={() => nod.setPaused(!nod.paused)}>
          {nod.paused ? <Play className="h-4 w-4" aria-hidden /> : <Pause className="h-4 w-4" aria-hidden />}
          {nod.paused ? 'Resume' : 'Pause'}
        </Button>
        <Button size="sm" variant="outline" onClick={nod.stopSharing}>
          <X className="h-4 w-4" aria-hidden />
          Stop sharing
        </Button>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        Anyone with this link can listen. When you stop sharing, nothing more is sent, and your next link is new.
        {nod.listeners.some((l) => l.roundTrip !== null) &&
          ` Round trip: ${nod.listeners.filter((l) => l.roundTrip !== null).map((l) => `${l.name} ${Math.round(l.roundTrip!)} ms`).join(', ')}.`}
      </p>
      {page === LOCAL_LISTENER && <Notice className="mt-3">This link opens on this computer only, while “npm run listen” is running. Set LISTEN_URL in .env to reach a friend elsewhere.</Notice>}
    </section>
  );
}

function Learn({ nod }: { nod: Nod }) {
  const { learn } = nod;
  const busy = learn.step === 'rest' || learn.step === 'smile';
  return (
    <section className="rounded-2xl border border-white/10 p-5">
      <h2 className="text-lg font-medium">Teach it your smile</h2>
      <p className="mt-1 text-sm leading-relaxed text-muted-foreground" role="status">
        {learn.step === 'idle' && 'Everyone smiles differently. This takes six seconds and is forgotten when you leave this page.'}
        {learn.step === 'rest' && 'Relax your face and look at the screen.'}
        {learn.step === 'smile' && 'Now smile, the way you would at a friend. Hold it.'}
        {learn.step === 'done' && 'Learned. Try a smile and watch the face.'}
        {learn.step === 'failed' && learn.why}
      </p>
      <Button size="sm" variant="quiet" className="mt-4" disabled={busy || !nod.live || nod.check.step === 'act' || nod.check.step === 'ready'} onClick={() => void nod.learnSmile()}>
        {busy ? 'Watching...' : learn.step === 'idle' ? 'Start' : 'Do it again'}
      </Button>
    </section>
  );
}

function SelfCheck({ nod }: { nod: Nod }) {
  const { check } = nod;
  const practice = nod.s.source === 'simulated';
  const running = check.step === 'ready' || check.step === 'act';
  return (
    <section className="rounded-2xl border border-white/10 p-5">
      <h2 className="text-lg font-medium">Check it works on you</h2>
      {check.step === 'idle' && (
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          Twelve quick prompts, under a minute. You see what it got right, what it missed and when it heard something you didn't do.
          Your friend hears nothing during the check.
        </p>
      )}
      {running && (
        <p className="mt-2" role="status">
          <span className="block text-sm text-muted-foreground">{check.index + 1} of {check.total}</span>
          <span className={cn('text-2xl font-medium', check.step === 'act' ? 'text-smile' : 'text-muted-foreground')}>
            {check.step === 'act' ? ASK_TEXT[check.ask] : 'Rest...'}
          </span>
        </p>
      )}
      {check.step === 'done' && (
        <>
          {practice && <p className="mt-2 text-sm text-amber-200">Practice mode: this is a simulated face, not a camera result.</p>}
          <table className="mt-3 w-full text-left text-sm">
            <thead className="text-muted-foreground">
              <tr><th className="py-1 font-normal">Asked for</th><th className="font-normal">Right</th><th className="font-normal">Missed</th><th className="font-normal">Wrong</th></tr>
            </thead>
            <tbody className="tabular">
              {check.rows.map((r) => (
                <tr key={r.ask} className="border-t border-white/5"><td className="py-1.5">{ASK_TEXT[r.ask]}</td><td>{r.right} of {r.asked}</td><td>{r.missed}</td><td>{r.wrong}</td></tr>
              ))}
            </tbody>
          </table>
          {check.delayMs !== null && <p className="mt-2 text-sm text-muted-foreground">Camera frame to cue: {Math.round(check.delayMs)} ms (median).</p>}
        </>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {check.step === 'done' && <CopyButton text={toMarkdown(check.rows, check.delayMs, practice)} label="Copy results" />}
        <Button size="sm" variant="quiet" disabled={running || !nod.live || nod.learn.step === 'rest' || nod.learn.step === 'smile'} onClick={() => void nod.runCheck()}>
          {running ? 'Checking...' : check.step === 'done' ? 'Run again' : 'Start check'}
        </Button>
      </div>
    </section>
  );
}

function PracticeControls() {
  const [held, setHeld] = useState<Record<Held, boolean>>({ smile: false, brow: false, talking: false, away: false });
  const flip = (what: Held) => {
    const on = !held[what];
    simulator()?.hold(what, on);
    setHeld({ ...held, [what]: on });
  };
  const HOLD: [Held, string][] = [['smile', 'Smile'], ['brow', 'Raise eyebrows'], ['talking', 'Talk'], ['away', 'Leave the picture']];
  return (
    <section className="rounded-2xl border border-amber-300/30 p-4" aria-label="Practice controls">
      <p className="text-sm text-amber-200">Practice mode: a simulated face. Press a movement.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {(['nod', 'shake', 'wobble'] as const).map((g) => (
          <Button key={g} size="sm" variant="quiet" onClick={() => simulator()?.gesture(g)}>{CUE_INFO[g].label}</Button>
        ))}
        {HOLD.map(([what, label]) => (
          <Button key={what} size="sm" variant="outline" aria-pressed={held[what]} className={cn(held[what] && 'border-amber-300 text-amber-200')} onClick={() => flip(what)}>{label}</Button>
        ))}
      </div>
    </section>
  );
}

function LastCue({ nod }: { nod: Nod }) {
  const [, redraw] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => redraw((x) => x + 1), 2600);
    return () => clearTimeout(t);
  }, [nod.last]);
  const fresh = nod.last && Date.now() - nod.last.at < 2500;
  return (
    <p className="h-9 text-center text-2xl font-medium text-smile" aria-live="off">
      {!nod.seen ? <span className="text-muted-foreground">Looking for your face</span> : fresh ? `${CUE_INFO[nod.last!.cue].label}${nod.last!.count > 1 ? ` × ${nod.last!.count}` : ''}` : ''}
    </p>
  );
}

export function HearMeNod() {
  const nod = useNod();
  const { s } = nod;

  if (s.phase !== 'running' && s.phase !== 'starting') {
    return (
      <div className="space-y-6">
        <SessionNotices error={s.error} stopReason={s.stopReason} />
        <StartGate
          title="Hear Me Nod"
          cardio={false}
          face
          landmarks
          capMin={45}
          intro={
            <p>
              Your smile, your nod and your head-shake, played as sound for a friend who can't see your face. Use it beside a phone
              call, a video call or across a table.
            </p>
          }
        >
          <div className="mt-8"><CuePicker nod={nod} /></div>
        </StartGate>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8 lg:flex-row">
      <div className="min-w-0 flex-1 space-y-5">
        <h1 className="sr-only">Hear Me Nod</h1>
        <SessionNotices error={s.error} stopReason={null} />
        <div>
          <NodFace pose={nod.pose} label="A drawn face that copies your movements" className="mx-auto h-64 w-64" />
          <LastCue nod={nod} />
          <div className="mt-1 flex justify-center">
            <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
              <input type="checkbox" checked={nod.monitor} onChange={(e) => nod.setMonitor(e.target.checked)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
              <Ear className="h-4 w-4" aria-hidden />
              Let me hear what they hear
            </label>
          </div>
        </div>
        {s.source === 'simulated' && <PracticeControls />}
        <Sharing nod={nod} />
        <div className="grid gap-5 xl:grid-cols-2">
          <Learn nod={nod} />
          <SelfCheck nod={nod} />
        </div>
      </div>
      <CameraRail>
        <div className="rounded-2xl border border-white/10 px-4 py-3"><CuePicker nod={nod} /></div>
      </CameraRail>
    </div>
  );
}
