// Draft tracker: every pro draft in the stats, by region, then split › week, patch or opponent.
// Read-only view over stats.drafts (built by scripts/ingest-grid.ts).
import './style.css';
import './prep.css';
import { type Champ, loadChamps } from './champs.ts';
import { type Draft, type SeriesGame, type Stats, withSeries } from './stats.ts';

type View = { region: string; split: string; patch: string; team: string; opp: string; group: 'week' | 'patch' | 'opp' };
const KEY = 'fearless-tracker-v1';
const app = document.querySelector<HTMLDivElement>('#app')!;
let champs = new Map<string, Champ>();
type Game = SeriesGame;
let drafts: Game[] = [];
let rosters: Record<string, string[]> = {}; // team -> current lineup, top..support
let view: View = { region: '', split: '', patch: '', team: '', opp: '', group: 'week', ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };

const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const uniq = <T,>(xs: T[]) => [...new Set(xs)];
const regionName = (l: string) => (l === 'Worlds' ? 'International' : l);
const icon = (k: string) => {
  const c = champs.get(k);
  return c ? `<img src="${c.img}" alt="${esc(c.name)}" title="${esc(c.name)}" loading="lazy">` : `<i title="${esc(k)}">${esc(k.slice(0, 3))}</i>`;
};
const select = (name: keyof View, all: string, opts: string[], label = (o: string) => o, allValue = '') =>
  `<select data-v="${name}" aria-label="${name}"><option value="${allValue}">${all}</option>${opts.map(o =>
    `<option value="${esc(o)}" ${o === view[name] ? 'selected' : ''}>${esc(label(o))}</option>`).join('')}</select>`;

const ROLES = ['Top', 'Jungle', 'Mid', 'Bot', 'Support'];
const wl = (w: number, n: number) => `${w}-${n - w}`;

// Scouting report on one team over the drafts shown: each player's comfort picks (by role, with the
// current lineup's names), what opponents ban against them, and their record by side and game number.
function scout(ds: Game[], team: string) {
  const mine = ds.map(d => ({ d, s: (d.teams[0] === team ? 0 : 1) as 0 | 1 }));
  const won = (x: { d: Draft; s: 0 | 1 }) => x.d.win === x.s;
  if (!mine.length) return '';
  const top = (m: Record<string, [number, number]>, k: number) => Object.entries(m).sort((a, b) => b[1][0] - a[1][0]).slice(0, k);
  const li = (k: string, v: string) => `<li>${icon(k)}<span>${esc(champs.get(k)?.name ?? k)}</span><b>${v}</b></li>`;
  // comfort: picks[s] is in role order when roles are known (all but a couple of games)
  const pools = ROLES.map((_, r) => {
    const m: Record<string, [number, number]> = {};
    for (const x of mine) { const c = x.d.picks[x.s][r]; if (!c) continue; const e = (m[c] ??= [0, 0]); e[0]++; if (won(x)) e[1]++; }
    return m;
  });
  const vsBans: Record<string, [number, number]> = {};
  for (const x of mine) for (const c of x.d.bans[1 - x.s]) (vsBans[c] ??= [0, 0])[0]++;
  // record lines: [label, wins, games]
  const rec = (label: string, xs: typeof mine) => [label, xs.filter(won).length, xs.length] as const;
  const bySeries = new Map<number, typeof mine>();
  for (const x of mine) bySeries.set(x.d.sid, [...(bySeries.get(x.d.sid) ?? []), x]);
  const after = (lost: boolean) => [...bySeries.values()].flatMap(xs => xs.filter((x, i) => i > 0 && won(xs[i - 1]) !== lost));
  const games = Math.max(...mine.map(x => x.d.game));
  const records = [rec('Overall', mine), rec('Blue side', mine.filter(x => x.s === 0)), rec('Red side', mine.filter(x => x.s === 1)),
    ...Array.from({ length: Math.min(games, 5) }, (_, i) => rec(`Game ${i + 1}`, mine.filter(x => x.d.game === i + 1))),
    rec('After a win', after(false)), rec('After a loss', after(true))].filter(r => r[2]);
  const roster = rosters[team] ?? [];
  return `<section class="t-scout"><h2 class="display">Scouting report · ${esc(team)} <small>${mine.length} games, ${bySeries.size} series</small>
    <button class="btn" data-act="print">Print</button></h2><div class="t-cards">
    ${pools.map((m, r) => `<div class="t-card"><h3>${ROLES[r]}${roster[r] ? ` · <span class="t-player">${esc(roster[r])}</span>` : ''}</h3>
      <ol>${top(m, 5).map(([c, [n, w]]) => li(c, `${n} · ${wl(w, n)}`)).join('')}</ol></div>`).join('')}
    <div class="t-card" title="What opponents ban against them: share of their games"><h3>Banned against them</h3>
      <ol>${top(vsBans, 5).map(([c, [n]]) => li(c, `${Math.round((100 * n) / mine.length)}%`)).join('')}</ol></div>
    <div class="t-card" title="Game number in the series; after a win / loss = the next game of the same series"><h3>Record</h3>
      <ol>${records.map(([l, w, n]) => `<li><span>${l}</span><b>${wl(w, n)}</b><small>${Math.round((100 * w) / n)}%</small></li>`).join('')}</ol></div>
  </div></section>`;
}

// Patch-stats overview over the drafts shown (layout idea from drafter.lol's stats page; numbers
// are ours, from pro games). With a team picked, only that team's own picks and bans count.
function overview(ds: Draft[], team: string) {
  const n = ds.length;
  if (n < 5) return '';
  type C = { picks: number; bans: number; wins: number; slot: number; slots: number };
  const cs: Record<string, C> = {};
  const duos: Record<string, number> = {};
  const byPatch: Record<string, { n: number; seen: Record<string, number> }> = {};
  for (const d of ds) {
    const bp = (byPatch[d.patch] ??= { n: 0, seen: {} });
    bp.n++;
    for (const s of [0, 1] as const) {
      if (team && d.teams[s] !== team) continue;
      const c = (k: string) => (cs[k] ??= { picks: 0, bans: 0, wins: 0, slot: 0, slots: 0 });
      d.bans[s].forEach(k => { c(k).bans++; bp.seen[k] = (bp.seen[k] ?? 0) + 1; });
      d.picks[s].forEach((k, i) => {
        const x = c(k);
        x.picks++; if (d.win === s) x.wins++;
        if (d.slot?.[s][i]) { x.slot += d.slot[s][i]; x.slots++; }
        bp.seen[k] = (bp.seen[k] ?? 0) + 1;
        d.picks[s].slice(i + 1).forEach(j => { const kk = [k, j].sort().join('+'); duos[kk] = (duos[kk] ?? 0) + 1; });
      });
    }
  }
  const all = Object.entries(cs);
  const pct = (x: number, of = n) => `${Math.round((100 * x) / of)}%`;
  const top = (xs: [string, C][], f: (c: C) => number, val: (c: C) => string, k = 5) =>
    [...xs].sort((a, b) => f(b[1]) - f(a[1])).slice(0, k).map(([c, x]) => [c, val(x)] as [string, string]);
  // average pick slot, among champions picked often enough to mean something
  const regular = all.filter(([, c]) => c.slots >= Math.max(3, n * 0.05));
  const avg = (c: C) => c.slot / c.slots;
  // movers: presence on the newest patch vs the one before (each with 10+ games)
  const ps = Object.keys(byPatch).sort().filter(p => byPatch[p].n >= 10);
  const [prev, cur] = ps.slice(-2).map(p => byPatch[p]);
  const moves = cur && prev ? Object.keys({ ...cur.seen, ...prev.seen }).map(k =>
    [k, (cur.seen[k] ?? 0) / cur.n - (prev.seen[k] ?? 0) / prev.n] as [string, number]) : [];
  const mv = (sign: 1 | -1) => moves.filter(m => m[1] * sign > 0).sort((a, b) => (b[1] - a[1]) * sign).slice(0, 5)
    .map(([k, d]) => [k, `${d > 0 ? '+' : ''}${Math.round(d * 100)} pp`] as [string, string]);
  const card = (title: string, tip: string, rows: [string, string][]) => rows.length ? `<div class="t-card" title="${tip}"><h3>${title}</h3><ol>${rows.map(([k, v]) =>
    `<li>${k.split('+').map(icon).join('')}<span>${esc(k.split('+').map(c => champs.get(c)?.name ?? c).join(' + '))}</span><b>${v}</b></li>`).join('')}</ol></div>` : '';
  const movers = ps.length >= 2 ? `patch ${ps.at(-2)} → ${ps.at(-1)}` : '';
  return `<details class="t-over" open><summary class="display">Overview <small>${n} games${team ? ` · ${esc(team)}'s picks and bans` : ''}</small></summary><div class="t-cards">
    ${card('Most contested', 'Presence: share of games picked or banned', top(all, c => c.picks + c.bans, c => pct(c.picks + c.bans)))}
    ${card('Most picked', 'Pick rate · win rate when picked', top(all, c => c.picks, c => `${pct(c.picks)} · ${pct(c.wins, c.picks)} WR`))}
    ${card('Most banned', 'Ban rate', top(all, c => c.bans, c => pct(c.bans)))}
    ${card('Priority picks', 'Earliest average pick slot (1-10 across both teams)', top(regular, c => -avg(c), c => `pick ${avg(c).toFixed(1)}`))}
    ${card('Saved for last', 'Latest average pick slot: counter picks and flex picks held back', top(regular, avg, c => `pick ${avg(c).toFixed(1)}`))}
    ${movers ? card(`Rising <small>${movers}</small>`, 'Presence change between the two newest patches (10+ games each)', mv(1)) : ''}
    ${movers ? card(`Falling <small>${movers}</small>`, 'Presence change between the two newest patches (10+ games each)', mv(-1)) : ''}
    ${card('Common duos', 'Picked on the same team: share of games', Object.entries(duos).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, x]) => [k, pct(x)]))}
  </div></details>`;
}

function render() {
  localStorage.setItem(KEY, JSON.stringify(view));
  // regions by game count, International last
  const counts: Record<string, number> = {};
  for (const d of drafts) counts[d.league] = (counts[d.league] ?? 0) + 1;
  const regions = Object.keys(counts).sort((a, b) => Number(a === 'Worlds') - Number(b === 'Worlds') || counts[b] - counts[a]);
  if (!regions.includes(view.region)) view = { ...view, region: regions[0] ?? '', split: '', patch: '', team: '', opp: '' };

  const inRegion = drafts.filter(d => d.league === view.region);
  const splits = uniq(inRegion.map(d => d.split)).reverse(); // newest first
  if (view.split !== 'all' && !splits.includes(view.split)) view.split = splits[0] ?? 'all'; // default: the newest split
  const inSplit = inRegion.filter(d => view.split === 'all' || d.split === view.split);
  const patches = uniq(inSplit.map(d => d.patch)).sort().reverse();
  if (view.patch && !patches.includes(view.patch)) view.patch = '';
  const teams = uniq(inSplit.flatMap(d => d.teams)).sort((a, b) => a.localeCompare(b));
  if (view.team && !teams.includes(view.team)) view.team = view.opp = '';
  const has = (d: Draft, t: string) => d.teams.includes(t);
  const opps = view.team ? uniq(inSplit.filter(d => has(d, view.team)).map(d => d.teams.find(t => t !== view.team)!)).sort() : [];
  if (view.opp && !opps.includes(view.opp)) view.opp = '';
  const group = view.group === 'opp' && !view.team ? 'week' : view.group;

  const shown = inSplit.filter(d => (!view.patch || d.patch === view.patch) && (!view.team || has(d, view.team)) && (!view.opp || has(d, view.opp)));
  // series, newest first, games in order; each series goes in its game 1's group
  const series = new Map<number, Game[]>();
  for (const d of shown) series.set(d.sid, [...(series.get(d.sid) ?? []), d]);
  const groups = new Map<string, Game[][]>();
  for (const ss of [...series.values()].reverse()) {
    const d = ss[0];
    const g = group === 'patch' ? `Patch ${d.patch}` : group === 'opp' ? `vs ${d.teams.find(t => t !== view.team)}` : `${d.split} · Week ${d.week}`;
    groups.set(g, [...(groups.get(g) ?? []), ss]);
  }
  const record = (ds: Draft[]) => {
    if (!view.team) return `${ds.length} game${ds.length === 1 ? '' : 's'}`;
    const w = ds.filter(d => d.teams[d.win] === view.team).length;
    return `${w}-${ds.length - w}`;
  };
  // series header: the two teams as of game 1, with games won
  const head = (ss: Game[]) => {
    const [a, b] = ss[0].teams;
    const won = (t: string) => ss.filter(d => d.teams[d.win] === t).length;
    const name = (t: string) => `<b class="${won(t) > won(t === a ? b : a) ? 'won' : ''} ${t === view.team ? 'me' : ''}">${esc(t)}</b>`;
    return `<tr class="t-series"><td colspan="6">${name(a)} <span class="t-score">${won(a)} – ${won(b)}</span> ${name(b)}
      <small>${ss[0].at.slice(0, 10)} · ${esc(uniq(ss.map(d => d.patch)).join(', '))}</small>
      <a class="t-replay" href="./index.html?replay=${encodeURIComponent(drafts[ss[0].sid].at)}" target="fearless-board"
        title="Open this series on the draft board and step through the real draft, with the model's predictions">Replay ▶</a></td></tr>`;
  };
  const row = (d: Game) => {
    const team = (s: 0 | 1) => `<b class="${s ? 'red' : 'blue'} ${d.win === s ? 'won' : ''} ${d.teams[s] === view.team ? 'me' : ''}"
      >${d.first === s ? '<small title="First pick">1st</small>' : ''}${esc(d.teams[s])}</b>`;
    return `<tr>
      <td class="t-date">G${d.game}</td>
      <td class="t-bans">${d.bans[0].map(icon).join('')}</td>
      <td class="t-picks blue">${d.picks[0].map(icon).join('')}</td>
      <td class="t-teams">${team(0)}<span>vs</span>${team(1)}</td>
      <td class="t-picks red">${d.picks[1].map(icon).join('')}</td>
      <td class="t-bans red">${d.bans[1].map(icon).join('')}</td>
    </tr>`;
  };

  app.innerHTML = `
  <header class="prep-top">
    <div><h1 class="display">Draft Tracker</h1>
      <p>Every pro draft in the data, by region · picks shown top → support · <b class="won-key">gold</b> = winner, 1st = first pick</p></div>
    <span class="p-spacer"></span>
    <a class="btn" href="./index.html">← Draft board</a>
  </header>
  <nav class="t-regions">${regions.map(r => `<button class="tag ${r === view.region ? 'on' : ''}" data-region="${esc(r)}">${esc(regionName(r))} <small>${counts[r]}</small></button>`).join('')}</nav>
  <div class="t-filters">
    ${select('split', 'All splits', splits, s => s, 'all')}
    ${select('patch', 'All patches', patches, p => `Patch ${p}`)}
    ${select('team', 'All teams', teams)}
    ${view.team ? select('opp', 'All opponents', opps, o => `vs ${o}`) : ''}
    <label>Group by <select data-v="group">${(['week', 'patch', 'opp'] as const).map(g => `<option value="${g}" ${g === group ? 'selected' : ''}
      ${g === 'opp' && !view.team ? 'disabled' : ''}>${{ week: 'Split · week', patch: 'Patch', opp: 'Opponent (pick a team)' }[g]}</option>`).join('')}</select></label>
    <span class="t-count">${record(shown)}${view.team ? ` · ${esc(view.team)}` : ''}</span>
  </div>
  ${view.team ? scout(shown, view.team) : ''}
  ${overview(shown, view.team)}
  ${[...groups].map(([g, sss]) => `<section class="t-group">
    <h2 class="display">${esc(g)} <small>${sss.length} series · ${record(sss.flat())}</small></h2>
    <table class="t-table"><thead><tr><th>Game</th><th>Blue bans</th><th>Blue picks</th><th></th><th>Red picks</th><th>Red bans</th></tr></thead>
    ${sss.map(ss => `<tbody>${head(ss)}${ss.map(row).join('')}</tbody>`).join('')}</table></section>`).join('') || '<p class="empty">No drafts match.</p>'}`;
}

app.addEventListener('click', e => {
  if ((e.target as HTMLElement).closest('[data-act=print]')) return print();
  const r = (e.target as HTMLElement).closest<HTMLElement>('[data-region]')?.dataset.region;
  if (r) { view = { ...view, region: r, split: '', patch: '', team: '', opp: '' }; render(); }
});
app.addEventListener('change', e => {
  const el = e.target as HTMLSelectElement;
  if (!el.dataset.v) return;
  view = { ...view, [el.dataset.v]: el.value };
  if (el.dataset.v === 'team') view.opp = '';
  render();
});

// same source as the board: local GRID build if present, else the public Leaguepedia stats
async function loadStats(): Promise<Stats> {
  const real = await fetch('grid-stats.json', { cache: 'no-cache' });
  return (await (real.ok && real.headers.get('content-type')?.includes('json') ? real : await fetch('stats.json', { cache: 'no-cache' })).json());
}
Promise.all([loadChamps(), loadStats()])
  .then(([m, st]) => {
    champs = m;
    drafts = withSeries(st.drafts ?? []);
    rosters = Object.fromEntries(Object.entries(st.teams).map(([t, s]) => [t, s.roster ?? []]));
    if (!drafts.length) app.textContent = 'No drafts in the stats file: rerun npm run ingest.';
    else render();
  })
  .catch(err => (app.textContent = `Failed to load: ${err}`));
