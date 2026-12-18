// Shared by the prep sheet (prep.ts) and its Excel export (xlsx.ts): the card layout and data.
import type { Side } from './draft.ts';

// A card slot: side + action + that side's nth ban/pick (1-5), e.g. "blue:pick:2".
// Using per-side numbers keeps a card the same whichever side drafts first.
export type Slots = Record<string, string | null>;
export const slotKey = (side: Side, kind: 'ban' | 'pick', n: number) => `${side}:${kind}:${n}`;

// The coach-sheet layout: phase bars and the per-side numbers in each.
export const PHASES = [
  { label: 'Ban Phase 1', kind: 'ban', ns: [1, 2, 3] },
  { label: 'Pick Phase 1', kind: 'pick', ns: [1, 2, 3] },
  { label: 'Ban Phase 2', kind: 'ban', ns: [4, 5] },
  { label: 'Pick Phase 2', kind: 'pick', ns: [4, 5] },
] as const;

// What a card shows, Actual (live from the organizer) or a hand-made scenario.
export type CardData = { id: string; game: number; title: string; blue: string; red: string; slots: Slots; notes: string; live: boolean };
