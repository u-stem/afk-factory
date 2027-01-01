import { describe, expect, test } from "bun:test";

import {
  APPROVAL_ENTRIES,
  storedApprovalEntry,
} from "@/server/domain/approval-entry";

describe("storedApprovalEntry", () => {
  test.each(APPROVAL_ENTRIES)("reads %s", (entry) => {
    expect(storedApprovalEntry(entry)).toBe(entry);
  });

  test.each(["cli", "", "MCP", null, undefined, 1])(
    "reads %p as no entry",
    (value) => {
      expect(storedApprovalEntry(value)).toBeNull();
    },
  );
});
