import test from 'node:test';
import assert from 'node:assert/strict';
import { demoRoutes, demoParticipants, demoVenues } from '../server/demo.ts';
import { rankVenues } from '../server/ranking.ts';
import { constraints, parserOutput, planInput } from '../server/validation.ts';
import { normalizePlaces, normalizeRoute, fieldCoverage, polyline } from '../server/amap/normalize.ts';
import { routeRequest, searchPlaces, usage } from '../server/amap/client.ts';
import { escapeHtml } from '../public/map.js';

const filters = { cuisine: '', budget: null, maxMinutes: null, date: '', time: '' };
const routes = demoRoutes(demoParticipants, demoVenues);
test('3×3 demonstration: minimax picks B, total-time objective picks C', () => {
  assert.equal(routes.length, 9);
  const fair=rankVenues(demoVenues,demoParticipants,routes,filters,'fair');
  assert.equal(fair[0].venue.id,'demo-b');assert.equal(fair[0].maxSeconds,20*60);assert.equal(fair[0].totalSeconds,57*60);
  assert.equal(rankVenues(demoVenues,demoParticipants,routes,filters,'total')[0].venue.id,'demo-c');
});
test('missing, failed, zero and nonfinite routes cannot make a candidate win', () => {
  for(const invalid of [null,0,NaN,Infinity]){
    const broken=routes.map(r=>({...r,durationSeconds:r.venueId==='demo-b'&&r.participantId==='p1'?invalid:r.durationSeconds}));
    const ranked=rankVenues(demoVenues,demoParticipants,broken,filters,'fair');
    const candidate=ranked.find(r=>r.venue.id==='demo-b')!;
    assert.equal(candidate.eligible,false);assert.equal(candidate.maxSeconds,null);assert.notEqual(ranked[0].venue.id,'demo-b');
  }
  const missing=rankVenues(demoVenues,demoParticipants,routes.slice(1),filters,'fair').find(r=>r.venue.id==='demo-a')!;
  assert.equal(missing.eligible,false);
});
test('ties use total seconds; display rounding must not alter order', () => {
  const changed=routes.map(r=>({...r,durationSeconds:r.venueId==='demo-a'?1201:r.venueId==='demo-b'?1200:1500}));
  assert.equal(rankVenues(demoVenues,demoParticipants,changed,filters,'fair')[0].venue.id,'demo-b');
  const tie=routes.map(r=>({...r,durationSeconds:r.venueId==='demo-a'?(r.participantId==='p1'?1200:600):r.venueId==='demo-b'?1200:1500}));
  assert.equal(rankVenues(demoVenues,demoParticipants,tie,filters,'fair')[0].venue.id,'demo-a');
});
test('unknown prices remain unknown while known over-budget prices fail', () => {
  const ranked=rankVenues(demoVenues,demoParticipants,routes,{...filters,budget:125},'fair');
  assert.equal(ranked.find(r=>r.venue.id==='demo-b')!.eligible,false);
  const unknown=ranked.find(r=>r.venue.id==='demo-c')!;
  assert.equal(unknown.eligible,true);assert.ok(unknown.unknowns.includes('Average price unknown'));
});
test('max journey constraint produces explicit violations', () => {
  const ranked=rankVenues(demoVenues,demoParticipants,routes,{...filters,maxMinutes:15},'fair');
  assert.ok(ranked.every(r=>!r.eligible));assert.ok(ranked[0].violations.length);
});
test('normalizes sparse v5 POI fields without inventing price or hours', () => {
  const found=normalizePlaces({pois:[
    {id:'a',name:'A',location:'121.44,31.22',business:{cost:'150',tel:'123',opentime_week:'10:00-20:00'},navi:{entr_location:'121.4401,31.2201'}},
    {id:'b',name:'B',location:'121.45,31.23',business:{cost:[],tel:'',opentime_today:[]}},
    {id:'c',name:'C',location:'121.46,31.24',business:{cost:'0'}},
    {id:'invalid',name:'bad',location:'nope'},
  ]});
  assert.equal(found.length,3);assert.equal(found[1].cost,null);assert.equal(found[1].hours,null);assert.equal(found[2].cost,null);
  assert.deepEqual(fieldCoverage(found),{count:3,fields:{cost:1,hours:1,phone:1,entrance:1}});
});
test('v5 duration lives in cost.duration; no missing-duration fallback to zero', () => {
  const route=normalizeRoute({route:{paths:[{distance:'500',cost:{duration:'480'},steps:[{polyline:'121.4,31.2;121.41,31.21'}]}]}},'walking','p','v');
  assert.equal(route.durationSeconds,480);assert.equal(route.legs.length,1);
  const missing=normalizeRoute({route:{paths:[{distance:'500',duration:'123'}]}},'walking','p','v');
  assert.equal(missing.status,'unavailable');assert.equal(missing.durationSeconds,null);
});
test('transit legs retain walking connectors and one bus alternative', () => {
  const route=normalizeRoute({route:{transits:[{cost:{duration:'1200'},distance:'4000',segments:[{walking:{steps:[{polyline:'121.4,31.2;121.41,31.21'}]},bus:{buslines:[{polyline:'121.41,31.21;121.42,31.22'},{polyline:'121.9,31.9;122,32'}]}}]}]}},'transit','p','v');
  assert.equal(route.durationSeconds,1200);assert.deepEqual(route.legs.map(l=>l.type),['walking','transit']);assert.equal(route.legs[1].path[0][0],121.41);
});
test('transit v5 nested polyline objects produce walking and bus geometry', () => {
  const route=normalizeRoute({route:{transits:[{cost:{duration:'800'},distance:'1800',segments:[{walking:{steps:[{polyline:{polyline:'121.4,31.2;121.41,31.21'}}]},bus:{buslines:[{polyline:{polyline:'121.41,31.21;121.42,31.22'}}]}}]}]}},'transit','p','v');
  assert.equal(route.legs.length,2);assert.equal(route.legs[0].type,'walking');assert.equal(route.legs[1].type,'transit');assert.equal(route.legs[1].path.length,2);
});
test('polyline decoding rejects malformed coordinates', () => {
  assert.deepEqual(polyline('121.4,31.2;121.5,31.3'),[[121.4,31.2],[121.5,31.3]]);
  assert.deepEqual(polyline('121.4,31.2,121.5,31.3'),[[121.4,31.2],[121.5,31.3]]);
  assert.deepEqual(polyline('121.4,,31.2'),[]);
  assert.deepEqual(polyline('121.4,31.2;broken;121.5,31.3'),[]);
});
test('schema rejects unexpected model fields and malformed constraints', () => {
  assert.throws(()=>parserOutput({...filters,url:'https://attacker.test'}));
  assert.throws(()=>parserOutput({cuisine:''}));
  assert.throws(()=>constraints({...filters,date:'2026-02-30',time:'19:00'}));
  assert.throws(()=>constraints({...filters,date:'2026-12-10',time:''}));
  assert.throws(()=>constraints({...filters,budget:'150'}));
  assert.deepEqual(parserOutput(filters),filters);
});
test('planning input allows only 2–5 unique participants', () => {
  const input={provider:'demo',objective:'fair',participants:demoParticipants,constraints:filters,center:[121.44,31.22],radius:500};
  assert.equal(planInput(input).participants.length,3);
  assert.throws(()=>planInput({...input,participants:[demoParticipants[0]]}));
  assert.throws(()=>planInput({...input,participants:[demoParticipants[0],demoParticipants[0]]}));
  assert.throws(()=>planInput({...input,radius:100000}));
});
test('transit parameters use citycode and departure time; other modes omit date/time', () => {
  const f={...filters,date:'2026-12-10',time:'18:30'};
  const transit=routeRequest(demoParticipants[0],demoVenues[0],f);
  assert.equal(transit.params.city1,'021');assert.equal(transit.params.time,'18-30');assert.equal(transit.params.AlternativeRoute,'1');
  assert.equal(routeRequest({...demoParticipants[0],mode:'driving'},demoVenues[0],f).params.date,undefined);
});
test('POI request stays bounded and uses only a server-injected key (mock network)', async () => {
  const old={key:process.env.AMAP_WEB_KEY,enabled:process.env.ENABLE_LIVE_APIS};
  process.env.AMAP_WEB_KEY='test-server-secret';process.env.ENABLE_LIVE_APIS='true';
  const before=usage.places;
  try{
    const mock=(async (input:any)=>{const url=new URL(String(input));assert.equal(url.hostname,'restapi.amap.com');assert.equal(url.pathname,'/v5/place/around');assert.equal(url.searchParams.get('page_size'),'20');assert.equal(url.searchParams.get('show_fields'),'business,navi,photos');assert.equal(url.searchParams.get('key'),'test-server-secret');return new Response(JSON.stringify({status:'1',infocode:'10000',pois:[]}));}) as typeof fetch;
    assert.deepEqual(await searchPlaces([121.44,31.22],500,filters,mock),[]);assert.equal(usage.places,before+1);
  }finally{for(const [env,value]of [['AMAP_WEB_KEY',old.key],['ENABLE_LIVE_APIS',old.enabled]]){if(value===undefined)delete process.env[env!];else process.env[env!]=value;}}
});
test('user and provider text is escaped before HTML interpolation',()=>{
  assert.equal(escapeHtml('<img src=x onerror="bad()">'), '&lt;img src=x onerror=&quot;bad()&quot;&gt;');
});

test('transit legs keep Gaode line, stops and walking metres for the family card', () => {
  const route = normalizeRoute({ route: { transits: [{ cost: { duration: '1500' }, distance: '6000', segments: [
    { walking: { distance: '320', steps: [{ polyline: '121.40,31.20;121.41,31.21' }] },
      bus: { buslines: [{ name: '地铁2号线(浦东国际机场--徐泾东)', departure_stop: { name: '静安寺', entrance: { name: '3号口' } }, arrival_stop: { name: '人民广场', exit: { name: '14号口' } }, via_num: '2', polyline: '121.41,31.21;121.47,31.23' }] } },
    { walking: { distance: '150', steps: [{ polyline: '121.47,31.23;121.48,31.23' }] } }] }] } }, 'transit', 'p', 'v');
  const ride = route.legs.find(l => l.type === 'transit')!;
  assert.equal(ride.line, '地铁2号线');
  assert.equal(ride.from, '静安寺'); assert.equal(ride.to, '人民广场'); assert.equal(ride.stops, 3);
  assert.equal(ride.entrance, '3号口'); assert.equal(ride.exit, '14号口');
  assert.equal(route.walkMeters, 470); assert.equal(route.transfers, 0);
});
