import { AsyncLocalStorage } from 'node:async_hooks';
import { isIP } from 'node:net';
import type { IncomingMessage } from 'node:http';
import { AppError } from './validation.ts';

type Account = {day: string; spent: number; reserved: number; at: number; requests: number};
type Scope = {account: Account; limit: number; ticket?: {left: number}};
const scope = new AsyncLocalStorage<Scope>();
const today = () => new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Shanghai'}).format(new Date());

export function clientAddress(req: IncomingMessage) {
  const peer = req.socket.remoteAddress ?? 'unknown';
  const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer);
  if (process.env.TRUST_PROXY === 'true' && local) {
    const header = req.headers['x-forwarded-for'];
    const address = typeof header === 'string' ? header.split(',').at(-1)?.trim() : undefined;
    if (address && isIP(address)) return address.replace(/^::ffff:/, '');
  }
  return peer.replace(/^::ffff:/, '');
}
export function createRequestLimits() {
  const accounts = new Map<string, Account>();
  return {
    run<T>(req: IncomingMessage, work: () => T): T {
      const day = today();
      for (const [ip, record] of accounts) if (record.day !== day && !record.reserved) accounts.delete(ip);
      const ip = clientAddress(req);
      let account = accounts.get(ip);
      if (!account) {
        if (accounts.size >= 10000) throw new AppError('Server is busy. Please retry later.', 429, 'RATE_LIMIT');
        account = {day, spent: 0, reserved: 0, at: Date.now(), requests: 0};
        accounts.set(ip, account);
      }
      if (account.day !== day) { account.day = day; account.spent = 0; }
      const limit = Number(process.env.MAX_IP_PROVIDER_CALLS ?? 100);
      if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Invalid MAX_IP_PROVIDER_CALLS');
      return scope.run({account, limit}, work);
    },
  };
}
export function checkRequestRate() {
  const context = scope.getStore();
  if (!context) return;
  const record = context.account;
  const now = Date.now();
  if (now - record.at >= 60000) { record.at = now; record.requests = 0; }
  if (++record.requests > 80) throw new AppError('Too many requests. Try again in a minute.', 429, 'RATE_LIMIT');
}
export async function reserveClientCalls<T>(calls: number, work: () => Promise<T>, spare = 0): Promise<T> {
  const current = scope.getStore();
  if (!current) return work();
  const room = current.limit - current.account.spent - current.account.reserved;
  if (calls > room)
    throw new AppError('Daily external-service limit for this IP reached. Try fewer places or retry tomorrow.', 429, 'IP_CALL_LIMIT');
  const held = calls + Math.max(0, Math.min(spare, room - calls));
  const ticket = {left: held};
  current.account.reserved += held;
  try { return await scope.run({...current, ticket}, work); }
  finally { current.account.reserved -= ticket.left; }
}
export function checkClientCall() {
  const current = scope.getStore();
  if (!current) return;
  const {account, ticket, limit} = current;
  if (ticket ? ticket.left <= 0 : account.spent + account.reserved >= limit)
    throw new AppError('Daily external-service limit for this IP reached.', 429, 'IP_CALL_LIMIT');
}
export function debitClientCall() {
  const current = scope.getStore();
  if (!current) return;
  current.account.spent++;
  if (current.ticket) { current.ticket.left--; current.account.reserved--; }
}
