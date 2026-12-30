import { describe, expect, test } from "bun:test";

import {
  includesRepository,
  isSameRepository,
  ownerOfRepository,
  planRepositoryIdentity,
  type StoredRepository,
} from "@/server/domain/repository-identity";

const NEW = { githubId: "R_1", fullName: "acme/new" };

function row(
  id: string,
  productId: string,
  fullName: string,
  githubId: string | null,
): StoredRepository {
  return { id, productId, fullName, githubId };
}

describe("planRepositoryIdentity", () => {
  test("writes nothing when the name and the id already match", () => {
    const rows = [row("r", "p", "acme/new", "R_1")];

    expect(planRepositoryIdentity("r", NEW, rows)).toEqual({
      removals: [],
      updates: [],
      renames: [],
    });
  });

  test("fills the id of a repository registered without one", () => {
    const rows = [row("r", "p", "acme/new", null)];

    expect(planRepositoryIdentity("r", NEW, rows)).toEqual({
      removals: [],
      updates: [{ id: "r", fullName: "acme/new", githubId: "R_1" }],
      renames: [],
    });
  });

  test("renames the repository in every product that has its id", () => {
    const rows = [
      row("rp", "p", "acme/old", "R_1"),
      row("rq", "q", "acme/old", "R_1"),
      row("other", "p", "acme/x", "R_2"),
    ];

    expect(planRepositoryIdentity("rp", NEW, rows)).toEqual({
      removals: [],
      updates: [
        { id: "rp", fullName: "acme/new", githubId: "R_1" },
        { id: "rq", fullName: "acme/new", githubId: "R_1" },
      ],
      renames: [
        { productId: "p", from: "acme/old", to: "acme/new" },
        { productId: "q", from: "acme/old", to: "acme/new" },
      ],
    });
  });

  test("merges an old row without an id into the row that has the id", () => {
    const rows = [
      row("legacy", "p", "acme/old", null),
      row("current", "p", "acme/new", "R_1"),
    ];

    expect(planRepositoryIdentity("legacy", NEW, rows)).toEqual({
      removals: [{ id: "legacy", keptId: "current" }],
      updates: [],
      renames: [{ productId: "p", from: "acme/old", to: "acme/new" }],
    });
  });

  test("merges a row without an id that already has the new name", () => {
    const rows = [
      row("checked", "p", "acme/old", "R_1"),
      row("same-name", "p", "acme/new", null),
    ];

    expect(planRepositoryIdentity("checked", NEW, rows)).toEqual({
      removals: [{ id: "same-name", keptId: "checked" }],
      updates: [{ id: "checked", fullName: "acme/new", githubId: "R_1" }],
      renames: [{ productId: "p", from: "acme/old", to: "acme/new" }],
    });
  });

  test("renames a row registered without an id", () => {
    const rows = [row("legacy", "p", "acme/old", null)];

    expect(planRepositoryIdentity("legacy", NEW, rows)).toEqual({
      removals: [],
      updates: [{ id: "legacy", fullName: "acme/new", githubId: "R_1" }],
      renames: [{ productId: "p", from: "acme/old", to: "acme/new" }],
    });
  });

  test("leaves a product where another repository holds the new name", () => {
    const rows = [
      row("checked", "p", "acme/old", "R_1"),
      row("taken", "p", "acme/new", "R_9"),
    ];

    expect(planRepositoryIdentity("checked", NEW, rows)).toEqual({
      removals: [],
      updates: [],
      renames: [],
    });
  });
});

describe("isSameRepository", () => {
  test.each([
    [
      "the same GitHub ID",
      { githubId: "R_1", fullName: "acme/web" },
      { githubId: "R_1", fullName: "acme/site" },
      true,
    ],
    [
      "different GitHub IDs with the same name",
      { githubId: "R_1", fullName: "acme/web" },
      { githubId: "R_2", fullName: "acme/web" },
      false,
    ],
    [
      "a missing ID and the same name in another case",
      { githubId: null, fullName: "Acme/Web" },
      { githubId: "R_1", fullName: "acme/web" },
      true,
    ],
    [
      "a missing ID and another name",
      { githubId: null, fullName: "acme/web" },
      { githubId: null, fullName: "acme/api" },
      false,
    ],
  ])(
    "tells whether two values name one repository (%s)",
    (_case, a, b, same) => {
      expect(isSameRepository(a, b)).toBe(same);
    },
  );
});

describe("includesRepository", () => {
  const candidate = { githubId: "R_1", fullName: "acme/web" };

  test("finds a value with the same GitHub ID after a rename", () => {
    const others = [{ githubId: "R_1", fullName: "acme/old-name" }];

    expect(includesRepository(others, candidate)).toBe(true);
  });

  test("finds a value without an ID by the name in any case", () => {
    const others = [{ githubId: null, fullName: "ACME/Web" }];

    expect(includesRepository(others, candidate)).toBe(true);
  });

  test("does not find another repository", () => {
    const others = [{ githubId: "R_2", fullName: "acme/api" }];

    expect(includesRepository(others, candidate)).toBe(false);
  });

  test("does not find anything in an empty list", () => {
    expect(includesRepository([], candidate)).toBe(false);
  });
});

describe("ownerOfRepository", () => {
  const rows = [
    { fullName: "acme/Web", githubId: "R_1" },
    { fullName: "acme/api", githubId: null },
  ];

  test("takes the GitHub ID of the row with the same name in any case", () => {
    expect(ownerOfRepository(rows, "ACME/web")).toEqual({
      githubId: "R_1",
      fullName: "ACME/web",
    });
  });

  test("has no GitHub ID when the row has none", () => {
    expect(ownerOfRepository(rows, "acme/api").githubId).toBeNull();
  });

  test("has no GitHub ID when no row has the name", () => {
    expect(ownerOfRepository(rows, "acme/other").githubId).toBeNull();
  });

  test("has no GitHub ID when the product is undecided", () => {
    expect(ownerOfRepository(undefined, "acme/web").githubId).toBeNull();
  });
});
