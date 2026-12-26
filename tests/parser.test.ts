import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWithQwen } from '../server/parser.ts';

test('Qwen parsing sends only preference text and validates the returned form (mock network)', async () => {
  process.env.ENABLE_AI='true';process.env.DASHSCOPE_API_KEY='test-secret';process.env.QWEN_MODEL='test-model';
  process.env.QWEN_BASE_URL='https://dashscope.aliyuncs.com/compatible-mode/v1';
  const constraints={cuisine:'火锅',budget:150,maxMinutes:30,date:'',time:''};
  const mock=(async(input:any,init:any)=>{
    assert.equal(String(input),'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
    const body=JSON.parse(init.body);assert.equal(body.messages[1].content,'Хого до 150 юаней');
    assert.equal(body.response_format.type,'json_object');assert.ok(!init.body.includes('121.'));
    return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(constraints)}}]}));
  }) as typeof fetch;
  const result=await parseWithQwen('Хого до 150 юаней',mock);assert.deepEqual(result.constraints,constraints);
});
test('malformed, truncated and out-of-schema model replies fail without guessed defaults', async () => {
  for(const [reason,content] of [['length','{}'],['stop','not-json'],['stop','{"cuisine":"x","budget":-1,"maxMinutes":30,"date":"","time":""}'],['stop','{"execute":"book"}']]){
    const mock=(async()=>new Response(JSON.stringify({choices:[{finish_reason:reason,message:{content}}]}))) as typeof fetch;
    await assert.rejects(parseWithQwen('Хого до 150 юаней',mock));
  }
});
test('disabled AI does not attempt a provider request', async()=>{
  process.env.ENABLE_AI='false';let calls=0;
  const mock=(async()=>{calls++;throw new Error('must not run');}) as typeof fetch;
  await assert.rejects(parseWithQwen('Хого',mock));assert.equal(calls,0);
});
