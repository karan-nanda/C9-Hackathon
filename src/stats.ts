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
  source: 'grid' | 'leaguepedia' | 'sample';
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
  duos?: Record<string, Record<string, [number, number]>>; // like synergy, lane partners only (see LINKS)
  drafts?: Draft[]; // every game's draft, oldest first (the draft tracker page)
};
// One game. Index 0 = blue side, 1 = red. Champion keys (see key()). picks are in role order
// (top..support) when roles are known, else in pick order; slot[s][i] = when picks[s][i] was picked,
// 1-10 across both teams (0 = unknown). week = calendar week of the split (1 = its first).
export type Draft = { at: string; league: string; split: string; patch: string; week: number;
  teams: [string, string]; win: 0 | 1; first: 0 | 1; bans: [string[], string[]]; picks: [string[], string[]]; slot: [number[], number[]] };
// Drafts (oldest first) numbered into series: the same two teams again within 8h is the next game
// (the data is per game; games of a Bo3/Bo5 are hours apart). sid = index of the series' game 1.
export type SeriesGame = Draft & { sid: number; game: number };
export function withSeries(ds: Draft[]): SeriesGame[] {
  const last: Record<string, SeriesGame> = {};
  return ds.map((d, i) => {
    const pair = [...d.teams].sort().join('|');
    const prev = last[pair];
    const same = prev && Date.parse(d.at) - Date.parse(prev.at) < 8 * 36e5;
    return (last[pair] = { ...d, sid: same ? prev.sid : i, game: same ? prev.game + 1 : 1 });
  });
}

// The meta to judge a draft by: the teams' own league's recent games when both share one, that
// league's data is current (window within 45 days of the newest) and big enough (100+ games),
// else all leagues' recent games, else everything.
export function metaFor(st: Stats, a?: string, b?: string): TeamStats & { from?: string } {
  const own = a && a === b ? st.recentByLeague?.[a] : undefined;
  const fresh = own && own.games >= 100 && (!st.recent || Date.parse(own.from) >= Date.parse(st.recent.from) - 45 * 864e5);
  return (fresh && own) || st.recent || st.global;
}

// Meta bans: what is banned most in the meta `g` (see metaFor).
export function metaBans(g: TeamStats, skip: (c: string) => boolean, max = 4) {
  return Object.entries(g.champs).filter(([c, s]) => !skip(c) && s.bans / g.games >= 0.1)
    .sort(([, a], [, b]) => b.bans - a.bans).slice(0, max)
    .map(([champ, s]) => ({ champ, s, rate: s.bans / g.games }));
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

// Next-action model: every available champion gets a feature vector, the ranking is the
// weighted sum (weights fitted by scripts/backtest.ts on past drafts, 80/20 split by date).
//   habit:   the team's share of this champ in this phase from this draft position
//   team:    how often the team bans (ban) / picks (pick) it, per game
//   meta:    how often everyone bans / picks it lately, per game
//   hot:     its total recent presence (picks + bans): a high-ban champ left open gets picked
//   enemy:   ban only: how often the enemy picks it (ban what they play)
//   pair:    usual lane partner of a champion already locked (own for picks, enemy's for bans)
//   open:    its role is still open (own team for picks, enemy for bans after their picks start)
//   phase:   everyone's recent share of it in this phase from this draft position (blind vs counter picks)
//   again:   ban only: this team banned it in an earlier game of the series
//   answer:  how often it's played in lane into an enemy pick already locked (picks: counter-pick),
//            or into one of our own picks (bans: take away their answer)
export const FEATURES = ['habit', 'team', 'meta', 'hot', 'enemy', 'pair', 'open', 'phase', 'again', 'answer'] as const;
export type NextCtx = { team?: TeamStats; enemy?: TeamStats; pos: 0 | 1; seq: number; kind: 'ban' | 'pick'; allies: string[]; enemies: string[]; again?: string[] };
export function nextFeatures(st: Stats, meta: TeamStats, x: NextCtx, skip: (c: string) => boolean) {
  const per = (t: TeamStats | undefined, c: string, f: (s: ChampStat) => number) => t && t.champs[c] ? f(t.champs[c]) / Math.max(t.games, 1) : 0;
  const hab = x.team?.phases?.[x.pos]?.[phaseOf(x.seq)] ?? {};
  const habTotal = Object.entries(hab).reduce((a, [c, n]) => a + (skip(c) ? 0 : n), 0) || 1;
  const ph = meta.phases?.[x.pos]?.[phaseOf(x.seq)] ?? {};
  const phTotal = Object.entries(ph).reduce((a, [c, n]) => a + (skip(c) ? 0 : n), 0) || 1;
  const roleOf = (t: TeamStats | undefined, c: string) => {
    let best = -1, most = 0;
    t?.pools?.forEach((p, r) => { if ((p[c]?.[0] ?? 0) > most) { most = p[c][0]; best = r; } });
    return best >= 0 ? best : ROLES.indexOf(mainRole(st, c));
  };
  const side = x.kind === 'pick' ? x.allies : x.enemies, sideTeam = x.kind === 'pick' ? x.team : x.enemy;
  const filled = new Set(assignRoles(st, side, sideTeam));
  const share = (c: string) => Math.max(0, ...side.map(a => {
    const tot = Object.values(st.roles?.[a] ?? [0]).reduce((s, n) => s + n, 0);
    return tot ? (st.duos?.[a]?.[c]?.[0] ?? 0) / tot : 0;
  }));
  const ban = x.kind === 'ban';
  const vs = ban ? x.allies : x.enemies;
  const answer = (c: string) => Math.max(0, ...vs.map(a => {
    const tot = Object.values(st.roles?.[a] ?? [0]).reduce((s, n) => s + n, 0);
    return tot ? (st.lanes?.[a]?.[c]?.[0] ?? 0) / tot : 0;
  }));
  return Object.keys(meta.champs).filter(c => !skip(c)).map(champ => ({ champ, f: [
    (hab[champ] ?? 0) / habTotal,
    per(x.team, champ, s => ban ? s.bans : s.picks),
    per(meta, champ, s => ban ? s.bans : s.picks),
    per(meta, champ, s => s.picks + s.bans),
    ban ? per(x.enemy, champ, s => s.picks) : 0,
    share(champ),
    filled.has(roleOf(sideTeam, champ)) ? 0 : 1,
    (ph[champ] ?? 0) / phTotal,
    ban && x.again?.includes(champ) ? 1 : 0,
    answer(champ),
  ] }));
}
// Fitted by `npm run backtest` with rolling stats (the 2 months before each game, as the app computes
// them): bans on Worlds 2025, picks on the league games of the 2 months before Worlds 2026 (each the
// better of the two fits); tested on Worlds 2026: see the README's backtest table.
export const NEXT_WEIGHTS: Record<'ban' | 'pick', number[]> = { ban: [2, 0.5, 0.5, 0.5, 1, 4, 4, 2, 1, 1], pick: [0, 0.5, 0.5, 0.5, 0, 2, 2, 1, 0, 1] };
export function rankNext(st: Stats, meta: TeamStats, x: NextCtx, skip: (c: string) => boolean, w = NEXT_WEIGHTS[x.kind], max = 5) {
  return nextFeatures(st, meta, x, skip).map(({ champ, f }) => ({ champ, f: f.map((v, i) => v * w[i]), score: f.reduce((s, v, i) => s + v * w[i], 0) }))
    .sort((a, b) => b.score - a.score).slice(0, max);
}

// Roles that play off each other, by ROLES index: top-jungle, top-mid, jungle-mid, bot-support.
export const LINKS = [[1, 2], [0, 2], [1, 0], [4], [3]]; // + top-mid: Camille + Galio, side-lane dive with a roaming mid

type Rec2 = { champ: string; n: number; w: number; e: number }; // e = this record's share of the score
// Pick suggestions for the open roles: a candidate scores on its duo record with the allies
// already in its linked roles (st.duos, +3/+3 smoothing) plus its lane record against the enemy
// already in that role (st.lanes, +2/+2), each from 5+ games. Each is an edge over 50% weighted
// by sqrt(games), so 62-45 outranks 4-1, a great duo that gets countered sinks, and a clean
// counter with no duo data can still rank. An established duo (edge >= 0.5) is kept even when
// its counter drags it below zero, flagged `countered`, so the trade-off is visible.
// A candidate counts for role r if 20%+ of its games are there.
export function duoPicks(st: Stats, allies: string[], enemies: string[], skip: (c: string) => boolean, max = 4) {
  const ar = assignRoles(st, allies), er = assignRoles(st, enemies);
  const edge = ([n, w]: [number, number], k: number) => ((w + k) / (n + 2 * k) - 0.5) * Math.sqrt(n);
  const best: Record<string, { champ: string; role: number; duos: Rec2[]; vs?: Rec2; score: number; countered: boolean }> = {};
  for (const [c, h] of Object.entries(st.roles ?? {})) {
    if (skip(c) || allies.includes(c)) continue;
    const total = h.reduce((a, b) => a + b, 0);
    for (let r = 0; r < 5; r++) {
      if (ar.includes(r) || h[r] < total * 0.2) continue;
      const duos = LINKS[r].map(l => allies[ar.indexOf(l)]).filter(Boolean)
        .map(a => ({ champ: a, rec: st.duos?.[c]?.[a] })).filter(d => d.rec && d.rec[0] >= 5)
        .map(d => ({ champ: d.champ, n: d.rec![0], w: d.rec![1], e: edge(d.rec!, 3) }));
      const foe = enemies[er.indexOf(r)];
      const lane = foe ? st.lanes?.[c]?.[foe] : undefined;
      const vs = lane && lane[0] >= 5 ? { champ: foe, n: lane[0], w: lane[1], e: edge(lane, 2) } : undefined;
      if (!duos.length && !vs) continue;
      const duo = duos.reduce((s, d) => s + d.e, 0), score = duo + (vs?.e ?? 0);
      if ((score > 0 || duo >= 0.5) && score > (best[c]?.score ?? -Infinity))
        best[c] = { champ: c, role: r, duos, vs, score, countered: !!vs && vs.e < 0 };
    }
  }
  return Object.values(best).sort((a, b) => b.score - a.score).slice(0, max);
}

// Natural pairs: lane partners picked together far more often than chance (Lucian+Milio,
// Kalista+Renata), whatever they win. share = games together / all games of the ally already
// picked. Only partners whose main role is linked to that ally's role and still open.
export function partners(st: Stats, allies: string[], skip: (c: string) => boolean, min = 0.25, max = 4) {
  const ar = assignRoles(st, allies);
  const main = (c: string) => { const h = st.roles?.[c]; return h ? h.indexOf(Math.max(...h)) : -1; };
  const best: Record<string, { champ: string; with: string; n: number; w: number; share: number; role: number }> = {};
  allies.forEach((a, i) => {
    const total = (st.roles?.[a] ?? []).reduce((x, y) => x + y, 0);
    for (const [c, [n, w]] of Object.entries(st.duos?.[a] ?? {})) {
      const role = main(c), share = n / Math.max(total, 1);
      if (skip(c) || allies.includes(c) || n < 5 || share < min || ar.includes(role) || !LINKS[ar[i]]?.includes(role)) continue;
      if (share > (best[c]?.share ?? 0)) best[c] = { champ: c, with: a, n, w, share, role };
    }
  });
  return Object.values(best).sort((a, b) => b.share - a.share).slice(0, max);
}

// Best partners for c: lane partners (st.duos) when available, else anyone on the same team;
// win rate pulled toward 50% (+2/+2) so 3-0 doesn't outrank 15-5; at least `min` games together.
export function bestWith(st: Stats, c: string, min = 3, max = 5) {
  return Object.entries(st.duos?.[c] ?? st.synergy?.[c] ?? {})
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
// With the team (t), its own players' history counts too: everyone plays Cassiopeia mid, but if
// this team's mid has only ever played Galio there and its ADC has played Cass, Cass goes bot.
// Returns a role index per champion. 5 picks = at most 120 permutations.
export function assignRoles(st: Stats, champs: string[], t?: TeamStats): number[] {
  const share = (h: number[] | undefined, r: number) =>
    Math.log(((h?.[r] ?? 0) + 0.1) / ((h ? h.reduce((a, b) => a + b, 0) : 0) + 0.5)); // smoothed share of games in role r
  const fit = (c: string, r: number) => share(st.roles?.[c], r) + (t?.pools ? share(t.pools.map(p => p[c]?.[0] ?? 0), r) : 0);
  let best: number[] = [], bestScore = -Infinity;
  const go = (i: number, used: number[], score: number) => {
    if (i === champs.length) { if (score > bestScore) { bestScore = score; best = [...used]; } return; }
    for (let r = 0; r < 5; r++) if (!used.includes(r)) go(i + 1, [...used, r], score + fit(champs[i], r));
  };
  go(0, [], 0);
  return best;
}

// Draft win odds for team A vs team B from what's locked so far, as log-odds summed over:
// the draft only: each pick's recent-meta win rate (half weight: a win rate also reflects
// who played it), lane matchups between same-role picks, and lane-partner duos. Team strength
// is left out on purpose, so an empty draft is 50/50; bans count through the picks they deny.
// Every record is pulled toward 50% so small samples barely move it. a/b only map picks to roles.
// ponytail: naive additive model, not fitted to results; fit weights on past drafts if it matters.
export function draftOdds(st: Stats, meta: TeamStats, a: TeamStats | undefined, b: TeamStats | undefined, pa: string[], pb: string[]) {
  const lo = (w: number, n: number, k: number) => Math.log((w + k) / (n - w + k));
  const parts: { e: number; why: string }[] = [];
  const champ = (c: string, sign: number) => {
    const s = meta.champs[c];
    if (s) parts.push({ e: sign * 0.5 * lo(s.wins, s.picks, 20), why: c });
  };
  pa.forEach(c => champ(c, 1)); pb.forEach(c => champ(c, -1));
  const ra = assignRoles(st, pa, a), rb = assignRoles(st, pb, b);
  ra.forEach((r, i) => {
    const foe = pb[rb.indexOf(r)], l = foe && st.lanes?.[pa[i]]?.[foe];
    if (l) parts.push({ e: lo(l[1], l[0], 10), why: `${pa[i]} vs ${foe}` });
  });
  for (const [side, ps, rs] of [[1, pa, ra], [-1, pb, rb]] as const)
    rs.forEach((r, i) => LINKS[r].filter(l => l > r).forEach(l => {
      const mate = ps[rs.indexOf(l)], d = mate && st.duos?.[ps[i]]?.[mate];
      if (d) parts.push({ e: side * lo(d[1], d[0], 10), why: `${ps[i]} + ${mate}` });
    }));
  const x = parts.reduce((s, p) => s + p.e, 0);
  return { p: 1 / (1 + Math.exp(-x)), parts: parts.filter(p => p.e).sort((m, n) => Math.abs(n.e) - Math.abs(m.e)) };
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
