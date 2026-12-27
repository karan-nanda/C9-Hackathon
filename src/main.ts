import './style.css';
import { ORDER, type Game, type Series, type Side, act, fearlessLocked, firstSide, newGame, order, newSeries, picks, teamOn, unavailable } from './draft.ts';
import { ROLES, type ChampStat, type Draft, type Stats, type TeamStats, withSeries, assignRoles, bestWith, draftOdds, duoPicks, key, partners, laneMatchups, mainRole, metaBans, metaFor, phaseOf, priority, rankNext } from './stats.ts';

type Champ = { name: string; img: string; splash: string; tags: string[] };
const DD = 'https://ddragon.leagueoflegends.com';
const SAVE = 'fearless-series-v1';
const HIST = 'fearless-history-v1'; // localStorage key for finished/archived series
const TURN = 30; // seconds, visual only: nothing auto-locks
const POOL = 6; // comfort champions shown per player
const TAGS = ['Fighter', 'Tank', 'Mage', 'Assassin', 'Marksman', 'Support'];
const app = document.querySelector<HTMLDivElement>('#app')!;

let series: Series = JSON.parse(localStorage.getItem(SAVE) ?? 'null') ?? newSeries(3, ['Cloud9 Kia', 'Team Liquid Alienware']);
// A series archived by "New series" (or swapped out by opening another one).
// `at` is when it was archived (ms since epoch), shown in the history list.
type Saved = { at: number; series: Series };
let history: Saved[] = JSON.parse(localStorage.getItem(HIST) ?? '[]');
let champs = new Map<string, Champ>();
let stats: Stats;
let search = '';
let tag = '';
let hideOut = false; // "Hide unavailable": drop series-locked and this-game banned/picked champions from the grid
let selected: string | null = null;
let focus: string | null = null; // last hovered champion, shown in the intel panel
let fresh = -1; // action index just locked: plays the lock-in animation once
let shownGame = -1; // replay the slide-in only when the game changes
let turnStart = Date.now();
// Replay of a real series from the tracker (?replay=<game 1 start>): Next plays the real action;
// hits counts how often it was among the model's Likely chips shown just before.
let replay: { real: (string | null)[][]; likely: string[]; hits: number; n: number } | null = null;
let moreOpen = false; // "+N" list of every recommendation, opens above the strip; closed on lock, undo, game switch, Escape

const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const pct = (w: number, g: number) => (g ? `${Math.round((w / g) * 100)}%` : '–');
const nameOf = (k: string) => champs.get(k)?.name ?? k;
const img = (k: string | null | undefined) => (k && champs.get(k) ? `<img src="${champs.get(k)!.img}" alt="${esc(nameOf(k))}">` : '');
// A recommendation candidate. `kind` is the action (class rec-<kind>: 'ban' red family, 'pick' neutral gold outline);
// `type` names why it's suggested (Ban their best, Squeeze, Likely ban/pick, Pairs well, Priority), so the meaning never rests on colour
// alone. `why` is the short one-line reason with its sample size (strip); `long` the full reason line (+N list);
// `group` the heading it's listed under in the +N list; `title` the tooltip (already escaped).
type Rec = { c: string; kind: 'ban' | 'pick'; type: string; group: string; why: string; long: string; title: string; squeeze?: boolean };
// One chip. Selected (.on) is the only gold-glow state, as in the grid.
const chip = (r: Rec, long = false) =>
  `<button class="rec rec-${r.kind}${r.squeeze ? ' squeeze' : ''}${r.c === selected ? ' on' : ''}" data-champ="${r.c}" title="${r.title}">
    ${img(r.c)}<span><i class="kind">${r.type}</i><b>${esc(nameOf(r.c))}</b><small>${long ? r.long : r.why}</small></span></button>`;
const STRIP = 3; // chips in the strip row: 3 is what fits with full labels ("Ban their best") next to Ban/Undo; the rest go in +N
const slots = (g: Game, side: Side, kind: 'ban' | 'pick') =>
  order(g).map((s, i) => [s, i] as const).filter(([s]) => s.side === side && s.kind === kind);

// The current meta for this series' teams (see metaFor) and a label for it.
function curMeta() {
  const [a, b] = series.teams.map(n => stats.teams[n]?.league);
  const m = metaFor(stats, a, b);
  const own = m !== stats.recent && m !== stats.global;
  return { m, label: m.from ? `${own ? `${a} ` : ''}since ${m.from.slice(0, 10)}` : 'all games' };
}

async function load() {
  const [ver] = await (await fetch(`${DD}/api/versions.json`)).json();
  const { data } = await (await fetch(`${DD}/cdn/${ver}/data/en_US/champion.json`)).json();
  champs = new Map(Object.values<any>(data)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(c => [key(c.name), {
      name: c.name,
      img: `${DD}/cdn/${ver}/img/champion/${c.image.full}`,
      splash: `${DD}/cdn/img/champion/centered/${c.id}_0.jpg`,
      tags: c.tags,
    }]));
  // Real GRID stats are local-only (gitignored, data license); fall back to the sample.
  const real = await fetch('grid-stats.json', { cache: 'no-cache' });
  stats = await (real.ok && real.headers.get('content-type')?.includes('json') ? real : await fetch('stats.json', { cache: 'no-cache' })).json();
  // Default matchup missing from this data (the public build has LCK + LPL only): use its two busiest teams.
  if (!series.games.some(gm => gm.actions.length) && !series.teams.some(t => stats.teams[t])) {
    const busiest = Object.entries(stats.teams).sort((a, b) => b[1].games - a[1].games).map(([t]) => t);
    if (busiest.length > 1) series = newSeries(series.bestOf, [busiest[0], busiest[1]]);
  }
  const rp = new URLSearchParams(location.search).get('replay');
  if (rp) {
    const all = withSeries(stats.drafts ?? []);
    const g1 = all.find(d => d.at === rp);
    if (g1) startReplay(all.filter(d => d.sid === g1.sid));
    window.history.replaceState(null, '', location.pathname); // a reload keeps the series, not a second import
  }
  render();
}

// A tracker series as a board series plus each game's real 20 actions in its draft order.
// Picks go by their recorded slot (1-10 across both teams). ponytail: a ban the data lacks (no
// ban / not recorded) shifts that side's later bans one step early; the tail becomes a skipped ban.
function startReplay(ds: Draft[]) {
  archive();
  const teams = [...ds[0].teams] as [string, string];
  series = newSeries(ds.length > 3 ? 5 : ds.length > 1 ? 3 : 1, teams);
  const real = ds.map((d, i) => {
    const g = series.games[i];
    g.blue = teams.indexOf(d.teams[0]) as 0 | 1;
    g.first = teams.indexOf(d.teams[d.first]) as 0 | 1;
    const bySlot: Record<number, string> = {};
    d.picks.forEach((ps, s) => ps.forEach((c, j) => { if (d.slot?.[s][j]) bySlot[d.slot[s][j]] = c; }));
    const n = { ban: [0, 0], pick: [0, 0] };
    let slot = 0;
    return order(g).map(st => {
      const s = st.side === 'blue' ? 0 : 1, k = n[st.kind][s]++;
      if (st.kind === 'ban') return d.bans[s][k] ?? null;
      return bySlot[++slot] ?? d.picks[s][k] ?? null;
    });
  });
  replay = { real, likely: [], hits: 0, n: 0 };
  selected = null; shownGame = -1; turnStart = Date.now();
}

function render() {
  localStorage.setItem(SAVE, JSON.stringify(series));
  localStorage.setItem(HIST, JSON.stringify(history)); // persist history on every render, like the series
  const g = series.games[series.current];
  const at = g.actions.length;
  const step = order(g)[at];
  const gone = unavailable(series);
  const locked = fearlessLocked(series);
  if (selected && gone.has(selected)) selected = null;
  const intro = shownGame !== series.current;
  shownGame = series.current;
  const shown = (i: number) => g.actions[i] ?? (i === at ? selected : null);
  const state = (i: number) => [i === at && 'active', i < at && 'done', i === fresh && 'fresh'].filter(Boolean).join(' ');

  const bans = (side: Side) => slots(g, side, 'ban')
    .map(([, i]) => `<div class="ban ${state(i)}">${img(shown(i))}</div>`).join('');

  const cards = (side: Side) => {
    // who plays each pick: fit the picks so far (incl. the previewed one) to roles, then to the lineup
    const roster = stats.teams[teamOn(series, g, side)]?.roster;
    const pickSlots = slots(g, side, 'pick');
    const filled = pickSlots.map(([, i]) => shown(i)).filter((c): c is string => !!c);
    const roles = assignRoles(stats, filled, stats.teams[teamOn(series, g, side)]); // picks fill slots in order, so filled is a prefix
    const free = [0, 1, 2, 3, 4].filter(r => !roles.includes(r)); // unpicked players, in role order
    // once the draft is done, show the picks in role order (top, jungle, mid, bot, support)
    const slotsShown = pickSlots.map((x, n) => [x, n] as const);
    if (!step) slotsShown.sort((a, b) => roles[a[1]] - roles[b[1]]);
    return `<h2>${esc(teamOn(series, g, side))}${roster ? `<small>${roster.map(esc).join(' · ')}</small>` : ''}</h2>` + slotsShown.map(([[s, i], n]) => {
    const c = shown(i);
    const role = c ? roles[n] : free[n - filled.length]; // index into ROLES
    const player = roster?.[role];
    const splash = i < at && c && champs.get(c) ? `--splash:url('${champs.get(c)!.splash}');` : '';
    return `<div class="card ${side} ${state(i)}" style="${splash}--n:${n}" ${i < at && c ? `data-champ="${c}"` : ''}>
      <div class="portrait">${img(c)}</div>
      <div class="info">${player ? `<span class="player">${esc(player)}</span>` : `<small>Pick ${s.n}</small>`}
        <b>${c ? esc(nameOf(c)) : i === at ? 'Picking…' : ''}</b><small>${ROLES[role] ?? ''}</small></div>
    </div>`;
  }).join('');
  };

  const prio = (team: string) => {
    const t = stats.teams[team];
    const rows = priority(t ?? meta, gone).map(p => `<li data-champ="${p.champ}" class="${p.champ === selected ? 'on' : ''}">${img(p.champ)}
      <b>${esc(nameOf(p.champ))}</b><span class="score">${p.score.toFixed(2)}</span>
      <small>${p.s.picks}P · ${p.s.bans}B · ${pct(p.s.wins, p.s.picks)} WR</small></li>`).join('');
    return `<div class="panel prio"><h3 class="display">${esc(team)}${t ? ` <small>${t.games} games</small>` : ' <em>no team data · meta</em>'}</h3><ol>${rows}</ol></div>`;
  };

  const teamSelect = (i: number) => {
    const opt = (n: string) => `<option ${n === series.teams[i] ? 'selected' : ''}>${esc(n)}</option>`;
    const byLeague: Record<string, string[]> = {};
    for (const [n, t] of Object.entries(stats.teams)) (byLeague[t.league ?? 'International'] ??= []).push(n);
    return `<select data-team="${i}" aria-label="Team ${i + 1}">
      ${stats.teams[series.teams[i]] ? '' : opt(series.teams[i])}
      ${Object.keys(byLeague).sort().map(l => `<optgroup label="${esc(l)}">${byLeague[l].sort((a, b) => a.localeCompare(b)).map(opt).join('')}</optgroup>`).join('')}
    </select>`;
  };

  // champions each earlier game used up, grouped by game
  const fearless = series.games.slice(0, series.current).map((gm, i) => {
    const row = (side: Side) => `<div class="frow ${side}"><small>${esc(teamOn(series, gm, side))}</small>
      <div>${picks(gm, side).map(c => `<span data-champ="${c}" title="${esc(nameOf(c))}">${img(c)}</span>`).join('') || '<em>no picks</em>'}</div></div>`;
    return `<div class="fgame"><h4>Game ${i + 1}</h4>${row('blue')}${row('red')}</div>`;
  }).join('');

  // Champion pools: for each role, the team's most-played champions there, credited to the
  // rostered player in that role. Struck out = used in an earlier game (Fearless, gone for
  // the series); dimmed = banned or picked in this game only. The bar = comfort picks left now.
  // Fearless depletion: this game's picks lock for the rest of the series, so after this game a
  // player keeps only comfort picks not used anywhere in the series so far.
  const usedAfter = new Set([...locked, ...picks(g)]);
  const nextGame = series.current < series.bestOf - 1;
  const pools = (side: Side) => {
    const team = teamOn(series, g, side);
    const t = stats.teams[team];
    const head = `<h3 class="display">${esc(team)} <small>comfort picks left</small></h3>`;
    if (!t?.pools) return `<div class="panel side pools">${head}<p class="empty">No role data for this team.</p></div>`;
    const lefts = ROLES.map((_, r) => comfort(t, r).filter(([c]) => !gone.has(c)).length);
    const thin = lefts.indexOf(Math.min(...lefts)); // the easiest player to squeeze out of comfort
    const rows = ROLES.map((role, r) => {
      const top = comfort(t, r);
      const left = lefts[r];
      const next = top.filter(([c]) => !usedAfter.has(c)).length;
      const frac = top.length ? left / top.length : 0;
      const icons = top.map(([c, [n, w]]) => {
        const why = locked.has(c) ? ' · used in an earlier game' : gone.has(c) ? ' · banned/picked this game' : '';
        return `<span data-champ="${c}" class="${locked.has(c) ? 'burned' : gone.has(c) ? 'out' : ''}"
          title="${esc(nameOf(c))} · ${n} game${n === 1 ? '' : 's'} · ${pct(w, n)} WR${why}">${img(c)}</span>`;
      }).join('');
      return `<li class="${r === thin && left < top.length ? 'thin' : ''}"><div class="who"><small>${role}</small><b>${esc(t.roster?.[r] ?? role)}</b>
        ${nextGame ? `<span class="next" title="Comfort picks left in game ${series.current + 2} once this game's picks lock">next ${next}</span>` : ''}<span>${left}/${top.length}</span></div>
        <div class="meter ${frac > 0.66 ? 'hi' : frac > 0.33 ? 'mid' : 'lo'}"><i style="width:${frac * 100}%"></i></div>
        <div class="icons">${icons || '<em>no games</em>'}</div></li>`;
    }).join('');
    return `<div class="panel side pools">${head}<ul>${rows}</ul></div>`;
  };

  // Ban suggestions (ban steps only): the enemy's strongest champions still available, by
  // their own record. Win rate is pulled toward 50% (+2 wins, +2 losses) so a 3-0 doesn't
  // outrank a 12-6, then weighted by sqrt(games). Champions for a role the enemy has
  // already filled this game are skipped: banning them would be wasted, and so are champions under
  // 10% presence in the last ~60 days (all leagues): out of the current meta, not worth a ban.
  const enemyOf = (side: Side): Side => (side === 'blue' ? 'red' : 'blue');
  const banRecs = (): Rec[] => {
    if (step?.kind !== 'ban') return [];
    const team = teamOn(series, g, enemyOf(step.side));
    const t = stats.teams[team];
    if (!t) return [];
    const filled = new Set(assignRoles(stats, picks(g, enemyOf(step.side)), stats.teams[teamOn(series, g, enemyOf(step.side))]));
    const now = stats.recent;
    const presence = (c: string) => now ? ((now.champs[c]?.picks ?? 0) + (now.champs[c]?.bans ?? 0)) / now.games : 1;
    return Object.entries(t.champs)
      .filter(([c, s]) => s.picks >= 3 && !gone.has(c) && champs.has(c) && !filled.has(teamRole(t, c)) && presence(c) >= 0.1)
      .map(([c, s]) => ({ c, s, wr: (s.wins + 2) / (s.picks + 4) }))
      .filter(x => x.wr > 0.5)
      .sort((a, b) => b.wr * Math.sqrt(b.s.picks) - a.wr * Math.sqrt(a.s.picks))
      .slice(0, 6)
      .map(({ c, s }) => ({ c, kind: 'ban', type: 'Ban their best', group: `Ban their best · vs ${esc(team)}`,
        why: `won ${s.wins} of ${s.picks}`, long: `they won ${s.wins} of ${s.picks} games with it`,
        title: `${esc(team)} picked ${esc(nameOf(c))} in ${s.picks} of ${t.games} games and won ${s.wins}; banned it ${s.bans}×${now ? `; ${pct(presence(c) * now.games, now.games)} presence in the last 60 days` : ''}` }));
  };

  // Fearless squeeze: enemy players (in roles still open) close to running out of comfort picks,
  // thinnest first; banning their best remaining one pushes them further out of their pool for the series.
  const squeezeRecs = (): Rec[] => {
    if (step?.kind !== 'ban') return [];
    const team = teamOn(series, g, enemyOf(step.side));
    const t = stats.teams[team];
    if (!t) return [];
    const filled = new Set(assignRoles(stats, picks(g, enemyOf(step.side)), stats.teams[teamOn(series, g, enemyOf(step.side))]));
    return ROLES.map((_, r) => ({ r, left: comfort(t, r).filter(([c]) => !gone.has(c)) }))
      .filter(x => !filled.has(x.r) && x.left.length && x.left.length <= 3)
      .sort((a, b) => a.left.length - b.left.length)
      .slice(0, 2)
      .map(({ r, left }) => {
        const [c, [n, w]] = left[0];
        const who = esc(t.roster?.[r] ?? ROLES[r]);
        const k = left.length - 1;
        return { c, kind: 'ban', type: 'Squeeze', squeeze: true, group: `Squeeze · vs ${esc(team)}`,
          why: `${who}: ${k} left`, long: `${who} → ${k} comfort pick${k === 1 ? '' : 's'} left`,
          title: `${who} has ${left.length} comfort pick${left.length === 1 ? '' : 's'} left in the series; ${esc(nameOf(c))} is their most played (${n} games, ${pct(w, n)} WR)` };
      });
  };

  // Meta bans (ban steps): from the recent window, so they follow the current patch,
  // and recomputed every render, so each ban moves the next one up. Skips roles the enemy filled.
  const { m: meta, label: recent } = curMeta();
  // Pick steps reuse it: a high-ban champion left open is a high-priority pick (skips your own filled roles).
  const banSkip = () => {
    const sd = step!.kind === 'pick' ? step!.side : enemyOf(step!.side);
    const filled = new Set(assignRoles(stats, picks(g, sd), stats.teams[teamOn(series, g, sd)]));
    return (c: string) => gone.has(c) || !champs.has(c) || filled.has(ROLES.indexOf(mainRole(stats, c)));
  };
  const metaRecs = (): Rec[] => !step ? [] : metaBans(meta, banSkip(), 4).map(({ champ: c, s, rate }) => ({
    c, kind: step.kind, type: step.kind === 'pick' ? 'Open meta pick' : 'Meta ban',
    group: step.kind === 'pick' ? `Open meta picks · usually banned · ${recent}` : `Meta bans · ${recent}`,
    why: `banned ${pct(s.bans, s.bans / rate)}`, long: `banned in ${pct(s.bans, s.bans / rate)} of recent games · ${pct(s.wins, s.picks)} WR`,
    title: `${esc(nameOf(c))}: banned ${s.bans}×, picked ${s.picks}× (won ${s.wins}) in ${Math.round(s.bans / rate)} games ${recent}` }));

  // Likely next action for the team on the clock: the rankNext model (stats.ts), backtested on
  // Worlds 2026: the real ban is in its top 3 45% of the time, the real pick 42%.
  // The chip's reason is the feature that adds most to the champion's score.
  const predict = (): Rec[] => {
    if (!step) return [];
    const team = teamOn(series, g, step.side), enemy = teamOn(series, g, enemyOf(step.side));
    const ban = step.kind === 'ban';
    const x = { team: stats.teams[team], enemy: stats.teams[enemy], pos: (step.side === firstSide(g) ? 0 : 1) as 0 | 1, seq: at + 1,
      kind: step.kind, allies: picks(g, step.side), enemies: picks(g, enemyOf(step.side)),
      // this team's bans in earlier games of the series: teams re-ban across a series
      again: series.games.slice(0, series.current).flatMap(pg => pg.actions.filter((c, i): c is string =>
        !!c && order(pg)[i].kind === 'ban' && teamOn(series, pg, order(pg)[i].side) === team)) };
    const share = (c: string, f: (s: ChampStat) => number) => pct(meta.champs[c] ? f(meta.champs[c]) : 0, meta.games);
    const reasons = (c: string) => [
      `${esc(team)}'s usual ${ban ? 'ban' : 'pick'} here`,
      `${esc(team)} ${ban ? 'bans' : 'picks'} it often`,
      `${ban ? 'banned' : 'picked'} in ${share(c, s => ban ? s.bans : s.picks)} of games lately`,
      `in ${share(c, s => s.picks + s.bans)} of drafts lately`,
      `${esc(enemy)} plays it`,
      `usual lane partner of ${ban ? 'their' : 'your'} pick`,
      `fills ${ban ? 'their' : 'your'} open role`,
      `a usual ${ban ? 'ban' : 'pick'} at this point of the draft`,
      `${esc(team)} banned it earlier in the series`,
      ban ? 'the usual answer to your pick' : `the usual answer to ${esc(enemy)}'s laner`,
    ];
    return rankNext(stats, meta, x, c => gone.has(c) || !champs.has(c), undefined, 4).map(p => {
      const top = p.f.reduce((b, v, i, a) => (i !== 6 && v > a[b] ? i : b), 0); // 'open role' is never the headline
      const all = reasons(p.champ);
      return { c: p.champ, kind: step.kind, type: `Likely ${step.kind}`, group: `Likely ${step.kind} · ${esc(team)} · prediction model`,
        why: all[top], long: all.filter((_, i) => p.f[i] > 0).join(' · '),
        title: `Prediction model (backtested on Worlds 2026: real ${step.kind} in its top 3 ${ban ? '45' : '42'}% of the time). ${esc(nameOf(p.champ))}: ${all.filter((_, i) => p.f[i] > 0).join('; ')}` };
    });
  };

  // Pick steps: lane-partner duos with the clock team's picks (bot+support, jungle+mid,
  // top+jungle), weighed against the enemy already in that role.
  // Natural pairs (Lucian+Milio): pick steps complete your own pair; ban steps deny the
  // enemy's, i.e. ban the usual partner of a champion they've already locked.
  const pairRecs = (deny: boolean): Rec[] => {
    if (!step || (step.kind === 'ban') !== deny) return [];
    const side = deny ? enemyOf(step.side) : step.side;
    const team = teamOn(series, g, side);
    return partners(stats, picks(g, side), c => gone.has(c) || !champs.has(c), 0.25, 4).map(p => {
      const share = `${Math.round(p.share * 100)}%`, rec = `${p.w}-${p.n - p.w} together`;
      return { c: p.champ, kind: step.kind, type: deny ? 'Deny pair' : `${ROLES[p.role]} pair`,
        group: deny ? `Deny pair · usual partners of ${esc(team)}'s picks` : 'Natural pairs · usual lane partners',
        why: `${esc(nameOf(p.with))}'s partner ${share}`, long: `with ${esc(nameOf(p.with))} in ${share} of its games · ${rec}`,
        title: `${esc(nameOf(p.champ))} was picked alongside ${esc(nameOf(p.with))} in ${p.n} games (${share} of ${esc(nameOf(p.with))}'s games), ${rec}` };
    });
  };

  const combos = (): Rec[] => {
    if (step?.kind !== 'pick') return [];
    const allies = picks(g, step.side), enemies = picks(g, enemyOf(step.side));
    if (!allies.length && !enemies.length) return [];
    const rec = (r: { champ: string; n: number; w: number }) => `${esc(nameOf(r.champ))} ${r.w}-${r.n - r.w}`;
    return duoPicks(stats, allies, enemies, c => gone.has(c) || !champs.has(c), 4).map(p => {
      const parts = [...p.duos.map(d => ({ e: d.e, t: `with ${rec(d)}` })), ...(p.vs ? [{ e: p.vs.e, t: `${p.vs.w * 2 >= p.vs.n ? 'beats' : 'loses to'} ${rec(p.vs)}` }] : [])]
        .sort((a, b) => b.e - a.e).map(x => x.t); // strongest reason first: it's the one on the chip
      const duo = p.duos.reduce((s, d) => s + d.e, 0) >= (p.vs?.e ?? -Infinity);
      return { c: p.champ, kind: 'pick', type: `${ROLES[p.role]} ${duo ? 'duo' : 'counter'}${p.countered ? ' · countered' : ''}`,
        group: 'Duos & counters · lane partners and lane matchups', why: parts[0], long: parts.join(' · '),
        title: `${esc(nameOf(p.champ))} (${ROLES[p.role]}): ${[...p.duos.map(d => `won ${d.w} of ${d.n} games with ${esc(nameOf(d.champ))}`),
          ...(p.vs ? [`won ${p.vs.w} of ${p.vs.n} in lane against ${esc(nameOf(p.vs.champ))}`] : [])].join('; ')}` };
    });
  };

  // Pick steps: the clock team's top priorities still available (meta priorities if the team
  // has no data), skipping roles already filled.
  const fallback = (): Rec[] => {
    if (step?.kind !== 'pick') return [];
    const team = teamOn(series, g, step.side);
    const t = stats.teams[team];
    const filled = new Set(assignRoles(stats, picks(g, step.side), t));
    const roleOf = (c: string) => (t?.pools ? teamRole(t, c) : ROLES.indexOf(mainRole(stats, c)));
    return priority(t ?? meta, gone, 60).filter(p => champs.has(p.champ) && !filled.has(roleOf(p.champ))).slice(0, 4)
      .map(p => ({ c: p.champ, kind: 'pick', type: 'Priority', group: t ? `${esc(team)} priority` : `Meta priority · no team data · ${recent}`,
        why: `${p.s.picks}P · ${pct(p.s.wins, p.s.picks)} WR`, long: `${p.s.picks}P · ${p.s.bans}B · ${pct(p.s.wins, p.s.picks)} WR`,
        title: `${t ? esc(team) : 'All teams'}: picked ${p.s.picks}, banned ${p.s.bans} in ${(t ?? meta).games} games; won ${p.s.wins} of ${p.s.picks}` }));
  };

  // The recommendation strip: every candidate, deduped by champion (the earlier kind is the
  // stronger reason and keeps the chip; the other reason goes into its tooltip), then one row:
  // the best of each kind in order (variety), then the next best of each kind by its own score.
  const strip = () => {
    // first bans: the meta leads; second bans: target the enemy's open roles first
    const kinds = !step ? [] : step.kind === 'pick' ? [metaRecs(), predict(), pairRecs(false), combos(), fallback()]
      : phaseOf(at + 1) === 0 ? [metaRecs(), banRecs(), squeezeRecs(), predict()]
      : [banRecs(), pairRecs(true), squeezeRecs(), metaRecs(), predict()];
    const seen = new Map<string, Rec>();
    const lists = kinds.map(list => list.filter(r => {
      const first = seen.get(r.c);
      if (first) first.title += ` · Also ${r.type}: ${r.title}`;
      else seen.set(r.c, r);
      return !first;
    }));
    const all = lists.flat();
    const row: Rec[] = [];
    for (let rank = 0; row.length < STRIP && lists.some(l => rank < l.length); rank++)
      for (const l of lists) if (l[rank] && row.length < STRIP) row.push(l[rank]);
    const shown = row.sort((a, b) => all.indexOf(a) - all.indexOf(b)); // grouped by kind in the row
    // The strip shows 3, 2 or 1 chips depending on the picker's width (container queries in style.css);
    // +N counts what isn't on the strip at each width, and the CSS shows the matching number.
    const left = (n: number) => all.length - Math.min(n, row.length);
    if (!left(1)) moreOpen = false;
    const groups = lists.filter(l => l.length).map(l => `<section><h4>${l[0].group}</h4><div>${l.map(r => chip(r, true)).join('')}</div></section>`).join('');
    const team = step ? teamOn(series, g, step.side) : '';
    if (replay) replay.likely = step ? predict().map(r => r.c) : [];
    const real = replay?.real[series.current];
    const next = !replay || !real ? '' : step && real[at] !== undefined
      ? `<button class="lockin display ${step.kind} next" data-act="next" title="Play the real ${step.kind} from this series">Next ▶</button>`
      : series.current + 1 < replay.real.length ? '<button class="lockin display next" data-act="next">Next game ▶</button>' : '';
    return `<div class="strip">
      <div class="who ${step?.side ?? ''}" title="${esc(team)}">${step ? `<small>${step.kind === 'ban' ? 'Ban' : 'Pick'} for</small><b>${esc(team)}</b>` : `<small>Draft complete</small><b>Game ${series.current + 1}</b>`}</div>
      <div class="row">${!step ? odds.why.map(x => `<span class="why ${x.side}" title="Biggest factors behind the draft win odds (points ≈ percentage points)">${x.text}</span>`).join('') : shown.length ? shown.map(r => chip(r)).join('')
        : '<p class="none">No suggestions: no data for this team</p>'}</div>
      ${left(1) ? `<button class="more${left(3) ? '' : ' no3'}${left(2) ? '' : ' no2'}" data-act="more" aria-expanded="${moreOpen}"
        title="All ${all.length} suggestions, grouped by reason">+<b class="m3">${left(3)}</b><b class="m2">${left(2)}</b><b class="m1">${left(1)}</b></button>` : ''}
      ${next}${step && !next ? `<button class="lockin display ${step.kind}" data-act="lock" ${selected ? '' : 'disabled'}>${step.kind === 'ban' ? 'Ban' : 'Lock In'}</button>` : ''}
      <div class="turnbtns">
        <button class="undo" data-act="undo" ${at ? '' : 'disabled'} title="Undo the last ban or pick">Undo</button>
        ${step?.kind === 'ban' ? '<button class="skip" data-act="skip" title="Skip this ban: no champion is banned">Skip ban</button>' : ''}
      </div>
      ${moreOpen ? `<div class="recs-all">${groups}</div>` : ''}
    </div>`;
  };

  // Saved-series list: one button per archived series (click = reopen it),
  // with a mini blue-vs-red pick strip for each game that was drafted.
  // `i` is the index into `history`, used by data-load / data-del.
  const hist = history.map((h, i) => {
    const done = h.series.games.filter(gm => gm.actions.length);
    return `<li><button class="hentry" data-load="${i}" title="Open this series (the current one is saved)">
      <b>${esc(h.series.teams[0])} vs ${esc(h.series.teams[1])}</b>
      <small>Bo${h.series.bestOf} · ${done.length} game${done.length === 1 ? '' : 's'} drafted · ${new Date(h.at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</small>
      ${done.map(gm => `<div class="hgame">${picks(gm, 'blue').map(img).join('')}<i>vs</i>${picks(gm, 'red').map(img).join('')}</div>`).join('')}
    </button><button class="hdel" data-del="${i}" aria-label="Delete this series" title="Delete">×</button></li>`;
  }).join('');

  // Draft win odds for blue, from the picks locked so far (50/50 before any pick); tooltip = biggest factors.
  const odds = (() => {
    const [bt, rt] = (['blue', 'red'] as const).map(sd => teamOn(series, g, sd));
    const { p, parts } = draftOdds(stats, meta, stats.teams[bt], stats.teams[rt], picks(g, 'blue'), picks(g, 'red'));
    const nm = (w: string) => w.replace(/[a-z0-9]+/g, c => champs.has(c) ? nameOf(c) : c);
    const top = parts.slice(0, 5).map(x => ({ side: x.e > 0 ? 'blue' : 'red', text: `${esc(x.e > 0 ? bt : rt)} +${Math.round(Math.abs(x.e) * 25)} · ${esc(nm(x.why))}` }));
    const b = Math.round(p * 100);
    return { why: top, bar: `<div class="odds" title="Draft win odds (rough estimate)\n${top.map(x => x.text).join('\n')}">
      <small>Draft odds (estimate)</small>
      <div><span class="tname blue">${esc(bt)}</span><b class="blue">${b}%</b><span class="track"><i style="width:${b}%"></i></span><b class="red">${100 - b}%</b><span class="tname red">${esc(rt)}</span></div>
    </div>` };
  })();

  // The draft order as a track: one column per step, blue slots on the top row and red on the
  // bottom, so the alternation and the double picks are visible. Squares = bans, circles = picks;
  // a slot shows its champion once done. Gaps split the four phases (bans 1-6, picks 1-6, bans 7-10, picks 7-10).
  const rail = order(g).map((s, i) => {
    const c = g.actions[i];
    const cls = ['slot', s.kind, s.side, i < at && 'done', i === at && 'now', i < at && !c && 'skipped'].filter(Boolean).join(' ');
    const col = i + 1 + [6, 12, 16].filter(x => i >= x).length;
    const tip = `Step ${i + 1}: ${teamOn(series, g, s.side)} ${s.kind} ${s.n}${i < at ? `, ${c ? nameOf(c) : 'skipped'}` : ''}`;
    return `<span class="${cls}" style="grid-area:${s.side === 'blue' ? 1 : 2} / ${col}" title="${esc(tip)}">${i < at && c ? `<img src="${champs.get(c)?.img ?? ''}" alt="">` : ''}</span>`;
  }).join('');

  // game tabs, in the Games panel at the bottom of the red column
  const games = series.games.map((gm, i) => `<button class="gtab ${i === series.current ? 'on' : ''}" data-game="${i}" ${i === series.current ? 'aria-current="true"' : ''}
    title="${esc(series.teams[gm.blue])} on blue${firstSide(gm) === 'red' ? ', red picks first' : ''}">Game ${i + 1}
    <small>${esc(series.teams[gm.blue])} blue${firstSide(gm) === 'red' ? ' · red 1st' : ''} · ${gm.actions.length}/20</small></button>`).join('');

  const scroll = app.querySelector('.grid')?.scrollTop ?? 0;
  const refocus = focusRef();
  const elapsed = (Date.now() - turnStart) / 1000;

  app.innerHTML = `
  <div class="top">
    <div class="banrow blue">${bans('blue')}</div>
    <div class="title">
      ${step ? `<h1 class="display turn ${step.side}">${esc(teamOn(series, g, step.side))} <span>· ${step.kind} ${step.n}</span></h1>
      <p class="sr-only">${step.side} side, ${step.side === firstSide(g) ? 'first' : 'second'} pick, ${step.kind} phase ${phaseOf(at + 1) < 2 ? 1 : 2}, step ${at + 1} of ${ORDER.length}</p>
      <div class="turnrow"><div class="rail" aria-hidden="true">${rail}</div><span id="clock">${Math.max(0, Math.ceil(TURN - elapsed))}</span></div>
      <div class="timer ${step.side}"><i style="animation-delay:-${elapsed}s"></i></div>` : `<h1 class="display">Draft Complete</h1>
      <div class="turnrow"><div class="rail" aria-hidden="true">${rail}</div></div><p>Game ${series.current + 1} locked in</p>`}
      ${odds.bar}
    </div>
    <div class="banrow red">${bans('red')}</div>
  </div>

  <div class="stage ${intro ? 'intro' : ''}">
    <section class="team">${cards('blue')}
      <!-- champions burned by Fearless for this game, with the saved series under it. Wide screens:
           the pair is pulled out into the empty margin left of the board (see .fstack in style.css); otherwise under the blue picks -->
      <div class="fstack">
        <div class="panel side fearless">
          <h3 class="display">Fearless locked <small>${locked.size} · ${champs.size - gone.size} available</small></h3>
          ${fearless || `<p class="empty">${series.current ? 'No picks in earlier games.' : 'Champions picked in earlier games of the series show up here, locked for both teams.'}</p>`}
        </div>
        <!-- archived series + reset everything -->
        <div class="panel side history">
          <h3 class="display">Saved series <small>${history.length}</small></h3>
          ${hist ? `<ul>${hist}</ul>` : '<p class="empty">Each series is saved here when you start a new one.</p>'}
          <button class="danger" data-act="wipe">Delete all series</button>
        </div>
      </div>
      ${pools('blue')}
    </section>
    <section class="picker">
      <div class="toolbar">
        ${TAGS.map(t => `<button class="tag ${t === tag ? 'on' : ''}" data-tag="${t}">${t}</button>`).join('')}
        <input id="search" class="search" placeholder="Search" value="${esc(search)}">
        <button class="tag hide ${hideOut ? 'on' : ''}" data-act="hide" aria-pressed="${hideOut}"
          title="Hide champions locked for the series (struck) and banned or picked this game (dimmed)">Hide unavailable</button>
      </div>
      <div class="grid">${[...champs].map(([k, c]) => `<button class="champ ${locked.has(k) ? 'locked' : ''} ${k === selected ? 'selected' : ''}"
        data-champ="${k}" data-tags="${c.tags.join(' ')}" ${gone.has(k) ? `disabled title="${esc(c.name)} · ${locked.has(k) ? 'used in an earlier game, gone for the series' : 'banned or picked this game'}"` : ''}>
        <img src="${c.img}" loading="lazy" alt=""><span>${esc(c.name)}</span></button>`).join('')}</div>
      ${strip() /* under the grid, where Lock In sits in the client: where people expect it */}
    </section>
    <section class="team">${cards('red')}
      ${pools('red')}
      <!-- right gap under red picks: the games of the series + side controls for the current game -->
      <div class="panel side series">
        <h3 class="display">Games <small>Bo${series.bestOf}</small></h3>
        <nav class="games" aria-label="Games in the series">${games}</nav>
        <div class="sidectl">
          <button data-act="swap" title="Swap which team is on blue side; first pick stays with its team">Swap sides</button>
          <button data-act="first" ${at ? 'disabled title="Undo to the start of the draft to change first pick"' : 'title="Give first pick to the other team; sides stay"'}>Swap first pick</button>
        </div>
      </div>
    </section>
    <!-- champion details: under the strip, in the space the side columns leave, so hovering shows it on screen -->
    <div id="intel" class="panel intel">${intel(focus ?? selected)}</div>
  </div>

  <div class="bar">
    ${replay ? `<span class="badge replay" title="Real bans and picks that were in the model's top 4 (the Likely chips, see +N) just before they happened">Replay · model's top 4 called ${replay.hits} of ${replay.n}${replay.n ? ` (${pct(replay.hits, replay.n)})` : ''}</span>
      <button data-act="endreplay" title="Stop the replay: keep the board, draft freely">End replay</button>` : ''}
    <span class="spacer"></span>
    ${teamSelect(0)} vs ${teamSelect(1)}
    <select data-bo aria-label="Best of">${[1, 3, 5].map(n => `<option value="${n}" ${n === series.bestOf ? 'selected' : ''}>Bo${n}</option>`).join('')}</select>
    <button data-act="reset">New series</button>
    <a class="prep-link" href="./prep.html" target="fearless-prep" title="Draft prep sheet: one row of cards per game, live from this series; export to Excel">Prep sheet ↗</a>
    <a class="prep-link" href="./drafts.html" target="fearless-drafts" title="Every pro draft in the data, by region: split, week, patch and opponent">Draft tracker ↗</a>
    ${stats.source !== 'sample'
      ? `<span class="badge" title="${stats.source === 'leaguepedia' ? 'Public build: LCK, LPL and Worlds drafts from Leaguepedia (lol.fandom.com, CC BY-SA 3.0). ' : ''}${stats.games} games from ${stats.from?.slice(0, 10) ?? '?'} to ${stats.to?.slice(0, 10) ?? '?'}">${(stats.sources ?? ['GRID']).map(esc).join(' + ')} · ${stats.games} games</span>`
      : `<span class="badge sample" title="Bundled sample stats, not real match data">Sample data · ${stats.games} games</span>`}
  </div>

  <div class="coach">
    ${prio(series.teams[0])}${prio(series.teams[1])}
  </div>`;

  app.querySelector('.grid')!.scrollTop = scroll;
  filter();
  restoreFocus(refocus);
}

// The whole app is re-rendered on every action, which would drop keyboard focus to <body>.
// Remember the focused control by what it is (tag, first class, data-* key), and focus its
// replacement afterwards. If it's gone or disabled (Lock In after a lock), keyboard users land in search.
const KEYS = ['champ', 'act', 'game', 'tag', 'team', 'bo', 'load', 'del'];
function focusRef() {
  const a = document.activeElement as HTMLElement | null;
  if (!a || a === document.body || !app.contains(a)) return null;
  if (a.id) return `#${a.id}`;
  const k = KEYS.find(k => a.dataset[k] !== undefined);
  return k ? `${a.tagName.toLowerCase()}${a.classList[0] ? `.${a.classList[0]}` : ''}[data-${k}="${a.dataset[k]}"]` : null;
}
function restoreFocus(ref: string | null) {
  if (!ref) return;
  const el = app.querySelector<HTMLButtonElement>(ref);
  if (el && !el.disabled && !el.hidden) el.focus({ preventScroll: true });
  else if (keyboard) app.querySelector<HTMLInputElement>('#search')?.focus({ preventScroll: true });
}

function filter() {
  const q = key(search);
  app.querySelectorAll<HTMLButtonElement>('.grid .champ').forEach(b =>
    (b.hidden = !b.dataset.champ!.includes(q) || (!!tag && !b.dataset.tags!.split(' ').includes(tag)) || (hideOut && b.disabled)));
}

function lock(c: string | null) {
  const i = series.games[series.current].actions.length;
  if (!act(series, c)) return;
  fresh = i;
  selected = null;
  moreOpen = false;
  turnStart = Date.now();
  const searched = !!search;
  search = ''; // the last search is spent: clear it so the next champion can be typed straight away
  render();
  fresh = -1;
  if (searched) app.querySelector<HTMLInputElement>('#search')?.focus();
}

// Champion intel: rates, lane counters, and record vs the enemy's current picks.
function intel(k: string | null) {
  if (!k) return '<p class="hint">Hover or select a champion to see pick/ban rates and lane counters.</p>';
  const g = series.games[series.current];
  const mySide = order(g)[g.actions.length]?.side ?? 'blue';
  const enemy = picks(g, mySide === 'blue' ? 'red' : 'blue');
  const allies = picks(g, mySide).filter(c => c !== k);
  const { m, label } = curMeta(); // rates from the current meta (last ~60 days), season totals below
  const s = m.champs[k], n = m.games, season = stats.global.champs[k];
  const { counteredBy, strongInto } = laneMatchups(stats, k);
  const row = (c: string, w: number, games: number) => `<li data-champ="${c}">${img(c)}<span>${esc(nameOf(c))}</span>
    <b>${pct(w, games)}</b><small>${w}-${games - w}</small></li>`;
  const list = (title: string, rows: string[]) => `<section><h4>${title}</h4><ul>${rows.join('') || '<li class="hint">Not enough games</li>'}</ul></section>`;
  // wide and short (it sits under the strip): name + rate tiles in one row, then the lists side by side
  return `<div class="itop"><header>${img(k)}<div><h3 class="display">${esc(nameOf(k))}</h3><small>${mainRole(stats, k) || 'No role data'}</small></div></header>
    <div class="tiles">
      <div><b>${s ? pct(s.picks, n) : '–'}</b><small>Pick rate</small></div>
      <div><b>${s ? pct(s.bans, n) : '–'}</b><small>Ban rate</small></div>
      <div><b>${s ? pct(s.picks + s.bans, n) : '–'}</b><small>Presence</small></div>
      <div><b>${s ? pct(s.wins, s.picks) : '–'}</b><small>Win rate · ${s?.picks ?? 0}g</small></div>
    </div></div>
    <p class="hint">${label} · ${n} games${season ? ` · season: ${pct(season.picks + season.bans, stats.games)} presence, ${pct(season.wins, season.picks)} WR in ${season.picks}g` : ''}</p>
    <div class="lists">${list(`Countered by (lane) · their WR`, counteredBy.map(r => row(r.champ, r.n - r.w, r.n)))}
    ${list(`Strong into (lane) · ${esc(nameOf(k))} WR`, strongInto.map(r => row(r.champ, r.w, r.n)))}
    ${list(`Best lane partners · WR together`, bestWith(stats, k).map(r => row(r.champ, r.w, r.n)))}
    ${allies.length ? list(`With ${mySide} picks · WR together`, allies.map(b => {
      const [games, w] = stats.synergy?.[k]?.[b] ?? [0, 0];
      return row(b, w, games);
    })) : ''}
    ${enemy.length ? list(`vs ${mySide === 'blue' ? 'red' : 'blue'} picks · ${esc(nameOf(k))} WR`, enemy.map(b => {
      const [games, w] = stats.matchups[k]?.[b] ?? [0, 0];
      return row(b, w, games);
    })) : ''}</div>`;
}

app.addEventListener('click', e => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-champ],[data-act],[data-game],[data-tag],[data-load],[data-del]');
  // a click anywhere outside the strip closes the +N list (Hide unavailable re-renders nothing, so it leaves it alone)
  if (!el) { if (moreOpen) { moreOpen = false; render(); } return; }
  if ((el as HTMLButtonElement).disabled) return;
  const g = series.games[series.current];
  const d = el.dataset;
  if (!el.closest('.strip') && d.act !== 'hide') moreOpen = false;
  if (d.champ) { focus = d.champ; if (!unavailable(series).has(d.champ)) selected = d.champ; }
  else if (d.tag) tag = tag === d.tag ? '' : d.tag;
  else if (d.game) { series.current = +d.game; selected = null; turnStart = Date.now(); }
  else if (d.act === 'hide') { // grid-only change: no re-render, keeps scroll and focus
    hideOut = !hideOut;
    el.classList.toggle('on', hideOut);
    el.setAttribute('aria-pressed', String(hideOut));
    return filter();
  }
  else if (d.act === 'more') moreOpen = !moreOpen;
  else if (d.act === 'lock') return lock(selected);
  else if (d.act === 'next' && replay) {
    const c = replay.real[series.current]?.[g.actions.length];
    if (c !== undefined && order(g)[g.actions.length]) {
      if (c) { replay.n++; if (replay.likely.includes(c)) replay.hits++; }
      return lock(c && !unavailable(series).has(c) ? c : null); // null: a skipped ban
    }
    series.current++; selected = null; turnStart = Date.now();
  }
  else if (d.act === 'endreplay') replay = null;
  else if (d.act === 'skip') return lock(null);
  else if (d.act === 'undo') { g.actions.pop(); selected = null; moreOpen = false; turnStart = Date.now(); }
  else if (d.act === 'swap') { g.first ??= g.blue; g.blue = (1 - g.blue) as 0 | 1; }
  else if (d.act === 'first') g.first = (1 - (g.first ?? g.blue)) as 0 | 1;
  else if (d.act === 'reset') {
    if (!confirm('Save this series and start a new one?')) return;
    archive();
    replay = null;
    series = newSeries(series.bestOf, series.teams);
    selected = null; shownGame = -1; turnStart = Date.now();
  }
  else if (d.load) {
    // swap: the current series goes into history, the chosen one becomes current
    const [h] = history.splice(+d.load, 1);
    archive();
    series = h.series;
    replay = null;
    selected = null; shownGame = -1; turnStart = Date.now();
  }
  // remove one saved series (the current series is untouched)
  else if (d.del) {
    if (!confirm('Delete this saved series?')) return;
    history.splice(+d.del, 1);
  }
  // full reset: drop every saved series and the current one
  else if (d.act === 'wipe') {
    if (!confirm('Delete ALL saved series and the current one, and start over?')) return;
    history = [];
    replay = null;
    series = newSeries(series.bestOf, series.teams);
    selected = null; shownGame = -1; turnStart = Date.now();
  }
  render();
});

// A player's comfort pool: the team's most-played champions in role r (most games, then wins),
// ignoring one-off picks when there are enough regulars.
function comfort(t: TeamStats, r: number) {
  const all = Object.entries(t.pools?.[r] ?? {}).filter(([c]) => champs.has(c))
    .sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1]);
  const regular = all.filter(([, [n]]) => n >= 2);
  return (regular.length >= 3 ? regular : all).slice(0, POOL);
}

// The role a team plays champion c in most (index into ROLES), -1 if unknown.
function teamRole(t: TeamStats, c: string) {
  let best = -1, most = 0;
  t.pools?.forEach((p, r) => { if ((p[c]?.[0] ?? 0) > most) { most = p[c][0]; best = r; } });
  return best;
}

// keep a series only if something was drafted in it; newest first
function archive() {
  if (series.games.some(g => g.actions.length)) history.unshift({ at: Date.now(), series });
}

app.addEventListener('dblclick', e => {
  const k = (e.target as HTMLElement).closest<HTMLElement>('.grid [data-champ]')?.dataset.champ;
  if (k) lock(k);
});

// Keyboard or pointer: restoring focus after a re-render only falls back to the search box for keyboard users.
let keyboard = false;
document.addEventListener('pointerdown', () => { keyboard = false; });
document.addEventListener('keydown', e => {
  keyboard = true;
  const t = e.target as HTMLElement;
  // Enter on a control does that control's job. It locks the selection only when nothing is focused,
  // or on the selected grid champion itself (Enter selects, Enter again locks).
  if (e.key === 'Enter' && selected && (t.closest<HTMLElement>('.grid .champ')?.dataset.champ === selected || !t.closest('button,a,input,select,textarea'))) {
    e.preventDefault();
    lock(selected);
  }
  else if (e.key === 'Escape' && moreOpen) { moreOpen = false; render(); }
});

app.addEventListener('change', e => {
  const t = e.target as HTMLInputElement;
  if (t.dataset.team) series.teams[+t.dataset.team] = t.value.trim();
  else if ('bo' in t.dataset) {
    const bo = +t.value;
    // a shorter series drops games: confirm, and keep a copy of the full series in Saved series
    const lost = series.games.slice(bo).filter(gm => gm.actions.length).length;
    if (lost) {
      if (!confirm(`Bo${bo} removes ${lost} drafted game${lost === 1 ? '' : 's'}. The full series is kept in Saved series. Continue?`)) { t.value = String(series.bestOf); return; }
      history.unshift({ at: Date.now(), series: JSON.parse(JSON.stringify(series)) });
    }
    series.bestOf = bo;
    series.games = Array.from({ length: series.bestOf }, (_, i) => series.games[i] ?? newGame(i));
    series.current = Math.min(series.current, series.bestOf - 1);
  } else return;
  render();
});

app.addEventListener('input', e => {
  if ((e.target as HTMLElement).id !== 'search') return;
  search = (e.target as HTMLInputElement).value;
  filter();
});

app.addEventListener('mouseover', e => {
  const t = e.target as HTMLElement;
  const k = t.closest<HTMLElement>('[data-champ]')?.dataset.champ;
  if (!k || k === focus || t.closest('#intel')) return; // don't let the panel replace itself
  focus = k;
  app.querySelector('#intel')!.innerHTML = intel(k);
});

setInterval(() => {
  const el = document.getElementById('clock');
  if (!el) return;
  const left = Math.max(0, Math.ceil(TURN - (Date.now() - turnStart) / 1000));
  el.textContent = String(left);
  el.classList.toggle('low', left <= 5);
}, 250);

load().catch(err => (app.textContent = `Failed to load: ${err}`));
