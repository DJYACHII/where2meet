import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runDiagnostic, sanitize, diagnosticSpend } from '../scripts/qianyu-diagnostic.ts';
import { createReachService } from '../server/qianyu/service.ts';
import { mockProvider } from '../server/qianyu/provider.ts';

const KEY = 'qy-diag-secret-key';
const BASE = 'https://aicloud.amap.com/rest/api/qianyu';
function fake(dir: string, o: { submit?: any; statuses?: any[]; result?: any; throwOnSubmit?: boolean } = {}) {
  const calls: { url: string; init: RequestInit; stateAtCall: any; ledgerAtCall: any }[] = [];
  let i = 0;
  const fetcher = (async (url: string, init: RequestInit) => {
    const st = join(dir, '.meetpoint-qianyu-diagnostic.json'), lg = join(dir, '.meetpoint-qianyu.json');
    calls.push({ url, init, stateAtCall: existsSync(st) ? JSON.parse(readFileSync(st, 'utf8')) : null, ledgerAtCall: existsSync(lg) ? JSON.parse(readFileSync(lg, 'utf8')) : null });
    const reply = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    const p = new URL(url).pathname;
    if (p.endsWith('/task/submit/isochrone')) { if (o.throwOnSubmit) throw new Error('socket hang up'); return reply(o.submit ?? { code: 0, data: { taskId: 'T1', taskType: 'ISOCHRONE_TASK' } }); }
    if (p.endsWith('/task/status')) { const s = o.statuses ?? [{ code: 0, data: { taskId: 'T1', status: 2, type: 'ISOCHRONE_TASK' } }]; return reply(s[Math.min(i++, s.length - 1)]); }
    if (p.endsWith('/task/result')) return reply(o.result ?? { code: 0, data: { taskId: 'T1', status: 2, result: { polygon: '121.47,31.23;121.48,31.23;121.48,31.24', file: 'https://oss.example.com/x/iso.geojson?Signature=abc' } } });
    return reply({ code: 404 });
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}
const dir = () => mkdtempSync(join(tmpdir(), 'qy-diag-'));

test('dry run and missing key never touch the network', async () => {
  const d = dir(), f = fake(d);
  assert.equal((await runDiagnostic({ dir: d, key: KEY, fetcher: f.fetcher })).outcome, 'dry-run');
  assert.equal((await runDiagnostic({ dir: d, key: KEY, approve: 1000, fetcher: f.fetcher })).outcome, 'dry-run', 'only exactly 250 is accepted');
  assert.equal((await runDiagnostic({ dir: d, approve: 250, fetcher: f.fetcher })).outcome, 'no-key');
  assert.equal(f.calls.length, 0);
  assert.ok(!existsSync(join(d, '.meetpoint-qianyu-diagnostic.json')));
});

test('approved run: one submit, durable state and ledger before submit, free polling, sanitized report, reuse', async () => {
  const d = dir();
  const f = fake(d, { statuses: [{ code: 0, data: { taskId: 'T1', status: 0, type: 'ISOCHRONE_TASK' } }, { code: 0, data: { taskId: 'T1', status: 2, type: 'ISOCHRONE_TASK' } }] });
  const lines: string[] = [];
  const r = await runDiagnostic({ dir: d, key: KEY, approve: 250, fetcher: f.fetcher, pollMs: 1, log: l => lines.push(l) });
  assert.equal(r.outcome, 'captured');
  const submits = f.calls.filter(c => c.url.endsWith('/task/submit/isochrone'));
  assert.equal(submits.length, 1);
  const before = submits[0];
  assert.equal(before.stateAtCall.phase, 'submitting');
  const body = JSON.parse(String(before.init.body));
  assert.equal(body.requestId, before.stateAtCall.requestId, 'requestId persisted before submit');
  assert.deepEqual(body.request, { location: '121.475,31.232', travelTimeMinutes: 15, transportModeCode: 2 });
  assert.equal(diagnosticSpend(d).credits, 250);
  for (const c of f.calls) { assert.ok(c.url.startsWith(BASE)); assert.equal((c.init.headers as any).key, KEY); assert.ok(!c.url.includes(KEY)); }
  for (const c of f.calls.slice(1)) { const u = new URL(c.url); assert.equal(u.searchParams.get('taskId'), 'T1'); assert.equal(u.searchParams.get('taskType'), 'ISOCHRONE_TASK'); assert.equal(c.init.method, 'GET'); }
  assert.ok(!f.calls.some(c => c.url.includes('oss.example.com')), 'download references are not fetched');
  const resultFile = join(d, '.meetpoint-qianyu-diagnostic-result.json');
  assert.equal(statSync(resultFile).mode & 0o777, 0o600);
  assert.equal(statSync(join(d, '.meetpoint-qianyu-diagnostic.json')).mode & 0o777, 0o600);
  const text = JSON.stringify(r.report) + lines.join('\n');
  for (const secret of [KEY, 'Signature', '121.47,31.23', '/x/iso']) assert.ok(!text.includes(secret), `report hides ${secret}`);
  const rep: any = r.report;
  assert.deepEqual(rep.data.result.file, { type: 'url', host: 'oss.example.com', extension: 'geojson', hasQuery: true });
  assert.equal(rep.data.result.polygon.looksLike, 'coordinate list');
  const saved = JSON.parse(readFileSync(join(d, '.meetpoint-qianyu-diagnostic.json'), 'utf8'));
  assert.deepEqual(saved.receipt, { taskId: 'T1', taskType: 'ISOCHRONE_TASK' }); assert.equal(saved.phase, 'done');
  // The server counts the diagnostic against its caps.
  const svc = createReachService({ mock: mockProvider(1), live: mockProvider(1), pilotCredits: 250, externalSpend: () => diagnosticSpend(d) });
  assert.equal(svc.budget().pilot.used, 250);
  const again = await runDiagnostic({ dir: d, key: KEY, approve: 250, fetcher: f.fetcher });
  assert.equal(again.outcome, 'reused'); assert.equal(f.calls.filter(c => c.url.endsWith('/task/submit/isochrone')).length, 1);
});

test('resumes polling the same task without resubmitting', async () => {
  const d = dir();
  const f = fake(d, { statuses: [{ code: 0, data: { taskId: 'T1', status: 1, type: 'ISOCHRONE_TASK' } }] });
  assert.equal((await runDiagnostic({ dir: d, key: KEY, approve: 250, fetcher: f.fetcher, pollMs: 1, maxWaitMs: 20 })).outcome, 'pending');
  const f2 = fake(d);
  assert.equal((await runDiagnostic({ dir: d, key: KEY, fetcher: f2.fetcher })).outcome, 'captured', 'resume needs no approval flag: it is free');
  assert.equal(f2.calls.filter(c => c.url.endsWith('/task/submit/isochrone')).length, 0);
});

test('ambiguous submit stops for good; failed task is not resubmitted; concurrent runs cannot double-submit', async () => {
  for (const variant of [{ throwOnSubmit: true }, { submit: { code: 50001, message: `no ${KEY}` } }, { submit: { code: 0, data: {} } }]) {
    const d = dir(), f = fake(d, variant), lines: string[] = [];
    assert.equal((await runDiagnostic({ dir: d, key: KEY, approve: 250, fetcher: f.fetcher, log: l => lines.push(l) })).outcome, 'ambiguous');
    assert.ok(!lines.join().includes(KEY));
    assert.equal((await runDiagnostic({ dir: d, key: KEY, approve: 250, fetcher: f.fetcher })).outcome, 'ambiguous');
    assert.equal(f.calls.length, 1, 'never retried');
    assert.equal(diagnosticSpend(d).credits, 250, 'ambiguous credits stay counted');
  }
  const d = dir(), f = fake(d, { statuses: [{ code: 0, data: { taskId: 'T1', status: 3, type: 'ISOCHRONE_TASK' } }] });
  assert.equal((await runDiagnostic({ dir: d, key: KEY, approve: 250, fetcher: f.fetcher, pollMs: 1 })).outcome, 'failed');
  assert.equal((await runDiagnostic({ dir: d, key: KEY, approve: 250, fetcher: f.fetcher })).outcome, 'failed');
  assert.equal(f.calls.filter(c => c.url.endsWith('/task/submit/isochrone')).length, 1);
  assert.equal(diagnosticSpend(d).credits, 0, 'explicit task failure (status 3) is not charged');
  // A crash between state creation and submit result leaves 'submitting': treated as ambiguous, no submit.
  const d2 = dir(), f2 = fake(d2);
  writeFileSync(join(d2, '.meetpoint-qianyu-diagnostic.json'), JSON.stringify({ version: 1, phase: 'submitting', requestId: 'r', createdAt: '', request: {} }));
  assert.equal((await runDiagnostic({ dir: d2, key: KEY, approve: 250, fetcher: f2.fetcher })).outcome, 'ambiguous');
  assert.equal(f2.calls.length, 0);
  // Two runs at once: exactly one submit.
  const d3 = dir(), f3 = fake(d3);
  const [a, b] = await Promise.all([runDiagnostic({ dir: d3, key: KEY, approve: 250, fetcher: f3.fetcher, pollMs: 1 }), runDiagnostic({ dir: d3, key: KEY, approve: 250, fetcher: f3.fetcher, pollMs: 1 })]);
  assert.equal(f3.calls.filter(c => c.url.endsWith('/task/submit/isochrone')).length, 1);
  assert.ok([a.outcome, b.outcome].includes('locked') || [a.outcome, b.outcome].includes('ambiguous'));
});

test('sanitize keeps structure only', () => {
  const s: any = sanitize({ a: [[1.5, 2], [3, 4]], b: 'abc', c: null, d: { e: true } });
  assert.deepEqual(s, { a: { type: 'array', length: 2, first: { type: 'array', length: 2, first: 'number' } }, b: { type: 'string', length: 3 }, c: 'null', d: { e: 'boolean' } });
});
