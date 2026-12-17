// Aggregated draft stats, produced by scripts/ingest-grid.ts (public/stats.json).
export type ChampStat = { picks: number; wins: number; bans: number; early: number };
export type TeamStats = {
  games: number;
  champs: Record<string, ChampStat>;
  league?: string;
  roster?: string[]; // current lineup: top, jungle, mid, bot, support
  // Champions this team played in each role (index = ROLES): pools[r][champ] = [games, wins].
  // Paired with roster[r] it gives each player's comfort pool.
  pools?: Record<string, [number, number]>[];
  // Draft habits: phases[pos][phase][champ] = times this team took that action in that phase,
  // pos 0 = drafted first, 1 = second (not map side: red can have first pick). sideGames[pos] = games from that position.
  phases?: Record<string, number>[][];
  sideGames?: [number, number];
};
export type Stats = {
  source: 'grid' | 'sample';
  sources?: string[]; // e.g. GRID, Leaguepedia
  generatedAt: string;
  games: number;
  from?: string; // earliest / latest game start in the data
  to?: string;
  global: TeamStats;
  recent?: TeamStats & { from: string }; // global stats over the last ~60 days of data
  recentByLeague?: Record<string, TeamStats & { from: string }>; // same, per league
  teams: Record<string, TeamStats>;
  // matchups[a][b] = [games where a faced b, wins for a's side]
  matchups: Record<string, Record<string, [number, number]>>;
  roles?: Record<string, number[]>; // games played in each of ROLES
  lanes?: Record<string, Record<string, [number, number]>>; // like matchups, same-lane opponents only
  synergy?: Record<string, Record<string, [number, number]>>; // same-team pairs: [games together, wins]
};

// The meta to judge a draft by: the teams' own league's recent games when both share one and
// that league's data is current (window within 45 days of the newest), else all leagues' recent
// games, else everything.
export function metaFor(st: Stats, a?: string, b?: string): TeamStats & { from?: string } {
  const own = a && a === b ? st.recentByLeague?.[a] : undefined;
  const fresh = own && (!st.recent || Date.parse(own.from) >= Date.parse(st.recent.from) - 45 * 864e5);
  return (fresh && own) || st.recent || st.global;
}

// Meta bans: what is banned most in the meta `g` (see metaFor).
export function metaBans(g: TeamStats, skip: (c: string) => boolean, max = 4) {
  return Object.entries(g.champs).filter(([c, s]) => !skip(c) && s.bans / g.games >= 0.1)
    .sort(([, a], [, b]) => b.bans - a.bans).slice(0, max)
    .map(([champ, s]) => ({ champ, s, rate: s.bans / g.games }));
}

// Sleeper bans: winning a lot right now but rarely banned. Win rate smoothed toward 50% (+5/+5);
// plus how far the enemy's own record on it (2+ games, smoothed +2/+2) sits above 50%.
export function sleeperBans(g: TeamStats, enemy: TeamStats | undefined, skip: (c: string) => boolean, max = 4) {
  return Object.entries(g.champs)
    .filter(([c, s]) => !skip(c) && s.picks >= 15 && s.bans / g.games < 0.2)
    .map(([champ, s]) => {
      const e = enemy?.champs[champ];
      const edge = e && e.picks >= 2 ? (e.wins + 2) / (e.picks + 4) - 0.5 : 0;
      return { champ, s, e: edge > 0 ? e : undefined, wr: (s.wins + 5) / (s.picks + 10) + Math.max(0, edge) };
    })
    .filter(x => x.wr > 0.55).sort((a, b) => b.wr - a.wr).slice(0, max);
}

// Draft phases by sequence number (1-20): first bans, first picks, second bans, second picks.
export const PHASES = ['first bans', 'first picks', 'second bans', 'second picks'];
export const phaseOf = (seq: number) => (seq <= 6 ? 0 : seq <= 12 ? 1 : seq <= 16 ? 2 : 3);

// What a team usually does at this point of the draft: its picks/bans in the same phase on the
// same draft position, among champions still available (and, for picks, roles it hasn't filled).
// share = this champion's part of the remaining candidates; n = times taken there.
export function predictNext(t: TeamStats, side: 0 | 1, seq: number, skip: (c: string) => boolean, max = 4) {
  const counts = t.phases?.[side]?.[phaseOf(seq)] ?? {};
  const cand = Object.entries(counts).filter(([c]) => !skip(c));
  const total = cand.reduce((a, [, n]) => a + n, 0);
  return cand.sort((a, b) => b[1] - a[1]).slice(0, max).map(([champ, n]) => ({ champ, n, share: n / total }));
}

// Picks that have won most alongside a team's current picks: games/wins summed over each
// ally pairing, win rate pulled toward 50% (+2/+2), at least `min` games together.
export function synergyPicks(st: Stats, allies: string[], skip: (c: string) => boolean, min = 3, max = 3) {
  const tot: Record<string, { n: number; w: number }> = {};
  for (const a of allies) for (const [c, [n, w]] of Object.entries(st.synergy?.[a] ?? {})) {
    if (skip(c) || allies.includes(c)) continue;
    const t = (tot[c] ??= { n: 0, w: 0 });
    t.n += n; t.w += w;
  }
  return Object.entries(tot)
    .filter(([, t]) => t.n >= min)
    .map(([champ, t]) => ({ champ, ...t, adj: (t.w + 2) / (t.n + 4) }))
    .filter(r => r.adj > 0.5)
    .sort((a, b) => b.adj - a.adj)
    .slice(0, max);
}

// Best partners for c on the same team, by win rate pulled toward 50% (+2/+2) so 3-0 doesn't
// outrank 15-5; at least `min` games together.
export function bestWith(st: Stats, c: string, min = 3, max = 5) {
  return Object.entries(st.synergy?.[c] ?? {})
    .filter(([, [n]]) => n >= min)
    .map(([champ, [n, w]]) => ({ champ, n, w, adj: (w + 2) / (n + 4) }))
    .filter(r => r.adj > 0.5)
    .sort((a, b) => b.adj - a.adj)
    .slice(0, max);
}

export const ROLES = ['Top', 'Jungle', 'Mid', 'Bot', 'Support'];

export function mainRole(st: Stats, c: string) {
  const r = st.roles?.[c];
  return r ? ROLES[r.indexOf(Math.max(...r))] : '';
}

// Roles for a team's picks so far: the assignment (each role used once) that best fits each
// champion's role history, so flex picks land where the rest of the draft leaves room.
// Returns a role index per champion. 5 picks = at most 120 permutations.
export function assignRoles(st: Stats, champs: string[]): number[] {
  const fit = (c: string, r: number) => {
    const h = st.roles?.[c];
    const total = h ? h.reduce((a, b) => a + b, 0) : 0;
    return Math.log(((h?.[r] ?? 0) + 0.1) / (total + 0.5)); // smoothed share of games in role r
  };
  let best: number[] = [], bestScore = -Infinity;
  const go = (i: number, used: number[], score: number) => {
    if (i === champs.length) { if (score > bestScore) { bestScore = score; best = [...used]; } return; }
    for (let r = 0; r < 5; r++) if (!used.includes(r)) go(i + 1, [...used, r], score + fit(champs[i], r));
  };
  go(0, [], 0);
  return best;
}

// Lane opponents of c with at least `min` games, from c's point of view.
// counteredBy: opponents that beat c most; strongInto: opponents c beats most.
export function laneMatchups(st: Stats, c: string, min = 2) {
  const rows = Object.entries(st.lanes?.[c] ?? {})
    .filter(([, [n]]) => n >= min)
    .map(([champ, [n, w]]) => ({ champ, n, w, wr: w / n }));
  const by = (f: (r: typeof rows[0]) => number) => [...rows].sort((a, b) => f(b) - f(a) || b.n - a.n);
  return {
    counteredBy: by(r => -r.wr).filter(r => r.wr < 0.5).slice(0, 5),
    strongInto: by(r => r.wr).filter(r => r.wr > 0.5).slice(0, 5),
  };
}

// Normalizes "Kai'Sa" / "KaiSa" / "Wukong" so GRID names match Data Dragon names.
export const key = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
export const blank = (): ChampStat => ({ picks: 0, wins: 0, bans: 0, early: 0 });

// Presence (picked or banned) per game, plus a bonus for early-phase use (first bans
// + first picks). Range 0..2: 2 = first-phase pick/ban every single game.
export const score = (s: ChampStat, games: number) => (s.picks + s.bans + s.early) / Math.max(games, 1);

export const priority = (t: TeamStats, exclude: Set<string>, n = 8) =>
  Object.entries(t.champs)
    .filter(([c]) => !exclude.has(c))
    .map(([champ, s]) => ({ champ, s, score: score(s, t.games) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, n);
