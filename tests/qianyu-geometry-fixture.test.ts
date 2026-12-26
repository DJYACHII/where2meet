import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { qianyuGeometry, qianyuProvider } from '../server/qianyu/provider.ts';
import { validateMultiPolygon, inZone } from '../server/qianyu/geometry.ts';
import { diagnosticZone } from '../scripts/qianyu-diagnostic.ts';
import { createReachService } from '../server/qianyu/service.ts';
import { mockProvider } from '../server/qianyu/provider.ts';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/qianyu-isochrone-result.sanitized.json', import.meta.url), 'utf8'));
const input = { point: [121.475, 31.232] as [number, number], mode: 'walking' as const, minutes: 15 };

test('strict extractor on the sanitized fixture of the real result shape', () => {
  const zone = validateMultiPolygon(qianyuGeometry(fixture.data.result, input));
  assert.equal(zone.length, 1); assert.equal(zone[0].length, 1);
  assert.ok(inZone(input.point, zone));
  const bad = (patch: Record<string, unknown>) => () => qianyuGeometry({ ...fixture.data.result, ...patch }, input);
  assert.throws(bad({ polygonFormat: 'geojson' }), /polygonFormat/);
  assert.throws(bad({ polygon: '' }), /missing/);
  assert.throws(bad({ polygon: '121.4,31.2;121.5,31.2|121.4,31.3;121.5,31.3' }), /unexpected characters/, 'possible multi-ring encodings are refused, not guessed');
  assert.throws(bad({ polygon: '121.4,31.2;121.5;121.4,31.3' }), /malformed/);
  assert.throws(bad({ travelTimeMinutes: 20 }), /echoed/);
  assert.throws(bad({ transportModeCode: 1 }), /echoed/);
  assert.throws(bad({ location: '121.5,31.2' }), /echoed location differs/);
  for (const location of ['garbage', 'NaN,NaN', '121.475', '121.475,31.232,0', '121.475,', ',31.232', '0x1,31.232', '']) assert.throws(bad({ location }), /echoed location (malformed|differs)/, `rejects ${JSON.stringify(location)}`);
  assert.throws(bad({ location: undefined }), /echoed location missing/);
  assert.throws(bad({ location: [121.475, 31.232] }), /echoed location missing/);
  assert.throws(() => qianyuGeometry({ count: 10 }, input), /polygonFormat/);
});

test('live adapter end to end on the fixture envelope (mocked fetch)', async () => {
  const fetcher = (async (url: string) => {
    const p = new URL(url).pathname;
    if (p.endsWith('/submit/isochrone')) return Response.json({ code: 0, data: { taskId: 'task-placeholder', taskType: 'ISOCHRONE_TASK' } });
    if (p.endsWith('/task/status')) return Response.json({ code: 0, data: { taskId: 'task-placeholder', status: 2, phase: 'COMPLETED', type: 'ISOCHRONE_TASK' } });
    return Response.json(fixture);
  }) as unknown as typeof fetch;
  const r = await qianyuProvider({ key: 'k', fetcher, extractGeometry: qianyuGeometry, pollMs: 1 }).isochrone(input);
  assert.ok(inZone(input.point, r.rings));
});

test('captured diagnostic is reused for free (cache seed), if present on this machine', t => {
  const dir = mkdtempSync(join(tmpdir(), 'qy-seed-'));
  writeFileSync(join(dir, '.meetpoint-qianyu-diagnostic.json'), JSON.stringify({ version: 1, phase: 'done', requestId: 'r', createdAt: new Date().toISOString(), capturedAt: new Date().toISOString(), receipt: { taskId: 'task-placeholder', taskType: 'ISOCHRONE_TASK' }, request: {} }));
  writeFileSync(join(dir, '.meetpoint-qianyu-diagnostic-result.json'), JSON.stringify(fixture));
  const z = diagnosticZone(dir)!;
  assert.ok(z && inZone(input.point, z.rings));
  const svc = createReachService({ mock: mockProvider(1), live: mockProvider(1), pilotCredits: 1000, seed: [{ ...z.input, rings: z.rings, fetchedAt: z.capturedAt, providerTaskId: z.taskId }] });
  const est = svc.estimate({ provider: 'live', participants: [{ id: 'a', ...input }, { id: 'b', point: [121.48, 31.23], mode: 'walking', minutes: 15 }] }, 'ip', true);
  assert.equal(est.items[0].cached, true); assert.equal(est.items[0].credits, 0); assert.equal(est.totalCredits, 250);
  // Where it was made, the real captured result also parses strictly.
  const root = fileURLToPath(new URL('..', import.meta.url));
  if (!existsSync(join(root, '.meetpoint-qianyu-diagnostic-result.json'))) { t.diagnostic('real diagnostic result not on this machine; skipped'); return; }
  const real = diagnosticZone(root);
  assert.ok(real, 'real result parses'); assert.ok(inZone(input.point, real!.rings), 'origin inside the real zone');
});
