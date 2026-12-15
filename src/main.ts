import './style.css';
import { ORDER, type Series, type Side, act, fearlessLocked, newGame, newSeries, picks, teamOn, unavailable } from './draft.ts';
import { type Stats, key, priority } from './stats.ts';

type Champ = { name: string; img: string; splash: string; tags: string[] };
const DD = 'https://ddragon.leagueoflegends.com';
const SAVE = 'fearless-series-v1';
const HIST = 'fearless-history-v1'; // localStorage key for finished/archived series
const TURN = 30; // seconds, visual only: nothing auto-locks
const TAGS = ['Fighter', 'Tank', 'Mage', 'Assassin', 'Marksman', 'Support'];
const app = document.querySelector<HTMLDivElement>('#app')!;

let series: Series = JSON.parse(localStorage.getItem(SAVE) ?? 'null') ?? newSeries(3, ['Cloud9', 'Opponent']);
// A series archived by "New series" (or swapped out by opening another one).
// `at` is when it was archived (ms since epoch), shown in the history list.
type Saved = { at: number; series: Series };
let history: Saved[] = JSON.parse(localStorage.getItem(HIST) ?? '[]');
let champs = new Map<string, Champ>();
let stats: Stats;
let search = '';
let tag = '';
let selected: string | null = null;
let fresh = -1; // action index just locked: plays the lock-in animation once
let shownGame = -1; // replay the slide-in only when the game changes
let turnStart = Date.now();

const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const pct = (w: number, g: number) => (g ? `${Math.round((w / g) * 100)}%` : '–');
const nameOf = (k: string) => champs.get(k)?.name ?? k;
const img = (k: string | null | undefined) => (k && champs.get(k) ? `<img src="${champs.get(k)!.img}" alt="${esc(nameOf(k))}">` : '');
const slots = (side: Side, kind: 'ban' | 'pick') =>
  ORDER.map((s, i) => [s, i] as const).filter(([s]) => s.side === side && s.kind === kind);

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
  stats = await (await fetch('stats.json')).json();
  render();
}

function render() {
  localStorage.setItem(SAVE, JSON.stringify(series));
  localStorage.setItem(HIST, JSON.stringify(history)); // persist history on every render, like the series
  const g = series.games[series.current];
  const at = g.actions.length;
  const step = ORDER[at];
  const gone = unavailable(series);
  const locked = fearlessLocked(series);
  if (selected && gone.has(selected)) selected = null;
  const intro = shownGame !== series.current;
  shownGame = series.current;
  const shown = (i: number) => g.actions[i] ?? (i === at ? selected : null);
  const state = (i: number) => [i === at && 'active', i < at && 'done', i === fresh && 'fresh'].filter(Boolean).join(' ');

  const bans = (side: Side) => slots(side, 'ban')
    .map(([, i]) => `<div class="ban ${state(i)}">${img(shown(i))}</div>`).join('');

  const cards = (side: Side) => slots(side, 'pick').map(([s, i], n) => {
    const c = shown(i);
    const splash = i < at && c && champs.get(c) ? `--splash:url('${champs.get(c)!.splash}');` : '';
    return `<div class="card ${side} ${state(i)}" style="${splash}--n:${n}">
      <div class="portrait">${img(c)}</div>
      <div class="info"><small>Pick ${s.n}</small><b>${c ? esc(nameOf(c)) : i === at ? 'Picking…' : ''}</b><small>${esc(teamOn(series, g, side))}</small></div>
    </div>`;
  }).join('');

  const prio = (team: string) => {
    const t = stats.teams[team];
    const rows = priority(t ?? stats.global, gone).map(p => `<li data-champ="${p.champ}" class="${p.champ === selected ? 'on' : ''}">${img(p.champ)}
      <b>${esc(nameOf(p.champ))}</b><span class="score">${p.score.toFixed(2)}</span>
      <small>${p.s.picks}P · ${p.s.bans}B · ${pct(p.s.wins, p.s.picks)} WR</small></li>`).join('');
    return `<div class="panel prio"><h3 class="display">${esc(team)}${t ? ` <small>${t.games} games</small>` : ' <em>no team data · meta</em>'}</h3><ol>${rows}</ol></div>`;
  };

  // champions each earlier game used up, grouped by game
  const fearless = series.games.slice(0, series.current).map((gm, i) => {
    const row = (side: Side) => `<div class="frow ${side}"><small>${esc(teamOn(series, gm, side))}</small>
      <div>${picks(gm, side).map(c => `<span title="${esc(nameOf(c))}">${img(c)}</span>`).join('') || '<em>no picks</em>'}</div></div>`;
    return `<div class="fgame"><h4>Game ${i + 1}</h4>${row('blue')}${row('red')}</div>`;
  }).join('');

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

  const scroll = app.querySelector('.grid')?.scrollTop ?? 0;
  const elapsed = (Date.now() - turnStart) / 1000;

  app.innerHTML = `
  <div class="top">
    <div class="banrow blue">${bans('blue')}</div>
    <div class="title">
      <h1 class="display">${!step ? 'Draft Complete' : step.kind === 'ban' ? 'Ban a Champion' : 'Choose Your Champion!'}</h1>
      ${step ? `<div class="timer ${step.side}"><i style="animation-delay:-${elapsed}s"></i></div>
      <span id="clock">${Math.max(0, Math.ceil(TURN - elapsed))}</span>
      <p>${esc(teamOn(series, g, step.side))} · ${step.side} ${step.kind} ${step.n}</p>` : `<p>Game ${series.current + 1} locked in</p>`}
    </div>
    <div class="banrow red">${bans('red')}</div>
  </div>

  <div class="stage ${intro ? 'intro' : ''}">
    <section class="team">${cards('blue')}
      <!-- left gap under blue picks: champions burned by Fearless for this game -->
      <div class="panel side fearless">
        <h3 class="display">Fearless locked <small>${locked.size}</small></h3>
        ${fearless || `<p class="empty">${series.current ? 'No picks in earlier games.' : 'Champions picked in earlier games of the series show up here, locked for both teams.'}</p>`}
      </div>
    </section>
    <section class="picker">
      <div class="toolbar">
        ${TAGS.map(t => `<button class="tag ${t === tag ? 'on' : ''}" data-tag="${t}">${t}</button>`).join('')}
        <input id="search" class="search" placeholder="Search" value="${esc(search)}">
      </div>
      <div class="grid">${[...champs].map(([k, c]) => `<button class="champ ${locked.has(k) ? 'locked' : ''} ${k === selected ? 'selected' : ''}"
        data-champ="${k}" data-tags="${c.tags.join(' ')}" ${gone.has(k) ? 'disabled' : ''}>
        <img src="${c.img}" loading="lazy" alt=""><span>${esc(c.name)}</span></button>`).join('')}</div>
      <button class="lockin display ${step?.kind ?? ''}" data-act="lock" ${selected && step ? '' : 'disabled'}>${step?.kind === 'ban' ? 'Ban' : 'Lock In'}</button>
    </section>
    <section class="team">${cards('red')}
      <!-- right gap under red picks: archived series + reset everything -->
      <div class="panel side history">
        <h3 class="display">Saved series <small>${history.length}</small></h3>
        ${hist ? `<ul>${hist}</ul>` : '<p class="empty">Each series is saved here when you start a new one.</p>'}
        <button class="danger" data-act="wipe">Delete all series</button>
      </div>
    </section>
  </div>

  <div class="bar">
    ${series.games.map((gm, i) => `<button class="gtab ${i === series.current ? 'on' : ''}" data-game="${i}">Game ${i + 1}
      <small>${esc(series.teams[gm.blue])} blue · ${gm.actions.length}/20</small></button>`).join('')}
    <button data-act="swap">Swap sides</button>
    <button data-act="skip" ${step?.kind === 'ban' ? '' : 'disabled'}>Skip ban</button>
    <button data-act="undo" ${at ? '' : 'disabled'}>Undo</button>
    <span class="spacer"></span>
    <input data-team="0" value="${esc(series.teams[0])}" list="teams" aria-label="Team 1"> vs
    <input data-team="1" value="${esc(series.teams[1])}" list="teams" aria-label="Team 2">
    <select data-bo aria-label="Best of">${[1, 3, 5].map(n => `<option value="${n}" ${n === series.bestOf ? 'selected' : ''}>Bo${n}</option>`).join('')}</select>
    <button data-act="reset">New series</button>
    <span class="badge ${stats.source}">${stats.source === 'grid' ? `GRID · ${stats.games} games` : 'Sample data'}</span>
    <datalist id="teams">${Object.keys(stats.teams).map(t => `<option value="${esc(t)}">`).join('')}</datalist>
  </div>

  <div class="coach">
    ${prio(series.teams[0])}${prio(series.teams[1])}
    <div id="matchup" class="panel matchup">Hover a champion for matchup data.</div>
  </div>`;

  app.querySelector('.grid')!.scrollTop = scroll;
  filter();
}

function filter() {
  const q = key(search);
  app.querySelectorAll<HTMLElement>('.grid .champ').forEach(b =>
    (b.hidden = !b.dataset.champ!.includes(q) || (!!tag && !b.dataset.tags!.split(' ').includes(tag))));
}

function lock(c: string | null) {
  const i = series.games[series.current].actions.length;
  if (!act(series, c)) return;
  fresh = i;
  selected = null;
  turnStart = Date.now();
  render();
  fresh = -1;
}

function showMatchup(k: string) {
  const g = series.games[series.current];
  const mySide = ORDER[g.actions.length]?.side ?? 'blue';
  const enemy = picks(g, mySide === 'blue' ? 'red' : 'blue');
  const m = stats.matchups[k] ?? {};
  const s = stats.global.champs[k];
  const line = (b: string, [n, w]: [number, number]) => `<li>${img(b)} vs ${esc(nameOf(b))}: <b>${pct(w, n)}</b> <small>${w}-${n - w}</small></li>`;
  // vs current enemy picks if any, otherwise best/worst recorded matchups
  const rows = enemy.length
    ? enemy.map(b => (m[b] ? line(b, m[b]) : `<li>${img(b)} vs ${esc(nameOf(b))}: <small>no games</small></li>`))
    : Object.entries(m).filter(([, [n]]) => n >= 2).sort(([, a], [, b]) => b[1] / b[0] - a[1] / a[0])
        .filter((_, i, all) => i < 3 || i >= all.length - 3).map(([b, v]) => line(b, v));
  app.querySelector('#matchup')!.innerHTML = `<h3 class="display">${esc(nameOf(k))}</h3>
    <p>${s ? `${s.picks}P · ${s.bans}B · ${pct(s.wins, s.picks)} WR overall` : 'No games in data'}</p>
    <h4>${enemy.length ? `vs ${mySide === 'blue' ? 'red' : 'blue'} picks` : 'Best / worst matchups'}</h4><ul>${rows.join('') || '<li>No data</li>'}</ul>`;
}

app.addEventListener('click', e => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-champ],[data-act],[data-game],[data-tag],[data-load],[data-del]');
  if (!el || (el as HTMLButtonElement).disabled) return;
  const g = series.games[series.current];
  const d = el.dataset;
  if (d.champ) { if (unavailable(series).has(d.champ)) return; selected = d.champ; }
  else if (d.tag) tag = tag === d.tag ? '' : d.tag;
  else if (d.game) { series.current = +d.game; selected = null; turnStart = Date.now(); }
  else if (d.act === 'lock') return lock(selected);
  else if (d.act === 'skip') return lock(null);
  else if (d.act === 'undo') { g.actions.pop(); selected = null; turnStart = Date.now(); }
  else if (d.act === 'swap') g.blue = (1 - g.blue) as 0 | 1;
  else if (d.act === 'reset') {
    if (!confirm('Save this series and start a new one?')) return;
    archive();
    series = newSeries(series.bestOf, series.teams);
    selected = null; shownGame = -1; turnStart = Date.now();
  }
  else if (d.load) {
    // swap: the current series goes into history, the chosen one becomes current
    const [h] = history.splice(+d.load, 1);
    archive();
    series = h.series;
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
    series = newSeries(series.bestOf, series.teams);
    selected = null; shownGame = -1; turnStart = Date.now();
  }
  render();
});

// keep a series only if something was drafted in it; newest first
function archive() {
  if (series.games.some(g => g.actions.length)) history.unshift({ at: Date.now(), series });
}

app.addEventListener('dblclick', e => {
  const k = (e.target as HTMLElement).closest<HTMLElement>('.grid [data-champ]')?.dataset.champ;
  if (k) lock(k);
});

document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && selected && (e.target as HTMLElement).tagName !== 'INPUT') lock(selected);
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

setInterval(() => {
  const el = document.getElementById('clock');
  if (!el) return;
  const left = Math.max(0, Math.ceil(TURN - (Date.now() - turnStart) / 1000));
  el.textContent = String(left);
  el.classList.toggle('low', left <= 5);
}, 250);

load().catch(err => (app.textContent = `Failed to load: ${err}`));
