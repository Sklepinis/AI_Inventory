/** Monitoring frame queue: if a frame cannot be sent it stays in the queue
 *  and is re-sent - in order - as soon as the connection is back. */
export class FrameQueue<F, R = unknown> {
  private items: F[] = [];
  private flushing = false;

  constructor(
    private send: (frame: F) => Promise<R>,
    private onEvent: (e: { type: "sent"; result: R } | { type: "failed"; pending: number }) => void = () => {},
    private maxSize = 50,
  ) {}

  get size() { return this.items.length; }

  push(frame: F) {
    this.items.push(frame);
    if (this.items.length > this.maxSize) this.items.shift(); // protects memory: the oldest frame is dropped
  }

  /** Sends the queue from the start; stops at the first error. Parallel calls are ignored. */
  async flush(): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    try {
      while (this.items.length) {
        try {
          const result = await this.send(this.items[0]);
          this.items.shift();
          this.onEvent({ type: "sent", result });
        } catch {
          this.onEvent({ type: "failed", pending: this.items.length });
          return;
        }
      }
    } finally {
      this.flushing = false;
    }
  }
}
