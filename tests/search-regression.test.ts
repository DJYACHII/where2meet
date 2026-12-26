import test from 'node:test';
import assert from 'node:assert/strict';
import { foodQuery, matchesCuisine, cuisineCodes, explicitFoodRequest } from '../server/discovery.ts';
import { planMeeting } from '../server/planner.ts';
import { planInput } from '../server/validation.ts';
import { parseWithQwen } from '../server/parser.ts';
import { demoCenter, demoParticipants } from '../server/demo.ts';

process.env.ENABLE_LIVE_APIS = 'true';
process.env.AMAP_WEB_KEY = 'test';
process.env.MAX_PROVIDER_CALLS = '1000';
const places = [
  {id: 'cake', name: '法式蛋糕店', typecode: '050800', type: '餐饮服务;糕饼店', location: '121.45,31.22'},
  {id: 'dessert', name: '冰淇淋甜品店', typecode: '050900', type: '餐饮服务;甜品店', location: '121.451,31.22'},
  {id: 'spanish', name: '西班牙餐厅', typecode: '050200', type: '餐饮服务;外国餐厅', location: '121.452,31.22'},
];
const request = (cuisine: string, widen = false) => planInput({provider: 'live', objective: 'fair', center: demoCenter,
  participants: demoParticipants, constraints: {cuisine}, radius: 500, candidateLimit: 3, areaMode: 'manual', widen});
const response = (value: object) => Response.json({status: '1', infocode: '10000', ...value});

test('cake intent survives cuisine adjectives, negative clauses and a wrong model classification', async () => {
  for (const text of ['蛋糕', '法式蛋糕', '不要火锅，想吃蛋糕']) assert.deepEqual(cuisineCodes(text), ['050800', '050900']);
  assert.equal(matchesCuisine({name: '法式蛋糕店', typecode: '050800'} as any, '蛋糕'), true);
  assert.equal(cuisineCodes('cakehouse'), null);
  assert.equal(cuisineCodes('тортилья'), null);
  assert.equal(foodQuery('法式蛋糕').keyword, '法式蛋糕');
  assert.equal(foodQuery('想吃蛋糕').keyword, '蛋糕');
  assert.equal(explicitFoodRequest('不要蛋糕'), null);
  assert.equal(explicitFoodRequest('想吃蛋糕'), '蛋糕');
  process.env.ENABLE_AI = 'true';
  process.env.DASHSCOPE_API_KEY = 'test';
  process.env.QWEN_MODEL = 'test';
  const model = async () => Response.json({choices: [{finish_reason: 'stop', message: {content: JSON.stringify({cuisine: '西班牙菜', budget: null, maxMinutes: null, date: '', time: ''})}}]});
  assert.equal((await parseWithQwen('想吃蛋糕', model)).constraints.cuisine, '蛋糕');
  assert.equal((await parseWithQwen('不要蛋糕', model)).constraints.cuisine, '西班牙菜', 'complex intent is not overwritten by a positive cake shortcut');
});

test('normal planning keeps the matching French bakery; unrelated venues are not routed', async () => {
  const routeDestinations: string[] = [];
  const result = await planMeeting(request('蛋糕'), undefined, async raw => {
    const url = new URL(String(raw));
    if (url.pathname.includes('/place/')) {
      assert.equal(url.searchParams.get('types'), '050800|050900');
      assert.equal(url.searchParams.get('keywords'), '蛋糕');
      return response({pois: places});
    }
    routeDestinations.push(url.searchParams.get('destination')!);
    return response({route: {paths: [{cost: {duration: '600'}}]}});
  });
  assert.deepEqual(result.ranked.map(r => r.venue.id), ['cake']);
  assert.equal(routeDestinations.length, 3);
  assert.equal(result.query.kind, 'dish');
  assert.equal(result.query.exact, true);
});

test('empty strict searches do not broaden silently; widening preserves category and budget checks', async () => {
  let routed = 0;
  const mock: typeof fetch = async raw => {
    const url = new URL(String(raw));
    if (url.pathname.includes('/place/')) return response({pois: places.slice(1)});
    routed++;
    return response({route: {paths: [{cost: {duration: '600'}}]}});
  };
  const strict = await planMeeting(request('蛋糕'), undefined, mock);
  assert.equal(strict.code, 'NO_FOOD_MATCH');
  assert.equal(strict.keywordMiss, true);
  assert.equal(strict.ranked.length, 0);
  assert.equal(routed, 0);
  const wider = await planMeeting(request('蛋糕', true), undefined, mock);
  assert.deepEqual(wider.ranked.map(r => r.venue.id), ['dessert']);
  assert.equal(wider.query.exact, false);
  assert.equal(foodQuery('韩式烤肉').keyword, '烤肉');
});

test('transport-aware discovery finds a useful venue outside the original geographic seeds', async () => {
  const input = planInput({provider: 'live', objective: 'fair', center: demoCenter,
    participants: [{id: 'a', name: 'A', mode: 'transit', point: [121.3,31.2]}, {id: 'b', name: 'B', mode: 'transit', point: [121.6,31.3]}],
    constraints: {cuisine: '火锅'}, radius: 500, candidateLimit: 3, areaMode: 'group'});
  const stationPoint = [121.48,31.24];
  const result = await planMeeting(input, undefined, async raw => {
    const url = new URL(String(raw));
    if (url.searchParams.get('types') === '150500') return response({pois: [{id: 'station', name: 'Metro', typecode: '150500', location: stationPoint.join(',')}]});
    if (url.pathname.includes('/place/')) {
      const hub = url.searchParams.get('location') === stationPoint.join(',');
      return response({pois: [{id: hub ? 'hub' : 'geographic', name: '火锅', typecode: '050117', location: hub ? '121.481,31.24' : '121.45,31.25'}]});
    }
    const duration = url.searchParams.get('destination') === '121.481,31.24' ? '1200' : '2400';
    return response({route: {transits: [{cost: {duration}}]}});
  });
  assert.equal(result.selection.transitAreas, 1);
  assert.equal(result.ranked[0].venue.id, 'hub');
  assert.equal(result.ranked[0].maxSeconds, 1200);
});

test('a slow Gaode request gets one retry; a rejection is never retried', async () => {
  const { searchPlaces } = await import('../server/amap/client.ts');
  let calls = 0;
  const flaky: typeof fetch = async () => { calls++; if (calls === 1) throw new TypeError('fetch failed'); return response({pois: places}); };
  const venues = await searchPlaces([121.45, 31.22], 500, {cuisine: '蛋糕', budget: null, maxMinutes: null, date: '', time: ''}, flaky);
  assert.equal(calls, 2); assert.ok(venues.length >= 1);
  calls = 0;
  const rejected: typeof fetch = async () => { calls++; return Response.json({status: '0', infocode: '10003'}); };
  await assert.rejects(searchPlaces([121.45, 31.22], 500, {cuisine: '', budget: null, maxMinutes: null, date: '', time: ''}, rejected), /10003/);
  assert.equal(calls, 1);
  calls = 0;
  const dead: typeof fetch = async () => { calls++; throw new TypeError('fetch failed'); };
  await assert.rejects(searchPlaces([121.45, 31.22], 500, {cuisine: '', budget: null, maxMinutes: null, date: '', time: ''}, dead), (e: any) => e.code === 'AMAP_UNREACHABLE');
  assert.equal(calls, 2, 'at most one retry');
});

test('a failed station lookup or one failed search area does not sink the whole plan', async () => {
  const group = planInput({provider: 'live', objective: 'fair', center: demoCenter, participants: demoParticipants.map(p => ({...p, mode: 'transit'})),
    constraints: {cuisine: '蛋糕'}, radius: 500, candidateLimit: 3, areaMode: 'group'});
  let placeCalls = 0;
  const result = await planMeeting(group, undefined, async raw => {
    const url = new URL(String(raw));
    if (url.searchParams.get('types') === '150500') throw new TypeError('fetch failed');      // station search: always down
    if (url.pathname.includes('/place/')) { placeCalls++; if (placeCalls <= 2) throw new TypeError('fetch failed'); return response({pois: places}); } // first area dies (2 attempts)
    return response({route: {transits: [{duration: '900', walking_distance: '300', segments: []}]}, paths: []});
  });
  assert.ok(result.ranked.length >= 1, 'plan still returns places');
  assert.ok(result.notes.some(n => /one search area/.test(n)));
});

// ---- The "Italian pasta → Luckin Coffee" failure ----
const mixed = [
  {id: 'luckin', name: '瑞幸咖啡(静安店)', typecode: '050500', type: '餐饮服务;咖啡厅;咖啡厅', location: '121.4501,31.2201'},
  {id: 'milk', name: '一点点奶茶', typecode: '050700', type: '餐饮服务;冷饮店;冷饮店', location: '121.4502,31.2202'},
  {id: 'cake2', name: '好利来蛋糕店', typecode: '050800', type: '餐饮服务;糕饼店;糕饼店', location: '121.4503,31.2203'},
  {id: 'italian', name: 'Sorriso 意式餐厅', typecode: '050205', type: '餐饮服务;外国餐厅;意式服务餐厅', location: '121.4504,31.2204'},
  {id: 'pasta', name: '手工意面坊', typecode: '050205', type: '餐饮服务;外国餐厅;意式服务餐厅', location: '121.4505,31.2205'},
  {id: 'german', name: '老德国餐厅', typecode: '050214', type: '餐饮服务;外国餐厅;德国菜', location: '121.4506,31.2206'},
  {id: 'hotpot', name: '海底捞火锅', typecode: '050117', type: '餐饮服务;中餐厅;火锅店', location: '121.4507,31.2207'},
  {id: 'steak', name: '牛排屋', typecode: '050211', type: '餐饮服务;外国餐厅;牛排店', location: '121.4508,31.2208'},
];
const NOT_A_MEAL = ['luckin', 'milk', 'cake2'];
// One candidate keeps the Gaode rate gate (0.55 s per call) from slowing the suite.
async function runSearch(cuisine: string, widen = false, pois = mixed) {
  const seen: string[] = [];
  const input = {...request(cuisine, widen), candidateLimit: 1 as const};
  const result = await planMeeting(input, undefined, async raw => {
    const url = new URL(String(raw));
    if (url.pathname.includes('/place/')) { seen.push(`${url.searchParams.get('types')}|${url.searchParams.get('keywords') ?? ''}`); return response({pois}); }
    return response({route: {paths: [{cost: {duration: '600'}}]}});
  });
  return {ids: result.ranked.map(r => r.venue.id), seen, result};
}
test('every way to ask for Italian pasta means the Italian category, and only Italian places match', async () => {
  const {foodQuery, matchesCuisine} = await import('../server/discovery.ts');
  const venues = mixed.map(p => ({id: p.id, name: p.name, typecode: p.typecode, type: p.type, source: 'amap'}) as any);
  for (const wording of ['italian pasta', 'Italian pasta', 'pasta', 'spaghetti carbonara', 'pasta carbonara', '意大利面', '意粉', '意面', '意式', '想吃意大利面', '意大利面馆', 'итальянская паста', 'паста']) {
    const q = foodQuery(wording);
    assert.deepEqual(q.codes, ['050205'], wording); assert.equal(q.keyword, '', `${wording}: no extra word to verify`);
    for (const widen of [false, true]) assert.equal(foodQuery(wording, widen).keyword, '');
    assert.deepEqual(venues.filter(v => matchesCuisine(v, wording)).map(v => v.id), ['italian', 'pasta'], wording);
  }
});
test('Italian pasta search: Gaode returns coffee and sweets mixed in, only Italian places are ranked', async () => {
  for (const widen of [false, true]) {
    const {ids, seen} = await runSearch('意大利面', widen);
    assert.ok(seen.every(s => s.startsWith('050205|')), `searches only the Italian category (${seen})`);
    assert.equal(ids.length, 1); assert.ok(['italian', 'pasta'].includes(ids[0]), `widen=${widen}: got ${ids}`);
  }
});
test('unknown wording never lets coffee, tea or sweets through, even when broadened', async () => {
  for (const widen of [false, true]) {
    const {ids, seen} = await runSearch('羊蝎子', widen);
    assert.ok(!ids.some(id => NOT_A_MEAL.includes(id)), `widen=${widen}: got ${ids}`);
    if (widen) { assert.ok(seen.every(s => s.startsWith('050100|050200|050300|050400|')), `broadened search stays on meal categories (${seen})`); assert.equal(ids.length, 1); }
  }
  // An unrecognized word that nothing mentions is an honest "no verified match", not a random coffee shop.
  assert.deepEqual((await runSearch('宫保鸡丁盖浇饭', false)).ids, []);
});
test('no cuisine at all still means somewhere to eat, never a coffee shop', async () => {
  const {ids} = await runSearch('', false);
  assert.equal(ids.length, 1); assert.ok(!NOT_A_MEAL.includes(ids[0]), `got ${ids}`);
});
test('coffee, tea and cake requests still return exactly those places', async () => {
  assert.deepEqual((await runSearch('咖啡')).ids, ['luckin']);
  assert.deepEqual((await runSearch('奶茶')).ids, ['milk']);
  assert.deepEqual((await runSearch('蛋糕')).ids, ['cake2']);
  assert.deepEqual((await runSearch('德国菜')).ids, ['german']);
});

// ---- Every cuisine and activity wording maps to the right Gaode category ----
import { foodQuery as fq } from '../server/discovery.ts';
const WORDINGS: [string, string[], 'food' | 'activity'][] = [
  ['四川菜', ['050102'], 'food'], ['sichuan', ['050102'], 'food'], ['粤菜', ['050103', '050123'], 'food'], ['鲁菜', ['050104'], 'food'],
  ['淮扬菜', ['050105'], 'food'], ['杭帮菜', ['050106'], 'food'], ['徽菜', ['050109'], 'food'], ['福建菜', ['050110'], 'food'],
  ['北京烤鸭', ['050111'], 'food'], ['peking duck', ['050111'], 'food'], ['湖北菜', ['050112'], 'food'], ['云南菜', ['050114'], 'food'],
  ['老字号', ['050116'], 'food'], ['私房菜', ['050118'], 'food'], ['seafood', ['050119'], 'food'], ['vegan', ['050120'], 'food'], ['halal', ['050121'], 'food'],
  ['日料', ['050202'], 'food'], ['sashimi', ['050202'], 'food'], ['韩餐', ['050203'], 'food'], ['korean bbq', ['050203'], 'food'], ['韩式烤肉', ['050203'], 'food'],
  ['french', ['050204'], 'food'], ['italian pasta', ['050205'], 'food'], ['pho', ['050206'], 'food'], ['西班牙菜', ['050207'], 'food'], ['burger', ['050208'], 'food'],
  ['curry', ['050209'], 'food'], ['英国菜', ['050210'], 'food'], ['steak', ['050211'], 'food'], ['russian', ['050212'], 'food'], ['葡国菜', ['050213'], 'food'],
  ['德国菜', ['050214'], 'food'], ['巴西烤肉', ['050215'], 'food'], ['tacos', ['050216'], 'food'], ['印尼菜', ['050217'], 'food'],
  ['kfc', ['050300'], 'food'], ['茶餐厅', ['050300'], 'food'], ['coffee', ['050500'], 'food'], ['tea house', ['050600'], 'food'],
  ['cake', ['050800', '050900'], 'food'], ['火锅', ['050117'], 'food'], ['хотпот', ['050117'], 'food'],
  ['KTV', ['080302'], 'activity'], ['karaoke', ['080302'], 'activity'], ['караоке', ['080302'], 'activity'], ['酒吧', ['080304'], 'activity'], ['pub', ['080304'], 'activity'],
  ['nightclub', ['080301', '080303'], 'activity'], ['电影院', ['080601'], 'activity'], ['cinema', ['080601'], 'activity'], ['кино', ['080601'], 'activity'],
  ['theatre', ['080602', '080603'], 'activity'], ['保龄球', ['080102'], 'activity'], ['billiards', ['080113'], 'activity'], ['gym', ['080111'], 'activity'],
  ['badminton', ['080118'], 'activity'], ['ice skating', ['080107'], 'activity'], ['arcade', ['080305'], 'activity'], ['麻将', ['080306'], 'activity'],
  ['amusement park', ['080501'], 'activity'], ['camping', ['080504'], 'activity'], ['park', ['110101'], 'activity'], ['zoo', ['110102', '110103', '110104'], 'activity'],
  ['museum', ['140100'], 'activity'], ['art gallery', ['140400'], 'activity'], ['library', ['140500'], 'activity'], ['mall', ['060100'], 'activity'], ['spa', ['071400'], 'activity'],
];
test('every cuisine and activity wording searches exactly its own Gaode categories', () => {
  for (const [wording, codes, domain] of WORDINGS) {
    const q = fq(wording);
    assert.deepEqual(q.codes, codes, wording); assert.equal(q.domain, domain, wording);
    assert.equal(q.keyword === '' || q.kind === 'dish', true, `${wording}: only dish words may add a name check (got "${q.keyword}")`);
  }
});
test('dishes and activities without a Gaode category are found by name inside the right categories', () => {
  for (const [wording, keyword] of [['bbq', '烧烤'], ['dumplings', '饺子'], ['пельмени', '饺子'], ['crayfish', '小龙虾'], ['dim sum', '点心'], ['兰州拉面', '兰州拉面'], ['buffet', '自助'], ['salad', '沙拉']]) {
    const q = fq(wording); assert.equal(q.keyword, keyword, wording); assert.equal(q.domain, 'food'); assert.equal(q.codes, null);
  }
  for (const [wording, keyword] of [['桌游', '桌游'], ['board games', '桌游'], ['escape room', '密室'], ['密室逃脱', '密室'], ['剧本杀', '剧本杀'], ['VR', 'VR'], ['脱口秀', '脱口秀'], ['攀岩', '攀岩']]) {
    const q = fq(wording); assert.equal(q.keyword, keyword, wording); assert.equal(q.domain, 'activity'); assert.equal(q.codes, null);
    assert.ok(q.types && !q.types.startsWith('050000'), `${wording}: never searches all food`);
    assert.equal(fq(wording, true).types, '080000', `${wording}: broadening stays inside leisure places`);
  }
});
const nightlife = [
  {id: 'ktv', name: '好乐迪KTV', typecode: '080302', type: '体育休闲服务;娱乐场所;KTV', location: '121.4501,31.2201'},
  {id: 'bar', name: '小酒馆', typecode: '080304', type: '体育休闲服务;娱乐场所;酒吧', location: '121.4502,31.2202'},
  {id: 'cinema', name: '万达影城', typecode: '080601', type: '体育休闲服务;影剧院;电影院', location: '121.4503,31.2203'},
  {id: 'bowl', name: '星际保龄球馆', typecode: '080102', type: '体育休闲服务;运动场馆;保龄球馆', location: '121.4504,31.2204'},
  {id: 'board', name: '骰子桌游吧', typecode: '080305', type: '体育休闲服务;娱乐场所;游戏厅', location: '121.4505,31.2205'},
  {id: 'ramen', name: '一兰拉面', typecode: '050202', type: '餐饮服务;外国餐厅;日本料理', location: '121.4506,31.2206'},
  {id: 'luckin', name: '瑞幸咖啡', typecode: '050500', type: '餐饮服务;咖啡厅;咖啡厅', location: '121.4507,31.2207'},
];
test('activity searches use leisure categories and never return food', async () => {
  for (const [wording, id] of [['KTV', 'ktv'], ['酒吧', 'bar'], ['cinema', 'cinema'], ['保龄球', 'bowl']] as const) {
    const {ids, seen} = await runSearch(wording, false, nightlife);
    assert.deepEqual(ids, [id], wording);
    assert.ok(seen.every(s => !s.startsWith('0500') && !s.startsWith('0501') && s.endsWith('|')), `${wording}: ${seen}`);
  }
  const board = await runSearch('桌游', false, nightlife);
  assert.deepEqual(board.ids, ['board']); assert.ok(board.seen.every(s => s.includes('080000') && s.endsWith('|桌游')), String(board.seen));
  const broad = await runSearch('桌游', true, nightlife);
  assert.ok(broad.ids.length === 1 && !['ramen', 'luckin'].includes(broad.ids[0]), `broadening an activity never returns food: ${broad.ids}`);
  assert.deepEqual(broad.seen.map(s => s.split('|')[0]), ['080000']);
});
