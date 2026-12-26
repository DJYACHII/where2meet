import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server/index.ts';
import { demoParticipants, demoVenues } from '../server/demo.ts';

test('new APIs validate input, discard unusable suggestions, and enforce separate client quotas', async t => {
  process.env.ENABLE_LIVE_APIS = 'true';
  process.env.AMAP_WEB_KEY = 'test';
  process.env.MAX_PROVIDER_CALLS = '1000';
  process.env.MAX_IP_PROVIDER_CALLS = '4';
  process.env.TRUST_PROXY = 'true';
  let calls = 0;
  const server = createApp(async raw => {
    calls++;
    const url = new URL(String(raw));
    if (url.pathname.includes('inputtips')) {
      assert.equal(url.searchParams.get('citylimit'), 'true');
      return Response.json({status: '1', infocode: '10000', tips: [
        {name: '徐家汇', address: [], location: '121.44,31.2', typecode: '150500'},
        {name: 'Unlocated line', location: []},
        {name: 'Outside Shanghai', location: '116.4,39.9'},
      ]});
    }
    return Response.json({status: '1', infocode: '10000', route: {transits: [{cost: {duration: '1200'}, walking_distance: '603', segments: []}]}});
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => {server.closeAllConnections(); server.close(() => resolve());}));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const headers = {'Content-Type': 'application/json', 'X-Forwarded-For': '1.2.3.4'};
  const suggestions = await fetch(base + '/api/places/suggest?q=徐家汇&city=021', {headers});
  assert.equal(suggestions.status, 200);
  const found = await suggestions.json();
  assert.equal(found.length, 1);
  assert.equal(found[0].address, '');
  assert.deepEqual(found[0].point, [121.44, 31.2]);
  assert.equal((await fetch(base + '/api/places/suggest?q=徐家汇&city=010', {headers})).status, 400);
  assert.equal((await fetch(base + '/api/family/compare', {method: 'POST', headers, body: '{}'})).status, 404); // family mode is gone
  for (const q of ['静安寺']) assert.equal((await fetch(base + '/api/places/suggest?q=' + q, {headers})).status, 200);
  assert.equal(calls, 2);
  const limited = await fetch(base + '/api/places/suggest?q=徐家汇', {headers});
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).code, 'IP_CALL_LIMIT');
  assert.equal(calls, 2);
  assert.equal((await fetch(base + '/api/places/suggest?q=徐家汇', {headers: {'X-Forwarded-For': '4.3.2.1'}})).status, 200);
});
