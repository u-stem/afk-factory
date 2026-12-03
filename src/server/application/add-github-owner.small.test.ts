import { describe, expect, test } from "bun:test";

import { createAddGithubOwner } from "@/server/application/add-github-owner";
import type { GithubOwnerRepository } from "@/server/application/ports/github-owner-repository";
import {
  GITHUB_OWNER_LIMIT,
  type GithubOwner,
} from "@/server/domain/github-owner";

const NOW = new Date("2026-12-03T09:00:00.000Z");

// 書き込みの結果を決めた保存先と、時刻が固定の Clock と、決まった順に ID を返す IdGenerator で組み立てる。
function setUp(
  written: "added" | "already_registered" | "limit_reached" = "added",
) {
  const added: { owner: GithubOwner; limit: number }[] = [];
  let issued = 0;
  const owners: GithubOwnerRepository = {
    list: () => [],
    add: (owner, limit) => {
      added.push({ owner, limit });
      return written;
    },
    remove: () => false,
  };
  const addGithubOwner = createAddGithubOwner({
    owners,
    clock: { now: () => NOW },
    idGenerator: {
      generate: () => {
        issued += 1;
        return `owner-${issued}`;
      },
    },
  });
  return { addGithubOwner, added, issuedCount: () => issued };
}

describe("createAddGithubOwner", () => {
  test("returns the id of the added owner", () => {
    const { addGithubOwner } = setUp();

    expect(addGithubOwner({ name: "acme" })).toEqual({
      ok: true,
      value: { id: "owner-1" },
    });
  });

  test("stores the trimmed name with the id and the time from the ports", () => {
    const { addGithubOwner, added } = setUp();

    addGithubOwner({ name: "  Acme " });

    expect(added.map((call) => call.owner)).toEqual([
      { id: "owner-1", name: "Acme", createdAt: NOW },
    ]);
  });

  test("passes the limit of the domain to the store", () => {
    const { addGithubOwner, added } = setUp();

    addGithubOwner({ name: "acme" });

    expect(added.map((call) => call.limit)).toEqual([GITHUB_OWNER_LIMIT]);
  });

  test("reports a name of the wrong format", () => {
    const { addGithubOwner } = setUp();

    expect(addGithubOwner({ name: "acme/blog" })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "name", code: "invalid_format" }],
    });
  });

  test("does not use an id for a name of the wrong format", () => {
    const { addGithubOwner, issuedCount } = setUp();

    addGithubOwner({ name: "" });

    expect(issuedCount()).toBe(0);
  });

  test.each([
    [
      "already registered",
      "already_registered",
      { field: "name", code: "already_registered" },
    ],
    [
      "limit reached",
      "limit_reached",
      { field: "name", code: "limit_reached", max: GITHUB_OWNER_LIMIT },
    ],
  ] as const)(
    "reports a clash with the registered owners as a conflict (%s)",
    (_case, written, error) => {
      const { addGithubOwner } = setUp(written);

      expect(addGithubOwner({ name: "acme" })).toEqual({
        ok: false,
        reason: "conflict",
        errors: [error],
      });
    },
  );
});
