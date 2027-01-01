import { describe, expect, test } from "bun:test";

import { GATE_ENTRIES, storedGateEntry } from "@/server/domain/gate-entry";

describe("storedGateEntry", () => {
  test.each(GATE_ENTRIES)("reads %s", (entry) => {
    expect(storedGateEntry(entry)).toBe(entry);
  });

  test.each(["cli", "", "MCP", null, undefined, 1])(
    "reads %p as no entry",
    (value) => {
      expect(storedGateEntry(value)).toBeNull();
    },
  );
});
