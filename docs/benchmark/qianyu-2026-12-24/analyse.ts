// Compares the 33 Qianyu zones with the places and Gaode routes of the 24 Dec comparison. Free: reads saved results only.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { intersectZones, inZone } from '../../../server/qianyu/geometry.ts';
const here = (f: string) => new URL(f, import.meta.url), json = (f: string) => JSON.parse(readFileSync(here(f), 'utf8'));
const own = here('../../../.meetpoint-qianyu-study/ledger.json');
if (existsSync(own)) { const l = JSON.parse(readFileSync(own, 'utf8')); writeFileSync(here('zones.json'), JSON.stringify(Object.fromEntries(Object.entries(l).map(([k, v]: any) => [k, { point: v.point, mode: v.mode, minutes: v.minutes, at: v.at, rings: v.rings }])))); }
const zones = json('zones.json'), places = json('places.json'), rows = json('../2026-12-24/results.json');
const area = (rings: any) => { let s = 0; for (const p of rings) p.forEach((r: any, i: number) => { let a = 0; for (let k = 1; k < r.length; k++) a += (r[k][0] * r[k - 1][1] - r[k - 1][0] * r[k][1]) * 95.2 * 110.6; s += (i ? -1 : 1) * Math.abs(a / 2); }); return s; };
const out: any = { groups: [], people: { bothYes: 0, bothNo: 0, zoneOnly: 0, routeOnly: 0 }, mixed: [] };
for (const r of rows) {
  const z = r.people.map((n: string) => zones[`${n}|transit|45`].rings), o = intersectZones(z), km2 = o.cells * (o.cellMeters / 1000) ** 2, g: any = { g: r.g, people: r.people, cuisine: r.cuisine, overlap: o.status, km2: +km2.toFixed(1) };
  for (const m of ['ours', 'minTotal', 'midpoint']) { const p = places[r[m].name], inside = z.map((q: any) => inZone(p, q)); g[m] = { insideAll: inside.every(Boolean), longest: +r[m].longest.toFixed(1) };
    r[m].times.forEach((t: number, i: number) => { if (m === 'ours') { const a = inside[i], b = t <= 45; out.people[a && b ? 'bothYes' : !a && !b ? 'bothNo' : a ? 'zoneOnly' : 'routeOnly']++; } }); }
  out.groups.push(g);
}
for (const people of [['徐家汇', '陆家嘴', '五角场'], ['虹桥火车站', '中山公园', '世纪公园']]) for (const mode of ['bicycling', 'driving']) { const z = people.map(n => zones[`${n}|${mode}|30`].rings), o = intersectZones(z); out.mixed.push({ people, mode, status: o.status, km2: +(o.cells * (o.cellMeters / 1000) ** 2).toFixed(1), each: z.map(q => +area(q).toFixed(0)) }); }
out.transitArea = Object.fromEntries(Object.entries(zones).filter(([k]) => k.includes('transit')).map(([k, v]: any) => [k.split('|')[0], +area(v.rings).toFixed(0)]));
writeFileSync(here('results.json'), JSON.stringify(out, null, 1));
for (const g of out.groups) console.log(g.g, g.people.join('/'), g.overlap, g.km2, 'km2 | ours', g.ours.insideAll, g.ours.longest, '| mid', g.midpoint.insideAll, g.midpoint.longest);
console.log(out.people, JSON.stringify(out.mixed), JSON.stringify(out.transitArea));
