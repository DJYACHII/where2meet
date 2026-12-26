import test from 'node:test';
import assert from 'node:assert/strict';
import { openStatus, parseHours } from '../public/hours.js';
import { compareVenues } from '../public/limits.js';
import { EN_LABELS } from '../public/i18n.js';
import { dictionaryIntent, evidence, knownPlace, nearText, understand } from '../server/intent.ts';
import { quickParse } from '../server/quickparse.ts';
import { fairCentre, roughMinutes, smartPlan } from '../server/smart.ts';
import { planMeeting } from '../server/planner.ts';
import { suggestPlaces } from '../server/amap/client.ts';
import { planInput } from '../server/validation.ts';
import { fakeGaode, LISTS } from './fixtures/gaode-shanghai.ts';
import type { Log } from './fixtures/gaode-shanghai.ts';

Object.assign(process.env, { ENABLE_LIVE_APIS: 'true', AMAP_WEB_KEY: 'test', MAX_PROVIDER_CALLS: '100000', ENABLE_AI: 'false' });
const people = ([['p1', 121.436603, 31.195514], ['p2', 121.514632, 31.298043], ['p3', 121.527213, 31.228682]] as const).map(([id, x, y]) => ({ id, name: id, point: [x, y], mode: 'transit' })) as any[];
async function search(cuisine: string, at = '2026-12-23T18:00', more: Record<string, unknown> = {}, limits: Record<string, unknown> = {}, options = {}) {
  const log: Log = { places: [], routes: 0 };
  const plan = await smartPlan({ participants: people, constraints: { cuisine, budget: null, maxMinutes: null, date: '', time: '', ...limits } as any, objective: 'fair', candidateLimit: 3, areaMode: 'group', center: [121.48, 31.23], radius: 1500, ...more } as any, fakeGaode(log, options), undefined, new Date(`${at}:00+08:00`));
  return { plan, log, names: plan.ranked.map(r => r.venue.name) };
}

test('every kind of wording becomes the right search', () => {
  const cases: [string, string, string?][] = [['韩餐', '韩国料理'], ['Korean', '韩国料理'], ['корейская кухня', '韩国料理'], ['Korean BBQ', '韩国烤肉'], ['bbq', '烧烤'], ['burger', '汉堡'], ['ramen', '拉面'], ['starbucks', '星巴克'], ['хайдилао', '海底捞'], ['麦当劳', '麦当劳'],
    ['1点点', '1点点'], ['酒吧', '酒吧'], ['escape room', '密室'], ['KTV', 'KTV'], ['a nice cheap Italian place please', '意大利菜'], ['我们想吃火锅', '火锅'], ['хочу суши', '寿司'], ['不要火锅，想吃蛋糕', '蛋糕'], ['24小时火锅', '火锅'], ['somewhere to study', '自习室'], ['uzbek', '新疆菜'], ['Fast food', '快餐'], ['烤鸭', '烤鸭'],
    ["Korean in Jing'an", '韩国料理', '静安寺'], ['hotpot near the Bund', '火锅', '外滩'], ['外滩火锅', '火锅', '外滩']];
  for (const [text, keyword, area] of cases) { const { intent, sure } = dictionaryIntent(text); assert.equal(intent.keyword, keyword, text); assert.ok(sure, text); assert.equal(intent.area?.zh ?? undefined, area, text); }
  for (const text of ['', 'lunch', 'dinner', 'food', 'restaurant', '吃饭', '餐厅', '好吃的', '想吃点好吃的', '随便', 'поесть', 'Lunch in Lujiazui']) assert.equal(dictionaryIntent(text).intent.any, true, text);
  // Whatever we print on a button must be understood when it is searched.
  for (const [zh, en] of Object.entries(EN_LABELS)) for (const word of [zh, en]) { const r = dictionaryIntent(word); assert.ok(r.sure && !r.intent.any, word); }
  assert.equal(knownPlace('Fudan University'), '复旦大学'); assert.equal(knownPlace("People's Square metro"), '人民广场地铁站'); assert.equal(knownPlace('random street'), null);
});

test('"not spicy", "anything but hotpot" leave those places out', async () => {
  for (const [text, any, avoid] of [['anything but hotpot', true, '火锅'], ['除了火锅都行', true, '火锅'], ['Korean, not spicy', false, '川菜'], ['不要太辣', true, '川菜'], ['кроме суши', true, '寿司'], ['不要火锅，想吃蛋糕', false, '火锅']] as const) { const { intent, sure } = dictionaryIntent(text); assert.ok(sure, text); assert.equal(intent.any, any, text); assert.ok(intent.avoid!.words.includes(avoid), text); }
  for (const [text, keyword] of [['noodle bar', '面馆'], ['sushi bar', '寿司'], ['cocktail bar', '酒吧']]) assert.equal(dictionaryIntent(text!).intent.keyword, keyword);
  const { names } = await search('anything but hotpot', '2026-12-23T18:00', { candidateLimit: 6 }); assert.ok(names.length >= 3 && !names.some(n => /火锅|串串/.test(n)), names.join());
});

test('sentences are read without a model: money, minutes, day and hour', () => {
  const now = new Date('2026-12-23T11:00:00+08:00'), read = (s: string) => { const { rest: _r, guessed: _g, ...c } = quickParse(s, now); return c; };
  assert.deepEqual(read('Korean, under ¥100, 30 min'), { cuisine: 'Korean', budget: 100, maxMinutes: 30, date: '', time: '' });
  assert.deepEqual(read('韩餐，人均100内，30分钟'), { cuisine: '韩餐', budget: 100, maxMinutes: 30, date: '', time: '' });
  assert.deepEqual(read('今晚7点火锅'), { cuisine: '火锅', budget: null, maxMinutes: null, date: '2026-12-23', time: '19:00' });
  assert.deepEqual(read('hotpot tomorrow at 7pm'), { cuisine: 'hotpot', budget: null, maxMinutes: null, date: '2026-12-24', time: '19:00' });
  assert.deepEqual(read('суши завтра в 19:00 до 30 минут'), { cuisine: 'суши', budget: null, maxMinutes: 30, date: '2026-12-24', time: '19:00' });
  assert.deepEqual(read('3个人吃川菜，每人不超过80块，半小时内'), { cuisine: '吃川菜', budget: 80, maxMinutes: 30, date: '', time: '' });
  assert.equal(read('1点点').cuisine, '1点点'); assert.equal(read('24小时火锅').maxMinutes, null);
});

test('one search answers in full: right places, popular first, real trips decide', async () => {
  const { plan, names, log } = await search('Korean');
  assert.equal(plan.code, null); assert.equal(plan.ranked.length, 3);
  assert.ok(names.every(n => /韩|SONAMU|冷面|朝鲜/.test(n)), names.join());
  assert.ok(!names.some(n => /泰料理/.test(n)), 'a Thai bar filed as Korean is not Korean');
  assert.ok(plan.ranked.every(r => (r.venue.rating ?? 0) >= 3.4));
  assert.ok(log.places.every(p => p.sort === 'weight' && p.radius >= 1200), 'never "the nearest 20 within 500 m" again');
  assert.equal(log.routes, 9);
  const minutes = plan.ranked.map(r => Math.ceil(r.maxSeconds! / 60)); assert.deepEqual(minutes, [...minutes].sort((a, b) => a - b));
  // Found by name although Gaode files them under general food (050000, 050100).
  assert.ok(evidence({ name: '韩吞·新派韩国料理(正大广场店)', typecode: '050000', type: '' } as any, dictionaryIntent('韩餐').intent));
  assert.equal(evidence({ name: '东方明珠旋转餐厅', typecode: '050100', type: '' } as any, dictionaryIntent('印度菜').intent), 0);
  assert.equal(evidence({ name: '四川海底捞餐饮有限公司', typecode: '170000', type: '' } as any, dictionaryIntent('海底捞').intent), 3, 'name matches; the category filter below removes offices');
  assert.ok(!(await search('海底捞')).names.some(n => /公司/.test(n)));
});

test('late at night the plan moves to a sensible time, and "now" is one tap away', async () => {
  const late = await search('Korean', '2026-12-23T00:22');
  assert.deepEqual(late.plan.smart.shift, { date: '2026-12-23', time: '18:30', reason: 'night' }); assert.equal(late.plan.code, null);
  assert.equal(late.plan.constraints.time, '18:30', 'routes and opening hours use the same time');
  assert.equal((await search('museum', '2026-12-23T00:22')).plan.smart.shift!.time, '12:00', 'museums are closed at dinner time');
  assert.equal((await search('Korean', '2026-12-23T00:22', { now: true })).plan.smart.shift, null);
  assert.equal((await search('Korean', '2026-12-23T18:00')).plan.smart.shift, null, 'an ordinary evening stays "now"');
  assert.deepEqual((await search('lunch', '2026-12-23T15:00')).plan.smart.shift, { date: '2026-12-24', time: '12:00', reason: 'meal' });
  const night = await search('KTV', '2026-12-23T23:30');
  assert.equal(night.plan.smart.shift, null); assert.equal(night.plan.smart.taxi, true, 'KTV at 23:30 means tonight, by taxi'); assert.ok(night.plan.ranked.every(r => r.routes.every(x => x.mode === 'driving')));
  const chosen = await search('Korean', '2026-12-23T18:00', {}, { date: '2026-12-24', time: '06:00' });
  assert.equal(chosen.plan.code, 'NO_ELIGIBLE_PLACE', 'a time people chose themselves is never changed'); assert.equal(chosen.plan.smart.checkedFor.time, '06:00');
});

test('too little nearby widens once; nothing at all is said plainly with ideas', async () => {
  const indian = await search('印度菜'); assert.ok(indian.names.length >= 2 && !indian.names.some(n => /老饭店|东方明珠/.test(n)), indian.names.join());
  const none = await search('格鲁吉亚'); assert.equal(none.plan.code, 'NO_FOOD_MATCH'); assert.equal(none.log.routes, 0); assert.ok(none.plan.smart.related.length >= 2); assert.ok(none.log.places.some(p => p.radius === 30000));
  const uzbek = await search('uzbek'); assert.equal(uzbek.plan.smart.instead!.en, 'Xinjiang'); assert.ok(uzbek.names.length);
  const rich = await search('日料', '2026-12-23T18:00', {}, { budget: 30 }); assert.equal(rich.plan.code, 'OVER_BUDGET');
  const bund = await search('hotpot near the Bund'); assert.equal(bund.plan.smart.area!.en, 'the Bund'); assert.ok(bund.log.places.every(p => p.location === '121.4885,31.2385'));
});

test('one brand is not shown six times, unless the brand is what was asked for', async () => {
  const hot = await search('火锅', '2026-12-23T18:00', { candidateLimit: 6 }); assert.ok(hot.names.filter(n => n.startsWith('海底捞')).length <= 1, hot.names.join());
  assert.equal((await search('haidilao')).names.filter(n => n.startsWith('海底捞')).length, 2);
});

test('a hiccup at Gaode is retried or worked around; a used-up quota is reported as such', async () => {
  let first = true;
  const busy = await search('Korean', '2026-12-23T18:00', {}, {}, { fail: () => first ? (first = false, Response.json({ status: '0', infocode: '10021' })) : null });
  assert.equal(busy.plan.code, null); assert.equal(busy.plan.ranked.length, 3);
  const partly = await search('火锅', '2026-12-23T18:00', {}, {}, { fail: (_n: number, url: URL) => url.pathname.includes('/place/') && url.searchParams.get('keywords') ? Response.json({ status: '0', infocode: '20003' }) : null });
  assert.ok(partly.plan.ranked.length >= 1); assert.ok(partly.plan.notes.some(n => /one part of the search/.test(n)));
  await assert.rejects(search('Korean', '2026-12-23T18:00', {}, {}, { fail: () => Response.json({ status: '0', infocode: '10044' }) }), { code: 'AMAP_QUOTA' });
});

test('asking again reuses recent answers instead of spending quota', async () => {
  const log: Log = { places: [], routes: 0 }, gaode = fakeGaode(log), input = { participants: people, constraints: { cuisine: 'Korean', budget: null, maxMinutes: null, date: '2026-12-23', time: '18:30' }, objective: 'fair' as const, candidateLimit: 3, areaMode: 'group' as const, center: [121.48, 31.23] as any, radius: 1500 };
  await smartPlan(input, gaode); const spent = log.places.length + log.routes; assert.ok(spent > 9);
  await smartPlan({ ...input, constraints: { ...input.constraints, maxMinutes: 40 } }, gaode); assert.equal(log.places.length + log.routes, spent);
});

test('the unknown is left to the model, checked, and never needed', async () => {
  Object.assign(process.env, { ENABLE_AI: 'true', DASHSCOPE_API_KEY: 'test', QWEN_MODEL: 'test' });
  const model = (content: unknown) => (async () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }] })) as unknown as typeof fetch;
  const ok = await understand('something from Nepal', model({ domain: 'food', keyword: '尼泊尔菜', words: ['尼泊尔', '印度'], related: ['印度菜'] }));
  assert.equal(ok.source, 'ai'); assert.equal(ok.keyword, '尼泊尔菜');
  const evil = await understand('blorp zzz', model({ domain: 'food', keyword: '<script>alert(1)</script>', words: [], related: [] })); assert.equal(evil.source, 'words');
  const down = await understand('qwerty uiop', (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch); assert.equal(down.source, 'words');
  process.env.ENABLE_AI = 'false';
});

test('the middle is fair in minutes, not in kilometres', () => {
  const walker = { id: 'w', name: 'W', point: [121.45, 31.22], mode: 'walking' }, rider = { id: 'r', name: 'R', point: [121.55, 31.22], mode: 'transit' };
  const c = fairCentre([walker, rider] as any, 'fair'); assert.ok(Math.abs(c[0] - 121.45) < .03, 'close to the one who walks');
  const [a, b] = [roughMinutes(walker as any, c), roughMinutes(rider as any, c)]; assert.ok(Math.abs(a - b) < 6, `${a} vs ${b}`);
});

test('opening hours: days listed before one shared range, split shifts and nights', () => {
  const costa = '周一至周四,周日 08:00-23:00；周五至周六 08:00-24:00';
  assert.equal(openStatus(costa, '2026-12-23', 600).status, 'open', 'Wednesday was wrongly closed before');
  assert.equal(openStatus(costa, '2026-12-25', 1390).status, 'closing'); assert.equal(openStatus(costa, '2026-12-23', 1390).status, 'closed');
  assert.equal(openStatus('周三至周四,周六至周日 09:00-17:00', '2026-12-22', 600).status, 'closed'); assert.equal(openStatus('周三至周四,周六至周日 09:00-17:00', '2026-12-26', 600).status, 'open');
  assert.equal(parseHours('周一至周日 11:00-14:00,17:00-21:30')!.length, 2);
  assert.equal(openStatus('周一至周日 10:00-07:00', '2026-12-23', 120).status, 'open');
});

test('equal minutes: the better-rated place goes first; a shorter trip always wins', () => {
  const r = (id: string, s: number, rating?: number) => ({ eligible: true, maxSeconds: s, totalSeconds: s * 2, venue: { id, rating } });
  assert.deepEqual([r('a', 1801, 4.0), r('b', 1859, 4.8), r('c', 1790, 3.5)].sort((x, y) => compareVenues(x, y, 'fair')).map(x => x.venue.id), ['c', 'b', 'a']);
});

test('the page asks for the smart search and old fixed-radius searches still work', async () => {
  const base = { provider: 'live', objective: 'fair', participants: people, constraints: { cuisine: '火锅' }, center: [121.48, 31.23], radius: 1500, candidateLimit: 1, areaMode: 'group' };
  const log: Log = { places: [], routes: 0 }, smart: any = await planMeeting(planInput({ ...base, smart: true }), undefined, fakeGaode(log)); assert.ok(smart.smart); assert.equal(smart.ranked.length, 1);
  const fixed: any = await planMeeting(planInput(base), undefined, fakeGaode({ places: [], routes: 0 })); assert.equal(fixed.smart, undefined);
  assert.throws(() => planInput({ ...base, smart: 'yes' })); assert.ok(LISTS['火锅']);
});

test('address search: the station or place people mean comes first', async () => {
  const tip = (name: string, typecode: string, location: string) => ({ name, typecode, location });
  const tips: Record<string, any[]> = {
    '五角场地铁站': [tip('五角场地铁站(公交站)', '150700', '121.515,31.2985'), tip('五角场(地铁站)1号口', '150501', '121.5148,31.2983'), tip('五角场(地铁站)', '150500', '121.514632,31.298043'), tip('五角场', '190700', '121.5146,31.299')],
    '复旦': [tip('复旦大学附属口腔医院', '090202', '121.48,31.24'), tip('复旦大学(枫林校区)-东区', '141201', '121.455,31.197'), tip('复旦大学(地铁站)', '150500', '121.503,31.294'), tip('复旦大学', '141201', '121.503,31.297')],
  };
  const gaode = (async (u: any) => Response.json({ status: '1', infocode: '10000', tips: tips[new URL(String(u)).searchParams.get('keywords')!] ?? [] })) as unknown as typeof fetch;
  assert.equal((await suggestPlaces('五角场地铁站', gaode))[0]!.name, '五角场(地铁站)');
  const fudan = (await suggestPlaces('复旦', gaode)).map(p => p.name); assert.deepEqual(fudan.slice(0, 2).sort(), ['复旦大学', '复旦大学(地铁站)']); assert.equal(fudan.at(-1), '复旦大学附属口腔医院');
});

test('"near X" works for listed areas, for any other place, and for a place picked in the form', async () => {
  for (const [text, area] of [['想在外滩附近吃饭', '外滩'], ['eat next to bund', '外滩'], ['we want to eat near the Bund', '外滩']]) { const { intent, sure } = dictionaryIntent(text!); assert.ok(sure && intent.any, text); assert.equal(intent.area?.zh, area); }
  assert.equal(dictionaryIntent('在外滩边上吃韩餐').intent.keyword, '韩国料理');
  assert.deepEqual(nearText('hotpot near Shanghai Library'), { place: 'Shanghai Library', rest: 'hotpot' }); assert.deepEqual(nearText('龙华寺附近的火锅'), { place: '龙华寺', rest: '火锅' });
  for (const text of ['hotpot near me', '附近的火锅', 'Korean', '我们公司附近']) assert.equal(nearText(text)?.place === undefined || nearText(text)?.place === '我们公司', true, text);
  const picked = await search('Korean', '2026-12-23T18:00', { areaMode: 'manual', center: [121.4885, 31.2385], near: 'the Bund' });
  assert.equal(picked.plan.smart.area!.en, 'the Bund'); assert.ok(picked.log.places.every(p => p.location === '121.4885,31.2385' && p.radius <= 3000));
  const unknown = await search('火锅在无此地点附近'); assert.equal(unknown.plan.smart.unknownPlace, '无此地点'); assert.ok(unknown.names.length, 'still answers, between the friends');
});
