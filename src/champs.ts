// Champion names and icons from Riot's public Data Dragon CDN, keyed like stats.ts key().
// Used by the prep sheet (prep.ts) and its Excel export.
import { key } from './stats.ts';

export type Champ = { key: string; name: string; img: string };
export const DD = 'https://ddragon.leagueoflegends.com';

export async function loadChamps(): Promise<Map<string, Champ>> {
  const [ver] = await (await fetch(`${DD}/api/versions.json`)).json();
  const { data } = await (await fetch(`${DD}/cdn/${ver}/data/en_US/champion.json`)).json();
  return new Map(Object.values<any>(data)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(c => [key(c.name), { key: key(c.name), name: c.name, img: `${DD}/cdn/${ver}/img/champion/${c.image.full}` }]));
}
