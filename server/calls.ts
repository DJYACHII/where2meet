// A log of every call to Gaode and Qwen: when, which service, how long, how it ended. Never keys, search words, addresses or
// positions, so it can be shown to anyone. One JSON object per line; the file is replaced when it reaches 3 MB (one older copy is kept).
import { appendFileSync, readFileSync, renameSync, statSync } from 'node:fs';

export type Call = { at: string; service: string; path: string; ms: number; result: string };
type Sum = { calls: number; failed: number; ms: number };
const MAX_BYTES = 3_000_000, KEEP_DAYS = 14;
const days = new Map<string, Map<string, Sum>>();
let file: string | undefined, since: string | null = null;
const dayOf = (at: string) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date(at));

function add(c: Call) {
  const day = dayOf(c.at), key = `${c.service} ${c.path}`, list = days.get(day) ?? new Map<string, Sum>(), s = list.get(key) ?? { calls: 0, failed: 0, ms: 0 };
  // "cancelled" means the person typed on or left: not a fault.
  s.calls++; s.ms += c.ms; if (c.result !== 'ok' && c.result !== 'cancelled') s.failed++;
  list.set(key, s); days.set(day, list); since ??= c.at;
  if (days.size > KEEP_DAYS) days.delete([...days.keys()].sort()[0]!);
}
export function openCalls(path: string) {
  file = path; days.clear(); since = null;
  for (const f of [`${path}.1`, path]) try { for (const line of readFileSync(f, 'utf8').split('\n')) if (line) try { add(JSON.parse(line)); } catch { /* a half-written line */ } } catch { /* no log yet */ }
}
export function record(service: string, path: string, started: number, result: string) {
  const c: Call = { at: new Date().toISOString(), service, path: path.split('?')[0]!, ms: Math.max(0, Date.now() - started), result: result.slice(0, 24) };
  add(c); if (!file) return;
  try { try { if (statSync(file).size > MAX_BYTES) renameSync(file, `${file}.1`); } catch { /* first line */ } appendFileSync(file, `${JSON.stringify(c)}\n`, { mode: 0o600 }); } catch { /* the log must never stop the site */ }
}
/** Totals by day and service, newest day first. */
export function callSummary() {
  return { since, note: 'Counts only: no keys, search words, addresses or positions are logged.', days: [...days].sort(([a], [b]) => b.localeCompare(a)).map(([day, list]) => ({ day,
    services: [...list].sort((a, b) => b[1].calls - a[1].calls).map(([name, s]) => ({ service: name, calls: s.calls, failed: s.failed, averageMs: Math.round(s.ms / s.calls) })) })) };
}
export function resetCallsForTests() { days.clear(); file = undefined; since = null; }
