// Fairness benchmark on the current search. Same 12 groups and rules as on 12 Dec 2026, live Gaode data, about 400 free requests.
// node --env-file=.env docs/benchmark/2026-12-24/run.ts
import { readFileSync, writeFileSync } from 'node:fs';
process.env.MAX_PROVIDER_CALLS = '2000'; process.env.QIANYU_LIVE = 'false';
const { smartPlan } = await import('../../../server/smart.ts'), { planInput } = await import('../../../server/validation.ts');
const { findPlaces, routeMatrix, suggestPlaces, usage } = await import('../../../server/amap/client.ts');
const here = new URL('./', import.meta.url), groups = JSON.parse(readFileSync(new URL('../results.json', here), 'utf8')), spot = new Map<string, any>();
const point = async (name: string) => { if (!spot.has(name)) { const f = await suggestPlaces(/站|广场|大学|城/.test(name) ? name : `${name}地铁站`); spot.set(name, f[0]!.point); } return spot.get(name); };
const when = { cuisine: '', budget: null, maxMinutes: null, date: '2026-12-30', time: '18:30' }, rows: any[] = [];
const sum = (name: string, t: number[]) => ({ name, times: t.map(x => +x.toFixed(1)), longest: Math.max(...t), total: t.reduce((a, b) => a + b, 0), spread: Math.max(...t) - Math.min(...t), over60: t.filter(x => x > 60).length });
for (const g of groups) {
  const people = []; for (const [i, name] of g.people.entries()) people.push({ id: `p${i}`, name, point: await point(name), mode: 'transit' });
  const constraints = { ...when, cuisine: g.cuisine }, centre = [0, 1].map(a => people.reduce((s, p) => s + p.point[a], 0) / people.length) as [number, number];
  const plan = await smartPlan({ ...planInput({ provider: 'live', objective: 'fair', smart: true, radius: 1500, areaMode: 'group', candidateLimit: 6, center: centre, participants: people, constraints }) } as any);
  const mins = (routes: any[]) => people.map(p => routes.find(r => r.participantId === p.id).durationSeconds / 60), full = plan.ranked.filter((r: any) => r.maxSeconds !== null), fit = full.filter((r: any) => r.eligible), pool = fit.length ? fit : full;
  const total = [...pool].sort((a: any, b: any) => a.totalSeconds - b.totalSeconds)[0];
  // Midpoint: the matching place closest to the middle of the map, then measured with the same Gaode routes.
  const near = (await findPlaces(centre, 3000, { keyword: g.cuisine, types: '050000', nearest: true }))[0] ?? (await findPlaces(centre, 9000, { keyword: g.cuisine, types: '050000', nearest: true }))[0];
  const back = await routeMatrix(people as any, [near!], constraints as any, fetch, undefined, true);
  rows.push({ g: g.g, cuisine: g.cuisine, people: g.people, compared: pool.length, ours: sum(pool[0].venue.name, mins(pool[0].routes)), minTotal: sum(total.venue.name, mins(total.routes)), midpoint: sum(near!.name, mins(back)) });
  console.log(g.g, g.cuisine, g.people.join('/'), '|', ...['ours', 'minTotal', 'midpoint'].map(m => `${rows.at(-1)[m].longest.toFixed(1)}/${rows.at(-1)[m].total.toFixed(0)}`));
}
writeFileSync(new URL('results.json', here), JSON.stringify(rows, null, 1));
const avg = (m: string, k: string) => rows.reduce((s, r) => s + r[m][k], 0) / rows.length;
for (const m of ['ours', 'minTotal', 'midpoint']) console.log(m, ['longest', 'total', 'spread'].map(k => `${k} ${avg(m, k).toFixed(1)}`).join('  '), 'over60', rows.reduce((s, r) => s + r[m].over60, 0));
for (const b of ['midpoint', 'minTotal']) { const d = rows.map(r => r[b].longest - r.ours.longest); console.log('vs', b, 'saved avg', (d.reduce((a, x) => a + x, 0) / d.length).toFixed(1), 'max', Math.max(...d).toFixed(1), 'better', d.filter(x => x > .5).length, 'equal', d.filter(x => Math.abs(x) <= .5).length, 'worse', d.filter(x => x < -.5).length); }
console.log('starts', JSON.stringify([...spot])); console.log('requests', usage.total);
