// Pro draft order (20 steps) + Fearless rules: any champion picked in an
// earlier game of the series is locked for both teams. Bans don't lock.
export type Side = 'blue' | 'red';
export type Kind = 'ban' | 'pick';
export type Step = { side: Side; kind: Kind; n: number };

const seq = (s: string, kind: Kind) => [...s].map(c => ({ side: (c === 'B' ? 'blue' : 'red') as Side, kind }));
const raw = [...seq('BRBRBR', 'ban'), ...seq('BRRBBR', 'pick'), ...seq('RBRB', 'ban'), ...seq('RBBR', 'pick')];
export const ORDER: Step[] = raw.map((s, i) => ({
  ...s,
  n: raw.slice(0, i + 1).filter(x => x.side === s.side && x.kind === s.kind).length,
}));
// Side and first pick are separate choices: when red drafts first, red takes the 'B' slots.
const FLIPPED: Step[] = ORDER.map(s => ({ ...s, side: s.side === 'blue' ? 'red' : 'blue' }));

// actions[i] is the champion key for order(g)[i]; null = skipped ban.
// blue = team index on blue side; first = team index that drafts first (missing in old saves = blue).
export type Game = { blue: 0 | 1; first?: 0 | 1; actions: (string | null)[] };
export type Series = { bestOf: number; teams: [string, string]; games: Game[]; current: number };

export const newGame = (i: number): Game => ({ blue: (i % 2) as 0 | 1, first: (i % 2) as 0 | 1, actions: [] });
export const firstSide = (g: Game): Side => ((g.first ?? g.blue) === g.blue ? 'blue' : 'red');
export const order = (g: Game) => (firstSide(g) === 'blue' ? ORDER : FLIPPED);
export const newSeries = (bestOf: number, teams: [string, string]): Series =>
  ({ bestOf, teams, current: 0, games: Array.from({ length: bestOf }, (_, i) => newGame(i)) });

export const teamOn = (s: Series, g: Game, side: Side) => s.teams[side === 'blue' ? g.blue : 1 - g.blue];

export const picks = (g: Game, side?: Side) =>
  g.actions.filter((c, i): c is string => !!c && order(g)[i].kind === 'pick' && (!side || order(g)[i].side === side));

export const fearlessLocked = (s: Series, idx = s.current) =>
  new Set(s.games.slice(0, idx).flatMap(g => picks(g)));

export function unavailable(s: Series, idx = s.current) {
  const out = fearlessLocked(s, idx);
  for (const c of s.games[idx].actions) if (c) out.add(c);
  return out;
}

export function act(s: Series, champ: string | null): boolean {
  const g = s.games[s.current];
  const step = order(g)[g.actions.length];
  if (!step || (champ === null ? step.kind !== 'ban' : unavailable(s).has(champ))) return false;
  g.actions.push(champ);
  return true;
}
