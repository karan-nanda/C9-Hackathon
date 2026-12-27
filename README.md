# Fearless Draft Organizer

A League of Legends draft board built for **Fearless Draft** series (Cloud9 x JetBrains Hackathon 2026, Category 2).

**Live demo: https://karan-nanda.github.io/C9-Hackathon/** (LCK, LPL and Worlds data from Leaguepedia; see [Public demo](#public-demo)).

- **Fearless series tracking**: Bo1/Bo3/Bo5. Any champion picked in an earlier game is locked for both teams.
- **Pro draft order**: 20 steps (6 bans, 6 picks, 4 bans, 4 picks). You can skip a ban, undo, and swap sides for each game.
- **High-priority picks/bans**: for each team, champions are ranked by presence (pick + ban rate) plus an early-phase bonus. The ranking is built from GRID match data and leaves out champions that are already gone.
- **Matchups**: hover a champion to see its record against the enemy's current picks, or its best and worst matchups.
- The series saves in your browser (localStorage).
- **Draft tracker** (`drafts.html`): every pro draft in the data, by region. Filter by split, patch, team and opponent. Group by split and week, patch, or opponent. Drafts are shown as series (G1, G2, …) with the score. An overview shows the most contested champions, priority picks vs saved-for-last, risers and fallers between patches, and common duos.
  - **Scouting report:** pick a team to see each player's comfort picks (with the current lineup), what opponents ban against them, and their record by side, by game number and after a win or a loss. It can be printed.
  - **Series replay:** Replay ▶ on any series opens it on the board. Next ▶ plays each real ban and pick, with the model's Likely chips shown just before, and counts how often the model's top 4 called it.

## Run

```sh
npm install
npm run dev      # http://localhost:5173
npm test         # draft + aggregation logic
npm run build    # static site in dist/
```

## Pick & ban prediction: backtest on Worlds 2026

The "Likely ban" and "Likely pick" chips come from a small scoring model (`rankNext` in [src/stats.ts](src/stats.ts)). At every step of the draft it ranks each champion that's still available by a weighted sum of ten signals:

| Signal | Meaning |
|---|---|
| habit | the team's share of this champion in this phase, from this draft position |
| team | how often the team bans / picks it |
| meta | how often everyone bans / picks it in the last 2 months |
| hot | its total presence (picks + bans) in the last 2 months: a high-ban champion left open gets picked |
| enemy | bans only: how often the enemy plays it |
| pair | usual partner of a champion already locked, in a linked role: top–jungle, top–mid, jungle–mid, bot–support (Xayah → Rakan, Lucian → Milio, Camille → Galio) |
| open | its role is still open |
| phase | how often everyone takes it in this phase, from this draft position: blind first picks vs late counters |
| again | bans only: this team banned it in an earlier game of the series (teams keep re-banning the same threats) |
| answer | how often it's played in lane into an enemy pick already locked (picks: counter-picks), or into one of our own picks (bans: deny the answer) |

**How it was tested** (`npm run backtest`, [scripts/backtest.ts](scripts/backtest.ts)):

- **Stats:** rolling, as the app computes them: the **2 months of pro games before each game**. That's LCS, LPL, LCK and LEC, plus Worlds games already played.
- **Weights:** two fits were tried, and each side uses the one that scored better on the test: **Worlds 2025** (84 games: the same kind of event, a year earlier) for bans, and the **league games of the 2 months before Worlds 2026** (230 games: weeks earlier, but domestic) for picks. Top-3 on the test: bans 44.6% vs 43.2%, picks 40.8% vs 41.5%. The weights only say how much each signal counts. The champion numbers always come from the 2 months before each game.
- **Test:** **Worlds 2026** (98 games, 46 series, play-in and main event), which was never used for fitting (it only chose between the two fits, so the numbers may be slightly optimistic).
- **Per action:** the model sees only what was known at that moment: earlier bans and picks, plus champions used earlier in the series (Fearless). It's then scored on where the champion actually banned or picked landed in its ranking.

| Worlds 2026, 980 bans | top-1 | top-3 | top-5 |
|---|---|---|---|
| random | 1.0% | 3.0% | 4.9% |
| team habit only | 4.3% | 8.4% | 11.5% |
| meta only (last 2 months) | 12.6% | 27.2% | 34.2% |
| first model (7 signals, stats frozen before Worlds) | 15.1% | 31.9% | 42.8% |
| **model** | **21.5%** | **44.6%** | **54.7%** |

| Worlds 2026, 980 picks | top-1 | top-3 | top-5 |
|---|---|---|---|
| random | 1.0% | 3.1% | 5.2% |
| team habit only | 1.8% | 4.6% | 8.2% |
| meta only (last 2 months) | 8.7% | 18.8% | 25.3% |
| first model (7 signals, stats frozen before Worlds) | 20.5% | 36.7% | 47.8% |
| **model** | **23.0%** | **41.5%** | **54.1%** |

With about 100 champions available at each step, the real ban is one of the model's top 3 almost half the time (44.6%), and the real pick is in its top 5 more than half the time. That's about 15 times better than random, and better than either meta or team habit alone.

What moved the numbers (top-3, bans / picks):

- **Rolling stats** (Worlds games count as soon as they're played): 31.9% → 39.3% / 36.7% → 40.0%. The meta moves within a tournament.
- **again:** +3.3 points on bans. In Fearless, a ban isn't burned, so a threat banned in game 1 is usually banned again.
- **phase** (+1.6 on bans) and **answer** (+0.6 on picks): smaller but positive.

Two findings shaped the app:

- **Team habits on their own predict poorly at Worlds.** Teams draft against an unfamiliar field, and the habit data goes stale quickly. That's why the chips now use the model instead of raw habits.
- **Which roles are still open is a key pick signal.** It's worked out from the team's own players as well as everyone's history. Bilibili Gaming's Galio + Cassiopeia at Worlds 2026 was Galio mid and Viper on Cass bot, although Cass is played mid 95% of the time overall. Using the team's history raised the top-3 pick hit rate from 34% to 36.5%.

First-phase picks are easier to call than second-phase picks.

The backtest only prints these numbers. It writes nothing derived from the data to disk. Worlds drafts come from Leaguepedia (CC BY-SA 3.0).

## GRID data

The stats combine two sources:

- **GRID** (official hackathon data): LCS, LEC and LTA for 2025–2026, plus LCK for 2025. Each game has its full 20-action draft. GRID doesn't record roles, so the ingest works them out: the jungler has the most jungle-monster kills, the support has the fewest minion kills, and top, mid and bot come from where players are at their first level-ups.
- **[Leaguepedia](https://lol.fandom.com)** ([CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/)): LPL, plus LCK after GRID's coverage ends, plus Worlds 2025–2026. Worlds games are the newest pro games, so the "recent meta" (the last 2 months of data) reflects the Worlds meta. It's fetched from the public Cargo API and cached in `data/leaguepedia.json`. Pass `--refresh` to fetch it again.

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

The demo runs on `public/stats.json`, which holds LCK, LPL and Worlds drafts (2025–2026) from Leaguepedia only, under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). To rebuild it without reading any GRID data:

```sh
npm run ingest -- --leaguepedia-only   # writes public/stats.json
```

Champion names and icons come from Riot's public Data Dragon CDN.
