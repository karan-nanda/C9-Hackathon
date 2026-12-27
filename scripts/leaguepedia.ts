// LPL + LCK drafts from Leaguepedia's public Cargo API (CC BY-SA 3.0, lol.fandom.com),
// converted to the same shape as a GRID seriesState so aggregate() handles both sources.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const API = 'https://lol.fandom.com/api.php';
const FIELDS = ['SG.DateTime_UTC=date', 'SG.Tournament=tournament', 'SG.Patch=patch', 'PB.Team1', 'PB.Team2', 'PB.Winner',
  'PB.Team1PicksByRoleOrder=roles1', 'PB.Team2PicksByRoleOrder=roles2',
  ...[1, 2].flatMap(t => [1, 2, 3, 4, 5].flatMap(i => [`PB.Team${t}Ban${i}`, `PB.Team${t}Pick${i}`]))];

// Draft sequence numbers (1-20) for each team's ban/pick 1..5. Team1 is blue side.
const SEQ = {
  ban: [[1, 3, 5, 14, 16], [2, 4, 6, 13, 15]],
  pick: [[7, 10, 11, 18, 19], [8, 9, 12, 17, 20]],
};

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// "LCK 202x" excludes LCK CL (academy); LCK Cup is named "LCK Cup 202x".
const WHERE = `SG.DateTime_UTC >= '2025-01-01' AND (SG.Tournament LIKE 'LPL 202%' OR SG.Tournament LIKE 'LCK 202%' OR SG.Tournament LIKE 'LCK Cup%')`;

async function query(extra: Record<string, string>, offset: number): Promise<any[]> {
  const params = new URLSearchParams({ action: 'cargoquery', format: 'json', limit: '500', offset: String(offset), where: WHERE, ...extra });
  for (let attempt = 0; attempt < 8; attempt++) {
    const j = await (await fetch(`${API}?${params}`, { headers: { 'User-Agent': 'fearless-draft-tool/0.1' } })).json();
    if (j.cargoquery) return j.cargoquery.map((r: any) => r.title);
    if (j.error?.code !== 'ratelimited') throw new Error(JSON.stringify(j.error ?? j).slice(0, 300));
    console.log('  leaguepedia rate limit, waiting 20s…');
    await sleep(20_000);
  }
  throw new Error('leaguepedia: still rate limited');
}

// All pages of a query, cached in data/<name>.json (gitignored).
async function cached(name: string, extra: Record<string, string>, refresh: boolean) {
  const file = `data/${name}.json`;
  if (!refresh && existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as any[];
  const rows: any[] = [];
  for (let page: any[] = []; rows.length === 0 || page.length === 500;) {
    page = await query(extra, rows.length);
    rows.push(...page);
    console.log(`  leaguepedia ${name}: ${rows.length} rows`);
    await sleep(2_000);
  }
  mkdirSync('data', { recursive: true });
  writeFileSync(file, JSON.stringify(rows));
  return rows;
}

// lckAfter: only take LCK games after this date (earlier LCK comes from GRID).
export async function fetchLeaguepedia(since: string, lckAfter: string, refresh = false) {
  const rows = await cached('leaguepedia-v2', { // v2: + patch
    tables: 'PicksAndBansS7=PB,ScoreboardGames=SG', join_on: 'PB.GameId=SG.GameId',
    fields: FIELDS.join(','), order_by: 'SG.DateTime_UTC',
  }, refresh);
  return rows
    .map(r => ({ ...r, startedAt: r.date.replace(' ', 'T') + 'Z', league: r.tournament.split(' ')[0] }))
    .filter(r => r.startedAt >= since && (r.league !== 'LCK' || r.startedAt > lckAfter))
    .map(toState);
}

// Each team's current lineup [top, jungle, mid, bot, support]: per role, the player who
// played it most recently (most games breaks ties).
export async function fetchRosters(refresh = false) {
  const rows = await cached('leaguepedia-players', {
    tables: 'ScoreboardPlayers=SP,ScoreboardGames=SG', join_on: 'SP.GameId=SG.GameId',
    fields: 'SP.Team=team,SP.Role=role,SP.Link=player,MAX(SG.DateTime_UTC)=last,COUNT(*)=n',
    group_by: 'SP.Team,SP.Role,SP.Link', order_by: 'SP.Team',
  }, refresh);
  const best: Record<string, Record<string, any>> = {};
  for (const r of rows) {
    const cur = (best[r.team] ??= {})[r.role];
    if (!cur || r.last > cur.last || (r.last === cur.last && +r.n > +cur.n)) best[r.team][r.role] = r;
  }
  return Object.fromEntries(Object.entries(best).map(([team, byRole]) => [team,
    ['Top', 'Jungle', 'Mid', 'Bot', 'Support'].map(role => byRole[role]?.player.replace(/ \(.*\)$/, '') ?? '')]));
}

// Worlds (main event + play-in), for the backtest's held-out test set; cached in data/ like the rest.
export async function fetchWorlds(refresh = false) {
  const rows = await cached('leaguepedia-worlds-v2', {
    tables: 'PicksAndBansS7=PB,ScoreboardGames=SG', join_on: 'PB.GameId=SG.GameId',
    fields: FIELDS.join(','), order_by: 'SG.DateTime_UTC', where: `SG.Tournament LIKE 'Worlds 202%'`,
  }, refresh);
  return rows.map(r => toState({ ...r, startedAt: r.date.replace(' ', 'T') + 'Z', league: 'Worlds' }));
}

export function toState(r: any) {
  const team = (n: 1 | 2) => r[`Team${n}`];
  const draftActions = ([1, 2] as const).flatMap((n, side) => (['ban', 'pick'] as const).flatMap(type =>
    [1, 2, 3, 4, 5].map(i => ({
      type,
      sequenceNumber: SEQ[type][side][i - 1],
      drafter: { id: team(n) },
      draftable: { name: r[`Team${n}${type === 'ban' ? 'Ban' : 'Pick'}${i}`] },
    })))).filter(a => a.draftable.name && a.draftable.name !== 'None');
  return {
    league: r.league,
    split: r.tournament, // e.g. "LCK 2025 Rounds 1-2", "Worlds 2025 Main Event"
    games: [{
      startedAt: r.startedAt,
      patch: r.patch ?? '',
      draftActions,
      teams: ([1, 2] as const).map(n => ({
        id: team(n), name: team(n), won: r.Winner === String(n), side: n === 1 ? 'blue' : 'red',
        laneOrder: r[`roles${n}`]?.split(','), // top, jungle, mid, bot, support
      })),
    }],
  };
}
