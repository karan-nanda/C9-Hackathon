import assert from 'node:assert/strict';
import { ORDER, act, newSeries, picks, unavailable } from '../src/draft.ts';
import { priority } from '../src/stats.ts';
import { aggregate } from './ingest-grid.ts';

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
s.current = 1;
assert.equal(act(s, 'p1'), false); // fearless locked
assert.equal(act(s, 'b2'), true); // banned last game, fine
assert.equal(act(s, 'b2'), false); // already used this game
for (let i = 0; i < 5; i++) act(s, null);
assert.equal(act(s, null), false); // can't skip a pick
assert.equal(unavailable(s).size, 11);

// GRID aggregation
const stats = aggregate([{ games: [{
  teams: [{ id: '1', name: 'C9', won: true }, { id: '2', name: 'TL', won: false }],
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

console.log('all tests passed');
