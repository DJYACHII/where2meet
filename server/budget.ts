import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { AppError } from './validation.ts';

type Bucket = 'plan' | 'ai' | 'map';
const empty = () => ({plan:0, ai:0, map:0});
const dateKey = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
let day = dateKey();
let spent = empty();
let reserved = 0;
let file: string | undefined;
const scope = new AsyncLocalStorage<{left:number}>();

export function openBudget(path: string) {
  file = path;
  try {
    const saved = JSON.parse(readFileSync(path,'utf8'));
    if (saved.day === day) {
      for (const k of Object.keys(spent) as Bucket[]) {
        if (!Number.isSafeInteger(saved.spent?.[k]) || saved.spent[k]<0) throw new Error('Invalid budget ledger');
      }
      spent = saved.spent;
    }
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
}

export function budgets() {
  const today = dateKey();
  if (today !== day) { day = today; spent = empty(); }
  const cap = Number(process.env.MAX_PROVIDER_CALLS ?? 100);
  if (!Number.isSafeInteger(cap) || cap < 1) throw new Error('Invalid MAX_PROVIDER_CALLS');
  const ai = Math.floor(cap * 0.15), map = Math.floor(cap * 0.1);
  return {day, spent:{...spent}, limits:{plan:cap-ai-map, ai, map}, reserved};
}

/** `spare` = optional retry allowance: held only when the budget has room for it, never a reason to refuse. */
export async function reservePlan<T>(calls:number, work:()=>Promise<T>, spare = 0) {
  const {limits} = budgets();
  const available = limits.plan - spent.plan - reserved;
  if (available < calls) throw new AppError(`This search needs up to ${calls} Gaode calls. ${available} available. Compare fewer places or retry after midnight Beijing time.`,429,'CALL_LIMIT');
  const held = calls + Math.max(0, Math.min(spare, available - calls));
  const ticket = {left:held};
  reserved += held;
  try { return await scope.run(ticket, work); }
  finally { reserved -= ticket.left; }
}

export function debit(bucket:Bucket) {
  const {limits} = budgets();
  const ticket = bucket === 'plan' ? scope.getStore() : undefined;
  const held = bucket === 'plan' && !ticket ? reserved : 0;
  if (spent[bucket]+held >= limits[bucket] || ticket?.left === 0)
    throw new AppError('Daily limit for this service reached. It resets at midnight Beijing time.',429,'CALL_LIMIT');
  const next = {...spent, [bucket]:spent[bucket]+1};
  if (file) {
    writeFileSync(file+'.tmp',JSON.stringify({day,spent:next}),{mode:0o600});
    renameSync(file+'.tmp',file);
  }
  spent = next;
  if (ticket) { ticket.left--; reserved--; }
}
