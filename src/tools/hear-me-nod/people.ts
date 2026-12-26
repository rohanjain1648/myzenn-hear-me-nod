// What a listener knows about each person in the room, and what they should hear
// when it changes. No audio or page code here, so all of it can be tested.
import type { HoldCue, TickCue } from './cues';
import type { Message } from './relay';

export type SoundName = TickCue | 'smileOn' | 'smileOff' | 'browOn' | 'found' | 'lost';
export type Effect = { sound: SoundName; id: string } | { say: string; important?: boolean };

export interface Person {
  id: string; name: string;
  smile: boolean; brow: boolean; seen: boolean; talking: boolean; paused: boolean;
  /** Which cues this person chose to share. */
  sharing: string[];
  breath: number;
  heardAt: number;
  last: { cue: TickCue; at: number } | null;
  pending: { cue: TickCue; count: number; at: number } | null;
}

const DID: Record<TickCue, (n: number) => string> = {
  nod: (n) => (n === 1 ? 'nodded' : n === 2 ? 'nodded twice' : `nodded ${n} times`),
  shake: () => 'shook their head',
  wobble: () => 'wobbled their head',
};
const GONE_MS = 8000;

export class People {
  readonly all = new Map<string, Person>();
  constructor(private effect: (e: Effect) => void) {}

  apply(m: Message, now: number) {
    if (m.role !== 'face') return;
    const { body } = m;
    if (body.k === 'bye') {
      if (this.all.delete(m.from)) this.effect({ say: `${m.name} stopped sharing.`, important: true });
      return;
    }
    let p = this.all.get(m.from);
    if (!p) {
      p = { id: m.from, name: m.name, smile: false, brow: false, seen: true, talking: false, paused: false, sharing: [], breath: 0, heardAt: now, last: null, pending: null };
      this.all.set(m.from, p);
      this.effect({ say: `${m.name} is here.`, important: true });
      this.effect({ sound: 'found', id: p.id });
    }
    p.heardAt = now;
    p.name = m.name;
    if (body.k === 'tick') {
      p.last = { cue: body.cue, at: now };
      this.effect({ sound: body.cue, id: p.id });
      if (p.pending && p.pending.cue !== body.cue) this.speakPending(p);
      p.pending = { cue: body.cue, count: (p.pending?.count ?? 0) + 1, at: now };
    } else if (body.k === 'hold') this.hold(p, body.cue, body.on);
    else if (body.k === 'breath') p.breath = body.v;
    else if (body.k === 'state') {
      p.talking = body.talking;
      p.sharing = body.sharing;
      if (body.paused !== p.paused) {
        p.paused = body.paused;
        this.effect({ say: `${p.name} ${body.paused ? 'paused sharing' : 'is sharing again'}.`, important: true });
      }
      if (body.seen !== p.seen) {
        p.seen = body.seen;
        // Silence should never be mistaken for a blank face.
        if (!p.paused) {
          this.effect({ sound: body.seen ? 'found' : 'lost', id: p.id });
          this.effect({ say: body.seen ? `The camera can see ${p.name} again.` : `The camera can't see ${p.name} right now.`, important: true });
        }
      }
      this.hold(p, 'smile', body.smile);
      this.hold(p, 'brow', body.brow);
    }
  }

  private hold(p: Person, cue: HoldCue, on: boolean) {
    if (p[cue] === on) return;
    p[cue] = on;
    if (cue === 'smile') this.effect({ sound: on ? 'smileOn' : 'smileOff', id: p.id });
    else if (on) this.effect({ sound: 'browOn', id: p.id });
    if (on) this.effect({ say: cue === 'smile' ? `${p.name} is smiling.` : `${p.name} raised their eyebrows.` });
  }

  private speakPending(p: Person) {
    if (p.pending) this.effect({ say: `${p.name} ${DID[p.pending.cue](p.pending.count)}.` });
    p.pending = null;
  }

  /** Call a few times a second. Groups knocks into one sentence and notices dropped connections. */
  tick(now: number) {
    for (const p of [...this.all.values()]) {
      if (p.pending && now - p.pending.at > 900) this.speakPending(p);
      if (now - p.heardAt > GONE_MS) {
        this.all.delete(p.id);
        this.effect({ sound: 'smileOff', id: p.id });
        this.effect({ say: `Lost the connection to ${p.name}.`, important: true });
      }
    }
  }

  /** The answer to "How are they now?" */
  describe(now: number): string {
    if (!this.all.size) return 'Nobody is sharing yet.';
    return [...this.all.values()]
      .map((p) => {
        if (p.paused) return `${p.name} has paused sharing.`;
        if (!p.seen) return `The camera can't see ${p.name} right now.`;
        const parts = p.sharing.includes('smile') ? [p.smile ? 'is smiling' : 'is not smiling'] : [];
        if (p.brow) parts.push('has raised eyebrows');
        if (p.last && now - p.last.at < 60_000) {
          const s = Math.max(1, Math.round((now - p.last.at) / 1000));
          parts.push(`${DID[p.last.cue](1)} ${s} second${s === 1 ? '' : 's'} ago`);
        }
        return `${p.name} ${parts.length ? parts.join(', and ') : 'is here'}.`;
      })
      .join(' ');
  }
}
