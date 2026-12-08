import { expect, test } from "bun:test";
import { Outbox } from "../src/outbox";

/** A socket whose buffer takes `room` bytes, then nothing until it is drained. */
function fakeSocket(room: number) {
  const received: number[] = [];
  let free = room;
  return {
    write(data: Uint8Array) {
      const n = Math.min(free, data.byteLength);
      received.push(...data.subarray(0, n));
      free -= n;
      return n;
    },
    drain() {
      free = room;
    },
    text: () => new TextDecoder().decode(new Uint8Array(received)),
  };
}

test("a reply larger than the socket buffer arrives whole once the socket drains", () => {
  const socket = fakeSocket(8192);
  const outbox = new Outbox();
  const reply = `${JSON.stringify({ type: "status", filler: "x".repeat(30_000) })}\n`;

  outbox.send(socket, reply);
  expect(socket.text().length).toBe(8192);
  expect(outbox.backlog).toBe(reply.length - 8192);

  while (outbox.backlog > 0) {
    socket.drain();
    outbox.flush(socket);
  }
  expect(socket.text()).toBe(reply);
});

test("a message sent while another is still draining follows it, never interleaves", () => {
  const socket = fakeSocket(10);
  const outbox = new Outbox();
  outbox.send(socket, `${"a".repeat(25)}\n`);
  outbox.send(socket, "second\n");
  while (outbox.backlog > 0) {
    socket.drain();
    outbox.flush(socket);
  }
  expect(socket.text()).toBe(`${"a".repeat(25)}\nsecond\n`);
});

test("multi-byte text is split on bytes without corrupting it", () => {
  const socket = fakeSocket(3);
  const outbox = new Outbox();
  outbox.send(socket, "blåbærsyltetøy ✓\n");
  while (outbox.backlog > 0) {
    socket.drain();
    outbox.flush(socket);
  }
  expect(socket.text()).toBe("blåbærsyltetøy ✓\n");
});

test("a closed socket drops what was waiting instead of retrying forever", () => {
  const outbox = new Outbox();
  outbox.send({ write: () => -1 }, "gone\n");
  expect(outbox.backlog).toBe(0);
});
