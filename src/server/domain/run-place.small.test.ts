import { describe, expect, test } from "bun:test";

import { ON_MAC, sandboxNameOf, urlFrom } from "@/server/domain/run-place";

const URL = "http://127.0.0.1:23500/agent-telemetry";

describe("urlFrom", () => {
  test("points a sandbox to the Mac", () => {
    expect(urlFrom({ kind: "sandbox", name: "afk-1" }, URL)).toBe(
      "http://host.docker.internal:23500/agent-telemetry",
    );
  });

  test("leaves the address on the Mac alone", () => {
    expect(urlFrom(ON_MAC, URL)).toBe(URL);
  });
});

test("sandboxNameOf names a sandbox after the run that owns the work", () => {
  expect(sandboxNameOf("run-1")).toBe("afk-run-1");
});
