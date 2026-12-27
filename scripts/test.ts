import assert from 'node:assert/strict';
import { ORDER, act, firstSide, newSeries, picks, unavailable } from '../src/draft.ts';
import { ROLES, assignRoles, bestWith, draftOdds, rankNext, duoPicks, laneMatchups, mainRole, partners, metaBans, metaFor, predictNext, priority } from '../src/stats.ts';
import { aggregate, laneOrder, teamName } from './ingest-grid.ts';
import { toState } from './leaguepedia.ts';

// draft order
assert.equal(ORDER.length, 20);
assert.deepEqual(ORDER[0], { side: 'blue', kind: 'ban', n: 1 });
assert.deepEqual(ORDER.slice(6, 12).map(s => s.side[0]).join(''), 'brrbbr');
assert.deepEqual(ORDER[19], { side: 'red', kind: 'pick', n: 5 });

// fearless: game-1 picks locked in game 2, bans are not
const s = newSeries(3, ['A', 'B']);
const champs = 'b1 b2 b3 b4 b5 b6 p1 p2 p3 p4 p5 p6 b7 b8 b9 b10 p7 p8 p9 p10'.split(' ');
assert.equal(act(s, null), true); // skip ban
for (const c of champs.slice(1)) assert.equal(act(s, c), true);
assert.equal(act(s, 'x'), false); // draft full
assert.equal(picks(s.games[0]).length, 10);
assert.deepEqual(picks(s.games[0], 'blue'), ['p1', 'p4', 'p5', 'p8', 'p9']);
// first pick is separate from side: with red first, red takes the first-pick slots
const rf = newSeries(1, ['A', 'B']);
rf.games[0].first = 1;
assert.equal(firstSide(rf.games[0]), 'red');
for (let i = 1; i <= 20; i++) act(rf, 'p' + i);
assert.deepEqual(picks(rf.games[0], 'red'), ['p7', 'p10', 'p11', 'p18', 'p19']);
s.current = 1;
assert.equal(act(s, 'p1'), false); // fearless locked
assert.equal(act(s, 'b2'), true); // banned last game, fine
assert.equal(act(s, 'b2'), false); // already used this game
for (let i = 0; i < 5; i++) act(s, null);
assert.equal(act(s, null), false); // can't skip a pick
assert.equal(unavailable(s).size, 11);

// GRID aggregation
const stats = aggregate([{ games: [{
  teams: [
    { id: '1', name: 'C9', won: true, laneOrder: ['Jax', 'Vi', 'Azir', 'Varus', 'Rell'] },
    { id: '2', name: 'TL', won: false, laneOrder: ['Gwen', 'Sejuani', 'Orianna', 'Ezreal', 'Alistar'] },
  ],
  draftActions: [
    { type: 'ban', drafter: { id: '1' }, draftable: { name: "Kai'Sa" }, sequenceNumber: 1 },
    { type: 'pick', drafter: { id: '1' }, draftable: { name: 'Azir' }, sequenceNumber: 7 },
    { type: 'pick', drafter: { id: '2' }, draftable: { name: 'Orianna' }, sequenceNumber: 8 },
    { type: 'pick', drafter: { id: '2' }, draftable: { name: 'Vi' }, sequenceNumber: 15 },
  ],
}] }]);
assert.equal(stats.games, 1);
assert.deepEqual(stats.teams.C9.champs.kaisa, { picks: 0, wins: 0, bans: 1, early: 1 });
assert.deepEqual(stats.teams.C9.champs.azir, { picks: 1, wins: 1, bans: 0, early: 1 });
assert.deepEqual(stats.matchups.azir.orianna, [1, 1]);
assert.deepEqual(stats.matchups.vi.azir, [1, 0]);
assert.deepEqual(priority(stats.teams.TL, new Set(['vi'])).map(p => p.champ), ['orianna']);

assert.deepEqual(stats.lanes!.azir, { orianna: [1, 1] }); // lane = same roster index
assert.deepEqual(stats.lanes!.orianna, { azir: [1, 0] });
assert.equal(mainRole(stats, 'rell'), 'Support');
assert.deepEqual(laneMatchups(stats, 'orianna', 1).counteredBy.map(r => r.champ), ['azir']);
assert.deepEqual(laneMatchups(stats, 'azir', 1).strongInto.map(r => r.champ), ['orianna']);

// role inference: jungle by monsters, support by fewest minions, lanes by map side
const p = (name: string, id: string, minion: number, monster = 0) =>
  ({ id, character: { name }, unitKills: [{ unitName: 'minion', count: minion }, { unitName: 'neutralMinion', count: monster }] });
assert.deepEqual(laneOrder(
  [p('Ezreal', 'b', 250), p('Rell', 's', 30), p('Vi', 'j', 20, 150), p('Jax', 't', 240), p('Azir', 'm', 260)],
  { t: [{ x: 1500, y: 9000 }], m: [{ x: 7000, y: 7200 }], b: [{ x: 11000, y: 1500 }] })?.map(p => p.character.name),
  ['Jax', 'Vi', 'Azir', 'Ezreal', 'Rell']);

// leaguepedia row -> 20 draft actions in pro order, Team1 = blue
const row: any = { startedAt: 'x', league: 'LPL', Team1: 'IG', Team2: 'JDG', Winner: '1', roles1: 'a,b,c,d,e' };
for (const t of [1, 2]) for (let i = 1; i <= 5; i++) { row[`Team${t}Ban${i}`] = `b${t}${i}`; row[`Team${t}Pick${i}`] = `p${t}${i}`; }
const lp = toState(row).games[0].draftActions.sort((a, b) => a.sequenceNumber - b.sequenceNumber);
assert.deepEqual(lp.map(a => a.sequenceNumber), ORDER.map((_, i) => i + 1));
assert.deepEqual(lp.map(a => (a.drafter.id === 'IG' ? 'blue' : 'red') + a.type), ORDER.map(o => o.side + o.kind));
assert.equal(lp[16].draftable.name, 'p24'); // seq 17 = red pick 4

// renamed teams merge into one entry
const merged = aggregate([
  { games: [{ teams: [{ id: 'g1', name: 'Gen.G Esports', won: true }, { id: 'x', name: 'X', won: false }], draftActions: [{ type: 'pick', drafter: { id: 'g1' }, draftable: { name: 'Azir' }, sequenceNumber: 7 }] }] },
  { games: [{ teams: [{ id: 'Gen.G', name: 'Gen.G', won: false }, { id: 'x', name: 'X', won: true }], draftActions: [{ type: 'pick', drafter: { id: 'Gen.G' }, draftable: { name: 'Azir' }, sequenceNumber: 7 }] }] },
]);
assert.equal(teamName('OKSavingsBank BRION'), 'HANJIN BRION');
assert.deepEqual(Object.keys(merged.teams).sort(), ['Gen.G', 'X']);
assert.deepEqual(merged.teams['Gen.G'].champs.azir, { picks: 2, wins: 1, bans: 0, early: 2 });

// flex pick: Varus is mostly bot, but with Ezreal (bot only) already picked it goes top
const rs = { ...merged, roles: { varus: [3, 0, 0, 10, 0], ezreal: [0, 0, 0, 20, 0], vi: [0, 15, 0, 0, 0] } };
assert.deepEqual(assignRoles(rs, ['varus']), [3]);
assert.deepEqual(assignRoles(rs, ['ezreal', 'varus', 'vi']), [3, 0, 1]);
{ // Worlds 2026, BLG: Galio + Cassiopeia. Everyone plays Cass mid, but BLG's Galio is mid-only and Viper plays Cass bot
  const st: any = { roles: { cassiopeia: [2, 0, 166, 8, 0], galio: [20, 0, 121, 0, 0] } };
  assert.deepEqual(assignRoles(st, ['galio', 'cassiopeia']), [0, 2]); // no team: Galio top, Cass mid
  const blg: any = { games: 50, champs: {}, pools: [{}, {}, { galio: [3, 2], cassiopeia: [8, 5] }, { cassiopeia: [1, 1] }, {}] };
  assert.deepEqual(assignRoles(st, ['galio', 'cassiopeia'], blg), [2, 3]); // with BLG's history: Galio mid, Cass bot
}

// lineup = most games per role over the last 10, so a one-off sub doesn't replace the starter
const lineup = (top: string, i: number) => ({ games: [{ startedAt: `2026-01-${10 + i}`, teams: [
  { id: 'a', name: 'A', won: true, lanePlayers: [top, 'J', 'M', 'B', 'S'] }, { id: 'z', name: 'Z', won: false }] }] });
const rost = aggregate(['Starter', 'Starter', 'Starter', 'Test1'].map(lineup));
assert.deepEqual(rost.teams.A.roster, ['Starter', 'J', 'M', 'B', 'S']);

// draft habits by side + phase, and same-team synergy
const habit = aggregate(['Azir', 'Azir', 'Orianna'].map((first, i) => ({ games: [{ startedAt: `2026-02-0${i + 1}`, teams: [
  { id: 'a', name: 'A', side: 'blue', won: i < 2 }, { id: 'z', name: 'Z', side: 'red', won: i === 2 }],
  draftActions: [
    { type: 'pick', drafter: { id: 'a' }, draftable: { name: first }, sequenceNumber: 7 },
    { type: 'pick', drafter: { id: 'a' }, draftable: { name: 'Vi' }, sequenceNumber: 10 },
    { type: 'pick', drafter: { id: 'z' }, draftable: { name: 'Jax' }, sequenceNumber: 8 },
  ] }] })));
assert.deepEqual(habit.teams.A.sideGames, [3, 0]);
assert.deepEqual(habit.teams.A.phases![0][1], { azir: 2, vi: 3, orianna: 1 });
assert.deepEqual(habit.teams.Z.phases![1][1], { jax: 3 });
// red side drafting first counts as draft position 0
const redFirst = aggregate([{ games: [{ teams: [{ id: 'a', name: 'A', side: 'blue', won: true }, { id: 'z', name: 'Z', side: 'red', won: false }],
  draftActions: [{ type: 'ban', drafter: { id: 'z' }, draftable: { name: 'Azir' }, sequenceNumber: 1 }] }] }]);
assert.deepEqual([redFirst.teams.Z.sideGames, redFirst.teams.A.sideGames], [[1, 0], [0, 1]]);
assert.deepEqual(redFirst.teams.Z.phases![0][0], { azir: 1 });
assert.deepEqual(predictNext(habit.teams.A, 0, 7, c => c === 'vi').map(p => [p.champ, p.share]), [['azir', 2 / 3], ['orianna', 1 / 3]]);
assert.deepEqual(habit.synergy!.azir.vi, [2, 2]);
assert.equal(habit.synergy!.orianna, undefined); // 1 game together: dropped as noise
assert.deepEqual(bestWith(habit, 'vi', 2).map(r => r.champ), ['azir']);
// lane-partner duos: learned per role pair, and weighed against the enemy laner
const lane = (won: boolean, me: string[], them: string[]) => ({ games: [{ teams: [
  { id: 'a', name: 'A', won, laneOrder: me }, { id: 'b', name: 'B', won: !won, laneOrder: them }] }] });
const duoSt = aggregate([
  ...[1, 2, 3, 4, 5, 6].map(() => lane(true, ['Jax', 'Vi', 'Azir', 'Xayah', 'Rakan'], ['Gwen', 'Sejuani', 'Orianna', 'Ezreal', 'Nautilus'])),
  lane(false, ['Jax', 'Vi', 'Azir', 'Xayah', 'Nautilus'], ['Gwen', 'Sejuani', 'Orianna', 'Ezreal', 'Rakan']),
  ...[1, 2, 3, 4, 5].map(() => lane(false, ['Jax', 'Vi', 'Azir', 'Xayah', 'Nautilus'], ['Gwen', 'Sejuani', 'Orianna', 'Ezreal', 'Alistar'])),
]);
assert.deepEqual(duoSt.duos!.xayah.rakan, [6, 6]);
assert.equal(duoSt.duos!.jax?.xayah, undefined); // top and bot are not lane partners
assert.deepEqual(duoSt.duos!.vi.azir, [12, 6]); // jungle-mid
const dp = duoPicks(duoSt, ['xayah'], [], () => false);
assert.deepEqual(dp.map(p => [p.champ, ROLES[p.role]]), [['rakan', 'Support']]); // Nautilus 0-4 with Xayah: no edge
assert.deepEqual(duoPicks(duoSt, ['xayah'], [], c => c === 'rakan'), []);
// counters: with no ally duo, Alistar shows as a counter to the enemy's Nautilus (3-0 in lane)
assert.deepEqual(duoPicks(duoSt, ['jax'], ['nautilus'], () => false).find(p => p.champ === 'alistar')?.vs, { champ: 'nautilus', n: 5, w: 5, e: (7 / 9 - 0.5) * Math.sqrt(5) });
// an established duo stays visible when countered, flagged (Ezreal+Karma 62-45 but 17-30 into Sivir)
const ctr = { roles: { karma: [0, 0, 0, 0, 9], bard: [0, 0, 0, 0, 9], ezreal: [0, 0, 0, 9, 0], sivir: [0, 0, 0, 9, 0] },
  duos: { ezreal: { karma: [107, 62] } }, lanes: { ezreal: { sivir: [47, 17] } } } as any;
const ez = duoPicks(ctr, ['karma'], ['bard', 'sivir'], () => false);
assert.deepEqual(ez.map(p => [p.champ, p.countered]), [['ezreal', true]]);
assert.ok(ez[0].score < 0);
// natural pairs: Milio comes with Lucian in 77% of Lucian games, whatever the win rate
const pr = { roles: { lucian: [0, 0, 0, 249, 0], milio: [0, 0, 0, 0, 201], nami: [0, 0, 0, 0, 203], jax: [200, 0, 0, 0, 0] },
  duos: { lucian: { milio: [192, 82], nami: [33, 16] } } } as any;
assert.deepEqual(partners(pr, ['lucian'], () => false).map(p => [p.champ, Math.round(p.share * 100)]), [['milio', 77]]); // Nami 13%: not a pair
assert.deepEqual(partners(pr, ['lucian', 'nami'], () => false), []); // support already filled
assert.deepEqual(partners(pr, ['jax'], () => false), []);

// meta bans from the recent window
{
  const ch = (picks: number, wins: number, bans: number) => ({ picks, wins, bans, early: 0 });
  const st: any = { global: { games: 100, champs: { old: ch(0, 0, 90) } }, recent: { games: 100, from: '', champs: {
    cass: ch(40, 30, 76), noc: ch(50, 28, 55), gone: ch(10, 5, 60), ren: ch(45, 27, 2), leona: ch(18, 13, 6), meh: ch(40, 20, 1) } } };
  assert.equal(metaFor(st, 'LCK', 'LCK'), st.recent); // no per-league data: overall recent
  st.recent.from = '2026-08-14';
  st.recentByLeague = { LCK: { games: 150, from: '2026-07-15', champs: {} }, LEC: { games: 150, from: '2026-04-08', champs: {} }, LCS: { games: 47, from: '2026-08-14', champs: {} } };
  assert.equal(metaFor(st, 'LCK', 'LCK'), st.recentByLeague.LCK);
  assert.equal(metaFor(st, 'LCS', 'LCS'), st.recent); // 47 games: too few, overall recent instead
  assert.equal(metaFor(st, 'LEC', 'LEC'), st.recent); // LEC data months old: overall recent instead
  assert.equal(metaFor(st, 'LCK', 'LPL'), st.recent); // cross-league: overall
  assert.deepEqual(metaBans(st.recent, c => c === 'gone').map(x => x.champ), ['cass', 'noc']);
}

{
  const ch = (picks: number, wins: number) => ({ picks, wins, bans: 0, early: 0 });
  const st: any = { roles: { a: [9, 0, 0, 0, 0], b: [9, 0, 0, 0, 0] }, lanes: { a: { b: [20, 16] } } };
  const meta: any = { games: 100, champs: { a: ch(40, 24), b: ch(40, 16) } };
  const good: any = { games: 50, champs: { x: ch(50, 35) } }, bad: any = { games: 50, champs: { x: ch(50, 15) } };
  assert.equal(draftOdds(st, meta, undefined, undefined, [], []).p, 0.5); // nothing known: coin flip
  const form = draftOdds(st, meta, good, bad, [], []).p;
  assert.equal(form, 0.5); // empty draft: team strength alone doesn't move it
  const draft = draftOdds(st, meta, good, bad, ['a'], ['b']);
  assert.ok(draft.p > form); // better champ + lane win pushes it further
  assert.equal(draft.parts[0].why, 'a vs b'); // biggest factor first
  assert.ok(draftOdds(st, meta, good, bad, ['b'], ['a']).p < form);
}

{
  const ch = (picks: number, wins: number, bans: number) => ({ picks, wins, bans, early: 0 });
  const st: any = { roles: { azir: [0, 0, 9, 0, 0], orianna: [0, 0, 9, 0, 0], vi: [0, 9, 0, 0, 0], xayah: [0, 0, 0, 9, 0], rakan: [0, 0, 0, 0, 9] }, duos: { xayah: { rakan: [8, 5] } } };
  const meta: any = { games: 100, champs: { azir: ch(30, 15, 40), orianna: ch(20, 10, 5), vi: ch(25, 12, 30), xayah: ch(10, 5, 2), rakan: ch(15, 7, 10) } };
  const x = (allies: string[]) => ({ pos: 0 as const, seq: 7, kind: 'pick' as const, allies, enemies: [] });
  assert.equal(rankNext(st, meta, x([]), () => false)[0].champ, 'azir'); // most present
  assert.equal(rankNext(st, meta, x(['azir']), () => false)[0].champ, 'vi'); // mid taken: no Orianna
  assert.equal(rankNext(st, meta, x(['xayah']), () => false)[0].champ, 'rakan'); // natural partner
}

console.log('all tests passed');
