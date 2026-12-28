import { expect, test } from "bun:test";

import { createListOpenMatches } from "@/server/application/list-open-matches";
import type { OpenMatchSource } from "@/server/application/ports/open-match-source";

const NOW = new Date("2026-12-20T09:00:00.000Z");

test("asks for the items that match now", () => {
  const queries: Parameters<OpenMatchSource["listOpenMatchIds"]>[0][] = [];
  const list = createListOpenMatches({
    matches: {
      listOpenMatchIds: (query) => {
        queries.push(query);
        return ["a"];
      },
    },
    clock: { now: () => NOW },
  });

  const ids = list([{ field: "issue", is: true }]);

  expect([queries, ids]).toEqual([
    [{ filter: [{ field: "issue", is: true }], now: NOW }],
    ["a"],
  ]);
});
