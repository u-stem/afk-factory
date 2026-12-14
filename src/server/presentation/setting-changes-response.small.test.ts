import { describe, expect, test } from "bun:test";

import { toSettingChangesResponse } from "@/server/presentation/setting-changes-response";

describe("toSettingChangesResponse", () => {
  test("passes a row that could not be read as its ID and the column", () => {
    expect(
      toSettingChangesResponse({
        items: [{ id: 3, unreadable: "before" }],
        hasMore: false,
      }),
    ).toEqual({ items: [{ id: 3, unreadable: "before" }], hasMore: false });
  });

  test("turns the time into an ISO string and keeps the rest", () => {
    expect(
      toSettingChangesResponse({
        items: [
          {
            id: 7,
            scope: "product",
            targetId: "p",
            targetLabel: "Blog",
            key: "extension",
            before: null,
            after: { fullName: "acme/ext", githubId: "R_1" },
            changedAt: new Date("2026-12-10T01:00:00.000Z"),
            actor: "human",
            entry: "api",
          },
        ],
        hasMore: true,
      }),
    ).toEqual({
      items: [
        {
          id: 7,
          scope: "product",
          targetId: "p",
          targetLabel: "Blog",
          key: "extension",
          before: null,
          after: { fullName: "acme/ext", githubId: "R_1" },
          changedAt: "2026-12-10T01:00:00.000Z",
          actor: "human",
          entry: "api",
        },
      ],
      hasMore: true,
    });
  });
});
