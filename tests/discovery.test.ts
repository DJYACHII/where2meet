import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { searchAreas } from '../server/discovery.ts';
import { budgets, debit, openBudget, reservePlan } from '../server/budget.ts';
import { demoCenter, demoParticipants } from '../server/demo.ts';
import { planMeeting } from '../server/planner.ts';
import { planInput } from '../server/validation.ts';

test('search areas follow the group, are order independent and merge nearby origins', () => {
  const areas = searchAreas(demoParticipants, 500);
  assert.equal(areas.length, 3);
  assert.deepEqual(searchAreas([...demoParticipants].reverse(), 500), areas);
  const nearby = demoParticipants.map(p => ({...p, point: demoCenter}));
  assert.deepEqual(searchAreas(nearby, 500), [demoCenter]);
});

test('group search checks category and price, deduplicates, and routes six spread-out places', async () => {
  process.env.ENABLE_LIVE_APIS = 'true';
  process.env.AMAP_WEB_KEY = 'test';
  process.env.MAX_PROVIDER_CALLS = '30';
  const input = planInput({provider:'live', objective:'fair', areaMode:'group', candidateLimit:6,
    center:demoCenter, participants:demoParticipants, radius:500, constraints:{cuisine:'хого', budget:150}});
  const centers: string[] = [];
  let routes = 0;
  const mock: typeof fetch = async request => {
    const url = new URL(String(request));
    let data;
    if (url.pathname.includes('/place/')) {
      if (url.searchParams.get('types') === '150500') return Response.json({status: '1', infocode: '10000', pois: []});
      assert.equal(url.searchParams.get('types'), '050117');
      const location = url.searchParams.get('location')!;
      const [x,y] = location.split(',').map(Number);
      centers.push(location);
      const poi = {id:'non-hotpot', name:'Hotpot', typecode:'050201', location, business:{cost:'100'}};
      data = {pois:[poi, {...poi, id:'expensive', typecode:'050117', business:{cost:'170'}},
        ...[0,1].map(i => ({...poi, id:location+i, typecode:'050117', location:[x+i*0.003, y].join(',')}))]};
    } else {
      routes++;
      data = url.pathname.includes('walking') ? {route:{paths:[{cost:{duration:'1200'}}]}} : {route:{transits:[{cost:{duration:'1200'}}]}};
    }
    return Response.json({status:'1',infocode:'10000',...data});
  };
  const result = await planMeeting(input, undefined, mock);
  assert.equal(new Set(centers).size, 3);
  assert.equal(result.found, 8);
  assert.equal(result.excludedByKnownBudget, 1);
  assert.equal(result.excludedByCuisine, 1);
  assert.equal(result.evaluated, 6);
  assert.equal(routes, 18);
  assert.ok(result.ranked.every(r => r.maxSeconds === 1200 && r.totalSeconds === 3600));
  const used = budgets().spent.plan;
  await assert.rejects(planMeeting(input, undefined, mock), {code:'CALL_LIMIT'});
  assert.equal(budgets().spent.plan, used);
  assert.equal(centers.length, 3);
});

test('reservations protect concurrent searches, release unused calls, and separate map and Qwen', async () => {
  const free = budgets().limits.plan - budgets().spent.plan;
  const file = join(mkdtempSync(join(tmpdir(),'meetpoint-limit-')), 'usage.json');
  openBudget(file);
  await reservePlan(free, async () => {
    await assert.rejects(reservePlan(1, async () => {}), {code:'CALL_LIMIT'});
    debit('map');
    debit('ai');
  });
  assert.equal(budgets().reserved, 0);
  await reservePlan(1, async () => debit('plan'));
  const before = budgets();
  openBudget(file);
  assert.deepEqual(budgets(), before);
});

test('cuisine words in Chinese, English and Russian map to Gaode categories; unknown words keep keyword results', async () => {
  const { cuisineCodes, matchesCuisine } = await import('../server/discovery.ts');
  for (const word of ['日料', '日本料理', 'Japanese', 'sushi', 'суши', 'японская']) assert.deepEqual(cuisineCodes(word), ['050202'], word);
  assert.deepEqual(cuisineCodes('火锅'), ['050117']); assert.deepEqual(cuisineCodes('Хого'), ['050117']);
  assert.deepEqual(cuisineCodes('咖啡'), ['050500']); assert.equal(cuisineCodes('烧烤'), null);
  const venue = (typecode: string, source = 'amap') => ({ id: 'x', name: '某店', type: '餐饮服务', typecode, point: [121.4, 31.2], address: '', phone: null, cost: null, hours: null, entrance: null, distance: null, source } as any);
  assert.equal(matchesCuisine(venue('050202'), '日料'), true);
  assert.equal(matchesCuisine(venue('050203'), '日料'), false);
  assert.equal(matchesCuisine(venue('050501'), '咖啡'), true);
  assert.equal(matchesCuisine(venue('050100'), '烧烤'), true, 'keyword results from Gaode are kept');
  assert.equal(matchesCuisine(venue('050100', 'synthetic'), '烧烤'), false, 'demo data still matches by name');
});

test('cuisine is found inside longer phrases; Russian "китайская" is not read as Thai', async () => {
  const { cuisineCodes } = await import('../server/discovery.ts');
  assert.deepEqual(cuisineCodes('韩式烤肉'), ['050203']);
  assert.deepEqual(cuisineCodes('Korean food'), ['050203']);
  assert.deepEqual(cuisineCodes('корейская кухня'), ['050203']);
  assert.deepEqual(cuisineCodes('китайская кухня'), ['050100']);
  assert.deepEqual(cuisineCodes('想吃火锅'), ['050117']);
  assert.equal(cuisineCodes('烧烤'), null);
});

test('extra words narrow the search inside a cuisine category', async () => {
  const { cuisineDetail } = await import('../server/discovery.ts');
  assert.equal(cuisineDetail('韩式烤肉'), '烤肉');
  assert.equal(cuisineDetail('韩国料理'), '');
  assert.equal(cuisineDetail('Korean food'), '');
  assert.equal(cuisineDetail('Korean BBQ'), '烤肉'); // translated: Korean places call it 烤肉
  assert.equal(cuisineDetail('火锅'), '');
  assert.equal(cuisineDetail('烧烤'), '');
});

test('a place whose name clearly says another cuisine is not a match', async () => {
  const { matchesCuisine } = await import('../server/discovery.ts');
  const v = (name: string, typecode: string) => ({ id: name, name, type: '', typecode, point: [121.4, 31.2], address: '', phone: null, cost: null, hours: null, entrance: null, distance: null, source: 'amap' } as any);
  assert.equal(matchesCuisine(v('HoHo泰式打抛饭(南京西路店)', '050203'), '韩式烤肉'), false);
  assert.equal(matchesCuisine(v('Haenyeo海女济州料理', '050203'), '韩式烤肉'), true);
  assert.equal(matchesCuisine(v('首尔韩式泰式融合', '050203'), '韩料'), true, 'own cuisine named → keep');
  assert.equal(matchesCuisine(v('老王烤肉', '050203'), '韩料'), true);
});

test('cakes, bakeries, desserts, milk tea and tea houses use their own Gaode categories', async () => {
  const { cuisineCodes } = await import('../server/discovery.ts');
  for (const w of ['蛋糕', '想吃蛋糕', '生日蛋糕', '甜品', 'cake', 'bakery', 'desserts', 'торт', 'пекарня', 'десерт'])
    assert.deepEqual(cuisineCodes(w), ['050800', '050900'], w);
  assert.deepEqual(cuisineCodes('面包店'), ['050800']);
  for (const w of ['奶茶', 'milk tea', 'bubble tea', 'boba']) assert.deepEqual(cuisineCodes(w), ['050700'], w);
  assert.deepEqual(cuisineCodes('茶馆'), ['050600']);
  assert.deepEqual(cuisineCodes('咖啡'), ['050500'], 'coffee unchanged');
  assert.deepEqual(cuisineCodes('韩式烤肉'), ['050203'], 'Korean BBQ unchanged');
});

test('free-text Chinese words search all food types and are checked against place names', async () => {
  const { keywordTypes, mentionsWords, KEYWORD_TYPES, ALL_FOOD_TYPES } = await import('../server/discovery.ts');
  assert.equal(keywordTypes('小龙虾'), ALL_FOOD_TYPES);
  assert.equal(keywordTypes('tacos'), KEYWORD_TYPES);
  const v = (name: string, type = '餐饮服务;外国餐厅;西班牙菜') => ({ name, type } as any);
  assert.equal(mentionsWords(v('Tapas Tapas西班牙餐厅'), '小龙虾'), false);
  assert.equal(mentionsWords(v('胡大饭店', '餐饮服务;中餐厅;小龙虾'), '小龙虾'), true, 'category text counts');
  assert.equal(mentionsWords(v('赵记龙虾馆'), '麻辣小龙虾'), false, 'partial names do not verify a requested dish');
  assert.equal(mentionsWords(v('Anything'), 'tacos'), false, 'unknown Latin requests also need textual evidence');
  assert.equal(mentionsWords(v('螺蛳粉之家'), '螺蛳粉店'), true, 'generic words like 店 are ignored');
});

test('a separated metro station can replace a geographic seed; missing stations preserve areas', async () => {
  const { transportAreas } = await import('../server/discovery.ts');
  const original = searchAreas(demoParticipants, 500);
  assert.equal(transportAreas(original, [], demoParticipants, 500), original);
  const station = {id: 'station', typecode: '150500', point: [121.48, 31.24]} as any;
  const next = transportAreas(original, [station], demoParticipants, 500);
  assert.equal(next.length, original.length);
  assert.deepEqual(next.at(-1), station.point);
  assert.deepEqual(next[0], original[0]);
});
