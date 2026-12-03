import { describe, expect, test } from "bun:test";

import type { GithubOwnerRepository } from "@/server/application/ports/github-owner-repository";
import { createRestoreGithubOwner } from "@/server/application/restore-github-owner";
import type { GithubOwner } from "@/server/domain/github-owner";

const REGISTERED_AT = new Date("2026-12-01T09:00:00.000Z");

function setUp(
  written: "added" | "already_registered" | "limit_reached" = "added",
) {
  const added: GithubOwner[] = [];
  const owners: GithubOwnerRepository = {
    list: () => [],
    add: (owner) => {
      added.push(owner);
      return written;
    },
    remove: () => false,
  };
  const restoreGithubOwner = createRestoreGithubOwner({
    owners,
    idGenerator: { generate: () => "owner-b" },
  });
  return { restoreGithubOwner, added };
}

describe("createRestoreGithubOwner", () => {
  test("returns ok after registering the name again", () => {
    const { restoreGithubOwner } = setUp();

    expect(
      restoreGithubOwner({ name: "acme", createdAt: REGISTERED_AT }),
    ).toEqual({ ok: true });
  });

  test("stores the name with a new id and the time it had before", () => {
    const { restoreGithubOwner, added } = setUp();

    restoreGithubOwner({ name: "acme", createdAt: REGISTERED_AT });

    expect(added).toEqual([
      { id: "owner-b", name: "acme", createdAt: REGISTERED_AT },
    ]);
  });

  test("reports an owner registered again in the meantime as a conflict", () => {
    const { restoreGithubOwner } = setUp("already_registered");

    expect(
      restoreGithubOwner({ name: "acme", createdAt: REGISTERED_AT }),
    ).toEqual({
      ok: false,
      reason: "conflict",
      errors: [{ field: "name", code: "already_registered" }],
    });
  });

  test("reports a name of the wrong format", () => {
    const { restoreGithubOwner } = setUp();

    expect(
      restoreGithubOwner({ name: "-acme", createdAt: REGISTERED_AT }),
    ).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "name", code: "invalid_format" }],
    });
  });
});
