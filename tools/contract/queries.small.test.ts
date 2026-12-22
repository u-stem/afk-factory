import { describe, expect, test } from "bun:test";

import { allowListOf } from "./queries";

describe("the list of the queries that may be sent", () => {
  test("holds the name of each document", () => {
    expect([...allowListOf([["a READ_QUERY", "query { a }"]])]).toEqual([
      ["query { a }", "a READ_QUERY"],
    ]);
  });

  test("throws for a document that is not only a query, whatever its name", () => {
    expect(() =>
      allowListOf([["a CLOSE_QUERY", "# read\n mutation { a }"]]),
    ).toThrow("a CLOSE_QUERY is not a read document");
  });
});
