/**
 * Writes to a socket that may accept only part of what it is given.
 *
 * `socket.write` returns how many bytes the kernel took. A unix socket buffer holds about 8 KB, so
 * a reply larger than that is cut short unless the rest is kept and sent on `drain`. A cut reply
 * has no newline, the client waits for one until its timeout, and then reports the daemon as down.
 */
export interface Writable {
  /** Bytes accepted, 0 when the buffer is full, -1 when the socket is closed. */
  write(data: Uint8Array): number;
}

export class Outbox {
  private pending: Uint8Array[] = [];

  /** Bytes still waiting for the socket to drain. */
  get backlog(): number {
    return this.pending.reduce((n, chunk) => n + chunk.byteLength, 0);
  }

  /** Queue behind anything already waiting, so messages never interleave, then send what fits. */
  send(socket: Writable, text: string): void {
    this.pending.push(new TextEncoder().encode(text));
    this.flush(socket);
  }

  /** Call from the socket's `drain` handler. */
  flush(socket: Writable): void {
    while (this.pending.length > 0) {
      const chunk = this.pending[0] as Uint8Array;
      const written = socket.write(chunk);
      if (written < 0) {
        this.pending = [];
        return;
      }
      if (written < chunk.byteLength) {
        this.pending[0] = chunk.subarray(written);
        return;
      }
      this.pending.shift();
    }
  }
}
