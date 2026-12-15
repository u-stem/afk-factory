import { describe, expect, test } from "bun:test";

import { createSetAuditProposalTreatment } from "@/server/application/set-audit-proposal-treatment";
import type { AuditProposalTreatment } from "@/server/domain/audit-proposal";

function setUp(options: { exists?: boolean } = {}) {
  const writes: {
    number: number;
    treatment: AuditProposalTreatment;
  }[] = [];
  const set = createSetAuditProposalTreatment({
    proposals: {
      setTreatment: (input) => {
        writes.push(input);
        return options.exists !== false;
      },
    },
  });
  return { set, writes };
}

describe("createSetAuditProposalTreatment", () => {
  test("writes the number and the treatment", () => {
    const { set, writes } = setUp();

    set(3, "accepted");

    expect(writes).toEqual([{ number: 3, treatment: "accepted" }]);
  });

  test("succeeds for a proposal that exists", () => {
    const { set } = setUp();

    expect(set(3, "dismissed")).toEqual({ ok: true });
  });

  test("answers not_found for a proposal that does not exist", () => {
    const { set } = setUp({ exists: false });

    expect(set(9, "open")).toEqual({ ok: false, reason: "not_found" });
  });
});
