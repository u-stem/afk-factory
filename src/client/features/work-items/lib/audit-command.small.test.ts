import { describe, expect, test } from "bun:test";

import { auditCommandOf } from "@/client/features/work-items/lib/audit-command";

const ID = "0192ce07-0000-7000-8000-000000000002";

describe("auditCommandOf", () => {
  test.each(["reported", "done"] as const)(
    "opens the result of an audit that can be read (%s)",
    (status) => {
      expect(
        auditCommandOf({
          audit: { id: ID, number: 2, status },
          auditRequestable: false,
        }),
      ).toEqual({
        kind: "open",
        id: ID,
        tab: "result",
        menuLabel: "監査を開く",
        paletteLabel: "監査を開く",
      });
    },
  );

  test("opens the description of an audit that has no result yet", () => {
    expect(
      auditCommandOf({
        audit: { id: ID, number: 2, status: "running" },
        auditRequestable: false,
      }),
    ).toMatchObject({ kind: "open", tab: "description" });
  });

  test("asks for an audit when the server allows it", () => {
    expect(auditCommandOf({ audit: null, auditRequestable: true })).toEqual({
      kind: "request",
      menuLabel: "監査する",
      paletteLabel: "この項目を監査する",
    });
  });

  test("offers nothing when there is no audit and none can be asked for", () => {
    expect(
      auditCommandOf({ audit: null, auditRequestable: false }),
    ).toBeUndefined();
  });
});
