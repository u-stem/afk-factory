import { describe, expect, test } from "bun:test";

import { searchTermsOf } from "@/server/domain/work-item-search";

describe("searchTermsOf", () => {
  test.each([
    ["an empty query", ""],
    ["blank space only", "  　 "],
  ])("has no term for %s", (_case, query) => {
    expect(searchTermsOf(query)).toEqual([]);
  });

  test("splits on spaces, including the full-width one", () => {
    expect(searchTermsOf(" ab　cd ").map((term) => term.text)).toEqual([
      "ab",
      "cd",
    ]);
  });

  test.each([
    ["143", "143"],
    ["#143", "143"],
    ["AFK-143", "143"],
    ["afk-143", "143"],
    ["ＡＦＫ-143", "143"],
    ["＃１４３", "143"],
  ])("reads %s as a number", (query, digits) => {
    expect(searchTermsOf(query)).toEqual([{ text: query, digits }]);
  });

  test.each(["v2", "#", "#12a", "1.5", "-1"])(
    "does not read %s as a number",
    (query) => {
      expect(searchTermsOf(query)).toEqual([{ text: query, digits: null }]);
    },
  );
});
