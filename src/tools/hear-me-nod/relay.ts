// The live link between the person on camera and their listeners.
//
// Cues are tiny (a few bytes), so they travel over public MQTT relays instead of
// a server of our own. Every message is encrypted with AES-GCM before it leaves
// this computer. The key is only in the link, after the "#", which browsers never
// send to a web server. The relay sees a random-looking topic and unreadable bytes.
// Messages are not retained: a relay passes them on and forgets them.
import { isCue, type Cue, type HoldCue, type TickCue } from './cues';

export const RELAYS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];

export type Body =
  | { k: 'tick'; cue: TickCue }
  | { k: 'hold'; cue: HoldCue; on: boolean }
  /** Sent every 2 s. Also repairs anything a lost message left wrong. */
  | { k: 'state'; smile: boolean; brow: boolean; seen: boolean; talking: boolean; paused: boolean; sharing: Cue[] }
  | { k: 'breath'; v: number }
  | { k: 'hello' }
  /** A listener answering a state message, so the sender can time the round trip. */
  | { k: 'ack'; to: string; n: number }
  | { k: 'bye' };

export interface Message { from: string; name: string; role: 'face' | 'listener'; n: number; body: Body }

const enc = new TextEncoder();
const dec = new TextDecoder();

export const newKey = () => toB64(crypto.getRandomValues(new Uint8Array(16)));
export const newId = () => toB64(crypto.getRandomValues(new Uint8Array(9)));
function toB64(b: Uint8Array) { return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function fromB64(s: string) { return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)); }

/** Accepts a whole link or just its key. */
export function keyFromLink(text: string): string | null {
  const key = text.trim().match(/(?:#k=|^)([A-Za-z0-9_-]{22})$/)?.[1];
  return key ?? null;
}

export const cleanName = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 30);

export interface Channel { topic: string; seal(m: Message): Promise<Uint8Array>; open(data: Uint8Array): Promise<Message | null> }

export async function openChannel(key: string): Promise<Channel> {
  const raw = fromB64(key);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`hear-me-nod topic ${key}`)));
  const aes = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    topic: `hear-me-nod/1/${toB64(hash.slice(0, 16))}`,
    async seal(m) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, enc.encode(JSON.stringify(m))));
      const out = new Uint8Array(12 + body.length);
      out.set(iv);
      out.set(body, 12);
      return out;
    },
    async open(data) {
      if (data.length < 29 || data.length > 2000) return null;
      try {
        const copy = new Uint8Array(data);
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: copy.slice(0, 12) }, aes, copy.slice(12));
        return check(JSON.parse(dec.decode(plain)));
      } catch {
        return null; // wrong key or damaged
      }
    },
  };
}

/** Rebuilds a message from only the fields we know, so nothing unexpected reaches the page. */
function check(m: any): Message | null {
  if (typeof m?.from !== 'string' || m.from.length > 24 || !Number.isSafeInteger(m.n) || (m.role !== 'face' && m.role !== 'listener')) return null;
  const b = m.body;
  let body: Body | null = null;
  if (b?.k === 'tick' && ['nod', 'shake', 'wobble'].includes(b.cue)) body = { k: 'tick', cue: b.cue };
  else if (b?.k === 'hold' && ['smile', 'brow'].includes(b.cue)) body = { k: 'hold', cue: b.cue, on: !!b.on };
  else if (b?.k === 'state') body = { k: 'state', smile: !!b.smile, brow: !!b.brow, seen: !!b.seen, talking: !!b.talking, paused: !!b.paused, sharing: Array.isArray(b.sharing) ? b.sharing.filter(isCue) : [] };
  else if (b?.k === 'breath' && Number.isFinite(b.v)) body = { k: 'breath', v: Math.max(0, Math.min(1, b.v)) };
  else if (b?.k === 'ack' && typeof b.to === 'string' && Number.isSafeInteger(b.n)) body = { k: 'ack', to: b.to, n: b.n };
  else if (b?.k === 'hello' || b?.k === 'bye') body = { k: b.k };
  return body && { from: m.from, name: cleanName(String(m.name ?? '')) || 'Someone', role: m.role, n: m.n, body };
}

/** Both relays deliver every message, so drop the second copy, and anything replayed from long ago. */
export class Dedupe {
  private seen = new Map<string, { max: number; recent: Set<number> }>();
  isNew(m: Message): boolean {
    const s = this.seen.get(m.from) ?? { max: 0, recent: new Set<number>() };
    this.seen.set(m.from, s);
    if (s.recent.has(m.n) || m.n < s.max - 64) return false;
    s.recent.add(m.n);
    s.max = Math.max(s.max, m.n);
    for (const n of s.recent) if (n < s.max - 64) s.recent.delete(n);
    return true;
  }
}

export class Room {
  readonly id = newId();
  private n = 0;
  private clients: { publish(t: string, p: Uint8Array): void; end(): void; up(): boolean }[] = [];
  private channel: Channel | null = null;
  private dedupe = new Dedupe();
  private closed = false;

  constructor(
    readonly key: string,
    public name: string,
    private role: Message['role'],
    private on: { message(m: Message): void; relays(up: number): void },
  ) {}

  async connect(relays = RELAYS) {
    this.channel = await openChannel(this.key);
    const { default: mqtt } = await import('mqtt');
    if (this.closed) return;
    const { topic } = this.channel;
    for (const url of relays) {
      const c = mqtt.connect(url, { clean: true, reconnectPeriod: 3000, connectTimeout: 10_000, clientId: `hmn-${newId()}` });
      const report = () => !this.closed && this.on.relays(this.clients.filter((x) => x.up()).length);
      c.on('connect', () => c.subscribe(topic, { qos: 0 }, () => { report(); this.send({ k: 'hello' }); }));
      c.on('close', report);
      c.on('error', () => report());
      c.on('message', (_t, data) => void this.receive(new Uint8Array(data)));
      this.clients.push({ publish: (t, p) => c.connected && c.publish(t, p as never, { qos: 0, retain: false }), end: () => c.end(), up: () => c.connected });
    }
  }

  private async receive(data: Uint8Array) {
    const m = await this.channel?.open(data);
    if (!m || this.closed || m.from === this.id || !this.dedupe.isNew(m)) return;
    this.on.message(m);
  }

  /** Returns this message's number, so an answer can be matched to it. */
  send(body: Body): number {
    const n = ++this.n;
    const channel = this.channel;
    if (channel && !this.closed) {
      void channel.seal({ from: this.id, name: this.name, role: this.role, n, body }).then((data) => {
        for (const c of this.clients) c.publish(channel.topic, data);
      });
    }
    return n;
  }

  async close() {
    if (this.closed) return;
    this.send({ k: 'bye' });
    await new Promise((r) => setTimeout(r, 150));
    this.closed = true;
    for (const c of this.clients) c.end();
  }
}
