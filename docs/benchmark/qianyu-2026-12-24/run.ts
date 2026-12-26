// 33 Qianyu zones approved by the owner on 24 Dec 2026: at most 8,250 credits, once. Dry run (mock, free) without the exact approval:
//   node docs/benchmark/qianyu-2026-12-24/run.ts                                            (mock)
//   node --env-file=.env docs/benchmark/qianyu-2026-12-24/run.ts --approve-credits=8250 --max-new=1
// Every zone is written down BEFORE it is sent. A zone with any record is never sent again. Any unclear answer stops everything.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { validateMultiPolygon } from '../../../server/qianyu/geometry.ts';
import { mockProvider, ProviderError, qianyuGeometry, qianyuProvider } from '../../../server/qianyu/provider.ts';
const LIMIT = 8250, EACH = 250, live = process.argv.includes(`--approve-credits=${LIMIT}`), most = Number(process.argv.find(a => a.startsWith('--max-new='))?.slice(10) ?? 33);
const S: Record<string, [number, number]> = { 徐家汇: [121.436603, 31.195514], 陆家嘴: [121.502129, 31.238259], 五角场: [121.514632, 31.298043], 莘庄: [121.385373, 31.111152], 人民广场: [121.475108, 31.232687], 张江: [121.629182, 31.18913], 静安寺: [121.446533, 31.223231], 虹桥火车站: [121.31891, 31.193987], 中山公园: [121.415773, 31.217948], 世纪公园: [121.550909, 31.209421], 七宝: [121.349221, 31.155287], 大宁: [121.455329, 31.271675], 漕河泾: [121.397769, 31.170644], 闵行交大: [121.435324, 31.018666], 共康路: [121.447063, 31.318936], 松江大学城: [121.232577, 31.053984], 新天地: [121.475182, 31.216367], 外滩: [121.492127, 31.233516], 金桥: [121.611336, 31.26085], 顾村: [121.373009, 31.344594], 长风公园: [121.39632, 31.225254] };
const jobs = [...Object.keys(S).map(name => ({ name, mode: 'transit' as const, minutes: 45 })),
  ...['徐家汇', '陆家嘴', '五角场', '虹桥火车站', '中山公园', '世纪公园'].flatMap(name => (['bicycling', 'driving'] as const).map(mode => ({ name, mode, minutes: 30 })))];
if (jobs.length * EACH !== LIMIT) throw new Error('The list does not match the approved amount.');
const dir = live ? '.meetpoint-qianyu-study' : `${process.env.TMPDIR ?? '/tmp'}/qianyu-study-mock`; mkdirSync(dir, { recursive: true, mode: 0o700 });
const file = `${dir}/ledger.json`, ledger: Record<string, any> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
const save = () => { writeFileSync(`${file}.tmp`, JSON.stringify(ledger, null, 1), { mode: 0o600 }); renameSync(`${file}.tmp`, file); };
const held = () => Object.values(ledger).filter(x => x.state !== 'failed-free').length * EACH; // everything unclear counts as spent
if (live && !process.env.QIANYU_API_KEY) throw new Error('No Qianyu key in .env');
// Reading a status or a result is free, so a dropped connection there is tried again. The paid submit (POST) is never repeated.
const steady: typeof fetch = async (url, init) => { for (let i = 0; ; i++) { try { const a = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }); if (init?.method === 'POST' || (a.ok && (await a.clone().json())?.code === 0) || i >= 6) return a; } catch (e) { if (init?.method === 'POST' || i >= 6) throw e; } await new Promise(z => setTimeout(z, 2500)); } };
const provider = live ? qianyuProvider({ key: process.env.QIANYU_API_KEY!, fetcher: steady, extractGeometry: qianyuGeometry, timeoutMs: 600_000 }) : mockProvider(5);
// Zones that were accepted (and paid) but not read: collect them for free with the saved task number.
if (live) for (const [id, rec] of Object.entries(ledger)) if (rec.receipt && rec.state !== 'ok') {
  const read = async (path: string) => (await steady(`https://aicloud.amap.com/rest/api/qianyu${path}?${new URLSearchParams(rec.receipt)}`, { method: 'GET', headers: { key: process.env.QIANYU_API_KEY! } })).json() as any;
  try {
    let st = await read('/task/status'); for (let i = 0; i < 60 && (st?.data?.status === 0 || st?.data?.status === 1); i++) { await new Promise(z => setTimeout(z, 4000)); st = await read('/task/status'); }
    if (st?.data?.status === 3) { rec.state = 'failed-free'; save(); console.log('failed, not charged', id); continue; }
    const out = await read('/task/result'); if (st?.data?.status !== 2 || out?.data?.status !== 2 || out.data.taskId !== rec.receipt.taskId) throw new Error('not ready');
    writeFileSync(`${dir}/raw-${id.replaceAll('|', '-')}.json`, JSON.stringify(out), { mode: 0o600 });
    rec.rings = validateMultiPolygon(qianyuGeometry(out.data.result, { point: rec.point, mode: rec.mode, minutes: rec.minutes })); rec.state = 'ok'; delete rec.error; save(); console.log('collected for free', id);
  } catch (e) { console.log('still not readable', id, (e as Error).message.slice(0, 80)); }
}
let stop = '', fresh = 0; const queue = jobs.map(j => ({ ...j, id: `${j.name}|${j.mode}|${j.minutes}` })).filter(j => !ledger[j.id]);
async function worker() {
  while (!stop && queue.length && fresh < most) {
    if (held() + EACH > LIMIT) { stop = 'limit reached'; break; }
    const j = queue.shift()!; fresh++; const t = Date.now(), rec: any = ledger[j.id] = { state: 'sending', at: new Date().toISOString(), point: S[j.name], mode: j.mode, minutes: j.minutes }; save();
    try {
      const { rings } = await provider.isochrone({ point: S[j.name]!, mode: j.mode, minutes: j.minutes }, undefined, { onRequestId: id => { rec.requestId = id; save(); }, onReceipt: r => { rec.receipt = r; rec.state = 'waiting'; save(); }, onRawResult: json => { const f = `${dir}/raw-${j.id.replaceAll('|', '-')}.json`; writeFileSync(f, JSON.stringify(json), { mode: 0o600 }); chmodSync(f, 0o600); } });
      rec.state = 'ok'; rec.rings = rings; save(); console.log('ok', j.id, `${rings[0]![0]!.length} points`, `${Math.round((Date.now() - t) / 1000)} s`, 'held', held());
    } catch (e) { rec.state = e instanceof ProviderError && e.charged === 'no' ? 'failed-free' : 'unknown'; rec.error = e instanceof ProviderError ? e.code : 'ERROR'; save(); console.log(rec.state, j.id, rec.error); if (!rec.receipt || rec.error === 'QIANYU_BAD_GEOMETRY') stop = `stopped after ${j.id}: ${rec.error}`; }
  }
}
await Promise.all(Array.from({ length: 5 }, worker));
console.log(live ? 'LIVE' : 'MOCK', 'zones ok', Object.values(ledger).filter(x => x.state === 'ok').length, 'of', jobs.length, '| credits counted', held(), 'of', LIMIT, stop && `| ${stop}`);
