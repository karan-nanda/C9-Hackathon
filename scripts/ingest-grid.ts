// Aggregates GRID series-state JSON files into public/stats.json.
// Usage: npm run ingest -- <dir-of-series-state-json> [out=public/stats.json]
// Accepts raw seriesState objects or GraphQL responses ({ data: { seriesState } }).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Stats, type TeamStats, blank, key } from '../src/stats.ts';

const EARLY = 12; // sequence 1-12 = first ban phase + first pick phase

export function aggregate(seriesStates: any[]): Stats {
  const out: Stats = { source: 'grid', generatedAt: new Date().toISOString(), games: 0, global: { games: 0, champs: {} }, teams: {}, matchups: {} };
  const team = (name: string) => (out.teams[name] ??= { games: 0, champs: {} });
  const champ = (t: TeamStats, c: string) => (t.champs[c] ??= blank());

  for (const ss of seriesStates) for (const g of ss.games ?? []) {
    const sides = g.teams ?? [];
    if (sides.length !== 2 || g.finished === false) continue;
    out.games++;
    out.global.games++;
    const picked: Record<string, string[]> = {};
    for (const t of sides) { team(t.name).games++; picked[t.id] = []; }

    // Fall back to final rosters when a file has no draftActions (no bans/order then).
    const actions = g.draftActions?.length ? g.draftActions : sides.flatMap((t: any) =>
      (t.players ?? []).map((p: any) => ({ type: 'pick', drafter: { id: t.id }, draftable: { name: p.character?.name }, sequenceNumber: 99 })));

    for (const a of actions) {
      const c = key(a.draftable?.name ?? '');
      const t = sides.find((x: any) => x.id === a.drafter?.id);
      if (!c || !t) continue;
      for (const s of [champ(out.global, c), champ(team(t.name), c)]) {
        if (a.type === 'ban') s.bans++;
        else { s.picks++; if (t.won) s.wins++; }
        if (Number(a.sequenceNumber) <= EARLY) s.early++;
      }
      if (a.type !== 'ban') picked[t.id].push(c);
    }

    const [x, y] = sides;
    for (const [me, them] of [[x, y], [y, x]]) for (const a of picked[me.id]) for (const b of picked[them.id]) {
      const m = ((out.matchups[a] ??= {})[b] ??= [0, 0]);
      m[0]++;
      if (me.won) m[1]++;
    }
  }
  return out;
}

const [dir, outFile = 'public/stats.json'] = process.argv.slice(2);
if (dir) {
  const files = readdirSync(dir).filter(f => f.endsWith('.json'));
  const states = files.map(f => {
    const j = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    return j.data?.seriesState ?? j.seriesState ?? j;
  });
  const stats = aggregate(states);
  writeFileSync(outFile, JSON.stringify(stats));
  console.log(`${files.length} series, ${stats.games} games, ${Object.keys(stats.teams).length} teams -> ${outFile}`);
}
