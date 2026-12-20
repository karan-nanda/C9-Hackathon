# Fearless Draft Organizer

A League of Legends draft board built for **Fearless Draft** series (Cloud9 x JetBrains Hackathon 2026, Category 2).

**Live demo: https://karan-nanda.github.io/C9-Hackathon/** (LCK + LPL data from Leaguepedia; see [Public demo](#public-demo)).

- **Fearless series tracking**: Bo1/Bo3/Bo5. Any champion picked in an earlier game is locked for both teams.
- **Pro draft order**: 20 steps (6 bans, 6 picks, 4 bans, 4 picks). You can skip a ban, undo, and swap sides for each game.
- **High-priority picks/bans**: for each team, champions are ranked by presence (pick + ban rate) plus an early-phase bonus. The ranking is built from GRID match data and leaves out champions that are already gone.
- **Matchups**: hover a champion to see its record against the enemy's current picks, or its best and worst matchups.
- The series saves in your browser (localStorage).

## Run

```sh
npm install
npm run dev      # http://localhost:5173
npm test         # draft + aggregation logic
npm run build    # static site in dist/
```

## GRID data

The stats combine two sources:

- **GRID** (official hackathon data): LCS, LEC and LTA for 2025–2026, plus LCK for 2025. Each game has its full 20-action draft. GRID doesn't record roles, so the ingest works them out: the jungler has the most jungle-monster kills, the support has the fewest minion kills, and top, mid and bot come from where players are at their first level-ups.
- **[Leaguepedia](https://lol.fandom.com)** ([CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/)): LPL, plus LCK after GRID's coverage ends. It's fetched from the public Cargo API and cached in `data/leaguepedia.json`. Pass `--refresh` to fetch it again.

1. Clone the data repo **next to** this project, not inside it:
   ```sh
   git clone https://github.com/cloud9esports/stl-hackathon-2026-grid-starter ../stl-hackathon-2026-grid-starter
   ```
2. Build the stats (takes about 2 minutes):
   ```sh
   npm run ingest                       # all games
   npm run ingest -- --since=2026-01-01 # current-season meta only
   npm run ingest -- --data=D:/path/to/stl-hackathon-2026-grid-starter
   ```
   This reads each series' final GRID state (`games[].draftActions`, team results) and writes `public/grid-stats.json`.

`public/grid-stats.json` is **gitignored**, because the GRID data license forbids committing or redistributing the data or anything derived from it. Without that file, the app falls back to `public/stats.json`.

## Public demo

The [live demo](https://karan-nanda.github.io/C9-Hackathon/) is deployed to GitHub Pages by [.github/workflows/pages.yml](.github/workflows/pages.yml) on every push to `main`. It contains **no GRID data**: GitHub Actions builds it from the repo, where `grid-stats.json` never exists, and the workflow fails if that file shows up in the build.

The demo runs on `public/stats.json`, which holds LCK and LPL drafts (2025–2026) from Leaguepedia only, under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). To rebuild it without reading any GRID data:

```sh
npm run ingest -- --leaguepedia-only   # writes public/stats.json
```

Champion names and icons come from Riot's public Data Dragon CDN.
