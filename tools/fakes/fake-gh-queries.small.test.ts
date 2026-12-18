import { describe, expect, test } from "bun:test";

import { GRAPHQL_ROUTES, graphqlAnswer } from "./fake-gh";
import {
  NOT_SERVED,
  SERVED_BY_GRAPHQL_ANSWER,
  SERVED_BY_ROUTE,
} from "./fake-gh-query-fixtures";

// 偽の gh の入口(`main`)が使う表(`GRAPHQL_ROUTES`)と、同じ表で確かめる。写しを持たない。
function claimedBy(query: string): string[] {
  return GRAPHQL_ROUTES.filter(({ matches }) => matches(query)).map(
    ({ name }) => name,
  );
}

describe("the queries that the fake gh recognizes", () => {
  test.each(SERVED_BY_ROUTE)(
    "gives %s to one row of the table only",
    (_name, query, row) => {
      expect(claimedBy(query)).toEqual([row]);
    },
  );

  test.each(SERVED_BY_GRAPHQL_ANSWER)(
    "leaves %s to the answer of the repositories",
    (_name, query) => {
      expect(claimedBy(query)).toEqual([]);
    },
  );

  test.each(SERVED_BY_GRAPHQL_ANSWER)(
    "answers %s instead of refusing it",
    (_name, query) => {
      expect(
        graphqlAnswer({ kind: "graphql", query, variables: {} }, []).exitCode,
      ).not.toBe(2);
    },
  );

  test.each(NOT_SERVED.map((query) => [query.slice(0, 40), query]))(
    "refuses %s... that the flow never sends",
    (_name, query) => {
      expect([
        claimedBy(query),
        graphqlAnswer({ kind: "graphql", query, variables: {} }, []).exitCode,
      ]).toEqual([[], 2]);
    },
  );
});
