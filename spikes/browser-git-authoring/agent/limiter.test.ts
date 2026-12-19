import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RateLimiter } from './limiter.ts';
import type { Clock } from './limiter.ts';

/** A clock that advances only when someone sleeps, so tests run instantly and deterministically. */
function fakeClock(): Clock & { time: number } {
  const clock = {
    time: 0,
    now: () => clock.time,
    sleep: async (ms: number) => { clock.time += ms; },
  };
  return clock;
}

test('requests are admitted while the last minute\'s tokens fit, then wait for the oldest to expire', async () => {
  const clock = fakeClock();
  const limiter = new RateLimiter({ tokensPerMinute: 1000, requestsPerMinute: 100, clock });
  const first = await limiter.acquire(600);
  clock.time = 10_000;
  first.release();
  const second = await limiter.acquire(600);
  assert.equal(clock.time, 60_000, 'waited until the first charge left the window');
  second.release();
  assert.deepEqual(limiter.stats, { waits: 1, waitedMs: 50_000, throttles: 0 });
});

test('settling replaces the estimate with the actual charge', async () => {
  const clock = fakeClock();
  const limiter = new RateLimiter({ tokensPerMinute: 1000, requestsPerMinute: 100, clock });
  const permit = await limiter.acquire(900);
  permit.settle(100);
  permit.release();
  await limiter.acquire(800);
  assert.equal(clock.time, 0, 'the corrected charge leaves room');
});

test('the request quota is enforced, and a lone oversized request is still admitted', async () => {
  const clock = fakeClock();
  const limiter = new RateLimiter({ tokensPerMinute: 1000, requestsPerMinute: 2, clock });
  (await limiter.acquire(5000)).release();
  assert.equal(clock.time, 0);
  (await limiter.acquire(1)).release();
  (await limiter.acquire(1)).release();
  assert.equal(clock.time, 60_000);
});

test('a 429 pauses everyone, then allows one request at a time for a while', async () => {
  const clock = fakeClock();
  const limiter = new RateLimiter({ tokensPerMinute: 100_000, requestsPerMinute: 100, clock, cautiousMs: 10_000 });
  limiter.throttled(2_000);
  const first = await limiter.acquire(10);
  assert.equal(clock.time, 2_000);
  const second = limiter.acquire(10);
  clock.time = 3_000;
  first.release();
  await second;
  assert(clock.time >= 3_000, 'the second waited for the first while cautious');
  assert.equal(limiter.stats.throttles, 1);
});

test('a low remaining-tokens header pauses briefly', async () => {
  const clock = fakeClock();
  const limiter = new RateLimiter({ tokensPerMinute: 100_000, requestsPerMinute: 100, clock });
  limiter.observe(50_000);
  (await limiter.acquire(10)).release();
  assert.equal(clock.time, 0);
  limiter.observe(1_000);
  (await limiter.acquire(10)).release();
  assert.equal(clock.time, 5_000);
});
