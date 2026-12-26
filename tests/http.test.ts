import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server/index.ts';
import { demoParticipants, demoCenter } from '../server/demo.ts';

test('local HTTP workflow, capability gating, error handling and secret boundaries', async t => {
  process.env.ENABLE_LIVE_APIS='false';process.env.ENABLE_AI='false';
  process.env.AMAP_WEB_KEY='server-only-test-key';process.env.AMAP_JS_SECURITY_CODE='server-only-test-code';process.env.DASHSCOPE_API_KEY='server-only-test-ai';
  const server=createApp();server.listen(0,'127.0.0.1');await once(server,'listening');
  const address=server.address() as {port:number};const base=`http://127.0.0.1:${address.port}`;
  t.after(()=>new Promise<void>(resolve=>{server.closeAllConnections();server.close(()=>resolve());}));
  const configResponse=await fetch(`${base}/api/config`);const configText=await configResponse.text();const config=JSON.parse(configText);
  assert.equal(config.liveReady,false);assert.equal(config.aiReady,false);
  for(const secret of ['server-only-test-key','server-only-test-code','server-only-test-ai'])assert.ok(!configText.includes(secret));
  const home=await fetch(base);assert.equal(home.status,200);assert.match(await home.text(),/Where2Meet/);assert.equal(home.headers.get('cache-control'),'no-store');
  const input={provider:'demo',objective:'fair',participants:demoParticipants,constraints:{cuisine:'',budget:null,maxMinutes:null,date:'',time:''},center:demoCenter,radius:500};
  const post=(path:string,body:any,origin?:string)=>fetch(`${base}${path}`,{method:'POST',headers:{'Content-Type':'application/json',...(origin?{Origin:origin}:{})},body:JSON.stringify(body)});
  const planned=await post('/api/plan',input);assert.equal(planned.status,200);const result=await planned.json();assert.equal(result.ranked[0].venue.id,'demo-b');assert.equal(result.evaluated,3);assert.equal(result.usage.total,0);
  assert.equal((await post('/api/plan',input,'https://unrelated.example')).status,403);
  assert.equal((await post('/api/plan',{...input,provider:'live'})).status,503);
  // Without a model the sentence is still read, by rules.
  const parsed=await post('/api/parse',{text:'Хого до 150 юаней'});assert.equal(parsed.status,200);
  assert.deepEqual((await parsed.json()).constraints,{cuisine:'Хого',budget:150,maxMinutes:null,date:'',time:''});
  assert.equal((await post('/api/plan',{...input,participants:[]})).status,400);
  assert.equal((await fetch(`${base}/.env`)).status,404);
  assert.equal((await fetch(`${base}/server/index.ts`)).status,404);
  assert.equal((await fetch(`${base}/_AMapService/v99/arbitrary?key=bad`)).status,503);
  const wrong=await fetch(`${base}/api/plan`,{method:'POST',body:'not-json'});assert.equal(wrong.status,415);
});
