// Builds public/grid-stats.json from the hackathon GRID data repo (lol/*.jsonl.zst: LCS, LEC,
// LTA, LCK 2025) plus LPL and later LCK from Leaguepedia (see leaguepedia.ts).
// Usage: npm run ingest -- [--since=2026-01-01] [--data=../stl-hackathon-2026-grid-starter] [--refresh]
// The output is derived from licensed GRID data: it is gitignored and must never be committed.
// --leaguepedia-only: reads no GRID data at all and writes public/stats.json (LCK + LPL,
// CC BY-SA), the committed file the public GitHub Pages site runs on.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decompress } from 'fzstd';
import { LINKS, type Stats, type TeamStats, blank, key, phaseOf } from '../src/stats.ts';
import { fetchLeaguepedia, fetchRosters, fetchWorlds } from './leaguepedia.ts';

// Team renames and GRID/Leaguepedia spelling differences -> one name (keys are key()-normalized).
const ALIAS: Record<string, string> = {
  brion: 'HANJIN BRION', oksavingsbankbrion: 'HANJIN BRION', hanjinbrion: 'HANJIN BRION',
  drx: 'Kiwoom DRX', kiwoomdrx: 'Kiwoom DRX', gengesports: 'Gen.G', nongshimredforce: 'Nongshim RedForce',
  dnfreecs: 'DN SOOPers', dnsoopers: 'DN SOOPers', bnkfearx: 'BNK FEARX', dpluskia: 'Dplus Kia',
  // Leaguepedia's Worlds names for GRID teams
  cloud9: 'Cloud9 Kia', teamliquid: 'Team Liquid Alienware', lyon2024americanteam: 'LYON',
};
export const teamName = (n: string) => ALIAS[key(n)] ?? n;

const EARLY = 12; // sequence 1-12 = first ban phase + first pick phase

export function aggregate(seriesStates: any[], since = ''): Stats {
  const out: Stats = { source: 'grid', generatedAt: new Date().toISOString(), games: 0, global: { games: 0, champs: {} }, teams: {}, matchups: {}, roles: {}, lanes: {}, synergy: {}, duos: {}, drafts: [] };
  const byId: Record<string, TeamStats> = {};
  const names: Record<string, string> = {}; // team id -> latest name (input is chronological)
  const recent: Record<string, [string, string[]][]> = {}; // team id -> [date, lineup] per game
  const champ = (t: TeamStats, c: string) => (t.champs[c] ??= blank());

  for (const ss of seriesStates) for (const g of ss.games ?? []) {
    const sides = g.teams ?? [];
    if (sides.length !== 2 || g.finished === false || !sides.some((t: any) => t.won)) continue;
    if (since && (g.startedAt ?? '') < since) continue;
    out.games++;
    out.global.games++;
    if (g.startedAt) {
      out.from = !out.from || g.startedAt < out.from ? g.startedAt : out.from;
      out.to = !out.to || g.startedAt > out.to ? g.startedAt : out.to;
    }
    // Draft position (0 = drafted first, 1 = second): independent of map side, red can pick first.
    const firstId = g.draftActions?.length ? g.draftActions.find((a: any) => Number(a.sequenceNumber) === 1)?.drafter?.id
      ?? sides.find((t: any) => t.side === 'blue')?.id : undefined; // no step 1 recorded: assume blue
    const pos = (t: any) => (t.id === firstId ? 0 : 1);
    const picked: Record<string, string[]> = {};
    for (const t of sides) {
      const ts = (byId[t.id] ??= { games: 0, champs: {} });
      ts.games++;
      if (ss.league && ss.league !== 'Worlds') ts.league = ss.league; // Worlds isn't a team's home league
      if (firstId) (ts.sideGames ??= [0, 0])[pos(t)]++;
      if (t.lanePlayers?.length === 5) (recent[t.id] ??= []).push([g.startedAt ?? '', t.lanePlayers.map((p: string) => p.trim())]);
      names[t.id] = teamName(t.name);
      picked[t.id] = [];
    }

    // Fall back to final rosters when a game has no draftActions (no bans/order then).
    const actions = g.draftActions?.length ? g.draftActions : sides.flatMap((t: any) =>
      (t.players ?? []).map((p: any) => ({ type: 'pick', drafter: { id: t.id }, draftable: { name: p.character?.name }, sequenceNumber: 99 })));

    for (const a of actions) {
      const c = key(a.draftable?.name ?? '');
      const t = sides.find((x: any) => x.id === a.drafter?.id);
      if (!c || !t) continue;
      for (const s of [champ(out.global, c), champ(byId[t.id], c)]) {
        if (a.type === 'ban') s.bans++;
        else { s.picks++; if (t.won) s.wins++; }
        if (Number(a.sequenceNumber) <= EARLY) s.early++;
      }
      if (a.type !== 'ban') picked[t.id].push(c);
      const seq = Number(a.sequenceNumber);
      if (firstId && seq >= 1 && seq <= 20) {
        for (const ts of [byId[t.id], out.global]) { // team habit, and everyone's (the phase feature)
          const ph = (ts.phases ??= [[{}, {}, {}, {}], [{}, {}, {}, {}]])[pos(t)][phaseOf(seq)];
          ph[c] = (ph[c] ?? 0) + 1;
        }
      }
    }

    // the draft as played, for the tracker page
    const blue = sides.find((t: any) => t.side === 'blue') ?? sides[0];
    const ts = [blue, sides.find((t: any) => t !== blue)];
    const by = (t: any, type: string) => actions.filter((a: any) => a.drafter?.id === t.id && (a.type === 'ban') === (type === 'ban'))
      .sort((a: any, b: any) => Number(a.sequenceNumber) - Number(b.sequenceNumber)).map((a: any) => key(a.draftable?.name ?? '')).filter(Boolean);
    const order = actions.filter((a: any) => a.type !== 'ban' && Number(a.sequenceNumber) <= 20)
      .sort((a: any, b: any) => Number(a.sequenceNumber) - Number(b.sequenceNumber)).map((a: any) => key(a.draftable?.name ?? ''));
    const picks = ts.map(t => t.laneOrder?.length === 5 && t.laneOrder.every(Boolean) ? t.laneOrder.map(key) : by(t, 'pick')) as [string[], string[]];
    out.drafts!.push({
      at: g.startedAt ?? '', league: ss.league ?? '', split: ss.split ?? '', patch: g.patch ?? '', week: 0,
      teams: [teamName(ts[0].name), teamName(ts[1].name)], win: ts[0].won ? 0 : 1, first: firstId === ts[1].id ? 1 : 0,
      bans: [by(ts[0], 'ban'), by(ts[1], 'ban')],
      picks, slot: picks.map(p => p.map(c => order.indexOf(c) + 1)) as [number[], number[]],
    });

    const [x, y] = sides;
    for (const [me, them] of [[x, y], [y, x]]) {
      for (const a of picked[me.id]) for (const b of picked[me.id]) {
        if (a === b) continue;
        const m = ((out.synergy![a] ??= {})[b] ??= [0, 0]);
        m[0]++;
        if (me.won) m[1]++;
      }
      for (const a of picked[me.id]) for (const b of picked[them.id]) {
        const m = ((out.matchups[a] ??= {})[b] ??= [0, 0]);
        m[0]++;
        if (me.won) m[1]++;
      }
      // laneOrder = champions as [top, jungle, mid, bot, support], inferred by laneOrder() below;
      // the same index on each team is the lane opponent.
      const mine = (me.laneOrder ?? []).map(key);
      const theirs = (them.laneOrder ?? []).map(key);
      // per-team role pools (needs only this team's lane order)
      if (mine.length === 5) {
        const pools = (byId[me.id].pools ??= [{}, {}, {}, {}, {}]);
        mine.forEach((a: string, r: number) => {
          if (!a) return;
          const p = (pools[r][a] ??= [0, 0]);
          p[0]++;
          if (me.won) p[1]++;
        });
        // lane partners (top-jungle, jungle-mid, bot-support), both directions
        LINKS.forEach((ls, r) => ls.forEach(l => {
          if (!mine[r] || !mine[l]) return;
          const m = ((out.duos![mine[r]] ??= {})[mine[l]] ??= [0, 0]);
          m[0]++;
          if (me.won) m[1]++;
        }));
      }
      if (mine.length !== 5 || theirs.length !== 5) continue;
      mine.forEach((a: string, r: number) => {
        if (!a) return;
        (out.roles![a] ??= [0, 0, 0, 0, 0])[r]++;
        if (!theirs[r]) return;
        const m = ((out.lanes![a] ??= {})[theirs[r]] ??= [0, 0]);
        m[0]++;
        if (me.won) m[1]++;
      });
    }
  }
  // Ids that end up with the same name (renames, or GRID vs Leaguepedia) are merged.
  const lineups: Record<string, [string, string[]][]> = {};
  for (const [id, t] of Object.entries(byId)) {
    lineups[names[id]] = [...(lineups[names[id]] ?? []), ...(recent[id] ?? [])];
    const prev = out.teams[names[id]];
    if (!prev) { out.teams[names[id]] = t; continue; }
    prev.games += t.games;
    if (t.pools) {
      prev.pools ??= [{}, {}, {}, {}, {}];
      t.pools.forEach((pool, r) => {
        for (const [c, [n, w]] of Object.entries(pool)) {
          const p = (prev.pools![r][c] ??= [0, 0]);
          p[0] += n; p[1] += w;
        }
      });
    }
    if (t.sideGames) { prev.sideGames ??= [0, 0]; prev.sideGames[0] += t.sideGames[0]; prev.sideGames[1] += t.sideGames[1]; }
    t.phases?.forEach((phs, side) => phs.forEach((ph, i) => {
      const into = ((prev.phases ??= [[{}, {}, {}, {}], [{}, {}, {}, {}]])[side][i]);
      for (const [c, n] of Object.entries(ph)) into[c] = (into[c] ?? 0) + n;
    }));
    for (const [c, s] of Object.entries(t.champs)) {
      const p = champ(prev, c);
      p.picks += s.picks; p.wins += s.wins; p.bans += s.bans; p.early += s.early;
    }
  }
  // Lineup = per role, the player with most games in the team's last 10 (robust to a one-off
  // sub or a mislabeled client account in a single game).
  for (const [name, games] of Object.entries(lineups)) {
    if (!games.length) continue;
    const last = games.sort((a, b) => a[0].localeCompare(b[0])).slice(-10);
    out.teams[name].roster = [0, 1, 2, 3, 4].map(r => {
      const n: Record<string, number> = {};
      for (const [, l] of last) n[l[r]] = (n[l[r]] ?? 0) + 1;
      return Object.entries(n).sort((a, b) => b[1] - a[1])[0][0];
    });
  }
  // week of the split: calendar weeks (Monday start) counted from the split's first game
  const monday = (d: string) => { const t = Date.parse(d.slice(0, 10)); return t - ((new Date(t).getUTCDay() + 6) % 7) * 864e5; };
  const start: Record<string, number> = {};
  for (const d of out.drafts!) start[d.league + d.split] ??= monday(d.at);
  for (const d of out.drafts!) d.week = Math.round((monday(d.at) - start[d.league + d.split]) / (7 * 864e5)) + 1;
  // one-off pairs are noise and most of the file size
  for (const pairs of [out.synergy!, out.duos!]) for (const a of Object.keys(pairs)) {
    for (const [b, [n]] of Object.entries(pairs[a])) if (n < 2) delete pairs[a][b];
    if (!Object.keys(pairs[a]).length) delete pairs[a];
  }
  return out;
}

type Pos = { x: number; y: number };

// GRID has no role field and roster order is arbitrary, so infer roles for one team's players:
// jungle = most neutral-monster kills, support = fewest minion kills of the rest, then
// top/mid/bot by early-game position: top lane runs along the high-y side of the map
// diagonal, bot lane along the low-y side, mid along the diagonal.
export function laneOrder(players: any[], early: Record<string, Pos[]>): any[] | undefined {
  if (players.length !== 5) return;
  const kills = (p: any, unit: string) => p.unitKills?.find((u: any) => u.unitName === unit)?.count ?? 0;
  const rest = [...players];
  const take = (f: (p: any) => number) => rest.splice(rest.indexOf(rest.reduce((a, b) => (f(b) > f(a) ? b : a))), 1)[0];
  const jungle = take(p => kills(p, 'neutralMinion'));
  const support = take(p => -kills(p, 'minion'));
  const side = (p: any) => { const ps = early[p.id] ?? []; return ps.reduce((s, q) => s + q.y - q.x, 0) / ps.length; };
  if (rest.some(p => Number.isNaN(side(p)))) return;
  const [top, mid, bot] = rest.sort((a, b) => side(b) - side(a));
  return [top, jungle, mid, bot, support];
}

// Final seriesState plus each team's inferred laneOrder.
function readSeries(file: string) {
  const lines = new TextDecoder().decode(decompress(readFileSync(file))).split('\n');

  // Positions at each player's first 5 level-ups (levels 2-6: laning phase), per game number.
  const early: Record<string, Pos[]>[] = [];
  let gameNo = 0;
  for (const l of lines) {
    if (!l.includes('started-game') && !l.includes('player-completed-increaseLevel')) continue;
    for (const e of JSON.parse(l).events) {
      if (e.type === 'series-started-game') early[++gameNo] = {};
      else if (e.type === 'series-!started-game') gameNo--; // rolled-back start
      else if (e.type === 'player-completed-increaseLevel' && early[gameNo]) {
        const pos = e.actor?.state?.game?.position ?? e.actor?.state?.position;
        const ps = (early[gameNo][e.actor.id] ??= []);
        if (pos && ps.length < 5) ps.push(pos);
      }
    }
  }

  // Last full state with games; scanning from the end skips the empty second session in the
  // one two-session file. Only the few lines carrying a full state get parsed.
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!/"includesFullState":\s*true/.test(lines[i])) continue;
    const ss = JSON.parse(lines[i]).events.reverse().find((e: any) => e.includesFullState && e.seriesState?.games?.length)?.seriesState;
    if (!ss) continue;
    for (const g of ss.games) for (const t of g.teams ?? []) {
      const order = laneOrder(t.players ?? [], early[g.sequenceNumber] ?? {});
      t.laneOrder = order?.map(p => p.character?.name ?? '');
      t.lanePlayers = order?.map(p => p.name ?? '');
    }
    return ss;
  }
}

// Every series (GRID) and game (Leaguepedia, one game per state) as seriesStates, oldest first.
export async function loadStates(dir: string, since = '', lpOnly = false, refresh = false) {
  const rows = lpOnly ? [] : readFileSync(join(dir, 'lol/series.csv'), 'utf8').trim().split('\n').slice(1)
    .map(l => l.split(','))
    .sort((a, b) => a[3].localeCompare(b[3])); // scheduled_start: oldest first so latest team names win
  const states: any[] = [];
  for (const [i, r] of rows.entries()) {
    if (since && r[3] < since) continue;
    const s = readSeries(join(dir, r[5]));
    const [league, split = ''] = r[1].split(' - '); // event "LCK - Split 2 2025" -> "LCK", "Split 2 2025"
    if (s) states.push({ ...s, league, split: split.startsWith(league) ? split : `${league} ${split}` });
    if (i % 50 === 0) console.log(`${i}/${rows.length} ${r[1]}`);
  }
  // LCK after GRID's last LCK day comes from Leaguepedia, so no game is counted twice.
  const lastLck = rows.filter(r => r[1].startsWith('LCK')).map(r => r[3]).sort().at(-1) ?? '';
  const lp = await fetchLeaguepedia(since, lastLck && lastLck.slice(0, 10) + 'T23:59:59Z', refresh);
  states.push(...lp);
  // Worlds: the newest pro games, so the recent meta is the international one (Leaguepedia, CC BY-SA)
  const worlds = (await fetchWorlds(refresh)).filter(s => s.games[0].startedAt >= (since || '2025'));
  states.push(...worlds);
  // chronological, so each team's latest name wins
  const start = (s: any) => s.games?.[0]?.startedAt ?? '';
  states.sort((a, b) => start(a).localeCompare(start(b)));
  // GRID files carry no patch: take the latest Leaguepedia game's patch on or before that date.
  // ponytail: one patch for all regions, off by one where a league lags a patch behind
  let patch = '';
  for (const s of states) for (const g of s.games ?? []) g.patch ? (patch = g.patch) : (g.patch = patch);
  return { states, lp, worlds };
}

export const RECENT_DAYS = 60;
const arg = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.split('=')[1];
if (process.argv[1]?.endsWith('ingest-grid.ts')) {
  const dir = arg('data') ?? process.env.STL_DATA_DIR ?? '../stl-hackathon-2026-grid-starter';
  const since = arg('since') ?? '';
  const lpOnly = process.argv.includes('--leaguepedia-only');
  const { states, lp, worlds } = await loadStates(dir, since, lpOnly, process.argv.includes('--refresh'));
  const stats = aggregate(states, since);
  if (lpOnly) stats.source = 'leaguepedia';
  stats.sources = lpOnly ? ['Leaguepedia'] : ['GRID', 'Leaguepedia'];
  // The current meta: the last RECENT_DAYS of data (whole-season averages bury the current patch's bans),
  // overall and per league, each league's window ending at its own last game.
  const recent = (sts: any[], to?: string) => {
    if (!to) return undefined;
    const cut = new Date(Date.parse(to) - RECENT_DAYS * 864e5).toISOString();
    return { ...aggregate(sts, cut > since ? cut : since).global, from: cut };
  };
  stats.recent = recent(states, stats.to);
  const leagues = new Set(Object.values(stats.teams).map(t => t.league).filter((l): l is string => !!l));
  stats.recentByLeague = Object.fromEntries([...leagues].map(l => {
    const ls = states.filter(s => s.league === l);
    return [l, recent(ls, aggregate(ls, since).to)!];
  }).filter(([, r]) => r));
  // Leaguepedia knows LPL/LCK lineups directly; it overrides the inferred (and older) GRID LCK ones.
  for (const [team, roster] of Object.entries(await fetchRosters(process.argv.includes('--refresh'))))
    if (stats.teams[teamName(team)] && roster.every(Boolean)) stats.teams[teamName(team)].roster = roster;
  const out = lpOnly ? 'public/stats.json' : 'public/grid-stats.json';
  writeFileSync(out, JSON.stringify(stats));
  console.log(`GRID ${states.length - lp.length - worlds.length} series + Leaguepedia ${lp.length} league + ${worlds.length} Worlds games -> ${stats.games} games, ${Object.keys(stats.teams).length} teams -> ${out}`);
}
