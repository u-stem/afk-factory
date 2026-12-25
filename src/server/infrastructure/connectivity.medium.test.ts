import { describe, expect, test } from "bun:test";

import { createConnectivity } from "@/server/infrastructure/connectivity";

const hostname = "127.0.0.1";

function listen() {
  return Bun.listen({ hostname, port: 0, socket: { data() {} } });
}

describe("createConnectivity", () => {
  test("reaches a port that is open", async () => {
    const server = listen();
    const { port } = server;

    try {
      expect(await createConnectivity({ hostname, port }).reachable()).toBe(
        true,
      );
    } finally {
      server.stop(true);
    }
  });

  test("does not reach a port that is closed", async () => {
    const server = listen();
    const { port } = server;
    server.stop(true);

    expect(await createConnectivity({ hostname, port }).reachable()).toBe(
      false,
    );
  });

  test("gives up on a host that does not answer", async () => {
    // 答えの返らない、文書用のアドレス(RFC 5737)。すぐ断られる環境でも、答えは同じである。
    const connectivity = createConnectivity({
      hostname: "192.0.2.1",
      port: 443,
      timeoutMs: 50,
    });

    expect(await connectivity.reachable()).toBe(false);
  });
});
