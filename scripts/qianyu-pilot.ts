// Second real group run (4 friends, different districts, 4 transport modes) for the Where2Meet demo.
// Talks to the LOCAL server only. Spends at most 1000 credits (4 zones x 250) and only with --approve-credits=1000.
//   node scripts/qianyu-pilot.ts --approve-credits=1000 [--base=http://127.0.0.1:4174]
// Never prints keys. Prints only status, counts and credits. The server saves the finished job under .meetpoint-qianyu-jobs/.
const arg = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.split('=')[1];
const base = arg('base') ?? 'http://127.0.0.1:4174';
const approve = Number(arg('approve-credits') ?? 0);
const participants = [
  { id: 'jingan', point: [121.4455, 31.2235], mode: 'walking', minutes: 20 },
  { id: 'xujiahui', point: [121.437, 31.1945], mode: 'transit', minutes: 25 },
  { id: 'lujiazui', point: [121.5025, 31.2397], mode: 'bicycling', minutes: 25 },
  { id: 'hengshan', point: [121.4415, 31.2085], mode: 'driving', minutes: 20 },
];
const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({})); if (!res.ok) throw new Error(`${path}: ${res.status} ${(data as any).error ?? ''}`); return data as any;
};
const cfg = await call('GET', '/api/config');
console.log('Qianyu config:', JSON.stringify({ live: cfg.qianyu?.live, blocked: cfg.qianyu?.liveBlocked ?? null, daily: cfg.qianyu?.daily, pilot: cfg.qianyu?.pilot }));
if (!cfg.qianyu?.live) { console.log('Live Qianyu is OFF on this server. Nothing was spent.'); process.exit(1); }
const est = await call('POST', '/api/reach/estimate', { provider: 'live', participants });
console.log(`Estimate: ${est.newZones} new zones, ${est.totalCredits} credits (cached zones are free).`);
if (est.totalCredits > 1000) { console.log('Estimate is above 1000. Stopped. Nothing was spent.'); process.exit(1); }
if (approve !== 1000) { console.log('Dry run only. Add --approve-credits=1000 to spend. Nothing was spent.'); process.exit(0); }
const job = await call('POST', '/api/reach/jobs', { estimateId: est.estimateId });
const id = job.jobId ?? job.id; console.log('Started job', id);
for (let i = 0; i < 200; i++) {
  await new Promise(r => setTimeout(r, 3000));
  const j = await call('GET', `/api/reach/jobs/${id}`);
  const zones = (j.zones ?? []).map((z: any) => `${z.personId}:${z.status}`).join(' ');
  console.log(`[${i * 3}s] ${j.status} ${zones}`);
  if (['done', 'partial', 'failed', 'cancelled'].includes(j.status)) {
    console.log(JSON.stringify({ jobId: id, status: j.status, creditsSpent: j.creditsSpent ?? null, overlap: j.overlap?.status ?? null, venues: (j.venues ?? []).length, inside: (j.venues ?? []).filter((v: any) => v.insideOverlap).length }));
    console.log('Saved under .meetpoint-qianyu-jobs/.');
    process.exit(0);
  }
}
console.log('Still running after 10 minutes. Run again later: it only polls, it does not resubmit.');
