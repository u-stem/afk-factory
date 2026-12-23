import { describe, expect, test } from "bun:test";

import { refreshExtensionMarks } from "@/server/application/extension-marks";
import type { ExtensionCheckOutcome } from "@/server/application/product-extension-checks";
import { createStartBlocks } from "@/server/application/start-blocks";

const UNSYNCED: ExtensionCheckOutcome = { kind: "unsynced", empty: false };
const VALID: ExtensionCheckOutcome = {
  kind: "checked",
  fullName: "acme/kit",
  sha: "a".repeat(40),
  verdict: { kind: "valid" },
};

// 消して同じ名前(acme/kit)で作り直した、ID だけが違う2つの拡張リポジトリの印。
function marksOfTwoRepositories() {
  const blocks = createStartBlocks();
  blocks.set("item-1", { reason: "extension_denied", githubId: "X_1" });
  blocks.set("item-2", { reason: "extension_denied", githubId: "X_2" });
  return blocks;
}

describe("refreshExtensionMarks", () => {
  test("replaces only the marks of the checked id when it cannot be synced", () => {
    const blocks = marksOfTwoRepositories();

    refreshExtensionMarks(blocks, "X_2", UNSYNCED);

    expect([blocks.get("item-1"), blocks.get("item-2")]).toEqual([
      { reason: "extension_denied", githubId: "X_1" },
      { reason: "extension_unavailable", githubId: "X_2" },
    ]);
  });

  test("clears only the marks of the checked id when it is valid", () => {
    const blocks = marksOfTwoRepositories();

    refreshExtensionMarks(blocks, "X_2", VALID);

    expect([blocks.get("item-1"), blocks.get("item-2")]).toEqual([
      { reason: "extension_denied", githubId: "X_1" },
      undefined,
    ]);
  });
});
