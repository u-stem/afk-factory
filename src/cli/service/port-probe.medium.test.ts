import { describe, expect, test } from "bun:test";
import { createServer } from "node:net";

import { isPortHeld } from "@/cli/service/port-probe";

// ポートは、OS に選ばせる(0)。固定のポートも、ファクトリーのポートも使わない。
function listening(): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = createServer((socket) => socket.destroy());
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port =
        typeof address === "object" && address !== null ? address.port : 0;
      resolve({
        port,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

describe("isPortHeld", () => {
  test("says a port with a listener is held", async () => {
    const server = await listening();

    const held = await isPortHeld(server.port);

    await server.close();
    expect(held).toBe(true);
  });

  test("says a port that was released is free", async () => {
    const server = await listening();
    await server.close();

    expect(await isPortHeld(server.port)).toBe(false);
  });

  test("says a port is held when nothing answers in time", async () => {
    // 待ち受けが詰まっている状態は、作れない。何も答えないつなぎ方を渡して、時間切れの経路を通す。
    const silent = { once: () => undefined, destroy: () => undefined };

    expect(await isPortHeld(1, { timeoutMs: 10, open: () => silent })).toBe(
      true,
    );
  });
});
