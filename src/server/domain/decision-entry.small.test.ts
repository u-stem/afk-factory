import { describe, expect, test } from "bun:test";

import {
  DECISION_ENTRIES,
  storedDecisionEntry,
} from "@/server/domain/decision-entry";

describe("storedDecisionEntry", () => {
  test.each(DECISION_ENTRIES)("reads %s", (entry) => {
    expect(storedDecisionEntry(entry)).toBe(entry);
  });

  test.each(["cli", "", "MCP", null, undefined, 1])(
    "reads %p as no entry",
    (value) => {
      expect(storedDecisionEntry(value)).toBeNull();
    },
  );
});
