import { describe, expect, test } from "bun:test";

import { createListGithubOwners } from "@/server/application/list-github-owners";
import {
  GITHUB_OWNER_LIMIT,
  type GithubOwner,
} from "@/server/domain/github-owner";

const OWNER: GithubOwner = {
  id: "owner-a",
  name: "acme",
  createdAt: new Date("2026-12-03T09:00:00.000Z"),
};

describe("createListGithubOwners", () => {
  test("returns the stored owners with the limit of the domain", () => {
    const listGithubOwners = createListGithubOwners({
      owners: { list: () => [OWNER], add: () => "added", remove: () => false },
    });

    expect(listGithubOwners()).toEqual({
      owners: [OWNER],
      limit: GITHUB_OWNER_LIMIT,
    });
  });
});
