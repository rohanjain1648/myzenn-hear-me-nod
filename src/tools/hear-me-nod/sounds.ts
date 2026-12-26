// The sounds. All are made on the spot with Web Audio, short and soft, and sit
// below or above the main range of speech so they do not hide what is being said.
import type { SoundName } from './people';

interface Seat { pan: StereoPannerNode; out: GainNode; pitch: number; hum: GainNode; air: GainNode }

/** Places people from left to right, so you can tell who nodded by where it came from. */
export const seatPan = (i: number, n: number) => (n <= 1 ? 0 : -0.8 + (1.6 * i) / (n - 1));

export class Sounds {
  private ctx = new AudioContext();
  private master = this.ctx.createGain();
  private seats = new Map<string, Seat>();
  private noise = this.makeNoise();

  constructor() { this.master.gain.value = 0.8; this.master.connect(this.ctx.destination); }

  /** Browsers only allow sound after a press, so call this from a button. */
  unlock() { return this.ctx.resume(); }
  volume(v: number) { this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); }
  close() { void this.ctx.close(); }

  /** Everyone in the room, in a steady order. Each seat has its own place and pitch. */
  seat(ids: string[]) {
    for (const [id, s] of this.seats) {
      if (ids.includes(id)) continue;
      s.out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
      setTimeout(() => s.pan.disconnect(), 800);
      this.seats.delete(id);
    }
    ids.forEach((id, i) => {
      const s = this.seats.get(id) ?? this.addSeat(id);
      s.pitch = [1, 1.122, 0.891, 1.26, 0.794][i % 5];
      s.pan.pan.setTargetAtTime(seatPan(i, ids.length), this.ctx.currentTime, 0.1);
    });
  }

  private addSeat(id: string): Seat {
    const { ctx } = this;
    const pan = ctx.createStereoPanner(), out = ctx.createGain(), hum = ctx.createGain(), air = ctx.createGain();
    out.connect(pan).connect(this.master);
    hum.gain.value = air.gain.value = 0;
    hum.connect(out);
    air.connect(out);
    for (const [f, g] of [[261.6, 0.5], [329.6, 0.35], [392, 0.25]]) {
      const o = ctx.createOscillator(), og = ctx.createGain();
      o.frequency.value = f;
      og.gain.value = g;
      o.connect(og).connect(hum);
      o.start();
    }
    const src = ctx.createBufferSource(), band = ctx.createBiquadFilter();
    src.buffer = this.noise;
    src.loop = true;
    band.type = 'bandpass';
    band.frequency.value = 420;
    band.Q.value = 0.8;
    src.connect(band).connect(air);
    src.start();
    const seat = { pan, out, pitch: 1, hum, air };
    this.seats.set(id, seat);
    return seat;
  }

  private makeNoise() {
    const b = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  /** Quieter while that person is speaking. */
  talking(id: string, on: boolean) { this.seats.get(id)?.out.gain.setTargetAtTime(on ? 0.45 : 1, this.ctx.currentTime, 0.1); }
  /** 0 to 1, or null to fade out. */
  breath(id: string, v: number | null) { this.seats.get(id)?.air.gain.setTargetAtTime(v === null ? 0 : 0.015 + v * 0.09, this.ctx.currentTime, 0.12); }

  private note(s: Seat, f: number, at: number, len: number, gain: number, o: { type?: OscillatorType; to?: number; side?: number; waver?: boolean } = {}) {
    const { ctx } = this, t = ctx.currentTime + at;
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(f * s.pitch, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to * s.pitch, t + len * 0.8);
    if (o.waver) {
      const lfo = ctx.createOscillator(), depth = ctx.createGain();
      lfo.frequency.value = 6;
      depth.gain.value = f * 0.07;
      lfo.connect(depth).connect(osc.frequency);
      lfo.start(t);
      lfo.stop(t + len);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    osc.connect(g);
    if (o.side) {
      const p = ctx.createStereoPanner();
      p.pan.value = o.side;
      g.connect(p).connect(s.out);
    } else g.connect(s.out);
    osc.start(t);
    osc.stop(t + len + 0.02);
  }

  private flip = 1;
  play(name: SoundName, id: string) {
    const s = this.seats.get(id) ?? this.addSeat(id);
    const now = this.ctx.currentTime;
    if (name === 'nod') { this.note(s, 150, 0, 0.22, 0.6, { to: 95 }); this.note(s, 600, 0, 0.05, 0.12); }
    else if (name === 'shake') {
      this.note(s, 1150, 0, 0.05, 0.22, { type: 'triangle', side: -0.7 * this.flip });
      this.note(s, 1000, 0.13, 0.05, 0.22, { type: 'triangle', side: 0.7 * this.flip });
      this.flip *= -1;
    } else if (name === 'wobble') this.note(s, 350, 0, 0.5, 0.25, { waver: true });
    else if (name === 'browOn') this.note(s, 500, 0, 0.24, 0.16, { to: 1100 });
    else if (name === 'smileOn') { this.note(s, 523.3, 0, 0.35, 0.2); this.note(s, 784, 0.12, 0.6, 0.2); s.hum.gain.setTargetAtTime(0.07, now + 0.2, 0.3); }
    else if (name === 'smileOff') s.hum.gain.setTargetAtTime(0, now, 0.25);
    else if (name === 'lost') { this.note(s, 330, 0, 0.3, 0.16); this.note(s, 220, 0.18, 0.5, 0.16); }
    else { this.note(s, 220, 0, 0.3, 0.13); this.note(s, 330, 0.16, 0.45, 0.13); }
  }
}

/** Phone vibration patterns (Android browsers), distinct enough to tell apart by touch. */
export const BUZZ: Partial<Record<SoundName, number[]>> = {
  nod: [70], shake: [35, 60, 35, 60, 35], wobble: [120, 60, 120], smileOn: [40, 40, 220], browOn: [25, 30, 25], lost: [400],
};
