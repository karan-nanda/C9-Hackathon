// Excel export of the prep sheet, laid out like the coaches' spreadsheet: one row of card blocks per
// game; each block = title, blue/red team header, grey phase bars, icon + name rows, black Notes bar.
// Name cells get a champion dropdown (list on a hidden "Champions" sheet). Icons are embedded
// pictures (they show in every Excel and in Google Sheets, but don't follow a dropdown change).
// Loaded with import() on click: ExcelJS is large.
import ExcelJS from 'exceljs';
import { type Series, fearlessLocked } from './draft.ts';
import type { Champ } from './champs.ts';
import { type CardData, PHASES, slotKey } from './prep-model.ts';

type Input = { series: Series; champs: Map<string, Champ>; cards: CardData[][] }; // cards[game] = that game's cards

const COLS = 5; // per card: icon, blue name, red name, icon, gap
const CARD_ROWS = 2 + PHASES.reduce((n, p) => n + 1 + p.ns.length, 0) + 3; // title + teams, phases, notes bar + 2 rows
const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const thin: Partial<ExcelJS.Borders> = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
const C = { blueHead: 'FF4A86E8', redHead: 'FFE06666', blueTint: 'FFC9DAF8', redTint: 'FFF4CCCC', phase: 'FFB7B7B7', notes: 'FF000000', white: 'FFFFFFFF' };

async function toBase64(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob();
  return await new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => fail(r.error);
    r.readAsDataURL(blob);
  });
}

export async function exportXlsx({ series, champs, cards }: Input) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Fearless Draft Organizer';
  const ws = wb.addWorksheet('Draft Prep', { views: [{ showGridLines: false }] });
  const list = wb.addWorksheet('Champions', { state: 'hidden' });
  const names = [...champs.values()].map(c => c.name);
  names.forEach((n, i) => (list.getCell(i + 1, 1).value = n));
  const dropdown = `Champions!$A$1:$A$${names.length}`;

  // icons: fetch each champion used once
  const used = [...new Set(cards.flat().flatMap(c => Object.values(c.slots)).filter((k): k is string => !!k && champs.has(k)))];
  const imageId = new Map<string, number>();
  await Promise.all(used.map(async k => imageId.set(k, wb.addImage({ base64: await toBase64(champs.get(k)!.img), extension: 'png' }))));

  const widest = Math.max(...cards.map(g => g.length));
  for (let i = 0; i < widest * COLS; i++) ws.getColumn(i + 1).width = [4.5, 16, 16, 4.5, 2.5][i % COLS];

  ws.getCell(1, 1).value = `Draft Prep · ${series.teams[0]} vs ${series.teams[1]} · Bo${series.bestOf}`;
  ws.getCell(1, 1).font = { bold: true, size: 14 };
  ws.getCell(2, 1).value = `Exported ${new Date().toLocaleString()} · B = blue side, R = red side`;
  ws.getCell(2, 1).font = { italic: true, color: { argb: 'FF666666' } };

  let top = 4; // first row of the current game block (1-based)
  cards.forEach((gameCards, gi) => {
    const locked = [...fearlessLocked(series, gi)].map(k => champs.get(k)?.name ?? k);
    const head = ws.getCell(top, 1);
    head.value = `Game ${gi + 1}${locked.length ? ` · Fearless locked: ${locked.join(', ')}` : ''}`;
    head.font = { bold: true, size: 12 };
    gameCards.forEach((c, ci) => drawCard(ws, c, top + 1, ci * COLS + 1, imageId, champs, dropdown));
    top += 1 + CARD_ROWS + 2;
  });

  const buf = await wb.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `draft-prep-${series.teams.join('-vs-').replace(/[^\w-]+/g, '_')}.xlsx` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// One card block with its top-left at (row, col), both 1-based.
function drawCard(ws: ExcelJS.Worksheet, c: CardData, row: number, col: number, imageId: Map<string, number>, champs: Map<string, Champ>, dropdown: string) {
  const at = (r: number, k: number) => ws.getCell(row + r, col + k);
  const band = (r: number, text: string, bg: string, color = 'FF000000') => {
    ws.mergeCells(row + r, col, row + r, col + 3);
    Object.assign(at(r, 0), { value: text, fill: fill(bg), font: { bold: true, color: { argb: color } }, alignment: { horizontal: 'center', vertical: 'middle' }, border: thin });
  };

  // title, then team header (blue over icon+name, red over name+icon)
  ws.mergeCells(row, col, row, col + 3);
  Object.assign(at(0, 0), { value: c.title + (c.live ? ' (from organizer)' : ''), font: { bold: true, italic: c.live }, alignment: { vertical: 'middle' } });
  ws.mergeCells(row + 1, col, row + 1, col + 1);
  ws.mergeCells(row + 1, col + 2, row + 1, col + 3);
  Object.assign(at(1, 0), { value: c.blue, fill: fill(C.blueHead), font: { bold: true, color: { argb: C.white } }, alignment: { horizontal: 'center', vertical: 'middle' }, border: thin });
  Object.assign(at(1, 2), { value: c.red, fill: fill(C.redHead), font: { bold: true, color: { argb: C.white } }, alignment: { horizontal: 'center', vertical: 'middle' }, border: thin });

  let r = 2;
  for (const p of PHASES) {
    band(r++, p.label, C.phase);
    for (const n of p.ns) {
      ws.getRow(row + r).height = 20;
      (['blue', 'red'] as const).forEach(side => {
        const k = c.slots[slotKey(side, p.kind, n)] ?? null;
        const iconCol = side === 'blue' ? 0 : 3, nameCol = side === 'blue' ? 1 : 2;
        Object.assign(at(r, iconCol), { fill: fill(side === 'blue' ? C.blueTint : C.redTint), border: thin });
        const cell = at(r, nameCol);
        Object.assign(cell, { value: k ? champs.get(k)?.name ?? k : null, fill: fill(C.white), border: thin, alignment: { horizontal: 'center', vertical: 'middle' } });
        cell.dataValidation = { type: 'list', allowBlank: true, formulae: [dropdown], showErrorMessage: true, errorTitle: 'Champion', error: 'Pick a champion from the list' };
        if (k && imageId.has(k)) ws.addImage(imageId.get(k)!, { tl: { col: col - 1 + iconCol + 0.12, row: row - 1 + r + 0.1 }, ext: { width: 22, height: 22 }, editAs: 'oneCell' });
      });
      r++;
    }
  }
  band(r++, 'Notes', C.notes, C.white);
  ws.mergeCells(row + r, col, row + r + 1, col + 3);
  Object.assign(at(r, 0), { value: c.notes || null, fill: fill(C.notes), font: { bold: true, color: { argb: C.white } }, alignment: { horizontal: 'center', vertical: 'middle', wrapText: true }, border: thin });
}
