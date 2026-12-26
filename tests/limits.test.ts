import test from 'node:test';
import assert from 'node:assert/strict';
import { participants } from '../server/validation.ts';
import { rankVenues } from '../server/ranking.ts';
import { demoParticipants, demoVenues, demoRoutes } from '../server/demo.ts';
import { compromiseOptions } from '../public/limits.js';

const group = participants(demoParticipants.map((person, i) => ({...person, maxMinutes:[19,18,null][i]})));
const filters = {maxMinutes:19, budget:null, cuisine:'', time:'', date:''};
const routes = demoRoutes(group, demoVenues);
test('personal limits override defaults; preview lists everyone who must concede in whole minutes', () => {
  const ranked = rankVenues(demoVenues, group, routes, filters, 'fair');
  const options = compromiseOptions(ranked);
  assert.equal(options[0].result.venue.id, 'demo-b');
  assert.deepEqual(options[0].result.changes,[{participantId:'p1', limit:19, extraMinutes:1, tripMinutes:20}]);
  const tighter = rankVenues(demoVenues, group, routes, {...filters,maxMinutes:18}, 'fair');
  assert.deepEqual(tighter.find(r => r.venue.id==='demo-b')!.changes.map(c=>c.participantId),['p1','p3']);
  const relaxed = group.map(p=>({...p, maxMinutes:30}));
  assert.ok(rankVenues(demoVenues,relaxed,routes,filters,'fair').every(r=>r.eligible));
});
test('one second over needs one minute; missing routes and known price violations cannot be fixed with time', () => {
  const adjusted = routes.filter(r => !(r.venueId==='demo-a' && r.participantId==='p1')).map(r=>
    r.venueId==='demo-c' && r.participantId==='p1' ? {...r,durationSeconds:19*60+1} : r);
  const options = compromiseOptions(rankVenues(demoVenues,group,adjusted,{...filters,budget:130},'fair'));
  assert.equal(options.length,1); assert.equal(options[0].result.venue.id,'demo-c'); assert.equal(options[0].extra,1);
});
test('rejects invalid personal limits and allows participants with no limit', () => {
  for (const maxMinutes of [0,-1,241,1.5,'ten']) assert.throws(()=>participants([{...group[0],maxMinutes},group[1]]));
  assert.equal(participants(demoParticipants)[0].maxMinutes,null);
});

test('reordering or removing other friends preserves each demo journey', () => {
  const subset = [demoParticipants[2], demoParticipants[0]];
  const subsetRoutes = demoRoutes(subset, demoVenues);
  for (const route of subsetRoutes) {
    const original = routes.find(r => r.participantId === route.participantId && r.venueId === route.venueId);
    assert.equal(route.durationSeconds, original?.durationSeconds);
  }
});
