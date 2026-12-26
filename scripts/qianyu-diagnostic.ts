// One-zone Qianyu isochrone diagnostic: discovers the real result schema for ONE public landmark.
//
//   Dry run (default, no network):  node --env-file=.env scripts/qianyu-diagnostic.ts
//   Paid run (ONLY after the owner explicitly approves 250 credits):
//                                   node --env-file=.env scripts/qianyu-diagnostic.ts --approve-credits=250
//
// Guarantees:
// - At most ONE paid submit, ever, per state file. The state file (with requestId) is created exclusively
//   (O_EXCL) and fsynced BEFORE the submit. That file is the durable reservation: the server adds its 250
//   credits to the daily/pilot caps (diagnosticSpend), unless the task explicitly failed.
// - The receipt (taskId + taskType) is stored immediately after the submit.
// - Later runs only poll that same task (status/result are free). No automatic resubmits, ever.
// - If the submit outcome is ambiguous, the run stops and later runs refuse to submit again.
// - The raw result is saved locally (0600, git-ignored) and never printed. Only a sanitized structure
//   (keys, types, counts, URL hosts/extensions) is reported. Download references are NOT fetched, and the
//   API key is never sent to any host other than the Qianyu API base.
import { openSync, writeSync, fsyncSync, closeSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { qianyuGeometry } from '../server/qianyu/provider.ts';
import { validateMultiPolygon, type MultiPolygon } from '../server/qianyu/geometry.ts';

export const DIAGNOSTIC = { location: [121.475, 31.232] as [number, number], label: "People's Square", travelTimeMinutes: 15, transportModeCode: 2, credits: 250 };
const BASE = 'https://aicloud.amap.com/rest/api/qianyu';

type State = {
  version: 1; phase: 'submitting' | 'submit-ambiguous' | 'submitted' | 'failed' | 'done';
  requestId: string; createdAt: string; request: typeof DIAGNOSTIC;
  receipt?: { taskId: string; taskType: string }; submittedAt?: string;
  lastStatus?: { status: unknown; phase?: unknown; statusName?: unknown; at: string };
  resultFile?: string; capturedAt?: string; note?: string;
};
export type Options = { dir: string; key?: string; approve?: number; fetcher?: typeof fetch; log?: (line: string) => void;
  pollMs?: number; maxWaitMs?: number; requestTimeoutMs?: number; base?: string };

const files = (dir: string) => ({ state: join(dir, '.meetpoint-qianyu-diagnostic.json'), result: join(dir, '.meetpoint-qianyu-diagnostic-result.json') });
function atomicWrite(path: string, data: unknown) {
  writeFileSync(path + '.tmp', JSON.stringify(data, null, 2), { mode: 0o600 });
  renameSync(path + '.tmp', path);
}

/** Credits this diagnostic counts against the server's caps (read by the server on every budget check). */
export function diagnosticSpend(dir: string): { credits: number; day: string | null } {
  const path = files(dir).state;
  if (!existsSync(path)) return { credits: 0, day: null };
  try {
    const s = JSON.parse(readFileSync(path, 'utf8')) as State;
    const day = s.createdAt ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date(s.createdAt)) : null;
    return { credits: s.phase === 'failed' ? 0 : DIAGNOSTIC.credits, day };
  } catch { return { credits: DIAGNOSTIC.credits, day: null }; } // unreadable: stay conservative
}

/** The captured zone, parsed strictly, for free reuse (cache seed and map check). Null if not captured. */
export function diagnosticZone(dir: string): { input: { point: [number, number]; mode: 'walking'; minutes: number }; rings: MultiPolygon; capturedAt: string; taskId: string } | null {
  const f = files(dir);
  if (!existsSync(f.state) || !existsSync(f.result)) return null;
  const s = JSON.parse(readFileSync(f.state, 'utf8')) as State;
  if (s.phase !== 'done' || !s.capturedAt || !s.receipt) return null;
  const raw = JSON.parse(readFileSync(f.result, 'utf8'));
  const input = { point: DIAGNOSTIC.location, mode: 'walking' as const, minutes: DIAGNOSTIC.travelTimeMinutes };
  return { input, rings: validateMultiPolygon(qianyuGeometry(raw?.data?.result, input)), capturedAt: s.capturedAt, taskId: s.receipt.taskId };
}

/** Structure only: key names, JSON types, array lengths, string lengths; URLs reduced to host + extension. */
export function sanitize(value: unknown, depth = 0): unknown {
  if (depth > 8) return '…';
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    const sample = value.slice(0, 2).map(v => sanitize(v, depth + 1));
    return { type: 'array', length: value.length, ...(value.length ? { first: sample[0], ...(value.length > 1 && JSON.stringify(sample[1]) !== JSON.stringify(sample[0]) ? { second: sample[1] } : {}) } : {}) };
  }
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value as object).map(([k, v]) => [k, sanitize(v, depth + 1)]));
  if (typeof value === 'string') {
    if (/^https?:\/\//i.test(value)) {
      try { const u = new URL(value); const ext = u.pathname.match(/\.([a-z0-9]{1,8})$/i)?.[1] ?? null; return { type: 'url', host: u.host, extension: ext, hasQuery: Boolean(u.search) }; }
      catch { return { type: 'string', length: value.length }; }
    }
    const coordLike = /^-?\d+(\.\d+)?,-?\d+(\.\d+)?([;| ]-?\d+(\.\d+)?,-?\d+(\.\d+)?)*$/.test(value.trim());
    return { type: 'string', length: value.length, ...(coordLike ? { looksLike: 'coordinate list', pairs: value.trim().split(/[;| ]/).length, separator: value.includes(';') ? ';' : value.includes('|') ? '|' : ' ' } : {}) };
  }
  return typeof value;
}

export async function runDiagnostic(o: Options): Promise<{ outcome: string; report?: unknown }> {
  const log = o.log ?? (() => {});
  const f = files(o.dir);
  const fetcher = o.fetcher ?? fetch;
  const base = o.base ?? BASE;
  const call = async (url: string, init: RequestInit) => {
    if (!url.startsWith(base + '/')) throw new Error('refusing to send the key outside the Qianyu API base');
    const res = await fetcher(url, { ...init, headers: { key: o.key!, ...(init.headers as Record<string, string> ?? {}) }, signal: AbortSignal.timeout(o.requestTimeoutMs ?? 15000) });
    return { ok: res.ok, json: await res.json().catch(() => null) as any };
  };
  let state: State | null = existsSync(f.state) ? JSON.parse(readFileSync(f.state, 'utf8')) : null;
  const save = (s: State) => { atomicWrite(f.state, s); state = s; };

  log(`Key present: ${o.key ? 'yes' : 'no'}.`);
  log(`Zone: ${DIAGNOSTIC.label} ${DIAGNOSTIC.location.join(',')}, walking navigation (mode 2), ${DIAGNOSTIC.travelTimeMinutes} min, ${DIAGNOSTIC.credits} credits.`);
  if (state?.phase === 'done') {
    log('Already captured; reusing the saved result (no network).');
    return { outcome: 'reused', report: sanitize(JSON.parse(readFileSync(f.result, 'utf8'))) };
  }
  if (state?.phase === 'submitting' || state?.phase === 'submit-ambiguous') {
    // 'submitting' = another run is mid-submit, or one was interrupted. Either way: never submit again.
    log('An earlier submit is in progress or has an unknown outcome. Not resubmitting. Check usage in the Qianyu console.');
    return { outcome: 'ambiguous' };
  }
  if (state?.phase === 'failed') { log('The diagnostic task failed earlier. Not resubmitting.'); return { outcome: 'failed' }; }

  if (!state) {
    if (!o.key) { log('No QIANYU_API_KEY in the server environment. Nothing to do.'); return { outcome: 'no-key' }; }
    if (o.approve !== DIAGNOSTIC.credits) {
      log(`Dry run: no network call. To spend exactly ${DIAGNOSTIC.credits} credits, rerun with --approve-credits=${DIAGNOSTIC.credits} after the owner approves.`);
      return { outcome: 'dry-run' };
    }
    // Exclusive creation: a second concurrent run cannot also submit.
    const requestId = randomUUID();
    const fresh: State = { version: 1, phase: 'submitting', requestId, createdAt: new Date().toISOString(), request: DIAGNOSTIC };
    let fd: number;
    try { fd = openSync(f.state, 'wx', 0o600); } catch { log('Another diagnostic run already started. Not submitting.'); return { outcome: 'locked' }; }
    writeSync(fd, JSON.stringify(fresh, null, 2)); fsyncSync(fd); closeSync(fd);
    state = fresh;
    let receipt: State['receipt'];
    try {
      const { ok, json } = await call(`${base}/task/submit/isochrone`, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ request: { location: DIAGNOSTIC.location.join(','), travelTimeMinutes: DIAGNOSTIC.travelTimeMinutes, transportModeCode: DIAGNOSTIC.transportModeCode }, requestId }) });
      const d = json?.data;
      if (ok && json?.code === 0 && typeof d?.taskId === 'string' && d.taskId && typeof d?.taskType === 'string' && d.taskType) receipt = { taskId: d.taskId, taskType: d.taskType };
    } catch { /* ambiguous below */ }
    if (!receipt) {
      save({ ...state, phase: 'submit-ambiguous', note: 'Submit response missing, unreadable or rejected; credits stay counted.' });
      log('Submit outcome is ambiguous. Stopped; will not resubmit. Check usage in the Qianyu console.');
      return { outcome: 'ambiguous' };
    }
    save({ ...state, phase: 'submitted', receipt, submittedAt: new Date().toISOString() });
    log('Task accepted; receipt stored.');
  }

  if (!o.key) { log('No QIANYU_API_KEY in the server environment; cannot poll. Nothing was sent.'); return { outcome: 'no-key' }; }
  // Free polling of the SAME task only.
  const s = state as State & { receipt: NonNullable<State['receipt']> };
  const q = (path: string) => `${base}${path}?${new URLSearchParams({ taskId: s.receipt.taskId, taskType: s.receipt.taskType })}`;
  const deadline = Date.now() + (o.maxWaitMs ?? 180000);
  while (Date.now() < deadline) {
    let status: unknown;
    try {
      const { ok, json } = await call(q('/task/status'), { method: 'GET' });
      const d = json?.data;
      if (!ok || json?.code !== 0 || d?.taskId !== s.receipt.taskId || (d.type !== undefined && d.type !== s.receipt.taskType)) throw new Error();
      status = d.status;
      save({ ...s, lastStatus: { status, phase: d.phase, statusName: d.statusName, at: new Date().toISOString() } });
    } catch { log('Could not read the task status this time. Run again later to resume (free).'); return { outcome: 'pending' }; }
    if (status === 3) { save({ ...(state as State), phase: 'failed' }); log('Qianyu reported the task as failed. Not resubmitting.'); return { outcome: 'failed' }; }
    if (status === 2) {
      let raw: any;
      try {
        const { ok, json } = await call(q('/task/result'), { method: 'GET' });
        if (!ok || json?.code !== 0 || json?.data?.taskId !== s.receipt.taskId) throw new Error();
        raw = json;
      } catch { log('Task done, but the result could not be read this time. Run again later to resume (free).'); return { outcome: 'pending' }; }
      atomicWrite(f.result, raw); // full response, local only, 0600
      save({ ...(state as State), phase: 'done', resultFile: f.result, capturedAt: new Date().toISOString() });
      const report = sanitize(raw);
      log('Result captured locally (0600). Sanitized structure follows; no values, secrets or signed references are shown.');
      return { outcome: 'captured', report };
    }
    if (status !== 0 && status !== 1) { log('Unknown task state. Stopped; run again later to resume (free).'); return { outcome: 'pending' }; }
    await new Promise(r => setTimeout(r, o.pollMs ?? 3000));
  }
  log('Still running. Run again later to resume (free).');
  return { outcome: 'pending' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const approve = process.argv.find(a => a.startsWith('--approve-credits='))?.split('=')[1];
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..');
  runDiagnostic({ dir, key: process.env.QIANYU_API_KEY || undefined, approve: approve ? Number(approve) : undefined, log: line => console.log(line) })
    .then(r => { if (r.report) console.log(JSON.stringify(r.report, null, 2)); console.log(`Outcome: ${r.outcome}`); })
    .catch(() => { console.error('Diagnostic stopped with an internal error (details withheld to avoid leaking secrets).'); process.exitCode = 1; });
}
