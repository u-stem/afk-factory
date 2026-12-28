import { expect, test } from "bun:test";

import { createListUnfinishedMatches } from "@/server/application/list-unfinished-matches";
import type { UnfinishedMatchSource } from "@/server/application/ports/unfinished-match-source";

const NOW = new Date("2026-12-20T09:00:00.000Z");

test("asks for the unfinished items that match now", () => {
  const queries: Parameters<
    UnfinishedMatchSource["listUnfinishedMatchIds"]
  >[0][] = [];
  const list = createListUnfinishedMatches({
    matches: {
      listUnfinishedMatchIds: (query) => {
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
