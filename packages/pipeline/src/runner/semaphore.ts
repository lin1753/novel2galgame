/**
 * Concurrency control for scene fan-out execution inside chapter-runner.
 */
export class Semaphore {
  private queue: Array<{ resolve: () => void; reject: (err: Error) => void; signal?: AbortSignal; onAbort?: () => void }> = [];
  private active = 0;

  constructor(private readonly limit: number) {
    if (limit < 1) throw new Error("Semaphore limit must be >= 1");
  }

  async acquire(): Promise<void> {
    if (this.active < this.limit) {
      this.active++;
      return;
    }
    return new Promise<void>((resolve, reject) => {
      this.queue.push({ resolve, reject });
    });
  }

  /**
   * Abort-aware acquire: a queued waiter rejects with AbortError when the
   * signal fires without leaking a semaphore slot or abort listener.
   */
  async acquireWithSignal(signal?: AbortSignal): Promise<void> {
    if (!signal) return this.acquire();
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    if (this.active < this.limit) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        const idx = this.queue.findIndex((w) => w.onAbort === onAbort);
        if (idx !== -1) this.queue.splice(idx, 1);
        reject(new DOMException("Aborted", "AbortError"));
      };
      this.queue.push({ resolve, reject, signal, onAbort });
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  release(): void {
    const next = this.queue.shift();
    if (next) {
      if (next.signal && next.onAbort) {
        next.signal.removeEventListener("abort", next.onAbort);
      }
      // Hand the active slot atomically to the next queued waiter so concurrent callers cannot exceed `limit`.
      next.resolve();
      return;
    }
    if (this.active > 0) this.active--;
  }

  get inFlight(): number {
    return this.active;
  }
}
