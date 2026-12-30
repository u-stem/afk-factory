import { expect, test } from "bun:test";

import { urlFromSandbox } from "@/server/domain/run-place";

test("urlFromSandbox points a sandbox to the Mac", () => {
  expect(urlFromSandbox("http://127.0.0.1:23500/agent-telemetry")).toBe(
    "http://host.docker.internal:23500/agent-telemetry",
  );
});
