import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateGate, fetchJson, fetchPayload, routeMatrix, searchPlaces } from '../server/amap/client.ts';
import { demoParticipants, demoVenues } from '../server/demo.ts';

const filters={cuisine:'',budget:null,maxMinutes:null,date:'',time:''};
test('rate gate spaces parallel starts and honours cancellation',async()=>{
  const gate=createRateGate(35);const starts:number[]=[],from=Date.now();
  await Promise.all([1,2,3].map(async()=>{await gate();starts.push(Date.now());}));
  // Each start keeps its place in the queue; a busy computer can only make it later, never earlier.
  starts.forEach((at,i)=>assert.ok(at-from>=i*35-3,`start ${i} after ${at-from} ms`));
  const aborted=new AbortController();aborted.abort();await assert.rejects(gate(aborted.signal));
});
test('HTTP 200 with a Gaode entitlement error is rejected without leaking upstream text',async()=>{
  process.env.ENABLE_LIVE_APIS='true';process.env.AMAP_WEB_KEY='test-secret';
  const mock=(async()=>new Response(JSON.stringify({status:'0',infocode:'10012',info:'example contains test-secret'}))) as typeof fetch;
  await assert.rejects(searchPlaces([121.44,31.22],500,filters,mock),error=>{
    assert.ok(error instanceof Error);assert.match(error.message,/10012/);assert.ok(!error.message.includes('test-secret'));return true;
  });
});
test('malformed provider JSON fails explicitly',async()=>{
  const mock=(async()=>new Response('<html>error</html>')) as typeof fetch;
  await assert.rejects(fetchJson('https://example.invalid',{},mock));
});
test('SDK proxy can preserve JSONP rather than attempting JSON parsing',async()=>{
  const mock=(async()=>new Response('amap_callback({"ok":true})',{headers:{'Content-Type':'application/javascript'}})) as typeof fetch;
  const result=await fetchPayload('https://example.invalid',{},mock);assert.equal(result.body.toString(),'amap_callback({"ok":true})');
});
test('failed routes retain error status and null times',async()=>{
  const mock=(async()=>new Response(JSON.stringify({status:'0',infocode:'10012'}))) as typeof fetch;
  const routes=await routeMatrix(demoParticipants.slice(0,2),demoVenues.slice(0,1),filters,mock);
  assert.equal(routes.length,2);assert.ok(routes.every(r=>r.status==='error'&&r.durationSeconds===null));
});
test('an aborted group plan schedules no more provider requests',async()=>{
  const controller=new AbortController();controller.abort();let calls=0;
  const mock=(async()=>{calls++;throw new Error('must not run');}) as typeof fetch;
  const routes=await routeMatrix(demoParticipants,demoVenues,filters,mock,controller.signal);
  assert.deepEqual(routes,[]);assert.equal(calls,0);
});

test('a nearby transit rider gets a walking route; far riders keep transit', async () => {
  const { effectiveMode } = await import('../server/amap/client.ts');
  const venue = { id: 'v', name: 'V', type: 'x', point: [121.4500, 31.2200], address: '', phone: null, cost: null, hours: null, entrance: null, distance: null, source: 'amap' } as any;
  const near = { id: 'a', name: 'A', point: [121.4520, 31.2230], mode: 'transit' } as any;   // ~400 m
  const mid = { ...near, point: [121.4580, 31.2250] };                                      // ~950 m
  const far = { ...near, point: [121.4900, 31.2400] };                                      // ~4.5 km
  assert.equal(effectiveMode(near, venue), 'walking');
  assert.equal(effectiveMode(mid, venue), 'walking');
  assert.equal(effectiveMode(far, venue), 'transit');
  assert.equal(effectiveMode({ ...near, mode: 'driving' }, venue), 'driving');
});

test('cyclists use Gaode v5 bicycling; duration can sit on the path itself; photos stay on Gaode hosts', async () => {
  const { routeRequest } = await import('../server/amap/client.ts');
  const { normalizeRoute, photoUrl } = await import('../server/amap/normalize.ts');
  const venue = { id: 'v', name: 'V', type: 'x', point: [121.45, 31.22], address: '', phone: null, cost: null, hours: null, entrance: null, distance: null, source: 'amap' } as any;
  const filters = { cuisine: '', budget: null, maxMinutes: null, date: '', time: '' };
  assert.equal(routeRequest({ id: 'a', name: 'A', point: [121.44, 31.23], mode: 'bicycling' } as any, venue, filters).path, '/v5/direction/bicycling');
  const r = normalizeRoute({ route: { paths: [{ distance: '2100', duration: '540', steps: [{ polyline: '121.44,31.23;121.45,31.22' }] }] } }, 'bicycling', 'a', 'v');
  assert.equal(r.status, 'ok'); assert.equal(r.durationSeconds, 540); assert.equal(r.legs[0].type, 'bicycling');
  assert.equal(photoUrl([{ url: 'http://store.is.autonavi.com/showpic/abc' }]), 'https://store.is.autonavi.com/showpic/abc');
  assert.equal(photoUrl([{ url: 'https://evil.example/x.jpg' }]), null);
  assert.equal(photoUrl(undefined), null);
});

