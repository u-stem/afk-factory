import { describe, expect, test } from "bun:test";

import type { GithubOwnerRepository } from "@/server/application/ports/github-owner-repository";
import { createRemoveGithubOwner } from "@/server/application/remove-github-owner";

function setUp(removed: boolean) {
  const calls: string[] = [];
  const owners: GithubOwnerRepository = {
    list: () => [],
    add: () => "added",
    remove: (id) => {
      calls.push(id);
      return removed;
    },
  };
  return { removeGithubOwner: createRemoveGithubOwner({ owners }), calls };
}

describe("createRemoveGithubOwner", () => {
  test("returns ok after removing the owner", () => {
    const { removeGithubOwner } = setUp(true);

    expect(removeGithubOwner("owner-a")).toEqual({ ok: true });
  });

  test("passes the id to the store", () => {
    const { removeGithubOwner, calls } = setUp(true);

    removeGithubOwner("owner-a");

    expect(calls).toEqual(["owner-a"]);
  });

  test("reports an owner that is not there", () => {
    const { removeGithubOwner } = setUp(false);

    expect(removeGithubOwner("owner-a")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
});
