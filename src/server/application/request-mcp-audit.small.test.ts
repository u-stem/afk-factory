import { describe, expect, test } from "bun:test";

import { createRequestMcpAudit } from "@/server/application/request-mcp-audit";

/** open は終わっていない監査の数、limit はその上限。requested は、画面と同じ操作を呼んだ ID。 */
function setup({ open = 0, limit = 2 } = {}) {
  const requested: string[] = [];
  const request = createRequestMcpAudit({
    request: (id) => {
      requested.push(id);
      return { ok: true, item: { id: "audit-1", number: 9 } };
    },
    settings: {
      get: () => ({ auditOpenItemLimit: limit }),
    },
    workItems: {
      countUnfinishedBySource: (source) => (source === "audit" ? open : 0),
    },
  });
  return { request, requested };
}

describe("createRequestMcpAudit", () => {
  test("asks for the audit as the screen does while the open audits are under the limit", () => {
    const { request } = setup({ open: 1 });

    expect(request("item-1")).toEqual({
      ok: true,
      item: { id: "audit-1", number: 9 },
    });
  });

  test("refuses with the limit when the open audits reached it", () => {
    const { request } = setup({ open: 2 });

    expect(request("item-1")).toEqual({
      ok: false,
      reason: "too_many_open_audits",
      limit: 2,
    });
  });

  test("asks for nothing when the open audits reached the limit", () => {
    const { request, requested } = setup({ open: 3 });

    request("item-1");

    expect(requested).toEqual([]);
  });
});
