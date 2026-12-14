import { describe, expect, test } from "bun:test";

import { createListSettingChanges } from "@/server/application/list-setting-changes";
import type { SettingChangeQuery } from "@/server/application/ports/setting-change-repository";
import type { SettingChange } from "@/server/domain/setting-change";

function change(id: number): SettingChange {
  return {
    id,
    scope: "factory",
    targetId: null,
    targetLabel: null,
    key: "autoRun",
    before: false,
    after: true,
    changedAt: new Date("2026-12-10T01:00:00.000Z"),
    actor: "human",
    entry: "api",
  };
}

// `limit` までの件数を、新しい順(ID の大きい順)に返す保存先。呼ばれた条件も覚える。
function setUp(stored: number) {
  const queries: SettingChangeQuery[] = [];
  const list = createListSettingChanges({
    repository: {
      list: (query) => {
        queries.push(query);
        return Array.from({ length: stored }, (_, index) =>
          change(stored - index),
        ).slice(0, query.limit);
      },
    },
  });
  return { list, queries };
}

const PERIOD = {
  since: new Date("2026-12-01T00:00:00.000Z"),
  until: new Date("2026-12-11T00:00:00.000Z"),
};

describe("createListSettingChanges", () => {
  test("returns the changes that fit in the limit, newest first", () => {
    const { list } = setUp(3);

    expect(
      list({ period: PERIOD, limit: 5 }).items.map((row) => row.id),
    ).toEqual([3, 2, 1]);
  });

  test("says that nothing is left when the changes fit in the limit", () => {
    const { list } = setUp(3);

    expect(list({ period: PERIOD, limit: 3 }).hasMore).toBe(false);
  });

  test("keeps only the limit and says that more are left", () => {
    const { list } = setUp(5);

    expect(list({ period: PERIOD, limit: 3 })).toMatchObject({
      items: [{ id: 5 }, { id: 4 }, { id: 3 }],
      hasMore: true,
    });
  });

  test("asks the repository for one more than the limit, with the period", () => {
    const { list, queries } = setUp(0);

    list({ period: PERIOD, limit: 3 });

    expect(queries).toEqual([{ ...PERIOD, limit: 4 }]);
  });
});
