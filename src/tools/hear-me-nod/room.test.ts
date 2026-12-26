import { describe, expect, it } from 'vitest';
import { People, type Effect } from './people';
import { makePlan, score, toMarkdown } from './proof';
import { Dedupe, keyFromLink, newKey, openChannel, type Body, type Message } from './relay';

const msg = (body: Body, n = 1, from = 'a'): Message => ({ from, name: from === 'a' ? 'Asha' : 'Ben', role: 'face', n, body });
const state = (o: object = {}): Body => ({ k: 'state', smile: false, brow: false, seen: true, talking: false, paused: false, sharing: ['smile', 'nod', 'shake'], ...o });

describe('encrypted link', () => {
  it('opens with the same key and not with another', async () => {
    const key = newKey();
    const a = await openChannel(key), b = await openChannel(key), other = await openChannel(newKey());
    const sealed = await a.seal(msg({ k: 'tick', cue: 'nod' }));
    expect(await b.open(sealed)).toEqual(msg({ k: 'tick', cue: 'nod' }));
    expect(await other.open(sealed)).toBeNull();
    expect(new TextDecoder().decode(sealed)).not.toContain('Asha');
    expect(a.topic).toBe(b.topic);
    expect(a.topic).not.toContain(key);
  });
  it('rejects damaged data and unknown messages', async () => {
    const c = await openChannel(newKey());
    const sealed = await c.seal(msg({ k: 'hello' }));
    sealed[20] ^= 1;
    expect(await c.open(sealed)).toBeNull();
    expect(await c.open(await c.seal(msg({ k: 'video' } as never)))).toBeNull();
  });
  it('reads the key from a link', () => {
    const key = newKey();
    expect(keyFromLink(`https://example.com/listen.html#k=${key}`)).toBe(key);
    expect(keyFromLink(` ${key} `)).toBe(key);
    expect(keyFromLink('https://example.com/listen.html')).toBeNull();
  });
  it('drops second copies and old replays, keeps late arrivals', () => {
    const d = new Dedupe();
    const seen = [1, 1, 3, 2, 2, 200, 100].map((n) => d.isNew(msg({ k: 'hello' }, n)));
    expect(seen).toEqual([true, false, true, true, false, true, false]);
  });
});

describe('what a listener hears', () => {
  const setup = () => {
    const out: Effect[] = [];
    const p = new People((e) => out.push(e));
    p.apply(msg(state()), 0);
    out.length = 0;
    return { p, out, said: () => out.flatMap((e) => ('say' in e ? [e.say] : [])), sounds: () => out.flatMap((e) => ('sound' in e ? [e.sound] : [])) };
  };
  it('plays every knock but says them as one sentence', () => {
    const { p, said, sounds } = setup();
    for (const t of [100, 500, 900]) p.apply(msg({ k: 'tick', cue: 'nod' }), t);
    p.tick(1000);
    expect(said()).toEqual([]);
    p.tick(1900);
    expect(sounds()).toEqual(['nod', 'nod', 'nod']);
    expect(said()).toEqual(['Asha nodded 3 times.']);
  });
  it('repairs a lost "smile ended" message from the next state', () => {
    const { p, sounds } = setup();
    p.apply(msg({ k: 'hold', cue: 'smile', on: true }), 1);
    p.apply(msg(state({ smile: true })), 2);
    p.apply(msg(state()), 3);
    expect(sounds()).toEqual(['smileOn', 'smileOff']);
  });
  it('says when the camera cannot see the person', () => {
    const { p, said } = setup();
    p.apply(msg(state({ seen: false })), 1);
    expect(said()).toEqual(["The camera can't see Asha right now."]);
    expect(p.describe(2)).toBe("The camera can't see Asha right now.");
  });
  it('answers "how are they now" for the whole room', () => {
    const { p } = setup();
    p.apply(msg({ k: 'hold', cue: 'smile', on: true }), 1000);
    p.apply(msg(state(), 1, 'b'), 1000);
    p.apply(msg({ k: 'tick', cue: 'nod' }, 2, 'b'), 1000);
    expect(p.describe(5000)).toBe('Asha is smiling. Ben is not smiling, and nodded 4 seconds ago.');
  });
  it('notices a dropped connection and a goodbye', () => {
    const { p, said } = setup();
    p.apply(msg(state(), 1, 'b'), 7000);
    p.tick(9000);
    p.apply(msg({ k: 'bye' }, 2, 'b'), 9100);
    expect(said()).toEqual(['Ben is here.', 'Lost the connection to Asha.', 'Ben stopped sharing.']);
  });
});

describe('the self-check', () => {
  it('asks for each gesture three times', () => expect(makePlan().sort()).toEqual([...Array(3).fill('nod'), ...Array(3).fill('shake'), ...Array(3).fill('smile'), ...Array(3).fill('still')]));
  it('counts misses, mistakes and false alarms', () => {
    const rows = score([
      { ask: 'nod', heard: ['nod', 'nod'] }, { ask: 'nod', heard: [] }, { ask: 'nod', heard: ['nod', 'shake'] },
      { ask: 'still', heard: ['smile'] }, { ask: 'still', heard: [] },
    ]);
    expect(rows.find((r) => r.ask === 'nod')).toMatchObject({ right: 1, missed: 1, wrong: 1 });
    expect(rows.find((r) => r.ask === 'still')).toMatchObject({ right: 1, wrong: 1 });
    expect(toMarkdown(rows, 80, true)).toContain('not a camera result');
  });
});
