import { describe, expect, test } from "bun:test";

import { containerStateOf } from "@/server/domain/sandbox-usage";

describe("containerStateOf", () => {
  test.each([
    ["running", null, null, "running"],
    ["running", "none", null, "running"],
    ["running", "healthy", null, "running"],
    ["running", "starting", null, "starting"],
    ["running", "unhealthy", null, "unhealthy"],
    ["restarting", null, 1, "restarting"],
    ["exited", null, 0, "finished"],
    ["exited", "unhealthy", 1, "failed"],
    ["exited", null, null, "stopped"],
    ["created", null, null, "stopped"],
  ] as const)(
    "reads %s, %s and %s as %s",
    (state, health, exitCode, expected) => {
      expect(containerStateOf({ state, health, exitCode })).toBe(expected);
    },
  );
});
