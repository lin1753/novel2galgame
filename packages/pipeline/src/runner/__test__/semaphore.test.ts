import { describe, it, expect } from "vitest";
import { Semaphore } from "../semaphore.js";

describe("Semaphore concurrency & abort safety", () => {
  it("never exceeds limit even when new callers acquire concurrently with release()", async () => {
    const sem = new Semaphore(2);
    let current = 0;
    let peak = 0;

    const run = async (delayMs: number) => {
      await sem.acquire();
      current++;
      peak = Math.max(peak, current);
      await new Promise((r) => setTimeout(r, delayMs));
      current--;
      sem.release();
    };

    await Promise.all([run(15), run(5), run(15), run(5), run(10), run(5)]);
    expect(peak).toBeLessThanOrEqual(2);
    expect(sem.inFlight).toBe(0);
  });

  it("aborted waiter rejects without leaking active slot", async () => {
    const sem = new Semaphore(1);
    await sem.acquire();

    const ac = new AbortController();
    const pending = sem.acquireWithSignal(ac.signal);
    ac.abort();

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    sem.release();
    expect(sem.inFlight).toBe(0);

    await sem.acquire();
    expect(sem.inFlight).toBe(1);
    sem.release();
    expect(sem.inFlight).toBe(0);
  });
});
