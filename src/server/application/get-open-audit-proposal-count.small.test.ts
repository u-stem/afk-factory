import { describe, expect, test } from "bun:test";

import { createGetOpenAuditProposalCount } from "@/server/application/get-open-audit-proposal-count";

describe("createGetOpenAuditProposalCount", () => {
  test("returns the number that the ledger counted", () => {
    const get = createGetOpenAuditProposalCount({
      proposals: { openCount: () => 3 },
    });

    expect(get()).toBe(3);
  });
});
