import { describe, expect, test } from "bun:test";

import { refreshExtensionMarks } from "@/server/application/extension-marks";
import { createStartBlocks } from "@/server/application/start-blocks";

const LINK = { fullName: "acme/kit", githubId: "X_1" };

describe("refreshExtensionMarks", () => {
  test.each([
    [
      "the new name after a rename",
      { fullName: "acme/kit-new", githubId: "X_1" },
      "acme/kit-new",
    ],
    [
      "the checked name when another repository was linked meanwhile",
      { fullName: "acme/other", githubId: "X_2" },
      "acme/kit",
    ],
    ["the checked name when the link is gone", null, "acme/kit"],
  ])("marks under %s", (_case, current, repository) => {
    const blocks = createStartBlocks();
    blocks.set("item-1", {
      reason: "extension_denied",
      repository: "acme/kit",
    });

    refreshExtensionMarks(blocks, LINK, current, {
      kind: "unsynced",
      empty: false,
    });

    expect(blocks.get("item-1")).toEqual({
      reason: "extension_unavailable",
      repository,
    });
  });
});
