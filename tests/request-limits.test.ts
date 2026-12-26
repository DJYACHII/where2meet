import test from 'node:test';
import assert from 'node:assert/strict';
import { clientAddress, createRequestLimits, reserveClientCalls, checkClientCall, debitClientCall } from '../server/request-limits.ts';

const req = (peer: string, forwarded?: string) => ({socket: {remoteAddress: peer}, headers: {'x-forwarded-for': forwarded}} as any);
const debit = () => {checkClientCall(); debitClientCall();};

test('proxy headers are trusted only through an explicitly enabled loopback proxy', () => {
  process.env.TRUST_PROXY = 'false';
  assert.equal(clientAddress(req('127.0.0.1', '1.2.3.4')), '127.0.0.1');
  process.env.TRUST_PROXY = 'true';
  assert.equal(clientAddress(req('127.0.0.1', 'forged, 1.2.3.4')), '1.2.3.4');
  assert.equal(clientAddress(req('8.8.8.8', '1.2.3.4')), '8.8.8.8');
  assert.equal(clientAddress(req('127.0.0.1', 'not-an-ip')), '127.0.0.1');
});

test('per-IP reservations protect concurrent requests and release unused calls', async () => {
  process.env.MAX_IP_PROVIDER_CALLS = '3';
  const limits = createRequestLimits();
  await limits.run(req('1.2.3.4'), () => reserveClientCalls(3, async () => {
    await assert.rejects(limits.run(req('1.2.3.4'), () => reserveClientCalls(1, async () => {})), {code: 'IP_CALL_LIMIT'});
    await limits.run(req('4.3.2.1'), () => reserveClientCalls(1, async () => debit()));
    debit();
  }));
  await limits.run(req('1.2.3.4'), () => reserveClientCalls(2, async () => {debit(); debit();}));
  assert.throws(() => limits.run(req('1.2.3.4'), debit), {code: 'IP_CALL_LIMIT'});
});
