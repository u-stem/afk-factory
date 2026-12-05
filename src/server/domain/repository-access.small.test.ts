import { describe, expect, test } from "bun:test";

import {
  type GithubRepository,
  judgeRepositoryAccess,
  repositoryCandidates,
  type RepositoryDenial,
} from "@/server/domain/repository-access";

const VIEWER = "kumo-labs";

function repository(
  overrides: Partial<GithubRepository> = {},
): GithubRepository {
  return {
    githubId: "R_1",
    fullName: "acme/web",
    isPrivate: false,
    isArchived: false,
    permission: "WRITE",
    owner: { kind: "organization", login: "acme", viewerIsMember: true },
    ...overrides,
  };
}

describe("judgeRepositoryAccess", () => {
  test.each<[string, GithubRepository]>([
    ["organization member with write", repository()],
    ["maintain", repository({ permission: "MAINTAIN" })],
    ["admin", repository({ permission: "ADMIN" })],
    ["own repository", repository({ owner: { kind: "user", login: VIEWER } })],
    [
      "own repository with another case",
      repository({ owner: { kind: "user", login: "Kumo-Labs" } }),
    ],
  ])("allows the repository (%s)", (_case, given) => {
    expect(judgeRepositoryAccess(given, VIEWER)).toBeNull();
  });

  test.each<[string, GithubRepository | null, RepositoryDenial]>([
    ["missing", null, "not_found"],
    [
      "someone else's repository",
      repository({ owner: { kind: "user", login: "someone" } }),
      "owner_outside",
    ],
    [
      "organization without membership",
      repository({
        owner: { kind: "organization", login: "other", viewerIsMember: false },
      }),
      "owner_outside",
    ],
    ["read only", repository({ permission: "READ" }), "no_push"],
    ["triage", repository({ permission: "TRIAGE" }), "no_push"],
    ["moderate", repository({ permission: "MODERATE" }), "no_push"],
    ["unknown permission", repository({ permission: null }), "no_push"],
    ["archived", repository({ isArchived: true }), "archived"],
    [
      "outside and archived",
      repository({
        isArchived: true,
        owner: { kind: "user", login: "someone" },
      }),
      "owner_outside",
    ],
    [
      "read only and archived",
      repository({ isArchived: true, permission: "READ" }),
      "no_push",
    ],
  ])("denies the repository (%s)", (_case, given, reason) => {
    expect(judgeRepositoryAccess(given, VIEWER)).toBe(reason);
  });
});

describe("repositoryCandidates", () => {
  test("keeps only the repositories the rule allows", () => {
    const allowed = repository({ githubId: "R_ok", fullName: "acme/ok" });
    const denied = repository({ githubId: "R_ro", permission: "READ" });

    expect(
      repositoryCandidates([allowed, denied], VIEWER).map((c) => c.githubId),
    ).toEqual(["R_ok"]);
  });

  test("returns the id, the name and whether it is private", () => {
    const given = repository({ isPrivate: true });

    expect(repositoryCandidates([given], VIEWER)).toEqual([
      { githubId: "R_1", fullName: "acme/web", isPrivate: true },
    ]);
  });

  test.each<[string, readonly string[], string[]]>([
    [
      "case-insensitive first",
      ["Zeta/app", "acme/web"],
      ["acme/web", "Zeta/app"],
    ],
    [
      "upper case before lower on ties",
      ["acme/app", "acme/App"],
      ["acme/App", "acme/app"],
    ],
    [
      "case-insensitive first, already ordered",
      ["acme/web", "Zeta/app"],
      ["acme/web", "Zeta/app"],
    ],
    [
      "upper case before lower on ties, already ordered",
      ["acme/App", "acme/app"],
      ["acme/App", "acme/app"],
    ],
  ])("sorts by name (%s)", (_case, names, expected) => {
    const given = names.map((fullName, index) =>
      repository({ githubId: `R_${index}`, fullName }),
    );

    expect(repositoryCandidates(given, VIEWER).map((c) => c.fullName)).toEqual(
      expected,
    );
  });

  test("keeps both candidates with equal names", () => {
    const given = ["R_0", "R_1"].map((githubId) =>
      repository({ githubId, fullName: "acme/app" }),
    );

    expect(repositoryCandidates(given, VIEWER).map((c) => c.githubId)).toEqual([
      "R_0",
      "R_1",
    ]);
  });
});
