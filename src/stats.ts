// Aggregated draft stats, produced by scripts/ingest-grid.ts (public/stats.json).
export type ChampStat = { picks: number; wins: number; bans: number; early: number };
export type TeamStats = { games: number; champs: Record<string, ChampStat> };
export type Stats = {
  source: 'grid' | 'sample';
  generatedAt: string;
  games: number;
  global: TeamStats;
  teams: Record<string, TeamStats>;
  // matchups[a][b] = [games where a faced b, wins for a's side]
  matchups: Record<string, Record<string, [number, number]>>;
};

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
