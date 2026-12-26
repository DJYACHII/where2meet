import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server/index.ts';
import { budgets } from '../server/budget.ts';
import { usage } from '../server/amap/client.ts';

async function startServer(t: any) {
  process.env.ENABLE_LIVE_APIS = 'true';
  process.env.AMAP_WEB_KEY = 'test-web-secret';
  process.env.AMAP_JS_KEY = 'test-public-js-key';
  process.env.AMAP_JS_SECURITY_CODE = 'test-security-code';
  process.env.TRUST_PROXY = 'true';
  const upstream: URL[] = [];
  const jsonp = 'amap_callback({"status":"1","polylines":[]})';
  const server = createApp(async raw => {
    upstream.push(new URL(String(raw)));
    return new Response(jsonp, {headers: {'Content-Type': 'application/javascript'}});
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => {server.closeAllConnections(); server.close(() => resolve());}));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const query = new URLSearchParams({key: 'test-public-js-key', location: '121.45,31.22', time: '30', strategy: '2', extensions: 'all', callback: 'amap_callback'});
  const url = `${base}/_AMapService/v3/direction/reachcircle?${query}`;
  return {base, url, upstream, jsonp};
}

test('ArrivalRange preserves JSONP and parameters, uses map budget and obeys per-IP limits', async t => {
  process.env.MAX_PROVIDER_CALLS = '1000';
  process.env.MAX_IP_PROVIDER_CALLS = '1';
  const {base, url, upstream, jsonp} = await startServer(t);
  const before = budgets().spent;
  const mapCalls = usage.mapProxy;
  const headers = {'X-Forwarded-For': '1.2.3.4'};
  const result = await fetch(url, {headers});
  assert.equal(result.status, 200);
  assert.match(result.headers.get('Content-Type')!, /javascript/);
  assert.equal(await result.text(), jsonp);
  assert.equal(upstream.length, 1);
  assert.equal(upstream[0].origin, 'https://restapi.amap.com');
  assert.equal(upstream[0].pathname, '/v3/direction/reachcircle');
  for (const [name, value] of Object.entries({location: '121.45,31.22', time: '30', strategy: '2', extensions: 'all', callback: 'amap_callback', jscode: 'test-security-code', key: 'test-public-js-key'})) {
    assert.equal(upstream[0].searchParams.get(name), value);
  }
  assert.ok(!String(upstream[0]).includes('test-web-secret'));
  assert.equal(budgets().spent.map, before.map + 1);
  assert.equal(budgets().spent.plan, before.plan);
  assert.equal(usage.mapProxy, mapCalls + 1);
  const blocked = await fetch(url, {headers});
  assert.equal(blocked.status, 429);
  assert.equal((await blocked.json()).code, 'IP_CALL_LIMIT');
  assert.equal(upstream.length, 1);
  const forbidden = await fetch(base + '/_AMapService/v3/arbitrary?key=test-public-js-key', {headers: {'X-Forwarded-For': '2.3.4.5'}});
  assert.equal(forbidden.status, 404);
  assert.equal(upstream.length, 1);
});

test('ArrivalRange also stops at the shared map budget before contacting Gaode', async t => {
  // Allocate exactly one more map call, independently of earlier test spending.
  process.env.MAX_PROVIDER_CALLS = String((budgets().spent.map + 1) * 10);
  process.env.MAX_IP_PROVIDER_CALLS = '100';
  const {url, upstream} = await startServer(t);
  const headers = {'X-Forwarded-For': '3.4.5.6'};
  assert.equal((await fetch(url, {headers})).status, 200);
  const blocked = await fetch(url, {headers});
  assert.equal(blocked.status, 429);
  assert.equal((await blocked.json()).code, 'CALL_LIMIT');
  assert.equal(upstream.length, 1);
});
