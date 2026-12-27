// Backtest of the next-ban / next-pick model (rankNext in src/stats.ts) on Worlds drafts.
// Stats = LCS, LPL, LCK and LEC games from the RECENT_DAYS (2 months) before a Worlds starts;
// test = that Worlds (Leaguepedia, play-in + main event). For every action in a test draft the
// model ranks the champions still available from what's known at that moment (earlier actions,
// plus picks from earlier games of the series: Fearless) and we check where the real one landed.
// Weights are fitted on Worlds 2025 and tested on Worlds 2026, so the test is never seen in fitting.
// Usage: npm run backtest -- [--data=../stl-hackathon-2026-grid-starter]
// Prints numbers only: nothing derived from the data is written to disk.
import { type Stats, type TeamStats, FEATURES, NEXT_WEIGHTS, key, nextFeatures, predictNext } from '../src/stats.ts';
import { fetchWorlds } from './leaguepedia.ts';
import { RECENT_DAYS, aggregate, loadStates, teamName } from './ingest-grid.ts';

const arg = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.split('=')[1];
const dir = arg('data') ?? process.env.STL_DATA_DIR ?? '../stl-hackathon-2026-grid-starter';
const LEAGUES = new Set(['LCS', 'LPL', 'LCK', 'LEC']);
const leagues = (await loadStates(dir)).states.filter((ss: any) => LEAGUES.has(ss.league));

// Leaguepedia has one game per state: games between the same two teams less than 8h apart are one series.
// (GRID states are already whole series.) Series of different pairs can interleave on one day.
function toSeries(states: any[]) {
  const out: any[] = [], last: Record<string, any> = {};
  for (const s of [...states].sort((a, b) => a.games[0].startedAt.localeCompare(b.games[0].startedAt))) {
    const pair = s.games[0].teams.map((t: any) => t.name).sort().join('|');
    const prev = last[pair];
    if (s.games.length === 1 && prev && Date.parse(s.games[0].startedAt) - Date.parse(prev.games.at(-1).startedAt) < 8 * 36e5) prev.games.push(s.games[0]);
    else out.push((last[pair] = { ...s, games: [...s.games] }));
  }
  return out;
}
const worldsGames = await fetchWorlds();
const worlds = toSeries(worldsGames);

const days = (iso: string, n: number) => new Date(Date.parse(iso) + n * 864e5).toISOString();
const window = (from: string, to: string, pool = leagues) => pool.map((ss: any) => ({ ...ss, games: (ss.games ?? []).filter((g: any) => (g.startedAt ?? '') >= from && (g.startedAt ?? '') < to) }))
  .filter((ss: any) => ss.games.length);

type Step = { kind: 'ban' | 'pick'; phase: number; cands: { champ: string; f: number[] }[]; actual: number; habit: string[]; repeat: boolean };

// Every scorable action in the `test` series, with features from the stats statsAt(game start) gives
// (st, and its recent meta).
function steps(statsAt: (start: string) => { st: Stats; meta: TeamStats }, test: any[]): Step[] {
  const out: Step[] = [];
  for (const ss of test) {
    const fearless = new Set<string>(); // picks in earlier games of this series
    const banned: Record<string, string[]> = {}; // team id -> its bans in earlier games of the series
    for (const g of ss.games) {
      const { st, meta } = statsAt(g.startedAt);
      const acts = [...(g.draftActions ?? [])].sort((a: any, b: any) => a.sequenceNumber - b.sequenceNumber);
      const sides = g.teams ?? [];
      if (acts.length < 10 || sides.length !== 2) continue;
      const firstId = acts.find((a: any) => Number(a.sequenceNumber) === 1)?.drafter?.id ?? sides.find((t: any) => t.side === 'blue')?.id;
      const team = (id: string): TeamStats | undefined => st.teams[teamName(sides.find((t: any) => t.id === id)?.name ?? '')];
      const done: any[] = [];
      for (const a of acts) {
        const c = key(a.draftable?.name ?? ''), seq = Number(a.sequenceNumber);
        if (c && seq >= 1 && seq <= 20) {
          const me = a.drafter.id, them = sides.find((t: any) => t.id !== me)?.id;
          const gone = new Set([...fearless, ...done.map(d => key(d.draftable.name))]);
          const own = (id: string) => done.filter(d => d.type === 'pick' && d.drafter.id === id).map(d => key(d.draftable.name));
          const x = { team: team(me), enemy: team(them), pos: (me === firstId ? 0 : 1) as 0 | 1, seq, kind: a.type === 'ban' ? 'ban' as const : 'pick' as const, allies: own(me), enemies: own(them), again: banned[me] ?? [] };
          const cands = nextFeatures(st, meta, x, k => gone.has(k));
          const habit = x.team ? predictNext(x.team, x.pos, seq, k => gone.has(k), 5).map(p => p.champ) : [];
          out.push({ kind: x.kind, phase: seq <= 6 ? 0 : seq <= 12 ? 1 : seq <= 16 ? 2 : 3, cands, actual: cands.findIndex(k => k.champ === c), habit, repeat: fearless.has(c) });
        }
        done.push(a);
      }
      for (const d of done) if (d.type === 'pick') fearless.add(key(d.draftable.name));
        else (banned[d.drafter.id] ??= []).push(key(d.draftable.name));
    }
  }
  return out;
}

// Stats for a Worlds: the 2 months of league games before its first game.
// rolling: like the app, the last 2 months up to each game, Worlds games already played included
const pool = [...leagues, ...worldsGames], cache: Record<string, { st: Stats; meta: TeamStats }> = {};
const rolling = (at: string) => (cache[at] ??= (() => { const st = aggregate(window(days(at, -RECENT_DAYS), at, pool)); return { st, meta: st.global }; })());

function setup(year: string) {
  const test = worlds.filter(s => s.games[0].startedAt.startsWith(year));
  const start = test[0].games[0].startedAt;
  const recent = aggregate(window(days(start, -RECENT_DAYS), start));
  const all = aggregate(window('', start));
  const n = test.reduce((a, s) => a + s.games.length, 0);
  const lg = [...new Set(window(days(start, -RECENT_DAYS), start).map((s: any) => s.league))].sort().join(', ');
  console.log(`\nWorlds ${year}: ${n} games in ${test.length} series from ${start.slice(0, 10)} · stats: ${recent.games} ${lg} games from ${days(start, -RECENT_DAYS).slice(0, 10)}`);
  return { recent: steps(() => ({ st: recent, meta: recent.global }), test), allHistory: steps(() => ({ st: all, meta: recent.global }), test), rolling: steps(rolling, test) };
}

// Rank (0 = top) of the real champion under weights w; Infinity if it wasn't available.
const rank = (s: Step, w: number[]) => {
  if (s.actual < 0) return Infinity;
  const sc = (f: number[]) => f.reduce((a, v, i) => a + v * w[i], 0);
  const mine = sc(s.cands[s.actual].f);
  let r = 0;
  s.cands.forEach((k, i) => { const v = sc(k.f); if (v > mine || (v === mine && i < s.actual)) r++; });
  return r;
};
const hits = (ss: Step[], w: number[], k: number) => ss.filter(s => rank(s, w) < k).length / Math.max(ss.length, 1);

// Coordinate search on top-3 hit rate, a few passes over each weight.
function fit(ss: Step[]) {
  const w = FEATURES.map(() => 1);
  const grid = [0, 0.25, 0.5, 1, 2, 4, 8, 16];
  for (let pass = 0; pass < 3; pass++) for (let i = 0; i < w.length; i++) {
    let best = w[i], bestHit = -1;
    for (const v of grid) { w[i] = v; const h = hits(ss, w, 3); if (h > bestHit) { bestHit = h; best = v; } }
    w[i] = best;
  }
  return w;
}

const fitOn = setup('2025'), testOn = setup('2026');
// Second fitting set, weeks before the test instead of a year: the league games (LCS, LPL, LCK, LEC)
// of the 2 months before Worlds 2026 (playoffs and finals), with the same rolling stats.
const w26: string = worlds.find(s => s.games[0].startedAt.startsWith('2026'))!.games[0].startedAt;
const pre = toSeries(window(days(w26, -RECENT_DAYS), w26).flatMap((ss: any) => ss.games.map((g: any) => ({ ...ss, games: [g] }))));
const preSteps = steps(rolling, pre);
console.log(`League games before Worlds 2026: ${pre.reduce((a, s) => a + s.games.length, 0)} games in ${pre.length} series from ${days(w26, -RECENT_DAYS).slice(0, 10)}`);
const pct = (x: number) => `${(x * 100).toFixed(1)}%`.padStart(6);
const habitHits = (ss: Step[], k: number) => ss.filter(s => s.actual >= 0 && s.habit.slice(0, k).includes(s.cands[s.actual].champ)).length / Math.max(ss.length, 1);
const repeats = testOn.recent.filter(s => s.kind === 'pick' && s.repeat).length;
console.log(`Fearless check: ${repeats} Worlds 2026 picks repeat a champion from an earlier game of the same series`);
for (const kind of ['ban', 'pick'] as const) {
  const test = testOn.recent.filter(s => s.kind === kind);
  const w = fit(fitOn.recent.filter(s => s.kind === kind));
  const wr = fit(fitOn.rolling.filter(s => s.kind === kind));
  const rtest = testOn.rolling.filter(s => s.kind === kind);
  const only = (name: string) => FEATURES.map(f => (f === name ? 1 : 0));
  const avail = test.reduce((a, s) => a + s.cands.length, 0) / Math.max(test.length, 1);
  console.log(`\n${kind.toUpperCase()}S · Worlds 2026 · ${test.length} actions · ${avail.toFixed(0)} champions available on average`);
  console.log(`  weights fitted on Worlds 2025: ${FEATURES.map((f, i) => `${f} ${w[i]}`).join(', ')}`);
  console.log('                                       top-1   top-3   top-5');
  const row = (label: string, f: (k: number) => number) => console.log(`  ${label.padEnd(35)}${[1, 3, 5].map(k => pct(f(k))).join('  ')}`);
  row('random', k => k / avail);
  row("team habit (the old Likely chip)", k => habitHits(test, k));
  row('meta only (last 2 months)', k => hits(test, only(kind === 'ban' ? 'meta' : 'hot'), k));
  row('model', k => hits(test, w, k));
  row('model, team stats from all history', k => hits(testOn.allHistory.filter(s => s.kind === kind), w, k));
  row('model, shipped weights (in app)', k => hits(test, NEXT_WEIGHTS[kind], k));
  console.log(`  rolling weights (fitted on Worlds 2025): ${FEATURES.map((f, i) => `${f} ${wr[i]}`).join(', ')}`);
  row('rolling stats, shipped weights', k => hits(rtest, NEXT_WEIGHTS[kind], k));
  row('rolling stats, refitted', k => hits(rtest, wr, k));
  for (const f of ['phase', 'again', 'answer'] as const) row(`  refitted without ${f}`, k => hits(rtest, wr.map((v, i) => (FEATURES[i] === f ? 0 : v)), k));
  const wp = fit(preSteps.filter(s => s.kind === kind));
  console.log(`  rolling weights (fitted on league games before Worlds 2026): ${FEATURES.map((f, i) => `${f} ${wp[i]}`).join(', ')}`);
  row('rolling stats, fitted pre-Worlds', k => hits(rtest, wp, k));
  for (const [p, name] of [[0, 'first bans'], [1, 'first picks'], [2, 'second bans'], [3, 'second picks']] as const) {
    const ph = rtest.filter(s => s.phase === p);
    if (ph.length) row(`  shipped · ${name} (${ph.length})`, k => hits(ph, NEXT_WEIGHTS[kind], k));
  }
}
