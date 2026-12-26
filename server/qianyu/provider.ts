// Isochrone providers: a labelled mock (no network, no credits) and the Qianyu live adapter.
import type { Mode, Point } from '../types.ts';
import { randomUUID } from 'node:crypto';
import { AppError } from '../validation.ts';
import { validateMultiPolygon, type MultiPolygon } from './geometry.ts';

// Qianyu transportModeCode (audited catalog): 1 walking distance, 2 walking navigation, 3 cycling, 4 e-bike,
// 5 driving distance, 6 transit. MeetPoint uses the navigation variant for walking. Qianyu lists only a
// distance-based variant for driving; how it treats traffic is not documented, so we say exactly that.
export const MODE_CODES: Record<Mode, { code: number; label: string; caveat: string | null }> = {
  walking: { code: 2, label: 'walking navigation', caveat: null },
  bicycling: { code: 3, label: 'cycling', caveat: null },
  moped: { code: 4, label: 'e-bike', caveat: null },
  driving: { code: 5, label: 'driving (distance-based)', caveat: 'Qianyu describes its driving zone as distance-based; how traffic is handled is not documented.' },
  transit: { code: 6, label: 'public transport', caveat: null },
};

export type ZoneInput = { point: Point; mode: Mode; minutes: number };
export type ZoneResult = { rings: MultiPolygon; providerTaskId: string | null };
export type Provider = {
  name: 'mock' | 'qianyu';
  /** Throws AppError. `charged` on the error says whether credits may have been used ('no' only when certain). */
  isochrone(input: ZoneInput, signal?: AbortSignal, hooks?: LiveHooks): Promise<ZoneResult>;
};

export class ProviderError extends AppError {
  charged: 'no' | 'unknown';
  constructor(message: string, code: string, charged: 'no' | 'unknown') { super(message, 502, code); this.charged = charged; }
}

// ---------- Mock: deterministic, clearly synthetic shapes ----------
const kmh: Record<Mode, number> = { walking: 4.5, bicycling: 13, moped: 20, driving: 22, transit: 16 };
function seeded(seed: number) { return () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }; }

export function mockShape({ point, mode, minutes }: ZoneInput): MultiPolygon {
  const [lng, lat] = point;
  const radiusKm = Math.max(.25, kmh[mode] * minutes / 60 * .55);
  const rand = seeded(Math.round(lng * 1e4 + lat * 1e4 * 7 + minutes * 13 + Object.keys(kmh).indexOf(mode)));
  const ring: [number, number][] = [];
  const steps = 36;
  for (let i = 0; i < steps; i++) {
    const a = i / steps * Math.PI * 2;
    const r = radiusKm * (.75 + rand() * .45);
    ring.push([Number((lng + r * Math.cos(a) / (111.32 * Math.cos(lat * Math.PI / 180))).toFixed(6)), Number((lat + r * Math.sin(a) / 110.57).toFixed(6))]);
  }
  ring.push(ring[0]);
  const shape: MultiPolygon = [[ring]];
  if (mode === 'transit' && minutes >= 20) {
    // A hole and a detached patch, like station-based transit zones; exercises hole and multipolygon handling.
    const h = radiusKm * .18, ox = radiusKm * .45 / (111.32 * Math.cos(lat * Math.PI / 180)), oy = radiusKm * .3 / 110.57;
    const dlng = h / (111.32 * Math.cos(lat * Math.PI / 180)), dlat = h / 110.57;
    const r6 = (v: number) => Number(v.toFixed(6));
    shape[0].push([[r6(lng + ox - dlng), r6(lat + oy - dlat)], [r6(lng + ox + dlng), r6(lat + oy - dlat)], [r6(lng + ox + dlng), r6(lat + oy + dlat)], [r6(lng + ox - dlng), r6(lat + oy + dlat)], [r6(lng + ox - dlng), r6(lat + oy - dlat)]]);
    const px = radiusKm * 1.35 / (111.32 * Math.cos(lat * Math.PI / 180)), p = .006;
    shape.push([[[r6(lng + px - p), r6(lat - p)], [r6(lng + px + p), r6(lat - p)], [r6(lng + px + p), r6(lat + p)], [r6(lng + px - p), r6(lat + p)], [r6(lng + px - p), r6(lat - p)]]]);
  }
  return shape;
}

export function mockProvider(delayMs = 700, fail: (input: ZoneInput) => boolean = () => false): Provider {
  return {
    name: 'mock',
    async isochrone(input, signal) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, delayMs);
        signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new ProviderError('Cancelled.', 'CANCELLED', 'no')); }, { once: true });
      });
      if (fail(input)) throw new ProviderError('Mock provider failure (test).', 'QIANYU_FAILED', 'no');
      return { rings: validateMultiPolygon(mockShape(input)), providerTaskId: null };
    },
  };
}

// ---------- Live: Qianyu ----------
// Protocol verified in the Qianyu Open API console docs:
//   POST {base}/task/submit/isochrone  {request:{location,travelTimeMinutes,transportModeCode}, requestId}
//        -> {code:0, data:{taskId, taskType}}                                   (250 credits per successful task)
//   GET  {base}/task/status?taskId&taskType -> {code:0, data:{status:0|1|2|3, type, ...}}       (free)
//   GET  {base}/task/result?taskId&taskType -> {code:0, data:{status, result:{...}}}           (free)
// The API key travels only in the `key` header. Business `code` must be 0 even on HTTP 200.
// NOT documented: where/how the isochrone polygon sits inside data.result. Until a verified extractor is
// supplied, the adapter refuses BEFORE any network call, so no credits can be spent on an unreadable result.
export type Receipt = { taskId: string; taskType: string };
export type GeometryExtractor = (result: unknown, input: ZoneInput) => unknown; // must return a multipolygon for validateMultiPolygon

/**
 * Verified from a real Qianyu isochrone result (diagnostic 13.12, People's Square, walking 15 min):
 *   data.result = { polygon: "lng,lat;lng,lat;...", polygonFormat: "lnglat_semicolon", location: "lng,lat",
 *                   travelTimeMinutes, transportModeCode, calculateMethod, smooth, excludeWater }
 * One closed outer ring, GCJ-02, no holes in that format. Anything else is rejected, never guessed:
 * another polygonFormat, extra separators (possible multi-ring encodings), malformed pairs, or echoed
 * parameters that differ from what we asked for.
 */
export const qianyuGeometry: GeometryExtractor = (result, input) => {
  const r = result as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') throw new Error('result is not an object');
  if (r.polygonFormat !== 'lnglat_semicolon') throw new Error('unsupported polygonFormat');
  if (typeof r.polygon !== 'string' || !r.polygon.trim()) throw new Error('polygon missing');
  if (r.travelTimeMinutes !== input.minutes || r.transportModeCode !== MODE_CODES[input.mode].code) throw new Error('echoed parameters differ');
  // The observed schema always echoes location as exactly "lng,lat": require it.
  if (typeof r.location !== 'string') throw new Error('echoed location missing');
  const loc = r.location.trim().split(',');
  if (loc.length !== 2 || loc.some(p => !/^-?\d+(\.\d+)?$/.test(p.trim()))) throw new Error('echoed location malformed');
  const [x, y] = loc.map(Number);
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x - input.point[0]) > 1e-6 || Math.abs(y - input.point[1]) > 1e-6) throw new Error('echoed location differs');
  const text = r.polygon.trim().replace(/;$/, '');
  if (!/^[-0-9.,;]+$/.test(text)) throw new Error('unexpected characters in polygon');
  const ring = text.split(';').map(pair => {
    const parts = pair.split(',');
    if (parts.length !== 2 || parts.some(p => !/^-?\d+(\.\d+)?$/.test(p))) throw new Error('malformed coordinate pair');
    return [Number(parts[0]), Number(parts[1])];
  });
  return [[ring]];
};
export type LiveHooks = { onRequestId?(requestId: string): void; onReceipt?(receipt: Receipt): void; onRawResult?(json: unknown): void };

export function qianyuProvider(options: { key: string; base?: string; fetcher?: typeof fetch; extractGeometry?: GeometryExtractor;
  pollMs?: number; timeoutMs?: number; requestTimeoutMs?: number }): Provider {
  const base = options.base ?? 'https://aicloud.amap.com/rest/api/qianyu';
  const fetcher = options.fetcher ?? fetch;
  const headers = { key: options.key };
  async function call(url: string, init: RequestInit, signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(options.requestTimeoutMs ?? 15000);
    const res = await fetcher(url, { ...init, headers: { ...headers, ...(init.headers as Record<string, string> ?? {}) }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    const json = await res.json().catch(() => null) as { code?: unknown; data?: Record<string, unknown> } | null;
    return { ok: res.ok, json };
  }
  const query = (path: string, r: Receipt) => `${base}${path}?${new URLSearchParams({ taskId: r.taskId, taskType: r.taskType })}`;
  return {
    name: 'qianyu',
    async isochrone(input, signal, hooks) {
      const extract = options.extractGeometry;
      if (!extract) throw new ProviderError('Qianyu isochrone result format is not documented yet; live zones are disabled.', 'QIANYU_SCHEMA_UNVERIFIED', 'no');
      const minutes = input.minutes;
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60) throw new ProviderError('Qianyu accepts 1 to 60 minutes.', 'QIANYU_BAD_INPUT', 'no');
      const requestId = randomUUID();
      hooks?.onRequestId?.(requestId); // persisted by the caller before the paid submit
      const body = JSON.stringify({ request: { location: `${input.point[0]},${input.point[1]}`, travelTimeMinutes: minutes, transportModeCode: MODE_CODES[input.mode].code }, requestId });
      let receipt: Receipt;
      try {
        const { ok, json } = await call(`${base}/task/submit/isochrone`, { method: 'POST', headers: { 'content-type': 'application/json' }, body }, signal);
        const taskId = json?.data?.taskId, taskType = json?.data?.taskType;
        if (ok && json?.code === 0 && typeof taskId === 'string' && taskId && typeof taskType === 'string' && taskType) receipt = { taskId, taskType };
        // The docs do not say that a non-zero submit code guarantees no task was accepted, so even an explicit
        // rejection keeps its credits counted until reconciled by hand.
        else if (json && json.code !== 0 && json.code !== undefined && !taskId) throw new ProviderError('Qianyu rejected the task.', 'QIANYU_REJECTED', 'unknown');
        else throw new ProviderError('Unreadable Qianyu submit response.', 'QIANYU_FAILED', 'unknown');
      } catch (error) {
        // Never echo provider text or headers: they could contain the key or signed references.
        if (error instanceof ProviderError) throw error;
        throw new ProviderError('Qianyu did not confirm the task.', 'QIANYU_FAILED', 'unknown');
      }
      hooks?.onReceipt?.(receipt);
      const deadline = Date.now() + (options.timeoutMs ?? 120000);
      while (true) {
        if (Date.now() > deadline) throw new ProviderError('Qianyu task timed out; it may still finish and use credits.', 'QIANYU_TIMEOUT', 'unknown');
        await new Promise(resolve => setTimeout(resolve, options.pollMs ?? 3000));
        if (signal?.aborted) throw new ProviderError('Stopped waiting; the task may still finish and use credits.', 'CANCELLED', 'unknown');
        let status: unknown;
        try {
          const { ok, json } = await call(query('/task/status', receipt), { method: 'GET' }, signal);
          if (!ok || json?.code !== 0 || json?.data?.taskId !== receipt.taskId || (json.data.type !== undefined && json.data.type !== receipt.taskType)) throw new Error('bad status');
          status = json.data.status;
        } catch { throw new ProviderError('Could not read the Qianyu task status.', 'QIANYU_FAILED', 'unknown'); }
        if (status === 0 || status === 1) continue;
        // Documented: 250 credits per *successful* task, so an explicit terminal failure is not charged.
        if (status === 3) throw new ProviderError('Qianyu reported the task as failed.', 'QIANYU_TASK_FAILED', 'no');
        if (status !== 2) throw new ProviderError('Unknown Qianyu task state.', 'QIANYU_FAILED', 'unknown');
        // Completed (charged). From here on every failure keeps the credits counted.
        let result: unknown;
        try {
          const { ok, json } = await call(query('/task/result', receipt), { method: 'GET' }, signal);
          if (!ok || json?.code !== 0 || json?.data?.taskId !== receipt.taskId || json.data.status !== 2 || json.data.result == null) throw new Error('bad result');
          result = json.data.result;
          // Paid result: keep the raw response privately before parsing, so an unexpected format can be studied
          // and re-used without buying the zone again.
          try { hooks?.onRawResult?.(json); } catch { /* storage failure must not lose the parsed result */ }
        } catch { throw new ProviderError('Could not read the Qianyu task result.', 'QIANYU_FAILED', 'unknown'); }
        let rings;
        try { rings = validateMultiPolygon(extract(result, input)); }
        catch { throw new ProviderError('Qianyu result geometry could not be read.', 'QIANYU_BAD_GEOMETRY', 'unknown'); }
        return { rings, providerTaskId: receipt.taskId };
      }
    },
  };
}
