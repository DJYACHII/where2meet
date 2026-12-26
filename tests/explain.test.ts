import test from 'node:test';
import assert from 'node:assert/strict';
import { explain, explainInput, numbersAllowed, templateExplanation } from '../server/explain.ts';

const facts = { lang: 'en', venue: 'Hotpot A', cuisine: '火锅', cost: 120, objective: 'fair', longest: 28, total: 61,
  people: [{ name: 'Masha', mode: 'transit', minutes: 28, limit: 25 }, { name: 'Dima', mode: 'walking', minutes: 9, limit: null, walk: true }, { name: 'Li', mode: 'bicycling', minutes: 24, limit: null }],
  runnerUp: { venue: 'Hotpot B', longest: 33, total: 58 } };

test('template explanation uses only computed facts', () => {
  const f = explainInput(facts);
  const en = templateExplanation(f);
  assert.match(en, /Masha's, about 28 min/); assert.match(en, /Masha \(\+3 min\)/); assert.match(en, /Runner-up Hotpot B/);
  assert.ok(numbersAllowed(en, f));
  const zh = templateExplanation(explainInput({ ...facts, lang: 'zh' }));
  assert.match(zh, /约28分钟/); assert.ok(numbersAllowed(zh, f));
});
test('invented numbers are rejected, input is validated', () => {
  const f = explainInput(facts);
  assert.equal(numbersAllowed('Open until 22 tonight, Masha needs 28 min.', f), false);
  assert.equal(numbersAllowed('Masha needs 28 min, 3 more than her limit.', f), true);
  assert.throws(() => explainInput({ ...facts, people: [facts.people[0]] }));
  assert.throws(() => explainInput({ ...facts, longest: -1 }));
});
test('falls back to the template when Qwen invents a number or AI is off', async () => {
  const saved = { ...process.env };
  Object.assign(process.env, { ENABLE_AI: 'true', DASHSCOPE_API_KEY: 'k', QWEN_MODEL: 'qwen-test', QWEN_BASE_URL: 'https://dashscope.aliyuncs.com/compatible-mode/v1' });
  const reply = (content: string) => (async () => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as typeof fetch;
  try {
    const good = await explain(facts, reply('Hotpot A keeps the longest trip to 28 min; Masha gives 3 min.'));
    assert.equal(good.source, 'qwen');
    const bad = await explain(facts, reply('Hotpot A is open until 23:00.'));
    assert.equal(bad.source, 'template');
    process.env.ENABLE_AI = 'false';
    assert.equal((await explain(facts, reply('x'))).source, 'template');
  } finally { process.env = saved; }
});
