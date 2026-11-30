import { describe, expect, it, vi } from "vitest";
import { FrameQueue } from "./frameQueue";

describe("FrameQueue", () => {
  it("sends frames in order and empties the queue", async () => {
    const sent: number[] = [];
    const q = new FrameQueue<number>(async (f) => { sent.push(f); });
    q.push(1); q.push(2);
    await q.flush();
    expect(sent).toEqual([1, 2]);
    expect(q.size).toBe(0);
  });

  it("keeps a frame queued when the connection drops and sends it later, preserving order", async () => {
    let online = false;
    const sent: number[] = [];
    const events: string[] = [];
    const q = new FrameQueue<number>(
      async (f) => { if (!online) throw new Error("offline"); sent.push(f); },
      (e) => events.push(e.type === "failed" ? `failed:${e.pending}` : "sent"),
    );
    q.push(1); q.push(2);
    await q.flush();
    expect(sent).toEqual([]);
    expect(q.size).toBe(2);
    expect(events).toEqual(["failed:2"]);

    q.push(3); // a new frame in the next interval
    online = true;
    await q.flush();
    expect(sent).toEqual([1, 2, 3]);
    expect(q.size).toBe(0);
  });

  it("does not allow two simultaneous flushes (no duplicates)", async () => {
    const send = vi.fn(() => new Promise<void>((r) => setTimeout(r, 10)));
    const q = new FrameQueue<number>(send);
    q.push(1);
    await Promise.all([q.flush(), q.flush()]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("ribotas dydis: atmeta seniausius kadrus", async () => {
    const sent: number[] = [];
    const q = new FrameQueue<number>(async (f) => { sent.push(f); }, () => {}, 2);
    q.push(1); q.push(2); q.push(3);
    await q.flush();
    expect(sent).toEqual([2, 3]);
  });
});
