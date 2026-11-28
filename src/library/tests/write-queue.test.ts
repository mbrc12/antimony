import assert from 'node:assert/strict';
import { test } from 'node:test';
import { serializeWrite } from '../write-queue';

test('writes run one at a time, in the order they were queued', async () => {
  const order: string[] = [];
  const slow = serializeWrite(async () => {
    order.push('slow:start');
    await new Promise((resolve) => setTimeout(resolve, 20));
    order.push('slow:end');
  });
  const fast = serializeWrite(async () => {
    order.push('fast');
  });
  await Promise.all([slow, fast]);
  assert.deepEqual(order, ['slow:start', 'slow:end', 'fast']);
});

test('a failed write does not block the next one, and the error still reaches its caller', async () => {
  const failure = serializeWrite(async () => {
    throw new Error('cannot start a transaction within a transaction');
  });
  await assert.rejects(failure, /transaction/);
  const after = await serializeWrite(async () => 'ok');
  assert.equal(after, 'ok');
});

test('concurrent writes never overlap', async () => {
  let active = 0;
  let peak = 0;
  const work = () => serializeWrite(async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
  });
  await Promise.all([work(), work(), work(), work()]);
  assert.equal(peak, 1);
});
