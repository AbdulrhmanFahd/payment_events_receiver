export interface AdmissionLimits {
  /** Requests processed at the same time. */
  readonly concurrency: number;
  /** Requests that may wait for a turn. Beyond it, a request is refused at once. */
  readonly queueLength: number;
  /** How long a request may wait for a turn before it is refused. */
  readonly maxWaitMs: number;
}

/**
 * Lets a bounded number of tasks run at once. The others wait their turn in a bounded first-in,
 * first-out queue, each up to a deadline. However many arrive, the memory they hold and the time
 * an admitted task waits stay bounded.
 */
export class AdmissionQueue {
  private running = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(private readonly limits: AdmissionLimits) {}

  /** Resolves to a release function once the task may run, or to null if it is refused. */
  enter(): Promise<(() => void) | null> {
    if (this.running < this.limits.concurrency) {
      this.running += 1;
      return Promise.resolve(this.releaser());
    }
    if (this.waiting.length >= this.limits.queueLength) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      const admit = () => {
        clearTimeout(deadline);
        this.running += 1;
        resolve(this.releaser());
      };
      const deadline = setTimeout(() => {
        const index = this.waiting.indexOf(admit);
        if (index !== -1) {
          this.waiting.splice(index, 1);
        }
        resolve(null);
      }, this.limits.maxWaitMs);
      this.waiting.push(admit);
    });
  }

  get size(): { running: number; waiting: number } {
    return { running: this.running, waiting: this.waiting.length };
  }

  private releaser(): () => void {
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      this.running -= 1;
      this.waiting.shift()?.();
    };
  }
}
