import { describe, expect, test } from "bun:test";

import {
  effectiveRepository,
  repositoryErrors,
} from "@/server/domain/work-item-repository-choice";

const WEB = "acme/web";
const API = "acme/api";

describe("effectiveRepository", () => {
  test.each<
    [string, string | null, readonly string[] | undefined, string | null]
  >([
    ["chosen and still in the product", API, [API, WEB], API],
    ["chosen but removed, two left", "acme/gone", [API, WEB], null],
    ["chosen but removed, one left", "acme/gone", [WEB], null],
    ["not chosen, one repository", null, [WEB], WEB],
    ["not chosen, two repositories", null, [API, WEB], null],
    ["not chosen, no repository", null, [], null],
    ["no alive product", API, undefined, null],
  ])(
    "decides the repository to use (%s)",
    (_case, chosen, repositories, expected) => {
      expect(effectiveRepository(chosen, repositories)).toBe(expected);
    },
  );
});

describe("repositoryErrors", () => {
  test.each<[string, string | null | undefined, readonly string[] | undefined]>(
    [
      ["not sent", undefined, undefined],
      ["cleared", null, undefined],
      ["one of the product", API, [API, WEB]],
    ],
  )("accepts the repository (%s)", (_case, repository, repositories) => {
    expect(repositoryErrors(repository, repositories)).toEqual([]);
  });

  test.each<[string, string, readonly string[] | undefined]>([
    ["not in the product", "acme/other", [API, WEB]],
    ["no alive product", API, undefined],
  ])("rejects the repository (%s)", (_case, repository, repositories) => {
    expect(repositoryErrors(repository, repositories)).toEqual([
      { field: "repository", code: "invalid_value" },
    ]);
  });
});
