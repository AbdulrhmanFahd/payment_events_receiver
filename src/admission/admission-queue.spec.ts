import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdmissionQueue } from './admission-queue.js';

describe('AdmissionQueue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('admits up to the concurrency at once', async () => {
    const queue = new AdmissionQueue({ concurrency: 2, queueLength: 10, maxWaitMs: 1000 });

    const first = await queue.enter();
    const second = await queue.enter();

    expect(first).toBeTypeOf('function');
    expect(second).toBeTypeOf('function');
    expect(queue.size).toEqual({ running: 2, waiting: 0 });
  });

  it('makes the others wait, and admits them in arrival order as tasks finish', async () => {
    const queue = new AdmissionQueue({ concurrency: 1, queueLength: 10, maxWaitMs: 1000 });
    const release = await queue.enter();
    const admitted: string[] = [];
    const second = queue.enter().then((r) => (admitted.push('second'), r));
    const third = queue.enter().then((r) => (admitted.push('third'), r));
    expect(queue.size).toEqual({ running: 1, waiting: 2 });

    release?.();
    (await second)?.();
    await third;

    expect(admitted).toEqual(['second', 'third']);
    expect(queue.size).toEqual({ running: 1, waiting: 0 });
  });

  it('refuses a task at once when the queue is full', async () => {
    const queue = new AdmissionQueue({ concurrency: 1, queueLength: 1, maxWaitMs: 1000 });
    await queue.enter();
    void queue.enter();

    expect(await queue.enter()).toBeNull();
    expect(queue.size).toEqual({ running: 1, waiting: 1 });
  });

  it('refuses a task that waited past the deadline, and forgets it', async () => {
    const queue = new AdmissionQueue({ concurrency: 1, queueLength: 10, maxWaitMs: 1000 });
    const release = await queue.enter();
    const late = queue.enter();

    await vi.advanceTimersByTimeAsync(1000);

    expect(await late).toBeNull();
    expect(queue.size).toEqual({ running: 1, waiting: 0 });
    release?.();
    expect(queue.size).toEqual({ running: 0, waiting: 0 });
  });

  it('counts a task released twice only once', async () => {
    const queue = new AdmissionQueue({ concurrency: 1, queueLength: 10, maxWaitMs: 1000 });
    const release = await queue.enter();

    release?.();
    release?.();

    expect(queue.size).toEqual({ running: 0, waiting: 0 });
  });

  it('holds no more than its limits, however many tasks arrive', async () => {
    const queue = new AdmissionQueue({ concurrency: 4, queueLength: 100, maxWaitMs: 1000 });

    const outcomes = Array.from({ length: 100_000 }, () => queue.enter());
    const refused = (await Promise.all(outcomes.slice(104))).filter((r) => r === null);

    expect(queue.size).toEqual({ running: 4, waiting: 100 });
    expect(refused).toHaveLength(100_000 - 104);
  });
});
