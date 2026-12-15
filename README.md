# Fearless Draft Organizer

A League of Legends draft board built for **Fearless Draft** series (Cloud9 x JetBrains Hackathon 2026, Category 2).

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

The repo ships with **sample** stats (`public/stats.json`, marked as SAMPLE in the UI). To use real data, download GRID series-state JSON files into a folder, then run:

```sh
npm run ingest -- path/to/series-state-folder
```

This rewrites `public/stats.json`. Teams are matched by their GRID name, so type the team names exactly (the team inputs autocomplete them).

Champion names and icons come from Riot's public Data Dragon CDN.
