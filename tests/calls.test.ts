import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { callSummary, openCalls, record, resetCallsForTests } from '../server/calls.ts';
import { findByName } from '../server/amap/client.ts';

test('the call log counts every request and holds no key, words or positions; it survives a restart', async t => {
  process.env.ENABLE_LIVE_APIS = 'true'; process.env.AMAP_WEB_KEY = 'very-secret-key'; process.env.MAX_PROVIDER_CALLS = '1000'; t.after(resetCallsForTests);
  const file = join(mkdtempSync(join(tmpdir(), 'calls-')), 'calls.jsonl'); openCalls(file); let asked = '';
  const poi = (name: string, location: string, id: string) => ({ id, name, type: '风景名胜', typecode: '110101', location });
  const found = await findByName('人民公园', [121.47, 31.23], (async (u: any) => { asked = String(u); return Response.json({ status: '1', infocode: '10000', pois: [poi('人民公园停车场', '121.4701,31.2301', 'B1'), poi('小吃店(人民公园店)', '121.4702,31.2302', 'B2'), poi('人民公园', '121.4725,31.2325', 'B3')] }); }) as typeof fetch);
  assert.deepEqual(found.map(v => v.name), ['人民公园', '小吃店(人民公园店)'], 'the place itself first, no car parks'); assert.ok(!new URL(asked).searchParams.has('types'), 'any kind of place');
  await assert.rejects(findByName('xx', undefined, (async () => Response.json({ status: '0', infocode: '10003' })) as typeof fetch)); record('qwen', '/chat/completions?x=1', Date.now() - 40, 'ok');
  const log = readFileSync(file, 'utf8'); assert.equal(log.trim().split('\n').length, 3); assert.ok(!/very-secret-key|人民公园|121\.47|x=1/.test(log)); assert.match(log, /"result":"code 10003"/);
  const before = callSummary().days[0]!.services; assert.deepEqual(before.find(s => s.service === 'gaode /v5/place/text') && [before[0]!.calls, before[0]!.failed], [2, 1]);
  openCalls(file); assert.deepEqual(callSummary().days[0]!.services, before);
});
