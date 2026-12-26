// Coordinates of the places in the comparison of 24 Dec (free Gaode search by name). Needed to test them against the zones.
import { readFileSync, writeFileSync } from 'node:fs';
process.env.MAX_PROVIDER_CALLS = '500';
const { findByName } = await import('../../../server/amap/client.ts'), rows = JSON.parse(readFileSync(new URL('../2026-12-24/results.json', import.meta.url), 'utf8')), out: Record<string, any> = {};
for (const r of rows) for (const m of ['ours', 'minTotal', 'midpoint']) { const n = r[m].name; if (out[n] !== undefined) continue; const hit = (await findByName(n, undefined)).find(v => v.name === n); out[n] = hit ? hit.point : null; }
writeFileSync(new URL('places.json', import.meta.url), JSON.stringify(out, null, 1)); console.log(Object.values(out).filter(Boolean).length, 'of', Object.keys(out).length, 'found; missing:', Object.keys(out).filter(k => !out[k]).join(', ') || 'none');
