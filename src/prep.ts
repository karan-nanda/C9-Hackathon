// Draft prep sheet: the coaches' spreadsheet, online. One row of cards per game of the series.
// - "Actual" cards mirror the organizer live (one-way): they're read from the organizer's saved
//   series in localStorage and re-rendered when it changes (storage event fires in other tabs).
// - Scenario cards ("if Bard banned…") are filled by hand here and never touch the organizer.
// - Export writes the same layout to .xlsx (src/xlsx.ts, loaded only on click).
import './style.css';
import './prep.css';
import { type Series, type Side, fearlessLocked, firstSide, newSeries, order, teamOn } from './draft.ts';
import { type Champ, loadChamps } from './champs.ts';
import { key } from './stats.ts';
import { type CardData, PHASES, type Slots, slotKey } from './prep-model.ts';

const SAVE = 'fearless-series-v1'; // the organizer's series (read-only here)
const PREP = 'fearless-prep-v1'; // this page's own data

type Scenario = { id: string; game: number; title: string; blue: string; red: string; slots: Slots; notes: string };
type Prep = { scenarios: Scenario[]; notes: Record<number, string> }; // notes = Actual card notes, by game index

const app = document.querySelector<HTMLDivElement>('#app')!;
let champs = new Map<string, Champ>();
let series = readSeries();
let prep: Prep = JSON.parse(localStorage.getItem(PREP) ?? 'null') ?? { scenarios: [], notes: {} };
let exporting = false;

const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const nameOf = (k: string | null | undefined) => (k ? champs.get(k)?.name ?? k : '');
const img = (k: string | null | undefined) => (k && champs.get(k) ? `<img src="${champs.get(k)!.img}" alt="">` : '');
const save = () => localStorage.setItem(PREP, JSON.stringify(prep));
const uid = () => Math.random().toString(36).slice(2, 9);

function readSeries(): Series {
  return JSON.parse(localStorage.getItem(SAVE) ?? 'null') ?? newSeries(3, ['Blue team', 'Red team']);
}

// The organizer's game i as a card: each action goes to its side's nth ban/pick slot.
function actualCard(i: number): CardData {
  const g = series.games[i];
  const slots: Slots = {};
  g.actions.forEach((c, a) => { const s = order(g)[a]; slots[slotKey(s.side, s.kind, s.n)] = c; });
  return { id: `actual-${i}`, game: i, title: `Game ${i + 1} · Actual`, blue: teamOn(series, g, 'blue'), red: teamOn(series, g, 'red'),
    slots, notes: prep.notes[i] ?? '', live: true };
}

const cardsFor = (i: number): CardData[] =>
  [actualCard(i), ...prep.scenarios.filter(s => s.game === i).map(s => ({ ...s, live: false }))];

// keepFocus: only for renders caused by a sync from the organizer, which can arrive while a cell
// is being typed in. A user's own change must not pull focus back to the cell they just left.
function render(keepFocus = false) {
  const active = document.activeElement as HTMLInputElement | null;
  const focus = keepFocus && active?.dataset.slot ? { card: active.closest<HTMLElement>('[data-card]')?.dataset.card, slot: active.dataset.slot } : null;

  const games = series.games.map((g, i) => {
    const locked = fearlessLocked(series, i);
    const first = firstSide(g);
    return `<section class="p-game">
      <header class="p-game-head">
        <h2 class="display">Game ${i + 1}</h2>
        <span class="p-sides"><b class="blue">${esc(teamOn(series, g, 'blue'))}</b> blue · <b class="red">${esc(teamOn(series, g, 'red'))}</b> red ·
          ${esc(teamOn(series, g, first))} picks first · ${g.actions.length}/20 drafted</span>
        <span class="p-locked" title="Picked in earlier games: unavailable to both teams in this game">
          ${locked.size ? `Fearless locked ${locked.size}: ${[...locked].map(c => `<i class="p-burned" title="${esc(nameOf(c))}">${img(c)}</i>`).join('')}` : i ? 'No Fearless locks yet' : 'Game 1: nothing locked'}
        </span>
      </header>
      <div class="p-cards">${cardsFor(i).map(c => card(c, locked)).join('')}
        <button class="p-add" data-act="add" data-game="${i}" title="New blank scenario for this game">+ Scenario</button>
      </div>
    </section>`;
  }).join('');

  app.innerHTML = `
  <header class="prep-top">
    <div>
      <h1 class="display">Draft Prep</h1>
      <p>${esc(series.teams[0])} vs ${esc(series.teams[1])} · Bo${series.bestOf} ·
        <span class="live-dot" title="Actual cards follow the organizer as it saves">Live from organizer</span></p>
    </div>
    <span class="p-spacer"></span>
    <a class="btn" href="./index.html" target="fearless-organizer">Open organizer</a>
    <button class="btn primary" data-act="export" ${exporting ? 'disabled' : ''}>${exporting ? 'Exporting…' : 'Export to Excel'}</button>
  </header>
  <datalist id="champ-list">${[...champs.values()].map(c => `<option value="${esc(c.name)}">`).join('')}</datalist>
  ${games}`;

  if (focus) {
    const el = app.querySelector<HTMLInputElement>(`[data-card="${focus.card}"] [data-slot="${focus.slot}"]`);
    el?.focus();
  }
}

// One card in the coach-sheet layout. Live cards are read-only; scenario cells are inputs with a
// champion datalist (type to search, like the sheet's dropdowns). Flags: red strike = locked by
// Fearless for this game (same rule as the organizer); amber outline = used twice in this card.
function card(c: CardData, locked: Set<string>) {
  const used = Object.values(c.slots).filter(Boolean) as string[];
  const dup = new Set(used.filter((k, i) => used.indexOf(k) !== i));
  const cell = (side: Side, kind: 'ban' | 'pick', n: number) => {
    const slot = slotKey(side, kind, n);
    const k = c.slots[slot] ?? null;
    const flag = k && locked.has(k) ? 'p-burned' : k && dup.has(k) ? 'p-dup' : '';
    const why = flag === 'p-burned' ? ' · used in an earlier game (Fearless)' : flag === 'p-dup' ? ' · already in this card' : '';
    const label = `${side === 'blue' ? 'B' : 'R'}${kind === 'ban' ? 'B' : ''}${n}`; // BB1 = blue ban 1, R3 = red pick 3
    const icon = `<span class="p-icon ${flag}">${img(k)}</span>`;
    const field = c.live
      ? `<span class="p-name ${k ? '' : 'p-empty'}">${k ? esc(nameOf(k)) : label}</span>`
      : `<input class="p-name" data-slot="${slot}" list="champ-list" placeholder="${label}" value="${esc(nameOf(k))}" aria-label="${esc(side === 'blue' ? c.blue : c.red)} ${kind} ${n}">`;
    return `<div class="p-cell ${side} ${flag}" title="${esc(k ? nameOf(k) + why : label)}">${side === 'blue' ? icon + field : field + icon}</div>`;
  };
  const phases = PHASES.map(p => `<div class="p-phase">${p.label}</div>
    ${p.ns.map(n => `<div class="p-row">${cell('blue', p.kind, n)}${cell('red', p.kind, n)}</div>`).join('')}`).join('');
  return `<article class="p-card ${c.live ? 'live' : ''}" data-card="${c.id}">
    <header class="p-card-head">
      ${c.live ? `<span class="p-title">${esc(c.title)}</span><span class="p-tag">Live</span>`
        : `<input class="p-title" data-field="title" value="${esc(c.title)}" aria-label="Scenario name">`}
      <span class="p-tools">
        ${c.live ? `<button data-act="branch" title="Copy into a new scenario you can edit">Branch</button>`
          : `<button data-act="swap" title="Swap blue and red">⇄</button><button data-act="dupe" title="Duplicate">Copy</button><button data-act="del" title="Delete scenario">×</button>`}
      </span>
    </header>
    <div class="p-teams"><b class="blue">${esc(c.blue)}</b><b class="red">${esc(c.red)}</b></div>
    ${phases}
    <div class="p-phase">Notes</div>
    <textarea data-field="notes" rows="2" placeholder="Add notes…">${esc(c.notes)}</textarea>
  </article>`;
}

const scenario = (id: string | undefined) => prep.scenarios.find(s => s.id === id);

app.addEventListener('click', async e => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
  if (!el || (el as HTMLButtonElement).disabled) return;
  const id = el.closest<HTMLElement>('[data-card]')?.dataset.card;
  const act = el.dataset.act;
  if (act === 'add') {
    const i = +el.dataset.game!;
    const g = series.games[i];
    const n = prep.scenarios.filter(s => s.game === i).length + 1;
    prep.scenarios.push({ id: uid(), game: i, title: `G${i + 1} · Scenario ${n}`, blue: teamOn(series, g, 'blue'), red: teamOn(series, g, 'red'), slots: {}, notes: '' });
  } else if (act === 'branch') {
    const c = actualCard(+id!.split('-')[1]);
    prep.scenarios.push({ id: uid(), game: c.game, title: `G${c.game + 1} · Branch`, blue: c.blue, red: c.red, slots: { ...c.slots }, notes: '' });
  } else if (act === 'dupe') {
    const s = scenario(id)!;
    prep.scenarios.splice(prep.scenarios.indexOf(s) + 1, 0, { ...s, id: uid(), title: `${s.title} (copy)`, slots: { ...s.slots } });
  } else if (act === 'swap') {
    const s = scenario(id)!;
    const slots: Slots = {};
    for (const [k, v] of Object.entries(s.slots)) slots[k.startsWith('blue') ? k.replace('blue', 'red') : k.replace('red', 'blue')] = v;
    Object.assign(s, { blue: s.red, red: s.blue, slots });
  } else if (act === 'del') {
    if (!confirm('Delete this scenario?')) return;
    prep.scenarios = prep.scenarios.filter(s => s.id !== id);
  } else if (act === 'export') {
    exporting = true; render();
    try {
      const { exportXlsx } = await import('./xlsx.ts'); // ExcelJS is big: load it only when needed
      await exportXlsx({ series, champs, cards: series.games.map((_, i) => cardsFor(i)) });
    } catch (err) {
      alert(`Export failed: ${err}`);
    } finally {
      exporting = false;
    }
  } else return;
  save();
  render();
});

// Scenario cells: a typed or picked name becomes a champion; anything unknown clears the cell.
app.addEventListener('change', e => {
  const t = e.target as HTMLInputElement;
  const s = scenario(t.closest<HTMLElement>('[data-card]')?.dataset.card);
  if (!s || !t.dataset.slot) return;
  const k = key(t.value);
  s.slots[t.dataset.slot] = champs.has(k) ? k : null;
  save();
  render();
});

// Titles and notes save as you type, without re-rendering (keeps the caret where it is).
app.addEventListener('input', e => {
  const t = e.target as HTMLInputElement | HTMLTextAreaElement;
  const field = t.dataset.field;
  if (!field) return;
  const id = t.closest<HTMLElement>('[data-card]')?.dataset.card;
  if (id?.startsWith('actual-')) { if (field === 'notes') prep.notes[+id.split('-')[1]] = t.value; }
  else { const s = scenario(id); if (s && (field === 'title' || field === 'notes')) s[field] = t.value; }
  save();
});

// Live link: the organizer saves its series on every change; other tabs get a storage event.
// Browsers can drop that event for a sleeping/frozen background tab, so also re-check when this tab
// becomes visible or focused, and once a second (a string compare: cheap). Only re-render on change.
let seen = localStorage.getItem(SAVE);
function syncFromOrganizer() {
  const now = localStorage.getItem(SAVE);
  if (now === seen) return;
  seen = now;
  series = readSeries();
  render(true);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncFromOrganizer(); });
window.addEventListener('focus', syncFromOrganizer);
setInterval(syncFromOrganizer, 1000);
window.addEventListener('storage', e => {
  if (e.key === SAVE) syncFromOrganizer();
  else if (e.key === PREP) { prep = JSON.parse(e.newValue ?? 'null') ?? { scenarios: [], notes: {} }; render(true); }
});

loadChamps()
  .then(m => { champs = m; render(); })
  .catch(err => (app.textContent = `Failed to load champions: ${err}`));
