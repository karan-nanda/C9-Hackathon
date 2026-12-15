import './style.css';
import { ORDER, type Series, type Side, act, fearlessLocked, newGame, newSeries, picks, teamOn, unavailable } from './draft.ts';
import { type Stats, key, priority } from './stats.ts';

type Champ = { name: string; img: string };
const DD = 'https://ddragon.leagueoflegends.com';
const SAVE = 'fearless-series-v1';
const app = document.querySelector<HTMLDivElement>('#app')!;

let series: Series = JSON.parse(localStorage.getItem(SAVE) ?? 'null') ?? newSeries(3, ['Cloud9', 'Opponent']);
let champs = new Map<string, Champ>();
let stats: Stats;
let search = '';

const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const pct = (w: number, g: number) => (g ? `${Math.round((w / g) * 100)}%` : '–');
const nameOf = (k: string) => champs.get(k)?.name ?? k;
const icon = (k: string | null) => {
  const c = k && champs.get(k);
  return c ? `<img src="${c.img}" alt="${esc(c.name)}" title="${esc(c.name)}">` : `<span class="empty"></span>`;
};

async function load() {
  const [ver] = await (await fetch(`${DD}/api/versions.json`)).json();
  const { data } = await (await fetch(`${DD}/cdn/${ver}/data/en_US/champion.json`)).json();
  champs = new Map(Object.values<any>(data)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(c => [key(c.name), { name: c.name, img: `${DD}/cdn/${ver}/img/champion/${c.image.full}` }]));
  stats = await (await fetch('stats.json')).json();
  render();
}

function render() {
  localStorage.setItem(SAVE, JSON.stringify(series));
  const g = series.games[series.current];
  const step = ORDER[g.actions.length];
  const gone = unavailable(series);
  const locked = fearlessLocked(series);

  const column = (side: Side) => {
    const slots = (kind: 'ban' | 'pick') => ORDER.map((s, i) => [s, i] as const)
      .filter(([s]) => s.side === side && s.kind === kind)
      .map(([, i]) => `<div class="slot ${i === g.actions.length ? 'active' : ''}">${icon(g.actions[i] ?? null)}${
        kind === 'pick' && g.actions[i] ? `<span>${esc(nameOf(g.actions[i]!))}</span>` : ''}</div>`).join('');
    return `<section class="side ${side}"><h2>${esc(teamOn(series, g, side))}</h2>
      <div class="bans">${slots('ban')}</div><div class="picks">${slots('pick')}</div></section>`;
  };

  const prio = (team: string) => {
    const t = stats.teams[team];
    const rows = priority(t ?? stats.global, gone).map(p => `<li data-champ="${p.champ}">${icon(p.champ)}
      <b>${esc(nameOf(p.champ))}</b><span class="score">${p.score.toFixed(2)}</span>
      <small>${p.s.picks}P · ${p.s.bans}B · ${pct(p.s.wins, p.s.picks)} WR</small></li>`).join('');
    return `<div class="prio"><h3>${esc(team)}${t ? ` <small>${t.games} games</small>` : ' <em>no team data, showing meta</em>'}</h3><ol>${rows}</ol></div>`;
  };

  app.innerHTML = `
  <header>
    <h1>Fearless Draft</h1>
    <span class="badge ${stats.source}">${stats.source === 'grid' ? `GRID · ${stats.games} games` : 'SAMPLE DATA · run npm run ingest'}</span>
    <input data-team="0" value="${esc(series.teams[0])}" list="teams"> vs
    <input data-team="1" value="${esc(series.teams[1])}" list="teams">
    <select data-bo>${[1, 3, 5].map(n => `<option ${n === series.bestOf ? 'selected' : ''}>${n}</option>`).join('')}</select>
    <button data-act="reset">New series</button>
    <datalist id="teams">${Object.keys(stats.teams).map(t => `<option value="${esc(t)}">`).join('')}</datalist>
  </header>
  <nav>
    ${series.games.map((gm, i) => `<button data-game="${i}" class="${i === series.current ? 'on' : ''}">Game ${i + 1}
      <small>${esc(series.teams[gm.blue])} blue · ${gm.actions.length}/20</small></button>`).join('')}
    <button data-act="swap">Swap sides</button>
  </nav>
  <p class="locked">Fearless locked (${locked.size}): ${[...locked].map(icon).join('') || 'none yet'}</p>
  <div class="layout">
    ${column('blue')}
    <section class="center">
      <div class="status ${step?.side ?? ''}">${step ? `${esc(teamOn(series, g, step.side))}: ${step.kind} ${step.n}` : 'Draft complete'}</div>
      <div class="tools">
        <input id="search" placeholder="Search champion…" value="${esc(search)}">
        <button data-act="skip" ${step?.kind === 'ban' ? '' : 'disabled'}>Skip ban</button>
        <button data-act="undo" ${g.actions.length ? '' : 'disabled'}>Undo</button>
      </div>
      <div class="grid">${[...champs].map(([k, c]) => `<button class="champ ${locked.has(k) ? 'locked' : ''}" data-champ="${k}" ${gone.has(k) ? 'disabled' : ''}>
        <img src="${c.img}" loading="lazy" alt=""><span>${esc(c.name)}</span></button>`).join('')}</div>
    </section>
    ${column('red')}
    <aside>
      <h2>High-priority picks/bans</h2>
      ${prio(series.teams[0])}${prio(series.teams[1])}
      <div id="matchup" class="matchup">Hover a champion for matchup data.</div>
    </aside>
  </div>`;
  filter();
}

function filter() {
  const q = key(search);
  app.querySelectorAll<HTMLElement>('.grid .champ').forEach(b => (b.hidden = !b.dataset.champ!.includes(q)));
}

function showMatchup(k: string) {
  const g = series.games[series.current];
  const mySide = ORDER[g.actions.length]?.side ?? 'blue';
  const enemy = picks(g, mySide === 'blue' ? 'red' : 'blue');
  const m = stats.matchups[k] ?? {};
  const s = stats.global.champs[k];
  const line = (b: string, [n, w]: [number, number]) => `<li>${icon(b)} vs ${esc(nameOf(b))}: <b>${pct(w, n)}</b> <small>${w}-${n - w}</small></li>`;
  // vs current enemy picks if any, otherwise best/worst recorded matchups
  const rows = enemy.length
    ? enemy.map(b => (m[b] ? line(b, m[b]) : `<li>${icon(b)} vs ${esc(nameOf(b))}: <small>no games</small></li>`))
    : Object.entries(m).filter(([, [n]]) => n >= 2).sort(([, a], [, b]) => b[1] / b[0] - a[1] / a[0])
        .filter((_, i, all) => i < 3 || i >= all.length - 3).map(([b, v]) => line(b, v));
  app.querySelector('#matchup')!.innerHTML = `<h3>${esc(nameOf(k))}</h3>
    <p>${s ? `${s.picks}P · ${s.bans}B · ${pct(s.wins, s.picks)} WR overall` : 'No games in data'}</p>
    <h4>${enemy.length ? `vs ${mySide === 'blue' ? 'red' : 'blue'} picks` : 'Best / worst matchups'}</h4><ul>${rows.join('') || '<li>No data</li>'}</ul>`;
}

app.addEventListener('click', e => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-champ],[data-act],[data-game]');
  if (!el || (el as HTMLButtonElement).disabled) return;
  const g = series.games[series.current];
  if (el.dataset.champ) { if (!act(series, el.dataset.champ)) return; }
  else if (el.dataset.game) series.current = +el.dataset.game;
  else if (el.dataset.act === 'skip') act(series, null);
  else if (el.dataset.act === 'undo') g.actions.pop();
  else if (el.dataset.act === 'swap') g.blue = (1 - g.blue) as 0 | 1;
  else if (el.dataset.act === 'reset') {
    if (!confirm('Clear all games and start a new series?')) return;
    series = newSeries(series.bestOf, series.teams);
  }
  render();
});

app.addEventListener('change', e => {
  const t = e.target as HTMLInputElement;
  if (t.dataset.team) series.teams[+t.dataset.team] = t.value.trim();
  else if ('bo' in t.dataset) {
    series.bestOf = +t.value;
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
  const k = (e.target as HTMLElement).closest<HTMLElement>('[data-champ]')?.dataset.champ;
  if (k) showMatchup(k);
});

load().catch(err => (app.textContent = `Failed to load: ${err}`));
