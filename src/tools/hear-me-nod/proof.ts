// "Check it works on me": a short test that asks for a gesture and records what
// the app actually heard, including false alarms.
import type { CueEvent } from './cues';

export type Ask = 'smile' | 'nod' | 'shake' | 'still';
export const ASK_TEXT: Record<Ask, string> = { smile: 'Smile', nod: 'Nod', shake: 'Shake your head', still: 'Do nothing' };
export interface Trial { ask: Ask; heard: string[] }
export interface Row { ask: Ask; asked: number; right: number; missed: number; wrong: number }

/** Three of each, in random order. */
export function makePlan(rand = Math.random): Ask[] {
  const plan: Ask[] = (['smile', 'nod', 'shake', 'still'] as const).flatMap((a) => [a, a, a]);
  for (let i = plan.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [plan[i], plan[j]] = [plan[j], plan[i]];
  }
  return plan;
}

/** What counts as "heard" during a trial. The end of a smile does not. */
export const heardAs = (e: CueEvent) => (e.kind === 'tick' ? e.cue : e.on ? e.cue : null);

/** Right means the asked cue and nothing else. An extra cue makes the trial wrong. */
export function score(trials: Trial[]): Row[] {
  return (['smile', 'nod', 'shake', 'still'] as const).map((ask) => {
    const row: Row = { ask, asked: 0, right: 0, missed: 0, wrong: 0 };
    for (const t of trials) {
      if (t.ask !== ask) continue;
      row.asked++;
      const kinds = new Set(t.heard);
      if (ask === 'still') kinds.size ? row.wrong++ : row.right++;
      else if (!kinds.size) row.missed++;
      else kinds.size === 1 && kinds.has(ask) ? row.right++ : row.wrong++;
    }
    return row;
  });
}

export const median = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : null);

export function toMarkdown(rows: Row[], delayMs: number | null, practice: boolean): string {
  return [
    practice ? '**Practice mode: simulated face, not a camera result.**\n' : '',
    '| Asked for | Times | Heard correctly | Missed | Wrong or extra cue |',
    '| --- | --- | --- | --- | --- |',
    ...rows.map((r) => `| ${ASK_TEXT[r.ask]} | ${r.asked} | ${r.right} | ${r.missed} | ${r.wrong} |`),
    delayMs === null ? '' : `\nMedian time from camera frame to cue: ${Math.round(delayMs)} ms.`,
  ].filter(Boolean).join('\n');
}
