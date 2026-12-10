import { describe, expect, test } from "bun:test";

import { SUPPORTED_CONFLICT_KINDS } from "@/server/domain/merge-conflict";

describe("SUPPORTED_CONFLICT_KINDS", () => {
  test("lists the four kinds that the agent resolves in ordinary commits", () => {
    expect([...SUPPORTED_CONFLICT_KINDS]).toEqual([
      "content",
      "modify/delete",
      "rename/delete",
      "rename/rename",
    ]);
  });
});
