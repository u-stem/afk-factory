import { describe, expect, test } from "bun:test";

import type { RepositoryRemoval } from "@/server/application/ports/product-repository";
import {
  createRemoveRepository,
  type RemoveRepository,
} from "@/server/application/remove-repository";

function setUp(removal: RepositoryRemoval) {
  const calls: [string, string, boolean][] = [];
  const removeRepository = createRemoveRepository({
    repository: {
      removeRepository: (productId, repositoryId, confirmed) => {
        calls.push([productId, repositoryId, confirmed]);
        return removal;
      },
    },
  });
  return { removeRepository, calls };
}

describe("createRemoveRepository", () => {
  test.each<[string, RepositoryRemoval, ReturnType<RemoveRepository>]>([
    ["removed", { kind: "removed" }, { ok: true }],
    ["missing", { kind: "not_found" }, { ok: false, reason: "not_found" }],
    ["in use", { kind: "in_use" }, { ok: false, reason: "in_use" }],
    [
      "needs confirmation",
      { kind: "confirm_required", workItemCount: 2 },
      { ok: false, reason: "confirm_required", workItemCount: 2 },
    ],
  ])("answers the result of the store (%s)", (_case, removal, result) => {
    const { removeRepository } = setUp(removal);

    expect(
      removeRepository("product-a", "repository-a", { confirmed: false }),
    ).toEqual(result);
  });

  test("passes the product, the repository, and the confirmation", () => {
    const { removeRepository, calls } = setUp({ kind: "removed" });

    removeRepository("product-a", "repository-a", { confirmed: true });

    expect(calls).toEqual([["product-a", "repository-a", true]]);
  });
});
