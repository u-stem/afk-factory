import { expect, test } from "bun:test";

import { isRealFactoryPort } from "@tools/dev/port";

import { chooseFreePort } from "./preview-env";

test("chooseFreePort returns a port that is not one of the real factory", () => {
  expect(isRealFactoryPort(chooseFreePort())).toBe(false);
});

test("chooseFreePort returns a port that can be bound", () => {
  const port = chooseFreePort();

  const listener = Bun.listen({
    hostname: "127.0.0.1",
    port,
    socket: { data() {} },
  });
  listener.stop(true);

  expect(listener.port).toBe(port);
});
