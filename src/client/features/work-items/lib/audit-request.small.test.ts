import { describe, expect, test } from "bun:test";

import { auditRequestFailureOf } from "@/client/features/work-items/lib/audit-request";

describe("auditRequestFailureOf", () => {
  test("reloads and says the pull request is already audited", () => {
    expect(
      auditRequestFailureOf({
        ok: false,
        reason: "conflict",
        conflict: "already_audited",
      }),
    ).toEqual({
      reload: true,
      message: "このタスクの PR はすでに監査しています。",
    });
  });

  test("reloads and says the item cannot be audited when the state moved", () => {
    expect(
      auditRequestFailureOf({
        ok: false,
        reason: "conflict",
        conflict: "not_auditable",
      }),
    ).toEqual({
      reload: true,
      message: "このタスクの PR は、今は監査できません。",
    });
  });

  test("reloads and says the item cannot be audited when the item is gone", () => {
    expect(auditRequestFailureOf({ ok: false, reason: "not_found" })).toEqual({
      reload: true,
      message: "このタスクの PR は、今は監査できません。",
    });
  });

  test.each(["network", "server"] as const)(
    "asks to try again without reloading after a failure of %s",
    (reason) => {
      expect(auditRequestFailureOf({ ok: false, reason })).toEqual({
        reload: false,
        message: "監査を依頼できませんでした。もう一度試してください。",
      });
    },
  );
});
