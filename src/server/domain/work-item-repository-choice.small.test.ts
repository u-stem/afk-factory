import { describe, expect, test } from "bun:test";

import type { FieldError } from "@/server/domain/validation";
import {
  effectiveRepository,
  repositoryErrors,
  reviewPlacementErrors,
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

describe("reviewPlacementErrors", () => {
  const PULL_REQUEST = { fullName: WEB, githubId: "R_web" };
  const WEB_ROW = { fullName: WEB, githubId: "R_web" };
  const ROWS = [{ fullName: API, githubId: "R_api" }, WEB_ROW];
  const INVALID: FieldError[] = [
    { field: "repository", code: "invalid_value" },
  ];

  test("accepts the repository of the pull request", () => {
    expect(
      reviewPlacementErrors(
        { productId: "p", repository: WEB, repositories: ROWS },
        PULL_REQUEST,
      ),
    ).toEqual([]);
  });

  test("accepts the only repository of the product when it is the one", () => {
    expect(
      reviewPlacementErrors(
        { productId: "p", repository: null, repositories: [WEB_ROW] },
        PULL_REQUEST,
      ),
    ).toEqual([]);
  });

  test("accepts a product that is not decided yet", () => {
    expect(
      reviewPlacementErrors(
        { productId: null, repository: null, repositories: undefined },
        PULL_REQUEST,
      ),
    ).toEqual([]);
  });

  test("rejects another repository", () => {
    expect(
      reviewPlacementErrors(
        { productId: "p", repository: API, repositories: ROWS },
        PULL_REQUEST,
      ),
    ).toEqual(INVALID);
  });

  test("rejects a product with two repositories and none chosen", () => {
    expect(
      reviewPlacementErrors(
        { productId: "p", repository: null, repositories: ROWS },
        PULL_REQUEST,
      ),
    ).toEqual(INVALID);
  });

  test("rejects a product that is gone", () => {
    expect(
      reviewPlacementErrors(
        { productId: "p", repository: WEB, repositories: undefined },
        PULL_REQUEST,
      ),
    ).toEqual(INVALID);
  });

  test("tells by the id when both have one", () => {
    expect(
      reviewPlacementErrors(
        {
          productId: "p",
          repository: WEB,
          repositories: [{ fullName: WEB, githubId: "R_new" }],
        },
        PULL_REQUEST,
      ),
    ).toEqual(INVALID);
  });

  test("tells by the name, ignoring the case, when a row has no id", () => {
    expect(
      reviewPlacementErrors(
        {
          productId: "p",
          repository: "Acme/Web",
          repositories: [{ fullName: "Acme/Web", githubId: null }],
        },
        PULL_REQUEST,
      ),
    ).toEqual([]);
  });
});
